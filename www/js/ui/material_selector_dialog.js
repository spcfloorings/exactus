// Material dialogs of the Cálculos tab:
//  - openMaterialSelectorDialog(): adds a material to a realized calculation.
//    Steps inside ONE modal (no nested dialogs): search + pick a visible
//    global material compatible with the calculation (magnitudes + mode +
//    surface role, or magnitude + manual role) -> choose "Agregar tal cual" or "Personalizar" -> line form with
//    live preview. The global preconfiguration is read fresh from storage.js
//    and never modified here.
//  - openLineMaterialDialog(): customizes an existing material line from its
//    own snapshot (params, waste, rounding and price); saving only touches
//    that line of the project. All prices are fixed to "$" (USD).
// Both build DOM and call the host callbacks (editor line operations); the
// calcs tab owns announcements and persistence.
// baseContext() and buildPreviewNode() are also exported so the contextual
// right-panel configuration of a selected line (ui/calc_line_config.js) shows
// the same live preview without duplicating it; the dialogs here keep
// working exactly as before.

import { el, replaceContent } from '../core/dom.js';
import { subscribeRoles } from '../core/roles.js';
import { listMaterials } from '../storage/storage.js';
import {
  computeLineSubtotal,
  formatMoney,
  normalizeUnitPrice,
} from '../calc/costs.js';
import {
  estimateMaterialQuantity,
  formatExactWithUnit,
  formatPurchaseWithUnit,
  presetToLineInput,
} from '../calc/materials.js';
import {
  FRAMING_APPROX_NOTE,
  MATERIAL_MODES,
  MATERIAL_MODE_LABELS,
  isMaterialAvailableForCalc,
  isMaterialAvailableForManualCalc,
  presetYieldText,
  resolveRecipeParams,
  rolesDisplayText,
  searchMaterialPresets,
} from '../data/material_presets.js';
import { badge, button, emptyState, flash, formField } from './components.js';
import { icon } from './icons.js';
import { closeModal, openModal } from './modal.js';
import {
  createLineMaterialForm,
  describePresetConfig,
  kindOfCalc,
} from './material_form.js';

function errorText(err, fallback = 'Error inesperado.') {
  return err && err.message ? err.message : fallback;
}

export function baseContext(calcId, evaluation) {
  const available = Boolean(evaluation && evaluation.available);
  const total = evaluation ? Number(evaluation.total) : NaN;
  const baseValue = available && evaluation && evaluation.hasTotal && Number.isFinite(total) && total > 0 ? total : 0;
  return { available, baseValue };
}

function setModalTitle(modal, text) {
  const node = modal.dialog.querySelector('.modal__title');
  if (node) node.textContent = text;
}

function setModalActions(modal, nodes) {
  let footer = modal.dialog.querySelector('.modal__actions');
  if (!footer) {
    footer = el('footer', { class: 'modal__actions' });
    modal.dialog.appendChild(footer);
  }
  replaceContent(footer, nodes.filter(Boolean));
}

export function buildPreviewNode({ base, preview, mode, unit, magnitude = null }) {
  if (!preview || !preview.ok) {
    return el('p', { class: 'mat-preview__hint', 'data-mat-preview': 'pending' },
      'Completa los campos con valores válidos para ver la cantidad y el subtotal.');
  }
  const quantity = estimateMaterialQuantity({
    mode,
    params: preview.params,
    baseValue: base.baseValue,
    ...(magnitude ? { magnitude } : {}),
  });
  const unitPrice = normalizeUnitPrice(preview.unitPrice);
  const subtotal = unitPrice !== null ? computeLineSubtotal(quantity.purchase, unitPrice) : null;
  return el('div', { class: 'mat-preview__figures', 'data-mat-preview': 'ready' },
    el('div', { class: 'mat-preview__figure' },
      el('span', { class: 'mat-preview__label' }, 'Cantidad exacta'),
      el('span', { class: 'mat-preview__value', 'data-preview-exact': '' }, formatExactWithUnit(quantity.exact, unit))),
    el('div', { class: 'mat-preview__figure' },
      el('span', { class: 'mat-preview__label' }, 'Compra redondeada'),
      el('span', { class: 'mat-preview__value', 'data-preview-purchase': '' }, formatPurchaseWithUnit(quantity.purchase, unit))),
    el('div', { class: 'mat-preview__figure' },
      el('span', { class: 'mat-preview__label' }, 'Subtotal'),
      el('span', {
        class: subtotal === null ? 'mat-preview__value mat-preview__value--muted' : 'mat-preview__value',
        'data-preview-subtotal': '',
        'data-price-state': subtotal === null ? 'unpriced' : 'priced',
      }, subtotal === null ? 'Sin cotizar' : formatMoney(subtotal))));
}

