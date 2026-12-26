// Generic modal dialog built on the .modal-backdrop/.modal styles.
// One modal at a time by default; a modal opened with `stack: true` (e.g. the
// reusable field calculator opened from another dialog) is layered on top of
// the current one, and closeModal() closes only the top layer. Closes on
// Escape or backdrop click, traps Tab inside the dialog and restores focus to
// the previously focused element on close.

import { el } from '../core/dom.js';
import { fill } from './components.js';
import { icon } from './icons.js';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const stack = [];

function topEntry() {
  return stack.length ? stack[stack.length - 1] : null;
}

function focusableIn(root) {
  return Array.from(root.querySelectorAll(FOCUSABLE)).filter((node) => node.getClientRects().length > 0);
}

export function isModalOpen() {
  return stack.length > 0;
}

export function openModal({
  title,
  body = null,
  actions = [],
  size = 'md',
  fullscreen = false,
  dismissible = true,
  initialFocus = null,
  onClose = null,
  showClose = false,
  closeLabel = 'Cerrar',
  closeTip = null,
  stack: allowStack = false,
}) {
  if (stack.length && !allowStack) {
    while (stack.length) closeModal();
  }

  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const titleId = `modal-title-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  const dialog = el('div', {
    class: fullscreen ? 'modal modal--fullscreen' : `modal modal--${size}`,
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': titleId,
    tabindex: '-1',
  });
  const header = el('header', {
    class: showClose ? 'modal__header modal__header--with-close' : 'modal__header',
  }, el('h2', { class: 'modal__title', id: titleId }, title));
  if (showClose) {
    // Top-right close button: same effect as Cancelar (closes without saving).
    const closeBtn = el('button', {
      type: 'button',
      class: 'modal__close',
      'aria-label': closeLabel,
    }, icon('x', 20));
    if (closeTip) closeBtn.dataset.tip = closeTip;
    closeBtn.addEventListener('click', () => closeModal());
    header.appendChild(closeBtn);
  }
  dialog.appendChild(header);

  const bodyNode = el('div', { class: 'modal__body' });
  fill(bodyNode, body);
  dialog.appendChild(bodyNode);

  const visibleActions = (actions || []).filter(Boolean);
  if (visibleActions.length) dialog.appendChild(el('footer', { class: 'modal__actions' }, visibleActions));

  const backdrop = el('div', {
    class: fullscreen ? 'modal-backdrop modal-backdrop--fullscreen' : 'modal-backdrop',
  }, dialog);

  const handleKeydown = (event) => {
    const top = topEntry();
    if (!top || top.dialog !== dialog) return;
    if (event.key === 'Escape') {
      if (dismissible) {
        event.preventDefault();
        closeModal();
      }
      return;
    }
    if (event.key !== 'Tab') return;
    const items = focusableIn(dialog);
    if (!items.length) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (!dialog.contains(active)) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  backdrop.addEventListener('click', (event) => {
    if (event.target !== backdrop || !dismissible) return;
    const top = topEntry();
    if (top && top.dialog === dialog) closeModal();
  });
  document.addEventListener('keydown', handleKeydown);
  document.body.appendChild(backdrop);

  const entry = { backdrop, dialog, previousFocus, handleKeydown, onClose, dismissible };
  stack.push(entry);

  const initial = initialFocus && dialog.contains(initialFocus)
    ? initialFocus
    : (focusableIn(dialog)[0] || dialog);
  initial.focus();

  return {
    dialog,
    body: bodyNode,
    close: closeModal,
  };
}

export function closeModal() {
  const entry = stack.pop();
  if (!entry) return;
  const { backdrop, previousFocus, handleKeydown, onClose } = entry;
  document.removeEventListener('keydown', handleKeydown);
  backdrop.remove();
  if (previousFocus && previousFocus.isConnected && typeof previousFocus.focus === 'function') {
    previousFocus.focus({ preventScroll: true });
  }
  if (typeof onClose === 'function') {
    try {
      onClose();
    } catch (err) {
      console.error('[modal] Error en onClose', err);
    }
  }
}
