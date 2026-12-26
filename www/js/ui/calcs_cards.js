// "Cálculos realizados" list of the Cálculos view: compact blocks (grid of 3,
// 2 or 1 per row depending on the center-panel width; see
// css/screens/calculations_view.css) that follow the visual language of the
// project cards of the projects screen (surface card, soft block footer, same
// typography/tokens) scaled down ~20% (padding, title size and buttons; touch
// targets stay >= 48 px).
// Each block shows the calculation TITLE and its measurement UNIT (kind ·
// unit) plus the current value, and three actions: "+ Material" (material
// selector dialog), "Desglose" and "Quitar" (confirmation when it has lines).
// Tapping the block body (outside the three buttons) or "Desglose" reports
// onOpenDetail / onOpenBreakdown to open the full detail view in the center
// panel; blocks never expand in place anymore. Unavailable calculations stay
// listed with their warning style and "—" value. Empty state keeps the sober
// box adapted to the block list. Pure DOM builder: the host (ui/calcs_tab.js)
// owns the model, dialogs and announcements.

import { el } from '../core/dom.js';
import {
  calculationKindLabel,
  calculationUnitLabel,
  evaluateCalculation,
  formatCalculationValue,
  getCalculation,
} from '../calc/calculations.js';
import { button, emptyState } from './components.js';
import { icon } from './icons.js';

function resultFor(evaluation, unitSystem) {
  const kind = evaluation.kind;
  if (evaluation.available && evaluation.hasTotal) {
    return { text: formatCalculationValue(kind, evaluation.total, unitSystem), sub: null };
  }
  if (evaluation.available) {
    // Angle lists have no sum: show the honest label plus the count.
    const count = Array.isArray(evaluation.items) ? evaluation.items.length : 0;
    return { text: 'Sin suma', sub: `${count} ${count === 1 ? 'valor' : 'valores'}` };
  }
  return { text: '—', sub: null };
}

function buildCalcCard(entry, drawing, unitSystem, callbacks) {
  const def = getCalculation(entry.calcId);
  const evaluation = evaluateCalculation(entry.calcId, drawing);
  const label = def ? def.label : entry.calcId;
  const kind = evaluation.kind;
  const unitLabel = calculationUnitLabel(kind, unitSystem);
  const kindText = [evaluation.roleLabel, calculationKindLabel(kind), unitLabel].filter(Boolean).join(' · ');
  const result = resultFor(evaluation, unitSystem);

  const openBtn = el('button', {
    type: 'button',
    class: 'calc-card__open',
    'data-calc-open-detail': entry.calcId,
    'data-calc-entry': entry.id,
    'aria-label': `Abrir detalle de ${label}`,
    'data-tip': 'Abrir — muestra el detalle del cálculo, su desglose por elemento y la tabla de materiales.',
    on: {
      click: () => {
        if (typeof callbacks.onOpenDetail === 'function') callbacks.onOpenDetail(entry);
      },
    },
  },
  el('span', { class: 'calc-card__titles' },
    el('span', { class: 'calc-card__title' }, label),
    el('span', { class: 'calc-card__kind', 'data-calc-kind': entry.calcId }, kindText)),
  el('span', {
    class: evaluation.available
      ? 'calc-card__result'
      : 'calc-card__result calc-card__result--unavailable',
  },
  el('span', { class: 'calc-card__result-value', 'data-calc-total': entry.calcId }, result.text),
  result.sub ? el('span', { class: 'calc-card__result-sub' }, result.sub) : null));

  const materialBtn = button({
    label: 'Material',
    iconName: 'plus',
    variant: 'secondary',
    className: 'calc-card__btn',
    ariaLabel: `Agregar material al cálculo ${label}`,
    onClick: () => {
      if (typeof callbacks.onAddMaterial === 'function') callbacks.onAddMaterial(entry, evaluation);
    },
  });
  materialBtn.dataset.calcAddMaterial = entry.calcId;
  materialBtn.dataset.tip = 'Material — elige un material compatible (visible y que aplique a este cálculo), agrégalo tal cual o personalízalo solo para esta línea.';

  const breakdownBtn = button({
    label: 'Desglose',
    iconName: 'list',
    variant: 'secondary',
    className: 'calc-card__btn',
    ariaLabel: `Ver desglose de ${label}`,
    onClick: () => {
      if (typeof callbacks.onOpenBreakdown === 'function') callbacks.onOpenBreakdown(entry);
    },
  });
  breakdownBtn.dataset.calcBreakdown = entry.calcId;
  breakdownBtn.dataset.tip = 'Desglose — abre el detalle del cálculo y lleva al desglose por elemento y a la tabla de materiales.';

  const removeBtn = button({
    label: 'Quitar',
    iconName: 'trash',
    variant: 'danger',
    className: 'calc-card__btn',
    ariaLabel: `Quitar cálculo ${label}`,
    onClick: () => {
      if (typeof callbacks.onRemove === 'function') callbacks.onRemove(entry);
    },
  });
  removeBtn.dataset.calcRemove = entry.calcId;
  removeBtn.dataset.tip = 'Quitar — quita este cálculo de la medición; si tiene materiales, avisa antes de eliminarlos.';

  const unavailableNote = !evaluation.available
    ? el('p', {
      class: 'calc-card__unavailable',
      'data-calc-unavailable': entry.calcId,
      role: 'status',
    }, icon('info', 16), el('span', {}, 'Sin datos en el dibujo · no disponible'))
    : null;

  return el('li', {
    class: evaluation.available ? 'calc-card' : 'calc-card calc-card--unavailable',
    'data-calc-entry': entry.id,
    'data-calc-id': entry.calcId,
    'data-calc-available': evaluation.available ? 'true' : 'false',
  },
  openBtn,
  unavailableNote,
  el('div', {
    class: 'calc-card__actions',
    role: 'group',
    'aria-label': `Acciones de ${label}`,
  }, materialBtn, breakdownBtn, removeBtn));
}

