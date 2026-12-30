import React, { Component, useState, useEffect } from 'react';
import {
  doc,
  runTransaction,
  addDoc,
  collection
} from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { getEffectiveBalance } from '../../lib/walletLedger';
import { apiUrl } from '../../config/api';
import { getAdminAuthHeaders } from '../../lib/adminAccessControl';
import { sanitizeLocationText } from '../../lib/deviceSecurity';
import {
  SAMITY_MONTHS,
  SAMITY_YEARS,
  SAMITY_QUARTERLY_MONTHS,
  SamityExtraInvestEntry,
  SamityProjectProfitLossEntry,
  normalizePaidMonthsArray,
  User
} from '../../types';
import {
  getMemberSamitySummary,
  adminDeductSamityFineWithNotice,
  adminSetMemberDueFineWithNotice,
  adminSendSamityFineNotice,
  getUserMonthlyInstallmentRate,
  getPaidMonthAmountForUser,
  getMemberTotalExtraInvestments,
  getSamityProfitLossSummary,
  adminSetMemberYearlySavingsRate,
  adminSaveMemberProjectProfitLoss,
  isYearMonthlyRateLockedByMember
} from '../../lib/samitySavingsEngine';
import {
  Trash2,
  Smartphone,
  Save,
  ShieldCheck,
  User as UserIcon,
  X,
  Wallet,
  MapPin,
  Copy,
  AlertCircle,
  ExternalLink,
  RefreshCw,
  Send,
  Pencil,
  Check,
  KeyRound,
  Bell,
  Users,
  Calendar,
  CreditCard,
  History,
  TrendingUp,
  TrendingDown,
  Lock,
  LineChart,
  Plus,
  Eye,
  EyeOff
} from 'lucide-react';

export const copyTextToClipboard = (text: string, label: string = 'নম্বর') => {
  if (!text) return;
  const cleanText = String(text).trim();
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(cleanText).catch(() => {
      fallbackCopyText(cleanText);
    });
  } else {
    fallbackCopyText(cleanText);
  }
  void label;
};

const fallbackCopyText = (text: string) => {
  try {
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.style.position = 'fixed';
    textArea.style.left = '-999999px';
    textArea.style.top = '-999999px';
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    document.execCommand('copy');
    textArea.remove();
  } catch (err) {
    console.warn('Clipboard copy failed:', err);
  }
};

/**
 * Bulletproof date and time formatter
 */
export const formatSafeDateTime = (val: any): string => {
  try {
    if (!val) return 'N/A';
    let d: Date | null = null;
    if (val instanceof Date) {
      d = val;
    } else if (typeof val === 'object') {
      if (typeof val.toDate === 'function') {
        d = val.toDate();
      } else if (typeof val.seconds === 'number') {
        d = new Date(val.seconds * 1000);
      } else if (typeof val._seconds === 'number') {
        d = new Date(val._seconds * 1000);
      }
    } else if (typeof val === 'number') {
      d = new Date(val);
    } else if (typeof val === 'string') {
      const parsed = new Date(val);
      if (!isNaN(parsed.getTime())) {
        d = parsed;
      }
    }

    if (!d || isNaN(d.getTime())) return 'N/A';

    return d.toLocaleString('bn-BD', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      hour12: true
    });
  } catch (err) {
    return 'N/A';
  }
};

export const safePrimitiveString = (val: any, fallback: string = ''): string => {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (typeof val === 'object') {
    if (typeof val.toDate === 'function') {
      try { return val.toDate().toLocaleString('bn-BD'); } catch (e) { return fallback; }
    }
    if (typeof val.seconds === 'number') {
      try { return new Date(val.seconds * 1000).toLocaleString('bn-BD'); } catch (e) { return fallback; }
    }
    try {
      return JSON.stringify(val);
    } catch (e) {
      return fallback;
    }
  }
  return fallback;
};

export const safePrimitiveNumber = (val: any, fallback: number = 0): number => {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  return isNaN(n) ? fallback : n;
};

interface ErrorBoundaryProps {
  children: React.ReactNode;
  onClose: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: any;
}

class AdminUserEditErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public props: ErrorBoundaryProps;
  public state: ErrorBoundaryState = { hasError: false, error: null };

  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.props = props;
  }

  static getDerivedStateFromError(error: any): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: any, errorInfo: any) {
    console.error('AdminUserEditModal Error Boundary caught an exception:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-rose-500/50 rounded-2xl p-6 max-w-md w-full text-white shadow-2xl space-y-4 text-center">
            <div className="w-14 h-14 mx-auto rounded-full bg-rose-500/20 text-rose-400 flex items-center justify-center border border-rose-500/40">
              <AlertCircle className="w-8 h-8" />
            </div>
            <h3 className="text-base font-bold text-rose-300">সদস্যের তথ্য প্রদর্শনে সাময়িক ত্রুটি</h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              সদস্যের কোনো ফিল্ডে অসংলগ্ন ডাটা থাকার কারণে রেন্ডারিং ব্যাহত হয়েছিল। সিস্টেম স্বয়ংক্রিয়ভাবে স্ক্রিন সাদা হওয়া প্রতিরোধ করেছে।
            </p>
            <div className="p-2.5 bg-slate-950 rounded-lg text-[10px] font-mono text-rose-400/90 text-left overflow-x-auto max-h-24">
              {String(this.state.error?.message || this.state.error || 'Unknown Rendering Issue')}
            </div>
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, error: null })}
                className="flex-1 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl transition cursor-pointer flex items-center justify-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>পুনরায় লোড করুন</span>
              </button>
              <button
                type="button"
                onClick={this.props.onClose}
                className="flex-1 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl transition cursor-pointer"
              >
                বন্ধ করুন
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const QUICK_AMOUNTS = [50, 100, 200, 500, 1000];

const QUICK_REASON_PRESETS: Record<'bonus' | 'cashback' | 'deduct' | 'notice', string[]> = {
  bonus: ['বিশেষ বোনাস প্রদান', 'সমিতি লভ্যাংশ বোনাস', 'রেফারেল বোনাস', 'উৎসব বোনাস'],
  cashback: ['রিচার্জ ক্যাশব্যাক (২%)', 'টেলিকম অফার ক্যাশব্যাক', 'লেনদেন ক্যাশব্যাক'],
  deduct: ['সার্ভিস চার্জ কর্তন', 'ভুল লেনদেন সমন্বয়', 'কিস্তি বিলম্ব চার্জ', 'অ্যাডমিন চার্জ কর্তন'],
  notice: ['কিস্তি পরিশোধের অনুরোধ', 'প্রোফাইল ও কেওয়াইসি আপডেট করুন', 'জরুরি সতর্কবার্তা', 'অ্যাকাউন্ট ভেরিফিকেশন নোটিশ']
};

