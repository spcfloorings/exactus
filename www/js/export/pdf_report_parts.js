// PDF report parts (pure module): project data rows + KPI strip (O1), costs
// block with final navy total, partial notice (rule 14), automatic
// "Avisos y condiciones" (O2), signatures (O4), O9 note; review warnings and
// the cover configuration summary. No DOM, no jsPDF, no storage.

import {
  formatTaxPct,
  unpricedLinesLabel,
  unpricedLinesTitle,
} from '../calc/costs.js';
import { countCalcsWithoutQuotedMaterial } from '../calc/project_summary.js';
import {
  SECTION_DEFS,
  getSectionAvailability,
  hasDrawablePlan,
  presetLabel,
} from './pdf_config.js';
import {
  formatPdfDate,
  formatPdfMoney,
  isObject,
  listOf,
  trimText,
} from './pdf_format.js';
import { hasMeasurementContent } from './pdf_rows.js';

const INCLUDE_MANUAL_CALCS = Object.freeze({ includeManualCalcs: true });

export const PDF_SIGNATURES = Object.freeze([
  Object.freeze({ title: 'Preparado por', nameLegend: 'Nombre y firma', dateLegend: 'Fecha' }),
  Object.freeze({ title: 'Revisado / aprobado por', nameLegend: 'Nombre y firma', dateLegend: 'Fecha' }),
]);

export const LOCAL_NOTE = 'Documento generado localmente; precios en USD.';

function pluralLine(count) {
  return `${count} ${count === 1 ? 'línea' : 'líneas'}`;
}

// Estado del proyecto: explicit project.estado if present (same optional field
// the Sheet payload reads); otherwise a derived, honest label from content.
export function projectStateLabel(project, measurements) {
  const explicit = trimText(isObject(project) ? project.estado : '');
  if (explicit) return explicit;
  const list = listOf(measurements).filter(isObject);
  if (!list.length) return 'Sin mediciones';
  return list.every(hasMeasurementContent) ? 'Completo' : 'Incompleto';
}

// --- Data page (O1 KPIs, O7 state and units) -------------------------------------

export function buildDataBlock({
  project,
  projectName,
  unitSystem,
  unitSystemLabelText,
  scopeCount,
  materialCount,
  showTotal,
  totalText,
  unpricedCount,
}) {
  const source = isObject(project) ? project : {};
  const unitsText = `${unitSystem === 'm' ? 'Métrico' : 'Imperial'} · ${unitSystemLabelText}`;
  const rows = [
    { label: 'IDPROYECTO', value: trimText(source.idProyecto, '—') },
    { label: 'Nombre', value: projectName },
    { label: 'Cliente', value: trimText(source.client, '—') },
    { label: 'Dirección', value: trimText(source.address, '—') },
    { label: 'Descripción', value: trimText(source.description, '—'), full: true },
    { label: 'Fecha', value: source.date ? formatPdfDate(source.date) : '—' },
    { label: 'Estado', value: projectStateLabel(source, source.measurements) },
    { label: 'Unidades', value: unitsText, full: true },
  ];
  const kpis = [
    { label: 'Mediciones y notas', value: String(scopeCount) },
    { label: 'Materiales', value: String(materialCount) },
  ];
  if (showTotal) kpis.push({ label: 'Total estimado', value: totalText || formatPdfMoney(0) });
  if (unpricedCount > 0) {
    kpis.push({
      label: unpricedCount === 1 ? 'Línea sin cotizar' : 'Líneas sin cotizar',
      value: String(unpricedCount),
    });
  }
  return { rows, kpis };
}

// --- Avisos y condiciones (O2, automatic from data) ------------------------------

