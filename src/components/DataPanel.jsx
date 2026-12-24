import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../state/AppState.jsx';
import { MODALITY_LIST, modalityInfo } from '../brapi/modalities.js';
import { getBreedbaseCompat, setBreedbaseCompat } from '../brapi/serverPrefs.js';
import { isTestServer } from '../brapi/testServer.js';
import { datasetFromDelimited } from '../data/csv.js';
import { sampleMetadataFields } from '../data/dataset.js';
import { Alert, Busy, Check, Progress, Segmented, Select, Stat } from './common/Controls.jsx';
import DataTable from './common/DataTable.jsx';
import Plot from './common/Plot.jsx';
import { PALETTE, useColorMode, pct } from './common/theme.js';

export default function DataPanel() {
  const { state, dispatch, client } = useApp();
  const [modality, setModality] = useState(state.raw?.modality && MODALITY_LIST.some((m) => m.key === state.raw.modality) ? state.raw.modality : 'transcriptomics');
  const info = modalityInfo(modality);
  const canBrapi = info.brapi && !!client;
  const [source, setSource] = useState(info.brapi && client ? 'brapi' : 'file');

  useEffect(() => {
    if (!modalityInfo(modality).brapi) setSource('file');
    else if (client) setSource('brapi');
  }, [modality, client]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Load data</h2>
          <p>Choose a data type, then pull a matrix from the connected BrAPI server or upload a delimited file.</p>
        </div>
      </div>

      <div className="card stack">
        <h3>Data type</h3>
        <Segmented
          value={modality}
          onChange={setModality}
          options={MODALITY_LIST.map((m) => ({ value: m.key, label: m.brapi ? m.label : `${m.label} (file upload only)` }))}
        />
        <div className="field">
          <span className="field-label">Source</span>
          <Segmented
            value={source}
            onChange={setSource}
            options={[
              ...(info.brapi ? [{ value: 'brapi', label: 'BrAPI server' }] : []),
              { value: 'file', label: 'Upload file' },
            ]}
          />
        </div>
        {source === 'brapi' && info.brapi && !client && (
          <Alert kind="info">
            Not connected to a BrAPI server.{' '}
            <button className="btn small" onClick={() => dispatch({ type: 'view', view: 'connect' })}>
              Connect
            </button>
          </Alert>
        )}
        {!info.brapi && <Alert kind="info">{info.unavailableReason}</Alert>}
      </div>

      {source === 'brapi' && canBrapi && <BrapiLoader key={`${modality}:${client.serverRoot}`} modality={modality} />}
      {source === 'file' && <FileLoader modality={modality} />}

      {state.raw && <DatasetOverview />}
    </div>
  );
}

/* ---------------- BrAPI loader ---------------- */

