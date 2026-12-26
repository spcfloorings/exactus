// Centered modal with the detail of a calculation listed in the right panel
// ("Cálculos disponibles"): what it calculates and its scope (summary +
// detail from the catalog), the REAL drawing elements it currently takes
// (their names and values in the project unit system, from the same integral
// evaluation used by the realized breakdown) and, when the kind adds up, the
// TOTAL at the end (angles are listed without a sum). The footer keeps the
// same "Agregar" action (disabled "Agregado" once realized; read-only values
// when already added) and "Cerrar" (same as X, Escape and backdrop). The host
// owns the model; this module only builds DOM and reports the add through
// onAdd(calcId), which returns true when the calculation was added, and
// reports the close through onClosed() so the host can restore focus to the
// card button (the available list may have been re-rendered while adding).

import { el, replaceContent } from '../core/dom.js';
import { DEFAULT_UNIT_SYSTEM } from '../core/units.js';
import {
  calculationUnitLabel,
  evaluateCalculation,
  formatCalculationValue,
  getCalculation,
  localizeRoleText,
} from '../calc/calculations.js';
import { button, emptyState, flash } from './components.js';
import { closeModal, openModal } from './modal.js';

// "Total (sq ft)" only when the formatted value does not already show the
// unit (e.g. ft / in lengths are formatted as 44').
function totalLabelFor(unitLabel, formattedValue) {
  if (!unitLabel) return 'Total';
  return String(formattedValue).includes(unitLabel) ? 'Total' : `Total (${unitLabel})`;
}

function buildItemNode(kind, item, unitSystem) {
  return el('li', { class: 'calc-detail__item', 'data-calc-detail-item': '' },
    el('div', { class: 'calc-detail__item-name' },
      el('span', { class: 'calc-detail__item-label' }, item.label || '—'),
      item.detail ? el('span', { class: 'calc-detail__item-detail' }, item.detail) : null),
    el('span', { class: 'calc-detail__item-value' },
      formatCalculationValue(kind, item.value, unitSystem)));
}

function buildElementsSection(evaluation, unitSystem) {
  const kind = evaluation.kind;
  const items = evaluation.available && Array.isArray(evaluation.items) ? evaluation.items : [];
  const hasItems = items.length > 0;
  const sectionId = 'calc-detail-elements-title';

  const head = el('div', { class: 'calc-detail__section-head' },
    el('h3', { class: 'calc-detail__section-title', id: sectionId }, 'Elementos que toma del dibujo'),
    hasItems
      ? el('span', { class: 'calc-detail__section-meta', 'data-calc-detail-count': '' },
        `${items.length} ${items.length === 1 ? 'elemento' : 'elementos'}`)
      : null);

  if (!hasItems) {
    const box = emptyState({
      iconName: 'info',
      title: 'Sin elementos en el dibujo',
      text: 'El dibujo actual no tiene elementos que este cálculo pueda tomar. Dibuja o agrega los elementos necesarios y vuelve a abrir el detalle.',
    });
    box.dataset.calcDetailEmpty = 'none';
    return el('section', {
      class: 'calc-detail__section',
      'aria-labelledby': sectionId,
      'data-calc-detail-section': '',
    }, head, box);
  }

  const list = el('ul', {
    class: 'calc-detail__list',
    'data-calc-detail-list': '',
    'aria-label': 'Elementos que toma del dibujo',
  }, items.map((item) => buildItemNode(kind, item, unitSystem)));

  let footer = null;
  if (evaluation.hasTotal && kind !== 'angle') {
    const valueText = formatCalculationValue(kind, evaluation.total, unitSystem);
    footer = el('div', { class: 'calc-detail__total', 'data-calc-detail-total': '' },
      el('span', { class: 'calc-detail__total-label' },
        totalLabelFor(calculationUnitLabel(kind, unitSystem), valueText)),
      el('span', { class: 'calc-detail__total-value' }, valueText));
  } else if (kind === 'angle') {
    footer = el('p', { class: 'calc-detail__note', 'data-calc-detail-nosum': '' },
      'Los ángulos se listan por elemento y no se suman.');
  }

  return el('section', {
    class: 'calc-detail__section',
    'aria-labelledby': sectionId,
    'data-calc-detail-section': '',
  }, head, list, footer);
}

