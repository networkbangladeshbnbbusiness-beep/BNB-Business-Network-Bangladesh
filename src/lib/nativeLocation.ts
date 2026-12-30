import { Capacitor, registerPlugin } from '@capacitor/core';
import { getStoredLanguage, toEnglishDigits, Language } from './i18n';

export type LocationErrorCode =
  | 'GPS_DISABLED'
  | 'PERMISSION_DENIED'
  | 'PERMANENTLY_DENIED'
  | 'LOCATION_UNAVAILABLE'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'UNSUPPORTED';

export class NativeLocationError extends Error {
  code: LocationErrorCode;
  canOpenSettings: boolean;

  constructor(code: LocationErrorCode, message: string, canOpenSettings = false) {
    super(message);
    this.name = 'NativeLocationError';
    this.code = code;
    this.canOpenSettings = canOpenSettings;
  }
}

export interface NativeGpsStatus {
  isNativeAndroid: boolean;
  gpsEnabled: boolean;
  gpsProviderEnabled: boolean;
  networkProviderEnabled: boolean;
  permissionGranted: boolean;
  permissionState: 'granted' | 'denied' | 'prompt';
  permanentlyDenied?: boolean;
}

export interface RealGpsCoordinates {
  latitude: number;
  longitude: number;
  accuracy: number;
  altitude: number | null;
  speed: number | null;
  timestamp: number;
  provider: string;
  isRealGPS: true;
}

interface NativeGpsPluginInterface {
  checkStatus(): Promise<{
    gpsEnabled: boolean;
    gpsProviderEnabled: boolean;
    networkProviderEnabled: boolean;
    finePermissionGranted: boolean;
    coarsePermissionGranted: boolean;
    permissionGranted: boolean;
    permissionState: string;
    permanentlyDenied?: boolean;
  }>;
  requestLocationPermission(): Promise<{
    gpsEnabled: boolean;
    permissionGranted: boolean;
    permissionState: string;
    permanentlyDenied?: boolean;
  }>;
  openLocationSettings(): Promise<{ opened: boolean }>;
  openAppSettings(): Promise<{ opened: boolean }>;
  getCurrentLocation(): Promise<{
    latitude: number;
    longitude: number;
    accuracy: number;
    altitude?: number | null;
    speed?: number | null;
    timestamp: number;
    provider: string;
    isRealGPS: boolean;
  }>;
  getDeviceInfo(): Promise<{
    manufacturer: string;
    brand: string;
    model: string;
    rawModel?: string;
    device?: string;
    product?: string;
    customDeviceName?: string;
    deviceName: string;
    androidVersion: string;
  }>;
}

const NativeGps = registerPlugin<NativeGpsPluginInterface>('NativeGps');

export function isAndroidNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export async function getNativeAndroidDeviceInfo(): Promise<{
  manufacturer: string;
  brand: string;
  model: string;
  rawModel?: string;
  device?: string;
  product?: string;
  customDeviceName?: string;
  deviceName: string;
  androidVersion: string;
} | null> {
  if (!isAndroidNativeApp()) return null;
  try {
    return await NativeGps.getDeviceInfo();
  } catch {
    return null;
  }
}

