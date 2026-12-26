// Note block of the "Notas y Cálculo" screen (tab Nota): touch textarea with
// debounced autosave (700 ms), explicit "Guardar nota" button and save status.
// Pending text is flushed before leaving (router leave guard in ui/notes.js),
// on pagehide/visibilitychange and when the block is unmounted; nothing typed
// is lost on exit. The host supplies onSave(text) -> Promise that persists the
// note through the note store.

import { el } from '../core/dom.js';
import { button, card } from './components.js';

const AUTOSAVE_MS = 700;

export function createNoteEditor({ initialText = '', onSave = null } = {}) {
  let savedText = typeof initialText === 'string' ? initialText : '';
  let timer = null;
  let inflight = null;
  let lastError = null;

  const textarea = el('textarea', {
    id: 'note-text',
    class: 'textarea note-textarea',
    rows: '8',
    spellcheck: 'true',
    placeholder: 'Escribe aquí las notas de la visita, medidas pendientes o indicaciones para el equipo…',
    'aria-label': 'Texto de la nota',
  });
  textarea.value = savedText;

  const statusNode = el('p', { class: 'save-status', role: 'status', 'aria-live': 'polite' });
  const saveBtn = button({
    label: 'Guardar nota',
    variant: 'primary',
    type: 'button',
    disabled: true,
    onClick: () => { flush(); },
  });
  saveBtn.dataset.noteSave = 'true';

  function updateStatus() {
    const dirty = textarea.value !== savedText;
    if (inflight) {
      statusNode.dataset.tone = 'busy';
      statusNode.textContent = 'Guardando…';
    } else if (dirty && lastError) {
      statusNode.dataset.tone = 'error';
      statusNode.textContent = 'No se pudo guardar. Inténtalo de nuevo.';
    } else if (dirty) {
      statusNode.dataset.tone = 'warn';
      statusNode.textContent = 'Cambios sin guardar';
    } else {
      statusNode.dataset.tone = 'ok';
      statusNode.textContent = 'Guardado';
    }
    saveBtn.disabled = !dirty || Boolean(inflight);
  }

  function scheduleSave() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      flush();
    }, AUTOSAVE_MS);
  }

  // Persists the current textarea value now. Concurrent calls wait for the
  // running save and save again only if the text changed meanwhile.
  function flush() {
    clearTimeout(timer);
    timer = null;
    if (inflight) {
      return inflight.then(() => {
        if (textarea.value === savedText) return undefined;
        return flush();
      });
    }
    const value = textarea.value;
    if (value === savedText) {
      updateStatus();
      return Promise.resolve();
    }
    lastError = null;
    const task = (async () => {
      try {
        if (typeof onSave !== 'function') throw new Error('No hay dónde guardar la nota.');
        await onSave(value);
        savedText = value;
      } catch (err) {
        lastError = err;
        console.error('[notes] No se pudo guardar la nota', err);
      }
    })();
    inflight = task;
    updateStatus();
    return task.then(() => {
      inflight = null;
      updateStatus();
      if (!lastError && textarea.value !== savedText) {
        // More text was typed while the save was running.
        scheduleSave();
      }
    });
  }

  textarea.addEventListener('input', () => {
    lastError = null;
    scheduleSave();
    updateStatus();
  });

  const cardNode = card({
    title: 'Nota',
    subtitle: 'Se guarda automáticamente en este dispositivo mientras escribes.',
    className: 'note-editor',
    body: el('div', { class: 'field' },
      el('label', { class: 'field__label', for: 'note-text' }, 'Nota de la visita'),
      textarea),
  });
  cardNode.appendChild(el('div', { class: 'note-footer' },
    statusNode,
    el('div', { class: 'note-footer__actions' }, saveBtn)));

  const onPageHide = () => {
    if (textarea.value !== savedText) flush();
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden' && textarea.value !== savedText) flush();
  };
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('beforeunload', onPageHide);
  document.addEventListener('visibilitychange', onVisibilityChange);

  let destroyed = false;
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearTimeout(timer);
    timer = null;
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('beforeunload', onPageHide);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    if (textarea.value !== savedText) flush();
  }

  updateStatus();

  return {
    element: cardNode,
    textarea,
    statusNode,
    saveBtn,
    flush,
    destroy,
    getValue: () => textarea.value,
    isDirty: () => textarea.value !== savedText,
  };
}
