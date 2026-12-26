// Local account session store: the single active profile per device, the
// session PIN kept for syncing, and the cached list of the active profile's
// projects (state.projects).
//
// Storage keys (always through storage.js getMeta/setMeta, never direct
// localStorage):
//   'activeProfile' -> '' (OPEN profile) or normalized username
//   'accountPin'    -> 4-digit PIN of the active account (cleared on logout)
// Switching profiles reloads state.projects from storage and notifies
// listeners ('state:change' + 'profile:change') without restarting the app.

import { emit, setState } from '../core/state.js';
import {
  ACCOUNT_PIN_META_KEY,
  ACTIVE_PROFILE_META_KEY,
  OPEN_PROFILE,
  isValidPin,
  normalizeProfileKey,
} from '../core/profile.js';
import {
  deleteProjectsForProfile,
  getActiveProfile,
  getMeta,
  listProjects,
  reassignProjectsProfile,
  setMeta,
} from '../storage/storage.js';

function sanitizePin(value) {
  const pin = typeof value === 'string' ? value.trim() : '';
  return isValidPin(pin) ? pin : '';
}

export async function getAccountPin() {
  return sanitizePin(await getMeta(ACCOUNT_PIN_META_KEY));
}

// { profile, usuario, pin, hasAccount }: usuario is the normalized username
// sent to the master Web App; pin is '' after logout or without account.
export async function getActiveSession() {
  const profile = normalizeProfileKey(await getActiveProfile());
  if (!profile) {
    return { profile: OPEN_PROFILE, usuario: '', pin: '', hasAccount: false };
  }
  const pin = await getAccountPin();
  return { profile, usuario: profile, pin, hasAccount: true };
}

// Reloads state.activeProfile + state.projects for the active profile and
// notifies listeners (no PIN exposed in the event).
export async function refreshActiveProfile() {
  const profile = normalizeProfileKey(await getActiveProfile());
  const projects = await listProjects();
  setState({ activeProfile: profile, projects });
  emit('profile:change', { profile, hasAccount: Boolean(profile) });
  return { profile, projects };
}

// App start: paints the cached profile and its projects.
export async function initAccountStore() {
  return refreshActiveProfile();
}

// Login / account creation succeeded: start the session in that profile.
export async function activateAccount(profile, pin) {
  const key = normalizeProfileKey(profile);
  if (!key) throw new Error('El perfil de la cuenta no es válido.');
  await setMeta(ACTIVE_PROFILE_META_KEY, key);
  await setMeta(ACCOUNT_PIN_META_KEY, sanitizePin(pin));
  const refreshed = await refreshActiveProfile();
  return { ...refreshed, usuario: key };
}

// PIN change: only the stored session PIN is updated.
export async function updateSessionPin(pin) {
  const profile = await getActiveProfile();
  if (!profile) return '';
  const value = sanitizePin(pin);
  await setMeta(ACCOUNT_PIN_META_KEY, value);
  return value;
}

// Logout: back to the OPEN profile; the account's local projects stay stored
// under their profile and the saved PIN is erased.
export async function logoutAccount() {
  await setMeta(ACCOUNT_PIN_META_KEY, '');
  await setMeta(ACTIVE_PROFILE_META_KEY, OPEN_PROFILE);
  return refreshActiveProfile();
}

// Username change: moves the account's local projects to the new profile key
// and updates the active profile (the stored PIN stays valid). The offline
// queue is migrated by the caller (sheet_sync.migrateSheetQueueProfile).
export async function renameLocalProfile(oldProfile, newProfile) {
  const from = normalizeProfileKey(oldProfile);
  const to = normalizeProfileKey(newProfile);
  if (!from || !to) throw new Error('El perfil de la cuenta no es válido.');
  if (from === to) return { projects: 0, profile: to };
  const projects = await reassignProjectsProfile(from, to);
  const active = await getActiveProfile();
  if (active === from) {
    await setMeta(ACTIVE_PROFILE_META_KEY, to);
  }
  const refreshed = await refreshActiveProfile();
  return { projects, profile: refreshed.profile };
}

// Account deletion: removes the profile's local projects; if it is the active
// profile, clears the PIN and returns to the OPEN profile. The offline queue
// is purged by the caller (sheet_sync.deleteSheetQueueProfile).
export async function purgeLocalProfile(profile) {
  const key = normalizeProfileKey(profile);
  if (!key) return { projects: 0 };
  const projects = await deleteProjectsForProfile(key);
  const active = await getActiveProfile();
  if (active === key) {
    await setMeta(ACCOUNT_PIN_META_KEY, '');
    await setMeta(ACTIVE_PROFILE_META_KEY, OPEN_PROFILE);
  }
  await refreshActiveProfile();
  return { projects };
}
