// Catalog of available calculations, their integral evaluation and the
// project totals helpers. Replaces the old on/off derived measurements.
// Pure module: no DOM, no storage and no global state; every function
// tolerates missing or malformed data and never returns NaN.
//
// Drawing model understood here (canonical ft, y down):
//   rooms:     { id, name?, points: [{x,y}|[x,y], ...], surface?: 'floor'|'ceiling' }
//   shapes:    { id, name?, type: 'rect'|'line'|..., points, surface? }
//              rect = two opposite corners (+ surface); line = first two points
//   walls:     { id, name?, a|start, b|end, height?, faces?: 1|2 }
//              height in ft (defaults to 8 ft when missing); faces default 1
//   openings:  { id, wallId|wall, width?, height? }  anchored to a wall
//
// Realized calculations live on the measurement as
//   calculations: [{ id, calcId }]  // unique calcId, any catalog order
// A realized calculation is NEVER deleted automatically when the drawing
// changes: evaluateCalculation() reports available:false and the UI shows
// "Sin datos en el dibujo / no disponible" with value "—".
//
// Documented criteria for the angle calculations:
//   surface_angles: interior angle (0-360 deg) at every vertex of a closed
//     space or rectangle, measured on the interior side of the polygon
//     (concave vertices give > 180 deg; collinear vertices give 180 deg;
//     rectangles always give 90 deg at their four corners).
//   wall_angles: for every junction where two or more walls share an endpoint
//     (tolerance WALL_JOIN_TOLERANCE_FT = 0.01 ft) one item per pair of walls
//     with the 0-180 deg angle between the directions leaving the junction.
//
// Values are canonical: sq ft (area), ft (length) and degrees (angle). The UI
// and the PDF format them in the project unit system with
// formatCalculationValue / calculationUnitLabel.
//
// Formulas (especificacion_tecnica.txt section 5):
//   area_floor / area_ceiling       = |Shoelace| of each floor/ceiling surface
//   perimeter_floor / _ceiling      = closed perimeter of each floor/ceiling surface
//   straight_runs                   = every straight side of rooms, rects, lines and walls
//   surface_angles                  = interior angle at each vertex of rooms and rects
//   wall_area_face                  = sum per wall of max(0, length*height - openings area)
//   wall_area_all                   = sum per wall of max(0, length*height - openings area) * faces
//   wall_length                     = sum per wall of |B - A|
//   wall_angles                     = pairwise angle at shared wall endpoints

import { newId } from '../core/ids.js';
import { formatNumber } from '../core/format.js';
import { roleLabel } from '../core/roles.js';
import { formatArea, formatLength, formatVolume, formatWeight, getUnitSystem } from '../core/units.js';
import { normalizeManualCalcs } from './manual_calcs.js';
import {
  DEFAULT_WALL_HEIGHT_FT,
  consolidateDrawing,
  consolidateMeasurement,
  createEmptyConsolidated,
  openingArea,
  openingWallId,
  polygonArea,
  polygonPerimeter,
  segmentLength,
  sumConsolidated,
  toPoint,
} from './geometry.js';

export const WALL_JOIN_TOLERANCE_FT = 0.01;
const MIN_EDGE_FT = 1e-9;

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return NaN;
  const number = Number(value);
  return Number.isFinite(number) ? number : NaN;
}

function toPointList(list) {
  if (!Array.isArray(list)) return [];
  const points = [];
  for (const item of list) {
    const point = toPoint(item);
    if (point) points.push(point);
  }
  return points;
}

// Drops consecutive duplicate points (including a closing point equal to the
// first one) so zero-length edges never distort angles or runs.
function cleanPolygonPoints(list) {
  const points = [];
  for (const point of toPointList(list)) {
    const last = points[points.length - 1];
    if (last && Math.abs(last.x - point.x) <= MIN_EDGE_FT && Math.abs(last.y - point.y) <= MIN_EDGE_FT) continue;
    points.push(point);
  }
  while (points.length > 1) {
    const first = points[0];
    const last = points[points.length - 1];
    if (Math.abs(last.x - first.x) <= MIN_EDGE_FT && Math.abs(last.y - first.y) <= MIN_EDGE_FT) points.pop();
    else break;
  }
  return points;
}

function wallEnds(wall) {
  if (!isObject(wall)) return null;
  const a = toPoint(wall.a) || toPoint(wall.start);
  const b = toPoint(wall.b) || toPoint(wall.end);
  return a && b ? { a, b } : null;
}

