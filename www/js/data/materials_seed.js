// Seed catalog of "Materiales de Exactus": residential remodeling materials
// for the US market. Material names and purchase units are in English (the
// way they appear on jobsites and material yards); descriptions and the rest
// of the UI stay in Spanish. Pure data module: no DOM, no storage, no fetch.
//
// Seed version (stored in storage meta key 'materialsSeedVersion'):
//   1 (implicit, no marker) = old six Spanish base materials
//     (mat_floor, mat_baseboard, mat_drywall, mat_lumber, mat_paint, mat_custom)
//   2 = this English catalog. On migration the six legacy base ids are removed
//     and these items are added; user-created materials are preserved as-is.
//   3 = researched DMV (MD/DC/VA) average prices (2026-12-21): 60 items carry
//     their average unit price in USD and 2 stay uncotized (null). The v2->v3
//     migration only refreshes unitPrice of seed items by id and preserves the
//     rest of each stored material (name, config, hidden, user edits).
//   4 = global material magnitudes + "Madera de estructura" flag: the 60
//     automatic materials carry framing: false and their derived magnitudes;
//     the 2 framing materials (2x4 Stud 92-5/8 in and 2x6 x 8 ft) become
//     framing: true, magnitudes ['length','count'], no applies and
//     config.mode 'manual' (catalog/price only, no automatic estimate).
//     v3->v4 refreshes the 62 seed items by id (preserving hidden and every
//     user-created material) and removes the legacy ids.
//   5 = manual recipe for "Madera de estructura": both framing items add
//     config.yieldAmount = yield per purchase piece in the calculation
//     magnitude (2x4 Stud 92-5/8 in = 7.71875 ft/piece; 2x6 x 8 ft = 8
//     ft/piece; merma 10 %, rounding ceil). The other 60 items are unchanged
//     (magnitudes area/length; no seed material covers volume yet).
//     v4->v5 refreshes the 62 seed items by id preserving hidden and every
//     user-created material; idempotent.
//   6 = framing yield based on wall area (approximate estimate, not exact):
//     both framing items use magnitudes ['area', 'count'] and sq ft/piece
//     yields (2x4 Stud 92-5/8 in = 10.6666666667 sq ft/piece = 16/12 x 8 ft
//     at 16 in o.c.; 2x6 x 8 ft = 32 sq ft/piece = top + bottom plates of an
//     8 ft wall), merma 10 %, rounding ceil, same Piece unit and prices, with
//     an approximation note in their descriptions. Count (Unidad) remains a
//     fixed 1 EA per piece. v5->v6 refreshes the 62 seed items by id preserving
//     hidden and user-created materials; idempotent.
//   7 = surface roles replace appliesTo: the 60 automatic materials convert
//     their curated calculation list to roles (floor | wall | ceiling | line)
//     with the same curation at role level; the 2 framing items keep roles [].
//     Magnitudes, yields (10.6666666667 / 32), prices, descriptions and notes
//     stay intact. v6->v7 refreshes the 62 seed items by id preserving hidden,
//     converts legacy appliesTo of user-created materials to roles, removes
//     legacy ids and is idempotent.
//
// Every item has the global material shape of data/material_presets.js:
//   { id, name, description, unit, unitPrice, currency: 'USD',
//     hidden: false, framing, magnitudes: [...], roles: [roleId...],
//     config: { mode, ...params, mermaPct, rounding } }
// unitPrice is the researched average price in USD (2 decimals) or null
// ("Sin cotizar") when no price was found; it stays editable per material.
// roles are floor | wall | ceiling | line; [] = General (todos). The seed
// groups below keep the curated calculation ids only to derive magnitudes and
// convert them to roles with the legacy map of core/roles.js.

import { rolesFromAppliesTo } from '../core/roles.js';
import { deriveMaterialMagnitudes, normalizeMaterialPreset } from './material_presets.js';

export const MATERIALS_SEED_VERSION = 7;
export const MATERIALS_SEED_META_KEY = 'materialsSeedVersion';

