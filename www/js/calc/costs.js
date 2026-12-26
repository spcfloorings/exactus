// Pure cost engine (Phase 5). No DOM, no storage and no global state; every
// function tolerates missing or malformed data and never returns NaN.
//
// Formulas (especificacion_tecnica.txt section 5, no variants):
//   subtotal_line      = order_qty (purchase) * unit_price   (null if unpriced)
//   subtotal_materials = sum of priced line subtotals
//   subtotal_adjusted  = subtotal_materials + laborOrAdjustment
//   tax                = subtotal_adjusted * taxPct / 100
//   total_general      = subtotal_adjusted + tax
//   unpriced lines     -> warning with count + partial total; never blocks.
//
// Money precision: every monetary amount is kept in currency units rounded to
// 2 decimals (cents) with half-up rounding (roundMoney). Each line subtotal is
// rounded before summing, so the displayed subtotal always equals the sum of
// the displayed line subtotals. Tax is rounded once on the adjusted subtotal
// and the total is adjusted + rounded tax.
//
// Consolidation rules:
// - A measurement contributes to the project consolidated only when it is a
//   measured plan included in totals, with a drawing and at least one
//   realized calculation (measurementCountsInTotals in calc/calculations.js),
//   matching geometry. With the explicit opt-in { includeManualCalcs: true }
//   (default false), a note included in totals with at least one manual
//   calculation also contributes its material lines. The PDF always uses the
//   default (false).
// - A measurement consolidated total is the sum of its priced material lines.
// - Project totals add laborOrAdjustment and taxPct ONCE at project level.
//
// Pricing config (project.pricingConfig):
//   currency           fixed 'USD' (any stored code is ignored, no conversion)
//   includeCostsInPdf  boolean
//   taxPct             >= 0 (invalid/negative normalizes to 0)
//   laborOrAdjustment  >= 0; 0 is valid. Negative values are NOT supported:
//                      the project form rejects them and load/import
//                      normalizes them to 0.
//
// Persisted line pricing (measurement.materialLines[]):
//   unitPrice   number >= 0 rounded to cents, or null ("sin cotizar")
//   catalogId   optional reference to the global "Materiales de Exactus"
//               preconfiguration the snapshot came from; the price itself is
//               a snapshot of the line, so editing or deleting global
//               materials never changes existing lines.

import { formatCurrency } from '../core/format.js';
import { measurementCountsInTotals } from './calculations.js';

export const DEFAULT_CURRENCY = 'USD';
export const DEFAULT_TAX_PCT = 0;
export const DEFAULT_LABOR_OR_ADJUSTMENT = 0;
export const MAX_UNIT_PRICE = 1e9;

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function toFiniteNumber(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return NaN;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return NaN;
    const number = Number(text.replace(',', '.'));
    return Number.isFinite(number) ? number : NaN;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : NaN;
}

// --- Normalization helpers ----------------------------------------------------

// The app has a single fixed currency: US dollars. Any stored/imported code
// (EUR, MXN, ...) is ignored and normalized to 'USD' without conversion.
export function normalizeCurrency() {
  return DEFAULT_CURRENCY;
}

// Rounds a monetary amount to 2 decimals (half away from zero), ignoring
// binary floating point noise around halves (1.005 -> 1.01).
export function roundMoney(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  const sign = number < 0 ? -1 : 1;
  const scaled = Math.abs(number) * 100;
  const tolerance = 1e-9 * Math.max(1, scaled);
  return (sign * Math.round(scaled + tolerance)) / 100;
}

// null/undefined/empty/invalid/negative -> null ("sin cotizar").
// A valid value >= 0 is rounded to cents (0 is a valid price).
export function normalizeUnitPrice(value) {
  const number = toFiniteNumber(value);
  if (!Number.isFinite(number) || number < 0) return null;
  return roundMoney(number);
}

export function normalizeCatalogId(value) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : null;
}

export function normalizeTaxPct(value) {
  const number = toFiniteNumber(value);
  if (!Number.isFinite(number) || number < 0) return DEFAULT_TAX_PCT;
  return number;
}

