// Hit-testing and basic geometry transforms for drawing elements on the 2D
// canvas (Phase 2.2, reused by Phases 2.3-2.4). Pure math in world feet (x
// right, y down): no DOM, no storage, no painting.
//
// Main API:
//   hitTestDrawing(drawing, point, { toleranceFt }) -> { kind, id, distance } | null
//   translateElement(kind, element, dx, dy) -> moved copy | null (openings stay
//     anchored to their wall and are moved through it)
//   elementAnchorPoint(kind, element) -> first world point | null
//   distancePointToSegment, isPointInPolygon (helpers for tools/tests)

import { buildWallMap, toPoint } from './drawing_render.js';
import { hitAnnotation, isAnnotationShape, translateAnnotationShape } from './annotation_shapes.js';

const KIND_ARRAYS = Object.freeze({
  room: 'rooms',
  wall: 'walls',
  opening: 'openings',
  dimension: 'dimensions',
  shape: 'shapes',
});

// Small elements win ties and gain a hot zone (fraction of tolerance) so a
// door or a dimension line stays selectable on top of a thick wall.
const KIND_BIAS = Object.freeze({
  opening: 0.5,
  dimension: 0.5,
  wall: 0.25,
  shape: 0.1,
  room: 0,
});

const KIND_PRIORITY = Object.freeze({
  opening: 0,
  dimension: 1,
  wall: 2,
  shape: 3,
  room: 4,
});

const DEFAULT_WALL_THICKNESS_FT = 0.5;
const DEFAULT_OPENING_WIDTH_FT = 3;
const DEFAULT_DIMENSION_OFFSET_FT = 1.25;
const SCORE_EPSILON = 1e-9;

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function pointsOf(element) {
  if (!isObject(element) || !Array.isArray(element.points)) return [];
  return element.points.map(toPoint).filter(Boolean);
}

function wallEnds(element) {
  if (!isObject(element)) return null;
  const a = toPoint(element.a) || toPoint(element.start);
  const b = toPoint(element.b) || toPoint(element.end);
  return a && b ? { a, b } : null;
}

function wallThicknessOf(wall) {
  const value = Number(wall && wall.thickness);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_WALL_THICKNESS_FT;
}

export function distancePointToSegment(point, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(point.x - a.x, point.y - a.y);
  const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq, 0, 1);
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

export function isPointInPolygon(point, polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i];
    const b = polygon[j];
    const crosses = (a.y > point.y) !== (b.y > point.y);
    if (crosses) {
      const xAtY = ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x;
      if (point.x < xAtY) inside = !inside;
    }
  }
  return inside;
}

function openPolylineDistance(point, points) {
  let best = Infinity;
  for (let index = 1; index < points.length; index += 1) {
    const distance = distancePointToSegment(point, points[index - 1], points[index]);
    if (distance < best) best = distance;
  }
  return best;
}

function closedPolylineDistance(point, points) {
  let best = Infinity;
  for (let index = 0; index < points.length; index += 1) {
    const distance = distancePointToSegment(point, points[index], points[(index + 1) % points.length]);
    if (distance < best) best = distance;
  }
  return best;
}

function rectCorners(p, q) {
  const minX = Math.min(p.x, q.x);
  const maxX = Math.max(p.x, q.x);
  const minY = Math.min(p.y, q.y);
  const maxY = Math.max(p.y, q.y);
  return [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ];
}

function shapeGeometry(element) {
  let points = pointsOf(element);
  const type = element.type || 'polyline';
  if (!points.length) {
    const a = toPoint(element.a) || toPoint(element.start);
    const b = toPoint(element.b) || toPoint(element.end);
    if (a && b) points = [a, b];
  }
  if (!points.length) return null;
  let closed = type === 'rect' || Boolean(element.closed);
  if (type === 'rect' && points.length === 2) points = rectCorners(points[0], points[1]);
  if (type === 'line') closed = false;
  return { points, closed };
}

// --- Per-kind distances (world ft; non-finite means "not hittable") ----------

function roomDistance(element, point, toleranceFt) {
  const points = pointsOf(element);
  if (points.length < 2) return Infinity;
  if (points.length >= 3 && isPointInPolygon(point, points)) return toleranceFt;
  return points.length === 2
    ? distancePointToSegment(point, points[0], points[1])
    : closedPolylineDistance(point, points);
}

