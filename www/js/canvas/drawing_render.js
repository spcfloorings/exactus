// Drawing model painting and geometry bounds for the 2D canvas (Phase 2.1).
// Shared by render.js (canvas engine) and reusable from the tools in Phases
// 2.2-2.4. Pure canvas 2D painting: reads colors/fonts from the palette passed
// in env (taken from CSS tokens) and never touches storage or the DOM.
//
// Canonical drawing model (world units: ft, x right, y down):
//   rooms:      { id, name?, points: [{x,y}, ...] }              closed polygon
//   walls:      { id, name?, a:{x,y}, b:{x,y}, thickness?, height? }
//   openings:   { id, wallId, type:'door'|'window', offset, width, height?, sill? }
//               offset = ft from wall.a to the opening center along the wall
//   dimensions: { id, a:{x,y}, b:{x,y}, offset?, label? }       offset = perpendicular ft
//   shapes:     { id, name?, type:'line'|'rect'|'polyline'|'freehand', points, closed? }
// Points accept {x,y} or [x,y]; walls also accept start/end aliases.

import { formatLength } from '../core/units.js';
import { annotationBounds, isAnnotationShape } from './annotation_shapes.js';
import { drawAnnotation } from './annotation_render.js';

const DRAWING_KEYS = ['rooms', 'walls', 'openings', 'dimensions', 'shapes'];
const KIND_KEYS = Object.freeze({
  room: 'rooms',
  wall: 'walls',
  opening: 'openings',
  dimension: 'dimensions',
  shape: 'shapes',
});
export const ELEMENT_KINDS = Object.freeze(Object.keys(KIND_KEYS));
const DEFAULT_WALL_THICKNESS_FT = 0.5;
const DEFAULT_OPENING_WIDTH_FT = 3;
const DEFAULT_DIMENSION_OFFSET_FT = 1.25;
// Dimension drawing constants (screen CSS px, independent of zoom): dashed
// dimension line, solid extension overhang past the cross and 45-degree
// architectural end slashes (~13 px long).
const DIMENSION_DASH_PX = Object.freeze([6, 4]);
const DIMENSION_EXT_OVERHANG_PX = 5;
const DIMENSION_SLASH_HALF_PX = 6.5;

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function toPoint(value) {
  if (!value) return null;
  if (Array.isArray(value)) {
    const x = Number(value[0]);
    const y = Number(value[1]);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }
  if (typeof value === 'object') {
    const x = Number(value.x);
    const y = Number(value.y);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  }
  return null;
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

// Finds an element by kind and id inside a drawing.
export function findDrawingElement(drawing, kind, id) {
  if (!isObject(drawing) || !KIND_KEYS[kind] || !id) return null;
  const list = drawing[KIND_KEYS[kind]];
  if (!Array.isArray(list)) return null;
  return list.find((entry) => isObject(entry) && entry.id === id) || null;
}

export function buildWallMap(drawing) {
  const map = new Map();
  if (!isObject(drawing) || !Array.isArray(drawing.walls)) return map;
  for (const wall of drawing.walls) {
    if (isObject(wall) && wall.id) map.set(wall.id, wall);
  }
  return map;
}

// World-space bounding box { minX, minY, maxX, maxY } in ft, or null if empty.
export function getDrawingBounds(drawing) {
  if (!isObject(drawing)) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const include = (point) => {
    if (!point) return;
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  };
  const includePoints = (list) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!isObject(item)) continue;
      for (const point of pointsOf(item)) include(point);
    }
  };

  includePoints(drawing.rooms);
  for (const wall of Array.isArray(drawing.walls) ? drawing.walls : []) {
    const ends = wallEnds(wall);
    if (ends) {
      include(ends.a);
      include(ends.b);
    }
  }
  for (const dimension of Array.isArray(drawing.dimensions) ? drawing.dimensions : []) {
    if (!isObject(dimension)) continue;
    include(toPoint(dimension.a) || toPoint(dimension.start));
    include(toPoint(dimension.b) || toPoint(dimension.end));
  }
  // Reference shapes and annotations share drawing.shapes: annotations use
  // their own bounds (ink/dotted points, arrow/ellipse corners, stamp box).
  for (const shape of Array.isArray(drawing.shapes) ? drawing.shapes : []) {
    if (!isObject(shape)) continue;
    if (isAnnotationShape(shape)) {
      const bounds = annotationBounds(shape);
      if (bounds) {
        include({ x: bounds.minX, y: bounds.minY });
        include({ x: bounds.maxX, y: bounds.maxY });
      }
      continue;
    }
    for (const point of pointsOf(shape)) include(point);
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  return { minX, minY, maxX, maxY };
}

