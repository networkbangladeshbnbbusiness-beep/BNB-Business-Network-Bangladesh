import { Capacitor, registerPlugin } from '@capacitor/core';
import type { AppConfig } from '../types';
import { apiUrl } from '../config/api';
import { getSessionAuthHeaders } from './sessionGuard';
import {
  ADMOB_REWARDED_ID,
  INTERSTITIAL_DAILY_CAP,
  INTERSTITIAL_MIN_COOLDOWN_MS,
  INTERSTITIAL_WINDOW_MS,
} from '../config/admob';

interface NativeAdMobPluginInterface {
  initialize(): Promise<{
    initialized: boolean;
  }>;
  getInterstitialQuota(options: {
    userId: string;
    dailyCap?: number;
  }): Promise<{
    countLast24h: number;
    dailyCap: number;
    remainingToday: number;
  }>;
  prepareInterstitial(): Promise<{
    loading: boolean;
    ready: boolean;
  }>;
  showInterstitial(options: {
    userId: string;
    dailyCap?: number;
  }): Promise<{
    shown: boolean;
    blockedByCap?: boolean;
    notReady?: boolean;
    error?: string;
    countLast24h: number;
    remainingToday: number;
    adUnitId?: string;
  }>;
  prepareRewarded(): Promise<{
    loading: boolean;
    ready: boolean;
  }>;
  showRewarded(): Promise<{
    rewarded: boolean;
    cancelled?: boolean;
    loadFailed?: boolean;
    showFailed?: boolean;
    error?: string;
    errorCode?: number;
    rewardAmount?: number;
    rewardType?: string;
    adUnitId?: string;
  }>;
}

const NativeAdMob = registerPlugin<NativeAdMobPluginInterface>('NativeAdMob');

export interface InterstitialQuotaState {
  usedLast24h: number;
  dailyCap: number;
  remainingToday: number;
}

export interface RewardedAdOutcome {
  rewarded: boolean;
  cancelled: boolean;
  adUnitId: string;
  adWatchId: string;
  rewardAmount: number;
  rewardType: string;
  errorMessage?: string;
}

export interface ServerAdRewardReceipt {
  success: boolean;
  alreadyProcessed?: boolean;
  newBalance: number;
  userNetReward: number;
  companyCommission: number;
  grossAmount: number;
  commissionRate: number;
  txId: string;
  adEarnTotal: number;
  adEarnCount: number;
  error?: string;
}

const INTERSTITIAL_STORAGE_PREFIX = 'bnb_admob_interstitial_24h_';
let lastInterstitialAttemptMs = 0;
let sdkInitStarted = false;

