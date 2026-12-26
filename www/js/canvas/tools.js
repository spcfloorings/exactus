// Drawing tool registry, element factories, automatic naming and freehand
// simplification for the 2D editor (Phases 2.2-2.3). Pure module: no DOM and
// no storage access. World coordinates are feet (x right, y down).
//
// Elements written here match the canonical drawing model painted by
// drawing_render.js and normalized by core/model.js:
//   rooms:      { id, name?, points: [{x,y}, ...], surface:'floor'|'ceiling' }
//   walls:      { id, name?, a, b, thickness, height, faces:1|2 }  thickness/height ft
//   openings:   { id, name, wallId, type:'door'|'window', offset, width, height, sill }
//               anchored to a wall; offset = ft from wall.a to the opening center
//   dimensions: { id, name, a, b, offset }                      offset = perpendicular ft
//   shapes:     { id, name?, type:'line'|'rect'|'freehand', closed?, points, surface? }
//               rect shapes also carry surface:'floor'|'ceiling'
// Rectangles store two opposite corners; freehand strokes store simplified
// sampled points.

import { newId } from '../core/ids.js';

// Documented defaults for new walls (editable later in Editar / Inspector).
export const WALL_DEFAULT_THICKNESS_FT = 0.5; // 6 in
export const WALL_DEFAULT_HEIGHT_FT = 8; // 8 ft
export const WALL_DEFAULT_FACES = 1;
// Vertex snap radius (screen px) used by the Pared tool so chained walls share
// the exact endpoint of an existing wall (tolerance converted to ft by scale).
export const WALL_VERTEX_SNAP_PX = 14;

// Documented defaults for openings (editable in the Phase 2.4 inspector).
// Door: 2'8" wide x 6'8" tall (32 in x 80 in) resting on the floor (sill 0).
// Window: 3 ft wide x 4 ft tall with a 3 ft sill.
export const DEFAULT_OPENING_TYPE = 'door';
export const OPENING_DEFAULTS = Object.freeze({
  door: Object.freeze({ width: 32 / 12, height: 80 / 12, sill: 0 }),
  window: Object.freeze({ width: 3, height: 4, sill: 3 }),
});

// Manual dimensions sit 1.5 ft off the measured segment A-B along the model's
// positive normal (-uy, ux) (the same one drawing_render.js paints).
export const DIMENSION_DEFAULT_OFFSET_FT = 1.5;

// Tool groups shown in the editor palette, in order. Annotations (openings
// and dimensions) live in their own group, apart from the drawing tools; the
// "Anotar" markup group (freehand ink, mark shapes and stamps) has its own
// rail group with a direct Pluma button and a "+" submenu for the rest.
export const TOOL_GROUPS = Object.freeze([
  Object.freeze({ id: 'selection', label: 'Selección', tools: Object.freeze(['select']) }),
  Object.freeze({ id: 'draw', label: 'Dibujo', tools: Object.freeze(['room', 'wall', 'line', 'rect', 'freehand']) }),
  Object.freeze({ id: 'annotations', label: 'Vanos y cotas', tools: Object.freeze(['opening', 'dimension']) }),
  Object.freeze({ id: 'markup', label: 'Anotar', tools: Object.freeze(['ink', 'arrow', 'ellipse', 'dotted', 'stamp']) }),
]);

// Annotation markup tools: pen/highlighter/eraser (ink), mark shapes and
// inspection stamps. Stored in drawing.shapes as type:'annotation', they
// never take part in calculations. The rail shows the direct Pluma button
// plus a "+" submenu holding ANNOTATION_SUBMENU_TOOLS.
export const ANNOTATION_TOOL_IDS = Object.freeze(['ink', 'arrow', 'ellipse', 'dotted', 'stamp']);
export const ANNOTATION_SUBMENU_TOOLS = Object.freeze(['arrow', 'ellipse', 'dotted', 'stamp']);
export const ANNOTATION_SUBTYPE_LABELS = Object.freeze({
  ink: 'Trazo',
  arrow: 'Flecha',
  ellipse: 'Elipse',
  dotted: 'Línea',
  stamp: 'Símbolo',
});

export function isAnnotationSubtype(subType) {
  return typeof subType === 'string' && Object.prototype.hasOwnProperty.call(ANNOTATION_SUBTYPE_LABELS, subType);
}

