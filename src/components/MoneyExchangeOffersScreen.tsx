import React, { useState, useEffect, useMemo } from 'react';
import {
  collection,
  query,
  orderBy,
  limit,
  where,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  runTransaction
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { User, AppConfig, getEffectiveBalance, generateBNBTrxId } from '../types';
import { convertBengaliToEnglishDigits } from '../lib/memberUtils';
import { useBackHandler } from '../lib/navigationManager';
import {
  Banknote,
  ArrowRight,
  Plus,
  Search,
  X,
  Copy,
  Check,
  Trash2,
  Pencil,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  Building2,
  Smartphone,
  ShieldCheck,
  Clock,
  ShoppingBag,
  Wallet
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

export interface MoneyExchangeOfferDoc {
  id: string;
  giveMethod: string;
  giveAmount: number;
  receiveMethod: string;
  receiveAmount: number;
  rateDisplay?: string;
  title?: string;
  note?: string;
  // Admin permission toggle to allow paying from BNB Main Balance even when receiveMethod is MFS/Bank
  allowMainBalancePay?: boolean;
  // Legacy free-text payment info (still displayed if present on older docs)
  paymentAccountInfo?: string;
  // Structured Admin payment destination info (how customer sends money to Admin)
  adminPayNumber?: string;
  adminPayAccountType?: string;
  adminPayName?: string;
  adminPayBankName?: string;
  adminPayAccountNumber?: string;
  adminPayBranch?: string;
  adminPayRouting?: string;
  status: 'active' | 'accepted' | 'completed' | 'cancelled' | string;
  createdAt?: any;
  updatedAt?: any;
  isAdminPost?: boolean;
}

export interface MoneyExchangeOfferOrderDoc {
  id: string;
  offerId: string;
  offerTitle: string;
  userId: string;
  userName: string;
  userPhone: string;
  memberId?: string;
  // Auto-locked amounts copied from admin offer
  receiveMethodFromAdmin: string; // What customer receives (offer.giveMethod)
  receiveAmountFromAdmin: number; // What customer receives (offer.giveAmount)
  payMethodToAdmin: string;       // What customer sends (offer.receiveMethod or MainBalance)
  payAmountToAdmin: number;       // What customer sends (offer.receiveAmount)
  receiveKind: 'bank' | 'mfs' | 'main_balance';
  isBankReceive: boolean;
  // Bank receiver fields (when customer receives via Bank)
  bankName?: string;
  accountHolderName?: string;
  accountNumber?: string;
  branchAddress?: string;
  routingNumber?: string;
  // MFS receiver fields (when customer receives via bKash/Nagad/Rocket/etc.)
  mfsReceiveNumber?: string;
  mfsAccountType?: 'personal' | 'merchant' | 'agent' | string;
  // Customer payment mode & proof
  paymentMode: 'main_balance' | 'external';
  senderNumber?: string;
  senderName?: string;
  trxId?: string;
  customerNote?: string;
  // Main Balance accounting
  balanceDeducted?: boolean;
  paidFromMainBalance?: number;
  creditedToMainBalance?: boolean;
  transactionId?: string;
  status: 'pending' | 'completed' | 'rejected' | string;
  adminNote?: string;
  createdAt: string;
  updatedAt?: string;
}

interface MoneyExchangeOffersScreenProps {
  user: User;
  onClose: () => void;
  appConfig?: AppConfig;
  isAdmin?: boolean;
  syncLiveProfile?: () => void;
}

const METHODS = [
  { id: 'bKash', label: 'বিকাশ', badgeClass: 'bg-pink-600 text-white' },
  { id: 'Nagad', label: 'নগদ', badgeClass: 'bg-orange-500 text-white' },
  { id: 'Rocket', label: 'রকেট', badgeClass: 'bg-purple-600 text-white' },
  { id: 'Upay', label: 'উপায়', badgeClass: 'bg-amber-400 text-slate-900' },
  { id: 'Bank', label: 'ব্যাংক', badgeClass: 'bg-emerald-700 text-white' },
  { id: 'CellFin', label: 'সেলফিন', badgeClass: 'bg-sky-600 text-white' },
  { id: 'MainBalance', label: 'মেইন ব্যালেন্স', badgeClass: 'bg-teal-800 text-white' }
];

const isMainBalanceMethod = (methodStr?: string): boolean => {
  const s = (methodStr || '').trim().toLowerCase();
  if (!s) return false;
  return (
    s === 'mainbalance' ||
    s === 'main_balance' ||
    s === 'bnb' ||
    s.includes('main balance') ||
    s.includes('মেইন ব্যালেন্স') ||
    s.includes('নেট ব্যালেন্স') ||
    s.includes('bnb ওয়ালেট') ||
    s.includes('bnb wallet')
  );
};

const isBankMethod = (methodStr?: string): boolean => {
  const s = (methodStr || '').trim().toLowerCase();
  if (!s || isMainBalanceMethod(s)) return false;
  const keywords = [
    'bank', 'ব্যাংক', 'ব্যাঙ্ক', 'islami', 'dbbl', 'dutch', 'brac', 'city',
    'sonali', 'ebl', 'eastern', 'ucb', 'prime', 'pubali', 'agrani', 'janata',
    'rupali', 'ific', 'mtb', 'exim', 'sibl', 'shahjalal', 'al-arafah', 'ibbl',
    'mutual', 'one bank', 'trust', 'jamuna', 'bank asia', 'uttara', 'nrb', 'ab bank'
  ];
  return keywords.some((k) => s.includes(k));
};

const getMethodKind = (methodStr?: string): 'bank' | 'mfs' | 'main_balance' => {
  if (isMainBalanceMethod(methodStr)) return 'main_balance';
  if (isBankMethod(methodStr)) return 'bank';
  return 'mfs';
};

const getMethodMeta = (methodIdOrLabel?: string) => {
  const raw = (methodIdOrLabel || '').trim().toLowerCase();
  if (isMainBalanceMethod(methodIdOrLabel)) return METHODS[6];
  if (raw.includes('bkash') || raw.includes('bikas') || raw.includes('বিকাশ')) return METHODS[0];
  if (raw.includes('nagad') || raw.includes('নগদ')) return METHODS[1];
  if (raw.includes('rocket') || raw.includes('রকেট') || raw.includes('লকেট')) return METHODS[2];
  if (raw.includes('upay') || raw.includes('উপা')) return METHODS[3];
  if (raw.includes('cellfin') || raw.includes('সেলফিন')) return METHODS[5];
  if (isBankMethod(methodIdOrLabel)) {
    return {
      id: methodIdOrLabel || 'Bank',
      label: methodIdOrLabel || 'ব্যাংক',
      badgeClass: 'bg-emerald-700 text-white'
    };
  }
  const found = METHODS.find(
    (m) => m.id.toLowerCase() === raw || m.label.toLowerCase() === raw
  );
  if (found) return found;
  return {
    id: methodIdOrLabel || 'Other',
    label: methodIdOrLabel || 'অন্যান্য',
    badgeClass: 'bg-slate-700 text-white'
  };
};

const formatAccountTypeBn = (t?: string) => {
  if (t === 'merchant') return 'মার্চেন্ট';
  if (t === 'agent') return 'এজেন্ট';
  if (t === 'personal') return 'পার্সোনাল';
  return t || '';
};

const formatCleanAmount = (val: any): string => {
  const n = Number(val);
  if (!Number.isFinite(n)) return '0';
  return Number.isInteger(n)
    ? n.toLocaleString('en-US')
    : n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
};

const formatDiffLabel = (
  giveAmount: number,
  receiveAmount: number
): { text: string; tone: 'extra' | 'discount' | 'equal' } => {
  const diff = Math.round((Number(receiveAmount) - Number(giveAmount)) * 100) / 100;
  if (diff > 0) return { text: `${formatCleanAmount(diff)} টাকা বেশি`, tone: 'extra' };
  if (diff < 0) return { text: `${formatCleanAmount(Math.abs(diff))} টাকা কম`, tone: 'discount' };
  return { text: 'সমান রেট', tone: 'equal' };
};

const buildDefaultTitle = (
  giveMethod: string,
  giveAmount: number,
  receiveMethod: string,
  receiveAmount: number
) => {
  const gMeta = getMethodMeta(giveMethod);
  const rMeta = getMethodMeta(receiveMethod);
  const diffInfo = formatDiffLabel(giveAmount, receiveAmount);
  return `${gMeta.label}-এ দিব ${formatCleanAmount(giveAmount)} → ${rMeta.label}-এ নিব ${formatCleanAmount(receiveAmount)} (${diffInfo.text})`;
};

const safeFormatDate = (value: any): string => {
  if (!value) return '';
  try {
    let dt: Date | null = null;
    if (typeof value?.toDate === 'function') {
      dt = value.toDate();
    } else if (typeof value?.seconds === 'number') {
      dt = new Date(value.seconds * 1000);
    } else if (typeof value === 'number') {
      dt = new Date(value);
    } else if (typeof value === 'string') {
      const parsed = new Date(value);
      if (!Number.isNaN(parsed.getTime())) dt = parsed;
    }
    if (!dt || Number.isNaN(dt.getTime())) return '';
    return dt.toLocaleString('bn-BD', {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    });
  } catch {
    return '';
  }
};

const getOfferStatusBadge = (status?: string) => {
  switch (status) {
    case 'accepted':
      return { label: 'চলমান', cls: 'bg-amber-50 text-amber-700 border-amber-200' };
    case 'completed':
      return { label: 'সম্পন্ন', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    case 'cancelled':
      return { label: 'বাতিল', cls: 'bg-rose-50 text-rose-700 border-rose-200' };
    default:
      return { label: 'সক্রিয়', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  }
};

const getOrderStatusBadge = (status?: string) => {
  switch (status) {
    case 'completed':
      return { label: 'সম্পন্ন', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    case 'rejected':
      return { label: 'বাতিল', cls: 'bg-rose-50 text-rose-700 border-rose-200' };
    default:
      return { label: 'অপেক্ষমাণ', cls: 'bg-amber-50 text-amber-700 border-amber-200' };
  }
};

export const MoneyExchangeOffersScreen: React.FC<MoneyExchangeOffersScreenProps> = ({
  user,
  onClose,
  isAdmin = false,
  syncLiveProfile
}) => {
  const [offers, setOffers] = useState<MoneyExchangeOfferDoc[]>([]);
  const [orders, setOrders] = useState<MoneyExchangeOfferOrderDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  // Filters
  const [selectedMethod, setSelectedMethod] = useState<string>('all');
  const [activeTab, setActiveTab] = useState<'all' | 'active' | 'orders' | 'done'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Admin Create / Edit Offer Modal
  const [showAdminFormModal, setShowAdminFormModal] = useState(false);
  const [editingOffer, setEditingOffer] = useState<MoneyExchangeOfferDoc | null>(null);
  const [giveMethod, setGiveMethod] = useState('Bank');
  const [giveAmount, setGiveAmount] = useState('');
  const [receiveMethod, setReceiveMethod] = useState('bKash');
  const [receiveAmount, setReceiveAmount] = useState('');
  const [allowMainBalancePay, setAllowMainBalancePay] = useState(false);
  const [customTitle, setCustomTitle] = useState('');
  const [note, setNote] = useState('');
  // Structured Admin payment receiving info (MFS / Bank)
  const [adminPayNumber, setAdminPayNumber] = useState('');
  const [adminPayAccountType, setAdminPayAccountType] = useState<'' | 'personal' | 'merchant' | 'agent'>('');
  const [adminPayName, setAdminPayName] = useState('');
  const [adminPayBankName, setAdminPayBankName] = useState('');
  const [adminPayAccountNumber, setAdminPayAccountNumber] = useState('');
  const [adminPayBranch, setAdminPayBranch] = useState('');
  const [adminPayRouting, setAdminPayRouting] = useState('');
  const [statusEdit, setStatusEdit] = useState<'active' | 'completed' | 'cancelled'>('active');
  const [submitting, setSubmitting] = useState(false);

  // Customer Full-Screen Purchase Modal
  const [buyOffer, setBuyOffer] = useState<MoneyExchangeOfferDoc | null>(null);
  const [chosenPayMode, setChosenPayMode] = useState<'main_balance' | 'external'>('external');
  const [bankName, setBankName] = useState('');
  const [accountHolderName, setAccountHolderName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [branchAddress, setBranchAddress] = useState('');
  const [routingNumber, setRoutingNumber] = useState('');
  const [mfsReceiveNumber, setMfsReceiveNumber] = useState('');
  const [mfsAccountType, setMfsAccountType] = useState<'' | 'personal' | 'merchant' | 'agent'>('');
  const [senderNumber, setSenderNumber] = useState('');
  const [senderName, setSenderName] = useState('');
  const [trxId, setTrxId] = useState('');
  const [customerNote, setCustomerNote] = useState('');
  const [orderFormError, setOrderFormError] = useState('');
  const [orderSubmitting, setOrderSubmitting] = useState(false);

  // Admin Offer Manage Modal
  const [manageOffer, setManageOffer] = useState<MoneyExchangeOfferDoc | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Admin Order Action State
  const [adminActionNotes, setAdminActionNotes] = useState<Record<string, string>>({});
  const [processingOrderId, setProcessingOrderId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const showLocalToast = (text: string, type: 'success' | 'error' = 'success') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 3200);
  };

  useBackHandler(() => {
    if (buyOffer) {
      setBuyOffer(null);
      return true;
    }
    if (manageOffer) {
      setManageOffer(null);
      return true;
    }
    if (showAdminFormModal) {
      setShowAdminFormModal(false);
      setEditingOffer(null);
      return true;
    }
    onClose();
    return true;
  }, true, 35);

  // Real-time offers listener
  useEffect(() => {
    setLoading(true);
    setErrorMsg('');
    const q = query(collection(db, 'money_exchange_deals'), limit(120));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: MoneyExchangeOfferDoc[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<MoneyExchangeOfferDoc, 'id'>)
        }));
        list.sort((a, b) => {
          const getMs = (v: any) => {
            if (!v) return 0;
            if (typeof v?.toMillis === 'function') return v.toMillis();
            if (typeof v?.seconds === 'number') return v.seconds * 1000;
            const parsed = new Date(v).getTime();
            return Number.isNaN(parsed) ? 0 : parsed;
          };
          return getMs(b.createdAt) - getMs(a.createdAt);
        });
        setOffers(list);
        setLoading(false);
      },
      (err) => {
        console.error('Error loading money exchange offers:', err);
        setErrorMsg('অফার তালিকা লোড করা যায়নি। ইন্টারনেট সংযোগ পরীক্ষা করুন।');
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  // Real-time orders listener
  useEffect(() => {
    setOrdersLoading(true);
    const q = isAdmin
      ? query(collection(db, 'money_exchange_offer_orders'), orderBy('createdAt', 'desc'), limit(120))
      : query(
          collection(db, 'money_exchange_offer_orders'),
          where('userId', '==', user?.uid || '__none__'),
          limit(60)
        );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list: MoneyExchangeOfferOrderDoc[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<MoneyExchangeOfferOrderDoc, 'id'>)
        }));
        list.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
        setOrders(list);
        setOrdersLoading(false);
      },
      () => {
        setOrdersLoading(false);
      }
    );
    return () => unsub();
  }, [isAdmin, user?.uid]);

  const copyText = (text: string, key: string) => {
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  // --- Admin Form Handlers ---
  const resetAdminForm = () => {
    setEditingOffer(null);
    setGiveMethod('Bank');
    setGiveAmount('');
    setReceiveMethod('bKash');
    setReceiveAmount('');
    setAllowMainBalancePay(false);
    setCustomTitle('');
    setNote('');
    setAdminPayNumber('');
    setAdminPayAccountType('');
    setAdminPayName('');
    setAdminPayBankName('');
    setAdminPayAccountNumber('');
    setAdminPayBranch('');
    setAdminPayRouting('');
    setStatusEdit('active');
  };

  const openCreateOfferModal = () => {
    if (!isAdmin) return;
    resetAdminForm();
    setShowAdminFormModal(true);
  };

  const openEditOfferModal = (offer: MoneyExchangeOfferDoc) => {
    if (!isAdmin) return;
    setEditingOffer(offer);
    setGiveMethod(offer.giveMethod || 'Bank');
    setGiveAmount(String(offer.giveAmount || ''));
    setReceiveMethod(offer.receiveMethod || 'bKash');
    setReceiveAmount(String(offer.receiveAmount || ''));
    setAllowMainBalancePay(Boolean(offer.allowMainBalancePay));
    setCustomTitle(offer.title || '');
    setNote(offer.note || '');
    setAdminPayNumber(offer.adminPayNumber || '');
    setAdminPayAccountType((offer.adminPayAccountType as any) || '');
    setAdminPayName(offer.adminPayName || '');
    setAdminPayBankName(offer.adminPayBankName || '');
    setAdminPayAccountNumber(offer.adminPayAccountNumber || '');
    setAdminPayBranch(offer.adminPayBranch || '');
    setAdminPayRouting(offer.adminPayRouting || '');
    setStatusEdit(
      (['active', 'completed', 'cancelled'].includes(offer.status)
        ? offer.status
        : 'active') as 'active' | 'completed' | 'cancelled'
    );
    setManageOffer(null);
    setShowAdminFormModal(true);
  };

  const handleSaveOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    const gAmt = Number(convertBengaliToEnglishDigits(giveAmount).replace(/[^\d.]/g, ''));
    const rAmt = Number(convertBengaliToEnglishDigits(receiveAmount).replace(/[^\d.]/g, ''));
    if (!gAmt || gAmt <= 0) {
      showLocalToast('সঠিক দেওয়ার পরিমাণ (Give Amount) লিখুন।', 'error');
      return;
    }
    if (!rAmt || rAmt <= 0) {
      showLocalToast('সঠিক নেওয়ার পরিমাণ (Receive Amount) লিখুন।', 'error');
      return;
    }

    const recKind = getMethodKind(receiveMethod);

    if (recKind === 'mfs') {
      if (!adminPayNumber.trim()) {
        showLocalToast(`কাস্টমার যে ${getMethodMeta(receiveMethod).label} নম্বরে পাঠাবে তা লিখুন।`, 'error');
        return;
      }
      if (!adminPayName.trim()) {
        showLocalToast('অ্যাডমিন অ্যাকাউন্ট হোল্ডারের নাম লিখুন।', 'error');
        return;
      }
    } else if (recKind === 'bank') {
      if (!adminPayBankName.trim() || !adminPayAccountNumber.trim() || !adminPayName.trim()) {
        showLocalToast('ব্যাংকের নাম, অ্যাকাউন্ট হোল্ডারের নাম ও অ্যাকাউন্ট নম্বর দিন।', 'error');
        return;
      }
    }

    const diffInfo = formatDiffLabel(gAmt, rAmt);
    const finalTitle =
      customTitle.trim() || buildDefaultTitle(giveMethod, gAmt, receiveMethod, rAmt);
    const nowIso = new Date().toISOString();

    const docPayload: Record<string, any> = {
      giveMethod: giveMethod.trim(),
      giveAmount: gAmt,
      receiveMethod: receiveMethod.trim(),
      receiveAmount: rAmt,
      rateDisplay: diffInfo.text,
      title: finalTitle.slice(0, 180),
      note: note.trim().slice(0, 400),
      allowMainBalancePay: recKind === 'main_balance' ? true : Boolean(allowMainBalancePay),
      adminPayNumber: recKind === 'mfs' ? convertBengaliToEnglishDigits(adminPayNumber).trim().slice(0, 30) : '',
      adminPayAccountType: recKind === 'mfs' ? adminPayAccountType : '',
      adminPayName: recKind === 'mfs' || recKind === 'bank' ? adminPayName.trim().slice(0, 120) : '',
      adminPayBankName: recKind === 'bank' ? adminPayBankName.trim().slice(0, 120) : '',
      adminPayAccountNumber: recKind === 'bank' ? convertBengaliToEnglishDigits(adminPayAccountNumber).trim().slice(0, 60) : '',
      adminPayBranch: recKind === 'bank' ? adminPayBranch.trim().slice(0, 200) : '',
      adminPayRouting: recKind === 'bank' ? convertBengaliToEnglishDigits(adminPayRouting).trim().slice(0, 30) : '',
      paymentAccountInfo:
        recKind === 'mfs'
          ? `${getMethodMeta(receiveMethod).label}${adminPayAccountType ? ` (${formatAccountTypeBn(adminPayAccountType)})` : ''}: ${convertBengaliToEnglishDigits(adminPayNumber).trim()} — ${adminPayName.trim()}`
          : recKind === 'bank'
          ? `${adminPayBankName.trim()} | A/C: ${convertBengaliToEnglishDigits(adminPayAccountNumber).trim()} | ${adminPayName.trim()}`
          : 'BNB মেইন ব্যালেন্স',
      status: editingOffer ? statusEdit : 'active',
      isAdminPost: true,
      updatedAt: nowIso
    };

    setSubmitting(true);
    try {
      if (editingOffer) {
        await updateDoc(doc(db, 'money_exchange_deals', editingOffer.id), docPayload);
        showLocalToast('মানি এক্সচেঞ্জ অফার আপডেট হয়েছে!');
      } else {
        await addDoc(collection(db, 'money_exchange_deals'), {
          ...docPayload,
          createdAt: nowIso
        });
        showLocalToast('নতুন মানি এক্সচেঞ্জ অফার পোস্ট হয়েছে!');
      }
      setShowAdminFormModal(false);
      resetAdminForm();
    } catch (err: any) {
      showLocalToast('অফার সেভ ব্যর্থ: ' + (err?.message || ''), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminOfferStatus = async (
    offer: MoneyExchangeOfferDoc,
    newStatus: 'active' | 'completed' | 'cancelled'
  ) => {
    if (!isAdmin) return;
    try {
      await updateDoc(doc(db, 'money_exchange_deals', offer.id), {
        status: newStatus,
        updatedAt: new Date().toISOString()
      });
      setManageOffer((prev) => (prev && prev.id === offer.id ? { ...prev, status: newStatus } : prev));
      showLocalToast(`অফার স্ট্যাটাস "${getOfferStatusBadge(newStatus).label}" করা হয়েছে।`);
    } catch (err: any) {
      showLocalToast('স্ট্যাটাস পরিবর্তন ব্যর্থ: ' + (err?.message || ''), 'error');
    }
  };

  const handleDeleteOffer = async (offer: MoneyExchangeOfferDoc) => {
    if (!isAdmin) return;
    setDeletingId(offer.id);
    try {
      await deleteDoc(doc(db, 'money_exchange_deals', offer.id));
      if (manageOffer?.id === offer.id) setManageOffer(null);
      showLocalToast('অফারটি মুছে ফেলা হয়েছে।');
    } catch (err: any) {
      showLocalToast('মুছে ফেলতে সমস্যা হয়েছে: ' + (err?.message || ''), 'error');
    } finally {
      setDeletingId(null);
    }
  };

  // --- Customer Full-Screen Buy / Order Handlers ---
  const openBuyModal = (offer: MoneyExchangeOfferDoc) => {
    const recKind = getMethodKind(offer.receiveMethod);
    setBuyOffer(offer);
    setChosenPayMode(recKind === 'main_balance' ? 'main_balance' : 'external');
    setOrderFormError('');
    setBankName('');
    setAccountHolderName('');
    setAccountNumber('');
    setBranchAddress('');
    setRoutingNumber('');
    setMfsReceiveNumber('');
    setMfsAccountType('');
    setSenderNumber('');
    setSenderName('');
    setTrxId('');
    setCustomerNote('');
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!buyOffer) return;
    setOrderFormError('');
    if (!user?.uid) {
      const msg = 'অনুগ্রহ করে প্রথমে লগইন করুন।';
      setOrderFormError(msg);
      showLocalToast(msg, 'error');
      return;
    }

    const receiveKind = getMethodKind(buyOffer.giveMethod);
    const adminRecKind = getMethodKind(buyOffer.receiveMethod);
    const isPayingViaMainBalance =
      adminRecKind === 'main_balance' || (Boolean(buyOffer.allowMainBalancePay) && chosenPayMode === 'main_balance');
    const requiredAmount = Number(buyOffer.receiveAmount) || 0;

    // 1. Validate Customer Receiving Info (Section 1)
    const cleanHolder = accountHolderName.trim();
    const cleanMfsNum = convertBengaliToEnglishDigits(mfsReceiveNumber).trim().slice(0, 30);
    const cleanAccNum = convertBengaliToEnglishDigits(accountNumber).trim().slice(0, 60);

    if (receiveKind === 'bank') {
      if (!bankName.trim()) {
        setOrderFormError('ব্যাংকের নাম লিখুন।');
        return;
      }
      if (!cleanHolder) {
        setOrderFormError('অ্যাকাউন্ট হোল্ডারের নাম লিখুন।');
        return;
      }
      if (!cleanAccNum) {
        setOrderFormError('ব্যাংক অ্যাকাউন্ট নম্বর লিখুন।');
        return;
      }
      if (!branchAddress.trim()) {
        setOrderFormError('ব্রাঞ্চের নাম ও ঠিকানা লিখুন।');
        return;
      }
      if (!routingNumber.trim()) {
        setOrderFormError('রাউটিং নম্বর লিখুন।');
        return;
      }
    } else if (receiveKind === 'mfs') {
      if (!cleanMfsNum) {
        setOrderFormError(`যে ${getMethodMeta(buyOffer.giveMethod).label} নম্বরে টাকা নিবেন তা লিখুন।`);
        return;
      }
      if (!mfsAccountType) {
        setOrderFormError('অনুগ্রহ করে অ্যাকাউন্ট টাইপ (পার্সোনাল/মার্চেন্ট/এজেন্ট) নির্বাচন করুন।');
        return;
      }
      if (!cleanHolder) {
        setOrderFormError('অ্যাকাউন্ট হোল্ডারের নাম লিখুন।');
        return;
      }
    }

    // 2. Validate Customer Payment Info (Section 2)
    const cleanSender = convertBengaliToEnglishDigits(senderNumber).trim();
    if (isPayingViaMainBalance) {
      const currentMainBalance = getEffectiveBalance(user);
      if (currentMainBalance < requiredAmount) {
        const msg = `আপনার মেইন ব্যালেন্সে পর্যাপ্ত টাকা নেই! ক্রয় করতে কমপক্ষে ৳${formatCleanAmount(requiredAmount)} থাকতে হবে (বর্তমান ব্যালেন্স: ৳${formatCleanAmount(currentMainBalance)})।`;
        setOrderFormError(msg);
        showLocalToast(msg, 'error');
        return;
      }
    } else {
      if (!cleanSender) {
        setOrderFormError(`আপনি যে ${getMethodMeta(buyOffer.receiveMethod).label} নম্বর/অ্যাকাউন্ট থেকে পাঠাবেন তা লিখুন।`);
        return;
      }
      if (!trxId.trim()) {
        setOrderFormError('টাকা পাঠানোর ট্রানজেকশন আইডি / TrxID লিখুন।');
        return;
      }
    }

    const nowIso = new Date().toISOString();
    const offerTitle =
      buyOffer.title ||
      buildDefaultTitle(
        buyOffer.giveMethod,
        Number(buyOffer.giveAmount),
        buyOffer.receiveMethod,
        Number(buyOffer.receiveAmount)
      );
    const txCode = generateBNBTrxId('MX');
    const payMethodLabel = isPayingViaMainBalance ? 'MainBalance' : buyOffer.receiveMethod;

    setOrderSubmitting(true);
    try {
      const userRef = doc(db, 'users', user.uid);
      const orderRef = doc(collection(db, 'money_exchange_offer_orders'));
      const txRef = doc(db, 'transactions', txCode);

      let nextBalAfter: number | null = null;

      await runTransaction(db, async (t) => {
        if (isPayingViaMainBalance) {
          const uSnap = await t.get(userRef);
          if (!uSnap.exists()) throw new Error('অ্যাকাউন্ট পাওয়া যায়নি।');
          const liveBal = getEffectiveBalance(uSnap.data());
          if (liveBal < requiredAmount) {
            throw new Error(
              `আপনার মেইন ব্যালেন্সে পর্যাপ্ত টাকা নেই! প্রয়োজন ৳${formatCleanAmount(requiredAmount)}, বর্তমান ব্যালেন্স ৳${formatCleanAmount(liveBal)}।`
            );
          }
          nextBalAfter = Math.round((liveBal - requiredAmount) * 100) / 100;
          t.update(userRef, { balance: nextBalAfter, mainBalance: nextBalAfter });
        }

        const payload: Omit<MoneyExchangeOfferOrderDoc, 'id'> = {
          offerId: buyOffer.id,
          offerTitle,
          userId: user.uid,
          userName: user.name || 'সদস্য',
          userPhone: user.phone || '',
          memberId: user.memberId || '',
          receiveMethodFromAdmin: buyOffer.giveMethod,
          receiveAmountFromAdmin: Number(buyOffer.giveAmount),
          payMethodToAdmin: payMethodLabel,
          payAmountToAdmin: requiredAmount,
          receiveKind,
          isBankReceive: receiveKind === 'bank',
          paymentMode: isPayingViaMainBalance ? 'main_balance' : 'external',
          customerNote: customerNote.trim().slice(0, 300),
          balanceDeducted: isPayingViaMainBalance,
          paidFromMainBalance: isPayingViaMainBalance ? requiredAmount : 0,
          creditedToMainBalance: false,
          transactionId: txCode,
          status: 'pending',
          createdAt: nowIso,
          updatedAt: nowIso
        };

        if (receiveKind === 'bank') {
          payload.bankName = bankName.trim().slice(0, 120);
          payload.accountHolderName = cleanHolder.slice(0, 120);
          payload.accountNumber = cleanAccNum;
          payload.branchAddress = branchAddress.trim().slice(0, 200);
          payload.routingNumber = convertBengaliToEnglishDigits(routingNumber).trim().slice(0, 30);
        } else if (receiveKind === 'mfs') {
          payload.mfsReceiveNumber = cleanMfsNum;
          payload.mfsAccountType = mfsAccountType;
          payload.accountHolderName = cleanHolder.slice(0, 120);
        } else {
          payload.accountHolderName = user.name || 'BNB সদস্য';
        }

        if (!isPayingViaMainBalance) {
          payload.senderNumber = cleanSender.slice(0, 40);
          payload.senderName = senderName.trim().slice(0, 100);
          payload.trxId = trxId.trim().slice(0, 60);
        } else {
          payload.senderNumber = user.memberId || user.phone || 'Main Balance';
        }

        t.set(orderRef, payload);

        t.set(txRef, {
          id: txCode,
          transactionId: txCode,
          trxId: (!isPayingViaMainBalance && trxId.trim().slice(0, 60)) || txCode,
          userId: user.uid,
          userName: user.name || 'সদস্য',
          memberId: user.memberId || '',
          type: 'money_exchange',
          typeLabel: 'মানি এক্সচেঞ্জ অর্ডার',
          amount: requiredAmount,
          status: 'pending',
          senderPhone: isPayingViaMainBalance
            ? user.phone || user.memberId || 'Main Balance'
            : cleanSender.slice(0, 40),
          senderNumber: isPayingViaMainBalance
            ? user.phone || user.memberId || 'Main Balance'
            : cleanSender.slice(0, 40),
          receiverPhone:
            receiveKind === 'bank'
              ? cleanAccNum
              : receiveKind === 'mfs'
              ? cleanMfsNum
              : buyOffer.adminPayNumber || buyOffer.adminPayAccountNumber || 'BNB মেইন ব্যালেন্স',
          receiverNumber:
            receiveKind === 'bank'
              ? cleanAccNum
              : receiveKind === 'mfs'
              ? cleanMfsNum
              : buyOffer.adminPayNumber || buyOffer.adminPayAccountNumber || 'BNB মেইন ব্যালেন্স',
          paymentMethod: `${getMethodMeta(payMethodLabel).label} → ${getMethodMeta(buyOffer.giveMethod).label}`,
          description: `${offerTitle}${isPayingViaMainBalance ? ' (মেইন ব্যালেন্স থেকে পরিশোধিত)' : ` (TrxID: ${trxId.trim()})`}`,
          createdAt: nowIso
        });
      });

      if (nextBalAfter !== null) {
        user.balance = nextBalAfter;
        (user as any).mainBalance = nextBalAfter;
        syncLiveProfile?.();
      }

      await addDoc(collection(db, 'admin_notifications'), {
        title: '💵 নতুন মানি এক্সচেঞ্জ অর্ডার',
        message: `${user.name || 'একজন সদস্য'} "${offerTitle}" অর্ডার করেছেন${isPayingViaMainBalance ? ` (মেইন ব্যালেন্স থেকে ৳${formatCleanAmount(requiredAmount)} কর্তন হয়েছে)` : ` (প্রেরক: ${cleanSender}, TrxID: ${trxId.trim()})`}।`,
        userId: user.uid,
        read: false,
        category: 'money_exchange',
        createdAt: nowIso
      }).catch(() => {});

      setBuyOffer(null);
      setOrderFormError('');
      setActiveTab('orders');
      showLocalToast(
        isPayingViaMainBalance
          ? `অর্ডার সফল! মেইন ব্যালেন্স থেকে ৳${formatCleanAmount(requiredAmount)} কর্তন হয়েছে।`
          : 'আপনার মানি এক্সচেঞ্জ অর্ডার সফলভাবে জমা হয়েছে!'
      );
    } catch (err: any) {
      const msg = err?.message || 'অর্ডার জমা দিতে সমস্যা হয়েছে।';
      setOrderFormError(msg);
      showLocalToast(msg, 'error');
    } finally {
      setOrderSubmitting(false);
    }
  };

  // --- Admin Order Approve / Reject ---
  const handleAdminOrderAction = async (
    order: MoneyExchangeOfferOrderDoc,
    newStatus: 'completed' | 'rejected'
  ) => {
    if (!isAdmin) return;
    setProcessingOrderId(order.id);
    const noteText = (adminActionNotes[order.id] || '').trim();
    const nowIso = new Date().toISOString();
    try {
      const orderRef = doc(db, 'money_exchange_offer_orders', order.id);
      let refunded = false;
      let credited = false;
      const shouldCreditMainBalance =
        newStatus === 'completed' &&
        isMainBalanceMethod(order.receiveMethodFromAdmin) &&
        !order.creditedToMainBalance &&
        Boolean(order.userId) &&
        Number(order.receiveAmountFromAdmin) > 0;

      const shouldRefundMainBalance =
        newStatus === 'rejected' &&
        Boolean(order.balanceDeducted) &&
        Boolean(order.userId) &&
        Number(order.paidFromMainBalance) > 0;

      if (shouldCreditMainBalance || shouldRefundMainBalance) {
        const userRef = doc(db, 'users', order.userId);
        await runTransaction(db, async (t) => {
          const oSnap = await t.get(orderRef);
          if (!oSnap.exists() || oSnap.data()?.status !== 'pending') return;
          const uSnap = await t.get(userRef);
          if (uSnap.exists()) {
            const liveBal = getEffectiveBalance(uSnap.data());
            if (shouldCreditMainBalance) {
              const nextBal = Math.round((liveBal + Number(order.receiveAmountFromAdmin)) * 100) / 100;
              t.update(userRef, { balance: nextBal, mainBalance: nextBal });
              credited = true;
            } else if (shouldRefundMainBalance) {
              const nextBal = Math.round((liveBal + Number(order.paidFromMainBalance)) * 100) / 100;
              t.update(userRef, { balance: nextBal, mainBalance: nextBal });
              refunded = true;
            }
          }
          t.update(orderRef, {
            status: newStatus,
            adminNote: noteText,
            ...(credited ? { creditedToMainBalance: true } : {}),
            updatedAt: nowIso
          });
          if (order.transactionId) {
            t.update(doc(db, 'transactions', order.transactionId), {
              status: newStatus === 'completed' ? 'success' : 'failed',
              description: credited
                ? `${order.offerTitle} — সম্পন্ন এবং ৳${formatCleanAmount(order.receiveAmountFromAdmin)} মেইন ব্যালেন্সে যোগ হয়েছে।`
                : refunded
                ? `${order.offerTitle} — বাতিল ও ৳${formatCleanAmount(order.paidFromMainBalance)} রিফান্ড হয়েছে।${noteText ? ` কারণ: ${noteText}` : ''}`
                : order.offerTitle
            });
          }
        });
      } else {
        await updateDoc(orderRef, {
          status: newStatus,
          adminNote: noteText,
          updatedAt: nowIso
        });
        if (order.transactionId) {
          await updateDoc(doc(db, 'transactions', order.transactionId), {
            status: newStatus === 'completed' ? 'success' : 'failed'
          }).catch(() => {});
        }
      }

      if (order.userId) {
        await addDoc(collection(db, 'user_notifications'), {
          userId: order.userId,
          title:
            newStatus === 'completed'
              ? '✅ মানি এক্সচেঞ্জ অর্ডার সম্পন্ন হয়েছে'
              : '❌ মানি এক্সচেঞ্জ অর্ডার বাতিল হয়েছে',
          message:
            newStatus === 'completed'
              ? `আপনার "${order.offerTitle}" অর্ডারটি সম্পন্ন হয়েছে${credited ? ` এবং ৳${formatCleanAmount(order.receiveAmountFromAdmin)} আপনার মেইন ব্যালেন্সে যোগ করা হয়েছে` : ''}।${noteText ? ` নোট: ${noteText}` : ''}`
              : `আপনার "${order.offerTitle}" অর্ডারটি বাতিল করা হয়েছে${refunded ? ` এবং ৳${formatCleanAmount(order.paidFromMainBalance)} মেইন ব্যালেন্সে ফেরত দেওয়া হয়েছে` : ''}।${noteText ? ` কারণ: ${noteText}` : ''}`,
          read: false,
          category: 'money_exchange',
          createdAt: nowIso
        }).catch(() => {});
      }
      showLocalToast(
        newStatus === 'completed'
          ? credited
            ? 'অর্ডার সম্পন্ন ও মেইন ব্যালেন্সে টাকা যোগ হয়েছে!'
            : 'অর্ডার সম্পন্ন করা হয়েছে!'
          : refunded
          ? 'অর্ডার বাতিল ও টাকা মেইন ব্যালেন্সে ফেরত দেওয়া হয়েছে!'
          : 'অর্ডার বাতিল করা হয়েছে।'
      );
    } catch (err: any) {
      showLocalToast('অর্ডার আপডেট ব্যর্থ: ' + (err?.message || ''), 'error');
    } finally {
      setProcessingOrderId(null);
    }
  };

  const pendingOrdersCount = useMemo(
    () => orders.filter((o) => o.status === 'pending').length,
    [orders]
  );

  const filteredOffers = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return offers.filter((off) => {
      if (!isAdmin && off.status && off.status !== 'active') return false;
      if (activeTab === 'active' && off.status !== 'active') return false;
      if (activeTab === 'done' && !['completed', 'cancelled', 'accepted'].includes(off.status)) return false;

      if (selectedMethod !== 'all') {
        const sm = selectedMethod.toLowerCase();
        const gMeta = getMethodMeta(off.giveMethod).id.toLowerCase();
        const rMeta = getMethodMeta(off.receiveMethod).id.toLowerCase();
        const gRaw = (off.giveMethod || '').toLowerCase();
        const rRaw = (off.receiveMethod || '').toLowerCase();
        if (gMeta !== sm && rMeta !== sm && !gRaw.includes(sm) && !rRaw.includes(sm)) {
          return false;
        }
      }

      if (!q) return true;
      const gLabel = getMethodMeta(off.giveMethod).label.toLowerCase();
      const rLabel = getMethodMeta(off.receiveMethod).label.toLowerCase();
      return (
        (off.title || '').toLowerCase().includes(q) ||
        (off.note || '').toLowerCase().includes(q) ||
        (off.rateDisplay || '').toLowerCase().includes(q) ||
        (off.giveMethod || '').toLowerCase().includes(q) ||
        (off.receiveMethod || '').toLowerCase().includes(q) ||
        gLabel.includes(q) ||
        rLabel.includes(q) ||
        String(off.giveAmount || '').includes(q) ||
        String(off.receiveAmount || '').includes(q)
      );
    });
  }, [offers, activeTab, selectedMethod, searchQuery, isAdmin]);

  const previewGiveNum = Number(convertBengaliToEnglishDigits(giveAmount).replace(/[^\d.]/g, '')) || 0;
  const previewRecNum = Number(convertBengaliToEnglishDigits(receiveAmount).replace(/[^\d.]/g, '')) || 0;
  const previewDiff =
    previewGiveNum > 0 && previewRecNum > 0
      ? formatDiffLabel(previewGiveNum, previewRecNum)
      : null;

  const activeOffersCount = offers.filter((o) => !o.status || o.status === 'active').length;
  const adminFormRecKind = getMethodKind(receiveMethod);

  return (
    <div className="fixed inset-0 z-50 bg-[#0b6623] flex flex-col font-sans text-slate-800">
      {/* Safe top bar */}
      <div className="h-9 shrink-0 bg-[#004a2c] w-full" />

      {/* Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            className={`fixed top-12 left-1/2 -translate-x-1/2 z-[130] px-4 py-2.5 rounded-2xl shadow-xl border text-xs font-black flex items-center gap-2 max-w-[92vw] ${
              toast.type === 'error'
                ? 'bg-rose-600 text-white border-rose-400'
                : 'bg-emerald-600 text-white border-emerald-400'
            }`}
          >
            {toast.type === 'error' ? <AlertCircle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
            <span>{toast.text}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Header */}
      <header className="bg-[#004a2c] text-white px-4 py-3 flex items-center justify-between gap-2 shrink-0 border-b border-white/10 shadow-md">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center transition cursor-pointer shrink-0"
            aria-label="Back"
          >
            <X className="w-4.5 h-4.5 text-white" />
          </button>
          <div className="min-w-0">
            <h2 className="text-sm font-black tracking-tight flex items-center gap-1.5 truncate">
              <Banknote className="w-4.5 h-4.5 text-emerald-300 shrink-0" />
              <span>মানি এক্সচেঞ্জ</span>
              {isAdmin && (
                <span className="text-[9px] bg-amber-400 text-slate-900 px-1.5 py-0.5 rounded font-black shrink-0">
                  ADMIN
                </span>
              )}
            </h2>
            <p className="text-[10px] text-emerald-200 font-bold truncate">
              {isAdmin ? 'অফার পোস্ট ও অর্ডার ম্যানেজমেন্ট' : 'অফিশিয়াল বিকাশ ⇄ ব্যাংক ⇄ নগদ ⇄ মেইন ব্যালেন্স'}
            </p>
          </div>
        </div>

        {isAdmin ? (
          <button
            type="button"
            onClick={openCreateOfferModal}
            className="px-3 py-2 bg-gradient-to-r from-indigo-500 to-purple-600 hover:from-indigo-600 hover:to-purple-700 text-white font-black text-[11px] rounded-xl flex items-center gap-1.5 shadow-md active:scale-95 transition cursor-pointer shrink-0 border border-white/20"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>অফার পোস্ট</span>
          </button>
        ) : (
          <div className="px-3 py-1.5 bg-white/15 border border-white/20 rounded-full text-[11px] font-black font-mono text-white shrink-0">
            মেইন: ৳{formatCleanAmount(getEffectiveBalance(user))}
          </div>
        )}
      </header>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto px-3.5 py-3.5 space-y-3.5 pb-12">
        {/* Banner Card */}
        <div className="bg-gradient-to-br from-indigo-700 via-violet-800 to-purple-900 rounded-2xl p-3.5 text-white shadow-lg border border-indigo-400/30 flex items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-1.5 text-[10px] font-black text-indigo-200">
              <Sparkles className="w-3.5 h-3.5 text-amber-300" />
              <span>{isAdmin ? 'অ্যাডমিন মানি এক্সচেঞ্জ কন্ট্রোল' : 'অফিশিয়াল মানি এক্সচেঞ্জ অফার'}</span>
            </div>
            <p className="text-[11px] font-bold leading-snug text-white/95">
              {isAdmin
                ? 'এখান থেকে অফার পোস্ট করুন, পেমেন্ট মাধ্যম ও মেইন ব্যালেন্স অনুমতি দিন এবং সদস্যদের অর্ডার সম্পন্ন/বাতিল করুন।'
                : 'পছন্দের অফারে “ক্রয় করুন” ট্যাপ করে নির্দেশনা অনুযায়ী তথ্য দিয়ে অর্ডার করুন।'}
            </p>
          </div>
          <div className="bg-white/15 border border-white/20 rounded-xl px-3 py-2 text-center shrink-0">
            <span className="block text-base font-black font-mono leading-none">
              {activeOffersCount}
            </span>
            <span className="block text-[9px] font-bold text-indigo-100 mt-0.5">সক্রিয় অফার</span>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex bg-white/25 backdrop-blur-xs rounded-xl p-1 border border-white/20">
          {isAdmin ? (
            <>
              {([
                { id: 'all', label: 'সকল অফার' },
                { id: 'active', label: 'চলমান' },
                { id: 'orders', label: `অর্ডার${pendingOrdersCount > 0 ? ` (${pendingOrdersCount})` : ''}` },
                { id: 'done', label: 'সম্পন্ন / বাতিল' }
              ] as const).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex-1 py-1.5 px-1.5 text-center text-[10.5px] font-black rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                    activeTab === tab.id
                      ? 'bg-white text-indigo-800 shadow-xs'
                      : 'text-emerald-50 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setActiveTab('all')}
                className={`flex-1 py-1.5 px-2 text-center text-[11px] font-black rounded-lg transition-all cursor-pointer ${
                  activeTab !== 'orders'
                    ? 'bg-white text-indigo-800 shadow-xs'
                    : 'text-emerald-50 hover:text-white'
                }`}
              >
                সকল অফার ({activeOffersCount})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('orders')}
                className={`flex-1 py-1.5 px-2 text-center text-[11px] font-black rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1 ${
                  activeTab === 'orders'
                    ? 'bg-white text-indigo-800 shadow-xs'
                    : 'text-emerald-50 hover:text-white'
                }`}
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>আমার অর্ডার ({orders.length})</span>
              </button>
            </>
          )}
        </div>

        {/* --- ORDERS VIEW --- */}
        {activeTab === 'orders' ? (
          <div className="space-y-2.5">
            {ordersLoading ? (
              <div className="bg-white rounded-3xl p-8 text-center text-xs font-bold text-slate-500 shadow-xs">
                অর্ডার তালিকা লোড হচ্ছে...
              </div>
            ) : orders.length === 0 ? (
              <div className="bg-white rounded-3xl p-8 text-center text-xs font-bold text-slate-500 shadow-xs space-y-2">
                <p>{isAdmin ? 'এখনো কোনো মানি এক্সচেঞ্জ অর্ডার আসেনি।' : 'আপনি এখনো কোনো মানি এক্সচেঞ্জ অর্ডার করেননি।'}</p>
                {!isAdmin && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('all')}
                    className="px-4 py-2 bg-indigo-600 text-white text-[11px] font-black rounded-xl cursor-pointer"
                  >
                    অফার লিস্ট দেখুন
                  </button>
                )}
              </div>
            ) : (
              orders.map((ord) => {
                const stMeta = getOrderStatusBadge(ord.status);
                const rMeta = getMethodMeta(ord.receiveMethodFromAdmin);
                const pMeta = getMethodMeta(ord.payMethodToAdmin);
                const recKind = ord.receiveKind || (ord.isBankReceive ? 'bank' : isMainBalanceMethod(ord.receiveMethodFromAdmin) ? 'main_balance' : 'mfs');
                const timeStr = safeFormatDate(ord.createdAt);

                return (
                  <div key={ord.id} className="bg-white border border-slate-200 rounded-3xl p-4 space-y-3 shadow-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`text-[9px] font-black px-2 py-0.5 rounded-md ${rMeta.badgeClass}`}>
                            পাবে: {rMeta.label} ৳{formatCleanAmount(ord.receiveAmountFromAdmin)}
                          </span>
                          <span className={`text-[9px] font-black px-2 py-0.5 rounded-md ${pMeta.badgeClass}`}>
                            পাঠিয়েছে: {pMeta.label} ৳{formatCleanAmount(ord.payAmountToAdmin)}
                          </span>
                        </div>
                        <h4 className="text-xs font-black text-slate-900 leading-snug">{ord.offerTitle}</h4>
                        {isAdmin && (
                          <p className="text-[10.5px] font-bold text-slate-600">
                            সদস্য: <span className="text-slate-900 font-black">{ord.userName}</span> ({ord.userPhone}
                            {ord.memberId ? ` • ${ord.memberId}` : ''})
                          </p>
                        )}
                        {timeStr && (
                          <p className="text-[9.5px] font-mono text-slate-400 flex items-center gap-1">
                            <Clock className="w-2.5 h-2.5" />
                            {timeStr}
                          </p>
                        )}
                      </div>
                      <span className={`text-[9.5px] font-black px-2 py-0.5 rounded-md border shrink-0 ${stMeta.cls}`}>
                        {stMeta.label}
                      </span>
                    </div>

                    {/* Customer Receiving Info */}
                    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-1.5 text-[11px]">
                      <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                        <span className="font-black text-slate-700 flex items-center gap-1">
                          {recKind === 'bank' ? (
                            <><Building2 className="w-3.5 h-3.5 text-emerald-700" /> ব্যাংক রিসিভ তথ্য</>
                          ) : recKind === 'main_balance' ? (
                            <><Wallet className="w-3.5 h-3.5 text-teal-700" /> মেইন ব্যালেন্সে জমা হবে</>
                          ) : (
                            <><Smartphone className="w-3.5 h-3.5 text-pink-600" /> {rMeta.label} রিসিভ তথ্য</>
                          )}
                        </span>
                        <span className="font-mono font-black text-emerald-700">
                          ৳{formatCleanAmount(ord.receiveAmountFromAdmin)}
                        </span>
                      </div>

                      {recKind === 'main_balance' ? (
                        <p className="text-[10.5px] font-bold text-teal-800">
                          {ord.creditedToMainBalance
                            ? '✅ সদস্যের BNB মেইন ব্যালেন্সে টাকা যোগ করা হয়েছে।'
                            : 'অর্ডার সম্পন্ন করলে সদস্যের BNB মেইন ব্যালেন্সে স্বয়ংক্রিয়ভাবে টাকা যোগ হবে।'}
                        </p>
                      ) : recKind === 'bank' ? (
                        <>
                          <div className="flex justify-between gap-2">
                            <span className="text-slate-500 font-bold">হোল্ডারের নাম:</span>
                            <span className="font-black text-slate-900 text-right">{ord.accountHolderName}</span>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-slate-500 font-bold">ব্যাংকের নাম:</span>
                            <span className="font-black text-slate-900 text-right">{ord.bankName}</span>
                          </div>
                          <div className="flex justify-between items-center gap-2">
                            <span className="text-slate-500 font-bold">অ্যাকাউন্ট নম্বর:</span>
                            <button
                              type="button"
                              onClick={() => copyText(ord.accountNumber || '', `acc-${ord.id}`)}
                              className="inline-flex items-center gap-1 font-mono font-black text-slate-900 cursor-pointer"
                            >
                              <span>{ord.accountNumber}</span>
                              {copiedKey === `acc-${ord.id}` ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3 text-slate-400" />}
                            </button>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-slate-500 font-bold">ব্রাঞ্চ:</span>
                            <span className="font-bold text-slate-800 text-right">{ord.branchAddress}</span>
                          </div>
                          <div className="flex justify-between items-center gap-2">
                            <span className="text-slate-500 font-bold">রাউটিং নম্বর:</span>
                            <button
                              type="button"
                              onClick={() => copyText(ord.routingNumber || '', `rt-${ord.id}`)}
                              className="inline-flex items-center gap-1 font-mono font-black text-slate-900 cursor-pointer"
                            >
                              <span>{ord.routingNumber}</span>
                              {copiedKey === `rt-${ord.id}` ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3 text-slate-400" />}
                            </button>
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="flex justify-between gap-2">
                            <span className="text-slate-500 font-bold">হোল্ডারের নাম:</span>
                            <span className="font-black text-slate-900 text-right">{ord.accountHolderName}</span>
                          </div>
                          <div className="flex justify-between items-center gap-2">
                            <span className="text-slate-500 font-bold">রিসিভ নম্বর:</span>
                            <button
                              type="button"
                              onClick={() => copyText(ord.mfsReceiveNumber || '', `mfs-${ord.id}`)}
                              className="inline-flex items-center gap-1 font-mono font-black text-slate-900 cursor-pointer"
                            >
                              <span>{ord.mfsReceiveNumber}</span>
                              {copiedKey === `mfs-${ord.id}` ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3 text-slate-400" />}
                            </button>
                          </div>
                          <div className="flex justify-between gap-2">
                            <span className="text-slate-500 font-bold">অ্যাকাউন্ট টাইপ:</span>
                            <span className="font-black text-indigo-700">{formatAccountTypeBn(ord.mfsAccountType)}</span>
                          </div>
                        </>
                      )}

                      <div className="border-t border-slate-200 pt-1.5 mt-1 space-y-1">
                        {ord.paymentMode === 'main_balance' || ord.balanceDeducted ? (
                          <div className="flex justify-between gap-2">
                            <span className="text-slate-500 font-bold">পেমেন্ট মাধ্যম:</span>
                            <span className="font-black text-teal-700">BNB মেইন ব্যালেন্স (কর্তনকৃত)</span>
                          </div>
                        ) : (
                          <>
                            <div className="flex justify-between gap-2">
                              <span className="text-slate-500 font-bold">প্রেরক নম্বর ({pMeta.label}):</span>
                              <span className="font-mono font-black text-slate-900">{ord.senderNumber}</span>
                            </div>
                            {ord.senderName && (
                              <div className="flex justify-between gap-2">
                                <span className="text-slate-500 font-bold">প্রেরকের নাম:</span>
                                <span className="font-bold text-slate-800">{ord.senderName}</span>
                              </div>
                            )}
                            {ord.trxId && (
                              <div className="flex justify-between gap-2">
                                <span className="text-slate-500 font-bold">TrxID:</span>
                                <span className="font-mono font-black text-indigo-700">{ord.trxId}</span>
                              </div>
                            )}
                          </>
                        )}
                        {ord.customerNote && (
                          <p className="text-[10.5px] font-bold text-slate-600 pt-0.5">
                            নোট: {ord.customerNote}
                          </p>
                        )}
                      </div>
                    </div>

                    {ord.adminNote && (
                      <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5 text-[10.5px] font-bold text-emerald-900">
                        অ্যাডমিন নোট: {ord.adminNote}
                      </div>
                    )}

                    {isAdmin && ord.status === 'pending' && (
                      <div className="space-y-2 pt-1 border-t border-slate-100">
                        <input
                          type="text"
                          placeholder="অ্যাডমিন নোট / TrxID / বাতিলের কারণ (ঐচ্ছিক)"
                          value={adminActionNotes[ord.id] || ''}
                          onChange={(e) =>
                            setAdminActionNotes((prev) => ({ ...prev, [ord.id]: e.target.value }))
                          }
                          className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-[11px] font-bold"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={processingOrderId === ord.id}
                            onClick={() => handleAdminOrderAction(ord, 'completed')}
                            className="py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-[11px] rounded-xl cursor-pointer disabled:opacity-60"
                          >
                            সম্পন্ন করুন
                          </button>
                          <button
                            type="button"
                            disabled={processingOrderId === ord.id}
                            onClick={() => handleAdminOrderAction(ord, 'rejected')}
                            className="py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-black text-[11px] rounded-xl cursor-pointer disabled:opacity-60"
                          >
                            বাতিল করুন
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <>
            {/* Method Filter Chips */}
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-emerald-100/90 uppercase tracking-wider font-mono px-0.5">
                পেমেন্ট মাধ্যম ক্যাটাগরি
              </h3>
              <div className="flex gap-2 pb-1 overflow-x-auto">
                <button
                  type="button"
                  onClick={() => setSelectedMethod('all')}
                  className={`px-3.5 py-1.5 text-xs font-black rounded-xl transition-all cursor-pointer whitespace-nowrap shrink-0 border ${
                    selectedMethod === 'all'
                      ? 'bg-gradient-to-r from-indigo-600 to-indigo-700 text-white border-indigo-400 ring-2 ring-indigo-400/40'
                      : 'bg-white text-slate-600 border-slate-200 hover:text-slate-900'
                  }`}
                >
                  সব মাধ্যম
                </button>
                {METHODS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMethod(m.id)}
                    className={`px-3.5 py-1.5 text-xs font-black rounded-xl transition-all cursor-pointer whitespace-nowrap shrink-0 border ${
                      selectedMethod === m.id
                        ? 'bg-gradient-to-r from-indigo-600 to-indigo-700 text-white border-indigo-400 ring-2 ring-indigo-400/40'
                        : 'bg-white text-slate-600 border-slate-200 hover:text-slate-900'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Search Input */}
            <div className="relative">
              <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                <Search className="w-4 h-4" />
              </span>
              <input
                type="text"
                placeholder="বিকাশ, ব্যাংক, নগদ, মেইন ব্যালেন্স বা পরিমাণ খুঁজুন..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="block w-full pl-9 pr-4 py-2.5 bg-white border border-slate-200 rounded-2xl text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 text-xs font-bold shadow-xs"
              />
            </div>

            {/* List Header */}
            <div className="flex justify-between items-center px-0.5">
              <h3 className="text-xs font-bold text-emerald-100 uppercase tracking-wider font-mono">
                আজকের মানি এক্সচেঞ্জ অফার লিস্ট
              </h3>
              <span className="text-[9.5px] bg-white text-rose-600 border border-rose-100 font-black px-2 py-0.5 rounded-full">
                LIVE OFFERS
              </span>
            </div>

            {/* Clean Offer Cards */}
            <div className="space-y-2.5">
              {loading ? (
                <div className="bg-white rounded-3xl p-8 text-center text-xs font-bold text-slate-500 shadow-xs">
                  অফার তালিকা লোড হচ্ছে...
                </div>
              ) : errorMsg ? (
                <div className="bg-rose-50 border border-rose-200 rounded-3xl p-6 text-center text-xs font-bold text-rose-700">
                  {errorMsg}
                </div>
              ) : filteredOffers.length === 0 ? (
                <div className="text-center py-10 bg-white rounded-3xl border border-slate-200 p-6 space-y-3 shadow-xs">
                  <p className="text-xs font-bold text-slate-500">
                    {isAdmin
                      ? 'এই ক্যাটাগরিতে এখনো কোনো অফার পোস্ট করা হয়নি।'
                      : 'বর্তমানে এই ক্যাটাগরিতে কোনো সক্রিয় এক্সচেঞ্জ অফার নেই।'}
                  </p>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={openCreateOfferModal}
                      className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-black rounded-xl cursor-pointer transition shadow-sm"
                    >
                      + প্রথম অফার পোস্ট করুন
                    </button>
                  )}
                </div>
              ) : (
                filteredOffers.map((off) => {
                  const gMeta = getMethodMeta(off.giveMethod);
                  const rMeta = getMethodMeta(off.receiveMethod);
                  const diffInfo = formatDiffLabel(Number(off.giveAmount), Number(off.receiveAmount));
                  const statusMeta = getOfferStatusBadge(off.status);
                  const formattedTime = safeFormatDate(off.createdAt);

                  return (
                    <div
                      key={off.id}
                      className="bg-white border border-slate-150 p-3.5 rounded-3xl shadow-sm space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                          <span className={`text-[9px] font-black px-2 py-0.5 rounded-md uppercase tracking-wide shrink-0 ${gMeta.badgeClass}`}>
                            দিব: {gMeta.label}
                          </span>
                          <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                          <span className={`text-[9px] font-black px-2 py-0.5 rounded-md uppercase tracking-wide shrink-0 ${rMeta.badgeClass}`}>
                            নিব: {rMeta.label}
                          </span>
                          <span
                            className={`text-[8.5px] font-black px-1.5 py-0.5 rounded-md border shrink-0 ${
                              diffInfo.tone === 'extra'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : diffInfo.tone === 'discount'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                            }`}
                          >
                            {diffInfo.text}
                          </span>
                          {off.allowMainBalancePay && !isMainBalanceMethod(off.receiveMethod) && (
                            <span className="text-[8.5px] font-black px-1.5 py-0.5 rounded-md bg-teal-50 text-teal-800 border border-teal-200 shrink-0">
                              মেইন ব্যালেন্স চালু
                            </span>
                          )}
                          {isAdmin && off.status && off.status !== 'active' && (
                            <span className={`text-[8.5px] font-black px-1.5 py-0.5 rounded-md border shrink-0 ${statusMeta.cls}`}>
                              {statusMeta.label}
                            </span>
                          )}
                        </div>
                        {formattedTime && (
                          <span className="text-[9px] font-mono text-slate-400 whitespace-nowrap shrink-0 flex items-center gap-0.5">
                            <Clock className="w-2.5 h-2.5" />
                            {formattedTime}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-3">
                        <div className="flex-1 min-w-0 space-y-1">
                          <h4 className="text-xs font-black text-slate-900 leading-snug">
                            {off.title ||
                              buildDefaultTitle(
                                off.giveMethod,
                                off.giveAmount,
                                off.receiveMethod,
                                off.receiveAmount
                              )}
                          </h4>
                          {off.note && (
                            <p className="text-[10.5px] font-semibold text-slate-500 line-clamp-2 leading-snug">
                              {off.note}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          <div className="text-right leading-tight">
                            <span className="text-[9px] text-slate-500 font-bold block">
                              দিব: <strong className="font-mono text-slate-800">৳{formatCleanAmount(off.giveAmount)}</strong>
                            </span>
                            <span className="text-[9.5px] text-emerald-700 font-bold block mt-0.5">
                              নিব: <strong className="font-mono text-sm font-black text-emerald-600">৳{formatCleanAmount(off.receiveAmount)}</strong>
                            </span>
                          </div>

                          {isAdmin ? (
                            <button
                              type="button"
                              onClick={() => setManageOffer(off)}
                              className="py-2 px-3 bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-700 hover:to-indigo-800 text-white font-extrabold rounded-xl text-[10.5px] transition cursor-pointer shadow-sm active:scale-95 whitespace-nowrap"
                            >
                              ম্যানেজ
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openBuyModal(off)}
                              className="py-2 px-3.5 bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-700 hover:to-indigo-800 text-white font-extrabold rounded-xl text-[10.5px] transition cursor-pointer shadow-sm active:scale-95 whitespace-nowrap"
                            >
                              ক্রয় করুন
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}
      </div>

      {/* ===================================================================== */}
      {/* FULL-SCREEN CUSTOMER ORDER FORM                                       */}
      {/* ===================================================================== */}
      <AnimatePresence>
        {buyOffer && (() => {
          const receiveKind = getMethodKind(buyOffer.giveMethod);
          const adminRecKind = getMethodKind(buyOffer.receiveMethod);
          const gMeta = getMethodMeta(buyOffer.giveMethod);
          const rMeta = getMethodMeta(buyOffer.receiveMethod);
          const diffInfo = formatDiffLabel(Number(buyOffer.giveAmount), Number(buyOffer.receiveAmount));
          const canSwitchPayMode = adminRecKind !== 'main_balance' && Boolean(buyOffer.allowMainBalancePay);
          const payingWithMainBalance =
            adminRecKind === 'main_balance' || (canSwitchPayMode && chosenPayMode === 'main_balance');
          const hasStructuredAdminMfs = Boolean(buyOffer.adminPayNumber);
          const hasStructuredAdminBank = Boolean(buyOffer.adminPayBankName || buyOffer.adminPayAccountNumber);

          return (
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 260 }}
              className="fixed inset-0 z-[75] bg-slate-50 flex flex-col"
            >
              {/* Safe Top Bar */}
              <div className="h-9 shrink-0 bg-[#004a2c] w-full" />

              {/* Full-Screen Header */}
              <div className="bg-gradient-to-r from-indigo-800 via-violet-800 to-purple-900 text-white px-4 py-3.5 flex items-center justify-between gap-2 shrink-0 shadow-md">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setBuyOffer(null)}
                    className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer shrink-0"
                    aria-label="Close"
                  >
                    <X className="w-4.5 h-4.5 text-white" />
                  </button>
                  <div className="min-w-0">
                    <h3 className="text-sm font-black truncate">মানি এক্সচেঞ্জ অর্ডার ফর্ম</h3>
                    <p className="text-[10px] text-indigo-200 font-bold truncate">
                      {gMeta.label} পাবেন ⇄ {payingWithMainBalance ? 'মেইন ব্যালেন্স' : rMeta.label} পাঠাবেন
                    </p>
                  </div>
                </div>
                <div className="px-2.5 py-1 bg-white/15 border border-white/20 rounded-full text-[10.5px] font-black font-mono shrink-0">
                  মেইন: ৳{formatCleanAmount(getEffectiveBalance(user))}
                </div>
              </div>

              {/* Scrollable Full-Screen Form Body */}
              <form
                id="money-exchange-buy-form"
                onSubmit={handleSubmitOrder}
                className="flex-1 overflow-y-auto px-4 py-4 space-y-4 text-xs"
              >
                {/* Locked Auto-Filled Offer Summary */}
                <div className="bg-white border border-slate-200 rounded-3xl p-4 shadow-xs space-y-3">
                  <div className="grid grid-cols-3 items-center gap-2 text-center">
                    <div>
                      <span className={`inline-block text-[9.5px] font-black px-2.5 py-0.5 rounded-md ${gMeta.badgeClass}`}>
                        {gMeta.label}
                      </span>
                      <span className="block text-[10px] font-bold text-slate-500 mt-1">আপনি পাবেন</span>
                      <span className="block text-base font-black font-mono text-emerald-600">
                        ৳{formatCleanAmount(buyOffer.giveAmount)}
                      </span>
                    </div>
                    <div className="flex flex-col items-center gap-1">
                      <ArrowRight className="w-5 h-5 text-indigo-600" />
                      <span
                        className={`text-[8.5px] font-black px-1.5 py-0.5 rounded border ${
                          diffInfo.tone === 'extra'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : diffInfo.tone === 'discount'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {diffInfo.text}
                      </span>
                    </div>
                    <div>
                      <span className={`inline-block text-[9.5px] font-black px-2.5 py-0.5 rounded-md ${payingWithMainBalance ? METHODS[6].badgeClass : rMeta.badgeClass}`}>
                        {payingWithMainBalance ? 'মেইন ব্যালেন্স' : rMeta.label}
                      </span>
                      <span className="block text-[10px] font-bold text-slate-500 mt-1">আপনি পাঠাবেন</span>
                      <span className="block text-base font-black font-mono text-slate-900">
                        ৳{formatCleanAmount(buyOffer.receiveAmount)}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-slate-100">
                    <div>
                      <label className="block text-[10px] font-black text-slate-500 mb-1">পাওয়ার পরিমাণ (অটো)</label>
                      <input
                        type="text"
                        readOnly
                        value={`৳ ${formatCleanAmount(buyOffer.giveAmount)}`}
                        className="w-full p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl font-mono font-black text-emerald-800 cursor-not-allowed"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-black text-slate-500 mb-1">পাঠানোর পরিমাণ (অটো)</label>
                      <input
                        type="text"
                        readOnly
                        value={`৳ ${formatCleanAmount(buyOffer.receiveAmount)}`}
                        className="w-full p-2.5 bg-slate-100 border border-slate-200 rounded-xl font-mono font-black text-slate-800 cursor-not-allowed"
                      />
                    </div>
                  </div>

                  {buyOffer.note && (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 text-[11px] font-bold text-amber-900 leading-relaxed">
                      অফারের নোট: {buyOffer.note}
                    </div>
                  )}
                </div>

                {/* SECTION 1: How Customer Receives Money */}
                {receiveKind === 'main_balance' ? (
                  <div className="bg-teal-50 border border-teal-200 rounded-3xl p-4 space-y-1.5">
                    <div className="flex items-center gap-2 text-xs font-black text-teal-900">
                      <Wallet className="w-4 h-4 text-teal-700" />
                      <span>১) আপনি BNB মেইন ব্যালেন্সে টাকা পাবেন</span>
                    </div>
                    <p className="text-[11px] font-bold text-teal-800 leading-relaxed">
                      এখানে আলাদা কোনো ব্যাংক বা মোবাইল নম্বর লাগবে না। এডমিন অর্ডার সম্পন্ন করার সাথে সাথেই আপনার মেইন ব্যালেন্সে ৳{formatCleanAmount(buyOffer.giveAmount)} যুক্ত হবে।
                    </p>
                  </div>
                ) : receiveKind === 'bank' ? (
                  <div className="bg-white border border-emerald-200 rounded-3xl p-4 space-y-3 shadow-xs">
                    <div className="flex items-center gap-2 text-xs font-black text-emerald-900">
                      <Building2 className="w-4 h-4 text-emerald-700" />
                      <span>১) যে ব্যাংক অ্যাকাউন্টে টাকা নিবেন ({gMeta.label})</span>
                    </div>

                    <div>
                      <label className="block text-[10.5px] font-black text-slate-600 mb-1">ব্যাংকের নাম *</label>
                      <input
                        type="text"
                        placeholder="যেমন: Islami Bank, Dutch-Bangla, BRAC Bank"
                        value={bankName}
                        onChange={(e) => setBankName(e.target.value)}
                        className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[10.5px] font-black text-slate-600 mb-1">অ্যাকাউন্ট হোল্ডারের নাম *</label>
                      <input
                        type="text"
                        placeholder="ব্যাংক অ্যাকাউন্টের পুরো নাম"
                        value={accountHolderName}
                        onChange={(e) => setAccountHolderName(e.target.value)}
                        className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[10.5px] font-black text-slate-600 mb-1">ব্যাংক অ্যাকাউন্ট নম্বর *</label>
                      <input
                        type="text"
                        placeholder="সম্পূর্ণ অ্যাকাউন্ট নম্বর লিখুন"
                        value={accountNumber}
                        onChange={(e) => setAccountNumber(e.target.value)}
                        className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl font-mono font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[10.5px] font-black text-slate-600 mb-1">ব্রাঞ্চের নাম ও ঠিকানা *</label>
                      <input
                        type="text"
                        placeholder="ব্রাঞ্চের নাম ও এলাকা/জেলা"
                        value={branchAddress}
                        onChange={(e) => setBranchAddress(e.target.value)}
                        className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[10.5px] font-black text-slate-600 mb-1">রাউটিং নম্বর *</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        placeholder="ব্যাংক রাউটিং নম্বর"
                        value={routingNumber}
                        onChange={(e) => setRoutingNumber(e.target.value)}
                        className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl font-mono font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="bg-white border border-pink-200 rounded-3xl p-4 space-y-3 shadow-xs">
                    <div className="flex items-center gap-2 text-xs font-black text-slate-900">
                      <Smartphone className="w-4 h-4 text-pink-600" />
                      <span>১) যে {gMeta.label} অ্যাকাউন্টে টাকা নিবেন</span>
                    </div>

                    <div>
                      <label className="block text-[10.5px] font-black text-slate-600 mb-1">
                        {gMeta.label} নম্বর *
                      </label>
                      <input
                        type="tel"
                        placeholder="01XXXXXXXXX"
                        value={mfsReceiveNumber}
                        onChange={(e) => setMfsReceiveNumber(e.target.value)}
                        className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl font-mono font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[10.5px] font-black text-slate-600 mb-1">অ্যাকাউন্ট টাইপ *</label>
                      <div className="grid grid-cols-3 gap-2">
                        {([
                          { id: 'personal', label: 'পার্সোনাল' },
                          { id: 'merchant', label: 'মার্চেন্ট' },
                          { id: 'agent', label: 'এজেন্ট' }
                        ] as const).map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setMfsAccountType(t.id)}
                            className={`py-2.5 rounded-xl text-[11px] font-black border cursor-pointer transition ${
                              mfsAccountType === t.id
                                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                                : 'bg-white text-slate-600 border-slate-200'
                            }`}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10.5px] font-black text-slate-600 mb-1">অ্যাকাউন্ট হোল্ডারের নাম *</label>
                      <input
                        type="text"
                        placeholder="অ্যাকাউন্ট হোল্ডারের পুরো নাম"
                        value={accountHolderName}
                        onChange={(e) => setAccountHolderName(e.target.value)}
                        className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  </div>
                )}

                {/* SECTION 2: How Customer Pays Admin */}
                <div className="bg-white border border-indigo-200 rounded-3xl p-4 space-y-3 shadow-xs">
                  <div className="flex items-center gap-2 text-xs font-black text-indigo-950">
                    <ShieldCheck className="w-4 h-4 text-indigo-600" />
                    <span>২) আপনি যেভাবে টাকা পাঠাবেন (৳{formatCleanAmount(buyOffer.receiveAmount)})</span>
                  </div>

                  {/* Optional payment mode switcher ONLY when Admin gave Main Balance permission */}
                  {canSwitchPayMode && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setChosenPayMode('external');
                          setOrderFormError('');
                        }}
                        className={`py-2.5 px-2 rounded-xl text-[11px] font-black border cursor-pointer transition ${
                          chosenPayMode === 'external'
                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                            : 'bg-slate-50 text-slate-600 border-slate-200'
                        }`}
                      >
                        {rMeta.label} দিয়ে পাঠাব
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setChosenPayMode('main_balance');
                          setOrderFormError('');
                        }}
                        className={`py-2.5 px-2 rounded-xl text-[11px] font-black border cursor-pointer transition ${
                          chosenPayMode === 'main_balance'
                            ? 'bg-teal-700 text-white border-teal-700 shadow-xs'
                            : 'bg-slate-50 text-slate-600 border-slate-200'
                        }`}
                      >
                        মেইন ব্যালেন্স দিয়ে কিনব
                      </button>
                    </div>
                  )}

                  {payingWithMainBalance ? (
                    <div className="bg-teal-50 border border-teal-200 rounded-2xl p-3.5 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-black text-teal-900">
                        <span>আপনার মেইন ব্যালেন্স:</span>
                        <span className="font-mono text-sm">৳{formatCleanAmount(getEffectiveBalance(user))}</span>
                      </div>
                      <p className="text-[10.5px] font-bold text-teal-800 leading-relaxed">
                        অর্ডার কনফার্ম করলে আপনার মেইন ব্যালেন্স থেকে ৳{formatCleanAmount(buyOffer.receiveAmount)} কর্তন হবে। এডমিন অর্ডার বাতিল করলে টাকা স্বয়ংক্রিয়ভাবে ফেরত পাবেন।
                      </p>
                    </div>
                  ) : (
                    <>
                      {/* Admin Destination Details Card */}
                      <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3 space-y-2">
                        <span className="block text-[10px] font-black text-emerald-800 uppercase">
                          এডমিনের {rMeta.label} তথ্য (এখানে ৳{formatCleanAmount(buyOffer.receiveAmount)} পাঠান):
                        </span>

                        {adminRecKind === 'bank' && hasStructuredAdminBank ? (
                          <div className="space-y-1.5 text-[11px]">
                            {buyOffer.adminPayBankName && (
                              <div className="flex justify-between gap-2">
                                <span className="text-emerald-800 font-bold">ব্যাংকের নাম:</span>
                                <span className="font-black text-emerald-950">{buyOffer.adminPayBankName}</span>
                              </div>
                            )}
                            {buyOffer.adminPayName && (
                              <div className="flex justify-between gap-2">
                                <span className="text-emerald-800 font-bold">হোল্ডারের নাম:</span>
                                <span className="font-black text-emerald-950">{buyOffer.adminPayName}</span>
                              </div>
                            )}
                            {buyOffer.adminPayAccountNumber && (
                              <div className="flex justify-between items-center gap-2">
                                <span className="text-emerald-800 font-bold">অ্যাকাউন্ট নম্বর:</span>
                                <button
                                  type="button"
                                  onClick={() => copyText(buyOffer.adminPayAccountNumber || '', 'adm-acc')}
                                  className="inline-flex items-center gap-1 font-mono font-black text-emerald-950 bg-white border border-emerald-300 px-2 py-0.5 rounded-lg cursor-pointer"
                                >
                                  <span>{buyOffer.adminPayAccountNumber}</span>
                                  {copiedKey === 'adm-acc' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                </button>
                              </div>
                            )}
                            {buyOffer.adminPayBranch && (
                              <div className="flex justify-between gap-2">
                                <span className="text-emerald-800 font-bold">ব্রাঞ্চ:</span>
                                <span className="font-bold text-emerald-950 text-right">{buyOffer.adminPayBranch}</span>
                              </div>
                            )}
                            {buyOffer.adminPayRouting && (
                              <div className="flex justify-between items-center gap-2">
                                <span className="text-emerald-800 font-bold">রাউটিং নম্বর:</span>
                                <button
                                  type="button"
                                  onClick={() => copyText(buyOffer.adminPayRouting || '', 'adm-rt')}
                                  className="inline-flex items-center gap-1 font-mono font-black text-emerald-950 bg-white border border-emerald-300 px-2 py-0.5 rounded-lg cursor-pointer"
                                >
                                  <span>{buyOffer.adminPayRouting}</span>
                                  {copiedKey === 'adm-rt' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                </button>
                              </div>
                            )}
                          </div>
                        ) : adminRecKind === 'mfs' && hasStructuredAdminMfs ? (
                          <div className="space-y-1.5 text-[11px]">
                            <div className="flex justify-between items-center gap-2">
                              <span className="text-emerald-800 font-bold">
                                {rMeta.label} নম্বর{buyOffer.adminPayAccountType ? ` (${formatAccountTypeBn(buyOffer.adminPayAccountType)})` : ''}:
                              </span>
                              <button
                                type="button"
                                onClick={() => copyText(buyOffer.adminPayNumber || '', 'adm-mfs')}
                                className="inline-flex items-center gap-1 font-mono font-black text-emerald-950 bg-white border border-emerald-300 px-2.5 py-1 rounded-lg cursor-pointer"
                              >
                                <span>{buyOffer.adminPayNumber}</span>
                                {copiedKey === 'adm-mfs' ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                              </button>
                            </div>
                            {buyOffer.adminPayName && (
                              <div className="flex justify-between gap-2">
                                <span className="text-emerald-800 font-bold">নাম:</span>
                                <span className="font-black text-emerald-950">{buyOffer.adminPayName}</span>
                              </div>
                            )}
                          </div>
                        ) : buyOffer.paymentAccountInfo ? (
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-black font-mono text-emerald-950 text-[11px] break-all">
                              {buyOffer.paymentAccountInfo}
                            </span>
                            <button
                              type="button"
                              onClick={() => copyText(buyOffer.paymentAccountInfo || '', 'adm-legacy')}
                              className="shrink-0 px-2 py-1 bg-white border border-emerald-300 rounded-lg text-[10px] font-black text-emerald-800 flex items-center gap-1 cursor-pointer"
                            >
                              {copiedKey === 'adm-legacy' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                              <span>কপি</span>
                            </button>
                          </div>
                        ) : (
                          <p className="text-[10.5px] font-bold text-emerald-800">
                            অফিশিয়াল {rMeta.label} নম্বরে/অ্যাকাউন্টে ৳{formatCleanAmount(buyOffer.receiveAmount)} পাঠিয়ে নিচের তথ্য পূরণ করুন।
                          </p>
                        )}
                      </div>

                      <div>
                        <label className="block text-[10.5px] font-black text-slate-600 mb-1">
                          প্রেরক নম্বর / অ্যাকাউন্ট ({rMeta.label}) *
                        </label>
                        <input
                          type="text"
                          placeholder="যে নম্বর/অ্যাকাউন্ট থেকে টাকা পাঠিয়েছেন"
                          value={senderNumber}
                          onChange={(e) => setSenderNumber(e.target.value)}
                          className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl font-mono font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                      </div>

                      {adminRecKind === 'bank' && (
                        <div>
                          <label className="block text-[10.5px] font-black text-slate-600 mb-1">
                            প্রেরকের নাম (ঐচ্ছিক)
                          </label>
                          <input
                            type="text"
                            placeholder="যে অ্যাকাউন্ট থেকে পাঠিয়েছেন তার নাম"
                            value={senderName}
                            onChange={(e) => setSenderName(e.target.value)}
                            className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </div>
                      )}

                      <div>
                        <label className="block text-[10.5px] font-black text-slate-600 mb-1">
                          ট্রানজেকশন আইডি / TrxID *
                        </label>
                        <input
                          type="text"
                          placeholder="সঠিক TrxID / রেফারেন্স নম্বর লিখুন"
                          value={trxId}
                          onChange={(e) => setTrxId(e.target.value)}
                          className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                      </div>
                    </>
                  )}

                  <div>
                    <label className="block text-[10.5px] font-black text-slate-600 mb-1">
                      মন্তব্য / নোট (ঐচ্ছিক)
                    </label>
                    <textarea
                      rows={2}
                      placeholder="কোনো বাড়তি তথ্য থাকলে লিখুন..."
                      value={customerNote}
                      onChange={(e) => setCustomerNote(e.target.value)}
                      className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-800 resize-none focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>

                {orderFormError && (
                  <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl text-xs font-black text-rose-700 flex items-start gap-2 leading-relaxed">
                    <AlertCircle className="w-4.5 h-4.5 shrink-0 mt-0.5 text-rose-600" />
                    <span>{orderFormError}</span>
                  </div>
                )}

                <div className="h-4" />
              </form>

              {/* Pinned Bottom Submit Bar */}
              <div className="bg-white border-t border-slate-200 p-4 pb-6 shrink-0 shadow-[0_-4px_20px_rgba(0,0,0,0.06)]">
                <button
                  type="submit"
                  form="money-exchange-buy-form"
                  disabled={orderSubmitting}
                  className="w-full py-3.5 bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-700 hover:to-teal-800 text-white font-black text-sm rounded-2xl shadow-lg cursor-pointer transition disabled:opacity-60"
                >
                  {orderSubmitting ? 'অর্ডার জমা হচ্ছে...' : 'অর্ডার কনফার্ম করুন'}
                </button>
              </div>
            </motion.div>
          );
        })()}
      </AnimatePresence>

      {/* ===================================================================== */}
      {/* FULL-SCREEN ADMIN CREATE / EDIT OFFER FORM                            */}
      {/* ===================================================================== */}
      <AnimatePresence>
        {isAdmin && showAdminFormModal && (
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 28, stiffness: 260 }}
            className="fixed inset-0 z-[75] bg-slate-50 flex flex-col"
          >
            <div className="h-9 shrink-0 bg-[#004a2c] w-full" />

            <div className="bg-gradient-to-r from-indigo-800 to-purple-900 text-white px-4 py-3.5 flex items-center justify-between shrink-0 shadow-md">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setShowAdminFormModal(false);
                    setEditingOffer(null);
                  }}
                  className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4.5 h-4.5 text-white" />
                </button>
                <div>
                  <h3 className="text-sm font-black">
                    {editingOffer ? 'মানি এক্সচেঞ্জ অফার এডিট' : 'নতুন মানি এক্সচেঞ্জ অফার পোস্ট'}
                  </h3>
                  <p className="text-[10px] text-indigo-200 font-bold">
                    শুধু অ্যাডমিন পোস্ট করবে — সদস্যরা শুধু ক্রয় করতে পারবে
                  </p>
                </div>
              </div>
            </div>

            <form
              id="admin-exchange-offer-form"
              onSubmit={handleSaveOffer}
              className="flex-1 overflow-y-auto px-4 py-4 space-y-4 text-xs"
            >
              {/* 1. Give Method + Amount */}
              <div className="bg-white border border-emerald-200 rounded-3xl p-4 space-y-3 shadow-xs">
                <label className="block text-xs font-black text-emerald-900">
                  ১) এডমিন দিবেন / কাস্টমার পাবে (Give)
                </label>
                <div className="flex gap-1.5 flex-wrap">
                  {METHODS.map((m) => (
                    <button
                      key={`give-${m.id}`}
                      type="button"
                      onClick={() => setGiveMethod(m.id)}
                      className={`px-3 py-1.5 rounded-xl text-[10.5px] font-black border cursor-pointer transition ${
                        giveMethod === m.id
                          ? `${m.badgeClass} border-transparent shadow-xs`
                          : 'bg-slate-50 text-slate-600 border-slate-200'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="কত টাকা দিবেন? যেমন: 1000"
                  value={giveAmount}
                  onChange={(e) => setGiveAmount(e.target.value)}
                  required
                  className="w-full p-3 bg-emerald-50/40 border border-emerald-200 rounded-xl font-mono font-black text-sm text-slate-900"
                />
              </div>

              {/* 2. Receive Method + Amount */}
              <div className="bg-white border border-rose-200 rounded-3xl p-4 space-y-3 shadow-xs">
                <label className="block text-xs font-black text-rose-900">
                  ২) এডমিন যেভাবে নিবেন / কাস্টমার পাঠাবে (Receive)
                </label>
                <div className="flex gap-1.5 flex-wrap">
                  {METHODS.map((m) => (
                    <button
                      key={`rec-${m.id}`}
                      type="button"
                      onClick={() => setReceiveMethod(m.id)}
                      className={`px-3 py-1.5 rounded-xl text-[10.5px] font-black border cursor-pointer transition ${
                        receiveMethod === m.id
                          ? `${m.badgeClass} border-transparent shadow-xs`
                          : 'bg-slate-50 text-slate-600 border-slate-200'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="কত টাকা নিবেন? যেমন: 1007"
                  value={receiveAmount}
                  onChange={(e) => setReceiveAmount(e.target.value)}
                  required
                  className="w-full p-3 bg-rose-50/40 border border-rose-200 rounded-xl font-mono font-black text-sm text-slate-900"
                />

                {/* Structured Admin Payment Details matching selected receiveMethod */}
                {adminFormRecKind === 'main_balance' ? (
                  <div className="bg-teal-50 border border-teal-200 rounded-2xl p-3 text-[11px] font-bold text-teal-900">
                    কাস্টমার সরাসরি তার <strong>BNB মেইন ব্যালেন্স</strong> থেকে ৳{receiveAmount || '0'} দিয়ে এই অফারটি কিনতে পারবে।
                  </div>
                ) : adminFormRecKind === 'bank' ? (
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-2.5">
                    <span className="block text-[11px] font-black text-slate-800">
                      এডমিনের ব্যাংক অ্যাকাউন্ট তথ্য (যেখানে কাস্টমার পাঠাবে)
                    </span>
                    <input
                      type="text"
                      placeholder="ব্যাংকের নাম *"
                      value={adminPayBankName}
                      onChange={(e) => setAdminPayBankName(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-bold"
                    />
                    <input
                      type="text"
                      placeholder="অ্যাকাউন্ট হোল্ডারের নাম *"
                      value={adminPayName}
                      onChange={(e) => setAdminPayName(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-bold"
                    />
                    <input
                      type="text"
                      placeholder="ব্যাংক অ্যাকাউন্ট নম্বর *"
                      value={adminPayAccountNumber}
                      onChange={(e) => setAdminPayAccountNumber(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-mono font-black"
                    />
                    <input
                      type="text"
                      placeholder="ব্রাঞ্চের নাম ও ঠিকানা"
                      value={adminPayBranch}
                      onChange={(e) => setAdminPayBranch(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-bold"
                    />
                    <input
                      type="text"
                      placeholder="রাউটিং নম্বর"
                      value={adminPayRouting}
                      onChange={(e) => setAdminPayRouting(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-mono font-black"
                    />
                  </div>
                ) : (
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-2.5">
                    <span className="block text-[11px] font-black text-slate-800">
                      এডমিনের {getMethodMeta(receiveMethod).label} তথ্য (যেখানে কাস্টমার পাঠাবে)
                    </span>
                    <input
                      type="tel"
                      placeholder={`${getMethodMeta(receiveMethod).label} নম্বর *`}
                      value={adminPayNumber}
                      onChange={(e) => setAdminPayNumber(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-mono font-black"
                    />
                    <div className="grid grid-cols-3 gap-1.5">
                      {([
                        { id: 'personal', label: 'পার্সোনাল' },
                        { id: 'merchant', label: 'মার্চেন্ট' },
                        { id: 'agent', label: 'এজেন্ট' }
                      ] as const).map((t) => (
                        <button
                          key={`adm-type-${t.id}`}
                          type="button"
                          onClick={() => setAdminPayAccountType(t.id)}
                          className={`py-2 rounded-xl text-[10.5px] font-black border cursor-pointer ${
                            adminPayAccountType === t.id
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-slate-600 border-slate-200'
                          }`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      placeholder="অ্যাকাউন্ট হোল্ডারের নাম *"
                      value={adminPayName}
                      onChange={(e) => setAdminPayName(e.target.value)}
                      className="w-full p-2.5 bg-white border border-slate-200 rounded-xl font-bold"
                    />
                  </div>
                )}

                {/* Permission toggle to also allow buying with BNB Main Balance */}
                {adminFormRecKind !== 'main_balance' && (
                  <label className="flex items-center justify-between gap-3 bg-teal-50 border border-teal-200 rounded-2xl p-3 cursor-pointer">
                    <span className="text-[11px] font-black text-teal-900">
                      সদস্যরা চাইলে মেইন ব্যালেন্স দিয়েও কিনতে পারবে (পারমিশন)
                    </span>
                    <input
                      type="checkbox"
                      checked={allowMainBalancePay}
                      onChange={(e) => setAllowMainBalancePay(e.target.checked)}
                      className="w-5 h-5 accent-teal-700 shrink-0"
                    />
                  </label>
                )}
              </div>

              {previewDiff && (
                <div className="bg-indigo-50 border border-indigo-200 rounded-2xl p-3 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-black text-indigo-900 truncate">
                    {buildDefaultTitle(giveMethod, previewGiveNum, receiveMethod, previewRecNum)}
                  </span>
                  <span
                    className={`text-[10px] font-black px-2 py-0.5 rounded-md shrink-0 ${
                      previewDiff.tone === 'extra'
                        ? 'bg-rose-600 text-white'
                        : previewDiff.tone === 'discount'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-600 text-white'
                    }`}
                  >
                    {previewDiff.text}
                  </span>
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-3xl p-4 space-y-3 shadow-xs">
                <div>
                  <label className="block text-[10.5px] font-black text-slate-600 mb-1">
                    অফারের শিরোনাম (ঐচ্ছিক — ফাঁকা থাকলে অটো তৈরি হবে)
                  </label>
                  <input
                    type="text"
                    maxLength={180}
                    placeholder="যেমন: ব্যাংকে দিব ১০০০ → বিকাশে নিব ১০০৭ (৭ টাকা বেশি)"
                    value={customTitle}
                    onChange={(e) => setCustomTitle(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-800"
                  />
                </div>

                <div>
                  <label className="block text-[10.5px] font-black text-slate-600 mb-1">
                    বিস্তারিত নোট / শর্ত (ঐচ্ছিক)
                  </label>
                  <textarea
                    rows={2}
                    maxLength={400}
                    placeholder="যেমন: ১০ মিনিটের মধ্যে পাঠানো হবে..."
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-800 resize-none"
                  />
                </div>

                {editingOffer && (
                  <div>
                    <label className="block text-[10.5px] font-black text-slate-600 mb-1">স্ট্যাটাস</label>
                    <select
                      value={statusEdit}
                      onChange={(e) => setStatusEdit(e.target.value as any)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-black text-slate-800"
                    >
                      <option value="active">সক্রিয় (Active)</option>
                      <option value="completed">সম্পন্ন (Completed)</option>
                      <option value="cancelled">বাতিল (Cancelled)</option>
                    </select>
                  </div>
                )}
              </div>
              <div className="h-4" />
            </form>

            <div className="bg-white border-t border-slate-200 p-4 pb-6 shrink-0 shadow-[0_-4px_20px_rgba(0,0,0,0.06)]">
              <button
                type="submit"
                form="admin-exchange-offer-form"
                disabled={submitting}
                className="w-full py-3.5 bg-gradient-to-r from-indigo-600 to-purple-700 hover:from-indigo-700 hover:to-purple-800 text-white font-black text-sm rounded-2xl shadow-lg cursor-pointer transition disabled:opacity-60"
              >
                {submitting ? 'সেভ হচ্ছে...' : editingOffer ? 'আপডেট সেভ করুন' : 'অফার পোস্ট করুন'}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ADMIN MANAGE OFFER MODAL */}
      <AnimatePresence>
        {isAdmin && manageOffer && (() => {
          const gMeta = getMethodMeta(manageOffer.giveMethod);
          const rMeta = getMethodMeta(manageOffer.receiveMethod);
          const diffInfo = formatDiffLabel(Number(manageOffer.giveAmount), Number(manageOffer.receiveAmount));
          const statusMeta = getOfferStatusBadge(manageOffer.status);

          return (
            <div className="fixed inset-0 z-[75] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
              <motion.div
                initial={{ y: '100%' }}
                animate={{ y: 0 }}
                exit={{ y: '100%' }}
                className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl max-h-[88vh] flex flex-col"
              >
                <div className="bg-slate-900 text-white p-4 flex items-center justify-between shrink-0">
                  <div>
                    <h3 className="text-sm font-black">অফার ম্যানেজমেন্ট (Admin)</h3>
                    <span className={`inline-block mt-1 text-[9.5px] font-black px-2 py-0.5 rounded-md border ${statusMeta.cls}`}>
                      {statusMeta.label}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setManageOffer(null)}
                    className="p-1.5 bg-white/15 hover:bg-white/25 rounded-full cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="p-4 space-y-4 text-xs overflow-y-auto">
                  <div className="grid grid-cols-3 items-center gap-2 bg-slate-50 border border-slate-200 rounded-2xl p-3.5 text-center">
                    <div>
                      <span className={`inline-block text-[10px] font-black px-2 py-0.5 rounded-md ${gMeta.badgeClass}`}>
                        {gMeta.label}
                      </span>
                      <span className="block text-[10px] font-bold text-slate-500 mt-1">দিবেন</span>
                      <span className="block text-base font-black font-mono text-slate-900">
                        ৳{formatCleanAmount(manageOffer.giveAmount)}
                      </span>
                    </div>
                    <div className="flex flex-col items-center gap-1">
                      <ArrowRight className="w-5 h-5 text-indigo-600" />
                      <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                        {diffInfo.text}
                      </span>
                    </div>
                    <div>
                      <span className={`inline-block text-[10px] font-black px-2 py-0.5 rounded-md ${rMeta.badgeClass}`}>
                        {rMeta.label}
                      </span>
                      <span className="block text-[10px] font-bold text-slate-500 mt-1">নিবেন</span>
                      <span className="block text-base font-black font-mono text-emerald-600">
                        ৳{formatCleanAmount(manageOffer.receiveAmount)}
                      </span>
                    </div>
                  </div>

                  {manageOffer.paymentAccountInfo && (
                    <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5 text-[11px] font-bold text-emerald-900">
                      পেমেন্ট তথ্য: {manageOffer.paymentAccountInfo}
                    </div>
                  )}

                  {manageOffer.note && (
                    <p className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 text-[11px] font-bold text-amber-900">
                      {manageOffer.note}
                    </p>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => openEditOfferModal(manageOffer)}
                      className="py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-black rounded-xl flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>এডিট করুন</span>
                    </button>
                    <button
                      type="button"
                      disabled={deletingId === manageOffer.id}
                      onClick={() => handleDeleteOffer(manageOffer)}
                      className="py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-black rounded-xl flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{deletingId === manageOffer.id ? 'মুছছে...' : 'ডিলিট করুন'}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    {manageOffer.status !== 'active' && (
                      <button
                        type="button"
                        onClick={() => handleAdminOfferStatus(manageOffer, 'active')}
                        className="py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-black rounded-xl text-[10.5px] cursor-pointer"
                      >
                        সক্রিয় করুন
                      </button>
                    )}
                    {manageOffer.status !== 'completed' && (
                      <button
                        type="button"
                        onClick={() => handleAdminOfferStatus(manageOffer, 'completed')}
                        className="py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 font-black rounded-xl text-[10.5px] cursor-pointer"
                      >
                        সম্পন্ন করুন
                      </button>
                    )}
                    {manageOffer.status !== 'cancelled' && (
                      <button
                        type="button"
                        onClick={() => handleAdminOfferStatus(manageOffer, 'cancelled')}
                        className="py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 font-black rounded-xl text-[10.5px] cursor-pointer"
                      >
                        বাতিল করুন
                      </button>
                    )}
                  </div>
                </div>
              </motion.div>
            </div>
          );
        })()}
      </AnimatePresence>
    </div>
  );
};

export default MoneyExchangeOffersScreen;
