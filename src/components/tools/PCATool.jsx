import { useEffect, useMemo, useState } from 'react';
import { useApp, useAnnotatedSamples } from '../../state/AppState.jsx';
import { useTool } from '../common/useTool.js';
import { Alert, Busy, Check, ColorBySelect, NumberField, Select, StaleNotice, Tabs } from '../common/Controls.jsx';
import ScatterPlot from '../common/ScatterPlot.jsx';
import Plot from '../common/Plot.jsx';
import DataTable from '../common/DataTable.jsx';
import { PALETTE, useColorMode, pct } from '../common/theme.js';
import { downloadText, toTSV } from '../../data/csv.js';
import { modalityInfo } from '../../brapi/modalities.js';
import { ScalingSelect } from './shared.jsx';

export default function PCATool() {
  const { state } = useApp();
  const ds = state.qc.result.dataset;
  const samples = useAnnotatedSamples();
  const tool = useTool('pca', 'pca');
  const [scaling, setScaling] = useState(tool.params?.scaling ?? 'center');
  const [nComponents, setNComponents] = useState(tool.params?.nComponents ?? 10);
  const [tab, setTab] = useState('scores');

  const run = () => tool.run({ scaling, nComponents: Math.max(2, nComponents || 10) });

  useEffect(() => {
    if (!tool.result && !tool.running) run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const out = tool.output;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Principal component analysis</h2>
          <p>
            Projects samples onto the directions of greatest variance in the cleaned matrix ({ds.nRows} samples ×{' '}
            {ds.nCols.toLocaleString()} features).
          </p>
        </div>
      </div>
      <div className="tool-layout">
        <div className="tool-controls">
          <div className="card stack">
            <ScalingSelect value={scaling} onChange={setScaling} />
            <NumberField label="Components" value={nComponents} min={2} max={50} step={1} onChange={setNComponents} />
            <button className="btn primary block" onClick={run} disabled={tool.running}>
              {tool.running ? 'Running…' : 'Run PCA'}
            </button>
          </div>
        </div>
        <div className="stack">
          <StaleNotice result={tool.result} qcVersion={state.qc.version} onRerun={run} />
          {tool.error && <Alert kind="error">{tool.error}</Alert>}
          {tool.running && !out && (
            <div className="card">
              <Busy label="Computing PCA…" />
            </div>
          )}
          {out && (
            <div className="card">
              <Tabs
                value={tab}
                onChange={setTab}
                tabs={[
                  { value: 'scores', label: 'Scores' },
                  { value: 'scree', label: 'Variance explained' },
                  { value: 'loadings', label: 'Loadings' },
                  { value: 'tables', label: 'Tables' },
                ]}
              />
              {tab === 'scores' && <ScoresView out={out} samples={samples} />}
              {tab === 'scree' && <ScreeView out={out} />}
              {tab === 'loadings' && <LoadingsView out={out} ds={ds} />}
              {tab === 'tables' && <TablesView out={out} ds={ds} samples={samples} />}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ScoresView({ out, samples, prefix = 'PC', coordsKey = 'scores', explained = out.explained }) {
  const k = out[coordsKey].length;
  const [pcxRaw, setPcx] = useState(0);
  const [pcyRaw, setPcy] = useState(Math.min(1, k - 1));
  const [pczRaw, setPcz] = useState(Math.min(2, k - 1));
  // clamp in case a re-run produced fewer components
  const pcx = Math.min(pcxRaw, k - 1);
  const pcy = Math.min(pcyRaw, k - 1);
  const pcz = Math.min(pczRaw, k - 1);
  const [three, setThree] = useState(false);
  const [colorBy, setColorBy] = useState(samples[0]?.germplasmName ? 'germplasmName' : '');
  const [labels, setLabels] = useState(false);
  const [size, setSize] = useState(9);
  const pcOptions = [...Array(k).keys()].map((i) => ({ value: String(i), label: `${prefix}${i + 1}${explained ? ` (${pct(explained[i])})` : ''}` }));
  const title = (i) => `${prefix}${i + 1}${explained ? ` (${pct(explained[i])})` : ''}`;
  const flagged = useMemo(() => {
    const s = new Set();
    samples.forEach((smp, i) => {
      if (smp['QC outlier flag'] === 'flagged') s.add(i);
    });
    return s;
  }, [samples]);
  const [ringFlagged, setRingFlagged] = useState(true);

  return (
    <div className="stack">
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <div style={{ width: 150 }}>
          <Select label="X axis" value={String(pcx)} onChange={(v) => setPcx(Number(v))} options={pcOptions} />
        </div>
        <div style={{ width: 150 }}>
          <Select label="Y axis" value={String(pcy)} onChange={(v) => setPcy(Number(v))} options={pcOptions} />
        </div>
        {three && k > 2 && (
          <div style={{ width: 150 }}>
            <Select label="Z axis" value={String(pcz)} onChange={(v) => setPcz(Number(v))} options={pcOptions} />
          </div>
        )}
        <div style={{ width: 220 }}>
          <ColorBySelect samples={samples} value={colorBy} onChange={setColorBy} />
        </div>
        <div style={{ width: 90 }}>
          <NumberField label="Point size" value={size} min={4} max={20} step={1} onChange={(v) => setSize(v || 9)} />
        </div>
      </div>
      <div className="row">
        {k > 2 && <Check label="3-D" checked={three} onChange={setThree} />}
        <Check label="Sample labels" checked={labels} onChange={setLabels} />
        {flagged.size > 0 && <Check label={`Ring QC-flagged samples (${flagged.size})`} checked={ringFlagged} onChange={setRingFlagged} />}
      </div>
      <ScatterPlot
        coords={[out[coordsKey][pcx], out[coordsKey][pcy], three ? out[coordsKey][pcz] : null]}
        axisTitles={[title(pcx), title(pcy), title(pcz)]}
        samples={samples}
        colorBy={colorBy}
        showLabels={labels}
        pointSize={size}
        three={three}
        highlight={ringFlagged ? flagged : null}
        highlightLabel="QC-flagged"
        filename={`${prefix.toLowerCase()}-scores`}
      />
    </div>
  );
}

function ScreeView({ out }) {
  const t = PALETTE[useColorMode()];
  const x = out.explained.map((_, i) => `PC${i + 1}`);
  return (
    <div className="stack">
      <Plot
        data={[
          {
            type: 'bar',
            x,
            y: out.explained.map((v) => v * 100),
            name: 'Per component',
            marker: { color: t.categorical[0], line: { color: t.surface, width: 1 } },
            hovertemplate: '%{x}: %{y:.2f}%<extra></extra>',
          },
          {
            type: 'scatter',
            mode: 'lines+markers',
            x,
            y: out.cumulative.map((v) => v * 100),
            name: 'Cumulative',
            line: { color: t.categorical[1], width: 2 },
            marker: { size: 8, color: t.categorical[1], line: { color: t.surface, width: 1 } },
            hovertemplate: 'up to %{x}: %{y:.1f}%<extra></extra>',
          },
        ]}
        layout={{ yaxis: { title: '% of total variance', range: [0, 100] }, legend: { orientation: 'h', y: 1.1 }, bargap: 0.3 }}
        height={380}
        filename="pca-variance"
      />
      <p className="legend-note">
        Total variance {out.totalVariance.toPrecision(4)} ({out.scaling} scaling). The first {out.nComponents} components explain{' '}
        {pct(out.cumulative[out.cumulative.length - 1])}.
      </p>
    </div>
  );
}

function LoadingsView({ out, ds }) {
  const t = PALETTE[useColorMode()];
  const info = modalityInfo(ds.modality);
  const numeric = ds.features.every((f) => Number.isFinite(f.position));
  const [pcs, setPcs] = useState([0]);
  const [pc, setPc] = useState(0);
  const [topN, setTopN] = useState(25);
  const k = out.loadings.length;

  if (numeric) {
    const x = ds.features.map((f) => f.position);
    return (
      <div className="stack">
        <div className="row">
          {[...Array(Math.min(k, 6)).keys()].map((i) => (
            <Check
              key={i}
              label={`PC${i + 1}`}
              checked={pcs.includes(i)}
              onChange={(v) => setPcs((cur) => (v ? [...cur, i].sort((a, b) => a - b).slice(0, 4) : cur.filter((c) => c !== i)))}
            />
          ))}
          <span className="small muted">(up to 4)</span>
        </div>
        <Plot
          data={pcs.map((i, s) => ({
            type: 'scattergl',
            mode: 'lines',
            x,
            y: Array.from(out.loadings[i]),
            name: `PC${i + 1} (${pct(out.explained[i])})`,
            line: { color: t.categorical[s], width: 2 },
            hovertemplate: `PC${i + 1}<br>%{x}: %{y:.4f}<extra></extra>`,
          }))}
          layout={{ xaxis: { title: info.featureNoun }, yaxis: { title: 'loading', zeroline: true }, legend: { orientation: 'h', y: 1.1 } }}
          height={400}
          filename="pca-loadings"
        />
      </div>
    );
  }

  const L = out.loadings[pc];
  const idx = [...Array(L.length).keys()].sort((a, b) => Math.abs(L[b]) - Math.abs(L[a])).slice(0, topN).reverse();
  return (
    <div className="stack">
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <div style={{ width: 160 }}>
          <Select label="Component" value={String(pc)} onChange={(v) => setPc(Number(v))} options={[...Array(k).keys()].map((i) => ({ value: String(i), label: `PC${i + 1}` }))} />
        </div>
        <div style={{ width: 120 }}>
          <NumberField label={`Top ${info.featureNounPlural}`} value={topN} min={5} max={100} step={5} onChange={(v) => setTopN(v || 25)} />
        </div>
      </div>
      <Plot
        data={[
          {
            type: 'bar',
            orientation: 'h',
            y: idx.map((j) => ds.features[j].label ?? ds.features[j].id),
            x: idx.map((j) => L[j]),
            marker: { color: idx.map((j) => (L[j] >= 0 ? t.categorical[0] : t.categorical[1])) },
            customdata: idx.map((j) => ds.features[j].functionalAnnotation || ''),
            hovertemplate: '<b>%{y}</b><br>loading %{x:.4f}<br>%{customdata}<extra></extra>',
          },
        ]}
        layout={{ xaxis: { title: `PC${pc + 1} loading`, zeroline: true }, yaxis: { automargin: true, tickfont: { size: 10 } }, margin: { l: 140 }, bargap: 0.25 }}
        height={Math.max(320, topN * 18 + 80)}
        filename={`pca-loadings-pc${pc + 1}`}
      />
      <p className="legend-note">Blue bars load positively, orange bars negatively.</p>
    </div>
  );
}

function TablesView({ out, ds, samples }) {
  const k = out.nComponents;
  const pcCols = [...Array(k).keys()].map((c) => ({ key: `PC${c + 1}`, label: `PC${c + 1}`, numeric: true }));
  const scoreRows = useMemo(
    () =>
      samples.map((s, i) => {
        const r = { __key: s.id, sample: s.name ?? s.id, germplasm: s.germplasmName ?? '' };
        for (let c = 0; c < k; c++) r[`PC${c + 1}`] = out.scores[c][i];
        return r;
      }),
    [samples, out, k],
  );
  const loadingRows = useMemo(
    () =>
      ds.features.map((f, j) => {
        const r = { __key: f.id, feature: f.label ?? f.id };
        for (let c = 0; c < k; c++) r[`PC${c + 1}`] = out.loadings[c][j];
        return r;
      }),
    [ds, out, k],
  );
  const [which, setWhich] = useState('scores');
  const dl = (rows, first, name) => {
    const header = [first, ...pcCols.map((c) => c.key)];
    downloadText(name, toTSV(header, rows.map((r) => [r[first], ...pcCols.map((c) => r[c.key])])));
  };
  return (
    <div className="stack">
      <Tabs
        value={which}
        onChange={setWhich}
        tabs={[
          { value: 'scores', label: 'Scores' },
          { value: 'loadings', label: 'Loadings' },
        ]}
      />
      {which === 'scores' ? (
        <DataTable
          columns={[{ key: 'sample', label: 'Sample' }, { key: 'germplasm', label: 'Germplasm' }, ...pcCols]}
          rows={scoreRows}
          onDownload={() => dl(scoreRows, 'sample', 'pca_scores.tsv')}
        />
      ) : (
        <DataTable columns={[{ key: 'feature', label: 'Feature' }, ...pcCols]} rows={loadingRows} onDownload={() => dl(loadingRows, 'feature', 'pca_loadings.tsv')} />
      )}
    </div>
  );
}
