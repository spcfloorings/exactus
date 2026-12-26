// Offscreen plan thumbnails for the PDF report (Phase 6). This is the only
// module of the PDF export flow that touches the DOM: it paints a drawing
// with the shared canvas painter (canvas/drawing_render.js) on a temporary
// canvas with a white paper background and returns a JPEG data URL that
// jsPDF embeds with an explicit format (no DOM-to-canvas rendering).

import { DEFAULT_UNIT_SYSTEM } from '../core/units.js';
import {
  buildWallMap,
  drawElement,
  getDrawingBounds,
  hasDrawingContent,
} from '../canvas/drawing_render.js';
import { isAnnotationShape } from '../canvas/annotation_shapes.js';

export const THUMBNAIL_WIDTH = 400;
const THUMBNAIL_MIN_HEIGHT = 210;
const THUMBNAIL_MAX_HEIGHT = 340;
const THUMBNAIL_PADDING = 24;
const MAX_SCALE_PX_PER_FT = 100;
const JPEG_QUALITY = 0.9;

const FALLBACK_PALETTE = Object.freeze({
  surface: '#ffffff',
  ink: '#1c1f24',
  ink2: '#3d434c',
  muted: '#616974',
  accent: '#3a5a8c',
  accentSoft: '#eef2f8',
  fontSans: 'Arial, sans-serif',
});

// Reads the "Marfil & Pizarra" tokens (tokens.css) for the paper sheet; the
// surface is always plain white.
function readPaperPalette() {
  try {
    const styles = getComputedStyle(document.documentElement);
    const read = (name, fallback) => styles.getPropertyValue(name).trim() || fallback;
    return {
      surface: '#ffffff',
      ink: read('--ink', FALLBACK_PALETTE.ink),
      ink2: read('--ink-2', FALLBACK_PALETTE.ink2),
      muted: read('--muted', FALLBACK_PALETTE.muted),
      accent: read('--accent', FALLBACK_PALETTE.accent),
      accentSoft: read('--accent-soft', FALLBACK_PALETTE.accentSoft),
      fontSans: read('--font-sans', FALLBACK_PALETTE.fontSans),
    };
  } catch (err) {
    return { ...FALLBACK_PALETTE };
  }
}

function listOf(drawing, key) {
  if (!drawing || !Array.isArray(drawing[key])) return [];
  return drawing[key].filter((item) => item && typeof item === 'object');
}

// Renders one measurement drawing to a JPEG data URL.
// Returns { dataUrl, format: 'JPEG', width, height } or null when the
// measurement has no drawable content or the canvas is unavailable.
export function renderPlanThumbnail(measurement, { project = null, width = THUMBNAIL_WIDTH } = {}) {
  if (!measurement || !measurement.drawing || !hasDrawingContent(measurement.drawing)) return null;
  const bounds = getDrawingBounds(measurement.drawing);
  if (!bounds) return null;
  const worldW = Math.max(0, bounds.maxX - bounds.minX);
  const worldH = Math.max(0, bounds.maxY - bounds.minY);
  if (worldW <= 1e-6 && worldH <= 1e-6) return null;

  const outWidth = Math.max(160, Math.round(Number(width) || THUMBNAIL_WIDTH));
  let aspect = 0.68;
  if (worldW > 1e-6 && worldH > 1e-6) aspect = worldH / worldW;
  else if (worldW <= 1e-6) aspect = 1.1;
  else aspect = 0.32;
  const outHeight = Math.min(
    THUMBNAIL_MAX_HEIGHT,
    Math.max(THUMBNAIL_MIN_HEIGHT, Math.round(outWidth * aspect)),
  );

  const palette = readPaperPalette();
  const canvas = document.createElement('canvas');
  canvas.width = outWidth;
  canvas.height = outHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = palette.surface;
  ctx.fillRect(0, 0, outWidth, outHeight);

  const availW = outWidth - THUMBNAIL_PADDING * 2;
  const availH = outHeight - THUMBNAIL_PADDING * 2;
  const scaleX = worldW > 1e-6 ? availW / worldW : Infinity;
  const scaleY = worldH > 1e-6 ? availH / worldH : Infinity;
  const fitScale = Math.min(scaleX, scaleY);
  const scale = Math.min(Number.isFinite(fitScale) && fitScale > 0 ? fitScale : 24, MAX_SCALE_PX_PER_FT);
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  const env = {
    scale,
    offset: { x: outWidth / 2 - centerX * scale, y: outHeight / 2 - centerY * scale },
    unitSystem: (project && project.unitSystem) || DEFAULT_UNIT_SYSTEM,
    palette,
    wallMap: buildWallMap(measurement.drawing),
    // Small plan sheets stay clean: wall names would collide with walls and
    // dimension lines at thumbnail scale.
    wallLabels: false,
  };

  const drawing = measurement.drawing;
  // Same paint order as canvas/render.js: rooms, reference shapes, walls,
  // openings and dimensions; annotations (type:'annotation') paint last with
  // the exact same painter so ink, mark shapes and stamps show in the PDF.
  for (const room of listOf(drawing, 'rooms')) drawElement(ctx, 'room', room, env, 'normal');
  for (const shape of listOf(drawing, 'shapes')) {
    if (!isAnnotationShape(shape)) drawElement(ctx, 'shape', shape, env, 'normal');
  }
  for (const wall of listOf(drawing, 'walls')) drawElement(ctx, 'wall', wall, env, 'normal');
  for (const opening of listOf(drawing, 'openings')) drawElement(ctx, 'opening', opening, env, 'normal');
  for (const dimension of listOf(drawing, 'dimensions')) drawElement(ctx, 'dimension', dimension, env, 'normal');
  for (const shape of listOf(drawing, 'shapes')) {
    if (isAnnotationShape(shape)) drawElement(ctx, 'shape', shape, env, 'normal');
  }

  let dataUrl = '';
  try {
    dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  } catch (err) {
    return null;
  }
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/jpeg')) return null;
  return { dataUrl, format: 'JPEG', width: outWidth, height: outHeight };
}
