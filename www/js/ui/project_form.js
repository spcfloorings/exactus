// Project metadata form card: name, IDPROYECTO (optional Google Sheet key),
// description, date, client, address, pricingConfig (currency fixed to USD,
// includeCostsInPdf, taxPct, laborOrAdjustment) and unit system. Currency has
// no control: every amount is always displayed in "$" (USD). Valid changes
// autosave (debounced) and "Guardar cambios" saves immediately. Pending valid
// changes are flushed when leaving the screen.

import { el } from '../core/dom.js';
import { setLeaveGuard } from '../core/router.js';
import { findProject, upsertProject } from '../core/state.js';
import { DEFAULT_UNIT_SYSTEM, listUnitSystems } from '../core/units.js';
import { saveProject } from '../storage/storage.js';
import { button, card, formField, setFieldError } from './components.js';
import { onScreenCleanup } from './shell.js';

const AUTOSAVE_MS = 500;
const DEFAULT_CURRENCY = 'USD';

function parseNumberField(raw) {
  const text = String(raw === null || raw === undefined ? '' : raw).trim();
  if (!text) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

function isValidDate(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ''));
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

// Comparable snapshot built from a saved project.
function canonicalFromProject(project) {
  const pricing = project.pricingConfig || {};
  const tax = Number(pricing.taxPct);
  const labor = Number(pricing.laborOrAdjustment);
  return {
    name: project.name || '',
    description: project.description || '',
    date: project.date || '',
    client: project.client || '',
    address: project.address || '',
    idProyecto: project.idProyecto || '',
    unitSystem: project.unitSystem || DEFAULT_UNIT_SYSTEM,
    includeCostsInPdf: Boolean(pricing.includeCostsInPdf),
    taxPct: Number.isFinite(tax) ? tax : 0,
    laborOrAdjustment: Number.isFinite(labor) ? labor : 0,
  };
}

function sameCanonical(a, b) {
  return Object.keys(a).every((key) => a[key] === b[key]);
}

