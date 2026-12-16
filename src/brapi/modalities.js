/**
 * Registry of high-dimensional phenotype (HDP) data types and how to pull
 * each one from a Breedbase-style BrAPI server.
 *
 * Endpoints (sgn lib/SGN/Controller/AJAX/BrAPI.pm):
 *   transcriptomics:  /brapi/v2/transcriptomics/protocols
 *                     /brapi/v2/transcriptomics/instances?protocolDbId=
 *                     /brapi/v2/transcriptomics/matrix?instanceDbId=|protocolDbId=[&studyDbId=]
 *   nirs:             /brapi/v2/nirs/protocols
 *                     /brapi/v2/nirs/instances?protocolDbId=
 *                     /brapi/v2/nirs/{protocolDbId}/matrix[?studyDbId=]
 *                     (the NIRS matrix has no column headers; they come from an instance)
 *   metabolomics:     no BrAPI endpoints in sgn yet -> file upload only
 *
 * Matrix responses are parsed by the spec parser (row[j] <-> columnHeaders[j]).
 * With `compat: true` (Breedbase compatibility mode) the response is first
 * rewritten into that shape by breedbaseCompat.js.
 *
 * To add a new data type, add an entry here; the rest of the app is generic.
 */
import { parseHdpMatrix } from '../data/brapiParse.js';
import { normalizeBreedbaseMatrix } from '../data/breedbaseCompat.js';

/** Parse a matrix `result`, rewriting it from Breedbase's format first when `compat` is on. */
function toDataset(result, { compat, fallbackHeaders, featureIdKey, ...parseOpts }) {
  let warnings = [];
  if (compat) ({ result, warnings } = normalizeBreedbaseMatrix(result, { fallbackHeaders, featureIdKey }));
  return parseHdpMatrix(result, { ...parseOpts, featureIdKey, warnings });
}

function protocolLabel(p) {
  const title = p.protocolTitle || p.protocolName || `Protocol ${p.protocolDbId}`;
  return `${title} (ID ${p.protocolDbId})`;
}

function stripHeaders(list) {
  // Instance records can carry thousands of column headers; keep a count for display.
  return list.map((inst) => ({
    ...inst,
    headerCount: Array.isArray(inst.columnHeaders) ? inst.columnHeaders.length : null,
  }));
}

