// Annotation tool interactions for the 2D editor: freehand ink (pen and
// highlighter with the tablet stylus, palm rejection for touch), eraser over
// ink/highlighter strokes, mark shapes (arrow, ellipse, dotted line; drag or
// two taps, no snap/ortho) and inspection stamps (single tap placement).
// Annotations are stored as type:'annotation' entries of drawing.shapes and
// never take part in calculations. No DOM tree building and no storage
// access: pointer capture helpers and callbacks only.
//
// Settings (variant, thickness, ink color, stamp symbol and size) live here
// for the editor session, so switching tools keeps the last choice. Every
// finished stroke, mark shape, stamp or eraser gesture is ONE history commit.

import { newId } from '../core/ids.js';
import {
  createArrow,
  createDottedLine,
  createEllipse,
  createStamp,
  hitAnnotation,
} from './annotation_shapes.js';
import { createInkShape } from './ink_stroke.js';
import { nextElementName } from './tools.js';
import {
  DEFAULT_INK_COLOR,
  DEFAULT_INK_VARIANT,
  DEFAULT_INK_WIDTH,
  DEFAULT_STAMP_SYMBOL,
  DEFAULT_STAMP_SIZE,
  INK_END_SAMPLE_PX,
  INK_MAX_POINTS,
  INK_PRESSURE_DEFAULT,
  INK_SAMPLE_PX,
  MIN_INK_LENGTH_FT,
  STAMP_SIZES,
  inkStrokeWidth,
  normalizeInkColorId,
  normalizeInkVariant,
  normalizeInkWidthKey,
  normalizeStampSizeId,
  normalizeStampSymbolId,
  resolveInkColor,
} from './annotation_style.js';

const DRAG_THRESHOLD_PX = 4;
const ERASER_TOLERANCE_PX = 16;
const MIN_FEATURE_FT = 0.05;
const SHAPE_TOOLS = Object.freeze(['arrow', 'ellipse', 'dotted']);
const TOUCH_HINT = 'Usa el lápiz para escribir con la Pluma.';

