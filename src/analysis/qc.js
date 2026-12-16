/**
 * QC / preprocessing pipeline. Pure function: raw Dataset + config -> cleaned
 * Dataset + a log of what happened at each step. The cleaned dataset is
 * unscaled; each analysis tool applies its own centering/scaling.
 *
 * Order of operations:
 *   1. feature window (numeric positions, e.g. wavelengths)
 *   2. missingness filters (features, then samples)
 *   3. transform (log2(x+1), log10(x+1), log2, CPM + log2)
 *   4. impute remaining missing values (per feature)
 *   5. spectral preprocessing (SNV, Savitzky-Golay derivative)
 *   6. drop constant features
 *   7. feature filters (drop list, keep list, min mean, min variance, top-N variance)
 *   8. outlier detection on the remaining samples
 *   9. sample exclusion (manual + accepted outliers) and final constant-feature drop
 */
import { subsetDataset, range } from '../data/dataset.js';
import { colMeans, colVars, median } from './linalg.js';
import { detectOutliers, DEFAULT_OUTLIER_OPTIONS } from './outliers.js';
import { Matrix, inverse } from 'ml-matrix';

export const DEFAULT_QC = {
  featureRange: null, // [lo, hi] on numeric feature positions
  maxFeatureMissing: 0.2,
  maxSampleMissing: 0.5,
  transform: 'none', // none | log2p1 | log10p1 | log2 | cpm_log2
  impute: 'mean', // mean | median | zero | halfmin
  snv: false,
  derivative: 0, // 0 | 1 | 2
  sgWindow: 11,
  sgPolyorder: 2,
  dropFeatures: [],
  keepFeatures: [],
  minMean: 0,
  minVariance: 0,
  topN: 0,
  outliers: { enabled: true, ...DEFAULT_OUTLIER_OPTIONS },
  autoExclude: false,
  excludedSamples: [], // manual exclusions (sample ids)
  includedSamples: [], // keep even if flagged (sample ids)
};

export function qcDefaultsFor(modalityDefaults = {}) {
  return { ...DEFAULT_QC, ...modalityDefaults, outliers: { ...DEFAULT_QC.outliers } };
}

/* ---------------- transforms ---------------- */

export function applyTransform(X, n, p, transform) {
  let invalid = 0;
  const out = new Float64Array(X.length);
  if (transform === 'none') {
    out.set(X);
    return { X: out, invalid };
  }
  if (transform === 'cpm_log2') {
    for (let i = 0; i < n; i++) {
      const b = i * p;
      let lib = 0;
      for (let j = 0; j < p; j++) {
        const v = X[b + j];
        if (v === v && v > 0) lib += v;
      }
      for (let j = 0; j < p; j++) {
        const v = X[b + j];
        if (v !== v) out[b + j] = NaN;
        else if (v < 0) {
          out[b + j] = NaN;
          invalid++;
        } else out[b + j] = Math.log2((lib > 0 ? (v / lib) * 1e6 : 0) + 1);
      }
    }
    return { X: out, invalid };
  }
  const f = {
    log2p1: (v) => (v > -1 ? Math.log2(v + 1) : NaN),
    log10p1: (v) => (v > -1 ? Math.log10(v + 1) : NaN),
    log2: (v) => (v > 0 ? Math.log2(v) : NaN),
  }[transform];
  if (!f) throw new Error(`Unknown transform ${transform}`);
  for (let i = 0; i < X.length; i++) {
    const v = X[i];
    if (v !== v) out[i] = NaN;
    else {
      const t = f(v);
      if (t !== t) invalid++;
      out[i] = t;
    }
  }
  return { X: out, invalid };
}

export function impute(X, n, p, method) {
  const out = Float64Array.from(X);
  let filled = 0;
  for (let j = 0; j < p; j++) {
    let fill = 0;
    const col = [];
    for (let i = 0; i < n; i++) {
      const v = X[i * p + j];
      if (v === v) col.push(v);
    }
    if (col.length === n) continue;
    if (!col.length) fill = 0;
    else if (method === 'mean') fill = col.reduce((a, v) => a + v, 0) / col.length;
    else if (method === 'median') fill = median(col);
    else if (method === 'halfmin') fill = Math.min(...col) / 2;
    else fill = 0;
    for (let i = 0; i < n; i++) {
      if (out[i * p + j] !== out[i * p + j]) {
        out[i * p + j] = fill;
        filled++;
      }
    }
  }
  return { X: out, filled };
}

