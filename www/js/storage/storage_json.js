// JSON backup for a single project: string serialization/parsing plus small
// browser helpers to download and read files. Always available as a fallback
// (rule 8); it does not touch the storage backend directly.

import { cloneJson, normalizeProject } from '../core/model.js';

export const PROJECT_FILE_APP = 'exactus';
export const PROJECT_FILE_KIND = 'project';
export const PROJECT_FILE_VERSION = 1;

export function serializeProject(project) {
  // Export always writes the normalized project (legacy 'sketch' measurements
  // become 'measured' with their drawing preserved). The owner profile is
  // device-local: it is stripped from the export so a backup neither leaks
  // nor restores another profile (import re-tags with the active profile).
  let normalized = project;
  try {
    normalized = normalizeProject(project);
  } catch (err) {
    normalized = cloneJson(project);
  }
  const exportable = cloneJson(normalized);
  if (exportable && typeof exportable === 'object' && !Array.isArray(exportable)) {
    delete exportable.profile;
  }
  const payload = {
    app: PROJECT_FILE_APP,
    kind: PROJECT_FILE_KIND,
    schemaVersion: PROJECT_FILE_VERSION,
    exportedAt: new Date().toISOString(),
    project: exportable,
  };
  return JSON.stringify(payload, null, 2);
}

// Accepts the export envelope ({ app, kind, project }) or a raw project object.
// Returns { ok: true, project } or { ok: false, error }.
export function parseProjectJson(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return { ok: false, error: 'El archivo está vacío.' };
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    return { ok: false, error: 'El archivo no contiene JSON válido.' };
  }
  const candidate = data && typeof data === 'object' && !Array.isArray(data)
    && data.project && typeof data.project === 'object'
    ? data.project
    : data;
  try {
    const normalized = normalizeProject(candidate);
    // Any profile stored in the imported file is ignored: the import flow
    // re-tags the project with the active profile (prepareImportedProject).
    normalized.profile = '';
    return { ok: true, project: normalized };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : 'El JSON no corresponde a un proyecto de Exactus.' };
  }
}

export function projectFileName(project) {
  const rawName = project && typeof project.name === 'string' ? project.name : 'proyecto';
  const slug = rawName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase() || 'proyecto';
  const stamp = new Date().toISOString().slice(0, 10);
  return `exactus-${slug}-${stamp}.json`;
}

// Triggers a browser download (in the APK, Phase 8 will route through Share).
export function downloadProjectJson(project) {
  const blob = new Blob([serializeProject(project)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = projectFileName(project);
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return link.download;
}

export async function readProjectFile(file) {
  if (!file) return { ok: false, error: 'No se seleccionó ningún archivo.' };
  try {
    const text = await file.text();
    return parseProjectJson(text);
  } catch (err) {
    return { ok: false, error: 'No se pudo leer el archivo seleccionado.' };
  }
}
