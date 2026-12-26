// PDF report model: pure module, no DOM, no jsPDF, no storage. The painter
// (export/pdf_paint.js + pdf_paint_measurements.js) only lays out strings,
// rows and images built here.
//
// Fixed report structure (2026-12-25 plan):
//   0 Cover (always) -> 1 Datos del proyecto (+ KPI strip) -> 2 Mediciones y
//   notas (one block per measurement/note; standalone Planos section only
//   when "Mediciones y notas" is off and "Planos" is on) -> 3 Cálculos del
//   proyecto (all calculations, drawing + manual, with O8 totals by magnitude)
//   -> 4 Materiales del proyecto (consolidated, always priced, O3 purchase
//   detail) -> 5 Costos y totales (final navy total, partial notice, O2
//   conditions, O4 signatures, O9 note).
//
// Scope (config.scope): whole project or ONE measurement. With one
// measurement the model is filtered to it (its block, summary tables computed
// with it only, costs = its material subtotal and a scope note).
//
// Empty sections are returned as null so the painter skips them (no blank
// pages). Version (APP_VERSION) comes from export/pdf_config.js and the
// generation date/time is captured once by export/pdf.js.

import { unitSystemLabel } from '../core/units.js';
import { normalizeCalculations } from '../calc/calculations.js';
import { normalizeManualCalcs } from '../calc/manual_calcs.js';
import {
  calculateMeasurementCosts,
  calculateProjectCosts,
} from '../calc/costs.js';
import {
  APP_VERSION,
  SECTION_DEFS,
  detectPreset,
  getSectionAvailability,
  hasDrawablePlan,
  normalizeExportConfig,
  scopeMeasurements,
  summaryMeasurements,
  validMaterialLines,
} from './pdf_config.js';
import {
  formatPdfDate,
  formatPdfDateTime,
  formatPdfMoney,
  describeMaterialParams,
  isObject,
  trimText,
} from './pdf_format.js';
import {
  buildMeasurementBlocks,
  buildProjectCalculations,
  buildProjectMaterials,
  normalizedMode,
} from './pdf_rows.js';
import {
  buildConfigSummary,
  buildConditions,
  buildCostsBlock,
  buildDataBlock,
  buildFinalWarnings,
  LOCAL_NOTE,
} from './pdf_report_parts.js';

export { APP_VERSION };
export {
  formatPdfMoney,
  formatPdfDateTime,
  formatPdfDate,
  describeMaterialParams,
};

const INCLUDE_MANUAL_CALCS = Object.freeze({ includeManualCalcs: true });

// --- Whole report model ---------------------------------------------------------

