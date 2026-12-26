// Small pure formatters shared by the PDF report model and painters: money,
// dates/times, material params and trimmed text. No DOM, no jsPDF, no storage.

import { formatNumber } from '../core/format.js';
import { roundMoney } from '../calc/costs.js';
import { describeLineParamsCompact } from '../data/material_presets.js';

export function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function listOf(value) {
  return Array.isArray(value) ? value : [];
}

export function trimText(value, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

export function pad2(value) {
  return String(value).padStart(2, '0');
}

// Money string for standard PDF fonts: always "$1,234.50" (fixed USD).
export function formatPdfMoney(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  const amount = formatNumber(roundMoney(number), 2);
  return `$${amount}`;
}

// dd/mm/aaaa hh:mm (24 h, local time), e.g. "21/12/2026 08:45".
export function formatPdfDateTime(date) {
  const now = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  return `${pad2(now.getDate())}/${pad2(now.getMonth() + 1)}/${now.getFullYear()} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
}

// Project date formatter (dd/mm/aaaa).
export function formatPdfDate(value) {
  if (typeof value === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  }
  const date = value instanceof Date ? value : new Date(value);
  if (!date || Number.isNaN(date.getTime())) return '—';
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()}`;
}

export function describeMaterialParams(line, unitSystem) {
  return describeLineParamsCompact(isObject(line) ? line : {}, unitSystem);
}
