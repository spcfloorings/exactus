// PDF export flow (Phase 2 of the PDF plan): full-screen 3-step process that
// replaces the old export modal at every entry point (project header,
// "Exportar PDF" in the editor and in notes).
//   Step 1 — Alcance: "Proyecto completo" (default at every entry point) or
//            "Esta medición" picked from the project's measurement list.
//   Step 2 — Contenido y presentación: 4 presets + "Personalizado", fine
//            checkboxes with sub-options and disabled-with-reason rows, Papel
//            (Letter default / A4) and Diseño (Minimalista default / Elegante).
//            "Siguiente" validates that some applicable content exists.
//   Step 3 — Revisar y descargar: agreed summary, live counter, warning chips,
//            filename preview, "Vista previa" (in-screen viewer with "Volver a
//            las opciones") and "Descargar PDF" (blob download, busy state,
//            success flash with the filename). The generated PDF is reused
//            while the configuration signature does not change.
// The last selection is remembered in module scope for the session; opening
// always starts at "Proyecto completo". Esc / browser Back / "Volver" close
// without generating. No external resources; tokens only (css/screens/pdf_modal.css).

import { el, replaceContent } from '../core/dom.js';
import { findProject } from '../core/state.js';
import { formatCount } from '../core/format.js';
import { button, flash } from './components.js';
import { isModalOpen } from './modal.js';
import {
  configSignature,
  createSessionConfig,
  rememberExportSelection,
} from '../export/pdf_config.js';
import { buildPdfReportModel, hasReportContent } from '../export/pdf_sections.js';
import { generateProjectPdf } from '../export/pdf.js';
import {
  buildContentStep,
  buildReviewStep,
  buildScopeStep,
} from './pdf_export_steps.js';

const STEP_TITLES = ['Alcance', 'Contenido y presentación', 'Revisar y descargar'];
const STEP_COUNT = 3;

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

let activeInstance = null;

function setButtonLabel(node, text) {
  const label = node ? node.querySelector('.btn__label') : null;
  if (label) label.textContent = text;
}

// Browser download of the generated blob: <a download> + object URL + revoke.
function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function pageCountLabel(count) {
  const number = Math.max(1, Math.floor(Number(count) || 1));
  return `${formatCount(number)} ${number === 1 ? 'página' : 'páginas'}`;
}

function errorText(err) {
  return err && err.message ? err.message : 'Error inesperado. Inténtalo de nuevo.';
}

