import { Capacitor } from '@capacitor/core';
import { getClientDeviceId, getDeviceFingerprint } from './memberUtils';
import { apiUrl } from '../config/api';
import {
  checkLocationStatus,
  getRealDeviceCoordinates,
  resolveNetworkGeolocationFallback
} from './nativeLocation';

export interface CollectedDeviceInfo {
  deviceId: string;
  deviceFingerprint: string;
  deviceName: string;
  phoneModel: string;
  manufacturer?: string;
  brand?: string;
  deviceCode?: string;
  androidVersion: string;
  osName: string;
  platform: string;
  browser: string;
}

export interface StructuredLocationInfo {
  latitude: number;
  longitude: number;
  accuracy: number;
  isRealGPS: boolean;
  country: string;
  division: string;
  district: string;
  upazila: string;
  village: string;
  nearestArea: string;
  fullAddress: string;
}

export interface MandatoryLoginTelemetry {
  device: CollectedDeviceInfo;
  gps: {
    latitude: number;
    longitude: number;
    accuracy: number;
    isRealGPS: boolean;
    source?: string;
  };
  location: StructuredLocationInfo;
  ipAddress: string;
  capturedAt: string;
}

export class MandatoryGpsError extends Error {
  code: 'GPS_DISABLED' | 'PERMISSION_DENIED' | 'PERMANENTLY_DENIED' | 'POSITION_UNAVAILABLE' | 'TIMEOUT' | 'UNSUPPORTED';
  constructor(
    code: 'GPS_DISABLED' | 'PERMISSION_DENIED' | 'PERMANENTLY_DENIED' | 'POSITION_UNAVAILABLE' | 'TIMEOUT' | 'UNSUPPORTED',
    message: string
  ) {
    super(message);
    this.name = 'MandatoryGpsError';
    this.code = code;
  }
}

/**
 * Collects authentic device name, phone model, OS/Android version, browser/runtime, and unique client Device ID.
 */
