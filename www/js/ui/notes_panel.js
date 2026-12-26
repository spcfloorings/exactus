// Full-screen "Notas y Cálculo" panel (replaces the old note editor layout)
// with the same compact rail + center + contextual right panel as the Cálculos
// screen (css/screens/calcs.css): Volver al proyecto, Nota, Cálculos, Costos,
// Instrucciones and Materiales de Exactus (plus the note emblem that opens
// the instructions). The active view comes from the route
// (#/project/<pid>/note/<mid>[/<view>]): nota | calculos | costos |
// instrucciones | materiales. Center content per view:
//   - nota: note block (autosave editor built by ui/note_editor.js) + "Cálculo";
//   - calculos: manual calculations blocks/detail (ui/manual_calcs_tab.js)
//     with the contextual right panel (info, material line configuration);
//   - costos: shared Costos tab (ui/costs_panel.js) for the note;
//   - instrucciones: brief usage instructions (ui/note_instructions.js);
//   - materiales: shared Materiales de Exactus catalog.
// Compact/portrait (<= 1000 px): right panel becomes a slide-over drawer.

import { el, replaceContent } from '../core/dom.js';
import { navigate } from '../core/router.js';
import { formatDateTime } from '../core/format.js';
import { button } from './components.js';
import { icon } from './icons.js';
import { measurementActionsBar, measurementNotePath } from './measurement_actions.js';
import { createManualCalcsTab } from './manual_calcs_tab.js';
import { createCostsTab } from './costs_panel.js';
import { createNoteInstructionsView } from './note_instructions.js';
import { createMaterialsCatalogPanel } from './materials_screen.js';

export const NOTE_TAB_IDS = Object.freeze(['nota', 'calculos', 'costos', 'instrucciones', 'materiales']);

export const NOTE_TAB_LABELS = Object.freeze({
  nota: 'Nota',
  calculos: 'Cálculos',
  costos: 'Costos',
  instrucciones: 'Instrucciones',
  materiales: 'Materiales de Exactus',
});

const VIEW_LABELS = Object.freeze({
  nota: 'Nota',
  calculos: 'Cálculos manuales',
  costos: 'Costos',
  instrucciones: 'Cómo usar Notas y Cálculo',
  materiales: 'Materiales de Exactus',
});

const SIDE_LABELS = Object.freeze({
  info: 'Cálculos manuales',
  config: 'Configuración del material',
  empty: 'Configuración del material',
});

const MATERIALS_TIP = 'Materiales de Exactus — catálogo global de preconfiguraciones (nombre, unidad, precio, configuración y cálculos a los que aplica); se comparte entre todos los proyectos.';

export function resolveNoteTab(tab) {
  return typeof tab === 'string' && NOTE_TAB_IDS.includes(tab) ? tab : 'nota';
}

export function isNoteTab(tab) {
  return typeof tab === 'string' && NOTE_TAB_IDS.includes(tab);
}

function isCompactLayout() {
  try {
    return window.matchMedia('(max-width: 1000px)').matches;
  } catch (err) {
    return window.innerWidth <= 1000;
  }
}

