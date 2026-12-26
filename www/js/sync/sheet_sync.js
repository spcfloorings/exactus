// Google Sheet sync (Exactus -> master Apps Script Web App, optional upload).
// Pure logic lives in sheet_payload.js; network helpers in web_app.js; the
// account actions live in account_api.js. This module owns the saved
// settings, the offline retry queue and the auto-retry hooks. No DOM.
//
// SETTINGS: storage meta keys 'sheetSyncUrl' (master Web App URL ending in
// /exec) and 'sheetSyncToken' (same value as the TOKEN script property).
// Saved from Configuración de Exactus > Google Sheet (#/config/hoja) and
// shared by the web app and the APK (both go through storage.js
// getMeta/setMeta). One URL and one token serve every install; the health
// check (GET) expects {"ok":true,"service":"exactus-admin"}.
//
// ACCOUNT REQUIRED TO SEND: every upload authenticates with the active
// account's username (normalized profile key) and the session PIN stored by
// account_store.js (meta 'accountPin', erased on logout). The POST body is
// { token, action:'enviar', usuario, pin, project, measurements }. The OPEN
// profile ('' = no account) never sends and its queue is never processed.
// A missing PIN reports that the session must be started again.
//
// OFFLINE QUEUE (per profile): persisted as ONE JSON string in the meta key
// 'sheetSyncQueue' through storage.getMeta/setMeta (IndexedDB stays at v3).
// Each job stores the owner `usuario` (normalized profile key), the project +
// measurements payload WITHOUT token or PIN (merged at send/retry time), a
// short lastError, attempts and a `held` flag. Jobs are deduplicated per
// project WITHIN the same profile. Only jobs of the active profile with a
// session PIN are processed. A retryable failure (offline, network error,
// timeout, HTTP 5xx/429) keeps the job auto-retryable; a server rejection
// (invalid token, wrong PIN, blocked account, invalid payload, HTTP 4xx) is
// NOT auto-retried: the job stays queued with held=true and is only retried
// by the manual "Reintentar pendientes" button (or a new direct send).
// Legacy jobs without `usuario` are tolerated (sanitized with usuario:'')
// and never processed or shown from the OPEN profile. Renaming or deleting
// an account migrates/removes its jobs (migrateSheetQueueProfile /
// deleteSheetQueueProfile).

import { newId } from '../core/ids.js';
import { normalizeProject } from '../core/model.js';
import { normalizeProfileKey } from '../core/profile.js';
import { getActiveProfile, getMeta, setMeta } from '../storage/storage.js';
import { getActiveSession } from './account_store.js';
import { sendProject } from './account_api.js';
import {
  WEBAPP_MESSAGES,
  getWebAppJson,
  resolveTimeout,
  validateWebAppUrl,
} from './web_app.js';
import {
  buildSheetContent,
  buildSheetEnvioPayload,
  buildSheetPayload,
} from './sheet_payload.js';

export const SHEET_URL_META_KEY = 'sheetSyncUrl';
export const SHEET_TOKEN_META_KEY = 'sheetSyncToken';
export const SHEET_QUEUE_META_KEY = 'sheetSyncQueue';
export const SHEET_SEND_TIMEOUT_MS = 20000;
export const SHEET_PROBE_TIMEOUT_MS = 12000;
export const SHEET_MAX_QUEUE = 50;
export const WEBAPP_SERVICE = 'exactus-admin';

