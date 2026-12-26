// Contextual options bars for the annotation markup tools:
//  - Pluma tool ("ink"): variants [Pluma | Resaltador | Borrador], thickness
//    [Fino | Medio | Grueso] and the six-swatch ink palette (tokens.css).
//  - Símbolo tool ("stamp"): 3x3 grid of the nine catalog symbols (icon +
//    Spanish label) and size [S | M | G].
// Controls stay mounted while their tool is active: sync() updates the
// aria-pressed states without rebuilding nodes. Every target is >= 48 px;
// the tool controller owns the state and this module only builds the DOM.

import { el } from '../core/dom.js';
import { ANNOTATION_SYMBOLS } from '../data/annotation_symbols.js';
import { createSymbolSvg } from '../canvas/stamp_icon.js';
import {
  INK_COLORS,
  INK_VARIANTS,
  INK_WIDTH_OPTIONS,
  STAMP_SIZES,
  STAMP_SIZE_IDS,
} from '../canvas/annotation_style.js';
import { icon } from './icons.js';

const VARIANT_ICONS = Object.freeze({ pen: 'pencil', highlighter: 'highlighter', eraser: 'eraser' });
const VARIANT_TIPS = Object.freeze({
  pen: 'Pluma — escribe a mano alzada con el lápiz de la tablet; el dedo no pinta.',
  highlighter: 'Resaltador — trazo ancho semitransparente para destacar zonas; se dibuja con el lápiz.',
  eraser: 'Borrador — toca o arrastra con el lápiz sobre un trazo de tinta o resaltador para eliminarlo; Deshacer lo restaura.',
});
const WIDTH_TIPS = Object.freeze({
  thin: 'Fino — trazo delgado (0.07 ft).',
  medium: 'Medio — trazo normal (0.12 ft).',
  thick: 'Grueso — trazo ancho (0.20 ft).',
});

export function createInkControls({ getState, onVariant, onWidth, onColor } = {}) {
  const variantButtons = new Map();
  const widthButtons = new Map();
  const colorButtons = new Map();

  const variantGroup = el('div', { class: 'ink-bar__segments', role: 'group', 'aria-label': 'Variante' });
  for (const variant of INK_VARIANTS) {
    const node = el('button', {
      type: 'button',
      class: 'context-segment',
      'data-ink-variant': variant.id,
      'aria-pressed': 'false',
      'data-tip': VARIANT_TIPS[variant.id] || variant.label,
      on: {
        click: () => {
          if (typeof onVariant === 'function') onVariant(variant.id);
        },
      },
    }, icon(VARIANT_ICONS[variant.id] || 'pencil', 18), el('span', { class: 'context-segment__label' }, variant.label));
    variantButtons.set(variant.id, node);
    variantGroup.appendChild(node);
  }

  const widthGroup = el('div', { class: 'ink-bar__segments', role: 'group', 'aria-label': 'Grosor' });
  for (const option of INK_WIDTH_OPTIONS) {
    const node = el('button', {
      type: 'button',
      class: 'context-segment',
      'data-ink-width': option.id,
      'aria-pressed': 'false',
      'data-tip': WIDTH_TIPS[option.id] || option.label,
      on: {
        click: () => {
          if (typeof onWidth === 'function') onWidth(option.id);
        },
      },
    }, el('span', { class: 'context-segment__label' }, option.label));
    widthButtons.set(option.id, node);
    widthGroup.appendChild(node);
  }

  const colorGroup = el('div', { class: 'ink-bar__colors', role: 'group', 'aria-label': 'Color de tinta' });
  for (const color of INK_COLORS) {
    const node = el('button', {
      type: 'button',
      class: `ink-swatch ink-swatch--${color.id}`,
      'data-ink-color': color.id,
      'aria-pressed': 'false',
      'aria-label': `Color ${color.label}`,
      'data-tip': `Color de tinta ${color.label.toLowerCase()} — se aplica a los próximos trazos.`,
      on: {
        click: () => {
          if (typeof onColor === 'function') onColor(color.id);
        },
      },
    }, el('span', { class: 'ink-swatch__dot', 'aria-hidden': 'true' }));
    colorButtons.set(color.id, node);
    colorGroup.appendChild(node);
  }

  const element = el('div', {
    class: 'ink-bar',
    'data-annotation-bar': 'ink',
    role: 'group',
    'aria-label': 'Opciones de la Pluma',
  },
  el('div', { class: 'ink-bar__group' },
    el('span', { class: 'ink-bar__label' }, 'Variante'), variantGroup),
  el('div', { class: 'ink-bar__group' },
    el('span', { class: 'ink-bar__label' }, 'Grosor'), widthGroup),
  el('div', { class: 'ink-bar__group' },
    el('span', { class: 'ink-bar__label' }, 'Color'), colorGroup));

  function sync() {
    const state = typeof getState === 'function' ? getState() : null;
    if (!state) return;
    for (const [id, node] of variantButtons) node.setAttribute('aria-pressed', id === state.variant ? 'true' : 'false');
    for (const [id, node] of widthButtons) node.setAttribute('aria-pressed', id === state.width ? 'true' : 'false');
    for (const [id, node] of colorButtons) node.setAttribute('aria-pressed', id === state.color ? 'true' : 'false');
  }

  return { element, sync };
}

