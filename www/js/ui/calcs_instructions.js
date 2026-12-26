// Usage instructions of the "Cálculos" screen: center panel view opened from
// the calculator emblem at the top of the left navigation rail (route
// .../calcs/instrucciones). Static, sober help document with the title, an
// intro, numbered steps and tips that use the real button names of the
// screen. Pure DOM builder (no state, storage or dialogs); the center panel
// (.calcs-center__body) provides the scroll.

import { el } from '../core/dom.js';

function key(text) {
  return el('strong', { class: 'calcs-instructions__key' }, text);
}

// Each step/tip is a list of plain strings and { key } markers; markers are
// emphasized (bold) because they are the real UI labels quoted in the text.
const STEPS = Object.freeze([
  Object.freeze([
    'En ', { key: '«Cálculos disponibles»' }, ' (panel derecho) están los cálculos que puedes hacer con lo que dibujaste. Toca una cajita para ver qué calcula, qué elementos del dibujo toma y su total. Agrégalos con ',
    { key: '«Agregar»' }, ' o ', { key: '«Agregar todos»' }, '. En vertical, este panel se abre con el botón ', { key: '«Cálculos disponibles»' }, '.',
  ]),
  Object.freeze([
    'Los cálculos agregados aparecen como bloques en el centro. Toca un bloque o su botón ', { key: '«Desglose»' },
    ' para abrir su detalle: valor total, desglose por elemento y su tabla de materiales.',
  ]),
  Object.freeze([
    'En el detalle usa ', { key: '«+ Material»' }, ' para elegir un material compatible (con buscador). Se ofrecen solo los materiales visibles cuya magnitud (Área SF, Longitud LF, Volumen CF, Unidad EA o Peso LB) coincide con el cálculo; su rendimiento según el modo (rendimiento por unidad de compra, hoja, pintura, factor o receta manual) define la cantidad. Puedes agregarlo ',
    { key: '«Agregar tal cual»' }, ' con su preconfiguración o ', { key: '«Personalizar»' }, ' solo para esa línea del proyecto.',
  ]),
  Object.freeze([
    'Toca una fila de material de la tabla y en el panel derecho verás su configuración; cámbiala y pulsa ',
    { key: '«Guardar cambios»' }, ' para recalcular. ', { key: '«Personalizar»' }, ' y ', { key: '«Quitar»' },
    ' siguen en la fila. En vertical, la configuración se abre en el panel deslizable.',
  ]),
  Object.freeze([
    'En ', { key: '«Costos»' }, ' (riel izquierdo) ves el subtotal de la medición, el aviso de líneas sin cotizar y el interruptor ',
    { key: '«Incluir en totales»' }, '.',
  ]),
  Object.freeze([
    'Cada bloque tiene los botones ', { key: '«+ Material»' }, ', ', { key: '«Desglose»' }, ' y ', { key: '«Quitar»' },
    '; el detalle tiene ', { key: '«Volver»' }, ', ', { key: '«+ Material»' }, ' y ', { key: '«Quitar»' }, '. ',
    { key: '«Quitar»' }, ' elimina el cálculo y, si tiene materiales, avisa antes de eliminarlos.',
  ]),
]);

const TIPS = Object.freeze([
  Object.freeze([
    'Los cálculos siempre se hacen sobre el conjunto de elementos dibujados en esta medición. Si necesitas cálculos separados, crea otra medición.',
  ]),
  Object.freeze([
    'Los valores se muestran en las unidades del proyecto; el dinero siempre en $ (USD).',
  ]),
  Object.freeze([
    'Las líneas sin precio se marcan ', { key: '«Sin cotizar»' }, ' y nunca bloquean los totales ni el PDF.',
  ]),
  Object.freeze([
    'El ', { key: '«Detalle de compra»' }, ' de la línea muestra el rinde de la compra; en ', { key: '«Costos»' }, ' consultas el subtotal, el impuesto y los totales del proyecto.',
  ]),
  Object.freeze([
    'La Madera de estructura se ofrece en cálculos de área (rendimiento aproximado por sq ft de pared por pieza: montante 2x4 a 16" o.c. y solera 2x6; no es exacto, no descuenta vanos, esquinas ni refuerzos) y de Unidad (1 EA por pieza).',
  ]),
  Object.freeze([
    '¿Necesitas cálculos sin dibujo? En una medición de Notas y Cálculo pulsa ', { key: '«Cálculo»' }, ' y usa la calculadora de campo para obtener el total con su magnitud (longitud, área, volumen, unidad o peso); sus materiales se ofrecen por magnitud con su rendimiento y se suman a costos y totales.',
  ]),
  Object.freeze([
    'Al eliminar del dibujo un elemento que deja sin datos un cálculo agregado, la app avisa y elimina también ese cálculo y sus materiales.',
  ]),
  Object.freeze([
    { key: '«Materiales de Exactus»' }, ' (al final del riel izquierdo) guarda las preconfiguraciones globales de materiales, compartidas entre todos los proyectos.',
  ]),
  Object.freeze([
    'El emblema de la calculadora (arriba del riel) abre estas instrucciones.',
  ]),
]);

function richText(parts) {
  return parts.map((part) => (typeof part === 'string' ? part : key(part.key)));
}

export function createInstructionsView() {
  const steps = el('ol', { class: 'calcs-instructions__steps' },
    STEPS.map((parts) => el('li', { class: 'calcs-instructions__step' }, richText(parts))));
  const tips = el('ul', { class: 'calcs-instructions__tips' },
    TIPS.map((parts) => el('li', { class: 'calcs-instructions__tip' }, richText(parts))));

  const element = el('article', {
    class: 'calcs-instructions',
    'data-calcs-instructions': '',
    'aria-labelledby': 'calcs-instructions-title',
  },
  el('header', { class: 'calcs-instructions__head' },
    el('span', { class: 'kicker' }, 'Guía rápida'),
    el('h1', { class: 'calcs-instructions__title', id: 'calcs-instructions-title' }, 'Cómo usar Cálculos'),
    el('p', { class: 'calcs-instructions__intro' },
      'Esta pantalla convierte el dibujo de la medición en números, materiales y costos.')),
  el('section', {
    class: 'calcs-instructions__section',
    'aria-labelledby': 'calcs-instructions-steps-title',
  },
  el('h2', { class: 'calcs-instructions__section-title', id: 'calcs-instructions-steps-title' }, 'Pasos'),
  steps),
  el('section', {
    class: 'calcs-instructions__section calcs-instructions__section--tips',
    'aria-labelledby': 'calcs-instructions-tips-title',
  },
  el('h2', { class: 'calcs-instructions__section-title', id: 'calcs-instructions-tips-title' }, 'Tips'),
  tips));

  return { element };
}
