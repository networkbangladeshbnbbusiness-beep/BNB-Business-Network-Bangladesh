import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import { User } from '../types';
import { apiUrl } from '../config/api';
import { getSessionAuthHeaders } from './sessionGuard';
import { Language, getStoredLanguage } from './i18n';

export interface BiometricSupportInfo {
  supported: boolean;
  platformAvailable: boolean;
  isEmbeddedIframeBlocked: boolean;
  reason?: string;
}

export interface BiometricActionBinding {
  actionType?: string;
  actionPayload?: Record<string, any>;
  isAdminUnlock?: boolean;
  firebaseAuthUid?: string | null;
}

export interface BiometricVerifyResult {
  verified: boolean;
  message: string;
  actionToken?: string;
  credentialId?: string;
  adminToken?: string;
  adminUid?: string;
  user?: User;
  cancelled?: boolean;
  unsupported?: boolean;
}

interface NativeBiometricPluginInterface {
  isAvailable(): Promise<{
    available: boolean;
    deviceBiometricAvailable?: boolean;
    status?: number;
    biometryType?: string;
    noneEnrolled?: boolean;
    reason?: string;
    error?: string;
  }>;
  verifyDeviceBiometric(options: {
    title?: string;
    subtitle?: string;
    negativeText?: string;
  }): Promise<{
    verified: boolean;
    usePin?: boolean;
    cancelled?: boolean;
    unsupported?: boolean;
    noneEnrolled?: boolean;
    errorCode?: number;
    message?: string;
  }>;
  hasCredential(options: { uid: string }): Promise<{
    exists: boolean;
    credentialId?: string;
    invalidated?: boolean;
  }>;
  createCredential(options: {
    uid: string;
    challenge: string;
    title?: string;
    subtitle?: string;
    negativeText?: string;
  }): Promise<{
    success: boolean;
    credentialId?: string;
    publicKey?: string;
    signature?: string;
    challenge?: string;
    cancelled?: boolean;
    unsupported?: boolean;
    errorCode?: number;
    message?: string;
  }>;
  authenticate(options: {
    uid: string;
    challenge: string;
    title?: string;
    subtitle?: string;
    negativeText?: string;
  }): Promise<{
    verified: boolean;
    credentialId?: string;
    signature?: string;
    challenge?: string;
    cancelled?: boolean;
    unsupported?: boolean;
    noCredential?: boolean;
    invalidated?: boolean;
    errorCode?: number;
    message?: string;
  }>;
  removeCredential(options: {
    uid: string;
    credentialId?: string;
  }): Promise<{ success: boolean }>;
}

const NativeBiometric = registerPlugin<NativeBiometricPluginInterface>('NativeBiometric');

const LOCAL_CRED_STORAGE_PREFIX = 'bnb_biometric_cred_';
const LOCAL_FIRST_PIN_PROMPT_PREFIX = 'bnb_fp_prompted_';

export function isNativeAndroidBiometricRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') return true;
  } catch {}
  return (window as any).Capacitor?.getPlatform?.() === 'android';
}

async function apiPostJson(endpoint: string, body: Record<string, any>): Promise<{ ok: boolean; status: number; data: any }> {
  const url = apiUrl(endpoint);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...getSessionAuthHeaders()
  };

  if (typeof window !== 'undefined' && Capacitor.isNativePlatform()) {
    try {
      const resp = await CapacitorHttp.post({
        url,
        headers,
        data: body,
        connectTimeout: 12000,
        readTimeout: 12000
      });
      const parsed = typeof resp.data === 'string' ? JSON.parse(resp.data) : resp.data;
      return {
        ok: resp.status >= 200 && resp.status < 300,
        status: resp.status,
        data: parsed
      };
    } catch {
      // Fall through to standard fetch below
    }
  }

  const resp = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
  const data = await resp.json().catch(() => null);
  return { ok: resp.ok, status: resp.status, data };
}

function bufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let str = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    str += String.fromCharCode(bytes[i]);
  }
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBuffer(base64Url: string): ArrayBuffer {
  const padded = base64Url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((base64Url.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function getLocalDeviceBiometricCredentialId(uid?: string): string {
  if (!uid || typeof window === 'undefined') return '';
  try {
    return localStorage.getItem(`${LOCAL_CRED_STORAGE_PREFIX}${uid}`) || '';
  } catch {
    return '';
  }
}

export function setLocalDeviceBiometricCredentialId(uid: string, credentialId: string): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    if (credentialId) {
      localStorage.setItem(`${LOCAL_CRED_STORAGE_PREFIX}${uid}`, credentialId);
      localStorage.setItem('amb_biometric_enabled', 'true');
    } else {
      localStorage.removeItem(`${LOCAL_CRED_STORAGE_PREFIX}${uid}`);
      localStorage.setItem('amb_biometric_enabled', 'false');
    }
  } catch {}
}

export function hasBiometricFirstPinPromptDone(uid?: string): boolean {
  if (!uid || typeof window === 'undefined') return true;
  try {
    return localStorage.getItem(`${LOCAL_FIRST_PIN_PROMPT_PREFIX}${uid}`) === '1';
  } catch {
    return false;
  }
}

export function markBiometricFirstPinPromptDone(uid?: string): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    localStorage.setItem(`${LOCAL_FIRST_PIN_PROMPT_PREFIX}${uid}`, '1');
  } catch {}
}

export function clearLocalBiometricCache(uid?: string): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem('amb_biometric_enabled');
    if (uid) {
      localStorage.removeItem(`${LOCAL_CRED_STORAGE_PREFIX}${uid}`);
      localStorage.removeItem(`${LOCAL_FIRST_PIN_PROMPT_PREFIX}${uid}`);
      if (isNativeAndroidBiometricRuntime()) {
        NativeBiometric.removeCredential({ uid }).catch(() => {});
      }
    } else {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && (key.startsWith(LOCAL_CRED_STORAGE_PREFIX) || key.startsWith(LOCAL_FIRST_PIN_PROMPT_PREFIX))) {
          localStorage.removeItem(key);
        }
      }
    }
  } catch {}
}

