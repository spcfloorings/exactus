// Panel of the full-screen "Cálculos" screen with a three-panel layout:
//   - Left navigation rail: a compact vertical toolbar (~72 px wide; 68 px in
//     compact/portrait layout) where the calculator emblem and every button
//     share the same centered column axis (icon + short caption, >= 48 px
//     targets, subtle tips, active state, vertical scroll when height is not
//     enough). Order: calculator emblem (opens the "Cómo usar Cálculos"
//     instructions view), "Volver al proyecto" (project screen), "Dibujo" (2D
//     editor keeping the workspace state), "Cálculos", "Costos", a flexible
//     separator and, pinned at the bottom, "Materiales de Exactus" (sibling
//     /materials view of the catalog in the center panel). Active view is
//     marked with aria-current="page" and the accent style.
//   - Center panel: content of the active view, each with its own scroll:
//       * calculos (ui/calcs_tab.js): "Cálculos realizados" blocks or the
//         full-center detail view of one calculation with its bordered
//         materials table;
//       * costos (ui/costs_panel.js): participation in totals, read-only
//         material lines, subtotal and unpriced warning;
//       * instrucciones (ui/calcs_instructions.js): static usage instructions
//         (title, numbered steps and tips);
//       * materiales (ui/materials_screen.js): Materiales de Exactus catalog
//         (search, add/edit/hide/delete) without its own back header: the
//         rail is the only navigation.
//   - Right panel (~20%, only in the Cálculos view): contextual. In the block
//     list it hosts "Cálculos disponibles" (ui/calcs_available.js); with a
//     calculation detail open it hosts the selected material line's
//     configuration or a sober "select a material" empty state (the center
//     module renders that content through its sideElement host). In other
//     views the right panel is hidden and the center takes all the remaining
//     width.
// Compact/portrait layout (<= 1000 px, e.g. 800x1280): the rail narrows to
// 68 px, the center takes the rest and the right panel becomes a slide-over
// drawer opened by a clear toggle button at the top of the center (its label
// follows the context: "Cálculos disponibles" or "Configuración del
// material"); selecting a material row opens the drawer with the
// configuration and closing it (X, scrim or Escape) keeps the detail. No
// hover is required for any control.
// The active view is reported through onTabChange so the host mirrors it into
// the hash with replaceState (reload, Back and Forward keep working); rail
// links themselves are real anchors that push a history entry.

import { el, replaceContent } from '../core/dom.js';
import { button } from './components.js';
import { icon } from './icons.js';
import { createCalcsTab } from './calcs_tab.js';
import { createCostsTab } from './costs_panel.js';
import { createInstructionsView } from './calcs_instructions.js';
import { createMaterialsCatalogPanel } from './materials_screen.js';
import {
  measurementCalcsPath,
  measurementMaterialsPath,
  measurementPath,
} from './measurement_actions.js';

export const CALCS_TABS = Object.freeze([
  Object.freeze({
    id: 'calculos',
    label: 'Cálculos',
    iconName: 'list',
    tip: 'Cálculos — consulta los cálculos realizados con su valor, desglose y materiales, y agrega los disponibles desde el panel derecho.',
  }),
  Object.freeze({
    id: 'costos',
    label: 'Costos',
    iconName: 'costs',
    tip: 'Costos — subtotal de materiales, aviso de líneas sin cotizar e «Incluir en totales» de la medición.',
  }),
  Object.freeze({
    id: 'instrucciones',
    label: 'Instrucciones',
    iconName: 'calculator',
    tip: 'Instrucciones de uso — cómo usar la pantalla Cálculos: disponibles y realizados, materiales, costos y totales.',
  }),
]);

// View opened by "Hacer cálculos" when no view is requested yet.
export const DEFAULT_CALCS_TAB = 'calculos';

// Views the panel can render. "materiales" is reached through the sibling
// /materials route (rail button "Materiales de Exactus") and is not a /calcs tab.
const PANEL_VIEWS = Object.freeze(['calculos', 'costos', 'instrucciones', 'materiales']);

const VIEW_LABELS = Object.freeze({
  calculos: 'Cálculos realizados',
  costos: 'Costos',
  instrucciones: 'Cómo usar Cálculos',
  materiales: 'Materiales de Exactus',
});

const SIDE_LABELS = Object.freeze({
  available: 'Cálculos disponibles',
  config: 'Configuración del material',
  empty: 'Configuración del material',
});

const MATERIALS_TIP = 'Materiales de Exactus — catálogo global de preconfiguraciones (nombre, unidad, precio, configuración y cálculos a los que aplica); se comparte entre todos los proyectos.';

export function isCalcsTab(tabId) {
  return CALCS_TABS.some((tab) => tab.id === tabId);
}

