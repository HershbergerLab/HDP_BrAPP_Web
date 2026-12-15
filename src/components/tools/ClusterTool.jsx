import { useEffect, useMemo, useState } from 'react';
import { useApp, useAnnotatedSamples } from '../../state/AppState.jsx';
import { useTool } from '../common/useTool.js';
import { Alert, Busy, ColorBySelect, NumberField, Segmented, StaleNotice, Stat, Tabs } from '../common/Controls.jsx';
import ScatterPlot from '../common/ScatterPlot.jsx';
import Plot from '../common/Plot.jsx';
import DataTable from '../common/DataTable.jsx';
import { PALETTE, SYMBOLS, fmt, pct, useColorMode } from '../common/theme.js';
import { downloadText, toTSV } from '../../data/csv.js';
import { LinkageSelect, MetricSelect, ScalingSelect } from './shared.jsx';

const FIELD = 'cluster';

export default function ClusterTool() {
  const { state, dispatch } = useApp();
  const ds = state.qc.result.dataset;
  const samples = useAnnotatedSamples();
  const tool = useTool('cluster', 'cluster');
  const p = tool.params || {};
  const [method, setMethod] = useState(p.method ?? 'kmeans');
  const [space, setSpace] = useState(p.space ?? 'pca');
  const [nPCs, setNPCs] = useState(p.nPCs ?? 10);
  const [scaling, setScaling] = useState(p.scaling ?? 'center');
  const [k, setK] = useState(p.k ?? 3);
  const [linkage, setLinkage] = useState(p.linkage ?? 'ward');
  const [metric, setMetric] = useState(p.metric ?? 'euclidean');
  const [kMax, setKMax] = useState(p.kMax ?? 10);
  const [tab, setTab] = useState('map');

  const maxK = Math.max(2, ds.nRows - 1);

  const run = async () => {
    const params = {
      method,
      space,
      nPCs: Math.max(2, Math.min(nPCs || 10, 50)),
      scaling,
      k: Math.max(1, Math.min(k || 3, maxK)),
      linkage,
      metric,
      kMin: 2,
      kMax: Math.max(2, Math.min(kMax || 10, 20)),
    };
    const out = await tool.run(params);
    if (out) {
      const map = {};
      ds.samples.forEach((s, i) => (map[s.id] = `C${out.labels[i] + 1}`));
      dispatch({ type: 'annotation', field: FIELD, values: map });
    }
  };

  useEffect(() => {
    if (!tool.result && !tool.running) run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const out = tool.output;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Clustering</h2>
          <p>
            Group samples by similarity of their profiles. Labels are saved as the <code>{FIELD}</code> field, so PCA, MDS and
            heatmaps can colour by cluster.
          </p>
        </div>
      </div>
      <div className="tool-layout">
        <div className="tool-controls">
          <div className="card stack">
            <Segmented
              value={method}
              onChange={setMethod}
              options={[
                { value: 'kmeans', label: 'k-means' },
                { value: 'hclust', label: 'Hierarchical' },
              ]}
            />
            <NumberField label="Number of clusters (k)" value={k} min={1} max={maxK} step={1} onChange={setK} />
            {method === 'hclust' && (
              <>
                <LinkageSelect value={linkage} onChange={setLinkage} />
                <MetricSelect value={linkage === 'ward' ? 'euclidean' : metric} onChange={setMetric} disabled={linkage === 'ward'} hint={linkage === 'ward' ? 'Ward uses Euclidean distance.' : undefined} />
              </>
            )}
            <div className="field">
              <span className="field-label">Cluster on</span>
              <Segmented
                value={space}
                onChange={setSpace}
                options={[
                  { value: 'pca', label: 'PCA scores' },
                  { value: 'full', label: 'All features' },
                ]}
              />
              <span className="hint">
                {space === 'pca'
                  ? 'Recommended for HDP data: clustering on the leading PCs removes noise dimensions.'
                  : `Uses all ${ds.nCols.toLocaleString()} features (slower; distances are dominated by noise when features are many).`}
              </span>
            </div>
            {space === 'pca' && <NumberField label="PCs" value={nPCs} min={2} max={50} step={1} onChange={setNPCs} />}
            <ScalingSelect value={scaling} onChange={setScaling} />
            <NumberField label="Diagnostics up to k =" value={kMax} min={3} max={20} step={1} onChange={setKMax} />
            <button className="btn primary block" onClick={run} disabled={tool.running}>
              {tool.running ? 'Clustering…' : 'Run clustering'}
            </button>
          </div>
        </div>
        <div className="stack">
          <StaleNotice result={tool.result} qcVersion={state.qc.version} onRerun={run} />
          {tool.error && <Alert kind="error">{tool.error}</Alert>}
          {tool.running && !out && (
            <div className="card">
              <Busy label="Clustering…" />
            </div>
          )}
          {out && out.labels.length === samples.length && (
            <>
              <div className="card stats">
                <Stat label="Clusters" value={out.k} sub={out.method === 'hclust' ? `hierarchical, ${out.linkage}` : 'k-means (10 starts)'} />
                <Stat label="Mean silhouette" value={fmt(out.meanSilhouette, 3)} sub={silhouetteVerdict(out.meanSilhouette)} />
                {out.totalSS && <Stat label="Between-cluster SS" value={pct(1 - out.withinSS / out.totalSS)} sub="of total (R²)" />}
                <Stat label="Space" value={out.space === 'pca' ? `${out.dims} PCs` : `${out.dims.toLocaleString()} features`} sub={`${out.metric} distance`} />
              </div>
              <div className="card">
                <Tabs
                  value={tab}
                  onChange={setTab}
                  tabs={[
                    { value: 'map', label: 'PCA map' },
                    { value: 'choose', label: 'Choosing k' },
                    ...(out.dendrogram ? [{ value: 'tree', label: 'Dendrogram' }] : []),
                    { value: 'silhouette', label: 'Silhouettes' },
                    { value: 'table', label: 'Assignments' },
                  ]}
                />
                {tab === 'map' && (
                  <ScatterPlot
                    coords={[out.view.pc1, out.view.pc2]}
                    axisTitles={[`PC1 (${pct(out.view.explained[0])})`, `PC2 (${pct(out.view.explained[1] ?? 0)})`]}
                    samples={samples}
                    colorBy={FIELD}
                    filename="clusters-pca"
                  />
                )}
                {tab === 'choose' && <Diagnostics out={out} />}
                {tab === 'tree' && <Dendrogram out={out} samples={samples} />}
                {tab === 'silhouette' && <Silhouettes out={out} samples={samples} />}
                {tab === 'table' && <Assignments out={out} samples={samples} />}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function silhouetteVerdict(s) {
  if (s > 0.7) return 'strong structure';
  if (s > 0.5) return 'reasonable structure';
  if (s > 0.25) return 'weak structure';
  return 'no substantial structure';
}

function Diagnostics({ out }) {
  const t = PALETTE[useColorMode()];
  const d = out.diagnostics;
  if (!d.k.length) return <p className="muted">Not enough samples for diagnostics.</p>;
  const best = d.k[d.silhouette.indexOf(Math.max(...d.silhouette))];
  const marker = (color) => ({ size: 9, color, line: { color: t.surface, width: 1.5 } });
  return (
    <div className="stack">
      <p className="small muted">
        Look for an elbow in the within-cluster sum of squares and a peak in mean silhouette. Highest silhouette here:{' '}
        <strong>k = {best}</strong>.
      </p>
      <div className="grid-2">
        <div>
          <h3>Within-cluster sum of squares</h3>
          <Plot
            data={[{ type: 'scatter', mode: 'lines+markers', x: d.k, y: d.wss, line: { color: t.categorical[0], width: 2 }, marker: marker(t.categorical[0]), hovertemplate: 'k = %{x}<br>WSS %{y:.4g}<extra></extra>' }]}
            layout={{ xaxis: { title: 'k', dtick: 1 }, yaxis: { title: 'WSS', rangemode: 'tozero' }, shapes: [vline(out.k, t)] }}
            height={300}
            filename="cluster-elbow"
          />
        </div>
        <div>
          <h3>Mean silhouette width</h3>
          <Plot
            data={[{ type: 'scatter', mode: 'lines+markers', x: d.k, y: d.silhouette, line: { color: t.categorical[0], width: 2 }, marker: marker(t.categorical[0]), hovertemplate: 'k = %{x}<br>silhouette %{y:.3f}<extra></extra>' }]}
            layout={{ xaxis: { title: 'k', dtick: 1 }, yaxis: { title: 'mean silhouette' }, shapes: [vline(out.k, t)] }}
            height={300}
            filename="cluster-silhouette"
          />
        </div>
      </div>
      <p className="legend-note">Dashed line: current k = {out.k}.</p>
    </div>
  );
}

function vline(x, t) {
  return { type: 'line', xref: 'x', yref: 'paper', x0: x, x1: x, y0: 0, y1: 1, line: { color: t.muted, dash: 'dash', width: 1 } };
}

function clusterColor(c, t) {
  return c < 8 ? t.categorical[c] : t.other;
}

function Dendrogram({ out, samples }) {
  const t = PALETTE[useColorMode()];
  const { x, y, order, heights } = out.dendrogram;
  const n = order.length;
  const k = out.k;
  const cut = k > 1 && k < n ? (heights[n - k - 1] + heights[n - k]) / 2 : null;
  const leafTraces = [];
  for (let c = 0; c < k; c++) {
    const pos = [];
    const names = [];
    order.forEach((leaf, i) => {
      if (out.labels[leaf] === c) {
        pos.push(i);
        names.push(samples[leaf].name);
      }
    });
    leafTraces.push({
      type: 'scattergl',
      mode: 'markers',
      x: pos,
      y: pos.map(() => 0),
      text: names,
      name: `C${c + 1} (${pos.length})`,
      marker: { size: 8, color: clusterColor(c, t), symbol: SYMBOLS[c % 8], line: { color: t.surface, width: 1 } },
      hovertemplate: '<b>%{text}</b><extra>C' + (c + 1) + '</extra>',
    });
  }
  return (
    <Plot
      data={[{ type: 'scattergl', mode: 'lines', x, y, line: { color: t.text2, width: 1 }, hoverinfo: 'skip', showlegend: false }, ...leafTraces]}
      layout={{
        xaxis: {
          tickvals: n <= 80 ? [...Array(n).keys()] : [],
          ticktext: n <= 80 ? order.map((i) => samples[i].name) : [],
          tickangle: -60,
          tickfont: { size: 9 },
          showgrid: false,
          zeroline: false,
        },
        yaxis: { title: 'merge height', rangemode: 'tozero' },
        shapes: cut ? [{ type: 'line', xref: 'paper', yref: 'y', x0: 0, x1: 1, y0: cut, y1: cut, line: { color: t.limit, dash: 'dash', width: 1.5 } }] : [],
        legend: { orientation: 'h', y: 1.08 },
      }}
      height={480}
      filename="dendrogram"
    />
  );
}

function Silhouettes({ out, samples }) {
  const t = PALETTE[useColorMode()];
  const idx = [...out.labels.keys()].sort((a, b) => out.labels[a] - out.labels[b] || out.silhouette[b] - out.silhouette[a]);
  const traces = [];
  for (let c = 0; c < out.k; c++) {
    const members = idx.filter((i) => out.labels[i] === c);
    traces.push({
      type: 'bar',
      x: members.map((i) => idx.indexOf(i)),
      y: members.map((i) => out.silhouette[i]),
      text: members.map((i) => samples[i].name),
      name: `C${c + 1}`,
      marker: { color: clusterColor(c, t) },
      hovertemplate: '<b>%{text}</b><br>silhouette %{y:.3f}<extra></extra>',
    });
  }
  return (
    <div className="stack">
      <Plot
        data={traces}
        layout={{ xaxis: { title: 'samples (grouped by cluster)', showticklabels: false, showgrid: false }, yaxis: { title: 'silhouette width', range: [-1, 1] }, bargap: 0, legend: { orientation: 'h', y: 1.1 } }}
        height={340}
        filename="silhouettes"
      />
      <p className="legend-note">Negative widths mark samples closer to another cluster than to their own.</p>
    </div>
  );
}

function Assignments({ out, samples }) {
  const [field, setField] = useState(samples[0]?.germplasmName ? 'germplasmName' : '');
  const rows = useMemo(
    () => samples.map((s, i) => ({ __key: s.id, sample: s.name ?? s.id, cluster: `C${out.labels[i] + 1}`, silhouette: out.silhouette[i], group: field ? s[field] ?? '' : '' })),
    [samples, out, field],
  );
  const crosstab = useMemo(() => {
    if (!field) return null;
    const groups = new Map();
    rows.forEach((r) => {
      const g = String(r.group || '(missing)');
      if (!groups.has(g)) groups.set(g, new Array(out.k).fill(0));
      groups.get(g)[Number(r.cluster.slice(1)) - 1]++;
    });
    return [...groups.entries()]
      .sort((a, b) => b[1].reduce((x, y) => x + y, 0) - a[1].reduce((x, y) => x + y, 0))
      .map(([g, counts]) => {
        const r = { __key: g, group: g, total: counts.reduce((a, b) => a + b, 0) };
        counts.forEach((c, i) => (r[`C${i + 1}`] = c));
        return r;
      });
  }, [rows, field, out.k]);

  return (
    <div className="stack">
      <div style={{ width: 260 }}>
        <ColorBySelect samples={samples.map(({ cluster, ...s }) => s)} value={field} onChange={setField} label="Compare with" />
      </div>
      {crosstab && (
        <>
          <h3>Cluster composition by {field}</h3>
          <DataTable
            columns={[{ key: 'group', label: field }, { key: 'total', label: 'n', numeric: true, digits: 0 }, ...[...Array(out.k).keys()].map((c) => ({ key: `C${c + 1}`, label: `C${c + 1}`, numeric: true, digits: 0 }))]}
            rows={crosstab}
            pageSize={20}
          />
        </>
      )}
      <h3>Assignments</h3>
      <DataTable
        columns={[{ key: 'sample', label: 'Sample' }, { key: 'cluster', label: 'Cluster' }, { key: 'silhouette', label: 'Silhouette', numeric: true, digits: 3 }, ...(field ? [{ key: 'group', label: field }] : [])]}
        rows={rows}
        pageSize={25}
        onDownload={() => downloadText('cluster_assignments.tsv', toTSV(['sample', 'cluster', 'silhouette', ...(field ? [field] : [])], rows.map((r) => [r.sample, r.cluster, r.silhouette, ...(field ? [r.group] : [])])))}
      />
    </div>
  );
}
