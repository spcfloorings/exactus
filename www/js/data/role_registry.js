// Persistence of the global editable role registry (outside projects) through
// storage.getMeta/setMeta under the 'materialRoles' key. The in-memory registry
// lives in core/roles.js; screens and calculations read it synchronously.
// Loading is tolerant: without meta or if storage is unavailable, the default
// base roles stay in memory and the app keeps working.

import { getMeta, setMeta } from '../storage/storage.js';
import { getRoles, normalizeRoleRegistry, setRoleRegistry } from '../core/roles.js';

export const ROLES_META_KEY = 'materialRoles';

export async function loadRolesRegistry() {
  try {
    const stored = await getMeta(ROLES_META_KEY);
    if (stored !== null && stored !== undefined) {
      const list = Array.isArray(stored) ? stored : (stored && Array.isArray(stored.roles) ? stored.roles : null);
      if (list) setRoleRegistry(normalizeRoleRegistry(list));
    }
  } catch (err) {
    console.warn('[roles] No se pudieron leer los roles guardados; se usan los roles base.', err);
  }
  return getRoles();
}

// Normalizes and applies the registry in memory immediately, then persists it.
export async function saveRolesRegistry(next) {
  const normalized = setRoleRegistry(next);
  await setMeta(ROLES_META_KEY, normalized);
  return normalized;
}
