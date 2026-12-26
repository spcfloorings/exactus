// Pure model of the "Nuevo material" wizard (3 steps: similar material ->
// data & packaging -> review & save). No DOM, no storage and no global state.
//
// Canonical engine units: SF = square feet (sq ft) and LF = linear feet (ft).
// Coverage amounts of the wizard are always read and written as plain numbers
// in SF or LF (stored internally in sq ft / ft), independent of the project
// unit system. The real quantity formulas live in calc/materials.js: this
// module only derives recommendations, Spanish formulas/summaries and
// validates the draft before the UI builds the final global material.
//
// Draft shape (state kept by ui/material_wizard.js):
//   { baseId, appliedBaseId, query, step,
//     name, brand, description,
//     unitChoice (one of COMMON_UNITS or CUSTOM_UNIT), customUnit,
//     framing (true = "Madera de estructura", manual mode),
//     magnitudes: ['area'] | ['length'] | ['length','count'] | ...,
//     mode (AUTO modes or 'manual'), roles: [roleId...] ([] = General =
//       every compatible calculation of its magnitudes),
//     params: { coverageArea, coverageLength, sheetWidth, sheetHeight,
//               paintCoats, paintCoverage, paintRounding, factor },
//     merma, price, recommended: { baseId, baseName, mode, magnitudes } | null }

import { formatMoney, MAX_UNIT_PRICE, roundMoney } from '../calc/costs.js';
import { unitForms } from '../calc/materials.js';
import { isSurfaceRole, normalizeRoles, roleLabels } from '../core/roles.js';
import { manualYieldText, primaryMeasurableMagnitude } from './material_yield.js';
import {
  AUTO_MATERIAL_MODES,
  CALC_MAGNITUDE_IDS,
  MATERIAL_BRAND_MAX,
  MATERIAL_DESCRIPTION_MAX,
  MATERIAL_MAGNITUDES,
  MATERIAL_MAGNITUDE_IDS,
  MATERIAL_NAME_MAX,
  MATERIAL_MODES,
  MATERIAL_UNIT_MAX,
  ROUNDING_LABELS,
  calcKindOf,
  magnitudeChipLabels,
  modeLabel,
  normalizeMaterialConfig,
  normalizeMaterialPreset,
  parsePlainNumber,
  roundingLabel,
  validModesForMagnitudes,
  yieldLabel,
} from './material_presets.js';

export const WIZARD_STEP_COUNT = 3;

export const WIZARD_STEPS = Object.freeze([
  Object.freeze({ number: 1, title: 'Elige un material parecido' }),
  Object.freeze({ number: 2, title: 'Datos y empaque' }),
  Object.freeze({ number: 3, title: 'Revisar y guardar' }),
]);

// Common purchase units offered by the wizard (English, like the seed catalog).
export const COMMON_UNITS = Object.freeze([
  'Sheet', 'Box', 'Piece', 'Roll', 'Gallon', 'Pail', 'Bag', 'Tube',
  'Sq Yd', 'Bundle', 'Can', 'Each', 'Kit',
]);

// Select value of the "Personalizado" option (free-text purchase unit).
export const CUSTOM_UNIT = '__custom__';

// "Tipo de empaque" shown in the step-1 recommendations.
export const PACKAGING_BY_MODE = Object.freeze({
  coverage: 'Rendimiento por unidad de compra',
  sheet: 'Hoja',
  paint: 'Pintura',
  factor: 'Factor',
  manual: 'Receta manual (rendimiento)',
});

export const STANDARD_MATERIAL_NOTE = 'Material estándar de la app';
export const FALLBACK_UNIT = 'unidad';
export const FRAMING_LABEL = 'Madera de estructura';
export const FRAMING_MAGNITUDES = Object.freeze(['area', 'count']);
export const ALL_ROLES_TEXT = 'General (todas)';

const ROUNDING_OPTIONS = Object.freeze([
  Object.freeze({ value: 'half_gallon', label: ROUNDING_LABELS.half_gallon }),
  Object.freeze({ value: 'gallon', label: ROUNDING_LABELS.gallon }),
]);

// --- Small pure helpers ----------------------------------------------------------

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function textOf(value) {
  return value === null || value === undefined ? '' : String(value);
}

export function formatTrim(value, decimals = 4) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  const factor = 10 ** decimals;
  const rounded = Math.round((number + Number.EPSILON) * factor) / factor;
  return String(rounded);
}