/**
 * Checks whether the user currently has real biometric credentials enrolled for THIS runtime type.
 */
export function hasRealBiometricEnrolled(user?: Partial<User> | null): boolean {
  if (!user?.uid) return false;
  const creds = Array.isArray(user.biometricCredentials) ? user.biometricCredentials : [];
  if (user.biometricsEnabled === false && creds.length === 0) {
    return false;
  }

  const isNative = isNativeAndroidBiometricRuntime();
  const localId = getLocalDeviceBiometricCredentialId(user.uid);

  if (isNative) {
    const nativeCreds = creds.filter(
      (c: any) => c && c.keyType === 'android-ecdsa-spki' && typeof c.id === 'string' && typeof c.publicKey === 'string' && c.publicKey.length > 0
    );
    if (localId) {
      if (nativeCreds.length > 0) {
        return nativeCreds.some((c: any) => c.id === localId);
      }
      return user.biometricsEnabled === true;
    }
    return nativeCreds.length > 0;
  }

  const webauthnCreds = creds.filter(
    (c: any) => c && c.keyType !== 'android-ecdsa-spki' && typeof c.id === 'string' && typeof c.publicKey === 'string' && c.publicKey.length > 0
  );
  if (webauthnCreds.length > 0) return true;
  if (user.biometricsEnabled === true && localId && !localId.startsWith('BNB_BIOMETRIC_KEY_')) return true;
  return false;
}

/**
 * Async device-level readiness check so a credential enrolled on another device
 * does not wrongly auto-trigger biometric prompt on a fresh Android phone.
 */
export async function isDeviceBiometricReadyForUser(
  user?: Partial<User> | null
): Promise<boolean> {
  if (!user?.uid) return false;
  if (user.biometricsEnabled === false) return false;

  const creds = Array.isArray(user.biometricCredentials) ? user.biometricCredentials : [];

  if (isNativeAndroidBiometricRuntime()) {
    try {
      const avail = await NativeBiometric.isAvailable();
      if (!avail?.available) return false;
      const localCheck = await NativeBiometric.hasCredential({ uid: user.uid });
      if (!localCheck?.exists || !localCheck.credentialId) {
        setLocalDeviceBiometricCredentialId(user.uid, '');
        return false;
      }
      const nativeCreds = creds.filter((c: any) => c && c.keyType === 'android-ecdsa-spki' && typeof c.publicKey === 'string' && c.publicKey.length > 0);
      if (creds.length > 0 && !nativeCreds.some((c: any) => c.id === localCheck.credentialId)) {
        // Key exists locally but was wiped on server (e.g. PIN reset) -> clean up local orphan
        await NativeBiometric.removeCredential({ uid: user.uid }).catch(() => {});
        setLocalDeviceBiometricCredentialId(user.uid, '');
        return false;
      }
      setLocalDeviceBiometricCredentialId(user.uid, localCheck.credentialId);
      return creds.length > 0 || user.biometricsEnabled === true;
    } catch {
      return false;
    }
  }

  return hasRealBiometricEnrolled(user);
}

/**
 * Determines whether we should show the system OS biometric registration prompt right after the first correct PIN unlock.
 */
export async function shouldPromptBiometricAfterFirstPin(
  user?: Partial<User> | null,
  lang: Language = getStoredLanguage()
): Promise<boolean> {
  if (!user?.uid) return false;

  if (isNativeAndroidBiometricRuntime()) {
    try {
      const ready = await isDeviceBiometricReadyForUser(user);
      if (ready) return false;
      if (hasBiometricFirstPinPromptDone(user.uid)) return false;
      const support = await checkBiometricHardwareSupport(lang);
      return support.supported;
    } catch {
      return false;
    }
  }

  if (hasBiometricFirstPinPromptDone(user.uid)) return false;
  if (getLocalDeviceBiometricCredentialId(user.uid)) return false;
  const support = await checkBiometricHardwareSupport(lang);
  return support.supported && !support.isEmbeddedIframeBlocked;
}

/**
 * Checks whether genuine platform biometric hardware is supported:
 * - Play Store Android APK: androidx.biometric.BiometricManager (BIOMETRIC_STRONG) + AndroidKeyStore
 * - HTTPS Web Browser: WebAuthn Platform Authenticator
 */