export function createNotesPanel({
  project,
  measurement,
  tab = 'nota',
  store,
  unitSystem,
  noteEditor,
  noteActions = null,
  onMeasure = null,
  onOpenMaterials = null,
} = {}) {
  const activeView = resolveNoteTab(tab);
  const projectId = project.id;
  const measurementId = measurement.id;
  let sideOpen = false;
  let sideContext = { view: 'list', hasSelection: false, calcLabel: null };
  let manualTab = null;
  let costsTab = null;
  let instructions = null;
  let materialsPanel = null;
  let noteView = null;
  let noteTitleNode = null;
  let noteSubtitleNode = null;

  const hrefFor = (view) => `#${measurementNotePath(projectId, measurementId, view)}`;

  // --- Left navigation rail ------------------------------------------------------------

  const emblem = el('a', {
    class: 'calcs-rail__emblem',
    href: hrefFor('instrucciones'),
    'aria-label': 'Instrucciones de uso de Notas y Cálculo',
    'data-rail-action': 'instructions',
    'data-tip': 'Instrucciones de uso — cómo usar la pantalla Notas y Cálculo.',
  }, icon('note', 24));

  const railItems = new Map();

  function railLink({ view = null, label, iconName, href, tip, action = null }) {
    const node = el('a', {
      class: 'calcs-rail__item',
      href,
      'data-rail-view': view,
      'data-note-rail-view': view,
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
    href: `#/project/${projectId}`,
    action: 'back',
    tip: 'Volver al proyecto — regresa a la pantalla del proyecto (la nota y sus cálculos se guardan antes de salir).',
  });
  const noteLink = railLink({
    view: 'nota',
    label: 'Nota',
    iconName: 'note',
    href: hrefFor('nota'),
    tip: 'Nota — escribe las notas de la visita y usa «Cálculo» para crear cálculos manuales.',
  });
  const calcsLink = railLink({
    view: 'calculos',
    label: 'Cálculos',
    iconName: 'list',
    href: hrefFor('calculos'),
    tip: 'Cálculos — bloques de cálculos manuales con su total, magnitud, desglose, materiales y edición.',
  });
  const costsLink = railLink({
    view: 'costos',
    label: 'Costos',
    iconName: 'costs',
    href: hrefFor('costos'),
    tip: 'Costos — subtotal de materiales, aviso de líneas sin cotizar e «Incluir en totales» de la nota.',
  });
  const instructionsLink = railLink({
    view: 'instrucciones',
    label: 'Instrucciones',
    iconName: 'info',
    href: hrefFor('instrucciones'),
    tip: 'Instrucciones — guía breve de Notas y Cálculo: Cálculo, materiales por magnitud y costos.',
  });
  const railSpacer = el('div', { class: 'calcs-rail__spacer', 'aria-hidden': 'true' });
  const materialsLink = railLink({
    view: 'materiales',
    label: 'Materiales de Exactus',
    iconName: 'tag',
    href: hrefFor('materiales'),
    tip: MATERIALS_TIP,
  });

  const rail = el('nav', {
    class: 'calcs-rail',
    'aria-label': 'Navegación de Notas y Cálculo',
    'data-notes-rail': '',
  },
  emblem,
  el('div', { class: 'calcs-rail__nav' },
    backLink,
    noteLink,
    calcsLink,
    costsLink,
    instructionsLink,
    railSpacer,
    materialsLink));

  for (const [view, node] of railItems) {
    const selected = view === activeView;
    node.classList.toggle('calcs-rail__item--active', selected);
    if (selected) node.setAttribute('aria-current', 'page');
  }
  const instructionsActive = activeView === 'instrucciones';
  emblem.classList.toggle('calcs-rail__emblem--active', instructionsActive);
  if (instructionsActive) emblem.setAttribute('aria-current', 'page');

  // --- Center panel --------------------------------------------------------------------

  const centerBody = el('div', {
    class: 'calcs-center__body',
    id: 'note-panel-body',
    role: 'region',
    tabindex: '0',
    'aria-label': VIEW_LABELS[activeView] || 'Notas y Cálculo',
  });
  const centerBar = el('div', { class: 'calcs-center__bar' });
  const center = el('div', { class: 'calcs-center' }, centerBar, centerBody);

  // --- Right panel (contextual only in the Cálculos view) ------------------------------

  const sideClose = button({
    iconName: 'x',
    variant: 'ghost',
    className: 'calcs-side__close',
    ariaLabel: 'Cerrar panel de cálculos manuales',
    onClick: () => closeSide({ focusToggle: true }),
  });
  sideClose.dataset.notesSideClose = 'true';

  const toggleBtn = button({
    label: 'Cálculos manuales',
    iconName: 'list',
    iconAfter: 'chevron-down',
    variant: 'secondary',
    className: 'calcs-center__toggle',
    onClick: () => setSideOpen(!sideOpen, { focusTarget: sideClose }),
  });
  const toggleLabel = toggleBtn.querySelector('.btn__label');
  toggleBtn.dataset.notesSideToggle = 'true';
  toggleBtn.setAttribute('aria-expanded', 'false');
  toggleBtn.setAttribute('aria-controls', 'note-side');
  toggleBtn.dataset.tip = 'Cálculos manuales — abre el panel de información de la pestaña Cálculos.';
  centerBar.appendChild(toggleBtn);

  const sideScroll = el('div', { class: 'calcs-side__scroll', id: 'note-side-body' });
  const side = el('aside', {
    class: 'calcs-side',
    id: 'note-side',
    'aria-label': 'Cálculos manuales',
    'data-notes-side': '',
  },
  el('div', { class: 'calcs-side__mobile-head' }, sideClose),
  sideScroll);
  side.hidden = activeView !== 'calculos';

  const scrim = el('div', {
    class: 'calcs-scrim',
    'data-notes-scrim': '',
    'aria-hidden': 'true',
    on: { click: () => closeSide({ focusToggle: true }) },
  });

  const layout = el('div', {
    class: activeView === 'calculos' ? 'calcs-layout calcs-layout--side notes-layout' : 'calcs-layout notes-layout',
    'data-notes-layout': '',
    'data-notes-view': activeView,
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

  function applySideState() {
    layout.classList.toggle('calcs-layout--side-open', sideOpen);
    toggleBtn.setAttribute('aria-expanded', sideOpen ? 'true' : 'false');
  }

  function focusNode(node) {
    if (!node || !node.isConnected || typeof node.focus !== 'function') return;
    try {
      node.focus({ preventScroll: true });
    } catch (err) {
      node.focus();
    }
  }

  function closeSide({ focusToggle = false } = {}) {
    if (!sideOpen) return;
    sideOpen = false;
    applySideState();
    if (focusToggle && toggleBtn.isConnected) focusNode(toggleBtn);
  }

  function setSideOpen(next, { focusTarget = null } = {}) {
    sideOpen = Boolean(next);
    applySideState();
    if (!sideOpen) return;
    if (focusTarget && focusTarget.isConnected) focusNode(focusTarget);
  }

  function applySideContext(context) {
    const next = context && typeof context === 'object' ? context : { view: 'list', hasSelection: false };
    const previousView = sideContext.view;
    sideContext = {
      view: next.view === 'detail' ? 'detail' : 'list',
      hasSelection: Boolean(next.hasSelection),
      calcLabel: next.calcLabel || null,
    };
    const isDetail = sideContext.view === 'detail';
    const mode = isDetail ? (sideContext.hasSelection ? 'config' : 'empty') : 'info';
    const sideLabel = SIDE_LABELS[mode];
    side.setAttribute('aria-label', sideLabel);
    layout.setAttribute('data-notes-side-context', mode);
    toggleBtn.dataset.notesSideMode = mode;

    const labelText = isDetail ? 'Configuración del material' : 'Cálculos manuales';
    if (toggleLabel.textContent !== labelText) toggleLabel.textContent = labelText;
    toggleBtn.dataset.tip = isDetail
      ? 'Configuración del material — abre el panel con la configuración de la línea seleccionada en la tabla.'
      : 'Cálculos manuales — abre el panel de información de la pestaña Cálculos.';

    const iconName = isDetail ? 'sliders' : 'list';
    const oldIcon = toggleBtn.querySelector('.icon');
    if (oldIcon && oldIcon.dataset.notesToggleIcon !== iconName) {
      const fresh = icon(iconName, 20);
      fresh.dataset.notesToggleIcon = iconName;
      toggleBtn.replaceChild(fresh, oldIcon);
    }

    sideClose.setAttribute('aria-label', isDetail ? 'Cerrar configuración del material' : 'Cerrar panel de cálculos manuales');
    sideClose.dataset.tip = isDetail
      ? 'Cerrar — oculta la configuración del material; el detalle del cálculo se mantiene.'
      : 'Cerrar — oculta el panel de información de la pestaña Cálculos.';

    if (previousView !== sideContext.view && !isDetail && sideOpen && isCompactLayout()) {
      closeSide({ focusToggle: false });
    }
  }

  function openSideFromSelection() {
    if (activeView !== 'calculos') return;
    if (!isCompactLayout()) return;
    if (sideOpen) return;
    setSideOpen(true, { focusTarget: sideClose });
  }

  // --- Note view (tab Nota) ------------------------------------------------------------

  function buildNoteView() {
    const measureBtn = button({
      label: 'Cálculo',
      iconName: 'plus',
      variant: 'primary',
      className: 'note-view__measure',
      onClick: () => { if (typeof onMeasure === 'function') onMeasure(); },
    });
    measureBtn.dataset.noteMeasure = 'true';
    measureBtn.dataset.tip = 'Nuevo cálculo — abre la calculadora para crear un cálculo con su total y magnitud.';
    noteTitleNode = el('h2', { class: 'note-view__title' }, measurement.title);
    noteSubtitleNode = el('p', { class: 'note-view__subtitle' });
    const view = el('div', { class: 'note-view', 'data-note-page': '' },
      el('header', { class: 'note-view__head' },
        el('div', { class: 'note-view__titles' },
          el('span', { class: 'kicker' }, 'Notas y Cálculo'),
          noteTitleNode,
          noteSubtitleNode),
        el('div', { class: 'note-view__actions' }, measureBtn)),
      noteEditor.element,
      el('div', { class: 'measurement-toolbar note-view__tools' }, measurementActionsBar(noteActions || {})));
    return view;
  }

  function syncHeader() {
    const fresh = store ? store.getMeasurement() : measurement;
    const freshProject = store ? store.getProject() : project;
    if (!fresh) return;
    if (noteTitleNode) noteTitleNode.textContent = fresh.title;
    if (noteSubtitleNode) {
      noteSubtitleNode.textContent = `Proyecto: ${freshProject ? freshProject.name : project.name} · Actualizada ${formatDateTime(fresh.updatedAt)}`;
    }
  }

  // --- Lazy content instances ----------------------------------------------------------

  function ensureManualTab() {
    if (!manualTab) {
      manualTab = createManualCalcsTab({
        store,
        projectId,
        measurementId,
        unitSystem: unitSystem || project.unitSystem,
        onOpenMaterials: typeof onOpenMaterials === 'function' ? onOpenMaterials : null,
        onSideContext: (context) => { applySideContext(context); },
        onRequestSideOpen: () => { openSideFromSelection(); },
        onMeasure: typeof onMeasure === 'function' ? onMeasure : null,
      });
      replaceContent(sideScroll, manualTab.sideElement);
    }
    return manualTab;
  }

  function ensureCostsTab() {
    if (!costsTab) {
      costsTab = createCostsTab({
        measurement: store.getMeasurement() || measurement,
        project: store.getProject() || project,
        getMeasurement: () => store.getMeasurement(),
        onGoToCalcs: () => navigate(measurementNotePath(projectId, measurementId, 'calculos')),
        onSetIncludeInTotals: (flag) => store.update(() => ({ includeInTotals: flag })),
      });
    }
    return costsTab;
  }

  function ensureInstructions() {
    if (!instructions) instructions = createNoteInstructionsView();
    return instructions;
  }

  function ensureMaterials() {
    if (!materialsPanel) materialsPanel = createMaterialsCatalogPanel({ project: store.getProject() || project });
    return materialsPanel;
  }

  function renderBody(view) {
    if (view === 'nota') {
      if (!noteView) noteView = buildNoteView();
      replaceContent(centerBody, noteView);
      syncHeader();
      return;
    }
    if (view === 'calculos') {
      const instance = ensureManualTab();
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
    const instance = ensureMaterials();
    replaceContent(centerBody, instance.element);
    if (typeof instance.activate === 'function') instance.activate();
  }

  function update() {
    syncHeader();
    if (activeView === 'calculos' && manualTab) manualTab.update();
    if (activeView === 'costos' && costsTab) costsTab.update();
  }

  applySideContext({ view: 'list', hasSelection: false });
  renderBody(activeView);

  return {
    element: layout,
    update,
    syncHeader,
    getActiveView: () => activeView,
  };
}
