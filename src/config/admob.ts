export const ADMOB_APP_ID = 'ca-app-pub-3915991252409555~8837060762';
export const ADMOB_INTERSTITIAL_ID = 'ca-app-pub-3915991252409555/4485743055';
export const ADMOB_REWARDED_ID = 'ca-app-pub-3915991252409555/9929641426';

export const INTERSTITIAL_DAILY_CAP = 3;
export const INTERSTITIAL_WINDOW_MS = 24 * 60 * 60 * 1000;
export const INTERSTITIAL_MIN_COOLDOWN_MS = 35 * 1000;

// Explicit revenue share constants: 20% Company Commission / 80% User Net Reward
export const COMPANY_AD_COMMISSION_RATE = 0.20;
export const USER_AD_REWARD_SHARE_RATE = 0.80;
export const DEFAULT_GROSS_REWARD_BDT = 1.00;
export const MIN_AD_WITHDRAW_USD = 1;
export const DEFAULT_AD_USD_TO_BDT_RATE = 120;

export type AdWithdrawMfsMethod = 'bkash' | 'nagad' | 'rocket';

export const AD_WITHDRAW_MFS_LABELS: Record<AdWithdrawMfsMethod, string> = {
  bkash: 'bKash',
  nagad: 'Nagad',
  rocket: 'Rocket',
};

export interface AdRewardSplit {
  grossAmount: number;
  companyCommission: number;
  userNetReward: number;
  commissionRate: number;
  userShareRate: number;
}

/**
 * Explicit 20% Company Commission & 80% User Net Reward split helper.
 */
export function calculateAdRewardSplit(
  grossRewardBdt: number = DEFAULT_GROSS_REWARD_BDT,
  commissionRate: number = COMPANY_AD_COMMISSION_RATE
): AdRewardSplit {
  const safeGross = Math.max(0, Math.round((Number(grossRewardBdt) || 0) * 100) / 100);
  const clampedRate = Math.min(0.95, Math.max(0, Number.isFinite(commissionRate) ? commissionRate : COMPANY_AD_COMMISSION_RATE));
  const companyCommission = Math.round(safeGross * clampedRate * 100) / 100;
  const userNetReward = Math.round((safeGross - companyCommission) * 100) / 100;

  return {
    grossAmount: safeGross,
    companyCommission,
    userNetReward,
    commissionRate: clampedRate,
    userShareRate: Math.round((1 - clampedRate) * 100) / 100,
  };
}

export function resolveAdWithdrawSettings(admobConfig?: {
  usdToBdtRate?: number;
  minWithdrawUsd?: number;
} | null) {
  const rawRate = Number(admobConfig?.usdToBdtRate ?? DEFAULT_AD_USD_TO_BDT_RATE);
  const usdToBdtRate = Number.isFinite(rawRate) && rawRate >= 50 && rawRate <= 500 ? Math.round(rawRate * 100) / 100 : DEFAULT_AD_USD_TO_BDT_RATE;

  const rawMinUsd = Number(admobConfig?.minWithdrawUsd ?? MIN_AD_WITHDRAW_USD);
  const minWithdrawUsd = Number.isFinite(rawMinUsd) && rawMinUsd >= 1 && rawMinUsd <= 100 ? Math.round(rawMinUsd * 100) / 100 : MIN_AD_WITHDRAW_USD;

  const minWithdrawBdt = Math.round(minWithdrawUsd * usdToBdtRate * 100) / 100;
  return { usdToBdtRate, minWithdrawUsd, minWithdrawBdt };
}
