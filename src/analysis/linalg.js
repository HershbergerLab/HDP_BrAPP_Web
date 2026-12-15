/**
 * Numerical primitives on row-major Float64Array matrices.
 * A matrix is described by (values, nRows, nCols). Missing values are NaN;
 * every function here except the stats helpers assumes NaN has been imputed.
 */
import { Matrix, EigenvalueDecomposition } from 'ml-matrix';

/* ---------------- column statistics ---------------- */

export function colMeans(X, n, p) {
  const m = new Float64Array(p);
  const cnt = new Float64Array(p);
  for (let i = 0; i < n; i++) {
    const b = i * p;
    for (let j = 0; j < p; j++) {
      const v = X[b + j];
      if (v === v) {
        m[j] += v;
        cnt[j]++;
      }
    }
  }
  for (let j = 0; j < p; j++) m[j] = cnt[j] ? m[j] / cnt[j] : NaN;
  return m;
}

/** Sample variance (n-1), NaN-aware. */
export function colVars(X, n, p, means = colMeans(X, n, p)) {
  const v = new Float64Array(p);
  const cnt = new Float64Array(p);
  for (let i = 0; i < n; i++) {
    const b = i * p;
    for (let j = 0; j < p; j++) {
      const x = X[b + j];
      if (x === x) {
        const d = x - means[j];
        v[j] += d * d;
        cnt[j]++;
      }
    }
  }
  for (let j = 0; j < p; j++) v[j] = cnt[j] > 1 ? v[j] / (cnt[j] - 1) : 0;
  return v;
}

export function median(arr) {
  const a = Array.from(arr).filter((x) => x === x).sort((x, y) => x - y);
  if (!a.length) return NaN;
  const h = a.length >> 1;
  return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2;
}

export function mad(arr, med = median(arr)) {
  return median(Array.from(arr, (x) => Math.abs(x - med))) * 1.4826;
}

