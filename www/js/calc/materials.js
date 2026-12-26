// Pure material quantity engine. No DOM, no storage and no global state;
// every function tolerates missing or malformed data and never returns NaN.
//
// A material line belongs to a realized calculation of its measurement and
// stores its own snapshot (it never reads the global "Materiales de Exactus"
// preconfiguration when calculating):
//   { id, calcId, materialId, catalogId, name, mode, params, magnitudes?,
//     roles?, exact, purchase, unit, unitPrice, currency }
//   - materialId / catalogId: source global material ids (catalogId optional)
//   - name / unit: snapshot of the material name and purchase unit
//   - mode + params: snapshot of the configuration (see data/material_presets.js)
//   - magnitudes: optional snapshot of the magnitudes the material covered
//     (new lines from a preset). Manual-calculation recipe lines only apply to
//     the magnitudes in this snapshot; legacy lines without it are tolerated
//     and keep working for their current calculation magnitude.
//   - roles: optional snapshot of the material surface role ids ([] = General).
//     Legacy lines without it are treated as General for role compatibility.
//   - unitPrice: number >= 0 rounded to cents, or null = "sin cotizar"
//   - currency: always 'USD' (fixed currency; any stored code normalizes to USD)
//
// Base value = total of the realized calculation the line belongs to.
// Drawing calculations are evaluated by calc/calculations.js
// (evaluateCalculation, source:'drawing'; base 0 when unavailable in the
// current drawing). Manual calculations of a note are evaluated by
// calc/manual_calcs.js (evaluateManualCalc, source:'manual'; magnitude
// length/area/volume/count/weight, always available). Modes only consume that
// canonical total in its magnitude: no calculation-specific extras.
//
// Formulas (base in the calculation magnitude, merma in %, waste = 1 + merma/100):
//   coverage exact = base * waste / coverageAmount          purchase = ceil(exact)
//   sheet    exact = base * waste / (sheetWidth * sheetHeight) purchase = ceil(exact)
//   paint    exact = (base * coats * waste) / coveragePerGallon
//            purchase = ceil(exact * 2) / 2 (half_gallon) or ceil(exact) (gallon)
//   factor   exact = base * factor * waste                  purchase = ceil(exact)
//   manual   exact = base * waste / manualYieldForMagnitude(magnitude, params)
//            purchase = ceil(exact)
//            (null yield for length/area/volume = "definir al usar" -> zero;
//             count/Unidad always uses 1 EA per purchase unit)
// A zero base always yields zero quantities (no invented numbers).
// "manual" mode is only valid for manual calculations of notes; drawing lines
// keep only the automatic modes (legacy manual/framing drawing lines are
// dropped on normalization).
//
// A tiny relative epsilon guards ceil() against binary floating point noise
// (e.g. 100 * 1.1 / 10 must be 11, not 12).

import { formatCount, formatNumber } from '../core/format.js';
import { newId } from '../core/ids.js';
import { normalizeRoles } from '../core/roles.js';
import { DEFAULT_CURRENCY, normalizeUnitPrice } from './costs.js';
import { evaluateCalculation, getCalculation } from './calculations.js';
import { evaluateManualCalc, normalizeManualCalc } from './manual_calcs.js';
import { manualYieldForMagnitude } from '../data/material_yield.js';
import {
  AUTO_MATERIAL_MODES,
  MATERIAL_MODES,
  ROUNDING_LABELS,
  configParamsOf,
  defaultMaterialConfig,
  isModeCompatibleWithMagnitude,
  normalizeMaterialConfig,
  normalizeMaterialMagnitudes,
  normalizeMaterialPreset,
  validateMaterialConfig,
} from '../data/material_presets.js';

export { MATERIAL_MODES, ROUNDING_LABELS };

const CEIL_EPSILON = 1e-9;
const NAME_MAX = 80;
const UNIT_MAX = 20;

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// ceil() that ignores binary floating point noise around integers.
export function ceilClean(value) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const tolerance = CEIL_EPSILON * Math.max(1, Math.abs(value));
  const next = Math.ceil(value - tolerance);
  return next > 0 ? next : 0;
}