// Ids of the old six base materials created by the app; replaced by this seed
// on migration. User-created materials get fresh mat_* ids and never collide.
export const LEGACY_SEED_IDS = Object.freeze([
  'mat_floor',
  'mat_baseboard',
  'mat_drywall',
  'mat_lumber',
  'mat_paint',
  'mat_custom',
]);

const WALL_SURFACES = Object.freeze(['wall_area_face', 'wall_area_all', 'area_ceiling']);
const WALLS_AND_FLOOR = Object.freeze(['area_floor', 'wall_area_face', 'wall_area_all']);
const WALLS_ONLY = Object.freeze(['wall_area_face', 'wall_area_all']);
const FLOOR_ONLY = Object.freeze(['area_floor']);
const CEILING_ONLY = Object.freeze(['area_ceiling']);
const PERIM_FLOOR = Object.freeze(['perimeter_floor']);
const PERIM_CEILING = Object.freeze(['perimeter_ceiling']);
const STRAIGHT_RUNS = Object.freeze(['straight_runs']);

// Config builders: field names match data/material_presets.js exactly.
// coverageAmount / coveragePerGallon / sheet sizes are canonical sq ft / ft
// (factor and mermaPct plain numbers; there is no automatic framing mode).
const coverage = (coverageAmount, mermaPct) => ({
  mode: 'coverage', coverageAmount, mermaPct, rounding: 'ceil',
});
const sheet = (sheetWidth, sheetHeight, mermaPct) => ({
  mode: 'sheet', sheetWidth, sheetHeight, mermaPct, rounding: 'ceil',
});
const manual = (mermaPct, yieldAmount = null) => ({
  mode: 'manual', yieldAmount, mermaPct, rounding: 'ceil',
});
const paint = (coats, coveragePerGallon, mermaPct, rounding = 'gallon') => ({
  mode: 'paint', coats, coveragePerGallon, mermaPct, rounding,
});
const factor = (value, mermaPct) => ({
  mode: 'factor', factor: value, mermaPct, rounding: 'ceil',
});

function seedItem(id, name, description, unit, unitPrice, calcIds, config) {
  const framing = config.mode === 'manual';
  const curated = framing ? [] : calcIds;
  return Object.freeze({
    id,
    name,
    description,
    unit,
    unitPrice,
    currency: 'USD',
    hidden: false,
    framing,
    // Framing / "Madera de estructura": wall-area estimate (sq ft per piece)
    // plus Unidad (fixed 1 EA per piece); seed items never use length yields.
    magnitudes: framing ? ['area', 'count'] : deriveMaterialMagnitudes(config.mode, curated),
    roles: framing ? [] : rolesFromAppliesTo(curated),
    config: Object.freeze(config),
  });
}