export function normalizeLaborOrAdjustment(value) {
  const number = toFiniteNumber(value);
  if (!Number.isFinite(number) || number < 0) return DEFAULT_LABOR_OR_ADJUSTMENT;
  return number;
}

// Complete, tolerant pricing config (same shape as core/model.js).
export function normalizePricingConfig(raw) {
  const source = isObject(raw) ? raw : {};
  return {
    currency: normalizeCurrency(source.currency),
    includeCostsInPdf: typeof source.includeCostsInPdf === 'boolean' ? source.includeCostsInPdf : true,
    taxPct: normalizeTaxPct(source.taxPct),
    laborOrAdjustment: normalizeLaborOrAdjustment(source.laborOrAdjustment),
  };
}

// --- Line and measurement costs ------------------------------------------------

// subtotal_line = purchase * unitPrice, rounded to cents, or null if unpriced.
export function computeLineSubtotal(quantity, unitPrice) {
  const price = normalizeUnitPrice(unitPrice);
  if (price === null) return null;
  const rawQuantity = toFiniteNumber(quantity);
  const qty = Number.isFinite(rawQuantity) && rawQuantity > 0 ? rawQuantity : 0;
  return roundMoney(qty * price);
}

// Summarizes the material lines of one measurement:
// { items: [{ id, materialId, quantity, unit, unitPrice, catalogId, subtotal,
//             priced }], lineCount, pricedCount, unpricedCount,
//   subtotalMateriales, hasUnpriced, isPartial }
export function summarizeMaterialLines(lines) {
  const list = Array.isArray(lines) ? lines : [];
  let subtotal = 0;
  let pricedCount = 0;
  let unpricedCount = 0;
  const items = [];

  for (const line of list) {
    if (!isObject(line)) continue;
    const rawQuantity = toFiniteNumber(line.purchase);
    const quantity = Number.isFinite(rawQuantity) && rawQuantity > 0 ? rawQuantity : 0;
    const unitPrice = normalizeUnitPrice(line.unitPrice);
    const catalogId = unitPrice === null ? null : normalizeCatalogId(line.catalogId);
    const subtotalLine = unitPrice === null ? null : roundMoney(quantity * unitPrice);
    if (subtotalLine === null) {
      unpricedCount += 1;
    } else {
      pricedCount += 1;
      subtotal += subtotalLine;
    }
    items.push({
      id: typeof line.id === 'string' ? line.id : null,
      calcId: typeof line.calcId === 'string' ? line.calcId : null,
      materialId: typeof line.materialId === 'string' ? line.materialId : null,
      name: typeof line.name === 'string' ? line.name : '',
      quantity,
      unit: typeof line.unit === 'string' ? line.unit : '',
      unitPrice,
      catalogId,
      subtotal: subtotalLine,
      priced: subtotalLine !== null,
    });
  }

  const subtotalMateriales = roundMoney(subtotal);
  return {
    items,
    lineCount: items.length,
    pricedCount,
    unpricedCount,
    subtotalMateriales,
    hasUnpriced: unpricedCount > 0,
    isPartial: unpricedCount > 0,
  };
}

// Aggregates a material subtotal with the global labor/adjustment and tax.
// { currency, subtotalMateriales, laborOrAdjustment, subtotalAjustado, taxPct,
//   impuesto, totalGeneral }
export function computeCostTotals(input = {}) {
  const source = isObject(input) ? input : {};
  const currency = normalizeCurrency(source.currency);
  const rawSubtotal = toFiniteNumber(source.subtotalMateriales);
  const subtotalMateriales = roundMoney(Number.isFinite(rawSubtotal) && rawSubtotal > 0 ? rawSubtotal : 0);
  const laborOrAdjustment = roundMoney(normalizeLaborOrAdjustment(source.laborOrAdjustment));
  const taxPct = normalizeTaxPct(source.taxPct);
  const subtotalAjustado = roundMoney(subtotalMateriales + laborOrAdjustment);
  const impuesto = roundMoney((subtotalAjustado * taxPct) / 100);
  const totalGeneral = roundMoney(subtotalAjustado + impuesto);
  return {
    currency,
    subtotalMateriales,
    laborOrAdjustment,
    subtotalAjustado,
    taxPct,
    impuesto,
    totalGeneral,
  };
}

