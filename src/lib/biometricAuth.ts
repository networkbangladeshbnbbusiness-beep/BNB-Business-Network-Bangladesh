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

const LOCAL_CRED_STORAGE_PREFIX = 'bnb_biometric_cred_';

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

function utf8ToBuffer(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer;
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
        ? 'এই ব্রাউজার বা ডিভাইসে বায়োমেট্রিক WebAuthn API সমর্থিত নয়।'
        : 'WebAuthn biometric API is not supported on this device or browser.'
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

  // Detect if cross-origin iframe permissions policy restricts publickey-credentials-create
  let isEmbeddedIframeBlocked = false;
  try {
    const permPolicy = (document as any).featurePolicy || (document as any).permissionsPolicy;
    if (permPolicy && typeof permPolicy.allowsFeature === 'function') {
      if (!permPolicy.allowsFeature('publickey-credentials-create')) {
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
        ? 'এই ডিভাইসে ফিঙ্গারপ্রিন্ট বা বায়োমেট্রিক স্ক্রিন-লক সেটআপ পাওয়া যায়নি।'
        : 'No platform fingerprint or biometric authenticator was detected on this device.'
    };
  }

  return {
    supported: true,
    platformAvailable: true,
    isEmbeddedIframeBlocked
  };
}

/**
 * Enrolls a real platform biometric credential using WebAuthn + server cryptographic challenge.
 */
export async function registerRealBiometric(
  user: User,
  lang: Language = getStoredLanguage()
): Promise<{ success: boolean; credentialId?: string; message: string }> {
  const isBn = lang === 'bn';
  const support = await checkBiometricHardwareSupport(lang);
  if (!support.supported) {
    return { success: false, message: support.reason || (isBn ? 'বায়োমেট্রিক সমর্থিত নয়।' : 'Biometric not supported.') };
  }

  try {
    // 1. Fetch fresh cryptographic challenge from server
    const chResp = await fetch(apiUrl('/api/biometric/challenge'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getSessionAuthHeaders()
      },
      body: JSON.stringify({ uid: user.uid, purpose: 'register' })
    });
    const chData = await chResp.json().catch(() => null);
    if (!chResp.ok || !chData?.challenge) {
      return {
        success: false,
        message: chData?.error || (isBn ? 'বায়োমেট্রিক চ্যালেঞ্জ তৈরি করা যায়নি।' : 'Failed to start biometric setup.')
      };
    }

    const rpId = window.location.hostname;
    const challengeBuffer = base64UrlToBuffer(chData.challenge);

    // 2. Trigger genuine Android/OS fingerprint/biometric prompt
    const credential = (await navigator.credentials.create({
      publicKey: {
        challenge: challengeBuffer,
        rp: {
          name: 'BNB Business Network Bangladesh',
          id: rpId === 'localhost' || rpId === '127.0.0.1' ? rpId : rpId
        },
        user: {
          id: utf8ToBuffer(user.uid),
          name: user.email || user.memberId || user.phone || user.uid,
          displayName: user.name || 'BNB Member'
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 }, // ES256
          { type: 'public-key', alg: -257 } // RS256
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred'
        },
        timeout: 60000,
        attestation: 'none'
      }
    })) as PublicKeyCredential | null;

    if (!credential) {
      return {
        success: false,
        message: isBn ? 'ফিঙ্গারপ্রিন্ট নিবন্ধন বাতিল করা হয়েছে।' : 'Biometric enrollment was cancelled.'
      };
    }

    const response = credential.response as AuthenticatorAttestationResponse;
    const credentialId = credential.id || bufferToBase64Url(credential.rawId);
    const rawId = bufferToBase64Url(credential.rawId);
    const clientDataJSON = bufferToBase64Url(response.clientDataJSON);
    const attestationObject = bufferToBase64Url(response.attestationObject);

    const deviceLabel = navigator.userAgent?.includes('Android')
      ? 'Android Biometric Sensor'
      : navigator.userAgent?.includes('iPhone') || navigator.userAgent?.includes('iPad')
      ? 'Apple Touch ID / Face ID'
      : 'Platform Biometric';

    // 3. Persist & verify on backend
    const regResp = await fetch(apiUrl('/api/biometric/register'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getSessionAuthHeaders()
      },
      body: JSON.stringify({
        uid: user.uid,
        credentialId,
        rawId,
        clientDataJSON,
        attestationObject,
        deviceLabel,
        platform: navigator.platform || 'mobile'
      })
    });
    const regData = await regResp.json().catch(() => null);
    if (!regResp.ok || !regData?.success) {
      return {
        success: false,
        message: regData?.error || (isBn ? 'সার্ভারে বায়োমেট্রিক সংরক্ষণ ব্যর্থ হয়েছে।' : 'Failed to save biometric credential.')
      };
    }

    setLocalDeviceBiometricCredentialId(user.uid, credentialId);
    return {
      success: true,
      credentialId,
      message: isBn
        ? 'আপনার ডিভাইসের ফিঙ্গারপ্রিন্ট / বায়োমেট্রিক সফলভাবে সক্রিয় হয়েছে।'
        : 'Device fingerprint / biometric authentication enabled successfully.'
    };
  } catch (err: any) {
    const name = String(err?.name || '');
    const msg = String(err?.message || '');
    if (name === 'NotAllowedError') {
      return {
        success: false,
        message:
          msg.toLowerCase().includes('permissions policy') || msg.toLowerCase().includes('publickey-credentials')
            ? (isBn
                ? 'এম্বেডেড প্রিভিউ ফ্রেমে ব্রাউজার WebAuthn সীমাবদ্ধ রয়েছে। সরাসরি অ্যাপ বা ব্রাউজার ট্যাবে খুললে আসল ফিঙ্গারপ্রিন্ট সেন্সর কাজ করবে।'
                : 'Biometric setup is restricted inside embedded preview frames. Open directly in app or browser tab to use hardware fingerprint.')
            : (isBn
                ? 'ফিঙ্গারপ্রিন্ট যাচাই বাতিল করা হয়েছে বা অনুমোদিত হয়নি।'
                : 'Biometric prompt was cancelled or not permitted.')
      };
    }
    if (name === 'SecurityError') {
      return {
        success: false,
        message: isBn
          ? 'নিরাপদ HTTPS ডোমেইন ছাড়া বায়োমেট্রিক সেন্সর ব্যবহার করা যায় না।'
          : 'Biometric authentication requires a secure HTTPS origin.'
      };
    }
    return {
      success: false,
      message: isBn
        ? 'বায়োমেট্রিক চালু করা যায়নি। আপনার ফোনে ফিঙ্গারপ্রিন্ট সেটআপ চালু আছে কি না দেখুন।'
        : 'Could not enable biometric authentication. Ensure device fingerprint lock is configured.'
    };
  }
}

