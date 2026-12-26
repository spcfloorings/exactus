// Shared measurement workspace: owns the 2D canvas editor and the full-screen
// calculations panel while the user moves between the drawing screen
// (#/project/<pid>/measurement/<mid>), the calculations screen
// (#/project/<pid>/measurement/<mid>/calcs[/<view>]) and its sibling
// "Materiales de Exactus" view
// (#/project/<pid>/measurement/<mid>/materials). Those screens render the
// same instances, so the drawing, selection, active tool, view, undo history
// and panel state survive the trip; leaving the measurement disposes them
// (the router leave guard flushes pending edits first). The active view of
// the calculations screen is mirrored into the hash with replaceState
// (canonical /calcs/<view> URL, reload keeps it, Back returns to the drawing).

import { currentLocation, navigate, parseHash } from '../core/router.js';
import { createCanvasEditor } from '../canvas/editor.js';
import { createCalcsPanel, isCalcsTab } from './calcs_panel.js';
import { measurementCalcsPath, measurementMaterialsPath } from './measurement_actions.js';

let current = null;

function decodeSegment(value) {
  try {
    return decodeURIComponent(value);
  } catch (err) {
    return value;
  }
}

function segmentsOf(path) {
  return String(path || '').split('/').filter(Boolean).map(decodeSegment);
}

// 'editor' | 'calcs' | null for the given route path and measurement ids.
function measurementRoute(path, projectId, measurementId) {
  const segments = segmentsOf(path);
  if (segments.length < 4) return null;
  if (segments[0] !== 'project' || segments[2] !== 'measurement') return null;
  if (segments[1] !== String(projectId) || segments[3] !== String(measurementId)) return null;
  if (segments.length === 4) return 'editor';
  if (segments.length >= 5 && segments[4] === 'calcs') return 'calcs';
  if (segments.length === 5 && segments[4] === 'materials') return 'materials';
  return null;
}

export function peekWorkspace(projectId, measurementId) {
  if (!current) return null;
  if (current.projectId !== projectId || current.measurementId !== measurementId) return null;
  return current;
}

// Returns the live workspace of the measurement, creating the editor + panel
// on first use and disposing any other measurement's workspace.
export function acquireWorkspace({ project, measurement }) {
  const existing = peekWorkspace(project.id, measurement.id);
  if (existing) return existing;
  disposeWorkspace();
  const editor = createCanvasEditor({ project, measurement });
  const panel = createCalcsPanel({
    measurement,
    project,
    editor,
    onTabChange: (tabId) => { syncCalcsHash(tabId); },
    onOpenMaterials: () => {
      navigate(measurementMaterialsPath(project.id, measurement.id));
    },
  });
  editor.attachPanel(panel);
  current = {
    projectId: project.id,
    measurementId: measurement.id,
    editor,
    panel,
  };
  return current;
}

// Screen cleanup hook: keeps the workspace alive while the next route is the
// sibling screen of the same measurement; disposes it when the user leaves
// the measurement. Cleanups of an older screen never touch a newer workspace.
export function releaseWorkspace(projectId, measurementId) {
  if (!current) return;
  if (current.projectId !== projectId || current.measurementId !== measurementId) return;
  const route = measurementRoute(parseHash(window.location.hash).path, projectId, measurementId);
  if (route) return;
  disposeWorkspace();
}

export function disposeWorkspace() {
  if (!current) return;
  const previous = current;
  current = null;
  try {
    const pending = previous.editor.destroy();
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
  } catch (err) {
    console.error('[workspace] No se pudo cerrar el editor de la medición', err);
  }
}

// Mirrors the active view of the calculations screen into the hash without
// triggering a route change (history entry replaced, reload keeps the view).
// "materiales" is not a calcs tab (its URL is the sibling /materials route).
function syncCalcsHash(tabId) {
  if (!current) return;
  const tab = isCalcsTab(tabId) ? tabId : null;
  if (!tab) return;
  const { path } = currentLocation();
  if (measurementRoute(path, current.projectId, current.measurementId) !== 'calcs') return;
  const target = `#${measurementCalcsPath(current.projectId, current.measurementId, tab)}`;
  if (window.location.hash === target) return;
  try {
    window.history.replaceState(null, '', target);
  } catch (err) {
    // The hash is only cosmetic here: a failed replace never blocks the flow.
  }
}
