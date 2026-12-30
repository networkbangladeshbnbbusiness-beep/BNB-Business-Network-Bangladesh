import { messaging, db } from './firebase';
import { getToken, onMessage, isSupported } from 'firebase/messaging';
import { doc, setDoc } from 'firebase/firestore';
import { Capacitor } from '@capacitor/core';
import {
  getAdminAuthHeaders,
  getAdminDeviceSummary,
  getOrCreateAdminSessionId,
  isOfficialAdminUser
} from './adminAccessControl';
import { getClientDeviceId } from './memberUtils';
import { apiUrl } from '../config/api';
import {
  AdminBannerNotification,
  NativeAdminPush,
  resolveAdminNotificationTarget
} from './adminPushNotifications';
import { User } from '../types';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

let fcmForegroundUnsub: (() => void) | null = null;
let swMessageBound = false;

/**
 * Standard FCM Setup for all logged-in accounts.
 */
export const setupFCM = async (
  userId: string,
  onNotification: (notification: AdminBannerNotification) => void
) => {
  if (!messaging || !userId || typeof window === 'undefined') return;

  try {
    if (Capacitor.isNativePlatform()) {
      await NativeAdminPush.ensureChannelAndPermission().catch(() => {});
      return;
    }
  } catch {}

  if (!('Notification' in window) || !('serviceWorker' in navigator)) return;

  try {
    const supported = await isSupported().catch(() => false);
    if (!supported) return;
    if (Notification.permission === 'denied') return;

    const permission =
      Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission().catch(() => 'denied');

    if (permission === 'granted') {
      const swCheck = await fetch('/firebase-messaging-sw.js', { method: 'GET', cache: 'no-store' }).catch(() => null);
      const contentType = swCheck?.headers?.get('content-type') || '';
      if (!swCheck || !swCheck.ok || contentType.includes('text/html')) {
        return;
      }

      const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
        scope: '/firebase-cloud-messaging-push-scope'
      });

      const vapidKey = (import.meta as any)?.env?.VITE_FIREBASE_VAPID_KEY || undefined;
      const token = await getToken(messaging, {
        serviceWorkerRegistration: registration,
        ...(vapidKey ? { vapidKey } : {})
      }).catch(() => '');

      if (token) {
        await setDoc(doc(db, 'users', userId, 'fcmTokens', token), {
          userId,
          token,
          updatedAt: new Date().toISOString()
        });
      }
    }
  } catch (error: any) {
    const msg = String(error?.message || error || '');
    if (
      msg.includes('failed-service-worker-registration') ||
      msg.includes('unsupported-browser') ||
      msg.includes('permission-blocked') ||
      msg.includes('AbortError') ||
      msg.includes('Registration failed')
    ) {
      return;
    }
    console.warn('FCM setup skipped:', msg);
  }

  try {
    if (fcmForegroundUnsub) {
      fcmForegroundUnsub();
      fcmForegroundUnsub = null;
    }
    fcmForegroundUnsub = onMessage(messaging, (payload) => {
      const data = payload?.data || {};
      const resolved = resolveAdminNotificationTarget({
        type: data.category || data.type,
        title: payload.notification?.title || data.title,
        body: payload.notification?.body || data.body,
        adminTab: data.adminTab
      });
      onNotification({
        id: data.notifId || `fcm_${Date.now()}`,
        title: payload.notification?.title || data.title || 'BNB Notification',
        body: payload.notification?.body || data.body || '',
        senderName: data.senderName || '',
        senderPhoto: data.senderPhoto || '',
        amount: data.amount ? Number(data.amount) : undefined,
        category: data.category || data.type || 'general',
        adminTab: resolved.adminTab,
        timestamp: new Date().toISOString(),
        type: data.isAdminAlert === 'true' ? 'admin_alert' : 'info'
      });
    });
  } catch {}
};

/**
 * Registers the current Admin device (Web Push + FCM + Android Native Channel) into the
 * server-protected 5-Admin registry (`admin_fcm_tokens`). Strictly NO-OP for regular members.
 */
