// DOM views of the manual calculations of a "Notas y Cálculo" measurement
// (tab Cálculos): compact blocks following the same visual language as
// "Cálculos realizados" and the full-center detail view ("Datos del cálculo",
// total with magnitude breakdown and the bordered materials table with the
// five data columns + actions). Pure DOM builders: ui/manual_calcs_tab.js owns
// state, dialogs, selection, announcements and persistence.

import { el } from '../core/dom.js';
import { roleLabel } from '../core/roles.js';
import {
  calculationKindLabel,
  calculationUnitLabel,
  formatCalculationValue,
} from '../calc/calculations.js';
import { evaluateManualCalc, normalizeManualCalc } from '../calc/manual_calcs.js';
import {
  computeLineSubtotal,
  formatMoney,
  normalizeUnitPrice,
} from '../calc/costs.js';
import {
  formatExactWithUnit,
  formatPurchaseWithUnit,
} from '../calc/materials.js';
import { badge, button, emptyState } from './components.js';
import { icon } from './icons.js';

function labelOf(calc) {
  const normalized = normalizeManualCalc(calc);
  return normalized && normalized.name ? normalized.name : 'Medida';
}

// Discreet role chip when the manual calculation is not General ('').
function roleChip(calc) {
  const role = calc && typeof calc.role === 'string' ? calc.role : '';
  if (!role) return null;
  const label = roleLabel(role);
  if (!label) return null;
  return el('span', {
    class: 'preset-chip manual-calc-role',
    'data-manual-role': role,
    'data-manual-role-chip': '',
  }, label);
}

function kindTextOf(evaluation, unitSystem) {
  const kind = evaluation.kind;
  const unitLabel = calculationUnitLabel(kind, unitSystem);
  return [calculationKindLabel(kind), unitLabel].filter(Boolean).join(' · ');
}

// Total with its magnitude, e.g. "Área 125.00 sq ft" or "Unidad 24 EA".
function totalWithMagnitude(evaluation, unitSystem) {
  return `${calculationKindLabel(evaluation.kind)} ${formatCalculationValue(evaluation.kind, evaluation.total, unitSystem)}`;
}

// --- Blocks list ---------------------------------------------------------------------

