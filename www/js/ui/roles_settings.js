// "Roles" settings card of Configuración de Exactus: simple editable list of
// the global role registry (base roles can be renamed but not deleted; custom
// roles in use by materials cannot be deleted). Each valid change updates the
// in-memory registry immediately (catalog/selectors subscribe) and persists
// through data/role_registry.js (storage meta). Pure DOM + callbacks.

import { el, replaceContent } from '../core/dom.js';
import {
  ROLE_LABEL_MAX,
  generateRoleId,
  getRoles,
  isBaseRole,
} from '../core/roles.js';
import { saveRolesRegistry } from '../data/role_registry.js';
import { listMaterials } from '../storage/storage.js';
import { badge, button, flash } from './components.js';

export const ROLE_EMPTY_ERROR = 'Escribe un nombre para el rol.';
export const ROLE_MAX_ERROR = `Usa como máximo ${ROLE_LABEL_MAX} caracteres en el rol.`;
export const ROLE_DUPLICATE_ERROR = 'Ya existe un rol con ese nombre.';

function foldLabel(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es').trim();
}

export function validateRoleLabel(raw, roles = getRoles(), ignoreId = null) {
  const label = typeof raw === 'string' ? raw.trim() : '';
  if (!label) return { ok: false, error: ROLE_EMPTY_ERROR };
  if (label.length > ROLE_LABEL_MAX) return { ok: false, error: ROLE_MAX_ERROR };
  const key = foldLabel(label);
  const duplicate = (Array.isArray(roles) ? roles : []).some((role) => (
    role && role.id !== ignoreId && foldLabel(role.label) === key
  ));
  if (duplicate) return { ok: false, error: ROLE_DUPLICATE_ERROR };
  return { ok: true, error: '', label };
}

export async function countMaterialsUsingRole(roleId) {
  if (typeof roleId !== 'string' || !roleId) return 0;
  try {
    const materials = await listMaterials();
    return (Array.isArray(materials) ? materials : [])
      .filter((preset) => Array.isArray(preset.roles) && preset.roles.includes(roleId))
      .length;
  } catch (err) {
    console.warn('[roles] No se pudo contar el uso del rol en materiales', err);
    return 0;
  }
}

export function usageNotice(count) {
  return `En uso por ${count} ${count === 1 ? 'material' : 'materiales'}.`;
}