export function hasDrawingContent(drawing) {
  if (!isObject(drawing)) return false;
  return DRAWING_KEYS.some((key) => (
    Array.isArray(drawing[key]) && drawing[key].some((item) => isObject(item))
  ));
}

// --- Painting -----------------------------------------------------------------

function paintFor(mode, palette) {
  if (mode === 'selected') {
    return { stroke: palette.accent, fill: palette.accentSoft, fillAlpha: 0.55, dash: [], widthBoost: 1.25, label: palette.accent };
  }
  if (mode === 'preview') {
    return { stroke: palette.accent, fill: palette.accentSoft, fillAlpha: 0.25, dash: [6, 4], widthBoost: 0, label: palette.accent };
  }
  return { stroke: palette.ink2, fill: palette.accentSoft, fillAlpha: 0.45, dash: [], widthBoost: 0, label: palette.muted };
}

function toScreen(point, env) {
  return {
    x: point.x * env.scale + env.offset.x,
    y: point.y * env.scale + env.offset.y,
  };
}

function centroid(points) {
  let x = 0;
  let y = 0;
  for (const point of points) {
    x += point.x;
    y += point.y;
  }
  const count = points.length || 1;
  return { x: x / count, y: y / count };
}

function tracePolyline(targetCtx, points, close) {
  if (!points.length) return;
  targetCtx.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index += 1) {
    targetCtx.lineTo(points[index].x, points[index].y);
  }
  if (close) targetCtx.closePath();
}

function drawLabel(targetCtx, text, x, y, color, palette, size = 11) {
  if (typeof text !== 'string' || !text.trim()) return;
  targetCtx.save();
  targetCtx.font = `600 ${size}px ${palette.fontSans}`;
  targetCtx.textAlign = 'center';
  targetCtx.textBaseline = 'middle';
  targetCtx.lineJoin = 'round';
  targetCtx.lineWidth = 3;
  targetCtx.strokeStyle = palette.surface;
  targetCtx.strokeText(text.trim(), x, y);
  targetCtx.fillStyle = color;
  targetCtx.fillText(text.trim(), x, y);
  targetCtx.restore();
}

function drawRoom(targetCtx, element, env, mode) {
  const worldPoints = pointsOf(element);
  if (worldPoints.length < 3) return;
  const points = worldPoints.map((point) => toScreen(point, env));
  const paint = paintFor(mode, env.palette);
  targetCtx.save();
  targetCtx.beginPath();
  tracePolyline(targetCtx, points, true);
  targetCtx.fillStyle = paint.fill;
  targetCtx.globalAlpha = paint.fillAlpha;
  targetCtx.fill();
  targetCtx.globalAlpha = 1;
  targetCtx.strokeStyle = paint.stroke;
  targetCtx.lineWidth = 1.75 + paint.widthBoost;
  targetCtx.lineJoin = 'round';
  targetCtx.setLineDash(paint.dash);
  targetCtx.stroke();
  targetCtx.restore();
  const center = centroid(points);
  drawLabel(targetCtx, element.name, center.x, center.y, paint.label, env.palette);
}

