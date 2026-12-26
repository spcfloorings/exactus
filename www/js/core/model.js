// Project and measurement model factories plus tolerant normalization used
// on load and on JSON import. Pure module: no DOM and no storage access.
// Canonical units: lengths in ft, areas in sq ft.
//
// Per-element configuration (new in the structural redesign):
//   walls:  faces: 1 | 2 (default 1) -> wall area discounts openings per face
//   rooms / rect shapes: surface: 'floor' | 'ceiling' (default 'floor')
// Legacy drawings are kept as-is and receive these defaults on normalization.
//
// Measurement calculation model (replaces activeDerivations and
// calculationEnabled):
//   calculations: [{ id, calcId }]  // realized drawing calculations, unique calcId
//   manualCalcs:  [{ id, name, kind, total, role? }]  // only note:
//                 manual calculations (calc/manual_calcs.js); kind is
//                 'length' | 'area' | 'volume' | 'count' | 'weight', total is
//                 stored canonically (ft / sq ft / cu ft / EA / lb) and role
//                 is an optional global role id ('' = General). Legacy
//                 dimension shapes are converted on normalization.
//   materialLines: [{ id, calcId, materialId, catalogId, name, mode, params,
//                     exact, purchase, unit, unitPrice, currency }]
// Measurement modes: 'note' (Notas y Cálculo) and 'measured' (Plano + Cálculos).
// Legacy 'sketch' measurements normalize to 'measured' keeping their drawing
// and note text (no calculations or material lines are created).
// Each material line belongs to a realized calculation of the measurement
// (a drawing calculation in 'measured', a manual calculation in 'note') and
// stores a snapshot of its own name, configuration, quantities and price
// (unitPrice null = "sin cotizar"). Old fields (activeDerivations,
// calculationEnabled, materialConfig...) are ignored without breaking.
// includeInTotals stays.

import { newMeasurementId, newProjectId } from './ids.js';
import { OPEN_PROFILE, normalizeProfileKey } from './profile.js';
import { DEFAULT_UNIT_SYSTEM, isUnitSystem } from './units.js';
import { normalizeCalculations, normalizeSurface, normalizeWallFaces } from '../calc/calculations.js';
import { normalizeMaterialLines } from '../calc/materials.js';
import { normalizeManualCalcs } from '../calc/manual_calcs.js';
import { normalizeAnnotationShape } from '../canvas/annotation_shapes.js';
import { hasDrawingContent } from '../canvas/drawing_render.js';
import {
  normalizeLaborOrAdjustment,
  normalizeTaxPct,
} from '../calc/costs.js';

export const SCHEMA_VERSION = 1;
export const MEASUREMENT_MODES = Object.freeze(['note', 'measured']);
export const MODE_LABELS = Object.freeze({
  note: 'Notas y Cálculo',
  measured: 'Plano + Cálculos',
});
export const MODE_DESCRIPTIONS = Object.freeze({
  note: 'Notas de la visita y cálculos (longitud, área, volumen, unidad o peso) con materiales y costos; no usa dibujo.',
  measured: 'Plano con geometría, cálculos, materiales y costos.',
});
export const MODE_DEFAULT_TITLES = Object.freeze({
  note: 'Notas y Cálculo sin título',
  measured: 'Plano sin título',
});

// Derived measurement status (simple and honest for the current model):
//   note:     Con contenido / Sin contenido (noteText or at least one manual calc)
//   measured: Calculado / Sin calcular (needs a drawing and realized calculations)
export const STATUS_DONE = 'done';
export const STATUS_PENDING = 'pending';
export const STATUS_LABELS = Object.freeze({
  note: Object.freeze({ done: 'Con contenido', pending: 'Sin contenido' }),
  measured: Object.freeze({ done: 'Calculado', pending: 'Sin calcular' }),
});

export const DEFAULT_PRICING_CONFIG = Object.freeze({
  currency: 'USD',
  includeCostsInPdf: true,
  taxPct: 0,
  laborOrAdjustment: 0,
});

