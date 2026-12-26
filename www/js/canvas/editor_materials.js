// Material lines state of the canvas editor. Keeps the persisted lines of the
// measurement coherent with the drawing and the realized calculations,
// normalizes them on load and exposes add/update/remove/retain operations.
// Pure state helper: the editor owns persistence, revision bookkeeping and
// panel refresh; this module never touches the DOM, timers, storage or the
// global "Materiales de Exactus" catalog.
//
// Each line belongs to a realized calculation (calcId) and stores its own
// snapshot: name, mode, params, unit, unitPrice (number >= 0 or null = "sin
// cotizar"), currency, materialId/catalogId references. update() accepts any
// subset of { name, mode, params, unit, unitPrice, currency, materialId,
// catalogId }; quantities (exact/purchase) are always recalculated against
// the drawing and the line keeps its id and calcId.

import { cloneJson } from '../core/model.js';
import {
  buildMaterialLine,
  normalizeMaterialLines,
  recalculateMaterialLines,
} from '../calc/materials.js';

function hasOwn(source, key) {
  return Object.prototype.hasOwnProperty.call(source, key);
}

export function createEditorMaterials({ getDrawing, getCalcIds } = {}) {
  let lines = [];

  function drawing() {
    return typeof getDrawing === 'function' ? getDrawing() : null;
  }

  function allowedCalcIds() {
    if (typeof getCalcIds !== 'function') return null;
    const value = getCalcIds();
    if (value instanceof Set) return value;
    if (Array.isArray(value)) return new Set(value);
    return null;
  }

  // Loads the measurement lines (normalized against the current drawing and
  // the realized calculations; lines of non-realized calculations are dropped).
  function load(measurement) {
    const source = measurement && Array.isArray(measurement.materialLines) ? measurement.materialLines : [];
    const allowed = allowedCalcIds();
    lines = normalizeMaterialLines(source, drawing(), allowed ? [...allowed] : null);
  }

  // Recalculates every line after the drawing changes (commit, undo, redo,
  // setDrawing) so the stored model never keeps stale quantities. Snapshots
  // (name, params, price, currency) are preserved. Returns true when any line changed.
  function recalculate() {
    if (!lines.length) return false;
    const next = recalculateMaterialLines(lines, drawing());
    const changed = JSON.stringify(next) !== JSON.stringify(lines);
    if (changed) lines = next;
    return changed;
  }

  // Drops lines whose calculation is no longer realized. Returns how many
  // lines were removed.
  function retain(calcIdSet) {
    const allowed = calcIdSet instanceof Set ? calcIdSet : new Set(Array.isArray(calcIdSet) ? calcIdSet : []);
    const next = lines.filter((line) => allowed.has(line.calcId));
    const removed = lines.length - next.length;
    if (removed > 0) lines = next;
    return removed;
  }

  function getLines() {
    return cloneJson(lines);
  }

  // Adds a snapshot line to a realized calculation. input:
  // { calcId, materialId?, catalogId?, name, mode, params, unit, unitPrice?, currency? }.
  function add(input = {}) {
    const source = input && typeof input === 'object' ? input : {};
    const calcId = typeof source.calcId === 'string' ? source.calcId : '';
    if (!calcId) return null;
    const allowed = allowedCalcIds();
    if (allowed && !allowed.has(calcId)) return null;
    const line = buildMaterialLine({ ...source, calcId }, drawing());
    if (!line) return null;
    lines = [...lines, line];
    return cloneJson(line);
  }

  // Updates the snapshot of one line (params and/or price and/or name/unit) and
  // recalculates its quantities. calcId never changes here.
  function update(id, patch = {}) {
    const index = lines.findIndex((line) => line.id === id);
    if (index < 0) return null;
    const current = lines[index];
    const nextSource = patch && typeof patch === 'object' ? patch : {};
    const pick = (key, fallback) => (hasOwn(nextSource, key) ? nextSource[key] : fallback);
    const built = buildMaterialLine({
      id: current.id,
      calcId: current.calcId,
      materialId: pick('materialId', current.materialId),
      catalogId: pick('catalogId', current.catalogId),
      name: pick('name', current.name),
      mode: pick('mode', current.mode),
      params: pick('params', current.params),
      unit: pick('unit', current.unit),
      unitPrice: pick('unitPrice', current.unitPrice),
      currency: pick('currency', current.currency),
    }, drawing());
    if (!built) return null;
    const next = lines.slice();
    next[index] = built;
    lines = next;
    return cloneJson(built);
  }

  function remove(id) {
    const next = lines.filter((line) => line.id !== id);
    if (next.length === lines.length) return false;
    lines = next;
    return true;
  }

  // Removes every line of one calculation (used when the calculation is
  // removed from the measurement). Returns how many lines were removed.
  function removeByCalc(calcId) {
    const next = lines.filter((line) => line.calcId !== calcId);
    const removed = lines.length - next.length;
    if (removed > 0) lines = next;
    return removed;
  }

  function countByCalc(calcId) {
    return lines.filter((line) => line.calcId === calcId).length;
  }

  return {
    load,
    recalculate,
    retain,
    getLines,
    add,
    update,
    remove,
    removeByCalc,
    countByCalc,
  };
}
