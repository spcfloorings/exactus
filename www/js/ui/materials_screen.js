// "Materiales de Exactus" content inside the center panel of the Cálculos
// screen (rail item "Materiales de Exactus", route
// #/project/<pid>/measurement/<mid>/materials) and inside the
// "Configuración de Exactus" screen (#/config/materiales, see
// ui/config_screen.js): global catalog of material preconfigurations shared
// by every project of the device. Shows
// a searchable table (cards on narrow containers) with name, purchase unit,
// price (or "Sin cotizar"), surface roles, visibility (Visible / Oculto) and row
// actions Editar, Ocultar/Mostrar and Borrar (with confirmation), plus the
// primary "Agregar material" button. There is no own header/back navigation:
// the screen's left rail is the only navigation (Volver -> editor, Cálculos ->
// Cálculos view). Create/edit runs inside one modal with the preset form
// (ui/material_form.js). Nothing here modifies project lines: each line keeps
// its own snapshot. Persistence goes through storage.js (listMaterials /
// saveMaterial / deleteMaterial).
// Returns { element, activate, reload }: the panel selects this view and calls
// activate() to refresh the flash message and reload the catalog.

import { el, replaceContent } from '../core/dom.js';
import { subscribeRoles } from '../core/roles.js';
import { DEFAULT_UNIT_SYSTEM } from '../core/units.js';
import { deleteMaterial, listMaterials, saveMaterial } from '../storage/storage.js';
import { button, flash } from './components.js';
import { confirmDialog } from './dialogs.js';
import { icon } from './icons.js';
import { closeModal, openModal } from './modal.js';
import { createPresetForm } from './material_form.js';
import { openMaterialWizard } from './material_wizard.js';
import { buildPresetsTable } from './materials_catalog_views.js';

function errorText(err, fallback = 'Error inesperado.') {
  return err && err.message ? err.message : fallback;
}

