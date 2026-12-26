// 2D canvas viewport. World coordinates are in feet (x right, y down) and
// screen coordinates are CSS pixels relative to the canvas element:
//   screen = world * scalePxPerFt + viewOffset
// The live view is mirrored into core/state.js (scalePxPerFt, viewOffset) and
// the snap/ortho preferences stay in state as well (snapGrid, orthoLock).
// Interactions: drag to pan, two-finger pinch, desktop wheel zoom centered on
// the pointer, zoom buttons, fit to content, reset view and a configurable
// fixed-step grid. No interaction depends on hover.

import { getState, setState } from '../core/state.js';

export const DEFAULT_SCALE_PX_PER_FT = 24;
export const MIN_SCALE_PX_PER_FT = 4;
export const MAX_SCALE_PX_PER_FT = 320;
export const DEFAULT_GRID_STEP_FT = 1;

// Imperial grid step ladder (ft): 1/16", 1/8", 1/4", 1/2", 1", 2", 3", 6",
// 1', 2', 3', 5' and 10'. The default step stays at 1 ft.
export const GRID_STEP_OPTIONS_FT = Object.freeze([
  1 / 192, 1 / 96, 1 / 48, 1 / 24, 1 / 12, 1 / 6, 1 / 4, 1 / 2, 1, 2, 3, 5, 10,
]);
// Major grid lines are drawn every N minor steps (stepFt * GRID_MAJOR_EVERY),
// at the exact configured step, never promoted by zoom.
export const GRID_MAJOR_EVERY = 5;

const ZOOM_BUTTON_FACTOR = 1.25;
const WHEEL_ZOOM_SPEED = 0.0015;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function clampScale(scale) {
  const value = Number(scale);
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_SCALE_PX_PER_FT;
  return clamp(value, MIN_SCALE_PX_PER_FT, MAX_SCALE_PX_PER_FT);
}

// --- Pure conversions and snapping -------------------------------------------

export function ftToPx(point, scalePxPerFt, offset) {
  return {
    x: point.x * scalePxPerFt + offset.x,
    y: point.y * scalePxPerFt + offset.y,
  };
}

export function pxToFt(point, scalePxPerFt, offset) {
  return {
    x: (point.x - offset.x) / scalePxPerFt,
    y: (point.y - offset.y) / scalePxPerFt,
  };
}

function normalizeStep(stepFt) {
  const value = Number(stepFt);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_GRID_STEP_FT;
}

// Rounds a world point to the nearest grid intersection (ft).
export function snapPointToGrid(point, stepFt) {
  const step = normalizeStep(stepFt);
  const snapAxis = (value) => Number((Math.round(value / step) * step).toFixed(6));
  return { x: snapAxis(point.x), y: snapAxis(point.y) };
}

// Constrains a point to the horizontal or vertical axis through anchor.
export function constrainPointOrtho(anchor, point) {
  const dx = point.x - anchor.x;
  const dy = point.y - anchor.y;
  if (Math.abs(dx) >= Math.abs(dy)) return { x: point.x, y: anchor.y };
  return { x: anchor.x, y: point.y };
}

// --- Viewport instance --------------------------------------------------------

