// PDF page painter: draws the flat report model built by
// export/pdf_sections.js with the local jsPDF instance (window.jspdf.jsPDF)
// through the layout toolkit (export/pdf_layout.js + pdf_tables.js).
// Standard fonts only (helvetica, WinAnsi/Latin-1 text).
//
// Fixed document order (2026-12-25 plan):
//   Cover (navy; page 1) -> 01 Datos del proyecto (+ KPI strip) ->
//   02 Mediciones y notas (or standalone Planos) -> 03 Cálculos del proyecto
//   -> 04 Materiales del proyecto -> 05 Costos y totales (total navy row,
//   partial notice, Avisos y condiciones, signatures, local note).
// When the body has more than 3 pages, an "Índice" page with page numbers is
// inserted after the cover (O6). Every page gets the footer; interior pages
// get the running header.

import { createLayout, pdfSafeText } from './pdf_layout.js';
import { PALETTE } from './pdf_theme.js';
import {
  paintMeasurements,
  paintStandalonePlans,
} from './pdf_paint_measurements.js';

export {
  BRAND_NAME,
  FOOTER_SLOGAN,
  pdfSafeText,
} from './pdf_layout.js';

// --- Cover helpers -----------------------------------------------------------------

function paintCellStrip(L, cells, x, yy, width, { onNavy = false, height = 14 } = {}) {
  const { doc, theme } = L;
  const list = Array.isArray(cells) ? cells : [];
  if (!list.length) return;
  const flex = list.length === 3 ? [0.26, 0.22, 0.52] : list.map(() => 1);
  const total = flex.reduce((sum, value) => sum + value, 0) || 1;
  if (!onNavy) {
    L.rect(x, yy, width, height, { fill: PALETTE.bg, stroke: PALETTE.line, lineWidth: 0.2 });
  }
  let cursor = x;
  list.forEach((cell, index) => {
    const cellW = (flex[index] / total) * width;
    if (index > 0) {
      L.line(cursor, yy + 2, cursor, yy + height - 2, onNavy ? PALETTE.navySoft : PALETTE.line, 0.25);
    }
    const labelColor = onNavy ? PALETTE.bgBlue : PALETTE.text2;
    const valueColor = onNavy ? PALETTE.white : PALETTE.navy;
    L.setFont('bold', 6.3, labelColor);
    doc.text(L.fitText(String(cell.label || '').toUpperCase(), cellW - 5, 'bold', 6.3), cursor + 2.4, yy + 2.6, {
      baseline: 'top',
      charSpace: 0.4,
    });
    L.setFont('bold', 9.0, valueColor);
    doc.text(L.fitText(String(cell.value === undefined ? '—' : cell.value), cellW - 5, 'bold', 9.0), cursor + 2.4, yy + 6.9, {
      baseline: 'top',
    });
    cursor += cellW;
  });
}

function layoutCoverConfig(L, rows, width) {
  const labelW = 33;
  const valueW = width - labelW - 2;
  let cursor = 0;
  const entries = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const labelLines = L.wrapText(String(row.label || '').toUpperCase(), labelW, 'bold', 6.3);
    const valueLines = L.wrapText(String(row.value === undefined ? '' : row.value), valueW, 'normal', 7.9);
    const height = Math.max(labelLines.length * L.lineHeight(6.3, 1.3), valueLines.length * L.lineHeight(7.9, 1.3)) + 1.1;
    entries.push({ labelLines, valueLines, y: cursor });
    cursor += height;
  }
  return { entries, height: cursor, labelW };
}

function paintCoverConfig(L, rows, { x, yStart, width }) {
  const layout = layoutCoverConfig(L, rows, width);
  for (const entry of layout.entries) {
    const yy = yStart + entry.y;
    L.setFont('bold', 6.3, L.theme.muted);
    let labelY = yy;
    for (const text of entry.labelLines) {
      L.doc.text(text, x, labelY, { baseline: 'top', charSpace: 0.35 });
      labelY += L.lineHeight(6.3, 1.3);
    }
    L.setFont('normal', 7.9, L.theme.body);
    let valueY = yy;
    for (const text of entry.valueLines) {
      L.doc.text(text, x + layout.labelW, valueY, { baseline: 'top' });
      valueY += L.lineHeight(7.9, 1.3);
    }
  }
  return layout.height;
}

