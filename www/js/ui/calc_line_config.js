// Contextual right-panel content of the Cálculos view while a calculation
// detail is open:
//   - createSideEmptyState(): sober empty state shown when no material row of
//     the detail table is selected ("Selecciona un material de la tabla para
//     ver su configuración.");
//   - createSideConfigPanel(): configuration of the selected material line
//     plus a separate READ-ONLY "Detalle de compra" block at the top (purchase
//     units, unit price, purchase cost, purchase yield in the calculation's
//     magnitude, calculation base, exact yield with waste, difference and
//     extra purchased %; computed by calc/purchase_detail.js, "—" when data
//     is missing). The editable fields below keep the same parameters, units,
//     validations and live preview as the "Personalizar" dialog (mode is
//     fixed). It reuses createLineMaterialForm() and the shared preview/head
//     builders of ui/material_selector_dialog.js, so the dialog keeps working
//     unchanged. Saving reports the patch through onSave(line, patch) and the
//     host (ui/calcs_tab.js) updates the line through the editor API, which
//     recalculates exact/purchase/amount, refreshes the center table and
//     costs and persists with the usual save queue. Cancelar reports onCancel
//     so the host re-renders the form from the stored line snapshot.

import { el, replaceContent } from '../core/dom.js';
import { MATERIAL_MODES, MATERIAL_MODE_LABELS } from '../data/material_presets.js';
import { computePurchaseDetail } from '../calc/purchase_detail.js';
import { button, flash } from './components.js';
import { icon } from './icons.js';
import { createLineMaterialForm } from './material_form.js';
import { baseContext, buildPreviewNode } from './material_selector_dialog.js';

export const SIDE_EMPTY_MESSAGE = 'Selecciona un material de la tabla para ver su configuración.';

function errorText(err, fallback = 'Error inesperado.') {
  return err && err.message ? err.message : fallback;
}

// Read-only purchase breakdown shown while the line is selected in the right
// panel. Takes only { label, value } rows from the pure detail module, so it
// has no inputs and never touches the editable configuration form.
function buildPurchaseDetailBlock({ line, evaluation, unitSystem }) {
  const available = Boolean(evaluation && evaluation.available && evaluation.hasTotal);
  const rawTotal = available ? Number(evaluation.total) : NaN;
  const baseTotal = Number.isFinite(rawTotal) ? rawTotal : null;
  const kind = evaluation && evaluation.kind ? evaluation.kind : undefined;
  const detail = computePurchaseDetail({ line, baseTotal, kind, unitSystem });
  const rows = detail.rows.map((item) => el('div', {
    class: 'calc-purchase-detail__row',
    'data-purchase-detail-row': item.key,
  },
  el('dt', { class: 'calc-purchase-detail__label' }, item.label),
  el('dd', { class: 'calc-purchase-detail__value', 'data-purchase-detail-value': item.key }, item.value)));

  return el('section', {
    class: 'calc-purchase-detail',
    'data-purchase-detail': line.id || '',
    'aria-label': 'Detalle de compra',
  },
  el('h3', { class: 'calc-purchase-detail__title' }, 'Detalle de compra'),
  el('dl', { class: 'calc-purchase-detail__list' }, rows));
}

export function createSideEmptyState() {
  return el('div', { class: 'calc-side-empty', 'data-calc-side-empty': 'no-selection' },
    el('span', { class: 'calc-side-empty__icon', 'aria-hidden': 'true' }, icon('sliders', 24)),
    el('p', { class: 'calc-side-empty__title' }, 'Configuración del material'),
    el('p', { class: 'calc-side-empty__text' }, SIDE_EMPTY_MESSAGE));
}

