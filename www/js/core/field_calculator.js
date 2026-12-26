// Pure field calculator for manual calculations of "Notas y Cálculo" and
// reusable by any future magnitude field. No DOM, no storage and no global
// state.
//
// The user types measures and operations with on-screen keys:
//   - digits, '/' (fractions like 6 1/2), '.' (decimal separator)
//   - direct unit/magnitude buttons (no capture-unit selector):
//       Pie / Pulgada / [Metro]        -> ft / in / m
//       Pie² / Pulgada² / [Metro²]     -> sq ft / sq in / m²
//       Pie³ / Pulgada³ / [Metro³]     -> cu ft / cu in / m³
//       Unidad                         -> count (EA)
//     The six imperial unit buttons and Unidad are always available in any
//     project system; Metro, Metro² and Metro³ are added in metric projects.
//     A typed number + unit button is read in THAT unit and converted to
//     canonical ft / sq ft / cu ft (e.g. 2.5 + Pie² -> 2.5 sq ft;
//     30 + Pulgada -> 2.5 ft; 10 + Pulgada² -> 0.06944 sq ft; 1.5 + Pie³ ->
//     1.5 cu ft; 24 + Unidad -> 24 EA). Explicit length text (ft, in, m, ', ")
//     still follows parseLength of core/units.js for each project system.
//   - + − × ÷ with standard precedence (× ÷ before + −) and parentheses
//
// Magnitudes: scalar (dimensionless), length (ft), area (sq ft), volume
// (cu ft) and count (Unidad / EA).
//   • bare numbers inside a compound expression are scalars; a single bare
//     number without operators is read as a length in the system's base unit
//     (parseLength semantics)
//   • scalar ×/÷ any magnitude scales it (non-scalar ÷ scalar keeps kind)
//   • length × length -> area; area × length -> volume (both orders)
//   • length ÷ length -> scalar; area ÷ length -> length; volume ÷ length ->
//     area; volume ÷ area -> length; area ÷ area -> scalar
//   • count (Unidad) only combines with itself (+/−) and scalars (×/÷);
//     mixing count with length/area/volume or other undefined combos is an
//     error
//   • +/− require the same magnitude (otherwise a readable error)
//   • division by zero is an error
//
// Result format: { ok, error, expression, value, kind, display, incomplete }
// with canonical values (ft / sq ft / cu ft / EA) and display formatted with
// formatLength / formatArea / formatVolume (or "<n> EA" for count).
// A manual calculation total must be a measure > 0 of kind length, area,
// volume or count; evaluateTotal() enforces it.

import { formatNumber } from './format.js';
import {
  CUFT_TO_M3,
  DEFAULT_UNIT_SYSTEM,
  FT_TO_M,
  KG_TO_LB,
  M2_TO_SQFT,
  formatArea,
  formatLength,
  formatVolume,
  formatWeight,
  getUnitSystem,
  parseLength,
} from './units.js';

export const CALCULATOR_MAGNITUDES = Object.freeze(['length', 'area', 'volume', 'count', 'weight']);
export const TOTAL_MAGNITUDE_ERROR = 'El total debe ser una medida mayor que cero (longitud, área, volumen, unidad o peso)';

// Direct unit/magnitude buttons. The six imperial units and Unidad are always
// offered (any project system); Metro, Metro² and Metro³ are added only in
// metric projects (unitSystem === 'm'). `suffix` is appended to the typed
// number so the literal parser converts it to canonical ft / sq ft / cu ft.
const UNIT_DEFS = Object.freeze({
  ft: Object.freeze({ key: 'ft', label: 'Pie', kind: 'length', family: 'length', suffix: ' ft', ariaLabel: 'Pie (longitud)' }),
  in: Object.freeze({ key: 'in', label: 'Pulgada', kind: 'length', family: 'length', suffix: ' in', ariaLabel: 'Pulgada (longitud)' }),
  m: Object.freeze({ key: 'm', label: 'Metro', kind: 'length', family: 'length', suffix: ' m', ariaLabel: 'Metro (longitud)', metricOnly: true }),
  sqft: Object.freeze({ key: 'sqft', label: 'Pie²', kind: 'area', family: 'area', suffix: ' sq ft', ariaLabel: 'Pie cuadrado (área)' }),
  sqin: Object.freeze({ key: 'sqin', label: 'Pulgada²', kind: 'area', family: 'area', suffix: ' sq in', ariaLabel: 'Pulgada cuadrada (área)' }),
  m2: Object.freeze({ key: 'm2', label: 'Metro²', kind: 'area', family: 'area', suffix: ' m²', ariaLabel: 'Metro cuadrado (área)', metricOnly: true }),
  cuft: Object.freeze({ key: 'cuft', label: 'Pie³', kind: 'volume', family: 'volume', suffix: ' cu ft', ariaLabel: 'Pie cúbico (volumen)' }),
  cuin: Object.freeze({ key: 'cuin', label: 'Pulgada³', kind: 'volume', family: 'volume', suffix: ' cu in', ariaLabel: 'Pulgada cúbica (volumen)' }),
  m3: Object.freeze({ key: 'm3', label: 'Metro³', kind: 'volume', family: 'volume', suffix: ' m³', ariaLabel: 'Metro cúbico (volumen)', metricOnly: true }),
  count: Object.freeze({ key: 'count', label: 'Unidad', kind: 'count', family: 'count', suffix: ' ea', ariaLabel: 'Unidad (conteo)' }),
});
const UNIT_ORDER = Object.freeze(['ft', 'in', 'm', 'sqft', 'sqin', 'm2', 'cuft', 'cuin', 'm3', 'count']);