// ceil(value * 2) / 2 that ignores binary floating point noise around halves.
export function halfGallonClean(value) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const doubled = value * 2;
  const tolerance = CEIL_EPSILON * Math.max(1, Math.abs(doubled));
  const next = Math.ceil(doubled - tolerance) / 2;
  return next > 0 ? next : 0;
}

// --- Config helpers -------------------------------------------------------------

// Config with mode and every defaulted parameter for a given line mode
// (automatic modes and the manual recipe).
export function normalizeConfig(mode, rawParams) {
  const resolvedMode = MATERIAL_MODES.includes(mode) ? mode : 'factor';
  return normalizeMaterialConfig(resolvedMode, isObject(rawParams) ? rawParams : {});
}

// Params snapshot (config without `mode`) for a line or draft.
export function normalizeLineParams(mode, rawParams) {
  const config = normalizeConfig(mode, rawParams);
  const params = {};
  for (const key of Object.keys(config)) {
    if (key !== 'mode') params[key] = config[key];
  }
  return params;
}

export function defaultLineParams(mode) {
  return configParamsOf(defaultMaterialConfig(mode));
}

export function validateLineParams(mode, rawParams, options = {}) {
  const lineMode = MATERIAL_MODES.includes(mode) ? mode : null;
  const result = validateMaterialConfig(lineMode, isObject(rawParams) ? rawParams : {}, options);
  if (!result.ok) return result;
  const params = {};
  for (const key of Object.keys(result.config)) {
    if (key !== 'mode') params[key] = result.config[key];
  }
  return { ok: true, errors: {}, params };
}

// --- Calculation base -------------------------------------------------------------

// Uses a calculation evaluation ({ available, hasTotal, total, items, source })
// to derive the base value (canonical units of its magnitude). Only the total
// and kind matter; unavailable calculations always give base 0.
export function getCalculationBaseFromEvaluation(calcId, evaluation) {
  const kind = evaluation && evaluation.kind ? evaluation.kind : 'area';
  const source = evaluation && evaluation.source === 'manual' ? 'manual' : 'drawing';
  const totalAllowed = !evaluation || evaluation.hasTotal === undefined || evaluation.hasTotal === true;
  let baseValue = 0;
  if (evaluation && evaluation.available && totalAllowed) {
    const total = Number(evaluation.total);
    if (Number.isFinite(total) && total > 0) baseValue = total;
  }
  return { available: Boolean(evaluation && evaluation.available), kind, baseValue, source };
}

// Base value of a drawing calculation against a drawing (evaluates the catalog).
export function getCalculationBase(calcId, drawing) {
  return getCalculationBaseFromEvaluation(calcId, evaluateCalculation(calcId, drawing));
}

// Base value of a manual calculation of a note (length/area/volume).
export function getManualCalculationBase(manualCalc) {
  const normalized = normalizeManualCalc(manualCalc);
  return getCalculationBaseFromEvaluation(
    normalized ? normalized.id : null,
    evaluateManualCalc(normalized),
  );
}

// --- Quantity estimation -----------------------------------------------------------

