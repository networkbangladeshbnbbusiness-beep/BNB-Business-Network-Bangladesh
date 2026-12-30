import React, { useState, useEffect, useCallback, useRef } from 'react';
import { motion } from 'motion/react';
import { MapPin, Navigation, ShieldCheck, AlertTriangle, Settings, CheckCircle2, RefreshCw, X } from 'lucide-react';
import { App as CapApp } from '@capacitor/app';
import { db } from '../lib/firebase';
import { doc, updateDoc } from 'firebase/firestore';
import {
  checkLocationStatus,
  getRealDeviceCoordinates,
  resolveNetworkGeolocationFallback,
  openDeviceLocationSettings,
  openAppLocationSettings,
  NativeLocationError,
  NativeGpsStatus,
  LocationErrorCode
} from '../lib/nativeLocation';
import { reverseGeocodeStructured, fetchClientPublicIp } from '../lib/deviceSecurity';
import { t, useAppLanguage, toEnglishDigits, formatDateTimeEnglishDigits } from '../lib/i18n';

interface LocationPermissionModalProps {
  userId: string;
  onClose: () => void;
  onLocationUpdated?: (locationData: { address: string; ip: string; latitude?: number; longitude?: number }) => void;
}

export const LocationPermissionModal: React.FC<LocationPermissionModalProps> = ({
  userId,
  onClose,
  onLocationUpdated
}) => {
  const lang = useAppLanguage();
  const isBn = lang === 'bn';

  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<NativeGpsStatus | null>(null);
  const [errorState, setErrorState] = useState<{ code: LocationErrorCode; message: string; canOpenSettings?: boolean } | null>(null);
  const [coordsResult, setCoordsResult] = useState<{ lat: number; lng: number; address: string } | null>(null);
  const awaitingSettingsReturnRef = useRef(false);

  const refreshStatus = useCallback(async () => {
    const s = await checkLocationStatus();
    setStatus(s);
    return s;
  }, []);

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  const executeRealLocationFetch = useCallback(async () => {
    setLoading(true);
    setErrorState(null);
    try {
      let lat: number;
      let lng: number;
      let accuracy = 0;
      let isRealGps = true;
      let fullAddress = '';
      let structured: any = null;
      let ip = '';
      let networkWarning = false;

      try {
        const gps = await getRealDeviceCoordinates(lang, { timeoutMs: 8000 });
        lat = gps.latitude;
        lng = gps.longitude;
        accuracy = gps.accuracy;
        fullAddress = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
        try {
          structured = await reverseGeocodeStructured(lat, lng);
          if (structured?.fullAddress) {
            fullAddress = toEnglishDigits(structured.fullAddress);
          }
        } catch {
          networkWarning = true;
        }
        ip = await fetchClientPublicIp().catch(() => '');
      } catch (gpsErr: any) {
        // On Native Android APK when the system GPS switch is genuinely OFF, prompt Location Settings first
        if (
          status?.isNativeAndroid &&
          gpsErr instanceof NativeLocationError &&
          gpsErr.code === 'GPS_DISABLED'
        ) {
          throw gpsErr;
        }
        // Otherwise (browser/iframe Permissions-Policy, WebView restriction, or indoor GPS timeout),
        // seamlessly resolve via our Server Network/IP Geolocation API so the user is never blocked
        const netLoc = await resolveNetworkGeolocationFallback();
        lat = netLoc.latitude;
        lng = netLoc.longitude;
        accuracy = netLoc.accuracy;
        isRealGps = false;
        fullAddress = toEnglishDigits(netLoc.fullAddress);
        structured = netLoc;
        ip = netLoc.ipAddress || '';
      }

      const formattedTime = formatDateTimeEnglishDigits(new Date(), lang);

      const updatePayload: Record<string, any> = {
        latitude: lat,
        longitude: lng,
        lat,
        lng,
        realLat: lat,
        realLng: lng,
        gpsAccuracy: accuracy,
        hasRealGPS: isRealGps,
        fullAddress,
        lastLocation: fullAddress,
        lastLocationAddress: fullAddress,
        lastLoginIP: ip || '',
        locationLastUpdated: formattedTime,
        deviceStatus: 'Online'
      };

      if (structured) {
        updatePayload.gpsCountry = structured.country;
        updatePayload.gpsDivision = structured.division;
        updatePayload.gpsDistrict = structured.district;
        updatePayload.gpsUpazila = structured.upazila;
        updatePayload.gpsVillage = structured.village;
      }

      if (userId) {
        await updateDoc(doc(db, 'users', userId), updatePayload).catch(() => {});
        updateDoc(doc(db, 'agents', userId), {
          latitude: lat,
          longitude: lng,
          realLat: lat,
          realLng: lng,
          hasRealGPS: isRealGps,
          fullAddress
        }).catch(() => {});
        try {
          const [{ apiUrl }, { getSessionAuthHeaders }] = await Promise.all([
            import('../config/api'),
            import('../lib/sessionGuard')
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
              isRealGPS: isRealGps,
              source: isRealGps ? 'gps_exact' : 'network_ip',
              ipAddress: ip || '',
              location: structured ? { ...structured, fullAddress } : { fullAddress }
            })
          }).catch(() => {});
        } catch {}
      }

      try {
        localStorage.setItem('amb_location_permission_granted', 'true');
      } catch {}

      setCoordsResult({
        lat,
        lng,
        address: networkWarning ? `${fullAddress} (${t('locationNetworkError', lang)})` : fullAddress
      });

      if (onLocationUpdated) {
        onLocationUpdated({
          address: fullAddress,
          ip: ip || '',
          latitude: lat,
          longitude: lng
        });
      }

      setTimeout(() => {
        onClose();
      }, 900);
    } catch (err: any) {
      if (err instanceof NativeLocationError) {
        setErrorState({
          code: err.code,
          message: err.message,
          canOpenSettings: err.canOpenSettings
        });
      } else {
        setErrorState({
          code: 'LOCATION_UNAVAILABLE',
          message: t('locationUnavailableError', lang),
          canOpenSettings: false
        });
      }
      await refreshStatus();
    } finally {
      setLoading(false);
    }
  }, [lang, userId, status?.isNativeAndroid, onLocationUpdated, onClose, refreshStatus]);

  // Auto-resume flow whenever user returns to the app from Phone/Location/App Settings
  useEffect(() => {
    let capSub: any = null;
    let checking = false;

    const handleResume = async () => {
      if (checking || loading || coordsResult) return;
      checking = true;
      try {
        const latest = await refreshStatus();
        if (latest.gpsEnabled && latest.permissionGranted) {
          awaitingSettingsReturnRef.current = false;
          setErrorState(null);
          executeRealLocationFetch();
        } else if (awaitingSettingsReturnRef.current && latest.gpsEnabled && !latest.permanentlyDenied) {
          awaitingSettingsReturnRef.current = false;
          executeRealLocationFetch();
        }
      } finally {
        checking = false;
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        handleResume();
      }
    };

    try {
      CapApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) handleResume();
      }).then((sub) => {
        capSub = sub;
      }).catch(() => {});
    } catch {}

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleResume);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleResume);
      if (capSub && typeof capSub.remove === 'function') {
        capSub.remove();
      }
    };
  }, [refreshStatus, executeRealLocationFetch, loading, coordsResult]);

  const handleTurnOnClick = async () => {
    setErrorState(null);
    const current = await refreshStatus();

    if (current.isNativeAndroid && !current.gpsEnabled) {
      awaitingSettingsReturnRef.current = true;
      const opened = await openDeviceLocationSettings();
      if (!opened) {
        setErrorState({
          code: 'GPS_DISABLED',
          message: t('locationGpsDisabledError', lang),
          canOpenSettings: true
        });
      } else {
        setErrorState({
          code: 'GPS_DISABLED',
          message: isBn
            ? 'লোকেশন সেটিংস খোলা হয়েছে। GPS চালু করে অ্যাপে ফিরে এলেই স্বয়ংক্রিয়ভাবে অবস্থান সংগ্রহ করা হবে।'
            : 'Location settings opened. Turn GPS on and return to the app to detect your position automatically.',
          canOpenSettings: true
        });
      }
      return;
    }

    if (current.isNativeAndroid && current.permanentlyDenied) {
      awaitingSettingsReturnRef.current = true;
      await openAppLocationSettings();
      return;
    }

    await executeRealLocationFetch();
  };

  return (
    <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-slate-900/60 dark:bg-black/80 backdrop-blur-xs p-4">
      <motion.div
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
        transition={{ duration: 0.2 }}
        className="w-full sm:max-w-md bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden font-sans text-slate-900 dark:text-slate-100 my-auto"
      >
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center">
              <MapPin className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white leading-tight">
                {t('locationTurnOnTitle', lang)}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isBn ? 'নিরাপদ অবস্থান ও সেবা যাচাই' : 'Location & service verification'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close', lang)}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {t('locationTurnOnSubtitle', lang)}
          </p>

          <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 rounded-2xl p-3.5 space-y-2.5">
            {status && (
              <div className="flex flex-wrap gap-2 pb-1">
                <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                  status.permissionGranted
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                    : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                }`}>
                  <span>{isBn ? 'পারমিশন:' : 'Permission:'}</span>
                  <span>{status.permissionGranted ? (isBn ? 'অনুমোদিত' : 'Allowed') : status.permanentlyDenied ? (isBn ? 'বন্ধ' : 'Blocked') : (isBn ? 'প্রয়োজন' : 'Needed')}</span>
                </span>
                <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                  status.gpsEnabled
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                    : 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
                }`}>
                  <span>GPS:</span>
                  <span>{status.gpsEnabled ? (isBn ? 'চালু' : 'On') : (isBn ? 'বন্ধ' : 'Off')}</span>
                </span>
              </div>
            )}
            <div className="flex items-start gap-3">
              <Navigation className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                {isBn
                  ? 'নিকটস্থ এজেন্ট, কুরিয়ার পয়েন্ট ও রেশন সেবা সঠিকভাবে দেখাতে বাস্তব GPS স্থানাঙ্ক ব্যবহার করা হয়।'
                  : 'Real GPS coordinates are used to find nearby agents, courier points, and ration services.'}
              </p>
            </div>
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                {isBn
                  ? 'লগইন ও আর্থিক লেনদেনের নিরাপত্তা যাচাইয়ে আপনার অবস্থান সুরক্ষিতভাবে সংরক্ষিত থাকে।'
                  : 'Your location helps protect login and transaction security.'}
              </p>
            </div>
          </div>

          {coordsResult && (
            <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 text-xs space-y-1">
              <div className="flex items-center gap-2 font-bold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{t('locationSuccessMsg', lang)}</span>
              </div>
              <p className="font-mono text-[11px] pl-6">
                {toEnglishDigits(`${coordsResult.lat.toFixed(6)}, ${coordsResult.lng.toFixed(6)}`)}
              </p>
            </div>
          )}

          {errorState && (
            <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-200 text-xs space-y-2.5">
              <div className="flex items-start gap-2 leading-relaxed">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                <span>{errorState.message}</span>
              </div>
              {status?.isNativeAndroid && (errorState.code === 'GPS_DISABLED' || errorState.code === 'PERMANENTLY_DENIED' || errorState.code === 'PERMISSION_DENIED') && (
                <div className="flex flex-wrap gap-2 pl-6">
                  {errorState.code === 'GPS_DISABLED' && (
                    <button
                      type="button"
                      onClick={() => {
                        awaitingSettingsReturnRef.current = true;
                        openDeviceLocationSettings();
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-700 text-white text-xs font-semibold hover:bg-rose-800 transition cursor-pointer"
                    >
                      <Settings className="w-3.5 h-3.5" />
                      <span>{t('locationOpenSettingsBtn', lang)}</span>
                    </button>
                  )}
                  {(errorState.code === 'PERMANENTLY_DENIED' || errorState.code === 'PERMISSION_DENIED') && (
                    <button
                      type="button"
                      onClick={() => {
                        awaitingSettingsReturnRef.current = true;
                        openAppLocationSettings();
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 dark:bg-slate-700 text-white text-xs font-semibold hover:bg-slate-900 transition cursor-pointer"
                    >
                      <Settings className="w-3.5 h-3.5" />
                      <span>{t('locationOpenAppSettingsBtn', lang)}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-5 py-4 bg-slate-50 dark:bg-slate-950 border-t border-slate-100 dark:border-slate-800 flex items-center gap-3 pb-safe">
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="flex-1 min-h-[48px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 text-sm font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
          >
            {t('locationLaterBtn', lang)}
          </button>
          <button
            type="button"
            onClick={handleTurnOnClick}
            disabled={loading}
            className="flex-1 min-h-[48px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60"
          >
            {loading ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <MapPin className="w-4 h-4" />
            )}
            <span>
              {errorState
                ? t('locationRetryBtn', lang)
                : status?.isNativeAndroid && !status.gpsEnabled
                ? t('locationOpenSettingsBtn', lang)
                : t('locationTurnOnBtn', lang)}
            </span>
          </button>
        </div>
      </motion.div>
    </div>
  );
};
