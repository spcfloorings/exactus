// "Costos" tab of the full-screen Cálculos screen. Measured mode:
//  - "Incluir en totales" switch bound to includeInTotals with an honest
//    participation state (a measured plan with a drawing and at least one
//    realized calculation counts in the project totals);
//  - every material line of the measurement grouped by realized calculation
//    (read-only summary: material, calculation, rounded purchase, unit price
//    and subtotal, or "Sin cotizar"); prices and parameters are edited from
//    the line's "Personalizar" action in the Cálculos tab;
//  - measurement subtotal of materials, priced/unpriced counts, partial-total
//    warning and the note that labor/adjustment and tax apply once at project
//    level (calc/costs.js);
//  - "Ir a Cálculos" shortcut when there are no lines yet.
// Note keeps its own manual-calculation variant (the measurement type is
// fixed at creation). The editor owns the model; this module only builds DOM
// nodes and calls the editor API.

import { el, replaceContent } from '../core/dom.js';
import { getCalculation } from '../calc/calculations.js';
import {
  computeLineSubtotal,
  formatMoney,
  normalizeUnitPrice,
  summarizeMaterialLines,
  unpricedLinesLabel,
  unpricedLinesTitle,
} from '../calc/costs.js';
import { formatPurchaseWithUnit, normalizeMaterialLines } from '../calc/materials.js';
import { normalizeManualCalcs } from '../calc/manual_calcs.js';
import { hasDrawingContent } from '../canvas/drawing_render.js';
import { badge, button, emptyState, flash } from './components.js';
import { describeLineParamsText } from './material_form.js';

function switchTrack() {
  return el('span', { class: 'switch__track', 'aria-hidden': 'true' },
    el('span', { class: 'switch__thumb' }));
}