// Tool definitions: id, group, visible short label, SVG icon and subtle tip
// shown as a tooltip over the rail buttons.
export const TOOLS = Object.freeze([
  Object.freeze({
    id: 'select',
    group: 'selection',
    label: 'Seleccionar',
    icon: 'select',
    tip: 'Seleccionar — toca un elemento para elegirlo, arrástralo para moverlo o usa sus tiradores para editarlo; toca fuera para deseleccionar.',
  }),
  Object.freeze({
    id: 'room',
    group: 'draw',
    label: 'Espacio cerrado',
    icon: 'room',
    tip: 'Espacio cerrado — toca vértice a vértice una estancia; toca el primero o Cerrar para unir el polígono.',
  }),
  Object.freeze({
    id: 'wall',
    group: 'draw',
    label: 'Pared',
    icon: 'wall',
    tip: 'Pared — toca el punto inicial y luego el final; crea una pared de 6" de grosor y 8 pies de alto. La siguiente pared continúa desde el punto final y se une al vértice cercano.',
  }),
  Object.freeze({
    id: 'line',
    group: 'draw',
    label: 'Línea',
    icon: 'line',
    tip: 'Línea — toca el punto inicial y luego el final; se guarda como trazo recto de referencia.',
  }),
  Object.freeze({
    id: 'rect',
    group: 'draw',
    label: 'Rectángulo',
    icon: 'rect',
    tip: 'Rectángulo — arrastra de una esquina a la opuesta o toca dos esquinas; se guarda como forma de referencia.',
  }),
  Object.freeze({
    id: 'freehand',
    group: 'draw',
    label: 'Dibujo libre',
    icon: 'freehand',
    tip: 'Dibujo libre — arrastra el dedo o el lápiz para trazar una línea a mano alzada.',
  }),
  Object.freeze({
    id: 'opening',
    group: 'annotations',
    label: 'Vano',
    icon: 'opening',
    tip: 'Vano — elige Puerta o Ventana y toca una pared para anclarlo a ella; queda activo para colocar otro.',
  }),
  Object.freeze({
    id: 'dimension',
    group: 'annotations',
    label: 'Cota',
    icon: 'dimension',
    tip: 'Cota — toca el punto A y luego el punto B; mide la distancia entre ambos con su etiqueta.',
  }),
  Object.freeze({
    id: 'ink',
    group: 'markup',
    label: 'Pluma',
    icon: 'pencil',
    tip: 'Pluma — escribe o marca a mano alzada con el lápiz de la tablet (el dedo no pinta). En la barra superior eliges Pluma, Resaltador o Borrador, el grosor y el color de tinta.',
  }),
  Object.freeze({
    id: 'arrow',
    group: 'markup',
    label: 'Flecha',
    icon: 'arrow',
    tip: 'Flecha — toca el punto inicial y luego el final, o arrastra, para señalar algo en el plano. Es una anotación: no cuenta en los cálculos.',
  }),
  Object.freeze({
    id: 'ellipse',
    group: 'markup',
    label: 'Elipse',
    icon: 'ellipse',
    tip: 'Elipse — arrastra de una esquina a la opuesta o toca dos esquinas para rodear una zona como marca. No cuenta en los cálculos.',
  }),
  Object.freeze({
    id: 'dotted',
    group: 'markup',
    label: 'Línea punteada',
    icon: 'dotted',
    tip: 'Línea punteada — toca el punto inicial y luego el final (o arrastra) para marcar un límite o recorrido con trazo discontinuo. No cuenta en los cálculos.',
  }),
  Object.freeze({
    id: 'stamp',
    group: 'markup',
    label: 'Símbolo',
    icon: 'stamp',
    tip: 'Símbolo — elige un sello de inspección y su tamaño S, M o G en la barra superior y toca el plano para colocarlo; queda activo para colocar más. No cuenta en los cálculos.',
  }),
]);

export const TOOL_IDS = Object.freeze(TOOLS.map((tool) => tool.id));

export function getTool(id) {
  return TOOLS.find((tool) => tool.id === id) || null;
}

// --- Automatic names ---------------------------------------------------------

const NAME_PREFIXES = Object.freeze({
  room: 'Espacio',
  wall: 'Pared',
  line: 'Línea',
  rect: 'Rectángulo',
  freehand: 'Trazo',
  dimension: 'Cota',
});

