import createPlotlyComponent from 'react-plotly.js/factory';
import Plotly from 'plotly.js-dist-min';
import { PALETTE, useColorMode } from './theme.js';

const PlotlyComponent = createPlotlyComponent(Plotly);

function mergeAxis(base, user) {
  return { ...base, ...(user || {}), title: typeof user?.title === 'string' ? { text: user.title } : user?.title };
}

/**
 * Themed Plotly wrapper: transparent surfaces, recessive grid, text in text
 * tokens, SVG export, no Plotly logo.
 */
export default function Plot({ data, layout = {}, height = 460, filename = 'plot', config = {}, onClick }) {
  const mode = useColorMode();
  const t = PALETTE[mode];
  const axisBase = {
    gridcolor: t.grid,
    zerolinecolor: t.axis,
    linecolor: t.axis,
    tickcolor: t.axis,
    tickfont: { color: t.text2, size: 11 },
    automargin: true,
  };
  const merged = {
    autosize: true,
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    font: { family: "'Source Sans 3', 'Segoe UI', Arial, sans-serif", color: t.text, size: 12.5 },
    margin: { l: 56, r: 16, t: layout.title ? 40 : 16, b: 48 },
    hoverlabel: { bgcolor: t.surface, bordercolor: t.axis, font: { color: t.text } },
    legend: { font: { color: t.text2 }, bgcolor: 'rgba(0,0,0,0)', itemsizing: 'constant' },
    ...layout,
    xaxis: mergeAxis(axisBase, layout.xaxis),
    yaxis: mergeAxis(axisBase, layout.yaxis),
  };
  for (const key of Object.keys(layout)) {
    if (/^[xy]axis\d+$/.test(key)) merged[key] = mergeAxis(axisBase, layout[key]);
  }
  if (layout.scene) {
    const sceneAxis = { ...axisBase, backgroundcolor: 'rgba(0,0,0,0)', showbackground: false };
    merged.scene = {
      ...layout.scene,
      xaxis: { ...sceneAxis, ...layout.scene.xaxis },
      yaxis: { ...sceneAxis, ...layout.scene.yaxis },
      zaxis: { ...sceneAxis, ...layout.scene.zaxis },
    };
  }
  if (typeof merged.title === 'string') merged.title = { text: merged.title, font: { size: 14, color: t.text } };

  return (
    <div className="plot-box" style={{ height }}>
      <PlotlyComponent
        data={data}
        layout={merged}
        useResizeHandler
        style={{ width: '100%', height: '100%' }}
        onClick={onClick}
        config={{
          displaylogo: false,
          responsive: true,
          modeBarButtonsToRemove: ['select2d', 'lasso2d', 'autoScale2d'],
          toImageButtonOptions: { format: 'svg', filename },
          ...config,
        }}
      />
    </div>
  );
}
