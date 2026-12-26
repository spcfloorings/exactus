// Canvas editor orchestration for measured-plan measurements (Phases
// 2.2-2.4): builds the vertical icon tool rail (left), the view/history
// toolbar (top), canvas stage, contextual actions bar and transient notice
// line, wires the viewport, renderer, tool controller and the calculations
// panel (full-screen screen, attached for live updates), keeps the undo/redo
// history of the drawing (history.js), persists the drawing with debounced
// autosave through storage.js and tears every listener/timer down cleanly
// when the measurement workspace is disposed. The same editor instance stays
// alive (detached from the DOM) while the calculations screen is shown, so
// the view, selection, active tool and history survive "Hacer cálculos" and
// "Volver al dibujo".
//
// Contextual bar measurements: the bar gets two read-only providers built on
// canvas/element_measures.js and the project's unitSystem: the selected
// element's measures (area/perimeter/length/width/height, none for
// annotations) and the live draft measures (length to the pointer for
// wall/line/dimension, accumulated perimeter and polygon area for rooms,
// area/perimeter for rectangles, stroke length for freehand). During
// pointermove (onOverlay) and selection drags (onLiveChange) only
// contextBar.refreshMeasures() runs, which rewrites chip texts without
// rebuilding the bar; updateContextBar() still rebuilds it on state changes.
//
// Tools (see tools.js / tool_controller.js): Seleccionar (move, editing
// handles, opening drag along its wall), Espacio cerrado, Pared, Línea,
// Rectángulo, Dibujo libre, Vano (door/window anchored to a wall; type
// picked in the contextual bar) and Cota (two-tap manual dimension).
// "Mover vista" is a view toggle: while pressed, single-finger drag pans the
// canvas (pinch works there too); otherwise gestures belong to the active
// tool and dragging empty canvas with Seleccionar never pans (wheel and zoom
// buttons always work).
//
// History: every committed mutation records a drawing snapshot (50 steps).
// Deshacer/Rehacer live in the view toolbar, have disabled states and tips,
// and answer Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z on desktop when focus is not in
// a text field or dialog. Undo/redo autosaves and deselects the element if
// it no longer exists; the stack is not persisted across reloads.
//
// Deleting an element (contextual "Eliminar", including a wall that drags its
// openings) or a room vertex ("Quitar vértice") that would leave realized
// calculations without data is guarded: before mutating anything, the
// resulting drawing is evaluated on a copy and the realized calculations that
// would become unavailable are listed in a confirmation dialog that warns
// they will be removed together with their material lines. Confirming deletes
// the element and prunes those calculations/lines in ONE history commit and
// persists immediately (cancel changes nothing). Undo/redo only snapshots the
// drawing: undoing such a deletion restores the drawing, but the removed
// calculations and their material lines are NOT restored automatically.
//
// Public API:
//   { element, viewport, renderer, canvas, controller, mount(), destroy(),
//     refresh(measurement), setDrawing(drawing), setActiveTool(id | 'pan' | null),
//     getActiveTool(), getSelection(), getDrawing(), flush(), attachPanel(panel),
//     setLeadingControls(nodes), activate(), undo(), redo(), canUndo(), canRedo(),
//     getUnitSystem(),
//     getSelectionInfo(), getSelectedElement(), renameSelection(name),
//     editSelectionField(field, value), applySelectionEdit({ name, fields }),
//     editSelection(), deleteSelection(), notify(message), getMeasurementSettings(),
//     setMeasurementSettings({ calculations?, includeInTotals? }),
//     getCalculations(), addCalculation(calcId), addAllCalculations(),
//     removeCalculation(calcId), getMaterialLines(),
//     addMaterialLine({ calcId, materialId?, catalogId?, name, mode, params,
//       unit, unitPrice?, currency? }),
//     updateMaterialLine(id, { name?, mode?, params?, unit?, unitPrice?,
//       currency?, materialId?, catalogId? }), removeMaterialLine(id) }
//
// Realized calculations: the editor owns the measurement's `calculations`
// list ([{ id, calcId }], unique calcId) and whether it is included in totals
// (includeInTotals). addCalculation / addAllCalculations only accept ids that
// are available in the current drawing; removeCalculation also drops the
// material lines of that calculation. Every mutation mirrors the fresh
// measurement into the state cache and persists through the same save queue
// as drawing commits (no debounce for explicit additions/removals).
//
// Material lines (canvas/editor_materials.js): each line belongs to a realized
// calculation and stores its own snapshot (name, mode, params, unit,
// unitPrice, currency, materialId/catalogId). Every drawing commit, undo/redo
// or setDrawing recalculates the lines against the new geometry (preserving
// snapshots) before mirroring/saving. The global "Materiales de Exactus"
// catalog is never modified from the editor.

