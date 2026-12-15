import { useEffect, useMemo, useState } from 'react';
import { useApp, useAnnotatedSamples } from '../../state/AppState.jsx';
import { useTool } from '../common/useTool.js';
import { Alert, Busy, NumberField, StaleNotice, Stat } from '../common/Controls.jsx';
import DataTable from '../common/DataTable.jsx';
import { pct } from '../common/theme.js';
import { downloadText, toTSV } from '../../data/csv.js';
import { ScoresView } from './PCATool.jsx';
import { MetricSelect, ScalingSelect } from './shared.jsx';

export default function MDSTool() {
  const { state } = useApp();
  const ds = state.qc.result.dataset;
  const samples = useAnnotatedSamples();
  const tool = useTool('mds', 'mds');
  const [metric, setMetric] = useState(tool.params?.metric ?? 'correlation');
  const [scaling, setScaling] = useState(tool.params?.scaling ?? 'center');
  const [dims, setDims] = useState(tool.params?.dims ?? 3);

  const run = () => tool.run({ metric, scaling, dims: Math.max(2, Math.min(dims || 3, 10)) });
  useEffect(() => {
    if (!tool.result && !tool.running) run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const out = tool.output;
  const rows = useMemo(() => {
    if (!out) return [];
    return samples.map((s, i) => {
      const r = { __key: s.id, sample: s.name ?? s.id };
      out.coords.forEach((c, d) => (r[`Dim${d + 1}`] = c[i]));
      return r;
    });
  }, [out, samples]);

  const metricLabel = { euclidean: 'Euclidean', correlation: 'correlation (1 − r)', cosine: 'cosine', manhattan: 'Manhattan' };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Multidimensional scaling</h2>
          <p>
            Classical (metric) MDS / principal coordinates: places samples so that map distances approximate a chosen
            distance between their profiles. With Euclidean distance it equals PCA; correlation distance groups samples by
            profile shape regardless of overall level.
          </p>
        </div>
      </div>
      <div className="tool-layout">
        <div className="tool-controls">
          <div className="card stack">
            <MetricSelect value={metric} onChange={setMetric} />
            <ScalingSelect value={scaling} onChange={setScaling} />
            <NumberField label="Dimensions" value={dims} min={2} max={10} step={1} onChange={setDims} />
            <button className="btn primary block" onClick={run} disabled={tool.running}>
              {tool.running ? 'Running…' : 'Run MDS'}
            </button>
          </div>
        </div>
        <div className="stack">
          <StaleNotice result={tool.result} qcVersion={state.qc.version} onRerun={run} />
          {tool.error && <Alert kind="error">{tool.error}</Alert>}
          {tool.running && !out && (
            <div className="card">
              <Busy label="Computing distances and MDS…" />
            </div>
          )}
          {out && (
            <>
              <div className="card stats">
                <Stat label="Distance" value={metricLabel[out.metric] || out.metric} sub={`${out.scaling} scaling`} />
                <Stat label="Fit, 2 dims" value={pct(out.gof[1] ?? out.gof[0])} sub="share of |eigenvalues|" />
                <Stat label={`Fit, ${out.dims} dims`} value={pct(out.gof[out.dims - 1])} />
              </div>
              {out.negativeEigen && (
                <Alert kind="info">
                  This distance is not exactly Euclidean, so some eigenvalues are negative; the fit statistic accounts for that.
                </Alert>
              )}
              <div className="card">
                <ScoresView out={out} samples={samples} prefix="Dim" coordsKey="coords" explained={out.proportion} />
              </div>
              <div className="card">
                <div className="card-head">
                  <h3>Coordinates</h3>
                </div>
                <DataTable
                  columns={[{ key: 'sample', label: 'Sample' }, ...out.coords.map((_, d) => ({ key: `Dim${d + 1}`, label: `Dim${d + 1}`, numeric: true }))]}
                  rows={rows}
                  pageSize={25}
                  onDownload={() =>
                    downloadText(
                      'mds_coordinates.tsv',
                      toTSV(['sample', ...out.coords.map((_, d) => `Dim${d + 1}`)], rows.map((r) => [r.sample, ...out.coords.map((_, d) => r[`Dim${d + 1}`])])),
                    )
                  }
                />
              </div>
            </>
          )}
        </div>
      </div>
      <p className="small muted">{ds.nRows} samples.</p>
    </div>
  );
}
