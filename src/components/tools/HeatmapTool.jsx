import { useEffect, useMemo, useState } from 'react';
import { useApp, useAnnotatedSamples } from '../../state/AppState.jsx';
import { useTool } from '../common/useTool.js';
import { Alert, Busy, Check, ColorBySelect, NumberField, Segmented, StaleNotice } from '../common/Controls.jsx';
import { modalityInfo } from '../../brapi/modalities.js';
import { downloadText, toTSV } from '../../data/csv.js';
import { LinkageSelect, MetricSelect, ScalingSelect } from './shared.jsx';
import ClusteredHeatmap from './ClusteredHeatmap.jsx';

export default function HeatmapTool() {
  const { state } = useApp();
  const ds = state.qc.result.dataset;
  const info = modalityInfo(ds.modality);
  const samples = useAnnotatedSamples();
  const tool = useTool('heatmap', 'heatmap');
  const p = tool.params || {};
  const [mode, setMode] = useState(p.mode ?? 'correlation');
  const [topN, setTopN] = useState(p.topN ?? 50);
  const [linkage, setLinkage] = useState(p.linkage ?? 'average');
  const [metric, setMetric] = useState(p.metric ?? 'correlation');
  const [scaling, setScaling] = useState(p.scaling ?? 'center');
  const [clusterSamples, setClusterSamples] = useState(p.clusterSamples ?? true);
  const [clusterFeatures, setClusterFeatures] = useState(p.clusterFeatures ?? true);
  const [annotate, setAnnotate] = useState(samples[0]?.germplasmName ? 'germplasmName' : '');
  const [showDendro, setShowDendro] = useState(true);

  const run = () =>
    tool.run(
      mode === 'correlation'
        ? { mode, linkage, scaling, cluster: clusterSamples }
        : { mode, topN: Math.max(2, Math.min(topN || 50, 2000)), linkage, metric, clusterSamples, clusterFeatures, rowScale: 'zscore' },
    );

  useEffect(() => {
    if (!tool.result && !tool.running) run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const out = tool.output;
  const outMode = out?.kind === 'correlation' ? 'correlation' : 'features';

  const view = useMemo(() => {
    if (!out) return null;
    const sampleNames = samples.map((s) => s.name ?? s.id);
    if (out.kind === 'correlation') {
      const labels = out.order.map((i) => sampleNames[i]);
      return {
        z: out.z,
        x: labels,
        y: labels,
        colOrder: out.order,
        colDendro: out.dendro,
        rowDendro: null,
        diverging: true,
        zmin: -1,
        zmax: 1,
        colorbarTitle: 'r',
        xTitle: '',
        yTitle: '',
      };
    }
    return {
      z: out.z,
      x: out.sampleOrder.map((i) => sampleNames[i]),
      y: out.featureIdx.map((j) => ds.features[j].label ?? ds.features[j].id),
      colOrder: out.sampleOrder,
      colDendro: out.sampleDendro,
      rowDendro: out.featureDendro,
      diverging: true,
      symmetric: true,
      colorbarTitle: 'z-score',
    };
  }, [out, samples, ds]);

  const download = () => {
    if (!view) return;
    const rows = view.y.map((name, r) => [name, ...view.z[r]]);
    downloadText(outMode === 'correlation' ? 'sample_correlation.tsv' : 'heatmap_matrix.tsv', toTSV(['', ...view.x], rows));
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Heatmap</h2>
          <p>
            Sample-by-sample correlation or the most variable {info.featureNounPlural} across samples, ordered by hierarchical
            clustering.
          </p>
        </div>
      </div>
      <div className="tool-layout">
        <div className="tool-controls">
          <div className="card stack">
            <Segmented
              value={mode}
              onChange={setMode}
              options={[
                { value: 'correlation', label: 'Sample correlation' },
                { value: 'features', label: `Top ${info.featureNounPlural}` },
              ]}
            />
            {mode === 'features' ? (
              <>
                <NumberField label={`Most variable ${info.featureNounPlural}`} value={topN} min={2} max={2000} step={10} onChange={setTopN} hint="Values are z-scored per feature." />
                <MetricSelect value={metric} onChange={setMetric} disabled={linkage === 'ward'} hint={linkage === 'ward' ? 'Ward uses Euclidean distance.' : undefined} />
                <LinkageSelect value={linkage} onChange={setLinkage} />
                <Check label="Cluster samples (columns)" checked={clusterSamples} onChange={setClusterSamples} />
                <Check label={`Cluster ${info.featureNounPlural} (rows)`} checked={clusterFeatures} onChange={setClusterFeatures} />
              </>
            ) : (
              <>
                <ScalingSelect value={scaling} onChange={setScaling} />
                <LinkageSelect value={linkage} onChange={setLinkage} />
                <Check label="Cluster samples" checked={clusterSamples} onChange={setClusterSamples} />
              </>
            )}
            <button className="btn primary block" onClick={run} disabled={tool.running}>
              {tool.running ? 'Running…' : 'Draw heatmap'}
            </button>
          </div>
          {out && (
            <div className="card stack">
              <ColorBySelect samples={samples} value={annotate} onChange={setAnnotate} label="Annotate samples by" />
              <Check label="Show dendrograms" checked={showDendro} onChange={setShowDendro} />
              <button className="btn" onClick={download}>
                Download matrix
              </button>
            </div>
          )}
        </div>
        <div className="stack">
          <StaleNotice result={tool.result} qcVersion={state.qc.version} onRerun={run} />
          {tool.error && <Alert kind="error">{tool.error}</Alert>}
          {tool.running && !out && (
            <div className="card">
              <Busy label="Clustering and building the heatmap…" />
            </div>
          )}
          {view && (
            <div className="card">
              <ClusteredHeatmap
                {...view}
                samples={samples}
                annotateBy={annotate}
                showDendro={showDendro}
                filename={outMode === 'correlation' ? 'sample-correlation-heatmap' : 'feature-heatmap'}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

