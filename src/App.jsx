import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useApp } from './state/AppState.jsx';
import { consumeOAuthCallback, rememberServer } from './brapi/auth.js';
import ConnectPanel from './components/ConnectPanel.jsx';
import { Busy } from './components/common/Controls.jsx';
import { isTestServer } from './brapi/testServer.js';

const DataPanel = lazy(() => import('./components/DataPanel.jsx'));
const QCPanel = lazy(() => import('./components/QCPanel.jsx'));
const PCATool = lazy(() => import('./components/tools/PCATool.jsx'));
const MDSTool = lazy(() => import('./components/tools/MDSTool.jsx'));
const HeatmapTool = lazy(() => import('./components/tools/HeatmapTool.jsx'));
const RelationshipTool = lazy(() => import('./components/tools/RelationshipTool.jsx'));
const ClusterTool = lazy(() => import('./components/tools/ClusterTool.jsx'));

const STEPS = [
  { key: 'connect', label: 'Connect', step: 1 },
  { key: 'data', label: 'Load data', step: 2 },
  { key: 'qc', label: 'QC & filtering', step: 3 },
];
const TOOLS = [
  { key: 'pca', label: 'PCA' },
  { key: 'mds', label: 'MDS' },
  { key: 'heatmap', label: 'Heatmap' },
  { key: 'relationship', label: 'Relationship matrix' },
  { key: 'cluster', label: 'Clustering' },
];

export default function App() {
  const { state, dispatch, setSession } = useApp();
  const [oauthError, setOauthError] = useState(null);
  const consumed = useRef(false);

  useEffect(() => {
    if (consumed.current) return;
    consumed.current = true;
    const cb = consumeOAuthCallback();
    if (!cb) return;
    if (cb.error) {
      setOauthError(cb.error);
      dispatch({ type: 'view', view: 'connect' });
    } else {
      setSession({ serverRoot: cb.serverRoot, token: cb.token, method: 'oauth' });
      rememberServer(cb.serverRoot);
      dispatch({ type: 'view', view: 'data' });
    }
  }, [dispatch, setSession]);

  const { view, session, raw, qc } = state;
  const hasClean = !!qc.result;
  const go = (v) => dispatch({ type: 'view', view: v });

  const enabled = {
    connect: true,
    data: true,
    qc: !!raw,
  };
  const done = {
    connect: !!session,
    data: !!raw,
    qc: hasClean,
  };

  let content;
  switch (view) {
    case 'data':
      content = <DataPanel />;
      break;
    case 'qc':
      content = raw ? <QCPanel /> : <DataPanel />;
      break;
    case 'pca':
      content = hasClean ? <PCATool /> : <NeedsQC go={go} />;
      break;
    case 'mds':
      content = hasClean ? <MDSTool /> : <NeedsQC go={go} />;
      break;
    case 'heatmap':
      content = hasClean ? <HeatmapTool /> : <NeedsQC go={go} />;
      break;
    case 'relationship':
      content = hasClean ? <RelationshipTool /> : <NeedsQC go={go} />;
      break;
    case 'cluster':
      content = hasClean ? <ClusterTool /> : <NeedsQC go={go} />;
      break;
    case 'connect':
    default:
      content = <ConnectPanel oauthError={oauthError} clearOauthError={() => setOauthError(null)} />;
  }

  let host = '';
  try {
    host = session ? (isTestServer(session.serverRoot) ? 'Test data' : new URL(session.serverRoot).host) : '';
  } catch {
    host = session?.serverRoot || '';
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <img className="brand-mark" src="./favicon.svg" alt="" />
          <span className="brand-name">HDP BrAPP</span>
          <span className="brand-sub">High-dimensional phenotype analysis</span>
        </div>
        <div className="topbar-spacer" />
        {raw && (
          <div className="topbar-item dataset-pill" title={raw.name}>
            <span className="topbar-label">Dataset</span>
            <span className="host">
              {raw.name} ({qc.result ? `${qc.result.dataset.nRows} × ${qc.result.dataset.nCols}` : `${raw.nRows} × ${raw.nCols}`})
            </span>
          </div>
        )}
        <div className="topbar-item">
          <span className="topbar-label">Server</span>
          <span className={`status-dot ${session ? 'on' : ''}`} aria-hidden />
          <span className="host">{session ? `${host}${session.userDisplayName ? ` (${session.userDisplayName})` : ''}` : 'Not connected'}</span>
          {session ? (
            <button className="btn small topbar-btn" onClick={() => setSession(null)}>
              Disconnect
            </button>
          ) : (
            <button className="btn small topbar-btn" onClick={() => go('connect')}>
              Connect
            </button>
          )}
        </div>
      </header>
      <div className="body">
        <nav className="sidebar" aria-label="Workflow">
          <div className="nav-group">
            <h4>Workflow</h4>
            {STEPS.map((s) => (
              <button
                key={s.key}
                className={`nav-item ${view === s.key ? 'active' : ''} ${done[s.key] ? 'done' : ''}`}
                disabled={!enabled[s.key]}
                onClick={() => go(s.key)}
                aria-current={view === s.key ? 'page' : undefined}
              >
                <span className="nav-step">{s.step}</span>
                {s.label}
              </button>
            ))}
          </div>
          <div className="nav-group">
            <h4>Analyses</h4>
            {TOOLS.map((t) => {
              const res = state.results[t.key];
              const stale = res && res.qcVersion !== qc.version;
              return (
                <button
                  key={t.key}
                  className={`nav-item ${view === t.key ? 'active' : ''}`}
                  disabled={!hasClean}
                  onClick={() => go(t.key)}
                  aria-current={view === t.key ? 'page' : undefined}
                  title={!hasClean ? 'Load data and run QC first' : undefined}
                >
                  {t.label}
                  {stale && <span className="stale" title="QC changed since this was run" />}
                </button>
              );
            })}
          </div>
        </nav>
        <main className="main">
          <Suspense fallback={<Busy label="Loading…" />}>{content}</Suspense>
        </main>
      </div>
    </div>
  );
}

function NeedsQC({ go }) {
  return (
    <div className="page">
      <div className="card empty">
        <h3>No cleaned dataset yet</h3>
        <p>Load a dataset and run QC before using the analysis tools.</p>
        <button className="btn primary" onClick={() => go('data')}>
          Load data
        </button>
      </div>
    </div>
  );
}