export async function checkBiometricHardwareSupport(
  lang: Language = getStoredLanguage()
): Promise<BiometricSupportInfo> {
  const isBn = lang === 'bn';

  if (isNativeAndroidBiometricRuntime()) {
    try {
      const res = await NativeBiometric.isAvailable();
      if (res?.available) {
        return {
          supported: true,
          platformAvailable: true,
          isEmbeddedIframeBlocked: false
        };
      }
      return {
        supported: false,
        platformAvailable: false,
        isEmbeddedIframeBlocked: false,
        reason:
          res?.reason ||
          (isBn
            ? 'এই ডিভাইসে হার্ডওয়্যার ফিঙ্গারপ্রিন্ট সেন্সর সক্রিয় পাওয়া যায়নি। ৪ সংখ্যার পিন ব্যবহার করুন।'
            : 'No hardware fingerprint biometric is enrolled on this device. Use 4-digit PIN.')
      };
    } catch {
      return {
        supported: false,
        platformAvailable: false,
        isEmbeddedIframeBlocked: false,
        reason: isBn
          ? 'ডিভাইসের ফিঙ্গারপ্রিন্ট সেন্সর পরীক্ষা করা যায়নি। ৪ সংখ্যার পিন ব্যবহার করুন।'
          : 'Could not access device biometric sensor. Use PIN.'
      };
    }
  }

  if (typeof window === 'undefined' || !window.PublicKeyCredential || !navigator.credentials) {
    return {
      supported: false,
      platformAvailable: false,
      isEmbeddedIframeBlocked: false,
      reason: isBn
        ? 'এই ব্রাউজার বা ডিভাইসে ফিঙ্গারপ্রিন্ট / WebAuthn বায়োমেট্রিক সমর্থিত নয়। ৪ সংখ্যার পিন ব্যবহার করুন।'
        : 'WebAuthn biometric API is not supported on this device or browser. Please use your 4-digit PIN.'
    };
  }

  let platformAvailable = false;
  try {
    if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
      platformAvailable = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    }
  } catch {
    platformAvailable = false;
  }

  let isEmbeddedIframeBlocked = false;
  try {
    const permPolicy = (document as any).featurePolicy || (document as any).permissionsPolicy;
    if (permPolicy && typeof permPolicy.allowsFeature === 'function') {
      if (!permPolicy.allowsFeature('publickey-credentials-create') || !permPolicy.allowsFeature('publickey-credentials-get')) {
        isEmbeddedIframeBlocked = true;
      }
    }
  } catch {}

  if (!platformAvailable) {
    return {
      supported: false,
      platformAvailable: false,
      isEmbeddedIframeBlocked,
      reason: isBn
        ? 'এই ডিভাইসে সিস্টেম ফিঙ্গারপ্রিন্ট বা বায়োমেট্রিক স্ক্রিন-লক সেটআপ পাওয়া যায়নি। পিন ব্যবহার করুন।'
        : 'No platform fingerprint or biometric authenticator was detected on this device. Use PIN.'
    };
  }

  return {
    supported: true,
    platformAvailable: true,
    isEmbeddedIframeBlocked
  };
}

/**
 * Enrolls the existing phone hardware biometric (never asks user to add a new OS fingerprint):
 * - Android APK: AndroidKeyStore EC KeyPair + BiometricPrompt signature verification on server
 * - HTTPS Web: navigator.credentials.create() + @simplewebauthn/server verification
 */
