// Canvas painting for annotation shapes: freehand ink strokes (pen and
// highlighter, smooth curves with pressure-varying width), arrows, mark
// ellipses, dotted lines and inspection stamps. Shared by drawing_render.js
// (editor canvas) and the PDF plan thumbnails, so annotations look identical
// in both places. Colors come from the shape itself (ink palette token value
// resolved when it was created) or from the palette passed in env; pure
// canvas 2D painting, no DOM tree building and no storage access.
//
// Modes: normal (stored color), selected (accent highlight drawn by the
// overlay pass) and preview (live creation, slightly translucent).

import { inkPathSegments } from './ink_stroke.js';
import { getAnnotationSymbol } from '../data/annotation_symbols.js';
import { drawStampIcon } from './stamp_icon.js';
import {
  HIGHLIGHTER_ALPHA,
  INK_PRESSURE_DEFAULT,
  inkWidthFactor,
} from './annotation_style.js';

const FALLBACK_INK = '#1c1f24';
const FALLBACK_SURFACE = '#ffffff';
const FALLBACK_ACCENT = '#3a5a8c';
const FALLBACK_ACCENT_SOFT = '#eef2f8';
const FALLBACK_COLOR = '#2b3440';
const MIN_STROKE_PX = 0.75;
const MIN_ARROW_HEAD_PX = 6;
const MAX_ARROW_HEAD_PX = 28;
const ARROW_HEAD_RATIO = 0.42;

function finiteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return NaN;
  const number = Number(value);
  return Number.isFinite(number) ? number : NaN;
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

function paletteOf(env) {
  return env && env.palette && typeof env.palette === 'object' ? env.palette : {};
}

function toScreen(value, env) {
  if (!value || typeof value !== 'object') return null;
  const x = finiteNumber(value.x);
  const y = finiteNumber(value.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x: x * env.scale + env.offset.x, y: y * env.scale + env.offset.y };
}

function widthPxOf(element, env, minimum) {
  const world = finiteNumber(element && element.width);
  const width = Number.isFinite(world) && world > 0 ? world : 0.12;
  return Math.max(minimum, width * env.scale);
}

function inkColorOf(element, palette, mode) {
  if (mode === 'selected') return palette.accent || FALLBACK_ACCENT;
  const color = element && typeof element.color === 'string' ? element.color.trim() : '';
  return color || palette.ink || FALLBACK_INK;
}

function colorOf(element, palette, mode) {
  if (mode === 'selected') return palette.accent || FALLBACK_ACCENT;
  const color = element && typeof element.color === 'string' ? element.color.trim() : '';
  return color || FALLBACK_COLOR;
}

function pressureAt(points, index) {
  const point = points[index];
  const raw = point ? Number(point.p) : NaN;
  return Number.isFinite(raw) ? clamp01(raw) : INK_PRESSURE_DEFAULT;
}

// --- Ink (pen and highlighter) ---------------------------------------------------

