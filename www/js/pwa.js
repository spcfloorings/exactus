// Progressive Web App glue: registers the service worker on the web build
// only (never inside Capacitor) and shows a discreet, non-blocking notice
// when a new version is waiting to take control.

import { el } from './core/dom.js';
import { isNativePlatform } from './env/platform.js';

const SW_URL = './sw.js';
const SW_SCOPE = './';
const NOTICE_ID = 'pwa-update';
const UPDATE_MESSAGE = { type: 'SKIP_WAITING' };

let initialized = false;
let reloading = false;

function warn(message, error) {
  if (typeof console !== 'undefined' && typeof console.warn === 'function') {
    console.warn(message, error);
  }
}

function canRegister(nav, win) {
  if (!nav || !win) return false;
  if (isNativePlatform()) return false;
  if (!('serviceWorker' in nav) || !nav.serviceWorker) return false;
  return win.isSecureContext === true;
}

function createNotice(doc) {
  const host = el('div', {
    class: 'pwa-update',
    id: NOTICE_ID,
    role: 'status',
    'aria-live': 'polite',
    'aria-atomic': 'true',
    hidden: true,
  });
  const parent = doc.body || doc.documentElement;
  if (!parent) return null;
  parent.appendChild(host);
  return host;
}

function displayNotice(host, onUpdate) {
  const button = el('button', {
    class: 'btn btn--primary pwa-update__btn',
    type: 'button',
    on: { click: onUpdate },
  }, 'Actualizar');
  host.replaceChildren(
    el('span', { class: 'pwa-update__text' }, 'Nueva versión disponible'),
    button,
  );
  host.hidden = false;
  return button;
}

// Registers ./sw.js (scope ./) when running as a secure web app.
// `options` is only a seam for tests: { navigator, window, reload }.
export function initPwa(options = {}) {
  if (initialized) return null;

  let nav;
  let win;
  try {
    nav = options.navigator || globalThis.navigator;
    win = options.window || globalThis.window;
  } catch (err) {
    return null;
  }
  if (!canRegister(nav, win)) return null;

  initialized = true;
  try {
    const doc = win.document;
    if (!doc) return null;

    const container = nav.serviceWorker;
    const reload = typeof options.reload === 'function'
      ? options.reload
      : () => { win.location.reload(); };

    let registration = null;
    let pendingWorker = null;
    let pendingReload = false;
    let notice = null;
    let updateButton = null;

    const requestReload = () => {
      if (reloading) return;
      reloading = true;
      try {
        reload();
      } catch (err) {
        warn('[pwa] No se pudo recargar la aplicación', err);
      }
    };

    // Reload only after the user asked to update and the new worker took
    // control; the guard keeps a controllerchange loop from reloading twice.
    const onControllerChange = () => {
      if (!pendingReload) return;
      requestReload();
    };

    const onUpdateClick = () => {
      if (pendingReload) return;
      const worker = pendingWorker || (registration && registration.waiting) || null;
      if (updateButton) updateButton.disabled = true;
      pendingReload = true;
      if (!worker) {
        requestReload();
        return;
      }
      try {
        worker.postMessage(UPDATE_MESSAGE);
      } catch (err) {
        warn('[pwa] No se pudo activar la nueva versión', err);
        requestReload();
      }
    };

    const showUpdate = (worker) => {
      if (!worker) return;
      pendingWorker = worker;
      if (!notice) return;
      if (!updateButton) updateButton = displayNotice(notice, onUpdateClick);
      notice.hidden = false;
    };

    const trackRegistration = (reg) => {
      registration = reg;
      if (reg.waiting) showUpdate(reg.waiting);
      if (typeof reg.addEventListener === 'function') {
        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing || typeof installing.addEventListener !== 'function') return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && reg.waiting) showUpdate(reg.waiting);
          });
        });
      }

      const refresh = () => {
        if (!registration || typeof registration.update !== 'function') return;
        if (doc.visibilityState === 'hidden') return;
        try {
          Promise.resolve(registration.update()).catch(() => {});
        } catch (err) {
          // A failed update check is harmless (for example while offline).
        }
      };
      if (doc.addEventListener) doc.addEventListener('visibilitychange', refresh);
      if (win.addEventListener) win.addEventListener('focus', refresh);
    };

    if (container.addEventListener) {
      container.addEventListener('controllerchange', onControllerChange);
    }
    notice = createNotice(doc);

    let registrationRequest;
    try {
      registrationRequest = container.register(SW_URL, { scope: SW_SCOPE });
    } catch (err) {
      warn('[pwa] No se pudo registrar el Service Worker', err);
      return null;
    }

    return Promise.resolve(registrationRequest)
      .then((reg) => {
        if (reg) trackRegistration(reg);
        return reg || null;
      })
      .catch((err) => {
        warn('[pwa] No se pudo registrar el Service Worker', err);
        return null;
      });
  } catch (err) {
    warn('[pwa] No se pudo inicializar la actualización de la app', err);
    return null;
  }
}