function buildMaterialHead({ name, brand = '', description = '', mode, unit, calcLabel, unitPrice, framing = false, rolesText = '' }) {
  const chips = el('div', { class: 'mat-chips' });
  for (const item of description) {
    chips.appendChild(el('span', { class: 'mat-chip' },
      el('span', { class: 'mat-chip__label' }, `${item.label}: `),
      el('span', { class: 'mat-chip__value' }, item.value)));
  }
  const priceNode = unitPrice === null || unitPrice === undefined || !Number.isFinite(Number(unitPrice))
    ? badge({ label: 'Sin cotizar', tone: 'warn' })
    : el('span', { class: 'mat-choice__price' }, formatMoney(Number(unitPrice)));
  return el('div', { class: 'mat-choice__head' },
    el('div', { class: 'mat-choice__titles' },
      el('span', { class: 'mat-choice__name-row' },
        el('span', { class: 'mat-choice__name' }, name),
        brand ? el('span', { class: 'mat-choice__brand' }, `· ${brand}`) : null),
      description && typeof description === 'string' ? el('p', { class: 'mat-choice__desc' }, description) : null),
    el('div', { class: 'mat-choice__meta' },
      el('span', { class: 'badge badge--neutral' }, `Modo: ${MATERIAL_MODE_LABELS[mode] || mode}`),
      el('span', { class: 'mat-choice__unit' }, `Unidad: ${unit || 'unidad'}`),
      rolesText ? el('span', { class: 'mat-choice__unit', 'data-mat-choice-roles': '' }, `Superficies: ${rolesText}`) : null,
      el('span', { class: 'mat-choice__price-label' }, 'Precio: '),
      priceNode),
    el('p', { class: 'mat-choice__calc' }, `Cálculo: ${calcLabel}`),
    framing ? el('p', { class: 'approx-note mat-choice__approx', 'data-mat-choice-approx': '' }, FRAMING_APPROX_NOTE) : null,
    chips);
}

// --- Add material to a realized calculation -------------------------------------------

