/**
 * Minimal BrAPI HTTP client for browser use.
 *
 * Breedbase quirks this handles:
 *  - Auth failures are often returned as HTTP 200 with
 *    `metadata.status[].messageType === "ERROR"` and `result: null`,
 *    so the status array is checked on every response.
 *  - HDP matrix responses are not paginated and can be very large and slow,
 *    so `request` supports an AbortSignal and download-progress callbacks.
 */
import { isTestServer, testServerFetch } from './testServer.js';

export class BrapiError extends Error {
  constructor(message, { status = 0, isAuth = false, url = '' } = {}) {
    super(message);
    this.name = 'BrapiError';
    this.status = status;
    this.isAuth = isAuth;
    this.url = url;
  }
}

const AUTH_PATTERN = /(login|log in|permission|unauthori[sz]ed|token|expired)/i;

/**
 * Accepts "cassavabase.org", "https://x.org/", "https://x.org/brapi/v2" and
 * returns the server root without the /brapi/vN suffix.
 */
export function normalizeServerRoot(input) {
  let s = String(input || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  s = s.replace(/\/+$/, '');
  s = s.replace(/\/brapi(\/v[12])?$/i, '');
  return s;
}

export class BrapiClient {
  /**
   * @param {string} serverRoot
   * @param {string|null} token
   * @param {{fetchImpl?: typeof fetch}} [opts] fetchImpl replaces the network;
   *   clients for the built-in test server (testServer.js) use it automatically.
   */
  constructor(serverRoot, token = null, { fetchImpl } = {}) {
    this.serverRoot = normalizeServerRoot(serverRoot);
    this.token = token || null;
    this.fetchImpl = fetchImpl || (isTestServer(this.serverRoot) ? testServerFetch : null);
  }

  headers() {
    const h = { Accept: 'application/json' };
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    return h;
  }

  buildUrl(path, params = {}) {
    const url = new URL(this.serverRoot + path);
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null || v === '') continue;
      if (Array.isArray(v)) v.forEach((item) => url.searchParams.append(k, item));
      else url.searchParams.append(k, v);
    }
    return url.toString();
  }

  /**
   * GET a BrAPI path and return the parsed JSON envelope.
   * @param {string} path e.g. "/brapi/v2/transcriptomics/protocols"
   * @param {object} params query params
   * @param {{signal?: AbortSignal, onProgress?: (loaded:number,total:number|null)=>void}} opts
   */
  async request(path, params = {}, { signal, onProgress } = {}) {
    const url = this.buildUrl(path, params);
    let res;
    try {
      res = await (this.fetchImpl || fetch)(url, { headers: this.headers(), signal });
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      throw new BrapiError(
        `Network error contacting ${this.serverRoot}. Check the URL, your connection, and that the server allows cross-origin (CORS) requests.`,
        { url },
      );
    }

    const text = await readBodyWithProgress(res, onProgress);

    if (res.status === 401 || res.status === 403) {
      throw new BrapiError('Not authorized. Log in again or check your token.', {
        status: res.status,
        isAuth: true,
        url,
      });
    }

    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new BrapiError(
        `Server returned a non-JSON response (HTTP ${res.status}) for ${path}. Is this a BrAPI v2 server that implements this endpoint?`,
        { status: res.status, url },
      );
    }

    const errMsg = extractErrorMessage(json);
    if (errMsg || !res.ok) {
      const message = errMsg || `HTTP ${res.status} for ${path}`;
      throw new BrapiError(message, {
        status: res.status,
        isAuth: AUTH_PATTERN.test(message) && (json?.result == null),
        url,
      });
    }
    return json;
  }

  /**
   * Fetch every page of a list endpoint and return the concatenated
   * `result.data` array. Guards against servers that ignore `page`.
   */
  async paginate(path, params = {}, { signal, pageSize = 1000, maxPages = 500 } = {}) {
    const all = [];
    let page = 0;
    let totalPages = 1;
    let firstPageSignature = null;
    while (page < totalPages && page < maxPages) {
      const json = await this.request(path, { ...params, page, pageSize }, { signal });
      const data = json?.result?.data ?? [];
      // If a server ignores `page`, every page is identical; stop after the first.
      const signature = data.length ? JSON.stringify(data[0]).slice(0, 200) + data.length : '';
      if (page > 0 && signature === firstPageSignature) break;
      if (page === 0) firstPageSignature = signature;
      all.push(...data);
      totalPages = json?.metadata?.pagination?.totalPages ?? 1;
      if (!data.length) break;
      page += 1;
    }
    return all;
  }

  /**
   * GET every page of a paginated response whose `result` is an object with a
   * `data` array (e.g. an HDP matrix), and return the first page's envelope
   * with `result.data` holding the rows of all pages. Other `result` fields
   * (columnHeaders, ...) are taken from the first page. Servers that ignore
   * `page` (and report one page) are fetched once.
   */
  async requestAllPages(path, params = {}, { signal, onProgress, pageSize = 1000, maxPages = 10000 } = {}) {
    let first = null;
    let firstSignature = null;
    const rows = [];
    let loadedBefore = 0;
    let totalPages = 1;
    for (let page = 0; page < totalPages && page < maxPages; page++) {
      let pageBytes = 0;
      const json = await this.request(path, { ...params, page, pageSize }, {
        signal,
        onProgress: onProgress
          ? (loaded, total) => {
              pageBytes = loaded;
              onProgress(loadedBefore + loaded, totalPages === 1 ? total : null);
            }
          : undefined,
      });
      loadedBefore += pageBytes;
      const data = Array.isArray(json?.result?.data) ? json.result.data : [];
      const signature = data.length ? JSON.stringify(data[0]).slice(0, 200) + data.length : '';
      if (page === 0) {
        first = json;
        firstSignature = signature;
      } else if (signature === firstSignature) {
        break; // the server ignored `page`
      }
      rows.push(...data);
      totalPages = Number(json?.metadata?.pagination?.totalPages) || 1;
      if (!data.length) break;
    }
    if (first?.result && typeof first.result === 'object') first.result = { ...first.result, data: rows };
    return first;
  }

  /** Returns the list of advertised calls, or null if serverinfo is unavailable. */
  async serverInfo({ signal } = {}) {
    try {
      const json = await this.request('/brapi/v2/serverinfo', {}, { signal });
      return json?.result ?? null;
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      return null;
    }
  }
}

export function extractErrorMessage(json) {
  const statuses = json?.metadata?.status;
  if (!Array.isArray(statuses)) return null;
  const errs = statuses.filter((s) => String(s?.messageType || '').toUpperCase() === 'ERROR');
  if (!errs.length) return null;
  return errs.map((s) => s.message).join('; ');
}

async function readBodyWithProgress(res, onProgress) {
  if (!onProgress || !res.body || typeof res.body.getReader !== 'function') {
    return res.text();
  }
  const totalHeader = res.headers.get('Content-Length');
  const total = totalHeader ? Number(totalHeader) : null;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const parts = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    loaded += value.byteLength;
    parts.push(decoder.decode(value, { stream: true }));
    onProgress(loaded, total);
  }
  parts.push(decoder.decode());
  return parts.join('');
}
