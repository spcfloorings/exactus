// "+" submenu of the "Anotar" group in the drawing tool rail: a custom
// accessible dropdown that opens Flecha, Elipse, Línea punteada and Símbolo.
// Opens on click or ArrowDown/ArrowUp, closes on outside press, Escape, Tab,
// choosing an item, window resize/scroll or close(). The list is position:
// fixed and clamped to the viewport so the scrollable rail never clips it.
// The "+" toggle stays pressed while any submenu tool is the active tool and
// exposes data-active-tool; the active item is marked aria-checked="true".
// Returns { toggle, menu, open, close, isOpen, setActive }.

import { el } from '../core/dom.js';
import { ANNOTATION_SUBMENU_TOOLS, getTool } from '../canvas/tools.js';
import { button } from './components.js';
import { icon } from './icons.js';

let menuSeq = 0;
const VIEWPORT_MARGIN = 8;
const MENU_GAP = 6;

const IDLE_TIP = 'Más anotaciones — despliega Flecha, Elipse, Línea punteada y Símbolo. La herramienta activa queda marcada en el botón.';

export function createAnnotationMenu({ onSelect = null } = {}) {
  menuSeq += 1;
  const menuId = `annotation-menu-${menuSeq}`;
  const tools = ANNOTATION_SUBMENU_TOOLS.map((id) => getTool(id)).filter(Boolean);
  let isOpen = false;
  let activeTool = null;

  const toggle = button({
    variant: 'secondary',
    iconName: 'plus',
    className: 'tool-btn annotation-menu__toggle',
    ariaLabel: 'Más anotaciones',
  });
  // The rail button uses the compact .tool-btn look, not the .btn pill.
  toggle.classList.remove('btn', 'btn--secondary', 'btn--icon');
  toggle.dataset.annotationMenuToggle = '';
  toggle.dataset.tip = IDLE_TIP;
  toggle.setAttribute('aria-haspopup', 'menu');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', menuId);
  toggle.setAttribute('aria-pressed', 'false');

  const itemNodes = tools.map((tool) => {
    const node = el('button', {
      type: 'button',
      class: 'annotation-menu__item',
      role: 'menuitemradio',
      tabindex: '-1',
      'aria-checked': 'false',
      'data-annotation-tool': tool.id,
      'data-tip': tool.tip,
    },
    icon(tool.icon, 20),
    el('span', { class: 'annotation-menu__item-label' }, tool.label),
    el('span', { class: 'annotation-menu__check' }, icon('check', 18)));
    node.addEventListener('click', () => {
      close({ restoreFocus: true });
      if (typeof onSelect === 'function') onSelect(tool.id);
    });
    return node;
  });

  const menu = el('div', {
    class: 'annotation-menu__list',
    id: menuId,
    role: 'menu',
    'aria-label': 'Herramientas de anotación',
    'data-annotation-menu': '',
    hidden: true,
  }, itemNodes);

  function focusItem(index) {
    const count = itemNodes.length;
    if (!count) return;
    itemNodes[((index % count) + count) % count].focus();
  }

  // Fixed positioning clamped to the viewport: opens to the right of the "+"
  // toggle, flips left when there is no room and stays inside the margins.
  function positionMenu() {
    const rect = toggle.getBoundingClientRect();
    menu.style.top = '0px';
    menu.style.left = '0px';
    const box = menu.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = rect.right + MENU_GAP;
    if (left + box.width > vw - VIEWPORT_MARGIN) left = rect.left - MENU_GAP - box.width;
    left = Math.max(VIEWPORT_MARGIN, Math.min(left, vw - VIEWPORT_MARGIN - box.width));
    let top = rect.top;
    if (top + box.height > vh - VIEWPORT_MARGIN) top = vh - VIEWPORT_MARGIN - box.height;
    top = Math.max(VIEWPORT_MARGIN, top);
    menu.style.top = `${Math.round(top)}px`;
    menu.style.left = `${Math.round(left)}px`;
  }

  function onDocumentPointerDown(event) {
    if (!isOpen) return;
    if (toggle.contains(event.target) || menu.contains(event.target)) return;
    close({ restoreFocus: false });
  }

  function onDocumentKeyDown(event) {
    if (!isOpen) return;
    if (event.key === 'Escape') {
      // Close the submenu only: keep Escape from also cancelling the editor draft.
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
    toggle.classList.add('annotation-menu--open');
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
    toggle.classList.remove('annotation-menu--open');
    document.removeEventListener('pointerdown', onDocumentPointerDown, true);
    document.removeEventListener('keydown', onDocumentKeyDown);
    window.removeEventListener('resize', onViewportChange);
    window.removeEventListener('scroll', onViewportChange, true);
    if (restoreFocus && toggle.isConnected) toggle.focus({ preventScroll: true });
  }

  // Marks the active tool: the "+" toggle is pressed whenever one of the
  // submenu tools is active (and names it), items carry aria-checked.
  function setActive(toolId) {
    activeTool = ANNOTATION_SUBMENU_TOOLS.includes(toolId) ? toolId : null;
    const activeDef = activeTool ? getTool(activeTool) : null;
    toggle.setAttribute('aria-pressed', activeDef ? 'true' : 'false');
    if (activeDef) toggle.dataset.activeTool = activeDef.id;
    else delete toggle.dataset.activeTool;
    toggle.setAttribute('aria-label', activeDef ? `Más anotaciones — activa: ${activeDef.label}` : 'Más anotaciones');
    toggle.dataset.tip = activeDef
      ? `Más anotaciones — ${activeDef.label} está activa. Despliega para cambiar a Flecha, Elipse, Línea punteada o Símbolo.`
      : IDLE_TIP;
    for (const node of itemNodes) {
      node.setAttribute('aria-checked', node.dataset.annotationTool === activeTool ? 'true' : 'false');
    }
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
    toggle,
    menu,
    open,
    close,
    isOpen: () => isOpen,
    setActive,
    getActive: () => activeTool,
  };
}
