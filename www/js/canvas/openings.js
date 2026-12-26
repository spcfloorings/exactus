// Opening placement geometry and validation for the 2D editor (Phase 2.3).
// Pure math in world feet (x right, y down): no DOM, no storage, no painting.
// An opening is anchored to a wall by wallId; its offset is the distance in
// feet from wall.a to the opening center measured along the wall, so moving
// the wall later carries its openings with it.
//
// Placement: the opening centers on the perpendicular projection of the touch
// point onto the nearest wall centerline (a point counts as "near" a wall when
// it lands inside the wall band plus toleranceFt). The offset is rounded to
// 0.001 ft. A placement is valid when the opening fits inside the wall (does
// not stick out of its ends) and does not overlap another opening of the same
// wall. No grid snap is applied: the opening follows the real wall.

import { buildWallMap, toPoint } from './drawing_render.js';
import { DEFAULT_OPENING_TYPE, OPENING_DEFAULTS } from './tools.js';

export const OPENING_HIT_TOLERANCE_PX = 18;
export const OPENING_TYPE_IDS = Object.freeze(['door', 'window']);
export const OPENING_NO_WALL_MESSAGE = 'Toca una pared para colocar el vano.';
export const OPENING_MESSAGES = Object.freeze({
  ok: '',
  'no-wall': OPENING_NO_WALL_MESSAGE,
  'too-short': 'La pared es demasiado corta para este vano.',
  'out-of-bounds': 'El vano no cabe ahí: se sale del extremo de la pared.',
  overlap: 'El vano se solapa con otro vano de esta pared.',
});

const DEFAULT_THICKNESS_FT = 0.5;
const DEFAULT_OPENING_WIDTH_FT = 3;
const OFFSET_PRECISION = 1000;
const EPSILON = 1e-6;

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function wallEnds(wall) {
  if (!isObject(wall)) return null;
  const a = toPoint(wall.a) || toPoint(wall.start);
  const b = toPoint(wall.b) || toPoint(wall.end);
  return a && b ? { a, b } : null;
}

function wallThicknessOf(wall) {
  const value = Number(wall && wall.thickness);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_THICKNESS_FT;
}

// 'window' stays 'window'; anything else falls back to the default type (door).
export function normalizeOpeningType(type) {
  return type === 'window' ? 'window' : DEFAULT_OPENING_TYPE;
}

// Nearest wall whose band (thickness / 2 + toleranceFt) contains point.
// Returns { wall, offset, distance, point, wallLength } or null.
export function nearestWall(drawing, point, toleranceFt = 0) {
  const p = toPoint(point);
  if (!p || !isObject(drawing) || !Array.isArray(drawing.walls)) return null;
  const tolerance = Number.isFinite(toleranceFt) && toleranceFt > 0 ? toleranceFt : 0;
  let best = null;
  for (const wall of drawing.walls) {
    if (!isObject(wall) || typeof wall.id !== 'string' || !wall.id) continue;
    const ends = wallEnds(wall);
    if (!ends) continue;
    const dx = ends.b.x - ends.a.x;
    const dy = ends.b.y - ends.a.y;
    const lengthSq = dx * dx + dy * dy;
    if (lengthSq <= 1e-12) continue;
    const wallLength = Math.sqrt(lengthSq);
    const tRaw = ((p.x - ends.a.x) * dx + (p.y - ends.a.y) * dy) / lengthSq;
    const t = Math.max(0, Math.min(1, tRaw));
    const projected = { x: ends.a.x + dx * t, y: ends.a.y + dy * t };
    const distance = Math.hypot(p.x - projected.x, p.y - projected.y);
    if (distance > wallThicknessOf(wall) / 2 + tolerance + EPSILON) continue;
    if (!best || distance < best.distance) {
      best = { wall, offset: t * wallLength, distance, point: projected, wallLength };
    }
  }
  return best;
}

// Placement preview/description for a new opening of `type` at `point`:
// null when no wall is near; otherwise { element, valid, code, message, point }.
export function computeOpeningPlacement(drawing, type, point, toleranceFt = 0) {
  const hit = nearestWall(drawing, point, toleranceFt);
  if (!hit) return null;
  const openingType = normalizeOpeningType(type);
  const defaults = OPENING_DEFAULTS[openingType];
  const rounded = Math.round(hit.offset * OFFSET_PRECISION) / OFFSET_PRECISION;
  const offset = Math.max(0, Math.min(hit.wallLength, rounded));
  const element = {
    wallId: hit.wall.id,
    type: openingType,
    offset,
    width: defaults.width,
    height: defaults.height,
    sill: defaults.sill,
  };
  const check = validateOpeningPlacement(drawing, element);
  return { element, valid: check.ok, code: check.code, message: check.message, point: hit.point };
}