function isPanelView(viewId) {
  return PANEL_VIEWS.includes(viewId);
}

function isCompactLayout() {
  try {
    return window.matchMedia('(max-width: 1000px)').matches;
  } catch (err) {
    return window.innerWidth <= 1000;
  }
}

export function createCalcsPanel({
  measurement,
  project = null,
  editor = null,
  onTabChange = null,
  onOpenMaterials = null,
  initialTab = DEFAULT_CALCS_TAB,
} = {}) {
  let activeView = isPanelView(initialTab) ? initialTab : DEFAULT_CALCS_TAB;
  let calcsTab = null;
  let costsTab = null;
  let instructions = null;
  let materialsPanel = null;
  let sideOpen = false;
  // Context of the right panel reported by the Cálculos view:
  // view 'list' | 'detail', hasSelection and calcLabel.
  let sideContext = { view: 'list', hasSelection: false, calcLabel: null };

  const hasContext = Boolean(project && measurement);
  const projectHref = hasContext ? `#/project/${project.id}` : '#/projects';
  const editorHref = hasContext ? `#${measurementPath(project.id, measurement)}` : '#/projects';
  const calcsHref = hasContext ? `#${measurementCalcsPath(project.id, measurement.id, 'calculos')}` : '#/projects';
  const costsHref = hasContext ? `#${measurementCalcsPath(project.id, measurement.id, 'costos')}` : '#/projects';
  const instructionsHref = hasContext ? `#${measurementCalcsPath(project.id, measurement.id, 'instrucciones')}` : '#/projects';
  const materialsHref = hasContext ? `#${measurementMaterialsPath(project.id, measurement.id)}` : '#/projects';

  // --- Left navigation rail ------------------------------------------------------------

  const emblem = el('a', {
    class: 'calcs-rail__emblem',
    href: instructionsHref,
    'aria-label': 'Instrucciones de uso de Cálculos',
    'data-rail-action': 'instructions',
    'data-tip': 'Instrucciones de uso — cómo usar la pantalla Cálculos.',
  }, icon('calculator', 24));

  const railItems = new Map();

  function railLink({ view = null, label, iconName, href, tip, action = null }) {
    const node = el('a', {
      class: 'calcs-rail__item',
      href,
      'data-rail-view': view,
      'data-rail-action': action,
      'data-tip': tip,
    },
    icon(iconName, 22),
    el('span', { class: 'calcs-rail__label' }, label));
    if (view) railItems.set(view, node);
    return node;
  }

  const backLink = railLink({
    label: 'Volver al proyecto',
    iconName: 'arrow-left',
    href: projectHref,
    action: 'back',
    tip: 'Volver al proyecto — regresa a la pantalla del proyecto (el dibujo y el estado de la medición se conservan).',
  });

  const drawLink = railLink({
    label: 'Dibujo',
    iconName: 'draw',
    href: editorHref,
    action: 'draw',
    tip: 'Dibujo — abre el editor 2D con el mismo plano, herramientas, vista y estado.',
  });

  const calcsLink = railLink({
    view: 'calculos',
    label: 'Cálculos',
    iconName: 'list',
    href: calcsHref,
    tip: 'Cálculos — lista los cálculos realizados con su valor, desglose y materiales.',
  });

  const costsLink = railLink({
    view: 'costos',
    label: 'Costos',
    iconName: 'costs',
    href: costsHref,
    tip: 'Costos — subtotal de materiales, aviso de líneas sin cotizar e «Incluir en totales».',
  });

  const railSpacer = el('div', { class: 'calcs-rail__spacer', 'aria-hidden': 'true' });

  const materialsLink = railLink({
    view: 'materiales',
    label: 'Materiales de Exactus',
    iconName: 'tag',
    href: materialsHref,
    tip: MATERIALS_TIP,
  });

  const rail = el('nav', {
    class: 'calcs-rail',
    'aria-label': 'Navegación de Cálculos',
    'data-calcs-rail': '',
  },
  emblem,
  el('div', { class: 'calcs-rail__nav' },
    backLink,
    drawLink,
    calcsLink,
    costsLink,
    railSpacer,
    materialsLink));

  // --- Center panel --------------------------------------------------------------------

  function applySideState() {
    layout.classList.toggle('calcs-layout--side-open', sideOpen);
    toggleBtn.setAttribute('aria-expanded', sideOpen ? 'true' : 'false');
  }

  function closeSide({ focusToggle = false } = {}) {
    if (!sideOpen) return;
    sideOpen = false;
    applySideState();
    if (focusToggle && toggleBtn.isConnected) toggleBtn.focus({ preventScroll: true });
  }

  // Opens/closes the compact drawer. Opening focuses the available search in
  // the list context, or the given focusTarget (close button) in the detail
  // context; focus is never moved just for opening by a row selection.
  function setSideOpen(next, { focusTarget = null } = {}) {
    sideOpen = Boolean(next);
    applySideState();
    if (!sideOpen) return;
    if (sideContext.view === 'list') {
      const tab = ensureCalcsTab();
      if (tab && typeof tab.focusAvailableSearch === 'function') tab.focusAvailableSearch();
    } else if (focusTarget && focusTarget.isConnected) {
      try {
        focusTarget.focus({ preventScroll: true });
      } catch (err) {
        focusTarget.focus();
      }
    }
  }

  const toggleBtn = button({
    label: 'Cálculos disponibles',
    iconName: 'list',
    iconAfter: 'chevron-down',
    variant: 'secondary',
    className: 'calcs-center__toggle',
    onClick: () => setSideOpen(!sideOpen, { focusTarget: sideClose }),
  });
  const toggleLabel = toggleBtn.querySelector('.btn__label');
  toggleBtn.dataset.calcsSideToggle = 'true';
  toggleBtn.setAttribute('aria-expanded', 'false');
  toggleBtn.setAttribute('aria-controls', 'calcs-side');
  toggleBtn.dataset.tip = 'Cálculos disponibles — abre la lista de cálculos que se pueden agregar con el plano actual.';

  const centerBar = el('div', { class: 'calcs-center__bar' }, toggleBtn);
  const centerBody = el('div', {
    class: 'calcs-center__body',
    id: 'calcs-panel-body',
    role: 'region',
    tabindex: '0',
    'aria-label': VIEW_LABELS[activeView],
  });
  const center = el('div', { class: 'calcs-center' }, centerBar, centerBody);

  // --- Right panel (contextual: available list / line configuration) -------------------

  const sideClose = button({
    iconName: 'x',
    variant: 'ghost',
    className: 'calcs-side__close',
    ariaLabel: 'Cerrar cálculos disponibles',
    onClick: () => closeSide({ focusToggle: true }),
  });
  sideClose.dataset.calcsSideClose = 'true';
  sideClose.dataset.tip = 'Cerrar — oculta la lista de cálculos disponibles.';

  const sideScroll = el('div', {
    class: 'calcs-side__scroll',
    id: 'calcs-side-body',
  });

  const side = el('aside', {
    class: 'calcs-side',
    id: 'calcs-side',
    'aria-label': 'Cálculos disponibles',
    'data-calcs-side': '',
  },
  el('div', { class: 'calcs-side__mobile-head' }, sideClose),
  sideScroll);

  const scrim = el('div', {
    class: 'calcs-scrim',
    'data-calcs-scrim': '',
    'aria-hidden': 'true',
    on: { click: () => closeSide({ focusToggle: true }) },
  });

  const layout = el('div', {
    class: 'calcs-layout',
    'data-calcs-layout': '',
    'data-calcs-view': activeView,
    on: {
      keydown: (event) => {
        if (event.key === 'Escape' && sideOpen) {
          event.preventDefault();
          event.stopPropagation();
          closeSide({ focusToggle: true });
        }
      },
    },
  }, rail, center, side, scrim);

  // Reflects the context reported by the Cálculos view on the right panel,
  // its close button and the compact toggle button.
  function applySideContext(context) {
    const next = context && typeof context === 'object' ? context : { view: 'list', hasSelection: false };
    const previousView = sideContext.view;
    sideContext = {
      view: next.view === 'detail' ? 'detail' : 'list',
      hasSelection: Boolean(next.hasSelection),
      calcLabel: next.calcLabel || null,
    };
    const isDetail = sideContext.view === 'detail';
    const mode = isDetail ? (sideContext.hasSelection ? 'config' : 'empty') : 'available';
    const sideLabel = SIDE_LABELS[mode];
    side.setAttribute('aria-label', sideLabel);
    layout.setAttribute('data-calcs-side-context', mode);
    toggleBtn.dataset.calcsSideMode = mode;

    const labelText = isDetail ? 'Configuración del material' : 'Cálculos disponibles';
    if (toggleLabel.textContent !== labelText) toggleLabel.textContent = labelText;
    toggleBtn.dataset.tip = isDetail
      ? 'Configuración del material — abre el panel con la configuración del material seleccionado en la tabla.'
      : 'Cálculos disponibles — abre la lista de cálculos que se pueden agregar con el plano actual.';

    // Swap the leading icon between list (available) and sliders (config).
    const iconName = isDetail ? 'sliders' : 'list';
    const oldIcon = toggleBtn.querySelector('.icon');
    if (oldIcon && oldIcon.dataset.calcsToggleIcon !== iconName) {
      const fresh = icon(iconName, 20);
      fresh.dataset.calcsToggleIcon = iconName;
      toggleBtn.replaceChild(fresh, oldIcon);
    }

    sideClose.setAttribute('aria-label', isDetail ? 'Cerrar configuración del material' : 'Cerrar cálculos disponibles');
    sideClose.dataset.tip = isDetail
      ? 'Cerrar — oculta la configuración del material; el detalle del cálculo se mantiene.'
      : 'Cerrar — oculta la lista de cálculos disponibles.';

    // Leaving the detail view clears any drawer focus assumption.
    if (previousView !== sideContext.view && !isDetail && sideOpen && isCompactLayout()) {
      closeSide({ focusToggle: false });
    }
  }

  // Selecting a material row in the detail table opens the drawer with its
  // configuration in compact/portrait layout; in horizontal the side panel is
  // already visible and the selection just updates its content.
  function openSideFromSelection() {
    if (activeView !== 'calculos') return;
    if (!isCompactLayout()) return;
    if (sideOpen) return;
    setSideOpen(true, { focusTarget: sideClose });
  }

  // --- Content instances ---------------------------------------------------------------

  function ensureCalcsTab() {
    if (!calcsTab) {
      calcsTab = createCalcsTab({
        measurement,
        project,
        editor,
        onOpenMaterials: typeof onOpenMaterials === 'function' ? onOpenMaterials : null,
        onSideContext: (context) => { applySideContext(context); },
        onRequestSideOpen: () => { openSideFromSelection(); },
      });
      replaceContent(sideScroll, calcsTab.sideElement);
    }
    return calcsTab;
  }

  function ensureCostsTab() {
    if (!costsTab) {
      costsTab = createCostsTab({
        measurement,
        project,
        editor,
        onGoToCalcs: () => selectTab('calculos'),
      });
    }
    return costsTab;
  }

  function ensureInstructions() {
    if (!instructions) instructions = createInstructionsView();
    return instructions;
  }

  function ensureMaterialsPanel() {
    if (!materialsPanel) materialsPanel = createMaterialsCatalogPanel({ project });
    return materialsPanel;
  }

  function renderBody(view) {
    if (view === 'calculos') {
      const instance = ensureCalcsTab();
      replaceContent(centerBody, instance.element);
      instance.update();
      return;
    }
    if (view === 'costos') {
      const instance = ensureCostsTab();
      replaceContent(centerBody, instance.element);
      instance.update();
      return;
    }
    if (view === 'instrucciones') {
      replaceContent(centerBody, ensureInstructions().element);
      return;
    }
    const instance = ensureMaterialsPanel();
    replaceContent(centerBody, instance.element);
    if (typeof instance.activate === 'function') instance.activate();
  }

  // Selects a view (unknown ids fall back to the default). silent skips the
  // onTabChange notification (used for the initial render).
  function selectTab(viewId, { focus = false, silent = false } = {}) {
    const nextView = isPanelView(viewId) ? viewId : DEFAULT_CALCS_TAB;
    const changed = nextView !== activeView;
    activeView = nextView;
    layout.setAttribute('data-calcs-view', nextView);
    layout.classList.toggle('calcs-layout--side', nextView === 'calculos');
    side.hidden = nextView !== 'calculos';
    centerBody.setAttribute('aria-label', VIEW_LABELS[nextView] || 'Cálculos');

    for (const [view, node] of railItems) {
      const selected = view === activeView;
      node.classList.toggle('calcs-rail__item--active', selected);
      if (selected) node.setAttribute('aria-current', 'page');
      else node.removeAttribute('aria-current');
      if (selected && focus) node.focus();
    }
    const instructionsActive = activeView === 'instrucciones';
    emblem.classList.toggle('calcs-rail__emblem--active', instructionsActive);
    if (instructionsActive) emblem.setAttribute('aria-current', 'page');
    else emblem.removeAttribute('aria-current');

    closeSide({ focusToggle: false });
    if (changed) centerBody.scrollTop = 0;
    renderBody(nextView);
    if (!silent && typeof onTabChange === 'function') onTabChange(nextView);
  }

  selectTab(activeView, { silent: true });

  // Refreshes the active view when the editor state changes (drawing commits,
  // undo/redo, handles, Editar dialog, calculation or line edits): figures
  // and line quantities are re-evaluated live from the model. The Cálculos
  // view refreshes its center (blocks or detail table) and the right panel
  // (available list or selected line configuration).
  function update() {
    if (activeView === 'calculos' && calcsTab) calcsTab.update();
    if (activeView === 'costos' && costsTab) costsTab.update();
  }

  // Kept for the editor bridge (no pending inspector edits anymore).
  function flushPending() {}

  return {
    element: layout,
    update,
    flushPending,
    selectTab: (viewId, options) => selectTab(viewId, options),
    getActiveTab: () => activeView,
  };
}
