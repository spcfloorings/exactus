// Single persistence facade. UI and screens only talk to this module; the
// backend is IndexedDB in the browser (storage_web.js) and Filesystem in the
// APK (storage_native.js, Phase 8). Every project is stored as an independent
// JSON record. The global "Materiales de Exactus" preconfigurations are stored
// app-wide (outside project JSON) as independent records: they persist
// between projects and are never exported/imported with a project. Nothing
// here depends on synchronous web storage APIs.
//
// Profiles (one active per device): every project record carries `profile`
// ('' = OPEN profile, default for legacy projects/demo; else normalized
// username). listProjects() returns ONLY the active profile's projects and
// saveProject() stamps new records (no `profile` property) with the active
// profile while keeping an explicit profile on existing projects. Materials
// and roles stay global.

import { isNativePlatform } from '../env/platform.js';
import { cloneJson, normalizeProject } from '../core/model.js';
import { ACTIVE_PROFILE_META_KEY, normalizeProfileKey } from '../core/profile.js';
import { normalizeMaterialPreset, sortMaterialPresets } from '../data/material_presets.js';
import {
  LEGACY_SEED_IDS,
  MATERIALS_SEED_META_KEY,
  MATERIALS_SEED_VERSION,
  createMaterialsSeed,
} from '../data/materials_seed.js';
import { createWebBackend } from './storage_web.js';
import { createNativeBackend } from './storage_native.js';

let backend = null;
let initPromise = null;

// One-time tolerant migration: legacy project records without `profile` (or
// with an unnormalized one) are stored under the OPEN profile key ''. The
// record keeps its updatedAt (list order is unchanged). Records that already
// carry a normalized profile are not rewritten. Never blocks app start.
async function ensureProjectProfiles(store) {
  let raw;
  try {
    raw = await store.getAllProjects();
  } catch (err) {
    return;
  }
  for (const item of Array.isArray(raw) ? raw : []) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const key = normalizeProfileKey(item.profile);
    if (typeof item.profile === 'string' && item.profile === key) continue;
    try {
      await store.saveProject({ ...item, profile: key });
    } catch (err) {
      // A record that cannot be rewritten is still normalized on read.
    }
  }
}

// One-time catalog seed/migration driven by the meta marker
// 'materialsSeedVersion' (meta record in storage; no IndexedDB version bump).
// When the stored catalog does not have the current seed yet (v6 -> v7
// included): the six legacy Spanish base materials (mat_floor, ... mat_custom)
// are removed, every seed item is written with the current (v7) definition
// preserving only its stored `hidden` flag, and user-created materials (ids
// not in the seed) are normalized (legacy appliesTo converted to roles,
// appliesTo dropped) and saved. Idempotent: a failure before the marker is
// written is safe to retry.
async function ensureMaterialsSeed(store) {
  const stored = await store.getMeta(MATERIALS_SEED_META_KEY);
  if (Number(stored) >= MATERIALS_SEED_VERSION) return;
  const raw = await store.getAllMaterials();
  const existing = new Map();
  for (const item of Array.isArray(raw) ? raw : []) {
    if (item && typeof item === 'object' && typeof item.id === 'string' && item.id.trim()) {
      existing.set(item.id, item);
    }
  }
  for (const legacyId of LEGACY_SEED_IDS) {
    if (existing.has(legacyId)) {
      await store.deleteMaterial(legacyId);
      existing.delete(legacyId);
    }
  }
  const seedItems = createMaterialsSeed();
  const seedIds = new Set(seedItems.map((preset) => preset.id));
  for (const preset of seedItems) {
    const current = existing.get(preset.id);
    if (!current) {
      await store.saveMaterial(cloneJson(preset));
    } else {
      await store.saveMaterial({ ...cloneJson(preset), hidden: current.hidden === true });
    }
  }
  for (const [id, item] of existing) {
    if (seedIds.has(id)) continue;
    const normalized = normalizeMaterialPreset(item);
    if (normalized) await store.saveMaterial(cloneJson({ ...normalized, id }));
  }
  await store.setMeta(MATERIALS_SEED_META_KEY, MATERIALS_SEED_VERSION);
}

// Initializes the storage once. options.backend is only used by tests.
export function initStorage(options = {}) {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const chosen = options.backend || (isNativePlatform() ? createNativeBackend() : createWebBackend());
    await chosen.init();
    backend = chosen;
    await ensureProjectProfiles(chosen);
    await ensureMaterialsSeed(chosen);
    return chosen;
  })();
  return initPromise;
}

function requireBackend() {
  if (!backend) throw new Error('El almacenamiento no está inicializado.');
  return backend;
}

