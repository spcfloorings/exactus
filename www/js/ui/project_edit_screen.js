// Full-screen "Datos del proyecto" screen (route
// #/project/<pid>/edit[?focus=pricing]). Hosts the existing project
// metadata/pricing/units form (ui/project_form.js) at full width with a compact
// header: "Volver al proyecto" and the title. The project screen no longer
// shows the form inline; it only links here. Validation, autosave, the leave
// guard flush and pagehide/visibility flushes stay in the form. With
// focus=pricing (gear entry "Unidades y precios / impuestos") the screen
// scrolls to and focuses the costs/units section.

import { el } from '../core/dom.js';
import { findProject, setState } from '../core/state.js';
import { renderOutlet, setPage, updatePageMeta } from './shell.js';
import { linkButton } from './components.js';
import { createProjectForm } from './project_form.js';
import { renderProjectNotFound } from './project_screen.js';

export function renderProjectEditScreen(projectId, focusParam = null) {
  const project = findProject(projectId);
  if (!project) {
    renderProjectNotFound();
    return;
  }
  setState({ activeProjectId: project.id, activeMeasurementId: null });

  const focusPricing = focusParam === 'pricing';
  const backHref = `#/project/${project.id}`;
  const crumbs = (name) => [
    { label: 'Proyectos', href: '#/projects' },
    { label: name, href: backHref },
    { label: 'Datos del proyecto' },
  ];

  const backLink = linkButton({
    label: 'Volver al proyecto',
    href: backHref,
    iconName: 'arrow-left',
    variant: 'primary',
    className: 'project-edit__back',
  });
  backLink.dataset.tip = 'Volver al proyecto — guarda los cambios válidos y regresa a la pantalla del proyecto.';

  const header = el('header', { class: 'project-edit-header' },
    backLink,
    el('div', { class: 'project-edit-header__titles' },
      el('span', { class: 'kicker' }, 'Proyecto'),
      el('h1', { class: 'project-edit-header__title' }, 'Datos del proyecto'),
      el('p', { class: 'project-edit-header__meta' }, `Proyecto: ${project.name}`)));

  const form = createProjectForm({
    projectId,
    showHeader: false,
    onSaved: (saved) => {
      updatePageMeta({ title: `Datos del proyecto · ${saved.name}`, crumbs: crumbs(saved.name) });
    },
  });

  const screen = el('section', { class: 'screen screen--project-edit' },
    header,
    form.node);

  setPage({ title: `Datos del proyecto · ${project.name}`, crumbs: crumbs(project.name) });
  renderOutlet(screen);
  // Registers the leave guard (pending valid changes are flushed on exit) and
  // cleans up timers/listeners when the screen is replaced.
  form.activate();

  if (focusPricing) {
    const heading = form.node.querySelector('#pf-pricing-section');
    const control = form.node.querySelector('#pf-tax');
    if (heading) heading.scrollIntoView({ block: 'center' });
    if (control) control.focus({ preventScroll: true });
  }
}