export function createViewport({ element, onChange = null, canStartPan = null } = {}) {
  if (!element) throw new Error('El viewport necesita un elemento canvas.');

  const initialState = getState();
  const grid = { visible: true, stepFt: DEFAULT_GRID_STEP_FT };
  let width = 1;
  let height = 1;
  let scale = clampScale(initialState.scalePxPerFt || DEFAULT_SCALE_PX_PER_FT);
  const initialOffset = initialState.viewOffset || { x: 0, y: 0 };
  let offset = {
    x: Number.isFinite(initialOffset.x) ? initialOffset.x : 0,
    y: Number.isFinite(initialOffset.y) ? initialOffset.y : 0,
  };

  const pointers = new Map();
  let gesture = null;
  let dragging = false;
  let destroyed = false;
  let panFilter = typeof canStartPan === 'function' ? canStartPan : () => true;

  function notify(reason) {
    if (typeof onChange === 'function' && !destroyed) onChange(reason);
  }

  function commit(reason) {
    scale = clampScale(scale);
    setState({
      scalePxPerFt: scale,
      viewOffset: { x: offset.x, y: offset.y },
    });
    notify(reason);
  }

  function localPoint(event) {
    const rect = element.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function centerPoint() {
    return { x: width / 2, y: height / 2 };
  }

  // --- View API ---------------------------------------------------------------

  function getView() {
    return {
      scalePxPerFt: scale,
      offset: { x: offset.x, y: offset.y },
      width,
      height,
    };
  }

  function setSize(nextWidth, nextHeight) {
    const w = Number(nextWidth);
    const h = Number(nextHeight);
    const previousWidth = width;
    const previousHeight = height;
    if (Number.isFinite(w) && w > 0) width = w;
    if (Number.isFinite(h) && h > 0) height = h;
    if (width === previousWidth && height === previousHeight) return;
    // Keep the world point under the viewport center stable across resizes
    // (tablet rotation), once the first real layout has been measured. The
    // initial 1x1 placeholder does not shift; fit/reset centers it instead.
    if (previousWidth > 1 && previousHeight > 1) {
      offset = {
        x: offset.x + (width - previousWidth) / 2,
        y: offset.y + (height - previousHeight) / 2,
      };
      setState({ viewOffset: { x: offset.x, y: offset.y } });
    }
  }

  function setView(nextScale, nextOffset) {
    if (Number.isFinite(nextScale)) scale = clampScale(nextScale);
    if (nextOffset) {
      if (Number.isFinite(nextOffset.x)) offset.x = nextOffset.x;
      if (Number.isFinite(nextOffset.y)) offset.y = nextOffset.y;
    }
    commit('view');
  }

  function zoomAt(factor, anchorPx = centerPoint()) {
    const value = Number(factor);
    if (!Number.isFinite(value) || value <= 0) return;
    const nextScale = clampScale(scale * value);
    if (nextScale === scale) return;
    const anchorWorld = pxToFt(anchorPx, scale, offset);
    scale = nextScale;
    offset = {
      x: anchorPx.x - anchorWorld.x * scale,
      y: anchorPx.y - anchorWorld.y * scale,
    };
    commit('zoom');
  }

  function zoomIn(anchorPx = centerPoint()) {
    zoomAt(ZOOM_BUTTON_FACTOR, anchorPx);
  }

  function zoomOut(anchorPx = centerPoint()) {
    zoomAt(1 / ZOOM_BUTTON_FACTOR, anchorPx);
  }

  function panBy(dx, dy) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    offset = { x: offset.x + dx, y: offset.y + dy };
    commit('pan');
  }

  function resetView() {
    scale = DEFAULT_SCALE_PX_PER_FT;
    offset = { x: width / 2, y: height / 2 };
    commit('reset');
  }

  // Frames a world-space bounding box { minX, minY, maxX, maxY } (ft).
  function fitToContent(bounds, paddingPx = 48) {
    if (!bounds
      || !Number.isFinite(bounds.minX) || !Number.isFinite(bounds.maxX)
      || !Number.isFinite(bounds.minY) || !Number.isFinite(bounds.maxY)) {
      resetView();
      return;
    }
    const pad = clamp(Number(paddingPx) || 0, 8, Math.max(8, Math.min(width, height) / 4));
    const boxW = Math.max(0, bounds.maxX - bounds.minX);
    const boxH = Math.max(0, bounds.maxY - bounds.minY);
    let nextScale = DEFAULT_SCALE_PX_PER_FT;
    if (boxW > 1e-6 || boxH > 1e-6) {
      const scaleX = boxW > 1e-6 ? (width - pad * 2) / boxW : Infinity;
      const scaleY = boxH > 1e-6 ? (height - pad * 2) / boxH : Infinity;
      nextScale = clampScale(Math.min(scaleX, scaleY));
    }
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerY = (bounds.minY + bounds.maxY) / 2;
    scale = nextScale;
    offset = {
      x: width / 2 - centerX * scale,
      y: height / 2 - centerY * scale,
    };
    commit('fit');
  }

  // --- Grid API ---------------------------------------------------------------

  function getGrid() {
    return { visible: grid.visible, stepFt: grid.stepFt };
  }

  function setGridVisible(visible) {
    const next = Boolean(visible);
    if (grid.visible === next) return;
    grid.visible = next;
    notify('grid');
  }

  function toggleGrid() {
    setGridVisible(!grid.visible);
  }

  function setGridStep(stepFt) {
    const value = Number(stepFt);
    if (!Number.isFinite(value) || value <= 0) return;
    if (grid.stepFt === value) return;
    grid.stepFt = value;
    notify('grid');
  }

  // --- Snap / ortho helpers (state-driven) -------------------------------------

  // Snaps a world point to the grid when state.snapGrid is enabled.
  function snap(point) {
    if (!point) return point;
    const current = getState();
    if (!current.snapGrid) return { x: point.x, y: point.y };
    return snapPointToGrid(point, grid.stepFt);
  }

  // Applies the orthogonal lock around anchor when state.orthoLock is enabled.
  function constrain(anchor, point) {
    const current = getState();
    if (!current.orthoLock) return { x: point.x, y: point.y };
    return constrainPointOrtho(anchor, point);
  }

  // Snaps the point to the grid and then applies the orthogonal lock.
  function snapAndConstrain(anchor, point) {
    const snapped = snap(point);
    return constrain(anchor, snapped);
  }

  function isSnapEnabled() {
    return Boolean(getState().snapGrid);
  }

  function isOrthoLocked() {
    return Boolean(getState().orthoLock);
  }

  // --- Pointer / wheel interaction ---------------------------------------------

  function updateCursor() {
    element.classList.toggle('is-panning', dragging);
  }

  function startPan(pointerId) {
    const pointer = pointers.get(pointerId);
    if (!pointer) return;
    gesture = {
      type: 'pan',
      pointerId,
      startX: pointer.x,
      startY: pointer.y,
      startOffsetX: offset.x,
      startOffsetY: offset.y,
    };
    dragging = true;
  }

  function startPinch() {
    const list = [...pointers.values()].slice(0, 2);
    if (list.length < 2) return;
    const [a, b] = list;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    gesture = {
      type: 'pinch',
      startDist: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
      startScale: scale,
      worldMid: pxToFt(mid, scale, offset),
    };
    dragging = true;
  }

  function handlePointerDown(event) {
    if (destroyed) return;
    if (event.pointerType === 'mouse' && event.button !== 0 && event.button !== 1) return;
    if (pointers.size >= 2) return;
    if (pointers.size === 0 && !panFilter(event)) return;
    event.preventDefault();
    const point = localPoint(event);
    try {
      element.setPointerCapture(event.pointerId);
    } catch (err) {
      // Pointer capture is best-effort (for example, synthetic events in tests).
    }
    pointers.set(event.pointerId, { x: point.x, y: point.y, pointerType: event.pointerType });
    if (pointers.size === 1) startPan(event.pointerId);
    else if (pointers.size === 2) startPinch();
    updateCursor();
  }

  function handlePointerMove(event) {
    if (!pointers.has(event.pointerId)) return;
    const point = localPoint(event);
    const previous = pointers.get(event.pointerId);
    pointers.set(event.pointerId, { ...previous, x: point.x, y: point.y });
    if (!gesture) return;

    if (gesture.type === 'pan') {
      if (event.pointerId !== gesture.pointerId) return;
      const nextOffset = {
        x: gesture.startOffsetX + (point.x - gesture.startX),
        y: gesture.startOffsetY + (point.y - gesture.startY),
      };
      // Pointer events can repeat/coalesce with no visible move: skip the
      // state commit and the redraw when the view does not actually change.
      if (Math.abs(nextOffset.x - offset.x) < 0.01 && Math.abs(nextOffset.y - offset.y) < 0.01) return;
      offset = nextOffset;
      commit('pan');
      return;
    }

    if (gesture.type === 'pinch') {
      const active = [...pointers.values()];
      if (active.length < 2) return;
      const [a, b] = active;
      const dist = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const nextScale = clampScale(gesture.startScale * (dist / gesture.startDist));
      const nextOffset = {
        x: mid.x - gesture.worldMid.x * nextScale,
        y: mid.y - gesture.worldMid.y * nextScale,
      };
      if (Math.abs(nextScale - scale) < 0.0001
        && Math.abs(nextOffset.x - offset.x) < 0.01
        && Math.abs(nextOffset.y - offset.y) < 0.01) return;
      scale = nextScale;
      offset = nextOffset;
      commit('pinch');
    }
  }

  function handlePointerEnd(event) {
    if (!pointers.has(event.pointerId)) return;
    pointers.delete(event.pointerId);
    try {
      if (typeof element.releasePointerCapture === 'function' && element.hasPointerCapture(event.pointerId)) {
        element.releasePointerCapture(event.pointerId);
      }
    } catch (err) {
      // Ignore capture release failures.
    }
    if (pointers.size === 0) {
      gesture = null;
      dragging = false;
    } else if (pointers.size === 1) {
      // One finger lifted during a pinch: continue panning with the remaining one.
      const [remainingId] = pointers.keys();
      startPan(remainingId);
    }
    updateCursor();
  }

  function handleWheel(event) {
    if (destroyed) return;
    event.preventDefault();
    let delta = Number(event.deltaY) || 0;
    if (event.deltaMode === 1) delta *= 16;
    else if (event.deltaMode === 2) delta *= height;
    if (!delta) return;
    const factor = clamp(Math.exp(-delta * WHEEL_ZOOM_SPEED), 0.5, 2);
    zoomAt(factor, localPoint(event));
  }

  element.addEventListener('pointerdown', handlePointerDown);
  element.addEventListener('pointermove', handlePointerMove);
  element.addEventListener('pointerup', handlePointerEnd);
  element.addEventListener('pointercancel', handlePointerEnd);
  element.addEventListener('lostpointercapture', handlePointerEnd);
  element.addEventListener('wheel', handleWheel, { passive: false });

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    element.removeEventListener('pointerdown', handlePointerDown);
    element.removeEventListener('pointermove', handlePointerMove);
    element.removeEventListener('pointerup', handlePointerEnd);
    element.removeEventListener('pointercancel', handlePointerEnd);
    element.removeEventListener('lostpointercapture', handlePointerEnd);
    element.removeEventListener('wheel', handleWheel);
    pointers.clear();
    gesture = null;
    dragging = false;
    updateCursor();
  }

  return {
    element,
    getView,
    setView,
    setSize,
    ftToPx: (point) => ftToPx(point, scale, offset),
    pxToFt: (point) => pxToFt(point, scale, offset),
    zoomAt,
    zoomIn,
    zoomOut,
    panBy,
    fitToContent,
    resetView,
    getGrid,
    setGridVisible,
    toggleGrid,
    setGridStep,
    snap,
    constrain,
    snapAndConstrain,
    isSnapEnabled,
    isOrthoLocked,
    setPanFilter: (filter) => { panFilter = typeof filter === 'function' ? filter : () => true; },
    destroy,
  };
}
