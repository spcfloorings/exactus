// "Materiales de Exactus": global material preconfiguration schema, defaults,
// normalization, validation, search and mode metadata. Pure data module: no
// DOM, no fetch and no storage access.
//
// Global material shape:
//   { id, name, brand, description, unit, unitPrice, currency, hidden,
//     framing, magnitudes: [magnitudeId, ...], roles: [roleId, ...],
//     config: { mode, ...params, mermaPct, rounding } }
//   roles = surface roles (floor | wall | ceiling | line); [] = General
//   (every compatible drawing calculation of its magnitudes). Legacy
//   appliesTo (calcId list) is converted on normalization and dropped.
//   framing true = "Madera de estructura" (mode 'manual', roles [];
//   never offered to drawing calculations). config.mode is one of
//   MATERIAL_MODES (coverage/sheet/paint/factor/manual); canonical units are
//   ft, sq ft, cu ft and lb, and the UI shows them in the project unit system.
//   Lines keep their own snapshot so global edits never touch existing lines.

import { newId } from '../core/ids.js';
import { formatCount, formatNumber } from '../core/format.js';
import { DEFAULT_UNIT_SYSTEM, formatArea, formatLength, formatVolume, formatWeight } from '../core/units.js';
import { DEFAULT_CURRENCY, MAX_UNIT_PRICE, normalizeUnitPrice, roundMoney } from '../calc/costs.js';
import { CALCULATIONS, getCalculation } from '../calc/calculations.js';
import {
  BASE_ROLE_IDS,
  calcIdsForRoles,
  getRoleIds,
  isSurfaceRole,
  normalizeRoles,
  roleLabels as roleLabelsOf,
  rolesFromAppliesTo,
} from '../core/roles.js';
import {
  manualYieldText,
  manualYieldValueText,
  primaryMeasurableMagnitude,
} from './material_yield.js';

// Extensible magnitude taxonomy of materials. Calculations can only produce
// 'area' and 'length' today; the rest are catalog labels for the future.
export const MATERIAL_MAGNITUDES = Object.freeze({
  area: Object.freeze({ id: 'area', label: 'Área', code: 'SF', name: 'sq ft', hint: 'pies cuadrados' }),
  length: Object.freeze({ id: 'length', label: 'Longitud', code: 'LF', name: 'ft', hint: 'pies lineales' }),
  volume: Object.freeze({ id: 'volume', label: 'Volumen', code: 'CF', name: 'cu ft', hint: 'pies cúbicos' }),
  count: Object.freeze({ id: 'count', label: 'Unidad', code: 'EA', name: 'unidades', hint: 'unidades o piezas' }),
  weight: Object.freeze({ id: 'weight', label: 'Peso', code: 'LB', name: 'lb', hint: 'libras' }),
});

export const MATERIAL_MAGNITUDE_IDS = Object.freeze(Object.keys(MATERIAL_MAGNITUDES));

// Visible approximation note for "Madera de estructura" (framing) materials:
// wall-area yields are an estimate, not an exact takeoff.
export const FRAMING_APPROX_NOTE = 'Madera de estructura: rendimiento aproximado por área de pared (estimación, no exacta; no descuenta vanos, esquinas ni refuerzos).';

// Magnitudes calculations can produce: drawing calculations give area/length;
// manual calculations of notes add volume, count (Unidad) and weight (Peso).
// Automatic materials may mark any of these (sheet/paint only area; coverage
// exactly one measurable magnitude; factor any of them).
export const USABLE_MATERIAL_MAGNITUDE_IDS = Object.freeze(['area', 'length', 'volume', 'count', 'weight']);
export const CALC_MAGNITUDE_IDS = USABLE_MATERIAL_MAGNITUDE_IDS;

export const MATERIAL_MODES = Object.freeze(['coverage', 'sheet', 'paint', 'factor', 'manual']);
export const AUTO_MATERIAL_MODES = Object.freeze(['coverage', 'sheet', 'paint', 'factor']);

// Dynamic label for coverageAmount / manual yieldAmount ("Rendimiento por Box").
export const YIELD_LABEL_FALLBACK = 'Rendimiento por unidad de compra';
export function yieldLabel(unit) {
  const text = typeof unit === 'string' ? unit.trim() : '';
  return text ? `Rendimiento por ${text}` : YIELD_LABEL_FALLBACK;
}

export const MATERIAL_MODE_LABELS = Object.freeze({
  coverage: 'Rendimiento por unidad de compra',
  sheet: 'Hoja (ancho × alto)',
  paint: 'Pintura (manos y rendimiento)',
  factor: 'Factor multiplicador',
  manual: 'Receta manual por rendimiento',
});

export const MATERIAL_MODE_FORMULAS = Object.freeze({
  coverage: 'total del cálculo × (1 + merma) ÷ rendimiento por unidad de compra',
  sheet: 'total del cálculo × (1 + merma) ÷ (ancho × alto de hoja)',
  paint: 'total × manos × (1 + merma) ÷ rendimiento por galón',
  factor: 'total del cálculo × factor × (1 + merma)',
  manual: 'Receta manual: total × (1 + merma) ÷ rendimiento por unidad de compra (vacío = se pide al usar)',
});

export const ROUNDING_LABELS = Object.freeze({
  ceil: 'Entero hacia arriba (ceil)',
  half_gallon: 'Medio galón (pasos de 0.5)',
  gallon: 'Galón entero (ceil)',
});

export const MATERIAL_NAME_MAX = 80;
export const MATERIAL_BRAND_MAX = 60;
export const MATERIAL_DESCRIPTION_MAX = 300;
export const MATERIAL_UNIT_MAX = 20;
export const DEFAULT_WASTE_PCT = 0;

