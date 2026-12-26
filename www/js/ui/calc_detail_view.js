// Full-center detail view of one realized calculation (opened from its block
// or its "Desglose" button in the Cálculos view; replaces the old in-place
// expansion):
//   - header "Datos del cálculo": calculation name, kind · unit, total value
//     plus unit (or "No disponible" with a warning when the drawing no longer
//     provides data) and the actions "+ Material", "Quitar" and "Volver" (back
//     to the block list);
//   - element breakdown ("Desglose por elemento"): one row per drawing
//     element with its value in the project unit system; angle lists are
//     shown without a sum;
//   - materials table enclosed in a bordered box: header band on the light
//     slate tone (tokens --table-head-bg/--table-head-ink, dark ink, AA
//     contrast) and one selectable row per material line with only the five
//     data columns (Material, Cantidad exacta, Compra redondeada, Precio
//     unitario and Monto) plus the "Personalizar" / "Quitar" actions.
//     Selecting a row reports onSelectLine(lineId) so the right panel shows
//     that line's configuration and the read-only "Detalle de compra" block
//     (yield, base, difference and extra %; ui/calc_line_config.js). On
//     compact containers the table stacks into labeled cards without
//     horizontal overflow.
// Pure DOM builder: ui/calcs_tab.js owns state, dialogs, selection,
// announcements and persistence.

import { el } from '../core/dom.js';
import {
  calculationKindLabel,
  calculationUnitLabel,
  evaluateCalculation,
  formatCalculationValue,
  getCalculation,
} from '../calc/calculations.js';
import {
  computeLineSubtotal,
  formatMoney,
  normalizeUnitPrice,
} from '../calc/costs.js';
import {
  formatExactWithUnit,
  formatPurchaseWithUnit,
} from '../calc/materials.js';
import { badge, button } from './components.js';
import { icon } from './icons.js';

const HEAD_CELLS = Object.freeze([
  ['Material', 'name'],
  ['Cantidad exacta', 'num'],
  ['Compra redondeada', 'num'],
  ['Precio unitario', 'num'],
  ['Monto', 'num'],
  ['Acciones', 'actions'],
]);

function buildHeadRow() {
  return el('div', { class: 'calc-mat-row calc-mat-row--head', role: 'row' },
    HEAD_CELLS.map(([text, kind]) => el('span', {
      class: `calc-mat-cell calc-mat-cell--${kind} calc-mat-cell--head`,
      role: 'columnheader',
    }, text)));
}

function buildCell(label, valueNode, { numeric = false, extraClass = '' } = {}) {
  const classes = ['calc-mat-cell'];
  if (numeric) classes.push('calc-mat-cell--num');
  if (extraClass) classes.push(extraClass);
  return el('div', { class: classes.join(' '), role: 'cell' },
    el('span', { class: 'calc-mat-cell__label' }, label),
    valueNode);
}