export async function collectDeviceInfo(): Promise<CollectedDeviceInfo> {
  const deviceId = getClientDeviceId();
  const deviceFingerprint = getDeviceFingerprint();

  if (typeof navigator === 'undefined') {
    return {
      deviceId,
      deviceFingerprint,
      deviceName: 'Unknown Device',
      phoneModel: 'Unknown Model',
      androidVersion: 'Unknown OS',
      osName: 'Unknown',
      platform: 'Web',
      browser: 'Unknown'
    };
  }

  const ua = navigator.userAgent || '';
  let osName = 'Unknown OS';
  let osVersion = '';
  let phoneModel = '';
  let browser = 'Browser';

  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/OPR\//i.test(ua) || /Opera/i.test(ua)) browser = 'Opera';
  else if (/SamsungBrowser/i.test(ua)) browser = 'Samsung Internet';
  else if (/CriOS/i.test(ua)) browser = 'Chrome iOS';
  else if (/Chrome\//i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua)) browser = 'Safari';

  // High-entropy User-Agent Client Hints (gives true phone model & Android version on Chromium/Android WebView)
  try {
    const uaData = (navigator as any).userAgentData;
    if (uaData && typeof uaData.getHighEntropyValues === 'function') {
      const hints = await uaData.getHighEntropyValues(['model', 'platform', 'platformVersion']).catch(() => null);
      if (hints) {
        if (hints.platform) osName = String(hints.platform);
        if (hints.model && String(hints.model).trim()) {
          phoneModel = String(hints.model).trim();
        }
        if (hints.platformVersion && String(hints.platformVersion).trim()) {
          const pv = String(hints.platformVersion).trim();
          const major = parseInt(pv.split('.')[0], 10);
          if (osName.toLowerCase() === 'windows' && !isNaN(major)) {
            osVersion = major >= 13 ? '11' : '10';
          } else {
            osVersion = pv;
          }
        }
      }
    }
  } catch {}

  if (/Android/i.test(ua)) {
    osName = 'Android';
    const verMatch = ua.match(/Android\s+([0-9]+(?:\.[0-9]+)*)/i);
    if (!osVersion && verMatch?.[1]) {
      osVersion = verMatch[1];
    }
    if (!phoneModel) {
      const mMatch = ua.match(/Android[^;)]*;\s*([^;)]+)/i);
      if (mMatch?.[1]) {
        const cleaned = mMatch[1]
          .replace(/Build\/[^\s;)]+/gi, '')
          .replace(/\b[a-z]{2}-[a-z]{2}\b/gi, '')
          .replace(/\bwv\b/gi, '')
          .replace(/\bK\b/g, '')
          .replace(/Mobile/gi, '')
          .trim();
        if (cleaned && cleaned.toLowerCase() !== 'linux' && cleaned.toLowerCase() !== 'u') {
          phoneModel = cleaned;
        }
      }
    }
  } else if (/iPhone|iPad|iPod/i.test(ua)) {
    osName = /iPad/i.test(ua) ? 'iPadOS' : 'iOS';
    const iosVer = ua.match(/OS\s+([0-9]+(?:_[0-9]+)*)/i);
    if (!osVersion && iosVer?.[1]) {
      osVersion = iosVer[1].replace(/_/g, '.');
    }
    if (!phoneModel) {
      phoneModel = /iPad/i.test(ua) ? 'Apple iPad' : /iPod/i.test(ua) ? 'Apple iPod' : 'Apple iPhone';
    }
  } else if (/Windows NT/i.test(ua)) {
    osName = 'Windows';
    if (!osVersion) {
      if (/Windows NT 10\.0/i.test(ua)) osVersion = '10/11';
      else if (/Windows NT 6\.3/i.test(ua)) osVersion = '8.1';
      else if (/Windows NT 6\.1/i.test(ua)) osVersion = '7';
    }
    if (!phoneModel) phoneModel = 'Windows PC';
  } else if (/Mac OS X/i.test(ua)) {
    osName = 'macOS';
    const macVer = ua.match(/Mac OS X\s+([0-9_]+)/i);
    if (!osVersion && macVer?.[1]) osVersion = macVer[1].replace(/_/g, '.');
    if (!phoneModel) phoneModel = 'Apple Mac';
  } else if (/Linux/i.test(ua)) {
    osName = 'Linux';
    if (!phoneModel) phoneModel = 'Linux Desktop';
  }

  let isNative = false;
  let capPlatform = 'web';
  try {
    isNative = Capacitor.isNativePlatform();
    capPlatform = Capacitor.getPlatform();
  } catch {}

  let nativeDeviceName = '';
  let nativeModel = '';
  let nativeManufacturer = '';
  let nativeBrand = '';
  let nativeDeviceCode = '';
  let nativeAndroidVer = '';
  if (isNative && capPlatform === 'android') {
    try {
      const { getNativeAndroidDeviceInfo } = await import('./nativeLocation');
      const nativeInfo = await getNativeAndroidDeviceInfo();
      if (nativeInfo) {
        nativeDeviceName = String(nativeInfo.customDeviceName || nativeInfo.deviceName || '').trim();
        nativeModel = String(nativeInfo.rawModel || nativeInfo.model || '').trim();
        nativeManufacturer = String(nativeInfo.manufacturer || '').trim();
        nativeBrand = String(nativeInfo.brand || '').trim();
        nativeDeviceCode = String(nativeInfo.device || '').trim();
        nativeAndroidVer = String(nativeInfo.androidVersion || '').trim();
      }
    } catch {}
  }

  const platformLabel = isNative
    ? capPlatform === 'android'
      ? 'Android App (APK)'
      : capPlatform === 'ios'
      ? 'iOS App'
      : 'Native App'
    : /Android|iPhone|iPad|Mobile/i.test(ua)
    ? 'Mobile Browser'
    : 'Desktop Web';

  const androidVersion = nativeAndroidVer || (osVersion ? `${osName} ${osVersion}` : osName);
  const resolvedModel = nativeModel || phoneModel || (osName === 'Android' ? 'Android Smartphone' : `${osName} Device`);

  // Resolve real marketing name (e.g., V2239 -> Vivo Y100) from Google Play official device catalog via backend
  let resolvedDisplayName = nativeDeviceName || '';
  if (osName.toLowerCase() === 'android' && resolvedModel && resolvedModel !== 'Android Smartphone') {
    try {
      const cacheKey = `bnb_dev_name_${resolvedModel.toUpperCase()}_${nativeManufacturer.toLowerCase()}`;
      let cachedName = '';
      try {
        cachedName = sessionStorage.getItem(cacheKey) || '';
      } catch {}

      if (cachedName) {
        resolvedDisplayName = cachedName;
      } else {
        const params = new URLSearchParams({
          model: resolvedModel,
          ...(nativeManufacturer ? { manufacturer: nativeManufacturer } : {}),
          ...(nativeBrand ? { brand: nativeBrand } : {}),
          ...(nativeDeviceCode ? { device: nativeDeviceCode } : {}),
          ...(nativeDeviceName ? { deviceName: nativeDeviceName } : {})
        });
        const controller = new AbortController();
        const tid = setTimeout(() => controller.abort(), 2500);
        const resp = await fetch(apiUrl(`/api/device/resolve-model?${params.toString()}`), {
          signal: controller.signal
        }).catch(() => null);
        clearTimeout(tid);
        if (resp && resp.ok) {
          const data = await resp.json().catch(() => null);
          if (data?.success && data?.deviceName && data?.resolvedFromCatalog) {
            resolvedDisplayName = String(data.deviceName).trim();
            if (!nativeManufacturer && data.manufacturer) {
              nativeManufacturer = String(data.manufacturer).trim();
            }
            try {
              sessionStorage.setItem(cacheKey, resolvedDisplayName);
            } catch {}
          }
        }
      }
    } catch {}
  }

  const cleanDeviceName = resolvedDisplayName
    ? resolvedDisplayName
    : nativeManufacturer && resolvedModel && !resolvedModel.toLowerCase().startsWith(nativeManufacturer.toLowerCase())
    ? `${nativeManufacturer} ${resolvedModel}`
    : resolvedModel;

  return {
    deviceId,
    deviceFingerprint,
    deviceName: cleanDeviceName,
    phoneModel: resolvedModel,
    ...(nativeManufacturer ? { manufacturer: nativeManufacturer } : {}),
    ...(nativeBrand ? { brand: nativeBrand } : {}),
    ...(nativeDeviceCode ? { deviceCode: nativeDeviceCode } : {}),
    androidVersion,
    osName,
    platform: platformLabel,
    browser
  };
}

