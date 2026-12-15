/**
 * Clustering: agglomerative hierarchical clustering, k-means, silhouettes.
 */
import { rng } from './linalg.js';

/* ================= hierarchical ================= */

/**
 * Agglomerative clustering with Lance-Williams updates and a nearest-neighbour
 * cache (roughly O(n^2) for these reducible linkages).
 *
 * @param {Float64Array} D  n x n distance matrix
 * @param {'average'|'complete'|'single'|'ward'} linkage
 *   'ward' is Ward's minimum variance on Euclidean distances (R's ward.D2).
 * @returns {{merges: Array<[number, number, number, number]>, order: number[], n: number}}
 *   merges follow scipy's convention: [idA, idB, height, size], leaves are
 *   0..n-1 and the cluster created at step s has id n+s.
 */
export function hclust(D, n, linkage = 'average') {
  if (n < 2) return { merges: [], order: n ? [0] : [], n };
  const ward = linkage === 'ward';
  const d = new Float64Array(n * n);
  for (let i = 0; i < d.length; i++) d[i] = ward ? D[i] * D[i] : D[i];

  const active = new Uint8Array(n).fill(1);
  const size = new Float64Array(n).fill(1);
  const id = Int32Array.from({ length: n }, (_, i) => i);
  const nn = new Int32Array(n);
  const nnDist = new Float64Array(n);

  const findNN = (i) => {
    let best = Infinity;
    let arg = -1;
    const b = i * n;
    for (let j = 0; j < n; j++) {
      if (j === i || !active[j]) continue;
      const v = d[b + j];
      if (v < best || (v === best && j < arg)) {
        best = v;
        arg = j;
      }
    }
    nn[i] = arg;
    nnDist[i] = best;
  };
  for (let i = 0; i < n; i++) findNN(i);

  const merges = [];
  for (let step = 0; step < n - 1; step++) {
    let a = -1;
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      if (active[i] && nnDist[i] < best) {
        best = nnDist[i];
        a = i;
      }
    }
    let b = nn[a];
    if (b < a) [a, b] = [b, a];
    const dab = d[a * n + b];
    const na = size[a];
    const nb = size[b];
    merges.push([id[a], id[b], ward ? Math.sqrt(Math.max(0, dab)) : dab, na + nb]);

    for (let k = 0; k < n; k++) {
      if (!active[k] || k === a || k === b) continue;
      const dak = d[a * n + k];
      const dbk = d[b * n + k];
      let v;
      switch (linkage) {
        case 'single':
          v = Math.min(dak, dbk);
          break;
        case 'complete':
          v = Math.max(dak, dbk);
          break;
        case 'ward': {
          const nk = size[k];
          v = ((na + nk) * dak + (nb + nk) * dbk - nk * dab) / (na + nb + nk);
          break;
        }
        case 'average':
        default:
          v = (na * dak + nb * dbk) / (na + nb);
      }
      d[a * n + k] = v;
      d[k * n + a] = v;
    }
    active[b] = 0;
    size[a] = na + nb;
    id[a] = n + step;

    for (let k = 0; k < n; k++) {
      if (!active[k]) continue;
      if (k === a || nn[k] === a || nn[k] === b) findNN(k);
      else if (d[k * n + a] < nnDist[k]) {
        nn[k] = a;
        nnDist[k] = d[k * n + a];
      }
    }
  }
  return { merges, order: leafOrder(merges, n), n };
}

/** Left-to-right leaf order of the dendrogram (iterative DFS). */
export function leafOrder(merges, n) {
  if (n === 1) return [0];
  const children = (node) => merges[node - n];
  const order = [];
  const stack = [n + merges.length - 1];
  while (stack.length) {
    const node = stack.pop();
    if (node < n) order.push(node);
    else {
      const [l, r] = children(node);
      stack.push(r, l);
    }
  }
  return order;
}

/** Cut the tree into k clusters. Labels are 0..k-1 numbered in leaf order. */
export function cutree(merges, n, k) {
  k = Math.max(1, Math.min(n, k));
  const parent = Int32Array.from({ length: 2 * n }, (_, i) => i);
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (let s = 0; s < n - k; s++) {
    const [a, b] = merges[s];
    const node = n + s;
    parent[find(a)] = node;
    parent[find(b)] = node;
  }
  const order = leafOrder(merges, n);
  const map = new Map();
  const labels = new Int32Array(n);
  for (const leaf of order) {
    const root = find(leaf);
    if (!map.has(root)) map.set(root, map.size);
    labels[leaf] = map.get(root);
  }
  return labels;
}

/**
 * Dendrogram line segments for plotting, with leaves at x = 0..n-1 in leaf
 * order. Returns {x, y} arrays with null separators (Plotly-friendly).
 */
export function dendrogramSegments(merges, n) {
  const order = leafOrder(merges, n);
  const pos = new Float64Array(2 * n);
  const height = new Float64Array(2 * n);
  order.forEach((leaf, i) => {
    pos[leaf] = i;
  });
  const x = [];
  const y = [];
  merges.forEach(([a, b, h], s) => {
    const node = n + s;
    pos[node] = (pos[a] + pos[b]) / 2;
    height[node] = h;
    x.push(pos[a], pos[a], pos[b], pos[b], null);
    y.push(height[a], h, h, height[b], null);
  });
  return { x, y, order };
}