function copyPoint(point) {
  return { x: point.x, y: point.y };
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

function emptyVisual() {
  return { preview: null, markers: [], snap: null };
}

export function createAnnotationTools({
  canvas,
  viewport,
  getDrawing,
  capturePointer = null,
  releasePointer = null,
  onRefresh = () => {},
  onState = () => {},
  onCommit = () => {},
  onNotice = () => {},
}) {
  // Session settings: the last choice is kept while the editor lives.
  const settings = {
    variant: DEFAULT_INK_VARIANT,
    width: DEFAULT_INK_WIDTH,
    color: DEFAULT_INK_COLOR,
    stampSymbol: DEFAULT_STAMP_SYMBOL,
    stampSize: DEFAULT_STAMP_SIZE,
  };
  let draft = null; // { tool:'arrow'|'ellipse'|'dotted', anchor:{x,y} } | null
  let pointer = null; // active pointer interaction | null
  let destroyed = false;

  // --- Small helpers -------------------------------------------------------------

  function scalePx() {
    const view = viewport.getView ? viewport.getView() : null;
    return view && view.scalePxPerFt > 0 ? view.scalePxPerFt : 1;
  }

  function capture(event) {
    if (typeof capturePointer === 'function') capturePointer(event);
    else {
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch (err) {
        // Capture is best-effort (for example, synthetic events in tests).
      }
    }
  }

  function release(pointerId) {
    if (typeof releasePointer === 'function') releasePointer(pointerId);
  }

  function refresh() {
    if (!destroyed) onRefresh();
  }

  function publish() {
    if (!destroyed) onState();
  }

  function emitCommit(change) {
    if (!destroyed) onCommit(change);
  }

  function notify(message, tone = 'warn') {
    if (!destroyed && typeof onNotice === 'function') onNotice(message, tone);
  }

  function shapesList() {
    const drawing = getDrawing();
    if (!drawing || typeof drawing !== 'object') return null;
    if (!Array.isArray(drawing.shapes)) drawing.shapes = [];
    return drawing.shapes;
  }

  // Pen pressure 0..1; a mouse (or any device without pressure) reports 0.5.
  function pressureOf(event) {
    if (!event) return INK_PRESSURE_DEFAULT;
    if (event.pointerType === 'mouse') return INK_PRESSURE_DEFAULT;
    const value = Number(event.pressure);
    return Number.isFinite(value) ? clamp01(value) : INK_PRESSURE_DEFAULT;
  }

  function pathLengthFt(points) {
    let total = 0;
    for (let index = 1; index < points.length; index += 1) {
      total += Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y);
    }
    return total;
  }

  // --- Freehand ink (pen / highlighter / eraser) ---------------------------------

  function appendSample(active, world, pressure) {
    const points = active.points;
    if (points.length >= INK_MAX_POINTS) return false;
    const last = points[points.length - 1];
    if (last) {
      const screenDistance = Math.hypot(world.x - last.x, world.y - last.y) * scalePx();
      if (screenDistance < INK_SAMPLE_PX) return false;
    }
    points.push({ x: world.x, y: world.y, p: pressure });
    return true;
  }

  function eraseAt(active, world) {
    const drawing = getDrawing();
    if (!drawing || !Array.isArray(drawing.shapes)) return false;
    const toleranceFt = ERASER_TOLERANCE_PX / (scalePx() || 1);
    let erased = false;
    for (let index = drawing.shapes.length - 1; index >= 0; index -= 1) {
      const shape = drawing.shapes[index];
      // Only ink and highlighter strokes are erasable: normal drawing
      // elements and mark shapes/stamps are never touched by the eraser.
      if (!shape || shape.type !== 'annotation' || shape.subtype !== 'ink') continue;
      if (active.erasedIds.has(shape.id)) continue;
      if (!hitAnnotation(shape, world, toleranceFt)) continue;
      drawing.shapes.splice(index, 1);
      active.erasedIds.add(shape.id);
      erased = true;
    }
    return erased;
  }

  function restoreErased(active) {
    const drawing = getDrawing();
    if (!drawing) return;
    drawing.shapes = Array.isArray(active.origin) ? active.origin.slice() : [];
  }

  function startInkPointer(event, local, raw) {
    event.preventDefault();
    // Palm rejection: a finger never paints, highlights or erases with the
    // Pluma tool; only pen and mouse pointers do.
    if (event.pointerType === 'touch') {
      notify(TOUCH_HINT, 'warn');
      return true;
    }
    const drawing = getDrawing();
    if (!drawing) return false;
    if (settings.variant === 'eraser') {
      pointer = {
        mode: 'erase',
        pointerId: event.pointerId,
        erasedIds: new Set(),
        origin: Array.isArray(drawing.shapes) ? drawing.shapes.slice() : [],
      };
      capture(event);
      eraseAt(pointer, raw);
      refresh();
      publish();
      return true;
    }
    const highlighter = settings.variant === 'highlighter';
    pointer = {
      mode: 'ink',
      pointerId: event.pointerId,
      color: resolveInkColor(settings.color),
      width: inkStrokeWidth(settings.width, highlighter ? 'highlighter' : 'pen'),
      highlighter,
      points: [{ x: raw.x, y: raw.y, p: pressureOf(event) }],
      lastLocal: copyPoint(local),
    };
    capture(event);
    refresh();
    publish();
    return true;
  }

  function finishInk(active, raw, cancelled, event) {
    pointer = null;
    release(active.pointerId);
    if (cancelled) {
      refresh();
      publish();
      return true;
    }
    // Keep the lift point when the stylus actually moved since the last sample.
    const last = active.points[active.points.length - 1];
    if (last && Math.hypot(raw.x - last.x, raw.y - last.y) * scalePx() >= INK_END_SAMPLE_PX) {
      if (active.points.length < INK_MAX_POINTS) {
        active.points.push({ x: raw.x, y: raw.y, p: pressureOf(event) });
      }
    }
    const drawing = getDrawing();
    if (drawing && active.points.length >= 2 && pathLengthFt(active.points) >= MIN_INK_LENGTH_FT) {
      const shape = createInkShape({
        id: newId('annotation'),
        color: active.color,
        width: active.width,
        points: active.points,
      });
      if (shape) {
        if (active.highlighter) shape.highlighter = true;
        shape.name = nextElementName(drawing, 'shape', 'ink');
        const list = shapesList();
        if (list) list.push(shape);
        refresh();
        publish();
        emitCommit({ action: 'create', kind: 'shape', id: shape.id, element: shape });
        return true;
      }
    }
    // A stroke that is just a tap (too short) is discarded silently.
    refresh();
    publish();
    return true;
  }

  function finishErase(active, cancelled) {
    pointer = null;
    release(active.pointerId);
    if (cancelled) {
      if (active.erasedIds.size > 0) restoreErased(active);
      refresh();
      publish();
      return true;
    }
    refresh();
    publish();
    if (active.erasedIds.size > 0) {
      emitCommit({ action: 'erase', kind: 'shape', ids: Array.from(active.erasedIds) });
    }
    return true;
  }

  // --- Mark shapes: arrow, ellipse, dotted line (drag or two taps) ----------------

  function startShapePointer(event, local, raw, toolId) {
    event.preventDefault();
    const existing = draft && draft.tool === toolId ? draft : null;
    const anchor = existing ? copyPoint(existing.anchor) : copyPoint(raw);
    pointer = {
      mode: 'shape-drag',
      tool: toolId,
      pointerId: event.pointerId,
      downLocal: copyPoint(local),
      anchor,
      start: copyPoint(raw),
      current: copyPoint(raw),
      fromDraft: Boolean(existing),
      moved: false,
    };
    capture(event);
    refresh();
    publish();
    return true;
  }

  function commitShape(toolId, a, b) {
    const drawing = getDrawing();
    if (!drawing) return false;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (toolId === 'ellipse') {
      if (Math.abs(dx) < MIN_FEATURE_FT || Math.abs(dy) < MIN_FEATURE_FT) return false;
    } else if (Math.hypot(dx, dy) < MIN_FEATURE_FT) {
      return false;
    }
    const id = newId('annotation');
    // Mark shapes share the chosen ink color but keep a sensible medium
    // stroke width regardless of the pen thickness selected for freehand.
    const color = resolveInkColor(settings.color);
    const width = inkStrokeWidth('medium', 'pen');
    let shape = null;
    if (toolId === 'arrow') shape = createArrow({ id, color, width, a: copyPoint(a), b: copyPoint(b) });
    else if (toolId === 'ellipse') shape = createEllipse({ id, color, width, a: copyPoint(a), b: copyPoint(b) });
    else if (toolId === 'dotted') {
      shape = createDottedLine({ id, color, width, points: [copyPoint(a), copyPoint(b)] });
    }
    if (!shape) return false;
    shape.name = nextElementName(drawing, 'shape', toolId);
    const list = shapesList();
    if (!list) return false;
    list.push(shape);
    draft = null;
    refresh();
    publish();
    emitCommit({ action: 'create', kind: 'shape', id: shape.id, element: shape });
    return true;
  }

  function finishShapeDrag(active, local, raw, cancelled) {
    pointer = null;
    release(active.pointerId);
    if (cancelled) {
      // Keep a pending first-tap anchor; only the drag attempt is discarded.
      refresh();
      publish();
      return true;
    }
    const moved = active.moved
      || Math.hypot(local.x - active.downLocal.x, local.y - active.downLocal.y) > DRAG_THRESHOLD_PX;
    if (moved || active.fromDraft) {
      if (!commitShape(active.tool, active.anchor, raw)) {
        refresh();
        publish();
      }
      return true;
    }
    // First tap without dragging: keep the anchor for a second tap.
    draft = { tool: active.tool, anchor: copyPoint(active.start) };
    refresh();
    publish();
    return true;
  }

  // --- Inspection stamps ------------------------------------------------------------

  function stampDown(event, raw) {
    event.preventDefault();
    const drawing = getDrawing();
    if (!drawing) return false;
    const sizeOption = STAMP_SIZES[normalizeStampSizeId(settings.stampSize)];
    const shape = createStamp({
      id: newId('annotation'),
      symbolId: settings.stampSymbol,
      x: raw.x,
      y: raw.y,
      size: sizeOption.sizeFt,
    });
    if (!shape) return false;
    shape.name = nextElementName(drawing, 'shape', 'stamp');
    const list = shapesList();
    if (!list) return false;
    list.push(shape);
    refresh();
    publish();
    emitCommit({ action: 'create', kind: 'shape', id: shape.id, element: shape });
    return true;
  }

  // --- Pointer routing ---------------------------------------------------------------

  function pointerDown(event, local, raw, toolId) {
    if (destroyed || pointer) return false;
    if (toolId === 'ink') return startInkPointer(event, local, raw);
    if (SHAPE_TOOLS.includes(toolId)) return startShapePointer(event, local, raw, toolId);
    if (toolId === 'stamp') return stampDown(event, raw);
    return false;
  }

  function pointerMove(event, local, raw) {
    if (destroyed || !pointer || pointer.pointerId !== event.pointerId) return false;
    if (pointer.mode === 'ink') {
      const rect = canvas.getBoundingClientRect();
      let samples = [];
      try {
        if (typeof event.getCoalescedEvents === 'function') {
          const coalesced = event.getCoalescedEvents();
          if (Array.isArray(coalesced)) samples = coalesced;
        }
      } catch (err) {
        samples = [];
      }
      if (!samples.length) samples = [event];
      let changed = false;
      for (const sample of samples) {
        if (!sample) continue;
        const clientX = Number.isFinite(sample.clientX) ? sample.clientX : event.clientX;
        const clientY = Number.isFinite(sample.clientY) ? sample.clientY : event.clientY;
        if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) continue;
        const world = viewport.pxToFt({ x: clientX - rect.left, y: clientY - rect.top });
        if (!world || !Number.isFinite(world.x) || !Number.isFinite(world.y)) continue;
        if (appendSample(pointer, world, pressureOf(sample))) changed = true;
      }
      pointer.lastLocal = copyPoint(local);
      if (changed) refresh();
      return true;
    }
    if (pointer.mode === 'erase') {
      if (eraseAt(pointer, raw)) refresh();
      return true;
    }
    if (pointer.mode === 'shape-drag') {
      if (!pointer.moved
        && Math.hypot(local.x - pointer.downLocal.x, local.y - pointer.downLocal.y) > DRAG_THRESHOLD_PX) {
        pointer.moved = true;
      }
      if (pointer.moved) {
        if (raw.x !== pointer.current.x || raw.y !== pointer.current.y) {
          pointer.current = copyPoint(raw);
          refresh();
        }
      }
      return true;
    }
    return false;
  }

  function pointerEnd(event, local, raw, cancelled) {
    if (destroyed || !pointer || pointer.pointerId !== event.pointerId) return false;
    const active = pointer;
    if (active.mode === 'ink') return finishInk(active, raw, cancelled, event);
    if (active.mode === 'erase') return finishErase(active, cancelled);
    if (active.mode === 'shape-drag') return finishShapeDrag(active, local, raw, cancelled);
    return false;
  }

  // --- Live preview, draft info and resets ---------------------------------------------

  function shapePreview(toolId, a, b) {
    const end = b ? copyPoint(b) : copyPoint(a);
    const element = {
      type: 'annotation',
      subtype: toolId,
      color: resolveInkColor(settings.color),
      width: inkStrokeWidth('medium', 'pen'),
      a: copyPoint(a),
      b: end,
      points: [copyPoint(a), end],
    };
    return {
      preview: { kind: 'shape', element },
      markers: [copyPoint(a)],
      snap: null,
    };
  }

  function inkPreview(active) {
    return {
      preview: {
        kind: 'shape',
        element: {
          type: 'annotation',
          subtype: 'ink',
          color: active.color,
          width: active.width,
          highlighter: active.highlighter,
          points: active.points.map((point) => ({ x: point.x, y: point.y, p: point.p })),
        },
      },
      markers: [],
      snap: null,
    };
  }

  function stampPreviewAt(cursor) {
    const sizeOption = STAMP_SIZES[normalizeStampSizeId(settings.stampSize)];
    return {
      preview: {
        kind: 'shape',
        element: {
          type: 'annotation',
          subtype: 'stamp',
          symbolId: settings.stampSymbol,
          x: cursor.x,
          y: cursor.y,
          size: sizeOption.sizeFt,
        },
      },
      markers: [],
      snap: null,
    };
  }

  // Overlay contribution for the active annotation tool: live ink stroke,
  // drag or two-tap mark shape preview, or the stamp ghost under a hovering
  // pen/mouse cursor. No snap or ortho markers (annotations are free marks).
  function getPreview(toolId, cursor = null) {
    if (pointer) {
      if (pointer.mode === 'ink') return inkPreview(pointer);
      if (pointer.mode === 'shape-drag') {
        if (pointer.moved) return shapePreview(pointer.tool, pointer.anchor, pointer.current);
        if (pointer.fromDraft) return shapePreview(pointer.tool, pointer.anchor, pointer.start);
        return emptyVisual();
      }
      if (pointer.mode === 'erase') return emptyVisual();
    }
    if (draft && draft.tool === toolId) {
      return shapePreview(draft.tool, draft.anchor, cursor || draft.anchor);
    }
    if (toolId === 'stamp' && cursor) return stampPreviewAt(cursor);
    return emptyVisual();
  }

  // Only mark shapes and pending anchors show the creation bar; the pen tool
  // keeps its variant/thickness/color bar on screen while drawing.
  function getDraftInfo() {
    if (pointer && pointer.mode === 'shape-drag') {
      return { tool: pointer.tool, count: 0, canClose: false, transient: true };
    }
    if (draft) return { tool: draft.tool, count: 1, canClose: false, transient: false };
    return null;
  }

  function hasPointer() {
    return Boolean(pointer);
  }

  function getPointer() {
    return pointer;
  }

  function hasDraftOrPointer() {
    return Boolean(pointer || draft);
  }

  // Silent: aborts the live pointer (restoring a cancelled eraser gesture).
  function abortPointer() {
    if (!pointer) return false;
    const active = pointer;
    if (active.mode === 'erase' && active.erasedIds && active.erasedIds.size > 0) restoreErased(active);
    pointer = null;
    release(active.pointerId);
    return true;
  }

  // Silent: discards pointer and pending anchor (caller refreshes/publishes).
  function cancelDraft() {
    const hadPointer = abortPointer();
    const hadDraft = Boolean(draft);
    draft = null;
    return hadPointer || hadDraft;
  }

  function reset() {
    return cancelDraft();
  }

  // --- Session settings ------------------------------------------------------------------

  function setInkVariant(value) {
    const next = normalizeInkVariant(value);
    if (next === settings.variant) return false;
    const previous = settings.variant;
    settings.variant = next;
    // Keep a sensible default tone when hopping between ink and highlighter.
    if (previous === 'pen' && next === 'highlighter' && settings.color === 'slate') settings.color = 'highlight';
    else if (previous === 'highlighter' && next !== 'highlighter' && settings.color === 'highlight') settings.color = 'slate';
    return true;
  }

  function setInkWidth(value) {
    const next = normalizeInkWidthKey(value);
    if (next === settings.width) return false;
    settings.width = next;
    return true;
  }

  function setInkColor(value) {
    const next = normalizeInkColorId(value);
    if (next === settings.color) return false;
    settings.color = next;
    return true;
  }

  function getInkState() {
    return { variant: settings.variant, width: settings.width, color: settings.color };
  }

  function setStampSymbol(value) {
    const next = normalizeStampSymbolId(value);
    if (next === settings.stampSymbol) return false;
    settings.stampSymbol = next;
    return true;
  }

  function setStampSize(value) {
    const next = normalizeStampSizeId(value);
    if (next === settings.stampSize) return false;
    settings.stampSize = next;
    return true;
  }

  function getStampState() {
    return { symbolId: settings.stampSymbol, size: settings.stampSize };
  }

  function destroy() {
    if (destroyed) return;
    abortPointer();
    draft = null;
    destroyed = true;
  }

  return {
    pointerDown,
    pointerMove,
    pointerEnd,
    getPreview,
    getDraftInfo,
    hasPointer,
    getPointer,
    hasDraftOrPointer,
    abortPointer,
    cancelDraft,
    reset,
    getInkState,
    setInkVariant,
    setInkWidth,
    setInkColor,
    getStampState,
    setStampSymbol,
    setStampSize,
    destroy,
  };
}
