// Unit systems: conversion, parsing and formatting.
//
// Canonical storage and internal math are ALWAYS feet (length) and square feet
// (area); conversion happens only when displaying or reading user input.
//
// Systems:
//   ft_in_frac (default) -> feet + inches + inch fraction   e.g. 12' 3 1/2"
//   in                   -> inches only, fraction or decimal e.g. 147 1/2"
//   ft_frac              -> feet with decimals               e.g. 12.29'
//   m                    -> meters with decimals             e.g. 3.75 m
//
// Input parsing accepts explicit feet/inches/fractions/decimals regardless of
// the active system (12' 3 1/2", 5 ft 2 in, 3/4, 8.5, 3.75 m). A bare number
// without unit marks is read in the active system's base unit: inches for
// ft_in_frac and in, feet for ft_frac, meters for m.

import { formatNumber } from './format.js';

export const DEFAULT_UNIT_SYSTEM = 'ft_in_frac';
export const DEFAULT_FRACTION_DENOMINATOR = 16;
export const FT_TO_IN = 12;
export const FT_TO_M = 0.3048;
export const SQFT_TO_M2 = FT_TO_M * FT_TO_M;
export const M2_TO_SQFT = 1 / SQFT_TO_M2;
export const CUFT_TO_M3 = FT_TO_M * FT_TO_M * FT_TO_M;
// Weight canonical unit: pounds (lb). 1 kg = 2.2046226218 lb (exact factor
// requested by the project specification).
export const KG_TO_LB = 2.2046226218;
export const LB_TO_KG = 1 / KG_TO_LB;

export const UNIT_SYSTEMS = Object.freeze({
  ft_in_frac: Object.freeze({
    id: 'ft_in_frac',
    label: 'Pies + pulgadas + fracción',
    example: `12' 3 1/2"`,
    areaUnit: 'sq ft',
  }),
  in: Object.freeze({
    id: 'in',
    label: 'Pulgadas',
    example: '147 1/2"',
    areaUnit: 'sq ft',
  }),
  ft_frac: Object.freeze({
    id: 'ft_frac',
    label: 'Pies + fracción de pie',
    example: "12.29'",
    areaUnit: 'sq ft',
  }),
  m: Object.freeze({
    id: 'm',
    label: 'Metros',
    example: '3.75 m',
    areaUnit: 'm²',
  }),
});

export function isUnitSystem(id) {
  return Object.prototype.hasOwnProperty.call(UNIT_SYSTEMS, id);
}

export function getUnitSystem(id) {
  return isUnitSystem(id) ? UNIT_SYSTEMS[id] : UNIT_SYSTEMS[DEFAULT_UNIT_SYSTEM];
}

export function listUnitSystems() {
  return Object.values(UNIT_SYSTEMS);
}

export function unitSystemLabel(id) {
  return getUnitSystem(id).label;
}

export function unitSystemExample(id) {
  return getUnitSystem(id).example;
}

// --- Conversions (canonical feet / square feet) ---------------------------
export function feetToInches(feet) {
  return feet * FT_TO_IN;
}

export function inchesToFeet(inches) {
  return inches / FT_TO_IN;
}

export function feetToMeters(feet) {
  return feet * FT_TO_M;
}

export function metersToFeet(meters) {
  return meters / FT_TO_M;
}

export function sqftToM2(squareFeet) {
  return squareFeet * SQFT_TO_M2;
}

export function m2ToSqft(squareMeters) {
  return squareMeters * M2_TO_SQFT;
}

export function poundsToKg(pounds) {
  return pounds * LB_TO_KG;
}

export function kgToPounds(kilograms) {
  return kilograms * KG_TO_LB;
}

// Plain editable/parseable weight in the project unit (imperial lb, metric kg).
export function formatWeightInputValue(pounds, systemId = DEFAULT_UNIT_SYSTEM, decimals = 2) {
  const value = Number(pounds);
  if (!Number.isFinite(value)) return '';
  const system = getUnitSystem(systemId);
  const number = system.id === 'm' ? poundsToKg(value) : value;
  const factor = 10 ** decimals;
  const rounded = Math.round((number + Number.EPSILON) * factor) / factor;
  return String(rounded);
}

