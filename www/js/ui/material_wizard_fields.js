// Small DOM builders shared by the "Nuevo material" wizard modules:
//  - wizardField(): labelled field with optional prefix/suffix adornment
//    (e.g. "$", "SF", "LF", "%", "ft") and inline error line;
//  - stepHeader(): kicker "Paso X de 3" + focusable step title + lead text;
//  - section(): card-like section of step 2 (title, hint and content).
// No state, storage or validation rules here.

import { el } from '../core/dom.js';
import { WIZARD_STEP_COUNT } from '../data/material_wizard_model.js';
import { linkDescription } from './components.js';

// Labelled field. The control must already have an id (used by label[for]
// and by the hint/error ids linked through aria-describedby).
export function wizardField({
  id,
  label,
  control,
  hint = null,
  prefix = null,
  suffix = null,
  full = false,
}) {
  const wrap = el('div', { class: full ? 'field field--full' : 'field' });
  const labelNode = el('label', { class: 'field__label', for: id }, label);
  wrap.appendChild(labelNode);
  if (prefix === null && suffix === null) {
    wrap.appendChild(control);
  } else {
    wrap.appendChild(el('div', { class: 'mw-affix' },
      prefix === null ? null : el('span', { class: 'mw-affix__prefix', 'aria-hidden': 'true' }, prefix),
      control,
      suffix === null ? null : el('span', { class: 'mw-affix__suffix' }, suffix)));
  }
  if (hint) {
    const hintNode = el('p', { class: 'field__hint', id: `${id}-hint` }, hint);
    linkDescription(control, hintNode.id, true);
    wrap.appendChild(hintNode);
  }
  const error = el('p', { class: 'field__error', role: 'alert', hidden: true, id: `${id}-error` });
  wrap.appendChild(error);
  return { wrap, control, error, labelNode };
}

export function stepHeader(stepNumber, title, lead) {
  return el('header', { class: 'mw-step__head' },
    el('span', { class: 'kicker' }, `Paso ${stepNumber} de ${WIZARD_STEP_COUNT}`),
    el('h2', { class: 'mw-step__title', tabindex: '-1', 'data-mw-step-title': '' }, title),
    el('p', { class: 'mw-step__lead' }, lead));
}

export function section(title, hint, ...children) {
  return el('section', { class: 'mw-section' },
    el('div', { class: 'mw-section__head' },
      el('h3', { class: 'mw-section__title' }, title),
      hint ? el('p', { class: 'mw-section__hint' }, hint) : null),
    ...children);
}
