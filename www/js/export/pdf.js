// PDF report generator (Phases 1-2 of the PDF plan): public API. Validates
// the local jsPDF bundle (window.jspdf.jsPDF from libs/jspdf.umd.min.js,
// loaded by index.html), renders plan thumbnails offscreen when the Plans
// section is active for the chosen scope, builds the report model
// (export/pdf_sections.js from the export config in export/pdf_config.js)
// and paints it (export/pdf_paint.js). 100% local: no external resources, no
// network; the file is returned as a Blob and the screen layer triggers the
// browser download (rule 15).
//
// Version and timestamp: APP_VERSION lives only in export/pdf_config.js and
// the generation date/time is captured ONCE here (`now`) so the cover and
// every footer in the document show the same value. Filename:
// exactus-<proyecto>-<fecha>.pdf or exactus-<proyecto>-<medicion>-<fecha>.pdf.

import {
  buildPdfReportModel,
} from './pdf_sections.js';
import {
  hasDrawablePlan,
  normalizeExportConfig,
  pdfExportFileName,
  scopeMeasurements,
} from './pdf_config.js';
import { renderPlanThumbnail } from './pdf_thumbnail.js';
import {
  BRAND_NAME,
  FOOTER_SLOGAN,
  paintReport,
  pdfSafeText,
} from './pdf_paint.js';

export { BRAND_NAME, FOOTER_SLOGAN, pdfSafeText };

export function isPdfLibraryAvailable() {
  const ns = globalThis.jspdf;
  return Boolean(ns && typeof ns.jsPDF === 'function');
}

function requireJsPdfConstructor() {
  if (!isPdfLibraryAvailable()) {
    throw new Error('La librería de PDF no está disponible. Recarga la pantalla e inténtalo de nuevo.');
  }
  return globalThis.jspdf.jsPDF;
}

// Renders the thumbnails of the drawable plans inside the chosen scope.
function buildPlanImages(project, scopeList) {
  const images = new Map();
  for (const measurement of scopeList) {
    if (!hasDrawablePlan(measurement)) continue;
    try {
      const image = renderPlanThumbnail(measurement, { project });
      if (image) images.set(measurement.id, image);
    } catch (err) {
      // A drawing that cannot be painted never blocks the report.
    }
  }
  return images;
}

// Generates the PDF report for the project with the given export config
// (see export/pdf_config.js for the shape; normalized internally).
// Returns { doc, blob, filename, pageCount, model, config }.
export function generateProjectPdf(project, rawConfig = null, { now = new Date() } = {}) {
  if (!project || typeof project !== 'object') {
    throw new Error('No hay ningún proyecto para exportar.');
  }
  const JsPdf = requireJsPdfConstructor();
  const config = normalizeExportConfig(rawConfig, project);
  const generatedAt = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const scopeList = scopeMeasurements(project, config);
  const planImages = config.sections.plans ? buildPlanImages(project, scopeList) : null;
  const model = buildPdfReportModel({
    project,
    config,
    planImages,
    now: generatedAt,
  });
  const doc = new JsPdf({
    unit: 'mm',
    format: model.paper === 'a4' ? 'a4' : 'letter',
    orientation: 'portrait',
    compress: false,
  });
  try {
    doc.setProperties({
      title: pdfSafeText(model.header.title),
      subject: pdfSafeText(model.header.subtitle),
      author: BRAND_NAME,
      creator: BRAND_NAME,
    });
  } catch (err) {
    // Metadata is optional; never block the report because of it.
  }
  paintReport(doc, model);
  const blob = doc.output('blob');
  if (!(blob instanceof Blob)) {
    throw new Error('No se pudo preparar el archivo PDF.');
  }
  return {
    doc,
    blob,
    filename: pdfExportFileName(project, config, generatedAt),
    pageCount: doc.getNumberOfPages(),
    model,
    config,
  };
}
