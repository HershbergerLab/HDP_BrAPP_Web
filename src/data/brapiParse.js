/**
 * Convert a BrAPI high-dimensional-phenotype (HDP) matrix response into a
 * Dataset. This follows the BrAPI JSON only; it has no server-specific logic.
 *
 * Expected `result` (the shape of the BrAPI v2 transcriptomics matrix response):
 *
 *   {
 *     columnHeaders: [ { geneId, chromosome, functionalAnnotation, positionLeft, positionRight } | "1000", ... ],
 *     data: [
 *       { observationUnitDbId, observationUnitName, sampleDbId, studyDbId, tissueType,
 *         germplasmName, germplasmDbId, ..., row: [v0, v1, ...] },
 *       ...
 *     ],
 *     protocolDbId, instanceDbId, ...
 *   }
 *
 * Contract: row[j] is the value of columnHeaders[j]. Headers may be objects
 * (the feature id is read from `featureIdKey`, `geneId` by default) or plain
 * strings (e.g. wavelengths). Every scalar field on a data entry other than
 * `row` becomes sample metadata.
 *
 * Servers that do not follow this contract yet (Breedbase) are handled by
 * `breedbaseCompat.js`, which rewrites their responses into this shape first.
 */
import { createDataset } from './dataset.js';

export function toNumber(v) {
  if (v === null || v === undefined) return NaN;
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  const s = String(v).trim();
  if (s === '' || /^(na|nan|null|none|-)$/i.test(s)) return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

/** The id a column header carries: the string itself, or `header[featureIdKey]`. */
export function headerId(h, featureIdKey = 'geneId') {
  if (h !== null && typeof h === 'object') {
    const id = h[featureIdKey];
    return id === undefined || id === null || id === '' ? null : String(id);
  }
  return h === undefined || h === null ? null : String(h);
}

/**
 * Turn column headers into feature records. Scalar header fields are kept
 * (chromosome, functionalAnnotation, ...); numeric ids get a `position`.
 */
export function featuresFromHeaders(headers, featureIdKey = 'geneId') {
  return headers.map((h, j) => {
    const id = headerId(h, featureIdKey);
    if (id === null) {
      throw new Error(`Column header ${j + 1} has no "${featureIdKey}"; cannot identify that feature.`);
    }
    const f = { id, label: id };
    if (h !== null && typeof h === 'object') {
      for (const [k, v] of Object.entries(h)) {
        if (k === featureIdKey) continue;
        if (v !== null && v !== undefined && typeof v !== 'object') f[k] = v;
      }
    }
    const num = Number(id);
    if (id.trim() !== '' && Number.isFinite(num)) f.position = num;
    return f;
  });
}

function sampleFromEntry(r, index) {
  const fallback = `row${index + 1}`;
  const sample = {
    id: r.observationUnitDbId != null ? String(r.observationUnitDbId) : fallback,
    name: r.observationUnitName ?? (r.observationUnitDbId != null ? String(r.observationUnitDbId) : fallback),
  };
  for (const [k, v] of Object.entries(r)) {
    if (k === 'row' || k === 'observationUnitDbId' || k === 'observationUnitName') continue;
    if (v === null || v === undefined || typeof v === 'object') continue;
    sample[k] = typeof v === 'number' ? String(v) : v;
  }
  return sample;
}

/**
 * @param {object} result  `result` object of a matrix response
 * @param {object} opts
 * @param {string} [opts.modality]
 * @param {string} [opts.name]
 * @param {object} [opts.source]
 * @param {string} [opts.featureIdKey='geneId'] header field holding the feature id
 * @param {boolean}[opts.sortNumericFeatures] reorder columns by numeric feature id (wavelengths)
 * @param {string[]} [opts.warnings] warnings to carry into the Dataset (e.g. from a compat step)
 */
export function parseHdpMatrix(result, opts = {}) {
  const {
    modality = 'generic',
    name = 'BrAPI dataset',
    source = {},
    featureIdKey = 'geneId',
    sortNumericFeatures = false,
  } = opts;
  const warnings = [...(opts.warnings || [])];

  if (!result || !Array.isArray(result.data)) {
    throw new Error('Matrix response has no data array (result.data).');
  }
  if (!Array.isArray(result.columnHeaders) || !result.columnHeaders.length) {
    throw new Error(
      'Matrix response has no column headers (result.columnHeaders), so values cannot be matched to features. ' +
        'If this is a Breedbase server, turn on Breedbase compatibility mode.',
    );
  }
  const rows = result.data;
  if (!rows.length) throw new Error('The server returned an empty matrix (0 samples).');

  let features = featuresFromHeaders(result.columnHeaders, featureIdKey);
  const p = features.length;
  const dupes = p - new Set(features.map((f) => f.id)).size;
  if (dupes) warnings.push(`${dupes} column header(s) repeat an earlier feature id.`);

  // row[j] <-> columnHeaders[j]: a row of any other length cannot be aligned.
  const keepRows = [];
  const badLengths = new Map();
  rows.forEach((r, i) => {
    const len = Array.isArray(r.row) ? r.row.length : -1;
    if (len === p) keepRows.push(i);
    else badLengths.set(len, (badLengths.get(len) || 0) + 1);
  });
  const describeBad = () =>
    [...badLengths.entries()].map(([len, c]) => (len < 0 ? `${c} without a row array` : `${c} of length ${len}`)).join(', ');
  if (!keepRows.length) {
    throw new Error(
      `No row matches the ${p.toLocaleString()} column headers (${describeBad()}). ` +
        'Each row must have one value per column header. If this is a Breedbase server, turn on Breedbase compatibility mode.',
    );
  }
  if (badLengths.size) {
    warnings.push(`${rows.length - keepRows.length} sample(s) were dropped because their row length did not match the ${p} column headers (${describeBad()}).`);
  }

  // Optional numeric reorder (e.g. wavelengths), applied to headers and values together.
  let order = null;
  if (sortNumericFeatures && features.every((f) => Number.isFinite(f.position))) {
    order = features.map((_, j) => j).sort((a, b) => features[a].position - features[b].position);
    if (order.every((j, k) => j === k)) order = null;
    else features = order.map((j) => features[j]);
  }

  const values = new Float64Array(keepRows.length * p);
  const samples = [];
  let missing = 0;
  const seenIds = new Map();
  keepRows.forEach((ri, i) => {
    const r = rows[ri];
    const s = sampleFromEntry(r, ri);
    const count = seenIds.get(s.id) || 0;
    seenIds.set(s.id, count + 1);
    if (count) s.id = `${s.id}#${count + 1}`;
    samples.push(s);
    const base = i * p;
    for (let j = 0; j < p; j++) {
      const v = toNumber(r.row[order ? order[j] : j]);
      if (Number.isNaN(v)) missing++;
      values[base + j] = v;
    }
  });
  if (missing) {
    warnings.push(`${missing.toLocaleString()} missing value(s) (${((100 * missing) / values.length).toFixed(2)}%). Handle them in QC.`);
  }

  return createDataset({ name, modality, source, samples, features, values, warnings });
}
