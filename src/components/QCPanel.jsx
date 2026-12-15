import { useMemo, useState } from 'react';
import { useApp } from '../state/AppState.jsx';
import { modalityInfo } from '../brapi/modalities.js';
import { datasetToTSV, downloadText, toTSV } from '../data/csv.js';
import { sampleMetadataFields } from '../data/dataset.js';
import { Alert, Busy, Check, NumberField, Select, Stat, Tabs } from './common/Controls.jsx';
import DataTable from './common/DataTable.jsx';
import Plot from './common/Plot.jsx';
import { PALETTE, useColorMode, fmt, pct } from './common/theme.js';

/** JSON with sorted keys so configs compare equal regardless of key order. */
function stableStringify(v) {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

function parseList(text) {
  return text
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export default function QCPanel() {
  const { state, dispatch, runQC } = useApp();
  const { raw, qcConfig: cfg, qc } = state;
  const info = modalityInfo(raw.modality);
  const numericFeatures = raw.features.every((f) => Number.isFinite(f.position));
  const set = (patch) => dispatch({ type: 'qcConfig', patch });
  const setOut = (patch) => set({ outliers: { ...cfg.outliers, ...patch } });

  const [dropText, setDropText] = useState((cfg.dropFeatures || []).join('\n'));
  const [keepText, setKeepText] = useState((cfg.keepFeatures || []).join('\n'));

  const appliedConfig = qc.result?.config;
  const dirty = useMemo(() => {
    if (!appliedConfig) return true;
    const a = stableStringify({ ...cfg, dropFeatures: parseList(dropText), keepFeatures: parseList(keepText) });
    const b = stableStringify(appliedConfig);
    return a !== b;
  }, [cfg, appliedConfig, dropText, keepText]);

  function apply() {
    const config = { ...cfg, dropFeatures: parseList(dropText), keepFeatures: parseList(keepText) };
    set({ dropFeatures: config.dropFeatures, keepFeatures: config.keepFeatures });
    runQC(config);
  }

  const posRange = useMemo(() => {
    if (!numericFeatures) return null;
    const ps = raw.features.map((f) => f.position);
    return [Math.min(...ps), Math.max(...ps)];
  }, [raw, numericFeatures]);

  const running = qc.status === 'running';

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>QC &amp; filtering</h2>
          <p>
            Handle missing values, transform and filter {info.featureNounPlural}, and screen samples for outliers. Every
            analysis tool uses the cleaned matrix produced here.
          </p>
        </div>
        <div className="row">
          {qc.result && (
            <button className="btn" onClick={() => downloadText(`${safeName(raw.name)}_cleaned.tsv`, datasetToTSV(qc.result.dataset, { metaKeys: metaKeysOf(qc.result.dataset) }))}>
              Download cleaned matrix
            </button>
          )}
          <button className="btn primary" onClick={apply} disabled={running}>
            {running ? 'Running…' : dirty ? 'Apply QC' : 'Re-run QC'}
          </button>
        </div>
      </div>

      <div className="tool-layout">
        <div className="tool-controls">
          <section className="card stack">
            <h4>Missing values</h4>
            <div className="inline-fields">
              <NumberField label="Max missing / feature" value={cfg.maxFeatureMissing} min={0} max={1} step={0.05} onChange={(v) => set({ maxFeatureMissing: v ?? 0 })} />
              <NumberField label="Max missing / sample" value={cfg.maxSampleMissing} min={0} max={1} step={0.05} onChange={(v) => set({ maxSampleMissing: v ?? 0 })} />
            </div>
            <Select
              label="Impute remaining with"
              value={cfg.impute}
              onChange={(v) => set({ impute: v })}
              options={[
                { value: 'mean', label: 'Feature mean' },
                { value: 'median', label: 'Feature median' },
                { value: 'halfmin', label: 'Half feature minimum (metabolomics)' },
                { value: 'zero', label: 'Zero' },
              ]}
            />
          </section>

          <section className="card stack">
            <h4>Transform</h4>
            <Select
              label="Value transform"
              value={cfg.transform}
              onChange={(v) => set({ transform: v })}
              options={[
                { value: 'none', label: 'None' },
                { value: 'log2p1', label: 'log2(x + 1)' },
                { value: 'log10p1', label: 'log10(x + 1)' },
                { value: 'log2', label: 'log2(x)' },
                { value: 'cpm_log2', label: 'CPM + log2(x + 1) (RNA-seq counts)' },
              ]}
              hint={raw.modality === 'transcriptomics' ? 'Use log2(x+1) for TPM/FPKM, CPM + log2 for raw counts.' : undefined}
            />
            {(numericFeatures || raw.modality === 'nirs') && (
              <>
                <Check label="SNV (standard normal variate)" hint="Removes scatter/offset per spectrum." checked={cfg.snv} onChange={(v) => set({ snv: v })} />
                <Select
                  label="Savitzky–Golay derivative"
                  value={String(cfg.derivative)}
                  onChange={(v) => set({ derivative: Number(v) })}
                  options={[
                    { value: '0', label: 'None' },
                    { value: '1', label: '1st derivative' },
                    { value: '2', label: '2nd derivative' },
                  ]}
                />
                {cfg.derivative > 0 && (
                  <div className="inline-fields">
                    <NumberField label="Window (odd)" value={cfg.sgWindow} min={3} step={2} onChange={(v) => set({ sgWindow: Math.max(3, v | 1) })} />
                    <NumberField label="Poly order" value={cfg.sgPolyorder} min={1} max={5} step={1} onChange={(v) => set({ sgPolyorder: v ?? 2 })} />
                  </div>
                )}
              </>
            )}
          </section>

          <section className="card stack">
            <h4>Feature filters</h4>
            {posRange && (
              <div className="inline-fields">
                <NumberField
                  label={`From (${info.featureNoun})`}
                  value={cfg.featureRange?.[0] ?? null}
                  placeholder={String(posRange[0])}
                  onChange={(v) => set({ featureRange: [v, cfg.featureRange?.[1] ?? null] })}
                />
                <NumberField
                  label="To"
                  value={cfg.featureRange?.[1] ?? null}
                  placeholder={String(posRange[1])}
                  onChange={(v) => set({ featureRange: [cfg.featureRange?.[0] ?? null, v] })}
                />
              </div>
            )}
            <div className="inline-fields">
              <NumberField label="Min mean" value={cfg.minMean} min={0} onChange={(v) => set({ minMean: v ?? 0 })} />
              <NumberField label="Min variance" value={cfg.minVariance} min={0} onChange={(v) => set({ minVariance: v ?? 0 })} />
            </div>
            <NumberField
              label={`Keep top N most variable ${info.featureNounPlural}`}
              value={cfg.topN || null}
              placeholder="all"
              min={0}
              step={100}
              onChange={(v) => set({ topN: v ?? 0 })}
              hint="Thresholds apply after the transform. 0 or empty keeps all."
            />
            <details>
              <summary>Keep / drop lists</summary>
              <div className="stack" style={{ marginTop: 8 }}>
                <div className="field">
                  <label htmlFor="keep-list">Keep only these {info.featureNounPlural}</label>
                  <textarea id="keep-list" value={keepText} onChange={(e) => setKeepText(e.target.value)} placeholder="one ID per line" />
                </div>
                <div className="field">
                  <label htmlFor="drop-list">Drop these {info.featureNounPlural}</label>
                  <textarea id="drop-list" value={dropText} onChange={(e) => setDropText(e.target.value)} placeholder="one ID per line" />
                </div>
              </div>
            </details>
          </section>

          <section className="card stack">
            <h4>Outlier detection</h4>
            <Check label="Screen samples for outliers" checked={cfg.outliers.enabled} onChange={(v) => setOut({ enabled: v })} />
            {cfg.outliers.enabled && (
              <>
                <Check label="Hotelling T² (extreme within the PCA model)" checked={cfg.outliers.useT2} onChange={(v) => setOut({ useT2: v })} />
                <Check label="Q residual (poorly fit by the PCA model)" checked={cfg.outliers.useQ} onChange={(v) => setOut({ useQ: v })} />
                <Check label="Connectivity Z.k (weakly correlated with other samples)" checked={cfg.outliers.useConnectivity} onChange={(v) => setOut({ useConnectivity: v })} />
                <div className="inline-fields">
                  <Select
                    label="Significance"
                    value={String(cfg.outliers.alpha)}
                    onChange={(v) => setOut({ alpha: Number(v) })}
                    options={[
                      { value: '0.05', label: '95%' },
                      { value: '0.01', label: '99%' },
                      { value: '0.001', label: '99.9%' },
                    ]}
                  />
                  <NumberField label="Z.k threshold" value={cfg.outliers.zkThreshold} step={0.5} max={0} onChange={(v) => setOut({ zkThreshold: v ?? -2.5 })} />
                </div>
                <div className="inline-fields">
                  <NumberField label="PCs (0 = auto)" value={cfg.outliers.nComponents} min={0} max={10} step={1} onChange={(v) => setOut({ nComponents: v ?? 0 })} />
                  <Select
                    label="Scaling"
                    value={cfg.outliers.scaling}
                    onChange={(v) => setOut({ scaling: v })}
                    options={[
                      { value: 'autoscale', label: 'Autoscale' },
                      { value: 'pareto', label: 'Pareto' },
                      { value: 'center', label: 'Center only' },
                    ]}
                  />
                </div>
                <Check
                  label="Exclude flagged samples automatically"
                  hint="Otherwise flagged samples stay in; exclude them one by one in the table."
                  checked={cfg.autoExclude}
                  onChange={(v) => set({ autoExclude: v })}
                />
              </>
            )}
          </section>
        </div>

        <div className="stack">
          {qc.status === 'error' && <Alert kind="error" title="QC failed.">{qc.error}</Alert>}
          {running && (
            <div className="card">
              <Busy label="Running QC…" />
            </div>
          )}
          {dirty && qc.result && !running && <Alert kind="warn">Settings changed. Click <strong>Apply QC</strong> to update the cleaned dataset.</Alert>}
          {qc.result && <QCResults result={qc.result} />}
        </div>
      </div>
    </div>
  );
}

function metaKeysOf(ds) {
  return sampleMetadataFields(ds.samples)
    .map((f) => f.key)
    .filter((k) => k !== 'name');
}

function safeName(s) {
  return String(s || 'dataset').replace(/[^\w.-]+/g, '_').slice(0, 60);
}

function QCResults({ result }) {
  const { state } = useApp();
  const raw = state.raw;
  const ds = result.dataset;
  const [tab, setTab] = useState('outliers');
  const out = result.outliers;

  return (
    <>
      <div className="card stack">
        <div className="stats">
          <Stat label="Samples" value={ds.nRows.toLocaleString()} sub={`of ${raw.nRows.toLocaleString()} loaded`} />
          <Stat label="Features" value={ds.nCols.toLocaleString()} sub={`of ${raw.nCols.toLocaleString()} loaded`} />
          <Stat label="Flagged outliers" value={out && !out.skipped ? out.nFlagged : '—'} sub={out && !out.skipped ? `${out.nComponents} PCs, ${pct(out.cumulative, 0)} var.` : out?.reason} />
          <Stat label="Samples removed" value={result.removedSamples.length} />
        </div>
      </div>
      <div className="card">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'outliers', label: 'Outliers' },
            { value: 'log', label: 'Pipeline log' },
            { value: 'removed', label: `Removed samples (${result.removedSamples.length})` },
          ]}
        />
        {tab === 'log' && <PipelineLog log={result.log} />}
        {tab === 'removed' && <RemovedSamples removed={result.removedSamples} />}
        {tab === 'outliers' && (out ? out.skipped ? <Alert kind="info">{out.reason}</Alert> : <OutlierReport out={out} /> : <p className="muted">Outlier detection is off.</p>)}
      </div>
    </>
  );
}