export function getLocalizedLocationErrorMessage(
  code: LocationErrorCode,
  lang: Language = getStoredLanguage()
): string {
  const isBn = lang === 'bn';
  switch (code) {
    case 'GPS_DISABLED':
      return isBn
        ? 'আপনার ফোনের GPS / লোকেশন সার্ভিস বন্ধ রয়েছে। নিচের বাটনে চাপ দিয়ে লোকেশন চালু করুন।'
        : 'Your phone GPS / Location service is turned off. Tap below to turn on Location Settings.';
    case 'PERMISSION_DENIED':
      return isBn
        ? 'লোকেশন অনুমতি দেওয়া হয়নি। সঠিক অবস্থান শনাক্ত করতে অনুগ্রহ করে Location Permission Allow করুন।'
        : 'Location permission was denied. Please allow Location permission to detect your current position.';
    case 'PERMANENTLY_DENIED':
      return isBn
        ? 'লোকেশন অনুমতি স্থায়ীভাবে বন্ধ রয়েছে। অ্যাপ সেটিংস খুলে Permissions > Location > Allow নির্বাচন করুন।'
        : 'Location permission is permanently denied. Open App Settings and enable Location permission.';
    case 'NETWORK_ERROR':
      return isBn
        ? 'ইন্টারনেট বা নেটওয়ার্ক সংযোগ সমস্যা হয়েছে। অনুগ্রহ করে ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।'
        : 'Network error occurred while resolving location. Please check your internet connection and try again.';
    case 'TIMEOUT':
      return isBn
        ? 'GPS সিগন্যাল পেতে সময় বেশি লাগছে। অনুগ্রহ করে খোলা জায়গায় দাঁড়িয়ে বা High Accuracy চালু করে আবার চেষ্টা করুন।'
        : 'GPS signal request timed out. Please ensure GPS is on with a clear view and try again.';
    case 'UNSUPPORTED':
      return isBn
        ? 'এই ডিভাইস বা ব্রাউজারে GPS লোকেশন সাপোর্ট পাওয়া যায়নি।'
        : 'GPS location is not supported on this device or browser.';
    case 'LOCATION_UNAVAILABLE':
    default:
      return isBn
        ? 'বর্তমান অবস্থান নির্ণয় করা সম্ভব হচ্ছে না। অনুগ্রহ করে GPS চালু রেখে পুনরায় চেষ্টা করুন।'
        : 'Current location is currently unavailable. Please keep GPS enabled and try again.';
  }
}

/**
 * Inspects real Android Native or Web Geolocation service & permission state without prompting UI.
 */
export async function checkLocationStatus(): Promise<NativeGpsStatus> {
  if (isAndroidNativeApp()) {
    try {
      const res = await NativeGps.checkStatus();
      const permState: 'granted' | 'denied' | 'prompt' =
        res.permissionGranted
          ? 'granted'
          : res.permanentlyDenied
          ? 'denied'
          : 'prompt';
      return {
        isNativeAndroid: true,
        gpsEnabled: Boolean(res.gpsEnabled),
        gpsProviderEnabled: Boolean(res.gpsProviderEnabled),
        networkProviderEnabled: Boolean(res.networkProviderEnabled),
        permissionGranted: Boolean(res.permissionGranted),
        permissionState: permState,
        permanentlyDenied: Boolean(res.permanentlyDenied)
      };
    } catch {
      // Fall through cleanly if plugin call fails on a web preview fallback
    }
  }

  let webPerm: 'granted' | 'denied' | 'prompt' = 'prompt';
  if (typeof navigator !== 'undefined' && navigator.permissions && typeof navigator.permissions.query === 'function') {
    try {
      const p = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
      if (p.state === 'granted') webPerm = 'granted';
      else if (p.state === 'denied') webPerm = 'denied';
      else webPerm = 'prompt';
    } catch {}
  }

  const supported = typeof navigator !== 'undefined' && 'geolocation' in navigator;
  // On web browsers we cannot read the OS GPS hardware toggle separately without requesting a position.
  return {
    isNativeAndroid: false,
    gpsEnabled: supported,
    gpsProviderEnabled: supported,
    networkProviderEnabled: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
    permissionGranted: webPerm === 'granted',
    permissionState: webPerm,
    permanentlyDenied: webPerm === 'denied'
  };
}

/**
 * Opens Android Device Location Settings directly (Settings.ACTION_LOCATION_SOURCE_SETTINGS).
 */
