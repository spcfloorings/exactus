// PDF table toolkit (reference design 2026-12-25): navy header list tables
// with white uppercase text, thin #CAD1D7 row rules, optional zebra rows,
// gray total rows and navy final rows; key-value tables; project data grid
// (label cell #E8EAEC, value cell white, 2 pairs per row); KPI strip; and the
// signature block. Rows are never split across pages and the header repeats
// when a table continues on the next page. Pure painting toolkit: it only
// talks to the layout object L (layout, metrics, theme) and jsPDF.

import { PALETTE } from './pdf_theme.js';

export function createTableTools(L) {
  const { doc, theme, metrics } = L;
  const { marginX, contentWidth, contentBottom } = metrics;
  const PT = 0.352778;
  const DASH = '—';

  function resolveColor(token) {
    if (token === 'warn') return theme.warn;
    if (token === 'ok') return theme.ok;
    if (token === 'danger') return theme.danger;
    if (token === 'ink') return theme.body;
    if (token === 'muted') return theme.muted;
    if (token === 'white') return PALETTE.white;
    return theme.body;
  }

  // --- List tables ------------------------------------------------------------

  function measureRow(columns, row, {
    isHeader = false,
    fontSize = theme.tableFont,
    headerFontSize = theme.tableHeaderFont,
  } = {}) {
    const padX = 1.7;
    const padY = theme.tablePadY;
    const totalRow = Boolean(row.total || row.strong);
    const navyRow = Boolean(row.navy);
    const baseSize = isHeader ? headerFontSize : ((totalRow || navyRow) ? fontSize + 0.4 : fontSize);
    const lh = L.lineHeight(baseSize, 1.28);
    const cells = [];
    let cursor = marginX;
    for (const col of columns) {
      const raw = isHeader ? col.label : row[col.key];
      const value = raw === undefined || raw === null ? '' : String(raw);
      const text = isHeader ? value.toUpperCase() : value;
      const style = isHeader || totalRow || navyRow || col.strong ? 'bold' : 'normal';
      const lines = L.wrapText(text, col.width - padX * 2, style, baseSize);
      const align = col.align === 'right' ? 'right' : (col.align === 'center' ? 'center' : 'left');
      let color;
      if (isHeader) color = theme.tableHeaderInk;
      else if (navyRow) color = theme.tableFinalInk;
      else if (totalRow) color = theme.tableTotalInk;
      else if (col.strong) color = theme.title;
      else color = resolveColor(row.cellColors && row.cellColors[col.key]);
      cells.push({
        lines,
        align,
        style,
        size: baseSize,
        color,
        x: align === 'right' ? cursor + col.width - padX : (align === 'center' ? cursor + col.width / 2 : cursor + padX),
        width: col.width,
      });
      cursor += col.width;
    }
    const maxLines = Math.max(1, ...cells.map((cell) => cell.lines.length));
    const mainHeight = maxLines * lh;
    const detailText = !isHeader && typeof row.detail === 'string' ? row.detail.trim() : '';
    const detailSize = Math.max(6.3, fontSize - 1.5);
    const detailLines = detailText
      ? L.wrapText(detailText, contentWidth - padX * 2, 'normal', detailSize)
      : [];
    const detailLh = L.lineHeight(detailSize, 1.26);
    const detailHeight = detailLines.length ? 0.5 + detailLines.length * detailLh : 0;
    const minHeight = isHeader ? theme.tableHeaderMinHeight : theme.tableRowMinHeight;
    return {
      cells,
      height: Math.max(minHeight, mainHeight + detailHeight + padY * 2),
      lh,
      padX,
      padY,
      mainHeight,
      detailLines,
      detailSize,
      detailLh,
      isHeader,
      totalRow,
      navyRow,
    };
  }

  function drawRow(layout, row, totalWidth, { zebra = false } = {}) {
    const {
      cells, height, lh, padY, padX, mainHeight, detailLines, detailSize, detailLh,
      isHeader, totalRow, navyRow,
    } = layout;
    let fill = null;
    if (isHeader) fill = theme.tableHeaderFill;
    else if (navyRow) fill = theme.tableFinalFill;
    else if (totalRow) fill = theme.tableTotalFill;
    else if (zebra) fill = theme.tableZebra;
    if (fill) L.rect(marginX, L.y, totalWidth, height, { fill });
    for (const cell of cells) {
      L.setFont(cell.style, cell.size, cell.color);
      let textY = L.y + padY;
      for (const text of cell.lines) {
        doc.text(text, cell.x, textY, { baseline: 'top', align: cell.align });
        textY += lh;
      }
    }
    if (detailLines.length) {
      L.setFont('normal', detailSize, navyRow ? theme.tableFinalInk : theme.muted);
      let detailY = L.y + padY + mainHeight + 0.5;
      for (const text of detailLines) {
        doc.text(text, marginX + padX, detailY, { baseline: 'top' });
        detailY += detailLh;
      }
    }
    L.y += height;
    if (!isHeader) L.line(marginX, L.y, marginX + totalWidth, L.y, theme.tableRowLine, 0.15);
  }

  function table({
    columns,
    rows,
    fontSize = theme.tableFont,
    headerFontSize = theme.tableHeaderFont,
    zebra = false,
  }) {
    const list = Array.isArray(rows) ? rows : [];
    const cols = Array.isArray(columns) ? columns : [];
    if (!cols.length) return;
    const totalWidth = cols.reduce((sum, col) => sum + col.width, 0);
    const header = measureRow(cols, {}, { isHeader: true, fontSize, headerFontSize });
    const first = list.length ? measureRow(cols, list[0], { fontSize, headerFontSize }) : null;
    L.ensureSpace(header.height + (first ? first.height : 0) + 1);
    drawRow(header, {}, totalWidth);
    let dataIndex = 0;
    for (const row of list) {
      const layout = measureRow(cols, row, { fontSize, headerFontSize });
      if (L.y + layout.height > contentBottom) {
        L.newPage();
        drawRow(header, {}, totalWidth);
      }
      const isTotal = Boolean(row.total || row.strong || row.navy);
      drawRow(layout, row, totalWidth, { zebra: zebra && !isTotal && dataIndex % 2 === 1 });
      if (!isTotal) dataIndex += 1;
    }
    L.y += 2.4;
  }

  function tableLeadHeight(columns, rows, {
    fontSize = theme.tableFont,
    headerFontSize = theme.tableHeaderFont,
  } = {}) {
    const cols = Array.isArray(columns) ? columns : [];
    const header = measureRow(cols, {}, { isHeader: true, fontSize, headerFontSize });
    const first = rows && rows.length ? measureRow(cols, rows[0], { fontSize, headerFontSize }) : null;
    return header.height + (first ? first.height : 0);
  }

  // --- Key-value table (2 columns, final navy row) ---------------------------

  function keyValueTable(rows, {
    labelRatio = 0.66,
    labelSize = 8.8,
    valueSize = 9.2,
  } = {}) {
    const list = Array.isArray(rows) ? rows : [];
    if (!list.length) return;
    const labelW = contentWidth * labelRatio;
    const valueW = contentWidth - labelW;
    const padX = 3;
    const padY = 2;
    const lhL = L.lineHeight(labelSize, 1.3);
    const lhV = L.lineHeight(valueSize, 1.3);
    for (const row of list) {
      const navyRow = row.navy === true;
      const totalRow = Boolean(row.total || row.strong);
      const labelLines = L.wrapText(String(row.label === undefined ? '' : row.label), labelW - padX * 2, navyRow || totalRow ? 'bold' : 'normal', labelSize);
      const valueLines = L.wrapText(String(row.value === undefined ? '' : row.value), valueW - padX * 2, 'bold', valueSize);
      const height = Math.max(7.2, Math.max(labelLines.length * lhL, valueLines.length * lhV) + padY * 2);
      if (L.y + height > contentBottom) L.newPage();
      const fill = navyRow ? theme.tableFinalFill : (totalRow ? theme.tableTotalFill : PALETTE.bg);
      L.rect(marginX, L.y, contentWidth, height, { fill, stroke: theme.tableBorder, lineWidth: 0.2 });
      const labelStyle = navyRow || totalRow ? 'bold' : 'normal';
      const labelColor = navyRow ? theme.tableFinalInk : theme.body;
      const valueColor = navyRow ? theme.tableFinalInk : (totalRow ? theme.tableTotalInk : theme.body);
      L.setFont(labelStyle, labelSize, labelColor);
      let labelY = L.y + padY;
      for (const text of labelLines) {
        doc.text(text, marginX + padX, labelY, { baseline: 'top' });
        labelY += lhL;
      }
      L.setFont('bold', valueSize, valueColor);
      let valueY = L.y + padY;
      for (const text of valueLines) {
        doc.text(text, marginX + contentWidth - padX, valueY, { baseline: 'top', align: 'right' });
        valueY += lhV;
      }
      L.y += height;
    }
    L.y += 2.6;
  }

  // --- Project data grid (2 label/value pairs per row, full rows supported) ----

  function dataTable(rows) {
    const list = Array.isArray(rows) ? rows : [];
    if (!list.length) return;
    const halfW = contentWidth / 2;
    const pairLabelW = halfW * 0.4;
    const padX = 2.2;
    const padY = 1.9;
    const labelSize = 7.8;
    const valueSize = 8.6;
    const lhL = L.lineHeight(labelSize, 1.28);
    const lhV = L.lineHeight(valueSize, 1.28);
    const entries = [];
    let pending = null;
    function flush() {
      if (pending) {
        entries.push({ kind: 'pair', left: pending, right: null });
        pending = null;
      }
    }
    for (const row of list) {
      if (row && row.full) {
        flush();
        entries.push({ kind: 'full', row });
      } else if (!pending) {
        pending = row;
      } else {
        entries.push({ kind: 'pair', left: pending, right: row });
        pending = null;
      }
    }
    flush();
    function measureCell(text, width, style, size, lh) {
      const lines = L.wrapText(String(text === undefined || text === null ? '' : text), width - padX * 2, style, size);
      return { lines, height: lines.length * lh };
    }
    for (const entry of entries) {
      let height = 0;
      let measured;
      if (entry.kind === 'full') {
        const label = measureCell(entry.row.label, pairLabelW, 'bold', labelSize, lhL);
        const value = measureCell(entry.row.value, contentWidth - pairLabelW, 'normal', valueSize, lhV);
        measured = { label, value };
        height = Math.max(label.height, value.height) + padY * 2;
      } else {
        const leftLabel = measureCell(entry.left.label, pairLabelW, 'bold', labelSize, lhL);
        const leftValue = measureCell(entry.left.value, halfW - pairLabelW, 'normal', valueSize, lhV);
        const rightLabel = entry.right ? measureCell(entry.right.label, pairLabelW, 'bold', labelSize, lhL) : null;
        const rightValue = entry.right ? measureCell(entry.right.value, halfW - pairLabelW, 'normal', valueSize, lhV) : null;
        measured = { leftLabel, leftValue, rightLabel, rightValue };
        height = Math.max(leftLabel.height, leftValue.height, rightLabel ? rightLabel.height : 0, rightValue ? rightValue.height : 0) + padY * 2;
      }
      height = Math.max(7.6, height);
      if (L.y + height > contentBottom) L.newPage();
      function paintCell(x, width, frame, lines, style, size, lh, fill, color) {
        L.rect(x, L.y, width, height, { fill, stroke: theme.tableBorder, lineWidth: 0.2 });
        L.setFont(style, size, color);
        let ty = L.y + padY;
        for (const text of lines) {
          doc.text(text, x + padX, ty, { baseline: 'top' });
          ty += lh;
        }
      }
      if (entry.kind === 'full') {
        paintCell(marginX, pairLabelW, 'label', measured.label.lines, 'bold', labelSize, lhL, PALETTE.bgGray, theme.body);
        paintCell(marginX + pairLabelW, contentWidth - pairLabelW, 'value', measured.value.lines, 'normal', valueSize, lhV, PALETTE.white, theme.body);
      } else {
        paintCell(marginX, pairLabelW, 'label', measured.leftLabel.lines, 'bold', labelSize, lhL, PALETTE.bgGray, theme.body);
        paintCell(marginX + pairLabelW, halfW - pairLabelW, 'value', measured.leftValue.lines, 'normal', valueSize, lhV, PALETTE.white, theme.body);
        const x2 = marginX + halfW;
        if (entry.right) {
          paintCell(x2, pairLabelW, 'label', measured.rightLabel.lines, 'bold', labelSize, lhL, PALETTE.bgGray, theme.body);
          paintCell(x2 + pairLabelW, halfW - pairLabelW, 'value', measured.rightValue.lines, 'normal', valueSize, lhV, PALETTE.white, theme.body);
        } else {
          L.rect(x2, L.y, halfW, height, { fill: PALETTE.white, stroke: theme.tableBorder, lineWidth: 0.2 });
        }
      }
      L.y += height;
    }
    L.y += 3.2;
  }

  // --- KPI strip ---------------------------------------------------------------

  function kpiStrip(items) {
    const list = (Array.isArray(items) ? items : []).filter(Boolean);
    if (!list.length) return;
    const gap = 2.4;
    const count = list.length;
    const boxW = (contentWidth - gap * (count - 1)) / count;
    const boxH = 17.4;
    L.ensureSpace(boxH + 2.4);
    list.forEach((item, index) => {
      const x = marginX + index * (boxW + gap);
      const top = L.y;
      L.rect(x, top, boxW, boxH, { fill: PALETTE.bg, stroke: PALETTE.line, lineWidth: 0.2 });
      const valueSize = count > 3 ? 13.5 : 15.5;
      L.setFont('bold', valueSize, PALETTE.navy);
      const valueText = L.fitText(String(item.value === undefined ? DASH : item.value), boxW - 4, 'bold', valueSize);
      doc.text(valueText, x + 2.6, top + 3.0, { baseline: 'top' });
      L.setFont('bold', 6.4, PALETTE.text2);
      const labelText = L.fitText(String(item.label || '').toUpperCase(), boxW - 4, 'bold', 6.4);
      doc.text(labelText, x + 2.6, top + 11.6, { baseline: 'top', charSpace: 0.35 });
    });
    L.y += boxH + 3.4;
  }

  // --- Signature block ---------------------------------------------------------

  function signatureTable(columns) {
    const list = Array.isArray(columns) && columns.length
      ? columns
      : [
        { title: 'Preparado por', nameLegend: 'Nombre y firma', dateLegend: 'Fecha' },
        { title: 'Revisado / aprobado por', nameLegend: 'Nombre y firma', dateLegend: 'Fecha' },
      ];
    const count = list.length;
    const colW = contentWidth / count;
    const headerH = 7.2;
    const cellH = 21;
    L.ensureSpace(headerH + cellH + 2.4);
    const top = L.y;
    list.forEach((col, index) => {
      const x = marginX + index * colW;
      L.rect(x, top, colW, headerH, { fill: PALETTE.bgGray, stroke: PALETTE.line, lineWidth: 0.2 });
      L.setFont('bold', 7.1, PALETTE.ink);
      const title = L.fitText(String(col.title || '').toUpperCase(), colW - 5, 'bold', 7.1);
      doc.text(title, x + 2.6, top + 2.3, { baseline: 'top', charSpace: 0.4 });
      L.rect(x, top + headerH, colW, cellH, { fill: PALETTE.white, stroke: PALETTE.line, lineWidth: 0.2 });
      const lineY = top + headerH + cellH - 10.5;
      L.line(x + 5, lineY, x + colW - 5, lineY, PALETTE.ink, 0.3);
      L.setFont('normal', 6.9, PALETTE.text2);
      doc.text(String(col.nameLegend || 'Nombre y firma'), x + 5, lineY + 1.6, { baseline: 'top' });
      doc.text(String(col.dateLegend || 'Fecha'), x + 5, lineY + 5.2, { baseline: 'top' });
      L.line(x + 5, lineY + 8.4, x + colW - 5, lineY + 8.4, PALETTE.line, 0.2);
    });
    L.y += headerH + cellH + 3;
  }

  return {
    table,
    tableLeadHeight,
    keyValueTable,
    dataTable,
    kpiStrip,
    signatureTable,
  };
}