export async function registerRealBiometric(
  user: User,
  lang: Language = getStoredLanguage()
): Promise<{ success: boolean; credentialId?: string; message: string; cancelled?: boolean }> {
  const isBn = lang === 'bn';
  const support = await checkBiometricHardwareSupport(lang);
  if (!support.supported) {
    return { success: false, message: support.reason || (isBn ? 'বায়োমেট্রিক সমর্থিত নয়।' : 'Biometric not supported.') };
  }

  if (isNativeAndroidBiometricRuntime()) {
    try {
      const chRes = await apiPostJson('/api/biometric/challenge', {
        uid: user.uid,
        purpose: 'register',
        mode: 'native-android',
        actionType: 'biometric_register',
        actionPayload: { uid: user.uid }
      });
      const chData = chRes.data;
      if (!chRes.ok || !chData?.challengeId || !chData?.challenge) {
        return {
          success: false,
          message: chData?.error || (isBn ? 'বায়োমেট্রিক চ্যালেঞ্জ তৈরি করা যায়নি। পিন ব্যবহার করুন।' : 'Failed to start biometric setup.')
        };
      }

      const nativeRes = await NativeBiometric.createCredential({
        uid: user.uid,
        challenge: chData.challenge,
        title: isBn ? 'ফিঙ্গারপ্রিন্ট নিরাপত্তা সক্রিয় করুন' : 'Enable Fingerprint Lock',
        subtitle: isBn ? 'ফোনের সিস্টেম ফিঙ্গারপ্রিন্ট সেন্সরে আঙুল স্পর্শ করুন' : 'Touch the phone fingerprint sensor to enable',
        negativeText: isBn ? 'এখন নয়' : 'Not now'
      });

      if (!nativeRes?.success || !nativeRes.credentialId || !nativeRes.publicKey || !nativeRes.signature) {
        return {
          success: false,
          cancelled: Boolean(nativeRes?.cancelled),
          message:
            nativeRes?.message ||
            (isBn
              ? 'ফিঙ্গারপ্রিন্ট যুক্ত করা সম্পন্ন হয়নি। আপনি ৪ সংখ্যার পিন ব্যবহার করতে পারেন।'
              : 'Fingerprint setup was not completed.')
        };
      }

      const regRes = await apiPostJson('/api/biometric/register', {
        uid: user.uid,
        challengeId: chData.challengeId,
        mode: 'native-android',
        credentialId: nativeRes.credentialId,
        publicKey: nativeRes.publicKey,
        signature: nativeRes.signature,
        deviceLabel: 'Android Fingerprint / Biometric',
        platform: 'android'
      });
      const regData = regRes.data;
      if (!regRes.ok || !regData?.success) {
        await NativeBiometric.removeCredential({ uid: user.uid, credentialId: nativeRes.credentialId }).catch(() => {});
        return {
          success: false,
          message: regData?.error || (isBn ? 'সার্ভারে ফিঙ্গারপ্রিন্ট যাচাই ও সংরক্ষণ ব্যর্থ হয়েছে।' : 'Failed to verify and save biometric credential.')
        };
      }

      setLocalDeviceBiometricCredentialId(user.uid, nativeRes.credentialId);
      markBiometricFirstPinPromptDone(user.uid);
      return {
        success: true,
        credentialId: nativeRes.credentialId,
        message: isBn
          ? 'আপনার ফোনের সিস্টেম ফিঙ্গারপ্রিন্ট সফলভাবে সক্রিয় হয়েছে।'
          : 'Phone fingerprint authentication enabled successfully.'
      };
    } catch {
      return {
        success: false,
        message: isBn
          ? 'ফোনের ফিঙ্গারপ্রিন্ট সক্রিয় করা যায়নি। ৪ সংখ্যার পিন ব্যবহার করুন।'
          : 'Could not enable fingerprint authentication. Use 4-digit PIN.'
      };
    }
  }

  try {
    const chRes = await apiPostJson('/api/biometric/challenge', {
      uid: user.uid,
      purpose: 'register',
      mode: 'webauthn',
      actionType: 'biometric_register',
      actionPayload: { uid: user.uid }
    });
    const chData = chRes.data;
    if (!chRes.ok || !chData?.challengeId || !chData?.options?.challenge) {
      return {
        success: false,
        message: chData?.error || (isBn ? 'বায়োমেট্রিক চ্যালেঞ্জ তৈরি করা যায়নি। পিন ব্যবহার করুন।' : 'Failed to start biometric setup.')
      };
    }

    const opts = chData.options;
    const publicKeyOptions: PublicKeyCredentialCreationOptions = {
      challenge: base64UrlToBuffer(opts.challenge),
      rp: {
        name: opts.rp?.name || 'BNB Business Network Bangladesh',
        id: opts.rp?.id || chData.rpId || window.location.hostname
      },
      user: {
        id: base64UrlToBuffer(opts.user?.id || ''),
        name: opts.user?.name || user.phone || user.email || user.memberId || user.uid,
        displayName: opts.user?.displayName || user.name || 'BNB Member'
      },
      pubKeyCredParams: Array.isArray(opts.pubKeyCredParams) && opts.pubKeyCredParams.length > 0
        ? opts.pubKeyCredParams
        : [
            { type: 'public-key', alg: -7 },
            { type: 'public-key', alg: -257 }
          ],
      timeout: Number(opts.timeout) || 60000,
      attestation: opts.attestation || 'none',
      excludeCredentials: [],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'preferred'
      }
    };

    const credential = (await navigator.credentials.create({
      publicKey: publicKeyOptions
    })) as PublicKeyCredential | null;

    if (!credential) {
      return {
        success: false,
        cancelled: true,
        message: isBn ? 'ফিঙ্গারপ্রিন্ট যুক্ত করা বাতিল করা হয়েছে। আপনি ৪ সংখ্যার পিন ব্যবহার করতে পারেন।' : 'Biometric enrollment was cancelled.'
      };
    }

    const response = credential.response as AuthenticatorAttestationResponse;
    const credentialId = credential.id || bufferToBase64Url(credential.rawId);
    const rawId = bufferToBase64Url(credential.rawId);
    const transports = typeof (response as any).getTransports === 'function' ? (response as any).getTransports() : ['internal'];

    const attestationResponse = {
      id: credentialId,
      rawId,
      type: credential.type || 'public-key',
      authenticatorAttachment: (credential as any).authenticatorAttachment || 'platform',
      clientExtensionResults: credential.getClientExtensionResults ? credential.getClientExtensionResults() : {},
      response: {
        clientDataJSON: bufferToBase64Url(response.clientDataJSON),
        attestationObject: bufferToBase64Url(response.attestationObject),
        transports
      }
    };

    const deviceLabel = navigator.userAgent?.includes('Android')
      ? 'Android Fingerprint / Biometric'
      : navigator.userAgent?.includes('iPhone') || navigator.userAgent?.includes('iPad')
      ? 'Apple Touch ID / Face ID'
      : 'Device Biometric';

    const regRes = await apiPostJson('/api/biometric/register', {
      uid: user.uid,
      challengeId: chData.challengeId,
      mode: 'webauthn',
      attestationResponse,
      deviceLabel,
      platform: navigator.platform || 'mobile'
    });
    const regData = regRes.data;
    if (!regRes.ok || !regData?.success) {
      return {
        success: false,
        message: regData?.error || (isBn ? 'সার্ভারে বায়োমেট্রিক যাচাই ও সংরক্ষণ ব্যর্থ হয়েছে।' : 'Failed to verify and save biometric credential.')
      };
    }

    setLocalDeviceBiometricCredentialId(user.uid, credentialId);
    markBiometricFirstPinPromptDone(user.uid);
    return {
      success: true,
      credentialId,
      message: isBn
        ? 'আপনার ডিভাইসের ফিঙ্গারপ্রিন্ট সফলভাবে সক্রিয় হয়েছে।'
        : 'Device fingerprint authentication enabled successfully.'
    };
  } catch (err: any) {
    const name = String(err?.name || '');
    const msg = String(err?.message || '');
    if (name === 'NotAllowedError') {
      return {
        success: false,
        cancelled: true,
        message:
          msg.toLowerCase().includes('permissions policy') || msg.toLowerCase().includes('publickey-credentials')
            ? (isBn
                ? 'এম্বেডেড ফ্রেমে WebAuthn সীমাবদ্ধ রয়েছে। মূল সাইটে খুললে আসল ফিঙ্গারপ্রিন্ট সেন্সর কাজ করবে; এখন পিন ব্যবহার করুন।'
                : 'Biometric prompt is restricted inside embedded frames. Use PIN or open in full browser.')
            : (isBn
                ? 'ফিঙ্গারপ্রিন্ট যাচাই বাতিল করা হয়েছে বা অনুমোদিত হয়নি। ৪ সংখ্যার পিন ব্যবহার করুন।'
                : 'Biometric prompt was cancelled or not permitted.')
      };
    }
    if (name === 'SecurityError') {
      return {
        success: false,
        message: isBn
          ? 'নিরাপদ HTTPS ডোমেইন ছাড়া ফিঙ্গারপ্রিন্ট সেন্সর চালু করা যায় না। পিন ব্যবহার করুন।'
          : 'Biometric authentication requires a secure HTTPS origin.'
      };
    }
    return {
      success: false,
      message: isBn
        ? 'ফিঙ্গারপ্রিন্ট সক্রিয় করা যায়নি। ৪ সংখ্যার পিন ব্যবহার করুন।'
        : 'Could not enable biometric authentication. Please use PIN.'
    };
  }
}

