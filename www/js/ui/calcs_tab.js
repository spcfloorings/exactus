// "Cálculos" view of the three-panel Cálculos screen. It coordinates:
//  - center panel: alternates between the stacked project-card-like blocks of
//    "Cálculos realizados" (ui/calcs_cards.js) and the full-center DETAIL
//    view of one calculation (ui/calc_detail_view.js: header "Datos del
//    cálculo", element breakdown and the bordered materials table). Tapping a
//    block body (outside its three buttons: "+ Material", "Desglose",
//    "Quitar") or its "Desglose" button opens the detail; "Volver" returns to
//    the block list. Blocks never expand in place;
//  - right panel (sideElement): contextual. In the block list it shows
//    "Cálculos disponibles" (ui/calcs_available.js) with search, Agregar /
//    Agregado, Agregar todos, the detail dialog of a card
//    (ui/calc_detail_dialog.js) and the summary of what each calculation
//    does. With a calculation open it no longer shows the available list:
//    without a selected material row it shows a sober empty state; with a
//    selected row it shows the configuration of that line
//    (ui/calc_line_config.js, same fields/validations/preview as
//    "Personalizar"). Selecting a material row marks it and loads its
//    configuration; saving from the panel updates the line, recalculates
//    exact/purchase/amount, refreshes the center table and costs and persists
//    through the editor save queue. "Volver" clears the selection and brings
//    "Cálculos disponibles" back; in compact/portrait layout selecting a row
//    asks the panel to open the drawer with the configuration.
// Editing happens through the editor API (addCalculation, addAllCalculations,
// removeCalculation, addMaterialLine, updateMaterialLine, removeMaterialLine);
// every update() re-reads the model so figures always match the drawing.
// Note mode shows informative notices only in the center and a short notice
// in the right panel.

import { el, replaceContent } from '../core/dom.js';
import { DEFAULT_UNIT_SYSTEM } from '../core/units.js';
import {
  evaluateCalculation,
  getCalculation,
  normalizeCalculations,
} from '../calc/calculations.js';
import { normalizeMaterialLines } from '../calc/materials.js';
import { flash } from './components.js';
import { openCalcDetailDialog } from './calc_detail_dialog.js';
import { createAvailablePanel } from './calcs_available.js';
import { buildRealizedSection } from './calcs_cards.js';
import { buildCalcDetailView } from './calc_detail_view.js';
import { createSideConfigPanel, createSideEmptyState } from './calc_line_config.js';
import { confirmDialog } from './dialogs.js';
import { describeLineParamsText } from './material_form.js';
import { openLineMaterialDialog, openMaterialSelectorDialog } from './material_selector_dialog.js';

const TITLE = 'Cálculos';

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

function buildModeReference({ mode }) {
  const isNote = mode === 'note';
  const element = el('div', { class: 'calc-reference', 'data-calc-panel': mode },
    el('span', { class: 'panel-placeholder__status panel-placeholder__status--muted' },
      isNote ? 'No aplica en este tipo de medición' : 'Sin cálculos disponibles'),
    el('h3', { class: 'panel-placeholder__title' }, TITLE),
    el('p', { class: 'panel-placeholder__text' }, isNote
      ? 'Esta medición es de Notas y Cálculo: sus cálculos manuales, materiales y costos se editan en su propia pantalla. Si necesitas cálculos sobre un dibujo, crea una nueva medición de tipo Plano + Cálculos.'
      : 'Esta medición no tiene cálculos disponibles en su tipo actual.'));
  return { element, update() {} };
}

