// High-level account operations used by the Cuenta screen
// (#/config/cuenta): local validation first, then the master Web App
// (requires connection and saved URL + token), then local session/profile
// updates (projects, offline queue) without restarting the app.
//
// Every flow returns { ok:true, ... } or:
//   { ok:false, code:'validation', field, error }   local validation
//   { ok:false, code:'offline', error }             no connection / network
//   { ok:false, code:'not-configured', error }      missing URL or token
//   { ok:false, code:'rejected', error }            server error, verbatim
// The PIN is only kept in the session meta (accountPin) for syncing.

import {
  PROFILE_MESSAGES,
  normalizeProfileKey,
  validatePinInput,
  validateUsernameInput,
} from '../core/profile.js';
import {
  ACCOUNT_MESSAGES,
  changePin as apiChangePin,
  changeUsername as apiChangeUsername,
  createAccount as apiCreateAccount,
  deleteAccount as apiDeleteAccount,
  loginAccount as apiLoginAccount,
} from './account_api.js';
import {
  activateAccount,
  getActiveSession,
  logoutAccount,
  purgeLocalProfile,
  renameLocalProfile,
  updateSessionPin,
} from './account_store.js';
import {
  deleteSheetQueueProfile,
  loadSheetSettings,
  migrateSheetQueueProfile,
} from './sheet_sync.js';

export { getActiveSession };

function fieldError(field, error) {
  return { ok: false, code: 'validation', field, error };
}

function offlineResult() {
  return { ok: false, code: 'offline', error: ACCOUNT_MESSAGES.offline };
}

async function checkOnline() {
  if (typeof navigator !== 'undefined' && navigator && navigator.onLine === false) {
    return offlineResult();
  }
  return null;
}

async function readSettings() {
  let settings = { url: '', token: '' };
  try {
    settings = await loadSheetSettings();
  } catch (err) {
    settings = { url: '', token: '' };
  }
  if (!settings.url || !settings.token) {
    return { ok: false, code: 'not-configured', error: ACCOUNT_MESSAGES.notConfigured };
  }
  return { ok: true, settings };
}

function requestFailure(result) {
  return {
    ok: false,
    code: result && result.retryable ? 'offline' : 'rejected',
    error: result && result.error ? result.error : 'Error inesperado.',
  };
}

// Crear cuenta: usuario, PIN y repetir PIN. On success the session starts in
// the new account profile and the project list is reloaded.
export async function createAccountFlow({ usuario = '', pin = '', pinRepetido = '' } = {}) {
  const name = validateUsernameInput(usuario);
  if (!name.ok) return fieldError('usuario', name.error);
  const secret = validatePinInput(pin);
  if (!secret.ok) return fieldError('pin', secret.error);
  if (String(pinRepetido).trim() !== secret.value) {
    return fieldError('pinRepetido', PROFILE_MESSAGES.pinMismatch);
  }
  const offline = await checkOnline();
  if (offline) return offline;
  const config = await readSettings();
  if (!config.ok) return config;

  const result = await apiCreateAccount(config.settings, { usuario: name.value, pin: secret.value });
  if (!result.ok) return requestFailure(result);
  const profile = normalizeProfileKey(result.usuario || name.value);
  await activateAccount(profile, secret.value);
  return { ok: true, profile, usuario: profile };
}

// Iniciar sesión: switches the active profile to that account. Its local
// projects (if any) reappear and the saved PIN stays for syncing.
export async function loginFlow({ usuario = '', pin = '' } = {}) {
  const name = validateUsernameInput(usuario);
  if (!name.ok) return fieldError('usuario', name.error);
  const secret = validatePinInput(pin);
  if (!secret.ok) return fieldError('pin', secret.error);
  const offline = await checkOnline();
  if (offline) return offline;
  const config = await readSettings();
  if (!config.ok) return config;

  const result = await apiLoginAccount(config.settings, { usuario: name.value, pin: secret.value });
  if (!result.ok) return requestFailure(result);
  const profile = normalizeProfileKey(result.usuario || name.value);
  await activateAccount(profile, secret.value);
  return { ok: true, profile, usuario: profile };
}

