// DOM builders for the 3-step full-screen PDF export process (Phases 1-2):
//   Step 1 — Scope: "Proyecto completo" | "Esta medición" + project list.
//   Step 2 — Content & presentation: 4 presets + "Personalizado" state, fine
//            checkboxes with sub-options and disabled-with-reason rows, plus
//            Papel (Letter/A4) and Diseño (Minimalista/Elegante).
//   Step 3 — Review: agreed summary, live counter ("El PDF incluirá: N
//            mediciones, M planos, K cálculos, L líneas de materiales"),
//            warning chips, filename preview and empty-content notice.
// Pure DOM builders: state lives in ui/pdf_modal.js, which passes `config`
// and receives `onChange(nextConfig, focusId)` callbacks. Touch controls
// (>= 48 px) are styled in css/screens/pdf_modal.css with app tokens.

import { el } from '../core/dom.js';
import { MODE_LABELS, getMeasurementStatusLabel } from '../core/model.js';
import {
  DESIGN_OPTIONS,
  PAPER_OPTIONS,
  PRESET_DEFS,
  SECTION_DEFS,
  applyPreset,
  cloneConfig,
  detectPreset,
  getSectionAvailability,
  isValidPreset,
  pdfExportFileName,
  presetDisabledReason,
  presetLabel,
} from '../export/pdf_config.js';
import { buildPdfReportModel, hasReportContent } from '../export/pdf_sections.js';
import { flash } from './components.js';
import { icon } from './icons.js';

function stepHead(title, lead) {
  return el('header', { class: 'pf-step__head' },
    el('h2', { class: 'pf-step__title', tabindex: '-1', dataset: { pfStepTitle: '' } }, title),
    lead ? el('p', { class: 'pf-step__lead' }, lead) : null);
}

function measurementMeta(measurement) {
  const parts = [];
  const mode = measurement.mode === 'note' ? 'note' : 'measured';
  if (measurement.mode) parts.push(MODE_LABELS[mode] || String(measurement.mode));
  const status = getMeasurementStatusLabel(measurement);
  if (status) parts.push(status);
  if (mode === 'measured' || mode === 'note') {
    parts.push(measurement.includeInTotals === true ? 'En totales' : 'Fuera de totales');
  }
  return parts.join(' · ');
}

// --- Step 1: scope ------------------------------------------------------------------