export function buildConditions({
  measurementScope,
  scopeList,
  unpricedCount,
  totalText,
  unavailableCount,
}) {
  const conditions = [];
  if (unpricedCount > 0) {
    conditions.push({
      tone: 'warn',
      text: `Sin cotizar (${pluralLine(unpricedCount)}): ${unpricedLinesLabel(unpricedCount)}.`,
    });
    conditions.push({
      tone: 'warn',
      text: `Total parcial: ${totalText} (suma solo las líneas con precio).`,
    });
  }
  if (unavailableCount > 0) {
    conditions.push({
      tone: 'warn',
      text: `Cálculos no disponibles: ${unavailableCount} ${unavailableCount === 1 ? 'cálculo' : 'cálculos'} sin datos en el dibujo ${unavailableCount === 1 ? 'se muestra' : 'se muestran'} como «No disponible».`,
    });
  }
  const empty = listOf(scopeList).filter((measurement) => !hasMeasurementContent(measurement));
  if (empty.length) {
    const titles = empty.map((measurement) => trimText(measurement.title, 'Medición sin título')).join(', ');
    conditions.push({
      tone: 'warn',
      text: `Mediciones o notas sin contenido (${empty.length}): ${titles}.`,
    });
  }
  if (measurementScope) {
    conditions.push({
      tone: 'info',
      text: 'Alcance «Esta medición»: el total es el subtotal de materiales de la medición; los ajustes, impuesto y total general son del proyecto completo.',
    });
  }
  if (!conditions.some((item) => item.tone === 'warn')) {
    conditions.unshift({
      tone: 'info',
      text: 'Sin avisos pendientes: todas las líneas tienen precio y los cálculos están disponibles.',
    });
  }
  return conditions;
}

// --- Costs block (section 5, always last) -----------------------------------------

export function buildCostsBlock({
  measurementScope,
  projectCosts,
  measurementCosts,
  conditions,
}) {
  if (measurementScope) {
    const subtotalText = formatPdfMoney(measurementCosts ? measurementCosts.subtotalMateriales : 0);
    const unpriced = measurementCosts ? measurementCosts.unpricedCount : 0;
    const isPartial = Boolean(measurementCosts && measurementCosts.isPartial);
    const rows = [
      { label: 'Subtotal de materiales', value: subtotalText },
      { label: 'TOTAL DE LA MEDICIÓN', value: subtotalText, navy: true },
    ];
    const partialNotice = unpriced > 0
      ? {
        title: `Sin cotizar (${pluralLine(unpriced)})`,
        text: `Total parcial: ${subtotalText} · ${unpricedLinesLabel(unpriced)}: el total es parcial porque solo suma líneas con precio. Las líneas sin cotizar no bloquean la exportación.`,
      }
      : null;
    return {
      scope: 'measurement',
      rows,
      totalLabel: 'TOTAL DE LA MEDICIÓN',
      totalText: subtotalText,
      isPartial,
      unpricedLines: unpriced,
      partialNotice,
      warning: partialNotice,
      conditions: listOf(conditions),
      signatures: PDF_SIGNATURES,
      note: LOCAL_NOTE,
    };
  }
  const totalText = formatPdfMoney(projectCosts.totalGeneral);
  const rows = [
    { label: 'Subtotal de materiales', value: formatPdfMoney(projectCosts.subtotalMateriales) },
    { label: 'Mano de obra / ajuste', value: formatPdfMoney(projectCosts.laborOrAdjustment) },
    { label: `Impuesto (${formatTaxPct(projectCosts.taxPct)} %)`, value: formatPdfMoney(projectCosts.impuesto) },
    { label: 'TOTAL ESTIMADO', value: totalText, navy: true },
  ];
  const unpriced = projectCosts.unpricedLines;
  const partialNotice = unpriced > 0
    ? {
      title: `Sin cotizar (${pluralLine(unpriced)})`,
      text: `Total parcial: ${totalText} · ${unpricedLinesLabel(unpriced)}: el total estimado es parcial porque solo suma líneas con precio. Las líneas sin cotizar no bloquean la exportación.`,
    }
    : null;
  return {
    scope: 'project',
    rows,
    totalLabel: 'TOTAL ESTIMADO',
    totalText,
    isPartial: projectCosts.isPartial === true,
    unpricedLines: unpriced,
    partialNotice,
    warning: partialNotice,
    conditions: listOf(conditions),
    signatures: PDF_SIGNATURES,
    note: LOCAL_NOTE,
  };
}

// --- Final warnings (review chips on step 3) ---------------------------------------