// Returns { node, flush, activate }. activate() must run after the screen has
// been rendered into the outlet (it registers the leave guard and cleanup).
// showHeader=false renders the card without its own title/subtitle (used by
// the full-screen "Datos del proyecto" screen, which has its own header).
export function createProjectForm({ projectId, onSaved, showHeader = true }) {
  const initialProject = findProject(projectId);
  let baseline = canonicalFromProject(initialProject);
  let timer = null;
  let inflight = null;

  const nameInput = el('input', {
    id: 'pf-name', type: 'text', class: 'input', maxlength: 120, autocomplete: 'off',
    placeholder: 'Nombre del proyecto',
  });
  const clientInput = el('input', {
    id: 'pf-client', type: 'text', class: 'input', maxlength: 120, autocomplete: 'off',
    placeholder: 'Opcional',
  });
  // Optional key for the Google Sheet database ("IDPROYECTO" column): free
  // text with the normal keyboard, blank allowed, no required asterisk.
  const idProyectoInput = el('input', {
    id: 'pf-idproyecto', type: 'text', class: 'input', maxlength: 120, autocomplete: 'off',
    placeholder: 'Opcional',
  });
  const dateInput = el('input', { id: 'pf-date', type: 'date', class: 'input' });
  const addressInput = el('input', {
    id: 'pf-address', type: 'text', class: 'input', maxlength: 200, autocomplete: 'off',
    placeholder: 'Opcional',
  });
  const descriptionInput = el('textarea', {
    id: 'pf-description', class: 'textarea', rows: '3', maxlength: 1000,
    placeholder: 'Notas generales del proyecto (opcional)',
  });
  const currencyInfo = el('div', { class: 'field', 'data-currency-fixed': 'USD' },
    el('span', { class: 'field__label' }, 'Moneda'),
    el('span', { class: 'field__static', id: 'pf-currency' }, '$ (USD)'),
    el('p', { class: 'field__hint' }, 'Todos los importes se muestran siempre en dólares ($).'));
  const taxInput = el('input', {
    id: 'pf-tax', type: 'number', class: 'input', inputmode: 'decimal', step: '0.01', min: '0', placeholder: '0',
  });
  const laborInput = el('input', {
    id: 'pf-labor', type: 'number', class: 'input', inputmode: 'decimal', step: '0.01', placeholder: '0',
  });
  const includeInput = el('input', { id: 'pf-include-costs', type: 'checkbox' });
  const unitSelect = el('select', { id: 'pf-units', class: 'select' },
    listUnitSystems().map((system) => el('option', { value: system.id }, `${system.label} (${system.example})`)));

  const nameField = formField({ label: 'Nombre del proyecto', control: nameInput, full: true });
  const idProyectoField = formField({
    label: 'IDPROYECTO',
    control: idProyectoInput,
    full: true,
    hint: 'Clave para enlazar el proyecto con la hoja de Google Sheet; puede quedar en blanco.',
  });
  const clientField = formField({ label: 'Cliente', control: clientInput });
  const dateField = formField({ label: 'Fecha', control: dateInput });
  const addressField = formField({ label: 'Dirección', control: addressInput, full: true });
  const descriptionField = formField({ label: 'Descripción', control: descriptionInput, full: true });
  const taxField = formField({
    label: 'Impuesto (%)', control: taxInput, hint: 'Porcentaje sobre el subtotal ajustado.',
  });
  const laborField = formField({
    label: 'Mano de obra / ajustes', control: laborInput, hint: 'Monto global del proyecto; 0 o mayor (no admite negativos).',
  });
  const unitsField = formField({
    label: 'Sistema de unidades', control: unitSelect, hint: 'El cálculo interno siempre es en ft / sq ft.',
  });
  const includeField = el('div', { class: 'field' },
    el('label', { class: 'check-field', for: 'pf-include-costs' },
      includeInput,
      el('span', { class: 'check-field__body' },
        el('span', { class: 'check-field__title' }, 'Incluir costos en el PDF'),
        el('span', { class: 'check-field__text' }, 'Valor por defecto de la sección Costos / Totales al exportar el PDF.'))));

  const fieldMap = {
    name: nameField,
    idProyecto: idProyectoField,
    date: dateField,
    taxPct: taxField,
    laborOrAdjustment: laborField,
  };

  const statusNode = el('p', { class: 'save-status', role: 'status', 'aria-live': 'polite' });
  const discardBtn = button({
    label: 'Descartar', variant: 'ghost', type: 'button', disabled: true,
    onClick: () => discardChanges(),
  });
  const saveBtn = button({
    label: 'Guardar cambios', variant: 'primary', type: 'submit', disabled: true,
  });

  const form = el('form', {
    class: 'form-grid',
    novalidate: true,
    autocomplete: 'off',
    on: {
      submit: (event) => {
        event.preventDefault();
        saveNow({ explicit: true });
      },
    },
  },
  nameField.wrap,
  idProyectoField.wrap,
  clientField.wrap,
  dateField.wrap,
  addressField.wrap,
  descriptionField.wrap,
  el('h3', { class: 'form-section-title field--full', id: 'pf-pricing-section' }, 'Costos y unidades'),
  currencyInfo,
  taxField.wrap,
  laborField.wrap,
  unitsField.wrap,
  includeField,
  el('div', { class: 'form-actions field--full' },
    statusNode,
    el('div', { class: 'form-actions__buttons' }, discardBtn, saveBtn)));

  function applyCanonical(values) {
    nameInput.value = values.name;
    idProyectoInput.value = values.idProyecto;
    clientInput.value = values.client;
    dateInput.value = values.date;
    addressInput.value = values.address;
    descriptionInput.value = values.description;
    unitSelect.value = values.unitSystem;
    includeInput.checked = values.includeCostsInPdf;
    taxInput.value = String(values.taxPct);
    laborInput.value = String(values.laborOrAdjustment);
  }

  function readRaw() {
    return {
      name: nameInput.value,
      description: descriptionInput.value,
      date: dateInput.value,
      client: clientInput.value,
      address: addressInput.value,
      idProyecto: idProyectoInput.value,
      unitSystem: unitSelect.value,
      includeCostsInPdf: includeInput.checked,
      taxPct: taxInput.value,
      laborOrAdjustment: laborInput.value,
    };
  }

  function canonicalFromRaw(raw) {
    return {
      name: raw.name.trim(),
      description: raw.description,
      date: raw.date,
      client: raw.client.trim(),
      address: raw.address.trim(),
      idProyecto: raw.idProyecto.trim(),
      unitSystem: raw.unitSystem,
      includeCostsInPdf: Boolean(raw.includeCostsInPdf),
      taxPct: parseNumberField(raw.taxPct),
      laborOrAdjustment: parseNumberField(raw.laborOrAdjustment),
    };
  }

  function validateRaw(raw) {
    const errors = {};
    if (!raw.name.trim()) errors.name = 'Escribe un nombre para el proyecto.';
    if (!isValidDate(raw.date)) errors.date = 'Indica una fecha válida.';
    const tax = parseNumberField(raw.taxPct);
    if (tax === null || tax < 0) errors.taxPct = 'Indica un porcentaje válido (0 o mayor).';
    const labor = parseNumberField(raw.laborOrAdjustment);
    if (labor === null || labor < 0) errors.laborOrAdjustment = 'Indica un monto válido (0 o mayor).';
    return errors;
  }

  function showErrors(errors) {
    for (const key of Object.keys(fieldMap)) setFieldError(fieldMap[key], errors[key] || '');
  }

  function isDirty() {
    return !sameCanonical(canonicalFromRaw(readRaw()), baseline);
  }

  function setStatus(tone, text) {
    if (tone) statusNode.dataset.tone = tone;
    else statusNode.removeAttribute('data-tone');
    statusNode.textContent = text;
  }

  function updateButtons() {
    const locked = Boolean(inflight);
    const dirty = isDirty();
    saveBtn.disabled = !dirty || locked;
    discardBtn.disabled = !dirty || locked;
  }

  function scheduleAutosave() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      saveNow({ explicit: false });
    }, AUTOSAVE_MS);
  }

  function handleInput() {
    clearTimeout(timer);
    timer = null;
    if (inflight) {
      updateButtons();
      return;
    }
    const raw = readRaw();
    const errors = validateRaw(raw);
    showErrors(errors);
    if (!isDirty()) {
      setStatus('', 'Sin cambios');
      updateButtons();
      return;
    }
    updateButtons();
    if (Object.keys(errors).length) {
      setStatus('error', 'Revisa los campos marcados para poder guardar.');
      return;
    }
    setStatus('warn', 'Cambios sin guardar…');
    scheduleAutosave();
  }

  function evaluateAfterSave(explicit) {
    const raw = readRaw();
    const errors = validateRaw(raw);
    showErrors(errors);
    if (!isDirty()) {
      setStatus('ok', explicit ? 'Cambios guardados.' : 'Cambios guardados automáticamente.');
      updateButtons();
      return;
    }
    updateButtons();
    if (Object.keys(errors).length) {
      setStatus('error', 'Revisa los campos marcados para poder guardar.');
      return;
    }
    setStatus('warn', 'Cambios sin guardar…');
    scheduleAutosave();
  }

  async function saveNow({ explicit = false } = {}) {
    clearTimeout(timer);
    timer = null;
    if (inflight) {
      try {
        await inflight;
      } catch (err) {
        // The task reports its own failures; nothing else to do here.
      }
    }
    const raw = readRaw();
    const errors = validateRaw(raw);
    showErrors(errors);
    if (Object.keys(errors).length) {
      setStatus('error', 'No se guardó: revisa los campos marcados.');
      updateButtons();
      if (explicit) {
        const field = fieldMap[Object.keys(errors)[0]];
        if (field) field.control.focus();
      }
      return false;
    }
    if (!isDirty()) {
      setStatus('', 'Sin cambios');
      updateButtons();
      return true;
    }

    const values = canonicalFromRaw(raw);
    const task = (async () => {
      try {
        const fresh = findProject(projectId);
        if (!fresh) throw new Error('El proyecto ya no existe.');
        const saved = await saveProject({
          ...fresh,
          name: values.name,
          description: values.description,
          date: values.date,
          client: values.client,
          address: values.address,
          idProyecto: values.idProyecto,
          unitSystem: values.unitSystem,
          pricingConfig: {
            currency: DEFAULT_CURRENCY,
            includeCostsInPdf: values.includeCostsInPdf,
            taxPct: values.taxPct,
            laborOrAdjustment: values.laborOrAdjustment,
          },
        });
        upsertProject(saved);
        baseline = canonicalFromProject(saved);
        if (typeof onSaved === 'function') onSaved(saved);
        return { ok: true };
      } catch (err) {
        console.error('[project_form] No se pudo guardar el proyecto', err);
        return { ok: false, error: err };
      }
    })();

    inflight = task;
    setStatus('busy', 'Guardando…');
    updateButtons();
    const result = await task;
    inflight = null;
    if (!result.ok) {
      setStatus('error', `No se pudo guardar: ${result.error && result.error.message ? result.error.message : 'error inesperado.'}`);
      updateButtons();
      return false;
    }
    evaluateAfterSave(explicit);
    return true;
  }

  function discardChanges() {
    clearTimeout(timer);
    timer = null;
    const fresh = findProject(projectId);
    if (fresh) baseline = canonicalFromProject(fresh);
    applyCanonical(baseline);
    showErrors({});
    setStatus('', 'Sin cambios');
    updateButtons();
  }

  // Flushes pending valid changes (used by the leave guard and before export).
  async function flushPending() {
    clearTimeout(timer);
    timer = null;
    if (inflight) {
      try {
        await inflight;
      } catch (err) {
        // Ignore: failures are reported by the save task itself.
      }
    }
    if (!isDirty()) return;
    if (Object.keys(validateRaw(readRaw())).length) return;
    await saveNow({ explicit: false });
  }

  for (const control of [
    nameInput, idProyectoInput, clientInput, dateInput, addressInput, descriptionInput,
    taxInput, laborInput, includeInput, unitSelect,
  ]) {
    control.addEventListener('input', handleInput);
    control.addEventListener('change', handleInput);
  }

  applyCanonical(baseline);
  showErrors({});
  setStatus('', 'Sin cambios');
  updateButtons();

  const node = showHeader
    ? card({
      title: 'Datos del proyecto',
      subtitle: 'Edita la información, los costos y el sistema de unidades. Los cambios válidos se guardan automáticamente.',
      body: form,
    })
    : card({ className: 'project-form-card', body: form });

  return {
    node,
    flush: flushPending,
    activate() {
      setLeaveGuard(flushPending);
      const saveOnExit = () => { flushPending(); };
      const saveWhenHidden = () => {
        if (document.visibilityState === 'hidden') flushPending();
      };
      window.addEventListener('pagehide', saveOnExit);
      window.addEventListener('beforeunload', saveOnExit);
      document.addEventListener('visibilitychange', saveWhenHidden);
      onScreenCleanup(() => {
        window.removeEventListener('pagehide', saveOnExit);
        window.removeEventListener('beforeunload', saveOnExit);
        document.removeEventListener('visibilitychange', saveWhenHidden);
        clearTimeout(timer);
        timer = null;
      });
    },
  };
}
