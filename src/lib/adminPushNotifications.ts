import { Capacitor, registerPlugin } from '@capacitor/core';
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import { getAdminAuthHeaders, isOfficialAdminUser } from './adminAccessControl';
import { apiUrl } from '../config/api';
import { User } from '../types';

export interface AdminBannerNotification {
  id: string;
  title: string;
  body: string;
  senderName?: string;
  senderPhoto?: string;
  senderPhone?: string;
  memberId?: string;
  amount?: number;
  category?: string;
  adminTab?: string;
  timestamp?: string;
  read?: boolean;
  handledBy?: string;
  type?: 'admin_alert' | 'collab_sync' | 'info' | 'warning';
}

export interface NativeAdminPushPluginInterface {
  ensureChannelAndPermission(): Promise<{ granted: boolean; channelId: string }>;
  showAdminAlert(options: {
    id: string;
    title: string;
    body: string;
    senderName?: string;
    adminTab?: string;
    amountText?: string;
    muted?: boolean;
  }): Promise<{ shown: boolean }>;
  markReadNative(options: { id?: string }): Promise<{ cleared: boolean }>;
}

export const NativeAdminPush = registerPlugin<NativeAdminPushPluginInterface>('NativeAdminPush');

const ADMIN_MUTE_UNTIL_KEY = 'bnb_admin_notify_mute_until';
const ADMIN_SOUND_ENABLED_KEY = 'bnb_admin_sound_enabled';
const PENDING_ADMIN_NAV_KEY = 'bnb_pending_admin_nav';

export function isAdminNotificationMuted(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (localStorage.getItem(ADMIN_SOUND_ENABLED_KEY) === 'false') return true;
    const until = Number(localStorage.getItem(ADMIN_MUTE_UNTIL_KEY) || '0');
    if (until > Date.now()) return true;
    if (until > 0 && until <= Date.now()) {
      localStorage.removeItem(ADMIN_MUTE_UNTIL_KEY);
    }
  } catch {}
  return false;
}

export function setAdminNotificationMutedMinutes(minutes: number): void {
  if (typeof window === 'undefined') return;
  try {
    if (minutes <= 0) {
      localStorage.removeItem(ADMIN_MUTE_UNTIL_KEY);
      localStorage.setItem(ADMIN_SOUND_ENABLED_KEY, 'true');
    } else if (minutes >= 99999) {
      localStorage.setItem(ADMIN_SOUND_ENABLED_KEY, 'false');
    } else {
      localStorage.setItem(ADMIN_SOUND_ENABLED_KEY, 'true');
      localStorage.setItem(ADMIN_MUTE_UNTIL_KEY, String(Date.now() + minutes * 60 * 1000));
    }
    window.dispatchEvent(new CustomEvent('bnb_admin_mute_changed'));
  } catch {}
}

export function getAdminSoundEnabled(): boolean {
  return !isAdminNotificationMuted();
}

export function storePendingAdminNavigation(target: { adminTab: string; notifId?: string }): void {
  if (typeof window === 'undefined' || !target?.adminTab) return;
  try {
    sessionStorage.setItem(PENDING_ADMIN_NAV_KEY, JSON.stringify({
      adminTab: target.adminTab,
      notifId: target.notifId || '',
      ts: Date.now()
    }));
  } catch {}
}

export function consumePendingAdminNavigation(): { adminTab: string; notifId?: string } | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(PENDING_ADMIN_NAV_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PENDING_ADMIN_NAV_KEY);
    const parsed = JSON.parse(raw);
    if (parsed?.adminTab && (!parsed.ts || Date.now() - Number(parsed.ts) < 10 * 60 * 1000)) {
      return { adminTab: String(parsed.adminTab), notifId: parsed.notifId ? String(parsed.notifId) : undefined };
    }
  } catch {}
  return null;
}

