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

const LOCAL_CRED_STORAGE_PREFIX = 'bnb_biometric_cred_';
const LOCAL_FIRST_PIN_PROMPT_PREFIX = 'bnb_fp_prompted_';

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
 * Checks whether the user currently has real WebAuthn credentials enrolled.
 */
export function hasRealBiometricEnrolled(user?: Partial<User> | null): boolean {
  if (!user?.uid) return false;
  if (user.biometricsEnabled === false && (!Array.isArray(user.biometricCredentials) || user.biometricCredentials.length === 0)) {
    return false;
  }
  const hasServerCreds =
    Array.isArray(user.biometricCredentials) &&
    user.biometricCredentials.some((c: any) => c && typeof c.id === 'string' && typeof c.publicKey === 'string' && c.publicKey.length > 0);
  if (hasServerCreds) return true;
  if (user.biometricsEnabled === true && getLocalDeviceBiometricCredentialId(user.uid)) return true;
  return false;
}

/**
 * Determines whether we should show the system OS WebAuthn registration prompt right after the first correct PIN unlock.
 */
export async function shouldPromptBiometricAfterFirstPin(
  user?: Partial<User> | null,
  lang: Language = getStoredLanguage()
): Promise<boolean> {
  if (!user?.uid) return false;
  if (hasBiometricFirstPinPromptDone(user.uid)) return false;
  if (getLocalDeviceBiometricCredentialId(user.uid)) return false;
  const support = await checkBiometricHardwareSupport(lang);
  return support.supported && !support.isEmbeddedIframeBlocked;
}

/**
 * Checks whether genuine platform biometric hardware (WebAuthn Platform Authenticator:
 * Android Fingerprint/Biometric, iOS Touch ID/Face ID, Windows Hello, Mac Touch ID)
 * is supported on this device & browser context.
 */
export async function checkBiometricHardwareSupport(
  lang: Language = getStoredLanguage()
): Promise<BiometricSupportInfo> {
  const isBn = lang === 'bn';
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
 * Enrolls an existing phone platform biometric (never asks user to add a new OS fingerprint)
 * using WebAuthn navigator.credentials.create() + server-side @simplewebauthn verification.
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

  try {
    const chResp = await fetch(apiUrl('/api/biometric/challenge'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getSessionAuthHeaders()
      },
      body: JSON.stringify({
        uid: user.uid,
        purpose: 'register',
        actionType: 'biometric_register',
        actionPayload: { uid: user.uid }
      })
    });
    const chData = await chResp.json().catch(() => null);
    if (!chResp.ok || !chData?.challengeId || !chData?.options?.challenge) {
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

    const regResp = await fetch(apiUrl('/api/biometric/register'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getSessionAuthHeaders()
      },
      body: JSON.stringify({
        uid: user.uid,
        challengeId: chData.challengeId,
        attestationResponse,
        deviceLabel,
        platform: navigator.platform || 'mobile'
      })
    });
    const regData = await regResp.json().catch(() => null);
    if (!regResp.ok || !regData?.success) {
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
 * Verifies user's identity via real OS Biometric / Fingerprint sensor (navigator.credentials.get)
 * and server-side @simplewebauthn/server signature verification bound to the exact action & payload.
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

  if (!hasRealBiometricEnrolled(user)) {
    return {
      verified: false,
      unsupported: true,
      message: isBn
        ? 'এই অ্যাকাউন্টে এখনও ফিঙ্গারপ্রিন্ট সক্রিয় করা হয়নি। পিন ব্যবহার করুন।'
        : 'No biometric credential registered yet. Please use PIN.'
    };
  }

  const purpose = binding?.isAdminUnlock ? 'admin_unlock' : 'verify';
  const actionType = binding?.actionType || (binding?.isAdminUnlock ? 'admin_unlock' : 'pin_unlock');
  const actionPayload = binding?.actionPayload ?? {};

  try {
    const chResp = await fetch(apiUrl('/api/biometric/challenge'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getSessionAuthHeaders()
      },
      body: JSON.stringify({
        uid: user.uid,
        purpose,
        actionType,
        actionPayload
      })
    });
    const chData = await chResp.json().catch(() => null);
    if (!chResp.ok || !chData?.challengeId || !chData?.options?.challenge) {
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

    const verifyEndpoint = binding?.isAdminUnlock ? '/api/admin/auth/biometric-session' : '/api/biometric/verify';
    const verifyResp = await fetch(apiUrl(verifyEndpoint), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getSessionAuthHeaders()
      },
      body: JSON.stringify({
        uid: user.uid,
        challengeId: chData.challengeId,
        actionType,
        actionPayload,
        assertionResponse,
        ...(binding?.firebaseAuthUid ? { firebaseAuthUid: binding.firebaseAuthUid } : {})
      })
    });
    const verifyData = await verifyResp.json().catch(() => null);
    if (!verifyResp.ok || !verifyData?.verified) {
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
    const resp = await fetch(apiUrl('/api/security/consume-action-token'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getSessionAuthHeaders()
      },
      body: JSON.stringify({ uid, actionToken, actionType, actionPayload })
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || (!data?.ok && !data?.verified)) {
      return { ok: false, error: data?.error || 'ভেরিফিকেশন টোকেন বৈধ নয় বা মেয়াদ শেষ হয়েছে।' };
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
    const resp = await fetch(apiUrl('/api/biometric/disable'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getSessionAuthHeaders()
      },
      body: JSON.stringify({
        uid: user.uid,
        ...(credentialId ? { credentialId } : {})
      })
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.success) {
      return {
        success: false,
        message: data?.error || (isBn ? 'বায়োমেট্রিক বন্ধ করতে সমস্যা হয়েছে।' : 'Failed to disable biometrics.')
      };
    }
    const localId = getLocalDeviceBiometricCredentialId(user.uid);
    if (!credentialId || credentialId === localId || Number(data.remainingCount || 0) === 0) {
      setLocalDeviceBiometricCredentialId(user.uid, '');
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
