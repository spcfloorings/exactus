// Pure DOM views of "Materiales de Exactus" (center panel of the Cálculos
// screen, rail item "Materiales de Exactus", and of the "Configuración de
// Exactus" screens): the
// searchable table/list of global material preconfigurations. Columns on
// wide screens (Nombre, Unidad, Precio, Superficies, Estado, Acciones); on
// narrow screens each row becomes a card with its own visible labels (the
// labels are hidden on wide screens by CSS). State, storage and modal control
// live in ui/materials_screen.js.

import { el } from '../core/dom.js';
import { formatMoney } from '../calc/costs.js';
import {
  FRAMING_APPROX_NOTE,
  magnitudeChipLabels,
  presetYieldText,
  rolesDisplayText,
  rolesLabels,
  searchMaterialPresets,
} from '../data/material_presets.js';
import { badge, button, emptyState } from './components.js';

function buildPriceNode(preset) {
  if (preset.unitPrice === null || preset.unitPrice === undefined || !Number.isFinite(Number(preset.unitPrice))) {
    return el('span', { 'data-preset-price': '', 'data-price-state': 'unpriced' },
      badge({ label: 'Sin cotizar', tone: 'warn' }));
  }
  return el('span', { class: 'preset-value preset-value--mono', 'data-preset-price': '', 'data-price-state': 'priced' },
    formatMoney(preset.unitPrice));
}

function buildRow({ preset, onEdit, onToggleHidden, onDelete }) {
  const hidden = preset.hidden === true;
  const labels = rolesLabels(preset);
  const magnitudeChips = magnitudeChipLabels(preset.magnitudes).map((label) => (
    el('span', { class: 'preset-chip' }, label)
  ));
  if (preset.framing === true) {
    magnitudeChips.push(el('span', { class: 'preset-chip preset-chip--framing' }, 'Madera de estructura'));
  }
  const yieldText = presetYieldText(preset);
  const editBtn = button({
    label: 'Editar',
    iconName: 'pencil',
    variant: 'secondary',
    className: 'preset-row__btn',
    ariaLabel: `Editar ${preset.name}`,
    onClick: () => { if (typeof onEdit === 'function') onEdit(preset); },
  });
  editBtn.dataset.presetAction = 'edit';
  editBtn.dataset.tip = 'Editar — cambia nombre, descripción, modo, parámetros, unidad, precio, superficies donde se usa u oculto.';

  const toggleBtn = button({
    label: hidden ? 'Mostrar' : 'Ocultar',
    variant: 'ghost',
    className: 'preset-row__btn',
    ariaLabel: `${hidden ? 'Mostrar' : 'Ocultar'} ${preset.name}`,
    onClick: () => { if (typeof onToggleHidden === 'function') onToggleHidden(preset); },
  });
  toggleBtn.dataset.presetAction = 'toggle';
  toggleBtn.dataset.tip = hidden
    ? 'Mostrar — vuelve a ofrecer este material en el selector de materiales.'
    : 'Ocultar — deja de ofrecer este material en el selector; las líneas ya creadas no cambian.';

  const deleteBtn = button({
    label: 'Borrar',
    iconName: 'trash',
    variant: 'danger',
    className: 'preset-row__btn',
    ariaLabel: `Borrar ${preset.name}`,
    onClick: () => { if (typeof onDelete === 'function') onDelete(preset); },
  });
  deleteBtn.dataset.presetAction = 'delete';
  deleteBtn.dataset.tip = 'Borrar — elimina la preconfiguración global después de confirmar; las líneas de los proyectos conservan su copia.';

  const chips = labels.length
    ? el('div', { class: 'preset-chips', 'data-preset-roles': labels.join('|') },
      labels.map((label) => el('span', { class: 'preset-chip' }, label)))
    : el('span', {
      class: 'preset-value preset-value--muted',
      'data-preset-roles': preset.framing === true ? 'framing' : 'general',
    }, rolesDisplayText(preset));

  return el('li', {
    class: hidden ? 'preset-row preset-row--hidden' : 'preset-row',
    'data-material-preset-id': preset.id,
    'data-preset-hidden': hidden ? 'true' : 'false',
  },
  el('div', { class: 'preset-cell preset-cell--name' },
    el('span', { class: 'preset-cell__label' }, 'Nombre'),
    el('div', { class: 'preset-cell__main' },
      el('span', { class: 'preset-name-row' },
        el('span', { class: 'preset-name', 'data-preset-name': '' }, preset.name),
        preset.brand ? el('span', { class: 'preset-brand', 'data-preset-brand': '' }, `· ${preset.brand}`) : null),
      preset.description ? el('p', { class: 'preset-desc' }, preset.description) : null,
      preset.framing === true
        ? el('p', { class: 'approx-note preset-approx', 'data-preset-framing-note': '' }, FRAMING_APPROX_NOTE)
        : null,
      yieldText
        ? el('p', { class: 'preset-yield', 'data-preset-yield': '' },
          yieldText === 'Se pide al usar' ? 'Rinde: se pide al usar' : yieldText)
        : null,
      magnitudeChips.length
        ? el('div', { class: 'preset-chips', 'data-preset-magnitudes': '' }, magnitudeChips)
        : null)),
  el('div', { class: 'preset-cell preset-cell--unit' },
    el('span', { class: 'preset-cell__label' }, 'Unidad'),
    el('span', { class: 'preset-value', 'data-preset-unit': '' }, preset.unit)),
  el('div', { class: 'preset-cell preset-cell--price' },
    el('span', { class: 'preset-cell__label' }, 'Precio'),
    buildPriceNode(preset)),
  el('div', { class: 'preset-cell preset-cell--applies', 'data-preset-cell': 'roles' },
    el('span', { class: 'preset-cell__label' }, 'Superficies'),
    chips),
  el('div', { class: 'preset-cell preset-cell--status' },
    el('span', { class: 'preset-cell__label' }, 'Estado'),
    el('span', { 'data-preset-status': '' },
      badge({ label: hidden ? 'Oculto' : 'Visible', tone: hidden ? 'neutral' : 'ok', dot: !hidden }))),
  el('div', { class: 'preset-cell preset-cell--actions' }, editBtn, toggleBtn, deleteBtn));
}