function shapeDistance(element, point, toleranceFt) {
  const geometry = shapeGeometry(element);
  if (!geometry) return Infinity;
  const { points, closed } = geometry;
  if (points.length === 1) return Math.hypot(point.x - points[0].x, point.y - points[0].y);
  const edgeDistance = closed ? closedPolylineDistance(point, points) : openPolylineDistance(point, points);
  if (closed && points.length >= 3 && isPointInPolygon(point, points)) {
    return Math.min(edgeDistance, toleranceFt);
  }
  return edgeDistance;
}

function wallDistance(element, point) {
  const ends = wallEnds(element);
  if (!ends) return Infinity;
  const distance = distancePointToSegment(point, ends.a, ends.b);
  return Math.max(0, distance - wallThicknessOf(element) / 2);
}

function openingDistance(element, point, wallMap) {
  const wall = wallMap.get(element.wallId || element.wall);
  if (!wall) return Infinity;
  const ends = wallEnds(wall);
  if (!ends) return Infinity;
  const { a, b } = ends;
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length <= 1e-6) return Infinity;
  const ux = (b.x - a.x) / length;
  const uy = (b.y - a.y) / length;
  const widthValue = Number(element.width);
  const openWidth = Number.isFinite(widthValue) && widthValue > 0 ? widthValue : DEFAULT_OPENING_WIDTH_FT;
  const offsetValue = Number(element.offset);
  const center = Number.isFinite(offsetValue) ? offsetValue : length / 2;
  const s1 = clamp(center - openWidth / 2, 0, length);
  const s2 = clamp(center + openWidth / 2, 0, length);
  if (s2 - s1 <= 1e-6) return Infinity;
  const p1 = { x: a.x + ux * s1, y: a.y + uy * s1 };
  const p2 = { x: a.x + ux * s2, y: a.y + uy * s2 };
  return distancePointToSegment(point, p1, p2);
}

function dimensionDistance(element, point) {
  const a = toPoint(element.a) || toPoint(element.start);
  const b = toPoint(element.b) || toPoint(element.end);
  if (!a || !b) return Infinity;
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length <= 1e-6) return Infinity;
  const ux = (b.x - a.x) / length;
  const uy = (b.y - a.y) / length;
  const offsetValue = Number(element.offset);
  const offsetFt = Number.isFinite(offsetValue) ? offsetValue : DEFAULT_DIMENSION_OFFSET_FT;
  const pA = { x: a.x - uy * offsetFt, y: a.y + ux * offsetFt };
  const pB = { x: b.x - uy * offsetFt, y: b.y + ux * offsetFt };
  return distancePointToSegment(point, pA, pB);
}

// --- Public hit-testing -------------------------------------------------------

// Returns the best element under a world point within toleranceFt, or null.
// toleranceFt is expected in world feet (tools pass tolerancePx / zoom scale).
export function hitTestDrawing(drawing, point, { toleranceFt = 0.5 } = {}) {
  const p = toPoint(point);
  if (!p || !isObject(drawing)) return null;
  const tolerance = Number.isFinite(toleranceFt) && toleranceFt >= 0 ? toleranceFt : 0.5;
  if (tolerance === 0) return null;

  const wallMap = buildWallMap(drawing);
  let best = null;

  const consider = (kind, element, distance) => {
    if (!isObject(element) || typeof element.id !== 'string' || !element.id) return;
    if (!Number.isFinite(distance) || distance > tolerance + SCORE_EPSILON) return;
    const score = Math.max(0, distance - KIND_BIAS[kind] * tolerance);
    const candidate = { kind, id: element.id, distance, score };
    if (!best) {
      best = candidate;
      return;
    }
    const delta = score - best.score;
    if (delta < -SCORE_EPSILON) {
      best = candidate;
    } else if (Math.abs(delta) <= SCORE_EPSILON && KIND_PRIORITY[kind] < KIND_PRIORITY[best.kind]) {
      best = candidate;
    }
  };

  for (const kind of ['room', 'shape', 'wall', 'opening', 'dimension']) {
    const list = drawing[KIND_ARRAYS[kind]];
    if (!Array.isArray(list)) continue;
    for (const element of list) {
      if (!isObject(element)) continue;
      let distance = Infinity;
      if (kind === 'room') distance = roomDistance(element, p, tolerance);
      else if (kind === 'shape') {
        // Annotations use the shared annotation hit test (stroke width,
        // ellipse interior, stamp box, arrow/dotted segments); a direct hit
        // ranks them with the shape priority so marks drawn over walls stay
        // selectable without hiding other elements outside their area.
        if (isAnnotationShape(element)) distance = hitAnnotation(element, p, tolerance) ? 0 : Infinity;
        else distance = shapeDistance(element, p, tolerance);
      } else if (kind === 'wall') distance = wallDistance(element, p);
      else if (kind === 'opening') distance = openingDistance(element, p, wallMap);
      else if (kind === 'dimension') distance = dimensionDistance(element, p);
      consider(kind, element, distance);
    }
  }

  return best ? { kind: best.kind, id: best.id, distance: best.distance } : null;
}

