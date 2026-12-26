// Active profile / local account identity helpers shared by storage, sync
// and UI. Pure module: no DOM, no storage and no network.
//
// A profile key is '' (OPEN_PROFILE, the local-only profile without account)
// or the normalized username (trimmed + lowercased) of the active account.
// Only ONE profile is active per device; projects, the offline upload queue
// and the saved session PIN belong to that profile.

export const OPEN_PROFILE = '';
export const ACTIVE_PROFILE_META_KEY = 'activeProfile';
export const ACCOUNT_PIN_META_KEY = 'accountPin';
export const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,24}$/;
export const PIN_PATTERN = /^\d{4}$/;

export const PROFILE_MESSAGES = Object.freeze({
  invalidUsername: 'Usuario inválido: usa de 3 a 24 caracteres entre letras sin acentos, números, punto, guion o guion bajo.',
  invalidPin: 'PIN inválido: debe tener exactamente 4 dígitos.',
  pinMismatch: 'Los PIN no coinciden. Repítelo.',
  noAccount: 'Necesitas una cuenta para enviar.',
  noActiveAccount: 'No hay una cuenta activa.',
});

export function normalizeProfileKey(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : OPEN_PROFILE;
}

export function trimUsername(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function isValidUsername(value) {
  return typeof value === 'string' && USERNAME_PATTERN.test(value);
}

export function isValidPin(value) {
  return typeof value === 'string' && PIN_PATTERN.test(value);
}

// Username typed by the user: trimmed, then 3-24 letters/digits/._-
export function validateUsernameInput(raw) {
  const value = trimUsername(raw);
  if (!isValidUsername(value)) return { ok: false, value, error: PROFILE_MESSAGES.invalidUsername };
  return { ok: true, value, error: '' };
}

// PIN typed by the user: trimmed, exactly 4 digits.
export function validatePinInput(raw) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (!isValidPin(value)) return { ok: false, value, error: PROFILE_MESSAGES.invalidPin };
  return { ok: true, value, error: '' };
}

// New PIN + confirmation (repeat must match the first PIN).
export function validateNewPin(rawPin, rawRepeat) {
  const first = validatePinInput(rawPin);
  if (!first.ok) return first;
  const repeat = typeof rawRepeat === 'string' ? rawRepeat.trim() : '';
  if (repeat !== first.value) return { ok: false, value: first.value, error: PROFILE_MESSAGES.pinMismatch };
  return first;
}

export function isAccountProfile(profile) {
  return normalizeProfileKey(profile) !== OPEN_PROFILE;
}

// Short discreet label for menus/summaries: 'Abierto' or the profile key.
export function profileLabel(profile) {
  return normalizeProfileKey(profile) || 'Abierto';
}