export function getStorageInfo() {
  return {
    ready: Boolean(backend),
    id: backend ? backend.id : null,
    label: backend ? backend.label : '',
  };
}

// Most recently updated first.
export function sortProjects(projects) {
  return [...projects].sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

// Active profile key: '' (OPEN) or the normalized username of the account.
export async function getActiveProfile() {
  const raw = await requireBackend().getMeta(ACTIVE_PROFILE_META_KEY);
  return normalizeProfileKey(raw);
}

// Every stored project regardless of profile (migrations/tests).
export async function listAllProjects() {
  const raw = await requireBackend().getAllProjects();
  return sortProjects((Array.isArray(raw) ? raw : []).map((item) => normalizeProject(item)));
}

// Only the projects that belong to the ACTIVE profile, most recent first.
export async function listProjects() {
  const active = await getActiveProfile();
  const all = await listAllProjects();
  return all.filter((project) => project.profile === active);
}

export async function getProject(id) {
  const raw = await requireBackend().getProject(id);
  return raw ? normalizeProject(raw) : null;
}

// Normalizes, stamps updatedAt and persists the project. New records (without
// a `profile` property) take the active profile; a project that already has
// its `profile` keeps it on every save (editing never moves it between
// profiles). Returns a saved copy.
export async function saveProject(project) {
  const now = new Date().toISOString();
  const source = project && typeof project === 'object' && !Array.isArray(project)
    ? cloneJson(project)
    : {};
  if (!Object.prototype.hasOwnProperty.call(source, 'profile')) {
    source.profile = await getActiveProfile();
  }
  const record = normalizeProject({
    ...source,
    name: project && typeof project.name === 'string' ? project.name : 'Proyecto sin título',
    createdAt: project && project.createdAt ? project.createdAt : now,
    updatedAt: now,
  });
  await requireBackend().saveProject(record);
  return cloneJson(record);
}

// Account rename: moves every project of `fromProfile` to `toProfile`
// keeping its id, data and updatedAt. Returns how many records changed.
export async function reassignProjectsProfile(fromProfile, toProfile) {
  const from = normalizeProfileKey(fromProfile);
  const to = normalizeProfileKey(toProfile);
  if (!from || !to || from === to) return 0;
  const raw = await requireBackend().getAllProjects();
  let changed = 0;
  for (const item of Array.isArray(raw) ? raw : []) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    if (normalizeProfileKey(item.profile) !== from) continue;
    if (!item.id) continue;
    const record = normalizeProject({ ...cloneJson(item), profile: to });
    if (typeof item.updatedAt === 'string' && item.updatedAt) record.updatedAt = item.updatedAt;
    await requireBackend().saveProject(cloneJson(record));
    changed += 1;
  }
  return changed;
}

// Account deletion: removes every project of that account profile. The OPEN
// profile ('') can never be bulk-deleted from here.
export async function deleteProjectsForProfile(profile) {
  const key = normalizeProfileKey(profile);
  if (!key) return 0;
  const raw = await requireBackend().getAllProjects();
  let removed = 0;
  for (const item of Array.isArray(raw) ? raw : []) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    if (normalizeProfileKey(item.profile) !== key) continue;
    if (!item.id) continue;
    await requireBackend().deleteProject(item.id);
    removed += 1;
  }
  return removed;
}

export async function deleteProject(id) {
  await requireBackend().deleteProject(id);
}

export async function getMeta(key) {
  const value = await requireBackend().getMeta(key);
  return value === undefined ? null : value;
}

export async function setMeta(key, value) {
  const safeValue = value === undefined ? null : cloneJson(value);
  await requireBackend().setMeta(key, safeValue);
  return safeValue;
}

// --- Global materials ("Materiales de Exactus") ------------------------------

// All global material preconfigurations normalized and sorted by name
// (Spanish collation).
export async function listMaterials() {
  const raw = await requireBackend().getAllMaterials();
  const items = (Array.isArray(raw) ? raw : [])
    .map((item) => normalizeMaterialPreset(item))
    .filter(Boolean);
  return sortMaterialPresets(items);
}

// Normalizes and persists one global material (fresh id when missing). Returns a copy.
export async function saveMaterial(material) {
  const normalized = normalizeMaterialPreset(material);
  if (!normalized) {
    throw new Error('El material no es válido: revisa el nombre y la configuración.');
  }
  await requireBackend().saveMaterial(cloneJson(normalized));
  return cloneJson(normalized);
}

export async function deleteMaterial(id) {
  if (typeof id !== 'string' || !id.trim()) return;
  await requireBackend().deleteMaterial(id.trim());
}