// Estimates exact and rounded purchase quantities for a snapshot.
// input: { mode, params, baseValue, total?, magnitude? } where params may
// include mermaPct, rounding and the mode params; mode defaults to
// params.mode || 'factor'. The base value comes from baseValue (drawing path,
// unchanged) or from total when baseValue is absent (manual path); when
// magnitude is given the mode must be compatible with it or the result is 0.
// The manual recipe (yieldAmount) is supported; an absent yieldAmount yields
// zero quantities until the user defines it.
// Unknown modes yield zero quantities.
// Returns { exact, purchase, rounding, roundingLabel }.
export function estimateMaterialQuantity(input = {}) {
  const source = isObject(input) ? input : {};
  const rawMode = source.mode || (isObject(source.params) && source.params.mode) || 'factor';
  const mode = MATERIAL_MODES.includes(rawMode) ? rawMode : null;
  const params = normalizeLineParams(mode || 'factor', source.params);
  const usesTotal = source.baseValue === undefined || source.baseValue === null;
  const rawBase = Number(usesTotal ? source.total : source.baseValue);
  const baseValue = Number.isFinite(rawBase) && rawBase > 0 ? rawBase : 0;
  const magnitude = typeof source.magnitude === 'string' && source.magnitude ? source.magnitude : null;
  const magnitudeOk = !magnitude || !mode || isModeCompatibleWithMagnitude(mode, magnitude);
  const wasteFactor = 1 + params.mermaPct / 100;
  let rawExact = 0;
  if (mode && baseValue > 0 && magnitudeOk) {
    switch (mode) {
      case 'coverage':
        rawExact = (baseValue * wasteFactor) / params.coverageAmount;
        break;
      case 'sheet':
        rawExact = (baseValue * wasteFactor) / (params.sheetWidth * params.sheetHeight);
        break;
      case 'paint':
        rawExact = (baseValue * params.coats * wasteFactor) / params.coveragePerGallon;
        break;
      case 'factor':
        rawExact = baseValue * params.factor * wasteFactor;
        break;
      case 'manual': {
        // Count (Unidad) always yields 1 per purchase unit; other magnitudes
        // read yieldAmount from the recipe snapshot (null = undefined).
        const yieldAmount = manualYieldForMagnitude(magnitude, params);
        if (yieldAmount !== null) rawExact = (baseValue * wasteFactor) / yieldAmount;
        break;
      }
      default:
        rawExact = 0;
    }
  }
  const exact = Number.isFinite(rawExact) && rawExact > 0 ? rawExact : 0;
  const rounding = mode === 'paint'
    ? (params.rounding === 'gallon' ? 'gallon' : 'half_gallon')
    : 'ceil';
  const rawPurchase = rounding === 'half_gallon' ? halfGallonClean(exact) : ceilClean(exact);
  const purchase = Number.isFinite(rawPurchase) && rawPurchase > 0 ? rawPurchase : 0;
  return {
    exact,
    purchase,
    rounding,
    roundingLabel: ROUNDING_LABELS[rounding] || rounding,
  };
}

// --- Persisted lines -----------------------------------------------------------------

// A manual-calculation line is compatible with a calculation magnitude when
// its mode accepts that magnitude and the magnitude belongs to its snapshot
// (legacy lines without `magnitudes` tolerate the fallbackMagnitude, i.e. the
// magnitude the calculation had before an edit).
export function isLineCompatibleWithMagnitude(line, magnitude, fallbackMagnitude = null) {
  if (!isObject(line) || typeof magnitude !== 'string' || !magnitude) return false;
  if (!MATERIAL_MODES.includes(line.mode)) return false;
  if (!isModeCompatibleWithMagnitude(line.mode, magnitude)) return false;
  const declared = normalizeMaterialMagnitudes(line.magnitudes);
  if (!declared.length) {
    return typeof fallbackMagnitude === 'string' && fallbackMagnitude
      ? fallbackMagnitude === magnitude
      : true;
  }
  return declared.includes(magnitude);
}

// Role compatibility of a line with a manual-calculation role: General ('' or
// null) accepts every line; a non-empty role accepts material General lines
// (roles [] or absent) and lines whose material roles include that role.
export function isLineCompatibleWithRole(line, role = '') {
  if (!isObject(line)) return false;
  const wanted = typeof role === 'string' ? role.trim() : '';
  if (!wanted) return true;
  const declared = Array.isArray(line.roles) ? normalizeRoles(line.roles) : [];
  return declared.length === 0 || declared.includes(wanted);
}