// Calculations that accept materials (areas and lengths; angles never do).
export const ALL_MATERIAL_CALC_IDS = Object.freeze(
  CALCULATIONS.filter((item) => item.kind === 'area' || item.kind === 'length').map((item) => item.id),
);
export const MATERIAL_ROLE_IDS = BASE_ROLE_IDS;
export function materialRoleIds() { return getRoleIds(); }
export function normalizeMaterialRoles(raw) { return normalizeRoles(raw); }
// Tolerant roles of a material (legacy appliesTo converted with the map).
export function presetRoles(preset) {
  if (!isObject(preset)) return [];
  if (Array.isArray(preset.roles)) return normalizeRoles(preset.roles);
  if (Array.isArray(preset.appliesTo)) return rolesFromAppliesTo(preset.appliesTo);
  return [];
}
// --- Parameter rules and field specs -------------------------------------------

const PARAM_RULES = Object.freeze({
  coverageAmount: Object.freeze({ label: YIELD_LABEL_FALLBACK, rule: 'positive' }),
  sheetWidth: Object.freeze({ label: 'Ancho de hoja', rule: 'positive' }),
  sheetHeight: Object.freeze({ label: 'Alto de hoja', rule: 'positive' }),
  coats: Object.freeze({ label: 'Manos de pintura', rule: 'positiveInteger' }),
  coveragePerGallon: Object.freeze({ label: 'Rendimiento por galón', rule: 'positive' }),
  factor: Object.freeze({ label: 'Factor', rule: 'positive' }),
  yieldAmount: Object.freeze({ label: YIELD_LABEL_FALLBACK, rule: 'optionalPositive' }),
  mermaPct: Object.freeze({ label: 'Merma (%)', rule: 'nonNegative' }),
});

const MODE_KEYS = Object.freeze({
  coverage: Object.freeze(['coverageAmount']),
  sheet: Object.freeze(['sheetWidth', 'sheetHeight']),
  paint: Object.freeze(['coats', 'coveragePerGallon', 'rounding']),
  factor: Object.freeze(['factor']),
  manual: Object.freeze(['yieldAmount']),
});

const WASTE_FIELD = Object.freeze({
  key: 'mermaPct',
  label: 'Merma (%)',
  kind: 'percent',
  hint: 'Opcional; 0 = sin merma. En porcentaje (ej. 10 = 10 %).',
});

// Input fields per mode. `kind` tells the form how to display/parse:
//   coverage (area or length of the selected calc) | area | length | inches |
//   integer | number | percent | enum
export const MODE_FIELDS = Object.freeze({
  coverage: Object.freeze([
    Object.freeze({
      key: 'coverageAmount',
      label: YIELD_LABEL_FALLBACK,
      kind: 'coverage',
      hint: 'Área, longitud, volumen, unidad o peso que rinde una unidad de compra.',
    }),
    WASTE_FIELD,
  ]),
  sheet: Object.freeze([
    Object.freeze({ key: 'sheetWidth', label: 'Ancho de hoja', kind: 'length', hint: 'Ancho de una hoja.' }),
    Object.freeze({ key: 'sheetHeight', label: 'Alto de hoja', kind: 'length', hint: 'Alto de una hoja.' }),
    WASTE_FIELD,
  ]),
  manual: Object.freeze([WASTE_FIELD]),
  paint: Object.freeze([
    Object.freeze({
      key: 'coats',
      label: 'Manos de pintura',
      kind: 'integer',
      hint: 'Cantidad de capas (entero mayor o igual que 1).',
    }),
    Object.freeze({
      key: 'coveragePerGallon',
      label: 'Rendimiento por galón',
      kind: 'area',
      hint: 'Área que cubre un galón por mano.',
    }),
    Object.freeze({
      key: 'rounding',
      label: 'Redondeo de compra',
      kind: 'enum',
      hint: 'Presentación en la que se compra la pintura.',
      options: Object.freeze([
        Object.freeze({ value: 'half_gallon', label: 'Medio galón' }),
        Object.freeze({ value: 'gallon', label: 'Galón entero' }),
      ]),
    }),
    WASTE_FIELD,
  ]),
  factor: Object.freeze([
    Object.freeze({
      key: 'factor',
      label: 'Factor',
      kind: 'number',
      hint: 'Multiplica el total del cálculo (ej. 2.5 unidades por unidad).',
    }),
    WASTE_FIELD,
  ]),
});
export function configFieldSpecs(mode) {
  return MODE_FIELDS[mode] ? MODE_FIELDS[mode] : MODE_FIELDS.factor;
}
export function modeLabel(mode) {
  return MATERIAL_MODE_LABELS[mode] || String(mode || '');
}
export function roundingLabel(mode, rounding) {
  if (mode === 'paint') return ROUNDING_LABELS[rounding === 'gallon' ? 'gallon' : 'half_gallon'];
  return ROUNDING_LABELS.ceil;
}
export function magnitudeLabel(magnitude) {
  const info = MATERIAL_MAGNITUDES[magnitude];
  return info ? info.label : String(magnitude || '');
}
export function magnitudeChipLabel(magnitude) {
  const info = MATERIAL_MAGNITUDES[magnitude];
  return info ? `${info.label} (${info.code})` : String(magnitude || '');
}
export function magnitudeChipLabels(magnitudes) {
  return (Array.isArray(magnitudes) ? magnitudes : [])
    .map((id) => magnitudeChipLabel(id))
    .filter(Boolean);
}

// Valid unique magnitude ids in canonical taxonomy order (tolerant).
export function normalizeMaterialMagnitudes(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const wanted = new Set();
  for (const id of list) {
    if (typeof id === 'string' && MATERIAL_MAGNITUDES[id]) wanted.add(id);
  }
  return MATERIAL_MAGNITUDE_IDS.filter((id) => wanted.has(id));
}

