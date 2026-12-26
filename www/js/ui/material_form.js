// Material forms (pure DOM builders; no persistence here):
//  - createPresetForm(): create/edit a global "Materiales de Exactus" preset;
//  - createLineMaterialForm(): customize one project line snapshot.
// Prices are always "$" (USD). Canonical config values are ft / sq ft / cu ft /
// lb (coats integer, factor and mermaPct plain numbers); the UI shows and
// parses dimensional values in the active unit system with core/units.js.

import { el } from '../core/dom.js';
import {
  CUFT_TO_M3,
  DEFAULT_UNIT_SYSTEM,
  formatArea,
  formatLength,
  formatWeightInputValue,
  getUnitSystem,
  parseArea,
  parseLength,
  parseWeightInput,
  sqftToM2,
  unitSystemExample,
} from '../core/units.js';
import {
  DEFAULT_CURRENCY,
  MAX_UNIT_PRICE,
  roundMoney,
} from '../calc/costs.js';
import { normalizeRoles } from '../core/roles.js';
import {
  AUTO_MATERIAL_MODES,
  FRAMING_APPROX_NOTE,
  MATERIAL_MODES,
  MATERIAL_MODE_LABELS,
  MATERIAL_MAGNITUDES,
  MATERIAL_MAGNITUDE_IDS,
  ROUNDING_LABELS,
  USABLE_MATERIAL_MAGNITUDE_IDS,
  calcKindOf,
  configFieldSpecs,
  defaultMaterialConfig,
  describeLineParams,
  describeLineParamsText,
  describeMaterialConfig,
  describePresetConfig,
  modeMagnitudeIssue,
  normalizeMaterialConfig,
  normalizeMaterialPreset,
  parsePlainNumber,
  validModesForMagnitudes,
  validateMaterialPreset,
  yieldLabel,
} from '../data/material_presets.js';
import { validateLineParams } from '../calc/materials.js';
import { formField, setFieldError } from './components.js';
import { bindCalculatorField, materialConfigKind } from './field_calculator_field.js';
import { createRolesField } from './material_roles_field.js';

const PRICE_EMPTY_ERROR = 'Escribe un precio válido (0 o mayor) o deja el campo vacío para «Sin cotizar».';
const PRICE_NEGATIVE_ERROR = 'El precio unitario debe ser mayor o igual que 0.';
const PRICE_TOO_BIG_ERROR = 'El precio unitario es demasiado grande.';
function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function trimNumber(value, decimals = 2) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  const factor = 10 ** decimals;
  const rounded = Math.round((number + Number.EPSILON) * factor) / factor;
  return String(rounded);
}
function formatAreaInputValue(canonicalSqft, unitSystem, decimals = 2) {
  const system = getUnitSystem(unitSystem);
  const number = system.id === 'm' ? sqftToM2(Number(canonicalSqft)) : Number(canonicalSqft);
  return trimNumber(number, decimals);
}

// Canonical cubic feet -> plain editable number in the project volume unit.
function formatVolumeInputValue(canonicalCuft, unitSystem, decimals = 2) {
  const system = getUnitSystem(unitSystem);
  const number = system.id === 'm' ? Number(canonicalCuft) * CUFT_TO_M3 : Number(canonicalCuft);
  return trimNumber(number, decimals);
}

// Parses a volume text (bare number in the project unit or explicit m³/cu ft)
// into canonical cubic feet. Used only by manual material lines (volume).
function parseVolumeInput(text, unitSystem) {
  let value = String(text === null || text === undefined ? '' : text).trim().toLowerCase();
  if (!value) return { ok: false };
  value = value.replace(/,/g, '.');
  const system = getUnitSystem(unitSystem);
  let mode = system.id === 'm' ? 'm3' : 'cuft';
  if (/(?:m³|m3|metros?\s+c[uú]bicos?)/i.test(value)) {
    mode = 'm3';
    value = value.replace(/(?:m³|m3|metros?\s+c[uú]bicos?)/ig, ' ').trim();
  } else if (/(?:cu\s*\.?\s*ft|cuft|ft³|ft3|pies?\s+c[uú]bicos?)/i.test(value)) {
    mode = 'cuft';
    value = value.replace(/(?:cu\s*\.?\s*ft|cuft|ft³|ft3|pies?\s+c[uú]bicos?)/ig, ' ').trim();
  }
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(value)) return { ok: false };
  const number = Number(value);
  if (!Number.isFinite(number)) return { ok: false };
  return { ok: true, cuft: mode === 'm3' ? number / CUFT_TO_M3 : number };
}

export const kindOfCalc = calcKindOf;
export { describeLineParams, describeLineParamsText, describeMaterialConfig, describePresetConfig };