function paintCoverOrigin(L, cover, yBottom, minY) {
  const { doc, theme, metrics: M } = L;
  const left = M.marginX;
  const descLines = L.wrapText(cover.description || '', M.contentWidth, 'normal', 7.2);
  const descLh = L.lineHeight(7.2, 1.34);
  const descH = descLines.length * descLh;
  const originH = 14;
  let oy = Math.max(minY, yBottom - originH - descH - 4);
  if (yBottom - oy < originH) oy = yBottom - originH;
  const descY = oy - descH - 3;
  if (descY > minY - 2) {
    L.setFont('normal', 7.2, PALETTE.text2);
    let dy = descY;
    for (const text of descLines) {
      doc.text(text, left, dy, { baseline: 'top' });
      dy += descLh;
    }
  }
  L.setFont('bold', 9, PALETTE.navy);
  doc.text(String(cover.slogan || 'Power by Kortez'), left, oy, { baseline: 'top', charSpace: 0.8 });
  L.setFont('normal', 7.2, PALETTE.text2);
  doc.text(String(cover.exportedByLabel || 'Generado con Exactus') + ' · ' + String(cover.versionLabel || L.model.versionLabel), left, oy + 5.2, { baseline: 'top' });
  doc.text(String(cover.generatedLabel || L.model.generatedLabel), left, oy + 9.6, { baseline: 'top' });
  L.y = M.contentBottom;
}

function paintCoverFull(L) {
  const { doc, metrics: M, model } = L;
  const cover = model.cover || {};
  const { width, height, marginX, contentWidth } = M;
  const left = marginX;
  const blockH = Math.round(height * 0.56);
  L.rect(0, 0, width, blockH, { fill: PALETTE.navy });
  L.rect(0, 0, 5, blockH, { fill: PALETTE.navyMid });

  L.setFont('bold', 11, PALETTE.white);
  doc.text('EXACTUS', left, 18, { baseline: 'top', charSpace: 1.6 });
  L.setFont('normal', 7.6, PALETTE.bgBlue);
  doc.text(pdfSafeText(cover.tagline || ''), left, 25.4, { baseline: 'top' });
  L.line(left, 33.4, left + contentWidth, 33.4, PALETTE.navySoft, 0.3);

  L.setFont('bold', 7.6, PALETTE.bgBlue);
  doc.text(pdfSafeText(String(cover.kicker || 'Exactus / Reporte de proyecto').toUpperCase()), left, 41, {
    baseline: 'top',
    charSpace: 0.9,
  });

  let titleSize = 25;
  let titleLines = L.wrapText(cover.projectName || model.projectName, contentWidth, 'bold', titleSize);
  if (titleLines.length > 3) {
    titleSize = 20;
    titleLines = L.wrapText(cover.projectName || model.projectName, contentWidth, 'bold', titleSize);
  }
  const titleLh = L.lineHeight(titleSize, 1.14);
  let y = 49;
  L.setFont('bold', titleSize, PALETTE.white);
  for (const text of titleLines.slice(0, 4)) {
    doc.text(text, left, y, { baseline: 'top' });
    y += titleLh;
  }
  y += 3;

  const maxSubBottom = blockH - 42;
  if (cover.subtitle) {
    const subLines = L.wrapText(cover.subtitle, contentWidth * 0.86, 'normal', 9.4);
    const lh = L.lineHeight(9.4, 1.36);
    L.setFont('normal', 9.4, PALETTE.bgBlue);
    for (const text of subLines) {
      if (y + lh > maxSubBottom) break;
      doc.text(text, left, y, { baseline: 'top' });
      y += lh;
    }
  } else {
    const fallback = `Cliente: ${cover.client || '—'} · Dirección: ${cover.address || '—'}`;
    L.setFont('normal', 8.8, PALETTE.bgBlue);
    doc.text(L.fitText(fallback, contentWidth, 'normal', 8.8), left, y, { baseline: 'top' });
  }

  const stripH = 15;
  const stripY = blockH - stripH - 8;
  L.line(left, stripY - 2.4, left + contentWidth, stripY - 2.4, PALETTE.navySoft, 0.3);
  paintCellStrip(L, cover.cells, left, stripY, contentWidth, { onNavy: true, height: stripH });

  let wy = blockH + 10;
  L.setFont('bold', 6.8, PALETTE.text2);
  doc.text('CONFIGURACIÓN DE EXPORTACIÓN', left, wy, { baseline: 'top', charSpace: 0.6 });
  wy += 5;
  const cfgH = paintCoverConfig(L, cover.configRows, { x: left, yStart: wy, width: contentWidth });
  paintCoverOrigin(L, cover, M.contentBottom, wy + cfgH + 6);
}

