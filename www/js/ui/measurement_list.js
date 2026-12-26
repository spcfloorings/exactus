// Measurements section of the project screen: a simple list with the title of
// each measurement (plus subtle mode and status badges), the primary "Abrir"
// action and a three-line "more options" button that opens the row menu with
// the secondary actions of that measurement: Renombrar, Duplicar, Exportar
// (pending: shows a subtle inline notice; export configuration comes later)
// and Eliminar (existing confirmation dialog). The measurement type is fixed
// when it is created, so there is no mode-change action. The flows are the
// shared ones from measurement_actions.js. The primary "+ Nueva medición"
// button lives in the header of the section and keeps the create-and-open
// flow; empty states are kept.
// The mode/status filters (with counts, "Mostrando X de Y" and "Limpiar
// filtros") stay available in a compact "Filtros" toggle that shows the number
// of active filters and unfolds the filter bar; it starts collapsed so the
// list is not crowded. Filter state is owned by the project screen (reset when
// leaving the screen, kept across re-renders caused by actions).

import { el } from '../core/dom.js';
import {
  MEASUREMENT_MODES,
  MODE_LABELS,
  STATUS_DONE,
  STATUS_PENDING,
  getMeasurementStatus,
  getMeasurementStatusLabel,
} from '../core/model.js';
import { formatCount } from '../core/format.js';
import {
  badge,
  busyClick,
  button,
  card,
  emptyState,
  linkButton,
} from './components.js';
import { icon } from './icons.js';
import {
  createMeasurementAndOpen,
  deleteMeasurementFlow,
  duplicateMeasurementFlow,
  measurementPath,
  renameMeasurementFlow,
} from './measurement_actions.js';
import { measurementRowMenu } from './measurement_row_menu.js';

const MODE_ICONS = { note: 'note', measured: 'measured' };
const PENDING_EXPORT_NOTICE = 'Exportación por medición pendiente de configurar.';
const NOTICE_MS = 3500;

let filtersSeq = 0;

function pluralMeasurements(count) {
  return `${formatCount(count)} ${count === 1 ? 'medición' : 'mediciones'}`;
}

function countMeasurements(measurements) {
  const counts = { total: measurements.length, note: 0, measured: 0, done: 0, pending: 0 };
  for (const measurement of measurements) {
    if (Object.prototype.hasOwnProperty.call(counts, measurement.mode)) counts[measurement.mode] += 1;
    if (getMeasurementStatus(measurement) === STATUS_DONE) counts.done += 1;
    else counts.pending += 1;
  }
  return counts;
}

function activeFilterCount(filters) {
  return (filters.mode !== 'all' ? 1 : 0) + (filters.status !== 'all' ? 1 : 0);
}

function buildFilterGroup({ label, key, options, filters, onRerender }) {
  const group = el('div', { class: 'filter-group' },
    el('span', { class: 'filter-group__label kicker' }, label));
  const segmented = el('div', {
    class: 'segmented',
    role: 'group',
    'aria-label': `Filtrar por ${label.toLowerCase()}`,
  });
  for (const option of options) {
    segmented.appendChild(el('button', {
      type: 'button',
      class: 'segment',
      'aria-pressed': filters[key] === option.value ? 'true' : 'false',
      on: {
        click: () => {
          if (filters[key] === option.value) return;
          filters[key] = option.value;
          onRerender();
        },
      },
    },
    el('span', { class: 'segment__label' }, option.label),
    el('span', { class: 'segment__count' }, formatCount(option.count))));
  }
  group.appendChild(segmented);
  return group;
}

