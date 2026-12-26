// Shared measurement flows (create, rename, duplicate, delete).
// Each flow reads the freshest project from state, runs its dialog, persists
// through storage.js and updates the state cache; screens only react to the
// returned result (refresh, navigate, announce). The measurement type (mode)
// is chosen once when the measurement is created and is never changed later.

import { el } from '../core/dom.js';
import { navigate } from '../core/router.js';
import { button } from './components.js';
import { alertDialog, confirmDialog, promptDialog } from './dialogs.js';
import { icon } from './icons.js';
import { openCreateMeasurementDialog } from './measurement_dialogs.js';
import {
  MODE_LABELS,
  createMeasurement,
  defaultMeasurementTitle,
  duplicateMeasurement,
  withMeasurement,
} from '../core/model.js';
import { findProject, upsertProject } from '../core/state.js';
import { saveProject } from '../storage/storage.js';

const GONE_MESSAGE = 'La medición ya no existe en el proyecto.';

// Hash-less route of a measurement screen (note editor or 2D editor).
export function measurementPath(projectId, measurement) {
  if (measurement.mode === 'note') return `/project/${projectId}/note/${measurement.id}`;
  return `/project/${projectId}/measurement/${measurement.id}`;
}

// Hash-less route of the "Notas y Cálculo" screen. The base path opens the
// "Nota" tab; an optional view tab (nota | calculos | costos | instrucciones |
// materiales) follows the Cálculos screen convention.
export function measurementNotePath(projectId, measurementId, tab = null) {
  const base = `/project/${projectId}/note/${measurementId}`;
  return tab ? `${base}/${tab}` : base;
}

// Hash-less route of the full-screen calculations screen of a measurement.
// Without a tab the screen opens the last used tab (or its default) and
// rewrites the hash to the canonical /calcs/<tab> form.
export function measurementCalcsPath(projectId, measurementId, tab = null) {
  const base = `/project/${projectId}/measurement/${measurementId}/calcs`;
  return tab ? `${base}/${tab}` : base;
}

// Hash-less route of the full-screen "Materiales de Exactus" screen opened
// from the Cálculos screen (sibling of the editor/calcs routes so the live
// measurement workspace survives the trip).
export function measurementMaterialsPath(projectId, measurementId) {
  return `/project/${projectId}/measurement/${measurementId}/materials`;
}

function requireFresh(projectId, measurementId) {
  const project = findProject(projectId);
  const measurement = project ? project.measurements.find((item) => item.id === measurementId) : null;
  if (!project || !measurement) throw new Error(GONE_MESSAGE);
  return { project, measurement };
}

function savedMeasurementOf(savedProject, measurementId) {
  return savedProject.measurements.find((item) => item.id === measurementId) || null;
}

async function notifyGone(err) {
  console.error('[measurements] Medición no disponible', err);
  await alertDialog({
    title: 'Medición no disponible',
    message: err && err.message ? err.message : GONE_MESSAGE,
  });
}

// The measurement type is required: createMeasurement rejects a missing or
// unknown mode, so a measurement can never be created without a valid type.
export async function createMeasurementInProject(projectId, { mode, title } = {}) {
  const project = findProject(projectId);
  if (!project) throw new Error('El proyecto ya no existe.');
  const now = new Date().toISOString();
  const measurement = createMeasurement({
    mode,
    title: (title || '').trim() || defaultMeasurementTitle(mode),
    createdAt: now,
    updatedAt: now,
  });
  // Newest measurements are listed first.
  const savedProject = await saveProject({
    ...project,
    measurements: [measurement, ...project.measurements],
  });
  upsertProject(savedProject);
  return {
    savedProject,
    savedMeasurement: savedMeasurementOf(savedProject, measurement.id),
  };
}

// Opens the "Nueva medición" dialog. Returns the created pair or null.
export async function createMeasurementFlow(projectId) {
  let result = null;
  const done = await openCreateMeasurementDialog({
    onSubmit: async ({ mode, title }) => {
      result = await createMeasurementInProject(projectId, { mode, title });
    },
  });
  return done ? result : null;
}

// Dialog + creation + navigation to the new measurement's screen.
export async function createMeasurementAndOpen(projectId) {
  const result = await createMeasurementFlow(projectId);
  if (result && result.savedMeasurement) {
    navigate(measurementPath(projectId, result.savedMeasurement));
    return result;
  }
  return null;
}

