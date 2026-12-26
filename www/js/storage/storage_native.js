// Native persistence backend placeholder (Capacitor Filesystem, Directory.Data).
// Implemented in Phase 8. It keeps the same contract as storage_web.js so that
// storage.js and every screen stay unchanged when the APK is packaged.
// Global materials contract (same as the web "materials_catalog" IndexedDB
// store): getAllMaterials, saveMaterial, deleteMaterial. They live outside
// project JSON files, so they persist between projects.

const UNAVAILABLE_MESSAGE = 'El almacenamiento nativo (Filesystem) no está disponible en esta plataforma.';

function unavailable() {
  return Promise.reject(new Error(UNAVAILABLE_MESSAGE));
}

export function createNativeBackend() {
  return {
    id: 'native',
    label: 'Filesystem',
    init: () => unavailable(),
    getAllProjects: () => unavailable(),
    getProject: () => unavailable(),
    saveProject: () => unavailable(),
    deleteProject: () => unavailable(),
    getMeta: () => unavailable(),
    setMeta: () => unavailable(),
    getAllMaterials: () => unavailable(),
    saveMaterial: () => unavailable(),
    deleteMaterial: () => unavailable(),
  };
}
