import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  XCircle,
  Copy,
  Check,
  Search,
  Settings,
  Wallet,
  Play,
  ShieldCheck,
  Clock,
  Save,
  RefreshCw,
} from 'lucide-react';
import { AppConfig, Transaction, User, getEffectiveBalance } from '../../types';
import { saveAppConfig } from '../../lib/config';
import { sortTransactionsNewestFirst } from '../../lib/transactionUtils';
import {
  COMPANY_AD_COMMISSION_RATE,
  DEFAULT_GROSS_REWARD_BDT,
  resolveAdWithdrawSettings,
} from '../../config/admob';

interface AdminAdEarnSectionProps {
  adminTab: string;
  setViewingGrid: (viewing: boolean) => void;
  users: User[];
  transactions: Transaction[];
  appConfig: AppConfig;
  onChangeConfig?: (newConfig: AppConfig) => void;
  handleApproveTransaction: (tx: Transaction) => Promise<void>;
  handleRejectTransaction: (tx: Transaction, reason?: string) => Promise<void>;
  requestAlert?: (title: string, msg: string) => void;
  isMasterAdmin?: boolean;
}

export default function AdminAdEarnSection({
  adminTab,
  setViewingGrid,
  users,
  transactions,
  appConfig,
  onChangeConfig,
  handleApproveTransaction,
  handleRejectTransaction,
  requestAlert = (title, msg) => alert(`${title}: ${msg}`),
  isMasterAdmin = true,
}: AdminAdEarnSectionProps) {
  const [subTab, setSubTab] = useState<'withdrawals' | 'settings'>('withdrawals');
  const [statusFilter, setStatusFilter] = useState<'pending' | 'success' | 'rejected' | 'all'>('pending');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [processingTxId, setProcessingTxId] = useState<string | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);

  // Settings form state
  const currentSettings = appConfig?.admobConfig || {};
  const withdrawDefaults = resolveAdWithdrawSettings(currentSettings);
  const [enabled, setEnabled] = useState<boolean>(currentSettings.enabled !== false);
  const [grossRewardPerAd, setGrossRewardPerAd] = useState<string>(
    String(currentSettings.grossRewardPerAd ?? DEFAULT_GROSS_REWARD_BDT)
  );
  const [commissionPct, setCommissionPct] = useState<string>(
    String(Math.round((Number(currentSettings.companyCommissionRate ?? COMPANY_AD_COMMISSION_RATE)) * 100))
  );
  const [usdToBdtRate, setUsdToBdtRate] = useState<string>(
    String(withdrawDefaults.usdToBdtRate)
  );
  const [minWithdrawUsd, setMinWithdrawUsd] = useState<string>(
    String(withdrawDefaults.minWithdrawUsd)
  );

  const userById = useMemo(() => {
    const map = new Map<string, User>();
    users.forEach((u) => {
      if (u.uid) map.set(u.uid, u);
      if (u.id) map.set(u.id, u);
      if (u.memberId) map.set(u.memberId, u);
    });
    return map;
  }, [users]);

  const adWithdrawTransactions = useMemo(() => {
    const list = transactions.filter(
      (tx) => tx?.category === 'ad_earn_withdraw' || (tx?.type === 'withdraw' && (tx.typeLabel || '').includes('অ্যাড ইনকাম'))
    );
    return sortTransactionsNewestFirst(list);
  }, [transactions]);

  const stats = useMemo(() => {
    const pendingList = adWithdrawTransactions.filter((t) => String(t.status || '').toLowerCase() === 'pending');
    const approvedList = adWithdrawTransactions.filter((t) => {
      const s = String(t.status || '').toLowerCase();
      return s === 'success' || s === 'approved' || s === 'completed';
    });
    const totalPendingBdt = pendingList.reduce((s, t) => s + (Number(t.amount) || 0), 0);
    const totalApprovedBdt = approvedList.reduce((s, t) => s + (Number(t.amount) || 0), 0);
    const totalUserEarned = users.reduce((s, u) => s + (Number(u.adEarnTotal) || 0), 0);
    const totalCompanyComm = users.reduce((s, u) => s + (Number(u.adEarnCompanyCommissionTotal) || 0), 0);
    const totalWatches = users.reduce((s, u) => s + (Number(u.adEarnCount) || 0), 0);

    return {
      pendingCount: pendingList.length,
      totalPendingBdt,
      approvedCount: approvedList.length,
      totalApprovedBdt,
      totalUserEarned,
      totalCompanyComm,
      totalWatches,
    };
  }, [adWithdrawTransactions, users]);

  const filteredRequests = useMemo(() => {
    return adWithdrawTransactions.filter((tx) => {
      const s = String(tx.status || 'pending').toLowerCase();
      const normStatus =
        s === 'success' || s === 'approved' || s === 'completed'
          ? 'success'
          : s === 'rejected' || s === 'failed' || s === 'cancelled'
          ? 'rejected'
          : 'pending';

      if (statusFilter !== 'all' && normStatus !== statusFilter) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const name = String(tx.userName || '').toLowerCase();
        const phone = String(tx.accountNumber || tx.mfsNumber || tx.userPhone || '').toLowerCase();
        const memberId = String(tx.memberId || '').toLowerCase();
        const method = String(tx.paymentMethod || tx.mfsMethod || '').toLowerCase();
        if (!name.includes(q) && !phone.includes(q) && !memberId.includes(q) && !method.includes(q)) {
          return false;
        }
      }

      return true;
    });
  }, [adWithdrawTransactions, statusFilter, searchQuery]);

  if (adminTab !== 'ad_earn_admin') return null;

  const handleCopyNumber = (num: string, id: string) => {
    if (!num) return;
    navigator.clipboard?.writeText(num).catch(() => null);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleSaveAdmobConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isMasterAdmin) {
      requestAlert('অনুমতি নেই', 'শুধুমাত্র মেইন এডমিন সেটিংস পরিবর্তন করতে পারবেন।');
      return;
    }

    const parsedGross = Math.max(0.1, Math.min(50, Number(grossRewardPerAd) || DEFAULT_GROSS_REWARD_BDT));
    const parsedCommRate = Math.max(0, Math.min(0.95, (Number(commissionPct) || 20) / 100));
    const parsedRate = Math.max(50, Math.min(500, Number(usdToBdtRate) || 120));
    const parsedMinUsd = Math.max(1, Math.min(100, Number(minWithdrawUsd) || 1));

    setSavingConfig(true);
    try {
      const nextConfig: AppConfig = {
        ...appConfig,
        admobConfig: {
          ...(appConfig?.admobConfig || {}),
          enabled,
          grossRewardPerAd: Math.round(parsedGross * 100) / 100,
          companyCommissionRate: Math.round(parsedCommRate * 100) / 100,
          usdToBdtRate: Math.round(parsedRate * 100) / 100,
          minWithdrawUsd: Math.round(parsedMinUsd * 100) / 100,
          interstitialDailyCap: Number(appConfig?.admobConfig?.interstitialDailyCap ?? 3) || 3,
        },
      };
      await saveAppConfig(nextConfig);
      if (onChangeConfig) onChangeConfig(nextConfig);
      requestAlert('সংরক্ষিত', 'অ্যাড দেখে ইনকাম ও উইথড্র রেট সেটিংস সফলভাবে সেভ হয়েছে।');
    } catch (err: any) {
      requestAlert('ত্রুটি', err?.message || 'সেটিংস সেভ করা যায়নি।');
    } finally {
      setSavingConfig(false);
    }
  };

  const onApprove = async (tx: Transaction) => {
    const txKey = tx.id || tx.transactionId || '';
    setProcessingTxId(txKey);
    try {
      await handleApproveTransaction(tx);
    } finally {
      setProcessingTxId(null);
    }
  };

  const onReject = async (tx: Transaction) => {
    const txKey = tx.id || tx.transactionId || '';
    setProcessingTxId(txKey);
    try {
      await handleRejectTransaction(tx);
    } finally {
      setProcessingTxId(null);
    }
  };

  return (
    <div className="space-y-4 pb-12 text-left">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setViewingGrid(true)}
            className="w-10 h-10 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[#00843D] flex items-center justify-center cursor-pointer active:scale-95 transition shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-black text-slate-900 truncate">
              অ্যাড দেখে ইনকাম ও উইথড্র এডমিন (AdMob)
            </h2>
            <p className="text-xs font-medium text-slate-500 truncate">
              ইউজার উইথড্র আবেদন যাচাই, বিকাশ/নগদ/রকেট পেমেন্ট অ্যাপ্রুভাল ও কমিশন রেট
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('withdrawals')}
            className={`px-3.5 py-2 rounded-xl text-xs font-black transition cursor-pointer flex items-center gap-1.5 ${
              subTab === 'withdrawals'
                ? 'bg-[#00843D] text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Wallet className="w-4 h-4" />
            <span>উইথড্র আবেদন ({stats.pendingCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('settings')}
            className={`px-3.5 py-2 rounded-xl text-xs font-black transition cursor-pointer flex items-center gap-1.5 ${
              subTab === 'settings'
                ? 'bg-[#00843D] text-white shadow-xs'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Settings className="w-4 h-4" />
            <span>রেট ও সেটিংস</span>
          </button>
        </div>
      </div>

      {/* Live Summary KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="bg-white border border-amber-200 rounded-2xl p-3.5">
          <p className="text-[11px] font-bold text-amber-800">পেন্ডিং উইথড্র আবেদন</p>
          <p className="text-lg font-black text-slate-900 mt-1 tabular-nums">
            {stats.pendingCount} টি
          </p>
          <p className="text-[11px] font-bold text-amber-700 tabular-nums">
            মোট ৳{stats.totalPendingBdt.toFixed(2)}
          </p>
        </div>

        <div className="bg-white border border-emerald-200 rounded-2xl p-3.5">
          <p className="text-[11px] font-bold text-[#00843D]">অনুমোদিত পেমেন্ট</p>
          <p className="text-lg font-black text-slate-900 mt-1 tabular-nums">
            ৳{stats.totalApprovedBdt.toFixed(2)}
          </p>
          <p className="text-[11px] font-bold text-emerald-700 tabular-nums">
            {stats.approvedCount} টি সম্পন্ন
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-3.5">
          <p className="text-[11px] font-bold text-slate-600">মোট ইউজার অ্যাড আয় (৮০%)</p>
          <p className="text-lg font-black text-slate-900 mt-1 tabular-nums">
            ৳{stats.totalUserEarned.toFixed(2)}
          </p>
          <p className="text-[11px] font-bold text-slate-500 tabular-nums">
            মোট {stats.totalWatches} বার দেখা হয়েছে
          </p>
        </div>

        <div className="bg-white border border-indigo-200 rounded-2xl p-3.5">
          <p className="text-[11px] font-bold text-indigo-800">কোম্পানি কমিশন (২০%)</p>
          <p className="text-lg font-black text-indigo-950 mt-1 tabular-nums">
            ৳{stats.totalCompanyComm.toFixed(2)}
          </p>
          <p className="text-[11px] font-bold text-indigo-600 tabular-nums">
            অ্যাডমিন রেভিনিউ
          </p>
        </div>
      </div>

      {subTab === 'settings' ? (
        <form
          onSubmit={handleSaveAdmobConfig}
          className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 max-w-2xl"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-black text-slate-900">
                অ্যাড দেখে ইনকাম ও উইথড্র সেটিংস
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                পরিবর্তন সেভ করলে সাথে সাথে মেম্বারদের অ্যাপে আপডেট হবে।
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEnabled(!enabled)}
              className={`px-3.5 py-2 rounded-xl text-xs font-black cursor-pointer transition ${
                enabled
                  ? 'bg-emerald-100 text-[#00843D] border border-emerald-300'
                  : 'bg-rose-100 text-rose-700 border border-rose-300'
              }`}
            >
              {enabled ? 'সার্ভিস চালু আছে' : 'সার্ভিস বন্ধ আছে'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-black text-slate-800">
                প্রতি অ্যাডে মোট রিওয়ার্ড (৳ টাকা)
              </span>
              <input
                type="number"
                step="0.05"
                min="0.1"
                max="50"
                value={grossRewardPerAd}
                onChange={(e) => setGrossRewardPerAd(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-black text-slate-900 focus:border-[#00843D] focus:outline-none tabular-nums"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-black text-slate-800">
                কোম্পানি কমিশন (%)
              </span>
              <input
                type="number"
                step="1"
                min="0"
                max="95"
                value={commissionPct}
                onChange={(e) => setCommissionPct(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-black text-slate-900 focus:border-[#00843D] focus:outline-none tabular-nums"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-black text-slate-800">
                ১ ডলার ($) সমান কত টাকা (BDT রেট)
              </span>
              <input
                type="number"
                step="1"
                min="50"
                max="500"
                value={usdToBdtRate}
                onChange={(e) => setUsdToBdtRate(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-black text-slate-900 focus:border-[#00843D] focus:outline-none tabular-nums"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-black text-slate-800">
                সর্বনিম্ন উইথড্র ($)
              </span>
              <input
                type="number"
                step="0.5"
                min="1"
                max="100"
                value={minWithdrawUsd}
                onChange={(e) => setMinWithdrawUsd(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-black text-slate-900 focus:border-[#00843D] focus:outline-none tabular-nums"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={savingConfig}
            className="px-5 py-3 rounded-xl bg-[#00843D] hover:bg-[#006d32] text-white text-xs font-black flex items-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {savingConfig ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>{savingConfig ? 'সেভ হচ্ছে...' : 'সেটিংস সংরক্ষণ করুন'}</span>
          </button>
        </form>
      ) : (
        /* Withdrawal Requests Queue */
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { key: 'pending', label: `পেন্ডিং (${stats.pendingCount})` },
                  { key: 'success', label: `অ্যাপ্রুভড (${stats.approvedCount})` },
                  { key: 'rejected', label: 'বাতিল' },
                  { key: 'all', label: `সব (${adWithdrawTransactions.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setStatusFilter(tab.key)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-black transition cursor-pointer ${
                    statusFilter === tab.key
                      ? 'bg-[#00843D] text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative flex-1 min-w-[210px] max-w-xs">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="নাম, আইডি, বিকাশ/নগদ নম্বর..."
                className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:bg-white focus:border-[#00843D] focus:outline-none"
              />
            </div>
          </div>

          {filteredRequests.length === 0 ? (
            <div className="text-center py-10 text-slate-500 text-xs font-bold">
              এই ফিল্টারে কোনো অ্যাড ইনকাম উইথড্র আবেদন পাওয়া যায়নি।
            </div>
          ) : (
            <div className="space-y-3">
              {filteredRequests.map((tx) => {
                const txKey = tx.id || tx.transactionId || '';
                const member = userById.get(tx.userId) || userById.get(tx.memberId);
                const mfsNum = String(tx.accountNumber || tx.mfsNumber || tx.phoneNumber || tx.phone || '');
                const mfsLabel = String(tx.paymentMethod || tx.mfsMethod || 'MFS');
                const usdAmt = Number(tx.usdAmount || 0);
                const bdtAmt = Number(tx.amount || 0);
                const statusLower = String(tx.status || 'pending').toLowerCase();
                const isPending = statusLower === 'pending';
                const isApproved = statusLower === 'success' || statusLower === 'approved' || statusLower === 'completed';

                const isBkash = mfsLabel.toLowerCase().includes('bkash');
                const isNagad = mfsLabel.toLowerCase().includes('nagad');

                return (
                  <div
                    key={txKey}
                    className="border border-slate-200 rounded-2xl p-4 space-y-3 hover:border-emerald-300 transition"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="text-sm font-black text-slate-900">
                            {tx.userName || member?.name || 'সদস্য'}
                          </h4>
                          <span className="text-[11px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-lg tabular-nums">
                            ID: {tx.memberId || member?.memberId || 'N/A'}
                          </span>
                          <span
                            className={`text-[11px] font-black px-2 py-0.5 rounded-lg ${
                              isBkash
                                ? 'bg-pink-50 text-pink-700 border border-pink-200'
                                : isNagad
                                ? 'bg-orange-50 text-orange-700 border border-orange-200'
                                : 'bg-purple-50 text-purple-700 border border-purple-200'
                            }`}
                          >
                            {mfsLabel}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 flex-wrap text-xs">
                          <span className="font-black text-slate-800 tabular-nums">
                            প্রাপকের নম্বর: {mfsNum || 'N/A'}
                          </span>
                          {mfsNum && (
                            <button
                              type="button"
                              onClick={() => handleCopyNumber(mfsNum, txKey)}
                              className="px-2 py-0.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[#00843D] text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
                            >
                              {copiedId === txKey ? (
                                <>
                                  <Check className="w-3 h-3" /> কপি হয়েছে
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" /> নম্বর কপি করুন
                                </>
                              )}
                            </button>
                          )}
                        </div>

                        <p className="text-[11px] text-slate-500 font-medium tabular-nums">
                          রসিদ: {tx.receiptNo || txKey} •{' '}
                          {tx.createdAt ? new Date(tx.createdAt).toLocaleString('bn-BD') : ''}
                        </p>
                      </div>

                      <div className="text-right shrink-0">
                        <p className="text-lg font-black text-[#00843D] tabular-nums">
                          ৳{bdtAmt.toFixed(2)}
                        </p>
                        {usdAmt > 0 && (
                          <p className="text-xs font-black text-slate-600 tabular-nums">
                            ${usdAmt.toFixed(2)} USD
                          </p>
                        )}
                        <span
                          className={`mt-1 inline-flex items-center gap-1 text-[10.5px] font-black px-2 py-0.5 rounded-lg ${
                            isApproved
                              ? 'bg-emerald-50 text-emerald-700'
                              : isPending
                              ? 'bg-amber-50 text-amber-800'
                              : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {isApproved ? (
                            <>
                              <CheckCircle2 className="w-3 h-3" /> অনুমোদিত
                            </>
                          ) : isPending ? (
                            <>
                              <Clock className="w-3 h-3" /> পেন্ডিং
                            </>
                          ) : (
                            <>
                              <XCircle className="w-3 h-3" /> বাতিল
                            </>
                          )}
                        </span>
                      </div>
                    </div>

                    {/* Verification Details: Member's Genuine Ad Earnings */}
                    <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-1.5 font-bold text-slate-700">
                        <ShieldCheck className="w-4 h-4 text-[#00843D]" />
                        <span>সদস্য অ্যাড ভেরিফিকেশন:</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 font-bold text-slate-700 tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Play className="w-3 h-3 text-[#00843D]" /> অ্যাড দেখা: {Number(member?.adEarnCount || 0)}টি
                        </span>
                        <span>মোট অ্যাড আয়: ৳{Number(member?.adEarnTotal || 0).toFixed(2)}</span>
                        <span>মোট উইথড্র: ৳{Number(member?.adEarnWithdrawnTotal || 0).toFixed(2)}</span>
                        <span>বর্তমান ওয়ালেট: ৳{member ? getEffectiveBalance(member).toFixed(2) : '0.00'}</span>
                      </div>
                    </div>

                    {tx.rejectReason && !isPending && !isApproved && (
                      <p className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
                        বাতিলের কারণ: {tx.rejectReason}
                      </p>
                    )}

                    {/* Action Buttons for Pending Requests */}
                    {isPending && (
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          disabled={processingTxId === txKey}
                          onClick={() => onReject(tx)}
                          className="min-h-[42px] px-4 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="w-4 h-4" />
                          <span>বাতিল ও রিফান্ড</span>
                        </button>
                        <button
                          type="button"
                          disabled={processingTxId === txKey}
                          onClick={() => onApprove(tx)}
                          className="min-h-[42px] px-4 py-2 rounded-xl bg-[#00843D] hover:bg-[#006d32] text-white text-xs font-black flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>টাকা পাঠিয়ে অ্যাপ্রুভ করুন</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
