// PDF painter for the "Mediciones y notas" blocks (section 2) and the
// standalone "Planos" section. Uses the layout toolkit + table tools
// (export/pdf_layout.js, export/pdf_tables.js) and the flat model built by
// export/pdf_sections.js.
//
// Each measurement/note starts on a new page:
//   - header: title, mode chip (Plano + Cálculos / Notas y Cálculo), status
//     chip (Con contenido / Sin contenido) and totals chip;
//   - measurements with a plan image (and the Planos section marked) show the
//     thumbnail band first (Normal ~40 %, Grande ~56 % of the remaining area);
//   - notes show their text first;
//   - then the calculations table of that measurement/note, the materials
//     table (prices only when Costos y totales is on, with the compact
//     purchase detail line) and the subtotal row when costs are on.
// Blocks without content print only the header and status (no empty tables).

const NO_PRICES_NOTE = 'sin precios (marca «Costos y totales» para ver precio y subtotal)';

// Column definitions for the detailed material tables of a block.
export function materialLineColumns(L, includeCosts) {
  if (!includeCosts) {
    return L.spread([
      { key: 'material', label: 'Material', flex: 30, align: 'left' },
      { key: 'params', label: 'Parámetros', flex: 32, align: 'left' },
      { key: 'exact', label: 'Cantidad exacta', flex: 14, align: 'right' },
      { key: 'purchase', label: 'Compra', flex: 11, align: 'right' },
      { key: 'unit', label: 'Unidad', flex: 11, align: 'center' },
    ]);
  }
  return L.spread([
    { key: 'material', label: 'Material', flex: 24, align: 'left' },
    { key: 'params', label: 'Parámetros', flex: 24, align: 'left' },
    { key: 'exact', label: 'Cantidad exacta', flex: 11, align: 'right' },
    { key: 'purchase', label: 'Compra', flex: 9, align: 'right' },
    { key: 'unit', label: 'Unidad', flex: 9, align: 'center' },
    { key: 'unitPrice', label: 'P. unitario', flex: 12, align: 'right' },
    { key: 'subtotal', label: 'Subtotal', flex: 13, align: 'right', strong: true },
  ]);
}

function paintNoteBody(L, block) {
  const { theme } = L;
  L.subHeading('Nota', { size: 9.6, gapAfter: 1.0 });
  if (block.noteText) {
    L.paragraph(block.noteText, { size: 9.3, color: theme.body, gapAfter: 2.8 });
  } else {
    L.paragraph('Sin nota.', { size: 8.6, color: theme.muted, gapAfter: 2.2 });
  }
}

function paintCalcTable(L, block) {
  const { theme } = L;
  const isNote = block.mode === 'note';
  const entries = isNote ? block.manualCalcs : block.calculations;
  if (!entries || !entries.length) {
    if (block.calcNotice) {
      L.subHeading(isNote ? 'Cálculos manuales' : 'Cálculos realizados', { size: 9.6, gapAfter: 1.0 });
      L.paragraph(block.calcNotice, { size: 8.6, color: theme.muted, gapAfter: 2.4 });
    }
    return;
  }
  const columns = L.spread([
    { key: 'label', label: 'Cálculo', flex: 42, align: 'left' },
    { key: 'result', label: 'Resultado', flex: 34, align: 'right', strong: true },
    { key: 'role', label: 'Rol', flex: 18, align: 'left' },
  ]);
  const rows = entries.map((entry) => ({
    label: entry.label,
    result: entry.resultText,
    role: entry.roleText,
    detail: entry.detail || '',
    cellColors: entry.cellColors || null,
  }));
  L.ensureSpace(L.lineHeight(9.6, 1.36) + 1.4 + L.tableLeadHeight(columns, rows) + 3);
  L.subHeading(isNote ? 'Cálculos manuales' : 'Cálculos realizados', { size: 9.6, gapAfter: 1.4 });
  L.setContinuation(() => L.sectionContinuation(`Mediciones y notas · ${block.title}`));
  L.table({ columns, rows });
}

