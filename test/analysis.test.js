import { describe, it, expect } from 'vitest';
import { pca } from '../src/analysis/pca.js';
import { classicalMDS } from '../src/analysis/mds.js';
import { hclust, cutree, leafOrder, kmeans, silhouette, dendrogramSegments } from '../src/analysis/cluster.js';
import { pairwiseDistances, scaleColumns, gram, rng, chiSquareQuantile, normalQuantile } from '../src/analysis/linalg.js';
import { fQuantile } from '../src/analysis/distributions.js';
import { detectOutliers, qLimit } from '../src/analysis/outliers.js';
import { runQC, savgol, snv, applyTransform, impute } from '../src/analysis/qc.js';
import { relationshipMatrix } from '../src/analysis/relationship.js';
import { featureHeatmap, sampleCorrelationHeatmap } from '../src/analysis/heatmap.js';
import { createDataset } from '../src/data/dataset.js';

function gaussian(rand) {
  const u = Math.max(1e-12, rand());
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** n samples x p features with `groups` well-separated cluster centres */
function synthetic(n, p, { groups = 1, sep = 10, seed = 1, noise = 1 } = {}) {
  const rand = rng(seed);
  const centres = Array.from({ length: groups }, () => Array.from({ length: p }, () => gaussian(rand) * sep));
  const X = new Float64Array(n * p);
  const labels = [];
  for (let i = 0; i < n; i++) {
    const g = i % groups;
    labels.push(g);
    for (let j = 0; j < p; j++) X[i * p + j] = centres[g][j] + gaussian(rand) * noise + 5;
  }
  return { X, labels };
}

const close = (a, b, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(tol);

describe('distributions', () => {
  it('normal quantile', () => {
    close(normalQuantile(0.975), 1.959964, 1e-5);
    close(normalQuantile(0.5), 0, 1e-9);
  });
  it('F quantile matches tables', () => {
    close(fQuantile(0.95, 2, 10), 4.102821, 1e-4);
    close(fQuantile(0.99, 5, 20), 4.102685, 1e-3);
    close(fQuantile(0.95, 1, 30), 4.170877, 1e-4);
  });
  it('chi-square quantile (Wilson-Hilferty)', () => {
    close(chiSquareQuantile(0.95, 10), 18.307, 0.1);
  });
});

describe('PCA', () => {
  it('Gram (n<=p) and covariance (n>p) paths agree', () => {
    const { X } = synthetic(12, 6, { groups: 2 });
    const a = pca(X, 12, 6, { scaling: 'autoscale', nComponents: 4 }); // covariance path
    // pad features so the Gram path is used: duplicate columns preserves structure
    const p2 = 18;
    const X2 = new Float64Array(12 * p2);
    for (let i = 0; i < 12; i++) for (let j = 0; j < p2; j++) X2[i * p2 + j] = X[i * 6 + (j % 6)];
    const b = pca(X2, 12, p2, { scaling: 'autoscale', nComponents: 4 });
    for (let c = 0; c < 3; c++) close(a.explained[c], b.explained[c], 1e-8);
    for (let i = 0; i < 12; i++) close(Math.abs(a.scores[0][i]) * Math.sqrt(3), Math.abs(b.scores[0][i]), 1e-6);
  });

  it('explained variance sums to 1 when all components are kept', () => {
    const { X } = synthetic(10, 30);
    const r = pca(X, 10, 30, { nComponents: 20 });
    close(r.cumulative[r.cumulative.length - 1], 1, 1e-8);
    expect(r.nComponents).toBe(9);
  });

  it('scores = centred X times loadings, and loadings are orthonormal', () => {
    const { X } = synthetic(8, 20, { groups: 2 });
    const r = pca(X, 8, 20, { nComponents: 3 });
    const { X: Xc } = scaleColumns(X, 8, 20, 'center');
    for (let c = 0; c < 3; c++) {
      let norm = 0;
      for (let j = 0; j < 20; j++) norm += r.loadings[c][j] ** 2;
      close(norm, 1, 1e-8);
      for (let i = 0; i < 8; i++) {
        let s = 0;
        for (let j = 0; j < 20; j++) s += Xc[i * 20 + j] * r.loadings[c][j];
        close(s, r.scores[c][i], 1e-8);
      }
    }
    let dot = 0;
    for (let j = 0; j < 20; j++) dot += r.loadings[0][j] * r.loadings[1][j];
    close(dot, 0, 1e-8);
  });

  it('PC1 separates two groups', () => {
    const { X, labels } = synthetic(20, 50, { groups: 2 });
    const r = pca(X, 20, 50, { nComponents: 2 });
    const signs = new Set(labels.map((g, i) => `${g}:${Math.sign(r.scores[0][i])}`));
    expect(signs.size).toBe(2);
  });
});

describe('MDS', () => {
  it('Euclidean classical MDS reproduces PCA scores up to sign', () => {
    const { X } = synthetic(10, 15, { groups: 3 });
    const m = classicalMDS(X, 10, 15, { metric: 'euclidean', scaling: 'center', dims: 2 });
    const r = pca(X, 10, 15, { nComponents: 2 });
    for (let c = 0; c < 2; c++) for (let i = 0; i < 10; i++) close(Math.abs(m.coords[c][i]), Math.abs(r.scores[c][i]), 1e-6);
  });
  it('supports correlation distance', () => {
    const { X } = synthetic(10, 15, { groups: 2 });
    const m = classicalMDS(X, 10, 15, { metric: 'correlation', dims: 2 });
    expect(m.coords).toHaveLength(2);
    expect(m.gof[1]).toBeGreaterThan(0);
  });
});

describe('clustering', () => {
  it('hclust on a tiny example', () => {
    // points on a line: 0, 1, 5, 6, 20
    const pts = [0, 1, 5, 6, 20];
    const n = pts.length;
    const D = new Float64Array(n * n);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) D[i * n + j] = Math.abs(pts[i] - pts[j]);
    const single = hclust(D, n, 'single');
    expect(single.merges[0].slice(0, 3)).toEqual([0, 1, 1]);
    expect(single.merges[1].slice(0, 3)).toEqual([2, 3, 1]);
    expect(single.merges[2][2]).toBe(4);
    expect(single.merges[3][2]).toBe(14);
    const avg = hclust(D, n, 'average');
    // average linkage between {0,1} and {5,6}: (5+6+4+5)/4 = 5
    expect(avg.merges[2][2]).toBe(5);
    const comp = hclust(D, n, 'complete');
    expect(comp.merges[2][2]).toBe(6);
    expect(Array.from(cutree(avg.merges, n, 3))).toEqual([0, 0, 1, 1, 2]);
    expect(leafOrder(avg.merges, n).sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it('ward linkage matches the variance-increase definition', () => {
    // two points at 0 and 2 -> merge height (ward.D2) = |a-b| = 2
    const pts = [0, 2, 10];
    const n = 3;
    const D = new Float64Array(9);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) D[i * n + j] = Math.abs(pts[i] - pts[j]);
    const w = hclust(D, n, 'ward');
    close(w.merges[0][2], 2);
    // R: hclust(dist(c(0,2,10)), "ward.D2")$height -> 2.000000 10.392305
    close(w.merges[1][2], 10.392305, 1e-5);
  });

  it('dendrogram segments have one U per merge', () => {
    const { X } = synthetic(6, 4);
    const D = pairwiseDistances(X, 6, 4);
    const t = hclust(D, 6, 'average');
    const seg = dendrogramSegments(t.merges, 6);
    expect(seg.x.length).toBe(5 * 5);
  });

  it('k-means and hclust recover separated groups; silhouette is high', () => {
    const { X, labels } = synthetic(30, 10, { groups: 3, sep: 20 });
    const km = kmeans(X, 30, 10, 3, { seed: 7 });
    const D = pairwiseDistances(X, 30, 10);
    const hc = cutree(hclust(D, 30, 'ward').merges, 30, 3);
    const agree = (a) => {
      const map = new Map();
      return labels.every((g, i) => {
        if (!map.has(g)) map.set(g, a[i]);
        return map.get(g) === a[i];
      });
    };
    expect(agree(km.labels)).toBe(true);
    expect(agree(hc)).toBe(true);
    const sil = silhouette(D, 30, km.labels);
    expect(sil.mean).toBeGreaterThan(0.7);
    expect(km.withinSS).toBeLessThan(km.totalSS);
  });
});

describe('preprocessing', () => {
  it('Savitzky-Golay 1st/2nd derivative is exact on a quadratic', () => {
    const p = 25;
    const X = new Float64Array(p);
    for (let j = 0; j < p; j++) X[j] = 3 * j * j + 2 * j + 1;
    const d1 = savgol(X, 1, p, { window: 7, polyorder: 2, deriv: 1 });
    const d2 = savgol(X, 1, p, { window: 7, polyorder: 2, deriv: 2 });
    for (let j = 0; j < p; j++) {
      close(d1[j], 6 * j + 2, 1e-8);
      close(d2[j], 6, 1e-8);
    }
    const s0 = savgol(X, 1, p, { window: 7, polyorder: 2, deriv: 0 });
    for (let j = 0; j < p; j++) close(s0[j], X[j], 1e-8);
  });

  it('SNV centres and scales each row', () => {
    const X = Float64Array.from([1, 2, 3, 4, 10, 20, 30, 40]);
    const s = snv(X, 2, 4);
    for (let i = 0; i < 2; i++) {
      const row = s.slice(i * 4, i * 4 + 4);
      close(row.reduce((a, v) => a + v, 0), 0);
      close(row.reduce((a, v) => a + v * v, 0) / 3, 1);
    }
  });

  it('transforms and imputation', () => {
    const { X, invalid } = applyTransform(Float64Array.from([0, 1, 3, -5, NaN]), 1, 5, 'log2p1');
    expect(Array.from(X.slice(0, 3))).toEqual([0, 1, 2]);
    expect(invalid).toBe(1);
    const cpm = applyTransform(Float64Array.from([1, 3]), 1, 2, 'cpm_log2').X;
    close(cpm[0], Math.log2(250000 + 1));
    const im = impute(Float64Array.from([1, NaN, 3, 5]), 2, 2, 'mean');
    expect(Array.from(im.X)).toEqual([1, 5, 3, 5]);
    expect(im.filled).toBe(1);
  });
});

describe('outliers', () => {
  it('flags an injected outlier and not the clean samples', () => {
    const n = 40;
    const p = 60;
    const { X } = synthetic(n, p, { seed: 3 });
    // a gross outlier in residual space
    for (let j = 0; j < p; j++) X[5 * p + j] += (j % 2 ? 1 : -1) * 8;
    const r = detectOutliers(X, n, p, { alpha: 0.01 });
    expect(r.flagged[5]).toBe(1);
    expect(r.nFlagged).toBeLessThanOrEqual(3);
    expect(r.flags[5].q || r.flags[5].t2).toBe(true);
  });

  it('Q limit is above the mean residual', () => {
    const eig = [3, 2, 1, 0.5];
    const lim = qLimit(eig, 0.05);
    expect(lim).toBeGreaterThan(eig.reduce((a, v) => a + v, 0));
  });

  it('skips with too few samples', () => {
    const r = detectOutliers(new Float64Array(12), 3, 4);
    expect(r.skipped).toBe(true);
  });
});

function makeDataset(n, p, opts) {
  const { X } = synthetic(n, p, opts);
  return createDataset({
    name: 't',
    samples: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, name: `S${i}`, germplasmName: `G${i % Math.ceil(n / 2)}` })),
    features: Array.from({ length: p }, (_, j) => ({ id: `f${j}`, label: `f${j}` })),
    values: X,
  });
}

