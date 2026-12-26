// Vector icons for the PDF report: normalized 24x24 path commands painted
// with the local jsPDF 4.2.1 vector API (doc.path() + doc.stroke()). No DOM,
// no canvas, no network and no extra libraries.
//
// Sources:
//   - The app's own inline icons (ui/icons.js -> iconShapes): folder,
//     calculator, costs, room, list, note, sketch, dimension, info.
//   - Six Lucide icons (ISC license; the Lucide package also ships MIT for
//     icons inherited from Feather) added in ANEXO A of
//     memo/plan_pdf/investigacion_diseno_pdf.txt: triangle-alert,
//     calendar-days, list-tree, package, drafting-compass and boxes.
//     Lucide data is vendored here as plain path data; see
//     www/libs/LUCIDE_LICENSE.txt for the notice kept with the data.
//
// Every icon is stored as normalized [{ op: 'm'|'l'|'c'|'h', c: [...] }]
// commands in the 24x24 grid (circle and rect descriptors are expanded to
// cubic Béziers; SVG arcs are converted to cubics once and cached).

import { iconShapes } from '../ui/icons.js';

const KAPPA = 0.5522847498307936;

// Lucide v1.94.0 path data (24x24, stroke icons, round caps/joins).
const LUCIDE_ICONS = Object.freeze({
  'triangle-alert': [
    ['path', { d: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3' }],
    ['path', { d: 'M12 9v4' }],
    ['path', { d: 'M12 17h.01' }],
  ],
  'calendar-days': [
    ['path', { d: 'M8 2v3' }],
    ['path', { d: 'M16 2v3' }],
    ['rect', { x: 3, y: 3, width: 18, height: 18, rx: 2 }],
    ['path', { d: 'M3 9h18' }],
    ['path', { d: 'M8 13h.01' }],
    ['path', { d: 'M12 13h.01' }],
    ['path', { d: 'M16 13h.01' }],
    ['path', { d: 'M8 17h.01' }],
    ['path', { d: 'M12 17h.01' }],
    ['path', { d: 'M16 17h.01' }],
  ],
  'list-tree': [
    ['path', { d: 'M8 5h13' }],
    ['path', { d: 'M13 12h8' }],
    ['path', { d: 'M13 19h8' }],
    ['path', { d: 'M3 10a2 2 0 0 0 2 2h3' }],
    ['path', { d: 'M3 5v12a2 2 0 0 0 2 2h3' }],
  ],
  package: [
    ['path', { d: 'M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z' }],
    ['path', { d: 'M12 22V12' }],
    ['path', { d: 'M3.29 7 12 12l8.71-5' }],
    ['path', { d: 'm7.5 4.27 9 5.15' }],
  ],
  'drafting-compass': [
    ['path', { d: 'm12.99 6.74 1.93 3.44' }],
    ['path', { d: 'M19.136 12a10 10 0 0 1-14.271 0' }],
    ['path', { d: 'm21 21-2.16-3.84' }],
    ['path', { d: 'm3 21 8.02-14.26' }],
    ['circle', { cx: 12, cy: 5, r: 2 }],
  ],
  boxes: [
    ['path', { d: 'M2.97 12.92A2 2 0 0 0 2 14.63v3.24a2 2 0 0 0 .97 1.71l3 1.8a2 2 0 0 0 2.06 0L12 19v-5.5l-5-3z' }],
    ['path', { d: 'm7 16.5-4.74-2.85' }],
    ['path', { d: 'm7 16.5 5-3' }],
    ['path', { d: 'M7 16.5v5.17' }],
    ['path', { d: 'M12 13.5V19l3.97 2.38a2 2 0 0 0 2.06 0l3-1.8a2 2 0 0 0 .97-1.71v-3.24a2 2 0 0 0-.97-1.71L17 10.5z' }],
    ['path', { d: 'm17 16.5-5-3' }],
    ['path', { d: 'm17 16.5 4.74-2.85' }],
    ['path', { d: 'M17 16.5v5.17' }],
    ['path', { d: 'M7.97 4.42A2 2 0 0 0 7 6.13v4.37l5 3 5-3V6.13a2 2 0 0 0-.97-1.71l-3-1.8a2 2 0 0 0-2.06 0z' }],
    ['path', { d: 'M12 8 7.26 5.15' }],
    ['path', { d: 'm12 8 4.74-2.85' }],
    ['path', { d: 'M12 13.5V8' }],
  ],
});

const TOKEN_RE = /[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g;
const NEED = Object.freeze({ M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 });

function isCommandToken(token) {
  return /^[a-zA-Z]$/.test(token);
}

function pushLine(out, x, y) {
  out.push({ op: 'l', c: [x, y] });
}

function arcToCubics(x1, y1, rx, ry, phiDeg, largeArc, sweep, x2, y2) {
  // SVG endpoint -> center parameterization, then split into <= 90° arcs
  // and approximate each with one cubic Bézier.
  if (x1 === x2 && y1 === y2) return [];
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  if (rx < 1e-9 || ry < 1e-9) return [[x1, y1, x2, y2, x2, y2]];
  const phi = (phiDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cosPhi * dx + sinPhi * dy;
  const y1p = -sinPhi * dx + cosPhi * dy;
  let rx2 = rx * rx;
  let ry2 = ry * ry;
  const x1p2 = x1p * x1p;
  const y1p2 = y1p * y1p;
  const lambda = x1p2 / rx2 + y1p2 / ry2;
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
    rx2 = rx * rx;
    ry2 = ry * ry;
  }
  const num = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2);
  const den = rx2 * y1p2 + ry2 * x1p2;
  const coef = (largeArc === sweep ? -1 : 1) * (den > 0 ? Math.sqrt(num / den) : 0);
  const cxp = coef * ((rx * y1p) / ry);
  const cyp = coef * (-(ry * x1p) / rx);
  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;
  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;
  const angle = (ax, ay, bx, by) => {
    const dot = ax * bx + ay * by;
    const len = Math.sqrt((ax * ax + ay * ay) * (bx * bx + by * by)) || 1;
    let value = Math.acos(Math.max(-1, Math.min(1, dot / len)));
    if (ax * by - ay * bx < 0) value = -value;
    return value;
  };
  const theta1 = angle(1, 0, ux, uy);
  let delta = angle(ux, uy, vx, vy);
  if (!sweep && delta > 0) delta -= Math.PI * 2;
  else if (sweep && delta < 0) delta += Math.PI * 2;
  const segments = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2)));
  const step = delta / segments;
  const alpha = (4 / 3) * Math.tan(step / 4);
  const point = (theta) => {
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    return [
      cx + cosPhi * rx * cosT - sinPhi * ry * sinT,
      cy + sinPhi * rx * cosT + cosPhi * ry * sinT,
    ];
  };
  const derivative = (theta) => {
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    return [
      -cosPhi * rx * sinT - sinPhi * ry * cosT,
      -sinPhi * rx * sinT + cosPhi * ry * cosT,
    ];
  };
  const cubics = [];
  for (let index = 0; index < segments; index += 1) {
    const t1 = theta1 + step * index;
    const t2 = t1 + step;
    const p1 = point(t1);
    const p2 = point(t2);
    const d1 = derivative(t1);
    const d2 = derivative(t2);
    cubics.push([
      p1[0] + alpha * d1[0], p1[1] + alpha * d1[1],
      p2[0] - alpha * d2[0], p2[1] - alpha * d2[1],
      p2[0], p2[1],
    ]);
  }
  return cubics;
}