export async function renameMeasurementFlow(projectId, measurementId) {
  let current;
  try {
    current = requireFresh(projectId, measurementId).measurement;
  } catch (err) {
    await notifyGone(err);
    return null;
  }
  let result = null;
  await promptDialog({
    title: 'Renombrar medición',
    label: 'Título de la medición',
    initialValue: current.title,
    confirmLabel: 'Guardar título',
    requiredMessage: 'Escribe un título para la medición.',
    onSubmit: async (title) => {
      const fresh = requireFresh(projectId, measurementId);
      const updated = createMeasurement({
        ...fresh.measurement,
        title,
        updatedAt: new Date().toISOString(),
      });
      const savedProject = await saveProject(withMeasurement(fresh.project, updated));
      upsertProject(savedProject);
      result = { savedProject, savedMeasurement: savedMeasurementOf(savedProject, measurementId) };
    },
  });
  return result;
}

export async function duplicateMeasurementFlow(projectId, measurementId) {
  try {
    const fresh = requireFresh(projectId, measurementId);
    const copy = duplicateMeasurement(
      fresh.measurement,
      fresh.project.measurements.map((item) => item.title),
    );
    const savedProject = await saveProject({
      ...fresh.project,
      measurements: [copy, ...fresh.project.measurements],
    });
    upsertProject(savedProject);
    return {
      savedProject,
      savedMeasurement: savedMeasurementOf(savedProject, copy.id),
    };
  } catch (err) {
    console.error('[measurements] No se pudo duplicar la medición', err);
    await alertDialog({
      title: 'No se pudo duplicar la medición',
      message: err && err.message ? err.message : 'Error inesperado.',
    });
    return null;
  }
}

// Asks for confirmation, then deletes the measurement. Returns { savedProject } or null.
export async function deleteMeasurementFlow(projectId, measurementId) {
  let current;
  try {
    current = requireFresh(projectId, measurementId);
  } catch (err) {
    await notifyGone(err);
    return null;
  }
  const { project, measurement } = current;
  const modeLabel = MODE_LABELS[measurement.mode] || measurement.mode;
  let result = null;
  await confirmDialog({
    title: 'Eliminar medición',
    message: `Se eliminará «${measurement.title}» (${modeLabel}) del proyecto «${project.name}». Esta acción no se puede deshacer.`,
    confirmLabel: 'Eliminar medición',
    onConfirm: async () => {
      const fresh = requireFresh(projectId, measurementId);
      const savedProject = await saveProject({
        ...fresh.project,
        measurements: fresh.project.measurements.filter((item) => item.id !== measurementId),
      });
      upsertProject(savedProject);
      result = { savedProject };
    },
  });
  return result;
}

function measurementActionItems({ onRename, onDuplicate, onDelete, onExportPdf = null }) {
  return [
    { id: 'rename', label: 'Renombrar', iconName: 'pencil', variant: 'ghost', onClick: onRename, tip: 'Renombrar — cambia el título de la medición.' },
    { id: 'duplicate', label: 'Duplicar', iconName: 'copy', variant: 'ghost', onClick: onDuplicate, tip: 'Duplicar — crea una copia de la medición con su mismo tipo, dibujo y configuración.' },
    onExportPdf ? { id: 'pdf', label: 'Exportar PDF', iconName: 'download', variant: 'ghost', onClick: onExportPdf, tip: 'Exportar PDF — abre la exportación PDF en 3 pasos (proyecto completo o una medición).' } : null,
    { id: 'delete', label: 'Eliminar', iconName: 'trash', variant: 'danger', onClick: onDelete, tip: 'Eliminar — borra la medición después de confirmar.' },
  ].filter(Boolean);
}

// Action bar shared by the note screen and the measurement list.
// Each button carries a short data-tip (subtle contextual help).
export function measurementActionsBar({ onRename, onDuplicate, onDelete, onExportPdf = null }) {
  const items = measurementActionItems({ onRename, onDuplicate, onDelete, onExportPdf });
  return el('div', { class: 'measurement-actions' },
    items.map((item) => {
      const node = button({
        label: item.label,
        variant: item.variant,
        onClick: item.onClick,
      });
      node.dataset.tip = item.tip;
      return node;
    }));
}

let actionsMenuSeq = 0;
const ACTIONS_VIEWPORT_MARGIN = 8;
const ACTIONS_MENU_GAP = 6;

