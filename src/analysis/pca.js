/**
 * Principal component analysis.
 *
 * Uses whichever of the n x n Gram matrix (X X^T) or the p x p cross-product
 * (X^T X) is smaller. HDP data almost always has p >> n (thousands of genes or
 * wavelengths, hundreds of samples), so the Gram path is the usual one and
 * avoids ever forming a p x p covariance matrix.
 */
import { scaleColumns, gram, crossprod, symEigen } from './linalg.js';

/**
 * @param {Float64Array} X  n x p, no missing values
 * @param {number} n
 * @param {number} p
 * @param {{scaling?: string, nComponents?: number, loadings?: boolean}} opts
 * @returns {{
 *   scores: Float64Array[],      // one Float64Array(n) per component
 *   loadings: Float64Array[]|null, // one Float64Array(p) per component (unit length)
 *   variance: number[],          // variance of each PC
 *   explained: number[],         // fraction of total variance
 *   cumulative: number[],
 *   totalVariance: number,
 *   eigenvaluesAll: Float64Array, // all eigenvalues of the smaller matrix (sum of squares units)
 *   residualSS: Float64Array|null, // per-sample squared residual after nComponents (Q / SPE)
 *   nComponents: number
 * }}
 */
export function pca(X, n, p, { scaling = 'center', nComponents = 10, loadings = true, residuals = false } = {}) {
  if (n < 2) throw new Error('PCA needs at least 2 samples.');
  if (p < 1) throw new Error('PCA needs at least 1 feature.');
  const { X: Xs } = scaleColumns(X, n, p, scaling);
  const maxK = Math.max(1, Math.min(nComponents, n - (scaling === 'none' ? 0 : 1), p));

  let totalSS = 0;
  for (let i = 0; i < Xs.length; i++) totalSS += Xs[i] * Xs[i];
  const denom = Math.max(1, n - 1);

  const scores = [];
  const load = loadings ? [] : null;
  let eig;

  if (n <= p) {
    const G = gram(Xs, n, p);
    eig = symEigen(G, n, maxK);
    for (let c = 0; c < maxK; c++) {
      const lam = Math.max(0, eig.values[c]);
      const u = eig.vectors[c];
      const sq = Math.sqrt(lam);
      const sc = new Float64Array(n);
      for (let i = 0; i < n; i++) sc[i] = u[i] * sq;
      scores.push(sc);
      if (loadings) {
        // v = X^T u / sqrt(lambda)
        const v = new Float64Array(p);
        if (sq > 1e-12) {
          for (let i = 0; i < n; i++) {
            const ui = u[i] / sq;
            if (ui === 0) continue;
            const b = i * p;
            for (let j = 0; j < p; j++) v[j] += Xs[b + j] * ui;
          }
        }
        load.push(v);
      }
    }
  } else {
    const C = crossprod(Xs, n, p);
    eig = symEigen(C, p, maxK);
    for (let c = 0; c < maxK; c++) {
      const v = eig.vectors[c];
      const sc = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        let s = 0;
        const b = i * p;
        for (let j = 0; j < p; j++) s += Xs[b + j] * v[j];
        sc[i] = s;
      }
      scores.push(sc);
      if (loadings) load.push(Float64Array.from(v));
    }
  }

  // Deterministic signs: make the largest-magnitude loading (or score) positive.
  for (let c = 0; c < maxK; c++) {
    const ref = loadings ? load[c] : scores[c];
    let best = 0;
    for (let j = 0; j < ref.length; j++) if (Math.abs(ref[j]) > Math.abs(best)) best = ref[j];
    if (best < 0) {
      scores[c].forEach((v, i) => (scores[c][i] = -v));
      if (loadings) load[c].forEach((v, j) => (load[c][j] = -v));
    }
  }

  const variance = [];
  for (let c = 0; c < maxK; c++) variance.push(Math.max(0, eig.values[c]) / denom);
  const totalVariance = totalSS / denom;
  const explained = variance.map((v) => (totalVariance > 0 ? v / totalVariance : 0));
  const cumulative = [];
  explained.reduce((acc, v) => {
    cumulative.push(acc + v);
    return acc + v;
  }, 0);

  let residualSS = null;
  if (residuals) {
    residualSS = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let ss = 0;
      const b = i * p;
      for (let j = 0; j < p; j++) ss += Xs[b + j] * Xs[b + j];
      let t = 0;
      for (let c = 0; c < maxK; c++) t += scores[c][i] * scores[c][i];
      residualSS[i] = Math.max(0, ss - t);
    }
  }

  return {
    scores,
    loadings: load,
    variance,
    explained,
    cumulative,
    totalVariance,
    eigenvaluesAll: eig.values,
    residualSS,
    nComponents: maxK,
    scaling,
  };
}
