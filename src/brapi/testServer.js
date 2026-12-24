/**
 * Built-in test BrAPI server.
 *
 * "Use test data" connects the app to TEST_SERVER_ROOT. A BrapiClient for that
 * root sends its requests here instead of over the network, so test data goes
 * through the same BrAPI calls, response envelopes, pagination and parsing as
 * data from a real server. The `.invalid` domain is reserved and never resolves.
 *
 * Served (GET only), following the high-dimensional phenotype endpoints:
 *   /brapi/v2/serverinfo
 *   /brapi/v2/transcriptomics/protocols   [?protocolDbId=]
 *   /brapi/v2/transcriptomics/instances   [?protocolDbId=][&instanceDbId=]
 *   /brapi/v2/transcriptomics/matrix      ?protocolDbId=|instanceDbId= [&studyDbId=][&observationUnitDbId=]
 *   /brapi/v2/nirs/protocols, /brapi/v2/nirs/instances   (empty: the test data has no NIRS)
 * Lists and the matrix honour page/pageSize (default pageSize 1000).
 *
 * The data (public/test-data/sweetcorn_transcriptomics.json) is built by
 * scripts/build_test_data.py and fetched the first time it is needed.
 */

export const TEST_SERVER_ROOT = 'https://test-data.hdp-brapp.invalid';
export const TEST_SERVER_NAME = 'HDP BrAPP test data';

export function isTestServer(serverRoot) {
  return serverRoot === TEST_SERVER_ROOT;
}

const DEFAULT_PAGE_SIZE = 1000;

let cached = null;
function loadBundledTestData() {
  if (!cached) {
    const url = `${import.meta.env?.BASE_URL ?? './'}test-data/sweetcorn_transcriptomics.json`;
    cached = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`Could not load the test data (HTTP ${res.status} for ${url}).`);
        return res.json();
      })
      .catch((err) => {
        cached = null;
        throw err;
      });
  }
  return cached;
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function envelope(result, pagination, message) {
  return {
    metadata: {
      datafiles: [],
      pagination,
      status: [{ messageType: 'INFO', message }],
    },
    result,
  };
}

function errorResponse(message, status) {
  return jsonResponse(
    {
      metadata: { datafiles: [], pagination: { currentPage: 0, pageSize: 1, totalCount: 0, totalPages: 0 }, status: [{ messageType: 'ERROR', message }] },
      result: null,
    },
    status,
  );
}

function pageOf(items, params) {
  const pageSize = Math.max(1, parseInt(params.get('pageSize'), 10) || DEFAULT_PAGE_SIZE);
  const page = Math.max(0, parseInt(params.get('page'), 10) || 0);
  return {
    items: items.slice(page * pageSize, (page + 1) * pageSize),
    pagination: { currentPage: page, pageSize, totalCount: items.length, totalPages: Math.ceil(items.length / pageSize) },
  };
}

/** Values of a filter (singular or plural name), or null when the filter is absent. */
function filter(params, name) {
  const values = [...params.getAll(name), ...params.getAll(`${name}s`)].filter((v) => v !== '');
  return values.length ? new Set(values) : null;
}

function list(items, params, message) {
  const { items: data, pagination } = pageOf(items, params);
  return jsonResponse(envelope({ data }, pagination, message));
}

function route(path, params, td) {
  const protocols = [td.protocol];
  const instances = [td.instance];
  const protocolIds = filter(params, 'protocolDbId');
  const instanceIds = filter(params, 'instanceDbId');

  switch (path) {
    case '/brapi/v2/serverinfo':
      return jsonResponse(
        envelope(
          {
            serverName: TEST_SERVER_NAME,
            serverDescription: 'Built-in test data: sweet corn kernel TagSeq transcriptomics.',
            organizationName: null,
            calls: ['transcriptomics/protocols', 'transcriptomics/instances', 'transcriptomics/matrix', 'nirs/protocols', 'nirs/instances'].map(
              (service) => ({ service, methods: ['GET'], versions: ['2.1'], contentTypes: ['application/json'], dataTypes: ['application/json'] }),
            ),
          },
          { currentPage: 0, pageSize: 1, totalCount: 1, totalPages: 1 },
          'Test server info',
        ),
      );

    case '/brapi/v2/transcriptomics/protocols':
      return list(
        protocols.filter((p) => !protocolIds || protocolIds.has(p.protocolDbId)),
        params,
        'Transcriptomics protocol result constructed',
      );

    case '/brapi/v2/transcriptomics/instances':
      return list(
        instances
          .filter((i) => !protocolIds || protocolIds.has(i.protocolDbId))
          .filter((i) => !instanceIds || instanceIds.has(i.instanceDbId))
          .map((i) => ({ ...i, columnHeaders: td.columnHeaders })),
        params,
        'Transcriptomics instance result constructed',
      );

    case '/brapi/v2/transcriptomics/matrix': {
      if (!protocolIds && !instanceIds) return errorResponse('Transcriptomics matrix call must include a protocolDbId or an instanceDbId', 400);
      const matching = instances
        .filter((i) => !protocolIds || protocolIds.has(i.protocolDbId))
        .filter((i) => !instanceIds || instanceIds.has(i.instanceDbId));
      if (!matching.length) return errorResponse('No Transcriptomics protocol found for the given protocolDbId/instanceDbId', 404);
      const studyIds = filter(params, 'studyDbId');
      const unitIds = filter(params, 'observationUnitDbId');
      const rows = td.data
        .filter((r) => !studyIds || studyIds.has(r.studyDbId))
        .filter((r) => !unitIds || unitIds.has(r.observationUnitDbId));
      const { items, pagination } = pageOf(rows, params);
      const instance = instanceIds && instanceIds.size === 1 ? matching[0] : null;
      return jsonResponse(
        envelope(
          {
            columnHeaders: td.columnHeaders,
            instanceDbId: instance ? instance.instanceDbId : null,
            protocolDbId: matching[0].protocolDbId,
            uploadTimestamp: instance ? instance.uploadTimestamp : null,
            researchPurpose: instance ? instance.researchPurpose : null,
            sraAccession: instance ? instance.sraAccession : null,
            data: items,
          },
          pagination,
          'Transcriptomics matrix result constructed',
        ),
      );
    }

    case '/brapi/v2/nirs/protocols':
      return list([], params, 'Nirs protocol result constructed');
    case '/brapi/v2/nirs/instances':
      return list([], params, 'Nirs instance result constructed');

    default:
      return errorResponse(`The test server does not implement ${path}`, 404);
  }
}

/**
 * A `fetch` that answers BrAPI requests for TEST_SERVER_ROOT from `loadData()`.
 * Exported for tests, which pass their own data.
 */
export function createTestServerFetch(loadData = loadBundledTestData) {
  return async function testServerFetch(input, init = {}) {
    const abortError = () => new DOMException('The request was aborted.', 'AbortError');
    if (init.signal?.aborted) throw abortError();
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.origin !== new URL(TEST_SERVER_ROOT).origin) throw new TypeError(`The test server cannot fetch ${url.href}`);
    if ((init.method || 'GET').toUpperCase() !== 'GET') return errorResponse('The test server is read-only', 405);
    const td = await loadData();
    if (init.signal?.aborted) throw abortError();
    return route(url.pathname.replace(/\/+$/, ''), url.searchParams, td);
  };
}

export const testServerFetch = createTestServerFetch();
