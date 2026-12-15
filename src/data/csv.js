/**
 * Delimited-text import/export.
 *
 * Import expects one sample per row (or one feature per row with `transposed`).
 * The first column is the sample name. Leading columns that are mostly
 * non-numeric, or whose header is a known metadata name, become sample metadata;
 * everything after them is the numeric matrix. This accepts both generic
 * matrices and Breedbase HDP spreadsheet downloads.
 */
import { createDataset } from './dataset.js';
import { toNumber } from './brapiParse.js';

const KNOWN_META = new Set(
  [
    'sample_name', 'samplename', 'sample', 'sample_id', 'observationunitname', 'observationunitdbid',
    'observation_unit_name', 'germplasmname', 'germplasm_name', 'germplasmdbid', 'accession', 'accession_name',
    'studydbid', 'study', 'study_name', 'trial', 'trial_name', 'tissuetype', 'tissue_type', 'tissue',
    'device_id', 'device_type', 'comments', 'comment', 'date', 'timestamp', 'location', 'rep', 'block',
    'plot', 'plot_name', 'plant_name', 'treatment', 'genotype', 'line', 'entry',
  ],
);

export function detectDelimiter(firstLine) {
  const counts = { '\t': 0, ',': 0, ';': 0 };
  let inQ = false;
  for (const ch of firstLine) {
    if (ch === '"') inQ = !inQ;
    else if (!inQ && ch in counts) counts[ch]++;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][1] > 0
    ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0]
    : ',';
}

/** RFC4180-ish parser (quotes, escaped quotes, CRLF). */
export function parseDelimited(text, delimiter) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const firstNl = text.indexOf('\n');
  const delim = delimiter || detectDelimiter(firstNl === -1 ? text : text.slice(0, firstNl));
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === delim) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
  }
  return { rows, delimiter: delim };
}

function transpose(rows) {
  const width = Math.max(...rows.map((r) => r.length));
  return Array.from({ length: width }, (_, j) => rows.map((r) => r[j] ?? ''));
}

/**
 * @param {string} text
 * @param {{modality?: string, name?: string, transposed?: boolean, metaColumns?: number|null}} opts
 */
export function datasetFromDelimited(text, opts = {}) {
  const { modality = 'generic', name = 'Uploaded matrix', transposed = false } = opts;
  let { rows } = parseDelimited(text);
  if (rows.length < 2) throw new Error('File needs a header row and at least one data row.');
  if (transposed) rows = transpose(rows);

  const header = rows[0].map((h) => h.trim());
  const body = rows.slice(1);
  const nCols = header.length;

  // Detect where numeric data starts.
  let metaCount = opts.metaColumns ?? null;
  if (metaCount == null) {
    metaCount = 1;
    for (let j = 1; j < nCols; j++) {
      if (KNOWN_META.has(header[j].toLowerCase().replace(/\s+/g, '_'))) {
        metaCount = j + 1;
        continue;
      }
      let numeric = 0;
      let nonEmpty = 0;
      for (let i = 0; i < Math.min(body.length, 200); i++) {
        const v = (body[i][j] ?? '').trim();
        if (v === '') continue;
        nonEmpty++;
        if (!Number.isNaN(toNumber(v))) numeric++;
      }
      if (nonEmpty === 0 || numeric / nonEmpty >= 0.8) break;
      metaCount = j + 1;
    }
  }
  if (metaCount >= nCols) throw new Error('Could not find any numeric columns in the file.');

  const featureIds = header.slice(metaCount);
  const allNumeric = featureIds.every((f) => Number.isFinite(Number(f)));
  const features = featureIds.map((id, j) =>
    allNumeric ? { id: id || `F${j + 1}`, label: id, position: Number(id) } : { id: id || `F${j + 1}`, label: id || `F${j + 1}` },
  );

  const p = features.length;
  const values = new Float64Array(body.length * p);
  const samples = [];
  const seen = new Map();
  let missing = 0;
  body.forEach((r, i) => {
    let id = (r[0] ?? '').trim() || `sample${i + 1}`;
    const c = seen.get(id) || 0;
    seen.set(id, c + 1);
    if (c) id = `${id}#${c + 1}`;
    const s = { id, name: id };
    for (let j = 1; j < metaCount; j++) {
      const key = normaliseMetaKey(header[j]);
      const v = (r[j] ?? '').trim();
      if (v !== '') s[key] = v;
    }
    samples.push(s);
    for (let j = 0; j < p; j++) {
      const v = toNumber(r[metaCount + j]);
      if (Number.isNaN(v)) missing++;
      values[i * p + j] = v;
    }
  });

  const warnings = [];
  if (missing) warnings.push(`${missing.toLocaleString()} missing or non-numeric value(s). Handle them in QC.`);
  if (metaCount > 1) warnings.push(`Using ${metaCount - 1} column(s) as sample metadata: ${header.slice(1, metaCount).join(', ')}`);

  return createDataset({
    name,
    modality,
    source: { kind: 'file', fileName: name, transposed },
    samples,
    features,
    values,
    warnings,
  });
}

function normaliseMetaKey(h) {
  const k = h.trim().toLowerCase().replace(/\s+/g, '_');
  const map = {
    germplasm_name: 'germplasmName', germplasmname: 'germplasmName', accession: 'germplasmName', accession_name: 'germplasmName',
    tissue_type: 'tissueType', tissuetype: 'tissueType', tissue: 'tissueType',
    studydbid: 'studyDbId', study: 'studyName', study_name: 'studyName', trial: 'studyName', trial_name: 'studyName',
  };
  return map[k] || h.trim();
}

/* ---------- export ---------- */

function cell(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NA';
  const s = String(v);
  return /[\t\n\r"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** rows: array of arrays; returns TSV text */
export function toTSV(header, rows) {
  const lines = [header.map(cell).join('\t')];
  for (const r of rows) lines.push(r.map(cell).join('\t'));
  return lines.join('\n') + '\n';
}

/** Square matrix with row/col names (R `write.table(row.names=TRUE, col.names=NA)` style). */
export function squareMatrixToTSV(names, M, n) {
  const header = ['', ...names];
  const rows = names.map((nm, i) => {
    const r = [nm];
    for (let j = 0; j < n; j++) r.push(M[i * n + j]);
    return r;
  });
  return toTSV(header, rows);
}

export function datasetToTSV(ds, { metaKeys = [] } = {}) {
  const header = ['sample', ...metaKeys, ...ds.features.map((f) => f.id)];
  const rows = ds.samples.map((s, i) => {
    const r = [s.name ?? s.id, ...metaKeys.map((k) => s[k] ?? '')];
    for (let j = 0; j < ds.nCols; j++) r.push(ds.values[i * ds.nCols + j]);
    return r;
  });
  return toTSV(header, rows);
}

export function downloadText(filename, text, mime = 'text/tab-separated-values') {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
