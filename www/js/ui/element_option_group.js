// Segmented option group shared by the Inspector tab and the centered edit
// dialog (Caras 1 / 2 for walls, Rol de superficie Piso / Techo for closed
// spaces and rectangles). Touch-size buttons (`.segment`, >= 48 px) with
// aria-pressed state; the caller persists the choice through the editor.

import { el } from '../core/dom.js';

export function createOptionGroup({
  label,
  hint = null,
  options,
  value,
  attr = 'data-option',
  onChange = null,
}) {
  const buttons = new Map();
  let current = String(value);
  const group = el('div', { class: 'inspector__types', role: 'group', 'aria-label': label });

  function sync(next) {
    if (next !== undefined) current = String(next);
    for (const [key, node] of buttons) {
      node.setAttribute('aria-pressed', key === current ? 'true' : 'false');
    }
  }

  for (const option of options) {
    const key = String(option.value);
    const node = el('button', {
      type: 'button',
      class: 'segment',
      [attr]: key,
      'aria-pressed': key === current ? 'true' : 'false',
      'data-tip': option.tip || null,
      on: {
        click: () => {
          if (key === current) return;
          sync(key);
          if (typeof onChange === 'function') onChange(option.value);
        },
      },
    }, el('span', { class: 'segment__label' }, option.label));
    buttons.set(key, node);
    group.appendChild(node);
  }

  const wrap = el('div', { class: 'field field--full' },
    el('span', { class: 'field__label' }, label),
    group,
    hint ? el('p', { class: 'field__hint' }, hint) : null);

  return { wrap, buttons, sync, getValue: () => current };
}
