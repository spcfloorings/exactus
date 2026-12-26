// Inspection stamp icons (data/annotation_symbols.js) rendered through the DOM
// API only: the catalog stores the inner markup of a 24x24 SVG, which is
// parsed once per symbol with DOMParser into plain shape descriptors. Canvas
// painting strokes those descriptors directly (synchronous, crisp at any
// zoom, works in PDF thumbnails with no image loading) and the UI builds an
// <svg> from the same descriptors for rail menus, selectors and buttons.
// DOM/canvas utility: no storage access.

const SVG_NS = 'http://www.w3.org/2000/svg';
const VIEW_BOX = 24;
const DEFAULT_STROKE_WIDTH = 1.6;
const cache = new Map();

function readNumber(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function parsePoints(value) {
  if (typeof value !== 'string') return [];
  const numbers = value.trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
  const points = [];
  for (let index = 0; index + 1 < numbers.length; index += 2) {
    points.push({ x: numbers[index], y: numbers[index + 1] });
  }
  return points;
}

function attrReader(node) {
  return (name) => (node.getAttribute ? node.getAttribute(name) : null);
}

// Parses the catalog markup once per symbol id. Never throws: an unparsable
// symbol simply yields an empty shape list.
function parseSymbol(symbol) {
  if (!symbol || typeof symbol.id !== 'string') return null;
  if (cache.has(symbol.id)) return cache.get(symbol.id);
  const parsed = { shapes: [], strokeWidth: DEFAULT_STROKE_WIDTH };
  try {
    if (typeof DOMParser === 'function') {
      const markup = `<svg xmlns="${SVG_NS}" viewBox="0 0 ${VIEW_BOX} ${VIEW_BOX}">${typeof symbol.svg === 'string' ? symbol.svg : ''}</svg>`;
      const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
      const group = doc.querySelector('g');
      const groupWidth = group ? Number(group.getAttribute('stroke-width')) : NaN;
      if (Number.isFinite(groupWidth) && groupWidth > 0) parsed.strokeWidth = groupWidth;
      const nodes = doc.querySelectorAll('path, circle, rect, line, polyline, polygon');
      for (const node of nodes) {
        const tag = String(node.tagName || '').toLowerCase();
        const read = attrReader(node);
        if (tag === 'path') {
          const d = read('d');
          if (d) parsed.shapes.push({ tag: 'path', d });
        } else if (tag === 'circle') {
          parsed.shapes.push({
            tag,
            cx: readNumber(read('cx')),
            cy: readNumber(read('cy')),
            r: readNumber(read('r')),
          });
        } else if (tag === 'rect') {
          parsed.shapes.push({
            tag,
            x: readNumber(read('x')),
            y: readNumber(read('y')),
            width: readNumber(read('width')),
            height: readNumber(read('height')),
            rx: readNumber(read('rx')),
          });
        } else if (tag === 'line') {
          parsed.shapes.push({
            tag,
            x1: readNumber(read('x1')),
            y1: readNumber(read('y1')),
            x2: readNumber(read('x2')),
            y2: readNumber(read('y2')),
          });
        } else if (tag === 'polyline' || tag === 'polygon') {
          const points = parsePoints(read('points'));
          if (points.length >= 2) parsed.shapes.push({ tag, points });
        }
      }
    }
  } catch (err) {
    parsed.shapes = [];
  }
  cache.set(symbol.id, parsed);
  return parsed;
}

function traceRoundedRect(ctx, x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  if (r <= 0) {
    ctx.rect(x, y, width, height);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.arcTo(x + width, y, x + width, y + r, r);
  ctx.lineTo(x + width, y + height - r);
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
  ctx.lineTo(x + r, y + height);
  ctx.arcTo(x, y + height, x, y + height - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

// Traces and strokes one parsed primitive in the 24x24 viewBox space. All
// catalog symbols are stroke-only line icons (fill none).
function strokeShape(ctx, shape) {
  if (!shape) return;
  if (shape.tag === 'path') {
    if (typeof Path2D === 'function') {
      ctx.stroke(new Path2D(shape.d));
      return;
    }
    return;
  }
  ctx.beginPath();
  if (shape.tag === 'circle') {
    ctx.arc(shape.cx, shape.cy, Math.max(0, shape.r), 0, Math.PI * 2);
  } else if (shape.tag === 'rect') {
    traceRoundedRect(ctx, shape.x, shape.y, shape.width, shape.height, shape.rx);
  } else if (shape.tag === 'line') {
    ctx.moveTo(shape.x1, shape.y1);
    ctx.lineTo(shape.x2, shape.y2);
  } else if (shape.tag === 'polyline' || shape.tag === 'polygon') {
    ctx.moveTo(shape.points[0].x, shape.points[0].y);
    for (let index = 1; index < shape.points.length; index += 1) {
      ctx.lineTo(shape.points[index].x, shape.points[index].y);
    }
    if (shape.tag === 'polygon') ctx.closePath();
  } else {
    return;
  }
  ctx.stroke();
}

// Paints a stamp icon centered at (x, y) in canvas pixels with side `sidePx`
// (the 24 unit viewBox is scaled to the square). `haloColor` (optional) paints
// a wider surface-colored underlay first so the symbol reads cleanly over
// walls and lines; haloPx is the halo extra on each side in screen pixels.
export function drawStampIcon(ctx, symbol, {
  x,
  y,
  sidePx,
  color,
  haloColor = null,
  haloPx = 0,
  alpha = 1,
} = {}) {
  if (!ctx || !symbol) return false;
  const parsed = parseSymbol(symbol);
  if (!parsed || !parsed.shapes.length) return false;
  const side = Number(sidePx);
  const cx = Number(x);
  const cy = Number(y);
  if (!Number.isFinite(side) || side <= 0 || !Number.isFinite(cx) || !Number.isFinite(cy)) return false;
  const unit = VIEW_BOX / side;
  ctx.save();
  ctx.translate(cx - side / 2, cy - side / 2);
  ctx.scale(side / VIEW_BOX, side / VIEW_BOX);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  ctx.globalAlpha = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1;
  if (haloColor) {
    ctx.strokeStyle = haloColor;
    const extra = Math.max(0, Number(haloPx) || 0);
    ctx.lineWidth = parsed.strokeWidth + extra * 2 * unit;
    for (const shape of parsed.shapes) strokeShape(ctx, shape);
  }
  ctx.strokeStyle = color || '#1c1f24';
  ctx.lineWidth = parsed.strokeWidth;
  for (const shape of parsed.shapes) strokeShape(ctx, shape);
  ctx.restore();
  return true;
}

// Builds an inline <svg viewBox="0 0 24 24"> node for the symbol using
// stroke="currentColor", so buttons and selectors color it with CSS tokens.
export function createSymbolSvg(symbol, size = 20) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  const parsed = parseSymbol(symbol);
  const attributes = {
    viewBox: `0 0 ${VIEW_BOX} ${VIEW_BOX}`,
    width: size,
    height: size,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': parsed ? String(parsed.strokeWidth) : String(DEFAULT_STROKE_WIDTH),
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
    class: 'icon symbol-icon',
  };
  for (const [key, value] of Object.entries(attributes)) svg.setAttribute(key, String(value));
  if (!parsed) return svg;
  for (const shape of parsed.shapes) {
    if (shape.tag === 'path') {
      const node = document.createElementNS(SVG_NS, 'path');
      node.setAttribute('d', shape.d);
      svg.appendChild(node);
    } else if (shape.tag === 'circle') {
      const node = document.createElementNS(SVG_NS, 'circle');
      node.setAttribute('cx', String(shape.cx));
      node.setAttribute('cy', String(shape.cy));
      node.setAttribute('r', String(shape.r));
      svg.appendChild(node);
    } else if (shape.tag === 'rect') {
      const node = document.createElementNS(SVG_NS, 'rect');
      node.setAttribute('x', String(shape.x));
      node.setAttribute('y', String(shape.y));
      node.setAttribute('width', String(shape.width));
      node.setAttribute('height', String(shape.height));
      if (shape.rx > 0) node.setAttribute('rx', String(shape.rx));
      svg.appendChild(node);
    } else if (shape.tag === 'line') {
      const node = document.createElementNS(SVG_NS, 'line');
      node.setAttribute('x1', String(shape.x1));
      node.setAttribute('y1', String(shape.y1));
      node.setAttribute('x2', String(shape.x2));
      node.setAttribute('y2', String(shape.y2));
      svg.appendChild(node);
    } else if (shape.tag === 'polyline' || shape.tag === 'polygon') {
      const node = document.createElementNS(SVG_NS, shape.tag);
      node.setAttribute('points', shape.points.map((point) => `${point.x} ${point.y}`).join(' '));
      svg.appendChild(node);
    }
  }
  return svg;
}