// Magnitudes derived from a mode and its (legacy) calculation list, exactly
// as the seed: sheet/paint -> ['area']; coverage/factor -> distinct kinds of
// calcIds; manual/framing -> ['area', 'count'] (wall-area yield + Unidad).
export function deriveMaterialMagnitudes(mode, calcIds) {
  if (mode === 'manual' || mode === 'framing') return ['area', 'count'];
  if (mode === 'sheet' || mode === 'paint') return ['area'];
  const kinds = new Set();
  for (const calcId of Array.isArray(calcIds) ? calcIds : []) {
    const calc = getCalculation(calcId);
    if (calc && (calc.kind === 'area' || calc.kind === 'length')) kinds.add(calc.kind);
  }
  const derived = CALC_MAGNITUDE_IDS.filter((id) => kinds.has(id));
  return derived.length ? derived : ['area'];
}
export function isFramingMaterialPreset(preset) {
  if (!isObject(preset)) return false;
  const config = isObject(preset.config) ? preset.config : {};
  return preset.framing === true || config.mode === 'manual' || config.mode === 'framing';
}

// A single magnitude can feed a mode's automatic formula. Manual/framing
// materials can carry any catalog magnitude but never calculate. Coverage and
// factor accept every usable magnitude (area, length, volume and count/EA);
// sheet and paint only accept area.
export function isModeCompatibleWithMagnitude(mode, magnitude) {
  if (!MATERIAL_MODES.includes(mode) || !MATERIAL_MAGNITUDES[magnitude]) return false;
  if (mode === 'manual') return true;
  if (mode === 'sheet' || mode === 'paint') return magnitude === 'area';
  return USABLE_MATERIAL_MAGNITUDE_IDS.includes(magnitude);
}

// Reason a mode cannot be used with the selected magnitudes ('' when valid);
// mirrors validateMaterialPreset's automatic-material rules.
export function modeMagnitudeIssue(mode, magnitudes) {
  if (!AUTO_MATERIAL_MODES.includes(mode)) return 'Elige un modo de cálculo válido.';
  const list = normalizeMaterialMagnitudes(magnitudes);
  if (!list.length) return 'Marca al menos una magnitud.';
  if (list.some((id) => !USABLE_MATERIAL_MAGNITUDE_IDS.includes(id))) {
    return 'Un material automático solo puede usar magnitudes que produzcan cálculos (Área SF, Longitud LF, Volumen CF, Unidad EA o Peso LB).';
  }
  if (mode === 'coverage' && list.length !== 1) {
    return 'En modo Rendimiento por unidad de compra, elige exactamente una magnitud medible (Área, Longitud, Volumen, Unidad o Peso) para que el rendimiento tenga un solo significado.';
  }
  if ((mode === 'sheet' || mode === 'paint') && list.some((id) => id !== 'area')) {
    return 'Los modos Hoja y Pintura solo admiten la magnitud Área (SF).';
  }
  return '';
}

// Automatic modes offered for a set of selected magnitudes (at least one of
// them must be compatible with the mode). Manual is never offered here.
export function modesForMagnitudes(magnitudes) {
  const list = Array.isArray(magnitudes) ? magnitudes : [];
  if (!list.length) return [];
  return AUTO_MATERIAL_MODES.filter((mode) => list.some((id) => isModeCompatibleWithMagnitude(mode, id)));
}

// Automatic modes that will pass save validation with these magnitudes
// (coverage: one measurable; sheet/paint: area; factor: any measurable).
export function validModesForMagnitudes(magnitudes) {
  const list = normalizeMaterialMagnitudes(magnitudes);
  if (!list.length) return [];
  return AUTO_MATERIAL_MODES.filter((mode) => !modeMagnitudeIssue(mode, list));
}

export function isModeValidForMagnitudes(mode, magnitudes) {
  return validModesForMagnitudes(magnitudes).includes(mode);
}

export function isModeCompatibleWithMagnitudes(mode, magnitudes) {
  return modesForMagnitudes(magnitudes).includes(mode);
}
// --- Mode compatibility ---------------------------------------------------------

export function isCalcMaterialCapable(calcId) {
  return ALL_MATERIAL_CALC_IDS.includes(calcId);
}

// Mode -> calculation compatibility:
//   coverage any area/length calc; sheet & paint area calcs; factor any
//   area/length calc; manual none (framing materials are catalog-only).
export function isCalcCompatibleWithMode(mode, calcId) {
  const calc = getCalculation(calcId);
  if (!calc || (calc.kind !== 'area' && calc.kind !== 'length')) return false;
  if (mode === 'manual') return false;
  if (mode === 'sheet' || mode === 'paint') return calc.kind === 'area';
  if (mode === 'coverage' || mode === 'factor') return true;
  return false;
}

// Coverage needs all selected calculations of the same kind so the coverage
// amount has a single meaning (all sq ft or all ft).
export function areCalcsCompatibleWithMode(mode, calcIds) {
  const list = Array.isArray(calcIds) ? calcIds : [];
  if (!list.length) return false;
  if (!list.every((calcId) => isCalcCompatibleWithMode(mode, calcId))) return false;
  if (mode === 'coverage') {
    const kinds = new Set(list.map((calcId) => {
      const calc = getCalculation(calcId);
      return calc ? calc.kind : '';
    }));
    return kinds.size === 1;
  }
  return true;
}

// --- Config defaults, normalization and validation -------------------------------

export function defaultMaterialConfig(mode) {
  switch (mode) {
    case 'coverage':
      return { mode: 'coverage', coverageAmount: 20, mermaPct: DEFAULT_WASTE_PCT, rounding: 'ceil' };
    case 'sheet':
      return { mode: 'sheet', sheetWidth: 4, sheetHeight: 8, mermaPct: DEFAULT_WASTE_PCT, rounding: 'ceil' };
    case 'manual':
      return { mode: 'manual', yieldAmount: null, mermaPct: DEFAULT_WASTE_PCT, rounding: 'ceil' };
    case 'paint':
      return { mode: 'paint', coats: 2, coveragePerGallon: 350, mermaPct: DEFAULT_WASTE_PCT, rounding: 'half_gallon' };
    default:
      return { mode: 'factor', factor: 1, mermaPct: DEFAULT_WASTE_PCT, rounding: 'ceil' };
  }
}

