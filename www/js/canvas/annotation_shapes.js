// Annotation shapes for the 2D canvas: arrows, ellipses, dotted lines,
// inspection stamps and freehand ink. Pure data and math in world feet (x
// right, y down): no DOM, no canvas and no storage access.
//
// Annotation shapes (entries of drawing.shapes, all type:'annotation'):
//   ink     { id, type, subtype:'ink', color, width, points:[{x,y,p}] }
//   arrow   { id, type, subtype:'arrow', color, width, a:{x,y}, b:{x,y} }
//   ellipse { id, type, subtype:'ellipse', color, width, a:{x,y}, b:{x,y} }
//           a/b are the min/max corners of the drag box
//   dotted  { id, type, subtype:'dotted', color, width, points:[{x,y}, ...] }
//   stamp   { id, type, subtype:'stamp', symbolId, x, y, size }
//           size = stamp side in feet (0.3..5, default 1)
//
// Main API:
//   createArrow / createEllipse / createDottedLine / createStamp
//   normalizeAnnotationShape(shape)
//   translateAnnotationShape(shape, dx, dy)   immutable moved copy
//   annotationBounds(shape)                  {minX,minY,maxX,maxY} | null
//   hitAnnotation(shape, point, toleranceFt)  boolean
//   isAnnotationShape(shape)

import { inkBounds, normalizeInkShape } from './ink_stroke.js';
import { getAnnotationSymbol } from '../data/annotation_symbols.js';

const DEFAULT_WIDTH_FT = 0.12;
const DEFAULT_COLOR = '#000000';
const DEFAULT_STAMP_SIZE_FT = 1;
const MIN_STAMP_SIZE_FT = 0.3;
const MAX_STAMP_SIZE_FT = 5;
const DEFAULT_HIT_TOLERANCE_FT = 0.15;
const EPSILON = 1e-9;

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// Accept real numbers and non-empty numeric strings (data comes back from
// JSON storage); anything else (null, booleans, objects) is invalid.
function finiteNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  return null;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function sanitizeId(id) {
  return typeof id === 'string' && id.trim() ? id.trim() : null;
}

function sanitizePoint(value) {
  if (!isObject(value)) return null;
  const x = finiteNumber(value.x);
  const y = finiteNumber(value.y);
  return x === null || y === null ? null : { x, y };
}

// Valid points only, dropping consecutive duplicates (zero-length segments).
function sanitizePoints(points) {
  if (!Array.isArray(points)) return [];
  const result = [];
  for (const point of points) {
    const clean = sanitizePoint(point);
    if (!clean) continue;
    const last = result[result.length - 1];
    if (last && last.x === clean.x && last.y === clean.y) continue;
    result.push(clean);
  }
  return result;
}

function normalizeWidth(width) {
  if (width === undefined || width === null || width === '') return DEFAULT_WIDTH_FT;
  const value = finiteNumber(width);
  return value !== null && value > 0 ? value : null;
}

function normalizeColor(color) {
  return typeof color === 'string' && color.trim() ? color.trim() : DEFAULT_COLOR;
}

function distancePointToSegment(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSq;
  const clamped = Math.min(1, Math.max(0, t));
  return Math.hypot(point.x - (start.x + clamped * dx), point.y - (start.y + clamped * dy));
}

function distancePointToPolyline(point, points) {
  if (!Array.isArray(points) || points.length === 0) return Infinity;
  if (points.length === 1) return Math.hypot(point.x - points[0].x, point.y - points[0].y);
  let minimum = Infinity;
  for (let i = 0; i < points.length - 1; i += 1) {
    const distance = distancePointToSegment(point, points[i], points[i + 1]);
    if (distance < minimum) minimum = distance;
  }
  return minimum;
}

