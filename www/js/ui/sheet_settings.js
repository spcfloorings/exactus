// "Google Sheet" settings panel of Configuración de Exactus (#/config/hoja).
// Global and optional: saves the Web App URL and token through storage
// (meta keys sheetSyncUrl / sheetSyncToken), probes the connection (GET
// health check) and shows/retries the offline queue of pending uploads.
// All network/storage logic lives in js/sync/sheet_sync.js.

import { clear, el, replaceContent } from '../core/dom.js';
import { formatDateTime } from '../core/format.js';
import {
  SHEET_MESSAGES,
  getSheetQueueState,
  loadSheetSettings,
  probeSheetConnection,
  retryPendingSheetJobs,
  saveSheetSettings,
} from '../sync/sheet_sync.js';
import { button, card, flash, formField } from './components.js';

function safeFormatDate(value) {
  try {
    return formatDateTime(value);
  } catch (err) {
    return String(value || '');
  }
}

function queueItem(job) {
  const title = el('p', { class: 'sheet-queue__item-title' },
    `${job.projectName || 'Proyecto'} · IDPROYECTO: ${job.idProyecto || '—'}`);
  const metaParts = [];
  if (job.createdAt) metaParts.push(`Pendiente desde ${safeFormatDate(job.createdAt)}`);
  if (job.attempts > 0) metaParts.push(`${job.attempts} ${job.attempts === 1 ? 'intento' : 'intentos'}`);
  if (job.held) metaParts.push('Retenido: requiere reintento manual');
  if (job.lastError) metaParts.push(`Último error: ${job.lastError}`);
  const meta = el('p', { class: 'sheet-queue__item-meta' }, metaParts.join(' · ') || 'En cola');
  return el('li', {
    class: job.held ? 'sheet-queue__item sheet-queue__item--held' : 'sheet-queue__item',
    'data-sheet-queue-item': job.projectId || job.id,
    'data-sheet-queue-held': job.held ? 'true' : 'false',
  }, title, meta);
}

