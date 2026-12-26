// Native PDF export route (prepared in Phase 6, NOT wired into the UI yet).
// Phase 8 will activate it inside the Capacitor Android app:
//   jsPDF datauristring (base64) -> Directory.Cache via @capacitor/filesystem
//   -> Android share sheet via @capacitor/share (file:// URI from Cache; no
//   extra storage permissions needed).
// On the web (and in every browser flow) the modal always downloads the PDF
// through the browser blob route, so this module stays inert there and
// returns a clear notice instead.

import { isNativePlatform } from '../env/platform.js';

export const NATIVE_PDF_NOTICE = 'Disponible en la app Android.';

// True only when running inside the native shell with both plugins present.
// The Phase 6 UI deliberately ignores this flag and always uses the blob route.
export function isNativePdfAvailable() {
  if (!isNativePlatform()) return false;
  const capacitor = globalThis.Capacitor;
  const plugins = capacitor && capacitor.Plugins;
  return Boolean(
    plugins
    && typeof plugins.Filesystem === 'object' && plugins.Filesystem
    && typeof plugins.Share === 'object' && plugins.Share,
  );
}

// Extracts the raw base64 payload from a jsPDF data URI. Tolerates the
// "data:application/pdf;filename=generated.pdf;base64," prefix that jsPDF
// includes and plain "data:...;base64," URIs.
export function base64FromDataUri(dataUri) {
  if (typeof dataUri !== 'string' || !dataUri) return '';
  const marker = ';base64,';
  const index = dataUri.indexOf(marker);
  const raw = index >= 0 ? dataUri.slice(index + marker.length) : dataUri;
  return raw.replace(/\s+/g, '');
}

// Saves the PDF to Directory.Cache and opens the Android share sheet.
// On the web returns { ok: false, available: false, message } with the notice
// "Disponible en la app Android." and performs no side effects.
export async function exportPdfNative(dataUri, filename) {
  if (!isNativePlatform()) {
    return { ok: false, available: false, reason: 'web', message: NATIVE_PDF_NOTICE };
  }
  const capacitor = globalThis.Capacitor;
  const plugins = capacitor && capacitor.Plugins;
  const filesystem = plugins && plugins.Filesystem;
  const share = plugins && plugins.Share;
  if (!filesystem || !share) {
    return { ok: false, available: false, reason: 'plugins-missing', message: NATIVE_PDF_NOTICE };
  }
  const base64 = base64FromDataUri(dataUri);
  if (!base64) {
    return { ok: false, available: false, reason: 'invalid-data', message: 'No se pudo preparar el archivo PDF.' };
  }
  const safeName = typeof filename === 'string' && filename.trim() ? filename.trim() : 'exactus-reporte.pdf';
  try {
    const written = await filesystem.writeFile({
      path: safeName,
      data: base64,
      directory: 'CACHE',
      recursive: true,
    });
    const uri = written && written.uri ? written.uri : safeName;
    await share.share({
      title: safeName,
      text: 'Reporte PDF de Exactus',
      url: uri,
      dialogTitle: 'Compartir PDF',
    });
    return { ok: true, available: true, uri };
  } catch (err) {
    return {
      ok: false,
      available: true,
      reason: 'native-error',
      message: err && err.message ? err.message : 'No se pudo compartir el PDF.',
    };
  }
}