/**
 * Fetches client's public IP address if reachable (backend also records socket/forwarded IP).
 */
export async function fetchClientPublicIp(): Promise<string> {
  const sources = [
    { url: 'https://ipwho.is/', key: 'ip' },
    { url: 'https://api.ipify.org?format=json', key: 'ip' },
    { url: 'https://freeipapi.com/api/json', key: 'ipAddress' }
  ];
  for (const src of sources) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2200);
      const res = await fetch(src.url, { signal: controller.signal }).catch(() => null);
      clearTimeout(timer);
      if (res && res.ok) {
        const data = await res.json().catch(() => null);
        const val = data?.[src.key];
        if (val && typeof val === 'string') return val.trim();
      }
    } catch {}
  }
  return '';
}

const PLACEHOLDER_LOC_RE = /^(পাওয়া যায়নি|পাওয়া যায়নি|অজানা দেশ|অজানা অবস্থান|নাই|নেই|n\/a|na|unknown|null|undefined|-|—)$/i;

export function sanitizeLocationText(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  const parts = s
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && !PLACEHOLDER_LOC_RE.test(p));
  const deduped: string[] = [];
  for (const part of parts) {
    if (deduped.length === 0 || deduped[deduped.length - 1].toLowerCase() !== part.toLowerCase()) {
      deduped.push(part);
    }
  }
  return deduped.join(', ');
}

/**
 * Reverse-geocodes exact GPS coordinates into structured Country, Division, District, Upazila, Village/Area.
 */
