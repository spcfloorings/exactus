// Inline SVG line icons (stroke: currentColor, 24x24 grid, no external files,
// no emojis). Add new shapes here as later phases need them.

const SVG_NS = 'http://www.w3.org/2000/svg';

const ICONS = {
  plus: [
    ['path', { d: 'M12 5v14' }],
    ['path', { d: 'M5 12h14' }],
  ],
  'arrow-left': [
    ['path', { d: 'M19 12H5' }],
    ['path', { d: 'M11 18l-6-6 6-6' }],
  ],
  'chevron-right': [
    ['path', { d: 'M9 6l6 6-6 6' }],
  ],
  folder: [
    ['path', { d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' }],
  ],
  note: [
    ['path', { d: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z' }],
    ['path', { d: 'M14 3v5h5' }],
    ['path', { d: 'M9 13h6' }],
    ['path', { d: 'M9 17h4' }],
  ],
  draw: [
    ['path', { d: 'M4 20l4.5-1 10-10a2.12 2.12 0 0 0-3-3l-10 10z' }],
    ['path', { d: 'M13.5 7.5l3 3' }],
  ],
  measured: [
    ['path', { d: 'M4 15l11-11 5 5L9 20z' }],
    ['path', { d: 'M8.5 14.5l1.5 1.5' }],
    ['path', { d: 'M11 12l1.5 1.5' }],
    ['path', { d: 'M13.5 9.5l1.5 1.5' }],
  ],
  info: [
    ['circle', { cx: 12, cy: 12, r: 9 }],
    ['path', { d: 'M12 11v5' }],
    ['path', { d: 'M12 8h.01' }],
  ],
  download: [
    ['path', { d: 'M12 4v11' }],
    ['path', { d: 'M7 11l5 5 5-5' }],
    ['path', { d: 'M4 20h16' }],
  ],
  upload: [
    ['path', { d: 'M12 16V5' }],
    ['path', { d: 'M7 10l5-5 5 5' }],
    ['path', { d: 'M4 20h16' }],
  ],
  minus: [
    ['path', { d: 'M5 12h14' }],
  ],
  'zoom-in': [
    ['circle', { cx: 11, cy: 11, r: 7 }],
    ['path', { d: 'M21 21l-4.5-4.5' }],
    ['path', { d: 'M8 11h6' }],
    ['path', { d: 'M11 8v6' }],
  ],
  'zoom-out': [
    ['circle', { cx: 11, cy: 11, r: 7 }],
    ['path', { d: 'M21 21l-4.5-4.5' }],
    ['path', { d: 'M8 11h6' }],
  ],
  fit: [
    ['path', { d: 'M4 9V5a1 1 0 0 1 1-1h4' }],
    ['path', { d: 'M15 4h4a1 1 0 0 1 1 1v4' }],
    ['path', { d: 'M20 15v4a1 1 0 0 1-1 1h-4' }],
    ['path', { d: 'M9 20H5a1 1 0 0 1-1-1v-4' }],
  ],
  home: [
    ['path', { d: 'M4 11l8-7 8 7' }],
    ['path', { d: 'M6 10v9h12v-9' }],
  ],
  grid: [
    ['rect', { x: 3, y: 3, width: 18, height: 18, rx: 1.5 }],
    ['path', { d: 'M3 9h18' }],
    ['path', { d: 'M3 15h18' }],
    ['path', { d: 'M9 3v18' }],
    ['path', { d: 'M15 3v18' }],
  ],
  snap: [
    ['path', { d: 'M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4z' }],
    ['path', { d: 'M6 8h4' }],
    ['path', { d: 'M14 8h4' }],
  ],
  ortho: [
    ['path', { d: 'M5 19V5h14' }],
    ['path', { d: 'M5 12h7v7' }],
  ],
  'chevron-down': [
    ['path', { d: 'M6 9l6 6 6-6' }],
  ],
  'chevron-up': [
    ['path', { d: 'M6 15l6-6 6 6' }],
  ],
  select: [
    ['path', { d: 'M5 3.5l14 6.8-6.2 1.9-2.2 6.3z' }],
  ],
  room: [
    ['path', { d: 'M4 8l8-4 8 5-2.5 9h-11z' }],
  ],
  wall: [
    ['path', { d: 'M3 7h18' }],
    ['path', { d: 'M3 17h18' }],
    ['path', { d: 'M9 7v10' }],
    ['path', { d: 'M15 7v10' }],
  ],
  line: [
    ['path', { d: 'M5 19L19 5' }],
    ['circle', { cx: 5, cy: 19, r: 1.8 }],
    ['circle', { cx: 19, cy: 5, r: 1.8 }],
  ],
  rect: [
    ['rect', { x: 4, y: 6, width: 16, height: 12, rx: 1 }],
  ],
  freehand: [
    ['path', { d: 'M3 16c2-5 4-5 6-1s4 4 6-1 4-4 6 0' }],
  ],
  move: [
    ['path', { d: 'M12 3v18' }],
    ['path', { d: 'M3 12h18' }],
    ['path', { d: 'M9 6l3-3 3 3' }],
    ['path', { d: 'M9 18l3 3 3-3' }],
    ['path', { d: 'M6 9l-3 3 3 3' }],
    ['path', { d: 'M18 9l3 3-3 3' }],
  ],
  undo: [
    ['path', { d: 'M9 14L4 9l5-5' }],
    ['path', { d: 'M4 9h10a6 6 0 0 1 0 12h-3' }],
  ],
  redo: [
    ['path', { d: 'M15 14l5-5-5-5' }],
    ['path', { d: 'M20 9H10a6 6 0 0 0 0 12h3' }],
  ],
  check: [
    ['path', { d: 'M5 12.5l4.5 4.5L19 7' }],
  ],
  x: [
    ['path', { d: 'M6 6l12 12' }],
    ['path', { d: 'M18 6L6 18' }],
  ],
  trash: [
    ['path', { d: 'M4 7h16' }],
    ['path', { d: 'M9 7V4.5h6V7' }],
    ['path', { d: 'M6.5 7l1 13h9l1-13' }],
    ['path', { d: 'M10 11v5.5' }],
    ['path', { d: 'M14 11v5.5' }],
  ],
  pencil: [
    ['path', { d: 'M4 20l4.5-1 10-10a2.12 2.12 0 0 0-3-3l-10 10z' }],
    ['path', { d: 'M13.5 7.5l3 3' }],
  ],
  // Plan-view door opening: wall gap, leaf and quarter swing arc.
  opening: [
    ['path', { d: 'M3 9h5' }],
    ['path', { d: 'M16 9h5' }],
    ['path', { d: 'M8 9v8' }],
    ['path', { d: 'M8 17a8 8 0 0 0 8-8' }],
  ],
  // Plan-view window opening: wall gap, jambs and double glass line.
  window: [
    ['path', { d: 'M3 12h5' }],
    ['path', { d: 'M16 12h5' }],
    ['path', { d: 'M8 8v8' }],
    ['path', { d: 'M16 8v8' }],
    ['path', { d: 'M8 10h8' }],
    ['path', { d: 'M8 14h8' }],
  ],
  // Manual dimension: extension lines, dimension line and diagonal ticks.
  dimension: [
    ['path', { d: 'M4 5v14' }],
    ['path', { d: 'M20 5v14' }],
    ['path', { d: 'M4 12h16' }],
    ['path', { d: 'M2.5 14l3-4' }],
    ['path', { d: 'M18.5 14l3-4' }],
  ],
  // Annotation markup tools ("Anotar" group): arrow, mark ellipse, dotted
  // line, inspection stamp, highlighter marker and eraser.
  arrow: [
    ['path', { d: 'M5 19L19 5' }],
    ['path', { d: 'M11 5h8v8' }],
  ],
  ellipse: [
    ['path', { d: 'M12 6c4.4 0 8 2.7 8 6s-3.6 6-8 6-8-2.7-8-6 3.6-6 8-6z' }],
  ],
  dotted: [
    ['path', { d: 'M4 12h3' }],
    ['path', { d: 'M10.5 12h3' }],
    ['path', { d: 'M17 12h3' }],
  ],
  stamp: [
    ['rect', { x: 4, y: 4, width: 16, height: 16, rx: 4 }],
    ['path', { d: 'M12 8v4.5' }],
    ['path', { d: 'M12 15.5h.01' }],
  ],
  highlighter: [
    ['path', { d: 'M14 4l6 6-8.5 8.5H6v-5.5z' }],
    ['path', { d: 'M6 18.5h13' }],
    ['path', { d: 'M11.5 6.5l6 6' }],
  ],
  eraser: [
    ['path', { d: 'M8 20l-4-4a2 2 0 0 1 0-3l8-8a2 2 0 0 1 3 0l5 5a2 2 0 0 1 0 3l-7 7z' }],
    ['path', { d: 'M8 20h12' }],
    ['path', { d: 'M9.5 10.5l5 5' }],
  ],
  // Materials (Phase 4): tile floor grid, baseboard band, drywall sheet,
  // lumber planks, paint roller and free-material box.
  floor: [
    ['rect', { x: 4, y: 4, width: 16, height: 16, rx: 1 }],
    ['path', { d: 'M4 9.5h16' }],
    ['path', { d: 'M4 14.5h16' }],
    ['path', { d: 'M9.5 4v5.5' }],
    ['path', { d: 'M14.5 9.5V15' }],
    ['path', { d: 'M9.5 14.5V20' }],
  ],
  baseboard: [
    ['path', { d: 'M4 4v16' }],
    ['path', { d: 'M20 4v16' }],
    ['path', { d: 'M4 15h16' }],
    ['path', { d: 'M4 19h16' }],
    ['path', { d: 'M3 19h18' }],
  ],
  drywall: [
    ['rect', { x: 4, y: 3, width: 16, height: 18, rx: 1 }],
    ['path', { d: 'M4 9h16' }],
    ['path', { d: 'M4 15h16' }],
    ['path', { d: 'M8 6h.01' }],
    ['path', { d: 'M16 6h.01' }],
    ['path', { d: 'M12 12h.01' }],
    ['path', { d: 'M8 18h.01' }],
    ['path', { d: 'M16 18h.01' }],
  ],
  lumber: [
    ['rect', { x: 4, y: 3, width: 4, height: 18, rx: 0.5 }],
    ['rect', { x: 10, y: 3, width: 4, height: 18, rx: 0.5 }],
    ['rect', { x: 16, y: 3, width: 4, height: 18, rx: 0.5 }],
  ],
  paint: [
    ['rect', { x: 3, y: 4, width: 14, height: 6, rx: 1.5 }],
    ['path', { d: 'M17 7h3a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-7a1 1 0 0 0-1 1v1' }],
    ['rect', { x: 10, y: 15, width: 4, height: 6, rx: 1 }],
  ],
  custom: [
    ['path', { d: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z' }],
    ['path', { d: 'M12 12l8-4.5' }],
    ['path', { d: 'M12 12v9' }],
    ['path', { d: 'M12 12L4 7.5' }],
  ],
  // Price catalog (Phase 5): price tag and search magnifier.
  tag: [
    ['path', { d: 'M20.2 13.3l-6.9 6.9a2 2 0 0 1-2.8 0L3 12.7V3h9.7l7.5 7.5a2 2 0 0 1 0 2.8z' }],
    ['circle', { cx: 7.5, cy: 7.5, r: 1.2 }],
  ],
  search: [
    ['circle', { cx: 11, cy: 11, r: 7 }],
    ['path', { d: 'M21 21l-4.5-4.5' }],
  ],
  // Full-screen calculations screen entry (editor top bar): pocket calculator.
  calculator: [
    ['rect', { x: 5, y: 3, width: 14, height: 18, rx: 2 }],
    ['path', { d: 'M8.5 7.5h7' }],
    ['path', { d: 'M9 12h.01' }],
    ['path', { d: 'M12 12h.01' }],
    ['path', { d: 'M15 12h.01' }],
    ['path', { d: 'M9 16h.01' }],
    ['path', { d: 'M12 16h.01' }],
    ['path', { d: 'M15 16h.01' }],
  ],
  // Calculations navigation rail: bulleted list of results.
  list: [
    ['path', { d: 'M8 6h12' }],
    ['path', { d: 'M8 12h12' }],
    ['path', { d: 'M8 18h12' }],
    ['circle', { cx: 4, cy: 6, r: 1 }],
    ['circle', { cx: 4, cy: 12, r: 1 }],
    ['circle', { cx: 4, cy: 18, r: 1 }],
  ],
  // Costs navigation rail: receipt with two lines.
  costs: [
    ['path', { d: 'M6 3h12v18l-2.4-1.6L13.2 21l-2.4-1.6L8.4 21 6 19.4z' }],
    ['path', { d: 'M9 8h6' }],
    ['path', { d: 'M9 12h6' }],
  ],
  // Duplicate measurement action: two stacked sheets.
  copy: [
    ['rect', { x: 9, y: 9, width: 11, height: 11, rx: 2 }],
    ['path', { d: 'M5 15V6a2 2 0 0 1 2-2h9' }],
  ],
  // Element edit dialog action: adjustment sliders.
  sliders: [
    ['path', { d: 'M4 7h9' }],
    ['path', { d: 'M19 7h1' }],
    ['circle', { cx: 16, cy: 7, r: 2.2 }],
    ['path', { d: 'M4 17h1' }],
    ['path', { d: 'M11 17h9' }],
    ['circle', { cx: 8, cy: 17, r: 2.2 }],
  ],
  // Measurement row "more options" button: three horizontal lines.
  menu: [
    ['path', { d: 'M4 7h16' }],
    ['path', { d: 'M4 12h16' }],
    ['path', { d: 'M4 17h16' }],
  ],
  // Account screen (Configuración › Cuenta): head + shoulders.
  user: [
    ['circle', { cx: 12, cy: 8, r: 3.5 }],
    ['path', { d: 'M5 20a7 7 0 0 1 14 0' }],
  ],
  // Project screen options menu: gear (cog with teeth and center hole).
  gear: [
    ['circle', { cx: 12, cy: 12, r: 3 }],
    ['path', {
      d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1.08 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
    }],
  ],
};

// Raw shape descriptors for the PDF vector icon adapter
// (export/pdf_icons.js): returns the icon's [tag, attributes] list or null
// when the name is unknown. Keeps the inline SVG icon set as the single
// source for both the UI and the PDF report.
export function iconShapes(name) {
  return ICONS[name] || null;
}

export function icon(name, size = 20, className = '') {
  const shapes = ICONS[name] || [];
  const svg = document.createElementNS(SVG_NS, 'svg');
  const attributes = {
    viewBox: '0 0 24 24',
    width: size,
    height: size,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.75',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
    class: className ? `icon ${className}` : 'icon',
  };
  for (const [key, value] of Object.entries(attributes)) svg.setAttribute(key, String(value));
  for (const [tag, shapeAttributes] of shapes) {
    const shape = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(shapeAttributes)) shape.setAttribute(key, String(value));
    svg.appendChild(shape);
  }
  return svg;
}
