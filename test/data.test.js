import { describe, it, expect } from 'vitest';
import { parseHdpMatrix } from '../src/data/brapiParse.js';
import { normalizeBreedbaseMatrix, perlStringCompare } from '../src/data/breedbaseCompat.js';
import { datasetFromDelimited, parseDelimited, squareMatrixToTSV } from '../src/data/csv.js';
import { normalizeServerRoot, extractErrorMessage } from '../src/brapi/client.js';
import { parseOAuthCallback, buildAuthorizeUrl } from '../src/brapi/auth.js';
import { sampleMetadataFields } from '../src/data/dataset.js';

describe('BrAPI matrix parsing (spec)', () => {
  it('maps row[j] to columnHeaders[j] in the order the server sends', () => {
    // Headers deliberately not in any sorted order: the spec parser must not reorder.
    const result = {
      columnHeaders: [
        { geneId: 'g9', chromosome: '1', functionalAnnotation: 'kinase', positionLeft: 10, positionRight: 90 },
        { geneId: 'g10', chromosome: '2' },
        { geneId: 'g2', chromosome: '3' },
      ],
      data: [
        { observationUnitDbId: 101, observationUnitName: 'T1', sampleDbId: 101, studyDbId: 7, germplasmName: 'A', tissueType: 'leaf', comments: null, row: ['10', '2', '9'] },
        { observationUnitDbId: 102, observationUnitName: 'T2', germplasmName: 'B', tissueType: 'root', row: [1, '', 'NA'] },
      ],
      protocolDbId: 3,
    };
    const ds = parseHdpMatrix(result, { modality: 'transcriptomics' });
    expect(ds.features.map((f) => f.id)).toEqual(['g9', 'g10', 'g2']);
    expect(ds.features[0]).toMatchObject({ chromosome: '1', functionalAnnotation: 'kinase', positionLeft: 10 });
    expect(Array.from(ds.values.slice(0, 3))).toEqual([10, 2, 9]);
    expect(Number.isNaN(ds.values[4])).toBe(true);
    expect(Number.isNaN(ds.values[5])).toBe(true);
    expect(ds.samples[0]).toMatchObject({ id: '101', name: 'T1', sampleDbId: '101', studyDbId: '7', germplasmName: 'A', tissueType: 'leaf' });
    expect(ds.samples[0]).not.toHaveProperty('comments');
    expect(ds.warnings.join(' ')).toMatch(/missing/);
  });

  it('accepts plain-string headers and reorders numeric ones on request', () => {
    const result = {
      columnHeaders: ['1000', '950', '1002', '998'],
      data: [{ observationUnitDbId: 1, row: [0.1, 0.2, 0.3, 0.4] }],
    };
    const ds = parseHdpMatrix(result, { modality: 'nirs', sortNumericFeatures: true });
    expect(ds.features.map((f) => f.position)).toEqual([950, 998, 1000, 1002]);
    expect(Array.from(ds.values)).toEqual([0.2, 0.4, 0.1, 0.3]);
  });

  it('requires column headers', () => {
    expect(() => parseHdpMatrix({ data: [{ observationUnitDbId: 1, row: [1, 2] }] }, {})).toThrow(/no column headers/);
  });

  it('requires the feature id field on header objects', () => {
    expect(() => parseHdpMatrix({ columnHeaders: [{ chromosome: '1' }], data: [{ row: [1] }] }, {})).toThrow(/geneId/);
  });

  it('does not try to realign rows longer than the headers', () => {
    expect(() =>
      parseHdpMatrix({ columnHeaders: ['a', 'b'], data: [{ observationUnitDbId: 1, row: [1, 2, 'x', 'y'] }] }, {}),
    ).toThrow(/2 column headers \(1 of length 4\)/);
  });

  it('drops rows whose length does not match the headers', () => {
    const ds = parseHdpMatrix(
      { columnHeaders: ['a', 'b'], data: [{ observationUnitDbId: 1, row: [1, 2] }, { observationUnitDbId: 2, row: [1] }] },
      {},
    );
    expect(ds.nRows).toBe(1);
    expect(ds.warnings.join(' ')).toMatch(/dropped/);
  });
});