function PipelineLog({ log }) {
  return (
    <ol className="log-list">
      {log.map((l, i) => (
        <li key={i}>
          <span className="n">{i + 1}</span>
          <strong>{l.step}</strong>
          <span>{l.detail}</span>
          <span className="dims">
            {l.nSamples} × {l.nFeatures}
          </span>
        </li>
      ))}
    </ol>
  );
}

function RemovedSamples({ removed }) {
  const { state, dispatch } = useApp();
  const cfg = state.qcConfig;
  if (!removed.length) return <p className="muted">No samples removed.</p>;
  const restore = (id) => {
    dispatch({
      type: 'qcConfig',
      patch: {
        excludedSamples: cfg.excludedSamples.filter((x) => x !== id),
        includedSamples: [...new Set([...cfg.includedSamples, id])],
      },
    });
  };
  return (
    <DataTable
      columns={[
        { key: 'name', label: 'Sample' },
        { key: 'reason', label: 'Reason' },
        {
          key: 'action',
          label: '',
          render: (r) =>
            r.reason === 'excluded manually' || r.reason === 'flagged outlier' ? (
              <button className="btn small" onClick={() => restore(r.id)}>
                Restore
              </button>
            ) : null,
        },
      ]}
      rows={removed}
      pageSize={25}
    />
  );
}

