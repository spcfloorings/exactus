// Right panel of the "Cálculos" view: "Cálculos disponibles" — the catalog
// calculations that the current drawing enables, filtered by a search box
// (name/summary/detail/kind/unit, case and accent insensitive). Each compact
// card shows name + unit, a short summary of WHAT it calculates (not the old
// availability note) and its own "Agregar" / "Agregado" button; the panel
// keeps "Agregar todos". The whole card except the Agregar button is a
// button that reports onOpenDetail(calcId) to open the detail dialog; the
// Agregar button is an independent action and never opens the dialog.
// The search input and the "Agregar todos" button are persistent nodes; only
// the list host is re-rendered on input so typing never loses focus.
// This module only builds DOM and reports actions through callbacks; the
// editor owns the model and ui/calcs_tab.js coordinates announcements.

import { el, replaceContent } from '../core/dom.js';
import { roleLabel } from '../core/roles.js';
import {
  CALCULATIONS,
  calculationKindLabel,
  calculationUnitLabel,
  isCalculationAvailable,
  localizeRoleText,
} from '../calc/calculations.js';
import { button, emptyState } from './components.js';
import { icon } from './icons.js';

function foldText(text) {
  return String(text == null ? '' : text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function createAvailablePanel({
  unitSystem,
  getDrawing = null,
  getRealizedIds = null,
  onAdd = null,
  onAddAll = null,
  onOpenDetail = null,
} = {}) {
  let query = '';

  const countNode = el('span', {
    class: 'calc-section-meta',
    'data-calc-avail-count': '',
    'aria-live': 'polite',
  });

  const searchInput = el('input', {
    id: 'calc-avail-search',
    type: 'search',
    class: 'input calc-avail-search__input',
    placeholder: 'Buscar cálculo',
    autocomplete: 'off',
    'aria-label': 'Buscar en cálculos disponibles',
    'data-calc-search': '',
  });
  searchInput.addEventListener('input', () => {
    query = searchInput.value;
    renderList();
  });

  const searchBar = el('div', { class: 'calc-avail-search' },
    el('span', { class: 'calc-avail-search__icon', 'aria-hidden': 'true' }, icon('search', 18)),
    searchInput);

  const addAllBtn = button({
    label: 'Agregar todos',
    iconName: 'plus',
    variant: 'primary',
    className: 'calc-add-all',
    onClick: () => {
      if (typeof onAddAll === 'function') onAddAll();
    },
  });
  addAllBtn.dataset.calcAction = 'add-all';
  addAllBtn.dataset.tip = 'Agregar todos — agrega de una vez todos los cálculos disponibles que aún no están en realizados.';

  const listHost = el('div', { class: 'calc-avail-host', 'data-calc-avail-host': '' });

  const element = el('section', {
    class: 'calc-available',
    'aria-labelledby': 'calc-avail-title',
    'data-calc-available-panel': '',
  },
  el('div', { class: 'calc-avail-head' },
    el('h3', { class: 'calc-section-title', id: 'calc-avail-title' }, 'Cálculos disponibles'),
    countNode),
  searchBar,
  addAllBtn,
  listHost);

  function searchTextOf(def) {
    return `${def.label} ${roleLabel(def.role)} ${localizeRoleText(def.summary || '')} ${localizeRoleText(def.detail || '')} ${calculationKindLabel(def.kind)} ${calculationUnitLabel(def.kind, unitSystem)}`;
  }

  function buildItem(def, already) {
    const summary = localizeRoleText(def.summary || '');
    const roleText = roleLabel(def.role);
    const kindLine = [roleText, calculationKindLabel(def.kind), calculationUnitLabel(def.kind, unitSystem)]
      .filter(Boolean).join(' · ');
    const addBtn = button({
      label: already ? 'Agregado' : 'Agregar',
      iconName: already ? 'check' : 'plus',
      variant: 'secondary',
      className: 'calc-avail__btn',
      disabled: already,
      ariaLabel: already ? `${def.label} — ya agregado` : `Agregar ${def.label}`,
      onClick: (event) => {
        if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
        if (typeof onAdd === 'function') onAdd(def.id);
      },
    });
    addBtn.dataset.calcAdd = def.id;
    if (already) addBtn.dataset.calcAdded = 'true';
    addBtn.dataset.tip = already
      ? `${def.label} — ya está en Cálculos realizados; quítalo allí para volver a agregarlo.`
      : `Agregar — agrega «${def.label}» a los cálculos realizados de esta medición.`;

    // Compact card ("cajita") with the same visual language as the realized
    // tree rows: main line = name + unit (no numeric value until added) and
    // the Agregar/Agregado action at the right; below sits the short summary
    // of what the calculation does, clamped to two lines (full text in the
    // detail dialog and in data-tip). Everything except the Agregar button is
    // one button that opens the detail dialog; the Agregar button is a
    // sibling action so its click never opens the dialog.
    const openBtn = el('button', {
      type: 'button',
      class: 'calc-avail__open',
      'data-calc-open': def.id,
      'aria-haspopup': 'dialog',
      'data-tip': summary || def.label,
      on: {
        click: () => {
          if (typeof onOpenDetail === 'function') onOpenDetail(def.id);
        },
      },
    },
    el('span', { class: 'calc-avail__main' },
      el('span', { class: 'calc-avail__body' },
        el('span', { class: 'calc-avail__name' }, def.label),
        el('span', { class: 'calc-avail__unit', 'data-calc-unit': def.id, 'data-calc-role': def.role || '' },
          kindLine))),
    summary
      ? el('span', {
        class: 'calc-avail__desc',
        'data-calc-avail-desc': '',
      }, summary)
      : null);

    return el('li', {
      class: already ? 'calc-avail calc-avail--added' : 'calc-avail',
      'data-calc-avail': def.id,
    }, openBtn, addBtn);
  }

  function renderList() {
    const drawing = typeof getDrawing === 'function' ? getDrawing() : null;
    const realized = typeof getRealizedIds === 'function' ? getRealizedIds() : null;
    const realizedIds = realized instanceof Set ? realized : new Set();
    const availableDefs = CALCULATIONS.filter((def) => isCalculationAvailable(def.id, drawing));
    const missing = availableDefs.filter((def) => !realizedIds.has(def.id));
    const term = foldText(query.trim());
    const filtered = term
      ? availableDefs.filter((def) => foldText(searchTextOf(def)).includes(term))
      : availableDefs;

    countNode.textContent = term
      ? `${filtered.length} de ${availableDefs.length}`
      : `${availableDefs.length} ${availableDefs.length === 1 ? 'disponible' : 'disponibles'} · ${missing.length} por agregar`;
    addAllBtn.disabled = missing.length === 0;

    if (!availableDefs.length) {
      const box = emptyState({
        iconName: 'measured',
        title: 'Sin cálculos disponibles',
        text: 'Con el dibujo actual no hay cálculos disponibles. Dibuja un espacio cerrado, un rectángulo, una línea o paredes para habilitar cálculos.',
      });
      box.dataset.calcAvailEmpty = 'none';
      replaceContent(listHost, box);
      return;
    }

    if (!filtered.length) {
      const box = emptyState({
        iconName: 'search',
        title: 'Sin resultados',
        text: 'Ningún cálculo disponible coincide con la búsqueda.',
      });
      box.dataset.calcAvailEmpty = 'search';
      replaceContent(listHost, box);
      return;
    }

    const list = el('ul', { class: 'calc-avail-list', 'data-calc-avail-list': '' });
    for (const def of filtered) list.appendChild(buildItem(def, realizedIds.has(def.id)));
    replaceContent(listHost, list);
  }

  function focusSearch() {
    try {
      searchInput.focus({ preventScroll: true });
    } catch (err) {
      searchInput.focus();
    }
  }

  renderList();

  return {
    element,
    update: renderList,
    focusSearch,
  };
}