describe('Breedbase compatibility mode', () => {
  const compatParse = (result, opts = {}) => {
    const { result: fixed, warnings } = normalizeBreedbaseMatrix(result, opts);
    return parseHdpMatrix(fixed, { ...opts, warnings });
  };

  it('aligns rows built in Perl string order of the gene ids', () => {
    // Breedbase row = values of `sort keys`: g10, g2, g9
    const result = {
      columnHeaders: [{ geneId: 'g9', chromosome: '1' }, { geneId: 'g10', chromosome: '2' }, { geneId: 'g2', chromosome: '3' }],
      data: [{ observationUnitDbId: 101, row: ['10', '2', '9'] }],
    };
    const ds = compatParse(result);
    expect(ds.features.map((f) => f.id)).toEqual(['g10', 'g2', 'g9']);
    expect(ds.features[0].chromosome).toBe('2');
    expect(Array.from(ds.values)).toEqual([10, 2, 9]);
  });

  it('takes NIRS headers from the instance and renames tissue_type', () => {
    const headers = ['1000', '1002', '950', '998'];
    const result = { data: [{ observationUnitDbId: 1, tissue_type: 'root', row: [0.1, 0.2, 0.3, 0.4] }] };
    const ds = compatParse(result, { fallbackHeaders: headers, sortNumericFeatures: true });
    expect(ds.features.map((f) => f.position)).toEqual([950, 998, 1000, 1002]);
    expect(Array.from(ds.values)).toEqual([0.3, 0.4, 0.1, 0.2]);
    expect(ds.samples[0].tissueType).toBe('root');
    expect(ds.samples[0]).not.toHaveProperty('tissue_type');
    expect(ds.warnings.join(' ')).toMatch(/instance/);
  });

  it('separates device_id/comments values interleaved into each row', () => {
    const genes = ['Manes.01G1', 'b_gene', 'zeta', 'compA'];
    const stored = { 'Manes.01G1': 1, b_gene: 2, zeta: 3, compA: 4, device_id: 'NovaSeq', comments: '' };
    const row = Object.keys(stored).sort(perlStringCompare).map((k) => stored[k]);
    // -> Manes.01G1, b_gene, comments, compA, device_id, zeta
    expect(row).toEqual([1, 2, '', 4, 'NovaSeq', 3]);
    const ds = compatParse({
      columnHeaders: genes.map((g) => ({ geneId: g })),
      data: [{ observationUnitDbId: 1, observationUnitName: 'S1', comments: null, row }],
    });
    expect(ds.features.map((f) => f.id)).toEqual(['Manes.01G1', 'b_gene', 'compA', 'zeta']);
    expect(Array.from(ds.values)).toEqual([1, 2, 4, 3]);
    expect(ds.samples[0].device_id).toBe('NovaSeq');
    expect(ds.samples[0]).not.toHaveProperty('comments');
    expect(ds.warnings.join(' ')).toMatch(/device_id/);
  });

  it('perl comparator is byte-wise', () => {
    expect(['b', 'B', 'a', '10', '9'].sort(perlStringCompare)).toEqual(['10', '9', 'B', 'a', 'b']);
  });
});

describe('delimited files', () => {
  it('parses quotes and detects metadata columns', () => {
    const text = 'sample_name,germplasm_name,tissue,g1,g2\n"S,1",A,leaf,1,2\nS2,B,root,3,\n';
    const ds = datasetFromDelimited(text, { modality: 'transcriptomics' });
    expect(ds.nRows).toBe(2);
    expect(ds.features.map((f) => f.id)).toEqual(['g1', 'g2']);
    expect(ds.samples[0]).toMatchObject({ id: 'S,1', germplasmName: 'A', tissueType: 'leaf' });
    expect(Number.isNaN(ds.values[3])).toBe(true);
  });

  it('handles transposed (features as rows) TSV', () => {
    const text = 'gene\tS1\tS2\tS3\ng1\t1\t2\t3\ng2\t4\t5\t6\n';
    const ds = datasetFromDelimited(text, { transposed: true });
    expect(ds.nRows).toBe(3);
    expect(ds.nCols).toBe(2);
    expect(Array.from(ds.values)).toEqual([1, 4, 2, 5, 3, 6]);
  });

  it('numeric headers become feature positions', () => {
    const ds = datasetFromDelimited('id,400,402\na,1,2\nb,3,4');
    expect(ds.features.map((f) => f.position)).toEqual([400, 402]);
  });

  it('CRLF and BOM', () => {
    const { rows } = parseDelimited('﻿a,b\r\n1,2\r\n');
    expect(rows).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('writes R-style square matrices', () => {
    const tsv = squareMatrixToTSV(['a', 'b'], Float64Array.from([1, 0.5, 0.5, 1]), 2);
    expect(tsv).toBe('\ta\tb\na\t1\t0.5\nb\t0.5\t1\n');
  });
});

describe('BrAPI client helpers', () => {
  it('normalizes server roots', () => {
    expect(normalizeServerRoot('cassavabase.org')).toBe('https://cassavabase.org');
    expect(normalizeServerRoot('https://x.org/brapi/v2/')).toBe('https://x.org');
    expect(normalizeServerRoot('http://localhost:8080/')).toBe('http://localhost:8080');
  });
  it('extracts Breedbase error statuses returned with HTTP 200', () => {
    const json = {
      result: null,
      metadata: { status: [{ messageType: 'ERROR', message: 'You must login and have permission to access this BrAPI call.' }] },
    };
    expect(extractErrorMessage(json)).toMatch(/must login/);
    expect(extractErrorMessage({ metadata: { status: [{ messageType: 'INFO', message: 'ok' }] } })).toBeNull();
  });
});

describe('OAuth callback', () => {
  it('parses query and fragment tokens', () => {
    expect(parseOAuthCallback('https://app/x/?status=200&access_token=abc')).toEqual({ token: 'abc', status: 200 });
    expect(parseOAuthCallback('https://app/x/#access_token=def')).toEqual({ token: 'def', status: null });
    expect(parseOAuthCallback('https://app/x/?status=401')).toEqual({ token: null, status: 401 });
    expect(parseOAuthCallback('https://app/x/')).toBeNull();
  });
  it('builds the Breedbase authorize URL', () => {
    expect(buildAuthorizeUrl('https://cassavabase.org/brapi/v2', 'https://me.github.io/app/')).toBe(
      'https://cassavabase.org/brapi/authorize?redirect_uri=https%3A%2F%2Fme.github.io%2Fapp%2F',
    );
  });
});

describe('metadata fields', () => {
  it('lists groupable fields with preferred order', () => {
    const f = sampleMetadataFields([
      { id: '1', name: 'a', germplasmName: 'G1', zzz: 'x' },
      { id: '2', name: 'b', germplasmName: 'G1', zzz: 'y' },
    ]);
    expect(f[0].key).toBe('germplasmName');
    expect(f.map((x) => x.key)).toContain('zzz');
  });
});