function drawShape(targetCtx, element, env, mode) {
  // Annotations (ink, highlighter, arrow, ellipse, dotted line, stamp) live in
  // drawing.shapes with type:'annotation' and have their own painter.
  if (isAnnotationShape(element)) {
    drawAnnotation(targetCtx, element, env, mode);
    return;
  }
  const type = element.type || 'polyline';
  let worldPoints = pointsOf(element);
  if (!worldPoints.length) {
    const a = toPoint(element.a) || toPoint(element.start);
    const b = toPoint(element.b) || toPoint(element.end);
    if (a && b) worldPoints = [a, b];
  }
  if (!worldPoints.length) return;

  let closed = type === 'rect' || Boolean(element.closed);
  if (type === 'rect' && worldPoints.length === 2) {
    const [p, q] = worldPoints;
    const minX = Math.min(p.x, q.x);
    const maxX = Math.max(p.x, q.x);
    const minY = Math.min(p.y, q.y);
    const maxY = Math.max(p.y, q.y);
    worldPoints = [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
    ];
    closed = true;
  }
  if (type === 'line') closed = false;

  const points = worldPoints.map((point) => toScreen(point, env));
  const paint = paintFor(mode, env.palette);
  targetCtx.save();
  targetCtx.beginPath();
  tracePolyline(targetCtx, points, closed);
  if (closed && points.length >= 3) {
    targetCtx.fillStyle = paint.fill;
    targetCtx.globalAlpha = mode === 'normal' ? 0.3 : paint.fillAlpha;
    targetCtx.fill();
    targetCtx.globalAlpha = 1;
  }
  targetCtx.strokeStyle = paint.stroke;
  targetCtx.lineWidth = 1.75 + paint.widthBoost;
  targetCtx.lineJoin = 'round';
  targetCtx.lineCap = type === 'freehand' ? 'round' : 'butt';
  targetCtx.setLineDash(paint.dash);
  targetCtx.stroke();
  targetCtx.restore();
  if (typeof element.name === 'string' && element.name.trim()) {
    const center = centroid(points);
    drawLabel(targetCtx, element.name, center.x, center.y - 10, paint.label, env.palette);
  }
}

function drawWall(targetCtx, element, env, mode) {
  const ends = wallEnds(element);
  if (!ends) return;
  const a = toScreen(ends.a, env);
  const b = toScreen(ends.b, env);
  const lengthPx = Math.hypot(b.x - a.x, b.y - a.y);
  if (lengthPx <= 0.01) return;
  const thickness = wallThicknessOf(element);
  const wallPx = Math.max(3, thickness * env.scale);
  const paint = paintFor(mode, env.palette);
  targetCtx.save();
  targetCtx.beginPath();
  targetCtx.moveTo(a.x, a.y);
  targetCtx.lineTo(b.x, b.y);
  targetCtx.strokeStyle = paint.stroke;
  targetCtx.lineWidth = wallPx + (paint.widthBoost ? 1.5 : 0);
  targetCtx.lineCap = 'butt';
  targetCtx.setLineDash(paint.dash);
  targetCtx.stroke();
  targetCtx.restore();
  // env.wallLabels === false hides wall names (used by the PDF thumbnails to
  // keep small plans clean); the editor leaves it undefined so labels show.
  if (env.wallLabels !== false && typeof element.name === 'string' && element.name.trim()) {
    const nx = -(b.y - a.y) / lengthPx;
    const ny = (b.x - a.x) / lengthPx;
    const midX = (a.x + b.x) / 2 + nx * (wallPx / 2 + 10);
    const midY = (a.y + b.y) / 2 + ny * (wallPx / 2 + 10);
    drawLabel(targetCtx, element.name, midX, midY, paint.label, env.palette);
  }
}

