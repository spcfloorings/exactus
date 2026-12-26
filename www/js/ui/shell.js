// App shell controller: wraps the static frame in index.html and updates the
// topbar context, storage pill and the screen outlet. Also owns per-screen
// cleanup callbacks and clears the router leave guard on every render.

import { $, clear, el } from '../core/dom.js';
import { setLeaveGuard } from '../core/router.js';
import { badge } from './components.js';
import { icon } from './icons.js';
import { closeModal, isModalOpen } from './modal.js';

const refs = { shell: null, context: null, meta: null, outlet: null };
let screenCleanup = null;

export function initShell() {
  refs.shell = $('#app');
  refs.context = $('#topbar-context');
  refs.meta = $('#topbar-meta');
  refs.outlet = $('#outlet');
}

// Full-screen screens (Cálculos) can hide the app topbar and footer so their
// panels use the whole viewport. renderOutlet restores the chrome on every
// route render, so other screens never inherit the hidden state.
export function setChromeHidden(hidden) {
  if (!refs.shell) return;
  refs.shell.classList.toggle('app-shell--chrome-hidden', Boolean(hidden));
}

function requireRef(name) {
  if (!refs[name]) throw new Error('El shell de la aplicación no está inicializado.');
  return refs[name];
}

// Registers a callback that runs when the current screen is replaced.
export function onScreenCleanup(callback) {
  screenCleanup = typeof callback === 'function' ? callback : null;
}

function runScreenCleanup() {
  if (!screenCleanup) return;
  const callback = screenCleanup;
  screenCleanup = null;
  try {
    callback();
  } catch (err) {
    console.error('[shell] Error en la limpieza de pantalla', err);
  }
}

export function renderOutlet(...children) {
  // A route change triggered outside the screen (for example browser Back)
  // while a modal is open must not leave the stale dialog over the new screen.
  const hadOpenModal = isModalOpen();
  if (hadOpenModal) closeModal();
  runScreenCleanup();
  setLeaveGuard(null);
  setChromeHidden(false);
  const outlet = requireRef('outlet');
  clear(outlet);
  for (const child of children.flat()) {
    if (child) outlet.appendChild(child);
  }
  outlet.scrollTop = 0;
  if (hadOpenModal) outlet.focus({ preventScroll: true });
}

// crumbs: [{ label, href? }]. The last crumb is the current page.
export function setTopbarContext(crumbs = []) {
  const host = requireRef('context');
  clear(host);
  crumbs.forEach((crumb, index) => {
    if (index > 0) host.appendChild(icon('chevron-right', 16, 'topbar__sep'));
    const isLast = index === crumbs.length - 1;
    // The label lives in its own flex item so a long breadcrumb ellipsizes
    // cleanly inside the single-line topbar instead of being clipped.
    const label = el('span', { class: 'crumb__label' }, crumb.label);
    if (crumb.href && !isLast) {
      host.appendChild(el('a', { class: 'crumb', href: crumb.href, title: crumb.label }, label));
    } else {
      host.appendChild(el('span', {
        class: isLast ? 'crumb crumb--current' : 'crumb',
        'aria-current': isLast ? 'page' : null,
        title: crumb.label,
      }, label));
    }
  });
}

export function setTopbarMeta({ label = '', ok = true } = {}) {
  const host = requireRef('meta');
  clear(host);
  host.appendChild(badge({
    label,
    tone: ok ? 'accent' : 'danger',
    dot: true,
    title: ok
      ? 'Los datos se guardan en este dispositivo; la app funciona sin conexión.'
      : 'El almacenamiento local no está disponible.',
  }));
}

// Updates document title and breadcrumb without moving focus.
export function updatePageMeta({ title, crumbs } = {}) {
  document.title = title ? `${title} · Exactus` : 'Exactus';
  if (crumbs) setTopbarContext(crumbs);
}

// Sets the page metadata and moves focus to the outlet (used by route renders).
export function setPage({ title, crumbs } = {}) {
  updatePageMeta({ title, crumbs });
  if (refs.outlet) refs.outlet.focus({ preventScroll: true });
}