export function quantile(arr, q) {
  const a = Array.from(arr).filter((x) => x === x).sort((x, y) => x - y);
  if (!a.length) return NaN;
  const pos = (a.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}

/* ---------------- scaling ---------------- */

/**
 * Column-wise preprocessing used by PCA, MDS, clustering, ...
 * scaling: 'none' | 'center' | 'autoscale' (unit variance) | 'pareto' (sqrt sd)
 * Constant columns get scale 1 so they become 0 after centering.
 */
export function scaleColumns(X, n, p, scaling = 'center') {
  const out = new Float64Array(X.length);
  if (scaling === 'none') {
    out.set(X);
    return { X: out, means: null, scales: null };
  }
  const means = colMeans(X, n, p);
  let scales = null;
  if (scaling === 'autoscale' || scaling === 'pareto') {
    const vars = colVars(X, n, p, means);
    scales = new Float64Array(p);
    for (let j = 0; j < p; j++) {
      const sd = Math.sqrt(vars[j]);
      const s = scaling === 'pareto' ? Math.sqrt(sd) : sd;
      scales[j] = s > 1e-12 ? s : 1;
    }
  }
  for (let i = 0; i < n; i++) {
    const b = i * p;
    for (let j = 0; j < p; j++) {
      let v = X[b + j] - means[j];
      if (scales) v /= scales[j];
      out[b + j] = v;
    }
  }
  return { X: out, means, scales };
}

/** Standardize each row to mean 0, sd 1 (used for sample correlation). */
export function standardizeRows(X, n, p) {
  const out = new Float64Array(X.length);
  for (let i = 0; i < n; i++) {
    const b = i * p;
    let m = 0;
    for (let j = 0; j < p; j++) m += X[b + j];
    m /= p;
    let ss = 0;
    for (let j = 0; j < p; j++) {
      const d = X[b + j] - m;
      ss += d * d;
    }
    const sd = Math.sqrt(ss / Math.max(1, p - 1)) || 1;
    for (let j = 0; j < p; j++) out[b + j] = (X[b + j] - m) / sd;
  }
  return out;
}

/* ---------------- products ---------------- */

/** G = X X^T (n x n), symmetric. */
export function gram(X, n, p) {
  const G = new Float64Array(n * n);
  for (let i = 0; i < n; i++) {
    const bi = i * p;
    for (let k = i; k < n; k++) {
      const bk = k * p;
      let s = 0;
      for (let j = 0; j < p; j++) s += X[bi + j] * X[bk + j];
      G[i * n + k] = s;
      G[k * n + i] = s;
    }
  }
  return G;
}

/** C = X^T X (p x p), symmetric. */
export function crossprod(X, n, p) {
  const C = new Float64Array(p * p);
  for (let i = 0; i < n; i++) {
    const b = i * p;
    for (let a = 0; a < p; a++) {
      const xa = X[b + a];
      if (xa === 0) continue;
      const ra = a * p;
      for (let c = a; c < p; c++) C[ra + c] += xa * X[b + c];
    }
  }
  for (let a = 0; a < p; a++) for (let c = a + 1; c < p; c++) C[c * p + a] = C[a * p + c];
  return C;
}

/* ---------------- eigen ---------------- */

/**
 * Symmetric eigendecomposition. Returns eigenvalues in descending order and
 * the matching eigenvectors as an array of Float64Array (each of length n).
 */
export function symEigen(A, n, k = n) {
  const rows = new Array(n);
  for (let i = 0; i < n; i++) rows[i] = Array.from(A.subarray(i * n, (i + 1) * n));
  const evd = new EigenvalueDecomposition(new Matrix(rows), { assumeSymmetric: true });
  const vals = evd.realEigenvalues;
  const V = evd.eigenvectorMatrix;
  const order = vals.map((_, i) => i).sort((a, b) => vals[b] - vals[a]);
  const kk = Math.min(k, n);
  const values = new Float64Array(n);
  order.forEach((idx, r) => {
    values[r] = vals[idx];
  });
  const vectors = [];
  for (let r = 0; r < kk; r++) {
    const col = order[r];
    const v = new Float64Array(n);
    for (let i = 0; i < n; i++) v[i] = V.get(i, col);
    vectors.push(v);
  }
  return { values, vectors };
}

/* ---------------- distances ---------------- */

/**
 * Pairwise distances between rows. metric:
 *  'euclidean' | 'sqeuclidean' | 'manhattan' | 'correlation' (1 - r) | 'cosine' (1 - cos)
 */
export function pairwiseDistances(X, n, p, metric = 'euclidean') {
  const D = new Float64Array(n * n);
  if (metric === 'correlation' || metric === 'cosine') {
    const Z = metric === 'correlation' ? standardizeRows(X, n, p) : normalizeRows(X, n, p);
    const G = gram(Z, n, p);
    const denom = metric === 'correlation' ? Math.max(1, p - 1) : 1;
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < n; k++) {
        const r = i === k ? 1 : G[i * n + k] / denom;
        D[i * n + k] = i === k ? 0 : Math.max(0, 1 - Math.max(-1, Math.min(1, r)));
      }
    }
    return D;
  }
  if (metric === 'euclidean' || metric === 'sqeuclidean') {
    // ||a-b||^2 = |a|^2 + |b|^2 - 2ab, via the Gram matrix (fast for p >> n)
    const G = gram(X, n, p);
    for (let i = 0; i < n; i++) {
      for (let k = i + 1; k < n; k++) {
        let d2 = G[i * n + i] + G[k * n + k] - 2 * G[i * n + k];
        if (d2 < 0) d2 = 0;
        const d = metric === 'euclidean' ? Math.sqrt(d2) : d2;
        D[i * n + k] = d;
        D[k * n + i] = d;
      }
    }
    return D;
  }
  if (metric === 'manhattan') {
    for (let i = 0; i < n; i++) {
      const bi = i * p;
      for (let k = i + 1; k < n; k++) {
        const bk = k * p;
        let s = 0;
        for (let j = 0; j < p; j++) s += Math.abs(X[bi + j] - X[bk + j]);
        D[i * n + k] = s;
        D[k * n + i] = s;
      }
    }
    return D;
  }
  throw new Error(`Unknown distance metric: ${metric}`);
}

export function normalizeRows(X, n, p) {
  const out = new Float64Array(X.length);
  for (let i = 0; i < n; i++) {
    const b = i * p;
    let ss = 0;
    for (let j = 0; j < p; j++) ss += X[b + j] * X[b + j];
    const norm = Math.sqrt(ss) || 1;
    for (let j = 0; j < p; j++) out[b + j] = X[b + j] / norm;
  }
  return out;
}

/** Pearson correlation between rows (samples). */
export function rowCorrelation(X, n, p) {
  const Z = standardizeRows(X, n, p);
  const G = gram(Z, n, p);
  const denom = Math.max(1, p - 1);
  for (let i = 0; i < G.length; i++) G[i] = Math.max(-1, Math.min(1, G[i] / denom));
  for (let i = 0; i < n; i++) G[i * n + i] = 1;
  return G;
}

/* ---------------- distributions ---------------- */

/** Inverse standard normal CDF (Acklam's algorithm, |error| < 1.2e-9). */
export function normalQuantile(prob) {
  if (prob <= 0) return -Infinity;
  if (prob >= 1) return Infinity;
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  let q;
  let r;
  if (prob < pl) {
    q = Math.sqrt(-2 * Math.log(prob));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (prob > 1 - pl) {
    q = Math.sqrt(-2 * Math.log(1 - prob));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  q = prob - 0.5;
  r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** Chi-square quantile via Wilson-Hilferty (accurate to ~1% for df >= 2). */
export function chiSquareQuantile(prob, df) {
  const z = normalQuantile(prob);
  const h = 2 / (9 * df);
  const v = df * Math.pow(1 - h + z * Math.sqrt(h), 3);
  return Math.max(0, v);
}

/* ---------------- RNG ---------------- */

/** Small seeded PRNG (mulberry32) so clustering results are reproducible. */
export function rng(seed = 42) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