import { el } from '../core/dom.js';
import { cloneJson, createEmptyDrawing, withMeasurement } from '../core/model.js';
import { newId } from '../core/ids.js';
import {
  CALCULATION_IDS,
  isCalculationAvailable,
  normalizeCalculations,
} from '../calc/calculations.js';
import { findProject, subscribe, upsertProject } from '../core/state.js';
import { saveProject } from '../storage/storage.js';
import { promptDialog, confirmDialog } from '../ui/dialogs.js';
import { openElementEditDialog } from '../ui/element_edit_dialog.js';
import { createEditorContextBar } from '../ui/editor_context.js';
import { createInkControls, createStampControls } from '../ui/annotation_bar.js';
import { isModalOpen } from '../ui/modal.js';
import { createToolPanel } from '../ui/tool_panel.js';
import { createViewport } from './viewport.js';
import { createEditorViewBar, defaultGridStepFor, gridStepOptions } from './editor_viewbar.js';
import { createRenderer, getDrawingBounds, hasDrawingContent } from './render.js';
import { createToolController } from './tool_controller.js';
import { draftMeasures, selectionMeasures } from './element_measures.js';
import { createHistory } from './history.js';
import { createEditorMaterials } from './editor_materials.js';
import { createEditorDeletions } from './editor_deletions.js';
import { elementKindLabel, getTool } from './tools.js';

// Leaves room for the floating contextual bar at the top-left of the stage
// when framing the drawing.
const FIT_PADDING_PX = 64;
const SAVE_DEBOUNCE_MS = 400;
const NOTICE_HIDE_MS = 3200;
const DRAWING_KEYS = ['rooms', 'walls', 'openings', 'dimensions', 'shapes'];

function cloneDrawing(source) {
  const base = createEmptyDrawing();
  if (!source || typeof source !== 'object') return base;
  for (const key of DRAWING_KEYS) {
    if (Array.isArray(source[key])) base[key] = cloneJson(source[key]);
  }
  return base;
}

function isEditableTarget(target) {
  if (!target || typeof target !== 'object' || !target.tagName) return false;
  const tag = String(target.tagName).toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable === true;
}