export function createStampControls({ getState, onSymbol, onSize } = {}) {
  const symbolButtons = new Map();
  const sizeButtons = new Map();

  const grid = el('div', { class: 'stamp-grid', role: 'group', 'aria-label': 'Símbolo de inspección' });
  for (const symbol of ANNOTATION_SYMBOLS) {
    const node = el('button', {
      type: 'button',
      class: 'stamp-option',
      'data-stamp-symbol': symbol.id,
      'aria-pressed': 'false',
      'aria-label': symbol.label,
      'data-tip': `Símbolo ${symbol.label} — elige este sello y toca el plano para colocarlo.`,
      on: {
        click: () => {
          if (typeof onSymbol === 'function') onSymbol(symbol.id);
        },
      },
    }, createSymbolSvg(symbol, 22), el('span', { class: 'stamp-option__label' }, symbol.label));
    symbolButtons.set(symbol.id, node);
    grid.appendChild(node);
  }

  const sizeGroup = el('div', { class: 'ink-bar__segments', role: 'group', 'aria-label': 'Tamaño del símbolo' });
  for (const sizeId of STAMP_SIZE_IDS) {
    const size = STAMP_SIZES[sizeId];
    const node = el('button', {
      type: 'button',
      class: 'context-segment',
      'data-stamp-size': sizeId,
      'aria-pressed': 'false',
      'aria-label': `Tamaño ${size.label} — ${size.name}`,
      'data-tip': `Tamaño ${size.label} — sello ${size.name.toLowerCase()} (${size.sizeFt} ft por lado).`,
      on: {
        click: () => {
          if (typeof onSize === 'function') onSize(sizeId);
        },
      },
    }, el('span', { class: 'context-segment__label' }, size.label));
    sizeButtons.set(sizeId, node);
    sizeGroup.appendChild(node);
  }

  const element = el('div', {
    class: 'stamp-bar',
    'data-annotation-bar': 'stamp',
    role: 'group',
    'aria-label': 'Opciones de Símbolo',
  },
  el('div', { class: 'ink-bar__group' },
    el('span', { class: 'ink-bar__label' }, 'Símbolo'), grid),
  el('div', { class: 'ink-bar__group' },
    el('span', { class: 'ink-bar__label' }, 'Tamaño'), sizeGroup));

  function sync() {
    const state = typeof getState === 'function' ? getState() : null;
    if (!state) return;
    for (const [id, node] of symbolButtons) node.setAttribute('aria-pressed', id === state.symbolId ? 'true' : 'false');
    for (const [id, node] of sizeButtons) node.setAttribute('aria-pressed', id === state.size ? 'true' : 'false');
  }

  return { element, sync };
}
