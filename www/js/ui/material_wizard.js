// "Nuevo material" wizard: full-screen 3-step process that replaces the old
// one-screen "Agregar material" dialog of Materiales de Exactus.
//   Step 1 — "Elige un material parecido": searchable compact list of every
//            catalog material (seed + user-created, hidden included). Picking
//            one shows the recommendations derived from it (purchase unit,
//            magnitude SF/LF, calculation mode, surface roles where it is
//            used, waste, rounding and packaging type). Name and price are
//            never copied from the base material.
//   Step 2 — "Datos y empaque" (ui/material_wizard_step2.js): identity
//            (standard/generic notice, Nombre *, Marca, Descripción), purchase
//            unit (common English units or custom), magnitude SF/LF always
//            visible with the packaging fields of the mode, mode cards with
//            live formulas (only modes compatible with the magnitude),
//            surface roles (Superficies donde se usa), waste (%) and cost
//            (fixed "$" prefix, USD only, 0.00 or empty = "Sin cotizar").
//   Step 3 — "Revisar y guardar": readable summary, note "Material estándar
//            de la app", buttons Atrás / Guardar material / Cancelar.
// Nothing is written to storage before "Guardar material": only then the new
// id is created, storage.js saveMaterial() persists it and the wizard closes
// so the host (ui/materials_screen.js) reloads the table and announces it.
// Cancelar / Escape / browser Back mid-way discard everything (confirmation
// when there is already data). While open, a history sentinel entry is pushed
// so Back is intercepted without leaving the /materials route.
// Pure recommendations, formulas and draft validation live in
// data/material_wizard_model.js. SF = sq ft and LF = ft are the engine's
// canonical units: the wizard reads/writes them as plain numbers.

import { el, replaceContent } from '../core/dom.js';
import { DEFAULT_UNIT_SYSTEM } from '../core/units.js';
import { roleLabel } from '../core/roles.js';
import { listMaterials, saveMaterial } from '../storage/storage.js';
import {
  FRAMING_APPROX_NOTE,
  isFramingMaterialPreset,
  modeLabel,
  searchMaterialPresets,
  validateMaterialPreset,
  yieldLabel,
} from '../data/material_presets.js';
import {
  ALL_ROLES_TEXT,
  COMMON_UNITS,
  CUSTOM_UNIT,
  STANDARD_MATERIAL_NOTE,
  WIZARD_STEPS,
  WIZARD_STEP_COUNT,
  coverageMagnitudeFor,
  defaultParamState,
  deriveRecommendations,
  formatTrim,
  magnitudesDescription,
  matchCommonUnit,
  paramStateFromConfig,
  presetMermaText,
  presetSummary,
  validateDraft,
} from '../data/material_wizard_model.js';
import { badge, button, emptyState, flash } from './components.js';
import { confirmDialog } from './dialogs.js';
import { icon } from './icons.js';
import { isModalOpen } from './modal.js';
import { stepHeader } from './material_wizard_fields.js';
import { createWizardStep2 } from './material_wizard_step2.js';

function errorText(err, fallback = 'Error inesperado.') {
  return err && err.message ? err.message : fallback;
}

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const DISCARD_MESSAGE = 'Se descartarán los datos de este nuevo material y no se guardará nada en Materiales de Exactus.';

let activeInstance = null;

