// Measurement / 2D editor screen (measured mode). Layout: the
// whole screen belongs to the CAD workspace — one single top toolbar starts
// with the measurement navigation icons (back to the project, "Hacer
// cálculos" and the actions overflow menu ≡) followed by the view/history
// groups built by the editor, then the vertical icon-only tool rail on the
// left and the canvas taking all the remaining space. There is no title
// header here: the measurement name lives in the app topbar breadcrumb and
// is refreshed when the measurement is renamed. The three-panel Cálculos
// screen (navigation rail, content, available calculations) lives in its own
// full-screen route (ui/measurement_calcs.js); both screens share one
// workspace (ui/measurement_workspace.js) so the drawing, selection, view and
// history survive the trip. Note-mode measurements keep their own simple
// note editor route.

import { el } from '../core/dom.js';
import { navigate, setLeaveGuard } from '../core/router.js';
import { findProject, setState } from '../core/state.js';
import { onScreenCleanup, renderOutlet, setPage, updatePageMeta } from './shell.js';
import {
  busyClick,
  emptyState,
  linkButton,
} from './components.js';
import {
  deleteMeasurementFlow,
  duplicateMeasurementFlow,
  measurementActionsMenu,
  measurementCalcsPath,
  measurementPath,
  renameMeasurementFlow,
} from './measurement_actions.js';
import { openPdfExportModal } from './pdf_modal.js';
import { acquireWorkspace, releaseWorkspace } from './measurement_workspace.js';

export function renderMeasurementNotFound() {
  setPage({
    title: 'Medición no encontrada',
    crumbs: [{ label: 'Proyectos', href: '#/projects' }, { label: 'No encontrada' }],
  });
  renderOutlet(el('section', { class: 'screen' },
    emptyState({
      iconName: 'measured',
      title: 'Medición no encontrada',
      text: 'La medición solicitada no existe en este dispositivo o el enlace no es válido.',
      action: linkButton({ label: 'Volver a proyectos', href: '#/projects', iconName: 'arrow-left', variant: 'primary' }),
    })));
}

export function renderMeasurementScreen(projectId, measurementId) {
  const project = findProject(projectId);
  const measurement = project ? project.measurements.find((item) => item.id === measurementId) : null;
  if (!project || !measurement) {
    renderMeasurementNotFound();
    return;
  }
  // Notes have their own simple editor route.
  if (measurement.mode === 'note') {
    navigate(measurementPath(project.id, measurement), { replace: true });
    return;
  }

  setState({ activeProjectId: project.id, activeMeasurementId: measurement.id });

  let currentTitle = measurement.title;
  const crumbs = () => [
    { label: 'Proyectos', href: '#/projects' },
    { label: project.name, href: `#/project/${project.id}` },
    { label: currentTitle },
  ];

  // Shared workspace (editor + calculations panel) for this measurement.
  const ws = acquireWorkspace({ project, measurement });
  const canvasEditor = ws.editor;

  // Leading toolbar controls (icon-only, 48 px, aria-label + subtle tip):
  // back to the project, the full-screen calculations screen and the actions
  // overflow menu. They sit at the start of the editor's single top toolbar.
  const backBtn = linkButton({
    href: `#/project/${project.id}`,
    iconName: 'arrow-left',
    variant: 'secondary',
    className: 'editor-back',
    ariaLabel: 'Volver',
  });
  backBtn.dataset.tip = 'Volver — regresa a la pantalla del proyecto.';

  // Highlighted entry to the full-screen calculations screen.
  const calcsBtn = linkButton({
    href: `#${measurementCalcsPath(project.id, measurement.id)}`,
    iconName: 'calculator',
    variant: 'primary',
    className: 'editor-calcs-btn',
    ariaLabel: 'Hacer cálculos',
  });
  calcsBtn.dataset.tip = 'Hacer cálculos — abre la pantalla Cálculos: realizados, disponibles, costos y lista de materiales.';

  // Measurement actions (Renombrar, Duplicar, Exportar PDF, Eliminar) live in
  // a custom overflow menu opened from the ≡ icon (no hover dependency, own
  // dropdown, no native dialogs).
  const actionsMenu = measurementActionsMenu({
    onRename: async () => {
      await canvasEditor.flush();
      const result = await renameMeasurementFlow(projectId, measurementId);
      if (!result || !result.savedMeasurement) return;
      currentTitle = result.savedMeasurement.title;
      canvasEditor.canvas.setAttribute('aria-label', `Lienzo del plano: ${currentTitle}`);
      // No title header in the editor: the topbar breadcrumb shows the name.
      updatePageMeta({ title: currentTitle, crumbs: crumbs() });
    },
    onDuplicate: busyClick(async () => {
      await canvasEditor.flush();
      const result = await duplicateMeasurementFlow(projectId, measurementId);
      if (!result || !result.savedMeasurement) return;
      navigate(measurementPath(projectId, result.savedMeasurement));
    }),
    onDelete: async () => {
      await canvasEditor.flush();
      const result = await deleteMeasurementFlow(projectId, measurementId);
      if (!result) return;
      navigate(`/project/${projectId}`, { replace: true });
    },
    onExportPdf: busyClick(async () => {
      await canvasEditor.flush();
      openPdfExportModal(projectId);
    }),
  });

  // One toolbar only: navigation/actions icons + view and history groups.
  canvasEditor.setLeadingControls([backBtn, calcsBtn, actionsMenu.element]);

  const screen = el('section', { class: 'screen screen--editor' }, canvasEditor.element);

  setPage({ title: currentTitle, crumbs: crumbs() });
  renderOutlet(screen);
  onScreenCleanup(() => {
    actionsMenu.close();
    releaseWorkspace(project.id, measurement.id);
  });
  // Mounts the editor the first time or refreshes it when coming back from
  // the calculations screen (keeping view, selection, tool and history).
  canvasEditor.activate();
  // Flush pending drawing autosave before any hash navigation (router guard).
  setLeaveGuard(() => canvasEditor.flush());
}