function paintCoverBand(L) {
  const { doc, metrics: M, model } = L;
  const cover = model.cover || {};
  const { width, marginX, contentWidth } = M;
  const left = marginX;
  let titleSize = 19;
  let titleLines = L.wrapText(cover.projectName || model.projectName, contentWidth, 'bold', titleSize);
  if (titleLines.length > 2) {
    titleSize = 16.5;
    titleLines = L.wrapText(cover.projectName || model.projectName, contentWidth, 'bold', titleSize);
  }
  const titleLh = L.lineHeight(titleSize, 1.16);
  const subLines = cover.subtitle ? L.wrapText(cover.subtitle, contentWidth * 0.9, 'normal', 8.4) : [];
  const subLh = L.lineHeight(8.4, 1.36);
  const bandH = Math.max(
    66,
    40 + titleLines.length * titleLh + (subLines.length ? Math.min(subLines.length, 2) * subLh + 2 : 0) + 6,
  );
  L.rect(0, 0, width, bandH, { fill: PALETTE.navy });
  L.rect(0, 0, 5, bandH, { fill: PALETTE.navyMid });
  let y = 14;
  L.setFont('bold', 10.5, PALETTE.white);
  doc.text('EXACTUS', left, y, { baseline: 'top', charSpace: 1.4 });
  y += 6.4;
  L.setFont('normal', 7.2, PALETTE.bgBlue);
  doc.text(pdfSafeText(cover.tagline || ''), left, y, { baseline: 'top' });
  y += 7.5;
  L.setFont('bold', 7.0, PALETTE.bgBlue);
  doc.text(pdfSafeText(String(cover.kicker || 'Exactus / Reporte de proyecto').toUpperCase()), left, y, {
    baseline: 'top',
    charSpace: 0.8,
  });
  y += 6;
  L.setFont('bold', titleSize, PALETTE.white);
  for (const text of titleLines.slice(0, 3)) {
    doc.text(text, left, y, { baseline: 'top' });
    y += titleLh;
  }
  y += 1.8;
  if (subLines.length) {
    L.setFont('normal', 8.4, PALETTE.bgBlue);
    for (const text of subLines.slice(0, 2)) {
      doc.text(text, left, y, { baseline: 'top' });
      y += subLh;
    }
  }

  let wy = bandH + 7;
  paintCellStrip(L, cover.cells, left, wy, contentWidth, { onNavy: false, height: 14 });
  wy += 14 + 9;
  L.setFont('bold', 6.6, PALETTE.text2);
  doc.text('CONFIGURACIÓN DE EXPORTACIÓN', left, wy, { baseline: 'top', charSpace: 0.55 });
  wy += 4.8;
  const cfgH = paintCoverConfig(L, cover.configRows, { x: left, yStart: wy, width: contentWidth });
  paintCoverOrigin(L, cover, M.contentBottom, wy + cfgH + 5);
}

function paintCover(L) {
  if (L.theme.coverStyle === 'full') paintCoverFull(L);
  else paintCoverBand(L);
}

// --- 01 Datos del proyecto ----------------------------------------------------------

function paintData(L) {
  const block = L.model.data;
  L.sectionHeading('Datos del proyecto', { number: '01', icon: 'folder', keepWith: 30 });
  L.dataTable(block.rows);
  if (Array.isArray(block.kpis) && block.kpis.length) {
    L.ensureSpace(4.3 + 17.4 + 3.4);
    L.smallLabel('Resumen del proyecto');
    L.kpiStrip(block.kpis);
  }
}

// --- 03 Cálculos del proyecto -------------------------------------------------------

