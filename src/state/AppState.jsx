import { createContext, useCallback, useContext, useMemo, useReducer, useRef } from 'react';
import { compute, workerGeneration } from '../worker/client.js';
import { loadSession, saveSession } from '../brapi/auth.js';
import { BrapiClient } from '../brapi/client.js';
import { modalityInfo } from '../brapi/modalities.js';
import { qcDefaultsFor } from '../analysis/qc.js';

const AppContext = createContext(null);

const initialState = () => ({
  view: loadSession() ? 'data' : 'connect',
  session: loadSession(), // { serverRoot, token, method, userDisplayName }
  raw: null,
  qcConfig: null,
  qc: { status: 'idle', result: null, error: null, version: 0 },
  results: {}, // toolKey -> { params, output, qcVersion }
  annotations: {}, // fieldName -> { [sampleId]: value }
});

function reducer(state, action) {
  switch (action.type) {
    case 'view':
      return { ...state, view: action.view };
    case 'session':
      return { ...state, session: action.session };
    case 'raw':
      return {
        ...state,
        raw: action.dataset,
        qcConfig: qcDefaultsFor(modalityInfo(action.dataset.modality).defaults),
        qc: { status: 'idle', result: null, error: null, version: state.qc.version },
        results: {},
        annotations: {},
      };
    case 'qcConfig':
      return { ...state, qcConfig: { ...state.qcConfig, ...action.patch } };
    case 'qcStart':
      return { ...state, qc: { ...state.qc, status: 'running', error: null } };
    case 'qcDone': {
      const flags = {};
      const out = action.result.outliers;
      if (out && !out.skipped) {
        out.sampleIds.forEach((id, i) => {
          flags[id] = out.flagged[i] ? 'flagged' : 'ok';
        });
      }
      return {
        ...state,
        qc: { status: 'done', result: action.result, error: null, version: state.qc.version + 1 },
        annotations: { ...state.annotations, 'QC outlier flag': flags },
      };
    }
    case 'qcError':
      return { ...state, qc: { ...state.qc, status: 'error', error: action.error } };
    case 'result':
      return {
        ...state,
        results: { ...state.results, [action.tool]: { ...action.payload, qcVersion: state.qc.version } },
      };
    case 'annotation': {
      const annotations = { ...state.annotations };
      if (action.values) annotations[action.field] = action.values;
      else delete annotations[action.field];
      return { ...state, annotations };
    }
    case 'clearData':
      return { ...state, raw: null, qcConfig: null, qc: { status: 'idle', result: null, error: null, version: state.qc.version }, results: {}, annotations: {} };
    default:
      throw new Error(`Unknown action ${action.type}`);
  }
}

export function AppProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, undefined, initialState);
  const rawGeneration = useRef(-1);
  const stateRef = useRef(state);
  stateRef.current = state;

  const ensureRawInWorker = useCallback(async (dataset) => {
    if (rawGeneration.current === workerGeneration() && workerGeneration() !== 0 && !dataset) return;
    const ds = dataset || stateRef.current.raw;
    if (!ds) throw new Error('No dataset loaded.');
    await compute('setRaw', { dataset: ds });
    rawGeneration.current = workerGeneration();
  }, []);

  const runQC = useCallback(
    async (config) => {
      const cfg = config || stateRef.current.qcConfig;
      dispatch({ type: 'qcStart' });
      try {
        await ensureRawInWorker();
        const result = await compute('qc', { config: cfg });
        dispatch({ type: 'qcDone', result });
        return result;
      } catch (err) {
        dispatch({ type: 'qcError', error: err.message });
        return null;
      }
    },
    [ensureRawInWorker],
  );

  const loadDataset = useCallback(
    async (dataset) => {
      dispatch({ type: 'raw', dataset });
      await ensureRawInWorker(dataset);
      const cfg = qcDefaultsFor(modalityInfo(dataset.modality).defaults);
      return runQC(cfg);
    },
    [ensureRawInWorker, runQC],
  );

  /** Run an analysis op on the cleaned dataset; re-runs QC first if the worker restarted. */
  const runAnalysis = useCallback(
    async (op, args) => {
      if (rawGeneration.current !== workerGeneration()) {
        await ensureRawInWorker();
        await compute('qc', { config: stateRef.current.qcConfig });
      }
      return compute(op, args);
    },
    [ensureRawInWorker],
  );

  const setSession = useCallback((session) => {
    saveSession(session);
    dispatch({ type: 'session', session });
  }, []);

  const client = useMemo(
    () => (state.session ? new BrapiClient(state.session.serverRoot, state.session.token) : null),
    [state.session],
  );

  const value = useMemo(
    () => ({ state, dispatch, client, setSession, loadDataset, runQC, runAnalysis }),
    [state, client, setSession, loadDataset, runQC, runAnalysis],
  );
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

/** Cleaned samples with annotation fields merged in (for coloring/grouping). */
export function useAnnotatedSamples() {
  const { state } = useApp();
  const ds = state.qc.result?.dataset;
  return useMemo(() => {
    if (!ds) return [];
    const fields = Object.entries(state.annotations);
    if (!fields.length) return ds.samples;
    return ds.samples.map((s) => {
      const extra = {};
      for (const [field, map] of fields) if (map[s.id] !== undefined) extra[field] = map[s.id];
      return { ...s, ...extra };
    });
  }, [ds, state.annotations]);
}
