// Persistence store of one measurement of type Notas y Cálculo ('note').
// Serializes every save (note text autosave, manual calculations, material
// lines, "Incluir en totales") so concurrent UI actions never overwrite each
// other: each task reads the freshest project/measurement from state, merges
// its patch, normalizes through createMeasurement(), saves with
// storage.saveProject() and updates the state cache with upsertProject().
// Subscribers run after every successful save with the saved measurement.

import { createMeasurement } from '../core/model.js';
import { findProject, upsertProject } from '../core/state.js';
import { saveProject } from '../storage/storage.js';

export function createNoteStore(projectId, measurementId) {
  let queue = Promise.resolve();
  const listeners = new Set();

  function getProject() {
    return findProject(projectId);
  }

  function getMeasurement() {
    const project = getProject();
    if (!project) return null;
    return project.measurements.find((item) => item.id === measurementId) || null;
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function notify(measurement) {
    for (const listener of [...listeners]) {
      try {
        listener(measurement);
      } catch (err) {
        console.error('[note-store] Error en un suscriptor', err);
      }
    }
  }

  // Runs builder(measurement, project) inside the serialized queue. The
  // builder returns a patch object (or null to skip saving). Resolves with
  // the saved, normalized measurement (or the current one when skipped).
  function update(builder) {
    const run = queue.then(async () => {
      const project = findProject(projectId);
      const measurement = project
        ? project.measurements.find((item) => item.id === measurementId) || null
        : null;
      if (!project || !measurement) throw new Error('La medición ya no existe en el proyecto.');
      const patch = typeof builder === 'function' ? builder(measurement, project) : builder;
      if (!patch || typeof patch !== 'object') return measurement;
      const updated = createMeasurement({
        ...measurement,
        ...patch,
        id: measurement.id,
        mode: measurement.mode,
        updatedAt: new Date().toISOString(),
      });
      const savedProject = await saveProject({
        ...project,
        measurements: project.measurements.map((item) => (
          item.id === measurementId ? updated : item
        )),
      });
      upsertProject(savedProject);
      const savedMeasurement = savedProject.measurements.find((item) => item.id === measurementId) || updated;
      notify(savedMeasurement);
      return savedMeasurement;
    });
    // Keep the queue alive after a failed save so later saves still run.
    queue = run.then(() => undefined, () => undefined);
    return run;
  }

  // Resolves when every queued save has finished (successfully or not).
  function whenIdle() {
    return queue;
  }

  return {
    projectId,
    measurementId,
    getProject,
    getMeasurement,
    subscribe,
    update,
    whenIdle,
  };
}
