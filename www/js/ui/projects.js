// Projects screen: list of local projects. Each card shows the project name,
// client and a brief description with a single "Abrir" action; the rest of
// the project options live inside the project screen. The screen keeps the
// global actions: create project, create demo project (empty state) and
// import JSON (always available). Imported projects never overwrite existing
// ones: a fresh id is assigned when needed.

import { clear, el } from '../core/dom.js';
import { navigate } from '../core/router.js';
import { getState, upsertProject } from '../core/state.js';
import { createProject, prepareImportedProject } from '../core/model.js';
import { createDemoProject, DEMO_PROJECT_NAME } from '../data/demo_project.js';
import { saveProject } from '../storage/storage.js';
import { readProjectFile } from '../storage/storage_json.js';
import { DEFAULT_UNIT_SYSTEM, listUnitSystems } from '../core/units.js';
import { renderOutlet, setPage } from './shell.js';
import {
  busyClick,
  button,
  emptyState,
  flash,
  formField,
  linkButton,
  linkDescription,
  pageHeader,
} from './components.js';
import { closeModal, openModal } from './modal.js';

const BLANK_PROJECT_NAME = 'Proyecto sin título';

function uniqueName(base, existingNames) {
  if (!existingNames.includes(base)) return base;
  let index = 2;
  while (existingNames.includes(`${base} (${index})`)) index += 1;
  return `${base} (${index})`;
}

// "Nuevo proyecto" form dialog. Resolves with the saved project or null.
function openNewProjectDialog(existingNames) {
  return new Promise((resolve) => {
    let settled = false;
    let busy = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const prefix = `new-project-${Date.now().toString(36)}`;
    const nameInput = el('input', {
      id: `${prefix}-name`, type: 'text', class: 'input', maxlength: 120, autocomplete: 'off',
      value: uniqueName(BLANK_PROJECT_NAME, existingNames),
    });
    const clientInput = el('input', {
      id: `${prefix}-client`, type: 'text', class: 'input', maxlength: 120, autocomplete: 'off',
      placeholder: 'Opcional',
    });
    const unitSelect = el('select', { id: `${prefix}-units`, class: 'select' },
      listUnitSystems().map((system) => el('option', { value: system.id }, `${system.label} (${system.example})`)));
    unitSelect.value = DEFAULT_UNIT_SYSTEM;

    const nameField = formField({ label: 'Nombre del proyecto', control: nameInput });
    const clientField = formField({ label: 'Cliente (opcional)', control: clientInput });
    const unitsField = formField({
      label: 'Sistema de unidades',
      control: unitSelect,
      hint: 'Podrás cambiarlo después; el cálculo interno siempre es en ft / sq ft.',
    });
    const errorLine = el('p', { id: `${prefix}-error`, class: 'field__error', role: 'alert', hidden: true });

    const body = el('div', { class: 'dialog-form' },
      nameField.wrap, clientField.wrap, unitsField.wrap, errorLine);

    const cancelBtn = button({ label: 'Cancelar', variant: 'secondary', onClick: () => closeModal() });
    const createBtn = button({ label: 'Crear proyecto', variant: 'primary', onClick: () => { handleSubmit(); } });

    function showError(text) {
      errorLine.textContent = text || '';
      errorLine.hidden = !text;
      if (text) nameInput.setAttribute('aria-invalid', 'true');
      else nameInput.removeAttribute('aria-invalid');
      linkDescription(nameInput, errorLine.id, Boolean(text));
    }

    async function handleSubmit() {
      if (busy) return;
      const name = nameInput.value.trim();
      if (!name) {
        showError('Escribe un nombre para el proyecto.');
        nameInput.focus();
        return;
      }
      showError('');
      busy = true;
      createBtn.disabled = true;
      cancelBtn.disabled = true;
      try {
        const saved = await saveProject(createProject({
          name,
          client: clientInput.value.trim(),
          unitSystem: unitSelect.value,
          profile: getState().activeProfile,
        }));
        upsertProject(saved);
        busy = false;
        finish(saved);
        closeModal();
      } catch (err) {
        busy = false;
        createBtn.disabled = false;
        cancelBtn.disabled = false;
        showError(err && err.message ? err.message : 'No se pudo crear el proyecto.');
      }
    }

    const modal = openModal({
      title: 'Nuevo proyecto',
      body,
      actions: [cancelBtn, createBtn],
      size: 'md',
      initialFocus: nameInput,
      onClose: () => finish(null),
    });
    modal.dialog.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.target.tagName !== 'INPUT') return;
      event.preventDefault();
      handleSubmit();
    });
    nameInput.select();
  });
}

