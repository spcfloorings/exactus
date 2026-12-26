// Contextual action bar floating at the top-left corner of the 2D canvas
// (Phases 2.2-2.4). While a draft or drag is active it offers creation actions
// (room: undo last point / close / cancel; other tools: cancel) plus live
// measurement chips supplied by the editor (length, room perimeter/area,
// rectangle area/perimeter, freehand length). The close/confirm action is an
// icon-only green check and cancel is an icon-only red X (both keep
// aria-label and data-tip); the other draft actions keep their label and
// icon in compact buttons. With the Vano tool active it offers the Puerta /
// Ventana type selector. With the Pluma tool active it mounts the ink options
// (variant, thickness, color palette) and with the Símbolo tool the stamp
// selector and size; both control sets are cached and only synced while
// mounted. Every variant keeps the same compact top-left bar.
//
// With an element selected it switches to the vertical "selection" card
// (.canvas-context--selection): element name, measurement chips of the
// selected element (none for annotations) and the actions stacked full width
// (Editar / Quitar vértice for closed spaces, once a removable vertex is
// active / Renombrar / Eliminar). refreshMeasures() is a lightweight live
// update used during pointermove and drags: it only rewrites the text of the
// mounted measure value nodes, never rebuilding the bar.
//
// The editor owns dialogs, persistence, measurements (canvas/element_measures.js)
// and the tool controller; this module only builds and updates the DOM nodes.

import { el, replaceContent } from '../core/dom.js';
import { getTool } from '../canvas/tools.js';
import { button } from './components.js';
import { icon } from './icons.js';

const OPENING_TYPE_OPTIONS = Object.freeze([
  Object.freeze({
    type: 'door',
    label: 'Puerta',
    icon: 'opening',
    tip: 'Puerta — vano de paso de 2\'8" de ancho por 6\'8" de alto; toca una pared para colocarla.',
  }),
  Object.freeze({
    type: 'window',
    label: 'Ventana',
    icon: 'window',
    tip: 'Ventana — vano de 3 pies de ancho por 4 de alto con antepecho de 3 pies; toca una pared para colocarla.',
  }),
]);

function contextButton({
  label,
  iconName,
  ariaLabel = null,
  variant = 'secondary',
  tip = null,
  disabled = false,
  onClick,
  block = false,
  className = '',
}) {
  const node = button({ label, iconName, ariaLabel, variant, disabled, onClick, block, className });
  if (tip) node.dataset.tip = tip;
  return node;
}

