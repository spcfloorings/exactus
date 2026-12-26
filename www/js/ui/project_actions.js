// Shared project-level flows reused by the screens: duplicate the project,
// download its JSON backup and delete it (with the confirmation dialog).
// Each flow reads the freshest project from state, persists through storage.js
// and updates the state cache; screens only react to the returned result.

import { findProject, getState, removeProject, upsertProject } from '../core/state.js';
import { duplicateProject } from '../core/model.js';
import { deleteProject, saveProject } from '../storage/storage.js';
import { downloadProjectJson } from '../storage/storage_json.js';
import { confirmDialog } from './dialogs.js';

function pluralMeasurements(count) {
  return `${count} ${count === 1 ? 'medición' : 'mediciones'}`;
}

// Hash-less route of the full-screen "Datos del proyecto" screen. With
// { pricing: true } the screen focuses the costs/units section.
export function projectEditPath(projectId, { pricing = false } = {}) {
  return `/project/${projectId}/edit${pricing ? '?focus=pricing' : ''}`;
}

// Global "Configuración de Exactus" screen (app-wide; reached from the
// projects screen gear and from the project gear menu option).
export const CONFIG_PATH = '/config';

// Creates a copy with fresh ids and "(copia)" naming. The copy takes the
// active profile (same as the source, which is shown in the active profile).
// Returns the saved copy.
export async function duplicateProjectFlow(projectId) {
  const fresh = findProject(projectId);
  if (!fresh) throw new Error('El proyecto ya no existe.');
  const existingNames = getState().projects.map((item) => item.name);
  const saved = await saveProject(duplicateProject(fresh, existingNames, getState().activeProfile));
  upsertProject(saved);
  return saved;
}

// Downloads the project as a JSON file. Returns { project, fileName }.
export function exportProjectJsonFile(projectId) {
  const fresh = findProject(projectId);
  if (!fresh) throw new Error('El proyecto ya no existe.');
  return { project: fresh, fileName: downloadProjectJson(fresh) };
}

// Asks for confirmation, then deletes the project from storage and state.
// Returns { deletedProject } when deleted, or null if cancelled/missing.
export async function deleteProjectFlow(projectId) {
  const fresh = findProject(projectId);
  if (!fresh) return null;
  const count = fresh.measurements.length;
  const extra = count ? ` y sus ${pluralMeasurements(count)}` : '';
  let deleted = false;
  await confirmDialog({
    title: 'Eliminar proyecto',
    message: `Se eliminará el proyecto «${fresh.name}»${extra}. Esta acción no se puede deshacer.`,
    confirmLabel: 'Eliminar proyecto',
    onConfirm: async () => {
      await deleteProject(projectId);
      removeProject(projectId);
      deleted = true;
    },
  });
  return deleted ? { deletedProject: fresh } : null;
}
