// View and history toolbar of the 2D editor (Phases 2.2-2.4): horizontal bar
// of icon-only buttons (aria-label + subtle data-tip) above the canvas that
// builds the Mover vista / zoom / fit / reset group, the grid / step / snap /
// ortho group and the Deshacer / Rehacer history group, and wires its buttons
// to the viewport, the snap/ortho preferences in state.js and the callbacks
// supplied by the editor. setLeading(nodes) mounts an optional leading group
// with the screen-level navigation/actions controls (Volver, Hacer cálculos,
// Acciones ≡) so everything shares one single toolbar with the same group
// separators. Purely DOM + view state: it never touches the drawing model,
// storage or the undo history itself (the editor owns those).

import { el, replaceContent } from '../core/dom.js';
import { getState, setState } from '../core/state.js';
import { formatLength, metersToFeet } from '../core/units.js';
import { GRID_STEP_OPTIONS_FT } from './viewport.js';
import { icon } from '../ui/icons.js';

export const VIEW_TIPS = Object.freeze({
  pan: 'Mover vista — arrastra para desplazar el plano y pellizca para ampliar; con una herramienta activa, úsalo para pasear por el plano.',
  zoomOut: 'Alejar — reduce el zoom de la vista. También puedes pellizcar con dos dedos o usar la rueda.',
  zoomIn: 'Acercar — aumenta el zoom de la vista. También puedes pellizcar con dos dedos o usar la rueda.',
  fit: 'Ajustar al dibujo — encuadra todo el contenido del plano en la pantalla.',
  reset: 'Restablecer vista — vuelve al zoom inicial con el origen centrado.',
  grid: 'Grilla — muestra u oculta la cuadrícula del lienzo.',
  gridStep: 'Paso de grilla — separación entre las líneas de la cuadrícula.',
  snap: 'Ajustar a grilla — los puntos del dibujo se alinean a la grilla.',
  ortho: 'Bloqueo ortogonal — las líneas se trazan solo en horizontal o vertical.',
  undo: 'Deshacer — revierte el último cambio del dibujo (Ctrl+Z).',
  redo: 'Rehacer — vuelve a aplicar el cambio deshecho (Ctrl+Y o Ctrl+Shift+Z).',
});

// Decimal places per imperial step so formatLength shows every step of the
// ladder (1/16" .. 10') readable and distinct in ft_frac (ft_in_frac and in
// print exact fractions and ignore decimals). Aligned with GRID_STEP_OPTIONS_FT.
const IMPERIAL_STEP_DECIMALS = Object.freeze([4, 4, 4, 4, 4, 4, 2, 1, 0, 0, 0, 0, 0]);

// Metric step ladder (m) with the decimals needed to keep 1 mm .. 3 m readable
// and distinct in the 'm' system. Values are converted to ft for storage.
const METRIC_STEP_OPTIONS = Object.freeze([
  { meters: 0.001, decimals: 3 },
  { meters: 0.002, decimals: 3 },
  { meters: 0.005, decimals: 3 },
  { meters: 0.01, decimals: 2 },
  { meters: 0.02, decimals: 2 },
  { meters: 0.05, decimals: 2 },
  { meters: 0.1, decimals: 2 },
  { meters: 0.25, decimals: 2 },
  { meters: 0.5, decimals: 2 },
  { meters: 1, decimals: 0 },
  { meters: 2, decimals: 0 },
  { meters: 3, decimals: 0 },
]);

// Grid step choices in the project's active unit system (ft stored in value).
// Imperial systems share the 1/16" .. 10' ladder (default 1'); the metric
// system uses the 1 mm .. 3 m ladder (default 1 m). The chosen step is a
// drawing scale only: it is not persisted and does not depend on zoom.
export function gridStepOptions(unitSystem) {
  if (unitSystem === 'm') {
    return METRIC_STEP_OPTIONS.map(({ meters, decimals }) => {
      const feet = metersToFeet(meters);
      return { ft: feet, label: formatLength(feet, unitSystem, { decimals }), isDefault: meters === 1 };
    });
  }
  return GRID_STEP_OPTIONS_FT.map((feet, index) => ({
    ft: feet,
    label: formatLength(feet, unitSystem, { decimals: IMPERIAL_STEP_DECIMALS[index] }),
    isDefault: feet === 1,
  }));
}

export function defaultGridStepFor(options) {
  const preferred = options.find((option) => option.isDefault);
  return preferred ? preferred.ft : (options[0] ? options[0].ft : 1);
}

function makeViewButton({ action, iconName, label, tip, pressed = null }) {
  const props = {
    type: 'button',
    class: 'view-btn',
    'aria-label': label,
    'data-tip': tip,
    'data-view-action': action,
  };
  if (pressed !== null) props['aria-pressed'] = pressed ? 'true' : 'false';
  return el('button', props, icon(iconName, 20));
}

function makeHistoryButton(action, iconName, label, tip) {
  return el('button', {
    type: 'button',
    class: 'view-btn',
    'aria-label': label,
    'data-tip': tip,
    'data-history-action': action,
    disabled: true,
  }, icon(iconName, 20));
}

