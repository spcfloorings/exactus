// Centered modal dialog to edit the selected drawing element from the 2D
// editor ("Editar" in the selection contextual bar): name, surface role
// (Rol: Pared, Línea, Puerta/Ventana, Cota, Anotación or Rol de superficie
// Piso/Techo for closed spaces and rectangles, with labels from the global
// role registry), opening type, wall faces (Caras 1 / 2) and every numeric
// field supported by canvas/element_edit.js, shown and parsed in the active unit
// system. It reuses the shared field specs and option lists from
// ui/element_fields.js (same controls as the Inspector tab), openModal() for
// the centered overlay (focus trap, Escape/backdrop = Cancelar) and the
// editor's batch edit (one undoable commit + autosave). Validation errors are
// shown inline without closing; Guardar applies and closes, Cancelar and the
// top right "Cerrar" (X) discard. The editor owns the model; this module only
// builds DOM nodes and reads/writes through the host callbacks.

import { el } from '../core/dom.js';
import { elementRole, elementRoleLabel, surfaceRoleOptions } from '../core/roles.js';
import { formatLength, getUnitSystem, parseLength } from '../core/units.js';
import { applyFieldEdit } from '../canvas/element_edit.js';
import { button, formField, setFieldError } from './components.js';
import { createOptionGroup } from './element_option_group.js';
import { bindCalculatorField } from './field_calculator_field.js';
import {
  ELEMENT_NAME_REQUIRED,
  OPENING_TYPE_OPTIONS,
  WALL_FACES_HINT,
  WALL_FACE_OPTIONS,
  annotationDetails,
  elementKindLower,
  fieldSpecsFor,
  formatSpecValue,
  hasFacesControl,
  hasSurfaceControl,
  noteFor,
  pointsOf,
  surfaceOf,
  surfaceOptions,
  typeLabelFor,
  wallFacesOf,
} from './element_fields.js';
import { icon } from './icons.js';
import { closeModal, openModal } from './modal.js';

const INVALID_VALUE = 'Valor no válido.';
const GENERIC_ERROR = 'No se pudo aplicar el cambio.';