// Secondary unit buttons shown while the calculator's "2nd" key is active
// (always available in any project system; labels in Spanish, no abbreviations).
const SECONDARY_UNIT_DEFS = Object.freeze({
  sqyd: Object.freeze({ key: 'sqyd', label: 'Yarda²', kind: 'area', family: 'area', suffix: ' yarda²', ariaLabel: 'Yarda cuadrada (área)' }),
  cuyd: Object.freeze({ key: 'cuyd', label: 'Yarda³', kind: 'volume', family: 'volume', suffix: ' yarda³', ariaLabel: 'Yarda cúbica (volumen)' }),
  gallon: Object.freeze({ key: 'gallon', label: 'Galón', kind: 'volume', family: 'volume', suffix: ' galón', ariaLabel: 'Galón (volumen)' }),
  liter: Object.freeze({ key: 'liter', label: 'Litro', kind: 'volume', family: 'volume', suffix: ' litro', ariaLabel: 'Litro (volumen)' }),
  boardft: Object.freeze({ key: 'boardft', label: 'Pie tablar', kind: 'volume', family: 'volume', suffix: ' pie tablar', ariaLabel: 'Pie tablar (volumen)' }),
  lb: Object.freeze({ key: 'lb', label: 'Libra', kind: 'weight', family: 'weight', suffix: ' libra', ariaLabel: 'Libra (peso)' }),
  ton: Object.freeze({ key: 'ton', label: 'Tonelada', kind: 'weight', family: 'weight', suffix: ' tonelada', ariaLabel: 'Tonelada corta (peso)' }),
  kg: Object.freeze({ key: 'kg', label: 'Kilogramo', kind: 'weight', family: 'weight', suffix: ' kilogramo', ariaLabel: 'Kilogramo (peso)' }),
});
const SECONDARY_UNIT_ORDER = Object.freeze(['sqyd', 'cuyd', 'gallon', 'liter', 'boardft', 'lb', 'ton', 'kg']);
const UNIT_SUFFIXES = Object.freeze(Object.fromEntries(
  [...Object.values(UNIT_DEFS), ...Object.values(SECONDARY_UNIT_DEFS)].map((unit) => [unit.key, unit.suffix]),
));