/** Standard normal variate: centre and scale each spectrum (row). */
export function snv(X, n, p) {
  const out = new Float64Array(X.length);
  for (let i = 0; i < n; i++) {
    const b = i * p;
    let m = 0;
    for (let j = 0; j < p; j++) m += X[b + j];
    m /= p;
    let ss = 0;
    for (let j = 0; j < p; j++) ss += (X[b + j] - m) ** 2;
    const sd = Math.sqrt(ss / Math.max(1, p - 1)) || 1;
    for (let j = 0; j < p; j++) out[b + j] = (X[b + j] - m) / sd;
  }
  return out;
}

/**
 * Savitzky-Golay filter weights. weights[t + h] gives the convolution weights
 * for evaluating the fitted polynomial's `deriv`-th derivative at offset t from
 * the window start's centre (t in -h..h); interior points use t = 0, edges use
 * the first/last window (scipy's mode="interp").
 */
export function savgolWeights(window, polyorder, deriv) {
  if (window % 2 === 0) window += 1;
  const h = (window - 1) / 2;
  const q = Math.min(polyorder, window - 1);
  const A = [];
  for (let i = -h; i <= h; i++) {
    const row = [];
    for (let k = 0; k <= q; k++) row.push(i ** k);
    A.push(row);
  }
  const Am = new Matrix(A);
  const pinv = inverse(Am.transpose().mmul(Am)).mmul(Am.transpose()); // (q+1) x window
  const fall = (k, d) => {
    let r = 1;
    for (let i = 0; i < d; i++) r *= k - i;
    return r;
  };
  const weights = [];
  for (let t = -h; t <= h; t++) {
    const w = new Float64Array(window);
    for (let i = 0; i < window; i++) {
      let s = 0;
      for (let k = deriv; k <= q; k++) s += pinv.get(k, i) * fall(k, deriv) * t ** (k - deriv);
      w[i] = s;
    }
    weights.push(w);
  }
  return { weights, h, window };
}

export function savgol(X, n, p, { window = 11, polyorder = 2, deriv = 0 } = {}) {
  const { weights, h, window: w } = savgolWeights(window, polyorder, deriv);
  if (p < w) throw new Error(`Savitzky-Golay window (${w}) is wider than the number of features (${p}).`);
  const out = new Float64Array(X.length);
  const center = weights[h];
  for (let i = 0; i < n; i++) {
    const b = i * p;
    for (let j = 0; j < p; j++) {
      let start;
      let wt;
      if (j < h) {
        start = 0;
        wt = weights[j];
      } else if (j > p - 1 - h) {
        start = p - w;
        wt = weights[j - start];
      } else {
        start = j - h;
        wt = center;
      }
      let s = 0;
      for (let k = 0; k < w; k++) s += wt[k] * X[b + start + k];
      out[b + j] = s;
    }
  }
  return out;
}

/* ---------------- pipeline ---------------- */

function withValues(ds, values) {
  return { ...ds, values };
}

function nonConstantColumns(X, n, p) {
  const v = colVars(X, n, p);
  const keep = [];
  for (let j = 0; j < p; j++) if (v[j] > 1e-12) keep.push(j);
  return keep;
}

/**
 * @param {object} raw Dataset
 * @param {object} cfg QC config (see DEFAULT_QC)
 */