export function parseWeightInput(text, systemId = DEFAULT_UNIT_SYSTEM) {
  if (text === null || text === undefined) return { ok: false };
  const value = String(text).trim().replace(/,/g, '.');
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(value)) return { ok: false };
  const number = Number(value);
  if (!Number.isFinite(number)) return { ok: false };
  const system = getUnitSystem(systemId);
  return { ok: true, lb: system.id === 'm' ? kgToPounds(number) : number };
}

// --- Formatting --------------------------------------------------------------
const ALLOWED_DENOMINATORS = [2, 4, 8, 16];

function normalizeDenominator(value) {
  const number = Number(value);
  return ALLOWED_DENOMINATORS.includes(number) ? number : DEFAULT_FRACTION_DENOMINATOR;
}

function gcd(a, b) {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) {
    const rest = x % y;
    x = y;
    y = rest;
  }
  return x || 1;
}

// Formats a length given in feet according to the requested unit system.
export function formatLength(feet, systemId = DEFAULT_UNIT_SYSTEM, options = {}) {
  const value = Number(feet);
  if (!Number.isFinite(value)) return '—';
  const system = getUnitSystem(systemId);
  const decimals = Number.isInteger(options.decimals) && options.decimals >= 0 ? options.decimals : 2;
  const denominator = normalizeDenominator(options.denominator);
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);

  if (system.id === 'm') {
    return `${sign}${(abs * FT_TO_M).toFixed(decimals)} m`;
  }
  if (system.id === 'ft_frac') {
    return `${sign}${abs.toFixed(decimals)}'`;
  }

  // Imperial fractional output: round once at 1/denominator inch resolution.
  const totalSteps = Math.round(abs * FT_TO_IN * denominator);
  if (totalSteps === 0) return '0"';

  const wholeInchesTotal = Math.floor(totalSteps / denominator);
  const fractionSteps = totalSteps - wholeInchesTotal * denominator;
  let fractionText = '';
  if (fractionSteps > 0) {
    const divisor = gcd(fractionSteps, denominator);
    fractionText = `${fractionSteps / divisor}/${denominator / divisor}`;
  }

  if (system.id === 'in') {
    let inchText;
    if (wholeInchesTotal === 0) inchText = fractionText;
    else inchText = fractionText ? `${wholeInchesTotal} ${fractionText}` : String(wholeInchesTotal);
    return `${sign}${inchText}"`;
  }

  // ft_in_frac
  const wholeFeet = Math.floor(wholeInchesTotal / FT_TO_IN);
  const inchesRest = wholeInchesTotal - wholeFeet * FT_TO_IN;
  let inchText = '';
  if (inchesRest > 0 || fractionText) {
    if (inchesRest === 0) inchText = fractionText;
    else inchText = fractionText ? `${inchesRest} ${fractionText}` : String(inchesRest);
  }
  let text;
  if (wholeFeet > 0 && inchText) text = `${wholeFeet}' ${inchText}"`;
  else if (wholeFeet > 0) text = `${wholeFeet}'`;
  else text = `${inchText}"`;
  return `${sign}${text}`;
}

// Formats an area given in square feet (metric systems show square meters).
export function formatArea(squareFeet, systemId = DEFAULT_UNIT_SYSTEM, options = {}) {
  const value = Number(squareFeet);
  if (!Number.isFinite(value)) return '—';
  const system = getUnitSystem(systemId);
  const decimals = Number.isInteger(options.decimals) && options.decimals >= 0 ? options.decimals : 2;
  if (system.id === 'm') return `${formatNumber(sqftToM2(value), decimals)} m²`;
  return `${formatNumber(value, decimals)} sq ft`;
}

// Formats a volume given in cubic feet (metric systems show cubic meters).
export function formatVolume(cubicFeet, systemId = DEFAULT_UNIT_SYSTEM, options = {}) {
  const value = Number(cubicFeet);
  if (!Number.isFinite(value)) return '—';
  const system = getUnitSystem(systemId);
  const decimals = Number.isInteger(options.decimals) && options.decimals >= 0 ? options.decimals : 2;
  if (system.id === 'm') return `${formatNumber(value * CUFT_TO_M3, decimals)} m³`;
  return `${formatNumber(value, decimals)} cu ft`;
}

