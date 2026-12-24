import { useState } from 'react';
import { useApp } from '../state/AppState.jsx';
import { BrapiClient, normalizeServerRoot } from '../brapi/client.js';
import { appRedirectUri, passwordLogin, recentServers, rememberServer, startOAuth } from '../brapi/auth.js';
import { TEST_SERVER_ROOT, isTestServer } from '../brapi/testServer.js';
import { Alert, Busy, Segmented } from './common/Controls.jsx';

const KNOWN_SERVERS = [
  'https://cassavabase.org',
  'https://sweetpotatobase.org',
  'https://musabase.org',
  'https://yambase.org',
  'https://solgenomics.net',
  'https://breedbase.org',
];

const METHODS = [
  { value: 'oauth', label: 'Log in (OAuth)' },
  { value: 'token', label: 'Access token' },
  { value: 'anonymous', label: 'Public access' },
];

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export default function ConnectPanel({ oauthError, clearOauthError }) {
  const { state, setSession, dispatch } = useApp();
  const session = state.session;
  const [server, setServer] = useState((session && !isTestServer(session.serverRoot) && session.serverRoot) || recentServers()[0] || '');
  const [method, setMethod] = useState('oauth');
  const [token, setToken] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [info, setInfo] = useState(null);
  const [testError, setTestError] = useState(null);

  const root = normalizeServerRoot(server);
  const suggestions = [...new Set([...recentServers(), ...KNOWN_SERVERS])];

  async function finishConnect(newSession) {
    const client = new BrapiClient(newSession.serverRoot, newSession.token);
    const si = await client.serverInfo();
    setSession({ ...newSession, serverName: si?.serverName || null });
    rememberServer(newSession.serverRoot);
    setInfo(si ? null : 'Connected, but the server did not answer /brapi/v2/serverinfo. Data requests may still work.');
    dispatch({ type: 'view', view: 'data' });
  }

  // Connect to the built-in test BrAPI server (src/brapi/testServer.js).
  async function connectTestData() {
    setTestError(null);
    setInfo(null);
    clearOauthError?.();
    setBusy(true);
    try {
      // request() (unlike serverInfo()) throws if the test data cannot be loaded
      const si = (await new BrapiClient(TEST_SERVER_ROOT).request('/brapi/v2/serverinfo')).result;
      setSession({ serverRoot: TEST_SERVER_ROOT, token: null, method: 'test', serverName: si?.serverName || null });
      dispatch({ type: 'view', view: 'data' });
    } catch (err) {
      setTestError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function onConnect(e) {
    e?.preventDefault();
    setError(null);
    clearOauthError?.();
    if (!root) {
      setError('Enter a BrAPI server URL.');
      return;
    }
    if (method === 'oauth') {
      startOAuth(root);
      return;
    }
    setBusy(true);
    try {
      if (method === 'token') {
        if (!token.trim()) throw new Error('Paste an access token.');
        await finishConnect({ serverRoot: root, token: token.trim().replace(/^Bearer\s+/i, ''), method: 'token' });
      } else if (method === 'password') {
        const { token: t, userDisplayName } = await passwordLogin(root, username, password);
        setPassword('');
        await finishConnect({ serverRoot: root, token: t, method: 'password', userDisplayName });
      } else {
        await finishConnect({ serverRoot: root, token: null, method: 'anonymous' });
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h2>Connect to a BrAPI server</h2>
          <p>
            Pull transcriptomics and NIRS data from a Breedbase or other BrAPI v2 server that implements the
            high-dimensional phenotype endpoints. You can also skip this step and upload a file on the next page.
          </p>
        </div>
      </div>

      {oauthError && <Alert kind="error" title="Login failed.">{oauthError}</Alert>}

      <div className="card stack">
        <h3>Try it with test data</h3>
        <p className="small">
          433 sweet corn kernel samples × 100 genes (TagSeq, rlog), served by a BrAPI test server built into the app. Data
          loads through the same BrAPI calls as a real server, with no account or file needed.
        </p>
        <div>
          <button className="btn primary" type="button" disabled={busy} onClick={connectTestData}>
            Use test data
          </button>
        </div>
        {testError && <Alert kind="error">{testError}</Alert>}
      </div>

      {session && (
        <div className="card">
          <div className="card-head">
            <div>
              <h3>Connected</h3>
              <p>
                {session.serverName ? `${session.serverName} · ` : ''}
                {isTestServer(session.serverRoot) ? 'Built into the app' : <code>{session.serverRoot}</code>}
              </p>
            </div>
            <div className="row">
              <button className="btn" onClick={() => setSession(null)}>
                Disconnect
              </button>
              <button className="btn primary" onClick={() => dispatch({ type: 'view', view: 'data' })}>
                Load data
              </button>
            </div>
          </div>
          <dl className="kv">
            <dt>Method</dt>
            <dd>{session.method === 'test' ? 'Built-in test data' : METHODS.find((m) => m.value === session.method)?.label || session.method}</dd>
            {session.userDisplayName && (
              <>
                <dt>User</dt>
                <dd>{session.userDisplayName}</dd>
              </>
            )}
            <dt>Token</dt>
            <dd>{session.token ? `${session.token.slice(0, 6)}…${session.token.slice(-4)}` : 'none (public access)'}</dd>
          </dl>
          {info && (
            <div style={{ marginTop: 12 }}>
              <Alert kind="warn">{info}</Alert>
            </div>
          )}
        </div>
      )}

      <form className="card stack" onSubmit={onConnect}>
        <h3>{session ? 'Connect to a different server' : 'Server'}</h3>
        <div className="field">
          <label htmlFor="server-url">BrAPI server URL</label>
          <input
            id="server-url"
            type="url"
            inputMode="url"
            list="server-suggestions"
            placeholder="https://cassavabase.org"
            value={server}
            onChange={(e) => setServer(e.target.value)}
            autoComplete="url"
          />
          <datalist id="server-suggestions">
            {suggestions.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
          <span className="hint">The base URL, with or without <code>/brapi/v2</code>.</span>
        </div>

        <div className="field">
          <span className="field-label">Authentication</span>
          <Segmented value={method} onChange={setMethod} options={METHODS} />
        </div>

        {method === 'oauth' && (
          <div className="stack">
            <p className="small">
              You will be sent to <strong>{root ? hostOf(root) : 'the server'}</strong> to log in and approve access,
              then returned here with a session token.
            </p>
            <Alert kind="info">
              Breedbase only redirects back to registered apps. If the server rejects the request ("No authorized client
              found"), ask its administrator to add this app's address to <code>authorized_clients_JSON</code> in{' '}
              <code>sgn_local.conf</code>:
              <div style={{ marginTop: 6 }}>
                <code>{appRedirectUri()}</code>
              </div>
              Meanwhile, use an access token or username and password instead.
            </Alert>
          </div>
        )}

        {method === 'token' && (
          <div className="field">
            <label htmlFor="token">Access token</label>
            <input id="token" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Bearer token" />
            <span className="hint">
              Any BrAPI bearer token for this server. On Breedbase, the value of the <code>sgn_session_id</code> cookie works
              as a token.
            </span>
          </div>
        )}

        {method === 'password' && (
          <div className="inline-fields">
            <div className="field">
              <label htmlFor="username">Username</label>
              <input id="username" type="text" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <span className="hint" style={{ gridColumn: '1 / -1' }}>
              Uses the BrAPI <code>/token</code> password grant. Your password goes only to this server and is not stored.
            </span>
          </div>
        )}

        {method === 'anonymous' && (
          <p className="small muted">
            Only works for servers that allow unauthenticated BrAPI reads. Some Breedbase instances expose NIRS protocols
            publicly but require login for transcriptomics.
          </p>
        )}

        {error && <Alert kind="error">{error}</Alert>}

        <div className="row">
          <button type="submit" className="btn primary" disabled={busy || !root}>
            {method === 'oauth' ? 'Continue to login' : 'Connect'}
          </button>
          {busy && <Busy label="Connecting…" />}
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={() => dispatch({ type: 'view', view: 'data' })}>
            Upload a file instead
          </button>
        </div>
      </form>
    </div>
  );
}
