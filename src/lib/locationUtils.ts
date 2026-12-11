import { db } from './firebase';
import { doc, updateDoc } from 'firebase/firestore';

export interface LocationData {
  address: string;
  ip: string;
  lat: number;
  lng: number;
  isRealGPS?: boolean;
}

export const fetchRealIpAndLocation = async (): Promise<LocationData> => {
  // Tier 1: ipwho.is (fast, accurate coordinates & city)
  try {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 2000);
    const res = await fetch('https://ipwho.is/', { signal: controller.signal }).catch(() => null);
    clearTimeout(tid);
    if (res && res.ok) {
      const data = await res.json();
      if (data && data.success !== false) {
        const city = data.city || data.region || '';
        const country = data.country || 'Bangladesh';
        const ip = data.ip || '';
        const addr = [city, country].filter(Boolean).join(', ');
        if (typeof data.latitude === 'number' && typeof data.longitude === 'number') {
          return {
            address: addr || `${data.latitude.toFixed(4)}, ${data.longitude.toFixed(4)}`,
            ip: ip || '',
            lat: data.latitude,
            lng: data.longitude,
            isRealGPS: false
          };
        }
      }
    }
  } catch {
    // try next
  }

  // Tier 2: ipapi.co
  try {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 2000);
    const res = await fetch('https://ipapi.co/json/', { signal: controller.signal }).catch(() => null);
    clearTimeout(tid);
    if (res && res.ok) {
      const data = await res.json();
      const city = data.city || data.region || '';
      const country = data.country_name || 'Bangladesh';
      const ip = data.ip || '';
      const addr = [city, country].filter(Boolean).join(', ');
      if (typeof data.latitude === 'number' && typeof data.longitude === 'number') {
        return {
          address: addr || `${data.latitude.toFixed(4)}, ${data.longitude.toFixed(4)}`,
          ip: ip || '',
          lat: data.latitude,
          lng: data.longitude,
          isRealGPS: false
        };
      }
    }
  } catch {
    // try next
  }

  // Tier 3: freeipapi.com
  try {
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 2000);
    const res = await fetch('https://freeipapi.com/api/json', { signal: controller.signal }).catch(() => null);
    clearTimeout(tid);
    if (res && res.ok) {
      const data = await res.json();
      const city = data.cityName || data.regionName || '';
      const country = data.countryName || 'Bangladesh';
      const ip = data.ipAddress || '';
      const addr = [city, country].filter(Boolean).join(', ');
      if (typeof data.latitude === 'number' && typeof data.longitude === 'number') {
        return {
          address: addr || `${data.latitude.toFixed(4)}, ${data.longitude.toFixed(4)}`,
          ip: ip || '',
          lat: data.latitude,
          lng: data.longitude,
          isRealGPS: false
        };
      }
    }
  } catch {
    // try next
  }

  // Default fallback if all fail
  return {
    address: 'ঢাকা, বাংলাদেশ',
    ip: '',
    lat: 23.8103,
    lng: 90.4125,
    isRealGPS: false
  };
};

