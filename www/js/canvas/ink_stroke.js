// Freehand ink (pen/pencil) utilities for the 2D canvas: pressure-aware point
// simplification, smooth path data and the annotation ink shape schema. Pure
// data and math in world feet (x right, y down): no DOM, no canvas and no
// storage access.
//
// Ink shape (stored in drawing.shapes):
//   { id, type:'annotation', subtype:'ink', color, width, points:[{x,y,p}] }
//     width  stroke width in world feet (see INK_WIDTHS)
//     p      pen pressure 0..1 (0.5 when the device reports none)
//
// Main API:
//   simplifyInkPoints(points, toleranceFt)  Ramer-Douglas-Peucker
//   inkPathSegments(points)                 [{type:'M'|'Q'|'L', ...}] path data
//   normalizeInkShape(shape)
//   createInkShape({ id, color, width, points })
//   inkBounds(points)                      {minX,minY,maxX,maxY} | null

export const INK_WIDTHS = Object.freeze({ thin: 0.07, medium: 0.12, thick: 0.2 });

const DEFAULT_PRESSURE = 0.5;
const DEFAULT_TOLERANCE_FT = 0.02;
const DEFAULT_COLOR = '#000000';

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

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

// Keep only points with finite x/y; pressure is clamped to 0..1 when present.
function sanitizeInkPoint(point) {
  if (!isObject(point)) return null;
  const x = finiteNumber(point.x);
  const y = finiteNumber(point.y);
  if (x === null || y === null) return null;
  const clean = { x, y };
  const pressure = finiteNumber(point.p);
  if (pressure !== null) clean.p = clamp01(pressure);
  return clean;
}

function sanitizeInkPoints(points) {
  if (!Array.isArray(points)) return [];
  return points.map(sanitizeInkPoint).filter(Boolean);
}

// Shortest distance from `point` to the segment start-end.
function distanceToSegment(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSq;
  const clamped = Math.min(1, Math.max(0, t));
  return Math.hypot(point.x - (start.x + clamped * dx), point.y - (start.y + clamped * dy));
}

// Ramer-Douglas-Peucker over ink points. First and last points always survive
// and retained points keep their pressure. Invalid entries are dropped.
export function simplifyInkPoints(points, toleranceFt = DEFAULT_TOLERANCE_FT) {
  const source = sanitizeInkPoints(points);
  if (source.length <= 2) return source;

  const tolerance = finiteNumber(toleranceFt);
  const epsilon = tolerance !== null && tolerance >= 0 ? tolerance : DEFAULT_TOLERANCE_FT;

  const keep = new Uint8Array(source.length);
  keep[0] = 1;
  keep[source.length - 1] = 1;
  const stack = [[0, source.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop();
    let farthest = -1;
    let index = -1;
    for (let i = first + 1; i < last; i += 1) {
      const distance = distanceToSegment(source[i], source[first], source[last]);
      if (distance > farthest) {
        farthest = distance;
        index = i;
      }
    }
    if (index !== -1 && farthest > epsilon) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }

  const result = [];
  for (let i = 0; i < source.length; i += 1) {
    if (keep[i]) result.push({ ...source[i] });
  }
  return result;
}

// Path data for painting a smooth stroke through midpoints with quadratic
// curves: M first, then Q (control = point, end = midpoint) and a final L to
// the last point. Degrades gracefully with fewer than 3 points.
export function inkPathSegments(points) {
  const source = sanitizeInkPoints(points);
  if (source.length === 0) return [];
  const segments = [{ type: 'M', x: source[0].x, y: source[0].y }];
  if (source.length === 1) return segments;
  if (source.length === 2) {
    segments.push({ type: 'L', x: source[1].x, y: source[1].y });
    return segments;
  }
  for (let i = 1; i < source.length - 1; i += 1) {
    const current = source[i];
    const next = source[i + 1];
    segments.push({
      type: 'Q',
      cx: current.x,
      cy: current.y,
      x: (current.x + next.x) / 2,
      y: (current.y + next.y) / 2,
    });
  }
  const last = source[source.length - 1];
  segments.push({ type: 'L', x: last.x, y: last.y });
  return segments;
}

// Normalize an ink annotation shape: valid id, width > 0, at least one finite
// point, pressure clamped/defaulted and color kept as a trimmed string.
export function normalizeInkShape(shape) {
  if (!isObject(shape)) return null;
  if (shape.type !== undefined && shape.type !== 'annotation') return null;
  if (shape.subtype !== undefined && shape.subtype !== 'ink') return null;

  const id = typeof shape.id === 'string' ? shape.id.trim() : '';
  if (!id) return null;

  const width = finiteNumber(shape.width);
  if (width === null || width <= 0) return null;

  const points = sanitizeInkPoints(shape.points).map((point) => ({
    x: point.x,
    y: point.y,
    p: point.p === undefined ? DEFAULT_PRESSURE : point.p,
  }));
  if (points.length === 0) return null;

  const color = typeof shape.color === 'string' && shape.color.trim() ? shape.color.trim() : DEFAULT_COLOR;
  return { id, type: 'annotation', subtype: 'ink', color, width, points };
}

// Build a new ink shape from raw stroke points (simplified before storing).
export function createInkShape({ id, color, width, points } = {}) {
  const simplified = simplifyInkPoints(points);
  if (simplified.length === 0) return null;
  return normalizeInkShape({ id, color, width, points: simplified });
}

// Axis-aligned world bounds of a stroke, or null when it has no valid points.
export function inkBounds(points) {
  const source = sanitizeInkPoints(points);
  if (source.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of source) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  return { minX, minY, maxX, maxY };
}
