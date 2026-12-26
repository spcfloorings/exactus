// Guarded deletions of the 2D editor: the contextual "Eliminar" (including a
// wall that drags its openings) and "Quitar vértice" of a closed space.
//
// Before mutating anything, the resulting drawing is evaluated on a detached
// copy and the realized calculations that would become unavailable are
// detected with the calculation engine's availability rules
// (isCalculationAvailable). Calculations that remain available are only
// recalculated by the normal commit and never produce a warning; already
// unavailable ones are kept as before.
//
// When there are affected calculations the user gets ONE own confirmation
// dialog (ui/dialogs.js pattern): it lists them (with their material line
// count) and warns that the element and those calculations with their
// materials will be removed together. Cancelar (initial focus) changes
// nothing. Confirming removes the element and prunes the affected
// calculations and their material lines inside the SAME history commit
// (the editor arms pendingCalcPrune for that single commit) and persists
// immediately. Without affected calculations the flows behave exactly as
// before (normal generic confirmation for "Eliminar"; no extra dialog for
// "Quitar vértice").
//
// Undo/redo only snapshots the drawing: undoing such a deletion restores the
// drawing, but the removed calculations and their material lines are NOT
// restored automatically (they can be added again from "Cálculos
// disponibles").
//
// This module only reads state through the host callbacks; the editor owns
// the drawing, controller, calculations, materials, history and persistence.

import { confirmDialog } from '../ui/dialogs.js';
import { getCalculation, isCalculationAvailable } from '../calc/calculations.js';
import { deleteElementFromDrawing } from './element_ops.js';
import { removeRoomVertex } from './handles.js';

function describeAffectedCalculations(affected) {
  return affected.map((item) => (item.lineCount > 0
    ? `${item.label} (${item.lineCount} ${item.lineCount === 1 ? 'línea de material' : 'líneas de material'})`
    : item.label));
}

export function createEditorDeletions({
  getDrawing,
  getController,
  getCalculations,
  countLines,
  cloneDrawing,
  deleteWithPrune,
  flush,
  elementKindLabel,
  confirmFn = confirmDialog,
} = {}) {
  // Realized calculations that are available on the current drawing but would
  // become unavailable if the drawing changed to `candidate` (a detached copy).
  function affectedCalculationsFor(candidate) {
    const drawing = getDrawing();
    const calculations = getCalculations() || [];
    const affected = [];
    if (!candidate) return affected;
    for (const entry of calculations) {
      if (!isCalculationAvailable(entry.calcId, drawing)) continue;
      if (isCalculationAvailable(entry.calcId, candidate)) continue;
      const def = getCalculation(entry.calcId);
      affected.push({
        calcId: entry.calcId,
        label: def ? def.label : entry.calcId,
        lineCount: typeof countLines === 'function' ? countLines(entry.calcId) : 0,
      });
    }
    return affected;
  }

  function candidateAfterDeletingSelection(controller, selection) {
    const candidate = cloneDrawing(getDrawing());
    return deleteElementFromDrawing(candidate, selection.kind, selection.id).removed ? candidate : null;
  }

  function candidateAfterRemovingVertex(controller, selection) {
    const drawing = getDrawing();
    const vertexIndex = controller.getActiveVertexIndex();
    if (selection.kind !== 'room' || vertexIndex === null) return null;
    const rooms = Array.isArray(drawing.rooms) ? drawing.rooms : [];
    const room = rooms.find((item) => item && item.id === selection.id);
    if (!room) return null;
    const nextRoom = removeRoomVertex(room, vertexIndex);
    if (!nextRoom) return null;
    const candidate = cloneDrawing(drawing);
    candidate.rooms = candidate.rooms.map((item) => (item && item.id === room.id ? nextRoom : item));
    return candidate;
  }

  async function handleDeleteSelection() {
    const controller = getController();
    const info = controller ? controller.getSelectionInfo() : null;
    if (!info) return;
    const kindLabel = elementKindLabel(info.kind, info.type);
    const displayName = info.name && info.name.trim() ? info.name.trim() : kindLabel;
    const attached = info.kind === 'wall' ? controller.countOpeningsForWall(info.id) : 0;
    const extra = attached > 0
      ? (attached === 1
        ? ' También se eliminará 1 vano apoyado en ella.'
        : ` También se eliminarán ${attached} vanos apoyados en ella.`)
      : '';
    const selection = controller.getSelection();
    if (!selection || selection.kind !== info.kind || selection.id !== info.id) return;
    const candidate = candidateAfterDeletingSelection(controller, selection);
    const affected = affectedCalculationsFor(candidate);
    const dropIds = new Set(affected.map((item) => item.calcId));
    let removed = false;

    if (affected.length) {
      await confirmFn({
        title: `Eliminar ${kindLabel.toLowerCase()}`,
        message: `Se eliminará «${displayName}» del dibujo.${extra} Al eliminar este elemento se eliminarán también los cálculos agregados que dependen de él y sus materiales:`,
        items: describeAffectedCalculations(affected),
        note: '¿Eliminar de todas formas? Podrás deshacer el borrado del elemento en el dibujo; los cálculos eliminados y sus materiales no se restauran automáticamente.',
        confirmLabel: 'Eliminar',
        cancelLabel: 'Cancelar',
        onConfirm: () => {
          removed = deleteWithPrune(dropIds, () => controller.deleteSelected());
          if (!removed) throw new Error('El elemento ya no está disponible.');
        },
      });
    } else {
      await confirmFn({
        title: `Eliminar ${kindLabel.toLowerCase()}`,
        message: `Se eliminará «${displayName}» del dibujo.${extra} Podrás deshacer esta acción.`,
        confirmLabel: 'Eliminar',
        onConfirm: () => {
          removed = controller.deleteSelected();
          if (!removed) throw new Error('El elemento ya no está disponible.');
        },
      });
    }
    if (removed && typeof flush === 'function') await flush();
  }

  async function handleRemoveVertex() {
    const controller = getController();
    if (!controller || !controller.canRemoveVertex()) return;
    const info = controller.getSelectionInfo();
    const kindLabel = elementKindLabel('room', info ? info.type : null);
    const displayName = info && info.name && info.name.trim() ? info.name.trim() : kindLabel;
    const selection = controller.getSelection();
    if (!selection || selection.kind !== 'room') return;
    const candidate = candidateAfterRemovingVertex(controller, selection);
    const affected = affectedCalculationsFor(candidate);
    if (!affected.length) {
      controller.removeActiveVertex();
      return;
    }
    const dropIds = new Set(affected.map((item) => item.calcId));
    let removed = false;
    await confirmFn({
      title: 'Quitar vértice',
      message: `Se quitará un vértice de «${displayName}». Al quitar este vértice se eliminarán también los cálculos agregados que dependen de él y sus materiales:`,
      items: describeAffectedCalculations(affected),
      note: '¿Eliminar de todas formas? Podrás deshacer el borrado en el dibujo; los cálculos eliminados y sus materiales no se restauran automáticamente.',
      confirmLabel: 'Eliminar',
      cancelLabel: 'Cancelar',
      onConfirm: () => {
        removed = deleteWithPrune(dropIds, () => controller.removeActiveVertex());
        if (!removed) throw new Error('El vértice ya no está disponible.');
      },
    });
    if (removed && typeof flush === 'function') await flush();
  }

  return { handleDeleteSelection, handleRemoveVertex };
}