// Builds the whole "Cálculos realizados" section: heading + count, sober
// scope note, empty state or the stacked block list.
// callbacks: { onOpenDetail(entry), onOpenBreakdown(entry),
//              onAddMaterial(entry, evaluation), onRemove(entry) }.
export function buildRealizedSection({
  calculations = [],
  drawing = null,
  unitSystem,
  onOpenDetail = null,
  onOpenBreakdown = null,
  onAddMaterial = null,
  onRemove = null,
} = {}) {
  const list = Array.isArray(calculations) ? calculations : [];
  // Scope note: every calculation always covers all the elements drawn in
  // this measurement (there is no per-element selection). Separate
  // calculations require another measurement.
  const scopeNote = el('p', { class: 'calc-realized__scope', 'data-calcs-scope': '' },
    icon('info', 16),
    el('span', {}, 'Los cálculos se hacen sobre el conjunto de elementos dibujados en esta medición. Si necesitas cálculos separados, crea otra medición.'));

  const section = el('section', { class: 'calc-realized', 'aria-labelledby': 'calc-done-title' },
    el('div', { class: 'calc-section-head' },
      el('div', { class: 'calc-section-titles' },
        el('h3', { class: 'calc-section-title', id: 'calc-done-title' }, 'Cálculos realizados'),
        el('span', { class: 'calc-section-meta', 'data-calc-done-count': '' },
          `${list.length} ${list.length === 1 ? 'cálculo' : 'cálculos'}`))),
    scopeNote);

  if (!list.length) {
    const box = emptyState({
      iconName: 'calculator',
      title: 'Sin cálculos realizados',
      text: 'Agrega un cálculo de la lista de disponibles para ver su valor, su desglose y asignarle materiales.',
    });
    box.dataset.calcDoneEmpty = 'none';
    section.appendChild(box);
    return section;
  }

  const callbacks = { onOpenDetail, onOpenBreakdown, onAddMaterial, onRemove };
  const cards = el('ul', {
    class: 'calc-card-list',
    'data-calc-done-list': '',
    'aria-label': 'Cálculos realizados',
  });
  for (const entry of list) cards.appendChild(buildCalcCard(entry, drawing, unitSystem, callbacks));
  section.appendChild(cards);
  return section;
}