const DRAWING_KEYS = ['rooms', 'walls', 'openings', 'dimensions', 'shapes'];

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isIsoDateString(value) {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export function todayIsoDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Deep copy through JSON (all persisted model data is plain JSON).
export function cloneJson(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

export function createEmptyDrawing() {
  return { rooms: [], walls: [], openings: [], dimensions: [], shapes: [] };
}

// Keeps every drawing collection tolerant and fills the new defaults:
// walls.faces = 1, rooms.surface = 'floor', rect shapes.surface = 'floor'.
function normalizeDrawing(raw) {
  const source = isPlainObject(raw) ? raw : {};
  const empty = createEmptyDrawing();
  const drawing = {};
  for (const key of DRAWING_KEYS) {
    drawing[key] = Array.isArray(source[key]) ? cloneJson(source[key]) : empty[key];
  }
  for (const wall of drawing.walls) {
    if (isPlainObject(wall)) wall.faces = normalizeWallFaces(wall.faces);
  }
  for (const room of drawing.rooms) {
    if (isPlainObject(room)) room.surface = normalizeSurface(room.surface);
  }
  // Reference shapes keep surface; annotation shapes (type:'annotation' in
  // drawing.shapes) are normalized by subtype without losing the editor
  // metadata stored beside the pure schema (name, highlighter flag).
  for (let index = 0; index < drawing.shapes.length; index += 1) {
    const shape = drawing.shapes[index];
    if (!isPlainObject(shape)) continue;
    if (shape.type === 'annotation') {
      const normalized = normalizeAnnotationShape(shape);
      if (!normalized) continue;
      if (typeof shape.name === 'string' && shape.name.trim()) normalized.name = shape.name;
      if (normalized.subtype === 'ink' && shape.highlighter === true) normalized.highlighter = true;
      drawing.shapes[index] = normalized;
      continue;
    }
    if (shape.type === 'rect') shape.surface = normalizeSurface(shape.surface);
  }
  return drawing;
}

// pricingConfig (Phase 5): currency is ALWAYS 'USD' (any stored/imported code
// such as EUR is ignored and normalized to USD without conversion);
// includeCostsInPdf is boolean; taxPct must be >= 0 and laborOrAdjustment
// must be >= 0 (0 is valid; negative values are NOT supported and normalize
// to 0 on load/import, matching the project form).
function normalizePricingConfig(raw) {
  const source = isPlainObject(raw) ? raw : {};
  const currency = DEFAULT_PRICING_CONFIG.currency;
  const includeCostsInPdf = typeof source.includeCostsInPdf === 'boolean'
    ? source.includeCostsInPdf
    : DEFAULT_PRICING_CONFIG.includeCostsInPdf;
  const taxPct = source.taxPct === undefined || source.taxPct === null
    ? DEFAULT_PRICING_CONFIG.taxPct
    : normalizeTaxPct(source.taxPct);
  const laborOrAdjustment = source.laborOrAdjustment === undefined || source.laborOrAdjustment === null
    ? DEFAULT_PRICING_CONFIG.laborOrAdjustment
    : normalizeLaborOrAdjustment(source.laborOrAdjustment);
  return { currency, includeCostsInPdf, taxPct, laborOrAdjustment };
}

// A measurement's mode is fixed when it is created (no silent default): the
// UI asks for it in the "Nueva medición" dialog (Notas y Cálculo or Plano +
// Cálculos). Loading, importing and duplicating tolerate legacy 'sketch'
// measurements by converting them to 'measured' (drawing and note text kept,
// no calculations or material lines created; idempotent).
export function createMeasurement(overrides = {}) {
  const source = isPlainObject(overrides) ? overrides : {};
  const now = new Date().toISOString();
  const legacySketch = source.mode === 'sketch';
  const mode = legacySketch ? 'measured' : source.mode;
  if (!MEASUREMENT_MODES.includes(mode)) {
    throw new Error('El tipo de medición no es válido: elige Notas y Cálculo o Plano + Cálculos.');
  }
  // 'measured' and 'note' enter totals by default (note manual calculations
  // still require the explicit includeManualCalcs opt-in in costs/summary).
  const includeInTotals = typeof source.includeInTotals === 'boolean'
    ? source.includeInTotals
    : (mode === 'measured' || mode === 'note');
  const drawing = normalizeDrawing(source.drawing);
  const declaredHasDrawing = typeof source.hasDrawing === 'boolean' ? source.hasDrawing : false;
  const hasDrawing = legacySketch
    ? (declaredHasDrawing || hasDrawingContent(drawing))
    : declaredHasDrawing;
  // 'measured' carries drawing calculations and their material lines; 'note'
  // carries manual calculations and their material lines. Legacy sketch
  // conversions never invent calculations or material lines.
  let calculations = [];
  let manualCalcs = [];
  let materialLines = [];
  if (mode === 'measured' && !legacySketch) {
    calculations = normalizeCalculations(source.calculations);
    materialLines = normalizeMaterialLines(source.materialLines, drawing, calculations);
  } else if (mode === 'note') {
    manualCalcs = normalizeManualCalcs(source.manualCalcs);
    materialLines = normalizeMaterialLines(source.materialLines, drawing, manualCalcs);
  }

  return {
    id: isNonEmptyString(source.id) ? source.id : newMeasurementId(),
    title: isNonEmptyString(source.title) ? source.title.trim() : 'Medición sin título',
    mode,
    includeInTotals,
    noteText: typeof source.noteText === 'string' ? source.noteText : '',
    createdAt: isNonEmptyString(source.createdAt) ? source.createdAt : now,
    updatedAt: isNonEmptyString(source.updatedAt) ? source.updatedAt : now,
    hasDrawing,
    calculations,
    ...(mode === 'note' ? { manualCalcs } : {}),
    drawing,
    materialLines,
  };
}

// Validates and completes a raw project object (from storage or JSON import).
// Throws an Error with a user-facing Spanish message when the object is not a project.
export function normalizeProject(raw) {
  if (!isPlainObject(raw)) {
    throw new Error('El JSON no corresponde a un proyecto de Exactus.');
  }
  if (typeof raw.name !== 'string' && !Array.isArray(raw.measurements)) {
    throw new Error('El JSON no corresponde a un proyecto de Exactus.');
  }
  const now = new Date().toISOString();
  const measurements = Array.isArray(raw.measurements)
    ? raw.measurements.map((item) => {
      if (!isPlainObject(item)) throw new Error('Las mediciones del proyecto no son válidas.');
      return createMeasurement(item);
    })
    : [];

  return {
    schemaVersion: SCHEMA_VERSION,
    id: isNonEmptyString(raw.id) ? raw.id : newProjectId(),
    name: isNonEmptyString(raw.name) ? raw.name.trim() : 'Proyecto sin título',
    description: typeof raw.description === 'string' ? raw.description : '',
    date: isIsoDateString(raw.date) ? raw.date : todayIsoDate(),
    client: typeof raw.client === 'string' ? raw.client : '',
    address: typeof raw.address === 'string' ? raw.address : '',
    // Optional key that links the project with the Google Sheet database
    // ("IDPROYECTO" column). Editable free text, blank allowed, trimmed;
    // missing in older projects/JSON and preserved on normalize/duplicate.
    idProyecto: typeof raw.idProyecto === 'string' ? raw.idProyecto.trim() : '',
    // Owner profile key: '' = OPEN profile (local only, default; legacy
    // projects without the field migrate here) or the normalized username of
    // the account. Never exported in the project JSON (see storage_json.js).
    profile: normalizeProfileKey(raw.profile),
    unitSystem: isUnitSystem(raw.unitSystem) ? raw.unitSystem : DEFAULT_UNIT_SYSTEM,
    pricingConfig: normalizePricingConfig(raw.pricingConfig),
    measurements,
    createdAt: isNonEmptyString(raw.createdAt) ? raw.createdAt : now,
    updatedAt: isNonEmptyString(raw.updatedAt) ? raw.updatedAt : now,
  };
}

export function createProject(overrides = {}) {
  const source = isPlainObject(overrides) ? overrides : {};
  const now = new Date().toISOString();
  return normalizeProject({
    id: newProjectId(),
    name: 'Proyecto sin título',
    description: '',
    date: todayIsoDate(),
    client: '',
    address: '',
    unitSystem: DEFAULT_UNIT_SYSTEM,
    pricingConfig: {},
    measurements: [],
    createdAt: now,
    updatedAt: now,
    ...source,
    createdAt: source.createdAt || now,
    updatedAt: source.updatedAt || now,
  });
}

// --- Measurement helpers -----------------------------------------------------
export function defaultMeasurementTitle(mode) {
  return MODE_DEFAULT_TITLES[mode] || 'Medición sin título';
}

export function getMeasurementStatus(measurement) {
  if (!measurement) return STATUS_PENDING;
  if (measurement.mode === 'note') {
    const hasText = typeof measurement.noteText === 'string' && measurement.noteText.trim().length > 0;
    const hasManualCalcs = normalizeManualCalcs(measurement.manualCalcs).length > 0;
    return hasText || hasManualCalcs ? STATUS_DONE : STATUS_PENDING;
  }
  const hasCalculations = Array.isArray(measurement.calculations) && measurement.calculations.length > 0;
  return measurement.hasDrawing && hasCalculations ? STATUS_DONE : STATUS_PENDING;
}

export function getMeasurementStatusLabel(measurement) {
  const labels = STATUS_LABELS[measurement.mode] || STATUS_LABELS.measured;
  return labels[getMeasurementStatus(measurement)];
}

// Returns a copy of the project with the matching measurement replaced.
export function withMeasurement(project, updatedMeasurement) {
  const copy = cloneJson(project);
  copy.measurements = (copy.measurements || []).map((item) => (
    item.id === updatedMeasurement.id ? cloneJson(updatedMeasurement) : item
  ));
  return copy;
}

// "Casa" -> "Casa (copia)", "Casa (copia 2)"... skipping names already in use.
export function copyName(base, existingNames = []) {
  const root = String(base || '').replace(/\s+\(copia(?: \d+)?\)$/i, '').trim() || 'Elemento';
  const taken = new Set(existingNames);
  let candidate = `${root} (copia)`;
  let index = 2;
  while (taken.has(candidate)) {
    candidate = `${root} (copia ${index})`;
    index += 1;
  }
  return candidate;
}

// Copy of a measurement with a fresh id and " (copia)" title; keeps noteText,
// drawing, realized calculations and material line snapshots.
export function duplicateMeasurement(measurement, existingTitles = []) {
  const now = new Date().toISOString();
  const source = cloneJson(measurement);
  const baseTitle = isNonEmptyString(source.title) ? source.title : 'Medición';
  return createMeasurement({
    ...source,
    id: newMeasurementId(),
    title: copyName(baseTitle, existingTitles),
    createdAt: now,
    updatedAt: now,
  });
}

// Copy of a project with fresh project and measurement ids. The optional
// `profile` re-tags the copy (duplicate takes the active profile); without it
// the source project's profile is kept.
export function duplicateProject(project, existingNames = [], profile = undefined) {
  const now = new Date().toISOString();
  const source = cloneJson(project);
  const measurements = (source.measurements || []).map((item) => createMeasurement({
    ...item,
    id: newMeasurementId(),
    createdAt: now,
    updatedAt: now,
  }));
  const baseName = isNonEmptyString(source.name) ? source.name : 'Proyecto';
  return normalizeProject({
    ...source,
    ...(profile === undefined ? {} : { profile: normalizeProfileKey(profile) }),
    id: newProjectId(),
    name: copyName(baseName, existingNames),
    measurements,
    createdAt: now,
    updatedAt: now,
  });
}

// Safe route id: letters, digits, underscore and hyphen only.
export function isSafeId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
}

// Imported projects never overwrite existing ones: if the id is already in
// use (or is not route-safe), the project and its measurements get fresh ids.
// An imported project always belongs to the active profile passed by the
// caller ('' = OPEN profile when omitted); any profile stored in the file is
// ignored.
export function prepareImportedProject(imported, existingProjects = [], profile = OPEN_PROFILE) {
  const now = new Date().toISOString();
  const existingIds = new Set((existingProjects || []).map((item) => item.id));
  const copy = cloneJson(imported);
  if (!isSafeId(copy.id) || existingIds.has(copy.id)) {
    copy.id = newProjectId();
    copy.measurements = (copy.measurements || []).map((item) => ({
      ...item,
      id: newMeasurementId(),
      updatedAt: now,
    }));
  } else {
    copy.measurements = (copy.measurements || []).map((item) => (isSafeId(item.id)
      ? item
      : { ...item, id: newMeasurementId(), updatedAt: now }));
  }
  return normalizeProject({
    ...copy,
    profile: normalizeProfileKey(profile),
    createdAt: copy.createdAt || now,
    updatedAt: now,
  });
}