const AREA_UNIT_TABLE = Object.freeze([
  Object.freeze({ re: /(?:sq\s*\.?\s*in|sqin|in²|in2|in\s*\^\s*2|pulgadas?\s+cuadradas?|pulgada\s+cuadrada)/i, factor: 1 / 144 }),
  Object.freeze({ re: /(?:sq\s*\.?\s*ft|sqft|ft²|ft2|ft\s*\^\s*2|pies?\s+cuadrados?|pie\s+cuadrado)/i, factor: 1 }),
  Object.freeze({ re: /(?:yardas?\s+cuadradas?|yarda\s+cuadrada|yarda²|yd²|yd2|sq\s*\.?\s*yd)/i, factor: 9 }),
  Object.freeze({ re: /(?:m²|m2|m\s*\^\s*2|metros?\s+cuadrados?|metro\s+cuadrado)/i, factor: M2_TO_SQFT }),
]);
const VOLUME_UNIT_TABLE = Object.freeze([
  Object.freeze({ re: /(?:cu\s*\.?\s*in|cuin|in³|in3|in\s*\^\s*3|pulgadas?\s+c[uú]bicas?|pulgada\s+c[uú]bica)/i, factor: 1 / 1728 }),
  Object.freeze({ re: /(?:cu\s*\.?\s*ft|cuft|ft³|ft3|ft\s*\^\s*3|pies?\s+c[uú]bicos?|pie\s+c[uú]bico)/i, factor: 1 }),
  Object.freeze({ re: /(?:yardas?\s+c[uú]bicas?|yarda\s+c[uú]bica|yarda³|yd³|yd3)/i, factor: 27 }),
  Object.freeze({ re: /(?:galones?|gal[oó]n|gal\b|gallons?)/i, factor: 0.133680556 }),
  Object.freeze({ re: /(?:litros?|liters?|lt\b|l\b)/i, factor: 0.0353146667 }),
  Object.freeze({ re: /(?:pies?\s+tablar(?:es)?|pie\s+tablar|board\s*feet|board\s*foot|bf\b)/i, factor: 1 / 12 }),
  Object.freeze({ re: /(?:m³|m3|m\s*\^\s*3|metros?\s+c[uú]bicos?|metro\s+c[uú]bico)/i, factor: 1 / CUFT_TO_M3 }),
]);
const WEIGHT_UNIT_TABLE = Object.freeze([
  Object.freeze({ re: /(?:libras?|lbs?|pounds?)/i, factor: 1 }),
  Object.freeze({ re: /(?:toneladas?(?:\s+cortas?)?|short\s+tons?|tons?)/i, factor: 2000 }),
  Object.freeze({ re: /(?:kilogramos?|kilos?|kgs?|kilograms?)/i, factor: KG_TO_LB }),
]);
const AREA_MARKER_RE = new RegExp(AREA_UNIT_TABLE.map((unit) => unit.re.source).join('|'), 'i');
const VOLUME_MARKER_RE = new RegExp(VOLUME_UNIT_TABLE.map((unit) => unit.re.source).join('|'), 'i');
const WEIGHT_MARKER_RE = new RegExp(WEIGHT_UNIT_TABLE.map((unit) => unit.re.source).join('|'), 'i');
const COUNT_SUFFIX_RE = /(?:^|\s)(?:ea|un|uds?|unidad|unidades)\.?\s*$/i;

const OP_SYMBOLS = Object.freeze({ '+': '+', '-': '−', '*': '×', '/': '÷' });

function calcError(message, incomplete = false) {
  const err = new Error(message);
  err.userError = message;
  err.incomplete = incomplete;
  return err;
}

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function trimNumber(value) {
  if (!finite(value)) return null;
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  if (Object.is(rounded, -0) || rounded === 0) return '0';
  if (Number.isInteger(rounded)) return formatNumber(rounded, 0);
  return formatNumber(rounded, 2).replace(/0+$/, '').replace(/\.$/, '');
}

function formatScalar(value) {
  if (!finite(value)) return '—';
  const rounded = Math.round((value + Number.EPSILON) * 10000) / 10000;
  if (Object.is(rounded, -0) || rounded === 0) return '0';
  return String(rounded);
}

// Display of a canonical calculator value in the project unit system.
export function formatCalculatorValue(kind, value, unitSystem = DEFAULT_UNIT_SYSTEM) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  if (kind === 'length') return formatLength(number, unitSystem);
  if (kind === 'area') return formatArea(number, unitSystem);
  if (kind === 'volume') return formatVolume(number, unitSystem);
  if (kind === 'weight') return formatWeight(number, unitSystem);
  if (kind === 'count') return `${trimNumber(number)} EA`;
  if (kind === 'scalar') return formatScalar(number);
  return '—';
}

// Direct unit/magnitude buttons for the UI: Pie, Pulgada, Pie², Pulgada²,
// Pie³, Pulgada³ and Unidad always; plus Metro, Metro² and Metro³ when the
// project unit system is metric. With secondary=true returns the "2nd" set
// (Yarda², Yarda³, Galón, Litro, Pie tablar, Libra, Tonelada, Kilogramo),
// always available in any project system. Order groups by family so each
// family keeps its color.
export function getCalculatorUnits(unitSystem = DEFAULT_UNIT_SYSTEM, secondary = false) {
  const system = getUnitSystem(unitSystem);
  const metric = system.id === 'm';
  if (secondary === true) {
    return SECONDARY_UNIT_ORDER.map((key) => SECONDARY_UNIT_DEFS[key]).map((unit) => ({
      key: unit.key,
      label: unit.label,
      kind: unit.kind,
      family: unit.family,
      ariaLabel: unit.ariaLabel,
    }));
  }
  return UNIT_ORDER
    .map((key) => UNIT_DEFS[key])
    .filter((unit) => unit.metricOnly !== true || metric)
    .map((unit) => ({
      key: unit.key,
      label: unit.label,
      kind: unit.kind,
      family: unit.family,
      ariaLabel: unit.ariaLabel,
    }));
}

