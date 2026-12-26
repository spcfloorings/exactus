// Pure read-only "Detalle de compra" for one material line of a calculation
// (Phase 3). Shared by drawing calculations today and reusable by the manual
// calculations of notes (Phase 2). No DOM, no storage and no global state; it
// tolerates missing/malformed data and never returns NaN (missing values are
// formatted as "—").
//
// Input: { line, baseTotal, kind, unitSystem }
//   line       snapshot of the material line: { mode, params, exact, purchase,
//              unit, unitPrice, ... }
//   baseTotal  canonical total of the calculation in its magnitude (sq ft,
//              ft, ...), or null when the calculation is not available
//   kind       magnitude of the calculation ('area' | 'length' | ...)
//   unitSystem project unit system id: magnitudes are shown in project units
//              and money is always "$ (USD)" ("$1,234.50").
//
// Yield per purchase unit in the calculation's magnitude:
//   coverage -> coverageAmount (area/length/volume/count covered by one unit)
//   sheet    -> sheetWidth * sheetHeight (area of one sheet)
//   paint    -> coveragePerGallon / coats (area covered by one gallon)
//   factor   -> 1 / factor (magnitude units per purchase unit)
//   manual   -> manualYieldForMagnitude(magnitude, params): count (Unidad)
//               is always 1 EA per purchase unit; length/area/volume use
//               yieldAmount (the recipe of "Madera de estructura" in notes)
// When the line has base, waste and exact, the yield derived from the line
// itself (base * waste / exact) is preferred so the detail always agrees
// with the line's own exact and purchase quantities. Waste = 1 + mermaPct/100.
//
// Derived fields:
//   purchaseYield = purchase * yield   (rinde de la compra)
//   exactYield    = exact * yield      (rinde exacto con merma)
//   difference    = purchaseYield - baseTotal
//   extraPct      = (purchaseYield / baseTotal - 1) * 100   (baseTotal > 0)
//   purchaseCost  = purchase * unitPrice (rounded to cents, null if unpriced)

import { formatNumber } from '../core/format.js';
import { MATERIAL_MODES } from '../data/material_presets.js';
import { manualYieldForMagnitude } from '../data/material_yield.js';
import { formatCalculationValue } from './calculations.js';
import { computeLineSubtotal, formatMoney, normalizeUnitPrice } from './costs.js';
import { formatPurchaseWithUnit, normalizeLineParams } from './materials.js';

const DASH = '—';

export const PURCHASE_DETAIL_LABELS = Object.freeze({
  purchase: 'Compra',
  unitPrice: 'Precio unitario',
  purchaseCost: 'Costo de la compra',
  purchaseYield: 'Rinde de la compra',
  base: 'Base del cálculo',
  exactYield: 'Rinde exacto con merma',
  difference: 'Diferencia',
  extraPct: 'Extra comprado',
});

function finiteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function nonNegative(value) {
  const number = finiteNumber(value);
  return number !== null && number >= 0 ? number : null;
}

function positive(value) {
  const number = finiteNumber(value);
  return number !== null && number > 0 ? number : null;
}

function formatMagnitude(kind, value, unitSystem) {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH;
  try {
    return formatCalculationValue(kind, value, unitSystem);
  } catch (err) {
    return DASH;
  }
}

// 1-2 decimals with the space before "%": 14.6 -> "14.6 %", 14.58 -> "14.58 %",
// 14 -> "14.0 %".
export function formatExtraPct(value) {
  const number = finiteNumber(value);
  if (number === null) return DASH;
  const rounded = Math.round((number + Number.EPSILON) * 100) / 100;
  if (!Number.isFinite(rounded)) return DASH;
  if (Number.isInteger(rounded)) return `${rounded.toFixed(1)} %`;
  return `${formatNumber(rounded, 2).replace(/0$/, '')} %`;
}