export async function openDeviceLocationSettings(): Promise<boolean> {
  if (!isAndroidNativeApp()) return false;
  try {
    const res = await NativeGps.openLocationSettings();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

/**
 * Opens Android App Settings page so user can re-enable permanently denied Location permission.
 */
export async function openAppLocationSettings(): Promise<boolean> {
  if (!isAndroidNativeApp()) return false;
  try {
    const res = await NativeGps.openAppSettings();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

/**
 * Requests permission if needed and obtains real Latitude & Longitude via Android FusedLocationProvider
 * or Web High-Accuracy Geolocation API. Never fabricates fake coordinates.
 */
export async function getRealDeviceCoordinates(
  lang: Language = getStoredLanguage(),
  options: { timeoutMs?: number } = {}
): Promise<RealGpsCoordinates> {
  const timeoutMs = options.timeoutMs ?? 15000;

  if (typeof navigator !== 'undefined' && navigator.onLine === false && !isAndroidNativeApp()) {
    throw new NativeLocationError('NETWORK_ERROR', getLocalizedLocationErrorMessage('NETWORK_ERROR', lang));
  }

  if (isAndroidNativeApp()) {
    let pluginUnimplemented = false;
    try {
      const status = await checkLocationStatus();
      let gpsOn = status.gpsEnabled;
      if (!status.permissionGranted) {
        const permRes = await NativeGps.requestLocationPermission();
        if (!permRes.permissionGranted) {
          const code: LocationErrorCode = permRes.permanentlyDenied ? 'PERMANENTLY_DENIED' : 'PERMISSION_DENIED';
          throw new NativeLocationError(code, getLocalizedLocationErrorMessage(code, lang), Boolean(permRes.permanentlyDenied));
        }
        gpsOn = typeof permRes.gpsEnabled === 'boolean' ? permRes.gpsEnabled : gpsOn;
      }

      if (!gpsOn) {
        throw new NativeLocationError(
          'GPS_DISABLED',
          getLocalizedLocationErrorMessage('GPS_DISABLED', lang),
          true
        );
      }

      const loc = await NativeGps.getCurrentLocation();
      const lat = Number(loc?.latitude);
      const lng = Number(loc?.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        throw new NativeLocationError('LOCATION_UNAVAILABLE', getLocalizedLocationErrorMessage('LOCATION_UNAVAILABLE', lang));
      }

      return {
        latitude: lat,
        longitude: lng,
        accuracy: Math.round(Number(loc.accuracy || 0)),
        altitude: typeof loc.altitude === 'number' ? loc.altitude : null,
        speed: typeof loc.speed === 'number' ? loc.speed : null,
        timestamp: Number(loc.timestamp || Date.now()),
        provider: String(loc.provider || 'android_fused'),
        isRealGPS: true
      };
    } catch (err: any) {
      if (err instanceof NativeLocationError) throw err;
      const rawCode = String(err?.message || err?.code || '').toUpperCase();
      if (rawCode.includes('UNIMPLEMENTED') || rawCode.includes('NOT IMPLEMENTED')) {
        pluginUnimplemented = true;
      } else if (rawCode.includes('GPS_DISABLED')) {
        throw new NativeLocationError('GPS_DISABLED', getLocalizedLocationErrorMessage('GPS_DISABLED', lang), true);
      } else if (rawCode.includes('PERMISSION_DENIED')) {
        // Re-check actual native status before falsely accusing the user of denying permission
        const recheck = await checkLocationStatus().catch(() => null);
        if (recheck && recheck.permissionGranted) {
          if (!recheck.gpsEnabled) {
            throw new NativeLocationError('GPS_DISABLED', getLocalizedLocationErrorMessage('GPS_DISABLED', lang), true);
          }
          throw new NativeLocationError('LOCATION_UNAVAILABLE', getLocalizedLocationErrorMessage('LOCATION_UNAVAILABLE', lang));
        }
        throw new NativeLocationError('PERMISSION_DENIED', getLocalizedLocationErrorMessage('PERMISSION_DENIED', lang), true);
      } else if (rawCode.includes('TIMEOUT')) {
        throw new NativeLocationError('TIMEOUT', getLocalizedLocationErrorMessage('TIMEOUT', lang));
      } else {
        throw new NativeLocationError('LOCATION_UNAVAILABLE', getLocalizedLocationErrorMessage('LOCATION_UNAVAILABLE', lang));
      }
    }
    if (!pluginUnimplemented) {
      throw new NativeLocationError('LOCATION_UNAVAILABLE', getLocalizedLocationErrorMessage('LOCATION_UNAVAILABLE', lang));
    }
  }

  // Web / Browser / PWA / WebView: Use watchPosition high-accuracy satellite refinement (maximumAge: 0)
  // so Android/iOS browsers lock onto pinpoint 5-25m GPS coordinates instead of returning the first 1km cell-tower estimate.
  if (typeof window === 'undefined' || !('geolocation' in navigator)) {
    throw new NativeLocationError('UNSUPPORTED', getLocalizedLocationErrorMessage('UNSUPPORTED', lang));
  }

  const maxWaitMs = Math.max(5500, Math.min(timeoutMs, 10000));
  const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
    let settled = false;
    let bestPos: GeolocationPosition | null = null;
    let watchId: number | null = null;
    let softTimer: ReturnType<typeof setTimeout> | null = null;
    let hardTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (watchId !== null) {
        try { navigator.geolocation.clearWatch(watchId); } catch {}
        watchId = null;
      }
      if (softTimer !== null) {
        clearTimeout(softTimer);
        softTimer = null;
      }
      if (hardTimer !== null) {
        clearTimeout(hardTimer);
        hardTimer = null;
      }
    };

    const finishWith = (p: GeolocationPosition) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(p);
    };

    const failWith = (geoErr: any) => {
      if (settled) return;
      if (bestPos) {
        finishWith(bestPos);
        return;
      }
      settled = true;
      cleanup();
      if (geoErr && geoErr.code === 1) {
        const msgLower = String(geoErr?.message || '').toLowerCase();
        if (
          msgLower.includes('permissions policy') ||
          msgLower.includes('disallowed by permissions') ||
          msgLower.includes('feature policy')
        ) {
          reject(
            new NativeLocationError(
              'UNSUPPORTED',
              getLocalizedLocationErrorMessage('UNSUPPORTED', lang),
              false
            )
          );
          return;
        }
        // Distinguish browser-level permission denial vs OS GPS off cleanly
        reject(
          new NativeLocationError(
            'PERMISSION_DENIED',
            getLocalizedLocationErrorMessage('PERMISSION_DENIED', lang),
            false
          )
        );
      } else if (geoErr && geoErr.code === 3) {
        reject(new NativeLocationError('TIMEOUT', getLocalizedLocationErrorMessage('TIMEOUT', lang), false));
      } else {
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        const code: LocationErrorCode = offline ? 'NETWORK_ERROR' : 'LOCATION_UNAVAILABLE';
        reject(new NativeLocationError(code, getLocalizedLocationErrorMessage(code, lang), false));
      }
    };

    watchId = navigator.geolocation.watchPosition(
      (position) => {
        if (settled) return;
        const acc = Number(position.coords.accuracy);
        const bestAcc = bestPos ? Number(bestPos.coords.accuracy) : Infinity;
        if (!bestPos || (Number.isFinite(acc) && acc < bestAcc)) {
          bestPos = position;
        }
        // Pinpoint satellite lock reached (<= 25m accuracy) -> resolve immediately!
        if (Number.isFinite(acc) && acc <= 25) {
          finishWith(position);
        }
      },
      (geoErr) => {
        // Permission denied is fatal immediately; timeout/unavailable falls back to best collected sample
        if (geoErr && geoErr.code === 1) {
          failWith(geoErr);
        }
      },
      {
        enableHighAccuracy: true,
        timeout: maxWaitMs,
        maximumAge: 0
      }
    );

    // After 4.5s, if we already have a good GPS lock (<= 65m), finish fast without making user wait
    softTimer = setTimeout(() => {
      if (!settled && bestPos && Number(bestPos.coords.accuracy) <= 65) {
        finishWith(bestPos);
      }
    }, 4500);

    // Hard deadline: resolve with sharpest sample collected, or fall back to one quick network-accuracy reading
    hardTimer = setTimeout(() => {
      if (settled) return;
      if (bestPos) {
        finishWith(bestPos);
        return;
      }
      cleanup();
      navigator.geolocation.getCurrentPosition(
        (fallbackPos) => finishWith(fallbackPos),
        (fallbackErr) => failWith(fallbackErr),
        {
          enableHighAccuracy: false,
          timeout: 4000,
          maximumAge: 60000
        }
      );
    }, maxWaitMs);
  });

  const lat = Number(pos.coords.latitude);
  const lng = Number(pos.coords.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new NativeLocationError('LOCATION_UNAVAILABLE', getLocalizedLocationErrorMessage('LOCATION_UNAVAILABLE', lang));
  }

  return {
    latitude: lat,
    longitude: lng,
    accuracy: Math.round(Number(pos.coords.accuracy || 0)),
    altitude: pos.coords.altitude,
    speed: pos.coords.speed,
    timestamp: pos.timestamp || Date.now(),
    provider: Number(pos.coords.accuracy) <= 35 ? 'web_gps_exact' : 'web_geolocation',
    isRealGPS: true
  };
}

