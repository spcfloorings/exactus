// Web persistence backend: IndexedDB. One record per project (keyPath 'id')
// in the "projects" store, one record per global "Materiales de Exactus"
// preconfiguration (keyPath 'id') in the "materials_catalog" store (app-wide,
// outside project JSON), plus a small "meta" store for app flags.
//
// Versions:
//   v1 projects + meta
//   v2 adds "price_catalog" (local price catalog, now replaced)
//   v3 adds "materials_catalog":
//     - upgrading a v2 database imports every old price_catalog item as a
//       generic global material (name, unit, price -> mode 'factor', factor 1,
//       0 % waste, applies to every area and length calculation);
//     - the initial catalog seed is applied by storage.js right after init
//       (ensureMaterialsSeed) using the meta marker 'materialsSeedVersion',
//       both for fresh databases and for existing v3 catalogs that still do
//       not have the current seed.
// The old "price_catalog" store is left untouched but is no longer read or
// written by the app. Existing projects and meta records are never modified.

import { priceItemToMaterialPreset } from '../data/material_presets.js';

const DB_NAME = 'exactus';
const DB_VERSION = 3;
const PROJECTS_STORE = 'projects';
const META_STORE = 'meta';
const PRICE_STORE = 'price_catalog';
const MATERIALS_STORE = 'materials_catalog';

function seedMaterials(materialsStore, presets) {
  for (const preset of presets) materialsStore.put(preset);
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no está disponible en este navegador.'));
      return;
    }
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }
    request.onupgradeneeded = (event) => {
      const db = request.result;
      const transaction = request.transaction;
      const oldVersion = event.oldVersion || 0;
      if (!db.objectStoreNames.contains(PROJECTS_STORE)) {
        db.createObjectStore(PROJECTS_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(PRICE_STORE)) {
        db.createObjectStore(PRICE_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(MATERIALS_STORE)) {
        const materialsStore = db.createObjectStore(MATERIALS_STORE, { keyPath: 'id' });
        if (oldVersion >= 2) {
          // v2 -> v3: import the old local price catalog as generic materials
          // (user data). Fresh catalogs are seeded later by storage.js.
          const priceStore = transaction.objectStore(PRICE_STORE);
          const priceRequest = priceStore.getAll();
          priceRequest.onsuccess = () => {
            const rawItems = Array.isArray(priceRequest.result) ? priceRequest.result : [];
            const imported = rawItems
              .map((item) => priceItemToMaterialPreset(item))
              .filter(Boolean);
            seedMaterials(materialsStore, imported);
          };
        }
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error || new Error('No se pudo abrir la base local (IndexedDB).'));
    request.onblocked = () => reject(new Error('La base local está bloqueada por otra pestaña.'));
  });
}

// Runs one operation inside a transaction and resolves with its request result
// once the transaction commits.
function runTransaction(db, storeName, mode, operation) {
  return new Promise((resolve, reject) => {
    let transaction;
    try {
      transaction = db.transaction(storeName, mode);
    } catch (err) {
      reject(err);
      return;
    }
    let request;
    let result;
    try {
      request = operation(transaction.objectStore(storeName));
    } catch (err) {
      reject(err);
      return;
    }
    if (request) {
      request.onsuccess = () => {
        result = request.result;
      };
    }
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error || new Error('No se pudo completar la operación en IndexedDB.'));
    transaction.onabort = () => reject(transaction.error || new Error('La operación en IndexedDB fue cancelada.'));
  });
}

export function createWebBackend() {
  let db = null;

  const ensureDb = () => {
    if (!db) throw new Error('El almacenamiento web no está inicializado.');
    return db;
  };

  return {
    id: 'web',
    label: 'IndexedDB',

    async init() {
      db = await openDatabase();
      // Best effort: ask the browser to keep the data under storage pressure.
      try {
        if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
          Promise.resolve(navigator.storage.persist()).catch(() => {});
        }
      } catch (err) {
        // Optional API; ignore failures.
      }
      return this;
    },

    async getAllProjects() {
      return runTransaction(ensureDb(), PROJECTS_STORE, 'readonly', (store) => store.getAll());
    },

    async getProject(id) {
      const value = await runTransaction(ensureDb(), PROJECTS_STORE, 'readonly', (store) => store.get(id));
      return value === undefined ? null : value;
    },

    async saveProject(project) {
      await runTransaction(ensureDb(), PROJECTS_STORE, 'readwrite', (store) => store.put(project));
      return project;
    },

    async deleteProject(id) {
      await runTransaction(ensureDb(), PROJECTS_STORE, 'readwrite', (store) => store.delete(id));
    },

    async getMeta(key) {
      const record = await runTransaction(ensureDb(), META_STORE, 'readonly', (store) => store.get(key));
      return record ? record.value : null;
    },

    async setMeta(key, value) {
      await runTransaction(ensureDb(), META_STORE, 'readwrite', (store) => store.put({ key, value }));
      return value;
    },

    async getAllMaterials() {
      return runTransaction(ensureDb(), MATERIALS_STORE, 'readonly', (store) => store.getAll());
    },

    async saveMaterial(material) {
      await runTransaction(ensureDb(), MATERIALS_STORE, 'readwrite', (store) => store.put(material));
      return material;
    },

    async deleteMaterial(id) {
      await runTransaction(ensureDb(), MATERIALS_STORE, 'readwrite', (store) => store.delete(id));
    },
  };
}
