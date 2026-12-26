// On-screen field calculator UI: reusable standalone widget and full-screen
// dialog. Pure DOM builder around core/field_calculator.js: large display
// (expression left, result right, formatted in the project unit system),
// inline error line, direct unit/magnitude buttons (Pie, Pulgada, Pie²,
// Pulgada², Pie³, Pulgada³, Unidad; plus Metro, Metro², Metro³ in metric
// projects) and big on-screen keys (type="button", never native inputs) so
// using the calculator never opens the tablet keyboard. There is no
// capture-unit selector: each unit button interprets the typed number in that
// unit and converts it to canonical ft / sq ft / cu ft / EA.
//
// createFieldCalculatorUI({ unitSystem, initial, onStateChange,
//   allowNonPositive, showActions, onAccept, onCancel, acceptLabel,
//   cancelLabel }) returns { element, getState, evaluate, evaluateTotal,
//   validate, clearError, setError, focus, render, handleKey, acceptButton,
//   cancelButton }.
// openFieldCalculator({ title, initialValue, kind, allowedKinds, unitSystem,
//   onAccept, note, acceptLabel, cancelLabel, allowZero, allowNegative }) is a
// standalone full-screen dialog with no dependency on manual calculations or
// Notas, ready to reuse for magnitude fields.
// `initial` / `initialValue` may carry { kind, total } (edit mode).

import { el } from '../core/dom.js';
import {
  CALCULATOR_MAGNITUDES,
  createFieldCalculatorState,
  evaluateExpression,
  evaluateTotal,
  expressionText,
  getCalculatorUnits,
  pressKey,
} from '../core/field_calculator.js';
import { button } from './components.js';
import { closeModal, openModal } from './modal.js';

function keyButton({ key, label, ariaLabel, className = '' }) {
  return el('button', {
    type: 'button',
    class: `fc-key ${className}`.trim(),
    'data-fc-key': key,
    'aria-label': ariaLabel || label,
  }, label);
}

