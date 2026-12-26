// Inspection and remodeling symbols ("sellos") for canvas annotations. Pure
// data: each symbol carries the inner markup of a 24x24 SVG icon drawn with
// simple strokes, so any view can render it with:
//   <svg viewBox="0 0 24 24">${symbol.svg}</svg>
// No DOM, no storage and no text inside the icons.
//
// Symbol shape: { id, label (Spanish UI label), svg (inner markup string) }

const STROKE_GROUP =
  'fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"';

function icon(content) {
  return `<g ${STROKE_GROUP}>${content}</g>`;
}

export const ANNOTATION_SYMBOLS = Object.freeze([
  {
    id: 'crack',
    label: 'Grieta',
    svg: icon('<path d="M13 2 L10 7 L14 10 L9 14 L13 17 L10 22"/><path d="M10 7 L6 9"/>'),
  },
  {
    id: 'moisture',
    label: 'Humedad',
    svg: icon(
      '<path d="M12 3 C8.5 7.5 6 10.6 6 13.5 A6 6 0 0 0 18 13.5 C18 10.6 15.5 7.5 12 3 Z"/><path d="M9.5 14.5 A2.5 2.5 0 0 0 12 17"/>',
    ),
  },
  {
    id: 'outlet',
    label: 'Enchufe',
    svg: icon(
      '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 9 V12"/><path d="M15 9 V12"/><circle cx="12" cy="16" r="1"/>',
    ),
  },
  {
    id: 'light',
    label: 'Luz',
    svg: icon(
      '<circle cx="12" cy="9" r="5.5"/><path d="M9.5 17 H14.5"/><path d="M10.5 20 H13.5"/><path d="M12 2 V3.5"/><path d="M5.2 4.7 L6.2 5.7"/><path d="M18.8 4.7 L17.8 5.7"/>',
    ),
  },
  {
    id: 'switch',
    label: 'Interruptor',
    svg: icon('<rect x="3" y="7" width="18" height="10" rx="5"/><circle cx="16" cy="12" r="3"/>'),
  },
  {
    id: 'water_valve',
    label: 'Llave de agua',
    svg: icon(
      '<circle cx="12" cy="9" r="5.5"/><path d="M12 3.5 V14.5"/><path d="M6.5 9 H17.5"/><path d="M12 14.5 V20"/><path d="M9 21 H15"/>',
    ),
  },
  {
    id: 'change',
    label: 'Cambio',
    svg: icon('<path d="M4 20 L5 15 L16 4 L20 8 L9 19 Z"/><path d="M13 7 L17 11"/>'),
  },
  {
    id: 'review',
    label: 'Revisar',
    svg: icon('<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.2 15.2 L21 21"/>'),
  },
  {
    id: 'measure',
    label: 'Medir',
    svg: icon(
      '<rect x="2" y="8" width="20" height="8" rx="1.5"/><path d="M6 8 V11"/><path d="M10 8 V13"/><path d="M14 8 V11"/><path d="M18 8 V13"/>',
    ),
  },
]);

export function getAnnotationSymbol(id) {
  if (typeof id !== 'string') return null;
  const key = id.trim();
  if (!key) return null;
  for (const symbol of ANNOTATION_SYMBOLS) {
    if (symbol.id === key) return symbol;
  }
  return null;
}