export function createSheetSettings() {
  let busy = false;
  let currentSettings = { url: '', token: '' };

  const urlInput = el('input', {
    id: 'sheet-url',
    name: 'sheet-url',
    type: 'url',
    class: 'input',
    inputmode: 'url',
    autocomplete: 'off',
    spellcheck: 'false',
    maxlength: '600',
    placeholder: 'https://script.google.com/macros/s/…/exec',
    'data-sheet-url': '',
  });
  const tokenInput = el('input', {
    id: 'sheet-token',
    name: 'sheet-token',
    type: 'password',
    class: 'input',
    autocomplete: 'off',
    spellcheck: 'false',
    maxlength: '500',
    placeholder: 'Token del script (propiedad TOKEN)',
    'data-sheet-token': '',
  });

  const stateNode = el('span', { class: 'sheet-config-state', 'data-sheet-config-state': '' }, 'Sin configurar');
  const statusNode = el('p', { class: 'save-status sheet-form__status', role: 'status', 'aria-live': 'polite', 'data-sheet-status': '' }, '');
  const feedbackHost = el('div', { class: 'sheet-form__feedback', 'aria-live': 'polite', 'data-sheet-feedback': '' });

  const urlField = formField({
    label: 'URL del Web App',
    control: urlInput,
    full: true,
    hint: 'Copia la URL de la implementación del Web App maestro (Apps Script de la hoja «exactus-admin»; termina en /exec).',
  });
  const tokenField = formField({
    label: 'Token',
    control: tokenInput,
    full: true,
    hint: 'El valor de la propiedad TOKEN del script maestro: un solo token para todas las instalaciones. Se guarda solo en este dispositivo.',
  });

  const saveBtn = button({
    label: 'Guardar',
    iconName: 'check',
    variant: 'primary',
    type: 'submit',
    className: 'sheet-form__save',
  });
  saveBtn.dataset.sheetSave = '';

  const probeBtn = button({
    label: 'Probar conexión',
    iconName: 'upload',
    variant: 'secondary',
    type: 'button',
    className: 'sheet-form__probe',
    onClick: () => { handleProbe(); },
  });
  probeBtn.dataset.sheetProbe = '';

  const form = el('form', {
    class: 'form-grid sheet-form',
    id: 'sheet-form',
    novalidate: true,
    autocomplete: 'off',
    'data-sheet-form': '',
    on: {
      submit: (event) => {
        event.preventDefault();
        saveNow({ announce: true });
      },
    },
  },
  urlField.wrap,
  tokenField.wrap,
  el('div', { class: 'sheet-form__state field--full' },
    el('span', { class: 'sheet-form__state-label' }, 'Estado'),
    stateNode,
    statusNode),
  feedbackHost,
  el('div', { class: 'form-actions field--full sheet-form__actions' },
    el('div', { class: 'form-actions__buttons' }, probeBtn, saveBtn)));

  const queueStatus = el('p', { class: 'sheet-queue__status', 'data-sheet-queue-status': '' }, 'Revisando envíos pendientes…');
  const queueList = el('ul', { class: 'sheet-queue__list', 'data-sheet-queue-list': '' });
  const retryBtn = button({
    label: 'Reintentar pendientes',
    iconName: 'redo',
    variant: 'secondary',
    className: 'sheet-queue__retry',
    onClick: () => { handleRetry(); },
  });
  retryBtn.dataset.sheetRetry = '';

  const root = el('div', { class: 'sheet-settings', 'data-sheet-settings': '' },
    card({
      title: 'Google Sheet',
      subtitle: 'Conexión con el Web App maestro de Exactus: guarda la URL y el token único para crear o iniciar sesión y enviar los proyectos y mediciones a la hoja de tu cuenta. La app sigue funcionando sin conexión.',
      className: 'sheet-settings__card',
      body: form,
    }),
    card({
      title: 'Envíos pendientes',
      subtitle: 'Proyectos del perfil activo que no se pudieron enviar por falta de conexión. Se reintentan al abrir la app, al volver la conexión o con el botón. Los rechazos del servidor (PIN, bloqueo u otra validación) quedan retenidos para reintento manual.',
      className: 'sheet-settings__queue',
      body: el('div', { class: 'sheet-queue' },
        queueStatus,
        queueList,
        el('div', { class: 'sheet-queue__actions' }, retryBtn)),
    }));

  function updateButtons() {
    saveBtn.disabled = busy;
    probeBtn.disabled = busy;
    retryBtn.disabled = busy;
  }

  function setStatus(tone, text) {
    if (tone) statusNode.dataset.tone = tone;
    else statusNode.removeAttribute('data-tone');
    statusNode.textContent = text || '';
  }

  function setConfigState(settings) {
    const configured = Boolean(settings && settings.url && settings.token);
    stateNode.textContent = configured ? 'Configurado' : 'Sin configurar';
    stateNode.dataset.configured = configured ? 'true' : 'false';
  }

  function showFeedback(tone, title, text) {
    if (!feedbackHost.isConnected) return;
    replaceContent(feedbackHost, flash({ tone, title, text }));
  }

  async function refreshQueue() {
    let state = { count: 0, jobs: [] };
    try {
      state = await getSheetQueueState();
    } catch (err) {
      state = { count: 0, jobs: [] };
    }
    if (!queueStatus.isConnected) return;
    queueStatus.textContent = state.count === 0
      ? 'Sin envíos pendientes.'
      : `${state.count} ${state.count === 1 ? 'envío pendiente' : 'envíos pendientes'} en cola.`;
    clear(queueList);
    for (const job of state.jobs) queueList.appendChild(queueItem(job));
  }

  async function saveNow({ announce = false } = {}) {
    if (busy) return false;
    busy = true;
    updateButtons();
    setStatus('busy', 'Guardando…');
    let ok = false;
    try {
      const saved = await saveSheetSettings({ url: urlInput.value, token: tokenInput.value });
      currentSettings = saved;
      urlInput.value = saved.url;
      tokenInput.value = saved.token;
      setConfigState(saved);
      setStatus('ok', saved.url || saved.token ? 'Guardado.' : 'Sin URL ni token guardados.');
      if (announce) {
        showFeedback('ok', 'Configuración guardada',
          saved.url && saved.token
            ? 'La URL del Web App y el token quedaron guardados en este dispositivo.'
            : 'La configuración quedó guardada. Completa URL y token para poder enviar.');
      }
      ok = true;
    } catch (err) {
      const message = err && err.message ? err.message : 'No se pudo guardar la configuración.';
      setStatus('error', message);
      showFeedback('error', 'No se pudo guardar', message);
    } finally {
      busy = false;
      updateButtons();
    }
    return ok;
  }

  async function handleProbe() {
    if (busy) return;
    const rawUrl = urlInput.value.trim();
    if (!rawUrl) {
      setStatus('error', SHEET_MESSAGES.invalidUrlEmpty);
      showFeedback('error', 'Falta la URL del Web App', SHEET_MESSAGES.invalidUrlEmpty);
      urlInput.focus({ preventScroll: true });
      return;
    }
    // Save current values first (validates the URL) so the panel always shows
    // the stored state that matches the tested connection.
    const savedOk = await saveNow({ announce: false });
    if (!savedOk) return;
    busy = true;
    updateButtons();
    setStatus('busy', 'Probando conexión…');
    let result;
    try {
      result = await probeSheetConnection(rawUrl);
    } catch (err) {
      result = { ok: false, error: err && err.message ? err.message : SHEET_MESSAGES.offline };
    }
    busy = false;
    updateButtons();
    if (result.ok) {
      setStatus('ok', 'Guardado. Conexión correcta.');
      showFeedback('ok', 'Conexión correcta', result.message);
    } else {
      setStatus('error', result.error);
      showFeedback('error', 'No se pudo conectar', result.error);
    }
  }

  async function handleRetry() {
    if (busy) return;
    busy = true;
    updateButtons();
    setStatus('busy', 'Reintentando envíos pendientes…');
    let result;
    try {
      result = await retryPendingSheetJobs();
    } catch (err) {
      result = { attempted: 0, sent: 0, failed: 0, remaining: 0, lastError: err && err.message ? err.message : '' };
    }
    busy = false;
    updateButtons();
    await refreshQueue();
    if (result.attempted === 0 && result.remaining === 0) {
      setStatus('ok', 'Guardado. Sin pendientes.');
      showFeedback('ok', 'Sin envíos pendientes', 'No hay proyectos en cola para reintentar.');
    } else if (result.remaining === 0) {
      setStatus('ok', 'Guardado. Sin pendientes.');
      showFeedback('ok', 'Envíos completados', `${result.sent} ${result.sent === 1 ? 'envío completado' : 'envíos completados'} correctamente.`);
    } else if (result.attempted === 0) {
      setStatus('error', result.lastError || SHEET_MESSAGES.notConfigured);
      showFeedback('error', 'No se pudo reintentar', result.lastError || SHEET_MESSAGES.notConfigured);
    } else {
      const text = `${result.sent} ${result.sent === 1 ? 'enviado' : 'enviados'}, ${result.remaining} ${result.remaining === 1 ? 'pendiente' : 'pendientes'}.${result.lastError ? ` ${result.lastError}` : ''}`;
      setStatus('warn', 'Quedan envíos pendientes.');
      showFeedback('warn', 'Quedan envíos pendientes', text);
    }
  }

  for (const control of [urlInput, tokenInput]) {
    control.addEventListener('input', () => {
      setStatus('warn', 'Cambios sin guardar…');
    });
  }

  async function loadInitial() {
    const settings = await loadSheetSettings();
    currentSettings = settings;
    urlInput.value = settings.url;
    tokenInput.value = settings.token;
    setConfigState(settings);
    setStatus('', settings.url || settings.token ? 'Guardado.' : 'Sin configurar.');
    await refreshQueue();
  }

  updateButtons();
  loadInitial();

  return {
    element: root,
    refreshQueue,
    currentSettings: () => ({ ...currentSettings }),
  };
}
