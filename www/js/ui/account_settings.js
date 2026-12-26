// "Cuenta" panel of Configuración de Exactus (#/config/cuenta): local active
// profile and account actions (create account, log in, change username,
// change PIN, log out, delete account with explicit confirmation).
// Network flows live in js/sync/account.js (master Web App, requires
// connection); local validation happens before any request. Touch targets
// >= 48 px, tokens only, feedback with flash + per-form aria-live status.

import { el, replaceContent } from '../core/dom.js';
import {
  PROFILE_MESSAGES,
  validatePinInput,
  validateUsernameInput,
} from '../core/profile.js';
import {
  changePinFlow,
  createAccountFlow,
  deleteAccountFlow,
  getActiveSession,
  loginFlow,
  logoutFlow,
  renameUserFlow,
} from '../sync/account.js';
import { button, card, flash, formField, linkButton, setFieldError } from './components.js';
import { confirmDialog } from './dialogs.js';

export function createAccountSettings() {
  let busy = false;
  let controls = { buttons: [], forms: {} };

  const flashHost = el('div', {
    class: 'account-feedback',
    'aria-live': 'polite',
    'data-account-feedback': '',
  });
  const stateNode = el('span', {
    class: 'account-badge',
    'data-account-current': '',
    'data-account': 'false',
  }, 'Abierto');
  const stateHint = el('p', { class: 'account-summary__hint', 'data-account-hint': '' });
  const summaryCard = card({
    title: 'Perfil activo',
    subtitle: 'Un solo perfil activo por dispositivo. «Abierto» trabaja solo en local; con una cuenta, los proyectos y envíos son los de esa cuenta.',
    className: 'account-card account-summary-card',
    body: el('div', { class: 'account-summary' },
      el('div', { class: 'account-summary__state' },
        el('span', { class: 'account-summary__label' }, 'Estado'),
        stateNode),
      stateHint),
  });
  const formsHost = el('div', { class: 'account-forms', 'data-account-forms': '' });
  const root = el('div', {
    class: 'account-settings',
    'data-account-settings': '',
    'data-account-state': 'open',
    'data-account-profile': '',
  }, flashHost, summaryCard, formsHost);

  function showFeedback(tone, title, text, action = null) {
    if (!flashHost.isConnected) return;
    replaceContent(flashHost, flash({ tone, title, text, action }));
  }

  function syncButtons() {
    for (const node of controls.buttons) {
      if (!node) continue;
      node.disabled = busy;
      if (busy) node.setAttribute('aria-busy', 'true');
      else node.removeAttribute('aria-busy');
    }
  }

  function setStatus(name, tone, text) {
    const def = controls.forms[name];
    const node = def && def.status;
    if (!node) return;
    if (tone) node.dataset.tone = tone;
    else node.removeAttribute('data-tone');
    node.textContent = text || '';
  }

  function beginBusy(name, text) {
    busy = true;
    syncButtons();
    setStatus(name, 'busy', text);
  }

  function endBusy() {
    busy = false;
    syncButtons();
  }

  async function runFlow(name, busyText, work) {
    beginBusy(name, busyText);
    let result;
    try {
      result = await work();
    } catch (err) {
      result = { ok: false, code: 'error', error: err && err.message ? err.message : 'Error inesperado.' };
    } finally {
      endBusy();
    }
    return result;
  }

  function clearErrors(fields) {
    for (const field of Object.values(fields)) setFieldError(field, '');
  }

  function handleFailure(result, { formName, fields = {}, title }) {
    const message = result && result.error ? result.error : 'Error inesperado.';
    if (result && result.code === 'validation' && result.field && fields[result.field]) {
      setFieldError(fields[result.field], message);
      setStatus(formName, 'error', message);
      const control = fields[result.field].control;
      if (control && control.focus) control.focus({ preventScroll: true });
      return;
    }
    setStatus(formName, 'error', message);
    if (result && result.code === 'not-configured') {
      showFeedback('warn', 'Google Sheet sin configurar', message, linkButton({
        label: 'Abrir Google Sheet',
        href: '#/config/hoja',
        iconName: 'upload',
        variant: 'secondary',
      }));
      return;
    }
    if (result && result.code === 'offline') {
      showFeedback('warn', 'Sin conexión', message);
      return;
    }
    showFeedback('error', title || 'No se pudo completar la acción', message);
  }

  function formStatus(name) {
    return el('p', {
      class: 'account-form__status',
      role: 'status',
      'aria-live': 'polite',
      'data-account-status': name,
    });
  }

  function makeInput({ id, kind = 'text', label, hint = null, placeholder = '' }) {
    const isPin = kind === 'pin';
    const control = el('input', {
      id,
      name: id,
      type: isPin ? 'password' : 'text',
      class: 'input',
      inputmode: isPin ? 'numeric' : 'text',
      autocomplete: 'off',
      autocapitalize: isPin ? null : 'none',
      spellcheck: 'false',
      maxlength: isPin ? '4' : '24',
      placeholder: placeholder || (isPin ? '4 dígitos' : ''),
      'data-account-input': id,
    });
    const field = formField({ label, control, hint });
    return { control, field };
  }

  function makeSubmit(name, label, iconName, variant, onSubmit) {
    const node = button({
      label,
      iconName,
      variant,
      type: 'submit',
      className: `account-form__submit account-form__submit--${name}`,
      onClick: (event) => {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        onSubmit();
      },
    });
    node.dataset.accountSubmit = name;
    return node;
  }

  function actionsRow(...buttons) {
    return el('div', { class: 'form-actions field--full account-form__actions' },
      el('div', { class: 'form-actions__buttons' }, buttons));
  }

  function makeForm(name, children, onSubmit) {
    return el('form', {
      class: 'form-grid account-form',
      id: `account-${name}-form`,
      novalidate: true,
      autocomplete: 'off',
      'data-account-form': name,
      on: {
        submit: (event) => {
          event.preventDefault();
          onSubmit();
        },
      },
    }, children);
  }

  function wireClear(formName, fields) {
    for (const field of Object.values(fields)) {
      field.control.addEventListener('input', () => {
        if (field.error && !field.error.hidden) setFieldError(field, '');
        const def = controls.forms[formName];
        if (def && def.status && def.status.dataset.tone === 'error') {
          def.status.textContent = '';
          def.status.removeAttribute('data-tone');
        }
      });
    }
  }

  // --- Open profile actions ----------------------------------------------------

  async function handleCreate(fields) {
    if (busy) return;
    clearErrors(fields);
    const nameCheck = validateUsernameInput(fields.usuario.control.value);
    const pinCheck = validatePinInput(fields.pin.control.value);
    const repeat = String(fields.pinRepetido.control.value || '').trim();
    let focusTarget = null;
    if (!nameCheck.ok) {
      setFieldError(fields.usuario, nameCheck.error);
      focusTarget = focusTarget || fields.usuario.control;
    }
    if (!pinCheck.ok) {
      setFieldError(fields.pin, pinCheck.error);
      focusTarget = focusTarget || fields.pin.control;
    }
    if (pinCheck.ok && repeat !== pinCheck.value) {
      setFieldError(fields.pinRepetido, PROFILE_MESSAGES.pinMismatch);
      focusTarget = focusTarget || fields.pinRepetido.control;
    }
    if (focusTarget) {
      setStatus('create', 'error', 'Revisa los campos marcados.');
      focusTarget.focus({ preventScroll: true });
      return;
    }
    const result = await runFlow('create', 'Creando cuenta…', () => createAccountFlow({
      usuario: fields.usuario.control.value,
      pin: fields.pin.control.value,
      pinRepetido: fields.pinRepetido.control.value,
    }));
    if (!result.ok) {
      handleFailure(result, { formName: 'create', fields, title: 'No se pudo crear la cuenta' });
      return;
    }
    await refreshView();
    showFeedback('ok', 'Cuenta creada', `La sesión quedó iniciada como «${result.profile}». Los proyectos nuevos se guardarán en este perfil.`);
  }

  async function handleLogin(fields) {
    if (busy) return;
    clearErrors(fields);
    const nameCheck = validateUsernameInput(fields.usuario.control.value);
    const pinCheck = validatePinInput(fields.pin.control.value);
    let focusTarget = null;
    if (!nameCheck.ok) {
      setFieldError(fields.usuario, nameCheck.error);
      focusTarget = focusTarget || fields.usuario.control;
    }
    if (!pinCheck.ok) {
      setFieldError(fields.pin, pinCheck.error);
      focusTarget = focusTarget || fields.pin.control;
    }
    if (focusTarget) {
      setStatus('login', 'error', 'Revisa los campos marcados.');
      focusTarget.focus({ preventScroll: true });
      return;
    }
    const result = await runFlow('login', 'Iniciando sesión…', () => loginFlow({
      usuario: fields.usuario.control.value,
      pin: fields.pin.control.value,
    }));
    if (!result.ok) {
      handleFailure(result, { formName: 'login', fields, title: 'No se pudo iniciar sesión' });
      return;
    }
    await refreshView();
    showFeedback('ok', 'Sesión iniciada', `El perfil activo ahora es «${result.profile}».`);
  }

  function buildOpenCards() {
    const cards = [];
    const forms = {};
    const buttons = [];

    // Crear cuenta
    const createUser = makeInput({
      id: 'account-create-user',
      label: 'Usuario',
      placeholder: '3 a 24: letras, números, . _ -',
      hint: 'De 3 a 24 caracteres: letras sin acentos, números, punto, guion o guion bajo.',
    });
    const createPin = makeInput({ id: 'account-create-pin', kind: 'pin', label: 'PIN', hint: 'Exactamente 4 dígitos.' });
    const createPin2 = makeInput({ id: 'account-create-pin2', kind: 'pin', label: 'Repetir PIN' });
    const createFields = { usuario: createUser.field, pin: createPin.field, pinRepetido: createPin2.field };
    const createStatus = formStatus('create');
    const createBtn = makeSubmit('create', 'Crear cuenta', 'plus', 'primary', () => handleCreate(createFields));
    buttons.push(createBtn);
    const createCard = card({
      title: 'Crear cuenta',
      subtitle: 'Registro abierto: crea tu cuenta y tu hoja en Google Sheet. Necesita conexión y la URL y el token del Web App maestro (Configuración › Google Sheet).',
      className: 'account-card',
      body: makeForm('create', [
        createUser.field.wrap,
        createPin.field.wrap,
        createPin2.field.wrap,
        createStatus,
        actionsRow(createBtn),
      ], () => handleCreate(createFields)),
    });
    forms.create = { status: createStatus, fields: createFields };
    cards.push(createCard);

    // Iniciar sesión
    const loginUser = makeInput({ id: 'account-login-user', label: 'Usuario', placeholder: 'Tu usuario' });
    const loginPin = makeInput({ id: 'account-login-pin', kind: 'pin', label: 'PIN' });
    const loginFields = { usuario: loginUser.field, pin: loginPin.field };
    const loginStatus = formStatus('login');
    const loginBtn = makeSubmit('login', 'Iniciar sesión', 'check', 'primary', () => handleLogin(loginFields));
    buttons.push(loginBtn);
    const loginCard = card({
      title: 'Iniciar sesión',
      subtitle: 'Entra con tu usuario y PIN. Se activa el perfil de esa cuenta y reaparecen sus proyectos guardados en este dispositivo.',
      className: 'account-card',
      body: makeForm('login', [
        loginUser.field.wrap,
        loginPin.field.wrap,
        loginStatus,
        actionsRow(loginBtn),
      ], () => handleLogin(loginFields)),
    });
    forms.login = { status: loginStatus, fields: loginFields };
    cards.push(loginCard);

    wireClear('create', createFields);
    wireClear('login', loginFields);
    return { nodes: cards, buttons, forms };
  }

  // --- Account actions ---------------------------------------------------------

  async function handleRename(fields) {
    if (busy) return;
    clearErrors(fields);
    const nameCheck = validateUsernameInput(fields.usuarioNuevo.control.value);
    const pinCheck = validatePinInput(fields.pin.control.value);
    let focusTarget = null;
    if (!nameCheck.ok) {
      setFieldError(fields.usuarioNuevo, nameCheck.error);
      focusTarget = focusTarget || fields.usuarioNuevo.control;
    }
    if (!pinCheck.ok) {
      setFieldError(fields.pin, pinCheck.error);
      focusTarget = focusTarget || fields.pin.control;
    }
    if (focusTarget) {
      setStatus('rename', 'error', 'Revisa los campos marcados.');
      focusTarget.focus({ preventScroll: true });
      return;
    }
    const result = await runFlow('rename', 'Cambiando nombre de usuario…', () => renameUserFlow({
      usuarioNuevo: fields.usuarioNuevo.control.value,
      pin: fields.pin.control.value,
    }));
    if (!result.ok) {
      handleFailure(result, { formName: 'rename', fields, title: 'No se pudo cambiar el nombre de usuario' });
      return;
    }
    await refreshView();
    const moved = Number(result.projects) || 0;
    const movedText = moved > 0
      ? ` Se ${moved === 1 ? 'migró 1 proyecto local' : `migraron ${moved} proyectos locales`} al nuevo perfil.`
      : '';
    showFeedback('ok', 'Usuario actualizado', `Tu cuenta ahora se llama «${result.profile}».${movedText}`);
  }

  async function handleChangePin(fields) {
    if (busy) return;
    clearErrors(fields);
    const currentCheck = validatePinInput(fields.pin.control.value);
    const nextCheck = validatePinInput(fields.pinNuevo.control.value);
    const repeat = String(fields.pinRepetido.control.value || '').trim();
    let focusTarget = null;
    if (!currentCheck.ok) {
      setFieldError(fields.pin, currentCheck.error);
      focusTarget = focusTarget || fields.pin.control;
    }
    if (!nextCheck.ok) {
      setFieldError(fields.pinNuevo, nextCheck.error);
      focusTarget = focusTarget || fields.pinNuevo.control;
    }
    if (nextCheck.ok && repeat !== nextCheck.value) {
      setFieldError(fields.pinRepetido, PROFILE_MESSAGES.pinMismatch);
      focusTarget = focusTarget || fields.pinRepetido.control;
    }
    if (focusTarget) {
      setStatus('pin', 'error', 'Revisa los campos marcados.');
      focusTarget.focus({ preventScroll: true });
      return;
    }
    const result = await runFlow('pin', 'Cambiando PIN…', () => changePinFlow({
      pin: fields.pin.control.value,
      pinNuevo: fields.pinNuevo.control.value,
      pinRepetido: fields.pinRepetido.control.value,
    }));
    if (!result.ok) {
      handleFailure(result, { formName: 'pin', fields, title: 'No se pudo cambiar el PIN' });
      return;
    }
    fields.pin.control.value = '';
    fields.pinNuevo.control.value = '';
    fields.pinRepetido.control.value = '';
    setStatus('pin', 'ok', 'PIN actualizado.');
    showFeedback('ok', 'PIN actualizado', 'Tu PIN se cambió correctamente.');
  }

  async function handleLogout() {
    if (busy) return;
    const result = await runFlow('logout', 'Cerrando sesión…', () => logoutFlow());
    if (!result.ok) {
      handleFailure(result, { formName: 'logout', title: 'No se pudo cerrar sesión' });
      return;
    }
    await refreshView();
    showFeedback('ok', 'Sesión cerrada', 'El perfil activo es «Abierto». Tus proyectos de la cuenta siguen guardados en este dispositivo.');
  }

  async function handleDelete(fields) {
    if (busy) return;
    clearErrors(fields);
    const pinCheck = validatePinInput(fields.pin.control.value);
    if (!pinCheck.ok) {
      setFieldError(fields.pin, pinCheck.error);
      setStatus('delete', 'error', pinCheck.error);
      fields.pin.control.focus({ preventScroll: true });
      return;
    }
    const profile = root.dataset.accountProfile || '';
    let deleted = null;
    let failure = null;
    beginBusy('delete', 'Eliminando cuenta…');
    await confirmDialog({
      title: 'Eliminar cuenta',
      message: `Se eliminará la cuenta «${profile}», su hoja en Google Sheet y los proyectos locales de esta cuenta en este dispositivo. Esta acción no se puede deshacer.`,
      items: [
        'Se borra tu hoja en Google Sheet con sus proyectos y mediciones.',
        'Se borran los proyectos locales y los envíos pendientes de esta cuenta en este dispositivo.',
        'El perfil activo vuelve a «Abierto».',
      ],
      confirmLabel: 'Eliminar cuenta',
      cancelLabel: 'Cancelar',
      onConfirm: async () => {
        const result = await deleteAccountFlow({ pin: fields.pin.control.value });
        if (!result.ok) {
          failure = result;
          throw new Error(result.error || 'No se pudo eliminar la cuenta.');
        }
        deleted = result;
      },
    });
    endBusy();
    if (deleted) {
      await refreshView();
      showFeedback('ok', 'Cuenta eliminada', 'La cuenta y sus datos locales se eliminaron. El perfil activo volvió a «Abierto».');
      return;
    }
    if (failure) {
      setStatus('delete', 'error', failure.error || 'No se pudo eliminar la cuenta.');
      showFeedback('error', 'No se pudo eliminar la cuenta', failure.error || 'Error inesperado.');
    } else {
      setStatus('delete', '', '');
    }
  }

  function buildAccountCards() {
    const cards = [];
    const forms = {};
    const buttons = [];

    // Cambiar nombre de usuario
    const renameUser = makeInput({
      id: 'account-rename-user',
      label: 'Usuario nuevo',
      placeholder: '3 a 24: letras, números, . _ -',
      hint: 'El usuario anterior queda libre. Tus proyectos y envíos pendientes locales se conservan.',
    });
    const renamePin = makeInput({ id: 'account-rename-pin', kind: 'pin', label: 'PIN actual' });
    const renameFields = { usuarioNuevo: renameUser.field, pin: renamePin.field };
    const renameStatus = formStatus('rename');
    const renameBtn = makeSubmit('rename', 'Cambiar usuario', 'pencil', 'primary', () => handleRename(renameFields));
    buttons.push(renameBtn);
    const renameCard = card({
      title: 'Cambiar nombre de usuario',
      subtitle: 'Cambia el nombre de tu cuenta. También se renombra tu hoja y se migran los proyectos y la cola locales a la nueva clave.',
      className: 'account-card',
      body: makeForm('rename', [
        renameUser.field.wrap,
        renamePin.field.wrap,
        renameStatus,
        actionsRow(renameBtn),
      ], () => handleRename(renameFields)),
    });
    forms.rename = { status: renameStatus, fields: renameFields };
    cards.push(renameCard);

    // Cambiar PIN
    const pinCurrent = makeInput({ id: 'account-pin-current', kind: 'pin', label: 'PIN actual' });
    const pinNew = makeInput({ id: 'account-pin-new', kind: 'pin', label: 'PIN nuevo' });
    const pinRepeat = makeInput({ id: 'account-pin-repeat', kind: 'pin', label: 'Repetir PIN nuevo' });
    const pinFields = {
      pin: pinCurrent.field,
      pinNuevo: pinNew.field,
      pinRepetido: pinRepeat.field,
    };
    const pinStatus = formStatus('pin');
    const pinBtn = makeSubmit('pin', 'Cambiar PIN', 'check', 'primary', () => handleChangePin(pinFields));
    buttons.push(pinBtn);
    const pinCard = card({
      title: 'Cambiar PIN',
      subtitle: 'Actualiza el PIN de 4 dígitos de tu cuenta y el guardado en este dispositivo para sincronizar.',
      className: 'account-card',
      body: makeForm('pin', [
        pinCurrent.field.wrap,
        pinNew.field.wrap,
        pinRepeat.field.wrap,
        pinStatus,
        actionsRow(pinBtn),
      ], () => handleChangePin(pinFields)),
    });
    forms.pin = { status: pinStatus, fields: pinFields };
    cards.push(pinCard);

    // Cerrar sesión
    const logoutBtn = button({
      label: 'Cerrar sesión',
      iconName: 'arrow-left',
      variant: 'secondary',
      className: 'account-form__logout',
      onClick: () => { handleLogout(); },
    });
    logoutBtn.dataset.accountSubmit = 'logout';
    buttons.push(logoutBtn);
    const logoutCard = card({
      title: 'Cerrar sesión',
      subtitle: 'Vuelve al perfil «Abierto». Los proyectos de esta cuenta quedan guardados en este dispositivo (reaparecen al iniciar sesión de nuevo) y el PIN guardado se borra.',
      className: 'account-card',
      body: el('div', { class: 'account-session-actions' }, logoutBtn),
    });
    forms.logout = { status: null, fields: {} };
    cards.push(logoutCard);

    // Eliminar cuenta
    const deletePin = makeInput({
      id: 'account-delete-pin',
      kind: 'pin',
      label: 'PIN actual',
      hint: 'Pide confirmación antes de borrar la hoja en Google Sheet y los datos locales.',
    });
    const deleteFields = { pin: deletePin.field };
    const deleteStatus = formStatus('delete');
    const deleteBtn = makeSubmit('delete', 'Eliminar cuenta', 'trash', 'danger', () => handleDelete(deleteFields));
    deleteBtn.classList.add('account-form__delete');
    buttons.push(deleteBtn);
    const deleteCard = card({
      title: 'Eliminar cuenta',
      subtitle: 'Borra tu hoja en Google Sheet, tus proyectos locales y los envíos pendientes de esta cuenta en este dispositivo. No se puede deshacer.',
      className: 'account-card account-card--danger',
      body: makeForm('delete', [
        deletePin.field.wrap,
        deleteStatus,
        actionsRow(deleteBtn),
      ], () => handleDelete(deleteFields)),
    });
    forms.delete = { status: deleteStatus, fields: deleteFields };
    cards.push(deleteCard);

    wireClear('rename', renameFields);
    wireClear('pin', pinFields);
    wireClear('delete', deleteFields);
    return { nodes: cards, buttons, forms };
  }

  // --- Render ------------------------------------------------------------------

  function paint(session) {
    const hasAccount = Boolean(session && session.hasAccount && session.profile);
    const profile = hasAccount ? session.profile : '';
    root.dataset.accountState = hasAccount ? 'account' : 'open';
    root.dataset.accountProfile = profile;
    stateNode.textContent = hasAccount ? profile : 'Abierto';
    stateNode.dataset.account = hasAccount ? 'true' : 'false';
    stateHint.textContent = hasAccount
      ? `Sesión iniciada como «${profile}». Ves y envías los proyectos de esta cuenta; los del perfil «Abierto» siguen guardados aparte.`
      : 'Abierto (local): los proyectos se guardan solo en este dispositivo y no se envían a Google Sheet. Crea una cuenta o inicia sesión para tener tu propia hoja y enviar.';
    controls = hasAccount ? buildAccountCards() : buildOpenCards();
    replaceContent(formsHost, controls.nodes);
    syncButtons();
  }

  async function refreshView() {
    let session;
    try {
      session = await getActiveSession();
    } catch (err) {
      session = { profile: '', hasAccount: false };
    }
    paint(session);
  }

  refreshView();

  return {
    element: root,
    refresh: refreshView,
  };
}
