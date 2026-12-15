/**
 * Data preparation for heatmaps (ordering, scaling, dendrograms).
 */
import { colVars, pairwiseDistances, rowCorrelation, scaleColumns } from './linalg.js';
import { hclust, dendrogramSegments } from './cluster.js';

/** Sample x sample correlation heatmap ordered by hierarchical clustering. */
export function sampleCorrelationHeatmap(X, n, p, { scaling = 'center', linkage = 'average', cluster = true } = {}) {
  const { X: Xs } = scaleColumns(X, n, p, scaling);
  const R = rowCorrelation(Xs, n, p);
  let order = Array.from({ length: n }, (_, i) => i);
  let dendro = null;
  if (cluster && n > 2) {
    const D = new Float64Array(n * n);
    for (let i = 0; i < D.length; i++) D[i] = 1 - R[i];
    for (let i = 0; i < n; i++) D[i * n + i] = 0;
    const tree = hclust(D, n, linkage);
    dendro = dendrogramSegments(tree.merges, n);
    order = dendro.order;
  }
  const z = order.map((i) => order.map((j) => R[i * n + j]));
  return { z, order, dendro, kind: 'correlation' };
}

/**
 * Top-N most variable features x samples, z-scored per feature, with rows and
 * columns optionally clustered.
 */
export function featureHeatmap(X, n, p, {
  topN = 50,
  rowScale = 'zscore',
  clusterSamples = true,
  clusterFeatures = true,
  metric = 'euclidean',
  linkage = 'average',
} = {}) {
  const vars = colVars(X, n, p);
  const k = Math.min(topN, p);
  const cols = Array.from({ length: p }, (_, j) => j)
    .sort((a, b) => vars[b] - vars[a])
    .slice(0, k);

  // feature-major matrix F (k x n)
  const F = new Float64Array(k * n);
  cols.forEach((c, r) => {
    for (let i = 0; i < n; i++) F[r * n + i] = X[i * p + c];
  });
  if (rowScale === 'zscore' || rowScale === 'center') {
    for (let r = 0; r < k; r++) {
      let m = 0;
      for (let i = 0; i < n; i++) m += F[r * n + i];
      m /= n;
      let ss = 0;
      for (let i = 0; i < n; i++) ss += (F[r * n + i] - m) ** 2;
      const sd = rowScale === 'zscore' ? Math.sqrt(ss / Math.max(1, n - 1)) || 1 : 1;
      for (let i = 0; i < n; i++) F[r * n + i] = (F[r * n + i] - m) / sd;
    }
  }

  let sampleOrder = Array.from({ length: n }, (_, i) => i);
  let featureOrder = Array.from({ length: k }, (_, r) => r);
  let sampleDendro = null;
  let featureDendro = null;

  if (clusterSamples && n > 2) {
    // samples are columns of F -> rows of F^T
    const S = new Float64Array(n * k);
    for (let r = 0; r < k; r++) for (let i = 0; i < n; i++) S[i * k + r] = F[r * n + i];
    const D = pairwiseDistances(S, n, k, metric);
    const tree = hclust(D, n, linkage);
    sampleDendro = dendrogramSegments(tree.merges, n);
    sampleOrder = sampleDendro.order;
  }
  if (clusterFeatures && k > 2) {
    const D = pairwiseDistances(F, k, n, metric);
    const tree = hclust(D, k, linkage);
    featureDendro = dendrogramSegments(tree.merges, k);
    featureOrder = featureDendro.order;
  }

  const z = featureOrder.map((r) => sampleOrder.map((i) => F[r * n + i]));
  return {
    z,
    sampleOrder,
    featureIdx: featureOrder.map((r) => cols[r]),
    sampleDendro,
    featureDendro,
    kind: 'features',
    rowScale,
  };
}

/** Matrix heatmap (e.g. a relationship matrix) with optional clustering on 1 - normalized similarity. */
export function orderSquareMatrix(K, n, { linkage = 'average', cluster = true } = {}) {
  let order = Array.from({ length: n }, (_, i) => i);
  let dendro = null;
  if (cluster && n > 2) {
    // convert similarity to a correlation-like distance
    const d = new Float64Array(n);
    for (let i = 0; i < n; i++) d[i] = Math.sqrt(Math.max(1e-12, K[i * n + i]));
    const D = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        D[i * n + j] = i === j ? 0 : Math.max(0, 1 - K[i * n + j] / (d[i] * d[j]));
      }
    }
    const tree = hclust(D, n, linkage);
    dendro = dendrogramSegments(tree.merges, n);
    order = dendro.order;
  }
  return { order, dendro };
}
