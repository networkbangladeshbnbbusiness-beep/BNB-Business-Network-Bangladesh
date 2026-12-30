import {
  collection,
  doc,
  getDocs,
  increment,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch
} from 'firebase/firestore';
import { db } from './firebase';
import { AdminSessionRecord, User } from '../types';
import { getClientDeviceId } from './memberUtils';

const ADMIN_SESSION_STORAGE_KEY = 'bnb_admin_session_id';

export const OFFICIAL_ADMIN_EMAIL = 'networkbangladeshbnbbusiness@gmail.com';

export function isOfficialAdminEmail(email?: string | null): boolean {
  return String(email || '').trim().toLowerCase() === OFFICIAL_ADMIN_EMAIL;
}

type AdminIdentityLike = {
  email?: string | null;
  isAdminBanned?: boolean | null;
} | null | undefined;

export function isOfficialAdminUser(u?: AdminIdentityLike): boolean {
  if (!u || u.isAdminBanned === true) return false;
  return isOfficialAdminEmail(u.email);
}

export function isSuperAdminUser(u?: AdminIdentityLike): boolean {
  return isOfficialAdminUser(u);
}

export function isAdminAccountRole(u?: AdminIdentityLike): boolean {
  return isOfficialAdminUser(u);
}

export function getOrCreateAdminSessionId(): string {
  if (typeof window === 'undefined') {
    return `adm_${Date.now()}`;
  }
  try {
    const existing = sessionStorage.getItem(ADMIN_SESSION_STORAGE_KEY);
    if (existing && existing.length > 6) return existing;
    const generated = `adm_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    sessionStorage.setItem(ADMIN_SESSION_STORAGE_KEY, generated);
    return generated;
  } catch {
    return `adm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }
}

import { isAdminBuildVariant } from './adminRoute';
import { Capacitor, CapacitorHttp } from '@capacitor/core';

export function getAdminDeviceSummary(): { deviceInfo: string; platform: string } {
  if (typeof navigator === 'undefined') {
    return { deviceInfo: 'Unknown Device', platform: 'Web' };
  }
  try {
    if (Capacitor.isNativePlatform() || isAdminBuildVariant()) {
      const plat = Capacitor.getPlatform();
      if (plat === 'android' || /Android/i.test(navigator.userAgent || '')) {
        return {
          deviceInfo: 'Android Admin APK • BNB App',
          platform: 'Android APK'
        };
      }
      return {
        deviceInfo: 'BNB Admin Mobile App',
        platform: 'Mobile App'
      };
    }
  } catch {}

  const ua = navigator.userAgent || '';
  let browser = 'Browser';
  if (/Edg/i.test(ua)) browser = 'Edge';
  else if (/Chrome/i.test(ua)) browser = 'Chrome';
  else if (/Firefox/i.test(ua)) browser = 'Firefox';
  else if (/Safari/i.test(ua)) browser = 'Safari';

  let os = 'Desktop';
  if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Mac/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return {
    deviceInfo: `${os} • ${browser}`,
    platform: os
  };
}

export function isSessionCurrentlyOnline(session?: Partial<AdminSessionRecord> | null): boolean {
  if (!session || session.status !== 'online') return false;
  const refTime = session.lastHeartbeatAt || session.loginAt;
  if (!refTime) return false;
  const ts = new Date(refTime).getTime();
  if (isNaN(ts)) return false;
  return Date.now() - ts < 4 * 60 * 1000;
}

export function isUserAdminCurrentlyOnline(u?: User | null, sessions: AdminSessionRecord[] = []): boolean {
  if (!u || u.isAdminBanned) return false;
  const hasLiveSession = sessions.some((s) => s.uid === u.uid && isSessionCurrentlyOnline(s));
  if (hasLiveSession) return true;
  if (!u.isAdminOnline || !u.lastAdminHeartbeatAt) return false;
  const ts = new Date(u.lastAdminHeartbeatAt).getTime();
  return !isNaN(ts) && Date.now() - ts < 4 * 60 * 1000;
}

const ADMIN_API_TOKEN_KEY = 'bnb_admin_api_token';
let inMemoryAdminToken = '';

