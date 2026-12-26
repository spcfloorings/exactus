// Drawing tool interactions for the 2D editor (Phases 2.2-2.3): closed space
// (room), wall, line, rectangle, freehand and manual dimension. Owns the
// in-progress draft and the active drawing pointer (rect drag / freehand
// stroke), commits finished elements into the live drawing object and reports
// changes through callbacks. Selection/move lives in tool_controller.js;
// overlay math in tool_visuals.js; opening placement in opening_tools.js.
//
// Tools:
//   room      successive taps; closing taps the first vertex or closeDraft().
//   wall      two taps A/B -> wall with default thickness (0.5 ft), height (8 ft)
//             and faces (1). Chained: after creating A->B the next wall
//             continues automatically from B (the draft anchor becomes B), so
//             the next tap creates B->C sharing the exact vertex. Both ends
//             snap to existing wall endpoints (radius WALL_VERTEX_SNAP_PX) so
//             joins coincide exactly; grid snap and ortho keep working for
//             free points. Cancelar / Escape / switching tools ends the chain.
//   line      two taps A/B -> shape { type:'line' }.
//   dimension two taps A/B -> manual dimension 1.5 ft off A-B (label auto).
//   rect      drag corner to corner, or tap two opposite corners -> shape rect.
//   freehand drag stroke, sampled every 3 px and simplified (RDP, 2 px);
//             freehand ignores snap/ortho to keep the natural stroke.

import {
  WALL_VERTEX_SNAP_PX,
  findWallEndpointSnap,
  makeDimension,
  makeFreehand,
  makeLine,
  makeRect,
  makeRoom,
  makeWall,
  nextElementName,
  polygonArea,
  polylineLength,
  simplifyFreehand,
} from './tools.js';

export const CLOSE_SNAP_PX = 18;
export const FREEHAND_SAMPLE_PX = 3;
export const FREEHAND_SIMPLIFY_PX = 2;
export const MIN_FEATURE_FT = 0.05;
const FREEHAND_MAX_SAMPLES = 4000;
const MIN_ROOM_AREA_FT2 = 1e-4;
const DRAG_THRESHOLD_PX = 4;
const KIND_ARRAY = Object.freeze({
  room: 'rooms',
  wall: 'walls',
  opening: 'openings',
  dimension: 'dimensions',
  shape: 'shapes',
});

function copyPoint(point) {
  return { x: point.x, y: point.y };
}

function samePoint(a, b, epsilon = 1e-6) {
  return Boolean(a && b) && Math.abs(a.x - b.x) <= epsilon && Math.abs(a.y - b.y) <= epsilon;
}

