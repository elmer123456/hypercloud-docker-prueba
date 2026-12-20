import { Capacitor } from '@capacitor/core';

/**
 * Android TV devices (including TCL/Google TV) vary in their user-agent
 * strings. Prefer explicit TV hints, then use the large, non-mobile Android
 * viewport as a fallback. A query override is available for unusual devices.
 */
export function detectTvDisplay(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;

  const params = new URLSearchParams(window.location.search);
  if (params.get('display') === 'mobile') return false;
  if (params.get('display') === 'tv' || params.get('tv') === '1') return true;

  const ua = navigator.userAgent;
  const android = Capacitor.getPlatform() === 'android' || /android/i.test(ua);
  if (!android) return false;

  if (/android tv|google tv|leanback|bravia|tcl|aft[a-z0-9]*/i.test(ua)) return true;

  const width = Math.max(window.innerWidth, window.screen?.width || 0);
  const height = Math.max(window.innerHeight, window.screen?.height || 0);
  const wideLandscape = width >= 1280 && height >= 720 && width / height >= 1.5;
  const notPhone = !/mobile|iphone|ipad|ipod/i.test(ua);
  // Some Android TVs report touch capability even though users navigate with
  // a remote. A large, non-phone Android viewport is a stronger signal.
  return wideLandscape && notPhone;
}