function composeLine(raw, calcId, base, id) {
  const isManual = base.source === 'manual';
  const declaredMagnitudes = normalizeMaterialMagnitudes(raw.magnitudes);
  const declaredRoles = Array.isArray(raw.roles) ? normalizeRoles(raw.roles) : null;
  if (isManual) {
    // Manual calculations produce length/area/volume/count (Unidad)/weight
    // (Peso) and accept every recipe mode compatible with that magnitude
    // (manual included); the line snapshot's magnitudes must include the
    // calculation magnitude.
    if (base.kind !== 'length' && base.kind !== 'area' && base.kind !== 'volume' && base.kind !== 'count' && base.kind !== 'weight') return null;
    if (declaredMagnitudes.length && !declaredMagnitudes.includes(base.kind)) return null;
  } else {
    const def = getCalculation(calcId);
    if (!def || (def.kind !== 'area' && def.kind !== 'length')) return null;
  }
  // Drawing lines keep only automatic modes (legacy framing/manual lines are
  // dropped); manual-calculation lines accept manual mode too when compatible.
  const allowedModes = isManual ? MATERIAL_MODES : AUTO_MATERIAL_MODES;
  const mode = allowedModes.includes(raw.mode) ? raw.mode : null;
  if (!mode) return null;
  if (isManual && !isModeCompatibleWithMagnitude(mode, base.kind)) return null;
  const params = normalizeLineParams(mode, raw.params);
  const nameText = typeof raw.name === 'string' ? raw.name.trim().slice(0, NAME_MAX) : '';
  const name = nameText || 'Material';
  const unitText = typeof raw.unit === 'string' ? raw.unit.trim().slice(0, UNIT_MAX) : '';
  const unit = unitText || 'unidad';
  // New lines keep their preset magnitude snapshot; legacy manual lines adopt
  // the current calculation magnitude so a later change cannot reinterpret
  // their yield.
  const snapshotMagnitudes = declaredMagnitudes.length
    ? declaredMagnitudes
    : (isManual ? [base.kind] : null);
  const quantity = isManual
    ? estimateMaterialQuantity({
      mode,
      params,
      total: base.baseValue,
      magnitude: base.kind,
    })
    : estimateMaterialQuantity({
      mode,
      params,
      baseValue: base.baseValue,
    });
  return {
    id,
    calcId,
    materialId: typeof raw.materialId === 'string' && raw.materialId.trim() ? raw.materialId.trim() : null,
    catalogId: typeof raw.catalogId === 'string' && raw.catalogId.trim() ? raw.catalogId.trim() : null,
    name,
    mode,
    params,
    ...(snapshotMagnitudes ? { magnitudes: snapshotMagnitudes } : {}),
    ...(declaredRoles ? { roles: declaredRoles } : {}),
    exact: quantity.exact,
    purchase: quantity.purchase,
    unit,
    unitPrice: normalizeUnitPrice(raw.unitPrice),
    currency: DEFAULT_CURRENCY,
  };
}

// Builds one persisted line from a snapshot draft against the drawing:
// { id?, calcId, materialId?, catalogId?, name, mode, params, unit, unitPrice?, currency? }.
// Returns null for an invalid calcId (unknown or not an area/length calc).
export function buildMaterialLine(rawLine, drawing) {
  if (!isObject(rawLine)) return null;
  const calcId = typeof rawLine.calcId === 'string' ? rawLine.calcId : '';
  if (!calcId) return null;
  const base = getCalculationBase(calcId, drawing);
  const id = typeof rawLine.id === 'string' && rawLine.id.trim() ? rawLine.id.trim() : newId('mline');
  return composeLine(rawLine, calcId, base, id);
}

// Builds one persisted line for a manual calculation of a note (manual,
// coverage, sheet, paint or factor recipe compatible with its magnitude).
export function buildMaterialLineForManualCalc(rawLine, manualCalc) {
  if (!isObject(rawLine)) return null;
  const calc = normalizeManualCalc(manualCalc);
  if (!calc) return null;
  const base = getCalculationBaseFromEvaluation(calc.id, evaluateManualCalc(calc));
  const id = typeof rawLine.id === 'string' && rawLine.id.trim() ? rawLine.id.trim() : newId('mline');
  return composeLine({ ...rawLine, calcId: calc.id }, calc.id, base, id);
}

