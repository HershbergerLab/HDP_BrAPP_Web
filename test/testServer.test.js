import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { BrapiClient } from '../src/brapi/client.js';
import { modalityInfo } from '../src/brapi/modalities.js';
import { TEST_SERVER_ROOT, createTestServerFetch, isTestServer } from '../src/brapi/testServer.js';

const bundled = JSON.parse(readFileSync(new URL('../public/test-data/sweetcorn_transcriptomics.json', import.meta.url), 'utf8'));
const client = () => new BrapiClient(TEST_SERVER_ROOT, null, { fetchImpl: createTestServerFetch(async () => bundled) });
const transcriptomics = modalityInfo('transcriptomics');

describe('built-in test BrAPI server', () => {
  it('is recognised by its root', () => {
    expect(isTestServer(TEST_SERVER_ROOT)).toBe(true);
    expect(isTestServer('https://cassavabase.org')).toBe(false);
    expect(new BrapiClient(TEST_SERVER_ROOT).fetchImpl).toBeTypeOf('function');
    expect(new BrapiClient('https://cassavabase.org').fetchImpl).toBeNull();
  });

  it('answers serverinfo', async () => {
    const si = await client().serverInfo();
    expect(si.serverName).toBe('HDP BrAPP test data');
    expect(si.calls.map((c) => c.service)).toContain('transcriptomics/matrix');
  });

  it('loads the matrix through the transcriptomics BrAPI calls', async () => {
    const c = client();
    const protocols = await transcriptomics.listProtocols(c);
    expect(protocols).toHaveLength(1);
    const instances = await transcriptomics.listInstances(c, protocols[0].protocolDbId);
    expect(instances).toHaveLength(1);
    expect(instances[0].headerCount).toBe(100);

    const ds = await transcriptomics.fetchMatrix(c, { protocol: protocols[0], instance: null, studyDbId: null });
    expect(ds.nRows).toBe(433);
    expect(ds.nCols).toBe(100);
    expect(ds.features[0].id).toBe('ZeamMp004');
    expect(ds.samples[0]).toMatchObject({ name: 'SWCORN2_SC_RNA_01_E01_19A0366_CHECK4', germplasmName: 'CHECK4', tissueType: 'seed' });
    expect(ds.values[0]).toBeCloseTo(0.847898286111116, 12); // first value of the source CSV
    expect(ds.warnings || []).toEqual([]);
  });

  it('pages, filters and reports errors like a BrAPI server', async () => {
    const c = client();
    const page = await c.request('/brapi/v2/transcriptomics/matrix', { protocolDbId: '1', page: 4, pageSize: 100 });
    expect(page.metadata.pagination).toEqual({ currentPage: 4, pageSize: 100, totalCount: 433, totalPages: 5 });
    expect(page.result.data).toHaveLength(33);
    expect(page.result.columnHeaders).toHaveLength(100);

    const all = await c.requestAllPages('/brapi/v2/transcriptomics/matrix', { instanceDbId: '1' }, { pageSize: 50 });
    expect(all.result.data).toHaveLength(433);
    expect(all.result.instanceDbId).toBe('1');

    const one = await c.request('/brapi/v2/transcriptomics/matrix', { protocolDbId: '1', observationUnitDbId: ['2', '3'] });
    expect(one.result.data.map((r) => r.observationUnitDbId)).toEqual(['2', '3']);
    const none = await c.request('/brapi/v2/transcriptomics/matrix', { protocolDbId: '1', studyDbId: '999' });
    expect(none.result.data).toEqual([]);

    await expect(c.request('/brapi/v2/transcriptomics/matrix', {})).rejects.toThrow(/protocolDbId or an instanceDbId/);
    await expect(c.request('/brapi/v2/transcriptomics/matrix', { protocolDbId: '7' })).rejects.toThrow(/No Transcriptomics protocol/);
    await expect(c.request('/brapi/v2/germplasm', {})).rejects.toThrow(/does not implement/);
    expect(await modalityInfo('nirs').listProtocols(c)).toEqual([]);
  });

  it('honours abort signals', async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(client().request('/brapi/v2/serverinfo', {}, { signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
});