// host: { calcId, unitSystem?, getDrawing(), isAdded?(calcId), onAdd?(calcId) }
export function openCalcDetailDialog({
  calcId,
  unitSystem = DEFAULT_UNIT_SYSTEM,
  getDrawing = null,
  isAdded = null,
  onAdd = null,
  onClosed = null,
} = {}) {
  const def = getCalculation(calcId);
  if (!def) return null;

  const drawing = typeof getDrawing === 'function' ? getDrawing() : null;
  // Fresh integral evaluation: same engine result the realized breakdown uses.
  const evaluation = evaluateCalculation(calcId, drawing);
  const already = typeof isAdded === 'function' ? Boolean(isAdded(calcId)) : false;
  const kind = evaluation.kind;
  const unitLabel = calculationUnitLabel(kind, unitSystem);
  const title = [evaluation.roleLabel, def.label, unitLabel].filter(Boolean).join(' · ');
  const summaryText = evaluation.summary || localizeRoleText(def.summary || '');
  const detailText = evaluation.detail || localizeRoleText(def.detail || '');

  const errorHost = el('div', { class: 'calc-detail__error', 'aria-live': 'assertive' });

  const body = el('div', { class: 'calc-detail', 'data-calc-detail': calcId },
    el('div', { class: 'calc-detail__intro' },
      summaryText ? el('p', { class: 'calc-detail__summary', 'data-calc-detail-summary': '' }, summaryText) : null,
      detailText && detailText !== summaryText
        ? el('p', { class: 'calc-detail__text', 'data-calc-detail-text': '' }, detailText)
        : null),
    already
      ? el('p', { class: 'calc-detail__added', 'data-calc-detail-added': '' },
        'Ya está en Cálculos realizados: los valores se muestran en modo lectura.')
      : null,
    buildElementsSection(evaluation, unitSystem),
    errorHost);

  let busy = false;

  const closeBtn = button({
    label: 'Cerrar',
    variant: 'secondary',
    className: 'calc-detail__close',
    onClick: () => closeModal(),
  });

  const addBtn = button({
    label: already ? 'Agregado' : 'Agregar',
    iconName: already ? 'check' : 'plus',
    variant: already ? 'secondary' : 'primary',
    className: 'calc-detail__add',
    disabled: already,
    ariaLabel: already ? `${def.label} — ya agregado` : `Agregar ${def.label}`,
    onClick: () => { handleAdd(); },
  });
  addBtn.dataset.calcDetailAdd = calcId;
  if (already) addBtn.dataset.calcAdded = 'true';

  function handleAdd() {
    if (busy || addBtn.disabled) return;
    busy = true;
    errorHost.replaceChildren();
    let created = null;
    try {
      created = typeof onAdd === 'function' ? onAdd(calcId) : null;
    } catch (err) {
      console.error('[calcs] No se pudo agregar el cálculo', err);
    }
    if (!created) {
      busy = false;
      replaceContent(errorHost, flash({
        tone: 'error',
        title: 'No se pudo agregar el cálculo',
        text: `«${def.label}» ya no está disponible en el dibujo o ya está en Cálculos realizados.`,
      }));
      return;
    }
    // Host already refreshed the realized list and the available cards.
    closeModal();
  }

  openModal({
    title,
    body,
    actions: [closeBtn, addBtn],
    size: 'lg',
    initialFocus: already ? closeBtn : addBtn,
    showClose: true,
    closeLabel: 'Cerrar',
    closeTip: 'Cerrar — cierra el detalle del cálculo.',
    // Lets the host restore focus to the (possibly re-rendered) card button.
    onClose: () => {
      if (typeof onClosed === 'function') onClosed();
    },
  });

  return { close: closeModal };
}