// Shared "Costos" tab content. variant 'measured' uses the live drawing
// editor API (unchanged); variant 'note' reads the measurement of Notas y
// Cálculo (manual calculations + material lines) and persists "Incluir en
// totales" through onSetIncludeInTotals.
function buildCostsPanel({
  measurement,
  project,
  editor,
  onGoToCalcs = null,
  variant = 'measured',
  onSetIncludeInTotals = null,
  getMeasurement = null,
}) {
  const isNote = variant === 'note' || (measurement && measurement.mode === 'note');
  const currentMeasurement = () => (typeof getMeasurement === 'function' ? getMeasurement() : measurement);
  const unitSystem = project && project.unitSystem ? project.unitSystem : 'ft_in_frac';
  const hasEditorSettings = Boolean(!isNote && editor && typeof editor.getMeasurementSettings === 'function');
  const hasEditorLines = Boolean(!isNote && editor && typeof editor.getMaterialLines === 'function');
  const hasEditorCalc = Boolean(!isNote && editor && typeof editor.getCalculations === 'function');
  const hasEditorDrawing = Boolean(!isNote && editor && typeof editor.getDrawing === 'function');

  let announcement = null;
  const root = el('div', { class: 'cost-panel', 'data-costs-panel': isNote ? 'note' : 'measured' });

  function currentDrawing() {
    if (hasEditorDrawing) return editor.getDrawing();
    const m = currentMeasurement();
    return m && m.drawing ? m.drawing : null;
  }

  function readSettings() {
    if (hasEditorSettings) return editor.getMeasurementSettings();
    const m = currentMeasurement() || {};
    return {
      calculations: isNote ? [] : (Array.isArray(m.calculations) ? m.calculations : []),
      manualCalcs: isNote ? normalizeManualCalcs(m.manualCalcs) : [],
      includeInTotals: m.includeInTotals === true,
    };
  }

  function readCalculations() {
    if (hasEditorCalc) {
      const list = editor.getCalculations();
      return Array.isArray(list) ? list : [];
    }
    return readSettings().calculations || [];
  }

  function readLines() {
    if (hasEditorLines) {
      const lines = editor.getMaterialLines();
      return Array.isArray(lines) ? lines : [];
    }
    const m = currentMeasurement() || {};
    if (isNote) {
      return normalizeMaterialLines(m.materialLines, currentDrawing(), null, normalizeManualCalcs(m.manualCalcs));
    }
    return normalizeMaterialLines(m.materialLines, currentDrawing(), readCalculations());
  }

  function setIncludeTotals(flag) {
    announcement = {
      tone: 'ok',
      text: flag
        ? 'La medición se incluirá en los totales del proyecto.'
        : 'La medición quedó fuera de los totales del proyecto.',
    };
    if (isNote) {
      if (typeof onSetIncludeInTotals === 'function') {
        Promise.resolve(onSetIncludeInTotals(flag)).catch((err) => {
          console.error('[costs] No se pudo guardar la participación en totales', err);
        });
      }
      render();
      return;
    }
    if (editor && typeof editor.setMeasurementSettings === 'function') {
      const pending = editor.setMeasurementSettings({ includeInTotals: flag });
      if (pending && typeof pending.then === 'function') {
        pending.catch((err) => {
          console.error('[costs] No se pudo guardar la participación en totales', err);
        });
      }
    }
    render();
  }

  function calcLabelOf(calcId, manualCalcs = null) {
    if (Array.isArray(manualCalcs)) {
      const manual = manualCalcs.find((item) => item.id === calcId);
      if (manual) return manual.name;
    }
    const def = getCalculation(calcId);
    return def ? def.label : calcId;
  }

  function buildLineNode(line, manualCalcs = null) {
    const price = normalizeUnitPrice(line.unitPrice);
    const hasPrice = price !== null;
    const subtotal = hasPrice ? computeLineSubtotal(line.purchase, price) : null;
    const calcLabel = calcLabelOf(line.calcId, manualCalcs);
    return el('li', {
      class: 'cost-line cost-line--compact',
      'data-cost-line': line.id,
      'data-calc-id': line.calcId || '',
      'data-material-id': line.materialId || '',
      'data-price-state': hasPrice ? 'priced' : 'unpriced',
    },
    el('div', { class: 'cost-line__titles' },
      el('span', { class: 'cost-line__name' }, line.name || 'Material'),
      el('span', { class: 'cost-line__params' }, `Cálculo: ${calcLabel} · ${describeLineParamsText(line, unitSystem)}`)),
    el('div', { class: 'cost-line__figures' },
      el('div', { class: 'cost-line__figure' },
        el('span', { class: 'cost-line__label' }, 'Compra'),
        el('span', { class: 'cost-line__value', 'data-cost-line-qty': '' },
          formatPurchaseWithUnit(line.purchase, line.unit))),
      el('div', { class: 'cost-line__figure' },
        el('span', { class: 'cost-line__label' }, 'Precio unitario'),
        hasPrice
          ? el('span', { class: 'cost-line__value', 'data-cost-line-price': '', 'data-price-state': 'priced' },
            formatMoney(price))
          : el('span', { class: 'cost-line__missing', 'data-cost-line-price': '', 'data-price-state': 'unpriced' },
            badge({ label: 'Sin cotizar', tone: 'warn' }))),
      el('div', { class: 'cost-line__figure cost-line__figure--subtotal' },
        el('span', { class: 'cost-line__label' }, 'Subtotal'),
        el('span', {
          class: hasPrice ? 'cost-line__value cost-line__value--subtotal' : 'cost-line__value cost-line__value--muted',
          'data-cost-line-subtotal': '',
          'data-price-state': hasPrice ? 'priced' : 'unpriced',
        }, hasPrice ? formatMoney(subtotal) : 'Sin cotizar'))));
  }

  function render() {
    const settings = readSettings();
    const inTotals = settings.includeInTotals === true;
    const hasDrawing = isNote ? false : hasDrawingContent(currentDrawing());
    const calculations = isNote ? [] : readCalculations();
    const manualCalcs = isNote ? (settings.manualCalcs || []) : [];
    const lines = readLines();
    const summary = summarizeMaterialLines(lines);
    const countsInTotals = isNote
      ? (inTotals && manualCalcs.length > 0)
      : (inTotals && hasDrawing && calculations.length > 0);
    const children = [];

    if (announcement) {
      const note = flash({ tone: announcement.tone || 'ok', text: announcement.text });
      note.dataset.costAnnounce = 'true';
      children.push(note);
    }

    // Participation in the project totals.
    const participationText = countsInTotals
      ? 'Esta medición suma su subtotal de materiales en los totales del proyecto.'
      : 'Esta medición no cuenta en los totales del proyecto.';
    const includeSwitch = el('button', {
      type: 'button',
      class: 'switch',
      role: 'switch',
      'aria-checked': inTotals ? 'true' : 'false',
      'aria-label': 'Incluir esta medición en los totales del proyecto',
      'data-cost-switch': 'include-totals',
      'data-tip': 'Incluir en totales — la medición suma su subtotal de materiales en el subtotal y el total general del proyecto.',
      on: { click: () => setIncludeTotals(!readSettings().includeInTotals) },
    }, switchTrack());
    children.push(el('section', { class: 'cost-participation', 'aria-label': 'Participación en los totales' },
      el('div', { class: 'cost-participation__row' },
        el('div', { class: 'cost-participation__body' },
          el('span', { class: 'cost-participation__title' }, 'Incluir en totales'),
          el('span', { class: 'cost-participation__text' }, participationText)),
        includeSwitch)));

    if (!inTotals) {
      children.push(flash({
        tone: 'warn',
        title: 'Fuera de los totales del proyecto',
        text: 'Esta medición está excluida: su subtotal se muestra aquí, pero no suma en el resumen del proyecto.',
        action: button({
          label: 'Incluir en totales',
          variant: 'primary',
          className: 'cost-participation__action',
          onClick: () => setIncludeTotals(true),
        }),
      }));
    } else if (isNote) {
      if (!manualCalcs.length) {
        const goBtn = button({
          label: 'Ir a Cálculos',
          iconName: 'calculator',
          variant: 'secondary',
          className: 'cost-participation__action',
          onClick: () => { if (typeof onGoToCalcs === 'function') onGoToCalcs(); },
        });
        goBtn.dataset.costAction = 'go-calcs';
        goBtn.dataset.tip = 'Ir a Cálculos — crea al menos un cálculo con «Cálculo» para que la medición de Notas y Cálculo cuente en los totales.';
        const warn = flash({
          tone: 'warn',
          title: 'Sin cálculos manuales',
          text: 'Una medición de Notas y Cálculo cuenta en los totales del proyecto cuando está incluida en totales y tiene al menos un cálculo manual.',
          action: goBtn,
        });
        warn.dataset.costWarning = 'no-manual-calcs';
        children.push(warn);
      }
    } else if (!hasDrawing) {
      const warn = flash({
        tone: 'warn',
        title: 'Sin dibujo',
        text: 'La medición no tiene geometría en el plano: no cuenta en los totales del proyecto hasta que dibujes espacios, rectángulos o paredes.',
      });
      warn.dataset.costWarning = 'no-drawing';
      children.push(warn);
    } else if (!calculations.length) {
      const goBtn = button({
        label: 'Ir a Cálculos',
        iconName: 'calculator',
        variant: 'secondary',
        className: 'cost-participation__action',
        onClick: () => { if (typeof onGoToCalcs === 'function') onGoToCalcs(); },
      });
      goBtn.dataset.costAction = 'go-calcs';
      goBtn.dataset.tip = 'Ir a Cálculos — agrega al menos un cálculo realizado para que la medición cuente en los totales.';
      const warn = flash({
        tone: 'warn',
        title: 'Sin cálculos realizados',
        text: 'Una medición cuenta en los totales del proyecto cuando tiene dibujo y al menos un cálculo realizado.',
        action: goBtn,
      });
      warn.dataset.costWarning = 'no-calculations';
      children.push(warn);
    }

    // Lines grouped visually by calculation order.
    const linesSection = el('section', { class: 'cost-lines-section', 'aria-labelledby': 'cost-lines-title' },
      el('div', { class: 'cost-section-head' },
        el('h3', { class: 'cost-section-title', id: 'cost-lines-title' }, 'Líneas de materiales'),
        el('span', { class: 'cost-section-meta', 'data-cost-line-count': '' },
          `${lines.length} ${lines.length === 1 ? 'línea' : 'líneas'}`)));
    if (!lines.length) {
      const goBtn = button({
        label: 'Ir a Cálculos',
        iconName: 'calculator',
        variant: 'primary',
        className: 'cost-empty__action',
        disabled: typeof onGoToCalcs !== 'function',
        onClick: () => { if (typeof onGoToCalcs === 'function') onGoToCalcs(); },
      });
      goBtn.dataset.costAction = 'go-calcs';
      goBtn.dataset.tip = 'Ir a Cálculos — abre la pestaña Cálculos para agregar materiales a los cálculos realizados.';
      const box = emptyState({
        iconName: 'tag',
        title: 'Sin líneas de materiales',
        text: isNote
          ? 'Agrega materiales desde la pestaña Cálculos (botón «Material» de cada cálculo manual). Después podrás cotizarlos y personalizarlos allí.'
          : 'Agrega materiales desde la pestaña Cálculos (botón «Material» de cada cálculo realizado). Después podrás cotizarlos y personalizarlos allí.',
        action: goBtn,
      });
      box.dataset.costEmpty = 'no-lines';
      linesSection.appendChild(box);
    } else {
      const list = el('ul', { class: 'cost-line-list' });
      for (const line of lines) list.appendChild(buildLineNode(line, manualCalcs));
      linesSection.appendChild(list);
    }
    children.push(linesSection);

    // Measurement summary.
    const summaryNodes = [
      el('div', { class: 'cost-summary__head' },
        el('h3', { class: 'cost-summary__title', id: 'cost-summary-title' }, 'Costos de la medición'),
        summary.isPartial
          ? el('span', { class: 'badge badge--warn', 'data-cost-partial': '' }, 'Total parcial')
          : (lines.length ? el('span', { class: 'badge badge--ok' }, 'Todo cotizado') : null)),
      el('dl', { class: 'cost-summary__list' },
        el('div', { class: 'cost-summary__row' },
          el('dt', {}, 'Líneas cotizadas'),
          el('dd', { 'data-cost-summary': 'priced' }, `${summary.pricedCount} de ${summary.lineCount}`)),
        el('div', { class: 'cost-summary__row cost-summary__row--total' },
          el('dt', {}, summary.isPartial ? 'Subtotal de materiales (parcial)' : 'Subtotal de materiales'),
          el('dd', { 'data-cost-summary': 'subtotal' }, formatMoney(summary.subtotalMateriales)))),
    ];
    if (summary.isPartial) {
      const warn = flash({
        tone: 'warn',
        title: unpricedLinesTitle(summary.unpricedCount),
        text: `${unpricedLinesLabel(summary.unpricedCount)}: el subtotal es parcial y solo suma líneas con precio. Puedes cotizarlas cuando quieras; no bloquea nada.`,
      });
      warn.dataset.costWarning = 'unpriced';
      warn.dataset.unpricedCount = String(summary.unpricedCount);
      summaryNodes.push(warn);
    }
    summaryNodes.push(el('p', { class: 'cost-summary__note' },
      'La mano de obra/ajustes y el impuesto del proyecto se aplican una sola vez en la pantalla del proyecto. Un material sin precio se marca «Sin cotizar» y nunca bloquea el PDF.'));
    children.push(el('section', {
      class: 'cost-summary',
      'aria-labelledby': 'cost-summary-title',
      'data-cost-summary-section': '',
    }, summaryNodes));

    replaceContent(root, children);
  }

  render();
  return { element: root, update: render };
}

// Factory for the "Costos" tab content (all measurement modes).
export function createCostsTab({
  measurement,
  project = null,
  editor = null,
  onGoToCalcs = null,
  onSetIncludeInTotals = null,
  getMeasurement = null,
} = {}) {
  const mode = measurement && measurement.mode ? measurement.mode : 'note';
  if (mode === 'measured') return buildCostsPanel({ measurement, project, editor, onGoToCalcs });
  return buildCostsPanel({
    measurement,
    project,
    editor: null,
    onGoToCalcs,
    variant: 'note',
    onSetIncludeInTotals,
    getMeasurement,
  });
}