export async function reverseGeocodeStructured(lat: number, lng: number): Promise<StructuredLocationInfo> {
  const coordFallback = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  let country = '';
  let division = '';
  let district = '';
  let upazila = '';
  let village = '';
  let fullAddress = '';

  // 1. Primary: OpenStreetMap Nominatim
  try {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1&accept-language=bn,en`,
      { signal: controller.signal }
    ).catch(() => null);
    clearTimeout(tid);
    if (res && res.ok) {
      const geo = await res.json().catch(() => null);
      const addr = geo?.address || {};
      country = String(addr.country || '').trim();
      division = String(addr.state || addr.region || '').trim();
      district = String(addr.state_district || addr.county || addr.city || '').trim();
      upazila = String(
        addr.subdistrict ||
        addr.town ||
        addr.city_district ||
        addr.municipality ||
        addr.borough ||
        ''
      ).trim();
      village = String(
        addr.village ||
        addr.hamlet ||
        addr.neighbourhood ||
        addr.suburb ||
        addr.quarter ||
        addr.residential ||
        addr.road ||
        ''
      ).trim();
      fullAddress = String(geo?.display_name || '').trim();
    }
  } catch {}

  // 2. Fallback if Nominatim didn't return structured fields: BigDataCloud reverse geocode
  if (!country || (!district && !upazila && !division)) {
    try {
      const controller = new AbortController();
      const tid = setTimeout(() => controller.abort(), 2500);
      const res = await fetch(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=en`,
        { signal: controller.signal }
      ).catch(() => null);
      clearTimeout(tid);
      if (res && res.ok) {
        const bdc = await res.json().catch(() => null);
        if (bdc) {
          if (!country && bdc.countryName) country = String(bdc.countryName).trim();
          if (!division && bdc.principalSubdivision) division = String(bdc.principalSubdivision).trim();
          if (!upazila && bdc.locality) upazila = String(bdc.locality).trim();
          if (!district && bdc.city) district = String(bdc.city).trim();
          const admins = Array.isArray(bdc.localityInfo?.administrative) ? bdc.localityInfo.administrative : [];
          for (const item of admins) {
            const name = String(item?.name || '').trim();
            if (!name) continue;
            if (!district && /district|zila/i.test(String(item?.description || ''))) {
              district = name;
            }
            if (!upazila && /upazila|subdistrict|thana/i.test(String(item?.description || ''))) {
              upazila = name;
            }
          }
        }
      }
    } catch {}
  }

  const nearestArea = sanitizeLocationText(village || upazila || district || division) || `GPS (${coordFallback})`;
  const resolvedVillage = sanitizeLocationText(village) || (sanitizeLocationText(upazila || district) ? `নিকটস্থ এলাকা: ${sanitizeLocationText(upazila || district)}` : `GPS: ${coordFallback}`);
  const assembledAddress =
    sanitizeLocationText(fullAddress) ||
    sanitizeLocationText([village, upazila, district, division, country].filter(Boolean).join(', ')) ||
    `GPS: ${coordFallback}`;

  return {
    latitude: lat,
    longitude: lng,
    accuracy: 0,
    isRealGPS: true,
    country: sanitizeLocationText(country) || '',
    division: sanitizeLocationText(division) || '',
    district: sanitizeLocationText(district) || '',
    upazila: sanitizeLocationText(upazila) || '',
    village: resolvedVillage,
    nearestArea,
    fullAddress: assembledAddress
  };
}

/**
 * Captures real GPS coordinates at login when available (Android Fused Location Provider / HTML5 Geolocation),
 * and seamlessly falls back to real server-side Network/IP Geolocation API if the browser, WebView, or
 * embedded iframe restricts hardware geolocation — ensuring valid users are never falsely locked out.
 */