function roundAngle(value) {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 1e6) / 1e6;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function trimNumber(value, decimals = 2) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '0';
  const factor = 10 ** decimals;
  return String(Math.round((number + Number.EPSILON) * factor) / factor);
}

// --- Element defaults (shared with core/model.js and the editor) ---------------

export function normalizeSurface(value) {
  return value === 'ceiling' ? 'ceiling' : 'floor';
}

export function normalizeWallFaces(value) {
  return Number(value) === 2 ? 2 : 1;
}

// --- Element readers -----------------------------------------------------------

function labelOf(element, fallback) {
  return element && typeof element.name === 'string' && element.name.trim()
    ? element.name.trim()
    : fallback;
}

// Valid closed rooms (>= 3 points, area > 0) with their surface and geometry.
export function roomsModel(drawing) {
  const rooms = isObject(drawing) && Array.isArray(drawing.rooms) ? drawing.rooms : [];
  const result = [];
  rooms.forEach((room, index) => {
    if (!isObject(room)) return;
    const points = cleanPolygonPoints(room.points);
    if (points.length < 3) return;
    const area = polygonArea(points);
    if (!(area > 0)) return;
    result.push({
      id: typeof room.id === 'string' ? room.id : null,
      name: labelOf(room, `Espacio ${index + 1}`),
      surface: normalizeSurface(room.surface),
      points,
      area,
      perimeter: polygonPerimeter(points),
    });
  });
  return result;
}

// Valid rectangles (two opposite corners, positive width and height) with
// their four corners in order and their surface.
export function rectsModel(drawing) {
  const shapes = isObject(drawing) && Array.isArray(drawing.shapes) ? drawing.shapes : [];
  const result = [];
  let rectIndex = 0;
  for (const shape of shapes) {
    if (!isObject(shape) || shape.type !== 'rect') continue;
    rectIndex += 1;
    const points = toPointList(shape.points);
    if (points.length !== 2) continue;
    const [p, q] = points;
    const minX = Math.min(p.x, q.x);
    const maxX = Math.max(p.x, q.x);
    const minY = Math.min(p.y, q.y);
    const maxY = Math.max(p.y, q.y);
    const width = maxX - minX;
    const height = maxY - minY;
    if (!(width > MIN_EDGE_FT) || !(height > MIN_EDGE_FT)) continue;
    const corners = [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
    ];
    result.push({
      id: typeof shape.id === 'string' ? shape.id : null,
      name: labelOf(shape, `Rectángulo ${rectIndex}`),
      surface: normalizeSurface(shape.surface),
      points: corners,
      width,
      height,
      area: width * height,
      perimeter: 2 * (width + height),
    });
  }
  return result;
}

// Valid reference lines (shape type 'line', positive length).
export function lineShapesModel(drawing) {
  const shapes = isObject(drawing) && Array.isArray(drawing.shapes) ? drawing.shapes : [];
  const result = [];
  let lineIndex = 0;
  for (const shape of shapes) {
    if (!isObject(shape) || shape.type !== 'line') continue;
    lineIndex += 1;
    const points = toPointList(shape.points);
    if (points.length < 2) continue;
    const a = points[0];
    const b = points[1];
    const length = segmentLength(a, b);
    if (!(length > MIN_EDGE_FT)) continue;
    result.push({
      id: typeof shape.id === 'string' ? shape.id : null,
      name: labelOf(shape, `Línea ${lineIndex}`),
      a,
      b,
      length,
    });
  }
  return result;
}

function wallHeightOf(wall) {
  const value = finiteNumber(wall && wall.height);
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_WALL_HEIGHT_FT;
}

// Every wall with valid ends, its length, height, faces and opening areas.
export function wallsModel(drawing) {
  const walls = isObject(drawing) && Array.isArray(drawing.walls) ? drawing.walls : [];
  const openings = isObject(drawing) && Array.isArray(drawing.openings) ? drawing.openings : [];
  const result = [];
  walls.forEach((wall, index) => {
    if (!isObject(wall)) return;
    const ends = wallEnds(wall);
    if (!ends) return;
    const length = segmentLength(ends.a, ends.b);
    const height = wallHeightOf(wall);
    const faces = normalizeWallFaces(wall.faces);
    const gross = length * height;
    let openingsArea = 0;
    if (typeof wall.id === 'string' && wall.id) {
      for (const opening of openings) {
        if (!isObject(opening)) continue;
        if (openingWallId(opening) !== wall.id) continue;
        openingsArea += openingArea(opening);
      }
    }
    const net = Math.max(0, gross - openingsArea);
    result.push({
      id: typeof wall.id === 'string' ? wall.id : null,
      name: labelOf(wall, `Pared ${index + 1}`),
      a: ends.a,
      b: ends.b,
      length,
      height,
      faces,
      grossArea: gross,
      openingsArea,
      netArea: net,
    });
  });
  return result;
}

