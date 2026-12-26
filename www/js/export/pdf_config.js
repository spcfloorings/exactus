// PDF export configuration: presets, fine sections, scope, paper/design/
// plan-size options, availability rules and the in-session memory of the last
// selection. Pure module: no DOM, no jsPDF, no storage.
//
// APP_VERSION is the ONLY place the app version lives for reports: it is
// printed only inside the PDF (cover + footer) and never in app screens.
//
// Report structure (fixed order, 2026-12-25 plan):
//   0 Cover (always) -> 1 Datos del proyecto -> 2 Mediciones y notas (or the
//   standalone Planos section when "Mediciones y notas" is off) -> 3 Cálculos
//   del proyecto -> 4 Materiales del proyecto -> 5 Costos y totales.
//
// Config shape (normalized by normalizeExportConfig):
//   {
//     scope: { type: 'project' | 'measurement', measurementId: string | null },
//     sections: { data, measurements, plans, calculations, materials, costs },
//     options: { planSize: 'normal' | 'large', paper: 'letter' | 'a4',
//                design: 'minimal' | 'elegant' },
//   }

import { buildCalculationRows, buildMaterialRows } from '../calc/project_summary.js';
import { measurementCountsInTotals, normalizeCalculations } from '../calc/calculations.js';
import { normalizeManualCalcs } from '../calc/manual_calcs.js';
import { hasDrawingContent } from '../canvas/drawing_render.js';

// Notes with manual calculations count in totals/summaries with the explicit
// includeManualCalcs opt-in, exactly like the project screen and notes costs.
const INCLUDE_MANUAL_CALCS = Object.freeze({ includeManualCalcs: true });

export const APP_VERSION = '1.0.0';

export const PAPER_OPTIONS = Object.freeze([
  Object.freeze({ id: 'letter', label: 'Letter', description: 'Carta (EE. UU.), predeterminado.' }),
  Object.freeze({ id: 'a4', label: 'A4', description: 'Norma A4 (210 × 297 mm).' }),
]);

export const DESIGN_OPTIONS = Object.freeze([
  Object.freeze({ id: 'minimal', label: 'Minimalista', description: 'Portada compacta, tablas densas y misma paleta navy (predeterminado).' }),
  Object.freeze({ id: 'elegant', label: 'Elegante', description: 'Portada navy a página completa, mayor aire y tablas amplias; misma paleta.' }),
]);

export const PLAN_SIZE_OPTIONS = Object.freeze([
  Object.freeze({ id: 'normal', label: 'Normal' }),
  Object.freeze({ id: 'large', label: 'Grande' }),
]);

// Fine checkboxes in display order.
export const SECTION_DEFS = Object.freeze([
  Object.freeze({
    id: 'data',
    label: 'Datos del proyecto',
    description: 'Datos del proyecto (incluye estado y unidades) y tira de KPIs: mediciones y notas, materiales, total estimado y líneas sin cotizar.',
  }),
  Object.freeze({
    id: 'measurements',
    label: 'Mediciones y notas',
    description: 'Una por una, en el orden del proyecto: plano, cálculos, materiales y subtotal de cada medición o nota.',
  }),
  Object.freeze({
    id: 'plans',
    label: 'Planos',
    description: 'Miniatura del plano en los bloques de mediciones (tamaño Normal o Grande). Si «Mediciones y notas» está desmarcada, sección solo de planos.',
  }),
  Object.freeze({
    id: 'calculations',
    label: 'Cálculos del proyecto',
    description: 'Consolidado de todos los cálculos de mediciones y notas: origen, cálculo, resultado, rol, estado y totales por magnitud.',
  }),
  Object.freeze({
    id: 'materials',
    label: 'Materiales del proyecto',
    description: 'Consolidado de todos los materiales: cantidad exacta, compra redondeada, unidad, precio, importe, estado y detalle de compra. Siempre muestra precios.',
  }),
  Object.freeze({
    id: 'costs',
    label: 'Costos y totales',
    description: 'Subtotal de materiales, mano de obra, impuesto, TOTAL ESTIMADO, aviso sin cotizar, avisos y condiciones, firmas y nota de generación.',
  }),
]);

