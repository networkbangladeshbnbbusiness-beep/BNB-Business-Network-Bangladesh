import React, { useEffect, useState, useRef, useCallback, Suspense } from 'react';
import { ensureAuth, db, handleFirestoreError, OperationType, auth } from './lib/firebase';
import { signOut } from 'firebase/auth';
import { doc, getDoc, getDocFromCache, collection, query, where, getDocs, updateDoc, setDoc, limit, onSnapshot, increment, serverTimestamp, writeBatch, runTransaction } from 'firebase/firestore';
import { User, AppConfig, getEffectiveBalance } from './types';
import { loadAppConfig, DEFAULT_CONFIG } from './lib/config';
import { getStoredLanguage, setStoredLanguage, t as i18nT, Language } from './lib/i18n';
import { checkLocationStatus } from './lib/nativeLocation';
import { normalizeMemberId, findUserInFirestoreByPhone, convertBengaliToEnglishDigits, getClientDeviceId, getDeviceFingerprint, isSameDevice, getNextSequentialMemberId, getDeviceBoundUser, saveUserToLocalBackup, verifyPinUniversal } from './lib/memberUtils';
import { sendEmailOtpDirect, verifyEmailOtpUniversal } from './lib/emailOtpService';
const LoginScreen = React.lazy(() => import('./components/LoginScreen'));
const LockScreen = React.lazy(() => import('./components/LockScreen'));
const SetAppLockModal = React.lazy(() => import('./components/SetAppLockModal'));
const Dashboard = React.lazy(() => import('./components/Dashboard'));
const DrawerMenu = React.lazy(() => import('./components/DrawerMenu'));
import {
  isStandaloneAdminRoute,
  isAdminBuildVariant,
  isAdminAccessBlockedUrl
} from './lib/adminRoute';
import {
  clearStoredAdminToken,
  getAdminDeviceSummary,
  getOrCreateAdminSessionId,
  getStoredAdminToken,
  isOfficialAdminEmail,
  isOfficialAdminUser,
  markAdminSessionOffline,
  OFFICIAL_ADMIN_EMAIL,
  recordAdminLoginSession,
  registerServerAdminSession,
  revokeServerAdminSession,
  setupServerAdminPin
} from './lib/adminAccessControl';
import {
  SESSION_INVALIDATED_EVENT,
  validateActiveServerSession,
  getSessionAuthHeaders
} from './lib/sessionGuard';

export { isStandaloneAdminRoute };

const AdminPanel = React.lazy(() => import('./components/AdminPanel'));