describe('QC pipeline', () => {
  it('filters, imputes, logs steps, and excludes samples', () => {
    const ds = makeDataset(20, 30, { groups: 2 });
    // feature 0 mostly missing, sample 1 partly missing, constant feature 2
    for (let i = 0; i < 20; i++) ds.values[i * 30] = i < 15 ? NaN : 1;
    ds.values[1 * 30 + 5] = NaN;
    for (let i = 0; i < 20; i++) ds.values[i * 30 + 2] = 7;
    const res = runQC(ds, { topN: 10, excludedSamples: ['s3'], outliers: { enabled: true } });
    expect(res.dataset.nCols).toBe(10);
    expect(res.dataset.nRows).toBe(19);
    expect(res.dataset.values.some((v) => Number.isNaN(v))).toBe(false);
    expect(res.removedSamples.find((s) => s.id === 's3').reason).toMatch(/manual/);
    expect(res.log.map((l) => l.step)).toContain('Feature missingness');
    expect(res.log.map((l) => l.step)).toContain('Constant features');
    expect(res.outliers.sampleIds).not.toContain('s3');
  });

  it('applies a numeric feature window', () => {
    const ds = makeDataset(10, 20);
    ds.features.forEach((f, j) => (f.position = 400 + j * 10));
    const res = runQC(ds, { featureRange: [450, 500], outliers: { enabled: false } });
    expect(res.dataset.features.map((f) => f.position)).toEqual([450, 460, 470, 480, 490, 500]);
  });
});