export function isNativeAndroidAdMobAvailable(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

function getInterstitialStorageKey(userId: string): string {
  const safeUid = String(userId || 'guest').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${INTERSTITIAL_STORAGE_PREFIX}${safeUid}`;
}

function readLocalInterstitialTimestamps(userId: string): number[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(getInterstitialStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - INTERSTITIAL_WINDOW_MS;
    const valid = parsed.filter((ts) => typeof ts === 'number' && Number.isFinite(ts) && ts > cutoff);
    if (valid.length !== parsed.length) {
      window.localStorage.setItem(getInterstitialStorageKey(userId), JSON.stringify(valid));
    }
    return valid;
  } catch {
    return [];
  }
}

function recordLocalInterstitialTimestamp(userId: string): number[] {
  const next = [...readLocalInterstitialTimestamps(userId), Date.now()];
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(getInterstitialStorageKey(userId), JSON.stringify(next));
    }
  } catch {}
  return next;
}

export async function getInterstitialQuotaState(
  userId?: string | null,
  appConfig?: AppConfig | null
): Promise<InterstitialQuotaState> {
  const cap = Math.max(1, Number(appConfig?.admobConfig?.interstitialDailyCap ?? INTERSTITIAL_DAILY_CAP) || INTERSTITIAL_DAILY_CAP);
  const uid = String(userId || 'guest');

  if (isNativeAndroidAdMobAvailable()) {
    try {
      const nativeRes = await NativeAdMob.getInterstitialQuota({
        userId: uid,
        dailyCap: cap,
      });
      return {
        usedLast24h: Number(nativeRes.countLast24h || 0),
        dailyCap: Number(nativeRes.dailyCap || cap),
        remainingToday: Math.max(0, Number(nativeRes.remainingToday ?? (cap - Number(nativeRes.countLast24h || 0)))),
      };
    } catch {}
  }

  const localList = readLocalInterstitialTimestamps(uid);
  return {
    usedLast24h: localList.length,
    dailyCap: cap,
    remainingToday: Math.max(0, cap - localList.length),
  };
}

export async function initializeAdMobSDK(): Promise<void> {
  if (!isNativeAndroidAdMobAvailable() || sdkInitStarted) return;
  try {
    sdkInitStarted = true;
    await NativeAdMob.initialize();
  } catch {
    sdkInitStarted = false;
  }
}

export async function prepareRewardedAd(): Promise<void> {
  if (!isNativeAndroidAdMobAvailable()) return;
  try {
    await initializeAdMobSDK();
    await NativeAdMob.prepareRewarded();
  } catch {}
}

/**
 * Shows an Interstitial Ad on screen/section transitions, strictly enforcing
 * the 24-hour per-user cap (3 impressions per 24 hours).
 */
export async function maybeShowInterstitialOnNavigation(
  userId: string | null | undefined,
  destinationKey: string,
  appConfig?: AppConfig | null
): Promise<{ shown: boolean; blockedByCap?: boolean; remainingToday: number }> {
  const uid = String(userId || '').trim();
  if (!uid || destinationKey === 'ad_earn') {
    const quota = await getInterstitialQuotaState(uid || 'guest', appConfig);
    return { shown: false, remainingToday: quota.remainingToday };
  }

  if (appConfig?.admobConfig?.enabled === false) {
    const quota = await getInterstitialQuotaState(uid, appConfig);
    return { shown: false, remainingToday: quota.remainingToday };
  }

  const cap = Math.max(1, Number(appConfig?.admobConfig?.interstitialDailyCap ?? INTERSTITIAL_DAILY_CAP) || INTERSTITIAL_DAILY_CAP);
  const localHistory = readLocalInterstitialTimestamps(uid);
  if (localHistory.length >= cap) {
    return { shown: false, blockedByCap: true, remainingToday: 0 };
  }

  const now = Date.now();
  if (now - lastInterstitialAttemptMs < INTERSTITIAL_MIN_COOLDOWN_MS) {
    return { shown: false, remainingToday: Math.max(0, cap - localHistory.length) };
  }
  lastInterstitialAttemptMs = now;

  if (!isNativeAndroidAdMobAvailable()) {
    return { shown: false, remainingToday: Math.max(0, cap - localHistory.length) };
  }

  try {
    await initializeAdMobSDK();
    const res = await NativeAdMob.showInterstitial({
      userId: uid,
      dailyCap: cap,
    });
    if (res.shown) {
      recordLocalInterstitialTimestamp(uid);
    }
    return {
      shown: Boolean(res.shown),
      blockedByCap: Boolean(res.blockedByCap),
      remainingToday: Math.max(0, Number(res.remainingToday ?? (cap - localHistory.length))),
    };
  } catch {
    return { shown: false, remainingToday: Math.max(0, cap - localHistory.length) };
  }
}

/**
 * Click-triggered Rewarded Ad flow.
 * Must ONLY be invoked directly from the user's explicit Watch Ad button click.
 * Resolves with `rewarded: true` ONLY when Google Mobile Ads SDK invokes onUserEarnedReward.
 */
export async function showRewardedAdOnClick(): Promise<RewardedAdOutcome> {
  const adWatchId = `ADW_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  if (!isNativeAndroidAdMobAvailable()) {
    return {
      rewarded: false,
      cancelled: true,
      adUnitId: ADMOB_REWARDED_ID,
      adWatchId,
      rewardAmount: 0,
      rewardType: '',
      errorMessage: 'Google AdMob Rewarded Ad শুধুমাত্র BNB Android অ্যাপে চালানো যাবে। ওয়েব ব্রাউজারে অ্যাড প্রদর্শন সমর্থিত নয়।',
    };
  }

  try {
    await initializeAdMobSDK();
    const res = await NativeAdMob.showRewarded();

    if (res.rewarded) {
      return {
        rewarded: true,
        cancelled: false,
        adUnitId: res.adUnitId || ADMOB_REWARDED_ID,
        adWatchId,
        rewardAmount: Number(res.rewardAmount || 1),
        rewardType: String(res.rewardType || 'reward'),
      };
    }

    if (res.loadFailed || res.showFailed) {
      return {
        rewarded: false,
        cancelled: false,
        adUnitId: res.adUnitId || ADMOB_REWARDED_ID,
        adWatchId,
        rewardAmount: 0,
        rewardType: '',
        errorMessage: res.error
          ? `অ্যাড লোড করা যায়নি: ${res.error}`
          : 'এই মুহূর্তে কোনো অ্যাড পাওয়া যায়নি। ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।',
      };
    }

    return {
      rewarded: false,
      cancelled: true,
      adUnitId: res.adUnitId || ADMOB_REWARDED_ID,
      adWatchId,
      rewardAmount: 0,
      rewardType: '',
      errorMessage: 'অ্যাড সম্পূর্ণ দেখার আগেই বন্ধ করা হয়েছে, তাই কোনো ব্যালেন্স যোগ হয়নি।',
    };
  } catch (err: any) {
    return {
      rewarded: false,
      cancelled: false,
      adUnitId: ADMOB_REWARDED_ID,
      adWatchId,
      rewardAmount: 0,
      rewardType: '',
      errorMessage: err?.message || 'অ্যাড চালু করতে সমস্যা হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।',
    };
  }
}

/**
 * Credits the user's wallet on the server ONLY after onUserEarnedReward completed.
 * Server enforces session auth, idempotency, and the 20% company / 80% user split.
 */
export async function creditCompletedRewardedAdOnServer(params: {
  userId: string;
  outcome: RewardedAdOutcome;
}): Promise<ServerAdRewardReceipt> {
  if (!params.outcome.rewarded) {
    throw new Error('অ্যাড সম্পূর্ণ না হওয়ায় রিওয়ার্ড ক্রেডিট করা সম্ভব নয়।');
  }

  const resp = await fetch(apiUrl('/api/admob/reward'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getSessionAuthHeaders(),
    },
    body: JSON.stringify({
      userId: params.userId,
      adWatchId: params.outcome.adWatchId,
      rewardEarned: true,
      adUnitId: params.outcome.adUnitId,
      sdkRewardAmount: params.outcome.rewardAmount,
      sdkRewardType: params.outcome.rewardType,
    }),
  });

  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data?.success) {
    throw new Error(data?.error || 'সার্ভারে অ্যাড রিওয়ার্ড যোগ করতে সমস্যা হয়েছে।');
  }

  return data as ServerAdRewardReceipt;
}

export interface ServerAdWithdrawReceipt {
  success: boolean;
  alreadyProcessed?: boolean;
  txId: string;
  newBalance: number;
  bdtAmount: number;
  usdAmount: number;
  usdToBdtRate: number;
  adEarnWithdrawnTotal: number;
  mfsMethod: string;
  mfsNumber: string;
  error?: string;
}

export async function submitAdIncomeWithdraw(params: {
  userId: string;
  mfsMethod: 'bkash' | 'nagad' | 'rocket';
  mfsNumber: string;
  usdAmount: number;
  withdrawId?: string;
}): Promise<ServerAdWithdrawReceipt> {
  const withdrawId = params.withdrawId || `ADWD_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

  const resp = await fetch(apiUrl('/api/admob/withdraw'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getSessionAuthHeaders(),
    },
    body: JSON.stringify({
      userId: params.userId,
      mfsMethod: params.mfsMethod,
      mfsNumber: params.mfsNumber,
      usdAmount: params.usdAmount,
      withdrawId,
    }),
  });

  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data?.success) {
    throw new Error(data?.error || 'উইথড্র আবেদন জমা দিতে সমস্যা হয়েছে।');
  }

  return data as ServerAdWithdrawReceipt;
}