export function createRolesSettings() {
  let flashTimer = null;
  const flashHost = el('div', { class: 'roles-card__flash', 'aria-live': 'polite', 'data-roles-flash': '' });
  const listHost = el('ul', { class: 'roles-list', 'data-roles-list': '' });

  function showFlash(tone, title, text) {
    replaceContent(flashHost, flash({ tone, title, text }));
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      flashTimer = null;
      if (flashHost.isConnected) replaceContent(flashHost, null);
    }, 4000);
  }

  function persist(next, errorNode) {
    // saveRolesRegistry updates the in-memory registry synchronously, then
    // persists through storage meta (async).
    return saveRolesRegistry(next).catch((err) => {
      const message = err && err.message ? err.message : 'No se pudo guardar el rol.';
      if (errorNode && errorNode.isConnected) {
        errorNode.textContent = message;
        errorNode.hidden = false;
      } else {
        showFlash('error', 'No se pudieron guardar los roles', message);
      }
      return null;
    });
  }

  function buildRow(role) {
    const base = isBaseRole(role.id);
    const errorId = `role-error-${role.id}`;
    const errorNode = el('p', {
      class: 'field__error role-row__error',
      id: errorId,
      role: 'alert',
      hidden: true,
    });
    errorNode.dataset.roleError = role.id;
    const input = el('input', {
      id: `role-label-${role.id}`,
      type: 'text',
      class: 'input role-row__input',
      maxlength: String(ROLE_LABEL_MAX),
      autocomplete: 'off',
      spellcheck: 'false',
      value: role.label,
      placeholder: 'Nombre del rol',
      title: 'Escribe el nombre del rol y pulsa Enter o sal de la casilla para guardarlo.',
      'aria-label': `Nombre del rol ${role.label}`,
      'aria-describedby': errorId,
    });
    input.dataset.roleInput = role.id;
    let savedLabel = role.label;
    function applyLabel(value, { save = true } = {}) {
      const check = validateRoleLabel(value, getRoles(), role.id);
      if (!check.ok) {
        errorNode.textContent = check.error;
        errorNode.hidden = false;
        return false;
      }
      errorNode.hidden = true;
      errorNode.textContent = '';
      if (check.label === savedLabel) return true;
      savedLabel = check.label;
      if (save) {
        const next = getRoles().map((item) => (item.id === role.id ? { ...item, label: check.label } : item));
        persist(next, errorNode);
      }
      return true;
    }
    input.addEventListener('input', () => { applyLabel(input.value); });
    input.addEventListener('change', () => {
      if (applyLabel(input.value)) input.value = input.value.trim();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      applyLabel(input.value);
      input.blur();
    });
    const delBtn = button({
      label: 'Eliminar',
      iconName: 'trash',
      variant: 'danger',
      className: 'role-row__delete',
      disabled: base,
      ariaLabel: base ? `El rol base ${role.label} no se puede eliminar` : `Eliminar rol ${role.label}`,
      onClick: () => { handleDelete(role, errorNode); },
    });
    delBtn.dataset.roleDelete = role.id;
    delBtn.dataset.tip = base
      ? 'Rol base — no se puede eliminar; puedes renombrarlo.'
      : 'Eliminar — quita este rol personalizado si ningún material lo usa.';
    return el('li', {
      class: 'role-row',
      'data-role-row': role.id,
      'data-role-base': base ? 'true' : 'false',
    },
      el('label', { class: 'role-row__label', for: input.id }, base ? 'Rol base' : 'Rol personalizado'),
      input,
      base ? badge({ label: 'Base', tone: 'neutral' }) : null,
      delBtn,
      errorNode);
  }

  async function handleDelete(role, errorNode) {
    if (isBaseRole(role.id)) return;
    errorNode.hidden = true;
    errorNode.textContent = '';
    const count = await countMaterialsUsingRole(role.id);
    if (count > 0) {
      errorNode.textContent = usageNotice(count);
      errorNode.hidden = false;
      return;
    }
    const next = getRoles().filter((item) => item.id !== role.id);
    const saving = persist(next, null);
    renderList();
    await saving;
  }

  function renderList() {
    replaceContent(listHost, getRoles().map((role) => buildRow(role)));
  }

  // --- Add a custom role ---
  const newInput = el('input', {
    id: 'roles-new-label',
    type: 'text',
    class: 'input roles-add__input',
    maxlength: String(ROLE_LABEL_MAX),
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: 'Nombre del rol nuevo (ej. Fachada, Baño)',
    'aria-label': 'Nombre del rol nuevo',
  });
  newInput.dataset.rolesNew = '';
  const newError = el('p', { class: 'field__error roles-add__error', role: 'alert', hidden: true, 'data-roles-new-error': '' });
  async function handleAdd() {
    const check = validateRoleLabel(newInput.value, getRoles());
    if (!check.ok) {
      newError.textContent = check.error;
      newError.hidden = false;
      newInput.focus();
      return;
    }
    newError.hidden = true;
    newError.textContent = '';
    const roles = getRoles();
    const next = [...roles, { id: generateRoleId(roles.map((role) => role.id)), label: check.label }];
    newInput.value = '';
    const saving = persist(next, newError);
    renderList();
    await saving;
    if (newInput.isConnected) newInput.focus();
  }
  const addBtn = button({
    label: 'Agregar rol',
    iconName: 'plus',
    variant: 'primary',
    className: 'roles-add__btn',
    onClick: () => { handleAdd(); },
  });
  addBtn.dataset.rolesAdd = 'true';
  addBtn.dataset.tip = 'Agregar rol — crea un rol personalizado para materiales y cálculos manuales.';
  newInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    handleAdd();
  });
  newInput.addEventListener('input', () => {
    if (!newError.hidden) {
      newError.hidden = true;
      newError.textContent = '';
    }
  });

  const element = el('section', {
    class: 'card roles-card',
    'data-roles-settings': '',
    'aria-labelledby': 'roles-card-title',
  },
  el('div', { class: 'card__body roles-card__body' },
    el('div', { class: 'roles-card__head' },
      el('h2', { class: 'roles-card__title', id: 'roles-card-title' }, 'Roles'),
      el('p', { class: 'roles-card__hint' },
        'Edita el nombre en la casilla de cada rol: se guarda al escribir un nombre válido, al pulsar Enter o al salir de la casilla. Los roles base no se pueden eliminar (sí renombrar) y un rol en uso por materiales no se puede borrar.')),
    flashHost,
    listHost,
    el('div', { class: 'roles-add' }, newInput, addBtn),
    newError));

  renderList();
  return { element, refresh: renderList };
}
