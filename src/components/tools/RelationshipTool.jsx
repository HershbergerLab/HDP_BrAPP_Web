import { useEffect, useMemo, useState } from 'react';
import { useApp, useAnnotatedSamples } from '../../state/AppState.jsx';
import { useTool } from '../common/useTool.js';
import { Alert, Busy, Check, ColorBySelect, NumberField, Select, StaleNotice, Stat } from '../common/Controls.jsx';
import Plot from '../common/Plot.jsx';
import { PALETTE, fmt, useColorMode } from '../common/theme.js';
import { downloadText, squareMatrixToTSV, toTSV } from '../../data/csv.js';
import { sampleMetadataFields } from '../../data/dataset.js';
import ClusteredHeatmap from './ClusteredHeatmap.jsx';

const METHODS = [
  {
    value: 'standardized',
    label: 'Standardized: ZZᵀ / p',
    help: 'Features scaled to mean 0 and variance 1 (Rincent et al. 2018 phenomic relationship). Recommended default for phenomic prediction.',
  },
  {
    value: 'centered',
    label: 'Centered, mean diagonal = 1',
    help: 'Features centered (not scaled); matrix divided by its mean diagonal, analogous to VanRaden scaling of a genomic relationship matrix.',
  },
  {
    value: 'breedbase',
    label: 'Breedbase-compatible: XXᵀ / p',
    help: 'Cleaned values without centering, as computed by Breedbase. Mostly reflects overall intensity; use for comparison with server results.',
  },
  { value: 'correlation', label: 'Pearson correlation', help: 'Correlation between sample profiles (diagonal = 1).' },
  { value: 'cosine', label: 'Cosine similarity', help: 'Cosine of the angle between sample profiles (diagonal = 1).' },
];