function drawOpening(targetCtx, element, env, mode) {
  const wall = env.wallMap.get(element.wallId || element.wall);
  if (!wall) return;
  const ends = wallEnds(wall);
  if (!ends) return;
  const { a, b } = ends;
  const wallLength = Math.hypot(b.x - a.x, b.y - a.y);
  if (wallLength <= 1e-6) return;
  const ux = (b.x - a.x) / wallLength;
  const uy = (b.y - a.y) / wallLength;
  const nx = -uy;
  const ny = ux;
  const widthValue = Number(element.width);
  const openWidth = Number.isFinite(widthValue) && widthValue > 0 ? widthValue : DEFAULT_OPENING_WIDTH_FT;
  const offsetValue = Number(element.offset);
  const center = Number.isFinite(offsetValue) ? offsetValue : wallLength / 2;
  const s1 = clamp(center - openWidth / 2, 0, wallLength);
  const s2 = clamp(center + openWidth / 2, 0, wallLength);
  const span = s2 - s1;
  if (span <= 1e-6) return;

  const p1 = { x: a.x + ux * s1, y: a.y + uy * s1 };
  const p2 = { x: a.x + ux * s2, y: a.y + uy * s2 };
  const thickness = wallThicknessOf(wall);
  const wallPx = Math.max(3, thickness * env.scale);
  const halfJamb = Math.max(thickness / 2, 0.15);
  const sp1 = toScreen(p1, env);
  const sp2 = toScreen(p2, env);
  const j1 = toScreen({ x: p1.x - nx * halfJamb, y: p1.y - ny * halfJamb }, env);
  const j2 = toScreen({ x: p1.x + nx * halfJamb, y: p1.y + ny * halfJamb }, env);
  const j3 = toScreen({ x: p2.x - nx * halfJamb, y: p2.y - ny * halfJamb }, env);
  const j4 = toScreen({ x: p2.x + nx * halfJamb, y: p2.y + ny * halfJamb }, env);
  const paint = paintFor(mode, env.palette);
  const isWindow = element.type === 'window';

  targetCtx.save();
  // Clear the wall band behind the opening so the gap reads clearly.
  targetCtx.beginPath();
  targetCtx.moveTo(sp1.x, sp1.y);
  targetCtx.lineTo(sp2.x, sp2.y);
  targetCtx.strokeStyle = env.palette.surface;
  targetCtx.lineWidth = wallPx + 2;
  targetCtx.lineCap = 'butt';
  targetCtx.setLineDash([]);
  targetCtx.stroke();

  // Jambs at both ends of the opening.
  targetCtx.strokeStyle = paint.stroke;
  targetCtx.lineWidth = 1.5 + paint.widthBoost;
  targetCtx.setLineDash(paint.dash);
  targetCtx.beginPath();
  targetCtx.moveTo(j1.x, j1.y);
  targetCtx.lineTo(j2.x, j2.y);
  targetCtx.moveTo(j3.x, j3.y);
  targetCtx.lineTo(j4.x, j4.y);
  targetCtx.stroke();

  if (isWindow) {
    const gapFt = Math.max(thickness * 0.22, 0.08);
    const w1 = toScreen({ x: p1.x + nx * gapFt, y: p1.y + ny * gapFt }, env);
    const w2 = toScreen({ x: p2.x + nx * gapFt, y: p2.y + ny * gapFt }, env);
    const w3 = toScreen({ x: p1.x - nx * gapFt, y: p1.y - ny * gapFt }, env);
    const w4 = toScreen({ x: p2.x - nx * gapFt, y: p2.y - ny * gapFt }, env);
    targetCtx.beginPath();
    targetCtx.moveTo(w1.x, w1.y);
    targetCtx.lineTo(w2.x, w2.y);
    targetCtx.moveTo(w3.x, w3.y);
    targetCtx.lineTo(w4.x, w4.y);
    targetCtx.stroke();
  } else {
    const spanPx = span * env.scale;
    if (spanPx > 4) {
      const tip = toScreen({ x: p1.x + nx * span, y: p1.y + ny * span }, env);
      const startAngle = Math.atan2(sp2.y - sp1.y, sp2.x - sp1.x);
      targetCtx.beginPath();
      targetCtx.moveTo(sp1.x, sp1.y);
      targetCtx.lineTo(tip.x, tip.y);
      targetCtx.stroke();
      targetCtx.beginPath();
      targetCtx.arc(sp1.x, sp1.y, spanPx, startAngle, startAngle + Math.PI / 2);
      targetCtx.stroke();
    }
  }
  targetCtx.restore();
}

