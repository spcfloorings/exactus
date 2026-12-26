// Small drawing-array operations shared by the tool controller (Phase 2.2)
// and reusable from Phase 2.3 (openings/dimensions) and Phase 2.4 (handles,
// inspector). Pure functions over the canonical drawing object: mutate the
// arrays in place and report what changed. No DOM, no storage.

const KIND_ARRAY = Object.freeze({
  room: 'rooms',
  wall: 'walls',
  opening: 'openings',
  dimension: 'dimensions',
  shape: 'shapes',
});

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function arrayKeyForKind(kind) {
  return KIND_ARRAY[kind] || null;
}

export function findElementInDrawing(drawing, kind, id) {
  const key = KIND_ARRAY[kind];
  if (!isObject(drawing) || !key || !id || !Array.isArray(drawing[key])) return null;
  return drawing[key].find((item) => isObject(item) && item.id === id) || null;
}

export function renameElementInDrawing(drawing, kind, id, name) {
  const key = KIND_ARRAY[kind];
  if (!isObject(drawing) || !key || !id || !Array.isArray(drawing[key])) return false;
  const index = drawing[key].findIndex((item) => isObject(item) && item.id === id);
  if (index < 0) return false;
  drawing[key][index] = { ...drawing[key][index], name };
  return true;
}

// Openings reference their wall by id (wallId, legacy alias wall). When a wall
// is deleted its openings are removed too so no orphan is left in the model.
export function countOpeningsForWall(drawing, wallId) {
  if (!isObject(drawing) || !wallId || !Array.isArray(drawing.openings)) return 0;
  return drawing.openings.filter((item) => isObject(item) && (item.wallId === wallId || item.wall === wallId)).length;
}

// Removes an element from its drawing array. Returns { removed, removedOpenings }.
export function deleteElementFromDrawing(drawing, kind, id) {
  const key = KIND_ARRAY[kind];
  if (!isObject(drawing) || !key || !id) return { removed: false, removedOpenings: 0 };
  if (!Array.isArray(drawing[key])) drawing[key] = [];
  let removedOpenings = 0;
  if (kind === 'wall') {
    const openings = Array.isArray(drawing.openings) ? drawing.openings : [];
    const nextOpenings = openings.filter((item) => !(isObject(item) && (item.wallId === id || item.wall === id)));
    removedOpenings = openings.length - nextOpenings.length;
    if (removedOpenings > 0) drawing.openings = nextOpenings;
  }
  const before = drawing[key].length;
  const next = drawing[key].filter((item) => !(isObject(item) && item.id === id));
  if (next.length === before) return { removed: false, removedOpenings: 0 };
  drawing[key] = next;
  return { removed: true, removedOpenings };
}
