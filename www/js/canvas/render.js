// Canvas engine for the 2D measurement editor (Phase 2.1 base render).
// Handles devicePixelRatio-aware sizing, on-demand rAF painting and the paint
// loop: grid, subtle origin axes, the model drawing (painted by
// drawing_render.js), the empty-canvas hint and the overlay layer reserved for
// selection/preview/snap markers used by the tools in Phases 2.2-2.4.
// Colors and fonts are read from the design tokens in CSS (never hardcoded).

import { DEFAULT_UNIT_SYSTEM } from '../core/units.js';
import { GRID_MAJOR_EVERY } from './viewport.js';
import {
  buildWallMap,
  drawElement,
  ELEMENT_KINDS,
  findDrawingElement,
  hasDrawingContent,
  toPoint,
} from './drawing_render.js';
import { ADD_HANDLE_RADIUS_PX, HANDLE_RADIUS_PX } from './handles.js';
import { isAnnotationShape } from './annotation_shapes.js';

// Re-exported for the tools and screens (stable Phase 2.1 contract).
export { getDrawingBounds, hasDrawingContent } from './drawing_render.js';

const EMPTY_HINT_TEXT = 'Toca una herramienta para empezar';
const KIND_FALLBACK = 'shape';
// Minimum on-screen spacing between minor grid lines (px). Below it the step
// is too fine to tell lines apart, so the whole grid (minor and major) is
// simply not painted until the user zooms in or picks a larger step. The
// drawn grid always uses the exact grid.stepFt; zoom never promotes the step.
const GRID_MIN_STEP_PX = 6;

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function createRenderer({
  canvas,
  viewport,
  drawing = null,
  unitSystem = DEFAULT_UNIT_SYSTEM,
  onResize = null,
} = {}) {
  if (!canvas || !viewport) throw new Error('El renderizador necesita un canvas y un viewport.');
  const ctx = canvas.getContext('2d');

  let currentDrawing = drawing;
  let currentUnitSystem = unitSystem || DEFAULT_UNIT_SYSTEM;
  let overlay = { selection: [], preview: null, snap: null, markers: [], handles: [] };
  let palette = null;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let frameId = 0;
  let destroyed = false;
  let resizeObserver = null;

  function readPalette() {
    const styles = getComputedStyle(canvas);
    const read = (name) => styles.getPropertyValue(name).trim();
    return {
      surface: read('--surface'),
      surface2: read('--surface-2'),
      line: read('--line'),
      line2: read('--line-2'),
      lineStrong: read('--line-strong'),
      faint: read('--faint'),
      muted: read('--muted'),
      ink: read('--ink'),
      ink2: read('--ink-2'),
      accent: read('--accent'),
      accentSoft: read('--accent-soft'),
      accentLine: read('--accent-line'),
      fontSans: read('--font-sans'),
    };
  }

  function syncSize() {
    const rect = canvas.getBoundingClientRect();
    const cssWidth = Math.max(1, Math.round(rect.width || canvas.clientWidth || 1));
    const cssHeight = Math.max(1, Math.round(rect.height || canvas.clientHeight || 1));
    const nextDpr = Math.max(1, window.devicePixelRatio || 1);
    const pixelWidth = Math.max(1, Math.round(cssWidth * nextDpr));
    const pixelHeight = Math.max(1, Math.round(cssHeight * nextDpr));
    const changed = canvas.width !== pixelWidth
      || canvas.height !== pixelHeight
      || width !== cssWidth
      || height !== cssHeight
      || dpr !== nextDpr;
    if (!changed) return false;
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    width = cssWidth;
    height = cssHeight;
    dpr = nextDpr;
    if (typeof onResize === 'function') {
      onResize({ width: cssWidth, height: cssHeight, dpr: nextDpr });
    }
    return true;
  }

  function invalidate() {
    if (destroyed || frameId) return;
    frameId = requestAnimationFrame(frame);
  }

  function frame() {
    frameId = 0;
    if (destroyed) return;
    // The editor stays alive but detached from the document while the
    // full-screen calculations screen is shown: never measure or paint the
    // detached canvas (it has no layout size and no computed CSS tokens).
    if (!canvas.isConnected) return;
    syncSize();
    draw();
  }

  // --- Grid, axes and hint ----------------------------------------------------

  function drawGridLines(env, stepFt, color, lineWidth) {
    const stepPx = stepFt * env.scale;
    if (!Number.isFinite(stepPx) || stepPx <= 0) return;
    const iMin = Math.floor((0 - env.offset.x) / stepPx);
    const iMax = Math.ceil((width - env.offset.x) / stepPx);
    const jMin = Math.floor((0 - env.offset.y) / stepPx);
    const jMax = Math.ceil((height - env.offset.y) / stepPx);
    if (iMax - iMin > 4000 || jMax - jMin > 4000) return;
    ctx.beginPath();
    for (let i = iMin; i <= iMax; i += 1) {
      const x = Math.round(env.offset.x + i * stepPx) + 0.5;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let j = jMin; j <= jMax; j += 1) {
      const y = Math.round(env.offset.y + j * stepPx) + 0.5;
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.setLineDash([]);
    ctx.stroke();
  }

  function drawGrid(env, grid) {
    if (!grid.visible) return;
    const stepFt = grid.stepFt;
    const stepPx = stepFt * env.scale;
    if (!Number.isFinite(stepPx) || stepPx < GRID_MIN_STEP_PX) return;
    drawGridLines(env, stepFt, palette.line2, 1);
    drawGridLines(env, stepFt * GRID_MAJOR_EVERY, palette.line, 1);
  }

  function drawAxes(env) {
    const axisY = Math.round(env.offset.y) + 0.5;
    const axisX = Math.round(env.offset.x) + 0.5;
    ctx.strokeStyle = palette.lineStrong;
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.beginPath();
    if (axisY >= 0 && axisY <= height) {
      ctx.moveTo(0, axisY);
      ctx.lineTo(width, axisY);
    }
    if (axisX >= 0 && axisX <= width) {
      ctx.moveTo(axisX, 0);
      ctx.lineTo(axisX, height);
    }
    ctx.stroke();

    const ox = env.offset.x;
    const oy = env.offset.y;
    if (ox >= -16 && ox <= width + 16 && oy >= -16 && oy <= height + 16) {
      ctx.strokeStyle = palette.faint;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(ox, oy, 4, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  function roundedRectPath(x, y, w, h, radius) {
    const r = Math.min(radius, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
  }

  function drawEmptyHint() {
    ctx.save();
    ctx.font = `500 14px ${palette.fontSans}`;
    const metrics = ctx.measureText(EMPTY_HINT_TEXT);
    const boxWidth = Math.min(Math.max(160, width - 32), metrics.width + 48);
    const boxHeight = 56;
    const x = (width - boxWidth) / 2;
    const y = (height - boxHeight) / 2;
    roundedRectPath(x, y, boxWidth, boxHeight, 10);
    ctx.fillStyle = palette.surface2;
    ctx.fill();
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = palette.line;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = palette.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(EMPTY_HINT_TEXT, width / 2, height / 2 + 0.5);
    ctx.restore();
  }

  // --- Overlay (selection / preview / snap / draft markers / handles) ----------

  // Editing handles sit on top of the selection: fixed-size screen circles
  // (>= 20 px visual diameter; the 48 px touch target is handled by the
  // controller hit-test). Idle handles are a white disc with an accent ring
  // and a centre dot; the active handle is filled with accent. Edge-midpoint
  // "add vertex" handles are a slightly smaller disc with a plus sign.
  function drawHandles(env) {
    const handles = Array.isArray(overlay.handles) ? overlay.handles : [];
    if (!handles.length) return;
    ctx.save();
    ctx.setLineDash([]);
    for (const handle of handles) {
      if (!handle || !handle.point) continue;
      const x = handle.point.x * env.scale + env.offset.x;
      const y = handle.point.y * env.scale + env.offset.y;
      if (handle.role === 'add') {
        ctx.beginPath();
        ctx.arc(x, y, ADD_HANDLE_RADIUS_PX, 0, Math.PI * 2);
        ctx.fillStyle = palette.surface;
        ctx.fill();
        ctx.strokeStyle = palette.accent;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        const plus = 3.5;
        ctx.beginPath();
        ctx.moveTo(x - plus, y);
        ctx.lineTo(x + plus, y);
        ctx.moveTo(x, y - plus);
        ctx.lineTo(x, y + plus);
        ctx.stroke();
        continue;
      }
      ctx.beginPath();
      ctx.arc(x, y, HANDLE_RADIUS_PX, 0, Math.PI * 2);
      ctx.fillStyle = handle.active ? palette.accent : palette.surface;
      ctx.fill();
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 2.75, 0, Math.PI * 2);
      ctx.fillStyle = handle.active ? palette.surface : palette.accent;
      ctx.fill();
    }
    ctx.restore();
  }

  function drawOverlay(env) {
    if (isObject(overlay.preview) && isObject(overlay.preview.element)) {
      const kind = ELEMENT_KINDS.includes(overlay.preview.kind) ? overlay.preview.kind : KIND_FALLBACK;
      drawElement(ctx, kind, overlay.preview.element, env, 'preview');
    }
    for (const item of Array.isArray(overlay.selection) ? overlay.selection : []) {
      if (!isObject(item) || !ELEMENT_KINDS.includes(item.kind)) continue;
      const element = findDrawingElement(currentDrawing, item.kind, item.id);
      if (element) drawElement(ctx, item.kind, element, env, 'selected');
    }
    const vertexMarkers = Array.isArray(overlay.markers) ? overlay.markers : [];
    if (vertexMarkers.length) {
      ctx.save();
      ctx.fillStyle = palette.surface;
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 1.75;
      ctx.setLineDash([]);
      for (const marker of vertexMarkers) {
        if (!isObject(marker)) continue;
        const mx = marker.x * env.scale + env.offset.x;
        const my = marker.y * env.scale + env.offset.y;
        ctx.beginPath();
        ctx.arc(mx, my, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
    if (overlay.snap) {
      const sp = {
        x: overlay.snap.x * env.scale + env.offset.x,
        y: overlay.snap.y * env.scale + env.offset.y,
      };
      const size = 7;
      ctx.save();
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(sp.x - size, sp.y);
      ctx.lineTo(sp.x + size, sp.y);
      ctx.moveTo(sp.x, sp.y - size);
      ctx.lineTo(sp.x, sp.y + size);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    drawHandles(env);
  }

  // --- Paint loop -------------------------------------------------------------

  function draw() {
    if (!palette) palette = readPalette();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = palette.surface;
    ctx.fillRect(0, 0, width, height);

    const view = viewport.getView();
    const drawingData = isObject(currentDrawing) ? currentDrawing : {};
    const env = {
      scale: view.scalePxPerFt,
      offset: view.offset,
      unitSystem: currentUnitSystem,
      palette,
      wallMap: buildWallMap(drawingData),
    };

    drawGrid(env, viewport.getGrid());
    drawAxes(env);

    const listOf = (key) => (Array.isArray(drawingData[key]) ? drawingData[key].filter(isObject) : []);
    // Paint order: fills first, then walls, openings and dimensions; the
    // annotation marks (type:'annotation') sit on top so they stay readable.
    for (const room of listOf('rooms')) drawElement(ctx, 'room', room, env, 'normal');
    for (const shape of listOf('shapes')) {
      if (!isAnnotationShape(shape)) drawElement(ctx, 'shape', shape, env, 'normal');
    }
    for (const wall of listOf('walls')) drawElement(ctx, 'wall', wall, env, 'normal');
    for (const opening of listOf('openings')) drawElement(ctx, 'opening', opening, env, 'normal');
    for (const dimension of listOf('dimensions')) drawElement(ctx, 'dimension', dimension, env, 'normal');
    for (const shape of listOf('shapes')) {
      if (isAnnotationShape(shape)) drawElement(ctx, 'shape', shape, env, 'normal');
    }

    drawOverlay(env);

    const hasPreview = isObject(overlay.preview) && isObject(overlay.preview.element);
    if (!hasDrawingContent(drawingData) && !hasPreview) drawEmptyHint();
  }

  // --- Public API -------------------------------------------------------------

  function resize() {
    if (destroyed || !canvas.isConnected) return;
    syncSize();
    invalidate();
  }

  function renderNow() {
    if (destroyed || !canvas.isConnected) return;
    if (frameId) {
      cancelAnimationFrame(frameId);
      frameId = 0;
    }
    syncSize();
    draw();
  }

  function setDrawing(nextDrawing) {
    currentDrawing = nextDrawing || null;
    invalidate();
  }

  function setUnitSystem(nextUnitSystem) {
    currentUnitSystem = nextUnitSystem || DEFAULT_UNIT_SYSTEM;
    invalidate();
  }

  // overlay: { selection: [{ kind, id }], preview: { kind, element } | null,
  //            snap: {x,y} | null, markers: [{x,y}] (draft vertex dots),
  //            handles: [{ role, point:{x,y}, active }] (editing handles) }
  function setOverlay(nextOverlay = {}) {
    const source = isObject(nextOverlay) ? nextOverlay : {};
    const handles = Array.isArray(source.handles) ? source.handles : [];
    overlay = {
      selection: Array.isArray(source.selection) ? source.selection.slice() : [],
      preview: isObject(source.preview) ? source.preview : null,
      snap: toPoint(source.snap),
      markers: Array.isArray(source.markers) ? source.markers.map(toPoint).filter(Boolean) : [],
      handles: handles
        .filter((item) => isObject(item) && toPoint(item.point))
        .map((item) => ({
          role: typeof item.role === 'string' ? item.role : 'vertex',
          point: toPoint(item.point),
          active: Boolean(item.active),
        })),
    };
    invalidate();
  }

  function getSize() {
    return { width, height, dpr };
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (frameId) {
      cancelAnimationFrame(frameId);
      frameId = 0;
    }
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
  }

  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => invalidate());
    resizeObserver.observe(canvas);
  }

  return {
    invalidate,
    resize,
    renderNow,
    getSize,
    setDrawing,
    setUnitSystem,
    setOverlay,
    destroy,
  };
}
