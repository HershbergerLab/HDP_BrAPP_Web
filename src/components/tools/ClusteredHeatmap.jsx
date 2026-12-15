import { useMemo } from 'react';
import Plot from '../common/Plot.jsx';
import { colorGroups } from '../common/ScatterPlot.jsx';
import { PALETTE, divergingScale, sequentialScale, useColorMode } from '../common/theme.js';

/**
 * Heatmap with optional column/row dendrograms and a categorical sample
 * annotation strip. Cells sit at integer positions so dendrogram leaves line up.
 *
 * props: z (rows x cols), x (col labels), y (row labels), colOrder (indices into
 * samples for each column, for annotation), colDendro/rowDendro ({x, y} segments),
 * diverging, symmetric, zmin, zmax, colorbarTitle
 */
export default function ClusteredHeatmap({
  z,
  x,
  y,
  colOrder,
  colDendro,
  rowDendro,
  samples,
  annotateBy,
  showDendro = true,
  diverging = true,
  symmetric = false,
  zmin,
  zmax,
  colorbarTitle = '',
  filename = 'heatmap',
  height,
}) {
  const mode = useColorMode();
  const t = PALETTE[mode];

  const { data, layout } = useMemo(() => {
    const nCols = x.length;
    const nRows = y.length;
    let lo = zmin;
    let hi = zmax;
    if (lo === undefined || hi === undefined) {
      let mn = Infinity;
      let mx = -Infinity;
      for (const row of z) for (const v of row) {
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
      if (symmetric || (diverging && mn < 0 && mx > 0)) {
        const m = Math.min(Math.max(Math.abs(mn), Math.abs(mx)), symmetric ? 3 : Infinity);
        lo = -m;
        hi = m;
      } else {
        lo = mn;
        hi = mx;
      }
    }
    const useDiverging = diverging && lo < 0 && hi > 0;

    const hasCol = showDendro && colDendro;
    const hasRow = showDendro && rowDendro;
    const annot = annotateBy && samples && colOrder ? colorGroups(colOrder.map((i) => samples[i]), annotateBy) : null;
    const hasAnnot = annot && annot.kind === 'categorical';

    const top = hasCol ? 0.8 : hasAnnot ? 0.95 : 1;
    const annotDomain = hasCol ? [0.805, 0.835] : [0.955, 0.99];
    // Row labels sit on the left; the row dendrogram on the right; the colour bar in the right margin.
    const right = hasRow ? 0.88 : 1;

    const cellsSmall = nCols * nRows <= 250000;
    const traces = [
      {
        type: 'heatmap',
        z,
        x: [...Array(nCols).keys()],
        y: [...Array(nRows).keys()],
        colorscale: useDiverging ? divergingScale(mode) : sequentialScale(mode),
        zmin: lo,
        zmax: hi,
        xgap: nCols <= 60 ? 1 : 0,
        ygap: nRows <= 60 ? 1 : 0,
        colorbar: { title: { text: colorbarTitle, side: 'top' }, thickness: 12, outlinewidth: 0, len: 0.6, y: top / 2, x: 1.01, xanchor: 'left', tickfont: { color: t.text2 } },
        ...(cellsSmall
          ? {
              text: y.map((ry) => x.map((cx) => `${ry} · ${cx}`)),
              hovertemplate: '%{text}<br>value %{z:.3f}<extra></extra>',
            }
          : { hovertemplate: 'row %{y}, col %{x}<br>value %{z:.3f}<extra></extra>' }),
        xaxis: 'x',
        yaxis: 'y',
      },
    ];

    if (hasCol) {
      traces.push({
        type: 'scatter',
        mode: 'lines',
        x: colDendro.x,
        y: colDendro.y,
        line: { color: t.text2, width: 1 },
        hoverinfo: 'skip',
        showlegend: false,
        xaxis: 'x',
        yaxis: 'y2',
      });
    }
    if (hasRow) {
      traces.push({
        type: 'scatter',
        mode: 'lines',
        x: rowDendro.y,
        y: rowDendro.x,
        line: { color: t.text2, width: 1 },
        hoverinfo: 'skip',
        showlegend: false,
        xaxis: 'x2',
        yaxis: 'y',
      });
    }
    if (hasAnnot) {
      const nSlots = annot.slots.length;
      const codeOf = (a) => (a === 'other' || a === 'missing' ? nSlots : a);
      const colors = [...t.categorical.slice(0, nSlots), t.other];
      const k = colors.length;
      // stepped colourscale: code c occupies [c/k, (c+1)/k]
      const scale = [];
      colors.forEach((c, i) => {
        scale.push([i / k, c], [(i + 1) / k, c]);
      });
      traces.push({
        type: 'heatmap',
        z: [annot.assign.map(codeOf)],
        x: [...Array(nCols).keys()],
        y: [0],
        // code c sits at the centre of its band [c/k, (c+1)/k]
        zmin: -0.5,
        zmax: k - 0.5,
        colorscale: scale,
        showscale: false,
        xgap: nCols <= 60 ? 1 : 0,
        text: [colOrder.map((i) => `${samples[i].name}: ${samples[i][annotateBy] ?? '—'}`)],
        hovertemplate: '%{text}<extra></extra>',
        xaxis: 'x',
        yaxis: 'y3',
      });
      // legend entries
      annot.slots.forEach((label, s) => {
        traces.push({
          type: 'scatter',
          mode: 'markers',
          x: [null],
          y: [null],
          name: label,
          marker: { symbol: 'square', size: 12, color: t.categorical[s] },
          xaxis: 'x',
          yaxis: 'y',
          hoverinfo: 'skip',
        });
      });
      if (annot.folded || annot.hasMissing) {
        traces.push({
          type: 'scatter',
          mode: 'markers',
          x: [null],
          y: [null],
          name: annot.folded ? `Other (${annot.folded} groups)` : '(missing)',
          marker: { symbol: 'square', size: 12, color: t.other },
          xaxis: 'x',
          yaxis: 'y',
          hoverinfo: 'skip',
        });
      }
    }

    const showX = nCols <= 80;
    const showY = nRows <= 80;
    const lay = {
      margin: { l: showY ? 10 : 20, r: 70, t: 10, b: showX ? 10 : 30 },
      xaxis: {
        domain: [0, right],
        range: [-0.5, nCols - 0.5],
        tickvals: showX ? [...Array(nCols).keys()] : [],
        ticktext: showX ? x : [],
        tickangle: -60,
        tickfont: { size: nCols > 40 ? 8 : 10 },
        showgrid: false,
        zeroline: false,
        title: showX ? undefined : { text: `${nCols} columns (hover for names)` },
      },
      yaxis: {
        domain: [0, top],
        range: [nRows - 0.5, -0.5],
        tickvals: showY ? [...Array(nRows).keys()] : [],
        ticktext: showY ? y : [],
        tickfont: { size: nRows > 40 ? 8 : 10 },
        showgrid: false,
        zeroline: false,
        title: showY ? undefined : { text: `${nRows} rows` },
      },
      showlegend: !!hasAnnot,
      legend: { orientation: 'h', y: -0.02, yanchor: 'top', x: 0, title: { text: annotateBy || '' } },
    };
    if (hasCol) {
      lay.yaxis2 = { domain: [hasAnnot ? 0.84 : 0.81, 1], showticklabels: false, showgrid: false, zeroline: false, rangemode: 'tozero' };
    }
    if (hasRow) {
      lay.xaxis2 = { domain: [right + 0.005, 1], showticklabels: false, showgrid: false, zeroline: false, rangemode: 'tozero' };
    }
    if (hasAnnot) {
      lay.yaxis3 = { domain: annotDomain, showticklabels: false, showgrid: false, zeroline: false, fixedrange: true };
    }
    return { data: traces, layout: lay };
  }, [z, x, y, colOrder, colDendro, rowDendro, samples, annotateBy, showDendro, diverging, symmetric, zmin, zmax, colorbarTitle, mode, t]);

  const h = height ?? Math.min(1100, Math.max(460, y.length * (y.length <= 80 ? 14 : 2) + 260));
  return <Plot data={data} layout={layout} height={h} filename={filename} />;
}
