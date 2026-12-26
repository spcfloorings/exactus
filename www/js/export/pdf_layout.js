// PDF layout toolkit: page metrics for Letter/A4, theme access (theme lives in
// export/pdf_theme.js), Latin-1 text helpers, section headings with kicker
// ("03 / CÁLCULOS DEL PROYECTO"), interior running header (navy bold left,
// secondary uppercase right, thin rule), notices, plan frames and the
// reference footer (slogan + version; last page adds generation date/time and
// "Generado con Exactus"; right-aligned navy "Página X de Y"). Table tools live
// in export/pdf_tables.js and are attached to the layout object L.
// No DOM access; pages are painted with the local jsPDF vector/text API only.

import { drawPdfIcon } from './pdf_icons.js';
import { PALETTE, getTheme } from './pdf_theme.js';
import { createTableTools } from './pdf_tables.js';

export const BRAND_NAME = 'Exactus';
export const FOOTER_SLOGAN = 'Power by Kortez';

const PT_TO_MM = 0.352778;

// Only characters with a direct Latin-1 code point are written as-is; common
// typographic symbols are replaced by ASCII/Latin-1 equivalents and emoji or
// unknown glyphs are dropped.
const TEXT_REPLACEMENTS = Object.freeze({
  '\u2014': '-',
  '\u2013': '-',
  '\u2012': '-',
  '\u2010': '-',
  '\u2011': '-',
  '\u2212': '-',
  '\u2018': "'",
  '\u2019': "'",
  '\u201a': ',',
  '\u201c': '"',
  '\u201d': '"',
  '\u201e': '"',
  '\u2026': '...',
  '\u2022': '\u00b7',
  '\u2192': '->',
  '\u2190': '<-',
  '\u2194': '<->',
  '\u2265': '>=',
  '\u2264': '<=',
  '\u2260': '!=',
  '\u2248': '~',
  '\u00f7': '/',
  '\u20ac': '$',
  '\u2122': '(TM)',
  '\u2713': 'OK',
  '\u2714': 'OK',
  '\u2717': 'x',
  '\u2718': 'x',
  '\u00a0': ' ',
  '\u200b': '',
  '\u200c': '',
  '\u200d': '',
  '\ufeff': '',
});

export function pdfSafeText(value) {
  const source = String(value === null || value === undefined ? '' : value);
  let out = '';
  for (const char of source) {
    const code = char.codePointAt(0);
    if (char === '\n') {
      out += '\n';
    } else if (char === '\t') {
      out += ' ';
    } else if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
      out += char;
    } else if (Object.prototype.hasOwnProperty.call(TEXT_REPLACEMENTS, char)) {
      out += TEXT_REPLACEMENTS[char];
    } else if (code < 0x2100) {
      out += '?';
    }
  }
  return out;
}

export function pageMetrics(paper) {
  const letter = paper !== 'a4';
  const width = letter ? 215.9 : 210;
  const height = letter ? 279.4 : 297;
  const marginX = 16;
  return {
    paper: letter ? 'letter' : 'a4',
    width,
    height,
    marginX,
    contentWidth: width - marginX * 2,
    top: 18,
    contentTop: 18,
    contentBottom: height - 21,
    footerLineY: height - 14,
    footerTextY: height - 8.2,
  };
}

export { getTheme };