// --- Transforms used by the selection tool -----------------------------------

export function copyWorldPoint(point) {
  return point ? { x: point.x, y: point.y } : null;
}

// First world point of an element: used as the grid-snap anchor while dragging.
export function elementAnchorPoint(kind, element) {
  if (!isObject(element)) return null;
  if (kind === 'shape' && isAnnotationShape(element)) {
    // Drag anchor of an annotation: first stroke/line point, box corner or
    // stamp center. The selection tool never snaps annotations to the grid.
    if (Array.isArray(element.points) && element.points.length) {
      const first = toPoint(element.points[0]);
      if (first) return { x: first.x, y: first.y };
    }
    const corner = toPoint(element.a);
    if (corner) return { x: corner.x, y: corner.y };
    const x = Number(element.x);
    const y = Number(element.y);
    if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
    return null;
  }
  if (kind === 'wall' || kind === 'dimension') {
    const ends = wallEnds(element);
    return ends ? { x: ends.a.x, y: ends.a.y } : null;
  }
  if (kind === 'room' || kind === 'shape') {
    const points = pointsOf(element);
    if (points.length) return { x: points[0].x, y: points[0].y };
    if (kind === 'shape') {
      const a = toPoint(element.a) || toPoint(element.start);
      return a ? { x: a.x, y: a.y } : null;
    }
  }
  return null;
}

function shiftPoint(value, dx, dy) {
  const point = toPoint(value);
  return point ? { x: point.x + dx, y: point.y + dy } : value;
}

// Returns a moved copy of a room, wall, shape or dimension. Openings stay
// anchored to their wall (they move along when the wall moves) and return null.
export function translateElement(kind, element, dx, dy) {
  if (!isObject(element) || !Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  if (dx === 0 && dy === 0) return JSON.parse(JSON.stringify(element));

  if (kind === 'shape' && isAnnotationShape(element)) {
    // Annotation shapes move through the annotation helper; editor metadata
    // living alongside the pure schema (name, highlighter flag) is kept.
    const moved = translateAnnotationShape(element, dx, dy);
    if (!moved) return null;
    if (typeof element.name === 'string' && element.name) moved.name = element.name;
    if (moved.subtype === 'ink' && element.highlighter === true) moved.highlighter = true;
    return moved;
  }

  if (kind === 'wall') {
    const ends = wallEnds(element);
    if (!ends) return null;
    const moved = { ...element, a: { x: ends.a.x + dx, y: ends.a.y + dy }, b: { x: ends.b.x + dx, y: ends.b.y + dy } };
    if (!('a' in element) && 'start' in element) moved.start = shiftPoint(element.start, dx, dy);
    if (!('b' in element) && 'end' in element) moved.end = shiftPoint(element.end, dx, dy);
    return moved;
  }

  if (kind === 'room' || kind === 'shape') {
    if (Array.isArray(element.points)) {
      return {
        ...element,
        points: element.points.map((value) => {
          const point = toPoint(value);
          return point ? { x: point.x + dx, y: point.y + dy } : value;
        }),
      };
    }
    if (kind === 'shape') {
      const a = toPoint(element.a) || toPoint(element.start);
      const b = toPoint(element.b) || toPoint(element.end);
      if (!a || !b) return null;
      const moved = { ...element };
      if ('a' in element) moved.a = { x: a.x + dx, y: a.y + dy };
      if ('start' in element) moved.start = { x: a.x + dx, y: a.y + dy };
      if ('b' in element) moved.b = { x: b.x + dx, y: b.y + dy };
      if ('end' in element) moved.end = { x: b.x + dx, y: b.y + dy };
      return moved;
    }
    return null;
  }

  if (kind === 'dimension') {
    const a = toPoint(element.a) || toPoint(element.start);
    const b = toPoint(element.b) || toPoint(element.end);
    if (!a || !b) return null;
    const moved = { ...element };
    if ('a' in element) moved.a = { x: a.x + dx, y: a.y + dy };
    if ('start' in element) moved.start = { x: a.x + dx, y: a.y + dy };
    if ('b' in element) moved.b = { x: b.x + dx, y: b.y + dy };
    if ('end' in element) moved.end = { x: b.x + dx, y: b.y + dy };
    return moved;
  }

  return null;
}
