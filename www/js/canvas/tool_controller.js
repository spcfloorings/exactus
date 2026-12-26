// Pointer-driven tool controller for the 2D editor (Phases 2.2-2.4):
// routes canvas pointer events to the active interaction (selection/handles
// in selection_tools.js, drawing and dimension tools in drawing_tools.js,
// opening placement in opening_tools.js), computes overlay previews through
// tool_visuals.js and exposes the public tool/selection/history/editing API
// consumed by the editor and the inspector. getMeasureState() returns a
// read-only snapshot (tool, draft, pointer, hover cursor) for the live
// measurement chips of the contextual bar. No storage access and no DOM
// tree building (only pointer capture helpers and canvas listeners).
//
// Pointer ownership: a single pointer drives the active interaction (the
// selection drag, a drawing tool, opening placement or the viewport pan/pinch
// in pan mode). Additional pointers that arrive while an interaction is live
// are ignored, so a second finger never corrupts an edit.

import { ANNOTATION_TOOL_IDS, getTool } from './tools.js';
import { computeToolVisuals } from './tool_visuals.js';
import { countOpeningsForWall, findElementInDrawing } from './element_ops.js';
import { createDrawingTools } from './drawing_tools.js';
import { createOpeningTools } from './opening_tools.js';
import { createAnnotationTools } from './annotation_tools.js';
import { createSelectionTools } from './selection_tools.js';

// Kept exported from this module (stable Phase 2.2 contract).
export { HIT_TOLERANCE_PX, DRAG_THRESHOLD_PX } from './selection_tools.js';

const SELECTABLE_KINDS = Object.freeze(['room', 'wall', 'opening', 'dimension', 'shape']);