export function createMaterialsCatalogPanel({ project = null } = {}) {
  const unitSystem = project && project.unitSystem ? project.unitSystem : DEFAULT_UNIT_SYSTEM;

  let presets = [];
  let query = '';
  let loading = true;
  let loadError = null;

  const flashHost = el('div', { class: 'screen__flash', 'aria-live': 'polite' });
  const listHost = el('div', { class: 'presets-host', 'data-presets-host': '' });

  function announce({ tone = 'ok', title = null, text = '', action = null }) {
    replaceContent(flashHost, flash({ tone, title, text, action }));
  }

  // --- Table / list -------------------------------------------------------------------

  function renderList() {
    if (loading) {
      replaceContent(listHost, el('p', { class: 'presets-loading', role: 'status' }, 'Cargando materiales…'));
      return;
    }
    if (loadError) {
      const retry = button({
        label: 'Reintentar',
        variant: 'secondary',
        onClick: () => { loadPresets(); },
      });
      replaceContent(listHost, flash({
        tone: 'error',
        title: 'No se pudieron leer los materiales',
        text: loadError,
        action: retry,
      }));
      return;
    }
    replaceContent(listHost, buildPresetsTable({
      presets,
      query,
      onEdit: (preset) => openPresetModal(preset),
      onToggleHidden: (preset) => { handleToggleHidden(preset); },
      onDelete: (preset) => { handleDelete(preset); },
    }));
  }

  async function loadPresets() {
    loading = true;
    loadError = null;
    renderList();
    try {
      presets = await listMaterials();
    } catch (err) {
      console.error('[materials_screen] No se pudieron leer los materiales', err);
      presets = [];
      loadError = errorText(err, 'No se pudieron leer los materiales.');
    }
    loading = false;
    renderList();
  }

  // --- Row actions ---------------------------------------------------------------------

  async function handleToggleHidden(preset) {
    const nextHidden = preset.hidden !== true;
    try {
      const saved = await saveMaterial({ ...preset, hidden: nextHidden });
      await loadPresets();
      announce({
        tone: 'ok',
        title: saved.hidden ? 'Material oculto' : 'Material visible',
        text: saved.hidden
          ? `«${saved.name}» ya no aparece en el selector de materiales; puedes mostrarlo cuando quieras.`
          : `«${saved.name}» vuelve a aparecer en el selector de materiales.`,
      });
    } catch (err) {
      console.error('[materials_screen] No se pudo cambiar la visibilidad', err);
      announce({
        tone: 'error',
        title: 'No se pudo cambiar la visibilidad',
        text: errorText(err),
      });
    }
  }

  async function handleDelete(preset) {
    let deleted = false;
    await confirmDialog({
      title: 'Borrar material',
      message: `Se eliminará «${preset.name}» de Materiales de Exactus. Las líneas que ya usan este material en los proyectos conservan su configuración, cantidades y precio porque cada línea guarda su propia copia. Esta acción no se puede deshacer.`,
      confirmLabel: 'Borrar material',
      cancelLabel: 'Cancelar',
      onConfirm: async () => {
        await deleteMaterial(preset.id);
        deleted = true;
      },
    });
    if (!deleted) return;
    await loadPresets();
    announce({
      tone: 'ok',
      title: 'Material borrado',
      text: `Se eliminó «${preset.name}» de Materiales de Exactus.`,
    });
  }

  // --- Create wizard (step by step) / edit modal ------------------------------------------

  function highlightSavedMaterial(id) {
    if (!id) return;
    const row = listHost.querySelector(`[data-material-preset-id="${CSS.escape(String(id))}"]`);
    if (!row) return;
    row.classList.add('preset-row--new');
    row.dataset.presetNew = 'true';
    if (typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
    window.setTimeout(() => {
      if (!row.isConnected) return;
      row.classList.remove('preset-row--new');
      delete row.dataset.presetNew;
    }, 4000);
  }

  // "Agregar material" opens the full-screen 3-step wizard. Nothing is stored
  // until "Guardar material" is pressed on the last step; only then the table
  // is reloaded, the new material is highlighted and the success flash shows.
  function openAddWizard() {
    openMaterialWizard({
      unitSystem,
      onSaved: (saved) => {
        if (!saved) return;
        loadPresets().then(() => {
          announce({
            tone: 'ok',
            title: 'Material agregado',
            text: `Se agregó «${saved.name}» a Materiales de Exactus: ya está disponible para los cálculos compatibles.`,
          });
          highlightSavedMaterial(saved.id);
        });
      },
    });
  }

  // Editing an existing material keeps the single form modal.
  function openPresetModal(preset) {
    const isEdit = Boolean(preset && preset.id);
    const form = createPresetForm({
      initial: preset || null,
      unitSystem,
    });
    const errorHost = el('div', { class: 'preset-modal__error', 'aria-live': 'assertive' });
    const cancelBtn = button({ label: 'Cancelar', variant: 'secondary', onClick: () => closeModal() });
    const saveBtn = button({
      label: isEdit ? 'Guardar cambios' : 'Guardar material',
      iconName: 'check',
      variant: 'primary',
      onClick: () => { handleSave(); },
    });
    saveBtn.dataset.presetAction = 'save';
    saveBtn.dataset.tip = 'Guardar — valida los campos y guarda la preconfiguración global; las líneas ya creadas no cambian.';

    async function handleSave() {
      if (saveBtn.disabled) return;
      replaceContent(errorHost, null);
      const read = form.read();
      if (!read.ok) {
        form.showErrors(read.errors || {});
        return;
      }
      saveBtn.disabled = true;
      cancelBtn.disabled = true;
      try {
        const saved = await saveMaterial(read.material);
        closeModal();
        await loadPresets();
        announce({
          tone: 'ok',
          title: isEdit ? 'Material actualizado' : 'Material agregado',
          text: isEdit
            ? `Se guardaron los cambios de «${saved.name}». Las líneas ya creadas en los proyectos conservan su copia.`
            : `Se agregó «${saved.name}» a Materiales de Exactus: ya está disponible para los cálculos compatibles.`,
        });
      } catch (err) {
        console.error('[materials_screen] No se pudo guardar el material', err);
        saveBtn.disabled = false;
        cancelBtn.disabled = false;
        replaceContent(errorHost, flash({
          tone: 'error',
          title: 'No se pudo guardar el material',
          text: errorText(err),
        }));
      }
    }

    const body = el('div', { class: 'preset-modal', 'data-preset-modal': isEdit ? 'edit' : 'create' },
      errorHost,
      form.element);
    const nameInput = form.element.querySelector('#preset-name');
    openModal({
      title: isEdit ? `Editar material · ${preset.name}` : 'Agregar material',
      body,
      actions: [cancelBtn, saveBtn],
      size: 'lg',
      initialFocus: nameInput,
      showClose: true,
      closeLabel: 'Cerrar',
      closeTip: 'Cerrar — descarta los cambios y cierra el diálogo.',
    });
    if (nameInput) nameInput.select();
  }

  // --- Layout --------------------------------------------------------------------------

  const addBtn = button({
    label: 'Agregar material',
    iconName: 'plus',
    variant: 'primary',
    className: 'presets-add',
    onClick: () => openAddWizard(),
  });
  addBtn.dataset.presetsAction = 'add';
  addBtn.dataset.tip = 'Agregar material — abre el asistente por pasos: elige un material parecido, completa datos y empaque, revisa y guarda. Nada se guarda hasta el final.';

  const searchInput = el('input', {
    id: 'presets-search',
    type: 'search',
    class: 'input presets-search__input',
    placeholder: 'Buscar por nombre, unidad, magnitud, rendimiento, superficie o cálculo',
    autocomplete: 'off',
    'aria-label': 'Buscar en Materiales de Exactus',
    'data-presets-search': '',
  });
  searchInput.addEventListener('input', () => {
    query = searchInput.value;
    if (!loading && !loadError) renderList();
  });
  const searchBar = el('div', { class: 'presets-search' },
    el('span', { class: 'presets-search__icon', 'aria-hidden': 'true' }, icon('search', 18)),
    searchInput);

  const header = el('header', { class: 'screen__header materials-panel__head' },
    el('div', { class: 'screen__titles' },
      el('span', { class: 'kicker' }, 'Catálogo global'),
      el('h2', { class: 'screen__title' }, 'Materiales de Exactus'),
      el('p', { class: 'screen__subtitle' },
        'Preconfiguraciones de materiales compartidas por todos los proyectos de este dispositivo.')),
    el('div', { class: 'screen__actions' }, addBtn));

  const element = el('div', { class: 'materials-panel', 'data-materials-panel': '' },
    header,
    flashHost,
    el('div', { class: 'card materials-catalog-card' },
      el('div', { class: 'card__body materials-catalog-card__body' }, searchBar, listHost)));

  // A renamed/added/deleted role refreshes the visible catalog (chips and
  // search labels come from the global registry) without reloading.
  let offRoles = null;
  offRoles = subscribeRoles(() => {
    if (!element.isConnected) {
      if (offRoles) offRoles();
      offRoles = null;
      return;
    }
    if (!loading && !loadError) renderList();
  });

  renderList();

  // Called every time the center panel shows this view: clears stale flash
  // messages and reads the fresh catalog from storage.
  function activate() {
    replaceContent(flashHost, null);
    loadPresets();
  }

  return { element, activate, reload: loadPresets };
}
