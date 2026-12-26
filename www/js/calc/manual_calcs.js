// Pure manual calculations for measurement mode 'note' (Phase 2, Ronda 2a).
// No DOM, no storage and no global state; every function tolerates missing or
// malformed data and never returns NaN.
//
// A manual calculation is a general measure typed by the user with the field
// calculator (it does not depend on the drawing, walls, floors or spaces):
//   { id, name, kind: 'length' | 'area' | 'volume' | 'count' | 'weight',
//     total, role }
//     - kind: derived magnitude of the calculation; total is canonical in
//       that magnitude: ft (length), sq ft (area), cu ft (volume), EA
//       (count / Unidad) or lb (weight / Peso). total must be finite > 0.
//     - name is required; default "Medida N" (correlative N) when missing.
//     - role: optional id of the global role registry ('' = General). Unknown
//       or removed roles normalize tolerantly to ''.
//     - Legacy shape { lengthFt, widthFt, thicknessFt } is tolerated on
//       load/import/tests and converted to the equivalent total + magnitude:
//         only length            -> kind 'length', total = lengthFt (ft)
//         length * width         -> kind 'area',   total = lengthFt * widthFt (sq ft)
//         length * width * thick -> kind 'volume', total = lengthFt * widthFt * thicknessFt (cu ft)
//       Only lengthFt > 0 is required; widthFt/thicknessFt must be > 0 when
//       present (thickness only with width).
//
// uniform evaluation (same consumer contract as calc/calculations.js
// evaluateCalculation, which reports source:'drawing'):
//   { calcId, label, role: roleId | null, roleLabel, kind, total, hasTotal,
//     items: [{ label, value, kind }], available, source: 'manual' }
// role is null when the manual calculation is General (role '').
// items carry only the total with its magnitude (label 'Total'); no
// dimensions or written operation are stored. An invalid calculation
// evaluates as available:false, total:null, items:[].

import { newId } from '../core/ids.js';
import { normalizeRoleId, roleLabel } from '../core/roles.js';
import { TOTAL_MAGNITUDE_ERROR } from '../core/field_calculator.js';

export const MANUAL_CALC_MAGNITUDES = Object.freeze(['length', 'area', 'volume', 'count', 'weight']);
export const MANUAL_CALC_NAME_MAX = 80;
export const MANUAL_CALC_ITEMS_LABELS = Object.freeze({ total: 'Total' });
export const MANUAL_CALC_TOTAL_ERROR = TOTAL_MAGNITUDE_ERROR;
const DEFAULT_NAME_PREFIX = 'Medida';
const ID_PREFIX = 'mcalc';

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(source, key) {
  return Object.prototype.hasOwnProperty.call(source, key);
}

