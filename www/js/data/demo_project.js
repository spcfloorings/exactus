// Demo project factory: a ready-to-open sample with one measurement of each
// mode (note and measured). The measured plan carries a small sample
// kitchen rebuilt for the structural redesign so the whole flow is visible
// out of the box:
//   - closed space "Cocina" 12 x 10 ft marked as Piso (area 120 sq ft,
//     perimeter 44 ft) and rectangle "Cielo — Cocina" 12 x 10 ft marked as
//     Cielo (area 120 sq ft, perimeter 44 ft);
//   - 4 chained walls sharing exact vertices (44 ft total, 8 ft high):
//     north with 2 faces and a 3 x 4 ft window, south with a 32" x 80" door,
//     east and west with 1 face;
//   - one manual dimension (depth);
//   - realized calculations: area_floor, area_ceiling, perimeter_floor,
//     wall_area_face, wall_area_all, wall_length and wall_angles;
//   - material lines per calculation with priced and unpriced ("Sin cotizar")
//     examples, using the English seed catalog (data/materials_seed.js):
//     Luxury Vinyl Plank 7.5 in x 48 in (coverage 20 sq ft/box, 10 % merma,
//     42.50 USD), Blown-In Fiberglass 27.5 lb on the ceiling (coverage 68.5
//     sq ft/bag, 5 % merma, unpriced), Drywall 1/2 in x 4 ft x 8 ft (4 x 8 ft
//     sheet, 10 % merma, 12.75 USD) and Interior Latex Paint 1 gal (2 coats,
//     350 sq ft/gal, 5 % merma, whole gallon, 38.00 USD). Framing materials
//     (e.g. 2x4 Stud) are catalog/price only since seed v4, so the demo has
//     no framing line on wall_length.
// Expected demo figures (canonical): area_floor 120 sq ft; wall_area_face
// 322.22 sq ft; wall_area_all 406.22 sq ft; wall_length 44 ft. Priced lines:
// Luxury Vinyl Plank 7 boxes x 42.50 = 297.50; Drywall 14 sheets x 12.75 =
// 178.50; Interior Latex Paint 3 gallons x 38.00 = 114.00 (subtotal 590.00,
// 1 line unpriced: Blown-In Fiberglass 2 bags).
// Projects/demos saved earlier keep their own line snapshots (old Spanish
// names/units) and still load and calculate unchanged; only newly seeded
// demo projects use the English seed references.

import { createMeasurement, createProject } from '../core/model.js';

export const DEMO_PROJECT_NAME = 'Casa modelo — Planta baja';

const DEMO_WALL_THICKNESS_FT = 0.5;
const DEMO_WALL_HEIGHT_FT = 8;

const DEMO_KITCHEN_DRAWING = Object.freeze({
  rooms: [
    {
      id: 'demo-room-kitchen',
      name: 'Cocina',
      surface: 'floor',
      points: [
        { x: 0, y: 0 },
        { x: 12, y: 0 },
        { x: 12, y: 10 },
        { x: 0, y: 10 },
      ],
    },
  ],
  walls: [
    {
      id: 'demo-wall-north', name: 'Pared norte', a: { x: 0, y: 0 }, b: { x: 12, y: 0 },
      thickness: DEMO_WALL_THICKNESS_FT, height: DEMO_WALL_HEIGHT_FT, faces: 2,
    },
    {
      id: 'demo-wall-east', name: 'Pared este', a: { x: 12, y: 0 }, b: { x: 12, y: 10 },
      thickness: DEMO_WALL_THICKNESS_FT, height: DEMO_WALL_HEIGHT_FT, faces: 1,
    },
    {
      id: 'demo-wall-south', name: 'Pared sur', a: { x: 12, y: 10 }, b: { x: 0, y: 10 },
      thickness: DEMO_WALL_THICKNESS_FT, height: DEMO_WALL_HEIGHT_FT, faces: 1,
    },
    {
      id: 'demo-wall-west', name: 'Pared oeste', a: { x: 0, y: 10 }, b: { x: 0, y: 0 },
      thickness: DEMO_WALL_THICKNESS_FT, height: DEMO_WALL_HEIGHT_FT, faces: 1,
    },
  ],
  openings: [
    {
      id: 'demo-opening-door', name: 'Puerta 1', wallId: 'demo-wall-south', type: 'door',
      offset: 3, width: 32 / 12, height: 80 / 12, sill: 0,
    },
    {
      id: 'demo-opening-window', name: 'Ventana 1', wallId: 'demo-wall-north', type: 'window',
      offset: 9, width: 3, height: 4, sill: 3,
    },
  ],
  dimensions: [
    {
      id: 'demo-dimension-depth', name: 'Cota 1',
      a: { x: 0, y: 0 }, b: { x: 0, y: 10 }, offset: -1.5,
    },
  ],
  shapes: [
    {
      id: 'demo-shape-ceiling',
      name: 'Cielo — Cocina',
      type: 'rect',
      surface: 'ceiling',
      points: [{ x: 0, y: 0 }, { x: 12, y: 10 }],
      closed: true,
    },
  ],
});