function displayNumber(raw) {
  if (raw === null || raw === undefined || raw === '') return '—';
  const number = parsePlainNumber(raw);
  return Number.isFinite(number) ? formatTrim(number, 4) : '—';
}

function capitalize(text) {
  const value = String(text || '');
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

export function unitLabel(unit) {
  const text = typeof unit === 'string' ? unit.trim() : '';
  return text || FALLBACK_UNIT;
}

function pluralUnitCap(unit) {
  const forms = unitForms(unitLabel(unit));
  return capitalize(forms.many || unitLabel(unit));
}

export function magnitudeInfo(magnitude) {
  return MATERIAL_MAGNITUDES[magnitude] || MATERIAL_MAGNITUDES.area;
}

export function magnitudeCode(magnitude) {
  return magnitudeInfo(magnitude).code;
}

export function magnitudeDescription(magnitude) {
  const info = magnitudeInfo(magnitude);
  return `${info.code} — ${info.label} (${info.hint})`;
}

export function magnitudesDescription(magnitudes) {
  const labels = magnitudeChipLabels(magnitudes);
  return labels.length ? labels.join(' · ') : '—';
}

// Magnitudes offered in step 2: the 5 for framing, area/length/volume otherwise.
export function availableMagnitudes(framing) {
  return framing === true ? [...MATERIAL_MAGNITUDE_IDS] : [...CALC_MAGNITUDE_IDS];
}

// Kind of a material-capable calculation ('area' | 'length'). Angle
// calculations never accept materials, so they are never offered here.
export function calcMagnitude(calcId) {
  return calcKindOf(calcId) === 'length' ? 'length' : 'area';
}

// Kind used to read/write the coverage amount (SF or LF): area wins when
// selected, then length, volume, weight and count.
export function coverageMagnitudeFor(magnitudes) {
  const list = Array.isArray(magnitudes) ? magnitudes : [];
  if (list.includes('area')) return 'area';
  if (list.includes('length')) return 'length';
  if (list.includes('volume')) return 'volume';
  if (list.includes('weight')) return 'weight';
  if (list.includes('count')) return 'count';
  return 'area';
}

export function matchCommonUnit(unit) {
  const text = typeof unit === 'string' ? unit.trim().toLowerCase() : '';
  if (!text) return null;
  return COMMON_UNITS.find((item) => item.toLowerCase() === text) || null;
}

export function roundingOptions() {
  return ROUNDING_OPTIONS.map((option) => ({ ...option }));
}

// --- Mode parameter state (text values kept while the user switches modes) -------

export function defaultParamState() {
  return {
    coverageArea: '20',
    coverageLength: '8',
    sheetWidth: '4',
    sheetHeight: '8',
    paintCoats: '2',
    paintCoverage: '350',
    paintRounding: 'half_gallon',
    factor: '1',
    yieldAmount: '',
  };
}

// Prefills the parameter state from a normalized base material config. Only
// the keys of that config's mode are copied; the rest keep safe defaults.
export function paramStateFromConfig(config, magnitude) {
  const out = defaultParamState();
  const normalized = normalizeMaterialConfig(config && config.mode, config);
  if (normalized.mode === 'coverage') {
    out[magnitude === 'length' ? 'coverageLength' : 'coverageArea'] = formatTrim(normalized.coverageAmount, 6);
  } else if (normalized.mode === 'sheet') {
    out.sheetWidth = formatTrim(normalized.sheetWidth, 4);
    out.sheetHeight = formatTrim(normalized.sheetHeight, 4);
  } else if (normalized.mode === 'paint') {
    out.paintCoats = formatTrim(normalized.coats, 0);
    out.paintCoverage = formatTrim(normalized.coveragePerGallon, 4);
    out.paintRounding = normalized.rounding === 'gallon' ? 'gallon' : 'half_gallon';
  } else if (normalized.mode === 'factor') {
    out.factor = formatTrim(normalized.factor, 6);
  } else if (normalized.mode === 'manual') {
    out.yieldAmount = normalized.yieldAmount === null ? '' : formatTrim(normalized.yieldAmount, 6);
  }
  return out;
}

// UI field specs of the current mode. `stateKey` is the key inside the draft
// param state; `key` is the canonical parameter name used by the engine.
// Calculator magnitude ("kind") of a dimensional parameter of the wizard:
// coverageAmount follows the material's measurable magnitude; sheet width and
// height are lengths; paint coverage per gallon is an area; the manual recipe
// yieldAmount follows the primary measurable magnitude of the material.
// Returns null for non-dimensional parameters (coats, factor, enum).
export function paramCalculatorKind(spec, magnitude) {
  if (!spec || typeof spec !== 'object') return null;
  const measurable = ['area', 'length', 'volume', 'count', 'weight'];
  if (spec.kind === 'yield') {
    return measurable.includes(magnitude) ? magnitude : null;
  }
  if (spec.kind !== 'positive') return null;
  if (spec.key === 'coverageAmount') {
    return measurable.includes(magnitude) ? magnitude : 'area';
  }
  if (spec.key === 'sheetWidth' || spec.key === 'sheetHeight') return 'length';
  if (spec.key === 'coveragePerGallon') return 'area';
  return null;
}

export function paramSpecs(mode, magnitude) {
  if (mode === 'coverage') {
    return [{
      key: 'coverageAmount',
      stateKey: magnitude === 'length' ? 'coverageLength' : 'coverageArea',
      kind: 'positive',
      label: yieldLabel(''),
      suffix: magnitudeCode(magnitude),
    }];
  }
  if (mode === 'sheet') {
    return [
      { key: 'sheetWidth', stateKey: 'sheetWidth', kind: 'positive', label: 'Ancho de hoja', suffix: 'ft' },
      { key: 'sheetHeight', stateKey: 'sheetHeight', kind: 'positive', label: 'Alto de hoja', suffix: 'ft' },
    ];
  }
  if (mode === 'paint') {
    return [
      { key: 'coveragePerGallon', stateKey: 'paintCoverage', kind: 'positive', label: 'Rendimiento por galón', suffix: 'SF' },
      { key: 'coats', stateKey: 'paintCoats', kind: 'positiveInteger', label: 'Manos', suffix: 'manos' },
      { key: 'rounding', stateKey: 'paintRounding', kind: 'enum', label: 'Redondeo de compra', options: roundingOptions() },
    ];
  }
  if (mode === 'factor') {
    return [{ key: 'factor', stateKey: 'factor', kind: 'positive', label: 'Factor multiplicador', suffix: null }];
  }
  if (mode === 'manual') {
    return [{
      key: 'yieldAmount',
      stateKey: 'yieldAmount',
      kind: 'yield',
      label: yieldLabel(''),
      suffix: null,
    }];
  }
  return [];
}

// Raw (text) canonical params of the draft mode, with the engine key names.
export function canonicalParamsFromState(mode, magnitude, params) {
  const p = isObject(params) ? params : {};
  const read = (key) => textOf(p[key]);
  if (mode === 'coverage') {
    return {
      coverageAmount: read(magnitude === 'length' ? 'coverageLength' : 'coverageArea'),
      rounding: 'ceil',
    };
  }
  if (mode === 'sheet') {
    return { sheetWidth: read('sheetWidth'), sheetHeight: read('sheetHeight'), rounding: 'ceil' };
  }
  if (mode === 'paint') {
    return {
      coats: read('paintCoats'),
      coveragePerGallon: read('paintCoverage'),
      rounding: p.paintRounding === 'gallon' ? 'gallon' : 'half_gallon',
    };
  }
  if (mode === 'factor') {
    return { factor: read('factor'), rounding: 'ceil' };
  }
  if (mode === 'manual') {
    return { yieldAmount: read('yieldAmount'), rounding: 'ceil' };
  }
  return {};
}

// --- Recommendations derived from a similar material (step 1) ---------------------

export function magnitudesOfPreset(preset) {
  const normalized = normalizeMaterialPreset(isObject(preset) ? preset : {});
  if (!normalized || normalized.framing) return ['area'];
  const usable = normalized.magnitudes.filter((id) => CALC_MAGNITUDE_IDS.includes(id));
  return usable.length ? usable : ['area'];
}

export function deriveRecommendations(preset) {
  const normalized = normalizeMaterialPreset(isObject(preset) ? preset : {});
  if (!normalized || normalized.framing) return null;
  const config = normalized.config;
  const magnitudes = magnitudesOfPreset(normalized);
  let mode = AUTO_MATERIAL_MODES.includes(config.mode) ? config.mode : 'factor';
  const validModes = validModesForMagnitudes(magnitudes);
  if (!validModes.includes(mode)) mode = validModes[0] || 'factor';
  const roles = normalizeRoles(normalized.roles);
  const unit = unitLabel(normalized.unit);
  const effectiveRounding = mode === 'paint' ? (config.rounding === 'gallon' ? 'gallon' : 'half_gallon') : 'ceil';
  return {
    baseId: normalized.id || null,
    baseName: normalized.name || '',
    baseUnit: unit,
    unit,
    magnitudes,
    magnitudeChips: magnitudeChipLabels(magnitudes),
    mode,
    packaging: PACKAGING_BY_MODE[mode] || '',
    roles,
    mermaPct: config.mermaPct,
    rounding: effectiveRounding,
    roundingLabel: roundingLabel(mode, effectiveRounding),
    config,
  };
}

// --- Human-readable summaries and live formulas (Spanish) -----------------------

// Single-line packaging summary of a canonical params object. For coverage:
// "20 SF"; sheet: "Hoja 4 ft × 8 ft = 32 SF"; paint: "Rendimiento por galón
// 350 SF/galón, 2 manos"; factor: "Factor ×1".
export function coverageSummary(mode, params, magnitude, unit) {
  const p = isObject(params) ? params : {};
  const mag = magnitudeCode(magnitude);
  if (mode === 'coverage') {
    return `${displayNumber(p.coverageAmount)} ${mag}`;
  }
  if (mode === 'sheet') {
    const width = parsePlainNumber(p.sheetWidth);
    const height = parsePlainNumber(p.sheetHeight);
    const area = Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
      ? formatTrim(width * height, 4)
      : '—';
    return `Hoja ${displayNumber(p.sheetWidth)} ft × ${displayNumber(p.sheetHeight)} ft = ${area} SF`;
  }
  if (mode === 'paint') {
    const coats = parsePlainNumber(p.coats);
    const coatsText = Number.isFinite(coats) ? `${formatTrim(coats, 0)} ${coats === 1 ? 'mano' : 'manos'}` : '— manos';
    return `Rendimiento por galón: ${displayNumber(p.coveragePerGallon)} SF/galón, ${coatsText}`;
  }
  if (mode === 'manual') {
    return manualYieldText(parsePlainNumber(p.yieldAmount), [magnitude], unit);
  }
  return `Factor ×${displayNumber(p.factor)}`;
}

// Live formula sentence shown on each mode card and in the step-3 review.
// It follows the real formulas of calc/materials.js.
export function formulaText({ mode, magnitude, unit, params, rounding }) {
  const p = isObject(params) ? params : {};
  const mag = magnitudeCode(magnitude);
  const unitText = typeof unit === 'string' ? unit.trim() : '';
  const shopUnit = unitText || 'unidad de compra';
  const many = pluralUnitCap(unitText || FALLBACK_UNIT);
  if (mode === 'coverage') {
    const coverage = displayNumber(p.coverageAmount);
    return `${yieldLabel(unit)}: ${coverage} ${mag} por ${shopUnit} → ${many} = (total ${mag} × (1 + merma)) ÷ rendimiento por ${shopUnit} (redondeo hacia arriba)`;
  }
  if (mode === 'sheet') {
    const width = parsePlainNumber(p.sheetWidth);
    const height = parsePlainNumber(p.sheetHeight);
    const area = Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
      ? formatTrim(width * height, 4)
      : '—';
    return `Hoja ${displayNumber(p.sheetWidth)} ft × ${displayNumber(p.sheetHeight)} ft = ${area} SF por ${shopUnit} → ${many} = (total SF × (1 + merma)) ÷ ${area}`;
  }
  if (mode === 'paint') {
    const coverage = displayNumber(p.coveragePerGallon);
    const coats = displayNumber(p.coats);
    const roundText = rounding === 'gallon' ? 'galón entero' : 'medio galón';
    return `Rendimiento por galón: ${coverage} SF/galón, ${coats} manos → ${many} = (total SF × ${coats} × (1 + merma)) ÷ ${coverage} (${roundText})`;
  }
  if (mode === 'manual') {
    if (magnitude === 'count') {
      return `Receta manual: en Unidad (EA) el rendimiento es fijo de 1 EA por ${shopUnit} → compra = ceil(total × (1 + merma)); sin cálculo automático desde el dibujo.`;
    }
    return `Receta manual: total × (1 + merma) ÷ rendimiento por ${shopUnit} (vacío = se pide al usar); sin cálculo automático desde el dibujo.`;
  }
  return `Factor: total ${mag} × ${displayNumber(p.factor)} × (1 + merma) → ${many}`;
}

// Formula built directly from the draft state (for the mode cards and the
// step-3 review once a mode is active).
export function formulaForDraft(draft, mode = null) {
  const source = isObject(draft) ? draft : {};
  if (source.framing === true) {
    return formulaText({ mode: 'manual', magnitude: 'area', unit: resolveUnit(source), params: {}, rounding: 'ceil' });
  }
  const activeMode = MATERIAL_MODES.includes(mode) ? mode : source.mode;
  const magnitude = coverageMagnitudeFor(source.magnitudes);
  const params = canonicalParamsFromState(activeMode, magnitude, source.params);
  return formulaText({
    mode: activeMode,
    magnitude,
    unit: resolveUnit(source),
    params,
    rounding: params.rounding,
  });
}

// Compact summary of a catalog material for the step-1 cards.
export function presetSummary(preset) {
  const normalized = normalizeMaterialPreset(isObject(preset) ? preset : {});
  if (!normalized) return '';
  if (normalized.framing) {
    const config = normalized.config;
    return manualYieldText(config.yieldAmount, normalized.magnitudes, normalized.unit);
  }
  const config = normalized.config;
  const magnitudes = magnitudesOfPreset(normalized);
  const magnitude = coverageMagnitudeFor(magnitudes);
  const summary = coverageSummary(config.mode, config, magnitude, normalized.unit);
  if (config.mode === 'coverage') return `${yieldLabel(normalized.unit)}: ${summary}`;
  if (config.mode === 'sheet') return `${yieldLabel(normalized.unit)}: ${summary.replace(/^Hoja\s+/, '')}`;
  return summary;
}

export function presetMermaText(preset) {
  const normalized = normalizeMaterialPreset(isObject(preset) ? preset : {});
  const config = normalized ? normalized.config : normalizeMaterialConfig('factor', {});
  return `${formatTrim(config.mermaPct, 4)} %`;
}

export function mermaDisplay(raw) {
  const text = textOf(raw).trim();
  if (!text) return '0 %';
  const number = parsePlainNumber(text);
  return Number.isFinite(number) ? `${formatTrim(number, 4)} %` : '— %';
}

// --- Draft validation and payload -------------------------------------------------

export function resolveUnit(draft) {
  const source = isObject(draft) ? draft : {};
  if (source.unitChoice === CUSTOM_UNIT) return textOf(source.customUnit).trim();
  return COMMON_UNITS.includes(source.unitChoice) ? source.unitChoice : '';
}

// Validates the step-2 draft. Returns { ok, errors, payload, preview }:
// - errors keys: name, brand, description, unit, magnitudes, mode, roles,
//   mermaPct, unitPrice and the canonical config keys (coverageAmount,
//   sheetWidth, sheetHeight, coats, coveragePerGallon, rounding, factor).
// - payload is ready for validateMaterialPreset() at save time (no id yet).
// - preview holds the readable values of the step-3 review.
export function validateDraft(draft) {
  const source = isObject(draft) ? draft : {};
  const errors = {};
  const framing = source.framing === true;

  const name = textOf(source.name).trim();
  if (!name) errors.name = 'Escribe un nombre para el material.';
  else if (name.length > MATERIAL_NAME_MAX) errors.name = `Usa como máximo ${MATERIAL_NAME_MAX} caracteres en el nombre.`;

  const brand = textOf(source.brand).trim();
  if (brand.length > MATERIAL_BRAND_MAX) errors.brand = `Usa como máximo ${MATERIAL_BRAND_MAX} caracteres en la marca.`;

  const description = textOf(source.description).trim();
  if (description.length > MATERIAL_DESCRIPTION_MAX) {
    errors.description = `Usa como máximo ${MATERIAL_DESCRIPTION_MAX} caracteres en la descripción.`;
  }

  const unit = resolveUnit(source);
  if (!unit) {
    errors.unit = source.unitChoice === CUSTOM_UNIT
      ? 'Escribe la unidad de compra personalizada (ej. Length, Bundle).'
      : 'Elige cómo se compra habitualmente el material o usa «Personalizado».';
  } else if (unit.length > MATERIAL_UNIT_MAX) {
    errors.unit = `Usa como máximo ${MATERIAL_UNIT_MAX} caracteres en la unidad.`;
  }

  // magnitudes: required, valid unique ids; non-framing only
  // area/length/volume/count/weight (the magnitudes calculations can produce).
  const rawMagnitudes = Array.isArray(source.magnitudes) ? source.magnitudes : [];
  const validIds = rawMagnitudes.every((id) => typeof id === 'string' && Boolean(MATERIAL_MAGNITUDES[id]));
  const uniqueIds = new Set(rawMagnitudes).size === rawMagnitudes.length;
  let magnitudes = [];
  if (!rawMagnitudes.length) {
    errors.magnitudes = framing
      ? 'Marca al menos una magnitud.'
      : 'Marca al menos una magnitud (Área SF, Longitud LF, Volumen CF, Unidad EA o Peso LB).';
  } else if (!validIds) {
    errors.magnitudes = 'Las magnitudes contienen valores no válidos.';
  } else if (!uniqueIds) {
    errors.magnitudes = 'No repitas una magnitud.';
  } else if (!framing && rawMagnitudes.some((id) => !CALC_MAGNITUDE_IDS.includes(id))) {
    errors.magnitudes = 'Sin «Madera de estructura» solo puedes elegir Área (SF), Longitud (LF), Volumen (CF), Unidad (EA) o Peso (LB).';
  } else {
    magnitudes = MATERIAL_MAGNITUDE_IDS.filter((id) => rawMagnitudes.includes(id));
  }

  // mode: manual is implicit for framing; otherwise compatible automatic mode.
  let mode = null;
  if (framing) {
    mode = 'manual';
  } else if (AUTO_MATERIAL_MODES.includes(source.mode) && validModesForMagnitudes(magnitudes).includes(source.mode)) {
    mode = source.mode;
  } else {
    errors.mode = 'Elige un modo de cálculo compatible con las magnitudes.';
  }

  // Config params.
  let rawConfig = {};
  let mermaPct = 0;
  if (!framing) {
    const coverageMagnitude = coverageMagnitudeFor(magnitudes);
    rawConfig = canonicalParamsFromState(mode || 'factor', coverageMagnitude, source.params);
    if (mode) {
      for (const spec of paramSpecs(mode, coverageMagnitude)) {
        if (spec.kind === 'enum') {
          const options = spec.options || [];
          const value = isObject(source.params) ? source.params[spec.stateKey] : '';
          const valid = options.some((option) => option.value === value);
          if (!valid) errors[spec.key] = 'Elige un redondeo válido en «Redondeo de compra».';
          rawConfig[spec.key] = valid ? value : options[0].value;
          continue;
        }
        const label = spec.key === 'coverageAmount' ? yieldLabel(unit) : spec.label;
        const number = parsePlainNumber(rawConfig[spec.key]);
        if (!Number.isFinite(number)) {
          errors[spec.key] = `Escribe un número válido en «${label}».`;
        } else if (spec.kind === 'positiveInteger' && !(Number.isInteger(number) && number >= 1)) {
          errors[spec.key] = `«${label}» debe ser un número entero mayor o igual que 1.`;
        } else if (spec.kind === 'positive' && !(number > 0)) {
          errors[spec.key] = `«${label}» debe ser mayor que cero.`;
        } else {
          rawConfig[spec.key] = number;
        }
      }
    }
    const mermaText = textOf(source.merma).trim();
    if (mermaText) {
      const merma = parsePlainNumber(mermaText);
      if (!Number.isFinite(merma)) errors.mermaPct = 'Escribe un número válido en «Merma (%)».';
      else if (merma < 0) errors.mermaPct = 'La merma debe ser mayor o igual que 0.';
      else mermaPct = merma;
    }
  } else {
    // Framing hides the waste field but keeps its value (default 0). The
    // manual recipe yield is optional: empty = "se pide al usar".
    const mermaText = textOf(source.merma).trim();
    const parsed = parsePlainNumber(mermaText);
    mermaPct = mermaText && Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    const yieldText = textOf(isObject(source.params) ? source.params.yieldAmount : source.yieldAmount).trim();
    if (yieldText) {
      const yieldNumber = parsePlainNumber(yieldText);
      if (Number.isFinite(yieldNumber) && yieldNumber > 0) rawConfig.yieldAmount = yieldNumber;
      else errors.yieldAmount = `«${yieldLabel(unit)}» debe ser mayor que cero.`;
    } else {
      rawConfig.yieldAmount = null;
    }
  }

  let unitPrice = null;
  const priceText = textOf(source.price).trim();
  if (priceText) {
    const price = parsePlainNumber(priceText);
    if (!Number.isFinite(price)) {
      errors.unitPrice = 'Escribe un costo válido (0 o mayor) o deja el campo vacío para «Sin cotizar».';
    } else if (price < 0) {
      errors.unitPrice = 'El costo habitual debe ser mayor o igual que 0.';
    } else if (price > MAX_UNIT_PRICE) {
      errors.unitPrice = 'El costo habitual es demasiado grande.';
    } else {
      unitPrice = roundMoney(price);
    }
  }

  // roles: optional surface roles ([] = General = every compatible drawing
  // calculation of its magnitudes). Valid ids, no duplicates.
  let validRoles = [];
  if (!framing) {
    if (source.roles !== undefined && source.roles !== null && !Array.isArray(source.roles)) {
      errors.roles = 'Las superficies seleccionadas no son válidas.';
    } else {
      const rawRoles = Array.isArray(source.roles) ? source.roles : [];
      const unique = rawRoles.filter((id, index, list) => typeof id === 'string' && list.indexOf(id) === index);
      if (rawRoles.some((id) => !isSurfaceRole(id))) {
        errors.roles = 'Las superficies seleccionadas no son válidas.';
      } else if (unique.length !== rawRoles.length) {
        errors.roles = 'No repitas una superficie.';
      }
      validRoles = normalizeRoles(rawRoles);
    }
  }

  if (Object.keys(errors).length) {
    return { ok: false, errors, payload: null, preview: null };
  }

  let config;
  if (framing) {
    config = { mode: 'manual', yieldAmount: rawConfig.yieldAmount ?? null, mermaPct, rounding: 'ceil' };
  } else {
    config = {
      ...rawConfig,
      mermaPct,
      rounding: mode === 'paint' ? (rawConfig.rounding === 'gallon' ? 'gallon' : 'half_gallon') : 'ceil',
    };
  }
  const payload = {
    name,
    brand,
    description,
    unit,
    unitPrice,
    currency: 'USD',
    hidden: false,
    framing,
    magnitudes,
    roles: framing ? [] : validRoles,
    mode,
    config,
  };
  const effectiveRounding = config.rounding;
  const coverageMagnitude = coverageMagnitudeFor(magnitudes);
  const yieldMagnitude = primaryMeasurableMagnitude(magnitudes) || coverageMagnitude;
  const preview = {
    name,
    brand,
    description,
    unit,
    framing,
    magnitudes: magnitudes.slice(),
    magnitudeChips: magnitudeChipLabels(magnitudes),
    mode,
    modeLabel: modeLabel(mode),
    packaging: framing ? FRAMING_LABEL : (PACKAGING_BY_MODE[mode] || ''),
    coverageSummary: framing
      ? 'Sin cálculo automático (receta manual)'
      : coverageSummary(mode, config, coverageMagnitude, unit),
    formula: framing
      ? formulaText({ mode: 'manual', magnitude: yieldMagnitude, unit, params: config, rounding: 'ceil' })
      : formulaText({ mode, magnitude: coverageMagnitude, unit, params: config, rounding: effectiveRounding }),
    yieldAmount: framing ? config.yieldAmount : null,
    yieldText: framing ? manualYieldText(config.yieldAmount, magnitudes, unit) : '',
    roles: framing ? [] : validRoles.slice(),
    rolesLabels: framing ? [] : roleLabels(validRoles),
    rolesAllText: !framing && !validRoles.length,
    mermaPct,
    mermaText: `${formatTrim(mermaPct, 4)} %`,
    rounding: effectiveRounding,
    roundingLabel: roundingLabel(mode, effectiveRounding),
    unitPrice,
    priceDisplay: unitPrice === null ? 'Sin cotizar' : formatMoney(unitPrice, 'USD'),
    note: STANDARD_MATERIAL_NOTE,
  };
  return { ok: true, errors: {}, payload, preview };
}
