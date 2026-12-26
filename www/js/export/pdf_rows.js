// PDF report rows and blocks (pure module, no DOM/jsPDF/storage): material
// lines and groups of one measurement/note, per-measurement blocks (header,
// plan image, calculations table, materials table, subtotal), the consolidated
// calculations of the project (drawing + manual, role, status and O8 totals by
// magnitude) and the consolidated materials table (same grouping rules as the
// project summary, exact quantity sum, O3 compact purchase detail).

import { formatNumber } from '../core/format.js';
import { MODE_LABELS } from '../core/model.js';
import {
  evaluateCalculation,
  formatCalculationValue,
  getCalculation,
  measurementCountsInTotals,
  normalizeCalculations,
} from '../calc/calculations.js';
import { evaluateManualCalc, normalizeManualCalcs } from '../calc/manual_calcs.js';
import { buildMaterialRows } from '../calc/project_summary.js';
import {
  calculateMeasurementCosts,
  computeLineSubtotal,
  normalizeUnitPrice,
} from '../calc/costs.js';
import { formatMaterialQuantity } from '../calc/materials.js';
import { formatExtraPct, PURCHASE_DETAIL_LABELS } from '../calc/purchase_detail.js';
import { hasDrawablePlan, realizedCalculationIds } from './pdf_config.js';
import {
  describeMaterialParams,
  formatPdfMoney,
  isObject,
  listOf,
  trimText,
} from './pdf_format.js';
import { purchaseDetailForLine } from './pdf_purchase.js';

const INCLUDE_MANUAL_CALCS = Object.freeze({ includeManualCalcs: true });
const DASH = '—';
const KIND_ORDER = Object.freeze(['area', 'length', 'volume', 'count', 'weight']);
const KIND_LABELS = Object.freeze({
  area: 'Área',
  length: 'Longitud',
  volume: 'Volumen',
  count: 'Unidad',
  weight: 'Peso',
});

export function normalizedMode(measurement) {
  return isObject(measurement) && measurement.mode === 'note' ? 'note' : 'measured';
}

export function pdfModeLabel(mode) {
  if (mode === 'note') return MODE_LABELS.note;
  if (mode === 'measured') return MODE_LABELS.measured;
  return MODE_LABELS[mode] || MODE_LABELS.measured;
}

// "Con contenido" / "Sin contenido" for the report blocks: notes need text or
// manual calculations; plans need a drawing or realized calculations.
export function hasMeasurementContent(measurement) {
  if (!isObject(measurement)) return false;
  if (normalizedMode(measurement) === 'note') {
    return Boolean(trimText(measurement.noteText) || normalizeManualCalcs(measurement.manualCalcs).length);
  }
  return Boolean(
    hasDrawablePlan(measurement)
    || normalizeCalculations(measurement.calculations).length
    || trimText(measurement.noteText),
  );
}

export function pdfStatusLabel(measurement) {
  return hasMeasurementContent(measurement) ? 'Con contenido' : 'Sin contenido';
}

// --- Material lines and groups -------------------------------------------------

export function buildMaterialRow(line, includeCosts, unitSystem, { baseTotal = null, kind = 'area' } = {}) {
  const unitPrice = normalizeUnitPrice(line.unitPrice);
  const priced = unitPrice !== null;
  const subtotal = priced ? computeLineSubtotal(line.purchase, unitPrice) : null;
  const exact = Number(line.exact);
  const purchase = Number(line.purchase);
  const purchaseDetail = purchaseDetailForLine({ line, baseTotal, kind, unitSystem, includeCost: includeCosts });
  return {
    material: trimText(line.name, 'Material'),
    params: describeMaterialParams(line, unitSystem),
    exact: formatNumber(Number.isFinite(exact) ? exact : 0, 2),
    purchase: formatMaterialQuantity(Number.isFinite(purchase) ? purchase : 0),
    unit: trimText(line.unit, 'unidad'),
    unitPrice: includeCosts ? (priced ? formatPdfMoney(unitPrice) : 'Sin cotizar') : '',
    subtotal: includeCosts ? (priced ? formatPdfMoney(subtotal) : 'Sin cotizar') : '',
    detail: purchaseDetail.text,
    purchaseDetail,
    priced,
    cellColors: includeCosts && !priced ? { unitPrice: 'warn', subtotal: 'warn' } : null,
  };
}