// Parses one SVG path "d" into normalized commands (absolute 24x24 grid).
export function parseSvgPathToCommands(d) {
  const tokens = String(d || '').match(TOKEN_RE) || [];
  const out = [];
  let i = 0;
  let cmd = null;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let prev = null;
  let firstMovePair = true;

  const readNumbers = (count) => {
    if (i + count > tokens.length) return null;
    const values = [];
    for (let k = 0; k < count; k += 1) {
      const token = tokens[i + k];
      if (token === undefined || isCommandToken(token)) return null;
      values.push(parseFloat(token));
    }
    i += count;
    return values;
  };

  while (i < tokens.length) {
    if (isCommandToken(tokens[i])) {
      cmd = tokens[i];
      i += 1;
      firstMovePair = true;
    }
    if (!cmd) break;
    const upper = cmd.toUpperCase();
    const relative = cmd !== upper;
    if (upper === 'Z') {
      out.push({ op: 'h', c: [] });
      cx = sx;
      cy = sy;
      prev = null;
      cmd = null;
      continue;
    }
    const need = NEED[upper];
    if (!need) {
      cmd = null;
      continue;
    }
    while (i < tokens.length && !isCommandToken(tokens[i])) {
      const values = readNumbers(need);
      if (!values) break;
      if (upper === 'M') {
        const x = relative ? cx + values[0] : values[0];
        const y = relative ? cy + values[1] : values[1];
        if (firstMovePair) {
          out.push({ op: 'm', c: [x, y] });
          sx = x;
          sy = y;
        } else {
          pushLine(out, x, y);
        }
        cx = x;
        cy = y;
        prev = null;
        firstMovePair = false;
        if (i < tokens.length && !isCommandToken(tokens[i]) && cmd === 'M') cmd = 'L';
        if (i < tokens.length && !isCommandToken(tokens[i]) && cmd === 'm') cmd = 'l';
        continue;
      }
      if (upper === 'L') {
        const x = relative ? cx + values[0] : values[0];
        const y = relative ? cy + values[1] : values[1];
        pushLine(out, x, y);
        cx = x;
        cy = y;
        prev = null;
      } else if (upper === 'H') {
        const x = relative ? cx + values[0] : values[0];
        pushLine(out, x, cy);
        cx = x;
        prev = null;
      } else if (upper === 'V') {
        const y = relative ? cy + values[0] : values[0];
        pushLine(out, cx, y);
        cy = y;
        prev = null;
      } else if (upper === 'C') {
        const ox = relative ? cx : 0;
        const oy = relative ? cy : 0;
        const x1 = ox + values[0];
        const y1 = oy + values[1];
        const x2 = ox + values[2];
        const y2 = oy + values[3];
        const x = ox + values[4];
        const y = oy + values[5];
        out.push({ op: 'c', c: [x1, y1, x2, y2, x, y] });
        prev = { type: 'C', x: x2, y: y2 };
        cx = x;
        cy = y;
      } else if (upper === 'S') {
        const ox = relative ? cx : 0;
        const oy = relative ? cy : 0;
        const x2 = ox + values[0];
        const y2 = oy + values[1];
        const x = ox + values[2];
        const y = oy + values[3];
        const x1 = prev && prev.type === 'C' ? 2 * cx - prev.x : cx;
        const y1 = prev && prev.type === 'C' ? 2 * cy - prev.y : cy;
        out.push({ op: 'c', c: [x1, y1, x2, y2, x, y] });
        prev = { type: 'C', x: x2, y: y2 };
        cx = x;
        cy = y;
      } else if (upper === 'Q' || upper === 'T') {
        let qx;
        let qy;
        if (upper === 'Q') {
          qx = (relative ? cx : 0) + values[0];
          qy = (relative ? cy : 0) + values[1];
        } else {
          qx = prev && prev.type === 'Q' ? 2 * cx - prev.x : cx;
          qy = prev && prev.type === 'Q' ? 2 * cy - prev.y : cy;
        }
        const x = upper === 'Q'
          ? (relative ? cx : 0) + values[2]
          : (relative ? cx : 0) + values[0];
        const y = upper === 'Q'
          ? (relative ? cy : 0) + values[3]
          : (relative ? cy : 0) + values[1];
        const x1 = cx + (2 / 3) * (qx - cx);
        const y1 = cy + (2 / 3) * (qy - cy);
        const x2 = x + (2 / 3) * (qx - x);
        const y2 = y + (2 / 3) * (qy - y);
        out.push({ op: 'c', c: [x1, y1, x2, y2, x, y] });
        prev = { type: 'Q', x: qx, y: qy };
        cx = x;
        cy = y;
      } else if (upper === 'A') {
        const x = relative ? cx + values[5] : values[5];
        const y = relative ? cy + values[6] : values[6];
        const cubics = arcToCubics(cx, cy, values[0], values[1], values[2], values[3] !== 0, values[4] !== 0, x, y);
        for (const cubic of cubics) out.push({ op: 'c', c: cubic });
        cx = x;
        cy = y;
        prev = null;
      }
    }
    if (cmd) {
      if (upper === 'M') cmd = cmd === 'M' ? 'L' : 'l';
      if (upper === 'Z') cmd = null;
    }
  }
  return out;
}