export function parsePlainNumber(raw) {
  if (raw === null || raw === undefined || typeof raw === 'boolean') return NaN;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  const text = String(raw).trim().replace(',', '.');
  if (!text) return NaN;
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(text)) return NaN;
  const number = Number(text);
  return Number.isFinite(number) ? number : NaN;
}

function ruleError(rule, label, number) {
  if (!Number.isFinite(number)) return `Escribe un número válido en «${label}».`;
  if (rule === 'positive' && !(number > 0)) return `«${label}» debe ser mayor que cero.`;
  if (rule === 'nonNegative' && number < 0) return `«${label}» debe ser mayor o igual que 0.`;
  if (rule === 'positiveInteger' && !(Number.isInteger(number) && number >= 1)) {
    return `«${label}» debe ser un número entero mayor o igual que 1.`;
  }
  return null;
}

// Tolerant normalization of a config (persistence/load): invalid or missing
// values fall back to the mode defaults; unknown keys are dropped.
export function normalizeMaterialConfig(modeRaw, raw) {
  const source = isObject(raw) ? raw : {};
  const requested = MATERIAL_MODES.includes(modeRaw) ? modeRaw : null;
  const fromRaw = MATERIAL_MODES.includes(source.mode) ? source.mode : null;
  const resolvedMode = requested || fromRaw || 'factor';
  const defaults = defaultMaterialConfig(resolvedMode);
  const config = { mode: resolvedMode };
  for (const key of MODE_KEYS[resolvedMode]) {
    if (key === 'rounding') {
      config.rounding = resolvedMode === 'paint' ? (source.rounding === 'gallon' ? 'gallon' : 'half_gallon') : 'ceil';
      continue;
    }
    if (key === 'yieldAmount') {
      // Optional positive recipe yield; missing/invalid means "definir al usar".
      const number = parsePlainNumber(source.yieldAmount);
      config.yieldAmount = Number.isFinite(number) && number > 0 ? number : null;
      continue;
    }
    const rule = PARAM_RULES[key].rule;
    const number = parsePlainNumber(source[key]);
    config[key] = Number.isFinite(number) && !ruleError(rule, PARAM_RULES[key].label, number)
      ? number
      : defaults[key];
  }
  const merma = parsePlainNumber(source.mermaPct);
  config.mermaPct = Number.isFinite(merma) && merma >= 0 ? merma : DEFAULT_WASTE_PCT;
  if (resolvedMode !== 'paint') config.rounding = 'ceil';
  return config;
}

// Validates raw config values (numbers or numeric text). Returns
// { ok, errors: { key: message }, config }. options.unit gets the literal
// purchase unit into the dynamic "Rendimiento por <unidad>" messages.
export function validateMaterialConfig(modeRaw, raw, options = {}) {
  const mode = MATERIAL_MODES.includes(modeRaw) ? modeRaw : null;
  const source = isObject(raw) ? raw : {};
  const unit = isObject(options) ? options.unit : '';
  const labelFor = (key) => (key === 'coverageAmount' || key === 'yieldAmount'
    ? yieldLabel(unit)
    : PARAM_RULES[key].label);
  if (!mode) {
    return { ok: false, errors: { mode: 'Elige un modo de cálculo válido.' }, config: null };
  }
  const errors = {};
  const defaults = defaultMaterialConfig(mode);
  const config = { mode };
  for (const key of MODE_KEYS[mode]) {
    if (key === 'rounding') {
      if (source.rounding !== 'half_gallon' && source.rounding !== 'gallon') {
        errors.rounding = 'Elige un redondeo válido en «Redondeo de compra».';
        config.rounding = defaults.rounding;
      } else {
        config.rounding = source.rounding;
      }
      continue;
    }
    if (key === 'yieldAmount') {
      // Optional: null/empty is valid ("definir al usar"); when present it
      // must be a number greater than zero.
      const rawYield = source.yieldAmount;
      const emptyYield = rawYield === null || rawYield === undefined
        || (typeof rawYield === 'string' && !rawYield.trim());
      if (emptyYield) {
        config.yieldAmount = null;
      } else {
        const number = parsePlainNumber(rawYield);
        if (Number.isFinite(number) && number > 0) {
          config.yieldAmount = number;
        } else {
          errors.yieldAmount = `«${yieldLabel(unit)}» debe ser mayor que cero.`;
          config.yieldAmount = null;
        }
      }
      continue;
    }
    const rule = PARAM_RULES[key].rule;
    const number = parsePlainNumber(source[key]);
    const message = ruleError(rule, labelFor(key), number);
    if (message) {
      errors[key] = message;
      config[key] = defaults[key];
    } else {
      config[key] = number;
    }
  }
  const merma = parsePlainNumber(source.mermaPct);
  const mermaError = ruleError('nonNegative', PARAM_RULES.mermaPct.label, merma);
  if (mermaError) {
    errors.mermaPct = mermaError;
    config.mermaPct = DEFAULT_WASTE_PCT;
  } else {
    config.mermaPct = merma;
  }
  if (mode !== 'paint') config.rounding = 'ceil';
  const keys = Object.keys(errors);
  return keys.length
    ? { ok: false, errors, config: null, message: errors[keys[0]] }
    : { ok: true, errors: {}, config };
}

// Config without its `mode` key: the params snapshot of a material line.
export function configParamsOf(config) {
  const normalized = normalizeMaterialConfig(config && config.mode, config);
  const params = {};
  for (const key of Object.keys(normalized)) {
    if (key !== 'mode') params[key] = normalized[key];
  }
  return params;
}

