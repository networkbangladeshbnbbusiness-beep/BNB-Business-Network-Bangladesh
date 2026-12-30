import React, { useState, useEffect, useRef } from 'react';
import { db } from '../lib/firebase';
import { doc, getDoc, setDoc, updateDoc, getDocs, collection, query, where, addDoc, limit } from 'firebase/firestore';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { User, AppConfig, getEffectiveBalance } from '../types';
import { ShieldCheck, UserPlus, LogIn, Mail, KeyRound, Globe, Lock, ArrowRight, AlertTriangle, CheckCircle2, User as UserIcon, Sparkles, Moon, Sun, ArrowLeft, Eye, EyeOff, MapPin, HelpCircle, PhoneCall, MessageCircle, X, Copy, Check, ExternalLink, Clock, Search, Smartphone } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { BNBLogo } from './BNBLogo';
import { normalizeMemberId, normalizePhoneNumber, saveUserToLocalBackup, convertBengaliToEnglishDigits, getNextSequentialMemberId, getClientDeviceId, getDeviceFingerprint, findUserInFirestoreByPhone, hashPinClientAsync } from '../lib/memberUtils';
import ForgotPasswordModal from './ForgotPasswordModal';
import { sendEmailOtpDirect, verifyEmailOtpUniversal } from '../lib/emailOtpService';
import { apiUrl } from '../config/api';
import { captureMandatoryLoginGps, MandatoryGpsError, persistCurrentDeviceTelemetry } from '../lib/deviceSecurity';
import { App as CapApp } from '@capacitor/app';
const AgentScreen = React.lazy(() => import('./AgentScreen'));
import {
  checkLocationStatus,
  openDeviceLocationSettings,
  openAppLocationSettings,
  isAndroidNativeApp,
  getLocalizedLocationErrorMessage
} from '../lib/nativeLocation';
import { getStoredLanguage, setStoredLanguage } from '../lib/i18n';
import {
  isOfficialAdminEmail,
  isOfficialAdminUser,
  setStoredAdminToken,
  clearStoredAdminToken,
  registerServerAdminSession,
  setupServerAdminPin
} from '../lib/adminAccessControl';

interface LoginScreenProps {
  authUid?: string;
  onLoginSuccess: (user: User) => void;
  initialRegistering?: boolean;
  appConfig?: AppConfig | null;
  appLanguage?: string;
  onLanguageChange?: (lang: 'bn' | 'en') => void;
  darkMode?: boolean;
  onThemeToggle?: () => void;
  sessionInvalidatedNotice?: string;
}

