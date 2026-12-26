// Selection, move, editing handles and opening drag interactions for the 2D
// editor (Phases 2.2-2.4). Owns the selected element reference, the active
// room vertex and the active selection pointer interaction; the tool
// controller routes canvas pointer events here when the Seleccionar tool is
// active and reads the overlay contribution (selection + handles).
//
// Interactions with Seleccionar:
//   tap on empty canvas    deselect (never pans)
//   tap on an element      select it
//   drag an element body   move it with grid snap (rooms, walls, shapes,
//                          dimensions); openings slide along their wall
//   drag a handle          edit the selected element through handles.js
//                          (room vertices, wall/line/dimension ends, rect
//                          corners, dimension offset, room edge midpoint to
//                          insert a vertex)
//   tap a room midpoint    insert a vertex there; tap a vertex to activate it
//                          so the contextual bar can remove it
//
// Blocked edits (wall too short for its openings, opening overlapping or
// leaving its wall) stop at the last valid position and explain themselves
// through the subtle notice callback. No storage access, no DOM tree
// building (only pointer capture); mutations go through callbacks.

import { cloneJson } from '../core/model.js';
import { elementAnchorPoint, hitTestDrawing, translateElement } from './hit.js';
import {
  deleteElementFromDrawing,
  findElementInDrawing,
  renameElementInDrawing,
} from './element_ops.js';
import {
  getHandles,
  hitHandle,
  insertRoomVertex,
  moveHandle,
  removeRoomVertex,
  HANDLE_HIT_RADIUS_PX,
} from './handles.js';
import { toPoint } from './drawing_render.js';
import {
  projectOnWall,
  roundOpeningOffset,
  validateOpeningPlacement,
  validateWallOpenings,
} from './openings.js';
import { applyFieldEdit } from './element_edit.js';
import { isAnnotationShape } from './annotation_shapes.js';

export const HIT_TOLERANCE_PX = 16;
export const DRAG_THRESHOLD_PX = 4;

function wallLengthOf(wall) {
  if (!wall) return 0;
  const a = toPoint(wall.a) || toPoint(wall.start);
  const b = toPoint(wall.b) || toPoint(wall.end);
  return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
}

function elementChanged(current, original) {
  if (!current || !original) return false;
  return JSON.stringify(current) !== JSON.stringify(original);
}

