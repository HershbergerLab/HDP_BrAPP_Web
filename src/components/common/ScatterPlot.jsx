import { useMemo } from 'react';
import Plot from './Plot.jsx';
import { PALETTE, SYMBOLS, sequentialScale, useColorMode, fmt } from './theme.js';

const MAX_SLOTS = 8;

function valueOf(s, key) {
  const v = s[key];
  return v === undefined || v === null || v === '' ? null : v;
}

/**
 * Decide how to colour samples by a metadata field.
 * Numeric fields with many distinct values -> continuous scale; otherwise
 * categorical, largest groups first, groups past 8 folded into "Other".
 */
export function colorGroups(samples, key) {
  if (!key) return { kind: 'none' };
  const vals = samples.map((s) => valueOf(s, key));
  const present = vals.filter((v) => v !== null);
  const unique = new Set(present.map(String));
  const numeric = present.length > 0 && present.every((v) => Number.isFinite(Number(v)));
  if (numeric && unique.size > MAX_SLOTS) {
    return { kind: 'numeric', values: vals.map((v) => (v === null ? null : Number(v))) };
  }
  const counts = new Map();
  vals.forEach((v) => {
    const k = v === null ? null : String(v);
    if (k !== null) counts.set(k, (counts.get(k) || 0) + 1);
  });
  const natural = (a, b) => a[0].localeCompare(b[0], undefined, { numeric: true });
  // Colour follows the entity: with <= 8 groups, slots go in label order (C1, C2, ...),
  // so a group keeps its colour when counts change. Past 8, the largest 7 keep slots.
  const ordered =
    counts.size <= MAX_SLOTS
      ? [...counts.entries()].sort(natural)
      : [...counts.entries()].sort((a, b) => b[1] - a[1] || natural(a, b)).slice(0, MAX_SLOTS - 1).sort(natural).concat(
          [...counts.entries()].sort((a, b) => b[1] - a[1] || natural(a, b)).slice(MAX_SLOTS - 1),
        );
  const slots = ordered.slice(0, ordered.length > MAX_SLOTS ? MAX_SLOTS - 1 : MAX_SLOTS).map(([k]) => k);
  const folded = ordered.length - slots.length;
  const slotOf = new Map(slots.map((k, i) => [k, i]));
  const assign = vals.map((v) => {
    if (v === null) return 'missing';
    const s = slotOf.get(String(v));
    return s === undefined ? 'other' : s;
  });
  return { kind: 'categorical', slots, assign, folded, hasMissing: vals.some((v) => v === null) };
}

/**
 * Sample scatter (2-D or 3-D).
 * @param {object} props
 * @param {Array<ArrayLike<number>>} props.coords  [x, y, z?]
 * @param {string[]} props.axisTitles
 * @param {object[]} props.samples
 * @param {string} props.colorBy
 * @param {boolean} props.showLabels
 * @param {number} props.pointSize
 * @param {Set<number>} [props.highlight] indices drawn with a critical ring
 * @param {string} [props.highlightLabel]
 * @param {object[]} [props.extraTraces]
 */