export function buildMaterialGroup(calcId, label, calcLines, includeCosts, unitSystem, { baseTotal = null, kind = 'area' } = {}) {
  const rows = calcLines.map((line) => buildMaterialRow(line, includeCosts, unitSystem, { baseTotal, kind }));
  const unpricedCount = rows.filter((row) => !row.priced).length;
  return {
    calcId,
    label,
    lines: rows,
    lineCount: rows.length,
    pricedCount: rows.length - unpricedCount,
    unpricedCount,
  };
}

function buildManualMaterialGroups(measurement, includeCosts, unitSystem) {
  const manualCalcs = normalizeManualCalcs(measurement.manualCalcs);
  if (!manualCalcs.length) return [];
  const lines = listOf(measurement.materialLines).filter(isObject);
  if (!lines.length) return [];
  const subgroups = [];
  for (const calc of manualCalcs) {
    const calcLines = lines.filter((line) => line.calcId === calc.id);
    if (!calcLines.length) continue;
    const evaluation = evaluateManualCalc(calc);
    const baseTotal = evaluation.available && evaluation.hasTotal ? evaluation.total : null;
    const label = evaluation.label || calc.name || 'Medida';
    subgroups.push(buildMaterialGroup(calc.id, label, calcLines, includeCosts, unitSystem, {
      baseTotal,
      kind: evaluation.kind,
    }));
  }
  return subgroups;
}

export function buildMeasurementMaterialGroups(measurement, includeCosts, unitSystem) {
  if (!isObject(measurement)) return [];
  if (normalizedMode(measurement) === 'note') {
    return buildManualMaterialGroups(measurement, includeCosts, unitSystem);
  }
  const lines = listOf(measurement.materialLines).filter(isObject);
  if (!lines.length) return [];
  const order = realizedCalculationIds(measurement);
  if (!order.length) return [];
  const byCalc = new Map();
  for (const line of lines) {
    if (typeof line.calcId !== 'string' || !order.includes(line.calcId)) continue;
    if (!byCalc.has(line.calcId)) byCalc.set(line.calcId, []);
    byCalc.get(line.calcId).push(line);
  }
  const subgroups = [];
  for (const calcId of order) {
    const calcLines = byCalc.get(calcId);
    if (!calcLines || !calcLines.length) continue;
    const definition = getCalculation(calcId);
    const evaluation = evaluateCalculation(calcId, measurement.drawing);
    const baseTotal = evaluation.available && evaluation.hasTotal && evaluation.total !== null
      ? evaluation.total
      : null;
    const kind = evaluation.kind || (definition ? definition.kind : 'area');
    const label = evaluation.label || (definition ? definition.label : calcId);
    subgroups.push(buildMaterialGroup(calcId, label, calcLines, includeCosts, unitSystem, { baseTotal, kind }));
  }
  return subgroups;
}

// --- Per-measurement calculation entries ---------------------------------------

function buildRealizedEntry(entry, measurement, unitSystem) {
  const evaluation = evaluateCalculation(entry.calcId, measurement.drawing);
  const definition = getCalculation(entry.calcId);
  const label = evaluation.label || (definition ? definition.label : entry.calcId);
  const kind = evaluation.kind;
  const available = evaluation.available === true;
  const hasTotal = available && evaluation.hasTotal === true && evaluation.total !== null;
  let status = 'unavailable';
  let resultText = 'No disponible';
  if (available && hasTotal) {
    status = 'ok';
    resultText = formatCalculationValue(kind, evaluation.total, unitSystem);
  } else if (available) {
    status = 'list';
    resultText = 'Sin suma';
  }
  let detail = '';
  if (available && Array.isArray(evaluation.items) && evaluation.items.length) {
    const parts = evaluation.items.map((item) => {
      const tag = item.detail ? `${item.label} (${item.detail})` : item.label;
      return `${tag}: ${formatCalculationValue(kind, item.value, unitSystem)}`;
    });
    detail = `Desglose: ${parts.join(' · ')}`;
  }
  const roleLabelText = evaluation.roleLabel || '';
  return {
    calcId: entry.calcId,
    label,
    unitText: (definition && definition.unitLabel) ? definition.unitLabel : '',
    available,
    hasTotal,
    totalText: hasTotal ? resultText : null,
    resultText,
    status,
    statusText: status === 'ok' ? 'OK' : (status === 'list' ? 'Sin suma' : 'No disponible'),
    role: evaluation.role || null,
    roleLabel: roleLabelText,
    roleText: roleLabelText || 'General',
    detail,
    cellColors: status === 'ok' ? null : { result: 'warn' },
  };
}