export const SHEET_MESSAGES = Object.freeze({
  notConfigured: 'Configura la URL del Web App y el token en Configuración › Google Sheet antes de enviar.',
  invalidUrl: WEBAPP_MESSAGES.invalidUrl,
  invalidUrlEmpty: WEBAPP_MESSAGES.invalidUrlEmpty,
  timeout: WEBAPP_MESSAGES.timeout,
  offline: WEBAPP_MESSAGES.offline,
  notWebApp: WEBAPP_MESSAGES.notWebApp,
  noAccount: 'Necesitas una cuenta para enviar. Crea una cuenta o inicia sesión en Configuración › Cuenta.',
  noSession: 'Vuelve a iniciar sesión en Configuración › Cuenta para continuar.',
});

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function trimmed(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function shortError(value) {
  return String(value || '').slice(0, 300);
}

// --- Settings -----------------------------------------------------------------

export function validateSheetUrl(raw) {
  return validateWebAppUrl(raw);
}

export function isSheetConfigured(settings) {
  const source = isObject(settings) ? settings : {};
  return Boolean(trimmed(source.url) && trimmed(source.token));
}

// Tolerant read: storage failures return empty fields so screens still paint.
export async function loadSheetSettings() {
  try {
    const [rawUrl, rawToken] = await Promise.all([
      getMeta(SHEET_URL_META_KEY),
      getMeta(SHEET_TOKEN_META_KEY),
    ]);
    return {
      url: typeof rawUrl === 'string' ? rawUrl.trim() : '',
      token: typeof rawToken === 'string' ? rawToken.trim() : '',
    };
  } catch (err) {
    return { url: '', token: '' };
  }
}

// Validates the URL (must be empty or http/https) and persists both values.
export async function saveSheetSettings({ url = '', token = '' } = {}) {
  const rawUrl = trimmed(url);
  let nextUrl = '';
  if (rawUrl) {
    const check = validateSheetUrl(rawUrl);
    if (!check.ok) throw new Error(check.error);
    nextUrl = check.url;
  }
  const nextToken = trimmed(token);
  await setMeta(SHEET_URL_META_KEY, nextUrl);
  await setMeta(SHEET_TOKEN_META_KEY, nextToken);
  return { url: nextUrl, token: nextToken };
}

// --- Connection probe (GET health check) ----------------------------------------

// GET <url>/exec: expects {"ok":true,"service":"exactus-admin"} (master Web App).
export async function probeSheetConnection(url, options = {}) {
  const check = validateSheetUrl(url);
  if (!check.ok) return { ok: false, error: check.error };
  const result = await getWebAppJson(check.url, {
    fetchImpl: options.fetchImpl,
    timeoutMs: resolveTimeout(options, SHEET_PROBE_TIMEOUT_MS),
  });
  if (!result.ok) return { ok: false, error: result.error };
  if (result.data.ok !== true || result.data.service !== WEBAPP_SERVICE) {
    return { ok: false, error: SHEET_MESSAGES.notWebApp };
  }
  return {
    ok: true,
    service: WEBAPP_SERVICE,
    message: 'Conexión correcta: el Web App maestro de Exactus respondió.',
  };
}

// --- Send one payload (POST JSON text/plain, no preflight) ----------------------

export async function sendSheetPayload(url, payload, options = {}) {
  return sendProject({ url }, payload, options);
}

// --- Offline queue (meta key 'sheetSyncQueue' = JSON string array) ------------

function sanitizeJob(raw) {
  if (!isObject(raw) || !isObject(raw.project)) return null;
  // IDPROYECTO is optional: blank IDs are valid and resolved in the sheet.
  const idProyecto = trimmed(raw.idProyecto) || trimmed(raw.project.idProyecto);
  const attempts = Number(raw.attempts);
  const owner = raw.usuario !== undefined ? raw.usuario : raw.profile;
  return {
    id: trimmed(raw.id) || newId('sheetjob'),
    usuario: normalizeProfileKey(owner), // '' = legacy job, never processed
    projectId: trimmed(raw.projectId),
    projectName: trimmed(raw.projectName) || trimmed(raw.project.nombre) || 'Proyecto',
    idProyecto,
    createdAt: trimmed(raw.createdAt) || new Date().toISOString(),
    updatedAt: trimmed(raw.updatedAt) || trimmed(raw.createdAt) || '',
    attempts: Number.isFinite(attempts) && attempts >= 0 ? Math.floor(attempts) : 0,
    held: raw.held === true,
    lastError: shortError(raw.lastError),
    project: raw.project,
    measurements: Array.isArray(raw.measurements) ? raw.measurements : [],
  };
}

// Every stored job (all profiles + legacy ones). Tolerant to corrupt meta.
export async function loadSheetQueue() {
  let raw;
  try {
    raw = await getMeta(SHEET_QUEUE_META_KEY);
  } catch (err) {
    return [];
  }
  let list = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch (err) {
      list = [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list.map(sanitizeJob).filter(Boolean);
}

async function persistQueue(queue) {
  await setMeta(SHEET_QUEUE_META_KEY, JSON.stringify(queue));
}

function sameProject(job, projectId, idProyecto, projectName) {
  if (projectId) return job.projectId === projectId;
  if (idProyecto) return job.idProyecto === idProyecto;
  const name = trimmed(projectName);
  return Boolean(name) && job.projectName === name;
}

// Adds (or replaces) the pending job of one project for the owner profile.
// The stored payload never includes the token or the PIN. A blank IDPROYECTO
// is allowed (the sheet matches by project name).
export async function enqueueSheetJob(project, payload, errorMessage, usuario) {
  const source = isObject(project) ? project : {};
  const owner = normalizeProfileKey(usuario);
  const projectId = trimmed(source.id);
  const content = isObject(payload) && isObject(payload.project)
    ? {
      project: payload.project,
      measurements: Array.isArray(payload.measurements) ? payload.measurements : [],
    }
    : buildSheetContent(source);
  const idProyecto = trimmed(content.project.idProyecto);
  const projectName = trimmed(source.name) || trimmed(content.project.nombre) || 'Proyecto';
  const queue = await loadSheetQueue();
  const matches = (job) => job.usuario === owner && sameProject(job, projectId, idProyecto, projectName);
  const previous = queue.find(matches);
  const now = new Date().toISOString();
  const job = {
    id: newId('sheetjob'),
    usuario: owner,
    projectId,
    projectName,
    idProyecto,
    createdAt: now,
    updatedAt: now,
    attempts: previous ? (previous.attempts || 0) + 1 : 1,
    held: false,
    lastError: shortError(errorMessage),
    project: content.project,
    measurements: content.measurements,
  };
  const next = queue.filter((item) => !matches(item));
  next.push(job);
  while (next.length > SHEET_MAX_QUEUE) next.shift();
  await persistQueue(next);
  return job;
}

// Removes queued jobs of one project in one profile (owner defaults to the
// active profile). Only that profile's jobs are touched.
export async function removeQueuedJobForProject(projectId, usuario) {
  const id = trimmed(projectId);
  if (!id) return 0;
  const owner = usuario === undefined ? await getActiveProfile() : normalizeProfileKey(usuario);
  if (!owner) return 0;
  const queue = await loadSheetQueue();
  const next = queue.filter((job) => !(job.usuario === owner && job.projectId === id));
  if (next.length === queue.length) return 0;
  await persistQueue(next);
  return queue.length - next.length;
}

// A direct send was rejected by the server: any queued copy of that project
// in the same profile is held (not auto-retried) with the server message.
async function holdQueuedJobForProject(projectId, usuario, errorMessage) {
  const id = trimmed(projectId);
  const owner = normalizeProfileKey(usuario);
  if (!id || !owner) return 0;
  const queue = await loadSheetQueue();
  const now = new Date().toISOString();
  let changed = 0;
  const next = queue.map((job) => {
    if (job.usuario !== owner || job.projectId !== id) return job;
    changed += 1;
    return { ...job, held: true, lastError: shortError(errorMessage), updatedAt: now };
  });
  if (!changed) return 0;
  await persistQueue(next);
  return changed;
}

// Pending jobs of one profile (default: the active profile). The OPEN
// profile has no pending jobs: legacy jobs without usuario are never listed.
export async function getSheetQueueState(profile) {
  const owner = profile === undefined ? await getActiveProfile() : normalizeProfileKey(profile);
  const queue = await loadSheetQueue();
  const jobs = owner ? queue.filter((job) => job.usuario === owner) : [];
  return {
    count: jobs.length,
    jobs: jobs.map((job) => ({
      id: job.id,
      usuario: job.usuario,
      projectId: job.projectId,
      projectName: job.projectName,
      idProyecto: job.idProyecto,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      attempts: job.attempts,
      held: job.held,
      lastError: job.lastError,
    })),
  };
}

// Account rename: re-owns the queued jobs of the old profile key.
export async function migrateSheetQueueProfile(oldProfile, newProfile) {
  const from = normalizeProfileKey(oldProfile);
  const to = normalizeProfileKey(newProfile);
  if (!from || !to || from === to) return 0;
  const queue = await loadSheetQueue();
  let changed = 0;
  const next = queue.map((job) => {
    if (job.usuario !== from) return job;
    changed += 1;
    return { ...job, usuario: to };
  });
  if (!changed) return 0;
  await persistQueue(next);
  return changed;
}

// Account deletion: removes the queued jobs of that profile only.
export async function deleteSheetQueueProfile(profile) {
  const key = normalizeProfileKey(profile);
  if (!key) return 0;
  const queue = await loadSheetQueue();
  const next = queue.filter((job) => job.usuario !== key);
  const removed = queue.length - next.length;
  if (removed) await persistQueue(next);
  return removed;
}

// --- Sending one project and retrying the queue -------------------------------

// Sends the normalized project + its measurements to the configured master
// Web App with the active account's username + session PIN.
// Returns:
//   { ok:true, queued:false, proyecto, mediciones }
//   { ok:false, queued:false, code:'no-account'|'no-session'|'not-configured'
//       |'rejected'|'invalid'|'queue-failed', error }
//   { ok:false, queued:true, code:'queued', error, job }   (retryable failure)
// A server rejection is never queued and is reported verbatim; a queued copy
// of the same project (if any) is held for manual retry.
export async function sendProjectToSheet(project, options = {}) {
  let normalized;
  try {
    normalized = normalizeProject(project);
  } catch (err) {
    return {
      ok: false,
      queued: false,
      code: 'invalid',
      error: err && err.message ? err.message : 'El proyecto no es válido.',
    };
  }
  const session = await getActiveSession();
  if (!session.hasAccount) {
    return { ok: false, queued: false, code: 'no-account', error: SHEET_MESSAGES.noAccount };
  }
  if (!session.pin) {
    return { ok: false, queued: false, code: 'no-session', error: SHEET_MESSAGES.noSession };
  }
  const settings = await loadSheetSettings();
  if (!isSheetConfigured(settings)) {
    return { ok: false, queued: false, code: 'not-configured', error: SHEET_MESSAGES.notConfigured };
  }
  const payload = buildSheetPayload(normalized, settings.token, {
    usuario: session.usuario,
    pin: session.pin,
  });
  const response = await sendSheetPayload(settings.url, payload, options);
  if (response.ok) {
    try {
      await removeQueuedJobForProject(normalized.id, session.usuario);
    } catch (err) {
      // The upload already succeeded; a stale queued copy is retried idempotently.
    }
    return {
      ok: true,
      queued: false,
      proyecto: response.proyecto,
      mediciones: response.mediciones,
    };
  }
  if (response.retryable) {
    try {
      const job = await enqueueSheetJob(normalized, payload, response.error, session.usuario);
      return { ok: false, queued: true, code: 'queued', error: response.error, job };
    } catch (err) {
      return { ok: false, queued: false, code: 'queue-failed', error: response.error };
    }
  }
  // Server rejection (PIN/bloqueo, token, payload...): never queued, never
  // auto-retried. Hold an existing queued copy of this project, if any.
  try {
    await holdQueuedJobForProject(normalized.id, session.usuario, response.error);
  } catch (err) {
    // Holding the stale copy is best effort; the rejection is still reported.
  }
  return { ok: false, queued: false, code: 'rejected', error: response.error };
}

function queuePayloadForJob(job, settings, pin) {
  return buildSheetEnvioPayload(
    { project: job.project, measurements: job.measurements },
    settings.token,
    { usuario: job.usuario, pin },
  );
}

// One retry pass over the active profile's jobs. `auto` skips held jobs
// (server rejections are only retried manually).
async function runPending({ auto, options }) {
  const profile = await getActiveProfile();
  const queue = await loadSheetQueue();
  const active = profile ? queue.filter((job) => job.usuario === profile) : [];
  const result = { attempted: 0, sent: 0, failed: 0, remaining: active.length, lastError: '' };
  if (!active.length) return { result };

  const eligible = auto ? active.filter((job) => !job.held) : active;
  if (!eligible.length) return { result };

  const session = await getActiveSession();
  if (!session.hasAccount || !session.pin) {
    result.lastError = session.hasAccount ? SHEET_MESSAGES.noSession : SHEET_MESSAGES.noAccount;
    return { result };
  }
  const settings = await loadSheetSettings();
  if (!isSheetConfigured(settings)) {
    result.lastError = SHEET_MESSAGES.notConfigured;
    return { result };
  }

  const completedIds = new Set();
  const updated = new Map();
  for (const job of eligible) {
    const payload = queuePayloadForJob(job, settings, session.pin);
    result.attempted += 1;
    const response = await sendSheetPayload(settings.url, payload, options);
    if (response.ok) {
      result.sent += 1;
      completedIds.add(job.id);
    } else {
      result.failed += 1;
      result.lastError = response.error;
      updated.set(job.id, {
        ...job,
        attempts: (job.attempts || 0) + 1,
        lastError: shortError(response.error),
        updatedAt: new Date().toISOString(),
        held: response.retryable ? job.held : true,
      });
    }
  }

  // Rebuild the whole queue preserving other profiles and legacy jobs.
  const next = [];
  for (const job of queue) {
    if (completedIds.has(job.id)) continue;
    next.push(updated.get(job.id) || job);
  }
  try {
    await persistQueue(next);
  } catch (err) {
    // If persisting fails the old queue stays stored; uploads are idempotent.
    result.lastError = err && err.message ? err.message : result.lastError;
  }
  result.remaining = active.filter((job) => !completedIds.has(job.id)).length;
  return { result };
}

let retryInFlight = null;

function runPendingSerialized(auto, options) {
  if (retryInFlight) return retryInFlight;
  const task = runPending({ auto, options })
    .then(({ result }) => result)
    .finally(() => {
      retryInFlight = null;
    });
  retryInFlight = task;
  return task;
}

// Manual retry ("Reintentar pendientes"): every job of the active profile,
// including held ones, sent FIFO with the current URL/token/session PIN.
// Returns { attempted, sent, failed, remaining, lastError }.
export function retryPendingSheetJobs(options = {}) {
  return runPendingSerialized(false, options);
}

// Non-blocking auto retry (app start / back online): no-op when the active
// profile has no auto-retryable jobs; never throws.
export async function tryAutoRetrySheetQueue(options = {}) {
  const empty = { attempted: 0, sent: 0, failed: 0, remaining: 0, lastError: '' };
  try {
    const result = await runPendingSerialized(true, options);
    return { ...empty, ...result };
  } catch (err) {
    return { ...empty, lastError: err && err.message ? err.message : '' };
  }
}

let autoRetryRegistered = false;

// Registers the window 'online' listener once and kicks off one retry pass.
export function initSheetAutoRetry() {
  if (!autoRetryRegistered && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    autoRetryRegistered = true;
    window.addEventListener('online', () => {
      tryAutoRetrySheetQueue();
    });
  }
  tryAutoRetrySheetQueue();
}
