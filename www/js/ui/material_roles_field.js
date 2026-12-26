// Shared "Superficies donde se usa" role checkbox group for material forms
// (wizard step 2 and the global material form). Empty selection = General
// (offered in every compatible calculation of its magnitudes). Pure DOM
// builder: the caller owns state and reads selectedRoles().

import { el } from '../core/dom.js';
import { getRoles, normalizeRoles } from '../core/roles.js';

export const ROLES_LABEL = 'Superficies donde se usa';

// Help text uses the current registry labels (renaming a role updates it).
export function rolesHint() {
  const labels = getRoles().map((role) => role.label).filter(Boolean);
  const list = labels.length > 1
    ? `${labels.slice(0, -1).join(', ')} o ${labels[labels.length - 1]}`
    : (labels[0] || 'Piso, Pared, Techo o Línea');
  return `Opcional: marca ${list} según donde se use el material. Sin marcar = General (se ofrece en todos los cálculos compatibles por magnitud y modo).`;
}

export function createRolesField({
  idPrefix = 'material-role',
  value = [],
  label = ROLES_LABEL,
  hint = null,
  header = true,
  attr = 'data-material-role',
  errorAttr = 'data-material-role-error',
  onChange = null,
} = {}) {
  const hintText = hint === null || hint === undefined ? rolesHint() : hint;
  const chosen = new Set(normalizeRoles(value));
  const grid = el('div', { class: 'preset-applies__grid' });
  const inputs = new Map();
  for (const role of getRoles()) {
    const id = role.id;
    const input = el('input', { id: `${idPrefix}-${id}`, type: 'checkbox' });
    input.setAttribute(attr, id);
    input.checked = chosen.has(id);
    inputs.set(id, input);
    grid.appendChild(el('label', { class: 'mat-check', 'data-material-role-label': id },
      input,
      el('span', { class: 'mat-check__text' },
        el('span', { class: 'mat-check__title' }, role.label))));
  }
  const errorNode = el('p', { class: 'field__error', role: 'alert', hidden: true });
  if (errorAttr) errorNode.setAttribute(errorAttr, 'roles');
  function selectedRoles() {
    return Array.from(inputs.entries())
      .filter(([, input]) => input.checked)
      .map(([id]) => id);
  }
  function clearError() {
    errorNode.hidden = true;
    errorNode.textContent = '';
  }
  function showError(message) {
    errorNode.textContent = message || '';
    errorNode.hidden = !message;
  }
  if (typeof onChange === 'function') {
    for (const input of inputs.values()) {
      input.addEventListener('change', () => {
        clearError();
        onChange(selectedRoles());
      });
    }
  }
  const parts = [];
  if (header) {
    parts.push(el('span', { class: 'field__label' }, label));
    if (hintText) parts.push(el('p', { class: 'field__hint' }, hintText));
  }
  parts.push(grid, errorNode);
  const node = el('div', {
    class: 'preset-applies',
    role: 'group',
    'aria-label': label,
  }, ...parts);
  return { node, inputs, selectedRoles, errorNode, clearError, showError };
}