/**
 * Verifies user's identity via real OS Biometric / Fingerprint sensor:
 * - Android APK: Native BiometricPrompt (CryptoObject ECDSA signature) + server verification
 * - HTTPS Web: navigator.credentials.get() + @simplewebauthn/server verification
 */
export async function verifyRealBiometric(
  user: Partial<User> & { uid: string },
  lang: Language = getStoredLanguage(),
  binding?: BiometricActionBinding
): Promise<BiometricVerifyResult> {
  const isBn = lang === 'bn';
  const support = await checkBiometricHardwareSupport(lang);
  if (!support.supported) {
    return {
      verified: false,
      unsupported: true,
      message: support.reason || (isBn ? 'এই ডিভাইসে ফিঙ্গারপ্রিন্ট সমর্থিত নয়। পিন ব্যবহার করুন।' : 'Biometric not supported.')
    };
  }

  const purpose = binding?.isAdminUnlock ? 'admin_unlock' : 'verify';
  const actionType = binding?.actionType || (binding?.isAdminUnlock ? 'admin_unlock' : 'pin_unlock');
  const actionPayload = binding?.actionPayload ?? {};
  const verifyEndpoint = binding?.isAdminUnlock ? '/api/admin/auth/biometric-session' : '/api/biometric/verify';

  if (isNativeAndroidBiometricRuntime()) {
    try {
      const localCheck = await NativeBiometric.hasCredential({ uid: user.uid });
      if (!localCheck?.exists || !localCheck.credentialId) {
        setLocalDeviceBiometricCredentialId(user.uid, '');
        return {
          verified: false,
          unsupported: true,
          message: localCheck?.invalidated
            ? (isBn ? 'ফোনের ফিঙ্গারপ্রিন্ট পরিবর্তন হওয়ায় নিরাপত্তা কী রিসেট হয়েছে। ৪ সংখ্যার পিন দিন।' : 'Device fingerprints changed. Please use PIN.')
            : (isBn ? 'এই ডিভাইসে এখনও ফিঙ্গারপ্রিন্ট সক্রিয় করা হয়নি। ৪ সংখ্যার পিন দিন।' : 'No biometric credential on this phone. Use PIN.')
        };
      }

      const chRes = await apiPostJson('/api/biometric/challenge', {
        uid: user.uid,
        purpose,
        mode: 'native-android',
        credentialId: localCheck.credentialId,
        actionType,
        actionPayload
      });
      const chData = chRes.data;
      if (!chRes.ok || !chData?.challengeId || !chData?.challenge) {
        if (chData?.noCredentials) {
          await NativeBiometric.removeCredential({ uid: user.uid }).catch(() => {});
          setLocalDeviceBiometricCredentialId(user.uid, '');
        }
        return {
          verified: false,
          unsupported: Boolean(chData?.noCredentials),
          message: chData?.error || (isBn ? 'বায়োমেট্রিক চ্যালেঞ্জ শুরু করা যায়নি। ৪ সংখ্যার পিন ব্যবহার করুন।' : 'Could not initiate biometric challenge.')
        };
      }

      const nativeAuth = await NativeBiometric.authenticate({
        uid: user.uid,
        challenge: chData.challenge,
        title: isBn ? 'ফিঙ্গারপ্রিন্ট যাচাই' : 'Fingerprint Verification',
        subtitle: isBn ? 'নিরাপত্তা নিশ্চিত করতে ফোনের ফিঙ্গারপ্রিন্ট সেন্সরে আঙুল স্পর্শ করুন' : 'Touch your fingerprint sensor to verify',
        negativeText: isBn ? '৪ সংখ্যার পিন ব্যবহার করুন' : 'Use 4-digit PIN'
      });

      if (!nativeAuth?.verified || !nativeAuth.signature || !nativeAuth.credentialId) {
        if (nativeAuth?.noCredential || nativeAuth?.invalidated) {
          setLocalDeviceBiometricCredentialId(user.uid, '');
        }
        return {
          verified: false,
          cancelled: Boolean(nativeAuth?.cancelled),
          unsupported: Boolean(nativeAuth?.noCredential || nativeAuth?.unsupported),
          message:
            nativeAuth?.message ||
            (isBn ? 'ফিঙ্গারপ্রিন্ট যাচাই বাতিল বা ব্যর্থ হয়েছে। ৪ সংখ্যার পিন দিন।' : 'Biometric verification cancelled or failed.')
        };
      }

      const verifyRes = await apiPostJson(verifyEndpoint, {
        uid: user.uid,
        challengeId: chData.challengeId,
        mode: 'native-android',
        credentialId: nativeAuth.credentialId,
        signature: nativeAuth.signature,
        actionType,
        actionPayload,
        ...(binding?.firebaseAuthUid ? { firebaseAuthUid: binding.firebaseAuthUid } : {})
      });
      const verifyData = verifyRes.data;
      if (!verifyRes.ok || !verifyData?.verified) {
        if (verifyData?.noCredentials) {
          await NativeBiometric.removeCredential({ uid: user.uid }).catch(() => {});
          setLocalDeviceBiometricCredentialId(user.uid, '');
        }
        return {
          verified: false,
          message: verifyData?.error || (isBn ? 'ফিঙ্গারপ্রিন্ট যাচাই ব্যর্থ হয়েছে। ৪ সংখ্যার পিন ব্যবহার করুন।' : 'Biometric verification failed.')
        };
      }

      setLocalDeviceBiometricCredentialId(user.uid, verifyData.credentialId || nativeAuth.credentialId);
      return {
        verified: true,
        actionToken: verifyData.actionToken,
        credentialId: verifyData.credentialId || nativeAuth.credentialId,
        adminToken: verifyData.adminToken,
        adminUid: verifyData.adminUid,
        user: verifyData.user,
        message: isBn ? 'ফিঙ্গারপ্রিন্ট সফলভাবে যাচাই হয়েছে।' : 'Biometric verification succeeded.'
      };
    } catch {
      return {
        verified: false,
        message: isBn ? 'ফিঙ্গারপ্রিন্ট যাচাই সম্পন্ন করা যায়নি। ৪ সংখ্যার পিন ব্যবহার করুন।' : 'Biometric verification failed.'
      };
    }
  }

  if (!hasRealBiometricEnrolled(user)) {
    return {
      verified: false,
      unsupported: true,
      message: isBn
        ? 'এই অ্যাকাউন্টে এখনও ফিঙ্গারপ্রিন্ট সক্রিয় করা হয়নি। পিন ব্যবহার করুন।'
        : 'No biometric credential registered yet. Please use PIN.'
    };
  }

  try {
    const chRes = await apiPostJson('/api/biometric/challenge', {
      uid: user.uid,
      purpose,
      mode: 'webauthn',
      actionType,
      actionPayload
    });
    const chData = chRes.data;
    if (!chRes.ok || !chData?.challengeId || !chData?.options?.challenge) {
      return {
        verified: false,
        unsupported: Boolean(chData?.noCredentials),
        message: chData?.error || (isBn ? 'বায়োমেট্রিক চ্যালেঞ্জ শুরু করা যায়নি। পিন ব্যবহার করুন।' : 'Could not initiate biometric challenge.')
      };
    }

    const opts = chData.options;
    const allowCredentials: PublicKeyCredentialDescriptor[] = Array.isArray(opts.allowCredentials)
      ? opts.allowCredentials
          .filter((c: any) => c && typeof c.id === 'string' && c.id.length > 0)
          .map((c: any) => ({
            type: 'public-key' as const,
            id: base64UrlToBuffer(c.id),
            transports: Array.isArray(c.transports) ? c.transports : ['internal']
          }))
      : [];

    if (allowCredentials.length === 0) {
      return {
        verified: false,
        unsupported: true,
        message: isBn ? 'নিবন্ধিত ফিঙ্গারপ্রিন্ট পাওয়া যায়নি। পিন ব্যবহার করুন।' : 'No registered biometric keys found.'
      };
    }

    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: base64UrlToBuffer(opts.challenge),
        rpId: opts.rpId || chData.rpId || window.location.hostname,
        allowCredentials,
        userVerification: 'required',
        timeout: Number(opts.timeout) || 60000
      }
    })) as PublicKeyCredential | null;

    if (!assertion) {
      return {
        verified: false,
        cancelled: true,
        message: isBn ? 'ফিঙ্গারপ্রিন্ট যাচাই বাতিল করা হয়েছে। পিন দিয়ে নিশ্চিত করুন।' : 'Biometric verification cancelled.'
      };
    }

    const authResp = assertion.response as AuthenticatorAssertionResponse;
    const assertionId = assertion.id || bufferToBase64Url(assertion.rawId);
    const assertionResponse = {
      id: assertionId,
      rawId: bufferToBase64Url(assertion.rawId),
      type: assertion.type || 'public-key',
      authenticatorAttachment: (assertion as any).authenticatorAttachment || 'platform',
      clientExtensionResults: assertion.getClientExtensionResults ? assertion.getClientExtensionResults() : {},
      response: {
        clientDataJSON: bufferToBase64Url(authResp.clientDataJSON),
        authenticatorData: bufferToBase64Url(authResp.authenticatorData),
        signature: bufferToBase64Url(authResp.signature),
        userHandle: authResp.userHandle ? bufferToBase64Url(authResp.userHandle) : undefined
      }
    };

    const verifyRes = await apiPostJson(verifyEndpoint, {
      uid: user.uid,
      challengeId: chData.challengeId,
      mode: 'webauthn',
      actionType,
      actionPayload,
      assertionResponse,
      ...(binding?.firebaseAuthUid ? { firebaseAuthUid: binding.firebaseAuthUid } : {})
    });
    const verifyData = verifyRes.data;
    if (!verifyRes.ok || !verifyData?.verified) {
      return {
        verified: false,
        message: verifyData?.error || (isBn ? 'ফিঙ্গারপ্রিন্ট যাচাই ব্যর্থ হয়েছে। ৪ সংখ্যার পিন ব্যবহার করুন।' : 'Biometric verification failed.')
      };
    }

    setLocalDeviceBiometricCredentialId(user.uid, verifyData.credentialId || assertionId);
    return {
      verified: true,
      actionToken: verifyData.actionToken,
      credentialId: verifyData.credentialId || assertionId,
      adminToken: verifyData.adminToken,
      adminUid: verifyData.adminUid,
      user: verifyData.user,
      message: isBn ? 'ফিঙ্গারপ্রিন্ট সফলভাবে যাচাই হয়েছে।' : 'Biometric verification succeeded.'
    };
  } catch (err: any) {
    const name = String(err?.name || '');
    const msg = String(err?.message || '');
    if (name === 'NotAllowedError') {
      const policyBlocked =
        msg.toLowerCase().includes('permissions policy') || msg.toLowerCase().includes('publickey-credentials');
      return {
        verified: false,
        cancelled: true,
        message: policyBlocked
          ? (isBn
              ? 'এম্বেডেড প্রিভিউ ফ্রেমে ফিঙ্গারপ্রিন্ট সেন্সর সীমাবদ্ধ। ৪ সংখ্যার পিন দিয়ে আনলক করুন।'
              : 'Embedded frame blocks WebAuthn. Please use your 4-digit PIN.')
          : (isBn
              ? 'ফিঙ্গারপ্রিন্ট যাচাই বাতিল বা ব্যর্থ হয়েছে। ৪ সংখ্যার পিন দিয়ে নিশ্চিত করুন।'
              : 'Biometric verification was cancelled or failed. Use your 4-digit PIN.')
      };
    }
    return {
      verified: false,
      message: isBn ? 'ফিঙ্গারপ্রিন্ট যাচাই সম্পন্ন করা যায়নি। পিন ব্যবহার করুন।' : 'Biometric verification failed.'
    };
  }
}

