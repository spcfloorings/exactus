// Pure payload builder for the optional Google Sheet backup/sync (Exactus ->
// master Apps Script Web App). No DOM, no storage, no network and no global
// state; every function tolerates missing or malformed data.
//
// Shape expected by apps_script/codigo.gs (POST body, JSON):
//   {
//     token: "<sheetSyncToken>",
//     action: "enviar",
//     usuario: "<profile username>",
//     pin: "<4-digit PIN of the active account session>",
//     project: {
//       idProyecto, nombre, cliente, direccion, descripcion, fecha, estado
//     },
//     measurements: [
//       { medicion, tipo, notas, calculos, materiales, costos, fecha }
//     ]
//   }
// Project fields become one "Proyectos" row (upsert by IDPROYECTO, or by Nombre
// when IDPROYECTO is blank); every measurement becomes one "Mediciones" row
// (replace the rows of the project; blank IDPROYECTO is allowed).
// calculos, materiales and costos are compact JSON strings (readable in the
// cell) built from the normalized project model:
//   calculos   = {"dibujo":[{id,label,kind,total,role,texto,disponible}],
//                 "manuales":[{name,kind,total,role}]}
//   materiales = [{nombre,cantidadExacta,compra,unidad,precio,monto,
//                  rinde?,diferencia?,extraPct?}]  (precio/monto null = sin cotizar)
//   costos     = {moneda,subtotal,total,lineas,conPrecio,sinCotizar,parcial}
// Canonical units are kept for numbers (ft, sq ft, cu ft, EA, lb; USD money)
// and the formatted "texto" mirrors the project unit system.

import { MODE_LABELS } from '../core/model.js';
import { getUnitSystem } from '../core/units.js';
import {
  evaluateCalculation,
  formatCalculationValue,
  normalizeCalculations,
} from '../calc/calculations.js';
import { evaluateManualCalc, normalizeManualCalcs } from '../calc/manual_calcs.js';
import {
  computeLineSubtotal,
  normalizeUnitPrice,
  summarizeMaterialLines,
} from '../calc/costs.js';
import { computePurchaseDetail } from '../calc/purchase_detail.js';

const CURRENCY = 'USD';

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function text(value) {
  return typeof value === 'string' ? value : '';
}

function trimmed(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function roundTo(value, decimals) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  const factor = 10 ** decimals;
  return Math.round((number + (number >= 0 ? Number.EPSILON : -Number.EPSILON)) * factor) / factor;
}

function round2(value) {
  return roundTo(value, 2);
}

function round4(value) {
  return roundTo(value, 4);
}

// Strict calendar check for YYYY-MM-DD.
function isIsoDate(textValue) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(textValue);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

// Accepts 'YYYY-MM-DD', ISO timestamps ('YYYY-MM-DDTHH:mm...') or any
// parseable date string and returns 'YYYY-MM-DD' ('' when not parseable).
export function toIsoDay(value) {
  if (typeof value !== 'string') return '';
  const trimmedValue = value.trim();
  if (!trimmedValue) return '';
  // Explicit calendar days (with or without time) never roll over to another
  // day: an invalid day such as 2026-02-30 is rejected instead of parsed.
  const direct = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/.exec(trimmedValue);
  if (direct) {
    const day = `${direct[1]}-${direct[2]}-${direct[3]}`;
    return isIsoDate(day) ? day : '';
  }
  const parsed = new Date(trimmedValue);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().slice(0, 10);
}

// Project date: the project date field when valid, else updatedAt/createdAt
// (ISO YYYY-MM-DD), else ''.
export function resolveProjectDate(project) {
  const source = isObject(project) ? project : {};
  return toIsoDay(source.date) || toIsoDay(source.updatedAt) || toIsoDay(source.createdAt) || '';
}

function resolveMeasurementDate(measurement, fallbackDate) {
  const source = isObject(measurement) ? measurement : {};
  return toIsoDay(source.date)
    || toIsoDay(source.updatedAt)
    || toIsoDay(source.createdAt)
    || fallbackDate
    || '';
}