// Realized calculations (order of appearance in the Cálculos tab).
const DEMO_CALCULATIONS = Object.freeze([
  Object.freeze({ id: 'demo-calc-area-floor', calcId: 'area_floor' }),
  Object.freeze({ id: 'demo-calc-area-ceiling', calcId: 'area_ceiling' }),
  Object.freeze({ id: 'demo-calc-perimeter-floor', calcId: 'perimeter_floor' }),
  Object.freeze({ id: 'demo-calc-wall-face', calcId: 'wall_area_face' }),
  Object.freeze({ id: 'demo-calc-wall-all', calcId: 'wall_area_all' }),
  Object.freeze({ id: 'demo-calc-wall-length', calcId: 'wall_length' }),
  Object.freeze({ id: 'demo-calc-wall-angles', calcId: 'wall_angles' }),
]);

// Material line snapshots (exact/purchase are recalculated on normalization).
// Ids, names, units and configs mirror the English seed catalog.
const DEMO_MATERIAL_LINES = Object.freeze([
  {
    id: 'demo-line-floor', calcId: 'area_floor',
    materialId: 'luxury-vinyl-plank-7-5x48', catalogId: 'luxury-vinyl-plank-7-5x48',
    name: 'Luxury Vinyl Plank 7.5 in x 48 in', mode: 'coverage',
    params: { coverageAmount: 20, mermaPct: 10, rounding: 'ceil' },
    unit: 'Box', unitPrice: 42.5, currency: 'USD',
  },
  {
    id: 'demo-line-ceiling', calcId: 'area_ceiling',
    materialId: 'blown-in-fiberglass-27-5-lb', catalogId: 'blown-in-fiberglass-27-5-lb',
    name: 'Blown-In Fiberglass 27.5 lb', mode: 'coverage',
    params: { coverageAmount: 68.5, mermaPct: 5, rounding: 'ceil' },
    unit: 'Bag', unitPrice: null, currency: 'USD',
  },
  {
    id: 'demo-line-drywall', calcId: 'wall_area_all',
    materialId: 'drywall-1-2-4x8', catalogId: 'drywall-1-2-4x8',
    name: 'Drywall 1/2 in x 4 ft x 8 ft', mode: 'sheet',
    params: { sheetWidth: 4, sheetHeight: 8, mermaPct: 10, rounding: 'ceil' },
    unit: 'Sheet', unitPrice: 12.75, currency: 'USD',
  },
  {
    id: 'demo-line-paint', calcId: 'wall_area_all',
    materialId: 'interior-latex-paint-1-gal', catalogId: 'interior-latex-paint-1-gal',
    name: 'Interior Latex Paint 1 gal (Eggshell/Flat)', mode: 'paint',
    params: { coats: 2, coveragePerGallon: 350, mermaPct: 5, rounding: 'gallon' },
    unit: 'Gallon', unitPrice: 38, currency: 'USD',
  },
]);

export function createDemoProject(overrides = {}) {
  const note = createMeasurement({
    title: 'Notas de la visita',
    mode: 'note',
    includeInTotals: false,
    noteText: [
      'Revisar humedad en la pared norte antes de instalar el drywall.',
      'Confirmar con el cliente la altura del cielo raso (8 ft 6 in).',
      'Revisar de nuevo la ventana de la cocina si se cambia el marco.',
    ].join('\n'),
  });

  const measured = createMeasurement({
    title: 'Plano — Cocina',
    mode: 'measured',
    includeInTotals: true,
    hasDrawing: true,
    drawing: DEMO_KITCHEN_DRAWING,
    calculations: DEMO_CALCULATIONS,
    materialLines: DEMO_MATERIAL_LINES,
  });

  return createProject({
    name: DEMO_PROJECT_NAME,
    description: 'Proyecto de ejemplo sin conexión: una nota de visita y un plano con cálculos, materiales y costos.',
    client: 'Cliente de ejemplo',
    address: 'Calle Ejemplo 120',
    unitSystem: 'ft_in_frac',
    pricingConfig: {
      currency: 'USD',
      includeCostsInPdf: true,
      taxPct: 0,
      laborOrAdjustment: 0,
    },
    measurements: [note, measured],
    ...overrides,
  });
}
