// Read-only measurement chips for the editor's contextual bar.
//
// Selection: area and perimeter of closed spaces and rectangles, last side of
// closed spaces (and closed polygonal reference shapes), length of walls,
// lines, freehand/polyline strokes and dimensions, width/height/area of
// openings. Annotations (ink, arrow, ellipse, dotted, stamp) show no measures.
// Draft (while drawing, live with the pointer): room -> accumulated perimeter,
// polygon area with the pointer and current segment from the last placed
// vertex to the snapped/constrained pointer; wall/line/dimension -> current
// length; rectangle -> area and perimeter; freehand -> stroke length; every
// other tool (Vano, Pluma, sellos, flechas) -> no chips.
//
// Values are computed on the canonical feet / square feet model with
// calc/geometry.js and formatted in the project's unit system (ft_in_frac,
// in, ft_frac, m) through core/units.js; nothing is hardcoded. Pure module:
// no DOM, no storage and no mutations.

import {
  dimensionLength,
  lineLength,
  openingArea,
  polygonArea,
  polygonPerimeter,
  polylineLength,
  roomArea,
  roomPerimeter,
  segmentLength,
  toPoint,
  wallLength,
} from '../calc/geometry.js';
import { formatArea, formatLength } from '../core/units.js';
import { WALL_VERTEX_SNAP_PX, findWallEndpointSnap, isAnnotationSubtype } from './tools.js';

const EMPTY = '—';

function chip(key, label, value) {
  return { key, label, value };
}

function finiteOrNaN(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return NaN;
  const number = Number(value);
  return Number.isFinite(number) ? number : NaN;
}

function formatLen(feet, unitSystem) {
  return Number.isFinite(feet) ? formatLength(feet, unitSystem) : EMPTY;
}

function formatSqFt(squareFeet, unitSystem) {
  return Number.isFinite(squareFeet) ? formatArea(squareFeet, unitSystem) : EMPTY;
}

function toPoints(list) {
  if (!Array.isArray(list)) return [];
  const points = [];
  for (const item of list) {
    const point = toPoint(item);
    if (point) points.push(point);
  }
  return points;
}

function elementPoints(element) {
  return element && Array.isArray(element.points) ? toPoints(element.points) : [];
}

// Length of the segment between the last two vertices (NaN when fewer than 2).
function lastSideLength(points) {
  const list = Array.isArray(points) ? points : [];
  if (list.length < 2) return NaN;
  return segmentLength(list[list.length - 2], list[list.length - 1]);
}

// Rectangles store two opposite corners (see tools.js); the four corners feed
// the shared polygon helpers so area and perimeter match the rest of the app.
function rectCorners(a, b) {
  const from = toPoint(a);
  const to = toPoint(b);
  if (!from || !to) return null;
  return [
    { x: from.x, y: from.y },
    { x: to.x, y: from.y },
    { x: to.x, y: to.y },
    { x: from.x, y: to.y },
  ];
}

function rectChips(a, b, unitSystem) {
  const corners = rectCorners(a, b);
  if (!corners) {
    return [chip('area', 'Área', EMPTY), chip('perimeter', 'Perímetro', EMPTY)];
  }
  return [
    chip('area', 'Área', formatSqFt(polygonArea(corners), unitSystem)),
    chip('perimeter', 'Perímetro', formatLen(polygonPerimeter(corners), unitSystem)),
  ];
}

function isAnnotationDomain(element, info) {
  if (element && element.type === 'annotation') return true;
  return Boolean(info && info.kind === 'shape' && isAnnotationSubtype(info.type));
}