export function createSelectionTools({
  canvas,
  viewport,
  getDrawing,
  capturePointer = null,
  releasePointer = null,
  onOverlayChange = () => {},
  onRefreshOverlay = () => {},
  onStateChange = () => {},
  onLiveChange = () => {},
  onCommit = () => {},
  onNotice = () => {},
}) {
  let selection = null; // { kind, id } | null
  let selectPointer = null; // { mode:'move'|'handle'|'opening', ... } | null
  let activeVertexIndex = null; // active room vertex (for "Quitar vértice") | null
  let destroyed = false;

  // --- Helpers ------------------------------------------------------------------

  function scalePx() {
    return viewport.getView().scalePxPerFt || 1;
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

  function releaseCapture(pointerId) {
    if (typeof releasePointer === 'function') {
      releasePointer(pointerId);
      return;
    }
    try {
      if (typeof canvas.hasPointerCapture === 'function' && canvas.hasPointerCapture(pointerId)) {
        canvas.releasePointerCapture(pointerId);
      }
    } catch (err) {
      // Ignore release failures.
    }
  }

  function notify(message) {
    if (!destroyed && typeof message === 'string') onNotice(message);
  }

  function replaceElement(kind, id, nextElement) {
    const drawing = getDrawing();
    const key = { room: 'rooms', wall: 'walls', opening: 'openings', dimension: 'dimensions', shape: 'shapes' }[kind];
    if (!drawing || !key) return false;
    if (!Array.isArray(drawing[key])) drawing[key] = [];
    const list = drawing[key];
    const index = list.findIndex((item) => item && item.id === id);
    if (index < 0) return false;
    list[index] = nextElement;
    return true;
  }

  // --- Handles overlay state ----------------------------------------------------

  // World-space handle descriptors of the selected element plus their visual
  // state (active while dragged or, for a room vertex, while selected).
  function currentHandles() {
    if (!selection) return [];
    const element = findElementInDrawing(getDrawing(), selection.kind, selection.id);
    if (!element) return [];
    const dragId = selectPointer && selectPointer.mode === 'handle' ? selectPointer.handle.id : null;
    return getHandles(selection.kind, element).map((handle) => ({
      role: handle.role,
      point: { x: handle.point.x, y: handle.point.y },
      active: dragId
        ? dragId === handle.id
        : (selection.kind === 'room' && handle.role === 'vertex' && handle.index === activeVertexIndex),
    }));
  }

  function getOverlayState() {
    return {
      selection: selection ? [{ kind: selection.kind, id: selection.id }] : [],
      handles: currentHandles(),
    };
  }

  // --- Selection pointer interaction --------------------------------------------

  function abortPointer() {
    if (!selectPointer) return false;
    const active = selectPointer;
    selectPointer = null;
    if (active.moved) {
      replaceElement(active.kind, active.id, active.original);
      onLiveChange();
    }
    releaseCapture(active.pointerId);
    return true;
  }

  // Handle (if any) of the selected element whose 48 px touch target
  // contains the local pointer position. Handles win over element hits.
  function handleUnderPointer(local) {
    if (!selection) return null;
    const element = findElementInDrawing(getDrawing(), selection.kind, selection.id);
    if (!element) return null;
    const handles = getHandles(selection.kind, element);
    if (!handles.length) return null;
    return hitHandle(handles, local, (point) => viewport.ftToPx(point), HANDLE_HIT_RADIUS_PX);
  }

  function startHandleDrag(event, local, raw) {
    if (!selection) return false;
    const pressed = handleUnderPointer(local);
    if (!pressed) return false;
    const drawing = getDrawing();
    const element = findElementInDrawing(drawing, selection.kind, selection.id);
    if (!element) return false;
    event.preventDefault();
    const original = cloneJson(element);
    let snapshot = cloneJson(element);
    let handle = { ...pressed, point: { x: pressed.point.x, y: pressed.point.y } };
    let pendingApply = false;

    if (selection.kind === 'room') {
      if (handle.role === 'add') {
        // Edge midpoint: build the room with the inserted vertex now and drag
        // it as a normal vertex; a plain tap inserts it at the midpoint.
        const inserted = insertRoomVertex(original, handle.edge);
        if (!inserted) return false;
        snapshot = inserted;
        const newIndex = handle.edge + 1;
        const newPoint = toPoint(snapshot.points[newIndex]);
        handle = {
          id: `vertex-${newIndex}`,
          role: 'vertex',
          index: newIndex,
          point: { x: newPoint.x, y: newPoint.y },
        };
        pendingApply = true;
      } else if (handle.role === 'vertex') {
        activeVertexIndex = handle.index;
      }
    }

    selectPointer = {
      mode: 'handle',
      pointerId: event.pointerId,
      kind: selection.kind,
      id: selection.id,
      handle,
      snapshot,
      original,
      downLocal: local,
      downWorld: raw,
      moved: false,
      pendingApply,
      lastBlockMessage: null,
    };
    capture(event);
    onOverlayChange();
    onStateChange();
    return true;
  }

  function pointerDown(event, local, raw) {
    if (destroyed) return;
    const drawing = getDrawing();
    if (!drawing) return;

    if (startHandleDrag(event, local, raw)) return;

    const hit = hitTestDrawing(drawing, raw, { toleranceFt: HIT_TOLERANCE_PX / scalePx() });
    if (!hit) {
      if (selection) clearSelection();
      return;
    }
    selection = { kind: hit.kind, id: hit.id };
    activeVertexIndex = null;
    onOverlayChange();
    const element = findElementInDrawing(drawing, hit.kind, hit.id);

    // Openings have no handles: dragging slides them along their wall.
    if (element && hit.kind === 'opening') {
      const wall = findElementInDrawing(drawing, 'wall', element.wallId || element.wall);
      if (wall) {
        event.preventDefault();
        const wallLength = wallLengthOf(wall);
        const projection = projectOnWall(wall, raw);
        const offsetValue = Number(element.offset);
        const startOffset = Number.isFinite(offsetValue) ? offsetValue : wallLength / 2;
        selectPointer = {
          mode: 'opening',
          pointerId: event.pointerId,
          kind: 'opening',
          id: element.id,
          wallId: wall.id,
          snapshot: cloneJson(element),
          original: cloneJson(element),
          startOffset,
          grabDelta: projection ? startOffset - projection.offset : 0,
          downLocal: local,
          downWorld: raw,
          moved: false,
          lastBlockMessage: null,
        };
        capture(event);
        onStateChange();
        return;
      }
    }

    const anchor = element ? elementAnchorPoint(hit.kind, element) : null;
    if (element && anchor) {
      event.preventDefault();
      selectPointer = {
        mode: 'move',
        pointerId: event.pointerId,
        kind: hit.kind,
        id: hit.id,
        downLocal: local,
        downWorld: raw,
        moved: false,
        anchor,
        snapshot: cloneJson(element),
        original: cloneJson(element),
      };
      capture(event);
    } else if (event.pointerType === 'touch') {
      event.preventDefault();
    }
    onStateChange();
  }

  function movePointer(local, raw) {
    const active = selectPointer;
    if (!active) return;
    if (!active.moved) {
      if (Math.hypot(local.x - active.downLocal.x, local.y - active.downLocal.y) <= DRAG_THRESHOLD_PX) return;
      active.moved = true;
    }

    if (active.mode === 'move') {
      let dx = raw.x - active.downWorld.x;
      let dy = raw.y - active.downWorld.y;
      // Annotations are free marks: dragging them never snaps to the grid.
      if (viewport.isSnapEnabled() && active.anchor && !isAnnotationShape(active.snapshot)) {
        // Snap the element's anchor point so the whole element lands on grid.
        const target = viewport.snap({ x: active.anchor.x + dx, y: active.anchor.y + dy });
        dx = target.x - active.anchor.x;
        dy = target.y - active.anchor.y;
      }
      // Repeated pointer moves inside the same snapped cell change nothing:
      // skip the element copy and the redraw.
      if (active.lastDx === dx && active.lastDy === dy) return;
      active.lastDx = dx;
      active.lastDy = dy;
      const next = translateElement(active.kind, active.snapshot, dx, dy);
      if (!next) return;
      replaceElement(active.kind, active.id, next);
      onLiveChange();
      return;
    }

    if (active.mode === 'handle') {
      const target = {
        x: active.handle.point.x + (raw.x - active.downWorld.x),
        y: active.handle.point.y + (raw.y - active.downWorld.y),
      };
      if (active.lastTarget
        && Math.abs(active.lastTarget.x - target.x) < 1e-9
        && Math.abs(active.lastTarget.y - target.y) < 1e-9) return;
      active.lastTarget = target;
      const next = moveHandle(active.kind, active.snapshot, active.handle, target, viewport);
      if (!next) return;
      if (active.kind === 'wall') {
        // Anchored openings must still fit inside the candidate wall; when
        // they would not, the wall stops at its last valid position and the
        // reason shows once as a subtle notice.
        const check = validateWallOpenings(getDrawing(), next);
        if (!check.ok) {
          if (active.lastBlockMessage !== check.message) {
            active.lastBlockMessage = check.message;
            notify(check.message);
          }
          return;
        }
        if (active.lastBlockMessage) {
          active.lastBlockMessage = null;
          notify('');
        }
      }
      replaceElement(active.kind, active.id, next);
      onLiveChange();
      return;
    }

    if (active.mode === 'opening') {
      const wall = findElementInDrawing(getDrawing(), 'wall', active.wallId);
      if (!wall) return;
      const projection = projectOnWall(wall, raw);
      if (!projection) return;
      const candidateOffset = roundOpeningOffset(projection.offset + active.grabDelta);
      if (active.lastOffset === candidateOffset) return;
      active.lastOffset = candidateOffset;
      const candidate = { ...active.snapshot, offset: candidateOffset };
      const check = validateOpeningPlacement(getDrawing(), candidate, { ignoreId: active.id });
      if (!check.ok) {
        if (active.lastBlockMessage !== check.message && check.message) {
          active.lastBlockMessage = check.message;
          notify(check.message);
        }
        return;
      }
      if (active.lastBlockMessage) {
        active.lastBlockMessage = null;
        notify('');
      }
      replaceElement('opening', active.id, candidate);
      onLiveChange();
    }
  }

  function finishPointer(active, cancelled) {
    selectPointer = null;
    releaseCapture(active.pointerId);
    const blockedMessage = active.lastBlockMessage;
    if (cancelled) {
      if (active.moved) {
        replaceElement(active.kind, active.id, active.original);
        onLiveChange();
      }
      onOverlayChange();
      return;
    }

    if (active.moved) {
      const current = findElementInDrawing(getDrawing(), active.kind, active.id);
      if (elementChanged(current, active.original)) {
        if (active.mode === 'handle' && active.kind === 'room') {
          activeVertexIndex = active.handle.index;
          if (active.pendingApply) onStateChange();
        }
        onOverlayChange();
        let action = 'move';
        if (active.mode === 'handle') action = active.pendingApply ? 'insert-vertex' : 'resize';
        onCommit({ action, kind: active.kind, id: active.id });
        // The stuck move stopped at its last valid position: keep explaining
        // why after the commit (which normally clears older notices).
        if (blockedMessage) notify(blockedMessage);
        return;
      }
      onOverlayChange();
      return;
    }

    // Plain tap on an edge midpoint handle: inserts a vertex at that midpoint.
    if (active.pendingApply) {
      replaceElement(active.kind, active.id, active.snapshot);
      activeVertexIndex = active.handle.index;
      onLiveChange();
      onOverlayChange();
      onStateChange();
      onCommit({ action: 'insert-vertex', kind: active.kind, id: active.id });
      return;
    }
    // Plain tap on an existing handle (for example a room vertex): the active
    // vertex state was already published on pointerdown.
    onOverlayChange();
  }

  function pointerEnd(event) {
    if (!selectPointer) return false;
    if (selectPointer.pointerId !== event.pointerId) return false;
    finishPointer(selectPointer, event.type !== 'pointerup');
    return true;
  }

  // --- Selection state operations --------------------------------------------------

  function clearSelection() {
    if (!selection) return false;
    selection = null;
    activeVertexIndex = null;
    onOverlayChange();
    onStateChange();
    return true;
  }

  // Sets the selection silently (no publication); the controller refreshes
  // overlays and state after switching the active tool.
  function setSelection(kind, id) {
    selection = kind && id ? { kind, id } : null;
    activeVertexIndex = null;
  }

  // Called when switching tools or suspending: aborts any drag and clears the
  // selection and active vertex without publishing (the caller refreshes).
  function resetSelection() {
    abortPointer();
    selection = null;
    activeVertexIndex = null;
  }

  function clearActiveVertex() {
    activeVertexIndex = null;
  }

  function getSelection() {
    if (!selection) return null;
    return findElementInDrawing(getDrawing(), selection.kind, selection.id)
      ? { kind: selection.kind, id: selection.id }
      : null;
  }

  function getSelectedElement() {
    if (!selection) return null;
    return findElementInDrawing(getDrawing(), selection.kind, selection.id);
  }

  function getSelectionInfo() {
    if (!selection) return null;
    const element = getSelectedElement();
    if (!element) return null;
    let type = null;
    if (selection.kind === 'shape') {
      // Annotations report their subtype (ink | arrow | ellipse | dotted |
      // stamp) as the selection type so labels, hints and the edit dialog
      // describe the mark instead of the generic 'annotation' shape type.
      type = element.type === 'annotation' ? (element.subtype || 'ink') : (element.type || 'polyline');
    } else if (selection.kind === 'opening') type = element.type === 'window' ? 'window' : 'door';
    return {
      kind: selection.kind,
      id: selection.id,
      name: typeof element.name === 'string' ? element.name : '',
      type,
    };
  }

  function getActiveVertexIndex() {
    return activeVertexIndex;
  }

  function canRemoveVertex() {
    if (!selection || selection.kind !== 'room' || activeVertexIndex === null) return false;
    const element = getSelectedElement();
    if (!element) return false;
    return Boolean(removeRoomVertex(element, activeVertexIndex));
  }

  function removeActiveVertex() {
    if (!canRemoveVertex()) return false;
    const element = getSelectedElement();
    const next = removeRoomVertex(element, activeVertexIndex);
    if (!next) return false;
    const id = selection.id;
    replaceElement('room', id, next);
    activeVertexIndex = null;
    onRefreshOverlay();
    onStateChange();
    onCommit({ action: 'remove-vertex', kind: 'room', id });
    return true;
  }

  // Applies one inspector field edit to the selected element. value is the
  // canonical value (feet) or opening type. Returns { ok, message?, code? }.
  function editSelected(field, value) {
    if (!selection) return { ok: false, code: 'no-selection', message: 'Selecciona un elemento para editarlo.' };
    const drawing = getDrawing();
    const element = drawing ? getSelectedElement() : null;
    if (!element) return { ok: false, code: 'missing', message: 'El elemento ya no está disponible.' };
    const result = applyFieldEdit(drawing, selection.kind, element, field, value);
    if (!result || !result.ok) {
      return result && !result.ok
        ? result
        : { ok: false, code: 'invalid', message: 'No se pudo aplicar el cambio.' };
    }
    if (result.element === element) return { ok: true };
    if (!replaceElement(selection.kind, selection.id, result.element)) {
      return { ok: false, code: 'missing', message: 'El elemento ya no está disponible.' };
    }
    onRefreshOverlay();
    onStateChange();
    onCommit({ action: 'edit', kind: selection.kind, id: selection.id, field });
    return { ok: true };
  }

  // Applies several field edits (and optionally a new name) to the selected
  // element as ONE undoable commit. changes = { name?, fields: [{ field, value }] }.
  // Every field goes through applyFieldEdit against the progressively updated
  // copy (opening type first, then sizes, then the name). On the first failure
  // nothing is applied and { ok:false, field, message } is returned; when the
  // result equals the stored element no commit is recorded.
  function editSelectedMany(changes = {}) {
    if (!selection) return { ok: false, code: 'no-selection', message: 'Selecciona un elemento para editarlo.' };
    const drawing = getDrawing();
    const element = drawing ? getSelectedElement() : null;
    if (!element) {
      clearSelection();
      return { ok: false, code: 'missing', message: 'El elemento ya no está disponible.' };
    }
    const fields = Array.isArray(changes && changes.fields) ? changes.fields : [];
    let next = cloneJson(element);
    for (const item of fields) {
      if (!item || typeof item.field !== 'string') continue;
      const result = applyFieldEdit(drawing, selection.kind, next, item.field, item.value);
      if (!result || !result.ok) {
        return {
          ok: false,
          field: item.field,
          code: (result && result.code) || 'invalid',
          message: (result && result.message) || 'No se pudo aplicar el cambio.',
        };
      }
      next = result.element;
    }
    const originalName = typeof element.name === 'string' ? element.name : '';
    if (typeof changes.name === 'string') {
      const trimmed = changes.name.trim();
      if (!trimmed) {
        return { ok: false, field: 'name', code: 'invalid', message: 'Escribe un nombre para el elemento.' };
      }
      // An unchanged name keeps auto-generated opening names refreshed by a type change.
      if (trimmed !== originalName) next = { ...next, name: trimmed };
    }
    if (elementChanged(next, element)) {
      if (!replaceElement(selection.kind, selection.id, next)) {
        clearSelection();
        return { ok: false, code: 'missing', message: 'El elemento ya no está disponible.' };
      }
      onRefreshOverlay();
      onStateChange();
      onCommit({ action: 'edit', kind: selection.kind, id: selection.id });
      return { ok: true, changed: true };
    }
    return { ok: true, changed: false };
  }

  function renameSelected(name) {
    const value = typeof name === 'string' ? name.trim() : '';
    const drawing = getDrawing();
    if (!selection || !value || !drawing) return false;
    const current = getSelectedElement();
    if (!current) return false;
    const currentName = typeof current.name === 'string' ? current.name : '';
    if (currentName === value) return true;
    if (!renameElementInDrawing(drawing, selection.kind, selection.id, value)) return false;
    onOverlayChange();
    onStateChange();
    onCommit({ action: 'rename', kind: selection.kind, id: selection.id });
    return true;
  }

  function deleteSelected() {
    if (!selection) return false;
    const { kind, id } = selection;
    const drawing = getDrawing();
    if (!drawing) return false;
    if (!deleteElementFromDrawing(drawing, kind, id).removed) return false;
    selection = null;
    activeVertexIndex = null;
    onRefreshOverlay();
    onStateChange();
    onCommit({ action: 'delete', kind, id });
    return true;
  }

  // Called by the editor after replacing the drawing with a history snapshot:
  // keeps the selection only when that element still exists, drops the
  // active vertex and republishes overlay/state.
  function syncAfterDrawingChange() {
    if (destroyed) return;
    activeVertexIndex = null;
    if (selection && !findElementInDrawing(getDrawing(), selection.kind, selection.id)) {
      selection = null;
    }
    onRefreshOverlay();
    onStateChange();
  }

  function destroy() {
    if (destroyed) return;
    abortPointer();
    destroyed = true;
  }

  return {
    pointerDown,
    movePointer,
    pointerEnd,
    hasPointer: () => Boolean(selectPointer),
    isPointer: (pointerId) => Boolean(selectPointer && selectPointer.pointerId === pointerId),
    abortPointer,
    getOverlayState,
    clearSelection,
    setSelection,
    resetSelection,
    clearActiveVertex,
    getSelection,
    getSelectedElement,
    getSelectionInfo,
    getActiveVertexIndex,
    canRemoveVertex,
    removeActiveVertex,
    editSelected,
    editSelectedMany,
    renameSelected,
    deleteSelected,
    syncAfterDrawingChange,
    destroy,
  };
}