describe('relationship matrix', () => {
  it('breedbase method equals X X^T / p', () => {
    const ds = makeDataset(6, 8);
    const r = relationshipMatrix(ds.values, 6, 8, ds.samples, { method: 'breedbase' });
    const G = gram(ds.values, 6, 8);
    for (let i = 0; i < 36; i++) close(r.K[i], G[i] / 8, 1e-9);
  });
  it('standardized method has mean diagonal (n-1)/n and is symmetric PSD', () => {
    const ds = makeDataset(10, 30);
    const r = relationshipMatrix(ds.values, 10, 30, ds.samples, { method: 'standardized' });
    close(r.stats.meanDiag, 0.9, 1e-9);
    for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) close(r.K[i * 10 + j], r.K[j * 10 + i], 1e-12);
    expect(r.stats.minEigen).toBeGreaterThan(-1e-8);
  });
  it('aggregates replicates by germplasm', () => {
    const ds = makeDataset(10, 12);
    const r = relationshipMatrix(ds.values, 10, 12, ds.samples, { method: 'centered', aggregateBy: 'germplasmName' });
    expect(r.n).toBe(5);
    expect(r.groupSizes).toEqual([2, 2, 2, 2, 2]);
    close(r.stats.meanDiag, 1, 1e-9);
  });
});

describe('heatmaps', () => {
  it('feature heatmap returns topN x n z-scored matrix', () => {
    const { X } = synthetic(8, 40, { groups: 2 });
    const h = featureHeatmap(X, 8, 40, { topN: 10 });
    expect(h.z).toHaveLength(10);
    expect(h.z[0]).toHaveLength(8);
    expect(new Set(h.sampleOrder).size).toBe(8);
    const row = h.z[0];
    close(row.reduce((a, v) => a + v, 0), 0, 1e-9);
  });
  it('correlation heatmap has unit diagonal', () => {
    const { X } = synthetic(8, 40, { groups: 2 });
    const h = sampleCorrelationHeatmap(X, 8, 40);
    for (let i = 0; i < 8; i++) close(h.z[i][i], 1, 1e-9);
  });
});