/**
 * Verifies user's identity via real OS Biometric / Fingerprint sensor against enrolled credential & server challenge.
 */
export async function verifyRealBiometric(
  user: Partial<User> & { uid: string },
  lang: Language = getStoredLanguage()
): Promise<{ verified: boolean; message: string }> {
  const isBn = lang === 'bn';
  const support = await checkBiometricHardwareSupport(lang);
  if (!support.supported) {
    return { verified: false, message: support.reason || (isBn ? 'বায়োমেট্রিক সমর্থিত নয়।' : 'Biometric not supported.') };
  }

  const storedCreds = new Set<string>();
  const localId = getLocalDeviceBiometricCredentialId(user.uid);
  if (localId) storedCreds.add(localId);
  if (user.biometricCredentialId) storedCreds.add(user.biometricCredentialId);
  if (Array.isArray(user.biometricCredentials)) {
    user.biometricCredentials.forEach((c) => {
      if (c?.id) storedCreds.add(c.id);
    });
  }

  if (storedCreds.size === 0) {
    return {
      verified: false,
      message: isBn
        ? 'এই ডিভাইসে কোনো নিবন্ধিত ফিঙ্গারপ্রিন্ট পাওয়া যায়নি। প্রথমে বায়োমেট্রিক সেটআপ করুন।'
        : 'No biometric credential registered on this device. Please set up biometrics first.'
    };
  }

  try {
    const chResp = await fetch(apiUrl('/api/biometric/challenge'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getSessionAuthHeaders()
      },
      body: JSON.stringify({ uid: user.uid, purpose: 'verify' })
    });
    const chData = await chResp.json().catch(() => null);
    if (!chResp.ok || !chData?.challenge) {
      return {
        verified: false,
        message: chData?.error || (isBn ? 'বায়োমেট্রিক যাচাই শুরু করা যায়নি।' : 'Could not initiate biometric challenge.')
      };
    }

    const allowCredentials: PublicKeyCredentialDescriptor[] = Array.from(storedCreds).map((id) => ({
      type: 'public-key',
      id: base64UrlToBuffer(id),
      transports: ['internal']
    }));

    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge: base64UrlToBuffer(chData.challenge),
        allowCredentials,
        userVerification: 'required',
        timeout: 60000
      }
    })) as PublicKeyCredential | null;

    if (!assertion) {
      return {
        verified: false,
        message: isBn ? 'ফিঙ্গারপ্রিন্ট যাচাই বাতিল করা হয়েছে।' : 'Biometric verification cancelled.'
      };
    }

    const authResp = assertion.response as AuthenticatorAssertionResponse;
    const verifyResp = await fetch(apiUrl('/api/biometric/verify'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getSessionAuthHeaders()
      },
      body: JSON.stringify({
        uid: user.uid,
        credentialId: assertion.id || bufferToBase64Url(assertion.rawId),
        clientDataJSON: bufferToBase64Url(authResp.clientDataJSON),
        authenticatorData: bufferToBase64Url(authResp.authenticatorData),
        signature: bufferToBase64Url(authResp.signature)
      })
    });
    const verifyData = await verifyResp.json().catch(() => null);
    if (!verifyResp.ok || !verifyData?.verified) {
      return {
        verified: false,
        message: verifyData?.error || (isBn ? 'ফিঙ্গারপ্রিন্ট যাচাই ব্যর্থ হয়েছে।' : 'Biometric verification failed.')
      };
    }

    return {
      verified: true,
      message: isBn ? 'ফিঙ্গারপ্রিন্ট সফলভাবে যাচাই হয়েছে।' : 'Biometric verification succeeded.'
    };
  } catch (err: any) {
    const name = String(err?.name || '');
    if (name === 'NotAllowedError') {
      return {
        verified: false,
        message: isBn
          ? 'ফিঙ্গারপ্রিন্ট যাচাই বাতিল করা হয়েছে বা সময় শেষ হয়েছে।'
          : 'Biometric verification was cancelled or timed out.'
      };
    }
    return {
      verified: false,
      message: isBn ? 'ফিঙ্গারপ্রিন্ট যাচাই সম্পন্ন করা যায়নি।' : 'Biometric verification failed.'
    };
  }
}

export async function disableRealBiometric(
  user: User,
  lang: Language = getStoredLanguage()
): Promise<{ success: boolean; message: string }> {
  const isBn = lang === 'bn';
  try {
    const resp = await fetch(apiUrl('/api/biometric/disable'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getSessionAuthHeaders()
      },
      body: JSON.stringify({ uid: user.uid })
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.success) {
      return {
        success: false,
        message: data?.error || (isBn ? 'বায়োমেট্রিক বন্ধ করতে সমস্যা হয়েছে।' : 'Failed to disable biometrics.')
      };
    }
    setLocalDeviceBiometricCredentialId(user.uid, '');
    return {
      success: true,
      message: isBn ? 'বায়োমেট্রিক লগইন সফলভাবে বন্ধ করা হয়েছে।' : 'Biometric authentication disabled successfully.'
    };
  } catch {
    return {
      success: false,
      message: isBn ? 'সার্ভারের সাথে সংযোগ পাওয়া যায়নি।' : 'Unable to reach server.'
    };
  }
}
