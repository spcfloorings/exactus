// Step 2 of the "Nuevo material" wizard — "Datos y empaque": builds the form
// DOM and keeps the draft state in sync while the user types. Validation is
// pure (material_wizard_model.js); this module only displays the returned
// errors inline in Spanish and rebuilds the form when the framing flag, the
// magnitudes or the calculation mode change (the draft values live in
// `state`, so nothing is lost). Order of the sections:
//   1. Identificación (standard/generic notice, Nombre *, Marca, Descripción)
//   2. Compra y empaque (unidad de compra; "Madera de estructura (sin cálculo
//      automático)" checkbox; multi-selection of magnitudes; packaging fields
//      of the mode with SF/LF/ft/units adornments)
//   3. Modo de cálculo (cards with live Spanish formulas; hidden for framing)
//   4. Superficies donde se usa (optional role checkboxes for Piso/Pared/
//      Techo/Línea and custom registry roles; empty = General; hidden for
//      framing)
//   5. Merma (%) and Costo habitual (fixed "$" prefix, USD, 0.00 or empty;
//      merma hidden for framing)
// The state object is shared with ui/material_wizard.js and has the draft
// shape documented in data/material_wizard_model.js.

import { el } from '../core/dom.js';
import { DEFAULT_UNIT_SYSTEM } from '../core/units.js';
import { MAX_UNIT_PRICE, roundMoney } from '../calc/costs.js';
import {
  AUTO_MATERIAL_MODES,
  CALC_MAGNITUDE_IDS,
  FRAMING_APPROX_NOTE,
  MATERIAL_BRAND_MAX,
  MATERIAL_DESCRIPTION_MAX,
  MATERIAL_MAGNITUDES,
  MATERIAL_NAME_MAX,
  MATERIAL_UNIT_MAX,
  modeLabel,
  modeMagnitudeIssue,
  parsePlainNumber,
  validModesForMagnitudes,
  yieldLabel,
} from '../data/material_presets.js';
import { yieldUnitHint } from '../data/material_yield.js';
import {
  COMMON_UNITS,
  CUSTOM_UNIT,
  WIZARD_STEPS,
  availableMagnitudes,
  coverageMagnitudeFor,
  coverageSummary,
  formulaForDraft,
  paramCalculatorKind,
  paramSpecs,
  resolveUnit,
} from '../data/material_wizard_model.js';
import { badge, setFieldError } from './components.js';
import { createRolesField, rolesHint } from './material_roles_field.js';
import { bindCalculatorField, formatCanonicalPlain } from './field_calculator_field.js';
import { icon } from './icons.js';
import { section, stepHeader, wizardField } from './material_wizard_fields.js';

