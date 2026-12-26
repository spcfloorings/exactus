// Overflow menu of a measurement row on the project screen: an icon-only
// three-line button (aria-label + subtle tip) that opens a custom accessible
// dropdown (role="menu"/"menuitem", no native dialogs, no hover dependency)
// with the secondary actions of the measurement: Renombrar, Duplicar,
// Exportar (pendiente) and Eliminar. The measurement type is fixed at
// creation, so there is no mode-change entry. Opens on click or
// ArrowDown/ArrowUp; closes on outside press, Escape, Tab, window resize,
// outlet scroll, choosing an option or close(). The list uses fixed
// positioning clamped to the viewport so it is never clipped by the card nor
// pushed off screen (1280x800 and 800x1280).
// Returns { element, open, close, isOpen }.

import { el } from '../core/dom.js';
import { button } from './components.js';
import { icon } from './icons.js';

let menuSeq = 0;
const VIEWPORT_MARGIN = 8;
const MENU_GAP = 6;

export function measurementRowMenu({ title = '', onRename, onDuplicate, onExport, onDelete }) {
  const items = [
    {
      id: 'rename',
      label: 'Renombrar',
      iconName: 'pencil',
      onClick: onRename,
      tip: 'Renombrar — cambia el título de la medición.',
    },
    {
      id: 'duplicate',
      label: 'Duplicar',
      iconName: 'copy',
      onClick: onDuplicate,
      tip: 'Duplicar — crea una copia de la medición con su mismo tipo, dibujo y configuración.',
    },
    {
      id: 'export',
      label: 'Exportar',
      iconName: 'download',
      pending: true,
      onClick: onExport,
      tip: 'Exportar — pendiente: la exportación por medición se configurará más adelante.',
    },
    {
      id: 'delete',
      label: 'Eliminar',
      iconName: 'trash',
      danger: true,
      onClick: onDelete,
      tip: 'Eliminar — borra la medición después de confirmar.',
    },
  ];
  menuSeq += 1;
  const menuId = `measurement-row-menu-${menuSeq}`;
  let isOpen = false;

  const toggle = button({
    variant: 'secondary',
    iconName: 'menu',
    className: 'row-menu__toggle',
    ariaLabel: 'Más opciones de la medición',
  });
  toggle.dataset.tip = 'Más opciones de la medición — renombrar, duplicar, exportar o eliminar.';
  toggle.setAttribute('aria-haspopup', 'menu');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', menuId);

  const itemNodes = items.map((item) => {
    const classes = ['row-menu__item'];
    if (item.danger) classes.push('row-menu__item--danger');
    if (item.pending) classes.push('row-menu__item--pending');
    const node = el('button', {
      type: 'button',
      class: classes.join(' '),
      role: 'menuitem',
      tabindex: '-1',
      'data-measurement-option': item.id,
      'data-tip': item.tip,
    }, icon(item.iconName, 20), el('span', { class: 'row-menu__item-label' }, item.label));
    if (item.pending) {
      node.setAttribute('aria-disabled', 'true');
      node.appendChild(el('span', { class: 'row-menu__item-pending' }, 'pendiente'));
    }
    node.addEventListener('click', () => {
      close({ restoreFocus: true });
      if (typeof item.onClick === 'function') item.onClick();
    });
    return node;
  });

  const menu = el('div', {
    class: 'row-menu__list',
    id: menuId,
    role: 'menu',
    'aria-label': title ? `Más opciones de «${title}»` : 'Más opciones de la medición',
    hidden: true,
  }, itemNodes);

  const wrapper = el('div', { class: 'row-menu' }, toggle, menu);

  function focusItem(index) {
    const count = itemNodes.length;
    if (!count) return;
    itemNodes[((index % count) + count) % count].focus({ preventScroll: true });
  }

  // Fixed positioning clamped to the viewport: opens below the button, flips
  // above when there is not enough room, and stays inside the side margins.
  function positionMenu() {
    const rect = toggle.getBoundingClientRect();
    menu.style.top = '0px';
    menu.style.left = '0px';
    const box = menu.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let top = rect.bottom + MENU_GAP;
    if (top + box.height > vh - VIEWPORT_MARGIN) {
      top = Math.max(VIEWPORT_MARGIN, rect.top - MENU_GAP - box.height);
    }
    let left = rect.right - box.width;
    left = Math.min(left, vw - VIEWPORT_MARGIN - box.width);
    left = Math.max(VIEWPORT_MARGIN, left);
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
      // Close the menu only: keep Escape from also closing a parent surface.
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
    wrapper.classList.add('row-menu--open');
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
    wrapper.classList.remove('row-menu--open');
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
