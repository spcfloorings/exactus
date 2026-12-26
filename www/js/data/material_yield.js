// Pure helpers for the dynamic manual recipe yield ("Rendimiento por <unidad>",
// config.yieldAmount) shared by the material wizard, global/line
// forms, catalog, selector and summaries. No DOM, storage or global state.
// Canonical units: ft (length), sq ft (area), cu ft (volume), EA (count) and
// lb (weight); the yield is expressed in the calculation magnitude per
// purchase unit (e.g. ft/Piece, EA/Piece, lb/Bag).
//
// Manual/framing rule by magnitude:
//   • length/area/volume/weight -> config.yieldAmount (null = "definir al usar")
//   • count (Unidad)            -> always 1 EA per purchase unit (1 piece = 1 EA);
//     a stored yieldAmount of length/area/volume/weight is NEVER reinterpreted
//     as count.

import { formatNumber } from '../core/format.js';

export const MEASURABLE_MAGNITUDE_IDS = Object.freeze(['area', 'length', 'volume', 'weight', 'count']);
export const YIELD_MAGNITUDE_UNITS = Object.freeze({ area: 'sq ft', length: 'ft', volume: 'cu ft', count: 'EA', weight: 'lb' });
export const YIELD_MAGNITUDE_LABELS = Object.freeze({ area: 'Área', length: 'Longitud', volume: 'Volumen', count: 'Unidad', weight: 'Peso' });

// Yield (in the calculation magnitude) of one purchase unit for a manual /
// framing recipe. Count is fixed at 1 EA/purchase unit; the other magnitudes
// read the positive yieldAmount (null while undefined). Accepts a params
// object or a bare yield number for legacy callers.
export function manualYieldForMagnitude(magnitude, paramsOrYield) {
  if (magnitude === 'count') return 1;
  let raw = paramsOrYield;
  if (raw && typeof raw === 'object') raw = raw.yieldAmount;
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') return null;
  const number = Number(raw);
  return Number.isFinite(number) && number > 0 ? number : null;
}

// First measurable magnitude of a list (canonical order area, length, volume).
export function primaryMeasurableMagnitude(magnitudes) {
  const list = Array.isArray(magnitudes) ? magnitudes : [];
  return MEASURABLE_MAGNITUDE_IDS.find((id) => list.includes(id)) || null;
}

export function yieldUnitFor(magnitude) {
  return YIELD_MAGNITUDE_UNITS[magnitude] || YIELD_MAGNITUDE_UNITS.area;
}

// Up to 2 decimals without trailing zeros: 7.71875 -> "7.72", 8 -> "8".
export function formatYieldAmount(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return '';
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return '';
  const rounded = Math.round((number + Number.EPSILON) * 100) / 100;
  if (Number.isInteger(rounded)) return formatNumber(rounded, 0);
  return formatNumber(rounded, 2).replace(/0+$/, '').replace(/\.$/, '');
}

// Help text for the yield field: units by measurable magnitude; empty = ask
// when the material is used in a manual calculation.
export function yieldUnitHint(magnitudes) {
  const list = Array.isArray(magnitudes) ? magnitudes : [];
  const measured = MEASURABLE_MAGNITUDE_IDS.filter((id) => list.includes(id));
  const base = 'Opcional: cuánto rinde cada unidad de compra en la magnitud medible.';
  if (!measured.length) {
    return `${base} Marca una magnitud medible (Área, Longitud, Volumen, Unidad o Peso) para indicar la unidad. Vacío = se pide al usar.`;
  }
  const units = measured.map((id) => `${YIELD_MAGNITUDE_UNITS[id]} (${YIELD_MAGNITUDE_LABELS[id]})`);
  return `${base} Unidad: ${units.join(', ')}. Vacío = se pide al usar.`;
}

// Short unit suffix like "ft/Piece" when exactly one measurable magnitude is
// selected; null when ambiguous.
export function yieldUnitSuffix(magnitudes, purchaseUnit) {
  const list = Array.isArray(magnitudes) ? magnitudes : [];
  const measured = MEASURABLE_MAGNITUDE_IDS.filter((id) => list.includes(id));
  if (measured.length !== 1) return null;
  const unit = typeof purchaseUnit === 'string' && purchaseUnit.trim() ? purchaseUnit.trim() : 'unidad';
  return `${YIELD_MAGNITUDE_UNITS[measured[0]]}/${unit}`;
}

// "7.72 ft/Piece" (magnitude unit per purchase unit) or "Se pide al usar".
// Count (Unidad) has a fixed 1 EA/purchase-unit yield.
export function manualYieldValueText(yieldAmount, magnitudes, purchaseUnit) {
  const unit = typeof purchaseUnit === 'string' && purchaseUnit.trim() ? purchaseUnit.trim() : 'unidad';
  const magnitude = primaryMeasurableMagnitude(magnitudes) || 'area';
  if (magnitude === 'count') return `1 ${YIELD_MAGNITUDE_UNITS.count}/${unit}`;
  const amount = formatYieldAmount(yieldAmount);
  if (!amount) return 'Se pide al usar';
  return `${amount} ${yieldUnitFor(magnitude)}/${unit}`;
}

// Catalog/review sentence: "Rinde 7.72 ft/Piece" or "Se pide al usar".
export function manualYieldText(yieldAmount, magnitudes, purchaseUnit) {
  const value = manualYieldValueText(yieldAmount, magnitudes, purchaseUnit);
  return value === 'Se pide al usar' ? value : `Rinde ${value}`;
}