// Cambiar nombre de usuario: renames the remote account, then migrates the
// local projects and offline queue from the old profile key to the new one.
export async function renameUserFlow({ usuarioNuevo = '', pin = '' } = {}) {
  const session = await getActiveSession();
  if (!session.hasAccount) {
    return { ok: false, code: 'no-account', error: PROFILE_MESSAGES.noActiveAccount };
  }
  const name = validateUsernameInput(usuarioNuevo);
  if (!name.ok) return fieldError('usuarioNuevo', name.error);
  const secret = validatePinInput(pin);
  if (!secret.ok) return fieldError('pin', secret.error);
  const offline = await checkOnline();
  if (offline) return offline;
  const config = await readSettings();
  if (!config.ok) return config;

  const result = await apiChangeUsername(config.settings, {
    usuario: session.usuario,
    pin: secret.value,
    usuarioNuevo: name.value,
  });
  if (!result.ok) return requestFailure(result);
  const newKey = normalizeProfileKey(result.usuario || name.value);
  const oldKey = session.profile;
  let projects = 0;
  let queueJobs = 0;
  if (newKey && newKey !== oldKey) {
    const local = await renameLocalProfile(oldKey, newKey);
    projects = local.projects || 0;
    queueJobs = await migrateSheetQueueProfile(oldKey, newKey);
  }
  return {
    ok: true,
    profile: newKey || oldKey,
    usuario: newKey || oldKey,
    previous: oldKey,
    projects,
    queueJobs,
  };
}

// Cambiar PIN: updates the remote PIN and the local session PIN used to sync.
export async function changePinFlow({ pin = '', pinNuevo = '', pinRepetido = '' } = {}) {
  const session = await getActiveSession();
  if (!session.hasAccount) {
    return { ok: false, code: 'no-account', error: PROFILE_MESSAGES.noActiveAccount };
  }
  const current = validatePinInput(pin);
  if (!current.ok) return fieldError('pin', current.error);
  const next = validatePinInput(pinNuevo);
  if (!next.ok) return fieldError('pinNuevo', next.error);
  if (String(pinRepetido).trim() !== next.value) {
    return fieldError('pinRepetido', PROFILE_MESSAGES.pinMismatch);
  }
  const offline = await checkOnline();
  if (offline) return offline;
  const config = await readSettings();
  if (!config.ok) return config;

  const result = await apiChangePin(config.settings, {
    usuario: session.usuario,
    pin: current.value,
    pinNuevo: next.value,
  });
  if (!result.ok) return requestFailure(result);
  await updateSessionPin(next.value);
  return { ok: true };
}

// Cerrar sesión: local only. Back to the OPEN profile; the account's local
// projects stay stored and the saved PIN is erased.
export async function logoutFlow() {
  const refreshed = await logoutAccount();
  return { ok: true, profile: refreshed.profile };
}

// Eliminar cuenta: remote deletion first, then the local projects + offline
// queue of that profile are removed and the OPEN profile becomes active.
export async function deleteAccountFlow({ pin = '' } = {}) {
  const session = await getActiveSession();
  if (!session.hasAccount) {
    return { ok: false, code: 'no-account', error: PROFILE_MESSAGES.noActiveAccount };
  }
  const secret = validatePinInput(pin);
  if (!secret.ok) return fieldError('pin', secret.error);
  const offline = await checkOnline();
  if (offline) return offline;
  const config = await readSettings();
  if (!config.ok) return config;

  const result = await apiDeleteAccount(config.settings, {
    usuario: session.usuario,
    pin: secret.value,
  });
  if (!result.ok) return requestFailure(result);
  const local = await purgeLocalProfile(session.profile);
  const queueJobs = await deleteSheetQueueProfile(session.profile);
  return { ok: true, projects: local.projects || 0, queueJobs: queueJobs || 0 };
}
