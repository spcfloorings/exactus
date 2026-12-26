// Surface role taxonomy and global editable role registry shared by drawing
// elements, calculations and materials. Pure in-memory state (no DOM and no
// storage imports): data/role_registry.js persists it through storage.js.
//
// Base roles have fixed ids (floor, wall, ceiling, line) because drawing
// elements and drawing calculations derive them from geometry/formulas; their
// labels can be renamed. Custom roles have generated ids and are used by
// materials and manual calculations. An empty material/manual role list/field
// means "General".

import { newId } from './ids.js';

export const BASE_ROLE_IDS = Object.freeze(['floor', 'wall', 'ceiling', 'line']);
export const SURFACE_ROLE_IDS = BASE_ROLE_IDS;
export const ROLE_LABEL_MAX = 30;

export const ROLE_LABELS = Object.freeze({
  floor: 'Piso',
  wall: 'Pared',
  ceiling: 'Techo',
  line: 'Línea',
});

export const ELEMENT_ROLE_LABELS = Object.freeze({
  floor: 'Piso',
  wall: 'Pared',
  ceiling: 'Techo',
  line: 'Línea',
  door: 'Puerta',
  window: 'Ventana',
  dimension: 'Cota',
  annotation: 'Anotación',
});

// Legacy appliesTo (calcId list) -> base surface role map.
export const LEGACY_CALC_ROLE_MAP = Object.freeze({
  area_floor: 'floor',
  perimeter_floor: 'floor',
  area_ceiling: 'ceiling',
  perimeter_ceiling: 'ceiling',
  wall_area_face: 'wall',
  wall_area_all: 'wall',
  wall_length: 'wall',
  straight_runs: 'line',
});

// Calculation ids per base surface role (drawing calculations only).
export const ROLE_CALC_IDS = Object.freeze({
  floor: Object.freeze(['area_floor', 'perimeter_floor']),
  wall: Object.freeze(['wall_area_face', 'wall_area_all', 'wall_length']),
  ceiling: Object.freeze(['area_ceiling', 'perimeter_ceiling']),
  line: Object.freeze(['straight_runs']),
});

export function defaultRoles() {
  return BASE_ROLE_IDS.map((id) => ({ id, label: ROLE_LABELS[id] }));
}

export const DEFAULT_ROLES = Object.freeze(defaultRoles().map((role) => Object.freeze(role)));

let registry = defaultRoles();
const listeners = new Set();

function foldLabel(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es');
}

function cleanLabel(value) {
  return typeof value === 'string' ? value.trim().slice(0, ROLE_LABEL_MAX) : '';
}

function cleanId(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// Tolerant normalization of a stored registry: valid ids/labels, base ids
// always present (with their stored label when valid), duplicate labels
// dropped, canonical base order first.
export function normalizeRoleRegistry(raw) {
  const stored = new Map();
  for (const item of Array.isArray(raw) ? raw : []) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const id = cleanId(item.id);
    const label = cleanLabel(item.label);
    if (!id || !label || stored.has(id)) continue;
    stored.set(id, { id, label });
  }
  const used = new Set();
  const base = BASE_ROLE_IDS.map((id) => {
    const found = stored.get(id);
    let label = found ? found.label : ROLE_LABELS[id];
    if (used.has(foldLabel(label))) label = ROLE_LABELS[id];
    used.add(foldLabel(label));
    return { id, label };
  });
  const custom = [];
  for (const [id, item] of stored) {
    if (BASE_ROLE_IDS.includes(id)) continue;
    const key = foldLabel(item.label);
    if (used.has(key)) continue;
    used.add(key);
    custom.push({ id, label: item.label });
  }
  return [...base, ...custom];
}

export function getRoles() {
  return registry.map((role) => ({ ...role }));
}

export function getRole(id) {
  const found = registry.find((role) => role.id === id);
  return found ? { ...found } : null;
}

export function getRoleIds() {
  return registry.map((role) => role.id);
}

export function hasRole(id) {
  return typeof id === 'string' && registry.some((role) => role.id === id);
}

export function isBaseRole(id) {
  return typeof id === 'string' && BASE_ROLE_IDS.includes(id);
}

// Role id if it exists in the current registry; '' otherwise (tolerant).
export function normalizeRoleId(raw) {
  const id = cleanId(raw);
  return hasRole(id) ? id : '';
}