function buildLineRow({
  line,
  entry,
  evaluation,
  selected,
  onSelectLine,
  onEditLine,
  onDeleteLine,
  calcLabel,
}) {
  const unitPrice = normalizeUnitPrice(line.unitPrice);
  const hasPrice = unitPrice !== null;
  const subtotal = hasPrice ? computeLineSubtotal(line.purchase, unitPrice) : null;

  const editBtn = button({
    label: 'Personalizar',
    iconName: 'sliders',
    variant: 'secondary',
    className: 'calc-mat__btn',
    ariaLabel: `Personalizar ${line.name || 'material'}`,
    onClick: () => {
      if (typeof onEditLine === 'function') onEditLine(line, evaluation, calcLabel);
    },
  });
  editBtn.dataset.lineAction = 'edit';
  editBtn.dataset.tip = 'Personalizar — ajusta parámetros y/o precio solo para esta línea del proyecto; no cambia la preconfiguración global.';

  const deleteBtn = button({
    label: 'Quitar',
    iconName: 'trash',
    variant: 'danger',
    className: 'calc-mat__btn',
    ariaLabel: `Quitar línea de ${line.name || 'material'}`,
    onClick: () => {
      if (typeof onDeleteLine === 'function') onDeleteLine(line, calcLabel);
    },
  });
  deleteBtn.dataset.lineAction = 'delete';
  deleteBtn.dataset.tip = 'Quitar — quita esta línea de material del cálculo después de confirmar.';

  const amountNode = hasPrice
    ? el('span', {
      class: 'calc-mat__amount',
      'data-line-subtotal': '',
      'data-price-state': 'priced',
    }, formatMoney(subtotal))
    : el('span', {
      class: 'calc-mat__missing',
      'data-line-subtotal': '',
      'data-price-state': 'unpriced',
    }, badge({ label: 'Sin cotizar', tone: 'warn' }));

  const priceNode = hasPrice
    ? el('span', {
      class: 'calc-mat__value',
      'data-line-price': '',
      'data-price-state': 'priced',
    }, formatMoney(unitPrice))
    : el('span', {
      class: 'calc-mat__value calc-mat__value--plain',
      'data-line-price': '',
      'data-price-state': 'unpriced',
    }, '—');

  const nameCell = buildCell('Material', [
    el('span', { class: 'calc-mat__name', title: line.name || 'Material' }, line.name || 'Material'),
  ], { extraClass: 'calc-mat-cell--name' });

  const row = el('div', {
    class: selected
      ? 'calc-mat-row calc-mat-row--line calc-mat-row--selected'
      : 'calc-mat-row calc-mat-row--line',
    role: 'row',
    tabindex: '0',
    'aria-selected': selected ? 'true' : 'false',
    'data-material-line': line.id,
    'data-calc-line': line.id,
    'data-calc-id': entry.calcId,
    'data-material-id': line.materialId || '',
    'data-price-state': hasPrice ? 'priced' : 'unpriced',
  },
  nameCell,
  buildCell('Cantidad exacta', el('span', { class: 'calc-mat__value', 'data-line-exact': '' },
    formatExactWithUnit(line.exact, line.unit)), { numeric: true }),
  buildCell('Compra redondeada', el('span', { class: 'calc-mat__value', 'data-line-purchase': '' },
    formatPurchaseWithUnit(line.purchase, line.unit)), { numeric: true }),
  buildCell('Precio unitario', priceNode, { numeric: true }),
  buildCell('Monto', amountNode, { numeric: true, extraClass: 'calc-mat-cell--amount' }),
  el('div', { class: 'calc-mat-cell calc-mat-cell--actions', role: 'cell' }, editBtn, deleteBtn));

  row.addEventListener('click', (event) => {
    if (event.target.closest('button, a, input, select, textarea')) return;
    if (typeof onSelectLine === 'function') onSelectLine(line.id);
  });
  row.addEventListener('keydown', (event) => {
    if (event.target !== row) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (typeof onSelectLine === 'function') onSelectLine(line.id);
    }
  });
  return row;
}

function buildHeader({
  entry,
  evaluation,
  label,
  kindText,
  value,
  available,
  onBack,
  onAddMaterial,
  onRemove,
}) {
  const backBtn = button({
    label: 'Volver',
    iconName: 'arrow-left',
    variant: 'ghost',
    className: 'calc-detail__btn',
    onClick: () => {
      if (typeof onBack === 'function') onBack();
    },
  });
  backBtn.dataset.calcDetailBack = 'true';
  backBtn.dataset.tip = 'Volver — regresa a la lista de cálculos realizados.';

  const materialBtn = button({
    label: 'Material',
    iconName: 'plus',
    variant: 'primary',
    className: 'calc-detail__btn',
    ariaLabel: `Agregar material al cálculo ${label}`,
    onClick: () => {
      if (typeof onAddMaterial === 'function') onAddMaterial(entry, evaluation);
    },
  });
  materialBtn.dataset.calcDetailMaterial = entry.calcId;
  materialBtn.dataset.tip = 'Material — elige un material compatible (visible y que aplique a este cálculo), agrégalo tal cual o personalízalo solo para esta línea.';

  const removeBtn = button({
    label: 'Quitar',
    iconName: 'trash',
    variant: 'danger',
    className: 'calc-detail__btn',
    ariaLabel: `Quitar cálculo ${label}`,
    onClick: () => {
      if (typeof onRemove === 'function') onRemove(entry);
    },
  });
  removeBtn.dataset.calcDetailRemove = entry.calcId;
  removeBtn.dataset.tip = 'Quitar — quita este cálculo de la medición; si tiene materiales, avisa antes de eliminarlos.';

  return el('header', { class: 'calc-detail-head' },
    el('div', { class: 'calc-detail-head__top' },
      el('div', { class: 'calc-detail-head__titles' },
        el('span', { class: 'kicker' }, 'Datos del cálculo'),
        el('h2', { class: 'calc-detail-head__title', id: 'calc-detail-title' }, label),
        el('span', { class: 'calc-detail-head__kind', 'data-calc-kind': entry.calcId }, kindText)),
      el('div', {
        class: available
          ? 'calc-detail-head__result'
          : 'calc-detail-head__result calc-detail-head__result--unavailable',
        'data-calc-detail-result': '',
      },
      el('span', { class: 'calc-detail-head__result-label' }, value.label),
      el('span', { class: 'calc-detail-head__result-value', 'data-calc-detail-total': entry.calcId }, value.text),
      value.sub ? el('span', { class: 'calc-detail-head__result-sub' }, value.sub) : null)),
    el('div', { class: 'calc-detail-head__actions' }, backBtn, materialBtn, removeBtn));
}