export async function consumeServerActionToken(
  uid: string,
  actionToken: string,
  actionType: string,
  actionPayload: Record<string, any> = {}
): Promise<{ ok: boolean; error?: string }> {
  if (!uid || !actionToken || !actionType) {
    return { ok: false, error: 'ভেরিফিকেশন টোকেন অনুপস্থিত।' };
  }
  try {
    const res = await apiPostJson('/api/security/consume-action-token', {
      uid,
      actionToken,
      actionType,
      actionPayload
    });
    if (!res.ok || (!res.data?.ok && !res.data?.verified)) {
      return { ok: false, error: res.data?.error || 'ভেরিফিকেশন টোকেন বৈধ নয় বা মেয়াদ শেষ হয়েছে।' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'সার্ভারের সাথে যাচাই সংযোগ করা যায়নি।' };
  }
}

export async function disableRealBiometric(
  user: User,
  lang: Language = getStoredLanguage(),
  credentialId?: string
): Promise<{ success: boolean; remainingCount?: number; message: string }> {
  const isBn = lang === 'bn';
  try {
    const res = await apiPostJson('/api/biometric/disable', {
      uid: user.uid,
      ...(credentialId ? { credentialId } : {})
    });
    const data = res.data;
    if (!res.ok || !data?.success) {
      return {
        success: false,
        message: data?.error || (isBn ? 'বায়োমেট্রিক বন্ধ করতে সমস্যা হয়েছে।' : 'Failed to disable biometrics.')
      };
    }
    const localId = getLocalDeviceBiometricCredentialId(user.uid);
    if (!credentialId || credentialId === localId || Number(data.remainingCount || 0) === 0) {
      setLocalDeviceBiometricCredentialId(user.uid, '');
      if (isNativeAndroidBiometricRuntime()) {
        await NativeBiometric.removeCredential({ uid: user.uid, ...(credentialId ? { credentialId } : {}) }).catch(() => {});
      }
    }
    return {
      success: true,
      remainingCount: Number(data.remainingCount || 0),
      message: credentialId
        ? (isBn ? 'নির্বাচিত ডিভাইসের ফিঙ্গারপ্রিন্ট মুছে ফেলা হয়েছে।' : 'Selected device biometric removed.')
        : (isBn ? 'সব ডিভাইসের ফিঙ্গারপ্রিন্ট সফলভাবে বন্ধ করা হয়েছে।' : 'All biometric credentials disabled successfully.')
    };
  } catch {
    return {
      success: false,
      message: isBn ? 'সার্ভারের সাথে সংযোগ পাওয়া যায়নি।' : 'Unable to reach server.'
    };
  }
}

const LOCAL_ONLY_LOCK_WEBAUTHN_KEY = 'bnb_local_lock_webauthn_id';

/**
 * Checks device fingerprint availability for "নিরাপত্তা লক" strictly on-device.
 * Never sends biometric data to any server.
 */
export async function checkLockScreenBiometricSupport(
  lang: Language = getStoredLanguage()
): Promise<BiometricSupportInfo> {
  const isBn = lang === 'bn';

  if (isNativeAndroidBiometricRuntime()) {
    try {
      const res = await NativeBiometric.isAvailable();
      const canUse = Boolean(res?.deviceBiometricAvailable ?? res?.available);
      if (canUse) {
        return {
          supported: true,
          platformAvailable: true,
          isEmbeddedIframeBlocked: false
        };
      }
      return {
        supported: false,
        platformAvailable: false,
        isEmbeddedIframeBlocked: false,
        reason: res?.noneEnrolled
          ? (isBn ? 'এই ফোনে কোনো ফিঙ্গারপ্রিন্ট সেট করা নেই। PIN ব্যবহার করুন।' : 'No fingerprint is enrolled on this phone. Use PIN.')
          : (isBn ? 'এই ফোনে ফিঙ্গারপ্রিন্ট সুবিধা পাওয়া যায়নি। PIN ব্যবহার করুন।' : 'Fingerprint sensor is unavailable on this phone. Use PIN.')
      };
    } catch {
      return {
        supported: false,
        platformAvailable: false,
        isEmbeddedIframeBlocked: false,
        reason: isBn ? 'এই ফোনে ফিঙ্গারপ্রিন্ট সুবিধা পাওয়া যায়নি। PIN ব্যবহার করুন।' : 'Fingerprint sensor unavailable. Use PIN.'
      };
    }
  }

  const webSupport = await checkBiometricHardwareSupport(lang);
  if (!webSupport.supported || webSupport.isEmbeddedIframeBlocked) {
    return {
      supported: false,
      platformAvailable: false,
      isEmbeddedIframeBlocked: webSupport.isEmbeddedIframeBlocked,
      reason: isBn ? 'এই ফোনে ফিঙ্গারপ্রিন্ট সুবিধা পাওয়া যায়নি। PIN ব্যবহার করুন।' : 'Fingerprint authentication is unavailable here. Use PIN.'
    };
  }
  return webSupport;
}

/**
 * Pure on-device sensor verification for "নিরাপত্তা লক":
 * - Play Store / Android APK: Native Android BiometricPrompt (BIOMETRIC_STRONG | BIOMETRIC_WEAK)
 * - Web Browser: Local on-device OS WebAuthn platform authenticator challenge (no server upload)
 * ZERO fingerprint data, public keys, or biometric signals leave the device.
 */
export async function verifyLockScreenDeviceBiometric(
  lang: Language = getStoredLanguage(),
  userHint?: { uid?: string; label?: string }
): Promise<{
  verified: boolean;
  cancelled?: boolean;
  usePin?: boolean;
  unsupported?: boolean;
  message: string;
}> {
  const isBn = lang === 'bn';

  if (isNativeAndroidBiometricRuntime()) {
    try {
      const res = await NativeBiometric.verifyDeviceBiometric({
        title: isBn ? 'আঙুল দিয়ে খুলুন' : 'Unlock with Fingerprint',
        subtitle: isBn ? 'ফোনের ফিঙ্গারপ্রিন্ট সেন্সরে আঙুল দিন' : 'Touch your phone fingerprint sensor',
        negativeText: isBn ? 'PIN ব্যবহার করুন' : 'Use PIN'
      });
      if (res?.verified) {
        return {
          verified: true,
          message: isBn ? 'সফল হয়েছে।' : 'Verified.'
        };
      }
      return {
        verified: false,
        cancelled: Boolean(res?.cancelled),
        usePin: Boolean(res?.usePin),
        unsupported: Boolean(res?.unsupported),
        message:
          res?.message ||
          (isBn ? 'ফিঙ্গারপ্রিন্ট মেলেনি। আবার চেষ্টা করুন অথবা PIN ব্যবহার করুন।' : 'Fingerprint failed. Try again or use PIN.')
      };
    } catch {
      return {
        verified: false,
        unsupported: true,
        message: isBn ? 'এই ফোনে ফিঙ্গারপ্রিন্ট সুবিধা পাওয়া যায়নি। PIN ব্যবহার করুন।' : 'Fingerprint unavailable. Use PIN.'
      };
    }
  }

  const support = await checkLockScreenBiometricSupport(lang);
  if (!support.supported) {
    return {
      verified: false,
      unsupported: true,
      message: support.reason || (isBn ? 'এই ফোনে ফিঙ্গারপ্রিন্ট সুবিধা পাওয়া যায়নি। PIN ব্যবহার করুন।' : 'Fingerprint unavailable. Use PIN.')
    };
  }

  try {
    const storedKey = `${LOCAL_ONLY_LOCK_WEBAUTHN_KEY}_${userHint?.uid || 'device'}`;
    let existingCredId = '';
    try {
      existingCredId = localStorage.getItem(storedKey) || '';
    } catch {}

    const randomChallenge = new Uint8Array(32);
    window.crypto.getRandomValues(randomChallenge);

    if (existingCredId) {
      try {
        const assertion = (await navigator.credentials.get({
          publicKey: {
            challenge: randomChallenge.buffer,
            rpId: window.location.hostname,
            allowCredentials: [
              {
                type: 'public-key',
                id: base64UrlToBuffer(existingCredId),
                transports: ['internal']
              }
            ],
            userVerification: 'required',
            timeout: 60000
          }
        })) as PublicKeyCredential | null;

        if (assertion) {
          return {
            verified: true,
            message: isBn ? 'সফল হয়েছে।' : 'Verified.'
          };
        }
        return {
          verified: false,
          cancelled: true,
          message: isBn ? 'ফিঙ্গারপ্রিন্ট যাচাই বাতিল হয়েছে। আবার চেষ্টা করুন অথবা PIN ব্যবহার করুন।' : 'Cancelled. Try again or use PIN.'
        };
      } catch (getErr: any) {
        if (getErr?.name === 'InvalidStateError' || getErr?.name === 'UnknownError') {
          try {
            localStorage.removeItem(storedKey);
          } catch {}
          existingCredId = '';
        } else {
          throw getErr;
        }
      }
    }

    const userIdBytes = new Uint8Array(16);
    window.crypto.getRandomValues(userIdBytes);
    const created = (await navigator.credentials.create({
      publicKey: {
        challenge: randomChallenge.buffer,
        rp: {
          name: 'BNB Business Network Bangladesh',
          id: window.location.hostname
        },
        user: {
          id: userIdBytes.buffer,
          name: userHint?.uid || 'bnb_member',
          displayName: userHint?.label || 'BNB Member'
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 }
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred'
        },
        attestation: 'none',
        timeout: 60000
      }
    })) as PublicKeyCredential | null;

    if (created) {
      const credId = created.id || bufferToBase64Url(created.rawId);
      try {
        localStorage.setItem(storedKey, credId);
      } catch {}
      return {
        verified: true,
        message: isBn ? 'সফল হয়েছে।' : 'Verified.'
      };
    }

    return {
      verified: false,
      cancelled: true,
      message: isBn ? 'ফিঙ্গারপ্রিন্ট যাচাই বাতিল হয়েছে। আবার চেষ্টা করুন অথবা PIN ব্যবহার করুন।' : 'Cancelled. Use PIN.'
    };
  } catch (err: any) {
    const name = String(err?.name || '');
    if (name === 'NotAllowedError') {
      return {
        verified: false,
        cancelled: true,
        message: isBn ? 'ফিঙ্গারপ্রিন্ট যাচাই বাতিল হয়েছে। আবার চেষ্টা করুন অথবা PIN ব্যবহার করুন।' : 'Cancelled. Try again or use PIN.'
      };
    }
    if (name === 'SecurityError' || name === 'NotSupportedError') {
      return {
        verified: false,
        unsupported: true,
        message: isBn ? 'এই ডিভাইসে ফিঙ্গারপ্রিন্ট সুবিধা পাওয়া যায়নি। PIN ব্যবহার করুন।' : 'Fingerprint unavailable. Use PIN.'
      };
    }
    return {
      verified: false,
      message: isBn ? 'ফিঙ্গারপ্রিন্ট মেলেনি। আবার চেষ্টা করুন অথবা PIN ব্যবহার করুন।' : 'Fingerprint failed. Use PIN.'
    };
  }
}