export interface NetworkResolvedLocation {
  latitude: number;
  longitude: number;
  accuracy: number;
  isRealGPS: false;
  source: string;
  ipAddress: string;
  country: string;
  division: string;
  district: string;
  upazila: string;
  village: string;
  nearestArea: string;
  fullAddress: string;
}

/**
 * Resolves real location via backend /api/location/resolve (no iframe/CORS/Permissions-Policy blocks)
 * with client-side multi-provider IP geolocation fallback. Never throws.
 */
export async function resolveNetworkGeolocationFallback(): Promise<NetworkResolvedLocation> {
  // 1. Primary: Our own backend server-side IP geolocation API (works inside iframes & strict WebViews)
  try {
    const { apiUrl } = await import('../config/api');
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 4500);
    const res = await fetch(apiUrl('/api/location/resolve'), { signal: controller.signal }).catch(() => null);
    clearTimeout(tid);
    if (res && res.ok) {
      const data = await res.json().catch(() => null);
      const lat = Number(data?.latitude);
      const lng = Number(data?.longitude);
      if (data?.success && Number.isFinite(lat) && Number.isFinite(lng)) {
        return {
          latitude: lat,
          longitude: lng,
          accuracy: Math.round(Number(data.accuracy || 5000)),
          isRealGPS: false,
          source: String(data.source || 'network_ip'),
          ipAddress: String(data.ipAddress || ''),
          country: String(data.country || 'Bangladesh'),
          division: String(data.division || 'পাওয়া যায়নি'),
          district: String(data.district || 'পাওয়া যায়নি'),
          upazila: String(data.upazila || 'পাওয়া যায়নি'),
          village: String(data.village || 'নেটওয়ার্ক অবস্থান'),
          nearestArea: String(data.nearestArea || data.fullAddress || 'Bangladesh'),
          fullAddress: String(data.fullAddress || `${lat.toFixed(5)}, ${lng.toFixed(5)}`)
        };
      }
    }
  } catch {}

  // 2. Secondary: Direct client-side IP geolocation fallback
  try {
    const { fetchRealIpAndLocation } = await import('./locationUtils');
    const ipLoc = await fetchRealIpAndLocation();
    if (ipLoc && Number.isFinite(ipLoc.lat) && Number.isFinite(ipLoc.lng)) {
      return {
        latitude: ipLoc.lat,
        longitude: ipLoc.lng,
        accuracy: 5000,
        isRealGPS: false,
        source: 'client_ip',
        ipAddress: ipLoc.ip || '',
        country: 'Bangladesh',
        division: 'পাওয়া যায়নি',
        district: ipLoc.address || 'পাওয়া যায়নি',
        upazila: 'পাওয়া যায়নি',
        village: ipLoc.address || 'নেটওয়ার্ক অবস্থান',
        nearestArea: ipLoc.address || 'Bangladesh',
        fullAddress: ipLoc.address || `${ipLoc.lat.toFixed(5)}, ${ipLoc.lng.toFixed(5)}`
      };
    }
  } catch {}

  return {
    latitude: 23.8103,
    longitude: 90.4125,
    accuracy: 50000,
    isRealGPS: false,
    source: 'network_fallback',
    ipAddress: '',
    country: 'Bangladesh',
    division: 'Dhaka',
    district: 'Dhaka',
    upazila: 'Dhaka',
    village: 'নেটওয়ার্ক অবস্থান',
    nearestArea: 'Dhaka, Bangladesh',
    fullAddress: 'Dhaka, Bangladesh'
  };
}

export function formatCoordinatesDisplay(lat: number, lng: number): string {
  return toEnglishDigits(`${lat.toFixed(6)}, ${lng.toFixed(6)}`);
}