export const SECTION_IDS = Object.freeze(SECTION_DEFS.map((item) => item.id));

export const PRESET_DEFS = Object.freeze([
  Object.freeze({
    id: 'full',
    label: 'Reporte completo',
    description: 'Datos, mediciones y notas con plano, cálculos y materiales, consolidados de cálculos y materiales, y costos.',
  }),
  Object.freeze({
    id: 'plans',
    label: 'Solo planos',
    description: 'Solo planos con dibujo, a página completa y tamaño Grande fijo.',
  }),
  Object.freeze({
    id: 'materials',
    label: 'Solo materiales',
    description: 'Consolidado de todos los materiales del proyecto, con precios y detalle de compra.',
  }),
  Object.freeze({
    id: 'costs',
    label: 'Solo costos',
    description: 'Presupuesto: subtotal de materiales, mano de obra, impuesto, total estimado, avisos y firmas.',
  }),
]);

export const PRESET_IDS = Object.freeze(PRESET_DEFS.map((item) => item.id));

const DEFAULT_SECTIONS = Object.freeze({
  data: true,
  measurements: true,
  plans: true,
  calculations: true,
  materials: true,
  costs: true,
});

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function listOf(value) {
  return Array.isArray(value) ? value : [];
}

export function defaultCostsIncluded(project) {
  const pricing = isObject(project) && isObject(project.pricingConfig) ? project.pricingConfig : {};
  return pricing.includeCostsInPdf !== false;
}

export function createDefaultConfig(project) {
  return {
    scope: { type: 'project', measurementId: null },
    sections: { ...DEFAULT_SECTIONS, costs: defaultCostsIncluded(project) },
    options: { planSize: 'normal', paper: 'letter', design: 'minimal' },
  };
}

// Tolerant normalization: every section/option falls back to the default.
export function normalizeExportConfig(input, project) {
  const defaults = createDefaultConfig(project);
  const source = isObject(input) ? input : {};
  const rawScope = isObject(source.scope) ? source.scope : {};
  const rawSections = isObject(source.sections) ? source.sections : {};
  const rawOptions = isObject(source.options) ? source.options : {};
  const measurementId = typeof rawScope.measurementId === 'string' && rawScope.measurementId
    ? rawScope.measurementId
    : null;
  const scopeType = rawScope.type === 'measurement' && measurementId ? 'measurement' : 'project';
  const sections = {};
  for (const id of SECTION_IDS) {
    sections[id] = typeof rawSections[id] === 'boolean' ? rawSections[id] : defaults.sections[id];
  }
  const planSize = rawOptions.planSize === 'large' || rawOptions.planSize === 'normal'
    ? rawOptions.planSize
    : defaults.options.planSize;
  return {
    scope: { type: scopeType, measurementId },
    sections,
    options: {
      planSize,
      paper: rawOptions.paper === 'a4' ? 'a4' : 'letter',
      design: rawOptions.design === 'elegant' ? 'elegant' : 'minimal',
    },
  };
}

export function cloneConfig(config) {
  return {
    scope: { ...config.scope },
    sections: { ...config.sections },
    options: { ...config.options },
  };
}

export function applyPreset(config, presetId, project) {
  const next = cloneConfig(config);
  const defaults = createDefaultConfig(project);
  if (presetId === 'full') {
    next.sections = { ...defaults.sections };
    next.options.planSize = 'normal';
  } else if (presetId === 'plans') {
    next.sections = {};
    for (const id of SECTION_IDS) next.sections[id] = id === 'plans';
    next.options.planSize = 'large';
  } else if (presetId === 'materials') {
    next.sections = {};
    for (const id of SECTION_IDS) next.sections[id] = id === 'materials';
    next.options.planSize = 'normal';
  } else if (presetId === 'costs') {
    next.sections = {};
    for (const id of SECTION_IDS) next.sections[id] = id === 'costs';
    next.options.planSize = 'normal';
  }
  return next;
}