export function buildScopeStep({ project, config, onChange }) {
  const measurements = Array.isArray(project.measurements)
    ? project.measurements.filter((item) => item && typeof item === 'object')
    : [];
  const hasMeasurements = measurements.length > 0;
  const scopeType = config.scope.type === 'measurement' ? 'measurement' : 'project';

  function selectScope(type) {
    if (type === scopeType) return;
    const next = cloneConfig(config);
    if (type === 'measurement') {
      const remembered = config.scope.measurementId;
      const fallback = measurements[0] ? measurements[0].id : null;
      const exists = remembered && measurements.some((item) => item.id === remembered);
      next.scope.type = 'measurement';
      next.scope.measurementId = exists ? remembered : fallback;
      onChange(next, 'pf-scope-measurement');
    } else {
      next.scope.type = 'project';
      onChange(next, 'pf-scope-project');
    }
  }

  function scopeCard(type, title, description, disabled, reason) {
    const id = `pf-scope-${type}`;
    const input = el('input', {
      type: 'radio',
      id,
      name: 'pf-scope',
      value: type,
      class: 'pf-choice__input',
      dataset: { pfScope: type },
    });
    input.checked = scopeType === type;
    input.disabled = Boolean(disabled);
    input.addEventListener('change', () => {
      if (input.checked) selectScope(type);
    });
    return el('label', {
      class: 'pf-choice',
      for: id,
      dataset: { pfScopeCard: type },
    },
    input,
    el('span', { class: 'pf-choice__body' },
      el('span', { class: 'pf-choice__title' }, title),
      el('span', { class: 'pf-choice__text' }, description),
      disabled ? el('span', { class: 'pf-row__reason' }, `No disponible: ${reason}`) : null),
    el('span', { class: 'pf-choice__mark', 'aria-hidden': 'true' }, icon('check', 18)));
  }

  const children = [
    stepHead(
      '¿Qué quieres exportar?',
      'Elige el alcance del reporte. La portada, la fecha y hora de generación y el pie de página se incluyen siempre.',
    ),
    el('div', { class: 'pf-choices', role: 'radiogroup', 'aria-label': 'Alcance del reporte' },
      scopeCard(
        'project',
        'Proyecto completo',
        'Todo el proyecto: datos, mediciones y notas, cálculos y materiales consolidados y costos.',
        false,
        '',
      ),
      scopeCard(
        'measurement',
        'Esta medición',
        'Solo una medición o nota: su bloque con cálculos, materiales, plano y subtotal, más los consolidados y costos de esa medición.',
        !hasMeasurements,
        'El proyecto no tiene mediciones.',
      )),
  ];

  if (scopeType === 'measurement' && hasMeasurements) {
    const pickerTitle = el('h3', { class: 'pf-group__title', id: 'pf-pick-title' }, 'Elige la medición');
    const list = el('div', {
      class: 'pf-picklist',
      role: 'radiogroup',
      'aria-labelledby': 'pf-pick-title',
      dataset: { pfMeasurementList: '' },
    });
    measurements.forEach((measurement, index) => {
      const id = `pf-measurement-${measurement.id}`;
      const input = el('input', {
        type: 'radio',
        id,
        name: 'pf-measurement',
        value: measurement.id,
        class: 'pf-pick__input',
      });
      input.checked = config.scope.measurementId === measurement.id;
      input.addEventListener('change', () => {
        if (!input.checked) return;
        const next = cloneConfig(config);
        next.scope.type = 'measurement';
        next.scope.measurementId = measurement.id;
        onChange(next, id);
      });
      list.appendChild(el('label', {
        class: 'pf-pick',
        for: id,
        dataset: { pfMeasurement: measurement.id },
      },
      input,
      el('span', { class: 'pf-pick__index', 'aria-hidden': 'true' }, String(index + 1).padStart(2, '0')),
      el('span', { class: 'pf-pick__body' },
        el('span', { class: 'pf-pick__title' }, measurement.title || 'Medición sin título'),
        el('span', { class: 'pf-pick__meta' }, measurementMeta(measurement))),
      el('span', { class: 'pf-pick__check', 'aria-hidden': 'true' }, icon('check', 18))));
    });
    children.push(el('section', { class: 'pf-group', 'aria-labelledby': 'pf-pick-title' }, pickerTitle, list));
  } else if (scopeType === 'measurement') {
    children.push(el('p', { class: 'pf-note' }, 'El proyecto no tiene mediciones; vuelve a elegir «Proyecto completo».'));
  }

  children.push(el('p', { class: 'pf-hint' },
    'Con «Esta medición» el reporte se calcula solo con esa medición o nota y los costos muestran su subtotal (sin ajustes, impuesto ni total general del proyecto). Se genera un solo PDF por exportación.'));

  return { node: el('div', { class: 'pf-step', dataset: { pfStep: '1' } }, children) };
}

// --- Step 2: content & presentation ------------------------------------------------

function optionCards({ title, name, options, current, onChange, idPrefix }) {
  const group = el('div', { class: 'pf-choices pf-choices--options', role: 'radiogroup', 'aria-label': title });
  for (const option of options) {
    const id = `${idPrefix}-${option.id}`;
    const input = el('input', {
      type: 'radio',
      id,
      name,
      value: option.id,
      class: 'pf-choice__input',
    });
    input.checked = current === option.id;
    input.addEventListener('change', () => {
      if (input.checked) onChange(option.id, id);
    });
    group.appendChild(el('label', { class: 'pf-choice pf-choice--compact', for: id }, input,
      el('span', { class: 'pf-choice__body' },
        el('span', { class: 'pf-choice__title' }, option.label),
        el('span', { class: 'pf-choice__text' }, option.description)),
      el('span', { class: 'pf-choice__mark', 'aria-hidden': 'true' }, icon('check', 18))));
  }
  return group;
}