function AdminUserEditModalContent(props: any) {
  const {
    editingUser,
    setEditingUser,
    isSuperAdmin,
    editUserName,
    editUserMemberId,
    isSavingUser,
    handleSaveEditUser,
    setEditUserName,
    setEditUserMemberId,
    editUserPhone,
    setEditUserPhone,
    editEmail,
    setEditEmail,
    handleReleaseAccountDeviceAndLogout,
    setEditBalance,
    setEditTelecomBalance,
    setEditSuperShopBalance,
    setEditSavings,
    setEditDueLoan,
    editBalance,
    editTelecomBalance,
    editSavings,
    editDueLoan,
    editPin,
    setEditPin,
    editIsAppLocked,
    editAppLockCode,
    setEditAppLockCode,
    setEditIsAppLocked,
    handleAdminInstantUnlockUser,
    editUserStatus,
    setEditUserStatus,
    editRole,
    setEditRole,
    editMonthlySavingsTarget,
    setEditMonthlySavingsTarget,
    editSamitySchemeActive,
    setEditSamitySchemeActive,
    setEditSubAdminPermissions,
    editSubAdminPermissions,
    setEditSamityStatus,
    editFineEnabled,
    setEditFineEnabled,
    editCurrentDeviceId,
    setEditCurrentDeviceId,
    setEditDeviceChangeRequested,
    editDeviceLockBypassed,
    setEditDeviceLockBypassed,
    editFatherName,
    setEditFatherName,
    editMotherName,
    setEditMotherName,
    editNid,
    setEditNid,
    editDob,
    setEditDob,
    editOccupation,
    setEditOccupation,
    editAlternatePhone,
    setEditAlternatePhone,
    editDivision,
    setEditDivision,
    editDistrict,
    setEditDistrict,
    editThana,
    setEditThana,
    editPostOffice,
    setEditPostOffice,
    editFullAddress,
    setEditFullAddress,
    setEditHasSetProfile,
    editHasSetProfile,
    editNomineeName,
    setEditNomineeName,
    editNomineeRelation,
    setEditNomineeRelation,
    editNomineePhone,
    setEditNomineePhone,
    hasRationCard,
    editRationEnabled,
    setEditRationEnabled,
    editRationName,
    setEditRationName,
    editRationPhone,
    setEditRationPhone,
    editRationVillage,
    setEditRationVillage,
    editRationUpazila,
    setEditRationUpazila,
    editRationDistrict,
    setEditRationDistrict,
    editRationCardNo,
    setEditRationCardNo,
    editRationSecurityCode,
    setEditRationSecurityCode,
    editRationIssueDate,
    setEditRationIssueDate,
    editRationExpiryDate,
    setEditRationExpiryDate,
    editSamityPaidMonths,
    editSamityPaidMonthAmounts = {},
    setEditSamityPaidMonthAmounts,
    editYearlySavingsTargets = {},
    setEditYearlySavingsTargets,
    editYearlySavingsLocked = {},
    setEditYearlySavingsLocked,
    editSamityExtraInvestments = [],
    setEditSamityExtraInvestments,
    editTrackerSelectedYear,
    setEditTrackerSelectedYear,
    setEditSamityPaidMonths,
    editMemberCategory,
    setEditMemberCategory,
    editNominees,
    setEditNominees,
    editSamityAutoSavingsActive,
    setEditSamityAutoSavingsActive,
    editSamitySwitchStatus,
    setEditSamitySwitchStatus,
    transactions,
    handleAdminDeleteTransaction,
    appConfig,
    currentUser,
    requestConfirm
  } = props;

  // Instant Wallet Action & Private Notice Panel State
  const [quickMode, setQuickMode] = useState<'bonus' | 'cashback' | 'deduct' | 'notice'>('deduct');
  const [quickWallet, setQuickWallet] = useState<'main' | 'recharge'>('main');
  const [quickAmount, setQuickAmount] = useState<string>('');
  const [quickTitle, setQuickTitle] = useState<string>('');
  const [quickMessage, setQuickMessage] = useState<string>('');
  const [isSendingQuickAction, setIsSendingQuickAction] = useState<boolean>(false);
  const [quickFeedback, setQuickFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Unified Nominee State (Add & Inline Edit)
  const [adminNomName, setAdminNomName] = useState('');
  const [adminNomRel, setAdminNomRel] = useState('');
  const [adminNomPhone, setAdminNomPhone] = useState('');
  const [adminNomNid, setAdminNomNid] = useState('');
  const [editingNomIdx, setEditingNomIdx] = useState<number | null>(null);
  const [editNomDraft, setEditNomDraft] = useState({ name: '', relation: '', phone: '', nid: '' });

  // Samity Late Fine direct admin control state
  const [profileFineAmountInput, setProfileFineAmountInput] = useState<string>('');
  const [profileFineReasonInput, setProfileFineReasonInput] = useState<string>('');
  const [isProcessingProfileFine, setIsProcessingProfileFine] = useState<boolean>(false);
  const [profileFineFeedback, setProfileFineFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Inline tracker & clipboard feedback (no disruptive browser alerts)
  const [trackerToast, setTrackerToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedBadge, setCopiedBadge] = useState<string>('');
  const [serverSecurityInfo, setServerSecurityInfo] = useState<any>(null);
  const [revokingDeviceKey, setRevokingDeviceKey] = useState<string>('');
  const [deviceActionFeedback, setDeviceActionFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [memberLoginOverride, setMemberLoginOverride] = useState<'default' | 'otp' | 'password' | 'both'>('default');
  const [memberNewPassword, setMemberNewPassword] = useState('');
  const [showMemberNewPassword, setShowMemberNewPassword] = useState(false);
  const [memberLoginPolicySaving, setMemberLoginPolicySaving] = useState(false);
  const [memberLoginPolicyFeedback, setMemberLoginPolicyFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Admin 4-Slot Extra Invest Control Panel State (Directly below Kisti in Member Profile)
  const [activeExtraSlotId, setActiveExtraSlotId] = useState<string | null>(null);
  const [extraSlotCustomMonth, setExtraSlotCustomMonth] = useState<string>('');
  const [extraSlotSector, setExtraSlotSector] = useState<string>('');
  const [extraSlotDetails, setExtraSlotDetails] = useState<string>('');
  const [extraSlotAmount, setExtraSlotAmount] = useState<string>('');
  const [extraSlotDate, setExtraSlotDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [extraSlotStatus, setExtraSlotStatus] = useState<'unpaid' | 'paid'>('unpaid');
  const [extraSlotSaving, setExtraSlotSaving] = useState<boolean>(false);
  const [extraSlotToast, setExtraSlotToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Admin Per-Year Installment Rate Override State
  const [yearlyRateEditInput, setYearlyRateEditInput] = useState<string>('');
  const [yearlyRateEditReason, setYearlyRateEditReason] = useState<string>('');
  const [yearlyRateKeepLocked, setYearlyRateKeepLocked] = useState<boolean>(true);
  const [yearlyRateSaving, setYearlyRateSaving] = useState<boolean>(false);
  const [yearlyRateFeedback, setYearlyRateFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Admin Project-Wise Profit / Loss CRUD State
  const [plEditingId, setPlEditingId] = useState<string | null>(null);
  const [plProjectName, setPlProjectName] = useState<string>('');
  const [plType, setPlType] = useState<'profit' | 'loss'>('profit');
  const [plAmount, setPlAmount] = useState<string>('');
  const [plYear, setPlYear] = useState<number>(Math.min(2050, Math.max(2026, new Date().getFullYear())));
  const [plDate, setPlDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [plNote, setPlNote] = useState<string>('');
  const [plSaving, setPlSaving] = useState<boolean>(false);
  const [plFeedback, setPlFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!editingUser) return;
    const sum = getMemberSamitySummary(editingUser, appConfig, editTrackerSelectedYear || 2026);
    setProfileFineAmountInput(sum.totalDueFine > 0 ? String(sum.totalDueFine) : '');
    setProfileFineReasonInput(editingUser.samityDueFineReason || '');
    setProfileFineFeedback(null);
    setQuickFeedback(null);
    setTrackerToast(null);
    setEditingNomIdx(null);
    setActiveExtraSlotId(null);
    setExtraSlotToast(null);
    setYearlyRateFeedback(null);
    setPlFeedback(null);
  }, [editingUser?.uid, editingUser?.samityDueFine, editingUser?.totalSamityFinePaid]);

  useEffect(() => {
    if (!editingUser) return;
    const activeYr = editTrackerSelectedYear || Math.min(2050, Math.max(2026, new Date().getFullYear()));
    const livePreviewUser: User = {
      ...editingUser,
      monthlySavingsTarget: safePrimitiveNumber(editMonthlySavingsTarget, Number(editingUser.monthlySavingsTarget) || 0),
      memberCategory: editMemberCategory || editingUser.memberCategory,
      yearlySavingsTargets: editYearlySavingsTargets || editingUser.yearlySavingsTargets,
      yearlySavingsLocked: editYearlySavingsLocked || editingUser.yearlySavingsLocked
    };
    setYearlyRateEditInput(String(getUserMonthlyInstallmentRate(livePreviewUser, activeYr)));
    setYearlyRateKeepLocked(isYearMonthlyRateLockedByMember(livePreviewUser, activeYr));
    setYearlyRateFeedback(null);
  }, [editingUser?.uid, editTrackerSelectedYear]);

  // Fetch authoritative server-side device & GPS login security record (Admin Only)
  useEffect(() => {
    const uidToLoad = editingUser?.uid || editingUser?.id || '';
    if (!uidToLoad) {
      setServerSecurityInfo(null);
      return;
    }
    let cancelled = false;
    setServerSecurityInfo(null);
    fetch(apiUrl(`/api/admin/member-security/${encodeURIComponent(uidToLoad)}`), {
      headers: { ...getAdminAuthHeaders() }
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.success && data?.security) {
          setServerSecurityInfo(data.security);
          const ov = String(data.security.loginMethodOverride || 'default').toLowerCase();
          setMemberLoginOverride(
            ov === 'otp' || ov === 'password' || ov === 'both' ? ov : 'default'
          );
          setMemberNewPassword('');
          setMemberLoginPolicyFeedback(null);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [editingUser?.uid, editingUser?.activeSessionToken, editingUser?.activeSessionCount]);

  if (!editingUser) return null;

  const targetUserId = editingUser.uid || editingUser.id || (editingUser as any).docId || '';
  const targetPhone = editUserPhone || editingUser.phone || '';
  const targetMemberId = editUserMemberId || editingUser.memberId || '';

  const showCopyFeedback = (text: string, label: string) => {
    if (!text) return;
    copyTextToClipboard(text, label);
    setCopiedBadge(`${label} কপি হয়েছে`);
    setTimeout(() => setCopiedBadge(''), 2000);
  };

  const handleAdminRevokeSingleDevice = async (device: any) => {
    if (!targetUserId || !device) return;
    const key = String(device.sessionId || device.deviceId || '');
    if (!key) return;
    setRevokingDeviceKey(key);
    setDeviceActionFeedback(null);
    try {
      const resp = await fetch(apiUrl('/api/admin/revoke-user-device'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAdminAuthHeaders()
        },
        body: JSON.stringify({
          userId: targetUserId,
          sessionId: device.sessionId || '',
          deviceId: device.deviceId || ''
        })
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data?.success) {
        setDeviceActionFeedback({
          type: 'err',
          text: data?.error || 'ডিভাইস লগআউট করতে সমস্যা হয়েছে।'
        });
        return;
      }
      const remaining = Array.isArray(data.activeSessions) ? data.activeSessions : [];
      const nextCount = typeof data.activeDeviceCount === 'number' ? data.activeDeviceCount : remaining.length;
      setServerSecurityInfo((prev: any) =>
        prev
          ? {
              ...prev,
              activeSessions: remaining,
              activeDeviceCount: nextCount
            }
          : prev
      );
      setDeviceActionFeedback({
        type: 'ok',
        text: `✅ "${safePrimitiveString(device.phoneModel || device.deviceName, 'ডিভাইস')}" থেকে লগআউট সম্পন্ন হয়েছে। (বাকি সক্রিয়: ${nextCount}/5)`
      });
    } catch {
      setDeviceActionFeedback({
        type: 'err',
        text: 'সার্ভারের সাথে সংযোগ ব্যর্থ হয়েছে।'
      });
    } finally {
      setRevokingDeviceKey('');
    }
  };

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  // Safe paid months list
  const safePaidMonths: string[] = Array.isArray(editSamityPaidMonths)
    ? editSamityPaidMonths
    : (editSamityPaidMonths && typeof editSamityPaidMonths === 'object'
      ? Object.keys(editSamityPaidMonths).filter(k => (editSamityPaidMonths as any)[k])
      : (typeof editSamityPaidMonths === 'string' ? [editSamityPaidMonths] : []));

  // Strictly UID-isolated transaction list for this specific member
  const getTxTime = (t: any): number => {
    if (!t) return 0;
    if (t.createdAt?.toDate && typeof t.createdAt.toDate === 'function') {
      try { return t.createdAt.toDate().getTime(); } catch (e) {}
    }
    if (typeof t.createdAt?.seconds === 'number') return t.createdAt.seconds * 1000;
    if (typeof t.timestamp === 'number') return t.timestamp;
    if (typeof t.createdAt === 'number') return t.createdAt;
    if (typeof t.createdAt === 'string') {
      const d = new Date(t.createdAt).getTime();
      return isNaN(d) ? 0 : d;
    }
    return 0;
  };

  const memberTxs = Array.isArray(transactions)
    ? transactions.filter((t: any) => {
        if (!t) return false;
        if (t.userId) {
          return t.userId === targetUserId || t.receiverUid === targetUserId;
        }
        // Legacy fallback only when transaction has no userId recorded
        const matchPhone = targetPhone && (t.userPhone === targetPhone || t.senderPhone === targetPhone || t.phone === targetPhone);
        const matchMemberId = targetMemberId && t.memberId === targetMemberId;
        return Boolean(matchPhone || matchMemberId);
      })
    : [];

  memberTxs.sort((a: any, b: any) => getTxTime(b) - getTxTime(a));
  const totalTxCount = memberTxs.length;
  const totalSuccessSum = memberTxs
    .filter((t: any) => t && (t.status === 'success' || t.status === 'approved' || t.status === 'completed'))
    .reduce((s: number, t: any) => s + (Number(t.amount) || 0), 0);

  const getYearPaidCount = (yr: number) => {
    return SAMITY_MONTHS.filter(m => {
      const yKey = `${yr}-${m.id}`;
      const yKeyAlt = `${yr}_${m.id}`;
      return safePaidMonths.includes(yKey) || safePaidMonths.includes(yKeyAlt) || (yr === 2026 && safePaidMonths.includes(m.id));
    }).length;
  };

  const curYearPaid = getYearPaidCount(editTrackerSelectedYear || 2026);

  // Extra Invest 4-Slot helpers for selected year
  const safeExtraList: SamityExtraInvestEntry[] = Array.isArray(editSamityExtraInvestments)
    ? editSamityExtraInvestments
    : [];

  const getAdminExtraSlotState = (yr: number, qId: string) => {
    const cleanQId = qId.toLowerCase().trim();
    const qKey = `${yr}-${cleanQId}`;
    const entry = safeExtraList.find((item) => {
      if (!item) return false;
      if (item.quarterKey === qKey) return true;
      const itemYr = Number(item.year) || Number(String(item.quarterKey || '').split('-')[0]) || 0;
      return itemYr === yr && String(item.quarterId || '').toLowerCase().trim() === cleanQId;
    });
    const qMonths = Array.isArray(editingUser?.samityQuarterlyPaidMonths) ? editingUser.samityQuarterlyPaidMonths : [];
    const qAmounts = (editingUser?.samityQuarterlyPaidAmounts || {}) as Record<string, number>;
    const qSectors = (editingUser?.samityQuarterlyPaidSectors || {}) as Record<string, string>;

    const isPaid = entry
      ? entry.status !== 'unpaid' && (Number(entry.amount) || 0) > 0
      : qMonths.includes(qKey);
    const legacyQAmount = Number(qAmounts[qKey]) || 0;
    const paidAmt = isPaid
      ? (Number(entry?.amount) || (legacyQAmount > 0 ? legacyQAmount : 10000))
      : 0;
    const assignedAmt = Number(entry?.assignedAmount) || 0;
    const customMonth = (entry?.customMonth || '').trim();
    const sector = (entry?.sector || qSectors[qKey] || '').trim();
    const details = (entry?.details || entry?.note || '').trim();
    const date = (entry?.date || '').trim();

    return {
      qKey,
      entry,
      isPaid,
      paidAmt,
      assignedAmt,
      displayAmt: isPaid ? paidAmt : assignedAmt,
      customMonth,
      sector,
      details,
      date
    };
  };

  const selectedYearExtraTotal = SAMITY_QUARTERLY_MONTHS.reduce((sum, q) => {
    const st = getAdminExtraSlotState(editTrackerSelectedYear || 2026, q.id);
    return sum + (st.isPaid ? st.paidAmt : 0);
  }, 0);

  const openExtraSlotEditor = (qId: string) => {
    const yr = editTrackerSelectedYear || 2026;
    const st = getAdminExtraSlotState(yr, qId);
    setActiveExtraSlotId(qId);
    setExtraSlotCustomMonth(st.customMonth);
    setExtraSlotSector(st.sector);
    setExtraSlotDetails(st.details);
    setExtraSlotAmount(st.displayAmt > 0 ? String(st.displayAmt) : '');
    setExtraSlotDate(st.date || '');
    setExtraSlotStatus(st.isPaid || !st.entry ? 'paid' : 'unpaid');
    setExtraSlotToast(null);
  };

  const handleSaveExtraSlotDirect = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeExtraSlotId || !targetUserId) return;

    const yr = editTrackerSelectedYear || 2026;
    const cleanQId = activeExtraSlotId.toLowerCase().trim();
    const qKey = `${yr}-${cleanQId}`;
    const slotDef = SAMITY_QUARTERLY_MONTHS.find((q) => q.id === cleanQId);
    const cleanMonth = extraSlotCustomMonth.trim();
    const cleanSector = extraSlotSector.trim() || 'প্রজেক্ট ইনভেস্ট';
    const cleanDetails = extraSlotDetails.trim();
    const cleanAmt = Math.max(0, Number(String(extraSlotAmount || '0').replace(/[^\d.]/g, '')) || 0);
    const cleanDate = extraSlotDate.trim() || new Date().toISOString().split('T')[0];

    if (extraSlotStatus === 'paid' && cleanAmt <= 0) {
      setExtraSlotToast({ type: 'err', text: '⚠️ পরিশোধিত (Paid) হিসেবে সেভ করতে টাকার পরিমাণ (৳) লিখুন।' });
      return;
    }

    setExtraSlotSaving(true);
    setExtraSlotToast(null);
    const nowIso = new Date().toISOString();

    try {
      const txOut = await runTransaction(db, async (tx) => {
        const userRef = doc(db, 'users', targetUserId);
        const snap = await tx.get(userRef);
        if (!snap.exists()) {
          throw new Error('সদস্যের প্রোফাইল ডেটাবেজে পাওয়া যায়নি।');
        }
        const uData = snap.data() as any;
        const existingList: SamityExtraInvestEntry[] = Array.isArray(uData.samityExtraInvestments)
          ? [...uData.samityExtraInvestments]
          : [];
        const existingMonths: string[] = Array.isArray(uData.samityQuarterlyPaidMonths)
          ? [...uData.samityQuarterlyPaidMonths]
          : [];
        const existingAmounts: Record<string, number> = { ...(uData.samityQuarterlyPaidAmounts || {}) };
        const existingSectors: Record<string, string> = { ...(uData.samityQuarterlyPaidSectors || {}) };

        const existingIdx = existingList.findIndex((item) => item && item.quarterKey === qKey);
        const existingItem = existingIdx >= 0 ? existingList[existingIdx] : undefined;

        const oldPaidAmt = existingItem
          ? (existingItem.status !== 'unpaid' ? (Number(existingItem.amount) || 0) : 0)
          : (existingMonths.includes(qKey) ? (Number(existingAmounts[qKey]) || 10000) : 0);

        const newPaidAmt = extraSlotStatus === 'paid' ? cleanAmt : 0;
        const slotLabel = cleanMonth
          ? `${cleanMonth} (${slotDef?.quarter || slotDef?.name || ''})`
          : (slotDef?.name || 'এক্সট্রা ইনভেস্ট');

        const nextEntry: SamityExtraInvestEntry = {
          id: existingItem?.id || `extra_adm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          quarterKey: qKey,
          year: yr,
          quarterId: cleanQId,
          quarterLabel: slotLabel,
          ...(cleanMonth ? { customMonth: cleanMonth } : {}),
          amount: newPaidAmt,
          ...(cleanAmt > 0 ? { assignedAmount: cleanAmt } : {}),
          sector: cleanSector,
          ...(cleanDetails ? { details: cleanDetails, note: cleanDetails } : {}),
          date: cleanDate,
          status: extraSlotStatus,
          addedBy: 'admin',
          createdAt: existingItem?.createdAt || nowIso,
          updatedAt: nowIso
        };

        const filteredList = existingList.filter((item) => item && item.quarterKey !== qKey);
        filteredList.push(nextEntry);

        const nextMonthsSet = new Set(existingMonths);
        if (extraSlotStatus === 'paid') {
          nextMonthsSet.add(qKey);
          existingAmounts[qKey] = newPaidAmt;
        } else {
          nextMonthsSet.delete(qKey);
          delete existingAmounts[qKey];
        }
        existingSectors[qKey] = cleanSector;

        const currentSavings = Math.max(0, Number(uData.savings !== undefined ? uData.savings : uData.dpsBalance) || 0);
        const delta = newPaidAmt - oldPaidAmt;
        const newSavings = Math.max(0, currentSavings + delta);
        const newShares = Math.floor(newSavings / 1000);

        tx.update(userRef, {
          savings: newSavings,
          dpsBalance: newSavings,
          shares: newShares,
          samityExtraInvestments: filteredList,
          samityQuarterlyPaidMonths: Array.from(nextMonthsSet),
          samityQuarterlyPaidAmounts: existingAmounts,
          samityQuarterlyPaidSectors: existingSectors,
          updatedAt: nowIso
        });

        const txRef = doc(collection(db, 'transactions'));
        if (extraSlotStatus === 'paid' && delta !== 0) {
          tx.set(txRef, {
            id: txRef.id,
            userId: targetUserId,
            userName: uData.name || editUserName || 'সদস্য',
            userPhone: uData.phone || targetPhone || '',
            memberId: uData.memberId || targetMemberId || '',
            type: 'samity_deposit',
            category: 'samity_extra_invest',
            typeLabel: `এক্সট্রা ইনভেস্ট আপডেট (${slotLabel} ${yr})`,
            amount: Math.abs(delta),
            status: 'approved',
            isApproved: true,
            paymentMethod: 'Admin Profile Control',
            description: `এডমিন কর্তৃক ${yr} সালের ${slotLabel} এক্সট্রা ইনভেস্ট ৳${cleanAmt.toLocaleString('bn-BD')} (খাত: ${cleanSector}${cleanDetails ? ` — ${cleanDetails}` : ''}) সংরক্ষণ করা হয়েছে।`,
            createdAt: nowIso,
            receiptNo: `EX-ADM-${Date.now()}`
          });
        }

        const notifRef = doc(collection(db, 'user_notifications'));
        const monthText = cleanMonth ? `${cleanMonth} ` : '';
        const notifBody = extraSlotStatus === 'paid'
          ? `আপনার ${yr} সালের ${slotDef?.name || ''} (${monthText}খাত: ${cleanSector}) বাবদ ৳${cleanAmt.toLocaleString('bn-BD')} এক্সট্রা ইনভেস্ট এডমিন কর্তৃক সংরক্ষণ ও আপডেট করা হয়েছে।${cleanDetails ? ` বিবরণ: ${cleanDetails}` : ''}`
          : `এডমিন আপনার ${yr} সালের ${slotDef?.name || ''} (${monthText}খাত: ${cleanSector}${cleanAmt > 0 ? `, নির্ধারিত পরিমাণ: ৳${cleanAmt.toLocaleString('bn-BD')}` : ''}) ইনভেস্টমেন্টের তথ্য আপডেট করেছেন।${cleanDetails ? ` বিস্তারিত: ${cleanDetails}` : ''}`;

        tx.set(notifRef, {
          id: notifRef.id,
          userId: targetUserId,
          memberId: uData.memberId || targetMemberId || '',
          phone: uData.phone || targetPhone || '',
          userPhone: uData.phone || targetPhone || '',
          title: extraSlotStatus === 'paid' ? '🚀 এক্সট্রা ইনভেস্ট আপডেট হয়েছে' : '📌 নতুন এক্সট্রা ইনভেস্টমেন্ট তথ্য যুক্ত হয়েছে',
          body: notifBody,
          message: notifBody,
          read: false,
          isPersonal: true,
          isTransactionHistory: extraSlotStatus === 'paid',
          category: 'transaction',
          createdAt: nowIso
        });

        return {
          filteredList,
          nextMonths: Array.from(nextMonthsSet),
          existingAmounts,
          existingSectors,
          newSavings
        };
      });

      if (typeof setEditSamityExtraInvestments === 'function') {
        setEditSamityExtraInvestments(txOut.filteredList);
      }
      setEditSavings(txOut.newSavings);
      setEditingUser((prev: any) =>
        prev
          ? {
              ...prev,
              savings: txOut.newSavings,
              dpsBalance: txOut.newSavings,
              samityExtraInvestments: txOut.filteredList,
              samityQuarterlyPaidMonths: txOut.nextMonths,
              samityQuarterlyPaidAmounts: txOut.existingAmounts,
              samityQuarterlyPaidSectors: txOut.existingSectors
            }
          : prev
      );
      setExtraSlotToast({
        type: 'ok',
        text: `✅ ${yr} সালের ${slotDef?.name || cleanQId} সফলভাবে সংরক্ষণ ও সদস্যের কাছে রিয়েল-টাইমে পাঠানো হয়েছে!`
      });
    } catch (err: any) {
      setExtraSlotToast({
        type: 'err',
        text: err?.message || '❌ এক্সট্রা ইনভেস্ট সংরক্ষণে সমস্যা হয়েছে।'
      });
    } finally {
      setExtraSlotSaving(false);
    }
  };

  const handleClearExtraSlotDirect = async () => {
    if (!activeExtraSlotId || !targetUserId) return;
    const yr = editTrackerSelectedYear || 2026;
    const cleanQId = activeExtraSlotId.toLowerCase().trim();
    const qKey = `${yr}-${cleanQId}`;
    const slotDef = SAMITY_QUARTERLY_MONTHS.find((q) => q.id === cleanQId);

    setExtraSlotSaving(true);
    setExtraSlotToast(null);
    const nowIso = new Date().toISOString();

    try {
      const txOut = await runTransaction(db, async (tx) => {
        const userRef = doc(db, 'users', targetUserId);
        const snap = await tx.get(userRef);
        if (!snap.exists()) throw new Error('সদস্যের প্রোফাইল পাওয়া যায়নি।');
        const uData = snap.data() as any;
        const existingList: SamityExtraInvestEntry[] = Array.isArray(uData.samityExtraInvestments)
          ? [...uData.samityExtraInvestments]
          : [];
        const existingMonths: string[] = Array.isArray(uData.samityQuarterlyPaidMonths)
          ? [...uData.samityQuarterlyPaidMonths]
          : [];
        const existingAmounts: Record<string, number> = { ...(uData.samityQuarterlyPaidAmounts || {}) };
        const existingSectors: Record<string, string> = { ...(uData.samityQuarterlyPaidSectors || {}) };

        const found = existingList.find((item) => item && item.quarterKey === qKey);
        const removedPaidAmt = found
          ? (found.status !== 'unpaid' ? (Number(found.amount) || 0) : 0)
          : (existingMonths.includes(qKey) ? (Number(existingAmounts[qKey]) || 10000) : 0);

        const nextList = existingList.filter((item) => item && item.quarterKey !== qKey);
        const nextMonths = existingMonths.filter((k) => k !== qKey);
        delete existingAmounts[qKey];
        delete existingSectors[qKey];

        const currentSavings = Math.max(0, Number(uData.savings !== undefined ? uData.savings : uData.dpsBalance) || 0);
        const newSavings = Math.max(0, currentSavings - removedPaidAmt);
        const newShares = Math.floor(newSavings / 1000);

        tx.update(userRef, {
          savings: newSavings,
          dpsBalance: newSavings,
          shares: newShares,
          samityExtraInvestments: nextList,
          samityQuarterlyPaidMonths: nextMonths,
          samityQuarterlyPaidAmounts: existingAmounts,
          samityQuarterlyPaidSectors: existingSectors,
          updatedAt: nowIso
        });

        const notifRef = doc(collection(db, 'user_notifications'));
        const body = `এডমিন প্যানেল থেকে ${yr} সালের ${slotDef?.name || cleanQId} এক্সট্রা ইনভেস্টমেন্ট এন্ট্রিটি মুছে ফেলা/খালি করা হয়েছে।`;
        tx.set(notifRef, {
          id: notifRef.id,
          userId: targetUserId,
          memberId: uData.memberId || targetMemberId || '',
          title: '🗑️ এক্সট্রা ইনভেস্টমেন্ট সমন্বয়',
          body,
          message: body,
          read: false,
          isPersonal: true,
          isTransactionHistory: removedPaidAmt > 0,
          category: 'transaction',
          createdAt: nowIso
        });

        return { nextList, nextMonths, existingAmounts, existingSectors, newSavings };
      });

      if (typeof setEditSamityExtraInvestments === 'function') {
        setEditSamityExtraInvestments(txOut.nextList);
      }
      setEditSavings(txOut.newSavings);
      setEditingUser((prev: any) =>
        prev
          ? {
              ...prev,
              savings: txOut.newSavings,
              dpsBalance: txOut.newSavings,
              samityExtraInvestments: txOut.nextList,
              samityQuarterlyPaidMonths: txOut.nextMonths,
              samityQuarterlyPaidAmounts: txOut.existingAmounts,
              samityQuarterlyPaidSectors: txOut.existingSectors
            }
          : prev
      );
      setExtraSlotCustomMonth('');
      setExtraSlotSector('');
      setExtraSlotDetails('');
      setExtraSlotAmount('');
      setExtraSlotStatus('unpaid');
      setExtraSlotToast({ type: 'ok', text: `🗑️ ${yr} সালের ${slotDef?.name || cleanQId} সফলভাবে খালি করা হয়েছে।` });
    } catch (err: any) {
      setExtraSlotToast({ type: 'err', text: err?.message || '❌ মুছে ফেলতে সমস্যা হয়েছে।' });
    } finally {
      setExtraSlotSaving(false);
    }
  };

  // Unified Nominees list (merges legacy primary nominee if array is empty)
  const rawNomineesArr: any[] = Array.isArray(editNominees) ? editNominees : [];
  const unifiedNominees: any[] = rawNomineesArr.length > 0
    ? rawNomineesArr
    : (editNomineeName && String(editNomineeName).trim()
      ? [{
          id: 'nom_primary',
          name: String(editNomineeName).trim(),
          relation: String(editNomineeRelation || '').trim(),
          phone: String(editNomineePhone || '').trim(),
          nid: String((editingUser as any).nomineeNid || '').trim()
        }]
      : []);

  const syncNomineesState = (nextList: any[]) => {
    if (typeof setEditNominees === 'function') setEditNominees(nextList);
    const primary = nextList[0] || { name: '', relation: '', phone: '' };
    if (typeof setEditNomineeName === 'function') setEditNomineeName(primary.name || '');
    if (typeof setEditNomineeRelation === 'function') setEditNomineeRelation(primary.relation || '');
    if (typeof setEditNomineePhone === 'function') setEditNomineePhone(primary.phone || '');
  };

  // Single unified 4-digit PIN value
  const unifiedPinValue = editPin || editAppLockCode || '';
  const handleUnifiedPinChange = (raw: string) => {
    const clean = raw.replace(/\D/g, '').slice(0, 4);
    if (typeof setEditPin === 'function') setEditPin(clean);
    if (typeof setEditAppLockCode === 'function') setEditAppLockCode(clean);
  };

  // Live preview calculations for Instant Balance Action & Notice
  const currentSelectedWalletBal = quickWallet === 'main'
    ? safePrimitiveNumber(editBalance, 0)
    : safePrimitiveNumber(editTelecomBalance, 0);
  const quickAmtNum = Math.max(0, Number(quickAmount) || 0);
  const previewAfterBal = quickMode === 'deduct'
    ? Math.max(0, currentSelectedWalletBal - quickAmtNum)
    : (quickMode === 'bonus' || quickMode === 'cashback')
      ? currentSelectedWalletBal + quickAmtNum
      : currentSelectedWalletBal;
  const isDeductExceeding = quickMode === 'deduct' && quickAmtNum > currentSelectedWalletBal;

  const handleExecuteQuickAction = () => {
    if (isSendingQuickAction || !targetUserId) return;
    setQuickFeedback(null);

    if (quickMode === 'notice') {
      if (!quickMessage.trim()) {
        setQuickFeedback({ type: 'err', text: '⚠️ সদস্যকে পাঠানোর জন্য নোটিশ বার্তা লিখুন।' });
        return;
      }
    } else {
      if (quickAmtNum <= 0) {
        setQuickFeedback({ type: 'err', text: '⚠️ সঠিক টাকার পরিমাণ (৳) লিখুন।' });
        return;
      }
    }

    const walletLabel = quickWallet === 'main' ? 'মেইন ওয়ালেট' : 'রিচার্জ ব্যালেন্স (২% বোনাস)';
    const modeTitleMap = {
      bonus: '🎁 বোনাস যোগ ও অটো নোটিশ',
      cashback: '✨ ক্যাশব্যাক প্রদান ও অটো নোটিশ',
      deduct: '💸 ব্যালেন্স কর্তন ও অটো নোটিশ',
      notice: '📢 ব্যক্তিগত নোটিশ পাঠানো'
    };

    const confirmBody = quickMode === 'notice'
      ? `সদস্য ${editUserName || editingUser.name}-এর ব্যক্তিগত ইনবক্সে এই নোটিশটি পাঠাতে চান?\n\n"${quickMessage.trim()}"`
      : `সদস্য ${editUserName || editingUser.name}-এর ${walletLabel} থেকে ${quickMode === 'deduct' ? `-৳${quickAmtNum.toLocaleString('en-US')} কর্তন` : `+৳${quickAmtNum.toLocaleString('en-US')} যোগ`} করতে চান?\n\nপূর্বের ব্যালেন্স: ৳${currentSelectedWalletBal.toLocaleString('en-US')} → নতুন ব্যালেন্স: ৳${previewAfterBal.toLocaleString('en-US')}\n\nসদস্যের ইনবক্সে তাৎক্ষণিক ব্যক্তিগত নোটিশ ও ট্রানজেকশন রেকর্ড যুক্ত হবে।`;

    const runAction = async () => {
      setIsSendingQuickAction(true);
      setQuickFeedback(null);
      try {
        const now = new Date();
        const banglaTime = now.toLocaleString('bn-BD', {
          timeZone: 'Asia/Dhaka',
          year: 'numeric',
          month: 'long',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true
        });
        const nowIso = now.toISOString();

        if (quickMode === 'notice') {
          const finalTitle = quickTitle.trim() || '📢 এডমিন থেকে জরুরি ব্যক্তিগত নোটিশ';
          const finalMsg = quickMessage.trim();
          await addDoc(collection(db, 'user_notifications'), {
            id: `notif-profile-${Date.now()}`,
            userId: targetUserId,
            memberId: targetMemberId,
            phone: targetPhone,
            userPhone: targetPhone,
            title: finalTitle,
            body: finalMsg,
            message: finalMsg,
            type: 'notice',
            category: 'notice',
            isPersonal: true,
            isBroadcastAll: false,
            targetType: 'single',
            senderName: currentUser?.name || 'এডমিন',
            read: false,
            createdAt: nowIso,
            timestamp: Date.now(),
            date: banglaTime
          });

          setQuickTitle('');
          setQuickMessage('');
          setQuickFeedback({
            type: 'ok',
            text: `✅ ${editUserName || editingUser.name}-এর ব্যক্তিগত ইনবক্সে নোটিশ সফলভাবে পাঠানো হয়েছে।`
          });
          return;
        }

        // Atomic Firestore Balance Transaction
        const userRef = doc(db, 'users', targetUserId);
        let liveBefore = currentSelectedWalletBal;
        let liveAfter = previewAfterBal;

        await runTransaction(db, async (t) => {
          const snap = await t.get(userRef);
          const uData = snap.exists() ? snap.data() : editingUser;
          liveBefore = quickWallet === 'main'
            ? getEffectiveBalance(uData)
            : (Number(uData?.telecomBalance) || 0);

          if (quickMode === 'deduct') {
            liveAfter = Math.max(0, liveBefore - quickAmtNum);
          } else {
            liveAfter = liveBefore + quickAmtNum;
          }

          if (quickWallet === 'main') {
            t.update(userRef, {
              balance: liveAfter,
              mainBalance: liveAfter,
              updatedAt: nowIso
            });
          } else {
            t.update(userRef, {
              telecomBalance: liveAfter,
              updatedAt: nowIso
            });
          }
        });

        const defaultReason = quickMode === 'bonus'
          ? `${walletLabel}-এ এডমিন বোনাস প্রদান`
          : quickMode === 'cashback'
            ? `${walletLabel}-এ ক্যাশব্যাক প্রদান`
            : `${walletLabel} থেকে এডমিন চার্জ/কর্তন`;
        const finalReason = quickMessage.trim() || defaultReason;
        const txType = quickMode === 'bonus' ? 'bonus' : quickMode === 'cashback' ? 'cashback' : 'deduct';
        const txLabel = quickMode === 'bonus'
          ? (quickWallet === 'main' ? 'এডমিন বোনাস জমা' : 'রিচার্জ বোনাস জমা')
          : quickMode === 'cashback'
            ? (quickWallet === 'main' ? 'এডমিন ক্যাশব্যাক' : 'রিচার্জ ক্যাশব্যাক')
            : (quickWallet === 'main' ? 'এডমিন চার্জ কর্তন' : 'রিচার্জ ব্যালেন্স কর্তন');
        const receiptNo = `REC-ADM-${Math.floor(100000 + Math.random() * 900000)}`;

        const fullSummary = quickMode === 'deduct'
          ? `আপনার ${walletLabel} থেকে -৳${quickAmtNum.toLocaleString('en-US')} টাকা কর্তন করা হয়েছে। পূর্বের ব্যালেন্স: ৳${liveBefore.toLocaleString('en-US')} → নতুন ব্যালেন্স: ৳${liveAfter.toLocaleString('en-US')}। কারণ: ${finalReason}`
          : `আপনার ${walletLabel}-এ +৳${quickAmtNum.toLocaleString('en-US')} টাকা ${quickMode === 'cashback' ? 'ক্যাশব্যাক' : 'বোনাস'} যোগ করা হয়েছে। পূর্বের ব্যালেন্স: ৳${liveBefore.toLocaleString('en-US')} → নতুন ব্যালেন্স: ৳${liveAfter.toLocaleString('en-US')}। বিবরণ: ${finalReason}`;

        // 1. Write private Transaction record
        await addDoc(collection(db, 'transactions'), {
          id: `tx-adm-${Date.now()}`,
          userId: targetUserId,
          userPhone: targetPhone,
          userName: editUserName || editingUser.name || '',
          memberId: targetMemberId,
          amount: quickAmtNum,
          type: txType,
          typeLabel: txLabel,
          walletType: quickWallet,
          method: 'Admin_Profile_Action',
          paymentMethod: walletLabel,
          status: 'approved',
          date: banglaTime,
          createdAt: nowIso,
          timestamp: Date.now(),
          adminApprovedAt: nowIso,
          adminName: currentUser?.name || 'এডমিন',
          adminNote: finalReason,
          description: fullSummary,
          note: finalReason,
          previousBalance: liveBefore,
          newBalance: liveAfter,
          receiptNo
        });

        // 2. Write strictly private Notification directly to this user's inbox
        const notifTitle = quickTitle.trim() || (
          quickMode === 'bonus'
            ? `🎁 ${walletLabel} বোনাস জমা হয়েছে (+৳${quickAmtNum.toLocaleString('en-US')})`
            : quickMode === 'cashback'
              ? `✨ ${walletLabel} ক্যাশব্যাক জমা হয়েছে (+৳${quickAmtNum.toLocaleString('en-US')})`
              : `💸 ${walletLabel} কর্তন করা হয়েছে (-৳${quickAmtNum.toLocaleString('en-US')})`
        );

        await addDoc(collection(db, 'user_notifications'), {
          id: `notif-adm-${Date.now()}`,
          userId: targetUserId,
          memberId: targetMemberId,
          phone: targetPhone,
          userPhone: targetPhone,
          title: notifTitle,
          body: fullSummary,
          message: fullSummary,
          type: quickMode === 'deduct' ? 'fine' : 'bonus',
          category: quickMode === 'deduct' ? 'fine' : 'bonus',
          notifyType: quickMode === 'deduct' ? 'debit' : 'credit',
          amount: quickAmtNum,
          walletType: quickWallet,
          previousBalance: liveBefore,
          newBalance: liveAfter,
          receiptNo,
          isPersonal: true,
          isBroadcastAll: false,
          targetType: 'single',
          senderName: currentUser?.name || 'এডমিন',
          read: false,
          createdAt: nowIso,
          timestamp: Date.now(),
          date: banglaTime
        });

        // 3. Keep local modal state & editingUser 100% synced so clicking Save later never reverts or double-applies!
        if (quickWallet === 'main') {
          if (typeof setEditBalance === 'function') setEditBalance(liveAfter);
          if (typeof setEditingUser === 'function') {
            setEditingUser({ ...editingUser, balance: liveAfter, mainBalance: liveAfter });
          }
        } else {
          if (typeof setEditTelecomBalance === 'function') setEditTelecomBalance(liveAfter);
          if (typeof setEditingUser === 'function') {
            setEditingUser({ ...editingUser, telecomBalance: liveAfter });
          }
        }

        setQuickAmount('');
        setQuickTitle('');
        setQuickMessage('');
        setQuickFeedback({
          type: 'ok',
          text: `✅ সম্পন্ন! ${walletLabel}: ৳${liveBefore.toLocaleString('en-US')} → ৳${liveAfter.toLocaleString('en-US')} এবং সদস্যের ইনবক্সে ব্যক্তিগত নোটিশ পাঠানো হয়েছে।`
        });
      } catch (err: any) {
        console.error('Quick profile wallet action failed:', err);
        setQuickFeedback({
          type: 'err',
          text: `❌ ব্যর্থ হয়েছে: ${err?.message || 'সার্ভারে সংযোগ করা যায়নি।'}`
        });
      } finally {
        setIsSendingQuickAction(false);
      }
    };

    if (typeof requestConfirm === 'function') {
      requestConfirm(modeTitleMap[quickMode], confirmBody, runAction, {
        confirmLabel: quickMode === 'deduct' ? '🔒 পিন দিয়ে কর্তন ও নোটিশ পাঠান' : '🔒 পিন দিয়ে নিশ্চিত করুন',
        requirePin: true
      });
    } else {
      runAction();
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#edf5f1] flex flex-col justify-between overflow-hidden animate-fade-in font-sans text-xs">
      {/* Top Header Bar */}
      <header className="bg-gradient-to-r from-[#006b52] via-[#007e60] to-[#009472] border-b border-emerald-900/20 px-3 pb-2.5 pt-safe text-white shadow-sm shrink-0">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setEditingUser(null)}
              className="p-1.5 bg-white/15 hover:bg-white/25 text-white rounded-lg transition shrink-0 cursor-pointer border border-white/20"
              title="ফিরে যান"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-black text-white text-xs sm:text-sm truncate">
                  {safePrimitiveString(editUserName) || safePrimitiveString(editingUser.name) || 'সদস্য'}
                </span>
                <span className="text-[10px] font-mono font-bold bg-white/15 text-white border border-white/25 px-1.5 py-0.5 rounded">
                  ID: {safePrimitiveString(editUserMemberId) || safePrimitiveString(editingUser.memberId) || 'N/A'}
                </span>
                <span className="text-[10px] font-mono tabular-nums font-black text-emerald-950 bg-amber-300 px-1.5 py-0.5 rounded">
                  মেইন: ৳{safePrimitiveNumber(editBalance, 0).toLocaleString('en-US')}
                </span>
                <span className="text-[10px] font-mono tabular-nums font-black text-sky-950 bg-sky-200 px-1.5 py-0.5 rounded">
                  রিচার্জ: ৳{safePrimitiveNumber(editTelecomBalance, 0).toLocaleString('en-US')}
                </span>
              </div>
              <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                <span className={`text-[9.5px] font-mono px-1.5 py-0.2 rounded border ${
                  editEmail
                    ? 'bg-white/10 text-emerald-50 border-white/20'
                    : 'bg-rose-600 text-white border-rose-400/60'
                }`}>
                  {editEmail ? `✉️ ${editEmail}` : '⚠️ ইমেইল নেই (ফোন একাউন্ট)'}
                </span>
                {copiedBadge && (
                  <span className="text-[9.5px] font-bold bg-emerald-950/70 text-emerald-200 px-1.5 py-0.2 rounded">
                    ✓ {copiedBadge}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={isSavingUser}
              onClick={handleSaveEditUser}
              className="px-3 py-1.5 bg-white hover:bg-emerald-50 active:scale-95 text-emerald-900 font-black text-xs rounded-lg transition shadow-xs flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isSavingUser ? 'সংরক্ষণ...' : 'সংরক্ষণ'}</span>
            </button>
            <button
              type="button"
              onClick={() => setEditingUser(null)}
              className="px-2.5 py-1.5 bg-emerald-950/35 hover:bg-emerald-950/55 text-white border border-white/20 text-xs font-bold rounded-lg transition cursor-pointer"
            >
              বাতিল
            </button>
          </div>
        </div>
      </header>

      {/* Quick Section Jump Navigation Strip */}
      <nav className="bg-white border-b border-emerald-200/80 px-2 py-1.5 shrink-0 shadow-2xs">
        <div className="max-w-5xl mx-auto flex items-center gap-1.5 overflow-x-auto scrollbar-none text-[10.5px]">
          {[
            { id: 'sec-wallets', label: '১. ওয়ালেট ও স্ট্যাটাস' },
            { id: 'sec-quick-action', label: '২. বোনাস/কর্তন ও নোটিশ' },
            { id: 'sec-samity', label: '৩. সমিতি ও জরিমানা' },
            { id: 'sec-personal', label: '৪. ব্যক্তিগত ও কেওয়াইসি' },
            { id: 'sec-nominees', label: '৫. নমিনি' },
            { id: 'sec-security', label: '৬. পিন ও নিরাপত্তা' },
            { id: 'sec-ration', label: '৭. রেশন কার্ড' },
            { id: 'sec-history', label: `৮. লেনদেন (${totalTxCount})` }
          ].map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => scrollToSection(item.id)}
              className="px-2.5 py-1 bg-emerald-50/80 hover:bg-emerald-600 hover:text-white text-emerald-950 border border-emerald-200 font-bold rounded-lg transition whitespace-nowrap shrink-0 cursor-pointer"
            >
              {item.label}
            </button>
          ))}
        </div>
      </nav>

      {/* Main Scrollable Content Body — Clean 1-by-1 Structured Sections */}
      <div className="flex-1 overflow-y-auto w-full max-w-5xl mx-auto p-2 sm:p-3 space-y-3 pb-24 scrollbar-thin">

        {/* ========================================================================= */}
        {/* ১. 💰 ওয়ালেট ব্যালেন্স ও অ্যাকাউন্ট কন্ট্রোল (Aligned with Real App Wallets) */}
        {/* ========================================================================= */}
        <section id="sec-wallets" className="bg-white border border-emerald-200 p-3 rounded-xl text-slate-900 shadow-xs space-y-3 text-left scroll-mt-2">
          <div className="flex items-center justify-between flex-wrap gap-1.5 border-b border-emerald-100 pb-2">
            <h4 className="text-xs font-black text-emerald-950 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-md bg-emerald-700 text-white text-[10px] font-black flex items-center justify-center">১</span>
              <Wallet className="w-3.5 h-3.5 text-emerald-700" />
              <span>ওয়ালেট ব্যালেন্স ও অ্যাকাউন্ট কন্ট্রোল</span>
            </h4>
            <button
              type="button"
              onClick={() => {
                const resetNow = () => {
                  setEditBalance(0);
                  setEditTelecomBalance(0);
                  if (typeof setEditSuperShopBalance === 'function') setEditSuperShopBalance(0);
                  setEditDueLoan(0);
                };
                if (typeof requestConfirm === 'function') {
                  requestConfirm(
                    '⚡ সব ব্যালেন্স শূন্য করুন',
                    'আপনি কি এই সদস্যের মেইন ওয়ালেট, রিচার্জ ব্যালেন্স ও বকেয়া ঋণ শূন্য (৳0) করতে চান? (সংরক্ষণ বাটনে ক্লিক করলে কার্যকর হবে)',
                    resetNow,
                    { confirmLabel: '🔒 পিন দিয়ে ৳0 করুন', requirePin: true }
                  );
                } else {
                  resetNow();
                }
              }}
              className="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 text-[10px] font-bold rounded-lg transition cursor-pointer"
            >
              ⚡ সব ব্যালেন্স ৳0 করুন
            </button>
          </div>

          {/* 8 Unified Cards in 1x4 Grid (2 rows of 4 cards across all screen sizes) */}
          <div className="grid grid-cols-4 gap-1 sm:gap-2">
            {/* 1. Main Wallet */}
            <div className="min-w-0 flex flex-col justify-between bg-emerald-50/70 border border-emerald-200 p-1.5 sm:p-2 rounded-lg sm:rounded-xl space-y-1">
              <div className="flex items-center justify-between gap-0.5 min-w-0">
                <span className="text-[8.5px] sm:text-[10.5px] font-black text-emerald-950 truncate" title="মেইন ওয়ালেট">মেইন ওয়ালেট</span>
                <button type="button" onClick={() => setEditBalance(0)} className="text-[8px] sm:text-[9.5px] text-rose-600 font-black hover:underline cursor-pointer shrink-0">০ করুন</button>
              </div>
              <input
                type="number"
                value={editBalance === '' ? '' : (editBalance ?? 0)}
                onChange={(e) => setEditBalance(e.target.value === '' ? '' : Number(e.target.value))}
                className="w-full min-w-0 px-1 sm:px-2 py-1 bg-white border border-emerald-300 rounded-md sm:rounded-lg text-[10.5px] sm:text-xs font-mono tabular-nums font-black text-emerald-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
              <p className="text-[7.5px] sm:text-[9px] text-emerald-800/80 font-semibold leading-tight line-clamp-2">টেলিকম, শপ ও সব সেবা</p>
            </div>

            {/* 2. Recharge Balance (2% Bonus Wallet) */}
            <div className="min-w-0 flex flex-col justify-between bg-sky-50/70 border border-sky-200 p-1.5 sm:p-2 rounded-lg sm:rounded-xl space-y-1">
              <div className="flex items-center justify-between gap-0.5 min-w-0">
                <span className="text-[8.5px] sm:text-[10.5px] font-black text-sky-950 truncate" title="রিচার্জ ব্যালেন্স (২%)">রিচার্জ (২%)</span>
                <button type="button" onClick={() => setEditTelecomBalance(0)} className="text-[8px] sm:text-[9.5px] text-rose-600 font-black hover:underline cursor-pointer shrink-0">০ করুন</button>
              </div>
              <input
                type="number"
                value={editTelecomBalance === '' ? '' : (editTelecomBalance ?? 0)}
                onChange={(e) => setEditTelecomBalance(e.target.value === '' ? '' : Number(e.target.value))}
                className="w-full min-w-0 px-1 sm:px-2 py-1 bg-white border border-sky-300 rounded-md sm:rounded-lg text-[10.5px] sm:text-xs font-mono tabular-nums font-black text-sky-900 focus:outline-none focus:ring-1 focus:ring-sky-500"
              />
              <p className="text-[7.5px] sm:text-[9px] text-sky-800/80 font-semibold leading-tight line-clamp-2">মোবাইল রিচার্জ ২% বোনাস</p>
            </div>

            {/* 3. Samity Savings */}
            <div className="min-w-0 flex flex-col justify-between bg-teal-50/70 border border-teal-200 p-1.5 sm:p-2 rounded-lg sm:rounded-xl space-y-1">
              <div className="flex items-center justify-between gap-0.5 min-w-0">
                <span className="text-[8.5px] sm:text-[10.5px] font-black text-teal-950 truncate" title="সমিতি সঞ্চয়">সমিতি সঞ্চয়</span>
                <button type="button" onClick={() => setEditSavings(0)} className="text-[8px] sm:text-[9.5px] text-rose-600 font-black hover:underline cursor-pointer shrink-0">০ করুন</button>
              </div>
              <input
                type="number"
                value={editSavings === '' ? '' : (editSavings ?? 0)}
                onChange={(e) => setEditSavings(e.target.value === '' ? '' : Number(e.target.value))}
                className="w-full min-w-0 px-1 sm:px-2 py-1 bg-white border border-teal-300 rounded-md sm:rounded-lg text-[10.5px] sm:text-xs font-mono tabular-nums font-black text-teal-900 focus:outline-none focus:ring-1 focus:ring-teal-500"
              />
              <p className="text-[7.5px] sm:text-[9px] text-teal-800/80 font-semibold leading-tight line-clamp-2">মাসিক সঞ্চয় তহবিল</p>
            </div>

            {/* 4. Due Loan */}
            <div className="min-w-0 flex flex-col justify-between bg-rose-50/60 border border-rose-200 p-1.5 sm:p-2 rounded-lg sm:rounded-xl space-y-1">
              <div className="flex items-center justify-between gap-0.5 min-w-0">
                <span className="text-[8.5px] sm:text-[10.5px] font-black text-rose-950 truncate" title="বকেয়া ঋণ স্থিতি">বকেয়া ঋণ</span>
                <button type="button" onClick={() => setEditDueLoan(0)} className="text-[8px] sm:text-[9.5px] text-rose-600 font-black hover:underline cursor-pointer shrink-0">০ করুন</button>
              </div>
              <input
                type="number"
                value={editDueLoan === '' ? '' : (editDueLoan ?? 0)}
                onChange={(e) => setEditDueLoan(e.target.value === '' ? '' : Number(e.target.value))}
                className="w-full min-w-0 px-1 sm:px-2 py-1 bg-white border border-rose-300 rounded-md sm:rounded-lg text-[10.5px] sm:text-xs font-mono tabular-nums font-black text-rose-800 focus:outline-none focus:ring-1 focus:ring-rose-500"
              />
              <p className="text-[7.5px] sm:text-[9px] text-rose-800/80 font-semibold leading-tight line-clamp-2">কর্জে হাসানা বকেয়া</p>
            </div>

            {/* 5. Monthly Savings Target */}
            <div className="min-w-0 flex flex-col justify-between bg-amber-50/60 border border-amber-200 p-1.5 sm:p-2 rounded-lg sm:rounded-xl space-y-1">
              <div className="flex items-center justify-between gap-0.5 min-w-0">
                <span className="text-[8.5px] sm:text-[10.5px] font-black text-amber-950 truncate" title="মাসিক সঞ্চয় কিস্তি (৳)">মাসিক কিস্তি</span>
              </div>
              <input
                type="number"
                value={editMonthlySavingsTarget === '' ? '' : (editMonthlySavingsTarget ?? 0)}
                onChange={(e) => setEditMonthlySavingsTarget(e.target.value === '' ? '' : Number(e.target.value))}
                className="w-full min-w-0 px-1 sm:px-2 py-1 bg-white border border-amber-300 rounded-md sm:rounded-lg text-[10.5px] sm:text-xs font-mono tabular-nums font-black text-amber-900 focus:outline-none focus:ring-1 focus:ring-amber-500"
              />
              <p className="text-[7.5px] sm:text-[9px] text-amber-800/80 font-semibold leading-tight line-clamp-2">বাধ্যতামূলক কিস্তি (৳)</p>
            </div>

            {/* 6. Samity Scheme Status */}
            <div className="min-w-0 flex flex-col justify-between bg-indigo-50/60 border border-indigo-200 p-1.5 sm:p-2 rounded-lg sm:rounded-xl space-y-1">
              <div className="flex items-center justify-between gap-0.5 min-w-0">
                <span className="text-[8.5px] sm:text-[10.5px] font-black text-indigo-950 truncate" title="সমিতি স্কিম স্থিতি">স্কিম স্থিতি</span>
              </div>
              <select
                value={editSamitySchemeActive ? 'active' : 'inactive'}
                onChange={(e) => setEditSamitySchemeActive(e.target.value === 'active')}
                className="w-full min-w-0 px-1 sm:px-2 py-1 bg-white border border-indigo-300 rounded-md sm:rounded-lg text-[9.5px] sm:text-xs font-bold text-indigo-950 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer truncate"
              >
                <option value="active">✅ সচল</option>
                <option value="inactive">❌ বন্ধ</option>
              </select>
              <p className="text-[7.5px] sm:text-[9px] text-indigo-800/80 font-semibold leading-tight line-clamp-2">স্কিম সক্রিয়/নিষ্ক্রিয়</p>
            </div>

            {/* 7. Account Status */}
            <div className="min-w-0 flex flex-col justify-between bg-purple-50/60 border border-purple-200 p-1.5 sm:p-2 rounded-lg sm:rounded-xl space-y-1">
              <div className="flex items-center justify-between gap-0.5 min-w-0">
                <span className="text-[8.5px] sm:text-[10.5px] font-black text-purple-950 truncate" title="অ্যাকাউন্ট স্ট্যাটাস">স্ট্যাটাস</span>
              </div>
              <select
                value={editUserStatus || 'active'}
                onChange={(e) => setEditUserStatus(e.target.value as 'active' | 'suspended')}
                className="w-full min-w-0 px-1 sm:px-2 py-1 bg-white border border-purple-300 rounded-md sm:rounded-lg text-[9.5px] sm:text-xs font-bold text-purple-950 focus:outline-none focus:ring-1 focus:ring-purple-500 cursor-pointer truncate"
              >
                <option value="active">🟢 সচল (Active)</option>
                <option value="suspended">🔴 স্থগিত</option>
              </select>
              <p className="text-[7.5px] sm:text-[9px] text-purple-800/80 font-semibold leading-tight line-clamp-2">একাউন্ট প্রবেশাধিকার</p>
            </div>

            {/* 8. Account Role / Designation */}
            <div className="min-w-0 flex flex-col justify-between bg-slate-50 border border-slate-300 p-1.5 sm:p-2 rounded-lg sm:rounded-xl space-y-1">
              <div className="flex items-center justify-between gap-0.5 min-w-0">
                <span className="text-[8.5px] sm:text-[10.5px] font-black text-slate-950 truncate" title="অ্যাকাউন্ট রোল / পদবী">রোল / পদবী</span>
              </div>
              <select
                value={editRole || 'user'}
                disabled={!isSuperAdmin}
                onChange={(e) => setEditRole(e.target.value as 'user' | 'admin' | 'sub_admin')}
                className="w-full min-w-0 px-1 sm:px-2 py-1 bg-white border border-slate-300 rounded-md sm:rounded-lg text-[9.5px] sm:text-xs font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-500 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed truncate"
              >
                <option value="user">👤 মেম্বার</option>
                <option value="sub_admin">🛡️ সাব-এডমিন</option>
                <option value="admin">👑 এডমিন</option>
              </select>
              <p className="text-[7.5px] sm:text-[9px] text-slate-700 font-semibold leading-tight line-clamp-2">
                {editingUser?.isAdminBanned ? <span className="text-rose-600 font-bold">⛔ ব্যানকৃত</span> : 'পদবী ও পারমিশন'}
              </p>
            </div>
          </div>

          {/* Sub-Admin 12-Section Permissions (only shown when role is sub_admin) */}
          {editRole === 'sub_admin' && (
            <div className="bg-emerald-50/60 border border-emerald-200 p-2.5 rounded-xl space-y-2">
              <h5 className="text-[11px] font-black text-emerald-950 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                <span>সাব-এডমিন সেকশন পারমিশন কন্ট্রোল (১২টি সেকশন)</span>
              </h5>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px]">
                {[
                  { id: 'samity', label: 'সমবায় সমিতি' },
                  { id: 'escrow', label: 'নিরাপদ লেনদেন' },
                  { id: 'qard', label: 'কর্জ হাসানা' },
                  { id: 'remittance', label: 'রেমিট্যান্স' },
                  { id: 'safi', label: 'সাফি ব্রান্ড' },
                  { id: 'telecom', label: 'টেলিকম রিচার্জ' },
                  { id: 'shop', label: 'সুপার শপ' },
                  { id: 'ration', label: 'রেশন কার্ড' },
                  { id: 'courier', label: 'কুরিয়ার' },
                  { id: 'agent', label: 'এজেন্ট' },
                  { id: 'target', label: 'লক্ষ্যমাত্রা' },
                  { id: 'admin_panel', label: 'এডমিন পোর্টাল' }
                ].map(sec => {
                  const isChecked = Array.isArray(editSubAdminPermissions)
                    ? editSubAdminPermissions.includes(sec.id)
                    : Boolean(editSubAdminPermissions && (editSubAdminPermissions as any)[sec.id]);

                  return (
                    <label key={sec.id} className="flex items-center gap-1.5 bg-white p-1.5 rounded-lg border border-emerald-200 cursor-pointer hover:bg-emerald-50">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={(e) => {
                          if (typeof setEditSubAdminPermissions === 'function') {
                            if (Array.isArray(editSubAdminPermissions)) {
                              const newArr = e.target.checked
                                ? [...editSubAdminPermissions.filter((id: string) => id !== sec.id), sec.id]
                                : editSubAdminPermissions.filter((id: string) => id !== sec.id);
                              setEditSubAdminPermissions(newArr);
                            } else {
                              setEditSubAdminPermissions({
                                ...(editSubAdminPermissions || {}),
                                [sec.id]: e.target.checked
                              });
                            }
                          }
                        }}
                        className="rounded text-emerald-600 cursor-pointer"
                      />
                      <span className="text-slate-800 font-bold truncate">{sec.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* ========================================================================= */}
        {/* ২. ⚡ দ্রুত ব্যালেন্স যোগ / বোনাস / ক্যাশব্যাক / কর্তন ও নোটিশ পাঠানো */}
        {/* ========================================================================= */}
        <section id="sec-quick-action" className="bg-white border-2 border-emerald-300 p-3 rounded-xl text-slate-900 shadow-xs space-y-2.5 text-left scroll-mt-2">
          <div className="flex items-center justify-between flex-wrap gap-1.5 border-b border-emerald-100 pb-2">
            <h4 className="text-xs font-black text-emerald-950 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-md bg-emerald-700 text-white text-[10px] font-black flex items-center justify-center">২</span>
              <Bell className="w-3.5 h-3.5 text-emerald-700" />
              <span>দ্রুত টাকা যোগ / বোনাস / ক্যাশব্যাক / কর্তন ও ব্যক্তিগত নোটিশ</span>
            </h4>
            <span className="text-[9.5px] bg-emerald-100 text-emerald-900 border border-emerald-200 font-black px-2 py-0.5 rounded-md">
              ⚡ ইনস্ট্যান্ট আপডেট ও অটো ইনবক্স নোটিশ
            </span>
          </div>

          {/* 4 Action Mode Buttons (Single 1x4 row on all screens) */}
          <div className="grid grid-cols-4 gap-1 sm:gap-1.5">
            {[
              { id: 'deduct', icon: '💸', label: 'টাকা কর্তন', active: 'bg-rose-600 border-rose-600 text-white shadow-xs', idle: 'bg-rose-50/70 border-rose-200 text-rose-900 hover:bg-rose-100' },
              { id: 'bonus', icon: '🎁', label: 'বোনাস যোগ', active: 'bg-emerald-600 border-emerald-600 text-white shadow-xs', idle: 'bg-emerald-50/70 border-emerald-200 text-emerald-900 hover:bg-emerald-100' },
              { id: 'cashback', icon: '✨', label: 'ক্যাশব্যাক', active: 'bg-teal-600 border-teal-600 text-white shadow-xs', idle: 'bg-teal-50/70 border-teal-200 text-teal-900 hover:bg-teal-100' },
              { id: 'notice', icon: '📢', label: 'শুধু নোটিশ', active: 'bg-indigo-600 border-indigo-600 text-white shadow-xs', idle: 'bg-indigo-50/70 border-indigo-200 text-indigo-900 hover:bg-indigo-100' }
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setQuickMode(tab.id as any);
                  setQuickFeedback(null);
                }}
                className={`min-w-0 py-1.5 sm:py-2 px-1 sm:px-2.5 rounded-lg sm:rounded-xl border text-[9.5px] sm:text-xs font-black transition cursor-pointer text-center leading-tight flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1 ${
                  quickMode === tab.id ? tab.active : tab.idle
                }`}
              >
                <span className="shrink-0">{tab.icon}</span>
                <span className="truncate max-w-full">{tab.label}</span>
              </button>
            ))}
          </div>

          {/* Wallet Selector & Amount Row (Hidden in Notice-Only mode) */}
          {quickMode !== 'notice' && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {/* Target Wallet Selector */}
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-1">কোন ওয়ালেটে কার্যকর হবে?</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setQuickWallet('main')}
                      className={`py-1.5 px-2 rounded-lg border text-[10.5px] font-black transition cursor-pointer text-left ${
                        quickWallet === 'main'
                          ? 'bg-emerald-700 border-emerald-700 text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-emerald-50'
                      }`}
                    >
                      <div>💰 মেইন ওয়ালেট</div>
                      <div className={`text-[9.5px] font-mono ${quickWallet === 'main' ? 'text-emerald-100' : 'text-emerald-700'}`}>
                        ৳{safePrimitiveNumber(editBalance, 0).toLocaleString('en-US')}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setQuickWallet('recharge')}
                      className={`py-1.5 px-2 rounded-lg border text-[10.5px] font-black transition cursor-pointer text-left ${
                        quickWallet === 'recharge'
                          ? 'bg-sky-700 border-sky-700 text-white'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-sky-50'
                      }`}
                    >
                      <div>📱 রিচার্জ (২%)</div>
                      <div className={`text-[9.5px] font-mono ${quickWallet === 'recharge' ? 'text-sky-100' : 'text-sky-700'}`}>
                        ৳{safePrimitiveNumber(editTelecomBalance, 0).toLocaleString('en-US')}
                      </div>
                    </button>
                  </div>
                </div>

                {/* Amount Input + Quick Chips */}
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-1">টাকার পরিমাণ (৳)</label>
                  <input
                    type="number"
                    min="1"
                    value={quickAmount}
                    onChange={(e) => setQuickAmount(e.target.value)}
                    placeholder="পরিমাণ লিখুন (যেমনঃ 100)"
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 focus:border-emerald-500 rounded-lg text-sm font-mono font-black text-slate-900 outline-none"
                  />
                  <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                    {QUICK_AMOUNTS.map(amt => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setQuickAmount(String(amt))}
                        className={`px-2 py-0.5 rounded text-[9.5px] font-mono font-black border cursor-pointer transition ${
                          Number(quickAmount) === amt
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        ৳{amt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Live Before → After Balance Preview */}
              <div className={`flex items-center justify-between flex-wrap gap-2 px-2.5 py-1.5 rounded-lg border text-[10.5px] font-bold ${
                isDeductExceeding
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : quickMode === 'deduct'
                    ? 'bg-rose-50 border-rose-200 text-rose-950'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-950'
              }`}>
                <span>
                  {quickWallet === 'main' ? '💰 মেইন ওয়ালেট' : '📱 রিচার্জ ব্যালেন্স'} প্রিভিউ:
                </span>
                <span className="font-mono font-black">
                  ৳{currentSelectedWalletBal.toLocaleString('en-US')}{' '}
                  {quickAmtNum > 0 ? (
                    <>
                      <span className={quickMode === 'deduct' ? 'text-rose-600' : 'text-emerald-700'}>
                        ({quickMode === 'deduct' ? `-৳${quickAmtNum.toLocaleString('en-US')}` : `+৳${quickAmtNum.toLocaleString('en-US')}`})
                      </span>
                      {' → '}
                      <span className="underline">৳{previewAfterBal.toLocaleString('en-US')}</span>
                    </>
                  ) : ''}
                </span>
              </div>
              {isDeductExceeding && (
                <p className="text-[10px] font-bold text-amber-800">
                  ⚠️ সতর্কতা: বর্তমান ব্যালেন্স (৳{currentSelectedWalletBal.toLocaleString('en-US')}) এর চেয়ে কর্তনের পরিমাণ বেশি হওয়ায় নতুন ব্যালেন্স ৳0 হবে।
                </p>
              )}
            </div>
          )}

          {/* Notice Title + Reason / Message + Quick Presets */}
          <div className="space-y-2">
            <div className="flex items-center gap-1 flex-wrap">
              <span className="text-[9.5px] font-bold text-slate-500">দ্রুত কারণঃ</span>
              {QUICK_REASON_PRESETS[quickMode].map(preset => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setQuickMessage(preset)}
                  className="px-2 py-0.5 bg-slate-100 hover:bg-emerald-100 text-slate-700 hover:text-emerald-950 border border-slate-200 rounded-md text-[9.5px] font-bold transition cursor-pointer"
                >
                  {preset}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] font-bold text-slate-600 mb-0.5">নোটিশ শিরোনাম (ঐচ্ছিক)</label>
                <input
                  type="text"
                  value={quickTitle}
                  onChange={(e) => setQuickTitle(e.target.value)}
                  placeholder={quickMode === 'notice' ? 'যেমনঃ জরুরি প্রশাসনিক নোটিশ' : 'খালি রাখলে অটো শিরোনাম যাবে'}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 focus:border-emerald-500 rounded-lg text-xs font-bold text-slate-900 outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                  {quickMode === 'notice' ? 'ব্যক্তিগত নোটিশ বার্তা *' : 'কারণ / সদস্যের ইনবক্সে যে বার্তা যাবে'}
                </label>
                <input
                  type="text"
                  value={quickMessage}
                  onChange={(e) => setQuickMessage(e.target.value)}
                  placeholder={quickMode === 'deduct' ? 'যেমনঃ সার্ভিস চার্জ বাবদ কর্তন করা হলো' : quickMode === 'notice' ? 'সদস্যের জন্য আপনার বার্তা লিখুন...' : 'যেমনঃ বিশেষ কাজের জন্য বোনাস দেওয়া হলো'}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-300 focus:border-emerald-500 rounded-lg text-xs font-bold text-slate-900 outline-none"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={isSendingQuickAction}
              onClick={handleExecuteQuickAction}
              className={`w-full py-2.5 px-4 rounded-xl font-black text-xs text-white transition shadow-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                quickMode === 'deduct'
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : quickMode === 'bonus'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : quickMode === 'cashback'
                      ? 'bg-teal-600 hover:bg-teal-700'
                      : 'bg-indigo-600 hover:bg-indigo-700'
              }`}
            >
              <Send className="w-3.5 h-3.5" />
              <span>
                {isSendingQuickAction
                  ? 'কার্যকর হচ্ছে...'
                  : quickMode === 'deduct'
                    ? `💸 ৳${quickAmtNum > 0 ? quickAmtNum.toLocaleString('en-US') : '0'} কর্তন করুন ও ব্যক্তিগত নোটিশ পাঠান`
                    : quickMode === 'bonus'
                      ? `🎁 ৳${quickAmtNum > 0 ? quickAmtNum.toLocaleString('en-US') : '0'} বোনাস যোগ করুন ও নোটিশ পাঠান`
                      : quickMode === 'cashback'
                        ? `✨ ৳${quickAmtNum > 0 ? quickAmtNum.toLocaleString('en-US') : '0'} ক্যাশব্যাক দিন ও নোটিশ পাঠান`
                        : '📢 শুধুমাত্র এই সদস্যের ইনবক্সে নোটিশ পাঠান'}
              </span>
            </button>

            {quickFeedback && (
              <div className={`p-2 rounded-lg text-[10.5px] font-bold border ${
                quickFeedback.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-rose-50 border-rose-300 text-rose-900'
              }`}>
                {quickFeedback.text}
              </div>
            )}
          </div>
        </section>

        {/* ========================================================================= */}
        {/* ৩. 🏛️ সমবায় সমিতি: পদবী ক্যাটাগরি, জরিমানা কন্ট্রোল ও ৫০ বছরের কিস্তি ট্র্যাকার */}
        {/* ========================================================================= */}
        <section id="sec-samity" className="bg-white border border-emerald-200 p-3 rounded-xl text-slate-900 shadow-xs space-y-3 text-left scroll-mt-2">
          <div className="flex items-center justify-between border-b border-emerald-100 pb-2 flex-wrap gap-1.5">
            <h4 className="text-xs font-black text-emerald-950 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-md bg-emerald-700 text-white text-[10px] font-black flex items-center justify-center">৩</span>
              <Calendar className="w-3.5 h-3.5 text-emerald-700" />
              <span>সমবায় সমিতি: পদবী ক্যাটাগরি, বিলম্ব জরিমানা ও কিস্তি ট্র্যাকার</span>
            </h4>
            <span className="text-[10px] font-black bg-emerald-50 px-2 py-0.5 rounded-md text-emerald-900 border border-emerald-200">
              বর্তমান: {editMemberCategory === 'owner' ? '🔴 ওনার' : editMemberCategory === 'shareholder' ? '🔵 শেয়ার হোল্ডার' : editMemberCategory === 'investor' ? '🟢 ইনভেস্টার' : editMemberCategory === 'supporter' ? '🟡 সাপোর্টার' : '⚪ সাধারণ সদস্য'}
            </span>
          </div>

          {/* 6 Category & Switch Selection Buttons */}
          <div className="grid grid-cols-6 gap-1 text-center">
            <button
              type="button"
              onClick={() => {
                if (typeof setEditMemberCategory === 'function') setEditMemberCategory('owner');
                if (typeof setEditMonthlySavingsTarget === 'function') setEditMonthlySavingsTarget(5000);
                if (typeof setEditSamityStatus === 'function') setEditSamityStatus('approved');
                if (typeof setEditSamitySchemeActive === 'function') setEditSamitySchemeActive(true);
              }}
              className={`p-1 rounded-lg border transition cursor-pointer flex flex-col items-center justify-between min-h-[54px] ${
                editMemberCategory === 'owner'
                  ? 'bg-rose-600 border-rose-600 text-white ring-2 ring-rose-300 shadow-sm'
                  : 'bg-rose-50/70 border-rose-200 hover:bg-rose-100 text-rose-950'
              }`}
            >
              <span className="text-[8.5px] sm:text-[10px] font-black leading-tight truncate max-w-full">🔴 ওনার</span>
              <span className={`text-[7.5px] sm:text-[9px] font-mono tabular-nums font-black mt-0.5 truncate max-w-full ${editMemberCategory === 'owner' ? 'text-rose-100' : 'text-rose-700'}`}>৳৫,০০০</span>
              <span className={`text-[6.5px] px-0.5 py-0.2 rounded mt-0.5 font-bold truncate max-w-full ${editMemberCategory === 'owner' ? 'bg-black/20 text-white' : 'bg-rose-100 text-rose-800'}`}>মাসিক</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (typeof setEditMemberCategory === 'function') setEditMemberCategory('shareholder');
                if (typeof setEditMonthlySavingsTarget === 'function') setEditMonthlySavingsTarget(3000);
                if (typeof setEditSamityStatus === 'function') setEditSamityStatus('approved');
                if (typeof setEditSamitySchemeActive === 'function') setEditSamitySchemeActive(true);
              }}
              className={`p-1 rounded-lg border transition cursor-pointer flex flex-col items-center justify-between min-h-[54px] ${
                editMemberCategory === 'shareholder'
                  ? 'bg-blue-600 border-blue-600 text-white ring-2 ring-blue-300 shadow-sm'
                  : 'bg-blue-50/70 border-blue-200 hover:bg-blue-100 text-blue-950'
              }`}
            >
              <span className="text-[8.5px] sm:text-[10px] font-black leading-tight truncate max-w-full">🔵 শেয়ার</span>
              <span className={`text-[7.5px] sm:text-[9px] font-mono tabular-nums font-black mt-0.5 truncate max-w-full ${editMemberCategory === 'shareholder' ? 'text-blue-100' : 'text-blue-700'}`}>৳৩,০০০</span>
              <span className={`text-[6.5px] px-0.5 py-0.2 rounded mt-0.5 font-bold truncate max-w-full ${editMemberCategory === 'shareholder' ? 'bg-black/20 text-white' : 'bg-blue-100 text-blue-800'}`}>মাসিক</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const nextActive = !editSamityAutoSavingsActive;
                if (typeof setEditSamityAutoSavingsActive === 'function') setEditSamityAutoSavingsActive(nextActive);
                if (typeof setEditSamitySwitchStatus === 'function') setEditSamitySwitchStatus(nextActive ? 'ON' : 'OFF');
              }}
              className={`p-1 rounded-lg border transition cursor-pointer flex flex-col items-center justify-between min-h-[54px] ${
                editSamityAutoSavingsActive
                  ? 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700 shadow-xs'
                  : 'bg-rose-600 border-rose-600 text-white ring-2 ring-rose-300 shadow-sm'
              }`}
            >
              <span className="text-[8.5px] sm:text-[10px] font-black leading-tight truncate max-w-full">🔘 সুইচ</span>
              <span className="text-[7.5px] sm:text-[9px] font-black mt-0.5 truncate max-w-full">{editSamityAutoSavingsActive ? '🟢 ON' : '🔴 OFF'}</span>
              <span className="text-[6.5px] bg-black/20 text-white px-0.5 py-0.2 rounded mt-0.5 font-bold truncate max-w-full">{editSamityAutoSavingsActive ? 'চালু' : 'অফ'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (typeof setEditMemberCategory === 'function') setEditMemberCategory('investor');
                if (typeof setEditMonthlySavingsTarget === 'function') setEditMonthlySavingsTarget(2000);
                if (typeof setEditSamityStatus === 'function') setEditSamityStatus('approved');
                if (typeof setEditSamitySchemeActive === 'function') setEditSamitySchemeActive(true);
              }}
              className={`p-1 rounded-lg border transition cursor-pointer flex flex-col items-center justify-between min-h-[54px] ${
                editMemberCategory === 'investor'
                  ? 'bg-[#008769] border-[#008769] text-white ring-2 ring-emerald-300 shadow-sm'
                  : 'bg-emerald-50/70 border-emerald-200 hover:bg-emerald-100 text-emerald-950'
              }`}
            >
              <span className="text-[8.5px] sm:text-[10px] font-black leading-tight truncate max-w-full">🟢 ইনভেস্টার</span>
              <span className={`text-[7.5px] sm:text-[9px] font-mono tabular-nums font-black mt-0.5 truncate max-w-full ${editMemberCategory === 'investor' ? 'text-emerald-100' : 'text-emerald-700'}`}>৳২,০০০</span>
              <span className={`text-[6.5px] px-0.5 py-0.2 rounded mt-0.5 font-bold truncate max-w-full ${editMemberCategory === 'investor' ? 'bg-black/20 text-white' : 'bg-emerald-100 text-emerald-800'}`}>মাসিক</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (typeof setEditMemberCategory === 'function') setEditMemberCategory('supporter');
                if (typeof setEditMonthlySavingsTarget === 'function') setEditMonthlySavingsTarget(1000);
                if (typeof setEditSamityStatus === 'function') setEditSamityStatus('approved');
                if (typeof setEditSamitySchemeActive === 'function') setEditSamitySchemeActive(true);
              }}
              className={`p-1 rounded-lg border transition cursor-pointer flex flex-col items-center justify-between min-h-[54px] ${
                editMemberCategory === 'supporter'
                  ? 'bg-amber-500 border-amber-500 text-slate-950 ring-2 ring-amber-300 shadow-sm'
                  : 'bg-amber-50/80 border-amber-200 hover:bg-amber-100 text-amber-950'
              }`}
            >
              <span className="text-[8.5px] sm:text-[10px] font-black leading-tight truncate max-w-full">🟡 সাপোর্টার</span>
              <span className={`text-[7.5px] sm:text-[9px] font-mono tabular-nums font-black mt-0.5 truncate max-w-full ${editMemberCategory === 'supporter' ? 'text-slate-900' : 'text-amber-800'}`}>৳১,০০০</span>
              <span className={`text-[6.5px] px-0.5 py-0.2 rounded mt-0.5 font-bold truncate max-w-full ${editMemberCategory === 'supporter' ? 'bg-black/15 text-slate-950' : 'bg-amber-100 text-amber-900'}`}>মাসিক</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (typeof setEditMemberCategory === 'function') setEditMemberCategory('regular');
                if (typeof setEditMonthlySavingsTarget === 'function') setEditMonthlySavingsTarget(0);
                if (typeof setEditSamityStatus === 'function') setEditSamityStatus('none');
                if (typeof setEditSamitySchemeActive === 'function') setEditSamitySchemeActive(false);
              }}
              className={`p-1 rounded-lg border transition cursor-pointer flex flex-col items-center justify-between min-h-[54px] ${
                !editMemberCategory || editMemberCategory === 'regular'
                  ? 'bg-slate-800 border-slate-800 text-white ring-2 ring-slate-300 shadow-sm'
                  : 'bg-slate-100 border-slate-300 hover:bg-slate-200 text-slate-800'
              }`}
            >
              <span className="text-[8.5px] sm:text-[10px] font-black leading-tight truncate max-w-full">⚪ সদস্য</span>
              <span className={`text-[7.5px] sm:text-[9px] font-bold mt-0.5 truncate max-w-full ${!editMemberCategory || editMemberCategory === 'regular' ? 'text-slate-200' : 'text-slate-600'}`}>সাধারণ</span>
              <span className={`text-[6.5px] px-0.5 py-0.2 rounded mt-0.5 font-bold truncate max-w-full ${!editMemberCategory || editMemberCategory === 'regular' ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-700'}`}>ফ্রি</span>
            </button>
          </div>

          {!editSamityAutoSavingsActive && (
            <div className="bg-rose-50 border border-rose-300 p-2 rounded-lg text-[10px] text-rose-900 leading-snug">
              ⚠️ <strong>সুইচ বন্ধ (OFF) অবস্থা:</strong> এই সদস্যের পরবর্তী কার্যক্রম ও কিস্তি কর্তন বন্ধ রয়েছে। প্রতি বছর ২৫শে ডিসেম্বর জমাকৃত সঞ্চয় (৳{safePrimitiveNumber(editSavings, 0).toLocaleString('bn-BD')}) কোনো কর্তন ছাড়াই ফেরত প্রদান করা হবে।
            </div>
          )}

          {/* Deposit Summary & Overdue Fine Control */}
          {(() => {
            const liveUserSnapshot: User = {
              ...editingUser,
              savings: safePrimitiveNumber(editSavings, Number(editingUser.savings) || 0),
              dpsBalance: safePrimitiveNumber(editSavings, Number(editingUser.dpsBalance) || 0),
              monthlySavingsTarget: safePrimitiveNumber(editMonthlySavingsTarget, Number(editingUser.monthlySavingsTarget) || 0),
              yearlySavingsTargets: editYearlySavingsTargets || editingUser.yearlySavingsTargets,
              yearlySavingsLocked: editYearlySavingsLocked || editingUser.yearlySavingsLocked,
              samityPaidMonthAmounts: editSamityPaidMonthAmounts || editingUser.samityPaidMonthAmounts,
              samityExtraInvestments: editSamityExtraInvestments || editingUser.samityExtraInvestments,
              samityProjectProfitLoss: editingUser.samityProjectProfitLoss,
              memberCategory: editMemberCategory || editingUser.memberCategory,
              samityPaidMonths: safePaidMonths,
              fineEnabled: editFineEnabled,
              samityAutoSavingsActive: editSamityAutoSavingsActive,
              samitySwitchStatus: editSamitySwitchStatus
            };
            const activeYearEval = editTrackerSelectedYear || Math.min(2050, Math.max(2026, new Date().getFullYear()));
            const sSum = getMemberSamitySummary(liveUserSnapshot, appConfig, activeYearEval);
            const effectiveFineInputNum = Math.max(0, Math.round(Number(profileFineAmountInput) || 0));

            const runProfileFineAction = async (mode: 'wallet' | 'cash' | 'set' | 'waive' | 'notice') => {
              if (isProcessingProfileFine) return;
              const amtToUse = (mode === 'waive' || mode === 'notice')
                ? 0
                : (effectiveFineInputNum > 0 ? effectiveFineInputNum : sSum.totalDueFine);
              if (mode !== 'waive' && mode !== 'set' && mode !== 'notice' && amtToUse <= 0) {
                setProfileFineFeedback({ type: 'err', text: '⚠️ কর্তন বা আদায়ের জন্য সঠিক জরিমানার পরিমাণ (৳) লিখুন।' });
                return;
              }

              const executeNow = async () => {
                setIsProcessingProfileFine(true);
                setProfileFineFeedback(null);
                try {
                  if (mode === 'notice') {
                    const res = await adminSendSamityFineNotice({
                      member: liveUserSnapshot,
                      summary: sSum,
                      customNote: profileFineReasonInput,
                      adminName: currentUser?.name || 'এডমিন'
                    });
                    setProfileFineFeedback({ type: res.success ? 'ok' : 'err', text: res.message });
                  } else if (mode === 'wallet' || mode === 'cash') {
                    const res = await adminDeductSamityFineWithNotice({
                      member: liveUserSnapshot,
                      fineAmount: amtToUse,
                      method: mode,
                      reason: profileFineReasonInput,
                      overdueMonths: sSum.overdueMonthsForFine,
                      adminName: currentUser?.name || 'এডমিন'
                    });
                    if (!res.success) {
                      setProfileFineFeedback({ type: 'err', text: res.message });
                      return;
                    }
                    if (mode === 'wallet' && typeof res.newMainBalance === 'number' && typeof setEditBalance === 'function') {
                      setEditBalance(res.newMainBalance);
                    }
                    if (typeof setEditingUser === 'function') {
                      const nowIso = new Date().toISOString();
                      const prevFines = Array.isArray(editingUser.samityPaidFines) ? [...editingUser.samityPaidFines] : [];
                      sSum.overdueMonthsForFine.forEach((om, i) => {
                        if (!prevFines.some((f: any) => f.monthKey === om.monthKey)) {
                          prevFines.push({
                            id: `fine_local_${Date.now()}_${i}`,
                            monthKey: om.monthKey,
                            monthLabel: `${om.name} ${om.year}`,
                            amount: i === 0 && sSum.overdueMonthsForFine.length === 1 ? amtToUse : om.fineAmount,
                            daysLate: om.daysLate,
                            paidAt: nowIso,
                            method: mode
                          });
                        }
                      });
                      const updatedFrozenLocal = Array.isArray(editingUser.samityFrozenFines)
                        ? editingUser.samityFrozenFines.map((ff: any) => ff && ff.status === 'due' ? { ...ff, status: 'paid' as const } : ff)
                        : editingUser.samityFrozenFines;
                      setEditingUser({
                        ...editingUser,
                        balance: mode === 'wallet' && typeof res.newMainBalance === 'number' ? res.newMainBalance : editingUser.balance,
                        mainBalance: mode === 'wallet' && typeof res.newMainBalance === 'number' ? res.newMainBalance : editingUser.mainBalance,
                        samityDueFine: 0,
                        samityDueFineReason: '',
                        samityPaidFines: prevFines,
                        samityFrozenFines: updatedFrozenLocal,
                        totalSamityFinePaid: (Number(editingUser.totalSamityFinePaid) || 0) + amtToUse
                      });
                    }
                    setProfileFineAmountInput('');
                    setProfileFineFeedback({ type: 'ok', text: res.message });
                  } else if (mode === 'set') {
                    const res = await adminSetMemberDueFineWithNotice({
                      member: liveUserSnapshot,
                      dueFineAmount: effectiveFineInputNum,
                      reason: profileFineReasonInput,
                      sendNotice: true,
                      waiveAutoFines: false
                    });
                    if (!res.success) {
                      setProfileFineFeedback({ type: 'err', text: res.message });
                      return;
                    }
                    if (typeof setEditingUser === 'function') {
                      setEditingUser({
                        ...editingUser,
                        samityDueFine: effectiveFineInputNum,
                        samityDueFineReason: profileFineReasonInput.trim()
                      });
                    }
                    setProfileFineFeedback({ type: 'ok', text: res.message });
                  } else {
                    const res = await adminSetMemberDueFineWithNotice({
                      member: liveUserSnapshot,
                      dueFineAmount: 0,
                      reason: profileFineReasonInput || 'এডমিন কর্তৃক জরিমানা মওকুফ করা হয়েছে',
                      sendNotice: true,
                      waiveAutoFines: true,
                      overdueMonths: sSum.overdueMonthsForFine
                    });
                    if (!res.success) {
                      setProfileFineFeedback({ type: 'err', text: res.message });
                      return;
                    }
                    if (typeof setEditingUser === 'function') {
                      const nowIso = new Date().toISOString();
                      const prevFines = Array.isArray(editingUser.samityPaidFines) ? [...editingUser.samityPaidFines] : [];
                      sSum.overdueMonthsForFine.forEach((om, i) => {
                        if (!prevFines.some((f: any) => f.monthKey === om.monthKey)) {
                          prevFines.push({
                            id: `fine_waive_local_${Date.now()}_${i}`,
                            monthKey: om.monthKey,
                            monthLabel: `${om.name} ${om.year}`,
                            amount: 0,
                            daysLate: om.daysLate,
                            paidAt: nowIso,
                            method: 'waived'
                          });
                        }
                      });
                      const updatedFrozenWaive = Array.isArray(editingUser.samityFrozenFines)
                        ? editingUser.samityFrozenFines.map((ff: any) => ff && ff.status === 'due' ? { ...ff, status: 'waived' as const } : ff)
                        : editingUser.samityFrozenFines;
                      setEditingUser({
                        ...editingUser,
                        samityDueFine: 0,
                        samityDueFineReason: '',
                        samityPaidFines: prevFines,
                        samityFrozenFines: updatedFrozenWaive
                      });
                    }
                    setProfileFineAmountInput('');
                    setProfileFineFeedback({ type: 'ok', text: res.message });
                  }
                } finally {
                  setIsProcessingProfileFine(false);
                }
              };

              if (typeof requestConfirm === 'function') {
                const titleMap = {
                  wallet: '⚡ ওয়ালেট থেকে জরিমানা কর্তন ও নোটিশ',
                  cash: '✅ নগদ জরিমানা আদায় ও নোটিশ',
                  set: '📌 বকেয়া জরিমানা নির্ধারণ ও নোটিশ',
                  waive: '🛡️ বকেয়া জরিমানা মওকুফ (৳০)',
                  notice: '📩 বিলম্ব জরিমানা সতর্কতা নোটিশ'
                };
                const bodyMap = {
                  wallet: `সদস্য ${editingUser.name}-এর মেইন ওয়ালেট থেকে ৳${amtToUse.toLocaleString('bn-BD')} টাকা জরিমানা কর্তন করে ইনবক্সে অটো নোটিশ পাঠাতে চান?`,
                  cash: `সদস্য ${editingUser.name}-এর ৳${amtToUse.toLocaleString('bn-BD')} টাকা জরিমানা নগদ আদায় হিসেবে সংরক্ষণ ও ইনবক্সে নোটিশ পাঠাতে চান?`,
                  set: `সদস্য ${editingUser.name}-এর প্রোফাইলে ৳${effectiveFineInputNum.toLocaleString('bn-BD')} টাকা বকেয়া জরিমানা সেট করে ইনবক্সে নোটিশ পাঠাতে চান?`,
                  waive: `সদস্য ${editingUser.name}-এর সকল বকেয়া জরিমানা মওকুফ (৳০) করে ইনবক্সে নোটিশ পাঠাতে চান?`,
                  notice: `সদস্য ${editingUser.name}-এর ইনবক্সে বকেয়া জরিমানা সংক্রান্ত সতর্কতা নোটিশ পাঠাতে চান?`
                };
                requestConfirm(titleMap[mode], bodyMap[mode], executeNow, {
                  confirmLabel: mode === 'notice' ? '🔒 পিন দিয়ে নোটিশ পাঠান' : '🔒 পিন দিয়ে নিশ্চিত করুন',
                  requirePin: true
                });
              } else {
                await executeNow();
              }
            };

            return (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl border-2 border-emerald-300 bg-gradient-to-br from-emerald-50 via-white to-teal-50/70 p-2.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] font-black text-emerald-900 leading-tight">
                        💚 {activeYearEval} সঞ্চয় ও মোট পুঁজি
                      </span>
                      <span className="text-[8px] font-black bg-emerald-600 text-white px-1.5 py-0.5 rounded shrink-0">
                        {activeYearEval} সাল
                      </span>
                    </div>
                    <div className="mt-1">
                      <div className="text-base sm:text-lg font-black font-mono tabular-nums text-emerald-950">
                        ৳{sSum.selectedYearSummary.yearTotalDeposit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                      <div className="mt-1 space-y-0.5 text-[9.5px] font-bold text-emerald-800">
                        <div className="flex items-center justify-between">
                          <span>সর্বমোট (সব বছর + ইনভেস্ট):</span>
                          <span className="font-mono font-black text-teal-900">৳{sSum.lifetimeTotalWithInvest.toLocaleString('en-US')}</span>
                        </div>
                        <div className="flex items-center justify-between text-amber-800">
                          <span>এক্সট্রা ({activeYearEval} / মোট):</span>
                          <span className="font-mono font-black">৳{sSum.selectedYearSummary.yearExtraInvest.toLocaleString('en-US')} / ৳{sSum.totalExtraInvest.toLocaleString('en-US')}</span>
                        </div>
                        <div className="flex items-center justify-between text-slate-700">
                          <span>{activeYearEval} মাসিক কিস্তি:</span>
                          <span className="font-mono font-black text-emerald-900">৳{sSum.selectedYearSummary.yearMonthlyRate.toLocaleString('en-US')}</span>
                        </div>
                        <div className="flex items-center justify-between pt-0.5 border-t border-emerald-200/70">
                          <span>নিট লাভ / লস:</span>
                          <span className={`font-mono font-black ${
                            sSum.profitLossSummary.netProfitLoss > 0
                              ? 'text-emerald-700'
                              : sSum.profitLossSummary.netProfitLoss < 0
                                ? 'text-rose-700'
                                : 'text-slate-600'
                          }`}>
                            {sSum.profitLossSummary.netProfitLoss > 0 ? '+' : sSum.profitLossSummary.netProfitLoss < 0 ? '-' : ''}৳{Math.abs(sSum.profitLossSummary.netProfitLoss).toLocaleString('en-US')}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border-2 border-rose-300 bg-gradient-to-br from-rose-50 via-white to-red-50/80 p-2.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] font-black text-rose-900 leading-tight">⚠️ বকেয়া ও বিলম্ব জরিমানা</span>
                      <span className="text-[8.5px] font-black bg-rose-600 text-white px-1.5 py-0.5 rounded shrink-0">
                        {sSum.activeDailyFineRate > 0 ? `+৳${sSum.activeDailyFineRate}/দিন` : `৳${sSum.dailyFineRate}/দিন`}
                      </span>
                    </div>
                    <div className="mt-1">
                      <div className="text-base sm:text-lg font-black font-mono tabular-nums text-rose-700">
                        ৳{sSum.totalDueFine.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                      <div className="mt-1 space-y-0.5 text-[9.5px] font-bold text-rose-800">
                        <div className="flex items-center justify-between">
                          <span>বকেয়া কিস্তি ({sSum.unpaidMonthsCount} মাস):</span>
                          <span className="font-mono font-black">৳{sSum.unpaidInstallmentTotal.toLocaleString('en-US')}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span>অটো জরিমানা ({sSum.totalOverdueDays} দিন):</span>
                          <span className="font-mono font-black">৳{(sSum.autoFineAmount + sSum.frozenFineAmount).toLocaleString('en-US')}</span>
                        </div>
                        <div className="flex items-center justify-between text-emerald-800 pt-0.5 border-t border-rose-200/70">
                          <span>আদায়কৃত জরিমানা:</span>
                          <span className="font-mono font-black">৳{sSum.totalPaidFine.toLocaleString('en-US')}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Admin Fine Control Box */}
                <div className="bg-rose-50/75 border border-rose-200 rounded-xl p-2.5 space-y-2 text-left">
                  <div className="flex items-center justify-between flex-wrap gap-1">
                    <span className="text-[10.5px] font-black text-rose-950">
                      🛡️ এডমিন জরিমানা কন্ট্রোল (হাজারে ৳{sSum.ratePerThousand}/দিন • ১৫ তারিখের ভিতরে পরিশোধ বাধ্যতামূলক)
                    </span>
                    {sSum.manualDueFine > 0 && (
                      <span className="text-[9px] font-black bg-amber-100 text-amber-900 border border-amber-300 px-1.5 py-0.5 rounded">
                        ম্যানুয়াল বকেয়া: ৳{sSum.manualDueFine}
                      </span>
                    )}
                  </div>

                  {(sSum.overdueMonthsForFine.length > 0 || sSum.frozenFinesDue.length > 0) && (
                    <div className="flex flex-wrap gap-1">
                      {sSum.overdueMonthsForFine.map((om) => (
                        <span key={om.monthKey} className="text-[9px] font-bold bg-white border border-rose-200 text-rose-800 px-1.5 py-0.5 rounded-md">
                          {om.name} {om.year}: {om.daysLate} দিন = ৳{om.fineAmount}
                        </span>
                      ))}
                      {sSum.frozenFinesDue.map((ff) => (
                        <span key={ff.id} className="text-[9px] font-bold bg-amber-50 border border-amber-300 text-amber-900 px-1.5 py-0.5 rounded-md">
                          🔒 {ff.monthLabel}: স্থির ৳{ff.amount}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    <div>
                      <label className="text-[9.5px] font-bold text-rose-900 block mb-0.5">জরিমানার পরিমাণ (৳)</label>
                      <input
                        type="number"
                        min={0}
                        value={profileFineAmountInput}
                        onChange={(e) => setProfileFineAmountInput(e.target.value)}
                        placeholder={sSum.totalDueFine > 0 ? String(sSum.totalDueFine) : 'পরিমাণ লিখুন'}
                        className="w-full px-2.5 py-1.5 bg-white border border-rose-300 focus:border-rose-500 rounded-lg text-xs font-mono font-black text-slate-900 outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-[9.5px] font-bold text-rose-900 block mb-0.5">কারণ / নোটিশ বার্তা (ঐচ্ছিক)</label>
                      <input
                        type="text"
                        value={profileFineReasonInput}
                        onChange={(e) => setProfileFineReasonInput(e.target.value)}
                        placeholder="যেমন: ১৫ তারিখের পর কিস্তি বিলম্ব জরিমানা"
                        className="w-full px-2.5 py-1.5 bg-white border border-rose-300 focus:border-rose-500 rounded-lg text-xs font-bold text-slate-900 outline-none"
                      />
                    </div>
                  </div>

                  {/* 5 Fine Action Buttons (Single 1x5 row on all screens) */}
                  <div className="grid grid-cols-5 gap-1 sm:gap-1.5">
                    <button
                      type="button"
                      disabled={isProcessingProfileFine}
                      onClick={() => runProfileFineAction('notice')}
                      title="সতর্কতা নোটিশ"
                      className="min-w-0 py-1.5 px-0.5 sm:px-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-[8.5px] sm:text-[10px] font-black rounded-lg transition cursor-pointer shadow-2xs flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1 leading-tight text-center"
                    >
                      <span className="shrink-0">📩</span>
                      <span className="line-clamp-2 sm:truncate">সতর্কতা নোটিশ</span>
                    </button>
                    <button
                      type="button"
                      disabled={isProcessingProfileFine}
                      onClick={() => runProfileFineAction('wallet')}
                      title="ওয়ালেট কর্তন ও নোটিশ"
                      className="min-w-0 py-1.5 px-0.5 sm:px-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-[8.5px] sm:text-[10px] font-black rounded-lg transition cursor-pointer shadow-2xs flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1 leading-tight text-center"
                    >
                      <span className="shrink-0">⚡</span>
                      <span className="line-clamp-2 sm:truncate">
                        {isProcessingProfileFine ? '...' : <>ওয়ালেট কর্তন<span className="hidden md:inline"> ও নোটিশ</span></>}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={isProcessingProfileFine}
                      onClick={() => runProfileFineAction('cash')}
                      title="নগদ আদায় ও নোটিশ"
                      className="min-w-0 py-1.5 px-0.5 sm:px-2 bg-[#007a5e] hover:bg-[#006e55] disabled:opacity-50 text-white text-[8.5px] sm:text-[10px] font-black rounded-lg transition cursor-pointer shadow-2xs flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1 leading-tight text-center"
                    >
                      <span className="shrink-0">✅</span>
                      <span className="line-clamp-2 sm:truncate">
                        নগদ আদায়<span className="hidden md:inline"> ও নোটিশ</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={isProcessingProfileFine}
                      onClick={() => runProfileFineAction('set')}
                      title="বকেয়া সেট ও নোটিশ"
                      className="min-w-0 py-1.5 px-0.5 sm:px-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-[8.5px] sm:text-[10px] font-black rounded-lg transition cursor-pointer shadow-2xs flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1 leading-tight text-center"
                    >
                      <span className="shrink-0">📌</span>
                      <span className="line-clamp-2 sm:truncate">
                        বকেয়া সেট<span className="hidden md:inline"> ও নোটিশ</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={isProcessingProfileFine}
                      onClick={() => runProfileFineAction('waive')}
                      title="মওকুফ (৳০)"
                      className="min-w-0 py-1.5 px-0.5 sm:px-2 bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-800 border border-slate-300 text-[8.5px] sm:text-[10px] font-black rounded-lg transition cursor-pointer shadow-2xs flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1 leading-tight text-center"
                    >
                      <span className="shrink-0">🛡️</span>
                      <span className="line-clamp-2 sm:truncate">মওকুফ (৳০)</span>
                    </button>
                  </div>

                  {profileFineFeedback && (
                    <div className={`p-2 rounded-lg text-[10.5px] font-bold border ${
                      profileFineFeedback.type === 'ok'
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                        : 'bg-rose-100 border-rose-300 text-rose-900'
                    }`}>
                      {profileFineFeedback.text}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Individual Member Fine Switch */}
          <div className="bg-emerald-50/70 border border-emerald-200 p-2.5 rounded-xl flex items-center justify-between gap-2">
            <div>
              <span className="text-xs font-black text-emerald-950 flex items-center gap-1.5">
                <span>⏰</span>
                <span>জরিমানা ধার্য সুইচ (Individual Fine Switch)</span>
              </span>
              <p className="text-[10px] text-slate-600 mt-0.5 leading-snug">
                চালু (ON) থাকলে কিস্তি বিলম্ব হলে অটো জরিমানা হবে। বন্ধ (OFF) করলে এই সদস্যের কোনো জরিমানা ধরা হবে না।
              </p>
            </div>
            <button
              type="button"
              onClick={() => { if (typeof setEditFineEnabled === 'function') setEditFineEnabled(!editFineEnabled); }}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition cursor-pointer shrink-0 shadow-xs ${
                editFineEnabled ? 'bg-emerald-600 hover:bg-emerald-700 text-white' : 'bg-rose-600 hover:bg-rose-700 text-white'
              }`}
            >
              {editFineEnabled ? '🟢 চালু (ON)' : '🔴 বন্ধ (OFF)'}
            </button>
          </div>

          {/* 50 Years Monthly Installment Tracker */}
          {(() => {
            const activeYr = editTrackerSelectedYear || Math.min(2050, Math.max(2026, new Date().getFullYear()));
            const liveRateUser: User = {
              ...editingUser,
              savings: safePrimitiveNumber(editSavings, Number(editingUser.savings) || 0),
              dpsBalance: safePrimitiveNumber(editSavings, Number(editingUser.dpsBalance) || 0),
              monthlySavingsTarget: safePrimitiveNumber(editMonthlySavingsTarget, Number(editingUser.monthlySavingsTarget) || 0),
              yearlySavingsTargets: editYearlySavingsTargets || editingUser.yearlySavingsTargets,
              yearlySavingsLocked: editYearlySavingsLocked || editingUser.yearlySavingsLocked,
              samityPaidMonthAmounts: editSamityPaidMonthAmounts || editingUser.samityPaidMonthAmounts,
              samityExtraInvestments: editSamityExtraInvestments || editingUser.samityExtraInvestments,
              memberCategory: editMemberCategory || editingUser.memberCategory,
              samityPaidMonths: safePaidMonths
            };
            const activeYearRate = getUserMonthlyInstallmentRate(liveRateUser, activeYr);
            const activeYearLocked = isYearMonthlyRateLockedByMember(liveRateUser, activeYr);
            const configuredYearKeys = Object.keys(editYearlySavingsTargets || {}).sort();

            const handleAdminSaveYearRate = async () => {
              if (!editingUser?.uid || yearlyRateSaving) return;
              const cleanAmt = Math.round(Number(yearlyRateEditInput) || 0);
              if (cleanAmt < 100) {
                setYearlyRateFeedback({ type: 'err', text: 'কিস্তির হার কমপক্ষে ৳১০০ হতে হবে।' });
                return;
              }
              setYearlyRateSaving(true);
              setYearlyRateFeedback(null);
              try {
                const res = await adminSetMemberYearlySavingsRate({
                  member: liveRateUser,
                  year: activeYr,
                  monthlyRate: cleanAmt,
                  lockForMember: yearlyRateKeepLocked,
                  reason: yearlyRateEditReason.trim(),
                  adminName: currentUser?.name || 'এডমিন'
                });
                if (!res.success) {
                  setYearlyRateFeedback({ type: 'err', text: res.message });
                  return;
                }
                const nextTargets = {
                  ...(editYearlySavingsTargets || {}),
                  ...(res.yearlySavingsTargets || { [String(activeYr)]: cleanAmt })
                };
                const nextLocked = {
                  ...(editYearlySavingsLocked || {}),
                  ...(res.yearlySavingsLocked || { [String(activeYr)]: yearlyRateKeepLocked })
                };
                if (typeof setEditYearlySavingsTargets === 'function') setEditYearlySavingsTargets(nextTargets);
                if (typeof setEditYearlySavingsLocked === 'function') setEditYearlySavingsLocked(nextLocked);
                if (activeYr === new Date().getFullYear() && typeof setEditMonthlySavingsTarget === 'function') {
                  setEditMonthlySavingsTarget(cleanAmt);
                }
                if (typeof setEditingUser === 'function') {
                  setEditingUser({
                    ...editingUser,
                    yearlySavingsTargets: nextTargets,
                    yearlySavingsLocked: nextLocked,
                    ...(activeYr === new Date().getFullYear() ? { monthlySavingsTarget: cleanAmt } : {})
                  });
                }
                setYearlyRateEditReason('');
                setYearlyRateFeedback({ type: 'ok', text: res.message });
              } finally {
                setYearlyRateSaving(false);
              }
            };

            return (
          <div className="border-t border-emerald-100 pt-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] font-black text-emerald-950">📅 ৫০ বছরের মাসিক কিস্তি ট্র্যাকার ও বছরভিত্তিক কিস্তি নিয়ন্ত্রণ</span>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-mono font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-md">
                  {curYearPaid}/12 মাস পরিশোধিত ({activeYr})
                </span>
                <span className="text-[10px] font-mono font-bold text-amber-900 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
                  {activeYr} কিস্তি: ৳{activeYearRate.toLocaleString('en-US')}
                </span>
              </div>
            </div>

            {/* Year Selector Strip */}
            <div className="flex items-center gap-1.5 bg-emerald-50/60 border border-emerald-200 p-1.5 rounded-lg">
              <div className="flex items-center gap-1 overflow-x-auto pb-0.5 scrollbar-thin flex-1 text-[10px]">
                {SAMITY_YEARS.map(yr => {
                  const yrPaid = getYearPaidCount(yr);
                  const isSelected = yr === activeYr;
                  const isCurrent = yr === new Date().getFullYear();

                  return (
                    <button
                      key={yr}
                      type="button"
                      onClick={() => setEditTrackerSelectedYear(yr)}
                      className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono tabular-nums transition shrink-0 cursor-pointer ${
                        isSelected
                          ? 'bg-[#008769] text-white ring-1 ring-emerald-400 font-black shadow-2xs'
                          : yrPaid === 12
                            ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                            : yrPaid > 0
                              ? 'bg-amber-50 text-amber-900 border border-amber-300'
                              : 'bg-white border border-slate-200 text-slate-600 hover:border-emerald-400 hover:text-emerald-800'
                      }`}
                    >
                      {yr}{isCurrent ? '*' : ''}
                    </button>
                  );
                })}
              </div>
              <select
                value={activeYr}
                onChange={(e) => setEditTrackerSelectedYear(Number(e.target.value))}
                className="bg-white border border-emerald-300 text-emerald-950 font-mono font-bold text-[10px] px-1.5 py-0.5 rounded focus:outline-none cursor-pointer shrink-0"
              >
                {SAMITY_YEARS.map(yr => (
                  <option key={yr} value={yr}>{yr} সাল</option>
                ))}
              </select>
            </div>

            {/* Admin Per-Year Installment Rate Editor Card (Never affects other years!) */}
            <div className="bg-teal-50/80 border border-teal-300 rounded-xl p-2.5 space-y-2">
              <div className="flex items-center justify-between flex-wrap gap-1.5">
                <span className="text-[11px] font-black text-teal-950 flex items-center gap-1">
                  ⚙️ {activeYr} সালের (জানু–ডিসে) মাসিক কিস্তির হার পরিবর্তন (এডমিন)
                </span>
                <span className={`text-[9px] font-black px-2 py-0.5 rounded-full border inline-flex items-center gap-1 ${
                  activeYearLocked
                    ? 'bg-amber-100 text-amber-950 border-amber-300'
                    : 'bg-emerald-100 text-emerald-900 border-emerald-300'
                }`}>
                  <Lock className="w-2.5 h-2.5" />
                  {activeYearLocked ? 'মেম্বার লক করা' : 'মেম্বার আনলক (সেট করতে পারবে)'}
                </span>
              </div>

              {configuredYearKeys.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[9px] font-bold text-slate-600">নির্ধারিত বছরসমূহ:</span>
                  {configuredYearKeys.map((yk) => (
                    <button
                      key={yk}
                      type="button"
                      onClick={() => setEditTrackerSelectedYear(Number(yk))}
                      className={`text-[9px] font-mono font-black px-1.5 py-0.5 rounded border cursor-pointer ${
                        Number(yk) === activeYr
                          ? 'bg-teal-700 text-white border-teal-800'
                          : 'bg-white text-teal-900 border-teal-200 hover:bg-teal-100'
                      }`}
                    >
                      {yk}: ৳{Number(editYearlySavingsTargets[yk] || 0).toLocaleString('en-US')}
                    </button>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5 items-end">
                <div className="sm:col-span-4">
                  <label className="text-[9px] font-black text-teal-900 block mb-0.5">
                    {activeYr} কিস্তির পরিমাণ (৳/মাস)
                  </label>
                  <div className="flex gap-1">
                    <input
                      type="number"
                      min={100}
                      step={100}
                      value={yearlyRateEditInput}
                      onChange={(e) => setYearlyRateEditInput(e.target.value)}
                      className="w-full px-2 py-1.5 bg-white border border-teal-300 rounded-lg text-xs font-mono font-black text-slate-900 focus:outline-none focus:ring-1 focus:ring-teal-600"
                    />
                  </div>
                </div>
                <div className="sm:col-span-4">
                  <label className="text-[9px] font-black text-teal-900 block mb-0.5">
                    পরিবর্তনের কারণ / নোট (ঐচ্ছিক)
                  </label>
                  <input
                    type="text"
                    value={yearlyRateEditReason}
                    onChange={(e) => setYearlyRateEditReason(e.target.value)}
                    placeholder={`যেমন: ${activeYr} সালে কিস্তি বৃদ্ধি`}
                    className="w-full px-2 py-1.5 bg-white border border-teal-300 rounded-lg text-[11px] font-bold text-slate-900 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-4 flex flex-col gap-1">
                  <label className="flex items-center gap-1 text-[9.5px] font-bold text-teal-950 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={yearlyRateKeepLocked}
                      onChange={(e) => setYearlyRateKeepLocked(e.target.checked)}
                      className="rounded text-teal-700"
                    />
                    <span>মেম্বারের জন্য {activeYr} লক রাখুন</span>
                  </label>
                  <button
                    type="button"
                    disabled={yearlyRateSaving}
                    onClick={handleAdminSaveYearRate}
                    className="w-full py-1.5 px-2.5 bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-[10.5px] font-black rounded-lg transition cursor-pointer shadow-2xs"
                  >
                    {yearlyRateSaving ? 'সংরক্ষণ হচ্ছে...' : `💾 ${activeYr} কিস্তি সেট ও নোটিশ পাঠান`}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-1">
                {[1000, 2000, 3000, 5000, 10000].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setYearlyRateEditInput(String(amt))}
                    className="px-2 py-0.5 bg-white hover:bg-teal-100 border border-teal-200 rounded text-[9.5px] font-mono font-black text-teal-900 cursor-pointer"
                  >
                    ৳{amt.toLocaleString('en-US')}
                  </button>
                ))}
                <span className="text-[9px] font-semibold text-teal-800 ml-1 self-center">
                  * শুধু {activeYr} সালের কিস্তি পরিবর্তিত হবে; আগের/পরের বছরের হিসাব অক্ষত থাকবে।
                </span>
              </div>

              {yearlyRateFeedback && (
                <div className={`p-1.5 rounded-lg text-[10px] font-bold border ${
                  yearlyRateFeedback.type === 'ok'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                    : 'bg-rose-50 border-rose-300 text-rose-900'
                }`}>
                  {yearlyRateFeedback.text}
                </div>
              )}
            </div>

            {/* Tracker Quick Actions */}
            <div className="flex flex-wrap items-center justify-between gap-1.5 bg-emerald-50/80 border border-emerald-200 p-1.5 rounded-lg text-[10px]">
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    const targetRate = Math.max(1, activeYearRate);
                    const curMainBal = safePrimitiveNumber(editBalance, 0);
                    const curSavingsVal = safePrimitiveNumber(editSavings, 0);
                    const unpaidMonths = SAMITY_MONTHS.filter(m => {
                      const yearKey = `${activeYr}-${m.id}`;
                      return !safePaidMonths.some((k: string) => {
                        const norm = k.replace('_', '-');
                        return norm === yearKey || (activeYr === 2026 && (norm === `2026-${m.id}` || norm === m.id));
                      });
                    });
                    if (unpaidMonths.length === 0) {
                      setTrackerToast({ type: 'ok', text: `ℹ️ ${activeYr} সালের ১২টি মাসই ইতিমধ্যে পরিশোধিত আছে।` });
                      return;
                    }
                    const totalNeeded = unpaidMonths.length * targetRate;
                    if (curMainBal < totalNeeded) {
                      setTrackerToast({ type: 'err', text: `⚠️ মেইন ব্যালেন্স পর্যাপ্ত নয়! প্রয়োজন ৳${totalNeeded.toLocaleString('en-US')}, বর্তমান ব্যালেন্স ৳${curMainBal.toLocaleString('en-US')}।` });
                      return;
                    }
                    const yearMonthKeys = SAMITY_MONTHS.map(m => `${activeYr}-${m.id}`);
                    const nextAmounts: Record<string, number> = { ...(editSamityPaidMonthAmounts || {}) };
                    unpaidMonths.forEach((m) => {
                      nextAmounts[`${activeYr}-${m.id}`] = targetRate;
                    });
                    setEditSamityPaidMonths(normalizePaidMonthsArray([...safePaidMonths, ...yearMonthKeys]));
                    if (typeof setEditSamityPaidMonthAmounts === 'function') setEditSamityPaidMonthAmounts(nextAmounts);
                    setEditBalance(Math.max(0, curMainBal - totalNeeded));
                    setEditSavings(curSavingsVal + totalNeeded);
                    setTrackerToast({ type: 'ok', text: `✅ ${activeYr} সালের ${unpaidMonths.length}টি মাস পরিশোধিত করা হয়েছে (সংরক্ষণে ক্লিক করুন)।` });
                  }}
                  className="px-2 py-0.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded transition cursor-pointer"
                >
                  ✅ ১২ মাস পরিশোধিত
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const curMainBal = safePrimitiveNumber(editBalance, 0);
                    const curSavingsVal = safePrimitiveNumber(editSavings, 0);
                    const paidMonthsInYear = SAMITY_MONTHS.filter(m => {
                      const yearKey = `${activeYr}-${m.id}`;
                      return safePaidMonths.some((k: string) => {
                        const norm = k.replace('_', '-');
                        return norm === yearKey || (activeYr === 2026 && (norm === `2026-${m.id}` || norm === m.id));
                      });
                    });
                    if (paidMonthsInYear.length === 0) {
                      setTrackerToast({ type: 'err', text: `ℹ️ ${activeYr} সালে কোনো পরিশোধিত মাস নেই।` });
                      return;
                    }
                    const nextAmounts: Record<string, number> = { ...(editSamityPaidMonthAmounts || {}) };
                    const totalRefund = paidMonthsInYear.reduce((sum, m) => {
                      const amt = getPaidMonthAmountForUser(liveRateUser, activeYr, m.id);
                      delete nextAmounts[`${activeYr}-${m.id}`];
                      if (activeYr === 2026) delete nextAmounts[m.id];
                      return sum + amt;
                    }, 0);
                    const prefix = `${activeYr}-`;
                    const filtered = safePaidMonths.filter((k: string) => {
                      const norm = k.replace('_', '-');
                      return !norm.startsWith(prefix) && (activeYr !== 2026 || !SAMITY_MONTHS.some(m => m.id === norm || `2026-${m.id}` === norm));
                    });
                    setEditSamityPaidMonths(normalizePaidMonthsArray(filtered));
                    if (typeof setEditSamityPaidMonthAmounts === 'function') setEditSamityPaidMonthAmounts(nextAmounts);
                    setEditBalance(curMainBal + totalRefund);
                    setEditSavings(Math.max(0, curSavingsVal - totalRefund));
                    setTrackerToast({ type: 'ok', text: `🧹 ${activeYr} সালের ${paidMonthsInYear.length}টি মাস বকেয়া করে ৳${totalRefund.toLocaleString('en-US')} মেইন ব্যালেন্সে ফেরত দেওয়া হয়েছে।` });
                  }}
                  className="px-2 py-0.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 font-bold rounded transition cursor-pointer"
                >
                  🧹 সকল মাস বকেয়া (ফেরত)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const totalPaidAllYears = safePaidMonths.reduce((sum, key) => {
                      const norm = String(key || '').toLowerCase().replace('_', '-');
                      const parts = norm.split('-');
                      const yr = parts.length >= 2 && /^\d{4}$/.test(parts[0]) ? Number(parts[0]) : 2026;
                      const mPart = parts.length >= 2 && /^\d{4}$/.test(parts[0]) ? parts[1] : norm;
                      return sum + getPaidMonthAmountForUser(liveRateUser, yr, mPart);
                    }, 0);
                    const extraTotal = getMemberTotalExtraInvestments(liveRateUser);
                    const totalRequiredSavings = totalPaidAllYears + extraTotal;
                    const curSavingsVal = safePrimitiveNumber(editSavings, 0);
                    const curMainBal = safePrimitiveNumber(editBalance, 0);
                    const diff = totalRequiredSavings - curSavingsVal;
                    if (diff === 0) {
                      setTrackerToast({ type: 'ok', text: `✅ হিসাব নিখুঁত আছে! কিস্তি ৳${totalPaidAllYears.toLocaleString('en-US')} + এক্সট্রা ৳${extraTotal.toLocaleString('en-US')} = ৳${totalRequiredSavings.toLocaleString('en-US')}` });
                      return;
                    }
                    const newMainBal = diff > 0 ? Math.max(0, curMainBal - diff) : curMainBal + Math.abs(diff);
                    setEditSavings(totalRequiredSavings);
                    setEditBalance(newMainBal);
                    setTrackerToast({ type: 'ok', text: `⚖️ রিকনসিল সম্পন্ন! সঞ্চয়: ৳${totalRequiredSavings.toLocaleString('en-US')} | মেইন: ৳${newMainBal.toLocaleString('en-US')}` });
                  }}
                  className="px-2 py-0.5 bg-teal-600 hover:bg-teal-700 text-white font-bold rounded transition cursor-pointer"
                >
                  ⚖️ ব্যালেন্স রিকনসিল
                </button>
              </div>
              <span className="font-mono font-black text-emerald-900">
                মোট সঞ্চয়: ৳{safePrimitiveNumber(editSavings, 0).toLocaleString('en-US')}
              </span>
            </div>

            {trackerToast && (
              <div className={`p-2 rounded-lg text-[10px] font-bold border ${
                trackerToast.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-rose-50 border-rose-300 text-rose-900'
              }`}>
                {trackerToast.text}
              </div>
            )}

            {/* 12 Months Interactive Grid */}
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-12 gap-1">
              {SAMITY_MONTHS.map((m, idx) => {
                const yearKey = `${activeYr}-${m.id}`;
                const isPaid = safePaidMonths.some((k: string) => {
                  const norm = k.replace('_', '-');
                  return norm === yearKey || (activeYr === 2026 && (norm === `2026-${m.id}` || norm === m.id));
                });
                const monthDisplayAmt = isPaid
                  ? getPaidMonthAmountForUser(liveRateUser, activeYr, m.id, idx)
                  : activeYearRate;

                const toggleMonth = () => {
                  const targetRate = Math.max(1, activeYearRate);
                  const curMainBal = safePrimitiveNumber(editBalance, 0);
                  const curSavingsVal = safePrimitiveNumber(editSavings, 0);
                  const nextAmounts: Record<string, number> = { ...(editSamityPaidMonthAmounts || {}) };

                  if (isPaid) {
                    const refundAmt = getPaidMonthAmountForUser(liveRateUser, activeYr, m.id, idx);
                    const updated = safePaidMonths.filter((k: string) => {
                      const norm = k.replace('_', '-');
                      return norm !== yearKey && (activeYr !== 2026 || (norm !== `2026-${m.id}` && norm !== m.id));
                    });
                    delete nextAmounts[yearKey];
                    if (activeYr === 2026) delete nextAmounts[m.id];
                    setEditSamityPaidMonths(normalizePaidMonthsArray(updated));
                    if (typeof setEditSamityPaidMonthAmounts === 'function') setEditSamityPaidMonthAmounts(nextAmounts);
                    setEditBalance(curMainBal + refundAmt);
                    setEditSavings(Math.max(0, curSavingsVal - refundAmt));
                    setTrackerToast(null);
                  } else {
                    if (curMainBal < targetRate) {
                      setTrackerToast({ type: 'err', text: `⚠️ "${m.name} ${activeYr}" পরিশোধ করতে মেইন ব্যালেন্সে ৳${targetRate.toLocaleString('en-US')} প্রয়োজন (বর্তমান: ৳${curMainBal.toLocaleString('en-US')})।` });
                      return;
                    }
                    nextAmounts[yearKey] = targetRate;
                    setEditSamityPaidMonths(normalizePaidMonthsArray([...safePaidMonths, yearKey]));
                    if (typeof setEditSamityPaidMonthAmounts === 'function') setEditSamityPaidMonthAmounts(nextAmounts);
                    setEditBalance(Math.max(0, curMainBal - targetRate));
                    setEditSavings(curSavingsVal + targetRate);
                    setTrackerToast(null);
                  }
                };

                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={toggleMonth}
                    className={`p-1 rounded-lg border text-center transition cursor-pointer flex flex-col items-center justify-between min-h-[46px] ${
                      isPaid
                        ? 'bg-emerald-50 border-emerald-400 text-emerald-950 ring-1 ring-emerald-200 hover:bg-emerald-100'
                        : 'bg-rose-50/70 border-rose-200 text-rose-950 hover:bg-rose-100/80'
                    }`}
                    title={`${m.name} ${activeYr}: ক্লিক করে টগল করুন`}
                  >
                    <span className="text-[10px] font-black text-slate-900 truncate w-full">{m.name}</span>
                    <span className={`text-[8.5px] font-black px-1 py-0.2 rounded w-full truncate ${isPaid ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'}`}>
                      {isPaid ? '✓ পরিশোধিত' : '✕ বকেয়া'}
                    </span>
                    <span className={`text-[8.5px] font-mono tabular-nums font-bold ${isPaid ? 'text-emerald-800' : 'text-rose-800'}`}>
                      ৳{monthDisplayAmt.toLocaleString('en-US')}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* 🚀 ৪টি এক্সট্রা ইনভেস্ট নিয়ন্ত্রণ প্যানেল (কিস্তির নিচে হুবহু সদস্য অ্যাপের ডিজাইনে) */}
            <div className="bg-amber-50/70 border border-amber-300 rounded-xl p-2.5 space-y-2 mt-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[11px] font-black text-amber-950">
                    🚀 {editTrackerSelectedYear || 2026} সালের এক্সট্রা ইনভেস্ট নিয়ন্ত্রণ (সর্বোচ্চ ৪ বার / বছর)
                  </span>
                  <span className="text-[9px] font-bold bg-amber-600 text-white px-1.5 py-0.5 rounded-full">
                    এডমিন মাস, খাত ও বিস্তারিত লিখবেন
                  </span>
                </div>
                <span className="text-[10px] font-mono font-black bg-gradient-to-r from-rose-600 to-amber-600 text-white px-2 py-0.5 rounded-md shadow-2xs">
                  মোট {editTrackerSelectedYear || 2026} এক্সট্রা জমা: ৳{selectedYearExtraTotal.toLocaleString('en-US')}
                </span>
              </div>

              {/* 4-Column Card Matrix matching Member View */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {SAMITY_QUARTERLY_MONTHS.map((q) => {
                  const st = getAdminExtraSlotState(editTrackerSelectedYear || 2026, q.id);
                  const isEditingThis = activeExtraSlotId === q.id;

                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => openExtraSlotEditor(q.id)}
                      className={`p-1.5 rounded-lg border text-center transition cursor-pointer flex flex-col items-center justify-between min-h-[68px] ${
                        isEditingThis
                          ? 'ring-2 ring-amber-600 border-amber-600 bg-white shadow-sm'
                          : st.isPaid
                            ? 'bg-emerald-50 border-emerald-400 text-emerald-950 hover:bg-emerald-100/70'
                            : (st.sector || st.details || st.customMonth || st.assignedAmt > 0)
                              ? 'bg-amber-100/70 border-amber-400 text-amber-950 hover:bg-amber-100'
                              : 'bg-white border-amber-200 text-slate-800 hover:border-amber-400'
                      }`}
                    >
                      <div className="flex items-center justify-between w-full px-0.5 gap-1">
                        <span className="text-[9.5px] font-black truncate">{q.name}</span>
                        {st.customMonth ? (
                          <span className="text-[8px] font-black bg-emerald-700 text-white px-1 rounded truncate max-w-[60px]">
                            {st.customMonth}
                          </span>
                        ) : (
                          <span className="text-[8px] font-bold text-slate-400">মাস নেই</span>
                        )}
                      </div>

                      <div className="my-1 w-full px-0.5 space-y-0.5">
                        {st.displayAmt > 0 && (
                          <div className={`text-[10px] font-mono font-black leading-none ${st.isPaid ? 'text-emerald-700' : 'text-rose-700'}`}>
                            {st.isPaid ? `✓ ৳${st.displayAmt.toLocaleString('en-US')}` : `বাকি: ৳${st.displayAmt.toLocaleString('en-US')}`}
                          </div>
                        )}
                        {st.sector ? (
                          <div className="text-[8px] font-bold text-emerald-900 truncate" title={st.sector}>
                            🏷️ {st.sector}
                          </div>
                        ) : (
                          <div className="text-[8px] font-medium text-slate-400">খাত সেট করুন</div>
                        )}
                        {st.details && (
                          <div className="text-[7.5px] text-slate-600 truncate" title={st.details}>
                            📝 {st.details}
                          </div>
                        )}
                      </div>

                      <span
                        className={`text-[8px] font-black px-1.5 py-0.5 rounded w-full truncate ${
                          st.isPaid
                            ? 'bg-emerald-600 text-white'
                            : (st.sector || st.details || st.assignedAmt > 0)
                              ? 'bg-amber-600 text-white'
                              : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {st.isPaid ? '✓ পরিশোধিত' : (st.sector || st.details || st.assignedAmt > 0) ? '⏳ বাকি (জমা দিতে হবে)' : '✏️ লিখুন ও সেট করুন'}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Inline Admin Editor for Selected Extra Invest Slot */}
              {activeExtraSlotId && (() => {
                const activeSt = getAdminExtraSlotState(editTrackerSelectedYear || 2026, activeExtraSlotId);
                return (
                <div className="bg-white border-2 border-amber-400 rounded-xl p-2.5 space-y-2 shadow-sm">
                  <div className="flex items-center justify-between border-b border-amber-100 pb-1.5 gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[11px] font-black text-amber-950">
                        ✏️ {editTrackerSelectedYear || 2026} — {SAMITY_QUARTERLY_MONTHS.find((q) => q.id === activeExtraSlotId)?.name || activeExtraSlotId} সম্পাদনা
                      </span>
                      {activeSt.isPaid && activeSt.entry?.addedBy === 'member' && (
                        <span className="text-[9px] font-black bg-indigo-50 text-indigo-800 border border-indigo-200 px-1.5 py-0.5 rounded-full">
                          👤 সদস্য ১ বার সাবমিট (এডমিন এডিট/নিয়ন্ত্রণ সচল)
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveExtraSlotId(null)}
                      className="text-[10px] font-black text-slate-500 hover:text-slate-800 px-1.5 py-0.5 rounded bg-slate-100 cursor-pointer"
                    >
                      ✕ বন্ধ করুন
                    </button>
                  </div>

                  {/* Prominent 2-Button Status Toggle */}
                  <div className="space-y-1.5">
                    <label className="block text-[9.5px] font-black text-slate-700">
                      ✅ জমার অবস্থা নির্বাচন করুন:
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setExtraSlotStatus('paid')}
                        className={`px-2 py-1.5 rounded-lg border text-[10px] font-black transition cursor-pointer ${
                          extraSlotStatus === 'paid'
                            ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs'
                            : 'bg-emerald-50/70 text-emerald-900 border-emerald-200 hover:bg-emerald-100'
                        }`}
                      >
                        ✅ পরিশোধিত (মোট এক্সট্রা ও সঞ্চয়ে যোগ)
                      </button>
                      <button
                        type="button"
                        onClick={() => setExtraSlotStatus('unpaid')}
                        className={`px-2 py-1.5 rounded-lg border text-[10px] font-black transition cursor-pointer ${
                          extraSlotStatus === 'unpaid'
                            ? 'bg-amber-600 text-white border-amber-700 shadow-xs'
                            : 'bg-amber-50/70 text-amber-950 border-amber-200 hover:bg-amber-100'
                        }`}
                      >
                        ⏳ সদস্য জমা দিবে (বকেয়া)
                      </button>
                    </div>
                    {extraSlotStatus === 'unpaid' && (
                      <div className="bg-amber-50 border border-amber-300 rounded-lg px-2 py-1.5 text-[9.5px] font-bold text-amber-950">
                        ⚠️ &quot;সদস্য জমা দিবে (বকেয়া)&quot; সিলেক্ট করা আছে — সদস্য নিজে জমা না দেওয়া পর্যন্ত এই টাকা মোট এক্সট্রা জমায় (৳০.০০ থাকবে) যোগ হবে না। সরাসরি জমা হিসেবে দেখাতে &quot;✅ পরিশোধিত&quot; চাপুন।
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2">
                    <div>
                      <label className="block text-[9.5px] font-black text-slate-700 mb-0.5">
                        📅 মাসের নাম (ঐচ্ছিক — খালি রাখলে মাস দেখাবে না)
                      </label>
                      <input
                        type="text"
                        value={extraSlotCustomMonth}
                        onChange={(e) => setExtraSlotCustomMonth(e.target.value)}
                        placeholder="মাসের নাম লিখুন (ঐচ্ছিক)"
                        className="w-full px-2 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-[11px] font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-amber-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[9.5px] font-black text-slate-700 mb-0.5">
                        🏷️ কোন খাতে ইনভেস্ট করেছে? *
                      </label>
                      <input
                        type="text"
                        value={extraSlotSector}
                        onChange={(e) => setExtraSlotSector(e.target.value)}
                        placeholder="ইনভেস্টের খাত বা কারণ লিখুন"
                        className="w-full px-2 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-[11px] font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-amber-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[9.5px] font-black text-slate-700 mb-0.5">
                        💰 টাকার পরিমাণ (৳)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={extraSlotAmount}
                        onChange={(e) => setExtraSlotAmount(e.target.value)}
                        placeholder="টাকার পরিমাণ লিখুন"
                        className="w-full px-2 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-[11px] font-mono font-black text-slate-900 focus:outline-none focus:ring-1 focus:ring-amber-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[9.5px] font-black text-slate-700 mb-0.5">
                        📆 তারিখ
                      </label>
                      <input
                        type="date"
                        value={extraSlotDate}
                        onChange={(e) => setExtraSlotDate(e.target.value)}
                        className="w-full px-2 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-[10.5px] font-mono font-bold text-slate-900"
                      />
                    </div>
                  </div>

                  {/* Quick sector chips */}
                  <div className="flex flex-wrap gap-1">
                    {['জমি ক্রয়', 'স্বর্ণ ক্রয়', 'ব্যবসা ও ট্রেডিং', 'এগ্রো খামার', 'সুপার শপ', 'অন্যান্য প্রজেক্ট'].map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => setExtraSlotSector(chip)}
                        className={`px-2 py-0.5 rounded text-[9.5px] font-bold border transition cursor-pointer ${
                          extraSlotSector === chip
                            ? 'bg-amber-600 text-white border-amber-700'
                            : 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
                        }`}
                      >
                        {chip}
                      </button>
                    ))}
                  </div>

                  {/* Admin detailed write-up */}
                  <div>
                    <label className="block text-[9.5px] font-black text-slate-700 mb-0.5">
                      📝 বিস্তারিত বিবরণ (কী কারণে ও কোথায় ইনভেস্ট হলো — সদস্য নিজের স্ক্রিনে দেখতে পারবে)
                    </label>
                    <textarea
                      rows={2}
                      value={extraSlotDetails}
                      onChange={(e) => setExtraSlotDetails(e.target.value)}
                      placeholder="বিস্তারিত বিবরণ লিখুন..."
                      className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-[11px] font-medium text-slate-900 focus:outline-none focus:ring-1 focus:ring-amber-500"
                    />
                  </div>

                  {extraSlotToast && (
                    <div
                      className={`p-2 rounded-lg text-[10px] font-bold border ${
                        extraSlotToast.type === 'ok'
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                          : 'bg-rose-50 border-rose-300 text-rose-900'
                      }`}
                    >
                      {extraSlotToast.text}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
                    <button
                      type="button"
                      disabled={extraSlotSaving}
                      onClick={handleClearExtraSlotDirect}
                      className="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 rounded-lg text-[10px] font-black transition cursor-pointer disabled:opacity-50"
                    >
                      🗑️ খালি / মুছুন
                    </button>
                    <button
                      type="button"
                      disabled={extraSlotSaving}
                      onClick={() => handleSaveExtraSlotDirect()}
                      className="px-3.5 py-1.5 bg-[#008769] hover:bg-[#006e55] text-white rounded-lg text-[10.5px] font-black transition shadow-xs cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{extraSlotSaving ? 'সংরক্ষণ হচ্ছে...' : '💾 ইনভেস্ট সেভ ও মেম্বারকে নোটিফিকেশন পাঠান'}</span>
                    </button>
                  </div>
                </div>
                );
              })()}
            </div>

            {/* 📊 প্রজেক্টভিত্তিক লাভ ও লস (Profit / Loss CRUD) নিয়ন্ত্রণ প্যানেল */}
            {(() => {
              const plSummary = getSamityProfitLossSummary(editingUser);

              const handleSubmitProfitLoss = async () => {
                const nameClean = plProjectName.trim();
                const amtClean = Math.round(Number(plAmount) || 0);
                if (!nameClean) {
                  setPlFeedback({ type: 'err', text: 'প্রজেক্টের নাম লিখুন।' });
                  return;
                }
                if (amtClean <= 0) {
                  setPlFeedback({ type: 'err', text: 'সঠিক টাকার পরিমাণ (৳) লিখুন।' });
                  return;
                }
                if (!editingUser?.uid) return;
                setPlSaving(true);
                setPlFeedback(null);
                try {
                  const res = await adminSaveMemberProjectProfitLoss({
                    member: editingUser,
                    action: plEditingId ? 'update' : 'add',
                    entryId: plEditingId || undefined,
                    entry: {
                      projectName: nameClean,
                      type: plType,
                      amount: amtClean,
                      year: plYear,
                      date: plDate,
                      note: plNote.trim()
                    },
                    adminName: currentUser?.name || 'এডমিন'
                  });
                  if (!res.success) {
                    setPlFeedback({ type: 'err', text: res.message });
                    return;
                  }
                  if (typeof setEditingUser === 'function') {
                    setEditingUser({
                      ...editingUser,
                      samityProjectProfitLoss: res.entries || [],
                      profitsBalance: res.netProfitLoss ?? 0
                    });
                  }
                  setPlEditingId(null);
                  setPlProjectName('');
                  setPlAmount('');
                  setPlNote('');
                  setPlFeedback({ type: 'ok', text: res.message });
                } finally {
                  setPlSaving(false);
                }
              };

              const handleDeleteProfitLossEntry = async (entry: SamityProjectProfitLossEntry) => {
                if (!editingUser?.uid) return;
                setPlSaving(true);
                setPlFeedback(null);
                try {
                  const res = await adminSaveMemberProjectProfitLoss({
                    member: editingUser,
                    action: 'delete',
                    entryId: entry.id,
                    adminName: currentUser?.name || 'এডমিন'
                  });
                  if (!res.success) {
                    setPlFeedback({ type: 'err', text: res.message });
                    return;
                  }
                  if (typeof setEditingUser === 'function') {
                    setEditingUser({
                      ...editingUser,
                      samityProjectProfitLoss: res.entries || [],
                      profitsBalance: res.netProfitLoss ?? 0
                    });
                  }
                  setPlFeedback({ type: 'ok', text: res.message });
                } finally {
                  setPlSaving(false);
                }
              };

              return (
                <div className="bg-emerald-50/70 border border-emerald-300 rounded-xl p-2.5 space-y-2.5 mt-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-[11px] font-black text-emerald-950 flex items-center gap-1.5">
                      <LineChart className="w-3.5 h-3.5 text-emerald-700" />
                      <span>প্রজেক্টভিত্তিক লাভ / লস (Profit & Loss) নিয়ন্ত্রণ</span>
                    </span>
                    <div className="flex items-center gap-1.5 text-[10px] font-mono font-black flex-wrap">
                      <span className="bg-emerald-100 text-emerald-900 border border-emerald-300 px-2 py-0.5 rounded">
                        লাভ: +৳{plSummary.totalProfit.toLocaleString('en-US')}
                      </span>
                      <span className="bg-rose-100 text-rose-900 border border-rose-300 px-2 py-0.5 rounded">
                        লস: -৳{plSummary.totalLoss.toLocaleString('en-US')}
                      </span>
                      <span className={`px-2 py-0.5 rounded border ${
                        plSummary.netProfitLoss >= 0
                          ? 'bg-teal-700 text-white border-teal-800'
                          : 'bg-rose-700 text-white border-rose-800'
                      }`}>
                        নিট: {plSummary.netProfitLoss > 0 ? '+' : plSummary.netProfitLoss < 0 ? '-' : ''}৳{Math.abs(plSummary.netProfitLoss).toLocaleString('en-US')}
                      </span>
                    </div>
                  </div>

                  {/* Add / Edit Profit Loss Form */}
                  <div className="bg-white border border-emerald-200 rounded-xl p-2.5 space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <div className="sm:col-span-4">
                        <label className="block text-[9.5px] font-black text-slate-700 mb-0.5">প্রজেক্টের নাম *</label>
                        <input
                          type="text"
                          value={plProjectName}
                          onChange={(e) => setPlProjectName(e.target.value)}
                          placeholder="যেমন: গাজীপুর জমি প্রজেক্ট"
                          className="w-full px-2 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-[11px] font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-600"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[9.5px] font-black text-slate-700 mb-0.5">ধরন *</label>
                        <select
                          value={plType}
                          onChange={(e) => setPlType(e.target.value as 'profit' | 'loss')}
                          className={`w-full px-2 py-1.5 border rounded-lg text-[11px] font-black cursor-pointer ${
                            plType === 'profit'
                              ? 'bg-emerald-50 border-emerald-400 text-emerald-900'
                              : 'bg-rose-50 border-rose-400 text-rose-900'
                          }`}
                        >
                          <option value="profit">📈 লাভ (+)</option>
                          <option value="loss">📉 লস (-)</option>
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[9.5px] font-black text-slate-700 mb-0.5">টাকা (৳) *</label>
                        <input
                          type="number"
                          min={1}
                          value={plAmount}
                          onChange={(e) => setPlAmount(e.target.value)}
                          placeholder="5000"
                          className="w-full px-2 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-[11px] font-mono font-black text-slate-900 focus:outline-none"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[9.5px] font-black text-slate-700 mb-0.5">বছর ও তারিখ</label>
                        <div className="flex gap-1">
                          <select
                            value={plYear}
                            onChange={(e) => setPlYear(Number(e.target.value))}
                            className="w-1/2 px-1.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-[10px] font-mono font-bold"
                          >
                            {SAMITY_YEARS.map((y) => (
                              <option key={y} value={y}>{y}</option>
                            ))}
                          </select>
                          <input
                            type="date"
                            value={plDate}
                            onChange={(e) => setPlDate(e.target.value)}
                            className="w-1/2 px-1 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-[10px] font-mono font-bold"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                      <input
                        type="text"
                        value={plNote}
                        onChange={(e) => setPlNote(e.target.value)}
                        placeholder="মন্তব্য / বিবরণ (ঐচ্ছিক)... সদস্য অ্যাপে প্রজেক্টের সাথে দেখা যাবে"
                        className="flex-1 px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-[11px] font-medium text-slate-900 focus:outline-none"
                      />
                      <div className="flex items-center gap-1.5 shrink-0">
                        {plEditingId && (
                          <button
                            type="button"
                            onClick={() => {
                              setPlEditingId(null);
                              setPlProjectName('');
                              setPlAmount('');
                              setPlNote('');
                            }}
                            className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[10.5px] font-black cursor-pointer"
                          >
                            বাতিল
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={plSaving}
                          onClick={handleSubmitProfitLoss}
                          className="px-3 py-1.5 bg-[#008769] hover:bg-[#006e55] disabled:opacity-50 text-white rounded-lg text-[10.5px] font-black flex items-center gap-1 cursor-pointer shadow-2xs"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>{plSaving ? 'সংরক্ষণ হচ্ছে...' : plEditingId ? 'আপডেট ও নোটিশ পাঠান' : 'লাভ/লস যোগ ও নোটিশ'}</span>
                        </button>
                      </div>
                    </div>

                    {plFeedback && (
                      <div className={`p-1.5 rounded-lg text-[10px] font-bold border ${
                        plFeedback.type === 'ok'
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                          : 'bg-rose-50 border-rose-300 text-rose-900'
                      }`}>
                        {plFeedback.text}
                      </div>
                    )}
                  </div>

                  {/* Entries List */}
                  {plSummary.entries.length > 0 && (
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
                      {plSummary.entries.map((entry) => {
                        const isProfit = entry.type === 'profit';
                        return (
                          <div
                            key={entry.id}
                            className={`p-2 rounded-lg border flex items-center justify-between gap-2 ${
                              isProfit ? 'bg-white border-emerald-200' : 'bg-rose-50/70 border-rose-200'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className={`inline-flex items-center gap-0.5 text-[8.5px] font-black px-1.5 py-0.2 rounded-full ${
                                  isProfit ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
                                }`}>
                                  {isProfit ? <TrendingUp className="w-2.5 h-2.5" /> : <TrendingDown className="w-2.5 h-2.5" />}
                                  {isProfit ? 'লাভ (+)' : 'লস (-)'}
                                </span>
                                <span className="text-[11px] font-black text-slate-900 truncate">{entry.projectName}</span>
                                <span className="text-[9.5px] font-mono font-bold text-slate-500">
                                  ({entry.year || '-'} • {entry.date || ''})
                                </span>
                              </div>
                              {entry.note && (
                                <p className="text-[10px] font-medium text-slate-600 truncate">{entry.note}</p>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className={`text-xs font-mono font-black ${
                                isProfit ? 'text-emerald-800' : 'text-rose-800'
                              }`}>
                                {isProfit ? '+' : '-'}৳{(Number(entry.amount) || 0).toLocaleString('en-US')}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setPlEditingId(entry.id);
                                  setPlProjectName(entry.projectName);
                                  setPlType(entry.type);
                                  setPlAmount(String(entry.amount));
                                  setPlYear(Number(entry.year) || new Date().getFullYear());
                                  setPlDate(entry.date || new Date().toISOString().split('T')[0]);
                                  setPlNote(entry.note || '');
                                }}
                                className="p-1 bg-slate-100 hover:bg-emerald-100 text-slate-700 rounded cursor-pointer"
                                title="সম্পাদনা"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={plSaving}
                                onClick={() => handleDeleteProfitLossEntry(entry)}
                                className="p-1 bg-rose-50 hover:bg-rose-200 text-rose-700 rounded cursor-pointer"
                                title="মুছুন"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
          );
          })()}
        </section>

        {/* ========================================================================= */}
        {/* ৪. 👤 সদস্যের ব্যক্তিগত তথ্য ও কেওয়াইসি (Basic Identity + KYC Unified) */}
        {/* ========================================================================= */}
        <section id="sec-personal" className="bg-white border border-emerald-200 p-3 rounded-xl text-slate-900 shadow-xs space-y-2.5 text-left scroll-mt-2">
          <div className="flex items-center justify-between flex-wrap gap-1.5 border-b border-emerald-100 pb-2">
            <h4 className="text-xs font-black text-emerald-950 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-md bg-emerald-700 text-white text-[10px] font-black flex items-center justify-center">৪</span>
              <UserIcon className="w-3.5 h-3.5 text-emerald-700" />
              <span>সদস্যের ব্যক্তিগত তথ্য ও কেওয়াইসি (Basic & KYC)</span>
            </h4>
            <label className="flex items-center gap-1.5 text-[10px] font-bold text-slate-700 bg-slate-100 px-2 py-1 rounded-lg border border-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(editHasSetProfile)}
                onChange={(e) => setEditHasSetProfile(e.target.checked)}
                className="rounded text-emerald-600"
              />
              <span>🔒 প্রোফাইল লক (সদস্য নিজে এডিট করতে পারবে না)</span>
            </label>
          </div>

          {/* Core Account Identity */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2">
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">সদস্যের পূর্ণ নাম <span className="text-rose-500">*</span></label>
              <input
                type="text"
                required
                value={editUserName || ''}
                onChange={(e) => setEditUserName(e.target.value)}
                placeholder="নাম লিখুন"
                className="w-full px-2.5 py-1.5 bg-slate-50 focus:bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">মেম্বার সিরিয়াল আইডি</label>
              <input
                type="text"
                required
                value={editUserMemberId || ''}
                onChange={(e) => setEditUserMemberId(e.target.value.toUpperCase())}
                placeholder="BNB00000001"
                className="w-full px-2.5 py-1.5 bg-emerald-50/60 focus:bg-white border border-emerald-400 rounded-lg text-xs font-mono font-black text-emerald-950 uppercase focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">মোবাইল নম্বর (Phone)</label>
              <input
                type="text"
                value={editUserPhone || ''}
                onChange={(e) => setEditUserPhone(e.target.value)}
                placeholder="01700000000"
                className="w-full px-2.5 py-1.5 bg-slate-50 focus:bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">📧 লগইন ইমেইল (Gmail)</label>
              <input
                type="email"
                value={editEmail || ''}
                onChange={(e) => setEditEmail(e.target.value.trim().toLowerCase())}
                placeholder="member@gmail.com"
                className="w-full px-2.5 py-1.5 bg-slate-50 focus:bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
            </div>
          </div>

          {/* Personal & KYC Fields */}
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">পিতার নাম</label>
              <input type="text" value={editFatherName || ''} onChange={(e) => setEditFatherName(e.target.value)} placeholder="পিতার নাম" className="w-full px-2 py-1.5 bg-slate-50 focus:bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-emerald-500" />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">মাতার নাম</label>
              <input type="text" value={editMotherName || ''} onChange={(e) => setEditMotherName(e.target.value)} placeholder="মাতার নাম" className="w-full px-2 py-1.5 bg-slate-50 focus:bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-emerald-500" />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">জাতীয় পরিচয়পত্র (NID)</label>
              <input type="text" value={editNid || ''} onChange={(e) => setEditNid(e.target.value)} placeholder="NID নম্বর" className="w-full px-2 py-1.5 bg-slate-50 focus:bg-white border border-slate-200 rounded-lg text-xs font-mono font-bold text-slate-800 outline-none focus:ring-1 focus:ring-emerald-500" />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">জন্ম তারিখ (DOB)</label>
              <input type="text" value={editDob || ''} onChange={(e) => setEditDob(e.target.value)} placeholder="DD/MM/YYYY" className="w-full px-2 py-1.5 bg-slate-50 focus:bg-white border border-slate-200 rounded-lg text-xs font-mono font-bold text-slate-800 outline-none focus:ring-1 focus:ring-emerald-500" />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">পেশা</label>
              <input type="text" value={editOccupation || ''} onChange={(e) => setEditOccupation(e.target.value)} placeholder="ব্যবসা / চাকুরি" className="w-full px-2 py-1.5 bg-slate-50 focus:bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-emerald-500" />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">জরুরী মোবাইল</label>
              <input type="text" value={editAlternatePhone || ''} onChange={(e) => setEditAlternatePhone(e.target.value)} placeholder="বিকল্প নম্বর" className="w-full px-2 py-1.5 bg-slate-50 focus:bg-white border border-slate-200 rounded-lg text-xs font-mono font-bold text-slate-800 outline-none focus:ring-1 focus:ring-emerald-500" />
            </div>
          </div>

          {/* Address Fields */}
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">বিভাগ</label>
              <input type="text" value={editDivision || ''} onChange={(e) => setEditDivision(e.target.value)} placeholder="বিভাগ" className="w-full px-2 py-1.5 bg-slate-50 focus:bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-emerald-500" />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">জেলা</label>
              <input type="text" value={editDistrict || ''} onChange={(e) => setEditDistrict(e.target.value)} placeholder="জেলা" className="w-full px-2 py-1.5 bg-slate-50 focus:bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-emerald-500" />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">উপজেলা / থানা</label>
              <input type="text" value={editThana || ''} onChange={(e) => setEditThana(e.target.value)} placeholder="থানা" className="w-full px-2 py-1.5 bg-slate-50 focus:bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-emerald-500" />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">পোস্ট অফিস / গ্রাম</label>
              <input type="text" value={editPostOffice || ''} onChange={(e) => setEditPostOffice(e.target.value)} placeholder="পোস্ট অফিস" className="w-full px-2 py-1.5 bg-slate-50 focus:bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-emerald-500" />
            </div>
            <div className="col-span-2">
              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">পূর্ণাঙ্গ স্থায়ী ঠিকানা</label>
              <input type="text" value={editFullAddress || ''} onChange={(e) => setEditFullAddress(e.target.value)} placeholder="গ্রাম, রোড, বাড়ি নম্বর, ডাকঘর..." className="w-full px-2 py-1.5 bg-slate-50 focus:bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-emerald-500" />
            </div>
          </div>
        </section>

        {/* ========================================================================= */}
        {/* ৫. 👥 মনোনীত নমিনি তালিকা ও তথ্য (ONE Unified Serial Section — No Duplicates!) */}
        {/* ========================================================================= */}
        {(() => {
          const maxNominees = editMemberCategory === 'owner' ? 3 : editMemberCategory === 'shareholder' ? 2 : 1;
          const canAddMore = unifiedNominees.length < maxNominees;

          return (
            <section id="sec-nominees" className="bg-white border border-amber-300/90 p-3 rounded-xl text-slate-900 shadow-xs space-y-2.5 text-left scroll-mt-2">
              <div className="flex items-center justify-between flex-wrap gap-1.5 border-b border-amber-100 pb-2">
                <h4 className="text-xs font-black text-amber-950 flex items-center gap-1.5">
                  <span className="w-5 h-5 rounded-md bg-amber-600 text-white text-[10px] font-black flex items-center justify-center">৫</span>
                  <Users className="w-3.5 h-3.5 text-amber-700" />
                  <span>মনোনীত নমিনি তালিকা ও তথ্য ({unifiedNominees.length} / {maxNominees} জন)</span>
                </h4>
                <span className="text-[10px] bg-amber-50 text-amber-900 border border-amber-200 font-bold px-2 py-0.5 rounded-md">
                  ক্যাটাগরি সীমা: সর্বোচ্চ {maxNominees} জন (সব নমিনি একসাথে সিরিয়াল)
                </span>
              </div>

              {/* Serial List of All Nominees */}
              {unifiedNominees.length > 0 ? (
                <div className="space-y-1.5">
                  {unifiedNominees.map((nom, nIdx) => {
                    const isEditingThis = editingNomIdx === nIdx;
                    if (isEditingThis) {
                      return (
                        <div key={nom.id || nIdx} className="bg-amber-50/80 border border-amber-300 p-2 rounded-xl space-y-2">
                          <div className="text-[10px] font-black text-amber-950">নমিনি #{nIdx + 1} সম্পাদনা করুন</div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                            <input
                              type="text"
                              value={editNomDraft.name}
                              onChange={(e) => setEditNomDraft({ ...editNomDraft, name: e.target.value })}
                              placeholder="নমিনির নাম *"
                              className="px-2 py-1 bg-white border border-amber-300 rounded-lg text-xs font-bold text-slate-900 outline-none"
                            />
                            <input
                              type="text"
                              value={editNomDraft.relation}
                              onChange={(e) => setEditNomDraft({ ...editNomDraft, relation: e.target.value })}
                              placeholder="সম্পর্ক"
                              className="px-2 py-1 bg-white border border-amber-300 rounded-lg text-xs font-bold text-slate-900 outline-none"
                            />
                            <input
                              type="tel"
                              value={editNomDraft.phone}
                              onChange={(e) => setEditNomDraft({ ...editNomDraft, phone: e.target.value })}
                              placeholder="মোবাইল নম্বর"
                              className="px-2 py-1 bg-white border border-amber-300 rounded-lg text-xs font-mono font-bold text-slate-900 outline-none"
                            />
                            <input
                              type="text"
                              value={editNomDraft.nid}
                              onChange={(e) => setEditNomDraft({ ...editNomDraft, nid: e.target.value })}
                              placeholder="NID নম্বর"
                              className="px-2 py-1 bg-white border border-amber-300 rounded-lg text-xs font-mono font-bold text-slate-900 outline-none"
                            />
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                if (!editNomDraft.name.trim()) return;
                                const updated = unifiedNominees.map((item, idx) =>
                                  idx === nIdx
                                    ? {
                                        ...item,
                                        name: editNomDraft.name.trim(),
                                        relation: editNomDraft.relation.trim(),
                                        phone: editNomDraft.phone.trim(),
                                        nid: editNomDraft.nid.trim()
                                      }
                                    : item
                                );
                                syncNomineesState(updated);
                                setEditingNomIdx(null);
                              }}
                              className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[10px] font-black flex items-center gap-1 cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                              <span>আপডেট করুন</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingNomIdx(null)}
                              className="px-2.5 py-1 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-[10px] font-bold cursor-pointer"
                            >
                              বাতিল
                            </button>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div key={nom.id || nIdx} className="bg-amber-50/40 border border-amber-200 p-2 rounded-xl flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-6 h-6 rounded-full bg-amber-600 text-white text-[10.5px] font-black flex items-center justify-center shrink-0">
                            {nIdx + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-black text-slate-900 text-xs">{nom.name || 'নাম নেই'}</span>
                              {nom.relation && (
                                <span className="text-[10px] font-bold bg-amber-100 text-amber-900 px-1.5 py-0.2 rounded">
                                  {nom.relation}
                                </span>
                              )}
                              {nIdx === 0 && (
                                <span className="text-[9px] font-black bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded">
                                  প্রধান নমিনি
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-600 font-mono mt-0.5 flex items-center gap-2.5 flex-wrap">
                              <span>📞 {nom.phone || 'নম্বর নেই'}</span>
                              <span>🪪 NID: {nom.nid || 'নেই'}</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingNomIdx(nIdx);
                              setEditNomDraft({
                                name: nom.name || '',
                                relation: nom.relation || '',
                                phone: nom.phone || '',
                                nid: nom.nid || ''
                              });
                            }}
                            className="p-1.5 text-emerald-700 hover:bg-emerald-50 border border-emerald-200 rounded-lg transition cursor-pointer"
                            title="নমিনি এডিট করুন"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const updated = unifiedNominees.filter((_, idx) => idx !== nIdx);
                              syncNomineesState(updated);
                            }}
                            className="p-1.5 text-rose-600 hover:bg-rose-50 border border-rose-200 rounded-lg transition cursor-pointer"
                            title="নমিনি মুছুন"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500 italic bg-slate-50 p-2.5 rounded-lg border border-slate-200 text-center">
                  এখনো কোনো নমিনি যুক্ত করা হয়নি। নিচের ফর্ম থেকে নমিনি যুক্ত করুন।
                </p>
              )}

              {/* Add New Nominee Form */}
              {canAddMore && (
                <div className="pt-2 border-t border-amber-100 space-y-2">
                  <span className="text-[10.5px] font-black text-amber-950 block">➕ নতুন নমিনি যুক্ত করুন (নমিনি #{unifiedNominees.length + 1})</span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    <input
                      type="text"
                      value={adminNomName}
                      onChange={(e) => setAdminNomName(e.target.value)}
                      placeholder="নমিনির পূর্ণ নাম *"
                      className="px-2.5 py-1.5 bg-slate-50 focus:bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-900 outline-none focus:ring-1 focus:ring-amber-500"
                    />
                    <input
                      type="text"
                      value={adminNomRel}
                      onChange={(e) => setAdminNomRel(e.target.value)}
                      placeholder="সম্পর্ক (স্ত্রী/মাতা/ভাই)"
                      className="px-2.5 py-1.5 bg-slate-50 focus:bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-900 outline-none focus:ring-1 focus:ring-amber-500"
                    />
                    <input
                      type="tel"
                      value={adminNomPhone}
                      onChange={(e) => setAdminNomPhone(e.target.value)}
                      placeholder="মোবাইল নম্বর"
                      className="px-2.5 py-1.5 bg-slate-50 focus:bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-900 outline-none focus:ring-1 focus:ring-amber-500"
                    />
                    <input
                      type="text"
                      value={adminNomNid}
                      onChange={(e) => setAdminNomNid(e.target.value)}
                      placeholder="জাতীয় পরিচয়পত্র (NID)"
                      className="px-2.5 py-1.5 bg-slate-50 focus:bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-900 outline-none focus:ring-1 focus:ring-amber-500"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={!adminNomName.trim()}
                    onClick={() => {
                      if (!adminNomName.trim()) return;
                      const newNom = {
                        id: `nom_${Date.now()}`,
                        name: adminNomName.trim(),
                        relation: adminNomRel.trim(),
                        phone: adminNomPhone.trim(),
                        nid: adminNomNid.trim()
                      };
                      syncNomineesState([...unifiedNominees, newNom]);
                      setAdminNomName('');
                      setAdminNomRel('');
                      setAdminNomPhone('');
                      setAdminNomNid('');
                    }}
                    className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white font-black text-[11px] rounded-lg transition cursor-pointer"
                  >
                    ➕ নমিনি তালিকায় যুক্ত করুন
                  </button>
                </div>
              )}
            </section>
          );
        })()}

        {/* ========================================================================= */}
        {/* ৬. 🔐 নিরাপত্তা, ৪-ডিজিট পিন (একবার মাত্র!), ডিভাইস ও লাইভ লোকেশন */}
        {/* ========================================================================= */}
        <section id="sec-security" className="bg-white border border-emerald-200 p-3 rounded-xl text-slate-900 shadow-xs space-y-3 text-left scroll-mt-2">
          <div className="flex items-center justify-between flex-wrap gap-1.5 border-b border-emerald-100 pb-2">
            <h4 className="text-xs font-black text-emerald-950 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-md bg-emerald-700 text-white text-[10px] font-black flex items-center justify-center">৬</span>
              <KeyRound className="w-3.5 h-3.5 text-emerald-700" />
              <span>নিরাপত্তা, ৪-ডিজিট পিন, ডিভাইস ও লাইভ লোকেশন</span>
            </h4>
            <label className="flex items-center gap-1.5 text-[10px] font-bold text-slate-700 bg-emerald-50 px-2 py-1 rounded-lg border border-emerald-200 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(editDeviceLockBypassed)}
                onChange={(e) => setEditDeviceLockBypassed(e.target.checked)}
                className="rounded text-emerald-600"
              />
              <span>ডিভাইস বাইপাস (Allow Any Device)</span>
            </label>
          </div>

          {/* Per-Member Login Method Control (OTP / Password / Both / Default) */}
          {(() => {
            const hasPw = Boolean(serverSecurityInfo?.twoStepEnabled);
            const globalPolicyVal = String(serverSecurityInfo?.globalMemberLoginPolicy || 'both');
            const globalLabel =
              globalPolicyVal === 'otp' ? 'শুধু OTP' : globalPolicyVal === 'password' ? 'শুধু পাসওয়ার্ড' : 'দুইটাই';

            const handleSaveMemberLoginPolicy = async () => {
              if (!targetUserId || memberLoginPolicySaving) return;
              const cleanNewPw = memberNewPassword.trim();
              if (cleanNewPw && (cleanNewPw.length < 6 || cleanNewPw.length > 64)) {
                setMemberLoginPolicyFeedback({ type: 'err', text: 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।' });
                return;
              }
              setMemberLoginPolicySaving(true);
              setMemberLoginPolicyFeedback(null);
              try {
                const resp = await fetch(apiUrl('/api/admin/member-login-policy'), {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    ...getAdminAuthHeaders()
                  },
                  body: JSON.stringify({
                    uid: targetUserId,
                    loginMethodOverride: memberLoginOverride,
                    newPassword: cleanNewPw || undefined
                  })
                });
                const data = await resp.json().catch(() => null);
                if (!resp.ok || !data?.success) {
                  setMemberLoginPolicyFeedback({
                    type: 'err',
                    text: data?.error || data?.message || 'সেভ করতে সমস্যা হয়েছে।'
                  });
                  return;
                }
                setServerSecurityInfo((prev: any) => ({
                  ...(prev || {}),
                  loginMethodOverride: data.loginMethodOverride,
                  effectiveLoginPolicy: data.effectiveLoginPolicy,
                  twoStepEnabled: data.twoStepEnabled
                }));
                setMemberNewPassword('');
                setMemberLoginPolicyFeedback({
                  type: 'ok',
                  text: cleanNewPw
                    ? 'লগইন পদ্ধতি ও নতুন পাসওয়ার্ড সফলভাবে সেভ হয়েছে!'
                    : 'এই সদস্যের লগইন পদ্ধতি সফলভাবে আপডেট হয়েছে!'
                });
                setTimeout(() => setMemberLoginPolicyFeedback(null), 4000);
              } catch {
                setMemberLoginPolicyFeedback({ type: 'err', text: 'সার্ভারে সংযোগ করা যায়নি।' });
              } finally {
                setMemberLoginPolicySaving(false);
              }
            };

            return (
              <div className="bg-emerald-50/70 border border-emerald-300 rounded-xl p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-black text-emerald-950 flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-emerald-700" />
                    <span>এই সদস্যের লগইন পদ্ধতি কন্ট্রোল</span>
                  </div>
                  <span
                    className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${
                      hasPw
                        ? 'bg-emerald-100 border-emerald-300 text-emerald-900'
                        : 'bg-amber-100 border-amber-300 text-amber-900'
                    }`}
                  >
                    {hasPw ? 'পাসওয়ার্ড সেট আছে' : 'পাসওয়ার্ড সেট নেই'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {([
                    { id: 'default', label: `ডিফল্ট (${globalLabel})` },
                    { id: 'otp', label: 'শুধু OTP' },
                    { id: 'password', label: 'শুধু পাসওয়ার্ড' },
                    { id: 'both', label: 'দুইটাই' }
                  ] as const).map((opt) => {
                    const active = memberLoginOverride === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setMemberLoginOverride(opt.id)}
                        className={`py-1.5 px-2 rounded-lg text-[10.5px] font-black border transition cursor-pointer ${
                          active
                            ? 'bg-[#0B532C] border-[#0B532C] text-white shadow-2xs'
                            : 'bg-white border-emerald-200 text-slate-800 hover:border-emerald-500'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <input
                      type={showMemberNewPassword ? 'text' : 'password'}
                      value={memberNewPassword}
                      onChange={(e) => setMemberNewPassword(e.target.value)}
                      maxLength={64}
                      placeholder={
                        hasPw
                          ? 'নতুন পাসওয়ার্ড সেট করতে লিখুন (ঐচ্ছিক, ৬+ অক্ষর)'
                          : 'OTP না গেলে পাসওয়ার্ড সেট করে দিন (৬+ অক্ষর)'
                      }
                      className="w-full px-3 pr-9 py-1.5 bg-white border border-emerald-300 rounded-lg text-[11px] font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowMemberNewPassword((v) => !v)}
                      className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-slate-500 hover:text-emerald-700 cursor-pointer"
                      aria-label={showMemberNewPassword ? 'Hide password' : 'Show password'}
                    >
                      {showMemberNewPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={memberLoginPolicySaving}
                    onClick={handleSaveMemberLoginPolicy}
                    className="px-4 py-1.5 bg-[#0B532C] hover:bg-[#084223] disabled:opacity-60 text-white rounded-lg text-[11px] font-black cursor-pointer shrink-0 transition"
                  >
                    {memberLoginPolicySaving ? 'সেভ হচ্ছে...' : 'লগইন সেটিংস সেভ'}
                  </button>
                </div>

                {memberLoginPolicyFeedback && (
                  <div
                    className={`text-[10.5px] font-bold px-2.5 py-1.5 rounded-lg border ${
                      memberLoginPolicyFeedback.type === 'ok'
                        ? 'bg-emerald-100 border-emerald-400 text-emerald-950'
                        : 'bg-rose-50 border-rose-300 text-rose-800'
                    }`}
                  >
                    {memberLoginPolicyFeedback.text}
                  </div>
                )}
              </div>
            );
          })()}

          {/* 3-Column Unified Security Controls (SINGLE PIN BOX — No Duplicates!) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {/* 1. Single Unified 4-Digit Security PIN / App Lock Code */}
            <div className="bg-emerald-50/60 border border-emerald-300 p-2.5 rounded-xl space-y-1.5">
              <div className="flex items-center justify-between text-[10.5px] font-black text-emerald-950">
                <span>🔐 ৪-ডিজিট পিন ও অ্যাপ লক</span>
                <button
                  type="button"
                  onClick={() => showCopyFeedback(unifiedPinValue, '৪-ডিজিট পিন')}
                  className="text-emerald-700 hover:text-emerald-900 font-black flex items-center gap-0.5 text-[10px] cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  <span>কপি</span>
                </button>
              </div>
              <input
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={unifiedPinValue}
                onChange={(e) => handleUnifiedPinChange(e.target.value)}
                placeholder="4-digit PIN"
                className="w-full px-2 py-1.5 bg-white border border-emerald-400 rounded-lg text-sm font-mono tabular-nums font-black text-slate-900 text-center tracking-[0.35em] focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
              <p className="text-[9px] text-emerald-800/80 font-semibold">
                লেনদেন পিন ও অ্যাপ লক কোড একসাথে সিঙ্ক থাকবে।
              </p>
            </div>

            {/* 2. Zero Device Release & Force Logout */}
            <div className="bg-slate-50 border border-slate-200 p-2.5 rounded-xl flex flex-col justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-[10.5px] font-black text-slate-800 flex items-center gap-1">
                  <Smartphone className="w-3 h-3 text-emerald-700" />
                  <span>রেজিস্টার্ড ডিভাইস</span>
                </div>
                <div className="font-mono text-slate-700 text-[10px] bg-white px-2 py-1 rounded border border-slate-200 truncate">
                  {editCurrentDeviceId ? String(editCurrentDeviceId) : 'জিরো (ডিভাইস নেই)'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  const runRelease = () => {
                    setEditCurrentDeviceId('');
                    if (typeof setEditDeviceChangeRequested === 'function') setEditDeviceChangeRequested(false);
                    if (typeof handleReleaseAccountDeviceAndLogout === 'function') {
                      handleReleaseAccountDeviceAndLogout(editingUser || targetUserId, true);
                    }
                  };
                  if (typeof requestConfirm === 'function') {
                    requestConfirm(
                      '📱 জিরো ডিভাইস ও ফোর্স লগআউট',
                      'আপনি কি এই সদস্যের রেজিস্টার্ড ডিভাইস রিলিজ করে সব ফোন থেকে লগআউট করতে চান?',
                      runRelease,
                      { confirmLabel: '🔒 পিন দিয়ে রিলিজ করুন', requirePin: true }
                    );
                  } else {
                    runRelease();
                  }
                }}
                className="w-full py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-black text-[10.5px] rounded-lg transition cursor-pointer shadow-2xs"
              >
                📱 জিরো ডিভাইস ও ফোর্স লগআউট
              </button>
            </div>

            {/* 3. App Lock Status & Instant Unlock */}
            <div className="bg-slate-50 border border-slate-200 p-2.5 rounded-xl flex flex-col justify-between gap-2">
              <div className="space-y-0.5">
                <div className="text-[10.5px] font-black text-slate-800">🛡️ অ্যাপ লক স্ট্যাটাস</div>
                <div className={`text-xs font-black px-2 py-1 rounded border text-center ${
                  editIsAppLocked
                    ? 'bg-rose-50 border-rose-200 text-rose-700'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}>
                  {editIsAppLocked ? '🔒 বর্তমানে লকড আছে' : '🔓 আনলকড ও স্বাভাবিক'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (typeof handleAdminInstantUnlockUser === 'function') {
                    handleAdminInstantUnlockUser(editingUser);
                  }
                }}
                className="w-full py-1.5 bg-[#008769] hover:bg-[#006e55] text-white font-black text-[10.5px] rounded-lg transition cursor-pointer shadow-2xs"
              >
                🔓 তাৎক্ষণিক আনলক করুন
              </button>
            </div>
          </div>

          {/* Live Location & Complete Device Login Security Log (Admin Only) */}
          {(() => {
            const sec = serverSecurityInfo || (editingUser as any).loginSecurityInfo || {};
            const activeCountRaw =
              serverSecurityInfo?.activeDeviceCount ??
              (editingUser as any).activeSessionCount ??
              (editingUser.isLoggedIn && (editCurrentDeviceId || editingUser.activeSessionToken) ? 1 : 0);
            const activeCountNum = Number(activeCountRaw) || 0;

            const deviceNameVal = safePrimitiveString(
              sec.deviceName || (editingUser as any).deviceName,
              'লগইনে সিঙ্ক হবে'
            );
            const phoneModelVal = safePrimitiveString(
              sec.phoneModel || (editingUser as any).deviceModel,
              'লগইনে সিঙ্ক হবে'
            );
            const androidVersionVal = safePrimitiveString(
              sec.androidVersion || (editingUser as any).androidVersion,
              'N/A'
            );
            const platformVal = safePrimitiveString(sec.platform, '');
            const deviceIdVal = safePrimitiveString(
              sec.deviceId || editCurrentDeviceId || editingUser.currentDeviceId,
              'জিরো (ডিভাইস নেই)'
            );

            const userLat =
              sec.latitude ??
              editingUser.latitude ??
              (editingUser as any).lat ??
              (typeof (editingUser as any).lastLocation === 'object'
                ? ((editingUser as any).lastLocation?.latitude ?? (editingUser as any).lastLocation?.lat)
                : undefined);
            const userLng =
              sec.longitude ??
              editingUser.longitude ??
              (editingUser as any).lng ??
              (typeof (editingUser as any).lastLocation === 'object'
                ? ((editingUser as any).lastLocation?.longitude ?? (editingUser as any).lastLocation?.lng)
                : undefined);
            const hasCoords =
              userLat !== undefined &&
              userLat !== null &&
              userLng !== undefined &&
              userLng !== null &&
              !isNaN(Number(userLat)) &&
              !isNaN(Number(userLng));
            const latNum = hasCoords ? Number(userLat) : null;
            const lngNum = hasCoords ? Number(userLng) : null;

            const gpsCountryVal = sanitizeLocationText(safePrimitiveString(
              sec.country || (editingUser as any).gpsCountry || editingUser.country,
              ''
            )) || '—';
            const gpsDivisionVal = sanitizeLocationText(safePrimitiveString(
              sec.division || (editingUser as any).gpsDivision || editingUser.division,
              ''
            )) || '—';
            const gpsDistrictVal = sanitizeLocationText(safePrimitiveString(
              sec.district || (editingUser as any).gpsDistrict || editingUser.district,
              ''
            )) || '—';
            const gpsUpazilaVal = sanitizeLocationText(safePrimitiveString(
              sec.upazila || (editingUser as any).gpsUpazila || editingUser.thana,
              ''
            )) || '—';
            const gpsVillageVal = sanitizeLocationText(safePrimitiveString(
              sec.village || (editingUser as any).gpsVillage || sec.nearestArea || editingUser.village,
              ''
            )) || '—';

            const rawAddress =
              sanitizeLocationText(sec.fullAddress) ||
              sanitizeLocationText(editingUser.fullAddress) ||
              sanitizeLocationText(typeof (editingUser as any).lastLocation === 'string'
                ? (editingUser as any).lastLocation
                : (editingUser as any).lastLocation?.address) ||
              sanitizeLocationText((editingUser as any).address) ||
              [
                gpsVillageVal !== '—' ? gpsVillageVal : '',
                gpsUpazilaVal !== '—' ? gpsUpazilaVal : '',
                gpsDistrictVal !== '—' ? gpsDistrictVal : '',
                gpsDivisionVal !== '—' ? gpsDivisionVal : '',
                gpsCountryVal !== '—' ? gpsCountryVal : ''
              ]
                .filter(Boolean)
                .join(', ') ||
              'লগইনে স্বয়ংক্রিয় সিঙ্ক হবে';
            const userAddress = safePrimitiveString(rawAddress, 'লগইনে স্বয়ংক্রিয় সিঙ্ক হবে');

            const rawIp =
              sec.ipAddress ||
              editingUser.lastLoginIP ||
              (editingUser as any).ip ||
              (editingUser as any).lastIp ||
              (typeof (editingUser as any).lastLocation === 'object' ? (editingUser as any).lastLocation?.ip : '') ||
              (editingUser as any).loginIp;
            const userIp = safePrimitiveString(rawIp, 'N/A');

            const rawTime =
              sec.loginTimeFormatted ||
              sec.loginAt ||
              (editingUser as any).lastLoginTime ||
              (editingUser as any).lastLoginAt ||
              editingUser.locationLastUpdated ||
              (editingUser as any).updatedAt;
            const userLocTime =
              typeof rawTime === 'string' && /[\u0980-\u09FF]/.test(rawTime)
                ? rawTime
                : formatSafeDateTime(rawTime);
            const gpsAccNum = Number(sec.accuracy ?? (editingUser as any).gpsAccuracy ?? 0);
            const isExactSatelliteGps = Boolean(
              sec.isRealGPS === true ||
              (editingUser as any).hasRealGPS === true ||
              (gpsAccNum > 0 && gpsAccNum <= 150)
            );
            const gpsAccuracyText = !hasCoords
              ? ''
              : isExactSatelliteGps
              ? gpsAccNum > 0 && gpsAccNum <= 500
                ? `স্যাটেলাইট GPS (±${Math.round(gpsAccNum)}m)`
                : 'স্যাটেলাইট GPS'
              : 'নেটওয়ার্ক/IP আনুমানিক';
            const mapHref = hasCoords
              ? `https://www.google.com/maps?q=${latNum},${lngNum}`
              : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(userAddress)}`;

            return (
              <div className="bg-emerald-50/50 border border-emerald-200/80 p-2.5 rounded-xl space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-1.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[11px] font-black text-emerald-950 flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-emerald-700" />
                      <span>সর্বশেষ লাইভ লোকেশন ও লগইন সিকিউরিটি লগ</span>
                    </span>
                    <span
                      className={`text-[10px] font-black px-2 py-0.5 rounded-full border ${
                        activeCountNum > 0
                          ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                          : 'bg-slate-100 text-slate-600 border-slate-300'
                      }`}
                    >
                      {activeCountNum > 0
                        ? `সক্রিয় ডিভাইস: ${activeCountNum} টি`
                        : 'সক্রিয় ডিভাইস: ০ টি (লগআউট)'}
                    </span>
                  </div>
                  <a
                    href={mapHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 bg-[#008769] hover:bg-[#006e55] text-white font-bold text-[10px] px-2.5 py-1 rounded-lg transition shadow-2xs"
                  >
                    <span>🗺️ গুগল ম্যাপসে দেখুন</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                </div>

                {/* Device Details Row */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div className="space-y-0.5">
                    <div className="text-[10px] text-slate-600 font-bold">ডিভাইসের নাম</div>
                    <div className="text-slate-900 font-bold text-[11px] bg-white px-2 py-1 rounded-lg border border-emerald-200 truncate" title={deviceNameVal}>
                      {deviceNameVal}
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-[10px] text-slate-600 font-bold">ফোন মডেল</div>
                    <div className="text-slate-900 font-bold text-[11px] bg-white px-2 py-1 rounded-lg border border-emerald-200 truncate" title={phoneModelVal}>
                      {phoneModelVal}
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-[10px] text-slate-600 font-bold">Android / OS ভার্সন</div>
                    <div className="text-slate-900 font-bold text-[11px] bg-white px-2 py-1 rounded-lg border border-emerald-200 truncate" title={platformVal ? `${androidVersionVal} (${platformVal})` : androidVersionVal}>
                      {platformVal ? `${androidVersionVal} (${platformVal})` : androidVersionVal}
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-[10px] text-slate-600 font-bold flex items-center justify-between">
                      <span>ডিভাইস আইডি</span>
                      {deviceIdVal !== 'জিরো (ডিভাইস নেই)' && (
                        <button
                          type="button"
                          onClick={() => showCopyFeedback(deviceIdVal, 'ডিভাইস আইডি')}
                          className="text-emerald-700 hover:text-emerald-900 font-black flex items-center gap-0.5 text-[9.5px] cursor-pointer"
                        >
                          <Copy className="w-2.5 h-2.5" />
                          <span>কপি</span>
                        </button>
                      )}
                    </div>
                    <div className="font-mono text-slate-900 font-bold text-[10.5px] bg-white px-2 py-1 rounded-lg border border-emerald-200 truncate" title={deviceIdVal}>
                      {deviceIdVal}
                    </div>
                  </div>
                </div>

                {/* Structured GPS Address Breakdown */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  <div className="space-y-0.5">
                    <div className="text-[10px] text-slate-600 font-bold">দেশ (Country)</div>
                    <div className="text-slate-900 font-bold text-[11px] bg-white px-2 py-1 rounded-lg border border-emerald-200 truncate" title={gpsCountryVal}>
                      {gpsCountryVal}
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-[10px] text-slate-600 font-bold">বিভাগ (Division)</div>
                    <div className="text-slate-900 font-bold text-[11px] bg-white px-2 py-1 rounded-lg border border-emerald-200 truncate" title={gpsDivisionVal}>
                      {gpsDivisionVal}
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-[10px] text-slate-600 font-bold">জেলা (District)</div>
                    <div className="text-slate-900 font-bold text-[11px] bg-white px-2 py-1 rounded-lg border border-emerald-200 truncate" title={gpsDistrictVal}>
                      {gpsDistrictVal}
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-[10px] text-slate-600 font-bold">উপজেলা (Upazila)</div>
                    <div className="text-slate-900 font-bold text-[11px] bg-white px-2 py-1 rounded-lg border border-emerald-200 truncate" title={gpsUpazilaVal}>
                      {gpsUpazilaVal}
                    </div>
                  </div>
                  <div className="space-y-0.5 col-span-2 sm:col-span-1">
                    <div className="text-[10px] text-slate-600 font-bold">গ্রাম / নিকটস্থ এলাকা</div>
                    <div className="text-slate-900 font-bold text-[11px] bg-white px-2 py-1 rounded-lg border border-emerald-200 truncate" title={gpsVillageVal}>
                      {gpsVillageVal}
                    </div>
                  </div>
                </div>

                {/* Coordinates, Full Address, Login IP & Last Login Time */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="space-y-0.5">
                    <div className="text-[10px] text-slate-600 font-bold flex items-center justify-between gap-1">
                      <span>GPS কোঅর্ডিনেট</span>
                      <div className="flex items-center gap-1.5">
                        {gpsAccuracyText && (
                          <span
                            className={`text-[9px] font-extrabold ${
                              isExactSatelliteGps ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {gpsAccuracyText}
                          </span>
                        )}
                        {hasCoords && (
                          <button
                            type="button"
                            onClick={() => showCopyFeedback(`${latNum?.toFixed(6)}, ${lngNum?.toFixed(6)}`, 'GPS')}
                            className="text-emerald-700 hover:text-emerald-900 font-black flex items-center gap-0.5 text-[9.5px] cursor-pointer"
                          >
                            <Copy className="w-2.5 h-2.5" />
                            <span>কপি</span>
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="font-mono text-emerald-900 font-bold text-xs bg-white px-2 py-1 rounded-lg border border-emerald-200">
                      {hasCoords ? `${latNum?.toFixed(6)}, ${lngNum?.toFixed(6)}` : 'লগইনে সিঙ্ক হবে'}
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-[10px] text-slate-600 font-bold">সর্বশেষ পূর্ণ ঠিকানা</div>
                    <div className="text-slate-900 font-bold text-xs bg-white px-2 py-1 rounded-lg border border-emerald-200 truncate" title={userAddress}>
                      {userAddress}
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-[10px] text-slate-600 font-bold flex items-center justify-between gap-1">
                      <span>লগইন আইপি</span>
                      <span className="text-[9px] text-slate-600 font-mono truncate" title={userLocTime}>{userLocTime}</span>
                    </div>
                    <div className="font-mono text-slate-900 font-bold text-xs bg-white px-2 py-1 rounded-lg border border-emerald-200">
                      {userIp}
                    </div>
                  </div>
                </div>

                {/* All Active Connected Devices List (Admin Only — Max 5, Individual Remote Logout) */}
                {deviceActionFeedback && (
                  <div
                    className={`rounded-lg px-2.5 py-1.5 text-[10.5px] font-bold border ${
                      deviceActionFeedback.type === 'ok'
                        ? 'bg-emerald-100/90 text-emerald-900 border-emerald-300'
                        : 'bg-rose-50 text-rose-800 border-rose-300'
                    }`}
                  >
                    {deviceActionFeedback.text}
                  </div>
                )}
                {Array.isArray(sec.activeSessions) && sec.activeSessions.length > 0 && (
                  <div className="pt-2 border-t border-emerald-200/80 space-y-1.5">
                    <div className="text-[10.5px] font-black text-emerald-950 flex items-center justify-between gap-2 flex-wrap">
                      <span>সংযুক্ত সকল সক্রিয় ডিভাইস ({sec.activeSessions.length}/5)</span>
                      <span className="text-[9.5px] font-bold text-emerald-700">প্রতিটি ডিভাইস আলাদাভাবে লগআউট করা যাবে</span>
                    </div>
                    <div className="space-y-1.5">
                      {sec.activeSessions.map((d: any, idx: number) => {
                        const devKey = String(d.sessionId || d.deviceId || idx);
                        const isRevoking = revokingDeviceKey === devKey;
                        const dLat = Number(d.latitude ?? d.lat);
                        const dLng = Number(d.longitude ?? d.lng);
                        const dHasCoords =
                          Number.isFinite(dLat) &&
                          Number.isFinite(dLng) &&
                          (Math.abs(dLat) > 0.01 || Math.abs(dLng) > 0.01) &&
                          !(Math.abs(dLat - 23.8103) < 0.0001 && Math.abs(dLng - 90.4125) < 0.0001);
                        const cleanDevLoc = sanitizeLocationText(d.location || d.fullAddress || '');
                        const dAcc = Number(d.accuracy || 0);
                        const dIsRealGps = Boolean(d.isRealGPS === true || (dAcc > 0 && dAcc <= 150));
                        const devMapUrl = dHasCoords
                          ? `https://www.google.com/maps?q=${dLat},${dLng}`
                          : cleanDevLoc
                          ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(cleanDevLoc)}`
                          : '';
                        return (
                          <div
                            key={devKey}
                            className="bg-white border border-emerald-200 rounded-xl px-2.5 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-[10.5px]"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-black text-slate-900">
                                  📱 {safePrimitiveString(d.deviceName || d.phoneModel, 'Unknown Device')}
                                </span>
                                {d.isPrimary && (
                                  <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-300">
                                    মেইন ডিভাইস
                                  </span>
                                )}
                                {d.phoneModel && d.phoneModel !== d.deviceName && (
                                  <span className="text-slate-600 font-bold text-[10px]">
                                    মডেল: {safePrimitiveString(d.phoneModel, '—')}
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-600 font-medium break-words flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                {cleanDevLoc && <span>📍 {cleanDevLoc}</span>}
                                {dHasCoords && (
                                  <span className={`font-mono text-[9.5px] font-bold ${dIsRealGps ? 'text-emerald-700' : 'text-amber-700'}`}>
                                    ({dLat.toFixed(5)}, {dLng.toFixed(5)}{dIsRealGps && dAcc > 0 ? ` ±${Math.round(dAcc)}m` : ''})
                                  </span>
                                )}
                                {devMapUrl && (
                                  <a
                                    href={devMapUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-teal-700 hover:text-teal-900 underline font-black text-[9.5px] inline-flex items-center gap-0.5"
                                  >
                                    <span>ম্যাপে দেখুন</span>
                                    <ExternalLink className="w-2.5 h-2.5" />
                                  </a>
                                )}
                                {!cleanDevLoc && !dHasCoords && <span className="text-slate-400">লোকেশন পরবর্তী সিঙ্কে আসবে</span>}
                              </div>
                              <div className="text-[9.5px] text-slate-500 font-mono flex flex-wrap items-center gap-x-2">
                                {d.ipAddress && <span>IP: {d.ipAddress}</span>}
                                <span>🕒 {safePrimitiveString(d.loginTimeFormatted || formatSafeDateTime(d.loginAt), '—')}</span>
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={isRevoking}
                              onClick={() => handleAdminRevokeSingleDevice(d)}
                              className="shrink-0 self-start sm:self-center px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-300 font-black text-[10px] transition cursor-pointer disabled:opacity-60 inline-flex items-center gap-1"
                            >
                              {isRevoking ? <RefreshCw className="w-3 h-3 animate-spin" /> : null}
                              <span>{isRevoking ? 'হচ্ছে...' : 'লগআউট'}</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </section>

        {/* ========================================================================= */}
        {/* ৭. 🪪 রেশন কার্ড তথ্য (Ration Card Setup) */}
        {/* ========================================================================= */}
        <section id="sec-ration" className="bg-white border border-emerald-200 p-3 rounded-xl text-slate-900 shadow-xs space-y-2 text-left scroll-mt-2">
          <div className="flex items-center justify-between flex-wrap gap-1.5">
            <h4 className="text-xs font-black text-emerald-950 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-md bg-emerald-700 text-white text-[10px] font-black flex items-center justify-center">৭</span>
              <CreditCard className="w-3.5 h-3.5 text-emerald-700" />
              <span>রেশন কার্ড তথ্য (Ration Card Setup)</span>
            </h4>
            <div className="flex items-center gap-2">
              <span className={`text-[9.5px] font-bold px-2 py-0.5 rounded-full ${hasRationCard ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>
                {hasRationCard ? 'কার্ড আছে' : 'কার্ড নেই'}
              </span>
              <label className="inline-flex items-center cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={Boolean(editRationEnabled)}
                  onChange={(e) => setEditRationEnabled(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="relative w-8 h-4 bg-slate-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[1px] after:left-[1px] after:bg-white after:rounded-full after:h-3.5 after:w-3.5 after:transition-all peer-checked:bg-emerald-600"></div>
                <span className="ms-1.5 text-[10px] font-bold text-slate-700">সচল</span>
              </label>
            </div>
          </div>

          {editRationEnabled && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-50 p-2.5 rounded-xl border border-slate-200 text-xs">
              <div>
                <label className="block text-[9.5px] font-bold text-slate-600 mb-0.5">কার্ডধারীর নাম</label>
                <input type="text" value={editRationName || ''} onChange={(e) => setEditRationName(e.target.value)} className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800" />
              </div>
              <div>
                <label className="block text-[9.5px] font-bold text-slate-600 mb-0.5">মোবাইল</label>
                <input type="text" value={editRationPhone || ''} onChange={(e) => setEditRationPhone(e.target.value)} className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-800" />
              </div>
              <div>
                <label className="block text-[9.5px] font-bold text-slate-600 mb-0.5">কার্ড নম্বর</label>
                <input type="text" value={editRationCardNo || ''} onChange={(e) => setEditRationCardNo(e.target.value)} className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-800" />
              </div>
              <div>
                <label className="block text-[9.5px] font-bold text-slate-600 mb-0.5">রেশন কার্ড কোড (৪ ডিজিট)</label>
                <input type="text" maxLength={4} value={editRationSecurityCode || ''} onChange={(e) => setEditRationSecurityCode(e.target.value.replace(/\D/g, ''))} placeholder="1234" className="w-full px-2 py-1 bg-emerald-50 border border-emerald-300 rounded-lg text-xs font-mono font-black text-emerald-900 text-center" />
              </div>
              <div>
                <label className="block text-[9.5px] font-bold text-slate-600 mb-0.5">গ্রাম</label>
                <input type="text" value={editRationVillage || ''} onChange={(e) => setEditRationVillage(e.target.value)} className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800" />
              </div>
              <div>
                <label className="block text-[9.5px] font-bold text-slate-600 mb-0.5">উপজেলা</label>
                <input type="text" value={editRationUpazila || ''} onChange={(e) => setEditRationUpazila(e.target.value)} className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800" />
              </div>
              <div>
                <label className="block text-[9.5px] font-bold text-slate-600 mb-0.5">জেলা</label>
                <input type="text" value={editRationDistrict || ''} onChange={(e) => setEditRationDistrict(e.target.value)} className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800" />
              </div>
              <div>
                <label className="block text-[9.5px] font-bold text-slate-600 mb-0.5">ইস্যু - মেয়াদ শেষ</label>
                <input
                  type="text"
                  value={`${editRationIssueDate || ''} - ${editRationExpiryDate || ''}`}
                  onChange={(e) => {
                    const parts = e.target.value.split('-');
                    if (parts[0]) setEditRationIssueDate(parts[0].trim());
                    if (parts[1]) setEditRationExpiryDate(parts[1].trim());
                  }}
                  placeholder="2026 - 2030"
                  className="w-full px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-800"
                />
              </div>
            </div>
          )}
        </section>

        {/* ========================================================================= */}
        {/* ৮. 📜 সদস্যের নিজস্ব লেনদেন ইতিহাস (Strict UID-Isolated) */}
        {/* ========================================================================= */}
        <section id="sec-history" className="bg-white border border-emerald-200 p-3 rounded-xl text-slate-900 space-y-2 text-left shadow-xs scroll-mt-2">
          <div className="flex items-center justify-between border-b border-emerald-100 pb-2 flex-wrap gap-1.5">
            <h4 className="text-xs font-black text-emerald-950 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-md bg-emerald-700 text-white text-[10px] font-black flex items-center justify-center">৮</span>
              <History className="w-3.5 h-3.5 text-emerald-700" />
              <span>সদস্যের নিজস্ব লেনদেন ইতিহাস ({totalTxCount} টি)</span>
            </h4>
            <span className="text-[10px] font-mono tabular-nums text-emerald-900 font-black bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
              সফল মোট: ৳{totalSuccessSum.toLocaleString('en-US')}
            </span>
          </div>

          {memberTxs.length === 0 ? (
            <div className="py-5 text-center text-slate-500 text-xs font-medium bg-slate-50 rounded-xl border border-slate-200">
              এই সদস্যের এখনো কোনো লেনদেন ইতিহাস পাওয়া যায়নি।
            </div>
          ) : (
            <div className="space-y-1.5 max-h-[340px] overflow-y-auto pr-1 scrollbar-thin">
              {memberTxs.map((tx: any, idx: number) => {
                const dateStr = formatSafeDateTime(tx.createdAt || tx.date || tx.timestamp);
                const displayType = safePrimitiveString(tx.typeLabel || tx.type, 'লেনদেন');
                const displayAmount = safePrimitiveNumber(tx.amount, 0);
                const method = safePrimitiveString(tx.paymentMethod || tx.method, 'গেটেওয়ে');
                const trxId = safePrimitiveString(tx.trxId || tx.transactionId || tx.receiptNo || tx.id, 'N/A');
                const desc = safePrimitiveString(tx.description || tx.adminNote || tx.note, '');

                const isSuccessTx = tx.status === 'success' || (tx.status as any) === 'approved' || (tx.status as any) === 'completed';
                const isRejectedTx = (tx.status as any) === 'rejected' || (tx.status as any) === 'failed' || (tx.status as any) === 'canceled' || (tx.status as any) === 'cancelled';
                const isOnHoldTx = (tx.status as any) === 'on_hold' || (tx as any).status === 'hold' || (tx as any).reviewStatus === 'on_hold';
                const isPendingTx = !isSuccessTx && !isRejectedTx && !isOnHoldTx;
                const isDebit = tx.type === 'withdraw' || tx.type === 'deduct' || tx.type === 'fine' || tx.type === 'telecom_recharge' || tx.type === 'qard_withdrawal';

                return (
                  <div
                    key={`${tx.id || 'mtx'}-${idx}`}
                    className="bg-emerald-50/40 border border-emerald-200/80 p-2 rounded-xl flex items-center justify-between gap-2 text-[10px]"
                  >
                    <div className="space-y-0.5 min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-slate-900 bg-white border border-slate-200 px-1.5 py-0.2 rounded">
                          {displayType}
                        </span>
                        <span className={`text-[9px] font-black px-1.5 py-0.2 rounded ${isSuccessTx ? 'bg-emerald-100 text-emerald-900' : isOnHoldTx ? 'bg-blue-100 text-blue-900' : isPendingTx ? 'bg-amber-100 text-amber-900' : 'bg-rose-100 text-rose-900'}`}>
                          {isSuccessTx ? '🟢 সফল' : isOnHoldTx ? '⏸️ অপেক্ষমাণ' : isPendingTx ? '🟡 পেন্ডিং' : '🔴 বাতিল'}
                        </span>
                        <span className="font-mono text-teal-800 bg-teal-50 border border-teal-200 px-1 rounded text-[9px]">
                          ID: {trxId}
                        </span>
                      </div>
                      <div className="text-slate-600 flex items-center gap-2 flex-wrap text-[9.5px]">
                        <span>📅 {dateStr}</span>
                        <span>🏦 {method}</span>
                        {desc && <span className="text-slate-700 italic truncate max-w-xs">"{desc}"</span>}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`font-mono tabular-nums font-black text-xs ${
                        isRejectedTx ? 'text-slate-400 line-through' : isDebit ? 'text-rose-600' : 'text-emerald-700'
                      }`}>
                        {isDebit ? '-' : '+'}৳{displayAmount.toLocaleString('en-US')}
                      </span>

                      <button
                        type="button"
                        onClick={() => {
                          if (typeof handleAdminDeleteTransaction === 'function') {
                            handleAdminDeleteTransaction(tx.id, `${displayType} - ৳${displayAmount}`);
                          }
                        }}
                        className="p-1 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 rounded transition cursor-pointer"
                        title="লেনদেন ডিলেট করুন"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Bottom Sticky Save & Cancel Action Bar */}
        <div className="flex gap-2 pt-2 bg-white p-2.5 rounded-xl border border-emerald-200 shadow-sm sticky bottom-0 z-10">
          <button
            type="button"
            disabled={isSavingUser}
            onClick={() => setEditingUser(null)}
            className="flex-1 py-2 border border-slate-300 hover:bg-slate-100 active:bg-slate-200 text-slate-700 text-xs font-bold rounded-lg transition cursor-pointer"
          >
            ❌ বাতিল করুন
          </button>
          <button
            type="button"
            disabled={isSavingUser}
            onClick={handleSaveEditUser}
            className="flex-1 py-2 bg-[#007a5e] hover:bg-[#00664e] active:bg-[#005541] disabled:opacity-50 text-white text-xs font-black rounded-lg transition shadow cursor-pointer flex items-center justify-center gap-1.5"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{isSavingUser ? 'সংরক্ষণ হচ্ছে...' : 'সমস্ত প্রোফাইল তথ্য সংরক্ষণ করুন'}</span>
          </button>
        </div>

      </div>
    </div>
  );
}

/**
 * Exported AdminUserEditModal wrapped with AdminUserEditErrorBoundary
 */
export function AdminUserEditModal(props: any) {
  if (!props.editingUser) return null;
  return (
    <AdminUserEditErrorBoundary onClose={() => props.setEditingUser?.(null)}>
      <AdminUserEditModalContent {...props} />
    </AdminUserEditErrorBoundary>
  );
}