// Table/list content for the current query. callbacks:
// { onEdit(preset), onToggleHidden(preset), onDelete(preset) }.
export function buildPresetsTable({
  presets = [],
  query = '',
  onEdit = null,
  onToggleHidden = null,
  onDelete = null,
} = {}) {
  const list = Array.isArray(presets) ? presets : [];
  if (!list.length) {
    return el('div', { class: 'presets-empty', 'data-presets-empty': 'none' },
      emptyState({
        iconName: 'tag',
        title: 'Sin materiales',
        text: 'Aún no hay materiales en Materiales de Exactus. Usa «Agregar material» para crear el primero: quedará disponible en todos los proyectos de este dispositivo.',
      }));
  }
  const filtered = searchMaterialPresets(list, query);
  if (!filtered.length) {
    return el('div', { class: 'presets-empty', 'data-presets-empty': 'search' },
      emptyState({
        iconName: 'search',
        title: 'Sin resultados',
        text: 'Ningún material coincide con la búsqueda. Prueba con otro nombre, unidad, magnitud, rendimiento, superficie o cálculo.',
      }));
  }

  const head = el('div', { class: 'preset-head', 'aria-hidden': 'true' },
    el('span', { class: 'preset-head__cell preset-head__cell--name' }, 'Nombre'),
    el('span', { class: 'preset-head__cell' }, 'Unidad'),
    el('span', { class: 'preset-head__cell' }, 'Precio'),
    el('span', { class: 'preset-head__cell' }, 'Superficies'),
    el('span', { class: 'preset-head__cell' }, 'Estado'),
    el('span', { class: 'preset-head__cell preset-head__cell--actions' }, 'Acciones'));

  const rows = el('ul', { class: 'preset-list', 'data-preset-list': '' });
  for (const preset of filtered) {
    rows.appendChild(buildRow({ preset, onEdit, onToggleHidden, onDelete }));
  }

  return el('div', { class: 'presets-result' },
    el('p', { class: 'presets-count', 'data-presets-count': '', 'aria-live': 'polite' },
      `Mostrando ${filtered.length} de ${list.length} ${list.length === 1 ? 'material' : 'materiales'}`),
    el('div', { class: 'preset-table' }, head, rows));
}