export function setStoredAdminToken(token: string): void {
  const clean = String(token || '').trim();
  inMemoryAdminToken = clean;
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(ADMIN_API_TOKEN_KEY);
    sessionStorage.removeItem(ADMIN_API_TOKEN_KEY);
  } catch {}
}

export function getStoredAdminToken(): string {
  return inMemoryAdminToken || '';
}

export function clearStoredAdminToken(): void {
  inMemoryAdminToken = '';
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(ADMIN_API_TOKEN_KEY);
    localStorage.removeItem(ADMIN_API_TOKEN_KEY);
  } catch {}
}

export function getAdminAuthHeaders(): Record<string, string> {
  const token = getStoredAdminToken();
  return token ? { Authorization: `Bearer ${token}`, 'x-admin-token': token } : {};
}

async function postAdminApiJson(
  endpoint: string,
  payload: Record<string, any>,
  extraHeaders: Record<string, string> = {}
): Promise<{ ok: boolean; status: number; data: any }> {
  const { apiUrl } = await import('../config/api');
  const url = apiUrl(endpoint);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extraHeaders
  };

  try {
    if (typeof (window as any)?.Capacitor !== 'undefined' && CapacitorHttp?.post) {
      const capRes = await CapacitorHttp.post({
        url,
        headers,
        data: payload
      });
      const status = Number(capRes.status) || 0;
      return {
        ok: status >= 200 && status < 300,
        status,
        data: capRes.data || null
      };
    }
  } catch {
    // Fall back to standard fetch
  }

  const resp = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });
  const data = await resp.json().catch(() => null);
  return { ok: resp.ok, status: resp.status, data };
}

export async function registerServerAdminSession(
  adminUser: User,
  pin: string,
  firebaseAuthUid?: string | null,
  otpVerificationToken?: string | null,
  requireOtpToken: boolean = false,
  telemetry?: { gps?: any; location?: any; device?: any; ipAddress?: string }
): Promise<{ success: boolean; adminToken?: string; activeSessionToken?: string; user?: User; error?: string; message?: string }> {
  if (!isOfficialAdminUser(adminUser)) {
    clearStoredAdminToken();
    return { success: false, error: 'only_official_admin_email_allowed', message: 'শুধুমাত্র অফিসিয়াল এডমিন জিমেইল দিয়েই এডমিন প্যানেলে প্রবেশ করা যাবে।' };
  }
  try {
    const cleanToken = String(otpVerificationToken || '').trim();
    const existingSessionToken =
      typeof window !== 'undefined' ? (localStorage.getItem('amb_active_session_token') || '').trim() : '';
    const clientDeviceId = getClientDeviceId();
    const { ok, status, data } = await postAdminApiJson(
      '/api/admin/auth/session',
      {
        uid: adminUser.uid,
        email: OFFICIAL_ADMIN_EMAIL,
        pin: pin || '',
        otpVerificationToken: cleanToken,
        requireOtpToken: Boolean(requireOtpToken && cleanToken),
        firebaseAuthUid: firebaseAuthUid || '',
        ...(clientDeviceId ? { deviceId: clientDeviceId } : {}),
        ...(existingSessionToken ? { activeSessionToken: existingSessionToken } : {}),
        ...(telemetry ? {
          gps: telemetry.gps,
          location: telemetry.location,
          device: {
            ...(telemetry.device || {}),
            ...(clientDeviceId ? { deviceId: telemetry.device?.deviceId || clientDeviceId } : {})
          },
          ipAddress: telemetry.ipAddress
        } : {})
      },
      {
        ...(existingSessionToken ? { 'x-session-token': existingSessionToken } : {}),
        ...(clientDeviceId ? { 'x-device-id': clientDeviceId } : {})
      }
    );
    if (ok && data?.success && data?.adminToken) {
      setStoredAdminToken(data.adminToken);
      const issuedSess = String(data.activeSessionToken || data.user?.activeSessionToken || '').trim();
      if (issuedSess && typeof window !== 'undefined') {
        try {
          localStorage.setItem('amb_active_session_token', issuedSess);
        } catch {}
      }
      return {
        success: true,
        adminToken: data.adminToken,
        activeSessionToken: issuedSess,
        user: data.user
      };
    }
    clearStoredAdminToken();
    const isRouteMissing = status === 404 && data?.code === 'route_not_found';
    return {
      success: false,
      error: isRouteMissing ? 'route_not_found' : (data?.error || 'session_registration_failed'),
      message: isRouteMissing
        ? 'সার্ভারের এডমিন গেটওয়ে রাউট এখনো আপডেট হয়নি। অনুগ্রহ করে সার্ভার পুনরায় ডিপ্লয় করুন।'
        : data?.message
    };
  } catch (e: any) {
    return { success: false, error: e?.message || 'network_error' };
  }
}