function buildManualCalcCard(calc, lines, unitSystem, callbacks) {
  const evaluation = evaluateManualCalc(calc);
  const label = labelOf(calc);
  const kind = evaluation.kind;
  const lineCount = lines.filter((line) => line.calcId === calc.id).length;

  const openBtn = el('button', {
    type: 'button',
    class: 'calc-card__open',
    'data-manual-open': calc.id,
    'data-calc-open-detail': calc.id,
    'aria-label': `Abrir detalle de ${label}`,
    'data-tip': 'Abrir — muestra el detalle del cálculo manual, su total con magnitud y la tabla de materiales.',
    on: {
      click: () => {
        if (typeof callbacks.onOpenDetail === 'function') callbacks.onOpenDetail(calc);
      },
    },
  },
  el('span', { class: 'calc-card__titles' },
    el('span', { class: 'calc-card__title' }, label, roleChip(calc) ? [' ', roleChip(calc)] : null),
    el('span', { class: 'calc-card__kind', 'data-manual-kind': calc.id }, kindTextOf(evaluation, unitSystem))),
  el('span', { class: 'calc-card__result' },
    el('span', { class: 'calc-card__result-value', 'data-manual-total': calc.id },
      formatCalculationValue(kind, evaluation.total, unitSystem)),
    lineCount > 0
      ? el('span', { class: 'calc-card__result-sub' },
        `${lineCount} ${lineCount === 1 ? 'material' : 'materiales'}`)
      : null));

  const materialBtn = button({
    label: 'Material',
    iconName: 'plus',
    variant: 'secondary',
    className: 'calc-card__btn',
    ariaLabel: `Agregar material al cálculo manual ${label}`,
    onClick: () => {
      if (typeof callbacks.onAddMaterial === 'function') callbacks.onAddMaterial(calc, evaluation);
    },
  });
  materialBtn.dataset.manualAddMaterial = calc.id;
  materialBtn.dataset.tip = 'Material — elige un material visible compatible con la magnitud de este cálculo manual; el formulario permite ajustar la receta y el precio de la línea.';

  const breakdownBtn = button({
    label: 'Desglose',
    iconName: 'list',
    variant: 'secondary',
    className: 'calc-card__btn',
    ariaLabel: `Ver desglose de ${label}`,
    onClick: () => {
      if (typeof callbacks.onOpenBreakdown === 'function') callbacks.onOpenBreakdown(calc);
    },
  });
  breakdownBtn.dataset.manualBreakdown = calc.id;
  breakdownBtn.dataset.tip = 'Desglose — abre el detalle del cálculo manual con su total y la tabla de materiales.';

  const editBtn = button({
    label: 'Editar',
    iconName: 'pencil',
    variant: 'secondary',
    className: 'calc-card__btn',
    ariaLabel: `Editar cálculo manual ${label}`,
    onClick: () => {
      if (typeof callbacks.onEdit === 'function') callbacks.onEdit(calc);
    },
  });
  editBtn.dataset.manualEdit = calc.id;
  editBtn.dataset.tip = 'Editar — abre la calculadora para cambiar el nombre, el rol, el total o su magnitud; si cambian el rol o la magnitud avisa de las líneas incompatibles.';

  const duplicateBtn = button({
    label: 'Duplicar',
    iconName: 'copy',
    variant: 'secondary',
    className: 'calc-card__btn',
    ariaLabel: `Duplicar cálculo manual ${label}`,
    onClick: () => {
      if (typeof callbacks.onDuplicate === 'function') callbacks.onDuplicate(calc);
    },
  });
  duplicateBtn.dataset.manualDuplicate = calc.id;
  duplicateBtn.dataset.tip = 'Duplicar — crea una copia del cálculo manual con su total, magnitud y materiales.';

  const removeBtn = button({
    label: 'Quitar',
    iconName: 'trash',
    variant: 'danger',
    className: 'calc-card__btn',
    ariaLabel: `Quitar cálculo manual ${label}`,
    onClick: () => {
      if (typeof callbacks.onRemove === 'function') callbacks.onRemove(calc);
    },
  });
  removeBtn.dataset.manualRemove = calc.id;
  removeBtn.dataset.tip = 'Quitar — quita este cálculo manual de la nota; si tiene materiales, avisa antes de eliminarlos.';

  const deleteBtn = button({
    label: 'Eliminar',
    iconName: 'trash',
    variant: 'danger',
    className: 'calc-card__btn',
    ariaLabel: `Eliminar cálculo manual ${label}`,
    onClick: () => {
      if (typeof callbacks.onDelete === 'function') callbacks.onDelete(calc);
    },
  });
  deleteBtn.dataset.manualDelete = calc.id;
  deleteBtn.dataset.tip = 'Eliminar — borra este cálculo manual; si tiene materiales, avisa antes de eliminarlos.';

  return el('li', {
    class: 'calc-card manual-calc-card',
    'data-manual-calc': calc.id,
    'data-calc-id': calc.id,
    'data-manual-calc-role': calc.role || '',
    'data-calc-available': 'true',
  },
  openBtn,
  el('div', {
    class: 'calc-card__actions',
    role: 'group',
    'aria-label': `Acciones de ${label}`,
  }, materialBtn, breakdownBtn, editBtn, duplicateBtn, removeBtn, deleteBtn));
}

// callbacks: { onOpenDetail(calc), onOpenBreakdown(calc),
//              onAddMaterial(calc, evaluation), onEdit(calc),
//              onDuplicate(calc), onDelete(calc), onMeasure() }
export function buildManualCalcsSection({
  manualCalcs = [],
  lines = [],
  unitSystem,
  onOpenDetail = null,
  onOpenBreakdown = null,
  onAddMaterial = null,
  onEdit = null,
  onDuplicate = null,
  onRemove = null,
  onDelete = null,
  onMeasure = null,
} = {}) {
  const list = Array.isArray(manualCalcs) ? manualCalcs : [];
  const scopeNote = el('p', { class: 'calc-realized__scope', 'data-manual-scope': '' },
    icon('info', 16),
    el('span', {}, 'Cada cálculo manual guarda un total con su magnitud (longitud, área, volumen, unidad o peso); no depende del dibujo. Los materiales se ofrecen según su magnitud.'));

  const section = el('section', {
    class: 'calc-realized manual-calcs',
    'data-manual-calcs': '',
    'aria-labelledby': 'manual-calcs-title',
  },
  el('div', { class: 'calc-section-head' },
    el('div', { class: 'calc-section-titles' },
      el('h3', { class: 'calc-section-title', id: 'manual-calcs-title' }, 'Cálculos manuales'),
      el('span', { class: 'calc-section-meta', 'data-manual-calcs-count': '' },
        `${list.length} ${list.length === 1 ? 'cálculo' : 'cálculos'}`))),
  scopeNote);

  if (!list.length) {
    const measureBtn = button({
      label: 'Cálculo',
      iconName: 'plus',
      variant: 'primary',
      onClick: () => {
        if (typeof onMeasure === 'function') onMeasure();
      },
    });
    measureBtn.dataset.manualEmptyMeasure = 'true';
    measureBtn.dataset.tip = 'Cálculo — abre la calculadora para crear un cálculo con su total y magnitud.';
    const box = emptyState({
      iconName: 'calculator',
      title: 'Sin cálculos manuales',
      text: 'Pulsa «Cálculo» para abrir la calculadora y crear un cálculo con su total y magnitud. Podrás agregarle materiales y costos.',
      action: measureBtn,
    });
    box.dataset.manualEmpty = 'none';
    section.appendChild(box);
    return section;
  }

  const callbacks = {
    onOpenDetail,
    onOpenBreakdown,
    onAddMaterial,
    onEdit,
    onDuplicate,
    onRemove,
    onDelete,
  };
  const cards = el('ul', {
    class: 'calc-card-list',
    'data-manual-calc-list': '',
    'aria-label': 'Cálculos manuales',
  });
  for (const calc of list) cards.appendChild(buildManualCalcCard(calc, lines, unitSystem, callbacks));
  section.appendChild(cards);
  return section;
}

