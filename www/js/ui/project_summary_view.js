// DOM builders for the "Resumen de mediciones y totales" section of the
// project screen (ui/project_screen.js). All data comes from the pure model
// calc/project_summary.js:
//   - buildSummaryCalcsTable: Table 1 "Cálculos realizados"
//     (Medición | Cálculo | Total | Unidad). One row per realized calculation
//     of every included measurement; unavailable calculations show "—" plus a
//     discreet "No disponible" badge;
//   - buildSummaryMaterialsTable: Table 2 "Materiales y costos" (Material |
//     Unidad de compra | Costo unitario | Compra total sugerida | Rinde la
//     compra | Monto) with the closing "Total costo de mediciones" row;
//   - buildSummaryNotes: closing notes block, rendered only when there is
//     something pending (unpriced lines, calculations without quoted
//     materials); it reuses the existing warning flash style and never blocks.
// Landscape: aligned grid tables with numeric columns right-aligned.
// Portrait (<= 1000 px, CSS in css/screens/project.css): rows become stacked
// cards with visible cell labels. Tokens only.

import { el } from '../core/dom.js';
import { badge, flash } from './components.js';

// One labelled cell. The label is visually hidden in landscape and shown as
// the card label in portrait; the value is always wrapped in a single node so
// both layouts keep exactly two children per cell.
function buildCell(label, valueNode, { numeric = false } = {}) {
  return el('div', {
    class: numeric ? 'summary-table__cell summary-table__cell--num' : 'summary-table__cell',
  },
  el('span', { class: 'summary-table__label' }, label),
  el('div', { class: 'summary-table__value-wrap' }, valueNode));
}

function buildColumnHeads(columns, rowClass) {
  return el('div', {
    class: `summary-table__row summary-table__head ${rowClass}`,
    'aria-hidden': 'true',
    role: 'presentation',
  }, columns.map((column) => el('span', {
    class: column.numeric ? 'summary-table__col summary-table__col--num' : 'summary-table__col',
  }, column.label)));
}

function countLabel(count, singular, plural) {
  return count === 1 ? `1 ${singular}` : `${count} ${plural}`;
}

// --- Table 1: realized calculations -------------------------------------------

const CALC_COLUMNS = Object.freeze([
  Object.freeze({ label: 'Medición' }),
  Object.freeze({ label: 'Cálculo' }),
  Object.freeze({ label: 'Total', numeric: true }),
  Object.freeze({ label: 'Unidad' }),
]);

function buildCalcRow(row) {
  const calcValue = row.status === 'unavailable'
    ? [
      el('span', { class: 'summary-table__name' }, row.calcLabel),
      badge({
        label: 'No disponible',
        tone: 'warn',
        title: 'Sin datos en el dibujo · no disponible',
      }),
    ]
    : el('span', { class: 'summary-table__name' }, row.calcLabel);
  const totalNode = el('span', {
    class: row.status === 'ok'
      ? 'summary-table__value'
      : 'summary-table__value summary-table__value--muted',
    'data-calc-row-total': '',
  }, row.totalText);

  return el('div', {
    class: 'summary-table__row summary-table__row--calc',
    'data-summary-calc-row': '',
    'data-calc-id': row.calcId,
    'data-calc-status': row.status,
  },
  buildCell('Medición', el('span', { class: 'summary-table__name' }, row.measurementTitle)),
  buildCell('Cálculo', calcValue),
  buildCell('Total', totalNode, { numeric: true }),
  buildCell('Unidad', el('span', { class: 'summary-table__unit' }, row.unitText)));
}

export function buildSummaryCalcsTable(calculations) {
  const data = calculations && Array.isArray(calculations.rows) ? calculations : { rows: [] };
  const section = el('section', {
    class: 'project-summary__block',
    'data-summary-block': 'calculations',
  },
  el('div', { class: 'project-summary__block-head' },
    el('h3', { class: 'project-summary__block-title' }, 'Cálculos realizados'),
    el('span', { class: 'project-summary__block-meta', 'data-summary-calcs-count': '' },
      countLabel(data.rows.length, 'cálculo', 'cálculos'))),
  el('div', { class: 'summary-table', 'data-summary-table': 'calculations' },
    buildColumnHeads(CALC_COLUMNS, 'summary-table__row--calc'),
    data.rows.length
      ? el('div', { class: 'summary-table__list' }, data.rows.map(buildCalcRow))
      : el('p', { class: 'summary-table__empty', 'data-summary-empty': 'calculations' },
        'Sin cálculos realizados en las mediciones incluidas')));
  return section;
}

// --- Table 2: materials and costs ----------------------------------------------