// --- Shared config controls ---------------------------------------------------------
function formatSpecInitial(spec, value, unitSystem, coverageKind) {
  if (spec.kind === 'enum') return String(value);
  if (spec.kind === 'coverage') {
    // Manual recipe yieldAmount may be null ("definir al usar"): start empty.
    if (spec.key === 'yieldAmount'
      && (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)))) return '';
    const decimals = spec.precise === true ? 4 : 2;
    if (coverageKind === 'length') {
      return formatLength(Number(value), unitSystem, spec.precise ? { decimals: 4 } : {});
    }
    if (coverageKind === 'volume') return formatVolumeInputValue(value, unitSystem, decimals);
    if (coverageKind === 'weight') return formatWeightInputValue(value, unitSystem, decimals);
    if (coverageKind === 'count') return trimNumber(value, decimals);
    return formatAreaInputValue(value, unitSystem, decimals);
  }
  if (spec.kind === 'area') return formatAreaInputValue(value, unitSystem);
  if (spec.kind === 'length') return formatLength(Number(value), unitSystem);
  if (spec.kind === 'inches') return trimNumber(value, 2);
  if (spec.kind === 'integer') return String(Math.round(Number(value)));
  if (spec.kind === 'percent') return trimNumber(value, 4);
  return trimNumber(value, 4);
}
function coverageHint(unitSystem, coverageKind) {
  const system = getUnitSystem(unitSystem);
  if (coverageKind === 'length') return `Unidad: ${system.label.toLowerCase()} (ej. ${system.example}).`;
  if (coverageKind === 'volume') return `Unidad: ${system.id === 'm' ? 'm³' : 'cu ft'}.`;
  if (coverageKind === 'weight') return `Unidad: ${system.id === 'm' ? 'kg' : 'lb'}.`;
  if (coverageKind === 'count') return 'Unidad: EA (unidades que trae una compra).';
  return `Unidad: ${system.areaUnit}.`;
}
function specHint(spec, unitSystem, coverageKind) {
  if (spec.kind === 'coverage') {
    return `${spec.hint} ${coverageHint(unitSystem, coverageKind)}`;
  }
  if (spec.kind === 'area') return `${spec.hint} Unidad: ${getUnitSystem(unitSystem).areaUnit}.`;
  if (spec.kind === 'length') {
    const system = getUnitSystem(unitSystem);
    return `${spec.hint} Unidad: ${system.label.toLowerCase()} (ej. ${system.example}).`;
  }
  return spec.hint;
}

// Canonical value parsed from a coverage amount control for the given
// calculation magnitude: ft, sq ft, cu ft or plain EA.
function parseCoverageValue(text, unitSystem, coverageKind) {
  if (coverageKind === 'length') {
    const parsed = parseLength(text, unitSystem);
    return parsed.ok ? { ok: true, value: parsed.ft } : null;
  }
  if (coverageKind === 'volume') {
    const parsed = parseVolumeInput(text, unitSystem);
    return parsed.ok ? { ok: true, value: parsed.cuft } : null;
  }
  if (coverageKind === 'weight') {
    const parsed = parseWeightInput(text, unitSystem);
    return parsed.ok ? { ok: true, value: parsed.lb } : null;
  }
  if (coverageKind === 'count') {
    const number = parsePlainNumber(text);
    return Number.isFinite(number) && number > 0 ? { ok: true, value: number } : null;
  }
  const parsed = parseArea(text, unitSystem);
  return parsed.ok ? { ok: true, value: parsed.sqft } : null;
}
function parseSpecValue(spec, control, entry, unitSystem, coverageKind, required = false, unit = '') {
  const text = String(control.value === null || control.value === undefined ? '' : control.value).trim();
  const label = (spec.key === 'coverageAmount' || spec.key === 'yieldAmount') ? yieldLabel(unit) : spec.label;
  if (spec.kind === 'enum') return { ok: true, value: control.value };
  if (spec.kind === 'coverage' && spec.key === 'yieldAmount' && !text && required) {
    return { ok: false, error: `«${label}» debe ser mayor que cero.` };
  }
  if (spec.kind === 'coverage' && spec.key === 'yieldAmount' && !text) {
    return { ok: true, value: null };
  }
  if (entry.accepted
    && text === entry.accepted.text
    && entry.accepted.kind === materialConfigKind(spec, coverageKind)) {
    return { ok: true, value: entry.accepted.value };
  }
  if (text === entry.initialText) return { ok: true, value: entry.initialCanonical };
  if (spec.kind === 'coverage') {
    const parsed = parseCoverageValue(text, unitSystem, coverageKind);
    if (parsed) return parsed;
    if (coverageKind === 'length') {
      return { ok: false, error: `Escribe una longitud válida en «${label}» (ej. ${unitSystemExample(unitSystem)}).` };
    }
    if (coverageKind === 'volume') {
      return { ok: false, error: `Escribe un volumen válido en «${label}» (ej. 20).` };
    }
    if (coverageKind === 'weight') {
      return { ok: false, error: `Escribe un peso válido en «${label}» (ej. 50).` };
    }
    if (coverageKind === 'count') {
      return { ok: false, error: `Escribe una cantidad válida en «${label}» (ej. 25).` };
    }
    return { ok: false, error: `Escribe un área válida en «${label}» (ej. 20).` };
  }
  if (spec.kind === 'area') {
    const parsed = parseArea(text, unitSystem);
    return parsed.ok
      ? { ok: true, value: parsed.sqft }
      : { ok: false, error: `Escribe un área válida en «${label}» (ej. 20).` };
  }
  if (spec.kind === 'length') {
    const parsed = parseLength(text, unitSystem);
    return parsed.ok
      ? { ok: true, value: parsed.ft }
      : { ok: false, error: `Escribe una longitud válida en «${label}» (ej. ${unitSystemExample(unitSystem)}).` };
  }
  const number = parsePlainNumber(text);
  return Number.isFinite(number)
    ? { ok: true, value: number }
    : { ok: false, error: `Escribe un número válido en «${label}».` };
}