export function getCalculatorSecondaryUnits() {
  return getCalculatorUnits(DEFAULT_UNIT_SYSTEM, true);
}

// Keypad description for the active project unit system (no capture unit):
// `units` is the primary direct unit/magnitude buttons and `secondaryUnits`
// is the "2nd" set.
export function getCalculatorKeypad(unitSystem = DEFAULT_UNIT_SYSTEM) {
  const system = getUnitSystem(unitSystem);
  return {
    unitSystem: system.id,
    units: getCalculatorUnits(system.id),
    secondaryUnits: getCalculatorUnits(system.id, true),
  };
}

// --- Tokens ------------------------------------------------------------------

function literalToken(text) {
  return { type: 'literal', text: String(text) };
}

function valueToken(kind, value, unitSystem) {
  return {
    type: 'value',
    kind,
    value,
    display: formatCalculatorValue(kind, value, unitSystem),
  };
}

export function createFieldCalculatorState({
  unitSystem = DEFAULT_UNIT_SYSTEM,
  initial = null,
  allowNonPositive = false,
} = {}) {
  const system = getUnitSystem(unitSystem);
  const tokens = [];
  if (initial && typeof initial === 'object') {
    const kind = typeof initial.kind === 'string' ? initial.kind : '';
    const rawValue = initial.total !== undefined ? initial.total : initial.value;
    const value = Number(rawValue);
    const validValue = allowNonPositive ? Number.isFinite(value) : (Number.isFinite(value) && value > 0);
    if (CALCULATOR_MAGNITUDES.includes(kind) && validValue) {
      tokens.push(valueToken(kind, value, system.id));
    }
  }
  return {
    unitSystem: system.id,
    tokens,
  };
}

function withTokens(state, tokens) {
  return {
    unitSystem: state.unitSystem,
    tokens,
  };
}

function lastToken(state) {
  return state.tokens.length ? state.tokens[state.tokens.length - 1] : null;
}

function replaceLast(state, token) {
  const tokens = state.tokens.slice();
  tokens[tokens.length - 1] = token;
  return withTokens(state, tokens);
}

function appendToLastLiteral(state, suffix) {
  const last = lastToken(state);
  return replaceLast(state, literalToken(`${last.text}${suffix}`));
}

function hasMagnitudeUnit(text) {
  const value = String(text || '');
  return AREA_MARKER_RE.test(value)
    || VOLUME_MARKER_RE.test(value)
    || WEIGHT_MARKER_RE.test(value)
    || COUNT_SUFFIX_RE.test(value);
}

function isPlainQuantity(text) {
  const value = String(text || '').trim();
  if (!value) return false;
  return /^(?:\d+(?:[.,]\d+)?|[.,]\d+|\d+\s+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+)$/.test(value);
}

function literalClosedForDigits(text) {
  const value = String(text || '').trim();
  if (!value) return false;
  if (hasMagnitudeUnit(value)) return true;
  if (value.endsWith('"')) return true;
  if (value.endsWith('²') || value.endsWith('³')) return true;
  if (/(?:^|[\d\s.])(?:ft|in|m)$/i.test(value)) return true;
  return false;
}

function currentNumberSegment(text) {
  const value = String(text || '');
  const cut = Math.max(value.lastIndexOf("'"), value.lastIndexOf('"'), value.lastIndexOf(' '));
  return cut >= 0 ? value.slice(cut + 1) : value;
}

function parseFractionPart(numerator, denominator) {
  if (!Number.isInteger(denominator) || denominator <= 0) {
    return { ok: false, error: 'La fracción no es válida (el denominador debe ser mayor que cero).' };
  }
  if (denominator > 16) {
    return { ok: false, error: 'Usa fracciones con denominador máximo 16 (1/2, 1/4, 1/8, 1/16).' };
  }
  return { ok: true, value: numerator / denominator };
}