// Callbacks: onPan() toggles "Mover vista", onUndo()/onRedo() step the
// history, onFit() frames the drawing content. Returns the toolbar element
// plus the small API used by the editor to reflect state (pan pressed,
// history availability, grid/snap/ortho toggles).
export function createEditorViewBar({
  viewport,
  unitSystem,
  stepOptions,
  initialStep,
  onPan = () => {},
  onUndo = () => {},
  onRedo = () => {},
  onFit = () => {},
}) {
  const options = Array.isArray(stepOptions) ? stepOptions : gridStepOptions(unitSystem);
  const panBtn = el('button', {
    type: 'button',
    class: 'view-btn',
    'aria-label': 'Mover vista',
    'aria-pressed': 'false',
    'data-tip': VIEW_TIPS.pan,
    'data-view-action': 'pan',
  }, icon('move', 20));

  const zoomOutBtn = makeViewButton({ action: 'zoom-out', iconName: 'zoom-out', label: 'Alejar', tip: VIEW_TIPS.zoomOut });
  const zoomInBtn = makeViewButton({ action: 'zoom-in', iconName: 'zoom-in', label: 'Acercar', tip: VIEW_TIPS.zoomIn });
  const fitBtn = makeViewButton({ action: 'fit', iconName: 'fit', label: 'Ajustar al dibujo', tip: VIEW_TIPS.fit });
  const resetBtn = makeViewButton({ action: 'reset', iconName: 'home', label: 'Restablecer vista', tip: VIEW_TIPS.reset });
  const gridBtn = makeViewButton({ action: 'grid', iconName: 'grid', label: 'Grilla', tip: VIEW_TIPS.grid, pressed: true });
  const snapBtn = makeViewButton({ action: 'snap', iconName: 'snap', label: 'Ajustar a grilla', tip: VIEW_TIPS.snap, pressed: true });
  const orthoBtn = makeViewButton({ action: 'ortho', iconName: 'ortho', label: 'Bloqueo ortogonal', tip: VIEW_TIPS.ortho, pressed: false });
  const undoBtn = makeHistoryButton('undo', 'undo', 'Deshacer', VIEW_TIPS.undo);
  const redoBtn = makeHistoryButton('redo', 'redo', 'Rehacer', VIEW_TIPS.redo);

  const gridSelect = el('select', {
    class: 'view-select',
    'aria-label': 'Paso de la grilla',
    'data-tip': VIEW_TIPS.gridStep,
    value: String(initialStep),
  }, options.map((option) => el('option', { value: String(option.ft) }, option.label)));

  const element = el('div', {
    class: 'view-bar',
    role: 'toolbar',
    'aria-label': 'Barra de herramientas del editor',
  },
  el('div', { class: 'view-group' }, panBtn, zoomOutBtn, zoomInBtn, fitBtn, resetBtn),
  el('div', { class: 'view-group' }, gridBtn, gridSelect, snapBtn, orthoBtn),
  el('div', { class: 'view-group view-group--history', role: 'group', 'aria-label': 'Historial de cambios' }, undoBtn, redoBtn));

  // Leading group owned by the screen (navigation and measurement actions).
  // It only lives in the DOM while it has content, so the next group never
  // shows an orphan separator when no leading controls are mounted.
  let leadingGroup = null;

  function setLeading(nodes) {
    const list = (Array.isArray(nodes) ? nodes : [nodes]).filter(Boolean);
    if (!list.length) {
      if (leadingGroup) {
        leadingGroup.remove();
        leadingGroup = null;
      }
      return;
    }
    if (!leadingGroup) {
      leadingGroup = el('div', {
        class: 'view-group view-group--leading',
        role: 'group',
        'aria-label': 'Navegación y acciones de la medición',
      });
    }
    replaceContent(leadingGroup, list);
    element.insertBefore(leadingGroup, element.firstChild);
  }

  function syncToggles() {
    const current = getState();
    gridBtn.setAttribute('aria-pressed', viewport.getGrid().visible ? 'true' : 'false');
    snapBtn.setAttribute('aria-pressed', current.snapGrid ? 'true' : 'false');
    orthoBtn.setAttribute('aria-pressed', current.orthoLock ? 'true' : 'false');
  }

  function setHistoryState(canUndo, canRedo) {
    undoBtn.disabled = !canUndo;
    redoBtn.disabled = !canRedo;
  }

  function setPanPressed(active) {
    panBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  panBtn.addEventListener('click', () => onPan());
  undoBtn.addEventListener('click', () => onUndo());
  redoBtn.addEventListener('click', () => onRedo());
  zoomInBtn.addEventListener('click', () => viewport.zoomIn());
  zoomOutBtn.addEventListener('click', () => viewport.zoomOut());
  fitBtn.addEventListener('click', () => onFit());
  resetBtn.addEventListener('click', () => viewport.resetView());
  gridBtn.addEventListener('click', () => {
    viewport.toggleGrid();
    syncToggles();
  });
  gridSelect.addEventListener('change', () => {
    viewport.setGridStep(Number(gridSelect.value));
  });
  snapBtn.addEventListener('click', () => {
    setState({ snapGrid: !getState().snapGrid });
    syncToggles();
  });
  orthoBtn.addEventListener('click', () => {
    setState({ orthoLock: !getState().orthoLock });
    syncToggles();
  });

  syncToggles();
  return { element, syncToggles, setHistoryState, setPanPressed, setLeading };
}
