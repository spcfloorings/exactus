// Editing handles for the selected element on the 2D canvas (Phase 2.4).
// Pure geometry in world feet (x right, y down): no DOM, no storage, no
// painting. The tool controller uses these helpers for hit-testing and drag
// math; render.js paints the handle descriptors returned by getHandles().
//
// Handles by element kind:
//   room       one vertex handle per point plus one midpoint handle per edge
//              (tapping/dragging a midpoint inserts a new vertex there)
//   wall       endpoint handles A and B (length and angle change)
//   shape line endpoint handles (points 0 and 1)
//   shape rect four corner handles (axis-aligned box; snap only, no ortho
//              because locking an axis to the opposite corner would collapse
//              the rectangle)
//   dimension  handles A and B at the measured points plus an offset handle
//              at the midpoint of the dimension line (perpendicular offset)
//   opening    no handles: the opening is dragged along its wall as a whole
//   freehand   no vertex handles: the stroke is moved as a whole
//
// Vertex/endpoint drags honour the live grid snap and orthogonal lock from
// viewport (state.js). The dimension offset handle snaps the offset value to
// multiples of the grid step when grid snap is active.

import { toPoint } from './drawing_render.js';
import { polygonArea } from './tools.js';

export const HANDLE_HIT_RADIUS_PX = 24; // 48 px touch target
export const HANDLE_RADIUS_PX = 10.5; // 21 px visual diameter
export const ADD_HANDLE_RADIUS_PX = 10; // 20 px visual diameter
const ADD_HANDLE_PENALTY_PX = 6; // a vertex wins ties against a midpoint
const DEFAULT_DIMENSION_OFFSET_FT = 1.25;
const MIN_FEATURE_FT = 0.05;
const MIN_ROOM_AREA_FT2 = 1e-4;

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function copyPoint(point) {
  return { x: point.x, y: point.y };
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

function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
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

// --- Handles for a selected element --------------------------------------------

// Returns world-space handle descriptors ({ id, role, index, point }[]) for a
// selected element. Roles: 'vertex' (room), 'add' (room edge midpoint),
// 'end' (wall/line/dimension), 'corner' (rect), 'offset' (dimension).
export function getHandles(kind, element) {
  if (!isObject(element)) return [];

  if (kind === 'room') {
    const points = pointsOf(element);
    if (points.length < 2) return [];
    const list = points.map((point, index) => ({
      id: `vertex-${index}`,
      role: 'vertex',
      index,
      point: copyPoint(point),
    }));
    if (points.length >= 3) {
      for (let index = 0; index < points.length; index += 1) {
        const start = points[index];
        const end = points[(index + 1) % points.length];
        list.push({
          id: `add-${index}`,
          role: 'add',
          edge: index,
          index,
          point: midpoint(start, end),
        });
      }
    }
    return list;
  }

  if (kind === 'wall') {
    const ends = wallEnds(element);
    if (!ends) return [];
    return [
      { id: 'vertex-0', role: 'end', index: 0, point: copyPoint(ends.a) },
      { id: 'vertex-1', role: 'end', index: 1, point: copyPoint(ends.b) },
    ];
  }

  if (kind === 'dimension') {
    const ends = wallEnds(element);
    if (!ends) return [];
    const length = Math.hypot(ends.b.x - ends.a.x, ends.b.y - ends.a.y);
    if (length <= 1e-9) return [];
    const offsetValue = Number(element.offset);
    const offset = Number.isFinite(offsetValue) ? offsetValue : DEFAULT_DIMENSION_OFFSET_FT;
    const nx = -(ends.b.y - ends.a.y) / length;
    const ny = (ends.b.x - ends.a.x) / length;
    const center = midpoint(ends.a, ends.b);
    return [
      { id: 'vertex-0', role: 'end', index: 0, point: copyPoint(ends.a) },
      { id: 'vertex-1', role: 'end', index: 1, point: copyPoint(ends.b) },
      {
        id: 'offset-0',
        role: 'offset',
        index: 0,
        point: { x: center.x + nx * offset, y: center.y + ny * offset },
      },
    ];
  }

  if (kind === 'shape') {
    const type = element.type || 'polyline';
    if (type === 'line') {
      const points = pointsOf(element);
      if (points.length < 2) return [];
      return [
        { id: 'vertex-0', role: 'end', index: 0, point: copyPoint(points[0]) },
        { id: 'vertex-1', role: 'end', index: 1, point: copyPoint(points[1]) },
      ];
    }
    if (type === 'rect') {
      const points = pointsOf(element);
      if (points.length !== 2) return [];
      return rectCorners(points[0], points[1]).map((corner, index) => ({
        id: `corner-${index}`,
        role: 'corner',
        index,
        point: copyPoint(corner),
      }));
    }
    return [];
  }

  return [];
}

// Returns the handle whose touch target (radius tolerancePx, centered on the
// handle's screen position) contains screenPoint, or null. Midpoint handles
// carry a small penalty so a nearby vertex handle always wins.
export function hitHandle(handles, screenPoint, toScreen, tolerancePx = HANDLE_HIT_RADIUS_PX) {
  if (!Array.isArray(handles) || !handles.length || !screenPoint || typeof toScreen !== 'function') return null;
  const radius = Number.isFinite(tolerancePx) && tolerancePx > 0 ? tolerancePx : HANDLE_HIT_RADIUS_PX;
  let best = null;
  for (const handle of handles) {
    if (!handle || !handle.point) continue;
    const screen = toScreen(handle.point);
    if (!screen) continue;
    const distance = Math.hypot(screen.x - screenPoint.x, screen.y - screenPoint.y);
    if (distance > radius) continue;
    const score = distance + (handle.role === 'add' ? ADD_HANDLE_PENALTY_PX : 0);
    if (!best || score < best.score) best = { handle, score };
  }
  return best ? best.handle : null;
}

// --- Handle drag math ----------------------------------------------------------

function applySnap(viewport, point) {
  if (viewport
    && typeof viewport.isSnapEnabled === 'function'
    && viewport.isSnapEnabled()
    && typeof viewport.snap === 'function') {
    return viewport.snap(point);
  }
  return copyPoint(point);
}

function orthoLocked(viewport) {
  return Boolean(viewport
    && typeof viewport.isOrthoLocked === 'function'
    && viewport.isOrthoLocked()
    && typeof viewport.constrain === 'function');
}

function applyOrtho(viewport, anchor, point, enabled) {
  if (enabled && anchor) return viewport.constrain(anchor, point);
  return point;
}

function setEnds(original, a, b) {
  const moved = { ...original, a: copyPoint(a), b: copyPoint(b) };
  if (!('a' in original) && 'start' in original) moved.start = copyPoint(a);
  if (!('b' in original) && 'end' in original) moved.end = copyPoint(b);
  return moved;
}

function roundOffset(value) {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

// Moves one handle of `original` to world target (the pointer position plus
// the grab offset). Returns the updated element copy, or null when the move
// is not applicable or would collapse the element below the minimum feature.
// Wall openings are validated by the caller (validateWallOpenings).
export function moveHandle(kind, original, handle, target, viewport) {
  if (!isObject(original) || !handle || !isObject(target)) return null;
  if (!Number.isFinite(target.x) || !Number.isFinite(target.y)) return null;
  const ortho = orthoLocked(viewport);

  if (kind === 'room') {
    if (handle.role !== 'vertex') return null;
    const points = (Array.isArray(original.points) ? original.points : []).map((value) => {
      const point = toPoint(value);
      return point ? copyPoint(point) : value;
    });
    if (!points[handle.index]) return null;
    const previous = toPoint(points[(handle.index - 1 + points.length) % points.length]);
    let next = applySnap(viewport, target);
    next = applyOrtho(viewport, previous, next, ortho);
    points[handle.index] = copyPoint(next);
    return { ...original, points };
  }

  if (kind === 'wall' || kind === 'dimension') {
    const ends = wallEnds(original);
    if (!ends) return null;
    if (handle.role === 'end') {
      if (handle.index !== 0 && handle.index !== 1) return null;
      const fixed = handle.index === 0 ? ends.b : ends.a;
      let next = applySnap(viewport, target);
      next = applyOrtho(viewport, fixed, next, ortho);
      if (Math.hypot(next.x - fixed.x, next.y - fixed.y) < MIN_FEATURE_FT) return null;
      return handle.index === 0
        ? setEnds(original, next, ends.b)
        : setEnds(original, ends.a, next);
    }
    if (kind === 'dimension' && handle.role === 'offset') {
      const length = Math.hypot(ends.b.x - ends.a.x, ends.b.y - ends.a.y);
      if (length <= 1e-9) return null;
      const nx = -(ends.b.y - ends.a.y) / length;
      const ny = (ends.b.x - ends.a.x) / length;
      const offsetValue = Number(original.offset);
      const offset = Number.isFinite(offsetValue) ? offsetValue : DEFAULT_DIMENSION_OFFSET_FT;
      const center = midpoint(ends.a, ends.b);
      const handlePoint = { x: center.x + nx * offset, y: center.y + ny * offset };
      const deltaNormal = (target.x - handlePoint.x) * nx + (target.y - handlePoint.y) * ny;
      let nextOffset = offset + deltaNormal;
      if (viewport
        && typeof viewport.isSnapEnabled === 'function'
        && viewport.isSnapEnabled()
        && typeof viewport.getGrid === 'function') {
        const grid = viewport.getGrid();
        const step = grid && Number.isFinite(grid.stepFt) && grid.stepFt > 0 ? grid.stepFt : 1;
        nextOffset = Math.round(nextOffset / step) * step;
      }
      nextOffset = roundOffset(nextOffset);
      if (!Number.isFinite(nextOffset)) return null;
      return { ...original, offset: nextOffset };
    }
    return null;
  }

  if (kind === 'shape') {
    const type = original.type || 'polyline';
    if (type === 'line') {
      if (handle.role !== 'end' || (handle.index !== 0 && handle.index !== 1)) return null;
      const points = pointsOf(original);
      if (points.length < 2) return null;
      const fixed = points[1 - handle.index];
      let next = applySnap(viewport, target);
      next = applyOrtho(viewport, fixed, next, ortho);
      if (Math.hypot(next.x - fixed.x, next.y - fixed.y) < MIN_FEATURE_FT) return null;
      const nextPoints = (Array.isArray(original.points) ? original.points : points).map((value) => {
        const point = toPoint(value);
        return point ? copyPoint(point) : value;
      });
      nextPoints[handle.index] = copyPoint(next);
      return { ...original, points: nextPoints };
    }
    if (type === 'rect') {
      if (handle.role !== 'corner') return null;
      if (!Number.isInteger(handle.index) || handle.index < 0 || handle.index > 3) return null;
      const points = pointsOf(original);
      if (points.length !== 2) return null;
      const corners = rectCorners(points[0], points[1]);
      const opposite = corners[(handle.index + 2) % 4];
      // Rectangles stay axis-aligned: only grid snap applies (see header).
      const next = applySnap(viewport, target);
      if (Math.abs(next.x - opposite.x) < MIN_FEATURE_FT
        || Math.abs(next.y - opposite.y) < MIN_FEATURE_FT) return null;
      return { ...original, points: [copyPoint(next), copyPoint(opposite)] };
    }
    return null;
  }

  return null;
}

// --- Room vertex insert / remove ------------------------------------------------

// Inserts a new vertex at the midpoint of the edge that starts at edgeIndex
// (edge from points[edgeIndex] to points[(edgeIndex + 1) % n]). Returns the
// updated room copy, or null when the edge is not valid.
export function insertRoomVertex(room, edgeIndex) {
  const points = pointsOf(room);
  if (points.length < 3) return null;
  if (!Number.isInteger(edgeIndex) || edgeIndex < 0 || edgeIndex >= points.length) return null;
  const start = points[edgeIndex];
  const end = points[(edgeIndex + 1) % points.length];
  const nextPoints = points.map(copyPoint);
  nextPoints.splice(edgeIndex + 1, 0, midpoint(start, end));
  return { ...room, points: nextPoints };
}

// Removes the vertex at index. Rooms always keep at least 3 vertices and a
// positive area; returns null when the removal is not allowed.
export function removeRoomVertex(room, index) {
  const points = pointsOf(room);
  if (points.length <= 3) return null;
  if (!Number.isInteger(index) || index < 0 || index >= points.length) return null;
  const nextPoints = points.map(copyPoint);
  nextPoints.splice(index, 1);
  if (polygonArea(nextPoints) < MIN_ROOM_AREA_FT2) return null;
  return { ...room, points: nextPoints };
}