// Plain quantity (integer, decimal, fraction or mixed number) -> number.
function parseScalarQuantity(raw) {
  const text = String(raw || '').trim().replace(/,/g, '.');
  if (!text) return { ok: false, error: 'Falta un valor numérico.' };
  let match = /^(\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(text);
  if (match) {
    const fraction = parseFractionPart(Number(match[2]), Number(match[3]));
    if (!fraction.ok) return fraction;
    return { ok: true, value: Number(match[1]) + fraction.value };
  }
  match = /^(\d+)\s*\/\s*(\d+)$/.exec(text);
  if (match) return parseFractionPart(Number(match[1]), Number(match[2]));
  if (/^(?:\d+\.?\d*|\.\d+)$/.test(text)) {
    const value = Number(text);
    return Number.isFinite(value) ? { ok: true, value } : { ok: false, error: 'Valor no válido.' };
  }
  return { ok: false, error: 'Valor no válido.' };
}

function parseWithUnitTable(text, table, kind) {
  const source = String(text || '');
  for (const unit of table) {
    if (!unit.re.test(source)) continue;
    const stripped = source.replace(unit.re, ' ').replace(/\s+/g, ' ').trim();
    const quantity = parseScalarQuantity(stripped);
    if (!quantity.ok) return { ok: false, error: quantity.error };
    const value = quantity.value * unit.factor;
    if (!finite(value)) {
      const label = kind === 'area' ? 'Área no válida.' : (kind === 'weight' ? 'Peso no válido.' : 'Volumen no válido.');
      return { ok: false, error: label };
    }
    return { ok: true, kind, value };
  }
  return null;
}

function parseAreaLiteral(text) {
  return parseWithUnitTable(text, AREA_UNIT_TABLE, 'area') || { ok: false, error: 'Área no válida.' };
}

function parseVolumeLiteral(text) {
  return parseWithUnitTable(text, VOLUME_UNIT_TABLE, 'volume') || { ok: false, error: 'Volumen no válido.' };
}

function parseWeightLiteral(text) {
  return parseWithUnitTable(text, WEIGHT_UNIT_TABLE, 'weight') || { ok: false, error: 'Peso no válido.' };
}

function parseCountLiteral(text) {
  const stripped = String(text || '').replace(COUNT_SUFFIX_RE, ' ').replace(/\s+/g, ' ').trim();
  const quantity = parseScalarQuantity(stripped);
  if (!quantity.ok) return { ok: false, error: quantity.error };
  return { ok: true, kind: 'count', value: quantity.value };
}

function resolveLiteral(text, unitSystem, wholeExpression) {
  const value = String(text || '').trim();
  if (!value) return { ok: false, error: 'Escribe una medida o expresión.' };
  if (AREA_MARKER_RE.test(value)) {
    const area = parseAreaLiteral(value);
    if (area) return area;
  }
  if (VOLUME_MARKER_RE.test(value)) {
    const volume = parseVolumeLiteral(value);
    if (volume) return volume;
  }
  if (WEIGHT_MARKER_RE.test(value)) {
    const weight = parseWeightLiteral(value);
    if (weight) return weight;
  }
  if (COUNT_SUFFIX_RE.test(value)) return parseCountLiteral(value);
  if (!wholeExpression && isPlainQuantity(value)) {
    const scalar = parseScalarQuantity(value);
    if (!scalar.ok) return scalar;
    return { ok: true, kind: 'scalar', value: scalar.value };
  }
  const parsed = parseLength(value, unitSystem);
  if (!parsed.ok || !finite(parsed.ft)) {
    return { ok: false, error: parsed.error || 'Medida no válida.' };
  }
  return { ok: true, kind: 'length', value: parsed.ft };
}

// --- Key helpers (pure, immutable) -------------------------------------------

export function clear(state) {
  if (!state || !Array.isArray(state.tokens) || !state.tokens.length) return state;
  return withTokens(state, []);
}

export function backspace(state) {
  if (!state || !Array.isArray(state.tokens) || !state.tokens.length) return state;
  const last = lastToken(state);
  if (last.type === 'literal') {
    const text = last.text.slice(0, -1);
    if (!text) return withTokens(state, state.tokens.slice(0, -1));
    return replaceLast(state, literalToken(text));
  }
  return withTokens(state, state.tokens.slice(0, -1));
}

export function appendDigit(state, digit) {
  const char = String(digit);
  if (!/^[0-9]$/.test(char)) return state;
  const last = lastToken(state);
  if (!last) return withTokens(state, [literalToken(char)]);
  if (last.type === 'value') return withTokens(state, [literalToken(char)]);
  if (last.type === 'literal') {
    if (literalClosedForDigits(last.text)) return state;
    return appendToLastLiteral(state, char);
  }
  if (last.type === 'rparen') return state;
  const tokens = state.tokens.slice();
  tokens.push(literalToken(char));
  return withTokens(state, tokens);
}

export function appendDecimal(state, separator = '.') {
  const sep = separator === ',' ? ',' : '.';
  const last = lastToken(state);
  if (!last) return withTokens(state, [literalToken(sep)]);
  if (last.type === 'value') return withTokens(state, [literalToken(sep)]);
  if (last.type !== 'literal') {
    const tokens = state.tokens.slice();
    tokens.push(literalToken(sep));
    return withTokens(state, tokens);
  }
  if (literalClosedForDigits(last.text)) return state;
  if (!/\d$/.test(last.text)) return state;
  const segment = currentNumberSegment(last.text);
  if (segment.includes('.') || segment.includes(',')) return state;
  return appendToLastLiteral(state, sep);
}

export function appendFraction(state) {
  const last = lastToken(state);
  if (!last || last.type !== 'literal') return state;
  if (literalClosedForDigits(last.text)) return state;
  if (!/\d$/.test(last.text)) return state;
  const segment = currentNumberSegment(last.text);
  if (segment.includes('/')) {
    // Second slash turns "a/b" into the mixed number "a b/" so the keypad can
    // type "6 1/2" (6 / 1 / 2) without a space key, while a single slash
    // still produces the simple fraction "1/2".
    const mixed = /^(\d+)\/(\d+)$/.exec(segment);
    if (!mixed) return state;
    const head = last.text.slice(0, last.text.length - segment.length);
    return replaceLast(state, literalToken(`${head}${mixed[1]} ${mixed[2]}/`));
  }
  return appendToLastLiteral(state, '/');
}

export function appendLengthUnit(state, unit) {
  const char = String(unit);
  if (char !== "'" && char !== '"' && char !== 'm') return state;
  if (char === 'm' && getUnitSystem(state.unitSystem).id !== 'm') return state;
  const last = lastToken(state);
  if (!last || last.type !== 'literal') return state;
  if (hasMagnitudeUnit(last.text)) return state;
  if (!/\d$/.test(last.text)) return state;
  if (char === 'm') return appendToLastLiteral(state, ' m');
  return appendToLastLiteral(state, char);
}

function appendMagnitudeUnit(state, suffix) {
  const last = lastToken(state);
  if (!last || last.type !== 'literal') return state;
  if (!isPlainQuantity(last.text.trim())) return state;
  return appendToLastLiteral(state, suffix);
}

// Number + direct unit button: appends the explicit unit suffix so the
// literal converts to canonical units (e.g. 2.5 + Pie² -> "2.5 sq ft",
// 30 + Pulgada -> "30 in", 10 + Pulgada² -> "10 sq in", 3 + Metro -> "3 m").
export function appendUnitKey(state, key) {
  const suffix = UNIT_SUFFIXES[key];
  if (!suffix) return state;
  return appendMagnitudeUnit(state, suffix);
}

function defaultUnitKeyForKind(kind, unitSystem) {
  const metric = getUnitSystem(unitSystem).id === 'm';
  if (kind === 'length') return metric ? 'm' : 'ft';
  if (kind === 'area') return metric ? 'm2' : 'sqft';
  if (kind === 'volume') return metric ? 'm3' : 'cuft';
  return 'count';
}

// Backwards-compatible helpers (no active capture unit state): use the
// project system's base family unit.
export function appendInputLength(state) {
  return appendUnitKey(state, defaultUnitKeyForKind('length', state.unitSystem));
}

export function appendAreaUnit(state) {
  return appendUnitKey(state, defaultUnitKeyForKind('area', state.unitSystem));
}

export function appendVolumeUnit(state) {
  return appendUnitKey(state, defaultUnitKeyForKind('volume', state.unitSystem));
}

// Unidad (EA): declares the typed number as a count magnitude.
export function appendCountUnit(state) {
  return appendUnitKey(state, 'count');
}

export function appendOperator(state, operator) {
  const raw = String(operator);
  let op = null;
  if (raw === '+' || raw === 'add') op = '+';
  else if (raw === '-' || raw === '−' || raw === 'sub') op = '-';
  else if (raw === '*' || raw === '×' || raw === 'mul') op = '*';
  else if (raw === '/' || raw === '÷' || raw === 'div') op = '/';
  if (!op) return state;
  const last = lastToken(state);
  if (!last) return state;
  if (last.type === 'op') return replaceLast(state, { type: 'op', value: op });
  if (last.type === 'lparen') return state;
  const tokens = state.tokens.slice();
  tokens.push({ type: 'op', value: op });
  return withTokens(state, tokens);
}

export function appendParen(state, paren) {
  if (paren === '(') {
    const last = lastToken(state);
    if (last && last.type !== 'op' && last.type !== 'lparen') return state;
    const tokens = state.tokens.slice();
    tokens.push({ type: 'lparen' });
    return withTokens(state, tokens);
  }
  if (paren === ')') {
    const last = lastToken(state);
    if (!last || (last.type !== 'literal' && last.type !== 'value' && last.type !== 'rparen')) return state;
    let open = 0;
    let close = 0;
    for (const token of state.tokens) {
      if (token.type === 'lparen') open += 1;
      else if (token.type === 'rparen') close += 1;
    }
    if (open <= close) return state;
    const tokens = state.tokens.slice();
    tokens.push({ type: 'rparen' });
    return withTokens(state, tokens);
  }
  return state;
}

// Semantic key dispatch used by the on-screen keypad.
export function pressKey(state, key) {
  if (typeof key !== 'string' || !key) return state;
  if (/^[0-9]$/.test(key)) return appendDigit(state, key);
  switch (key) {
    case '.': case ',': case 'decimal': return appendDecimal(state, key === ',' ? ',' : '.');
    case '/': case 'fraction': return appendFraction(state);
    case 'ft': case 'in': case 'm':
    case 'sqft': case 'sqin': case 'm2':
    case 'cuft': case 'cuin': case 'm3':
    case 'sqyd': case 'cuyd': case 'gallon': case 'liter': case 'boardft':
    case 'lb': case 'ton': case 'kg':
    case 'count': case 'ea': case 'un': case 'unidad': return appendUnitKey(state, key);
    // Legacy semantic aliases (no capture unit): project base family unit.
    case 'length': return appendInputLength(state);
    case 'area': case 'sq': return appendAreaUnit(state);
    case 'volume': case 'cu': return appendVolumeUnit(state);
    case "'": case '"': return appendLengthUnit(state, key);
    case '+': case 'add': case '-': case '−': case 'sub': case '*': case '×': case 'mul':
    case '÷': case 'div': return appendOperator(state, key);
    case '(': case ')': return appendParen(state, key);
    case 'backspace': return backspace(state);
    case 'clear': case 'C': return clear(state);
    case 'equals': case '=': return equals(state);
    default: return state;
  }
}

// --- Evaluation ---------------------------------------------------------------

export function expressionText(state) {
  const tokens = state && Array.isArray(state.tokens) ? state.tokens : [];
  let out = '';
  for (const token of tokens) {
    if (token.type === 'op') {
      out += `${out ? ' ' : ''}${OP_SYMBOLS[token.value] || token.value} `;
    } else if (token.type === 'lparen') {
      const needsSpace = out && !out.endsWith(' ');
      out += `${needsSpace ? ' ' : ''}(`;
    } else if (token.type === 'rparen') {
      out += ')';
    } else if (token.type === 'value') {
      out += token.display;
    } else {
      out += token.text;
    }
  }
  return out.trim();
}

function applyAddSub(op, left, right) {
  if (left.kind !== right.kind) {
    throw calcError(op === '+'
      ? 'No se pueden sumar magnitudes distintas.'
      : 'No se pueden restar magnitudes distintas.');
  }
  return {
    kind: left.kind,
    value: op === '+' ? left.value + right.value : left.value - right.value,
  };
}

function applyMul(left, right) {
  if (left.kind === 'scalar' && right.kind === 'scalar') {
    return { kind: 'scalar', value: left.value * right.value };
  }
  if (left.kind === 'scalar') return { kind: right.kind, value: left.value * right.value };
  if (right.kind === 'scalar') return { kind: left.kind, value: left.value * right.value };
  if (left.kind === 'length' && right.kind === 'length') {
    return { kind: 'area', value: left.value * right.value };
  }
  if ((left.kind === 'area' && right.kind === 'length') || (left.kind === 'length' && right.kind === 'area')) {
    return { kind: 'volume', value: left.value * right.value };
  }
  throw calcError('No se pueden multiplicar estas magnitudes.');
}

function applyDiv(left, right) {
  if (right.value === 0) throw calcError('No se puede dividir entre cero.');
  if (right.kind === 'scalar') return { kind: left.kind, value: left.value / right.value };
  if (left.kind === 'scalar') throw calcError('No se pueden dividir estas magnitudes.');
  if (left.kind === 'length' && right.kind === 'length') {
    return { kind: 'scalar', value: left.value / right.value };
  }
  if (left.kind === 'area' && right.kind === 'length') {
    return { kind: 'length', value: left.value / right.value };
  }
  if (left.kind === 'volume' && right.kind === 'length') {
    return { kind: 'area', value: left.value / right.value };
  }
  if (left.kind === 'volume' && right.kind === 'area') {
    return { kind: 'length', value: left.value / right.value };
  }
  if (left.kind === 'area' && right.kind === 'area') {
    return { kind: 'scalar', value: left.value / right.value };
  }
  throw calcError('No se pueden dividir estas magnitudes.');
}

export function evaluateExpression(state) {
  const system = getUnitSystem(state && state.unitSystem);
  const tokens = state && Array.isArray(state.tokens) ? state.tokens : [];
  const expression = expressionText(state);
  const failure = (error, incomplete = false) => ({
    ok: false,
    error: error || null,
    expression,
    value: null,
    kind: null,
    display: '',
    incomplete: Boolean(incomplete),
  });
  if (!tokens.length) return failure(null, true);

  const finish = (operand) => {
    if (!operand || !finite(operand.value)) return failure('El resultado no es válido.');
    const value = Object.is(operand.value, -0) ? 0 : operand.value;
    return {
      ok: true,
      error: null,
      expression,
      value,
      kind: operand.kind,
      display: formatCalculatorValue(operand.kind, value, system.id),
      incomplete: false,
    };
  };

  // A single literal (no operators) is always a measure parsed like the
  // project text fields: bare numbers take the system's base unit.
  if (tokens.length === 1 && tokens[0].type === 'literal') {
    const resolved = resolveLiteral(tokens[0].text, system.id, true);
    if (!resolved.ok) return failure(resolved.error);
    return finish({ kind: resolved.kind, value: resolved.value });
  }

  try {
    let pos = 0;
    const peek = () => tokens[pos];
    const take = () => tokens[pos++];

    const parseFactor = () => {
      const token = peek();
      if (!token) throw calcError('Completa la expresión.', true);
      if (token.type === 'literal') {
        pos += 1;
        const resolved = resolveLiteral(token.text, system.id, false);
        if (!resolved.ok) throw calcError(resolved.error);
        return { kind: resolved.kind, value: resolved.value };
      }
      if (token.type === 'value') {
        pos += 1;
        return { kind: token.kind, value: token.value };
      }
      if (token.type === 'lparen') {
        pos += 1;
        if (!peek()) throw calcError('Completa la expresión.', true);
        const inner = parseExpression();
        const next = take();
        if (!next) throw calcError('Falta cerrar el paréntesis.', true);
        if (next.type !== 'rparen') throw calcError('Falta cerrar el paréntesis.');
        return inner;
      }
      throw calcError('Expresión no válida.');
    };

    const parseTerm = () => {
      let left = parseFactor();
      while (peek() && peek().type === 'op' && (peek().value === '*' || peek().value === '/')) {
        const op = take().value;
        const right = parseFactor();
        left = op === '*' ? applyMul(left, right) : applyDiv(left, right);
      }
      return left;
    };

    const parseExpression = () => {
      let left = parseTerm();
      while (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
        const op = take().value;
        const right = parseTerm();
        left = applyAddSub(op, left, right);
      }
      return left;
    };

    const result = parseExpression();
    if (pos < tokens.length) {
      const rest = tokens[pos];
      if (rest.type === 'rparen') throw calcError('Expresión no válida.');
      throw calcError('Falta un operador.');
    }
    return finish(result);
  } catch (err) {
    if (err && err.userError) return failure(err.userError, err.incomplete === true);
    return failure('Expresión no válida.');
  }
}

// Collapses a valid expression to its formatted result (calculator "=").
export function equals(state) {
  const result = evaluateExpression(state);
  if (!result.ok) return state;
  return withTokens(state, [valueToken(result.kind, result.value, state.unitSystem)]);
}

// Result required to accept a manual calculation total: a length, area,
// volume or count strictly greater than zero. Scalar results and <= 0 use the
// total error message.
export function evaluateTotal(state) {
  const result = evaluateExpression(state);
  if (!result.ok) {
    return {
      ...result,
      ok: false,
      error: result.error || TOTAL_MAGNITUDE_ERROR,
    };
  }
  const validKind = CALCULATOR_MAGNITUDES.includes(result.kind);
  if (!validKind || !(result.value > 0)) {
    return {
      ...result,
      ok: false,
      error: TOTAL_MAGNITUDE_ERROR,
    };
  }
  return result;
}