export async function setupServerAdminPin(
  adminUser: User,
  newPin: string,
  otpVerificationToken: string,
  firebaseAuthUid?: string | null,
  telemetry?: { gps?: any; location?: any; device?: any; ipAddress?: string }
): Promise<{ success: boolean; adminToken?: string; activeSessionToken?: string; user?: User; error?: string; message?: string }> {
  if (!isOfficialAdminUser(adminUser)) {
    clearStoredAdminToken();
    return { success: false, error: 'only_official_admin_email_allowed' };
  }
  try {
    const existingSessionToken =
      typeof window !== 'undefined' ? (localStorage.getItem('amb_active_session_token') || '').trim() : '';
    const clientDeviceId = getClientDeviceId();
    const { ok, data } = await postAdminApiJson(
      '/api/admin/auth/setup-pin',
      {
        email: OFFICIAL_ADMIN_EMAIL,
        newPin,
        otpVerificationToken,
        firebaseAuthUid: firebaseAuthUid || '',
        ...(clientDeviceId ? { deviceId: clientDeviceId } : {}),
        ...(existingSessionToken ? { activeSessionToken: existingSessionToken } : {}),
        ...(telemetry ? {
          gps: telemetry.gps,
          location: telemetry.location,
          device: {
            ...(telemetry.device || {}),
            ...(clientDeviceId ? { deviceId: telemetry.device?.deviceId || clientDeviceId } : {})
          },
          ipAddress: telemetry.ipAddress
        } : {})
      },
      {
        ...(existingSessionToken ? { 'x-session-token': existingSessionToken } : {}),
        ...(clientDeviceId ? { 'x-device-id': clientDeviceId } : {})
      }
    );
    if (ok && data?.success && data?.adminToken) {
      setStoredAdminToken(data.adminToken);
      const issuedSess = String(data.activeSessionToken || data.user?.activeSessionToken || '').trim();
      if (issuedSess && typeof window !== 'undefined') {
        try {
          localStorage.setItem('amb_active_session_token', issuedSess);
        } catch {}
      }
      return {
        success: true,
        adminToken: data.adminToken,
        activeSessionToken: issuedSess,
        user: data.user
      };
    }
    return { success: false, error: data?.error || 'setup_pin_failed', message: data?.message };
  } catch (e: any) {
    return { success: false, error: e?.message || 'network_error' };
  }
}

export async function revokeServerAdminSession(firebaseAuthUid?: string | null): Promise<void> {
  const token = getStoredAdminToken();
  clearStoredAdminToken();
  if (!token && !firebaseAuthUid) return;
  try {
    await postAdminApiJson(
      '/api/admin/auth/logout',
      { firebaseAuthUid: firebaseAuthUid || '' },
      token ? { Authorization: `Bearer ${token}`, 'x-admin-token': token } : {}
    );
  } catch {}
}