function paintBlockMaterials(L, block) {
  const { theme } = L;
  const includeCosts = L.model.sections.costs === true;
  if (!block.materialGroups || !block.materialGroups.length) {
    if (block.materialNotice) {
      L.paragraph(block.materialNotice, { size: 8.4, color: theme.muted, gapAfter: 2.2 });
    }
    return;
  }
  const columns = materialLineColumns(L, includeCosts);
  const firstGroup = block.materialGroups[0];
  L.ensureSpace(L.lineHeight(9.6, 1.36) + 1.2 + 11 + L.tableLeadHeight(columns, firstGroup.lines) + 4);
  L.subHeading('Materiales', { size: 9.6, gapAfter: 1.2 });
  for (const group of block.materialGroups) {
    L.ensureSpace(12 + L.tableLeadHeight(columns, group.lines));
    L.subHeading(`Cálculo: ${group.label}`, { size: 8.8, gapAfter: 0.9 });
    const meta = [`${group.lineCount} ${group.lineCount === 1 ? 'línea' : 'líneas'}`];
    if (includeCosts && group.unpricedCount > 0) meta.push(`${group.unpricedCount} sin cotizar`);
    if (!includeCosts) meta.push(NO_PRICES_NOTE);
    L.paragraph(meta.join(' · '), { size: 7.7, color: theme.muted, gapAfter: 1.3 });
    L.table({ columns, rows: group.lines });
  }
}

function paintBlockSubtotal(L, block) {
  const includeCosts = L.model.sections.costs === true;
  if (!includeCosts || !block.subtotalText) return;
  const isNote = block.mode === 'note';
  L.keyValueTable([
    {
      label: isNote ? 'Subtotal de la nota' : 'Subtotal de la medición',
      value: block.subtotalText,
      total: true,
    },
  ], { labelRatio: 0.7, labelSize: 8.6, valueSize: 9.2 });
  if (block.unpricedCount > 0) {
    L.paragraph(
      `Sin cotizar (${block.unpricedCount} ${block.unpricedCount === 1 ? 'línea' : 'líneas'}) · subtotal parcial: solo suma líneas con precio.`,
      { size: 7.8, color: L.theme.muted, gapAfter: 2 },
    );
  }
}

function paintMeasurementBlock(L, block, index, total, first) {
  const { theme, metrics: M } = L;
  L.setContinuation(null);
  L.newPage();
  const page = L.doc.getCurrentPageInfo().pageNumber;
  if (first) {
    L.sectionHeading('Mediciones y notas', { number: '02', icon: 'list', keepWith: 30 });
  }
  L.setContinuation(() => L.sectionContinuation(`Mediciones y notas · ${block.title}`));

  L.smallLabel(`${block.mode === 'note' ? 'Nota' : 'Medición'} ${index + 1} de ${total}`);
  const titleSize = L.elegant ? 14 : 12.2;
  const titleLines = L.wrapText(block.title, M.contentWidth, 'bold', titleSize);
  L.drawLines(titleLines, {
    size: titleSize,
    style: 'bold',
    color: theme.title,
    gapAfter: 1.6,
  });

  const chips = [
    { label: block.modeLabel, tone: 'accent' },
    { label: block.statusLabel, tone: block.hasContent ? 'ok' : 'warn' },
    {
      label: block.countsInTotals ? 'En totales' : 'Fuera de totales',
      tone: block.countsInTotals ? 'neutral' : 'warn',
    },
  ];
  L.chips(chips, { x: M.marginX, maxWidth: M.contentWidth });
  L.y += 1.0;
  L.line(M.marginX, L.y, M.marginX + M.contentWidth, L.y, theme.divider, 0.22);
  L.y += 3.0;

  if (!block.hasContent) {
    L.paragraph('Sin contenido: esta medición o nota no tiene cálculos ni materiales que mostrar.', {
      size: 8.8,
      color: theme.muted,
      gapAfter: 2,
    });
    L.setContinuation(null);
    return page;
  }

  const hasBand = Boolean(block.image) && L.model.sections.plans === true;
  if (hasBand) {
    const bandTop = L.y;
    const usable = M.contentBottom - bandTop;
    const ratio = L.model.planSize === 'large' ? 0.56 : 0.40;
    const bandHeight = Math.max(44, Math.min(usable - 48, Math.round(usable * ratio * 10) / 10));
    L.drawPlanBox(block.image, {
      x: M.marginX,
      yy: bandTop,
      width: M.contentWidth,
      height: bandHeight,
    });
    L.drawIcon('room', M.marginX, bandTop + bandHeight + 1.4, 2.8, theme.muted);
    L.setFont('normal', 6.6, theme.muted);
    const caption = `Plano · ${block.title}${L.model.planSize === 'large' ? ' · Tamaño Grande' : ''}`;
    L.doc.text(
      L.fitText(caption, M.contentWidth - 5, 'normal', 6.6),
      M.marginX + 3.9,
      bandTop + bandHeight + 1.25,
      { baseline: 'top' },
    );
    L.y = bandTop + bandHeight + 5.6;
  }

  if (block.mode === 'note') paintNoteBody(L, block);
  paintCalcTable(L, block);
  paintBlockMaterials(L, block);
  paintBlockSubtotal(L, block);
  if (block.mode !== 'note' && block.noteText) paintNoteBody(L, block);
  L.setContinuation(null);
  return page;
}