// Opens the export process for a project. Returns the flow handle or null
// when the project no longer exists.
export function openPdfExportModal(projectId) {
  const project = findProject(projectId);
  if (!project) return null;
  if (activeInstance) activeInstance.discard();

  let open = true;
  let busy = false;
  let step = 1;
  let config = createSessionConfig(project);
  let stepError = '';
  let previewOpen = false;
  let generated = null; // { signature, blob, url, filename, pageCount }
  let currentReview = null;
  let pendingFocusId = null;
  let previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let api = null;
  const refs = {
    closeBtn: null,
    backBtn: null,
    nextBtn: null,
    previewBtn: null,
    downloadBtn: null,
    optionsBtn: null,
  };
  const footerState = { canDownload: false };

  // --- History sentinel (browser Back closes the flow) ----------------------------

  const historyToken = `pf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  let historyArmed = false;
  let internalBack = false;

  function armHistory() {
    if (historyArmed) return;
    try {
      const baseState = window.history.state && typeof window.history.state === 'object' ? window.history.state : {};
      window.history.pushState({ ...baseState, pdfExport: historyToken }, '', window.location.href);
      historyArmed = true;
    } catch (err) {
      historyArmed = false;
    }
  }

  function releaseHistory() {
    if (!historyArmed) return;
    historyArmed = false;
    internalBack = true;
    try {
      window.history.back();
    } catch (err) {
      internalBack = false;
    }
  }

  function handlePopState() {
    if (internalBack) {
      internalBack = false;
      return;
    }
    if (!open || !historyArmed) return;
    historyArmed = false;
    if (busy) {
      armHistory();
      return;
    }
    finishClose({ fromPop: true });
  }

  function handleHashChange() {
    if (!open) return;
    finishClose({ fromPop: true });
  }

  // --- DOM skeleton -----------------------------------------------------------------

  const headHost = el('header', { class: 'pf-head', dataset: { pfHead: '' } });
  const bodyEl = el('main', { class: 'pf-body', id: 'pf-body' });
  const flashHost = el('div', { class: 'pf-flash', hidden: true, 'aria-live': 'polite', dataset: { pfFlash: '' } });
  const footHost = el('footer', { class: 'pf-foot', dataset: { pfFoot: '' } });
  const root = el('section', {
    class: 'pf-root',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': 'pf-title',
    tabindex: '-1',
    dataset: { pdfExport: '' },
  }, headHost, bodyEl, flashHost, footHost);

  function freshProject() {
    return findProject(projectId) || project;
  }

  // --- Header & footer ----------------------------------------------------------------

  function renderHeader() {
    const projectName = freshProject().name || 'Proyecto';
    refs.closeBtn = button({
      iconName: 'arrow-left',
      variant: 'ghost',
      className: 'pf-close',
      title: 'Volver',
      ariaLabel: 'Volver — cierra la exportación sin generar el archivo',
      onClick: () => { requestClose(); },
    });
    refs.closeBtn.dataset.pfAction = 'close';
    refs.closeBtn.disabled = busy;

    const progress = el('div', {
      class: 'pf-progress',
      role: 'progressbar',
      'aria-valuemin': '1',
      'aria-valuemax': String(STEP_COUNT),
      'aria-valuenow': String(step),
      'aria-valuetext': `Paso ${step} de ${STEP_COUNT}: ${STEP_TITLES[step - 1]}`,
      dataset: { pfProgress: '' },
    },
    el('div', { class: 'pf-progress__top' },
      el('span', { class: 'pf-progress__count', dataset: { pfStepCount: '' } }, `Paso ${step} de ${STEP_COUNT}`),
      el('span', { class: 'pf-progress__name' }, STEP_TITLES[step - 1])),
    el('div', { class: 'pf-progress__bar', 'aria-hidden': 'true' },
      [1, 2, 3].map((number) => el('span', {
        class: number < step
          ? 'pf-progress__seg pf-progress__seg--done'
          : (number === step ? 'pf-progress__seg pf-progress__seg--current' : 'pf-progress__seg'),
        dataset: { pfProgressSeg: number },
      }))));

    replaceContent(headHost, el('div', { class: 'pf-head__inner' },
      refs.closeBtn,
      el('div', { class: 'pf-head__titles' },
        el('span', { class: 'kicker' }, `Reporte PDF · ${projectName}`),
        el('h1', { class: 'pf-title', id: 'pf-title' }, 'Exportar PDF')),
      progress));
  }

  function makeFooterButton({ key, action, label, iconName = null, iconAfter = null, variant, onClick }) {
    const node = button({ label, iconName, iconAfter, variant, onClick });
    node.dataset.pfAction = action;
    refs[key] = node;
    return node;
  }

  function renderFooter() {
    refs.backBtn = null;
    refs.nextBtn = null;
    refs.previewBtn = null;
    refs.downloadBtn = null;
    refs.optionsBtn = null;

    const left = [];
    const right = [];

    if (previewOpen) {
      left.push(makeFooterButton({
        key: 'optionsBtn',
        action: 'options',
        label: 'Volver a las opciones',
        iconName: 'arrow-left',
        variant: 'secondary',
        onClick: () => { closePreview(); },
      }));
      right.push(makeFooterButton({
        key: 'downloadBtn',
        action: 'download',
        label: 'Descargar PDF',
        iconName: 'download',
        variant: 'primary',
        onClick: () => { handleDownload(); },
      }));
    } else {
      if (step > 1) {
        left.push(makeFooterButton({
          key: 'backBtn',
          action: 'back',
          label: 'Atrás',
          iconName: 'arrow-left',
          variant: 'secondary',
          onClick: () => { handleBack(); },
        }));
      }
      if (step < STEP_COUNT) {
        right.push(makeFooterButton({
          key: 'nextBtn',
          action: 'next',
          label: 'Siguiente',
          iconAfter: 'chevron-right',
          variant: 'primary',
          onClick: () => { handleNext(); },
        }));
      } else {
        right.push(makeFooterButton({
          key: 'previewBtn',
          action: 'preview',
          label: 'Vista previa',
          variant: 'secondary',
          onClick: () => { handlePreview(); },
        }));
        right.push(makeFooterButton({
          key: 'downloadBtn',
          action: 'download',
          label: 'Descargar PDF',
          iconName: 'download',
          variant: 'primary',
          onClick: () => { handleDownload(); },
        }));
      }
    }

    replaceContent(footHost, el('div', { class: 'pf-foot__inner' },
      el('div', { class: 'pf-foot__left' }, left),
      el('div', { class: 'pf-foot__right' }, right)));
    refreshFooterState();
  }

  function refreshFooterState() {
    if (refs.closeBtn) refs.closeBtn.disabled = busy;
    if (refs.backBtn) refs.backBtn.disabled = busy;
    if (refs.nextBtn) refs.nextBtn.disabled = busy;
    if (refs.optionsBtn) refs.optionsBtn.disabled = busy;
    const canDownload = footerState.canDownload !== false;
    if (refs.previewBtn) {
      refs.previewBtn.disabled = busy || !canDownload;
      setButtonLabel(refs.previewBtn, busy ? 'Generando PDF…' : 'Vista previa');
    }
    if (refs.downloadBtn) {
      refs.downloadBtn.disabled = busy || !canDownload;
      setButtonLabel(refs.downloadBtn, busy ? 'Generando PDF…' : 'Descargar PDF');
      if (!canDownload && !busy) {
        refs.downloadBtn.dataset.tip = 'Sin contenido aplicable: vuelve a «Atrás» y marca alguna sección.';
      }
    }
  }

  function setBusy(flag) {
    busy = flag;
    root.setAttribute('aria-busy', flag ? 'true' : 'false');
    refreshFooterState();
  }

  // --- Status flash ---------------------------------------------------------------------

  function clearFlash() {
    flashHost.hidden = true;
    replaceContent(flashHost);
  }

  function showFlash(content) {
    flashHost.hidden = false;
    replaceContent(flashHost, el('div', { class: 'pf-flash__inner' }, content));
  }

  function showError(message) {
    showFlash(flash({
      tone: 'error',
      title: 'No se pudo generar el PDF',
      text: message || 'Error inesperado. Inténtalo de nuevo.',
    }));
  }

  function showSuccess(message) {
    showFlash(flash({ tone: 'ok', title: 'PDF listo', text: message }));
  }

  // --- Steps ----------------------------------------------------------------------------

  function focusStepTitle() {
    const node = root.querySelector('[data-pf-step-title]');
    if (node && typeof node.focus === 'function') node.focus({ preventScroll: true });
  }

  function applyPendingFocus() {
    if (!pendingFocusId) return;
    const id = pendingFocusId;
    pendingFocusId = null;
    const target = root.querySelector(`[id="${id}"]`);
    if (target && typeof target.focus === 'function' && !target.disabled) {
      target.focus({ preventScroll: true });
    }
  }

  function buildViewer() {
    const rec = generated;
    return el('div', { class: 'pf-step pf-step--viewer', dataset: { pfStep: '3' } },
      el('header', { class: 'pf-step__head' },
        el('h2', { class: 'pf-step__title', tabindex: '-1', dataset: { pfStepTitle: '' } }, 'Vista previa del PDF'),
        el('p', { class: 'pf-step__lead' }, rec
          ? `${rec.filename} · ${pageCountLabel(rec.pageCount)}. El archivo se generó en este dispositivo; puedes descargarlo o volver a las opciones.`
          : '')),
      el('div', { class: 'pf-viewer', dataset: { pfViewer: '' } },
        el('iframe', {
          class: 'pf-viewer__frame',
          title: 'Vista previa del PDF',
          src: rec && rec.url ? `${rec.url}#view=FitH` : 'about:blank',
        })));
  }

  function renderStep({ preserveScroll = false } = {}) {
    const scrollTop = preserveScroll ? bodyEl.scrollTop : 0;
    const fresh = freshProject();
    currentReview = null;
    footerState.canDownload = false;
    let inner;
    if (step === 1) {
      const built = buildScopeStep({ project: fresh, config, onChange: handleConfigChange });
      inner = built.node;
    } else if (step === 2) {
      const built = buildContentStep({ project: fresh, config, error: stepError, onChange: handleConfigChange });
      inner = built.node;
    } else if (previewOpen) {
      footerState.canDownload = true;
      inner = buildViewer();
    } else {
      const review = buildReviewStep({ project: fresh, config, now: new Date() });
      currentReview = review;
      footerState.canDownload = review.hasContent === true;
      inner = review.node;
    }
    replaceContent(bodyEl, el('div', {
      class: inner.classList && inner.classList.contains('pf-step--viewer')
        ? 'pf-body__inner pf-body__inner--viewer'
        : 'pf-body__inner',
    }, inner));
    bodyEl.scrollTop = scrollTop;
    applyPendingFocus();
  }

  function goStep(next) {
    if (busy) return;
    previewOpen = false;
    step = Math.min(STEP_COUNT, Math.max(1, next));
    stepError = '';
    pendingFocusId = null;
    renderHeader();
    renderStep();
    renderFooter();
    bodyEl.scrollTop = 0;
    focusStepTitle();
  }

  function renderCurrent({ preserveScroll = false } = {}) {
    renderStep({ preserveScroll });
    renderFooter();
  }

  // --- Config changes & PDF cache -------------------------------------------------------

  function invalidateGenerated() {
    if (generated && generated.url) URL.revokeObjectURL(generated.url);
    generated = null;
  }

  function handleConfigChange(nextConfig, focusId) {
    if (!open || busy) return;
    config = nextConfig;
    stepError = '';
    rememberExportSelection(config);
    invalidateGenerated();
    clearFlash();
    pendingFocusId = focusId || null;
    renderCurrent({ preserveScroll: true });
  }

  function createGenerated(fresh, signature) {
    const result = generateProjectPdf(fresh, config);
    if (generated && generated.url) URL.revokeObjectURL(generated.url);
    generated = {
      signature,
      blob: result.blob,
      url: URL.createObjectURL(result.blob),
      filename: result.filename,
      pageCount: result.pageCount,
    };
    return generated;
  }

  function ensureGenerated() {
    const signature = configSignature(config);
    if (generated && generated.signature === signature) return generated;
    return createGenerated(freshProject(), signature);
  }

  // --- Navigation -------------------------------------------------------------------------

  function handleNext() {
    if (busy) return;
    if (step === 1) {
      goStep(2);
      return;
    }
    if (step === 2) {
      const fresh = freshProject();
      const model = buildPdfReportModel({
        project: fresh,
        config,
        planImages: null,
        now: new Date(),
      });
      if (!hasReportContent(model)) {
        stepError = 'Marca al menos una sección con contenido aplicable al alcance elegido (por ejemplo, «Datos del proyecto» o «Costos y totales»).';
        renderStep({ preserveScroll: true });
        const alert = bodyEl.querySelector('[data-pf-step-error]');
        if (alert && typeof alert.scrollIntoView === 'function') {
          alert.scrollIntoView({ block: 'nearest' });
        }
        return;
      }
      goStep(3);
    }
  }

  function handleBack() {
    if (busy) return;
    if (previewOpen) {
      closePreview();
      return;
    }
    if (step > 1) goStep(step - 1);
  }

  function closePreview() {
    if (busy) return;
    previewOpen = false;
    clearFlash();
    renderCurrent();
    const title = root.querySelector('[data-pf-step-title]');
    if (title && typeof title.focus === 'function') title.focus({ preventScroll: true });
  }

  async function handlePreview() {
    if (busy || !footerState.canDownload) return;
    clearFlash();
    setBusy(true);
    try {
      // Yield once so the busy state paints before the synchronous PDF work.
      await new Promise((resolve) => setTimeout(resolve, 30));
      if (!open) return;
      ensureGenerated();
      previewOpen = true;
      renderStep();
      renderFooter();
      bodyEl.scrollTop = 0;
      const title = root.querySelector('[data-pf-step-title]');
      if (title && typeof title.focus === 'function') title.focus({ preventScroll: true });
    } catch (err) {
      console.error('[pdf] No se pudo generar la vista previa', err);
      if (open) showError(errorText(err));
    } finally {
      if (open) setBusy(false);
    }
  }

  async function handleDownload() {
    if (busy || !footerState.canDownload) return;
    clearFlash();
    setBusy(true);
    let message = '';
    let failure = '';
    try {
      await new Promise((resolve) => setTimeout(resolve, 30));
      if (!open) return;
      const rec = ensureGenerated();
      triggerBlobDownload(rec.blob, rec.filename);
      message = `${rec.filename} · ${pageCountLabel(rec.pageCount)}. Se descargó el archivo.`;
    } catch (err) {
      console.error('[pdf] No se pudo generar el PDF', err);
      failure = errorText(err);
    } finally {
      if (open) {
        setBusy(false);
        if (failure) showError(failure);
        else if (message) showSuccess(message);
      }
    }
  }

  // --- Close, escape & keyboard ------------------------------------------------------------

  function cleanup() {
    document.removeEventListener('keydown', onKeydown, true);
    window.removeEventListener('popstate', handlePopState);
    window.removeEventListener('hashchange', handleHashChange);
  }

  function finishClose({ fromPop = false } = {}) {
    if (!open) return;
    open = false;
    cleanup();
    rememberExportSelection(config);
    if (!fromPop) releaseHistory();
    if (root.isConnected) root.remove();
    invalidateGenerated();
    currentReview = null;
    refs.closeBtn = null;
    refs.backBtn = null;
    refs.nextBtn = null;
    refs.previewBtn = null;
    refs.downloadBtn = null;
    refs.optionsBtn = null;
    if (activeInstance === api) activeInstance = null;
    const opener = previousFocus;
    previousFocus = null;
    if (opener && opener.isConnected && typeof opener.focus === 'function') {
      opener.focus({ preventScroll: true });
    }
  }

  function requestClose() {
    if (!open || busy) return;
    finishClose();
  }

  function focusableInRoot() {
    return Array.from(root.querySelectorAll(FOCUSABLE))
      .filter((node) => node.getClientRects().length > 0);
  }

  function onKeydown(event) {
    if (!open) return;
    if (isModalOpen()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (busy) return;
      if (previewOpen) closePreview();
      else finishClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = focusableInRoot();
    if (!items.length) {
      event.preventDefault();
      root.focus();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (!root.contains(active)) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && (active === first || active === root)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  // --- Start ---------------------------------------------------------------------------------

  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  document.body.appendChild(root);
  document.addEventListener('keydown', onKeydown, true);
  window.addEventListener('popstate', handlePopState);
  window.addEventListener('hashchange', handleHashChange);
  armHistory();
  goStep(1);

  api = {
    element: root,
    close: () => { requestClose(); },
    discard: () => { finishClose(); },
  };
  activeInstance = api;
  return api;
}