export function createLayout(doc, model) {
  const metrics = pageMetrics(model.paper);
  const theme = getTheme(model.design);
  const { marginX, contentWidth, contentBottom, contentTop, width, height } = metrics;
  let y = contentTop;
  let continuationHook = null;

  function setFont(style = 'normal', size = 9, color = theme.body) {
    doc.setFont('helvetica', style === 'bold' ? 'bold' : 'normal');
    doc.setFontSize(size);
    if (color) doc.setTextColor(color[0], color[1], color[2]);
  }

  function lineHeight(size, factor = 1.34) {
    return size * PT_TO_MM * factor;
  }

  function wrapText(value, widthMm, style = 'normal', size = 9) {
    doc.setFont('helvetica', style === 'bold' ? 'bold' : 'normal');
    doc.setFontSize(size);
    const safeWidth = Math.max(4, widthMm);
    const out = [];
    const paragraphs = pdfSafeText(value).split(/\r\n|\r|\n/);
    for (const paragraph of paragraphs) {
      if (!paragraph) {
        out.push('');
        continue;
      }
      const pieces = doc.splitTextToSize(paragraph, safeWidth);
      for (const piece of pieces) {
        if (doc.getTextWidth(piece) <= safeWidth + 0.2) {
          out.push(piece);
          continue;
        }
        let current = '';
        for (const char of piece) {
          if (current && doc.getTextWidth(current + char) > safeWidth) {
            out.push(current);
            current = char;
          } else {
            current += char;
          }
        }
        if (current) out.push(current);
      }
    }
    return out.length ? out : [''];
  }

  function fitText(value, maxWidthMm, style = 'normal', size = 8) {
    doc.setFont('helvetica', style === 'bold' ? 'bold' : 'normal');
    doc.setFontSize(size);
    const raw = pdfSafeText(value);
    if (doc.getTextWidth(raw) <= maxWidthMm) return raw;
    let trimmed = raw;
    while (trimmed.length > 1 && doc.getTextWidth(`${trimmed}...`) > maxWidthMm) {
      trimmed = trimmed.slice(0, -1);
    }
    return `${trimmed}...`;
  }

  function line(x1, y1, x2, y2, color = theme.divider, widthMm = 0.2, dash = null) {
    doc.setDrawColor(color[0], color[1], color[2]);
    doc.setLineWidth(widthMm);
    if (dash) doc.setLineDashPattern(dash, 0);
    doc.line(x1, y1, x2, y2);
    if (dash) doc.setLineDashPattern([], 0);
  }

  function rect(x, yy, w, h, { fill = null, stroke = null, lineWidth = 0.2, radius = 0, dash = null } = {}) {
    if (fill) doc.setFillColor(fill[0], fill[1], fill[2]);
    if (stroke) {
      doc.setDrawColor(stroke[0], stroke[1], stroke[2]);
      doc.setLineWidth(lineWidth);
    }
    if (dash) doc.setLineDashPattern(dash, 0);
    const style = fill && stroke ? 'FD' : (fill ? 'F' : 'S');
    if (radius > 0) doc.roundedRect(x, yy, w, h, radius, radius, style);
    else doc.rect(x, yy, w, h, style);
    if (dash) doc.setLineDashPattern([], 0);
  }

  // Interior page header: project name (navy bold uppercase) on the left,
  // report label (#52616F uppercase with tracking) on the right, thin rule.
  function drawRunningHeader() {
    const rightText = (model.header && model.header.runningRight) || 'EXACTUS · REPORTE DE PROYECTO';
    const leftText = fitText(pdfSafeText(model.projectName).toUpperCase(), contentWidth * 0.56, 'bold', 7.2);
    setFont('bold', 7.2, theme.runningBrand);
    doc.text(leftText, marginX, 8.2, { baseline: 'top', charSpace: 0.35 });
    setFont('bold', 6.6, theme.runningText);
    doc.text(fitText(pdfSafeText(rightText).toUpperCase(), contentWidth * 0.42, 'bold', 6.6), marginX + contentWidth, 8.4, {
      baseline: 'top',
      align: 'right',
      charSpace: 0.45,
    });
    line(marginX, 12.4, marginX + contentWidth, 12.4, theme.runningLine, 0.25);
  }

  function newPage() {
    doc.addPage();
    drawRunningHeader();
    y = contentTop;
    if (continuationHook) continuationHook(L);
    return L;
  }

  function ensureSpace(needed) {
    if (y + needed > contentBottom) {
      newPage();
      return true;
    }
    return false;
  }

  function drawIcon(name, x, yy, sizeMm, color) {
    const strokeMm = theme.id === 'elegant'
      ? Math.max(0.22, sizeMm * 0.07)
      : 0.25;
    return drawPdfIcon(doc, name, x, yy, sizeMm, color || theme.headerIcon, strokeMm);
  }

  // --- Columns and chips ---------------------------------------------------------

  function spreadColumns(defs) {
    const list = Array.isArray(defs) ? defs : [];
    const total = list.reduce((sum, col) => sum + (Number(col.flex) || 1), 0) || 1;
    return list.map((col) => ({
      ...col,
      width: ((Number(col.flex) || 1) / total) * contentWidth,
    }));
  }

  const CHIP_H = 6.4;
  const CHIP_PAD_X = 2.6;
  const CHIP_ICON = 3.1;
  const CHIP_ICON_GAP = 1.4;

  function chipMetrics(label, { icon = null, charSpace = 0 } = {}) {
    const text = pdfSafeText(String(label === null || label === undefined ? '' : label));
    setFont('bold', 7, theme.title);
    const textW = doc.getTextWidth(text) + charSpace * Math.max(0, text.length - 1);
    const width = CHIP_PAD_X * 2 + (icon ? CHIP_ICON + CHIP_ICON_GAP : 0) + textW;
    return { text, width };
  }

  function chipWidth(label, opts = {}) {
    return chipMetrics(label, opts).width;
  }

  function chipStyle(tone) {
    if (tone === 'warn') return { fill: PALETTE.bgGray, stroke: PALETTE.line, ink: PALETTE.ink, icon: PALETTE.navy, dash: null };
    if (tone === 'ok') return { fill: PALETTE.bg, stroke: PALETTE.line, ink: PALETTE.ok, icon: PALETTE.ok, dash: null };
    if (tone === 'accent') return { fill: PALETTE.bgBlue, stroke: PALETTE.line, ink: PALETTE.navy, icon: PALETTE.navy, dash: null };
    return { fill: PALETTE.white, stroke: PALETTE.line, ink: PALETTE.text2, icon: PALETTE.text2, dash: null };
  }

  function chip(label, x, yy, { tone = 'neutral', icon = null, charSpace = 0 } = {}) {
    const { text, width } = chipMetrics(label, { icon, charSpace });
    const style = chipStyle(tone);
    rect(x, yy, width, CHIP_H, {
      fill: style.fill,
      stroke: style.stroke,
      lineWidth: 0.2,
      radius: 1.4,
      dash: style.dash,
    });
    let tx = x + CHIP_PAD_X;
    if (icon) {
      drawIcon(icon, tx, yy + (CHIP_H - CHIP_ICON) / 2, CHIP_ICON, style.icon);
      tx += CHIP_ICON + CHIP_ICON_GAP;
    }
    setFont('bold', 7, style.ink);
    doc.text(text, tx, yy + (CHIP_H - 7 * PT_TO_MM) / 2 + 0.15, { baseline: 'top', charSpace });
    return width;
  }

  function chips(list, { x = marginX, maxWidth = contentWidth, gap = 2, lineGap = 1.8, tone = 'neutral' } = {}) {
    const items = Array.isArray(list) ? list.filter(Boolean) : [];
    if (!items.length) return 0;
    ensureSpace(CHIP_H + 2);
    const startY = y;
    let cx = x;
    let cy = y;
    for (const item of items) {
      const def = typeof item === 'string' ? { label: item } : item;
      const chWidth = chipWidth(def.label, { icon: def.icon || null, charSpace: def.charSpace || 0 });
      if (cx > x && cx + chWidth > x + maxWidth) {
        cx = x;
        cy += CHIP_H + lineGap;
      }
      chip(def.label, cx, cy, {
        tone: def.tone || tone,
        icon: def.icon || null,
        charSpace: def.charSpace || 0,
      });
      cx += chWidth + gap;
    }
    y = cy + CHIP_H + 1.2;
    return y - startY;
  }

  // Section header: small uppercase kicker ("03 / CÁLCULOS DEL PROYECTO") and
  // a bold navy title (H1), followed by a thin rule.
  function sectionHeading(title, { icon = null, keepWith = 0, number = null, kicker = null } = {}) {
    const titleText = pdfSafeText(title);
    const kickerText = kicker || (number ? `${number} / ${titleText.toUpperCase()}` : null);
    const titleSize = theme.headingTitleSize || 16;
    const kickerSize = theme.id === 'elegant' ? 7.2 : 6.8;
    const titleLines = wrapText(titleText, contentWidth, 'bold', titleSize);
    const lhT = lineHeight(titleSize, 1.16);
    const kickerLh = lineHeight(kickerSize, 1.3);
    const totalH = (kickerText ? kickerLh + 1.4 : 0) + Math.min(titleLines.length, 3) * lhT + 5.2;
    ensureSpace(totalH + keepWith);
    let yy = y;
    if (kickerText) {
      setFont('bold', kickerSize, theme.kicker || theme.muted);
      doc.text(pdfSafeText(kickerText), marginX, yy, { baseline: 'top', charSpace: 0.55 });
      yy += kickerLh + 1.4;
    }
    if (icon) drawIcon(icon, marginX, yy + 0.8, 4.4, theme.headerIcon);
    setFont('bold', titleSize, theme.headingText);
    for (const textLine of titleLines) {
      doc.text(textLine, marginX + (icon ? 6.4 : 0), yy, { baseline: 'top' });
      yy += lhT;
    }
    y = yy + 1.3;
    line(marginX, y, marginX + contentWidth, y, theme.headingRule, 0.35);
    y += 4.2;
  }

  function sectionContinuation(title) {
    setFont('bold', 7.2, theme.muted);
    doc.text(pdfSafeText(title).toUpperCase(), marginX, y, { baseline: 'top', charSpace: 0.4 });
    line(marginX, y + 4.2, marginX + contentWidth, y + 4.2, theme.divider, 0.25);
    y += 6.8;
  }

  function drawLines(lines, {
    x = marginX,
    width = contentWidth,
    size = 9,
    style = 'normal',
    color = theme.body,
    align = 'left',
    gapAfter = 2,
    lhFactor = 1.36,
  } = {}) {
    const lh = lineHeight(size, lhFactor);
    for (const text of lines) {
      if (y + lh > contentBottom) newPage();
      setFont(style, size, color);
      doc.text(text, align === 'right' ? x + width : (align === 'center' ? x + width / 2 : x), y, {
        baseline: 'top',
        align: align === 'center' ? 'center' : (align === 'right' ? 'right' : 'left'),
      });
      y += lh;
    }
    y += gapAfter;
    return lines.length * lh + gapAfter;
  }

  function paragraph(value, {
    size = 8.8,
    style = 'normal',
    color = theme.body,
    gapAfter = 2.4,
    x = marginX,
    width = contentWidth,
    align = 'left',
    lhFactor = 1.4,
  } = {}) {
    const lines = wrapText(value, width, style, size);
    drawLines(lines, { x, width, size, style, color, align, gapAfter, lhFactor });
  }

  function subHeading(title, { size = theme.subHeadingSize || 10, gapAfter = 1.5, color = theme.title } = {}) {
    const lines = wrapText(title, contentWidth, 'bold', size);
    const lh = lineHeight(size);
    ensureSpace(Math.min(lines.length, 3) * lh + gapAfter + 2);
    drawLines(lines, { size, style: 'bold', color, gapAfter });
  }

  function smallLabel(label, { color = theme.muted } = {}) {
    ensureSpace(7);
    setFont('bold', 7, color);
    doc.text(pdfSafeText(String(label)).toUpperCase(), marginX, y, { baseline: 'top', charSpace: 0.35 });
    y += 4.3;
  }

  function notice({ title = null, text = '', tone = 'warn' }) {
    const palette = tone === 'info' ? theme.noticeInfo : (tone === 'error' ? theme.noticeError : theme.noticeWarn);
    const innerWidth = contentWidth - 12;
    const titleLines = title ? wrapText(title, innerWidth, 'bold', 8.6) : [];
    const textLines = text ? wrapText(text, innerWidth, 'normal', 8.2) : [];
    const lhT = lineHeight(8.6, 1.34);
    const lhX = lineHeight(8.2, 1.36);
    const height = 2.8 + titleLines.length * lhT + (textLines.length ? (titleLines.length ? 0.6 : 0) + textLines.length * lhX : 0) + 2.4;
    ensureSpace(height + 2.4);
    rect(marginX, y, contentWidth, height, {
      fill: palette.fill ? palette.bg : null,
      stroke: palette.border,
      lineWidth: 0.25,
      radius: 1.4,
      dash: palette.dashed ? [0.9, 0.9] : null,
    });
    if (palette.fill) rect(marginX, y, 1.2, height, { fill: palette.bar });
    const iconName = tone === 'error' ? 'triangle-alert' : (tone === 'info' ? 'info' : 'triangle-alert');
    drawIcon(iconName, marginX + 4.2, y + 2.5, 3.4, palette.icon);
    let textY = y + 2.6;
    if (titleLines.length) {
      setFont('bold', 8.6, palette.title);
      for (const textLine of titleLines) {
        doc.text(textLine, marginX + 9.4, textY, { baseline: 'top' });
        textY += lhT;
      }
    }
    if (textLines.length) {
      if (titleLines.length) textY += 0.6;
      setFont('normal', 8.2, palette.body);
      for (const textLine of textLines) {
        doc.text(textLine, marginX + 9.4, textY, { baseline: 'top' });
        textY += lhX;
      }
    }
    y += height + 2.8;
  }

  // --- Plan frames ---------------------------------------------------------------

  // Draws an image centered in a box (x, yy, w, h). Elegant: white box with
  // navy L-shaped corner marks; Minimalista: thin #CAD1D7 full frame.
  function drawPlanBox(image, {
    x = marginX,
    yy = y,
    width: boxW = contentWidth,
    height: boxH,
    maxWidthRatio = 1,
  } = {}) {
    if (theme.planFrameFill) rect(x, yy, boxW, boxH, { fill: theme.planFrameFill });
    if (theme.cornerMarks) {
      const mark = 4.2;
      const corners = [
        [x, yy, 1, 1],
        [x + boxW, yy, -1, 1],
        [x, yy + boxH, 1, -1],
        [x + boxW, yy + boxH, -1, -1],
      ];
      for (const [cx, cy, dx, dy] of corners) {
        line(cx, cy, cx + dx * mark, cy, theme.frameCorner, 0.5);
        line(cx, cy, cx, cy + dy * mark, theme.frameCorner, 0.5);
      }
      rect(x, yy, boxW, boxH, { stroke: PALETTE.bgGray, lineWidth: 0.2 });
    } else {
      rect(x, yy, boxW, boxH, { stroke: theme.frameLine, lineWidth: 0.25 });
    }
    if (!image || typeof image.dataUrl !== 'string' || !image.dataUrl) return;
    const pad = 4.6;
    const availW = Math.max(10, boxW - pad * 2);
    const availH = Math.max(10, boxH - pad * 2);
    const ratio = image.width > 0 && image.height > 0 ? image.height / image.width : 0.68;
    let w = Math.min(availW, availW * maxWidthRatio);
    let h = w * ratio;
    if (h > availH) {
      h = availH;
      w = h / ratio;
    }
    const imgX = x + (boxW - w) / 2;
    const imgY = yy + (boxH - h) / 2;
    try {
      doc.addImage(image.dataUrl, image.format === 'PNG' ? 'PNG' : 'JPEG', imgX, imgY, w, h);
    } catch (err) {
      // A thumbnail that cannot be embedded never blocks the report.
    }
  }

  // --- Footer ---------------------------------------------------------------------

  // Footer on every page (cover included): thin rule; left slogan/version (the
  // last page adds the generation date/time and "Generado con Exactus"); right
  // page number in navy bold.
  function drawFooters() {
    const total = doc.getNumberOfPages();
    for (let index = 1; index <= total; index += 1) {
      doc.setPage(index);
      line(marginX, metrics.footerLineY, marginX + contentWidth, metrics.footerLineY, theme.footerLine, 0.2);
      const isLast = index === total;
      const leftText = isLast
        ? `${FOOTER_SLOGAN} · Generado con Exactus · ${model.dateTimeLabel}`
        : `${FOOTER_SLOGAN} · ${model.versionLabel}`;
      setFont('normal', 6.6, theme.footerLeft);
      doc.text(fitText(pdfSafeText(leftText), contentWidth * 0.74, 'normal', 6.6), marginX, metrics.footerTextY, { baseline: 'top' });
      setFont('bold', 7.6, theme.footerPage);
      doc.text(pdfSafeText(`Página ${index} de ${total}`), marginX + contentWidth, metrics.footerTextY - 0.3, {
        baseline: 'top',
        align: 'right',
      });
    }
  }

  const L = {
    doc,
    model,
    metrics,
    theme,
    elegant: theme.id === 'elegant',
    get y() { return y; },
    set y(value) { y = value; },
    setContinuation(hook) { continuationHook = typeof hook === 'function' ? hook : null; },
    setFont,
    lineHeight,
    wrapText,
    fitText,
    line,
    rect,
    drawRunningHeader,
    newPage,
    ensureSpace,
    drawIcon,
    spread: spreadColumns,
    chipHeight: CHIP_H,
    chipWidth,
    chip,
    chips,
    sectionHeading,
    sectionContinuation,
    drawLines,
    paragraph,
    subHeading,
    smallLabel,
    notice,
    drawPlanBox,
    drawFooters,
  };
  Object.assign(L, createTableTools(L));
  return L;
}