export function openMaterialSelectorDialog({
  calcId,
  calcLabel,
  evaluation = null,
  unitSystem,
  onOpenMaterials = null,
  onAdd = null,
  onAnnounce = null,
  manual = null,
} = {}) {
  const base = baseContext(calcId, evaluation);
  const manualContext = manual && typeof manual === 'object' && typeof manual.magnitude === 'string'
    ? manual
    : null;
  const isManual = Boolean(manualContext);
  const kind = isManual ? manualContext.magnitude : kindOfCalc(calcId);
  const searchId = 'mat-pick-search';
  let presets = [];
  let query = '';
  let loading = true;
  let loadError = null;
  let closed = false;
  let activeForm = null;
  let currentPreset = null;
  let errorHost = null;
  let listHost = null;
  let choiceHost = null;

  let offRoles = null;
  const modal = openModal({
    title: `Material para «${calcLabel}»`,
    body: el('p', { class: 'mat-dialog__loading' }, 'Cargando materiales…'),
    actions: [button({ label: 'Cancelar', variant: 'secondary', onClick: () => closeModal() })],
    size: 'lg',
    showClose: true,
    closeLabel: 'Cerrar',
    closeTip: 'Cerrar — descarta y cierra el diálogo.',
    onClose: () => {
      closed = true;
      if (offRoles) offRoles();
      offRoles = null;
    },
  });
  // A renamed/added/deleted role refreshes the compatible list and its role
  // labels while the pick step is open.
  offRoles = subscribeRoles(() => {
    if (closed) {
      if (offRoles) offRoles();
      offRoles = null;
      return;
    }
    if (!loading && !loadError && listHost) refreshPickList();
  });

  function announce(text, tone = 'ok') {
    if (typeof onAnnounce === 'function') onAnnounce({ tone, text });
  }

  function showError(message) {
    if (!errorHost || !errorHost.isConnected) return;
    replaceContent(errorHost, message ? flash({ tone: 'error', title: 'No se pudo guardar', text: message }) : null);
  }

  // --- Step 1: pick ---------------------------------------------------------------

  function isCompatible(preset) {
    if (isManual) {
      return base.available && isMaterialAvailableForManualCalc(preset, manualContext.magnitude, manualContext.role || '');
    }
    return base.available && isMaterialAvailableForCalc(preset, calcId, base.available);
  }

  function filteredPresets() {
    const compatible = presets.filter(isCompatible);
    return searchMaterialPresets(compatible, query);
  }

  function buildPresetRow(preset) {
    const price = preset.unitPrice === null
      ? badge({ label: 'Sin cotizar', tone: 'warn' })
      : el('span', { class: 'mat-pick__price' }, formatMoney(preset.unitPrice));
    const pickBtn = button({
      label: 'Elegir',
      iconName: 'check',
      variant: 'primary',
      className: 'mat-pick__btn',
      onClick: () => { selectPreset(preset); },
    });
    pickBtn.dataset.matPick = preset.id;
    pickBtn.dataset.tip = 'Elegir — elige este material para agregarlo al cálculo con sus parámetros actuales o personalizarlo.';
    const yieldText = presetYieldText(preset);
    return el('li', { class: 'mat-pick', 'data-preset-id': preset.id },
      el('div', { class: 'mat-pick__main' },
        el('span', { class: 'mat-pick__icon', 'aria-hidden': 'true' }, icon('tag', 20)),
        el('div', { class: 'mat-pick__titles' },
          el('div', { class: 'mat-pick__title-row' },
            el('span', { class: 'mat-pick__name' }, preset.name),
            preset.brand ? el('span', { class: 'mat-pick__brand' }, `· ${preset.brand}`) : null,
            el('span', { class: 'mat-pick__unit' }, `Unidad: ${preset.unit}`),
            price),
          preset.description ? el('p', { class: 'mat-pick__desc' }, preset.description) : null,
          preset.framing === true
            ? el('p', { class: 'approx-note mat-pick__approx', 'data-mat-pick-approx': '' }, FRAMING_APPROX_NOTE)
            : null,
          yieldText
            ? el('p', { class: 'mat-pick__desc mat-pick__yield', 'data-mat-pick-yield': '' },
              yieldText === 'Se pide al usar' ? 'Rinde: se pide al usar' : yieldText)
            : null,
          el('p', { class: 'mat-pick__desc mat-pick__roles', 'data-mat-pick-roles': '' },
            `Superficies: ${rolesDisplayText(preset)}`))),
      pickBtn);
  }

  function refreshPickList() {
    if (closed || !listHost || !listHost.isConnected) return;
    if (loading) {
      replaceContent(listHost, el('p', { class: 'mat-dialog__loading' }, 'Cargando materiales…'));
      return;
    }
    if (loadError) {
      const retry = button({
        label: 'Reintentar',
        variant: 'secondary',
        onClick: () => { loadPresets(); },
      });
      replaceContent(listHost, flash({ tone: 'error', title: 'No se pudieron leer los materiales', text: loadError, action: retry }));
      return;
    }
    const compatible = presets.filter(isCompatible);
    if (!compatible.length) {
      const manageBtn = button({
        label: 'Administrar materiales',
        iconName: 'sliders',
        variant: 'primary',
        onClick: () => { openManage(); },
      });
      manageBtn.dataset.matManage = 'empty';
      const box = emptyState({
        iconName: 'tag',
        title: 'Sin materiales compatibles',
        text: !base.available
          ? 'El cálculo no está disponible con el dibujo actual: no se le pueden agregar materiales hasta que vuelva a haber datos.'
          : (presets.length
            ? (isManual
              ? 'Ningún material visible es compatible con la magnitud y el rol de este cálculo manual. En Materiales de Exactus puedes crear uno o ajustar sus magnitudes, modo, superficies o visibilidad.'
              : 'Ningún material visible es compatible con este cálculo. En Materiales de Exactus puedes crear uno o ajustar sus magnitudes, modo, superficies o visibilidad.')
            : 'Aún no hay materiales en Materiales de Exactus. Crea el primero para usarlo en este cálculo.'),
        action: manageBtn,
      });
      box.dataset.matPickEmpty = 'none';
      replaceContent(listHost, box);
      return;
    }
    const filtered = filteredPresets();
    if (!filtered.length) {
      const box = emptyState({
        iconName: 'search',
        title: 'Sin resultados',
        text: 'Ningún material compatible coincide con la búsqueda.',
      });
      box.dataset.matPickEmpty = 'search';
      replaceContent(listHost, box);
      return;
    }
    const list = el('ul', { class: 'mat-pick-list', 'data-mat-pick-list': '' });
    for (const preset of filtered) list.appendChild(buildPresetRow(preset));
    replaceContent(listHost, list);
  }

  function loadPresets() {
    loading = true;
    loadError = null;
    if (listHost && listHost.isConnected) refreshPickList();
    listMaterials()
      .then((items) => { presets = items; })
      .catch((err) => {
        console.error('[materials] No se pudieron leer los materiales', err);
        presets = [];
        loadError = errorText(err, 'No se pudieron leer los materiales.');
      })
      .then(() => {
        loading = false;
        if (!closed) refreshPickList();
      });
  }

  function openManage() {
    closeModal();
    if (typeof onOpenMaterials === 'function') onOpenMaterials();
  }

  function renderPick() {
    activeForm = null;
    currentPreset = null;
    setModalTitle(modal, `Material para «${calcLabel}»`);
    const searchInput = el('input', {
      id: searchId,
      type: 'search',
      class: 'input mat-pick__search-input',
      placeholder: 'Buscar por nombre, unidad, magnitud, rendimiento, superficie o descripción',
      autocomplete: 'off',
      value: query,
      'aria-label': 'Buscar materiales compatibles',
      'data-mat-pick-search': '',
    });
    searchInput.addEventListener('input', () => {
      query = searchInput.value;
      refreshPickList();
    });
    const manageBtn = button({
      label: 'Administrar materiales',
      iconName: 'sliders',
      variant: 'ghost',
      onClick: () => { openManage(); },
    });
    manageBtn.dataset.matManage = 'open';
    manageBtn.dataset.tip = 'Administrar materiales — abre Materiales de Exactus para crear, editar, ocultar o borrar preconfiguraciones globales.';
    const searchField = formField({ label: 'Buscar material', control: searchInput, full: true });
    listHost = el('div', { class: 'mat-pick-host', 'data-mat-pick-host': '' });
    choiceHost = null;
    errorHost = null;
    replaceContent(modal.body,
      el('div', { class: 'mat-dialog', 'data-mat-dialog': 'pick' },
        el('div', { class: 'mat-dialog__search' }, searchField.wrap, manageBtn),
        listHost));
    setModalActions(modal, [
      button({ label: 'Cancelar', variant: 'secondary', onClick: () => closeModal() }),
    ]);
    refreshPickList();
    searchInput.focus();
  }

  // --- Step 2: "Tal cual" or "Personalizar" -----------------------------------------

  function selectPreset(preset) {
    currentPreset = preset;
    activeForm = null;
    if (isManual) {
      renderManualCustomize(preset);
      return;
    }
    setModalTitle(modal, `Material para «${calcLabel}»`);
    errorHost = el('div', { class: 'mat-dialog__error', 'aria-live': 'assertive' });
    const summary = buildMaterialHead({
      name: preset.name,
      brand: preset.brand || '',
      description: describePresetConfig(preset, unitSystem),
      mode: MATERIAL_MODES.includes(preset.config.mode) ? preset.config.mode : 'factor',
      unit: preset.unit,
      calcLabel,
      unitPrice: preset.unitPrice,
      framing: preset.framing === true,
      rolesText: rolesDisplayText(preset),
    });
    const addAsIs = button({
      label: 'Agregar tal cual',
      iconName: 'check',
      variant: 'primary',
      onClick: () => { handleAddAsIs(preset); },
    });
    addAsIs.dataset.matChoice = 'asis';
    addAsIs.dataset.tip = 'Agregar tal cual — agrega el material con su configuración y precio actuales; la línea guarda una copia propia.';
    const customize = button({
      label: 'Personalizar',
      iconName: 'sliders',
      variant: 'secondary',
      onClick: () => { renderCustomize(preset); },
    });
    customize.dataset.matChoice = 'customize';
    customize.dataset.tip = 'Personalizar — ajusta parámetros y/o precio solo para esta línea del proyecto; no cambia la preconfiguración global.';
    const back = button({ label: 'Volver', iconName: 'arrow-left', variant: 'ghost', onClick: () => renderPick() });
    back.dataset.matChoice = 'back';
    listHost = null;
    replaceContent(modal.body,
      el('div', { class: 'mat-dialog', 'data-mat-dialog': 'choice' },
        el('p', { class: 'mat-choice__intro' },
          'Agrega el material con su configuración y precio actuales («Agregar tal cual») o ajusta los parámetros y/o el precio solo para esta línea del proyecto («Personalizar»). La preconfiguración global no cambia.'),
        summary,
        errorHost));
    setModalActions(modal, [back, customize, addAsIs]);
    addAsIs.focus();
  }

  // --- Manual-calculation material (notes): line recipe form ------------------------
  //
  // Manual calculations have no drawing: after picking a compatible material the
  // form opens directly with the recipe resolved by resolveRecipeParams()
  // (mode + params + missing required inputs such as yieldAmount) and the
  // material price as defaults. Saving goes through onAdd() (the host builds
  // the line with buildMaterialLineForManualCalc) and only touches this line.

  function renderManualCustomize(preset) {
    const resolved = resolveRecipeParams(preset, manualContext.magnitude);
    if (!resolved.compatible) {
      renderPick();
      return;
    }
    setModalTitle(modal, `Material para «${calcLabel}»`);
    errorHost = el('div', { class: 'mat-dialog__error', 'aria-live': 'assertive' });
    const head = buildMaterialHead({
      name: preset.name,
      brand: preset.brand || '',
      description: describePresetConfig(preset, unitSystem),
      mode: resolved.mode,
      unit: preset.unit,
      calcLabel,
      unitPrice: preset.unitPrice,
      framing: preset.framing === true,
      rolesText: rolesDisplayText(preset),
    });
    const previewHost = el('div', { class: 'mat-preview', 'aria-live': 'polite' });
    let form = null;
    let busy = false;
    function updatePreview(next) {
      replaceContent(previewHost, buildPreviewNode({
        base,
        preview: next,
        mode: form ? form.getMode() : resolved.mode,
        unit: preset.unit || 'unidad',
        magnitude: manualContext.magnitude,
      }));
    }
    form = createLineMaterialForm({
      calcId,
      unit: preset.unit || '',
      unitSystem,
      idPrefix: 'mat-manual-line',
      paramPrefix: 'mat-manual-param',
      allowManual: true,
      magnitude: manualContext.magnitude,
      requiredParams: resolved.missing,
      initial: {
        mode: resolved.mode,
        params: resolved.params,
        unitPrice: preset.unitPrice,
      },
      onPreview: updatePreview,
    });
    activeForm = form;
    const saveBtn = button({
      label: 'Agregar material',
      iconName: 'check',
      variant: 'primary',
      onClick: () => { handleSaveManual(); },
    });
    saveBtn.dataset.matChoice = 'save-manual';
    saveBtn.dataset.tip = 'Agregar material — guarda una línea nueva con los parámetros y el precio de esta línea; no modifica la preconfiguración global.';
    const back = button({
      label: 'Volver',
      iconName: 'arrow-left',
      variant: 'ghost',
      onClick: () => { if (!busy) renderPick(); },
    });
    back.dataset.matChoice = 'back';

    async function handleSaveManual() {
      if (busy) return;
      const read = form.read();
      if (!read.ok) {
        form.showErrors(read.errors || {});
        return;
      }
      busy = true;
      saveBtn.disabled = true;
      let saved = null;
      try {
        saved = typeof onAdd === 'function'
          ? await onAdd({
            calcId,
            materialId: preset.id,
            catalogId: preset.id,
            name: preset.name,
            mode: form.getMode(),
            params: read.params,
            unit: preset.unit,
            unitPrice: read.unitPrice,
            currency: read.currency,
            magnitudes: Array.isArray(preset.magnitudes) ? preset.magnitudes.slice() : [],
            roles: Array.isArray(preset.roles) ? preset.roles.slice() : [],
          })
          : null;
      } catch (err) {
        busy = false;
        saveBtn.disabled = false;
        showError(errorText(err, 'No se pudo agregar el material.'));
        return;
      }
      if (!saved) {
        busy = false;
        saveBtn.disabled = false;
        showError('No se pudo agregar el material a este cálculo manual.');
        return;
      }
      closeModal();
      announce(`Se agregó ${saved.name || preset.name} al cálculo «${calcLabel}».`);
    }

    replaceContent(modal.body,
      el('div', { class: 'mat-dialog', 'data-mat-dialog': 'manual' },
        head,
        el('p', { class: 'mat-dialog__note' },
          'Revisa los datos de la receta y el precio para esta línea del cálculo manual. La preconfiguración global de Materiales de Exactus no cambia.'),
        previewHost,
        form.element,
        errorHost));
    setModalActions(modal, [back, saveBtn]);
    form.emitPreview();
    const firstInput = form.element.querySelector('input, select');
    if (firstInput) firstInput.focus();
  }

  function handleAddAsIs(preset) {
    const payload = presetToLineInput(preset, calcId);
    let saved = null;
    try {
      saved = typeof onAdd === 'function' ? onAdd(payload) : null;
    } catch (err) {
      showError(errorText(err));
      return;
    }
    if (!saved) {
      showError('No se pudo agregar el material a este cálculo.');
      return;
    }
    const name = saved.name || preset.name;
    closeModal();
    announce(`Se agregó ${name} (tal cual) al cálculo «${calcLabel}».`);
  }

  // --- Step 3: customize before adding -----------------------------------------------

  function renderCustomize(preset) {
    setModalTitle(modal, `Personalizar «${preset.name}»`);
    errorHost = el('div', { class: 'mat-dialog__error', 'aria-live': 'assertive' });
    const previewHost = el('div', { class: 'mat-preview', 'aria-live': 'polite' });
    let previewState = { ok: false };
    let form = null;
    function updatePreview(next) {
      previewState = next || { ok: false };
      replaceContent(previewHost, buildPreviewNode({
        base,
        preview: previewState,
        mode: form ? form.getMode() : 'factor',
        unit: preset.unit,
        magnitude: kindOfCalc(calcId),
      }));
    }
    form = createLineMaterialForm({
      calcId,
      unit: preset.unit || '',
      unitSystem,
      initial: {
        mode: preset.config.mode,
        params: preset.config,
        unitPrice: preset.unitPrice,
      },
      onPreview: updatePreview,
    });
    activeForm = form;
    const head = buildMaterialHead({
      name: preset.name,
      brand: preset.brand || '',
      description: describePresetConfig(preset, unitSystem),
      mode: MATERIAL_MODES.includes(preset.config.mode) ? preset.config.mode : 'factor',
      unit: preset.unit,
      calcLabel,
      unitPrice: preset.unitPrice,
      framing: preset.framing === true,
      rolesText: rolesDisplayText(preset),
    });
    const saveBtn = button({
      label: 'Agregar personalizado',
      iconName: 'check',
      variant: 'primary',
      onClick: () => { handleSaveCustomize(preset, form); },
    });
    saveBtn.dataset.matChoice = 'save-custom';
    saveBtn.dataset.tip = 'Agregar personalizado — guarda una línea nueva con tus parámetros y precio; no modifica la preconfiguración global.';
    const back = button({ label: 'Volver', iconName: 'arrow-left', variant: 'ghost', onClick: () => selectPreset(preset) });
    replaceContent(modal.body,
      el('div', { class: 'mat-dialog', 'data-mat-dialog': 'customize' },
        head,
        el('p', { class: 'mat-dialog__note' },
          'Personaliza solo esta línea del proyecto: la preconfiguración global de Materiales de Exactus no cambia.'),
        previewHost,
        form.element,
        errorHost));
    setModalActions(modal, [back, saveBtn]);
    form.emitPreview();
    const firstInput = form.element.querySelector('input, select');
    if (firstInput) firstInput.focus();
    saveBtn.focus();
  }

  function handleSaveCustomize(preset, form) {
    const read = form.read();
    if (!read.ok) {
      form.showErrors(read.errors || {});
      return;
    }
    let saved = null;
    try {
      saved = typeof onAdd === 'function'
        ? onAdd({
          calcId,
          materialId: preset.id,
          catalogId: preset.id,
          name: preset.name,
          mode: form.getMode(),
          params: read.params,
          unit: preset.unit,
          unitPrice: read.unitPrice,
          currency: read.currency,
          magnitudes: Array.isArray(preset.magnitudes) ? preset.magnitudes.slice() : [],
          roles: Array.isArray(preset.roles) ? preset.roles.slice() : [],
        })
        : null;
    } catch (err) {
      showError(errorText(err));
      return;
    }
    if (!saved) {
      showError('No se pudo agregar el material a este cálculo.');
      return;
    }
    closeModal();
    announce(`Se agregó ${saved.name || preset.name} (personalizado) al cálculo «${calcLabel}».`);
  }

  // --- Start -------------------------------------------------------------------------
  renderPick();
  loadPresets();
  return { close: closeModal, kind };
}

