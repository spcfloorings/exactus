// Binds a magnitude <input> to the reusable on-screen field calculator
// (ui/field_calculator_ui.js): the input becomes read-only with
// inputmode="none" (no tablet keyboard) and a subtle calculator button inside
// the same field frame opens openFieldCalculator. On accept the callback
// formats the canonical result into the input; Cancel leaves it untouched.
// Optional fields (e.g. a manual recipe yield) can expose a small clear button
// so an empty value ("se pide al usar") is still reachable. No storage, no
// global state, no extra dependencies.

import { el } from '../core/dom.js';
import { icon } from './icons.js';
import { openFieldCalculator } from './field_calculator_ui.js';

export const MAGNITUDE_KINDS = Object.freeze(['length', 'area', 'volume', 'count', 'weight']);

// Calculator kind of a dimensional material config spec (material_form.js):
// coverage amount / manual yield follow the calculation magnitude (area,
// length, volume, count/Unidad or weight/Peso); sheet width and height are
// lengths; paint coverage per gallon is an area. Non-dimensional specs
// (coats, factor, merma, rounding) return null and keep the numeric keyboard.
export function materialConfigKind(spec, coverageKind) {
  if (!spec) return null;
  if (spec.kind === 'coverage') {
    return coverageKind === 'length' || coverageKind === 'volume' || coverageKind === 'count' || coverageKind === 'weight'
      ? coverageKind
      : 'area';
  }
  if (spec.kind === 'area') return 'area';
  if (spec.kind === 'length') return 'length';
  if (spec.kind === 'weight') return 'weight';
  return null;
}

// Canonical number as a plain editable/parseable text (no unit suffix): used
// by forms that keep canonical numbers in their fields (e.g. the wizard).
export function formatCanonicalPlain(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  const rounded = Math.round((number + Number.EPSILON) * 1e6) / 1e6;
  return String(rounded);
}

function normalizeKinds(getKinds) {
  const raw = typeof getKinds === 'function' ? getKinds() : getKinds;
  const list = Array.isArray(raw) ? raw : [raw];
  const filtered = list.filter((kind) => MAGNITUDE_KINDS.includes(kind));
  return filtered.length ? filtered : [...MAGNITUDE_KINDS];
}

export function bindCalculatorField({
  input,
  field = null,
  title = 'Calculadora de campo',
  unitSystem,
  getKinds,
  getInitial = null,
  format = null,
  onApplied = null,
  onCleared = null,
  clearable = false,
  allowZero = false,
  allowNegative = false,
} = {}) {
  if (!input) return null;
  const titleText = () => {
    const value = typeof title === 'function' ? title() : title;
    const text = value === null || value === undefined ? '' : String(value).trim();
    return text || 'Calculadora de campo';
  };
  const labelText = titleText();

  input.readOnly = true;
  input.setAttribute('readonly', '');
  input.setAttribute('inputmode', 'none');
  input.setAttribute('autocomplete', 'off');
  input.classList.add('input--calculator');
  input.dataset.calcInput = '';

  const host = el('div', { class: 'calc-field' });
  const parent = input.parentNode;
  if (parent) parent.insertBefore(host, input);
  host.appendChild(input);

  let clearBtn = null;
  if (clearable) {
    host.classList.add('calc-field--clearable');
    clearBtn = el('button', {
      type: 'button',
      class: 'calc-field__btn calc-field__btn--clear',
      'aria-label': `Vaciar ${labelText}`,
      'data-calc-clear': '',
      hidden: true,
    }, icon('x', 16));
    host.appendChild(clearBtn);
  }
  const openBtn = el('button', {
    type: 'button',
    class: 'calc-field__btn calc-field__btn--calc',
    'aria-label': `Abrir calculadora: ${labelText}`,
    title: 'Abre la calculadora en pantalla',
    'data-calc-trigger': '',
  }, icon('calculator', 18));
  host.appendChild(openBtn);

  let opening = false;

  function refreshClear() {
    if (!clearBtn) return;
    const hasValue = String(input.value === null || input.value === undefined ? '' : input.value).trim() !== '';
    clearBtn.hidden = !hasValue;
    host.classList.toggle('calc-field--has-clear', hasValue);
  }

  function dispatchInput() {
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function resolveInitial(kinds) {
    if (typeof getInitial !== 'function') return null;
    const raw = getInitial(kinds);
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw)) return null;
      if (raw === 0 && !(allowZero || allowNegative)) return null;
      if (raw < 0 && !allowNegative) return null;
      return { kind: kinds[0], total: raw };
    }
    if (typeof raw === 'object') {
      const total = Number(raw.total !== undefined ? raw.total : raw.value);
      if (!Number.isFinite(total)) return null;
      if (total === 0 && !(allowZero || allowNegative)) return null;
      if (total < 0 && !allowNegative) return null;
      const kind = kinds.includes(raw.kind) ? raw.kind : kinds[0];
      return { kind, total };
    }
    return null;
  }

  async function open() {
    if (opening || input.disabled) return;
    opening = true;
    try {
      const kinds = normalizeKinds(getKinds);
      const initial = resolveInitial(kinds);
      const payload = await openFieldCalculator({
        title: titleText(),
        initialValue: initial,
        kind: kinds.length === 1 ? kinds[0] : null,
        allowedKinds: kinds,
        unitSystem,
        allowZero,
        allowNegative,
        stack: true,
      });
      if (!payload) return;
      const text = typeof format === 'function' ? format(payload) : payload.display;
      input.value = text === null || text === undefined ? '' : String(text);
      refreshClear();
      if (typeof onApplied === 'function') onApplied(payload, input.value);
      dispatchInput();
    } finally {
      opening = false;
    }
  }

  function clear() {
    if (input.disabled) return;
    input.value = '';
    refreshClear();
    if (typeof onCleared === 'function') onCleared();
    dispatchInput();
  }

  input.addEventListener('click', (event) => {
    if (event.defaultPrevented) return;
    open();
  });
  openBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    open();
  });
  if (clearBtn) {
    clearBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      clear();
    });
  }
  input.addEventListener('input', refreshClear);
  refreshClear();

  return {
    element: host,
    button: openBtn,
    clearButton: clearBtn,
    field,
    open,
    clear,
    refresh: refreshClear,
  };
}
