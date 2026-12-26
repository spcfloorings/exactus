// Project screen: three sections in order, without showing everything at once.
// 1) "Datos del proyecto": compact summary (name and client) plus a clear
//    button that opens the existing metadata/pricing/units form at full screen
//    (route #/project/<pid>/edit, see ui/project_edit_screen.js). The form is
//    no longer rendered inline here.
// 2) "Mediciones": simple list (title + mode/status badges, primary "Abrir" and
//    the three-line "more options" menu per row with Renombrar, Duplicar,
//    Exportar pendiente and Eliminar; the type is fixed at creation) with the
//    primary "+ Nueva medición" button in the header of the section and the mode/status
//    filters kept behind a compact "Filtros" toggle (collapsed by default).
// 3) "Resumen de mediciones y totales": expandable section collapsed by default
//    (the open/closed state is remembered during the SPA session, not across
//    reloads) with two summary tables built by calc/project_summary.js:
//    "Cálculos realizados" (Medición | Cálculo | Total | Unidad) and
//    "Materiales y costos" (grouped equals across the included measurements)
//    closed by "Total costo de mediciones", followed by the existing project
//    metrics/costs block (counts, geometry totals, labor/adjustment, tax and
//    general total) and, at the very end, the closing notes (unpriced lines
//    and calculations without quoted materials).
// Header actions: back to projects, "Exportar PDF" (3-step full-screen export
// flow, ui/pdf_modal.js) and the gear
// options menu (edit details and pricing/units open the full-screen form;
// duplicate, export JSON and delete keep using the shared project flows).

import { clear, el } from '../core/dom.js';
import { navigate } from '../core/router.js';
import { findProject, getState, setState } from '../core/state.js';
import { PROFILE_MESSAGES } from '../core/profile.js';
import { formatCount, formatDateTime } from '../core/format.js';
import { formatArea, formatLength } from '../core/units.js';
import { consolidateMeasurements, measurementCountsInTotals } from '../calc/calculations.js';
import { formatMoney, formatTaxPct } from '../calc/costs.js';
import { buildProjectSummary } from '../calc/project_summary.js';
import {
  STATUS_DONE,
  getMeasurementStatus,
} from '../core/model.js';
import { renderOutlet, setPage, updatePageMeta } from './shell.js';
import {
  busyClick,
  button,
  card,
  emptyState,
  flash,
  linkButton,
  metaList,
  pageHeader,
} from './components.js';
import { icon } from './icons.js';
import {
  CONFIG_PATH,
  deleteProjectFlow,
  duplicateProjectFlow,
  exportProjectJsonFile,
  projectEditPath,
} from './project_actions.js';
import { projectOptionsMenu } from './project_options_menu.js';
import { renderMeasurementsSection } from './measurement_list.js';
import { openPdfExportModal } from './pdf_modal.js';
import { loadSheetSettings, sendProjectToSheet } from '../sync/sheet_sync.js';
import {
  buildSummaryCalcsTable,
  buildSummaryMaterialsTable,
  buildSummaryNotes,
} from './project_summary_view.js';

// Expandable summary state: collapsed by default and remembered while the app
// stays open (module scope). A reload starts collapsed again.
let summaryExpanded = false;
let summarySeq = 0;