export function createCanvasEditor({ project, measurement }) {
  const projectId = project.id;
  const measurementId = measurement.id;
  const unitSystem = project.unitSystem;
  const stepOptions = gridStepOptions(unitSystem);
  const initialStep = defaultGridStepFor(stepOptions);

  let drawing = cloneDrawing(measurement.drawing);
  const history = createHistory({ initial: drawing });
  // Realized calculations live on the measurement: [{ id, calcId }] (unique
  // calcId). The Cálculos tab edits them through the add/remove API.
  let calculations = measurement.mode === 'measured' ? normalizeCalculations(measurement.calculations) : [];
  // Whether this measurement adds to the project totals (edited in Costos).
  let includeInTotals = measurement.includeInTotals === true;
  // Material lines: snapshots belonging to realized calculations, kept
  // coherent with the drawing; edited by the Cálculos tab.
  const materials = createEditorMaterials({
    getDrawing: () => drawing,
    getCalcIds: () => new Set(calculations.map((item) => item.calcId)),
  });
  materials.load(measurement);
  // Realized calculation ids to prune inside the next drawing commit (set
  // only while a guarded element deletion runs; see handleLocalCommit).
  let pendingCalcPrune = null;
  let panMode = false;
  let renderer = null;
  let controller = null;
  let contextBar = null;
  let panel = null;
  let initialViewApplied = false;
  let stateUnsub = null;
  let mounted = false;
  let destroyed = false;

  // Autosave bookkeeping: every local commit bumps revision, mirrors into the
  // state cache immediately and persists after SAVE_DEBOUNCE_MS via storage.js.
  let revision = 0;
  let savedRevision = 0;
  let inflight = null;
  let saveTimer = 0;
  let noticeTimer = 0;

  // --- Tool palette, canvas and view toolbar ------------------------------------

  const toolPanel = createToolPanel({
    onSelect: (toolId) => setActiveTool(toolId),
  });

  const noticeNode = el('div', {
    class: 'canvas-notice',
    role: 'status',
    'aria-live': 'polite',
    hidden: true,
  });
  const canvas = el('canvas', {
    class: 'canvas-surface',
    'aria-label': `Lienzo del plano: ${measurement.title || 'medición'}`,
  }, 'Este navegador no admite el lienzo de dibujo.');

  const viewport = createViewport({
    element: canvas,
    canStartPan: () => panMode,
    onChange: () => {
      if (renderer) renderer.invalidate();
    },
  });
  viewport.setGridStep(initialStep);
  const viewBar = createEditorViewBar({
    viewport,
    unitSystem,
    stepOptions,
    initialStep,
    onPan: () => setActiveTool('pan'),
    onUndo: () => { performUndo(); },
    onRedo: () => { performRedo(); },
    onFit: () => fitOrReset(),
  });

  function applyInitialView() {
    if (destroyed) return;
    initialViewApplied = true;
    const bounds = getDrawingBounds(drawing);
    if (bounds) viewport.fitToContent(bounds, FIT_PADDING_PX);
    else viewport.resetView();
  }

  renderer = createRenderer({
    canvas,
    viewport,
    drawing,
    unitSystem,
    onResize: ({ width, height }) => {
      // While the calculations screen is shown this editor stays alive but
      // detached from the document: the canvas reports a 1x1 size and must
      // not move the viewport. The real size is applied again on return.
      if (!canvas.isConnected) return;
      viewport.setSize(width, height);
      if (!initialViewApplied && width > 1 && height > 1) applyInitialView();
    },
  });

  // --- Persistence ----------------------------------------------------------------

  function buildUpdatedMeasurement(freshProject) {
    const fresh = freshProject && Array.isArray(freshProject.measurements)
      ? freshProject.measurements.find((item) => item.id === measurementId)
      : null;
    if (!fresh) return null;
    const lines = materials.getLines();
    return {
      ...cloneJson(fresh),
      drawing: cloneDrawing(drawing),
      hasDrawing: hasDrawingContent(drawing),
      calculations: cloneJson(calculations),
      includeInTotals,
      materialLines: lines,
      updatedAt: new Date().toISOString(),
    };
  }

  function getMeasurementSettings() {
    return {
      calculations: cloneJson(calculations),
      includeInTotals,
    };
  }

  function sameCalculations(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  // Updates the realized calculations and/or includeInTotals, mirrors the
  // change into the state cache immediately and persists it (with the latest
  // drawing) through the autosave queue. Removing a calculation also drops
  // the material lines that belong to it. Returns a promise with the settings.
  function setMeasurementSettings(patch = {}) {
    if (destroyed) return Promise.resolve(null);
    let changed = false;
    if (patch && typeof patch.includeInTotals === 'boolean'
      && patch.includeInTotals !== includeInTotals) {
      includeInTotals = patch.includeInTotals;
      changed = true;
    }
    if (patch && patch.calculations !== undefined) {
      const next = normalizeCalculations(patch.calculations);
      if (!sameCalculations(next, calculations)) {
        materials.retain(new Set(next.map((item) => item.calcId)));
        calculations = next;
        changed = true;
      }
    }
    if (!changed) return Promise.resolve(getMeasurementSettings());
    revision += 1;
    syncStateCache();
    updatePanel();
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = 0;
    }
    return enqueueSave().then(() => getMeasurementSettings());
  }

  // Keeps the in-memory project cache in step with the working drawing so
  // navigating away right after drawing never shows stale data.
  function syncStateCache() {
    const freshProject = findProject(projectId);
    if (!freshProject) return;
    const updated = buildUpdatedMeasurement(freshProject);
    if (!updated) return;
    const nextProject = withMeasurement(freshProject, updated);
    nextProject.updatedAt = updated.updatedAt;
    upsertProject(nextProject);
  }

  async function doSave() {
    const targetRevision = revision;
    const freshProject = findProject(projectId);
    if (!freshProject) return;
    const updated = buildUpdatedMeasurement(freshProject);
    if (!updated) return;
    try {
      const savedProject = await saveProject(withMeasurement(freshProject, updated));
      if (targetRevision > savedRevision) savedRevision = targetRevision;
      // Only replace the cache if no newer local edit happened during the save.
      if (revision === targetRevision) upsertProject(savedProject);
    } catch (err) {
      console.error('[editor] No se pudo guardar el dibujo', err);
    }
  }

  function enqueueSave() {
    const previous = inflight || Promise.resolve();
    const task = previous.then(doSave, doSave).catch((err) => {
      console.error('[editor] Error al guardar el dibujo', err);
    });
    inflight = task;
    task.then(() => {
      if (inflight === task) inflight = null;
    });
    return task;
  }

  function scheduleSave() {
    if (destroyed) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = 0;
      enqueueSave();
    }, SAVE_DEBOUNCE_MS);
  }

  // Persists any pending drawing change now; safe to await before actions.
  // A valid value typed in a focused inspector field is committed first.
  function flush() {
    if (!destroyed && panel && typeof panel.flushPending === 'function') panel.flushPending();
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = 0;
    }
    if (revision === savedRevision) return inflight || Promise.resolve();
    return enqueueSave();
  }

  // --- Realized calculations and material lines ------------------------------------

  // Runs one explicit model mutation (calculation or material line), mirrors
  // it into the state cache and persists immediately through the editor save
  // queue (no debounce) so the change is saved right after the user confirms it.
  function runMeasurementChange(action) {
    if (destroyed) return null;
    const result = action();
    if (result === null || result === false || result === undefined) return result === undefined ? null : result;
    revision += 1;
    syncStateCache();
    updatePanel();
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = 0;
    }
    enqueueSave();
    return result;
  }

  function getCalculations() {
    return cloneJson(calculations);
  }

  // Adds one available calculation to the measurement (returns the new entry
  // { id, calcId } or null when unknown, already present or unavailable).
  function addCalculation(calcId) {
    return runMeasurementChange(() => {
      if (typeof calcId !== 'string' || !CALCULATION_IDS.includes(calcId)) return null;
      if (calculations.some((item) => item.calcId === calcId)) return null;
      if (!isCalculationAvailable(calcId, drawing)) return null;
      const entry = { id: newId('calc'), calcId };
      calculations = [...calculations, entry];
      return cloneJson(entry);
    });
  }

  // Adds every available calculation that is not realized yet. Returns the
  // list of new entries (or null when nothing was added).
  function addAllCalculations() {
    return runMeasurementChange(() => {
      const existing = new Set(calculations.map((item) => item.calcId));
      const next = calculations.slice();
      const added = [];
      for (const calcId of CALCULATION_IDS) {
        if (existing.has(calcId)) continue;
        if (!isCalculationAvailable(calcId, drawing)) continue;
        const entry = { id: newId('calc'), calcId };
        next.push(entry);
        added.push(entry);
      }
      if (!added.length) return null;
      calculations = next;
      return cloneJson(added);
    });
  }

  // Removes a realized calculation and its material lines. Returns
  // { calcId, removedLines } or null when the calculation was not realized.
  function removeCalculation(calcId) {
    return runMeasurementChange(() => {
      if (!calculations.some((item) => item.calcId === calcId)) return null;
      const removedLines = materials.removeByCalc(calcId);
      calculations = calculations.filter((item) => item.calcId !== calcId);
      return { calcId, removedLines };
    });
  }

  function addMaterialLine(input) {
    return runMeasurementChange(() => materials.add(input || {}));
  }

  function updateMaterialLine(id, patch) {
    return runMeasurementChange(() => materials.update(id, patch || {}));
  }

  function removeMaterialLine(id) {
    return runMeasurementChange(() => materials.remove(id));
  }

  function handleLocalCommit() {
    if (destroyed) return;
    hideNotice();
    // A guarded deletion may remove realized calculations that the drawing
    // change just left without data: prune them (and their material lines)
    // before recording/mirroring/saving so everything lands in this same
    // commit. Undo restores the drawing only; these calculations stay removed.
    if (pendingCalcPrune && pendingCalcPrune.size) {
      const dropIds = pendingCalcPrune;
      calculations = calculations.filter((item) => !dropIds.has(item.calcId));
      materials.retain(new Set(calculations.map((item) => item.calcId)));
    }
    history.record(drawing);
    materials.recalculate();
    revision += 1;
    syncStateCache();
    if (renderer) renderer.setDrawing(drawing);
    scheduleSave();
    updateHistoryButtons();
    updatePanel();
  }

  function handleLifecycleSave() {
    if (revision !== savedRevision) flush();
  }

  function handleVisibilityChange() {
    if (document.visibilityState === 'hidden' && revision !== savedRevision) flush();
  }

  // --- Undo / redo ----------------------------------------------------------------

  function updateHistoryButtons() {
    viewBar.setHistoryState(history.canUndo(), history.canRedo());
  }

  function stepHistory(direction) {
    if (destroyed || !controller || !renderer) return false;
    if (direction === 'undo' ? !history.canUndo() : !history.canRedo()) return false;
    controller.prepareHistoryStep();
    const next = direction === 'undo' ? history.undo() : history.redo();
    if (!next) {
      updateHistoryButtons();
      return false;
    }
    hideNotice();
    drawing = next;
    materials.recalculate();
    renderer.setDrawing(drawing);
    controller.syncAfterDrawingChange();
    revision += 1;
    syncStateCache();
    scheduleSave();
    updateHistoryButtons();
    updatePanel();
    return true;
  }

  function performUndo() {
    return stepHistory('undo');
  }

  function performRedo() {
    return stepHistory('redo');
  }

  // --- Transient notice (subtle tool feedback over the stage) -----------------------

  function hideNotice() {
    if (noticeTimer) {
      clearTimeout(noticeTimer);
      noticeTimer = 0;
    }
    noticeNode.hidden = true;
    noticeNode.textContent = '';
  }

  function showNotice(message, tone = 'warn') {
    if (destroyed || typeof message !== 'string' || !message.trim()) return;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeNode.textContent = message.trim();
    noticeNode.dataset.tone = tone || 'warn';
    noticeNode.hidden = false;
    noticeTimer = setTimeout(() => {
      noticeTimer = 0;
      noticeNode.hidden = true;
      noticeNode.textContent = '';
    }, NOTICE_HIDE_MS);
  }

  // --- Inspector bridge and panel -----------------------------------------------------

  function updatePanel() {
    if (destroyed || !panel || typeof panel.update !== 'function') return;
    panel.update();
  }

  function attachPanel(nextPanel) {
    panel = nextPanel && typeof nextPanel.update === 'function' ? nextPanel : null;
    updateHistoryButtons();
    updatePanel();
  }

  function renameSelection(name) {
    if (destroyed || !controller) return { ok: false, message: 'El elemento ya no está disponible.' };
    const value = typeof name === 'string' ? name.trim() : '';
    if (!value) return { ok: false, message: 'Escribe un nombre para el elemento.' };
    if (!controller.getSelection()) return { ok: false, message: 'Selecciona un elemento para renombrarlo.' };
    if (!controller.renameSelected(value)) return { ok: false, message: 'El elemento ya no está disponible.' };
    return { ok: true };
  }

  function editSelectionField(field, value) {
    if (destroyed || !controller) return { ok: false, message: 'El elemento ya no está disponible.' };
    const result = controller.editSelected(field, value);
    if (!result || !result.ok) {
      const message = result && result.message ? result.message : 'No se pudo aplicar el cambio.';
      showNotice(message, 'warn');
      return { ok: false, message };
    }
    return { ok: true };
  }

  // Applies several field edits and/or a new name to the selected element as
  // one undoable commit (centered edit dialog). Returns { ok, field?, message? }.
  function applySelectionEdit(changes) {
    if (destroyed || !controller) return { ok: false, message: 'El elemento ya no está disponible.' };
    const result = controller.editSelectedMany(changes || {});
    if (!result || !result.ok) {
      return result && typeof result === 'object'
        ? result
        : { ok: false, message: 'No se pudo aplicar el cambio.' };
    }
    return result;
  }

  // Opens the centered element edit dialog for the current selection.
  function handleEditSelection() {
    if (destroyed || !controller) return null;
    if (!controller.getSelection()) return null;
    return openElementEditDialog({
      unitSystem,
      getSelectionInfo: () => controller.getSelectionInfo(),
      getSelectedElement: () => controller.getSelectedElement(),
      getDrawing: () => drawing,
      applySelectionEdit,
      flush,
    });
  }

  // --- Contextual bar ---------------------------------------------------------------

  async function handleRenameSelection() {
    const info = controller.getSelectionInfo();
    if (!info) return;
    const kindLabel = elementKindLabel(info.kind, info.type);
    let renamed = false;
    await promptDialog({
      title: `Renombrar ${kindLabel.toLowerCase()}`,
      label: 'Nombre del elemento',
      initialValue: info.name || '',
      placeholder: kindLabel,
      confirmLabel: 'Guardar nombre',
      requiredMessage: 'Escribe un nombre para el elemento.',
      onSubmit: (value) => {
        if (!controller.renameSelected(value)) throw new Error('El elemento ya no está disponible.');
        renamed = true;
      },
    });
    if (renamed) await flush();
  }

  // Runs a controller deletion with pendingCalcPrune armed so the single
  // commit it triggers also drops the affected calculations and their lines
  // (guarded deletions live in canvas/editor_deletions.js). Pending prune ids
  // are cleared even when the deletion reports no change.
  function runPrunedDelete(dropIds, action) {
    pendingCalcPrune = dropIds && dropIds.size ? dropIds : null;
    try {
      return action();
    } finally {
      pendingCalcPrune = null;
    }
  }

  function updateContextBar() {
    if (!controller || !contextBar) return;
    contextBar.update(elementKindLabel, panMode);
  }

  // Live measurement providers for the contextual bar (read-only). The
  // selected element is read from the drawing on every call so dragging a
  // handle or a vertex updates the numbers; the draft provider mirrors the
  // canvas preview's snap/ortho resolution through the viewport.
  function selectionMeasuresFor(info) {
    if (!controller || !info) return [];
    return selectionMeasures(info, controller.getSelectedElement(), unitSystem);
  }

  function draftMeasuresNow() {
    if (!controller) return [];
    return draftMeasures({ ...controller.getMeasureState(), viewport, drawing, unitSystem });
  }

  // Lightweight refresh on pointermove while drawing (onOverlay) and on
  // selection drags (onLiveChange): only mounted chip texts are rewritten.
  function refreshContextMeasures() {
    if (destroyed || !contextBar) return;
    contextBar.refreshMeasures();
  }

  function updateToolButtons() {
    if (!controller) return;
    toolPanel.setActive(panMode ? null : controller.getActiveTool());
    viewBar.setPanPressed(panMode);
  }

  function syncToolUi() {
    updateContextBar();
    updateToolButtons();
    updateHistoryButtons();
    updatePanel();
  }

  function handleControllerState() {
    if (destroyed) return;
    updateContextBar();
    updateToolButtons();
    updateHistoryButtons();
    updatePanel();
  }

  // --- Controller wiring --------------------------------------------------------------

  controller = createToolController({
    canvas,
    viewport,
    getDrawing: () => drawing,
    onOverlay: (overlay) => {
      if (destroyed) return;
      if (renderer) renderer.setOverlay(overlay);
      refreshContextMeasures();
    },
    onStateChange: handleControllerState,
    onLiveChange: () => {
      if (destroyed) return;
      if (renderer) renderer.invalidate();
      refreshContextMeasures();
    },
    onCommit: handleLocalCommit,
    onNotice: (message, tone) => {
      if (typeof message === 'string' && message.trim()) showNotice(message, tone);
      else hideNotice();
    },
  });

  // Guarded deletions ("Eliminar" and "Quitar vértice"): evaluate the
  // resulting drawing on a copy, list the realized calculations that would
  // become unavailable with their material lines and, on confirm, delete and
  // prune them in the same history commit before persisting.
  const deletions = createEditorDeletions({
    getDrawing: () => drawing,
    getController: () => controller,
    getCalculations: () => calculations,
    countLines: (calcId) => materials.countByCalc(calcId),
    cloneDrawing,
    deleteWithPrune: runPrunedDelete,
    flush: () => flush(),
    elementKindLabel,
    confirmFn: confirmDialog,
  });

  // Contextual annotation options (cached nodes synced while their tool is
  // active): Pluma variants/thickness/ink palette and the stamp selector.
  const inkControls = createInkControls({
    getState: () => controller.getInkState(),
    onVariant: (variant) => { controller.setInkVariant(variant); },
    onWidth: (width) => { controller.setInkWidth(width); },
    onColor: (color) => { controller.setInkColor(color); },
  });
  const stampControls = createStampControls({
    getState: () => controller.getStampState(),
    onSymbol: (symbolId) => { controller.setStampSymbol(symbolId); },
    onSize: (size) => { controller.setStampSize(size); },
  });

  contextBar = createEditorContextBar({
    controller,
    onRename: () => { handleRenameSelection(); },
    onDelete: () => { deletions.handleDeleteSelection(); },
    onEdit: () => { handleEditSelection(); },
    onRemoveVertex: () => { deletions.handleRemoveVertex(); },
    canRemoveVertex: () => controller.canRemoveVertex(),
    inkControls,
    stampControls,
    getSelectionMeasures: selectionMeasuresFor,
    getDraftMeasures: draftMeasuresNow,
  });
  const stage = el('div', { class: 'canvas-stage' }, canvas, contextBar.element, noticeNode);
  // View/history toolbar on top; below it the vertical tool rail (left) and
  // the canvas stage, which takes all the remaining space.
  const body = el('div', { class: 'editor-body' }, toolPanel.element, stage);
  const root = el('div', { class: 'editor-main' }, viewBar.element, body);
  renderer.setOverlay(controller.getOverlay());
  syncToolUi();

  function setActiveTool(nextId) {
    if (destroyed || !controller) return;
    hideNotice();
    if (nextId === 'pan') {
      panMode = !panMode;
      controller.setSuspended(panMode);
      syncToolUi();
      return;
    }
    const id = getTool(nextId) ? nextId : 'select';
    if (panMode) {
      panMode = false;
      controller.setSuspended(false);
    }
    if (id !== controller.getActiveTool()) controller.setActiveTool(id);
    syncToolUi();
  }

  // --- View helpers ----------------------------------------------------------------

  function syncToggles() {
    viewBar.syncToggles();
  }

  function fitOrReset() {
    const bounds = getDrawingBounds(drawing);
    if (bounds) viewport.fitToContent(bounds, FIT_PADDING_PX);
    else viewport.resetView();
  }

  // --- Keyboard ------------------------------------------------------------------------

  function handleKeyDown(event) {
    if (destroyed) return;
    // The editor stays alive but detached while the calculations screen is
    // shown: its shortcuts only belong to the drawing screen.
    if (!canvas.isConnected) return;
    if (event.defaultPrevented || isModalOpen()) return;

    const key = typeof event.key === 'string' ? event.key.toLowerCase() : '';
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      // Leave native undo/redo alone while typing in inspector or dialog fields.
      if (isEditableTarget(event.target)) return;
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        performUndo();
        return;
      }
      if (key === 'y' || (key === 'z' && event.shiftKey)) {
        event.preventDefault();
        performRedo();
        return;
      }
      return;
    }

    if (event.key !== 'Escape') return;
    if (panMode) {
      setActiveTool('pan');
      event.preventDefault();
      return;
    }
    if (controller.hasDraftOrPointer()) {
      controller.cancelDraft();
      event.preventDefault();
      return;
    }
    if (controller.getSelection()) {
      controller.clearSelection();
      event.preventDefault();
    }
  }

  // --- Lifecycle ------------------------------------------------------------------------

  function mount() {
    if (mounted || destroyed) return;
    mounted = true;
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('pagehide', handleLifecycleSave);
    window.addEventListener('beforeunload', handleLifecycleSave);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    syncToolUi();
    syncToggles();
    stateUnsub = subscribe('state:change', ({ changed } = {}) => {
      if (!Array.isArray(changed)) return;
      if (changed.includes('snapGrid') || changed.includes('orthoLock')) syncToggles();
    });
    renderer.resize();
    const size = renderer.getSize();
    if (!initialViewApplied && size.width > 1 && size.height > 1) applyInitialView();
    renderer.setOverlay(controller.getOverlay());
    renderer.invalidate();
  }

  // Shows the editor again after the full-screen calculations screen: mounts
  // it the first time, or refreshes layout, tool UI and paint without touching
  // the view, selection, draft or undo history.
  function activate() {
    if (destroyed) return;
    if (!mounted) {
      mount();
      return;
    }
    if (!canvas.isConnected) return;
    syncToolUi();
    renderer.setOverlay(controller ? controller.getOverlay() : null);
    renderer.resize();
    renderer.invalidate();
  }

  function setDrawing(nextDrawing) {
    if (destroyed || !controller) return;
    controller.cancelDraft();
    controller.clearSelection();
    drawing = cloneDrawing(nextDrawing);
    history.reset(drawing);
    materials.recalculate();
    if (renderer) {
      renderer.setDrawing(drawing);
      renderer.setOverlay(controller.getOverlay());
    }
    updateHistoryButtons();
    updatePanel();
  }

  function refresh(nextMeasurement) {
    if (nextMeasurement && 'drawing' in nextMeasurement) setDrawing(nextMeasurement.drawing);
  }

  function destroy() {
    if (destroyed) return null;
    destroyed = true;
    panel = null;
    hideNotice();
    window.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('pagehide', handleLifecycleSave);
    window.removeEventListener('beforeunload', handleLifecycleSave);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    if (stateUnsub) {
      stateUnsub();
      stateUnsub = null;
    }
    if (controller) controller.destroy();
    const pending = flush();
    viewport.destroy();
    renderer.destroy();
    return pending;
  }

  return {
    element: root,
    viewport,
    renderer,
    canvas,
    controller,
    mount,
    activate,
    destroy,
    refresh,
    setDrawing,
    setActiveTool,
    getActiveTool: () => (panMode ? 'pan' : (controller ? controller.getActiveTool() : 'select')),
    getSelection: () => (controller ? controller.getSelection() : null),
    getDrawing: () => drawing,
    flush,
    attachPanel,
    // Mounts screen-level icons (Volver, Calculadora, Acciones ≡) as the
    // leading group of the single top toolbar; pass [] to remove them.
    setLeadingControls: (nodes) => viewBar.setLeading(nodes),
    undo: performUndo,
    redo: performRedo,
    canUndo: () => history.canUndo(),
    canRedo: () => history.canRedo(),
    getUnitSystem: () => unitSystem,
    getSelectionInfo: () => (controller ? controller.getSelectionInfo() : null),
    getSelectedElement: () => (controller ? controller.getSelectedElement() : null),
    renameSelection,
    editSelectionField,
    applySelectionEdit,
    editSelection: handleEditSelection,
    deleteSelection: () => deletions.handleDeleteSelection(),
    notify: (message) => showNotice(message, 'warn'),
    getMeasurementSettings,
    setMeasurementSettings,
    getCalculations,
    addCalculation,
    addAllCalculations,
    removeCalculation,
    getMaterialLines: () => materials.getLines(),
    addMaterialLine,
    updateMaterialLine,
    removeMaterialLine,
  };
}