// host: { line, calcLabel, evaluation, unitSystem,
//         onSave(line, patch) -> saved line | null, onCancel() }
export function createSideConfigPanel({
  line,
  calcLabel = '',
  evaluation = null,
  unitSystem,
  onSave = null,
  onCancel = null,
  allowManual = false,
  magnitude = null,
  requiredParams = null,
} = {}) {
  if (!line) return createSideEmptyState();
  const base = baseContext(line.calcId, evaluation);
  const mode = MATERIAL_MODES.includes(line.mode) ? line.mode : 'factor';
  const unit = line.unit || 'unidad';
  let errorHost = null;
  let form = null;

  function showError(message) {
    if (!errorHost || !errorHost.isConnected) return;
    replaceContent(errorHost, message ? flash({ tone: 'error', title: 'No se pudo guardar', text: message }) : null);
  }

  const previewHost = el('div', {
    class: 'mat-preview',
    'aria-live': 'polite',
    'data-line-config-preview': '',
  });

  form = createLineMaterialForm({
    calcId: line.calcId,
    unit,
    unitSystem,
    // Own id prefix so this panel form and the "Personalizar" dialog can
    // coexist in the DOM without duplicating input ids/labels.
    idPrefix: 'panel-line-material',
    paramPrefix: 'panel-line-param',
    allowManual,
    magnitude,
    requiredParams,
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
        unit,
        magnitude: magnitude || (evaluation && evaluation.kind) || null,
      }));
    },
  });

  const cancelBtn = button({
    label: 'Cancelar',
    variant: 'secondary',
    className: 'calc-line-config__btn',
    onClick: () => {
      if (typeof onCancel === 'function') onCancel();
    },
  });
  cancelBtn.dataset.lineConfigAction = 'cancel';
  cancelBtn.dataset.lineConfigCancel = 'true';
  cancelBtn.dataset.tip = 'Cancelar — descarta los cambios sin guardar y recarga la configuración guardada de la línea.';

  const saveBtn = button({
    label: 'Guardar cambios',
    iconName: 'check',
    variant: 'primary',
    className: 'calc-line-config__btn',
    onClick: () => { handleSave(); },
  });
  saveBtn.dataset.lineConfigAction = 'save';
  saveBtn.dataset.lineConfigSave = 'true';
  saveBtn.dataset.tip = 'Guardar cambios — recalcula y actualiza esta línea del proyecto; la preconfiguración global no cambia.';

  errorHost = el('div', {
    class: 'mat-dialog__error',
    'aria-live': 'assertive',
    'data-line-config-error': '',
  });

  function handleSave() {
    const read = form.read();
    if (!read.ok) {
      form.showErrors(read.errors || {});
      return undefined;
    }
    let saved = null;
    try {
      saved = typeof onSave === 'function'
        ? onSave(line, {
          name: line.name,
          mode,
          params: read.params,
          unit,
          unitPrice: read.unitPrice,
          currency: read.currency,
        })
        : null;
    } catch (err) {
      showError(errorText(err));
      return undefined;
    }
    // Manual-calculation lines persist asynchronously through the note store;
    // drawing lines keep returning the saved line synchronously.
    if (saved && typeof saved.then === 'function') {
      saveBtn.disabled = true;
      return Promise.resolve(saved).then((result) => {
        saveBtn.disabled = false;
        if (!result) showError('No se pudo guardar la línea: ya no está disponible.');
        return result;
      }, (err) => {
        saveBtn.disabled = false;
        showError(errorText(err));
        return null;
      });
    }
    if (!saved) {
      showError('No se pudo guardar la línea: ya no está disponible.');
    }
    return undefined;
  }

  const head = el('header', { class: 'calc-line-config__head' },
    el('span', { class: 'kicker' }, 'Configuración del material'),
    el('h3', { class: 'calc-line-config__title', 'data-line-config-name': '' }, line.name || 'Material'),
    el('span', { class: 'calc-line-config__meta', 'data-line-config-calc': '' },
      `Cálculo: ${calcLabel || '—'}`),
    el('div', { class: 'calc-line-config__tags' },
      el('span', { class: 'badge badge--neutral' }, `Modo: ${MATERIAL_MODE_LABELS[mode] || mode}`),
      el('span', { class: 'badge badge--neutral' }, `Unidad: ${unit}`)));

  const root = el('div', {
    class: 'calc-line-config',
    'data-calc-line-config': line.id,
    'data-calc-id': line.calcId,
  },
  head,
  buildPurchaseDetailBlock({ line, evaluation, unitSystem }),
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
  errorHost,
  el('div', { class: 'calc-line-config__actions' }, cancelBtn, saveBtn));

  form.emitPreview();

  return { element: root };
}
