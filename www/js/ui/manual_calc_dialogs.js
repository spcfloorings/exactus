// Full-screen dialog for creating / editing one manual calculation of a
// "Notas y Cálculo" note: Nombre * (required, prefilled with "Medida N" on
// create or the current name on edit; the only input that can open the tablet
// keyboard), optional Rol selector (General + roles of the global registry)
// followed by the on-screen field calculator (buttons only) that produces the
// calculation total with its magnitude (length, area, volume, count/Unidad or
// weight). Aceptar / Cancelar sit side by side below the result.
//
// openManualCalcDialog(...) returns a Promise that resolves with
// { name, kind, total, role } on Aceptar or null on cancel.

import { el } from '../core/dom.js';
import { getRoles } from '../core/roles.js';
import {
  MANUAL_CALC_NAME_MAX,
  defaultManualCalcName,
  normalizeManualCalc,
} from '../calc/manual_calcs.js';
import { formField, setFieldError } from './components.js';
import { createFieldCalculatorUI } from './field_calculator_ui.js';
import { closeModal, openModal } from './modal.js';

const NAME_ERROR = 'Escribe un nombre para el cálculo.';

export function openManualCalcDialog({
  mode = 'create',
  initial = null,
  defaultIndex = 1,
  unitSystem,
  existingNames = [],
} = {}) {
  const normalizedInitial = (mode === 'edit' && initial) ? normalizeManualCalc(initial) : null;
  const isEdit = Boolean(normalizedInitial);

  return new Promise((resolve) => {
    let settled = false;
    function finish(value) {
      if (settled) return;
      settled = true;
      resolve(value);
    }

    const idBase = `manual-calc-${Date.now().toString(36)}`;
    const initialName = isEdit ? normalizedInitial.name : defaultManualCalcName(defaultIndex);
    const nameInput = el('input', {
      id: `${idBase}-name`,
      type: 'text',
      class: 'input',
      maxlength: String(MANUAL_CALC_NAME_MAX),
      autocomplete: 'off',
      placeholder: defaultManualCalcName(defaultIndex),
      value: initialName,
      'aria-required': 'true',
    });
    const nameField = formField({
      label: 'Nombre *',
      control: nameInput,
      hint: 'Obligatorio; puedes cambiarlo antes de aceptar.',
      full: true,
    });

    nameInput.addEventListener('input', () => {
      setFieldError(nameField, '');
    });

    const roles = getRoles();
    const initialRole = isEdit ? normalizedInitial.role || '' : '';
    const roleSelect = el('select', { id: `${idBase}-role`, class: 'select' },
      el('option', { value: '' }, 'General'),
      roles.map((role) => el('option', { value: role.id }, role.label)));
    roleSelect.dataset.manualRoleSelect = '';
    roleSelect.value = roles.some((role) => role.id === initialRole) ? initialRole : '';
    const roleField = formField({
      label: 'Rol',
      control: roleSelect,
      hint: 'Opcional: superficie a la que corresponde este cálculo manual. General no filtra los materiales por rol.',
      full: true,
    });

    let calculator = null;

    function handleSubmit() {
      if (!calculator) return;
      const name = nameInput.value.trim();
      let nameOk = true;
      if (!name) {
        setFieldError(nameField, NAME_ERROR);
        nameOk = false;
      } else {
        setFieldError(nameField, '');
      }
      const total = calculator.validate();
      if (!total.ok || !nameOk) {
        if (!nameOk) nameInput.focus();
        else calculator.focus();
        return;
      }
      finish({ name, kind: total.kind, total: total.value, role: roleSelect.value });
      closeModal();
    }

    calculator = createFieldCalculatorUI({
      unitSystem,
      initial: isEdit ? { kind: normalizedInitial.kind, total: normalizedInitial.total } : null,
      showActions: true,
      onAccept: () => handleSubmit(),
      onCancel: () => closeModal(),
    });
    calculator.acceptButton.dataset.manualCalcAccept = 'true';
    calculator.cancelButton.dataset.manualCalcCancel = 'true';

    const body = el('div', {
      class: 'dialog-form manual-calc-form manual-calc-form--fullscreen',
      'data-manual-calc-form': isEdit ? 'edit' : 'create',
    },
    nameField.wrap,
    roleField.wrap,
    calculator.element,
    el('p', { class: 'dialog-note' },
      'Elige la unidad o magnitud con los botones (Pie, Pulgada, Pie², Pulgada², Pie³, Pulgada³ y Unidad; con «2nd»: Yarda², Yarda³, Galón, Litro, Pie tablar, Libra, Tonelada y Kilogramo; en proyectos métricos también Metro, Metro² y Metro³), escribe la medida o la operación con las teclas en pantalla y pulsa Aceptar para guardar el resultado como total del cálculo con su magnitud (longitud, área, volumen, unidad o peso).'));

    const modal = openModal({
      title: isEdit ? 'Editar cálculo manual' : 'Cálculo',
      body,
      actions: [],
      size: 'lg',
      fullscreen: true,
      // Focus the calculator panel (not the text input) so the tablet keyboard
      // stays closed until the user taps Nombre.
      initialFocus: calculator.element,
      onClose: () => finish(null),
    });
    modal.dialog.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      if (event.target !== nameInput) return;
      event.preventDefault();
      handleSubmit();
    });
  });
}