export function openMaterialWizard({ onSaved = null, onClose = null, unitSystem = DEFAULT_UNIT_SYSTEM } = {}) {
  if (activeInstance) activeInstance.discard();

  let open = true;
  let saving = false;
  let closing = false;
  let previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let presets = [];
  let loading = true;
  let loadError = null;
  let ctx1 = null;
  let ctx2 = null;
  let ctx3 = null;
  const refs = { nextBtn: null, saveBtn: null, backBtn: null, cancelBtn: null };
  let api = null;

  const state = {
    step: 1,
    baseId: null,
    appliedBaseId: null,
    query: '',
    name: '',
    brand: '',
    description: '',
    unitChoice: COMMON_UNITS[0],
    customUnit: '',
    framing: false,
    magnitudes: ['area'],
    mode: 'coverage',
    roles: [],
    params: defaultParamState(),
    merma: '0',
    price: '',
    recommended: null,
  };

  // --- History sentinel (browser Back) ------------------------------------------------

  const historyToken = `mw-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  let historyArmed = false;
  let internalBack = false;

  function armHistory() {
    if (historyArmed) return;
    try {
      const baseState = window.history.state && typeof window.history.state === 'object' ? window.history.state : {};
      window.history.pushState({ ...baseState, materialWizard: historyToken }, '', window.location.href);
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

  function askDiscard() {
    closing = true;
    confirmDialog({
      title: 'Descartar nuevo material',
      message: DISCARD_MESSAGE,
      confirmLabel: 'Descartar',
      cancelLabel: 'Seguir aquí',
      tone: 'danger',
      onConfirm: async () => {},
    }).then((confirmed) => {
      closing = false;
      if (confirmed && open) finishClose();
    }).catch(() => { closing = false; });
  }

  function handlePopState() {
    if (internalBack) {
      internalBack = false;
      return;
    }
    if (!open || !historyArmed) return;
    // The sentinel entry was popped: the user pressed Back during the wizard.
    historyArmed = false;
    if (closing) return;
    if (!hasData()) {
      finishClose({ fromPop: true });
      return;
    }
    closing = true;
    confirmDialog({
      title: 'Descartar nuevo material',
      message: DISCARD_MESSAGE,
      confirmLabel: 'Descartar',
      cancelLabel: 'Seguir aquí',
      tone: 'danger',
      onConfirm: async () => {},
    }).then((confirmed) => {
      closing = false;
      if (!open) return;
      if (confirmed) finishClose({ fromPop: true });
      else armHistory();
    }).catch(() => {
      closing = false;
      if (open) armHistory();
    });
  }

  function handleHashChange() {
    if (!open) return;
    // Another route replaced the screen underneath: never leave a stale wizard.
    finishClose({ fromPop: true, silent: true });
  }

  // --- DOM skeleton --------------------------------------------------------------------

  const headHost = el('header', { class: 'mw-head', 'data-mw-head': '' });
  const bodyEl = el('main', { class: 'mw-body', id: 'mw-body' });
  const footEl = el('footer', { class: 'mw-foot', 'data-mw-foot': '' });
  const root = el('section', {
    class: 'mw-root',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': 'mw-title',
    tabindex: '-1',
    'data-material-wizard': '',
  }, headHost, bodyEl, footEl);

  // --- Shared helpers ------------------------------------------------------------------

  function hasData() {
    return Boolean(
      state.baseId || state.name.trim() || state.brand.trim() || state.description.trim()
      || state.customUnit.trim() || state.price.trim() || state.step > 1,
    );
  }

  function renderHeader() {
    const stepInfo = WIZARD_STEPS[state.step - 1] || WIZARD_STEPS[0];
    const progress = el('div', {
      class: 'mw-progress',
      role: 'progressbar',
      'aria-valuemin': '1',
      'aria-valuemax': String(WIZARD_STEP_COUNT),
      'aria-valuenow': String(state.step),
      'aria-valuetext': `Paso ${state.step} de ${WIZARD_STEP_COUNT}: ${stepInfo.title}`,
      'data-mw-progress': '',
    },
    el('div', { class: 'mw-progress__top' },
      el('span', { class: 'mw-progress__count', 'data-mw-step-count': '' }, `Paso ${state.step} de ${WIZARD_STEP_COUNT}`),
      el('span', { class: 'mw-progress__name' }, stepInfo.title)),
    el('div', { class: 'mw-progress__bar', 'aria-hidden': 'true' },
      WIZARD_STEPS.map((item) => el('span', {
        class: item.number < state.step
          ? 'mw-progress__seg mw-progress__seg--done'
          : (item.number === state.step ? 'mw-progress__seg mw-progress__seg--current' : 'mw-progress__seg'),
        'data-mw-progress-seg': item.number,
      }))));
    replaceContent(headHost, el('div', { class: 'mw-head__inner' },
      el('div', { class: 'mw-head__titles' },
        el('span', { class: 'kicker' }, 'Materiales de Exactus'),
        el('h1', { class: 'mw-title', id: 'mw-title' }, 'Nuevo material')),
      progress));
  }

  function renderFooter() {
    const cancelBtn = button({ label: 'Cancelar', variant: 'secondary', onClick: () => { requestCancel(); } });
    cancelBtn.dataset.mwAction = 'cancel';
    cancelBtn.dataset.tip = 'Cancelar — descarta el nuevo material y vuelve a la lista; no se guarda nada.';
    refs.cancelBtn = cancelBtn;
    const right = [];
    if (state.step > 1) {
      const backBtn = button({
        label: 'Atrás', iconName: 'arrow-left', variant: 'secondary', onClick: () => { handleBack(); },
      });
      backBtn.dataset.mwAction = 'back';
      backBtn.dataset.tip = 'Atrás — vuelve al paso anterior sin perder lo escrito.';
      refs.backBtn = backBtn;
      right.push(backBtn);
    } else {
      refs.backBtn = null;
    }
    if (state.step < WIZARD_STEP_COUNT) {
      const nextEnabled = state.step > 1 || Boolean(state.baseId);
      const nextBtn = button({
        label: 'Siguiente',
        iconAfter: 'chevron-right',
        variant: 'primary',
        disabled: !nextEnabled,
        onClick: () => { handleNext(); },
      });
      nextBtn.dataset.mwAction = 'next';
      nextBtn.dataset.tip = state.step === 1
        ? (nextEnabled
          ? 'Siguiente — muestra las recomendaciones del material parecido y pasa a los datos del material.'
          : 'Siguiente — elige primero un material parecido de la lista.')
        : 'Siguiente — valida los campos del paso y continúa.';
      refs.nextBtn = nextBtn;
      refs.saveBtn = null;
      right.push(nextBtn);
    } else {
      const saveBtn = button({
        label: 'Guardar material', iconName: 'check', variant: 'primary', onClick: () => { handleSave(); },
      });
      saveBtn.dataset.mwAction = 'save';
      saveBtn.dataset.tip = 'Guardar material — guarda el nuevo material en Materiales de Exactus; hasta ahora no se ha guardado nada.';
      refs.saveBtn = saveBtn;
      refs.nextBtn = null;
      right.push(saveBtn);
    }
    replaceContent(footEl, el('div', { class: 'mw-foot__inner' },
      el('div', { class: 'mw-foot__left' }, cancelBtn),
      el('div', { class: 'mw-foot__right' }, right)));
  }

  function setBody(node, { scrollTop = 0 } = {}) {
    replaceContent(bodyEl, el('div', { class: 'mw-body__inner' }, node));
    bodyEl.scrollTop = scrollTop;
  }

  function focusStepTitle() {
    const node = root.querySelector('[data-mw-step-title]');
    if (node && typeof node.focus === 'function') node.focus({ preventScroll: true });
  }

  function goStep(next, { keepScroll = false } = {}) {
    const scrollTop = keepScroll ? bodyEl.scrollTop : 0;
    state.step = Math.min(WIZARD_STEP_COUNT, Math.max(1, next));
    ctx1 = null;
    ctx2 = null;
    ctx3 = null;
    renderHeader();
    renderFooter();
    if (state.step === 1) renderStep1();
    else if (state.step === 2) renderStep2();
    else renderStep3();
    bodyEl.scrollTop = scrollTop;
    if (!keepScroll) focusStepTitle();
  }

  // --- Step 1: similar material + recommendations -------------------------------------

  async function loadBasePresets() {
    loading = true;
    loadError = null;
    refreshBaseList();
    try {
      const items = await listMaterials();
      // "Madera de estructura" (framing/manual) materials are catalog-only
      // and are never offered as a similar base material in the wizard.
      presets = (Array.isArray(items) ? items : []).filter((item) => !isFramingMaterialPreset(item));
    } catch (err) {
      console.error('[material_wizard] No se pudieron leer los materiales', err);
      presets = [];
      loadError = errorText(err, 'No se pudieron leer los materiales.');
    }
    loading = false;
    if (!open) return;
    refreshBaseList();
    updateRecoPanel();
  }

  function renderStep1() {
    const searchInput = el('input', {
      id: 'mw-base-search',
      type: 'search',
      class: 'input mw-search__input',
      placeholder: 'Buscar por nombre, unidad, magnitud, rendimiento, superficie o descripción',
      autocomplete: 'off',
      value: state.query,
      'aria-label': 'Buscar material parecido',
      'data-mw-base-search': '',
    });
    const countNode = el('p', { class: 'mw-pick-count', 'aria-live': 'polite', 'data-mw-base-count': '' });
    const listHost = el('div', { class: 'mw-pick-list', 'data-mw-base-list': '' });
    const recoHost = el('div', { class: 'mw-reco__host', 'data-mw-reco-host': '' });
    const pane = el('section', { class: 'mw-pick-pane', 'aria-label': 'Materiales existentes' },
      el('div', { class: 'mw-search' },
        el('span', { class: 'mw-search__icon', 'aria-hidden': 'true' }, icon('search', 18)),
        searchInput),
      countNode,
      listHost);
    const recoPanel = el('aside', {
      class: 'mw-reco',
      'aria-label': 'Recomendaciones del material parecido',
      'aria-live': 'polite',
      'data-mw-reco': '',
    }, recoHost);
    const step = el('div', { class: 'mw-step mw-step--pick', 'data-mw-step': '1' },
      stepHeader(1, WIZARD_STEPS[0].title,
        'Elige el material del catálogo que más se parezca al nuevo. Usaremos sus datos para recomendarte la unidad de compra, las magnitudes (Área, Longitud, Volumen o Unidad), el modo de cálculo y las superficies donde se usa. No se copian su nombre ni su precio.'),
      el('div', { class: 'mw-pick-layout' }, pane, recoPanel));

    searchInput.addEventListener('input', () => {
      state.query = searchInput.value;
      refreshBaseList();
    });
    listHost.addEventListener('change', (event) => {
      const target = event.target;
      const input = target && typeof target.closest === 'function' ? target.closest('input[name="mw-base"]') : null;
      if (input) selectBase(input.value);
    });
    ctx1 = { searchInput, countNode, listHost, recoHost };
    setBody(step);
    refreshBaseList();
    updateRecoPanel();
  }

  function refreshBaseList() {
    if (!ctx1) return;
    if (loading) {
      replaceContent(ctx1.listHost, el('p', { class: 'mw-loading', role: 'status' }, 'Cargando materiales…'));
      ctx1.countNode.textContent = '';
      return;
    }
    if (loadError) {
      const retry = button({ label: 'Reintentar', variant: 'secondary', onClick: () => { loadBasePresets(); } });
      replaceContent(ctx1.listHost, flash({
        tone: 'error', title: 'No se pudieron leer los materiales', text: loadError, action: retry,
      }));
      ctx1.countNode.textContent = '';
      return;
    }
    const filtered = searchMaterialPresets(presets, state.query);
    ctx1.countNode.textContent = `Mostrando ${filtered.length} de ${presets.length} ${presets.length === 1 ? 'material' : 'materiales'}`;
    if (!filtered.length) {
      replaceContent(ctx1.listHost, emptyState({
        iconName: 'search',
        title: 'Sin resultados',
        text: presets.length
          ? 'Ningún material coincide con la búsqueda. Prueba con otro nombre, unidad, magnitud, rendimiento, superficie o descripción.'
          : 'Aún no hay materiales en el catálogo de Materiales de Exactus.',
      }));
      return;
    }
    const grid = el('div', { class: 'mw-pick-grid', role: 'radiogroup', 'aria-label': 'Materiales parecidos' });
    for (const preset of filtered) grid.appendChild(buildBaseCard(preset));
    replaceContent(ctx1.listHost, grid);
  }

  function buildBaseCard(preset) {
    const input = el('input', { type: 'radio', name: 'mw-base', class: 'mw-pick__input', value: preset.id });
    input.checked = state.baseId === preset.id;
    return el('label', { class: 'mw-pick', 'data-mw-base-id': preset.id },
      input,
      el('span', { class: 'mw-pick__top' },
        el('span', { class: 'mw-pick__name' }, preset.name),
        preset.brand ? el('span', { class: 'mw-pick__brand' }, `· ${preset.brand}`) : null,
        preset.hidden === true ? badge({ label: 'Oculto', tone: 'neutral' }) : null),
      el('span', { class: 'mw-pick__meta' },
        el('span', { class: 'mw-pick__unit' }, preset.unit),
        el('span', { class: 'mw-pick__sep', 'aria-hidden': 'true' }, '·'),
        el('span', { class: 'mw-pick__summary' }, presetSummary(preset)),
        el('span', { class: 'mw-pick__sep', 'aria-hidden': 'true' }, '·'),
        el('span', {}, `Merma ${presetMermaText(preset)}`)),
      el('span', { class: 'mw-pick__check', 'aria-hidden': 'true' }, icon('check', 16)));
  }

  function updateRecoPanel() {
    if (!ctx1) return;
    const base = state.baseId ? presets.find((item) => item.id === state.baseId) : null;
    if (!base) {
      delete ctx1.recoHost.dataset.mwRecoBase;
      replaceContent(ctx1.recoHost, el('div', { class: 'mw-reco__empty' },
        el('span', { class: 'mw-reco__empty-icon', 'aria-hidden': 'true' }, icon('info', 20)),
        el('p', {}, 'Elige un material parecido de la lista para ver las recomendaciones de unidad de compra, magnitudes (Área, Longitud, Volumen o Unidad), modo de cálculo, superficies donde se usa, merma, redondeo y tipo de empaque.')));
      return;
    }
    const rec = deriveRecommendations(base);
    if (!rec) {
      delete ctx1.recoHost.dataset.mwRecoBase;
      replaceContent(ctx1.recoHost, el('div', { class: 'mw-reco__empty' },
        el('span', { class: 'mw-reco__empty-icon', 'aria-hidden': 'true' }, icon('info', 20)),
        el('p', {}, 'Este material es de receta manual (sin cálculo desde el dibujo): elige otro material parecido.')));
      return;
    }
    const row = (key, label, value) => el('div', { class: 'mw-reco__row', 'data-mw-reco-row': key },
      el('dt', { class: 'mw-reco__label' }, label),
      el('dd', { class: 'mw-reco__value' }, value));
    const labels = rec.roles.map((id) => roleLabel(id)).filter(Boolean);
    const rolesValue = labels.length
      ? el('div', { class: 'mw-reco__chips' }, labels.map((label) => el('span', { class: 'preset-chip' }, label)))
      : el('span', {}, ALL_ROLES_TEXT);
    ctx1.recoHost.dataset.mwRecoBase = base.id;
    replaceContent(ctx1.recoHost,
      el('h3', { class: 'mw-reco__title' }, `Recomendaciones de «${base.name}»`),
      el('p', { class: 'mw-reco__hint' }, 'Podrás cambiarlas en el paso 2. No se copian su nombre ni su precio.'),
      el('dl', { class: 'mw-reco__list' },
        row('unit', 'Unidad de compra', rec.unit),
        row('magnitude', 'Magnitudes', magnitudesDescription(rec.magnitudes)),
        row('packaging', 'Tipo de empaque', rec.packaging),
        row('mode', 'Modo de cálculo', modeLabel(rec.mode)),
        el('div', { class: 'mw-reco__row', 'data-mw-reco-row': 'roles' },
          el('dt', { class: 'mw-reco__label' }, 'Superficies donde se usa'),
          el('dd', { class: 'mw-reco__value' }, rolesValue)),
        row('merma', 'Merma', `${formatTrim(rec.mermaPct, 4)} %`),
        row('rounding', 'Redondeo', rec.roundingLabel)));
  }

  function selectBase(id) {
    state.baseId = id;
    if (refs.nextBtn) {
      refs.nextBtn.disabled = !state.baseId;
      refs.nextBtn.dataset.tip = state.baseId
        ? 'Siguiente — muestra las recomendaciones del material parecido y pasa a los datos del material.'
        : 'Siguiente — elige primero un material parecido de la lista.';
    }
    updateRecoPanel();
    if (ctx1 && window.innerWidth <= 980) {
      const rect = ctx1.recoHost.getBoundingClientRect();
      const bodyRect = bodyEl.getBoundingClientRect();
      if (rect.bottom > bodyRect.bottom - 8 || rect.top > bodyRect.bottom - 40) {
        ctx1.recoHost.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  function applyRecommendations(base) {
    const rec = deriveRecommendations(base);
    if (!rec) return;
    const common = matchCommonUnit(rec.unit);
    state.framing = false;
    state.magnitudes = rec.magnitudes.slice();
    state.mode = rec.mode;
    state.unitChoice = common || CUSTOM_UNIT;
    state.customUnit = common ? '' : rec.unit;
    state.params = paramStateFromConfig(rec.config, coverageMagnitudeFor(rec.magnitudes));
    state.merma = formatTrim(rec.mermaPct, 4);
    state.roles = rec.roles.slice();
    state.recommended = {
      baseId: rec.baseId, baseName: rec.baseName, mode: rec.mode, magnitudes: rec.magnitudes.slice(),
    };
    state.appliedBaseId = base.id;
  }

  // --- Step 2: data & packaging (ui/material_wizard_step2.js) ---------------------------

  function mountStepNode(node, { focusSelector = null, preserveScroll = false } = {}) {
    const scrollTop = preserveScroll ? bodyEl.scrollTop : 0;
    setBody(node, { scrollTop });
    if (focusSelector) {
      const target = node.querySelector(focusSelector);
      if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
    }
  }

  function renderStep2() {
    ctx2 = createWizardStep2({ state, mount: mountStepNode, unitSystem });
  }

  // --- Step 3: review & save -----------------------------------------------------------

  function reviewRow(key, label, content) {
    return el('div', { class: 'mw-review__row', 'data-mw-review-row': key },
      el('dt', { class: 'mw-review__label' }, label),
      el('dd', { class: 'mw-review__value' }, content));
  }

  function renderStep3() {
    const result = validateDraft(state);
    if (!result.ok || !result.preview) {
      goStep(2);
      if (ctx2) ctx2.showErrors(result.errors || {});
      return;
    }
    const preview = result.preview;
    state.preview = preview;
    const errorHost = el('div', { class: 'mw-review__error', 'aria-live': 'assertive', 'data-mw-save-error': '' });

    const nameContent = el('span', { class: 'mw-review__name' },
      el('span', {}, preview.name),
      preview.brand ? el('span', { class: 'mw-review__brand', 'data-mw-review-brand': '' }, `· ${preview.brand}`) : null);
    const descriptionContent = preview.description
      ? el('span', {}, preview.description)
      : el('span', { class: 'mw-review__muted' }, 'Sin descripción');
    const priceContent = preview.unitPrice === null
      ? el('span', { class: 'mw-review__price mw-review__price--muted', 'data-mw-review-price': '', 'data-price-state': 'unpriced' }, preview.priceDisplay)
      : el('span', { class: 'mw-review__price', 'data-mw-review-price': '', 'data-price-state': 'priced' }, preview.priceDisplay);
    const modeContent = el('div', { class: 'mw-review__mode-block' },
      el('span', { class: 'mw-review__mode', 'data-mw-review-mode': '' }, preview.modeLabel),
      el('span', { class: 'mw-review__formula', 'data-mw-review-formula': '' }, preview.formula));
    const magnitudeChips = (preview.magnitudeChips || []).map((label) => el('span', { class: 'preset-chip' }, label));
    if (preview.framing) {
      magnitudeChips.push(el('span', { class: 'preset-chip preset-chip--framing' }, 'Madera de estructura'));
    }
    const magnitudesContent = el('div', { class: 'mw-review__chips', 'data-mw-review-magnitudes': '' }, magnitudeChips);
    let rolesContent;
    if (preview.rolesLabels.length) {
      rolesContent = el('div', { class: 'mw-review__chips', 'data-mw-review-roles': '' },
        preview.rolesLabels.map((label) => el('span', { class: 'preset-chip' }, label)));
    } else if (preview.framing) {
      rolesContent = el('span', { class: 'mw-review__muted', 'data-mw-review-roles': 'none' }, '—');
    } else {
      rolesContent = el('span', { class: 'mw-review__muted', 'data-mw-review-roles': 'all' }, ALL_ROLES_TEXT);
    }

    const review = el('div', { class: 'mw-review', 'data-mw-review': '' },
      el('section', { class: 'mw-review__section' },
        el('h3', { class: 'mw-review__title' }, 'Identificación'),
        el('dl', { class: 'mw-review__rows' },
          reviewRow('name', 'Nombre', nameContent),
          reviewRow('description', 'Descripción', descriptionContent))),
      el('section', { class: 'mw-review__section' },
        el('h3', { class: 'mw-review__title' }, 'Compra y rendimiento'),
        el('dl', { class: 'mw-review__rows' },
          reviewRow('unit', 'Unidad de compra', el('span', { 'data-mw-review-unit': '' }, preview.unit)),
          reviewRow(
            'coverage',
            preview.mode === 'coverage' ? yieldLabel(preview.unit) : (preview.framing ? 'Receta manual' : 'Empaque'),
            el('span', { 'data-mw-review-coverage': '' }, preview.coverageSummary),
          ),
          preview.framing
            ? reviewRow('yield', yieldLabel(preview.unit), el('span', { 'data-mw-review-yield': '' }, preview.yieldText))
            : null,
          reviewRow('magnitudes', 'Magnitudes', magnitudesContent),
          reviewRow('merma', 'Merma', el('span', { 'data-mw-review-merma': '' }, preview.mermaText)))),
      el('section', { class: 'mw-review__section' },
        el('h3', { class: 'mw-review__title' }, 'Cálculo'),
        el('dl', { class: 'mw-review__rows' },
          reviewRow('mode', 'Modo de cálculo', modeContent),
          reviewRow('roles', 'Superficies donde se usa', rolesContent))),
      el('section', { class: 'mw-review__section' },
        el('h3', { class: 'mw-review__title' }, 'Costo'),
        el('dl', { class: 'mw-review__rows' },
          reviewRow('price', 'Costo habitual', priceContent))));

    const stdNote = el('p', { class: 'mw-review__note', 'data-mw-review-note': '' },
      el('span', { class: 'mw-review__note-icon', 'aria-hidden': 'true' }, icon('info', 18)),
      el('span', {}, STANDARD_MATERIAL_NOTE));
    const saveNote = el('p', { class: 'mw-review__note' },
      el('span', { class: 'mw-review__note-icon', 'aria-hidden': 'true' }, icon('check', 18)),
      el('span', {}, 'El material todavía no se ha guardado: se agregará a Materiales de Exactus cuando pulses «Guardar material».'));

    const approxNote = preview.framing
      ? el('p', { class: 'approx-note mw-review__approx', 'data-mw-review-framing-note': '' }, FRAMING_APPROX_NOTE)
      : null;
    const step = el('div', { class: 'mw-step mw-step--review', 'data-mw-step': '3' },
      stepHeader(3, WIZARD_STEPS[2].title, 'Revisa los datos antes de guardar. Si algo no está bien, vuelve atrás para corregirlo.'),
      review,
      approxNote,
      stdNote,
      saveNote,
      errorHost);

    ctx3 = { errorHost };
    setBody(step);
  }

  // --- Navigation & save ---------------------------------------------------------------

  function handleNext() {
    if (saving) return;
    if (state.step === 1) {
      if (!state.baseId) return;
      const base = presets.find((item) => item.id === state.baseId);
      if (!base) return;
      if (state.appliedBaseId !== base.id) applyRecommendations(base);
      goStep(2);
      return;
    }
    if (state.step === 2) {
      if (ctx2) ctx2.sync();
      const result = validateDraft(state);
      if (!result.ok) {
        if (ctx2) ctx2.showErrors(result.errors);
        return;
      }
      goStep(3);
    }
  }

  function handleBack() {
    if (saving) return;
    if (state.step === 2) {
      if (ctx2) ctx2.sync();
      goStep(1);
      return;
    }
    if (state.step === 3) goStep(2);
  }

  function setBusy(flag) {
    if (refs.saveBtn) refs.saveBtn.disabled = flag;
    if (refs.backBtn) refs.backBtn.disabled = flag;
    if (refs.cancelBtn) refs.cancelBtn.disabled = flag;
  }

  async function handleSave() {
    if (saving) return;
    const check = validateDraft(state);
    if (!check.ok) {
      goStep(2);
      if (ctx2) ctx2.showErrors(check.errors);
      return;
    }
    // The new id is created here (validateMaterialPreset -> normalizeMaterialPreset
    // without id) and only now the material is written to storage.
    const validation = validateMaterialPreset(check.payload);
    if (!validation.ok || !validation.material) {
      goStep(2);
      if (ctx2) ctx2.showErrors(validation.errors || {});
      return;
    }
    saving = true;
    setBusy(true);
    try {
      const saved = await saveMaterial(validation.material);
      saving = false;
      finishClose({ saved });
    } catch (err) {
      console.error('[material_wizard] No se pudo guardar el material', err);
      saving = false;
      setBusy(false);
      if (ctx3 && ctx3.errorHost && ctx3.errorHost.isConnected) {
        replaceContent(ctx3.errorHost, flash({
          tone: 'error', title: 'No se pudo guardar el material', text: errorText(err),
        }));
        if (ctx3.errorHost.scrollIntoView) ctx3.errorHost.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  // --- Close, cancel & keyboard --------------------------------------------------------

  function cleanup() {
    document.removeEventListener('keydown', onKeydown, true);
    window.removeEventListener('popstate', handlePopState);
    window.removeEventListener('hashchange', handleHashChange);
  }

  function finishClose({ saved = null, fromPop = false, silent = false } = {}) {
    if (!open) return;
    open = false;
    cleanup();
    if (!fromPop) releaseHistory();
    if (root.isConnected) root.remove();
    ctx1 = null;
    ctx2 = null;
    ctx3 = null;
    refs.nextBtn = null;
    refs.saveBtn = null;
    refs.backBtn = null;
    refs.cancelBtn = null;
    if (activeInstance === api) activeInstance = null;
    const opener = previousFocus;
    previousFocus = null;
    if (saved) {
      if (typeof onSaved === 'function') {
        try {
          const pending = onSaved(saved);
          if (pending && typeof pending.catch === 'function') {
            pending.catch((err) => console.error('[material_wizard] Error al recargar el catálogo', err));
          }
        } catch (err) {
          console.error('[material_wizard] Error al recargar el catálogo', err);
        }
      }
    } else if (opener && opener.isConnected && !silent && typeof opener.focus === 'function') {
      opener.focus({ preventScroll: true });
    }
    if (typeof onClose === 'function') {
      try {
        onClose({ saved });
      } catch (err) {
        console.error('[material_wizard] Error en onClose', err);
      }
    }
  }

  function requestCancel() {
    if (!open || saving || closing) return;
    if (!hasData()) {
      finishClose();
      return;
    }
    askDiscard();
  }

  function focusableInRoot() {
    return Array.from(root.querySelectorAll(FOCUSABLE)).filter((node) => node.getClientRects().length > 0);
  }

  function onKeydown(event) {
    if (!open) return;
    // The confirmation dialog (ui/modal.js) is open: it owns Escape and Tab.
    if (isModalOpen()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      requestCancel();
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

  // --- Start ---------------------------------------------------------------------------

  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  document.body.appendChild(root);
  document.addEventListener('keydown', onKeydown, true);
  window.addEventListener('popstate', handlePopState);
  window.addEventListener('hashchange', handleHashChange);
  armHistory();
  goStep(1);
  loadBasePresets();

  api = {
    element: root,
    close: () => { requestCancel(); },
    discard: () => { finishClose({ silent: true }); },
  };
  activeInstance = api;
  return api;
}