// host: { unitSystem, getSelectionInfo(), getSelectedElement(), getDrawing(),
//         applySelectionEdit({ name, fields }), flush() }
export function openElementEditDialog(host) {
  if (!host || typeof host.getSelectionInfo !== 'function') return null;
  const info = host.getSelectionInfo();
  const element = typeof host.getSelectedElement === 'function' ? host.getSelectedElement() : null;
  if (!info || !element) return null;

  const unitSystem = host.unitSystem;
  const example = getUnitSystem(unitSystem).example;
  const kindLabel = typeLabelFor(info);
  const originalName = typeof element.name === 'string' ? element.name : '';
  const originalNameTrimmed = originalName.trim();
  const displayName = originalNameTrimmed || kindLabel;
  const specs = fieldSpecsFor(info);
  const isOpening = info.kind === 'opening';
  const originalType = isOpening ? (info.type === 'window' ? 'window' : 'door') : null;
  let pendingType = originalType;
  // Wall faces (1 | 2) and surface (floor | ceiling) of rooms and rectangles.
  const isWall = hasFacesControl(info);
  const isSurface = hasSurfaceControl(info);
  const originalFaces = isWall ? wallFacesOf(element) : null;
  const originalSurface = isSurface ? surfaceOf(element) : null;
  const initialRole = elementRole(element, info.kind);
  let pendingFaces = originalFaces;
  let pendingSurface = originalSurface;
  let pendingRole = initialRole;
  let facesGroup = null;
  let surfaceGroup = null;
  let roleValueNode = null;
  let busy = false;

  const root = el('div', { class: 'element-edit' });

  // --- Name -------------------------------------------------------------------

  const nameInput = el('input', {
    type: 'text',
    id: 'element-edit-name',
    class: 'input',
    value: originalName,
    maxlength: 120,
    placeholder: kindLabel,
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const nameField = formField({ label: 'Nombre', control: nameInput });
  nameField.wrap.classList.add('field--full');
  nameInput.addEventListener('input', () => {
    if (!nameField.error.hidden) setFieldError(nameField, '');
  });
  root.appendChild(nameField.wrap);

  // --- Role (derived/read-only except the surface role Piso/Techo) ----------------
  const roleNode = initialRole
    ? el('p', { class: 'element-edit__info', 'data-element-role-row': '' },
      el('span', { class: 'element-edit__info-label' }, 'Rol'),
      el('strong', { class: 'inspector__stat-value', 'data-element-role': initialRole }, elementRoleLabel(initialRole) || '—'))
    : null;
  if (roleNode) {
    roleValueNode = roleNode.querySelector('[data-element-role]');
    root.appendChild(roleNode);
  }
  function syncRoleNode() {
    if (!roleNode || !roleValueNode) return;
    roleNode.dataset.elementRoleRow = pendingRole || '';
    roleValueNode.dataset.elementRole = pendingRole || '';
    roleValueNode.textContent = elementRoleLabel(pendingRole) || '—';
  }

  // --- Opening type (Puerta / Ventana) -------------------------------------------

  let typeButtons = null;
  let typeError = null;
  if (isOpening) {
    typeButtons = {};
    const group = el('div', {
      class: 'inspector__types',
      role: 'group',
      'aria-label': 'Tipo de vano',
    });
    for (const option of OPENING_TYPE_OPTIONS) {
      const node = el('button', {
        type: 'button',
        class: 'context-segment',
        'data-opening-type': option.type,
        'aria-pressed': pendingType === option.type ? 'true' : 'false',
        'data-tip': option.tip,
        on: { click: () => chooseType(option.type) },
      }, icon(option.icon, 18), el('span', { class: 'context-segment__label' }, option.label));
      typeButtons[option.type] = node;
      group.appendChild(node);
    }
    typeError = el('p', { class: 'field__error', role: 'alert', hidden: true });
    const wrap = el('div', { class: 'field field--full' },
      el('span', { class: 'field__label' }, 'Tipo de vano'),
      group,
      typeError);
    root.appendChild(wrap);
  }

  // --- Caras (paredes) y Superficie (espacios cerrados y rectángulos) --------------

  if (isWall) {
    facesGroup = createOptionGroup({
      label: 'Caras',
      hint: WALL_FACES_HINT,
      options: WALL_FACE_OPTIONS,
      value: originalFaces,
      attr: 'data-wall-faces',
      onChange: (next) => { pendingFaces = Number(next) === 2 ? 2 : 1; },
    });
    root.appendChild(facesGroup.wrap);
  }

  if (isSurface) {
    const options = surfaceOptions();
    const floorLabel = options[0] ? options[0].label : 'Piso';
    const ceilingLabel = options[1] ? options[1].label : 'Techo';
    surfaceGroup = createOptionGroup({
      label: 'Rol de superficie',
      hint: `Define el rol de superficie del espacio o rectángulo (${floorLabel} o ${ceilingLabel}).`,
      options,
      value: originalSurface,
      attr: 'data-surface-kind',
      onChange: (next) => {
        pendingSurface = next === 'ceiling' ? 'ceiling' : 'floor';
        pendingRole = pendingSurface;
        syncRoleNode();
      },
    });
    root.appendChild(surfaceGroup.wrap);
  }

  // --- Numeric fields (same specs as the Inspector tab) ---------------------------

  const entries = new Map();
  if (specs.length) {
    const grid = el('div', { class: 'element-edit__fields' });
    const initialForSpec = (entry) => {
      let ft = NaN;
      if (entry.accepted && entry.accepted.text === entry.input.value) ft = entry.accepted.ft;
      else {
        const parsed = parseLength(entry.input.value, unitSystem);
        if (parsed.ok) ft = parsed.ft;
      }
      if (!Number.isFinite(ft)) return null;
      if (ft === 0 && !(entry.spec.allowZero === true || entry.spec.allowNegative === true)) return null;
      if (ft < 0 && entry.spec.allowNegative !== true) return null;
      return { kind: 'length', total: ft };
    };
    for (const spec of specs) {
      const input = el('input', {
        type: 'text',
        id: `element-edit-${spec.key}`,
        class: 'input',
        value: formatSpecValue(spec, element, unitSystem),
        placeholder: example,
        autocomplete: 'off',
        spellcheck: 'false',
      });
      const field = formField({ label: spec.label, control: input, hint: spec.hint || null });
      const entry = { spec, field, input, accepted: null };
      bindCalculatorField({
        input,
        field,
        title: spec.label,
        unitSystem,
        getKinds: () => ['length'],
        getInitial: () => initialForSpec(entry),
        format: (payload) => formatLength(payload.total, unitSystem),
        allowZero: spec.allowZero === true,
        allowNegative: spec.allowNegative === true,
        onApplied: (payload, text) => { entry.accepted = { text, ft: payload.total }; },
      });
      input.addEventListener('input', () => {
        if (!field.error.hidden) setFieldError(field, '');
      });
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          handleSave();
        }
      });
      entries.set(spec.key, entry);
      grid.appendChild(field.wrap);
    }
    root.appendChild(grid);
  }

  // --- Informative rows (vertices of a closed space) and notes ---------------------

  if (info.kind === 'room') {
    root.appendChild(el('p', { class: 'element-edit__info' },
      el('span', { class: 'element-edit__info-label' }, 'Vértices'),
      el('strong', { class: 'inspector__stat-value' }, String(pointsOf(element).length))));
  }
  // Annotations (ink, highlighter, arrow, ellipse, dotted line, stamp): only
  // the name is editable; type and measurements are shown as read-only data.
  const details = annotationDetails(element, unitSystem);
  if (details.length) {
    root.appendChild(el('div', { class: 'element-edit__details' }, details.map((row) => el('p', { class: 'element-edit__info' },
      el('span', { class: 'element-edit__info-label' }, row.label),
      el('strong', { class: 'inspector__stat-value' }, row.value)))));
  }
  const noteText = noteFor(info);
  if (noteText) root.appendChild(el('p', { class: 'inspector__note' }, noteText));

  const generalError = el('p', { class: 'field__error', role: 'alert', hidden: true });
  root.appendChild(generalError);

  // --- Errors -----------------------------------------------------------------------

  function clearErrors() {
    setFieldError(nameField, '');
    for (const entry of entries.values()) setFieldError(entry.field, '');
    if (typeError) {
      typeError.hidden = true;
      typeError.textContent = '';
    }
    generalError.hidden = true;
    generalError.textContent = '';
  }

  function showTypeError(message) {
    if (!typeError) return;
    typeError.textContent = message;
    typeError.hidden = false;
  }

  function showGeneralError(message) {
    generalError.textContent = message;
    generalError.hidden = false;
  }

  // --- Opening type change ------------------------------------------------------------

  function syncTypeButtons() {
    if (!typeButtons) return;
    for (const option of OPENING_TYPE_OPTIONS) {
      typeButtons[option.type].setAttribute('aria-pressed', pendingType === option.type ? 'true' : 'false');
    }
  }

  // Validates the type change with the pure editor (element_edit.js), refreshes
  // the numeric inputs with the new type defaults and keeps auto-generated
  // opening names in step (custom names are respected).
  function chooseType(type) {
    if (!isOpening || !typeButtons || type === pendingType) return;
    if (typeError) {
      typeError.hidden = true;
      typeError.textContent = '';
    }
    const current = typeof host.getSelectedElement === 'function' ? host.getSelectedElement() : null;
    if (!current) return;
    const preview = applyFieldEdit(host.getDrawing(), 'opening', current, 'type', type);
    if (!preview || !preview.ok) {
      showTypeError((preview && preview.message) || GENERIC_ERROR);
      return;
    }
    pendingType = type;
    pendingRole = type;
    syncRoleNode();
    syncTypeButtons();
    for (const entry of entries.values()) {
      const text = formatSpecValue(entry.spec, preview.element, unitSystem);
      if (text) entry.input.value = text;
      entry.accepted = null;
      setFieldError(entry.field, '');
    }
    const nextName = typeof preview.element.name === 'string' ? preview.element.name : '';
    if (nameInput.value.trim() === originalNameTrimmed && nextName && nextName !== originalNameTrimmed) {
      nameInput.value = nextName;
      setFieldError(nameField, '');
    }
  }

  // --- Save -------------------------------------------------------------------------------

  function handleSave() {
    if (busy) return;
    clearErrors();
    let firstInvalid = null;

    const nameValue = nameInput.value.trim();
    if (!nameValue) {
      setFieldError(nameField, ELEMENT_NAME_REQUIRED);
      firstInvalid = nameInput;
    }

    const fields = [];
    if (isOpening && pendingType && pendingType !== originalType) {
      fields.push({ field: 'type', value: pendingType });
    }
    if (isWall && pendingFaces !== originalFaces) {
      fields.push({ field: 'faces', value: pendingFaces });
    }
    if (isSurface && pendingSurface !== originalSurface) {
      fields.push({ field: 'surface', value: pendingSurface });
    }
    const latest = typeof host.getSelectedElement === 'function' ? host.getSelectedElement() : null;
    if (!latest) {
      showGeneralError('El elemento ya no está disponible.');
      return;
    }
    for (const entry of entries.values()) {
      const parsed = entry.accepted && entry.accepted.text === entry.input.value
        ? { ok: true, ft: entry.accepted.ft }
        : parseLength(entry.input.value, unitSystem);
      if (!parsed.ok) {
        setFieldError(entry.field, parsed.error || INVALID_VALUE);
        firstInvalid = firstInvalid || entry.input;
        continue;
      }
      const currentValue = pendingType === originalType ? entry.spec.get(latest) : NaN;
      if (Number.isFinite(currentValue) && Math.abs(currentValue - parsed.ft) < 1e-6) continue;
      fields.push({ field: entry.spec.key, value: parsed.ft });
    }
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    const result = host.applySelectionEdit({ name: nameValue, fields });
    if (!result || !result.ok) {
      const failedField = result && result.field;
      const message = (result && result.message) || GENERIC_ERROR;
      if (failedField && failedField !== 'type' && entries.has(failedField)) {
        const entry = entries.get(failedField);
        setFieldError(entry.field, message);
        entry.input.focus();
      } else if (failedField === 'name') {
        setFieldError(nameField, message);
        nameInput.focus();
      } else if (failedField === 'type') {
        showTypeError(message);
      } else if (failedField === 'faces' && facesGroup) {
        pendingFaces = originalFaces;
        facesGroup.sync(originalFaces);
        showGeneralError(message);
      } else if (failedField === 'surface' && surfaceGroup) {
        pendingSurface = originalSurface;
        surfaceGroup.sync(originalSurface);
        showGeneralError(message);
      } else {
        showGeneralError(message);
      }
      return;
    }

    busy = true;
    // Persist right away (autosave queue) so a reload after Guardar keeps the edit.
    if (typeof host.flush === 'function') {
      const pending = host.flush();
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    }
    closeModal();
  }

  // --- Actions & modal ---------------------------------------------------------------------

  const cancelBtn = button({ label: 'Cancelar', variant: 'secondary', onClick: () => closeModal() });
  const saveBtn = button({ label: 'Guardar', variant: 'primary', onClick: () => handleSave() });

  openModal({
    title: `Editar ${elementKindLower(info)} · ${displayName}`,
    size: 'md',
    body: root,
    actions: [cancelBtn, saveBtn],
    initialFocus: nameInput,
    showClose: true,
    closeLabel: 'Cerrar',
    closeTip: 'Cerrar — descarta los cambios y cierra el diálogo.',
  });

  nameInput.select();
  return { save: handleSave };
}
