// Pure geometry engine for Exactus (Phase 3): closed-space areas and
// perimeters (Shoelace), segment lengths, wall gross/opening/net areas and
// per-measurement consolidated totals. Canonical units are feet (length) and
// square feet (area). No DOM, no storage and no global state; every function
// tolerates missing or malformed data and never returns NaN.
//
// Drawing model (see canvas/tools.js and canvas/drawing_render.js):
//   rooms:      { id, name?, points: [{x,y}|[x,y], ...] }         closed polygon
//   walls:      { id, name?, a|start, b|end, thickness?, height? }
//               height in ft (defaults to 8 ft when missing)
//   openings:   { id, wallId|wall, width?, height?, ... }        ft (anchored)
//   dimensions: { id, a|start, b|end, offset? }                  offset in ft
//   shapes:     { id, type:'line'|'rect'|..., points: [...] }
//
// Formulas (especificacion_tecnica.txt section 5):
//   closed space area      = |Shoelace| in sq ft (tolerant to self-crossings)
//   closed space perimeter = sum of edges including the closing side (ft)
//   wall length            = |B - A| (ft)
//   wall gross area        = length * height (sq ft)
//   wall openings area     = sum(width * height) of openings on that wall
//   wall net area          = max(0, gross - openings)
//   consolidated           total_area_sq_ft, total_perimeter_ft,
//                          total_wall_len_ft, total_net_wall_sq_ft
//                          (+ total_gross_wall_sq_ft, total_openings_sq_ft).

// Mirrors the documented default wall height used by the canvas tools and
// the inspector (8 ft) so bare imported walls still have an honest area.
export const DEFAULT_WALL_HEIGHT_FT = 8;

export const CONSOLIDATED_KEYS = Object.freeze([
  'total_area_sq_ft',
  'total_perimeter_ft',
  'total_wall_len_ft',
  'total_net_wall_sq_ft',
  'total_gross_wall_sq_ft',
  'total_openings_sq_ft',
]);

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return NaN;
  const number = Number(value);
  return Number.isFinite(number) ? number : NaN;
}

