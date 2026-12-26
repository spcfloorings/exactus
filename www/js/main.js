// Application bootstrap: initializes the shell, opens storage, seeds the demo
// project on first run, registers routes and starts the router.

import { el } from './core/dom.js';
import { defineRoutes, startRouter } from './core/router.js';
import { getState, setState, upsertProject } from './core/state.js';
import { createDemoProject } from './data/demo_project.js';
import { loadRolesRegistry } from './data/role_registry.js';
import {
  getMeta,
  getStorageInfo,
  initStorage,
  saveProject,
  setMeta,
} from './storage/storage.js';
import { initAccountStore } from './sync/account_store.js';
import { initShell, renderOutlet, setTopbarMeta } from './ui/shell.js';
import { initTips } from './ui/tips.js';
import { button, emptyState, linkButton } from './ui/components.js';
import { renderProjects } from './ui/projects.js';
import { renderProjectScreen } from './ui/project_screen.js';
import { renderProjectEditScreen } from './ui/project_edit_screen.js';
import { redirectLegacyConfig, renderConfigScreen } from './ui/config_screen.js';
import { renderMeasurementScreen } from './ui/measurement.js';
import { renderMeasurementCalcsScreen, renderMeasurementMaterialsScreen } from './ui/measurement_calcs.js';
import { renderNotesScreen } from './ui/notes.js';
import { initSheetAutoRetry } from './sync/sheet_sync.js';
import { initPwa } from './pwa.js';

const DEMO_SEED_KEY = 'demoSeeded';

const ROUTES = [
  { name: 'projects', path: '/projects', handler: () => renderProjects() },
  { name: 'config', path: '/config', handler: () => renderConfigScreen() },
  {
    name: 'config-account',
    path: '/config/cuenta',
    handler: () => renderConfigScreen('account'),
  },
  {
    name: 'config-materials',
    path: '/config/materiales',
    handler: () => renderConfigScreen('materials'),
  },
  {
    name: 'config-roles',
    path: '/config/roles',
    handler: () => renderConfigScreen('roles'),
  },
  {
    name: 'config-sheet',
    path: '/config/hoja',
    handler: () => renderConfigScreen('sheet'),
  },
  {
    name: 'project',
    path: '/project/:projectId',
    handler: (context) => renderProjectScreen(context.params.projectId),
  },
  {
    name: 'project-edit',
    path: '/project/:projectId/edit',
    handler: (context) => renderProjectEditScreen(context.params.projectId, context.query.focus || null),
  },
  // Legacy project-scoped configuration hashes redirect to the app-wide
  // global configuration screens (configuration is never project-scoped).
  {
    name: 'legacy-project-config',
    path: '/project/:projectId/config',
    handler: () => { redirectLegacyConfig('menu'); },
  },
  {
    name: 'legacy-project-config-materials',
    path: '/project/:projectId/config/materiales',
    handler: () => { redirectLegacyConfig('materials'); },
  },
  {
    name: 'legacy-project-config-roles',
    path: '/project/:projectId/config/roles',
    handler: () => { redirectLegacyConfig('roles'); },
  },
  {
    name: 'measurement',
    path: '/project/:projectId/measurement/:measurementId',
    handler: (context) => renderMeasurementScreen(context.params.projectId, context.params.measurementId),
  },
  {
    name: 'measurement-calcs',
    path: '/project/:projectId/measurement/:measurementId/calcs',
    handler: (context) => renderMeasurementCalcsScreen(context.params.projectId, context.params.measurementId, null),
  },
  {
    name: 'measurement-calcs-tab',
    path: '/project/:projectId/measurement/:measurementId/calcs/:tab',
    handler: (context) => renderMeasurementCalcsScreen(
      context.params.projectId,
      context.params.measurementId,
      context.params.tab,
    ),
  },
  {
    name: 'measurement-materials',
    path: '/project/:projectId/measurement/:measurementId/materials',
    handler: (context) => renderMeasurementMaterialsScreen(context.params.projectId, context.params.measurementId),
  },
  {
    name: 'notes',
    path: '/project/:projectId/note/:measurementId',
    handler: (context) => renderNotesScreen(context.params.projectId, context.params.measurementId, null),
  },
  {
    name: 'notes-tab',
    path: '/project/:projectId/note/:measurementId/:tab',
    handler: (context) => renderNotesScreen(
      context.params.projectId,
      context.params.measurementId,
      context.params.tab,
    ),
  },
];

// The demo project is seeded once on the very first launch (flag in storage),
// so deleting it later never brings it back automatically. It always belongs
// to the OPEN profile (''), the default profile on first launch.
async function ensureDemoSeed() {
  const seeded = await getMeta(DEMO_SEED_KEY);
  if (seeded) return;
  const saved = await saveProject(createDemoProject());
  if (saved.profile === getState().activeProfile) upsertProject(saved);
  await setMeta(DEMO_SEED_KEY, true);
}

function renderRouteError(error) {
  const message = error && error.message ? error.message : 'Error inesperado.';
  setState({ activeProjectId: null, activeMeasurementId: null });
  setTopbarMeta({ ok: false, label: 'Error' });
  renderOutlet(el('section', { class: 'screen' },
    emptyState({
      iconName: 'info',
      title: 'No se pudo mostrar la pantalla',
      text: message,
      action: linkButton({ label: 'Volver a proyectos', href: '#/projects', iconName: 'arrow-left', variant: 'primary' }),
    })));
}

async function bootstrap() {
  initShell();
  initTips();
  initPwa();

  try {
    await initStorage();
    // The global role registry (base + custom) must be ready before any
    // project/materials screen normalizes roles or paints.
    await loadRolesRegistry();
    // Reads the active profile ('' = OPEN or the saved account username) and
    // fills state.activeProfile + state.projects with ONLY that profile.
    await initAccountStore();
    setState({
      storageReady: true,
      storageLabel: getStorageInfo().label,
      storageError: null,
    });
    await ensureDemoSeed();
    // Optional Google Sheet uploads pending from an offline session retry in
    // the background (also on the window 'online' event); never blocks the app.
    initSheetAutoRetry();
  } catch (err) {
    console.error('[main] Error al iniciar el almacenamiento local', err);
    setState({
      projects: [],
      activeProfile: '',
      storageReady: false,
      storageError: err && err.message ? err.message : 'Error desconocido al abrir el almacenamiento local.',
    });
  }

  const storage = getStorageInfo();
  if (storage.ready) setTopbarMeta({ ok: true, label: `Local · ${storage.label}` });
  else setTopbarMeta({ ok: false, label: 'Sin almacenamiento' });

  defineRoutes(ROUTES, {
    fallback: '/projects',
    onError: (err, context) => {
      console.error('[main] Error al mostrar la pantalla', context && context.path, err);
      renderRouteError(err);
    },
  });

  startRouter();
}

bootstrap().catch((err) => {
  console.error('[main] Error fatal al iniciar Exactus', err);
  const outlet = document.getElementById('outlet');
  if (outlet) {
    outlet.replaceChildren(el('section', { class: 'screen' },
      emptyState({
        iconName: 'info',
        title: 'No se pudo iniciar Exactus',
        text: err && err.message ? err.message : 'Error inesperado.',
        action: button({ label: 'Recargar', variant: 'primary', onClick: () => window.location.reload() }),
      })));
  }
});