function canonicalSections(config) {
  const s = config.sections;
  const out = {};
  for (const id of SECTION_IDS) out[id] = s[id] === true;
  return out;
}

function sameSections(a, b) {
  return SECTION_IDS.every((id) => Boolean(a[id]) === Boolean(b[id]));
}

// Which preset (if any) matches the current sections + plan size. Paper and
// design are presentation options and never change the preset.
export function detectPreset(config, project) {
  const normalized = normalizeExportConfig(config, project);
  const current = canonicalSections(normalized);
  for (const presetId of PRESET_IDS) {
    const candidate = applyPreset(normalized, presetId, project);
    const canonical = canonicalSections(candidate);
    if (!sameSections(current, canonical)) continue;
    const needsPlanSize = presetId === 'full' || presetId === 'plans';
    if (needsPlanSize && normalized.options.planSize !== candidate.options.planSize) continue;
    return presetId;
  }
  return 'custom';
}

export function presetLabel(presetId) {
  const found = PRESET_DEFS.find((item) => item.id === presetId);
  return found ? found.label : 'Personalizado';
}

// --- Scope and content helpers (pure, shared with the report model) ---------

export function hasDrawablePlan(measurement) {
  return Boolean(
    measurement
    && (measurement.mode === 'sketch' || measurement.mode === 'measured')
    && measurement.hasDrawing === true
    && hasDrawingContent(measurement.drawing),
  );
}

export function scopeMeasurements(project, config) {
  const all = listOf(isObject(project) ? project.measurements : null).filter(isObject);
  if (config && config.scope && config.scope.type === 'measurement') {
    const found = all.find((measurement) => measurement.id === config.scope.measurementId);
    return found ? [found] : [];
  }
  return all;
}

export function summaryMeasurements(project, config) {
  const scope = scopeMeasurements(project, config);
  if (config && config.scope && config.scope.type === 'measurement') return scope;
  return scope.filter((measurement) => measurementCountsInTotals(measurement, INCLUDE_MANUAL_CALCS));
}

export function realizedCalculationIds(measurement) {
  if (!isObject(measurement)) return [];
  const ids = normalizeCalculations(measurement.calculations).map((entry) => entry.calcId);
  if (measurement.mode === 'note') {
    for (const calc of normalizeManualCalcs(measurement.manualCalcs)) ids.push(calc.id);
  }
  return ids;
}

// Material lines that belong to a realized calculation of their measurement.
export function validMaterialLines(measurements) {
  const lines = [];
  for (const measurement of listOf(measurements).filter(isObject)) {
    const order = realizedCalculationIds(measurement);
    if (!order.length) continue;
    for (const line of listOf(measurement.materialLines).filter(isObject)) {
      if (typeof line.calcId === 'string' && order.includes(line.calcId)) lines.push(line);
    }
  }
  return lines;
}

// Availability of every fine checkbox for the current scope/project. Disabled
// rows keep their stored value (presets stay recognizable) and show a reason.
export function getSectionAvailability(project, config) {
  const source = isObject(project) ? project : {};
  const normalized = normalizeExportConfig(config, source);
  const measurementScope = normalized.scope.type === 'measurement';
  const scope = scopeMeasurements(source, normalized);
  const summary = summaryMeasurements(source, normalized);
  const unitSystem = source.unitSystem || 'ft_in_frac';
  const calcRows = buildCalculationRows(summary, unitSystem, INCLUDE_MANUAL_CALCS);
  const materialRows = buildMaterialRows(summary, unitSystem, 'USD', INCLUDE_MANUAL_CALCS);
  const anyDrawings = scope.some(hasDrawablePlan);
  const hasMeasurements = scope.length > 0;

  const availability = {
    data: { disabled: false, reason: '' },
    measurements: hasMeasurements
      ? { disabled: false, reason: '' }
      : { disabled: true, reason: measurementScope ? 'La medición elegida no existe en el proyecto.' : 'El proyecto no tiene mediciones.' },
    plans: anyDrawings
      ? { disabled: false, reason: '' }
      : { disabled: true, reason: measurementScope ? 'Esta medición no tiene plano dibujado.' : 'Sin planos dibujados.' },
    calculations: calcRows.length
      ? { disabled: false, reason: '' }
      : { disabled: true, reason: measurementScope ? 'Sin cálculos realizados en esta medición.' : 'Sin cálculos realizados en mediciones incluidas en totales.' },
    materials: materialRows.length
      ? { disabled: false, reason: '' }
      : { disabled: true, reason: measurementScope ? 'Sin materiales en esta medición.' : 'Sin materiales en mediciones incluidas en totales.' },
    costs: { disabled: false, reason: '' },
  };
  return availability;
}