// Spanish label of the measurement mode ("Notas y Cálculo" / "Plano + Cálculos").
// The payload is built from the normalized project model, so only those two
// modes exist; anything else yields '' instead of inventing a label.
export function sheetModeLabel(mode) {
  if (mode === 'note') return MODE_LABELS.note;
  if (mode === 'measured') return MODE_LABELS.measured;
  return '';
}

function safeEvaluateDrawing(calcId, drawing) {
  try {
    return evaluateCalculation(calcId, isObject(drawing) ? drawing : {});
  } catch (err) {
    return { calcId, label: calcId, kind: 'count', total: null, hasTotal: false, available: false, role: null };
  }
}

// Builds the "calculos" cell: realized drawing calculations + manual
// calculations of a note. Returns a compact JSON string.
export function buildCalculosCell(measurement, unitSystem) {
  const source = isObject(measurement) ? measurement : {};
  const mode = source.mode === 'note' ? 'note' : 'measured';
  const drawing = isObject(source.drawing) ? source.drawing : {};
  const dibujo = [];
  const manuales = [];

  if (mode === 'measured') {
    for (const entry of normalizeCalculations(source.calculations)) {
      const evaluation = safeEvaluateDrawing(entry.calcId, drawing);
      const available = evaluation.available === true;
      const hasTotal = available && evaluation.hasTotal === true && Number.isFinite(evaluation.total);
      let texto = '—';
      if (available) texto = hasTotal ? formatCalculationValue(evaluation.kind, evaluation.total, unitSystem) : 'Sin suma';
      dibujo.push({
        id: entry.calcId,
        label: evaluation.label || entry.calcId,
        kind: evaluation.kind,
        total: hasTotal ? round4(evaluation.total) : null,
        role: evaluation.role || '',
        texto,
        disponible: available,
      });
    }
  } else {
    for (const calc of normalizeManualCalcs(source.manualCalcs)) {
      const evaluation = evaluateManualCalc(calc);
      if (!evaluation.available) continue;
      manuales.push({
        name: evaluation.label || calc.name,
        kind: evaluation.kind,
        total: round4(evaluation.total),
        role: evaluation.role || '',
      });
    }
  }

  return JSON.stringify({ dibujo, manuales });
}

// Map calcId -> { kind, baseTotal } for the measurement (drawing
// calculations in 'measured', manual calculations in 'note').
function buildBaseMap(measurement, unitSystem) {
  const source = isObject(measurement) ? measurement : {};
  const map = new Map();
  if (source.mode === 'note') {
    for (const calc of normalizeManualCalcs(source.manualCalcs)) {
      const evaluation = evaluateManualCalc(calc);
      if (!evaluation.available) continue;
      map.set(calc.id, { kind: evaluation.kind, baseTotal: evaluation.total });
    }
  } else {
    const drawing = isObject(source.drawing) ? source.drawing : {};
    for (const entry of normalizeCalculations(source.calculations)) {
      const evaluation = safeEvaluateDrawing(entry.calcId, drawing);
      if (!evaluation.available) continue;
      map.set(entry.calcId, {
        kind: evaluation.kind,
        baseTotal: evaluation.hasTotal === true && Number.isFinite(evaluation.total) ? evaluation.total : null,
      });
    }
  }
  return map;
}

// Builds the "materiales" cell: compact JSON array with one entry per
// material line (exact quantity, rounded purchase, price, amount and the
// purchase detail yield/difference/% extra when available). Returns '[]'
// when the measurement has no lines.
export function buildMaterialesCell(measurement, unitSystem) {
  const source = isObject(measurement) ? measurement : {};
  const lines = (Array.isArray(source.materialLines) ? source.materialLines : []).filter(isObject);
  const bases = buildBaseMap(source, unitSystem);
  const result = [];
  for (const line of lines) {
    const base = bases.get(line.calcId) || null;
    const detail = computePurchaseDetail({
      line,
      baseTotal: base ? base.baseTotal : null,
      kind: base ? base.kind : null,
      unitSystem,
    });
    const entry = {
      nombre: trimmed(line.name) || 'Material',
      cantidadExacta: round4(line.exact) ?? 0,
      compra: round4(line.purchase) ?? 0,
      unidad: trimmed(line.unit) || '',
      precio: normalizeUnitPrice(line.unitPrice),
      monto: computeLineSubtotal(line.purchase, line.unitPrice),
    };
    if (detail.purchaseYield !== null && Number.isFinite(detail.purchaseYield)) {
      entry.rinde = round4(detail.purchaseYield);
    }
    if (detail.difference !== null && Number.isFinite(detail.difference)) {
      entry.diferencia = round4(detail.difference);
    }
    if (detail.extraPct !== null && Number.isFinite(detail.extraPct)) {
      entry.extraPct = round2(detail.extraPct);
    }
    result.push(entry);
  }
  return JSON.stringify(result);
}