function buildManualEntry(calc, measurement, unitSystem) {
  const evaluation = evaluateManualCalc(calc);
  const kind = evaluation.kind;
  const label = evaluation.label || calc.name || 'Medida';
  const available = evaluation.available === true;
  const hasTotal = available && evaluation.hasTotal === true;
  const totalText = hasTotal ? formatCalculationValue(kind, evaluation.total, unitSystem) : 'No disponible';
  const kindLabel = KIND_LABELS[kind] || '';
  const totalLine = kindLabel ? `Total · ${kindLabel} ${totalText}` : `Total · ${totalText}`;
  const roleLabelText = evaluation.role && evaluation.roleLabel ? evaluation.roleLabel : '';
  return {
    calcId: calc.id,
    label,
    role: evaluation.role || null,
    roleLabel: roleLabelText,
    roleText: roleLabelText || 'General',
    kind,
    kindLabel,
    unitText: kind === 'count' ? 'EA' : '',
    available,
    hasTotal,
    totalText,
    resultText: totalText,
    totalLine,
    status: available ? 'ok' : 'unavailable',
    statusText: available ? 'OK' : 'No disponible',
    cellColors: available ? null : { result: 'warn' },
  };
}

function buildManualEntries(measurement, unitSystem) {
  return normalizeManualCalcs(measurement.manualCalcs)
    .map((calc) => buildManualEntry(calc, measurement, unitSystem));
}

// --- Per-measurement / note blocks ---------------------------------------------

export function buildMeasurementBlocks(measurements, { sections, unitSystem, planImages }) {
  const imageOf = (id) => {
    if (!sections.plans || !planImages) return null;
    const source = typeof planImages.get === 'function' ? planImages.get(id) : planImages[id];
    if (!isObject(source) || typeof source.dataUrl !== 'string' || !source.dataUrl) return null;
    return {
      dataUrl: source.dataUrl,
      format: typeof source.format === 'string' && source.format ? source.format : 'JPEG',
      width: Number(source.width) || 0,
      height: Number(source.height) || 0,
    };
  };

  return listOf(measurements).filter(isObject).map((measurement) => {
    const mode = normalizedMode(measurement);
    const drawable = hasDrawablePlan(measurement);
    const content = hasMeasurementContent(measurement);
    const block = {
      id: measurement.id,
      title: trimText(measurement.title, mode === 'note' ? 'Nota sin título' : 'Medición sin título'),
      mode,
      modeLabel: pdfModeLabel(measurement.mode),
      statusLabel: content ? 'Con contenido' : 'Sin contenido',
      hasContent: content,
      includeInTotals: measurement.includeInTotals === true,
      countsInTotals: measurementCountsInTotals(measurement, INCLUDE_MANUAL_CALCS),
      image: drawable && sections.plans ? imageOf(measurement.id) : null,
      noteText: trimText(measurement.noteText),
      calculations: null,
      calcNotice: null,
      manualCalcs: null,
      materialGroups: null,
      materialNotice: null,
      subtotalText: null,
      subtotalValue: null,
      unpricedCount: 0,
      isPartial: false,
    };
    if (!content) return block;
    if (mode === 'note') {
      const entries = buildManualEntries(measurement, unitSystem);
      if (entries.length) block.manualCalcs = entries;
      else block.calcNotice = 'Sin cálculos manuales: agrega cálculos en la pantalla Cálculos.';
    } else if (!drawable) {
      block.calcNotice = 'Sin dibujo: no hay cálculos para esta medición.';
    } else {
      const realized = normalizeCalculations(measurement.calculations);
      const entries = realized.map((entry) => buildRealizedEntry(entry, measurement, unitSystem));
      if (entries.length) block.calculations = entries;
      else block.calcNotice = 'Sin cálculos realizados: agrega cálculos en la pantalla Cálculos.';
    }
    const includeCosts = sections.costs === true;
    const groups = buildMeasurementMaterialGroups(measurement, includeCosts, unitSystem);
    if (groups.length) {
      block.materialGroups = groups;
      if (includeCosts) {
        const costs = calculateMeasurementCosts(measurement, INCLUDE_MANUAL_CALCS);
        block.subtotalText = formatPdfMoney(costs.subtotalMateriales);
        block.subtotalValue = costs.subtotalMateriales;
        block.unpricedCount = costs.unpricedCount;
        block.isPartial = costs.isPartial === true;
      }
    } else if (block.calculations || block.manualCalcs) {
      block.materialNotice = mode === 'note' ? 'Sin materiales en esta nota.' : 'Sin materiales en esta medición.';
    }
    return block;
  });
}