function nonNegative(value) {
  const number = finiteNumber(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

// Accepts { x, y } or [x, y] points; returns { x, y } or null.
export function toPoint(value) {
  if (!value) return null;
  let x;
  let y;
  if (Array.isArray(value)) {
    x = finiteNumber(value[0]);
    y = finiteNumber(value[1]);
  } else if (isObject(value)) {
    x = finiteNumber(value.x);
    y = finiteNumber(value.y);
  } else {
    return null;
  }
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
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

function endsOf(element) {
  if (!isObject(element)) return null;
  const a = toPoint(element.a) || toPoint(element.start);
  const b = toPoint(element.b) || toPoint(element.end);
  return a && b ? { a, b } : null;
}

// --- Segments, polygons and rooms --------------------------------------------

// Distance between two points in ft (0 when either point is invalid).
export function segmentLength(a, b) {
  const from = toPoint(a);
  const to = toPoint(b);
  if (!from || !to) return 0;
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  return Number.isFinite(length) ? length : 0;
}

// Absolute Shoelace area in sq ft. Fewer than 3 valid points -> 0. Simple
// self-intersecting polygons still yield a finite area (no NaN).
export function polygonArea(points) {
  const pts = toPointList(points);
  if (pts.length < 3) return 0;
  let sum = 0;
  for (let index = 0; index < pts.length; index += 1) {
    const a = pts[index];
    const b = pts[(index + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  const area = Math.abs(sum) / 2;
  return Number.isFinite(area) ? area : 0;
}

// Closed polygon perimeter in ft: every edge plus the closing side.
export function polygonPerimeter(points) {
  const pts = toPointList(points);
  if (pts.length < 3) return 0;
  let total = 0;
  for (let index = 0; index < pts.length; index += 1) {
    total += segmentLength(pts[index], pts[(index + 1) % pts.length]);
  }
  return total;
}

// Open polyline length in ft (no closing side).
export function polylineLength(points) {
  const pts = toPointList(points);
  if (pts.length < 2) return 0;
  let total = 0;
  for (let index = 1; index < pts.length; index += 1) {
    total += segmentLength(pts[index - 1], pts[index]);
  }
  return total;
}

function roomPoints(room) {
  return isObject(room) && Array.isArray(room.points) ? room.points : [];
}

export function roomArea(room) {
  return polygonArea(roomPoints(room));
}

export function roomPerimeter(room) {
  return polygonPerimeter(roomPoints(room));
}

// --- Walls, openings, dimensions and shapes ----------------------------------

// Wall A-B length in ft.
export function wallLength(wall) {
  const ends = endsOf(wall);
  return ends ? segmentLength(ends.a, ends.b) : 0;
}

// Manual dimension A-B distance in ft.
export function dimensionLength(dimension) {
  const ends = endsOf(dimension);
  return ends ? segmentLength(ends.a, ends.b) : 0;
}

// Reference line shape length in ft (first two points).
export function lineLength(shape) {
  if (!isObject(shape) || !Array.isArray(shape.points)) return 0;
  const points = toPointList(shape.points);
  return points.length >= 2 ? segmentLength(points[0], points[1]) : 0;
}

// Wall height in ft; missing/invalid heights fall back to the 8 ft default.
export function wallHeight(wall) {
  const value = finiteNumber(wall && wall.height);
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_WALL_HEIGHT_FT;
}

// Opening area in sq ft: width * height. Missing or non-positive sizes
// contribute 0 (no invented sizes at calculation time).
export function openingArea(opening) {
  if (!isObject(opening)) return 0;
  return nonNegative(opening.width) * nonNegative(opening.height);
}

// Wall id an opening is anchored to (wallId, with 'wall' alias).
export function openingWallId(opening) {
  if (!isObject(opening)) return null;
  if (typeof opening.wallId === 'string' && opening.wallId) return opening.wallId;
  if (typeof opening.wall === 'string' && opening.wall) return opening.wall;
  return null;
}

// Gross wall area in sq ft: length * height.
export function wallGrossArea(wall) {
  if (!isObject(wall)) return 0;
  return wallLength(wall) * wallHeight(wall);
}

// Sum of opening areas anchored to one wall, in sq ft.
export function wallOpeningsArea(wall, openings = []) {
  if (!isObject(wall) || typeof wall.id !== 'string' || !wall.id || !Array.isArray(openings)) return 0;
  let total = 0;
  for (const opening of openings) {
    if (!isObject(opening)) continue;
    if (openingWallId(opening) !== wall.id) continue;
    total += openingArea(opening);
  }
  return total;
}

// Net wall area in sq ft: max(0, gross - openings).
export function wallNetArea(wall, openings = []) {
  return Math.max(0, wallGrossArea(wall) - wallOpeningsArea(wall, openings));
}

// Wall breakdown used by the inspector/PDF in later phases.
export function measureWall(wall, openings = []) {
  const length = wallLength(wall);
  const height = wallHeight(wall);
  const gross = isObject(wall) ? length * height : 0;
  const openingsArea = wallOpeningsArea(wall, openings);
  return {
    length_ft: length,
    height_ft: height,
    gross_area_sq_ft: gross,
    openings_area_sq_ft: openingsArea,
    net_area_sq_ft: Math.max(0, gross - openingsArea),
  };
}

// --- Totals over lists ---------------------------------------------------------

function sumBy(list, getValue) {
  if (!Array.isArray(list)) return 0;
  let total = 0;
  for (const item of list) total += getValue(item);
  return Number.isFinite(total) ? total : 0;
}

export function totalRoomArea(rooms) {
  return sumBy(rooms, roomArea);
}

export function totalRoomPerimeter(rooms) {
  return sumBy(rooms, roomPerimeter);
}

export function totalWallLength(walls) {
  return sumBy(walls, wallLength);
}

export function totalGrossWallArea(walls) {
  return sumBy(walls, wallGrossArea);
}

export function totalOpeningsArea(openings) {
  return sumBy(openings, openingArea);
}

export function totalNetWallArea(walls, openings = []) {
  return sumBy(walls, (wall) => wallNetArea(wall, openings));
}

// --- Consolidated totals -------------------------------------------------------

export function createEmptyConsolidated() {
  return {
    total_area_sq_ft: 0,
    total_perimeter_ft: 0,
    total_wall_len_ft: 0,
    total_net_wall_sq_ft: 0,
    total_gross_wall_sq_ft: 0,
    total_openings_sq_ft: 0,
  };
}

// Consolidated geometry totals of one drawing (canonical ft / sq ft).
export function consolidateDrawing(drawing) {
  const source = isObject(drawing) ? drawing : {};
  const rooms = Array.isArray(source.rooms) ? source.rooms : [];
  const walls = Array.isArray(source.walls) ? source.walls : [];
  const openings = Array.isArray(source.openings) ? source.openings : [];
  return {
    total_area_sq_ft: totalRoomArea(rooms),
    total_perimeter_ft: totalRoomPerimeter(rooms),
    total_wall_len_ft: totalWallLength(walls),
    total_net_wall_sq_ft: totalNetWallArea(walls, openings),
    total_gross_wall_sq_ft: totalGrossWallArea(walls),
    total_openings_sq_ft: totalOpeningsArea(openings),
  };
}

// Consolidated geometry totals of one measurement (zeros when it has no drawing).
export function consolidateMeasurement(measurement) {
  if (!isObject(measurement)) return createEmptyConsolidated();
  return consolidateDrawing(measurement.drawing);
}

// Sums any list of consolidated objects key by key.
export function sumConsolidated(list) {
  const totals = createEmptyConsolidated();
  if (!Array.isArray(list)) return totals;
  for (const item of list) {
    if (!isObject(item)) continue;
    for (const key of CONSOLIDATED_KEYS) {
      const value = finiteNumber(item[key]);
      if (Number.isFinite(value)) totals[key] += value;
    }
  }
  return totals;
}