export function createFieldCalculatorUI({
  unitSystem,
  initial = null,
  onStateChange = null,
  allowNonPositive = false,
  showActions = false,
  onAccept = null,
  onCancel = null,
  acceptLabel = 'Aceptar',
  cancelLabel = 'Cancelar',
} = {}) {
  let state = createFieldCalculatorState({ unitSystem, initial, allowNonPositive });
  let submitError = '';

  const expressionNode = el('div', {
    class: 'fc-display__expression',
    'data-fc-expression': '',
    'aria-label': 'Expresión',
  }, '0');
  const resultNode = el('div', {
    class: 'fc-display__result',
    'data-fc-result': '',
    'aria-label': 'Resultado',
    'aria-live': 'polite',
  }, '—');
  const display = el('div', { class: 'fc-display', 'data-fc-display': '' },
    el('div', { class: 'fc-display__zone fc-display__zone--expression' },
      el('span', { class: 'fc-display__label' }, 'Expresión'),
      expressionNode),
    el('div', { class: 'fc-display__zone fc-display__zone--result' },
      el('span', { class: 'fc-display__label' }, 'Resultado'),
      resultNode));

  const errorNode = el('p', {
    class: 'fc-error',
    'data-fc-error': '',
    role: 'alert',
    hidden: true,
  });

  // Direct unit/magnitude buttons (no capture-unit selector): family classes
  // carry the muted color of each magnitude (length / area / volume / count /
  // weight). The "2nd" key toggles the secondary unit set (Yarda², Yarda³,
  // Galón, Litro, Pie tablar, Libra, Tonelada, Kilogramo); using a secondary
  // unit automatically returns to the primary set.
  let secondActive = false;
  let unitButtons = [];
  const unitsRow = el('div', {
    class: 'fc-units',
    role: 'group',
    'aria-label': 'Unidades y magnitud',
    'data-fc-units': '',
  });
  const secondBtn = el('button', {
    type: 'button',
    class: 'fc-second',
    'data-fc-second': '',
    'aria-pressed': 'false',
    'aria-label': 'Segunda función (2nd)',
  }, '2nd');
  secondBtn.addEventListener('click', () => {
    secondActive = !secondActive;
    renderUnits();
  });

  function renderUnits() {
    const buttons = [];
    for (const unit of getCalculatorUnits(state.unitSystem, secondActive)) {
      const btn = el('button', {
        type: 'button',
        class: `fc-unit fc-unit--${unit.family}`,
        'data-fc-key': unit.key,
        'data-fc-family': unit.family,
        'data-fc-secondary': secondActive ? 'true' : 'false',
        'aria-label': unit.ariaLabel,
      }, unit.label);
      btn.addEventListener('click', () => {
        const fromSecondary = secondActive;
        handleKey(unit.key);
        if (fromSecondary) {
          secondActive = false;
          renderUnits();
        }
      });
      buttons.push(btn);
    }
    secondBtn.setAttribute('aria-pressed', secondActive ? 'true' : 'false');
    secondBtn.classList.toggle('fc-second--active', secondActive);
    unitsRow.replaceChildren(secondBtn, ...buttons);
    unitButtons = buttons;
  }
  renderUnits();

  // Function keys row: parentheses, fraction slash, clear and backspace.
  const auxKeys = [
    keyButton({ key: '(', label: '(', ariaLabel: 'Abrir paréntesis', className: 'fc-key--fn' }),
    keyButton({ key: ')', label: ')', ariaLabel: 'Cerrar paréntesis', className: 'fc-key--fn' }),
    keyButton({ key: 'fraction', label: '/', ariaLabel: 'Fracción (barra)', className: 'fc-key--fn' }),
    keyButton({ key: 'clear', label: 'C', ariaLabel: 'Limpiar', className: 'fc-key--fn' }),
    keyButton({ key: 'backspace', label: '⌫', ariaLabel: 'Borrar último carácter', className: 'fc-key--fn' }),
  ];

  // Numeric / operator grid (4 columns): rows 7-8-9-÷, 4-5-6-×, 1-2-3-−,
  // and 0-.-+ with the equals key in the last cell.
  const mainKeys = [
    { key: '7', label: '7', ariaLabel: 'Número 7', className: 'fc-key--digit' },
    { key: '8', label: '8', ariaLabel: 'Número 8', className: 'fc-key--digit' },
    { key: '9', label: '9', ariaLabel: 'Número 9', className: 'fc-key--digit' },
    { key: '÷', label: '÷', ariaLabel: 'Dividir', className: 'fc-key--op' },
    { key: '4', label: '4', ariaLabel: 'Número 4', className: 'fc-key--digit' },
    { key: '5', label: '5', ariaLabel: 'Número 5', className: 'fc-key--digit' },
    { key: '6', label: '6', ariaLabel: 'Número 6', className: 'fc-key--digit' },
    { key: '×', label: '×', ariaLabel: 'Multiplicar', className: 'fc-key--op' },
    { key: '1', label: '1', ariaLabel: 'Número 1', className: 'fc-key--digit' },
    { key: '2', label: '2', ariaLabel: 'Número 2', className: 'fc-key--digit' },
    { key: '3', label: '3', ariaLabel: 'Número 3', className: 'fc-key--digit' },
    { key: '−', label: '−', ariaLabel: 'Restar', className: 'fc-key--op' },
    { key: '0', label: '0', ariaLabel: 'Número 0', className: 'fc-key--digit' },
    { key: '.', label: '.', ariaLabel: 'Punto decimal', className: 'fc-key--digit' },
    { key: '+', label: '+', ariaLabel: 'Sumar', className: 'fc-key--op' },
    { key: 'equals', label: '=', ariaLabel: 'Calcular resultado', className: 'fc-key--equals' },
  ].map((item) => keyButton(item));

  const auxRow = el('div', {
    class: 'fc-keys__aux',
    role: 'group',
    'aria-label': 'Paréntesis, fracción y edición',
  }, auxKeys);
  const mainGrid = el('div', {
    class: 'fc-keys__main',
    role: 'group',
    'aria-label': 'Números y operaciones',
  }, mainKeys);

  // Optional action row directly below the result: Aceptar (primary) and
  // Cancelar (secondary) side by side.
  let actionsNode = null;
  let acceptBtn = null;
  let cancelBtn = null;
  if (showActions) {
    cancelBtn = button({
      label: cancelLabel,
      variant: 'secondary',
      className: 'fc-action fc-action--cancel',
      onClick: () => { if (typeof onCancel === 'function') onCancel(); },
    });
    cancelBtn.dataset.fcCancel = 'true';
    acceptBtn = button({
      label: acceptLabel,
      variant: 'primary',
      className: 'fc-action fc-action--accept',
      onClick: () => { if (typeof onAccept === 'function') onAccept(); },
    });
    acceptBtn.dataset.fcAccept = 'true';
    actionsNode = el('div', { class: 'fc-actions', 'data-fc-actions': '' }, cancelBtn, acceptBtn);
  }

  function render() {
    const result = evaluateExpression(state);
    const text = expressionText(state);
    expressionNode.textContent = text || '0';
    expressionNode.classList.toggle('fc-display__expression--empty', !text);
    resultNode.textContent = result.ok ? result.display : '—';
    resultNode.dataset.fcResultState = result.ok
      ? 'ok'
      : (!result.error || result.incomplete ? 'pending' : 'error');
    resultNode.dataset.fcResultKind = result.ok ? result.kind : '';
    let message = '';
    if (submitError) message = submitError;
    else if (!result.ok && result.error && !result.incomplete) message = result.error;
    errorNode.textContent = message;
    errorNode.hidden = !message;
  }

  function emit() {
    render();
    if (typeof onStateChange === 'function') onStateChange(state);
  }

  function handleKey(key) {
    submitError = '';
    state = pressKey(state, key);
    emit();
  }

  for (const buttonNode of [...auxKeys, ...mainKeys]) {
    buttonNode.addEventListener('click', () => {
      handleKey(buttonNode.dataset.fcKey);
    });
  }

  const children = [display, errorNode];
  if (actionsNode) children.push(actionsNode);
  children.push(unitsRow, el('div', { class: 'fc-keys' }, auxRow, mainGrid));

  const element = el('div', {
    class: 'fc',
    'data-field-calculator': '',
    role: 'group',
    'aria-label': 'Calculadora de campo',
    tabindex: '-1',
  }, ...children);

  function validateTotal() {
    const result = evaluateTotal(state);
    submitError = result.ok ? '' : (result.error || '');
    render();
    return result;
  }

  function focus() {
    if (typeof element.focus !== 'function') return;
    try {
      element.focus({ preventScroll: true });
    } catch (err) {
      element.focus();
    }
  }

  function clearError() {
    if (!submitError) return;
    submitError = '';
    render();
  }

  function setError(message) {
    submitError = message ? String(message) : '';
    render();
  }

  render();

  return {
    element,
    getState: () => state,
    evaluate: () => evaluateExpression(state),
    evaluateTotal: () => evaluateTotal(state),
    validate: validateTotal,
    clearError,
    setError,
    focus,
    render,
    handleKey,
    acceptButton: acceptBtn,
    cancelButton: cancelBtn,
    actions: actionsNode,
    get unitButtons() { return unitButtons; },
    secondButton: secondBtn,
  };
}

