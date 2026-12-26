// Usage instructions of the "Notas y Cálculo" screen: center panel view opened
// from the note emblem / "Instrucciones" rail item (route .../note/<id>/instrucciones).
// Static, sober help document with the real button names of the screen.
// Reuses the shared instructions styles of calcs.css; pure DOM builder.

import { el } from '../core/dom.js';

function key(text) {
  return el('strong', { class: 'calcs-instructions__key' }, text);
}

const STEPS = Object.freeze([
  Object.freeze([
    'En la pestaña ', { key: '«Nota»' }, ' escribe las notas de la visita: se guardan solas a los pocos segundos o con ',
    { key: '«Guardar nota»' }, '.',
  ]),
  Object.freeze([
    'Pulsa ', { key: '«Cálculo»' }, ' para crear un cálculo: escribe el ', { key: '«Nombre»' },
    ' (obligatorio; se propone «Medida N») y usa la calculadora de campo a pantalla completa con su teclado en pantalla para obtener el total con su magnitud (longitud, área, volumen, unidad o peso). Toca directamente la unidad o magnitud: por ejemplo «2.5» + «Pie²», «30» + «Pulgada» o «24» + «Unidad»; la tecla «2nd» cambia al juego secundario («Yarda²», «Yarda³», «Galón», «Litro», «Pie tablar», «Libra», «Tonelada», «Kilogramo»). En proyectos métricos también están «Metro», «Metro²» y «Metro³».',
  ]),
  Object.freeze([
    'Los cálculos aparecen como bloques en la pestaña ', { key: '«Cálculos»' },
    ' con el nombre y el total con su magnitud. Cada bloque tiene ', { key: '«Material»' }, ', ',
    { key: '«Desglose»' }, ', ', { key: '«Editar»' }, ', ', { key: '«Duplicar»' }, ' y ', { key: '«Eliminar»' }, '.',
  ]),
  Object.freeze([
    'Toca un bloque o ', { key: '«Desglose»' }, ' para abrir su detalle: ', { key: '«Datos del cálculo»' },
    ' con el total con su magnitud (por ejemplo «Total · Área 125.00 sq ft») y la tabla de materiales (material, cantidad exacta, compra redondeada, precio unitario y monto).',
  ]),
  Object.freeze([
    'Toca ', { key: '«Editar»' }, ' para cambiar el nombre, el total o su magnitud con la misma calculadora. Si cambias de magnitud, la app avisa y elimina las líneas de material incompatibles; las compatibles se recalculan con el nuevo total.',
  ]),
  Object.freeze([
    'En el detalle, ', { key: '«Material»' }, ' ofrece solo materiales visibles compatibles con la magnitud del cálculo. Si la receta necesita datos (por ejemplo el ',
    { key: '«Rendimiento por Piece»' }, ' de un madero para área de pared (sq ft por pieza)), el formulario los pide antes de guardar y permite personalizar parámetros y precio solo para esa línea.',
  ]),
  Object.freeze([
    'Toca una fila de material de la tabla (o su botón ', { key: '«Personalizar»' }, ') y en el panel derecho verás el bloque ',
    { key: '«Detalle de compra»' }, ' de solo lectura y la configuración de la línea; cambia lo que necesites y pulsa ',
    { key: '«Guardar cambios»' }, '.',
  ]),
  Object.freeze([
    'En ', { key: '«Costos»' }, ' activa ', { key: '«Incluir en totales»' }, ' y consulta las líneas de materiales, el subtotal, el aviso de líneas sin cotizar y cómo suma la nota en los costos y totales del proyecto.',
  ]),
]);

const TIPS = Object.freeze([
  Object.freeze([
    'Un cálculo no depende del dibujo ni de paredes, pisos o espacios: guarda solo su total con su magnitud y el nombre que le pongas.',
  ]),
  Object.freeze([
    'La calculadora muestra el resultado en las unidades del proyecto. Cada número se interpreta en la unidad o magnitud que toques: «Pie», «Pulgada», «Pie²», «Pulgada²», «Pie³», «Pulgada³» y «Unidad» están siempre disponibles; «2nd» cambia a «Yarda²», «Yarda³», «Galón», «Litro», «Pie tablar», «Libra», «Tonelada» y «Kilogramo» (al usar una tecla secundaria vuelve sola al juego primario). En proyectos métricos se añaden «Metro», «Metro²» y «Metro³». Acepta también operaciones como 12.5 × 10 con «Pie» (área), 2.5 + 5 con «Pie²» o 50 + 50 con «Libra».',
  ]),
  Object.freeze([
    'Un total de Unidad (EA) cuenta piezas o unidades; los maderos de estructura rinden 1 EA por unidad de compra en cálculos de Unidad. En cálculos de área usan un rendimiento aproximado por sq ft de pared (el montante 2x4 a 16" o.c. y la solera 2x6 superior e inferior); es una estimación, no un cálculo exacto: no descuenta vanos, esquinas ni refuerzos.',
  ]),
  Object.freeze([
    'Una medición de Notas y Cálculo cuenta en los totales del proyecto cuando está incluida en totales y tiene al menos un cálculo manual.',
  ]),
  Object.freeze([
    'Los valores se muestran en las unidades del proyecto; el dinero siempre en $ (USD).',
  ]),
  Object.freeze([
    'Las líneas sin precio se marcan ', { key: '«Sin cotizar»' }, ' y nunca bloquean los totales.',
  ]),
  Object.freeze([
    { key: '«Materiales de Exactus»' }, ' (al final del riel) guarda las preconfiguraciones globales de materiales, compartidas entre todos los proyectos.',
  ]),
]);

function richText(parts) {
  return parts.map((part) => (typeof part === 'string' ? part : key(part.key)));
}

export function createNoteInstructionsView() {
  const steps = el('ol', { class: 'calcs-instructions__steps' },
    STEPS.map((parts) => el('li', { class: 'calcs-instructions__step' }, richText(parts))));
  const tips = el('ul', { class: 'calcs-instructions__tips' },
    TIPS.map((parts) => el('li', { class: 'calcs-instructions__tip' }, richText(parts))));

  const element = el('article', {
    class: 'calcs-instructions',
    'data-note-instructions': '',
    'aria-labelledby': 'note-instructions-title',
  },
  el('header', { class: 'calcs-instructions__head' },
    el('span', { class: 'kicker' }, 'Guía rápida'),
    el('h1', { class: 'calcs-instructions__title', id: 'note-instructions-title' }, 'Cómo usar Notas y Cálculo'),
    el('p', { class: 'calcs-instructions__intro' },
      'Esta pantalla guarda las notas de la visita y calcula totales con su magnitud (longitud, área, volumen, unidad o peso) para materiales, costos y totales.')),
  el('section', {
    class: 'calcs-instructions__section',
    'aria-labelledby': 'note-instructions-steps-title',
  },
  el('h2', { class: 'calcs-instructions__section-title', id: 'note-instructions-steps-title' }, 'Pasos'),
  steps),
  el('section', {
    class: 'calcs-instructions__section calcs-instructions__section--tips',
    'aria-labelledby': 'note-instructions-tips-title',
  },
  el('h2', { class: 'calcs-instructions__section-title', id: 'note-instructions-tips-title' }, 'Tips'),
  tips));

  return { element };
}
