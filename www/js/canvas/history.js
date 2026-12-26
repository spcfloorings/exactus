// Undo/redo stack for the 2D editor drawing (Phase 2.4). Every committed
// mutation (create, move, handle drag, inspector edit, rename, delete,
// opening placement/drag, vertex insert/remove) records a deep snapshot of
// the canonical drawing, so undo/redo restores the exact model. The stack is
// bounded to `limit` steps (default 50) and lives in memory only: it is not
// persisted across reloads. Pure module: no DOM, no storage.

export const HISTORY_LIMIT = 50;

function serialize(drawing) {
  return JSON.stringify(drawing === undefined ? null : drawing);
}

function deserialize(text) {
  if (typeof text !== 'string' || !text) return null;
  return JSON.parse(text);
}

export function createHistory({ limit = HISTORY_LIMIT, initial = null } = {}) {
  const maxSteps = Number.isInteger(limit) && limit > 0 ? limit : HISTORY_LIMIT;
  const snapshots = [serialize(initial)];
  let index = 0;

  // Starts a fresh timeline from the given drawing (baseline, not undoable).
  function reset(drawing) {
    snapshots.length = 0;
    snapshots.push(serialize(drawing));
    index = 0;
  }

  // Records the drawing after a mutation. Identical states are ignored so
  // no-op edits never create empty undo steps; any redo branch is discarded.
  function record(drawing) {
    const next = serialize(drawing);
    if (next === snapshots[index]) return false;
    if (index < snapshots.length - 1) snapshots.splice(index + 1);
    snapshots.push(next);
    if (snapshots.length > maxSteps + 1) snapshots.splice(0, snapshots.length - (maxSteps + 1));
    index = snapshots.length - 1;
    return true;
  }

  // Returns a deep copy of the previous state and moves the cursor back,
  // or null when there is nothing to undo.
  function undo() {
    if (index <= 0) return null;
    index -= 1;
    return deserialize(snapshots[index]);
  }

  // Returns a deep copy of the next state and moves the cursor forward,
  // or null when there is nothing to redo.
  function redo() {
    if (index >= snapshots.length - 1) return null;
    index += 1;
    return deserialize(snapshots[index]);
  }

  return {
    reset,
    record,
    undo,
    redo,
    canUndo: () => index > 0,
    canRedo: () => index < snapshots.length - 1,
    depth: () => index,
    size: () => snapshots.length,
    limit: maxSteps,
  };
}