export function runQC(raw, cfg = DEFAULT_QC) {
  const config = { ...DEFAULT_QC, ...cfg, outliers: { ...DEFAULT_QC.outliers, ...(cfg.outliers || {}) } };
  const log = [];
  const removedSamples = [];
  let ds = raw;
  const note = (step, detail) => log.push({ step, detail, nSamples: ds.nRows, nFeatures: ds.nCols });
  note('Loaded', `${raw.nRows} samples × ${raw.nCols} features`);

  // 1. feature window
  if (config.featureRange && ds.features.every((f) => Number.isFinite(f.position))) {
    const [lo, hi] = config.featureRange.map(Number);
    if (Number.isFinite(lo) || Number.isFinite(hi)) {
      const cols = [];
      ds.features.forEach((f, j) => {
        if ((!Number.isFinite(lo) || f.position >= lo) && (!Number.isFinite(hi) || f.position <= hi)) cols.push(j);
      });
      const before = ds.nCols;
      ds = subsetDataset(ds, null, cols);
      note('Feature window', `kept positions ${Number.isFinite(lo) ? lo : '−∞'}–${Number.isFinite(hi) ? hi : '∞'} (${before - ds.nCols} removed)`);
    }
  }

  // 2. missingness
  {
    const { nRows: n, nCols: p, values: X } = ds;
    const featMissing = new Float64Array(p);
    for (let i = 0; i < n; i++) for (let j = 0; j < p; j++) if (X[i * p + j] !== X[i * p + j]) featMissing[j]++;
    const cols = [];
    for (let j = 0; j < p; j++) if (featMissing[j] / n <= config.maxFeatureMissing) cols.push(j);
    if (cols.length < p) {
      ds = subsetDataset(ds, null, cols);
      note('Feature missingness', `${p - cols.length} feature(s) with > ${(config.maxFeatureMissing * 100).toFixed(0)}% missing removed`);
    }
    const n2 = ds.nRows;
    const p2 = ds.nCols;
    const rows = [];
    for (let i = 0; i < n2; i++) {
      let miss = 0;
      for (let j = 0; j < p2; j++) if (ds.values[i * p2 + j] !== ds.values[i * p2 + j]) miss++;
      if (p2 && miss / p2 > config.maxSampleMissing) {
        removedSamples.push({ id: ds.samples[i].id, name: ds.samples[i].name, reason: `${((100 * miss) / p2).toFixed(0)}% missing` });
      } else rows.push(i);
    }
    if (rows.length < n2) {
      ds = subsetDataset(ds, rows, null);
      note('Sample missingness', `${n2 - rows.length} sample(s) with > ${(config.maxSampleMissing * 100).toFixed(0)}% missing removed`);
    }
  }
  if (!ds.nRows || !ds.nCols) throw new Error('No data left after missing-value filters. Relax the thresholds.');

  // 3. transform
  if (config.transform && config.transform !== 'none') {
    const { X, invalid } = applyTransform(ds.values, ds.nRows, ds.nCols, config.transform);
    ds = withValues(ds, X);
    const labels = { log2p1: 'log2(x+1)', log10p1: 'log10(x+1)', log2: 'log2(x)', cpm_log2: 'CPM normalisation + log2(x+1)' };
    note('Transform', `${labels[config.transform]}${invalid ? `; ${invalid} value(s) outside the domain set to missing` : ''}`);
  }

  // 4. impute
  {
    const { X, filled } = impute(ds.values, ds.nRows, ds.nCols, config.impute);
    ds = withValues(ds, X);
    if (filled) note('Imputation', `${filled.toLocaleString()} missing value(s) filled with feature ${config.impute === 'halfmin' ? 'half-minimum' : config.impute}`);
  }

  // 5. spectral preprocessing
  if (config.snv) {
    ds = withValues(ds, snv(ds.values, ds.nRows, ds.nCols));
    note('SNV', 'each sample centred and scaled to unit variance');
  }
  if (config.derivative > 0) {
    ds = withValues(
      ds,
      savgol(ds.values, ds.nRows, ds.nCols, { window: config.sgWindow, polyorder: config.sgPolyorder, deriv: config.derivative }),
    );
    note('Derivative', `Savitzky–Golay ${config.derivative === 1 ? '1st' : '2nd'} derivative (window ${config.sgWindow}, order ${config.sgPolyorder})`);
  }

  // 6. constant features
  {
    const keep = nonConstantColumns(ds.values, ds.nRows, ds.nCols);
    if (keep.length < ds.nCols) {
      const removed = ds.nCols - keep.length;
      ds = subsetDataset(ds, null, keep);
      note('Constant features', `${removed} zero-variance feature(s) removed`);
    }
  }

  // 7. feature filters
  if (config.dropFeatures?.length) {
    const drop = new Set(config.dropFeatures.map(String));
    const cols = range(ds.nCols).filter((j) => !drop.has(ds.features[j].id));
    const removed = ds.nCols - cols.length;
    ds = subsetDataset(ds, null, cols);
    note('Drop list', `${removed} feature(s) removed`);
  }
  if (config.keepFeatures?.length) {
    const keep = new Set(config.keepFeatures.map(String));
    const cols = range(ds.nCols).filter((j) => keep.has(ds.features[j].id));
    ds = subsetDataset(ds, null, cols);
    note('Keep list', `restricted to ${cols.length} of ${keep.size} listed feature(s)`);
  }
  if (config.minMean > 0 || config.minVariance > 0 || config.topN > 0) {
    const means = colMeans(ds.values, ds.nRows, ds.nCols);
    const vars = colVars(ds.values, ds.nRows, ds.nCols, means);
    let cols = range(ds.nCols);
    if (config.minMean > 0) {
      const before = cols.length;
      cols = cols.filter((j) => means[j] >= config.minMean);
      note('Min mean', `${before - cols.length} feature(s) with mean < ${config.minMean} removed`);
    }
    if (config.minVariance > 0) {
      const before = cols.length;
      cols = cols.filter((j) => vars[j] >= config.minVariance);
      note('Min variance', `${before - cols.length} feature(s) with variance < ${config.minVariance} removed`);
    }
    if (config.topN > 0 && cols.length > config.topN) {
      cols = cols.sort((a, b) => vars[b] - vars[a]).slice(0, config.topN).sort((a, b) => a - b);
      note('Top-N variance', `kept the ${config.topN} most variable features`);
    }
    ds = subsetDataset(ds, null, cols);
  }
  if (!ds.nCols) throw new Error('All features were filtered out. Relax the feature filters.');

  // 8. outlier detection (samples not manually excluded)
  const manual = new Set((config.excludedSamples || []).map(String));
  const included = new Set((config.includedSamples || []).map(String));
  const candidateRows = range(ds.nRows).filter((i) => !manual.has(ds.samples[i].id));
  let outliers = null;
  if (config.outliers?.enabled && candidateRows.length >= 5) {
    const sub = subsetDataset(ds, candidateRows, null);
    const report = detectOutliers(sub.values, sub.nRows, sub.nCols, config.outliers);
    outliers = { ...report, sampleIds: sub.samples.map((s) => s.id), sampleNames: sub.samples.map((s) => s.name) };
  }

  // 9. exclusion
  const exclude = new Set(manual);
  if (outliers && !outliers.skipped && config.autoExclude) {
    outliers.sampleIds.forEach((id, i) => {
      if (outliers.flagged[i] && !included.has(id)) exclude.add(id);
    });
  }
  if (exclude.size) {
    const rows = [];
    ds.samples.forEach((s, i) => {
      if (exclude.has(s.id)) {
        removedSamples.push({
          id: s.id,
          name: s.name,
          reason: manual.has(s.id) ? 'excluded manually' : 'flagged outlier',
        });
      } else rows.push(i);
    });
    const before = ds.nRows;
    ds = subsetDataset(ds, rows, null);
    note('Sample exclusion', `${before - ds.nRows} sample(s) excluded`);
    const keep = nonConstantColumns(ds.values, ds.nRows, ds.nCols);
    if (keep.length < ds.nCols) ds = subsetDataset(ds, null, keep);
  }
  if (ds.nRows < 3) throw new Error('Fewer than 3 samples remain after QC.');

  note('Cleaned', `${ds.nRows} samples × ${ds.nCols} features`);
  return { dataset: { ...ds, warnings: [] }, log, removedSamples, outliers, config };
}