// --- Global material preconfiguration ---------------------------------------------

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// Tolerant normalization for persistence/load: returns null when there is no
// usable name; missing or invalid values fall back to defaults. Legacy
// framing presets (config.mode === 'framing') become framing: true with
// config.mode 'manual', magnitudes ['area','count'] and roles []. Legacy
// appliesTo is converted to roles with the calcId map and dropped.
export function normalizeMaterialPreset(raw) {
  if (!isObject(raw)) return null;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, MATERIAL_NAME_MAX) : '';
  if (!name) return null;
  // Optional brand (retro-compatible: missing or non-string becomes '').
  const brand = typeof raw.brand === 'string' ? raw.brand.trim().slice(0, MATERIAL_BRAND_MAX) : '';
  const description = typeof raw.description === 'string'
    ? raw.description.trim().slice(0, MATERIAL_DESCRIPTION_MAX)
    : '';
  const rawUnit = typeof raw.unit === 'string' ? raw.unit.trim().slice(0, MATERIAL_UNIT_MAX) : '';
  const unit = rawUnit || 'unidad';
  const configSource = isObject(raw.config) ? raw.config : {};
  const legacyFraming = configSource.mode === 'framing';
  const framing = raw.framing === true || legacyFraming || configSource.mode === 'manual';
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : newId('mat');
  if (framing) {
    const config = normalizeMaterialConfig('manual', configSource);
    const fromRaw = normalizeMaterialMagnitudes(raw.magnitudes);
    const magnitudes = fromRaw.length ? fromRaw : ['area', 'count'];
    return {
      id,
      name,
      brand,
      description,
      unit,
      unitPrice: normalizeUnitPrice(raw.unitPrice),
      currency: DEFAULT_CURRENCY,
      hidden: raw.hidden === true,
      framing: true,
      magnitudes,
      roles: [],
      config,
    };
  }
  const rawMode = AUTO_MATERIAL_MODES.includes(configSource.mode) ? configSource.mode : 'factor';
  const config = normalizeMaterialConfig(rawMode, configSource);
  const legacyList = Array.isArray(raw.appliesTo) ? raw.appliesTo : [];
  let legacyIds = legacyList.filter((id, index, list) => (
    typeof id === 'string'
    && list.indexOf(id) === index
    && isCalcMaterialCapable(id)
    && isCalcCompatibleWithMode(rawMode, id)
  ));
  if (rawMode === 'coverage' && legacyIds.length) {
    const firstKind = calcKindOf(legacyIds[0]);
    legacyIds = legacyIds.filter((id) => calcKindOf(id) === firstKind);
  }
  const roles = Array.isArray(raw.roles) ? normalizeRoles(raw.roles) : rolesFromAppliesTo(legacyList);
  const roleCalcIds = calcIdsForRoles(roles).filter((id) => isCalcCompatibleWithMode(rawMode, id));
  const fromRaw = normalizeMaterialMagnitudes(raw.magnitudes);
  const magnitudes = fromRaw.length
    ? fromRaw
    : deriveMaterialMagnitudes(rawMode, legacyIds.length ? legacyIds : roleCalcIds);
  return {
    id,
    name,
    brand,
    description,
    unit,
    unitPrice: normalizeUnitPrice(raw.unitPrice),
    currency: DEFAULT_CURRENCY,
    hidden: raw.hidden === true,
    framing: false,
    magnitudes,
    roles,
    config,
  };
}

