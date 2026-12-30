import { apiUrl } from '../config/api';
import { getClientDeviceId } from './memberUtils';
import { getStoredAdminToken } from './adminAccessControl';

export const SESSION_INVALIDATED_EVENT = 'bnb:session-invalidated';

export function getStoredSessionToken(): string {
  if (typeof window === 'undefined') return '';
  try {
    return localStorage.getItem('amb_active_session_token') || '';
  } catch {
    return '';
  }
}

export function getSessionAuthHeaders(): Record<string, string> {
  const token = getStoredSessionToken();
  const deviceId = getClientDeviceId();
  const adminToken = getStoredAdminToken();
  const headers: Record<string, string> = {};
  if (token) headers['x-session-token'] = token;
  if (deviceId) headers['x-device-id'] = deviceId;
  if (adminToken) headers['x-admin-token'] = adminToken;
  return headers;
}

export function emitSessionInvalidated(message?: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent(SESSION_INVALIDATED_EVENT, {
        detail: {
          message:
            message ||
            'অন্য একটি ডিভাইসে লগইন হওয়ার কারণে আপনার এই ফোনের সেশন বাতিল ও স্বয়ংক্রিয়ভাবে লগআউট করা হয়েছে।'
        }
      })
    );
  } catch {}
}

/**
 * Validates the local session against the backend before executing sensitive client-side actions.
 * Returns { valid: true } on valid session or transient network glitch (never blocks on offline/timeout),
 * and strictly returns { valid: false } + emits SESSION_INVALIDATED_EVENT when the backend confirms
 * another device has logged in or Admin has revoked the session.
 */
export async function validateActiveServerSession(
  uid?: string | null
): Promise<{ valid: boolean; reason?: string; message?: string }> {
  if (!uid) return { valid: false, reason: 'missing_uid' };
  const activeSessionToken = getStoredSessionToken();
  const deviceId = getClientDeviceId();
  if (!activeSessionToken) {
    return { valid: true };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const resp = await fetch(apiUrl('/api/auth/validate-session'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getSessionAuthHeaders()
      },
      body: JSON.stringify({
        uid,
        activeSessionToken,
        deviceId
      }),
      signal: controller.signal
    });
    clearTimeout(timer);

    if (resp.status === 401 || resp.status === 403) {
      const data = await resp.json().catch(() => ({}));
      const msg =
        data?.message ||
        data?.error ||
        'অন্য ডিভাইসে লগইন হওয়ায় এই ফোনের সেশন বাতিল করা হয়েছে। অনুগ্রহ করে পুনরায় লগইন করুন।';
      emitSessionInvalidated(msg);
      return { valid: false, reason: data?.code || 'session_invalidated', message: msg };
    }

    const data = await resp.json().catch(() => null);
    if (data && data.valid === false) {
      const msg =
        data.message ||
        'অন্য ডিভাইসে লগইন হওয়ায় এই ফোনের সেশন বাতিল করা হয়েছে।';
      emitSessionInvalidated(msg);
      return { valid: false, reason: data.reason || 'session_invalidated', message: msg };
    }

    return { valid: true };
  } catch {
    // Allow graceful behavior if temporary network issue; Firestore snapshot & backend tx endpoints enforce too
    return { valid: true };
  }
}