// Extra field of the manual recipe line form ("yieldAmount"): rendered with
// the same parsing/unit hints as coverageAmount (units of the calculation
// magnitude per purchase unit) and marked as required before saving. Count
// (Unidad) uses a fixed 1 EA per purchase unit and hides this field.
const MANUAL_YIELD_SPEC = Object.freeze({
  key: 'yieldAmount',
  label: yieldLabel(''),
  kind: 'coverage',
  precise: true,
  hint: 'Opcional; cuánto rinde cada unidad de compra (ft Longitud, sq ft Área, cu ft Volumen, lb Peso). Vacío = se pide al usar.',
});

// Builds the config inputs of a mode (params + merma + rounding when the mode
// is paint; other modes round up with ceil and show a read-only note).
function createConfigFieldSet({
  idPrefix,
  mode,
  config,
  unitSystem,
  getUnit = null,
  getCoverageKind,
  onChange,
  includeYield = false,
  requiredParams = null,
}) {
  const grid = el('div', { class: 'mat-form-grid' });
  const entries = new Map();
  const fields = new Map();
  // Manual recipe lines (notes) also expose the yield per purchase unit.
  const specs = mode === 'manual' && includeYield
    ? [MANUAL_YIELD_SPEC, ...configFieldSpecs(mode)]
    : configFieldSpecs(mode);
  const requiredSet = new Set(Array.isArray(requiredParams) ? requiredParams : []);
  const unitText = () => (typeof getUnit === 'function' ? getUnit() : '');
  const labelFor = (spec) => ((spec.key === 'coverageAmount' || spec.key === 'yieldAmount')
    ? yieldLabel(unitText())
    : spec.label);
  const initialCoverageKind = (() => {
    const kind = typeof getCoverageKind === 'function' ? getCoverageKind() : 'area';
    return kind === 'length' || kind === 'volume' || kind === 'count' || kind === 'weight' ? kind : 'area';
  })();
  function notify(key) {
    if (typeof onChange === 'function') onChange(key);
  }
  function clearField(key) {
    const field = fields.get(key);
    if (field) setFieldError(field, '');
  }
  function currentCoverageKind() {
    const kind = typeof getCoverageKind === 'function' ? getCoverageKind() : 'area';
    return kind === 'length' || kind === 'volume' || kind === 'count' || kind === 'weight' ? kind : 'area';
  }

  for (const spec of specs) {
    const id = `${idPrefix}-${spec.key}`;
    const canonical = config[spec.key];
    const initialText = formatSpecInitial(spec, canonical, unitSystem, initialCoverageKind).trim();
    const required = requiredSet.has(spec.key);
    let control;
    if (spec.kind === 'enum') {
      control = el('select', { id, class: 'select', value: String(canonical) },
        (spec.options || []).map((option) => el('option', { value: option.value }, option.label)));
    } else {
      control = el('input', {
        id,
        type: 'text',
        class: 'input',
        value: initialText,
        inputmode: 'decimal',
        autocomplete: 'off',
        spellcheck: 'false',
      });
    }
    if (required) control.setAttribute('aria-required', 'true');
    const field = formField({
      label: labelFor(spec),
      control,
      hint: specHint(spec, unitSystem, initialCoverageKind),
      full: spec.kind === 'enum',
    });
    const entry = { spec, control, field, initialText, initialCanonical: canonical, required, accepted: null };
    const handleEdit = () => {
      clearField(spec.key);
      notify(spec.key);
    };
    control.addEventListener('input', handleEdit);
    control.addEventListener('change', handleEdit);
    if (materialConfigKind(spec, currentCoverageKind())) {
      bindCalculatorField({
        input: control,
        field,
        title: () => labelFor(spec),
        unitSystem,
        getKinds: () => [materialConfigKind(spec, currentCoverageKind())],
        getInitial: () => {
          const kind = materialConfigKind(spec, currentCoverageKind());
          const parsed = parseSpecValue(spec, control, entry, unitSystem, currentCoverageKind(), false, unitText());
          if (!parsed || !parsed.ok) return null;
          const value = Number(parsed.value);
          return Number.isFinite(value) && value > 0 ? { kind, total: value } : null;
        },
        format: (payload) => formatSpecInitial(spec, payload.value, unitSystem, payload.kind),
        onApplied: (payload, text) => {
          entry.accepted = { text, value: payload.value, kind: payload.kind };
        },
        onCleared: () => { entry.accepted = null; },
        clearable: spec.key === 'yieldAmount' && !required,
      });
    }
    entries.set(spec.key, entry);
    fields.set(spec.key, field);
    grid.appendChild(field.wrap);
  }

  if (mode !== 'paint') {
    grid.appendChild(el('p', { class: 'mat-rounding-note' },
      `Redondeo de compra: ${ROUNDING_LABELS.ceil}.`));
  }
  function updateHints() {
    const kind = currentCoverageKind();
    for (const entry of entries.values()) {
      const labelNode = entry.field.wrap.querySelector('.field__label');
      if (labelNode) labelNode.textContent = labelFor(entry.spec);
    }
    const coverageEntry = entries.get('coverageAmount');
    if (coverageEntry) {
      const hintNode = coverageEntry.field.wrap.querySelector('.field__hint');
      if (hintNode) hintNode.textContent = specHint(coverageEntry.spec, unitSystem, kind);
    }
    const yieldEntry = entries.get('yieldAmount');
    if (yieldEntry) {
      const hintNode = yieldEntry.field.wrap.querySelector('.field__hint');
      if (hintNode) hintNode.textContent = `${MANUAL_YIELD_SPEC.hint} ${specHint(yieldEntry.spec, unitSystem, kind).replace(MANUAL_YIELD_SPEC.hint, '').trim()}`;
    }
  }
  function readConfig() {
    const raw = {};
    const errors = {};
    const coverageKind = currentCoverageKind();
    for (const [key, entry] of entries) {
      const parsed = parseSpecValue(entry.spec, entry.control, entry, unitSystem, coverageKind, entry.required, unitText());
      if (parsed.ok) raw[key] = parsed.value;
      else errors[key] = parsed.error;
    }
    if (mode !== 'paint') raw.rounding = 'ceil';
    return { raw, errors };
  }
  function showErrors(errors = {}) {
    let firstControl = null;
    for (const [key, field] of fields) {
      const message = errors && errors[key] ? errors[key] : '';
      setFieldError(field, message);
      if (message && !firstControl) firstControl = entries.get(key).control;
    }
    if (firstControl && typeof firstControl.focus === 'function') firstControl.focus();
    return Boolean(firstControl);
  }
  function clearErrors() {
    for (const field of fields.values()) setFieldError(field, '');
  }

  return { node: grid, readConfig, showErrors, clearErrors, updateHints };
}