function normalizedOpeningType(type) {
  return type === 'window' ? 'window' : 'door';
}

// Spanish element label for a model kind. Openings depend on their type:
// 'door' -> Puerta, 'window' -> Ventana, anything else -> Vano. Shapes use
// their shape type when given (Línea, Rectángulo, Trazo).
export function elementKindLabel(kind, subType = null) {
  if (kind === 'opening') {
    if (subType === 'window') return 'Ventana';
    if (subType === 'door') return 'Puerta';
    return 'Vano';
  }
  if (kind === 'shape' && isAnnotationSubtype(subType)) {
    return ANNOTATION_SUBTYPE_LABELS[subType];
  }
  if (kind === 'shape' || kind === 'line' || kind === 'rect' || kind === 'freehand') {
    return NAME_PREFIXES[subType] || (NAME_PREFIXES[kind] || 'Trazo');
  }
  return NAME_PREFIXES[kind] || 'Elemento';
}

function listForNaming(drawing, kind, subType = null) {
  if (!drawing || typeof drawing !== 'object') return [];
  if (kind === 'room') return Array.isArray(drawing.rooms) ? drawing.rooms : [];
  if (kind === 'wall') return Array.isArray(drawing.walls) ? drawing.walls : [];
  if (kind === 'shape') {
    const list = Array.isArray(drawing.shapes) ? drawing.shapes : [];
    if (isAnnotationSubtype(subType)) {
      return list.filter((item) => item && item.type === 'annotation' && item.subtype === subType);
    }
    // Regular reference shapes never share numbering with annotation strokes.
    return list.filter((item) => item && item.type !== 'annotation');
  }
  if (kind === 'dimension') return Array.isArray(drawing.dimensions) ? drawing.dimensions : [];
  if (kind === 'opening') {
    const list = Array.isArray(drawing.openings) ? drawing.openings : [];
    const wanted = normalizedOpeningType(subType);
    return list.filter((item) => item && normalizedOpeningType(item.type) === wanted);
  }
  return [];
}

// Next correlative name for a kind: "Espacio 1", "Pared 2", "Línea 1",
// "Puerta 1", "Ventana 2", "Cota 1"... subType selects the shape type, the
// opening type ('door'|'window') or null. Existing names are scanned so
// deleting an element never reuses its number.
export function nextElementName(drawing, kind, subType = null) {
  const resolved = kind === 'opening' ? normalizedOpeningType(subType) : subType;
  const prefix = elementKindLabel(kind, resolved);
  let max = 0;
  const head = `${prefix} `;
  for (const item of listForNaming(drawing, kind, resolved)) {
    if (!item || typeof item.name !== 'string') continue;
    const name = item.name.trim();
    if (!name.startsWith(head)) continue;
    const rest = name.slice(head.length);
    if (!/^\d+$/.test(rest)) continue;
    const value = Number(rest);
    if (Number.isSafeInteger(value) && value > max) max = value;
  }
  return `${prefix} ${max + 1}`;
}

// --- Geometry helpers and element factories ----------------------------------

function copyPoint(point) {
  return { x: point.x, y: point.y };
}

function copyPoints(points) {
  return points.map(copyPoint);
}

export function makeRoom(points, name) {
  return { id: newId('room'), name, surface: 'floor', points: copyPoints(points) };
}

export function makeWall(a, b, name) {
  return {
    id: newId('wall'),
    name,
    a: copyPoint(a),
    b: copyPoint(b),
    thickness: WALL_DEFAULT_THICKNESS_FT,
    height: WALL_DEFAULT_HEIGHT_FT,
    faces: WALL_DEFAULT_FACES,
  };
}

export function makeLine(a, b, name) {
  return { id: newId('line'), name, type: 'line', points: [copyPoint(a), copyPoint(b)], closed: false };
}

export function makeRect(a, b, name) {
  return {
    id: newId('rect'), name, type: 'rect', surface: 'floor',
    points: [copyPoint(a), copyPoint(b)], closed: true,
  };
}