function buildCalcsTab({
  measurement,
  project,
  editor,
  onOpenMaterials = null,
  onSideContext = null,
  onRequestSideOpen = null,
}) {
  const unitSystem = project && project.unitSystem ? project.unitSystem : DEFAULT_UNIT_SYSTEM;
  const hasEditorDrawing = Boolean(editor && typeof editor.getDrawing === 'function');
  const hasEditorCalc = Boolean(editor && typeof editor.getCalculations === 'function');
  const hasEditorLines = Boolean(editor && typeof editor.getMaterialLines === 'function');

  // Session state while the workspace lives: announcement flash, open detail
  // ({ entryId, calcId } | null) and the selected material line of the detail.
  let announcement = null;
  let openCalc = null;
  let selectedLineId = null;
  let pendingFocus = null;

  const root = el('div', { class: 'calc-panel', 'data-calc-panel': 'measured' });
  const sideHost = el('div', { class: 'calc-side-host', 'data-calc-side-host': '' });

  function currentDrawing() {
    if (hasEditorDrawing) return editor.getDrawing();
    return measurement && measurement.drawing ? measurement.drawing : null;
  }

  function readCalculations() {
    if (hasEditorCalc) {
      const list = editor.getCalculations();
      return Array.isArray(list) ? list : [];
    }
    return normalizeCalculations(measurement && measurement.calculations);
  }

  function readLines(calculations = null) {
    if (hasEditorLines) {
      const lines = editor.getMaterialLines();
      return Array.isArray(lines) ? lines : [];
    }
    return normalizeMaterialLines(measurement && measurement.materialLines, currentDrawing(), calculations || readCalculations());
  }

  function notifySide() {
    if (typeof onSideContext !== 'function') return;
    const isDetail = Boolean(openCalc);
    const def = isDetail ? getCalculation(openCalc.calcId) : null;
    onSideContext({
      view: isDetail ? 'detail' : 'list',
      hasSelection: Boolean(isDetail && selectedLineId),
      calcLabel: def ? def.label : (isDetail ? openCalc.calcId : null),
    });
  }

  // Right panel ("Cálculos disponibles") with its own search box state.
  const available = createAvailablePanel({
    unitSystem,
    getDrawing: currentDrawing,
    getRealizedIds: () => new Set(readCalculations().map((item) => item.calcId)),
    onAdd: (calcId) => handleAdd(calcId),
    onAddAll: () => { handleAddAll(); },
    onOpenDetail: (calcId) => { handleOpenAvailableDetail(calcId); },
  });

  // Detail dialog of a card in "Cálculos disponibles": re-evaluates the
  // calculation against the live drawing each time it opens and reuses
  // handleAdd so the center list, the card state and the announcement stay in
  // sync (the dialog closes itself once handleAdd reports success).
  function handleOpenAvailableDetail(calcId) {
    const def = getCalculation(calcId);
    if (!def) return;
    openCalcDetailDialog({
      calcId,
      unitSystem,
      getDrawing: currentDrawing,
      isAdded: (id) => readCalculations().some((item) => item.calcId === id),
      onAdd: (id) => handleAdd(id),
      onClosed: () => {
        // Adding re-renders the available list, so the card button the modal
        // would restore focus to is gone: focus the fresh card button when it
        // is visible (keeps focus inside the layout, e.g. Escape closes the
        // portrait drawer).
        const card = available.element.querySelector(`.calc-avail[data-calc-avail="${calcId}"] [data-calc-open]`);
        if (card && card.getClientRects().length > 0) {
          try {
            card.focus({ preventScroll: true });
          } catch (err) {
            card.focus();
          }
        }
      },
    });
  }

  // --- Actions (editor API) -----------------------------------------------------------

  function handleAdd(calcId) {
    const def = getCalculation(calcId);
    if (!def) return false;
    let created = null;
    try {
      created = editor && typeof editor.addCalculation === 'function' ? editor.addCalculation(calcId) : null;
    } catch (err) {
      console.error('[calcs] No se pudo agregar el cálculo', err);
    }
    if (!created) {
      announcement = { tone: 'error', text: `No se pudo agregar «${def.label}»: ya no está disponible en el dibujo.` };
      refresh();
      return false;
    }
    announcement = { tone: 'ok', text: `Se agregó el cálculo «${def.label}».` };
    refresh();
    return true;
  }

  function handleAddAll() {
    let added = null;
    try {
      added = editor && typeof editor.addAllCalculations === 'function' ? editor.addAllCalculations() : null;
    } catch (err) {
      console.error('[calcs] No se pudieron agregar los cálculos', err);
    }
    if (!added || !added.length) {
      announcement = { tone: 'error', text: 'No hay cálculos disponibles por agregar con el dibujo actual.' };
      refresh();
      return;
    }
    announcement = {
      tone: 'ok',
      text: added.length === 1
        ? 'Se agregó 1 cálculo disponible.'
        : `Se agregaron ${added.length} cálculos disponibles.`,
    };
    refresh();
  }

  async function handleRemove(entry) {
    const def = getCalculation(entry.calcId);
    const label = def ? def.label : entry.calcId;
    const lineCount = readLines().filter((line) => line.calcId === entry.calcId).length;
    if (lineCount > 0) {
      let removed = false;
      await confirmDialog({
        title: 'Quitar cálculo',
        message: `Se quitará «${label}» de esta medición. También se eliminarán ${lineCount} ${lineCount === 1 ? 'línea de material asociada' : 'líneas de material asociadas'}. Esta acción no se puede deshacer.`,
        confirmLabel: 'Quitar cálculo',
        cancelLabel: 'Cancelar',
        onConfirm: () => {
          const result = editor && typeof editor.removeCalculation === 'function'
            ? editor.removeCalculation(entry.calcId)
            : null;
          if (!result) throw new Error('El cálculo ya no está disponible.');
          removed = true;
        },
      });
      if (!removed) return;
      announcement = {
        tone: 'ok',
        text: `Se quitó el cálculo «${label}» y ${lineCount === 1 ? 'su línea de material' : `sus ${lineCount} líneas de material`}.`,
      };
      refresh();
      return;
    }
    let result = null;
    try {
      result = editor && typeof editor.removeCalculation === 'function' ? editor.removeCalculation(entry.calcId) : null;
    } catch (err) {
      console.error('[calcs] No se pudo quitar el cálculo', err);
    }
    if (!result) {
      announcement = { tone: 'error', text: 'El cálculo ya no está disponible.' };
      refresh();
      return;
    }
    announcement = { tone: 'ok', text: `Se quitó el cálculo «${label}».` };
    refresh();
  }

  function handleAddMaterial(entry, evaluation) {
    const def = getCalculation(entry.calcId);
    const label = def ? def.label : entry.calcId;
    openMaterialSelectorDialog({
      calcId: entry.calcId,
      calcLabel: label,
      evaluation,
      unitSystem,
      onOpenMaterials: typeof onOpenMaterials === 'function' ? onOpenMaterials : null,
      onAdd: (payload) => (editor && typeof editor.addMaterialLine === 'function' ? editor.addMaterialLine(payload) : null),
      onAnnounce: (note) => {
        announcement = note;
        refresh();
      },
    });
  }

  function handleEditLine(line, evaluation, calcLabel) {
    openLineMaterialDialog({
      line,
      calcLabel,
      evaluation,
      unitSystem,
      onUpdate: (lineId, patch) => (editor && typeof editor.updateMaterialLine === 'function'
        ? editor.updateMaterialLine(lineId, patch)
        : null),
      onAnnounce: (note) => {
        announcement = note;
        refresh();
      },
    });
  }

  async function handleDeleteLine(line, calcLabel) {
    const paramsText = describeLineParamsText(line, unitSystem);
    let removed = false;
    await confirmDialog({
      title: 'Eliminar línea de material',
      message: `Se eliminará la línea de ${line.name || 'material'} (${paramsText}) del cálculo «${calcLabel}». Esta acción no se puede deshacer.`,
      confirmLabel: 'Eliminar línea',
      cancelLabel: 'Cancelar',
      onConfirm: () => {
        const ok = editor && typeof editor.removeMaterialLine === 'function'
          ? editor.removeMaterialLine(line.id)
          : false;
        if (!ok) throw new Error('La línea ya no está disponible.');
        removed = true;
      },
    });
    if (!removed) return;
    announcement = { tone: 'ok', text: `Se eliminó la línea de ${line.name || 'material'}.` };
    refresh();
  }

  // --- Center view switching / line selection -----------------------------------------

  function handleOpenDetail(entry, { focusBreakdown = false } = {}) {
    openCalc = { entryId: entry.id, calcId: entry.calcId };
    selectedLineId = null;
    announcement = null;
    pendingFocus = focusBreakdown ? { type: 'breakdown' } : { type: 'detail-back' };
    refresh({ resetScroll: true });
  }

  function handleBackToList() {
    if (!openCalc) return;
    const calcId = openCalc.calcId;
    openCalc = null;
    selectedLineId = null;
    announcement = null;
    pendingFocus = { type: 'open-card', calcId };
    refresh({ resetScroll: true });
  }

  function handleSelectLine(lineId) {
    if (!openCalc || !lineId) return;
    selectedLineId = lineId;
    announcement = null;
    refresh({ focusSelectedRow: true });
    // In compact/portrait layout the host opens the drawer with the
    // configuration of the selected material; closing it keeps the detail.
    if (typeof onRequestSideOpen === 'function') onRequestSideOpen();
  }

  // Saves the line edited from the right-panel configuration. The editor
  // recalculates exact/purchase/amount, refreshes the center table/costs and
  // persists through its immediate save queue; the synchronous panel refresh
  // happens inside editor.updateMaterialLine, so the announcement and focus
  // task are prepared beforehand.
  function handlePanelSave(line, patch) {
    if (!editor || typeof editor.updateMaterialLine !== 'function') return null;
    pendingFocus = { type: 'line-save' };
    announcement = { tone: 'ok', text: `Se guardaron los cambios de la línea de ${line.name || 'material'}.` };
    let saved = null;
    try {
      saved = editor.updateMaterialLine(line.id, patch);
    } catch (err) {
      console.error('[calcs] No se pudo guardar la línea de material', err);
      saved = null;
    }
    if (!saved) {
      pendingFocus = null;
      announcement = null;
      return null;
    }
    return saved;
  }

  // --- Focus after a re-render ---------------------------------------------------------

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
        const node = root.querySelector(`[data-calc-open-detail="${selectorEscape(task.calcId)}"]`);
        if (node) {
          focusNode(node);
          if (typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' });
        }
      } else if (task.type === 'line-save') {
        focusNode(sideHost.querySelector('[data-line-config-save]'));
      } else if (task.type === 'selected-row') {
        focusNode(root.querySelector(`[data-material-line="${selectorEscape(task.lineId)}"]`));
      }
    } catch (err) {
      // Focus restoration is best-effort; never block a render for it.
    }
  }

  // --- Views ---------------------------------------------------------------------------

  function renderCenter(drawing, calculations, lines, entry) {
    const children = [];
    if (announcement) {
      const note = flash({ tone: announcement.tone || 'ok', text: announcement.text });
      note.dataset.calcAnnounce = 'true';
      children.push(note);
    }
    if (entry) {
      children.push(buildCalcDetailView({
        entry,
        drawing,
        lines,
        unitSystem,
        selectedLineId,
        onBack: () => handleBackToList(),
        onAddMaterial: (item, evaluation) => handleAddMaterial(item, evaluation),
        onRemove: (item) => { handleRemove(item); },
        onSelectLine: (lineId) => handleSelectLine(lineId),
        onEditLine: (line, evaluation, calcLabel) => handleEditLine(line, evaluation, calcLabel),
        onDeleteLine: (line, calcLabel) => { handleDeleteLine(line, calcLabel); },
      }));
      root.dataset.calcCenterView = 'detail';
      root.dataset.calcOpenId = entry.calcId;
    } else {
      children.push(buildRealizedSection({
        calculations,
        drawing,
        unitSystem,
        onOpenDetail: (item) => handleOpenDetail(item),
        onOpenBreakdown: (item) => handleOpenDetail(item, { focusBreakdown: true }),
        onAddMaterial: (item, evaluation) => handleAddMaterial(item, evaluation),
        onRemove: (item) => { handleRemove(item); },
      }));
      root.dataset.calcCenterView = 'list';
      delete root.dataset.calcOpenId;
    }
    replaceContent(root, children);
  }

  function renderSide(entry, drawing, lines) {
    if (!entry) {
      // Keep the available panel (search input, listeners) mounted in place
      // while the block list stays open; re-attach it after the detail view.
      if (available.element.parentNode !== sideHost) replaceContent(sideHost, available.element);
      available.update();
      return;
    }
    if (!selectedLineId) {
      replaceContent(sideHost, createSideEmptyState());
      return;
    }
    const line = lines.find((item) => item.id === selectedLineId && item.calcId === entry.calcId) || null;
    if (!line) {
      replaceContent(sideHost, createSideEmptyState());
      return;
    }
    const def = getCalculation(entry.calcId);
    const evaluation = evaluateCalculation(entry.calcId, drawing);
    const panel = createSideConfigPanel({
      line,
      calcLabel: def ? def.label : entry.calcId,
      evaluation,
      unitSystem,
      onSave: (target, patch) => handlePanelSave(target, patch),
      onCancel: () => { refresh(); },
    });
    replaceContent(sideHost, panel.element);
  }

  function refresh({ resetScroll = false, focusSelectedRow = false } = {}) {
    const drawing = currentDrawing();
    const calculations = readCalculations();
    const lines = readLines(calculations);

    let entry = null;
    if (openCalc) {
      entry = calculations.find((item) => item.id === openCalc.entryId) || null;
      if (entry) {
        openCalc = { entryId: entry.id, calcId: entry.calcId };
      } else {
        openCalc = null;
        selectedLineId = null;
      }
    } else {
      selectedLineId = null;
    }
    if (entry && selectedLineId) {
      const exists = lines.some((line) => line.id === selectedLineId && line.calcId === entry.calcId);
      if (!exists) selectedLineId = null;
    }

    renderCenter(drawing, calculations, lines, entry);
    renderSide(entry, drawing, lines);
    notifySide();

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
    availableElement: available.element,
    focusAvailableSearch: available.focusSearch,
    update,
  };
}

