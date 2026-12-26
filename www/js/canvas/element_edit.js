// Pure inspector field edits for the selected drawing element (Phase 2.4).
// Each edit receives the canonical value in feet (already parsed from the
// active unit system by the inspector) or the opening type, validates it,
// and returns { ok: true, element } with an updated copy of the element, or
// { ok: false, code, message } with a Spanish user-facing reason. No DOM, no
// storage: the tool controller applies the returned copy, refreshes overlays
// and commits it to the undo history and autosave.
//
// Fields by kind:
//   wall       length, height, thickness, faces (1 | 2)
//   shape line length
//   shape rect width, height, surface ('floor' | 'ceiling')
//   dimension  length (A-B), offset (signed perpendicular offset)
//   opening    width, height, sill, position (offset from wall.a to center),
//              type ('door' | 'window', applies the type defaults)
//   room       surface ('floor' | 'ceiling'); vertices are edited with handles
//   freehand   none
// Angles between walls are never stored: they are derived from geometry, so
// moving ends with handles or editing here recalculates them automatically.

import { toPoint } from './drawing_render.js';
import { roleLabel } from '../core/roles.js';
import { OPENING_DEFAULTS, nextElementName } from './tools.js';
import {
  roundOpeningOffset,
  validateOpeningPlacement,
  validateWallOpenings,
} from './openings.js';

const MIN_FEATURE_FT = 0.05;
const AUTO_OPENING_NAME = /^(Puerta|Ventana)\s+\d+$/;

const MESSAGES = Object.freeze({
  lengthZero: 'La longitud debe ser mayor que cero.',
  lengthShort: 'La longitud es demasiado corta.',
  heightZero: 'La altura debe ser mayor que cero.',
  heightShort: 'La altura es demasiado corta.',
  thicknessZero: 'El grosor debe ser mayor que cero.',
  widthZero: 'El ancho debe ser mayor que cero.',
  widthShort: 'El ancho es demasiado pequeño.',
  altoZero: 'El alto debe ser mayor que cero.',
  altoShort: 'El alto es demasiado pequeño.',
});

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function ok(element) {
  return { ok: true, element };
}

function fail(message, code = 'invalid') {
  return { ok: false, code, message };
}

function copyPoint(point) {
  return { x: point.x, y: point.y };
}

function pointsOf(element) {
  if (!isObject(element) || !Array.isArray(element.points)) return [];
  return element.points.map(toPoint).filter(Boolean);
}

function endsOf(element) {
  if (!isObject(element)) return null;
  const a = toPoint(element.a) || toPoint(element.start);
  const b = toPoint(element.b) || toPoint(element.end);
  return a && b ? { a, b } : null;
}

function setEnds(original, a, b) {
  const moved = { ...original, a: copyPoint(a), b: copyPoint(b) };
  if (!('a' in original) && 'start' in original) moved.start = copyPoint(a);
  if (!('b' in original) && 'end' in original) moved.end = copyPoint(b);
  return moved;
}

// Keeps the first point fixed and moves the second one along the current
// direction to the requested length. Returns the updated copy or null.
function lengthenSegment(original, length) {
  const ends = endsOf(original);
  if (!ends) return null;
  const current = Math.hypot(ends.b.x - ends.a.x, ends.b.y - ends.a.y);
  if (current < 1e-9) return null;
  const nextB = {
    x: ends.a.x + ((ends.b.x - ends.a.x) / current) * length,
    y: ends.a.y + ((ends.b.y - ends.a.y) / current) * length,
  };
  return setEnds(original, ends.a, nextB);
}

// Rejects non-finite, zero/negative and sub-feature values.
function checkPositive(value, { zero, short }) {
  if (!Number.isFinite(value) || value <= 0) return fail(MESSAGES[zero]);
  if (value < MIN_FEATURE_FT) return fail(MESSAGES[short]);
  return null;
}

// --- Per-kind editors -----------------------------------------------------------

function editWall(drawing, element, field, value) {
  if (field === 'length') {
    const invalid = checkPositive(value, { zero: 'lengthZero', short: 'lengthShort' });
    if (invalid) return invalid;
    const next = lengthenSegment(element, value);
    if (!next) return fail('La pared no tiene una dirección válida.');
    const check = validateWallOpenings(drawing, next);
    if (!check.ok) return fail(check.message, check.code);
    return ok(next);
  }
  if (field === 'height') {
    const invalid = checkPositive(value, { zero: 'heightZero', short: 'heightShort' });
    if (invalid) return invalid;
    return ok({ ...element, height: value });
  }
  if (field === 'thickness') {
    const invalid = checkPositive(value, { zero: 'thicknessZero', short: 'thicknessZero' });
    if (invalid) return invalid;
    return ok({ ...element, thickness: value });
  }
  if (field === 'faces') return editFaces(element, value);
  return fail('Este campo no se puede editar.');
}

function editFaces(element, value) {
  const faces = Number(value);
  if (faces !== 1 && faces !== 2) return fail('Elige 1 o 2 caras para la pared.');
  return ok({ ...element, faces });
}

function editSurface(element, value) {
  if (value !== 'floor' && value !== 'ceiling') {
    return fail(`Elige ${roleLabel('floor') || 'Piso'} o ${roleLabel('ceiling') || 'Techo'} como superficie.`);
  }
  return ok({ ...element, surface: value });
}