export function buildPdfReportModel({
  project,
  config: rawConfig = null,
  planImages = null,
  now = new Date(),
} = {}) {
  const source = isObject(project) ? project : {};
  const config = normalizeExportConfig(rawConfig, source);
  const availability = getSectionAvailability(source, config);
  const sections = config.sections;
  const planSizeApplies = sections.plans === true
    && !(availability.plans && availability.plans.disabled);
  const measurementScope = config.scope.type === 'measurement';
  const scopeList = scopeMeasurements(source, config);
  const scopeMeasurement = measurementScope ? (scopeList[0] || null) : null;
  const summaryList = summaryMeasurements(source, config);
  const unitSystem = source.unitSystem || 'ft_in_frac';
  const projectName = trimText(source.name, 'Proyecto sin título');
  const generatedAt = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const dateTimeLabel = formatPdfDateTime(generatedAt);
  const versionLabel = `Exactus v${APP_VERSION}`;
  const generatedLabel = `Generado: ${dateTimeLabel}`;
  const presetId = detectPreset(config, source);
  const scopedMeasurementTitle = scopeMeasurement
    ? trimText(scopeMeasurement.title, scopeMeasurement.mode === 'note' ? 'Nota sin título' : 'Medición sin título')
    : 'Medición no encontrada';
  const scopeLabel = measurementScope ? `Medición: ${scopedMeasurementTitle}` : 'Proyecto completo';
  const unitSystemLabelText = unitSystemLabel(unitSystem);

  const projectCosts = calculateProjectCosts(source, INCLUDE_MANUAL_CALCS);
  const measurementCosts = measurementScope && scopeMeasurement
    ? calculateMeasurementCosts(scopeMeasurement, INCLUDE_MANUAL_CALCS)
    : null;
  const scopeTotalText = measurementScope
    ? formatPdfMoney(measurementCosts ? measurementCosts.subtotalMateriales : 0)
    : formatPdfMoney(projectCosts.totalGeneral);
  const scopeUnpriced = measurementScope
    ? (measurementCosts ? measurementCosts.unpricedCount : 0)
    : projectCosts.unpricedLines;

  // 1. Datos del proyecto (data grid + KPI strip).
  const allMaterialRows = buildProjectMaterials(summaryList, unitSystem, 'USD');
  let data = null;
  if (sections.data) {
    data = buildDataBlock({
      project: source,
      projectName,
      unitSystem,
      unitSystemLabelText,
      scopeCount: scopeList.length,
      materialCount: allMaterialRows.length,
      showTotal: sections.costs === true,
      totalText: scopeTotalText,
      unpricedCount: scopeUnpriced,
    });
  }

  // 2. Mediciones y notas (blocks per measurement/note).
  const measurementsBlock = sections.measurements && scopeList.length
    ? buildMeasurementBlocks(scopeList, { sections, unitSystem, planImages })
    : null;

  // Standalone Planos section (only when Mediciones y notas is off).
  let plansBlock = null;
  if (sections.plans && !sections.measurements) {
    const plans = [];
    for (const measurement of scopeList) {
      if (!hasDrawablePlan(measurement)) continue;
      const sourceImage = planImages
        ? (typeof planImages.get === 'function' ? planImages.get(measurement.id) : planImages[measurement.id])
        : null;
      const hasImage = isObject(sourceImage) && typeof sourceImage.dataUrl === 'string' && sourceImage.dataUrl;
      plans.push({
        id: measurement.id,
        title: trimText(measurement.title, 'Medición sin título'),
        meta: `${measurement.mode === 'note' ? 'Notas y Cálculo' : 'Plano + Cálculos'} · ${hasImage ? 'Plano disponible' : 'Plano'}`,
        image: hasImage ? {
          dataUrl: sourceImage.dataUrl,
          format: typeof sourceImage.format === 'string' && sourceImage.format ? sourceImage.format : 'JPEG',
          width: Number(sourceImage.width) || 0,
          height: Number(sourceImage.height) || 0,
        } : null,
      });
    }
    if (plans.length) plansBlock = plans;
  }

  // 3. Cálculos del proyecto (all calculations, drawing + manual).
  const calculationsData = buildProjectCalculations(summaryList, unitSystem);
  const calculations = sections.calculations && calculationsData.rows.length
    ? calculationsData
    : null;

  // 4. Materiales del proyecto (consolidated, always priced).
  const materialTotal = measurementScope
    ? (measurementCosts ? measurementCosts.subtotalMateriales : 0)
    : projectCosts.subtotalMateriales;
  const materials = sections.materials && allMaterialRows.length
    ? {
      rows: allMaterialRows,
      totalLabel: measurementScope ? 'Total costo de la medición' : 'Total costo de mediciones',
      totalText: formatPdfMoney(materialTotal),
    }
    : null;

  // 5. Costos y totales (always last) with O2 conditions, O4 signatures, O9 note.
  const conditions = buildConditions({
    measurementScope,
    scopeList,
    unpricedCount: scopeUnpriced,
    totalText: scopeTotalText,
    unavailableCount: calculationsData.unavailableCount,
  });
  const costsBlock = sections.costs
    ? buildCostsBlock({
      measurementScope,
      projectCosts,
      measurementCosts,
      conditions,
    })
    : null;

  const warnings = buildFinalWarnings({
    measurementScope,
    scopeMeasurement,
    scopeList,
    summaryList,
    sections,
    projectCosts,
    measurementCosts,
  });

  // Counters for the live preview ("El PDF incluirá...").
  const scopeCalcCount = scopeList.reduce((sum, measurement) => {
    if (!isObject(measurement)) return sum;
    if (normalizedMode(measurement) === 'note') return sum + normalizeManualCalcs(measurement.manualCalcs).length;
    return sum + normalizeCalculations(measurement.calculations).length;
  }, 0);
  const scopePlanCount = scopeList.filter(hasDrawablePlan).length;
  const scopeLineCount = validMaterialLines(scopeList).length;
  const counts = {
    scopeMeasurements: scopeList.length,
    measurements: sections.measurements ? scopeList.length : 0,
    plans: sections.plans ? scopePlanCount : 0,
    calculations: (sections.measurements || sections.calculations) ? scopeCalcCount : 0,
    materialLines: (sections.measurements || sections.materials) ? scopeLineCount : 0,
    materialGroups: allMaterialRows.length,
    notes: 0,
    pricedLines: projectCosts.pricedLines,
    unpricedLines: scopeUnpriced,
  };

  // Labels for the step-3 summary: only marked sections that apply to the scope.
  const sectionLabels = SECTION_DEFS.filter((def) => {
    const av = availability[def.id];
    if (av && av.disabled) return false;
    return sections[def.id] === true;
  }).map((def) => def.label);

  // 0. Cover (always present).
  const subtitle = trimText(source.description);
  const countLabel = scopeList.length === 1 ? '1 medición y nota' : `${scopeList.length} mediciones y notas`;
  const coverSummary = sections.costs ? `${countLabel} · ${scopeTotalText}` : countLabel;
  const cover = {
    brand: 'Exactus',
    tagline: 'Mediciones y estimación en obra',
    kicker: 'Exactus / Reporte de proyecto',
    projectName,
    subtitle,
    client: trimText(source.client, '—'),
    address: trimText(source.address, '—'),
    scopeLabel,
    dateTimeLabel,
    versionLabel,
    generatedLabel,
    exportedByLabel: 'Generado con Exactus',
    cells: [
      { label: 'IDPROYECTO', value: trimText(source.idProyecto, '—') },
      { label: 'FECHA', value: source.date ? formatPdfDate(source.date) : '—' },
      { label: 'RESUMEN', value: coverSummary },
    ],
    configRows: buildConfigSummary(config, source, scopeLabel, presetId),
    description: 'Exactus es una app de mediciones y estimación en obra: dibujo 2D, cálculos geométricos, materiales, costos y reportes, 100% sin conexión.',
    slogan: 'Power by Kortez',
  };

  const model = {
    projectId: typeof source.id === 'string' ? source.id : null,
    projectName,
    unitSystem,
    unitSystemLabel: unitSystemLabelText,
    currency: 'USD',
    appVersion: APP_VERSION,
    generatedAt: generatedAt.toISOString(),
    dateTimeLabel,
    versionLabel,
    generatedLabel,
    design: config.options.design,
    paper: config.options.paper,
    planSize: config.options.planSize,
    planSizeApplies,
    presetId,
    config,
    scope: {
      type: config.scope.type,
      measurementId: config.scope.measurementId,
      measurementTitle: scopeMeasurement ? scopedMeasurementTitle : null,
      label: scopeLabel,
    },
    sections,
    sectionLabels,
    cover,
    data,
    measurements: measurementsBlock,
    plans: plansBlock,
    calculations,
    materials,
    costs: costsBlock,
    warnings,
    counts,
    localNote: LOCAL_NOTE,
    header: {
      title: projectName,
      subtitle: measurementScope ? 'Reporte de medición' : 'Reporte de proyecto',
      runningRight: measurementScope ? 'EXACTUS · REPORTE DE MEDICIÓN' : 'EXACTUS · REPORTE DE PROYECTO',
    },
  };
  model.hasContent = hasReportContent(model);
  return model;
}

// True when at least one section (other than the always-present cover) has
// content to paint. Used to validate step 2 and the download button.
export function hasReportContent(model) {
  if (!model) return false;
  return Boolean(
    model.data
    || (model.measurements && model.measurements.length)
    || (model.plans && model.plans.length)
    || model.calculations
    || model.materials
    || model.costs,
  );
}