function drawInk(ctx, element, env, mode, palette) {
  const rawPoints = Array.isArray(element.points) ? element.points : [];
  const points = rawPoints.filter((point) => point && Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.y)));
  if (!points.length) return;
  const segments = inkPathSegments(points);
  if (!segments.length) return;
  const highlighter = element.highlighter === true;
  const selected = mode === 'selected';
  const color = inkColorOf(element, palette, mode);
  const baseWidthPx = widthPxOf(element, env, MIN_STROKE_PX);
  const onScreen = (x, y) => ({ x: x * env.scale + env.offset.x, y: y * env.scale + env.offset.y });

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  ctx.globalAlpha = highlighter ? (selected ? 0.8 : HIGHLIGHTER_ALPHA) : (selected ? 0.85 : 1);

  // A single-point stroke is a dot whose radius still follows pressure.
  if (segments.length === 1) {
    const center = onScreen(segments[0].x, segments[0].y);
    const radius = Math.max(MIN_STROKE_PX / 2, (baseWidthPx * inkWidthFactor(pressureAt(points, 0))) / 2);
    ctx.beginPath();
    ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  if (highlighter) {
    // One continuous path with constant thick width: the translucent marker
    // never darkens where consecutive segments meet.
    ctx.lineWidth = Math.max(2, baseWidthPx);
    ctx.beginPath();
    const start = onScreen(segments[0].x, segments[0].y);
    ctx.moveTo(start.x, start.y);
    for (let index = 1; index < segments.length; index += 1) {
      const segment = segments[index];
      if (segment.type === 'Q') {
        const cx = segment.cx * env.scale + env.offset.x;
        const cy = segment.cy * env.scale + env.offset.y;
        const end = onScreen(segment.x, segment.y);
        ctx.quadraticCurveTo(cx, cy, end.x, end.y);
      } else {
        const end = onScreen(segment.x, segment.y);
        ctx.lineTo(end.x, end.y);
      }
    }
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Pen: smooth quadratic segments, each stroked with its own lineWidth so
  // the stroke thickens and thins with the stylus pressure (0.6x .. 1.4x).
  const twoPoints = points.length === 2;
  const lastIndex = points.length - 1;
  let previous = segments[0];
  for (let index = 1; index < segments.length; index += 1) {
    const segment = segments[index];
    let pressure;
    if (twoPoints) pressure = (pressureAt(points, 0) + pressureAt(points, 1)) / 2;
    else if (segment.type === 'Q') pressure = pressureAt(points, index);
    else pressure = pressureAt(points, lastIndex);
    const from = onScreen(previous.x, previous.y);
    const to = onScreen(segment.x, segment.y);
    ctx.lineWidth = Math.max(MIN_STROKE_PX, baseWidthPx * inkWidthFactor(pressure));
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    if (segment.type === 'Q') {
      const cx = segment.cx * env.scale + env.offset.x;
      const cy = segment.cy * env.scale + env.offset.y;
      ctx.quadraticCurveTo(cx, cy, to.x, to.y);
    } else {
      ctx.lineTo(to.x, to.y);
    }
    ctx.stroke();
    previous = segment;
  }
  ctx.restore();
}

// --- Arrow ------------------------------------------------------------------------

function drawArrow(ctx, element, env, mode, palette) {
  const a = toScreen(element.a, env);
  const b = toScreen(element.b, env);
  if (!a || !b) return;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length < 0.5) return;
  const color = colorOf(element, palette, mode);
  const strokePx = widthPxOf(element, env, 1.5);
  const headLength = Math.max(
    MIN_ARROW_HEAD_PX,
    Math.min(MAX_ARROW_HEAD_PX, strokePx * 4.2, length * 0.6),
  );
  const ux = dx / length;
  const uy = dy / length;
  const baseX = b.x - ux * headLength;
  const baseY = b.y - uy * headLength;
  const half = headLength * ARROW_HEAD_RATIO;
  const left = { x: baseX - uy * half, y: baseY + ux * half };
  const right = { x: baseX + uy * half, y: baseY - ux * half };

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = strokePx;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  if (mode === 'preview') ctx.globalAlpha = 0.9;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(baseX, baseY);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(b.x, b.y);
  ctx.lineTo(left.x, left.y);
  ctx.lineTo(right.x, right.y);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// --- Mark ellipse -------------------------------------------------------------------

function drawEllipse(ctx, element, env, mode, palette) {
  const a = toScreen(element.a, env);
  const b = toScreen(element.b, env);
  if (!a || !b) return;
  const rx = Math.abs(b.x - a.x) / 2;
  const ry = Math.abs(b.y - a.y) / 2;
  if (rx < 0.5 || ry < 0.5) return;
  const cx = (a.x + b.x) / 2;
  const cy = (a.y + b.y) / 2;
  const color = colorOf(element, palette, mode);
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  if (mode === 'selected') {
    ctx.fillStyle = palette.accentSoft || FALLBACK_ACCENT_SOFT;
    ctx.globalAlpha = 0.35;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = widthPxOf(element, env, 1.5);
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  ctx.stroke();
  ctx.restore();
}

// --- Dotted line -----------------------------------------------------------------------

function drawDotted(ctx, element, env, mode, palette) {
  const worldPoints = Array.isArray(element.points) ? element.points : [];
  const points = [];
  for (const point of worldPoints) {
    const screen = toScreen(point, env);
    if (screen) points.push(screen);
  }
  if (points.length < 2) return;
  const color = colorOf(element, palette, mode);
  const strokePx = widthPxOf(element, env, 1.6);
  const dot = Math.max(0.6, strokePx * 0.35);
  const gap = Math.max(5, strokePx * 2.6);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = strokePx;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([dot, gap]);
  if (mode === 'preview') ctx.globalAlpha = 0.9;
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index += 1) {
    ctx.lineTo(points[index].x, points[index].y);
  }
  ctx.stroke();
  ctx.restore();
}

// --- Inspection stamps -----------------------------------------------------------------

function traceDashedBox(ctx, x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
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

function drawStamp(ctx, element, env, mode, palette) {
  const symbol = getAnnotationSymbol(element.symbolId);
  if (!symbol) return;
  const x = finiteNumber(element.x);
  const y = finiteNumber(element.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const sizeWorld = finiteNumber(element.size);
  const sideWorld = Number.isFinite(sizeWorld) && sizeWorld > 0 ? sizeWorld : 1;
  const cx = x * env.scale + env.offset.x;
  const cy = y * env.scale + env.offset.y;
  const sidePx = Math.max(6, sideWorld * env.scale);
  const surface = palette.surface || FALLBACK_SURFACE;
  const ink = palette.ink || FALLBACK_INK;
  const accent = palette.accent || FALLBACK_ACCENT;

  if (mode === 'selected') {
    const pad = Math.max(4, sidePx * 0.12);
    ctx.save();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]);
    traceDashedBox(ctx, cx - sidePx / 2 - pad, cy - sidePx / 2 - pad, sidePx + pad * 2, sidePx + pad * 2, 6);
    ctx.stroke();
    ctx.restore();
    drawStampIcon(ctx, symbol, {
      x: cx,
      y: cy,
      sidePx,
      color: accent,
      haloColor: surface,
      haloPx: 2,
      alpha: 1,
    });
    return;
  }

  if (mode === 'preview') {
    drawStampIcon(ctx, symbol, {
      x: cx,
      y: cy,
      sidePx,
      color: accent,
      haloColor: surface,
      haloPx: 1.5,
      alpha: 0.55,
    });
    return;
  }

  drawStampIcon(ctx, symbol, {
    x: cx,
    y: cy,
    sidePx,
    color: ink,
    haloColor: surface,
    haloPx: 2.2,
    alpha: 1,
  });
}

// Paints one annotation shape. mode: normal | selected | preview.
export function drawAnnotation(ctx, element, env, mode = 'normal') {
  if (!ctx || !element || typeof element !== 'object' || !env || !Number.isFinite(env.scale)) return;
  const palette = paletteOf(env);
  switch (element.subtype) {
    case 'ink':
      drawInk(ctx, element, env, mode, palette);
      break;
    case 'arrow':
      drawArrow(ctx, element, env, mode, palette);
      break;
    case 'ellipse':
      drawEllipse(ctx, element, env, mode, palette);
      break;
    case 'dotted':
      drawDotted(ctx, element, env, mode, palette);
      break;
    case 'stamp':
      drawStamp(ctx, element, env, mode, palette);
      break;
    default:
      break;
  }
}
