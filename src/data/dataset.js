/**
 * Dataset: the in-memory representation shared by every step of the app.
 *
 *  {
 *    name, modality: 'transcriptomics'|'nirs'|'metabolomics'|'generic',
 *    source: { kind: 'brapi'|'file', ... },
 *    samples:  [{ id, name, germplasmName?, germplasmDbId?, studyDbId?, tissueType?, ...meta }]
 *    features: [{ id, label, position?: number, ...meta }]
 *    values:   Float64Array, row-major nRows x nCols, NaN = missing
 *    nRows, nCols,
 *    warnings: string[]
 *  }
 *
 * Plain objects + typed arrays so datasets can be posted to a Web Worker
 * via structured clone.
 */

export function createDataset({
  name,
  modality = 'generic',
  source = {},
  samples,
  features,
  values,
  warnings = [],
}) {
  const nRows = samples.length;
  const nCols = features.length;
  if (!(values instanceof Float64Array)) values = Float64Array.from(values);
  if (values.length !== nRows * nCols) {
    throw new Error(`Matrix size ${values.length} does not match ${nRows} samples x ${nCols} features`);
  }
  return { name, modality, source, samples, features, values, nRows, nCols, warnings };
}

/** Return a new dataset containing only the given row and column indices. */
export function subsetDataset(ds, rowIdx = null, colIdx = null) {
  const rows = rowIdx ?? range(ds.nRows);
  const cols = colIdx ?? range(ds.nCols);
  const out = new Float64Array(rows.length * cols.length);
  const p = ds.nCols;
  const q = cols.length;
  for (let i = 0; i < rows.length; i++) {
    const src = rows[i] * p;
    const dst = i * q;
    for (let j = 0; j < q; j++) out[dst + j] = ds.values[src + cols[j]];
  }
  return {
    ...ds,
    samples: rows.map((r) => ds.samples[r]),
    features: cols.map((c) => ds.features[c]),
    values: out,
    nRows: rows.length,
    nCols: q,
  };
}

export function range(n) {
  const a = new Array(n);
  for (let i = 0; i < n; i++) a[i] = i;
  return a;
}

/** Columns of sample metadata that are useful for grouping/coloring. */
export function sampleMetadataFields(samples) {
  if (!samples.length) return [];
  const keys = new Set();
  for (const s of samples) for (const k of Object.keys(s)) keys.add(k);
  keys.delete('id');
  const fields = [];
  for (const key of keys) {
    const vals = samples.map((s) => s[key]).filter((v) => v !== undefined && v !== null && v !== '');
    if (!vals.length) continue;
    if (vals.some((v) => typeof v === 'object')) continue;
    const unique = new Set(vals.map(String));
    const numeric = vals.every((v) => Number.isFinite(Number(v)));
    fields.push({ key, unique: unique.size, numeric, coverage: vals.length / samples.length });
  }
  const preferred = ['germplasmName', 'studyDbId', 'tissueType', 'name'];
  fields.sort((a, b) => {
    const pa = preferred.indexOf(a.key);
    const pb = preferred.indexOf(b.key);
    return (pa === -1 ? 99 : pa) - (pb === -1 ? 99 : pb) || a.key.localeCompare(b.key);
  });
  return fields;
}

/** Human-readable label for a sample. */
export function sampleLabel(s) {
  return s.name ?? String(s.id);
}