function boundsOfPoints(points) {
  if (!Array.isArray(points) || points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  return { minX, minY, maxX, maxY };
}

// Ellipse hit test: inside (or on the border) counts, and points just outside
// the border within the tolerance also count.
function hitEllipse(shape, point, tolerance) {
  const minX = shape.a.x;
  const minY = shape.a.y;
  const maxX = shape.b.x;
  const maxY = shape.b.y;
  const rx = (maxX - minX) / 2;
  const ry = (maxY - minY) / 2;
  if (rx <= EPSILON || ry <= EPSILON) return false;
  const cx = minX + rx;
  const cy = minY + ry;
  const u = (point.x - cx) / rx;
  const v = (point.y - cy) / ry;
  if (u * u + v * v <= 1) return true;
  const radius = Math.hypot(u, v);
  if (radius === 0) return Math.min(rx, ry) <= tolerance;
  const edgeX = cx + (u / radius) * rx;
  const edgeY = cy + (v / radius) * ry;
  return Math.hypot(point.x - edgeX, point.y - edgeY) <= tolerance;
}

export function createArrow({ id, color, width, a, b } = {}) {
  const cleanId = sanitizeId(id);
  const start = sanitizePoint(a);
  const end = sanitizePoint(b);
  if (!cleanId || !start || !end) return null;
  if (Math.hypot(end.x - start.x, end.y - start.y) <= EPSILON) return null;
  const cleanWidth = normalizeWidth(width);
  if (cleanWidth === null) return null;
  return {
    id: cleanId,
    type: 'annotation',
    subtype: 'arrow',
    color: normalizeColor(color),
    width: cleanWidth,
    a: start,
    b: end,
  };
}

// The drag box is normalized so a is the min corner and b the max corner.
export function createEllipse({ id, color, width, a, b } = {}) {
  const cleanId = sanitizeId(id);
  const first = sanitizePoint(a);
  const second = sanitizePoint(b);
  if (!cleanId || !first || !second) return null;
  const minX = Math.min(first.x, second.x);
  const minY = Math.min(first.y, second.y);
  const maxX = Math.max(first.x, second.x);
  const maxY = Math.max(first.y, second.y);
  if (maxX - minX <= EPSILON || maxY - minY <= EPSILON) return null;
  const cleanWidth = normalizeWidth(width);
  if (cleanWidth === null) return null;
  return {
    id: cleanId,
    type: 'annotation',
    subtype: 'ellipse',
    color: normalizeColor(color),
    width: cleanWidth,
    a: { x: minX, y: minY },
    b: { x: maxX, y: maxY },
  };
}

export function createDottedLine({ id, color, width, points } = {}) {
  const cleanId = sanitizeId(id);
  const cleanPoints = sanitizePoints(points);
  if (!cleanId || cleanPoints.length < 2) return null;
  const cleanWidth = normalizeWidth(width);
  if (cleanWidth === null) return null;
  return {
    id: cleanId,
    type: 'annotation',
    subtype: 'dotted',
    color: normalizeColor(color),
    width: cleanWidth,
    points: cleanPoints,
  };
}

// Stamps are symbols placed at a world point; size (side in feet) is clamped
// to 0.3..5 and defaults to 1 when missing or not a number.
export function createStamp({ id, symbolId, x, y, size } = {}) {
  const cleanId = sanitizeId(id);
  const symbol = getAnnotationSymbol(symbolId);
  if (!cleanId || !symbol) return null;
  const px = finiteNumber(x);
  const py = finiteNumber(y);
  if (px === null || py === null) return null;
  const rawSize = finiteNumber(size);
  const cleanSize =
    rawSize === null ? DEFAULT_STAMP_SIZE_FT : clamp(rawSize, MIN_STAMP_SIZE_FT, MAX_STAMP_SIZE_FT);
  return {
    id: cleanId,
    type: 'annotation',
    subtype: 'stamp',
    symbolId: symbol.id,
    x: px,
    y: py,
    size: cleanSize,
  };
}

// Normalize any annotation subtype (ink delegates to ink_stroke.js).
export function normalizeAnnotationShape(shape) {
  if (!isObject(shape)) return null;
  if (shape.type !== undefined && shape.type !== 'annotation') return null;
  switch (shape.subtype) {
    case 'ink':
      return normalizeInkShape(shape);
    case 'arrow':
      return createArrow(shape);
    case 'ellipse':
      return createEllipse(shape);
    case 'dotted':
      return createDottedLine(shape);
    case 'stamp':
      return createStamp(shape);
    default:
      return null;
  }
}

// Immutable copy moved by (dx, dy) in world feet.
export function translateAnnotationShape(shape, dx, dy) {
  const normalized = normalizeAnnotationShape(shape);
  if (!normalized) return null;
  const deltaX = finiteNumber(dx);
  const deltaY = finiteNumber(dy);
  if (deltaX === null || deltaY === null) return null;
  const movePoint = (point) => ({ ...point, x: point.x + deltaX, y: point.y + deltaY });
  switch (normalized.subtype) {
    case 'ink':
    case 'dotted':
      return { ...normalized, points: normalized.points.map(movePoint) };
    case 'arrow':
    case 'ellipse':
      return { ...normalized, a: movePoint(normalized.a), b: movePoint(normalized.b) };
    case 'stamp':
      return { ...normalized, x: normalized.x + deltaX, y: normalized.y + deltaY };
    default:
      return null;
  }
}

export function annotationBounds(shape) {
  const normalized = normalizeAnnotationShape(shape);
  if (!normalized) return null;
  switch (normalized.subtype) {
    case 'ink':
      return inkBounds(normalized.points);
    case 'arrow':
    case 'ellipse':
      return boundsOfPoints([normalized.a, normalized.b]);
    case 'dotted':
      return boundsOfPoints(normalized.points);
    case 'stamp': {
      const half = normalized.size / 2;
      return {
        minX: normalized.x - half,
        minY: normalized.y - half,
        maxX: normalized.x + half,
        maxY: normalized.y + half,
      };
    }
    default:
      return null;
  }
}

// Hit test in world feet. Line shapes use the point-segment distance against
// the tolerance, the ellipse counts its interior, the stamp uses its box and
// ink adds half its stroke width.
export function hitAnnotation(shape, point, toleranceFt = DEFAULT_HIT_TOLERANCE_FT) {
  const normalized = normalizeAnnotationShape(shape);
  const target = sanitizePoint(point);
  if (!normalized || !target) return false;
  const rawTolerance = finiteNumber(toleranceFt);
  const tolerance = rawTolerance !== null && rawTolerance >= 0 ? rawTolerance : DEFAULT_HIT_TOLERANCE_FT;
  switch (normalized.subtype) {
    case 'ink':
      return distancePointToPolyline(target, normalized.points) <= normalized.width / 2 + tolerance;
    case 'arrow':
      return distancePointToSegment(target, normalized.a, normalized.b) <= tolerance;
    case 'dotted':
      return distancePointToPolyline(target, normalized.points) <= tolerance;
    case 'ellipse':
      return hitEllipse(normalized, target, tolerance);
    case 'stamp': {
      const half = normalized.size / 2 + tolerance;
      return Math.abs(target.x - normalized.x) <= half && Math.abs(target.y - normalized.y) <= half;
    }
    default:
      return false;
  }
}

export function isAnnotationShape(shape) {
  return Boolean(shape) && typeof shape === 'object' && shape.type === 'annotation';
}
