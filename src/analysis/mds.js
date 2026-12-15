/**
 * Classical (Torgerson / principal coordinates) multidimensional scaling.
 *
 *   B = -1/2 J D^(2) J,  J = I - 11^T/n
 *   coordinates_k = u_k * sqrt(lambda_k) for positive eigenvalues
 *
 * With Euclidean distance on centered data this equals PCA scores; other
 * metrics (correlation, Manhattan, cosine) give a genuinely different map.
 */
import { pairwiseDistances, scaleColumns, symEigen } from './linalg.js';

export function classicalMDSFromDistances(D, n, k = 3) {
  if (n < 3) throw new Error('MDS needs at least 3 samples.');
  const B = new Float64Array(n * n);
  const rowMean = new Float64Array(n);
  let grand = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const d2 = D[i * n + j] * D[i * n + j];
      B[i * n + j] = d2;
      rowMean[i] += d2;
    }
    grand += rowMean[i];
    rowMean[i] /= n;
  }
  grand /= n * n;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      B[i * n + j] = -0.5 * (B[i * n + j] - rowMean[i] - rowMean[j] + grand);
    }
  }
  const kk = Math.min(k, n - 1);
  const eig = symEigen(B, n, kk);
  const coords = [];
  for (let c = 0; c < kk; c++) {
    const lam = eig.values[c];
    const s = lam > 0 ? Math.sqrt(lam) : 0;
    const u = eig.vectors[c];
    // deterministic sign
    let best = 0;
    for (let i = 0; i < n; i++) if (Math.abs(u[i]) > Math.abs(best)) best = u[i];
    const sign = best < 0 ? -1 : 1;
    coords.push(Float64Array.from(u, (v) => sign * v * s));
  }
  let sumAbs = 0;
  let sumPos = 0;
  for (let i = 0; i < n; i++) {
    sumAbs += Math.abs(eig.values[i]);
    if (eig.values[i] > 0) sumPos += eig.values[i];
  }
  const eigenvalues = Array.from(eig.values.slice(0, kk));
  return {
    coords,
    eigenvalues,
    // Goodness of fit (Mardia): share of |eigenvalues| captured by the first k dims
    gof: eigenvalues.map((_, c) => eigenvalues.slice(0, c + 1).reduce((a, v) => a + Math.max(0, v), 0) / (sumAbs || 1)),
    proportion: eigenvalues.map((v) => Math.max(0, v) / (sumPos || 1)),
    negativeEigen: eig.values.some((v) => v < -1e-8 * (sumAbs || 1)),
    dims: kk,
  };
}

export function classicalMDS(X, n, p, { metric = 'euclidean', scaling = 'center', dims = 3 } = {}) {
  const { X: Xs } = scaleColumns(X, n, p, scaling);
  const D = pairwiseDistances(Xs, n, p, metric);
  return { ...classicalMDSFromDistances(D, n, dims), metric, scaling };
}