// Body of the "Resumen de mediciones y totales" section: Table 1 (realized
// calculations), Table 2 (materials grouped by name + purchase unit with the
// closing "Total costo de mediciones"), the existing project metrics/costs
// block (counts, consolidated geometry, labor/adjustment, tax, general
// total), the explanation hint and the closing notes (only when something is
// pending). All figures come from calc/project_summary.js.
function buildSummaryContent(project) {
  const measurements = project.measurements || [];
  // The project screen integrates manual calculations of notes included in
  // totals (the PDF keeps the default includeManualCalcs:false and is intact).
  const summaryOptions = { includeManualCalcs: true };
  const summary = buildProjectSummary(project, summaryOptions);
  const counts = { total: measurements.length, note: 0, measured: 0, done: 0, pending: 0, totals: 0 };
  for (const measurement of measurements) {
    if (Object.prototype.hasOwnProperty.call(counts, measurement.mode)) counts[measurement.mode] += 1;
    // "En totales" matches the actual contribution rule (measured +
    // includeInTotals + drawing + at least one realized calculation; notes of
    // Notas y Cálculo included in totals with at least one manual calculation),
    // same as geometry/costs/summary.
    if (measurementCountsInTotals(measurement, summaryOptions)) counts.totals += 1;
    if (getMeasurementStatus(measurement) === STATUS_DONE) counts.done += 1;
    else counts.pending += 1;
  }
  // Consolidated geometry totals: measured plans included in totals with at
  // least one realized calculation (see calc/calculations.js). Notes add no
  // drawing geometry. None -> "—".
  const totals = consolidateMeasurements(measurements, summaryOptions);
  const hasTotals = totals.counted_measurements > 0;
  const unitSystem = project.unitSystem;
  const areaValue = hasTotals ? formatArea(totals.total_area_sq_ft, unitSystem) : '—';
  const perimeterValue = hasTotals ? formatLength(totals.total_perimeter_ft, unitSystem) : '—';
  const wallLengthValue = hasTotals ? formatLength(totals.total_wall_len_ft, unitSystem) : '—';
  const netWallValue = hasTotals ? formatArea(totals.total_net_wall_sq_ft, unitSystem) : '—';
  // Consolidated costs: materials of the measurements in totals +
  // laborOrAdjustment + tax once at project level, always in "$" (USD).
  const costs = summary.costs;
  const subtotalMaterialsValue = formatMoney(costs.subtotalMateriales);
  const laborValue = formatMoney(costs.laborOrAdjustment);
  const taxValue = formatMoney(costs.impuesto);
  const totalValue = formatMoney(costs.totalGeneral);
  const totalLabel = costs.isPartial ? 'Total general (parcial)' : 'Total general';

  const body = [
    buildSummaryCalcsTable(summary.calculations),
    buildSummaryMaterialsTable(summary.materials),
    metaList([
      { key: 'mediciones', label: 'Mediciones', value: formatCount(counts.total) },
      { key: 'notas', label: 'Notas y Cálculo', value: formatCount(counts.note) },
      { key: 'plano-calculos', label: 'Plano + Cálculos', value: formatCount(counts.measured) },
      { key: 'completas', label: 'Completas', value: formatCount(counts.done) },
      { key: 'pendientes', label: 'Pendientes', value: formatCount(counts.pending) },
      { key: 'en-totales', label: 'En totales', value: formatCount(counts.totals) },
      { key: 'area-total', label: 'Área total', value: areaValue },
      { key: 'perimetro-total', label: 'Perímetro total', value: perimeterValue },
      { key: 'longitud-paredes', label: 'Longitud de paredes', value: wallLengthValue },
      { key: 'area-neta-paredes', label: 'Área neta de paredes', value: netWallValue },
      { key: 'subtotal-materiales', label: 'Subtotal de materiales', value: subtotalMaterialsValue, mono: true },
      { key: 'mano-obra', label: 'Mano de obra / ajustes', value: laborValue, mono: true },
      { key: 'impuesto', label: `Impuesto (${formatTaxPct(costs.taxPct)}%)`, value: taxValue, mono: true },
      { key: 'total-general', label: totalLabel, value: totalValue, mono: true },
    ], 'project-summary__meta'),
    el('p', { class: 'project-summary__hint' },
      'Los totales suman las mediciones en modo Plano + Cálculos incluidas en totales con dibujo y al menos un cálculo realizado, y las de Notas y Cálculo incluidas en totales con al menos un cálculo manual (sus cálculos y materiales entran en las tablas; los totales geométricos solo usan el dibujo). La mano de obra/ajustes y el impuesto se aplican una sola vez a nivel del proyecto. Las líneas sin precio se marcan «Sin cotizar» y no bloquean nada.'),
  ];

  // Closing notes (after the cost totals): unpriced lines and calculations
  // without quoted materials. Nothing is rendered when there is nothing
  // pending.
  const notes = buildSummaryNotes(summary.notes);
  if (notes) body.push(notes);

  return body;
}

