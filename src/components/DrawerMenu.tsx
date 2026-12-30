import React, { useState, useEffect } from 'react';
import { User, AppConfig } from '../types';
import {
  getStoredLanguage,
  setStoredLanguage,
  t as i18nT,
  Language,
  toEnglishDigits
} from '../lib/i18n';
import {
  maskSecretPhone,
  getMembershipCategory,
  convertBengaliToEnglishDigits,
  getClientDeviceId
} from '../lib/memberUtils';
import { collectDeviceInfo } from '../lib/deviceSecurity';
import {
  checkBiometricHardwareSupport,
  registerRealBiometric,
  verifyRealBiometric,
  disableRealBiometric,
  getLocalDeviceBiometricCredentialId,
  clearLocalBiometricCache,
  hasRealBiometricEnrolled,
  isDeviceBiometricReadyForUser,
  BiometricSupportInfo
} from '../lib/biometricAuth';
import { useBiometricAutoPrompt, BiometricStatusNotice } from './BiometricAutoTrigger';
import { apiUrl } from '../config/api';
import { getSessionAuthHeaders } from '../lib/sessionGuard';
import { useBackHandler } from '../lib/navigationManager';
import {
  X,
  ArrowLeft,
  ShieldCheck,
  Settings as SettingsIcon,
  Info,
  Building2,
  LogOut,
  ChevronRight,
  ChevronDown,
  Lock,
  KeyRound,
  Smartphone,
  Trash2,
  Sun,
  Moon,
  Bell,
  VolumeX,
  Volume2,
  Globe,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  User as UserIcon,
  Headphones,
  FileText,
  ShieldAlert,
  RefreshCw,
  Check,
  PhoneCall,
  MessageSquare,
  Copy,
  ExternalLink,
  Sparkles
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { BNBLogo } from './BNBLogo';
import { AboutIcon } from './SectionIcons';

export interface DrawerMenuProps {
  isOpen: boolean;
  onClose: () => void;
  user: User;
  onLogout: (toRegister?: boolean, skipConfirm?: boolean) => void;
  onSelectTab: (tab: string) => void;
  onSelectAction: (actionName: string) => void;
  onTriggerDemoAuth?: () => void;
  onLock?: () => void;
  appLanguage?: string;
  onLanguageChange?: (lang: string) => void;
  darkMode?: boolean;
  onThemeToggle?: () => void;
  appConfig?: AppConfig;
}

type MainSectionPage = null | 'security' | 'settings' | 'information' | 'about' | 'helpline';
type SecuritySubView = null | 'change_pin' | 'biometric' | 'two_step' | 'logout_all' | 'delete_account';

interface ActiveDeviceSession {
  sessionId: string;
  deviceId: string;
  deviceName: string;
  phoneModel: string;
  androidVersion: string;
  platform: string;
  ipAddress: string;
  location: string;
  loginAt: string;
  loginTimeFormatted: string;
  isCurrentDevice: boolean;
  isPrimary?: boolean;
}

export const DrawerMenu = React.memo(function DrawerMenu({
  isOpen,
  onClose,
  user,
  onLogout,
  onSelectTab,
  onSelectAction,
  appLanguage: propAppLanguage,
  onLanguageChange,
  darkMode: propDarkMode,
  onThemeToggle,
  appConfig
}: DrawerMenuProps) {
  const [activePage, setActivePage] = useState<MainSectionPage>(null);
  const [securityView, setSecurityView] = useState<SecuritySubView>(null);
  const [expandedInfoIdx, setExpandedInfoIdx] = useState<number | null>(0);
  const [copiedHelpline, setCopiedHelpline] = useState(false);

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Language & Theme
  const [localAppLanguage, setLocalAppLanguage] = useState<Language>(() => getStoredLanguage());
  const lang: Language = (propAppLanguage === 'en' || propAppLanguage === 'bn'
    ? propAppLanguage
    : localAppLanguage) as Language;
  const isBn = lang === 'bn';

  const [localDarkMode, setLocalDarkMode] = useState<boolean>(() =>
    typeof window !== 'undefined' && localStorage.getItem('amb_dark_mode') === 'true'
  );
  const darkMode = propDarkMode !== undefined ? propDarkMode : localDarkMode;

  // Notifications Enabled & Mute state
  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return localStorage.getItem('amb_notify_enabled') !== 'false';
  });
  const [notificationsMuted, setNotificationsMuted] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('amb_notify_muted') === 'true';
  });

  // Change PIN form states
  const [oldPin, setOldPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPins, setShowPins] = useState(false);

  // Real Biometric states
  const [biometricSupport, setBiometricSupport] = useState<BiometricSupportInfo | null>(null);
  const [biometricChecking, setBiometricChecking] = useState(false);
  const [biometricEnabledLocal, setBiometricEnabledLocal] = useState<boolean>(() =>
    hasRealBiometricEnrolled(user)
  );
  const [thisDeviceBiometricReady, setThisDeviceBiometricReady] = useState<boolean>(() =>
    Boolean(getLocalDeviceBiometricCredentialId(user?.uid))
  );
  const [changePinActionToken, setChangePinActionToken] = useState('');
  const [twoStepActionToken, setTwoStepActionToken] = useState('');
  const [deleteActionToken, setDeleteActionToken] = useState('');

  // Two-Step 6-Digit Verification states
  const [twoStepEnabledLocal, setTwoStepEnabledLocal] = useState<boolean>(() => Boolean(user?.twoStepEnabled));
  const [twoStepActionMode, setTwoStepActionMode] = useState<'enable' | 'change' | 'disable'>('enable');
  const [twoStepPinVerify, setTwoStepPinVerify] = useState('');
  const [twoStepCurrentCode, setTwoStepCurrentCode] = useState('');
  const [twoStepNewCode, setTwoStepNewCode] = useState('');
  const [twoStepConfirmCode, setTwoStepConfirmCode] = useState('');

  // Permanent Account Deletion states
  const [deletePinInput, setDeletePinInput] = useState('');
  const [deleteConfirmedCheck, setDeleteConfirmedCheck] = useState(false);

  // Active Logged-in Devices states (max 5; full list visible only on Primary device)
  const [activeDevices, setActiveDevices] = useState<ActiveDeviceSession[]>([]);
  const [devicesPrimaryOnly, setDevicesPrimaryOnly] = useState(false);
  const [totalConnectedCount, setTotalConnectedCount] = useState(0);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [devicesError, setDevicesError] = useState<string | null>(null);
  const [revokingSessionId, setRevokingSessionId] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [keptSessionIds, setKeptSessionIds] = useState<Record<string, boolean>>({});
  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);

  // Sync props when user doc changes
  useEffect(() => {
    setBiometricEnabledLocal(hasRealBiometricEnrolled(user));
    setTwoStepEnabledLocal(Boolean(user?.twoStepEnabled));
    if (typeof user?.notificationsEnabled === 'boolean') {
      setNotificationsEnabled(user.notificationsEnabled);
      localStorage.setItem('amb_notify_enabled', String(user.notificationsEnabled));
    }
    if (typeof user?.notificationsMuted === 'boolean') {
      setNotificationsMuted(user.notificationsMuted);
      localStorage.setItem('amb_notify_muted', String(user.notificationsMuted));
    }
  }, [user?.uid, user?.biometricsEnabled, user?.biometricCredentials, user?.twoStepEnabled, user?.notificationsEnabled, user?.notificationsMuted]);

  // Reset sub-page & forms when drawer closes
  useEffect(() => {
    if (!isOpen) {
      setActivePage(null);
      setSecurityView(null);
      setFeedback(null);
    }
  }, [isOpen]);

  // Reset feedback & inputs on view switch
  useEffect(() => {
    setFeedback(null);
    setOldPin('');
    setNewPin('');
    setConfirmPin('');
    setShowPins(false);
    setChangePinActionToken('');
    setTwoStepActionToken('');
    setDeleteActionToken('');
    setTwoStepPinVerify('');
    setTwoStepCurrentCode('');
    setTwoStepNewCode('');
    setTwoStepConfirmCode('');
    setDeletePinInput('');
    setDeleteConfirmedCheck(false);
    setConfirmRevokeId(null);
    setConfirmLogoutAll(false);
    setTwoStepActionMode(twoStepEnabledLocal ? 'change' : 'enable');
  }, [activePage, securityView, twoStepEnabledLocal]);

  const changePinBiometricPrompt = useBiometricAutoPrompt({
    active: isOpen && activePage === 'security' && securityView === 'change_pin' && !changePinActionToken,
    user,
    actionType: 'change_pin',
    actionPayload: { uid: user?.uid || '' },
    onVerified: (res) => {
      if (res.actionToken) {
        setChangePinActionToken(res.actionToken);
        setFeedback({ type: 'success', message: isBn ? 'বায়োমেট্রিক যাচাই সম্পন্ন! এখন নতুন ৪ ডিজিট পিন সেট করুন।' : 'Biometric verified! Enter your new 4-digit PIN.' });
      }
    }
  });

  const twoStepActionType =
    twoStepActionMode === 'enable'
      ? 'two_step_enable'
      : twoStepActionMode === 'change'
      ? 'two_step_change'
      : 'two_step_disable';

  const twoStepBiometricPrompt = useBiometricAutoPrompt({
    active: isOpen && activePage === 'security' && securityView === 'two_step' && !twoStepActionToken,
    user,
    actionType: twoStepActionType,
    actionPayload: { uid: user?.uid || '', action: twoStepActionMode },
    onVerified: (res) => {
      if (res.actionToken) {
        setTwoStepActionToken(res.actionToken);
        setFeedback({ type: 'success', message: isBn ? 'বায়োমেট্রিক যাচাই সম্পন্ন!' : 'Biometric verified!' });
      }
    }
  });

  const deleteAccountBiometricPrompt = useBiometricAutoPrompt({
    active: isOpen && activePage === 'security' && securityView === 'delete_account' && !deleteActionToken,
    user,
    actionType: 'delete_account',
    actionPayload: { uid: user?.uid || '' },
    onVerified: (res) => {
      if (res.actionToken) {
        setDeleteActionToken(res.actionToken);
        setFeedback({ type: 'success', message: isBn ? 'বায়োমেট্রিক যাচাই সম্পন্ন! এখন অ্যাকাউন্ট মুছে ফেলা নিশ্চিত করুন।' : 'Biometric verified!' });
      }
    }
  });

  // Load real device biometric support when opening Biometric screen
  useEffect(() => {
    if (activePage === 'security' && securityView === 'biometric') {
      setBiometricChecking(true);
      Promise.all([
        checkBiometricHardwareSupport(lang),
        isDeviceBiometricReadyForUser(user)
      ])
        .then(([info, ready]) => {
          setBiometricSupport(info);
          setThisDeviceBiometricReady(ready);
        })
        .catch(() =>
          setBiometricSupport({
            supported: false,
            platformAvailable: false,
            isEmbeddedIframeBlocked: false
          })
        )
        .finally(() => setBiometricChecking(false));
    }
  }, [activePage, securityView, lang, user?.uid, user?.biometricCredentials]);

  // Fetch live logged-in devices list for the account owner
  const fetchActiveDevices = async () => {
    if (!user?.uid) return;
    setDevicesLoading(true);
    setDevicesError(null);
    try {
      const localDeviceId = getClientDeviceId();
      const hwInfo = await collectDeviceInfo().catch(() => null);
      const resp = await fetch(apiUrl('/api/session/devices'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getSessionAuthHeaders()
        },
        body: JSON.stringify({
          uid: user.uid,
          deviceId: localDeviceId,
          currentDevice: hwInfo
            ? {
                deviceId: localDeviceId,
                deviceName: hwInfo.deviceName,
                phoneModel: hwInfo.phoneModel,
                manufacturer: hwInfo.manufacturer || '',
                brand: hwInfo.brand || '',
                deviceCode: hwInfo.deviceCode || '',
                browser: hwInfo.browser || '',
                androidVersion: hwInfo.androidVersion,
                platform: hwInfo.platform
              }
            : { deviceId: localDeviceId }
        })
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data?.success) {
        setDevicesError(
          data?.error || (isBn ? 'ডিভাইসের তালিকা লোড করা যায়নি।' : 'Could not load active devices.')
        );
        return;
      }
      setActiveDevices(Array.isArray(data.devices) ? data.devices : []);
      setDevicesPrimaryOnly(Boolean(data.primaryOnly));
      setTotalConnectedCount(Number(data.activeCount) || (Array.isArray(data.devices) ? data.devices.length : 0));
    } catch {
      setDevicesError(isBn ? 'ইন্টারনেট সংযোগ পরীক্ষা করুন।' : 'Network error. Please check your connection.');
    } finally {
      setDevicesLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && activePage === 'security' && securityView === 'logout_all') {
      fetchActiveDevices();
    }
  }, [isOpen, activePage, securityView, user?.uid]);

  // Hardware back support inside sub-pages
  useBackHandler(() => {
    if (securityView) {
      setSecurityView(null);
      return true;
    }
    if (activePage) {
      setActivePage(null);
      return true;
    }
    return false;
  }, Boolean(isOpen && (activePage || securityView)), 80);

  const handleBackNavigation = () => {
    if (securityView) {
      setSecurityView(null);
    } else if (activePage) {
      setActivePage(null);
    } else {
      onClose();
    }
  };

  // 1. Instant 4-digit PIN Change (No admin approval)
  const handlePinChangeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const cOld = convertBengaliToEnglishDigits(oldPin).replace(/\D/g, '').trim();
    const cNew = convertBengaliToEnglishDigits(newPin).replace(/\D/g, '').trim();
    const cConfirm = convertBengaliToEnglishDigits(confirmPin).replace(/\D/g, '').trim();

    if ((!changePinActionToken && !/^\d{4}$/.test(cOld)) || !/^\d{4}$/.test(cNew)) {
      setFeedback({ type: 'error', message: i18nT('pinLengthError', lang) });
      return;
    }
    if (cNew !== cConfirm) {
      setFeedback({ type: 'error', message: i18nT('pinMismatchError', lang) });
      return;
    }
    if (!changePinActionToken && cOld === cNew) {
      setFeedback({ type: 'error', message: i18nT('pinSameError', lang) });
      return;
    }

    setIsSubmitting(true);
    try {
      const resp = await fetch(apiUrl('/api/auth/change-pin'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getSessionAuthHeaders()
        },
        body: JSON.stringify({
          uid: user.uid,
          currentPin: cOld,
          newPin: cNew,
          ...(changePinActionToken ? { actionToken: changePinActionToken, actionType: 'change_pin', actionPayload: { uid: user.uid } } : {})
        })
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data?.success) {
        setChangePinActionToken('');
        setFeedback({
          type: 'error',
          message:
            data?.error ||
            (isBn ? 'বর্তমান পিন সঠিক নয় অথবা পরিবর্তন সম্পন্ন হয়নি।' : 'Current PIN is incorrect or update failed.')
        });
        return;
      }

      clearLocalBiometricCache(user.uid);
      setBiometricEnabledLocal(false);
      setChangePinActionToken('');
      try {
        sessionStorage.setItem('amb_verified_pin', cNew);
        localStorage.setItem('amb_user_pin', cNew);
        if (user.uid) localStorage.setItem('amb_user_pin_uid', user.uid);
        if (data.pinHash) localStorage.setItem('amb_user_pin_hash', String(data.pinHash));
      } catch {}

      setOldPin('');
      setNewPin('');
      setConfirmPin('');
      setFeedback({ type: 'success', message: i18nT('pinChangedSuccess', lang) });
    } catch {
      setFeedback({
        type: 'error',
        message: isBn ? 'সার্ভারের সাথে সংযোগ পাওয়া যায়নি। আবার চেষ্টা করুন।' : 'Unable to reach server. Please try again.'
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // 2. Real Biometric Actions
  const handleEnableBiometric = async () => {
    setFeedback(null);
    setIsSubmitting(true);
    try {
      const res = await registerRealBiometric(user, lang);
      if (res.success) {
        setBiometricEnabledLocal(true);
        setThisDeviceBiometricReady(true);
        setFeedback({ type: 'success', message: res.message });
      } else {
        setFeedback({ type: 'error', message: res.message });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleTestBiometric = async () => {
    setFeedback(null);
    setIsSubmitting(true);
    try {
      const res = await verifyRealBiometric(user, lang, {
        actionType: 'biometric_test',
        actionPayload: { uid: user.uid }
      });
      if (res.unsupported) {
        setThisDeviceBiometricReady(false);
      }
      setFeedback({ type: res.verified ? 'success' : 'error', message: res.message });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDisableBiometric = async (credentialId?: string) => {
    setFeedback(null);
    setIsSubmitting(true);
    try {
      const localId = getLocalDeviceBiometricCredentialId(user?.uid);
      const res = await disableRealBiometric(user, lang, credentialId);
      if (res.success) {
        if (!credentialId || credentialId === localId || Number(res.remainingCount || 0) === 0) {
          setThisDeviceBiometricReady(false);
        }
        if (!credentialId || Number(res.remainingCount || 0) === 0) {
          setBiometricEnabledLocal(false);
        }
      }
      setFeedback({ type: res.success ? 'success' : 'error', message: res.message });
    } finally {
      setIsSubmitting(false);
    }
  };

  // 3. Two-Step Verification Submit (6-digit)
  const handleTwoStepSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const cPin = convertBengaliToEnglishDigits(twoStepPinVerify).replace(/\D/g, '').trim();
    const cCurrent = String(twoStepCurrentCode || '').trim();
    const cNew = String(twoStepNewCode || '').trim();
    const cConfirm = String(twoStepConfirmCode || '').trim();

    if (twoStepActionMode === 'enable' || twoStepActionMode === 'change') {
      if (cNew.length < 6 || cNew.length > 64) {
        setFeedback({
          type: 'error',
          message: isBn
            ? 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে (নাম, সংখ্যা বা চিহ্ন দেওয়া যাবে)।'
            : 'Password must be at least 6 characters (letters, numbers, or symbols).'
        });
        return;
      }
      if (cNew !== cConfirm) {
        setFeedback({
          type: 'error',
          message: isBn ? 'দুইবার দেওয়া পাসওয়ার্ড মেলেনি।' : 'The two passwords do not match.'
        });
        return;
      }
    }

    if (twoStepActionMode === 'enable' && !twoStepActionToken && !/^\d{4}$/.test(cPin)) {
      setFeedback({ type: 'error', message: i18nT('pinLengthError', lang) });
      return;
    }

    setIsSubmitting(true);
    try {
      const resp = await fetch(apiUrl('/api/auth/two-step'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getSessionAuthHeaders()
        },
        body: JSON.stringify({
          uid: user.uid,
          action: twoStepActionMode,
          pin: cPin,
          currentCode: cCurrent,
          passcode: cNew,
          ...(twoStepActionToken
            ? {
                actionToken: twoStepActionToken,
                actionType: twoStepActionType,
                actionPayload: { uid: user.uid, action: twoStepActionMode }
              }
            : {})
        })
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data?.success) {
        setTwoStepActionToken('');
        setFeedback({
          type: 'error',
          message:
            data?.error ||
            (isBn ? 'টু-স্টেপ সেটিংস আপডেট করা যায়নি।' : 'Could not update Two-Step Verification.')
        });
        return;
      }

      const nextEnabled = Boolean(data.twoStepEnabled);
      setTwoStepEnabledLocal(nextEnabled);
      setTwoStepActionToken('');
      setTwoStepPinVerify('');
      setTwoStepCurrentCode('');
      setTwoStepNewCode('');
      setTwoStepConfirmCode('');
      setFeedback({
        type: 'success',
        message: nextEnabled
          ? isBn
            ? 'টু-স্টেপ ভেরিফিকেশন সফলভাবে চালু হয়েছে।'
            : 'Two-Step Verification enabled successfully.'
          : isBn
          ? 'টু-স্টেপ ভেরিফিকেশন বন্ধ করা হয়েছে।'
          : 'Two-Step Verification has been disabled.'
      });
    } catch {
      setFeedback({
        type: 'error',
        message: isBn ? 'সার্ভারের সাথে সংযোগ পাওয়া যায়নি।' : 'Server connection error.'
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // 4A. Keep a specific logged-in device active
  const handleKeepDevice = (device: ActiveDeviceSession) => {
    setConfirmRevokeId(null);
    setKeptSessionIds((prev) => ({ ...prev, [device.sessionId]: true }));
    setFeedback({
      type: 'success',
      message: `${toEnglishDigits(device.deviceName)} (${toEnglishDigits(device.phoneModel)}) — ${i18nT('deviceKeptMsg', lang)}`
    });
  };

  // 4B. Log out a single selected device
  const handleRevokeSingleDevice = async (device: ActiveDeviceSession) => {
    setFeedback(null);
    setRevokingSessionId(device.sessionId);
    try {
      const localDeviceId = getClientDeviceId();
      const resp = await fetch(apiUrl('/api/session/revoke-device'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getSessionAuthHeaders()
        },
        body: JSON.stringify({
          uid: user.uid,
          sessionId: device.sessionId,
          deviceId: device.deviceId,
          currentDeviceId: localDeviceId
        })
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data?.success) {
        setFeedback({
          type: 'error',
          message: data?.error || (isBn ? 'ডিভাইসটি লগআউট করা যায়নি।' : 'Could not log out this device.')
        });
        return;
      }

      setConfirmRevokeId(null);
      if (data.revokedCurrentDevice) {
        onClose();
        onLogout(false, true);
        return;
      }

      setActiveDevices(Array.isArray(data.devices) ? data.devices : []);
      setFeedback({
        type: 'success',
        message: i18nT('deviceLoggedOutSuccess', lang)
      });
    } catch {
      setFeedback({
        type: 'error',
        message: isBn ? 'ইন্টারনেট সংযোগ পরীক্ষা করুন।' : 'Network error. Check your connection.'
      });
    } finally {
      setRevokingSessionId(null);
    }
  };

  // 4C. Real Logout from All Devices
  const handleLogoutAllDevices = async () => {
    setFeedback(null);
    setIsSubmitting(true);
    try {
      const resp = await fetch(apiUrl('/api/session/logout-all'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getSessionAuthHeaders()
        },
        body: JSON.stringify({ uid: user.uid })
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data?.success) {
        setFeedback({
          type: 'error',
          message: data?.error || (isBn ? 'লগআউট সম্পন্ন করা যায়নি।' : 'Could not terminate sessions.')
        });
        return;
      }
      setConfirmLogoutAll(false);
      onClose();
      onLogout(false, true);
    } catch {
      setFeedback({
        type: 'error',
        message: isBn ? 'ইন্টারনেট সংযোগ পরীক্ষা করুন।' : 'Network error. Check your connection.'
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // 5. Permanent Account Deletion (Preserving financial records per legal policy)
  const handleDeleteAccountSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!deleteConfirmedCheck) {
      setFeedback({
        type: 'error',
        message: isBn
          ? 'এগিয়ে যেতে অনুগ্রহ করে শর্ত সম্মতি বাক্সে টিক দিন।'
          : 'Please check the confirmation box before proceeding.'
      });
      return;
    }

    const cPin = convertBengaliToEnglishDigits(deletePinInput).replace(/\D/g, '').trim();
    if (!deleteActionToken && !/^\d{4}$/.test(cPin)) {
      setFeedback({ type: 'error', message: i18nT('pinLengthError', lang) });
      return;
    }

    setIsSubmitting(true);
    try {
      const resp = await fetch(apiUrl('/api/account/delete-permanent'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getSessionAuthHeaders()
        },
        body: JSON.stringify({
          uid: user.uid,
          pin: cPin,
          confirmed: true,
          ...(deleteActionToken ? { actionToken: deleteActionToken, actionType: 'delete_account', actionPayload: { uid: user.uid } } : {})
        })
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data?.success) {
        setDeleteActionToken('');
        setFeedback({
          type: 'error',
          message: data?.error || (isBn ? 'অ্যাকাউন্ট মুছে ফেলা যায়নি।' : 'Failed to delete account.')
        });
        return;
      }

      clearLocalBiometricCache(user.uid);
      onClose();
      onLogout(false, true);
    } catch {
      setFeedback({
        type: 'error',
        message: isBn ? 'সার্ভার সংযোগ ব্যর্থ হয়েছে।' : 'Unable to reach server.'
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Settings Handlers
  const handleToggleTheme = () => {
    if (onThemeToggle) {
      onThemeToggle();
    } else {
      const next = !darkMode;
      setLocalDarkMode(next);
      localStorage.setItem('amb_dark_mode', String(next));
      if (user?.uid) {
        updateDoc(doc(db, 'users', user.uid), {
          preferredTheme: next ? 'dark' : 'light',
          updatedAt: new Date().toISOString()
        }).catch(() => {});
      }
    }
  };

  const handleToggleNotifications = () => {
    const next = !notificationsEnabled;
    setNotificationsEnabled(next);
    localStorage.setItem('amb_notify_enabled', String(next));
    window.dispatchEvent(
      new CustomEvent('bnb-notification-prefs-change', {
        detail: { enabled: next, muted: notificationsMuted }
      })
    );
    if (user?.uid) {
      updateDoc(doc(db, 'users', user.uid), {
        notificationsEnabled: next,
        updatedAt: new Date().toISOString()
      }).catch(() => {});
    }
  };

  const handleToggleMute = () => {
    const next = !notificationsMuted;
    setNotificationsMuted(next);
    localStorage.setItem('amb_notify_muted', String(next));
    window.dispatchEvent(
      new CustomEvent('bnb-notification-prefs-change', {
        detail: { enabled: notificationsEnabled, muted: next }
      })
    );
    if (user?.uid) {
      updateDoc(doc(db, 'users', user.uid), {
        notificationsMuted: next,
        updatedAt: new Date().toISOString()
      }).catch(() => {});
    }
  };

  const handleSelectLanguage = (targetLang: Language) => {
    setStoredLanguage(targetLang);
    setLocalAppLanguage(targetLang);
    if (onLanguageChange) {
      onLanguageChange(targetLang);
    }
  };

  if (!isOpen) return null;

  const categoryMeta = getMembershipCategory(user);
  const roleLabel =
    categoryMeta.key === 'shareholder'
      ? i18nT('shareholder', lang)
      : categoryMeta.key === 'investor'
      ? i18nT('investor', lang)
      : i18nT('generalMember', lang);

  const hasPhotoAvatar =
    user.profilePic?.startsWith('http') || user.profilePic?.startsWith('data:image/');

  const supportPhoneDisplay = toEnglishDigits(appConfig?.supportPhone || '01865911728');
  const supportEmailDisplay = appConfig?.supportEmail || 'support@bnbbusinessnetwork.com';

  const infoSections = isBn
    ? [
        {
          title: 'অ্যাপ ব্যবহারের নির্দেশিকা',
          body: 'BNB অ্যাপের হোম স্ক্রিন থেকে 12টি অনুমোদিত সার্ভিস ব্যবহার করা যায়। যেকোনো আর্থিক লেনদেন সম্পন্ন করতে আপনার 4 সংখ্যার সিকিউরিটি পিন ব্যবহার করুন।'
        },
        {
          title: 'লেনদেন ও একক ডিভাইস নীতি',
          body: 'সদস্যদের তহবিলের সর্বোচ্চ নিরাপত্তার জন্য একটি অ্যাকাউন্ট এক সময়ে শুধুমাত্র একটি ফোনে সক্রিয় থাকবে। নতুন ডিভাইসে লগইন করলে জিমেইল ওটিপি, 4 সংখ্যার পিন এবং GPS লোকেশন অনুমতি আবশ্যক।'
        },
        {
          title: 'সার্ভিস চার্জ ও ফি কাঠামো',
          body: 'আমানত জমা সম্পূর্ণ ফ্রি। সেন্ড মানি, এজেন্ট ক্যাশআউট এবং কুরিয়ার সেবার নির্ধারিত ফি লেনদেন নিশ্চিত করার পূর্বেই স্বচ্ছভাবে প্রদর্শিত হয়।'
        },
        {
          title: 'ব্যবহারের শর্তাবলী',
          body: 'BNB সমবায় সমিতির সকল সদস্যকে নিবন্ধনের সময় সঠিক ব্যক্তিগত তথ্য, জাতীয় পরিচয়পত্র এবং নমিনি তথ্য প্রদান করতে হবে।'
        },
        {
          title: 'গোপনীয়তা ও ডেটা নিরাপত্তা',
          body: 'আপনার পিন ও টু-স্টেপ পাসকোড এনক্রিপ্টেড অবস্থায় সংরক্ষিত থাকে। অনুমতি ছাড়া তৃতীয় পক্ষের সাথে আপনার ব্যক্তিগত তথ্য বিনিময় করা হয় না।'
        },
        {
          title: 'অ্যাপ পারমিশন বিবরণ',
          body: 'নিরাপদ লগইন ও নিকটস্থ এজেন্ট/কুরিয়ার সেবা প্রদর্শনের জন্য GPS লোকেশন অনুমতি এবং ঐচ্ছিক বায়োমেট্রিক লগইনের জন্য ডিভাইস ফিঙ্গারপ্রিন্ট সেন্সর ব্যবহার করা হয়।'
        }
      ]
    : [
        {
          title: 'App Usage Guide',
          body: 'Access all 12 authorized cooperative and digital commerce services directly from the home dashboard. Confirm financial operations using your 4-digit security PIN.'
        },
        {
          title: 'Transaction & Single-Device Rules',
          body: 'For maximum account safety, only one active phone session is permitted per member at any moment. New device logins require Email OTP, your 4-digit PIN, and GPS location verification.'
        },
        {
          title: 'Service Charges & Fees',
          body: 'Cooperative deposits are free of charge. Applicable fees for transfers, agent cashouts, or parcel deliveries are displayed clearly before you confirm any transaction.'
        },
        {
          title: 'Terms & Conditions',
          body: 'All members agree to maintain accurate personal, NID, and nominee records under BNB Business Network Bangladesh Cooperative Society guidelines.'
        },
        {
          title: 'Privacy & Data Protection',
          body: 'Security PINs and Two-Step passcodes are stored using cryptographic hashing. Personal member records are never sold or shared with unauthorized third parties.'
        },
        {
          title: 'App Permissions Notice',
          body: 'GPS location is requested during security verification and nearby agent/courier discovery. Hardware biometric access is used only when you explicitly enable Fingerprint authentication.'
        }
      ];

  const getHeaderTitle = () => {
    if (securityView === 'change_pin') return i18nT('changePin', lang);
    if (securityView === 'biometric') return i18nT('biometricTitle', lang);
    if (securityView === 'two_step') return i18nT('twoStepTitle', lang);
    if (securityView === 'logout_all') return i18nT('logoutAllTitle', lang);
    if (securityView === 'delete_account') return i18nT('deleteAccountTitle', lang);
    if (activePage === 'security') return i18nT('securityTitle', lang);
    if (activePage === 'settings') return i18nT('settingsTitle', lang);
    if (activePage === 'information') return i18nT('infoTitle', lang);
    if (activePage === 'about') return i18nT('aboutTitle', lang);
    if (activePage === 'helpline') return isBn ? 'হেল্পলাইন' : 'Helpline';
    return i18nT('profileMenuTitle', lang);
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Soft backdrop overlay */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-900/45 z-50 backdrop-blur-[2px]"
          />

          {/* Clean bKash/Nagad/Rocket Banking Style Sliding Drawer */}
          <motion.div
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="fixed inset-y-0 left-0 w-full max-w-sm bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 z-55 shadow-2xl flex flex-col h-full overflow-hidden font-sans"
          >
            {/* Minimal Banking Header Bar */}
            <header className="bg-white dark:bg-slate-900 border-b border-slate-100 dark:border-slate-800 px-4 pt-5 pb-3.5 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                {activePage ? (
                  <button
                    type="button"
                    onClick={handleBackNavigation}
                    aria-label={i18nT('back', lang)}
                    className="w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 flex items-center justify-center transition cursor-pointer shrink-0"
                  >
                    <ArrowLeft className="w-4.5 h-4.5" />
                  </button>
                ) : (
                  <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-100 dark:border-emerald-900 flex items-center justify-center overflow-hidden shrink-0">
                    {appConfig?.logoUrl ? (
                      <img
                        src={appConfig.logoUrl}
                        alt="BNB"
                        className="w-full h-full object-cover"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <BNBLogo size={28} />
                    )}
                  </div>
                )}
                <div className="min-w-0">
                  <h2 className="text-base font-black text-slate-900 dark:text-white truncate leading-tight">
                    {getHeaderTitle()}
                  </h2>
                  {!activePage && (
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                      {isBn ? 'বিজনেস নেটওয়ার্ক বাংলাদেশ' : 'Business Network Bangladesh'}
                    </p>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label={i18nT('close', lang)}
                className="w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center transition cursor-pointer shrink-0"
              >
                <X className="w-4.5 h-4.5" />
              </button>
            </header>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
              {/* MAIN MENU VIEW */}
              {!activePage && (
                <>
                  {/* Clean Member Summary Card */}
                  <button
                    type="button"
                    onClick={() => {
                      onSelectTab('profile');
                      onClose();
                    }}
                    className="w-full bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 flex items-center gap-3.5 text-left hover:border-emerald-300 dark:hover:border-emerald-800 transition cursor-pointer shadow-2xs group"
                  >
                    <div className="w-13 h-13 rounded-full bg-emerald-50 dark:bg-emerald-950/60 border-2 border-emerald-600 flex items-center justify-center overflow-hidden shrink-0">
                      {hasPhotoAvatar ? (
                        <img
                          src={user.profilePic}
                          alt={user.name}
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <UserIcon className="w-6 h-6 text-emerald-700 dark:text-emerald-400" />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="inline-block px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/70 border border-emerald-200 dark:border-emerald-800 text-[10px] font-bold text-emerald-800 dark:text-emerald-300">
                          {roleLabel}
                        </span>
                        <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                          {i18nT('active', lang)}
                        </span>
                      </div>
                      <h3 className="text-sm font-black text-slate-900 dark:text-white truncate mt-1">
                        {user.name || (isBn ? 'সম্মানিত সদস্য' : 'BNB Member')}
                      </h3>
                      <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                        <span>{toEnglishDigits(user.memberId || 'BNB')}</span>
                        <span>•</span>
                        <span>{toEnglishDigits(maskSecretPhone(user.phone || ''))}</span>
                      </div>
                    </div>

                    <ChevronRight className="w-4.5 h-4.5 text-slate-400 group-hover:text-emerald-700 transition shrink-0" />
                  </button>

                  {/* 5 Exact Clean Banking Sections */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl overflow-hidden divide-y divide-slate-100 dark:divide-slate-800 shadow-2xs">
                    {/* 1. Security */}
                    <button
                      type="button"
                      onClick={() => setActivePage('security')}
                      className="w-full min-h-[60px] px-4 py-3.5 flex items-center gap-3.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition cursor-pointer"
                    >
                      <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <ShieldCheck className="w-5 h-5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <span className="block text-sm font-extrabold text-slate-900 dark:text-white">
                          {i18nT('menuSecurity', lang)}
                        </span>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {i18nT('menuSecurityDesc', lang)}
                        </span>
                      </div>
                      <ChevronRight className="w-4.5 h-4.5 text-slate-400 shrink-0" />
                    </button>

                    {/* 2. Settings */}
                    <button
                      type="button"
                      onClick={() => setActivePage('settings')}
                      className="w-full min-h-[60px] px-4 py-3.5 flex items-center gap-3.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition cursor-pointer"
                    >
                      <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <SettingsIcon className="w-5 h-5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <span className="block text-sm font-extrabold text-slate-900 dark:text-white">
                          {i18nT('menuSettings', lang)}
                        </span>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {i18nT('menuSettingsDesc', lang)}
                        </span>
                      </div>
                      <ChevronRight className="w-4.5 h-4.5 text-slate-400 shrink-0" />
                    </button>

                    {/* 3. Information */}
                    <button
                      type="button"
                      onClick={() => setActivePage('information')}
                      className="w-full min-h-[60px] px-4 py-3.5 flex items-center gap-3.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition cursor-pointer"
                    >
                      <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <Info className="w-5 h-5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <span className="block text-sm font-extrabold text-slate-900 dark:text-white">
                          {i18nT('menuInformation', lang)}
                        </span>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {i18nT('menuInformationDesc', lang)}
                        </span>
                      </div>
                      <ChevronRight className="w-4.5 h-4.5 text-slate-400 shrink-0" />
                    </button>

                    {/* 4. About */}
                    <button
                      type="button"
                      onClick={() => setActivePage('about')}
                      className="w-full min-h-[60px] px-4 py-3.5 flex items-center gap-3.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition cursor-pointer"
                    >
                      <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <Building2 className="w-5 h-5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <span className="block text-sm font-extrabold text-slate-900 dark:text-white">
                          {i18nT('menuAbout', lang)}
                        </span>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {i18nT('menuAboutDesc', lang)}
                        </span>
                      </div>
                      <ChevronRight className="w-4.5 h-4.5 text-slate-400 shrink-0" />
                    </button>

                    {/* 5. Helpline (Moved from BNB Telecom Quick Actions) */}
                    <button
                      type="button"
                      onClick={() => setActivePage('helpline')}
                      className="w-full min-h-[60px] px-4 py-3.5 flex items-center gap-3.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition cursor-pointer"
                    >
                      <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <Headphones className="w-5 h-5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <span className="block text-sm font-extrabold text-slate-900 dark:text-white">
                          {isBn ? 'হেল্পলাইন' : 'Helpline'}
                        </span>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {isBn ? 'সরাসরি কল, WhatsApp ও ফেসবুক সাপোর্ট' : 'Direct call, WhatsApp & Facebook support'}
                        </span>
                      </div>
                      <ChevronRight className="w-4.5 h-4.5 text-slate-400 shrink-0" />
                    </button>

                    {/* 6. Logout */}
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onLogout(false);
                      }}
                      className="w-full min-h-[60px] px-4 py-3.5 flex items-center gap-3.5 text-left hover:bg-rose-50/70 dark:hover:bg-rose-950/25 transition cursor-pointer"
                    >
                      <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                        <LogOut className="w-5 h-5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <span className="block text-sm font-extrabold text-rose-700 dark:text-rose-400">
                          {i18nT('menuLogout', lang)}
                        </span>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {i18nT('menuLogoutDesc', lang)}
                        </span>
                      </div>
                      <ChevronRight className="w-4.5 h-4.5 text-rose-400 shrink-0" />
                    </button>
                  </div>
                </>
              )}

              {/* Feedback Banner inside Sub-Pages */}
              {activePage && feedback && (
                <div
                  className={`p-3.5 rounded-2xl border text-xs font-bold flex items-start gap-2.5 leading-relaxed ${
                    feedback.type === 'success'
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                      : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {feedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{toEnglishDigits(feedback.message)}</span>
                </div>
              )}

              {/* 1. SECURITY SUB-PAGE LIST */}
              {activePage === 'security' && !securityView && (
                <div className="space-y-3">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400 px-1">
                    {i18nT('securitySubtitle', lang)}
                  </p>

                  <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl overflow-hidden divide-y divide-slate-100 dark:divide-slate-800">
                    {/* Change PIN */}
                    <button
                      type="button"
                      onClick={() => setSecurityView('change_pin')}
                      className="w-full min-h-[58px] px-4 py-3.5 flex items-center gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition cursor-pointer"
                    >
                      <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <Lock className="w-4.5 h-4.5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <span className="block text-sm font-bold text-slate-900 dark:text-white">
                          {i18nT('changePin', lang)}
                        </span>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {i18nT('changePinDesc', lang)}
                        </span>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    </button>

                    {/* Fingerprint / Biometric */}
                    <button
                      type="button"
                      onClick={() => setSecurityView('biometric')}
                      className="w-full min-h-[58px] px-4 py-3.5 flex items-center gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition cursor-pointer"
                    >
                      <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <ShieldCheck className="w-4.5 h-4.5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-slate-900 dark:text-white">
                            {i18nT('biometricTitle', lang)}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                              biometricEnabledLocal
                                ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {biometricEnabledLocal ? i18nT('enabled', lang) : i18nT('disabled', lang)}
                          </span>
                        </div>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {i18nT('biometricDesc', lang)}
                        </span>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    </button>

                    {/* Two-Step Verification */}
                    <button
                      type="button"
                      onClick={() => setSecurityView('two_step')}
                      className="w-full min-h-[58px] px-4 py-3.5 flex items-center gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition cursor-pointer"
                    >
                      <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <KeyRound className="w-4.5 h-4.5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-slate-900 dark:text-white">
                            {i18nT('twoStepTitle', lang)}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                              twoStepEnabledLocal
                                ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {twoStepEnabledLocal ? i18nT('enabled', lang) : i18nT('disabled', lang)}
                          </span>
                        </div>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {i18nT('twoStepDesc', lang)}
                        </span>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    </button>

                    {/* Logout from All Devices */}
                    <button
                      type="button"
                      onClick={() => setSecurityView('logout_all')}
                      className="w-full min-h-[58px] px-4 py-3.5 flex items-center gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition cursor-pointer"
                    >
                      <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                        <Smartphone className="w-4.5 h-4.5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <span className="block text-sm font-bold text-slate-900 dark:text-white">
                          {i18nT('logoutAllTitle', lang)}
                        </span>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {i18nT('logoutAllDesc', lang)}
                        </span>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    </button>

                    {/* Delete Account Permanently */}
                    <button
                      type="button"
                      onClick={() => setSecurityView('delete_account')}
                      className="w-full min-h-[58px] px-4 py-3.5 flex items-center gap-3 text-left hover:bg-rose-50/60 dark:hover:bg-rose-950/20 transition cursor-pointer"
                    >
                      <div className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                        <Trash2 className="w-4.5 h-4.5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <span className="block text-sm font-bold text-rose-700 dark:text-rose-400">
                          {i18nT('deleteAccountTitle', lang)}
                        </span>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {i18nT('deleteAccountDesc', lang)}
                        </span>
                      </div>
                      <ChevronRight className="w-4 h-4 text-rose-400 shrink-0" />
                    </button>
                  </div>
                </div>
              )}

              {/* SECURITY SUB-VIEW A: CHANGE PIN */}
              {activePage === 'security' && securityView === 'change_pin' && (
                <form
                  onSubmit={handlePinChangeSubmit}
                  className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 space-y-4"
                >
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300 leading-relaxed">
                    {i18nT('changePinInstantNote', lang)}
                  </p>

                  <BiometricStatusNotice
                    enrolled={changePinBiometricPrompt.enrolled && !changePinActionToken}
                    checking={changePinBiometricPrompt.checking}
                    errorMsg={changePinBiometricPrompt.errorMsg}
                    onRetry={changePinBiometricPrompt.retryBiometric}
                  />

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setShowPins((v) => !v)}
                      className="text-xs font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1 cursor-pointer"
                    >
                      {showPins ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      <span>{showPins ? (isBn ? 'লুকান' : 'Hide') : (isBn ? 'দেখুন' : 'Show')}</span>
                    </button>
                  </div>

                  {!changePinActionToken && (
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                        {i18nT('currentPinLabel', lang)}
                      </label>
                      <input
                        type={showPins ? 'text' : 'password'}
                        inputMode="numeric"
                        maxLength={4}
                        required={!changePinActionToken}
                        value={oldPin}
                        onChange={(e) =>
                          setOldPin(convertBengaliToEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 4))
                        }
                        placeholder="• • • •"
                        className="w-full px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-center font-mono text-lg font-bold tracking-[0.4em] text-slate-900 dark:text-white focus:outline-none focus:border-emerald-600"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                      {i18nT('newPinLabel', lang)}
                    </label>
                    <input
                      type={showPins ? 'text' : 'password'}
                      inputMode="numeric"
                      maxLength={4}
                      required
                      value={newPin}
                      onChange={(e) =>
                        setNewPin(convertBengaliToEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 4))
                      }
                      placeholder="• • • •"
                      className="w-full px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-center font-mono text-lg font-bold tracking-[0.4em] text-slate-900 dark:text-white focus:outline-none focus:border-emerald-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                      {i18nT('confirmNewPinLabel', lang)}
                    </label>
                    <input
                      type={showPins ? 'text' : 'password'}
                      inputMode="numeric"
                      maxLength={4}
                      required
                      value={confirmPin}
                      onChange={(e) =>
                        setConfirmPin(convertBengaliToEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 4))
                      }
                      placeholder="• • • •"
                      className="w-full px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-center font-mono text-lg font-bold tracking-[0.4em] text-slate-900 dark:text-white focus:outline-none focus:border-emerald-600"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full py-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-black transition cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
                  >
                    {isSubmitting && <RefreshCw className="w-4 h-4 animate-spin" />}
                    <span>{i18nT('changePin', lang)}</span>
                  </button>
                </form>
              )}

              {/* SECURITY SUB-VIEW B: REAL FINGERPRINT / BIOMETRIC */}
              {activePage === 'security' && securityView === 'biometric' && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 space-y-4">
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
                        biometricEnabledLocal
                          ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-400'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                      }`}
                    >
                      <ShieldCheck className="w-6 h-6" />
                    </div>
                    <div>
                      <h3 className="text-sm font-black text-slate-900 dark:text-white">
                        {i18nT('biometricTitle', lang)}
                      </h3>
                      <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        {biometricEnabledLocal ? i18nT('biometricActive', lang) : i18nT('biometricInactive', lang)}
                      </p>
                    </div>
                  </div>

                  {biometricChecking ? (
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 text-xs font-medium text-slate-500 flex items-center gap-2">
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>{i18nT('loading', lang)}</span>
                    </div>
                  ) : (
                    <div
                      className={`p-3 rounded-xl border text-xs font-medium leading-relaxed ${
                        biometricSupport?.supported
                          ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-200'
                          : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      {biometricSupport?.supported
                        ? i18nT('biometricSupportedNote', lang)
                        : biometricSupport?.reason || i18nT('biometricUnsupportedNote', lang)}
                    </div>
                  )}

                  {Array.isArray(user?.biometricCredentials) && user.biometricCredentials.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                        {isBn ? 'যুক্ত ডিভাইসসমূহ:' : 'Enrolled Devices:'}
                      </p>
                      <div className="space-y-1.5">
                        {user.biometricCredentials.map((cred: any) => (
                          <div
                            key={cred.id}
                            className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-bold text-slate-800 dark:text-slate-100 truncate">
                                {cred.deviceLabel || 'Device Biometric'}
                              </p>
                              <p className="text-[10px] text-slate-500 font-mono">
                                {cred.id === getLocalDeviceBiometricCredentialId(user?.uid) ? (isBn ? 'এই ডিভাইস' : 'This device') : cred.platform || 'mobile'}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={isSubmitting}
                              onClick={() => handleDisableBiometric(cred.id)}
                              className="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 font-bold hover:bg-rose-100 shrink-0 cursor-pointer"
                            >
                              {isBn ? 'মুছুন' : 'Remove'}
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-2.5 pt-1">
                    {!thisDeviceBiometricReady && (
                      <button
                        type="button"
                        disabled={isSubmitting || biometricChecking || !biometricSupport?.supported}
                        onClick={handleEnableBiometric}
                        className="w-full py-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-black transition cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
                      >
                        {isSubmitting && <RefreshCw className="w-4 h-4 animate-spin" />}
                        <span>{i18nT('biometricEnableBtn', lang)}</span>
                      </button>
                    )}
                    {biometricEnabledLocal && (
                      <>
                        {thisDeviceBiometricReady && (
                          <button
                            type="button"
                            disabled={isSubmitting || !biometricSupport?.supported}
                            onClick={handleTestBiometric}
                            className="w-full py-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-black transition cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
                          >
                            {isSubmitting && <RefreshCw className="w-4 h-4 animate-spin" />}
                            <span>{i18nT('biometricTestBtn', lang)}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={() => handleDisableBiometric()}
                          className="w-full py-3 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs font-bold hover:bg-rose-100 transition cursor-pointer disabled:opacity-50"
                        >
                          {i18nT('biometricDisableBtn', lang)}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* SECURITY SUB-VIEW C: TWO-STEP VERIFICATION (6-DIGIT) */}
              {activePage === 'security' && securityView === 'two_step' && (
                <div className="space-y-3">
                  <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-black text-slate-900 dark:text-white">
                        {i18nT('twoStepTitle', lang)}
                      </span>
                      <span
                        className={`text-[11px] font-bold px-2.5 py-0.5 rounded-md ${
                          twoStepEnabledLocal
                            ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                        }`}
                      >
                        {twoStepEnabledLocal ? i18nT('enabled', lang) : i18nT('disabled', lang)}
                      </span>
                    </div>
                    <p className="text-xs font-medium text-slate-600 dark:text-slate-300 leading-relaxed">
                      {i18nT('twoStepRuleNote', lang)}
                    </p>
                  </div>

                  {twoStepEnabledLocal && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setTwoStepActionMode('change')}
                        className={`py-2.5 px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                          twoStepActionMode === 'change'
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        {i18nT('twoStepChangeBtn', lang)}
                      </button>
                      <button
                        type="button"
                        onClick={() => setTwoStepActionMode('disable')}
                        className={`py-2.5 px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                          twoStepActionMode === 'disable'
                            ? 'bg-rose-600 text-white border-rose-600'
                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        {i18nT('twoStepDisableBtn', lang)}
                      </button>
                    </div>
                  )}

                  <form
                    onSubmit={handleTwoStepSubmit}
                    className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 space-y-3.5"
                  >
                    <BiometricStatusNotice
                      enrolled={twoStepBiometricPrompt.enrolled && !twoStepActionToken}
                      checking={twoStepBiometricPrompt.checking}
                      errorMsg={twoStepBiometricPrompt.errorMsg}
                      onRetry={twoStepBiometricPrompt.retryBiometric}
                    />

                    {twoStepActionMode === 'enable' ? (
                      !twoStepActionToken && (
                        <div>
                          <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                            {i18nT('currentPinLabel', lang)}
                          </label>
                          <input
                            type="password"
                            inputMode="numeric"
                            maxLength={4}
                            required={!twoStepActionToken}
                            value={twoStepPinVerify}
                            onChange={(e) =>
                              setTwoStepPinVerify(
                                convertBengaliToEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 4)
                              )
                            }
                            placeholder="• • • •"
                            className="w-full px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-center font-mono text-base font-bold tracking-[0.4em] text-slate-900 dark:text-white focus:outline-none focus:border-emerald-600"
                          />
                        </div>
                      )
                    ) : (
                      <div>
                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                          {i18nT('twoStepCurrent6Digit', lang)}
                        </label>
                        <input
                          type="password"
                          maxLength={64}
                          required
                          value={twoStepCurrentCode}
                          onChange={(e) => setTwoStepCurrentCode(e.target.value)}
                          placeholder={isBn ? 'বর্তমান পাসওয়ার্ড লিখুন' : 'Current password'}
                          className="w-full px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-center text-sm font-bold text-slate-900 dark:text-white focus:outline-none focus:border-emerald-600"
                        />
                      </div>
                    )}

                    {(twoStepActionMode === 'enable' || twoStepActionMode === 'change') && (
                      <>
                        <div>
                          <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                            {i18nT('twoStepEnter6Digit', lang)}
                          </label>
                          <input
                            type="password"
                            minLength={6}
                            maxLength={64}
                            required
                            value={twoStepNewCode}
                            onChange={(e) => setTwoStepNewCode(e.target.value)}
                            placeholder={isBn ? 'নাম, সংখ্যা বা চিহ্নসহ ৬+ অক্ষর' : '6+ chars (letters/numbers/symbols)'}
                            className="w-full px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-center text-sm font-bold text-slate-900 dark:text-white focus:outline-none focus:border-emerald-600"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                            {i18nT('twoStepConfirm6Digit', lang)}
                          </label>
                          <input
                            type="password"
                            minLength={6}
                            maxLength={64}
                            required
                            value={twoStepConfirmCode}
                            onChange={(e) => setTwoStepConfirmCode(e.target.value)}
                            placeholder={isBn ? 'পুনরায় পাসওয়ার্ড লিখুন' : 'Re-enter password'}
                            className="w-full px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-center text-sm font-bold text-slate-900 dark:text-white focus:outline-none focus:border-emerald-600"
                          />
                        </div>
                      </>
                    )}

                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className={`w-full py-3.5 rounded-xl text-white text-sm font-black transition cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2 ${
                        twoStepActionMode === 'disable'
                          ? 'bg-rose-600 hover:bg-rose-700'
                          : 'bg-emerald-700 hover:bg-emerald-800'
                      }`}
                    >
                      {isSubmitting && <RefreshCw className="w-4 h-4 animate-spin" />}
                      <span>
                        {twoStepActionMode === 'enable'
                          ? i18nT('twoStepEnableBtn', lang)
                          : twoStepActionMode === 'change'
                          ? i18nT('twoStepChangeBtn', lang)
                          : i18nT('twoStepDisableBtn', lang)}
                      </span>
                    </button>
                  </form>
                </div>
              )}

              {/* SECURITY SUB-VIEW D: ACTIVE LOGGED-IN DEVICES & LOGOUT ALL */}
              {activePage === 'security' && securityView === 'logout_all' && (
                <div className="space-y-3.5">
                  {/* Active Devices Count Summary Card */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-11 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <Smartphone className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                          {i18nT('activeDevicesCountLabel', lang)}
                        </p>
                        <div className="flex items-baseline gap-1.5 mt-0.5">
                          <span className="text-xl font-black font-mono text-slate-900 dark:text-white">
                            {devicesLoading ? '...' : `${toEnglishDigits(String(totalConnectedCount || activeDevices.length))} / 5`}
                          </span>
                          <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                            {i18nT('devicesUnit', lang)}
                          </span>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={fetchActiveDevices}
                      disabled={devicesLoading}
                      aria-label={i18nT('refresh', lang)}
                      className="min-h-[44px] min-w-[44px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-700 transition cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      <RefreshCw className={`w-4 h-4 ${devicesLoading ? 'animate-spin' : ''}`} />
                    </button>
                  </div>

                  {/* Loading / Error / Empty States */}
                  {devicesLoading && activeDevices.length === 0 ? (
                    <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-6 text-center space-y-2">
                      <RefreshCw className="w-5 h-5 text-emerald-600 animate-spin mx-auto" />
                      <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                        {i18nT('loadingDevicesMsg', lang)}
                      </p>
                    </div>
                  ) : devicesError ? (
                    <div className="bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900 rounded-2xl p-4 space-y-3">
                      <p className="text-xs font-bold text-rose-700 dark:text-rose-300">{devicesError}</p>
                      <button
                        type="button"
                        onClick={fetchActiveDevices}
                        className="min-h-[44px] px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-black cursor-pointer"
                      >
                        {i18nT('refresh', lang)}
                      </button>
                    </div>
                  ) : activeDevices.length === 0 ? (
                    <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 text-center">
                      <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                        {i18nT('noActiveDevicesMsg', lang)}
                      </p>
                    </div>
                  ) : (
                    /* Per-Device Logged-in Cards */
                    <div className="space-y-3">
                      {activeDevices.map((device, index) => {
                        const isConfirming = confirmRevokeId === device.sessionId;
                        const isRevoking = revokingSessionId === device.sessionId;
                        const isKept = Boolean(keptSessionIds[device.sessionId]);
                        const cleanLocation =
                          device.location &&
                          device.location !== 'অজানা অবস্থান' &&
                          device.location !== 'Unknown'
                            ? toEnglishDigits(device.location)
                            : '';
                        const metaParts = [
                          device.androidVersion ? toEnglishDigits(device.androidVersion) : device.platform,
                          device.loginTimeFormatted ? toEnglishDigits(device.loginTimeFormatted) : ''
                        ].filter(Boolean);

                        return (
                          <div
                            key={device.sessionId || `${device.deviceId}-${index}`}
                            className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 space-y-3"
                          >
                            {/* Device Header */}
                            <div className="flex items-start justify-between gap-2.5">
                              <div className="flex items-start gap-2.5 min-w-0">
                                <div
                                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                                    device.isCurrentDevice
                                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400'
                                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  <Smartphone className="w-4 h-4" />
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <p className="text-sm font-black text-slate-900 dark:text-white leading-snug break-words">
                                      {toEnglishDigits(device.deviceName || (isBn ? 'অজানা ডিভাইস' : 'Unknown Device'))}
                                    </p>
                                    {device.isPrimary && (
                                      <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700">
                                        {isBn ? 'মেইন ডিভাইস' : 'Primary'}
                                      </span>
                                    )}
                                  </div>
                                  <p
                                    className={`text-[11px] font-bold mt-0.5 ${
                                      device.isCurrentDevice
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-slate-500 dark:text-slate-400'
                                    }`}
                                  >
                                    {device.isCurrentDevice
                                      ? i18nT('thisDeviceLabel', lang)
                                      : `${i18nT('otherDeviceLabel', lang)} #${toEnglishDigits(String(index + 1))}`}
                                  </p>
                                </div>
                              </div>
                            </div>

                            {/* Phone Name & Model Number Specification Rows */}
                            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70 divide-y divide-slate-200/70 dark:divide-slate-700/70">
                              <div className="px-3 py-2 flex items-center justify-between gap-3">
                                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 shrink-0">
                                  {i18nT('phoneNameLabel', lang)}
                                </span>
                                <span className="text-xs font-extrabold text-slate-900 dark:text-white text-right break-words">
                                  {toEnglishDigits(device.deviceName || '—')}
                                </span>
                              </div>
                              <div className="px-3 py-2 flex items-center justify-between gap-3">
                                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 shrink-0">
                                  {i18nT('modelNumberLabel', lang)}
                                </span>
                                <span className="text-xs font-bold font-mono text-slate-900 dark:text-white text-right break-all">
                                  {toEnglishDigits(device.phoneModel || '—')}
                                </span>
                              </div>
                            </div>

                            {/* Unboxed Metadata Line (OS · Time · Location) */}
                            {(metaParts.length > 0 || cleanLocation) && (
                              <div className="space-y-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 leading-relaxed">
                                {metaParts.length > 0 && <p>{metaParts.join(' · ')}</p>}
                                {cleanLocation && <p className="break-words">{cleanLocation}</p>}
                              </div>
                            )}

                            {/* Per-Device Actions: Keep or Log Out */}
                            {isConfirming ? (
                              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                                <p className="text-xs font-bold text-rose-700 dark:text-rose-300">
                                  {i18nT('confirmLogoutDeviceMsg', lang)}
                                </p>
                                <div className="grid grid-cols-2 gap-2">
                                  <button
                                    type="button"
                                    disabled={isRevoking}
                                    onClick={() => setConfirmRevokeId(null)}
                                    className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-black transition cursor-pointer disabled:opacity-50"
                                  >
                                    {i18nT('cancel', lang)}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isRevoking}
                                    onClick={() => handleRevokeSingleDevice(device)}
                                    className="min-h-[44px] px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black transition cursor-pointer disabled:opacity-60 flex items-center justify-center gap-1.5"
                                  >
                                    {isRevoking && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                                    <span>{i18nT('logoutNowBtn', lang)}</span>
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-2">
                                <button
                                  type="button"
                                  disabled={isRevoking || isSubmitting}
                                  onClick={() => handleKeepDevice(device)}
                                  className={`min-h-[44px] px-3 rounded-xl border text-xs font-black transition cursor-pointer flex items-center justify-center gap-1.5 ${
                                    isKept
                                      ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                                      : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:border-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-300'
                                  }`}
                                >
                                  {isKept && <Check className="w-3.5 h-3.5" />}
                                  <span>
                                    {isKept ? i18nT('deviceKeptStatus', lang) : i18nT('keepDeviceBtn', lang)}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isRevoking || isSubmitting}
                                  onClick={() => {
                                    setConfirmLogoutAll(false);
                                    setConfirmRevokeId(device.sessionId);
                                  }}
                                  className="min-h-[44px] px-3 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/35 text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/60 text-xs font-black transition cursor-pointer flex items-center justify-center gap-1.5"
                                >
                                  <LogOut className="w-3.5 h-3.5" />
                                  <span>{i18nT('logoutThisDeviceBtn', lang)}</span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Secondary Device Privacy Notice vs Primary Bulk Logout Card */}
                  {devicesPrimaryOnly ? (
                    <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-2xl p-4">
                      <p className="text-xs font-bold text-amber-900 dark:text-amber-200 leading-relaxed">
                        {isBn
                          ? 'নিরাপত্তার জন্য শুধুমাত্র মেইন (প্রথম লগইনকৃত) ডিভাইস থেকে সংযুক্ত সব ডিভাইসের তালিকা দেখা ও নিয়ন্ত্রণ করা যাবে। এখান থেকে আপনি শুধু নিজের এই ডিভাইসটি লগআউট করতে পারবেন।'
                          : 'For security, only the primary device can view and manage all connected devices. You can log out from this device above.'}
                      </p>
                    </div>
                  ) : (
                  <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 space-y-3">
                    <p className="text-xs font-medium text-slate-600 dark:text-slate-300 leading-relaxed">
                      {i18nT('logoutAllWarning', lang)}
                    </p>
                    {confirmLogoutAll ? (
                      <div className="space-y-2.5">
                        <p className="text-xs font-bold text-rose-700 dark:text-rose-300">
                          {i18nT('confirmLogoutAllMsg', lang)}
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={() => setConfirmLogoutAll(false)}
                            className="min-h-[44px] px-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-black transition cursor-pointer disabled:opacity-50"
                          >
                            {i18nT('cancel', lang)}
                          </button>
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={handleLogoutAllDevices}
                            className="min-h-[44px] px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black transition cursor-pointer disabled:opacity-60 flex items-center justify-center gap-1.5"
                          >
                            {isSubmitting && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                            <span>{i18nT('logoutNowBtn', lang)}</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => {
                          setConfirmRevokeId(null);
                          setConfirmLogoutAll(true);
                        }}
                        className="w-full min-h-[48px] py-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-black transition cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2"
                      >
                        <LogOut className="w-4 h-4" />
                        <span>{i18nT('logoutAllBtn', lang)}</span>
                      </button>
                    )}
                  </div>
                  )}
                </div>
              )}

              {/* SECURITY SUB-VIEW E: PERMANENT ACCOUNT DELETION */}
              {activePage === 'security' && securityView === 'delete_account' && (
                <form
                  onSubmit={handleDeleteAccountSubmit}
                  className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 space-y-4"
                >
                  <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-900 flex items-start gap-2.5">
                    <ShieldAlert className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    <p className="text-xs font-medium text-rose-800 dark:text-rose-200 leading-relaxed">
                      {i18nT('deleteAccountLegalNotice', lang)}
                    </p>
                  </div>

                  <label className="flex items-start gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={deleteConfirmedCheck}
                      onChange={(e) => setDeleteConfirmedCheck(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded accent-rose-600 shrink-0"
                    />
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300 leading-relaxed">
                      {i18nT('deleteAccountCheckbox', lang)}
                    </span>
                  </label>

                  <BiometricStatusNotice
                    enrolled={deleteAccountBiometricPrompt.enrolled && !deleteActionToken}
                    checking={deleteAccountBiometricPrompt.checking}
                    errorMsg={deleteAccountBiometricPrompt.errorMsg}
                    onRetry={deleteAccountBiometricPrompt.retryBiometric}
                  />

                  {!deleteActionToken && (
                    <div>
                      <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1.5">
                        {i18nT('currentPinLabel', lang)}
                      </label>
                      <input
                        type="password"
                        inputMode="numeric"
                        maxLength={4}
                        required={!deleteActionToken}
                        value={deletePinInput}
                        onChange={(e) =>
                          setDeletePinInput(
                            convertBengaliToEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 4)
                          )
                        }
                        placeholder="• • • •"
                        className="w-full px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-center font-mono text-lg font-bold tracking-[0.4em] text-slate-900 dark:text-white focus:outline-none focus:border-rose-600"
                      />
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={isSubmitting || !deleteConfirmedCheck}
                    className="w-full py-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-black transition cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {isSubmitting && <RefreshCw className="w-4 h-4 animate-spin" />}
                    <span>{i18nT('deleteAccountBtn', lang)}</span>
                  </button>
                </form>
              )}

              {/* 2. SETTINGS SUB-PAGE */}
              {activePage === 'settings' && (
                <div className="space-y-3">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400 px-1">
                    {i18nT('settingsSubtitle', lang)}
                  </p>

                  {/* Theme Mode Card */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                          {darkMode ? <Moon className="w-4.5 h-4.5" /> : <Sun className="w-4.5 h-4.5" />}
                        </div>
                        <div>
                          <span className="block text-sm font-bold text-slate-900 dark:text-white">
                            {i18nT('themeSettingTitle', lang)}
                          </span>
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                            {darkMode ? i18nT('themeDark', lang) : i18nT('themeLight', lang)}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={darkMode}
                        onClick={handleToggleTheme}
                        className={`w-12 h-7 rounded-full p-1 transition-colors cursor-pointer ${
                          darkMode ? 'bg-emerald-700' : 'bg-slate-300'
                        }`}
                      >
                        <div
                          className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
                            darkMode ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Notifications On/Off & Mute Card */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl overflow-hidden divide-y divide-slate-100 dark:divide-slate-800">
                    <div className="p-4 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                          <Bell className="w-4.5 h-4.5" />
                        </div>
                        <div className="min-w-0">
                          <span className="block text-sm font-bold text-slate-900 dark:text-white">
                            {i18nT('notificationSettingTitle', lang)}
                          </span>
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                            {notificationsEnabled ? i18nT('on', lang) : i18nT('off', lang)} •{' '}
                            {i18nT('notificationSettingDesc', lang)}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={notificationsEnabled}
                        onClick={handleToggleNotifications}
                        className={`w-12 h-7 rounded-full p-1 transition-colors cursor-pointer shrink-0 ${
                          notificationsEnabled ? 'bg-emerald-700' : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                      >
                        <div
                          className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
                            notificationsEnabled ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    <div
                      className={`p-4 flex items-center justify-between gap-3 transition ${
                        !notificationsEnabled ? 'opacity-50' : ''
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                          {notificationsMuted ? <VolumeX className="w-4.5 h-4.5" /> : <Volume2 className="w-4.5 h-4.5" />}
                        </div>
                        <div className="min-w-0">
                          <span className="block text-sm font-bold text-slate-900 dark:text-white">
                            {i18nT('notificationMuteTitle', lang)}
                          </span>
                          <span className="block text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                            {notificationsMuted ? i18nT('muted', lang) : i18nT('unmuted', lang)} •{' '}
                            {i18nT('notificationMuteDesc', lang)}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={notificationsMuted}
                        disabled={!notificationsEnabled}
                        onClick={handleToggleMute}
                        className={`w-12 h-7 rounded-full p-1 transition-colors shrink-0 ${
                          notificationsEnabled ? 'cursor-pointer' : 'cursor-not-allowed'
                        } ${notificationsMuted ? 'bg-slate-700' : 'bg-emerald-700'}`}
                      >
                        <div
                          className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
                            notificationsMuted ? 'translate-x-0' : 'translate-x-5'
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Language Selector Card */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 space-y-3">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <Globe className="w-4.5 h-4.5" />
                      </div>
                      <div>
                        <span className="block text-sm font-bold text-slate-900 dark:text-white">
                          {i18nT('languageSettingTitle', lang)}
                        </span>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                          {i18nT('languageSettingDesc', lang)}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 pt-1" data-no-translate="true">
                      <button
                        type="button"
                        onClick={() => handleSelectLanguage('bn')}
                        className={`py-3 rounded-xl text-xs font-black border transition cursor-pointer ${
                          lang === 'bn'
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        {i18nT('banglaLangName', lang)}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectLanguage('en')}
                        className={`py-3 rounded-xl text-xs font-black border transition cursor-pointer ${
                          lang === 'en'
                            ? 'bg-emerald-700 text-white border-emerald-700'
                            : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        {i18nT('englishLangName', lang)}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* 3. INFORMATION SUB-PAGE */}
              {activePage === 'information' && (
                <div className="space-y-3">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400 px-1">
                    {i18nT('infoSubtitle', lang)}
                  </p>

                  <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl overflow-hidden divide-y divide-slate-100 dark:divide-slate-800">
                    {infoSections.map((item, idx) => {
                      const open = expandedInfoIdx === idx;
                      return (
                        <div key={idx}>
                          <button
                            type="button"
                            onClick={() => setExpandedInfoIdx(open ? null : idx)}
                            className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <FileText className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                              <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                                {toEnglishDigits(item.title)}
                              </span>
                            </div>
                            <ChevronDown
                              className={`w-4 h-4 text-slate-400 transition-transform shrink-0 ${
                                open ? 'rotate-180' : ''
                              }`}
                            />
                          </button>
                          {open && (
                            <div className="px-4 pb-4 pt-0.5 text-xs font-medium text-slate-600 dark:text-slate-300 leading-relaxed">
                              {toEnglishDigits(item.body)}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Quick Support Link */}
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectAction('chat');
                    }}
                    className="w-full bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 flex items-center justify-between text-left hover:border-emerald-300 transition cursor-pointer"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <Headphones className="w-4.5 h-4.5" />
                      </div>
                      <div>
                        <span className="block text-sm font-bold text-slate-900 dark:text-white">
                          {isBn ? 'হেল্পলাইন ও লাইভ সহায়তা' : 'Helpline & Live Support'}
                        </span>
                        <span className="block text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {supportPhoneDisplay}
                        </span>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </button>
                </div>
              )}

              {/* 4. ABOUT SUB-PAGE */}
              {activePage === 'about' && (
                <div className="space-y-3">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400 px-1">
                    {i18nT('aboutSubtitle', lang)}
                  </p>

                  <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-5 space-y-3">
                    <div className="flex items-center gap-3">
                      <div className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-100 dark:border-emerald-900 flex items-center justify-center shrink-0">
                        {appConfig?.logoUrl ? (
                          <img
                            src={appConfig.logoUrl}
                            alt="BNB"
                            className="w-full h-full object-cover rounded-2xl"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <BNBLogo size={36} />
                        )}
                      </div>
                      <div>
                        <h3 className="text-sm font-black text-slate-900 dark:text-white">
                          {isBn ? 'বিজনেস নেটওয়ার্ক বাংলাদেশ (BNB)' : 'Business Network Bangladesh (BNB)'}
                        </h3>
                        <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                          {isBn ? 'মাল্টিপারপাস কো-অপারেটিভ সোসাইটি' : 'Multipurpose Co-Operative Society'}
                        </p>
                      </div>
                    </div>

                    <p className="text-xs font-medium text-slate-600 dark:text-slate-300 leading-relaxed">
                      {isBn
                        ? 'BNB হচ্ছে বাংলাদেশের একটি আধুনিক সমবায় ও ডিজিটাল সেবা নেটওয়ার্ক, যা সদস্যদের নিরাপদ সঞ্চয়, সুদমুক্ত কর্জে হাসানা ঋণ, টেলিকম রিচার্জ, সুপার শপ এবং দ্রুত কুরিয়ার সেবা একত্রে পরিচালনা করে।'
                        : 'BNB is a member-owned cooperative and digital commerce platform in Bangladesh delivering secure savings, interest-free Qard Hasana loans, telecom services, super shop, and instant logistics.'}
                    </p>
                  </div>

                  <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                      <span className="font-semibold text-slate-500 dark:text-slate-400">
                        {isBn ? 'অফিসিয়াল হেল্পলাইন' : 'Official Helpline'}
                      </span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white">
                        {supportPhoneDisplay}
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                      <span className="font-semibold text-slate-500 dark:text-slate-400">
                        {isBn ? 'অফিসিয়াল ইমেইল' : 'Official Email'}
                      </span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white truncate max-w-[200px]">
                        {supportEmailDisplay}
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-1">
                      <span className="font-semibold text-slate-500 dark:text-slate-400">
                        {isBn ? 'অ্যাপ সংস্করণ' : 'App Version'}
                      </span>
                      <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                        v5.6.0
                      </span>
                    </div>
                  </div>

                  {/* BNB লক্ষ্যমাত্রা (Moved from Dashboard into আমাদের সম্পর্কে) */}
                  <button
                    type="button"
                    onClick={() => {
                      onSelectAction('about');
                      onClose();
                    }}
                    className="w-full bg-white dark:bg-slate-900 border border-emerald-200/80 dark:border-emerald-800/70 hover:bg-emerald-50/70 dark:hover:bg-emerald-950/30 rounded-2xl p-4 flex items-center gap-3.5 text-left transition cursor-pointer shadow-xs active:scale-[0.99]"
                  >
                    <div className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-100 dark:border-emerald-900 flex items-center justify-center shrink-0">
                      <AboutIcon className="w-9 h-9" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <span className="block text-sm font-black text-slate-900 dark:text-white">
                        {appConfig?.globalTexts?.cardAboutTitle || (isBn ? 'BNB লক্ষ্যমাত্রা' : 'BNB Target & Mission')}
                      </span>
                      <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                        {isBn ? 'কোম্পানি প্রোফাইল, নিয়মকানুন, ভবিষ্যৎ পরিকল্পনা ও মতামত' : 'Corporate guide, rules, future plans & feedback'}
                      </span>
                    </div>
                    <ChevronRight className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                  </button>
                </div>
              )}

              {/* 5. HELPLINE SUB-PAGE (Moved from BNB Telecom Quick Actions) */}
              {activePage === 'helpline' && (() => {
                const rawPhone = appConfig?.telecomHelplinePhone || appConfig?.supportPhone || '01865911728';
                const digitsOnly = rawPhone.replace(/\D/g, '');
                const waNum = digitsOnly.startsWith('88') ? digitsOnly : `88${digitsOnly}`;
                const fbRaw = appConfig?.telecomHelplineFacebook || 'https://facebook.com';
                const fbUrl = fbRaw.startsWith('http') ? fbRaw : `https://${fbRaw}`;
                const noticeText =
                  appConfig?.telecomHelplineNotice ||
                  (isBn
                    ? 'যেকোনো বিষয় জানতে বা সমস্যার সমাধানের জন্য আমাদের হেল্পলাইন ওয়াটসঅ্যাপে মেসেজ অথবা সরাসরি কল করুন।'
                    : 'Message our WhatsApp helpline or call directly for any assistance or support.');

                return (
                  <div className="space-y-4">
                    <div className="p-4 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-2xl text-xs font-bold text-emerald-900 dark:text-emerald-200 leading-relaxed flex items-start gap-2.5">
                      <Sparkles className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <span>{noticeText}</span>
                    </div>

                    <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 space-y-4 shadow-2xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[10.5px] font-black uppercase text-slate-400">
                          {isBn ? 'হেল্পলাইন নম্বর:' : 'Helpline Number:'}
                        </span>
                        <span className="text-[10px] font-black text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/70 border border-emerald-200 dark:border-emerald-800 px-2 py-0.5 rounded-md font-mono">
                          {isBn ? '24/7 সচল' : '24/7 Active'}
                        </span>
                      </div>

                      <div className="flex items-center justify-between bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-2xl p-3.5 gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <PhoneCall className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          <span className="text-base font-black text-slate-900 dark:text-white font-mono tracking-wider truncate">
                            {rawPhone}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(rawPhone).catch(() => {});
                            setCopiedHelpline(true);
                            setTimeout(() => setCopiedHelpline(false), 2000);
                          }}
                          className="flex items-center gap-1.5 text-[11px] font-black bg-white dark:bg-slate-700 hover:bg-slate-100 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-100 border border-slate-200 dark:border-slate-600 px-3 py-1.5 rounded-xl transition cursor-pointer shrink-0"
                        >
                          {copiedHelpline ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-slate-300" />
                          )}
                          <span>
                            {copiedHelpline
                              ? isBn ? 'কপি হয়েছে' : 'Copied'
                              : isBn ? 'কপি করুন' : 'Copy'}
                          </span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-2.5">
                        <a
                          href={`https://wa.me/${waNum}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full py-3.5 bg-[#25D366] hover:bg-[#20bd5a] text-white font-black text-sm rounded-2xl flex items-center justify-center gap-2 transition shadow-sm"
                        >
                          <MessageSquare className="w-5 h-5" />
                          <span>{isBn ? 'WhatsApp মেসেজ পাঠান' : 'Send WhatsApp Message'}</span>
                        </a>

                        <a
                          href={`tel:${rawPhone}`}
                          className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-sm rounded-2xl flex items-center justify-center gap-2 transition shadow-sm"
                        >
                          <PhoneCall className="w-5 h-5" />
                          <span>{isBn ? 'সরাসরি কল করুন' : 'Call Directly'}</span>
                        </a>

                        {fbRaw && (
                          <a
                            href={fbUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full py-3 bg-[#1877F2] hover:bg-[#166fe5] text-white font-black text-xs rounded-2xl flex items-center justify-center gap-2 transition shadow-sm"
                          >
                            <ExternalLink className="w-4 h-4" />
                            <span>{isBn ? 'অফিসিয়াল ফেসবুক পেজে যান' : 'Visit Official Facebook Page'}</span>
                          </a>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onSelectAction('chat');
                      }}
                      className="w-full bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 flex items-center justify-between text-left hover:border-emerald-300 transition cursor-pointer shadow-2xs"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                          <Headphones className="w-5 h-5" />
                        </div>
                        <div>
                          <span className="block text-sm font-black text-slate-900 dark:text-white">
                            {isBn ? 'লাইভ চ্যাট সহায়তা' : 'Live Chat Support'}
                          </span>
                          <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            {isBn ? 'সরাসরি এডমিনের সাথে মেসেজে কথা বলুন' : 'Chat directly with admin support'}
                          </span>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400" />
                    </button>
                  </div>
                );
              })()}
            </div>

            {/* Clean Static Security Footer */}
            <footer className="px-4 py-3 bg-white dark:bg-slate-900 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
              <span>{isBn ? 'নিরাপদ এনক্রিপ্টেড সংযোগ' : 'Encrypted Banking Session'}</span>
              <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400">BNB v5.6.0</span>
            </footer>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
});

export default DrawerMenu;
