// "Notas y Cálculo" screen (measurement mode 'note'): full-screen panel with
// the same compact rail / center / contextual right panel as Cálculos
// (ui/notes_panel.js). Route #/project/<pid>/note/<mid>[/<view>] where view
// is optional: nota (default) | calculos | costos | instrucciones |
// materiales. This module wires the note store (serialized persistence), the
// autosave note editor, the "Cálculo" flow and the measurement-level actions
// (rename, duplicate, delete, export PDF), and keeps the router leave guard
// flushing pending note text and queued saves before leaving.

import { el } from '../core/dom.js';
import { navigate, setLeaveGuard } from '../core/router.js';
import { findProject, setState } from '../core/state.js';
import { DEFAULT_UNIT_SYSTEM } from '../core/units.js';
import {
  createManualCalc,
  nextManualCalcIndex,
  normalizeManualCalcs,
} from '../calc/manual_calcs.js';
import { onScreenCleanup, renderOutlet, setChromeHidden, setPage, updatePageMeta } from './shell.js';
import { busyClick, emptyState, linkButton } from './components.js';
import {
  deleteMeasurementFlow,
  duplicateMeasurementFlow,
  measurementNotePath,
  measurementPath,
  renameMeasurementFlow,
} from './measurement_actions.js';
import { alertDialog } from './dialogs.js';
import { openPdfExportModal } from './pdf_modal.js';
import { createNoteStore } from './note_store.js';
import { createNoteEditor } from './note_editor.js';
import { createNotesPanel, resolveNoteTab, NOTE_TAB_LABELS } from './notes_panel.js';
import { openManualCalcDialog } from './manual_calc_dialogs.js';

function tabTitle(tab) {
  return tab === 'nota' ? 'Notas y Cálculo' : (NOTE_TAB_LABELS[tab] || 'Notas y Cálculo');
}

function pageTitleFor(title, tab) {
  return `${title} · ${tabTitle(tab)}`;
}

function renderNotFound() {
  setPage({
    title: 'Notas y Cálculo no encontrada',
    crumbs: [{ label: 'Proyectos', href: '#/projects' }, { label: 'No encontrada' }],
  });
  renderOutlet(el('section', { class: 'screen' },
    emptyState({
      iconName: 'note',
      title: 'Notas y Cálculo no encontrada',
      text: 'La medición de Notas y Cálculo solicitada no existe en este dispositivo o el enlace no es válido.',
      action: linkButton({ label: 'Volver a proyectos', href: '#/projects', iconName: 'arrow-left', variant: 'primary' }),
    })));
}

export function renderNotesScreen(projectId, measurementId, tabParam = null) {
  const project = findProject(projectId);
  const measurement = project ? project.measurements.find((item) => item.id === measurementId) : null;
  if (!project || !measurement) {
    renderNotFound();
    return;
  }
  // Only mode 'note' measurements use this screen.
  if (measurement.mode !== 'note') {
    navigate(measurementPath(project.id, measurement), { replace: true });
    return;
  }

  setState({ activeProjectId: project.id, activeMeasurementId: measurement.id });

  const activeTab = resolveNoteTab(tabParam);
  const unitSystem = project.unitSystem || DEFAULT_UNIT_SYSTEM;
  const store = createNoteStore(project.id, measurement.id);
  let panel = null;
  let noteEditor = null;
  let unsubscribe = () => {};

  const crumbs = () => {
    const freshProject = findProject(projectId);
    const freshMeasurement = freshProject
      ? freshProject.measurements.find((item) => item.id === measurementId)
      : null;
    const title = freshMeasurement ? freshMeasurement.title : measurement.title;
    const projectName = freshProject ? freshProject.name : project.name;
    return [
      { label: 'Proyectos', href: '#/projects' },
      { label: projectName, href: `#/project/${projectId}` },
      { label: title, href: `#${measurementNotePath(projectId, measurementId)}` },
      { label: tabTitle(activeTab) },
    ];
  };

  function refreshMeta(title) {
    updatePageMeta({ title: pageTitleFor(title, activeTab), crumbs: crumbs() });
  }

  async function handleMeasure() {
    const fresh = store.getMeasurement();
    if (!fresh) return;
    const currentCalcs = normalizeManualCalcs(fresh.manualCalcs);
    const payload = await openManualCalcDialog({
      mode: 'create',
      unitSystem,
      defaultIndex: nextManualCalcIndex(currentCalcs),
      existingNames: currentCalcs.map((item) => item.name),
    });
    if (!payload) return;
    let created = null;
    try {
      await noteEditor.flush();
      await store.update((latest) => {
        const list = normalizeManualCalcs(latest.manualCalcs);
        created = createManualCalc(payload, { index: nextManualCalcIndex(list) });
        if (!created) throw new Error('Los datos del cálculo manual no son válidos.');
        return { manualCalcs: [...list, created] };
      });
    } catch (err) {
      console.error('[notes] No se pudo guardar el cálculo manual', err);
      await alertDialog({
        title: 'No se pudo guardar el cálculo manual',
        message: err && err.message ? err.message : 'Error inesperado.',
      });
      return;
    }
    if (created) navigate(measurementNotePath(projectId, measurementId, 'calculos'));
  }

  const noteActions = {
    onRename: async () => {
      await noteEditor.flush();
      const result = await renameMeasurementFlow(projectId, measurementId);
      if (!result || !result.savedMeasurement) return;
      if (panel) panel.syncHeader();
      refreshMeta(result.savedMeasurement.title);
    },
    onDuplicate: busyClick(async () => {
      await noteEditor.flush();
      const result = await duplicateMeasurementFlow(projectId, measurementId);
      if (!result || !result.savedMeasurement) return;
      navigate(measurementPath(projectId, result.savedMeasurement));
    }),
    onDelete: async () => {
      await noteEditor.flush();
      const result = await deleteMeasurementFlow(projectId, measurementId);
      if (!result) return;
      navigate(`/project/${projectId}`, { replace: true });
    },
    onExportPdf: busyClick(async () => {
      await noteEditor.flush();
      openPdfExportModal(projectId);
    }),
  };

  noteEditor = createNoteEditor({
    initialText: measurement.noteText || '',
    onSave: (text) => store.update(() => ({ noteText: text })),
  });

  panel = createNotesPanel({
    project,
    measurement,
    tab: activeTab,
    store,
    unitSystem,
    noteEditor,
    noteActions,
    onMeasure: () => { handleMeasure(); },
    onOpenMaterials: () => navigate(measurementNotePath(projectId, measurementId, 'materiales')),
  });

  unsubscribe = store.subscribe(() => {
    if (panel) panel.update();
  });

  const screen = el('section', {
    class: 'screen screen--calcs screen--notes',
    'data-notes-screen': activeTab,
  }, panel.element);

  setPage({ title: pageTitleFor(measurement.title, activeTab), crumbs: crumbs() });
  renderOutlet(screen);
  // The three panels take the whole viewport: hide the app topbar and footer.
  // renderOutlet restores them on every other route.
  setChromeHidden(true);
  // Flush pending note text and queued saves before any hash navigation.
  setLeaveGuard(async () => {
    await noteEditor.flush();
    await store.whenIdle();
  });
  onScreenCleanup(() => {
    unsubscribe();
    noteEditor.destroy();
  });
}