// Finite number from a number or numeric text (booleans/empty are invalid).
function parseNumber(value) {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const text = value.trim().replace(',', '.');
  if (!text) return null;
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

function parsePositive(value) {
  const number = parseNumber(value);
  return number !== null && number > 0 ? number : null;
}

function parseOptionalPositive(value) {
  if (value === null || value === undefined || value === '') return null;
  return parsePositive(value);
}

function normalizeKind(raw) {
  if (typeof raw !== 'string') return null;
  const kind = raw.trim().toLowerCase();
  return MANUAL_CALC_MAGNITUDES.includes(kind) ? kind : null;
}

function normalizeName(raw, fallback) {
  if (typeof raw !== 'string') return fallback;
  const text = raw.trim();
  if (!text) return fallback;
  return text.slice(0, MANUAL_CALC_NAME_MAX);
}

// Legacy { lengthFt, widthFt, thicknessFt } -> { kind, total } (or null).
function deriveLegacyShape(raw) {
  const lengthFt = parsePositive(raw.lengthFt);
  if (lengthFt === null) return null;
  const widthFt = parseOptionalPositive(raw.widthFt);
  const thicknessFt = widthFt !== null ? parseOptionalPositive(raw.thicknessFt) : null;
  if (widthFt === null) return { kind: 'length', total: lengthFt };
  if (thicknessFt === null) return { kind: 'area', total: lengthFt * widthFt };
  const total = lengthFt * widthFt * thicknessFt;
  return Number.isFinite(total) ? { kind: 'volume', total } : null;
}

export function defaultManualCalcName(index = 1) {
  const number = Number(index);
  const safe = Number.isInteger(number) && number >= 1 ? number : 1;
  return `${DEFAULT_NAME_PREFIX} ${safe}`;
}

// Correlative for the next default "Medida N": one past the highest N already
// used in the names (or the list length when every name is custom), >= 1.
export function nextManualCalcIndex(manualCalcs) {
  const list = Array.isArray(manualCalcs) ? manualCalcs : [];
  let highest = 0;
  for (const item of list) {
    if (!isObject(item) || typeof item.name !== 'string') continue;
    const match = /^Medida\s+(\d+)$/i.exec(item.name.trim());
    if (match) {
      const number = Number(match[1]);
      if (Number.isInteger(number) && number > highest) highest = number;
    }
  }
  return Math.max(list.length, highest) + 1;
}

// Tolerant normalization of one manual calculation. Returns null when neither
// the new shape ({ kind, total }) nor the legacy dimension shape is valid.
// options.index (>= 1) feeds the default name "Medida N".
export function normalizeManualCalc(raw, options = {}) {
  if (!isObject(raw)) return null;
  let kind = normalizeKind(raw.kind);
  let total = parsePositive(raw.total);
  if (kind === null || total === null) {
    const legacy = deriveLegacyShape(raw);
    if (!legacy) return null;
    kind = legacy.kind;
    total = legacy.total;
  }
  if (total === null || !Number.isFinite(total) || !(total > 0)) return null;
  const rawId = typeof raw.id === 'string' ? raw.id.trim() : '';
  const id = rawId || newId(ID_PREFIX);
  const index = isObject(options) && Number.isInteger(options.index) && options.index >= 1
    ? options.index
    : 1;
  return {
    id,
    name: normalizeName(raw.name, defaultManualCalcName(index)),
    kind,
    total,
    role: normalizeRoleId(raw.role),
  };
}

// Tolerant normalization of a persisted list: drops invalid entries, repairs
// missing/duplicate ids and trims names (default "Medida N" by position).
export function normalizeManualCalcs(raw) {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set();
  const result = [];
  for (const item of raw) {
    const calc = normalizeManualCalc(item, { index: result.length + 1 });
    if (!calc) continue;
    let id = calc.id;
    if (seenIds.has(id)) id = newId(ID_PREFIX);
    seenIds.add(id);
    result.push({ ...calc, id });
  }
  return result;
}

// Creates a normalized manual calculation. Returns null when the total/kind
// are missing or invalid. options.index feeds the default name when absent.
export function createManualCalc(overrides = {}, options = {}) {
  return normalizeManualCalc(overrides, options);
}

// Validates raw manual-calculation input. Returns { ok, errors, message, calc }:
// errors keys: name, total. Numeric text (not only numbers) is accepted for
// total; the legacy dimension shape is tolerated when kind/total are absent.
export function validateManualCalc(raw) {
  const source = isObject(raw) ? raw : {};
  const errors = {};
  const name = typeof source.name === 'string' ? source.name.trim() : '';
  if (!name) errors.name = 'Escribe un nombre para el cálculo.';

  let kind = normalizeKind(source.kind);
  let total = parsePositive(source.total);
  if ((kind === null || total === null) && !hasOwn(source, 'kind') && !hasOwn(source, 'total')) {
    const legacy = deriveLegacyShape(source);
    if (legacy) {
      kind = legacy.kind;
      total = legacy.total;
    }
  }
  if (kind === null || total === null) errors.total = MANUAL_CALC_TOTAL_ERROR;

  const keys = Object.keys(errors);
  if (keys.length) return { ok: false, errors, message: errors[keys[0]], calc: null };
  const calc = normalizeManualCalc({
    ...(typeof source.id === 'string' && source.id.trim() ? { id: source.id } : {}),
    name,
    kind,
    total,
    role: source.role,
  });
  if (!calc) {
    return { ok: false, errors: { total: MANUAL_CALC_TOTAL_ERROR }, message: MANUAL_CALC_TOTAL_ERROR, calc: null };
  }
  return { ok: true, errors: {}, calc };
}

// Tolerant edit: merges patch fields over an existing calculation and
// normalizes the result. Returns null when the result is not valid.
export function updateManualCalc(calc, patch = {}, options = {}) {
  const current = normalizeManualCalc(calc, options);
  if (!current || !isObject(patch)) return null;
  const merged = { ...current };
  for (const key of ['id', 'name', 'kind', 'total', 'role', 'lengthFt', 'widthFt', 'thicknessFt']) {
    if (hasOwn(patch, key)) merged[key] = patch[key];
  }
  // When the patch brings new-shape fields, ignore the legacy leftovers of
  // the current calculation so they cannot mask an invalid total.
  if (hasOwn(patch, 'kind') || hasOwn(patch, 'total')) {
    delete merged.lengthFt;
    delete merged.widthFt;
    delete merged.thicknessFt;
  }
  return normalizeManualCalc(merged, options);
}

// Valid normalized calculation by id (null when missing/invalid).
export function findManualCalc(manualCalcs, calcId) {
  if (!Array.isArray(manualCalcs) || typeof calcId !== 'string' || !calcId) return null;
  for (const item of manualCalcs) {
    if (isObject(item) && item.id === calcId) return normalizeManualCalc(item);
  }
  return null;
}

// Magnitude: 'length' | 'area' | 'volume' | 'count' | 'weight' (null when invalid).
export function manualCalcMagnitude(calc) {
  const normalized = normalizeManualCalc(calc);
  return normalized ? normalized.kind : null;
}

// Role id of a manual calculation ('' = General; null when invalid).
export function manualCalcRole(calc) {
  const normalized = normalizeManualCalc(calc);
  return normalized ? normalized.role : null;
}

// Canonical total: ft (length), sq ft (area), cu ft (volume), EA (count) or
// lb (weight). Returns null when the calculation is not valid.
export function manualCalcTotal(calc) {
  const normalized = normalizeManualCalc(calc);
  return normalized ? normalized.total : null;
}

// Uniform evaluation of one manual calculation (source:'manual'):
// { calcId, label, kind, total, hasTotal, items, available, source }.
export function evaluateManualCalc(calc) {
  const normalized = normalizeManualCalc(calc);
  if (!normalized) {
    return {
      calcId: isObject(calc) && typeof calc.id === 'string' ? calc.id : null,
      label: '',
      role: null,
      roleLabel: '',
      kind: 'length',
      total: null,
      hasTotal: false,
      items: [],
      available: false,
      source: 'manual',
    };
  }
  return {
    calcId: normalized.id,
    label: normalized.name,
    role: normalized.role || null,
    roleLabel: normalized.role ? roleLabel(normalized.role) : '',
    kind: normalized.kind,
    total: normalized.total,
    hasTotal: true,
    items: [{ label: MANUAL_CALC_ITEMS_LABELS.total, value: normalized.total, kind: normalized.kind }],
    available: true,
    source: 'manual',
  };
}