export const syncUserLocationNow = async (
  userId: string,
  options: { requireRealGps?: boolean } = {}
): Promise<LocationData> => {
  const { toEnglishDigits, formatDateTimeEnglishDigits } = await import('./i18n');
  const formattedTime = formatDateTimeEnglishDigits(new Date());

  const persistLocation = async (data: LocationData) => {
    try {
      const userRef = doc(db, 'users', userId);
      await updateDoc(userRef, {
        latitude: data.lat,
        longitude: data.lng,
        lat: data.lat,
        lng: data.lng,
        realLat: data.lat,
        realLng: data.lng,
        fullAddress: toEnglishDigits(data.address),
        lastLocation: toEnglishDigits(data.address),
        lastLocationAddress: toEnglishDigits(data.address),
        lastLoginIP: data.ip || '',
        ip: data.ip || '',
        lastIp: data.ip || '',
        locationLastUpdated: formattedTime,
        hasRealGPS: data.isRealGPS ?? true,
        deviceStatus: 'Online'
      }).catch(() => {});

      const agentRef = doc(db, 'agents', userId);
      updateDoc(agentRef, {
        latitude: data.lat,
        longitude: data.lng,
        lat: data.lat,
        lng: data.lng,
        realLat: data.lat,
        realLng: data.lng,
        fullAddress: toEnglishDigits(data.address)
      }).catch(() => {});
    } catch (err) {
      console.warn('Failed to sync user location to Firestore:', err);
    }
  };

  try {
    const { getRealDeviceCoordinates } = await import('./nativeLocation');
    const coords = await getRealDeviceCoordinates(undefined, { timeoutMs: 10000 });
    const lat = coords.latitude;
    const lng = coords.longitude;
    const accuracy = Math.round(Number(coords.accuracy || 0));
    let fullAddress = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
    let structuredLoc: any = null;

    try {
      const { reverseGeocodeStructured } = await import('./deviceSecurity');
      structuredLoc = await reverseGeocodeStructured(lat, lng);
      if (structuredLoc?.fullAddress) {
        fullAddress = toEnglishDigits(structuredLoc.fullAddress);
      }
    } catch {}

    const ipLocation = await fetchRealIpAndLocation().catch(() => null);
    const resolvedData: any = {
      lat,
      lng,
      address: fullAddress,
      ip: ipLocation?.ip || '',
      isRealGPS: true,
      structuredLoc
    };

    try {
      const [{ apiUrl }, { getSessionAuthHeaders }] = await Promise.all([
        import('../config/api'),
        import('./sessionGuard')
      ]);
      await fetch(apiUrl('/api/session/update-gps'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getSessionAuthHeaders()
        },
        body: JSON.stringify({
          uid: userId,
          latitude: lat,
          longitude: lng,
          accuracy,
          isRealGPS: true,
          source: coords.provider || 'gps_exact',
          ipAddress: resolvedData.ip || '',
          location: structuredLoc
            ? { ...structuredLoc, fullAddress }
            : { fullAddress }
        })
      }).catch(() => {});
    } catch {}

    try {
      const userRef = doc(db, 'users', userId);
      const locPayload: Record<string, any> = {
        latitude: lat,
        longitude: lng,
        lat,
        lng,
        realLat: lat,
        realLng: lng,
        gpsAccuracy: accuracy,
        fullAddress,
        lastLocation: fullAddress,
        lastLocationAddress: fullAddress,
        lastLoginIP: resolvedData.ip || '',
        locationLastUpdated: formattedTime,
        hasRealGPS: true,
        locationSource: coords.provider || 'gps_exact',
        deviceStatus: 'Online'
      };
      if (structuredLoc) {
        locPayload.gpsCountry = structuredLoc.country;
        locPayload.gpsDivision = structuredLoc.division;
        locPayload.gpsDistrict = structuredLoc.district;
        locPayload.gpsUpazila = structuredLoc.upazila;
        locPayload.gpsVillage = structuredLoc.village;
      }
      await updateDoc(userRef, locPayload).catch(() => {});
    } catch {}

    return resolvedData;
  } catch (gpsError) {
    if (options.requireRealGps) {
      throw gpsError;
    }
    const { resolveNetworkGeolocationFallback } = await import('./nativeLocation');
    const netLoc = await resolveNetworkGeolocationFallback();
    const ipData: LocationData = {
      address: netLoc.fullAddress,
      ip: netLoc.ipAddress,
      lat: netLoc.latitude,
      lng: netLoc.longitude,
      isRealGPS: false
    };
    // Let the server accuracy guard decide whether to store IP fallback (never overwrites real satellite GPS)
    try {
      const [{ apiUrl }, { getSessionAuthHeaders }] = await Promise.all([
        import('../config/api'),
        import('./sessionGuard')
      ]);
      await fetch(apiUrl('/api/session/update-gps'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getSessionAuthHeaders()
        },
        body: JSON.stringify({
          uid: userId,
          latitude: netLoc.latitude,
          longitude: netLoc.longitude,
          accuracy: netLoc.accuracy,
          isRealGPS: false,
          source: netLoc.source,
          ipAddress: netLoc.ipAddress,
          location: netLoc
        })
      }).catch(() => {});
    } catch {
      await persistLocation(ipData);
    }
    return ipData;
  }
};
