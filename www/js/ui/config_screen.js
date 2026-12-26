// Global "Configuración de Exactus" screens reached from the projects screen
// gear (and the project screen gear option) at #/config. Configuration is
// app-wide, never project-scoped:
//   - #/config            -> simple MENU with four options (Cuenta,
//                            Materiales, Roles, Google Sheet)
//   - #/config/cuenta     -> local account/profile panel (create, login,
//                            rename, PIN, logout, delete)
//   - #/config/materiales -> global Materiales de Exactus catalog panel
//   - #/config/roles      -> editable global role list card only
//   - #/config/hoja       -> Google Sheet connection panel (URL, token, queue)
// Each subscreen keeps a compact header with "Volver a Configuración" to the
// menu; the menu keeps "Volver a proyectos". No measurement, project or live
// workspace is required.
// Legacy project-scoped hashes (#/project/<pid>/config[/materiales|/roles])
// are redirected to the equivalent global route by redirectLegacyConfig().

import { el } from '../core/dom.js';
import { getRoles } from '../core/roles.js';
import { navigate } from '../core/router.js';
import { setState } from '../core/state.js';
import { listMaterials } from '../storage/storage.js';
import { renderOutlet, setPage } from './shell.js';
import { linkButton } from './components.js';
import { icon } from './icons.js';
import { createAccountSettings } from './account_settings.js';
import { createMaterialsCatalogPanel } from './materials_screen.js';
import { createRolesSettings } from './roles_settings.js';
import { createSheetSettings } from './sheet_settings.js';
import { getSheetQueueState, loadSheetSettings } from '../sync/sheet_sync.js';
import { getActiveSession } from '../sync/account_store.js';

const CONFIG_TITLE = 'Configuración de Exactus';
const GLOBAL_PATHS = Object.freeze({
  menu: '/config',
  account: '/config/cuenta',
  materials: '/config/materiales',
  roles: '/config/roles',
  sheet: '/config/hoja',
});
const VIEWS = Object.freeze({
  account: {
    title: 'Cuenta',
    description: 'Perfil activo: crear cuenta o iniciar sesión, cambiar usuario o PIN, cerrar sesión y eliminar cuenta.',
  },
  materials: {
    title: 'Materiales',
    description: 'Catálogo global: nombre, precio, compra, receta, superficies y visibilidad.',
  },
  roles: {
    title: 'Roles',
    description: 'Superficies donde se usan los materiales: renombrar, agregar o eliminar.',
  },
  sheet: {
    title: 'Google Sheet',
    description: 'Conexión con el Web App maestro: URL, token único, prueba de conexión y envíos pendientes del perfil activo.',
  },
});

export function normalizeConfigView(view) {
  return view === 'account' || view === 'materials' || view === 'roles' || view === 'sheet'
    ? view
    : 'menu';
}

// Old project-scoped config hashes redirect to the global equivalent.
export function redirectLegacyConfig(view = 'menu') {
  navigate(GLOBAL_PATHS[normalizeConfigView(view)], { replace: true });
}

function safeRoleCount() {
  try {
    const roles = getRoles();
    return Array.isArray(roles) ? roles.length : null;
  } catch (err) {
    return null;
  }
}

function buildConfigMenu() {
  const roleCount = safeRoleCount();
  const accountState = el('span', {
    class: 'config-option__meta',
    'data-config-count': 'account',
  }, '');
  const materialsCount = el('span', {
    class: 'config-option__meta',
    'data-config-count': 'materials',
  }, '');
  const rolesCount = el('span', {
    class: 'config-option__meta',
    'data-config-count': 'roles',
  }, roleCount === null ? '' : `${roleCount} ${roleCount === 1 ? 'rol' : 'roles'}`);
  const sheetState = el('span', {
    class: 'config-option__meta',
    'data-config-count': 'sheet',
  }, '');
  const option = ({ href, key, iconName, title, description, countNode }) => el('a', {
    class: 'config-option',
    href,
    'data-config-option': key,
    'data-tip': `${title} — ${description}`,
  },
  el('span', { class: 'config-option__icon', 'aria-hidden': 'true' }, icon(iconName, 22)),
  el('span', { class: 'config-option__body' },
    el('span', { class: 'config-option__title' }, title),
    el('span', { class: 'config-option__desc' }, description),
    countNode),
  el('span', { class: 'config-option__chevron', 'aria-hidden': 'true' }, icon('chevron-right', 18)));
  const menu = el('nav', {
    class: 'config-menu',
    'data-config-menu': '',
    'aria-label': 'Opciones de Configuración de Exactus',
  },
  option({
    href: `#${GLOBAL_PATHS.account}`,
    key: 'account',
    iconName: 'user',
    title: 'Cuenta',
    description: 'Perfil activo: crear cuenta o iniciar sesión, cambiar usuario o PIN, cerrar sesión y eliminar cuenta.',
    countNode: accountState,
  }),
  option({
    href: `#${GLOBAL_PATHS.materials}`,
    key: 'materials',
    iconName: 'tag',
    title: 'Materiales',
    description: 'Catálogo global: nombre, precio, compra, receta, superficies y visibilidad.',
    countNode: materialsCount,
  }),
  option({
    href: `#${GLOBAL_PATHS.roles}`,
    key: 'roles',
    iconName: 'list',
    title: 'Roles',
    description: 'Superficies donde se usan los materiales: renombrar, agregar o eliminar.',
    countNode: rolesCount,
  }),
  option({
    href: `#${GLOBAL_PATHS.sheet}`,
    key: 'sheet',
    iconName: 'upload',
    title: 'Google Sheet',
    description: 'Conexión con el Web App maestro: URL, token único, prueba de conexión y envíos pendientes del perfil activo.',
    countNode: sheetState,
  }));
  return { menu, accountState, materialsCount, sheetState };
}