// Paints one block per measurement/note (each starts on a new page).
// Returns the page number where the section starts (for the TOC).
export function paintMeasurements(L) {
  const blocks = Array.isArray(L.model.measurements) ? L.model.measurements : [];
  if (!blocks.length) {
    L.setContinuation(null);
    L.newPage();
    const page = L.doc.getCurrentPageInfo().pageNumber;
    L.sectionHeading('Mediciones y notas', { number: '02', icon: 'list' });
    L.paragraph('El proyecto no tiene mediciones.', { size: 9.2, color: L.theme.muted });
    return page;
  }
  let startPage = null;
  blocks.forEach((block, index) => {
    const page = paintMeasurementBlock(L, block, index, blocks.length, index === 0);
    if (startPage === null) startPage = page;
  });
  L.setContinuation(null);
  return startPage;
}

// Standalone "Planos" section (Planos on and "Mediciones y notas" off): each
// drawing on its own page, centered and large, without the block header.
// Returns the page number where the section starts (for the TOC).
export function paintStandalonePlans(L) {
  const { theme, metrics: M } = L;
  const plans = Array.isArray(L.model.plans) ? L.model.plans : [];
  L.setContinuation(null);
  if (!plans.length) {
    L.newPage();
    const page = L.doc.getCurrentPageInfo().pageNumber;
    L.sectionHeading('Planos', { number: '02', icon: 'room' });
    L.paragraph('Sin planos con dibujo.', { size: 9.2, color: theme.muted });
    return page;
  }
  const fixedLarge = L.model.presetId === 'plans' || L.model.planSize === 'large';
  let startPage = null;
  plans.forEach((plan, index) => {
    L.setContinuation(null);
    L.newPage();
    if (startPage === null) startPage = L.doc.getCurrentPageInfo().pageNumber;
    if (index === 0) {
      L.sectionHeading('Planos', { number: '02', icon: 'room', keepWith: 18 });
    } else {
      L.sectionContinuation('Planos');
    }
    L.smallLabel(`Plano ${index + 1} de ${plans.length}`);
    const titleSize = L.elegant ? 12.5 : 11;
    L.drawLines(L.wrapText(plan.title, M.contentWidth, 'bold', titleSize), {
      size: titleSize,
      style: 'bold',
      color: theme.title,
      gapAfter: 1.4,
    });
    if (plan.meta) {
      L.paragraph(plan.meta, { size: 8.2, color: theme.muted, gapAfter: 2.4 });
    }
    const image = plan.image || {};
    const ratio = image.width > 0 && image.height > 0 ? image.height / image.width : 0.68;
    const top = L.y;
    const available = M.contentBottom - top - 2;
    let boxHeight;
    if (fixedLarge) {
      boxHeight = Math.max(80, available);
    } else {
      boxHeight = Math.min(available, Math.max(64, Math.min(132, M.contentWidth * ratio + 12)));
    }
    L.drawPlanBox(image, {
      x: M.marginX,
      yy: top,
      width: M.contentWidth,
      height: boxHeight,
    });
    L.y = top + boxHeight + 2;
  });
  L.setContinuation(null);
  return startPage;
}
