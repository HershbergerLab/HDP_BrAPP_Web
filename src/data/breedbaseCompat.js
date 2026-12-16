/**
 * Breedbase compatibility mode (opt-in).
 *
 * Breedbase's HDP matrix endpoints predate the BrAPI spec they are becoming,
 * and do not yet follow its contract that row[j] is the value of
 * columnHeaders[j]. `normalizeBreedbaseMatrix` rewrites a Breedbase matrix
 * response into that spec shape; the standard parser (brapiParse.js) then
 * reads it like any other server's. Nothing here runs unless the user turns
 * compatibility mode on for the server.
 *
 * Breedbase behaviour handled (sgn lib/CXGN/BrAPI/v2/{Transcriptomics,Nirs}.pm):
 *  1. Each row is built as `foreach my $name (sort keys %current_values)`, so
 *     values are in Perl string order of the feature ids ("1000" < "950"),
 *     whatever order the headers are in.
 *  2. The NIRS matrix has no columnHeaders; the wavelengths are only on
 *     /nirs/instances (as plain strings, in upload order).
 *  3. On upload, `device_id` and `comments` (older data: `protocol_id`) are
 *     stored in the same per-sample hash as the values, so `sort keys` mixes
 *     them into the row and rows are longer than the header list.
 *  4. The NIRS matrix names tissue type `tissue_type`; transcriptomics uses
 *     `tissueType`.
 *
 * When Breedbase follows the spec, turn compatibility mode off for it.
 */
import { headerId } from './brapiParse.js';

/** Perl `sort` default: string comparison by code unit (ASCII-safe). */
export function perlStringCompare(a, b) {
  a = String(a);
  b = String(b);
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Non-feature keys Breedbase can store next to the values. Ordered by
 * preference; `protocol_id` covers data stored by older versions.
 */
const EXTRA_KEY_SETS = [
  ['comments', 'device_id'],
  ['comments', 'device_id', 'protocol_id'],
  ['device_id'],
  ['comments'],
  ['protocol_id'],
  ['device_id', 'protocol_id'],
  ['comments', 'protocol_id'],
];

/**
 * Where each (Perl-sorted) feature sits in a row of length `len`.
 * @param {string[]} ids feature ids, already Perl-sorted
 * @returns {{colIdx: Int32Array, extras: Record<string, number>} | null}
 */
export function rowLayout(ids, len) {
  const p = ids.length;
  if (len === p) return { colIdx: Int32Array.from({ length: p }, (_, j) => j), extras: {} };
  const extra = len - p;
  if (extra <= 0) return null;
  const idSet = new Set(ids);
  const keys = EXTRA_KEY_SETS.find((set) => set.length === extra && set.every((k) => !idSet.has(k)));
  if (!keys) return null;
  const merged = [...ids.map((id) => ({ id, feature: true })), ...keys.map((k) => ({ id: k, feature: false }))].sort((a, b) =>
    perlStringCompare(a.id, b.id),
  );
  const colIdx = new Int32Array(p);
  const extras = {};
  let j = 0;
  merged.forEach((m, pos) => {
    if (m.feature) colIdx[j++] = pos;
    else extras[m.id] = pos;
  });
  return { colIdx, extras };
}

/**
 * Rewrite a Breedbase matrix `result` into the BrAPI spec shape.
 *
 * @param {object} result matrix response `result`
 * @param {object} [opts]
 * @param {Array}  [opts.fallbackHeaders] headers to use when the response has none (NIRS: from /nirs/instances)
 * @param {string} [opts.featureIdKey='geneId']
 * @returns {{ result: object, warnings: string[] }}
 */
export function normalizeBreedbaseMatrix(result, { fallbackHeaders = null, featureIdKey = 'geneId' } = {}) {
  if (!result || !Array.isArray(result.data)) return { result, warnings: [] };
  const warnings = [];

  let headers = Array.isArray(result.columnHeaders) && result.columnHeaders.length ? result.columnHeaders : null;
  if (!headers && Array.isArray(fallbackHeaders) && fallbackHeaders.length) {
    headers = fallbackHeaders;
    warnings.push('The matrix response had no column headers; they were taken from the protocol instance (Breedbase compatibility).');
  }
  if (!headers) return { result, warnings };

  // (1) Rows follow Perl string order of the ids, so put the headers in that order too.
  const sortedHeaders = headers
    .map((h) => ({ h, id: headerId(h, featureIdKey) }))
    .sort((a, b) => perlStringCompare(a.id ?? '', b.id ?? ''))
    .map((x) => x.h);
  const ids = sortedHeaders.map((h) => headerId(h, featureIdKey) ?? '');

  // (3) Pull interleaved non-feature values out of each row.
  const layouts = new Map();
  const extraKeysSeen = new Set();
  const data = result.data.map((r) => {
    const out = { ...r };
    // (4) NIRS field name.
    if (out.tissue_type !== undefined && out.tissueType === undefined) out.tissueType = out.tissue_type;
    delete out.tissue_type;

    if (!Array.isArray(r.row)) return out;
    const len = r.row.length;
    if (!layouts.has(len)) layouts.set(len, rowLayout(ids, len));
    const layout = layouts.get(len);
    if (!layout || len === ids.length) return out; // aligned already, or left for the parser to report
    for (const [key, pos] of Object.entries(layout.extras)) {
      extraKeysSeen.add(key);
      const v = r.row[pos];
      if (v !== null && v !== undefined && String(v).trim() !== '' && (out[key] === undefined || out[key] === null)) out[key] = String(v);
    }
    out.row = Array.from(layout.colIdx, (c) => r.row[c]);
    return out;
  });
  if (extraKeysSeen.size) {
    warnings.push(
      `Rows included non-feature field(s) stored with each sample (${[...extraKeysSeen].join(', ')}); they were separated from the values and kept as sample metadata (Breedbase compatibility).`,
    );
  }

  return { result: { ...result, columnHeaders: sortedHeaders, data }, warnings };
}
