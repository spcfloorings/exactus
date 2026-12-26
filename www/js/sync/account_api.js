// Client of the Exactus master Web App account API (apps_script/codigo.gs).
// Same protocol as sheet_sync (see web_app.js): POST JSON as text/plain,
// redirect follow, timeout, no preflight; health check via GET.
//
// Actions:
//   crearCuenta    { token, action, usuario, pin } -> { ok, usuario }
//   iniciarSesion  { token, action, usuario, pin } -> { ok, usuario }
//   cambiarUsuario { token, action, usuario, pin, usuarioNuevo } -> { ok, usuario }
//   cambiarPin     { token, action, usuario, pin, pinNuevo } -> { ok }
//   eliminarCuenta { token, action, usuario, pin } -> { ok }
//   enviar         { token, action, usuario, pin, project, measurements }
//                  -> { ok, proyecto, mediciones }
// Every function returns { ok:true, ... } or { ok:false, retryable, error };
// server error texts are surfaced verbatim (they are already in Spanish).
// No storage access: settings ({ url, token }) are passed by the caller.

import { postWebAppJson } from './web_app.js';

export const ACCOUNT_TIMEOUT_MS = 20000;
export const SHEET_SEND_TIMEOUT_MS = 20000;

export const ACCOUNT_MESSAGES = Object.freeze({
  notConfigured: 'Configura la URL del Web App y el token en Configuración › Google Sheet antes de usar tu cuenta.',
  offline: 'Sin conexión a internet. Revisa tu red e inténtalo de nuevo.',
  timeout: 'Tiempo de espera agotado al conectar con el servicio de cuentas.',
  badResponse: 'El Web App no confirmó la solicitud.',
  sendNotConfirmed: 'El Web App no confirmó el envío.',
});

function trimmed(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function requestOptions(options, fallbackTimeout, messages = undefined) {
  const source = options && typeof options === 'object' ? options : {};
  const timeoutCandidate = Number(source.timeoutMs);
  const timeoutMs = Number.isFinite(timeoutCandidate) && timeoutCandidate > 0
    ? timeoutCandidate
    : fallbackTimeout;
  let resolvedMessages;
  if (messages === false) resolvedMessages = undefined; // generic Web App wording
  else if (messages && typeof messages === 'object') resolvedMessages = messages;
  else resolvedMessages = { offline: ACCOUNT_MESSAGES.offline, timeout: ACCOUNT_MESSAGES.timeout };
  return { fetchImpl: source.fetchImpl, timeoutMs, messages: resolvedMessages };
}

async function postAction(settings, action, fields = {}, options = {}) {
  const source = settings && typeof settings === 'object' ? settings : {};
  const body = { token: trimmed(source.token), action, ...fields };
  const response = await postWebAppJson(source.url, body, requestOptions(options, ACCOUNT_TIMEOUT_MS));
  if (!response.ok) {
    return { ok: false, retryable: response.retryable, error: response.error };
  }
  const data = response.data;
  if (data.ok !== true) {
    const message = typeof data.error === 'string' && data.error.trim()
      ? data.error.trim()
      : ACCOUNT_MESSAGES.badResponse;
    return { ok: false, retryable: false, error: message };
  }
  return { ok: true, data };
}

function withUser(result, fallbackUser) {
  if (!result.ok) return result;
  const returned = result.data && typeof result.data.usuario === 'string' ? result.data.usuario.trim() : '';
  return { ok: true, usuario: returned || trimmed(fallbackUser) };
}

export async function createAccount(settings, { usuario, pin } = {}, options = {}) {
  const body = { usuario: trimmed(usuario), pin: trimmed(pin) };
  return withUser(await postAction(settings, 'crearCuenta', body, options), usuario);
}

export async function loginAccount(settings, { usuario, pin } = {}, options = {}) {
  const body = { usuario: trimmed(usuario), pin: trimmed(pin) };
  return withUser(await postAction(settings, 'iniciarSesion', body, options), usuario);
}

export async function changeUsername(settings, { usuario, pin, usuarioNuevo } = {}, options = {}) {
  const body = {
    usuario: trimmed(usuario),
    pin: trimmed(pin),
    usuarioNuevo: trimmed(usuarioNuevo),
  };
  return withUser(await postAction(settings, 'cambiarUsuario', body, options), usuarioNuevo);
}

export async function changePin(settings, { usuario, pin, pinNuevo } = {}, options = {}) {
  const body = { usuario: trimmed(usuario), pin: trimmed(pin), pinNuevo: trimmed(pinNuevo) };
  const result = await postAction(settings, 'cambiarPin', body, options);
  return result.ok ? { ok: true } : result;
}

export async function deleteAccount(settings, { usuario, pin } = {}, options = {}) {
  const body = { usuario: trimmed(usuario), pin: trimmed(pin) };
  const result = await postAction(settings, 'eliminarCuenta', body, options);
  return result.ok ? { ok: true } : result;
}

// "enviar": posts the complete payload built by sheet_payload.buildSheetPayload
// / buildSheetEnvioPayload and interprets the current response contract
// { ok:true, proyecto, mediciones }. Network failures use the generic
// "Google Sheet" wording (no custom messages).
export async function sendProject(settings, payload, options = {}) {
  const source = settings && typeof settings === 'object' ? settings : {};
  const response = await postWebAppJson(source.url, payload, requestOptions(options, SHEET_SEND_TIMEOUT_MS, false));
  if (!response.ok) {
    return { ok: false, retryable: response.retryable, error: response.error };
  }
  const data = response.data;
  if (data.ok !== true) {
    const message = typeof data.error === 'string' && data.error.trim()
      ? data.error.trim()
      : ACCOUNT_MESSAGES.sendNotConfirmed;
    return { ok: false, retryable: false, error: message };
  }
  const count = Number(data.mediciones);
  return {
    ok: true,
    proyecto: typeof data.proyecto === 'string' && data.proyecto
      ? data.proyecto
      : trimmed(payload && payload.project && payload.project.idProyecto),
    mediciones: Number.isFinite(count)
      ? count
      : (Array.isArray(payload && payload.measurements) ? payload.measurements.length : 0),
  };
}