// Builds a Map id -> calculation base for the given manual calculations
// (invalid entries are ignored).
function buildManualBaseMap(manualCalcs) {
  const map = new Map();
  if (!Array.isArray(manualCalcs)) return map;
  for (const item of manualCalcs) {
    const normalized = normalizeManualCalc(item);
    if (!normalized) continue;
    map.set(normalized.id, getCalculationBaseFromEvaluation(
      normalized.id,
      evaluateManualCalc(normalized),
    ));
  }
  return map;
}

// Recalculates lines against a drawing. `allowedCalcIds` (Set | array | null):
// when given, lines whose calcId is not a realized drawing calculation are
// dropped. `manualCalcs` (array of manual calculations, optional): lines whose
// calcId belongs to one of them are recalculated against that manual
// calculation instead of the drawing. Missing/duplicate ids are repaired;
// snapshots of name, config and price are preserved.
export function recalculateMaterialLines(lines, drawing, allowedCalcIds = null, manualCalcs = null) {
  if (!Array.isArray(lines)) return [];
  const allowed = allowedCalcIds instanceof Set
    ? allowedCalcIds
    : (Array.isArray(allowedCalcIds) ? new Set(allowedCalcIds) : null);
  const manualBases = buildManualBaseMap(manualCalcs);
  const bases = new Map();
  const baseFor = (calcId) => {
    if (bases.has(calcId)) return bases.get(calcId);
    const value = manualBases.has(calcId)
      ? manualBases.get(calcId)
      : getCalculationBase(calcId, drawing);
    bases.set(calcId, value);
    return value;
  };
  const seenIds = new Set();
  const result = [];
  for (const line of lines) {
    if (!isObject(line)) continue;
    const calcId = typeof line.calcId === 'string' ? line.calcId : null;
    if (!calcId) continue;
    const isManual = manualBases.has(calcId);
    if (!isManual) {
      if (allowed && !allowed.has(calcId)) continue;
      const def = getCalculation(calcId);
      if (!def || (def.kind !== 'area' && def.kind !== 'length')) continue;
    }
    let id = typeof line.id === 'string' && line.id.trim() ? line.id.trim() : '';
    if (!id || seenIds.has(id)) id = newId('mline');
    const built = composeLine(line, calcId, baseFor(calcId), id);
    if (!built) continue;
    seenIds.add(id);
    result.push(built);
  }
  return result;
}

// Normalizes raw persisted lines (load/import/duplicate) against a drawing
// and, when given, the realized calculations of the measurement. `calculations`
// accepts [{ calcId }] entries (drawing calculations), manual calculation
// objects ({ id, name, kind, total } or legacy { id, lengthFt, ... }), plain
// calcId strings or a Set. Manual calculations can also be passed explicitly
// as the fourth argument. Lines with unknown calcIds are dropped.
export function normalizeMaterialLines(rawLines, drawing, calculations = null, manualCalcs = null) {
  let source = null;
  if (calculations instanceof Set) source = [...calculations];
  else if (Array.isArray(calculations)) source = calculations;
  const manualList = [];
  const pushManual = (item) => {
    const normalized = normalizeManualCalc(item);
    if (normalized) manualList.push(normalized);
  };
  if (Array.isArray(manualCalcs)) {
    for (const item of manualCalcs) pushManual(item);
  }
  const drawingIds = [];
  if (source) {
    for (const item of source) {
      if (typeof item === 'string') {
        if (item) drawingIds.push(item);
        continue;
      }
      if (!isObject(item)) continue;
      if (typeof item.calcId === 'string' && item.calcId) {
        drawingIds.push(item.calcId);
        continue;
      }
      // Manual calculation object (no calcId; has id and its total/kind).
      pushManual(item);
    }
  }
  let allowed = null;
  if (source) {
    allowed = new Set(drawingIds);
    for (const calc of manualList) allowed.add(calc.id);
  }
  return recalculateMaterialLines(rawLines, drawing, allowed, manualList);
}

