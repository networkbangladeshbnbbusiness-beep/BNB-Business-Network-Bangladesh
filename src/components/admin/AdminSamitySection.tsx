import React, { useState, useEffect, useRef, useMemo } from 'react';
import { db } from '../../lib/firebase';
import { SAMITY_MONTHS, SAMITY_YEARS, getUniquePaidMonthsCount, normalizePaidMonthsArray, getEffectiveBalance } from '../../types';
import { processUserSamitySavingsAutoDeduction, processBulkSamitySavingsAutoDeduction, calculateSamityFine, getMemberSamitySummary, adminDeductSamityFineWithNotice, adminSetMemberDueFineWithNotice, adminSendSamityFineNotice, MemberSamityOverdueMonth, MemberSamitySummary, isUserMonthPaid, getSamityProfitLossSummary } from '../../lib/samitySavingsEngine';
console.log("AdminPanel: DB initialized:", !!db);
import { 
  collection, 
  getDocs, 
  getDoc,
  doc, 
  updateDoc, 
  addDoc, 
  deleteDoc, 
  setDoc,
  query, 
  orderBy,
  where,
  limit,
  onSnapshot,
  serverTimestamp,
  increment,
  runTransaction
} from 'firebase/firestore';
import { User, Transaction, Notice, Offer, BapReport, BapGroup, BapAdminRequest, AppConfig, Product, UserNotification, CompanyFundAccount, AdminBroadcastLog, QardRuleItem, QardConfig, PhoneChangeRequest, SamityPolicyConfig, SamityFineTier } from '../../types';
import { normalizeMemberId, formatBanglaAmount, normalizePhoneNumber, findUserInFirestoreByPhone, getNextSequentialMemberId, reserveUniqueMemberId, deleteUserCompletelyFromDatabase, convertBengaliToEnglishDigits, getUserCreationTimestampMs } from '../../lib/memberUtils';
import { isOfficialAdminEmail } from '../../lib/adminAccessControl';
import { sanitizeLocationText } from '../../lib/deviceSecurity';
import { sortTransactionsNewestFirst, getTxTime } from '../../lib/transactionUtils';
import { saveAppConfig, DEFAULT_QARD_CONFIG } from '../../lib/config';
import { BNBLogo } from '../BNBLogo';
import { HeaderPendingModal } from '../HeaderPendingModal';
import SamityScreen from '../SamityScreen';
import UnifiedBackButton from '../UnifiedBackButton';
import SamityAdmin from '../SamityAdmin';
import SafiPremiumShop from '../SafiPremiumShop';
import TelecomAdmin from '../TelecomAdmin';
import BNBSalaryAdmin from '../BNBSalaryAdmin';
import { HistoryRetentionSettings } from '../HistoryRetentionSettings';
import SamityInvestmentsView from '../SamityInvestmentsView';
import { runWalletEndToEndTests, TestResultItem } from '../../lib/walletTests';
import {
  getSamityMemberTier,
  isRegisteredSamityInvestor,
  isSamitySwitchOff,
  isSamitySwitchOn
} from '../../lib/samityCategory';
import AdminSectionAuditBar from './AdminSectionAuditBar';
import { 
  ExternalLink,
  ShieldCheck, 
  Users, 
  PiggyBank, 
  BadgeAlert, 
  Activity, 
  Briefcase, 
  Plus, 
  CheckCircle2, 
  XCircle, 
  Trash2, 
  Send,
  ArrowLeft, 
  RefreshCw,
  RotateCcw,
  Search,
  Lock,
  Unlock,
  Megaphone,
  Check,
  Smartphone,
  Sparkles,
  UserPlus,
  Coins,
  History,
  FolderSync,
  AlertTriangle,
  AlertCircle,
  UserCheck,
  ChevronDown,
  SlidersHorizontal,
  CheckSquare,
  Save,
  Zap,
  ListOrdered,
  Settings,
  Bell,
  BellRing,
  Menu,
  Phone,
  Shield,
  ShieldAlert,
  FileText,
  ChevronRight,
  User as UserIcon,
  List,
  TrendingUp,
  ThumbsUp,
  HelpCircle,
  Home,
  Banknote,
  Wifi,
  Upload,
  Edit3,
  X,
  Scale,
  Printer,
  Building2,
  LayoutGrid,
  HeartHandshake,
  Heart,
  ClipboardList,
  Volume2,
  ShoppingBag,
  CreditCard,
  Truck,
  Store,
  BookOpen,
  Gift,
  Sliders,
  Wallet,
  Clock,
  Eye,
  EyeOff,
  Globe,
  PlusCircle,
  Calculator,
  Receipt,
  MapPin,
  Map as MapIcon,
  Cpu,
  FileJson,
  Pencil,
  PieChart,
  Copy,
  Calendar,
  ChevronLeft,
  CalendarDays,
  LineChart
} from 'lucide-react';
import { motion } from 'motion/react';
import LeafletActiveMap from '../LeafletActiveMap';

export const copyTextToClipboard = (text: string, label: string = 'নম্বর') => {
  if (!text) return;
  const cleanText = String(text).trim();
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(cleanText).then(() => {
      alert(`✅ ${label} (${cleanText}) সফলভাবে কপি করা হয়েছে!`);
    }).catch(() => {
      fallbackCopyText(cleanText, label);
    });
  } else {
    fallbackCopyText(cleanText, label);
  }
};

const fallbackCopyText = (text: string, label: string) => {
  try {
    const textArea = document.createElement("textarea");
    textArea.value = text;
    textArea.style.position = "fixed";
    textArea.style.left = "-999999px";
    textArea.style.top = "-999999px";
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    document.execCommand('copy');
    textArea.remove();
    alert(`✅ ${label} (${text}) সফলভাবে কপি করা হয়েছে!`);
  } catch (err) {
    prompt(`নিচে আপনার ${label} টি দেওয়া হলো, ম্যানুয়ালি কপি করুন:`, text);
  }
};

export const extractNumbersFromTx = (tx: any, targetUserPhone?: string) => {
  const foundNumbers: Array<{ number: string; label: string }> = [];
  const added = new Set<string>();

  const add = (numStr: any, labelStr: string) => {
    if (!numStr) return;
    const cleaned = String(numStr).trim();
    if (cleaned && cleaned !== 'N/A' && cleaned !== 'undefined' && cleaned !== 'null' && !added.has(cleaned)) {
      added.add(cleaned);
      foundNumbers.push({ number: cleaned, label: labelStr });
    }
  };

  // 1. Primary phone/account fields
  if (tx.userPhone) add(tx.userPhone, 'মেম্বার ফোন');
  if (targetUserPhone) add(targetUserPhone, 'মেম্বার ফোন');
  if (tx.senderPhone) add(tx.senderPhone, 'প্রেরক নম্বর');
  if (tx.senderInfo) add(tx.senderInfo, 'প্রেরক নম্বর');
  if (tx.accountNumber) add(tx.accountNumber, 'একাউন্ট/প্রেরক');
  if (tx.phoneNumber) add(tx.phoneNumber, 'টার্গেট নম্বর');
  if (tx.phone) add(tx.phone, 'ফোন নম্বর');

  // 2. Extract Bangladeshi mobile numbers (013-019XXXXXXXX) from description or paymentMethod
  const textBlob = `${tx.description || ''} ${tx.paymentMethod || ''}`;
  const bdPhoneMatches = textBlob.match(/(?:01[3-9]\d{8})/g);
  if (bdPhoneMatches) {
    bdPhoneMatches.forEach(num => add(num, 'পেমেন্ট নম্বর'));
  }

  // 3. Extract 10-18 digit account numbers
  const genNumMatches = textBlob.match(/\b\d{10,18}\b/g);
  if (genNumMatches) {
    genNumMatches.forEach(num => add(num, 'একাউন্ট নম্বর'));
  }

  // 4. TrxID
  if (tx.trxId) add(tx.trxId, 'TrxID');
  else if (tx.transactionId) add(tx.transactionId, 'TrxID');
  else if (tx.receiptNo) add(tx.receiptNo, 'TrxID');

  return foundNumbers;
};

interface AdminPanelProps {
  onBack: () => void;
  currentUser: User;
  appConfig: AppConfig;
  onChangeConfig: (newConfig: AppConfig) => void;
  appLanguage?: string;
  darkMode?: boolean;
}

export interface DispatchReport {
  id: string;
  timestamp: string;
  actionType: 'bonus' | 'fine' | 'notice';
  targetType: 'all' | 'samity' | 'general' | 'agent' | 'single' | 'multi';
  targetName: string;
  targetCount: number;
  amount: number;
  reason: string;
  status: string;
}

