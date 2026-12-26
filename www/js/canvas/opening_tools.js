// Opening (door / window) placement tool interaction for the 2D editor
// (Phase 2.3). The user picks Puerta or Ventana in the contextual bar and
// taps a wall: the opening anchors to that wall (wallId + along-wall offset).
// A live preview follows the pen/mouse near a wall and appears as soon as a
// finger touches the canvas over a wall. Taps far from a wall, outside the
// wall ends or on top of another opening create nothing and report a subtle
// notice. The tool stays active so several openings can be placed in a row.
// No storage access and no DOM tree building (only pointer capture).

import {
  DEFAULT_OPENING_TYPE,
  makeOpening,
  nextElementName,
} from './tools.js';
import {
  computeOpeningPlacement,
  OPENING_HIT_TOLERANCE_PX,
  OPENING_NO_WALL_MESSAGE,
} from './openings.js';

export function createOpeningTools({
  canvas,
  viewport,
  getDrawing,
  capturePointer,
  releasePointer,
  onRefresh = () => {},
  onState = () => {},
  onCommit = () => {},
  onNotice = () => {},
}) {
  let openingType = DEFAULT_OPENING_TYPE;
  let pointer = null; // { pointerId, world:{x,y} } while a press is being tracked
  let destroyed = false;

  function toleranceFt() {
    const view = viewport && typeof viewport.getView === 'function' ? viewport.getView() : null;
    const scale = view && view.scalePxPerFt ? view.scalePxPerFt : 1;
    return OPENING_HIT_TOLERANCE_PX / (scale || 1);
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

  function notify(message) {
    if (!destroyed) onNotice(message, 'warn');
  }

  function evaluate(raw) {
    const drawing = getDrawing();
    if (!drawing) return { drawing: null, placement: null };
    return {
      drawing,
      placement: computeOpeningPlacement(drawing, openingType, raw, toleranceFt()),
    };
  }

  function pointerDown(event, local, raw, toolId) {
    if (destroyed || pointer || toolId !== 'opening') return false;
    event.preventDefault();
    const { placement } = evaluate(raw);
    if (!placement) {
      // Away from every wall: nothing is created, only a subtle notice shows.
      notify(OPENING_NO_WALL_MESSAGE);
      return true;
    }
    pointer = { pointerId: event.pointerId, world: { x: raw.x, y: raw.y } };
    capture(event);
    refresh();
    publish();
    return true;
  }

  function pointerMove(event, local, raw) {
    if (destroyed || !pointer || pointer.pointerId !== event.pointerId) return false;
    if (pointer.world && Math.abs(pointer.world.x - raw.x) < 1e-9 && Math.abs(pointer.world.y - raw.y) < 1e-9) return true;
    pointer.world = { x: raw.x, y: raw.y };
    refresh();
    return true;
  }

  function pointerEnd(event, local, raw, cancelled) {
    if (destroyed || !pointer || pointer.pointerId !== event.pointerId) return false;
    const active = pointer;
    pointer = null;
    release(active.pointerId);
    if (cancelled) {
      refresh();
      publish();
      return true;
    }
    const world = raw || active.world;
    const { drawing, placement } = evaluate(world);
    if (!placement) {
      notify(OPENING_NO_WALL_MESSAGE);
      refresh();
      publish();
      return true;
    }
    if (!placement.valid) {
      notify(placement.message || OPENING_NO_WALL_MESSAGE);
      refresh();
      publish();
      return true;
    }
    if (!Array.isArray(drawing.openings)) drawing.openings = [];
    const element = makeOpening(placement.element, nextElementName(drawing, 'opening', openingType));
    drawing.openings.push(element);
    refresh();
    publish();
    if (!destroyed) onCommit({ action: 'create', kind: 'opening', id: element.id, element });
    return true;
  }

  function abortPointer() {
    if (!pointer) return false;
    const active = pointer;
    pointer = null;
    release(active.pointerId);
    return true;
  }

  function getOpeningType() {
    return openingType;
  }

  // Returns true only when the type actually changed.
  function setOpeningType(type) {
    if (type !== 'door' && type !== 'window') return false;
    if (type === openingType) return false;
    openingType = type;
    return true;
  }

  function destroy() {
    if (destroyed) return;
    abortPointer();
    destroyed = true;
  }

  return {
    pointerDown,
    pointerMove,
    pointerEnd,
    abortPointer,
    reset: abortPointer,
    cancelDraft: abortPointer,
    hasPointer: () => Boolean(pointer),
    getPointer: () => pointer,
    getDraft: () => null,
    hasDraftOrPointer: () => Boolean(pointer),
    getDraftInfo: () => null,
    undoDraftPoint: () => false,
    closeDraft: () => false,
    getOpeningType,
    setOpeningType,
    destroy,
  };
}