export function buildFinalWarnings({
  measurementScope,
  scopeMeasurement,
  scopeList,
  summaryList,
  sections,
  projectCosts,
  measurementCosts,
}) {
  const warnings = [];
  if (measurementScope && !scopeMeasurement) {
    warnings.push({
      tone: 'warn',
      title: 'Medición no encontrada',
      text: 'La medición elegida ya no existe en el proyecto; el reporte solo incluye la portada.',
    });
    return warnings;
  }
  if (measurementScope && scopeMeasurement) {
    const counts = summaryList.length > 0;
    const mode = scopeMeasurement.mode === 'note' ? 'note' : 'measured';
    warnings.push({
      tone: 'info',
      title: counts ? 'En totales: sí' : 'En totales: no',
      text: counts
        ? 'Esta medición o nota suma en los totales del proyecto.'
        : (mode === 'note'
          ? 'Esta medición no suma en los totales del proyecto (fuera de totales o sin cálculos manuales).'
          : 'Esta medición no suma en los totales del proyecto (fuera de totales, sin dibujo o sin cálculos realizados).'),
    });
  }
  if (sections.plans) {
    const drawable = listOf(scopeList).filter(hasDrawablePlan).length;
    if (!drawable) {
      warnings.push({
        tone: 'info',
        title: 'Sin planos dibujados',
        text: measurementScope
          ? 'La medición elegida no tiene plano dibujado; la sección Planos se omite.'
          : 'Ninguna medición del proyecto tiene plano dibujado; la sección Planos se omite.',
      });
    }
  }
  const unpriced = measurementScope
    ? (measurementCosts ? measurementCosts.unpricedCount : 0)
    : projectCosts.unpricedLines;
  if (unpriced > 0) {
    warnings.push({
      tone: 'warn',
      title: unpricedLinesTitle(unpriced),
      text: measurementScope
        ? `${unpricedLinesLabel(unpriced)}: el total de la medición es parcial porque solo suma líneas con precio. Las líneas sin cotizar no bloquean la exportación.`
        : `${unpricedLinesLabel(unpriced)}: el total costo de mediciones y el total general son parciales porque solo suman líneas con precio. Las líneas sin cotizar no bloquean la exportación.`,
    });
  }
  const missingCalcs = countCalcsWithoutQuotedMaterial(
    measurementScope ? scopeList : summaryList,
    INCLUDE_MANUAL_CALCS,
  );
  if (missingCalcs > 0) {
    warnings.push({
      tone: 'warn',
      title: missingCalcs === 1
        ? '1 cálculo agregado aún no tiene materiales cotizados.'
        : `${missingCalcs} cálculos agregados aún no tienen materiales cotizados.`,
      text: missingCalcs === 1
        ? 'Ese cálculo no tiene materiales con precio: agrégale un material o cotízalo en la pantalla Cálculos para que sume en los costos.'
        : 'Esos cálculos no tienen materiales con precio: agrega materiales o cotízalos en la pantalla Cálculos para que sumen en los costos.',
    });
  }
  return warnings;
}

// --- Cover configuration summary ----------------------------------------------------

export function buildConfigSummary(config, project, scopeLabel, presetId) {
  const sections = config.sections;
  const availability = getSectionAvailability(project, config);
  const included = SECTION_DEFS.filter((def) => {
    const av = availability[def.id];
    if (av && av.disabled) return false;
    return sections[def.id] === true;
  }).map((def) => def.label);
  const planSizeApplies = sections.plans === true
    && !(availability.plans && availability.plans.disabled);
  const rows = [
    { label: 'Alcance', value: scopeLabel, full: true },
    { label: 'Contenido', value: presetId === 'custom' ? 'Personalizado' : presetLabel(presetId), full: true },
    { label: 'Secciones', value: included.length ? included.join(' · ') : 'Ninguna (solo portada)', full: true },
    { label: 'Diseño del PDF', value: config.options.design === 'elegant' ? 'Elegante' : 'Minimalista' },
    { label: 'Papel', value: config.options.paper === 'a4' ? 'A4' : 'Letter' },
  ];
  if (planSizeApplies) {
    rows.push({ label: 'Tamaño de plano', value: config.options.planSize === 'large' ? 'Grande' : 'Normal' });
  }
  return rows;
}