function buildBreakdown({ entry, evaluation, available, kind, label, unitSystem }) {
  const items = available && Array.isArray(evaluation.items) ? evaluation.items : [];
  const listNode = items.length
    ? el('ul', {
      class: 'calc-breakdown calc-breakdown--detail',
      'data-calc-breakdown-list': '',
      'aria-label': `Desglose de ${label}`,
    }, items.map((item) => el('li', { class: 'calc-breakdown__item', 'data-calc-item': '' },
      el('div', { class: 'calc-breakdown__name' },
        el('span', { class: 'calc-breakdown__label' }, item.label || '—'),
        item.detail ? el('span', { class: 'calc-breakdown__detail' }, item.detail) : null),
      el('span', { class: 'calc-breakdown__value' },
        formatCalculationValue(kind, item.value, unitSystem)))))
    : (available
      ? el('p', { class: 'calc-detail__empty' }, 'Sin elementos que mostrar en el desglose.')
      : null);

  const meta = available
    ? el('span', { class: 'calc-detail-section__meta', 'data-calc-breakdown-count': '' },
      `${items.length} ${items.length === 1 ? 'elemento' : 'elementos'}`)
    : null;

  return el('section', {
    class: 'calc-detail-section calc-detail-breakdown',
    id: 'calc-detail-breakdown',
    tabindex: '-1',
    'aria-labelledby': 'calc-detail-breakdown-title',
    'data-calc-breakdown-section': entry.calcId,
  },
  el('div', { class: 'calc-detail-section__head' },
    el('h3', { class: 'calc-detail-section__title', id: 'calc-detail-breakdown-title' }, 'Desglose por elemento'),
    meta),
  listNode,
  kind === 'angle' && available
    ? el('p', { class: 'calc-detail__note', 'data-calc-detail-nosum': '' },
      'Los ángulos se listan por elemento y no se suman.')
    : null);
}

function buildMaterialsSection({
  entry,
  evaluation,
  available,
  kind,
  calcLines,
  unitSystem,
  selectedLineId,
  selectedLineMissing,
  callbacks,
}) {
  const label = entry.calcLabel;
  const meta = el('span', { class: 'calc-detail-section__meta', 'data-calc-lines-count': '' },
    `${calcLines.length} ${calcLines.length === 1 ? 'material' : 'materiales'}`);

  let body;
  if (!calcLines.length) {
    body = el('div', { class: 'calc-mat-box calc-mat-box--empty', 'data-calc-mat-box': '' },
      el('p', { class: 'calc-mat-empty' },
        'Sin materiales en este cálculo. Usa «Material» para agregar uno.'));
  } else {
    const table = el('div', {
      class: 'calc-mat-table',
      role: 'table',
      'aria-label': `Materiales de ${label}`,
      'data-calc-mat-table': '',
    },
    buildHeadRow(),
    el('div', { class: 'calc-mat-body', role: 'rowgroup' },
      calcLines.map((line) => buildLineRow({
        line,
        entry,
        evaluation,
        selected: line.id === selectedLineId,
        onSelectLine: callbacks.onSelectLine,
        onEditLine: callbacks.onEditLine,
        onDeleteLine: callbacks.onDeleteLine,
        calcLabel: label,
      }))));
    body = el('div', { class: 'calc-mat-box', 'data-calc-mat-box': '' },
      !available
        ? el('p', { class: 'calc-mat-box__note' },
          'Sin datos en el dibujo: las cantidades de estas líneas se recalculan en 0 hasta que el cálculo vuelva a estar disponible.')
        : null,
      selectedLineMissing
        ? el('p', { class: 'calc-mat-box__note' }, 'La línea seleccionada ya no está disponible.')
        : null,
      table);
  }

  return el('section', {
    class: 'calc-detail-section calc-detail-materials',
    'aria-labelledby': 'calc-detail-materials-title',
  },
  el('div', { class: 'calc-detail-section__head' },
    el('h3', { class: 'calc-detail-section__title', id: 'calc-detail-materials-title' }, 'Materiales del cálculo'),
    meta),
  body);
}

