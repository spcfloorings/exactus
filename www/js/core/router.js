// Hash-based screen router. Hash routes work on any static server and in the
// Capacitor WebView without URL rewrites. Inactive navigations are ignored
// through a token so async handlers never render stale screens.

let routes = [];
let fallbackPath = '/projects';
let onError = null;
let navToken = 0;
let leaveGuard = null;

// Screens can register an async guard (for example, flushing unsaved notes)
// that runs before the next hash route is resolved. shell.renderOutlet clears
// it whenever a screen is rendered.
export function setLeaveGuard(guard) {
  leaveGuard = typeof guard === 'function' ? guard : null;
}

function normalizePath(path) {
  let result = String(path || '/');
  if (!result.startsWith('/')) result = `/${result}`;
  if (result.length > 1) result = result.replace(/\/+$/, '');
  return result || '/';
}

function compilePattern(pattern) {
  const keys = [];
  const source = normalizePath(pattern)
    .split('/')
    .map((segment) => {
      if (segment.startsWith(':')) {
        keys.push(segment.slice(1));
        return '([^/]+)';
      }
      return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return { regex: new RegExp(`^${source}/?$`), keys };
}

export function parseHash(hash) {
  const raw = String(hash || '').replace(/^#/, '');
  const [pathPart, queryPart = ''] = raw.split('?');
  const path = normalizePath(pathPart || '/');
  const query = {};
  for (const [key, value] of new URLSearchParams(queryPart)) query[key] = value;
  return { path, query };
}

export function defineRoutes(definitions, options = {}) {
  routes = definitions.map((definition) => ({
    name: definition.name,
    handler: definition.handler,
    ...compilePattern(definition.path),
  }));
  fallbackPath = normalizePath(options.fallback || '/projects');
  onError = typeof options.onError === 'function' ? options.onError : null;
}

export function currentLocation() {
  return parseHash(window.location.hash);
}

export function navigate(path, { replace = false } = {}) {
  const target = `#${normalizePath(path)}`;
  if (window.location.hash === target) {
    resolveRoute();
    return;
  }
  if (replace) window.location.replace(target);
  else window.location.hash = target;
}

export async function resolveRoute() {
  const token = ++navToken;
  const { path, query } = parseHash(window.location.hash);
  let match = null;
  const params = {};

  for (const route of routes) {
    const result = route.regex.exec(path);
    if (result) {
      match = route;
      route.keys.forEach((key, index) => {
        const raw = result[index + 1];
        try {
          params[key] = decodeURIComponent(raw);
        } catch (err) {
          params[key] = raw;
        }
      });
      break;
    }
  }

  if (!match) {
    if (path !== fallbackPath) {
      window.history.replaceState(null, '', `#${fallbackPath}`);
      return resolveRoute();
    }
    return;
  }

  const context = {
    name: match.name,
    path,
    params,
    query,
    isCurrent: () => token === navToken,
  };

  try {
    await match.handler(context);
  } catch (err) {
    if (token !== navToken) return;
    if (onError) onError(err, context);
    else console.error('[router] Error al resolver la ruta', path, err);
  }
}

export function startRouter() {
  window.addEventListener('hashchange', async () => {
    if (leaveGuard) {
      const guard = leaveGuard;
      try {
        await guard();
      } catch (err) {
        console.error('[router] Error en el guard de salida', err);
      }
    }
    resolveRoute();
  });
  if (!window.location.hash || window.location.hash === '#') {
    window.history.replaceState(null, '', `#${fallbackPath}`);
  }
  return resolveRoute();
}
