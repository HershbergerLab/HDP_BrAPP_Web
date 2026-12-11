/**
 * Authentication helpers.
 *
 * 1. OAuth (BrAPP authorize flow). Breedbase implements
 *      GET {server}/brapi/authorize?redirect_uri=<app url>
 *    The user logs in on the server and clicks "Authorize", and the browser is
 *    sent back to `<app url>?status=200&access_token=<token>` (or `?status=401`
 *    when denied). The server only accepts redirect URIs that match a prefix
 *    in its `authorized_clients_JSON` config, so the deployed app URL must be
 *    registered with each Breedbase instance.
 *    The flow is advertised in {server}/.well-known/openid-configuration as an
 *    "implicit" grant, so an `access_token` in the URL fragment is accepted too.
 *
 * 2. Pasted token: any bearer token (e.g. the sgn_session_id cookie value or a
 *    token issued by another BrAPI app).
 *
 * The session is kept in sessionStorage only, so it is cleared when the tab is
 * closed.
 */
import { normalizeServerRoot } from './client.js';

const SESSION_KEY = 'hdp.brapi.session';
const PENDING_KEY = 'hdp.brapi.pendingOAuth';
const RECENT_KEY = 'hdp.brapi.recentServers';

function safeStorage(kind) {
  try {
    const s = kind === 'local' ? window.localStorage : window.sessionStorage;
    const probe = '__hdp_probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

export function appRedirectUri() {
  // Strip query/hash; Breedbase appends ?status=...&access_token=...
  return window.location.origin + window.location.pathname;
}

export function buildAuthorizeUrl(serverRoot, redirectUri = appRedirectUri()) {
  const root = normalizeServerRoot(serverRoot);
  return `${root}/brapi/authorize?redirect_uri=${encodeURIComponent(redirectUri)}`;
}

export function startOAuth(serverRoot) {
  const root = normalizeServerRoot(serverRoot);
  safeStorage('session')?.setItem(PENDING_KEY, JSON.stringify({ serverRoot: root, startedAt: Date.now() }));
  window.location.assign(buildAuthorizeUrl(root));
}

/**
 * Parse an OAuth callback from a URL. Pure function (exported for tests).
 * @returns {null | {status: number|null, token: string|null}}
 */
export function parseOAuthCallback(href) {
  const url = new URL(href);
  const fromQuery = url.searchParams;
  const fromHash = new URLSearchParams(url.hash.replace(/^#/, ''));
  const token = fromQuery.get('access_token') || fromHash.get('access_token');
  const statusRaw = fromQuery.get('status') || fromHash.get('status');
  if (!token && !statusRaw) return null;
  return { token: token || null, status: statusRaw ? Number(statusRaw) : null };
}

/**
 * If the current page load is an OAuth return, consume it: clean the URL and
 * return `{serverRoot, token}` or `{error}`. Returns null if not a callback.
 */
export function consumeOAuthCallback() {
  const parsed = parseOAuthCallback(window.location.href);
  if (!parsed) return null;

  // Remove token from the address bar/history before doing anything else.
  window.history.replaceState(null, '', appRedirectUri());

  const store = safeStorage('session');
  let pending = null;
  try {
    pending = JSON.parse(store?.getItem(PENDING_KEY) || 'null');
  } catch {
    pending = null;
  }
  store?.removeItem(PENDING_KEY);

  if (!pending?.serverRoot) {
    return { error: 'Received an access token, but no login was in progress. Please connect again.' };
  }
  if (parsed.status && parsed.status !== 200) {
    return { error: 'Access was denied on the BrAPI server.', serverRoot: pending.serverRoot };
  }
  if (!parsed.token) {
    return { error: 'The server did not return an access token.', serverRoot: pending.serverRoot };
  }
  return { serverRoot: pending.serverRoot, token: parsed.token };
}

export async function passwordLogin(serverRoot, username, password) {
  const root = normalizeServerRoot(serverRoot);
  const body = new URLSearchParams({ username, password, grant_type: 'password' });
  let res;
  try {
    res = await fetch(`${root}/brapi/v1/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body,
    });
  } catch {
    throw new Error(`Could not reach ${root}. Check the URL and that the server allows CORS.`);
  }
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* ignore */
  }
  const token = json?.access_token;
  if (!res.ok || !token) {
    const msg = json?.metadata?.status?.find?.((s) => s.messageType === 'ERROR')?.message;
    throw new Error(msg || 'Login failed. Check your username and password.');
  }
  return { token, userDisplayName: json.userDisplayName || username };
}

export function saveSession(session) {
  const store = safeStorage('session');
  if (!store) return;
  if (session) store.setItem(SESSION_KEY, JSON.stringify(session));
  else store.removeItem(SESSION_KEY);
}

export function loadSession() {
  try {
    return JSON.parse(safeStorage('session')?.getItem(SESSION_KEY) || 'null');
  } catch {
    return null;
  }
}

export function rememberServer(serverRoot) {
  const store = safeStorage('local');
  if (!store) return;
  try {
    const list = JSON.parse(store.getItem(RECENT_KEY) || '[]').filter((s) => s !== serverRoot);
    list.unshift(serverRoot);
    store.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 8)));
  } catch {
    /* ignore */
  }
}

export function recentServers() {
  try {
    return JSON.parse(safeStorage('local')?.getItem(RECENT_KEY) || '[]');
  } catch {
    return [];
  }
}