export function buildContentStep({ project, config, error = null, onChange }) {
  const availability = getSectionAvailability(project, config);
  const presetId = detectPreset(config, project);
  const sections = config.sections;

  const patch = (mutator, focusId) => {
    const next = cloneConfig(config);
    mutator(next);
    onChange(next, focusId);
  };

  // Presets.
  const presetGroup = el('div', {
    class: 'pf-choices pf-presets',
    role: 'radiogroup',
    'aria-label': 'Contenido del reporte',
  });
  for (const preset of PRESET_DEFS) {
    const enabled = isValidPreset(preset.id, availability);
    const id = `pf-preset-${preset.id}`;
    const input = el('input', {
      type: 'radio',
      id,
      name: 'pf-preset',
      value: preset.id,
      class: 'pf-choice__input',
    });
    input.checked = presetId === preset.id;
    input.disabled = !enabled;
    input.addEventListener('change', () => {
      if (!input.checked) return;
      const next = applyPreset(config, preset.id, project);
      onChange(next, id);
    });
    const disabledReason = !enabled ? presetDisabledReason(preset.id, availability) : '';
    presetGroup.appendChild(el('label', {
      class: 'pf-choice pf-choice--preset',
      for: id,
      dataset: { pfPreset: preset.id },
    },
    input,
    el('span', { class: 'pf-choice__body' },
      el('span', { class: 'pf-choice__title' }, preset.label),
      el('span', { class: 'pf-choice__text' }, preset.description),
      disabledReason ? el('span', { class: 'pf-row__reason' }, disabledReason) : null),
    el('span', { class: 'pf-choice__mark', 'aria-hidden': 'true' }, icon('check', 18))));
  }

  const contentIndicator = el('p', { class: 'pf-current', dataset: { pfCurrent: presetId } },
    el('span', { class: 'pf-current__label' }, 'Contenido: '),
    el('strong', { class: 'pf-current__value' }, presetId === 'custom' ? 'Personalizado' : presetLabel(presetId)));
  if (presetId === 'custom') contentIndicator.classList.add('pf-current--custom');

  // Fine sections.
  const rowNodes = [];
  const plansLocked = presetId === 'plans';
  for (const def of SECTION_DEFS) {
    const av = availability[def.id] || { disabled: false, reason: '' };
    const nested = Boolean(def.nested);
    const id = `pf-sec-${def.id}`;
    const input = el('input', {
      type: 'checkbox',
      id,
      class: 'pf-check__input',
      dataset: { pfSectionInput: def.id },
    });
    input.checked = sections[def.id] === true;
    input.disabled = av.disabled === true;
    input.addEventListener('change', () => {
      const checked = input.checked;
      patch((next) => {
        next.sections[def.id] = checked;
        if (def.id === 'plans' && checked && next.options.planSize !== 'large' && next.options.planSize !== 'normal') {
          next.options.planSize = 'normal';
        }
      }, id);
    });

    const extra = [];
    if (def.id === 'measurements' && sections.measurements && !sections.costs) {
      extra.push(el('span', { class: 'pf-row__note' }, 'Los precios y subtotales de cada bloque se ocultan: «Costos y totales» está desmarcado.'));
    }
    if (def.id === 'materials') {
      extra.push(el('span', { class: 'pf-row__note' }, 'El consolidado siempre muestra precios.'));
    }
    if (def.id === 'plans') {
      const sizeGroup = el('div', {
        class: 'pf-suboption',
        role: 'radiogroup',
        'aria-label': 'Tamaño del plano',
      }, el('span', { class: 'pf-suboption__label' }, 'Tamaño:'));
      for (const size of [{ id: 'normal', label: 'Normal' }, { id: 'large', label: 'Grande' }]) {
        const sid = `pf-plansize-${size.id}`;
        const sinput = el('input', {
          type: 'radio',
          id: sid,
          name: 'pf-plansize',
          value: size.id,
          class: 'pf-seg__input',
        });
        sinput.checked = config.options.planSize === size.id;
        sinput.disabled = !sections.plans || plansLocked || av.disabled;
        sinput.addEventListener('change', () => {
          if (!sinput.checked) return;
          patch((next) => { next.options.planSize = size.id; }, sid);
        });
        sizeGroup.appendChild(el('label', {
          class: 'pf-seg__option',
          for: sid,
          dataset: { pfPlanSize: size.id },
        }, sinput, el('span', { class: 'pf-seg__label' }, size.label)));
      }
      if (plansLocked) {
        sizeGroup.appendChild(el('span', { class: 'pf-suboption__note' }, 'Grande fijo en «Solo planos».'));
      } else if (!sections.plans) {
        sizeGroup.appendChild(el('span', { class: 'pf-suboption__note' }, 'Marca «Planos» para elegir el tamaño.'));
      }
      extra.push(sizeGroup);
    }

    rowNodes.push(el('div', {
      class: nested ? 'pf-row pf-row--nested' : 'pf-row',
      dataset: { pfSection: def.id, disabled: av.disabled ? 'true' : 'false' },
    },
    el('label', { class: 'pf-check', for: id },
      input,
      el('span', { class: 'pf-check__body' },
        el('span', { class: 'pf-row__title' }, def.label),
        el('span', { class: 'pf-row__text' }, def.description),
        av.disabled && av.reason ? el('span', { class: 'pf-row__reason' }, av.reason) : null,
        extra))));
  }

  const options = el('section', { class: 'pf-group', 'aria-label': 'Presentación' },
    el('h3', { class: 'pf-group__title' }, 'Presentación'),
    el('div', { class: 'pf-option-block' },
      el('h4', { class: 'pf-option-block__title', id: 'pf-paper-title' }, 'Papel'),
      optionCards({
        title: 'Papel',
        name: 'pf-paper',
        options: PAPER_OPTIONS,
        current: config.options.paper,
        idPrefix: 'pf-paper',
        onChange: (value, focusId) => patch((next) => { next.options.paper = value; }, focusId),
      })),
    el('div', { class: 'pf-option-block' },
      el('h4', { class: 'pf-option-block__title', id: 'pf-design-title' }, 'Diseño del PDF'),
      optionCards({
        title: 'Diseño del PDF',
        name: 'pf-design',
        options: DESIGN_OPTIONS,
        current: config.options.design,
        idPrefix: 'pf-design',
        onChange: (value, focusId) => patch((next) => { next.options.design = value; }, focusId),
      })));

  return {
    node: el('div', { class: 'pf-step', dataset: { pfStep: '2' } },
      stepHead(
        'Contenido y presentación',
        'Elige un preset o ajusta las secciones una a una. La portada se incluye siempre y el reporte se arma en orden fijo: datos, mediciones y notas, cálculos, materiales y costos.',
      ),
      error
        ? el('div', { class: 'pf-error', role: 'alert', dataset: { pfStepError: '' } },
          flash({ tone: 'warn', title: 'Sin contenido aplicable', text: error }))
        : null,
      el('section', { class: 'pf-group', 'aria-label': 'Contenido' },
        el('div', { class: 'pf-group__head' },
          el('h3', { class: 'pf-group__title' }, 'Qué incluir'),
          contentIndicator),
        presetGroup,
        el('div', { class: 'pf-sublist' }, rowNodes)),
      options),
  };
}