function paintCalculationsProject(L) {
  const { theme } = L;
  const block = L.model.calculations;
  L.sectionHeading('Cálculos del proyecto', { number: '03', icon: 'calculator', keepWith: 26 });
  L.paragraph('Todos los cálculos de mediciones y notas del proyecto (dibujo y manuales), con su resultado y su rol.', {
    size: 8.3,
    color: theme.muted,
    gapAfter: 2.6,
  });
  const columns = L.spread([
    { key: 'origin', label: 'Medición / nota', flex: 25, align: 'left' },
    { key: 'calculation', label: 'Cálculo', flex: 29, align: 'left' },
    { key: 'result', label: 'Resultado', flex: 21, align: 'right', strong: true },
    { key: 'role', label: 'Rol', flex: 13, align: 'left' },
    { key: 'statusText', label: 'Estado', flex: 12, align: 'center' },
  ]);
  L.setContinuation(() => L.sectionContinuation('Cálculos del proyecto'));
  L.table({ columns, rows: block.rows });
  L.setContinuation(null);
  if (block.unavailableCount > 0) {
    const label = block.unavailableCount === 1
      ? '1 cálculo no disponible por falta de datos en el dibujo se muestra como «No disponible».'
      : `${block.unavailableCount} cálculos no disponibles por falta de datos en el dibujo se muestran como «No disponible».`;
    L.paragraph(label, { size: 8.1, color: theme.muted, gapAfter: 2 });
  }
  const totals = Array.isArray(block.totalsByMagnitude) ? block.totalsByMagnitude : [];
  if (totals.length) {
    const totalsColumns = L.spread([
      { key: 'label', label: 'Magnitud', flex: 40, align: 'left' },
      { key: 'totalText', label: 'Total', flex: 34, align: 'right', strong: true },
      { key: 'countText', label: 'Cálculos', flex: 18, align: 'center' },
    ]);
    const totalsRows = totals.map((item) => ({
      label: item.label,
      totalText: item.totalText,
      countText: String(item.count),
    }));
    L.ensureSpace(L.lineHeight(10, 1.36) + 1.2 + L.lineHeight(8, 1.4) + 1.6 + L.tableLeadHeight(totalsColumns, totalsRows) + 3);
    L.subHeading('Totales por magnitud', { size: 10, gapAfter: 1.2 });
    L.paragraph('Solo se suman los cálculos con total válido de la misma magnitud.', {
      size: 8,
      color: theme.muted,
      gapAfter: 1.6,
    });
    L.table({ columns: totalsColumns, rows: totalsRows });
  }
}

// --- 04 Materiales del proyecto -----------------------------------------------------

function paintMaterialsProject(L) {
  const { theme } = L;
  const block = L.model.materials;
  L.sectionHeading('Materiales del proyecto', { number: '04', icon: 'costs', keepWith: 26 });
  L.paragraph('Consolidado de todos los materiales de mediciones y notas incluidas en totales. Este consolidado siempre muestra precios; debajo de cada fila va el detalle de compra.', {
    size: 8.3,
    color: theme.muted,
    gapAfter: 2.6,
  });
  const columns = L.spread([
    { key: 'material', label: 'Material', flex: 25, align: 'left' },
    { key: 'exact', label: 'Cantidad exacta', flex: 11, align: 'right' },
    { key: 'purchase', label: 'Compra redondeada', flex: 11, align: 'right' },
    { key: 'unit', label: 'Unidad', flex: 8, align: 'center' },
    { key: 'unitPrice', label: 'Precio unitario', flex: 11, align: 'right' },
    { key: 'amount', label: 'Importe', flex: 12, align: 'right', strong: true },
    { key: 'statusText', label: 'Estado', flex: 10, align: 'center' },
  ]);
  const rows = block.rows.map((row) => ({ ...row }));
  rows.push({
    material: String(block.totalLabel || 'Total').toUpperCase(),
    exact: '',
    purchase: '',
    unit: '',
    unitPrice: '',
    amount: block.totalText,
    statusText: '',
    total: true,
  });
  L.setContinuation(() => L.sectionContinuation('Materiales del proyecto'));
  L.table({ columns, rows, zebra: true });
  L.setContinuation(null);
}

// --- 05 Costos y totales (final) ----------------------------------------------------