export function createWizardStep2({ state, mount, unitSystem = DEFAULT_UNIT_SYSTEM }) {
  let current = null;

  function sync() {
    if (!current) return;
    const c = current;
    state.name = c.nameInput.value;
    state.brand = c.brandInput.value;
    state.description = c.descriptionInput.value;
    state.unitChoice = c.unitSelect.value === CUSTOM_UNIT
      ? CUSTOM_UNIT
      : (COMMON_UNITS.includes(c.unitSelect.value) ? c.unitSelect.value : state.unitChoice);
    state.customUnit = c.customInput.value;
    state.framing = c.framingInput.checked === true;
    state.magnitudes = Array.from(c.root.querySelectorAll('input[name="mw-magnitude"]:checked'))
      .map((input) => input.value);
    for (const [stateKey, input] of c.paramInputs) state.params[stateKey] = input.value;
    if (c.roundingSelect) state.params.paintRounding = c.roundingSelect.value === 'gallon' ? 'gallon' : 'half_gallon';
    if (c.mermaInput) state.merma = c.mermaInput.value;
    state.price = c.priceInput.value;
    state.roles = c.selectedRoles();
  }

  function clearErrors() {
    if (!current) return;
    const c = current;
    for (const field of Object.values(c.fields)) {
      if (field && field.error) setFieldError(field, '');
    }
    for (const field of c.paramFields.values()) setFieldError(field, '');
    if (c.modeErrorNode) {
      c.modeErrorNode.hidden = true;
      c.modeErrorNode.textContent = '';
    }
    if (c.magnitudesError) {
      c.magnitudesError.hidden = true;
      c.magnitudesError.textContent = '';
    }
    if (c.rolesField) c.rolesField.clearError();
  }

  function showErrors(errors = {}) {
    if (!current) return;
    const c = current;
    clearErrors();
    let firstControl = null;
    const mark = (field, key) => {
      if (!field) return;
      const message = errors[key] || '';
      setFieldError(field, message);
      if (message && !firstControl) firstControl = field.control || null;
    };
    mark(c.fields.name, 'name');
    mark(c.fields.brand, 'brand');
    mark(c.fields.description, 'description');
    if (state.unitChoice === CUSTOM_UNIT) mark(c.fields.unitCustom, 'unit');
    else mark(c.fields.unit, 'unit');
    if (errors.magnitudes && c.magnitudesError) {
      c.magnitudesError.textContent = errors.magnitudes;
      c.magnitudesError.hidden = false;
      if (!firstControl) firstControl = c.root.querySelector('input[name="mw-magnitude"]');
    }
    if (errors.mode && c.modeErrorNode) {
      c.modeErrorNode.textContent = errors.mode;
      c.modeErrorNode.hidden = false;
      if (!firstControl) firstControl = c.root.querySelector('input[name="mw-mode"]');
    }
    for (const [key, field] of c.paramFields) mark(field, key);
    mark(c.fields.merma, 'mermaPct');
    mark(c.fields.price, 'unitPrice');
    if (errors.roles && c.rolesField) {
      c.rolesField.showError(errors.roles);
      if (!firstControl) firstControl = c.rolesField.inputs.values().next().value || null;
    }
    if (firstControl && typeof firstControl.focus === 'function') {
      if (typeof firstControl.scrollIntoView === 'function') firstControl.scrollIntoView({ block: 'center' });
      firstControl.focus({ preventScroll: true });
    }
  }

  // Keeps the mode coherent with the selected magnitudes (roles are
  // independent of magnitude/mode and stay as selected).
  function adjustMode(preferredMode = null) {
    const available = validModesForMagnitudes(state.magnitudes);
    if (preferredMode && available.includes(preferredMode)) state.mode = preferredMode;
    else if (!available.includes(state.mode)) state.mode = available[0] || 'coverage';
  }

  // --- DOM -----------------------------------------------------------------------------

  function build({ focusSelector = null, preserveScroll = false } = {}) {
    const framing = state.framing === true;
    const magnitudes = Array.isArray(state.magnitudes) ? state.magnitudes : [];
    const mode = framing ? 'manual' : state.mode;
    const coverageMagnitude = coverageMagnitudeFor(magnitudes);
    const specs = paramSpecs(mode, coverageMagnitude);
    const fields = {};
    const paramFields = new Map();
    const paramInputs = new Map();
    const formulaNodes = new Map();
    const ctx = {
      fields,
      paramFields,
      paramInputs,
      formulaNodes,
      roundingSelect: null,
      coverageField: null,
      sheetResult: null,
      modeErrorNode: null,
      magnitudesError: null,
      rolesField: null,
      framingInput: null,
      mermaInput: null,
      priceInput: null,
      selectedRoles: () => [],
    };

    const clearOn = (field) => () => setFieldError(field, '');

    // --- 1. Identity ---
    const notice = el('p', { class: 'mw-notice', role: 'note' },
      el('span', { class: 'mw-notice__icon', 'aria-hidden': 'true' }, icon('info', 18)),
      el('span', {}, 'Estás creando un material estándar (genérico), no de una marca específica. Puedes indicar la marca si lo deseas.'));

    const nameInput = el('input', {
      id: 'mw-name', type: 'text', class: 'input', maxlength: String(MATERIAL_NAME_MAX),
      autocomplete: 'off', placeholder: 'Ej. Baseboard MDF 5-1/4 in x 10 ft', value: state.name,
      'aria-required': 'true',
    });
    fields.name = wizardField({
      id: 'mw-name', label: 'Nombre *', control: nameInput,
      hint: 'Nombre en inglés o general, como los materiales de la lista (ej. Baseboard MDF, Interior Latex Paint).',
    });
    nameInput.addEventListener('input', () => { state.name = nameInput.value; clearOn(fields.name)(); });

    const brandInput = el('input', {
      id: 'mw-brand', type: 'text', class: 'input', maxlength: String(MATERIAL_BRAND_MAX),
      autocomplete: 'off', placeholder: 'Opcional (ej. 3M, Sherwin-Williams)', value: state.brand,
    });
    fields.brand = wizardField({
      id: 'mw-brand', label: 'Marca (opcional)', control: brandInput,
      hint: 'Si existe, se muestra junto al nombre; no interviene en los cálculos.',
    });
    brandInput.addEventListener('input', () => { state.brand = brandInput.value; clearOn(fields.brand)(); });

    const descriptionInput = el('textarea', {
      id: 'mw-description', class: 'textarea mw-description', rows: '2',
      maxlength: String(MATERIAL_DESCRIPTION_MAX), placeholder: 'Opcional: uso, presentación o acabado…',
    }, state.description);
    fields.description = wizardField({
      id: 'mw-description', label: 'Descripción (opcional)', control: descriptionInput, full: true,
      hint: 'Opcional, corta.',
    });
    descriptionInput.addEventListener('input', () => { state.description = descriptionInput.value; clearOn(fields.description)(); });

    const identitySection = section('Identificación', null, notice,
      el('div', { class: 'mw-grid' }, fields.name.wrap, fields.brand.wrap, fields.description.wrap));

    // --- 2. Purchase unit, framing flag, magnitudes and packaging fields ---
    const unitValue = COMMON_UNITS.includes(state.unitChoice) || state.unitChoice === CUSTOM_UNIT
      ? state.unitChoice
      : CUSTOM_UNIT;
    const unitSelect = el('select', { id: 'mw-unit', class: 'select', value: unitValue },
      COMMON_UNITS.map((unit) => el('option', { value: unit }, unit)),
      el('option', { value: CUSTOM_UNIT }, 'Personalizado'));
    fields.unit = wizardField({
      id: 'mw-unit', label: '¿Cómo se compra habitualmente?', control: unitSelect,
      hint: 'Elige la presentación de compra. Si no está en la lista, elige «Personalizado».',
    });

    const customInput = el('input', {
      id: 'mw-unit-custom', type: 'text', class: 'input', maxlength: String(MATERIAL_UNIT_MAX),
      autocomplete: 'off', spellcheck: 'false', placeholder: 'Ej. Length, Bundle', value: state.customUnit,
    });
    fields.unitCustom = wizardField({
      id: 'mw-unit-custom', label: 'Unidad personalizada *', control: customInput,
      hint: 'Escribe el nombre de la unidad en la que la compras.',
    });
    fields.unitCustom.wrap.hidden = state.unitChoice !== CUSTOM_UNIT;

    const framingInput = el('input', { id: 'mw-framing', type: 'checkbox' });
    framingInput.checked = framing;
    const framingWrap = el('div', { class: 'field field--full' },
      el('label', { class: 'mat-check mw-framing', for: 'mw-framing' },
        framingInput,
        el('span', { class: 'mat-check__text' },
          el('span', { class: 'mat-check__title' }, 'Madera de estructura (receta manual)'),
          el('span', { class: 'mat-check__hint' }, 'Sin cálculo desde el dibujo: se usa en cálculos manuales de Notas y Cálculo con su rendimiento aproximado por área de pared (sq ft) o 1 EA por pieza en Unidad.'))),
      framing ? el('p', { class: 'approx-note mw-framing-note', 'data-mw-framing-note': '' }, FRAMING_APPROX_NOTE) : null);
    framingInput.addEventListener('change', () => {
      sync();
      if (framingInput.checked) {
        state.framing = true;
        state.magnitudes = ['area', 'count'];
        state.mode = 'manual';
        state.roles = [];
      } else {
        state.framing = false;
        const kept = state.magnitudes.filter((id) => CALC_MAGNITUDE_IDS.includes(id));
        state.magnitudes = kept.length ? kept : ['area'];
        adjustMode();
      }
      build({ focusSelector: '#mw-framing', preserveScroll: true });
    });
    ctx.framingInput = framingInput;

    const magnitudesError = el('p', {
      class: 'field__error', role: 'alert', hidden: true, id: 'mw-magnitudes-error',
    });
    ctx.magnitudesError = magnitudesError;
    const magnitudeOptions = availableMagnitudes(framing);
    const magnitudeGrid = el('div', { class: 'mw-magnitudes__grid' });
    for (const id of magnitudeOptions) {
      const info = MATERIAL_MAGNITUDES[id];
      const input = el('input', {
        id: `mw-magnitude-${id}`, type: 'checkbox', name: 'mw-magnitude', value: id,
      });
      input.checked = magnitudes.includes(id);
      input.addEventListener('change', () => {
        sync();
        adjustMode();
        build({ focusSelector: `#mw-magnitude-${id}`, preserveScroll: true });
      });
      magnitudeGrid.appendChild(el('label', { class: 'mat-check', 'data-mw-magnitude': id },
        input,
        el('span', { class: 'mat-check__text' },
          el('span', { class: 'mat-check__title' }, `${info.label} (${info.code})`),
          el('span', { class: 'mat-check__hint' }, `${info.name} · ${info.hint}`))));
    }
    const magnitudeGroup = el('div', {
      class: 'field field--full mw-magnitudes', role: 'group', 'aria-labelledby': 'mw-magnitudes-label',
      'aria-describedby': 'mw-magnitudes-hint',
    },
    el('span', { class: 'field__label', id: 'mw-magnitudes-label' }, 'Magnitudes'),
    magnitudeGrid,
    el('p', { class: 'field__hint', id: 'mw-magnitudes-hint' },
      framing
        ? 'Elige las magnitudes del material. El rendimiento se expresa en la magnitud medible que marques (Área, Longitud, Volumen, Unidad o Peso; en Unidad siempre es 1 EA por pieza).'
        : 'Área (SF), Longitud (LF), Volumen (CF), Unidad (EA) y Peso (LB) son las magnitudes que pueden cubrir los materiales automáticos; Hoja y Pintura solo admiten Área y el modo Rendimiento por unidad de compra usa una sola magnitud medible.'),
    magnitudesError);

    const coverageLabelText = () => yieldLabel(resolveUnit(state));

    function updateShopUnitUi() {
      if (ctx.coverageField) ctx.coverageField.labelNode.textContent = coverageLabelText();
      if (ctx.yieldField) ctx.yieldField.labelNode.textContent = yieldLabel(resolveUnit(state));
      refreshFormulas();
    }

    function refreshFormulas() {
      for (const [modeId, node] of formulaNodes) node.textContent = formulaForDraft(state, modeId);
      if (ctx.sheetResult) {
        ctx.sheetResult.textContent = coverageSummary(
          'sheet',
          { sheetWidth: state.params.sheetWidth, sheetHeight: state.params.sheetHeight },
          'area',
          resolveUnit(state),
        );
      }
    }

    unitSelect.addEventListener('change', () => {
      state.unitChoice = unitSelect.value === CUSTOM_UNIT
        ? CUSTOM_UNIT
        : (COMMON_UNITS.includes(unitSelect.value) ? unitSelect.value : COMMON_UNITS[0]);
      fields.unitCustom.wrap.hidden = state.unitChoice !== CUSTOM_UNIT;
      clearOn(fields.unit)();
      clearOn(fields.unitCustom)();
      updateShopUnitUi();
      if (state.unitChoice === CUSTOM_UNIT) customInput.focus();
    });
    customInput.addEventListener('input', () => {
      state.customUnit = customInput.value;
      clearOn(fields.unit)();
      clearOn(fields.unitCustom)();
      updateShopUnitUi();
    });
    ctx.updateShopUnitUi = updateShopUnitUi;
    ctx.refreshFormulas = refreshFormulas;

    const paramsGrid = el('div', { class: 'mw-grid mw-grid--params' });
    const paramsHost = el('div', { class: 'mw-params', 'data-mw-params': mode });
    for (const spec of specs) {
      const controlId = `mw-param-${spec.key}`;
      const rawInitial = state.params[spec.stateKey];
      const initial = rawInitial === undefined || rawInitial === null ? '' : String(rawInitial);
      if (spec.kind === 'enum') {
        const options = spec.options && spec.options.length ? spec.options : [];
        const validValue = options.some((option) => option.value === initial) ? initial : options[0].value;
        const select = el('select', { id: controlId, class: 'select', value: validValue },
          options.map((option) => el('option', { value: option.value }, option.label)));
        const field = wizardField({
          id: controlId, label: spec.label, control: select,
          hint: 'Presentación en la que se compra la pintura (Gallon o Pail).',
        });
        ctx.roundingSelect = select;
        select.addEventListener('change', () => {
          state.params[spec.stateKey] = select.value === 'gallon' ? 'gallon' : 'half_gallon';
          clearOn(field)();
          refreshFormulas();
        });
        paramFields.set(spec.key, field);
        paramsGrid.appendChild(field.wrap);
        continue;
      }
      const isYield = spec.kind === 'yield';
      const input = el('input', {
        id: controlId,
        type: 'text',
        class: 'input',
        autocomplete: 'off',
        spellcheck: 'false',
        value: initial,
        placeholder: isYield ? 'Opcional (se pide al usar)' : null,
        'aria-required': isYield ? null : 'true',
      });
      const hint = isYield
        ? yieldUnitHint(state.magnitudes)
        : (spec.key === 'coverageAmount'
          ? 'Cantidad que rinde una unidad de compra en la magnitud indicada (SF, LF, CF, EA o LB).'
          : null);
      const field = wizardField({
        id: controlId,
        label: (spec.key === 'coverageAmount' || isYield)
          ? yieldLabel(resolveUnit(state))
          : spec.label,
        control: input,
        suffix: spec.suffix || null,
        hint,
      });
      if (spec.key === 'coverageAmount') ctx.coverageField = field;
      if (isYield) ctx.yieldField = field;
      const calculatorKind = paramCalculatorKind(spec, coverageMagnitude);
      if (calculatorKind) {
        bindCalculatorField({
          input,
          field,
          title: (spec.key === 'coverageAmount' || isYield)
            ? () => yieldLabel(resolveUnit(state))
            : spec.label,
          unitSystem,
          getKinds: () => [paramCalculatorKind(spec, coverageMagnitudeFor(state.magnitudes)) || calculatorKind],
          getInitial: (kinds) => {
            const number = parsePlainNumber(input.value);
            if (!Number.isFinite(number) || !(number > 0)) return null;
            const kind = paramCalculatorKind(spec, coverageMagnitudeFor(state.magnitudes)) || kinds[0];
            return { kind, total: number };
          },
          format: (payload) => formatCanonicalPlain(payload.value),
          clearable: isYield,
        });
      }
      paramInputs.set(spec.stateKey, input);
      paramFields.set(spec.key, field);
      input.addEventListener('input', () => {
        state.params[spec.stateKey] = input.value;
        clearOn(field)();
        refreshFormulas();
      });
      paramsGrid.appendChild(field.wrap);
    }
    if (specs.length) paramsHost.appendChild(paramsGrid);
    if (mode === 'sheet') {
      ctx.sheetResult = el('p', { class: 'mw-formula-live', 'data-mw-sheet-result': '' });
      paramsHost.appendChild(ctx.sheetResult);
    }

    const purchaseSection = section('Compra y empaque',
      'Indica cómo se compra el material y las magnitudes que cubre. SF = pies cuadrados; LF = pies lineales; CF = pies cúbicos; LB = libras; EA = unidades.',
      el('div', { class: 'mw-grid' }, fields.unit.wrap, fields.unitCustom.wrap),
      framingWrap,
      magnitudeGroup,
      paramsHost);

    // --- 3. Calculation mode cards (only modes compatible with magnitudes) ---
    let modeSection = null;
    if (!framing) {
      const modeErrorNode = el('p', { class: 'field__error', role: 'alert', hidden: true, 'data-mw-error': 'mode' });
      ctx.modeErrorNode = modeErrorNode;
      const modeList = el('div', { class: 'choice-list', role: 'radiogroup', 'aria-label': 'Modo de cálculo' });
      const availableModes = validModesForMagnitudes(magnitudes);
      for (const modeId of availableModes) {
        const input = el('input', { type: 'radio', name: 'mw-mode', value: modeId });
        input.checked = mode === modeId;
        const recommendedHere = Boolean(
          state.recommended
          && state.recommended.mode === modeId
          && availableModes.includes(state.recommended.mode),
        );
        const formulaNode = el('span', { class: 'choice__text', 'data-mw-formula': modeId });
        formulaNode.textContent = formulaForDraft(state, modeId);
        formulaNodes.set(modeId, formulaNode);
        input.addEventListener('change', () => {
          if (!input.checked || state.mode === modeId) return;
          sync();
          state.mode = modeId;
          adjustMode(modeId);
          build({ focusSelector: 'input[name="mw-mode"]:checked', preserveScroll: true });
        });
        modeList.appendChild(el('label', { class: 'choice mw-mode', 'data-mw-mode': modeId },
          input,
          el('span', { class: 'choice__control', 'aria-hidden': 'true' }),
          el('span', { class: 'choice__body' },
            el('span', { class: 'choice__title' },
              el('span', { class: 'mw-mode__name' }, modeLabel(modeId)),
              recommendedHere ? badge({ label: 'Recomendado', tone: 'accent' }) : null),
            formulaNode)));
      }
      const unavailableModes = AUTO_MATERIAL_MODES.filter((modeId) => !availableModes.includes(modeId));
      const reasonsText = unavailableModes.length
        ? `No disponibles con estas magnitudes: ${unavailableModes.map((modeId) => `${modeLabel(modeId)} (${modeMagnitudeIssue(modeId, magnitudes)})`).join('; ')}.`
        : '';
      const modeReasonsNode = el('p', {
        class: 'field__hint mw-mode-reasons',
        'data-mw-mode-reasons': '',
      }, reasonsText);
      const modeHint = state.recommended && availableModes.includes(state.recommended.mode)
        ? `Según «${state.recommended.baseName}», se recomienda: ${modeLabel(state.recommended.mode)}. Solo se muestran los modos compatibles con las magnitudes elegidas.`
        : 'Solo se muestran los modos compatibles con las magnitudes elegidas. Cada opción muestra la fórmula con la que se calcula la cantidad de compra.';
      modeSection = section('Modo de cálculo', modeHint, modeList, modeReasonsNode, modeErrorNode);
    }

    // --- 4. Surface roles (optional; empty = General) ---
    let rolesSection = null;
    if (!framing) {
      const rolesField = createRolesField({
        idPrefix: 'mw-role',
        value: state.roles,
        attr: 'data-mw-role',
        errorAttr: 'data-mw-error',
        header: false,
        onChange: (selected) => {
          state.roles = selected;
        },
      });
      ctx.rolesField = rolesField;
      ctx.selectedRoles = () => rolesField.selectedRoles();
      rolesSection = section('Superficies donde se usa', rolesHint(), rolesField.node);
    }

    // --- 5. Waste (%) and habitual cost ($, USD only, 0.00) ---
    const mermaInput = framing ? null : el('input', {
      id: 'mw-merma', type: 'text', class: 'input', inputmode: 'decimal',
      autocomplete: 'off', spellcheck: 'false', placeholder: '0', value: state.merma,
    });
    if (!framing) {
      fields.merma = wizardField({
        id: 'mw-merma', label: 'Merma (%)', control: mermaInput, suffix: '%',
        hint: 'Porcentaje extra por cortes y desperdicio; 0 = sin merma. Déjalo vacío para 0.',
      });
      mermaInput.addEventListener('input', () => { state.merma = mermaInput.value; clearOn(fields.merma)(); });
    }

    const priceInput = el('input', {
      id: 'mw-price', type: 'text', class: 'input', inputmode: 'decimal',
      autocomplete: 'off', spellcheck: 'false', placeholder: '0.00', value: state.price,
    });
    fields.price = wizardField({
      id: 'mw-price', label: 'Costo habitual', control: priceInput, prefix: '$',
      hint: 'Déjalo vacío si aún no tienes precio; quedará «Sin cotizar». Solo dólares ($), con dos decimales (0.00).',
    });
    priceInput.addEventListener('input', () => { state.price = priceInput.value; clearOn(fields.price)(); });
    const formatPriceOnExit = () => {
      const text = priceInput.value.trim();
      if (!text) return;
      const number = parsePlainNumber(text);
      if (Number.isFinite(number) && number >= 0 && number <= MAX_UNIT_PRICE) {
        const formatted = roundMoney(number).toFixed(2);
        if (priceInput.value !== formatted) priceInput.value = formatted;
        state.price = formatted;
      }
    };
    priceInput.addEventListener('change', formatPriceOnExit);
    priceInput.addEventListener('blur', formatPriceOnExit);

    const costChildren = framing
      ? [fields.price.wrap]
      : [fields.merma.wrap, fields.price.wrap];
    const costSection = section(framing ? 'Costo habitual' : 'Merma y costo habitual',
      framing
        ? 'El costo es solo en dólares ($) y se muestra con dos decimales (0.00).'
        : 'La merma se suma al total antes de redondear la compra. El costo es solo en dólares ($) y se muestra con dos decimales (0.00).',
      el('div', { class: 'mw-grid' }, ...costChildren));

    ctx.root = el('div', { class: 'mw-step mw-step--form', 'data-mw-step': '2' },
      stepHeader(2, WIZARD_STEPS[1].title, 'Completa los datos del material y su empaque. Solo se guardará al final, en el paso 3.'),
      identitySection,
      purchaseSection,
      modeSection,
      rolesSection,
      costSection);
    ctx.nameInput = nameInput;
    ctx.brandInput = brandInput;
    ctx.descriptionInput = descriptionInput;
    ctx.unitSelect = unitSelect;
    ctx.customInput = customInput;
    ctx.mermaInput = mermaInput;
    ctx.priceInput = priceInput;

    current = ctx;
    mount(ctx.root, { focusSelector, preserveScroll });
    refreshFormulas();
  }

  build();
  return { sync, showErrors, clearErrors };
}