// --- Global material preconfiguration form -------------------------------------------
export function createPresetForm({
  initial = null,
  unitSystem = DEFAULT_UNIT_SYSTEM,
  onChange = null,
} = {}) {
  const normalized = initial ? normalizeMaterialPreset(initial) : null;
  const draft = normalized || {
    id: null,
    name: '',
    brand: '',
    description: '',
    unit: 'caja',
    unitPrice: null,
    currency: DEFAULT_CURRENCY,
    hidden: false,
    framing: false,
    magnitudes: ['area'],
    roles: [],
    config: defaultMaterialConfig('coverage'),
  };
  let framing = draft.framing === true;
  let magnitudes = Array.isArray(draft.magnitudes) ? draft.magnitudes.slice() : ['area'];
  let mode = framing
    ? 'manual'
    : (AUTO_MATERIAL_MODES.includes(draft.config.mode) ? draft.config.mode : 'coverage');
  let config = draft.config;
  let roles = normalizeRoles(draft.roles);
  if (!framing) {
    const initialModes = validModesForMagnitudes(magnitudes);
    if (!initialModes.includes(mode)) {
      mode = initialModes[0] || 'factor';
      const mermaRaw = isObject(draft.config) ? Number(draft.config.mermaPct) : 0;
      config = { ...defaultMaterialConfig(mode), mermaPct: Number.isFinite(mermaRaw) && mermaRaw >= 0 ? mermaRaw : 0 };
    }
  }
  let configSet = null;
  let rolesField = null;

  const root = el('div', { class: 'preset-form mat-form' });
  function notify(key) {
    if (typeof onChange === 'function') onChange(key);
  }

  // Static fields (kept while the mode changes).
  const nameInput = el('input', {
    id: 'preset-name', type: 'text', class: 'input', maxlength: '80',
    autocomplete: 'off', placeholder: 'Ej. Piso cerámico 60 × 60', value: draft.name,
  });
  const nameField = formField({ label: 'Nombre', control: nameInput, full: true });
  nameInput.addEventListener('input', () => { setFieldError(nameField, ''); notify('name'); });

  const descriptionInput = el('textarea', {
    id: 'preset-description', class: 'textarea preset-form__description', rows: '2', maxlength: '300',
    placeholder: 'Opcional: uso recomendado, marca, presentación…',
  });
  descriptionInput.value = draft.description;
  const descriptionField = formField({ label: 'Descripción', control: descriptionInput, full: true });
  descriptionInput.addEventListener('input', () => { setFieldError(descriptionField, ''); notify('description'); });

  const framingInput = el('input', { id: 'preset-framing', type: 'checkbox' });
  framingInput.checked = framing;
  const framingNode = el('label', { class: 'mat-check mat-check--hidden', for: 'preset-framing' },
    framingInput,
    el('span', { class: 'mat-check__text' },
      el('span', { class: 'mat-check__title' }, 'Madera de estructura (receta manual por rendimiento)'),
      el('span', { class: 'mat-check__hint' }, 'Sin cálculo desde el dibujo: se usa en los cálculos manuales de Notas y Cálculo con su rendimiento aproximado por área de pared (sq ft) o 1 EA por pieza en Unidad.')));
  const framingNote = el('p', {
    class: 'approx-note preset-form__approx', 'data-preset-framing-note': '', hidden: !framing,
  }, FRAMING_APPROX_NOTE);

  const modeSelect = el('select', { id: 'preset-mode', class: 'select' },
    AUTO_MATERIAL_MODES.map((id) => el('option', { value: id }, MATERIAL_MODE_LABELS[id])));
  modeSelect.value = AUTO_MATERIAL_MODES.includes(mode) ? mode : 'coverage';
  const modeField = formField({
    label: 'Modo de cálculo',
    control: modeSelect,
    hint: 'Define cómo se convierte el total del cálculo en cantidad de compra.',
    full: true,
  });
  const modeAvailabilityNode = el('p', { class: 'field__hint preset-form__mode-availability', 'data-preset-mode-availability': '' });
  modeField.wrap.appendChild(modeAvailabilityNode);
  modeField.wrap.hidden = framing;
  modeSelect.addEventListener('change', () => {
    if (framing) return;
    if (!validModesForMagnitudes(magnitudes).includes(modeSelect.value)) {
      modeSelect.value = mode;
      return;
    }
    mode = AUTO_MATERIAL_MODES.includes(modeSelect.value) ? modeSelect.value : 'factor';
    config = defaultMaterialConfig(mode);
    buildDynamic();
    clearAllErrors();
    notify('mode');
  });

  const unitInput = el('input', {
    id: 'preset-unit', type: 'text', class: 'input', maxlength: '20',
    autocomplete: 'off', placeholder: 'Ej. caja, pieza, hoja, galón', value: draft.unit,
  });
  const unitField = formField({
    label: 'Unidad de compra',
    control: unitInput,
    hint: 'Ej. caja, pieza, hoja, galón, rollo, bolsa, unidad.',
  });
  unitInput.addEventListener('input', () => {
    setFieldError(unitField, '');
    if (configSet) configSet.updateHints();
    notify('unit');
  });

  const priceInput = el('input', {
    id: 'preset-price', type: 'text', class: 'input', inputmode: 'decimal',
    autocomplete: 'off', placeholder: '0.00',
    value: draft.unitPrice === null ? '' : Number(draft.unitPrice).toFixed(2),
  });
  const priceField = formField({
    label: 'Precio unitario ($)',
    control: priceInput,
    hint: 'En dólares ($); déjalo vacío para «Sin cotizar».',
  });
  priceInput.addEventListener('input', () => { setFieldError(priceField, ''); notify('unitPrice'); });

  const hiddenInput = el('input', { id: 'preset-hidden', type: 'checkbox' });
  hiddenInput.checked = draft.hidden === true;
  hiddenInput.addEventListener('change', () => notify('hidden'));
  const hiddenNode = el('label', { class: 'mat-check mat-check--hidden', for: 'preset-hidden' },
    hiddenInput,
    el('span', { class: 'mat-check__text' },
      el('span', { class: 'mat-check__title' }, 'Oculto'),
      el('span', { class: 'mat-check__hint' }, 'No aparece en el selector de materiales; puedes mostrarlo cuando quieras.')));

  const configHost = el('div', { class: 'preset-form__dynamic' });
  const magnitudesErrorNode = el('p', { class: 'field__error', role: 'alert', hidden: true, 'data-preset-magnitudes-error': '' });
  function selectedMagnitudes() {
    return Array.from(configHost.querySelectorAll('input[data-preset-magnitude]:checked'))
      .map((input) => input.value);
  }

  function currentMerma() {
    const input = configHost.querySelector('#preset-param-mermaPct');
    if (input) {
      const number = parsePlainNumber(input.value);
      if (Number.isFinite(number) && number >= 0) return number;
    }
    return isObjectValue(config) && Number.isFinite(Number(config.mermaPct)) ? Number(config.mermaPct) : 0;
  }

  function isObjectValue(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  function coverageKind() {
    if (magnitudes.includes('area')) return 'area';
    if (magnitudes.includes('length')) return 'length';
    if (magnitudes.includes('volume')) return 'volume';
    if (magnitudes.includes('weight')) return 'weight';
    if (magnitudes.includes('count')) return 'count';
    return 'area';
  }

  function updateModeAvailability() {
    const allowed = validModesForMagnitudes(magnitudes);
    for (const option of Array.from(modeSelect.options)) {
      const issue = modeMagnitudeIssue(option.value, magnitudes);
      option.disabled = Boolean(issue);
      option.title = issue || '';
      option.textContent = `${MATERIAL_MODE_LABELS[option.value]}${issue ? ' — no compatible' : ''}`;
    }
    modeAvailabilityNode.hidden = framing;
    if (framing) {
      modeAvailabilityNode.textContent = '';
      return;
    }
    if (!magnitudes.length) {
      modeAvailabilityNode.textContent = 'Marca al menos una magnitud para elegir el modo.';
      return;
    }
    const names = allowed.map((id) => MATERIAL_MODE_LABELS[id]);
    const blocked = AUTO_MATERIAL_MODES
      .filter((id) => !allowed.includes(id))
      .map((id) => `${MATERIAL_MODE_LABELS[id]}: ${modeMagnitudeIssue(id, magnitudes)}`);
    modeAvailabilityNode.textContent = `Modos disponibles con estas magnitudes: ${names.length ? names.join(', ') : 'ninguno'}.${blocked.length ? ` ${blocked.join(' ')}` : ''}`;
  }

  function adjustModeForMagnitudes(focusMagnitudeId = null) {
    if (framing) {
      updateModeAvailability();
      return;
    }
    const available = validModesForMagnitudes(magnitudes);
    if (!available.length) {
      updateModeAvailability();
      return;
    }
    const nextMode = available.includes(mode) ? mode : available[0];
    const modeChanged = nextMode !== mode;
    if (modeChanged) {
      mode = nextMode;
      modeSelect.value = mode;
      config = { ...defaultMaterialConfig(mode), mermaPct: currentMerma() };
    }
    if (modeChanged) buildDynamic(focusMagnitudeId);
    else if (configSet) configSet.updateHints();
    updateModeAvailability();
  }

  framingInput.addEventListener('change', () => {
    const merma = currentMerma();
    framing = framingInput.checked === true;
    framingNote.hidden = !framing;
    if (framing) {
      mode = 'manual';
      magnitudes = ['area', 'count'];
      roles = [];
      config = { mode: 'manual', yieldAmount: config.yieldAmount ?? null, mermaPct: merma, rounding: 'ceil' };
    } else {
      const kept = magnitudes.filter((id) => USABLE_MATERIAL_MAGNITUDE_IDS.includes(id));
      magnitudes = kept.length ? kept : ['area'];
      const available = validModesForMagnitudes(magnitudes);
      mode = available.includes(mode) ? mode : (available[0] || 'factor');
      config = { ...defaultMaterialConfig(mode), mermaPct: merma };
    }
    modeSelect.value = AUTO_MATERIAL_MODES.includes(mode) ? mode : 'coverage';
    modeField.wrap.hidden = framing;
    buildDynamic();
    clearAllErrors();
    notify('framing');
  });

  function buildDynamic(focusMagnitudeId = null) {
    rolesField = null;
    const availableMagnitudes = framing ? MATERIAL_MAGNITUDE_IDS : USABLE_MATERIAL_MAGNITUDE_IDS;
    const magnitudesGrid = el('div', { class: 'preset-applies__grid' });
    for (const id of availableMagnitudes) {
      const info = MATERIAL_MAGNITUDES[id];
      const input = el('input', {
        id: `preset-magnitude-${id}`, type: 'checkbox', value: id, 'data-preset-magnitude': id,
      });
      input.checked = magnitudes.includes(id);
      input.addEventListener('change', () => {
        magnitudes = selectedMagnitudes();
        magnitudesErrorNode.hidden = true;
        magnitudesErrorNode.textContent = '';
        if (framing) {
          if (configSet) configSet.updateHints();
          updateModeAvailability();
        } else {
          adjustModeForMagnitudes(id);
        }
        notify('magnitudes');
      });
      magnitudesGrid.appendChild(el('label', { class: 'mat-check', 'data-preset-magnitude-label': id },
        input,
        el('span', { class: 'mat-check__text' },
          el('span', { class: 'mat-check__title' }, `${info.label} (${info.code})`),
          el('span', { class: 'mat-check__hint' }, `${info.name} · ${info.hint}`))));
    }
    const magnitudesGroup = el('div', {
      class: 'preset-applies', role: 'group', 'aria-label': 'Magnitudes',
    },
    el('span', { class: 'field__label' }, 'Magnitudes'),
    el('p', { class: 'field__hint' },
      framing
        ? 'Elige las magnitudes del material (receta manual). El rendimiento se expresa en la magnitud medible: ft (Longitud), sq ft (Área), cu ft (Volumen), EA (Unidad; 1 EA por pieza) o lb (Peso).'
        : 'Área (SF), Longitud (LF), Volumen (CF), Unidad (EA) y Peso (LB) son las magnitudes que pueden cubrir los materiales automáticos; Hoja y Pintura solo admiten Área y el modo Rendimiento por unidad de compra usa una sola magnitud medible.'),
    magnitudesGrid,
    magnitudesErrorNode);

    configSet = createConfigFieldSet({
      idPrefix: 'preset-param',
      mode: framing ? 'manual' : mode,
      config,
      unitSystem,
      getUnit: () => unitInput.value,
      getCoverageKind: coverageKind,
      includeYield: framing,
      onChange: (key) => notify(key),
    });

    const modeNote = el('p', { class: 'preset-form__mode-note' },
      `Modo: ${MATERIAL_MODE_LABELS[framing ? 'manual' : mode]}.`);

    const children = [magnitudesGroup, modeNote, configSet.node];
    if (!framing) {
      rolesField = createRolesField({
        idPrefix: 'preset-role',
        value: roles,
        errorAttr: 'data-preset-roles-error',
        onChange: (selected) => {
          roles = selected;
          notify('roles');
        },
      });
      children.push(rolesField.node);
    }
    configHost.replaceChildren(...children);
    updateModeAvailability();
    if (focusMagnitudeId) {
      const node = configHost.querySelector(`#preset-magnitude-${focusMagnitudeId}`);
      if (node) node.focus();
    }
  }

  function clearAllErrors() {
    setFieldError(nameField, '');
    setFieldError(descriptionField, '');
    setFieldError(modeField, '');
    setFieldError(unitField, '');
    setFieldError(priceField, '');
    magnitudesErrorNode.hidden = true;
    magnitudesErrorNode.textContent = '';
    if (rolesField) rolesField.clearError();
    if (configSet) configSet.clearErrors();
  }

  function read() {
    const name = nameInput.value.trim();
    const description = descriptionInput.value.trim();
    const unit = unitInput.value.trim();
    const { raw: rawConfig, errors: parseErrors } = configSet.readConfig();

    let unitPrice = null;
    let priceError = null;
    const priceText = priceInput.value.trim();
    if (priceText) {
      const price = parsePlainNumber(priceText);
      if (!Number.isFinite(price)) priceError = PRICE_EMPTY_ERROR;
      else if (price < 0) priceError = PRICE_NEGATIVE_ERROR;
      else if (price > MAX_UNIT_PRICE) priceError = PRICE_TOO_BIG_ERROR;
      else unitPrice = roundMoney(price);
    }

    const chosenMagnitudes = selectedMagnitudes();
    const payload = {
      ...(draft.id ? { id: draft.id } : {}),
      name,
      // Brand is not edited here: keep the stored optional brand untouched.
      brand: typeof draft.brand === 'string' ? draft.brand : '',
      description,
      unit,
      unitPrice,
      currency: DEFAULT_CURRENCY,
      hidden: hiddenInput.checked,
      framing,
      magnitudes: chosenMagnitudes,
      mode: framing ? 'manual' : mode,
      roles: framing ? [] : (rolesField ? rolesField.selectedRoles() : roles),
      config: rawConfig,
    };
    const validation = validateMaterialPreset(payload);
    const errors = {
      ...(validation.ok ? {} : validation.errors),
      ...(priceError ? { unitPrice: priceError } : {}),
      ...parseErrors,
    };
    if (Object.keys(errors).length) return { ok: false, errors, material: null };
    return { ok: true, errors: {}, material: validation.material };
  }

  function showErrors(errors = {}) {
    clearAllErrors();
    let firstControl = null;
    const mark = (field, key) => {
      const message = errors[key] || '';
      setFieldError(field, message);
      if (message && !firstControl) firstControl = field.control;
    };
    mark(nameField, 'name');
    mark(descriptionField, 'description');
    if (errors.mode && !framing) {
      setFieldError(modeField, errors.mode);
      if (!firstControl) firstControl = modeSelect;
    }
    if (configSet) {
      const configErrors = {};
      for (const key of ['coverageAmount', 'sheetWidth', 'sheetHeight', 'coats', 'coveragePerGallon', 'factor', 'yieldAmount', 'mermaPct', 'rounding']) {
        if (errors[key]) configErrors[key] = errors[key];
      }
      if (configSet.showErrors(configErrors)) {
        const invalid = configSet.node.querySelector('[aria-invalid="true"]');
        if (invalid && !firstControl) firstControl = invalid;
      }
    }
    if (errors.magnitudes) {
      magnitudesErrorNode.textContent = errors.magnitudes;
      magnitudesErrorNode.hidden = false;
      if (!firstControl) firstControl = configHost.querySelector('input[data-preset-magnitude]');
    }
    if (errors.roles && rolesField) {
      rolesField.showError(errors.roles);
      if (!firstControl) {
        const firstInput = rolesField.inputs.values().next().value;
        if (firstInput) firstControl = firstInput;
      }
    }
    mark(unitField, 'unit');
    mark(priceField, 'unitPrice');
    if (firstControl && typeof firstControl.focus === 'function') firstControl.focus();
    return Boolean(firstControl);
  }

  function clearErrors() {
    clearAllErrors();
  }

  buildDynamic();

  root.appendChild(nameField.wrap);
  root.appendChild(descriptionField.wrap);
  root.append(framingNode, framingNote);
  root.appendChild(modeField.wrap);
  root.appendChild(configHost);
  root.appendChild(el('div', { class: 'preset-form__grid' }, unitField.wrap, priceField.wrap));
  root.appendChild(hiddenNode);

  return { element: root, read, showErrors, clearErrors, getMode: () => (framing ? 'manual' : mode) };
}

// --- Line snapshot form (Personalizar / Editar línea) --------------------------------

export function createLineMaterialForm({
  calcId,
  unit = '',
  unitSystem = DEFAULT_UNIT_SYSTEM,
  initial = {},
  onChange = null,
  onPreview = null,
  idPrefix = 'line-material',
  paramPrefix = 'line-param',
  allowManual = false,
  magnitude = null,
  requiredParams = null,
} = {}) {
  const source = isObject(initial) ? initial : {};
  const allowedModes = allowManual ? MATERIAL_MODES : AUTO_MATERIAL_MODES;
  const mode = allowedModes.includes(source.mode) ? source.mode : 'factor';
  const kind = magnitude || kindOfCalc(calcId);
  const config = normalizeMaterialConfig(mode, isObject(source.params) ? source.params : {});
  const requiredKeys = new Set(Array.isArray(requiredParams) ? requiredParams : []);
  // Count (Unidad) manual recipes always yield 1 EA per purchase unit: the
  // yieldAmount input is neither shown nor required for that magnitude.
  if (allowManual && mode === 'manual' && kind !== 'count') requiredKeys.add('yieldAmount');
  const root = el('div', { class: 'line-material-form mat-form' });

  function notify(key) {
    if (typeof onChange === 'function') onChange(key);
  }

  const configSet = createConfigFieldSet({
    idPrefix: paramPrefix,
    mode,
    config,
    unitSystem,
    getUnit: () => unit,
    getCoverageKind: () => kind,
    includeYield: allowManual === true && mode === 'manual' && kind !== 'count',
    requiredParams: Array.from(requiredKeys),
    onChange: (key) => {
      notify(key);
      emitPreview();
    },
  });

  const priceInput = el('input', {
    id: `${idPrefix}-price`, type: 'text', class: 'input', inputmode: 'decimal',
    autocomplete: 'off', placeholder: '0.00',
    value: source.unitPrice === null || source.unitPrice === undefined || !Number.isFinite(Number(source.unitPrice))
      ? ''
      : Number(source.unitPrice).toFixed(2),
  });
  const priceField = formField({
    label: 'Precio unitario ($)',
    control: priceInput,
    hint: 'En dólares ($); déjalo vacío para «Sin cotizar». Solo cambia esta línea.',
  });
  priceInput.addEventListener('input', () => { setFieldError(priceField, ''); notify('unitPrice'); emitPreview(); });

  function read() {
    const { raw: rawConfig, errors: parseErrors } = configSet.readConfig();
    const errors = {};
    const configValidation = validateLineParams(mode, rawConfig, { unit });
    if (!configValidation.ok) Object.assign(errors, configValidation.errors);

    let unitPrice = null;
    const priceText = priceInput.value.trim();
    if (priceText) {
      const price = parsePlainNumber(priceText);
      if (!Number.isFinite(price)) errors.unitPrice = PRICE_EMPTY_ERROR;
      else if (price < 0) errors.unitPrice = PRICE_NEGATIVE_ERROR;
      else if (price > MAX_UNIT_PRICE) errors.unitPrice = PRICE_TOO_BIG_ERROR;
      else unitPrice = roundMoney(price);
    }

    const currency = DEFAULT_CURRENCY;
    Object.assign(errors, parseErrors);
    if (Object.keys(errors).length) return { ok: false, errors, params: null, unitPrice: null, currency: null };
    return { ok: true, errors: {}, params: configValidation.params, unitPrice, currency };
  }

  function showErrors(errors = {}) {
    clearErrors();
    let firstControl = null;
    if (configSet.showErrors(errors)) firstControl = configSet.node.querySelector('[aria-invalid="true"]');
    const priceMessage = errors.unitPrice || '';
    setFieldError(priceField, priceMessage);
    if (priceMessage && !firstControl) firstControl = priceInput;
    if (firstControl && typeof firstControl.focus === 'function') firstControl.focus();
    return Boolean(firstControl);
  }

  function clearErrors() {
    configSet.clearErrors();
    setFieldError(priceField, '');
  }

  function emitPreview() {
    if (typeof onPreview !== 'function') return;
    const result = read();
    if (result.ok) onPreview({ ok: true, params: result.params, unitPrice: result.unitPrice, currency: result.currency });
    else onPreview({ ok: false });
  }

  root.appendChild(configSet.node);
  root.appendChild(el('div', { class: 'line-material-form__grid' }, priceField.wrap));

  return {
    element: root,
    read,
    showErrors,
    clearErrors,
    emitPreview,
    getMode: () => mode,
  };
}

export { MATERIAL_MODE_LABELS, parsePlainNumber };