// Snapshot input for adding a global preconfigured material as-is to a
// calculation: { calcId, materialId, catalogId, name, mode, params, unit, unitPrice, currency }.
// By default (drawing calculations) framing/manual materials are rejected;
// with { allowManual: true } (manual calculations of notes) manual recipes
// are allowed and their yieldAmount snapshot is included.
export function presetToLineInput(presetInput, calcId, options = {}) {
  const preset = normalizeMaterialPreset(presetInput);
  if (!preset) return null;
  const allowManual = isObject(options) && options.allowManual === true;
  const mode = preset.config.mode;
  if (!MATERIAL_MODES.includes(mode)) return null;
  if (!allowManual && (preset.framing || mode === 'manual')) return null;
  return {
    calcId,
    materialId: preset.id,
    catalogId: preset.id,
    name: preset.name,
    mode,
    params: configParamsOf(preset.config),
    ...(Array.isArray(preset.magnitudes) && preset.magnitudes.length
      ? { magnitudes: normalizeMaterialMagnitudes(preset.magnitudes) }
      : {}),
    roles: normalizeRoles(preset.roles),
    unit: preset.unit,
    unitPrice: preset.unitPrice,
    currency: preset.currency,
  };
}

// --- Display helpers -----------------------------------------------------------------

const UNIT_PLURALS = Object.freeze({
  caja: 'cajas',
  pieza: 'piezas',
  hoja: 'hojas',
  galón: 'galones',
  galon: 'galones',
  rollo: 'rollos',
  bolsa: 'bolsas',
  unidad: 'unidades',
  montante: 'montantes',
  litro: 'litros',
  pie: 'pies',
  metro: 'metros',
  // English purchase units of the "Materiales de Exactus" seed catalog.
  sheet: 'sheets',
  box: 'boxes',
  bag: 'bags',
  roll: 'rolls',
  piece: 'pieces',
  gallon: 'gallons',
  pail: 'pails',
  'sq yd': 'Sq Yd',
});

const UNIT_SINGULARS = Object.freeze({
  cajas: 'caja',
  piezas: 'pieza',
  hojas: 'hoja',
  galones: 'galón',
  rollos: 'rollo',
  bolsas: 'bolsa',
  unidades: 'unidad',
  montantes: 'montante',
  litros: 'litro',
});

// Singular/plural forms of a free-text purchase unit ("caja" -> cajas).
export function unitForms(unit) {
  const text = typeof unit === 'string' && unit.trim() ? unit.trim() : 'unidad';
  const lower = text.toLowerCase();
  const many = UNIT_PLURALS[lower] || text;
  const one = UNIT_SINGULARS[lower] || text;
  return { one, many };
}

// Quantity text with up to 2 decimals and no trailing zeros: 7 -> "7",
// 7.5 -> "7.5", 6.6 -> "6.6".
export function formatMaterialQuantity(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  const rounded = Math.round((number + Number.EPSILON) * 100) / 100;
  if (Number.isInteger(rounded)) return formatCount(rounded);
  return formatNumber(rounded, 2).replace(/0+$/, '').replace(/\.$/, '');
}

// Rounded purchase text: "7 cajas", "2.5 galones", "1 caja".
export function formatPurchaseWithUnit(value, unit = 'unidad') {
  const forms = unitForms(unit);
  const number = Number(value);
  const safe = Number.isFinite(number) ? number : 0;
  const label = safe === 1 ? forms.one : forms.many;
  return `${formatMaterialQuantity(safe)} ${label}`.trim();
}

// Exact quantity text with two decimals: "6.60 cajas".
export function formatExactWithUnit(value, unit = 'unidad') {
  const forms = unitForms(unit);
  const number = Number(value);
  const safe = Number.isFinite(number) ? number : 0;
  const label = safe === 1 ? forms.one : forms.many;
  return `${formatNumber(safe, 2)} ${label}`.trim();
}
