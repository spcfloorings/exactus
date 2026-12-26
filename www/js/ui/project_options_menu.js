// Project options menu for the project screen header: an icon-only gear
// button (aria-label + subtle tip) that opens a custom accessible dropdown
// (role="menu"/"menuitem", no native dialogs, no hover dependency). It opens
// on click or ArrowDown/ArrowUp and closes on outside press, Escape, Tab,
// window resize, choosing an option or close().
//
// "Enviar a Google Sheet" is only active with an account session: in the
// OPEN profile it renders disabled with the note/tip "Necesitas una cuenta
// para enviar" and a link to Configuración › Cuenta (#/config/cuenta).
// Returns { element, open, close, isOpen }.

import { el } from '../core/dom.js';
import { PROFILE_MESSAGES } from '../core/profile.js';
import { button } from './components.js';
import { icon } from './icons.js';

let menuSeq = 0;

export function projectOptionsMenu({
  onEditDetails,
  onConfigure,
  onOpenConfig,
  onSendSheet,
  onDuplicate,
  onExport,
  onDelete,
  canSendSheet = true,
}) {
  const sendDisabled = !canSendSheet;
  const items = [
    {
      id: 'edit',
      label: 'Editar datos del proyecto',
      iconName: 'pencil',
      onClick: onEditDetails,
      tip: 'Editar datos del proyecto — lleva al formulario de nombre, cliente, descripción y fecha.',
    },
    {
      id: 'pricing',
      label: 'Unidades y precios / impuestos',
      iconName: 'sliders',
      onClick: onConfigure,
      tip: 'Unidades y precios / impuestos — lleva a impuesto, mano de obra y sistema de unidades.',
    },
    {
      id: 'config',
      label: 'Configuración de Exactus',
      iconName: 'gear',
      onClick: onOpenConfig,
      tip: 'Configuración de Exactus — abre el menú de configuración global: Cuenta, Materiales, Roles y Google Sheet.',
    },
    {
      id: 'send-sheet',
      label: 'Enviar a Google Sheet',
      iconName: 'upload',
      onClick: onSendSheet,
      disabled: sendDisabled,
      tip: sendDisabled
        ? `${PROFILE_MESSAGES.noAccount} Inicia sesión o crea una cuenta en Configuración › Cuenta.`
        : 'Enviar a Google Sheet — sube los datos del proyecto y sus mediciones a la hoja de tu cuenta (necesita cuenta iniciada, URL y token; el IDPROYECTO puede ir vacío y se completa en la hoja).',
    },
    {
      id: 'duplicate',
      label: 'Duplicar proyecto',
      iconName: 'copy',
      onClick: onDuplicate,
      tip: 'Duplicar proyecto — crea una copia con todas sus mediciones.',
    },
    {
      id: 'export',
      label: 'Exportar JSON',
      iconName: 'download',
      onClick: onExport,
      tip: 'Exportar JSON — descarga un respaldo del proyecto.',
    },
    {
      id: 'delete',
      label: 'Eliminar proyecto',
      iconName: 'trash',
      variant: 'danger',
      onClick: onDelete,
      tip: 'Eliminar proyecto — borra el proyecto después de confirmar.',
    },
  ];
  menuSeq += 1;
  const menuId = `project-options-menu-${menuSeq}`;
  let isOpen = false;

  const toggle = button({
    variant: 'secondary',
    iconName: 'gear',
    className: 'project-menu__toggle',
    ariaLabel: 'Opciones del proyecto',
  });
  toggle.dataset.tip = 'Opciones del proyecto';
  toggle.setAttribute('aria-haspopup', 'menu');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', menuId);

  const itemNodes = items.map((item) => {
    const classes = ['project-menu__item'];
    if (item.variant === 'danger') classes.push('project-menu__item--danger');
    if (item.disabled) classes.push('project-menu__item--disabled');
    const node = el('button', {
      type: 'button',
      class: classes.join(' '),
      role: 'menuitem',
      tabindex: '-1',
      'data-project-option': item.id,
      'data-tip': item.tip,
      disabled: Boolean(item.disabled),
      'aria-disabled': item.disabled ? 'true' : null,
    }, icon(item.iconName, 20), el('span', { class: 'project-menu__item-label' }, item.label));
    node.addEventListener('click', () => {
      if (item.disabled) return;
      close({ restoreFocus: true });
      if (typeof item.onClick === 'function') item.onClick();
    });
    return node;
  });

  const menuChildren = [];
  items.forEach((item, index) => {
    menuChildren.push(itemNodes[index]);
    if (item.id === 'send-sheet' && item.disabled) {
      const link = el('a', {
        class: 'project-menu__note-link',
        href: '#/config/cuenta',
      }, 'Abrir Configuración › Cuenta');
      link.addEventListener('click', () => close({ restoreFocus: false }));
      menuChildren.push(el('p', {
        class: 'project-menu__note',
        'data-project-send-note': '',
      }, `${PROFILE_MESSAGES.noAccount} `, link));
    }
  });

  const menu = el('div', {
    class: 'project-menu__list',
    id: menuId,
    role: 'menu',
    'aria-label': 'Opciones del proyecto',
    hidden: true,
  }, menuChildren);

  const wrapper = el('div', { class: 'project-menu' }, toggle, menu);

  function focusableNodes() {
    return itemNodes.filter((node, index) => !items[index].disabled);
  }

  function focusItem(index) {
    const list = focusableNodes();
    const count = list.length;
    if (!count) return;
    list[((index % count) + count) % count].focus();
  }

  function onDocumentPointerDown(event) {
    if (!isOpen || wrapper.contains(event.target)) return;
    close({ restoreFocus: false });
  }

  function onDocumentKeyDown(event) {
    if (!isOpen) return;
    if (event.key === 'Escape') {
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
    toggle.setAttribute('aria-expanded', 'true');
    wrapper.classList.add('project-menu--open');
    document.addEventListener('pointerdown', onDocumentPointerDown, true);
    document.addEventListener('keydown', onDocumentKeyDown);
    window.addEventListener('resize', onViewportChange);
  }

  function close({ restoreFocus = false } = {}) {
    if (!isOpen) return;
    isOpen = false;
    menu.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    wrapper.classList.remove('project-menu--open');
    document.removeEventListener('pointerdown', onDocumentPointerDown, true);
    document.removeEventListener('keydown', onDocumentKeyDown);
    window.removeEventListener('resize', onViewportChange);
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
      focusItem(focusableNodes().length - 1);
    }
  });

  menu.addEventListener('keydown', (event) => {
    const list = focusableNodes();
    const currentIndex = list.indexOf(document.activeElement);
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
      focusItem(list.length - 1);
    }
  });

  return {
    element: wrapper,
    open,
    close,
    isOpen: () => isOpen,
  };
}