// Yield of one purchase unit expressed in the calculation's magnitude,
// derived from the material recipe snapshot (null when it cannot be known).
// `magnitude` is the calculation kind (length/area/volume/count); count uses
// the fixed manual yield of 1 EA per purchase unit.
export function purchaseUnitYield(mode, params, magnitude = null) {
  if (!params || typeof params !== 'object') return null;
  if (mode === 'coverage') return positive(params.coverageAmount);
  if (mode === 'sheet') {
    const width = positive(params.sheetWidth);
    const height = positive(params.sheetHeight);
    return width !== null && height !== null ? width * height : null;
  }
  if (mode === 'paint') {
    const coverage = positive(params.coveragePerGallon);
    if (coverage === null) return null;
    const coats = positive(params.coats);
    return coats !== null ? coverage / coats : coverage;
  }
  if (mode === 'factor') {
    const factor = positive(params.factor);
    return factor !== null ? 1 / factor : null;
  }
  if (mode === 'manual') {
    if (magnitude === 'count') return 1;
    const manual = manualYieldForMagnitude(magnitude, params);
    return manual !== null ? manual : positive(params.yieldPerUnit);
  }
  // Legacy tolerance: lines without a known mode may carry yieldPerUnit.
  return positive(params.yieldPerUnit);
}

export function computePurchaseDetail(input = {}) {
  const args = input && typeof input === 'object' ? input : {};
  const { line = null, baseTotal = null, kind = 'area', unitSystem } = args;
  const source = line && typeof line === 'object' ? line : {};
  const rawMode = typeof source.mode === 'string' ? source.mode : '';
  const knownMode = MATERIAL_MODES.includes(rawMode);
  const rawParams = source.params && typeof source.params === 'object' ? source.params : {};
  const params = knownMode ? normalizeLineParams(rawMode, rawParams) : rawParams;
  const mermaPct = finiteNumber(params.mermaPct);
  const wasteFactor = mermaPct !== null && mermaPct > 0 ? 1 + mermaPct / 100 : 1;

  const base = nonNegative(baseTotal);
  const exact = nonNegative(source.exact);
  const purchase = nonNegative(source.purchase);
  const unit = typeof source.unit === 'string' && source.unit.trim() ? source.unit.trim() : 'unidad';
  const unitPrice = normalizeUnitPrice(source.unitPrice);

  let unitYield = base !== null && base > 0 && exact !== null && exact > 0
    ? (base * wasteFactor) / exact
    : null;
  if (unitYield === null || !Number.isFinite(unitYield) || unitYield <= 0) {
    unitYield = purchaseUnitYield(rawMode, params, kind);
  }

  const purchaseYield = purchase !== null && unitYield !== null ? purchase * unitYield : null;
  const exactYield = exact !== null && unitYield !== null ? exact * unitYield : null;
  const difference = base !== null && purchaseYield !== null ? purchaseYield - base : null;
  const extraPct = base !== null && base > 0 && purchaseYield !== null
    ? (purchaseYield / base - 1) * 100
    : null;
  const purchaseCost = unitPrice !== null && purchase !== null
    ? computeLineSubtotal(purchase, unitPrice)
    : null;

  const purchaseText = purchase !== null ? formatPurchaseWithUnit(purchase, unit) : DASH;
  const unitPriceText = formatMoney(unitPrice);
  const purchaseCostText = formatMoney(purchaseCost);
  const purchaseYieldText = formatMagnitude(kind, purchaseYield, unitSystem);
  const baseText = formatMagnitude(kind, base, unitSystem);
  const exactYieldText = formatMagnitude(kind, exactYield, unitSystem);
  const differenceText = formatMagnitude(kind, difference, unitSystem);
  const extraPctText = formatExtraPct(extraPct);

  const rows = [
    { key: 'purchase', label: PURCHASE_DETAIL_LABELS.purchase, value: purchaseText },
    { key: 'unitPrice', label: PURCHASE_DETAIL_LABELS.unitPrice, value: unitPriceText },
    { key: 'purchaseCost', label: PURCHASE_DETAIL_LABELS.purchaseCost, value: purchaseCostText },
    { key: 'purchaseYield', label: PURCHASE_DETAIL_LABELS.purchaseYield, value: purchaseYieldText },
    { key: 'base', label: PURCHASE_DETAIL_LABELS.base, value: baseText },
    { key: 'exactYield', label: PURCHASE_DETAIL_LABELS.exactYield, value: exactYieldText },
    { key: 'difference', label: PURCHASE_DETAIL_LABELS.difference, value: differenceText },
    { key: 'extraPct', label: PURCHASE_DETAIL_LABELS.extraPct, value: extraPctText },
  ];

  return {
    kind,
    mode: rawMode,
    purchase,
    unitPrice,
    purchaseCost,
    unitYield,
    purchaseYield,
    base,
    exactYield,
    difference,
    extraPct,
    purchaseText,
    unitPriceText,
    purchaseCostText,
    purchaseYieldText,
    baseText,
    exactYieldText,
    differenceText,
    extraPctText,
    rows,
  };
}