export function createDrawingTools({
  canvas,
  viewport,
  getDrawing,
  capturePointer,
  releasePointer,
  onRefresh = () => {},
  onState = () => {},
  onCommit = () => {},
}) {
  let draft = null; // { tool:'room', points } | { tool:'wall'|'line'|'rect', anchor } | null
  let pointer = null; // { mode:'rect-drag' | 'freehand', ... } | null
  let destroyed = false;

  function listFor(kind) {
    const drawing = getDrawing();
    const key = KIND_ARRAY[kind];
    if (!drawing || !key) return null;
    if (!Array.isArray(drawing[key])) drawing[key] = [];
    return drawing[key];
  }

  function addElement(kind, element) {
    const list = listFor(kind);
    if (!list) return false;
    list.push(element);
    return true;
  }

  function scalePx() {
    return viewport.getView().scalePxPerFt || 1;
  }

  function screenDistanceFt(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y) * scalePx();
  }

  function capture(event) {
    if (typeof capturePointer === 'function') capturePointer(event);
    else {
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch (err) {
        // Capture is best-effort.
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

  // --- Commit helpers -----------------------------------------------------------

  function commitTwoPoint(toolId, a, b) {
    const drawing = getDrawing();
    if (!drawing || Math.hypot(b.x - a.x, b.y - a.y) < MIN_FEATURE_FT) return false;
    let kind = 'shape';
    let element = null;
    if (toolId === 'wall') {
      kind = 'wall';
      element = makeWall(a, b, nextElementName(drawing, 'wall'));
    } else if (toolId === 'dimension') {
      kind = 'dimension';
      element = makeDimension(a, b, nextElementName(drawing, 'dimension'));
    } else {
      element = makeLine(a, b, nextElementName(drawing, 'shape', 'line'));
    }
    addElement(kind, element);
    // Chained walls: the next wall continues from B (shared vertex). Cancelar,
    // Escape or switching tools clears this draft and ends the chain.
    draft = toolId === 'wall' ? { tool: 'wall', anchor: copyPoint(b) } : null;
    refresh();
    publish();
    emitCommit({ action: 'create', kind, id: element.id, element });
    return true;
  }

  // Wall-tool vertex snap: nearest existing wall endpoint within the small
  // screen tolerance (anchor excluded while chaining). Returns {x,y} | null.
  function wallVertexSnap(raw, excludePoint = null) {
    const scale = scalePx();
    if (!(scale > 0)) return null;
    return findWallEndpointSnap(getDrawing(), raw, WALL_VERTEX_SNAP_PX / scale, excludePoint);
  }

  function finishRoom() {
    if (!draft || draft.tool !== 'room') return false;
    const points = draft.points.map(copyPoint);
    const drawing = getDrawing();
    if (!drawing || points.length < 3 || polygonArea(points) < MIN_ROOM_AREA_FT2) return false;
    const element = makeRoom(points, nextElementName(drawing, 'room'));
    addElement('room', element);
    draft = null;
    refresh();
    publish();
    emitCommit({ action: 'create', kind: 'room', id: element.id, element });
    return true;
  }

  function commitRect(a, b) {
    const drawing = getDrawing();
    if (!drawing) return false;
    if (Math.abs(b.x - a.x) < MIN_FEATURE_FT || Math.abs(b.y - a.y) < MIN_FEATURE_FT) return false;
    const element = makeRect(a, b, nextElementName(drawing, 'shape', 'rect'));
    addElement('shape', element);
    draft = null;
    refresh();
    publish();
    emitCommit({ action: 'create', kind: 'shape', id: element.id, element });
    return true;
  }

  // --- Pointer down handlers ----------------------------------------------------

  function roomDown(event, raw) {
    event.preventDefault();
    const points = draft && draft.tool === 'room' ? draft.points : null;
    if (points && points.length >= 3) {
      const last = points[points.length - 1];
      const candidate = viewport.snapAndConstrain(last, raw);
      if (screenDistanceFt(raw, points[0]) <= CLOSE_SNAP_PX || samePoint(candidate, points[0])) {
        if (finishRoom()) return;
      }
    }
    const anchor = points && points.length ? points[points.length - 1] : null;
    const point = anchor ? viewport.snapAndConstrain(anchor, raw) : viewport.snap(raw);
    if (anchor && samePoint(anchor, point)) {
      refresh();
      return;
    }
    if (!draft || draft.tool !== 'room') draft = { tool: 'room', points: [] };
    draft.points.push(copyPoint(point));
    refresh();
    publish();
  }

  function twoPointDown(event, raw, toolId) {
    event.preventDefault();
    const isWall = toolId === 'wall';
    if (!draft || draft.tool !== toolId) {
      // First point: existing wall endpoints win over the grid so a new wall
      // can start exactly on an existing vertex.
      const snapped = isWall ? wallVertexSnap(raw) : null;
      const anchor = snapped ? copyPoint(snapped) : viewport.snap(raw);
      draft = { tool: toolId, anchor: copyPoint(anchor) };
      refresh();
      publish();
      return;
    }
    // End point: snapping to an existing wall endpoint (not the chain anchor)
    // wins so joins coincide exactly; otherwise grid snap + ortho apply.
    const endSnap = isWall ? wallVertexSnap(raw, draft.anchor) : null;
    const b = endSnap ? copyPoint(endSnap) : viewport.snapAndConstrain(draft.anchor, raw);
    if (!commitTwoPoint(toolId, draft.anchor, b)) refresh();
  }

  function rectDown(event, local, raw) {
    event.preventDefault();
    const hasAnchor = Boolean(draft && draft.tool === 'rect');
    const snapped = viewport.snap(raw);
    const anchor = hasAnchor ? draft.anchor : snapped;
    pointer = {
      mode: 'rect-drag',
      pointerId: event.pointerId,
      downLocal: local,
      anchor: copyPoint(anchor),
      start: copyPoint(snapped),
      current: copyPoint(snapped),
      fromDraft: hasAnchor,
      moved: false,
    };
    capture(event);
    refresh();
    publish();
  }

  function freehandDown(event, local, raw) {
    event.preventDefault();
    pointer = { mode: 'freehand', pointerId: event.pointerId, lastLocal: local, samples: [copyPoint(raw)] };
    capture(event);
    refresh();
    publish();
  }

  function pointerDown(event, local, raw, toolId) {
    if (destroyed || pointer) return false;
    if (toolId === 'room') roomDown(event, raw);
    else if (toolId === 'wall' || toolId === 'line' || toolId === 'dimension') twoPointDown(event, raw, toolId);
    else if (toolId === 'rect') rectDown(event, local, raw);
    else if (toolId === 'freehand') freehandDown(event, local, raw);
    else return false;
    return true;
  }

  // --- Pointer move / end handlers -----------------------------------------------

  function pointerMove(event, local, raw) {
    if (destroyed || !pointer || pointer.pointerId !== event.pointerId) return false;
    const active = pointer;
    if (active.mode === 'rect-drag') {
      if (!active.moved && Math.hypot(local.x - active.downLocal.x, local.y - active.downLocal.y) > DRAG_THRESHOLD_PX) {
        active.moved = true;
      }
      if (active.moved) {
        const nextPoint = viewport.snap(raw);
        if (nextPoint.x !== active.current.x || nextPoint.y !== active.current.y) {
          active.current = nextPoint;
          refresh();
        }
      }
      return true;
    }
    if (active.mode === 'freehand') {
      if (Math.hypot(local.x - active.lastLocal.x, local.y - active.lastLocal.y) < FREEHAND_SAMPLE_PX) return true;
      active.lastLocal = local;
      if (active.samples.length < FREEHAND_MAX_SAMPLES) active.samples.push(copyPoint(raw));
      refresh();
      return true;
    }
    return false;
  }

  function pointerEnd(event, local, raw, cancelled) {
    if (destroyed || !pointer || pointer.pointerId !== event.pointerId) return false;
    const active = pointer;

    if (active.mode === 'rect-drag') {
      pointer = null;
      release(active.pointerId);
      if (cancelled) {
        refresh();
        publish();
        return true;
      }
      const moved = active.moved
        || Math.hypot(local.x - active.downLocal.x, local.y - active.downLocal.y) > DRAG_THRESHOLD_PX;
      if (moved) {
        if (!commitRect(active.anchor, viewport.snap(raw))) {
          refresh();
          publish();
        }
        return true;
      }
      const b = viewport.snap(raw);
      if (active.fromDraft) {
        if (!commitRect(active.anchor, b)) {
          refresh();
          publish();
        }
        return true;
      }
      // First tap: keep the corner as a pending anchor for a second tap.
      draft = { tool: 'rect', anchor: copyPoint(active.start) };
      refresh();
      publish();
      return true;
    }

    if (active.mode === 'freehand') {
      const samples = active.samples.map(copyPoint);
      const scale = scalePx();
      if (samples.length) {
        const last = samples[samples.length - 1];
        if (Math.hypot(raw.x - last.x, raw.y - last.y) * scale >= 1) samples.push(copyPoint(raw));
      }
      pointer = null;
      release(active.pointerId);
      const drawing = getDrawing();
      if (!cancelled && drawing) {
        const simplified = simplifyFreehand(samples, FREEHAND_SIMPLIFY_PX / scale);
        if (simplified.length >= 2 && polylineLength(simplified) >= MIN_FEATURE_FT) {
          const element = makeFreehand(simplified, nextElementName(drawing, 'shape', 'freehand'));
          addElement('shape', element);
          draft = null;
          refresh();
          publish();
          emitCommit({ action: 'create', kind: 'shape', id: element.id, element });
          return true;
        }
      }
      refresh();
      publish();
      return true;
    }
    return false;
  }

  // --- State access and silent resets ---------------------------------------------

  function hasPointer() {
    return Boolean(pointer);
  }

  function getPointer() {
    return pointer;
  }

  function getDraft() {
    return draft;
  }

  function hasDraftOrPointer() {
    return Boolean(draft || pointer);
  }

  function getDraftInfo() {
    if (draft) {
      if (draft.tool === 'room') {
        return {
          tool: 'room',
          count: draft.points.length,
          canClose: draft.points.length >= 3 && polygonArea(draft.points) >= MIN_ROOM_AREA_FT2,
          transient: false,
        };
      }
      return { tool: draft.tool, count: 1, canClose: false, transient: false };
    }
    if (pointer && pointer.mode === 'freehand') return { tool: 'freehand', count: 0, canClose: false, transient: true };
    if (pointer && pointer.mode === 'rect-drag') return { tool: 'rect', count: 0, canClose: false, transient: true };
    return null;
  }

  function undoDraftPoint() {
    if (draft) {
      if (draft.tool !== 'room' || !draft.points.length) return false;
      draft.points.pop();
      if (!draft.points.length) draft = null;
      return true;
    }
    // Freehand while dragging: "deshacer" simply discards the unfinished stroke.
    if (pointer && pointer.mode === 'freehand') {
      abortPointer();
      return true;
    }
    return false;
  }

  function closeDraft() {
    return draft && draft.tool === 'room' ? finishRoom() : false;
  }

  // Silent: discards pointer and draft without publishing (caller refreshes).
  function cancelDraft() {
    const hadPointer = abortPointer();
    const hadDraft = Boolean(draft);
    draft = null;
    return hadPointer || hadDraft;
  }

  // Silent: aborts an active rect/freehand pointer (no draft is kept).
  function abortPointer() {
    if (!pointer) return false;
    const active = pointer;
    pointer = null;
    release(active.pointerId);
    return true;
  }

  // Silent: used when switching tools or suspending the controller.
  function reset() {
    const had = cancelDraft();
    return had;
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
    abortPointer,
    reset,
    cancelDraft,
    undoDraftPoint,
    closeDraft,
    hasPointer,
    getPointer,
    getDraft,
    hasDraftOrPointer,
    getDraftInfo,
    destroy,
  };
}
