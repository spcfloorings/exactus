// Runtime platform detection. Phase 0 runs in the browser; the native branch
// is activated by Capacitor in Phase 8 (plugins are loaded from www/vendor/
// with relative paths at that point, never as bare imports).

export const PLATFORM_WEB = 'web';
export const PLATFORM_NATIVE = 'native';

export function isNativePlatform() {
  const capacitor = globalThis.Capacitor;
  return Boolean(
    capacitor
    && typeof capacitor.isNativePlatform === 'function'
    && capacitor.isNativePlatform(),
  );
}

export function getPlatform() {
  return isNativePlatform() ? PLATFORM_NATIVE : PLATFORM_WEB;
}