function paintCosts(L) {
  const { theme, metrics: M } = L;
  const block = L.model.costs;
  L.sectionHeading('Costos y totales', { number: '05', icon: 'costs', keepWith: 34 });
  L.setContinuation(() => L.sectionContinuation('Costos y totales'));
  const rows = Array.isArray(block.rows) ? block.rows : [];
  L.keyValueTable(rows, { labelRatio: 0.68, labelSize: 8.8, valueSize: 9.2 });
  if (block.partialNotice) {
    L.notice({ title: block.partialNotice.title, text: block.partialNotice.text, tone: 'warn' });
  }
  const conditions = Array.isArray(block.conditions) ? block.conditions : [];
  if (conditions.length) {
    L.ensureSpace(L.lineHeight(10.2, 1.36) + 1.6 + 8 + 2);
    L.subHeading('Avisos y condiciones', { size: 10.2, gapAfter: 1.6 });
    for (const condition of conditions) {
      L.paragraph(`· ${condition.text || ''}`, {
        size: 8.5,
        color: condition.tone === 'warn' ? theme.body : theme.muted,
        gapAfter: 1.4,
        x: M.marginX + 2,
        width: M.contentWidth - 2,
      });
    }
    L.y += 1.6;
  }
  L.ensureSpace(L.lineHeight(10.2, 1.36) + 1.6 + 7.2 + 21 + 3 + 2);
  L.subHeading('Firmas', { size: 10.2, gapAfter: 1.6 });
  L.signatureTable(block.signatures);
  if (block.note) {
    L.ensureSpace(10);
    L.paragraph(block.note, { size: 7.9, color: theme.muted, gapAfter: 2 });
  }
  L.setContinuation(null);
}

// --- Índice (O6, inserted after the cover when body > 3 pages) --------------------

function paintTocPage(L, entries, totalPages) {
  const { doc, theme, metrics: M } = L;
  L.setContinuation(null);
  doc.setPage(2);
  L.y = M.contentTop;
  L.drawRunningHeader();
  L.sectionHeading('Índice', { kicker: 'CONTENIDO', keepWith: 20 });
  L.paragraph(`El documento tiene ${totalPages} páginas. Secciones incluidas en este reporte:`, {
    size: 8.6,
    color: theme.muted,
    gapAfter: 4,
  });
  for (const entry of entries) {
    if (L.y + 12 > M.contentBottom) break;
    const top = L.y;
    L.setFont('bold', 8.2, theme.accent);
    doc.text(pdfSafeText(String(entry.number || '')), M.marginX, top + 1.2, { baseline: 'top', charSpace: 0.4 });
    L.setFont('bold', 10, theme.title);
    doc.text(L.fitText(entry.title, M.contentWidth - 32, 'bold', 10), M.marginX + 12, top, { baseline: 'top' });
    L.setFont('bold', 10, theme.accent);
    doc.text(String(entry.page), M.marginX + M.contentWidth, top, { baseline: 'top', align: 'right' });
    L.y = top + 6;
    L.line(M.marginX, L.y, M.marginX + M.contentWidth, L.y, theme.tableRowLine, 0.15);
    L.y += 4.2;
  }
  L.y = M.contentBottom;
}

// --- Whole document ---------------------------------------------------------------

export function paintReport(doc, model) {
  const L = createLayout(doc, model);
  const entries = [];
  const currentPage = () => doc.getCurrentPageInfo().pageNumber;

  paintCover(L);

  if (model.data) {
    L.newPage();
    entries.push({ key: 'data', number: '01', title: 'Datos del proyecto', page: currentPage() });
    paintData(L);
  }
  if (model.measurements) {
    const page = paintMeasurements(L);
    entries.push({ key: 'measurements', number: '02', title: 'Mediciones y notas', page });
  } else if (model.plans && model.plans.length) {
    const page = paintStandalonePlans(L);
    entries.push({ key: 'plans', number: '02', title: 'Planos', page });
  }
  if (model.calculations) {
    L.newPage();
    entries.push({ key: 'calculations', number: '03', title: 'Cálculos del proyecto', page: currentPage() });
    paintCalculationsProject(L);
  }
  if (model.materials) {
    L.newPage();
    entries.push({ key: 'materials', number: '04', title: 'Materiales del proyecto', page: currentPage() });
    paintMaterialsProject(L);
  }
  if (model.costs) {
    L.newPage();
    entries.push({ key: 'costs', number: '05', title: 'Costos y totales', page: currentPage() });
    paintCosts(L);
  }

  const bodyPages = doc.getNumberOfPages();
  if (bodyPages > 3 && entries.length) {
    doc.insertPage(2);
    for (const entry of entries) {
      if (entry.page >= 2) entry.page += 1;
    }
    paintTocPage(L, entries, bodyPages + 1);
  }

  L.drawFooters();
  return L;
}
