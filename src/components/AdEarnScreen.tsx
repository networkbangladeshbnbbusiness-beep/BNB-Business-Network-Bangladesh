import React, { useEffect, useMemo, useState } from 'react';
import { User, AppConfig, Transaction, getEffectiveBalance } from '../types';
import {
  ChevronLeft,
  Play,
  Wallet,
  CheckCircle2,
  AlertCircle,
  Infinity as InfinityIcon,
  ShieldCheck,
  RefreshCw,
  Receipt,
  Smartphone,
  ArrowUpRight,
  Clock,
  XCircle,
} from 'lucide-react';
import {
  COMPANY_AD_COMMISSION_RATE,
  DEFAULT_GROSS_REWARD_BDT,
  USER_AD_REWARD_SHARE_RATE,
  AdWithdrawMfsMethod,
  calculateAdRewardSplit,
  resolveAdWithdrawSettings,
} from '../config/admob';
import {
  ServerAdRewardReceipt,
  ServerAdWithdrawReceipt,
  creditCompletedRewardedAdOnServer,
  isNativeAndroidAdMobAvailable,
  prepareRewardedAd,
  showRewardedAdOnClick,
  submitAdIncomeWithdraw,
} from '../lib/admobService';
import { sortTransactionsNewestFirst } from '../lib/transactionUtils';

interface AdEarnScreenProps {
  user: User;
  appConfig?: AppConfig | null;
  transactions?: Transaction[];
  onBack: () => void;
  syncLiveProfile?: () => Promise<any> | void;
  language?: 'bn' | 'en';
}

const MFS_OPTIONS: Array<{
  id: AdWithdrawMfsMethod;
  labelBn: string;
  labelEn: string;
  accentBg: string;
  accentBorder: string;
  accentText: string;
}> = [
  {
    id: 'bkash',
    labelBn: 'বিকাশ (bKash)',
    labelEn: 'bKash',
    accentBg: 'bg-pink-50',
    accentBorder: 'border-pink-500',
    accentText: 'text-pink-700',
  },
  {
    id: 'nagad',
    labelBn: 'নগদ (Nagad)',
    labelEn: 'Nagad',
    accentBg: 'bg-orange-50',
    accentBorder: 'border-orange-500',
    accentText: 'text-orange-700',
  },
  {
    id: 'rocket',
    labelBn: 'রকেট (Rocket)',
    labelEn: 'Rocket',
    accentBg: 'bg-purple-50',
    accentBorder: 'border-purple-500',
    accentText: 'text-purple-700',
  },
];

function normalizeBdPhoneInput(val: string): string {
  const ascii = String(val || '')
    .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
    .replace(/[^\d]/g, '');
  if (ascii.startsWith('8801') && ascii.length === 13) {
    return ascii.slice(2);
  }
  return ascii.slice(0, 11);
}