// Valid unique role ids in current registry order.
export function normalizeRoles(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const wanted = new Set();
  for (const id of list) {
    if (hasRole(id)) wanted.add(id);
  }
  return registry.map((role) => role.id).filter((id) => wanted.has(id));
}

// Backwards-compatible alias: any current registry role id is a surface role
// for materials/manual calculations; base roles are the drawing ones.
export function isSurfaceRole(id) {
  return hasRole(id);
}

// Legacy appliesTo list -> valid unique base roles (canonical order).
export function rolesFromAppliesTo(list) {
  const wanted = new Set();
  for (const calcId of Array.isArray(list) ? list : []) {
    const role = LEGACY_CALC_ROLE_MAP[calcId];
    if (role) wanted.add(role);
  }
  return normalizeRoles([...wanted]);
}

// All material-capable drawing calculation ids covered by the given roles.
export function calcIdsForRoles(roles) {
  const ids = [];
  for (const role of normalizeRoles(roles)) {
    for (const calcId of ROLE_CALC_IDS[role] || []) ids.push(calcId);
  }
  return ids;
}

export function generateRoleId(existing = getRoleIds()) {
  const taken = new Set(existing);
  let id = newId('role');
  while (taken.has(id)) id = newId('role');
  return id;
}

// Visible label of a role id from the current registry (fallback: default
// base label, then '').
export function roleLabel(id) {
  if (typeof id !== 'string' || !id) return '';
  const found = registry.find((role) => role.id === id);
  if (found) return found.label;
  return ROLE_LABELS[id] || '';
}

export function roleLabels(roles) {
  return normalizeRoles(roles).map((id) => roleLabel(id));
}

// Display label of a derived element role: base roles use the registry label
// (renamable); informational roles (door/window/dimension/annotation) keep
// their fixed label.
export function elementRoleLabel(role) {
  if (hasRole(role)) return roleLabel(role);
  return ELEMENT_ROLE_LABELS[role] || '';
}

// Dynamic Piso / Techo options for the element "Rol de superficie" control.
export function surfaceRoleOptions() {
  return [
    {
      value: 'floor',
      label: roleLabel('floor') || ROLE_LABELS.floor,
      tip: `${roleLabel('floor') || ROLE_LABELS.floor} — cuenta en los cálculos de esta superficie (área y perímetro).`,
    },
    {
      value: 'ceiling',
      label: roleLabel('ceiling') || ROLE_LABELS.ceiling,
      tip: `${roleLabel('ceiling') || ROLE_LABELS.ceiling} — cuenta en los cálculos de esta superficie (área y perímetro).`,
    },
  ];
}

// Replaces the in-memory registry (normalized) and notifies subscribers.
export function setRoleRegistry(next) {
  registry = normalizeRoleRegistry(next);
  const snapshot = getRoles();
  for (const listener of [...listeners]) {
    try {
      listener(snapshot);
    } catch (err) {
      console.error('[roles] Error en suscriptor de roles', err);
    }
  }
  return snapshot;
}

export function subscribeRoles(listener) {
  if (typeof listener !== 'function') return () => {};
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Derived role of a drawing element (no persisted role field exists).
// kind (room | wall | opening | dimension | shape) is optional and only
// disambiguates elements without a `type` field.
export function elementRole(element, kind = null) {
  if (!element || typeof element !== 'object' || Array.isArray(element)) return null;
  const type = typeof element.type === 'string' ? element.type : '';
  if (kind === 'annotation' || type === 'annotation') return 'annotation';
  if (type === 'door' || type === 'window') return type;
  if (kind === 'opening') return 'door';
  if (type === 'rect') return element.surface === 'ceiling' ? 'ceiling' : 'floor';
  if (type === 'line') return 'line';
  if (type === 'freehand' || type === 'polyline') return null;
  if (kind === 'dimension') return 'dimension';
  if (kind === 'room') return element.surface === 'ceiling' ? 'ceiling' : 'floor';
  if (kind === 'wall' || type === 'wall') return 'wall';
  if (kind === 'shape') return null;
  if (Array.isArray(element.points)) {
    return element.surface === 'ceiling' ? 'ceiling' : 'floor';
  }
  const hasA = Boolean(element.a || element.start);
  const hasB = Boolean(element.b || element.end);
  if (hasA && Object.prototype.hasOwnProperty.call(element, 'offset')) return 'dimension';
  if (hasA && hasB) return 'wall';
  return null;
}