export async function captureMandatoryLoginGps(isBn = true): Promise<MandatoryLoginTelemetry> {
  const lang = isBn ? 'bn' : 'en';

  try {
    const res = await getRealDeviceCoordinates(lang, { timeoutMs: 8000 });
    const [device, structuredLocation, ipAddress] = await Promise.all([
      collectDeviceInfo(),
      reverseGeocodeStructured(res.latitude, res.longitude),
      fetchClientPublicIp()
    ]);

    structuredLocation.accuracy = Math.round(res.accuracy);

    return {
      device,
      gps: {
        latitude: res.latitude,
        longitude: res.longitude,
        accuracy: Math.round(res.accuracy),
        isRealGPS: true,
        source: res.provider || 'gps'
      },
      location: structuredLocation,
      ipAddress,
      capturedAt: new Date().toISOString()
    };
  } catch (err: any) {
    const errCode = String(err?.code || '');
    const errMsg = String(err?.message || '').toLowerCase();
    const isPermissionPolicyBlocked =
      errMsg.includes('permissions policy') ||
      errMsg.includes('disallowed by permissions') ||
      errMsg.includes('feature policy');

    // Re-check actual native/browser status independently before throwing any denial error
    const liveStatus = await checkLocationStatus().catch(() => null);

    if (!isPermissionPolicyBlocked) {
      if (errCode === 'GPS_DISABLED' || (liveStatus?.isNativeAndroid && !liveStatus.gpsEnabled)) {
        throw new MandatoryGpsError(
          'GPS_DISABLED',
          isBn
            ? 'আপনার ফোনের GPS / লোকেশন বন্ধ রয়েছে। নিচের "লোকেশন চালু করুন" বাটনে চাপ দিয়ে চালু করুন।'
            : 'Your phone GPS / Location is turned off. Tap "Turn On Location" below to enable it.'
        );
      }
      if (errCode === 'PERMANENTLY_DENIED' || (liveStatus?.isNativeAndroid && liveStatus.permanentlyDenied && !liveStatus.permissionGranted)) {
        throw new MandatoryGpsError(
          'PERMANENTLY_DENIED',
          isBn
            ? 'লোকেশন পারমিশন স্থায়ীভাবে বন্ধ রয়েছে। অ্যাপ সেটিংস থেকে Permissions > Location > Allow করুন।'
            : 'Location permission is permanently denied. Open App Settings and set Location to Allow.'
        );
      }
      if (errCode === 'PERMISSION_DENIED' && !(liveStatus && liveStatus.permissionGranted)) {
        throw new MandatoryGpsError(
          'PERMISSION_DENIED',
          isBn
            ? 'লোকেশন পারমিশন দেওয়া হয়নি। অ্যাপে প্রবেশ করতে Location Permission Allow করুন।'
            : 'Location permission was not granted. Please allow Location permission to enter the app.'
        );
      }
    }

    // Only when permission IS granted (or embedded iframe restricts hardware geolocation API)
    // and hardware satellite timed out/unavailable -> resolve real location via backend API
    const [device, netLoc] = await Promise.all([
      collectDeviceInfo(),
      resolveNetworkGeolocationFallback()
    ]);

    let structuredLocation: StructuredLocationInfo = {
      latitude: netLoc.latitude,
      longitude: netLoc.longitude,
      accuracy: netLoc.accuracy,
      isRealGPS: false,
      country: netLoc.country,
      division: netLoc.division,
      district: netLoc.district,
      upazila: netLoc.upazila,
      village: netLoc.village,
      nearestArea: netLoc.nearestArea,
      fullAddress: netLoc.fullAddress
    };

    if (
      netLoc.source !== 'network_fallback' &&
      (!structuredLocation.district || structuredLocation.district === 'পাওয়া যায়নি')
    ) {
      const geo = await reverseGeocodeStructured(netLoc.latitude, netLoc.longitude).catch(() => null);
      if (geo) {
        structuredLocation = {
          ...geo,
          accuracy: netLoc.accuracy,
          isRealGPS: false
        };
      }
    }

    const ipAddress = netLoc.ipAddress || (await fetchClientPublicIp().catch(() => ''));

    return {
      device,
      gps: {
        latitude: netLoc.latitude,
        longitude: netLoc.longitude,
        accuracy: netLoc.accuracy,
        isRealGPS: false,
        source: netLoc.source
      },
      location: structuredLocation,
      ipAddress,
      capturedAt: new Date().toISOString()
    };
  }
}

export const CURRENT_DEVICE_TELEMETRY_KEY = 'bnb_current_device_telemetry';