export async function setupAdminRealtimePush(
  adminUser: User | null | undefined,
  onDeepLink?: (payload: { adminTab: string; notifId?: string }) => void
): Promise<{ registered: boolean; reason?: string; activeDeviceCount?: number }> {
  if (typeof window === 'undefined' || !adminUser?.uid || !isOfficialAdminUser(adminUser)) {
    return { registered: false, reason: 'not_admin' };
  }

  const adminHeaders = getAdminAuthHeaders();
  if (!adminHeaders.Authorization) {
    return { registered: false, reason: 'missing_admin_token' };
  }

  // Bind Service Worker notificationclick listener once
  if (!swMessageBound && 'serviceWorker' in navigator) {
    swMessageBound = true;
    navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
      const d = event?.data;
      if (d?.type === 'BNB_ADMIN_NOTIFICATION_CLICK' && d?.adminTab && onDeepLink) {
        onDeepLink({ adminTab: String(d.adminTab), notifId: d.notifId ? String(d.notifId) : undefined });
      }
    });
  }

  const deviceId = getClientDeviceId();
  const sessionId = getOrCreateAdminSessionId();
  const { deviceInfo, platform } = getAdminDeviceSummary();

  // Native Android Capacitor APK: setup NotificationChannel + runtime POST_NOTIFICATIONS permission
  let isNative = false;
  try {
    isNative = Capacitor.isNativePlatform();
  } catch {}

  if (isNative) {
    try {
      await NativeAdminPush.ensureChannelAndPermission();
    } catch {}
  }

  let fcmToken = '';
  let webPushSubscription: PushSubscriptionJSON | null = null;

  if (!isNative && 'Notification' in window && 'serviceWorker' in navigator) {
    try {
      const perm =
        Notification.permission === 'granted'
          ? 'granted'
          : await Notification.requestPermission().catch(() => 'denied');

      if (perm === 'granted') {
        const reg = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
          scope: '/firebase-cloud-messaging-push-scope'
        }).catch(async () => navigator.serviceWorker.ready.catch(() => null));

        if (reg) {
          // 1) Try standard Web Push subscription with server VAPID public key (works even when FCM/Blaze unavailable & app closed)
          try {
            const keyRes = await fetch(apiUrl('/api/admin/push/vapid-public-key'), {
              headers: adminHeaders
            }).then((r) => r.json()).catch(() => null);

            if (keyRes?.publicKey) {
              let sub = await reg.pushManager.getSubscription();
              if (!sub) {
                sub = await reg.pushManager.subscribe({
                  userVisibleOnly: true,
                  applicationServerKey: urlBase64ToUint8Array(String(keyRes.publicKey))
                });
              }
              if (sub) {
                webPushSubscription = sub.toJSON();
              }
            }
          } catch (wpErr) {
            console.warn('Admin WebPush subscription skipped:', wpErr);
          }

          // 2) Try Firebase Messaging token if supported
          try {
            const fcmSupported = await isSupported().catch(() => false);
            if (fcmSupported && messaging) {
              const envVapid = (import.meta as any)?.env?.VITE_FIREBASE_VAPID_KEY || undefined;
              fcmToken = await getToken(messaging, {
                serviceWorkerRegistration: reg,
                ...(envVapid ? { vapidKey: envVapid } : {})
              }).catch(() => '');
            }
          } catch {}
        }
      }
    } catch {}
  }

  // Register device slot on server (tracks up to 5 concurrent Admin devices)
  try {
    const resp = await fetch(apiUrl('/api/admin/push/register'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...adminHeaders
      },
      body: JSON.stringify({
        deviceId,
        sessionId,
        deviceName: deviceInfo,
        platform,
        fcmToken: fcmToken || undefined,
        webPushSubscription: webPushSubscription || undefined
      })
    });
    const data = await resp.json().catch(() => null);
    if (resp.ok && data?.success) {
      return {
        registered: true,
        activeDeviceCount: Number(data.activeDeviceCount) || 1
      };
    }
    return { registered: false, reason: data?.error || 'register_failed' };
  } catch (err: any) {
    return { registered: false, reason: err?.message || 'network_error' };
  }
}

export async function unregisterAdminRealtimePush(): Promise<void> {
  if (typeof window === 'undefined') return;
  const adminHeaders = getAdminAuthHeaders();
  if (!adminHeaders.Authorization) return;
  const deviceId = getClientDeviceId();
  try {
    await fetch(apiUrl('/api/admin/push/unregister'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...adminHeaders
      },
      body: JSON.stringify({ deviceId })
    }).catch(() => {});
  } catch {}
}
