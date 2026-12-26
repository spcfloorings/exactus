// "Cálculos" tab of the "Notas y Cálculo" screen: center panel alternates
// between the "Cálculos manuales" blocks and the full-center detail view of
// one manual calculation; the right panel is contextual (information in the
// list, empty state or the selected material line configuration with the
// read-only "Detalle de compra" + manual recipe form). Owns selection,
// announcements and the edit / duplicate / delete / material flows, persisting
// through the note store (ui/note_store.js) so every figure is recalculated
// and saved. Mirrors ui/calcs_tab.js for drawing calculations without
// touching the drawing flows.

import { el, replaceContent } from '../core/dom.js';
import { DEFAULT_UNIT_SYSTEM } from '../core/units.js';
import { copyName } from '../core/model.js';
import { roleLabel } from '../core/roles.js';
import {
  createManualCalc,
  evaluateManualCalc,
  findManualCalc,
  manualCalcMagnitude,
  nextManualCalcIndex,
  normalizeManualCalcs,
} from '../calc/manual_calcs.js';
import {
  buildMaterialLineForManualCalc,
  isLineCompatibleWithMagnitude,
  isLineCompatibleWithRole,
  normalizeMaterialLines,
} from '../calc/materials.js';
import { calculationKindLabel } from '../calc/calculations.js';
import { button, flash } from './components.js';
import { confirmDialog } from './dialogs.js';
import { describeLineParamsText } from './material_form.js';
import { openMaterialSelectorDialog } from './material_selector_dialog.js';
import { createSideConfigPanel, createSideEmptyState } from './calc_line_config.js';
import { openManualCalcDialog } from './manual_calc_dialogs.js';
import {
  buildManualCalcsSection,
  buildManualCalcDetailView,
} from './manual_calc_views.js';