// Section 1: compact project data summary + full-screen form entry and the
// visible "Enviar a Google Sheet" action (same flow as the gear menu item).
// Sending requires an active account: in the OPEN profile the button is
// disabled with the note "Necesitas una cuenta para enviar" and a link to
// Configuración › Cuenta.
function buildDataSection(project, { onSendSheet = null, canSendSheet = true } = {}) {
  const name = (project.name || '').trim() || 'Sin nombre';
  const client = (project.client || '').trim();
  const idProyecto = (project.idProyecto || '').trim();
  const editLink = linkButton({
    label: 'Editar datos del proyecto',
    href: `#${projectEditPath(project.id)}`,
    iconName: 'pencil',
    iconAfter: 'chevron-right',
    variant: 'primary',
    className: 'project-data__open',
  });
  editLink.dataset.tip = 'Editar datos del proyecto — abre a pantalla completa el formulario de nombre, cliente, fecha, dirección, unidades y costos.';
  const sendButton = button({
    label: 'Enviar a Google Sheet',
    iconName: 'upload',
    variant: 'secondary',
    className: 'project-data__send',
    onClick: onSendSheet,
    disabled: !canSendSheet,
  });
  sendButton.dataset.tip = canSendSheet
    ? 'Enviar a Google Sheet — sube los datos del proyecto y sus mediciones a la hoja de tu cuenta (necesita una cuenta iniciada, URL y token; el IDPROYECTO puede ir vacío y se completa en la hoja).'
    : `${PROFILE_MESSAGES.noAccount} Inicia sesión o crea una cuenta en Configuración › Cuenta.`;
  const actions = el('div', { class: 'project-data__actions' }, editLink, sendButton);
  if (!canSendSheet) {
    actions.appendChild(el('p', { class: 'project-data__send-note', 'data-send-note': '' },
      `${PROFILE_MESSAGES.noAccount} `,
      el('a', { class: 'project-data__send-link', href: '#/config/cuenta' }, 'Abrir Configuración › Cuenta')));
  }
  return card({
    title: 'Datos del proyecto',
    subtitle: 'Información general, unidades y costos del proyecto.',
    className: 'project-data',
    body: el('div', { class: 'project-data__body' },
      el('dl', { class: 'project-data__summary' },
        el('div', { class: 'project-data__item' },
          el('dt', { class: 'project-data__label' }, 'Nombre'),
          el('dd', { class: 'project-data__value' }, name)),
        el('div', { class: 'project-data__item' },
          el('dt', { class: 'project-data__label' }, 'Cliente'),
          el('dd', { class: client ? 'project-data__value' : 'project-data__value project-data__value--empty' },
            client || 'Sin cliente')),
        el('div', { class: 'project-data__item', 'data-project-idproyecto': '' },
          el('dt', { class: 'project-data__label' }, 'IDPROYECTO'),
          el('dd', { class: idProyecto ? 'project-data__value' : 'project-data__value project-data__value--empty' },
            idProyecto || 'Sin asignar'))),
      actions),
  });
}

function renderProjectNotFound() {
  setPage({
    title: 'Proyecto no encontrado',
    crumbs: [{ label: 'Proyectos', href: '#/projects' }, { label: 'No encontrado' }],
  });
  renderOutlet(el('section', { class: 'screen' },
    emptyState({
      iconName: 'folder',
      title: 'Proyecto no encontrado',
      text: 'El proyecto solicitado no existe en este dispositivo. Puede haber sido eliminado o el enlace no es válido.',
      action: linkButton({ label: 'Volver a proyectos', href: '#/projects', iconName: 'arrow-left', variant: 'primary' }),
    })));
}

