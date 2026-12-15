/**
 * Compute worker. Holds the raw and cleaned datasets so large matrices are
 * transferred once, then runs QC and analyses off the UI thread.
 *
 * Message in:  { id, op, args }
 * Message out: { id, ok: true, result } | { id, ok: false, error }
 */
import { runQC } from '../analysis/qc.js';
import { pca } from '../analysis/pca.js';
import { classicalMDS } from '../analysis/mds.js';
import { featureHeatmap, sampleCorrelationHeatmap, orderSquareMatrix } from '../analysis/heatmap.js';
import { relationshipMatrix } from '../analysis/relationship.js';
import { hclust, cutree, kmeans, silhouette, dendrogramSegments } from '../analysis/cluster.js';
import { pairwiseDistances, scaleColumns } from '../analysis/linalg.js';

let raw = null;
let clean = null;

function requireClean() {
  if (!clean) throw new Error('Run QC first: there is no cleaned dataset yet.');
  return clean;
}

function pcaSpace(ds, nPCs, scaling) {
  const r = pca(ds.values, ds.nRows, ds.nCols, { scaling, nComponents: nPCs, loadings: false });
  const k = r.nComponents;
  const Y = new Float64Array(ds.nRows * k);
  for (let i = 0; i < ds.nRows; i++) for (let c = 0; c < k; c++) Y[i * k + c] = r.scores[c][i];
  return { Y, k, pcaResult: r };
}

const ops = {
  setRaw({ dataset }) {
    raw = dataset;
    clean = null;
    return { nRows: raw.nRows, nCols: raw.nCols };
  },

  qc({ config }) {
    if (!raw) throw new Error('No dataset loaded.');
    const res = runQC(raw, config);
    clean = res.dataset;
    return res;
  },

  pca({ scaling = 'center', nComponents = 10 }) {
    const ds = requireClean();
    return pca(ds.values, ds.nRows, ds.nCols, { scaling, nComponents, loadings: true });
  },

  mds({ metric = 'euclidean', scaling = 'center', dims = 3 }) {
    const ds = requireClean();
    return classicalMDS(ds.values, ds.nRows, ds.nCols, { metric, scaling, dims });
  },

  heatmap({ mode = 'features', scaling = 'center', ...opts }) {
    const ds = requireClean();
    if (ds.nRows > 2500) throw new Error('Heatmaps are limited to 2,500 samples.');
    if (mode === 'correlation') return sampleCorrelationHeatmap(ds.values, ds.nRows, ds.nCols, { scaling, ...opts });
    return featureHeatmap(ds.values, ds.nRows, ds.nCols, opts);
  },

  relationship({ method, aggregateBy, ridge, cluster = true }) {
    const ds = requireClean();
    const r = relationshipMatrix(ds.values, ds.nRows, ds.nCols, ds.samples, { method, aggregateBy, ridge });
    const ordering = r.n <= 2500 ? orderSquareMatrix(r.K, r.n, { cluster }) : { order: [...Array(r.n).keys()], dendro: null };
    return { ...r, ...ordering };
  },

  cluster({ method = 'kmeans', space = 'pca', nPCs = 10, scaling = 'center', k = 3, linkage = 'ward', metric = 'euclidean', kMin = 2, kMax = 10, seed = 42 }) {
    const ds = requireClean();
    const n = ds.nRows;
    let Y;
    let dim;
    // One PCA serves both the clustering space (if requested) and the 2-D view.
    const view = pcaSpace(ds, space === 'pca' ? Math.max(2, nPCs) : 2, scaling);
    if (space === 'pca') {
      Y = view.Y;
      dim = view.k;
    } else {
      Y = scaleColumns(ds.values, n, ds.nCols, scaling).X;
      dim = ds.nCols;
    }
    const effMetric = method === 'kmeans' || linkage === 'ward' ? 'euclidean' : metric;
    const D = pairwiseDistances(Y, n, dim, effMetric);

    let labels;
    let tree = null;
    let km = null;
    if (method === 'hclust') {
      tree = hclust(D, n, linkage);
      labels = cutree(tree.merges, n, k);
    } else {
      km = kmeans(Y, n, dim, k, { seed });
      labels = km.labels;
    }
    const sil = silhouette(D, n, labels);

    // diagnostics over a range of k
    const diag = { k: [], wss: [], silhouette: [] };
    const hi = Math.min(kMax, n - 1);
    for (let kk = Math.max(2, kMin); kk <= hi; kk++) {
      let lab;
      if (method === 'hclust') lab = cutree(tree.merges, n, kk);
      else {
        const r = kmeans(Y, n, dim, kk, { seed, nStart: 5 });
        lab = r.labels;
      }
      // within-cluster sum of squares in the clustering space
      const wss = withinSS(Y, n, dim, lab, kk);
      diag.k.push(kk);
      diag.wss.push(wss);
      diag.silhouette.push(silhouette(D, n, lab).mean);
    }

    return {
      labels: Array.from(labels),
      k,
      silhouette: Array.from(sil.widths),
      meanSilhouette: sil.mean,
      diagnostics: diag,
      dendrogram: tree ? { ...dendrogramSegments(tree.merges, n), heights: tree.merges.map((m) => m[2]) } : null,
      withinSS: km ? km.withinSS : withinSS(Y, n, dim, labels, k),
      totalSS: km ? km.totalSS : null,
      view: { pc1: view.pcaResult.scores[0], pc2: view.pcaResult.scores[1] ?? new Float64Array(n), explained: view.pcaResult.explained },
      space,
      dims: dim,
      method,
      linkage: method === 'hclust' ? linkage : null,
      metric: effMetric,
    };
  },
};

function withinSS(Y, n, p, labels, k) {
  const C = new Float64Array(k * p);
  const cnt = new Float64Array(k);
  for (let i = 0; i < n; i++) {
    cnt[labels[i]]++;
    for (let j = 0; j < p; j++) C[labels[i] * p + j] += Y[i * p + j];
  }
  for (let c = 0; c < k; c++) for (let j = 0; j < p; j++) C[c * p + j] /= cnt[c] || 1;
  let s = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < p; j++) s += (Y[i * p + j] - C[labels[i] * p + j]) ** 2;
  return s;
}

self.onmessage = (e) => {
  const { id, op, args } = e.data;
  try {
    const fn = ops[op];
    if (!fn) throw new Error(`Unknown worker op: ${op}`);
    const t0 = performance.now();
    const result = fn(args || {});
    self.postMessage({ id, ok: true, result, ms: performance.now() - t0 });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err?.message || String(err) });
  }
};