export function createEditorContextBar({
  controller,
  onRename,
  onDelete,
  onEdit = null,
  onRemoveVertex = null,
  canRemoveVertex = null,
  inkControls = null,
  stampControls = null,
  getSelectionMeasures = null,
  getDraftMeasures = null,
}) {
  const bar = el('div', {
    class: 'canvas-context',
    role: 'toolbar',
    'aria-label': 'Acciones contextuales',
    hidden: true,
  });
  // Buttons of the opening type selector while that bar is mounted in the DOM.
  let typeControls = null;
  // Mounted measure chips: key -> value node, plus the getter that recomputes
  // them live. Both are cleared whenever another bar variant is rendered.
  let measureNodes = new Map();
  let measureSource = null;

  function readMeasures(getter) {
    if (typeof getter !== 'function') return [];
    try {
      const list = getter();
      return Array.isArray(list) ? list.filter((item) => item && typeof item.key === 'string') : [];
    } catch (err) {
      return [];
    }
  }

  // Builds the chips container for the given layout ('stack' inside the
  // vertical selection card, inline inside the horizontal draft bar) and
  // registers their value nodes for live updates. Returns null when empty.
  function buildMeasureChips(measures, layout) {
    measureNodes = new Map();
    measureSource = null;
    if (!measures.length) return null;
    const container = el('div', {
      class: layout === 'stack'
        ? 'canvas-context__measures canvas-context__measures--stack'
        : 'canvas-context__measures',
      role: 'group',
      'aria-label': 'Medidas',
    });
    for (const item of measures) {
      if (measureNodes.has(item.key)) continue;
      const valueNode = el('span', {
        class: 'canvas-context__measure-value',
        'data-measure': item.key,
      }, item.value === null || item.value === undefined ? '—' : String(item.value));
      measureNodes.set(item.key, valueNode);
      container.appendChild(el('div', { class: 'canvas-context__measure' },
        el('span', { class: 'canvas-context__measure-label' }, item.label || ''),
        valueNode));
    }
    return container;
  }

  function clearMeasures() {
    measureNodes = new Map();
    measureSource = null;
  }

  // Back to the plain horizontal bar without selection styling or measures.
  function resetVariant() {
    bar.classList.remove('canvas-context--selection');
    clearMeasures();
  }

  // Lightweight live update (pointermove while drawing, selection drags):
  // recomputes the current chips and rewrites only changed value texts.
  function refreshMeasures() {
    if (!measureSource || !measureNodes.size) return;
    const measures = readMeasures(measureSource);
    const byKey = new Map();
    for (const item of measures) {
      byKey.set(item.key, item.value === null || item.value === undefined ? '—' : String(item.value));
    }
    for (const [key, node] of measureNodes) {
      const next = byKey.has(key) ? byKey.get(key) : '—';
      if (node.textContent !== next) node.textContent = next;
    }
  }

  function makeTypeButton(option) {
    return el('button', {
      type: 'button',
      class: 'context-segment',
      'data-opening-type': option.type,
      'aria-pressed': controller.getOpeningType() === option.type ? 'true' : 'false',
      'data-tip': option.tip,
      on: {
        click: () => {
          controller.setOpeningType(option.type);
        },
      },
    },
    icon(option.icon, 18),
    el('span', { class: 'context-segment__label' }, option.label));
  }

  function syncTypeButtons() {
    if (!typeControls) return;
    const current = controller.getOpeningType() === 'window' ? 'window' : 'door';
    typeControls.door.setAttribute('aria-pressed', current === 'door' ? 'true' : 'false');
    typeControls.window.setAttribute('aria-pressed', current === 'window' ? 'true' : 'false');
  }

  // Shown while the Vano tool is active: the user picks Puerta or Ventana.
  function renderOpeningOptions() {
    resetVariant();
    if (typeControls && bar.contains(typeControls.door)) {
      syncTypeButtons();
    } else {
      const door = makeTypeButton(OPENING_TYPE_OPTIONS[0]);
      const windowButton = makeTypeButton(OPENING_TYPE_OPTIONS[1]);
      typeControls = { door, window: windowButton };
      replaceContent(bar,
        el('span', { class: 'canvas-context__label' }, 'Tipo de vano'),
        el('div', { class: 'canvas-context__types', role: 'group', 'aria-label': 'Tipo de vano' }, door, windowButton));
    }
    bar.setAttribute('aria-label', 'Tipo de vano');
    bar.hidden = false;
  }

  function renderDraft(draftInfo) {
    resetVariant();
    typeControls = null;
    const tool = getTool(draftInfo.tool);
    let labelText = 'Dibujando';
    if (tool) {
      if (draftInfo.tool === 'room') {
        labelText = `${tool.label} · ${draftInfo.count} ${draftInfo.count === 1 ? 'punto' : 'puntos'}`;
      } else if (draftInfo.transient) {
        labelText = tool.label;
      } else if (draftInfo.tool === 'rect') {
        labelText = `${tool.label} · toca la esquina opuesta`;
      } else {
        labelText = `${tool.label} · toca el punto final`;
      }
    }
    const nodes = [el('span', { class: 'canvas-context__label', title: labelText }, labelText)];
    const chips = buildMeasureChips(readMeasures(getDraftMeasures), 'inline');
    if (chips) {
      nodes.push(chips);
      measureSource = getDraftMeasures;
    }
    if (draftInfo.tool === 'room') {
      nodes.push(contextButton({
        label: 'Deshacer último punto',
        iconName: 'undo',
        variant: 'secondary',
        tip: 'Deshacer último punto — quita el último vértice colocado.',
        onClick: () => { controller.undoDraftPoint(); },
      }));
      nodes.push(contextButton({
        label: '',
        iconName: 'check',
        ariaLabel: 'Cerrar',
        variant: 'secondary',
        className: 'canvas-context__end canvas-context__end--confirm',
        tip: 'Cerrar — une el último punto con el primero y crea el espacio cerrado.',
        disabled: !draftInfo.canClose,
        onClick: () => { controller.closeDraft(); },
      }));
    }
    nodes.push(contextButton({
      label: '',
      iconName: 'x',
      ariaLabel: 'Cancelar',
      variant: 'secondary',
      className: 'canvas-context__end canvas-context__end--cancel',
      tip: 'Cancelar — descarta lo que estás dibujando (también la tecla Escape).',
      onClick: () => { controller.cancelDraft(); },
    }));
    bar.setAttribute('aria-label', 'Acciones de creación');
    replaceContent(bar, nodes);
    bar.hidden = false;
  }

  // Selected element: vertical card anchored to the top-left of the stage.
  function renderSelection(info, kindLabel) {
    typeControls = null;
    clearMeasures();
    const name = info.name && info.name.trim() ? info.name.trim() : kindLabel;
    const nodes = [el('div', { class: 'canvas-context__head' },
      el('span', { class: 'canvas-context__kicker' }, 'Seleccionado'),
      el('span', { class: 'canvas-context__title', title: name }, name))];
    const selectionGetter = typeof getSelectionMeasures === 'function'
      ? () => getSelectionMeasures(info)
      : null;
    const chips = buildMeasureChips(readMeasures(selectionGetter), 'stack');
    if (chips) {
      nodes.push(chips);
      measureSource = selectionGetter;
    }
    const actions = el('div', { class: 'canvas-context__actions' });
    if (typeof onEdit === 'function') {
      actions.appendChild(contextButton({
        label: 'Editar',
        iconName: 'sliders',
        variant: 'primary',
        block: true,
        className: 'canvas-context__action',
        tip: 'Editar — abre el diálogo para cambiar el nombre y las medidas del elemento seleccionado.',
        onClick: () => { onEdit(); },
      }));
    }
    if (info.kind === 'room') {
      const removable = typeof canRemoveVertex === 'function' ? Boolean(canRemoveVertex()) : false;
      actions.appendChild(contextButton({
        label: 'Quitar vértice',
        iconName: 'minus',
        variant: 'secondary',
        block: true,
        className: 'canvas-context__action',
        tip: removable
          ? 'Quitar vértice — elimina el vértice activo del espacio cerrado (también puedes deshacerlo).'
          : 'Quitar vértice — toca un vértice del espacio para activarlo; el espacio necesita al menos 3 vértices.',
        disabled: !removable,
        onClick: () => {
          if (typeof onRemoveVertex === 'function') onRemoveVertex();
        },
      }));
    }
    actions.appendChild(contextButton({
      label: 'Renombrar',
      iconName: 'pencil',
      variant: 'secondary',
      block: true,
      className: 'canvas-context__action',
      tip: 'Renombrar — cambia el nombre del elemento seleccionado.',
      onClick: () => { if (typeof onRename === 'function') onRename(); },
    }));
    actions.appendChild(contextButton({
      label: 'Eliminar',
      iconName: 'trash',
      variant: 'danger',
      block: true,
      className: 'canvas-context__action',
      tip: 'Eliminar — borra del dibujo el elemento seleccionado después de confirmar.',
      onClick: () => { if (typeof onDelete === 'function') onDelete(); },
    }));
    nodes.push(actions);
    replaceContent(bar, nodes);
    bar.classList.add('canvas-context--selection');
    bar.setAttribute('aria-label', 'Acciones del elemento seleccionado');
    bar.hidden = false;
  }

  // Rebuilds the bar for the current controller state. kindLabelFor(kind,type)
  // returns the Spanish element label (Espacio, Pared, Puerta, Ventana, Cota...).
  // panning is true while "Mover vista" is pressed: the opening type selector
  // hides then because the pointers belong to panning, not to placing.
  function update(kindLabelFor, panning = false) {
    const draftInfo = controller.getDraftInfo();
    if (draftInfo) {
      renderDraft(draftInfo);
      return;
    }
    const info = controller.getSelectionInfo();
    if (info) {
      const kindLabel = typeof kindLabelFor === 'function' ? kindLabelFor(info.kind, info.type) : 'Elemento';
      renderSelection(info, kindLabel);
      return;
    }
    const activeTool = controller.getActiveTool();
    if (!panning && activeTool === 'opening') {
      renderOpeningOptions();
      return;
    }
    // Ink options (Pluma / Resaltador / Borrador, grosor, paleta) stay on
    // screen the whole time the Pluma tool is active.
    if (!panning && activeTool === 'ink' && inkControls && inkControls.element) {
      resetVariant();
      typeControls = null;
      if (!bar.contains(inkControls.element)) replaceContent(bar, inkControls.element);
      if (typeof inkControls.sync === 'function') inkControls.sync();
      bar.setAttribute('aria-label', 'Opciones de la Pluma');
      bar.hidden = false;
      return;
    }
    // Stamp selector (9 symbols + S / M / G) while the Símbolo tool is active.
    if (!panning && activeTool === 'stamp' && stampControls && stampControls.element) {
      resetVariant();
      typeControls = null;
      if (!bar.contains(stampControls.element)) replaceContent(bar, stampControls.element);
      if (typeof stampControls.sync === 'function') stampControls.sync();
      bar.setAttribute('aria-label', 'Opciones de Símbolo');
      bar.hidden = false;
      return;
    }
    resetVariant();
    typeControls = null;
    bar.hidden = true;
    replaceContent(bar);
  }

  return { element: bar, update, refreshMeasures };
}