// Builds the "costos" cell: measurement cost summary (priced line subtotal;
// labor/tax are project-level and not included here). Compact JSON string.
export function buildCostosCell(measurement) {
  const source = isObject(measurement) ? measurement : {};
  const summary = summarizeMaterialLines(source.materialLines);
  return JSON.stringify({
    moneda: CURRENCY,
    subtotal: summary.subtotalMateriales,
    total: summary.subtotalMateriales,
    lineas: summary.lineCount,
    conPrecio: summary.pricedCount,
    sinCotizar: summary.unpricedCount,
    parcial: summary.isPartial,
  });
}

// One "Mediciones" row as plain strings.
export function sheetMeasurementPayload(measurement, project = {}) {
  const source = isObject(measurement) ? measurement : {};
  const projectDate = resolveProjectDate(project);
  const unitSystem = getUnitSystem(isObject(project) ? project.unitSystem : null).id;
  return {
    medicion: trimmed(source.title) || 'Medición sin título',
    tipo: sheetModeLabel(source.mode),
    notas: text(source.noteText),
    calculos: buildCalculosCell(source, unitSystem),
    materiales: buildMaterialesCell(source, unitSystem),
    costos: buildCostosCell(source),
    fecha: resolveMeasurementDate(source, projectDate),
  };
}

// Project fields for the "Proyectos" row.
export function sheetProjectPayload(project) {
  const source = isObject(project) ? project : {};
  // 'estado' is optional and only sent when the project actually carries it.
  const estado = typeof source.estado === 'string' ? source.estado.trim() : '';
  return {
    idProyecto: trimmed(source.idProyecto),
    nombre: trimmed(source.name),
    cliente: trimmed(source.client),
    direccion: trimmed(source.address),
    descripcion: text(source.description),
    fecha: resolveProjectDate(source),
    estado,
  };
}

// Project + measurements WITHOUT the token (what the offline queue persists;
// the token is merged at send time so it never needs to live inside jobs).
export function buildSheetContent(project) {
  const source = isObject(project) ? project : {};
  const measurements = Array.isArray(source.measurements) ? source.measurements : [];
  return {
    project: sheetProjectPayload(source),
    measurements: measurements.map((item) => sheetMeasurementPayload(item, source)),
  };
}

// Complete POST body for the master Web App "enviar" action:
//   { token, action:'enviar', usuario, pin, project, measurements }
// The sheet data cells (project/measurements) never include the PIN or the
// device-local project profile. The token is merged at send time.
export function buildSheetEnvioPayload(content, token = '', credentials = {}) {
  const source = isObject(content) ? content : {};
  const creds = isObject(credentials) ? credentials : {};
  return {
    token: trimmed(token),
    action: 'enviar',
    usuario: trimmed(creds.usuario),
    pin: trimmed(creds.pin),
    project: isObject(source.project) ? source.project : {},
    measurements: Array.isArray(source.measurements) ? source.measurements : [],
  };
}

// Complete POST body from a project model: credentials = { usuario, pin }.
export function buildSheetPayload(project, token = '', credentials = {}) {
  return buildSheetEnvioPayload(buildSheetContent(project), token, credentials);
}

// Short readable summary of the measurements of a payload (for UI messages).
export function countSheetMeasurements(payload) {
  return isObject(payload) && Array.isArray(payload.measurements) ? payload.measurements.length : 0;
}