export { renderProjectNotFound };

export function renderProjectScreen(projectId) {
  const project = findProject(projectId);
  if (!project) {
    renderProjectNotFound();
    return;
  }
  setState({ activeProjectId: project.id, activeMeasurementId: null });

  const screen = el('section', { class: 'screen screen--project' });
  const flashHost = el('div', { class: 'screen__flash', 'aria-live': 'polite' });
  const listHost = el('div', { class: 'project-measurements-host' });
  // Measurement list UI state (mode/status filters + filters panel open/closed):
  // resets when the project screen is rendered again (leaving and coming back),
  // kept across re-renders caused by actions within the same screen.
  const listView = { filters: { mode: 'all', status: 'all' }, filtersOpen: false };

  const getProject = () => findProject(projectId);
  const announce = ({ tone = 'ok', title = null, text = '', action = null }) => {
    clear(flashHost);
    flashHost.appendChild(flash({ tone, title, text, action }));
  };

  const crumbs = (name) => [{ label: 'Proyectos', href: '#/projects' }, { label: name }];

  // Shared "Enviar a Google Sheet" flow: used by the visible button in the
  // data card and by the gear options menu item (same messages and links).
  // A simple lock prevents a double send while one is in progress; the card
  // button is disabled meanwhile. Requires an active account (profile).
  let sheetBusy = false;
  let sendSheetButton = null;
  const accountRequiredAction = () => linkButton({
    label: 'Abrir Cuenta',
    href: '#/config/cuenta',
    iconName: 'user',
    variant: 'secondary',
  });
  const setSheetBusy = (busy) => {
    sheetBusy = busy;
    if (!sendSheetButton) return;
    const accountActive = Boolean(getState().activeProfile);
    sendSheetButton.disabled = busy || !accountActive;
    if (busy) sendSheetButton.setAttribute('aria-busy', 'true');
    else sendSheetButton.removeAttribute('aria-busy');
  };

  const sendToGoogleSheet = async () => {
    if (sheetBusy) return;
    if (!getState().activeProfile) {
      announce({
        tone: 'warn',
        title: PROFILE_MESSAGES.noAccount,
        text: 'Inicia sesión o crea una cuenta en Configuración › Cuenta para enviar a Google Sheet.',
        action: accountRequiredAction(),
      });
      return;
    }
    setSheetBusy(true);
    try {
      const fresh = getProject();
      if (!fresh) return;
      // IDPROYECTO is optional: a blank ID is sent as-is and the project row
      // is matched by name in the sheet (the owner can fill the ID there).
      const idProyecto = (fresh.idProyecto || '').trim();
      const settings = await loadSheetSettings();
      if (!settings.url || !settings.token) {
        announce({
          tone: 'warn',
          title: 'Google Sheet sin configurar',
          text: 'Configura la URL del Web App y el token en Configuración › Google Sheet.',
          action: linkButton({
            label: 'Abrir Google Sheet',
            href: '#/config/hoja',
            iconName: 'upload',
            variant: 'secondary',
          }),
        });
        return;
      }
      try {
        const result = await sendProjectToSheet(fresh);
        if (result.ok) {
          const count = Number(result.mediciones) || 0;
          const effectiveId = (result.proyecto || '').trim() || idProyecto;
          const idNote = effectiveId ? ` (IDPROYECTO: ${effectiveId})` : '';
          announce({
            tone: 'ok',
            title: 'Enviado a Google Sheet',
            text: `Se envió «${fresh.name}»${idNote} con ${count} ${count === 1 ? 'medición' : 'mediciones'}.`,
          });
        } else if (result.queued) {
          announce({
            tone: 'warn',
            title: 'Envío pendiente (sin conexión)',
            text: `${result.error} El trabajo quedó en cola y se reintentará al abrir la app, al volver la conexión o desde Configuración › Google Sheet.`,
            action: linkButton({
              label: 'Ver envíos pendientes',
              href: '#/config/hoja',
              iconName: 'upload',
              variant: 'secondary',
            }),
          });
        } else if (result.code === 'no-account' || result.code === 'no-session') {
          announce({
            tone: 'warn',
            title: result.code === 'no-account' ? PROFILE_MESSAGES.noAccount : 'Sesión sin PIN',
            text: result.error || PROFILE_MESSAGES.noAccount,
            action: accountRequiredAction(),
          });
        } else if (result.code === 'not-configured') {
          announce({
            tone: 'warn',
            title: 'Google Sheet sin configurar',
            text: 'Configura la URL del Web App y el token en Configuración › Google Sheet.',
            action: linkButton({
              label: 'Abrir Google Sheet',
              href: '#/config/hoja',
              iconName: 'upload',
              variant: 'secondary',
            }),
          });
        } else {
          // Server rejection (PIN/bloqueo, token, payload...): shown verbatim.
          announce({
            tone: 'error',
            title: 'No se pudo enviar a Google Sheet',
            text: result.error || 'Error inesperado.',
            action: el('div', { class: 'project-data__flash-links' },
              linkButton({
                label: 'Abrir Cuenta',
                href: '#/config/cuenta',
                iconName: 'user',
                variant: 'secondary',
              }),
              linkButton({
                label: 'Abrir Google Sheet',
                href: '#/config/hoja',
                iconName: 'upload',
                variant: 'secondary',
              })),
          });
        }
      } catch (err) {
        console.error('[project] No se pudo enviar a Google Sheet', err);
        announce({
          tone: 'error',
          title: 'No se pudo enviar a Google Sheet',
          text: err && err.message ? err.message : 'Error inesperado.',
        });
      }
    } finally {
      setSheetBusy(false);
    }
  };

  // Header options menu: icon-only gear that opens the project-level actions.
  // "Editar datos" and "Unidades y precios / impuestos" open the same
  // full-screen form (the second one focusing the costs/units section).
  // "Enviar a Google Sheet" is disabled (with a note + link) without account.
  const canSendSheet = Boolean(getState().activeProfile);
  const optionsMenu = projectOptionsMenu({
    onEditDetails: () => navigate(projectEditPath(projectId)),
    onConfigure: () => navigate(projectEditPath(projectId, { pricing: true })),
    onOpenConfig: () => navigate(CONFIG_PATH),
    onSendSheet: sendToGoogleSheet,
    canSendSheet,
    onDuplicate: async () => {
      try {
        const saved = await duplicateProjectFlow(projectId);
        announce({
          tone: 'ok',
          title: 'Proyecto duplicado',
          text: `Se creó «${saved.name}» con todas sus mediciones.`,
          action: linkButton({
            label: 'Abrir',
            href: `#/project/${saved.id}`,
            iconAfter: 'chevron-right',
            variant: 'secondary',
          }),
        });
      } catch (err) {
        console.error('[project] No se pudo duplicar el proyecto', err);
        announce({
          tone: 'error',
          title: 'No se pudo duplicar el proyecto',
          text: err && err.message ? err.message : 'Error inesperado.',
        });
      }
    },
    onExport: async () => {
      try {
        const { fileName } = exportProjectJsonFile(projectId);
        announce({ tone: 'ok', title: 'Proyecto exportado', text: `Se descargó el archivo ${fileName}.` });
      } catch (err) {
        console.error('[project] No se pudo exportar el proyecto', err);
        announce({
          tone: 'error',
          title: 'No se pudo exportar el proyecto',
          text: err && err.message ? err.message : 'Error inesperado.',
        });
      }
    },
    onDelete: async () => {
      try {
        const result = await deleteProjectFlow(projectId);
        if (result) navigate('/projects');
      } catch (err) {
        console.error('[project] No se pudo eliminar el proyecto', err);
        announce({
          tone: 'error',
          title: 'No se pudo eliminar el proyecto',
          text: err && err.message ? err.message : 'Error inesperado.',
        });
      }
    },
  });

  const header = pageHeader({
    kicker: 'Proyecto',
    title: project.name,
    subtitle: `Actualizado ${formatDateTime(project.updatedAt)}`,
    actions: [
      linkButton({ label: 'Volver a proyectos', href: '#/projects', iconName: 'arrow-left', variant: 'ghost' }),
      button({
        label: 'Exportar PDF',
        iconName: 'download',
        variant: 'secondary',
        onClick: busyClick(() => {
          openPdfExportModal(projectId);
        }),
      }),
      optionsMenu.element,
    ],
  });
  const titleNode = header.querySelector('.screen__title');
  const subtitleNode = header.querySelector('.screen__subtitle');

  // Builds the expandable summary section (collapsed by default).
  summarySeq += 1;
  const summaryBodyId = `project-summary-body-${summarySeq}`;
  const summaryBody = el('div', { class: 'card__body project-summary__body', id: summaryBodyId });
  summaryBody.hidden = !summaryExpanded;
  const summaryToggle = el('button', {
    type: 'button',
    class: 'project-summary__toggle',
    'aria-expanded': summaryExpanded ? 'true' : 'false',
    'aria-controls': summaryBodyId,
  },
  el('span', { class: 'project-summary__titles' },
    el('span', { class: 'project-summary__title' }, 'Resumen de mediciones y totales'),
    el('span', { class: 'project-summary__subtitle' }, 'Cálculos realizados, materiales agrupados y costos, conteos de mediciones, totales geométricos, ajustes, impuesto y total general.')),
  el('span', { class: 'project-summary__chevron', 'aria-hidden': 'true' }, icon('chevron-down', 22)));
  const summarySection = el('section', {
    class: summaryExpanded ? 'card project-summary project-summary--expanded' : 'card project-summary',
  },
  el('header', { class: 'card__header project-summary__header' },
    el('h2', { class: 'project-summary__heading' }, summaryToggle)),
  summaryBody);
  summaryToggle.addEventListener('click', () => {
    summaryExpanded = !summaryExpanded;
    summaryBody.hidden = !summaryExpanded;
    summaryToggle.setAttribute('aria-expanded', summaryExpanded ? 'true' : 'false');
    summarySection.classList.toggle('project-summary--expanded', summaryExpanded);
  });

  function refreshSummary() {
    clear(summaryBody);
    const fresh = getProject();
    if (!fresh) return;
    for (const node of buildSummaryContent(fresh)) summaryBody.appendChild(node);
  }

  function refreshMeasurements() {
    clear(listHost);
    const fresh = getProject();
    if (!fresh) return;
    listHost.appendChild(renderMeasurementsSection({
      project: fresh,
      view: listView,
      onChanged: () => {
        refreshSummary();
        const latest = getProject();
        if (latest) {
          if (subtitleNode) subtitleNode.textContent = `Actualizado ${formatDateTime(latest.updatedAt)}`;
          if (titleNode) titleNode.textContent = latest.name;
          updatePageMeta({ title: latest.name, crumbs: crumbs(latest.name) });
        }
        refreshMeasurements();
      },
      onAnnounce: announce,
      onRerender: refreshMeasurements,
    }));
  }

  const dataSection = buildDataSection(project, { onSendSheet: sendToGoogleSheet, canSendSheet });
  sendSheetButton = dataSection.querySelector('.project-data__send');

  screen.appendChild(header);
  screen.appendChild(flashHost);
  screen.appendChild(dataSection);
  screen.appendChild(listHost);
  screen.appendChild(summarySection);

  setPage({ title: project.name, crumbs: crumbs(project.name) });
  refreshSummary();
  refreshMeasurements();
  renderOutlet(screen);
}