export function resolveAdminNotificationTarget(input: {
  type?: string;
  category?: string;
  title?: string;
  message?: string;
  body?: string;
  adminTab?: string;
}): { adminTab: string; sectionLabel: string; emoji: string } {
  const explicitTab = String(input.adminTab || '').trim();
  const typeLower = String(input.type || input.category || '').toLowerCase();
  const textLower = `${input.title || ''} ${input.message || ''} ${input.body || ''}`.toLowerCase();

  if (explicitTab && explicitTab !== 'general') {
    return { adminTab: explicitTab, sectionLabel: getAdminTabDisplayLabel(explicitTab), emoji: '📌' };
  }

  // Transaction & Approval Requests
  if (
    typeLower.includes('add_money') ||
    typeLower.includes('withdraw') ||
    typeLower.includes('device_release') ||
    typeLower.includes('phone_change') ||
    typeLower.includes('app_lock') ||
    typeLower.includes('kyc') ||
    typeLower.includes('transfer') ||
    textLower.includes('অ্যাড মানি') ||
    textLower.includes('add money') ||
    textLower.includes('উত্তোলন') ||
    textLower.includes('ক্যাশ আউট') ||
    textLower.includes('ডিভাইস রিলিজ') ||
    textLower.includes('নাম্বার পরিবর্তন') ||
    textLower.includes('লক রিসেট')
  ) {
    return { adminTab: 'approvals', sectionLabel: 'অনুমোদন ও রিকোয়েস্ট', emoji: '💸' };
  }

  // Samity / Cooperative
  if (
    typeLower.includes('samity') ||
    typeLower.includes('owner_upgrade') ||
    typeLower.includes('shareholder') ||
    typeLower.includes('investor') ||
    typeLower.includes('share_transfer') ||
    typeLower.includes('auto_savings') ||
    textLower.includes('সমবায়') ||
    textLower.includes('সমিতি') ||
    textLower.includes('সঞ্চয়') ||
    textLower.includes('শেয়ার') ||
    textLower.includes('ওনার') ||
    textLower.includes('ইনভেস্টার')
  ) {
    return { adminTab: 'samity', sectionLabel: 'BNB সমবায় সমিতি', emoji: '🏦' };
  }

  // Qard Hasana
  if (
    typeLower.includes('qard') ||
    textLower.includes('কর্জে হাসানা') ||
    textLower.includes('করযে হাসানা') ||
    textLower.includes('সুদমুক্ত ঋণ') ||
    textLower.includes('হাওলাত')
  ) {
    return { adminTab: 'qard_admin', sectionLabel: 'কর্জে হাসানা ফান্ড', emoji: '🤲' };
  }

  // Safi Brand Store
  if (
    typeLower.includes('safi') ||
    textLower.includes('safi') ||
    textLower.includes('সাফি')
  ) {
    return { adminTab: 'safi_admin', sectionLabel: 'al safi প্রিমিয়াম ব্র্যান্ড', emoji: '🛍️' };
  }

  // Super Shop
  if (
    typeLower.includes('shop') ||
    typeLower.includes('order') ||
    textLower.includes('সুপার শপ') ||
    textLower.includes('অর্ডার')
  ) {
    return { adminTab: 'shop_admin', sectionLabel: 'BNB সুপার শপ', emoji: '🛒' };
  }

  // Telecom & Auto Recharge
  if (
    typeLower.includes('telecom') ||
    typeLower.includes('recharge') ||
    typeLower.includes('drive') ||
    textLower.includes('রিচার্জ') ||
    textLower.includes('ফ্লেক্সিলোড') ||
    textLower.includes('ড্রাইভ') ||
    textLower.includes('টেলিকম')
  ) {
    return { adminTab: 'telecom', sectionLabel: 'BNB টেলিকম ও রিচার্জ', emoji: '⚡' };
  }

  // Safe Deals & Escrow
  if (
    typeLower.includes('safedeal') ||
    typeLower.includes('escrow') ||
    typeLower.includes('exchange') ||
    textLower.includes('নিরাপদ ডিল') ||
    textLower.includes('নিরাপদ লেনদেন') ||
    textLower.includes('এসক্রো') ||
    textLower.includes('রেমিট্যান্স') ||
    textLower.includes('এক্সচেঞ্জ')
  ) {
    return { adminTab: 'safedeals_admin', sectionLabel: 'নিরাপদ লেনদেন / এসক্রো', emoji: '🛡️' };
  }

  // Courier
  if (typeLower.includes('courier') || textLower.includes('কুরিয়ার') || textLower.includes('পার্সেল')) {
    return { adminTab: 'courier_admin', sectionLabel: 'BNB কুরিয়ার', emoji: '📦' };
  }

  // Ration Card
  if (typeLower.includes('ration') || textLower.includes('রেশন')) {
    return { adminTab: 'ration_admin', sectionLabel: 'BNB রেশন কার্ড', emoji: '🎫' };
  }

  // Agent & Representative
  if (typeLower.includes('agent') || textLower.includes('এজেন্ট') || textLower.includes('প্রতিনিধি')) {
    return { adminTab: 'agent_admin', sectionLabel: 'এজেন্ট ও প্রতিনিধি', emoji: '👑' };
  }

  // Bill Pay & Salary
  if (typeLower.includes('bill') || textLower.includes('বিল পে')) {
    return { adminTab: 'bill_pay_admin', sectionLabel: 'BNB বিল পে', emoji: '🧾' };
  }
  if (typeLower.includes('salary') || textLower.includes('স্যালারি') || textLower.includes('বেতন')) {
    return { adminTab: 'salary_admin', sectionLabel: 'BNB অটো স্যালারি', emoji: '💼' };
  }

  return { adminTab: 'approvals', sectionLabel: 'এডমিন রিকোয়েস্ট সেন্টার', emoji: '🔔' };
}