// --- Customize an existing line (snapshot only) ---------------------------------------

export function openLineMaterialDialog({
  line,
  calcLabel = '',
  evaluation = null,
  unitSystem,
  onUpdate = null,
  onAnnounce = null,
} = {}) {
  if (!line) return null;
  const base = baseContext(line.calcId, evaluation);
  const mode = MATERIAL_MODES.includes(line.mode) ? line.mode : 'factor';
  let errorHost = null;
  let activeForm = null;

  const modal = openModal({
    title: `Personalizar material · ${line.name || 'Material'}`,
    body: null,
    actions: [button({ label: 'Cancelar', variant: 'secondary', onClick: () => closeModal() })],
    size: 'lg',
    showClose: true,
    closeLabel: 'Cerrar',
    closeTip: 'Cerrar — descarta los cambios y cierra el diálogo.',
  });

  function showError(message) {
    if (!errorHost) return;
    replaceContent(errorHost, message ? flash({ tone: 'error', title: 'No se pudo guardar', text: message }) : null);
  }

  const previewHost = el('div', { class: 'mat-preview', 'aria-live': 'polite' });
  const form = createLineMaterialForm({
    calcId: line.calcId,
    unit: line.unit || '',
    unitSystem,
    initial: {
      mode,
      params: line.params,
      unitPrice: line.unitPrice,
    },
    onPreview: (next) => {
      replaceContent(previewHost, buildPreviewNode({
        base,
        preview: next,
        mode: form ? form.getMode() : mode,
        unit: line.unit || 'unidad',
      }));
    },
  });
  activeForm = form;

  const cancelBtn = button({ label: 'Cancelar', variant: 'secondary', onClick: () => closeModal() });
  const saveBtn = button({
    label: 'Guardar cambios',
    iconName: 'check',
    variant: 'primary',
    onClick: () => { handleSave(); },
  });
  saveBtn.dataset.matLineAction = 'save';
  saveBtn.dataset.tip = 'Guardar cambios — recalcula y actualiza esta línea del proyecto; la preconfiguración global no cambia.';

  errorHost = el('div', { class: 'mat-dialog__error', 'aria-live': 'assertive' });
  const head = buildMaterialHead({
    name: line.name || 'Material',
    description: [],
    mode,
    unit: line.unit || 'unidad',
    calcLabel: calcLabel || '—',
    unitPrice: normalizeUnitPrice(line.unitPrice),
    framing: mode === 'manual',
  });

  replaceContent(modal.body,
    el('div', { class: 'mat-dialog', 'data-mat-dialog': 'edit' },
      head,
      base.available
        ? null
        : flash({
          tone: 'warn',
          title: 'Cálculo sin datos en el dibujo',
          text: 'El cálculo de esta línea no está disponible con el dibujo actual: las cantidades se recalculan en 0 hasta que vuelva a haber datos.',
        }),
      base.available
        ? null
        : el('p', { class: 'mat-dialog__note' },
          'Aun así puedes guardar parámetros y precio: se aplicarán cuando el cálculo vuelva a estar disponible.'),
      el('p', { class: 'mat-dialog__note' },
        'Los cambios se guardan solo en esta línea del proyecto. La preconfiguración global de Materiales de Exactus no cambia.'),
      previewHost,
      form.element,
      errorHost));

  setModalActions(modal, [cancelBtn, saveBtn]);
  form.emitPreview();

  function handleSave() {
    if (!activeForm) return;
    const read = activeForm.read();
    if (!read.ok) {
      activeForm.showErrors(read.errors || {});
      return;
    }
    let saved = null;
    try {
      saved = typeof onUpdate === 'function'
        ? onUpdate(line.id, {
          name: line.name,
          mode,
          params: read.params,
          unit: line.unit,
          unitPrice: read.unitPrice,
          currency: read.currency,
        })
        : null;
    } catch (err) {
      showError(errorText(err));
      return;
    }
    if (!saved) {
      showError('No se pudo guardar la línea: ya no está disponible.');
      return;
    }
    closeModal();
    if (typeof onAnnounce === 'function') {
      onAnnounce({ tone: 'ok', text: `Se guardaron los cambios de la línea de ${line.name || 'material'}.` });
    }
  }

  return { close: closeModal };
}