// Validates the values of the material form. Returns
// { ok, errors: { field: message }, material } where field keys are form
// fields (name, description, unit, unitPrice, framing, magnitudes, roles,
// mode) and config parameter keys (coverageAmount, sheetWidth, ..., mermaPct,
// rounding). The currency is fixed to 'USD' (any input code is ignored).
export function validateMaterialPreset(raw) {
  const source = isObject(raw) ? raw : {};
  const errors = {};

  const name = typeof source.name === 'string' ? source.name.trim() : '';
  if (!name) errors.name = 'Escribe un nombre para el material.';
  else if (name.length > MATERIAL_NAME_MAX) {
    errors.name = `Usa como máximo ${MATERIAL_NAME_MAX} caracteres en el nombre.`;
  }

  const brand = typeof source.brand === 'string' ? source.brand.trim() : '';
  if (brand.length > MATERIAL_BRAND_MAX) {
    errors.brand = `Usa como máximo ${MATERIAL_BRAND_MAX} caracteres en la marca.`;
  }

  const description = typeof source.description === 'string' ? source.description.trim() : '';
  if (description.length > MATERIAL_DESCRIPTION_MAX) {
    errors.description = `Usa como máximo ${MATERIAL_DESCRIPTION_MAX} caracteres en la descripción.`;
  }

  const unit = typeof source.unit === 'string' ? source.unit.trim() : '';
  if (!unit) errors.unit = 'Escribe la unidad de compra (ej. caja, pieza, hoja).';
  else if (unit.length > MATERIAL_UNIT_MAX) {
    errors.unit = `Usa como máximo ${MATERIAL_UNIT_MAX} caracteres en la unidad.`;
  }

  let unitPrice = null;
  if (source.unitPrice !== null && source.unitPrice !== undefined && source.unitPrice !== '') {
    const price = parsePlainNumber(source.unitPrice);
    if (!Number.isFinite(price)) {
      errors.unitPrice = 'Escribe un precio válido (0 o mayor) o deja el campo vacío para «Sin cotizar».';
    } else if (price < 0) {
      errors.unitPrice = 'El precio unitario debe ser mayor o igual que 0.';
    } else if (price > MAX_UNIT_PRICE) {
      errors.unitPrice = 'El precio unitario es demasiado grande.';
    } else {
      unitPrice = roundMoney(price);
    }
  }

  const currency = DEFAULT_CURRENCY;
  const framing = source.framing === true;

  // magnitudes: required, known ids, >= 1, unique.
  const rawMagnitudes = Array.isArray(source.magnitudes) ? source.magnitudes : [];
  const validIds = rawMagnitudes.every((id) => typeof id === 'string' && Boolean(MATERIAL_MAGNITUDES[id]));
  const uniqueIds = new Set(rawMagnitudes).size === rawMagnitudes.length;
  if (!rawMagnitudes.length) errors.magnitudes = 'Marca al menos una magnitud.';
  else if (!validIds) errors.magnitudes = 'Las magnitudes contienen valores no válidos.';
  else if (!uniqueIds) errors.magnitudes = 'No repitas una magnitud.';
  const magnitudes = normalizeMaterialMagnitudes(rawMagnitudes);

  const rawMode = typeof source.mode === 'string' ? source.mode : '';
  let mode = null;
  if (framing) {
    if (rawMode !== 'manual') {
      errors.mode = 'La madera de estructura no tiene cálculo automático: usa el modo Manual.';
    } else {
      mode = 'manual';
    }
  } else if (rawMode === 'manual') {
    errors.mode = 'El modo Manual solo es válido con «Madera de estructura».';
  } else if (AUTO_MATERIAL_MODES.includes(rawMode)) {
    mode = rawMode;
  } else {
    errors.mode = 'Elige un modo de cálculo válido.';
  }

  // Automatic materials only accept magnitudes calculations can produce today
  // (area/length/volume/count/weight) and at least one must be usable by the
  // chosen mode. Coverage needs EXACTLY ONE measurable magnitude (area/length/
  // volume/count/weight) so its yield has a single meaning; sheet/paint only
  // accept area; factor accepts any of the five.
  if (mode && mode !== 'manual' && !errors.magnitudes) {
    const usableCount = magnitudes.filter((id) => USABLE_MATERIAL_MAGNITUDE_IDS.includes(id)).length;
    if (usableCount !== magnitudes.length) {
      errors.magnitudes = 'Un material automático solo puede usar magnitudes que produzcan cálculos (Área SF, Longitud LF, Volumen CF, Unidad EA o Peso LB).';
    } else if (mode === 'coverage' && usableCount !== 1) {
      errors.mode = 'En modo Rendimiento por unidad de compra, elige exactamente una magnitud medible (Área, Longitud, Volumen, Unidad o Peso) para que el rendimiento tenga un solo significado.';
    } else if ((mode === 'sheet' || mode === 'paint')
      && magnitudes.some((id) => !isModeCompatibleWithMagnitude(mode, id))) {
      errors.mode = 'Los modos Hoja y Pintura solo admiten la magnitud Área (SF).';
    } else if (!magnitudes.some((id) => isModeCompatibleWithMagnitude(mode, id))) {
      errors.mode = 'El modo elegido no es compatible con las magnitudes marcadas.';
    }
  }

  // Config values (specific params + merma + rounding).
  const configSource = isObject(source.config) ? source.config : {};
  let config = null;
  if (framing || mode) {
    const configMode = framing ? 'manual' : mode;
    const configValidation = validateMaterialConfig(configMode, {
      ...configSource,
      rounding: configMode === 'paint' ? (configSource.rounding !== undefined ? configSource.rounding : 'half_gallon') : 'ceil',
    }, { unit });
    if (!configValidation.ok) {
      for (const [key, message] of Object.entries(configValidation.errors)) {
        if (key !== 'mode') errors[key] = message;
      }
    } else {
      config = configValidation.config;
    }
  }

  // roles: optional list of surface role ids ([] = General: every compatible
  // drawing calculation of its magnitudes). Valid ids, no duplicates.
  // Framing/manual materials keep roles [].
  let roles = [];
  if (!framing && !errors.magnitudes) {
    if (source.roles !== undefined && source.roles !== null && !Array.isArray(source.roles)) {
      errors.roles = 'Las superficies seleccionadas no son válidas.';
    } else {
      const rawRoles = Array.isArray(source.roles) ? source.roles : [];
      const valid = rawRoles.every((id) => isSurfaceRole(id));
      const unique = new Set(rawRoles).size === rawRoles.length;
      if (!valid) errors.roles = 'Las superficies seleccionadas no son válidas.';
      else if (!unique) errors.roles = 'No repitas una superficie.';
      roles = normalizeRoles(rawRoles);
    }
  }

  const keys = Object.keys(errors);
  if (keys.length) {
    return { ok: false, errors, message: errors[keys[0]], material: null };
  }

  const id = typeof source.id === 'string' && source.id.trim() ? source.id.trim() : undefined;
  const material = normalizeMaterialPreset({
    ...(id ? { id } : {}),
    name,
    brand,
    description,
    unit,
    unitPrice,
    currency,
    hidden: source.hidden === true,
    framing,
    magnitudes,
    roles: framing ? [] : roles,
    config,
  });
  return { ok: true, errors: {}, material };
}

// The seed catalog lives in data/materials_seed.js (English material names and
// purchase units, US residential remodeling). The old six Spanish base
// materials are kept only as legacy ids for the one-time migration
// (LEGACY_SEED_IDS).

// Legacy local price catalog item -> generic global material (migration from
// IndexedDB v2): name, unit and price imported as 'factor' (factor 1, 0 %
// waste) with roles [] (General: every compatible calculation), visible.
export function priceItemToMaterialPreset(raw) {
  if (!isObject(raw)) return null;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) return null;
  const notes = typeof raw.notes === 'string' ? raw.notes.trim() : '';
  return normalizeMaterialPreset({
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : undefined,
    name,
    description: notes || 'Importado del catálogo de precios.',
    unit: typeof raw.unit === 'string' && raw.unit.trim() ? raw.unit.trim() : 'unidad',
    unitPrice: normalizeUnitPrice(raw.unitPrice),
    currency: DEFAULT_CURRENCY,
    hidden: false,
    framing: false,
    magnitudes: ['area', 'length'],
    roles: [],
    config: { mode: 'factor', factor: 1, mermaPct: 0, rounding: 'ceil' },
  });
}

// --- Selector helpers -------------------------------------------------------------