export function getAdminTabDisplayLabel(adminTab: string): string {
  const labels: Record<string, string> = {
    general: 'সদস্য প্রোফাইল ও কন্ট্রোল',
    approvals: 'অনুমোদন ও রিকোয়েস্ট',
    samity: 'BNB সমবায় সমিতি',
    telecom: 'BNB টেলিকম',
    salary_admin: 'BNB স্যালারি পে',
    auto_recharge_admin: 'অটো রিচার্জ সার্ভার',
    bill_pay_admin: 'BNB বিল পে',
    notices: 'নোটিশ ও BAP',
    bap: 'BAP যাচাইকরণ',
    config: 'সিস্টেম সেটিংস',
    bank_admin: 'BNB মোবাইল ব্যাংকিং',
    shop_admin: 'BNB সুপার শপ',
    safi_admin: 'al safi ব্র্যান্ড শপ',
    qard_admin: 'কর্জে হাসানা ফান্ড',
    banners_admin: 'ব্যানার ও পোস্টার',
    agent_admin: 'এজেন্ট ও প্রতিনিধি',
    ration_admin: 'রেশন কার্ড সিস্টেম',
    safedeals_admin: 'নিরাপদ লেনদেন ও এসক্রো',
    courier_admin: 'BNB কুরিয়ার',
    all_history_admin: 'মাস্টার অডিট খতিয়ান',
    push_admin: 'পুশ নোটিফিকেশন হাব',
  };
  return labels[adminTab] || 'এডমিন প্যানেল';
}

let sharedAudioCtx: AudioContext | null = null;
let lastSoundAt = 0;

/**
 * Plays a crisp, pleasant dual-tone Messenger/WhatsApp notification chime without external audio assets.
 */
export function playAdminMessengerSound(force = false): void {
  if (typeof window === 'undefined') return;
  if (!force && isAdminNotificationMuted()) return;
  const nowMs = Date.now();
  if (!force && nowMs - lastSoundAt < 900) return;
  lastSoundAt = nowMs;

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([120, 60, 140]);
    }
  } catch {}

  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }

    const ctx = sharedAudioCtx;
    const t0 = ctx.currentTime + 0.01;

    // Two-note WhatsApp/Messenger-style crisp chime (C6 -> E6 -> G6 soft tail)
    const notes = [
      { freq: 1046.5, start: 0, dur: 0.11, gain: 0.22 },
      { freq: 1318.5, start: 0.1, dur: 0.18, gain: 0.25 },
      { freq: 1567.98, start: 0.19, dur: 0.22, gain: 0.16 }
    ];

    notes.forEach((n) => {
      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, t0 + n.start);
      gainNode.gain.setValueAtTime(0.0001, t0 + n.start);
      gainNode.gain.exponentialRampToValueAtTime(n.gain, t0 + n.start + 0.018);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, t0 + n.start + n.dur);
      osc.connect(gainNode);
      gainNode.connect(ctx.destination);
      osc.start(t0 + n.start);
      osc.stop(t0 + n.start + n.dur + 0.02);
    });
  } catch {}
}

/**
 * Triggers native Android status bar / heads-up notification channel when running inside APK.
 */
export async function triggerNativeAdminNotification(banner: AdminBannerNotification): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    if (!Capacitor.isNativePlatform()) return;
    await NativeAdminPush.showAdminAlert({
      id: banner.id,
      title: banner.title || 'BNB Admin Alert',
      body: banner.body || '',
      senderName: banner.senderName || 'BNB Member',
      adminTab: banner.adminTab || 'approvals',
      amountText: banner.amount ? `৳${Number(banner.amount).toLocaleString('bn-BD')}` : '',
      muted: isAdminNotificationMuted()
    });
  } catch {}
}

/**
 * Marks a single admin notification or all notifications as read/handled across all 5 Admin devices.
 */
export async function markAdminNotificationRead(
  notifId: string | 'ALL',
  adminUser?: User | null,
  actionNote?: string
): Promise<boolean> {
  try {
    if (notifId !== 'ALL') {
      await updateDoc(doc(db, 'admin_notifications', notifId), {
        read: true,
        isRead: true,
        handledAt: new Date().toISOString(),
        handledByUid: adminUser?.uid || 'admin',
        handledByName: adminUser?.name || 'Admin',
        ...(actionNote ? { actionNote } : {})
      }).catch(() => {});
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...getAdminAuthHeaders()
    };
    if (Object.keys(headers).length > 1) {
      await fetch(apiUrl('/api/admin/notifications/mark-read'), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          notifId: notifId === 'ALL' ? '' : notifId,
          markAll: notifId === 'ALL',
          handledByName: adminUser?.name || 'Admin',
          actionNote: actionNote || ''
        })
      }).catch(() => {});
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Broadcasts an action from 1 Admin to all 5 logged-in Admin devices in real time.
 */
export async function broadcastAdminActivity(
  adminUser: User | null | undefined,
  actionTitle: string,
  details: string,
  adminTab: string = 'general'
): Promise<void> {
  if (!adminUser || !isOfficialAdminUser(adminUser)) return;
  try {
    let sessionId = '';
    try {
      sessionId = sessionStorage.getItem('bnb_admin_session_id') || '';
    } catch {}
    await addDoc(collection(db, 'admin_activity_logs'), {
      adminUid: adminUser.uid,
      adminName: adminUser.name || 'Admin',
      sessionId,
      actionTitle,
      details,
      adminTab,
      createdAt: new Date().toISOString(),
      timestamp: serverTimestamp()
    });
  } catch {}
}