function circleCommands(cx, cy, r, out) {
  const k = KAPPA * r;
  out.push({ op: 'm', c: [cx + r, cy] });
  out.push({ op: 'c', c: [cx + r, cy + k, cx + k, cy + r, cx, cy + r] });
  out.push({ op: 'c', c: [cx - k, cy + r, cx - r, cy + k, cx - r, cy] });
  out.push({ op: 'c', c: [cx - r, cy - k, cx - k, cy - r, cx, cy - r] });
  out.push({ op: 'c', c: [cx + k, cy - r, cx + r, cy - k, cx + r, cy] });
  out.push({ op: 'h', c: [] });
}

function rectCommands(x, y, width, height, radius, out) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  const rx = Math.max(0, Math.min(Number(radius) || 0, w / 2, h / 2));
  if (rx <= 0) {
    out.push({ op: 'm', c: [x, y] });
    pushLine(out, x + w, y);
    pushLine(out, x + w, y + h);
    pushLine(out, x, y + h);
    out.push({ op: 'h', c: [] });
    return;
  }
  const k = KAPPA * rx;
  out.push({ op: 'm', c: [x + rx, y] });
  pushLine(out, x + w - rx, y);
  out.push({ op: 'c', c: [x + w - rx + k, y, x + w, y + rx - k, x + w, y + rx] });
  pushLine(out, x + w, y + h - rx);
  out.push({ op: 'c', c: [x + w, y + h - rx + k, x + w - rx + k, y + h, x + w - rx, y + h] });
  pushLine(out, x + rx, y + h);
  out.push({ op: 'c', c: [x + rx - k, y + h, x, y + h - rx + k, x, y + h - rx] });
  pushLine(out, x, y + rx);
  out.push({ op: 'c', c: [x, y + rx - k, x + rx - k, y, x + rx, y] });
  out.push({ op: 'h', c: [] });
}