// Short notice shown in the right panel for modes without calculations.
function buildModeAvailableNotice(mode) {
  const isNote = mode === 'note';
  const notice = el('div', { class: 'calcs-side-note', 'data-calc-avail-empty': 'mode' },
    el('span', { class: 'panel-placeholder__status panel-placeholder__status--muted' }, 'Sin cálculos disponibles'),
    el('p', { class: 'panel-placeholder__text' }, isNote
      ? 'Esta medición es de Notas y Cálculo: sus cálculos manuales se editan en su propia pantalla.'
      : 'Esta medición no tiene cálculos disponibles en su tipo actual.'));
  return notice;
}

// Factory for the "Cálculos" view (all measurement modes). Returns the center
// element ("Cálculos realizados" blocks, a calculation detail or the mode
// notice), the right-panel host element (available list, contextual empty
// state/configuration or the short mode notice) and the search focus helper.
export function createCalcsTab({
  measurement,
  project = null,
  editor = null,
  onOpenMaterials = null,
  onSideContext = null,
  onRequestSideOpen = null,
} = {}) {
  const mode = measurement && measurement.mode ? measurement.mode : 'note';
  if (mode === 'measured') {
    return buildCalcsTab({
      measurement,
      project,
      editor,
      onOpenMaterials,
      onSideContext,
      onRequestSideOpen,
    });
  }
  const reference = buildModeReference({ mode });
  const notice = buildModeAvailableNotice(mode);
  const sideHost = el('div', { class: 'calc-side-host', 'data-calc-side-host': '' }, notice);
  return {
    element: reference.element,
    sideElement: sideHost,
    availableElement: notice,
    focusAvailableSearch: () => {},
    update: reference.update,
  };
}
