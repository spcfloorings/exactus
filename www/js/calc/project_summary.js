// Pure project summary for the expandable "Resumen de mediciones y totales"
// section of the project screen. No DOM, no storage and no global state;
// every function tolerates missing or malformed data and never returns NaN.
//
// Source measurements: only the ones that count in totals
// (measurementCountsInTotals in calc/calculations.js: Plano + Cálculos,
// includeInTotals, drawing and at least one realized calculation). This is
// the same rule used by the consolidated geometry and the project costs.
// With the explicit opt-in { includeManualCalcs: true } (default false keeps
// the current output, including the PDF) note measurements with manual
// calculations and includeInTotals are added as normal calculations. Manual
// calculations never report "unavailable": their total and magnitude are
// derived from the typed dimensions (calc/manual_calcs.js).
//
// 1) Calculation rows ("Cálculos realizados"): one row per realized
//    calculation of every included measurement, in project/realized order:
//    measurement title, calculation label, total formatted in the project
//    unit system and short unit label (calculationUnitLabel).
//      - status 'ok': total formatted with formatCalculationValue;
//      - status 'list': angle calculations (available, no sum) -> "Sin suma";
//      - status 'unavailable': no longer available in the drawing -> "—"
//        plus a discreet note in the UI.
//
// 2) Material rows ("Materiales y costos"): material lines of every included
//    measurement grouped by material name (snapshot) + purchase unit, in
//    order of first appearance. For every group:
//      - purchaseTotal: sum of the purchase quantity of its lines;
//      - unit price: the line unit price (unitPrice snapshot) only when every
//        line of the group has the same non-null price; "Varía" when prices
//        differ or some lines are unpriced; "Sin cotizar" when no line has a
//        price;
//      - yield ("Rinde la compra"): sum per line of purchase * coverage per
//        purchase unit according to its mode/config snapshot:
//          coverage: coverageAmount
//          sheet:    sheetWidth * sheetHeight
//          paint:    coveragePerGallon / coats (finished coats of wall area
//                    covered by the purchased gallons)
//          factor (and manual/framing, which are never lines): no covered magnitude
//        expressed in the magnitude of the line's base calculation (area ->
//        sq ft, length -> ft, formatted in the project unit system). "—" when
//        the group does not yield a single magnitude (no yielding line,
//        mixed modes or mixed magnitudes);
//      - amount: sum of the priced line subtotals (purchase * unitPrice,
//        rounded to cents per line exactly like calc/costs.js):
//        "Sin cotizar" when no line is priced, the exact amount when every
//        line is priced, or the partial amount (state 'partial') when only
//        some lines are priced.
//    The closing total ("Total costo de mediciones") is the project subtotal
//    of materials from calculateProjectCosts, so it matches the existing
//    consolidated subtotal to the cent.
//
// 3) Closing notes (only when something is pending; never block):
//      - unpriced lines count of the included measurements (the same count
//        used by the project costs);
//      - realized calculations of included measurements with no quoted
//        material at all (no lines, or every line "Sin cotizar").

import { formatArea, formatLength, formatVolume, getUnitSystem } from '../core/units.js';
import {
  calculationUnitLabel,
  evaluateCalculation,
  formatCalculationValue,
  getCalculation,
  measurementCountsInTotals,
  normalizeCalculations,
} from './calculations.js';
import { evaluateManualCalc, normalizeManualCalcs } from './manual_calcs.js';
import {
  calculateProjectCosts,
  computeLineSubtotal,
  formatMoney,
  normalizeUnitPrice,
  roundMoney,
  unpricedLinesLabel,
  unpricedLinesTitle,
} from './costs.js';
import { formatMaterialQuantity } from './materials.js';
import { manualYieldForMagnitude } from '../data/material_yield.js';
import { normalizeMaterialConfig } from '../data/material_presets.js';

const YIELD_MODES = Object.freeze(['coverage', 'sheet', 'paint', 'manual']);

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function includeManualCalcs(options) {
  return Boolean(isObject(options) && options.includeManualCalcs === true);
}

function trimmedText(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const text = value.trim();
  return text || fallback;
}

