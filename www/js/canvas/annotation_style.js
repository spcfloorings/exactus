// Shared configuration helpers for canvas annotations: ink variants (pen,
// highlighter, eraser), thickness keys, the semantic ink palette (tokens.css)
// and inspection stamp sizes. Pure data and small helpers; resolveInkColor
// reads the CSS token when a document exists and falls back to the token's
// documented value otherwise.

import { INK_WIDTHS } from './ink_stroke.js';
import { getAnnotationSymbol } from '../data/annotation_symbols.js';

export const INK_VARIANTS = Object.freeze([
  Object.freeze({ id: 'pen', label: 'Pluma' }),
  Object.freeze({ id: 'highlighter', label: 'Resaltador' }),
  Object.freeze({ id: 'eraser', label: 'Borrador' }),
]);
export const INK_VARIANT_IDS = Object.freeze(INK_VARIANTS.map((item) => item.id));

export const INK_WIDTH_KEYS = Object.freeze(['thin', 'medium', 'thick']);
export const INK_WIDTH_OPTIONS = Object.freeze([
  Object.freeze({ id: 'thin', label: 'Fino' }),
  Object.freeze({ id: 'medium', label: 'Medio' }),
  Object.freeze({ id: 'thick', label: 'Grueso' }),
]);

export const DEFAULT_INK_VARIANT = 'pen';
export const DEFAULT_INK_WIDTH = 'medium';
export const DEFAULT_INK_COLOR = 'slate';
export const DEFAULT_STAMP_SYMBOL = 'crack';
export const DEFAULT_STAMP_SIZE = 'm';

// Highlighter strokes use a wider band (2.75x the pen width) painted at 0.35
// alpha; pen strokes vary their width with pressure between 0.6x and 1.4x.
export const HIGHLIGHTER_WIDTH_FACTOR = 2.75;
export const HIGHLIGHTER_ALPHA = 0.35;
export const INK_PRESSURE_DEFAULT = 0.5;
export const INK_PRESSURE_MIN_FACTOR = 0.6;
export const INK_PRESSURE_MAX_FACTOR = 1.4;

// Ink sampling while drawing: one point every ~2 screen px (coalesced events
// are appended individually), hard cap per stroke, and the minimum path length
// (ft) below which a stroke is treated as an accidental tap and discarded.
export const INK_SAMPLE_PX = 2;
export const INK_END_SAMPLE_PX = 1;
export const INK_MAX_POINTS = 4000;
export const MIN_INK_LENGTH_FT = 0.08;

// Six tactile ink colors (>= 48 px swatches) backed by semantic tokens with
// good contrast on the ivory background; 'highlight' is the marker tone.
export const INK_COLORS = Object.freeze([
  Object.freeze({ id: 'slate', label: 'Pizarra', token: '--ink-slate', fallback: '#2b3440' }),
  Object.freeze({ id: 'blue', label: 'Azul', token: '--ink-blue', fallback: '#2c5a94' }),
  Object.freeze({ id: 'red', label: 'Rojo', token: '--ink-red', fallback: '#a63a45' }),
  Object.freeze({ id: 'green', label: 'Verde', token: '--ink-green', fallback: '#2f6f55' }),
  Object.freeze({ id: 'amber', label: 'Ámbar', token: '--ink-amber', fallback: '#8a5a12' }),
  Object.freeze({ id: 'highlight', label: 'Resaltador', token: '--ink-highlight', fallback: '#e0b53a' }),
]);
export const INK_COLOR_IDS = Object.freeze(INK_COLORS.map((item) => item.id));

// Stamp sizes S / M / G mapped to the stamp side in world feet (0.7 / 1.0 / 1.4).
export const STAMP_SIZE_IDS = Object.freeze(['s', 'm', 'l']);
export const STAMP_SIZES = Object.freeze({
  s: Object.freeze({ id: 's', label: 'S', name: 'Pequeño', sizeFt: 0.7 }),
  m: Object.freeze({ id: 'm', label: 'M', name: 'Mediano', sizeFt: 1.0 }),
  l: Object.freeze({ id: 'l', label: 'G', name: 'Grande', sizeFt: 1.4 }),
});

export function inkColorEntry(id) {
  return INK_COLORS.find((item) => item.id === id) || INK_COLORS[0];
}

// Resolved CSS color of an ink palette entry: reads the semantic token from
// the document root (tokens.css) and falls back to its documented value.
export function resolveInkColor(id) {
  const entry = inkColorEntry(id);
  if (typeof document !== 'undefined' && document.documentElement) {
    try {
      const value = getComputedStyle(document.documentElement).getPropertyValue(entry.token).trim();
      if (value) return value;
    } catch (err) {
      // Fall through to the documented fallback.
    }
  }
  return entry.fallback;
}

export function normalizeInkVariant(value) {
  return INK_VARIANT_IDS.includes(value) ? value : DEFAULT_INK_VARIANT;
}

export function normalizeInkWidthKey(value) {
  return INK_WIDTH_KEYS.includes(value) ? value : DEFAULT_INK_WIDTH;
}

export function normalizeInkColorId(value) {
  return INK_COLOR_IDS.includes(value) ? value : DEFAULT_INK_COLOR;
}

export function normalizeStampSymbolId(value) {
  return getAnnotationSymbol(value) ? value : DEFAULT_STAMP_SYMBOL;
}

export function normalizeStampSizeId(value) {
  return STAMP_SIZE_IDS.includes(value) ? value : DEFAULT_STAMP_SIZE;
}

// Stroke width in world feet for a thickness key and a variant ('pen',
// 'highlighter' or the stored shape variant): highlighters use a wider band.
export function inkStrokeWidth(widthKey, variant = 'pen') {
  const key = INK_WIDTH_KEYS.includes(widthKey) ? widthKey : DEFAULT_INK_WIDTH;
  const base = INK_WIDTHS[key] || INK_WIDTHS.medium;
  return variant === 'highlighter' ? base * HIGHLIGHTER_WIDTH_FACTOR : base;
}

export function inkWidthFactor(pressure) {
  const raw = Number(pressure);
  const value = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : INK_PRESSURE_DEFAULT;
  return INK_PRESSURE_MIN_FACTOR + (INK_PRESSURE_MAX_FACTOR - INK_PRESSURE_MIN_FACTOR) * value;
}