const KIND_LABELS = Object.freeze({
  length: 'Longitud',
  area: 'Área',
  volume: 'Volumen',
  count: 'Unidad',
  weight: 'Peso',
});

function resolveAllowedKinds(kind, allowedKinds) {
  if (Array.isArray(allowedKinds) && allowedKinds.length) {
    const list = allowedKinds.filter((id) => CALCULATOR_MAGNITUDES.includes(id));
    if (list.length) return list;
  }
  if (typeof kind === 'string' && CALCULATOR_MAGNITUDES.includes(kind)) return [kind];
  return [...CALCULATOR_MAGNITUDES];
}

function resolveInitial(initialValue, fallbackKind) {
  if (initialValue === null || initialValue === undefined) return null;
  if (typeof initialValue === 'number') {
    const value = initialValue;
    const kind = typeof fallbackKind === 'string' && CALCULATOR_MAGNITUDES.includes(fallbackKind)
      ? fallbackKind
      : 'length';
    return { kind, total: value };
  }
  if (typeof initialValue === 'object') {
    const raw = initialValue.total !== undefined ? initialValue.total : initialValue.value;
    const kind = typeof initialValue.kind === 'string' && CALCULATOR_MAGNITUDES.includes(initialValue.kind)
      ? initialValue.kind
      : fallbackKind;
    return { kind, total: Number(raw) };
  }
  return null;
}