// Formats a weight given in pounds (canonical): imperial "lb", metric "kg".
export function formatWeight(pounds, systemId = DEFAULT_UNIT_SYSTEM, options = {}) {
  const value = Number(pounds);
  if (!Number.isFinite(value)) return '—';
  const system = getUnitSystem(systemId);
  const decimals = Number.isInteger(options.decimals) && options.decimals >= 0 ? options.decimals : 2;
  if (system.id === 'm') return `${formatNumber(poundsToKg(value), decimals)} kg`;
  return `${formatNumber(value, decimals)} lb`;
}

// --- Parsing -----------------------------------------------------------------
const UNICODE_FRACTIONS = {
  '½': ' 1/2',
  '¼': ' 1/4',
  '¾': ' 3/4',
  '⅛': ' 1/8',
  '⅜': ' 3/8',
  '⅝': ' 5/8',
  '⅞': ' 7/8',
};

const FEET_MARKER = /(?:'|′|’|feet|foot|ft|pies|pie)/i;
const INCH_MARKER_TEST = /(?:"|″|”|inches|inch|in|pulgadas|pulgada)/i;
const INCH_MARKER_GLOBAL = /(?:"|″|”|inches|inch|in|pulgadas|pulgada)/gi;
const METER_MARKER_GLOBAL = /(?:metros|metro|mts|mt|m)(?![a-z])/gi;
const LENGTH_HINT = `Escribe una longitud (ej. 12' 3 1/2" o 3.75 m).`;

function normalizeLengthInput(text) {
  if (text === null || text === undefined) return '';
  let value = String(text).trim().toLowerCase();
  if (!value) return '';
  value = value.replace(/[½¼¾⅛⅜⅝⅞]/g, (char) => UNICODE_FRACTIONS[char]);
  value = value.replace(/[′’]/g, "'").replace(/[″”]/g, '"');
  value = value.replace(/,/g, '.');
  value = value.replace(/\s+/g, ' ').trim();
  return value;
}

function stripInchMarkers(text) {
  return text.replace(INCH_MARKER_GLOBAL, ' ').replace(/\s+/g, ' ').trim();
}

function stripMeterMarkers(text) {
  return text.replace(METER_MARKER_GLOBAL, ' ').replace(/\s+/g, ' ').trim();
}

function parseFraction(numerator, denominator) {
  if (!Number.isInteger(denominator) || denominator <= 0) {
    return { ok: false, error: 'La fracción no es válida (el denominador debe ser mayor que cero).' };
  }
  if (denominator > DEFAULT_FRACTION_DENOMINATOR) {
    return { ok: false, error: 'Usa fracciones con denominador máximo 16 (1/2, 1/4, 1/8, 1/16).' };
  }
  return { ok: true, value: numerator / denominator };
}

// Parses "3", "8.5", ".5", "3/4" or a mixed number "1 1/2".
function parseQuantity(raw) {
  const text = String(raw).trim();
  if (!text) return { ok: false, error: 'Falta un valor numérico.' };

  let match = /^(\d+)\s+(\d+)\s*\/\s*(\d+)$/.exec(text);
  if (match) {
    const fraction = parseFraction(Number(match[2]), Number(match[3]));
    if (!fraction.ok) return fraction;
    return { ok: true, value: Number(match[1]) + fraction.value };
  }

  match = /^(\d+)\s*\/\s*(\d+)$/.exec(text);
  if (match) return parseFraction(Number(match[1]), Number(match[2]));

  if (/^(?:\d+\.?\d*|\.\d+)$/.test(text)) {
    const value = Number(text);
    if (!Number.isFinite(value)) return { ok: false, error: `Valor no válido: "${text}".` };
    return { ok: true, value };
  }

  return {
    ok: false,
    error: `Valor no válido: "${text}". Usa números, decimales o fracciones (ej. 3/4, 1 1/2, 8.5).`,
  };
}

// Parses a length string into feet (canonical).
// Returns { ok: true, ft } or { ok: false, error }.
export function parseLength(text, systemId = DEFAULT_UNIT_SYSTEM) {
  const system = getUnitSystem(systemId);
  const normalized = normalizeLengthInput(text);
  if (!normalized) return { ok: false, error: LENGTH_HINT };

  let sign = 1;
  let body = normalized;
  if (body.startsWith('-')) {
    sign = -1;
    body = body.slice(1).trim();
  } else if (body.startsWith('+')) {
    body = body.slice(1).trim();
  }
  if (!body) return { ok: false, error: LENGTH_HINT };

  const feetMatch = FEET_MARKER.exec(body);
  if (feetMatch) {
    const feetText = body.slice(0, feetMatch.index).trim();
    const restText = body.slice(feetMatch.index + feetMatch[0].length).trim();
    if (!feetText) return { ok: false, error: 'Falta el número de pies antes de la marca de pies.' };
    const feetQuantity = parseQuantity(feetText);
    if (!feetQuantity.ok) return feetQuantity;
    let inchesValue = 0;
    if (restText) {
      const inchesQuantity = parseQuantity(stripInchMarkers(restText));
      if (!inchesQuantity.ok) return inchesQuantity;
      inchesValue = inchesQuantity.value;
    }
    return { ok: true, ft: sign * (feetQuantity.value + inchesValue / FT_TO_IN) };
  }

  const hasInchMarker = INCH_MARKER_TEST.test(body);

  if (system.id === 'm' && !hasInchMarker) {
    const metersQuantity = parseQuantity(stripMeterMarkers(body));
    if (!metersQuantity.ok) return metersQuantity;
    return { ok: true, ft: sign * metersToFeet(metersQuantity.value) };
  }

  const quantity = parseQuantity(stripInchMarkers(body));
  if (!quantity.ok) return quantity;

  if (system.id === 'ft_frac' && !hasInchMarker) {
    return { ok: true, ft: sign * quantity.value };
  }
  return { ok: true, ft: sign * (quantity.value / FT_TO_IN) };
}

// --- Area parsing --------------------------------------------------------------
const AREA_HINT = 'Escribe un área (ej. 20; en metros, 1.86 m²).';
const AREA_SQFT_MARKER = /(?:sq\s*\.?\s*ft|sqft|ft²|ft2|pies?\s+cuadrados?|pie\s+cuadrado)/i;
const AREA_M2_MARKER = /(?:m²|m2|metros?\s+cuadrados?|metro\s+cuadrado)/i;

// Parses an area string into square feet (canonical). A bare number is read
// in the active system's area unit: square meters for 'm', square feet for the
// imperial systems. Explicit markers ("sq ft", "ft2", "m²", "m2") win.
// Returns { ok: true, sqft } or { ok: false, error }.
export function parseArea(text, systemId = DEFAULT_UNIT_SYSTEM) {
  if (text === null || text === undefined) return { ok: false, error: AREA_HINT };
  let value = String(text).trim().toLowerCase();
  if (!value) return { ok: false, error: AREA_HINT };
  value = value.replace(/,/g, '.').replace(/\s+/g, ' ').trim();

  const system = getUnitSystem(systemId);
  let mode = system.id === 'm' ? 'm2' : 'sqft';
  if (AREA_SQFT_MARKER.test(value)) {
    mode = 'sqft';
    value = value.replace(AREA_SQFT_MARKER, ' ').replace(/\s+/g, ' ').trim();
  } else if (AREA_M2_MARKER.test(value)) {
    mode = 'm2';
    value = value.replace(AREA_M2_MARKER, ' ').replace(/\s+/g, ' ').trim();
  }

  let sign = 1;
  if (value.startsWith('-')) {
    sign = -1;
    value = value.slice(1).trim();
  } else if (value.startsWith('+')) {
    value = value.slice(1).trim();
  }
  if (!value) return { ok: false, error: AREA_HINT };

  const quantity = parseQuantity(value);
  if (!quantity.ok) return { ok: false, error: AREA_HINT };
  const number = sign * quantity.value;
  if (!Number.isFinite(number)) return { ok: false, error: AREA_HINT };
  return { ok: true, sqft: mode === 'm2' ? m2ToSqft(number) : number };
}