function valueFor(evaluation, kind, unitSystem) {
  const available = Boolean(evaluation.available);
  if (!available) {
    return { label: 'Estado', text: 'No disponible', sub: 'Sin datos en el dibujo' };
  }
  if (evaluation.hasTotal) {
    return {
      label: 'Total',
      text: formatCalculationValue(kind, evaluation.total, unitSystem),
      sub: calculationUnitLabel(kind, unitSystem) || null,
    };
  }
  const count = Array.isArray(evaluation.items) ? evaluation.items.length : 0;
  return {
    label: 'Resultado',
    text: 'Sin suma',
    sub: `${count} ${count === 1 ? 'valor' : 'valores'} · ${calculationUnitLabel(kind, unitSystem)}`,
  };
}

// host: { entry, drawing, lines, unitSystem, selectedLineId,
//         selectedLineMissing?, onBack, onAddMaterial, onRemove,
//         onSelectLine, onEditLine, onDeleteLine }
export function buildCalcDetailView({
  entry,
  drawing = null,
  lines = [],
  unitSystem,
  selectedLineId = null,
  selectedLineMissing = false,
  onBack = null,
  onAddMaterial = null,
  onRemove = null,
  onSelectLine = null,
  onEditLine = null,
  onDeleteLine = null,
} = {}) {
  const evaluation = evaluateCalculation(entry.calcId, drawing);
  const def = getCalculation(entry.calcId);
  const label = def ? def.label : entry.calcId;
  const kind = evaluation.kind;
  const available = Boolean(evaluation.available);
  const unitLabel = calculationUnitLabel(kind, unitSystem);
  const kindText = [evaluation.roleLabel, calculationKindLabel(kind), unitLabel].filter(Boolean).join(' · ');
  const calcLines = (Array.isArray(lines) ? lines : []).filter((line) => line.calcId === entry.calcId);
  const entryWithLabel = { ...entry, calcLabel: label };

  const children = [
    buildHeader({
      entry,
      evaluation,
      label,
      kindText,
      value: valueFor(evaluation, kind, unitSystem),
      available,
      onBack,
      onAddMaterial,
      onRemove,
    }),
  ];

  if (!available) {
    children.push(el('p', {
      class: 'calc-detail__warn',
      'data-calc-unavailable': entry.calcId,
      role: 'status',
    },
    icon('info', 16),
    el('span', {}, 'Sin datos en el dibujo · no disponible. Las cantidades de sus materiales se recalculan en 0 hasta que el cálculo vuelva a estar disponible.')));
  }

  children.push(buildBreakdown({ entry, evaluation, available, kind, label, unitSystem }));
  children.push(buildMaterialsSection({
    entry: entryWithLabel,
    evaluation,
    available,
    kind,
    calcLines,
    unitSystem,
    selectedLineId,
    selectedLineMissing: Boolean(selectedLineMissing),
    callbacks: { onSelectLine, onEditLine, onDeleteLine },
  }));

  return el('div', {
    class: 'calc-detail-view',
    'data-calc-detail': entry.calcId,
    'data-calc-entry': entry.id,
    'aria-labelledby': 'calc-detail-title',
  }, children);
}