function editLine(element, field, value) {
  if (field !== 'length') return fail('Este campo no se puede editar.');
  const invalid = checkPositive(value, { zero: 'lengthZero', short: 'lengthShort' });
  if (invalid) return invalid;
  const points = pointsOf(element);
  if (points.length < 2) return fail('La línea no tiene una dirección válida.');
  const current = Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y);
  if (current < 1e-9) return fail('La línea no tiene una dirección válida.');
  const nextPoints = (Array.isArray(element.points) ? element.points : points).map((valuePoint) => {
    const point = toPoint(valuePoint);
    return point ? copyPoint(point) : valuePoint;
  });
  nextPoints[1] = {
    x: points[0].x + ((points[1].x - points[0].x) / current) * value,
    y: points[0].y + ((points[1].y - points[0].y) / current) * value,
  };
  return ok({ ...element, points: nextPoints });
}

function editRect(element, field, value) {
  if (field === 'surface') return editSurface(element, value);
  if (field !== 'width' && field !== 'height') return fail('Este campo no se puede editar.');
  const isWidth = field === 'width';
  const invalid = isWidth
    ? checkPositive(value, { zero: 'widthZero', short: 'widthShort' })
    : checkPositive(value, { zero: 'altoZero', short: 'altoShort' });
  if (invalid) return invalid;
  const points = pointsOf(element);
  if (points.length !== 2) return fail('El rectángulo no tiene una geometría válida.');
  const first = copyPoint(points[0]);
  const second = copyPoint(points[1]);
  if (isWidth) {
    const sign = second.x >= first.x ? 1 : -1;
    second.x = first.x + sign * value;
  } else {
    const sign = second.y >= first.y ? 1 : -1;
    second.y = first.y + sign * value;
  }
  return ok({ ...element, points: [first, second] });
}

function editDimension(element, field, value) {
  if (field === 'length') {
    const invalid = checkPositive(value, { zero: 'lengthZero', short: 'lengthShort' });
    if (invalid) return invalid;
    const next = lengthenSegment(element, value);
    if (!next) return fail('La cota no tiene una dirección válida.');
    return ok(next);
  }
  if (field === 'offset') {
    if (!Number.isFinite(value)) return fail('El desplazamiento no es un número válido.');
    return ok({ ...element, offset: roundOpeningOffset(value) });
  }
  return fail('Este campo no se puede editar.');
}

function editOpening(drawing, element, field, value) {
  if (field === 'type') {
    if (value !== 'door' && value !== 'window') return fail('Tipo de vano no válido.');
    if (element.type === value) return ok(element);
    const defaults = OPENING_DEFAULTS[value];
    const candidate = {
      ...element,
      type: value,
      width: defaults.width,
      height: defaults.height,
      sill: defaults.sill,
    };
    const check = validateOpeningPlacement(drawing, candidate, { ignoreId: element.id });
    if (!check.ok) return fail(check.message, check.code);
    // Auto-generated names follow the opening type; custom names are kept.
    const currentName = typeof element.name === 'string' ? element.name.trim() : '';
    if (AUTO_OPENING_NAME.test(currentName)) {
      candidate.name = nextElementName(drawing, 'opening', value);
    }
    return ok(candidate);
  }
  if (field === 'width') {
    const invalid = checkPositive(value, { zero: 'widthZero', short: 'widthShort' });
    if (invalid) return invalid;
    const candidate = { ...element, width: value };
    const check = validateOpeningPlacement(drawing, candidate, { ignoreId: element.id });
    if (!check.ok) return fail(check.message, check.code);
    return ok(candidate);
  }
  if (field === 'height') {
    const invalid = checkPositive(value, { zero: 'heightZero', short: 'altoShort' });
    if (invalid) return invalid;
    return ok({ ...element, height: value });
  }
  if (field === 'sill') {
    if (!Number.isFinite(value)) return fail('El antepecho no es un número válido.');
    if (value < 0) return fail('El antepecho no puede ser negativo.');
    return ok({ ...element, sill: roundOpeningOffset(value) });
  }
  if (field === 'position') {
    if (!Number.isFinite(value)) return fail('La posición no es un número válido.');
    const candidate = { ...element, offset: roundOpeningOffset(value) };
    const check = validateOpeningPlacement(drawing, candidate, { ignoreId: element.id });
    if (!check.ok) return fail(check.message, check.code);
    return ok(candidate);
  }
  return fail('Este campo no se puede editar.');
}

// Applies one inspector edit to an element copy. kind is the model kind
// (room | wall | opening | dimension | shape); the shape subtype comes from
// element.type. Never mutates `element` or `drawing`.
export function applyFieldEdit(drawing, kind, element, field, value) {
  if (!isObject(element)) return fail('El elemento ya no está disponible.');
  if (kind === 'wall') return editWall(drawing, element, field, value);
  if (kind === 'dimension') return editDimension(element, field, value);
  if (kind === 'opening') return editOpening(drawing, element, field, value);
  if (kind === 'room') {
    if (field === 'surface') return editSurface(element, value);
    return fail('Este campo no se puede editar.');
  }
  if (kind === 'shape') {
    const type = element.type || 'polyline';
    if (type === 'line') return editLine(element, field, value);
    if (type === 'rect') return editRect(element, field, value);
    return fail('Este elemento no tiene medidas editables.');
  }
  return fail('Este elemento no tiene medidas editables.');
}