// Reusable standalone full-screen field-calculator dialog (no dependency on
// manual calculations or Notas): resolves with { kind, value, total, display,
// expression } on Aceptar or null on cancel. `kind` / `allowedKinds` restrict
// the accepted magnitude (length, area, volume, count). The title shows the
// field name and the display starts from the current canonical value.
export function openFieldCalculator({
  title = 'Calculadora de campo',
  initialValue = null,
  kind = null,
  allowedKinds = null,
  unitSystem,
  onAccept = null,
  note = null,
  acceptLabel = 'Aceptar',
  cancelLabel = 'Cancelar',
  allowZero = false,
  allowNegative = false,
} = {}) {
  const allowed = resolveAllowedKinds(kind, allowedKinds);
  const fallbackKind = typeof kind === 'string' && allowed.includes(kind) ? kind : allowed[0];
  const initial = resolveInitial(initialValue, fallbackKind);
  const allowNonPositive = allowZero === true || allowNegative === true;
  return new Promise((resolve) => {
    let settled = false;
    let calculator = null;
    function finish(value) {
      if (settled) return;
      settled = true;
      resolve(value);
    }
    function rejectWith(message) {
      calculator.setError(message);
      calculator.focus();
    }
    function handleAccept() {
      let result;
      if (allowNonPositive) {
        result = calculator.evaluate();
        if (!result.ok) {
          rejectWith(result.error || 'Escribe una medida o expresión.');
          return;
        }
        if (!allowed.includes(result.kind)) {
          const labels = allowed.map((id) => KIND_LABELS[id] || id).join(', ');
          rejectWith(`El resultado debe ser de magnitud ${labels}.`);
          return;
        }
        if (!Number.isFinite(result.value)) {
          rejectWith('El resultado no es válido.');
          return;
        }
        if (!allowNegative && result.value < 0) {
          rejectWith('El resultado no puede ser negativo.');
          return;
        }
      } else {
        result = calculator.validate();
        if (!result.ok) {
          calculator.focus();
          return;
        }
        if (!allowed.includes(result.kind)) {
          const labels = allowed.map((id) => KIND_LABELS[id] || id).join(', ');
          calculator.setError(`El resultado debe ser de magnitud ${labels}.`);
          calculator.focus();
          return;
        }
      }
      const payload = {
        kind: result.kind,
        value: result.value,
        total: result.value,
        display: result.display,
        expression: result.expression,
      };
      if (typeof onAccept === 'function') onAccept(payload);
      finish(payload);
      closeModal();
    }

    calculator = createFieldCalculatorUI({
      unitSystem,
      initial,
      allowNonPositive,
      showActions: true,
      acceptLabel,
      cancelLabel,
      onAccept: () => handleAccept(),
      onCancel: () => closeModal(),
    });
    calculator.acceptButton.dataset.fieldCalcAccept = 'true';
    calculator.cancelButton.dataset.fieldCalcCancel = 'true';

    const body = el('div', {
      class: 'dialog-form field-calculator-dialog field-calculator-fullscreen',
      'data-field-calculator-dialog': '',
    },
    note ? el('p', { class: 'dialog-note' }, note) : null,
    calculator.element);

    openModal({
      title,
      body,
      actions: [],
      size: 'lg',
      fullscreen: true,
      initialFocus: calculator.element,
      stack: true,
      onClose: () => finish(null),
    });
  });
}