export async function verifyServerAdminActionPin(
  pin: string,
  actionBind?: { actionType?: string; actionPayload?: Record<string, any> }
): Promise<{ success: boolean; actionToken?: string; locked?: boolean; remainingAttempts?: number; error?: string; message?: string }> {
  const cleanPin = String(pin || '')
    .trim()
    .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
    .replace(/\D/g, '');
  if (!/^\d{4}$/.test(cleanPin)) {
    return {
      success: false,
      error: 'four_digit_pin_required',
      message: 'দয়া করে ৪ সংখ্যার এডমিন সিকিউরিটি পিন দিন।'
    };
  }
  try {
    const { ok, data } = await postAdminApiJson(
      '/api/admin/auth/verify-pin',
      {
        pin: cleanPin,
        ...(actionBind?.actionType ? { actionType: actionBind.actionType, actionPayload: actionBind.actionPayload ?? {} } : {})
      },
      getAdminAuthHeaders()
    );
    if (ok && data?.success) {
      return { success: true, actionToken: data.actionToken };
    }
    return {
      success: false,
      locked: Boolean(data?.locked),
      remainingAttempts: data?.remainingAttempts,
      error: data?.error || 'pin_verification_failed',
      message: data?.message || '❌ ভুল ৪ সংখ্যার এডমিন পিন! সঠিক পিন দিয়ে পুনরায় চেষ্টা করুন।'
    };
  } catch (e: any) {
    return {
      success: false,
      error: e?.message || 'network_error',
      message: 'সার্ভারের সাথে সংযোগ করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।'
    };
  }
}

export async function verifyAdminActionBiometric(
  adminUser: User,
  actionBind?: { actionType?: string; actionPayload?: Record<string, any> }
): Promise<{ success: boolean; actionToken?: string; message?: string }> {
  if (!isOfficialAdminUser(adminUser) || !adminUser?.uid) {
    return { success: false, message: 'অফিসিয়াল এডমিন একাউন্ট পাওয়া যায়নি।' };
  }
  const { verifyRealBiometric } = await import('./biometricAuth');
  const res = await verifyRealBiometric(adminUser, 'bn', {
    actionType: actionBind?.actionType || 'admin_confirm_action',
    actionPayload: actionBind?.actionPayload ?? {}
  });
  return {
    success: res.verified,
    actionToken: res.actionToken,
    message: res.message
  };
}

export async function recordAdminLoginSession(adminUser: User): Promise<string> {
  const sessionId = getOrCreateAdminSessionId();
  if (!isOfficialAdminUser(adminUser) || !adminUser?.uid) return sessionId;

  const nowIso = new Date().toISOString();
  const { deviceInfo, platform } = getAdminDeviceSummary();
  const resolvedRole = 'super_admin';

  try {
    await setDoc(
      doc(db, 'admin_sessions', sessionId),
      {
        sessionId,
        uid: adminUser.uid,
        name: adminUser.name || 'Admin',
        phone: adminUser.phone || '',
        memberId: adminUser.memberId || 'MAIN_ADMIN',
        role: resolvedRole,
        status: 'online',
        deviceInfo,
        platform,
        loginAt: nowIso,
        lastHeartbeatAt: nowIso,
        updatedAt: serverTimestamp()
      },
      { merge: true }
    );
  } catch (e) {
    console.warn('Could not write admin_sessions record:', e);
  }

  try {
    await updateDoc(doc(db, 'users', adminUser.uid), {
      isAdminOnline: true,
      lastAdminLoginAt: nowIso,
      lastAdminHeartbeatAt: nowIso,
      lastAdminSessionId: sessionId,
      adminLoginCount: increment(1)
    });
  } catch (e) {
    if (adminUser.uid === 'admin_master') {
      try {
        await setDoc(
          doc(db, 'users', 'admin_master'),
          {
            uid: 'admin_master',
            name: adminUser.name || 'Bangladesh BNB Administrator',
            phone: adminUser.phone || '+8801111222233',
            memberId: adminUser.memberId || 'BNB00000000',
            role: 'admin',
            isAdminOnline: true,
            lastAdminLoginAt: nowIso,
            lastAdminHeartbeatAt: nowIso,
            lastAdminSessionId: sessionId,
            adminLoginCount: 1
          },
          { merge: true }
        );
      } catch {}
    }
  }

  return sessionId;
}

