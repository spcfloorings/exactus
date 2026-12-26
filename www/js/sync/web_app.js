// Shared network helpers for the Exactus master Web App (Apps Script).
//
// Pattern used by every call (health check included):
//   - POST JSON with Content-Type text/plain;charset=utf-8 (no CORS preflight)
//   - redirect: 'follow', cache: 'no-store'
//   - timeout with a promise race + AbortController when available
//   - tolerant JSON reading and non-throwing results:
//       { ok: true, data } | { ok: false, retryable, error }
//     A retryable failure is a network error, timeout or HTTP 5xx/429.
//
// No storage, no DOM, no global state. sheet_sync.js and account_api.js both
// use this module so the protocol lives in one place.

export const WEBAPP_MESSAGES = Object.freeze({
  invalidUrl: 'La URL del Web App debe empezar con http:// o https://.',
  invalidUrlEmpty: 'Escribe la URL del Web App.',
  timeout: 'Tiempo de espera agotado al conectar con Google Sheet.',
  offline: 'Sin conexión con Google Sheet. Revisa la red e inténtalo de nuevo.',
  notWebApp: 'La URL respondió, pero no es el Web App de Exactus (revisa la URL /exec).',
  notJson: 'La URL no devolvió JSON válido. Revisa que sea la URL /exec del Web App.',
});

export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function trimmed(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function validateWebAppUrl(raw) {
  const url = trimmed(raw);
  if (!url) return { ok: false, url: '', error: WEBAPP_MESSAGES.invalidUrlEmpty };
  if (!/^https?:\/\/\S+$/i.test(url)) return { ok: false, url, error: WEBAPP_MESSAGES.invalidUrl };
  return { ok: true, url, error: '' };
}

export function resolveFetch(options) {
  if (isPlainObject(options) && typeof options.fetchImpl === 'function') return options.fetchImpl;
  if (typeof globalThis.fetch === 'function') return globalThis.fetch.bind(globalThis);
  return null;
}

export function resolveTimeout(options, fallback) {
  const value = isPlainObject(options) ? Number(options.timeoutMs) : NaN;
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function messageFor(options, key) {
  const custom = isPlainObject(options) && isPlainObject(options.messages) ? options.messages : null;
  if (custom && typeof custom[key] === 'string' && custom[key]) return custom[key];
  return WEBAPP_MESSAGES[key];
}

function timeoutError() {
  const err = new Error('timeout');
  err.code = 'timeout';
  return err;
}

async function fetchWithTimeout(fetchImpl, url, init, timeoutMs) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      if (controller) {
        try { controller.abort(); } catch (err) { /* ignore */ }
      }
      reject(timeoutError());
    }, timeoutMs);
  });
  const requestOptions = controller ? { ...init, signal: controller.signal } : { ...init };
  try {
    return await Promise.race([
      Promise.resolve().then(() => fetchImpl(url, requestOptions)),
      timeoutPromise,
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function readJsonBody(response) {
  if (!response) return null;
  if (typeof response.json === 'function') {
    try {
      return await response.json();
    } catch (err) {
      return null;
    }
  }
  if (typeof response.text === 'function') {
    try {
      return JSON.parse(await response.text());
    } catch (err) {
      return null;
    }
  }
  return null;
}

function responseIsOk(response) {
  if (!response) return false;
  if (typeof response.ok === 'boolean') return response.ok;
  const status = Number(response.status);
  return !Number.isFinite(status) || status === 0 || (status >= 200 && status < 300);
}

function responseStatus(response) {
  const status = Number(response && response.status);
  return Number.isFinite(status) ? status : 0;
}

function fetchFailure(err, options) {
  if (err && (err.code === 'timeout' || err.name === 'AbortError')) {
    return { ok: false, retryable: true, error: messageFor(options, 'timeout') };
  }
  return { ok: false, retryable: true, error: messageFor(options, 'offline') };
}

// Runs one fetch and returns { ok:true, data } or a classified failure.
// `options.messages.offline` / `options.messages.timeout` can override the
// default texts (the account client uses its own wording).
export async function requestJson({ url, init, timeoutMs, fetchImpl, options = null }) {
  if (typeof fetchImpl !== 'function') {
    return { ok: false, retryable: true, error: messageFor(options, 'offline') };
  }
  let response;
  try {
    response = await fetchWithTimeout(fetchImpl, url, init, timeoutMs);
  } catch (err) {
    return fetchFailure(err, options);
  }
  const status = responseStatus(response);
  if (!responseIsOk(response)) {
    const retryable = status === 0 || status === 429 || status >= 500;
    let error;
    if (status) error = `El servidor respondió HTTP ${status}.`;
    else error = messageFor(options, 'offline');
    return { ok: false, retryable, error };
  }
  const data = await readJsonBody(response);
  if (!isPlainObject(data)) {
    return { ok: false, retryable: false, error: WEBAPP_MESSAGES.notJson };
  }
  return { ok: true, data };
}

// POST the payload as text/plain JSON (no CORS preflight), following redirects.
export async function postWebAppJson(url, payload, options = {}) {
  const check = validateWebAppUrl(url);
  if (!check.ok) return { ok: false, retryable: false, error: check.error };
  return requestJson({
    url: check.url,
    init: {
      method: 'POST',
      redirect: 'follow',
      cache: 'no-store',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload || {}),
    },
    timeoutMs: resolveTimeout(options, 20000),
    fetchImpl: resolveFetch(options),
    options,
  });
}

// GET a JSON document (health check) following redirects; no cache.
export async function getWebAppJson(url, options = {}) {
  const check = validateWebAppUrl(url);
  if (!check.ok) return { ok: false, retryable: false, error: check.error };
  return requestJson({
    url: check.url,
    init: { method: 'GET', redirect: 'follow', cache: 'no-store' },
    timeoutMs: resolveTimeout(options, 12000),
    fetchImpl: resolveFetch(options),
    options,
  });
}