export const MATERIALS_SEED = Object.freeze([
  // --- Drywall / finishing ---------------------------------------------------
  seedItem(
    'drywall-1-2-4x8',
    'Drywall 1/2 in x 4 ft x 8 ft',
    'Hoja de yeso de 1/2 in x 4 x 8 ft para paredes y cielo.',
    'Sheet', 13.52, WALL_SURFACES, sheet(4, 8, 10),
  ),
  seedItem(
    'drywall-5-8-4x8-type-x',
    'Drywall 5/8 in x 4 ft x 8 ft Type X',
    'Hoja de yeso tipo X de 5/8 in resistente al fuego, 4 x 8 ft.',
    'Sheet', 16.22, WALL_SURFACES, sheet(4, 8, 10),
  ),
  seedItem(
    'drywall-5-8-4x12-type-x',
    'Drywall 5/8 in x 4 ft x 12 ft Type X',
    'Hoja de yeso tipo X de 5/8 in resistente al fuego, 4 x 12 ft.',
    'Sheet', 22.74, WALL_SURFACES, sheet(4, 12, 10),
  ),
  seedItem(
    'drywall-1-2-4x8-moisture-mold-resistant',
    'Drywall 1/2 in x 4 ft x 8 ft Moisture & Mold Resistant',
    'Hoja de yeso de 1/2 in resistente a la humedad y al moho para zonas húmedas.',
    'Sheet', 19.15, WALLS_ONLY, sheet(4, 8, 10),
  ),
  seedItem(
    'joint-compound-all-purpose-4-5-gal',
    'Joint Compound All-Purpose 4.5 gal',
    'Cubeta de 4.5 gal de masilla multiuso para cintas y acabado de juntas.',
    'Pail', 23.63, WALL_SURFACES, coverage(450, 10),
  ),
  seedItem(
    'joint-compound-lightweight-3-5-gal',
    'Joint Compound Lightweight 3.5 gal',
    'Caja de 3.5 gal de masilla liviana para acabado de juntas.',
    'Box', 12.61, WALL_SURFACES, coverage(350, 10),
  ),
  seedItem(
    'joint-compound-setting-type-18-lb',
    'Joint Compound Setting-Type 18 lb',
    'Bolsa de 18 lb de masilla de fraguado rápido para juntas.',
    'Bag', 14.65, WALL_SURFACES, coverage(340, 10),
  ),
  seedItem(
    'paper-joint-tape-500-ft',
    'Paper Joint Tape 2-1/16 in x 500 ft',
    'Rollo de cinta de papel de 2-1/16 in x 500 ft para juntas de yeso.',
    'Roll', 8.85, WALL_SURFACES, coverage(1350, 10),
  ),
  seedItem(
    'fiberglass-mesh-tape-300-ft',
    'Fiberglass Mesh Tape 2 in x 300 ft',
    'Rollo de cinta de malla de fibra de vidrio de 2 in x 300 ft para juntas y parches.',
    'Roll', 12.67, WALL_SURFACES, coverage(800, 10),
  ),
  seedItem(
    'drywall-screws-6x1-1-4-5lb',
    'Drywall Screws #6 x 1-1/4 in (5 lb)',
    'Caja de 5 lb de tornillos para yeso #6 x 1-1/4 in; rinde unos 1,440 sq ft.',
    'Box', 24.77, WALL_SURFACES, factor(1 / 1440, 10),
  ),

  // --- Flooring ----------------------------------------------------------------
  seedItem(
    'luxury-vinyl-plank-7-5x48',
    'Luxury Vinyl Plank 7.5 in x 48 in',
    'Caja de piso vinílico tipo plank de 7.5 in x 48 in; cubre 20 sq ft.',
    'Box', 69.32, FLOOR_ONLY, coverage(20, 10),
  ),
  seedItem(
    'laminate-flooring-8mm',
    'Laminate Flooring 8 mm',
    'Caja de piso laminado de 8 mm; cubre 20 sq ft.',
    'Box', 40.14, FLOOR_ONLY, coverage(20, 10),
  ),
  seedItem(
    'ceramic-porcelain-tile-12x12',
    'Ceramic/Porcelain Tile 12 in x 12 in',
    'Caja de loseta cerámica o porcelánica de 12 x 12 in; cubre 15 sq ft. También para paredes.',
    'Box', 31.18, WALLS_AND_FLOOR, coverage(15, 10),
  ),
  seedItem(
    'porcelain-tile-12x24',
    'Porcelain Tile 12 in x 24 in',
    'Caja de loseta porcelánica de 12 x 24 in; cubre 16 sq ft. También para paredes.',
    'Box', 38.17, WALLS_AND_FLOOR, coverage(16, 10),
  ),
  seedItem(
    'thinset-mortar-50-lb',
    'Thinset Mortar 50 lb',
    'Bolsa de 50 lb de mortero adhesivo (thinset) para loseta en piso y pared.',
    'Bag', 20.99, WALLS_AND_FLOOR, coverage(60, 10),
  ),
  seedItem(
    'sanded-grout-10-lb',
    'Sanded Grout 10 lb',
    'Bolsa de 10 lb de lechada con arena para juntas de loseta.',
    'Bag', 20.94, WALLS_AND_FLOOR, coverage(150, 10),
  ),
  seedItem(
    'cement-backer-board-1-2-3x5',
    'Cement Backer Board 1/2 in x 3 ft x 5 ft',
    'Hoja de backer board de cemento de 1/2 in, 3 x 5 ft, para base de loseta.',
    'Sheet', 20.47, WALLS_AND_FLOOR, sheet(3, 5, 10),
  ),
  seedItem(
    'flooring-underlayment-3x33-4',
    'Flooring Underlayment 3 ft x 33.4 ft',
    'Rollo de base para piso de 3 ft x 33.4 ft; cubre 100 sq ft.',
    'Roll', 48.66, FLOOR_ONLY, coverage(100, 5),
  ),
  seedItem(
    'solid-hardwood-flooring-3-4-3-1-4',
    'Solid Hardwood Flooring 3/4 in x 3-1/4 in',
    'Caja de piso de madera maciza de 3/4 in x 3-1/4 in; cubre 20 sq ft.',
    'Box', 111.56, FLOOR_ONLY, coverage(20, 10),
  ),
  seedItem(
    'carpet-broadloom-12-ft',
    'Carpet (Broadloom 12 ft)',
    'Alfombra residencial en rollo de 12 ft de ancho; 1 sq yd cubre 9 sq ft.',
    'Sq Yd', 19.81, FLOOR_ONLY, coverage(9, 10),
  ),
  seedItem(
    'floor-patch-leveler-25-lb',
    'Floor Patch & Leveler 25 lb',
    'Bolsa de 25 lb de parche y nivelador para piso; cubre 30 sq ft.',
    'Bag', 20.92, FLOOR_ONLY, coverage(30, 10),
  ),
  seedItem(
    'self-leveling-underlayment-50-lb',
    'Self-Leveling Underlayment 50 lb',
    'Bolsa de 50 lb de autonivelante para piso; cubre 47 sq ft.',
    'Bag', 40.75, FLOOR_ONLY, coverage(47, 10),
  ),
  seedItem(
    'stair-nose-8-ft',
    'Stair Nose 8 ft',
    'Pieza de nariz de escalón de 8 ft para transiciones de piso.',
    'Piece', 49.57, STRAIGHT_RUNS, coverage(8, 5),
  ),
  seedItem(
    't-molding-8-ft',
    'T-Molding 8 ft',
    'Pieza de perfil T de 8 ft para uniones entre pisos.',
    'Piece', 25.64, STRAIGHT_RUNS, coverage(8, 5),
  ),

  // --- Moldings (coverage = piece length in ft) --------------------------------
  seedItem(
    'baseboard-mdf-5-1-4-8-ft',
    'Baseboard MDF 5-1/4 in x 8 ft',
    'Pieza de zócalo de MDF de 5-1/4 in x 8 ft.',
    'Piece', 18.14, PERIM_FLOOR, coverage(8, 10),
  ),
  seedItem(
    'baseboard-mdf-5-1-4-10-ft',
    'Baseboard MDF 5-1/4 in x 10 ft',
    'Pieza de zócalo de MDF de 5-1/4 in x 10 ft.',
    'Piece', null, PERIM_FLOOR, coverage(10, 10),
  ),
  seedItem(
    'baseboard-mdf-5-1-4-12-ft',
    'Baseboard MDF 5-1/4 in x 12 ft',
    'Pieza de zócalo de MDF de 5-1/4 in x 12 ft.',
    'Piece', 19.78, PERIM_FLOOR, coverage(12, 10),
  ),
  seedItem(
    'baseboard-mdf-5-1-4-16-ft',
    'Baseboard MDF 5-1/4 in x 16 ft',
    'Pieza de zócalo de MDF de 5-1/4 in x 16 ft.',
    'Piece', 23.76, PERIM_FLOOR, coverage(16, 10),
  ),
  seedItem(
    'baseboard-mdf-5-1-4-20-ft',
    'Baseboard MDF 5-1/4 in x 20 ft',
    'Pieza de zócalo de MDF de 5-1/4 in x 20 ft.',
    'Piece', null, PERIM_FLOOR, coverage(20, 10),
  ),
  seedItem(
    'shoe-molding-8-ft',
    'Shoe Molding 1/2 in x 3/4 in x 8 ft',
    'Pieza de moldura de zapata de 1/2 in x 3/4 in x 8 ft para la base del zócalo.',
    'Piece', 7.88, PERIM_FLOOR, coverage(8, 10),
  ),
  seedItem(
    'shoe-molding-12-ft',
    'Shoe Molding 1/2 in x 3/4 in x 12 ft',
    'Pieza de moldura de zapata de 1/2 in x 3/4 in x 12 ft para la base del zócalo.',
    'Piece', 9.41, PERIM_FLOOR, coverage(12, 10),
  ),
  seedItem(
    'shoe-molding-16-ft',
    'Shoe Molding 1/2 in x 3/4 in x 16 ft',
    'Pieza de moldura de zapata de 1/2 in x 3/4 in x 16 ft para la base del zócalo.',
    'Piece', 8.27, PERIM_FLOOR, coverage(16, 10),
  ),
  seedItem(
    'quarter-round-8-ft',
    'Quarter Round 3/4 in x 3/4 in x 8 ft',
    'Pieza de cuarto de caña de 3/4 in x 3/4 in x 8 ft para remates de piso.',
    'Piece', 9.97, PERIM_FLOOR, coverage(8, 10),
  ),
  seedItem(
    'quarter-round-12-ft',
    'Quarter Round 3/4 in x 3/4 in x 12 ft',
    'Pieza de cuarto de caña de 3/4 in x 3/4 in x 12 ft para remates de piso.',
    'Piece', 10.28, PERIM_FLOOR, coverage(12, 10),
  ),
  seedItem(
    'quarter-round-16-ft',
    'Quarter Round 3/4 in x 3/4 in x 16 ft',
    'Pieza de cuarto de caña de 3/4 in x 3/4 in x 16 ft para remates de piso.',
    'Piece', 12.85, PERIM_FLOOR, coverage(16, 10),
  ),
  seedItem(
    'crown-molding-8-ft',
    'Crown Molding 3-5/8 in x 8 ft',
    'Pieza de moldura de corona de 3-5/8 in x 8 ft para la unión de pared y cielo.',
    'Piece', 18.26, PERIM_CEILING, coverage(8, 15),
  ),
  seedItem(
    'crown-molding-12-ft',
    'Crown Molding 3-5/8 in x 12 ft',
    'Pieza de moldura de corona de 3-5/8 in x 12 ft para la unión de pared y cielo.',
    'Piece', 14.57, PERIM_CEILING, coverage(12, 15),
  ),
  seedItem(
    'crown-molding-16-ft',
    'Crown Molding 3-5/8 in x 16 ft',
    'Pieza de moldura de corona de 3-5/8 in x 16 ft para la unión de pared y cielo.',
    'Piece', 18.05, PERIM_CEILING, coverage(16, 15),
  ),
  seedItem(
    'chair-rail-mdf-8-ft',
    'Chair Rail MDF 2-1/4 in x 8 ft',
    'Pieza de moldura de silla (chair rail) de MDF de 2-1/4 in x 8 ft para pared.',
    'Piece', 13.99, PERIM_FLOOR, coverage(8, 10),
  ),
  seedItem(
    'chair-rail-mdf-12-ft',
    'Chair Rail MDF 2-1/4 in x 12 ft',
    'Pieza de moldura de silla (chair rail) de MDF de 2-1/4 in x 12 ft para pared.',
    'Piece', 11.49, PERIM_FLOOR, coverage(12, 10),
  ),
  seedItem(
    'chair-rail-mdf-16-ft',
    'Chair Rail MDF 2-1/4 in x 16 ft',
    'Pieza de moldura de silla (chair rail) de MDF de 2-1/4 in x 16 ft para pared.',
    'Piece', 17.36, PERIM_FLOOR, coverage(16, 10),
  ),

  // --- Paint / finishes ----------------------------------------------------------
  seedItem(
    'interior-latex-paint-1-gal',
    'Interior Latex Paint 1 gal (Eggshell/Flat)',
    'Galón de pintura látex para interiores, acabado eggshell o mate; 2 manos.',
    'Gallon', 34.98, WALLS_ONLY, paint(2, 350, 5, 'gallon'),
  ),
  seedItem(
    'interior-latex-paint-5-gal',
    'Interior Latex Paint 5 gal (Eggshell/Flat)',
    'Cubeta de 5 gal de pintura látex para interiores, acabado eggshell o mate; 2 manos.',
    'Pail', 120.66, WALLS_ONLY, paint(2, 1750, 5, 'gallon'),
  ),
  seedItem(
    'ceiling-paint-1-gal',
    'Ceiling Paint 1 gal (Flat)',
    'Galón de pintura mate para cielo; 2 manos.',
    'Gallon', 31.98, CEILING_ONLY, paint(2, 350, 5, 'gallon'),
  ),
  seedItem(
    'interior-latex-primer-1-gal',
    'Interior Latex Primer 1 gal',
    'Galón de imprimador látex para interiores; 1 mano.',
    'Gallon', 22.04, WALL_SURFACES, paint(1, 300, 5, 'gallon'),
  ),
  seedItem(
    'drywall-primer-pva-1-gal',
    'Drywall Primer (PVA) 1 gal',
    'Galón de imprimador PVA para yeso nuevo; 1 mano.',
    'Gallon', 16.32, WALL_SURFACES, paint(1, 300, 5, 'gallon'),
  ),
  seedItem(
    'painters-tape-1-88-60-yd',
    "Painter's Tape 1.88 in x 60 yd",
    'Rollo de cinta de pintor de 1.88 in x 60 yd (180 ft) para bordes y protecciones.',
    'Roll', 8.92, STRAIGHT_RUNS, coverage(180, 15),
  ),

  // --- Framing / sheathing (framing items: manual recipe, wall-area estimate) ----
  seedItem(
    'stud-2x4-92-5-8',
    '2x4 Stud 92-5/8 in',
    'Pieza de montante de madera 2x4 de 92-5/8 in para entramado de pared. Rendimiento aproximado por sq ft de pared (estimado; no exacto: no descuenta vanos, esquinas, cabezales ni refuerzos).',
    'Piece', 3.77, [], manual(10, 10.6666666667),
  ),
  seedItem(
    'lumber-2x6-8-ft',
    '2x6 x 8 ft',
    'Pieza de madera 2x6 de 8 ft para entramado y refuerzos de pared. Rendimiento aproximado por sq ft de pared (estimado; no exacto: no descuenta vanos, esquinas, cabezales ni refuerzos).',
    'Piece', 8.91, [], manual(10, 32),
  ),
  seedItem(
    'osb-sheathing-7-16-4x8',
    'OSB Sheathing 7/16 in x 4 ft x 8 ft',
    'Hoja de OSB de 7/16 in, 4 x 8 ft, para forro de paredes y cielo.',
    'Sheet', 14.65, WALL_SURFACES, sheet(4, 8, 10),
  ),
  seedItem(
    'plywood-subfloor-3-4-4x8-tg',
    'Plywood Subfloor 3/4 in x 4 ft x 8 ft T&G',
    'Hoja de contrachapado para subpiso de 3/4 in, 4 x 8 ft, machihembrada (T&G).',
    'Sheet', 53.87, FLOOR_ONLY, sheet(4, 8, 10),
  ),

  // --- Insulation / barriers ---------------------------------------------------------
  seedItem(
    'fiberglass-batt-r13-15x93',
    'Fiberglass Batt R-13 15 in x 93 in',
    'Bolsa de lana de vidrio R-13 en paneles de 15 x 93 in; cubre 106.56 sq ft. Para paredes.',
    'Bag', 62.46, WALLS_ONLY, coverage(106.56, 5),
  ),
  seedItem(
    'fiberglass-batt-r19-15x93',
    'Fiberglass Batt R-19 15 in x 93 in',
    'Bolsa de lana de vidrio R-19 en paneles de 15 x 93 in; cubre 87.18 sq ft. Para paredes.',
    'Bag', 67.77, WALLS_ONLY, coverage(87.18, 5),
  ),
  seedItem(
    'fiberglass-batt-r30-16x48',
    'Fiberglass Batt R-30 16 in x 48 in',
    'Bolsa de lana de vidrio R-30 en paneles de 16 x 48 in; cubre 58.66 sq ft. Para cielo.',
    'Bag', 60.03, CEILING_ONLY, coverage(58.66, 5),
  ),
  seedItem(
    'blown-in-fiberglass-27-5-lb',
    'Blown-In Fiberglass 27.5 lb',
    'Bolsa de 27.5 lb de fibra de vidrio soplada para cielo; cubre 68.5 sq ft.',
    'Bag', 55.69, CEILING_ONLY, coverage(68.5, 5),
  ),
  seedItem(
    'rigid-foam-board-1-in-4x8',
    'Rigid Foam Board 1 in x 4 ft x 8 ft',
    'Hoja de espuma rígida de 1 in, 4 x 8 ft, para aislamiento de paredes y cielo.',
    'Sheet', 17.10, WALL_SURFACES, sheet(4, 8, 10),
  ),
  seedItem(
    'vapor-barrier-6-mil-10x100',
    'Vapor Barrier 6 mil x 10 ft x 100 ft',
    'Rollo de barrera de vapor de 6 mil, 10 x 100 ft; cubre 1,000 sq ft.',
    'Roll', 79.98, WALLS_AND_FLOOR, coverage(1000, 10),
  ),

  // --- Bath / waterproofing ---------------------------------------------------------
  seedItem(
    'waterproofing-membrane-3ft3x16ft5',
    'Waterproofing Membrane 3 ft 3 in x 16 ft 5 in',
    'Rollo de membrana impermeabilizante para piso y paredes de baño; cubre 54 sq ft.',
    'Roll', 124.41, WALLS_AND_FLOOR, coverage(54, 10),
  ),
  seedItem(
    'liquid-waterproofing-membrane-1-gal',
    'Liquid Waterproofing Membrane 1 gal',
    'Galón de membrana líquida impermeabilizante para piso y paredes; cubre 55 sq ft.',
    'Pail', 56.87, WALLS_AND_FLOOR, coverage(55, 10),
  ),
  seedItem(
    'waterproofing-band-5-in-16-5-ft',
    'Waterproofing Band 5 in x 16.5 ft',
    'Rollo de banda impermeabilizante de 5 in x 16.5 ft para juntas y encuentros.',
    'Roll', 22.00, STRAIGHT_RUNS, coverage(16.5, 10),
  ),
  seedItem(
    'tile-spacers-1-4-500',
    'Tile Spacers 1/4 in (500 pcs)',
    'Bolsa de 500 separadores para loseta de 1/4 in; rinde unos 125 sq ft.',
    'Bag', 7.54, WALLS_AND_FLOOR, factor(1 / 125, 10),
  ),

  // --- Patching ---------------------------------------------------------------------
  seedItem(
    'concrete-patch-10-lb',
    'Concrete Patch 10 lb',
    'Bolsa de 10 lb de parche para concreto; cubre 10 sq ft.',
    'Bag', 11.98, FLOOR_ONLY, coverage(10, 10),
  ),
]);

// Normalized copies ready to persist (price null = "Sin cotizar", USD).
export function createMaterialsSeed() {
  return MATERIALS_SEED
    .map((draft) => normalizeMaterialPreset({
      ...draft,
      roles: [...draft.roles],
      config: { ...draft.config },
    }))
    .filter(Boolean);
}