export function renderProjects() {
  const state = getState();
  setPage({ title: 'Proyectos', crumbs: [{ label: 'Proyectos' }] });

  const screen = el('section', { class: 'screen screen--projects' });
  const flashHost = el('div', { class: 'screen__flash', 'aria-live': 'polite' });
  const listHost = el('div', { class: 'projects-list-host' });

  function showFlash(options) {
    clear(flashHost);
    flashHost.appendChild(flash(options));
  }

  const fileInput = el('input', {
    type: 'file',
    accept: '.json,application/json',
    class: 'visually-hidden',
    tabindex: '-1',
    'aria-hidden': 'true',
    on: { change: (event) => { handleImportFile(event); } },
  });
  const importBtn = button({
    label: 'Importar JSON',
    iconName: 'upload',
    variant: 'secondary',
    onClick: () => fileInput.click(),
  });
  const newBtn = button({
    label: 'Nuevo proyecto',
    iconName: 'plus',
    variant: 'primary',
    onClick: () => { handleNewProject(); },
  });
  // "Configuración de Exactus" access: icon-only gear (>= 48 px) that opens
  // the global Materiales de Exactus configuration screen (#/config).
  const configBtn = linkButton({
    href: '#/config',
    iconName: 'gear',
    variant: 'secondary',
    className: 'projects-config-btn',
    ariaLabel: 'Configuración de Exactus',
  });
  configBtn.dataset.tip = 'Configuración de Exactus — abre el menú de configuración: Materiales de Exactus y Roles.';

  screen.appendChild(pageHeader({
    kicker: 'Exactus · Mediciones y estimación',
    title: 'Proyectos',
    subtitle: 'Tus proyectos se guardan en este dispositivo y funcionan sin conexión. Crea un proyecto, importa uno desde un archivo JSON o abre los existentes.',
    actions: [importBtn, newBtn, configBtn],
  }));
  if (state.storageError) {
    screen.appendChild(flash({
      tone: 'error',
      title: 'No se pudo abrir el almacenamiento local',
      text: state.storageError,
    }));
  }
  screen.appendChild(flashHost);
  screen.appendChild(listHost);
  screen.appendChild(fileInput);

  function renderProjectCard(project) {
    const description = (project.description || '').trim();
    const client = (project.client || '').trim();
    const body = el('div', { class: 'project-card__body' },
      el('h2', { class: 'project-card__title' }, project.name),
      el('p', { class: client ? 'project-card__client' : 'project-card__client project-card__client--empty' },
        el('span', { class: 'project-card__client-label' }, 'Cliente'),
        el('span', { class: 'project-card__client-value' }, client || 'Sin cliente')),
      el('p', { class: description ? 'project-card__desc' : 'project-card__desc project-card__desc--empty' },
        description || 'Sin descripción.'));

    const openLink = linkButton({
      label: 'Abrir',
      href: `#/project/${project.id}`,
      iconAfter: 'chevron-right',
      variant: 'primary',
      block: true,
      className: 'project-card__open',
    });

    const cardNode = el('article', { class: 'card project-card', 'data-project-id': project.id },
      body,
      el('div', { class: 'project-card__footer' }, openLink));
    // The whole card is tappable to open; the "Abrir" button remains the
    // single accessible action of the card.
    cardNode.addEventListener('click', (event) => {
      if (event.target.closest('a, button')) return;
      navigate(`/project/${project.id}`);
    });
    return cardNode;
  }

  function refreshList() {
    clear(listHost);
    const projects = getState().projects;
    if (!projects.length) {
      listHost.appendChild(emptyState({
        iconName: 'folder',
        title: 'Aún no hay proyectos',
        text: 'Crea tu primer proyecto, prueba con un proyecto demo o importa uno desde un archivo JSON.',
        action: el('div', { class: 'empty-state__actions' },
          button({
            label: 'Crear primer proyecto',
            iconName: 'plus',
            variant: 'primary',
            onClick: () => { handleNewProject(); },
          }),
          button({
            label: 'Crear proyecto demo',
            variant: 'secondary',
            onClick: busyClick(() => handleCreateDemo()),
          })),
      }));
      return;
    }
    const grid = el('div', { class: 'projects-grid' });
    for (const project of projects) grid.appendChild(renderProjectCard(project));
    listHost.appendChild(grid);
  }

  async function handleNewProject() {
    const created = await openNewProjectDialog(getState().projects.map((item) => item.name));
    if (created) navigate(`/project/${created.id}`);
  }

  async function handleCreateDemo() {
    try {
      const existingNames = getState().projects.map((item) => item.name);
      const saved = await saveProject(createDemoProject({
        name: uniqueName(DEMO_PROJECT_NAME, existingNames),
        profile: getState().activeProfile,
      }));
      upsertProject(saved);
      navigate(`/project/${saved.id}`);
    } catch (err) {
      console.error('[projects] No se pudo crear el proyecto demo', err);
      showFlash({
        tone: 'error',
        title: 'No se pudo crear el proyecto demo',
        text: err && err.message ? err.message : 'Error inesperado.',
      });
    }
  }

  async function handleImportFile(event) {
    const input = event.currentTarget;
    const file = input.files && input.files[0] ? input.files[0] : null;
    input.value = '';
    if (!file) return;
    importBtn.disabled = true;
    try {
      const parsed = await readProjectFile(file);
      if (!parsed.ok) {
        showFlash({
          tone: 'error',
          title: 'No se pudo importar el archivo',
          text: `${parsed.error} No se hizo ningún cambio.`,
        });
        return;
      }
      const prepared = prepareImportedProject(parsed.project, getState().projects, getState().activeProfile);
      const saved = await saveProject(prepared);
      upsertProject(saved);
      refreshList();
      showFlash({
        tone: 'ok',
        title: 'Proyecto importado',
        text: `«${saved.name}» se agregó a tu lista sin modificar los proyectos existentes.`,
        action: linkButton({
          label: 'Abrir',
          href: `#/project/${saved.id}`,
          iconAfter: 'chevron-right',
          variant: 'secondary',
        }),
      });
    } catch (err) {
      console.error('[projects] No se pudo importar el proyecto', err);
      showFlash({
        tone: 'error',
        title: 'No se pudo importar el proyecto',
        text: err && err.message ? err.message : 'Error inesperado.',
      });
    } finally {
      if (importBtn.isConnected) importBtn.disabled = false;
    }
  }

  refreshList();
  renderOutlet(screen);
}
