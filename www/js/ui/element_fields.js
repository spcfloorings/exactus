// Shared field metadata for the selected drawing element: human labels per
// element kind, numeric field specs (getters in feet, read-only info) and
// informational notes. Used by the centered element edit dialog
// (ui/element_edit_dialog.js) to show and validate the same fields. Pure view
// metadata: no DOM, no storage,
// no mutations (edits go through canvas/element_edit.js).

import { formatLength } from '../core/units.js';
import { roleLabel } from '../core/roles.js';
import { toPoint } from '../canvas/drawing_render.js';
import {
  ANNOTATION_SUBTYPE_LABELS,
  DIMENSION_DEFAULT_OFFSET_FT,
  OPENING_DEFAULTS,
  WALL_DEFAULT_HEIGHT_FT,
  WALL_DEFAULT_THICKNESS_FT,
  isAnnotationSubtype,
} from '../canvas/tools.js';
import { getAnnotationSymbol } from '../data/annotation_symbols.js';

export const ELEMENT_NAME_REQUIRED = 'Escribe un nombre para el elemento.';
export const INSPECTOR_EMPTY_HINT = 'Selecciona un elemento en el plano para ver y editar sus propiedades.';

export const OPENING_TYPE_OPTIONS = Object.freeze([
  Object.freeze({
    type: 'door',
    label: 'Puerta',
    icon: 'opening',
    tip: 'Puerta — vano de paso de 2\'8" de ancho por 6\'8" de alto; toca una pared para colocarla.',
  }),
  Object.freeze({
    type: 'window',
    label: 'Ventana',
    icon: 'window',
    tip: 'Ventana — vano de 3 pies de ancho por 4 de alto con antepecho de 3 pies; toca una pared para colocarla.',
  }),
]);

// Wall faces (1 | 2): the wall area discounts openings on every face.
export const WALL_FACE_OPTIONS = Object.freeze([
  Object.freeze({
    value: 1,
    label: '1 cara',
    tip: '1 cara — el área de pared descuenta los vanos una sola vez.',
  }),
  Object.freeze({
    value: 2,
    label: '2 caras',
    tip: '2 caras — el área de pared descuenta los vanos en cada cara y multiplica por 2.',
  }),
]);

// Surface role options of closed spaces and rectangles ('floor' | 'ceiling').
// Labels come from the global role registry (renaming Piso/Techo updates UI).
export function surfaceOptions() {
  const floor = roleLabel('floor') || 'Piso';
  const ceiling = roleLabel('ceiling') || 'Techo';
  return [
    Object.freeze({
      value: 'floor',
      label: floor,
      tip: `${floor} — cuenta en los cálculos de esta superficie (área y perímetro).`,
    }),
    Object.freeze({
      value: 'ceiling',
      label: ceiling,
      tip: `${ceiling} — cuenta en los cálculos de esta superficie (área y perímetro).`,
    }),
  ];
}

// Static default snapshot kept for callers that only need base labels.
export const SURFACE_OPTIONS = Object.freeze(surfaceOptions());

export const WALL_FACES_HINT = 'El área de pared descuenta los vanos en cada cara.';
export const SURFACE_HINT = 'Solo aplica a espacios cerrados y rectángulos.';

export function hasFacesControl(info) {
  return Boolean(info && info.kind === 'wall');
}

export function hasSurfaceControl(info) {
  return Boolean(info && (info.kind === 'room' || (info.kind === 'shape' && info.type === 'rect')));
}

export function wallFacesOf(element) {
  return Number(element && element.faces) === 2 ? 2 : 1;
}

export function surfaceOf(element) {
  return element && element.surface === 'ceiling' ? 'ceiling' : 'floor';
}

export function wallEndsOf(element) {
  if (!element) return null;
  const a = toPoint(element.a) || toPoint(element.start);
  const b = toPoint(element.b) || toPoint(element.end);
  return a && b ? { a, b } : null;
}

export function pointsOf(element) {
  if (!element || !Array.isArray(element.points)) return [];
  return element.points.map(toPoint).filter(Boolean);
}

function distance(a, b) {
  return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : NaN;
}

function finiteOr(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

// Selection info of an annotation shape carries the annotation subtype
// (ink | arrow | ellipse | dotted | stamp) as info.type; elements carry
// type:'annotation' plus their subtype.
export function isAnnotationInfo(info) {
  return Boolean(info && info.kind === 'shape' && isAnnotationSubtype(info.type));
}

export function isAnnotationElement(element) {
  return Boolean(
    element
    && typeof element === 'object'
    && element.type === 'annotation'
    && isAnnotationSubtype(element.subtype),
  );
}

export function typeLabelFor(info) {
  if (!info) return 'Elemento';
  if (info.kind === 'opening') return info.type === 'window' ? 'Ventana' : 'Puerta';
  if (info.kind === 'room') return 'Espacio cerrado';
  if (info.kind === 'wall') return 'Pared';
  if (info.kind === 'dimension') return 'Cota';
  if (isAnnotationInfo(info)) return ANNOTATION_SUBTYPE_LABELS[info.type];
  if (info.kind === 'shape') {
    if (info.type === 'rect') return 'Rectángulo';
    if (info.type === 'freehand') return 'Trazo';
    if (info.type === 'polyline') return 'Polilínea';
    return 'Línea';
  }
  return 'Elemento';
}

export function elementKindLower(info) {
  return typeLabelFor(info).toLowerCase();
}

export function noteFor(info) {
  if (info.kind === 'room') {
    return 'Arrastra un vértice en el plano para moverlo; toca el punto medio de un lado (+) para añadir otro. Para quitar un vértice, actívalo y usa Quitar vértice en la barra. Su área y perímetro se consultan en la pestaña Cálculos.';
  }
  if (isAnnotationInfo(info)) {
    return 'Es una anotación de marca: no participa en los cálculos ni en los materiales. Arrástrala en el plano para moverla; aquí solo puedes cambiar su nombre.';
  }
  if (info.kind === 'shape' && info.type === 'freehand') {
    return 'El trazo se mueve arrastrándolo en el plano; no tiene medidas editables.';
  }
  if (info.kind === 'shape' && info.type !== 'line' && info.type !== 'rect') {
    return 'Este elemento no tiene medidas editables.';
  }
  return '';
}

function polylineDistanceFt(points) {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    total += Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y);
  }
  return total;
}