// A material is offered for a drawing calculation when the calculation is
// available, the material is visible (not hidden), is not "Madera de
// estructura" (framing/manual), the calculation kind is one of its
// magnitudes, its mode is compatible with that kind, the calculation has a
// surface role and the material is General (roles []) or includes that role.
export function isMaterialAvailableForCalc(preset, calcId, available = true) {
  if (available === false) return false;
  if (!isObject(preset) || preset.hidden === true || isFramingMaterialPreset(preset)) return false;
  const calc = getCalculation(calcId);
  if (!calc || (calc.kind !== 'area' && calc.kind !== 'length')) return false;
  if (!calc.role) return false;
  const config = isObject(preset.config) ? preset.config : {};
  const mode = AUTO_MATERIAL_MODES.includes(config.mode) ? config.mode : null;
  if (!mode) return false;
  const magnitudes = Array.isArray(preset.magnitudes) ? preset.magnitudes : [];
  if (!magnitudes.includes(calc.kind)) return false;
  if (!isCalcCompatibleWithMode(mode, calcId)) return false;
  const roles = presetRoles(preset);
  return roles.length === 0 || roles.includes(calc.role);
}

// Candidate material for a manual calculation of the given magnitude:
// visible (not hidden), its magnitudes include the calculation magnitude, its
// mode is compatible with that magnitude and the recipe is computable (the
// recipe inputs it lacks are reported by resolveRecipeParams so the UI asks
// for them). Optional role: '' (General calculation) ignores material roles;
// a role id accepts material General (roles []) or materials whose roles
// include it. "Madera de estructura"/manual mode is offered here.
export function isMaterialAvailableForManualCalc(preset, magnitude, role = '') {
  if (!isObject(preset) || preset.hidden === true) return false;
  if (typeof magnitude !== 'string' || !MATERIAL_MAGNITUDES[magnitude]) return false;
  const config = isObject(preset.config) ? preset.config : {};
  const requestedMode = config.mode === 'framing' ? 'manual' : config.mode;
  const mode = MATERIAL_MODES.includes(requestedMode) ? requestedMode : null;
  if (!mode) return false;
  const magnitudes = Array.isArray(preset.magnitudes) ? preset.magnitudes : [];
  if (!magnitudes.includes(magnitude)) return false;
  if (!isModeCompatibleWithMagnitude(mode, magnitude)) return false;
  const wanted = typeof role === 'string' ? role.trim() : '';
  if (wanted) {
    const roles = presetRoles(preset);
    if (roles.length && !roles.includes(wanted)) return false;
  }
  return true;
}

// Pure recipe resolution for a material preset and a calculation magnitude:
// returns the normalized params the recipe needs with the material values and
// the `missing` list of params the UI must ask the user (for example
// yieldAmount absent in a manual recipe). `compatible` is false when the
// material mode cannot compute that magnitude (params is then empty).
export function resolveRecipeParams(preset, magnitude) {
  const source = isObject(preset) ? preset : {};
  const config = isObject(source.config) ? source.config : {};
  const requestedMode = config.mode === 'framing' ? 'manual' : config.mode;
  const mode = MATERIAL_MODES.includes(requestedMode) ? requestedMode : null;
  if (!mode || typeof magnitude !== 'string' || !MATERIAL_MAGNITUDES[magnitude]) {
    return { mode, compatible: false, params: {}, missing: [], needsInput: false };
  }
  const normalized = normalizeMaterialConfig(mode, config);
  const declared = Array.isArray(source.magnitudes) && source.magnitudes.length
    ? source.magnitudes
    : null;
  const compatible = isModeCompatibleWithMagnitude(mode, magnitude)
    && (!declared || declared.includes(magnitude));
  if (!compatible) {
    return { mode, compatible: false, params: {}, missing: [], needsInput: false };
  }
  const params = {};
  for (const key of Object.keys(normalized)) {
    if (key !== 'mode') params[key] = normalized[key];
  }
  const missing = [];
  // Count (Unidad) has a fixed manual yield of 1 EA per purchase unit, so the
  // yieldAmount input is never requested for that magnitude.
  if (mode === 'manual' && magnitude !== 'count' && params.yieldAmount === null) missing.push('yieldAmount');
  return { mode, compatible: true, params, missing, needsInput: missing.length > 0 };
}

function foldText(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function rolesLabels(preset) {
  return roleLabelsOf(presetRoles(preset));
}

// Text for the catalog/selector: "Piso · Pared", "General (todos)" or "—"
// for framing/manual materials.
export function rolesDisplayText(preset) {
  const labels = rolesLabels(preset);
  if (labels.length) return labels.join(' · ');
  return isFramingMaterialPreset(preset) ? '—' : 'General (todos)';
}

function roleSearchText(preset) {
  const labels = rolesLabels(preset);
  return labels.length ? labels.join(' ') : 'General todas todos';
}

export function rolesSearchLabels(roles) {
  return roleLabelsOf(roles);
}

function magnitudesText(preset) {
  const list = Array.isArray(preset.magnitudes) ? preset.magnitudes : [];
  return list.map((id) => {
    const info = MATERIAL_MAGNITUDES[id];
    return info ? `${info.label} ${info.code} ${info.name} ${info.hint}` : '';
  }).join(' ');
}

function framingText(preset) {
  return isFramingMaterialPreset(preset) ? 'Madera de estructura madera rendimiento rinde' : '';
}

// Compact "Rinde 7.72 ft/Piece" (or "Se pide al usar") of a manual recipe
// material; '' for automatic materials.
export function presetYieldText(preset) {
  if (!isObject(preset) || !isFramingMaterialPreset(preset)) return '';
  const config = normalizeMaterialConfig('manual', isObject(preset.config) ? preset.config : {});
  return manualYieldText(config.yieldAmount, preset.magnitudes, preset.unit);
}

// Accent-insensitive search by name, description, unit, surface roles,
// magnitudes, "Madera de estructura" and manual yield.
export function searchMaterialPresets(presets, query) {
  const list = Array.isArray(presets) ? presets : [];
  const term = foldText(typeof query === 'string' ? query.trim() : '');
  if (!term) return list.slice();
  return list.filter((preset) => foldText(
    `${preset.name} ${preset.brand || ''} ${preset.description || ''} ${preset.unit || ''} ${roleSearchText(preset)} ${magnitudesText(preset)} ${framingText(preset)} ${presetYieldText(preset)}`,
  ).includes(term));
}

export function sortMaterialPresets(presets) {
  return [...(Array.isArray(presets) ? presets : [])].sort((a, b) => (
    String(a.name || '').localeCompare(String(b.name || ''), 'es', { sensitivity: 'base' })
  ));
}

// --- Pure parameter descriptions (UI, costs tab and PDF share these) ---------------

function trimNumber(value, decimals = 2) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  const factor = 10 ** decimals;
  const rounded = Math.round((number + Number.EPSILON) * factor) / factor;
  return String(rounded);
}