// { project, view, onChanged, onAnnounce, onRerender }
//   view         mutable object owned by the project screen:
//                { filters: { mode: 'all'|'note'|'measured', status: 'all'|'done'|'pending' },
//                  filtersOpen: boolean }
//   onChanged()  re-renders the sections that depend on the project after a change
//   onAnnounce() shows a screen-level feedback flash
//   onRerender() re-renders this section (used on filter changes)
export function renderMeasurementsSection({ project, view, onChanged, onAnnounce, onRerender }) {
  const measurements = project.measurements || [];
  const filters = view.filters;
  const counts = countMeasurements(measurements);
  const filtered = measurements.filter((measurement) => (
    (filters.mode === 'all' || measurement.mode === filters.mode)
    && (filters.status === 'all' || getMeasurementStatus(measurement) === filters.status)
  ));
  const isFiltered = filters.mode !== 'all' || filters.status !== 'all';
  const activeCount = activeFilterCount(filters);
  const subtitle = isFiltered
    ? `Mostrando ${formatCount(filtered.length)} de ${pluralMeasurements(counts.total)}`
    : pluralMeasurements(counts.total);

  function renderItem(measurement) {
    const status = getMeasurementStatus(measurement);
    const href = `#${measurementPath(project.id, measurement)}`;

    const openLink = linkButton({
      label: 'Abrir',
      href,
      iconAfter: 'chevron-right',
      variant: 'primary',
      className: 'measurement-row__action measurement-row__action--open',
    });
    openLink.dataset.tip = 'Abrir — abre la medición para ver o editar su contenido.';

    // Subtle inline notice used by the pending "Exportar" menu entry.
    const notice = el('p', { class: 'measurement-row__notice', role: 'status' },
      icon('info', 16),
      el('span', {}, PENDING_EXPORT_NOTICE));
    notice.hidden = true;
    let noticeTimer = null;
    const showPendingExport = () => {
      notice.hidden = false;
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => {
        notice.hidden = true;
        noticeTimer = null;
      }, NOTICE_MS);
    };

    const rowMenu = measurementRowMenu({
      title: measurement.title,
      onRename: async () => {
        const result = await renameMeasurementFlow(project.id, measurement.id);
        if (!result || !result.savedMeasurement) return;
        onAnnounce({
          tone: 'ok',
          title: 'Medición renombrada',
          text: `Ahora se llama «${result.savedMeasurement.title}».`,
        });
        onChanged();
      },
      onDuplicate: busyClick(async () => {
        const result = await duplicateMeasurementFlow(project.id, measurement.id);
        if (!result || !result.savedMeasurement) return;
        onAnnounce({
          tone: 'ok',
          title: 'Medición duplicada',
          text: `Se creó «${result.savedMeasurement.title}».`,
        });
        onChanged();
      }),
      onExport: showPendingExport,
      onDelete: async () => {
        const result = await deleteMeasurementFlow(project.id, measurement.id);
        if (!result) return;
        onAnnounce({
          tone: 'ok',
          title: 'Medición eliminada',
          text: `Se eliminó «${measurement.title}» del proyecto.`,
        });
        onChanged();
      },
    });

    return el('article', { class: 'measurement-item', 'data-measurement-id': measurement.id },
      el('div', { class: 'measurement-row' },
        el('span', { class: 'measurement-row__icon', 'aria-hidden': 'true' },
          icon(MODE_ICONS[measurement.mode] || 'measured', 20)),
        el('div', { class: 'measurement-row__main' },
          el('h3', { class: 'measurement-row__title' }, measurement.title),
          el('div', { class: 'measurement-row__meta' },
            badge({ label: MODE_LABELS[measurement.mode] || MODE_LABELS.measured, tone: 'neutral' }),
            badge({
              label: getMeasurementStatusLabel(measurement),
              tone: status === STATUS_DONE ? 'ok' : 'warn',
            }))),
        el('div', { class: 'measurement-row__actions' }, openLink, rowMenu.element)),
      notice);
  }

  // Filters toggle: compact control in the section header with the active
  // filter count; unfolds the filter bar (collapsed by default).
  filtersSeq += 1;
  const filterBarId = `measurement-filters-${filtersSeq}`;
  const filtersToggle = button({
    label: 'Filtros',
    iconName: 'sliders',
    variant: activeCount > 0 ? 'secondary' : 'ghost',
    className: activeCount > 0
      ? 'measurements-filters-btn measurements-filters-btn--active'
      : 'measurements-filters-btn',
  });
  filtersToggle.setAttribute('aria-expanded', view.filtersOpen ? 'true' : 'false');
  filtersToggle.setAttribute('aria-controls', filterBarId);
  filtersToggle.dataset.tip = 'Filtros — muestra u oculta los filtros por modo y estado de las mediciones.';
  filtersToggle.appendChild(el('span', {
    class: activeCount > 0
      ? 'measurements-filters-btn__count'
      : 'measurements-filters-btn__count measurements-filters-btn__count--empty',
  }, String(activeCount)));
  if (activeCount > 0) {
    filtersToggle.setAttribute('aria-label', `Filtros (${activeCount} activos)`);
  }
  filtersToggle.addEventListener('click', () => {
    view.filtersOpen = !view.filtersOpen;
    onRerender();
  });

  const body = [];
  if (counts.total === 0) {
    body.push(el('div', { class: 'measurement-list-empty' },
      emptyState({
        iconName: 'measured',
        title: 'Sin mediciones',
        text: 'Crea una medición de Notas y Cálculo o un Plano + Cálculos para empezar.',
        action: button({
          label: 'Crear primera medición',
          iconName: 'plus',
          variant: 'primary',
          onClick: () => createMeasurementAndOpen(project.id),
        }),
      })));
  } else {
    const filterBar = el('div', {
      class: 'filter-bar',
      id: filterBarId,
      hidden: !view.filtersOpen,
    },
    buildFilterGroup({
      label: 'Modo',
      key: 'mode',
      options: [
        { value: 'all', label: 'Todas', count: counts.total },
        ...MEASUREMENT_MODES.map((mode) => ({ value: mode, label: MODE_LABELS[mode], count: counts[mode] })),
      ],
      filters,
      onRerender,
    }),
    buildFilterGroup({
      label: 'Estado',
      key: 'status',
      options: [
        { value: 'all', label: 'Todos', count: counts.total },
        { value: STATUS_DONE, label: 'Completas', count: counts.done },
        { value: STATUS_PENDING, label: 'Pendientes', count: counts.pending },
      ],
      filters,
      onRerender,
    }));
    body.push(filterBar);

    if (filtered.length) {
      const list = el('div', { class: 'measurement-list' });
      for (const measurement of filtered) list.appendChild(renderItem(measurement));
      body.push(list);
    } else {
      body.push(el('div', { class: 'measurement-list-empty' },
        emptyState({
          iconName: 'info',
          title: 'Sin resultados',
          text: 'Ninguna medición coincide con los filtros seleccionados.',
          action: button({
            label: 'Limpiar filtros',
            variant: 'secondary',
            onClick: () => {
              filters.mode = 'all';
              filters.status = 'all';
              onRerender();
            },
          }),
        })));
    }
  }

  return card({
    title: 'Mediciones',
    subtitle,
    actions: [
      filtersToggle,
      button({
        label: 'Nueva medición',
        iconName: 'plus',
        variant: 'primary',
        className: 'measurements-new-btn',
        onClick: () => createMeasurementAndOpen(project.id),
      }),
    ],
    flush: true,
    body,
  });
}