function OutlierReport({ out }) {
  const { state, dispatch } = useApp();
  const cfg = state.qcConfig;
  const mode = useColorMode();
  const t = PALETTE[mode];
  const n = out.sampleIds.length;

  const manual = new Set(cfg.excludedSamples);
  const included = new Set(cfg.includedSamples);
  const isExcluded = (id, i) => manual.has(id) || (cfg.autoExclude && out.flagged[i] && !included.has(id));

  const toggle = (id, i) => {
    const excl = isExcluded(id, i);
    let excludedSamples = [...cfg.excludedSamples];
    let includedSamples = [...cfg.includedSamples];
    if (excl) {
      excludedSamples = excludedSamples.filter((x) => x !== id);
      if (cfg.autoExclude && out.flagged[i]) includedSamples = [...new Set([...includedSamples, id])];
    } else {
      includedSamples = includedSamples.filter((x) => x !== id);
      if (!(cfg.autoExclude && out.flagged[i])) excludedSamples = [...new Set([...excludedSamples, id])];
    }
    dispatch({ type: 'qcConfig', patch: { excludedSamples, includedSamples } });
  };

  const rows = useMemo(
    () =>
      out.sampleIds.map((id, i) => ({
        __key: id,
        id,
        i,
        name: out.sampleNames[i],
        t2: out.t2[i],
        q: out.q[i],
        zk: out.zk ? out.zk[i] : null,
        flagged: out.flagged[i],
        flags: [out.flags[i].t2 && 'T²', out.flags[i].q && 'Q', out.flags[i].zk && 'Z.k'].filter(Boolean).join(', '),
      })),
    [out],
  );

  const flaggedIdx = rows.filter((r) => r.flagged).map((r) => r.i);
  const okIdx = rows.filter((r) => !r.flagged).map((r) => r.i);

  const pick = (arr, idx) => idx.map((i) => arr[i]);
  const names = out.sampleNames;

  const influence = {
    data: [
      {
        type: 'scattergl',
        mode: 'markers',
        name: `Within limits (${okIdx.length})`,
        x: pick(out.t2, okIdx),
        y: pick(out.q, okIdx),
        text: pick(names, okIdx),
        marker: { size: 8, color: t.categorical[0], line: { color: t.surface, width: 1 } },
        hovertemplate: '<b>%{text}</b><br>T²: %{x:.3g}<br>Q: %{y:.3g}<extra></extra>',
      },
      {
        type: 'scattergl',
        mode: 'markers',
        name: `Flagged (${flaggedIdx.length})`,
        x: pick(out.t2, flaggedIdx),
        y: pick(out.q, flaggedIdx),
        text: pick(names, flaggedIdx),
        marker: { size: 10, color: t.flag, symbol: 'diamond', line: { color: t.surface, width: 1 } },
        hovertemplate: '<b>%{text}</b><br>T²: %{x:.3g}<br>Q: %{y:.3g}<extra></extra>',
      },
    ],
    layout: {
      xaxis: { title: `Hotelling T² (${out.nComponents} PCs)`, rangemode: 'tozero' },
      yaxis: { title: 'Q residual (SPE)', rangemode: 'tozero' },
      shapes: [
        Number.isFinite(out.t2Limit) && { type: 'line', xref: 'x', yref: 'paper', x0: out.t2Limit, x1: out.t2Limit, y0: 0, y1: 1, line: { color: t.limit, dash: 'dash', width: 1.5 } },
        Number.isFinite(out.qLimit) && { type: 'line', xref: 'paper', yref: 'y', x0: 0, x1: 1, y0: out.qLimit, y1: out.qLimit, line: { color: t.limit, dash: 'dash', width: 1.5 } },
      ].filter(Boolean),
      legend: { orientation: 'h', y: -0.2 },
    },
  };

  const pcPlot = {
    data: [
      {
        type: 'scattergl',
        mode: 'markers',
        name: 'Within limits',
        x: pick(out.pc1, okIdx),
        y: pick(out.pc2, okIdx),
        text: pick(names, okIdx),
        marker: { size: 8, color: t.categorical[0], line: { color: t.surface, width: 1 } },
        hovertemplate: '<b>%{text}</b><extra></extra>',
        showlegend: false,
      },
      {
        type: 'scattergl',
        mode: 'markers',
        name: 'Flagged',
        x: pick(out.pc1, flaggedIdx),
        y: pick(out.pc2, flaggedIdx),
        text: pick(names, flaggedIdx),
        marker: { size: 10, color: t.flag, symbol: 'diamond', line: { color: t.surface, width: 1 } },
        hovertemplate: '<b>%{text}</b> (flagged)<extra></extra>',
        showlegend: false,
      },
    ],
    layout: {
      xaxis: { title: `PC1 (${pct(out.explained[0])})` },
      yaxis: { title: `PC2 (${pct(out.explained[1] ?? 0)})` },
    },
  };

  const zkPlot = out.zk && (() => {
    const order = [...Array(n).keys()].sort((a, b) => out.zk[a] - out.zk[b]);
    return {
      data: [
        {
          type: 'scattergl',
          mode: 'markers',
          x: order.map((_, r) => r + 1),
          y: order.map((i) => out.zk[i]),
          text: order.map((i) => names[i]),
          marker: { size: 7, color: order.map((i) => (out.flags[i].zk ? t.flag : t.categorical[0])) },
          hovertemplate: '<b>%{text}</b><br>Z.k: %{y:.2f}<extra></extra>',
          showlegend: false,
        },
      ],
      layout: {
        xaxis: { title: 'Samples (sorted)' },
        yaxis: { title: 'Standardized connectivity Z.k' },
        shapes: [{ type: 'line', xref: 'paper', yref: 'y', x0: 0, x1: 1, y0: out.zkThreshold, y1: out.zkThreshold, line: { color: t.limit, dash: 'dash', width: 1.5 } }],
      },
    };
  })();

  const download = () => {
    const header = ['sample', 'T2', 'T2_limit', 'Q', 'Q_limit', 'Zk', 'flags', 'excluded'];
    const body = rows.map((r) => [r.name, r.t2, out.t2Limit, r.q, out.qLimit, r.zk, r.flags, isExcluded(r.id, r.i) ? 'yes' : 'no']);
    downloadText('outlier_report.tsv', toTSV(header, body));
  };

  return (
    <div className="stack">
      <p className="small muted">
        PCA model with {out.nComponents} components ({pct(out.cumulative, 0)} of variance), fit on {out.fitSize} of {n} samples after
        robust refitting. Dashed lines mark the {(100 * (1 - out.alpha)).toFixed(out.alpha < 0.01 ? 1 : 0)}% limits.
      </p>
      <div className="grid-2">
        <div>
          <h3>Influence plot</h3>
          <Plot data={influence.data} layout={influence.layout} height={340} filename="outliers-influence" />
        </div>
        <div>
          <h3>PCA overview</h3>
          <Plot data={pcPlot.data} layout={pcPlot.layout} height={340} filename="outliers-pca" />
        </div>
      </div>
      {zkPlot && (
        <div>
          <h3>Sample connectivity</h3>
          <Plot data={zkPlot.data} layout={zkPlot.layout} height={260} filename="outliers-connectivity" />
        </div>
      )}
      <div>
        <div className="row" style={{ marginBottom: 8 }}>
          <h3>Samples</h3>
          <span className="spacer" />
          <span className="small muted">Changes take effect when you click Apply QC.</span>
        </div>
        <DataTable
          columns={[
            {
              key: 'exclude',
              label: 'Exclude',
              render: (r) => (
                <input type="checkbox" aria-label={`Exclude ${r.name}`} checked={isExcluded(r.id, r.i)} onChange={() => toggle(r.id, r.i)} />
              ),
            },
            { key: 'name', label: 'Sample' },
            { key: 't2', label: 'T²', numeric: true, digits: 3 },
            { key: 'q', label: 'Q', numeric: true, digits: 3 },
            { key: 'zk', label: 'Z.k', numeric: true, digits: 2 },
            {
              key: 'flags',
              label: 'Status',
              render: (r) => (r.flagged ? <span className="badge flag">flagged ({r.flags})</span> : <span className="badge ok">ok</span>),
            },
          ]}
          rows={rows}
          rowClass={(r) => (r.flagged ? 'flagged' : undefined)}
          pageSize={25}
          onDownload={download}
        />
        <p className="legend-note">
          Limits: T² {fmt(out.t2Limit)} · Q {fmt(out.qLimit)} · Z.k {out.zkThreshold}
        </p>
      </div>
    </div>
  );
}