// Discreet status of the Cuenta option: 'Abierto' or the active username.
// Any storage failure just leaves it as 'Abierto'.
function loadAccountState(node) {
  const apply = (session) => {
    if (!node || !node.isConnected) return;
    const profile = session && session.hasAccount && session.profile ? session.profile : '';
    node.textContent = profile || 'Abierto';
  };
  try {
    Promise.resolve(getActiveSession()).then(apply).catch(() => apply(null));
  } catch (err) {
    apply(null);
  }
}

// Optional status line of the Google Sheet option: configured / not
// configured plus pending count. Any storage failure just leaves it empty.
function loadSheetState(node) {
  const apply = (settings, queue) => {
    if (!node || !node.isConnected) return;
    const configured = Boolean(settings && settings.url && settings.token);
    const pending = queue && Number.isFinite(Number(queue.count)) ? Number(queue.count) : 0;
    const parts = [configured ? 'Configurado' : 'Sin configurar'];
    if (pending > 0) parts.push(`${pending} ${pending === 1 ? 'pendiente' : 'pendientes'}`);
    node.textContent = parts.join(' · ');
  };
  try {
    Promise.all([loadSheetSettings(), getSheetQueueState()])
      .then(([settings, queue]) => apply(settings, queue))
      .catch(() => apply(null, null));
  } catch (err) {
    apply(null, null);
  }
}

// The counter is optional: any storage failure just leaves it empty; the menu
// and both options are already rendered.
function loadMaterialsCount(node) {
  try {
    const pending = listMaterials();
    if (!pending || typeof pending.then !== 'function') return;
    pending
      .then((items) => {
        if (!node || !node.isConnected) return;
        const count = Array.isArray(items) ? items.length : 0;
        node.textContent = `${count} ${count === 1 ? 'material' : 'materiales'}`;
      })
      .catch(() => {
        if (node && node.isConnected) node.textContent = '';
      });
  } catch (err) {
    if (node) node.textContent = '';
  }
}

export function renderConfigScreen(requestedView = 'menu') {
  setState({ activeProjectId: null, activeMeasurementId: null });

  const view = normalizeConfigView(requestedView);
  const isMenu = view === 'menu';
  const menuHref = `#${GLOBAL_PATHS.menu}`;
  const backHref = isMenu ? '#/projects' : menuHref;
  const backLabel = isMenu ? 'Volver a proyectos' : 'Volver a Configuración';
  const backTip = isMenu
    ? 'Volver a proyectos — regresa a la lista de proyectos.'
    : 'Volver — regresa al menú de Configuración de Exactus.';
  const viewInfo = VIEWS[view] || null;
  const headerTitle = viewInfo ? viewInfo.title : CONFIG_TITLE;
  const headerMeta = viewInfo
    ? viewInfo.description
    : 'Ajustes globales de la aplicación compartidos en este dispositivo.';

  const crumbs = [{ label: 'Proyectos', href: '#/projects' }];
  if (viewInfo) {
    crumbs.push({ label: CONFIG_TITLE, href: menuHref });
    crumbs.push({ label: viewInfo.title });
  } else {
    crumbs.push({ label: CONFIG_TITLE });
  }

  const backLink = linkButton({
    label: backLabel,
    href: backHref,
    iconName: 'arrow-left',
    variant: 'primary',
    className: 'config-header__back',
  });
  backLink.dataset.configBack = isMenu ? 'menu' : view;
  backLink.dataset.tip = backTip;

  const header = el('header', { class: 'config-header' },
    backLink,
    el('div', { class: 'config-header__titles' },
      el('span', { class: 'kicker' }, CONFIG_TITLE),
      el('h1', { class: 'config-header__title' }, headerTitle),
      el('p', { class: 'config-header__meta' }, headerMeta)));

  let content = null;
  let materialsPanel = null;
  let menuCountNode = null;
  let menuAccountStateNode = null;
  let menuSheetStateNode = null;
  if (isMenu) {
    const menu = buildConfigMenu();
    content = menu.menu;
    menuCountNode = menu.materialsCount;
    menuAccountStateNode = menu.accountState;
    menuSheetStateNode = menu.sheetState;
  } else if (view === 'account') {
    content = createAccountSettings().element;
  } else if (view === 'materials') {
    materialsPanel = createMaterialsCatalogPanel({});
    content = materialsPanel.element;
  } else if (view === 'sheet') {
    content = createSheetSettings().element;
  } else {
    content = createRolesSettings().element;
  }

  const screen = el('section', {
    class: 'screen screen--config',
    'data-config-screen': 'global',
    'data-config-view': view,
  }, header, content);

  setPage({
    title: viewInfo ? `${viewInfo.title} · ${CONFIG_TITLE}` : CONFIG_TITLE,
    crumbs,
  });
  renderOutlet(screen);
  if (materialsPanel) materialsPanel.activate();
  if (menuCountNode) loadMaterialsCount(menuCountNode);
  if (menuAccountStateNode) loadAccountState(menuAccountStateNode);
  if (menuSheetStateNode) loadSheetState(menuSheetStateNode);
}