export async function heartbeatAdminSession(adminUser: User): Promise<void> {
  if (!isOfficialAdminUser(adminUser) || !adminUser?.uid) return;
  const sessionId = getOrCreateAdminSessionId();
  const nowIso = new Date().toISOString();
  const { deviceInfo, platform } = getAdminDeviceSummary();
  const resolvedRole = 'super_admin';

  try {
    await setDoc(
      doc(db, 'admin_sessions', sessionId),
      {
        sessionId,
        uid: adminUser.uid,
        name: adminUser.name || 'Admin',
        phone: adminUser.phone || '',
        memberId: adminUser.memberId || 'MAIN_ADMIN',
        role: resolvedRole,
        status: 'online',
        deviceInfo,
        platform,
        lastHeartbeatAt: nowIso,
        updatedAt: serverTimestamp()
      },
      { merge: true }
    );
  } catch {}

  try {
    await updateDoc(doc(db, 'users', adminUser.uid), {
      isAdminOnline: true,
      lastAdminHeartbeatAt: nowIso,
      lastAdminSessionId: sessionId
    });
  } catch {}
}

export async function markAdminSessionOffline(adminUser?: User | null): Promise<void> {
  const sessionId = typeof window !== 'undefined' ? sessionStorage.getItem(ADMIN_SESSION_STORAGE_KEY) : null;
  const nowIso = new Date().toISOString();
  if (sessionId) {
    try {
      await updateDoc(doc(db, 'admin_sessions', sessionId), {
        status: 'offline',
        loggedOutAt: nowIso,
        lastHeartbeatAt: nowIso
      });
    } catch {}
    try {
      sessionStorage.removeItem(ADMIN_SESSION_STORAGE_KEY);
    } catch {}
  }
  if (adminUser?.uid) {
    try {
      await updateDoc(doc(db, 'users', adminUser.uid), {
        isAdminOnline: false,
        lastAdminHeartbeatAt: nowIso
      });
    } catch {}
  }
}

export async function kickAdminSession(sessionId: string, targetUid: string, superAdmin: User): Promise<void> {
  const nowIso = new Date().toISOString();
  try {
    await updateDoc(doc(db, 'admin_sessions', sessionId), {
      status: 'kicked',
      kickedAt: nowIso,
      kickedBy: superAdmin?.name || 'Super Admin'
    });
  } catch {}

  if (targetUid) {
    try {
      await updateDoc(doc(db, 'users', targetUid), {
        isAdminOnline: false,
        forceAdminLogoutAt: nowIso
      });
    } catch {}
  }
}

export async function banAdminAccount(targetUser: User, superAdmin: User, reason?: string): Promise<void> {
  if (!targetUser?.uid || isSuperAdminUser(targetUser)) {
    throw new Error('সুপার এডমিন অ্যাকাউন্ট ব্যান করা সম্ভব নয়।');
  }
  const nowIso = new Date().toISOString();
  const cleanReason = (reason || '').trim() || 'সুপার এডমিন কর্তৃক স্থায়ীভাবে এডমিন প্যানেল অ্যাক্সেস ব্যান করা হয়েছে';

  await updateDoc(doc(db, 'users', targetUser.uid), {
    isAdminBanned: true,
    adminBannedAt: nowIso,
    adminBannedBy: superAdmin?.name || 'Super Admin',
    adminBanReason: cleanReason,
    previousAdminRole: targetUser.role || 'sub_admin',
    role: 'user',
    subAdminPermissions: [],
    isAdminOnline: false,
    forceAdminLogoutAt: nowIso
  });

  try {
    const sessSnap = await getDocs(
      query(collection(db, 'admin_sessions'), where('uid', '==', targetUser.uid))
    );
    if (!sessSnap.empty) {
      const batch = writeBatch(db);
      sessSnap.forEach((d) => {
        batch.update(doc(db, 'admin_sessions', d.id), {
          status: 'banned_kicked',
          kickedAt: nowIso,
          kickedBy: superAdmin?.name || 'Super Admin'
        });
      });
      await batch.commit();
    }
  } catch (e) {
    console.warn('Could not close all banned admin sessions:', e);
  }
}

export async function unbanAdminAccount(
  targetUser: User,
  restoreRole: 'admin' | 'sub_admin' = 'sub_admin'
): Promise<void> {
  if (!targetUser?.uid) return;
  await updateDoc(doc(db, 'users', targetUser.uid), {
    isAdminBanned: false,
    adminBannedAt: '',
    adminBannedBy: '',
    adminBanReason: '',
    role: restoreRole
  });
}