// Nearest existing wall endpoint within toleranceFt of `point`
// ({ x, y } | null). Used by the Pared tool and its live preview so walls
// created from or ending at an existing vertex join it exactly. An optional
// excludePoint (the chain anchor) is ignored so a chain never snaps onto its
// own start point.
export function findWallEndpointSnap(drawing, point, toleranceFt, excludePoint = null) {
  if (!drawing || !Array.isArray(drawing.walls) || !point) return null;
  const tolerance = Number(toleranceFt);
  if (!Number.isFinite(tolerance) || tolerance <= 0) return null;
  let best = null;
  let bestDistance = Infinity;
  for (const wall of drawing.walls) {
    if (!wall || typeof wall !== 'object') continue;
    const candidates = [wall.a || wall.start, wall.b || wall.end];
    for (const candidate of candidates) {
      if (!candidate) continue;
      const x = Number(candidate.x);
      const y = Number(candidate.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (excludePoint && Math.abs(x - excludePoint.x) <= 1e-9 && Math.abs(y - excludePoint.y) <= 1e-9) continue;
      const distance = Math.hypot(x - point.x, y - point.y);
      if (distance <= tolerance && distance < bestDistance) {
        bestDistance = distance;
        best = { x, y };
      }
    }
  }
  return best;
}

export function makeFreehand(points, name) {
  return { id: newId('stroke'), name, type: 'freehand', points: copyPoints(points), closed: false };
}

// Opening factory: placement carries { wallId, type, offset, width?, height?, sill? }.
// Missing dimensions fall back to the documented defaults for the type.
export function makeOpening(placement, name) {
  const type = normalizedOpeningType(placement && placement.type);
  const defaults = OPENING_DEFAULTS[type];
  const widthValue = Number(placement && placement.width);
  const heightValue = Number(placement && placement.height);
  const sillValue = placement && placement.sill !== undefined && placement.sill !== null
    ? Number(placement.sill)
    : NaN;
  const offsetValue = placement ? Number(placement.offset) : NaN;
  return {
    id: newId('opening'),
    name,
    wallId: placement ? placement.wallId : null,
    type,
    offset: Number.isFinite(offsetValue) ? offsetValue : 0,
    width: Number.isFinite(widthValue) && widthValue > 0 ? widthValue : defaults.width,
    height: Number.isFinite(heightValue) && heightValue > 0 ? heightValue : defaults.height,
    sill: Number.isFinite(sillValue) ? sillValue : defaults.sill,
  };
}

// Manual dimension factory: A/B in world feet plus the perpendicular offset (ft).
export function makeDimension(a, b, name, offset = DIMENSION_DEFAULT_OFFSET_FT) {
  const numericOffset = Number(offset);
  return {
    id: newId('dimension'),
    name,
    a: copyPoint(a),
    b: copyPoint(b),
    offset: Number.isFinite(numericOffset) ? numericOffset : DIMENSION_DEFAULT_OFFSET_FT,
  };
}

// Unsigned polygon area in sq ft (Shoelace formula).
export function polygonArea(points) {
  if (!Array.isArray(points) || points.length < 3) return 0;
  let sum = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

// Total length of an open polyline in ft.
export function polylineLength(points) {
  if (!Array.isArray(points) || points.length < 2) return 0;
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    total += Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y);
  }
  return total;
}

// Light Ramer-Douglas-Peucker simplification for freehand strokes. The caller
// passes epsilon in world units (ft); endpoints are always kept.
export function simplifyFreehand(points, epsilonFt = 0) {
  if (!Array.isArray(points)) return [];
  const pts = points.filter((point) => (
    point && Number.isFinite(point.x) && Number.isFinite(point.y)
  ));
  if (pts.length <= 2) return copyPoints(pts);
  const epsilon = Number.isFinite(epsilonFt) && epsilonFt > 0 ? epsilonFt : 0;
  if (epsilon === 0) return copyPoints(pts);

  const keep = new Array(pts.length).fill(false);
  keep[0] = true;
  keep[pts.length - 1] = true;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    const a = pts[first];
    const b = pts[last];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    let maxDistance = 0;
    let farthest = -1;
    for (let index = first + 1; index < last; index += 1) {
      const point = pts[index];
      let distance;
      if (lengthSq === 0) {
        distance = Math.hypot(point.x - a.x, point.y - a.y);
      } else {
        const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq));
        distance = Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
      }
      if (distance > maxDistance) {
        maxDistance = distance;
        farthest = index;
      }
    }
    if (farthest !== -1 && maxDistance > epsilon) {
      keep[farthest] = true;
      stack.push([first, farthest], [farthest, last]);
    }
  }
  return pts.filter((_, index) => keep[index]).map(copyPoint);
}