// Overflow dropdown with the measurement actions (leading icon group of the
// 2D editor toolbar): an icon-only three-line (≡) button that opens Renombrar,
// Duplicar, Exportar PDF (when available) and Eliminar. Custom accessible menu
// (role="menu"/"menuitem", no native dialogs, no hover dependency): opens on
// click or ArrowDown/ArrowUp, closes on outside press, Escape, Tab, window
// resize/scroll, choosing an action or close(). The list uses fixed
// positioning clamped to the viewport so the horizontally scrollable toolbar
// never clips it nor pushes it off screen.
// Returns { element, open, close, isOpen }.
export function measurementActionsMenu({ onRename, onDuplicate, onDelete, onExportPdf = null }) {
  const items = measurementActionItems({ onRename, onDuplicate, onDelete, onExportPdf });
  actionsMenuSeq += 1;
  const menuId = `measurement-actions-menu-${actionsMenuSeq}`;
  let isOpen = false;

  const toggle = button({
    variant: 'secondary',
    iconName: 'menu',
    className: 'actions-menu__toggle',
    ariaLabel: 'Acciones',
  });
  toggle.dataset.tip = 'Acciones — renombrar, duplicar, exportar PDF o eliminar la medición.';
  toggle.setAttribute('aria-haspopup', 'menu');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', menuId);

  const itemNodes = items.map((item) => {
    const node = el('button', {
      type: 'button',
      class: `actions-menu__item actions-menu__item--${item.variant}`,
      role: 'menuitem',
      tabindex: '-1',
      'data-measurement-action': item.id,
      'data-tip': item.tip,
    }, icon(item.iconName, 20), el('span', { class: 'actions-menu__item-label' }, item.label));
    node.addEventListener('click', () => {
      close({ restoreFocus: true });
      if (typeof item.onClick === 'function') item.onClick();
    });
    return node;
  });

  const menu = el('div', {
    class: 'actions-menu__list',
    id: menuId,
    role: 'menu',
    'aria-label': 'Acciones de la medición',
    hidden: true,
  }, itemNodes);

  const wrapper = el('div', { class: 'actions-menu' }, toggle, menu);

  function focusItem(index) {
    const count = itemNodes.length;
    if (!count) return;
    itemNodes[((index % count) + count) % count].focus();
  }

  // Fixed positioning clamped to the viewport: opens below the toggle aligned
  // to its left edge, flips above when there is not enough room and stays
  // inside the margins.
  function positionMenu() {
    const rect = toggle.getBoundingClientRect();
    menu.style.top = '0px';
    menu.style.left = '0px';
    const box = menu.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let top = rect.bottom + ACTIONS_MENU_GAP;
    if (top + box.height > vh - ACTIONS_VIEWPORT_MARGIN) {
      top = Math.max(ACTIONS_VIEWPORT_MARGIN, rect.top - ACTIONS_MENU_GAP - box.height);
    }
    let left = rect.left;
    left = Math.min(left, vw - ACTIONS_VIEWPORT_MARGIN - box.width);
    left = Math.max(ACTIONS_VIEWPORT_MARGIN, left);
    menu.style.top = `${Math.round(top)}px`;
    menu.style.left = `${Math.round(left)}px`;
  }

  function onDocumentPointerDown(event) {
    if (!isOpen || wrapper.contains(event.target)) return;
    close({ restoreFocus: false });
  }

  function onDocumentKeyDown(event) {
    if (!isOpen) return;
    if (event.key === 'Escape') {
      // Close the menu only: keep Escape from also cancelling the editor draft.
      event.preventDefault();
      event.stopPropagation();
      close({ restoreFocus: true });
      return;
    }
    if (event.key === 'Tab') close({ restoreFocus: false });
  }

  function onViewportChange() {
    if (isOpen) close({ restoreFocus: false });
  }

  function open() {
    if (isOpen) return;
    isOpen = true;
    menu.hidden = false;
    positionMenu();
    toggle.setAttribute('aria-expanded', 'true');
    wrapper.classList.add('actions-menu--open');
    document.addEventListener('pointerdown', onDocumentPointerDown, true);
    document.addEventListener('keydown', onDocumentKeyDown);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
  }

  function close({ restoreFocus = false } = {}) {
    if (!isOpen) return;
    isOpen = false;
    menu.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    wrapper.classList.remove('actions-menu--open');
    document.removeEventListener('pointerdown', onDocumentPointerDown, true);
    document.removeEventListener('keydown', onDocumentKeyDown);
    window.removeEventListener('resize', onViewportChange);
    window.removeEventListener('scroll', onViewportChange, true);
    if (restoreFocus && toggle.isConnected) toggle.focus({ preventScroll: true });
  }

  toggle.addEventListener('click', () => {
    if (isOpen) close({ restoreFocus: false });
    else open();
  });

  toggle.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      open();
      focusItem(0);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      open();
      focusItem(itemNodes.length - 1);
    }
  });

  menu.addEventListener('keydown', (event) => {
    const currentIndex = itemNodes.indexOf(document.activeElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusItem(currentIndex + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      focusItem(currentIndex - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusItem(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusItem(itemNodes.length - 1);
    }
  });

  return {
    element: wrapper,
    open,
    close,
    isOpen: () => isOpen,
  };
}