// --- Consolidated calculations (section 3) --------------------------------------

export function buildProjectCalculations(measurements, unitSystem) {
  const rows = [];
  const sums = new Map();
  let unavailableCount = 0;
  const addTotal = (kind, total) => {
    if (!Number.isFinite(total)) return;
    if (!sums.has(kind)) sums.set(kind, { value: 0, count: 0 });
    const entry = sums.get(kind);
    entry.value += total;
    entry.count += 1;
  };
  for (const measurement of listOf(measurements).filter(isObject)) {
    const measurementId = typeof measurement.id === 'string' ? measurement.id : null;
    const origin = trimText(measurement.title, 'Medición sin título');
    const realized = normalizeCalculations(measurement.calculations);
    for (const entry of realized) {
      const evaluation = evaluateCalculation(entry.calcId, measurement.drawing);
      const definition = getCalculation(entry.calcId);
      const label = evaluation.label || (definition ? definition.label : entry.calcId);
      const kind = evaluation.kind;
      const available = evaluation.available === true;
      const hasTotal = available && evaluation.hasTotal === true && evaluation.total !== null;
      const roleLabelText = evaluation.roleLabel || '';
      let result = 'No disponible';
      let status = 'unavailable';
      let statusText = 'No disponible';
      if (available && hasTotal) {
        result = formatCalculationValue(kind, evaluation.total, unitSystem);
        status = 'ok';
        statusText = 'OK';
        addTotal(kind, evaluation.total);
      } else if (available) {
        result = 'Sin suma';
        status = 'list';
        statusText = 'Sin suma';
      } else {
        unavailableCount += 1;
      }
      rows.push({
        measurementId,
        origin,
        calculation: label,
        result,
        role: roleLabelText || 'General',
        status,
        statusText,
        kind,
        hasTotal: status === 'ok',
        cellColors: status === 'ok' ? null : { result: 'warn', statusText: 'warn' },
      });
    }
    if (measurement.mode === 'note') {
      for (const calc of normalizeManualCalcs(measurement.manualCalcs)) {
        const evaluation = evaluateManualCalc(calc);
        if (!evaluation.available) continue;
        const kind = evaluation.kind;
        const label = evaluation.label || calc.name || 'Medida';
        const hasTotal = evaluation.hasTotal === true;
        let result = 'No disponible';
        let status = 'unavailable';
        let statusText = 'No disponible';
        if (hasTotal) {
          result = formatCalculationValue(kind, evaluation.total, unitSystem);
          status = 'ok';
          statusText = 'OK';
          addTotal(kind, evaluation.total);
        } else {
          unavailableCount += 1;
        }
        const roleLabelText = evaluation.roleLabel || '';
        rows.push({
          measurementId,
          origin,
          calculation: label,
          result,
          role: roleLabelText || 'General',
          status,
          statusText,
          kind,
          hasTotal,
          cellColors: status === 'ok' ? null : { result: 'warn', statusText: 'warn' },
        });
      }
    }
  }
  const totalsByMagnitude = KIND_ORDER.filter((kind) => sums.has(kind)).map((kind) => {
    const entry = sums.get(kind);
    return {
      kind,
      label: KIND_LABELS[kind] || kind,
      totalText: formatCalculationValue(kind, entry.value, unitSystem),
      count: entry.count,
    };
  });
  return { rows, unavailableCount, totalsByMagnitude };
}

// --- Consolidated materials (section 4) -----------------------------------------

function materialKey(line) {
  const name = trimText(line.name, 'Material').toLowerCase();
  const unit = trimText(line.unit, 'unidad').toLowerCase();
  return `${name}\u0000${unit}`;
}