export default function LoginScreen({
  authUid,
  onLoginSuccess,
  initialRegistering = false,
  appConfig,
  appLanguage = 'bn',
  onLanguageChange,
  darkMode = false,
  onThemeToggle,
  sessionInvalidatedNotice = ''
}: LoginScreenProps) {
  const [isRegistering, setIsRegistering] = useState(initialRegistering);
  const [step, setStep] = useState<'info' | 'verify-otp' | 'member-pin' | 'password-pin' | 'admin-pin' | 'register-details' | 'reset-two-step' | 'awaiting-primary-approval'>('info');
  const [loginMode, setLoginMode] = useState<'otp' | 'password'>(() =>
    appConfig?.memberLoginPolicy === 'otp' ? 'otp' : 'password'
  );
  const [checkingLoginMethod, setCheckingLoginMethod] = useState(false);
  const [effectiveLoginPolicy, setEffectiveLoginPolicy] = useState<'otp' | 'password' | 'both'>('both');
  const [allowOtpLogin, setAllowOtpLogin] = useState(true);
  const [allowPasswordLogin, setAllowPasswordLogin] = useState(true);
  const [accountHasPassword, setAccountHasPassword] = useState<boolean | null>(null);
  const manualPasswordOverrideRef = useRef<string>('');
  const manualOtpOverrideRef = useRef<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [gpsErrorCode, setGpsErrorCode] = useState<'GPS_DISABLED' | 'PERMISSION_DENIED' | 'PERMANENTLY_DENIED' | null>(null);
  const [successMessage, setSuccessMessage] = useState('');
  const [existingAccountConflict, setExistingAccountConflict] = useState<'email' | 'phone' | null>(null);

  // Member 2-Factor (Gmail OTP -> 4-digit PIN -> Mandatory GPS -> Optional 6+ char Two-Step) states
  const [memberPendingUser, setMemberPendingUser] = useState<User | null>(null);
  const [memberOtpToken, setMemberOtpToken] = useState('');
  const [memberPinInput, setMemberPinInput] = useState('');
  const [showMemberPin, setShowMemberPin] = useState(false);
  const [passwordPinInput, setPasswordPinInput] = useState('');
  const [showPasswordPin, setShowPasswordPin] = useState(false);
  const [regVerifiedOtpToken, setRegVerifiedOtpToken] = useState('');

  // Multi-device Primary Approval waiting states
  const [approvalRequestId, setApprovalRequestId] = useState('');
  const [approvalExpiresAt, setApprovalExpiresAt] = useState('');
  const [approvalDeviceSummary, setApprovalDeviceSummary] = useState('');
  const [approvalCountdownSecs, setApprovalCountdownSecs] = useState(0);
  const approvalEmailToSaveRef = useRef('');
  const approvalPinToSaveRef = useRef('');
  const approvalTelemetryRef = useRef<Awaited<ReturnType<typeof captureMandatoryLoginGps>> | null>(null);

  // Flexible 8+ Character Two-Step Password Direct Login & Reset states
  const [twoStepPasswordLogin, setTwoStepPasswordLogin] = useState('');
  const [showPasswordLogin, setShowPasswordLogin] = useState(false);
  const [rememberEmail, setRememberEmail] = useState(true);
  const [resetTwoStepStage, setResetTwoStepStage] = useState<'send' | 'verify' | 'set_new'>('send');
  const [resetTwoStepEmail, setResetTwoStepEmail] = useState('');
  const [resetTwoStepOtp, setResetTwoStepOtp] = useState('');
  const [resetTwoStepToken, setResetTwoStepToken] = useState('');
  const [resetTwoStepNewPass, setResetTwoStepNewPass] = useState('');
  const [resetTwoStepConfirmPass, setResetTwoStepConfirmPass] = useState('');
  const [showResetTwoStepPass, setShowResetTwoStepPass] = useState(false);

  // Backend-enforced OTP rate limit countdown (persists across refreshes)
  const [otpNextAllowedAt, setOtpNextAllowedAt] = useState<number>(0);
  const [otpCooldownSecs, setOtpCooldownSecs] = useState<number>(0);
  const [otpFreeRemaining, setOtpFreeRemaining] = useState<number>(2);

  // Quick Services modals (Agent Locations & Helpline before login)
  const [showAgentLocationsModal, setShowAgentLocationsModal] = useState(false);
  const [showHelplineModal, setShowHelplineModal] = useState(false);
  const [extrasLoaded, setExtrasLoaded] = useState(false);
  const [extrasLoading, setExtrasLoading] = useState(false);
  const [publicAgents, setPublicAgents] = useState<Array<{
    id: string;
    name: string;
    area: string;
    district: string;
    address: string;
    phone: string;
    latitude: number | null;
    longitude: number | null;
    isOnline: boolean;
  }>>([]);
  const [publicHelpline, setPublicHelpline] = useState<{
    phone: string;
    facebook: string;
    notice: string;
  }>({
    phone: appConfig?.telecomHelplinePhone || appConfig?.supportPhone || '01865911728',
    facebook: appConfig?.telecomHelplineFacebook || '',
    notice: appConfig?.telecomHelplineNotice || ''
  });
  const [agentSearchQuery, setAgentSearchQuery] = useState('');
  const [copiedHelplinePhone, setCopiedHelplinePhone] = useState(false);

  // Main Admin 2-Factor (Gmail OTP -> 4-digit PIN) transient in-memory states
  const [adminPendingUser, setAdminPendingUser] = useState<User | null>(null);
  const [adminOtpToken, setAdminOtpToken] = useState('');
  const [adminHasPinSet, setAdminHasPinSet] = useState(true);
  const [adminPinInput, setAdminPinInput] = useState('');
  const [adminPinConfirmInput, setAdminPinConfirmInput] = useState('');
  const [showAdminPin, setShowAdminPin] = useState(false);

  // Form states: Saved Gmail auto-fills (masked) ONLY on Login tab; Registration tab Gmail always starts empty!
  const [email, setEmail] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('amb_saved_login_email') || '';
    }
    return '';
  });
  const [hasSavedEmailLock, setHasSavedEmailLock] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const saved = (localStorage.getItem('amb_saved_login_email') || '').trim();
      return Boolean(saved && saved.includes('@'));
    }
    return false;
  });
  const [regEmail, setRegEmail] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [showPinRecoverySheet, setShowPinRecoverySheet] = useState(false);
  const [sentOtpCode, setSentOtpCode] = useState(() => {
    if (typeof window !== 'undefined') {
      return sessionStorage.getItem('bnb_pending_otp_code') || localStorage.getItem('bnb_pending_otp_code') || '';
    }
    return '';
  });
  const [foundUser, setFoundUser] = useState<User | null>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = sessionStorage.getItem('bnb_pending_otp_user') || localStorage.getItem('bnb_pending_otp_user');
        return saved ? JSON.parse(saved) : null;
      } catch (e) {
        return null;
      }
    }
    return null;
  });
  const [deliveryInfo, setDeliveryInfo] = useState<{
    deliveredTo?: string;
    isOwnerFallback?: boolean;
    channel?: 'phone' | 'email';
    targetPhone?: string;
    targetEmail?: string;
  } | null>(null);

  // Registration states
  const [regName, setRegName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regPin, setRegPin] = useState('');

  // Synchronized Language & Theme states (works both controlled via props and standalone)
  const [currentLang, setCurrentLang] = useState<'bn' | 'en'>(() => {
    if (appLanguage === 'en' || appLanguage === 'bn') return appLanguage;
    return getStoredLanguage();
  });

  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof darkMode === 'boolean') return darkMode;
    if (typeof window !== 'undefined') {
      return localStorage.getItem('amb_dark_mode') === 'true';
    }
    return false;
  });

  useEffect(() => {
    if (appLanguage === 'en' || appLanguage === 'bn') {
      setCurrentLang(appLanguage);
    }
  }, [appLanguage]);

  useEffect(() => {
    if (typeof darkMode === 'boolean') {
      setIsDark(darkMode);
    }
  }, [darkMode]);

  const isBn = currentLang === 'bn';

  const maskLoginEmailDisplay = (raw: string): string => {
    const clean = String(raw || '').trim();
    const parts = clean.split('@');
    if (parts.length !== 2) return clean;
    const [local, domain] = parts;
    if (local.length <= 3) {
      return `${local.slice(0, 1)}•••@${domain}`;
    }
    return `${local.slice(0, 2)}••••${local.slice(-2)}@${domain}`;
  };

  // Auto-fill saved password safely from browser/OS Credential Manager (never plaintext in localStorage)
  useEffect(() => {
    if (typeof window === 'undefined' || isRegistering || step !== 'info') return;
    const saved = (localStorage.getItem('amb_saved_login_email') || '').trim().toLowerCase();
    if (!saved || !saved.includes('@')) return;
    let cancelled = false;
    try {
      if (navigator.credentials?.get) {
        (navigator.credentials as any)
          .get({ password: true, mediation: 'optional' })
          .then((cred: any) => {
            if (cancelled || !cred || !cred.password) return;
            const credId = String(cred.id || '').trim().toLowerCase();
            if (!credId || credId === saved) {
              setTwoStepPasswordLogin((prev) => prev || String(cred.password));
            }
          })
          .catch(() => {});
      }
    } catch {
      // Browser does not support Credential Management API
    }
    return () => {
      cancelled = true;
    };
  }, [isRegistering, step]);

  const localizeErrorText = (rawError: string | undefined, fallbackBn: string, fallbackEn: string): string => {
    if (!rawError) return isBn ? fallbackBn : fallbackEn;
    const lower = rawError.toLowerCase();
    if (lower.includes('api route not found') || lower.includes('route_not_found') || lower.includes('cannot post')) {
      return isBn ? fallbackBn : fallbackEn;
    }
    if (lower.includes('already') || lower.includes('exists') || rawError.includes('ইতিপূর্বে') || rawError.includes('আগেই')) {
      if (lower.includes('phone') || lower.includes('mobile') || rawError.includes('মোবাইল') || rawError.includes('ফোন')) {
        return isBn
          ? 'এই মোবাইল নম্বর দিয়ে আগেই অ্যাকাউন্ট খোলা হয়েছে। অনুগ্রহ করে লগইন করুন।'
          : 'An account has already been opened with this mobile number. Please log in.';
      }
      return isBn
        ? 'এই ইমেইল দিয়ে আগেই অ্যাকাউন্ট খোলা হয়েছে। অনুগ্রহ করে লগইন করুন।'
        : 'An account has already been opened with this email. Please log in.';
    }
    if (lower.includes('not found') || lower.includes('no account') || rawError.includes('পাওয়া যায়নি') || rawError.includes('পাওয়া যায়নি')) {
      return isBn
        ? 'এই ইমেইলে কোনো অ্যাকাউন্ট পাওয়া যায়নি। নতুন অ্যাকাউন্ট খুলতে অনুগ্রহ করে নিবন্ধন করুন।'
        : 'No account found with this email. Please sign up to create a new account.';
    }
    if (lower.includes('expired') || rawError.includes('মেয়াদ') || rawError.includes('মেয়াদ')) {
      return isBn
        ? 'ওটিপি কোডের মেয়াদ শেষ হয়ে গেছে। অনুগ্রহ করে পুনরায় ওটিপি পাঠান।'
        : 'The OTP code has expired. Please request a new OTP.';
    }
    if (lower.includes('invalid') || lower.includes('incorrect') || lower.includes('wrong') || rawError.includes('সঠিক নয়') || rawError.includes('সঠিক নয়') || rawError.includes('ভুল')) {
      return isBn
        ? 'প্রদত্ত ওটিপি কোডটি সঠিক নয়। অনুগ্রহ করে সঠিক ৬ সংখ্যার কোড দিন।'
        : 'Incorrect OTP code. Please enter the valid 6-digit code.';
    }
    if (lower.includes('too many') || lower.includes('rate') || rawError.includes('অতিরিক্ত')) {
      return isBn
        ? 'অতিরিক্তবার চেষ্টা করা হয়েছে। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।'
        : 'Too many attempts. Please wait a moment and try again.';
    }
    if (isBn && /[a-zA-Z]{3,}/.test(rawError)) {
      return fallbackBn;
    }
    if (!isBn && /[\u0980-\u09FF]/.test(rawError)) {
      return fallbackEn;
    }
    return rawError;
  };

  const handleToggleLanguage = () => {
    const nextLang: 'bn' | 'en' = isBn ? 'en' : 'bn';
    setCurrentLang(nextLang);
    setError('');
    setExistingAccountConflict(null);
    setStoredLanguage(nextLang);
    if (onLanguageChange) {
      onLanguageChange(nextLang);
    }
  };

  const handleToggleTheme = () => {
    const nextDark = !isDark;
    setIsDark(nextDark);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('amb_dark_mode', String(nextDark));
        if (nextDark) {
          document.documentElement.classList.add('dark');
        } else {
          document.documentElement.classList.remove('dark');
        }
      } catch (e) {}
    }
    if (onThemeToggle) {
      onThemeToggle();
    }
  };

  // Predictive in-memory cache so user lookup completes BEFORE the user even clicks "Send OTP"
  const prefetchedUsersRef = useRef<Map<string, User>>(new Map());
  const inflightLookupRef = useRef<Map<string, Promise<User | null>>>(new Map());

  const cacheLocatedUser = (cleanEmail: string, u: User) => {
    prefetchedUsersRef.current.set(cleanEmail, u);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(`amb_fast_email_${cleanEmail}`, JSON.stringify(u));
      } catch (e) {}
    }
  };

  // Authoritative server lookup helper (exact email -> lowercase -> uid_mappings) with direct Firestore fallback
  const fetchUserFast = async (rawInput: string, silent = false): Promise<User | null> => {
    const trimmedInput = rawInput.trim();
    if (!trimmedInput || !trimmedInput.includes('@')) return null;
    const cleanInput = trimmedInput.toLowerCase();

    // 1. Instant in-memory prefetch cache hit (current page load only)
    const memCached = prefetchedUsersRef.current.get(cleanInput);
    if (memCached) return memCached;

    // Reuse inflight promise if already pre-fetching while user was typing
    const existingPromise = inflightLookupRef.current.get(cleanInput);
    if (existingPromise) return existingPromise;

    const lookupPromise = (async (): Promise<User | null> => {
      const requestUrl = apiUrl('/api/auth/locate-user');
      let serverRespondedAuthoritatively = false;
      try {
        const res = await fetch(requestUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // Pass trimmedInput (preserving case) so server checks exact stored email first, then lowercase, then uid_mappings
          body: JSON.stringify({ query: trimmedInput })
        });
        const status = res.status;
        const contentType = res.headers.get('content-type') || '';
        let data: any = {};
        if (contentType.includes('application/json')) {
          data = await res.json().catch(() => ({}));
        }
        if (res.ok && data.found && data.user) {
          if (import.meta.env.DEV && !silent) {
            console.debug('[Auth] Located user:', { status });
          }
          const located = data.user as User;
          cacheLocatedUser(cleanInput, located);
          return located;
        }
        if (res.ok && data.found === false) {
          serverRespondedAuthoritatively = true;
        }
      } catch (e) {
        if (import.meta.env.DEV && !silent) {
          console.debug('[Auth] Lookup error:', e);
        }
      }

      // Direct Firestore lookup fallback (if server returned 404/500 or user has legacy uppercase email)
      try {
        const pickRichestUser = (docs: any[]): User | null => {
          const valid = docs
            .filter(d => {
              const data = d.data?.() || {};
              return !data.isArchivedDuplicate && data.status !== 'archived_duplicate' && !data.deleted && !data.isDeleted;
            })
            .map(d => {
              const data = d.data() as User;
              const effBal = getEffectiveBalance(data);
              return { ...data, uid: d.id, balance: effBal, mainBalance: effBal };
            });
          if (valid.length === 0) return null;
          valid.sort((a, b) => {
            const score = (u: User) => {
              const bal = getEffectiveBalance(u);
              const sav = Number(u.savings ?? u.dpsBalance ?? 0) || 0;
              const hasMid = Boolean(u.memberId && String(u.memberId).startsWith('BNB') && u.memberId !== 'BNB000000' && u.memberId !== 'BNB00000000');
              return (bal + sav) * 100000 + (hasMid ? 10000 : 0) + ((u as any).pinHash || u.pin ? 100 : 0);
            };
            return score(b) - score(a);
          });
          return valid[0];
        };

        const exactSnap = await getDocs(query(collection(db, 'users'), where('email', '==', trimmedInput), limit(10)));
        const bestExact = pickRichestUser(exactSnap.docs);
        if (bestExact) {
          cacheLocatedUser(cleanInput, bestExact);
          return bestExact;
        }

        if (trimmedInput !== cleanInput) {
          const lowerSnap = await getDocs(query(collection(db, 'users'), where('email', '==', cleanInput), limit(10)));
          const bestLower = pickRichestUser(lowerSnap.docs);
          if (bestLower) {
            cacheLocatedUser(cleanInput, bestLower);
            return bestLower;
          }
        }

        if (!serverRespondedAuthoritatively) {
          const mapSnap = await getDocs(query(collection(db, 'uid_mappings'), where('email', '==', cleanInput), limit(5)));
          if (!mapSnap.empty) {
            const mapData = mapSnap.docs[0].data();
            const primaryUid = mapData?.primary_uid || mapData?.primaryUid;
            if (primaryUid) {
              const pDoc = await getDoc(doc(db, 'users', String(primaryUid)));
              if (pDoc.exists() && !pDoc.data()?.isArchivedDuplicate && pDoc.data()?.status !== 'archived_duplicate') {
                const pData = pDoc.data() as User;
                const effBal = getEffectiveBalance(pData);
                const located = { ...pData, uid: pDoc.id, balance: effBal, mainBalance: effBal };
                cacheLocatedUser(cleanInput, located);
                return located;
              }
            }
          }
        }
      } catch (fsErr) {}

      return null;
    })();

    inflightLookupRef.current.set(cleanInput, lookupPromise);
    try {
      return await lookupPromise;
    } finally {
      inflightLookupRef.current.delete(cleanInput);
    }
  };

  // Predictive pre-fetching + backend OTP cooldown status sync
  const fetchOtpRateStatus = async (candidateEmail: string) => {
    const clean = candidateEmail.trim().toLowerCase();
    if (!clean || !clean.includes('@') || !clean.includes('.')) {
      setOtpNextAllowedAt(0);
      setOtpCooldownSecs(0);
      setOtpFreeRemaining(2);
      return;
    }
    try {
      const resp = await fetch(apiUrl(`/api/auth/otp-status?email=${encodeURIComponent(clean)}`));
      const data = await resp.json().catch(() => null);
      if (resp.ok && data?.success) {
        setOtpFreeRemaining(typeof data.freeSendsRemaining === 'number' ? data.freeSendsRemaining : 2);
        const nextAt = Number(data.nextAllowedAt) || 0;
        if (data.rateLimited && nextAt > Date.now()) {
          setOtpNextAllowedAt(nextAt);
          setOtpCooldownSecs(Math.max(1, Math.ceil((nextAt - Date.now()) / 1000)));
        } else {
          setOtpNextAllowedAt(0);
          setOtpCooldownSecs(0);
        }
      }
    } catch {
      // ignore transient check failure
    }
  };

  useEffect(() => {
    if (!otpNextAllowedAt || otpNextAllowedAt <= Date.now()) {
      setOtpCooldownSecs(0);
      return;
    }
    const tick = () => {
      const left = Math.max(0, Math.ceil((otpNextAllowedAt - Date.now()) / 1000));
      setOtpCooldownSecs(left);
      if (left <= 0) {
        setOtpNextAllowedAt(0);
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [otpNextAllowedAt]);

  const formatCountdown = (secs: number): string => {
    const total = Math.max(0, secs);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const rem = total % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    if (hrs > 0) return `${hrs}:${pad(mins)}:${pad(rem)}`;
    return `${pad(mins)}:${pad(rem)}`;
  };

  const applyRateLimitMeta = (meta?: { rateLimited?: boolean; nextAllowedAt?: number; retryAfterSeconds?: number; freeSendsRemaining?: number }) => {
    if (!meta) return;
    if (typeof meta.freeSendsRemaining === 'number') {
      setOtpFreeRemaining(meta.freeSendsRemaining);
    }
    const nextAt = Number(meta.nextAllowedAt) || (meta.retryAfterSeconds ? Date.now() + meta.retryAfterSeconds * 1000 : 0);
    if (meta.rateLimited && nextAt > Date.now()) {
      setOtpNextAllowedAt(nextAt);
      setOtpCooldownSecs(Math.max(1, Math.ceil((nextAt - Date.now()) / 1000)));
    }
  };

  const loadLoginExtras = async () => {
    if (extrasLoading) return;
    setExtrasLoading(true);
    try {
      const res = await fetch(apiUrl('/api/public/login-extras'));
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        if (Array.isArray(data.agents)) setPublicAgents(data.agents);
        if (data.helpline) setPublicHelpline(data.helpline);
        setExtrasLoaded(true);
      }
    } catch {
      // keep appConfig fallback
    } finally {
      setExtrasLoading(false);
    }
  };

  interface LoginMethodCheckResult {
    policy: 'otp' | 'password' | 'both';
    mode: 'otp' | 'password_pin';
    allowOtp: boolean;
    allowPassword: boolean;
    hasPassword: boolean;
  }

  const checkServerLoginMethod = async (rawEmail: string): Promise<LoginMethodCheckResult> => {
    const clean = rawEmail.trim().toLowerCase();
    if (isOfficialAdminEmail(clean)) {
      return { policy: 'otp', mode: 'otp', allowOtp: true, allowPassword: false, hasPassword: false };
    }
    const defaultPolicy: 'otp' | 'password' | 'both' =
      appConfig?.memberLoginPolicy === 'otp' || appConfig?.memberLoginPolicy === 'password'
        ? appConfig.memberLoginPolicy
        : 'both';
    if (!clean || !clean.includes('@') || !clean.includes('.')) {
      return {
        policy: defaultPolicy,
        mode: defaultPolicy === 'password' ? 'password_pin' : 'otp',
        allowOtp: defaultPolicy !== 'password',
        allowPassword: defaultPolicy !== 'otp',
        hasPassword: false
      };
    }
    try {
      const resp = await fetch(apiUrl('/api/auth/check-login-method'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: clean })
      });
      const data = await resp.json().catch(() => null);
      if (resp.ok && data?.success) {
        const p: 'otp' | 'password' | 'both' =
          data.policy === 'otp' || data.policy === 'password' || data.policy === 'both'
            ? data.policy
            : defaultPolicy;
        return {
          policy: p,
          mode: data.mode === 'password_pin' ? 'password_pin' : 'otp',
          allowOtp: typeof data.allowOtp === 'boolean' ? data.allowOtp : p !== 'password',
          allowPassword: typeof data.allowPassword === 'boolean' ? data.allowPassword : p !== 'otp',
          hasPassword: Boolean(data.hasPassword)
        };
      }
    } catch {
      // keep safe fallback
    }
    return {
      policy: defaultPolicy,
      mode: defaultPolicy === 'password' ? 'password_pin' : 'otp',
      allowOtp: defaultPolicy !== 'password',
      allowPassword: defaultPolicy !== 'otp',
      hasPassword: false
    };
  };

  useEffect(() => {
    const candidate = (isRegistering ? regEmail : (step === 'reset-two-step' ? resetTwoStepEmail : email)).trim();
    if (candidate.length >= 6 && candidate.includes('@') && candidate.includes('.')) {
      let cancelled = false;
      const timer = setTimeout(() => {
        if (!isRegistering && step === 'info') {
          const lower = candidate.toLowerCase();
          if (isOfficialAdminEmail(lower)) {
            manualPasswordOverrideRef.current = '';
            manualOtpOverrideRef.current = '';
            setEffectiveLoginPolicy('otp');
            setAllowOtpLogin(true);
            setAllowPasswordLogin(false);
            setLoginMode('otp');
          } else {
            setCheckingLoginMethod(true);
            checkServerLoginMethod(lower)
              .then((res) => {
                if (cancelled) return;
                setEffectiveLoginPolicy(res.policy);
                setAllowOtpLogin(res.allowOtp);
                setAllowPasswordLogin(res.allowPassword);
                setAccountHasPassword(res.hasPassword);
                if (res.policy === 'otp') {
                  manualPasswordOverrideRef.current = '';
                  setLoginMode('otp');
                } else if (manualOtpOverrideRef.current === lower && res.allowOtp) {
                  setLoginMode('otp');
                } else {
                  setLoginMode('password');
                }
              })
              .finally(() => {
                if (!cancelled) setCheckingLoginMethod(false);
              });
          }
          fetchUserFast(candidate, true).catch(() => {});
        }
        fetchOtpRateStatus(candidate).catch(() => {});
      }, 260);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    } else if (!isRegistering && step === 'info' && !candidate) {
      manualPasswordOverrideRef.current = '';
      manualOtpOverrideRef.current = '';
      const defP: 'otp' | 'password' | 'both' =
        appConfig?.memberLoginPolicy === 'otp' || appConfig?.memberLoginPolicy === 'password'
          ? appConfig.memberLoginPolicy
          : 'both';
      setEffectiveLoginPolicy(defP);
      setAllowOtpLogin(defP !== 'password');
      setAllowPasswordLogin(defP !== 'otp');
      setAccountHasPassword(null);
      setLoginMode(defP === 'otp' ? 'otp' : 'password');
    }
  }, [email, regEmail, resetTwoStepEmail, isRegistering, step, appConfig?.memberLoginPolicy]);

  // Helper to locate user via server-side endpoint (exact email -> lowercase -> uid_mappings)
  const locateUser = async (rawInput: string): Promise<User | null> => {
    const trimmedInput = rawInput.trim();
    if (!trimmedInput) return null;

    // Strict Rule: BNB member codes or non-email queries are directly forbidden
    if (!trimmedInput.includes('@') && (trimmedInput.toUpperCase().includes('BNB') || /^\d+$/.test(trimmedInput))) {
      setError(
        isBn
          ? 'মেম্বার আইডি বা অ্যাকাউন্ট নম্বর দিয়ে লগইন করা সম্পূর্ণ নিষিদ্ধ! শুধুমাত্র আপনার নিবন্ধিত বৈধ ইমেইলের মাধ্যমে লগইন করুন।'
          : 'Logging in with a member ID or account number is strictly prohibited! Please log in using your registered valid email only.'
      );
      return null;
    }

    if (!trimmedInput.includes('@')) {
      setError(
        isBn
          ? 'অনুগ্রহ করে আপনার সঠিক নিবন্ধিত ইমেইল ঠিকানা প্রদান করুন।'
          : 'Please enter your valid registered email address.'
      );
      return null;
    }

    return await fetchUserFast(trimmedInput, false);
  };

  // Handle Send OTP for Login (Works for ANY registered email; never creates an account)
  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setExistingAccountConflict(null);
    setSuccessMessage('');
    const rawInput = email.trim();
    if (!rawInput) {
      setError(
        isBn
          ? 'অনুগ্রহ করে আপনার নিবন্ধিত ইমেইল ঠিকানা প্রদান করুন।'
          : 'Please enter your registered email address.'
      );
      return;
    }

    // Strict Rule: BNB member codes or numeric IDs are forbidden
    if (!rawInput.includes('@') && (rawInput.toUpperCase().includes('BNB') || /^\d+$/.test(rawInput))) {
      setError(
        isBn
          ? 'মেম্বার আইডি বা অ্যাকাউন্ট নম্বর দিয়ে লগইন করা সম্পূর্ণ নিষিদ্ধ! শুধুমাত্র আপনার নিবন্ধিত বৈধ ইমেইল ঠিকানার মাধ্যমে লগইন করুন।'
          : 'Logging in with a member ID or account number is strictly prohibited! Please log in using your registered valid email address only.'
      );
      return;
    }

    if (!rawInput.includes('@') || !rawInput.includes('.')) {
      setError(
        isBn
          ? 'অনুগ্রহ করে আপনার সঠিক নিবন্ধিত ইমেইল ঠিকানা প্রদান করুন।'
          : 'Please enter your valid registered email address.'
      );
      return;
    }

    setLoading(true);

    try {
      // Honor Admin login policy & save OTP cost when appropriate.
      if (!isRegistering && step === 'info' && !isOfficialAdminEmail(rawInput.toLowerCase())) {
        const lower = rawInput.toLowerCase();
        const checkRes = await checkServerLoginMethod(lower);
        setEffectiveLoginPolicy(checkRes.policy);
        setAllowOtpLogin(checkRes.allowOtp);
        setAllowPasswordLogin(checkRes.allowPassword);
        setAccountHasPassword(checkRes.hasPassword);
        if (!checkRes.allowOtp) {
          setLoginMode('password');
          setError(
            isBn
              ? 'এডমিন প্যানেল থেকে এই অ্যাকাউন্টের জন্য শুধু পাসওয়ার্ড লগইন চালু আছে। পাসওয়ার্ড ও পিন দিয়ে লগইন করুন।'
              : 'Password login is required for this account by Admin policy.'
          );
          return;
        }
        if (checkRes.policy === 'both' && checkRes.mode === 'password_pin' && manualOtpOverrideRef.current !== lower) {
          setLoginMode('password');
          setError('');
          setSuccessMessage('');
          return;
        }
      }

      const targetUser = await locateUser(rawInput);
      if (!targetUser) {
        setError(
          isBn
            ? 'এই ইমেইলে কোনো অ্যাকাউন্ট পাওয়া যায়নি। নতুন অ্যাকাউন্ট খুলতে অনুগ্রহ করে নিবন্ধন করুন।'
            : 'No account found with this email. Please sign up to create a new account.'
        );
        return;
      }

      setFoundUser(targetUser);

      const userDisplayName = targetUser.name || (isBn ? 'সম্মানিত সদস্য' : 'Respected Member');
      const userPhone = targetUser.phone || '';
      const userEmail = targetUser.email
        ? targetUser.email.trim().toLowerCase()
        : (targetUser.phone && targetUser.phone.includes('@') ? targetUser.phone.trim().toLowerCase() : rawInput.toLowerCase());

      if (!userEmail || !userEmail.includes('@')) {
        setError(
          isBn
            ? 'এই অ্যাকাউন্টের সাথে কোনো বৈধ ইমেইল যুক্ত নেই। সুরক্ষার স্বার্থে শুধুমাত্র নিবন্ধিত ইমেইলের মাধ্যমেই ওটিপি ভেরিফিকেশন করে লগইন করা সম্ভব।'
            : 'No valid email is linked to this account. For security reasons, login is only possible via OTP verification sent to a registered email.'
        );
        return;
      }

      const targetEmail = userEmail;

      // Format phone for Bangladesh or international standards
      let formattedPhone = '';
      if (userPhone) {
        let rawDigits = convertBengaliToEnglishDigits(userPhone).replace(/\D/g, '');
        if (rawDigits.length === 11 && rawDigits.startsWith('0')) {
          formattedPhone = `+88${rawDigits}`;
        } else if (rawDigits.length === 10) {
          formattedPhone = `+880${rawDigits}`;
        } else if (rawDigits.startsWith('880')) {
          formattedPhone = `+${rawDigits}`;
        } else if (rawDigits.startsWith('+')) {
          formattedPhone = rawDigits;
        } else if (rawDigits) {
          formattedPhone = `+88${rawDigits}`;
        }
      }

      setSentOtpCode('');
      setFoundUser(targetUser);

      // Persist pending user info (NEVER persist OTP code client-side)
      if (typeof window !== 'undefined') {
        sessionStorage.removeItem('bnb_pending_otp_code');
        localStorage.removeItem('bnb_pending_otp_code');
        sessionStorage.setItem('bnb_pending_otp_user', JSON.stringify(targetUser));
        localStorage.setItem('bnb_pending_otp_user', JSON.stringify(targetUser));
        if (rememberEmail) {
          localStorage.setItem('amb_saved_login_email', rawInput);
        } else {
          localStorage.removeItem('amb_saved_login_email');
        }
      }

      // Mask email for privacy display
      const maskEmail = (em: string) => {
        const parts = em.split('@');
        if (parts.length !== 2) return em;
        const namePart = parts[0];
        const masked = namePart.length > 2 ? `${namePart.slice(0, 2)}••••${namePart.slice(-1)}` : `${namePart}•`;
        return `${masked}@${parts[1]}`;
      };
      const displayEmail = maskEmail(targetEmail);

      // Dispatch server-generated 6-digit Email OTP to any registered email
      const otpDispatch = await sendEmailOtpDirect({
        email: targetEmail,
        otp: '',
        userName: userDisplayName,
        phone: formattedPhone || userPhone,
        memberId: targetUser.memberId || rawInput,
        userId: targetUser.uid,
        reason: 'login'
      });

      applyRateLimitMeta(otpDispatch);

      if (!otpDispatch.success) {
        if (otpDispatch.rateLimited) {
          setError(
            otpDispatch.error ||
              (isBn
                ? 'ওটিপি পাঠানোর সময়সীমা চলছে। অনুগ্রহ করে অপেক্ষা করুন অথবা পাসওয়ার্ড দিয়ে লগইন করুন।'
                : 'OTP cooldown active. Please wait for the countdown or sign in with your password.')
          );
          return;
        }
        setError(
          localizeErrorText(
            otpDispatch.error,
            'ওটিপি পাঠাতে সমস্যা হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।',
            'Failed to send OTP. Please try again.'
          )
        );
        return;
      }

      setDeliveryInfo({
        deliveredTo: displayEmail,
        channel: 'email',
        targetPhone: formattedPhone,
        targetEmail: targetEmail
      });

      setSuccessMessage(
        isBn
          ? `আপনার নিবন্ধিত ইমেইলে (${displayEmail}) ৬ সংখ্যার ভেরিফিকেশন ওটিপি কোড পাঠানো হয়েছে (মেয়াদ ৫ মিনিট)। অনুগ্রহ করে আপনার ইনবক্স চেক করুন।`
          : `A 6-digit verification OTP code has been sent to your registered email (${displayEmail}). Please check your inbox.`
      );

      setStep('verify-otp');
    } catch (err: any) {
      if (import.meta.env.DEV) {
        console.error('Login error:', err);
      }
      setError(
        isBn
          ? 'লগইন প্রক্রিয়ায় ত্রুটি হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।'
          : 'An error occurred during login. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  // Execute actual login with authoritative Single Active Session Token
  const executeLogin = (userToLogin: User, serverSessionToken?: string, skipRecordLogin: boolean = false) => {
    const newSessionToken =
      serverSessionToken ||
      userToLogin.activeSessionToken ||
      ('sess_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9));
    const deviceId = getClientDeviceId();
    
    const isOfficialAdmin = isOfficialAdminUser(userToLogin);
    const normalizedRole = isOfficialAdmin
      ? 'admin'
      : (userToLogin.role === 'agent' ? 'agent' : 'user');

    const userWithToken: User = {
      ...userToLogin,
      role: normalizedRole,
      activeSessionToken: newSessionToken,
      activeSessionDeviceId: deviceId,
      activeSessionCount: 1,
      isLoggedIn: true
    };

    // 1. Synchronously persist session keys to guarantee 100% immediate state persistence
    if (typeof window !== 'undefined') {
      try {
        if (!isOfficialAdmin) {
          clearStoredAdminToken();
          localStorage.removeItem('amb_admin_mode');
          localStorage.removeItem('amb_standalone_admin_user');
          sessionStorage.removeItem('amb_admin_active_view');
        }
        localStorage.setItem('amb_user_uid', userWithToken.uid);
        localStorage.setItem('amb_user_phone', userWithToken.phone || '');
        localStorage.setItem('amb_user_name', userWithToken.name || 'সদস্য');
        localStorage.setItem('amb_user_role', normalizedRole);
        localStorage.setItem('bnb_user_member_id', userWithToken.memberId || 'BNB00000000');
        localStorage.setItem('amb_active_session_token', newSessionToken);
        localStorage.setItem('amb_last_user', JSON.stringify(userWithToken));
        sessionStorage.setItem('amb_session_unlocked', 'true');

        // Clear transient OTP storage
        sessionStorage.removeItem('bnb_pending_otp_code');
        sessionStorage.removeItem('bnb_pending_otp_user');
        localStorage.removeItem('bnb_pending_otp_code');
        localStorage.removeItem('bnb_pending_otp_user');
      } catch (storeErr) {
        if (import.meta.env.DEV) {
          console.warn('Storage save warning:', storeErr);
        }
      }
    }

    // 2. Set explicit success feedback
    setSuccessMessage(
      isOfficialAdmin
        ? (isBn
            ? '✅ অফিসিয়াল এডমিন লগইন ও GPS যাচাই সফল! এডমিন প্যানেল খোলা হচ্ছে...'
            : '✅ Official Admin login & GPS verified! Opening Admin Panel...')
        : (isBn
            ? '✅ ওটিপি, ৪ সংখ্যার পিন ও GPS যাচাই সফল! আপনার অ্যাকাউন্ট খোলা হচ্ছে...'
            : '✅ OTP, 4-digit PIN & GPS verified! Opening your account...')
    );
    setError('');
    setExistingAccountConflict(null);

    // 3. Immediately invoke onLoginSuccess to switch screen to user dashboard or official admin panel
    onLoginSuccess(userWithToken);

    // 4. Fallback background recording ONLY for non-admin sessions when not already recorded by complete-member-login / register
    if (!isOfficialAdmin && !serverSessionToken && !skipRecordLogin) {
      try {
        fetch(apiUrl('/api/auth/record-login'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uid: userWithToken.uid,
            activeSessionToken: newSessionToken,
            deviceId: deviceId
          })
        }).catch(() => {});
      } catch (e) {}
    }
  };

  // Verify OTP strictly via Server (/api/verify-otp) for both Login and Signup
  const handleVerifyOtp = async (e?: React.FormEvent, directCode?: string) => {
    if (e) e.preventDefault();
    const code = convertBengaliToEnglishDigits(directCode || otpInput).trim();
    if (!code) {
      setError(
        isBn
          ? 'অনুগ্রহ করে আপনার ইমেইলে আসা ৬ সংখ্যার ওটিপি কোডটি লিখুন।'
          : 'Please enter the 6-digit OTP code sent to your email.'
      );
      return;
    }

    if (code.length !== 6 || !/^\d{6}$/.test(code)) {
      setError(
        isBn
          ? 'ওটিপি কোড অবশ্যই ৬ সংখ্যার হতে হবে।'
          : 'The OTP code must be 6 digits.'
      );
      return;
    }

    setLoading(true);
    setError('');
    setExistingAccountConflict(null);

    try {
      let effectiveUser = foundUser;
      if (!effectiveUser && !isRegistering && typeof window !== 'undefined') {
        try {
          const raw = sessionStorage.getItem('bnb_pending_otp_user') || localStorage.getItem('bnb_pending_otp_user');
          if (raw) effectiveUser = JSON.parse(raw);
        } catch (e) {}
      }

      const rawEnteredEmail = (isRegistering ? regEmail : (email || effectiveUser?.email || '')).trim();
      const targetEmail = (isRegistering ? regEmail : (effectiveUser?.email || email || '')).trim().toLowerCase();
      if (!targetEmail) {
        setError(isBn ? 'ইমেইল ঠিকানা পাওয়া যায়নি।' : 'Email address not found.');
        return;
      }

      let otpTokenToUse = isRegistering ? regVerifiedOtpToken : '';
      let verifyData: any = null;

      if (!otpTokenToUse) {
        // Authoritative OTP Verification (with multi-instance Firestore email_otps fallback)
        verifyData = await verifyEmailOtpUniversal(
          rawEnteredEmail || targetEmail,
          code,
          isRegistering ? 'signup' : 'login'
        );

        if (!isRegistering && verifyData?.code === 'user_not_found') {
          setError(
            isBn
              ? 'এই ইমেইলে কোনো অ্যাকাউন্ট পাওয়া যায়নি। নতুন অ্যাকাউন্ট খুলতে অনুগ্রহ করে নিবন্ধন করুন।'
              : 'No account found with this email. Please sign up to create a new account.'
          );
          return;
        }

        if (!verifyData?.verified) {
          setError(
            localizeErrorText(
              verifyData?.error,
              'প্রদত্ত ওটিপি কোডটি সঠিক নয় বা মেয়াদ শেষ হয়েছে। অনুগ্রহ করে সঠিক ৬ সংখ্যার কোড দিন।',
              'Invalid or expired OTP code. Please enter the correct 6-digit code.'
            )
          );
          return;
        }
        otpTokenToUse = String(verifyData?.otpVerificationToken || '');
        if (isRegistering && otpTokenToUse) {
          setRegVerifiedOtpToken(otpTokenToUse);
        }
      }

      // If completing new account registration after Email OTP verification:
      if (isRegistering) {
        // Mandatory GPS Permission before registration can complete
        const telemetry = await captureMandatoryLoginGps(isBn);

        const cleanPhoneDigits = convertBengaliToEnglishDigits(regPhone).replace(/\D/g, '');
        const standardPhone = cleanPhoneDigits.length === 11 && cleanPhoneDigits.startsWith('0') ? `+88${cleanPhoneDigits}` : cleanPhoneDigits;

        const regRes = await fetch(apiUrl('/api/auth/register'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: regName.trim(),
            email: targetEmail,
            phone: standardPhone,
            password: regPassword.trim(),
            pin: convertBengaliToEnglishDigits(regPin).trim(),
            otp: code,
            otpVerificationToken: otpTokenToUse,
            gps: telemetry.gps,
            location: telemetry.location,
            device: telemetry.device,
            ipAddress: telemetry.ipAddress
          })
        });
        const regData = await regRes.json().catch(() => null);
        if (!regRes.ok || !regData?.success || !regData?.user) {
          const errRaw = String(regData?.error || '');
          const errLower = errRaw.toLowerCase();
          if (
            regRes.status === 409 ||
            errLower.includes('already') ||
            errLower.includes('exists') ||
            errRaw.includes('ইতিপূর্বে') ||
            errRaw.includes('আগেই')
          ) {
            const isPhoneConflict =
              errLower.includes('phone') ||
              errLower.includes('mobile') ||
              errRaw.includes('মোবাইল') ||
              errRaw.includes('ফোন');
            setRegVerifiedOtpToken('');
            setStep('info');
            setOtpInput('');
            setSuccessMessage('');
            setExistingAccountConflict(isPhoneConflict ? 'phone' : 'email');
            setError(
              isPhoneConflict
                ? isBn
                  ? 'এই মোবাইল নম্বর দিয়ে আগেই অ্যাকাউন্ট খোলা হয়েছে। অনুগ্রহ করে লগইন করুন।'
                  : 'An account has already been opened with this mobile number. Please log in.'
                : isBn
                ? 'এই ইমেইল দিয়ে আগেই অ্যাকাউন্ট খোলা হয়েছে। অনুগ্রহ করে লগইন করুন।'
                : 'An account has already been opened with this email. Please log in.'
            );
            return;
          }
          setError(
            localizeErrorText(
              regData?.error,
              'অ্যাকাউন্ট তৈরিতে সমস্যা হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।',
              'Failed to create account. Please try again.'
            )
          );
          return;
        }
        if (typeof window !== 'undefined' && targetEmail) {
          localStorage.setItem('amb_saved_login_email', targetEmail);
        }
        persistCurrentDeviceTelemetry(telemetry, true);
        setRegVerifiedOtpToken('');
        saveUserToLocalBackup(regData.user);
        setSuccessMessage(
          isBn
            ? '✅ ইমেইল যাচাই, GPS ও অ্যাকাউন্ট তৈরি সফল হয়েছে! স্বাগতম...'
            : '✅ Email verified, GPS captured & account created successfully! Welcome...'
        );
        executeLogin(
          regData.user,
          regData.activeSessionToken || regData.user?.activeSessionToken,
          true
        );
        return;
      }

      // Otherwise, completing Login: NEVER create a new account at login.
      // Use server-resolved user from /api/verify-otp (exact -> lowercase -> uid_mappings), or fallback to locateUser
      let resolvedLoginUser: User | null = (verifyData?.user as User) || null;
      if (!resolvedLoginUser) {
        resolvedLoginUser = await locateUser(rawEnteredEmail || targetEmail);
      }

      if (resolvedLoginUser && resolvedLoginUser.uid) {
        if (resolvedLoginUser.accountDeleted === true || String(resolvedLoginUser.status || '') === 'deleted') {
          setError(
            isBn
              ? 'এই অ্যাকাউন্টটি স্থায়ীভাবে মুছে ফেলা হয়েছে এবং আর লগইন করা যাবে না।'
              : 'This account has been permanently deleted and can no longer be accessed.'
          );
          return;
        }
        const isOfficial = isOfficialAdminEmail(resolvedLoginUser.email || targetEmail) && resolvedLoginUser.isAdminBanned !== true;
        const safeResolvedUser: User = {
          ...resolvedLoginUser,
          email: resolvedLoginUser.email || targetEmail,
          role: isOfficial
            ? 'admin'
            : (resolvedLoginUser.role === 'agent' ? 'agent' : 'user')
        };

        if (isOfficial) {
          // Main Admin Gmail: OTP verified -> now strictly require 4-digit PIN before issuing admin session & opening Admin Panel
          clearStoredAdminToken();
          setAdminPendingUser(safeResolvedUser);
          setAdminOtpToken(otpTokenToUse);
          setAdminHasPinSet(verifyData?.hasAdminPin !== false);
          setAdminPinInput('');
          setAdminPinConfirmInput('');
          setOtpInput('');
          setError('');
          setSuccessMessage(
            verifyData?.hasAdminPin === false
              ? (isBn
                  ? '✅ Gmail ওটিপি যাচাই সফল হয়েছে! প্রথমবার মেইন এডমিন প্যানেলের জন্য আপনার ৪ সংখ্যার সিকিউরিটি পিন সেট করুন।'
                  : '✅ Gmail OTP verified! Please set your 4-digit Main Admin security PIN to continue.')
              : (isBn
                  ? '✅ Gmail ওটিপি যাচাই সফল হয়েছে! মেইন এডমিন প্যানেল খুলতে আপনার নির্ধারিত ৪ সংখ্যার পিন দিন।'
                  : '✅ Gmail OTP verified! Please enter your 4-digit Main Admin PIN to open the Admin Panel.')
          );
          setStep('admin-pin');
          return;
        }

        // All regular Members: OTP verified -> keep screen ultra-clean (no noisy banners!)
        clearStoredAdminToken();
        setMemberPendingUser(safeResolvedUser);
        setMemberOtpToken(otpTokenToUse);
        setMemberPinInput('');
        setShowMemberPin(false);
        setOtpInput('');
        setError('');
        setSuccessMessage('');
        setStep('member-pin');
        return;
      } else {
        setError(
          isBn
            ? 'এই ইমেইলে কোনো অ্যাকাউন্ট পাওয়া যায়নি। নতুন অ্যাকাউন্ট খুলতে অনুগ্রহ করে নিবন্ধন করুন।'
            : 'No account found with this email. Please sign up to create a new account.'
        );
      }
    } catch (verifyErr: any) {
      if (verifyErr instanceof MandatoryGpsError) {
        setGpsErrorCode(
          verifyErr.code === 'GPS_DISABLED' || verifyErr.code === 'PERMANENTLY_DENIED' || verifyErr.code === 'PERMISSION_DENIED'
            ? verifyErr.code
            : 'PERMISSION_DENIED'
        );
        setError(verifyErr.message);
        return;
      }
      if (import.meta.env.DEV) {
        console.error('OTP Verification Error:', verifyErr);
      }
      setError(
        isBn ? 'ওটিপি যাচাই করতে সমস্যা হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।' : 'Failed to verify OTP. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  // Member Step 2 (After Gmail OTP): Verify 4-digit PIN + Mandatory GPS Location + Establish Single Device Session
  const handleVerifyMemberPin = async (e?: React.FormEvent, directPin?: string) => {
    if (e) e.preventDefault();
    if (!memberPendingUser || !memberPendingUser.uid) {
      setStep('info');
      setError(isBn ? 'লগইন সেশন পাওয়া যায়নি। পুনরায় ইমেইল ওটিপি দিয়ে চেষ্টা করুন।' : 'Login session missing. Please verify email OTP again.');
      return;
    }

    const cleanPin = convertBengaliToEnglishDigits(directPin !== undefined ? directPin : memberPinInput)
      .replace(/\D/g, '')
      .trim();
    if (cleanPin.length !== 4 || !/^\d{4}$/.test(cleanPin)) {
      setError(isBn ? 'অনুগ্রহ করে আপনার সঠিক ৪ সংখ্যার সিকিউরিটি পিন দিন।' : 'Please enter your valid 4-digit security PIN.');
      return;
    }

    setLoading(true);
    setError('');
    setGpsErrorCode(null);

    try {
      // 1. Mandatory High-Accuracy GPS Location & Complete Device Info (blocks login if denied)
      const telemetry = await captureMandatoryLoginGps(isBn);

      // 2. Authoritative Server Verification: OTP Token + 4-digit PIN + GPS + Single Active Session
      const resp = await fetch(apiUrl('/api/auth/complete-member-login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: memberPendingUser.uid,
          email: memberPendingUser.email || email,
          otpVerificationToken: memberOtpToken,
          pin: cleanPin,
          gps: telemetry.gps,
          location: telemetry.location,
          device: telemetry.device,
          ipAddress: telemetry.ipAddress
        })
      });

      const data = await resp.json().catch(() => null);
      if (data?.requiresPrimaryApproval && data?.approvalRequestId) {
        approvalEmailToSaveRef.current = (memberPendingUser.email || email).trim();
        approvalPinToSaveRef.current = cleanPin;
        approvalTelemetryRef.current = telemetry;
        setApprovalRequestId(String(data.approvalRequestId));
        setApprovalExpiresAt(String(data.expiresAt || ''));
        setApprovalDeviceSummary(String(data.deviceSummary || ''));
        setError('');
        setSuccessMessage('');
        setStep('awaiting-primary-approval');
        return;
      }

      if (!resp.ok || !data?.success || !data?.user) {
        if (data?.code === 'account_deleted') {
          setMemberPendingUser(null);
          setMemberOtpToken('');
          setMemberPinInput('');
          setStep('info');
          setError(data?.error || (isBn ? 'এই অ্যাকাউন্টটি স্থায়ীভাবে মুছে ফেলা হয়েছে।' : 'This account has been permanently deleted.'));
          return;
        }
        if (data?.code === 'invalid_or_expired_otp_token' || data?.code === 'password_step_required') {
          setMemberPendingUser(null);
          setMemberOtpToken('');
          setMemberPinInput('');
          setStep('info');
          setError(data?.error || (isBn ? 'ওটিপি সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে পুনরায় লগইন করুন।' : 'OTP session expired. Please request OTP again.'));
          return;
        }
        if (data?.forcePinReset) {
          setError(data?.error || (isBn ? 'অনুগ্রহ করে "পিন ভুলে গেছেন?" থেকে ইমেইল ওটিপি দিয়ে নতুন পিন সেট করুন।' : 'Please reset your PIN using Forgot PIN.'));
          return;
        }
        setMemberPinInput('');
        setError(
          data?.error ||
            (isBn ? 'ভুল 4 সংখ্যার পিন অথবা লগইন ব্যর্থ হয়েছে। আবার চেষ্টা করুন।' : 'Incorrect 4-digit PIN or login failed. Please try again.')
        );
        return;
      }

      try {
        sessionStorage.setItem('amb_verified_pin', cleanPin);
        localStorage.setItem('amb_user_pin', cleanPin);
        localStorage.setItem('amb_user_pin_uid', data.user.uid);
        if ((data.user as any).pinHash) {
          localStorage.setItem('amb_user_pin_hash', String((data.user as any).pinHash));
        }
      } catch {}

      persistCurrentDeviceTelemetry(telemetry, Boolean((data.user as any)?.isPrimaryDevice));
      setMemberPinInput('');
      setMemberOtpToken('');
      setMemberPendingUser(null);

      executeLogin(
        data.user,
        data.activeSessionToken || data.user.activeSessionToken,
        true
      );
    } catch (err: any) {
      if (err instanceof MandatoryGpsError) {
        setGpsErrorCode(
          err.code === 'GPS_DISABLED' || err.code === 'PERMANENTLY_DENIED' || err.code === 'PERMISSION_DENIED'
            ? err.code
            : 'PERMISSION_DENIED'
        );
        setError(err.message);
        return;
      }
      setError(isBn ? 'পিন ও লোকেশন যাচাই করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।' : 'Failed to verify PIN & GPS location. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // Recovery Sheet Action: Direct Gmail OTP Login (when member forgot PIN after verifying Gmail OTP)
  const handleDirectOtpLoginFromRecovery = async () => {
    setShowPinRecoverySheet(false);
    if (!memberPendingUser || !memberPendingUser.uid || !memberOtpToken) {
      setLoginMode('otp');
      setStep('info');
      setError('');
      setSuccessMessage('');
      return;
    }

    setLoading(true);
    setError('');
    setGpsErrorCode(null);
    try {
      const telemetry = await captureMandatoryLoginGps(isBn);
      const resp = await fetch(apiUrl('/api/auth/complete-member-otp-login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: memberPendingUser.uid,
          email: memberPendingUser.email || email,
          otpVerificationToken: memberOtpToken,
          gps: telemetry.gps,
          location: telemetry.location,
          device: telemetry.device,
          ipAddress: telemetry.ipAddress
        })
      });
      const data = await resp.json().catch(() => null);
      if (data?.requiresPrimaryApproval && data?.approvalRequestId) {
        approvalEmailToSaveRef.current = (memberPendingUser.email || email).trim();
        approvalPinToSaveRef.current = '';
        approvalTelemetryRef.current = telemetry;
        setApprovalRequestId(String(data.approvalRequestId));
        setApprovalExpiresAt(String(data.expiresAt || ''));
        setApprovalDeviceSummary(String(data.deviceSummary || ''));
        setError('');
        setSuccessMessage('');
        setStep('awaiting-primary-approval');
        return;
      }
      if (!resp.ok || !data?.success || !data?.user) {
        if (data?.code === 'invalid_or_expired_otp_token') {
          setMemberPendingUser(null);
          setMemberOtpToken('');
          setMemberPinInput('');
          setLoginMode('otp');
          setStep('info');
        }
        setError(
          data?.error ||
            (isBn ? 'Gmail ওটিপি দিয়ে লগইন করা যায়নি। আবার চেষ্টা করুন।' : 'Could not log in via Gmail OTP. Please try again.')
        );
        return;
      }
      persistCurrentDeviceTelemetry(telemetry, Boolean((data.user as any)?.isPrimaryDevice));
      setMemberPinInput('');
      setMemberOtpToken('');
      setMemberPendingUser(null);
      executeLogin(data.user, data.activeSessionToken || data.user.activeSessionToken, true);
    } catch (err: any) {
      if (err instanceof MandatoryGpsError) {
        setGpsErrorCode(
          err.code === 'GPS_DISABLED' || err.code === 'PERMANENTLY_DENIED' || err.code === 'PERMISSION_DENIED'
            ? err.code
            : 'PERMISSION_DENIED'
        );
        setError(err.message);
        return;
      }
      setError(isBn ? 'লগইন করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।' : 'Failed to log in. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // Step 1 of 3-Step Login: Verify Gmail + 6+ char Password FIRST on server.
  // If correct: auto-send 6-digit Gmail OTP & open Page 2 (verify-otp) -> Page 3 (4-digit PIN).
  // If Admin explicitly set password-only policy for this account: skip Page 2 OTP -> Page 3 (password-pin).
  const handlePasswordStepNext = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError('');
    setSuccessMessage('');

    const rawInput = email.trim();
    const cleanPass = String(twoStepPasswordLogin || '').trim();

    if (!rawInput || !rawInput.includes('@') || !rawInput.includes('.')) {
      setError(isBn ? 'অনুগ্রহ করে আপনার নিবন্ধিত Gmail ঠিকানা লিখুন।' : 'Please enter your registered Gmail address.');
      return;
    }
    if (isOfficialAdminEmail(rawInput.toLowerCase())) {
      manualPasswordOverrideRef.current = '';
      setLoginMode('otp');
      setTwoStepPasswordLogin('');
      setError(
        isBn
          ? 'মেইন এডমিন অ্যাকাউন্টে অবশ্যই Gmail OTP ও ৪ সংখ্যার পিন দিয়ে লগইন করতে হবে।'
          : 'Main Admin account requires Gmail OTP and 4-digit PIN.'
      );
      return;
    }
    if (cleanPass.length < 6 || cleanPass.length > 64) {
      setError(isBn ? 'অনুগ্রহ করে আপনার সঠিক পাসওয়ার্ড লিখুন (কমপক্ষে ৬ অক্ষর)।' : 'Please enter your valid password (min 6 characters).');
      return;
    }

    setLoading(true);
    try {
      const resp = await fetch(apiUrl('/api/auth/verify-password-and-send-otp'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: rawInput,
          twoStepPassword: cleanPass
        })
      });
      const data = await resp.json().catch(() => null);

      if (!resp.ok || !data?.success) {
        if (data?.rateLimited) {
          applyRateLimitMeta(data);
        }
        if (data?.code === 'password_login_disabled' || data?.code === 'admin_requires_otp_pin') {
          manualPasswordOverrideRef.current = '';
          setLoginMode('otp');
        }
        setError(
          data?.error ||
            (isBn ? 'ইমেইল অথবা পাসওয়ার্ড সঠিক নয়।' : 'Incorrect email or password.')
        );
        return;
      }

      // Safely persist email & store password in browser/OS Credential Manager (never plaintext in localStorage)
      if (typeof window !== 'undefined') {
        if (rememberEmail) {
          localStorage.setItem('amb_saved_login_email', rawInput);
          setHasSavedEmailLock(true);
          try {
            const PasswordCredentialCtor = (window as any).PasswordCredential;
            if (PasswordCredentialCtor && navigator.credentials?.store) {
              const cred = new PasswordCredentialCtor({
                id: rawInput,
                password: cleanPass,
                name: data?.user?.name || rawInput
              });
              navigator.credentials.store(cred).catch(() => {});
            }
          } catch {
            // Browser OS credential manager not supported
          }
        } else {
          localStorage.removeItem('amb_saved_login_email');
          setHasSavedEmailLock(false);
        }
      }

      // Admin set password-only policy -> skip OTP page and advance directly to 4-digit PIN (Page 3)
      if (data.requiresOtp === false) {
        setPasswordPinInput('');
        setShowPasswordPin(false);
        setStep('password-pin');
        return;
      }

      // Default 3-Step Flow -> Password verified, 6-digit OTP auto-sent to Gmail -> open Page 2 (verify-otp)
      applyRateLimitMeta(data);
      const pendingObj: User = {
        uid: String(data?.user?.uid || ''),
        name: String(data?.user?.name || 'সম্মানিত সদস্য'),
        email: String(data?.user?.email || rawInput),
        memberId: String(data?.user?.memberId || ''),
        phone: String(data?.user?.phone || ''),
        role: (data?.user?.role || 'user') as User['role'],
        pin: '',
        balance: 0,
        savings: 0,
        dueLoan: 0,
        createdAt: ''
      };
      setFoundUser(pendingObj);
      setSentOtpCode('');
      setOtpInput('');
      setDeliveryInfo({
        deliveredTo: String(data?.maskedEmail || maskLoginEmailDisplay(rawInput)),
        channel: 'email',
        targetEmail: rawInput
      });
      if (typeof window !== 'undefined') {
        sessionStorage.removeItem('bnb_pending_otp_code');
        localStorage.removeItem('bnb_pending_otp_code');
        sessionStorage.setItem('bnb_pending_otp_user', JSON.stringify(pendingObj));
        localStorage.setItem('bnb_pending_otp_user', JSON.stringify(pendingObj));
      }
      setStep('verify-otp');
    } catch {
      setError(isBn ? 'যাচাই করতে সমস্যা হয়েছে। ইন্টারনেট সংযোগ পরীক্ষা করুন।' : 'Verification failed. Check your connection.');
    } finally {
      setLoading(false);
    }
  };

  // Step 2 of Password Login: verify Password + 4-digit PIN + Mandatory GPS (zero OTP cost)
  const handleVerifyPasswordPinLogin = async (e?: React.FormEvent, overridePin?: string) => {
    if (e) e.preventDefault();
    if (loading) return;
    setError('');
    setGpsErrorCode(null);
    setSuccessMessage('');

    const rawInput = email.trim();
    const cleanPass = String(twoStepPasswordLogin || '').trim();
    const cleanPin = convertBengaliToEnglishDigits(overridePin ?? passwordPinInput).replace(/\D/g, '').trim();

    if (!rawInput || !rawInput.includes('@') || !rawInput.includes('.') || cleanPass.length < 6) {
      setStep('info');
      setError(isBn ? 'অনুগ্রহ করে Gmail ও পাসওয়ার্ড পুনরায় লিখুন।' : 'Please re-enter your Gmail and password.');
      return;
    }
    if (!/^\d{4}$/.test(cleanPin)) {
      setError(isBn ? 'অনুগ্রহ করে ৪ সংখ্যার সঠিক পিন কোড দিন।' : 'Please enter your 4-digit security PIN.');
      return;
    }

    setLoading(true);
    try {
      const telemetry = await captureMandatoryLoginGps(isBn);
      const resp = await fetch(apiUrl('/api/auth/login-with-two-step'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: rawInput,
          twoStepPassword: cleanPass,
          pin: cleanPin,
          requirePin: true,
          requireGps: true,
          gps: telemetry.gps,
          location: telemetry.location,
          device: telemetry.device,
          ipAddress: telemetry.ipAddress
        })
      });
      const data = await resp.json().catch(() => null);
      if (data?.requiresPrimaryApproval && data?.approvalRequestId) {
        approvalEmailToSaveRef.current = rawInput;
        approvalPinToSaveRef.current = '';
        approvalTelemetryRef.current = telemetry;
        setApprovalRequestId(String(data.approvalRequestId));
        setApprovalExpiresAt(String(data.expiresAt || ''));
        setApprovalDeviceSummary(String(data.deviceSummary || ''));
        setError('');
        setSuccessMessage('');
        setStep('awaiting-primary-approval');
        return;
      }

      if (!resp.ok || !data?.success || !data?.user) {
        if (
          data?.code === 'admin_requires_otp_pin' ||
          data?.code === 'password_login_disabled' ||
          (data?.code === 'two_step_not_enabled' && allowOtpLogin)
        ) {
          manualPasswordOverrideRef.current = '';
          setLoginMode('otp');
          setTwoStepPasswordLogin('');
          setPasswordPinInput('');
          setStep('info');
        } else if (
          data?.code === 'two_step_not_enabled' ||
          data?.code === 'invalid_password' ||
          data?.code === 'user_not_found' ||
          data?.code === 'account_deleted'
        ) {
          setPasswordPinInput('');
          setStep('info');
        } else if (data?.code === 'invalid_pin') {
          setPasswordPinInput('');
        }
        setError(
          data?.error ||
            (isBn ? 'ইমেইল, পাসওয়ার্ড অথবা পিন সঠিক নয়।' : 'Incorrect email, password, or PIN.')
        );
        return;
      }

      if (typeof window !== 'undefined') {
        if (rememberEmail) {
          localStorage.setItem('amb_saved_login_email', rawInput);
          try {
            const PasswordCredentialCtor = (window as any).PasswordCredential;
            if (PasswordCredentialCtor && navigator.credentials?.store) {
              const cred = new PasswordCredentialCtor({
                id: rawInput,
                password: cleanPass,
                name: data.user?.name || rawInput
              });
              navigator.credentials.store(cred).catch(() => {});
            }
          } catch {
            // Browser OS credential manager not supported
          }
        } else {
          localStorage.removeItem('amb_saved_login_email');
        }
      }

      persistCurrentDeviceTelemetry(telemetry, Boolean((data.user as any)?.isPrimaryDevice));
      setTwoStepPasswordLogin('');
      setPasswordPinInput('');
      manualPasswordOverrideRef.current = '';
      executeLogin(
        data.user,
        data.activeSessionToken || data.user.activeSessionToken,
        true
      );
    } catch (err: any) {
      if (err instanceof MandatoryGpsError) {
        setGpsErrorCode(
          err.code === 'GPS_DISABLED' || err.code === 'PERMANENTLY_DENIED' || err.code === 'PERMISSION_DENIED'
            ? err.code
            : 'PERMISSION_DENIED'
        );
        setError(err.message);
        return;
      }
      setError(isBn ? 'লগইন করতে সমস্যা হয়েছে। ইন্টারনেট সংযোগ পরীক্ষা করুন।' : 'Failed to log in. Check your connection.');
    } finally {
      setLoading(false);
    }
  };

  // Reset / Set 8-digit Two-Step Verification Password (OTP-verified)
  const handleResetTwoStepSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMessage('');
    const targetEmail = (resetTwoStepEmail || email).trim().toLowerCase();
    if (!targetEmail || !targetEmail.includes('@') || !targetEmail.includes('.')) {
      setError(isBn ? 'সঠিক নিবন্ধিত Gmail ঠিকানা দিন।' : 'Enter a valid registered Gmail address.');
      return;
    }
    setLoading(true);
    try {
      const otpRes = await sendEmailOtpDirect({
        email: targetEmail,
        otp: '',
        reason: 'forgot_password'
      });
      applyRateLimitMeta(otpRes);
      if (!otpRes.success) {
        setError(otpRes.error || (isBn ? 'ওটিপি পাঠাতে সমস্যা হয়েছে।' : 'Failed to send OTP.'));
        return;
      }
      setResetTwoStepEmail(targetEmail);
      setResetTwoStepStage('verify');
      setSuccessMessage(
        isBn
          ? `আপনার ইমেইলে (${targetEmail}) ৬ সংখ্যার ওটিপি পাঠানো হয়েছে।`
          : `A 6-digit OTP has been sent to ${targetEmail}.`
      );
    } finally {
      setLoading(false);
    }
  };

  const handleResetTwoStepVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const cleanOtp = convertBengaliToEnglishDigits(resetTwoStepOtp).replace(/\D/g, '').trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setError(isBn ? '৬ সংখ্যার সঠিক ওটিপি কোড দিন।' : 'Enter the 6-digit OTP code.');
      return;
    }
    setLoading(true);
    try {
      const verify = await verifyEmailOtpUniversal(resetTwoStepEmail, cleanOtp, 'forgot_password');
      if (!verify.verified || !verify.otpVerificationToken) {
        setError(verify.error || (isBn ? 'ওটিপি কোড সঠিক নয় বা মেয়াদ শেষ।' : 'Invalid or expired OTP.'));
        return;
      }
      setResetTwoStepToken(verify.otpVerificationToken);
      setResetTwoStepStage('set_new');
      setSuccessMessage(isBn ? 'ওটিপি যাচাই সফল! এখন নতুন পাসওয়ার্ড সেট করুন (সর্বনিম্ন ৬ অক্ষর)।' : 'OTP verified! Set your new password (min 6 characters).');
    } finally {
      setLoading(false);
    }
  };

  const handleResetTwoStepSaveNew = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const cNew = String(resetTwoStepNewPass || '').trim();
    const cConfirm = String(resetTwoStepConfirmPass || '').trim();
    if (cNew.length < 6 || cNew.length > 64) {
      setError(isBn ? 'নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে (নাম, সংখ্যা বা চিহ্ন দেওয়া যাবে)।' : 'New password must be at least 6 characters.');
      return;
    }
    if (cNew !== cConfirm) {
      setError(isBn ? 'দুইবার দেওয়া পাসওয়ার্ড মেলেনি।' : 'The two passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const resp = await fetch(apiUrl('/api/auth/reset-two-step-password'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: resetTwoStepEmail,
          otpVerificationToken: resetTwoStepToken,
          newPassword: cNew
        })
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data?.success) {
        setError(data?.error || (isBn ? 'পাসওয়ার্ড রিসেট করা যায়নি।' : 'Failed to reset password.'));
        return;
      }
      setEmail(resetTwoStepEmail);
      setTwoStepPasswordLogin('');
      setResetTwoStepOtp('');
      setResetTwoStepToken('');
      setResetTwoStepNewPass('');
      setResetTwoStepConfirmPass('');
      setResetTwoStepStage('send');
      manualPasswordOverrideRef.current = resetTwoStepEmail.trim().toLowerCase();
      setLoginMode('password');
      setStep('info');
      setSuccessMessage(
        isBn
          ? '✅ নতুন পাসওয়ার্ড সফলভাবে সেট হয়েছে! এখন লগইন করুন।'
          : '✅ New password set successfully! You can now log in.'
      );
    } finally {
      setLoading(false);
    }
  };

  // Poll approval status while awaiting Primary device permission
  useEffect(() => {
    if (step !== 'awaiting-primary-approval' || !approvalRequestId) return;
    let cancelled = false;

    const updateTimer = () => {
      if (!approvalExpiresAt) return;
      const secs = Math.max(0, Math.ceil((new Date(approvalExpiresAt).getTime() - Date.now()) / 1000));
      setApprovalCountdownSecs(secs);
    };
    updateTimer();
    const countdownIv = window.setInterval(updateTimer, 1000);

    const pollApproval = async () => {
      try {
        const resp = await fetch(
          apiUrl(`/api/auth/device-approval-status?requestId=${encodeURIComponent(approvalRequestId)}`)
        );
        const data = await resp.json().catch(() => null);
        if (cancelled) return;
        if (data?.status === 'approved' && data?.activeSessionToken && data?.user) {
          if (typeof window !== 'undefined') {
            if (rememberEmail && approvalEmailToSaveRef.current) {
              localStorage.setItem('amb_saved_login_email', approvalEmailToSaveRef.current);
            }
            if (approvalPinToSaveRef.current) {
              try {
                sessionStorage.setItem('amb_verified_pin', approvalPinToSaveRef.current);
                localStorage.setItem('amb_user_pin', approvalPinToSaveRef.current);
                localStorage.setItem('amb_user_pin_uid', data.user.uid);
              } catch {}
            }
          }
          if (approvalTelemetryRef.current) {
            persistCurrentDeviceTelemetry(approvalTelemetryRef.current, Boolean((data.user as any)?.isPrimaryDevice));
            approvalTelemetryRef.current = null;
          }
          setApprovalRequestId('');
          setTwoStepPasswordLogin('');
          setMemberPinInput('');
          setMemberOtpToken('');
          setMemberPendingUser(null);
          executeLogin(data.user, data.activeSessionToken, true);
          return;
        }
        if (data?.status === 'rejected') {
          setApprovalRequestId('');
          setStep('info');
          setError(isBn ? 'মেইন ডিভাইস থেকে লগইন অনুরোধটি বাতিল করা হয়েছে।' : 'Login request was declined from the primary device.');
          return;
        }
        if (data?.status === 'expired' || data?.status === 'cancelled') {
          setApprovalRequestId('');
          setStep('info');
          setError(isBn ? 'অনুমোদনের সময় শেষ হয়ে গেছে। অনুগ্রহ করে আবার চেষ্টা করুন।' : 'Approval request expired. Please try again.');
        }
      } catch {}
    };

    const pollIv = window.setInterval(pollApproval, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(countdownIv);
      window.clearInterval(pollIv);
    };
  }, [step, approvalRequestId, approvalExpiresAt, isBn, rememberEmail]);

  const handleCancelDeviceApproval = async () => {
    const rid = approvalRequestId;
    setApprovalRequestId('');
    setStep('info');
    setError('');
    if (rid) {
      fetch(apiUrl('/api/auth/cancel-device-approval'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: rid })
      }).catch(() => {});
    }
  };

  // Main Admin Step 2: Verify 4-digit PIN strictly on server after Gmail OTP verification (+ Mandatory GPS)
  const handleVerifyAdminPin = async (e?: React.FormEvent, directPin?: string) => {
    if (e) e.preventDefault();
    if (!adminPendingUser || !isOfficialAdminUser(adminPendingUser)) {
      setStep('info');
      setError(isBn ? 'শুধুমাত্র মেইন এডমিন জিমেইল দিয়ে প্রবেশ করা যাবে।' : 'Only the official Main Admin Gmail is allowed.');
      return;
    }

    const cleanPin = convertBengaliToEnglishDigits(directPin !== undefined ? directPin : adminPinInput).replace(/\D/g, '').trim();
    if (cleanPin.length !== 4 || !/^\d{4}$/.test(cleanPin)) {
      setError(isBn ? 'অনুগ্রহ করে সঠিক ৪ সংখ্যার এডমিন পিন দিন।' : 'Please enter a valid 4-digit Admin PIN.');
      return;
    }

    if (!adminHasPinSet) {
      const cleanConfirm = convertBengaliToEnglishDigits(adminPinConfirmInput).replace(/\D/g, '').trim();
      if (cleanConfirm !== cleanPin) {
        setError(isBn ? 'দুইবার দেওয়া ৪ সংখ্যার পিন মিলছে না। অনুগ্রহ করে একই পিন দিন।' : 'The two 4-digit PINs do not match.');
        return;
      }
    }

    setLoading(true);
    setError('');
    setGpsErrorCode(null);

    try {
      // Mandatory GPS Location & Device Telemetry for Official Admin as well
      const telemetry = await captureMandatoryLoginGps(isBn);

      const res = adminHasPinSet
        ? await registerServerAdminSession(
            adminPendingUser,
            cleanPin,
            authUid || '',
            adminOtpToken,
            Boolean(adminOtpToken),
            telemetry
          )
        : await setupServerAdminPin(
            adminPendingUser,
            cleanPin,
            adminOtpToken,
            authUid || '',
            telemetry
          );

      if (!res.success || !res.adminToken) {
        clearStoredAdminToken();
        setAdminPinInput('');
        setAdminPinConfirmInput('');
        setError(
          res.message ||
            (res.error === 'invalid_or_expired_otp_token'
              ? (isBn
                  ? 'ওটিপি সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে পুনরায় Gmail ওটিপি নিয়ে চেষ্টা করুন।'
                  : 'OTP verification expired. Please request a new Gmail OTP.')
              : (isBn
                  ? 'ভুল ৪ সংখ্যার এডমিন পিন! সঠিক পিন দিয়ে আবার চেষ্টা করুন।'
                  : 'Incorrect 4-digit Admin PIN! Please try again.'))
        );
        return;
      }

      const finalAdminUser: User = {
        ...(res.user || adminPendingUser),
        email: adminPendingUser.email,
        role: 'admin',
        ...(res.activeSessionToken
          ? {
              activeSessionToken: res.activeSessionToken,
              activeSessionCount: Number(res.user?.activeSessionCount) || adminPendingUser.activeSessionCount || 1
            }
          : {})
      };
      persistCurrentDeviceTelemetry(telemetry, true);
      setAdminPinInput('');
      setAdminPinConfirmInput('');
      setAdminOtpToken('');
      setSuccessMessage(
        isBn
          ? '✅ ওটিপি, ৪ সংখ্যার পিন ও GPS যাচাই সফল! মেইন এডমিন প্যানেল খোলা হচ্ছে...'
          : '✅ OTP, 4-digit PIN & GPS verified! Opening Main Admin Panel...'
      );
      executeLogin(
        finalAdminUser,
        res.activeSessionToken || finalAdminUser.activeSessionToken,
        true
      );
    } catch (err: any) {
      if (err instanceof MandatoryGpsError) {
        setGpsErrorCode(
          err.code === 'GPS_DISABLED' || err.code === 'PERMANENTLY_DENIED' || err.code === 'PERMISSION_DENIED'
            ? err.code
            : 'PERMISSION_DENIED'
        );
        setError(err.message);
        return;
      }
      clearStoredAdminToken();
      setError(
        isBn ? 'এডমিন পিন যাচাই করতে সমস্যা হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।' : 'Failed to verify Admin PIN. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  // Keep latest GPS auto-resume callbacks fresh without re-binding listeners on every keystroke
  const gpsResumeStateRef = useRef({
    step,
    loading,
    isBn,
    memberPinInput,
    passwordPinInput,
    adminPinInput,
    adminHasPinSet,
    handleVerifyMemberPin,
    handleVerifyPasswordPinLogin,
    handleVerifyAdminPin
  });
  gpsResumeStateRef.current = {
    step,
    loading,
    isBn,
    memberPinInput,
    passwordPinInput,
    adminPinInput,
    adminHasPinSet,
    handleVerifyMemberPin,
    handleVerifyPasswordPinLogin,
    handleVerifyAdminPin
  };

  // Auto-detect when user returns from Phone Location / App Settings without requiring re-login
  useEffect(() => {
    if (!gpsErrorCode) return;
    let cancelled = false;
    let checking = false;
    let capSub: { remove?: () => void } | null = null;

    const checkAndResume = async () => {
      if (cancelled || checking || gpsResumeStateRef.current.loading) return;
      checking = true;
      try {
        const st = await checkLocationStatus();
        if (cancelled) return;
        const cur = gpsResumeStateRef.current;
        if (st.gpsEnabled && st.permissionGranted) {
          setGpsErrorCode(null);
          setError('');
          if (cur.step === 'member-pin' && cur.memberPinInput.length === 4) {
            cur.handleVerifyMemberPin(undefined, cur.memberPinInput);
          } else if (cur.step === 'password-pin' && cur.passwordPinInput.length === 4) {
            cur.handleVerifyPasswordPinLogin(undefined, cur.passwordPinInput);
          } else if (cur.step === 'admin-pin' && cur.adminPinInput.length === 4 && cur.adminHasPinSet) {
            cur.handleVerifyAdminPin(undefined, cur.adminPinInput);
          }
        } else if (st.isNativeAndroid && !st.gpsEnabled) {
          setGpsErrorCode('GPS_DISABLED');
          setError(getLocalizedLocationErrorMessage('GPS_DISABLED', cur.isBn ? 'bn' : 'en'));
        } else if (st.isNativeAndroid && !st.permissionGranted && st.permanentlyDenied) {
          setGpsErrorCode('PERMANENTLY_DENIED');
          setError(getLocalizedLocationErrorMessage('PERMANENTLY_DENIED', cur.isBn ? 'bn' : 'en'));
        } else if (st.isNativeAndroid && !st.permissionGranted) {
          setGpsErrorCode('PERMISSION_DENIED');
          setError(getLocalizedLocationErrorMessage('PERMISSION_DENIED', cur.isBn ? 'bn' : 'en'));
        }
      } catch {
        // Keep current error state silently if passive check fails
      } finally {
        checking = false;
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkAndResume();
      }
    };

    window.addEventListener('focus', checkAndResume);
    document.addEventListener('visibilitychange', onVisibility);
    try {
      CapApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          checkAndResume();
        }
      })
        .then((sub) => {
          if (cancelled) {
            sub?.remove?.();
          } else {
            capSub = sub;
          }
        })
        .catch(() => {});
    } catch {}

    return () => {
      cancelled = true;
      window.removeEventListener('focus', checkAndResume);
      document.removeEventListener('visibilitychange', onVisibility);
      capSub?.remove?.();
    };
  }, [gpsErrorCode]);

  // Registration handler (Step 1: validate fields, ensure email/phone is not already registered, dispatch server OTP -> Step 2: verify OTP & create account)
  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setExistingAccountConflict(null);
    setSuccessMessage('');

    if (!regName.trim() || !regEmail.trim() || !regPhone.trim() || !regPassword.trim() || !regPin.trim()) {
      setError(
        isBn
          ? 'অনুগ্রহ করে সকল তারকাচিহ্নিত (*) তথ্য সঠিকভাবে পূরণ করুন।'
          : 'Please fill in all required (*) fields properly.'
      );
      return;
    }

    const cleanRegEmail = regEmail.trim().toLowerCase();
    if (!cleanRegEmail.includes('@') && cleanRegEmail.toUpperCase().includes('BNB')) {
      setError(
        isBn
          ? 'মেম্বার আইডি দিয়ে অ্যাকাউন্ট খোলা সম্পূর্ণ নিষিদ্ধ! শুধুমাত্র আপনার ব্যক্তিগত বৈধ ইমেইল ঠিকানা দিয়ে অ্যাকাউন্ট খুলুন।'
          : 'Opening an account with a member ID is strictly prohibited! Please register using your personal valid email address only.'
      );
      return;
    }

    if (!cleanRegEmail.includes('@') || !cleanRegEmail.includes('.')) {
      setError(
        isBn
          ? 'অনুগ্রহ করে একটি সঠিক ও সক্রিয় ইমেইল ঠিকানা প্রদান করুন।'
          : 'Please provide a valid and active email address.'
      );
      return;
    }

    const cleanPhoneDigits = convertBengaliToEnglishDigits(regPhone).replace(/\D/g, '');
    if (cleanPhoneDigits.length < 10 || cleanPhoneDigits.length > 15) {
      setError(
        isBn
          ? 'অনুগ্রহ করে সঠিক মোবাইল নম্বর প্রদান করুন।'
          : 'Please enter a valid mobile number.'
      );
      return;
    }

    const cleanPinDigits = convertBengaliToEnglishDigits(regPin).trim();
    if (cleanPinDigits.length !== 4 || !/^\d{4}$/.test(cleanPinDigits)) {
      setError(
        isBn
          ? 'সিকিউরিটি পিন অবশ্যই 4 ডিজিটের হতে হবে।'
          : 'Security PIN must be exactly 4 digits.'
      );
      return;
    }

    setLoading(true);

    try {
      // 1. Check if email already has an account before sending signup OTP
      const existing = await fetchUserFast(cleanRegEmail, true);
      if (existing) {
        setExistingAccountConflict('email');
        setError(
          isBn
            ? 'এই ইমেইল দিয়ে আগেই অ্যাকাউন্ট খোলা হয়েছে। অনুগ্রহ করে লগইন করুন।'
            : 'An account has already been opened with this email. Please log in.'
        );
        setLoading(false);
        return;
      }

      // 2. Check if phone number already has an account before sending signup OTP
      const existingByPhone = await findUserInFirestoreByPhone(db, cleanPhoneDigits).catch(() => null);
      if (existingByPhone && existingByPhone.data) {
        setExistingAccountConflict('phone');
        setError(
          isBn
            ? 'এই মোবাইল নম্বর দিয়ে আগেই অ্যাকাউন্ট খোলা হয়েছে। অনুগ্রহ করে লগইন করুন।'
            : 'An account has already been opened with this mobile number. Please log in.'
        );
        setLoading(false);
        return;
      }

      const otpRes = await sendEmailOtpDirect({
        email: cleanRegEmail,
        otp: '',
        userName: regName.trim(),
        phone: regPhone.trim(),
        reason: 'verification'
      });

      applyRateLimitMeta(otpRes);

      if (!otpRes.success) {
        setError(
          otpRes.rateLimited
            ? (otpRes.error || (isBn ? 'সর্বোচ্চ ২টি ওটিপি পাঠানো হয়েছে। অনুগ্রহ করে অপেক্ষা করুন।' : 'Maximum 2 OTPs sent. Please wait.'))
            : localizeErrorText(
                otpRes.error,
                'ভেরিফিকেশন ওটিপি পাঠাতে সমস্যা হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।',
                'Failed to send verification OTP. Please try again.'
              )
        );
        setLoading(false);
        return;
      }

      setDeliveryInfo({
        deliveredTo: cleanRegEmail,
        channel: 'email',
        targetPhone: regPhone.trim(),
        targetEmail: cleanRegEmail
      });

      setSuccessMessage(
        isBn
          ? `আপনার ইমেইল (${cleanRegEmail}) যাচাই করতে ৬ সংখ্যার ওটিপি পাঠানো হয়েছে। ওটিপি দিয়ে নিবন্ধন সম্পন্ন করুন।`
          : `A 6-digit OTP has been sent to ${cleanRegEmail}. Enter the OTP to complete registration.`
      );
      setStep('verify-otp');
    } catch (err: any) {
      if (import.meta.env.DEV) {
        console.error(err);
      }
      setError(
        isBn
          ? 'অ্যাকাউন্ট তৈরিতে সমস্যা হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।'
          : 'Error creating account. Please try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  // Dedicated Full-Screen Forgot Password Screen (not a popup/modal)
  if (showForgotPassword) {
    return (
      <ForgotPasswordModal
        isOpen={true}
        onClose={() => setShowForgotPassword(false)}
        onLoginSuccess={(loggedInUser) => {
          executeLogin(loggedInUser, loggedInUser.activeSessionToken, true);
        }}
        locateUser={locateUser}
        appConfig={appConfig}
        darkMode={isDark}
        appLanguage={currentLang}
      />
    );
  }

  return (
    <div
      className={`min-h-screen w-full flex flex-col relative overflow-x-hidden font-sans select-none transition-colors duration-200 ${
        isDark ? 'bg-[#0B1120] text-slate-100' : 'bg-white text-slate-900'
      }`}
      id="login-container"
    >
      {/* 1. TOP HEADER SECTION WITH GREEN GRADIENT & WAVES */}
      <div
        className={`relative w-full bg-gradient-to-b ${
          isDark
            ? 'from-[#06331C] via-[#084426] to-[#0A522E]'
            : 'from-[#094828] via-[#0B5C33] to-[#0D6B3C]'
        } text-white pt-safe sm:pt-4 pb-12 sm:pb-16 px-4 overflow-hidden shadow-lg transition-colors duration-200`}
      >
        {/* Subtle decorative background silhouettes / landscape */}
        <div className="absolute inset-0 opacity-15 pointer-events-none mix-blend-overlay">
          <svg className="w-full h-full object-cover" viewBox="0 0 800 400" fill="currentColor" preserveAspectRatio="none">
            <path d="M0,280 L40,260 L80,280 L120,250 L160,270 L200,240 L240,270 L280,230 L320,260 L360,240 L400,260 L440,250 L480,270 L520,240 L560,260 L600,230 L640,270 L680,250 L720,270 L760,240 L800,260 L800,400 L0,400 Z" />
            <rect x="30" y="160" width="35" height="120" />
            <rect x="75" y="140" width="40" height="140" />
            <polygon points="95,90 80,140 110,140" />
            <rect x="130" y="170" width="30" height="110" />
            <rect x="180" y="130" width="45" height="150" />
            <rect x="240" y="150" width="35" height="130" />
            <rect x="290" y="180" width="40" height="100" />
            <rect x="350" y="140" width="50" height="140" />
            <polygon points="375,100 355,140 395,140" />
          </svg>
        </div>

        {/* Top Control Bar: Left BNB Security Gateway pill, Right Language & Theme buttons */}
        <div className="max-w-md mx-auto w-full flex items-center justify-between relative z-20 mb-4 sm:mb-6">
          {/* Left: BNB Security Gateway pill (Non-clickable security indicator) */}
          <div
            className={`inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 rounded-full border shadow-xs select-none transition-colors ${
              isDark
                ? 'bg-slate-900/90 text-emerald-300 border-emerald-500/40'
                : 'bg-white/95 text-emerald-900 border-emerald-400/30'
            }`}
            title={isBn ? 'সিকিউরিটি গেটওয়ে' : 'Security Gateway'}
          >
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
            <span className="text-[11px] sm:text-xs font-black tracking-tight">
              {isBn ? 'BNB সিকিউরিটি গেটওয়ে' : 'BNB Security Gateway'}
            </span>
          </div>

          {/* Right: Language (English / বাংলা) & Theme (Dark / Light) toggle buttons */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-no-translate="true"
              onClick={handleToggleLanguage}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-[11px] sm:text-xs font-black shadow-xs active:scale-95 transition cursor-pointer ${
                isDark
                  ? 'bg-slate-900/90 text-slate-100 border-slate-700 hover:bg-slate-800'
                  : 'bg-white text-slate-800 border-slate-200/90 hover:bg-slate-50'
              }`}
            >
              <Globe className="w-3.5 h-3.5 text-emerald-500" />
              <span>{isBn ? 'English' : 'বাংলা'}</span>
            </button>
            <button
              type="button"
              onClick={handleToggleTheme}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-[11px] sm:text-xs font-black shadow-xs active:scale-95 transition cursor-pointer ${
                isDark
                  ? 'bg-slate-900/90 text-amber-300 border-slate-700 hover:bg-slate-800'
                  : 'bg-white text-slate-800 border-slate-200/90 hover:bg-slate-50'
              }`}
            >
              {isDark ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                  <span>{isBn ? 'সাদা মোড' : 'Light'}</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-amber-500 fill-amber-400" />
                  <span>{isBn ? 'ডার্ক মোড' : 'Dark'}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Center: Official BNB Emblem inside Black Square Frame + Brand Typography */}
        <div className="max-w-md mx-auto w-full flex flex-col items-center justify-center text-center relative z-20 mt-1">
          {/* Black Square Logo Box */}
          <div className="w-[78px] h-[78px] sm:w-[86px] sm:h-[86px] bg-black border border-neutral-700/80 rounded-xl shadow-xl flex items-center justify-center p-2 mb-3">
            {appConfig?.logoUrl ? (
              <img
                src={appConfig.logoUrl}
                alt="BNB Logo"
                className="w-full h-full object-contain filter drop-shadow-md"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center">
                <BNBLogo size={58} variant="white" />
              </div>
            )}
          </div>

          {/* Typography: BNB BUSINESS NETWORK BANGLADESH */}
          <div className="space-y-0.5">
            <h1 className="flex items-center justify-center text-white drop-shadow-md leading-none">
              <span className="font-serif italic font-extrabold text-2xl sm:text-3xl text-white mr-1.5">
                BNB
              </span>
              <span className="font-sans font-black text-lg sm:text-xl tracking-wider text-white uppercase">
                BUSINESS NETWORK
              </span>
            </h1>
            <div className="text-emerald-200 text-xs sm:text-[13px] font-black tracking-[0.38em] text-center uppercase drop-shadow-sm mt-0.5">
              BANGLADESH
            </div>
          </div>
        </div>

        {/* Organic Multi-Layered Curved Waves at the bottom of the Header */}
        <div className="absolute bottom-0 left-0 right-0 w-full overflow-hidden leading-none z-10 pointer-events-none">
          <svg
            className="relative block w-full h-8 sm:h-12"
            viewBox="0 0 1200 120"
            preserveAspectRatio="none"
          >
            {/* Background wave shadow layer */}
            <path
              d="M0,0 C150,90 350,-20 500,60 C650,140 900,10 1200,50 L1200,120 L0,120 Z"
              fill={isDark ? 'rgba(6, 78, 59, 0.5)' : 'rgba(16, 114, 61, 0.45)'}
            />
            {/* Foreground crisp wave matching body background */}
            <path
              d="M0,35 C180,105 380,10 550,75 C720,135 950,25 1200,65 L1200,120 L0,120 Z"
              fill={isDark ? '#0B1120' : '#FFFFFF'}
            />
          </svg>
        </div>
      </div>

      {/* 2. MIDDLE CONTENT SECTION */}
      <div className="w-full flex-1 flex flex-col justify-start items-center px-4 pt-1 pb-6 z-20">
        <div className="max-w-md w-full space-y-4">
          {/* Unified Segmented Navigation Card — ONLY on Page 1 (info / register-details), hidden on OTP & PIN pages */}
          {(step === 'info' || step === 'register-details') && (
            <div
              className={`rounded-2xl overflow-hidden shadow-xs border transition-colors ${
                isDark ? 'bg-slate-900/95 border-slate-800' : 'bg-[#F1F5F9] border-slate-200/90'
              }`}
            >
              {/* Primary Row: Login | Register */}
              <div className="grid grid-cols-2 p-1.5 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setIsRegistering(false);
                    setStep('info');
                    setError('');
                    setExistingAccountConflict(null);
                    setSuccessMessage('');
                  }}
                  className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-black transition-all flex items-center justify-center gap-2 cursor-pointer ${
                    !isRegistering && step !== 'register-details'
                      ? isDark
                        ? 'bg-slate-950 text-emerald-400 border border-emerald-500/70 shadow-xs'
                        : 'bg-white text-emerald-950 border border-emerald-600/80 shadow-xs'
                      : isDark
                      ? 'text-slate-400 hover:text-slate-100 bg-transparent border border-transparent'
                      : 'text-slate-600 hover:text-slate-900 bg-transparent border border-transparent'
                  }`}
                >
                  <LogIn className="w-4 h-4 stroke-[2.2]" />
                  <span>{isBn ? 'লগইন করুন' : 'Login'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsRegistering(true);
                    setStep('info');
                    setRegEmail('');
                    setError('');
                    setExistingAccountConflict(null);
                    setSuccessMessage('');
                  }}
                  className={`py-2.5 px-3 rounded-xl text-xs sm:text-sm font-black transition-all flex items-center justify-center gap-2 cursor-pointer ${
                    isRegistering || step === 'register-details'
                      ? isDark
                        ? 'bg-slate-950 text-emerald-400 border border-emerald-500/70 shadow-xs'
                        : 'bg-white text-emerald-950 border border-emerald-600/80 shadow-xs'
                      : isDark
                      ? 'text-slate-400 hover:text-slate-100 bg-transparent border border-transparent'
                      : 'text-slate-600 hover:text-slate-900 bg-transparent border border-transparent'
                  }`}
                >
                  <UserPlus className="w-4 h-4 stroke-[2.2]" />
                  <span>{isBn ? 'নিবন্ধন করুন' : 'Register'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Session invalidated / automatic logout alert from another device or admin */}
          {sessionInvalidatedNotice && (
            <div
              className={`text-xs p-3.5 rounded-2xl font-bold flex items-start gap-2.5 shadow-xs border ${
                isDark
                  ? 'bg-amber-950/70 border-amber-700/80 text-amber-200'
                  : 'bg-amber-50 border-amber-300 text-amber-900'
              }`}
            >
              <AlertTriangle className={`w-4 h-4 shrink-0 mt-0.5 ${isDark ? 'text-amber-400' : 'text-amber-600'}`} />
              <span className="leading-relaxed">{sessionInvalidatedNotice}</span>
            </div>
          )}

          {/* Feedback messages */}
          {error && (
            <div
              className={`text-xs p-3.5 rounded-2xl font-bold flex flex-col gap-2.5 shadow-xs animate-fade-in border ${
                isDark
                  ? 'bg-rose-950/60 border-rose-800/80 text-rose-200'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className={`w-4 h-4 shrink-0 mt-0.5 ${isDark ? 'text-rose-400' : 'text-rose-600'}`} />
                <span className="leading-relaxed">{error}</span>
              </div>
              {gpsErrorCode && (
                <div className="flex flex-wrap gap-2 pt-0.5">
                  {gpsErrorCode === 'GPS_DISABLED' && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (isAndroidNativeApp()) {
                          await openDeviceLocationSettings();
                        } else if (step === 'member-pin' && memberPinInput.length === 4) {
                          handleVerifyMemberPin(undefined, memberPinInput);
                        } else if (step === 'password-pin' && passwordPinInput.length === 4) {
                          handleVerifyPasswordPinLogin(undefined, passwordPinInput);
                        } else if (step === 'admin-pin' && adminPinInput.length === 4) {
                          handleVerifyAdminPin(undefined, adminPinInput);
                        }
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-[#0B532C] hover:bg-[#084223] active:bg-[#06331B] text-white text-xs font-black shadow-xs transition active:scale-95 cursor-pointer"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      <span>{isBn ? 'লোকেশন চালু করুন' : 'Turn On Location'}</span>
                    </button>
                  )}
                  {gpsErrorCode === 'PERMANENTLY_DENIED' && (
                    <button
                      type="button"
                      onClick={async () => {
                        if (isAndroidNativeApp()) {
                          await openAppLocationSettings();
                        } else if (step === 'member-pin' && memberPinInput.length === 4) {
                          handleVerifyMemberPin(undefined, memberPinInput);
                        } else if (step === 'password-pin' && passwordPinInput.length === 4) {
                          handleVerifyPasswordPinLogin(undefined, passwordPinInput);
                        } else if (step === 'admin-pin' && adminPinInput.length === 4) {
                          handleVerifyAdminPin(undefined, adminPinInput);
                        }
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-[#0B532C] hover:bg-[#084223] active:bg-[#06331B] text-white text-xs font-black shadow-xs transition active:scale-95 cursor-pointer"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      <span>{isBn ? 'অ্যাপ সেটিংস খুলুন' : 'Open App Settings'}</span>
                    </button>
                  )}
                  {gpsErrorCode === 'PERMISSION_DENIED' && (
                    <button
                      type="button"
                      onClick={async () => {
                        const st = await checkLocationStatus().catch(() => null);
                        if (st?.isNativeAndroid && !st.gpsEnabled) {
                          setGpsErrorCode('GPS_DISABLED');
                          await openDeviceLocationSettings();
                          return;
                        }
                        if (st?.isNativeAndroid && st.permanentlyDenied && !st.permissionGranted) {
                          setGpsErrorCode('PERMANENTLY_DENIED');
                          await openAppLocationSettings();
                          return;
                        }
                        if (step === 'member-pin' && memberPinInput.length === 4) {
                          handleVerifyMemberPin(undefined, memberPinInput);
                        } else if (step === 'password-pin' && passwordPinInput.length === 4) {
                          handleVerifyPasswordPinLogin(undefined, passwordPinInput);
                        } else if (step === 'admin-pin' && adminPinInput.length === 4) {
                          handleVerifyAdminPin(undefined, adminPinInput);
                        } else {
                          setError('');
                          setGpsErrorCode(null);
                        }
                      }}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-[#0B532C] hover:bg-[#084223] active:bg-[#06331B] text-white text-xs font-black shadow-xs transition active:scale-95 cursor-pointer"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      <span>{isBn ? 'লোকেশন অনুমতি দিন' : 'Allow Location'}</span>
                    </button>
                  )}
                </div>
              )}
              {isRegistering && existingAccountConflict && (
                <button
                  type="button"
                  onClick={() => {
                    setIsRegistering(false);
                    setStep('info');
                    setError('');
                    setGpsErrorCode(null);
                    setExistingAccountConflict(null);
                    setSuccessMessage('');
                  }}
                  className="self-start inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-[#0B532C] hover:bg-[#084223] active:bg-[#06331B] text-white text-xs font-black shadow-xs transition active:scale-95 cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>{isBn ? 'লগইন করুন' : 'Switch to Login'}</span>
                </button>
              )}
            </div>
          )}

          {/* Success feedback banner */}
          {successMessage && !error && (
            <div
              className={`text-xs p-3.5 rounded-2xl font-bold flex items-start gap-2 shadow-xs border ${
                isDark
                  ? 'bg-emerald-950/60 border-emerald-700/70 text-emerald-200'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}
            >
              <CheckCircle2 className={`w-4 h-4 shrink-0 mt-0.5 ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`} />
              <span className="leading-relaxed">{successMessage}</span>
            </div>
          )}

          {/* FORM VIEW ROUTING */}
          <AnimatePresence>
            {step === 'member-pin' ? (
              /* CLEAN MEMBER 4-DIGIT PIN STEP (GPS enforcement runs silently behind the scenes) */
              <motion.div
                key="member-pin-step"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.08 }}
                className="space-y-4 pt-3"
              >
                <form onSubmit={handleVerifyMemberPin} className="space-y-4">
                  <div>
                    <div className="flex items-center justify-between mb-2 px-1">
                      <label className={`block text-xs sm:text-sm font-extrabold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                        {isBn ? '৪ সংখ্যার পিন কোড' : '4-Digit Security PIN'}
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowMemberPin((v) => !v)}
                        className={`text-[11px] font-bold flex items-center gap-1 cursor-pointer ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}
                      >
                        {showMemberPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        <span>{showMemberPin ? (isBn ? 'লুকান' : 'Hide') : (isBn ? 'দেখুন' : 'Show')}</span>
                      </button>
                    </div>
                    <input
                      type={showMemberPin ? 'text' : 'password'}
                      inputMode="numeric"
                      autoFocus
                      required
                      maxLength={4}
                      value={memberPinInput}
                      onChange={(e) => {
                        const val = convertBengaliToEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 4);
                        setMemberPinInput(val);
                        if (error) setError('');
                        if (gpsErrorCode) setGpsErrorCode(null);
                        if (val.length === 4) {
                          handleVerifyMemberPin(undefined, val);
                        }
                      }}
                      placeholder="• • • •"
                      className={`w-full py-3.5 px-5 border-2 rounded-full text-center font-mono text-2xl font-black tracking-[0.5em] focus:outline-none focus:ring-4 focus:ring-emerald-500/15 shadow-2xs transition-colors ${
                        isDark
                          ? 'bg-slate-900 border-slate-700 text-white placeholder-slate-500 focus:border-emerald-500'
                          : 'bg-white border-slate-200 text-slate-950 placeholder-slate-400 focus:border-emerald-600'
                      }`}
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full bg-[#0B532C] hover:bg-[#084223] active:bg-[#06331B] text-white font-black py-4 px-6 rounded-full text-sm sm:text-base shadow-md flex items-center justify-center gap-2.5 transition-all cursor-pointer active:scale-98"
                  >
                    {loading ? (
                      <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <>
                        <Lock className="w-4 h-4 stroke-[2.5]" />
                        <span>{isBn ? 'লগইন করুন' : 'Log In'}</span>
                        <ArrowRight className="w-5 h-5 stroke-[2.5]" />
                      </>
                    )}
                  </button>

                  <div className="flex justify-center pt-1">
                    <button
                      type="button"
                      onClick={() => setShowPinRecoverySheet(true)}
                      className={`py-2.5 px-6 rounded-full border text-xs font-black transition cursor-pointer ${
                        isDark
                          ? 'border-slate-700 bg-slate-900 text-emerald-400 hover:bg-slate-800'
                          : 'border-emerald-200 bg-emerald-50/70 text-[#0B532C] hover:bg-emerald-50'
                      }`}
                    >
                      {isBn ? 'পিন ভুলে গেছেন?' : 'Forgot PIN?'}
                    </button>
                  </div>
                </form>
              </motion.div>
            ) : step === 'password-pin' ? (
              /* CLEAN 4-DIGIT PIN STEP AFTER PASSWORD ENTRY (Zero OTP cost, mandatory GPS) */
              <motion.div
                key="password-pin-step"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.08 }}
                className="space-y-4 pt-3"
              >
                <form onSubmit={handleVerifyPasswordPinLogin} className="space-y-4">
                  <div>
                    <div className="flex items-center justify-between mb-2 px-1">
                      <label className={`block text-xs sm:text-sm font-extrabold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                        {isBn ? '৪ সংখ্যার পিন কোড' : '4-Digit Security PIN'}
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowPasswordPin((v) => !v)}
                        className={`text-[11px] font-bold flex items-center gap-1 cursor-pointer ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}
                      >
                        {showPasswordPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        <span>{showPasswordPin ? (isBn ? 'লুকান' : 'Hide') : (isBn ? 'দেখুন' : 'Show')}</span>
                      </button>
                    </div>
                    <input
                      type={showPasswordPin ? 'text' : 'password'}
                      inputMode="numeric"
                      autoFocus
                      required
                      maxLength={4}
                      value={passwordPinInput}
                      onChange={(e) => {
                        const val = convertBengaliToEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 4);
                        setPasswordPinInput(val);
                        if (error) setError('');
                        if (gpsErrorCode) setGpsErrorCode(null);
                        if (val.length === 4) {
                          handleVerifyPasswordPinLogin(undefined, val);
                        }
                      }}
                      placeholder="• • • •"
                      className={`w-full py-3.5 px-5 border-2 rounded-full text-center font-mono text-2xl font-black tracking-[0.5em] focus:outline-none focus:ring-4 focus:ring-emerald-500/15 shadow-2xs transition-colors ${
                        isDark
                          ? 'bg-slate-900 border-slate-700 text-white placeholder-slate-500 focus:border-emerald-500'
                          : 'bg-white border-slate-200 text-slate-950 placeholder-slate-400 focus:border-emerald-600'
                      }`}
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full bg-[#0B532C] hover:bg-[#084223] active:bg-[#06331B] disabled:opacity-60 text-white font-black py-4 px-6 rounded-full text-sm sm:text-base shadow-md flex items-center justify-center gap-2.5 transition-all cursor-pointer active:scale-98"
                  >
                    {loading ? (
                      <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <>
                        <Lock className="w-4 h-4 stroke-[2.5]" />
                        <span>{isBn ? 'লগইন করুন' : 'Log In'}</span>
                        <ArrowRight className="w-5 h-5 stroke-[2.5]" />
                      </>
                    )}
                  </button>

                  <div className="flex items-center justify-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setPasswordPinInput('');
                        setError('');
                        setStep('info');
                      }}
                      className={`py-2.5 px-5 rounded-full border text-xs font-bold transition cursor-pointer ${
                        isDark
                          ? 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {isBn ? 'পেছনে যান' : 'Back'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowPinRecoverySheet(true)}
                      className={`py-2.5 px-5 rounded-full border text-xs font-black transition cursor-pointer ${
                        isDark
                          ? 'border-slate-700 bg-slate-900 text-emerald-400 hover:bg-slate-800'
                          : 'border-emerald-200 bg-emerald-50/70 text-[#0B532C] hover:bg-emerald-50'
                      }`}
                    >
                      {isBn ? 'পিন ভুলে গেছেন?' : 'Forgot PIN?'}
                    </button>
                  </div>
                </form>
              </motion.div>
            ) : step === 'awaiting-primary-approval' ? (
              /* WAITING FOR PRIMARY DEVICE APPROVAL */
              <motion.div
                key="awaiting-primary-approval"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.12 }}
                className="space-y-4 pt-2"
              >
                <div className={`rounded-2xl border p-5 text-center space-y-3 ${
                  isDark ? 'bg-slate-900 border-emerald-800/70' : 'bg-emerald-50/70 border-emerald-200'
                }`}>
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-[#0B532C] text-white flex items-center justify-center shadow-sm">
                    <Smartphone className="w-7 h-7 animate-pulse" />
                  </div>
                  <h3 className={`text-base font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
                    {isBn ? 'মেইন ডিভাইসের অনুমতির অপেক্ষায়' : 'Waiting for Primary Device Approval'}
                  </h3>
                  <p className={`text-xs font-medium leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                    {isBn
                      ? 'নিরাপত্তার জন্য আপনার মেইন (প্রথম লগইনকৃত) ডিভাইসে একটি অনুমোদনের বার্তা পাঠানো হয়েছে। সেখান থেকে "অনুমতি দিন" বাটনে চাপ দিলে এই ডিভাইসে অটোমেটিক লগইন হয়ে যাবে।'
                      : 'A login approval request has been sent to your primary device. Once approved there, this device will log in automatically.'}
                  </p>
                  {approvalDeviceSummary && (
                    <p className={`text-[11px] font-bold px-3 py-1.5 rounded-lg inline-block ${
                      isDark ? 'bg-slate-800 text-emerald-300' : 'bg-white text-emerald-900 border border-emerald-200'
                    }`}>
                      📱 {approvalDeviceSummary}
                    </p>
                  )}
                  <div className="flex items-center justify-center gap-2 pt-1 text-xs font-black text-emerald-700 dark:text-emerald-400">
                    <div className="w-4 h-4 border-2 border-emerald-600 border-t-transparent rounded-full animate-spin" />
                    <span className="font-mono">{formatCountdown(approvalCountdownSecs)}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCancelDeviceApproval}
                  className={`w-full py-3 rounded-full border text-xs font-black transition cursor-pointer ${
                    isDark
                      ? 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {isBn ? 'অনুরোধ বাতিল করুন' : 'Cancel Request'}
                </button>
              </motion.div>
            ) : step === 'reset-two-step' ? (
              /* RESET / SET 8-DIGIT TWO-STEP VERIFICATION PASSWORD */
              <motion.div
                key="reset-two-step-step"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.08 }}
                className="space-y-4 pt-2"
              >
                <div className="text-center space-y-1">
                  <div className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-black ${
                    isDark ? 'bg-emerald-950/70 border-emerald-700 text-emerald-300' : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  }`}>
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>{isBn ? 'টু-স্টেপ পাসওয়ার্ড রিসেট' : 'Reset Two-Step Password'}</span>
                  </div>
                  <p className={`text-xs font-medium ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                    {resetTwoStepStage === 'send'
                      ? (isBn ? 'আপনার নিবন্ধিত Gmail যাচাই করে নতুন পাসওয়ার্ড সেট করুন (পিন অপরিবর্তিত থাকবে)।' : 'Verify your registered Gmail to set a new password (your PIN remains unchanged).')
                      : resetTwoStepStage === 'verify'
                      ? (isBn ? 'আপনার Gmail-এ পাঠানো ৬ সংখ্যার OTP কোডটি লিখুন।' : 'Enter the 6-digit OTP code sent to your Gmail.')
                      : (isBn ? 'নাম, সংখ্যা বা চিহ্নসহ সর্বনিম্ন ৬ অক্ষরের নতুন পাসওয়ার্ড দিন।' : 'Create a new Two-Step password (min 6 characters).')}
                  </p>
                </div>

                {resetTwoStepStage === 'send' && (
                  <form onSubmit={handleResetTwoStepSendOtp} className="space-y-3.5">
                    <div className="relative">
                      <div className={`absolute inset-y-0 left-0 pl-4.5 flex items-center pointer-events-none ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>
                        <Mail className="w-5 h-5" />
                      </div>
                      <input
                        type="email"
                        required
                        value={resetTwoStepEmail}
                        onChange={(e) => setResetTwoStepEmail(e.target.value)}
                        placeholder={isBn ? 'নিবন্ধিত Gmail লিখুন' : 'Enter registered Gmail'}
                        className={`w-full pl-13 pr-5 py-3.5 border-2 rounded-full text-xs sm:text-sm font-bold focus:outline-none ${
                          isDark ? 'bg-slate-900 border-slate-700 text-white focus:border-emerald-500' : 'bg-white border-slate-200 text-slate-950 focus:border-emerald-600'
                        }`}
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={loading || otpCooldownSecs > 0}
                      className="w-full bg-[#0B532C] hover:bg-[#084223] disabled:opacity-60 text-white font-black py-3.5 px-6 rounded-full text-sm shadow-md flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {loading ? (
                        <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      ) : otpCooldownSecs > 0 ? (
                        <>
                          <Clock className="w-4 h-4" />
                          <span>{isBn ? `অপেক্ষা করুন (${formatCountdown(otpCooldownSecs)})` : `Wait (${formatCountdown(otpCooldownSecs)})`}</span>
                        </>
                      ) : (
                        <>
                          <span>{isBn ? 'যাচাই ওটিপি পাঠান' : 'Send Verification OTP'}</span>
                          <ArrowRight className="w-4 h-4" />
                        </>
                      )}
                    </button>
                  </form>
                )}

                {resetTwoStepStage === 'verify' && (
                  <form onSubmit={handleResetTwoStepVerifyOtp} className="space-y-3.5">
                    <input
                      type="text"
                      inputMode="numeric"
                      autoFocus
                      required
                      maxLength={6}
                      value={resetTwoStepOtp}
                      onChange={(e) => setResetTwoStepOtp(convertBengaliToEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 6))}
                      placeholder="• • • • • •"
                      className={`w-full py-3.5 px-5 border-2 rounded-full text-center font-mono text-xl font-black tracking-widest focus:outline-none ${
                        isDark ? 'bg-slate-900 border-slate-700 text-white focus:border-emerald-500' : 'bg-white border-slate-200 text-slate-950 focus:border-emerald-600'
                      }`}
                    />
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full bg-[#0B532C] hover:bg-[#084223] text-white font-black py-3.5 px-6 rounded-full text-sm shadow-md flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {loading ? <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <span>{isBn ? 'ওটিপি যাচাই করুন' : 'Verify OTP'}</span>}
                    </button>
                  </form>
                )}

                {resetTwoStepStage === 'set_new' && (
                  <form onSubmit={handleResetTwoStepSaveNew} className="space-y-3.5">
                    <div className="relative">
                      <input
                        type={showResetTwoStepPass ? 'text' : 'password'}
                        autoFocus
                        required
                        minLength={6}
                        maxLength={64}
                        value={resetTwoStepNewPass}
                        onChange={(e) => setResetTwoStepNewPass(e.target.value)}
                        placeholder={isBn ? 'নতুন পাসওয়ার্ড (নাম/সংখ্যা/চিহ্ন, ৬+ অক্ষর)' : 'New password (min 6 chars)'}
                        className={`w-full pl-5 pr-12 py-3.5 border-2 rounded-full text-center text-sm font-bold focus:outline-none ${
                          isDark ? 'bg-slate-900 border-slate-700 text-white focus:border-emerald-500' : 'bg-white border-slate-200 text-slate-950 focus:border-emerald-600'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowResetTwoStepPass((v) => !v)}
                        className="absolute inset-y-0 right-0 pr-4 flex items-center text-slate-500 cursor-pointer"
                      >
                        {showResetTwoStepPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <input
                      type={showResetTwoStepPass ? 'text' : 'password'}
                      required
                      minLength={6}
                      maxLength={64}
                      value={resetTwoStepConfirmPass}
                      onChange={(e) => setResetTwoStepConfirmPass(e.target.value)}
                      placeholder={isBn ? 'পুনরায় নতুন পাসওয়ার্ড দিন' : 'Confirm new password'}
                      className={`w-full px-5 py-3.5 border-2 rounded-full text-center text-sm font-bold focus:outline-none ${
                        isDark ? 'bg-slate-900 border-slate-700 text-white focus:border-emerald-500' : 'bg-white border-slate-200 text-slate-950 focus:border-emerald-600'
                      }`}
                    />
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full bg-[#0B532C] hover:bg-[#084223] text-white font-black py-3.5 px-6 rounded-full text-sm shadow-md flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {loading ? <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" /> : <span>{isBn ? 'পাসওয়ার্ড সংরক্ষণ করুন' : 'Save New Password'}</span>}
                    </button>
                  </form>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setStep('info');
                    setResetTwoStepStage('send');
                    setError('');
                    setSuccessMessage('');
                  }}
                  className={`w-full py-2.5 rounded-full border text-xs font-bold cursor-pointer ${
                    isDark ? 'border-slate-700 bg-slate-900 text-slate-200' : 'border-slate-300 bg-white text-slate-700'
                  }`}
                >
                  {isBn ? 'লগইনে ফিরে যান' : 'Back to Login'}
                </button>
              </motion.div>
            ) : step === 'admin-pin' ? (
              /* MAIN ADMIN 4-DIGIT PIN VERIFICATION STEP (AFTER GMAIL OTP) */
              <motion.div
                key="admin-pin-step"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.08 }}
                className="space-y-4 pt-2"
              >
                <div className="text-center space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-900 text-[11px] font-black">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                    <span>{isBn ? 'মেইন এডমিন ২-স্তরের নিরাপত্তা যাচাই' : 'Main Admin 2-Step Verification'}</span>
                  </div>
                  <h3 className={`text-base font-black ${isDark ? 'text-white' : 'text-slate-900'}`}>
                    {adminHasPinSet
                      ? (isBn ? '৪ সংখ্যার এডমিন পিন দিন' : 'Enter 4-Digit Main Admin PIN')
                      : (isBn ? 'নতুন ৪ সংখ্যার এডমিন পিন সেট করুন' : 'Set 4-Digit Main Admin PIN')}
                  </h3>
                  <p className={`text-xs font-medium ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                    {isBn ? (
                      <>
                        জিমেইল ওটিপি যাচাই সম্পন্ন (<span className="font-mono font-bold text-emerald-700">{adminPendingUser?.email || email}</span>)। মেইন এডমিন প্যানেল খুলতে ৪ সংখ্যার পিন যাচাই করুন।
                      </>
                    ) : (
                      <>
                        Gmail OTP verified (<span className="font-mono font-bold text-emerald-700">{adminPendingUser?.email || email}</span>). Enter your 4-digit PIN to unlock the Main Admin Panel.
                      </>
                    )}
                  </p>
                </div>

                <form onSubmit={handleVerifyAdminPin} className="space-y-4">
                  <div>
                    <div className="flex items-center justify-between mb-1.5 px-1">
                      <label className={`block text-xs font-extrabold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                        {adminHasPinSet
                          ? (isBn ? 'এডমিন সিকিউরিটি পিন (৪ সংখ্যা)' : 'Admin Security PIN (4 Digits)')
                          : (isBn ? 'নতুন এডমিন পিন (৪ সংখ্যা)' : 'New Admin PIN (4 Digits)')}
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowAdminPin((v) => !v)}
                        className={`text-[11px] font-bold flex items-center gap-1 cursor-pointer ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}
                      >
                        {showAdminPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        <span>{showAdminPin ? (isBn ? 'লুকান' : 'Hide') : (isBn ? 'দেখুন' : 'Show')}</span>
                      </button>
                    </div>
                    <input
                      type={showAdminPin ? 'text' : 'password'}
                      inputMode="numeric"
                      autoFocus
                      required
                      maxLength={4}
                      value={adminPinInput}
                      onChange={(e) => {
                        const val = convertBengaliToEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 4);
                        setAdminPinInput(val);
                        if (error) setError('');
                        if (gpsErrorCode) setGpsErrorCode(null);
                        if (adminHasPinSet && val.length === 4) {
                          handleVerifyAdminPin(undefined, val);
                        }
                      }}
                      placeholder="• • • •"
                      className={`w-full py-3.5 px-5 border-2 rounded-full text-center font-mono text-2xl font-black tracking-[0.5em] focus:outline-none focus:ring-4 focus:ring-emerald-500/15 shadow-2xs transition-colors ${
                        isDark
                          ? 'bg-slate-900 border-slate-700 text-white placeholder-slate-500 focus:border-emerald-500'
                          : 'bg-white border-slate-200 text-slate-950 placeholder-slate-400 focus:border-emerald-600'
                      }`}
                    />
                  </div>

                  {!adminHasPinSet && (
                    <div>
                      <label className={`block text-xs font-extrabold mb-1.5 px-1 ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                        {isBn ? 'পুনরায় ৪ সংখ্যার পিন নিশ্চিত করুন' : 'Confirm 4-Digit Admin PIN'}
                      </label>
                      <input
                        type={showAdminPin ? 'text' : 'password'}
                        inputMode="numeric"
                        required
                        maxLength={4}
                        value={adminPinConfirmInput}
                        onChange={(e) => {
                          const val = convertBengaliToEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 4);
                          setAdminPinConfirmInput(val);
                          if (error) setError('');
                        }}
                        placeholder="• • • •"
                        className={`w-full py-3.5 px-5 border-2 rounded-full text-center font-mono text-2xl font-black tracking-[0.5em] focus:outline-none focus:ring-4 focus:ring-emerald-500/15 shadow-2xs transition-colors ${
                          isDark
                            ? 'bg-slate-900 border-slate-700 text-white placeholder-slate-500 focus:border-emerald-500'
                            : 'bg-white border-slate-200 text-slate-950 placeholder-slate-400 focus:border-emerald-600'
                        }`}
                      />
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full bg-[#0B532C] hover:bg-[#084223] active:bg-[#06331B] text-white font-black py-4 px-6 rounded-full text-sm sm:text-base shadow-md flex items-center justify-center gap-2.5 transition-all cursor-pointer active:scale-98"
                  >
                    {loading ? (
                      <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <>
                        <Lock className="w-4 h-4 stroke-[2.5]" />
                        <span>
                          {adminHasPinSet
                            ? (isBn ? 'পিন যাচাই করে এডমিন প্যানেল খুলুন' : 'Verify PIN & Open Admin Panel')
                            : (isBn ? 'পিন সেট করে এডমিন প্যানেল খুলুন' : 'Set PIN & Open Admin Panel')}
                        </span>
                        <ArrowRight className="w-5 h-5 stroke-[2.5]" />
                      </>
                    )}
                  </button>

                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setShowForgotPassword(true)}
                      className={`flex-1 py-2.5 rounded-full border text-xs font-bold transition cursor-pointer ${
                        isDark
                          ? 'border-slate-700 bg-slate-900 text-emerald-400 hover:bg-slate-800'
                          : 'border-slate-300 bg-white text-emerald-800 hover:bg-slate-50'
                      }`}
                    >
                      {isBn ? 'পিন ভুলে গেছেন? রিসেট করুন' : 'Forgot PIN? Reset'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        clearStoredAdminToken();
                        setAdminPendingUser(null);
                        setAdminOtpToken('');
                        setAdminPinInput('');
                        setAdminPinConfirmInput('');
                        setStep('info');
                        setError('');
                        setSuccessMessage('');
                      }}
                      className={`flex-1 py-2.5 rounded-full border text-xs font-bold transition cursor-pointer ${
                        isDark
                          ? 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {isBn ? 'ইমেইল পরিবর্তন' : 'Change Email'}
                    </button>
                  </div>
                </form>
              </motion.div>
            ) : step === 'verify-otp' ? (
              /* PAGE 2: CLEAN 6-DIGIT GMAIL OTP VERIFICATION STEP (No Login/Register bar, matches Page 3 PIN design) */
              <motion.div
                key="otp-step"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.08 }}
                className="space-y-4 pt-3"
              >
                <form onSubmit={handleVerifyOtp} className="space-y-4">
                  <div>
                    <div className="flex items-center justify-between mb-2 px-1">
                      <label className={`block text-xs sm:text-sm font-extrabold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                        {isBn ? '৬ সংখ্যার ওটিপি কোড' : '6-Digit OTP Code'}
                      </label>
                      <span className={`text-[11px] font-mono font-bold ${isDark ? 'text-emerald-400' : 'text-emerald-800'}`}>
                        {deliveryInfo?.deliveredTo || maskLoginEmailDisplay(email)}
                      </span>
                    </div>
                    <input
                      type="text"
                      inputMode="numeric"
                      autoFocus
                      required
                      maxLength={6}
                      value={otpInput}
                      onChange={(e) => {
                        const val = convertBengaliToEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 6);
                        setOtpInput(val);
                        if (error) setError('');
                        if (val.length === 6) {
                          handleVerifyOtp(undefined, val);
                        }
                      }}
                      placeholder="• • • • • •"
                      className={`w-full py-3.5 px-5 border-2 rounded-full text-center font-mono text-2xl font-black tracking-[0.45em] focus:outline-none focus:ring-4 focus:ring-emerald-500/15 shadow-2xs transition-colors ${
                        isDark
                          ? 'bg-slate-900 border-slate-700 text-white placeholder-slate-500 focus:border-emerald-500'
                          : 'bg-white border-slate-200 text-slate-950 placeholder-slate-400 focus:border-emerald-600'
                      }`}
                    />
                    <p className={`mt-2 text-center text-[11px] font-semibold ${isDark ? 'text-emerald-400/80' : 'text-emerald-700'}`}>
                      {isBn
                        ? 'ইনবক্সে না পেলে Gmail-এর Spam বা Promotions ফোল্ডার চেক করুন।'
                        : 'If not in inbox, check your Spam or Promotions folder.'}
                    </p>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full bg-[#0B532C] hover:bg-[#084223] active:bg-[#06331B] disabled:opacity-60 text-white font-black py-4 px-6 rounded-full text-sm sm:text-base shadow-md flex items-center justify-center gap-2.5 transition-all cursor-pointer active:scale-98"
                  >
                    {loading ? (
                      <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <>
                        <Mail className="w-4 h-4 stroke-[2.5]" />
                        <span>{isBn ? 'ওটিপি যাচাই করুন' : 'Verify OTP'}</span>
                        <ArrowRight className="w-5 h-5 stroke-[2.5]" />
                      </>
                    )}
                  </button>

                  <div className="flex items-center justify-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setStep('info');
                        setOtpInput('');
                        setError('');
                        setExistingAccountConflict(null);
                      }}
                      className={`py-2.5 px-5 rounded-full border text-xs font-bold transition cursor-pointer ${
                        isDark
                          ? 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {isBn ? 'পেছনে যান' : 'Back'}
                    </button>
                    <button
                      type="button"
                      onClick={handleSendOtp}
                      disabled={loading || otpCooldownSecs > 0}
                      className={`py-2.5 px-5 rounded-full border text-xs font-black transition cursor-pointer disabled:opacity-60 flex items-center justify-center gap-1.5 ${
                        isDark
                          ? 'border-slate-700 bg-slate-900 text-emerald-400 hover:bg-slate-800'
                          : 'border-emerald-200 bg-emerald-50/70 text-[#0B532C] hover:bg-emerald-50'
                      }`}
                    >
                      {otpCooldownSecs > 0 ? (
                        <>
                          <Clock className="w-3.5 h-3.5" />
                          <span className="font-mono">{formatCountdown(otpCooldownSecs)}</span>
                        </>
                      ) : (
                        <span>{isBn ? 'পুনরায় কোড পাঠান' : 'Resend OTP'}</span>
                      )}
                    </button>
                  </div>
                </form>
              </motion.div>
            ) : !isRegistering ? (
              /* CLEAN UNIFIED LOGIN FORM: Auto-switches OTP (first login / Admin) vs Password + 4-digit PIN (subsequent / devices 2-5) */
              <motion.div
                key="login-form-wrapper"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.08 }}
                className="space-y-4 pt-1"
              >
                <form
                  onSubmit={loginMode === 'password' ? handlePasswordStepNext : handleSendOtp}
                  className="space-y-4"
                >
                  <div>
                    <div className="flex items-center justify-between mb-2 px-1">
                      <label className={`block text-xs sm:text-sm font-extrabold text-left ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                        {isBn ? 'আপনার নিবন্ধিত ইমেইল ঠিকানা' : 'Your Registered Email Address'}
                      </label>
                      {loginMode === 'otp' && otpCooldownSecs > 0 && (
                        <span
                          className={`text-[10.5px] font-bold px-2 py-0.5 rounded-full border ${
                            isDark
                              ? 'text-amber-300 bg-amber-950/70 border-amber-700/70'
                              : 'text-amber-800 bg-amber-50 border-amber-200'
                          }`}
                        >
                          {isBn ? `অপেক্ষা ${formatCountdown(otpCooldownSecs)}` : `Wait ${formatCountdown(otpCooldownSecs)}`}
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <div className={`absolute inset-y-0 left-0 pl-4.5 flex items-center pointer-events-none ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>
                        <Mail className="w-5 h-5 stroke-[2]" />
                      </div>
                      {hasSavedEmailLock && email && email.includes('@') ? (
                        <>
                          <input type="hidden" name="username" autoComplete="username" value={email} readOnly />
                          <div
                            className={`w-full pl-13 pr-20 py-3.5 sm:py-4 border-2 rounded-full text-xs sm:text-sm font-bold font-mono tracking-wide shadow-2xs flex items-center ${
                              isDark
                                ? 'bg-slate-900 border-slate-700 text-white'
                                : 'bg-white border-slate-200/90 text-slate-950'
                            }`}
                          >
                            <span className="truncate">{maskLoginEmailDisplay(email)}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setHasSavedEmailLock(false);
                              setEmail('');
                              setTwoStepPasswordLogin('');
                              setError('');
                              manualPasswordOverrideRef.current = '';
                              manualOtpOverrideRef.current = '';
                            }}
                            className={`absolute inset-y-0 right-0 pr-4 flex items-center text-[11px] font-black cursor-pointer ${
                              isDark ? 'text-emerald-400 hover:text-emerald-300' : 'text-[#0B532C] hover:text-emerald-950'
                            }`}
                          >
                            {isBn ? 'পরিবর্তন' : 'Change'}
                          </button>
                        </>
                      ) : (
                        <input
                          type="email"
                          name="username"
                          autoComplete="username"
                          required
                          value={email}
                          onChange={(e) => {
                            const nextVal = e.target.value;
                            setEmail(nextVal);
                            if (manualPasswordOverrideRef.current && manualPasswordOverrideRef.current !== nextVal.trim().toLowerCase()) {
                              manualPasswordOverrideRef.current = '';
                            }
                            if (error) setError('');
                          }}
                          placeholder={isBn ? 'আপনার নিবন্ধিত ইমেইল লিখুন' : 'Enter your email (e.g. name@gmail.com)'}
                          className={`w-full pl-13 pr-5 py-3.5 sm:py-4 border-2 rounded-full text-xs sm:text-sm font-bold focus:outline-none focus:ring-4 focus:ring-emerald-500/15 shadow-2xs transition-all ${
                            isDark
                              ? 'bg-slate-900 border-slate-700 text-white placeholder-slate-500 focus:border-emerald-500'
                              : 'bg-white border-slate-200/90 text-slate-950 placeholder-slate-400 focus:border-emerald-600'
                          }`}
                        />
                      )}
                    </div>
                  </div>

                  {loginMode === 'password' && (
                    <div>
                      <label className={`block text-xs sm:text-sm font-extrabold text-left mb-1.5 px-1 ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
                        {isBn ? 'পাসওয়ার্ড' : 'Password'}
                      </label>
                      <div className="relative">
                        <div className={`absolute inset-y-0 left-0 pl-4.5 flex items-center pointer-events-none ${isDark ? 'text-emerald-400' : 'text-emerald-700'}`}>
                          <Lock className="w-5 h-5 stroke-[2]" />
                        </div>
                        <input
                          type={showPasswordLogin ? 'text' : 'password'}
                          name="password"
                          autoComplete="current-password"
                          required
                          minLength={6}
                          maxLength={64}
                          value={twoStepPasswordLogin}
                          onChange={(e) => {
                            setTwoStepPasswordLogin(e.target.value);
                            if (error) setError('');
                          }}
                          placeholder={isBn ? 'আপনার পাসওয়ার্ড লিখুন' : 'Enter your password'}
                          className={`w-full pl-13 pr-12 py-3.5 sm:py-4 border-2 rounded-full text-xs sm:text-sm font-bold focus:outline-none focus:ring-4 focus:ring-emerald-500/15 shadow-2xs transition-all ${
                            isDark
                              ? 'bg-slate-900 border-slate-700 text-white placeholder-slate-500 focus:border-emerald-500'
                              : 'bg-white border-slate-200/90 text-slate-950 placeholder-slate-400 focus:border-emerald-600'
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowPasswordLogin((v) => !v)}
                          aria-label={showPasswordLogin ? 'Hide password' : 'Show password'}
                          className={`absolute inset-y-0 right-0 pr-4.5 flex items-center cursor-pointer ${isDark ? 'text-slate-400 hover:text-emerald-400' : 'text-slate-500 hover:text-emerald-700'}`}
                        >
                          {showPasswordLogin ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Remember + Reset Row */}
                  <div className="flex items-center justify-between px-1">
                    <label className={`inline-flex items-center gap-2 text-xs font-bold cursor-pointer select-none ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
                      <input
                        type="checkbox"
                        checked={rememberEmail}
                        onChange={(e) => setRememberEmail(e.target.checked)}
                        className="w-4 h-4 rounded accent-[#0B532C] cursor-pointer"
                      />
                      <span>{isBn ? 'মনে রাখুন' : 'Remember me'}</span>
                    </label>
                    {loginMode === 'password' ? (
                      <button
                        type="button"
                        onClick={() => {
                          setResetTwoStepEmail(email);
                          setResetTwoStepStage('send');
                          setResetTwoStepOtp('');
                          setResetTwoStepNewPass('');
                          setResetTwoStepConfirmPass('');
                          setError('');
                          setSuccessMessage('');
                          setStep('reset-two-step');
                        }}
                        className={`text-xs font-bold underline cursor-pointer ${
                          isDark ? 'text-emerald-400 hover:text-emerald-300' : 'text-emerald-800 hover:text-emerald-950'
                        }`}
                      >
                        {isBn ? 'পাসওয়ার্ড রিসেট?' : 'Reset Password?'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setShowForgotPassword(true)}
                        className={`text-xs font-bold underline cursor-pointer flex items-center gap-1 ${
                          isDark ? 'text-emerald-400 hover:text-emerald-300' : 'text-emerald-800 hover:text-emerald-950'
                        }`}
                      >
                        <span>{isBn ? 'পিন রিসেট করুন' : 'Reset PIN'}</span>
                      </button>
                    )}
                  </div>

                  {/* OTP Cooldown Countdown (only shown when OTP mode is rate-limited) */}
                  {loginMode === 'otp' && otpCooldownSecs > 0 && (
                    <div className={`flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl border text-[11px] font-bold ${
                      isDark ? 'bg-amber-950/50 border-amber-700/70 text-amber-200' : 'bg-amber-50 border-amber-300 text-amber-900'
                    }`}>
                      <span className="flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        <span>{isBn ? 'পরবর্তী ওটিপি পাঠানোর সময়:' : 'Next OTP available in:'}</span>
                      </span>
                      <span className="font-mono text-xs font-black">{formatCountdown(otpCooldownSecs)}</span>
                    </div>
                  )}

                  {/* Primary Action Button */}
                  <button
                    type="submit"
                    disabled={loading || checkingLoginMethod || (loginMode === 'otp' && otpCooldownSecs > 0)}
                    className="w-full bg-[#0B532C] hover:bg-[#084223] active:bg-[#06331B] disabled:opacity-60 text-white font-black py-3.5 sm:py-4 px-6 rounded-full text-sm sm:text-base shadow-md flex items-center justify-center gap-2.5 transition-all cursor-pointer active:scale-98"
                  >
                    {loading || checkingLoginMethod ? (
                      <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    ) : loginMode === 'otp' && otpCooldownSecs > 0 ? (
                      <>
                        <Clock className="w-4 h-4" />
                        <span>{isBn ? `অপেক্ষা করুন (${formatCountdown(otpCooldownSecs)})` : `Wait (${formatCountdown(otpCooldownSecs)})`}</span>
                      </>
                    ) : (
                      <>
                        <span>{isBn ? 'এগিয়ে যান' : 'Continue'}</span>
                        <ArrowRight className="w-5 h-5 stroke-[2.5]" />
                      </>
                    )}
                  </button>
                </form>

                {/* Minimal Quick Services Row (Agent Locations & Helpline) */}
                <div className="pt-2">
                  <div className="flex items-center gap-3 mb-3">
                    <div className={`h-px flex-1 ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />
                    <span className={`text-[11px] font-bold ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                      {isBn ? 'কুইক সার্ভিস' : 'Quick services'}
                    </span>
                    <div className={`h-px flex-1 ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />
                  </div>

                  <div className="grid grid-cols-2 gap-3 max-w-[260px] mx-auto">
                    <button
                      type="button"
                      onClick={() => {
                        setShowAgentLocationsModal(true);
                      }}
                      className={`flex flex-col items-center justify-center gap-1.5 py-3 px-3 rounded-2xl border transition cursor-pointer active:scale-95 ${
                        isDark
                          ? 'bg-slate-900 border-slate-800 text-slate-200 hover:border-emerald-600/70'
                          : 'bg-slate-50/90 border-slate-200/90 text-slate-700 hover:border-emerald-400 hover:bg-emerald-50/40'
                      }`}
                    >
                      <div className={`w-9 h-9 rounded-full flex items-center justify-center ${
                        isDark ? 'bg-emerald-950 text-emerald-400' : 'bg-white text-[#0B532C] shadow-2xs border border-slate-200/70'
                      }`}>
                        <MapPin className="w-4.5 h-4.5" />
                      </div>
                      <span className="text-[11px] font-extrabold">
                        {isBn ? 'এজেন্ট লোকেশন' : 'Agent Locations'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowHelplineModal(true);
                        if (!extrasLoaded) loadLoginExtras();
                      }}
                      className={`flex flex-col items-center justify-center gap-1.5 py-3 px-3 rounded-2xl border transition cursor-pointer active:scale-95 ${
                        isDark
                          ? 'bg-slate-900 border-slate-800 text-slate-200 hover:border-emerald-600/70'
                          : 'bg-slate-50/90 border-slate-200/90 text-slate-700 hover:border-emerald-400 hover:bg-emerald-50/40'
                      }`}
                    >
                      <div className={`w-9 h-9 rounded-full flex items-center justify-center ${
                        isDark ? 'bg-emerald-950 text-emerald-400' : 'bg-white text-[#0B532C] shadow-2xs border border-slate-200/70'
                      }`}>
                        <HelpCircle className="w-4.5 h-4.5" />
                      </div>
                      <span className="text-[11px] font-extrabold">
                        {isBn ? 'হেল্পলাইন' : 'Helpline'}
                      </span>
                    </button>
                  </div>
                </div>
              </motion.div>
            ) : (
              /* REGISTRATION FORM (NEW MEMBER GMAIL FIELD ALWAYS EMPTY) */
              <motion.form
                key="register-form"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.08 }}
                onSubmit={handleRegisterSubmit}
                className="space-y-3 pt-1 text-left"
              >
                <div>
                  <label className={`block text-xs font-extrabold mb-1 px-1 ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                    {isBn ? 'আপনার পূর্ণ নাম *' : 'Your Full Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    placeholder={isBn ? 'উদাঃ মোঃ মোজাম্মেল হক' : 'e.g. Md. Mozammel Haque'}
                    className={`w-full px-5 py-3 border-2 rounded-full text-xs sm:text-sm font-bold focus:outline-none shadow-2xs transition-colors ${
                      isDark
                        ? 'bg-slate-900 border-slate-700 text-white placeholder-slate-500 focus:border-emerald-500'
                        : 'bg-white border-slate-200 text-slate-950 placeholder-slate-400 focus:border-emerald-600'
                    }`}
                  />
                </div>

                <div>
                  <label className={`block text-xs font-extrabold mb-1 px-1 ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                    {isBn ? 'ইমেইল ঠিকানা *' : 'Email Address *'}
                  </label>
                  <input
                    type="email"
                    required
                    autoComplete="off"
                    value={regEmail}
                    onChange={(e) => {
                      setRegEmail(e.target.value);
                      if (existingAccountConflict === 'email') {
                        setExistingAccountConflict(null);
                        setError('');
                      }
                    }}
                    placeholder="example@gmail.com"
                    className={`w-full px-5 py-3 border-2 rounded-full text-xs sm:text-sm font-bold focus:outline-none shadow-2xs transition-colors ${
                      isDark
                        ? 'bg-slate-900 border-slate-700 text-white placeholder-slate-500 focus:border-emerald-500'
                        : 'bg-white border-slate-200 text-slate-950 placeholder-slate-400 focus:border-emerald-600'
                    }`}
                  />
                </div>

                <div>
                  <label className={`block text-xs font-extrabold mb-1 px-1 ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                    {isBn ? 'মোবাইল নম্বর *' : 'Mobile Number *'}
                  </label>
                  <input
                    type="tel"
                    required
                    value={regPhone}
                    onChange={(e) => {
                      setRegPhone(convertBengaliToEnglishDigits(e.target.value).replace(/\D/g, ''));
                      if (existingAccountConflict === 'phone') {
                        setExistingAccountConflict(null);
                        setError('');
                      }
                    }}
                    placeholder="01712345678"
                    className={`w-full px-5 py-3 border-2 rounded-full text-xs sm:text-sm font-mono font-bold focus:outline-none shadow-2xs transition-colors ${
                      isDark
                        ? 'bg-slate-900 border-slate-700 text-white placeholder-slate-500 focus:border-emerald-500'
                        : 'bg-white border-slate-200 text-slate-950 placeholder-slate-400 focus:border-emerald-600'
                    }`}
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className={`block text-xs font-extrabold mb-1 px-1 ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                      {isBn ? 'পাসওয়ার্ড *' : 'Password *'}
                    </label>
                    <input
                      type="password"
                      required
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      placeholder="••••••••"
                      className={`w-full px-5 py-3 border-2 rounded-full text-xs font-mono font-bold focus:outline-none shadow-2xs transition-colors ${
                        isDark
                          ? 'bg-slate-900 border-slate-700 text-white placeholder-slate-500 focus:border-emerald-500'
                          : 'bg-white border-slate-200 text-slate-950 placeholder-slate-400 focus:border-emerald-600'
                      }`}
                    />
                  </div>
                  <div>
                    <label className={`block text-xs font-extrabold mb-1 px-1 ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                      {isBn ? '4 ডিজিট পিন *' : '4-Digit PIN *'}
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      required
                      minLength={4}
                      maxLength={4}
                      pattern="\d{4}"
                      value={regPin}
                      onChange={(e) => setRegPin(convertBengaliToEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 4))}
                      placeholder="••••"
                      className={`w-full px-5 py-3 border-2 rounded-full text-xs font-mono font-bold focus:outline-none shadow-2xs text-center transition-colors ${
                        isDark
                          ? 'bg-slate-900 border-slate-700 text-white placeholder-slate-500 focus:border-emerald-500'
                          : 'bg-white border-slate-200 text-slate-950 placeholder-slate-400 focus:border-emerald-600'
                      }`}
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-[#0B532C] hover:bg-[#084223] active:bg-[#06331B] text-white font-black py-3.5 sm:py-4 px-6 rounded-full text-sm sm:text-base shadow-md flex items-center justify-center gap-2.5 transition-all cursor-pointer active:scale-98 mt-2"
                >
                  {loading ? (
                    <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <>
                      <span>{isBn ? 'নিবন্ধন সম্পন্ন করুন' : 'Complete Registration'}</span>
                      <ArrowRight className="w-5 h-5 stroke-[2.5]" />
                    </>
                  )}
                </button>
              </motion.form>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* 3. BOTTOM DECORATIVE ORGANIC WAVES */}
      <div className="relative w-full overflow-hidden leading-none z-10 pointer-events-none mt-auto">
        <svg
          className="relative block w-full h-16 sm:h-24"
          viewBox="0 0 1200 200"
          preserveAspectRatio="none"
        >
          <path
            d="M0,130 C200,60 450,180 700,90 C950,20 1100,100 1200,80 L1200,200 L0,200 Z"
            fill={isDark ? '#064e3b' : '#E8F8F0'}
            opacity={isDark ? '0.25' : '0.9'}
          />
          <path
            d="M0,160 C300,100 550,195 800,135 C1050,75 1150,140 1200,120 L1200,200 L0,200 Z"
            fill={isDark ? '#047857' : '#D5F2E3'}
            opacity={isDark ? '0.2' : '0.75'}
          />
        </svg>
      </div>

      {/* QUICK SERVICES: FULL BNB AGENT NETWORK (accessible before login, application hidden) */}
      {showAgentLocationsModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-[#0b6623]">
          <React.Suspense
            fallback={
              <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-[#0b6623] text-white">
                <div className="w-8 h-8 border-3 border-white border-t-transparent rounded-full animate-spin" />
                <span className="text-xs font-black">
                  {isBn ? 'BNB এজেন্ট নেটওয়ার্ক লোড হচ্ছে...' : 'Loading BNB Agent Network...'}
                </span>
              </div>
            }
          >
            <AgentScreen
              publicMode
              user={{ uid: '' }}
              onBack={() => setShowAgentLocationsModal(false)}
              appConfig={appConfig}
            />
          </React.Suspense>
        </div>
      )}

      {/* QUICK SERVICES MODAL 2: HELPLINE (accessible before login) */}
      {showHelplineModal && (() => {
        const rawPhone = publicHelpline.phone || appConfig?.telecomHelplinePhone || appConfig?.supportPhone || '01865911728';
        const digitsOnly = rawPhone.replace(/\D/g, '');
        const waNum = digitsOnly.startsWith('88') ? digitsOnly : (digitsOnly ? `88${digitsOnly}` : '');
        const noticeText =
          publicHelpline.notice ||
          appConfig?.telecomHelplineNotice ||
          (isBn
            ? 'যেকোনো সহায়তা বা লগইন সংক্রান্ত সমস্যার জন্য আমাদের অফিসিয়াল হেল্পলাইনে যোগাযোগ করুন।'
            : 'Contact our official helpline for any assistance or login support.');

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
            <div className={`w-full max-w-sm rounded-3xl border shadow-2xl overflow-hidden ${
              isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}>
              <div className="px-5 py-4 bg-[#0B532C] text-white flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <HelpCircle className="w-5 h-5" />
                  <h3 className="text-sm font-black">
                    {isBn ? 'BNB অফিসিয়াল হেল্পলাইন' : 'BNB Official Helpline'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowHelplineModal(false)}
                  className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer"
                >
                  <X className="w-4.5 h-4.5" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                <p className={`text-xs font-semibold leading-relaxed p-3.5 rounded-2xl border ${
                  isDark ? 'bg-emerald-950/50 border-emerald-800 text-emerald-200' : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                }`}>
                  {noticeText}
                </p>

                <div className={`flex items-center justify-between p-3.5 rounded-2xl border gap-2 ${
                  isDark ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-200'
                }`}>
                  <div className="flex items-center gap-2 min-w-0">
                    <PhoneCall className="w-4.5 h-4.5 text-emerald-600 shrink-0" />
                    <span className="font-mono font-black text-base tracking-wide truncate">{rawPhone}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(rawPhone).catch(() => {});
                      setCopiedHelplinePhone(true);
                      setTimeout(() => setCopiedHelplinePhone(false), 1800);
                    }}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-bold border cursor-pointer shrink-0 ${
                      isDark ? 'bg-slate-700 border-slate-600 text-white' : 'bg-white border-slate-300 text-slate-700'
                    }`}
                  >
                    {copiedHelplinePhone ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedHelplinePhone ? (isBn ? 'কপি হয়েছে' : 'Copied') : (isBn ? 'কপি' : 'Copy')}</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <a
                    href={`tel:${digitsOnly}`}
                    className="py-3 px-4 rounded-full bg-[#0B532C] hover:bg-[#084223] text-white text-xs font-black flex items-center justify-center gap-1.5"
                  >
                    <PhoneCall className="w-4 h-4" />
                    <span>{isBn ? 'সরাসরি কল' : 'Call Now'}</span>
                  </a>
                  {waNum && (
                    <a
                      href={`https://wa.me/${waNum}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="py-3 px-4 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center justify-center gap-1.5"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>WhatsApp</span>
                    </a>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* PIN RECOVERY SHEET (3 clean options from Forgot PIN) */}
      {showPinRecoverySheet && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
          onClick={() => setShowPinRecoverySheet(false)}
        >
          <div
            className={`w-full max-w-sm rounded-3xl border shadow-2xl overflow-hidden ${
              isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#0B532C] text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5" />
                <h3 className="text-sm font-black">
                  {isBn ? 'লগইন বা পিন পরিবর্তন করুন' : 'Sign In or Reset PIN'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowPinRecoverySheet(false)}
                className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer"
                aria-label={isBn ? 'বন্ধ করুন' : 'Close'}
              >
                <X className="w-4.5 h-4.5" />
              </button>
            </div>

            <div className="p-4 space-y-2.5">
              {/* Option 1: Login with 8+ char password */}
              <button
                type="button"
                onClick={() => {
                  const targetEmail = (memberPendingUser?.email || email || '').trim();
                  setShowPinRecoverySheet(false);
                  if (targetEmail) {
                    setEmail(targetEmail);
                  }
                  setMemberPinInput('');
                  setMemberOtpToken('');
                  setMemberPendingUser(null);
                  setError('');
                  setSuccessMessage('');
                  manualPasswordOverrideRef.current = targetEmail.toLowerCase();
                  setLoginMode('password');
                  setStep('info');
                }}
                className={`w-full p-3.5 rounded-2xl border flex items-center justify-between gap-3 text-left transition-all cursor-pointer ${
                  isDark
                    ? 'bg-slate-800/80 border-slate-700 hover:border-emerald-500/60 hover:bg-slate-800'
                    : 'bg-slate-50 border-slate-200 hover:border-emerald-500 hover:bg-emerald-50/50'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-[#0B532C]/12 text-[#0B532C] dark:bg-emerald-500/15 dark:text-emerald-300 flex items-center justify-center shrink-0">
                    <Lock className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-black truncate">
                      {isBn ? 'পাসওয়ার্ড দিয়ে লগইন করুন' : 'Login with Password'}
                    </div>
                    <div className={`text-[11px] font-semibold truncate ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                      {isBn ? '৬+ অক্ষরের পাসওয়ার্ড ব্যবহার করুন' : 'Use your 6+ character password'}
                    </div>
                  </div>
                </div>
                <ArrowRight className={`w-4 h-4 shrink-0 ${isDark ? 'text-slate-400' : 'text-slate-500'}`} />
              </button>

              {/* Option 2: Direct Gmail OTP Login */}
              <button
                type="button"
                disabled={loading}
                onClick={handleDirectOtpLoginFromRecovery}
                className={`w-full p-3.5 rounded-2xl border flex items-center justify-between gap-3 text-left transition-all cursor-pointer disabled:opacity-60 ${
                  isDark
                    ? 'bg-slate-800/80 border-slate-700 hover:border-emerald-500/60 hover:bg-slate-800'
                    : 'bg-slate-50 border-slate-200 hover:border-emerald-500 hover:bg-emerald-50/50'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-blue-500/12 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300 flex items-center justify-center shrink-0">
                    <Mail className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-black truncate">
                      {isBn ? 'Gmail OTP দিয়ে লগইন করুন' : 'Login with Gmail OTP'}
                    </div>
                    <div className={`text-[11px] font-semibold truncate ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                      {isBn ? 'যাচাইকৃত জিমেইল ওটিপি দিয়ে প্রবেশ করুন' : 'Sign in with verified Gmail OTP'}
                    </div>
                  </div>
                </div>
                <ArrowRight className={`w-4 h-4 shrink-0 ${isDark ? 'text-slate-400' : 'text-slate-500'}`} />
              </button>

              {/* Option 3: Reset / Change 4-digit PIN */}
              <button
                type="button"
                onClick={() => {
                  const targetEmail = (memberPendingUser?.email || email || '').trim();
                  if (targetEmail) {
                    setEmail(targetEmail);
                  }
                  setShowPinRecoverySheet(false);
                  setShowForgotPassword(true);
                }}
                className={`w-full p-3.5 rounded-2xl border flex items-center justify-between gap-3 text-left transition-all cursor-pointer ${
                  isDark
                    ? 'bg-slate-800/80 border-slate-700 hover:border-amber-500/60 hover:bg-slate-800'
                    : 'bg-slate-50 border-slate-200 hover:border-amber-500 hover:bg-amber-50/60'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/12 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300 flex items-center justify-center shrink-0">
                    <KeyRound className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-black truncate">
                      {isBn ? 'পিন পরিবর্তন করুন' : 'Change / Reset PIN'}
                    </div>
                    <div className={`text-[11px] font-semibold truncate ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                      {isBn ? 'জিমেইল ওটিপি দিয়ে নতুন ৪ সংখ্যার পিন সেট করুন' : 'Set a new 4-digit PIN via Gmail OTP'}
                    </div>
                  </div>
                </div>
                <ArrowRight className={`w-4 h-4 shrink-0 ${isDark ? 'text-slate-400' : 'text-slate-500'}`} />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
