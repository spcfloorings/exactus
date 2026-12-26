// Promise-based dialog helpers built on openModal(): text prompt, confirmation
// and alert. Async onSubmit/onConfirm callbacks run inside the dialog with
// busy state so errors stay visible without closing it.

import { el } from '../core/dom.js';
import { openModal, closeModal } from './modal.js';
import { button, flash, linkDescription } from './components.js';

function errorMessage(err, fallback) {
  return err && err.message ? err.message : fallback;
}

// Single text input dialog. Resolves true when submitted successfully.
export function promptDialog({
  title,
  label,
  message = null,
  initialValue = '',
  placeholder = '',
  hint = null,
  confirmLabel = 'Guardar',
  cancelLabel = 'Cancelar',
  requiredMessage = 'Este campo es obligatorio.',
  maxLength = 120,
  onSubmit,
}) {
  return new Promise((resolve) => {
    let settled = false;
    let busy = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const inputId = `dialog-input-${Date.now().toString(36)}`;
    const input = el('input', {
      id: inputId,
      type: 'text',
      class: 'input',
      value: initialValue,
      placeholder,
      maxlength: maxLength,
      autocomplete: 'off',
      spellcheck: 'false',
    });
    const errorNode = el('p', { id: `${inputId}-error`, class: 'field__error', role: 'alert', hidden: true });
    const body = el('div', { class: 'dialog-form' },
      message ? el('p', { class: 'dialog-text' }, message) : null,
      el('div', { class: 'field' },
        el('label', { class: 'field__label', for: inputId }, label),
        input,
        hint ? el('p', { class: 'field__hint' }, hint) : null,
        errorNode));

    const showError = (text) => {
      errorNode.textContent = text || '';
      errorNode.hidden = !text;
      if (text) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
      linkDescription(input, errorNode.id, Boolean(text));
    };

    const cancelBtn = button({ label: cancelLabel, variant: 'secondary', onClick: () => closeModal() });
    const submitBtn = button({ label: confirmLabel, variant: 'primary', onClick: () => { handleSubmit(); } });

    const setBusy = (flag) => {
      busy = flag;
      submitBtn.disabled = flag;
      cancelBtn.disabled = flag;
    };

    async function handleSubmit() {
      if (busy) return;
      const value = input.value.trim();
      if (!value) {
        showError(requiredMessage);
        input.focus();
        return;
      }
      showError('');
      setBusy(true);
      try {
        await onSubmit(value);
        setBusy(false);
        finish(true);
        closeModal();
      } catch (err) {
        setBusy(false);
        showError(errorMessage(err, 'No se pudo guardar.'));
      }
    }

    const modal = openModal({
      title,
      body,
      actions: [cancelBtn, submitBtn],
      size: 'sm',
      initialFocus: input,
      onClose: () => finish(false),
    });
    modal.dialog.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.target !== input) return;
      event.preventDefault();
      handleSubmit();
    });
    input.select();
  });
}

// Confirmation dialog (used for deletions). Resolves true if confirmed and
// onConfirm finished without throwing; errors are shown inside the dialog.
// Optional `items` (list of strings, e.g. the calculations that depend on a
// drawing element about to be deleted) renders as a highlighted bullet list
// between the message and an optional `note`; Cancelar keeps the initial
// focus and the confirm button is a danger action.
export function confirmDialog({
  title,
  message,
  confirmLabel = 'Eliminar',
  cancelLabel = 'Cancelar',
  tone = 'danger',
  items = null,
  note = null,
  onConfirm,
}) {
  return new Promise((resolve) => {
    let settled = false;
    let busy = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const errorHost = el('div', { class: 'dialog-error', hidden: true });
    const listItems = Array.isArray(items) ? items.filter((item) => typeof item === 'string' && item.trim()) : [];
    const body = el('div', { class: 'dialog-form' },
      el('p', { class: 'dialog-text' }, message),
      listItems.length
        ? el('ul', { class: 'dialog-list', 'data-dialog-list': '' },
          listItems.map((text) => el('li', { class: 'dialog-list__item' }, text)))
        : null,
      note ? el('p', { class: 'dialog-note', 'data-dialog-note': '' }, note) : null,
      errorHost);

    const cancelBtn = button({ label: cancelLabel, variant: 'secondary', onClick: () => closeModal() });
    const confirmBtn = button({
      label: confirmLabel,
      variant: tone === 'danger' ? 'danger-solid' : 'primary',
      onClick: () => { handleConfirm(); },
    });

    async function handleConfirm() {
      if (busy) return;
      busy = true;
      confirmBtn.disabled = true;
      cancelBtn.disabled = true;
      errorHost.hidden = true;
      try {
        await onConfirm();
        busy = false;
        finish(true);
        closeModal();
      } catch (err) {
        busy = false;
        confirmBtn.disabled = false;
        cancelBtn.disabled = false;
        errorHost.hidden = false;
        errorHost.replaceChildren(flash({
          tone: 'error',
          title: 'No se pudo completar la acción',
          text: errorMessage(err, 'Error inesperado.'),
        }));
      }
    }

    openModal({
      title,
      body,
      actions: [cancelBtn, confirmBtn],
      size: 'sm',
      initialFocus: cancelBtn,
      onClose: () => finish(false),
    });
  });
}

// Simple information dialog with one button.
export function alertDialog({ title, message, confirmLabel = 'Entendido' }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve(true);
    };
    const body = el('div', { class: 'dialog-form' }, el('p', { class: 'dialog-text' }, message));
    const okBtn = button({ label: confirmLabel, variant: 'primary', onClick: () => closeModal() });
    openModal({
      title,
      body,
      actions: [okBtn],
      size: 'sm',
      initialFocus: okBtn,
      onClose: finish,
    });
  });
}