export default function RelationshipTool() {
  const { state } = useApp();
  const ds = state.qc.result.dataset;
  const samples = useAnnotatedSamples();
  const tool = useTool('relationship', 'relationship');
  const p = tool.params || {};
  const [method, setMethod] = useState(p.method ?? 'standardized');
  const [aggregateBy, setAggregateBy] = useState(p.aggregateBy ?? (ds.samples.some((s) => s.germplasmName) ? 'germplasmName' : ''));
  const [ridge, setRidge] = useState(p.ridge ?? 0);
  const [cluster, setCluster] = useState(p.cluster ?? true);
  const [annotate, setAnnotate] = useState('');

  const groupFields = useMemo(
    () => sampleMetadataFields(ds.samples).filter((f) => f.key !== 'name' && f.unique > 1 && f.unique < ds.nRows),
    [ds],
  );

  const run = () => tool.run({ method, aggregateBy, ridge: ridge || 0, cluster });
  useEffect(() => {
    if (!tool.result && !tool.running) run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const out = tool.output;
  const methodInfo = METHODS.find((m) => m.value === method);

  const view = useMemo(() => {
    if (!out) return null;
    const n = out.n;
    const z = out.order.map((i) => out.order.map((j) => out.K[i * n + j]));
    const labels = out.order.map((i) => out.names[i]);
    return { z, labels };
  }, [out]);

  const offDiag = useMemo(() => {
    if (!out) return [];
    const n = out.n;
    const vals = [];
    const stride = Math.max(1, Math.floor((n * (n - 1)) / 2 / 100000));
    let c = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (c++ % stride === 0) vals.push(out.K[i * n + j]);
    return vals;
  }, [out]);

  const t = PALETTE[useColorMode()];
  const fileBase = out ? `relationship_${out.method}${out.aggregateBy ? `_by_${out.aggregateBy}` : ''}` : 'relationship';

  const downloadSquare = () => downloadText(`${fileBase}.tsv`, squareMatrixToTSV(out.names, out.K, out.n));
  const downloadLong = () => {
    const rows = [];
    for (let i = 0; i < out.n; i++) for (let j = i; j < out.n; j++) rows.push([out.names[i], out.names[j], out.K[i * out.n + j]]);
    downloadText(`${fileBase}_long.tsv`, toTSV(['id1', 'id2', 'value'], rows));
  };

  const aggregated = !!out?.aggregateBy;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Phenomic relationship matrix</h2>
          <p>
            A sample-by-sample (or genotype-by-genotype) similarity matrix from high-dimensional phenotypes, for use as a
            kernel in phenomic prediction (e.g. GBLUP with <code>rrBLUP</code>, <code>sommer</code>, <code>BGLR</code> or
            ASReml).
          </p>
        </div>
      </div>
      <div className="tool-layout">
        <div className="tool-controls">
          <div className="card stack">
            <Select label="Method" value={method} onChange={setMethod} options={METHODS.map((m) => ({ value: m.value, label: m.label }))} hint={methodInfo?.help} />
            <Select
              label="Average replicates by"
              value={aggregateBy}
              onChange={setAggregateBy}
              options={[{ value: '', label: 'No aggregation (one row per sample)' }, ...groupFields.map((f) => ({ value: f.key, label: `${f.key} (${f.unique} groups)` }))]}
              hint="Averaging by germplasm gives a matrix between genotypes, which is what prediction models need."
            />
            <NumberField label="Add to diagonal (ridge)" value={ridge} min={0} step={0.01} onChange={setRidge} hint="A small value (e.g. 0.01) makes the matrix positive definite and invertible." />
            <Check label="Order by hierarchical clustering" checked={cluster} onChange={setCluster} />
            <button className="btn primary block" onClick={run} disabled={tool.running}>
              {tool.running ? 'Computing…' : 'Compute matrix'}
            </button>
          </div>
          {out && (
            <div className="card stack">
              <button className="btn" onClick={downloadSquare}>
                Download matrix (TSV)
              </button>
              <button className="btn" onClick={downloadLong}>
                Download long format
              </button>
              <p className="small muted">
                In R:{' '}
                <code>K &lt;- as.matrix(read.delim("{fileBase}.tsv", row.names = 1, check.names = FALSE))</code>
              </p>
            </div>
          )}
        </div>
        <div className="stack">
          <StaleNotice result={tool.result} qcVersion={state.qc.version} onRerun={run} />
          {tool.error && <Alert kind="error">{tool.error}</Alert>}
          {tool.running && !out && (
            <div className="card">
              <Busy label="Computing relationship matrix…" />
            </div>
          )}
          {out && (
            <>
              <div className="card stats">
                <Stat label={aggregated ? `Groups (${out.aggregateBy})` : 'Samples'} value={out.n.toLocaleString()} sub={aggregated ? `from ${ds.nRows} samples` : undefined} />
                <Stat label="Mean diagonal" value={fmt(out.stats.meanDiag)} />
                <Stat label="Mean off-diagonal" value={fmt(out.stats.meanOffDiag)} sub={`range ${fmt(out.stats.minOffDiag)} – ${fmt(out.stats.maxOffDiag)}`} />
                <Stat
                  label="Smallest eigenvalue"
                  value={fmt(out.stats.minEigen)}
                  sub={
                    out.stats.positiveDefinite === null
                      ? 'not checked'
                      : out.stats.positiveDefinite
                        ? 'positive definite'
                        : ['standardized', 'centered'].includes(out.method) && !out.ridge
                          ? 'singular, as expected after centering (rank n − 1); add a ridge to invert'
                          : 'not positive definite: add a ridge to invert'
                  }
                />
              </div>
              {aggregated && out.missingKey > 0 && (
                <Alert kind="warn">
                  {out.missingKey} sample(s) had no {out.aggregateBy} and were kept as their own group.
                </Alert>
              )}
              {out.method === 'breedbase' && (
                <Alert kind="info">
                  Without centering, every entry is dominated by the overall signal level, so off-diagonal values are close to the
                  diagonal. Use this mode to reproduce Breedbase output; for prediction, the standardized method is usually better.
                </Alert>
              )}
              <div className="card">
                {!aggregated && (
                  <div className="row" style={{ marginBottom: 8 }}>
                    <div style={{ width: 240 }}>
                      <ColorBySelect samples={samples} value={annotate} onChange={setAnnotate} label="Annotate by" />
                    </div>
                  </div>
                )}
                <ClusteredHeatmap
                  z={view.z}
                  x={view.labels}
                  y={view.labels}
                  colOrder={aggregated ? null : out.order}
                  colDendro={out.dendro}
                  samples={aggregated ? null : samples}
                  annotateBy={aggregated ? '' : annotate}
                  diverging
                  colorbarTitle="K"
                  filename={fileBase}
                />
              </div>
              <div className="card">
                <h3>Off-diagonal distribution</h3>
                <Plot
                  data={[
                    {
                      type: 'histogram',
                      x: offDiag,
                      nbinsx: 60,
                      marker: { color: t.categorical[0], line: { color: t.surface, width: 1 } },
                      hovertemplate: '%{x}: %{y} pairs<extra></extra>',
                    },
                  ]}
                  layout={{ xaxis: { title: 'relationship' }, yaxis: { title: 'pairs' }, bargap: 0.02 }}
                  height={260}
                  filename={`${fileBase}-histogram`}
                />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
