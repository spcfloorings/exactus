// Dialog for creating a measurement: asks for the measurement type (mode:
// Notas y Cálculo / Plano + Cálculos) with its description. The chosen type
// is fixed on creation and cannot be changed afterwards.

import { el } from '../core/dom.js';
import { openModal, closeModal } from './modal.js';
import { button } from './components.js';
import {
  MEASUREMENT_MODES,
  MODE_DESCRIPTIONS,
  MODE_LABELS,
  defaultMeasurementTitle,
} from '../core/model.js';

function buildModeChoices({ name, selected }) {
  const list = el('div', { class: 'choice-list', role: 'radiogroup', 'aria-label': 'Tipo de medición' });
  const inputs = [];
  MEASUREMENT_MODES.forEach((mode) => {
    const inputId = `mode-${name}-${mode}`;
    const input = el('input', { type: 'radio', id: inputId, name, value: mode });
    input.checked = mode === selected;
    inputs.push(input);
    list.appendChild(el('label', { class: 'choice', for: inputId },
      input,
      el('span', { class: 'choice__control', 'aria-hidden': 'true' }),
      el('span', { class: 'choice__body' },
        el('span', { class: 'choice__title' }, MODE_LABELS[mode]),
        el('span', { class: 'choice__text' }, MODE_DESCRIPTIONS[mode]))));
  });
  return {
    node: list,
    getValue: () => {
      const checked = inputs.find((item) => item.checked);
      return checked ? checked.value : null;
    },
    onChange: (handler) => {
      inputs.forEach((item) => {
        item.addEventListener('change', () => {
          if (item.checked) handler(item.value);
        });
      });
    },
  };
}

function createErrorLine() {
  const node = el('p', { class: 'field__error', role: 'alert', hidden: true });
  return {
    node,
    show(text) {
      node.textContent = text || '';
      node.hidden = !text;
    },
  };
}

// Resolves true when a measurement was created through onSubmit({ mode, title }).
export function openCreateMeasurementDialog({ onSubmit }) {
  return new Promise((resolve) => {
    let settled = false;
    let busy = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const titleId = `measurement-title-${Date.now().toString(36)}`;
    const titleInput = el('input', {
      id: titleId,
      type: 'text',
      class: 'input',
      placeholder: 'Ej. Plano — Cocina',
      maxlength: 120,
      autocomplete: 'off',
    });
    const hint = el('p', { class: 'field__hint' });
    const updateHint = (mode) => {
      hint.textContent = `Si lo dejas vacío se usará «${defaultMeasurementTitle(mode)}».`;
    };
    const choices = buildModeChoices({ name: 'new-measurement-mode', selected: 'measured' });
    updateHint('measured');
    choices.onChange(updateHint);
    const error = createErrorLine();

    const body = el('div', { class: 'dialog-form' },
      el('div', { class: 'field' },
        el('label', { class: 'field__label', for: titleId }, 'Título (opcional)'),
        titleInput,
        hint),
      el('div', { class: 'field' },
        el('span', { class: 'field__label' }, 'Tipo de medición'),
        choices.node),
      el('p', { class: 'dialog-note' }, 'El tipo queda fijado al crear la medición y no se podrá cambiar después.'),
      error.node);

    const cancelBtn = button({ label: 'Cancelar', variant: 'secondary', onClick: () => closeModal() });
    const createBtn = button({ label: 'Crear medición', variant: 'primary', onClick: () => { handleSubmit(); } });

    async function handleSubmit() {
      if (busy) return;
      busy = true;
      createBtn.disabled = true;
      cancelBtn.disabled = true;
      error.show('');
      try {
        const mode = choices.getValue();
        if (!MEASUREMENT_MODES.includes(mode)) {
          throw new Error('Elige el tipo de medición antes de crearla.');
        }
        const title = titleInput.value.trim() || defaultMeasurementTitle(mode);
        await onSubmit({ mode, title });
        busy = false;
        finish(true);
        closeModal();
      } catch (err) {
        busy = false;
        createBtn.disabled = false;
        cancelBtn.disabled = false;
        error.show(err && err.message ? err.message : 'No se pudo crear la medición.');
      }
    }

    const modal = openModal({
      title: 'Nueva medición',
      body,
      actions: [cancelBtn, createBtn],
      size: 'md',
      initialFocus: titleInput,
      onClose: () => finish(false),
    });
    modal.dialog.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.target !== titleInput) return;
      event.preventDefault();
      handleSubmit();
    });
  });
}