export function AdminSamitySection(props: any) {


  const currentUser = props.currentUser || props.user || props.liveUser || {};
  const appConfig = props.appConfig || {};

  const {
    adminTab,
    y,
    text,
    users,
    setViewingGrid,
    type,
    notices,
    left,
    now,
    curYear,
    curMonthDef,
    BENGALI_MONTH_DEFS,
    isCurExempt,
    isMonthExemptedInConfig,
    key,
    getMonthExemptConfig,
    policyFormState,
    setQuickPenaltyDay,
    setQuickPenaltyNote,
    setIsQuickPenaltyModalOpen,
    setIsPolicyModalOpen,
    cfgAllowProfileSelfEdit,
    handleToggleProfileSelfEdit,
    u,
    isSubAdmin,
    setGeneralMemberFilterTab,
    generalMemberFilterTab,
    setAdminTab,
    uid,
    name,
    handleApproveUserAccount,
    handleRejectUserAccount,
    isResequencing,
    handleResequenceAllMemberIds,
    setShowAddMemberForm,
    showAddMemberForm,
    regSuccess,
    regError,
    handleManualMemberRegistration,
    newMemberName,
    setNewMemberName,
    target,
    newMemberPhone,
    setNewMemberPhone,
    newMemberPin,
    setNewMemberPin,
    newMemberId,
    setNewMemberId,
    autoGenerateMemberId,
    newRole,
    setNewRole,
    newMemberGroup,
    setNewMemberGroup,
    newMainsBal,
    setNewMainsBal,
    newTelBal,
    setNewTelBal,
    newShopBal,
    setNewShopBal,
    newSavings,
    setNewSavings,
    newDueLoan,
    setNewDueLoan,
    setRegSuccess,
    setRegError,
    generalMemberSearch,
    setGeneralMemberSearch,
    memberSortOrder,
    setMemberSortOrder,
    q,
    numA,
    numB,
    timeA,
    timeB,
    adminAgentRequests,
    img,
    getUserMainWalletBalance,
    handleApproveAppLockReset,
    handleRejectAppLockReset,
    showAppLockCodeMap,
    id,
    docId,
    setShowAppLockCodeMap,
    setCopiedAppLockUid,
    copiedAppLockUid,
    handleAdminInstantUnlockUser,
    openUserEditModal,
    handleDeleteUser,
    sectionAuditEngine,
    openSectionAuditModal,
    requestAlert,
    requestConfirm,
    requestPrompt,
    transactions
  } = props;

  const [fineSubTab, setFineSubTab] = useState<'due' | 'paid' | 'all'>('due');
  const [fineActionUid, setFineActionUid] = useState<string | null>(null);
  const [fineFeedback, setFineFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [visibleMemberLimit, setVisibleMemberLimit] = useState<number>(40);

  useEffect(() => {
    setVisibleMemberLimit(40);
  }, [generalMemberFilterTab, generalMemberSearch, fineSubTab, memberSortOrder]);

  // Real-time helper: compute automatic monthly late fine (15th free, 16th onwards auto fine) & collected fines per member
  const lateFineNow = new Date();
  const lateFineCurYear = lateFineNow.getFullYear();
  const lateFineCurMonthIdx = lateFineNow.getMonth();
  const lateFineCurDay = lateFineNow.getDate();
  const lateFineCurMonthObj = SAMITY_MONTHS[lateFineCurMonthIdx] || { id: 'jan', monthNum: 1, name: 'জানুয়ারি', short: 'Jan' };
  const lateFineCurMonthKey = `${lateFineCurYear}-${lateFineCurMonthObj.id}`;
  const lateFineCurMonthNumKey = `${lateFineCurYear}-${String(lateFineCurMonthIdx + 1).padStart(2, '0')}`;

  // Pre-index approved agent phones once so member cards do O(1) Set lookup instead of O(requests) per card
  const approvedAgentPhoneSet = useMemo(() => {
    const phones = new Set<string>();
    (adminAgentRequests || []).forEach((r: any) => {
      if (r?.status === 'approved' && r?.phone) {
        phones.add(String(r.phone));
      }
    });
    return phones;
  }, [adminAgentRequests]);

  // Pre-index approved fine transactions ONCE (O(T)) instead of scanning all transactions per user (O(U*T))
  const fineTxIndex = useMemo(() => {
    const byUid = new Map<string, any[]>();
    const byMemberId = new Map<string, any[]>();
    (transactions || []).forEach((t: any) => {
      const st = String(t?.status || '').toLowerCase();
      if (!(st === 'approved' || st === 'success' || st === 'completed' || t?.isApproved === true)) return;
      const tp = String(t?.type || '').toLowerCase();
      const cat = String(t?.category || '').toLowerCase();
      if (tp.includes('qard') || cat.includes('qard')) return;
      const lbl = String(t?.typeLabel || '');
      const desc = String(t?.description || '');
      const isFineTx =
        tp === 'samity_late_fine' ||
        tp === 'late_fine' ||
        tp === 'fine' ||
        tp === 'penalty' ||
        cat === 'fine' ||
        (tp === 'fee_payment' && (lbl.includes('জরিমানা') || desc.includes('জরিমানা')));
      if (!isFineTx) return;
      const txAmt = Math.max(0, Number(t?.amount) || 0);
      if (txAmt <= 0) return;

      const tUid = String(t?.userId || '');
      if (tUid) {
        const list = byUid.get(tUid);
        if (list) list.push(t);
        else byUid.set(tUid, [t]);
      }
      const tMid = String(t?.memberId || '');
      if (tMid) {
        const list = byMemberId.get(tMid);
        if (list) list.push(t);
        else byMemberId.set(tMid, [t]);
      }
    });
    return { byUid, byMemberId };
  }, [transactions]);

  const computeLateFineForMember = (member: any) => {
    const uid = String(member?.uid || member?.id || '');
    const memberIdStr = String(member?.memberId || '');

    // 1. Collect all paid fine records (from user.samityPaidFines + pre-indexed approved fine transactions)
    const paidList: Array<{ id: string; monthKey?: string; monthLabel: string; amount: number; paidAt: string; method: string }> = [];
    const seenFineIds = new Set<string>();
    const paidMonthKeys = new Set<string>();

    if (Array.isArray(member?.samityPaidFines)) {
      member.samityPaidFines.forEach((f: any, idx: number) => {
        const amt = Math.max(0, Number(f?.amount) || 0);
        if (amt <= 0) return;
        const fid = String(f.id || `uf_${idx}`);
        seenFineIds.add(fid);
        if (f.monthKey) paidMonthKeys.add(String(f.monthKey).toLowerCase());
        paidList.push({
          id: fid,
          monthKey: f.monthKey,
          monthLabel: f.monthLabel || f.monthKey || 'মাসিক জরিমানা',
          amount: amt,
          paidAt: f.paidAt || '',
          method: f.method === 'cash' ? 'নগদ আদায়' : f.method === 'wallet' ? 'ওয়ালেট কর্তন' : 'কিস্তির সাথে অটো'
        });
      });
    }

    const candidateTxs: any[] = [];
    const seenTxRefs = new Set<any>();
    const addCandidates = (arr?: any[]) => {
      if (!arr) return;
      for (let i = 0; i < arr.length; i++) {
        const item = arr[i];
        if (!seenTxRefs.has(item)) {
          seenTxRefs.add(item);
          candidateTxs.push(item);
        }
      }
    };
    if (uid) addCandidates(fineTxIndex.byUid.get(uid));
    if (memberIdStr) addCandidates(fineTxIndex.byMemberId.get(memberIdStr));

    for (let i = 0; i < candidateTxs.length; i++) {
      const t = candidateTxs[i];
      const txAmt = Math.max(0, Number(t?.amount) || 0);
      if (txAmt <= 0) continue;
      const lbl = String(t?.typeLabel || '');
      const desc = String(t?.description || '');
      // Avoid double counting if already captured in samityPaidFines around same timestamp & amount
      const txTime = new Date(t.createdAt || 0).getTime();
      const alreadyInUserFines = paidList.some((pf) => {
        if (pf.amount !== txAmt) return false;
        const pfTime = new Date(pf.paidAt || 0).getTime();
        return Math.abs(pfTime - txTime) < 120000;
      });
      if (alreadyInUserFines) continue;
      const fid = String(t.id || t.docId || `tx_${txTime}_${txAmt}`);
      if (seenFineIds.has(fid)) continue;
      seenFineIds.add(fid);
      if (desc.includes(lateFineCurMonthObj.name) && desc.includes(String(lateFineCurYear))) {
        paidMonthKeys.add(lateFineCurMonthKey);
      }
      paidList.push({
        id: fid,
        monthLabel: lbl || 'বিলম্ব জরিমানা',
        amount: txAmt,
        paidAt: String(t.createdAt || ''),
        method: String(t.paymentMethod || 'ওয়ালেট')
      });
    }

    const paidFineTotalFromTx = paidList.reduce((s, r) => s + r.amount, 0);

    // 2. Single source of truth: 15th deadline mandatory; from 16th onwards ৳1 per ৳1,000 per day per overdue installment + manual samityDueFine
    const summary = getMemberSamitySummary(member, appConfig);
    const dueFine = summary.totalDueFine;
    const daysLate = summary.totalOverdueDays;
    const paidFineTotal = Math.max(paidFineTotalFromTx, summary.totalPaidFine);

    return {
      summary,
      dueFine,
      autoFineAmount: summary.autoFineAmount,
      frozenFineAmount: summary.frozenFineAmount,
      frozenFinesDue: summary.frozenFinesDue,
      manualDueFine: summary.manualDueFine,
      daysLate,
      dailyFineRate: summary.dailyFineRate,
      activeDailyFineRate: summary.activeDailyFineRate,
      activeOverdueInstallmentTotal: summary.activeOverdueInstallmentTotal,
      ratePerThousand: summary.ratePerThousand,
      unpaidMonthsCount: summary.unpaidMonthsCount,
      unpaidInstallmentTotal: summary.unpaidInstallmentTotal,
      unpaidMonthNames: summary.unpaidMonthNames,
      overdueMonthsForFine: summary.overdueMonthsForFine,
      totalDepositWithInvest: summary.totalDepositWithInvest,
      regularSavingsOnly: summary.regularSavingsOnly,
      totalExtraInvest: summary.totalExtraInvest,
      paidFineTotal,
      paidList,
      hasDueFine: dueFine > 0,
      hasPaidFine: paidFineTotal > 0,
      isExemptedOrWaived: !summary.fineEnabledForMember
    };
  };

  // Single-pass memoized metrics across all users (eliminates duplicate full scans on every render)
  const samityMetrics = useMemo(() => {
    const subAdminUsers: any[] = [];
    const ownerUsers: any[] = [];
    const samityShareholderUsers: any[] = [];
    const investorUsers: any[] = [];
    const supporterUsers: any[] = [];
    const generalAppUsers: any[] = [];
    const switchOffUsers: any[] = [];
    const paidCurrentMonthUsers: any[] = [];
    const dueCurrentMonthUsers: any[] = [];
    const appLockResetUsers: any[] = [];

    let samityRegisteredCount = 0;
    let generalAppCount = 0;
    let samityPendingCount = 0;

    let totalSamityDepositAll = 0;
    let totalRegularSavingsAll = 0;
    let totalExtraInvestAll = 0;
    let totalSamityDueFineBar = 0;
    let totalSamityUnpaidInstallmentBar = 0;
    let totalSamityDueFineMembersBar = 0;
    let totalSwitchOffRefundAmount = 0;

    const fineMapByUid: Record<string, ReturnType<typeof computeLateFineForMember>> = {};
    let totalDueFineHub = 0;
    let totalPaidFineHub = 0;
    let dueFineMembersCount = 0;
    let paidFineMembersCount = 0;
    let allFineCountAll = 0;

    const currentMonthIdNow = SAMITY_MONTHS[lateFineCurMonthIdx]?.id || 'jan';

    (users || []).forEach((u: any) => {
      const tier = getSamityMemberTier(u);
      const isSubAdmin = Boolean(
        u.role === 'sub_admin' ||
        u.role === 'admin' ||
        (Array.isArray(u.subAdminPermissions) && u.subAdminPermissions.length > 0) ||
        u.isSubAdmin === true
      );
      const isSamity = isRegisteredSamityInvestor(u);
      const isSwOff = isSamitySwitchOff(u);
      const isResetReq = Boolean(
        u.appLockResetRequested === true ||
        u.appLockResetStatus === 'pending' ||
        u.forgotPinRequested === true ||
        u.pinResetRequested === true ||
        (u.isAppLocked && (u.appLockResetStatus === 'pending' || u.appLockResetRequested === true))
      );

      if (isSubAdmin) subAdminUsers.push(u);
      if (tier === 'owner') ownerUsers.push(u);
      else if (tier === 'shareholder') samityShareholderUsers.push(u);
      else if (tier === 'investor') investorUsers.push(u);
      else if (tier === 'supporter') supporterUsers.push(u);
      else if (u.role !== 'admin' && u.role !== 'sub_admin') generalAppUsers.push(u);

      if (isSwOff) {
        switchOffUsers.push(u);
        totalSwitchOffRefundAmount += (Number(u.savings) || 0) + (Number(u.samityBalance) || 0);
      }

      if (isResetReq) appLockResetUsers.push(u);

      if (u.samityStatus === 'pending' || u.approved === false) {
        samityPendingCount += 1;
      }

      const fm = computeLateFineForMember(u);
      fineMapByUid[u.uid] = fm;
      if (fm.hasDueFine) {
        totalDueFineHub += fm.dueFine;
        dueFineMembersCount += 1;
      }
      if (fm.hasPaidFine) {
        totalPaidFineHub += fm.paidFineTotal;
        paidFineMembersCount += 1;
      }
      if (fm.hasDueFine || fm.hasPaidFine) {
        allFineCountAll += 1;
      }

      if (isSamity) {
        samityRegisteredCount += 1;
        totalSamityDepositAll += fm.summary.totalDepositWithInvest;
        totalRegularSavingsAll += fm.summary.regularSavingsOnly;
        totalExtraInvestAll += fm.summary.totalExtraInvest;
        totalSamityDueFineBar += fm.summary.totalDueFine;
        totalSamityUnpaidInstallmentBar += fm.summary.unpaidInstallmentTotal;
        if (fm.summary.totalDueFine > 0) totalSamityDueFineMembersBar += 1;

        if (!isSwOff) {
          if (isUserMonthPaid(u, lateFineCurYear, currentMonthIdNow, lateFineCurMonthIdx)) {
            paidCurrentMonthUsers.push(u);
          } else {
            dueCurrentMonthUsers.push(u);
          }
        }
      } else if (u.samityStatus !== 'pending' && u.approved !== false) {
        generalAppCount += 1;
      }
    });

    return {
      subAdminUsers,
      ownerUsers,
      samityShareholderUsers,
      investorUsers,
      supporterUsers,
      generalAppUsers,
      switchOffUsers,
      paidCurrentMonthUsers,
      dueCurrentMonthUsers,
      appLockResetUsers,
      samityRegisteredCount,
      generalAppCount,
      samityPendingCount,
      totalSamityDepositAll,
      totalRegularSavingsAll,
      totalExtraInvestAll,
      totalSamityDueFineBar,
      totalSamityUnpaidInstallmentBar,
      totalSamityDueFineMembersBar,
      totalSwitchOffRefundAmount,
      fineMapByUid,
      totalDueFineHub,
      totalPaidFineHub,
      dueFineMembersCount,
      paidFineMembersCount,
      allFineCountAll
    };
  }, [users, fineTxIndex, appConfig, lateFineCurYear, lateFineCurMonthIdx, lateFineCurMonthObj.name, lateFineCurMonthKey]);

  const filteredMembersList = useMemo(() => {
    const currentMonthNumber = lateFineCurMonthIdx + 1;
    const q = (generalMemberSearch || '').trim().toLowerCase();

    const getPaidMonthsCountForUser = (u: any, tier: string) => {
      if (Array.isArray(u.samityPaidMonths) && u.samityPaidMonths.length > 0) {
        return getUniquePaidMonthsCount(u.samityPaidMonths, u.savings, u.monthlySavingsTarget);
      }
      const monthlyRate = Number(u.monthlySavingsTarget) || (tier === 'owner' ? 5000 : tier === 'shareholder' ? 3000 : tier === 'investor' ? 2000 : 1000);
      const savings = Number(u.savings) || Number(u.dpsBalance) || 0;
      return Math.floor(savings / monthlyRate);
    };

    const { fineMapByUid } = samityMetrics;

    return (users || [])
      .filter((u: any) => {
        if (
          u.uid === 'admin_master' ||
          u.phone === '+8801111222233' ||
          u.name === 'Bangladesh BNB Administrator' ||
          u.isArchivedDuplicate === true ||
          u.status === 'archived_duplicate'
        ) {
          return false;
        }
        const tier = getSamityMemberTier(u);
        const isSubAdmin = Boolean(
          u.role === 'sub_admin' ||
          u.role === 'admin' ||
          (Array.isArray(u.subAdminPermissions) && u.subAdminPermissions.length > 0) ||
          u.isSubAdmin === true
        );
        const isSamity = isRegisteredSamityInvestor(u);
        const isSwOff = isSamitySwitchOff(u);
        const isSwOn = isSamitySwitchOn(u);
        const isResetReq = Boolean(
          u.appLockResetRequested === true ||
          u.appLockResetStatus === 'pending' ||
          u.forgotPinRequested === true ||
          u.pinResetRequested === true ||
          (u.isAppLocked && (u.appLockResetStatus === 'pending' || u.appLockResetRequested === true))
        );
        const fm = fineMapByUid[u.uid];

        if (generalMemberFilterTab === 'reset_requests' && !isResetReq) return false;
        if (generalMemberFilterTab === 'switch_off' && !isSwOff) return false;
        if (generalMemberFilterTab === 'switch_on' && !isSwOn) return false;
        if (generalMemberFilterTab === 'sub_admin' && !isSubAdmin) return false;
        if (generalMemberFilterTab === 'owner' && tier !== 'owner') return false;
        if (generalMemberFilterTab === 'shareholder' && tier !== 'shareholder') return false;
        if (generalMemberFilterTab === 'investor' && tier !== 'investor') return false;
        if (generalMemberFilterTab === 'supporter' && tier !== 'supporter') return false;
        if (generalMemberFilterTab === 'general' && !(tier === 'regular' && u.role !== 'admin' && u.role !== 'sub_admin')) return false;
        if (generalMemberFilterTab === 'samity' && !isSamity) return false;
        if (generalMemberFilterTab === 'paid_current_month') {
          if (!isSamity || isSwOff) return false;
          if (getPaidMonthsCountForUser(u, tier) < currentMonthNumber) return false;
        }
        if (generalMemberFilterTab === 'due_current_month') {
          if (!isSamity || isSwOff) return false;
          if (getPaidMonthsCountForUser(u, tier) >= currentMonthNumber) return false;
        }
        if (generalMemberFilterTab === 'late_fines') {
          if (fineSubTab === 'due' && !fm?.hasDueFine) return false;
          if (fineSubTab === 'paid' && !fm?.hasPaidFine) return false;
          if (fineSubTab === 'all' && !(fm?.hasDueFine || fm?.hasPaidFine)) return false;
        }

        if (!q) return true;
        return (
          (u.name || '').toLowerCase().includes(q) ||
          (u.phone || '').includes(q) ||
          (u.email || '').toLowerCase().includes(q) ||
          (u.memberId || '').toLowerCase().includes(q)
        );
      })
      .sort((a: any, b: any) => {
        if (generalMemberFilterTab === 'late_fines') {
          const fa = fineMapByUid[a.uid];
          const fb = fineMapByUid[b.uid];
          const scoreA = fineSubTab === 'paid' ? (fa?.paidFineTotal || 0) : (fa?.dueFine || 0) + (fa?.paidFineTotal || 0);
          const scoreB = fineSubTab === 'paid' ? (fb?.paidFineTotal || 0) : (fb?.dueFine || 0) + (fb?.paidFineTotal || 0);
          if (scoreB !== scoreA) return scoreB - scoreA;
        }
        const isAdminA = isOfficialAdminEmail(a.email);
        const isAdminB = isOfficialAdminEmail(b.email);

        if (memberSortOrder === 'id_asc') {
          if (isAdminA && !isAdminB) return -1;
          if (!isAdminA && isAdminB) return 1;
          const serA = Number(a.serialNumber);
          const serB = Number(b.serialNumber);
          const validSerA = Number.isFinite(serA) && serA > 0 ? serA : (parseInt((a.memberId || '').replace(/\D/g, ''), 10) || 99999999);
          const validSerB = Number.isFinite(serB) && serB > 0 ? serB : (parseInt((b.memberId || '').replace(/\D/g, ''), 10) || 99999999);
          if (validSerA !== validSerB) return validSerA - validSerB;
          return getUserCreationTimestampMs(a, a.uid) - getUserCreationTimestampMs(b, b.uid);
        } else if (memberSortOrder === 'id_desc') {
          if (isAdminA && !isAdminB) return -1;
          if (!isAdminA && isAdminB) return 1;
          const serA = Number(a.serialNumber);
          const serB = Number(b.serialNumber);
          const validSerA = Number.isFinite(serA) && serA > 0 ? serA : (parseInt((a.memberId || '').replace(/\D/g, ''), 10) || 0);
          const validSerB = Number.isFinite(serB) && serB > 0 ? serB : (parseInt((b.memberId || '').replace(/\D/g, ''), 10) || 0);
          if (validSerA !== validSerB) return validSerB - validSerA;
          return getUserCreationTimestampMs(b, b.uid) - getUserCreationTimestampMs(a, a.uid);
        } else if (memberSortOrder === 'newest') {
          const timeA = getUserCreationTimestampMs(a, a.uid);
          const timeB = getUserCreationTimestampMs(b, b.uid);
          const safeA = timeA === Number.MAX_SAFE_INTEGER ? 0 : timeA;
          const safeB = timeB === Number.MAX_SAFE_INTEGER ? 0 : timeB;
          return safeB - safeA;
        } else {
          const valA = (Number(a.balance) || 0) + (Number(a.savings) || 0) + (Number(a.telecomBalance) || 0) + (Number(a.superShopBalance) || 0);
          const valB = (Number(b.balance) || 0) + (Number(b.savings) || 0) + (Number(b.telecomBalance) || 0) + (Number(b.superShopBalance) || 0);
          return valB - valA;
        }
      });
  }, [users, samityMetrics, generalMemberFilterTab, fineSubTab, generalMemberSearch, memberSortOrder, lateFineCurMonthIdx]);

  const handleCollectMemberLateFine = async (
    member: User,
    dueFineAmt: number,
    daysLate: number,
    method: 'wallet' | 'cash',
    overdueMonths: MemberSamityOverdueMonth[] = []
  ) => {
    if (!member?.uid || dueFineAmt <= 0) return;
    const monthsText = overdueMonths.length > 0
      ? overdueMonths.map(m => `${m.name} ${m.year}`).join(', ')
      : `${lateFineCurMonthObj.name} ${lateFineCurYear}`;
    const confirmTitle = method === 'wallet' ? '⚡ ওয়ালেট থেকে জরিমানা আদায় ও নোটিশ' : '✅ নগদ জরিমানা আদায় ও নোটিশ';
    const confirmMsg = method === 'wallet'
      ? `সদস্য ${member.name} (${member.memberId || member.phone})-এর মেইন ওয়ালেট থেকে ${monthsText} বকেয়া বিলম্ব জরিমানা ৳${dueFineAmt.toLocaleString('bn-BD')} (${daysLate} দিন, হাজারে ১ টাকা/দিন) কর্তন করে ইনবক্সে অটো নোটিশ পাঠাতে চান?`
      : `সদস্য ${member.name} (${member.memberId || member.phone})-এর ${monthsText} বকেয়া বিলম্ব জরিমানা ৳${dueFineAmt.toLocaleString('bn-BD')} নগদ আদায় হিসেবে সংরক্ষণ ও নোটিশ পাঠাতে চান?`;

    const executeCollect = async () => {
      setFineActionUid(member.uid);
      setFineFeedback(null);
      try {
        const res = await adminDeductSamityFineWithNotice({
          member,
          fineAmount: dueFineAmt,
          method,
          reason: `প্রতি মাসের ১৫ তারিখের ভিতরে কিস্তি পরিশোধ না করায় (${monthsText}) হাজারে ১ টাকা/দিন হারে বিলম্ব জরিমানা`,
          overdueMonths,
          adminName: currentUser?.name || 'এডমিন'
        });
        if (!res.success) {
          throw new Error(res.message);
        }
        setFineFeedback({ type: 'ok', text: res.message });
        setTimeout(() => setFineFeedback(null), 4500);
      } catch (err: any) {
        const msg = err?.message || 'জরিমানা আদায় করতে সমস্যা হয়েছে।';
        setFineFeedback({ type: 'err', text: msg });
        if (requestAlert) requestAlert('জরিমানা আদায় ত্রুটি', msg);
      } finally {
        setFineActionUid(null);
      }
    };

    if (requestConfirm) {
      requestConfirm(confirmTitle, confirmMsg, executeCollect, {
        confirmLabel: method === 'wallet' ? '🔒 পিন দিয়ে কর্তন ও নোটিশ পাঠান' : '🔒 পিন দিয়ে নগদ আদায় করুন',
        requirePin: true
      });
    } else {
      await executeCollect();
    }
  };

  const handleWaiveMemberLateFine = async (member: User, overdueMonths: MemberSamityOverdueMonth[] = []) => {
    if (!member?.uid) return;
    const executeWaive = async () => {
      setFineActionUid(member.uid);
      setFineFeedback(null);
      try {
        const res = await adminSetMemberDueFineWithNotice({
          member,
          dueFineAmount: 0,
          reason: 'এডমিন কর্তৃক বর্তমান বকেয়া জরিমানা মওকুফ করা হয়েছে',
          sendNotice: true,
          waiveAutoFines: true,
          overdueMonths
        });
        if (!res.success) throw new Error(res.message);
        setFineFeedback({ type: 'ok', text: `🛡️ ${member.name}-এর বকেয়া জরিমানা মওকুফ (৳০) ও ইনবক্সে নোটিশ পাঠানো হয়েছে।` });
        setTimeout(() => setFineFeedback(null), 4000);
      } catch (err: any) {
        setFineFeedback({ type: 'err', text: err?.message || 'মওকুফ করতে সমস্যা হয়েছে।' });
      } finally {
        setFineActionUid(null);
      }
    };

    if (requestConfirm) {
      requestConfirm(
        '🛡️ জরিমানা মওকুফ (৳০)',
        `সদস্য ${member.name} (${member.memberId || member.phone})-এর বকেয়া বিলম্ব জরিমানা মওকুফ (৳০) করে ইনবক্সে নোটিশ পাঠাতে চান?`,
        executeWaive,
        { confirmLabel: '🔒 পিন দিয়ে মওকুফ করুন', requirePin: true }
      );
    } else {
      await executeWaive();
    }
  };

  const handleSendMemberLateFineNotice = async (member: User, summary: MemberSamitySummary) => {
    if (!member?.uid) return;
    const executeSendNotice = async () => {
      setFineActionUid(member.uid);
      setFineFeedback(null);
      try {
        const res = await adminSendSamityFineNotice({
          member,
          summary,
          adminName: currentUser?.name || 'এডমিন'
        });
        setFineFeedback({ type: res.success ? 'ok' : 'err', text: res.message });
        setTimeout(() => setFineFeedback(null), 4500);
      } catch (err: any) {
        setFineFeedback({ type: 'err', text: err?.message || 'নোটিশ পাঠাতে সমস্যা হয়েছে।' });
      } finally {
        setFineActionUid(null);
      }
    };

    if (requestConfirm) {
      requestConfirm(
        '📩 বিলম্ব জরিমানা সতর্কতা নোটিশ',
        `আপনি কি সদস্য ${member.name} (${member.memberId || member.phone})-এর ইনবক্সে বকেয়া জরিমানা সংক্রান্ত সতর্কতা নোটিশ পাঠাতে চান?`,
        executeSendNotice,
        { confirmLabel: '🔒 পিন দিয়ে নোটিশ পাঠান', requirePin: true }
      );
    } else {
      await executeSendNotice();
    }
  };

  const handleToggleGlobalFineSystem = async () => {
    const currentlyEnabled = appConfig?.autoFineEnabled !== false && appConfig?.lateFineEnabled !== false;
    const nextEnabled = !currentlyEnabled;
    setIsSavingConfig(true);
    try {
      const finePayload = {
        lateFineEnabled: nextEnabled,
        autoFineEnabled: nextEnabled,
        updatedAt: new Date().toISOString()
      };
      await Promise.all([
        setDoc(doc(db, 'system_settings', 'app_config'), finePayload, { merge: true }),
        setDoc(doc(db, 'app_config', 'main'), finePayload, { merge: true }).catch(() => null)
      ]);
      setLateFineEnabled(nextEnabled);
      if (typeof props.onChangeConfig === 'function') {
        props.onChangeConfig({ ...appConfig, ...finePayload });
      }
      setFineFeedback({
        type: 'ok',
        text: nextEnabled
          ? '🟢 অটো বিলম্ব জরিমানা সিস্টেম চালু করা হয়েছে (১৫ তারিখের পর হাজারে ৳১/দিন)।'
          : '⚪ অটো বিলম্ব জরিমানা সিস্টেম সাময়িকভাবে বন্ধ করা হয়েছে।'
      });
      setTimeout(() => setFineFeedback(null), 4000);
    } catch (err: any) {
      setFineFeedback({ type: 'err', text: err?.message || 'স্ট্যাটাস আপডেট করা যায়নি।' });
    } finally {
      setIsSavingConfig(false);
    }
  };

  const [samityActiveSubTab, setSamityActiveSubTab] = useState<'samity_portal' | 'member_directory' | 'pending_applications'>('member_directory');
  const [forceSamitySubView, setForceSamitySubView] = useState<'main' | 'our_investments' | null>(null);

  const [selectedAppForReview, setSelectedAppForReview] = useState<User | null>(null);
  const [selectedRoleForApp, setSelectedRoleForApp] = useState<'owner' | 'shareholder' | 'investor' | 'general'>('shareholder');
  const [assignMemberIdForApp, setAssignMemberIdForApp] = useState<string>('');
  const [modalRejectReason, setModalRejectReason] = useState<string>('প্রদত্ত এনআইডি বা তথ্যে গরমিল রয়েছে। অনুগ্রহ করে সঠিক তথ্য প্রদান করুন।');
  const [appSearchQuery, setAppSearchQuery] = useState<string>('');
  const [isReviewSubmitting, setIsReviewSubmitting] = useState<boolean>(false);

  // Master Hub 4-Section Controls State (null = closed by default)
  const [hubTab, setHubTab] = useState<'investments' | 'policy_rules' | 'fine_schedule' | 'dividend_policy' | null>(null);

  // 1. Policy & Rules State
  const [samityPolicyText, setSamityPolicyText] = useState<string>(() => 
    appConfig?.samityPolicyText || appConfig?.samityTermsAndConditions || `১. সমবায় সমিতিতে ৪টি মাসিক ক্যাটাগরি রয়েছে — ওনার: ৳৫,০০০/মাস, শেয়ার হোল্ডার: ৳৩,০০০/মাস, ইনভেস্টার: ৳২,০০০/মাস এবং সাপোর্টার: ৳১,০০০/মাস (বাধ্যতামূলক)।
২. প্রতি মাসের কিস্তি সেই মাসের ১৫ তারিখের ভিতরে পরিশোধ করতে হবে (যেমন: জানুয়ারির কিস্তি ১৫ জানুয়ারির মধ্যে, ডিসেম্বরের কিস্তি ১৫ ডিসেম্বরের মধ্যে)।
৩. ১৫ তারিখের ভিতরে কিস্তি পরিশোধ না করলে ১৬ তারিখ থেকে প্রতিদিন হাজারে ১ টাকা করে জরিমানা শুরু হবে (সাপোর্টার ৳১/দিন, ইনভেস্টার ৳২/দিন, শেয়ার হোল্ডার ৳৩/দিন, ওনার ৳৫/দিন) এবং কিস্তি ক্লিয়ার না করা পর্যন্ত প্রতিদিন জরিমানা চলতে থাকবে।
৪. বাধ্যতামূলক মাসিক কিস্তির পাশাপাশি যেকোনো সদস্য বছরে সর্বোচ্চ ৪ বার নিজের ইচ্ছামতো যেকোনো পরিমাণ টাকা ঐচ্ছিক প্রজেক্ট ইনভেস্টমেন্ট হিসেবে জমা দিতে পারবেন।`
  );
  const [samityRulesTitle, setSamityRulesTitle] = useState<string>(appConfig?.samityRulesTitle || 'BNB সমবায় সমিতি ও ইনভেস্টর কোম্পানি নীতিমালা');

  // 2. Fine Schedule & Deadline State
  const [fineStartDay, setFineStartDay] = useState<number>(Number(appConfig?.fineStartDay) || 16);
  const [fineDeadlineDay, setFineDeadlineDay] = useState<number>(Number(appConfig?.fineDeadlineDay) || 15);
  const [lateFineAmount, setLateFineAmount] = useState<number>(Number(appConfig?.lateFineAmount) || 1);
  const [lateFineType, setLateFineType] = useState<'fixed' | 'per_day'>(appConfig?.lateFineType || 'per_day');
  const [lateFineEnabled, setLateFineEnabled] = useState<boolean>(appConfig?.lateFineEnabled !== false);
  const [lateFineNoticeText, setLateFineNoticeText] = useState<string>(appConfig?.lateFineNoticeText || 'প্রতি মাসের ১৫ তারিখের ভিতরে মাসিক কিস্তি পরিশোধ বাধ্যতামূলক। ১৬ তারিখ থেকে প্রতি হাজারে প্রতিদিন ৳১ হারে বিলম্ব জরিমানা প্রযোজ্য হবে।');

  // 3. Dividend & Profit Share State
  const [ownerProfitPct, setOwnerProfitPct] = useState<number>(Number(appConfig?.ownerProfitPct) || 40);
  const [shareholderProfitPct, setShareholderProfitPct] = useState<number>(Number(appConfig?.shareholderProfitPct) || 35);
  const [investorProfitPct, setInvestorProfitPct] = useState<number>(Number(appConfig?.investorProfitPct) || 25);
  const [dividendPayoutDay, setDividendPayoutDay] = useState<number>(Number(appConfig?.dividendPayoutDay) || 1);
  const [dividendPolicyNotes, setDividendPolicyNotes] = useState<string>(appConfig?.dividendPolicyNotes || 'প্রতি মাসের ১ তারিখে স্বয়ংক্রিয়ভাবে ক্যাটাগরি অনুযায়ী মুনাফা বন্টন হিসাব সম্পন্ন হবে।');

  const [isSavingConfig, setIsSavingConfig] = useState<boolean>(false);

  const handleSavePolicyRules = async () => {
    setIsSavingConfig(true);
    try {
      const configRef = doc(db, 'system_settings', 'app_config');
      await updateDoc(configRef, {
        samityPolicyText,
        samityRulesTitle,
        samityTermsAndConditions: samityPolicyText,
        updatedAt: new Date().toISOString()
      }).catch(() => setDoc(configRef, {
        samityPolicyText,
        samityRulesTitle,
        samityTermsAndConditions: samityPolicyText,
        updatedAt: new Date().toISOString()
      }, { merge: true }));

      if (typeof props.onChangeConfig === 'function') {
        props.onChangeConfig({
          ...appConfig,
          samityPolicyText,
          samityRulesTitle,
          samityTermsAndConditions: samityPolicyText
        });
      }
      alert('✅ সমবায় নীতিমালা ও নিয়মাবলী সফলভাবে সেভ করা হয়েছে!');
    } catch (err: any) {
      alert('নীতিমালা আপডেট করতে সমস্যা হয়েছে: ' + (err?.message || err));
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleSaveFineSchedule = async () => {
    setIsSavingConfig(true);
    try {
      const finePayload = {
        fineStartDay,
        fineDeadlineDay,
        lateFineAmount,
        lateFineType,
        lateFineEnabled,
        autoFineEnabled: lateFineEnabled,
        lateFineNoticeText,
        updatedAt: new Date().toISOString()
      };
      await Promise.all([
        setDoc(doc(db, 'system_settings', 'app_config'), finePayload, { merge: true }),
        setDoc(doc(db, 'app_config', 'main'), finePayload, { merge: true }).catch(() => null)
      ]);

      if (typeof props.onChangeConfig === 'function') {
        props.onChangeConfig({ ...appConfig, ...finePayload });
      }
      alert('✅ জরিমানা ও সময়সীমা সেটিংস সফলভাবে সেভ করা হয়েছে!');
    } catch (err: any) {
      alert('জরিমানা সেটিংস সেভ করতে সমস্যা হয়েছে: ' + (err?.message || err));
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleSaveDividendPolicy = async () => {
    setIsSavingConfig(true);
    try {
      const configRef = doc(db, 'system_settings', 'app_config');
      const divPayload = {
        ownerProfitPct,
        shareholderProfitPct,
        investorProfitPct,
        dividendPayoutDay,
        dividendPolicyNotes,
        updatedAt: new Date().toISOString()
      };
      await updateDoc(configRef, divPayload).catch(() => setDoc(configRef, divPayload, { merge: true }));

      if (typeof props.onChangeConfig === 'function') {
        props.onChangeConfig({ ...appConfig, ...divPayload });
      }
      alert('✅ লভ্যাংশ বন্টন ও মুনাফা নীতি সফলভাবে সেভ করা হয়েছে!');
    } catch (err: any) {
      alert('মুনাফা নীতি সেভ করতে সমস্যা হয়েছে: ' + (err?.message || err));
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleOpenReviewModal = (user: User) => {
    setSelectedAppForReview(user);
    const initialRole = (user.memberCategory === 'owner' || user.memberCategory === 'shareholder' || user.memberCategory === 'investor' || user.memberCategory === 'supporter' || user.memberCategory === 'regular')
      ? user.memberCategory 
      : 'shareholder';
    setSelectedRoleForApp(initialRole as any);
    const mId = user.memberId || (typeof autoGenerateMemberId === 'function' ? autoGenerateMemberId() : ('BNB-' + Math.floor(100000 + Math.random() * 900000)));
    setAssignMemberIdForApp(mId);
    setModalRejectReason('প্রদত্ত এনআইডি বা তথ্যে গরমিল রয়েছে। অনুগ্রহ করে সঠিক তথ্য প্রদান করুন।');
  };

  const handleConfirmSamityApproval = async (applicant: User, targetRole: string, targetMemberId: string) => {
    const targetUid = applicant.uid || applicant.id;
    if (!targetUid) {
      alert("আবেদনকারীর ইউজার আইডি পাওয়া যায়নি!");
      return;
    }

    const executeApproval = async () => {
      setIsReviewSubmitting(true);
      try {
        const existingValidId =
          applicant.memberId && /^BNB\d{8}$/.test(applicant.memberId.trim().toUpperCase()) && applicant.memberId.trim().toUpperCase() !== 'BNB00000000'
            ? applicant.memberId.trim().toUpperCase()
            : '';
        const typedId = targetMemberId.trim().toUpperCase();
        let finalMemberId = existingValidId;
        if (!finalMemberId) {
          if (/^BNB\d{8}$/.test(typedId) && typedId !== 'BNB00000000') {
            const lockRes = await reserveUniqueMemberId(typedId, targetUid, applicant.memberId || '');
            if (!lockRes.ok) {
              alert(`❌ ${lockRes.error || 'এই মেম্বার আইডিটি ইতিমধ্যে অন্য সদস্যের নামে রয়েছে।'}`);
              setIsReviewSubmitting(false);
              return;
            }
            finalMemberId = lockRes.normalizedId;
          } else {
            finalMemberId = await getNextSequentialMemberId(targetUid);
          }
        }

        const nowDate = new Date();
        const nowIso = nowDate.toISOString();
        const monthIds = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
        const currentMonthKey = `${nowDate.getFullYear()}-${monthIds[nowDate.getMonth()] || 'jan'}`;

        const roleDefaultAmt = targetRole === 'owner'
          ? 5000
          : targetRole === 'shareholder'
            ? 3000
            : targetRole === 'investor'
              ? 2000
              : targetRole === 'supporter'
                ? 1000
                : (Number((applicant as any).samityApplicationInstallmentAmount || applicant.monthlySavingsTarget) || 1000);

        const userRef = doc(db, 'users', targetUid);
        const appRef = doc(db, 'samity_applications', targetUid);

        // Pre-query pending application samity_deposit transactions so we can mark them credited atomically
        let pendingTxIds: string[] = [];
        try {
          const qPendingTx = query(
            collection(db, 'transactions'),
            where('userId', '==', targetUid),
            where('category', '==', 'samity_deposit'),
            where('status', '==', 'pending')
          );
          const snapPendingTx = await getDocs(qPendingTx);
          pendingTxIds = snapPendingTx.docs.map(d => d.id);
        } catch (e) {}

        const txResult = await runTransaction(db, async (tx) => {
          const uSnap = await tx.get(userRef);
          const freshUserData: any = uSnap.exists() ? uSnap.data() : applicant;

          const linkedTxId = String(freshUserData.samityApplicationTxId || '').trim();
          const allTxIdsToClose = Array.from(new Set([...(linkedTxId ? [linkedTxId] : []), ...pendingTxIds]));

          let txAlreadyCredited = false;
          const txSnaps: Array<{ id: string; exists: boolean; data: any }> = [];
          for (const tid of allTxIdsToClose) {
            const tSnap = await tx.get(doc(db, 'transactions', tid));
            const tData = tSnap.exists() ? tSnap.data() : null;
            if (tData && (tData.creditedToSavings === true || tData.status === 'success' || tData.status === 'approved')) {
              txAlreadyCredited = true;
            }
            txSnaps.push({ id: tid, exists: tSnap.exists(), data: tData });
          }

          const alreadyCredited = Boolean(freshUserData.samityFirstInstallmentCredited) || txAlreadyCredited;
          const heldAmt = Number(freshUserData.samityApplicationInstallmentAmount) || 0;
          const creditAmount = alreadyCredited ? 0 : (heldAmt > 0 ? heldAmt : roleDefaultAmt);

          const currentSavings = Number(freshUserData.savings !== undefined ? freshUserData.savings : freshUserData.dpsBalance) || 0;
          const newSavings = currentSavings + creditAmount;

          // Record ONLY the exact joining/payment month — NEVER synthesize Jan/Feb!
          const joinMonthKey =
            String(freshUserData.samityApplicationMonthKey || '').trim().toLowerCase() ||
            currentMonthKey;
          const existingPaidMonths: string[] = Array.isArray(freshUserData.samityPaidMonths)
            ? freshUserData.samityPaidMonths
            : [];
          const nextPaidMonths = normalizePaidMonthsArray(
            creditAmount > 0 ? [...existingPaidMonths, joinMonthKey] : existingPaidMonths
          );

          const preservedMemberId =
            freshUserData.memberId && /^BNB\d{8}$/.test(String(freshUserData.memberId).trim().toUpperCase()) && String(freshUserData.memberId).trim().toUpperCase() !== 'BNB00000000'
              ? String(freshUserData.memberId).trim().toUpperCase()
              : finalMemberId;

          const joinDateIso = freshUserData.samityJoinedAt || freshUserData.samityAppliedAt || nowIso;

          const preservedSerial = parseInt(preservedMemberId.replace(/\D/g, ''), 10);
          const updatePayload = {
            approved: true,
            samityApproved: true,
            isSamityMember: true,
            samityStatus: 'approved',
            samityJoinedAt: joinDateIso,
            samityApprovedAt: nowIso,
            samityAppliedAt: freshUserData.samityAppliedAt || nowIso,
            samityFirstInstallmentCredited: true,
            samityApplicationInstallmentAmount: 0,
            status: 'active',
            memberCategory: targetRole,
            samityRole: targetRole,
            monthlySavingsTarget: roleDefaultAmt,
            memberId: preservedMemberId,
            ...(Number.isFinite(preservedSerial) && preservedSerial > 0 ? { serialNumber: preservedSerial } : {}),
            memberIdLocked: true,
            savings: newSavings,
            dpsBalance: newSavings,
            samityPaidMonths: nextPaidMonths,
            updatedAt: nowIso
          };

          tx.set(userRef, updatePayload, { merge: true });

          for (const tObj of txSnaps) {
            if (!tObj.exists) continue;
            if (tObj.data?.status === 'pending') {
              tx.update(doc(db, 'transactions', tObj.id), {
                status: 'success',
                isApproved: true,
                reviewStatus: 'approved',
                creditedToSavings: true,
                targetMonthKey: tObj.data?.targetMonthKey || joinMonthKey,
                description: `এডমিন কর্তৃক সদস্যপদ অনুমোদন সম্পন্ন এবং ১ম মাসের (${joinMonthKey}) সঞ্চয় কিস্তি ৳${(creditAmount || heldAmt || roleDefaultAmt).toLocaleString('bn-BD')} টাকা সঞ্চয়ে জমা হয়েছে।`,
                updatedAt: nowIso
              });
            }
          }

          return {
            newSavings,
            creditAmount: creditAmount || heldAmt || roleDefaultAmt,
            preservedMemberId,
            nextPaidMonths,
            joinDateIso
          };
        });

        await deleteDoc(appRef).catch(() => {});

        if (typeof props.setUsers === 'function') {
          props.setUsers((prev: User[]) => prev.map(u => (u.uid === targetUid || u.id === targetUid) ? {
            ...u,
            approved: true,
            samityApproved: true,
            isSamityMember: true,
            samityStatus: 'approved',
            samityJoinedAt: txResult.joinDateIso,
            samityApprovedAt: nowIso,
            samityFirstInstallmentCredited: true,
            samityApplicationInstallmentAmount: 0,
            status: 'active',
            memberCategory: targetRole,
            samityRole: targetRole,
            monthlySavingsTarget: roleDefaultAmt,
            memberId: txResult.preservedMemberId,
            savings: txResult.newSavings,
            dpsBalance: txResult.newSavings,
            samityPaidMonths: txResult.nextPaidMonths
          } : u));
        }

        const installmentAmt = txResult.creditAmount;

        const roleLabels: Record<string, string> = {
          owner: '👑 অনার (Owner / স্বত্বাধিকারী)',
          shareholder: '📈 শেয়ার হোল্ডার (Shareholder / শেয়ারমালিক)',
          investor: '💼 ইনভেস্টার (Investor / বিনিয়োগকারী)',
          supporter: '🟡 সাপোর্টার (Supporter)',
          general: '👥 সাধারণ সমবায় সদস্য (General Member)'
        };
        const roleText = roleLabels[targetRole] || targetRole;

        const notifId = 'notif_samity_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
        await setDoc(doc(db, 'user_notifications', notifId), {
          id: notifId,
          userId: targetUid,
          memberId: txResult.preservedMemberId,
          title: "🎉 সমবায় সমিতির সদস্যপদ সফলভাবে অনুমোদিত!",
          body: `অভিনন্দন ${applicant.name || ''}! আপনার ${roleText} সদস্যপদ সফলভাবে অনুমোদিত হয়েছে এবং ১ম মাসের সঞ্চয় কিস্তি ৳${installmentAmt.toLocaleString('bn-BD')} টাকা আপনার সঞ্চয়ে জমা হয়েছে।`,
          read: false,
          createdAt: nowIso,
          type: 'samity_approved'
        }).catch(() => {});

        alert(`✅ সদস্যপদ সফলভাবে অনুমোদন করা হয়েছে! (১ম মাসের কিস্তি ৳${installmentAmt.toLocaleString('bn-BD')} টাকা সঞ্চয়ে যুক্ত হয়েছে)`);
        setSelectedAppForReview(null);
      } catch (err: any) {
        console.error("Error confirming samity approval:", err);
        alert("অনুমোদন করতে সমস্যা হয়েছে: " + (err.message || err));
      } finally {
        setIsReviewSubmitting(false);
      }
    };

    if (requestConfirm) {
      requestConfirm(
        '✅ সমবায় সদস্যপদ অনুমোদন',
        `আপনি কি "${applicant.name || applicant.phone || 'আবেদনকারী'}"-কে সমবায় সদস্য (${targetRole}) হিসেবে অনুমোদন করে মেম্বার আইডি ও সঞ্চয় সক্রিয় করতে চান?`,
        executeApproval,
        { confirmLabel: '🔒 পিন দিয়ে অনুমোদন করুন', requirePin: true }
      );
    } else {
      await executeApproval();
    }
  };

  const handleRejectSamityAppWithReason = async (applicant: User, customReason?: string) => {
    const targetUid = applicant.uid || applicant.id;
    if (!targetUid) return;

    const executeReject = async (enteredReason: string) => {
      const finalReason = (enteredReason || '').trim() || "প্রদত্ত এনআইডি বা তথ্যে অসংগতি থাকায় আবেদনটি বাতিল করা হয়েছে।";
      setIsReviewSubmitting(true);
      try {
        const nowIso = new Date().toISOString();
        const installmentAmt = Number((applicant as any).samityApplicationInstallmentAmount || applicant.monthlySavingsTarget) || (applicant.memberCategory === 'owner' ? 5000 : applicant.memberCategory === 'shareholder' ? 3000 : applicant.memberCategory === 'investor' ? 2000 : 1000);

        const userRef = doc(db, 'users', targetUid);
        const userSnap = await getDoc(userRef);
        const freshUserData = userSnap.exists() ? userSnap.data() : applicant;
        const alreadyCredited = Boolean(freshUserData.samityFirstInstallmentCredited);
        const heldInstallment = Number(freshUserData.samityApplicationInstallmentAmount) || 0;
        const refundAmt = !alreadyCredited && heldInstallment > 0 ? heldInstallment : 0;
        const currentMainBal = Number(freshUserData.balance !== undefined ? freshUserData.balance : freshUserData.mainBalance) || 0;
        const refundedMainBal = currentMainBal + refundAmt;

        if (typeof props.setUsers === 'function') {
          props.setUsers((prev: User[]) => prev.map(u => (u.uid === targetUid || u.id === targetUid) ? {
            ...u,
            samityStatus: 'rejected',
            samityApproved: false,
            samityAppliedAt: null,
            samityApplicationInstallmentAmount: 0,
            samityRejectionReason: finalReason,
            balance: refundedMainBal,
            mainBalance: refundedMainBal
          } : u));
        }

        const appRef = doc(db, 'samity_applications', targetUid);

        const updatePayload = {
          samityStatus: 'rejected',
          samityApproved: false,
          samityAppliedAt: null,
          samityApplicationInstallmentAmount: 0,
          status: 'rejected',
          samityRejectionReason: finalReason,
          balance: refundedMainBal,
          mainBalance: refundedMainBal,
          updatedAt: nowIso
        };

        await Promise.all([
          updateDoc(userRef, updatePayload).catch(() => setDoc(userRef, updatePayload, { merge: true })),
          deleteDoc(appRef).catch(() => setDoc(appRef, updatePayload, { merge: true }))
        ]);

        try {
          const qPendingTx = query(
            collection(db, 'transactions'),
            where('userId', '==', targetUid),
            where('category', '==', 'samity_deposit'),
            where('status', '==', 'pending')
          );
          const snapPendingTx = await getDocs(qPendingTx);
          await Promise.all(snapPendingTx.docs.map(async (d) => {
            await updateDoc(doc(db, 'transactions', d.id), {
              status: 'rejected',
              isApproved: false,
              reviewStatus: 'rejected',
              rejectReason: finalReason,
              description: `সদস্যপদ আবেদন বাতিল হওয়ায় ১ম মাসের জমা ৳${installmentAmt.toLocaleString('bn-BD')} টাকা মেইন ওয়ালেটে রিফান্ড করা হয়েছে। কারণ: ${finalReason}`,
              updatedAt: nowIso
            });
          }));
        } catch (e) {
          console.warn("Tx update warning on rejection:", e);
        }

        const notifId = 'notif_samity_rej_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
        await setDoc(doc(db, 'user_notifications', notifId), {
          id: notifId,
          userId: targetUid,
          title: "❌ সমবায় সদস্যপদ আবেদন বাতিল ও টাকা রিফান্ড",
          body: `দুঃখিত, আপনার সমবায় সদস্যপদ আবেদনটি বাতিল করা হয়েছে। কারণ: ${finalReason}। আবেদনের জন্য কেটে নেওয়া ১ম মাসের কিস্তির ৳${installmentAmt.toLocaleString('bn-BD')} টাকা আপনার মেইন ওয়ালেটে রিফান্ড করা হয়েছে।`,
          read: false,
          createdAt: nowIso,
          type: 'samity_rejected'
        }).catch(() => {});

        alert(`❌ আবেদন বাতিল সম্পন্ন হয়েছে এবং সদস্যের মেইন ওয়ালেটে ৳${installmentAmt.toLocaleString('bn-BD')} টাকা রিফান্ড করা হয়েছে।`);
        setSelectedAppForReview(null);
      } catch (err: any) {
        alert("বাতিল করতে সমস্যা হয়েছে: " + (err.message || err));
      } finally {
        setIsReviewSubmitting(false);
      }
    };

    const providedReason = customReason !== undefined ? customReason.trim() : '';
    if (providedReason) {
      if (requestConfirm) {
        requestConfirm(
          '❌ সমবায় আবেদন বাতিল',
          `আপনি কি "${applicant.name || applicant.phone || 'আবেদনকারী'}"-এর আবেদন বাতিল করে কিস্তির টাকা রিফান্ড ও নোটিশ পাঠাতে চান?\n\nকারণ: ${providedReason}`,
          () => executeReject(providedReason),
          { isDanger: true, confirmLabel: '🔒 পিন দিয়ে বাতিল করুন', requirePin: true }
        );
      } else {
        await executeReject(providedReason);
      }
    } else if (requestPrompt) {
      requestPrompt(
        '❌ সমবায় আবেদন বাতিল',
        'আবেদন বাতিলের কারণ লিখুন (সদস্যকে নোটিফিকেশন পাঠানো হবে):',
        'প্রদত্ত এনআইডি বা তথ্যে গরমিল রয়েছে। অনুগ্রহ করে সঠিক তথ্য প্রদান করুন।',
        (val) => {
          void executeReject(val);
        },
        { isDanger: true, confirmLabel: '🔒 পিন দিয়ে বাতিল করুন', requirePin: true }
      );
    } else {
      await executeReject('');
    }
  };

  useEffect(() => {
    if (adminTab === 'general') {
      setSamityActiveSubTab('member_directory');
    }
  }, [adminTab]);

  const [processingRefundUid, setProcessingRefundUid] = useState<string | null>(null);

  const handleApproveSamityRefund = async (memberUser: any) => {
    const refundAmt = Number(memberUser.savings !== undefined ? memberUser.savings : (memberUser as any).dpsBalance) || 0;
    const executeRefund = async () => {
      setProcessingRefundUid(memberUser.uid);
      try {
        const userRef = doc(db, 'users', memberUser.uid);
        const nowIso = new Date().toISOString();

        const txRefundResult = await runTransaction(db, async (tx) => {
          const userSnap = await tx.get(userRef);
          if (!userSnap.exists()) {
            throw new Error('ব্যবহারকারী ডাটাবেজে পাওয়া যায়নি!');
          }
          const freshData = userSnap.data() as any;
          const liveSavings = Number(freshData.savings !== undefined ? freshData.savings : (freshData.dpsBalance ?? 0)) || 0;
          if (liveSavings <= 0 || freshData.samityDeactivateStatus === 'released') {
            throw new Error('এই সদস্যের সঞ্চয় আমানত ইতিপূর্বেই রিফান্ড বা নিষ্পত্তি করা হয়েছে (৳০)!');
          }
          const currentBal = Number(freshData.balance !== undefined ? freshData.balance : (freshData.mainBalance ?? 0)) || 0;
          const newBal = Number((currentBal + liveSavings).toFixed(2));

          tx.update(userRef, {
            balance: newBal,
            mainBalance: newBal,
            savings: 0,
            dpsBalance: 0,
            samityAutoSavingsActive: false,
            samitySwitchStatus: 'OFF',
            samityDeactivateStatus: 'released',
            samityReleasedDate: nowIso,
            updatedAt: serverTimestamp()
          });

          const txDocRef = doc(collection(db, 'transactions'));
          tx.set(txDocRef, {
            id: txDocRef.id,
            userId: memberUser.uid,
            userName: freshData.name || memberUser.name || '',
            userPhone: freshData.phone || memberUser.phone || '',
            memberId: freshData.memberId || memberUser.memberId || '',
            type: 'withdraw',
            typeLabel: 'সমবায় সঞ্চয় উত্তোলন ও রিফান্ড অনুমোদন',
            category: 'samity_withdraw',
            amount: liveSavings,
            balanceBefore: currentBal,
            balanceAfter: newBal,
            postBalance: newBal,
            status: 'success',
            isApproved: true,
            paymentMethod: 'মেইন ওয়ালেট রিফান্ড',
            description: `এডমিন কর্তৃক সমবায় সঞ্চয় বন্ধের আবেদন অনুমোদন ও মেইন ওয়ালেটে ৳${liveSavings.toLocaleString('bn-BD')} টাকা রিফান্ড প্রদান সম্পন্ন।`,
            createdAt: nowIso,
            date: new Date().toLocaleDateString('en-GB'),
            time: new Date().toLocaleTimeString(),
            receiptNo: `REC-SAMITY-APP-${Date.now()}`
          });

          return { actualRefundAmt: liveSavings, newBal };
        });
        const actualRefundAmt = txRefundResult.actualRefundAmt;

        try {
          const qPending = query(
            collection(db, 'transactions'),
            where('userId', '==', memberUser.uid),
            where('status', '==', 'pending')
          );
          const snapPending = await getDocs(qPending);
          await Promise.all(snapPending.docs.map(async (d) => {
            const dData = d.data();
            if (dData.category === 'samity_withdraw' || dData.type === 'withdraw' || (dData as any).isSavingsWithdraw || (dData.typeLabel || '').includes('সমবায়') || (dData.typeLabel || '').includes('সঞ্চয়')) {
              await updateDoc(doc(db, 'transactions', d.id), {
                status: 'success',
                isApproved: true,
                reviewStatus: 'approved',
                approvedAt: nowIso,
                updatedAt: nowIso
              });
            }
          }));
        } catch (e) {}

        await addDoc(collection(db, 'user_notifications'), {
          userId: memberUser.uid,
          memberId: memberUser.memberId || '',
          title: '🎉 সঞ্চয় উত্তোলন ও রিফান্ড অনুমোদন সম্পন্ন',
          message: `আপনার সঞ্চয় বন্ধ ও ৳${actualRefundAmt.toLocaleString('bn-BD')} টাকা উত্তোলনের আবেদন এডমিন কর্তৃক সফলভাবে অনুমোদন করা হয়েছে এবং টাকা আপনার মেইন ব্যালেন্সে যুক্ত হয়েছে।`,
          body: `আপনার সঞ্চয় বন্ধ ও ৳${actualRefundAmt.toLocaleString('bn-BD')} টাকা উত্তোলনের আবেদন এডমিন কর্তৃক সফলভাবে অনুমোদন করা হয়েছে এবং টাকা আপনার মেইন ব্যালেন্সে যুক্ত হয়েছে।`,
          isPersonal: true,
          read: false,
          type: 'samity',
          category: 'transaction',
          date: new Date().toLocaleDateString('en-GB'),
          time: new Date().toLocaleTimeString(),
          createdAt: serverTimestamp()
        });

        alert(`✅ সফল! ${memberUser.name || 'সদস্য'} এর ৳${actualRefundAmt.toLocaleString('bn-BD')} টাকা মেইন ওয়ালেটে রিফান্ড অনুমোদন সম্পন্ন হয়েছে।`);
      } catch (err: any) {
        console.error("Refund approval error:", err);
        alert("অনুমোদনে সমস্যা হয়েছে: " + (err.message || err));
      } finally {
        setProcessingRefundUid(null);
      }
    };

    if (requestConfirm) {
      requestConfirm(
        '💰 সমবায় সঞ্চয় রিফান্ড অনুমোদন',
        `${memberUser.name || 'সদস্য'} (আইডি: ${memberUser.memberId || 'N/A'}) এর জমানো মোট ৳${refundAmt.toLocaleString('bn-BD')} টাকা মেইন ওয়ালেটে রিফান্ড অনুমোদন করতে চান?`,
        executeRefund,
        { confirmLabel: '🔒 পিন দিয়ে রিফান্ড করুন', requirePin: true }
      );
    } else {
      await executeRefund();
    }
  };

  const handleApproveSamityCashPayout = async (memberUser: any) => {
    const payoutAmt = Number(memberUser.savings !== undefined ? memberUser.savings : (memberUser as any).dpsBalance) || 0;
    const executeCashPayout = async () => {
      setProcessingRefundUid(memberUser.uid);
      try {
        const userRef = doc(db, 'users', memberUser.uid);
        const nowIso = new Date().toISOString();

        const cashOutRes = await runTransaction(db, async (tx) => {
          const uSnap = await tx.get(userRef);
          if (!uSnap.exists()) {
            throw new Error('ব্যবহারকারী ডাটাবেজে পাওয়া যায়নি!');
          }
          const freshData = uSnap.data() as any;
          const liveSavings = Number(freshData.savings !== undefined ? freshData.savings : (freshData.dpsBalance ?? 0)) || 0;
          if (liveSavings <= 0 || freshData.samityDeactivateStatus === 'released') {
            throw new Error('এই সদস্যের সঞ্চয় আমানত ইতিপূর্বেই ক্যাশে পরিশোধ/নিষ্পত্তি করা হয়েছে (৳০)!');
          }

          tx.update(userRef, {
            savings: 0,
            dpsBalance: 0,
            samityAutoSavingsActive: false,
            samitySwitchStatus: 'OFF',
            samityDeactivateStatus: 'released',
            samityReleasedDate: nowIso,
            updatedAt: serverTimestamp()
          });

          const txDocRef = doc(collection(db, 'transactions'));
          tx.set(txDocRef, {
            id: txDocRef.id,
            userId: memberUser.uid,
            userName: freshData.name || memberUser.name || '',
            userPhone: freshData.phone || memberUser.phone || '',
            memberId: freshData.memberId || memberUser.memberId || '',
            type: 'withdraw',
            typeLabel: 'সমবায় সঞ্চয় ক্যাশ প্রদান ও সেটেল',
            category: 'samity_withdraw',
            amount: liveSavings,
            status: 'success',
            isApproved: true,
            paymentMethod: 'ক্যাশ / হাতে প্রদান',
            description: `এডমিন কর্তৃক সমবায় সঞ্চয় আমানত ৳${liveSavings.toLocaleString('bn-BD')} টাকা সরাসরি ক্যাশ/হাতে প্রদান করে একাউন্ট ক্লোজ করা হয়েছে।`,
            createdAt: nowIso,
            date: new Date().toLocaleDateString('en-GB'),
            time: new Date().toLocaleTimeString(),
            receiptNo: `REC-SAMITY-CASH-${Date.now()}`
          });

          return { actualPayoutAmt: liveSavings };
        });

        const actualPayoutAmt = cashOutRes.actualPayoutAmt;

        await addDoc(collection(db, 'user_notifications'), {
          userId: memberUser.uid,
          memberId: memberUser.memberId || '',
          title: '💵 সঞ্চয় আমানত ক্যাশ প্রদান সম্পন্ন',
          message: `আপনার সমবায় সমিতির সঞ্চয় আমানত মোট ৳${actualPayoutAmt.toLocaleString('bn-BD')} টাকা সরাসরি ক্যাশে প্রদান করে একাউন্ট সেটেল করা হয়েছে।`,
          body: `আপনার সমবায় সমিতির সঞ্চয় আমানত মোট ৳${actualPayoutAmt.toLocaleString('bn-BD')} টাকা সরাসরি ক্যাশে প্রদান করে একাউন্ট সেটেল করা হয়েছে।`,
          isPersonal: true,
          read: false,
          type: 'samity',
          date: new Date().toLocaleDateString('en-GB'),
          time: new Date().toLocaleTimeString(),
          createdAt: serverTimestamp()
        });

        alert(`✅ সফল! ${memberUser.name || 'সদস্য'} কে ক্যাশ প্রদান ও সেটেল সম্পন্ন হয়েছে।`);
      } catch (err: any) {
        console.error("Cash payout error:", err);
        alert("ক্যাশ সেটেলমেন্টে সমস্যা হয়েছে: " + (err.message || err));
      } finally {
        setProcessingRefundUid(null);
      }
    };

    if (requestConfirm) {
      requestConfirm(
        '💵 ক্যাশ সেটেলমেন্ট নিশ্চিতকরণ',
        `${memberUser.name || 'সদস্য'} কে কি সরাসরি ক্যাশ/হাতে ৳${payoutAmt.toLocaleString('bn-BD')} টাকা প্রদান করে একাউন্ট সেটেল করতে চান?`,
        executeCashPayout,
        { confirmLabel: '🔒 পিন দিয়ে সেটেল করুন', requirePin: true }
      );
    } else {
      await executeCashPayout();
    }
  };

  const handleReactivateSamitySavings = async (memberUser: any) => {
    const executeReactivate = async () => {
      try {
        const userRef = doc(db, 'users', memberUser.uid);
        await updateDoc(userRef, {
          samityAutoSavingsActive: true,
          samitySwitchStatus: 'ON',
          samityDeactivateStatus: 'active',
          samityOptInReason: 'এডমিন কর্তৃক পুনরায় সঞ্চয় চালু করা হয়েছে',
          updatedAt: serverTimestamp()
        });

        await addDoc(collection(db, 'user_notifications'), {
          userId: memberUser.uid,
          memberId: memberUser.memberId || '',
          title: '🔄 সমবায় সমিতি সঞ্চয় পুনরায় সচল (ON)',
          message: `আপনার সমিতির অটো সঞ্চয় এডমিন কর্তৃক পুনরায় সক্রিয় (ON) করা হয়েছে। প্রতিমাসের নির্দিষ্ট দিনে নিয়মিত সঞ্চয় জমা অব্যাহত থাকবে।`,
          body: `আপনার সমিতির অটো সঞ্চয় এডমিন কর্তৃক পুনরায় সক্রিয় (ON) করা হয়েছে। প্রতিমাসের নির্দিষ্ট দিনে নিয়মিত সঞ্চয় জমা অব্যাহত থাকবে।`,
          isPersonal: true,
          read: false,
          type: 'samity',
          date: new Date().toLocaleDateString('en-GB'),
          time: new Date().toLocaleTimeString(),
          createdAt: serverTimestamp()
        });

        alert(`✅ সফল! ${memberUser.name || 'সদস্য'} এর সঞ্চয় সফলভাবে পুনরায় চালু হয়েছে।`);
      } catch (err: any) {
        alert("সঞ্চয় পুনরায় চালু করতে সমস্যা হয়েছে: " + (err.message || err));
      }
    };

    if (requestConfirm) {
      requestConfirm(
        '🔄 অটো সঞ্চয় পুনরায় চালু (ON)',
        `${memberUser.name || 'সদস্য'} এর জন্য অটো সঞ্চয় পুনরায় চালু (ON) করতে চান?`,
        executeReactivate,
        { confirmLabel: '🔒 পিন দিয়ে চালু করুন', requirePin: true }
      );
    } else {
      await executeReactivate();
    }
  };

  const handleRejectSamityOptOut = async (memberUser: any) => {
    const executeRejectOptOut = async (reason: string) => {
      if (!reason || !reason.trim()) return;
      try {
        const userRef = doc(db, 'users', memberUser.uid);
        const nowIso = new Date().toISOString();

        await updateDoc(userRef, {
          samityAutoSavingsActive: true,
          samitySwitchStatus: 'ON',
          samityDeactivateStatus: 'rejected',
          samityRejectReason: reason.trim(),
          updatedAt: serverTimestamp()
        });

        try {
          const qPending = query(
            collection(db, 'transactions'),
            where('userId', '==', memberUser.uid),
            where('status', '==', 'pending')
          );
          const snapPending = await getDocs(qPending);
          await Promise.all(snapPending.docs.map(async (d) => {
            const dData = d.data();
            if (dData.category === 'samity_withdraw' || dData.type === 'withdraw' || (dData as any).isSavingsWithdraw || (dData.typeLabel || '').includes('সমবায়') || (dData.typeLabel || '').includes('সঞ্চয়')) {
              await updateDoc(doc(db, 'transactions', d.id), {
                status: 'rejected',
                isApproved: false,
                reviewStatus: 'rejected',
                rejectReason: reason.trim(),
                rejectionReason: reason.trim(),
                updatedAt: nowIso
              });
            }
          }));
        } catch (e) {}

        await addDoc(collection(db, 'user_notifications'), {
          userId: memberUser.uid,
          memberId: memberUser.memberId || '',
          title: '❌ সঞ্চয় বন্ধের আবেদন বাতিল',
          message: `আপনার সঞ্চয় বন্ধের আবেদনটি এডমিন কর্তৃক বাতিল করা হয়েছে এবং সঞ্চয় সচল রাখা হয়েছে।\nকারণ: ${reason.trim()}`,
          body: `আপনার সঞ্চয় বন্ধের আবেদনটি এডমিন কর্তৃক বাতিল করা হয়েছে এবং সঞ্চয় সচল রাখা হয়েছে।\nকারণ: ${reason.trim()}`,
          isPersonal: true,
          read: false,
          type: 'samity',
          date: new Date().toLocaleDateString('en-GB'),
          time: new Date().toLocaleTimeString(),
          createdAt: serverTimestamp()
        });

        alert(`✅ আবেদন বাতিল সম্পন্ন হয়েছে এবং সদস্যকে অবহিত করা হয়েছে।`);
      } catch (err: any) {
        alert("বাতিল করতে সমস্যা হয়েছে: " + (err.message || err));
      }
    };

    if (requestPrompt) {
      requestPrompt(
        '❌ সঞ্চয় বন্ধের আবেদন বাতিল',
        `${memberUser.name || 'সদস্য'}-এর সঞ্চয় বন্ধের আবেদন বাতিলের কারণ লিখুন:`,
        'নিয়ম অনুযায়ী চলতি মেয়াদ শেষে আবেদন প্রযোজ্য হবে',
        (val) => {
          void executeRejectOptOut(val);
        },
        { isDanger: true, confirmLabel: '🔒 পিন দিয়ে বাতিল করুন', requirePin: true }
      );
    } else {
      await executeRejectOptOut('নিয়ম অনুযায়ী চলতি মেয়াদ শেষে আবেদন প্রযোজ্য হবে');
    }
  };

  return (
    <>
        {(adminTab === 'samity' || adminTab === 'general') && (
          <div className="space-y-4 animate-fade-in text-slate-800 font-sans">
            {/* Tabs removed as requested */}

            {samityActiveSubTab === 'pending_applications' && (
              <div className="space-y-4 animate-fade-in text-slate-800 font-sans text-left pb-32">
                <button
                  type="button"
                  onClick={() => setSamityActiveSubTab('member_directory')}
                  className="flex items-center gap-2 px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-black transition shadow-sm border border-slate-700 active:scale-95 cursor-pointer"
                >
                  ⬅️ ব্যাক (Back)
                </button>

                <div className="bg-gradient-to-r from-amber-700 via-orange-800 to-amber-900 px-4 py-3 rounded-2xl text-white shadow-md border border-amber-600/60 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <h3 className="text-sm sm:text-base font-black flex items-center gap-2">
                      <span>⏳ সমবায় সমিতি সদস্য পদ ও ইনভেস্টর আবেদনপত্র যাচাই-বাছাই</span>
                    </h3>
                    <p className="text-xs text-amber-100/90">
                      কেউ সমবায় সমিতির সদস্য হতে আবেদন করলে এখানে সম্পূর্ণ তথ্য আসবে। তথ্য যাচাই করে একসেপ্ট করলে অনার, শেয়ার হোল্ডার বা ইনভেস্টার হিসেবে সদস্য হতে পারবেন।
                    </p>
                  </div>
                  <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
                    <input
                      type="text"
                      placeholder="🔍 নাম, মোবাইল বা আইডি দিয়ে খুঁজুন..."
                      value={appSearchQuery}
                      onChange={(e) => setAppSearchQuery(e.target.value)}
                      className="px-3 py-1.5 rounded-xl bg-slate-900/80 border border-amber-500/40 text-white placeholder-amber-200/60 text-xs w-full sm:w-64 outline-none focus:ring-2 focus:ring-amber-400"
                    />
                  </div>
                </div>

                {(() => {
                  const pendingApps = users.filter((u: any) => {
                    const isPend = u.samityStatus === 'pending' || (u.samityAppliedAt && u.samityStatus !== 'approved' && u.samityStatus !== 'rejected');
                    if (!isPend) return false;
                    if (!appSearchQuery.trim()) return true;
                    const q = appSearchQuery.toLowerCase();
                    return (
                      (u.name && u.name.toLowerCase().includes(q)) ||
                      (u.phone && u.phone.toLowerCase().includes(q)) ||
                      (u.memberId && u.memberId.toLowerCase().includes(q)) ||
                      (u.nid && u.nid.toLowerCase().includes(q))
                    );
                  });

                  if (pendingApps.length === 0) {
                    return (
                      <div className="bg-white border border-slate-200 rounded-3xl p-12 text-center space-y-3 shadow-xs">
                        <div className="w-16 h-16 bg-amber-50 text-amber-600 rounded-2xl flex items-center justify-center mx-auto text-2xl border border-amber-100 shadow-xs">
                          ⏳
                        </div>
                        <h4 className="text-sm font-black text-slate-800">কোনো নতুন সমবায় সদস্য আবেদন অপেক্ষমান নেই</h4>
                        <p className="text-xs text-slate-500 max-w-md mx-auto">
                          যখন কোনো সাধারণ সদস্য সমবায় সমিতি, শেয়ার হোল্ডার বা ইনভেস্টর হওয়ার জন্য আবেদন ফর্ম জমা দেবেন, তখন তাদের সম্পূর্ণ তথ্য ও এনআইডি সহ এখানে প্রদর্শিত হবে।
                        </p>
                      </div>
                    );
                  }

                  return (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5">
                      {pendingApps.map((appUser: any, idx: number) => {
                        const memberCategoryLabel: Record<string, string> = {
                          owner: '👑 অনার (৳৫,০০০)',
                          shareholder: '📈 শেয়ার হোল্ডার (৳৩,০০০)',
                          investor: '💼 ইনভেস্টার (৳২,০০০)',
                          supporter: '🟡 সাপোর্টার (৳১,০০০)',
                          general: '👥 সাধারণ সদস্য'
                        };
                        const catLabel = memberCategoryLabel[appUser.memberCategory || 'shareholder'] || '📈 শেয়ার হোল্ডার';
                        const firstMonthAmt = Number(appUser.samityApplicationInstallmentAmount || appUser.monthlySavingsTarget) || (appUser.memberCategory === 'owner' ? 5000 : appUser.memberCategory === 'shareholder' ? 3000 : appUser.memberCategory === 'investor' ? 2000 : 1000);

                        return (
                          <div 
                            key={appUser.uid || idx}
                            className="bg-white border-2 border-amber-200/90 hover:border-amber-400 rounded-2xl p-2.5 shadow-2xs hover:shadow-xs transition space-y-2 flex flex-col justify-between relative overflow-hidden"
                          >
                            {/* Card Top Category & ID Badge */}
                            <div className="flex items-center justify-between gap-1 border-b border-amber-100 pb-1.5">
                              <span className="text-[9.5px] font-black bg-gradient-to-r from-amber-500 to-orange-600 text-white px-1.5 py-0.5 rounded-md truncate">
                                {catLabel}
                              </span>
                              {appUser.memberId && (
                                <span className="text-[8.5px] font-mono text-slate-600 font-bold bg-slate-100 px-1 py-0.5 rounded shrink-0">
                                  #{appUser.memberId}
                                </span>
                              )}
                            </div>

                            {/* Main Basic Info Block */}
                            <div className="space-y-1.5 text-left">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <div className="w-7 h-7 rounded-full bg-gradient-to-tr from-amber-500 to-amber-700 text-white font-black text-xs flex items-center justify-center shrink-0 shadow-2xs">
                                  {(appUser.name || 'U').charAt(0).toUpperCase()}
                                </div>
                                <div className="min-w-0 flex-1">
                                  <h4 className="text-[11px] font-black text-slate-900 truncate leading-tight">{appUser.name || 'নামবিহীন সদস্য'}</h4>
                                  <p className="text-[9.5px] font-mono font-bold text-amber-800 truncate">📱 {appUser.phone}</p>
                                </div>
                              </div>

                              <div className="bg-amber-50/90 rounded-lg px-2 py-1 border border-amber-200/70 text-[9.5px] flex items-center justify-between">
                                <span className="text-slate-600 font-medium">১ম সঞ্চয় কিস্তি:</span>
                                <span className="font-mono font-black text-emerald-700">৳{firstMonthAmt.toLocaleString('bn-BD')}</span>
                              </div>

                              <p className="text-[8.5px] text-slate-400 font-medium truncate">
                                🕒 {appUser.samityAppliedAt ? new Date(appUser.samityAppliedAt).toLocaleDateString('bn-BD') : 'তারিখ অনুপলব্ধ'}
                              </p>
                            </div>

                            {/* Card Action Button - Single Button to View Details */}
                            <button
                              type="button"
                              onClick={() => handleOpenReviewModal(appUser)}
                              className="w-full py-1.5 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white font-black text-[10.5px] rounded-xl transition cursor-pointer flex items-center justify-center gap-1 active:scale-95 shadow-2xs"
                            >
                              <span>🔍</span>
                              <span>বিস্তারিত দেখুন</span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
            )}

            {samityActiveSubTab === 'samity_portal' && (
              <div className="space-y-4 animate-fade-in text-slate-800 font-sans">
                {/* Back button logic */}
                <button
                    onClick={() => {
                        // If we are in the deeper view, go back one level first
                        if (forceSamitySubView === 'our_investments') {
                            setForceSamitySubView('main');
                        } 
                        // If we are already at main level, close the samity portal subview
                        else {
                            setSamityActiveSubTab('member_directory'); 
                            setViewingGrid(true);
                        }
                    }}
                    className="flex items-center gap-2 px-3 py-1.5 bg-slate-200 hover:bg-slate-300 rounded-lg text-xs font-bold text-slate-800 transition shadow-sm mb-2"
                >
                    ⬅️ ব্যাক (Back)
                </button>
                <SamityScreen
                  user={currentUser}
                  allUsers={users}
                  onBack={() => { setViewingGrid(true); setForceSamitySubView(null); }}
                  syncLiveProfile={() => {}}
                  setActiveTab={() => {}}
                  setModalType={(type) => { if (!type) { setViewingGrid(true); setForceSamitySubView(null); } }}
                  appConfig={appConfig}
                  allNotices={notices}
                  isAdminView={true}
                  initialSubView={forceSamitySubView || 'main'}
                />
              </div>
            )}

            {samityActiveSubTab === 'member_directory' && (
              <div className="space-y-2.5 animate-fade-in text-slate-800 font-sans text-left pb-16">
                
                {/* IF A HUB TAB IS SELECTED -> OPEN FULL SEPARATE DEDICATED PAGE */}
                {hubTab !== null ? (
                  <div className="space-y-4 animate-fade-in">
                    {/* Top Header Navigation Bar for Full Page Sub-Views */}
                    <div className="bg-gradient-to-r from-[#00a884] via-emerald-700 to-teal-800 border-2 border-emerald-600 p-3 sm:p-4 rounded-3xl text-white shadow-md flex items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => setHubTab(null)}
                        className="px-3.5 py-2 bg-white text-emerald-950 hover:bg-emerald-50 font-black rounded-xl text-xs shadow-md transition active:scale-95 cursor-pointer flex items-center gap-1.5 shrink-0 border border-emerald-200"
                      >
                        ⬅️ ব্যাক (Back)
                      </button>

                      <div className="text-right min-w-0">
                        <h3 className="text-xs sm:text-sm font-black text-amber-200 truncate">
                          {hubTab === 'investments' && '📈 আমাদের ইনভেস্টমেন্ট প্রজেক্ট পোর্টাল'}
                          {hubTab === 'policy_rules' && '📜 সমবায় সমিতি নিয়মাবলী এডিটর'}
                          {hubTab === 'fine_schedule' && '⏰ জরিমানা ও জমার ডেডলাইন সেটিংস'}
                          {hubTab === 'dividend_policy' && '📊 লভ্যাংশ ও মুনাফা বন্টন নীতি'}
                        </h3>
                        <p className="text-[10px] text-emerald-100 truncate">
                          BNB ইনভেস্টার কোম্পানি ও সমবায় সমিতি মাস্টার পোর্টাল
                        </p>
                      </div>
                    </div>

                    {/* Quick Switch Bar between the 4 sub-pages inside */}
                    <div className="grid grid-cols-4 gap-1 p-1 bg-emerald-50 rounded-2xl border border-emerald-200 shadow-xs">
                      <button
                        type="button"
                        onClick={() => setHubTab('investments')}
                        className={`px-1 sm:px-2 py-1.5 rounded-xl text-[9px] sm:text-[11px] font-black transition flex items-center justify-center gap-1 cursor-pointer truncate ${
                          hubTab === 'investments'
                            ? 'bg-[#00a884] text-white shadow-sm border border-emerald-600'
                            : 'text-slate-700 hover:text-emerald-900 hover:bg-emerald-100/60'
                        }`}
                      >
                        <span>📈</span>
                        <span className="truncate">১. ইনভেস্ট</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setHubTab('policy_rules')}
                        className={`px-1 sm:px-2 py-1.5 rounded-xl text-[9px] sm:text-[11px] font-black transition flex items-center justify-center gap-1 cursor-pointer truncate ${
                          hubTab === 'policy_rules'
                            ? 'bg-[#00a884] text-white shadow-sm border border-emerald-600'
                            : 'text-slate-700 hover:text-emerald-900 hover:bg-emerald-100/60'
                        }`}
                      >
                        <span>📜</span>
                        <span className="truncate">২. নিয়মাবলী</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setHubTab('fine_schedule')}
                        className={`px-1 sm:px-2 py-1.5 rounded-xl text-[9px] sm:text-[11px] font-black transition flex items-center justify-center gap-1 cursor-pointer truncate ${
                          hubTab === 'fine_schedule'
                            ? 'bg-[#00a884] text-white shadow-sm border border-emerald-600'
                            : 'text-slate-700 hover:text-emerald-900 hover:bg-emerald-100/60'
                        }`}
                      >
                        <span>⏰</span>
                        <span className="truncate">৩. জরিমানা</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setHubTab('dividend_policy')}
                        className={`px-1 sm:px-2 py-1.5 rounded-xl text-[9px] sm:text-[11px] font-black transition flex items-center justify-center gap-1 cursor-pointer truncate ${
                          hubTab === 'dividend_policy'
                            ? 'bg-[#00a884] text-white shadow-sm border border-emerald-600'
                            : 'text-slate-700 hover:text-emerald-900 hover:bg-emerald-100/60'
                        }`}
                      >
                        <span>📊</span>
                        <span className="truncate">৪. লভ্যাংশ</span>
                      </button>
                    </div>

                    {/* FULL DEDICATED PAGE 1: OUR INVESTMENTS MANAGER */}
                    {hubTab === 'investments' && (
                      <div className="space-y-4 bg-white p-3 sm:p-5 rounded-3xl border-2 border-emerald-200 text-slate-800 shadow-md">
                        <div className="border-b border-emerald-100 pb-3 flex items-center justify-between gap-2">
                          <div>
                            <h4 className="text-sm sm:text-base font-black text-emerald-800 flex items-center gap-2">
                              <span>📈</span>
                              <span>আমাদের ইনভেস্ট প্রজেক্ট পোস্ট ও পোর্টফোলিও কন্ট্রোল</span>
                            </h4>
                            <p className="text-xs text-slate-500 mt-0.5">
                              নতুন ইনভেস্টমেন্ট প্রজেক্ট পোস্ট করুন, ছবি/বিবরণ এডিট করুন এবং ডিলিট করুন।
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setHubTab(null)}
                            className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-black rounded-xl text-xs transition border border-emerald-300 shrink-0 cursor-pointer"
                          >
                            ⬅️ ব্যাক
                          </button>
                        </div>

                        <SamityInvestmentsView
                          user={currentUser}
                          onBack={() => setHubTab(null)}
                          isAdmin={true}
                          hideHeader={false}
                        />
                      </div>
                    )}

                    {/* FULL DEDICATED PAGE 2: SAMITY POLICY & RULES TEXT EDITOR */}
                    {hubTab === 'policy_rules' && (
                      <div className="space-y-4 bg-white p-4 sm:p-6 rounded-3xl border-2 border-emerald-200 text-slate-800 shadow-md text-left">
                        <div className="border-b border-emerald-100 pb-3 flex items-center justify-between gap-2">
                          <div>
                            <h4 className="text-sm sm:text-base font-black text-emerald-800 flex items-center gap-2">
                              <span>📜</span>
                              <span>সমবায় সমিতি ও ইনভেস্টমেন্ট কোম্পানি নিয়ম-কানুন ম্যানুয়াল এডিটর</span>
                            </h4>
                            <p className="text-xs text-slate-500 mt-0.5">
                              সমবায় সমিতি, ইনভেস্টমেন্ট জমা, উত্তোলন ও জেনারেল নীতিমালার সব লেখা এখান থেকে ম্যানুয়ালি এডিট ও আপডেট করুন।
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setHubTab(null)}
                            className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-black rounded-xl text-xs transition border border-emerald-300 shrink-0 cursor-pointer"
                          >
                            ⬅️ ব্যাক
                          </button>
                        </div>

                        <div className="space-y-3">
                          <div>
                            <label className="text-xs font-bold text-slate-700 block mb-1">
                              নীতিমালার শিরোনাম (Policy Title):
                            </label>
                            <input
                              type="text"
                              value={samityRulesTitle}
                              onChange={(e) => setSamityRulesTitle(e.target.value)}
                              placeholder="যেমন: BNB সমবায় সমিতি ও ইনভেস্টর কোম্পানি নীতিমালা"
                              className="w-full bg-emerald-50/40 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 font-bold focus:border-emerald-600 outline-none"
                            />
                          </div>

                          <div>
                            <label className="text-xs font-bold text-slate-700 block mb-1">
                              সম্পূর্ণ নিয়মাবলী ও শর্তাবলী (লাইন বাই লাইন লিখে দিন):
                            </label>
                            <textarea
                              rows={12}
                              value={samityPolicyText}
                              onChange={(e) => setSamityPolicyText(e.target.value)}
                              placeholder="এখানে সমিতির সমস্ত নিয়ম-কানুন ক্রমানুসারে লিখে দিন..."
                              className="w-full bg-emerald-50/40 border border-slate-300 rounded-2xl p-3.5 text-xs text-slate-900 leading-relaxed font-sans focus:border-emerald-600 outline-none"
                            />
                          </div>

                          <button
                            type="button"
                            onClick={handleSavePolicyRules}
                            disabled={isSavingConfig}
                            className="w-full py-3 bg-[#00a884] hover:bg-[#009675] text-white font-black text-xs rounded-xl shadow-md transition active:scale-98 flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <span>💾</span>
                            <span>{isSavingConfig ? 'সেভ করা হচ্ছে...' : 'নীতি ও নিয়মাবলী সেভ করুন'}</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* FULL DEDICATED PAGE 3: FINE SCHEDULE & DEADLINE CONTROL */}
                    {hubTab === 'fine_schedule' && (
                      <div className="space-y-4 bg-white p-4 sm:p-6 rounded-3xl border-2 border-emerald-200 text-slate-800 shadow-md text-left">
                        <div className="border-b border-emerald-100 pb-3 flex items-center justify-between gap-2">
                          <div>
                            <h4 className="text-sm sm:text-base font-black text-teal-800 flex items-center gap-2">
                              <span>⏰</span>
                              <span>ডিপিএস/সঞ্চয় জমা দেওয়ার সময়সীমা ও জরিমানা সেটিংস</span>
                            </h4>
                            <p className="text-xs text-slate-500 mt-0.5">
                              মাসের কত তারিখ থেকে কত তারিখের মধ্যে ডিপিএস জমা দিতে হবে এবং কত তারিখ পার হলে কত টাকা জরিমানা প্রযোজ্য তা নির্ধারণ করুন।
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setHubTab(null)}
                            className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-black rounded-xl text-xs transition border border-emerald-300 shrink-0 cursor-pointer"
                          >
                            ⬅️ ব্যাক
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div>
                            <label className="text-xs font-bold text-slate-700 block mb-1">
                              মাসের প্রারম্ভিক জমার দিন (Start Day):
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={31}
                              value={fineStartDay}
                              onChange={(e) => setFineStartDay(Number(e.target.value))}
                              className="w-full bg-emerald-50/40 border border-slate-300 rounded-xl px-3.5 py-2 text-xs text-slate-900 font-black outline-none focus:border-teal-600"
                            />
                            <span className="text-[10px] text-slate-500 block mt-0.5">মাসের ১ম তারিখ থেকে জমা গ্রহণ শুরু</span>
                          </div>

                          <div>
                            <label className="text-xs font-bold text-slate-700 block mb-1">
                              জমা দেওয়ার শেষ সময়সীমা / ডেডলাইন (Deadline Day):
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={31}
                              value={fineDeadlineDay}
                              onChange={(e) => setFineDeadlineDay(Number(e.target.value))}
                              className="w-full bg-emerald-50/40 border border-slate-300 rounded-xl px-3.5 py-2 text-xs text-slate-900 font-black outline-none focus:border-teal-600"
                            />
                            <span className="text-[10px] text-slate-500 block mt-0.5">যেমন: ১৫ তারিখের পর (১৬ তারিখ থেকে) বিলম্ব ফি শুরু হবে</span>
                          </div>

                          <div>
                            <label className="text-xs font-bold text-slate-700 block mb-1">
                              বিলম্ব ফি/জরিমানের পরিমাণ (৳):
                            </label>
                            <input
                              type="number"
                              value={lateFineAmount}
                              onChange={(e) => setLateFineAmount(Number(e.target.value))}
                              className="w-full bg-emerald-50/40 border border-slate-300 rounded-xl px-3.5 py-2 text-xs text-slate-900 font-black outline-none focus:border-teal-600"
                            />
                          </div>

                          <div>
                            <label className="text-xs font-bold text-slate-700 block mb-1">
                              জরিমানা গণনার ধরণ:
                            </label>
                            <select
                              value={lateFineType}
                              onChange={(e) => setLateFineType(e.target.value as any)}
                              className="w-full bg-emerald-50/40 border border-slate-300 rounded-xl px-3.5 py-2 text-xs text-slate-900 font-bold outline-none focus:border-teal-600"
                            >
                              <option value="fixed">এককালীন নির্দিষ্ট জরিমানা (Fixed Fine)</option>
                              <option value="per_day">প্রতিদিনের অতিরিক্ত জরিমানা (Per Day Fine)</option>
                            </select>
                          </div>
                        </div>

                        <div className="flex items-center justify-between bg-emerald-50 p-3 rounded-2xl border border-emerald-200">
                          <div className="space-y-0.5">
                            <span className="text-xs font-bold text-slate-900">অটোমেটিক জরিমানা ধার্য সিস্টেম</span>
                            <p className="text-[10px] text-slate-600">ডেডলাইন অতিক্রম করলে জরিমানের নোটিশ ও হিসাব সচল থাকবে</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setLateFineEnabled(!lateFineEnabled)}
                            className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition cursor-pointer ${
                              lateFineEnabled ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
                            }`}
                          >
                            {lateFineEnabled ? '🟢 সচল (ON)' : '🔴 বন্ধ (OFF)'}
                          </button>
                        </div>

                        <div>
                          <label className="text-xs font-bold text-slate-700 block mb-1">
                            জরিমানা সংক্রান্ত নোটিশ বার্তা:
                          </label>
                          <input
                            type="text"
                            value={lateFineNoticeText}
                            onChange={(e) => setLateFineNoticeText(e.target.value)}
                            className="w-full bg-emerald-50/40 border border-slate-300 rounded-xl px-3.5 py-2.5 text-xs text-slate-900 outline-none focus:border-teal-600"
                          />
                        </div>

                        <button
                          type="button"
                          onClick={handleSaveFineSchedule}
                          disabled={isSavingConfig}
                          className="w-full py-3 bg-[#00a884] hover:bg-[#009675] text-white font-black text-xs rounded-xl shadow-md transition active:scale-98 flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <span>💾</span>
                          <span>{isSavingConfig ? 'সেভ করা হচ্ছে...' : 'জরিমানা ও সময়সীমা সেটিংস সেভ করুন'}</span>
                        </button>
                      </div>
                    )}

                    {/* FULL DEDICATED PAGE 4: DIVIDEND & CATEGORY PROFIT POLICY */}
                    {hubTab === 'dividend_policy' && (
                      <div className="space-y-4 bg-white p-4 sm:p-6 rounded-3xl border-2 border-emerald-200 text-slate-800 shadow-md text-left">
                        <div className="border-b border-emerald-100 pb-3 flex items-center justify-between gap-2">
                          <div>
                            <h4 className="text-sm sm:text-base font-black text-emerald-800 flex items-center gap-2">
                              <span>📊</span>
                              <span>মাসিক লভ্যাংশ বন্টন ও ক্যাটাগরি মুনাফা নীতি</span>
                            </h4>
                            <p className="text-xs text-slate-500 mt-0.5">
                              অনার, শেয়ার হোল্ডার এবং ইনভেস্টার ক্যাটাগরির জন্য লভ্যাংশ শতকরা (%) বন্টন হার ও নীতি আপডেট করুন।
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setHubTab(null)}
                            className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-black rounded-xl text-xs transition border border-emerald-300 shrink-0 cursor-pointer"
                          >
                            ⬅️ ব্যাক
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div className="bg-amber-50/60 p-3 rounded-2xl border border-amber-200 space-y-1">
                            <span className="text-xs font-black text-amber-900">👑 অনার (Owner)</span>
                            <label className="text-[10px] text-slate-600 block">মুনাফা শেয়ার (%):</label>
                            <input
                              type="number"
                              value={ownerProfitPct}
                              onChange={(e) => setOwnerProfitPct(Number(e.target.value))}
                              className="w-full bg-white border border-amber-300 rounded-xl px-3 py-1.5 text-xs text-slate-900 font-black outline-none focus:border-amber-500"
                            />
                          </div>

                          <div className="bg-blue-50/60 p-3 rounded-2xl border border-blue-200 space-y-1">
                            <span className="text-xs font-black text-blue-900">📈 শেয়ার হোল্ডার (Shareholder)</span>
                            <label className="text-[10px] text-slate-600 block">মুনাফা শেয়ার (%):</label>
                            <input
                              type="number"
                              value={shareholderProfitPct}
                              onChange={(e) => setShareholderProfitPct(Number(e.target.value))}
                              className="w-full bg-white border border-blue-300 rounded-xl px-3 py-1.5 text-xs text-slate-900 font-black outline-none focus:border-blue-500"
                            />
                          </div>

                          <div className="bg-emerald-50/60 p-3 rounded-2xl border border-emerald-200 space-y-1">
                            <span className="text-xs font-black text-emerald-900">💼 ইনভেস্টার (Investor)</span>
                            <label className="text-[10px] text-slate-600 block">মুনাফা শেয়ার (%):</label>
                            <input
                              type="number"
                              value={investorProfitPct}
                              onChange={(e) => setInvestorProfitPct(Number(e.target.value))}
                              className="w-full bg-white border border-emerald-300 rounded-xl px-3 py-1.5 text-xs text-slate-900 font-black outline-none focus:border-emerald-500"
                            />
                          </div>
                        </div>

                        <div className="space-y-3">
                          <div>
                            <label className="text-xs font-bold text-slate-700 block mb-1">
                              মাসিক লভ্যাংশ প্রদানের তারিখ (Payout Day):
                            </label>
                            <input
                              type="number"
                              min={1}
                              max={31}
                              value={dividendPayoutDay}
                              onChange={(e) => setDividendPayoutDay(Number(e.target.value))}
                              className="w-full bg-emerald-50/40 border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-900 font-black outline-none focus:border-emerald-600"
                            />
                          </div>

                          <div>
                            <label className="text-xs font-bold text-slate-700 block mb-1">
                              মুনাফা বন্টন সংক্রান্ত বিশেষ নীতি নির্দেশিকা:
                            </label>
                            <textarea
                              rows={3}
                              value={dividendPolicyNotes}
                              onChange={(e) => setDividendPolicyNotes(e.target.value)}
                              className="w-full bg-emerald-50/40 border border-slate-300 rounded-xl p-3 text-xs text-slate-900 outline-none focus:border-emerald-600"
                            />
                          </div>

                          <button
                            type="button"
                            onClick={handleSaveDividendPolicy}
                            disabled={isSavingConfig}
                            className="w-full py-3 bg-[#00a884] hover:bg-[#009675] text-white font-black text-xs rounded-xl shadow-md transition active:scale-98 flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <span>💾</span>
                            <span>{isSavingConfig ? 'সেভ করা হচ্ছে...' : 'লভ্যাংশ বন্টন নীতি সেভ করুন'}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  /* WHEN NO HUB TAB IS SELECTED -> SHOW MAIN SAMITY MASTER OVERVIEW DASHBOARD */
                  <div className="space-y-2.5 animate-fade-in">
            {/* UNIFIED MASTER CONTROL FRAME: 8 KPI Cards + 12-Month Grid + 10 Filters + 3 Actions + 4 Master Tabs */}
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs divide-y divide-slate-200/80">
              {/* 1 & 2. 8 Capital KPI Cards + 12-Month Collection Strip */}
              <AdminSectionAuditBar
                adminTab="samity"
                sectionAuditEngine={sectionAuditEngine}
                openSectionAuditModal={openSectionAuditModal}
                requestAlert={requestAlert}
                embedded={true}
              />

              {/* 3. 10-Section Member Category & Status Filter Hub (2 compact rows × 5 columns) */}
              {(() => {
                const {
                  ownerUsers,
                  samityShareholderUsers,
                  investorUsers,
                  supporterUsers,
                  generalAppUsers,
                  switchOffUsers,
                  paidCurrentMonthUsers,
                  dueCurrentMonthUsers,
                  appLockResetUsers,
                  dueFineMembersCount,
                  paidFineMembersCount,
                  totalDueFineHub,
                  totalPaidFineHub
                } = samityMetrics;

                return (
                  <div className="bg-white px-2 py-2 sm:px-3 sm:py-2.5 text-slate-900 space-y-1.5 border-t border-emerald-200">
                    {appLockResetUsers.length > 0 && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => setGeneralMemberFilterTab('reset_requests')}
                          className="bg-rose-50 hover:bg-rose-100 border border-rose-300 px-2 py-0.5 rounded-md flex items-center gap-1 cursor-pointer transition shadow-2xs"
                        >
                          <span className="text-[10px] font-black text-rose-700 tabular-nums">
                            🔒 {appLockResetUsers.length}টি রিসেট রিকোয়েস্ট
                          </span>
                        </button>
                      </div>
                    )}

                    {/* Row 1: 5 Member Categories */}
                    <div className="grid grid-cols-5 gap-1">
                      <button
                        type="button"
                        onClick={() => setGeneralMemberFilterTab(generalMemberFilterTab === 'owner' ? 'all' : 'owner')}
                        className={`py-1.5 px-0.5 rounded-lg transition flex flex-col items-center justify-between text-center cursor-pointer min-h-[46px] ${
                          generalMemberFilterTab === 'owner'
                            ? 'bg-rose-600 text-white ring-2 ring-rose-300 font-black shadow-xs'
                            : 'bg-[#f4faf7] hover:bg-rose-50 text-slate-800 border border-emerald-200/90 hover:border-rose-300 shadow-2xs'
                        }`}
                      >
                        <span className="text-[9.5px] sm:text-[10.5px] font-black leading-tight truncate max-w-full">🔴 ওনার</span>
                        <span className={`text-[8px] font-mono tabular-nums font-bold truncate max-w-full ${generalMemberFilterTab === 'owner' ? 'text-rose-100' : 'text-rose-700'}`}>৳৫,০০০</span>
                        <span className={`text-[9px] font-mono tabular-nums font-black ${generalMemberFilterTab === 'owner' ? 'text-white' : 'text-slate-900'}`}>{ownerUsers.length} জন</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setGeneralMemberFilterTab(generalMemberFilterTab === 'shareholder' ? 'all' : 'shareholder')}
                        className={`py-1.5 px-0.5 rounded-lg transition flex flex-col items-center justify-between text-center cursor-pointer min-h-[46px] ${
                          generalMemberFilterTab === 'shareholder'
                            ? 'bg-blue-600 text-white ring-2 ring-blue-300 font-black shadow-xs'
                            : 'bg-[#f4faf7] hover:bg-blue-50 text-slate-800 border border-emerald-200/90 hover:border-blue-300 shadow-2xs'
                        }`}
                      >
                        <span className="text-[9.5px] sm:text-[10.5px] font-black leading-tight truncate max-w-full">🔵 শেয়ার</span>
                        <span className={`text-[8px] font-mono tabular-nums font-bold truncate max-w-full ${generalMemberFilterTab === 'shareholder' ? 'text-blue-100' : 'text-blue-700'}`}>৳৩,০০০</span>
                        <span className={`text-[9px] font-mono tabular-nums font-black ${generalMemberFilterTab === 'shareholder' ? 'text-white' : 'text-slate-900'}`}>{samityShareholderUsers.length} জন</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setGeneralMemberFilterTab(generalMemberFilterTab === 'investor' ? 'all' : 'investor')}
                        className={`py-1.5 px-0.5 rounded-lg transition flex flex-col items-center justify-between text-center cursor-pointer min-h-[46px] ${
                          generalMemberFilterTab === 'investor'
                            ? 'bg-[#007a5e] text-white ring-2 ring-emerald-300 font-black shadow-xs'
                            : 'bg-[#f4faf7] hover:bg-emerald-50 text-slate-800 border border-emerald-200/90 hover:border-emerald-400 shadow-2xs'
                        }`}
                      >
                        <span className="text-[9.5px] sm:text-[10.5px] font-black leading-tight truncate max-w-full">🟢 ইনভেস্টার</span>
                        <span className={`text-[8px] font-mono tabular-nums font-bold truncate max-w-full ${generalMemberFilterTab === 'investor' ? 'text-emerald-100' : 'text-emerald-700'}`}>৳২,০০০</span>
                        <span className={`text-[9px] font-mono tabular-nums font-black ${generalMemberFilterTab === 'investor' ? 'text-white' : 'text-slate-900'}`}>{investorUsers.length} জন</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setGeneralMemberFilterTab(generalMemberFilterTab === 'supporter' ? 'all' : 'supporter')}
                        className={`py-1.5 px-0.5 rounded-lg transition flex flex-col items-center justify-between text-center cursor-pointer min-h-[46px] ${
                          generalMemberFilterTab === 'supporter'
                            ? 'bg-amber-500 text-slate-950 ring-2 ring-amber-300 font-black shadow-xs'
                            : 'bg-[#f4faf7] hover:bg-amber-50 text-slate-800 border border-emerald-200/90 hover:border-amber-300 shadow-2xs'
                        }`}
                      >
                        <span className="text-[9.5px] sm:text-[10.5px] font-black leading-tight truncate max-w-full">🟡 সাপোর্টার</span>
                        <span className={`text-[8px] font-mono tabular-nums font-bold truncate max-w-full ${generalMemberFilterTab === 'supporter' ? 'text-slate-900' : 'text-amber-700'}`}>৳১,০০০</span>
                        <span className={`text-[9px] font-mono tabular-nums font-black ${generalMemberFilterTab === 'supporter' ? 'text-slate-950' : 'text-slate-900'}`}>{supporterUsers.length} জন</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setGeneralMemberFilterTab(generalMemberFilterTab === 'general' ? 'all' : 'general')}
                        className={`py-1.5 px-0.5 rounded-lg transition flex flex-col items-center justify-between text-center cursor-pointer min-h-[46px] ${
                          generalMemberFilterTab === 'general'
                            ? 'bg-slate-700 text-white ring-2 ring-slate-300 font-black shadow-xs'
                            : 'bg-[#f4faf7] hover:bg-slate-100 text-slate-800 border border-emerald-200/90 hover:border-slate-400 shadow-2xs'
                        }`}
                      >
                        <span className="text-[9.5px] sm:text-[10.5px] font-black leading-tight truncate max-w-full">⚪ সাধারণ</span>
                        <span className={`text-[8px] font-mono font-bold truncate max-w-full ${generalMemberFilterTab === 'general' ? 'text-slate-200' : 'text-slate-500'}`}>ফ্রি</span>
                        <span className={`text-[9px] font-mono tabular-nums font-black ${generalMemberFilterTab === 'general' ? 'text-white' : 'text-slate-900'}`}>{generalAppUsers.length} জন</span>
                      </button>
                    </div>

                    {/* Row 2: 5 Status & Payment Filters (সাব এডমিন -> অটো জরিমানা) */}
                    <div className="grid grid-cols-5 gap-1">
                      <button
                        type="button"
                        onClick={() => setGeneralMemberFilterTab('all')}
                        className={`py-1.5 px-0.5 rounded-lg transition flex flex-col items-center justify-between text-center cursor-pointer min-h-[46px] ${
                          generalMemberFilterTab === 'all'
                            ? 'bg-[#007a5e] text-white ring-2 ring-emerald-300 font-black shadow-xs'
                            : 'bg-[#f4faf7] hover:bg-emerald-50 text-slate-800 border border-emerald-200/90 hover:border-emerald-400 shadow-2xs'
                        }`}
                      >
                        <span className="text-[9.5px] sm:text-[10.5px] font-black leading-tight truncate max-w-full">👥 সর্বমোট</span>
                        <span className={`text-[8px] font-bold truncate max-w-full ${generalMemberFilterTab === 'all' ? 'text-emerald-100' : 'text-emerald-700'}`}>সকল</span>
                        <span className={`text-[9px] font-mono tabular-nums font-black ${generalMemberFilterTab === 'all' ? 'text-white' : 'text-slate-900'}`}>{users.length} জন</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setGeneralMemberFilterTab(generalMemberFilterTab === 'late_fines' ? 'all' : 'late_fines')}
                        className={`py-1.5 px-0.5 rounded-lg transition flex flex-col items-center justify-between text-center cursor-pointer min-h-[46px] ${
                          generalMemberFilterTab === 'late_fines'
                            ? 'bg-rose-600 text-white ring-2 ring-rose-300 font-black shadow-xs'
                            : 'bg-[#f4faf7] hover:bg-rose-50 text-slate-800 border border-emerald-200/90 hover:border-rose-300 shadow-2xs'
                        }`}
                      >
                        <span className="text-[9.5px] sm:text-[10.5px] font-black leading-tight truncate max-w-full">⏰ জরিমানা</span>
                        <span className={`text-[8px] font-mono tabular-nums font-bold truncate max-w-full ${generalMemberFilterTab === 'late_fines' ? 'text-rose-100' : 'text-rose-700'}`}>
                          {totalDueFineHub > 0 ? `৳${totalDueFineHub.toLocaleString('en-US')}` : totalPaidFineHub > 0 ? `আদায় ৳${totalPaidFineHub.toLocaleString('en-US')}` : '১৬ তাং থেকে'}
                        </span>
                        <span className={`text-[9px] font-mono tabular-nums font-black ${generalMemberFilterTab === 'late_fines' ? 'text-white' : 'text-slate-900'}`}>
                          {dueFineMembersCount > 0 ? `${dueFineMembersCount} জন` : `${paidFineMembersCount} জন`}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setGeneralMemberFilterTab(generalMemberFilterTab === 'switch_off' ? 'all' : 'switch_off')}
                        className={`py-1.5 px-0.5 rounded-lg transition flex flex-col items-center justify-between text-center cursor-pointer min-h-[46px] ${
                          generalMemberFilterTab === 'switch_off'
                            ? 'bg-rose-600 text-white ring-2 ring-rose-300 font-black shadow-xs'
                            : 'bg-[#f4faf7] hover:bg-rose-50 text-slate-800 border border-emerald-200/90 hover:border-rose-300 shadow-2xs'
                        }`}
                      >
                        <span className="text-[9.5px] sm:text-[10.5px] font-black leading-tight truncate max-w-full">🔴 সুইচ অফ</span>
                        <span className={`text-[8px] font-bold truncate max-w-full ${generalMemberFilterTab === 'switch_off' ? 'text-rose-100' : 'text-rose-700'}`}>বন্ধ</span>
                        <span className={`text-[9px] font-mono tabular-nums font-black ${generalMemberFilterTab === 'switch_off' ? 'text-white' : 'text-slate-900'}`}>{switchOffUsers.length} জন</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setGeneralMemberFilterTab(generalMemberFilterTab === 'paid_current_month' ? 'all' : 'paid_current_month')}
                        className={`py-1.5 px-0.5 rounded-lg transition flex flex-col items-center justify-between text-center cursor-pointer min-h-[46px] ${
                          generalMemberFilterTab === 'paid_current_month'
                            ? 'bg-emerald-600 text-white ring-2 ring-emerald-300 font-black shadow-xs'
                            : 'bg-[#f4faf7] hover:bg-emerald-50 text-slate-800 border border-emerald-200/90 hover:border-emerald-400 shadow-2xs'
                        }`}
                      >
                        <span className="text-[9.5px] sm:text-[10.5px] font-black leading-tight truncate max-w-full">🟢 মাস ওকে</span>
                        <span className={`text-[8px] font-bold truncate max-w-full ${generalMemberFilterTab === 'paid_current_month' ? 'text-emerald-100' : 'text-emerald-700'}`}>পরিশোধিত</span>
                        <span className={`text-[9px] font-mono tabular-nums font-black ${generalMemberFilterTab === 'paid_current_month' ? 'text-white' : 'text-slate-900'}`}>{paidCurrentMonthUsers.length} জন</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setGeneralMemberFilterTab(generalMemberFilterTab === 'due_current_month' ? 'all' : 'due_current_month')}
                        className={`py-1.5 px-0.5 rounded-lg transition flex flex-col items-center justify-between text-center cursor-pointer min-h-[46px] ${
                          generalMemberFilterTab === 'due_current_month'
                            ? 'bg-amber-500 text-slate-950 ring-2 ring-amber-300 font-black shadow-xs'
                            : 'bg-[#f4faf7] hover:bg-amber-50 text-slate-800 border border-emerald-200/90 hover:border-amber-300 shadow-2xs'
                        }`}
                      >
                        <span className="text-[9.5px] sm:text-[10.5px] font-black leading-tight truncate max-w-full">⚠️ বকেয়া</span>
                        <span className={`text-[8px] font-bold truncate max-w-full ${generalMemberFilterTab === 'due_current_month' ? 'text-slate-900' : 'text-amber-700'}`}>অপরিশোধিত</span>
                        <span className={`text-[9px] font-mono tabular-nums font-black ${generalMemberFilterTab === 'due_current_month' ? 'text-slate-950' : 'text-slate-900'}`}>{dueCurrentMonthUsers.length} জন</span>
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* 4. Compact 3-Button Serial / Pending / Add Member Action Row */}
              <div className="bg-slate-50/80 px-2 py-2 sm:px-3 space-y-2">
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    disabled={isResequencing}
                    onClick={handleResequenceAllMemberIds}
                    className="px-2 py-1.5 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-[10.5px] sm:text-[11px] rounded-lg transition cursor-pointer shadow-2xs flex items-center justify-center gap-1 disabled:opacity-50 whitespace-nowrap truncate"
                    title="সকল সদস্যের সিরিয়াল নম্বর 1 থেকে পরপর ঠিক করুন"
                  >
                    <RefreshCw className={`w-3 h-3 shrink-0 ${isResequencing ? 'animate-spin' : ''}`} />
                    <span className="truncate">{isResequencing ? 'ফিক্স হচ্ছে...' : 'সিরিয়াল ফিক্স'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSamityActiveSubTab('pending_applications')}
                    className="px-2 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-black text-[10.5px] sm:text-[11px] rounded-lg transition cursor-pointer shadow-2xs flex items-center justify-center gap-1 active:scale-95 whitespace-nowrap truncate"
                    title="সমিতিতে যোগদানের অপেক্ষমান সদস্য আবেদনপত্রসমূহ যাচাই-বাছাই ও অনুমোদন করুন"
                  >
                    <span className="truncate">পেন্ডিং</span>
                    <span className="bg-white text-rose-800 text-[9.5px] font-mono tabular-nums font-black px-1.5 py-0.2 rounded-full shrink-0">
                      {users.filter((u: any) => u.samityStatus === 'pending' || (u.samityAppliedAt && u.samityStatus !== 'approved' && u.samityStatus !== 'rejected')).length}টি
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowAddMemberForm(!showAddMemberForm)}
                    className={`px-2 py-1.5 text-[10.5px] sm:text-[11px] font-black rounded-lg transition cursor-pointer flex items-center justify-center gap-1 whitespace-nowrap truncate ${
                      showAddMemberForm
                        ? 'bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200'
                        : 'bg-[#00a884] hover:bg-[#009675] text-white shadow-2xs active:scale-95'
                    }`}
                  >
                    <span className="truncate">{showAddMemberForm ? '✕ ফর্ম বন্ধ' : '+ নতুন সদস্য'}</span>
                  </button>
                </div>

            {/* Collapsing New Member Registration Form */}
            {showAddMemberForm && (
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3 animate-fade-in">
                <div className="border-b border-slate-200 pb-2">
                  <h3 className="text-xs sm:text-sm font-black text-slate-800 flex items-center gap-1.5">
                    👥 নতুন সমবায় সদস্য ম্যানুয়াল রেজিষ্ট্রেশন
                  </h3>
                  <p className="text-[10px] text-slate-500">মেম্বার আইডি, মোবাইল নম্বর, 4 ডিজিটের পিন ও প্রারম্ভিক শেয়ার সঞ্চয় দিয়ে সরাসরি যুক্ত করুন।</p>
                </div>

                {regSuccess && (
                  <div className="bg-emerald-50 border border-emerald-200 text-[#00a884] text-xs p-2.5 rounded-xl font-bold">
                    {regSuccess}
                  </div>
                )}
                {regError && (
                  <div className="bg-rose-50 border border-rose-200 text-rose-600 text-xs p-2.5 rounded-xl font-bold">
                    {regError}
                  </div>
                )}

                <form onSubmit={handleManualMemberRegistration} className="space-y-3">
                  {/* Row 1: Name, Phone, PIN */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">সদস্যের নাম (বাংলায়/ইংরেজিতে)</label>
                      <input
                        type="text"
                        required
                        value={newMemberName}
                        onChange={(e) => setNewMemberName(e.target.value)}
                        placeholder="যেমন: মোঃ রাজিব আহমেদ"
                        className="w-full bg-white border border-slate-250 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-850 outline-none focus:border-[#00a884]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">মোবাইল নাম্বার (11 ডিজিট)</label>
                      <input
                        type="tel"
                        required
                        maxLength={11}
                        value={newMemberPhone}
                        onChange={(e) => setNewMemberPhone(e.target.value.replace(/\D/g, ''))}
                        placeholder="017XXXXXXXX"
                        className="w-full bg-white border border-slate-250 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-850 outline-none focus:border-[#00a884]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">4 ডিজিটের সিকিউরিটি পিন</label>
                      <input
                        type="password"
                        required
                        maxLength={4}
                        value={newMemberPin}
                        onChange={(e) => setNewMemberPin(e.target.value.replace(/\D/g, ''))}
                        placeholder="XXXX"
                        className="w-full bg-white border border-slate-250 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-850 text-center tracking-widest outline-none focus:border-[#00a884]"
                      />
                    </div>
                  </div>

                  {/* Row 2: Member ID Normalization & Groups */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">সদস্য আইডি (BNB ফরম্যাট)</label>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          required
                          value={newMemberId}
                          onChange={(e) => setNewMemberId(e.target.value.toUpperCase())}
                          placeholder="BNB00000001"
                          className="flex-1 bg-white border border-slate-250 rounded-xl px-2.5 py-1.5 text-xs font-mono font-bold text-slate-850 outline-none focus:border-[#00a884]"
                        />
                        <button
                          type="button"
                          onClick={autoGenerateMemberId}
                          className="px-2.5 bg-teal-50 hover:bg-teal-100 text-[#00a884] border border-teal-200 text-[11px] font-black rounded-xl transition cursor-pointer"
                        >
                          অটো
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">অ্যাকাউন্ট ক্যাটাগরি রোল</label>
                      <select
                        value={newRole}
                        onChange={(e: any) => setNewRole(e.target.value)}
                        className="w-full bg-white border border-slate-250 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-850 outline-none focus:border-[#00a884]"
                      >
                        <option value="user">USER (কো-অপারেটিভ সাধারণ সদস্য)</option>
                        <option value="admin">ADMIN (মাস্টার ডিরেক্টর/পরিচালক)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">সদস্য গ্রুপ ক্যাটাগরি</label>
                      <select
                        value={newMemberGroup}
                        onChange={(e: any) => setNewMemberGroup(e.target.value)}
                        className="w-full bg-white border border-slate-250 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-850 outline-none focus:border-[#00a884]"
                      >
                        <option value="general">সাধারণ সদস্য (5,000 টাকা লোন ক্যাটাগরি)</option>
                        <option value="admin">ভিআইপি গ্রুপ (বিশেষ ক্যাটাগরি লোন)</option>
                      </select>
                    </div>
                  </div>

                  {/* Row 3: Initial Balances */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1 border-t border-slate-200">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">মেইন ওয়ালেট (৳)</label>
                      <input
                        type="number"
                        value={newMainsBal}
                        onChange={(e) => setNewMainsBal(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-mono font-bold text-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">টেলিকম ব্যালেন্স (৳)</label>
                      <input
                        type="number"
                        value={newTelBal}
                        onChange={(e) => setNewTelBal(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-mono font-bold text-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">সুপার শপ ব্যালেন্স (৳)</label>
                      <input
                        type="number"
                        value={newShopBal}
                        onChange={(e) => setNewShopBal(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-mono font-bold text-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">শেয়ার সঞ্চয়/DPS (৳)</label>
                      <input
                        type="number"
                        value={newSavings}
                        onChange={(e) => setNewSavings(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-mono font-bold text-slate-800"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-0.5">বকেয়া ঋণ স্থিতি (৳)</label>
                      <input
                        type="number"
                        value={newDueLoan}
                        onChange={(e) => setNewDueLoan(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-mono font-bold text-slate-800 text-red-700"
                      />
                    </div>
                  </div>

                  <div className="flex gap-2 justify-end pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddMemberForm(false);
                        setRegSuccess('');
                        setRegError('');
                      }}
                      className="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-black rounded-lg transition cursor-pointer"
                    >
                      বাতিল
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-1.5 bg-[#00a884] hover:bg-[#009675] text-white text-xs font-black rounded-lg shadow-xs transition cursor-pointer"
                    >
                      নিশ্চিত মেম্বারশিপ এড করুন
                    </button>
                  </div>
                </form>
              </div>
            )}
              </div>

              {/* 5. Compact 4-Tab Master Management Bar (Footer strip of unified frame) */}
              <div className="bg-[#007a5e] p-1.5">
                <div className="grid grid-cols-4 gap-1">
                  <button
                    type="button"
                    onClick={() => setHubTab('investments')}
                    className="px-1 sm:px-2 py-1.5 rounded-lg text-[10px] sm:text-[11px] font-black transition flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap min-w-0 text-white bg-white/10 hover:bg-white/20 active:scale-95"
                  >
                    <span className="text-xs shrink-0">📈</span>
                    <span className="truncate">১. ইনভেস্ট</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setHubTab('policy_rules')}
                    className="px-1 sm:px-2 py-1.5 rounded-lg text-[10px] sm:text-[11px] font-black transition flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap min-w-0 text-white bg-white/10 hover:bg-white/20 active:scale-95"
                  >
                    <span className="text-xs shrink-0">📜</span>
                    <span className="truncate">২. নিয়মাবলী</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setHubTab('fine_schedule')}
                    className="px-1 sm:px-2 py-1.5 rounded-lg text-[10px] sm:text-[11px] font-black transition flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap min-w-0 text-white bg-white/10 hover:bg-white/20 active:scale-95"
                  >
                    <span className="text-xs shrink-0">⏰</span>
                    <span className="truncate">৩. জরিমানা</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setHubTab('dividend_policy')}
                    className="px-1 sm:px-2 py-1.5 rounded-lg text-[10px] sm:text-[11px] font-black transition flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap min-w-0 text-white bg-white/10 hover:bg-white/20 active:scale-95"
                  >
                    <span className="text-xs shrink-0">📊</span>
                    <span className="truncate">৪. লভ্যাংশ</span>
                  </button>
                </div>
              </div>
            </div>

            {/* ⚙️ সদস্যদের তথ্য এডিট অন/অফ সুইচ - Compact Single Row */}
            <div className="bg-gradient-to-r from-amber-50 via-orange-50 to-emerald-50 border border-amber-200/90 px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-xl shadow-2xs flex items-center justify-between gap-2 text-left">
              <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                <span className="text-sm shrink-0">⚙️</span>
                <h3 className="text-[11px] sm:text-xs font-black text-slate-900 truncate">
                  সদস্যদের নিজ তথ্য এডিট সুইচ
                </h3>
                <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wide border shrink-0 ${
                  cfgAllowProfileSelfEdit
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                    : 'bg-rose-100 text-rose-800 border-rose-300'
                }`}>
                  {cfgAllowProfileSelfEdit ? '🟢 অন (ON)' : '🔴 অফ (OFF)'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => handleToggleProfileSelfEdit(!cfgAllowProfileSelfEdit)}
                className={`px-2.5 sm:px-3 py-1 rounded-lg text-[10px] sm:text-[10.5px] font-black transition cursor-pointer shrink-0 shadow-2xs flex items-center justify-center gap-1 ${
                  cfgAllowProfileSelfEdit
                    ? 'bg-rose-600 hover:bg-rose-700 active:scale-95 text-white'
                    : 'bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white'
                }`}
              >
                <span>{cfgAllowProfileSelfEdit ? '🔒 অফ করুন' : '🔓 অন করুন'}</span>
              </button>
            </div>

            {/* Filter and Search Section for Directory */}
            {(() => {
              const {
                samityRegisteredCount,
                generalAppCount,
                samityPendingCount,
                totalSamityDepositAll,
                totalRegularSavingsAll,
                totalExtraInvestAll,
                totalSamityDueFineBar,
                totalSamityUnpaidInstallmentBar,
                totalSamityDueFineMembersBar
              } = samityMetrics;

              return (
                <div className="bg-white border border-slate-150 rounded-3xl p-2.5 sm:p-4.5 space-y-3 pb-12 overflow-x-hidden w-full min-w-0">

                  {/* 2-Column Samity Balance Summary: Left Green (Total Deposit with Invest) | Right Red (Overdue & Late Fine 1 BDT/1000/day after 15th) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 min-w-0">
                    <div className="rounded-2xl border-2 border-emerald-300 bg-gradient-to-br from-emerald-50 via-white to-teal-50/70 p-2.5 sm:p-3 shadow-2xs flex flex-col justify-between min-w-0 overflow-hidden">
                      <div className="flex items-start justify-between gap-1.5 flex-wrap">
                        <span className="text-[10.5px] sm:text-[11px] font-black text-emerald-900 leading-tight min-w-0">
                          💚 সমিতির মোট জমা (ইনভেস্ট সহ)
                        </span>
                        <span className="text-[8.5px] font-black bg-emerald-600 text-white px-1.5 py-0.5 rounded-md shrink-0">
                          {samityRegisteredCount} জন
                        </span>
                      </div>
                      <div className="mt-1.5 min-w-0">
                        <div className="text-lg sm:text-xl font-black font-mono tabular-nums text-emerald-950 tracking-tight break-all">
                          ৳{totalSamityDepositAll.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[9.5px] font-bold text-emerald-800">
                          <span>সঞ্চয়: ৳{totalRegularSavingsAll.toLocaleString('en-US')}</span>
                          <span>•</span>
                          <span className="text-amber-700">এক্সট্রা ইনভেস্ট: ৳{totalExtraInvestAll.toLocaleString('en-US')}</span>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setGeneralMemberFilterTab('late_fines')}
                      className="text-left rounded-2xl border-2 border-rose-300 bg-gradient-to-br from-rose-50 via-white to-red-50/80 hover:border-rose-400 p-2.5 sm:p-3 shadow-2xs transition cursor-pointer flex flex-col justify-between min-w-0 overflow-hidden"
                    >
                      <div className="flex items-start justify-between gap-1.5 flex-wrap">
                        <span className="text-[10.5px] sm:text-[11px] font-black text-rose-900 leading-tight min-w-0">
                          ⚠️ বকেয়া ও বিলম্ব জরিমানা
                        </span>
                        <span className="text-[8.5px] font-black bg-rose-600 text-white px-1.5 py-0.5 rounded-md shrink-0">
                          হাজারে ৳{Math.max(1, Number(appConfig?.lateFineAmount) || 1)}/দিন
                        </span>
                      </div>
                      <div className="mt-1.5 min-w-0">
                        <div className="text-lg sm:text-xl font-black font-mono tabular-nums text-rose-700 tracking-tight break-all">
                          ৳{totalSamityDueFineBar.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[9.5px] font-bold text-rose-800">
                          <span>জরিমানা বকেয়া: {totalSamityDueFineMembersBar} জন</span>
                          <span>•</span>
                          <span>বকেয়া কিস্তি: ৳{totalSamityUnpaidInstallmentBar.toLocaleString('en-US')}</span>
                        </div>
                        <p className="text-[8.5px] font-extrabold text-rose-600 mt-0.5 leading-snug">
                          ১৫ তারিখের ভিতরে পরিশোধ বাধ্যতামূলক • জরিমানা তালিকা দেখতে ক্লিক করুন →
                        </p>
                      </div>
                    </button>
                  </div>

                  <div className="flex flex-col sm:flex-row items-center justify-between gap-2.5">
                    <div className="w-full sm:flex-1 relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                      <input
                        type="text"
                        value={generalMemberSearch}
                        onChange={(e) => setGeneralMemberSearch(e.target.value)}
                        onFocus={(e) => {
                          setTimeout(() => {
                            e.target.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          }, 250);
                        }}
                        placeholder="সদস্যের নাম, মোবাইল নাম্বার অথবা মেম্বার আইডি (যেমন: BNB00000030) দিয়ে খুঁজুন..."
                        className="w-full pl-9 pr-9 py-2 bg-slate-50 border border-slate-200 focus:border-[#00a884] focus:bg-white rounded-xl text-xs font-bold text-slate-800 outline-none transition shadow-2xs"
                      />
                      {generalMemberSearch && (
                        <button
                          type="button"
                          onClick={() => setGeneralMemberSearch('')}
                          className="absolute right-2.5 top-2 p-0.5 rounded-full hover:bg-slate-200 text-slate-400 hover:text-slate-600 transition cursor-pointer"
                          title="সার্চ মুছুন"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
                      <span className="text-[11px] font-bold text-slate-500 whitespace-nowrap">সাজান:</span>
                      <select
                        value={memberSortOrder}
                        onChange={(e: any) => setMemberSortOrder(e.target.value)}
                        className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-800 outline-none focus:border-[#00a884] cursor-pointer"
                      >
                        <option value="id_asc">🔢 সিরিয়াল নম্বর (1 ➔ N)</option>
                        <option value="id_desc">🔢 উল্টো সিরিয়াল (N ➔ 1)</option>
                        <option value="newest">🕒 নতুন নিবন্ধন প্রথম</option>
                        <option value="balance_desc">💰 মোট ব্যালেন্স অনুযায়ী</option>
                      </select>
                    </div>
                  </div>

                  {/* Members Grid/List */}
                  <div className="space-y-2">
                    {(() => {
                      const isSamityMemberUser = (u: any) => isRegisteredSamityInvestor(u);
                      const {
                        totalSwitchOffRefundAmount,
                        fineMapByUid,
                        totalDueFineHub: totalDueFineAll,
                        totalPaidFineHub: totalPaidFineAll,
                        dueFineMembersCount: dueFineCountAll,
                        paidFineMembersCount: paidFineCountAll,
                        allFineCountAll
                      } = samityMetrics;
                      const filtered = filteredMembersList;

                      return (
                        <div className="space-y-3">
                          {/* ⏰ Automatic Late Fine Dashboard (16th onwards every month) */}
                          {generalMemberFilterTab === 'late_fines' && (
                            <div className="bg-white border-2 border-rose-200 rounded-2xl p-3 sm:p-3.5 space-y-2.5 shadow-2xs text-slate-900">
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-rose-100 pb-2">
                                <div>
                                  <h4 className="font-black text-rose-900 text-xs sm:text-sm flex items-center gap-1.5">
                                    <span>⏰</span>
                                    <span>মাসিক অটো বিলম্ব জরিমানা খাতা ({lateFineCurMonthObj.name} {lateFineCurYear})</span>
                                  </h4>
                                  <p className="text-[10.5px] text-slate-600 font-bold mt-0.5">
                                    প্রতি মাসের ১৫ তারিখের ভিতরে কিস্তি পরিশোধ বাধ্যতামূলক। ১৬ তারিখ থেকে প্রতিটি বকেয়া কিস্তির জন্য প্রতিদিন হাজারে ৳{Math.max(1, Number(appConfig?.lateFineAmount) || 1)} হারে (৳১,০০০-এ ৳১/দিন, ৳২,০০০-এ ৳২/দিন, ৳৩,০০০-এ ৳৩/দিন, ৳৫,০০০-এ ৳৫/দিন) অটো জরিমানা যুক্ত হয় (আজ {lateFineCurDay} তারিখ{lateFineCurDay >= 16 ? ` • ${lateFineCurDay - 15} দিন বিলম্ব` : ' • নিয়মিত সময়'})।
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  disabled={isSavingConfig}
                                  onClick={handleToggleGlobalFineSystem}
                                  className={`text-[10px] font-black px-2.5 py-1 rounded-lg border shrink-0 cursor-pointer transition active:scale-95 ${
                                    appConfig?.autoFineEnabled !== false && appConfig?.lateFineEnabled !== false
                                      ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-300'
                                      : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-300'
                                  }`}
                                  title="অটো জরিমানা সিস্টেম চালু বা বন্ধ করতে ক্লিক করুন"
                                >
                                  {appConfig?.autoFineEnabled !== false && appConfig?.lateFineEnabled !== false ? '🟢 অটো জরিমানা চালু (ক্লিক)' : '🔴 অটো জরিমানা বন্ধ (চালু করুন)'}
                                </button>
                              </div>

                              {/* 3 KPI Summary Cards */}
                              <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2 text-center">
                                  <div className="text-[9.5px] font-black text-emerald-800">✅ জরিমানা পাওয়া গেছে</div>
                                  <div className="text-sm sm:text-base font-black font-mono text-emerald-950 tabular-nums mt-0.5">
                                    ৳{totalPaidFineAll.toLocaleString('en-US')}
                                  </div>
                                  <div className="text-[9px] font-bold text-emerald-700">{paidFineCountAll} জন সদস্য থেকে</div>
                                </div>
                                <div className="bg-rose-50 border border-rose-200 rounded-xl p-2 text-center">
                                  <div className="text-[9.5px] font-black text-rose-800">⏳ জরিমানা বকেয়া আছে</div>
                                  <div className="text-sm sm:text-base font-black font-mono text-rose-950 tabular-nums mt-0.5">
                                    ৳{totalDueFineAll.toLocaleString('en-US')}
                                  </div>
                                  <div className="text-[9px] font-bold text-rose-700">{dueFineCountAll} জন সদস্যের কাছে</div>
                                </div>
                                <div className="bg-amber-50 border border-amber-200 rounded-xl p-2 text-center">
                                  <div className="text-[9.5px] font-black text-amber-900">📊 মোট জরিমানা হিসাব</div>
                                  <div className="text-sm sm:text-base font-black font-mono text-amber-950 tabular-nums mt-0.5">
                                    ৳{(totalPaidFineAll + totalDueFineAll).toLocaleString('en-US')}
                                  </div>
                                  <div className="text-[9px] font-bold text-amber-800">{allFineCountAll} জন মোট</div>
                                </div>
                              </div>

                              {/* Sub-filter Tabs */}
                              <div className="grid grid-cols-3 gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setFineSubTab('due')}
                                  className={`py-1.5 px-2 rounded-xl text-[10.5px] font-black border transition cursor-pointer ${
                                    fineSubTab === 'due'
                                      ? 'bg-rose-600 text-white border-rose-700 shadow-2xs'
                                      : 'bg-rose-50/70 text-rose-800 border-rose-200 hover:bg-rose-100'
                                  }`}
                                >
                                  ⏳ বকেয়া জরিমানা ({dueFineCountAll})
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setFineSubTab('paid')}
                                  className={`py-1.5 px-2 rounded-xl text-[10.5px] font-black border transition cursor-pointer ${
                                    fineSubTab === 'paid'
                                      ? 'bg-[#007a5e] text-white border-[#006e55] shadow-2xs'
                                      : 'bg-emerald-50/70 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                                  }`}
                                >
                                  ✅ পাওয়া গেছে ({paidFineCountAll})
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setFineSubTab('all')}
                                  className={`py-1.5 px-2 rounded-xl text-[10.5px] font-black border transition cursor-pointer ${
                                    fineSubTab === 'all'
                                      ? 'bg-slate-800 text-white border-slate-900 shadow-2xs'
                                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                                  }`}
                                >
                                  📋 সকল ({allFineCountAll})
                                </button>
                              </div>

                              {fineFeedback && (
                                <div className={`text-[11px] font-bold px-3 py-1.5 rounded-xl border ${
                                  fineFeedback.type === 'ok'
                                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                                    : 'bg-rose-50 text-rose-800 border-rose-200'
                                }`}>
                                  {fineFeedback.text}
                                </div>
                              )}
                            </div>
                          )}

                          {filtered.length === 0 ? (
                            <div className="text-center py-10 text-slate-400 bg-white rounded-2xl border border-slate-200">
                              <Users className="w-8 h-8 mx-auto mb-2 opacity-40" />
                              <p className="text-xs font-black">
                                {generalMemberFilterTab === 'late_fines'
                                  ? fineSubTab === 'paid'
                                    ? 'এখনো কোনো সদস্যের কাছ থেকে জরিমানা আদায়ের রেকর্ড নেই।'
                                    : 'বর্তমানে এই তালিকায় কোনো বকেয়া জরিমানা নেই!'
                                  : 'নির্ধারিত ক্যাটাগরিতে কোনো সদস্য পাওয়া যায়নি!'}
                              </p>
                            </div>
                          ) : (
                            <>
                          {/* 📢 Contextual Banner for Switch OFF (25 Dec Refund) */}
                          {generalMemberFilterTab === 'switch_off' && (
                            <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3 sm:p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 text-xs text-slate-900 shadow-2xs">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="text-amber-600 text-xl shrink-0">🛡️</span>
                                <div>
                                  <h4 className="font-black text-amber-900 text-xs sm:text-sm">
                                    ২৫শে ডিসেম্বর রিফান্ড ফান্ড পলিসি ও সুইচ অফ সদস্য তালিকা
                                  </h4>
                                  <p className="text-[11px] text-slate-700 leading-tight mt-0.5">
                                    সুইচ অফ সদস্যদের জমাকৃত মোট <strong className="text-amber-800">৳{totalSwitchOffRefundAmount.toLocaleString('bn-BD')}</strong> টাকা আগামী <strong>২৫শে ডিসেম্বর</strong> কোনো প্রকার ফি ছাড়াই স্ব-স্ব মেইন ওয়ালেটে স্বয়ংক্রিয়ভাবে রিফান্ড প্রদান করা হবে।
                                  </p>
                                </div>
                              </div>
                              <div className="bg-white border border-amber-300 px-3 py-1.5 rounded-xl shrink-0 flex items-center gap-2">
                                <span className="text-[10px] text-amber-800 font-bold uppercase">মোট রিফান্ড তহবিলঃ</span>
                                <span className="text-sm font-black text-amber-900 font-mono tabular-nums">৳{totalSwitchOffRefundAmount.toLocaleString('bn-BD')}</span>
                              </div>
                            </div>
                          )}

                          {/* 📢 Contextual Banner for Password/PIN Reset Requests */}
                          {generalMemberFilterTab === 'reset_requests' && (
                            <div className="bg-rose-50 border border-rose-300 rounded-2xl p-3 sm:p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 text-xs text-slate-900 shadow-2xs">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="text-rose-600 text-xl shrink-0">🔒</span>
                                <div>
                                  <h4 className="font-black text-rose-900 text-xs sm:text-sm">
                                    পাসওয়ার্ড / পিন ও অ্যাপ লক রিসেট রিকোয়েস্ট তালিকা
                                  </h4>
                                  <p className="text-[11px] text-slate-700 leading-tight mt-0.5">
                                    যেসব সদস্য পাসওয়ার্ড বা পিন ভুলে গিয়ে অ্যাপ লক আনলকের রিকোয়েস্ট পাঠিয়েছেন তাদের তালিকা নিচে প্রদর্শিত হচ্ছে।
                                  </p>
                                </div>
                              </div>
                              <div className="bg-white border border-rose-300 px-3 py-1.5 rounded-xl shrink-0 flex items-center gap-2">
                                <span className="text-[10px] text-rose-700 font-bold uppercase">অপেক্ষমান রিকোয়েস্টঃ</span>
                                <span className="text-sm font-black text-rose-800 font-mono tabular-nums">{filtered.length} জন</span>
                              </div>
                            </div>
                          )}

                          {/* 📢 Contextual Banner for Due Current Month */}
                          {generalMemberFilterTab === 'due_current_month' && (
                            <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3 sm:p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 text-xs text-slate-900 shadow-2xs">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="text-amber-600 text-xl shrink-0">⚠️</span>
                                <div>
                                  <h4 className="font-black text-amber-900 text-xs sm:text-sm">
                                    রানি মাস সঞ্চয় কিস্তি অপরিশোধিত / বকেয়া সদস্য তালিকা
                                  </h4>
                                  <p className="text-[11px] text-slate-700 leading-tight mt-0.5">
                                    যেসব সমবায় সদস্য চলমান মাসের নির্ধারিত সঞ্চয় কিস্তি এখনো জমা প্রদান করেননি তাদের তালিকা নিচে দেখানো হচ্ছে।
                                  </p>
                                </div>
                              </div>
                              <div className="bg-white border border-amber-300 px-3 py-1.5 rounded-xl shrink-0 flex items-center gap-2">
                                <span className="text-[10px] text-amber-800 font-bold uppercase">মোট বকেয়া সদস্যঃ</span>
                                <span className="text-sm font-black text-amber-900 font-mono tabular-nums">{filtered.length} জন</span>
                              </div>
                            </div>
                          )}

                          {/* 📢 Contextual Banner for Paid Current Month */}
                          {generalMemberFilterTab === 'paid_current_month' && (
                            <div className="bg-emerald-50 border border-emerald-300 rounded-2xl p-3 sm:p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 text-xs text-slate-900 shadow-2xs">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="text-emerald-600 text-xl shrink-0">🟢</span>
                                <div>
                                  <h4 className="font-black text-emerald-900 text-xs sm:text-sm">
                                    রানি মাস সঞ্চয় কিস্তি পরিশোধিত সদস্য তালিকা
                                  </h4>
                                  <p className="text-[11px] text-slate-700 leading-tight mt-0.5">
                                    চলমান মাস পর্যন্ত সফলভাবে সঞ্চয় কিস্তি জমা সম্পন্ন করা সকল সম্মানিত সদস্যের তালিকা।
                                  </p>
                                </div>
                              </div>
                              <div className="bg-white border border-emerald-300 px-3 py-1.5 rounded-xl shrink-0 flex items-center gap-2">
                                <span className="text-[10px] text-emerald-700 font-bold uppercase">পরিশোধিত সদস্যঃ</span>
                                <span className="text-sm font-black text-emerald-900 font-mono tabular-nums">{filtered.length} জন</span>
                              </div>
                            </div>
                          )}

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
                          {filtered.slice(0, visibleMemberLimit).map((u, idx) => {
                            const isAgentUser = Boolean(u.role === 'agent' || (u as any).isAgent || (u as any).agentApproved || (u.phone && approvedAgentPhoneSet.has(String(u.phone))));
                            const isSamityUser = isSamityMemberUser(u);
                            const isPendingUser = u.samityStatus === 'pending' || u.approved === false;

                            let cardTheme = 'bg-sky-50/60 hover:bg-sky-50/90 border-sky-200 hover:border-sky-400 border-l-4 border-l-sky-600 shadow-2xs';
                            let idBadgeTheme = 'bg-sky-700 text-white';
                            let avatarTheme = 'bg-sky-100 text-sky-900 border-sky-300';

                            if (isAgentUser) {
                              cardTheme = 'bg-amber-50/60 hover:bg-amber-50/90 border-amber-200 hover:border-amber-400 border-l-4 border-l-amber-600 shadow-2xs';
                              idBadgeTheme = 'bg-amber-700 text-white';
                              avatarTheme = 'bg-amber-100 text-amber-900 border-amber-300';
                            } else if (isSamityUser) {
                              cardTheme = 'bg-emerald-50/60 hover:bg-emerald-50/90 border-emerald-200 hover:border-emerald-400 border-l-4 border-l-emerald-600 shadow-2xs';
                              idBadgeTheme = 'bg-emerald-700 text-white';
                              avatarTheme = 'bg-emerald-100 text-emerald-900 border-emerald-300';
                            } else if (isPendingUser) {
                              cardTheme = 'bg-orange-50/60 hover:bg-orange-50/90 border-orange-200 hover:border-orange-400 border-l-4 border-l-orange-500 shadow-2xs';
                              idBadgeTheme = 'bg-orange-700 text-white';
                              avatarTheme = 'bg-orange-100 text-orange-900 border-orange-300';
                            }

                            return (
                              <div 
                                key={`${u.uid}-${idx}`} 
                                className={`rounded-2xl p-2.5 sm:p-3 transition-all duration-150 flex flex-col justify-between gap-2 min-w-0 overflow-hidden ${cardTheme}`}
                              >
                                {/* Top Header Info */}
                                <div className="flex items-start justify-between gap-2 min-w-0">
                                  <div className="flex items-start gap-2 min-w-0 flex-1">
                                    {/* Avatar */}
                                    <div className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl border flex items-center justify-center font-black text-xs shrink-0 overflow-hidden ${avatarTheme}`}>
                                      {u.profilePic ? (
                                        <img src={u.profilePic} alt={u.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                                      ) : (
                                        (u.name || 'M').charAt(0).toUpperCase()
                                      )}
                                    </div>
                                    <div className="min-w-0 flex-1 text-left">
                                      <h4 className="font-black text-xs sm:text-sm text-slate-900 leading-tight break-words">{u.name || u.phone || u.memberId || 'সম্মানিত সদস্য'}</h4>
                                      <span className="text-[10px] text-slate-600 font-extrabold font-mono block tracking-tight mt-0.5 break-all">{u.phone}</span>
                                      
                                      {/* Membership Type & GPS Badges */}
                                      <div className="mt-0.5 flex flex-wrap items-center gap-1">
                                        {isAgentUser ? (
                                          <span className="text-[8.5px] font-black bg-amber-600 text-white border border-amber-700 px-1.5 py-0.2 rounded inline-flex items-center gap-0.5 shadow-2xs">
                                            ⭐ এজেন্ট / প্রতিনিধি
                                          </span>
                                        ) : isSamityUser ? (
                                          <span className="text-[8.5px] font-black bg-emerald-600 text-white border border-emerald-700 px-1.5 py-0.2 rounded inline-flex items-center gap-0.5 shadow-2xs">
                                            🏢 সমবায় সমিতি সদস্য
                                          </span>
                                        ) : isPendingUser ? (
                                          <span className="text-[8.5px] font-black bg-orange-600 text-white border border-orange-700 px-1.5 py-0.2 rounded inline-flex items-center gap-0.5 shadow-2xs">
                                            ⏳ সমিতি আবেদন পেন্ডিং
                                          </span>
                                        ) : (
                                          <span className="text-[8.5px] font-black bg-sky-600 text-white border border-sky-700 px-1.5 py-0.2 rounded inline-flex items-center gap-0.5 shadow-2xs">
                                            📱 নরমাল সদস্য
                                          </span>
                                        )}

                                        {/* 🔴🔵🟢🟡 সদস্য ক্যাটাগরি ব্যাজ (শুধুমাত্র ফরম ফিলাপ ও রেজিস্টার্ড সমিতি সদস্যদের জন্য) */}
                                        {(() => {
                                          const verifiedTier = getSamityMemberTier(u);
                                          if (verifiedTier === 'owner') {
                                            return (
                                              <span className="text-[8.5px] font-black bg-rose-600 text-white border border-rose-700 px-1.5 py-0.2 rounded inline-flex items-center gap-0.5 shadow-2xs">
                                                🔴 ওনার (৳৫,০০০/মাস)
                                              </span>
                                            );
                                          }
                                          if (verifiedTier === 'shareholder') {
                                            return (
                                              <span className="text-[8.5px] font-black bg-blue-600 text-white border border-blue-700 px-1.5 py-0.2 rounded inline-flex items-center gap-0.5 shadow-2xs">
                                                🔵 শেয়ার হোল্ডার (৳৩,০০০/মাস)
                                              </span>
                                            );
                                          }
                                          if (verifiedTier === 'investor') {
                                            return (
                                              <span className="text-[8.5px] font-black bg-emerald-600 text-white border border-emerald-700 px-1.5 py-0.2 rounded inline-flex items-center gap-0.5 shadow-2xs">
                                                🟢 ইনভেস্টার (৳২,০০০/মাস)
                                              </span>
                                            );
                                          }
                                          if (verifiedTier === 'supporter') {
                                            return (
                                              <span className="text-[8.5px] font-black bg-amber-500 text-slate-950 border border-amber-600 px-1.5 py-0.2 rounded inline-flex items-center gap-0.5 shadow-2xs">
                                                🟡 সাপোর্টার (৳১,০০০/মাস)
                                              </span>
                                            );
                                          }
                                          return null;
                                        })()}

                                        {/* 🔘 সুইচ অবস্থা ও নমিনি ব্যাজ */}
                                        <span className={`text-[8px] font-black px-1.5 py-0.2 rounded border shadow-2xs ${
                                          (u.samityAutoSavingsActive === false || u.samitySwitchStatus === 'OFF' || u.samityDeactivateStatus === 'self_opted_out')
                                            ? 'bg-rose-50 text-rose-700 border-rose-300'
                                            : 'bg-emerald-100 text-emerald-800 border-emerald-300'
                                        }`}>
                                          {(u.samityAutoSavingsActive === false || u.samitySwitchStatus === 'OFF' || u.samityDeactivateStatus === 'self_opted_out')
                                            ? '🔴 সুইচ OFF'
                                            : '🟢 সুইচ ON'}
                                        </span>

                                        {(Array.isArray(u.nominees) ? u.nominees.length : (u.nomineeName ? 1 : 0)) > 0 && (
                                          <span className="text-[8px] font-bold bg-slate-100 text-slate-700 border border-slate-300 px-1.5 py-0.2 rounded shadow-2xs">
                                            👥 নমিনি {Array.isArray(u.nominees) ? u.nominees.length : 1} জন
                                          </span>
                                        )}

                                        {((u.latitude || (u as any).lat) && (u.longitude || (u as any).lng)) ? (() => {
                                          const latNum = Number(u.latitude || (u as any).lat);
                                          const lngNum = Number(u.longitude || (u as any).lng);
                                          const isOldDefaultDhaka = Math.abs(latNum - 23.8103) < 0.0001 && Math.abs(lngNum - 90.4125) < 0.0001;
                                          if (!Number.isFinite(latNum) || !Number.isFinite(lngNum) || isOldDefaultDhaka) {
                                            return null;
                                          }
                                          const rawLoc = typeof (u as any).lastLocation === 'string'
                                            ? (u as any).lastLocation
                                            : (u as any).lastLocation?.address;
                                          const locText = sanitizeLocationText(u.fullAddress || rawLoc || '');

                                          return (
                                            <div className="flex flex-col gap-0.5 max-w-full min-w-0">
                                              <span className="text-[8.5px] font-mono font-black px-1.5 py-0.5 rounded inline-flex flex-wrap items-center gap-x-1 gap-y-0.5 border shadow-2xs bg-emerald-50 text-emerald-900 border-emerald-300 max-w-full">
                                                <span>🟢</span>
                                                <span className="font-extrabold break-all">{latNum.toFixed(5)}, {lngNum.toFixed(5)}</span>
                                                <a
                                                  href={`https://www.google.com/maps?q=${latNum},${lngNum}`}
                                                  target="_blank"
                                                  rel="noopener noreferrer"
                                                  className="text-teal-700 hover:underline font-black shrink-0"
                                                >
                                                  (ম্যাপে ↗)
                                                </a>
                                              </span>
                                              {locText && (
                                                <span className="text-[8.5px] font-bold text-slate-600 break-words leading-snug max-w-full">
                                                  📍 {locText}
                                                </span>
                                              )}
                                            </div>
                                          );
                                        })() : null}
                                      </div>
                                    </div>
                                  </div>

                                  {/* Status & ID Badges */}
                                  <div className="text-right flex flex-col items-end gap-1 shrink-0">
                                    {isOfficialAdminEmail(u.email) ? (
                                      <span className="text-[9px] font-black px-2 py-0.5 rounded-md inline-block uppercase leading-none font-mono shadow-2xs bg-purple-700 text-white">
                                        👑 মেইন এডমিন
                                      </span>
                                    ) : (
                                      <span className={`text-[9px] font-black px-2 py-0.5 rounded-md inline-block uppercase leading-none font-mono shadow-2xs ${idBadgeTheme}`}>
                                        ID: {u.memberId || 'N/A'}
                                      </span>
                                    )}
                                    <span className={`text-[8px] font-extrabold px-1.5 py-0.2 rounded ${
                                      u.status === 'active' 
                                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' 
                                        : 'bg-rose-100 text-rose-800 border border-rose-300'
                                    } uppercase`}>
                                      {u.status === 'active' ? '🔴 সচল' : '⚪ নিষ্ক্রিয়'}
                                    </span>
                                  </div>
                                </div>

                                {/* Quick Wallet Balances Panel (with Samity Deposit incl. Invest & Due Fine) */}
                                <div className="bg-white/90 border border-slate-200/80 rounded-xl p-2 grid grid-cols-3 gap-1 text-center shadow-2xs">
                                  <div>
                                    <span className="text-[8.5px] font-bold text-slate-500 block uppercase leading-none">
                                      মেইন ওয়ালেট
                                    </span>
                                    <span className="text-xs font-black text-slate-900 block mt-0.5">৳{getUserMainWalletBalance(u).toLocaleString('bn-BD')}</span>
                                  </div>
                                  <div>
                                    <span className="text-[8.5px] font-bold text-emerald-700 block uppercase leading-none">সমিতি জমা (ইনভেস্ট সহ)</span>
                                    <span className="text-xs font-black text-emerald-700 block mt-0.5">
                                      ৳{(fineMapByUid[u.uid]?.totalDepositWithInvest ?? (u.savings || 0)).toLocaleString('bn-BD')}
                                    </span>
                                    {(fineMapByUid[u.uid]?.totalExtraInvest || 0) > 0 && (
                                      <span className="text-[8px] font-bold text-amber-700 block">
                                        ইনভেস্ট: ৳{fineMapByUid[u.uid].totalExtraInvest.toLocaleString('bn-BD')}
                                      </span>
                                    )}
                                    {(() => {
                                      const plNet = getSamityProfitLossSummary(u).netProfitLoss;
                                      if (plNet === 0) return null;
                                      return (
                                        <span className={`text-[8px] font-black block ${plNet > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                                          {plNet > 0 ? 'লাভ' : 'লস'}: {plNet > 0 ? '+' : '-'}৳{Math.abs(plNet).toLocaleString('bn-BD')}
                                        </span>
                                      );
                                    })()}
                                  </div>
                                  <div>
                                    <span className="text-[8.5px] font-bold text-rose-700 block uppercase leading-none">বকেয়া জরিমানা</span>
                                    <span className={`text-xs font-black block mt-0.5 ${(fineMapByUid[u.uid]?.dueFine || 0) > 0 ? 'text-rose-600' : 'text-slate-500'}`}>
                                      ৳{(fineMapByUid[u.uid]?.dueFine || 0).toLocaleString('bn-BD')}
                                    </span>
                                    {(fineMapByUid[u.uid]?.unpaidMonthsCount || 0) > 0 && (
                                      <span className="text-[8px] font-bold text-rose-600 block">
                                        {fineMapByUid[u.uid].unpaidMonthsCount} মাস বকেয়া
                                      </span>
                                    )}
                                  </div>
                                </div>

                                {/* Secondary Balances */}
                                <div className="flex flex-wrap items-center gap-1 text-[9px] font-bold text-slate-600">
                                  <span className="bg-indigo-50 border border-indigo-100 text-indigo-800 px-1.5 py-0.2 rounded">
                                    📱 টেলিকমঃ ৳{(u.telecomBalance || 0).toLocaleString('bn-BD')}
                                  </span>
                                  <span className="bg-amber-50 border border-amber-100 text-amber-900 px-1.5 py-0.2 rounded">
                                    🛒 শপ ওয়ালেটঃ ৳{(u.superShopBalance || 0).toLocaleString('bn-BD')}
                                  </span>
                                  {(u.dueLoan || 0) > 0 && (
                                    <span className="bg-rose-50 border border-rose-200 text-rose-800 px-1.5 py-0.2 rounded">
                                      💳 বকেয়া ঋণঃ ৳{(u.dueLoan || 0).toLocaleString('bn-BD')}
                                    </span>
                                  )}
                                  <span className={`border px-1.5 py-0.2 rounded uppercase ${
                                    isOfficialAdminEmail(u.email)
                                      ? 'bg-purple-100 border-purple-300 text-purple-900 font-black'
                                      : 'bg-slate-100 border-slate-200 text-slate-700'
                                  }`}>
                                    🛡️ {isOfficialAdminEmail(u.email) ? 'অফিসিয়াল মেইন এডমিন (Gmail OTP + PIN)' : u.role === 'sub_admin' ? 'সাব-এডমিন' : 'কো-অপারেটিভ সদস্য'}
                                  </span>
                                </div>

                                {/* ⏰ Late Fine Details & Admin Actions Box (shown in Late Fines tab or when member has due/paid fine) */}
                                {(generalMemberFilterTab === 'late_fines' || (fineMapByUid[u.uid]?.hasDueFine)) && (() => {
                                  const fm = fineMapByUid[u.uid];
                                  if (!fm || (!fm.hasDueFine && !fm.hasPaidFine)) return null;
                                  const isBusy = fineActionUid === u.uid;
                                  return (
                                    <div className="bg-rose-50/80 border border-rose-200 rounded-xl p-2 space-y-1.5 text-left">
                                      <div className="flex items-center justify-between gap-1.5 flex-wrap">
                                        <span className="text-[10.5px] font-black text-rose-900">
                                          ⏰ বিলম্ব জরিমানা ({fm.activeDailyFineRate > 0 ? `চলমান +৳${fm.activeDailyFineRate}/দিন` : `হাজারে ৳${fm.ratePerThousand}/দিন • ৳${fm.dailyFineRate}/দিন`})
                                        </span>
                                        <div className="flex items-center gap-1 flex-wrap">
                                          {fm.hasDueFine && (
                                            <span className="text-[10px] font-black font-mono bg-rose-600 text-white px-2 py-0.5 rounded-md">
                                              বকেয়া: ৳{fm.dueFine.toLocaleString('bn-BD')} ({fm.daysLate > 0 ? `${fm.daysLate} দিন` : 'ম্যানুয়াল'})
                                            </span>
                                          )}
                                          {fm.hasPaidFine && (
                                            <span className="text-[10px] font-black font-mono bg-emerald-600 text-white px-2 py-0.5 rounded-md">
                                              আদায়: ৳{fm.paidFineTotal.toLocaleString('bn-BD')}
                                            </span>
                                          )}
                                        </div>
                                      </div>

                                      {(fm.overdueMonthsForFine.length > 0 || fm.frozenFinesDue.length > 0 || fm.manualDueFine > 0) && (
                                        <div className="flex flex-wrap gap-1">
                                          {fm.overdueMonthsForFine.map((om) => (
                                            <span key={om.monthKey} className="text-[9px] font-bold bg-white border border-rose-200 text-rose-800 px-1.5 py-0.5 rounded-md">
                                              {om.name}: {om.daysLate} দিন = ৳{om.fineAmount}
                                            </span>
                                          ))}
                                          {fm.frozenFinesDue.map((ff) => (
                                            <span key={ff.id} className="text-[9px] font-bold bg-amber-50 border border-amber-300 text-amber-900 px-1.5 py-0.5 rounded-md">
                                              🔒 {ff.monthLabel}: স্থির ৳{ff.amount}
                                            </span>
                                          ))}
                                          {fm.manualDueFine > 0 && (
                                            <span className="text-[9px] font-bold bg-amber-50 border border-amber-200 text-amber-900 px-1.5 py-0.5 rounded-md">
                                              এডমিন নির্ধারিত: ৳{fm.manualDueFine}
                                            </span>
                                          )}
                                        </div>
                                      )}

                                      {fm.paidList.length > 0 && (
                                        <div className="space-y-1">
                                          {fm.paidList.slice(0, 3).map((pf) => (
                                            <div key={pf.id} className="flex items-center justify-between bg-white px-2 py-1 rounded-lg border border-emerald-200 text-[9.5px] font-bold text-slate-700">
                                              <span className="truncate">✅ {pf.monthLabel} • {pf.method}</span>
                                              <span className="font-mono font-black text-emerald-700 shrink-0 ml-1">৳{pf.amount}</span>
                                            </div>
                                          ))}
                                        </div>
                                      )}

                                      {fm.hasDueFine && (
                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 pt-0.5">
                                          <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() => handleSendMemberLateFineNotice(u, fm.summary)}
                                            className="py-1.5 px-1.5 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 text-[9.5px] font-black rounded-lg transition cursor-pointer truncate"
                                          >
                                            {isBusy ? '...' : '📩 সতর্কতা নোটিশ'}
                                          </button>
                                          <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() => handleCollectMemberLateFine(u, fm.dueFine, fm.daysLate, 'wallet', fm.overdueMonthsForFine)}
                                            className="py-1.5 px-1.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-[9.5px] font-black rounded-lg transition cursor-pointer truncate"
                                          >
                                            {isBusy ? '...' : '⚡ ওয়ালেট কর্তন'}
                                          </button>
                                          <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() => handleCollectMemberLateFine(u, fm.dueFine, fm.daysLate, 'cash', fm.overdueMonthsForFine)}
                                            className="py-1.5 px-1.5 bg-[#007a5e] hover:bg-[#006e55] disabled:opacity-50 text-white text-[9.5px] font-black rounded-lg transition cursor-pointer truncate"
                                          >
                                            ✅ নগদ আদায়
                                          </button>
                                          <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={() => handleWaiveMemberLateFine(u, fm.overdueMonthsForFine)}
                                            className="py-1.5 px-1.5 bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-700 border border-slate-300 text-[9.5px] font-black rounded-lg transition cursor-pointer truncate"
                                          >
                                            🛡️ মওকুফ
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()}

                                 {/* Samity Switch Status & Admin Action Box */}
                                 {(u.samityAutoSavingsActive === false || u.samityDeactivateStatus === 'self_opted_out' || u.samitySwitchStatus === 'OFF') ? (
                                   <div className="bg-rose-50 border border-rose-300 rounded-xl p-2.5 text-left space-y-2 text-slate-900 shadow-2xs">
                                     <div className="flex items-center justify-between flex-wrap gap-1">
                                       <span className="text-[11px] font-black text-rose-700 flex items-center gap-1.5">
                                         ⏸️ সঞ্চয় বন্ধ ও টাকা উত্তোলন আবেদন
                                       </span>
                                       <span className="text-[10px] font-mono font-black text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-300">
                                         জমানো মোট: ৳{(Number(u.savings !== undefined ? u.savings : (u as any).dpsBalance) || 0).toLocaleString('bn-BD')} টাকা
                                       </span>
                                     </div>
                                     {u.samityOptOutReason && (
                                       <div className="bg-white p-1.5 rounded-lg border border-amber-200 text-[10px] text-slate-700 leading-tight">
                                         <strong className="text-amber-800">📝 আবেদনের কারণ:</strong> "{u.samityOptOutReason}"
                                       </div>
                                     )}

                                     {/* 🚀 Interactive Action Buttons for Admin */}
                                     <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-rose-200">
                                       {(Number(u.savings !== undefined ? u.savings : (u as any).dpsBalance) || 0) > 0 ? (
                                         <>
                                           {/* Button 1: Refund to Main Wallet */}
                                           <button
                                             type="button"
                                             disabled={processingRefundUid === u.uid}
                                             onClick={() => handleApproveSamityRefund(u)}
                                             className="flex-1 py-1.5 px-2 bg-[#007a5e] hover:bg-[#00664e] text-white font-black text-[10.5px] rounded-lg transition cursor-pointer shadow-xs flex items-center justify-center gap-1 disabled:opacity-50 active:scale-95"
                                             title="জমানো টাকা মেইন ওয়ালেটে রিফান্ড অনুমোদন করুন"
                                           >
                                             <span>✅ মেইন ব্যালেন্সে রিফান্ড অনুমোদন</span>
                                           </button>

                                           {/* Button 2: Cash Payout Settlement */}
                                           <button
                                             type="button"
                                             disabled={processingRefundUid === u.uid}
                                             onClick={() => handleApproveSamityCashPayout(u)}
                                             className="py-1.5 px-2 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-[10.5px] rounded-lg transition cursor-pointer border border-amber-400 flex items-center justify-center gap-1 disabled:opacity-50 active:scale-95"
                                             title="সরাসরি ক্যাশ দিয়ে একাউন্ট সেটেল করুন"
                                           >
                                             <span>💵 ক্যাশ প্রদান ও সেটেল</span>
                                           </button>
                                         </>
                                       ) : (
                                         <div className="text-[10px] text-emerald-800 font-bold bg-emerald-50 px-2 py-1 rounded border border-emerald-200 flex items-center gap-1">
                                           <span>✓</span>
                                           <span>সঞ্চয় রিফান্ড / সেটেল সম্পন্ন হয়েছে (ব্যালেন্স ৳০)</span>
                                         </div>
                                       )}

                                       {/* Button 3: Reactivate Savings */}
                                       <button
                                         type="button"
                                         onClick={() => handleReactivateSamitySavings(u)}
                                         className="py-1.5 px-2 bg-sky-600 hover:bg-sky-700 text-white font-bold text-[10.5px] rounded-lg transition cursor-pointer flex items-center justify-center gap-1 active:scale-95"
                                         title="পুনরায় অটো সঞ্চয় সচল করুন"
                                       >
                                         <span>🔄 পুনরায় চালু (ON)</span>
                                       </button>

                                       {/* Button 4: Reject request */}
                                       <button
                                         type="button"
                                         onClick={() => handleRejectSamityOptOut(u)}
                                         className="py-1.5 px-2 bg-white hover:bg-rose-100 text-rose-700 font-bold text-[10.5px] rounded-lg transition cursor-pointer border border-rose-300 active:scale-95"
                                         title="আবেদন বাতিল করুন"
                                       >
                                         <span>❌ বাতিল</span>
                                       </button>

                                       <a
                                         href={`tel:${u.phone}`}
                                         className="py-1.5 px-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold text-[10.5px] rounded-lg transition cursor-pointer flex items-center gap-1"
                                       >
                                         <span>📞 কল</span>
                                       </a>
                                     </div>
                                   </div>
                                 ) : u.samityOptInReason ? (
                                   <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-1.5 text-left text-emerald-900 text-[9.5px]">
                                     <span className="font-bold text-[#007a5e]">🔄 সচল কারণ:</span> "{u.samityOptInReason}"
                                   </div>
                                 ) : null}

                                {/* 🚨 পেন্ডিং পাসওয়ার্ড / পিন / অ্যাপ লক রিসেট বক্স */}
                                 {(u.appLockResetRequested || u.appLockResetStatus === 'pending' || u.forgotPinRequested || u.pinResetRequested) && (
                                   <div className="bg-rose-50 border border-rose-300 rounded-xl p-2.5 text-slate-900 space-y-2 shadow-2xs">
                                     <div className="flex items-center justify-between">
                                       <span className="text-[10.5px] font-black text-rose-700 flex items-center gap-1.5">
                                         🔒 পাসওয়ার্ড / পিন আনলক রিকোয়েস্ট
                                       </span>
                                       {u.appLockResetRequestedAt && (
                                         <span className="text-[8.5px] text-slate-500 font-mono">
                                           🕒 {new Date(u.appLockResetRequestedAt).toLocaleTimeString('bn-BD')}
                                         </span>
                                       )}
                                     </div>
                                     <p className="text-[10px] text-rose-800 leading-tight">
                                       সদস্য লক খোলার রিকোয়েস্ট পাঠিয়েছেন। অনুমোদন দিলে অ্যাপ তাৎক্ষণিক আনলক হবে (তাঁর নিজস্ব পিন অপরিবর্তিত থাকবে)।
                                     </p>
                                     <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-rose-200">
                                       <button
                                         type="button"
                                         onClick={() => handleApproveAppLockReset(u)}
                                         className="flex-1 py-1.5 bg-[#007a5e] hover:bg-[#00664e] text-white font-black text-[10.5px] rounded-lg transition cursor-pointer shadow-xs flex items-center justify-center gap-1"
                                       >
                                         <span>✓ অনুমোদন ও আনলক</span>
                                       </button>
                                       <button
                                         type="button"
                                         onClick={() => handleRejectAppLockReset(u)}
                                         className="px-2 py-1.5 bg-white hover:bg-rose-100 text-rose-700 font-bold text-[10.5px] rounded-lg transition cursor-pointer border border-rose-300"
                                       >
                                         ❌ বাতিল
                                       </button>
                                       <a
                                         href={`tel:${u.phone}`}
                                         className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold text-[10.5px] rounded-lg transition cursor-pointer flex items-center gap-1"
                                       >
                                         <span>📞 কল</span>
                                       </a>
                                     </div>
                                   </div>
                                 )}

                                 {/* 🔐 সদস্য সিকিউরিটি ও লাস্ট গোপন অ্যাপ লক পাসওয়ার্ড বার */}
                                <div className="bg-white text-slate-900 border border-emerald-200 rounded-xl p-2 space-y-1.5 shadow-2xs text-left">
                                  <div className="flex items-center justify-between gap-1 text-[10px]">
                                    <div className="flex items-center gap-1.5 font-mono">
                                      <span className="text-emerald-800 font-bold">🔑 পিন:</span>
                                      <span className="font-black bg-emerald-50 px-1.5 py-0.5 rounded text-[#007a5e] border border-emerald-200 tracking-wider tabular-nums">
                                        {u.pin ? u.pin : ((u as any).pinHash || (u as any).pinSet ? 'সেট করা (••••)' : 'সেট করা নেই')}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1">
                                      <span className={`text-[8.5px] font-black px-1.5 py-0.5 rounded flex items-center gap-1 ${
                                        u.isAppLocked 
                                          ? 'bg-rose-50 text-rose-700 border border-rose-300' 
                                          : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                      }`}>
                                        {u.isAppLocked ? '🔒 লক সক্রিয়' : '🔓 আনলক'}
                                      </span>
                                    </div>
                                  </div>

                                  <div className="flex items-center justify-between flex-wrap gap-1.5 text-[10px] pt-1 border-t border-emerald-100 min-w-0">
                                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                      <span className="text-slate-600 font-bold shrink-0">🔒 লাস্ট লক পাসওয়ার্ড:</span>
                                      {u.appLockCode ? (
                                        <span className="font-mono font-black text-emerald-900 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200 truncate">
                                          {showAppLockCodeMap[u.uid || u.id || (u as any).docId] ? u.appLockCode : '••••••'}
                                        </span>
                                      ) : (
                                        <span className="text-slate-400 italic text-[9px]">সেট করা নেই</span>
                                      )}
                                    </div>

                                    {u.appLockCode ? (
                                      <div className="flex items-center gap-1 shrink-0">
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const uidKey = u.uid || u.id || (u as any).docId;
                                            setShowAppLockCodeMap(prev => ({ ...prev, [uidKey]: !prev[uidKey] }));
                                          }}
                                          className="p-1 text-emerald-800 hover:text-emerald-950 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded transition cursor-pointer text-[9px]"
                                          title="পাসওয়ার্ড দেখুন/লুকান"
                                        >
                                          {showAppLockCodeMap[u.uid || u.id || (u as any).docId] ? '🙈' : '👁️'}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (u.appLockCode) {
                                              navigator.clipboard?.writeText(u.appLockCode);
                                              const uidKey = u.uid || u.id || (u as any).docId;
                                              setCopiedAppLockUid(uidKey);
                                              setTimeout(() => setCopiedAppLockUid(null), 2000);
                                            }
                                          }}
                                          className="px-1.5 py-0.5 bg-[#007a5e] hover:bg-[#00664e] text-white font-bold rounded text-[9px] transition cursor-pointer flex items-center gap-0.5"
                                          title="পাসওয়ার্ড কপি করুন"
                                        >
                                          {copiedAppLockUid === (u.uid || u.id || (u as any).docId) ? '✓ কপিড' : '📋 কপি'}
                                        </button>
                                      </div>
                                    ) : null}
                                  </div>

                                  {u.isAppLocked && (
                                    <div className="pt-1 flex items-center justify-between gap-1 border-t border-emerald-100">
                                      <span className="text-[9px] text-amber-800 font-medium">গ্রাহক লক খুলতে না পারলে:</span>
                                      <button
                                        type="button"
                                        onClick={() => handleAdminInstantUnlockUser(u)}
                                        className="px-2 py-0.5 bg-[#007a5e] hover:bg-[#00664e] text-white font-black text-[9px] rounded-md transition cursor-pointer shadow-2xs"
                                      >
                                        🔓 সরাসরি আনলক করুন
                                      </button>
                                    </div>
                                  )}
                                </div>

                                {/* Actions Bar */}
                                <div className="flex gap-1.5 pt-1.5 border-t border-emerald-200/70">
                                  <button
                                    type="button"
                                    onClick={() => openUserEditModal(u)}
                                    className="flex-1 py-1.5 bg-[#007a5e] hover:bg-[#00664e] text-white font-black text-[11px] rounded-lg transition cursor-pointer text-center flex items-center justify-center gap-1 active:scale-98 shadow-2xs"
                                  >
                                    ✏️ তথ্য ও ব্যালেন্স সংশোধন
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteUser(u)}
                                    className="p-1.5 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 rounded-lg transition cursor-pointer active:scale-95"
                                    title="মেম্বার অ্যাকাউন্ট ডিলিট করুন"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                          </div>
                          {filtered.length > visibleMemberLimit && (
                            <div className="flex items-center justify-center gap-2 pt-3">
                              <button
                                type="button"
                                onClick={() => setVisibleMemberLimit((prev) => prev + 40)}
                                className="px-4 py-2 bg-[#007a5e] hover:bg-[#00664e] text-white text-xs font-black rounded-xl transition cursor-pointer shadow-xs"
                              >
                                আরও সদস্য দেখুন ({Math.min(40, filtered.length - visibleMemberLimit)} / বাকি {filtered.length - visibleMemberLimit} জন)
                              </button>
                              <button
                                type="button"
                                onClick={() => setVisibleMemberLimit(filtered.length)}
                                className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl border border-slate-200 transition cursor-pointer"
                              >
                                সব দেখুন ({filtered.length})
                              </button>
                            </div>
                          )}
                            </>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              );
            })()}
                  </div>
                )}
          </div>
        )}
      </div>
    )}

    {/* 🔍 সমবায় সমিতি আবেদনপত্র বিস্তারিত রিভিউ ও ক্যাটাগরি পরিবর্তন মডাল */}
    {selectedAppForReview && (
      <div className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-fade-in text-slate-800">
        <div className="bg-white rounded-3xl max-w-xl w-full border-2 border-amber-300 shadow-2xl overflow-hidden my-8 space-y-0">
          
          {/* Modal Header */}
          <div className="bg-gradient-to-r from-amber-700 via-orange-700 to-amber-900 p-4 text-white flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-xl">🔍</span>
              <div>
                <h3 className="text-sm font-black text-amber-100">আবেদনপত্র রিভিউ ও ক্যাটাগরি পরিবর্তন</h3>
                <p className="text-[11px] text-amber-200/80">সদস্যের এনআইডি ও তথ্য যাচাই করে ক্যাটাগরি ও আইডি নির্বাচন করুন</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedAppForReview(null)}
              className="w-8 h-8 rounded-full bg-white/20 hover:bg-white/30 text-white flex items-center justify-center font-bold text-base transition cursor-pointer"
            >
              ✕
            </button>
          </div>

          {/* Modal Body */}
          <div className="p-4 sm:p-5 space-y-4 max-h-[75vh] overflow-y-auto">
            
            {/* Applicant Summary Header */}
            <div className="bg-amber-50/80 border border-amber-200/90 rounded-2xl p-3.5 space-y-2">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h4 className="text-base font-black text-slate-900">{selectedAppForReview.name || 'নামবিহীন সদস্য'}</h4>
                <span className="text-xs font-mono font-bold bg-amber-100 text-amber-900 border border-amber-300 px-2.5 py-0.5 rounded-xl">
                  📱 {selectedAppForReview.phone}
                </span>
              </div>
              <p className="text-xs text-slate-600 font-medium">
                📅 আবেদন সময়: {selectedAppForReview.samityAppliedAt ? new Date(selectedAppForReview.samityAppliedAt).toLocaleString('bn-BD') : 'তারিখ অনুপলব্ধ'}
              </p>
            </div>

            {/* Application Data Grid */}
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2 text-xs">
              <h5 className="font-bold text-slate-800 border-b border-slate-200 pb-1.5 flex items-center gap-1.5">
                <span>📄</span>
                <span>প্রদত্ত ব্যক্তিগত ও এনআইডি তথ্য:</span>
              </h5>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-slate-700">
                <p><strong className="text-slate-900">পিতার নাম:</strong> {selectedAppForReview.fatherName || 'প্রদান করা হয়নি'}</p>
                <p><strong className="text-slate-900">মাতার নাম:</strong> {selectedAppForReview.motherName || 'প্রদান করা হয়নি'}</p>
                <p>
                  <strong className="text-slate-900">
                    {selectedAppForReview.birthReg && !selectedAppForReview.nid ? 'জন্ম নিবন্ধন:' : 'NID / জন্ম নিবন্ধন:'}
                  </strong>{' '}
                  <span className="font-mono font-bold text-slate-900">
                    {selectedAppForReview.nid || selectedAppForReview.nidNumber || selectedAppForReview.birthReg || 'প্রদান করা হয়নি'}
                  </span>
                </p>
                <p><strong className="text-slate-900">জন্ম তারিখ:</strong> {selectedAppForReview.dob || 'প্রদান করা হয়নি'}</p>
                <p><strong className="text-slate-900">ঠিকানা:</strong> {[selectedAppForReview.postOffice, selectedAppForReview.thana, selectedAppForReview.district, selectedAppForReview.division].filter(Boolean).join(', ') || 'প্রদান করা হয়নি'}</p>
                <p><strong className="text-slate-900">দেশ:</strong> {selectedAppForReview.country || 'Bangladesh'}</p>
                <div className="sm:col-span-2 pt-1 border-t border-slate-200/70">
                  <strong className="text-slate-900 block mb-1">নমিনি তথ্য:</strong>
                  {Array.isArray(selectedAppForReview.nominees) && selectedAppForReview.nominees.length > 0 ? (
                    <div className="space-y-1">
                      {selectedAppForReview.nominees.map((nom, idx) => (
                        <p key={nom.id || idx} className="text-xs">
                          <span className="font-bold">{idx + 1}. {nom.name}</span> ({nom.relation || '-'}) — <span className="font-mono">{nom.phone || '-'}</span>
                        </p>
                      ))}
                    </div>
                  ) : (
                    <p>
                      {selectedAppForReview.nomineeName || 'প্রদান করা হয়নি'} ({selectedAppForReview.nomineeRelation || '-'}) — <span className="font-mono">{selectedAppForReview.nomineePhone || '-'}</span>
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* Category & ID Selection Controls */}
            <div className="space-y-3 bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200 rounded-2xl p-3.5 text-left">
              <h5 className="font-bold text-emerald-950 text-xs flex items-center gap-1.5">
                <span>⚙️</span>
                <span>এডমিন অনুমোদনের ক্যাটাগরি ও মেম্বার আইডি নির্ধারণ:</span>
              </h5>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-800 block">সদস্যের ক্যাটাগরি (Member Role Category):</label>
                <select
                  value={selectedRoleForApp}
                  onChange={(e) => setSelectedRoleForApp(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-xl bg-white border-2 border-emerald-300 text-xs font-bold text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
                >
                  <option value="owner">👑 অনার (Owner - ৳৫,০০০/মাস)</option>
                  <option value="shareholder">📈 শেয়ার হোল্ডার (Shareholder - ৳৩,০০০/মাস)</option>
                  <option value="investor">💼 ইনভেস্টার (Investor - ৳২,০০০/মাস)</option>
                  <option value="supporter">🟡 সাপোর্টার (Supporter - ৳১,০০০/মাস)</option>
                  <option value="general">👥 সাধারণ সমবায় সদস্য (General Member)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-800 block">বরাদ্দকৃত মেম্বার আইডি (Member Serial ID):</label>
                <input
                  type="text"
                  value={assignMemberIdForApp}
                  onChange={(e) => setAssignMemberIdForApp(e.target.value)}
                  placeholder="যেমন: BNB-00000181"
                  className="w-full px-3 py-2 rounded-xl bg-white border-2 border-emerald-300 text-xs font-mono font-bold text-slate-900 outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>

            {/* Rejection Reason Input Box */}
            <div className="space-y-1.5 bg-rose-50/90 border border-rose-200/90 rounded-2xl p-3 text-left">
              <label className="text-xs font-bold text-rose-900 flex items-center gap-1.5">
                <span>📝</span>
                <span>আবেদন বাতিলের কারণ (সদস্যের ওয়ালেটে টাকা রিফান্ড করা হবে):</span>
              </label>
              <input
                type="text"
                value={modalRejectReason}
                onChange={(e) => setModalRejectReason(e.target.value)}
                placeholder="বাতিলের কারণ লিখুন..."
                className="w-full px-3 py-2 rounded-xl bg-white border border-rose-300 text-xs text-slate-900 outline-none focus:ring-2 focus:ring-rose-400 font-medium"
              />
            </div>

          </div>

          {/* Modal Footer Actions - Prominent Approval and Enlarged Cancel Buttons */}
          <div className="p-4 bg-slate-100 border-t border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <button
              type="button"
              disabled={isReviewSubmitting}
              onClick={() => handleConfirmSamityApproval(selectedAppForReview, selectedRoleForApp, assignMemberIdForApp)}
              className="flex-1 py-3 px-4 bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-500 hover:to-teal-600 text-white font-black text-xs rounded-xl shadow-md transition cursor-pointer flex items-center justify-center gap-1.5 active:scale-95 disabled:opacity-50"
            >
              <span>✅</span>
              <span>অনুমোদন করুন</span>
            </button>
            <button
              type="button"
              disabled={isReviewSubmitting}
              onClick={() => handleRejectSamityAppWithReason(selectedAppForReview, modalRejectReason)}
              className="flex-1 py-3 px-4 bg-gradient-to-r from-rose-600 to-red-700 hover:from-rose-500 hover:to-red-600 text-white font-black text-xs rounded-xl shadow-md transition cursor-pointer flex items-center justify-center gap-1.5 active:scale-95 disabled:opacity-50"
            >
              <span>❌</span>
              <span>আবেদন বাতিল ও রিফান্ড দিন</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedAppForReview(null)}
              className="px-4 py-3 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold text-xs rounded-xl transition cursor-pointer shrink-0"
            >
              বন্ধ করুন
            </button>
          </div>

        </div>
      </div>
    )}
  </>
);
}