function drawDimension(targetCtx, element, env, mode) {
  const a = toPoint(element.a) || toPoint(element.start);
  const b = toPoint(element.b) || toPoint(element.end);
  if (!a || !b) return;
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length <= 1e-6) return;
  const ux = (b.x - a.x) / length;
  const uy = (b.y - a.y) / length;
  const nx = -uy;
  const ny = ux;
  const offsetValue = Number(element.offset);
  const offsetFt = Number.isFinite(offsetValue) ? offsetValue : DEFAULT_DIMENSION_OFFSET_FT;
  const pA = { x: a.x + nx * offsetFt, y: a.y + ny * offsetFt };
  const pB = { x: b.x + nx * offsetFt, y: b.y + ny * offsetFt };
  const paint = paintFor(mode, env.palette);
  const lineColor = mode === 'normal' ? env.palette.muted : paint.stroke;
  const sa = toScreen(a, env);
  const sb = toScreen(b, env);
  const sA = toScreen(pA, env);
  const sB = toScreen(pB, env);

  targetCtx.save();
  targetCtx.strokeStyle = lineColor;
  targetCtx.lineCap = 'butt';

  // Extension lines from the measured points A/B to the dimension line,
  // solid and discreet (1 px), prolonged a little past each end cross.
  targetCtx.lineWidth = 1;
  targetCtx.setLineDash([]);
  const drawExtension = (origin, end) => {
    const ex = end.x - origin.x;
    const ey = end.y - origin.y;
    const lengthPx = Math.hypot(ex, ey);
    if (lengthPx <= 0.5) return;
    const uxPx = ex / lengthPx;
    const uyPx = ey / lengthPx;
    targetCtx.moveTo(origin.x, origin.y);
    targetCtx.lineTo(
      end.x + uxPx * DIMENSION_EXT_OVERHANG_PX,
      end.y + uyPx * DIMENSION_EXT_OVERHANG_PX,
    );
  };
  targetCtx.beginPath();
  drawExtension(sa, sA);
  drawExtension(sb, sB);
  targetCtx.stroke();

  // Dashed dimension line parallel to the measured segment (screen-px dash
  // pattern so it never turns into huge dashes or disappears with zoom).
  targetCtx.lineWidth = 1.25 + paint.widthBoost;
  targetCtx.setLineDash(DIMENSION_DASH_PX);
  targetCtx.beginPath();
  targetCtx.moveTo(sA.x, sA.y);
  targetCtx.lineTo(sB.x, sB.y);
  targetCtx.stroke();

  // Solid 45-degree end slashes crossing the dimension line at both ends
  // (architectural / Sweet Home 3D style), replacing the old perpendicular ticks.
  const dx = sB.x - sA.x;
  const dy = sB.y - sA.y;
  const screenLength = Math.hypot(dx, dy) || 1;
  const uxPx = dx / screenLength;
  const uyPx = dy / screenLength;
  const nxPx = -uyPx;
  const nyPx = uxPx;
  const diagX = (uxPx + nxPx) * Math.SQRT1_2 * DIMENSION_SLASH_HALF_PX;
  const diagY = (uyPx + nyPx) * Math.SQRT1_2 * DIMENSION_SLASH_HALF_PX;
  targetCtx.setLineDash([]);
  targetCtx.lineWidth = 1.6 + paint.widthBoost;
  targetCtx.lineCap = 'round';
  targetCtx.beginPath();
  targetCtx.moveTo(sA.x - diagX, sA.y - diagY);
  targetCtx.lineTo(sA.x + diagX, sA.y + diagY);
  targetCtx.moveTo(sB.x - diagX, sB.y - diagY);
  targetCtx.lineTo(sB.x + diagX, sB.y + diagY);
  targetCtx.stroke();
  targetCtx.restore();

  const labelText = typeof element.label === 'string' && element.label.trim()
    ? element.label.trim()
    : formatLength(length, env.unitSystem, { decimals: 2 });
  const sign = offsetFt >= 0 ? 1 : -1;
  const midX = (sA.x + sB.x) / 2 + nx * 13 * sign;
  const midY = (sA.y + sB.y) / 2 + ny * 13 * sign;
  drawLabel(
    targetCtx,
    labelText,
    midX,
    midY,
    mode === 'normal' ? env.palette.ink : paint.label,
    env.palette,
  );
}

// Paints one model element. kind: room | wall | opening | dimension | shape.
// env: { scale, offset, palette, unitSystem, wallMap }. mode: normal | selected | preview.
export function drawElement(targetCtx, kind, element, env, mode = 'normal') {
  if (!isObject(element) || !env || !env.palette) return;
  if (kind === 'room') drawRoom(targetCtx, element, env, mode);
  else if (kind === 'wall') drawWall(targetCtx, element, env, mode);
  else if (kind === 'opening') drawOpening(targetCtx, element, env, mode);
  else if (kind === 'dimension') drawDimension(targetCtx, element, env, mode);
  else if (kind === 'shape') drawShape(targetCtx, element, env, mode);
}