export function createToolController({
  canvas,
  viewport,
  getDrawing,
  onOverlay = () => {},
  onStateChange = () => {},
  onLiveChange = () => {},
  onCommit = () => {},
  onNotice = () => {},
}) {
  if (!canvas || !viewport) throw new Error('El controlador de herramientas necesita un lienzo y un viewport.');

  let activeTool = 'select';
  let hoverWorld = null; // last hover position (mouse/pen only)
  let preview = null;
  let markers = [];
  let snapMarker = null;
  let suspended = false;
  let destroyed = false;

  // --- Helpers ------------------------------------------------------------------

  function localPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function toWorld(local) {
    return viewport.pxToFt(local);
  }

  function capture(event) {
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch (err) {
      // Capture is best-effort (for example, synthetic events in tests).
    }
  }

  function releaseCapture(pointerId) {
    try {
      if (typeof canvas.hasPointerCapture === 'function' && canvas.hasPointerCapture(pointerId)) {
        canvas.releasePointerCapture(pointerId);
      }
    } catch (err) {
      // Ignore release failures.
    }
  }

  // Shows a subtle notice; an empty string asks the editor to hide it (used
  // when a blocked drag returns to a valid position).
  function notify(message) {
    if (destroyed || typeof message !== 'string' || typeof onNotice !== 'function') return;
    const text = message.trim();
    onNotice(text, text ? 'warn' : 'info');
  }

  // --- Overlay / state publication ----------------------------------------------

  function buildOverlay() {
    const selectionState = selectionTools.getOverlayState();
    return {
      selection: selectionState.selection,
      preview,
      snap: snapMarker,
      markers: markers.slice(),
      handles: selectionState.handles,
    };
  }

  function publishOverlay() {
    if (destroyed) return;
    onOverlay(buildOverlay());
  }

  function publishState() {
    if (destroyed) return;
    onStateChange();
  }

  function refreshOverlay(cursorWorld = hoverWorld) {
    if (destroyed) return;
    const visual = computeToolVisuals({
      toolId: activeTool,
      draft: drawingTools ? drawingTools.getDraft() : null,
      pointer: (drawingTools ? drawingTools.getPointer() : null) || (openingTools ? openingTools.getPointer() : null),
      cursor: cursorWorld,
      viewport,
      drawing: getDrawing(),
      openingType: openingTools ? openingTools.getOpeningType() : 'door',
      annotation: annotationTools ? annotationTools.getPreview(activeTool, cursorWorld) : null,
    });
    preview = visual.preview;
    markers = visual.markers;
    snapMarker = visual.snap;
    publishOverlay();
  }

  // --- Tool modules wiring --------------------------------------------------------

  const drawingTools = createDrawingTools({
    canvas,
    viewport,
    getDrawing,
    capturePointer: capture,
    releasePointer: releaseCapture,
    onRefresh: () => refreshOverlay(),
    onState: () => publishState(),
    onCommit: (change) => {
      if (!destroyed) onCommit(change);
    },
  });

  const openingTools = createOpeningTools({
    canvas,
    viewport,
    getDrawing,
    capturePointer: capture,
    releasePointer: releaseCapture,
    onRefresh: () => refreshOverlay(),
    onState: () => publishState(),
    onCommit: (change) => {
      if (!destroyed) onCommit(change);
    },
    onNotice: (message, tone) => {
      if (!destroyed && typeof onNotice === 'function') onNotice(message, tone || 'warn');
    },
  });

  const annotationTools = createAnnotationTools({
    canvas,
    viewport,
    getDrawing,
    capturePointer: capture,
    releasePointer: releaseCapture,
    onRefresh: () => refreshOverlay(),
    onState: () => publishState(),
    onCommit: (change) => {
      if (!destroyed) onCommit(change);
    },
    onNotice: (message, tone) => {
      if (!destroyed && typeof onNotice === 'function') onNotice(message, tone || 'warn');
    },
  });

  const selectionTools = createSelectionTools({
    canvas,
    viewport,
    getDrawing,
    capturePointer: capture,
    releasePointer: releaseCapture,
    onOverlayChange: () => publishOverlay(),
    onRefreshOverlay: () => refreshOverlay(),
    onStateChange: () => publishState(),
    onLiveChange: () => {
      if (!destroyed) onLiveChange();
    },
    onCommit: (change) => {
      if (!destroyed) onCommit(change);
    },
    onNotice: (message) => notify(message),
  });

  // The active press belongs to at most one tool module at a time.
  function pointerOwner() {
    if (drawingTools.hasPointer()) return drawingTools;
    if (openingTools.hasPointer()) return openingTools;
    if (annotationTools.hasPointer()) return annotationTools;
    return null;
  }

  // --- Pointer listeners ----------------------------------------------------------

  function handlePointerDown(event) {
    if (destroyed || suspended) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    // While an interaction is live (or for non-primary touch/pen pointers),
    // extra pointers are ignored so a second finger never corrupts the edit.
    if (selectionTools.hasPointer() || pointerOwner() || event.isPrimary === false) return;
    const local = localPoint(event);
    const raw = toWorld(local);
    hoverWorld = event.pointerType === 'touch' ? null : raw;
    if (activeTool === 'select' || !getTool(activeTool)) {
      selectionTools.pointerDown(event, local, raw);
      return;
    }
    if (!getDrawing()) return;
    if (activeTool === 'opening') openingTools.pointerDown(event, local, raw, activeTool);
    else if (ANNOTATION_TOOL_IDS.includes(activeTool)) annotationTools.pointerDown(event, local, raw, activeTool);
    else drawingTools.pointerDown(event, local, raw, activeTool);
  }

  function handlePointerMove(event) {
    if (destroyed) return;
    const local = localPoint(event);
    const raw = toWorld(local);
    if (selectionTools.isPointer(event.pointerId)) {
      if (event.pointerType !== 'touch') hoverWorld = raw;
      selectionTools.movePointer(local, raw);
      return;
    }
    if (selectionTools.hasPointer()) return;
    const owner = pointerOwner();
    if (owner) {
      if (event.pointerType !== 'touch') hoverWorld = raw;
      owner.pointerMove(event, local, raw);
      return;
    }
    if (suspended) return;
    if (activeTool === 'select' || !getTool(activeTool) || event.pointerType === 'touch') return;
    // Hover previews (mouse/pen) only repaint when the world point changes.
    if (hoverWorld && Math.abs(hoverWorld.x - raw.x) < 1e-9 && Math.abs(hoverWorld.y - raw.y) < 1e-9) return;
    hoverWorld = raw;
    refreshOverlay(raw);
  }

  function handlePointerEnd(event) {
    if (destroyed) return;
    if (selectionTools.isPointer(event.pointerId)) {
      selectionTools.pointerEnd(event);
      return;
    }
    if (selectionTools.hasPointer()) return;
    const owner = pointerOwner();
    if (owner) {
      const local = localPoint(event);
      const raw = toWorld(local);
      if (event.pointerType === 'touch') hoverWorld = null;
      else if (event.type === 'pointerup') hoverWorld = raw;
      owner.pointerEnd(event, local, raw, event.type !== 'pointerup');
      return;
    }
    if (event.type === 'pointerup' && event.pointerType === 'touch' && activeTool !== 'select' && !suspended) {
      hoverWorld = null;
      refreshOverlay(null);
    }
  }

  function handlePointerLeave() {
    if (destroyed || selectionTools.hasPointer() || pointerOwner()) return;
    hoverWorld = null;
    if (activeTool !== 'select' && getTool(activeTool)) refreshOverlay(null);
  }

  function handleContextMenu(event) {
    event.preventDefault();
  }

  // --- Public state operations ------------------------------------------------------

  function clearSelection() {
    return selectionTools.clearSelection();
  }

  function selectElement(kind, id) {
    if (kind === undefined || kind === null || !id || !SELECTABLE_KINDS.includes(kind)) {
      return clearSelection();
    }
    const element = findElementInDrawing(getDrawing(), kind, id);
    if (!element) {
      if (selectionTools.getSelection()) clearSelection();
      return false;
    }
    selectionTools.abortPointer();
    drawingTools.reset();
    openingTools.reset();
    annotationTools.reset();
    activeTool = 'select';
    selectionTools.setSelection(kind, id);
    hoverWorld = null;
    refreshOverlay(null);
    publishState();
    return true;
  }

  function setActiveTool(toolId) {
    const tool = getTool(toolId);
    if (!tool) return false;
    if (tool.id === activeTool) return true;
    selectionTools.resetSelection();
    drawingTools.reset();
    openingTools.reset();
    annotationTools.reset();
    activeTool = tool.id;
    hoverWorld = null;
    refreshOverlay(null);
    publishState();
    return true;
  }

  function setSuspended(flag) {
    const next = Boolean(flag);
    if (suspended === next) return;
    suspended = next;
    selectionTools.abortPointer();
    selectionTools.clearActiveVertex();
    drawingTools.abortPointer();
    openingTools.abortPointer();
    annotationTools.reset();
    hoverWorld = null;
    refreshOverlay(null);
    publishState();
  }

  // Opening type ('door' | 'window') chosen in the contextual bar. Returns
  // true only when the type changed so the preview can be repainted.
  function setOpeningType(type) {
    if (!openingTools.setOpeningType(type)) return false;
    refreshOverlay(hoverWorld);
    publishState();
    return true;
  }

  function cancelDraft() {
    const hadPointer = selectionTools.abortPointer();
    const hadTool = drawingTools.cancelDraft();
    const hadOpening = openingTools.cancelDraft();
    const hadAnnotation = annotationTools.cancelDraft();
    hoverWorld = null;
    if (hadPointer || hadTool || hadOpening || hadAnnotation) {
      refreshOverlay(null);
      publishState();
      return true;
    }
    return false;
  }

  function undoDraftPoint() {
    const changed = drawingTools.undoDraftPoint();
    if (!changed) return false;
    refreshOverlay();
    publishState();
    return true;
  }

  // --- History hooks ----------------------------------------------------------------

  // Aborts any live pointer interaction before the editor swaps the drawing
  // for an undo/redo snapshot. Drafts (uncommitted rooms/walls) are kept.
  function prepareHistoryStep() {
    selectionTools.abortPointer();
    drawingTools.abortPointer();
    openingTools.abortPointer();
    annotationTools.abortPointer();
    return true;
  }

  // Called by the editor after replacing the drawing with a history snapshot.
  function syncAfterDrawingChange() {
    if (destroyed) return;
    hoverWorld = null;
    selectionTools.syncAfterDrawingChange();
  }

  function getOverlay() {
    return buildOverlay();
  }

  // --- Listeners and teardown --------------------------------------------------------

  canvas.addEventListener('pointerdown', handlePointerDown);
  canvas.addEventListener('pointermove', handlePointerMove);
  canvas.addEventListener('pointerup', handlePointerEnd);
  canvas.addEventListener('pointercancel', handlePointerEnd);
  canvas.addEventListener('lostpointercapture', handlePointerEnd);
  canvas.addEventListener('pointerleave', handlePointerLeave);
  canvas.addEventListener('contextmenu', handleContextMenu);

  function destroy() {
    if (destroyed) return;
    selectionTools.destroy();
    drawingTools.destroy();
    openingTools.destroy();
    annotationTools.destroy();
    destroyed = true;
    canvas.removeEventListener('pointerdown', handlePointerDown);
    canvas.removeEventListener('pointermove', handlePointerMove);
    canvas.removeEventListener('pointerup', handlePointerEnd);
    canvas.removeEventListener('pointercancel', handlePointerEnd);
    canvas.removeEventListener('lostpointercapture', handlePointerEnd);
    canvas.removeEventListener('pointerleave', handlePointerLeave);
    canvas.removeEventListener('contextmenu', handleContextMenu);
  }

  return {
    getActiveTool: () => activeTool,
    setActiveTool,
    setSuspended,
    isSuspended: () => suspended,
    getSelection: () => selectionTools.getSelection(),
    getSelectionInfo: () => selectionTools.getSelectionInfo(),
    getSelectedElement: () => selectionTools.getSelectedElement(),
    selectElement,
    clearSelection,
    getDraftInfo: () => drawingTools.getDraftInfo() || openingTools.getDraftInfo() || annotationTools.getDraftInfo(),
    // Read-only snapshot for the contextual bar's live measurements: active
    // tool, the drawing tool's draft/pointer state and the hover cursor.
    getMeasureState: () => ({
      tool: activeTool,
      draft: drawingTools.getDraft(),
      pointer: drawingTools.getPointer(),
      cursor: hoverWorld,
    }),
    hasDraftOrPointer: () => Boolean(
      selectionTools.hasPointer()
      || drawingTools.hasDraftOrPointer()
      || openingTools.hasDraftOrPointer()
      || annotationTools.hasDraftOrPointer(),
    ),
    cancelDraft,
    undoDraftPoint,
    closeDraft: () => drawingTools.closeDraft(),
    renameSelected: (name) => selectionTools.renameSelected(name),
    editSelected: (field, value) => selectionTools.editSelected(field, value),
    editSelectedMany: (changes) => selectionTools.editSelectedMany(changes),
    getActiveVertexIndex: () => selectionTools.getActiveVertexIndex(),
    canRemoveVertex: () => selectionTools.canRemoveVertex(),
    removeActiveVertex: () => selectionTools.removeActiveVertex(),
    countOpeningsForWall: (wallId) => countOpeningsForWall(getDrawing(), wallId),
    getOpeningType: () => openingTools.getOpeningType(),
    setOpeningType,
    // Annotation session settings (pen/highlighter/eraser, thickness, ink
    // color and stamp symbol/size): changing them refreshes the live preview
    // and republishes state so the contextual options bar stays in sync.
    getInkState: () => annotationTools.getInkState(),
    setInkVariant: (variant) => {
      const changed = annotationTools.setInkVariant(variant);
      if (changed) {
        refreshOverlay(hoverWorld);
        publishState();
      }
      return changed;
    },
    setInkWidth: (width) => {
      const changed = annotationTools.setInkWidth(width);
      if (changed) {
        refreshOverlay(hoverWorld);
        publishState();
      }
      return changed;
    },
    setInkColor: (color) => {
      const changed = annotationTools.setInkColor(color);
      if (changed) {
        refreshOverlay(hoverWorld);
        publishState();
      }
      return changed;
    },
    getStampState: () => annotationTools.getStampState(),
    setStampSymbol: (symbolId) => {
      const changed = annotationTools.setStampSymbol(symbolId);
      if (changed) {
        refreshOverlay(hoverWorld);
        publishState();
      }
      return changed;
    },
    setStampSize: (size) => {
      const changed = annotationTools.setStampSize(size);
      if (changed) {
        refreshOverlay(hoverWorld);
        publishState();
      }
      return changed;
    },
    deleteSelected: () => selectionTools.deleteSelected(),
    prepareHistoryStep,
    syncAfterDrawingChange,
    getOverlay,
    destroy,
  };
}