// 'length' for length calculations, 'area' otherwise (matters only for the
// coverage amount and manual yield units: ft vs sq ft vs cu ft).
export function calcKindOf(calcId) {
  const calc = getCalculation(calcId);
  return calc && calc.kind === 'length' ? 'length' : 'area';
}

// [{ label, value }] summary of a config in the active unit system. options:
// { unit, magnitudes } describe the manual recipe yield ("7.72 ft/Piece").
export function describeMaterialConfig(mode, params, calcKind = 'area', unitSystem = DEFAULT_UNIT_SYSTEM, options = {}) {
  const safeMode = MATERIAL_MODES.includes(mode) ? mode : 'factor';
  const config = normalizeMaterialConfig(safeMode, isObject(params) ? params : {});
  const opts = isObject(options) ? options : {};
  const unitText = typeof opts.unit === 'string' ? opts.unit : '';
  const kind = calcKind === 'length' || calcKind === 'volume' || calcKind === 'count' || calcKind === 'weight'
    ? calcKind
    : 'area';
  const rows = [];
  if (safeMode === 'coverage') {
    let coverageValue = formatArea(config.coverageAmount, unitSystem);
    if (kind === 'length') coverageValue = formatLength(config.coverageAmount, unitSystem);
    else if (kind === 'volume') coverageValue = formatVolume(config.coverageAmount, unitSystem);
    else if (kind === 'weight') coverageValue = formatWeight(config.coverageAmount, unitSystem);
    else if (kind === 'count') coverageValue = `${trimNumber(config.coverageAmount, 4)} EA`;
    rows.push({
      label: yieldLabel(unitText),
      value: coverageValue,
    });
  } else if (safeMode === 'sheet') {
    rows.push({
      label: yieldLabel(unitText),
      value: `${formatLength(config.sheetWidth, unitSystem)} × ${formatLength(config.sheetHeight, unitSystem)}`,
    });
  } else if (safeMode === 'manual') {
    const magnitudes = Array.isArray(opts.magnitudes) && opts.magnitudes.length ? opts.magnitudes : [kind];
    const yieldMagnitudes = kind === 'count' ? ['count'] : magnitudes;
    rows.push({ label: 'Modo', value: 'Receta manual (sin cálculo automático)' });
    rows.push({
      label: yieldLabel(unitText),
      value: manualYieldValueText(config.yieldAmount, yieldMagnitudes, typeof opts.unit === 'string' ? opts.unit : 'unidad'),
    });
  } else if (safeMode === 'paint') {
    rows.push({ label: 'Manos', value: formatCount(config.coats) });
    rows.push({ label: 'Rendimiento por galón', value: `${formatArea(config.coveragePerGallon, unitSystem)}/gal` });
    rows.push({ label: 'Compra', value: config.rounding === 'gallon' ? 'Galón entero' : 'Medio galón' });
  } else {
    rows.push({ label: 'Factor', value: trimNumber(config.factor, 4) });
  }
  rows.push({ label: 'Merma', value: `${trimNumber(config.mermaPct, 2)} %` });
  return rows;
}

// Magnitude of a manual-calculation line (from its snapshot when present);
// drawing lines keep the kind of their calculation catalog entry.
function lineMagnitudeOf(source) {
  const def = getCalculation(source.calcId);
  if (def && (def.kind === 'area' || def.kind === 'length')) return def.kind;
  const declared = normalizeMaterialMagnitudes(source.magnitudes);
  return primaryMeasurableMagnitude(declared) || calcKindOf(source.calcId);
}

// [{ label, value }] summary of a material line snapshot (must carry calcId).
export function describeLineParams(line, unitSystem = DEFAULT_UNIT_SYSTEM) {
  const source = isObject(line) ? line : {};
  const magnitudes = normalizeMaterialMagnitudes(source.magnitudes);
  return describeMaterialConfig(source.mode, source.params, lineMagnitudeOf(source), unitSystem, {
    unit: source.unit,
    magnitudes,
  });
}

// Compact text for chips/lists: "Rendimiento por Box: 20.00 sq ft · Merma: 10 %".
export function describeLineParamsText(line, unitSystem = DEFAULT_UNIT_SYSTEM) {
  return describeLineParams(line, unitSystem).map((item) => `${item.label}: ${item.value}`).join(' · ');
}

// Compact text for the PDF: zero waste is omitted to stay short.
export function describeLineParamsCompact(line, unitSystem = DEFAULT_UNIT_SYSTEM) {
  return describeLineParams(line, unitSystem)
    .filter((item) => !(item.label === 'Merma' && /^0(\.0+)? ?%$/.test(String(item.value))))
    .map((item) => `${item.label}: ${item.value}`)
    .join(' · ');
}

// [{ label, value }] summary of a global preconfiguration (uses its primary
// measurable magnitude for the coverage amount).
export function describePresetConfig(preset, unitSystem = DEFAULT_UNIT_SYSTEM) {
  const source = isObject(preset) ? preset : {};
  const config = isObject(source.config) ? source.config : {};
  const magnitudes = normalizeMaterialMagnitudes(source.magnitudes);
  const kind = primaryMeasurableMagnitude(magnitudes) || 'area';
  return describeMaterialConfig(config.mode, config, kind, unitSystem, { unit: source.unit, magnitudes });
}

export function formatPlainNumber(value, decimals = 2) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  return formatNumber(number, decimals);
}