// Closed rooms and rectangles of the requested surface ('floor' | 'ceiling').
export function surfaceElements(drawing, surface) {
  const wanted = normalizeSurface(surface);
  return [
    ...roomsModel(drawing),
    ...rectsModel(drawing),
  ].filter((element) => element.surface === wanted);
}

function sumItems(items) {
  let total = 0;
  for (const item of items) total += item.value;
  return Number.isFinite(total) ? total : 0;
}

function withTotal(items) {
  const safeItems = items.filter((item) => Number.isFinite(item.value));
  return { items: safeItems, total: sumItems(safeItems) };
}

function surfaceAreaItems(drawing, surface) {
  return withTotal(surfaceElements(drawing, surface).map((element) => ({
    label: element.name,
    value: element.area,
  })));
}

function surfacePerimeterItems(drawing, surface) {
  return withTotal(surfaceElements(drawing, surface).map((element) => ({
    label: element.name,
    value: element.perimeter,
  })));
}

// Addition of the signed area of a simple polygon (used only for orientation).
function signedPolygonArea(points) {
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

// Interior angles (degrees) at every vertex of a closed polygon (documented
// criterion at the top of this module).
export function polygonInteriorAngles(points) {
  const pts = cleanPolygonPoints(points);
  const count = pts.length;
  if (count < 3) return [];
  const orientation = signedPolygonArea(pts) >= 0 ? 1 : -1;
  const angles = [];
  for (let index = 0; index < count; index += 1) {
    const prev = pts[(index - 1 + count) % count];
    const current = pts[index];
    const next = pts[(index + 1) % count];
    const toPrev = { x: prev.x - current.x, y: prev.y - current.y };
    const toNext = { x: next.x - current.x, y: next.y - current.y };
    const lenPrev = Math.hypot(toPrev.x, toPrev.y);
    const lenNext = Math.hypot(toNext.x, toNext.y);
    if (!(lenPrev > MIN_EDGE_FT) || !(lenNext > MIN_EDGE_FT)) {
      angles.push({ index, value: 180 });
      continue;
    }
    const cosine = Math.max(-1, Math.min(1, (toPrev.x * toNext.x + toPrev.y * toNext.y) / (lenPrev * lenNext)));
    const smaller = (Math.acos(cosine) * 180) / Math.PI;
    const fromPrev = { x: current.x - prev.x, y: current.y - prev.y };
    const toFollowing = { x: next.x - current.x, y: next.y - current.y };
    const turn = fromPrev.x * toFollowing.y - fromPrev.y * toFollowing.x;
    const interior = orientation * turn >= 0 ? smaller : 360 - smaller;
    angles.push({ index, value: roundAngle(interior) });
  }
  return angles;
}

function surfaceAngleItems(drawing) {
  const items = [];
  for (const room of roomsModel(drawing)) {
    for (const angle of polygonInteriorAngles(room.points)) {
      items.push({
        label: `${room.name} · Vértice ${angle.index + 1}`,
        value: angle.value,
        detail: room.surface === 'ceiling' ? 'Cielo' : 'Piso',
      });
    }
  }
  for (const rect of rectsModel(drawing)) {
    for (const angle of polygonInteriorAngles(rect.points)) {
      items.push({
        label: `${rect.name} · Vértice ${angle.index + 1}`,
        value: angle.value,
        detail: rect.surface === 'ceiling' ? 'Cielo' : 'Piso',
      });
    }
  }
  return items;
}

function straightRunItems(drawing) {
  const items = [];
  for (const room of roomsModel(drawing)) {
    const count = room.points.length;
    for (let index = 0; index < count; index += 1) {
      const length = segmentLength(room.points[index], room.points[(index + 1) % count]);
      if (!(length > MIN_EDGE_FT)) continue;
      items.push({
        label: `${room.name} · Lado ${index + 1}`,
        value: length,
        detail: room.surface === 'ceiling' ? 'Espacio (cielo)' : 'Espacio (piso)',
      });
    }
  }
  for (const rect of rectsModel(drawing)) {
    const count = rect.points.length;
    for (let index = 0; index < count; index += 1) {
      const length = segmentLength(rect.points[index], rect.points[(index + 1) % count]);
      if (!(length > MIN_EDGE_FT)) continue;
      items.push({
        label: `${rect.name} · Lado ${index + 1}`,
        value: length,
        detail: rect.surface === 'ceiling' ? 'Rectángulo (cielo)' : 'Rectángulo (piso)',
      });
    }
  }
  for (const line of lineShapesModel(drawing)) {
    items.push({ label: line.name, value: line.length, detail: 'Línea' });
  }
  for (const wall of wallsModel(drawing)) {
    if (!(wall.length > MIN_EDGE_FT)) continue;
    items.push({ label: wall.name, value: wall.length, detail: 'Pared' });
  }
  return items;
}

function wallAreaItems(drawing, useFaces) {
  const items = [];
  for (const wall of wallsModel(drawing)) {
    if (!(wall.height > 0)) continue;
    const value = wall.netArea * (useFaces ? wall.faces : 1);
    items.push({
      label: wall.name,
      value: Number.isFinite(value) && value > 0 ? value : 0,
      detail: useFaces
        ? `${wall.faces === 2 ? '2 caras' : '1 cara'}${wall.openingsArea > 0 ? ' · vanos descontados' : ''}`
        : (wall.openingsArea > 0 ? 'Vanos descontados' : undefined),
    });
  }
  return withTotal(items);
}

function wallLengthItems(drawing) {
  const items = [];
  for (const wall of wallsModel(drawing)) {
    if (!(wall.length > MIN_EDGE_FT)) continue;
    items.push({ label: wall.name, value: wall.length });
  }
  return withTotal(items);
}

function samePoint(a, b, tolerance) {
  return Math.hypot(a.x - b.x, a.y - b.y) <= tolerance;
}

// One item per pair of walls sharing an endpoint (see criterion above).
function wallAngleItems(drawing) {
  const walls = wallsModel(drawing).filter((wall) => wall.length > MIN_EDGE_FT);
  if (walls.length < 2) return [];
  const endpoints = [];
  walls.forEach((wall, wallIndex) => {
    endpoints.push({ wall, wallIndex, end: 'a', point: wall.a });
    endpoints.push({ wall, wallIndex, end: 'b', point: wall.b });
  });
  const clusters = [];
  for (const endpoint of endpoints) {
    let cluster = null;
    for (const candidate of clusters) {
      if (candidate.points.some((point) => samePoint(point, endpoint.point, WALL_JOIN_TOLERANCE_FT))) {
        cluster = candidate;
        break;
      }
    }
    if (!cluster) {
      cluster = { anchor: endpoint.point, points: [], endpoints: [] };
      clusters.push(cluster);
    }
    cluster.points.push(endpoint.point);
    cluster.endpoints.push(endpoint);
  }

  const items = [];
  let junctionIndex = 0;
  for (const cluster of clusters) {
    // Group cluster endpoints by wall (a degenerate wall with both ends in
    // the same junction is ignored).
    const byWall = new Map();
    for (const endpoint of cluster.endpoints) {
      if (!byWall.has(endpoint.wallIndex)) byWall.set(endpoint.wallIndex, []);
      byWall.get(endpoint.wallIndex).push(endpoint.end);
    }
    const members = [];
    for (const [wallIndex, ends] of byWall) {
      if (new Set(ends).size !== 1) continue;
      const wall = walls[wallIndex];
      const direction = ends[0] === 'a'
        ? { x: wall.b.x - wall.a.x, y: wall.b.y - wall.a.y }
        : { x: wall.a.x - wall.b.x, y: wall.a.y - wall.b.y };
      const length = Math.hypot(direction.x, direction.y);
      if (!(length > MIN_EDGE_FT)) continue;
      members.push({ wall, direction, length });
    }
    if (members.length < 2) continue;
    junctionIndex += 1;
    const junctionText = `Unión ${junctionIndex} (${trimNumber(cluster.anchor.x, 2)}, ${trimNumber(cluster.anchor.y, 2)}) ft`;
    for (let first = 0; first < members.length; first += 1) {
      for (let second = first + 1; second < members.length; second += 1) {
        const one = members[first];
        const two = members[second];
        if (one.wall.id && two.wall.id && one.wall.id === two.wall.id) continue;
        const cosine = Math.max(-1, Math.min(1, (
          (one.direction.x * two.direction.x + one.direction.y * two.direction.y) / (one.length * two.length)
        )));
        const angle = roundAngle((Math.acos(cosine) * 180) / Math.PI);
        items.push({
          label: `${one.wall.name} – ${two.wall.name}`,
          value: angle,
          detail: junctionText,
        });
      }
    }
  }
  return items;
}

// --- Catalog of available calculations -----------------------------------------

// Every definition carries:
//   role:    surface role id (floor | wall | ceiling | line) or null for the
//            angle calculations (they never accept materials);
//   summary: one short sentence shown in the "Cálculos disponibles" card that
//            explains WHAT it calculates and its scope (not availability);
//   detail:  longer explanation shown in the calculation detail dialog (taken
//            elements and formula, matching the real evaluation below);
//   description/criterion: legacy availability note and documented criterion
//            (kept for the realized tree and the PDF, not shown in the card).
// Visible calculation texts mention the surface roles Piso/Techo; their labels
// come from the global role registry (renaming a role updates the prose too).
export function localizeRoleText(text) {
  return String(text || '')
    .replace(/\bCielo\b/g, roleLabel('ceiling') || 'Techo')
    .replace(/\bPiso\b/g, roleLabel('floor') || 'Piso');
}

export const CALCULATIONS = Object.freeze([
  Object.freeze({
    id: 'area_floor',
    role: 'floor',
    label: 'Área de piso',
    kind: 'area',
    summary: 'Total de área cuadrada de los espacios cerrados y rectángulos marcados como Piso.',
    detail: 'Suma el área de cada espacio cerrado y de cada rectángulo dibujado cuya superficie esté marcada como Piso. El área de cada polígono se calcula con la fórmula de área (Shoelace) en pies cuadrados y se muestra en el sistema de unidades del proyecto. Los elementos marcados como Cielo no se incluyen.',
    description: 'Aparece cuando hay al menos un espacio cerrado o rectángulo marcado como Piso.',
    isAvailable: (drawing) => surfaceElements(drawing, 'floor').length > 0,
    evaluate: (drawing) => surfaceAreaItems(drawing, 'floor'),
  }),
  Object.freeze({
    id: 'area_ceiling',
    role: 'ceiling',
    label: 'Área de cielo',
    kind: 'area',
    summary: 'Total de área cuadrada de los espacios cerrados y rectángulos marcados como Cielo.',
    detail: 'Suma el área de cada espacio cerrado y de cada rectángulo dibujado cuya superficie esté marcada como Cielo. El área de cada polígono se calcula con la fórmula de área (Shoelace) en pies cuadrados y se muestra en el sistema de unidades del proyecto. Los elementos marcados como Piso no se incluyen.',
    description: 'Aparece cuando hay al menos un espacio cerrado o rectángulo marcado como Cielo.',
    isAvailable: (drawing) => surfaceElements(drawing, 'ceiling').length > 0,
    evaluate: (drawing) => surfaceAreaItems(drawing, 'ceiling'),
  }),
  Object.freeze({
    id: 'perimeter_floor',
    role: 'floor',
    label: 'Perímetro de piso',
    kind: 'length',
    summary: 'Total de perímetro lineal de espacios cerrados y rectángulos marcados como Piso.',
    detail: 'Suma el contorno cerrado completo (todos sus lados) de cada espacio cerrado y de cada rectángulo marcado como Piso. El resultado se expresa en longitud, en el sistema de unidades del proyecto. Los elementos marcados como Cielo no se incluyen.',
    description: 'Aparece cuando hay al menos un espacio cerrado o rectángulo marcado como Piso.',
    isAvailable: (drawing) => surfaceElements(drawing, 'floor').length > 0,
    evaluate: (drawing) => surfacePerimeterItems(drawing, 'floor'),
  }),
  Object.freeze({
    id: 'perimeter_ceiling',
    role: 'ceiling',
    label: 'Perímetro de cielo',
    kind: 'length',
    summary: 'Total de perímetro lineal de espacios cerrados y rectángulos marcados como Cielo.',
    detail: 'Suma el contorno cerrado completo (todos sus lados) de cada espacio cerrado y de cada rectángulo marcado como Cielo. El resultado se expresa en longitud, en el sistema de unidades del proyecto. Los elementos marcados como Piso no se incluyen.',
    description: 'Aparece cuando hay al menos un espacio cerrado o rectángulo marcado como Cielo.',
    isAvailable: (drawing) => surfaceElements(drawing, 'ceiling').length > 0,
    evaluate: (drawing) => surfacePerimeterItems(drawing, 'ceiling'),
  }),
  Object.freeze({
    id: 'straight_runs',
    role: 'line',
    label: 'Tramos rectos',
    kind: 'length',
    summary: 'Suma de longitudes de tramos rectos dibujados (lados de espacios y rectángulos, líneas y paredes).',
    detail: 'Suma la longitud de cada lado recto de los espacios cerrados y rectángulos (sean de Piso o de Cielo), de cada línea y de cada pared dibujada. No incluye trazos libres, vanos ni cotas. El resultado se expresa en longitud, en el sistema de unidades del proyecto.',
    description: 'Aparece cuando hay al menos un espacio cerrado, rectángulo, línea o pared con lados rectos.',
    isAvailable: (drawing) => straightRunItems(drawing).length > 0,
    evaluate: (drawing) => withTotal(straightRunItems(drawing)),
  }),
  Object.freeze({
    id: 'surface_angles',
    role: null,
    label: 'Ángulos de uniones',
    kind: 'angle',
    summary: 'Ángulos interiores en cada vértice de espacios cerrados y rectángulos dibujados.',
    detail: 'Mide el ángulo interior (de 0° a 360°) en cada vértice de los espacios cerrados y rectángulos, tanto de Piso como de Cielo, tomado por el lado interior del polígono: en vértices cóncavos es mayor que 180° y en un rectángulo los cuatro vértices son de 90°. Los valores se listan por vértice y no se suman.',
    description: 'Aparece cuando hay al menos un espacio cerrado o rectángulo.',
    criterion: 'Ángulo interior en cada vértice (0–360°), medido por el lado interior del polígono; en vértices cóncavos es mayor que 180°.',
    isAvailable: (drawing) => (roomsModel(drawing).length + rectsModel(drawing).length) > 0,
    evaluate: (drawing) => ({ items: surfaceAngleItems(drawing) }),
  }),
  Object.freeze({
    id: 'wall_area_face',
    role: 'wall',
    label: 'Área de pared · una cara',
    kind: 'area',
    summary: 'Área de una cara de cada pared dibujada (largo × alto − vanos).',
    detail: 'Por cada pared dibujada calcula largo × alto (8 ft de alto si la pared no tiene altura) y le resta el área de los vanos (puertas y ventanas) anclados a ella, sin bajar de cero. Suma el resultado de todas las paredes en pies cuadrados y lo muestra en el sistema de unidades del proyecto.',
    description: 'Aparece cuando hay al menos una pared con altura mayor que cero.',
    criterion: 'Por pared: máximo entre 0 y largo × alto − área de vanos (altura 8 ft si faltara).',
    isAvailable: (drawing) => wallsModel(drawing).some((wall) => wall.height > 0),
    evaluate: (drawing) => wallAreaItems(drawing, false),
  }),
  Object.freeze({
    id: 'wall_area_all',
    role: 'wall',
    label: 'Área de pared · todas las caras',
    kind: 'area',
    summary: 'Área de todas las caras de cada pared dibujada (largo × alto − vanos) × caras.',
    detail: 'Por cada pared dibujada calcula el área neta: largo × alto (8 ft de alto si la pared no tiene altura) menos el área de los vanos anclados a ella, sin bajar de cero; después la multiplica por sus caras (1 o 2, según el campo Caras de la pared). Suma el resultado de todas las paredes en pies cuadrados y lo muestra en el sistema de unidades del proyecto.',
    description: 'Aparece cuando hay al menos una pared con altura mayor que cero.',
    criterion: 'Por pared: máximo entre 0 y largo × alto − área de vanos, multiplicado por sus caras (1 o 2).',
    isAvailable: (drawing) => wallsModel(drawing).some((wall) => wall.height > 0),
    evaluate: (drawing) => wallAreaItems(drawing, true),
  }),
  Object.freeze({
    id: 'wall_length',
    role: 'wall',
    label: 'Longitud de pared',
    kind: 'length',
    summary: 'Longitud total de las paredes dibujadas.',
    detail: 'Suma la distancia de extremo a extremo de cada pared dibujada, sin descontar vanos. El resultado se expresa en longitud, en el sistema de unidades del proyecto.',
    description: 'Aparece cuando hay al menos una pared dibujada.',
    isAvailable: (drawing) => wallsModel(drawing).some((wall) => wall.length > MIN_EDGE_FT),
    evaluate: (drawing) => wallLengthItems(drawing),
  }),
  Object.freeze({
    id: 'wall_angles',
    role: null,
    label: 'Ángulos de pared',
    kind: 'angle',
    summary: 'Ángulos entre pares de paredes que comparten una unión.',
    detail: 'En cada unión donde dos o más paredes comparten un extremo (tolerancia 0.01 ft), mide el ángulo de 0° a 180° entre cada par de paredes, tomando como referencia las direcciones que salen de la unión. Los valores se listan por par de paredes y no se suman.',
    description: 'Aparece cuando al menos dos paredes comparten un extremo.',
    criterion: 'Ángulo entre 0° y 180° entre las dos paredes que comparten un extremo, medido entre las direcciones que salen de la unión (tolerancia 0.01 ft).',
    isAvailable: (drawing) => wallAngleItems(drawing).length > 0,
    evaluate: (drawing) => ({ items: wallAngleItems(drawing) }),
  }),
]);

export const CALCULATION_IDS = Object.freeze(CALCULATIONS.map((item) => item.id));

export function getCalculation(id) {
  return CALCULATIONS.find((item) => item.id === id) || null;
}

export function isCalculationAvailable(calcId, drawing) {
  const definition = getCalculation(calcId);
  return Boolean(definition && definition.isAvailable(drawing));
}

// Tolerant normalization of the persisted list: drops unknown calcIds and
// duplicates, repairs missing/duplicate ids. Anything that is not an array
// (missing or legacy data) means "no realized calculations".
export function normalizeCalculations(raw) {
  if (!Array.isArray(raw)) return [];
  const seenCalcs = new Set();
  const seenIds = new Set();
  const result = [];
  for (const item of raw) {
    if (!isObject(item)) continue;
    const calcId = typeof item.calcId === 'string' && CALCULATION_IDS.includes(item.calcId) ? item.calcId : null;
    if (!calcId || seenCalcs.has(calcId)) continue;
    let id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : '';
    if (!id || seenIds.has(id)) id = newId('calc');
    seenCalcs.add(calcId);
    seenIds.add(id);
    result.push({ id, calcId });
  }
  return result;
}

// Integral evaluation of one calculation against a drawing:
// { calcId, label, role, roleLabel, kind, summary, detail, description,
//   criterion?, available, hasTotal, total: number|null,
//   items: [{ label, value, detail? }] }
// When the calculation is unavailable the result is honest: available=false,
// total=null ("—" in the UI) and an empty item list.
export function evaluateCalculation(calcId, drawing) {
  const definition = getCalculation(calcId);
  if (!definition) {
    return {
      calcId: typeof calcId === 'string' ? calcId : null,
      label: '',
      role: null,
      roleLabel: '',
      kind: 'count',
      summary: '',
      detail: '',
      description: '',
      available: false,
      hasTotal: false,
      total: null,
      items: [],
      source: 'drawing',
    };
  }
  const base = {
    calcId: definition.id,
    label: definition.label,
    role: definition.role || null,
    roleLabel: roleLabel(definition.role),
    kind: definition.kind,
    summary: localizeRoleText(definition.summary || ''),
    detail: localizeRoleText(definition.detail || ''),
    description: localizeRoleText(definition.description),
    source: 'drawing',
    ...(definition.criterion ? { criterion: definition.criterion } : {}),
  };
  if (!definition.isAvailable(drawing)) {
    return {
      ...base,
      available: false,
      hasTotal: false,
      total: null,
      items: [],
    };
  }
  const evaluation = definition.evaluate(drawing) || {};
  const rawItems = Array.isArray(evaluation.items) ? evaluation.items : [];
  const items = rawItems
    .filter((item) => isObject(item) && Number.isFinite(item.value))
    .map((item) => ({
      label: typeof item.label === 'string' ? item.label : '',
      value: item.value,
      ...(typeof item.detail === 'string' && item.detail ? { detail: item.detail } : {}),
    }));
  const hasTotal = Object.prototype.hasOwnProperty.call(evaluation, 'total')
    && evaluation.total !== null
    && evaluation.total !== undefined
    && Number.isFinite(Number(evaluation.total));
  const total = hasTotal ? Number(evaluation.total) : (definition.kind === 'angle' ? null : sumItems(items));
  return {
    ...base,
    available: true,
    hasTotal: definition.kind !== 'angle',
    total: definition.kind === 'angle' ? null : (Number.isFinite(total) ? total : sumItems(items)),
    items,
  };
}

// --- Display helpers -----------------------------------------------------------

// Formats a canonical value (sq ft / ft / degrees) in the project unit system.
export function formatCalculationValue(kind, value, unitSystem) {
  const number = Number(value);
  if (value === null || value === undefined || !Number.isFinite(number)) return '—';
  if (kind === 'area') return formatArea(number, unitSystem);
  if (kind === 'length') return formatLength(number, unitSystem);
  if (kind === 'volume') return formatVolume(number, unitSystem);
  if (kind === 'weight') return formatWeight(number, unitSystem);
  if (kind === 'angle') return `${formatNumber(number, 1)}°`;
  if (kind === 'count') {
    const rounded = Math.round((number + Number.EPSILON) * 100) / 100;
    if (Object.is(rounded, -0) || rounded === 0) return '0 EA';
    if (Number.isInteger(rounded)) return `${formatNumber(rounded, 0)} EA`;
    return `${formatNumber(rounded, 2).replace(/0+$/, '').replace(/\.$/, '')} EA`;
  }
  return formatNumber(number, 2);
}

// Short unit label for the available-calculations list.
export function calculationUnitLabel(kind, unitSystem) {
  const system = getUnitSystem(unitSystem);
  if (kind === 'area') return system.areaUnit;
  if (kind === 'length') {
    if (system.id === 'm') return 'm';
    if (system.id === 'in') return 'in';
    if (system.id === 'ft_in_frac') return 'ft / in';
    return 'ft';
  }
  if (kind === 'volume') return system.id === 'm' ? 'm³' : 'CF';
  if (kind === 'count') return 'EA';
  if (kind === 'weight') return system.id === 'm' ? 'kg' : 'lb';
  if (kind === 'angle') return '°';
  return '';
}

export function calculationKindLabel(kind) {
  if (kind === 'area') return 'Área';
  if (kind === 'length') return 'Longitud';
  if (kind === 'volume') return 'Volumen';
  if (kind === 'count') return 'Unidad';
  if (kind === 'weight') return 'Peso';
  if (kind === 'angle') return 'Ángulo';
  return '';
}

// --- Project totals --------------------------------------------------------------

// A measurement contributes to the project totals only when it is a measured
// plan included in totals, with a drawing and at least one realized
// calculation (replaces the old calculationEnabled switch). With the explicit
// opt-in { includeManualCalcs: true } (default false; the PDF keeps the default
// output), a note included in totals with at least one manual calculation
// also contributes.
export function measurementCountsInTotals(measurement, options = {}) {
  if (!measurement) return false;
  if (measurement.mode === 'measured') {
    return Boolean(
      measurement.includeInTotals === true
      && measurement.hasDrawing === true
      && Array.isArray(measurement.calculations)
      && measurement.calculations.length > 0,
    );
  }
  if (measurement.mode === 'note' && isObject(options) && options.includeManualCalcs === true) {
    return Boolean(
      measurement.includeInTotals === true
      && normalizeManualCalcs(measurement.manualCalcs).length > 0,
    );
  }
  return false;
}

// Project consolidated geometry totals: sum of the consolidated geometry of
// every measurement that counts. Adds counted_measurements so screens can
// show an honest "—" when none counts. The same opt-in options of
// measurementCountsInTotals are forwarded (manual calculations add no drawing
// geometry; they only add their measurement to the count).
export function consolidateMeasurements(measurements, options = {}) {
  const list = Array.isArray(measurements) ? measurements : [];
  const counted = list.filter((measurement) => measurementCountsInTotals(measurement, options));
  const totals = sumConsolidated(counted.map(consolidateMeasurement));
  return { ...totals, counted_measurements: counted.length };
}

export {
  consolidateDrawing,
  consolidateMeasurement,
  createEmptyConsolidated,
};
