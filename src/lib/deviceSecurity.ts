import { Capacitor } from '@capacitor/core';
import { getClientDeviceId, getDeviceFingerprint } from './memberUtils';

export interface CollectedDeviceInfo {
  deviceId: string;
  deviceFingerprint: string;
  deviceName: string;
  phoneModel: string;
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
  code: 'PERMISSION_DENIED' | 'POSITION_UNAVAILABLE' | 'TIMEOUT' | 'UNSUPPORTED';
  constructor(
    code: 'PERMISSION_DENIED' | 'POSITION_UNAVAILABLE' | 'TIMEOUT' | 'UNSUPPORTED',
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
  let nativeAndroidVer = '';
  if (isNative && capPlatform === 'android') {
    try {
      const { getNativeAndroidDeviceInfo } = await import('./nativeLocation');
      const nativeInfo = await getNativeAndroidDeviceInfo();
      if (nativeInfo) {
        nativeDeviceName = String(nativeInfo.deviceName || '').trim();
        nativeModel = String(nativeInfo.model || '').trim();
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
  const deviceName = nativeDeviceName
    ? nativeDeviceName
    : isNative
    ? `${resolvedModel} (BNB App)`
    : `${resolvedModel} • ${browser}`;

  return {
    deviceId,
    deviceFingerprint,
    deviceName,
    phoneModel: resolvedModel,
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

  const nearestArea = village || upazila || district || division || `GPS (${coordFallback})`;
  const resolvedVillage = village || `নিকটস্থ এলাকা: ${upazila || district || coordFallback}`;
  const assembledAddress =
    fullAddress ||
    [village, upazila, district, division, country].filter(Boolean).join(', ') ||
    `GPS: ${coordFallback}`;

  return {
    latitude: lat,
    longitude: lng,
    accuracy: 0,
    isRealGPS: true,
    country: country || 'অজানা দেশ',
    division: division || 'পাওয়া যায়নি',
    district: district || 'পাওয়া যায়নি',
    upazila: upazila || 'পাওয়া যায়নি',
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
  const { getRealDeviceCoordinates, resolveNetworkGeolocationFallback } = await import('./nativeLocation');
  const lang = isBn ? 'bn' : 'en';

  try {
    const res = await getRealDeviceCoordinates(lang, { timeoutMs: 7000 });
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
  } catch {
    // Hardware GPS blocked by browser/iframe/WebView permissions policy or indoor timeout ->
    // Seamlessly resolve real location via our Server Network/IP Geolocation API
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