// --- Step 3: review -------------------------------------------------------------------

function plural(count, singular, pluralWord) {
  const number = Math.max(0, Math.floor(Number(count) || 0));
  return `${number} ${number === 1 ? singular : pluralWord}`;
}

export function buildReviewStep({ project, config, now = new Date() }) {
  const model = buildPdfReportModel({ project, config, planImages: null, now: new Date(now.getTime()) });
  const content = hasReportContent(model);
  const filename = pdfExportFileName(project, config, now);
  const presetId = model.presetId;
  const counts = model.counts || {};

  const summaryRows = [
    { key: 'scope', label: 'Alcance', value: model.scope.label },
    {
      key: 'content',
      label: 'Contenido',
      value: presetId === 'custom' ? 'Personalizado' : presetLabel(presetId),
    },
    {
      key: 'sections',
      label: 'Secciones',
      value: model.sectionLabels.length ? model.sectionLabels.join(' · ') : 'Ninguna (solo portada)',
    },
    {
      key: 'paper',
      label: 'Papel',
      value: model.paper === 'a4' ? 'A4' : 'Letter',
    },
    {
      key: 'design',
      label: 'Diseño del PDF',
      value: model.design === 'elegant' ? 'Elegante' : 'Minimalista',
    },
  ];
  if (model.planSizeApplies) {
    summaryRows.push({
      key: 'planSize',
      label: 'Tamaño de plano',
      value: model.planSize === 'large' ? 'Grande' : 'Normal',
    });
  }

  const summary = el('dl', { class: 'pf-summary', dataset: { pfSummary: '' } });
  for (const row of summaryRows) {
    summary.appendChild(el('div', { class: 'pf-summary__row', dataset: { pfSummaryRow: row.key } },
      el('dt', { class: 'pf-summary__label' }, row.label),
      el('dd', { class: 'pf-summary__value' }, row.value)));
  }

  const counterText = `El PDF incluirá: ${plural(counts.measurements, 'medición', 'mediciones')}, `
    + `${plural(counts.plans, 'plano', 'planos')}, ${plural(counts.calculations, 'cálculo', 'cálculos')}, `
    + `${plural(counts.materialLines, 'línea', 'líneas')} de materiales.`;
  const counter = el('div', { class: 'pf-counter', dataset: { pfCounter: '' }, 'aria-live': 'polite' },
    el('p', { class: 'pf-counter__text' }, counterText),
    el('p', { class: 'pf-counter__sub' }, 'Solo se cuentan las secciones marcadas que aplican al alcance elegido.'));

  const warnings = Array.isArray(model.warnings) ? model.warnings : [];
  const chipRow = el('div', { class: 'pf-chips', dataset: { pfWarnings: '' }, 'aria-label': 'Avisos del reporte' });
  for (const warning of warnings) {
    chipRow.appendChild(el('span', {
      class: warning.tone === 'info' ? 'pf-chip pf-chip--info' : 'pf-chip pf-chip--warn',
      title: warning.text || '',
      dataset: { pfWarning: warning.title || '' },
    }, warning.title || 'Aviso'));
  }

  const filenameBlock = el('div', { class: 'pf-filename', dataset: { pfFilename: '' } },
    el('span', { class: 'pf-filename__label' }, 'Archivo previsto'),
    el('code', { class: 'pf-filename__value' }, filename));

  const emptyNotice = !content
    ? el('div', { class: 'pf-error', role: 'alert', dataset: { pfEmpty: '' } },
      flash({
        tone: 'warn',
        title: 'No hay contenido aplicable',
        text: 'Con esta configuración solo se generaría la portada. Vuelve a «Atrás» y marca al menos una sección con contenido.',
      }))
    : null;

  const node = el('div', { class: 'pf-step', dataset: { pfStep: '3' } },
    stepHead(
      'Revisar y descargar',
      'Comprueba el alcance y el contenido antes de generar el PDF.',
    ),
    emptyNotice,
    el('section', { class: 'pf-panel', 'aria-label': 'Resumen de lo acordado' }, summary),
    el('section', { class: 'pf-panel', 'aria-label': 'Contenido incluido' }, counter, chipRow),
    filenameBlock);

  return { node, model, hasContent: content, filename };
}