// Measurements of the selected element as chips [{ key, label, value }].
// Annotations and elements without measures return [] (no chips are drawn).
export function selectionMeasures(info, element, unitSystem) {
  if (!info || !element || typeof element !== 'object') return [];
  const kind = info.kind;
  if (kind === 'room') {
    return [
      chip('area', 'Área', formatSqFt(roomArea(element), unitSystem)),
      chip('perimeter', 'Perímetro', formatLen(roomPerimeter(element), unitSystem)),
      chip('lastSide', 'Último lado', formatLen(lastSideLength(elementPoints(element)), unitSystem)),
    ];
  }
  if (kind === 'wall') {
    return [chip('length', 'Longitud', formatLen(wallLength(element), unitSystem))];
  }
  if (kind === 'dimension') {
    return [chip('length', 'Longitud', formatLen(dimensionLength(element), unitSystem))];
  }
  if (kind === 'opening') {
    return [
      chip('width', 'Ancho', formatLen(finiteOrNaN(element.width), unitSystem)),
      chip('height', 'Alto', formatLen(finiteOrNaN(element.height), unitSystem)),
      chip('area', 'Área', formatSqFt(openingArea(element), unitSystem)),
    ];
  }
  if (kind === 'shape') {
    if (isAnnotationDomain(element, info)) return [];
    const type = element.type || info.type || 'polyline';
    if (isAnnotationSubtype(type)) return [];
    if (type === 'rect') {
      const points = elementPoints(element);
      return rectChips(points[0], points[1], unitSystem);
    }
    if (type === 'line') {
      return [chip('length', 'Longitud', formatLen(lineLength(element), unitSystem))];
    }
    const points = elementPoints(element);
    if (points.length >= 2) {
      const measures = [chip('length', 'Longitud', formatLen(polylineLength(points), unitSystem))];
      if (element.closed === true) {
        measures.push(chip('lastSide', 'Último lado', formatLen(lastSideLength(points), unitSystem)));
      }
      return measures;
    }
    return [];
  }
  return [];
}

function scalePxOf(viewport) {
  const view = viewport && typeof viewport.getView === 'function' ? viewport.getView() : null;
  const scale = view && view.scalePxPerFt ? view.scalePxPerFt : 1;
  return scale > 0 ? scale : 1;
}

// Live end of a two-tap segment, resolved exactly like the canvas preview
// (tool_visuals.js): walls first snap to existing wall endpoints, then the
// viewport applies grid snap and the ortho lock.
function liveEndpoint(toolId, anchor, cursor, viewport, drawing) {
  if (!cursor || !viewport) return null;
  if (toolId === 'wall') {
    const snap = findWallEndpointSnap(drawing, cursor, WALL_VERTEX_SNAP_PX / scalePxOf(viewport), anchor);
    if (snap) return snap;
  }
  return viewport.snapAndConstrain(anchor, cursor);
}

// Live measurements while a drawing tool is mid-creation. Returns chips
// [{ key, label, value }] for room, wall, line, dimension, rect and freehand;
// [] for every other tool. `draft` and `pointer` are the drawing tool's
// in-progress state (see drawing_tools.js) and `cursor` the hover world point.
export function draftMeasures({
  tool,
  draft = null,
  pointer = null,
  cursor = null,
  viewport = null,
  drawing = null,
  unitSystem,
} = {}) {
  if (!tool) return [];
  if (tool === 'room') {
    const points = draft && draft.tool === 'room' && Array.isArray(draft.points) ? toPoints(draft.points) : [];
    if (!points.length) {
      return [
        chip('perimeter', 'Perímetro', EMPTY),
        chip('area', 'Área', EMPTY),
        chip('segment', 'Tramo', EMPTY),
      ];
    }
    const last = points[points.length - 1];
    const next = cursor && viewport ? toPoint(viewport.snapAndConstrain(last, cursor)) : null;
    const path = next ? [...points, next] : points;
    return [
      chip('perimeter', 'Perímetro', formatLen(path.length >= 2 ? polylineLength(path) : NaN, unitSystem)),
      chip('area', 'Área', formatSqFt(path.length >= 3 ? polygonArea(path) : NaN, unitSystem)),
      chip('segment', 'Tramo', formatLen(next ? segmentLength(last, next) : NaN, unitSystem)),
    ];
  }
  if (tool === 'wall' || tool === 'line' || tool === 'dimension') {
    const active = draft && draft.tool === tool ? toPoint(draft.anchor) : null;
    const end = active ? liveEndpoint(tool, active, cursor, viewport, drawing) : null;
    const length = active && end ? segmentLength(active, end) : NaN;
    return [chip('length', 'Longitud', formatLen(length, unitSystem))];
  }
  if (tool === 'rect') {
    if (pointer && pointer.mode === 'rect-drag') {
      return rectChips(pointer.anchor, pointer.current || pointer.anchor, unitSystem);
    }
    const active = draft && draft.tool === 'rect' ? toPoint(draft.anchor) : null;
    const end = active && cursor && viewport ? viewport.snap(cursor) : null;
    return rectChips(active, end, unitSystem);
  }
  if (tool === 'freehand') {
    if (!pointer || pointer.mode !== 'freehand' || !Array.isArray(pointer.samples)) return [];
    const length = pointer.samples.length >= 2 ? polylineLength(pointer.samples) : NaN;
    return [chip('length', 'Longitud', formatLen(length, unitSystem))];
  }
  return [];
}