const MaintenanceScreen = React.lazy(() => import('./components/MaintenanceScreen'));
const ForceUpdateScreen = React.lazy(() => import('./components/ForceUpdateScreen'));
const NotificationPrompt = React.lazy(() => import('./components/NotificationPrompt').then((m) => ({ default: m.NotificationPrompt })));
const NotificationBanner = React.lazy(() => import('./components/NotificationBanner').then((m) => ({ default: m.NotificationBanner })));
const LocationPermissionModal = React.lazy(() => import('./components/LocationPermissionModal').then((m) => ({ default: m.LocationPermissionModal })));
const MandatoryNoticeModal = React.lazy(() => import('./components/MandatoryNoticeModal').then((m) => ({ default: m.MandatoryNoticeModal })));
import { syncUserLocationNow } from './lib/locationUtils';
import { setupFCM, setupAdminRealtimePush, unregisterAdminRealtimePush } from './lib/fcm';
import {
  AdminBannerNotification,
  markAdminNotificationRead,
  playAdminMessengerSound,
  setAdminNotificationMutedMinutes,
  storePendingAdminNavigation,
  triggerNativeAdminNotification
} from './lib/adminPushNotifications';
import { navigationManager, useBackHandler } from './lib/navigationManager';
import { ShieldCheck, ShieldAlert, X, RefreshCw, Lock, LogOut, Eye, EyeOff, AlertCircle, AlertTriangle, Home, Mail, KeyRound, ArrowRight } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { App as CapApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { apiUrl } from './config/api';
import { initializeAdMobSDK, maybeShowInterstitialOnNavigation } from './lib/admobService';

// Session marker & persistence manager
if (typeof window !== 'undefined') {
  const currentInstallationKey = 'amb_installation_marker_v3';
  if (!localStorage.getItem(currentInstallationKey)) {
    localStorage.setItem(currentInstallationKey, 'true');
  }
}

function isFakeOrTemporaryUid(uid?: string | null): boolean {
  if (!uid) return true;
  const trimmed = String(uid).trim();
  return (
    !trimmed ||
    trimmed === 'admin_master' ||
    trimmed === 'admin_master_100' ||
    trimmed.startsWith('user_member_') ||
    trimmed.startsWith('user_fallback_')
  );
}

function isCorruptedFallbackUser(u: any): boolean {
  if (!u || typeof u !== 'object') return true;
  if (isFakeOrTemporaryUid(u.uid)) return true;
  if (u.name === 'BNB Member' && (!u.phone || String(u.phone).trim().length < 5)) return true;
  const hasIdentity = Boolean(
    (u.phone && String(u.phone).trim().length >= 5) ||
    (u.email && String(u.email).includes('@')) ||
    isOfficialAdminUser(u) ||
    (u.memberId && u.memberId !== 'BNB00000000' && u.memberId !== 'BNB000000' && u.memberId !== 'N/A' && u.memberId !== 'MAIN_ADMIN')
  );
  return !hasIdentity;
}

function getStoredLocalUser(): User | null {
  if (typeof window === 'undefined') return null;

  const rawRememberedUid = localStorage.getItem('amb_user_uid');
  const rememberedUid = !isFakeOrTemporaryUid(rawRememberedUid) ? rawRememberedUid : null;

  // Clean up any previously corrupted fake UID in localStorage
  if (rawRememberedUid && isFakeOrTemporaryUid(rawRememberedUid)) {
    try { localStorage.removeItem('amb_user_uid'); } catch (e) {}
  }

  const lastUserRaw = localStorage.getItem('amb_last_user') || localStorage.getItem('bnb_last_user');
  if (lastUserRaw) {
    try {
      const parsed = JSON.parse(lastUserRaw);
      if (parsed && !isCorruptedFallbackUser(parsed)) {
        const effectiveUid = !isFakeOrTemporaryUid(parsed.uid) ? parsed.uid : rememberedUid;
        if (effectiveUid) {
          const isOfficial = isOfficialAdminUser(parsed);
          if (!isOfficial) {
            try {
              localStorage.removeItem('amb_standalone_admin_software');
              localStorage.removeItem('amb_admin_mode');
              localStorage.removeItem('amb_standalone_admin_user');
              localStorage.removeItem('bnb_admin_api_token');
              sessionStorage.removeItem('amb_admin_active_view');
              sessionStorage.removeItem('bnb_studio_user_preview');
              sessionStorage.removeItem('bnb_admin_api_token');
            } catch (e) {}
          }
          const storedBal = Number(localStorage.getItem('amb_user_balance') || '0');
          const parsedBal = getEffectiveBalance(parsed);
          const finalBal = parsedBal > 0 ? parsedBal : (storedBal > 0 ? storedBal : 0);
          return {
            ...parsed,
            uid: effectiveUid,
            role: isOfficial ? 'admin' : (parsed.role === 'agent' ? 'agent' : 'user'),
            balance: finalBal,
            mainBalance: finalBal
          };
        }
      } else if (parsed && isCorruptedFallbackUser(parsed)) {
        try { localStorage.removeItem('amb_last_user'); } catch (e) {}
      }
    } catch (e) {}
  }

  const rememberedPhone = localStorage.getItem('amb_user_phone');
  if (rememberedUid && !isFakeOrTemporaryUid(rememberedUid) && rememberedPhone && rememberedPhone.trim().length >= 5) {
    const storedBal = Number(localStorage.getItem('amb_user_balance') || '0');
    const cachedPinUid = localStorage.getItem('amb_user_pin_uid') || '';
    const safeCachedPin = cachedPinUid === rememberedUid ? (localStorage.getItem('amb_user_pin') || '') : '';
    const cachedMid = localStorage.getItem('bnb_user_member_id') || localStorage.getItem('amb_user_member_id') || '';
    return {
      uid: rememberedUid,
      name: localStorage.getItem('amb_user_name') || 'সদস্য',
      phone: rememberedPhone,
      memberId: cachedMid && cachedMid !== 'BNB00000000' ? cachedMid : '',
      pin: safeCachedPin,
      role: 'user',
      balance: storedBal,
      mainBalance: storedBal,
      savings: Number(localStorage.getItem('amb_user_savings') || '0'),
      telecomBalance: Number(localStorage.getItem('amb_user_telecom_balance') || '0'),
      superShopBalance: Number(localStorage.getItem('amb_user_super_shop_balance') || '0'),
      dueLoan: Number(localStorage.getItem('amb_user_due_loan') || '0'),
      createdAt: new Date().toISOString(),
      status: 'active',
      samityStatus: (localStorage.getItem('amb_user_samity_status') as any) || 'none'
    };
  }

  // Check server-issued session cookies ONLY if they contain a real UID
  try {
    const rawCookies = typeof document !== 'undefined' ? (document.cookie || '') : '';
    if (rawCookies) {
      const getCookieVal = (cName: string) => {
        const m = rawCookies.match(new RegExp('(^|;\\s*)' + cName + '=([^;]*)'));
        return m ? decodeURIComponent(m[2]) : '';
      };
      const cookieUid = getCookieVal('bnb_active_uid');
      const cookiePhone = getCookieVal('bnb_active_phone');
      const cookieName = getCookieVal('bnb_active_name') || localStorage.getItem('amb_user_name') || 'সদস্য';
      const cookieMemberId = getCookieVal('bnb_active_member_id') || localStorage.getItem('bnb_user_member_id') || '';

      if (!isFakeOrTemporaryUid(cookieUid) && cookieUid && cookiePhone && cookiePhone.trim().length >= 5) {
        const storedBal = Number(localStorage.getItem('amb_user_balance') || '0');
        const cachedPinUid = localStorage.getItem('amb_user_pin_uid') || '';
        const safeCachedPin = cachedPinUid === cookieUid ? (localStorage.getItem('amb_user_pin') || '') : '';
        return {
          uid: cookieUid,
          name: cookieName,
          phone: cookiePhone || '',
          memberId: cookieMemberId && cookieMemberId !== 'BNB00000000' ? cookieMemberId : '',
          pin: safeCachedPin,
          role: 'user',
          balance: storedBal,
          mainBalance: storedBal,
          savings: Number(localStorage.getItem('amb_user_savings') || '0'),
          telecomBalance: 0,
          superShopBalance: 0,
          dueLoan: 0,
          createdAt: new Date().toISOString(),
          status: 'active',
          samityStatus: 'none'
        };
      }
    }
  } catch (e) {}

  return null;
}

export function isAuthorizedAdminUser(u?: User | null): boolean {
  return isOfficialAdminUser(u);
}

export default function App() {
  const [currentUser, setCurrentUser] = useState<User | null>(() => {
    const stored = getStoredLocalUser();
    if (stored) return stored;
    return null;
  });
  const [isLocked, setIsLocked] = useState(() => {
    try {
      if (typeof window !== 'undefined') {
        const path = window.location.pathname.toLowerCase();
        const search = window.location.search.toLowerCase();
        const hasPendingInvoice = Boolean(localStorage.getItem('amb_pending_zinipay_invoice'));
        if (
          search.includes('status=') ||
          search.includes('payment_status=') ||
          search.includes('val_id=') ||
          path.includes('/payment/result') ||
          hasPendingInvoice
        ) {
          sessionStorage.setItem('amb_session_unlocked', 'true');
          return false;
        }
        if (sessionStorage.getItem('amb_session_unlocked') === 'true') {
          return false;
        }
        const rememberedUid = localStorage.getItem('amb_user_uid');
        const rememberedPhone = localStorage.getItem('amb_user_phone');
        if (rememberedUid || rememberedPhone) {
          return true;
        }
      }
    } catch (e) {}
    return false;
  });
  const [showSetLockModal, setShowSetLockModal] = useState(false);
  const [authUid, setAuthUid] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [isRestoringPaymentSession, setIsRestoringPaymentSession] = useState(() => {
    try {
      if (typeof window !== 'undefined') {
        const path = window.location.pathname.toLowerCase();
        const search = window.location.search.toLowerCase();
        const hasPendingInvoice = Boolean(localStorage.getItem('amb_pending_zinipay_invoice'));
        const isPaymentRedirect =
          path.includes('/payment') ||
          search.includes('status=') ||
          search.includes('val_id=') ||
          search.includes('payment_status=') ||
          hasPendingInvoice;
        const existingUser = getStoredLocalUser();
        return Boolean(isPaymentRedirect && !existingUser);
      }
    } catch (e) {}
    return false;
  });
  useEffect(() => {
    if (isRestoringPaymentSession) {
      const timer = setTimeout(() => {
        setIsRestoringPaymentSession(false);
        setCurrentUser(prev => {
          if (prev && !isCorruptedFallbackUser(prev)) return prev;
          const u = getStoredLocalUser();
          if (u && !isCorruptedFallbackUser(u)) return u;
          return prev;
        });
        setActiveTab('home');
        setTabHistory(['home']);
      }, 3500);
      return () => clearTimeout(timer);
    }
  }, [isRestoringPaymentSession]);

  const [paymentToast, setPaymentToast] = useState<{ message: string; type: 'success' | 'cancel' | 'error' } | null>(null);

  useEffect(() => {
    if (paymentToast) {
      const t = setTimeout(() => setPaymentToast(null), 6000);
      return () => clearTimeout(t);
    }
  }, [paymentToast]);

  // Dismiss single startup splash screen smoothly once App is mounted
  useEffect(() => {
    if (typeof window !== 'undefined' && (window as any).__hideAppSplash) {
      (window as any).__hideAppSplash();
    }
  }, []);

  const setShowSplash = (_val?: boolean) => {
    if (typeof window !== 'undefined' && (window as any).__hideAppSplash) {
      (window as any).__hideAppSplash();
    }
  };
  const [appConfig, setAppConfig] = useState<AppConfig>(() => {
    try {
      const cached = localStorage.getItem('amb_app_config');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (
          parsed.appName &&
          (parsed.appName.toUpperCase().includes('MAYADIN') ||
            parsed.appName.trim().toLowerCase() === 'bnb business network bangladesh')
        ) {
          parsed.appName = 'BNB Business Network Bangladesh';
        }
        return { ...DEFAULT_CONFIG, ...parsed };
      }
    } catch (e) {
      console.warn("Failed to parse cached appConfig", e);
    }
    return DEFAULT_CONFIG;
  });
  const [preferRegister, setPreferRegister] = useState(false);
  const [adminBypassed, setAdminBypassed] = useState(false);
    const CURRENT_APP_VERSION = "2.0";

  // Unique client-side device identifier & hardware fingerprint for single device locking across App + Web
  const [deviceId] = useState(() => getClientDeviceId());
  const [deviceFingerprint] = useState(() => getDeviceFingerprint());


  // Online Payment Status Feedback Modal State
  const [paymentNotice, setPaymentNotice] = useState<{
    status: 'verifying' | 'success' | 'cancelled' | 'failed' | 'pending';
    amount?: number;
    trxId?: string;
    gateway?: string;
    error?: string;
    pollCount?: number;
  } | null>(null);

  const paymentPollingRef = useRef<any>(null);

  // Authoritative live balance refresher from Firestore
  const syncFreshUserBalance = useCallback(async (pAmount?: number, pTrxId?: string) => {
    const storedUid = localStorage.getItem('amb_user_uid');
    if (!storedUid || isFakeOrTemporaryUid(storedUid)) return;
    try {
      const userDocRef = doc(db, 'users', storedUid);
      const snap = await getDoc(userDocRef).catch(() => getDocFromCache(userDocRef).catch(() => null));
      if (snap && snap.exists()) {
        const uData = { ...(snap.data() as User), uid: snap.id };
        const effectiveBal = getEffectiveBalance(uData);
        uData.balance = effectiveBal;
        (uData as any).mainBalance = effectiveBal;
        setCurrentUser((prev) => prev ? { ...prev, ...uData, balance: effectiveBal, mainBalance: effectiveBal } : uData);
        localStorage.setItem('amb_user_balance', String(effectiveBal));
        localStorage.setItem('amb_last_user', JSON.stringify(uData));
        saveUserToLocalBackup(uData);
        window.dispatchEvent(new CustomEvent('amb_admin_sync_tick', { detail: { time: Date.now() } }));
        window.dispatchEvent(new CustomEvent('bnb_balance_updated', { detail: { amount: pAmount || 0, newBalance: effectiveBal } }));
      }
    } catch (e) {
      console.warn('Live balance refresh warning:', e);
    }
  }, []);

  // Authoritative User Session Restorer from Server + Firestore (by valId, uid, phone, or device backup)
  const restoreRealUserSession = useCallback(async (valId?: string, urlUid?: string, urlToken?: string): Promise<User | null> => {
    let targetValId = valId || '';
    let targetUid = (!isFakeOrTemporaryUid(urlUid) ? urlUid : '') || '';
    let targetPhone = localStorage.getItem('amb_user_phone') || '';

    try {
      const pendingRaw = localStorage.getItem('amb_pending_zinipay_invoice');
      if (pendingRaw) {
        const pendingParsed = JSON.parse(pendingRaw);
        if (!targetValId && pendingParsed?.val_id) targetValId = pendingParsed.val_id;
        if (!targetUid && pendingParsed?.userId && !isFakeOrTemporaryUid(pendingParsed.userId)) {
          targetUid = pendingParsed.userId;
        }
        if (!targetPhone && pendingParsed?.phone) targetPhone = pendingParsed.phone;
      }
    } catch (e) {}

    if (!targetUid) {
      const remUid = localStorage.getItem('amb_user_uid');
      if (remUid && !isFakeOrTemporaryUid(remUid)) targetUid = remUid;
    }

    const persistAndReturnUser = (rawUser: any): User => {
      const effectiveBal = getEffectiveBalance(rawUser);
      const normalizedUser: User = {
        ...rawUser,
        uid: rawUser.uid || targetUid,
        balance: effectiveBal,
        mainBalance: effectiveBal
      };
      try {
        localStorage.setItem('amb_user_uid', normalizedUser.uid);
        if (normalizedUser.phone) localStorage.setItem('amb_user_phone', normalizedUser.phone);
        if (normalizedUser.name) localStorage.setItem('amb_user_name', normalizedUser.name);
        if (normalizedUser.role) localStorage.setItem('amb_user_role', normalizedUser.role);
        if (normalizedUser.memberId) {
          localStorage.setItem('bnb_user_member_id', normalizedUser.memberId);
          localStorage.setItem('amb_user_member_id', normalizedUser.memberId);
        }
        localStorage.setItem('amb_user_balance', String(effectiveBal));
        localStorage.setItem('amb_last_user', JSON.stringify(normalizedUser));
        saveUserToLocalBackup(normalizedUser);
      } catch (e) {}
      return normalizedUser;
    };

    // 1. Try server-side /api/payment/restore-session first
    if (targetValId || targetUid || urlToken) {
      try {
        const res = await fetch(apiUrl('/api/payment/restore-session'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ val_id: targetValId, uid: targetUid, token: urlToken || '' })
        });
        if (res.ok) {
          const data = await res.json();
          if (data && data.success && data.user && !isCorruptedFallbackUser(data.user)) {
            return persistAndReturnUser(data.user);
          }
        }
      } catch (e) {}
    }

    // 2. Direct client-side Firestore lookup by targetUid
    try {
      await ensureAuth().catch(() => {});
      if (targetUid && !isFakeOrTemporaryUid(targetUid)) {
        const uRef = doc(db, 'users', targetUid);
        const uSnap = await getDoc(uRef).catch(() => getDocFromCache(uRef).catch(() => null));
        if (uSnap && uSnap.exists()) {
          return persistAndReturnUser({ ...uSnap.data(), uid: uSnap.id });
        }
      }

      // 3. Direct client-side Firestore lookup via deposits/{targetValId} or zinipay_invoices/{targetValId}
      if (targetValId) {
        let depData: any = null;
        const depRef = doc(db, 'deposits', targetValId);
        const depSnap = await getDoc(depRef).catch(() => getDocFromCache(depRef).catch(() => null));
        if (depSnap && depSnap.exists()) {
          depData = depSnap.data();
        } else {
          const invRef = doc(db, 'zinipay_invoices', targetValId);
          const invSnap = await getDoc(invRef).catch(() => getDocFromCache(invRef).catch(() => null));
          if (invSnap && invSnap.exists()) depData = invSnap.data();
        }

        if (depData) {
          const depUid = depData.userId || depData.uid || '';
          const depPhone = depData.userPhone || depData.phone || '';
          if (depUid && !isFakeOrTemporaryUid(depUid)) {
            const uRef = doc(db, 'users', depUid);
            const uSnap = await getDoc(uRef).catch(() => getDocFromCache(uRef).catch(() => null));
            if (uSnap && uSnap.exists()) {
              return persistAndReturnUser({ ...uSnap.data(), uid: uSnap.id });
            }
          }
          if (depPhone) {
            const foundByPhone = await findUserInFirestoreByPhone(db, depPhone);
            if (foundByPhone && foundByPhone.data) {
              return persistAndReturnUser({ ...foundByPhone.data, uid: foundByPhone.id });
            }
          }
        }
      }

      // 4. Lookup by phone if available
      if (targetPhone && targetPhone.trim().length >= 5) {
        const foundByPhone = await findUserInFirestoreByPhone(db, targetPhone);
        if (foundByPhone && foundByPhone.data) {
          return persistAndReturnUser({ ...foundByPhone.data, uid: foundByPhone.id });
        }
      }
    } catch (e) {
      console.warn('Client-side restoreRealUserSession fallback error:', e);
    }

    // 5. Final fallback to stored local user or device-bound backup (never a fake user)
    const local = getStoredLocalUser();
    if (local && !isCorruptedFallbackUser(local)) {
      return local;
    }
    return null;
  }, []);

  // Polling Engine: Poll backend every 3 seconds up to 2 minutes (40 attempts)
  const startPaymentPolling = useCallback((valId: string, invoiceId?: string) => {
    if (paymentPollingRef.current) {
      clearInterval(paymentPollingRef.current);
      paymentPollingRef.current = null;
    }

    setPaymentNotice({
      status: 'verifying',
      gateway: 'ZiniPay',
      pollCount: 1
    });

    let attempts = 0;
    const maxAttempts = 40; // 40 * 3 seconds = 120s (2 minutes)
    const storedUid = localStorage.getItem('amb_user_uid') || '';

    const executeCheck = async () => {
      attempts++;
      try {
        const res = await fetch(apiUrl('/api/payment/check-status'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            val_id: valId,
            invoice_id: invoiceId || valId,
            userId: storedUid
          })
        });

        if (res.ok) {
          const data = await res.json();
          if (data && data.success && data.status === 'completed') {
            if (paymentPollingRef.current) {
              clearInterval(paymentPollingRef.current);
              paymentPollingRef.current = null;
            }
            try { localStorage.removeItem('amb_pending_zinipay_invoice'); } catch (e) {}

            const confirmedAmount = Number(data.amount || 0);
            const confirmedTrx = data.trxId || valId;
            setPaymentNotice({
              status: 'success',
              amount: confirmedAmount,
              trxId: confirmedTrx,
              gateway: 'ZiniPay'
            });
            syncFreshUserBalance(confirmedAmount, confirmedTrx);
            return;
          }

          if (data && (data.status === 'failed' || data.status === 'cancelled')) {
            if (paymentPollingRef.current) {
              clearInterval(paymentPollingRef.current);
              paymentPollingRef.current = null;
            }
            try { localStorage.removeItem('amb_pending_zinipay_invoice'); } catch (e) {}
            setPaymentNotice({
              status: data.status === 'cancelled' ? 'cancelled' : 'failed',
              error: data.message || (data.status === 'cancelled' ? 'পেমেন্ট বাতিল করা হয়েছে।' : 'পেমেন্ট সম্পন্ন হতে পারেনি।'),
              gateway: 'ZiniPay'
            });
            return;
          }
        }
      } catch (pollErr) {
        console.warn('[Payment Polling] Error:', pollErr);
      }

      if (attempts >= maxAttempts) {
        if (paymentPollingRef.current) {
          clearInterval(paymentPollingRef.current);
          paymentPollingRef.current = null;
        }
        setPaymentNotice({
          status: 'pending',
          error: 'পেমেন্ট যাচাইকরণ চলমান আছে। আপনার ব্যালেন্স কিছুক্ষণের মধ্যে স্বয়ংক্রিয়ভাবে আপডেট হবে।',
          gateway: 'ZiniPay'
        });
      } else {
        setPaymentNotice(prev => prev && prev.status === 'verifying' ? { ...prev, pollCount: attempts + 1 } : prev);
      }
    };

    // First check immediately, then every 3 seconds
    executeCheck();
    paymentPollingRef.current = setInterval(executeCheck, 3000);
  }, [syncFreshUserBalance]);

  // Multi-platform Payment Handshake: Supports Web URL (/payment/result?status=..., /wallet?status=...), Android App Links & App Resume
  useEffect(() => {
    // Handle in-app silent cancellation/failure event from JenifyPaymentGateway
    const handleInAppPaymentCancelledOrFailed = (e: any) => {
      const detail = e?.detail || {};
      const status = detail.status === 'cancelled' ? 'cancelled' : 'failed';
      try {
        localStorage.removeItem('amb_pending_zinipay_invoice');
        localStorage.removeItem('amb_zinipay_redirect_active');
      } catch (err) {}
      setSelectedAction(null);
      setActiveTab('home');
      setTabHistory(['home']);
      setPaymentNotice({
        status,
        gateway: 'ZiniPay',
        error: status === 'cancelled' ? undefined : 'পেমেন্ট সম্পন্ন হতে পারেনি।'
      });
      setPaymentToast({
        message: status === 'cancelled'
          ? 'পেমেন্ট বাতিল করা হয়েছে। আপনার কোনো টাকা কাটা হয়নি।'
          : 'পেমেন্ট সম্পন্ন হতে পারেনি। অনুগ্রহ করে আবার চেষ্টা করুন।',
        type: status === 'cancelled' ? 'cancel' : 'error'
      });
      syncFreshUserBalance();
      try {
        window.dispatchEvent(new CustomEvent('bnb_reveal_dashboard_balance'));
      } catch (err) {}
    };
    window.addEventListener('bnb_payment_cancelled_or_failed', handleInAppPaymentCancelledOrFailed);

    // Handle payment discovered as completed upon returning to Dashboard via Back button
    const handlePaymentCompletedOnReturn = (e: any) => {
      const detail = e?.detail || {};
      const confirmedAmount = Number(detail.amount || 0);
      const confirmedTrx = detail.trxId || '';
      try {
        localStorage.removeItem('amb_pending_zinipay_invoice');
        localStorage.removeItem('amb_zinipay_redirect_active');
      } catch (err) {}
      setSelectedAction(null);
      setActiveTab('home');
      setTabHistory(['home']);
      setPaymentNotice({
        status: 'success',
        amount: confirmedAmount,
        trxId: confirmedTrx,
        gateway: 'ZiniPay'
      });
      setPaymentToast({
        message: 'আপনার অনলাইন পেমেন্ট সফল হয়েছে এবং ওয়ালেট ব্যালেন্সে যোগ হয়েছে!',
        type: 'success'
      });
      syncFreshUserBalance(confirmedAmount, confirmedTrx);
      try {
        window.dispatchEvent(new CustomEvent('bnb_reveal_dashboard_balance'));
      } catch (err) {}
    };
    window.addEventListener('bnb_payment_completed_on_return', handlePaymentCompletedOnReturn);

    // Global listener: 100% Guaranteed return to dashboard from payment or website back
    const handleForceReturnToDashboard = () => {
      try {
        localStorage.removeItem('amb_zinipay_redirect_active');
        localStorage.removeItem('amb_pending_zinipay_invoice');
      } catch (e) {}
      sessionStorage.setItem('amb_session_unlocked', 'true');
      setIsLocked(false);
      setShowSplash(false);
      setIsRestoringPaymentSession(false);
      setActiveTab('home');
      setTabHistory(['home']);
      setSelectedAction(null);
      setDrawerOpen(false);
      if (typeof window !== 'undefined') {
        try {
          window.history.replaceState({ amb_root: true }, '', '/dashboard');
        } catch (e) {}
      }
      try {
        window.dispatchEvent(new CustomEvent('bnb_reveal_dashboard_balance'));
      } catch (e) {}
    };
    window.addEventListener('bnb_force_return_to_dashboard', handleForceReturnToDashboard);

    // Helper to reconcile when user presses Back from external ZiniPay payment method page without ?status= params
    const checkBackFromGatewayWithoutParams = () => {
      try {
        const redirectTs = Number(localStorage.getItem('amb_zinipay_redirect_active') || '0');
        const pendingRaw = localStorage.getItem('amb_pending_zinipay_invoice');
        if (!redirectTs && !pendingRaw) return;
        if (redirectTs > 0 && Date.now() - redirectTs < 600) return;

        localStorage.removeItem('amb_zinipay_redirect_active');
        sessionStorage.setItem('amb_session_unlocked', 'true');
        setIsLocked(false);
        setShowSplash(false);
        setActiveTab('home');
        setTabHistory(['home']);
        setSelectedAction(null);

        const pendingInv = pendingRaw ? JSON.parse(pendingRaw) : null;
        const pValId = pendingInv?.val_id || pendingInv?.invoice_id || '';
        const storedUid = localStorage.getItem('amb_user_uid') || '';

        restoreRealUserSession(pValId, storedUid).then(freshUser => {
          if (freshUser && !isCorruptedFallbackUser(freshUser)) {
            setCurrentUser(freshUser);
          } else {
            syncFreshUserBalance();
          }
          try {
            window.dispatchEvent(new CustomEvent('bnb_reveal_dashboard_balance'));
          } catch (err) {}
        }).catch(() => {});

        if (pValId) {
          fetch(apiUrl('/api/payment/check-status'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              val_id: pendingInv?.val_id || pValId,
              invoice_id: pendingInv?.invoice_id || pValId,
              userId: storedUid
            })
          })
            .then(r => r.json())
            .then(data => {
              if (data && data.success && data.status === 'completed') {
                try { localStorage.removeItem('amb_pending_zinipay_invoice'); } catch (e) {}
                const confirmedAmount = Number(data.amount || pendingInv?.amount || 0);
                const confirmedTrx = data.trxId || pValId;
                setPaymentNotice({
                  status: 'success',
                  amount: confirmedAmount,
                  trxId: confirmedTrx,
                  gateway: 'ZiniPay'
                });
                setPaymentToast({
                  message: 'আপনার অনলাইন পেমেন্ট সফল হয়েছে এবং ওয়ালেট ব্যালেন্সে যোগ হয়েছে!',
                  type: 'success'
                });
                syncFreshUserBalance(confirmedAmount, confirmedTrx);
              } else {
                try { localStorage.removeItem('amb_pending_zinipay_invoice'); } catch (e) {}
              }
              try {
                window.dispatchEvent(new CustomEvent('bnb_reveal_dashboard_balance'));
              } catch (err) {}
            })
            .catch(() => {});
        }
      } catch (e) {}
    };

    const handlePageShowFromGateway = (ev?: PageTransitionEvent) => {
      const hasStatusParam = window.location.search.includes('status=') || window.location.search.includes('payment_status=');
      if (!hasStatusParam) {
        checkBackFromGatewayWithoutParams();
      }
    };
    window.addEventListener('pageshow', handlePageShowFromGateway);

    // 1. Web return & App Link URL handler
    if (typeof window !== 'undefined') {
      const search = window.location.search;
      const pathname = window.location.pathname.toLowerCase();
      const hasPaymentSearchParams =
        search.includes('status=') ||
        search.includes('payment_status=') ||
        search.includes('val_id=');

      if (!hasPaymentSearchParams && !pathname.includes('/payment/result')) {
        // User returned to / or /dashboard via Browser Back button from ZiniPay payment method page
        checkBackFromGatewayWithoutParams();
      } else if (
        pathname.includes('/payment/result') ||
        pathname.includes('/wallet') ||
        pathname.includes('/dashboard') ||
        hasPaymentSearchParams
      ) {
        try {
          const cleanSearch = search.startsWith('?') ? '?' + search.slice(1).replace(/\?/g, '&') : search;
          const urlParams = new URLSearchParams(cleanSearch);
          const rawStatus = (urlParams.get('status') || urlParams.get('payment_status') || '').toLowerCase();
          const valId = urlParams.get('val_id') || urlParams.get('valId') || urlParams.get('invoice_id') || urlParams.get('invoiceId') || '';
          const urlUid = urlParams.get('uid') || '';
          const urlToken = urlParams.get('token') || '';
          const targetOrigin = urlParams.get('origin') || '';

          if (hasPaymentSearchParams && window.parent && window.parent !== window) {
            try {
              window.parent.postMessage({
                type: 'BNB_PAYMENT_IFRAME_RESULT',
                status: rawStatus || 'cancelled',
                val_id: valId,
                uid: urlUid
              }, '*');
            } catch (e) {}
          }

          if (targetOrigin && targetOrigin.startsWith('http') && typeof window !== 'undefined') {
            try {
              const currentHost = window.location.hostname;
              const targetUrl = new URL(targetOrigin);
              if (targetUrl.hostname !== currentHost) {
                const newSearch = cleanSearch.replace(/[?&]origin=[^&]+/, '');
                const targetFull = `${targetOrigin.replace(/\/$/, '')}/dashboard${newSearch ? (newSearch.startsWith('?') ? newSearch : `?${newSearch}`) : ''}`;
                window.location.replace(targetFull);
                return;
              }
            } catch (e) {}
          }

          // 1. Preserve user session and unlock directly
          sessionStorage.setItem('amb_session_unlocked', 'true');
          setIsLocked(false);
          setShowSplash(false);

          const applyPaymentStatusNotices = () => {
            setActiveTab('home');
            setTabHistory(['home']);
            setSelectedAction(null);
            try {
              localStorage.removeItem('amb_zinipay_redirect_active');
              window.dispatchEvent(new CustomEvent('bnb_reveal_dashboard_balance'));
            } catch (e) {}

            if (rawStatus === 'success') {
              startPaymentPolling(valId);
              setPaymentToast({
                message: 'আপনার অনলাইন পেমেন্ট সফল হয়েছে এবং ওয়ালেট ব্যালেন্সে যোগ হচ্ছে...',
                type: 'success'
              });
            } else if (rawStatus === 'cancel' || rawStatus === 'cancelled') {
              if (valId) {
                fetch(apiUrl('/api/payment/check-status'), {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ val_id: valId, status: 'cancelled' })
                })
                  .then(r => r.json())
                  .then(data => {
                    if (data && data.success && data.status === 'completed') {
                      const confirmedAmount = Number(data.amount || 0);
                      const confirmedTrx = data.trxId || valId;
                      setPaymentNotice({
                        status: 'success',
                        amount: confirmedAmount,
                        trxId: confirmedTrx,
                        gateway: 'ZiniPay'
                      });
                      setPaymentToast({
                        message: 'আপনার অনলাইন পেমেন্ট সফল হয়েছে এবং ওয়ালেট ব্যালেন্সে যোগ হয়েছে!',
                        type: 'success'
                      });
                      syncFreshUserBalance(confirmedAmount, confirmedTrx);
                    }
                  })
                  .catch(() => {});
              }
              try { localStorage.removeItem('amb_pending_zinipay_invoice'); } catch (e) {}
              setPaymentNotice({
                status: 'cancelled',
                gateway: 'ZiniPay'
              });
              setPaymentToast({
                message: 'পেমেন্ট বাতিল করা হয়েছে। আপনার কোনো টাকা কাটা হয়নি।',
                type: 'cancel'
              });
            } else if (rawStatus === 'failed') {
              try { localStorage.removeItem('amb_pending_zinipay_invoice'); } catch (e) {}
              setPaymentNotice({
                status: 'failed',
                error: urlParams.get('error') || 'পেমেন্ট সম্পন্ন হতে পারেনি।',
                gateway: 'ZiniPay'
              });
              setPaymentToast({
                message: urlParams.get('error') || 'পেমেন্ট সম্পন্ন হতে পারেনি। অনুগ্রহ করে আবার চেষ্টা করুন।',
                type: 'error'
              });
            }

            // Clean URL without reloading: redirect cleanly to /dashboard
            window.history.replaceState({ amb_root: true }, '', '/dashboard');
            window.history.pushState({ amb_active: true }, '');
          };

          const existingLocalUser = (currentUser && !isCorruptedFallbackUser(currentUser))
            ? currentUser
            : getStoredLocalUser();

          if (existingLocalUser && !isCorruptedFallbackUser(existingLocalUser)) {
            setCurrentUser(existingLocalUser);
            setIsRestoringPaymentSession(false);
            applyPaymentStatusNotices();
            // Also refresh authoritative balance from Firestore / server in background
            restoreRealUserSession(valId, urlUid || existingLocalUser.uid, urlToken).then(freshUser => {
              if (freshUser && !isCorruptedFallbackUser(freshUser)) {
                setCurrentUser(freshUser);
              } else {
                syncFreshUserBalance();
              }
            }).catch(() => {});
          } else {
            // No valid local user in memory yet: hold in restoring state (never flash LoginScreen or fake 0 balance)
            setIsRestoringPaymentSession(true);
            applyPaymentStatusNotices();
            restoreRealUserSession(valId, urlUid, urlToken)
              .then(restored => {
                if (restored && !isCorruptedFallbackUser(restored)) {
                  setCurrentUser(restored);
                }
                setIsRestoringPaymentSession(false);
              })
              .catch(() => {
                setIsRestoringPaymentSession(false);
              });
          }
        } catch (e) {
          console.warn('Error reading payment status params:', e);
          setIsRestoringPaymentSession(false);
        }
      }
    }

    // 2. Android Native Deep Link & App Links Listener (CapApp.appUrlOpen)
    let urlListenerSub: any = null;
    let stateListenerSub: any = null;

    try {
      CapApp.addListener('appUrlOpen', (event) => {
        try {
          const rawUrl = event?.url || '';
          if (
            rawUrl.includes('status=') ||
            rawUrl.includes('payment') ||
            rawUrl.includes('zinipay') ||
            rawUrl.includes('wallet') ||
            rawUrl.includes('dashboard')
          ) {
            const cleanUrl = rawUrl.replace('bnbnetwork://', 'https://businessnetworkbangladesh.com/');
            const parsed = new URL(cleanUrl);
            const rawStatus = (parsed.searchParams.get('status') || parsed.searchParams.get('payment_status') || '').toLowerCase();
            const valId = parsed.searchParams.get('val_id') || parsed.searchParams.get('valId') || parsed.searchParams.get('invoice_id') || '';
            const urlUid = parsed.searchParams.get('uid') || '';
            const urlToken = parsed.searchParams.get('token') || '';

            sessionStorage.setItem('amb_session_unlocked', 'true');
            setIsLocked(false);
            setShowSplash(false);

            try {
              Browser.close().catch(() => {});
            } catch (e) {}

            const applyNativePaymentNotices = () => {
              setActiveTab('home');
              setTabHistory(['home']);
              setSelectedAction(null);

              if (rawStatus === 'success' || cleanUrl.includes('payment-success')) {
                startPaymentPolling(valId);
              } else if (rawStatus === 'cancel' || rawStatus === 'cancelled' || cleanUrl.includes('payment-cancel') || cleanUrl.includes('zinipay-cancel')) {
                if (valId) {
                  fetch(apiUrl('/api/payment/check-status'), {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ val_id: valId, status: 'cancelled' })
                  }).catch(() => {});
                }
                try { localStorage.removeItem('amb_pending_zinipay_invoice'); } catch (e) {}
                setPaymentNotice({
                  status: 'cancelled',
                  gateway: 'ZiniPay'
                });
              } else if (rawStatus === 'failed' || cleanUrl.includes('payment-failed')) {
                try { localStorage.removeItem('amb_pending_zinipay_invoice'); } catch (e) {}
                setPaymentNotice({
                  status: 'failed',
                  error: 'পেমেন্ট গেটওয়েতে লেনদেনটি সম্পন্ন হয়নি।',
                  gateway: 'ZiniPay'
                });
              }

              window.history.replaceState({ amb_root: true }, '', '/dashboard');
            };

            const existingLocalUser = (currentUser && !isCorruptedFallbackUser(currentUser))
              ? currentUser
              : getStoredLocalUser();

            if (existingLocalUser && !isCorruptedFallbackUser(existingLocalUser)) {
              setCurrentUser(existingLocalUser);
              setIsRestoringPaymentSession(false);
              applyNativePaymentNotices();
              restoreRealUserSession(valId, urlUid || existingLocalUser.uid, urlToken).then(freshUser => {
                if (freshUser && !isCorruptedFallbackUser(freshUser)) {
                  setCurrentUser(freshUser);
                } else {
                  syncFreshUserBalance();
                }
              }).catch(() => {});
            } else {
              setIsRestoringPaymentSession(true);
              applyNativePaymentNotices();
              restoreRealUserSession(valId, urlUid, urlToken)
                .then(restored => {
                  if (restored && !isCorruptedFallbackUser(restored)) {
                    setCurrentUser(restored);
                  }
                  setIsRestoringPaymentSession(false);
                })
                .catch(() => {
                  setIsRestoringPaymentSession(false);
                });
            }
          }
        } catch (deepLinkErr) {
          console.warn('Deep link parse error:', deepLinkErr);
          setIsRestoringPaymentSession(false);
        }
      }).then(sub => { urlListenerSub = sub; }).catch(() => {});

      // 3. App Resume / Foreground Listener: Reconcile any pending ZiniPay deposit
      CapApp.addListener('appStateChange', (state) => {
        if (state.isActive) {
          syncFreshUserBalance();

          try {
            const pendingRaw = localStorage.getItem('amb_pending_zinipay_invoice');
            if (pendingRaw) {
              const pendingInv = JSON.parse(pendingRaw);
              if (pendingInv && (pendingInv.val_id || pendingInv.invoice_id)) {
                startPaymentPolling(pendingInv.val_id, pendingInv.invoice_id);
              }
            }
          } catch (e) {}
        }
      }).then(sub => { stateListenerSub = sub; }).catch(() => {});
    } catch (capErr) {}

    return () => {
      window.removeEventListener('bnb_payment_cancelled_or_failed', handleInAppPaymentCancelledOrFailed);
      window.removeEventListener('bnb_payment_completed_on_return', handlePaymentCompletedOnReturn);
      window.removeEventListener('bnb_force_return_to_dashboard', handleForceReturnToDashboard);
      window.removeEventListener('pageshow', handlePageShowFromGateway);
      if (paymentPollingRef.current) {
        clearInterval(paymentPollingRef.current);
        paymentPollingRef.current = null;
      }
      if (urlListenerSub && typeof urlListenerSub.remove === 'function') {
        urlListenerSub.remove();
      }
      if (stateListenerSub && typeof stateListenerSub.remove === 'function') {
        stateListenerSub.remove();
      }
    };
  }, [syncFreshUserBalance, startPaymentPolling, restoreRealUserSession]);


  // Real-time synchronization of the app configuration settings
  useEffect(() => {
    if (isAdminBuildVariant()) {
      import('./lib/databaseSeeder')
        .then((m) => m.restoreAndSeedDatabase())
        .catch(err => console.warn(err));
    }
    const configRef = doc(db, 'system_settings', 'app_config');
    const unsub = onSnapshot(configRef, (snap) => {
      if (snap.exists()) {
        const data = snap.data() as AppConfig;
        if (
          data.appName &&
          (data.appName.toUpperCase().includes('MAYADIN') ||
            data.appName.trim().toLowerCase() === 'bnb business network bangladesh')
        ) {
          data.appName = 'BNB Business Network Bangladesh';
        }
        setAppConfig(prev => {
          const merged = {
            ...prev,
            ...data,
            customGridIcons: { ...(prev.customGridIcons || {}), ...(data.customGridIcons || {}), ...(data.sectionIcons || {}) },
            sectionIcons: { ...(prev.sectionIcons || {}), ...(data.sectionIcons || {}), ...(data.customGridIcons || {}) }
          };
          try {
            localStorage.setItem('amb_app_config', JSON.stringify({ ...DEFAULT_CONFIG, ...merged }));
          } catch (e) {
            console.error("Failed to cache real-time appConfig", e);
          }
          return merged;
        });
      }
    }, (err) => {
      console.warn("Real-time AppConfig snapshot error:", err);
    });

    const iconsRef = doc(db, 'system_settings', 'section_icons');
    const unsubIcons = onSnapshot(iconsRef, (snap) => {
      if (snap.exists()) {
        const rawIcons = (snap.data() as Record<string, string>) || {};
        const cleanIcons: Record<string, string> = {};
        for (const [k, v] of Object.entries(rawIcons)) {
          if (/^\d+$/.test(k)) continue;
          if (typeof v === 'string' && v.trim().length > 0) {
            cleanIcons[k] = v;
          }
        }
        if (cleanIcons.bap && !cleanIcons.bill_pay) {
          cleanIcons.bill_pay = cleanIcons.bap;
        }
        setAppConfig(prev => {
          const mergedIcons = { ...(prev.customGridIcons || {}), ...(prev.sectionIcons || {}), ...cleanIcons };
          const merged = {
            ...prev,
            customGridIcons: mergedIcons,
            sectionIcons: mergedIcons
          };
          try {
            localStorage.setItem('amb_app_config', JSON.stringify({ ...DEFAULT_CONFIG, ...merged }));
          } catch (e) {}
          return merged;
        });
      }
    }, (err) => {
      console.warn("Real-time section_icons snapshot error:", err);
    });

    return () => {
      unsub();
      unsubIcons();
    };
  }, []);

  // Install Count tracking (Server-side atomic tracking so app_config remains admin-write protected)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const uniqueDeviceId = getClientDeviceId();
    const localTrackKey = `amb_install_counted_${uniqueDeviceId}`;
    const isAppInstallCounted = localStorage.getItem(localTrackKey) || document.cookie.includes(`${localTrackKey}=true`);

    if (!isAppInstallCounted) {
      localStorage.setItem(localTrackKey, 'pending');
      fetch(apiUrl('/api/track-install'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: uniqueDeviceId, platform: 'capacitor_or_web' })
      })
        .then((res) => {
          if (res.ok) {
            localStorage.setItem(localTrackKey, 'true');
            try {
              const expires = new Date();
              expires.setFullYear(expires.getFullYear() + 10);
              document.cookie = `${localTrackKey}=true;expires=${expires.toUTCString()};path=/;SameSite=Lax`;
            } catch (e) {}
          } else {
            localStorage.removeItem(localTrackKey);
          }
        })
        .catch(() => {
          localStorage.removeItem(localTrackKey);
        });
    }
  }, []);


  // Client-Side OneSignal Push Notification Setup & Initialization
  useEffect(() => {
    if (appConfig?.oneSignalAppId) {
      try {
        const OneSignal = (window as any).OneSignal || [];
        if (typeof OneSignal.push === 'function') {
          OneSignal.push(() => {
            OneSignal.init({
              appId: appConfig.oneSignalAppId,
              allowLocalhostAsSecureOrigin: true,
              welcomeNotification: {
                disable: false,
                title: "BNB Business Network Bangladesh",
                message: "মোবাইল পুশ নোটিফিকেশন সফলভাবে চালু হয়েছে! 🔔"
              }
            }).then(() => {
              console.log("OneSignal initialized on client side with app ID:", appConfig.oneSignalAppId);
              
              // Automatically register/prompt the user for notification permissions
              try {
                if (OneSignal.Notifications && typeof OneSignal.Notifications.requestPermission === 'function') {
                  OneSignal.Notifications.requestPermission();
                } else if (typeof OneSignal.registerForPushNotifications === 'function') {
                  OneSignal.registerForPushNotifications();
                }
              } catch (permErr) {
                console.warn("OneSignal permission request failed:", permErr);
              }

              // Login the user to OneSignal with their Firebase UID to allow targeted push!
              if (currentUser?.uid) {
                if (typeof OneSignal.login === 'function') {
                  OneSignal.login(currentUser.uid).then(() => {
                    console.log("OneSignal user logged in with External ID:", currentUser.uid);
                    
                    // Set tags for targeted filtering (e.g. role, group, division)
                    if (OneSignal.User && typeof OneSignal.User.addTags === 'function') {
                      OneSignal.User.addTags({
                        uid: currentUser.uid,
                        phone: currentUser.phone || '',
                        role: currentUser.role || 'user',
                        group: currentUser.group || 'all',
                        division: currentUser.division || ''
                      });
                      console.log("OneSignal user tags updated.");
                    }
                  }).catch((err: any) => {
                    console.warn("OneSignal login error:", err);
                  });
                }
              } else {
                // If logged out, log out from OneSignal too to avoid cross-device push mixing
                if (typeof OneSignal.logout === 'function') {
                  OneSignal.logout();
                }
              }
            }).catch((err: any) => {
              console.warn("OneSignal.init error:", err);
            });
          });
        }
      } catch (err) {
        console.error("Failed to run OneSignal client initialization:", err);
      }
    }
  }, [appConfig?.oneSignalAppId, currentUser?.uid, currentUser?.role, currentUser?.group, currentUser?.division]);

  // Language & Theme Global States
  const [appLanguage, setAppLanguage] = useState<string>(() => {
    return getStoredLanguage();
  });
  const [darkMode, setDarkMode] = useState(() => {
    return localStorage.getItem('amb_dark_mode') === 'true';
  });

  // Listen for app-wide language change events
  useEffect(() => {
    const handleLangEvent = (e: any) => {
      const newLang = e?.detail?.lang || getStoredLanguage();
      setAppLanguage(newLang);
    };
    window.addEventListener('bnb-language-change', handleLangEvent);
    return () => {
      window.removeEventListener('bnb-language-change', handleLangEvent);
    };
  }, []);

  // Apply Tailwind class-based dark mode state
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [darkMode]);

  const handleLanguageChange = (lang: string) => {
    const nextLang = (lang === 'en' ? 'en' : 'bn') as Language;
    setStoredLanguage(nextLang);
    setAppLanguage(nextLang);
    if (currentUser?.uid) {
      setCurrentUser(prev => prev ? { ...prev, preferredLanguage: nextLang } : null);
      updateDoc(doc(db, 'users', currentUser.uid), {
        preferredLanguage: nextLang,
        updatedAt: new Date().toISOString()
      }).catch(() => {});
    }
  };

  const handleThemeToggle = () => {
    const nextVal = !darkMode;
    setDarkMode(nextVal);
    localStorage.setItem('amb_dark_mode', String(nextVal));
    if (currentUser?.uid) {
      const nextTheme = nextVal ? 'dark' : 'light';
      setCurrentUser(prev => prev ? { ...prev, preferredTheme: nextTheme } : null);
      updateDoc(doc(db, 'users', currentUser.uid), {
        preferredTheme: nextTheme,
        updatedAt: new Date().toISOString()
      }).catch(() => {});
    }
  };

  const [drawerOpen, setDrawerOpen] = useState(false);
  const handleOpenDrawer = useCallback(() => setDrawerOpen(true), []);
  const handleCloseDrawer = useCallback(() => setDrawerOpen(false), []);
  const [adminOpen, setAdminOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const storedUser = getStoredLocalUser();
    return Boolean(
      storedUser &&
      isAuthorizedAdminUser(storedUser) &&
      sessionStorage.getItem('amb_session_unlocked') === 'true'
    );
  });
  const lastForceAdminLogoutRef = useRef<string>('');
  const lastForceLogoutAtRef = useRef<string>('');
  const [sessionKickedMessage, setSessionKickedMessage] = useState<string>('');

  const forceInvalidateAndLogout = useCallback((reasonMessage?: string) => {
    try {
      const keysToClear = [
        'amb_user_phone',
        'amb_user_uid',
        'amb_user_name',
        'amb_user_role',
        'amb_user_member_id',
        'amb_user_balance',
        'amb_user_savings',
        'amb_user_telecom_balance',
        'amb_user_super_shop_balance',
        'amb_user_due_loan',
        'amb_user_samity_status',
        'amb_user_pin',
        'amb_user_pin_uid',
        'amb_user_pin_hash',
        'amb_registered_members',
        'amb_all_users_backup',
        'amb_last_user',
        'amb_active_session_token',
        'amb_admin_mode',
        'amb_standalone_admin_user',
        'amb_standalone_admin_software',
        'bnb_pending_otp_code',
        'bnb_pending_otp_user'
      ];
      keysToClear.forEach((k) => localStorage.removeItem(k));
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && key.startsWith('amb_tx_cache_')) {
          localStorage.removeItem(key);
        }
      }
      sessionStorage.removeItem('amb_session_unlocked');
      sessionStorage.removeItem('amb_admin_active_view');
      sessionStorage.removeItem('amb_verified_pin');
      sessionStorage.removeItem('amb_fresh_login_location_needed');
      sessionStorage.removeItem('bnb_pending_otp_code');
      sessionStorage.removeItem('bnb_pending_otp_user');
      sessionStorage.removeItem('bnb_studio_user_preview');
    } catch {}

    void unregisterAdminRealtimePush();
    clearStoredAdminToken();
    revokeServerAdminSession(auth.currentUser?.uid).catch(() => {});

    setCurrentUser(null);
    setIsLocked(false);
    setAdminOpen(false);
    setDrawerOpen(false);
    setShowLocationModal(false);
    setTabHistory(['home']);
    setSessionKickedMessage(
      reasonMessage ||
        'অন্য একটি ডিভাইসে লগইন হওয়ার কারণে আপনার এই ফোনের সেশন বাতিল ও স্বয়ংক্রিয়ভাবে লগআউট করা হয়েছে।'
    );

    if (auth.currentUser) {
      signOut(auth).catch(() => {});
    }
  }, []);

  useEffect(() => {
    const onSessionInvalidated = (e: any) => {
      const msg = e?.detail?.message;
      forceInvalidateAndLogout(msg);
    };
    window.addEventListener(SESSION_INVALIDATED_EVENT, onSessionInvalidated);
    return () => window.removeEventListener(SESSION_INVALIDATED_EVENT, onSessionInvalidated);
  }, [forceInvalidateAndLogout]);

  // Automated Configurable History Retention Cleanup (Official Admin session only)
  useEffect(() => {
    if (!adminOpen || !isAuthorizedAdminUser(currentUser)) return;
    const retentionDays = appConfig?.historyRetentionDays ?? 365;
    const lastRunRaw = localStorage.getItem('amb_last_retention_cleanup');
    let shouldRun = true;

    if (lastRunRaw) {
      try {
        const lastRun = JSON.parse(lastRunRaw);
        const hoursSinceLastRun = (Date.now() - new Date(lastRun.executedAt).getTime()) / (1000 * 60 * 60);
        if (hoursSinceLastRun < 12 && lastRun.days === retentionDays) {
          shouldRun = false;
        }
      } catch (e) {
        shouldRun = true;
      }
    }

    if (shouldRun) {
      import('./lib/retentionCleanup')
        .then((m) => m.executeHistoryRetentionCleanup(retentionDays))
        .then(res => {
          if (res.totalDeleted > 0) {
            console.log(`[RetentionSystem] Successfully auto-purged ${res.totalDeleted} expired records older than ${retentionDays} days.`);
          }
        })
        .catch(err => {
          console.warn("[RetentionSystem] Background retention cleanup error:", err);
        });
    }
  }, [appConfig?.historyRetentionDays, adminOpen, currentUser?.email]);

  // Pre-warm Admin Panel caches ONLY when the verified Official Admin session is active
  useEffect(() => {
    if (typeof window === 'undefined' || !adminOpen || !isAuthorizedAdminUser(currentUser)) return;

    // 1. Hydrate in-memory cache from localStorage immediately if not yet populated
    if (!Array.isArray((window as any).__bnbAdminUsersCache)) {
      try {
        const cachedU = localStorage.getItem('amb_admin_users_fast_cache');
        if (cachedU) {
          const parsedU = JSON.parse(cachedU);
          if (Array.isArray(parsedU) && parsedU.length > 0) {
            (window as any).__bnbAdminUsersCache = parsedU;
          }
        }
      } catch (e) {}
    }
    if (!Array.isArray((window as any).__bnbAdminTxsCache)) {
      try {
        const cachedT = localStorage.getItem('amb_admin_txs_fast_cache');
        if (cachedT) {
          const parsedT = JSON.parse(cachedT);
          if (Array.isArray(parsedT) && parsedT.length > 0) {
            (window as any).__bnbAdminTxsCache = parsedT;
          }
        }
      } catch (e) {}
    }

    // 2. Keep in-memory & localStorage admin caches warm from Firestore in background
    const unsubUsers = onSnapshot(query(collection(db, 'users'), limit(500)), (snap) => {
      const list: User[] = [];
      snap.forEach((d) => {
        const raw = d.data() as User;
        const bal = getEffectiveBalance(raw);
        list.push({ ...raw, uid: d.id, balance: bal, mainBalance: bal } as User);
      });
      if (list.length > 0) {
        (window as any).__bnbAdminUsersCache = list;
        try {
          localStorage.setItem('amb_admin_users_fast_cache', JSON.stringify(list.slice(0, 250)));
        } catch (e) {}
      }
    }, () => {});

    return () => {
      unsubUsers();
    };
  }, [currentUser?.uid, currentUser?.role]);

  const [tabHistory, setTabHistory] = useState<string[]>(['home']);
  const activeTab = tabHistory[tabHistory.length - 1] || 'home';

  const setActiveTab = (tab: string) => {
    const isTabChanged = tabHistory[tabHistory.length - 1] !== tab;
    setTabHistory(prev => {
      if (prev[prev.length - 1] === tab) return prev;
      return [...prev, tab];
    });
    navigationManager.pushNavigationState('tab', tab);
    if (isTabChanged && currentUser && !isAuthorizedAdminUser(currentUser)) {
      void maybeShowInterstitialOnNavigation(currentUser.uid, `tab_${tab}`, appConfig);
    }
  };

  useEffect(() => {
    if (currentUser?.uid && !isAuthorizedAdminUser(currentUser)) {
      void initializeAdMobSDK();
    }
  }, [currentUser?.uid]);

  const [selectedAction, setSelectedAction] = useState<string | null>(null);
  const [showDemoAuthPrompt, setShowDemoAuthPrompt] = useState(false);
  const [foregroundNotification, setForegroundNotification] = useState<AdminBannerNotification | null>(null);
  const bannerTimerRef = useRef<any>(null);
  const [showExitConfirmModal, setShowExitConfirmModal] = useState(false);
  const [showExitToast, setShowExitToast] = useState(false);
  const [showLocationModal, setShowLocationModal] = useState(() => {
    return sessionStorage.getItem('amb_fresh_login_location_needed') === 'true';
  });
  const [logoutConfirmModal, setLogoutConfirmModal] = useState<{ open: boolean; toRegister: boolean }>({ open: false, toRegister: false });
  const [logoutTwoStepCode, setLogoutTwoStepCode] = useState('');
  const [logoutTwoStepError, setLogoutTwoStepError] = useState('');
  const [logoutVerifying, setLogoutVerifying] = useState(false);

  // Primary Device: incoming login approval requests from new devices (max 5 active devices)
  const [pendingDeviceApprovals, setPendingDeviceApprovals] = useState<Array<{
    requestId: string;
    phoneModel: string;
    deviceName: string;
    location: string;
    latitude?: number;
    longitude?: number;
    isRealGPS?: boolean;
    loginTimeFormatted: string;
    expiresAt: string;
  }>>([]);
  const [respondingApprovalId, setRespondingApprovalId] = useState<string | null>(null);

  // Connect NavigationManager Home double-back exit toast callback (1-second window)
  useEffect(() => {
    navigationManager.setExitToastCallback(setShowExitToast);
    navigationManager.setExitConfirmCallback(null);
    return () => {
      navigationManager.setExitToastCallback(null);
    };
  }, []);

  // Block back navigation while payment session is restoring or verifying
  useEffect(() => {
    const isPaymentVerifying = Boolean(isRestoringPaymentSession || paymentNotice?.status === 'verifying');
    navigationManager.setBackBlocked(isPaymentVerifying);
  }, [isRestoringPaymentSession, paymentNotice?.status]);

  // Reset history trap on login/logout transition so user cannot go back to Login after login, or back to inner screens after logout
  const prevLoggedInRef = useRef<boolean>(Boolean(currentUser));
  useEffect(() => {
    const isNowLoggedIn = Boolean(currentUser);
    if (prevLoggedInRef.current !== isNowLoggedIn) {
      prevLoggedInRef.current = isNowLoggedIn;
      setTabHistory(['home']);
      setSelectedAction(null);
      navigationManager.resetHistoryTrap();
    }
  }, [currentUser]);

  // Top-level App layer back handlers (Priority order: Exit Confirm > Modal overlays > Drawers > Admin > Section > Tab History -> Root Home)
  useBackHandler(() => {
    if (showExitConfirmModal) {
      setShowExitConfirmModal(false);
      return true;
    }
    return false;
  }, showExitConfirmModal, 95);

  useBackHandler(() => {
    if (showLocationModal) {
      sessionStorage.removeItem('amb_fresh_login_location_needed');
      sessionStorage.setItem('bnb_location_prompt_dismissed', 'true');
      setShowLocationModal(false);
      return true;
    }
    return false;
  }, showLocationModal, 90);

  useBackHandler(() => {
    if (logoutConfirmModal.open) {
      setLogoutConfirmModal({ open: false, toRegister: false });
      setLogoutTwoStepCode('');
      setLogoutTwoStepError('');
      return true;
    }
    return false;
  }, logoutConfirmModal.open, 88);

  useBackHandler(() => {
    if (showDemoAuthPrompt) {
      setShowDemoAuthPrompt(false);
      return true;
    }
    return false;
  }, showDemoAuthPrompt, 85);

  // Payment result screen back -> directly to Home (not back to payment form); ignored while verifying
  useBackHandler(() => {
    if (paymentNotice) {
      if (paymentNotice.status === 'verifying') {
        return true;
      }
      setPaymentNotice(null);
      setTabHistory(['home']);
      setSelectedAction(null);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('bnb_force_return_to_dashboard'));
      }
      navigationManager.resetHistoryTrap();
      return true;
    }
    return false;
  }, Boolean(paymentNotice), 75);

  useBackHandler(() => {
    if (drawerOpen) {
      setDrawerOpen(false);
      return true;
    }
    return false;
  }, drawerOpen, 70);

  useBackHandler(() => {
    if (adminOpen) {
      if (typeof (window as any).amb_admin_close_modal === 'function') {
        const modalClosed = (window as any).amb_admin_close_modal();
        if (modalClosed) return true;
      }
      if ((window as any).amb_admin_viewing_grid === false) {
        if (typeof (window as any).amb_admin_set_viewing_grid === 'function') {
          (window as any).amb_admin_set_viewing_grid(true);
          return true;
        }
      }
      // Keep official admin inside AdminPanel until explicit logout
      return false;
    }
    return false;
  }, adminOpen, 50);

  // Tab History Step-by-Step Back Navigation (Home -> Page A -> Page B -> Page C -> Back -> B -> Back -> A -> Back -> Home)
  useBackHandler(() => {
    if (tabHistory.length > 1) {
      setTabHistory(prev => {
        if (prev.length <= 1) return prev;
        return prev.slice(0, prev.length - 1);
      });
      return true;
    }
    return false;
  }, tabHistory.length > 1, 15);

  // Global Hardware / Gesture Back Button & popstate Event Dispatcher
  useEffect(() => {
    let capListener: any = null;

    try {
      CapApp.addListener('backButton', () => {
        const handledInternally = navigationManager.handleBack('capacitor');
        if (!handledInternally) {
          try {
            CapApp.exitApp();
          } catch (e) {}
        }
      }).then(listener => {
        capListener = listener;
      }).catch(() => {});
    } catch (e) {}

    const handlePopState = () => {
      navigationManager.handlePopState();
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      if (capListener && typeof capListener.remove === 'function') {
        capListener.remove();
      }
    };
  }, []);

  // Global Soft Keyboard scroll and overlap fix for mobile devices
  useEffect(() => {
    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) {
        document.body.classList.add('keyboard-active');
        
        // Scroll target to viewport center after a short layout-settling delay
        setTimeout(() => {
          if (document.activeElement === target) {
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
        }, 300);
      }
    };

    const handleFocusOut = (e: FocusEvent) => {
      setTimeout(() => {
        const active = document.activeElement;
        if (!active || (active.tagName !== 'INPUT' && active.tagName !== 'SELECT' && active.tagName !== 'TEXTAREA')) {
          document.body.classList.remove('keyboard-active');
        }
      }, 150);
    };

    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);
    return () => {
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
    };
  }, []);

  // Handler for mandatory rules/poll popup consent & opinion submission
  const handleMandatoryNoticeConsent = async (agreed: boolean, feedbackText?: string) => {
    if (!currentUser || !appConfig.mandatoryNotice) return;
    const noticeId = appConfig.mandatoryNotice.id || 'notice_default';
    const now = new Date().toISOString();

    // 1. Mark in localStorage so modal instantly unblocks client
    try {
      localStorage.setItem(`amb_consent_${currentUser.uid}_${noticeId}`, agreed ? 'agreed' : 'disagreed');
    } catch (e) {
      console.warn("Failed to set localStorage consent flag:", e);
    }

    // 2. Update currentUser state in memory
    const existingAgreedIds = currentUser.agreedNoticeIds || [];
    const updatedAgreedIds = agreed && !existingAgreedIds.includes(noticeId)
      ? [...existingAgreedIds, noticeId]
      : existingAgreedIds;

    const updatedNoticeResponses = {
      ...(currentUser.noticeResponses || {}),
      [noticeId]: {
        agreed,
        respondedAt: now,
        feedbackText: feedbackText || ''
      }
    };

    setCurrentUser(prev => prev ? {
      ...prev,
      agreedNoticeIds: updatedAgreedIds,
      noticeResponses: updatedNoticeResponses
    } : null);

    // 3. Update User document in Firestore
    try {
      const userRef = doc(db, 'users', currentUser.uid);
      await updateDoc(userRef, {
        agreedNoticeIds: updatedAgreedIds,
        [`noticeResponses.${noticeId}`]: {
          agreed,
          respondedAt: now,
          feedbackText: feedbackText || ''
        }
      });
    } catch (err) {
      console.warn("Failed to update user doc with notice consent:", err);
    }

    // 4. Record centralized mandatory notice response via backend API
    try {
      await fetch(apiUrl('/api/notice-consent'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: currentUser.uid,
          userName: currentUser.name || 'সদস্য',
          memberId: currentUser.memberId || 'N/A',
          phone: currentUser.phone || '',
          noticeId,
          agreed,
          feedbackText: feedbackText || '',
          respondedAt: now
        })
      });
    } catch (err) {
      console.warn("Failed to sync mandatory notice response:", err);
    }
  };

  // Auto-lock on visibility change removed to prevent double PIN prompts in iframe preview environments

  const convertBengaliToEnglishDigits = (input: string): string => {
    const bDigits = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
    return input.split('').map(c => {
      const idx = bDigits.indexOf(c);
      return idx !== -1 ? String(idx) : c;
    }).join('');
  };

  const autoPromoteAndReturnUser = async (user: User): Promise<User> => {
    let changed = false;
    const updatedUser = { ...user };

    // Lock & Guarantee permanent immutable memberId:
    // ONLY the single Official Gmail account gets MAIN_ADMIN; regular users' existing valid memberId is NEVER auto-changed!
    const existingRawId = String(updatedUser.memberId || '').trim().toUpperCase();
    const hasExistingValidMemberId = /^BNB\d{8}$/.test(existingRawId) && existingRawId !== 'BNB00000000';
    if (isOfficialAdminUser(updatedUser)) {
      if (updatedUser.memberId !== 'MAIN_ADMIN') {
        updatedUser.memberId = 'MAIN_ADMIN';
        changed = true;
      }
    } else if (hasExistingValidMemberId) {
      // Strictly immutable: never alter or re-assign a valid sequential member ID automatically
      updatedUser.memberId = existingRawId;
    } else if (
      !existingRawId ||
      existingRawId === 'MAIN_ADMIN' ||
      existingRawId === 'BNB00000000' ||
      existingRawId === 'N/A'
    ) {
      try {
        const nextId = await getNextSequentialMemberId(updatedUser.uid);
        updatedUser.memberId = nextId;
        changed = true;
      } catch (e) {}
    }

    // Keep in-memory balance cleanly resolved without modifying Firestore
    const effectiveBal = getEffectiveBalance(updatedUser);
    updatedUser.balance = effectiveBal;
    (updatedUser as any).mainBalance = effectiveBal;

    const effectiveSavings = Number(
      updatedUser.savings !== undefined && updatedUser.savings !== null && !isNaN(Number(updatedUser.savings))
        ? updatedUser.savings
        : (updatedUser.dpsBalance !== undefined && updatedUser.dpsBalance !== null && !isNaN(Number(updatedUser.dpsBalance)) ? updatedUser.dpsBalance : 0)
    ) || 0;
    updatedUser.savings = effectiveSavings;
    updatedUser.dpsBalance = effectiveSavings;

    if (updatedUser.telecomBalance === undefined || updatedUser.telecomBalance === null || isNaN(Number(updatedUser.telecomBalance))) { updatedUser.telecomBalance = 0; }
    if (updatedUser.superShopBalance === undefined || updatedUser.superShopBalance === null || isNaN(Number(updatedUser.superShopBalance))) { updatedUser.superShopBalance = 0; }
    if (updatedUser.profitsBalance === undefined || updatedUser.profitsBalance === null || isNaN(Number(updatedUser.profitsBalance))) { updatedUser.profitsBalance = 0; }
    if (updatedUser.dueLoan === undefined || updatedUser.dueLoan === null || isNaN(Number(updatedUser.dueLoan))) { updatedUser.dueLoan = 0; }

    if (isAuthorizedAdminUser(updatedUser)) {
      updatedUser.role = 'admin';
    } else if (updatedUser.role !== 'agent') {
      updatedUser.role = 'user';
    }

    const isRealUser = updatedUser.phone && 
      !updatedUser.phone.includes('01700000000') && 
      !updatedUser.name?.toLowerCase().includes('demo') && 
      !updatedUser.name?.includes('ডেমো') && 
      !updatedUser.name?.toLowerCase().includes('guest') && 
      !updatedUser.name?.includes('গেস্ট') && 
      !updatedUser.memberId?.includes('DEMO');

    if (isRealUser && updatedUser.isDemo !== false) {
      updatedUser.isDemo = false;
      changed = true;
    }

    if (changed) {
      try {
        await updateDoc(doc(db, 'users', user.uid), {
          memberId: updatedUser.memberId,
          isDemo: updatedUser.isDemo ?? false,
          samityStatus: updatedUser.samityStatus || 'none'
        });
      } catch (e: any) {
        // Ignore non-critical metadata sync errors
      }
    }
    return updatedUser;
  };

  useEffect(() => {
    async function initSession() {
      try {
        // Run config fetch and anonymous auth in parallel for fastest possible boot
        const [config, authUser] = await Promise.all([
          loadAppConfig(),
          ensureAuth()
        ]);

        setAppConfig(prev => {
          const mergedIcons = {
            ...(prev.customGridIcons || {}),
            ...(prev.sectionIcons || {}),
            ...(config.customGridIcons || {}),
            ...(config.sectionIcons || {})
          };
          const merged: AppConfig = {
            ...prev,
            ...config,
            logoUrl: config.logoUrl || prev.logoUrl || DEFAULT_CONFIG.logoUrl,
            dashboardBanners: (config.dashboardBanners && config.dashboardBanners.length > 0)
              ? config.dashboardBanners
              : (prev.dashboardBanners && prev.dashboardBanners.length > 0 ? prev.dashboardBanners : DEFAULT_CONFIG.dashboardBanners),
            bottomBanners: (config.bottomBanners && config.bottomBanners.length > 0)
              ? config.bottomBanners
              : (prev.bottomBanners && prev.bottomBanners.length > 0 ? prev.bottomBanners : DEFAULT_CONFIG.bottomBanners),
            customGridIcons: mergedIcons,
            sectionIcons: mergedIcons
          };
          try {
            localStorage.setItem('amb_app_config', JSON.stringify(merged));
          } catch (e) {
            console.error("Failed to cache appConfig", e);
          }
          return merged;
        });

        if (authUser) {
          setAuthUid(authUser.uid);

          // 2. Check for locally remembered session details or auto-login the first available profile
          const rememberedPhone = localStorage.getItem('amb_user_phone');
          const rawRememberedUid = localStorage.getItem('amb_user_uid');
          const rememberedUid = !isFakeOrTemporaryUid(rawRememberedUid) ? rawRememberedUid : '';
          const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
          const rawUrlUid = searchParams?.get('uid') || searchParams?.get('userId') || '';
          const urlUid = !isFakeOrTemporaryUid(rawUrlUid) ? rawUrlUid : '';
          let invoiceUid = '';
          try {
            const invRaw = localStorage.getItem('amb_pending_zinipay_invoice');
            if (invRaw) {
              const inv = JSON.parse(invRaw);
              if (inv?.userId && !isFakeOrTemporaryUid(inv.userId)) invoiceUid = inv.userId;
            }
          } catch (e) {}

          const effectiveUid = rememberedUid || urlUid || invoiceUid;
          
          if (rememberedPhone || effectiveUid) {
            const targetUid = effectiveUid || authUser.uid;
            const userRef = doc(db, 'users', targetUid);
            let userSnap;
            try {
              userSnap = await getDoc(userRef);
            } catch (err: any) {
              if (err?.code === 'permission-denied' || err?.message?.includes('permission')) {
                handleFirestoreError(err, OperationType.GET, `users/${targetUid}`);
              } else {
                userSnap = await getDocFromCache(userRef).catch(() => null);
              }
            }

            let resolvedUserData: User | null = null;
            if (userSnap && userSnap.exists()) {
              const snapData = userSnap.data() as any;
              if (snapData?.status === 'archived_duplicate' || snapData?.isArchivedDuplicate === true) {
                const mappedUid = snapData?.mergedIntoUid || snapData?.primaryUid || '';
                if (mappedUid) {
                  const primarySnap = await getDoc(doc(db, 'users', String(mappedUid))).catch(() => null);
                  if (primarySnap && primarySnap.exists()) {
                    resolvedUserData = { ...(primarySnap.data() as User), uid: primarySnap.id };
                  }
                }
              } else {
                resolvedUserData = { ...(snapData as User), uid: userSnap.id };
              }
            }
            if (!resolvedUserData) {
              try {
                const resUid = await fetch(apiUrl('/api/auth/resolve-uid'), {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ uid: targetUid })
                });
                const resData = await resUid.json().catch(() => null);
                if (resData?.resolved && resData?.user?.uid) {
                  const primarySnap = await getDoc(doc(db, 'users', resData.user.uid)).catch(() => null);
                  if (primarySnap && primarySnap.exists()) {
                    resolvedUserData = { ...(primarySnap.data() as User), uid: primarySnap.id };
                  } else {
                    resolvedUserData = resData.user as User;
                  }
                }
              } catch (e) {}

              if (!resolvedUserData && rememberedPhone && rememberedPhone.trim().length >= 5) {
                try {
                  const foundByPhone = await findUserInFirestoreByPhone(db, rememberedPhone);
                  if (foundByPhone && foundByPhone.data) {
                    resolvedUserData = { ...(foundByPhone.data as User), uid: foundByPhone.id };
                  }
                } catch (e) {}
              }
            }

            if (resolvedUserData) {
              const finalUserData = await autoPromoteAndReturnUser(resolvedUserData);

              // Multi-Device Session Validation on Startup (server checks activeSessions array up to 5)
              const localSessionToken = localStorage.getItem('amb_active_session_token') || '';
              const isOfficialAdminCandidate = isAuthorizedAdminUser(finalUserData);
              if (
                !isOfficialAdminCandidate &&
                (finalUserData.isLoggedIn === false || finalUserData.activeSessionCount === 0)
              ) {
                forceInvalidateAndLogout(
                  'আপনার সেশনটি লগআউট করা হয়েছে। অনুগ্রহ করে পুনরায় লগইন করুন।'
                );
                return;
              }
              if (localSessionToken) {
                const serverSessionCheck = await validateActiveServerSession(finalUserData.uid);
                if (!serverSessionCheck.valid) {
                  forceInvalidateAndLogout(serverSessionCheck.message);
                  return;
                }
              } else if (finalUserData.activeSessionToken) {
                localStorage.setItem('amb_active_session_token', finalUserData.activeSessionToken);
              }
              lastForceLogoutAtRef.current = String((finalUserData as any).forceLogoutAt || '');

              if (finalUserData.pin && /^\d{4}$/.test(String(finalUserData.pin).trim()) && !isAuthorizedAdminUser(finalUserData)) {
                localStorage.setItem('amb_user_pin', String(finalUserData.pin).trim());
                localStorage.setItem('amb_user_pin_uid', finalUserData.uid);
              }
              localStorage.setItem('amb_user_uid', finalUserData.uid);
              localStorage.setItem('amb_last_user', JSON.stringify(finalUserData));
              saveUserToLocalBackup(finalUserData);

              const isOfficialAdmin = isAuthorizedAdminUser(finalUserData);
              if (isOfficialAdmin) {
                const adminProfile: User = { ...finalUserData, role: 'admin' };
                localStorage.removeItem('amb_user_pin');
                localStorage.removeItem('amb_user_pin_uid');
                sessionStorage.removeItem('amb_verified_pin');
                setCurrentUser(adminProfile);
                if (getStoredAdminToken()) {
                  setIsLocked(false);
                  setAdminOpen(true);
                } else {
                  setIsLocked(true);
                  setAdminOpen(false);
                }
              } else {
                clearStoredAdminToken();
                localStorage.removeItem('amb_admin_mode');
                localStorage.removeItem('amb_standalone_admin_user');
                sessionStorage.removeItem('amb_admin_active_view');
                setAdminOpen(false);
                setCurrentUser({ ...finalUserData, role: finalUserData.role === 'agent' ? 'agent' : 'user' });
                const isReturningFromPayment = 
                  window.location.pathname.toLowerCase().includes('/payment/result') ||
                  window.location.pathname.toLowerCase().includes('/dashboard') ||
                  window.location.search.toLowerCase().includes('status=') ||
                  window.location.search.toLowerCase().includes('val_id=') ||
                  window.location.search.toLowerCase().includes('payment_status=') ||
                  sessionStorage.getItem('amb_session_unlocked') === 'true';

                if (!isReturningFromPayment) {
                  setIsLocked(true);
                } else {
                  setIsLocked(false);
                }
              }
            } else {
              // If offline or doc missing temporarily, keep valid local user profile from localStorage
              const localFallback = getStoredLocalUser();
              if (localFallback && !isCorruptedFallbackUser(localFallback)) {
                setCurrentUser(localFallback);
              }
            }
          }
        }
      } catch (err: any) {
        console.warn("Session initialization offline fallback:", err);
      } finally {
        setLoading(false);
      }
    }
    initSession();
  }, []);

  // Real-time synchronization of the active logged-in user profile document across Website & Play Store App
  useEffect(() => {
    if (!currentUser?.uid) return;
    
    const showBanner = (notification: AdminBannerNotification) => {
      if (localStorage.getItem('amb_notify_enabled') === 'false') return;
      if (notification.type === 'admin_alert' || notification.type === 'collab_sync') {
        playAdminMessengerSound();
        void triggerNativeAdminNotification(notification);
      }
      setForegroundNotification(notification);
      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = setTimeout(() => {
        setForegroundNotification(null);
      }, notification.type === 'admin_alert' ? 8500 : 5000);
    };

    // Setup FCM (respecting user notification on/off preference)
    setupFCM(currentUser.uid, showBanner);

    const navigateToAdminDeepLink = (payload: { adminTab: string; notifId?: string }) => {
      if (!payload?.adminTab || !isAuthorizedAdminUser(currentUser)) return;
      storePendingAdminNavigation(payload);
      window.dispatchEvent(new CustomEvent('bnb_admin_navigate_tab', { detail: payload }));
      if (getStoredAdminToken() && !isLocked) {
        setAdminOpen(true);
      }
    };

    // Handle initial ?adminTab=... query link & native deep-link extras
    try {
      const params = new URLSearchParams(window.location.search);
      const qTab = params.get('adminTab');
      const qNotifId = params.get('notifId') || undefined;
      if (qTab && isAuthorizedAdminUser(currentUser)) {
        navigateToAdminDeepLink({ adminTab: qTab, notifId: qNotifId });
        params.delete('adminTab');
        params.delete('notifId');
        const nextSearch = params.toString();
        window.history.replaceState({}, '', `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`);
      }
      const initNative = (window as any).__bnbInitialAdminDeepLink;
      if (initNative?.adminTab && isAuthorizedAdminUser(currentUser)) {
        (window as any).__bnbInitialAdminDeepLink = null;
        navigateToAdminDeepLink(initNative);
      }
    } catch {}

    // Listen to live Admin Messenger Banner events & native Android notification taps
    const onAdminBannerEvt = (e: any) => {
      if (!isAuthorizedAdminUser(currentUser)) return;
      const detail = e?.detail as AdminBannerNotification | undefined;
      if (detail?.title) {
        showBanner(detail);
      }
    };
    const onNativeDeepLinkEvt = (e: any) => {
      if (e?.detail?.adminTab) {
        navigateToAdminDeepLink(e.detail);
      }
    };
    window.addEventListener('bnb_admin_banner_alert', onAdminBannerEvt);
    window.addEventListener('bnb_native_admin_deep_link', onNativeDeepLinkEvt);

    // Register Admin device in the 5-Admin Push Registry when Admin token is unlocked
    if (isAuthorizedAdminUser(currentUser) && getStoredAdminToken()) {
      void setupAdminRealtimePush(currentUser, navigateToAdminDeepLink);
    }

    const userDocRef = doc(db, 'users', currentUser.uid);
    const unsub = onSnapshot(userDocRef, (snap) => {
      if (snap.exists()) {
        const uData = snap.data() as User;
        // Preserve authoritative Firestore memberId verbatim — NEVER hash or auto-mutate it client-side!
        if (uData.memberId && typeof uData.memberId === 'string') {
          uData.memberId = uData.memberId.trim().toUpperCase();
        }

        const localToken = typeof window !== 'undefined' ? (localStorage.getItem('amb_active_session_token') || '') : '';
        const remoteToken = String(uData.activeSessionToken || '').trim();
        const incomingForceLogoutAt = String((uData as any).forceLogoutAt || '');
        const prevForceLogoutAt = lastForceLogoutAtRef.current;
        const isFreshForceLogout =
          Boolean(incomingForceLogoutAt) &&
          ((Boolean(prevForceLogoutAt) && incomingForceLogoutAt !== prevForceLogoutAt) ||
            (!prevForceLogoutAt && Math.abs(Date.now() - new Date(incomingForceLogoutAt).getTime()) < 30000));
        if (incomingForceLogoutAt) {
          lastForceLogoutAtRef.current = incomingForceLogoutAt;
        }

        if (uData.accountDeleted === true || String(uData.status || '') === 'deleted') {
          forceInvalidateAndLogout(
            appLanguage === 'en'
              ? 'This account has been permanently deleted.'
              : 'এই অ্যাকাউন্টটি স্থায়ীভাবে মুছে ফেলা হয়েছে।'
          );
          return;
        }

        const isOfficialAdminSnapshot = isAuthorizedAdminUser({ ...uData, uid: snap.id } as User);
        if (
          isFreshForceLogout ||
          (!isOfficialAdminSnapshot && localToken && (uData.isLoggedIn === false || (uData as any).activeSessionCount === 0))
        ) {
          forceInvalidateAndLogout(
            isFreshForceLogout
              ? 'নিরাপত্তা বা এডমিন নির্দেশে এই ফোনের সেশন বাতিল ও লগআউট করা হয়েছে। অনুগ্রহ করে পুনরায় লগইন করুন।'
              : 'এই ডিভাইসের সেশনটি আর সক্রিয় নেই। অনুগ্রহ করে পুনরায় লগইন করুন।'
          );
          return;
        }
        // In multi-device mode (up to 5), if users/{uid}.activeSessionToken differs from localToken,
        // verify authoritatively via server rather than kicking secondary devices!
        if (localToken && remoteToken && remoteToken !== localToken) {
          validateActiveServerSession(currentUser.uid).then((chk) => {
            if (!chk.valid) {
              forceInvalidateAndLogout(chk.message);
            }
          }).catch(() => {});
        }

        const effectiveBal = getEffectiveBalance(uData);
        uData.balance = effectiveBal;
        (uData as any).mainBalance = effectiveBal;
        const effectiveSav = Math.max(Number(uData.savings) || 0, Number(uData.dpsBalance) || 0);
        uData.savings = effectiveSav;
        uData.dpsBalance = effectiveSav;

        const sameUidCachedPin =
          typeof window !== 'undefined' && localStorage.getItem('amb_user_pin_uid') === snap.id
            ? (localStorage.getItem('amb_user_pin') || '')
            : '';
        const sessionPin = uData.pin || sameUidCachedPin || '';
        if (sessionPin) {
          uData.pin = sessionPin;
        }

        // Real-time Official Admin Authorization & Ban Enforcement
        const hydratedCandidate = { ...uData, uid: snap.id } as User;
        const isStillOfficialAdmin = isAuthorizedAdminUser(hydratedCandidate);
        if (!isStillOfficialAdmin) {
          if (adminOpen) {
            revokeServerAdminSession(auth.currentUser?.uid).catch(() => {});
            localStorage.removeItem('amb_admin_mode');
            localStorage.removeItem('amb_standalone_admin_user');
            sessionStorage.removeItem('amb_admin_active_view');
            setAdminOpen(false);
          }
          uData.role = uData.role === 'agent' ? 'agent' : 'user';
        } else {
          uData.role = 'admin';
          if (adminOpen) {
            const incomingForceLogout = String(uData.forceAdminLogoutAt || '');
            const prevForceLogout = lastForceAdminLogoutRef.current;
            const wasFreshlyKicked =
              Boolean(incomingForceLogout) &&
              ((Boolean(prevForceLogout) && incomingForceLogout !== prevForceLogout) ||
                (!prevForceLogout && Math.abs(Date.now() - new Date(incomingForceLogout).getTime()) < 25000));

            if (incomingForceLogout) {
              lastForceAdminLogoutRef.current = incomingForceLogout;
            }

            if (wasFreshlyKicked) {
              revokeServerAdminSession(auth.currentUser?.uid).catch(() => {});
              localStorage.removeItem('amb_admin_mode');
              localStorage.removeItem('amb_standalone_admin_user');
              sessionStorage.removeItem('amb_admin_active_view');
              setAdminOpen(false);
              setCurrentUser(null);
              return;
            }
          }
        }

        setCurrentUser((prev) => {
          if (!prev) return null;
          const resolvedPin = uData.pin || prev.pin || '';
          // Skip redundant full-app re-render if core profile/balance fields are identical
          if (
            prev.balance === uData.balance &&
            prev.savings === uData.savings &&
            prev.dueLoan === uData.dueLoan &&
            prev.telecomBalance === uData.telecomBalance &&
            prev.superShopBalance === uData.superShopBalance &&
            prev.role === uData.role &&
            prev.email === uData.email &&
            prev.status === uData.status &&
            prev.samityStatus === uData.samityStatus &&
            prev.isAdminBanned === uData.isAdminBanned &&
            JSON.stringify(prev.subAdminPermissions || []) === JSON.stringify(uData.subAdminPermissions || []) &&
            prev.pin === resolvedPin &&
            prev.name === uData.name &&
            (prev as any).avatarUrl === (uData as any).avatarUrl
          ) {
            return prev;
          }
          return { ...prev, ...uData, pin: resolvedPin, uid: snap.id };
        });
      }
    }, (err) => {
      console.warn("Real-time App user document snapshot warning:", err);
    });

    return () => {
      unsub();
      window.removeEventListener('bnb_admin_banner_alert', onAdminBannerEvt);
      window.removeEventListener('bnb_native_admin_deep_link', onNativeDeepLinkEvt);
    };
  }, [currentUser?.uid, adminOpen, isLocked, forceInvalidateAndLogout]);

  // Periodically validate active single session against server on app focus / resume
  useEffect(() => {
    if (!currentUser?.uid) return;
    let lastCheckedAt = 0;
    const checkNow = () => {
      const now = Date.now();
      if (now - lastCheckedAt < 15000) return;
      lastCheckedAt = now;
      validateActiveServerSession(currentUser.uid).then((res) => {
        if (!res.valid) {
          forceInvalidateAndLogout(res.message);
        }
      }).catch(() => {});
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkNow();
    };
    window.addEventListener('focus', checkNow);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', checkNow);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [currentUser?.uid, forceInvalidateAndLogout]);

  // Real-time Session Kickout / Ban Listener for the active admin_sessions doc
  useEffect(() => {
    if (!adminOpen || !isAuthorizedAdminUser(currentUser) || !currentUser?.uid) return;
    const activeSessionId = getOrCreateAdminSessionId();
    const sessRef = doc(db, 'admin_sessions', activeSessionId);
    const unsubSess = onSnapshot(sessRef, (snap) => {
      if (!snap.exists()) return;
      const sessData = snap.data() as any;
      if (sessData?.status === 'kicked' || sessData?.status === 'banned_kicked') {
        revokeServerAdminSession(auth.currentUser?.uid).catch(() => {});
        localStorage.removeItem('amb_admin_mode');
        localStorage.removeItem('amb_standalone_admin_user');
        sessionStorage.removeItem('amb_admin_active_view');
        setAdminOpen(false);
        setCurrentUser(null);
      }
    }, () => {});
    return () => unsubSess();
  }, [adminOpen, currentUser?.uid, currentUser?.email]);

  // Real-time Agent Live Geolocation Auto-Update (Throttled to at most once every 3 minutes to prevent UI & Firestore lag)
  useEffect(() => {
    if (!currentUser?.uid) return;

    let watchId: number | null = null;
    let lastLocationSyncTime = 0;
    let bestSyncedAccuracy = Infinity;

    const startLocationTracking = () => {
      if (!navigator.geolocation) return;

      watchId = navigator.geolocation.watchPosition(
        async (position) => {
          const now = Date.now();
          const { latitude, longitude, accuracy } = position.coords;
          const accNum = Number.isFinite(accuracy) ? Math.round(accuracy) : 9999;

          // Sync immediately whenever GPS sharpens significantly (e.g., from 800m cell to 12m satellite),
          // otherwise throttle periodic movement updates to every 90 seconds.
          const isMuchSharper = accNum < bestSyncedAccuracy * 0.6 && accNum <= 100;
          if (!isMuchSharper && now - lastLocationSyncTime < 90000) return;

          lastLocationSyncTime = now;
          if (accNum < bestSyncedAccuracy) {
            bestSyncedAccuracy = accNum;
          }

          try {
            let structured: any = null;
            try {
              const { reverseGeocodeStructured } = await import('./lib/deviceSecurity');
              structured = await reverseGeocodeStructured(latitude, longitude);
            } catch {}

            const updateObj: Record<string, any> = {
              latitude,
              longitude,
              lat: latitude,
              lng: longitude,
              realLat: latitude,
              realLng: longitude,
              gpsAccuracy: accNum,
              hasRealGPS: true,
              locationSource: accNum <= 35 ? 'gps_exact' : 'web_geolocation',
              lastSeen: 'Active Now',
              lastSeenAt: new Date().toISOString(),
              isOnline: true
            };
            if (structured?.fullAddress) {
              updateObj.fullAddress = structured.fullAddress;
              updateObj.lastLocation = structured.fullAddress;
              updateObj.lastLocationAddress = structured.fullAddress;
              updateObj.gpsCountry = structured.country;
              updateObj.gpsDivision = structured.division;
              updateObj.gpsDistrict = structured.district;
              updateObj.gpsUpazila = structured.upazila;
              updateObj.gpsVillage = structured.village;
            }

            const userRef = doc(db, 'users', currentUser.uid);
            updateDoc(userRef, updateObj).catch(() => {});

            // Also sync to loginSecurityInfo & user_sessions so Admin Panel always sees exact satellite coordinates
            fetch(apiUrl('/api/session/update-gps'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...getSessionAuthHeaders()
              },
              body: JSON.stringify({
                uid: currentUser.uid,
                latitude,
                longitude,
                accuracy: accNum,
                isRealGPS: true,
                source: accNum <= 35 ? 'gps_exact' : 'web_geolocation',
                location: structured || undefined
              })
            }).catch(() => {});

            if (currentUser.role === 'agent' || (currentUser as any).isAgent) {
              const agentRef = doc(db, 'agents', currentUser.uid);
              updateDoc(agentRef, updateObj).catch(() => {});
              const bapAgentRef = doc(db, 'bap_agents', currentUser.uid);
              updateDoc(bapAgentRef, updateObj).catch(() => {});
            }
          } catch (e) {
            console.error("Error auto-updating live location:", e);
          }
        },
        (error) => {
          console.warn("Continuous geolocation tracking failed:", error);
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 }
      );
    };

    startLocationTracking();

    // Clean up watch and mark offline
    return () => {
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
      }
      const userRef = doc(db, 'users', currentUser.uid);
      updateDoc(userRef, { isOnline: false }).catch(() => {});
    };
  }, [currentUser?.uid, currentUser?.role]);

  // Automatically register device ID & hardware fingerprint if not already set on user document in Firestore
  useEffect(() => {
    if (currentUser && currentUser.uid && currentUser.role !== 'admin') {
      const isDeviceAuth = isSameDevice(currentUser.currentDeviceId, currentUser.deviceFingerprint, deviceId, deviceFingerprint, currentUser.activeDeviceTokens);
      const isFirstBinding = !currentUser.currentDeviceId || currentUser.deviceLockBypassed;

      // Preserve multi-device list (up to 5 simultaneous devices) — never shrink activeDeviceTokens down to 1!
      if (isFirstBinding || isDeviceAuth) {
        const registerDevice = async () => {
          try {
            const updates: any = {};
            if (!currentUser.currentDeviceId) {
              updates.currentDeviceId = deviceId;
            }
            if (!currentUser.deviceFingerprint) {
              updates.deviceFingerprint = deviceFingerprint;
            }
            const existingTokens = Array.isArray(currentUser.activeDeviceTokens)
              ? currentUser.activeDeviceTokens.filter((t) => typeof t === 'string' && t.trim().length > 0)
              : [];
            if (deviceId && !existingTokens.includes(deviceId) && existingTokens.length < 5) {
              updates.activeDeviceTokens = [...existingTokens, deviceId];
            }
            if (Object.keys(updates).length > 0) {
              await updateDoc(doc(db, 'users', currentUser.uid), updates);
            }
          } catch (err) {
            console.warn("Device ID / fingerprint registration deferred:", err);
          }
        };
        registerDevice();
      }
    }
  }, [currentUser?.uid, currentUser?.currentDeviceId, currentUser?.deviceFingerprint, currentUser?.activeDeviceTokens, currentUser?.deviceLockBypassed, deviceId, deviceFingerprint]);

  // Real-time Device Status tracking (Online/Offline)
  useEffect(() => {
    if (!currentUser?.uid || isLocked || isDeviceLocked) return;

    const setOnline = async () => {
      try {
        await updateDoc(doc(db, 'users', currentUser.uid), {
          deviceStatus: 'Online'
        });
      } catch (err) {
        console.warn("Deferred status update to Online in Firestore:", err);
      }
    };
    setOnline();

    const setOffline = () => {
      if (currentUser?.uid) {
        updateDoc(doc(db, 'users', currentUser.uid), {
          deviceStatus: 'Offline'
        }).catch(() => {});
      }
    };

    window.addEventListener('beforeunload', setOffline);
    return () => {
      window.removeEventListener('beforeunload', setOffline);
      setOffline();
    };
  }, [currentUser?.uid, isLocked]);

  // Startup GPS / Location Check: prompt user cleanly ONLY when GPS or Location permission is OFF
  useEffect(() => {
    if (!currentUser?.uid || loading || isLocked || isAuthorizedAdminUser(currentUser)) return;
    if (sessionStorage.getItem('bnb_location_prompt_dismissed') === 'true') return;

    let cancelled = false;
    checkLocationStatus()
      .then((status) => {
        if (cancelled) return;
        if (status.isNativeAndroid) {
          if (!status.gpsEnabled || !status.permissionGranted) {
            setShowLocationModal(true);
          } else {
            setShowLocationModal(false);
          }
        } else if (status.permissionGranted) {
          setShowLocationModal(false);
        } else if (
          status.permissionState === 'denied' ||
          localStorage.getItem('amb_location_permission_granted') !== 'true'
        ) {
          setShowLocationModal(true);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [currentUser?.uid, loading, isLocked]);

  // Periodic background location auto-update + auto-refresh when returning from Settings
  useEffect(() => {
    if (!currentUser?.uid || isLocked) return;

    let isRunning = false;
    const runLocationUpdate = async () => {
      if (isRunning) return;
      isRunning = true;
      try {
        const status = await checkLocationStatus();
        if (!status.gpsEnabled || !status.permissionGranted) {
          return;
        }
        setShowLocationModal(false);
        const locRes = await syncUserLocationNow(currentUser.uid);
        localStorage.setItem('amb_location_permission_granted', 'true');
        if (locRes && locRes.address) {
          setCurrentUser(prev => prev ? {
            ...prev,
            lastLocation: locRes.address,
            fullAddress: locRes.address,
            lastLoginIP: locRes.ip
          } : null);
        }
      } catch (err) {
        console.warn("Location update error:", err);
      } finally {
        isRunning = false;
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        runLocationUpdate();
      }
    };

    let capSub: any = null;
    try {
      import('@capacitor/app').then(({ App: CapApp }) => {
        CapApp.addListener('appStateChange', ({ isActive }) => {
          if (isActive) runLocationUpdate();
        }).then((sub) => {
          capSub = sub;
        }).catch(() => {});
      }).catch(() => {});
    } catch {}

    runLocationUpdate();
    window.addEventListener('focus', runLocationUpdate);
    document.addEventListener('visibilitychange', onVisibility);
    // Background timer to refresh location every 90 seconds
    const interval = setInterval(runLocationUpdate, 90000);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', runLocationUpdate);
      document.removeEventListener('visibilitychange', onVisibility);
      if (capSub && typeof capSub.remove === 'function') {
        capSub.remove();
      }
    };
  }, [currentUser?.uid, isLocked]);

  // Handle caching of current user properties reactively to prevent any flicker/white screen on entry
  useEffect(() => {
    if (currentUser && !isCorruptedFallbackUser(currentUser)) {
      if (currentUser.phone) {
        localStorage.setItem('amb_user_phone', currentUser.phone);
      }
      if (currentUser.uid && !isFakeOrTemporaryUid(currentUser.uid)) {
        localStorage.setItem('amb_user_uid', currentUser.uid);
      }
      if (currentUser.name) {
        localStorage.setItem('amb_user_name', currentUser.name);
      }
      localStorage.setItem('amb_user_role', currentUser.role || 'user');
      if (currentUser.memberId && currentUser.memberId !== 'BNB00000000') {
        localStorage.setItem('amb_user_member_id', currentUser.memberId);
        localStorage.setItem('bnb_user_member_id', currentUser.memberId);
      }
      const effectiveBal = getEffectiveBalance(currentUser);
      localStorage.setItem('amb_user_balance', String(effectiveBal));
      localStorage.setItem('amb_user_savings', String(currentUser.savings || 0));
      localStorage.setItem('amb_user_telecom_balance', String(currentUser.telecomBalance || 0));
      localStorage.setItem('amb_user_super_shop_balance', String(currentUser.superShopBalance || 0));
      localStorage.setItem('amb_user_due_loan', String(currentUser.dueLoan || 0));
      if (currentUser.pin && /^\d{4}$/.test(String(currentUser.pin).trim()) && !isAuthorizedAdminUser(currentUser)) {
        localStorage.setItem('amb_user_pin', String(currentUser.pin).trim());
        localStorage.setItem('amb_user_pin_uid', currentUser.uid);
      }
      localStorage.setItem('amb_last_user', JSON.stringify({ ...currentUser, balance: effectiveBal, mainBalance: effectiveBal }));
      saveUserToLocalBackup({ ...currentUser, balance: effectiveBal, mainBalance: effectiveBal });
    }
  }, [currentUser]);

  const handleLoginSuccess = (userData: User) => {
    const isOfficialAdmin = isAuthorizedAdminUser(userData);
    const sanitizedUser: User = {
      ...userData,
      role: isOfficialAdmin ? 'admin' : (userData.role === 'agent' ? 'agent' : 'user')
    };

    // 1. Clear previous kickout notices & immediately switch screen in 0ms
    setSessionKickedMessage('');
    sessionStorage.removeItem('bnb_location_prompt_dismissed');
    if (typeof sanitizedUser.notificationsEnabled === 'boolean') {
      localStorage.setItem('amb_notify_enabled', String(sanitizedUser.notificationsEnabled));
    }
    if (typeof sanitizedUser.notificationsMuted === 'boolean') {
      localStorage.setItem('amb_notify_muted', String(sanitizedUser.notificationsMuted));
    }
    lastForceLogoutAtRef.current = String((sanitizedUser as any).forceLogoutAt || '');
    setCurrentUser(sanitizedUser);
    setPreferRegister(false);
    localStorage.setItem('amb_user_phone', sanitizedUser.phone || '');
    localStorage.setItem('amb_user_uid', sanitizedUser.uid);
    if (sanitizedUser.activeSessionToken) {
      localStorage.setItem('amb_active_session_token', sanitizedUser.activeSessionToken);
    }
    if (sanitizedUser.pin && /^\d{4}$/.test(String(sanitizedUser.pin).trim()) && !isOfficialAdmin) {
      localStorage.setItem('amb_user_pin', String(sanitizedUser.pin).trim());
      localStorage.setItem('amb_user_pin_uid', sanitizedUser.uid);
    } else if (isOfficialAdmin) {
      localStorage.removeItem('amb_user_pin');
      localStorage.removeItem('amb_user_pin_uid');
      sessionStorage.removeItem('amb_verified_pin');
    } else if (localStorage.getItem('amb_user_pin_uid') !== sanitizedUser.uid) {
      // Clear any previous account's cached PIN so it can NEVER bleed into the new logged-in account
      localStorage.removeItem('amb_user_pin');
      localStorage.removeItem('amb_user_pin_uid');
      sessionStorage.removeItem('amb_verified_pin');
    }
    saveUserToLocalBackup(sanitizedUser);

    if (isOfficialAdmin) {
      // Main Admin Gmail: open Admin Panel ONLY when both Gmail OTP AND 4-digit PIN have been verified on server (in-memory adminToken issued)
      lastForceAdminLogoutRef.current = String(sanitizedUser.forceAdminLogoutAt || '');
      if (getStoredAdminToken()) {
        sessionStorage.setItem('amb_session_unlocked', 'true');
        sessionStorage.setItem('amb_admin_active_view', 'true');
        setIsLocked(false);
        setAdminOpen(true);
        setShowLocationModal(false);
        recordAdminLoginSession(sanitizedUser).catch(() => {});
      } else {
        sessionStorage.removeItem('amb_session_unlocked');
        sessionStorage.removeItem('amb_admin_active_view');
        setAdminOpen(false);
        setIsLocked(true);
        setShowLocationModal(false);
      }
    } else {
      // Every other Gmail -> strictly regular User ID / Member Dashboard
      // If 4-digit PIN + GPS were just verified during Login/ForgotPIN, unlock directly without redundant second PIN screen
      clearStoredAdminToken();
      localStorage.removeItem('amb_admin_mode');
      localStorage.removeItem('amb_standalone_admin_user');
      sessionStorage.removeItem('amb_admin_active_view');
      setAdminOpen(false);
      const alreadyUnlockedAfterLoginPin = sessionStorage.getItem('amb_session_unlocked') === 'true';
      setIsLocked(!alreadyUnlockedAfterLoginPin);
      setShowLocationModal(false);
    }

    // 2. Run autoPromote in the background asynchronously without blocking UI render
    autoPromoteAndReturnUser(sanitizedUser).then(finalUserData => {
      const finalSanitized: User = {
        ...finalUserData,
        activeSessionToken: finalUserData.activeSessionToken || sanitizedUser.activeSessionToken,
        activeSessionCount: finalUserData.activeSessionCount ?? sanitizedUser.activeSessionCount ?? 1,
        role: isAuthorizedAdminUser(finalUserData) ? 'admin' : (finalUserData.role === 'agent' ? 'agent' : 'user')
      };
      setCurrentUser(finalSanitized);
      saveUserToLocalBackup(finalSanitized);
    }).catch(err => console.warn('Background autoPromote error:', err));
  };

  const [isMandatoryLockOnLogout, setIsMandatoryLockOnLogout] = useState(false);
  const [isLoggingOutLock, setIsLoggingOutLock] = useState(false);
  const [logoutTargetToRegister, setLogoutTargetToRegister] = useState(false);

  const handleLogout = (toRegister = false, skipConfirm = false) => {
    setDrawerOpen(false);
    if (skipConfirm || !currentUser || isAuthorizedAdminUser(currentUser)) {
      handleDirectLogout(toRegister);
      return;
    }
    setLogoutTwoStepCode('');
    setLogoutTwoStepError('');
    setLogoutConfirmModal({ open: true, toRegister });
  };

  const handleConfirmLogoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) {
      setLogoutConfirmModal({ open: false, toRegister: false });
      return;
    }
    if (currentUser.twoStepEnabled) {
      const cleanCode = String(logoutTwoStepCode || '').trim();
      if (cleanCode.length < 6 || cleanCode.length > 64) {
        setLogoutTwoStepError(
          appLanguage === 'en'
            ? 'Please enter your valid Two-Step password (6+ characters).'
            : 'অনুগ্রহ করে আপনার সঠিক টু-স্টেপ পাসওয়ার্ড দিন (কমপক্ষে ৬ অক্ষর)।'
        );
        return;
      }
      setLogoutVerifying(true);
      setLogoutTwoStepError('');
      try {
        const resp = await fetch(apiUrl('/api/auth/two-step'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...getSessionAuthHeaders()
          },
          body: JSON.stringify({
            uid: currentUser.uid,
            action: 'verify',
            passcode: cleanCode
          })
        });
        const data = await resp.json().catch(() => null);
        if (!resp.ok || !data?.verified) {
          setLogoutTwoStepError(
            data?.error ||
              (appLanguage === 'en' ? 'Incorrect password.' : 'টু-স্টেপ পাসওয়ার্ড সঠিক নয়।')
          );
          setLogoutVerifying(false);
          return;
        }
      } catch {
        setLogoutTwoStepError(
          appLanguage === 'en' ? 'Unable to verify passcode. Check internet connection.' : 'পাসকোড যাচাই করা যায়নি।'
        );
        setLogoutVerifying(false);
        return;
      } finally {
        setLogoutVerifying(false);
      }
    }
    const targetReg = logoutConfirmModal.toRegister;
    setLogoutConfirmModal({ open: false, toRegister: false });
    setLogoutTwoStepCode('');
    handleDirectLogout(targetReg);
  };

  // Primary Device real-time listener + fallback polling for incoming new-device login approval requests
  useEffect(() => {
    if (!currentUser?.uid || isLocked || isAuthorizedAdminUser(currentUser)) {
      setPendingDeviceApprovals([]);
      return;
    }
    const localToken = typeof window !== 'undefined' ? (localStorage.getItem('amb_active_session_token') || '') : '';
    if (!localToken) return;
    let active = true;

    const checkPending = async () => {
      try {
        const resp = await fetch(
          apiUrl(`/api/auth/pending-device-approvals?uid=${encodeURIComponent(currentUser.uid)}`),
          { headers: { ...getSessionAuthHeaders() } }
        );
        const data = await resp.json().catch(() => null);
        if (!active) return;
        if (data?.success && data?.isPrimaryDevice && Array.isArray(data.requests)) {
          setPendingDeviceApprovals(data.requests);
        } else {
          setPendingDeviceApprovals([]);
        }
      } catch {}
    };

    checkPending();
    // Instant real-time wake-up via Firestore notification listener (<0.5s popup)
    let unsubNotif: (() => void) | null = null;
    try {
      const approvalNotifQuery = query(
        collection(db, 'user_notifications'),
        where('userId', '==', currentUser.uid),
        where('category', '==', 'device_approval_request'),
        where('read', '==', false),
        limit(10)
      );
      unsubNotif = onSnapshot(
        approvalNotifQuery,
        () => {
          if (active) checkPending();
        },
        () => {}
      );
    } catch {}

    const iv = window.setInterval(checkPending, 15000);
    return () => {
      active = false;
      window.clearInterval(iv);
      if (unsubNotif) unsubNotif();
    };
  }, [currentUser?.uid, isLocked]);

  const handleRespondDeviceApproval = async (requestId: string, decision: 'approve' | 'reject') => {
    if (!currentUser?.uid || !requestId) return;
    setRespondingApprovalId(requestId);
    try {
      const resp = await fetch(apiUrl('/api/auth/respond-device-approval'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getSessionAuthHeaders()
        },
        body: JSON.stringify({
          uid: currentUser.uid,
          requestId,
          decision
        })
      });
      const data = await resp.json().catch(() => null);
      if (resp.ok && data?.success) {
        setPendingDeviceApprovals((prev) => prev.filter((r) => r.requestId !== requestId));
      } else {
        setPendingDeviceApprovals((prev) => prev.filter((r) => r.requestId !== requestId));
      }
    } finally {
      setRespondingApprovalId(null);
    }
  };

  const handleDirectLogout = (toRegister = false) => {
    const uid = currentUser?.uid;
    const localSessionToken = typeof window !== 'undefined' ? (localStorage.getItem('amb_active_session_token') || '') : '';

    // 1. Immediately reset UI state and local storage for complete per-session security isolation
    localStorage.removeItem('amb_user_phone');
    localStorage.removeItem('amb_user_uid');
    localStorage.removeItem('amb_user_name');
    localStorage.removeItem('amb_user_role');
    localStorage.removeItem('amb_user_member_id');
    localStorage.removeItem('amb_user_balance');
    localStorage.removeItem('amb_user_savings');
    localStorage.removeItem('amb_user_telecom_balance');
    localStorage.removeItem('amb_user_super_shop_balance');
    localStorage.removeItem('amb_user_due_loan');
    localStorage.removeItem('amb_user_samity_status');
    localStorage.removeItem('amb_user_pin');
    localStorage.removeItem('amb_user_pin_uid');
    localStorage.removeItem('amb_user_pin_hash');
    localStorage.removeItem('amb_registered_members');
    localStorage.removeItem('amb_all_users_backup');
    localStorage.removeItem('amb_last_user');
    localStorage.removeItem('amb_active_session_token');
    localStorage.removeItem('amb_admin_mode');
    localStorage.removeItem('amb_standalone_admin_user');
    localStorage.removeItem('amb_standalone_admin_software');
    localStorage.removeItem('bnb_pending_otp_code');
    localStorage.removeItem('bnb_pending_otp_user');
    void unregisterAdminRealtimePush();
    clearStoredAdminToken();
    revokeServerAdminSession(auth.currentUser?.uid).catch(() => {});
    sessionStorage.removeItem('amb_session_unlocked');
    sessionStorage.removeItem('amb_admin_active_view');
    sessionStorage.removeItem('amb_verified_pin');
    sessionStorage.removeItem('amb_fresh_login_location_needed');
    sessionStorage.removeItem('bnb_pending_otp_code');
    sessionStorage.removeItem('bnb_pending_otp_user');
    sessionStorage.removeItem('bnb_studio_user_preview');
    
    setSessionKickedMessage('');
    setCurrentUser(null);
    setIsLocked(false);
    setIsLoggingOutLock(false);
    setIsMandatoryLockOnLogout(false);
    setAdminOpen(false);
    setTabHistory(['home']);
    setPreferRegister(toRegister);
    setShowLocationModal(false);

    // 1.5. Clear transaction cache items
    try {
      const keysToRemove = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('amb_tx_cache_')) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach(key => localStorage.removeItem(key));
    } catch (e) {}

    // 2. Authoritative backend logout (removes ONLY this device; keeps remaining active devices signed in)
    if (uid) {
      fetch(apiUrl('/api/auth/logout'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid, activeSessionToken: localSessionToken, deviceId })
      }).catch(() => {});
    }
    if (auth.currentUser) {
      signOut(auth).catch(err => console.error("SignOut error:", err));
    }
  };

  // Admin Panel is strictly locked to the single Official Gmail (networkbangladeshbnbbusiness@gmail.com) after Email OTP login
  const isOfficialAdminSession = Boolean(currentUser && isAuthorizedAdminUser(currentUser));
  const isDeviceLocked = false;
  const effectiveAdminBypass = isOfficialAdminSession && adminOpen;

  // Standalone Admin Software: if running in admin variant or standalone mode, render EXCLUSIVELY the Admin Panel and Admin Login Gateway without any user software
  if (isStandaloneAdminRoute()) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 antialiased selection:bg-emerald-100 selection:text-emerald-900 font-sans">
        {!isLocked && currentUser && isAuthorizedAdminUser(currentUser) && Boolean(getStoredAdminToken()) ? (
          <div key="standalone-admin-panel">
            <Suspense
              fallback={
                <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center">
                  <RefreshCw className="w-7 h-7 text-emerald-400 animate-spin" />
                </div>
              }
            >
              <AdminPanel 
                currentUser={currentUser} 
                onBack={() => {
                  markAdminSessionOffline(currentUser).catch(() => {});
                  handleDirectLogout(false);
                }} 
                appConfig={appConfig}
                onChangeConfig={(newConfig) => {
                  setAppConfig(newConfig);
                  try {
                    localStorage.setItem('amb_app_config', JSON.stringify(newConfig));
                  } catch (e) {}
                }}
                appLanguage={appLanguage}
                darkMode={darkMode}
              />
            </Suspense>
          </div>
        ) : currentUser && (isLocked || (isAuthorizedAdminUser(currentUser) && !getStoredAdminToken())) ? (
          <div key="standalone-admin-lock" className="min-h-screen bg-[#06822e] flex items-center justify-center">
            <Suspense fallback={<RefreshCw className="w-7 h-7 text-white animate-spin" />}>
              <LockScreen 
                user={currentUser} 
                onUnlock={(verifiedPin?: string) => {
                  if (isAuthorizedAdminUser(currentUser)) {
                    if (!getStoredAdminToken()) {
                      if (verifiedPin) {
                        registerServerAdminSession(currentUser, verifiedPin, auth.currentUser?.uid, '', false).then((res) => {
                          if (res.success && res.adminToken) {
                            sessionStorage.setItem('amb_session_unlocked', 'true');
                            sessionStorage.setItem('amb_admin_active_view', 'true');
                            setAdminOpen(true);
                            setIsLocked(false);
                            setIsLoggingOutLock(false);
                            recordAdminLoginSession(currentUser).catch(() => {});
                          } else {
                            setForegroundNotification({
                              id: `adm_err_${Date.now()}`,
                              title: 'এডমিন পিন যাচাই ব্যর্থ',
                              message: res.error || 'সার্ভারে পিন যাচাই করা যায়নি। আবার চেষ্টা করুন।',
                              type: 'warning'
                            } as any);
                          }
                        }).catch(() => {
                          setForegroundNotification({
                            id: `adm_err_${Date.now()}`,
                            title: 'সংযোগ সমস্যা',
                            message: 'এডমিন সেশন চালু করা যায়নি। ইন্টারনেট চেক করে আবার চেষ্টা করুন।',
                            type: 'warning'
                          } as any);
                        });
                      }
                      return;
                    }
                    sessionStorage.setItem('amb_session_unlocked', 'true');
                    sessionStorage.setItem('amb_admin_active_view', 'true');
                    setAdminOpen(true);
                    setIsLocked(false);
                    setIsLoggingOutLock(false);
                    recordAdminLoginSession(currentUser).catch(() => {});
                    return;
                  }
                }} 
                onLogout={() => {
                  setIsLoggingOutLock(false);
                  handleDirectLogout();
                }} 
                isLogoutMode={isLoggingOutLock}
                onCancelLogout={() => {
                  setIsLocked(false);
                  setIsLoggingOutLock(false);
                }}
                appConfig={appConfig}
                appLanguage={appLanguage}
                onLanguageChange={handleLanguageChange}
                darkMode={false}
              />
            </Suspense>
          </div>
        ) : (
          <AdminLoginView 
            onAdminLoginSuccess={(user) => {
              handleLoginSuccess(user);
            }} 
          />
        )}
      </div>
    );
  }

  if (isAdminAccessBlockedUrl()) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-6 text-center font-sans">
        <div className="w-full max-w-sm bg-slate-900 border border-rose-500/40 rounded-3xl p-6 shadow-2xl space-y-4">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center">
            <ShieldAlert className="w-9 h-9 text-rose-400" />
          </div>
          <h1 className="text-lg font-black text-white">৪০৩ • অ্যাক্সেস নিষিদ্ধ (Access Denied)</h1>
          <p className="text-xs font-bold text-slate-300 leading-relaxed">
            সরাসরি এডমিন রুট বন্ধ রাখা হয়েছে। অনুগ্রহ করে হোম পেজ থেকে অফিসিয়াল জিমেইল ও ওটিপি দিয়ে লগইন করুন।
          </p>
          <button
            type="button"
            onClick={() => {
              window.history.replaceState({}, '', '/');
              window.location.replace('/');
            }}
            className="w-full py-3.5 bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs rounded-xl transition cursor-pointer"
          >
            হোম পেজে ফিরে যান
          </button>
        </div>
      </div>
    );
  }

  const showMaintenance = !isOfficialAdminSession && !!currentUser && !isLocked && appConfig.maintenanceMode && !effectiveAdminBypass;
  const showUpdate = !isOfficialAdminSession && !!currentUser && !isLocked && !showMaintenance && appConfig.forceUpdateActive && !effectiveAdminBypass && (() => {
    try {
      const cur = parseFloat(CURRENT_APP_VERSION);
      const min = parseFloat(appConfig.minAppVersion || "2.0");
      return cur < min;
    } catch (e) {
      return CURRENT_APP_VERSION !== (appConfig.minAppVersion || "2.0");
    }
  })();

  const isMandatoryNoticeActive = Boolean(
    currentUser &&
    !isOfficialAdminSession &&
    !adminOpen &&
    !isLocked &&
    !isDeviceLocked &&
    !showMaintenance &&
    !showUpdate &&
    appConfig?.mandatoryNotice?.active &&
    appConfig?.mandatoryNotice?.id &&
    !(
      currentUser.agreedNoticeIds?.includes(appConfig.mandatoryNotice.id) ||
      currentUser.noticeResponses?.[appConfig.mandatoryNotice.id] ||
      appConfig.mandatoryNoticeResponses?.[currentUser.uid]?.noticeId === appConfig.mandatoryNotice.id ||
      localStorage.getItem(`amb_consent_${currentUser.uid}_${appConfig.mandatoryNotice.id}`)
    )
  );

  return (
    <div className={`min-h-screen bg-slate-50 text-slate-800 antialiased selection:bg-emerald-100 selection:text-emerald-900 ${darkMode ? 'dark bg-slate-950 text-slate-100' : ''}`}>
      {showMaintenance ? (
        <Suspense fallback={<div className="min-h-screen bg-[#06822e] flex items-center justify-center"><RefreshCw className="w-7 h-7 text-white animate-spin" /></div>}>
          <MaintenanceScreen 
            appConfig={appConfig} 
          />
        </Suspense>
      ) : showUpdate ? (
        <Suspense fallback={<div className="min-h-screen bg-[#06822e] flex items-center justify-center"><RefreshCw className="w-7 h-7 text-white animate-spin" /></div>}>
          <ForceUpdateScreen 
            appConfig={appConfig} 
          />
        </Suspense>
      ) : (
        <>
          {/* Strict Official Gmail Routing: ONLY networkbangladeshbnbbusiness@gmail.com after BOTH Gmail OTP + 4-digit PIN sees AdminPanel; all other Gmails see their own Member Dashboard */}
          {!isLocked && currentUser && isAuthorizedAdminUser(currentUser) && Boolean(getStoredAdminToken()) ? (
            <div key="admin-mode">
              <Suspense
                fallback={
                  <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center">
                    <RefreshCw className="w-7 h-7 text-emerald-400 animate-spin" />
                  </div>
                }
              >
                <AdminPanel 
                  currentUser={currentUser} 
                  onBack={() => {
                    markAdminSessionOffline(currentUser).catch(() => {});
                    handleDirectLogout(false);
                  }} 
                  appConfig={appConfig}
                  onChangeConfig={(newConfig) => {
                    setAppConfig(newConfig);
                    try {
                      localStorage.setItem('amb_app_config', JSON.stringify(newConfig));
                    } catch (e) {
                      console.error("Failed to cache updated config", e);
                    }
                  }}
                  appLanguage={appLanguage}
                  darkMode={darkMode}
                />
              </Suspense>
            </div>
          ) : currentUser && (isLocked || (isAuthorizedAdminUser(currentUser) && !getStoredAdminToken())) ? (
            <div key="locked-screen">
              <Suspense fallback={<div className="min-h-screen bg-[#06822e] flex items-center justify-center"><RefreshCw className="w-7 h-7 text-white animate-spin" /></div>}>
                <LockScreen 
                  user={currentUser} 
                  onUnlock={(verifiedPin?: string) => {
                    if (isAuthorizedAdminUser(currentUser)) {
                      // Main Admin MUST hold a server-issued PIN-verified adminToken before entering AdminPanel
                      if (!getStoredAdminToken()) {
                        if (verifiedPin) {
                          registerServerAdminSession(currentUser, verifiedPin, auth.currentUser?.uid, '', false).then((res) => {
                            if (res.success && res.adminToken) {
                              sessionStorage.setItem('amb_session_unlocked', 'true');
                              sessionStorage.setItem('amb_admin_active_view', 'true');
                              setAdminOpen(true);
                              setIsLocked(false);
                              setIsLoggingOutLock(false);
                              recordAdminLoginSession(currentUser).catch(() => {});
                            } else {
                              setForegroundNotification({
                                id: `adm_err_${Date.now()}`,
                                title: 'এডমিন পিন যাচাই ব্যর্থ',
                                message: res.error || 'সার্ভারে পিন যাচাই করা যায়নি। আবার চেষ্টা করুন।',
                                type: 'warning'
                              } as any);
                            }
                          }).catch(() => {
                            setForegroundNotification({
                              id: `adm_err_${Date.now()}`,
                              title: 'সংযোগ সমস্যা',
                              message: 'এডমিন সেশন চালু করা যায়নি। ইন্টারনেট চেক করে আবার চেষ্টা করুন।',
                              type: 'warning'
                            } as any);
                          });
                        }
                        return;
                      }
                      sessionStorage.setItem('amb_session_unlocked', 'true');
                      sessionStorage.setItem('amb_admin_active_view', 'true');
                      setAdminOpen(true);
                      setIsLocked(false);
                      setIsLoggingOutLock(false);
                      recordAdminLoginSession(currentUser).catch(() => {});
                      return;
                    }

                    sessionStorage.setItem('amb_session_unlocked', 'true');
                    const sameUidPin = localStorage.getItem('amb_user_pin_uid') === currentUser.uid ? (localStorage.getItem('amb_user_pin') || '') : '';
                    const fallbackPin = (verifiedPin && /^\d{4}$/.test(verifiedPin) ? verifiedPin : '') || sameUidPin || '';
                    if (fallbackPin && /^\d{4}$/.test(fallbackPin)) {
                      localStorage.setItem('amb_user_pin', fallbackPin);
                      localStorage.setItem('amb_user_pin_uid', currentUser.uid);
                      setCurrentUser(prev => prev ? { ...prev, pin: fallbackPin } : null);
                    }
                    clearStoredAdminToken();
                    setAdminOpen(false);
                    setIsLocked(false);
                    setIsLoggingOutLock(false);
                  }} 
                  onLogout={() => {
                    setIsLoggingOutLock(false);
                    handleDirectLogout();
                  }} 
                  isLogoutMode={isLoggingOutLock}
                  onCancelLogout={() => {
                    setIsLocked(false);
                    setIsLoggingOutLock(false);
                  }}
                  appConfig={appConfig}
                  appLanguage={appLanguage}
                  onLanguageChange={handleLanguageChange}
                  darkMode={darkMode}
                />
              </Suspense>
            </div>
          ) : currentUser && !isAuthorizedAdminUser(currentUser) ? (
            <div key="dashboard-mode" className="min-h-screen">
              <Suspense fallback={<div className="min-h-screen bg-[#06822e] flex items-center justify-center"><RefreshCw className="w-7 h-7 text-white animate-spin" /></div>}>
                <Dashboard 
                  user={currentUser} 
                  onLogout={handleLogout} 
                  onOpenDrawer={handleOpenDrawer}
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                  selectedAction={selectedAction}
                  setSelectedAction={setSelectedAction}
                  appConfig={appConfig}
                  onTriggerDemoAuth={() => setShowDemoAuthPrompt(true)}
                  appLanguage={appLanguage}
                  onLanguageChange={handleLanguageChange}
                  darkMode={darkMode}
                  onThemeToggle={handleThemeToggle}
                />

                {/* Slide drawer menu overlay */}
                <DrawerMenu 
                  isOpen={drawerOpen}
                  onClose={handleCloseDrawer}
                  user={currentUser}
                  onLogout={handleLogout}
                  onSelectTab={(tab) => { setActiveTab(tab); }}
                  onSelectAction={(actionName) => setSelectedAction(actionName)}
                  onTriggerDemoAuth={() => setShowDemoAuthPrompt(true)}
                  onLock={() => {
                    if (currentUser?.isAppLocked) {
                      setIsLocked(true);
                    } else {
                      setShowSetLockModal(true);
                    }
                  }}
                  appLanguage={appLanguage}
                  onLanguageChange={handleLanguageChange}
                  darkMode={darkMode}
                  onThemeToggle={handleThemeToggle}
                  appConfig={appConfig}
                />

                {/* Custom Secret App Lock Setup Modal */}
                {currentUser && showSetLockModal && (
                  <SetAppLockModal
                    isOpen={showSetLockModal}
                    onClose={() => {
                      setShowSetLockModal(false);
                      setIsMandatoryLockOnLogout(false);
                    }}
                    user={currentUser}
                    isMandatoryOnLogout={isMandatoryLockOnLogout}
                    onLockSuccess={(secretCode) => {
                      setCurrentUser(prev => prev ? { ...prev, password: secretCode, isAppLocked: true, appLockCode: secretCode } : null);
                      setShowSetLockModal(false);
                      if (isMandatoryLockOnLogout) {
                        setIsMandatoryLockOnLogout(false);
                        handleDirectLogout(logoutTargetToRegister);
                      } else {
                        setIsLocked(true);
                      }
                    }}
                    appLanguage={appLanguage}
                  />
                )}
              </Suspense>
            </div>
          ) : (isRestoringPaymentSession || (typeof window !== 'undefined' && (window.location.pathname.toLowerCase().includes('/payment') || window.location.search.toLowerCase().includes('status=') || window.location.search.toLowerCase().includes('val_id=')))) ? (
            (() => {
              const restoredUser = (currentUser && !isCorruptedFallbackUser(currentUser))
                ? currentUser
                : getStoredLocalUser();

              if (restoredUser && !isCorruptedFallbackUser(restoredUser)) {
                if (!currentUser) {
                  setTimeout(() => setCurrentUser(restoredUser), 10);
                }
                return (
                  <div key="dashboard-auto-mode" className="min-h-screen">
                    <Suspense fallback={<div className="min-h-screen bg-[#06822e] flex items-center justify-center"><RefreshCw className="w-7 h-7 text-white animate-spin" /></div>}>
                      <Dashboard 
                        user={restoredUser} 
                        onLogout={handleLogout} 
                        onOpenDrawer={handleOpenDrawer}
                        activeTab={activeTab}
                        setActiveTab={setActiveTab}
                        selectedAction={selectedAction}
                        setSelectedAction={setSelectedAction}
                        appConfig={appConfig}
                        onTriggerDemoAuth={() => setShowDemoAuthPrompt(true)}
                        appLanguage={appLanguage}
                        onLanguageChange={handleLanguageChange}
                        darkMode={darkMode}
                        onThemeToggle={handleThemeToggle}
                      />
                      <DrawerMenu 
                        isOpen={drawerOpen}
                        onClose={handleCloseDrawer}
                        user={restoredUser}
                        onLogout={handleLogout}
                        onSelectTab={(tab) => { setActiveTab(tab); }}
                        onSelectAction={(actionName) => setSelectedAction(actionName)}
                        onTriggerDemoAuth={() => setShowDemoAuthPrompt(true)}
                        onLock={() => {
                          if (restoredUser?.isAppLocked) {
                            setIsLocked(true);
                          } else {
                            setShowSetLockModal(true);
                          }
                        }}
                        appLanguage={appLanguage}
                        onLanguageChange={handleLanguageChange}
                        darkMode={darkMode}
                        onThemeToggle={handleThemeToggle}
                        appConfig={appConfig}
                      />
                    </Suspense>
                  </div>
                );
              }

              return (
                <div key="restoring-payment-session" className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 text-center">
                  <div className="w-16 h-16 rounded-2xl bg-indigo-600/10 flex items-center justify-center mb-4">
                    <RefreshCw className="w-8 h-8 text-indigo-600 animate-spin" />
                  </div>
                  <h3 className="text-base font-black text-slate-800 mb-1">আপনার অ্যাকাউন্টে ফিরে যাওয়া হচ্ছে...</h3>
                  <p className="text-xs font-bold text-slate-500">অনুগ্রহ করে ১ সেকেন্ড অপেক্ষা করুন</p>
                </div>
              );
            })()
          ) : (
            <div key="login-mode" className={`min-h-screen ${darkMode ? 'bg-[#0B1120] text-slate-100' : 'bg-white text-slate-900'}`}>
              <Suspense fallback={<div className="min-h-screen bg-[#06822e] flex items-center justify-center"><RefreshCw className="w-7 h-7 text-white animate-spin" /></div>}>
                <LoginScreen 
                  authUid={authUid} 
                  onLoginSuccess={handleLoginSuccess} 
                  initialRegistering={preferRegister}
                  appConfig={appConfig}
                  appLanguage={appLanguage}
                  onLanguageChange={handleLanguageChange}
                  darkMode={darkMode}
                  onThemeToggle={handleThemeToggle}
                  sessionInvalidatedNotice={sessionKickedMessage}
                />
              </Suspense>
            </div>
          )}

          {/* Mandatory Logout uses SetAppLockModal directly with 2-step password confirmation */}

          {/* Authentic Demo Auth Prompt Modal for Demo users */}
          <AnimatePresence>
            {showDemoAuthPrompt && (
              <div className="fixed inset-0 z-[150] flex flex-col bg-slate-900/60 backdrop-blur-sm">
                <div className="h-10 shrink-0 bg-[#004a2c] w-full"></div>
                
                <motion.div
                  initial={{ y: "100%" }}
                  animate={{ y: 0 }}
                  exit={{ y: "100%" }}
                  transition={{ type: "spring", damping: 25, stiffness: 200 }}
                  className="flex-1 bg-white rounded-t-[32px] flex flex-col overflow-hidden font-sans text-slate-800"
                >
                  <div className="bg-[#004a2c] text-white p-5 flex justify-between items-center shrink-0">
                    <div className="flex items-center gap-2">
                      <ShieldAlert className="w-5 h-5 text-amber-400" />
                      <span className="font-bold text-sm text-white">অ্যাকাউন্ট ভেরিফিকেশন</span>
                    </div>
                    <button 
                      onClick={() => setShowDemoAuthPrompt(false)}
                      className="p-2 bg-white/10 hover:bg-white/20 rounded-full transition cursor-pointer"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  <div className="flex-1 overflow-y-auto p-8 text-center flex flex-col items-center justify-center">
                    <div className="mx-auto w-20 h-20 bg-emerald-50 text-emerald-700 rounded-3xl flex items-center justify-center mb-6 border border-emerald-100 shadow-sm">
                      <ShieldAlert className="w-10 h-10 text-emerald-700" />
                    </div>

                    <h3 className="text-xl font-black text-slate-900 tracking-tight leading-tight mb-2">
                      অ্যাকাউন্ট ভেরিফিকেশন প্রয়োজন
                    </h3>
                    <p className="text-xs text-emerald-800 font-extrabold bg-emerald-50 px-4 py-1.5 rounded-full inline-block mb-6 border border-emerald-100">
                      🔒 সিকিউর সেশন প্রম্পট
                    </p>

                    <p className="text-sm text-slate-600 font-bold leading-relaxed max-w-xs mx-auto mb-8">
                      সফটওয়্যারের এই লাইভ ফিচারটি ব্যবহার করতে অনুগ্রহ করে আপনার অ্যাকাউন্টে লগইন করুন অথবা নতুন অ্যাকাউন্ট তৈরি করুন।
                    </p>

                    <div className="w-full max-w-sm space-y-3.5">
                      <button
                        type="button"
                        onClick={() => {
                          setShowDemoAuthPrompt(false);
                          handleLogout(true);
                        }}
                        className="w-full bg-[#00a884] hover:bg-[#008f6f] text-white font-black py-4.5 px-6 rounded-2xl text-sm transition-all shadow-lg shadow-emerald-600/20 flex items-center justify-center gap-3 cursor-pointer active:scale-95"
                      >
                        🧑‍💻 নতুন অ্যাকাউন্ট তৈরি করুন
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowDemoAuthPrompt(false);
                          handleLogout(false);
                        }}
                        className="w-full bg-slate-50 hover:bg-slate-100 text-slate-700 border-2 border-slate-100 font-black py-4 px-6 rounded-2xl text-sm transition-all flex items-center justify-center gap-3 cursor-pointer active:scale-95"
                      >
                        🔑 পূর্বের অ্যাকাউন্টে লগইন করুন
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowDemoAuthPrompt(false)}
                        className="w-full py-3 text-sm font-black text-slate-400 hover:text-slate-600 transition-colors cursor-pointer mt-2"
                      >
                        এখনই নয়
                      </button>
                    </div>
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>

          {/* Mandatory Rule / Poll Popup (Blocks interaction until user submits consent/opinion) */}
          {isMandatoryNoticeActive && (
            <Suspense fallback={null}>
              <MandatoryNoticeModal
                isOpen={isMandatoryNoticeActive}
                user={currentUser}
                appConfig={appConfig}
                noticeConfig={appConfig?.mandatoryNotice}
                onConsentSubmitted={handleMandatoryNoticeConsent}
              />
            </Suspense>
          )}

          {currentUser && !isDeviceLocked && !isLocked && !showMaintenance && !showUpdate && (
            <Suspense fallback={null}>
              <NotificationPrompt appConfig={appConfig} userId={currentUser.uid} />
            </Suspense>
          )}

          {currentUser && !isDeviceLocked && showLocationModal && (
            <Suspense fallback={null}>
              <LocationPermissionModal
                userId={currentUser.uid}
                onClose={() => {
                  sessionStorage.removeItem('amb_fresh_login_location_needed');
                  sessionStorage.setItem('bnb_location_prompt_dismissed', 'true');
                  setShowLocationModal(false);
                }}
                onLocationUpdated={(locData) => {
                  sessionStorage.removeItem('bnb_location_prompt_dismissed');
                  setCurrentUser(prev => prev ? {
                    ...prev,
                    lastLocation: locData.address,
                    fullAddress: locData.address,
                    lastLoginIP: locData.ip
                  } : null);
                }}
              />
            </Suspense>
          )}

          {/* Clean Logout Confirmation + Optional 6-Digit Two-Step Modal */}
          <AnimatePresence>
            {logoutConfirmModal.open && currentUser && (
              <div className="fixed inset-0 z-[210] flex items-center justify-center p-4 bg-slate-900/55 backdrop-blur-xs">
                <motion.div
                  initial={{ opacity: 0, scale: 0.96, y: 12 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: 12 }}
                  transition={{ duration: 0.16 }}
                  className="w-full max-w-sm bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
                >
                  <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                        <LogOut className="w-4.5 h-4.5" />
                      </div>
                      <h3 className="text-sm font-black text-slate-900 dark:text-white">
                        {i18nT('confirmLogoutTitle', (appLanguage === 'en' ? 'en' : 'bn'))}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setLogoutConfirmModal({ open: false, toRegister: false })}
                      className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <form onSubmit={handleConfirmLogoutSubmit} className="p-5 space-y-4">
                    <p className="text-xs font-medium text-slate-600 dark:text-slate-300 leading-relaxed">
                      {currentUser.twoStepEnabled
                        ? i18nT('confirmLogoutTwoStepHint', (appLanguage === 'en' ? 'en' : 'bn'))
                        : i18nT('confirmLogout', (appLanguage === 'en' ? 'en' : 'bn'))}
                    </p>

                    {currentUser.twoStepEnabled && (
                      <div className="space-y-1.5">
                        <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300">
                          {i18nT('twoStepEnter6Digit', (appLanguage === 'en' ? 'en' : 'bn'))}
                        </label>
                        <input
                          type="password"
                          autoFocus
                          required
                          maxLength={64}
                          value={logoutTwoStepCode}
                          onChange={(e) => {
                            setLogoutTwoStepCode(e.target.value);
                            if (logoutTwoStepError) setLogoutTwoStepError('');
                          }}
                          placeholder={appLanguage === 'en' ? 'Enter password' : 'পাসওয়ার্ড লিখুন'}
                          className="w-full py-3 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-center text-sm font-bold text-slate-900 dark:text-white focus:outline-none focus:border-emerald-600"
                        />
                      </div>
                    )}

                    {logoutTwoStepError && (
                      <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-[11px] font-bold text-rose-700 dark:text-rose-300">
                        {logoutTwoStepError}
                      </div>
                    )}

                    <div className="flex gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setLogoutConfirmModal({ open: false, toRegister: false })}
                        className="flex-1 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-750 transition cursor-pointer"
                      >
                        {i18nT('cancel', (appLanguage === 'en' ? 'en' : 'bn'))}
                      </button>
                      <button
                        type="submit"
                        disabled={logoutVerifying}
                        className="flex-1 py-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black transition cursor-pointer disabled:opacity-60 flex items-center justify-center gap-1.5"
                      >
                        {logoutVerifying ? (
                          <RefreshCw className="w-4 h-4 animate-spin" />
                        ) : (
                          <span>{i18nT('logoutNowBtn', (appLanguage === 'en' ? 'en' : 'bn'))}</span>
                        )}
                      </button>
                    </div>
                  </form>
                </motion.div>
              </div>
            )}

            {/* Primary Device Real-Time Approval Popup for New Device Login (Max 5 Active Devices) */}
            {pendingDeviceApprovals.length > 0 && (() => {
              const req = pendingDeviceApprovals[0];
              const isBusy = respondingApprovalId === req.requestId;
              const isEn = appLanguage === 'en';
              const reqLat = Number(req.latitude);
              const reqLng = Number(req.longitude);
              const reqHasCoords =
                Number.isFinite(reqLat) &&
                Number.isFinite(reqLng) &&
                (Math.abs(reqLat) > 0.01 || Math.abs(reqLng) > 0.01) &&
                !(Math.abs(reqLat - 23.8103) < 0.0001 && Math.abs(reqLng - 90.4125) < 0.0001);
              const reqMapUrl = reqHasCoords ? `https://www.google.com/maps?q=${reqLat},${reqLng}` : '';
              const modelDisplay = req.phoneModel || req.deviceName || (isEn ? 'Unknown Phone' : 'অজানা ফোন');
              const locDisplay = req.location || (isEn ? 'Unknown location' : 'অজানা লোকেশন');
              return (
                <div className="fixed inset-0 z-[10000] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
                  <div className="w-full max-w-sm rounded-3xl bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 shadow-2xl overflow-hidden">
                    <div className="bg-[#0B532C] px-5 py-4 text-white flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                        <ShieldCheck className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-black leading-tight">
                          {isEn ? 'New Device Login Request' : 'নতুন ডিভাইস লগইন অনুমোদন'}
                        </h3>
                        <p className="text-[11px] text-emerald-100 mt-0.5 leading-snug">
                          {isEn
                            ? `Allow "${modelDisplay}" to log in from ${locDisplay}?`
                            : `আপনি কি এই ফোনটিকে (${modelDisplay}) ${locDisplay} লোকেশন থেকে লগইন করার অনুমতি দিতে চান?`}
                        </p>
                      </div>
                    </div>
                    <div className="p-5 space-y-3">
                      <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 divide-y divide-slate-200 dark:divide-slate-700 text-xs">
                        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-500 dark:text-slate-400">{isEn ? 'Phone Model' : 'ফোন মডেল'}</span>
                          <span className="font-black text-slate-900 dark:text-white text-right break-words">{modelDisplay}</span>
                        </div>
                        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-500 dark:text-slate-400">{isEn ? 'Device Name' : 'ডিভাইস'}</span>
                          <span className="font-bold text-slate-900 dark:text-white text-right break-words">{req.deviceName || '—'}</span>
                        </div>
                        <div className="px-3.5 py-2.5 flex items-start justify-between gap-2">
                          <span className="font-bold text-slate-500 dark:text-slate-400 shrink-0">{isEn ? 'Location' : 'লোকেশন'}</span>
                          <div className="text-right min-w-0">
                            <span className="font-bold text-slate-900 dark:text-white block break-words">{locDisplay}</span>
                            {reqHasCoords && (
                              <span className="text-[10px] font-mono text-emerald-700 dark:text-emerald-400 block mt-0.5">
                                {reqLat.toFixed(5)}, {reqLng.toFixed(5)} {req.isRealGPS ? '(GPS)' : ''}
                              </span>
                            )}
                            {reqMapUrl && (
                              <a
                                href={reqMapUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 mt-1 text-[10.5px] font-black text-teal-700 dark:text-teal-300 underline"
                              >
                                <span>{isEn ? 'View pinpoint on Google Maps' : 'গুগল ম্যাপে পিনপয়েন্ট দেখুন ↗'}</span>
                              </a>
                            )}
                          </div>
                        </div>
                        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-500 dark:text-slate-400">{isEn ? 'Time' : 'সময়'}</span>
                          <span className="font-bold text-slate-900 dark:text-white text-right">{req.loginTimeFormatted || 'এখন'}</span>
                        </div>
                      </div>
                      <p className="text-[11px] font-bold text-amber-800 dark:text-amber-300 leading-relaxed">
                        {isEn
                          ? 'Only approve if you recognize this phone & location. Maximum 5 simultaneous devices are allowed.'
                          : 'ফোন মডেল ও লোকেশন আপনার পরিচিত হলে তবেই অনুমতি দিন। সর্বোচ্চ ৫টি ফোনে একসাথে চালানো যাবে।'}
                      </p>
                      <div className="grid grid-cols-2 gap-2.5 pt-1">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRespondDeviceApproval(req.requestId, 'reject')}
                          className="py-3 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-black cursor-pointer disabled:opacity-60"
                        >
                          {isEn ? 'Decline' : 'বাতিল করুন'}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRespondDeviceApproval(req.requestId, 'approve')}
                          className="py-3 rounded-xl bg-[#0B532C] hover:bg-[#084223] text-white text-xs font-black cursor-pointer disabled:opacity-60 flex items-center justify-center gap-1.5"
                        >
                          {isBusy && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                          <span>{isEn ? 'Approve' : 'অনুমতি দিন'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
          </AnimatePresence>

          {foregroundNotification && (
            <Suspense fallback={null}>
              <NotificationBanner 
                notification={foregroundNotification} 
                onClose={() => setForegroundNotification(null)}
                onOpenTarget={(notif) => {
                  if (notif.adminTab) {
                    const target = { adminTab: notif.adminTab, notifId: notif.id };
                    storePendingAdminNavigation(target);
                    window.dispatchEvent(new CustomEvent('bnb_admin_navigate_tab', { detail: target }));
                    if (isAuthorizedAdminUser(currentUser) && getStoredAdminToken() && !isLocked) {
                      setAdminOpen(true);
                    }
                  }
                  if (notif.id && isAuthorizedAdminUser(currentUser)) {
                    void markAdminNotificationRead(notif.id, currentUser);
                  }
                  setForegroundNotification(null);
                }}
                onMarkRead={(notif) => {
                  if (notif.id && isAuthorizedAdminUser(currentUser)) {
                    void markAdminNotificationRead(notif.id, currentUser);
                  }
                  setForegroundNotification(null);
                }}
                onMute={(minutes) => {
                  setAdminNotificationMutedMinutes(minutes);
                  setForegroundNotification(null);
                }}
              />
            </Suspense>
          )}

          {/* Home Screen Double-Back Exit Toast (1-Second Window) */}
          <AnimatePresence>
            {showExitToast && (
              <motion.div
                initial={{ opacity: 0, y: 24, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 16, scale: 0.95 }}
                transition={{ duration: 0.16 }}
                className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[220] pointer-events-none px-4 w-full max-w-xs flex justify-center"
              >
                <div className="bg-slate-900/95 text-white border border-emerald-400/40 px-4 py-2.5 rounded-2xl shadow-2xl backdrop-blur-md text-center text-xs font-extrabold tracking-tight">
                  {appLanguage === 'en'
                    ? 'Press back again to exit the app'
                    : 'আপনি কি অ্যাপ থেকে বের হয়ে যেতে চান?'}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Root Exit Confirmation Modal */}
          {showExitConfirmModal && (
            <div className="fixed inset-0 z-[150] flex flex-col bg-slate-900/60 backdrop-blur-sm">
              <div className="h-10 shrink-0 bg-[#004a2c] w-full"></div>
              
              <motion.div
                initial={{ y: "100%" }}
                animate={{ y: 0 }}
                exit={{ y: "100%" }}
                transition={{ type: "spring", damping: 25, stiffness: 200 }}
                className="flex-1 bg-white rounded-t-[32px] flex flex-col overflow-hidden font-sans text-slate-800"
              >
                <div className="bg-[#004a2c] text-white p-5 flex justify-between items-center shrink-0">
                  <div className="flex items-center gap-2">
                    <span className="text-lg">📱</span>
                    <span className="font-bold text-sm text-white">অ্যাপ এক্সিট</span>
                  </div>
                  <button 
                    onClick={() => setShowExitConfirmModal(false)}
                    className="p-2 bg-white/10 hover:bg-white/20 rounded-full transition cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-8 text-center flex flex-col items-center justify-center">
                  <div className="w-20 h-20 mx-auto mb-6 rounded-3xl bg-emerald-50 text-emerald-600 border border-emerald-100 flex items-center justify-center text-4xl shadow-sm">
                    🚪
                  </div>
                  <h3 className="text-xl font-black text-slate-900 mb-2">
                    অ্যাপ থেকে বের হবেন?
                  </h3>
                  <p className="text-sm text-slate-600 font-bold leading-relaxed max-w-xs mx-auto mb-8">
                    {isAdminBuildVariant()
                      ? 'আপনি কি নিশ্চিত যে BNB এডমিন প্যানেল অ্যাপ থেকে বের হতে চান?'
                      : 'আপনি কি নিশ্চিত যে BNB Business Network Bangladesh অ্যাপ থেকে বের হতে চান?'}
                  </p>

                  <div className="w-full max-w-sm space-y-3.5">
                    <button
                      type="button"
                      onClick={() => {
                        setShowExitConfirmModal(false);
                        try {
                          CapApp.exitApp();
                        } catch (e) {
                          try {
                            if ((navigator as any).app && typeof (navigator as any).app.exitApp === 'function') {
                              (navigator as any).app.exitApp();
                            }
                          } catch (err) {}
                        }
                      }}
                      className="w-full py-4.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-2xl shadow-lg shadow-emerald-600/20 transition-all active:scale-95 cursor-pointer text-sm"
                    >
                      হ্যাঁ, অ্যাপ বন্ধ করুন
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowExitConfirmModal(false)}
                      className="w-full py-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-black rounded-2xl transition-colors cursor-pointer text-sm"
                    >
                      না, ফিরে যান
                    </button>
                  </div>
                </div>
              </motion.div>
            </div>
          )}

          {/* Online Payment Status Feedback Modal */}
          {paymentNotice && (
            <div className="fixed inset-0 z-[150] flex flex-col bg-slate-950/80 backdrop-blur-md">
              <div className="h-10 shrink-0 bg-[#004a2c] w-full"></div>
              
              <motion.div
                initial={{ y: "100%" }}
                animate={{ y: 0 }}
                exit={{ y: "100%" }}
                transition={{ type: "spring", damping: 25, stiffness: 200 }}
                className="flex-1 bg-white rounded-t-[32px] flex flex-col overflow-hidden font-sans text-slate-800"
              >
                <div className="bg-[#004a2c] text-white p-5 flex justify-between items-center shrink-0">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-5 h-5 text-emerald-400" />
                    <span className="font-bold text-sm text-white">পেমেন্ট স্ট্যাটাস</span>
                  </div>
                  <button 
                    onClick={() => {
                      setPaymentNotice(null);
                      setActiveTab('home');
                      setSelectedAction(null);
                      if (typeof window !== 'undefined') {
                        window.history.replaceState({ amb_root: true }, '', '/dashboard');
                      }
                    }}
                    className="p-2 bg-white/10 hover:bg-white/20 rounded-full transition cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-8 text-center flex flex-col items-center justify-center">
                  {paymentNotice.status === 'verifying' ? (
                    <>
                      <div className="relative w-20 h-20 mx-auto mb-6">
                        <div className="w-20 h-20 border-4 border-emerald-500/20 border-t-[#00a884] rounded-full animate-spin"></div>
                        <div className="absolute inset-0 flex items-center justify-center">
                          <ShieldCheck className="w-10 h-10 text-[#00a884] animate-pulse" />
                        </div>
                      </div>
                      <div>
                        <h3 className="text-xl font-black text-slate-900 mb-2">
                          পেমেন্ট যাচাই করা হচ্ছে...
                        </h3>
                        <p className="text-sm text-slate-600 font-bold leading-relaxed mb-8">
                          অনুগ্রহ করে অপেক্ষা করুন। সার্ভার থেকে পেমেন্ট তথ্য যাচাই করা হচ্ছে।
                        </p>
                      </div>

                      <div className="bg-emerald-50 border border-emerald-100 p-4 rounded-2xl flex flex-col items-center gap-2 w-full max-w-sm mb-6">
                        <div className="flex items-center gap-2 text-xs text-emerald-800 font-black uppercase tracking-wider">
                          <RefreshCw className="w-4 h-4 animate-spin text-[#00a884]" />
                          <span>সার্ভার কানেকশন চেক</span>
                        </div>
                        <span className="text-[10px] text-emerald-600 font-bold">চেক নম্বর: {paymentNotice.pollCount || 1}/40</span>
                      </div>

                      <div className="w-full max-w-sm">
                        <button
                          type="button"
                          onClick={() => {
                            setPaymentNotice(null);
                            setActiveTab('home');
                            setSelectedAction(null);
                            if (typeof window !== 'undefined') {
                              window.history.replaceState({ amb_root: true }, '', '/dashboard');
                            }
                          }}
                          className="w-full py-4.5 bg-slate-900 text-white font-black rounded-2xl shadow-lg transition-all active:scale-95 cursor-pointer text-sm flex items-center justify-center gap-2"
                        >
                          <Home className="w-4 h-4" />
                          ড্যাশবোর্ডে ফিরে যান
                        </button>
                      </div>
                    </>
                  ) : paymentNotice.status === 'success' ? (
                    <>
                      <div className="w-20 h-20 rounded-3xl bg-emerald-50 text-emerald-500 border border-emerald-100 mx-auto flex items-center justify-center text-4xl shadow-sm mb-6">
                        🎉
                      </div>
                      <div>
                        <h3 className="text-xl font-black text-slate-900 mb-2">
                          পেমেন্ট সফল হয়েছে!
                        </h3>
                        <p className="text-sm text-slate-600 font-bold leading-relaxed mb-8">
                          আপনার অনলাইন পেমেন্ট সফলভাবে ওয়ালেট ব্যালেন্সে যোগ করা হয়েছে।
                        </p>
                      </div>

                      <div className="w-full max-w-sm space-y-4 mb-8">
                        {paymentNotice.amount && (
                          <div className="bg-slate-50 border border-slate-100 p-5 rounded-2xl text-center">
                            <span className="text-[10px] text-slate-400 font-black uppercase tracking-widest block mb-1">জমা হওয়া পরিমাণ</span>
                            <span className="text-3xl font-mono font-black text-emerald-700">৳ {paymentNotice.amount.toLocaleString('bn-BD')} BDT</span>
                          </div>
                        )}

                        {paymentNotice.trxId && (
                          <div className="text-[11px] font-mono text-slate-500 bg-slate-50 border border-slate-100 p-3 rounded-xl break-all">
                            Transaction ID: <span className="text-slate-900 font-black">{paymentNotice.trxId}</span>
                          </div>
                        )}
                      </div>

                      <div className="w-full max-w-sm">
                        <button
                          type="button"
                          onClick={() => {
                            setPaymentNotice(null);
                            setActiveTab('home');
                            setSelectedAction(null);
                            syncFreshUserBalance();
                            if (typeof window !== 'undefined') {
                              window.history.replaceState({ amb_root: true }, '', '/dashboard');
                              window.dispatchEvent(new CustomEvent('bnb_reveal_dashboard_balance'));
                            }
                          }}
                          className="w-full py-4.5 bg-[#00a884] hover:bg-[#008f6f] text-white font-black rounded-2xl shadow-lg shadow-emerald-600/20 transition-all active:scale-95 cursor-pointer text-sm flex items-center justify-center gap-2"
                        >
                          <Home className="w-4 h-4" />
                          ঠিক আছে, ধন্যবাদ ✨
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="w-20 h-20 rounded-3xl bg-rose-50 text-rose-500 border border-rose-100 mx-auto flex items-center justify-center text-4xl shadow-sm mb-6">
                        {paymentNotice.status === 'cancelled' ? '⚠️' : '❌'}
                      </div>
                      <div>
                        <h3 className="text-xl font-black text-slate-900 mb-2">
                          {paymentNotice.status === 'cancelled' ? 'পেমেন্ট বাতিল হয়েছে' : 'পেমেন্ট ব্যর্থ হয়েছে'}
                        </h3>
                        <p className="text-sm text-slate-600 font-bold leading-relaxed mb-8">
                          {paymentNotice.error || (paymentNotice.status === 'cancelled' ? 'আপনি পেমেন্ট প্রক্রিয়াটি বাতিল করেছেন।' : 'লেনদেনটি সম্পন্ন হতে পারেনি।')}
                        </p>
                      </div>

                      <div className="w-full max-w-sm space-y-3.5">
                        <button
                          type="button"
                          onClick={() => {
                            setPaymentNotice(null);
                            setActiveTab('home');
                            setSelectedAction(null);
                            if (typeof window !== 'undefined') {
                              window.history.replaceState({ amb_root: true }, '', '/dashboard');
                            }
                          }}
                          className="w-full py-4.5 bg-slate-900 text-white font-black rounded-2xl shadow-lg transition-all active:scale-95 cursor-pointer text-sm flex items-center justify-center gap-2"
                        >
                          <Home className="w-4 h-4" />
                          ড্যাশবোর্ডে ফিরে যান
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPaymentNotice(null);
                            setActiveTab('add_money');
                            setSelectedAction(null);
                          }}
                          className="w-full py-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-black rounded-2xl transition-colors cursor-pointer text-sm"
                        >
                          পুনরায় চেষ্টা করুন
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </motion.div>
            </div>
          )}

          {/* Floating Payment Status Toast */}
          {paymentToast && (
            <div className="fixed top-5 left-1/2 -translate-x-1/2 z-[130] w-[92%] max-w-md animate-in fade-in slide-in-from-top-4 duration-300">
              <div className={`p-4 rounded-2xl shadow-2xl border flex items-center gap-3 backdrop-blur-md ${
                paymentToast.type === 'success' 
                  ? 'bg-emerald-950/95 border-emerald-500/50 text-white' 
                  : paymentToast.type === 'cancel'
                  ? 'bg-amber-950/95 border-amber-500/50 text-white'
                  : 'bg-rose-950/95 border-rose-500/50 text-white'
              }`}>
                <span className="text-2xl">
                  {paymentToast.type === 'success' ? '🎉' : paymentToast.type === 'cancel' ? '⚠️' : '❌'}
                </span>
                <div className="flex-1 text-xs sm:text-sm font-semibold leading-relaxed">
                  {paymentToast.message}
                </div>
                <button 
                  type="button" 
                  onClick={() => setPaymentToast(null)}
                  className="p-1 rounded-lg text-slate-400 hover:text-white transition cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

    </div>
  );
}

function AdminLoginView({ onAdminLoginSuccess }: { onAdminLoginSuccess: (user: User) => void }) {
  const [step, setStep] = useState<'enter-email' | 'enter-otp' | 'enter-pin'>('enter-email');
  const [email, setEmail] = useState(OFFICIAL_ADMIN_EMAIL);
  const [otpInput, setOtpInput] = useState('');
  const [verifiedOtpToken, setVerifiedOtpToken] = useState('');
  const [verifiedAdminUser, setVerifiedAdminUser] = useState<User | null>(null);
  const [hasAdminPin, setHasAdminPin] = useState(true);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [resendCountdown, setResendCountdown] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    if (step !== 'enter-otp' || resendCountdown <= 0) return;
    const timer = setInterval(() => {
      setResendCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [step, resendCountdown]);

  const dispatchAdminOtp = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!isOfficialAdminEmail(cleanEmail)) {
      setError('শুধুমাত্র অফিসিয়াল এডমিন জিমেইল (networkbangladeshbnbbusiness@gmail.com) দিয়েই প্রবেশ করা যাবে।');
      return;
    }

    setError('');
    setSuccess('');
    setLoading(true);
    try {
      await ensureAuth().catch(() => null);
      const res = await sendEmailOtpDirect({
        email: cleanEmail,
        otp: '',
        userName: 'Admin',
        reason: 'login'
      });
      if (res && res.success) {
        setOtpInput('');
        setVerifiedOtpToken('');
        setResendCountdown(45);
        setSuccess(`অফিসিয়াল এডমিন জিমেইলে (${cleanEmail}) ৬-সংখ্যার ওটিপি কোড পাঠানো হয়েছে।`);
        setStep('enter-otp');
      } else {
        setError(res?.error || 'ওটিপি পাঠাতে সমস্যা হয়েছে। আবার চেষ্টা করুন।');
      }
    } catch (err: any) {
      setError(err?.message || 'নেটওয়ার্ক ত্রুটি হয়েছে।');
    } finally {
      setLoading(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    await dispatchAdminOtp();
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    const cleanEmail = email.trim().toLowerCase();
    const cleanOtp = convertBengaliToEnglishDigits(otpInput).replace(/\D/g, '').trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setError('সঠিক ৬-সংখ্যার ওটিপি কোড দিন।');
      return;
    }
    setLoading(true);
    try {
      await ensureAuth().catch(() => null);
      const vRes = await verifyEmailOtpUniversal(cleanEmail, cleanOtp, 'login');
      if (vRes && vRes.verified) {
        setVerifiedOtpToken(vRes.otpVerificationToken || '');
        setVerifiedAdminUser(vRes.user ? ({ ...vRes.user, email: cleanEmail, role: 'admin' } as User) : null);
        const pinAlreadyExists = vRes.hasAdminPin !== false;
        setHasAdminPin(pinAlreadyExists);
        setPin('');
        setConfirmPin('');
        setSuccess(
          pinAlreadyExists
            ? 'ওটিপি সফলভাবে যাচাই হয়েছে। এখন ৪-সংখ্যার এডমিন সিকিউরিটি পিন দিন।'
            : 'ওটিপি সফলভাবে যাচাই হয়েছে। প্রথমবার এডমিন প্যানেলের জন্য ৪-সংখ্যার পিন সেট করুন।'
        );
        setStep('enter-pin');
      } else {
        setError(vRes?.error || 'ভুল বা মেয়াদোত্তীর্ণ ওটিপি। অনুগ্রহ করে আবার চেষ্টা করুন।');
      }
    } catch (err: any) {
      setError(err?.message || 'ওটিপি যাচাইকরণে ত্রুটি হয়েছে।');
    } finally {
      setLoading(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    const cleanPin = convertBengaliToEnglishDigits(pin).replace(/\D/g, '').trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      setError('৪-সংখ্যার এডমিন সিকিউরিটি পিন আবশ্যক।');
      return;
    }
    if (!hasAdminPin) {
      const cleanConfirm = convertBengaliToEnglishDigits(confirmPin).replace(/\D/g, '').trim();
      if (cleanConfirm !== cleanPin) {
        setError('দুইবার দেওয়া ৪-সংখ্যার পিন মিলছে না। একই পিন দিন।');
        return;
      }
    }

    setLoading(true);
    try {
      const authResult = await ensureAuth().catch(() => null);
      const cleanFbUid = auth.currentUser?.uid || authResult?.uid || '';

      let adminUsr: User | null = verifiedAdminUser;
      if (!adminUsr || !adminUsr.uid) {
        try {
          const uSnap = await getDocs(
            query(collection(db, 'users'), where('email', '==', OFFICIAL_ADMIN_EMAIL), limit(1))
          );
          if (!uSnap.empty) {
            adminUsr = { uid: uSnap.docs[0].id, ...uSnap.docs[0].data() } as User;
          }
        } catch {}
      }
      if (!adminUsr || !adminUsr.uid) {
        adminUsr = {
          uid: 'official_gmail_admin',
          name: 'Bangladesh BNB Administrator',
          email: OFFICIAL_ADMIN_EMAIL,
          phone: OFFICIAL_ADMIN_EMAIL,
          memberId: 'MAIN_ADMIN',
          role: 'admin',
          balance: 0,
          pin: '',
          savings: 0,
          dueLoan: 0,
          createdAt: new Date().toISOString()
        };
      }

      const devSummary = getAdminDeviceSummary();
      const deviceTelemetry = {
        device: {
          deviceId: getClientDeviceId(),
          deviceFingerprint: getDeviceFingerprint(),
          deviceName: devSummary.deviceInfo,
          phoneModel: devSummary.platform,
          platform: devSummary.platform
        }
      };

      const sRes = hasAdminPin
        ? await registerServerAdminSession(
            adminUsr,
            cleanPin,
            cleanFbUid,
            verifiedOtpToken,
            Boolean(verifiedOtpToken),
            deviceTelemetry
          )
        : await setupServerAdminPin(
            adminUsr,
            cleanPin,
            verifiedOtpToken,
            cleanFbUid,
            deviceTelemetry
          );

      if (sRes.success && sRes.adminToken) {
        sessionStorage.setItem('amb_session_unlocked', 'true');
        sessionStorage.setItem('amb_admin_active_view', 'true');
        const resolvedFinalUser: User = {
          ...(sRes.user || adminUsr),
          email: OFFICIAL_ADMIN_EMAIL,
          role: 'admin',
          ...(sRes.activeSessionToken
            ? { activeSessionToken: sRes.activeSessionToken, activeSessionCount: 1 }
            : {})
        };
        onAdminLoginSuccess(resolvedFinalUser);
      } else {
        if (sRes.error === 'invalid_or_expired_otp_token') {
          setVerifiedOtpToken('');
          setOtpInput('');
          setStep('enter-otp');
        }
        setError(sRes.message || 'ভুল ৪-সংখ্যার পিন অথবা সার্ভার সেশন ত্রুটি।');
      }
    } catch (err: any) {
      setError(err?.message || 'এডমিন লগইন করতে ব্যর্থ হয়েছে।');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#06822e] flex flex-col items-center justify-center p-4 text-slate-800 font-sans">
      <div className="w-full max-w-md bg-white rounded-3xl p-8 shadow-2xl space-y-6 border border-emerald-100">
        <div className="w-20 h-20 mx-auto rounded-3xl bg-emerald-50 border border-emerald-100 flex items-center justify-center shadow-inner">
          <ShieldAlert className="w-10 h-10 text-emerald-700" />
        </div>
        <div className="text-center space-y-1.5">
          <h1 className="text-xl font-black text-slate-900 tracking-tight">BNB Admin Control Panel</h1>
          <p className="text-xs font-bold text-emerald-700">অফিসিয়াল এডমিন প্যানেল সফটওয়্যার</p>
        </div>

        {error && (
          <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs font-bold text-red-800 text-center">
            {error}
          </div>
        )}
        {success && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs font-bold text-emerald-800 text-center">
            {success}
          </div>
        )}

        {step === 'enter-email' && (
          <form onSubmit={handleSendOtp} className="space-y-4">
            <div>
              <label className="block text-xs font-extrabold text-slate-700 mb-1.5">অফিসিয়াল এডমিন জিমেইল</label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-3.5 w-5 h-5 text-slate-400" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={OFFICIAL_ADMIN_EMAIL}
                  className="w-full pl-11 pr-4 py-3 bg-slate-50 border border-slate-300 rounded-xl text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
              <p className="text-[11px] text-slate-500 mt-1">শুধুমাত্র অফিসিয়াল এডমিন জিমেইলের জন্য সংরক্ষিত।</p>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#06822e] hover:bg-emerald-800 disabled:opacity-60 text-white font-black py-3.5 rounded-xl text-sm transition shadow-lg shadow-emerald-700/20 flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? <RefreshCw className="w-5 h-5 animate-spin" /> : <><span>ওটিপি কোড পাঠান</span><ArrowRight className="w-4 h-4" /></>}
            </button>
          </form>
        )}

        {step === 'enter-otp' && (
          <form onSubmit={handleVerifyOtp} className="space-y-4">
            <div>
              <label className="block text-xs font-extrabold text-slate-700 mb-1.5">৬-সংখ্যার ওটিপি কোড (OTP)</label>
              <div className="relative">
                <KeyRound className="absolute left-3.5 top-3.5 w-5 h-5 text-slate-400" />
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="যেমন: 123456"
                  value={otpInput}
                  onChange={(e) => setOtpInput(convertBengaliToEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 6))}
                  className="w-full pl-11 pr-4 py-3 bg-slate-50 border border-slate-300 rounded-xl text-base font-extrabold text-slate-900 tracking-widest text-center focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  autoFocus
                />
              </div>
              <div className="flex items-center justify-between mt-1.5">
                <p className="text-[11px] text-slate-500">জিমেইলে পাঠানো ৬ ডিজিটের ওটিপি দিন।</p>
                <button
                  type="button"
                  disabled={loading || resendCountdown > 0}
                  onClick={() => dispatchAdminOtp()}
                  className="text-[11px] font-extrabold text-emerald-700 hover:text-emerald-800 disabled:text-slate-400 cursor-pointer"
                >
                  {resendCountdown > 0 ? `পুনরায় পাঠান (${resendCountdown}s)` : 'ওটিপি পুনরায় পাঠান'}
                </button>
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setSuccess('');
                  setStep('enter-email');
                }}
                className="w-1/3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold py-3 rounded-xl text-xs transition cursor-pointer"
              >
                ফিরে যান
              </button>
              <button
                type="submit"
                disabled={loading}
                className="w-2/3 bg-[#06822e] hover:bg-emerald-800 disabled:opacity-60 text-white font-black py-3 rounded-xl text-xs transition flex items-center justify-center gap-2 cursor-pointer"
              >
                {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <><span>ওটিপি যাচাই করুন</span><ArrowRight className="w-4 h-4" /></>}
              </button>
            </div>
          </form>
        )}

        {step === 'enter-pin' && (
          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-extrabold text-slate-700 mb-1.5">
                {hasAdminPin ? '৪-সংখ্যার এডমিন সিকিউরিটি পিন (PIN)' : 'নতুন ৪-সংখ্যার এডমিন পিন সেট করুন'}
              </label>
              <div className="relative">
                <Lock className="absolute left-3.5 top-3.5 w-5 h-5 text-slate-400" />
                <input
                  type={showPin ? 'text' : 'password'}
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="••••"
                  value={pin}
                  onChange={(e) => setPin(convertBengaliToEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 4))}
                  className="w-full pl-11 pr-11 py-3 bg-slate-50 border border-slate-300 rounded-xl text-base font-extrabold text-slate-900 tracking-widest text-center focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => setShowPin((prev) => !prev)}
                  className="absolute right-3.5 top-3.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Toggle PIN visibility"
                >
                  {showPin ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
              {!hasAdminPin && (
                <div className="mt-3">
                  <label className="block text-xs font-extrabold text-slate-700 mb-1.5">পিন নিশ্চিত করুন</label>
                  <input
                    type={showPin ? 'text' : 'password'}
                    inputMode="numeric"
                    maxLength={4}
                    placeholder="••••"
                    value={confirmPin}
                    onChange={(e) => setConfirmPin(convertBengaliToEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 4))}
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-300 rounded-xl text-base font-extrabold text-slate-900 tracking-widest text-center focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              )}
              <p className="text-[11px] text-slate-500 mt-1">
                {hasAdminPin ? 'আপনার ৪-সংখ্যার মাস্টার পিন কোড দিন।' : 'এই ৪-সংখ্যার পিনটি ভবিষ্যতে এডমিন প্যানেল খোলার জন্য ব্যবহৃত হবে।'}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setSuccess('');
                  setStep('enter-otp');
                }}
                className="w-1/3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold py-3 rounded-xl text-xs transition cursor-pointer"
              >
                ফিরে যান
              </button>
              <button
                type="submit"
                disabled={loading}
                className="w-2/3 bg-[#06822e] hover:bg-emerald-800 disabled:opacity-60 text-white font-black py-3 rounded-xl text-xs transition flex items-center justify-center gap-2 cursor-pointer"
              >
                {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <><span>এডমিন প্যানেলে প্রবেশ করুন</span><ArrowRight className="w-4 h-4" /></>}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