export default function AdEarnScreen({
  user,
  appConfig,
  transactions = [],
  onBack,
  syncLiveProfile,
  language = 'bn',
}: AdEarnScreenProps) {
  const isBn = language !== 'en';
  const [watchingState, setWatchingState] = useState<'idle' | 'loading' | 'crediting'>('idle');
  const [errorMsg, setErrorMsg] = useState('');
  const [lastReceipt, setLastReceipt] = useState<ServerAdRewardReceipt | null>(null);

  // Withdrawal Form States
  const [activeSectionTab, setActiveSectionTab] = useState<'earn' | 'withdraw'>('earn');
  const [mfsMethod, setMfsMethod] = useState<AdWithdrawMfsMethod>('bkash');
  const [mfsNumber, setMfsNumber] = useState<string>(() => normalizeBdPhoneInput(user.phone || ''));
  const [usdInput, setUsdInput] = useState<string>('1');
  const [isSubmittingWithdraw, setIsSubmittingWithdraw] = useState(false);
  const [withdrawError, setWithdrawError] = useState('');
  const [withdrawReceipt, setWithdrawReceipt] = useState<ServerAdWithdrawReceipt | null>(null);

  const isNativeAndroid = isNativeAndroidAdMobAvailable();
  const isEnabled = appConfig?.admobConfig?.enabled !== false;

  const grossPerAd = useMemo(() => {
    const raw = Number(appConfig?.admobConfig?.grossRewardPerAd ?? DEFAULT_GROSS_REWARD_BDT);
    return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_GROSS_REWARD_BDT;
  }, [appConfig?.admobConfig?.grossRewardPerAd]);

  const commissionRate = useMemo(() => {
    const raw = Number(appConfig?.admobConfig?.companyCommissionRate ?? COMPANY_AD_COMMISSION_RATE);
    return Number.isFinite(raw) && raw >= 0 && raw <= 0.95 ? raw : COMPANY_AD_COMMISSION_RATE;
  }, [appConfig?.admobConfig?.companyCommissionRate]);

  const splitPreview = useMemo(
    () => calculateAdRewardSplit(grossPerAd, commissionRate),
    [grossPerAd, commissionRate]
  );

  const withdrawSettings = useMemo(
    () => resolveAdWithdrawSettings(appConfig?.admobConfig),
    [appConfig?.admobConfig]
  );

  // Preload Rewarded Ad silently so button click starts fast; never auto-opens
  useEffect(() => {
    void prepareRewardedAd();
  }, []);

  const adActivityHistory = useMemo(() => {
    const filtered = (transactions || []).filter(
      (tx) =>
        (tx?.type === 'ad_reward' || tx?.category === 'ad_earn_withdraw') &&
        (!tx.userId || tx.userId === user.uid || tx.memberId === user.memberId)
    );
    return sortTransactionsNewestFirst(filtered).slice(0, 20);
  }, [transactions, user.uid, user.memberId]);

  const currentWalletBalance = useMemo(() => {
    if (withdrawReceipt && Number.isFinite(withdrawReceipt.newBalance)) {
      return withdrawReceipt.newBalance;
    }
    if (lastReceipt && Number.isFinite(lastReceipt.newBalance)) {
      return lastReceipt.newBalance;
    }
    return getEffectiveBalance(user);
  }, [lastReceipt, withdrawReceipt, user]);

  const totalAdEarned = useMemo(() => {
    if (lastReceipt && Number.isFinite(lastReceipt.adEarnTotal)) {
      return lastReceipt.adEarnTotal;
    }
    return Number(user.adEarnTotal || 0);
  }, [lastReceipt, user.adEarnTotal]);

  const totalAdWithdrawn = useMemo(() => {
    if (withdrawReceipt && Number.isFinite(withdrawReceipt.adEarnWithdrawnTotal)) {
      return withdrawReceipt.adEarnWithdrawnTotal;
    }
    return Number(user.adEarnWithdrawnTotal || 0);
  }, [withdrawReceipt, user.adEarnWithdrawnTotal]);

  const withdrawableAdBdt = useMemo(() => {
    const netAdLeft = Math.max(0, Math.round((totalAdEarned - totalAdWithdrawn) * 100) / 100);
    return Math.max(0, Math.min(currentWalletBalance, netAdLeft));
  }, [totalAdEarned, totalAdWithdrawn, currentWalletBalance]);

  const withdrawableAdUsd = useMemo(
    () => Math.floor((withdrawableAdBdt / withdrawSettings.usdToBdtRate) * 100) / 100,
    [withdrawableAdBdt, withdrawSettings.usdToBdtRate]
  );

  const progressPct = Math.min(
    100,
    Math.round((withdrawableAdUsd / withdrawSettings.minWithdrawUsd) * 100)
  );

  const totalAdsWatched = useMemo(() => {
    if (lastReceipt && Number.isFinite(lastReceipt.adEarnCount)) {
      return lastReceipt.adEarnCount;
    }
    return Number(user.adEarnCount || 0);
  }, [lastReceipt, user.adEarnCount]);

  // Rewarded Ad ONLY launches on explicit button click, and balance ONLY credits on onUserEarnedReward
  const handleWatchRewardedAd = async () => {
    if (watchingState !== 'idle') return;
    setErrorMsg('');
    setLastReceipt(null);

    if (!isEnabled) {
      setErrorMsg(
        isBn
          ? 'অ্যাড দেখে ইনকাম সেবাটি সাময়িকভাবে বন্ধ রয়েছে।'
          : 'Watch Ads & Earn is currently disabled.'
      );
      return;
    }

    setWatchingState('loading');
    try {
      const outcome = await showRewardedAdOnClick();
      if (!outcome.rewarded) {
        setErrorMsg(
          outcome.errorMessage ||
            (isBn
              ? 'অ্যাড সম্পূর্ণ দেখা হয়নি, তাই কোনো ব্যালেন্স যোগ হয়নি।'
              : 'Ad was not completed. No reward added.')
        );
        setWatchingState('idle');
        return;
      }

      setWatchingState('crediting');
      const receipt = await creditCompletedRewardedAdOnServer({
        userId: user.uid,
        outcome,
      });

      setLastReceipt(receipt);
      if (syncLiveProfile) {
        await Promise.resolve(syncLiveProfile()).catch(() => null);
      }
    } catch (err: any) {
      setErrorMsg(
        err?.message ||
          (isBn
            ? 'রিওয়ার্ড যোগ করতে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।'
            : 'Failed to credit reward. Please try again.')
      );
    } finally {
      setWatchingState('idle');
    }
  };

  const parsedUsdAmount = useMemo(() => {
    const ascii = String(usdInput || '').replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
    const num = Number(ascii);
    return Number.isFinite(num) && num > 0 ? Math.round(num * 100) / 100 : 0;
  }, [usdInput]);

  const equivalentBdtAmount = useMemo(
    () => Math.round(parsedUsdAmount * withdrawSettings.usdToBdtRate * 100) / 100,
    [parsedUsdAmount, withdrawSettings.usdToBdtRate]
  );

  const handleWithdrawSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingWithdraw) return;

    setWithdrawError('');
    setWithdrawReceipt(null);

    if (!isEnabled) {
      setWithdrawError(isBn ? 'অ্যাড ইনকাম উইথড্র সাময়িকভাবে বন্ধ আছে।' : 'Ad withdrawals are currently disabled.');
      return;
    }

    const cleanPhone = normalizeBdPhoneInput(mfsNumber);
    if (!/^01[3-9]\d{8}$/.test(cleanPhone)) {
      setWithdrawError(
        isBn
          ? 'সঠিক ১১ সংখ্যার বিকাশ/নগদ/রকেট মোবাইল নম্বর দিন (01XXXXXXXXX)।'
          : 'Enter a valid 11-digit bKash/Nagad/Rocket number (01XXXXXXXXX).'
      );
      return;
    }

    if (parsedUsdAmount < withdrawSettings.minWithdrawUsd) {
      setWithdrawError(
        isBn
          ? `সর্বনিম্ন $${withdrawSettings.minWithdrawUsd} (৳${withdrawSettings.minWithdrawBdt.toFixed(2)}) হলেই উইথড্র করতে পারবেন।`
          : `Minimum withdrawal is $${withdrawSettings.minWithdrawUsd} (৳${withdrawSettings.minWithdrawBdt.toFixed(2)}).`
      );
      return;
    }

    if (equivalentBdtAmount > withdrawableAdBdt) {
      setWithdrawError(
        isBn
          ? `আপনার উইথড্রযোগ্য অ্যাড ইনকাম রয়েছে ৳${withdrawableAdBdt.toFixed(2)} ($${withdrawableAdUsd.toFixed(2)})। এর বেশি উইথড্র করা যাবে না।`
          : `Your withdrawable ad income is ৳${withdrawableAdBdt.toFixed(2)} ($${withdrawableAdUsd.toFixed(2)}).`
      );
      return;
    }

    setIsSubmittingWithdraw(true);
    try {
      const receipt = await submitAdIncomeWithdraw({
        userId: user.uid,
        mfsMethod,
        mfsNumber: cleanPhone,
        usdAmount: parsedUsdAmount,
      });
      setWithdrawReceipt(receipt);
      setUsdInput(String(withdrawSettings.minWithdrawUsd));
      if (syncLiveProfile) {
        await Promise.resolve(syncLiveProfile()).catch(() => null);
      }
    } catch (err: any) {
      setWithdrawError(
        err?.message ||
          (isBn ? 'উইথড্র আবেদন জমা দিতে সমস্যা হয়েছে।' : 'Failed to submit withdrawal request.')
      );
    } finally {
      setIsSubmittingWithdraw(false);
    }
  };

  const commissionPercentLabel = Math.round(splitPreview.commissionRate * 100);
  const userPercentLabel = Math.round(splitPreview.userShareRate * 100 || USER_AD_REWARD_SHARE_RATE * 100);

  return (
    <div className="min-h-screen bg-[#f4f7f5] text-slate-900 font-sans pb-16">
      {/* Branded Emerald Header matching BNB screens */}
      <div className="bg-gradient-to-br from-[#06822e] via-[#007a37] to-[#005a28] text-white px-4 pt-safe pb-6 rounded-b-3xl shadow-md">
        <div className="max-w-md mx-auto pt-3 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="w-11 h-11 rounded-2xl bg-white/15 hover:bg-white/25 border border-white/20 flex items-center justify-center active:scale-95 transition-transform cursor-pointer shrink-0"
            aria-label={isBn ? 'ফিরে যান' : 'Go back'}
          >
            <ChevronLeft className="w-6 h-6 text-white" />
          </button>
          <div className="flex-1 min-w-0 text-center">
            <h1 className="text-lg font-black tracking-tight truncate">
              {isBn ? 'অ্যাড দেখে ইনকাম' : 'Watch Ads & Earn'}
            </h1>
            <p className="text-[11px] font-medium text-emerald-100 truncate">
              {isBn ? 'আনলিমিটেড আয় ও $১+ উইথড্র' : 'Unlimited Ads & $1+ Withdrawal'}
            </p>
          </div>
          <div className="w-11 h-11 rounded-2xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
            <InfinityIcon className="w-5 h-5 text-emerald-100" />
          </div>
        </div>

        {/* Summary Balance Strip */}
        <div className="max-w-md mx-auto mt-5 grid grid-cols-3 gap-2.5">
          <div className="bg-white/15 backdrop-blur-sm border border-white/20 rounded-2xl p-3 text-left">
            <div className="flex items-center gap-1 text-[10px] font-bold text-emerald-100">
              <Wallet className="w-3.5 h-3.5 shrink-0" />
              <span>{isBn ? 'মূল ব্যালেন্স' : 'Main Wallet'}</span>
            </div>
            <p className="mt-1 text-base font-black text-white tabular-nums">
              ৳{currentWalletBalance.toFixed(2)}
            </p>
          </div>

          <div className="bg-white/15 backdrop-blur-sm border border-white/20 rounded-2xl p-3 text-left">
            <p className="text-[10px] font-bold text-emerald-100">
              {isBn ? 'উইথড্রযোগ্য আয়' : 'Withdrawable'}
            </p>
            <p className="mt-1 text-base font-black text-amber-200 tabular-nums">
              ${withdrawableAdUsd.toFixed(2)}
            </p>
            <p className="text-[10px] font-bold text-emerald-100 tabular-nums">
              ৳{withdrawableAdBdt.toFixed(2)}
            </p>
          </div>

          <div className="bg-white/15 backdrop-blur-sm border border-white/20 rounded-2xl p-3 text-left">
            <p className="text-[10px] font-bold text-emerald-100">
              {isBn ? 'দেখা হয়েছে' : 'Watched'}
            </p>
            <p className="mt-1 text-base font-black text-white tabular-nums">
              {totalAdsWatched} {isBn ? 'টি' : 'Ads'}
            </p>
            <p className="text-[10px] font-bold text-emerald-100 tabular-nums">
              {isBn ? `মোট ৳${totalAdEarned.toFixed(0)}` : `Total ৳${totalAdEarned.toFixed(0)}`}
            </p>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-md mx-auto px-4 -mt-3 space-y-4">
        {/* Dual Switch Tabs: Watch Ads vs Withdraw ($1+) */}
        <div className="bg-white rounded-2xl p-1.5 border border-emerald-100 shadow-sm grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setActiveSectionTab('earn')}
            className={`min-h-[44px] rounded-xl font-black text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeSectionTab === 'earn'
                ? 'bg-[#00843D] text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Play className="w-4 h-4 fill-current" />
            <span>{isBn ? 'অ্যাড দেখে আয়' : 'Watch & Earn'}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSectionTab('withdraw')}
            className={`min-h-[44px] rounded-xl font-black text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeSectionTab === 'withdraw'
                ? 'bg-[#00843D] text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            <ArrowUpRight className="w-4 h-4" />
            <span>{isBn ? 'টাকা উইথড্র ($১+)' : 'Withdraw ($1+)'}</span>
          </button>
        </div>

        {activeSectionTab === 'earn' ? (
          /* Primary Rewarded Ad Action Card */
          <div className="bg-white rounded-3xl border border-emerald-100 shadow-sm p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-black text-slate-900">
                  {isBn ? 'ভিডিও অ্যাড দেখে আয় করুন' : 'Watch Rewarded Ad'}
                </h2>
                <p className="text-xs text-slate-600 font-medium mt-0.5 leading-relaxed">
                  {isBn
                    ? 'প্রতিদিন আনলিমিটেড অ্যাড দেখার সুবিধা। অ্যাড সম্পূর্ণ শেষ হলে তবেই টাকা যোগ হবে।'
                    : 'Unlimited daily watches. Balance is credited only after the ad finishes completely.'}
                </p>
              </div>
              <span className="text-[11px] font-black text-[#00843D] bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-xl shrink-0">
                {isBn ? 'আনলিমিটেড' : 'Unlimited'}
              </span>
            </div>

            {/* Progress toward $1 Minimum Withdrawal */}
            <div className="bg-emerald-50/70 border border-emerald-100 rounded-2xl p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="text-slate-700">
                  {isBn
                    ? `উইথড্র লক্ষ্যমাত্রা (সর্বনিম্ন $${withdrawSettings.minWithdrawUsd})`
                    : `Withdrawal Goal (Min $${withdrawSettings.minWithdrawUsd})`}
                </span>
                <span className="font-black text-[#00843D] tabular-nums">
                  ${withdrawableAdUsd.toFixed(2)} / ${withdrawSettings.minWithdrawUsd.toFixed(2)}
                </span>
              </div>
              <div className="w-full h-2.5 bg-emerald-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#00843D] rounded-full transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                <span className="tabular-nums">
                  {isBn
                    ? `$1 = ৳${withdrawSettings.usdToBdtRate} (বিকাশ/নগদ/রকেট)`
                    : `$1 = ৳${withdrawSettings.usdToBdtRate} (bKash/Nagad/Rocket)`}
                </span>
                {withdrawableAdUsd >= withdrawSettings.minWithdrawUsd && (
                  <button
                    type="button"
                    onClick={() => setActiveSectionTab('withdraw')}
                    className="font-black text-[#00843D] underline cursor-pointer"
                  >
                    {isBn ? 'এখনই উইথড্র করুন →' : 'Withdraw Now →'}
                  </button>
                )}
              </div>
            </div>

            {/* Transparent 20% Commission / 80% User Share Breakdown */}
            <div className="bg-[#f7fbf8] border border-emerald-100 rounded-2xl p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-slate-600">
                <span>{isBn ? 'প্রতি অ্যাডের মোট রিওয়ার্ড' : 'Gross Reward per Ad'}</span>
                <span className="font-black text-slate-900 tabular-nums">
                  ৳{splitPreview.grossAmount.toFixed(2)}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs font-bold text-rose-700">
                <span>
                  {isBn
                    ? `কোম্পানি কমিশন (${commissionPercentLabel}%)`
                    : `Company Commission (${commissionPercentLabel}%)`}
                </span>
                <span className="font-black tabular-nums">
                  -৳{splitPreview.companyCommission.toFixed(2)}
                </span>
              </div>
              <div className="pt-2 border-t border-emerald-200/70 flex items-center justify-between text-sm font-black text-[#00843D]">
                <span>
                  {isBn
                    ? `আপনার আয় (${userPercentLabel}% সরাসরি ওয়ালেটে)`
                    : `Your Net Credit (${userPercentLabel}%)`}
                </span>
                <span className="text-base tabular-nums">
                  +৳{splitPreview.userNetReward.toFixed(2)}
                </span>
              </div>
            </div>

            {/* Native Android Notice if opened in plain browser */}
            {!isNativeAndroid && (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 flex items-start gap-2.5 text-left">
                <Smartphone className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <p className="text-xs font-semibold text-amber-900 leading-relaxed">
                  {isBn
                    ? 'আপনি এখন ওয়েব প্রিভিউতে আছেন। Google AdMob ভিডিও অ্যাড শুধুমাত্র BNB Android অ্যাপে কাজ করে।'
                    : 'You are on Web preview. Real Google AdMob Rewarded Ads run inside the BNB Android APK.'}
                </p>
              </div>
            )}

            {/* Error Feedback */}
            {errorMsg && (
              <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3.5 flex items-start gap-2.5 text-left">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <p className="text-xs font-bold text-rose-800 leading-relaxed">{errorMsg}</p>
              </div>
            )}

            {/* Success Receipt Feedback */}
            {lastReceipt && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5 flex items-start gap-2.5 text-left">
                <CheckCircle2 className="w-5 h-5 text-[#00843D] shrink-0 mt-0.5" />
                <div className="text-xs space-y-0.5">
                  <p className="font-black text-emerald-950">
                    {isBn
                      ? `অভিনন্দন! আপনার অ্যাকাউন্টে +৳${lastReceipt.userNetReward.toFixed(2)} যোগ হয়েছে।`
                      : `Reward credited! +৳${lastReceipt.userNetReward.toFixed(2)} added to your balance.`}
                  </p>
                  <p className="font-semibold text-emerald-800 tabular-nums">
                    {isBn
                      ? `নতুন ব্যালেন্স: ৳${lastReceipt.newBalance.toFixed(2)} (২০% কোম্পানি কমিশন: ৳${lastReceipt.companyCommission.toFixed(2)})`
                      : `New Balance: ৳${lastReceipt.newBalance.toFixed(2)} (20% Company fee: ৳${lastReceipt.companyCommission.toFixed(2)})`}
                  </p>
                </div>
              </div>
            )}

            {/* Explicit Click-Only Watch Rewarded Ad Button */}
            <button
              type="button"
              disabled={watchingState !== 'idle' || !isEnabled}
              onClick={handleWatchRewardedAd}
              className="w-full min-h-[52px] rounded-2xl bg-gradient-to-r from-[#06822e] to-[#00843D] hover:from-[#056e26] hover:to-[#007033] disabled:opacity-60 text-white font-black text-sm shadow-lg shadow-emerald-700/25 flex items-center justify-center gap-2.5 active:scale-[0.98] transition-all cursor-pointer"
            >
              {watchingState === 'loading' ? (
                <>
                  <RefreshCw className="w-5 h-5 animate-spin" />
                  <span>{isBn ? 'অ্যাড লোড হচ্ছে...' : 'Loading Ad...'}</span>
                </>
              ) : watchingState === 'crediting' ? (
                <>
                  <RefreshCw className="w-5 h-5 animate-spin" />
                  <span>{isBn ? 'ব্যালেন্স যোগ হচ্ছে...' : 'Crediting Reward...'}</span>
                </>
              ) : (
                <>
                  <Play className="w-5 h-5 fill-white" />
                  <span>
                    {isBn
                      ? `অ্যাড দেখে +৳${splitPreview.userNetReward.toFixed(2)} ইনকাম করুন`
                      : `Watch Ad & Earn +৳${splitPreview.userNetReward.toFixed(2)}`}
                  </span>
                </>
              )}
            </button>

            <div className="flex items-center justify-center gap-1.5 text-[11px] font-semibold text-slate-500">
              <ShieldCheck className="w-3.5 h-3.5 text-[#00843D]" />
              <span>
                {isBn
                  ? 'অ্যাড সম্পূর্ণ দেখলেই স্বয়ংক্রিয়ভাবে ইনস্ট্যান্ট ব্যালেন্স যোগ হবে'
                  : 'Balance updates immediately after onUserEarnedReward completes'}
              </span>
            </div>
          </div>
        ) : (
          /* Withdraw Ad Earnings Form ($1 Minimum -> bKash / Nagad / Rocket -> Admin Verification) */
          <form
            onSubmit={handleWithdrawSubmit}
            className="bg-white rounded-3xl border border-emerald-100 shadow-sm p-5 space-y-4 text-left"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-black text-slate-900">
                  {isBn ? 'অ্যাড ইনকাম উইথড্র করুন' : 'Withdraw Ad Earnings'}
                </h2>
                <p className="text-xs text-slate-600 font-medium mt-0.5 leading-relaxed">
                  {isBn
                    ? `সর্বনিম্ন $${withdrawSettings.minWithdrawUsd} (৳${withdrawSettings.minWithdrawBdt.toFixed(0)}) হলে বিকাশ, নগদ বা রকেটে আবেদন করুন। অ্যাডমিন যাচাই করে টাকা পাঠিয়ে অনুমোদন করবেন।`
                    : `Withdraw at least $${withdrawSettings.minWithdrawUsd} (৳${withdrawSettings.minWithdrawBdt.toFixed(0)}) via bKash, Nagad, or Rocket after admin verification.`}
                </p>
              </div>
              <span className="text-[11px] font-black text-[#00843D] bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-xl shrink-0 tabular-nums">
                {isBn ? `সর্বনিম্ন $${withdrawSettings.minWithdrawUsd}` : `Min $${withdrawSettings.minWithdrawUsd}`}
              </span>
            </div>

            {/* Withdrawable Summary */}
            <div className="bg-[#f7fbf8] border border-emerald-100 rounded-2xl p-3.5 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold text-slate-500">
                  {isBn ? 'উইথড্রযোগ্য অ্যাড ব্যালেন্স' : 'Withdrawable Ad Balance'}
                </p>
                <p className="text-lg font-black text-[#00843D] tabular-nums">
                  ${withdrawableAdUsd.toFixed(2)}{' '}
                  <span className="text-xs font-bold text-slate-600">
                    (৳{withdrawableAdBdt.toFixed(2)})
                  </span>
                </p>
              </div>
              <div className="text-right">
                <p className="text-[10.5px] font-bold text-slate-500">
                  {isBn ? 'এক্সচেঞ্জ রেট' : 'Exchange Rate'}
                </p>
                <p className="text-xs font-black text-slate-800 tabular-nums">
                  $1 = ৳{withdrawSettings.usdToBdtRate}
                </p>
              </div>
            </div>

            {/* MFS Method Picker: bKash / Nagad / Rocket */}
            <div className="space-y-2">
              <label className="block text-xs font-black text-slate-800">
                {isBn ? 'টাকা নেওয়ার মাধ্যম নির্বাচন করুন' : 'Select Payout Method'}
              </label>
              <div className="grid grid-cols-3 gap-2">
                {MFS_OPTIONS.map((opt) => {
                  const isSelected = mfsMethod === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMfsMethod(opt.id)}
                      className={`min-h-[48px] px-2 py-2 rounded-2xl border-2 font-black text-xs transition-all cursor-pointer active:scale-95 ${
                        isSelected
                          ? `${opt.accentBg} ${opt.accentBorder} ${opt.accentText} shadow-xs`
                          : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                      }`}
                    >
                      {isBn ? opt.labelBn : opt.labelEn}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* USD Amount Input + Presets */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-black text-slate-800">
                  {isBn ? 'উইথড্র পরিমাণ (ডলার $)' : 'Withdrawal Amount (USD $)'}
                </label>
                <span className="text-xs font-black text-[#00843D] tabular-nums">
                  = ৳{equivalentBdtAmount.toFixed(2)} BDT
                </span>
              </div>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-base font-black text-slate-500">
                  $
                </span>
                <input
                  type="number"
                  step="0.01"
                  min={withdrawSettings.minWithdrawUsd}
                  value={usdInput}
                  onChange={(e) => setUsdInput(e.target.value)}
                  placeholder="1.00"
                  className="w-full min-h-[48px] pl-8 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-black text-slate-900 focus:bg-white focus:border-[#00843D] focus:outline-none tabular-nums"
                />
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {[1, 2, 5, 10].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setUsdInput(String(preset))}
                    className="min-h-[34px] px-3 py-1 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[#00843D] text-xs font-black cursor-pointer tabular-nums"
                  >
                    ${preset}
                  </button>
                ))}
                {withdrawableAdUsd >= withdrawSettings.minWithdrawUsd && (
                  <button
                    type="button"
                    onClick={() => setUsdInput(withdrawableAdUsd.toFixed(2))}
                    className="min-h-[34px] px-3 py-1 rounded-xl bg-slate-900 text-white text-xs font-black cursor-pointer tabular-nums"
                  >
                    {isBn ? `সব ($${withdrawableAdUsd.toFixed(2)})` : `Max ($${withdrawableAdUsd.toFixed(2)})`}
                  </button>
                )}
              </div>
            </div>

            {/* MFS Phone Number Input */}
            <div className="space-y-1.5">
              <label className="block text-xs font-black text-slate-800">
                {isBn
                  ? `আপনার ${MFS_OPTIONS.find((m) => m.id === mfsMethod)?.labelBn} নম্বর`
                  : `Your ${MFS_OPTIONS.find((m) => m.id === mfsMethod)?.labelEn} Number`}
              </label>
              <input
                type="tel"
                inputMode="numeric"
                maxLength={13}
                value={mfsNumber}
                onChange={(e) => setMfsNumber(normalizeBdPhoneInput(e.target.value))}
                placeholder="017XXXXXXXX"
                className="w-full min-h-[48px] px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-black text-slate-900 focus:bg-white focus:border-[#00843D] focus:outline-none tabular-nums"
              />
              <p className="text-[11px] font-medium text-slate-500">
                {isBn
                  ? 'পার্সোনাল ১১ সংখ্যার মোবাইল নম্বর দিন (যেমন: 01712345678)'
                  : 'Enter your personal 11-digit BD mobile number'}
              </p>
            </div>

            {withdrawError && (
              <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3.5 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <p className="text-xs font-bold text-rose-800 leading-relaxed">{withdrawError}</p>
              </div>
            )}

            {withdrawReceipt && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5 flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-[#00843D] shrink-0 mt-0.5" />
                <div className="text-xs space-y-0.5">
                  <p className="font-black text-emerald-950">
                    {isBn
                      ? `উইথড্র আবেদন সফলভাবে জমা হয়েছে! ($${withdrawReceipt.usdAmount.toFixed(2)} = ৳${withdrawReceipt.bdtAmount.toFixed(2)})`
                      : `Withdrawal submitted! ($${withdrawReceipt.usdAmount.toFixed(2)} = ৳${withdrawReceipt.bdtAmount.toFixed(2)})`}
                  </p>
                  <p className="font-semibold text-emerald-800">
                    {isBn
                      ? `নম্বর: ${withdrawReceipt.mfsNumber} (${withdrawReceipt.mfsMethod.toUpperCase()}) • অ্যাডমিন প্যানেলে ভেরিফিকেশনের জন্য পাঠানো হয়েছে।`
                      : `Account: ${withdrawReceipt.mfsNumber} (${withdrawReceipt.mfsMethod.toUpperCase()}) • Sent to Admin Panel for verification.`}
                  </p>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmittingWithdraw || !isEnabled}
              className="w-full min-h-[52px] rounded-2xl bg-gradient-to-r from-[#06822e] to-[#00843D] hover:from-[#056e26] hover:to-[#007033] disabled:opacity-60 text-white font-black text-sm shadow-lg shadow-emerald-700/25 flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer"
            >
              {isSubmittingWithdraw ? (
                <>
                  <RefreshCw className="w-5 h-5 animate-spin" />
                  <span>{isBn ? 'আবেদন পাঠানো হচ্ছে...' : 'Submitting Request...'}</span>
                </>
              ) : (
                <>
                  <ArrowUpRight className="w-5 h-5" />
                  <span>
                    {isBn
                      ? `উইথড্র আবেদন পাঠান ($${parsedUsdAmount.toFixed(2)} = ৳${equivalentBdtAmount.toFixed(0)})`
                      : `Submit Withdraw ($${parsedUsdAmount.toFixed(2)} = ৳${equivalentBdtAmount.toFixed(0)})`}
                  </span>
                </>
              )}
            </button>
          </form>
        )}

        {/* Recent Ad Earnings & Withdrawal History */}
        <div className="bg-white rounded-3xl border border-slate-200/80 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Receipt className="w-4 h-4 text-[#00843D]" />
              <h3 className="text-sm font-black text-slate-900">
                {isBn ? 'সাম্প্রতিক অ্যাড ইনকাম ও উইথড্র হিস্ট্রি' : 'Ad Income & Withdrawal History'}
              </h3>
            </div>
            <span className="text-[11px] font-bold text-slate-500 tabular-nums">
              {adActivityHistory.length} {isBn ? 'টি' : 'items'}
            </span>
          </div>

          {adActivityHistory.length === 0 ? (
            <p className="text-xs text-slate-500 font-medium text-center py-6">
              {isBn
                ? 'এখনো কোনো অ্যাড রিওয়ার্ড বা উইথড্র নেই। অ্যাড দেখে আয় শুরু করুন!'
                : 'No ad rewards or withdrawals yet. Watch an ad to start earning!'}
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {adActivityHistory.map((tx) => {
                const isWithdraw = tx.category === 'ad_earn_withdraw' || tx.type === 'withdraw';
                const amt = Number(tx.amount || 0);
                const commission = Number((tx as any).companyCommission ?? 0);
                const statusLower = String(tx.status || '').toLowerCase();
                const isSuccess = statusLower === 'success' || statusLower === 'approved' || statusLower === 'completed';
                const isRejected = statusLower === 'rejected' || statusLower === 'failed' || statusLower === 'cancelled';

                return (
                  <div key={tx.id || tx.transactionId} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0 text-left">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="text-xs font-black text-slate-900 truncate">
                          {tx.typeLabel || (isWithdraw ? 'অ্যাড ইনকাম উইথড্র' : 'অ্যাড দেখে ইনকাম (AdMob)')}
                        </p>
                        {isWithdraw && (
                          <span
                            className={`text-[10px] font-black px-1.5 py-0.5 rounded-md inline-flex items-center gap-0.5 ${
                              isSuccess
                                ? 'bg-emerald-50 text-emerald-700'
                                : isRejected
                                ? 'bg-rose-50 text-rose-700'
                                : 'bg-amber-50 text-amber-800'
                            }`}
                          >
                            {isSuccess ? (
                              <>
                                <CheckCircle2 className="w-3 h-3" /> {isBn ? 'অ্যাপ্রুভড' : 'Approved'}
                              </>
                            ) : isRejected ? (
                              <>
                                <XCircle className="w-3 h-3" /> {isBn ? 'বাতিল' : 'Rejected'}
                              </>
                            ) : (
                              <>
                                <Clock className="w-3 h-3" /> {isBn ? 'পেন্ডিং' : 'Pending'}
                              </>
                            )}
                          </span>
                        )}
                      </div>
                      <p className="text-[10.5px] text-slate-500 font-medium mt-0.5 tabular-nums truncate">
                        {tx.createdAt
                          ? new Date(tx.createdAt).toLocaleString(isBn ? 'bn-BD' : 'en-US', {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : ''}
                        {isWithdraw && (tx.accountNumber || tx.mfsNumber)
                          ? ` • ${tx.paymentMethod || tx.mfsMethod || ''}: ${tx.accountNumber || tx.mfsNumber}`
                          : commission > 0
                          ? ` • ${isBn ? 'কমিশন' : 'Fee'}: ৳${commission.toFixed(2)}`
                          : ''}
                      </p>
                      {isRejected && tx.rejectReason && (
                        <p className="text-[10px] font-bold text-rose-600 mt-0.5 truncate">
                          {isBn ? `কারণ: ${tx.rejectReason}` : `Reason: ${tx.rejectReason}`}
                        </p>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <span
                        className={`text-sm font-black tabular-nums ${
                          isWithdraw
                            ? isRejected
                              ? 'text-slate-400 line-through'
                              : 'text-rose-600'
                            : 'text-[#00843D]'
                        }`}
                      >
                        {isWithdraw ? '-' : '+'}৳{amt.toFixed(2)}
                      </span>
                      {isWithdraw && Number(tx.usdAmount || 0) > 0 && (
                        <p className="text-[10px] font-bold text-slate-500 tabular-nums">
                          ${Number(tx.usdAmount).toFixed(2)}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