function selectorEscape(value) {
  try {
    return CSS.escape(String(value));
  } catch (err) {
    return String(value).replace(/"/g, '\\"');
  }
}

function focusNode(node) {
  if (!node || !node.isConnected || typeof node.focus !== 'function') return;
  try {
    node.focus({ preventScroll: true });
  } catch (err) {
    node.focus();
  }
}

function linesOf(measurement, manualCalcs) {
  if (!measurement) return [];
  return normalizeMaterialLines(
    measurement.materialLines,
    measurement.drawing || null,
    null,
    manualCalcs,
  );
}

export function createManualCalcsTab({
  store,
  projectId,
  measurementId,
  unitSystem = DEFAULT_UNIT_SYSTEM,
  onOpenMaterials = null,
  onSideContext = null,
  onRequestSideOpen = null,
  onMeasure = null,
} = {}) {
  let announcement = null;
  let openCalcId = null;
  let selectedLineId = null;
  let pendingFocus = null;

  const root = el('div', { class: 'calc-panel manual-calcs-panel', 'data-manual-panel': '' });
  const sideHost = el('div', { class: 'calc-side-host', 'data-calc-side-host': '' });

  function notifySide(calc = null) {
    if (typeof onSideContext !== 'function') return;
    onSideContext({
      view: openCalcId ? 'detail' : 'list',
      hasSelection: Boolean(openCalcId && selectedLineId),
      calcLabel: calc ? calc.name : null,
    });
  }

  // --- Actions --------------------------------------------------------------------

  async function handleEditCalc(calc) {
    const measurement = store.getMeasurement();
    if (!measurement) return;
    const currentCalc = findManualCalc(measurement.manualCalcs, calc.id);
    if (!currentCalc) return;
    const existingNames = normalizeManualCalcs(measurement.manualCalcs).map((item) => item.name);
    const payload = await openManualCalcDialog({
      mode: 'edit',
      initial: currentCalc,
      defaultIndex: nextManualCalcIndex(measurement.manualCalcs),
      unitSystem,
      existingNames,
    });
    if (!payload) return;
    const updated = createManualCalc({ ...payload, id: currentCalc.id }, {
      index: nextManualCalcIndex(measurement.manualCalcs),
    });
    if (!updated) return;
    const oldMagnitude = manualCalcMagnitude(currentCalc);
    const newMagnitude = manualCalcMagnitude(updated);
    const oldRole = currentCalc.role || '';
    const newRole = updated.role || '';
    const currentLines = linesOf(measurement, normalizeManualCalcs(measurement.manualCalcs));
    const isIncompatible = (line) => {
      if (!line || line.calcId !== currentCalc.id) return false;
      if (oldMagnitude !== newMagnitude
        && !isLineCompatibleWithMagnitude(line, newMagnitude, oldMagnitude)) return true;
      if (oldRole !== newRole && !isLineCompatibleWithRole(line, newRole)) return true;
      return false;
    };
    const incompatibleCount = currentLines.filter(isIncompatible).length;
    if (oldMagnitude !== newMagnitude && incompatibleCount) {
      const ok = await confirmDialog({
        title: 'Cambiar magnitud del cálculo',
        message: `Al cambiar «${currentCalc.name}» a ${calculationKindLabel(newMagnitude)} se eliminarán ${incompatibleCount} ${incompatibleCount === 1 ? 'línea de material incompatible' : 'líneas de material incompatibles'} (su receta o rendimiento no corresponde a la nueva magnitud). Las líneas compatibles se conservarán y recalcularán.`,
        confirmLabel: 'Cambiar y eliminar líneas',
        cancelLabel: 'Cancelar',
        onConfirm: () => {},
      });
      if (!ok) return;
    } else if (oldMagnitude === newMagnitude && oldRole !== newRole && incompatibleCount) {
      const roleText = newRole ? `«${roleLabel(newRole) || newRole}»` : 'General';
      const ok = await confirmDialog({
        title: 'Cambiar rol del cálculo',
        message: `Al cambiar el rol de «${currentCalc.name}» a ${roleText} se eliminarán ${incompatibleCount} ${incompatibleCount === 1 ? 'línea de material incompatible' : 'líneas de material incompatibles'} (su material no se usa en ese rol). Las líneas compatibles se conservarán y recalcularán.`,
        confirmLabel: 'Cambiar y eliminar líneas',
        cancelLabel: 'Cancelar',
        onConfirm: () => {},
      });
      if (!ok) return;
    }
    announcement = { tone: 'ok', text: `Se guardó el cálculo manual «${updated.name}».` };
    try {
      await store.update((fresh) => {
        const list = normalizeManualCalcs(fresh.manualCalcs).map((item) => (
          item.id === updated.id ? updated : item
        ));
        const changed = oldMagnitude !== newMagnitude || oldRole !== newRole;
        const kept = changed
          ? fresh.materialLines.filter((line) => !isIncompatible(line))
          : fresh.materialLines;
        const nextLines = normalizeMaterialLines(kept, fresh.drawing, null, list);
        return { manualCalcs: list, materialLines: nextLines };
      });
    } catch (err) {
      console.error('[manual-calcs] No se pudo guardar el cálculo manual', err);
      announcement = { tone: 'error', text: 'No se pudo guardar el cálculo manual.' };
      refresh();
    }
  }

  async function handleDuplicateCalc(calc) {
    try {
      await store.update((fresh) => {
        const list = normalizeManualCalcs(fresh.manualCalcs);
        const source = list.find((item) => item.id === calc.id);
        if (!source) throw new Error('El cálculo manual ya no está disponible.');
        const copy = createManualCalc({
          name: copyName(source.name, list.map((item) => item.name)),
          kind: source.kind,
          total: source.total,
          role: source.role,
        }, { index: nextManualCalcIndex(list) });
        if (!copy) throw new Error('No se pudo duplicar el cálculo manual.');
        const copiedRaw = fresh.materialLines
          .filter((line) => line.calcId === source.id)
          .map((line) => {
            const { id, calcId, ...rest } = line;
            return { ...rest, calcId: copy.id };
          });
        const nextCalcs = [...list, copy];
        const nextLines = normalizeMaterialLines(
          [...fresh.materialLines, ...copiedRaw],
          fresh.drawing,
          null,
          nextCalcs,
        );
        announcement = {
          tone: 'ok',
          text: `Se duplicó el cálculo manual «${source.name}» como «${copy.name}».`,
        };
        return { manualCalcs: nextCalcs, materialLines: nextLines };
      });
    } catch (err) {
      console.error('[manual-calcs] No se pudo duplicar el cálculo manual', err);
      announcement = { tone: 'error', text: 'No se pudo duplicar el cálculo manual.' };
      refresh();
    }
  }

  async function handleDeleteCalc(calc, options = {}) {
    const measurement = store.getMeasurement();
    const lineCount = measurement
      ? measurement.materialLines.filter((line) => line.calcId === calc.id).length
      : 0;
    if (lineCount > 0) {
      const ok = await confirmDialog({
        title: options.title || 'Eliminar cálculo manual',
        message: `Se eliminará el cálculo manual «${calc.name}». También se eliminarán ${lineCount} ${lineCount === 1 ? 'línea de material asociada' : 'líneas de material asociadas'}. Esta acción no se puede deshacer.`,
        confirmLabel: options.confirmLabel || 'Eliminar cálculo',
        cancelLabel: 'Cancelar',
        onConfirm: () => {},
      });
      if (!ok) return;
    }
    if (openCalcId === calc.id) {
      openCalcId = null;
      selectedLineId = null;
    }
    try {
      await store.update((fresh) => {
        const list = normalizeManualCalcs(fresh.manualCalcs).filter((item) => item.id !== calc.id);
        const remaining = fresh.materialLines.filter((line) => line.calcId !== calc.id);
        const nextLines = normalizeMaterialLines(remaining, fresh.drawing, null, list);
        announcement = { tone: 'ok', text: `Se eliminó el cálculo manual «${calc.name}».` };
        return { manualCalcs: list, materialLines: nextLines };
      });
    } catch (err) {
      console.error('[manual-calcs] No se pudo eliminar el cálculo manual', err);
      announcement = { tone: 'error', text: 'No se pudo eliminar el cálculo manual.' };
      refresh();
    }
  }

  function handleAddMaterial(calc, evaluation) {
    openMaterialSelectorDialog({
      calcId: calc.id,
      calcLabel: calc.name,
      evaluation,
      unitSystem,
      manual: { magnitude: evaluation.kind, role: calc.role || '' },
      onOpenMaterials: typeof onOpenMaterials === 'function' ? onOpenMaterials : null,
      onAdd: async (payload) => {
        let built = null;
        try {
          const savedMeasurement = await store.update((fresh) => {
            const list = normalizeManualCalcs(fresh.manualCalcs);
            const target = list.find((item) => item.id === calc.id);
            if (!target) throw new Error('El cálculo manual ya no está disponible.');
            const line = buildMaterialLineForManualCalc(payload, target);
            if (!line) throw new Error('No se pudo preparar la línea de material para esta magnitud.');
            built = line;
            return { manualCalcs: list, materialLines: [...fresh.materialLines, line] };
          });
          return savedMeasurement.materialLines.find((line) => line.id === built.id) || built;
        } catch (err) {
          console.error('[manual-calcs] No se pudo agregar el material', err);
          throw err;
        }
      },
      onAnnounce: (note) => {
        announcement = note;
        refresh();
      },
    });
  }

  async function handlePanelSave(line, patch) {
    let saved = null;
    try {
      const savedMeasurement = await store.update((fresh) => {
        const list = normalizeManualCalcs(fresh.manualCalcs);
        const calc = list.find((item) => item.id === line.calcId);
        if (!calc) throw new Error('El cálculo manual ya no está disponible.');
        const existing = fresh.materialLines.find((item) => item.id === line.id);
        if (!existing) throw new Error('La línea ya no está disponible.');
        const updated = buildMaterialLineForManualCalc({
          ...existing,
          ...patch,
          id: existing.id,
          calcId: calc.id,
        }, calc);
        if (!updated) throw new Error('No se pudo guardar la línea de material.');
        const nextLines = fresh.materialLines.map((item) => (item.id === line.id ? updated : item));
        saved = updated;
        announcement = {
          tone: 'ok',
          text: `Se guardaron los cambios de la línea de ${updated.name || 'material'}.`,
        };
        return { manualCalcs: list, materialLines: nextLines };
      });
      return savedMeasurement.materialLines.find((item) => item.id === (saved && saved.id)) || saved;
    } catch (err) {
      console.error('[manual-calcs] No se pudo guardar la línea de material', err);
      announcement = { tone: 'error', text: 'No se pudo guardar la línea de material.' };
      refresh();
      throw err;
    }
  }

  async function handleDeleteLine(line, calcLabel) {
    const paramsText = describeLineParamsText(line, unitSystem);
    const ok = await confirmDialog({
      title: 'Eliminar línea de material',
      message: `Se eliminará la línea de ${line.name || 'material'} (${paramsText}) del cálculo manual «${calcLabel}». Esta acción no se puede deshacer.`,
      confirmLabel: 'Eliminar línea',
      cancelLabel: 'Cancelar',
      onConfirm: () => {},
    });
    if (!ok) return;
    try {
      await store.update((fresh) => {
        if (selectedLineId === line.id) selectedLineId = null;
        const nextLines = fresh.materialLines.filter((item) => item.id !== line.id);
        announcement = { tone: 'ok', text: `Se eliminó la línea de ${line.name || 'material'}.` };
        return { materialLines: nextLines };
      });
    } catch (err) {
      console.error('[manual-calcs] No se pudo eliminar la línea de material', err);
      announcement = { tone: 'error', text: 'No se pudo eliminar la línea de material.' };
      refresh();
    }
  }

  // --- Detail / selection ---------------------------------------------------------

  function handleOpenDetail(calc, { focusBreakdown = false } = {}) {
    openCalcId = calc.id;
    selectedLineId = null;
    announcement = null;
    pendingFocus = focusBreakdown ? { type: 'breakdown' } : { type: 'detail-back' };
    refresh({ resetScroll: true });
  }

  function handleBackToList() {
    if (!openCalcId) return;
    const calcId = openCalcId;
    openCalcId = null;
    selectedLineId = null;
    announcement = null;
    pendingFocus = { type: 'open-card', calcId };
    refresh({ resetScroll: true });
  }

  function handleSelectLine(lineId) {
    if (!openCalcId || !lineId) return;
    selectedLineId = lineId;
    announcement = null;
    refresh({ focusSelectedRow: true });
    if (typeof onRequestSideOpen === 'function') onRequestSideOpen();
  }

  // --- Rendering ------------------------------------------------------------------

  function applyFocusTask(task) {
    if (!task || !root.isConnected) return;
    try {
      if (task.type === 'detail-back') {
        focusNode(root.querySelector('[data-calc-detail-back]'));
      } else if (task.type === 'breakdown') {
        const target = root.querySelector('[data-calc-breakdown-section]');
        if (target) {
          if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'start' });
          focusNode(target);
        }
      } else if (task.type === 'open-card') {
        const node = root.querySelector(`[data-manual-open="${selectorEscape(task.calcId)}"]`);
        if (node) {
          focusNode(node);
          if (typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' });
        }
      } else if (task.type === 'selected-row') {
        focusNode(root.querySelector(`[data-material-line="${selectorEscape(task.lineId)}"]`));
      }
    } catch (err) {
      // Focus restoration is best-effort.
    }
  }

  function renderCenter(manualCalcs, lines, calc) {
    const children = [];
    if (announcement) {
      const note = flash({ tone: announcement.tone || 'ok', text: announcement.text });
      note.dataset.manualAnnounce = 'true';
      children.push(note);
    }
    if (calc) {
      children.push(buildManualCalcDetailView({
        calc,
        lines,
        unitSystem,
        selectedLineId,
        onBack: () => handleBackToList(),
        onAddMaterial: (item, evaluation) => handleAddMaterial(item, evaluation),
        onEdit: (item) => { handleEditCalc(item); },
        onRemove: (item) => { handleDeleteCalc(item, { title: 'Quitar cálculo manual', confirmLabel: 'Quitar cálculo' }); },
        onSelectLine: (lineId) => handleSelectLine(lineId),
        onEditLine: (line) => handleSelectLine(line.id),
        onDeleteLine: (line, calcLabel) => { handleDeleteLine(line, calcLabel); },
      }));
      root.dataset.manualCenterView = 'detail';
      root.dataset.calcCenterView = 'detail';
      root.dataset.calcOpenId = calc.id;
    } else {
      children.push(buildManualCalcsSection({
        manualCalcs,
        lines,
        unitSystem,
        onOpenDetail: (item) => handleOpenDetail(item),
        onOpenBreakdown: (item) => handleOpenDetail(item, { focusBreakdown: true }),
        onAddMaterial: (item, evaluation) => handleAddMaterial(item, evaluation),
        onEdit: (item) => { handleEditCalc(item); },
        onDuplicate: (item) => { handleDuplicateCalc(item); },
        onRemove: (item) => { handleDeleteCalc(item, { title: 'Quitar cálculo manual', confirmLabel: 'Quitar cálculo' }); },
        onDelete: (item) => { handleDeleteCalc(item); },
        onMeasure: () => { if (typeof onMeasure === 'function') onMeasure(); },
      }));
      root.dataset.manualCenterView = 'list';
      root.dataset.calcCenterView = 'list';
      delete root.dataset.calcOpenId;
    }
    replaceContent(root, children);
  }

  function buildSideInfo() {
    const measureBtn = button({
      label: 'Cálculo',
      iconName: 'plus',
      variant: 'primary',
      block: true,
      className: 'manual-side-info__btn',
      onClick: () => { if (typeof onMeasure === 'function') onMeasure(); },
    });
    measureBtn.dataset.manualSideMeasure = 'true';
    measureBtn.dataset.tip = 'Cálculo — abre la calculadora para crear un cálculo con su total y magnitud.';
    return el('div', { class: 'calcs-side-note manual-side-info', 'data-manual-side': 'list' },
      el('span', { class: 'panel-placeholder__status panel-placeholder__status--muted' }, 'Cálculos manuales'),
      el('p', { class: 'panel-placeholder__text' },
        'Crea cálculos con «Cálculo» y agrega materiales compatibles desde cada uno. Toca un cálculo o «Desglose» para ver su total y sus materiales.'),
      measureBtn);
  }

  function renderSide(calc, lines) {
    if (!calc) {
      replaceContent(sideHost, buildSideInfo());
      return;
    }
    if (!selectedLineId) {
      replaceContent(sideHost, createSideEmptyState());
      return;
    }
    const line = lines.find((item) => item.id === selectedLineId && item.calcId === calc.id) || null;
    if (!line) {
      replaceContent(sideHost, createSideEmptyState());
      return;
    }
    const evaluation = evaluateManualCalc(calc);
    const panel = createSideConfigPanel({
      line,
      calcLabel: calc.name,
      evaluation,
      unitSystem,
      allowManual: true,
      magnitude: evaluation.kind,
      onSave: (target, patch) => handlePanelSave(target, patch),
      onCancel: () => { refresh(); },
    });
    replaceContent(sideHost, panel.element);
  }

  function refresh({ resetScroll = false, focusSelectedRow = false } = {}) {
    const measurement = store.getMeasurement();
    const manualCalcs = normalizeManualCalcs(measurement && measurement.manualCalcs);
    const lines = linesOf(measurement, manualCalcs);

    let calc = null;
    if (openCalcId) {
      calc = manualCalcs.find((item) => item.id === openCalcId) || null;
      if (!calc) {
        openCalcId = null;
        selectedLineId = null;
      }
    } else {
      selectedLineId = null;
    }
    if (calc && selectedLineId) {
      const exists = lines.some((line) => line.id === selectedLineId && line.calcId === calc.id);
      if (!exists) selectedLineId = null;
    }

    renderCenter(manualCalcs, lines, calc);
    renderSide(calc, lines);
    notifySide(calc);

    if (resetScroll) {
      const body = root.closest('.calcs-center__body');
      if (body) body.scrollTop = 0;
    }

    let focusTask = pendingFocus;
    pendingFocus = null;
    if (focusSelectedRow && selectedLineId) {
      focusTask = { type: 'selected-row', lineId: selectedLineId };
    }
    applyFocusTask(focusTask);
  }

  function update() {
    refresh();
  }

  refresh();
  return {
    element: root,
    sideElement: sideHost,
    update,
    refresh,
  };
}
