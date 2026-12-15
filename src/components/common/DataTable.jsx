import { useMemo, useState } from 'react';
import { fmt } from './theme.js';

/**
 * Paged, filterable table.
 * columns: [{ key, label, numeric?, render?(row) }]
 */
export default function DataTable({ columns, rows, pageSize = 50, rowClass, filterable = true, maxHeight, onDownload, downloadLabel = 'Download TSV' }) {
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState(null); // { key, dir }

  const filtered = useMemo(() => {
    let r = rows;
    if (query) {
      const q = query.toLowerCase();
      r = r.filter((row) => columns.some((c) => String(row[c.key] ?? '').toLowerCase().includes(q)));
    }
    if (sort) {
      const dir = sort.dir === 'asc' ? 1 : -1;
      r = [...r].sort((a, b) => {
        const va = a[sort.key];
        const vb = b[sort.key];
        if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
        return String(va ?? '').localeCompare(String(vb ?? ''), undefined, { numeric: true }) * dir;
      });
    }
    return r;
  }, [rows, query, sort, columns]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pages - 1);
  const slice = filtered.slice(current * pageSize, (current + 1) * pageSize);

  const toggleSort = (key) => {
    setSort((s) => (!s || s.key !== key ? { key, dir: 'desc' } : s.dir === 'desc' ? { key, dir: 'asc' } : null));
  };

  return (
    <div>
      {filterable && rows.length > 10 && (
        <div className="row" style={{ marginBottom: 8 }}>
          <input
            type="text"
            placeholder="Filter rows…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
            style={{ maxWidth: 260 }}
            aria-label="Filter rows"
          />
        </div>
      )}
      <div className="table-wrap" style={maxHeight ? { maxHeight } : undefined}>
        <table className="data">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key} onClick={() => toggleSort(c.key)} style={{ cursor: 'pointer', textAlign: c.numeric ? 'right' : 'left' }} aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                  {c.label}
                  {sort?.key === c.key ? (sort.dir === 'asc' ? ' ↑' : ' ↓') : ''}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {slice.map((row, i) => (
              <tr key={row.__key ?? i} className={rowClass ? rowClass(row) : undefined}>
                {columns.map((c) => (
                  <td key={c.key} className={c.numeric ? 'num' : undefined}>
                    {c.render ? c.render(row) : c.numeric ? fmt(row[c.key], c.digits ?? 4) : String(row[c.key] ?? '')}
                  </td>
                ))}
              </tr>
            ))}
            {!slice.length && (
              <tr>
                <td colSpan={columns.length} className="muted">
                  No rows
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="table-foot">
        <span>
          {filtered.length.toLocaleString()} row{filtered.length === 1 ? '' : 's'}
          {filtered.length !== rows.length ? ` (of ${rows.length.toLocaleString()})` : ''}
        </span>
        {pages > 1 && (
          <>
            <button className="btn small" disabled={current === 0} onClick={() => setPage(current - 1)}>
              Prev
            </button>
            <span>
              Page {current + 1} / {pages}
            </span>
            <button className="btn small" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
              Next
            </button>
          </>
        )}
        <span className="spacer" />
        {onDownload && (
          <button className="btn small" onClick={onDownload}>
            {downloadLabel}
          </button>
        )}
      </div>
    </div>
  );
}