// Read-only informative rows for the centered "Editar" dialog of an
// annotation (name is the only editable field; there are no geometric
// inputs). Returns [] for regular drawing elements.
export function annotationDetails(element, unitSystem) {
  if (!isAnnotationElement(element)) return [];
  const format = (value) => (Number.isFinite(value) ? formatLength(value, unitSystem) : '—');
  const rows = [];
  if (element.subtype === 'ink') {
    rows.push({ label: 'Tipo', value: element.highlighter === true ? 'Trazo de resaltador' : 'Trazo de pluma' });
    rows.push({ label: 'Puntos', value: String(Array.isArray(element.points) ? element.points.length : 0) });
  } else if (element.subtype === 'arrow') {
    const a = toPoint(element.a);
    const b = toPoint(element.b);
    rows.push({ label: 'Tipo', value: 'Flecha' });
    rows.push({ label: 'Longitud', value: format(a && b ? Math.hypot(b.x - a.x, b.y - a.y) : NaN) });
  } else if (element.subtype === 'ellipse') {
    const a = toPoint(element.a);
    const b = toPoint(element.b);
    rows.push({ label: 'Tipo', value: 'Elipse' });
    rows.push({ label: 'Ancho', value: format(a && b ? Math.abs(b.x - a.x) : NaN) });
    rows.push({ label: 'Alto', value: format(a && b ? Math.abs(b.y - a.y) : NaN) });
  } else if (element.subtype === 'dotted') {
    rows.push({ label: 'Tipo', value: 'Línea punteada' });
    rows.push({ label: 'Longitud', value: format(polylineDistanceFt(pointsOf(element))) });
  } else if (element.subtype === 'stamp') {
    const symbol = getAnnotationSymbol(element.symbolId);
    rows.push({ label: 'Tipo', value: 'Símbolo' });
    rows.push({ label: 'Símbolo', value: symbol ? symbol.label : '—' });
    rows.push({ label: 'Tamaño', value: format(finiteOr(element.size, NaN)) });
  }
  rows.push({ label: 'Cálculos', value: 'No participa' });
  return rows;
}

// Numeric field specs per element kind. Every getter returns a length in ft
// (or NaN when the element lacks it) which is formatted in the active system.
export function fieldSpecsFor(info) {
  // Annotations have no geometric inputs: only the name and read-only details.
  if (isAnnotationInfo(info)) return [];
  if (info.kind === 'wall') {
    return [
      { key: 'length', label: 'Longitud', get: (element) => { const ends = wallEndsOf(element); return distance(ends && ends.a, ends && ends.b); } },
      { key: 'height', label: 'Altura', get: (element) => finiteOr(element.height, WALL_DEFAULT_HEIGHT_FT) },
      { key: 'thickness', label: 'Grosor', get: (element) => finiteOr(element.thickness, WALL_DEFAULT_THICKNESS_FT) },
    ];
  }
  if (info.kind === 'shape' && info.type === 'line') {
    return [
      { key: 'length', label: 'Longitud', get: (element) => { const pts = pointsOf(element); return distance(pts[0], pts[1]); } },
    ];
  }
  if (info.kind === 'shape' && info.type === 'rect') {
    return [
      { key: 'width', label: 'Ancho', get: (element) => { const pts = pointsOf(element); return pts.length === 2 ? Math.abs(pts[1].x - pts[0].x) : NaN; } },
      { key: 'height', label: 'Alto', get: (element) => { const pts = pointsOf(element); return pts.length === 2 ? Math.abs(pts[1].y - pts[0].y) : NaN; } },
    ];
  }
  if (info.kind === 'dimension') {
    return [
      { key: 'length', label: 'Distancia A-B', get: (element) => { const ends = wallEndsOf(element); return distance(ends && ends.a, ends && ends.b); } },
      {
        key: 'offset',
        label: 'Desplazamiento',
        hint: 'Separación perpendicular de la línea de cota (puede ser negativa).',
        allowZero: true,
        allowNegative: true,
        get: (element) => finiteOr(element.offset, DIMENSION_DEFAULT_OFFSET_FT),
      },
    ];
  }
  if (info.kind === 'opening') {
    const defaults = OPENING_DEFAULTS[info.type === 'window' ? 'window' : 'door'];
    return [
      { key: 'width', label: 'Ancho', get: (element) => finiteOr(element.width, defaults.width) },
      { key: 'height', label: 'Alto', get: (element) => finiteOr(element.height, defaults.height) },
      { key: 'sill', label: 'Antepecho', hint: 'Altura del vano sobre el piso.', allowZero: true, get: (element) => finiteOr(element.sill, defaults.sill) },
      {
        key: 'position',
        label: 'Posición en la pared',
        hint: 'Distancia desde el inicio de la pared al centro del vano.',
        get: (element) => finiteOr(element.offset, NaN),
      },
    ];
  }
  return [];
}

// Formats the current value of a field spec in the project unit system ('' when
// the element has no value for it).
export function formatSpecValue(spec, element, unitSystem) {
  if (!spec || !element) return '';
  const raw = spec.get(element);
  return Number.isFinite(raw) ? formatLength(raw, unitSystem) : '';
}
