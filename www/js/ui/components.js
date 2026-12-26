// Reusable UI builders shared by the screens (buttons, badges, cards,
// headers, meta lists, flashes, empty states, notices).

import { el } from '../core/dom.js';
import { icon } from './icons.js';

// Appends a node, string or nested array of them into a parent element.
export function fill(parent, content) {
  if (content === null || content === undefined || content === false || content === true) return parent;
  if (Array.isArray(content)) {
    for (const item of content) fill(parent, item);
    return parent;
  }
  if (content instanceof Node) parent.appendChild(content);
  else parent.appendChild(document.createTextNode(String(content)));
  return parent;
}

function buttonClasses({ variant, block, iconName, label, className }) {
  const classes = ['btn', `btn--${variant}`];
  if (block) classes.push('btn--block');
  if (iconName && !label) classes.push('btn--icon');
  if (className) classes.push(className);
  return classes.join(' ');
}

export function button({
  label = '',
  iconName = null,
  iconAfter = null,
  variant = 'secondary',
  onClick = null,
  type = 'button',
  disabled = false,
  title = null,
  ariaLabel = null,
  id = null,
  className = '',
  block = false,
}) {
  const node = el('button', {
    type,
    id,
    class: buttonClasses({ variant, block, iconName, label, className }),
    title,
    disabled,
    'aria-label': ariaLabel || (iconName && !label ? title : null),
    on: onClick ? { click: onClick } : null,
  });
  if (iconName) node.appendChild(icon(iconName, 20));
  if (label) node.appendChild(el('span', { class: 'btn__label' }, label));
  if (iconAfter) node.appendChild(icon(iconAfter, 18));
  return node;
}

export function linkButton({
  label = '',
  href,
  iconName = null,
  iconAfter = null,
  variant = 'primary',
  block = false,
  className = '',
  title = null,
  ariaLabel = null,
}) {
  const node = el('a', {
    href,
    class: buttonClasses({ variant, block, iconName, label, className }),
    title,
    'aria-label': ariaLabel || (iconName && !label ? title : null),
  });
  if (iconName) node.appendChild(icon(iconName, 20));
  if (label) node.appendChild(el('span', { class: 'btn__label' }, label));
  if (iconAfter) node.appendChild(icon(iconAfter, 18));
  return node;
}

export function badge({ label, tone = 'neutral', dot = false, title = null }) {
  const node = el('span', { class: `badge badge--${tone}`, title });
  if (dot) node.appendChild(el('span', { class: 'badge__dot', 'aria-hidden': 'true' }));
  node.appendChild(el('span', { class: 'badge__label' }, label));
  return node;
}

export function pageHeader({ kicker = null, title, subtitle = null, actions = [] }) {
  const titles = el('div', { class: 'screen__titles' });
  if (kicker) titles.appendChild(el('span', { class: 'kicker' }, kicker));
  titles.appendChild(el('h1', { class: 'screen__title' }, title));
  if (subtitle) titles.appendChild(el('p', { class: 'screen__subtitle' }, subtitle));

  const header = el('header', { class: 'screen__header' }, titles);
  const visibleActions = actions.filter(Boolean);
  if (visibleActions.length) header.appendChild(el('div', { class: 'screen__actions' }, visibleActions));
  return header;
}

export function card({
  title = null,
  subtitle = null,
  actions = [],
  flush = false,
  body = null,
  className = '',
}) {
  const classes = className ? `card ${className}` : 'card';
  const section = el('section', { class: classes });

  if (title) {
    const heading = el('div', { class: 'card__heading' },
      el('h2', { class: 'card__title' }, title),
      subtitle ? el('p', { class: 'card__subtitle' }, subtitle) : null);
    const header = el('header', { class: 'card__header' }, heading);
    const actionNodes = actions.filter(Boolean);
    if (actionNodes.length) header.appendChild(el('div', { class: 'card__actions' }, actionNodes));
    section.appendChild(header);
  }

  const bodyNode = el('div', { class: flush ? 'card__body card__body--flush' : 'card__body' });
  fill(bodyNode, body);
  section.appendChild(bodyNode);
  return section;
}