// Consolidated costs of one measurement (its priced lines + unpriced count).
// `countsInTotals` tells whether it contributes to the project totals.
// options: { includeManualCalcs?: boolean } (default false; forwarded to
// measurementCountsInTotals so notes with manual calculations stay out of the
// project totals unless explicitly requested).
export function calculateMeasurementCosts(measurement, options = {}) {
  const source = isObject(measurement) ? measurement : {};
  const includeManual = isObject(options) && options.includeManualCalcs === true;
  // Notes only carry manual-calculation material lines; like the rest of the
  // manual-calculation logic they stay out unless explicitly opted in
  // (default false keeps the current behavior and the PDF output identical).
  const lines = source.mode === 'note' && !includeManual ? [] : source.materialLines;
  const summary = summarizeMaterialLines(lines);
  return {
    ...summary,
    countsInTotals: measurementCountsInTotals(source, options),
  };
}

// Project consolidated costs: sums the measurements that count in totals,
// then applies laborOrAdjustment and taxPct once at project level.
// options: { includeManualCalcs?: boolean } default false (identical current
// behavior, including the PDF). With true, notes included in totals with
// manual calculations add their material lines to the subtotal.
export function calculateProjectCosts(project, options = {}) {
  const source = isObject(project) ? project : {};
  const pricing = normalizePricingConfig(source.pricingConfig);
  const measurements = Array.isArray(source.measurements) ? source.measurements : [];
  const perMeasurement = [];
  let subtotal = 0;
  let countedMeasurements = 0;
  let pricedLines = 0;
  let unpricedLines = 0;
  let measurementsWithUnpriced = 0;

  for (const measurement of measurements) {
    if (!isObject(measurement)) continue;
    const calc = calculateMeasurementCosts(measurement, options);
    perMeasurement.push({
      id: typeof measurement.id === 'string' ? measurement.id : null,
      title: typeof measurement.title === 'string' ? measurement.title : '',
      ...calc,
    });
    if (!calc.countsInTotals) continue;
    countedMeasurements += 1;
    subtotal += calc.subtotalMateriales;
    pricedLines += calc.pricedCount;
    unpricedLines += calc.unpricedCount;
    if (calc.unpricedCount > 0) measurementsWithUnpriced += 1;
  }

  const totals = computeCostTotals({
    subtotalMateriales: subtotal,
    laborOrAdjustment: pricing.laborOrAdjustment,
    taxPct: pricing.taxPct,
    currency: pricing.currency,
  });

  return {
    ...totals,
    measurements: perMeasurement,
    countedMeasurements,
    pricedLines,
    unpricedLines,
    measurementsWithUnpriced,
    hasUnpriced: unpricedLines > 0,
    isPartial: unpricedLines > 0,
  };
}

// --- Display helpers -----------------------------------------------------------

// Formatted money in USD: "$1,234.50" (rounded to cents first). Any legacy
// second argument is ignored because the currency is always USD.
export function formatMoney(value, _legacyCurrency) {
  if (value === null || value === undefined || typeof value === 'boolean' || value === '') return '—';
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  return formatCurrency(roundMoney(number));
}

// Plain editable value for a price input: "" when unpriced, "12.50" otherwise.
export function formatPriceInputValue(unitPrice) {
  const price = normalizeUnitPrice(unitPrice);
  return price === null ? '' : price.toFixed(2);
}

export function formatTaxPct(value) {
  const number = normalizeTaxPct(value);
  const rounded = Math.round((number + Number.EPSILON) * 100) / 100;
  return String(rounded);
}

export function unpricedLinesLabel(count) {
  const number = Math.max(0, Math.floor(Number(count) || 0));
  return `${number} ${number === 1 ? 'línea sin cotizar' : 'líneas sin cotizar'}`;
}

export function unpricedLinesTitle(count) {
  const number = Math.max(0, Math.floor(Number(count) || 0));
  return number === 1 ? 'Falta 1 línea por cotizar' : `Faltan ${number} líneas por cotizar`;
}