// Same quantity rule as summarizeMaterialLines in calc/costs.js.
function purchaseQuantity(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

// Coverage (canonical magnitude units) of one purchase unit for modes that
// have a covered magnitude; null for factor and unknown modes. The manual
// recipe yields yieldAmount units (or a fixed 1 EA for count/Unidad) of the
// calculation magnitude per purchase unit (null while the yield is not
// defined).
export function materialYieldPerUnit(line, magnitude = null) {
  if (!isObject(line) || !YIELD_MODES.includes(line.mode)) return null;
  const config = normalizeMaterialConfig(line.mode, isObject(line.params) ? line.params : {});
  let value = 0;
  if (line.mode === 'coverage') value = config.coverageAmount;
  else if (line.mode === 'sheet') value = config.sheetWidth * config.sheetHeight;
  else if (line.mode === 'paint') value = config.coveragePerGallon / config.coats;
  else value = manualYieldForMagnitude(magnitude, config);
  return Number.isFinite(value) && value > 0 ? value : null;
}

// --- Table 1: realized calculations -------------------------------------------

// options: { includeManualCalcs?: boolean } default false. With true, the
// manual calculations of note measurements are emitted as normal realized
// rows (calculation label = name, total/unit by derived magnitude, always
// available; never "unavailable").
export function buildCalculationRows(measurements, unitSystem, options = {}) {
  const list = Array.isArray(measurements) ? measurements : [];
  const withManual = includeManualCalcs(options);
  const rows = [];
  for (const measurement of list) {
    if (!isObject(measurement)) continue;
    const measurementId = typeof measurement.id === 'string' ? measurement.id : null;
    const measurementTitle = trimmedText(measurement.title, 'Medición sin título');
    const realized = normalizeCalculations(measurement.calculations);
    for (const entry of realized) {
      const evaluation = evaluateCalculation(entry.calcId, measurement.drawing);
      const kind = evaluation.kind;
      const available = evaluation.available === true;
      const hasTotal = available && evaluation.hasTotal === true && evaluation.total !== null;
      let status = 'ok';
      let totalText = '—';
      if (!available) {
        status = 'unavailable';
      } else if (!hasTotal) {
        status = 'list';
        totalText = 'Sin suma';
      } else {
        totalText = formatCalculationValue(kind, evaluation.total, unitSystem);
      }
      rows.push({
        measurementId,
        measurementTitle,
        calcId: entry.calcId,
        calcLabel: evaluation.label || entry.calcId,
        kind,
        unitText: calculationUnitLabel(kind, unitSystem),
        available,
        hasTotal,
        status,
        totalText,
      });
    }
    if (withManual && measurement.mode === 'note') {
      const manualCalcs = normalizeManualCalcs(measurement.manualCalcs);
      for (const calc of manualCalcs) {
        const evaluation = evaluateManualCalc(calc);
        if (!evaluation.available) continue;
        const kind = evaluation.kind;
        rows.push({
          measurementId,
          measurementTitle,
          calcId: calc.id,
          calcLabel: evaluation.label || calc.name,
          kind,
          unitText: calculationUnitLabel(kind, unitSystem),
          available: true,
          hasTotal: true,
          status: 'ok',
          totalText: formatCalculationValue(kind, evaluation.total, unitSystem),
        });
      }
    }
  }
  return rows;
}

// --- Table 2: grouped materials and costs -------------------------------------

function summarizeMaterialGroup(group, unitSystem, currency, manualKinds = null) {
  let purchaseTotal = 0;
  let pricedSubtotal = 0;
  let pricedCount = 0;
  let unpricedCount = 0;
  const pricedValues = [];
  let yieldTotal = 0;
  let yieldKind = null;
  let yieldLines = 0;
  let nonYieldLines = 0;
  let mixedYieldKinds = false;

  for (const line of group.lines) {
    const quantity = purchaseQuantity(line.purchase);
    purchaseTotal += quantity;
    const unitPrice = normalizeUnitPrice(line.unitPrice);
    const subtotal = computeLineSubtotal(quantity, unitPrice);
    if (subtotal === null) {
      unpricedCount += 1;
    } else {
      pricedCount += 1;
      pricedSubtotal += subtotal;
      pricedValues.push(unitPrice);
    }
    const definition = getCalculation(line.calcId);
    let kind = definition && (definition.kind === 'area' || definition.kind === 'length')
      ? definition.kind
      : null;
    if (!kind && manualKinds && typeof line.calcId === 'string' && manualKinds.has(line.calcId)) {
      kind = manualKinds.get(line.calcId);
    }
    const perUnit = kind ? materialYieldPerUnit(line, kind) : null;
    if (perUnit === null) {
      nonYieldLines += 1;
    } else {
      if (yieldKind && yieldKind !== kind) mixedYieldKinds = true;
      else yieldKind = kind;
      yieldLines += 1;
      yieldTotal += quantity * perUnit;
    }
  }

  const lineCount = group.lines.length;
  let unitPriceState = 'unpriced';
  let unitPriceText = 'Sin cotizar';
  if (pricedCount > 0) {
    const firstPrice = pricedValues[0];
    const allSame = pricedValues.every((value) => value === firstPrice);
    if (allSame && pricedCount === lineCount) {
      unitPriceState = 'uniform';
      unitPriceText = formatMoney(firstPrice, currency);
    } else {
      unitPriceState = 'varies';
      unitPriceText = 'Varía';
    }
  }

  const amountValue = roundMoney(pricedSubtotal);
  let amountState = 'unpriced';
  let amountText = 'Sin cotizar';
  if (pricedCount > 0 && unpricedCount === 0) {
    amountState = 'priced';
    amountText = formatMoney(amountValue, currency);
  } else if (pricedCount > 0) {
    amountState = 'partial';
    amountText = formatMoney(amountValue, currency);
  }

  const hasYield = yieldLines > 0 && nonYieldLines === 0 && !mixedYieldKinds && yieldKind !== null;
  let yieldText = '—';
  if (hasYield) {
    yieldText = formatCalculationValue(yieldKind, yieldTotal, unitSystem);
  }

  return {
    name: group.name,
    unit: group.unit,
    lineCount,
    pricedCount,
    unpricedCount,
    purchaseTotal,
    purchaseText: formatMaterialQuantity(purchaseTotal),
    unitPrice: unitPriceState === 'uniform' ? pricedValues[0] : null,
    unitPriceState,
    unitPriceText,
    yieldKind: hasYield ? yieldKind : null,
    yieldValue: hasYield ? yieldTotal : null,
    yieldText,
    amountValue,
    amountState,
    amountText,
  };
}

// options: { includeManualCalcs?: boolean } default false. With true, the
// calcId of a material line may belong to a manual calculation of a note;
// its kind is resolved from the measurement manual calculations so the yield
// ("Rinde la compra") is computed in the manual magnitude too.
export function buildMaterialRows(measurements, unitSystem, currency = 'USD', options = {}) {
  const list = Array.isArray(measurements) ? measurements : [];
  const withManual = includeManualCalcs(options);
  let manualKinds = null;
  if (withManual) {
    manualKinds = new Map();
    for (const measurement of list) {
      if (!isObject(measurement) || measurement.mode !== 'note') continue;
      for (const calc of normalizeManualCalcs(measurement.manualCalcs)) {
        const evaluation = evaluateManualCalc(calc);
        if (evaluation.available) manualKinds.set(calc.id, evaluation.kind);
      }
    }
  }
  const groups = new Map();
  const ordered = [];
  for (const measurement of list) {
    if (!isObject(measurement)) continue;
    // Note material lines belong to manual calculations: they only enter the
    // table with the explicit opt-in (default false = current output/PDF).
    if (measurement.mode === 'note' && !withManual) continue;
    const lines = Array.isArray(measurement.materialLines) ? measurement.materialLines : [];
    for (const line of lines) {
      if (!isObject(line)) continue;
      const name = trimmedText(line.name, 'Material');
      const unit = trimmedText(line.unit, 'unidad');
      const key = `${name.toLowerCase()}\u0000${unit.toLowerCase()}`;
      let group = groups.get(key);
      if (!group) {
        group = { name, unit, lines: [] };
        groups.set(key, group);
        ordered.push(group);
      }
      group.lines.push(line);
    }
  }
  return ordered.map((group) => summarizeMaterialGroup(group, unitSystem, currency, manualKinds));
}

// --- Closing notes --------------------------------------------------------------

// Realized calculations of the given measurements that have no quoted
// material: no lines at all, or every line is "Sin cotizar". With
// { includeManualCalcs: true } the manual calculations of notes count too.
export function countCalcsWithoutQuotedMaterial(measurements, options = {}) {
  const list = Array.isArray(measurements) ? measurements : [];
  const withManual = includeManualCalcs(options);
  let count = 0;
  for (const measurement of list) {
    if (!isObject(measurement)) continue;
    const calcIds = normalizeCalculations(measurement.calculations).map((entry) => entry.calcId);
    if (withManual && measurement.mode === 'note') {
      for (const calc of normalizeManualCalcs(measurement.manualCalcs)) calcIds.push(calc.id);
    }
    const lines = (Array.isArray(measurement.materialLines) ? measurement.materialLines : []).filter(isObject);
    for (const calcId of calcIds) {
      const hasQuoted = lines.some((line) => (
        line.calcId === calcId && normalizeUnitPrice(line.unitPrice) !== null
      ));
      if (!hasQuoted) count += 1;
    }
  }
  return count;
}

export function buildSummaryNotes({ unpricedLines = 0, calcsWithoutQuotedMaterial = 0 } = {}) {
  const notes = [];
  const unpriced = Math.max(0, Math.floor(Number(unpricedLines) || 0));
  if (unpriced > 0) {
    notes.push({
      id: 'unpriced',
      tone: 'warn',
      count: unpriced,
      title: `${unpricedLinesTitle(unpriced)}.`,
      text: `${unpricedLinesLabel(unpriced)}: el total costo de mediciones y el total general son parciales porque solo suman líneas con precio. Las líneas sin cotizar no bloquean nada.`,
    });
  }
  const missing = Math.max(0, Math.floor(Number(calcsWithoutQuotedMaterial) || 0));
  if (missing > 0) {
    notes.push({
      id: 'calcs-without-material',
      tone: 'warn',
      count: missing,
      title: missing === 1
        ? '1 cálculo agregado aún no tiene materiales cotizados.'
        : `${missing} cálculos agregados aún no tienen materiales cotizados.`,
      text: missing === 1
        ? 'Ese cálculo no tiene materiales con precio: agrégale un material o cotízalo en la pantalla Cálculos para que sume en los costos.'
        : 'Esos cálculos no tienen materiales con precio: agrega materiales o cotízalos en la pantalla Cálculos para que sumen en los costos.',
    });
  }
  return notes;
}

// --- Whole summary model ---------------------------------------------------------

// options: { includeManualCalcs?: boolean } default false (identical current
// output, including the PDF). With true, note measurements with manual
// calculations and includeInTotals enter the summary as normal calculations
// and their material lines enter the materials table and closing costs.
export function buildProjectSummary(project, options = {}) {
  const source = isObject(project) ? project : {};
  const unitSystem = getUnitSystem(source.unitSystem).id;
  const allMeasurements = Array.isArray(source.measurements) ? source.measurements : [];
  const included = allMeasurements.filter((measurement) => (
    measurementCountsInTotals(measurement, options)
  ));
  const costs = calculateProjectCosts(source, options);
  const currency = costs.currency;
  const calculationRows = buildCalculationRows(included, unitSystem, options);
  const materialRows = buildMaterialRows(included, unitSystem, currency, options);
  const calcsWithoutQuotedMaterial = countCalcsWithoutQuotedMaterial(included, options);
  const notes = buildSummaryNotes({
    unpricedLines: costs.unpricedLines,
    calcsWithoutQuotedMaterial,
  });

  return {
    unitSystem,
    currency,
    includedCount: included.length,
    calculations: {
      rows: calculationRows,
      empty: calculationRows.length === 0,
      unavailableCount: calculationRows.filter((row) => row.status === 'unavailable').length,
    },
    materials: {
      rows: materialRows,
      empty: materialRows.length === 0,
      totalValue: costs.subtotalMateriales,
      totalText: formatMoney(costs.subtotalMateriales, currency),
    },
    costs: {
      currency,
      subtotalMateriales: costs.subtotalMateriales,
      laborOrAdjustment: costs.laborOrAdjustment,
      subtotalAjustado: costs.subtotalAjustado,
      taxPct: costs.taxPct,
      impuesto: costs.impuesto,
      totalGeneral: costs.totalGeneral,
      isPartial: costs.isPartial,
      hasUnpriced: costs.hasUnpriced,
      unpricedLines: costs.unpricedLines,
      pricedLines: costs.pricedLines,
      countedMeasurements: costs.countedMeasurements,
    },
    calcsWithoutQuotedMaterial,
    notes,
  };
}