function groupPurchaseDetail(row, stats, unitSystem) {
  const yieldValue = Number(row.yieldValue);
  const hasYield = Boolean(row.yieldKind) && Number.isFinite(yieldValue);
  let yieldText = hasYield ? row.yieldText : DASH;
  let differenceText = DASH;
  let extraText = DASH;
  if (hasYield && stats && stats.hasBase && stats.baseSum > 0) {
    differenceText = formatCalculationValue(row.yieldKind, yieldValue - stats.baseSum, unitSystem);
    try {
      extraText = formatExtraPct((yieldValue / stats.baseSum - 1) * 100);
    } catch (err) {
      extraText = DASH;
    }
  }
  const costText = row.pricedCount > 0 ? row.amountText : DASH;
  return [
    `${PURCHASE_DETAIL_LABELS.purchaseYield}: ${yieldText}`,
    `${PURCHASE_DETAIL_LABELS.difference}: ${differenceText}`,
    `${PURCHASE_DETAIL_LABELS.extraPct}: ${extraText}`,
    `${PURCHASE_DETAIL_LABELS.purchaseCost}: ${costText}`,
  ].join(' · ');
}

function collectMaterialStats(measurements) {
  const stats = new Map();
  const ensure = (key) => {
    if (!stats.has(key)) stats.set(key, { exactSum: 0, baseSum: 0, hasBase: false });
    return stats.get(key);
  };
  for (const measurement of listOf(measurements).filter(isObject)) {
    const lines = listOf(measurement.materialLines).filter(isObject);
    if (!lines.length) continue;
    if (measurement.mode === 'note') {
      const manualById = new Map();
      for (const calc of normalizeManualCalcs(measurement.manualCalcs)) {
        manualById.set(calc.id, evaluateManualCalc(calc));
      }
      for (const line of lines) {
        const st = ensure(materialKey(line));
        const exact = Number(line.exact);
        if (Number.isFinite(exact)) st.exactSum += exact;
        const ev = manualById.get(line.calcId);
        if (ev && ev.available && ev.hasTotal && Number.isFinite(ev.total)) {
          st.baseSum += ev.total;
          st.hasBase = true;
        }
      }
      continue;
    }
    const realized = normalizeCalculations(measurement.calculations);
    const order = realized.map((entry) => entry.calcId);
    if (!order.length) continue;
    const evalById = new Map();
    for (const calcId of order) evalById.set(calcId, evaluateCalculation(calcId, measurement.drawing));
    for (const line of lines) {
      if (typeof line.calcId !== 'string' || !order.includes(line.calcId)) continue;
      const st = ensure(materialKey(line));
      const exact = Number(line.exact);
      if (Number.isFinite(exact)) st.exactSum += exact;
      const ev = evalById.get(line.calcId);
      if (ev && ev.available && ev.hasTotal && Number.isFinite(ev.total)) {
        st.baseSum += ev.total;
        st.hasBase = true;
      }
    }
  }
  return stats;
}

export function buildProjectMaterials(measurements, unitSystem, currency = 'USD') {
  const list = listOf(measurements).filter(isObject);
  const baseRows = buildMaterialRows(list, unitSystem, currency, INCLUDE_MANUAL_CALCS);
  const stats = collectMaterialStats(list);
  return baseRows.map((row) => {
    const key = `${row.name.toLowerCase()}\u0000${row.unit.toLowerCase()}`;
    const st = stats.get(key) || { exactSum: 0, baseSum: 0, hasBase: false };
    let statusText = 'Sin cotizar';
    if (row.amountState === 'priced') statusText = 'Cotizado';
    else if (row.amountState === 'partial') statusText = 'Parcial';
    const cellColors = {};
    if (row.amountState === 'unpriced') {
      cellColors.unitPrice = 'warn';
      cellColors.amount = 'warn';
      cellColors.statusText = 'warn';
    } else if (row.amountState === 'partial') {
      cellColors.amount = 'warn';
      cellColors.statusText = 'warn';
    }
    if (row.unitPriceState !== 'uniform') cellColors.unitPrice = cellColors.unitPrice || 'warn';
    return {
      material: row.name,
      exact: formatNumber(Number.isFinite(st.exactSum) ? st.exactSum : 0, 2),
      purchase: row.purchaseText,
      unit: row.unit,
      unitPrice: row.unitPriceText,
      amount: row.amountText,
      statusText,
      state: row.amountState,
      detail: groupPurchaseDetail(row, st, unitSystem),
      cellColors: Object.keys(cellColors).length ? cellColors : null,
    };
  });
}