const MATERIAL_COLUMNS = Object.freeze([
  Object.freeze({ label: 'Material' }),
  Object.freeze({ label: 'Unidad de compra' }),
  Object.freeze({ label: 'Costo unitario', numeric: true }),
  Object.freeze({ label: 'Compra total sugerida', numeric: true }),
  Object.freeze({ label: 'Rinde la compra', numeric: true }),
  Object.freeze({ label: 'Monto', numeric: true }),
]);

function buildMaterialRow(row) {
  const unitPriceText = row.unitPriceState === 'uniform'
    ? el('span', { class: 'summary-table__value summary-table__value--money', 'data-material-unit-price': '' }, row.unitPriceText)
    : el('span', { class: 'summary-table__value summary-table__value--muted', 'data-material-unit-price': '' }, row.unitPriceText);
  const yieldText = row.yieldKind
    ? el('span', { class: 'summary-table__value', 'data-material-yield': '' }, row.yieldText)
    : el('span', { class: 'summary-table__value summary-table__value--muted', 'data-material-yield': '' }, row.yieldText);
  let amountNode;
  if (row.amountState === 'unpriced') {
    amountNode = badge({ label: 'Sin cotizar', tone: 'warn' });
  } else if (row.amountState === 'partial') {
    amountNode = [
      el('span', { class: 'summary-table__value summary-table__value--money', 'data-material-amount': '' }, row.amountText),
      badge({
        label: 'parcial',
        tone: 'warn',
        title: 'Monto parcial: solo suma las líneas con precio; este material tiene líneas sin cotizar.',
      }),
    ];
  } else {
    amountNode = el('span', { class: 'summary-table__value summary-table__value--money', 'data-material-amount': '' }, row.amountText);
  }

  return el('div', {
    class: 'summary-table__row summary-table__row--mat',
    'data-summary-material-row': '',
    'data-material-name': row.name,
    'data-material-unit': row.unit,
    'data-material-amount-state': row.amountState,
  },
  buildCell('Material', el('span', { class: 'summary-table__name' }, row.name)),
  buildCell('Unidad de compra', el('span', { class: 'summary-table__unit' }, row.unit)),
  buildCell('Costo unitario', unitPriceText, { numeric: true }),
  buildCell('Compra total sugerida', el('span', {
    class: 'summary-table__value',
    'data-material-purchase': '',
  }, row.purchaseText), { numeric: true }),
  buildCell('Rinde la compra', yieldText, { numeric: true }),
  buildCell('Monto', amountNode, { numeric: true }));
}

export function buildSummaryMaterialsTable(materials) {
  const data = materials && Array.isArray(materials.rows) ? materials : { rows: [], totalText: '—' };
  const totalText = typeof data.totalText === 'string' ? data.totalText : '—';
  const table = el('div', { class: 'summary-table', 'data-summary-table': 'materials' },
    buildColumnHeads(MATERIAL_COLUMNS, 'summary-table__row--mat'),
    data.rows.length
      ? el('div', { class: 'summary-table__list' }, data.rows.map(buildMaterialRow))
      : el('p', { class: 'summary-table__empty', 'data-summary-empty': 'materials' },
        'Sin materiales en las mediciones incluidas'),
    el('div', { class: 'summary-table__total', 'data-summary-materials-total': '' },
      el('span', { class: 'summary-table__total-label' }, 'Total costo de mediciones'),
      el('span', {
        class: 'summary-table__total-value',
        'data-summary-material-total-value': '',
      }, totalText)));

  return el('section', {
    class: 'project-summary__block',
    'data-summary-block': 'materials',
  },
  el('div', { class: 'project-summary__block-head' },
    el('h3', { class: 'project-summary__block-title' }, 'Materiales y costos'),
    el('span', { class: 'project-summary__block-meta', 'data-summary-materials-count': '' },
      countLabel(data.rows.length, 'material', 'materiales'))),
  table);
}

// --- Closing notes -----------------------------------------------------------------

// Returns null when there is nothing pending (no empty block is rendered).
export function buildSummaryNotes(notes) {
  if (!Array.isArray(notes) || !notes.length) return null;
  const items = notes.map((note) => {
    const node = flash({ tone: note.tone || 'warn', title: note.title, text: note.text });
    node.dataset.summaryNote = note.id;
    if (note.id === 'unpriced') {
      node.dataset.projectCostWarning = 'unpriced';
      node.dataset.unpricedCount = String(note.count);
    }
    if (note.id === 'calcs-without-material') {
      node.dataset.calcsWithoutMaterial = String(note.count);
    }
    return node;
  });
  return el('div', { class: 'project-summary__notes', 'data-summary-notes': '' },
    el('h3', { class: 'project-summary__notes-title' }, 'Notas y recomendaciones'),
    items);
}