// Reason a preset cannot be applied in the current scope/project ('' when it
// can). "Solo planos" needs at least one drawable plan; "Solo materiales"
// needs consolidated materials; "Reporte completo" and "Solo costos" always
// have at least one applicable section.
export function presetDisabledReason(presetId, availability) {
  if (!availability) return '';
  if (presetId === 'plans') {
    return availability.plans && availability.plans.disabled ? availability.plans.reason : '';
  }
  if (presetId === 'materials') {
    if (!availability.materials || availability.materials.disabled) {
      return (availability.materials && availability.materials.reason) || 'Sin materiales en el alcance elegido.';
    }
  }
  return '';
}

export function isValidPreset(presetId, availability) {
  return !presetDisabledReason(presetId, availability);
}

// --- Session memory (module scope: survives screen changes until reload) ----

let remembered = null;

export function rememberExportSelection(config) {
  if (!config) return;
  remembered = {
    sections: { ...config.sections },
    options: { ...config.options },
    measurementId: config.scope && typeof config.scope.measurementId === 'string' ? config.scope.measurementId : null,
  };
}

export function getRememberedExportSelection() {
  return remembered ? JSON.parse(JSON.stringify(remembered)) : null;
}

export function forgetExportSelection() {
  remembered = null;
}

// Fresh config for opening the export process: remembered sections/options,
// scope always starts as "Proyecto completo" (the plan's step-1 default from
// every current entry point); the chosen measurement is only remembered for
// the step-1 picker.
export function createSessionConfig(project) {
  const base = createDefaultConfig(project);
  if (!remembered) return base;
  const candidate = normalizeExportConfig({
    scope: { type: 'project', measurementId: remembered.measurementId },
    sections: remembered.sections,
    options: remembered.options,
  }, project);
  const exists = candidate.scope.measurementId
    && listOf(isObject(project) ? project.measurements : null).some((measurement) => isObject(measurement) && measurement.id === candidate.scope.measurementId);
  if (!exists) candidate.scope.measurementId = null;
  return candidate;
}

export function configSignature(config) {
  const normalized = normalizeExportConfig(config, null);
  return JSON.stringify({
    scope: normalized.scope,
    sections: normalized.sections,
    options: normalized.options,
  });
}

// --- File name -----------------------------------------------------------------

function slugify(value, fallback) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase() || fallback;
}

// exactus-<proyecto>-<fecha>.pdf or exactus-<proyecto>-<medicion>-<fecha>.pdf.
export function pdfExportFileName(project, config, now = new Date()) {
  const source = isObject(project) ? project : {};
  const normalized = normalizeExportConfig(config, source);
  const date = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const stamp = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const projectSlug = slugify(source.name, 'proyecto');
  if (normalized.scope.type === 'measurement') {
    const measurement = listOf(source.measurements).find((item) => isObject(item) && item.id === normalized.scope.measurementId);
    const measurementSlug = slugify(measurement ? measurement.title : '', 'medicion');
    return `exactus-${projectSlug}-${measurementSlug}-${stamp}.pdf`;
  }
  return `exactus-${projectSlug}-${stamp}.pdf`;
}
