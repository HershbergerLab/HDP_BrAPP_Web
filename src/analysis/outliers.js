/**
 * Sample outlier detection for high-dimensional phenotypes.
 *
 * Three complementary views, each with an explicit limit:
 *  - Hotelling T^2 on the first k PCs: samples far from the centre *within*
 *    the main variation (extreme but well modelled). Limit from the F
 *    distribution: T2_lim = k(m-1)/(m-k) * F(1-alpha; k, m-k).
 *  - Q residual / SPE: variation *not* captured by the k PCs (odd spectra,
 *    failed libraries). Limit by Jackson & Mudholkar (1979).
 *  - Standardized network connectivity Z.k (as in WGCNA's sample QC, Oldham
 *    et al. 2012): samples poorly correlated with the rest, flagged when
 *    Z.k < threshold (default -2.5).
 *
 * The PCA model can be refit robustly: after each pass, flagged samples are
 * left out of the fit and every sample is projected onto the refit model, so a
 * gross outlier cannot inflate the limits that should catch it.
 */
import { colMeans, colVars, gram, standardizeRows, normalQuantile } from './linalg.js';
import { pca } from './pca.js';
import { fQuantile } from './distributions.js';

export const DEFAULT_OUTLIER_OPTIONS = {
  nComponents: 0, // 0 = auto (smallest k reaching 80% variance, 2..10)
  alpha: 0.01,
  scaling: 'autoscale',
  useT2: true,
  useQ: true,
  useConnectivity: true,
  zkThreshold: -2.5,
  robustIterations: 2,
};

/** Project rows of X onto a fitted model; returns scores (k arrays) and SPE. */
function project(X, n, p, means, scales, loadings, k) {
  const scores = Array.from({ length: k }, () => new Float64Array(n));
  const spe = new Float64Array(n);
  const row = new Float64Array(p);
  for (let i = 0; i < n; i++) {
    const b = i * p;
    let ss = 0;
    for (let j = 0; j < p; j++) {
      let v = X[b + j] - means[j];
      if (scales) v /= scales[j];
      row[j] = v;
      ss += v * v;
    }
    let ts = 0;
    for (let c = 0; c < k; c++) {
      const L = loadings[c];
      let t = 0;
      for (let j = 0; j < p; j++) t += row[j] * L[j];
      scores[c][i] = t;
      ts += t * t;
    }
    spe[i] = Math.max(0, ss - ts);
  }
  return { scores, spe };
}

function scaleSubset(Xf, m, p, means, scales) {
  const out = new Float64Array(Xf.length);
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < p; j++) {
      let v = Xf[i * p + j] - means[j];
      if (scales) v /= scales[j];
      out[i * p + j] = v;
    }
  }
  return out;
}

/** Jackson-Mudholkar Q limit from the residual covariance eigenvalues. */
export function qLimit(residualEigen, alpha) {
  const t1 = residualEigen.reduce((a, l) => a + l, 0);
  const t2 = residualEigen.reduce((a, l) => a + l * l, 0);
  const t3 = residualEigen.reduce((a, l) => a + l * l * l, 0);
  if (!(t1 > 0) || !(t2 > 0)) return NaN;
  const h0 = 1 - (2 * t1 * t3) / (3 * t2 * t2);
  const z = normalQuantile(1 - alpha);
  if (h0 > 0) {
    const term = (z * Math.sqrt(2 * t2 * h0 * h0)) / t1 + 1 + (t2 * h0 * (h0 - 1)) / (t1 * t1);
    if (term > 0) return t1 * Math.pow(term, 1 / h0);
  }
  // Box (1954) approximation: Q ~ g * chi2(h)
  const g = t2 / t1;
  const h = (t1 * t1) / t2;
  const wh = 2 / (9 * h);
  return g * h * Math.pow(1 - wh + z * Math.sqrt(wh), 3);
}

/**
 * @param {Float64Array} X  n x p, imputed
 * @returns report with per-sample statistics and flags
 */
