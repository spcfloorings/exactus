// Single global application state plus a tiny event bus (no framework).
// Storage is the source of truth; state.projects is a session cache kept in
// sync through upsertProject/removeProject after each storage operation.

const listeners = new Map();

const state = {
  activeProjectId: null,
  activeMeasurementId: null,
  viewMode: 'plan', // canvas view mode, used from Phase 2
  scalePxPerFt: 24, // canvas scale, used from Phase 2
  snapGrid: true,
  orthoLock: false,
  viewOffset: { x: 0, y: 0 },
  projects: [],
  activeProfile: '', // '' = OPEN profile; else normalized username of the active account
  storageReady: false,
  storageLabel: '',
  storageError: null,
};

export function getState() {
  return state;
}

export function setState(patch = {}) {
  const changed = [];
  for (const [key, value] of Object.entries(patch)) {
    if (state[key] !== value) {
      state[key] = value;
      changed.push(key);
    }
  }
  if (changed.length) emit('state:change', { changed });
  return state;
}

export function subscribe(event, handler) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(handler);
  return () => {
    const set = listeners.get(event);
    if (set) set.delete(handler);
  };
}

export function emit(event, payload) {
  const set = listeners.get(event);
  if (!set) return;
  for (const handler of [...set]) {
    try {
      handler(payload);
    } catch (err) {
      console.error(`[state] Error en listener de "${event}"`, err);
    }
  }
}

export function findProject(projectId) {
  return state.projects.find((project) => project.id === projectId) || null;
}

// Adds or replaces a project and moves it to the front (most recently saved).
export function upsertProject(project) {
  state.projects = [project, ...state.projects.filter((item) => item.id !== project.id)];
  emit('projects:change', { project });
  emit('state:change', { changed: ['projects'] });
}

export function removeProject(projectId) {
  const next = state.projects.filter((project) => project.id !== projectId);
  if (next.length === state.projects.length) return;
  state.projects = next;
  if (state.activeProjectId === projectId) {
    state.activeProjectId = null;
    state.activeMeasurementId = null;
  }
  emit('projects:change', null);
  emit('state:change', { changed: ['projects'] });
}

export function setActive(projectId, measurementId = null) {
  setState({
    activeProjectId: projectId || null,
    activeMeasurementId: measurementId || null,
  });
}