/* ================= k-means ================= */

function sqDist(X, p, i, C, c) {
  let s = 0;
  const bi = i * p;
  const bc = c * p;
  for (let j = 0; j < p; j++) {
    const d = X[bi + j] - C[bc + j];
    s += d * d;
  }
  return s;
}

function kmeansOnce(X, n, p, k, rand, maxIter) {
  // k-means++ seeding
  const C = new Float64Array(k * p);
  const first = Math.floor(rand() * n);
  C.set(X.subarray(first * p, first * p + p), 0);
  const dmin = new Float64Array(n).fill(Infinity);
  for (let c = 1; c < k; c++) {
    let total = 0;
    for (let i = 0; i < n; i++) {
      const dd = sqDist(X, p, i, C, c - 1);
      if (dd < dmin[i]) dmin[i] = dd;
      total += dmin[i];
    }
    let r = rand() * total;
    let pick = n - 1;
    for (let i = 0; i < n; i++) {
      r -= dmin[i];
      if (r <= 0) {
        pick = i;
        break;
      }
    }
    C.set(X.subarray(pick * p, pick * p + p), c * p);
  }

  const labels = new Int32Array(n).fill(-1);
  let iter = 0;
  for (; iter < maxIter; iter++) {
    let changed = 0;
    for (let i = 0; i < n; i++) {
      let best = Infinity;
      let arg = 0;
      for (let c = 0; c < k; c++) {
        const dd = sqDist(X, p, i, C, c);
        if (dd < best) {
          best = dd;
          arg = c;
        }
      }
      if (labels[i] !== arg) {
        labels[i] = arg;
        changed++;
      }
    }
    // update centers
    const counts = new Float64Array(k);
    C.fill(0);
    for (let i = 0; i < n; i++) {
      const c = labels[i];
      counts[c]++;
      const bi = i * p;
      const bc = c * p;
      for (let j = 0; j < p; j++) C[bc + j] += X[bi + j];
    }
    for (let c = 0; c < k; c++) {
      if (counts[c] === 0) {
        // re-seed empty cluster at a random point
        const r = Math.floor(rand() * n);
        C.set(X.subarray(r * p, r * p + p), c * p);
      } else for (let j = 0; j < p; j++) C[c * p + j] /= counts[c];
    }
    if (!changed) break;
  }
  let wss = 0;
  for (let i = 0; i < n; i++) wss += sqDist(X, p, i, C, labels[i]);
  return { labels, centers: C, withinSS: wss, iterations: iter + 1 };
}

/** k-means with k-means++ seeding and several restarts; returns the best run. */
export function kmeans(X, n, p, k, { nStart = 10, maxIter = 100, seed = 42 } = {}) {
  if (k < 1 || k > n) throw new Error(`k must be between 1 and the number of samples (${n}).`);
  const rand = rng(seed);
  let best = null;
  for (let s = 0; s < nStart; s++) {
    const res = kmeansOnce(X, n, p, k, rand, maxIter);
    if (!best || res.withinSS < best.withinSS) best = res;
  }
  // total sum of squares
  const mean = new Float64Array(p);
  for (let i = 0; i < n; i++) for (let j = 0; j < p; j++) mean[j] += X[i * p + j] / n;
  let tss = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < p; j++) tss += (X[i * p + j] - mean[j]) ** 2;
  return { ...relabelBySize(best, k), totalSS: tss };
}

function relabelBySize(res, k) {
  const counts = new Array(k).fill(0);
  res.labels.forEach((l) => counts[l]++);
  const order = counts.map((c, i) => i).sort((a, b) => counts[b] - counts[a]);
  const map = new Int32Array(k);
  order.forEach((old, nw) => (map[old] = nw));
  return { ...res, labels: res.labels.map((l) => map[l]) };
}

/* ================= silhouette ================= */

/** Per-sample silhouette widths and the mean. Singleton clusters score 0. */
export function silhouette(D, n, labels) {
  const k = Math.max(...labels) + 1;
  const sizes = new Array(k).fill(0);
  labels.forEach((l) => sizes[l]++);
  const s = new Float64Array(n);
  const sums = new Float64Array(k);
  for (let i = 0; i < n; i++) {
    sums.fill(0);
    for (let j = 0; j < n; j++) if (j !== i) sums[labels[j]] += D[i * n + j];
    const li = labels[i];
    if (sizes[li] <= 1) {
      s[i] = 0;
      continue;
    }
    const a = sums[li] / (sizes[li] - 1);
    let b = Infinity;
    for (let c = 0; c < k; c++) if (c !== li && sizes[c] > 0) b = Math.min(b, sums[c] / sizes[c]);
    s[i] = b === Infinity ? 0 : (b - a) / Math.max(a, b);
  }
  const mean = s.reduce((acc, v) => acc + v, 0) / n;
  return { widths: s, mean };
}