export default function ScatterPlot({
  coords,
  axisTitles = ['x', 'y', 'z'],
  samples,
  colorBy = '',
  showLabels = false,
  pointSize = 9,
  three = false,
  highlight = null,
  highlightLabel = 'Highlighted',
  extraTraces = [],
  height = 520,
  filename = 'scatter',
  layout = {},
}) {
  const mode = useColorMode();
  const t = PALETTE[mode];
  const is3d = three && coords[2];

  const traces = useMemo(() => {
    const n = samples.length;
    const groups = colorGroups(samples, colorBy);
    const hoverMeta = samples.map((s) => {
      const parts = [];
      if (s.germplasmName) parts.push(`germplasm: ${s.germplasmName}`);
      if (colorBy && colorBy !== 'germplasmName') parts.push(`${colorBy}: ${s[colorBy] ?? '—'}`);
      return parts.join('<br>');
    });
    const base = (idx) => {
      const tr = {
        type: is3d ? 'scatter3d' : 'scattergl',
        mode: showLabels ? 'markers+text' : 'markers',
        x: idx.map((i) => coords[0][i]),
        y: idx.map((i) => coords[1][i]),
        text: idx.map((i) => samples[i].name ?? samples[i].id),
        customdata: idx.map((i) => hoverMeta[i]),
        textposition: 'top center',
        textfont: { size: 10, color: t.text2 },
        hovertemplate:
          `<b>%{text}</b><br>%{customdata}<br>${axisTitles[0]}: %{x:.4g}<br>${axisTitles[1]}: %{y:.4g}` +
          (is3d ? `<br>${axisTitles[2]}: %{z:.4g}` : '') +
          '<extra></extra>',
      };
      if (is3d) tr.z = idx.map((i) => coords[2][i]);
      // Plotly's WebGL scatter does not render text; fall back to SVG when labels are on.
      if (!is3d && showLabels) tr.type = 'scatter';
      return tr;
    };
    const ring = { color: t.surface, width: is3d ? 0 : 1 };
    const size = is3d ? Math.max(3, pointSize * 0.55) : pointSize;

    const out = [];
    if (groups.kind === 'numeric') {
      const idx = [...Array(n).keys()];
      const tr = base(idx);
      tr.marker = {
        size,
        color: groups.values.map((v) => (v === null ? NaN : v)),
        colorscale: sequentialScale(mode),
        showscale: true,
        colorbar: { title: { text: colorBy, side: 'top' }, thickness: 12, outlinewidth: 0, tickfont: { color: t.text2 } },
        line: ring,
      };
      tr.name = colorBy;
      tr.showlegend = false;
      out.push(tr);
    } else if (groups.kind === 'categorical') {
      const buckets = new Map();
      groups.assign.forEach((g, i) => {
        if (!buckets.has(g)) buckets.set(g, []);
        buckets.get(g).push(i);
      });
      groups.slots.forEach((label, s) => {
        const idx = buckets.get(s);
        if (!idx) return;
        const tr = base(idx);
        tr.name = `${label} (${idx.length})`;
        tr.marker = { size, color: t.categorical[s], symbol: is3d ? undefined : SYMBOLS[s], line: ring, opacity: 0.92 };
        out.push(tr);
      });
      if (buckets.has('other')) {
        const idx = buckets.get('other');
        const tr = base(idx);
        tr.name = `Other: ${groups.folded} groups (${idx.length})`;
        tr.marker = { size: size * 0.85, color: t.other, symbol: is3d ? undefined : 'circle-open', line: { color: t.other, width: 1.5 }, opacity: 0.85 };
        out.push(tr);
      }
      if (buckets.has('missing')) {
        const idx = buckets.get('missing');
        const tr = base(idx);
        tr.name = `(missing) (${idx.length})`;
        tr.marker = { size: size * 0.85, color: t.other, symbol: is3d ? undefined : 'x-thin-open', line: { color: t.other, width: 1.5 } };
        out.push(tr);
      }
    } else {
      const idx = [...Array(n).keys()];
      const tr = base(idx);
      tr.name = 'samples';
      tr.showlegend = false;
      tr.marker = { size, color: t.categorical[0], line: ring, opacity: 0.9 };
      out.push(tr);
    }

    if (highlight && highlight.size) {
      const idx = [...highlight];
      const tr = base(idx);
      tr.mode = 'markers';
      if (tr.type === 'scatter' && !is3d) tr.type = 'scattergl';
      tr.name = `${highlightLabel} (${idx.length})`;
      tr.hoverinfo = 'skip';
      tr.hovertemplate = undefined;
      // Open symbols are stroked with marker.color, so the ring colour goes there.
      tr.marker = { size: size + 8, color: t.flag, symbol: 'circle-open', line: { color: t.flag, width: 2 } };
      out.push(tr);
    }
    return [...out, ...extraTraces];
  }, [coords, samples, colorBy, showLabels, pointSize, is3d, highlight, highlightLabel, extraTraces, mode, t, axisTitles]);

  const plotLayout = is3d
    ? {
        ...layout,
        margin: { l: 0, r: 0, t: 10, b: 0 },
        scene: {
          xaxis: { title: { text: axisTitles[0] } },
          yaxis: { title: { text: axisTitles[1] } },
          zaxis: { title: { text: axisTitles[2] } },
        },
        legend: { orientation: 'v', x: 1, xanchor: 'right', y: 1 },
      }
    : {
        ...layout,
        hovermode: 'closest',
        xaxis: { title: axisTitles[0], zeroline: true, ...(layout.xaxis || {}) },
        yaxis: { title: axisTitles[1], zeroline: true, ...(layout.yaxis || {}) },
        legend: { orientation: 'v', x: 1.01, xanchor: 'left', y: 1 },
      };

  return <Plot data={traces} layout={plotLayout} height={height} filename={filename} />;
}

export { fmt };
