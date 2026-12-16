/**
 * Phenomic relationship matrices for phenomic prediction (GBLUP-style models
 * with a phenomic kernel in place of a genomic one).
 *
 * Methods (n = samples or aggregated groups, p = features):
 *  - 'standardized': Z Z^T / p with Z = column-standardized features.
 *        Phenomic relationship of Rincent et al. (2018), the usual default.
 *  - 'centered':     Xc Xc^T / (tr(Xc Xc^T)/n), centred features with the
 *        matrix rescaled so the mean diagonal is 1 (VanRaden-style).
 *  - 'breedbase':    X X^T / p on the cleaned values *without centering*. This is
 *        what Breedbase's HighDimensionalPhenotypesRelationshipMatrix computes,
 *        provided for compatibility.
 *  - 'correlation':  Pearson correlation between samples.
 *  - 'cosine':       cosine similarity between samples.
 *
 * aggregateBy: average replicate samples of the same germplasm (or any
 * metadata field) before computing, so the matrix is between genotypes.
 */
import { scaleColumns, gram, rowCorrelation, normalizeRows, symEigen } from './linalg.js';

export function aggregateRows(X, n, p, samples, key) {
  if (!key) return { X, n, names: samples.map((s) => s.name ?? s.id), groupSizes: null, missingKey: 0 };
  const groups = new Map();
  let missingKey = 0;
  samples.forEach((s, i) => {
    let g = s[key];
    if (g === undefined || g === null || g === '') {
      missingKey++;
      g = `${s.name ?? s.id}`;
    }
    g = String(g);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(i);
  });
  const names = [...groups.keys()];
  const m = names.length;
  const out = new Float64Array(m * p);
  const groupSizes = [];
  names.forEach((g, gi) => {
    const rows = groups.get(g);
    groupSizes.push(rows.length);
    for (const r of rows) for (let j = 0; j < p; j++) out[gi * p + j] += X[r * p + j];
    for (let j = 0; j < p; j++) out[gi * p + j] /= rows.length;
  });
  return { X: out, n: m, names, groupSizes, missingKey };
}

export function relationshipMatrix(X, n, p, samples, { method = 'standardized', aggregateBy = '', ridge = 0, eigenCheck = true } = {}) {
  const agg = aggregateRows(X, n, p, samples, aggregateBy);
  const m = agg.n;
  if (m < 2) throw new Error('Need at least 2 samples (or groups) for a relationship matrix.');
  let K;
  switch (method) {
    case 'breedbase': {
      K = gram(agg.X, m, p);
      for (let i = 0; i < K.length; i++) K[i] /= p;
      break;
    }
    case 'centered': {
      const { X: Xc } = scaleColumns(agg.X, m, p, 'center');
      K = gram(Xc, m, p);
      let tr = 0;
      for (let i = 0; i < m; i++) tr += K[i * m + i];
      const s = tr / m || 1;
      for (let i = 0; i < K.length; i++) K[i] /= s;
      break;
    }
    case 'correlation':
      K = rowCorrelation(agg.X, m, p);
      break;
    case 'cosine': {
      K = gram(normalizeRows(agg.X, m, p), m, p);
      break;
    }
    case 'standardized':
    default: {
      const { X: Z } = scaleColumns(agg.X, m, p, 'autoscale');
      K = gram(Z, m, p);
      for (let i = 0; i < K.length; i++) K[i] /= p;
    }
  }
  if (ridge > 0) for (let i = 0; i < m; i++) K[i * m + i] += ridge;

  let diag = 0;
  let off = 0;
  let offMin = Infinity;
  let offMax = -Infinity;
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < m; j++) {
      const v = K[i * m + j];
      if (i === j) diag += v;
      else {
        off += v;
        if (v < offMin) offMin = v;
        if (v > offMax) offMax = v;
      }
    }
  }
  const stats = {
    meanDiag: diag / m,
    meanOffDiag: off / (m * (m - 1)),
    minOffDiag: offMin,
    maxOffDiag: offMax,
    minEigen: null,
    maxEigen: null,
    positiveDefinite: null,
  };
  if (eigenCheck && m <= 3000) {
    const { values } = symEigen(K, m, 0);
    stats.maxEigen = values[0];
    stats.minEigen = values[m - 1];
    stats.positiveDefinite = values[m - 1] > 1e-8 * Math.abs(values[0]);
  }
  return { K, n: m, names: agg.names, groupSizes: agg.groupSizes, missingKey: agg.missingKey, method, aggregateBy, ridge, stats };
}