function BrapiLoader({ modality }) {
  const { client, loadDataset, dispatch } = useApp();
  const info = modalityInfo(modality);
  const [protocols, setProtocols] = useState(null);
  const [protocolId, setProtocolId] = useState('');
  const [instances, setInstances] = useState(null);
  const [instanceId, setInstanceId] = useState('');
  const [studyDbId, setStudyDbId] = useState('');
  const [compat, setCompat] = useState(() => getBreedbaseCompat(client.serverRoot));
  const [status, setStatus] = useState({ kind: 'idle' });
  const [progress, setProgress] = useState(null);
  const abortRef = useRef(null);

  const handleError = (err) => {
    if (err.name === 'AbortError') {
      setStatus({ kind: 'idle', message: 'Cancelled.' });
      return;
    }
    setStatus({ kind: 'error', message: err.message, isAuth: !!err.isAuth });
  };

  useEffect(() => {
    const ac = new AbortController();
    setStatus({ kind: 'busy', message: `Loading ${info.label} protocols…` });
    info
      .listProtocols(client, { signal: ac.signal })
      .then((list) => {
        setProtocols(list);
        setStatus({ kind: 'idle' });
        if (list.length === 1) setProtocolId(String(list[0].protocolDbId));
      })
      .catch(handleError);
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, modality]);

  useEffect(() => {
    setInstances(null);
    setInstanceId('');
    if (!protocolId) return undefined;
    const ac = new AbortController();
    setStatus({ kind: 'busy', message: 'Loading instances…' });
    info
      .listInstances(client, protocolId, { signal: ac.signal })
      .then((list) => {
        setInstances(list);
        setStatus({ kind: 'idle' });
      })
      .catch(handleError);
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [protocolId]);

  const protocol = protocols?.find((p) => String(p.protocolDbId) === protocolId);
  const instance = instances?.find((i) => String(i.instanceDbId) === instanceId);

  async function load() {
    const ac = new AbortController();
    abortRef.current = ac;
    setProgress({ loaded: 0, total: null });
    setStatus({ kind: 'busy', message: 'Downloading matrix… (large HDP matrices can take several minutes)' });
    try {
      const ds = await info.fetchMatrix(
        client,
        { protocol, instance, instances, studyDbId: studyDbId.trim() || null },
        { signal: ac.signal, onProgress: (loaded, total) => setProgress({ loaded, total }), compat },
      );
      setStatus({ kind: 'busy', message: 'Running default QC…' });
      setProgress(null);
      await loadDataset(ds);
      setStatus({ kind: 'done', message: `Loaded ${ds.nRows} samples × ${ds.nCols} ${info.featureNounPlural}.` });
    } catch (err) {
      handleError(err);
    } finally {
      setProgress(null);
      abortRef.current = null;
    }
  }

  const busy = status.kind === 'busy';
  const instanceOptions = [
    {
      value: '',
      label: info.instancesFilterMatrix(compat) ? 'All samples in protocol' : 'Use first instance for wavelength headers',
    },
    ...(instances || []).map((i) => ({ value: String(i.instanceDbId), label: info.instanceLabel(i) })),
  ];

  return (
    <div className="card stack">
      <div className="card-head">
        <div>
          <h3>{info.label} from BrAPI</h3>
          <p>{isTestServer(client.serverRoot) ? 'Built-in test data server' : <code>{client.serverRoot}</code>}</p>
        </div>
      </div>

      {protocols && !protocols.length && (
        <Alert kind="info">The server has no {info.label.toLowerCase()} protocols visible to this account.</Alert>
      )}

      {protocols && protocols.length > 0 && (
        <div className="grid-2">
          <Select
            label="Protocol"
            value={protocolId}
            onChange={setProtocolId}
            options={[{ value: '', label: '— select a protocol —' }, ...protocols.map((p) => ({ value: String(p.protocolDbId), label: info.protocolLabel(p) }))]}
          />
          <Select
            label="Instance (upload)"
            value={instanceId}
            onChange={setInstanceId}
            disabled={!instances}
            options={instanceOptions}
            hint={
              !info.instancesFilterMatrix(compat)
                ? 'In compatibility mode the NIRS matrix has every sample in the protocol; filter with a study ID.'
                : instances
                  ? `${instances.length} instance(s)`
                  : undefined
            }
          />
        </div>
      )}

      {protocol && (
        <div className="grid-2">
          <div className="field">
            <label htmlFor="study-id">Study ID (optional)</label>
            <input id="study-id" type="text" value={studyDbId} onChange={(e) => setStudyDbId(e.target.value)} placeholder="studyDbId" />
            <span className="hint">Restrict the matrix to samples from one trial.</span>
          </div>
          {protocol.protocolDescription && (
            <div className="field">
              <span className="field-label">Description</span>
              <span className="small">{protocol.protocolDescription}</span>
            </div>
          )}
        </div>
      )}

      {!isTestServer(client.serverRoot) && (
      <Check
        label="Breedbase compatibility mode"
        checked={compat}
        onChange={(on) => {
          setCompat(on);
          setBreedbaseCompat(client.serverRoot, on);
        }}
        hint="For older Breedbase versions whose HDP endpoints do not follow the BrAPI matrix format (values in Perl sort order, NIRS headers only on instances, extra fields inside rows). Leave off for servers that follow the spec, including updated Breedbase. Remembered for this server."
      />
      )}

      {status.kind === 'error' && (
        <Alert kind="error">
          {status.message}
          {status.isAuth && (
            <>
              {' '}
              <button className="btn small" onClick={() => dispatch({ type: 'view', view: 'connect' })}>
                Log in again
              </button>
            </>
          )}
        </Alert>
      )}
      {status.kind === 'done' && <Alert kind="ok">{status.message}</Alert>}
      {status.kind === 'idle' && status.message && <Alert kind="info">{status.message}</Alert>}

      {busy && (
        <div className="stack">
          <Busy label={status.message} />
          {progress && (
            <>
              <Progress value={progress.total ? progress.loaded / progress.total : null} />
              <span className="small muted">
                {(progress.loaded / 1e6).toFixed(1)} MB{progress.total ? ` of ${(progress.total / 1e6).toFixed(1)} MB` : ' received'}
              </span>
            </>
          )}
        </div>
      )}

      <div className="row">
        <button className="btn primary" disabled={!protocol || busy} onClick={load}>
          Load matrix
        </button>
        {abortRef.current && (
          <button className="btn danger" onClick={() => abortRef.current?.abort()}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}

/* ---------------- File loader ---------------- */

function FileLoader({ modality }) {
  const { loadDataset } = useApp();
  const [file, setFile] = useState(null);
  const [transposed, setTransposed] = useState(false);
  const [status, setStatus] = useState({ kind: 'idle' });
  const info = modalityInfo(modality);

  async function load() {
    if (!file) return;
    setStatus({ kind: 'busy' });
    try {
      const text = await file.text();
      const ds = datasetFromDelimited(text, { modality, name: file.name, transposed });
      await loadDataset(ds);
      setStatus({ kind: 'done', message: `Loaded ${ds.nRows} samples × ${ds.nCols} ${info.featureNounPlural}.` });
    } catch (err) {
      setStatus({ kind: 'error', message: err.message });
    }
  }

  return (
    <div className="card stack">
      <h3>Upload a {info.label.toLowerCase()} matrix</h3>
      <p className="small muted">
        CSV or TSV. One row per sample, first column = sample name. Optional metadata columns (e.g. <code>germplasmName</code>,{' '}
        <code>tissue_type</code>, <code>study</code>) may follow; numeric {info.featureNoun} columns come after them. Empty
        cells and <code>NA</code> are treated as missing.
      </p>
      <div className="field">
        <label htmlFor="file-input">File</label>
        <input id="file-input" type="file" accept=".csv,.tsv,.txt,.tab,text/csv,text/tab-separated-values" onChange={(e) => setFile(e.target.files?.[0] || null)} />
      </div>
      <Check label={`Rows are ${info.featureNounPlural} and columns are samples (transpose)`} checked={transposed} onChange={setTransposed} />
      {status.kind === 'error' && <Alert kind="error">{status.message}</Alert>}
      {status.kind === 'done' && <Alert kind="ok">{status.message}</Alert>}
      <div className="row">
        <button className="btn primary" disabled={!file || status.kind === 'busy'} onClick={load}>
          Load file
        </button>
        {status.kind === 'busy' && <Busy label="Parsing and running default QC…" />}
      </div>
    </div>
  );
}

/* ---------------- Overview ---------------- */

function DatasetOverview() {
  const { state, dispatch } = useApp();
  const ds = state.raw;
  const info = modalityInfo(ds.modality);
  const mode = useColorMode();
  const t = PALETTE[mode];

  const summary = useMemo(() => {
    let missing = 0;
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < ds.values.length; i++) {
      const v = ds.values[i];
      if (v !== v) missing++;
      else {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    return { missing: missing / ds.values.length, min, max, fields: sampleMetadataFields(ds.samples) };
  }, [ds]);

  const numericFeatures = ds.features.every((f) => Number.isFinite(f.position));

  const overviewPlot = useMemo(() => {
    const n = ds.nRows;
    const p = ds.nCols;
    if (numericFeatures) {
      // spectra: up to 150 evenly spaced samples
      const step = Math.max(1, Math.floor(n / 150));
      const x = ds.features.map((f) => f.position);
      const traces = [];
      for (let i = 0; i < n; i += step) {
        traces.push({
          type: 'scattergl',
          mode: 'lines',
          x,
          y: Array.from(ds.values.subarray(i * p, (i + 1) * p)),
          line: { width: 1, color: t.categorical[0] },
          opacity: 0.35,
          name: ds.samples[i].name,
          hovertemplate: `${ds.samples[i].name}<br>%{x}: %{y:.4g}<extra></extra>`,
          showlegend: false,
        });
      }
      return {
        title: `Raw spectra (${traces.length} of ${n} samples)`,
        data: traces,
        layout: { xaxis: { title: info.featureNoun }, yaxis: { title: 'value' } },
      };
    }
    // value distribution (sampled)
    const maxPts = 200000;
    const stride = Math.max(1, Math.floor(ds.values.length / maxPts));
    const vals = [];
    for (let i = 0; i < ds.values.length; i += stride) if (ds.values[i] === ds.values[i]) vals.push(ds.values[i]);
    return {
      title: 'Distribution of raw values',
      data: [{ type: 'histogram', x: vals, nbinsx: 80, marker: { color: t.categorical[0], line: { color: t.surface, width: 1 } }, hovertemplate: '%{x}: %{y} values<extra></extra>' }],
      layout: { xaxis: { title: 'value' }, yaxis: { title: 'count' }, bargap: 0.02 },
    };
  }, [ds, numericFeatures, t, info.featureNoun]);

  const skewHint =
    !numericFeatures && summary.min >= 0 && summary.max > 100
      ? 'Values look like raw counts or intensities (non-negative, large range). A log2 or CPM + log2 transform in QC is recommended.'
      : null;

  const metaCols = summary.fields.slice(0, 8).map((f) => ({ key: f.key, label: f.key }));

  return (
    <>
      <div className="card stack">
        <div className="card-head">
          <div>
            <h3>{ds.name}</h3>
            <p>{info.label}</p>
          </div>
          <button className="btn primary" onClick={() => dispatch({ type: 'view', view: 'qc' })}>
            Go to QC
          </button>
        </div>
        <div className="stats">
          <Stat label="Samples" value={ds.nRows.toLocaleString()} />
          <Stat label={info.featureNounPlural[0].toUpperCase() + info.featureNounPlural.slice(1)} value={ds.nCols.toLocaleString()} />
          <Stat label="Missing" value={pct(summary.missing, 2)} />
          <Stat label="Value range" value={`${Number(summary.min.toPrecision(3))} – ${Number(summary.max.toPrecision(3))}`} />
          <Stat label="Metadata fields" value={summary.fields.length} sub={summary.fields.slice(0, 3).map((f) => f.key).join(', ')} />
        </div>
        {ds.warnings?.length > 0 && (
          <Alert kind="warn" title="Notes:">
            <ul>
              {ds.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </Alert>
        )}
        {skewHint && <Alert kind="info">{skewHint}</Alert>}
        <Plot data={overviewPlot.data} layout={{ ...overviewPlot.layout, title: overviewPlot.title }} height={340} filename="raw-overview" />
      </div>
      <div className="card">
        <div className="card-head">
          <h3>Samples</h3>
        </div>
        <DataTable columns={[{ key: 'name', label: 'Sample' }, ...metaCols.filter((c) => c.key !== 'name')]} rows={ds.samples} pageSize={25} />
      </div>
    </>
  );
}
