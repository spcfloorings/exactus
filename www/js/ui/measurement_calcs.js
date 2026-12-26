// Full-screen "Cálculos" screen of a measurement (routes
// #/project/<pid>/measurement/<mid>/calcs[/<view>] and its sibling
// .../materials). The panel (ui/calcs_panel.js) builds a three-panel layout
// that fills the viewport: compact left toolbar rail (calculator emblem for
// the usage instructions, "Volver al proyecto", "Dibujo",
// "Cálculos", "Costos" and, pinned at the bottom, "Materiales de Exactus"),
// center content (view dependent: realized blocks or the full-center detail
// view with its bordered materials table, Costos, Materiales de Exactus or
// the usage instructions) and a contextual right panel (only in the
// Cálculos view: "Cálculos disponibles" in the block list, or the selected
// material line's configuration / "select a material" empty state while a
// detail is open). There is no screen header and, through ui/shell.js
// setChromeHidden(), the app topbar and footer are hidden while this screen
// is shown; renderOutlet restores them on every other route.
// Routes:
//   /calcs                -> last used data view (Cálculos / Costos) or Cálculos
//   /calcs/calculos       -> Cálculos (realized blocks + available panel)
//   /calcs/costos         -> Costos
//   /calcs/instrucciones  -> "Cómo usar Cálculos" usage instructions
//   /calcs/inspector      -> normalized to /calcs/calculos (Inspector tab removed)
//   /materials            -> Materiales de Exactus in the center panel
// The active view is mirrored into the canonical hash with replaceState so
// reload, Back and Forward keep working. Note mode keeps its own note editor
// route; Plano + Cálculos uses this three-panel screen.

import { el } from '../core/dom.js';
import { navigate, setLeaveGuard } from '../core/router.js';
import { findProject, setState } from '../core/state.js';
import { onScreenCleanup, renderOutlet, setChromeHidden, setPage } from './shell.js';
import { measurementPath } from './measurement_actions.js';
import { renderMeasurementNotFound } from './measurement.js';
import { DEFAULT_CALCS_TAB, isCalcsTab } from './calcs_panel.js';
import { acquireWorkspace, peekWorkspace, releaseWorkspace } from './measurement_workspace.js';

// Views that "/calcs" (without a tab) reuses from the live workspace. The
// instructions view and the materials list fall back to Cálculos.
const REUSABLE_VIEWS = ['calculos', 'costos'];

function resolveCalcsView(projectId, measurementId, tabParam) {
  // The old Inspector tab is gone: its editable properties remain available
  // from the drawing editor (handles + "Editar" dialog). Normalize to Cálculos;
  // selectTab mirrors the canonical hash (/calcs/calculos) with replaceState.
  const cleaned = tabParam === 'inspector' ? 'calculos' : tabParam;
  if (cleaned === 'calculos' || cleaned === 'costos') return cleaned;
  if (cleaned === 'instrucciones') return 'instrucciones';
  const previous = peekWorkspace(projectId, measurementId);
  const previousView = previous && isCalcsTab(previous.panel.getActiveTab())
    ? previous.panel.getActiveTab()
    : null;
  return REUSABLE_VIEWS.includes(previousView) ? previousView : DEFAULT_CALCS_TAB;
}

function renderCalcsWorkspace(projectId, measurementId, view) {
  const project = findProject(projectId);
  const measurement = project ? project.measurements.find((item) => item.id === measurementId) : null;
  if (!project || !measurement) {
    renderMeasurementNotFound();
    return;
  }
  // Note mode has no drawing, calculations, materials or costs.
  if (measurement.mode === 'note') {
    navigate(measurementPath(project.id, measurement), { replace: true });
    return;
  }

  setState({ activeProjectId: project.id, activeMeasurementId: measurement.id });

  const title = measurement.title;
  const editorHref = `#${measurementPath(project.id, measurement)}`;
  const isMaterials = view === 'materiales';
  const crumbLabel = isMaterials
    ? 'Materiales de Exactus'
    : (view === 'instrucciones' ? 'Cómo usar Cálculos' : 'Cálculos');
  const crumbs = [
    { label: 'Proyectos', href: '#/projects' },
    { label: project.name, href: `#/project/${project.id}` },
    { label: title, href: editorHref },
    { label: crumbLabel },
  ];

  const ws = acquireWorkspace({ project, measurement });
  const panel = ws.panel;

  const screen = el('section', {
    class: 'screen screen--calcs',
    'data-calcs-screen': '',
  }, panel.element);

  setPage({ title: isMaterials ? 'Materiales de Exactus' : `${title} · Cálculos`, crumbs });
  renderOutlet(screen);
  // The three panels take the whole viewport: hide the app topbar and footer.
  // renderOutlet restores them on every other route.
  setChromeHidden(true);
  onScreenCleanup(() => releaseWorkspace(project.id, measurement.id));
  // Selects the view and mirrors it into the canonical /calcs/<view> hash
  // (no-op for the /materials route, whose hash stays /materials).
  panel.selectTab(view);
  // Flush pending edits before any hash navigation (router guard).
  setLeaveGuard(() => ws.editor.flush());
}

export function renderMeasurementCalcsScreen(projectId, measurementId, tabParam = null) {
  renderCalcsWorkspace(projectId, measurementId, resolveCalcsView(projectId, measurementId, tabParam));
}

// Sibling route .../materials: same three-panel screen with "Materiales de
// Exactus" active in the center panel (URL stays /materials).
export function renderMeasurementMaterialsScreen(projectId, measurementId) {
  renderCalcsWorkspace(projectId, measurementId, 'materiales');
}