export function metaList(items, className = '') {
  const list = el('dl', { class: `meta-list ${className}`.trim() });
  for (const item of items) {
    const value = el('dd', { class: item.mono ? 'meta-list__value meta-list__value--mono' : 'meta-list__value' });
    fill(value, item.value);
    list.appendChild(el('div', {
      class: 'meta-list__item',
      dataset: item.key ? { metaKey: item.key } : null,
    },
    el('dt', { class: 'meta-list__label' }, item.label),
    value));
  }
  return list;
}

export function emptyState({ iconName = null, title, text = null, action = null }) {
  const box = el('div', { class: 'empty-state' });
  if (iconName) box.appendChild(el('span', { class: 'empty-state__icon' }, icon(iconName, 28)));
  box.appendChild(el('p', { class: 'empty-state__title' }, title));
  if (text) box.appendChild(el('p', { class: 'empty-state__text' }, text));
  if (action) box.appendChild(el('div', { class: 'empty-state__action' }, action));
  return box;
}

export function flash({ tone = 'error', title = null, text = '', role = null, action = null }) {
  const node = el('div', {
    class: `flash flash--${tone}`,
    role: role || (tone === 'error' ? 'alert' : 'status'),
  });
  if (title) node.appendChild(el('p', { class: 'flash__title' }, title));
  if (text) node.appendChild(el('p', { class: 'flash__text' }, text));
  if (action) node.appendChild(el('div', { class: 'flash__action' }, action));
  return node;
}

export function placeholderNote(text) {
  return el('p', { class: 'placeholder-note' }, icon('info', 18), el('span', {}, text));
}

// Token-safe aria-describedby helper so several helpers (hints, errors, tips)
// can reference the same control without overwriting each other.
export function linkDescription(control, id, linked) {
  if (!control || !id) return;
  const current = (control.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
  const next = current.filter((item) => item !== id);
  if (linked) next.push(id);
  if (next.length) control.setAttribute('aria-describedby', next.join(' '));
  else control.removeAttribute('aria-describedby');
}

// Labelled form field with a hidden-by-default inline error line.
// Returns { wrap, control, error } so screens can toggle validation messages.
// Hint and error nodes get ids derived from the control id so they can be
// referenced through aria-describedby.
export function formField({ label, control, hint = null, full = false }) {
  const id = control && control.id ? control.id : null;
  const wrap = el('div', { class: full ? 'field field--full' : 'field' });
  wrap.appendChild(el('label', { class: 'field__label', for: id || null }, label));
  wrap.appendChild(control);
  if (hint) {
    const hintNode = el('p', { class: 'field__hint' }, hint);
    if (id) {
      hintNode.id = `${id}-hint`;
      linkDescription(control, hintNode.id, true);
    }
    wrap.appendChild(hintNode);
  }
  const error = el('p', { class: 'field__error', role: 'alert', hidden: true });
  if (id) error.id = `${id}-error`;
  wrap.appendChild(error);
  return { wrap, control, error };
}

// Shows or clears the inline error of a formField() result.
export function setFieldError(field, message) {
  const text = message || '';
  const control = field && field.control;
  const errorNode = field && field.error;
  if (!control || !errorNode) return;
  errorNode.textContent = text;
  errorNode.hidden = !text;
  if (text) control.setAttribute('aria-invalid', 'true');
  else control.removeAttribute('aria-invalid');
  if (errorNode.id) linkDescription(control, errorNode.id, Boolean(text));
}

// Wraps an async click handler so the trigger button cannot fire twice while
// the task is running; the button is disabled meanwhile and restored after.
export function busyClick(task) {
  return async (event) => {
    const trigger = event && event.currentTarget ? event.currentTarget : null;
    if (trigger && trigger.disabled) return;
    if (trigger) trigger.disabled = true;
    try {
      await task(event);
    } finally {
      if (trigger && trigger.isConnected) trigger.disabled = false;
    }
  };
}