export interface StoredCurrentDeviceTelemetry {
  deviceId?: string;
  deviceName?: string;
  phoneModel?: string;
  isPrimaryDevice?: boolean;
  latitude?: number;
  longitude?: number;
  fullAddress?: string;
  area?: string;
  district?: string;
  capturedAt?: string;
}

export function persistCurrentDeviceTelemetry(
  telemetry: Partial<MandatoryLoginTelemetry> | null | undefined,
  isPrimaryDevice?: boolean
): void {
  if (typeof window === 'undefined' || !telemetry) return;
  try {
    const dev = telemetry.device;
    const loc = telemetry.location;
    const gps = telemetry.gps;
    const latNum = Number(gps?.latitude ?? loc?.latitude);
    const lngNum = Number(gps?.longitude ?? loc?.longitude);
    const payload: StoredCurrentDeviceTelemetry = {
      deviceId: String(dev?.deviceId || getClientDeviceId() || '').trim() || undefined,
      deviceName: String(dev?.deviceName || '').trim() || undefined,
      phoneModel: String(dev?.phoneModel || '').trim() || undefined,
      isPrimaryDevice:
        typeof isPrimaryDevice === 'boolean' ? isPrimaryDevice : undefined,
      fullAddress: String(loc?.fullAddress || '').trim() || undefined,
      area: String(loc?.nearestArea || loc?.upazila || loc?.village || '').trim() || undefined,
      district: String(loc?.district || '').trim() || undefined,
      capturedAt: String(telemetry.capturedAt || new Date().toISOString())
    };
    if (
      Number.isFinite(latNum) &&
      Number.isFinite(lngNum) &&
      (Math.abs(latNum) > 0.01 || Math.abs(lngNum) > 0.01)
    ) {
      payload.latitude = latNum;
      payload.longitude = lngNum;
    }
    localStorage.setItem(CURRENT_DEVICE_TELEMETRY_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
}

export async function refreshLiveDeviceTelemetrySilently(
  isPrimaryDevice?: boolean
): Promise<void> {
  if (typeof window === 'undefined' || !navigator.geolocation) return;
  try {
    const existingRaw = localStorage.getItem(CURRENT_DEVICE_TELEMETRY_KEY);
    const existing: StoredCurrentDeviceTelemetry = existingRaw ? JSON.parse(existingRaw) : {};
    const device = await collectDeviceInfo().catch(() => null);

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
          const geo = await reverseGeocodeStructured(lat, lng).catch(() => null);
          const merged: StoredCurrentDeviceTelemetry = {
            ...existing,
            deviceId: device?.deviceId || existing.deviceId || getClientDeviceId(),
            deviceName: device?.deviceName || existing.deviceName,
            phoneModel: device?.phoneModel || existing.phoneModel,
            isPrimaryDevice:
              typeof isPrimaryDevice === 'boolean'
                ? isPrimaryDevice
                : existing.isPrimaryDevice,
            latitude: lat,
            longitude: lng,
            fullAddress: geo?.fullAddress || existing.fullAddress,
            area: geo?.nearestArea || geo?.upazila || geo?.village || existing.area,
            district: geo?.district || existing.district,
            capturedAt: new Date().toISOString()
          };
          localStorage.setItem(CURRENT_DEVICE_TELEMETRY_KEY, JSON.stringify(merged));
        } catch {
          // ignore
        }
      },
      () => {
        // Silent refresh never interrupts user
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
    );
  } catch {
    // ignore
  }
}

/**
 * Lightweight, synchronous helper that returns the CURRENT device's model, role & area/location
 * (preferring this phone's own locally stored telemetry so all 5 simultaneous devices record
 * their own real device & GPS rather than overwriting each other from user.loginSecurityInfo).
 * Never includes PIN/password.
 */