// --- Full-center detail view ---------------------------------------------------------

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
  evaluation,
  calc,
  selected,
  onSelectLine,
  onEditLine,
  onDeleteLine,
}) {
  const calcLabel = labelOf(calc);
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
  deleteBtn.dataset.tip = 'Quitar — quita esta línea de material del cálculo manual después de confirmar.';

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

  const row = el('div', {
    class: selected
      ? 'calc-mat-row calc-mat-row--line calc-mat-row--selected'
      : 'calc-mat-row calc-mat-row--line',
    role: 'row',
    tabindex: '0',
    'aria-selected': selected ? 'true' : 'false',
    'data-material-line': line.id,
    'data-calc-line': line.id,
    'data-calc-id': calc.id,
    'data-material-id': line.materialId || '',
    'data-price-state': hasPrice ? 'priced' : 'unpriced',
  },
  buildCell('Material', el('span', { class: 'calc-mat__name', title: line.name || 'Material' }, line.name || 'Material'), { extraClass: 'calc-mat-cell--name' }),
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

function valueFor(evaluation, kind, unitSystem) {
  return {
    label: 'Total',
    text: formatCalculationValue(kind, evaluation.total, unitSystem),
    sub: calculationUnitLabel(kind, unitSystem) || null,
  };
}

// Manual calculations only show their total with magnitude: no stored
// dimensions and no written operation. Rendered as a single line
// "Total · Área 125.00 sq ft" / "Total · Unidad 24 EA".
function buildBreakdown({ calc, evaluation, kind, unitSystem }) {
  const fullText = totalWithMagnitude(evaluation, unitSystem);
  const line = el('p', {
    class: 'manual-calc-breakdown__line',
    'data-calc-breakdown-list': '',
    'data-calc-item': 'total',
  },
  'Total',
  ' · ',
  el('span', {
    class: 'manual-calc-breakdown__value',
    'data-manual-total-magnitude': kind,
  }, fullText));

  return el('section', {
    class: 'calc-detail-section calc-detail-breakdown manual-calc-breakdown',
    id: 'calc-detail-breakdown',
    tabindex: '-1',
    'aria-labelledby': 'calc-detail-breakdown-title',
    'data-calc-breakdown-section': calc.id,
    'data-manual-breakdown': calc.id,
  },
  el('div', { class: 'calc-detail-section__head' },
    el('h3', { class: 'calc-detail-section__title', id: 'calc-detail-breakdown-title' }, 'Desglose'),
    el('span', { class: 'calc-detail-section__meta' }, 'Total con magnitud',
      roleChip(calc) ? [' · ', roleChip(calc)] : null)),
  line);
}

function buildMaterialsSection({ calc, evaluation, calcLines, unitSystem, selectedLineId, selectedLineMissing, callbacks }) {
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
      'aria-label': `Materiales de ${labelOf(calc)}`,
      'data-calc-mat-table': '',
    },
    buildHeadRow(),
    el('div', { class: 'calc-mat-body', role: 'rowgroup' },
      calcLines.map((line) => buildLineRow({
        line,
        evaluation,
        calc,
        selected: line.id === selectedLineId,
        onSelectLine: callbacks.onSelectLine,
        onEditLine: callbacks.onEditLine,
        onDeleteLine: callbacks.onDeleteLine,
      }))));
    body = el('div', { class: 'calc-mat-box', 'data-calc-mat-box': '' },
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

// host: { calc, lines, unitSystem, selectedLineId, selectedLineMissing?,
//         onBack, onAddMaterial, onEdit, onRemove, onSelectLine,
//         onEditLine, onDeleteLine }
export function buildManualCalcDetailView({
  calc,
  lines = [],
  unitSystem,
  selectedLineId = null,
  selectedLineMissing = false,
  onBack = null,
  onAddMaterial = null,
  onEdit = null,
  onRemove = null,
  onSelectLine = null,
  onEditLine = null,
  onDeleteLine = null,
} = {}) {
  const evaluation = evaluateManualCalc(calc);
  const label = labelOf(calc);
  const kind = evaluation.kind;
  const value = valueFor(evaluation, kind, unitSystem);
  const calcLines = (Array.isArray(lines) ? lines : []).filter((line) => line.calcId === calc.id);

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
  backBtn.dataset.tip = 'Volver — regresa a la lista de cálculos manuales.';

  const materialBtn = button({
    label: 'Material',
    iconName: 'plus',
    variant: 'primary',
    className: 'calc-detail__btn',
    ariaLabel: `Agregar material al cálculo manual ${label}`,
    onClick: () => {
      if (typeof onAddMaterial === 'function') onAddMaterial(calc, evaluation);
    },
  });
  materialBtn.dataset.calcDetailMaterial = calc.id;
  materialBtn.dataset.tip = 'Material — elige un material visible compatible con la magnitud de este cálculo manual.';

  const editBtn = button({
    label: 'Editar',
    iconName: 'pencil',
    variant: 'secondary',
    className: 'calc-detail__btn',
    ariaLabel: `Editar cálculo manual ${label}`,
    onClick: () => {
      if (typeof onEdit === 'function') onEdit(calc);
    },
  });
  editBtn.dataset.manualDetailEdit = calc.id;
  editBtn.dataset.tip = 'Editar — abre la calculadora para cambiar el nombre, el rol, el total o su magnitud; si cambian el rol o la magnitud avisa de las líneas incompatibles.';

  const removeBtn = button({
    label: 'Quitar',
    iconName: 'trash',
    variant: 'danger',
    className: 'calc-detail__btn',
    ariaLabel: `Quitar cálculo manual ${label}`,
    onClick: () => {
      if (typeof onRemove === 'function') onRemove(calc);
    },
  });
  removeBtn.dataset.calcDetailRemove = calc.id;
  removeBtn.dataset.tip = 'Quitar — quita este cálculo manual; si tiene materiales, avisa antes de eliminarlos.';

  const header = el('header', { class: 'calc-detail-head' },
    el('div', { class: 'calc-detail-head__top' },
      el('div', { class: 'calc-detail-head__titles' },
        el('span', { class: 'kicker' }, 'Datos del cálculo'),
        el('h2', { class: 'calc-detail-head__title', id: 'calc-detail-title' }, label),
        roleChip(calc)
          ? el('span', { class: 'calc-detail-head__role', 'data-manual-detail-role': calc.role || '' }, roleChip(calc))
          : null,
        el('span', { class: 'calc-detail-head__kind', 'data-calc-kind': calc.id }, kindTextOf(evaluation, unitSystem))),
      el('div', { class: 'calc-detail-head__result', 'data-calc-detail-result': '' },
        el('span', { class: 'calc-detail-head__result-label' }, value.label),
        el('span', { class: 'calc-detail-head__result-value', 'data-calc-detail-total': calc.id }, value.text),
        value.sub ? el('span', { class: 'calc-detail-head__result-sub' }, value.sub) : null)),
    el('div', { class: 'calc-detail-head__actions' }, backBtn, materialBtn, editBtn, removeBtn));

  return el('div', {
    class: 'calc-detail-view manual-calc-detail',
    'data-calc-detail': calc.id,
    'data-manual-detail': calc.id,
    'data-manual-calc-role': calc.role || '',
    'aria-labelledby': 'calc-detail-title',
  },
  header,
  buildBreakdown({ calc, evaluation, kind, unitSystem }),
  buildMaterialsSection({
    calc,
    evaluation,
    calcLines,
    unitSystem,
    selectedLineId,
    selectedLineMissing: Boolean(selectedLineMissing),
    callbacks: { onSelectLine, onEditLine, onDeleteLine },
  }));
}