// Checks that an opening (new or edited) stays inside its wall and does not
// overlap another opening on that wall. Returns { ok, code, message }.
export function validateOpeningPlacement(drawing, candidate, { ignoreId = null } = {}) {
  const fail = (code) => ({ ok: false, code, message: OPENING_MESSAGES[code] || '' });
  if (!isObject(candidate) || !isObject(drawing)) return fail('no-wall');
  const wallId = candidate.wallId || candidate.wall;
  if (!wallId) return fail('no-wall');
  const wall = buildWallMap(drawing).get(wallId);
  if (!wall) return fail('no-wall');
  const ends = wallEnds(wall);
  if (!ends) return fail('no-wall');
  const wallLength = Math.hypot(ends.b.x - ends.a.x, ends.b.y - ends.a.y);
  if (wallLength <= EPSILON) return fail('no-wall');
  const width = Number(candidate.width);
  if (!Number.isFinite(width) || width <= 0) return fail('too-short');
  if (width > wallLength + EPSILON) return fail('too-short');
  const offset = candidate.offset === undefined || candidate.offset === null
    ? NaN
    : Number(candidate.offset);
  if (!Number.isFinite(offset)) return fail('out-of-bounds');
  const start = offset - width / 2;
  const end = offset + width / 2;
  if (start < -EPSILON || end > wallLength + EPSILON) return fail('out-of-bounds');

  const openings = Array.isArray(drawing.openings) ? drawing.openings : [];
  for (const other of openings) {
    if (!isObject(other)) continue;
    if (ignoreId && other.id === ignoreId) continue;
    if ((other.wallId || other.wall) !== wall.id) continue;
    const otherWidthValue = Number(other.width);
    const otherWidth = Number.isFinite(otherWidthValue) && otherWidthValue > 0
      ? otherWidthValue
      : DEFAULT_OPENING_WIDTH_FT;
    const otherOffsetValue = other.offset === undefined || other.offset === null
      ? NaN
      : Number(other.offset);
    const otherOffset = Number.isFinite(otherOffsetValue) ? otherOffsetValue : wallLength / 2;
    const otherStart = otherOffset - otherWidth / 2;
    const otherEnd = otherOffset + otherWidth / 2;
    if (start < otherEnd - EPSILON && end > otherStart + EPSILON) return fail('overlap');
  }
  return { ok: true, code: 'ok', message: '' };
}

// --- Helpers shared with Phase 2.4 editing (handles, inspector) ----------------

function roundToOffsetPrecision(value) {
  const rounded = Math.round(value * OFFSET_PRECISION) / OFFSET_PRECISION;
  return Object.is(rounded, -0) ? 0 : rounded;
}

// Rounds an along-wall distance (ft) to the stored 0.001 ft precision.
export function roundOpeningOffset(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return NaN;
  return roundToOffsetPrecision(number);
}

// Projects a world point onto a wall centerline. The along-wall offset is
// clamped to [0, wallLength]; returns { offset, point, distance, wallLength }
// or null when the wall has no valid geometry.
export function projectOnWall(wall, point) {
  const p = toPoint(point);
  const ends = wallEnds(wall);
  if (!p || !ends) return null;
  const dx = ends.b.x - ends.a.x;
  const dy = ends.b.y - ends.a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq <= 1e-12) return null;
  const wallLength = Math.sqrt(lengthSq);
  const tRaw = ((p.x - ends.a.x) * dx + (p.y - ends.a.y) * dy) / lengthSq;
  const t = Math.max(0, Math.min(1, tRaw));
  const projected = { x: ends.a.x + dx * t, y: ends.a.y + dy * t };
  return {
    offset: t * wallLength,
    point: projected,
    distance: Math.hypot(p.x - projected.x, p.y - projected.y),
    wallLength,
  };
}

// Validates that every opening attached to candidateWall still fits inside
// the candidate wall length. Used while dragging a wall endpoint and when
// editing a wall length in the inspector, so anchored openings are never
// left outside the wall. Returns { ok, code, message, openingId? }.
export function validateWallOpenings(drawing, candidateWall) {
  if (!isObject(candidateWall) || !isObject(drawing)) return { ok: true, code: 'ok', message: '' };
  const wallId = candidateWall.id;
  const ends = wallEnds(candidateWall);
  if (!ends) return { ok: false, code: 'no-wall', message: OPENING_MESSAGES['no-wall'], openingId: null };
  const wallLength = Math.hypot(ends.b.x - ends.a.x, ends.b.y - ends.a.y);
  const openings = Array.isArray(drawing.openings) ? drawing.openings : [];
  for (const opening of openings) {
    if (!isObject(opening) || (opening.wallId || opening.wall) !== wallId) continue;
    const widthValue = Number(opening.width);
    const width = Number.isFinite(widthValue) && widthValue > 0 ? widthValue : DEFAULT_OPENING_WIDTH_FT;
    const offsetValue = opening.offset === undefined || opening.offset === null ? NaN : Number(opening.offset);
    const offset = Number.isFinite(offsetValue) ? offsetValue : wallLength / 2;
    const label = typeof opening.name === 'string' && opening.name.trim() ? opening.name.trim() : 'Vano';
    if (wallLength <= EPSILON || width > wallLength + EPSILON) {
      return {
        ok: false,
        code: 'too-short',
        message: `La pared es demasiado corta para «${label}».`,
        openingId: opening.id,
      };
    }
    if (offset - width / 2 < -EPSILON || offset + width / 2 > wallLength + EPSILON) {
      return {
        ok: false,
        code: 'out-of-bounds',
        message: `«${label}» quedaría fuera de la pared.`,
        openingId: opening.id,
      };
    }
  }
  return { ok: true, code: 'ok', message: '', openingId: null };
}