export function getCachedTransactionSecurityMeta(user?: any): {
  txDeviceModel?: string;
  txDeviceName?: string;
  txDeviceId?: string;
  txIsPrimaryDevice?: boolean;
  txLocation?: string;
  txArea?: string;
  txDistrict?: string;
  txLatitude?: number;
  txLongitude?: number;
  txCapturedAt?: string;
} {
  let localTel: StoredCurrentDeviceTelemetry | null = null;
  let u = user;
  if (typeof window !== 'undefined') {
    try {
      const rawTel = localStorage.getItem(CURRENT_DEVICE_TELEMETRY_KEY);
      if (rawTel) localTel = JSON.parse(rawTel);
    } catch {
      // ignore
    }
    if (!u) {
      try {
        const raw = localStorage.getItem('amb_last_user');
        if (raw) u = JSON.parse(raw);
      } catch {
        // ignore
      }
    }
  }
  const sec = u?.loginSecurityInfo || {};
  const deviceId = String(localTel?.deviceId || sec.deviceId || '').trim();
  const model = String(localTel?.phoneModel || sec.phoneModel || u?.deviceModel || '').trim();
  const deviceName = String(localTel?.deviceName || sec.deviceName || u?.deviceName || '').trim();
  const district = String(localTel?.district || sec.district || u?.gpsDistrict || u?.district || '').trim();
  const area = String(
    localTel?.area || sec.nearestArea || sec.upazila || sec.village || u?.gpsUpazila || u?.thana || ''
  ).trim();
  const fullLocRaw = String(
    localTel?.fullAddress ||
    sec.fullAddress ||
    u?.fullAddress ||
    (typeof u?.lastLocation === 'string' ? u.lastLocation : '') ||
    [area, district].filter(Boolean).join(', ')
  ).trim();
  const fullLoc = sanitizeLocationText(fullLocRaw);
  const cleanArea = sanitizeLocationText(area);
  const cleanDistrict = sanitizeLocationText(district);
  const latNum = Number(localTel?.latitude ?? sec.latitude ?? u?.latitude);
  const lngNum = Number(localTel?.longitude ?? sec.longitude ?? u?.longitude);
  const accNum = Number(sec.accuracy ?? u?.gpsAccuracy ?? 0);
  const isRealGpsFlag =
    typeof sec.isRealGPS === 'boolean'
      ? sec.isRealGPS
      : typeof u?.hasRealGPS === 'boolean'
        ? u.hasRealGPS
        : (Number.isFinite(accNum) && accNum > 0 && accNum <= 250);
  const isPrimaryRaw =
    typeof localTel?.isPrimaryDevice === 'boolean'
      ? localTel.isPrimaryDevice
      : typeof u?.isPrimaryDevice === 'boolean'
        ? u.isPrimaryDevice
        : undefined;
  const capturedAt = String(localTel?.capturedAt || sec.capturedAt || '').trim();

  const meta: {
    txDeviceModel?: string;
    txDeviceName?: string;
    txDeviceId?: string;
    txIsPrimaryDevice?: boolean;
    txLocation?: string;
    txArea?: string;
    txDistrict?: string;
    txLatitude?: number;
    txLongitude?: number;
    txAccuracy?: number;
    txIsRealGPS?: boolean;
    txLocationSource?: string;
    txCapturedAt?: string;
  } = {};
  if (model) meta.txDeviceModel = model.slice(0, 100);
  if (deviceName) meta.txDeviceName = deviceName.slice(0, 140);
  if (deviceId) meta.txDeviceId = deviceId.slice(0, 120);
  if (typeof isPrimaryRaw === 'boolean') meta.txIsPrimaryDevice = isPrimaryRaw;
  if (fullLoc) meta.txLocation = fullLoc.slice(0, 260);
  if (cleanArea) meta.txArea = cleanArea.slice(0, 120);
  if (cleanDistrict) meta.txDistrict = cleanDistrict.slice(0, 100);
  if (capturedAt) meta.txCapturedAt = capturedAt.slice(0, 64);
  if (Number.isFinite(latNum) && Number.isFinite(lngNum) && (Math.abs(latNum) > 0.01 || Math.abs(lngNum) > 0.01)) {
    meta.txLatitude = latNum;
    meta.txLongitude = lngNum;
    meta.txIsRealGPS = Boolean(isRealGpsFlag);
    meta.txLocationSource = isRealGpsFlag ? 'gps' : 'network_ip';
    if (Number.isFinite(accNum) && accNum > 0) meta.txAccuracy = Math.round(accNum);
  }
  return meta;
}