export function detectOutliers(X, n, p, options = {}) {
  const opts = { ...DEFAULT_OUTLIER_OPTIONS, ...options };
  if (n < 5) {
    return { skipped: true, reason: 'Outlier detection needs at least 5 samples.', n };
  }

  let fitRows = Array.from({ length: n }, (_, i) => i);
  let result = null;
  const iterations = Math.max(1, opts.robustIterations + 1);

  for (let it = 0; it < iterations; it++) {
    const m = fitRows.length;
    const Xf = new Float64Array(m * p);
    fitRows.forEach((r, i) => Xf.set(X.subarray(r * p, (r + 1) * p), i * p));
    const means = colMeans(Xf, m, p);
    let scales = null;
    if (opts.scaling === 'autoscale' || opts.scaling === 'pareto') {
      const v = colVars(Xf, m, p, means);
      scales = Float64Array.from(v, (x) => {
        const sd = Math.sqrt(x);
        const s = opts.scaling === 'pareto' ? Math.sqrt(sd) : sd;
        return s > 1e-12 ? s : 1;
      });
    }
    const Xs = scaleSubset(Xf, m, p, means, scales);
    const maxK = Math.max(1, Math.min(10, m - 2, p));
    const model = pca(Xs, m, p, { scaling: 'none', nComponents: maxK, loadings: true });

    let k = opts.nComponents > 0 ? Math.min(opts.nComponents, maxK) : 0;
    if (!k) {
      k = model.cumulative.findIndex((c) => c >= 0.8) + 1 || maxK;
      k = Math.max(2, Math.min(k, maxK));
    }
    k = Math.min(k, model.nComponents);

    const { scores, spe } = project(X, n, p, means, scales, model.loadings, k);

    // T^2 using the fit-set variance of each PC
    const t2 = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let c = 0; c < k; c++) {
        const v = model.variance[c];
        if (v > 1e-15) s += (scores[c][i] * scores[c][i]) / v;
      }
      t2[i] = s;
    }
    const t2Limit = m - k > 0 ? ((k * (m - 1)) / (m - k)) * fQuantile(1 - opts.alpha, k, m - k) : NaN;

    // residual covariance eigenvalues (all components beyond k)
    const denom = Math.max(1, m - 1);
    const resid = Array.from(model.eigenvaluesAll.slice(k))
      .map((l) => Math.max(0, l) / denom)
      .filter((l) => l > 0);
    const qLim = resid.length ? qLimit(resid, opts.alpha) : NaN;

    result = { k, model, scores, t2, t2Limit, spe, qLimit: qLim, fitRows: fitRows.slice() };

    // robust refit: drop flagged from the fit set
    const flaggedNow = [];
    for (let i = 0; i < n; i++) {
      if ((opts.useT2 && t2[i] > t2Limit) || (opts.useQ && Number.isFinite(qLim) && spe[i] > qLim)) flaggedNow.push(i);
    }
    const flaggedSet = new Set(flaggedNow);
    const next = [];
    for (let i = 0; i < n; i++) if (!flaggedSet.has(i)) next.push(i);
    const unchanged = next.length === fitRows.length && next.every((r, i) => r === fitRows[i]);
    // Stop if the fit set is stable, or refitting would discard more than half the samples.
    if (it === iterations - 1 || unchanged || next.length < Math.max(5, Math.ceil(n * 0.5))) break;
    fitRows = next;
  }

  // connectivity (uses all samples)
  let zk = null;
  if (opts.useConnectivity && p >= 3) {
    const Z = standardizeRows(X, n, p);
    const G = gram(Z, n, p);
    const denom = Math.max(1, p - 1);
    const kconn = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const r = Math.max(-1, Math.min(1, G[i * n + j] / denom));
        const a = (0.5 + 0.5 * r) ** 2;
        s += a;
      }
      kconn[i] = s;
    }
    const mean = kconn.reduce((a, v) => a + v, 0) / n;
    const sd = Math.sqrt(kconn.reduce((a, v) => a + (v - mean) ** 2, 0) / Math.max(1, n - 1));
    zk = Float64Array.from(kconn, (v) => (sd > 1e-12 ? (v - mean) / sd : 0));
  }

  const flags = [];
  const flagged = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const f = {
      t2: opts.useT2 && result.t2[i] > result.t2Limit,
      q: opts.useQ && Number.isFinite(result.qLimit) && result.spe[i] > result.qLimit,
      zk: !!(opts.useConnectivity && zk && zk[i] < opts.zkThreshold),
    };
    flags.push(f);
    flagged[i] = f.t2 || f.q || f.zk ? 1 : 0;
  }

  return {
    skipped: false,
    n,
    nComponents: result.k,
    explained: result.model.explained.slice(0, result.k),
    cumulative: result.model.cumulative[result.k - 1],
    alpha: opts.alpha,
    t2: result.t2,
    t2Limit: result.t2Limit,
    q: result.spe,
    qLimit: result.qLimit,
    zk,
    zkThreshold: opts.zkThreshold,
    flags,
    flagged,
    nFlagged: flagged.reduce((a, v) => a + v, 0),
    pc1: result.scores[0],
    pc2: result.scores[1] ?? new Float64Array(n),
    fitSize: result.fitRows.length,
    options: opts,
  };
}