export const MODALITIES = {
  transcriptomics: {
    key: 'transcriptomics',
    label: 'Transcriptomics',
    featureNoun: 'gene',
    featureNounPlural: 'genes',
    brapi: true,
    instancesFilterMatrix: true,
    protocolLabel,
    instanceLabel: (i) =>
      [
        `Instance ${i.instanceDbId}`,
        i.researchPurpose,
        i.uploadTimestamp ? String(i.uploadTimestamp).slice(0, 10) : null,
        i.headerCount ? `${i.headerCount.toLocaleString()} genes` : null,
      ]
        .filter(Boolean)
        .join(' · '),
    listProtocols: (client, opts) => client.paginate('/brapi/v2/transcriptomics/protocols', {}, opts),
    listInstances: async (client, protocolDbId, opts) =>
      stripHeaders(await client.paginate('/brapi/v2/transcriptomics/instances', { protocolDbId }, opts)),
    async fetchMatrix(client, { protocol, instance, studyDbId }, { signal, onProgress, compat = false } = {}) {
      const params = instance ? { instanceDbId: instance.instanceDbId } : { protocolDbId: protocol.protocolDbId };
      if (studyDbId) params.studyDbId = studyDbId;
      const json = await client.request('/brapi/v2/transcriptomics/matrix', params, { signal, onProgress });
      return toDataset(json.result, {
        compat,
        fallbackHeaders: instance?.columnHeaders,
        featureIdKey: 'geneId',
        modality: 'transcriptomics',
        name: `${protocol.protocolTitle || 'Transcriptomics'}${instance ? ` · instance ${instance.instanceDbId}` : ''}`,
        source: {
          kind: 'brapi',
          server: client.serverRoot,
          protocolDbId: protocol.protocolDbId,
          instanceDbId: instance?.instanceDbId ?? null,
          studyDbId: studyDbId || null,
          compat,
        },
      });
    },
    defaults: {
      transform: 'log2p1',
      topN: 0,
      minMean: 0,
    },
  },

  nirs: {
    key: 'nirs',
    label: 'NIRS',
    featureNoun: 'wavelength',
    featureNounPlural: 'wavelengths',
    brapi: true,
    // The NIRS matrix endpoint is per protocol; in Breedbase compatibility
    // mode an instance is used only to obtain the wavelength headers.
    instancesFilterMatrix: false,
    numericFeatures: true,
    protocolLabel: (p) => `${protocolLabel(p)}${p.deviceType ? ` · ${p.deviceType}` : ''}`,
    instanceLabel: (i) =>
      [
        `Instance ${i.instanceDbId}`,
        i.deviceSerialNumber ? `device ${i.deviceSerialNumber}` : null,
        i.uploadTimestamp ? String(i.uploadTimestamp).slice(0, 10) : null,
        i.headerCount ? `${i.headerCount} wavelengths` : null,
      ]
        .filter(Boolean)
        .join(' · '),
    listProtocols: (client, opts) => client.paginate('/brapi/v2/nirs/protocols', {}, opts),
    listInstances: async (client, protocolDbId, opts) =>
      stripHeaders(await client.paginate('/brapi/v2/nirs/instances', { protocolDbId }, opts)),
    async fetchMatrix(client, { protocol, instance, studyDbId, instances }, { signal, onProgress, compat = false } = {}) {
      const params = {};
      if (studyDbId) params.studyDbId = studyDbId;
      const json = await client.request(
        `/brapi/v2/nirs/${encodeURIComponent(protocol.protocolDbId)}/matrix`,
        params,
        { signal, onProgress },
      );
      // Breedbase's NIRS matrix has no columnHeaders; in compat mode take them from an instance.
      let fallbackHeaders = null;
      const hasHeaders = Array.isArray(json.result?.columnHeaders) && json.result.columnHeaders.length;
      if (compat && !hasHeaders) {
        fallbackHeaders = instance?.columnHeaders;
        if (!fallbackHeaders) {
          const list = instances?.length ? instances : await this.listInstances(client, protocol.protocolDbId, { signal });
          fallbackHeaders = list.find((i) => Array.isArray(i.columnHeaders) && i.columnHeaders.length)?.columnHeaders;
        }
      }
      return toDataset(json.result, {
        compat,
        fallbackHeaders,
        modality: 'nirs',
        name: `${protocol.protocolTitle || 'NIRS'}${studyDbId ? ` · study ${studyDbId}` : ''}`,
        sortNumericFeatures: true,
        source: {
          kind: 'brapi',
          server: client.serverRoot,
          protocolDbId: protocol.protocolDbId,
          studyDbId: studyDbId || null,
          compat,
        },
      });
    },
    defaults: {
      transform: 'none',
      snv: true,
      derivative: 0,
    },
  },

  metabolomics: {
    key: 'metabolomics',
    label: 'Metabolomics',
    featureNoun: 'metabolite',
    featureNounPlural: 'metabolites',
    brapi: false,
    unavailableReason:
      'Breedbase does not expose metabolomics through BrAPI yet. Load a metabolomics matrix from a CSV/TSV file instead.',
    defaults: {
      transform: 'log2p1',
    },
  },
};

export const MODALITY_LIST = Object.values(MODALITIES);

export function modalityInfo(key) {
  return (
    MODALITIES[key] || {
      key: 'generic',
      label: 'Generic matrix',
      featureNoun: 'feature',
      featureNounPlural: 'features',
      brapi: false,
      defaults: {},
    }
  );
}