function normalizeShapes(shapes) {
  const out = [];
  for (const shape of shapes || []) {
    const tag = shape && shape[0];
    const attrs = (shape && shape[1]) || {};
    if (tag === 'path') {
      for (const cmd of parseSvgPathToCommands(attrs.d)) out.push(cmd);
    } else if (tag === 'circle') {
      circleCommands(Number(attrs.cx) || 0, Number(attrs.cy) || 0, Number(attrs.r) || 0, out);
    } else if (tag === 'rect') {
      rectCommands(
        Number(attrs.x) || 0,
        Number(attrs.y) || 0,
        attrs.width,
        attrs.height,
        attrs.rx,
        out,
      );
    } else if (tag === 'line') {
      out.push({ op: 'm', c: [Number(attrs.x1) || 0, Number(attrs.y1) || 0] });
      pushLine(out, Number(attrs.x2) || 0, Number(attrs.y2) || 0);
    }
  }
  return out;
}

const CACHE = new Map();

// Returns normalized commands for an icon name (Lucide additions first, then
// the app's own ui/icons.js set) or null when the icon does not exist.
export function getVectorIcon(name) {
  const key = String(name || '');
  if (!key) return null;
  if (CACHE.has(key)) return CACHE.get(key);
  let commands = null;
  if (Object.prototype.hasOwnProperty.call(LUCIDE_ICONS, key)) {
    commands = normalizeShapes(LUCIDE_ICONS[key]);
  } else {
    const shapes = iconShapes(key);
    if (shapes) commands = normalizeShapes(shapes);
  }
  if (!commands || !commands.length) commands = null;
  CACHE.set(key, commands);
  return commands;
}

// For tests/diagnostics: true when the icon has normalized vector data.
export function hasVectorIcon(name) {
  return Boolean(getVectorIcon(name));
}

// Draws one normalized icon at (x, y) mm with size sizeMm (24x24 grid) and
// the given RGB color and stroke width in mm. Restores sink-free stroke caps
// and joins so tables/lines painted afterwards keep butt/miter defaults.
export function drawPdfIcon(doc, name, x, y, sizeMm, rgb, strokeMm) {
  const commands = getVectorIcon(name);
  if (!commands) return false;
  const scale = sizeMm / 24;
  const color = Array.isArray(rgb) ? rgb : [28, 31, 36];
  doc.setDrawColor(color[0], color[1], color[2]);
  doc.setLineWidth(Math.max(0.05, Number(strokeMm) || 0.25));
  doc.setLineCap('round');
  doc.setLineJoin('round');
  doc.path(commands.map((cmd) => ({
    op: cmd.op,
    c: cmd.op === 'h' ? [] : cmd.c.map((value, index) => (
      index % 2 === 0 ? x + value * scale : y + value * scale
    )),
  })));
  doc.stroke();
  doc.setLineCap('butt');
  doc.setLineJoin('miter');
  return true;
}
