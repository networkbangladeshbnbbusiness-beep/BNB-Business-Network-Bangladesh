import React, { useState, useEffect, useMemo } from 'react';
import { User, Offer, AppConfig, Transaction, getEffectiveBalance } from '../types';
import { db } from '../lib/firebase';
import {
  collection,
  addDoc,
  doc,
  updateDoc,
  setDoc,
  getDocs,
  deleteDoc,
  onSnapshot,
  runTransaction,
  query,
  limit,
  writeBatch
} from 'firebase/firestore';
import UnifiedBackButton from './UnifiedBackButton';
import MoneyExchangeOffersScreen from './MoneyExchangeOffersScreen';
import {
  Zap,
  Search,
  ClipboardList,
  Plus,
  Pencil,
  Trash2,
  X,
  Check,
  Sliders,
  Clock,
  CheckCircle2,
  XCircle,
  RotateCcw,
  BarChart3,
  Calendar,
  Smartphone,
  Headphones,
  PhoneCall,
  Copy,
  Sparkles,
  Megaphone,
  Power,
  Minus,
  Flame,
  RefreshCw,
  Wallet,
  Gift,
  Globe,
  ShieldCheck,
  TrendingUp,
  ChevronRight
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

interface TelecomAdminProps {
  appConfig: AppConfig;
  user: User;
  onClose: () => void;
  users?: User[];
  transactions?: Transaction[];
  handleApproveTransaction?: (tx: Transaction) => Promise<void>;
  handleRejectTransaction?: (txId: string) => Promise<void>;
}

const DEFAULT_SERVICES_CONFIG: Record<string, { title: string; icon: string; subtitle: string; isActive: boolean }> = {
  mobile_recharge: { title: 'মোবাইল রিচার্জ', icon: '📱', subtitle: 'সব সিম রিচার্জ', isActive: true },
  alaap_recharge: { title: 'আলাপ রিচার্জ', icon: '📞', subtitle: 'আলাপ বিটিসিএল', isActive: true },
  brilliant_recharge: { title: 'ব্রিলিয়ান্ট রিচার্জ', icon: '🌐', subtitle: 'ব্রিলিয়ান্ট কানেক্ট', isActive: true },
  money_exchange: { title: 'এডমিন ডিল', icon: '🤝', subtitle: 'এডমিন ডিল ও রেট', isActive: true },
  data_pack: { title: 'ডাটা প্যাক', icon: '🌐', subtitle: 'ইন্টারনেট অফার', isActive: true },
  minute_pack: { title: 'মিনিট প্যাক', icon: '📞', subtitle: 'টকটাইম অফার', isActive: true },
  pack_builder: { title: 'প্যাক বিল্ডার', icon: '🎁', subtitle: 'বান্ডেল অফার', isActive: true },
  money_exchange_offers: { title: 'মানি এক্সচেঞ্জ', icon: '💵', subtitle: 'অফার পোস্ট ও লেনদেন', isActive: true }
};

const DEFAULT_OPERATORS = [
  { id: 'Grameenphone', label: 'GRAMEENPHONE' },
  { id: 'Robi', label: 'ROBI' },
  { id: 'Airtel', label: 'AIRTEL' },
  { id: 'Banglalink', label: 'BANGLALINK' },
  { id: 'Teletalk', label: 'TELETALK' },
  { id: 'Skitto', label: 'SKITTO' },
  { id: 'Brilliant', label: 'BRILLIANT' },
  { id: 'Alaap', label: 'ALAAP' }
];

const DEFAULT_EXCHANGE_RATES = [
  { countryCode: 'MYR', countryName: 'মালয়েশিয়া (MYR)', currencyCode: 'MYR', flagEmoji: '🇲🇾', bdtRate: 28.5, minAmount: 100, maxAmount: 50000, cashback: 5 },
  { countryCode: 'SAR', countryName: 'সৌদি আরব (SAR)', currencyCode: 'SAR', flagEmoji: '🇸🇦', bdtRate: 32.2, minAmount: 100, maxAmount: 50000, cashback: 5 },
  { countryCode: 'AED', countryName: 'ইউএই (AED)', currencyCode: 'AED', flagEmoji: '🇦🇪', bdtRate: 32.8, minAmount: 100, maxAmount: 50000, cashback: 5 },
  { countryCode: 'QAR', countryName: 'কাতার (QAR)', currencyCode: 'QAR', flagEmoji: '🇶🇦', bdtRate: 33.1, minAmount: 100, maxAmount: 50000, cashback: 5 },
  { countryCode: 'KWD', countryName: 'কুয়েত (KWD)', currencyCode: 'KWD', flagEmoji: '🇰🇼', bdtRate: 392.0, minAmount: 10, maxAmount: 5000, cashback: 10 },
  { countryCode: 'OMR', countryName: 'ওমান (OMR)', currencyCode: 'OMR', flagEmoji: '🇴🇲', bdtRate: 312.0, minAmount: 10, maxAmount: 5000, cashback: 10 },
  { countryCode: 'USD', countryName: 'ইউএস ডলার (USD)', currencyCode: 'USD', flagEmoji: '🇺🇸', bdtRate: 120.0, minAmount: 10, maxAmount: 10000, cashback: 5 },
  { countryCode: 'GBP', countryName: 'ইউকে পাউন্ড (GBP)', currencyCode: 'GBP', flagEmoji: '🇬🇧', bdtRate: 152.0, minAmount: 10, maxAmount: 10000, cashback: 5 },
  { countryCode: 'EUR', countryName: 'ইউরো (EUR)', currencyCode: 'EUR', flagEmoji: '🇪🇺', bdtRate: 130.0, minAmount: 10, maxAmount: 10000, cashback: 5 },
  { countryCode: 'SGD', countryName: 'সিঙ্গাপুর (SGD)', currencyCode: 'SGD', flagEmoji: '🇸🇬', bdtRate: 90.0, minAmount: 100, maxAmount: 50000, cashback: 5 }
];

const OPERATOR_BADGE_CLASS = (opRaw: string) => {
  const op = (opRaw || '').toLowerCase();
  if (op === 'robi') return 'bg-red-500 text-white';
  if (op === 'airtel') return 'bg-rose-500 text-white';
  if (op === 'banglalink') return 'bg-orange-500 text-white';
  if (op === 'teletalk') return 'bg-emerald-600 text-white';
  if (op === 'skitto') return 'bg-yellow-400 text-slate-900';
  if (op === 'alaap' || op === 'brilliant') return 'bg-purple-600 text-white';
  return 'bg-blue-500 text-white';
};

export default function TelecomAdmin({
  appConfig: initialAppConfig,
  user,
  onClose,
  users: propUsers,
  transactions: propTransactions,
  handleApproveTransaction,
  handleRejectTransaction
}: TelecomAdminProps) {
  const [appConfig, setAppConfig] = useState<AppConfig>(initialAppConfig);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [localNotices, setLocalNotices] = useState<any[]>([]);
  const [localUsers, setLocalUsers] = useState<User[]>([]);
  const [localTransactions, setLocalTransactions] = useState<Transaction[]>([]);
  const [saving, setSaving] = useState(false);

  // Toast & In-App Confirmation Dialog (Zero window.alert / window.confirm)
  const [toast, setToast] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: string;
    confirmLabel?: string;
    danger?: boolean;
    onConfirm: () => Promise<void> | void;
  } | null>(null);

  const showToast = (text: string, type: 'success' | 'error' | 'info' = 'success') => {
    setToast({ text, type });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3200);
  };

  // User-Panel-Replica Filter States
  const [selectedOperator, setSelectedOperator] = useState<string>('all');
  const [selectedCategory, setSelectedCategory] = useState<'all' | 'internet' | 'minute' | 'bundle'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  // Active Admin Drawer/Modal States
  type ModalType =
    | null
    | 'offer_form'
    | 'bulk_price'
    | 'service_control'
    | 'money_exchange'
    | 'money_exchange_offers'
    | 'helpline'
    | 'operators'
    | 'notices_ticker'
    | 'pending'
    | 'history_balance';

  const [activeModal, setActiveModal] = useState<ModalType>(null);
  const [serviceControlTab, setServiceControlTab] = useState<'rates_rules' | 'cashback' | 'services_icons' | 'slabs'>('rates_rules');
  const [historyModalTab, setHistoryModalTab] = useState<'logs' | 'balance'>('logs');
  const [pendingSubTab, setPendingSubTab] = useState<'all' | 'flexiload' | 'drive' | 'add_money' | 'bill'>('all');
  const [reportFilterMode, setReportFilterMode] = useState<'since_reset' | 'today' | 'all'>('since_reset');
  const [customResetAt, setCustomResetAt] = useState<string>(() => {
    try {
      return localStorage.getItem('telecom_report_reset_at') || '';
    } catch {
      return '';
    }
  });

  // Telecom Settings & Config States
  const [telecomEnabled, setTelecomEnabled] = useState<boolean>(initialAppConfig?.telecomEnabled !== false);
  const [tickerText, setTickerText] = useState<string>(
    initialAppConfig?.telecomTicker ||
      'BNB টেলিকমে স্বাগতম। ইনস্ট্যান্ট ২৫ পয়সা সাশ্রয়ে মিনিট ও ডাটা প্যাক কিনুন ২০০ টাকা পর্যন্ত ক্যাশব্যাক অফারে।'
  );
  const [telecomRules, setTelecomRules] = useState<string>(initialAppConfig?.telecomRules || '');
  const [minRecharge, setMinRecharge] = useState<number>(initialAppConfig?.telecomMinRecharge ?? 10);
  const [maxRecharge, setMaxRecharge] = useState<number>(initialAppConfig?.telecomMaxRecharge ?? 5000);
  const [mobRechargePct, setMobRechargePct] = useState<number>(initialAppConfig?.mobileRechargePercent ?? 2.0);
  const [alaapRechargePct, setAlaapRechargePct] = useState<number>(initialAppConfig?.alaapRechargePercent ?? 1.0);
  const [brilliantRechargePct, setBrilliantRechargePct] = useState<number>(initialAppConfig?.brilliantRechargePercent ?? 1.0);

  const [servicesConfig, setServicesConfig] = useState<Record<string, any>>({
    ...DEFAULT_SERVICES_CONFIG,
    ...(initialAppConfig?.telecomServicesConfig || {})
  });
  const [categoriesList, setCategoriesList] = useState<{ id: string; label: string }[]>(
    initialAppConfig?.telecomCategories?.length ? initialAppConfig.telecomCategories : DEFAULT_OPERATORS
  );

  // Helpline states
  const [helplinePhone, setHelplinePhone] = useState(
    initialAppConfig?.telecomHelplinePhone || initialAppConfig?.supportPhone || '01865911728'
  );
  const [helplineFacebook, setHelplineFacebook] = useState(
    initialAppConfig?.telecomHelplineFacebook || 'https://facebook.com'
  );
  const [helplineNotice, setHelplineNotice] = useState(
    initialAppConfig?.telecomHelplineNotice ||
      'যেকোনো বিষয় জানতে বা সমস্যার সমাধানের জন্য আমাদের হেল্পলাইন ওয়াটসঅ্যাপে মেসেজ অথবা সরাসরি কল করুন।'
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Money exchange states
  const [exchangeEnabled, setExchangeEnabled] = useState(initialAppConfig?.moneyExchangeRatesConfig?.enabled !== false);
  const [exchangeNotice, setExchangeNotice] = useState(
    initialAppConfig?.moneyExchangeRatesConfig?.noticeText ||
      'লাইভ কারেন্সি এক্সচেঞ্জ রেট দিয়ে মুহূর্তেই নিরাপদে রিমিট্যান্স লেনদেন সম্পন্ন করুন।'
  );
  const [exchangeFlatFee, setExchangeFlatFee] = useState<number>(initialAppConfig?.moneyExchangeRatesConfig?.flatFee ?? 0);
  const [exchangeRatesList, setExchangeRatesList] = useState<any[]>(
    initialAppConfig?.moneyExchangeRatesConfig?.rates?.length
      ? initialAppConfig.moneyExchangeRatesConfig.rates
      : DEFAULT_EXCHANGE_RATES
  );

  // Slabs & Operator Cashback states
  const [slabs, setSlabs] = useState<{ amount: number; cashback: number }[]>(
    initialAppConfig?.telecomDefaultSlabs?.length
      ? initialAppConfig.telecomDefaultSlabs
      : [
          { amount: 20, cashback: 0 },
          { amount: 50, cashback: 5 },
          { amount: 100, cashback: 0 },
          { amount: 500, cashback: 0 }
        ]
  );
  const [operatorCashbacks, setOperatorCashbacks] = useState<
    Record<string, { slab1: number; slab2: number; slab3: number; slab4: number }>
  >(initialAppConfig?.telecomOperatorCashbacks || {});

  // Cashback Rules Form States
  const [cbAmountRule, setCbAmountRule] = useState('');
  const [cbCashbackRule, setCbCashbackRule] = useState('');
  const [cbOperatorRule, setCbOperatorRule] = useState('all');
  const [editingCbRuleId, setEditingCbRuleId] = useState<string | null>(null);

  // Operator Form States
  const [newOperatorId, setNewOperatorId] = useState('');
  const [newOperatorLabel, setNewOperatorLabel] = useState('');

  // Notice Form States
  const [newNoticeTitle, setNewNoticeTitle] = useState('');
  const [newNoticeBody, setNewNoticeBody] = useState('');

  // Offer Add / Edit Modal States
  const [editingOffer, setEditingOffer] = useState<Offer | null>(null);
  const [offerTitle, setOfferTitle] = useState('');
  const [offerOperator, setOfferOperator] = useState('Grameenphone');
  const [offerCategory, setOfferCategory] = useState<'internet' | 'minute' | 'bundle'>('internet');
  const [offerValidity, setOfferValidity] = useState('30 দিন');
  const [offerPrice, setOfferPrice] = useState('');
  const [offerRegularPrice, setOfferRegularPrice] = useState('');
  const [offerIsHot, setOfferIsHot] = useState(true);
  const [offerIsActive, setOfferIsActive] = useState(true);
  const [offerNote, setOfferNote] = useState('');

  // Bulk Price Change States
  const [bulkMode, setBulkMode] = useState<'increase' | 'decrease'>('decrease');
  const [bulkType, setBulkType] = useState<'fixed' | 'percent'>('fixed');
  const [bulkValue, setBulkValue] = useState('');
  const [bulkScope, setBulkScope] = useState<'filtered' | 'all'>('filtered');

  // Pending Override Maps
  const [txCommissionMap, setTxCommissionMap] = useState<Record<string, number>>({});
  const [txCashbackMap, setTxCashbackMap] = useState<Record<string, number>>({});

  // History & Balance Adjust States
  const [searchTxQuery, setSearchTxQuery] = useState('');
  const [filterTxStatus, setFilterTxStatus] = useState<'all' | 'pending' | 'success' | 'failed'>('all');
  const [searchMemberQuery, setSearchMemberQuery] = useState('');
  const [adjustTargetUid, setAdjustTargetUid] = useState('');
  const [adjustWalletType, setAdjustWalletType] = useState<'balance' | 'telecomBalance'>('balance');
  const [adjustActionType, setAdjustActionType] = useState<'bonus' | 'deduct'>('bonus');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustReason, setAdjustReason] = useState('');

  // Real-time Firestore Listeners (bounded with limit() for efficiency)
  useEffect(() => {
    const configRef = doc(db, 'system_settings', 'app_config');
    const unsubConfig = onSnapshot(
      configRef,
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as AppConfig;
        setAppConfig(data);
        setTelecomEnabled(data.telecomEnabled !== false);
        if (data.telecomTicker !== undefined) setTickerText(data.telecomTicker);
        if (data.telecomRules !== undefined) setTelecomRules(data.telecomRules);
        if (data.telecomMinRecharge !== undefined) setMinRecharge(data.telecomMinRecharge);
        if (data.telecomMaxRecharge !== undefined) setMaxRecharge(data.telecomMaxRecharge);
        if (data.mobileRechargePercent !== undefined) setMobRechargePct(data.mobileRechargePercent);
        if (data.alaapRechargePercent !== undefined) setAlaapRechargePct(data.alaapRechargePercent);
        if (data.brilliantRechargePercent !== undefined) setBrilliantRechargePct(data.brilliantRechargePercent);
        if (data.telecomServicesConfig) {
          setServicesConfig({ ...DEFAULT_SERVICES_CONFIG, ...data.telecomServicesConfig });
        }
        if (data.telecomCategories?.length) {
          setCategoriesList(data.telecomCategories);
        }
        if (data.telecomHelplinePhone !== undefined) setHelplinePhone(data.telecomHelplinePhone);
        if (data.telecomHelplineFacebook !== undefined) setHelplineFacebook(data.telecomHelplineFacebook);
        if (data.telecomHelplineNotice !== undefined) setHelplineNotice(data.telecomHelplineNotice);
        if (data.moneyExchangeRatesConfig) {
          setExchangeEnabled(data.moneyExchangeRatesConfig.enabled !== false);
          if (data.moneyExchangeRatesConfig.noticeText !== undefined) {
            setExchangeNotice(data.moneyExchangeRatesConfig.noticeText);
          }
          if (data.moneyExchangeRatesConfig.flatFee !== undefined) {
            setExchangeFlatFee(data.moneyExchangeRatesConfig.flatFee);
          }
          if (data.moneyExchangeRatesConfig.rates?.length) {
            setExchangeRatesList(data.moneyExchangeRatesConfig.rates);
          }
        }
        if (data.telecomDefaultSlabs?.length) {
          setSlabs(data.telecomDefaultSlabs);
        }
        if (data.telecomOperatorCashbacks) {
          setOperatorCashbacks(data.telecomOperatorCashbacks);
        }
      },
      (err) => console.error('Telecom config listener error:', err)
    );

    const unsubOffers = onSnapshot(
      query(collection(db, 'offers'), limit(300)),
      (snap) => {
        const list: Offer[] = [];
        snap.forEach((d) => {
          const data = d.data();
          list.push({ ...data, id: data.id || d.id, docId: d.id } as Offer);
        });
        list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setOffers(list);
      },
      (err) => console.error('Telecom offers listener error:', err)
    );

    const unsubNotices = onSnapshot(
      query(collection(db, 'notices'), limit(100)),
      (snap) => {
        const list: any[] = [];
        snap.forEach((d) => {
          const data = d.data();
          if (data.section === 'telecom') {
            list.push({ ...data, docId: d.id, id: data.id || d.id });
          }
        });
        list.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setLocalNotices(list);
      },
      (err) => console.error('Telecom notices listener error:', err)
    );

    const unsubTx = onSnapshot(
      query(collection(db, 'transactions'), limit(400)),
      (snap) => {
        const txList: Transaction[] = [];
        snap.forEach((d) => {
          txList.push({ id: d.id, docId: d.id, ...d.data() } as Transaction);
        });
        txList.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        setLocalTransactions(txList);
      },
      (err) => console.error('Telecom tx listener error:', err)
    );

    if (!propUsers) {
      getDocs(query(collection(db, 'users'), limit(300)))
        .then((snap) => {
          const list: User[] = [];
          snap.forEach((d) => list.push({ uid: d.id, ...d.data() } as User));
          list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
          setLocalUsers(list);
        })
        .catch((err) => console.error('Telecom users load error:', err));
    }

    return () => {
      unsubConfig();
      unsubOffers();
      unsubNotices();
      unsubTx();
    };
  }, [propUsers]);

  // Derived Collections
  const activeUsers = propUsers && propUsers.length > 0 ? propUsers : localUsers;
  const activeTransactions = useMemo(() => {
    if (propTransactions && propTransactions.length > localTransactions.length) {
      return propTransactions;
    }
    return localTransactions.length > 0 ? localTransactions : propTransactions || [];
  }, [propTransactions, localTransactions]);

  const operatorList = useMemo(() => {
    const source = categoriesList.length > 0 ? categoriesList : DEFAULT_OPERATORS;
    return [
      { id: 'all', label: 'সব অপারেটর' },
      ...source.map((c) => ({ id: c.id, label: c.label }))
    ];
  }, [categoriesList]);

  const categoryTabList = [
    { id: 'all', name: 'সকল অফার' },
    { id: 'internet', name: 'ডাটা প্যাক' },
    { id: 'minute', name: 'মিনিট প্যাক' },
    { id: 'bundle', name: 'বান্ডেল অফার' }
  ] as const;

  const filteredOffers = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return offers.filter((off) => {
      const isActive = off.isActive !== false;
      if (statusFilter === 'active' && !isActive) return false;
      if (statusFilter === 'inactive' && isActive) return false;
      const matchesOp = selectedOperator === 'all' || (off.operator || '').toLowerCase() === selectedOperator.toLowerCase();
      const matchesCat = selectedCategory === 'all' || off.category === selectedCategory;
      if (!matchesOp || !matchesCat) return false;
      if (!q) return true;
      return (
        (off.title || '').toLowerCase().includes(q) ||
        (off.operator || '').toLowerCase().includes(q) ||
        (off.validity || '').toLowerCase().includes(q)
      );
    });
  }, [offers, selectedOperator, selectedCategory, searchQuery, statusFilter]);

  const activeOffersCount = useMemo(() => offers.filter((o) => o.isActive !== false).length, [offers]);
  const inactiveOffersCount = offers.length - activeOffersCount;

  // Pending & Report Analytics
  const isDriveOfferTx = (t: Transaction) => {
    const desc = (t.description || '').toLowerCase();
    return (
      desc.includes('প্যাক') ||
      desc.includes('gb') ||
      desc.includes('মিনিট') ||
      desc.includes('অফার') ||
      desc.includes('ড্রাইভ') ||
      desc.includes('প্যাকেজ') ||
      desc.includes('ইন্টারনেট') ||
      desc.includes('mb') ||
      desc.includes('min')
    );
  };

  const allTelecomPending = useMemo(
    () =>
      activeTransactions.filter(
        (t) =>
          t.status === 'pending' &&
          (t.type === 'telecom_recharge' ||
            (t.type as string) === 'bill_pay' ||
            (t.type === 'deposit' &&
              ((t.description || '').includes('টেলিকম') || (t.typeLabel || '').includes('টেলিকম'))))
      ),
    [activeTransactions]
  );

  const pendingFlexiRequests = useMemo(
    () => allTelecomPending.filter((t) => t.type === 'telecom_recharge' && !isDriveOfferTx(t)),
    [allTelecomPending]
  );
  const pendingDriveRequests = useMemo(
    () => allTelecomPending.filter((t) => t.type === 'telecom_recharge' && isDriveOfferTx(t)),
    [allTelecomPending]
  );
  const pendingAddMoneyRequests = useMemo(
    () =>
      allTelecomPending.filter(
        (t) => t.type === 'deposit' || (t.typeLabel || '').includes('টেলিকম') || (t.description || '').includes('টেলিকম')
      ),
    [allTelecomPending]
  );
  const pendingBillRequests = useMemo(
    () => allTelecomPending.filter((t) => (t.type as string) === 'bill_pay' || t.type === 'utility'),
    [allTelecomPending]
  );

  const pendingRequests =
    pendingSubTab === 'flexiload'
      ? pendingFlexiRequests
      : pendingSubTab === 'drive'
      ? pendingDriveRequests
      : pendingSubTab === 'add_money'
      ? pendingAddMoneyRequests
      : pendingSubTab === 'bill'
      ? pendingBillRequests
      : allTelecomPending;

  const resetTimeStr =
    customResetAt ||
    appConfig?.telecomReportResetAt ||
    (typeof window !== 'undefined' ? localStorage.getItem('telecom_report_reset_at') || '' : '');

  const telecomReportTxs = useMemo(() => {
    const raw = activeTransactions.filter(
      (t) =>
        t.type === 'telecom_recharge' ||
        (t.type as string) === 'bill_pay' ||
        (t.description || '').includes('রিচার্জ') ||
        (t.description || '').includes('ড্রাইভ') ||
        (t.description || '').includes('অফার')
    );
    return raw.filter((t) => {
      if (!t.createdAt) return false;
      const txTime = new Date(t.createdAt).getTime();
      if (reportFilterMode === 'today') {
        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);
        return txTime >= todayStart.getTime();
      }
      if (reportFilterMode === 'since_reset') {
        if (resetTimeStr) {
          const rt = new Date(resetTimeStr).getTime();
          if (!isNaN(rt) && rt > 0) return txTime >= rt;
        }
        return false;
      }
      return true;
    });
  }, [activeTransactions, reportFilterMode, resetTimeStr]);

  const reportSummary = useMemo(() => {
    let successFlexiCount = 0;
    let successFlexiAmt = 0;
    let rejectedFlexiCount = 0;
    let rejectedFlexiAmt = 0;
    let successDriveCount = 0;
    let successDriveAmt = 0;
    let rejectedDriveCount = 0;
    let rejectedDriveAmt = 0;
    const byDate: Record<string, any> = {};

    telecomReportTxs.forEach((t) => {
      const amt = Number(t.amount) || 0;
      const isSucc = t.status === 'success' || t.status === 'approved';
      const isRej = t.status === 'rejected' || t.status === 'cancelled' || t.status === 'failed';
      const drive = isDriveOfferTx(t);

      if (t.type === 'telecom_recharge') {
        if (isSucc) {
          if (drive) {
            successDriveCount++;
            successDriveAmt += amt;
          } else {
            successFlexiCount++;
            successFlexiAmt += amt;
          }
        } else if (isRej) {
          if (drive) {
            rejectedDriveCount++;
            rejectedDriveAmt += amt;
          } else {
            rejectedFlexiCount++;
            rejectedFlexiAmt += amt;
          }
        }
      }

      if (t.createdAt) {
        const d = new Date(t.createdAt);
        if (!isNaN(d.getTime())) {
          const dateStr = d.toISOString().split('T')[0];
          if (!byDate[dateStr]) {
            byDate[dateStr] = {
              dateStr,
              formattedDate: d.toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' }),
              flexiCount: 0,
              flexiAmount: 0,
              driveCount: 0,
              driveAmount: 0,
              rejectedCount: 0,
              rejectedAmount: 0,
              totalSalesAmount: 0
            };
          }
          if (isSucc) {
            if (drive) {
              byDate[dateStr].driveCount++;
              byDate[dateStr].driveAmount += amt;
            } else {
              byDate[dateStr].flexiCount++;
              byDate[dateStr].flexiAmount += amt;
            }
            byDate[dateStr].totalSalesAmount += amt;
          } else if (isRej) {
            byDate[dateStr].rejectedCount++;
            byDate[dateStr].rejectedAmount += amt;
          }
        }
      }
    });

    return {
      successFlexiCount,
      successFlexiAmt,
      rejectedFlexiCount,
      rejectedFlexiAmt,
      successDriveCount,
      successDriveAmt,
      rejectedDriveCount,
      rejectedDriveAmt,
      byDateList: Object.values(byDate).sort((a: any, b: any) => b.dateStr.localeCompare(a.dateStr))
    };
  }, [telecomReportTxs]);

  const telecomLogs = useMemo(
    () =>
      activeTransactions.filter((t) => {
        const isTel =
          t.type === 'telecom_recharge' ||
          (t.type as string) === 'bill_pay' ||
          (t.description || '').includes('রিচার্জ') ||
          (t.typeLabel || '').includes('রিচার্জ');
        if (!isTel) return false;
        if (filterTxStatus !== 'all') {
          if (filterTxStatus === 'success' && t.status !== 'success' && t.status !== 'approved') return false;
          if (filterTxStatus === 'failed' && t.status !== 'failed' && t.status !== 'rejected' && t.status !== 'cancelled') return false;
          if (filterTxStatus === 'pending' && t.status !== 'pending') return false;
        }
        if (searchTxQuery.trim()) {
          const q = searchTxQuery.toLowerCase();
          return (
            (t.userName || '').toLowerCase().includes(q) ||
            (t.memberId || '').toLowerCase().includes(q) ||
            (t.description || '').toLowerCase().includes(q) ||
            (t.id || '').toLowerCase().includes(q) ||
            String(t.amount || '').includes(q)
          );
        }
        return true;
      }),
    [activeTransactions, filterTxStatus, searchTxQuery]
  );

  // Helpers
  const getServiceCfg = (key: string) => {
    const def = DEFAULT_SERVICES_CONFIG[key] || { title: key, icon: '⚡', subtitle: '', isActive: true };
    const custom = servicesConfig?.[key];
    return {
      title: custom?.title || def.title,
      icon: custom?.icon || def.icon,
      subtitle: custom?.subtitle ?? def.subtitle,
      isActive: custom?.isActive !== false
    };
  };

  const renderTileIcon = (iconStr: string, sizeClass = 'w-5 h-5') => {
    if (iconStr.startsWith('http://') || iconStr.startsWith('https://') || iconStr.startsWith('data:')) {
      return <img src={iconStr} alt="" className={`${sizeClass} object-contain rounded-md`} />;
    }
    return <span className="text-base leading-none">{iconStr}</span>;
  };

  const renderQuickIcon = (iconStr: string, bgClass: string) => {
    if (iconStr.startsWith('http://') || iconStr.startsWith('https://') || iconStr.startsWith('data:')) {
      return (
        <div className={`w-8 h-8 rounded-full ${bgClass} flex items-center justify-center overflow-hidden p-1`}>
          <img src={iconStr} alt="" className="w-full h-full object-contain" />
        </div>
      );
    }
    return <div className={`w-8 h-8 rounded-full ${bgClass} flex items-center justify-center text-sm`}>{iconStr}</div>;
  };

  const handleCopy = (text: string, key: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const extractTargetPhone = (tx: any): string => {
    for (const field of [tx.phone, tx.receiverPhone, tx.phoneNumber, tx.mobileNumber, tx.accountNumber]) {
      if (field && String(field).trim() !== '') return String(field).trim();
    }
    const match = (tx.description || '').match(/(?:01[3-9]\d{8})/);
    return match ? match[0] : '';
  };

  const getSuggestedCashback = (amount: number, operator: string) => {
    const rules = appConfig?.rechargeCashbackRules || [];
    const matched = rules.find(
      (r) => Number(r.amount) === amount && (!r.operator || r.operator === 'all' || r.operator.toLowerCase() === operator.toLowerCase())
    );
    if (matched) return Number(matched.cashback) || 0;
    const matchedSlab = slabs.find((s) => Number(s.amount) === amount);
    return matchedSlab ? Number(matchedSlab.cashback) || 0 : 0;
  };

  // --- REAL-TIME FIRESTORE ADMIN ACTIONS ---

  const handleToggleMasterTelecom = async () => {
    const nextVal = !telecomEnabled;
    setTelecomEnabled(nextVal);
    try {
      await setDoc(doc(db, 'system_settings', 'app_config'), { telecomEnabled: nextVal }, { merge: true });
      showToast(nextVal ? 'BNB টেলিকম সার্ভিস চালু করা হয়েছে!' : 'BNB টেলিকম সার্ভিস সাময়িকভাবে বন্ধ করা হয়েছে!', nextVal ? 'success' : 'info');
    } catch (err: any) {
      setTelecomEnabled(!nextVal);
      showToast('আপডেট করতে ব্যর্থ: ' + (err?.message || ''), 'error');
    }
  };

  // Offer CRUD & Quick Controls
  const openAddOfferModal = () => {
    setEditingOffer(null);
    setOfferTitle('');
    setOfferOperator(selectedOperator !== 'all' ? selectedOperator : categoriesList[0]?.id || 'Grameenphone');
    setOfferCategory(selectedCategory !== 'all' ? selectedCategory : 'internet');
    setOfferValidity('30 দিন');
    setOfferPrice('');
    setOfferRegularPrice('');
    setOfferIsHot(true);
    setOfferIsActive(true);
    setOfferNote('');
    setActiveModal('offer_form');
  };

  const openEditOfferModal = (off: Offer) => {
    setEditingOffer(off);
    setOfferTitle(off.title || '');
    setOfferOperator(off.operator || 'Grameenphone');
    setOfferCategory(off.category || 'internet');
    setOfferValidity(off.validity || '30 দিন');
    setOfferPrice(String(off.price ?? ''));
    const regPrice =
      off.regularPrice !== undefined && Number(off.regularPrice) > 0
        ? Number(off.regularPrice)
        : off.commission
        ? Number(off.price) + Number(off.commission)
        : '';
    setOfferRegularPrice(regPrice === '' ? '' : String(regPrice));
    setOfferIsHot(Boolean(off.isHot));
    setOfferIsActive(off.isActive !== false);
    setOfferNote(off.note || '');
    setActiveModal('offer_form');
  };

  const handleSaveOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    const priceNum = Number(offerPrice);
    if (!offerTitle.trim() || !priceNum || priceNum <= 0) {
      showToast('সঠিক অফারের নাম ও দাম লিখুন।', 'error');
      return;
    }
    const regNum = Number(offerRegularPrice) || 0;
    const commNum = regNum > priceNum ? regNum - priceNum : 0;

    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      if (editingOffer) {
        const docKey = editingOffer.docId || editingOffer.id;
        await updateDoc(doc(db, 'offers', docKey), {
          title: offerTitle.trim(),
          operator: offerOperator,
          category: offerCategory,
          validity: offerValidity.trim() || '30 দিন',
          price: priceNum,
          regularPrice: regNum,
          commission: commNum,
          isHot: offerIsHot,
          isActive: offerIsActive,
          note: offerNote.trim(),
          updatedAt: nowIso
        });
        showToast('অফারটি সফলভাবে আপডেট হয়েছে!');
      } else {
        const offerId = `off-${Date.now()}`;
        await setDoc(doc(db, 'offers', offerId), {
          id: offerId,
          title: offerTitle.trim(),
          operator: offerOperator,
          category: offerCategory,
          validity: offerValidity.trim() || '30 দিন',
          price: priceNum,
          regularPrice: regNum,
          commission: commNum,
          isHot: offerIsHot,
          isActive: offerIsActive,
          note: offerNote.trim(),
          createdAt: nowIso,
          updatedAt: nowIso
        });
        showToast('নতুন অফারটি লাইভ যুক্ত করা হয়েছে!');
      }
      setActiveModal(null);
    } catch (err: any) {
      showToast('অফার সেভ করতে ব্যর্থ: ' + (err?.message || ''), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleOfferActive = async (off: Offer) => {
    const nextActive = off.isActive === false;
    const docKey = off.docId || off.id;
    try {
      await updateDoc(doc(db, 'offers', docKey), {
        isActive: nextActive,
        updatedAt: new Date().toISOString()
      });
      showToast(nextActive ? `"${off.title}" চালু করা হয়েছে` : `"${off.title}" বন্ধ করা হয়েছে`, nextActive ? 'success' : 'info');
    } catch (err: any) {
      showToast('স্ট্যাটাস পরিবর্তন ব্যর্থ: ' + (err?.message || ''), 'error');
    }
  };

  const handleToggleOfferHot = async (off: Offer) => {
    const docKey = off.docId || off.id;
    try {
      await updateDoc(doc(db, 'offers', docKey), {
        isHot: !off.isHot,
        updatedAt: new Date().toISOString()
      });
      showToast(!off.isHot ? 'হট ব্যাজ যুক্ত হয়েছে 🔥' : 'হট ব্যাজ সরানো হয়েছে', 'info');
    } catch (err: any) {
      showToast('আপডেট ব্যর্থ: ' + (err?.message || ''), 'error');
    }
  };

  const handleQuickPriceStep = async (off: Offer, delta: number) => {
    const nextPrice = Math.max(1, Math.round(Number(off.price || 0) + delta));
    const docKey = off.docId || off.id;
    const regPrice = Number(off.regularPrice || 0);
    const nextComm = regPrice > nextPrice ? regPrice - nextPrice : 0;
    try {
      await updateDoc(doc(db, 'offers', docKey), {
        price: nextPrice,
        commission: nextComm,
        updatedAt: new Date().toISOString()
      });
      showToast(`দাম ৳${nextPrice} আপডেট হয়েছে`);
    } catch (err: any) {
      showToast('দাম আপডেট ব্যর্থ: ' + (err?.message || ''), 'error');
    }
  };

  const handleDeleteOffer = (off: Offer) => {
    setConfirmState({
      title: 'অফার ডিলিট করবেন?',
      message: `"${off.title}" (${off.operator}) স্থায়ীভাবে মুছে ফেলা হবে। ইউজার অ্যাপ থেকেও এটি সাথে সাথে সরে যাবে।`,
      confirmLabel: 'ডিলিট করুন',
      danger: true,
      onConfirm: async () => {
        try {
          await deleteDoc(doc(db, 'offers', off.docId || off.id));
          showToast('অফারটি মুছে ফেলা হয়েছে!');
        } catch (err: any) {
          showToast('ডিলিট করতে ব্যর্থ: ' + (err?.message || ''), 'error');
        }
      }
    });
  };

  const handleBulkPriceApply = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = Number(bulkValue);
    if (!val || val <= 0) {
      showToast('সঠিক সংখ্যা লিখুন।', 'error');
      return;
    }
    const targets = bulkScope === 'filtered' ? filteredOffers : offers;
    if (targets.length === 0) {
      showToast('কোনো অফার পাওয়া যায়নি।', 'error');
      return;
    }
    setSaving(true);
    try {
      const batch = writeBatch(db);
      const nowIso = new Date().toISOString();
      targets.forEach((off) => {
        const curPrice = Number(off.price || 0);
        const diff = bulkType === 'percent' ? Math.round((curPrice * val) / 100) : val;
        const nextPrice = Math.max(1, bulkMode === 'increase' ? curPrice + diff : curPrice - diff);
        const regPrice = Number(off.regularPrice || 0);
        const nextComm = regPrice > nextPrice ? regPrice - nextPrice : 0;
        batch.update(doc(db, 'offers', off.docId || off.id), {
          price: nextPrice,
          commission: nextComm,
          updatedAt: nowIso
        });
      });
      await batch.commit();
      showToast(`${targets.length}টি অফারের দাম সফলভাবে আপডেট হয়েছে!`);
      setBulkValue('');
      setActiveModal(null);
    } catch (err: any) {
      showToast('বাল্ক আপডেট ব্যর্থ: ' + (err?.message || ''), 'error');
    } finally {
      setSaving(false);
    }
  };

  // Settings & Rules Save Handlers
  const handleSaveRatesAndRules = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSaving(true);
    try {
      await setDoc(
        doc(db, 'system_settings', 'app_config'),
        {
          telecomEnabled,
          mobileRechargePercent: Number(mobRechargePct) || 0,
          alaapRechargePercent: Number(alaapRechargePct) || 0,
          brilliantRechargePercent: Number(brilliantRechargePct) || 0,
          telecomMinRecharge: Math.max(1, Number(minRecharge) || 10),
          telecomMaxRecharge: Math.max(10, Number(maxRecharge) || 5000),
          telecomRules: telecomRules.trim()
        },
        { merge: true }
      );
      showToast('কমিশন হার, লিমিট ও নিয়মাবলী রিয়েল-টাইমে সেভ হয়েছে!');
    } catch (err: any) {
      showToast('সেভ করতে ব্যর্থ: ' + (err?.message || ''), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveServicesConfig = async () => {
    setSaving(true);
    try {
      await setDoc(
        doc(db, 'system_settings', 'app_config'),
        {
          telecomServicesConfig: servicesConfig
        },
        { merge: true }
      );
      showToast('সার্ভিস ও কুইক অ্যাকশন সেটিংস আপডেট হয়েছে!');
    } catch (err: any) {
      showToast('সেভ ব্যর্থ: ' + (err?.message || ''), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveHelpline = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await setDoc(
        doc(db, 'system_settings', 'app_config'),
        {
          telecomHelplinePhone: helplinePhone.trim(),
          telecomHelplineFacebook: helplineFacebook.trim(),
          telecomHelplineNotice: helplineNotice.trim()
        },
        { merge: true }
      );
      showToast('হেল্পলাইন তথ্য সফলভাবে আপডেট হয়েছে!');
    } catch (err: any) {
      showToast('হেল্পলাইন সেভ ব্যর্থ: ' + (err?.message || ''), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveMoneyExchange = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSaving(true);
    try {
      await setDoc(
        doc(db, 'system_settings', 'app_config'),
        {
          moneyExchangeRatesConfig: {
            enabled: exchangeEnabled,
            noticeText: exchangeNotice.trim(),
            flatFee: Number(exchangeFlatFee) || 0,
            rates: exchangeRatesList
          }
        },
        { merge: true }
      );
      showToast('মানি এক্সচেঞ্জ রেট ও সেটিংস আপডেট হয়েছে!');
    } catch (err: any) {
      showToast('মানি এক্সচেঞ্জ সেভ ব্যর্থ: ' + (err?.message || ''), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSlabsAndOpCashback = async () => {
    setSaving(true);
    try {
      await setDoc(
        doc(db, 'system_settings', 'app_config'),
        {
          telecomDefaultSlabs: slabs,
          telecomOperatorCashbacks: operatorCashbacks
        },
        { merge: true }
      );
      showToast('রিচার্জ স্ল্যাব ও অপারেটর ক্যাশব্যাক আপডেট হয়েছে!');
    } catch (err: any) {
      showToast('স্ল্যাব সেভ ব্যর্থ: ' + (err?.message || ''), 'error');
    } finally {
      setSaving(false);
    }
  };

  // Cashback Rules CRUD
  const handleSaveCashbackRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(cbAmountRule);
    const cb = Number(cbCashbackRule);
    if (!amt || amt <= 0 || isNaN(cb) || cb < 0) {
      showToast('সঠিক রিচার্জের পরিমাণ ও ক্যাশব্যাক লিখুন।', 'error');
      return;
    }
    setSaving(true);
    try {
      const currentRules = [...(appConfig?.rechargeCashbackRules || [])];
      if (editingCbRuleId) {
        const idx = currentRules.findIndex((r) => r.id === editingCbRuleId);
        if (idx >= 0) {
          currentRules[idx] = { id: editingCbRuleId, amount: amt, cashback: cb, operator: cbOperatorRule };
        }
      } else {
        currentRules.push({ id: `cb-${Date.now()}`, amount: amt, cashback: cb, operator: cbOperatorRule });
      }
      currentRules.sort((a, b) => Number(a.amount) - Number(b.amount));
      await setDoc(doc(db, 'system_settings', 'app_config'), { rechargeCashbackRules: currentRules }, { merge: true });
      setCbAmountRule('');
      setCbCashbackRule('');
      setCbOperatorRule('all');
      setEditingCbRuleId(null);
      showToast(editingCbRuleId ? 'ক্যাশব্যাক রুল আপডেট হয়েছে!' : 'নতুন ক্যাশব্যাক রুল যুক্ত হয়েছে!');
    } catch (err: any) {
      showToast('রুল সেভ ব্যর্থ: ' + (err?.message || ''), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCashbackRule = async (ruleId?: string, idxFallback?: number) => {
    const currentRules = [...(appConfig?.rechargeCashbackRules || [])];
    const nextRules = currentRules.filter((r, i) => (ruleId ? r.id !== ruleId : i !== idxFallback));
    try {
      await setDoc(doc(db, 'system_settings', 'app_config'), { rechargeCashbackRules: nextRules }, { merge: true });
      showToast('ক্যাশব্যাক রুল মুছে ফেলা হয়েছে!', 'info');
    } catch (err: any) {
      showToast('মুছে ফেলা ব্যর্থ: ' + (err?.message || ''), 'error');
    }
  };

  // Operators CRUD
  const handleAddOperator = async (e: React.FormEvent) => {
    e.preventDefault();
    const idClean = newOperatorId.trim() || newOperatorLabel.trim();
    const labelClean = newOperatorLabel.trim().toUpperCase();
    if (!idClean || !labelClean) {
      showToast('অপারেটরের নাম লিখুন।', 'error');
      return;
    }
    const nextList = [...categoriesList, { id: idClean, label: labelClean }];
    setSaving(true);
    try {
      await setDoc(doc(db, 'system_settings', 'app_config'), { telecomCategories: nextList }, { merge: true });
      setCategoriesList(nextList);
      setNewOperatorId('');
      setNewOperatorLabel('');
      showToast(`"${labelClean}" অপারেটর যুক্ত হয়েছে!`);
    } catch (err: any) {
      showToast('অপারেটর যুক্ত ব্যর্থ: ' + (err?.message || ''), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteOperator = async (opId: string) => {
    const nextList = categoriesList.filter((c) => c.id !== opId);
    try {
      await setDoc(doc(db, 'system_settings', 'app_config'), { telecomCategories: nextList }, { merge: true });
      setCategoriesList(nextList);
      if (selectedOperator === opId) setSelectedOperator('all');
      showToast('অপারেটর সরানো হয়েছে!', 'info');
    } catch (err: any) {
      showToast('অপারেটর ডিলিট ব্যর্থ: ' + (err?.message || ''), 'error');
    }
  };

  // Ticker & Notices CRUD
  const handleSaveTicker = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await setDoc(doc(db, 'system_settings', 'app_config'), { telecomTicker: tickerText.trim() }, { merge: true });
      showToast('স্ক্রলিং ঘোষণা আপডেট হয়েছে!');
    } catch (err: any) {
      showToast('ঘোষণা সেভ ব্যর্থ: ' + (err?.message || ''), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAddNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNoticeTitle.trim() || !newNoticeBody.trim()) {
      showToast('নোটিশের শিরোনাম ও বিবরণ লিখুন।', 'error');
      return;
    }
    setSaving(true);
    try {
      const noticeId = `not-tel-${Date.now()}`;
      await addDoc(collection(db, 'notices'), {
        id: noticeId,
        title: newNoticeTitle.trim(),
        content: newNoticeBody.trim(),
        body: newNoticeBody.trim(),
        section: 'telecom',
        createdAt: new Date().toISOString()
      });
      setNewNoticeTitle('');
      setNewNoticeBody('');
      showToast('টেলিকম নোটিশ লাইভ প্রকাশিত হয়েছে!');
    } catch (err: any) {
      showToast('নোটিশ প্রকাশ ব্যর্থ: ' + (err?.message || ''), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteNotice = (docId: string) => {
    setConfirmState({
      title: 'নোটিশ মুছবেন?',
      message: 'এই টেলিকম নোটিশটি ইউজার অ্যাপ থেকেও সাথে সাথে মুছে যাবে।',
      confirmLabel: 'মুছে ফেলুন',
      danger: true,
      onConfirm: async () => {
        try {
          await deleteDoc(doc(db, 'notices', docId));
          showToast('নোটিশ মুছে ফেলা হয়েছে!', 'info');
        } catch (err: any) {
          showToast('মুছতে ব্যর্থ: ' + (err?.message || ''), 'error');
        }
      }
    });
  };

  // Report Reset / Restore
  const handleResetReportToZero = () => {
    setConfirmState({
      title: 'সেলস রিপোর্ট জিরো (০) করবেন?',
      message: 'এরপর থেকে নতুন লেনদেনগুলো ০ থেকে গণনা করা হবে। আপনি যেকোনো সময় সম্পূর্ণ ইতিহাস রিস্টোর করতে পারবেন।',
      confirmLabel: 'জিরো করুন',
      danger: true,
      onConfirm: async () => {
        const nowIso = new Date().toISOString();
        setCustomResetAt(nowIso);
        try {
          localStorage.setItem('telecom_report_reset_at', nowIso);
        } catch {}
        setReportFilterMode('since_reset');
        await setDoc(doc(db, 'system_settings', 'app_config'), { telecomReportResetAt: nowIso }, { merge: true });
        showToast('সেলস রিপোর্ট জিরো (০) করা হয়েছে!');
      }
    });
  };

  const handleRestoreFullReport = async () => {
    setCustomResetAt('');
    try {
      localStorage.removeItem('telecom_report_reset_at');
    } catch {}
    setReportFilterMode('all');
    await setDoc(doc(db, 'system_settings', 'app_config'), { telecomReportResetAt: '' }, { merge: true });
    showToast('সম্পূর্ণ পূর্বের ইতিহাস রিস্টোর হয়েছে!');
  };

  // Member Wallet Balance Adjust (Atomic + Auto Notification + Transaction Log)
  const handleAdjustBalanceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(adjustAmount);
    if (!adjustTargetUid) {
      showToast('একজন সদস্য নির্বাচন করুন।', 'error');
      return;
    }
    if (!amount || amount <= 0) {
      showToast('সঠিক টাকার পরিমাণ লিখুন।', 'error');
      return;
    }
    if (!adjustReason.trim()) {
      showToast('কারণ বা নোট লিখুন।', 'error');
      return;
    }
    const targetUser = activeUsers.find((u) => u.uid === adjustTargetUid);
    if (!targetUser) {
      showToast('সদস্য খুঁজে পাওয়া যায়নি।', 'error');
      return;
    }
    setSaving(true);
    try {
      let prevBal = 0;
      let nextBal = 0;
      const walletLabel = adjustWalletType === 'balance' ? 'মেইন ওয়ালেট ব্যালেন্স' : 'রিচার্জ ব্যালেন্স';
      const userRef = doc(db, 'users', targetUser.uid);

      await runTransaction(db, async (t) => {
        const snap = await t.get(userRef);
        const uData = snap.exists() ? snap.data() : targetUser;
        prevBal = adjustWalletType === 'balance' ? getEffectiveBalance(uData) : Number(uData.telecomBalance) || 0;
        nextBal = adjustActionType === 'deduct' ? Math.max(0, prevBal - amount) : prevBal + amount;
        if (adjustWalletType === 'balance') {
          t.update(userRef, { balance: nextBal, mainBalance: nextBal });
        } else {
          t.update(userRef, { telecomBalance: nextBal });
        }
      });

      const isDeduct = adjustActionType === 'deduct';
      await addDoc(collection(db, 'transactions'), {
        id: `tx-telecom-adj-${Date.now()}`,
        userId: targetUser.uid,
        userName: targetUser.name,
        memberId: targetUser.memberId || 'N/A',
        type: isDeduct ? 'withdraw' : 'deposit',
        typeLabel: isDeduct ? 'টেলিকম অ্যাডমিন কর্তন' : 'টেলিকম অ্যাডমিন বোনাস',
        amount,
        status: 'success',
        createdAt: new Date().toISOString(),
        paymentMethod: isDeduct ? 'Telecom Admin Debit' : 'Telecom Admin Bonus',
        description: `${isDeduct ? 'অ্যাডমিন কর্তন' : 'অ্যাডমিন বোনাস'}ঃ ${adjustReason.trim()}। পূর্বের ${walletLabel}: ৳${prevBal} | নতুন: ৳${nextBal}।`
      });

      await addDoc(collection(db, 'user_notifications'), {
        userId: targetUser.uid,
        memberId: targetUser.memberId || 'N/A',
        title: isDeduct ? `⚠️ ${walletLabel} কর্তন হয়েছে` : `🎉 ${walletLabel} বোনাস যুক্ত হয়েছে!`,
        body: `প্রিয় ${targetUser.name}, এডমিন প্যানেল থেকে আপনার ${walletLabel}-এ ৳${amount} ${
          isDeduct ? 'কর্তন' : 'যোগ'
        } করা হয়েছে। কারণ: ${adjustReason.trim()}`,
        read: false,
        isPersonal: true,
        category: 'admin_msg',
        notifyType: isDeduct ? 'debit' : 'credit',
        amount,
        createdAt: new Date().toISOString()
      });

      setAdjustAmount('');
      setAdjustReason('');
      setAdjustTargetUid('');
      showToast('সদস্যের ব্যালেন্স আপডেট ও নোটিফিকেশন পাঠানো হয়েছে!');
    } catch (err: any) {
      showToast('ব্যালেন্স আপডেট ব্যর্থ: ' + (err?.message || ''), 'error');
    } finally {
      setSaving(false);
    }
  };

  // Services configs for top 4 purple bar & 4 quick action cards
  const mobCfg = getServiceCfg('mobile_recharge');
  const alaapCfg = getServiceCfg('alaap_recharge');
  const brilliantCfg = getServiceCfg('brilliant_recharge');
  const rawExchangeCfg = getServiceCfg('money_exchange');
  const exchangeCfg = {
    ...rawExchangeCfg,
    title: !rawExchangeCfg.title || rawExchangeCfg.title === 'মানি এক্সচেঞ্জ' ? 'এডমিন ডিল' : rawExchangeCfg.title,
    icon: !rawExchangeCfg.icon || rawExchangeCfg.icon === '💸' ? '🤝' : rawExchangeCfg.icon
  };
  const dataCfg = getServiceCfg('data_pack');
  const minuteCfg = getServiceCfg('minute_pack');
  const builderCfg = getServiceCfg('pack_builder');
  const rawExchangeOffersCfg = getServiceCfg('money_exchange_offers');
  const exchangeOffersCfg = {
    ...rawExchangeOffersCfg,
    title: rawExchangeOffersCfg.title || 'মানি এক্সচেঞ্জ',
    icon: !rawExchangeOffersCfg.icon || rawExchangeOffersCfg.icon === '🔄' ? '💵' : rawExchangeOffersCfg.icon
  };

  const filteredMembers = useMemo(() => {
    const q = searchMemberQuery.toLowerCase().trim();
    if (!q) return activeUsers.slice(0, 30);
    return activeUsers
      .filter(
        (u) =>
          (u.name || '').toLowerCase().includes(q) ||
          (u.phone || '').includes(q) ||
          (u.memberId || '').toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [activeUsers, searchMemberQuery]);

  return (
    <div className="min-h-[88vh] bg-[#0b6623] text-slate-800 font-sans flex flex-col relative rounded-3xl overflow-hidden shadow-xl">
      {/* Floating Toast Notification */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className={`fixed top-4 left-1/2 -translate-x-1/2 z-[120] px-4 py-2.5 rounded-2xl shadow-xl border text-xs font-black flex items-center gap-2 max-w-[92vw] ${
              toast.type === 'error'
                ? 'bg-rose-600 text-white border-rose-400'
                : toast.type === 'info'
                ? 'bg-indigo-700 text-white border-indigo-400'
                : 'bg-emerald-600 text-white border-emerald-400'
            }`}
          >
            <span>{toast.type === 'error' ? '⚠️' : toast.type === 'info' ? 'ℹ️' : '✅'}</span>
            <span>{toast.text}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* EXACT REPLICA GREEN TOP HEADER (User Panel Look + Admin Controls) */}
      <header className="bg-gradient-to-b from-[#0b6623] via-[#005a36] to-[#004d1a] text-white px-3.5 pt-3 pb-2.5 rounded-b-[28px] shadow-sm border-b border-emerald-700/60 relative overflow-hidden z-20 space-y-2.5">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-2 min-w-0">
            <UnifiedBackButton onClick={onClose} variant="dark" title="অ্যাডমিন গ্রিডে ফিরুন" />
            <div className="text-left min-w-0">
              <h1 className="text-xs sm:text-sm font-black flex items-center gap-1 text-white truncate">
                <Zap className="w-3.5 h-3.5 text-amber-300 fill-amber-300 shrink-0" />
                <span>BNB টেলিকম</span>
                <span className="text-[8.5px] bg-amber-400/20 text-amber-200 border border-amber-300/40 px-1.5 py-0.5 rounded-md font-extrabold shrink-0">
                  ADMIN
                </span>
              </h1>
              <p className="text-[8.5px] sm:text-[9.5px] text-emerald-200 font-mono leading-none truncate">
                ID: {user.memberId} • রিয়েল-টাইম কন্ট্রোল
              </p>
            </div>
          </div>

          {/* Grouped Header Admin Actions */}
          <div className="flex items-center gap-1.5 shrink-0">
            {/* Master ON/OFF Switch */}
            <button
              type="button"
              onClick={handleToggleMasterTelecom}
              className={`flex items-center gap-1 px-2 py-1 rounded-full text-[9.5px] font-black border transition active:scale-95 cursor-pointer ${
                telecomEnabled
                  ? 'bg-emerald-500/25 border-emerald-300/40 text-emerald-100'
                  : 'bg-rose-600/90 border-rose-300/50 text-white animate-pulse'
              }`}
              title="টেলিকম সেকশন চালু বা বন্ধ করুন"
            >
              <Power className="w-3 h-3" />
              <span>{telecomEnabled ? 'চালু' : 'বন্ধ'}</span>
            </button>

            {/* Pending Orders Button */}
            <button
              type="button"
              onClick={() => setActiveModal('pending')}
              className="relative flex items-center gap-1 bg-black/25 hover:bg-black/40 border border-white/20 px-2.5 py-1 rounded-full text-[10px] font-black text-white transition active:scale-95 cursor-pointer"
              title="পেন্ডিং রিচার্জ ও ড্রাইভ অর্ডার"
            >
              <Clock className="w-3 h-3 text-amber-300" />
              <span>অর্ডার</span>
              {allTelecomPending.length > 0 && (
                <span className="bg-rose-500 text-white text-[9px] font-mono font-black px-1.5 rounded-full leading-tight">
                  {allTelecomPending.length}
                </span>
              )}
            </button>

            {/* Master Rules & Settings Button */}
            <button
              type="button"
              onClick={() => {
                setServiceControlTab('rates_rules');
                setActiveModal('service_control');
              }}
              className="p-1.5 bg-white/20 hover:bg-white/30 text-white rounded-lg border border-white/20 transition cursor-pointer active:scale-95"
              title="কমিশন, নিয়ম ও সেটিংস"
            >
              <Sliders className="w-3.5 h-3.5 text-white" />
            </button>

            {/* History & Balance Adjust Button (Exact User Panel Position) */}
            <button
              type="button"
              onClick={() => {
                setHistoryModalTab('logs');
                setActiveModal('history_balance');
              }}
              className="p-1.5 bg-white/20 hover:bg-white/30 text-white rounded-lg border border-white/20 transition cursor-pointer active:scale-95"
              title="লেনদেনের হিস্ট্রি ও ব্যালেন্স অ্যাডজাস্ট"
            >
              <ClipboardList className="w-3.5 h-3.5 text-white" />
            </button>
          </div>
        </div>

        {/* Announcement Ticker (ঘোষণা) — Exact Replica + Inline Edit Button */}
        <div className="flex items-center gap-2 overflow-hidden w-full pt-1 px-0.5 relative z-10">
          <div className="bg-white text-[#005a36] text-[10.5px] font-black px-3 py-1 rounded-full shrink-0 shadow-xs flex items-center gap-1">
            <span>ঘোষণা</span>
          </div>
          <div className="flex-grow overflow-hidden relative">
            <motion.div
              animate={{ x: ['100%', '-100%'] }}
              transition={{ repeat: Infinity, duration: 18, ease: 'linear' }}
              className="whitespace-nowrap text-[12px] font-bold text-white leading-none py-0.5 tracking-wide inline-block"
            >
              {tickerText ||
                'BNB টেলিকমে স্বাগতম। ইনস্ট্যান্ট ২৫ পয়সা সাশ্রয়ে মিনিট ও ডাটা প্যাক কিনুন ২০০ টাকা পর্যন্ত ক্যাশব্যাক অফারে।'}
            </motion.div>
          </div>
          <button
            type="button"
            onClick={() => setActiveModal('notices_ticker')}
            className="px-2 py-1 bg-white/20 hover:bg-white/30 text-white rounded-full text-[9.5px] font-black flex items-center gap-1 shrink-0 border border-white/20 cursor-pointer active:scale-95"
            title="ঘোষণা ও নোটিশ এডিট করুন"
          >
            <Pencil className="w-2.5 h-2.5" />
            <span>এডিট</span>
          </button>
        </div>
      </header>

      {/* MAIN STREAM — EXACT REPLICA OF USER PANEL TELECOM SCREEN */}
      <div className="flex-1 overflow-y-auto px-3.5 sm:px-4 py-4 space-y-4 pb-10 max-w-md sm:max-w-lg w-full mx-auto">
        {/* Disabled Master Service Alert Banner (if Admin turned Telecom OFF) */}
        {!telecomEnabled && (
          <div className="bg-rose-600 text-white p-3 rounded-2xl border border-rose-400 shadow-md flex items-center justify-between gap-2 text-xs font-black">
            <span>⚠️ টেলিকম সার্ভিস বর্তমানে ইউজারদের জন্য বন্ধ আছে!</span>
            <button
              type="button"
              onClick={handleToggleMasterTelecom}
              className="px-2.5 py-1 bg-white text-rose-700 rounded-xl text-[10px] font-black cursor-pointer shrink-0"
            >
              চালু করুন
            </button>
          </div>
        )}

        {/* Telecom Notices Block (Exact Purple Style + Inline Admin Controls) */}
        {localNotices.length > 0 && (
          <div className="space-y-2">
            {localNotices.map((n, idx) => (
              <div
                key={`${n.docId || n.id}-${idx}`}
                className="bg-purple-50 border border-purple-200 p-3.5 rounded-2xl text-left relative overflow-hidden shadow-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="w-6 h-6 rounded-full bg-purple-100 flex items-center justify-center text-xs shrink-0 mt-0.5">
                      📢
                    </span>
                    <div className="space-y-0.5 min-w-0">
                      <h4 className="text-xs font-black text-purple-900 leading-snug">{n.title}</h4>
                      <p className="text-[11px] text-purple-800 font-bold leading-normal">{n.content || n.body}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteNotice(n.docId || n.id)}
                    className="p-1.5 text-rose-500 hover:bg-rose-100 rounded-lg transition cursor-pointer shrink-0"
                    title="নোটিশ মুছুন"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* EXACT PURPLE GRADIENT 4-CARD SERVICE BAR */}
        <div className="bg-gradient-to-br from-indigo-700 via-violet-800 to-purple-900 rounded-2xl p-2.5 shadow-xl border border-indigo-500/30 relative overflow-hidden">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(139,92,246,0.25),transparent)] pointer-events-none" />

          <div className="grid grid-cols-4 gap-2 relative z-10">
            {/* 1. Mobile Recharge */}
            <button
              type="button"
              onClick={() => {
                setServiceControlTab('rates_rules');
                setActiveModal('service_control');
              }}
              className={`relative py-2.5 px-1 bg-white hover:bg-slate-50 text-indigo-950 font-black rounded-xl text-[10.5px] transition-all cursor-pointer shadow-md text-center flex flex-col items-center justify-center gap-1 active:scale-95 border border-white/15 ${
                !mobCfg.isActive ? 'opacity-55 grayscale' : ''
              }`}
            >
              <span
                className={`absolute top-1.5 right-1.5 w-2 h-2 rounded-full ${
                  mobCfg.isActive ? 'bg-emerald-500' : 'bg-rose-500'
                }`}
                title={mobCfg.isActive ? 'চালু' : 'বন্ধ'}
              />
              {renderTileIcon(mobCfg.icon)}
              <span className="font-bold tracking-tight text-[10px] line-clamp-1">{mobCfg.title}</span>
            </button>

            {/* 2. Alaap Recharge */}
            <button
              type="button"
              onClick={() => {
                setServiceControlTab('rates_rules');
                setActiveModal('service_control');
              }}
              className={`relative py-2.5 px-1 bg-indigo-500/35 hover:bg-indigo-500/50 border border-indigo-400/20 text-indigo-50 font-black rounded-xl text-[10.5px] transition-all cursor-pointer text-center flex flex-col items-center justify-center gap-1 active:scale-95 ${
                !alaapCfg.isActive ? 'opacity-45' : ''
              }`}
            >
              <span
                className={`absolute top-1.5 right-1.5 w-2 h-2 rounded-full ${
                  alaapCfg.isActive ? 'bg-emerald-400' : 'bg-rose-500'
                }`}
                title={alaapCfg.isActive ? 'চালু' : 'বন্ধ'}
              />
              {renderTileIcon(alaapCfg.icon)}
              <span className="font-bold tracking-tight text-[10px] line-clamp-1">{alaapCfg.title}</span>
            </button>

            {/* 3. Brilliant Recharge */}
            <button
              type="button"
              onClick={() => {
                setServiceControlTab('rates_rules');
                setActiveModal('service_control');
              }}
              className={`relative py-2.5 px-1 bg-indigo-500/35 hover:bg-indigo-500/50 border border-indigo-400/20 text-indigo-50 font-black rounded-xl text-[10.5px] transition-all cursor-pointer text-center flex flex-col items-center justify-center gap-1 active:scale-95 ${
                !brilliantCfg.isActive ? 'opacity-45' : ''
              }`}
            >
              <span
                className={`absolute top-1.5 right-1.5 w-2 h-2 rounded-full ${
                  brilliantCfg.isActive ? 'bg-emerald-400' : 'bg-rose-500'
                }`}
                title={brilliantCfg.isActive ? 'চালু' : 'বন্ধ'}
              />
              {renderTileIcon(brilliantCfg.icon)}
              <span className="font-bold tracking-tight text-[10px] line-clamp-1">{brilliantCfg.title}</span>
            </button>

            {/* 4. Money Exchange */}
            <button
              type="button"
              onClick={() => setActiveModal('money_exchange')}
              className={`relative py-2.5 px-1 bg-indigo-500/35 hover:bg-indigo-500/50 border border-indigo-400/20 text-indigo-50 font-black rounded-xl text-[10.5px] transition-all cursor-pointer text-center flex flex-col items-center justify-center gap-1 active:scale-95 ${
                !exchangeCfg.isActive || !exchangeEnabled ? 'opacity-45' : ''
              }`}
            >
              <span
                className={`absolute top-1.5 right-1.5 w-2 h-2 rounded-full ${
                  exchangeCfg.isActive && exchangeEnabled ? 'bg-emerald-400' : 'bg-rose-500'
                }`}
                title={exchangeCfg.isActive && exchangeEnabled ? 'চালু' : 'বন্ধ'}
              />
              {renderTileIcon(exchangeCfg.icon)}
              <span className="font-bold tracking-tight text-[10px] line-clamp-1">{exchangeCfg.title}</span>
            </button>
          </div>
        </div>

        {/* EXACT QUICK ACTIONS 4-CARD ROW */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between px-0.5">
            <h3 className="text-xs font-bold text-emerald-100/85 uppercase tracking-wider font-mono">কুইক অ্যাকশনস</h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveModal('helpline')}
                className="text-[10px] font-black text-white bg-white/15 hover:bg-white/25 border border-white/20 px-2 py-0.5 rounded-full transition cursor-pointer flex items-center gap-1"
              >
                <Headphones className="w-2.5 h-2.5" />
                <span>হেল্পলাইন</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setServiceControlTab('services_icons');
                  setActiveModal('service_control');
                }}
                className="text-[10px] font-black text-white bg-white/15 hover:bg-white/25 border border-white/20 px-2.5 py-0.5 rounded-full transition cursor-pointer flex items-center gap-1"
              >
                <Pencil className="w-2.5 h-2.5" />
                <span>আইকন ও চালু/বন্ধ</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2.5">
            <button
              type="button"
              onClick={() => {
                setSelectedCategory('internet');
                setSelectedOperator('all');
              }}
              className={`relative bg-white border p-2.5 rounded-2xl flex flex-col items-center justify-center text-center gap-1.5 transition-all text-slate-700 hover:text-indigo-700 cursor-pointer active:scale-95 shadow-xs ${
                selectedCategory === 'internet' ? 'border-indigo-500 ring-2 ring-indigo-400/50' : 'border-slate-200'
              } ${!dataCfg.isActive ? 'opacity-55' : ''}`}
            >
              {!dataCfg.isActive && (
                <span className="absolute top-1 right-1 text-[7.5px] bg-rose-600 text-white px-1 rounded font-black">বন্ধ</span>
              )}
              {renderQuickIcon(dataCfg.icon, 'bg-indigo-500/10')}
              <span className="text-[9.5px] font-extrabold font-sans line-clamp-1">{dataCfg.title}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectedCategory('minute');
                setSelectedOperator('all');
              }}
              className={`relative bg-white border p-2.5 rounded-2xl flex flex-col items-center justify-center text-center gap-1.5 transition-all text-slate-700 hover:text-indigo-700 cursor-pointer active:scale-95 shadow-xs ${
                selectedCategory === 'minute' ? 'border-indigo-500 ring-2 ring-indigo-400/50' : 'border-slate-200'
              } ${!minuteCfg.isActive ? 'opacity-55' : ''}`}
            >
              {!minuteCfg.isActive && (
                <span className="absolute top-1 right-1 text-[7.5px] bg-rose-600 text-white px-1 rounded font-black">বন্ধ</span>
              )}
              {renderQuickIcon(minuteCfg.icon, 'bg-amber-500/10')}
              <span className="text-[9.5px] font-extrabold font-sans line-clamp-1">{minuteCfg.title}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSelectedCategory('bundle');
                setSelectedOperator('all');
              }}
              className={`relative bg-white border p-2.5 rounded-2xl flex flex-col items-center justify-center text-center gap-1.5 transition-all text-slate-700 hover:text-indigo-700 cursor-pointer active:scale-95 shadow-xs ${
                selectedCategory === 'bundle' ? 'border-indigo-500 ring-2 ring-indigo-400/50' : 'border-slate-200'
              } ${!builderCfg.isActive ? 'opacity-55' : ''}`}
            >
              {!builderCfg.isActive && (
                <span className="absolute top-1 right-1 text-[7.5px] bg-rose-600 text-white px-1 rounded font-black">বন্ধ</span>
              )}
              {renderQuickIcon(builderCfg.icon, 'bg-emerald-500/10')}
              <span className="text-[9.5px] font-extrabold font-sans line-clamp-1">{builderCfg.title}</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveModal('money_exchange_offers')}
              className={`relative bg-white border border-slate-200 hover:border-indigo-500 py-2.5 px-1 rounded-2xl flex flex-col items-center justify-center text-center gap-1.5 transition-all text-slate-700 hover:text-indigo-700 cursor-pointer active:scale-95 shadow-xs ${
                !exchangeOffersCfg.isActive ? 'opacity-55' : ''
              }`}
            >
              {!exchangeOffersCfg.isActive && (
                <span className="absolute top-1 right-1 text-[7.5px] bg-rose-600 text-white px-1 rounded font-black">বন্ধ</span>
              )}
              {renderQuickIcon(exchangeOffersCfg.icon, 'bg-emerald-500/10')}
              <span className="text-[8.5px] font-extrabold font-sans leading-tight whitespace-nowrap tracking-tight">{exchangeOffersCfg.title}</span>
            </button>
          </div>
        </div>

        {/* EXACT NETWORK OPERATOR CATEGORY CHIPS */}
        <div className="space-y-2 overflow-hidden">
          <div className="flex items-center justify-between px-0.5">
            <h3 className="text-xs font-bold text-emerald-100/85 uppercase tracking-wider font-mono">
              নেটওয়ার্ক অপারেটর ক্যাটাগরি
            </h3>
            <button
              type="button"
              onClick={() => setActiveModal('operators')}
              className="text-[10px] font-black text-white bg-white/15 hover:bg-white/25 border border-white/20 px-2.5 py-0.5 rounded-full transition cursor-pointer flex items-center gap-1"
            >
              <Plus className="w-2.5 h-2.5" />
              <span>অপারেটর ম্যানেজ</span>
            </button>
          </div>

          <div className="flex gap-2 pb-1.5 overflow-x-auto scrollbar-thin scrollbar-thumb-white/30">
            {operatorList.map((op, idx) => {
              const isSelected = selectedOperator.toLowerCase() === op.id.toLowerCase();
              return (
                <button
                  key={`${op.id}-${idx}`}
                  type="button"
                  onClick={() => setSelectedOperator(op.id)}
                  className={`px-3.5 py-1.5 text-xs font-black rounded-xl transition-all cursor-pointer whitespace-nowrap shrink-0 border uppercase tracking-wider ${
                    isSelected
                      ? 'bg-gradient-to-r from-indigo-600 to-indigo-700 text-white border-indigo-400 ring-2 ring-indigo-400/40'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50 shadow-xs'
                  }`}
                >
                  {op.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* EXACT SUB-TAB FILTER BAR */}
        <div className="flex bg-white/25 backdrop-blur-xs rounded-xl p-1 border border-white/25 shadow-xs">
          {categoryTabList.map((tab) => {
            const isSelected = selectedCategory === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSelectedCategory(tab.id)}
                className={`flex-1 py-1.5 px-2 text-center text-[10.5px] font-black rounded-lg transition-all cursor-pointer ${
                  isSelected ? 'bg-white text-indigo-700 shadow-xs' : 'text-emerald-950/90 hover:text-white'
                }`}
              >
                {tab.name}
              </button>
            );
          })}
        </div>

        {/* EXACT SEARCH INPUT */}
        <div className="relative">
          <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
            <Search className="w-4 h-4" />
          </span>
          <input
            type="text"
            placeholder="অপারেশন বা ধামাকা প্যাক খুঁজুন..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="block w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-2xl text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 text-xs font-sans font-bold shadow-xs"
          />
        </div>

        {/* TODAY'S HOT DHAMAKA OFFERS + ADMIN QUICK CONTROL BAR */}
        <div className="space-y-3">
          <div className="flex justify-between items-center px-0.5">
            <h3 className="text-xs font-bold text-emerald-100/90 uppercase tracking-wider font-mono">
              আজকের হট ধামাকা অফার
            </h3>
            <span className="text-[9.5px] bg-white text-rose-600 border border-rose-100 font-black px-2.5 py-0.5 rounded-full shadow-xs">
              LIVE RATES
            </span>
          </div>

          {/* Admin Offer Controls Strip (Add Offer, Bulk Price +/-, Active/Paused Filter) */}
          <div className="flex items-center justify-between gap-2 flex-wrap bg-black/20 border border-white/15 rounded-2xl p-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={openAddOfferModal}
                className="px-3 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 font-black rounded-xl text-[11px] flex items-center gap-1 transition active:scale-95 cursor-pointer shadow-sm"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>নতুন অফার যোগ</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveModal('bulk_price')}
                className="px-2.5 py-1.5 bg-white/15 hover:bg-white/25 text-white border border-white/25 font-black rounded-xl text-[10.5px] flex items-center gap-1 transition active:scale-95 cursor-pointer"
              >
                <TrendingUp className="w-3 h-3 text-emerald-300" />
                <span>দাম +/-</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setServiceControlTab('cashback');
                  setActiveModal('service_control');
                }}
                className="px-2.5 py-1.5 bg-white/15 hover:bg-white/25 text-white border border-white/25 font-black rounded-xl text-[10.5px] flex items-center gap-1 transition active:scale-95 cursor-pointer"
              >
                <Gift className="w-3 h-3 text-amber-300" />
                <span>ক্যাশব্যাক ও নিয়ম</span>
              </button>
            </div>

            <div className="flex items-center gap-1 text-[9.5px] font-black">
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className={`px-2 py-1 rounded-lg cursor-pointer transition ${
                  statusFilter === 'all' ? 'bg-white text-emerald-900' : 'text-emerald-100 hover:bg-white/10'
                }`}
              >
                সব ({offers.length})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('active')}
                className={`px-2 py-1 rounded-lg cursor-pointer transition ${
                  statusFilter === 'active' ? 'bg-emerald-400 text-slate-950' : 'text-emerald-100 hover:bg-white/10'
                }`}
              >
                চালু ({activeOffersCount})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('inactive')}
                className={`px-2 py-1 rounded-lg cursor-pointer transition ${
                  statusFilter === 'inactive' ? 'bg-rose-500 text-white' : 'text-emerald-100 hover:bg-white/10'
                }`}
              >
                বন্ধ ({inactiveOffersCount})
              </button>
            </div>
          </div>

          {/* EXACT OFFER CARDS LIST + INLINE ADMIN CONTROLS */}
          <div className="space-y-2.5">
            {filteredOffers.length === 0 ? (
              <div className="text-center py-10 bg-white rounded-3xl border border-slate-200 p-6 space-y-3 shadow-xs">
                <p className="text-xs font-bold text-slate-500">
                  এই অপারেটর বা ফিল্টারের জন্য বর্তমানে কোনো অফার পাওয়া যায়নি।
                </p>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedOperator('all');
                      setSelectedCategory('all');
                      setSearchQuery('');
                      setStatusFilter('all');
                    }}
                    className="px-3 py-1.5 text-[11px] bg-slate-100 hover:bg-slate-200 text-slate-700 font-extrabold rounded-xl cursor-pointer"
                  >
                    সব ফিল্টার রিসেট
                  </button>
                  <button
                    type="button"
                    onClick={openAddOfferModal}
                    className="px-3 py-1.5 text-[11px] bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold rounded-xl cursor-pointer flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> নতুন অফার যোগ করুন
                  </button>
                </div>
              </div>
            ) : (
              filteredOffers.map((off, idx) => {
                const isActive = off.isActive !== false;
                const regDisplay =
                  off.regularPrice && Number(off.regularPrice) > 0
                    ? Number(off.regularPrice)
                    : off.commission && Number(off.commission) > 0
                    ? Number(off.price) + Number(off.commission)
                    : 0;

                return (
                  <div
                    key={`${off.docId || off.id}-${idx}`}
                    className={`bg-white border p-3.5 sm:p-4 rounded-3xl transition-all shadow-sm ${
                      isActive ? 'border-slate-100' : 'border-rose-300 opacity-75 bg-rose-50/30'
                    }`}
                  >
                    {/* Exact User-Panel Top Layout */}
                    <div className="flex items-center justify-between gap-3">
                      <div className="space-y-1.5 flex-1 min-w-0 text-left">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`text-[8.5px] font-black px-2 py-0.5 rounded-md uppercase tracking-wide shrink-0 ${OPERATOR_BADGE_CLASS(
                              off.operator
                            )}`}
                          >
                            {off.operator}
                          </span>
                          {off.isHot && (
                            <span className="text-[8.5px] bg-rose-50 text-rose-600 font-extrabold px-1.5 py-0.5 rounded-md flex items-center gap-0.5 border border-rose-100">
                              🔥 HOT
                            </span>
                          )}
                          <span className="text-[8.5px] bg-slate-100 text-slate-500 font-bold px-1.5 py-0.5 rounded-md border border-slate-200 font-mono">
                            {off.validity}
                          </span>
                          {!isActive && (
                            <span className="text-[8.5px] bg-rose-600 text-white font-black px-1.5 py-0.5 rounded-md">
                              বন্ধ আছে
                            </span>
                          )}
                        </div>

                        <h4 className="text-xs font-black text-slate-800 leading-snug line-clamp-2">{off.title}</h4>
                      </div>

                      <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
                        {regDisplay > 0 && (
                          <div className="text-right">
                            <span className="text-[9.5px] text-slate-500 font-bold block">রেগুলার</span>
                            <span className="text-xs font-black font-mono text-slate-800 line-through decoration-rose-500">
                              ৳{regDisplay}
                            </span>
                          </div>
                        )}
                        <div className="text-right">
                          <span className="text-[9.5px] text-slate-500 font-bold block">অফারে কিনুন</span>
                          <strong className="text-sm font-black font-mono text-emerald-600 block">৳ {off.price}</strong>
                        </div>

                        <button
                          type="button"
                          onClick={() => openEditOfferModal(off)}
                          className="py-1.5 px-3 bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-700 hover:to-indigo-800 text-white font-extrabold rounded-xl text-[10.5px] transition cursor-pointer shadow-md select-none border border-indigo-600 active:scale-95"
                        >
                          এডিট
                        </button>
                      </div>
                    </div>

                    {/* Sleek Admin Control Bar (On/Off, Price -/+, Hot, Delete) */}
                    <div className="mt-2.5 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-1.5 flex-wrap">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleToggleOfferActive(off)}
                          className={`px-2.5 py-1 rounded-xl text-[10px] font-black flex items-center gap-1 transition cursor-pointer active:scale-95 border ${
                            isActive
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                              : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                          }`}
                        >
                          <Power className="w-3 h-3" />
                          <span>{isActive ? 'চালু' : 'বন্ধ'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleToggleOfferHot(off)}
                          className={`px-2 py-1 rounded-xl text-[10px] font-black flex items-center gap-0.5 transition cursor-pointer border ${
                            off.isHot
                              ? 'bg-orange-50 text-orange-600 border-orange-200'
                              : 'bg-slate-50 text-slate-400 border-slate-200 hover:text-slate-600'
                          }`}
                          title="হট ট্যাগ চালু/বন্ধ"
                        >
                          <Flame className="w-3 h-3" />
                          <span>HOT</span>
                        </button>
                      </div>

                      {/* Quick Price Adjust Stepper */}
                      <div className="flex items-center gap-1">
                        <span className="text-[9.5px] text-slate-400 font-bold mr-0.5">দাম:</span>
                        <button
                          type="button"
                          onClick={() => handleQuickPriceStep(off, -5)}
                          className="px-1.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-[10px] font-mono font-black cursor-pointer active:scale-95"
                          title="৫ টাকা কমান"
                        >
                          -5
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickPriceStep(off, -1)}
                          className="p-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg cursor-pointer active:scale-95"
                          title="১ টাকা কমান"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickPriceStep(off, 1)}
                          className="p-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg cursor-pointer active:scale-95"
                          title="১ টাকা বাড়ান"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQuickPriceStep(off, 5)}
                          className="px-1.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg text-[10px] font-mono font-black cursor-pointer active:scale-95"
                          title="৫ টাকা বাড়ান"
                        >
                          +5
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteOffer(off)}
                          className="ml-1 p-1.5 bg-rose-50 hover:bg-rose-600 text-rose-600 hover:text-white border border-rose-200 rounded-lg transition cursor-pointer active:scale-95"
                          title="অফার ডিলিট করুন"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* ================================================================= */}
      {/* MODAL 1: ADD / EDIT OFFER MODAL                                   */}
      {/* ================================================================= */}
      <AnimatePresence>
        {activeModal === 'offer_form' && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 26, stiffness: 220 }}
              className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl max-h-[92vh] flex flex-col text-left"
            >
              <div className="bg-gradient-to-r from-[#0b6623] to-[#004d1a] text-white p-4 flex items-center justify-between shrink-0">
                <div>
                  <h3 className="text-sm font-black">{editingOffer ? 'অফার এডিট করুন' : 'নতুন প্যাকেজ / অফার যোগ করুন'}</h3>
                  <p className="text-[10px] text-emerald-200 font-bold">সাবমিট করার সাথে সাথে ইউজার অ্যাপে লাইভ আপডেট হবে</p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveModal(null)}
                  className="p-1.5 bg-white/15 hover:bg-white/25 rounded-full cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveOffer} className="p-4 space-y-3.5 overflow-y-auto flex-1 text-xs">
                <div>
                  <label className="block text-[10.5px] font-black text-slate-600 mb-1">প্যাকেজ / অফারের নাম *</label>
                  <input
                    type="text"
                    required
                    value={offerTitle}
                    onChange={(e) => setOfferTitle(e.target.value)}
                    placeholder="যেমন: এয়ারটেল ৫০ জিবি ৫০০ মিনিট"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10.5px] font-black text-slate-600 mb-1">অপারেটর *</label>
                    <select
                      value={offerOperator}
                      onChange={(e) => setOfferOperator(e.target.value)}
                      className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold focus:outline-none focus:border-indigo-500"
                    >
                      {(categoriesList.length ? categoriesList : DEFAULT_OPERATORS).map((op) => (
                        <option key={op.id} value={op.id}>
                          {op.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-black text-slate-600 mb-1">ক্যাটাগরি *</label>
                    <select
                      value={offerCategory}
                      onChange={(e) => setOfferCategory(e.target.value as any)}
                      className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold focus:outline-none focus:border-indigo-500"
                    >
                      <option value="internet">ডাটা প্যাক (Internet)</option>
                      <option value="minute">মিনিট প্যাক (Minute)</option>
                      <option value="bundle">বান্ডেল অফার (Bundle)</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[10.5px] font-black text-slate-600 mb-1">মেয়াদ *</label>
                    <input
                      type="text"
                      required
                      value={offerValidity}
                      onChange={(e) => setOfferValidity(e.target.value)}
                      placeholder="30 দিন"
                      className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-black text-slate-600 mb-1">রেগুলার দাম (৳)</label>
                    <input
                      type="number"
                      min={0}
                      value={offerRegularPrice}
                      onChange={(e) => setOfferRegularPrice(e.target.value)}
                      placeholder="599"
                      className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-black text-emerald-700 mb-1">অফার দাম (৳) *</label>
                    <input
                      type="number"
                      required
                      min={1}
                      value={offerPrice}
                      onChange={(e) => setOfferPrice(e.target.value)}
                      placeholder="550"
                      className="w-full px-3 py-2.5 bg-emerald-50 border border-emerald-300 rounded-xl font-mono font-black text-emerald-800 focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[10.5px] font-black text-slate-600 mb-1">বিশেষ শর্ত বা নোট (ঐচ্ছিক)</label>
                  <input
                    type="text"
                    value={offerNote}
                    onChange={(e) => setOfferNote(e.target.value)}
                    placeholder="যেমন: শুধুমাত্র প্রিপেইড সিমের জন্য"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setOfferIsActive(!offerIsActive)}
                    className={`p-2.5 rounded-xl border font-black flex items-center justify-center gap-1.5 cursor-pointer transition ${
                      offerIsActive
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                        : 'bg-rose-50 border-rose-300 text-rose-700'
                    }`}
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>{offerIsActive ? 'স্ট্যাটাস: চালু' : 'স্ট্যাটাস: বন্ধ'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setOfferIsHot(!offerIsHot)}
                    className={`p-2.5 rounded-xl border font-black flex items-center justify-center gap-1.5 cursor-pointer transition ${
                      offerIsHot
                        ? 'bg-orange-50 border-orange-300 text-orange-700'
                        : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}
                  >
                    <Flame className="w-3.5 h-3.5" />
                    <span>{offerIsHot ? '🔥 HOT চালু' : 'HOT বন্ধ'}</span>
                  </button>
                </div>

                <div className="flex gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setActiveModal(null)}
                    className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-black rounded-xl cursor-pointer"
                  >
                    বাতিল
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="flex-1 py-3 bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-700 hover:to-indigo-800 text-white font-black rounded-xl shadow-md cursor-pointer disabled:opacity-60"
                  >
                    {saving ? 'সেভ হচ্ছে...' : editingOffer ? 'আপডেট সেভ করুন' : 'অফার লাইভ করুন'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* MODAL 2: BULK PRICE INCREASE / DECREASE                           */}
      {/* ================================================================= */}
      <AnimatePresence>
        {activeModal === 'bulk_price' && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl text-left"
            >
              <div className="bg-indigo-900 text-white p-4 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-black">একসাথে সব অফারের দাম কমানো / বাড়ানো</h3>
                  <p className="text-[10px] text-indigo-200 font-bold">নির্দিষ্ট টাকা (৳) বা শতাংশ (%) অনুযায়ী দাম পরিবর্তন করুন</p>
                </div>
                <button type="button" onClick={() => setActiveModal(null)} className="p-1.5 bg-white/15 rounded-full cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleBulkPriceApply} className="p-4 space-y-4 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setBulkMode('decrease')}
                    className={`py-2.5 rounded-xl font-black border cursor-pointer ${
                      bulkMode === 'decrease' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    ⬇️ দাম কমান
                  </button>
                  <button
                    type="button"
                    onClick={() => setBulkMode('increase')}
                    className={`py-2.5 rounded-xl font-black border cursor-pointer ${
                      bulkMode === 'increase' ? 'bg-amber-500 text-slate-950 border-amber-500' : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    ⬆️ দাম বাড়ান
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setBulkType('fixed')}
                    className={`py-2 rounded-xl font-black border cursor-pointer ${
                      bulkType === 'fixed' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    টাকা (৳) হিসেবে
                  </button>
                  <button
                    type="button"
                    onClick={() => setBulkType('percent')}
                    className={`py-2 rounded-xl font-black border cursor-pointer ${
                      bulkType === 'percent' ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    শতাংশ (%) হিসেবে
                  </button>
                </div>

                <div>
                  <label className="block text-[10.5px] font-black text-slate-600 mb-1">
                    কত {bulkType === 'fixed' ? 'টাকা (৳)' : 'শতাংশ (%)'} {bulkMode === 'decrease' ? 'কমাবেন' : 'বাড়াবেন'}?
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    value={bulkValue}
                    onChange={(e) => setBulkValue(e.target.value)}
                    placeholder={bulkType === 'fixed' ? 'যেমন: 10' : 'যেমন: 5'}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-black text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setBulkScope('filtered')}
                    className={`py-2 px-2 rounded-xl font-bold border text-[10.5px] cursor-pointer ${
                      bulkScope === 'filtered' ? 'bg-indigo-50 border-indigo-400 text-indigo-800' : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    বর্তমান ফিল্টার ({filteredOffers.length}টি)
                  </button>
                  <button
                    type="button"
                    onClick={() => setBulkScope('all')}
                    className={`py-2 px-2 rounded-xl font-bold border text-[10.5px] cursor-pointer ${
                      bulkScope === 'all' ? 'bg-indigo-50 border-indigo-400 text-indigo-800' : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    সকল অফার ({offers.length}টি)
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={saving}
                  className="w-full py-3 bg-indigo-700 hover:bg-indigo-800 text-white font-black rounded-xl shadow-md cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'আপডেট হচ্ছে...' : 'দাম পরিবর্তন নিশ্চিত করুন'}
                </button>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* MODAL 3: SERVICE, COMMISSION, CASHBACK & RULES MASTER SETTINGS    */}
      {/* ================================================================= */}
      <AnimatePresence>
        {activeModal === 'service_control' && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              className="w-full max-w-lg bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl max-h-[92vh] flex flex-col text-left"
            >
              <div className="bg-gradient-to-r from-indigo-900 via-violet-900 to-purple-900 text-white p-4 flex items-center justify-between shrink-0">
                <div>
                  <h3 className="text-sm font-black">টেলিকম নিয়ম, কমিশন, ক্যাশব্যাক ও সার্ভিস কন্ট্রোল</h3>
                  <p className="text-[10px] text-indigo-200 font-bold">সব পরিবর্তন ইউজার প্যানেলে সাথে সাথে কার্যকর হবে</p>
                </div>
                <button type="button" onClick={() => setActiveModal(null)} className="p-1.5 bg-white/15 rounded-full cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Tabs */}
              <div className="flex gap-1 p-2 bg-slate-100 border-b border-slate-200 overflow-x-auto shrink-0 text-[10.5px] font-black">
                <button
                  type="button"
                  onClick={() => setServiceControlTab('rates_rules')}
                  className={`px-3 py-1.5 rounded-xl whitespace-nowrap cursor-pointer ${
                    serviceControlTab === 'rates_rules' ? 'bg-indigo-700 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  ⚙️ কমিশন ও নিয়ম
                </button>
                <button
                  type="button"
                  onClick={() => setServiceControlTab('cashback')}
                  className={`px-3 py-1.5 rounded-xl whitespace-nowrap cursor-pointer ${
                    serviceControlTab === 'cashback' ? 'bg-indigo-700 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  🎁 ক্যাশব্যাক রুলস
                </button>
                <button
                  type="button"
                  onClick={() => setServiceControlTab('services_icons')}
                  className={`px-3 py-1.5 rounded-xl whitespace-nowrap cursor-pointer ${
                    serviceControlTab === 'services_icons' ? 'bg-indigo-700 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  🎛️ বাটন চালু/বন্ধ ও আইকন
                </button>
                <button
                  type="button"
                  onClick={() => setServiceControlTab('slabs')}
                  className={`px-3 py-1.5 rounded-xl whitespace-nowrap cursor-pointer ${
                    serviceControlTab === 'slabs' ? 'bg-indigo-700 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  🏷️ স্ল্যাব ও অপারেটর
                </button>
              </div>

              <div className="p-4 overflow-y-auto flex-1 space-y-4 text-xs">
                {/* TAB 1: Rates, Limits & Rules */}
                {serviceControlTab === 'rates_rules' && (
                  <form onSubmit={handleSaveRatesAndRules} className="space-y-4">
                    <div className="flex items-center justify-between bg-slate-50 border border-slate-200 p-3 rounded-2xl">
                      <div>
                        <p className="font-black text-slate-800">BNB টেলিকম মাস্টার সুইচ</p>
                        <p className="text-[10px] text-slate-500">বন্ধ করলে ইউজাররা নতুন রিচার্জ/প্যাক কিনতে পারবে না</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTelecomEnabled(!telecomEnabled)}
                        className={`px-3.5 py-1.5 rounded-xl font-black text-xs cursor-pointer transition ${
                          telecomEnabled ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
                        }`}
                      >
                        {telecomEnabled ? 'চালু আছে' : 'বন্ধ আছে'}
                      </button>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-black text-slate-600 mb-1">মোবাইল রিচার্জ (%)</label>
                        <input
                          type="number"
                          step="0.1"
                          value={mobRechargePct}
                          onChange={(e) => setMobRechargePct(Number(e.target.value))}
                          className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-black"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-black text-slate-600 mb-1">আলাপ রিচার্জ (%)</label>
                        <input
                          type="number"
                          step="0.1"
                          value={alaapRechargePct}
                          onChange={(e) => setAlaapRechargePct(Number(e.target.value))}
                          className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-black"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-black text-slate-600 mb-1">ব্রিলিয়ান্ট (%)</label>
                        <input
                          type="number"
                          step="0.1"
                          value={brilliantRechargePct}
                          onChange={(e) => setBrilliantRechargePct(Number(e.target.value))}
                          className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-black"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-black text-slate-600 mb-1">সর্বনিম্ন রিচার্জ (৳)</label>
                        <input
                          type="number"
                          min={1}
                          value={minRecharge}
                          onChange={(e) => setMinRecharge(Number(e.target.value))}
                          className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-black"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-black text-slate-600 mb-1">সর্বোচ্চ রিচার্জ (৳)</label>
                        <input
                          type="number"
                          min={10}
                          value={maxRecharge}
                          onChange={(e) => setMaxRecharge(Number(e.target.value))}
                          className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-black"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-black text-slate-600 mb-1">টেলিকম নিয়মাবলী ও শর্ত (ইউজার অ্যাপে প্রদর্শিত)</label>
                      <textarea
                        rows={4}
                        value={telecomRules}
                        onChange={(e) => setTelecomRules(e.target.value)}
                        placeholder="যেমন: ১. ভুল নম্বরে রিচার্জ হলে কর্তৃপক্ষ দায়ী থাকবে না। ২. ড্রাইভ অফার সকাল ৯টা থেকে রাত ১০টা পর্যন্ত চালু থাকবে।"
                        className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl font-bold text-xs focus:outline-none focus:border-indigo-500"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={saving}
                      className="w-full py-3 bg-indigo-700 hover:bg-indigo-800 text-white font-black rounded-xl shadow-md cursor-pointer"
                    >
                      {saving ? 'সেভ হচ্ছে...' : 'কমিশন ও নিয়ম সেভ করুন'}
                    </button>
                  </form>
                )}

                {/* TAB 2: Cashback Rules */}
                {serviceControlTab === 'cashback' && (
                  <div className="space-y-4">
                    <form onSubmit={handleSaveCashbackRule} className="bg-purple-50 border border-purple-200 p-3.5 rounded-2xl space-y-3">
                      <h4 className="font-black text-purple-900">
                        {editingCbRuleId ? 'ক্যাশব্যাক রুল এডিট করুন' : 'নতুন রিচার্জ ক্যাশব্যাক রুল যোগ করুন'}
                      </h4>
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[9.5px] font-black text-purple-800 mb-1">রিচার্জ (৳)</label>
                          <input
                            type="number"
                            required
                            min={1}
                            value={cbAmountRule}
                            onChange={(e) => setCbAmountRule(e.target.value)}
                            placeholder="100"
                            className="w-full p-2 bg-white border border-purple-200 rounded-xl font-mono font-black"
                          />
                        </div>
                        <div>
                          <label className="block text-[9.5px] font-black text-purple-800 mb-1">ক্যাশব্যাক (৳)</label>
                          <input
                            type="number"
                            required
                            min={0}
                            step="0.5"
                            value={cbCashbackRule}
                            onChange={(e) => setCbCashbackRule(e.target.value)}
                            placeholder="5"
                            className="w-full p-2 bg-white border border-purple-200 rounded-xl font-mono font-black"
                          />
                        </div>
                        <div>
                          <label className="block text-[9.5px] font-black text-purple-800 mb-1">অপারেটর</label>
                          <select
                            value={cbOperatorRule}
                            onChange={(e) => setCbOperatorRule(e.target.value)}
                            className="w-full p-2 bg-white border border-purple-200 rounded-xl font-bold"
                          >
                            <option value="all">সকল অপারেটর</option>
                            {(categoriesList.length ? categoriesList : DEFAULT_OPERATORS).map((op) => (
                              <option key={op.id} value={op.id}>
                                {op.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          disabled={saving}
                          className="flex-1 py-2.5 bg-purple-700 hover:bg-purple-800 text-white font-black rounded-xl cursor-pointer"
                        >
                          {editingCbRuleId ? 'রুল আপডেট করুন' : '+ রুল যুক্ত করুন'}
                        </button>
                        {editingCbRuleId && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCbRuleId(null);
                              setCbAmountRule('');
                              setCbCashbackRule('');
                              setCbOperatorRule('all');
                            }}
                            className="px-3 py-2.5 bg-white border border-purple-200 text-purple-700 font-black rounded-xl cursor-pointer"
                          >
                            বাতিল
                          </button>
                        )}
                      </div>
                    </form>

                    <div className="space-y-2">
                      {(appConfig?.rechargeCashbackRules || []).length === 0 ? (
                        <p className="text-center py-6 text-slate-400 font-bold">কোনো ক্যাশব্যাক রুল যোগ করা হয়নি।</p>
                      ) : (
                        (appConfig?.rechargeCashbackRules || []).map((rule, idx) => (
                          <div
                            key={rule.id || `rule-${idx}`}
                            className="flex items-center justify-between bg-white border border-slate-200 p-3 rounded-2xl"
                          >
                            <div>
                              <p className="font-black text-slate-800 font-mono">
                                ৳{rule.amount} রিচার্জে ৳{rule.cashback} ক্যাশব্যাক
                              </p>
                              <span className="text-[10px] font-bold text-indigo-600 uppercase">
                                অপারেটর: {rule.operator || 'সকল অপারেটর'}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCbRuleId(rule.id || null);
                                  setCbAmountRule(String(rule.amount));
                                  setCbCashbackRule(String(rule.cashback));
                                  setCbOperatorRule(rule.operator || 'all');
                                }}
                                className="p-1.5 bg-indigo-50 text-indigo-700 rounded-lg cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteCashbackRule(rule.id, idx)}
                                className="p-1.5 bg-rose-50 text-rose-600 rounded-lg cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {/* TAB 3: 8 Services & Quick Actions ON/OFF + Title & Icon Editor */}
                {serviceControlTab === 'services_icons' && (
                  <div className="space-y-3">
                    {Object.keys(DEFAULT_SERVICES_CONFIG).map((key) => {
                      const cfg = getServiceCfg(key);
                      return (
                        <div key={key} className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="w-8 h-8 rounded-xl bg-white border border-slate-200 flex items-center justify-center">
                                {renderTileIcon(cfg.icon)}
                              </span>
                              <span className="font-black text-slate-800">{DEFAULT_SERVICES_CONFIG[key].title}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setServicesConfig((prev) => ({
                                  ...prev,
                                  [key]: { ...cfg, isActive: !cfg.isActive }
                                }))
                              }
                              className={`px-3 py-1 rounded-xl text-[10.5px] font-black cursor-pointer ${
                                cfg.isActive ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
                              }`}
                            >
                              {cfg.isActive ? 'চালু' : 'বন্ধ'}
                            </button>
                          </div>
                          <div className="grid grid-cols-3 gap-2">
                            <input
                              type="text"
                              value={cfg.title}
                              onChange={(e) =>
                                setServicesConfig((prev) => ({
                                  ...prev,
                                  [key]: { ...cfg, title: e.target.value }
                                }))
                              }
                              placeholder="বাটনের নাম"
                              className="col-span-2 p-2 bg-white border border-slate-200 rounded-xl font-bold text-xs"
                            />
                            <input
                              type="text"
                              value={cfg.icon}
                              onChange={(e) =>
                                setServicesConfig((prev) => ({
                                  ...prev,
                                  [key]: { ...cfg, icon: e.target.value }
                                }))
                              }
                              placeholder="ইমোজি/URL"
                              className="p-2 bg-white border border-slate-200 rounded-xl font-bold text-xs text-center"
                            />
                          </div>
                        </div>
                      );
                    })}
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleSaveServicesConfig}
                      className="w-full py-3 bg-indigo-700 hover:bg-indigo-800 text-white font-black rounded-xl shadow-md cursor-pointer"
                    >
                      {saving ? 'সেভ হচ্ছে...' : 'সব বাটন সেটিংস সেভ করুন'}
                    </button>
                  </div>
                )}

                {/* TAB 4: Default Slabs */}
                {serviceControlTab === 'slabs' && (
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <h4 className="font-black text-slate-800">৪টি কুইক রিচার্জ স্ল্যাব ও ক্যাশব্যাক</h4>
                      <div className="grid grid-cols-2 gap-2.5">
                        {slabs.map((slab, idx) => (
                          <div key={idx} className="bg-slate-50 border border-slate-200 p-3 rounded-2xl space-y-2">
                            <span className="text-[10px] font-black text-indigo-700">স্ল্যাব #{idx + 1}</span>
                            <div className="grid grid-cols-2 gap-1.5">
                              <div>
                                <label className="text-[9px] text-slate-500 font-bold block">টাকা (৳)</label>
                                <input
                                  type="number"
                                  value={slab.amount}
                                  onChange={(e) => {
                                    const next = [...slabs];
                                    next[idx] = { ...next[idx], amount: Number(e.target.value) || 0 };
                                    setSlabs(next);
                                  }}
                                  className="w-full p-1.5 bg-white border border-slate-200 rounded-lg font-mono font-black"
                                />
                              </div>
                              <div>
                                <label className="text-[9px] text-slate-500 font-bold block">ক্যাশব্যাক (৳)</label>
                                <input
                                  type="number"
                                  value={slab.cashback}
                                  onChange={(e) => {
                                    const next = [...slabs];
                                    next[idx] = { ...next[idx], cashback: Number(e.target.value) || 0 };
                                    setSlabs(next);
                                  }}
                                  className="w-full p-1.5 bg-white border border-slate-200 rounded-lg font-mono font-black"
                                />
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleSaveSlabsAndOpCashback}
                      className="w-full py-3 bg-indigo-700 hover:bg-indigo-800 text-white font-black rounded-xl shadow-md cursor-pointer"
                    >
                      {saving ? 'সেভ হচ্ছে...' : 'স্ল্যাব সেটিংস সেভ করুন'}
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* MODAL 4: MONEY EXCHANGE CONTROL                                   */}
      {/* ================================================================= */}
      <AnimatePresence>
        {activeModal === 'money_exchange' && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              className="w-full max-w-lg bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl max-h-[92vh] flex flex-col text-left"
            >
              <div className="bg-gradient-to-r from-indigo-800 to-purple-900 text-white p-4 flex items-center justify-between shrink-0">
                <div>
                  <h3 className="text-sm font-black">💸 মানি এক্সচেঞ্জ কন্ট্রোল ও কারেন্সি রেট</h3>
                  <p className="text-[10px] text-indigo-200 font-bold">সার্ভিস চালু/বন্ধ, চার্জ ও দেশের রেট পরিবর্তন করুন</p>
                </div>
                <button type="button" onClick={() => setActiveModal(null)} className="p-1.5 bg-white/15 rounded-full cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleSaveMoneyExchange} className="p-4 overflow-y-auto flex-1 space-y-4 text-xs">
                <div className="flex items-center justify-between bg-slate-50 border border-slate-200 p-3 rounded-2xl">
                  <span className="font-black text-slate-800">মানি এক্সচেঞ্জ সার্ভিস স্ট্যাটাস</span>
                  <button
                    type="button"
                    onClick={() => setExchangeEnabled(!exchangeEnabled)}
                    className={`px-3.5 py-1.5 rounded-xl font-black cursor-pointer ${
                      exchangeEnabled ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'
                    }`}
                  >
                    {exchangeEnabled ? 'চালু আছে' : 'বন্ধ আছে'}
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-black text-slate-600 mb-1">ফ্ল্যাট ফি (৳)</label>
                    <input
                      type="number"
                      min={0}
                      value={exchangeFlatFee}
                      onChange={(e) => setExchangeFlatFee(Number(e.target.value))}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-black"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-[10px] font-black text-slate-600 mb-1">নোটিশ টেক্সট</label>
                    <input
                      type="text"
                      value={exchangeNotice}
                      onChange={(e) => setExchangeNotice(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <h4 className="font-black text-slate-700">দেশভিত্তিক রেট (১ ইউনিট = কত টাকা ৳)</h4>
                  {exchangeRatesList.map((r, idx) => (
                    <div key={`${r.countryCode}-${idx}`} className="bg-slate-50 border border-slate-200 p-2.5 rounded-xl flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-lg">{r.flagEmoji || '🌍'}</span>
                        <span className="font-black text-slate-800 truncate">{r.countryName}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <input
                          type="number"
                          step="0.1"
                          value={r.bdtRate}
                          onChange={(e) => {
                            const next = [...exchangeRatesList];
                            next[idx] = { ...next[idx], bdtRate: Number(e.target.value) || 0 };
                            setExchangeRatesList(next);
                          }}
                          className="w-20 p-1.5 bg-white border border-slate-300 rounded-lg font-mono font-black text-right text-emerald-700"
                        />
                        <span className="text-[10px] font-black text-slate-500">৳</span>
                      </div>
                    </div>
                  ))}
                </div>

                <button
                  type="submit"
                  disabled={saving}
                  className="w-full py-3 bg-indigo-700 hover:bg-indigo-800 text-white font-black rounded-xl shadow-md cursor-pointer"
                >
                  {saving ? 'সেভ হচ্ছে...' : 'মানি এক্সচেঞ্জ সেটিংস সেভ করুন'}
                </button>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL 4B: MONEY EXCHANGE OFFERS BOARD (ADMIN FULL CONTROL)        */}
      {activeModal === 'money_exchange_offers' && (
        <MoneyExchangeOffersScreen
          user={user}
          onClose={() => setActiveModal(null)}
          appConfig={appConfig}
          isAdmin={true}
        />
      )}

      {/* ================================================================= */}
      {/* MODAL 5: HELPLINE (EXACT USER PREVIEW + ADMIN EDIT FORM)          */}
      {/* ================================================================= */}
      <AnimatePresence>
        {activeModal === 'helpline' && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl max-h-[92vh] flex flex-col text-left"
            >
              <div className="flex justify-between items-center border-b border-slate-100 p-4 shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center">
                    <Headphones className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-slate-900">BNB টেলিকম হেল্পলাইন</h3>
                    <p className="text-[10px] text-slate-500 font-extrabold">ইউজার সাপোর্ট নম্বর ও লিংক কন্ট্রোল</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveModal(null)}
                  className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveHelpline} className="p-4 overflow-y-auto flex-1 space-y-4 text-xs">
                <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-2xl font-bold text-emerald-900 flex items-start gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>{helplineNotice}</span>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <PhoneCall className="w-4 h-4 text-emerald-600" />
                    <span className="font-mono font-black text-sm text-slate-900">{helplinePhone}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(helplinePhone, 'helpline')}
                    className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-xl text-[10.5px] font-black flex items-center gap-1 cursor-pointer"
                  >
                    {copiedKey === 'helpline' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedKey === 'helpline' ? 'কপি হয়েছে' : 'কপি'}</span>
                  </button>
                </div>

                <div className="space-y-3 border-t border-slate-100 pt-3">
                  <div>
                    <label className="block text-[10.5px] font-black text-slate-600 mb-1">হেল্পলাইন / WhatsApp নম্বর</label>
                    <input
                      type="text"
                      required
                      value={helplinePhone}
                      onChange={(e) => setHelplinePhone(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-black"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-black text-slate-600 mb-1">ফেসবুক পেজ লিংক</label>
                    <input
                      type="text"
                      value={helplineFacebook}
                      onChange={(e) => setHelplineFacebook(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-black text-slate-600 mb-1">হেল্পলাইন নোটিশ মেসেজ</label>
                    <textarea
                      rows={3}
                      value={helplineNotice}
                      onChange={(e) => setHelplineNotice(e.target.value)}
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={saving}
                  className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl shadow-md cursor-pointer"
                >
                  {saving ? 'সেভ হচ্ছে...' : 'হেল্পলাইন আপডেট করুন'}
                </button>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* MODAL 6: NETWORK OPERATORS MANAGER                                */}
      {/* ================================================================= */}
      <AnimatePresence>
        {activeModal === 'operators' && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl max-h-[88vh] flex flex-col text-left"
            >
              <div className="bg-indigo-900 text-white p-4 flex items-center justify-between shrink-0">
                <div>
                  <h3 className="text-sm font-black">নেটওয়ার্ক অপারেটর ক্যাটাগরি ম্যানেজার</h3>
                  <p className="text-[10px] text-indigo-200 font-bold">নতুন অপারেটর যোগ বা বাদ দিন</p>
                </div>
                <button type="button" onClick={() => setActiveModal(null)} className="p-1.5 bg-white/15 rounded-full cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 overflow-y-auto flex-1 space-y-4 text-xs">
                <form onSubmit={handleAddOperator} className="bg-slate-50 border border-slate-200 p-3 rounded-2xl space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={newOperatorId}
                      onChange={(e) => setNewOperatorId(e.target.value)}
                      placeholder="আইডি (যেমন: Skitto)"
                      className="p-2.5 bg-white border border-slate-200 rounded-xl font-bold"
                    />
                    <input
                      type="text"
                      required
                      value={newOperatorLabel}
                      onChange={(e) => setNewOperatorLabel(e.target.value)}
                      placeholder="প্রদর্শিত নাম (SKITTO)"
                      className="p-2.5 bg-white border border-slate-200 rounded-xl font-bold uppercase"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black rounded-xl cursor-pointer"
                  >
                    + নতুন অপারেটর যোগ করুন
                  </button>
                </form>

                <div className="space-y-2">
                  {categoriesList.map((op) => (
                    <div
                      key={op.id}
                      className="flex items-center justify-between bg-white border border-slate-200 px-3.5 py-2.5 rounded-2xl"
                    >
                      <div className="flex items-center gap-2">
                        <span className={`text-[9px] font-black px-2 py-0.5 rounded-md uppercase ${OPERATOR_BADGE_CLASS(op.id)}`}>
                          {op.label}
                        </span>
                        <span className="text-[10.5px] font-mono text-slate-400">({op.id})</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteOperator(op.id)}
                        className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* MODAL 7: TICKER & NOTICES MANAGER                                 */}
      {/* ================================================================= */}
      <AnimatePresence>
        {activeModal === 'notices_ticker' && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl max-h-[90vh] flex flex-col text-left"
            >
              <div className="bg-gradient-to-r from-[#0b6623] to-[#004d1a] text-white p-4 flex items-center justify-between shrink-0">
                <div>
                  <h3 className="text-sm font-black">📢 ঘোষণা (টিকার) ও লাইভ নোটিশ</h3>
                  <p className="text-[10px] text-emerald-200 font-bold">টেলিকম স্ক্রিনের উপরের ঘোষণা ও নোটিশ পরিচালনা করুন</p>
                </div>
                <button type="button" onClick={() => setActiveModal(null)} className="p-1.5 bg-white/15 rounded-full cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 overflow-y-auto flex-1 space-y-5 text-xs">
                <form onSubmit={handleSaveTicker} className="space-y-2.5 bg-emerald-50 border border-emerald-200 p-3.5 rounded-2xl">
                  <label className="block text-[10.5px] font-black text-emerald-900">স্ক্রলিং ঘোষণা টেক্সট (ঘোষণা বার)</label>
                  <textarea
                    rows={3}
                    value={tickerText}
                    onChange={(e) => setTickerText(e.target.value)}
                    className="w-full p-2.5 bg-white border border-emerald-200 rounded-xl font-bold"
                  />
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl cursor-pointer"
                  >
                    ঘোষণা সেভ করুন
                  </button>
                </form>

                <form onSubmit={handleAddNotice} className="space-y-2.5 bg-purple-50 border border-purple-200 p-3.5 rounded-2xl">
                  <label className="block text-[10.5px] font-black text-purple-900">নতুন টেলিকম নোটিশ পোস্ট করুন</label>
                  <input
                    type="text"
                    required
                    value={newNoticeTitle}
                    onChange={(e) => setNewNoticeTitle(e.target.value)}
                    placeholder="নোটিশের শিরোনাম"
                    className="w-full p-2.5 bg-white border border-purple-200 rounded-xl font-bold"
                  />
                  <textarea
                    rows={2}
                    required
                    value={newNoticeBody}
                    onChange={(e) => setNewNoticeBody(e.target.value)}
                    placeholder="নোটিশের বিস্তারিত লেখা..."
                    className="w-full p-2.5 bg-white border border-purple-200 rounded-xl font-bold"
                  />
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full py-2.5 bg-purple-700 hover:bg-purple-800 text-white font-black rounded-xl cursor-pointer"
                  >
                    + নোটিশ পাবলিশ করুন
                  </button>
                </form>

                {localNotices.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="font-black text-slate-700">বর্তমান নোটিশ ({localNotices.length}টি)</h4>
                    {localNotices.map((n) => (
                      <div key={n.docId || n.id} className="flex items-start justify-between gap-2 bg-slate-50 border border-slate-200 p-3 rounded-2xl">
                        <div>
                          <p className="font-black text-slate-800">{n.title}</p>
                          <p className="text-[11px] text-slate-600 font-medium">{n.content || n.body}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteNotice(n.docId || n.id)}
                          className="p-1.5 text-rose-600 hover:bg-rose-100 rounded-lg cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* MODAL 8: PENDING ORDERS & AUTOMATED SALES REPORT                  */}
      {/* ================================================================= */}
      <AnimatePresence>
        {activeModal === 'pending' && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              className="w-full max-w-3xl bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl max-h-[94vh] flex flex-col text-left"
            >
              <div className="bg-slate-900 text-white p-4 flex items-center justify-between shrink-0">
                <div>
                  <h3 className="text-sm font-black flex items-center gap-2">
                    <Clock className="w-4 h-4 text-amber-400" />
                    পেন্ডিং টেলিকম অর্ডার ও সেলস রিপোর্ট ({allTelecomPending.length}টি)
                  </h3>
                  <p className="text-[10px] text-slate-300 font-bold">ফ্লেক্সিলোড, ড্রাইভ প্যাক ও রিচার্জ অর্ডার অনুমোদন/বাতিল করুন</p>
                </div>
                <button type="button" onClick={() => setActiveModal(null)} className="p-1.5 bg-white/15 rounded-full cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 overflow-y-auto flex-1 space-y-4 text-xs">
                {/* Category Filter Tabs */}
                <div className="flex flex-wrap gap-1.5 p-1 bg-slate-100 rounded-2xl border border-slate-200">
                  {[
                    { id: 'all', label: 'সকল', count: allTelecomPending.length },
                    { id: 'flexiload', label: '📱 ফ্লেক্সিলোড', count: pendingFlexiRequests.length },
                    { id: 'drive', label: '🎁 ড্রাইভ অফার', count: pendingDriveRequests.length },
                    { id: 'add_money', label: '💰 ব্যালেন্স এড', count: pendingAddMoneyRequests.length },
                    { id: 'bill', label: '⚡ বিল', count: pendingBillRequests.length }
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPendingSubTab(tab.id as any)}
                      className={`px-3 py-1.5 rounded-xl font-black transition cursor-pointer flex items-center gap-1 ${
                        pendingSubTab === tab.id ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span className="font-mono text-[10px] opacity-80">({tab.count})</span>
                    </button>
                  ))}
                </div>

                {/* Automated Sales Summary Box */}
                <div className="bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white rounded-2xl p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-black flex items-center gap-1.5 text-xs">
                      <BarChart3 className="w-4 h-4 text-amber-400" />
                      সেলস রিপোর্ট সামারি
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <button
                        type="button"
                        onClick={handleResetReportToZero}
                        className="px-2.5 py-1 bg-rose-600 hover:bg-rose-500 text-white rounded-lg font-black flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" /> জিরো (০)
                      </button>
                      {resetTimeStr && (
                        <button
                          type="button"
                          onClick={handleRestoreFullReport}
                          className="px-2.5 py-1 bg-amber-500 text-slate-950 rounded-lg font-black cursor-pointer"
                        >
                          রিস্টোর
                        </button>
                      )}
                      {(['since_reset', 'today', 'all'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setReportFilterMode(mode)}
                          className={`px-2 py-1 rounded-lg font-bold cursor-pointer ${
                            reportFilterMode === mode ? 'bg-indigo-600 text-white' : 'bg-white/10 text-slate-300'
                          }`}
                        >
                          {mode === 'since_reset' ? 'রিসেট থেকে' : mode === 'today' ? 'আজকে' : 'সব সময়'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="bg-emerald-950/60 border border-emerald-500/30 rounded-xl p-2.5">
                      <span className="text-[9.5px] text-emerald-300 font-bold block">সফল রিচার্জ</span>
                      <span className="text-sm font-black font-mono text-white">৳{reportSummary.successFlexiAmt.toLocaleString('bn-BD')}</span>
                      <span className="text-[9.5px] text-emerald-200 block">{reportSummary.successFlexiCount} টি</span>
                    </div>
                    <div className="bg-rose-950/60 border border-rose-500/30 rounded-xl p-2.5">
                      <span className="text-[9.5px] text-rose-300 font-bold block">বাতিল রিচার্জ</span>
                      <span className="text-sm font-black font-mono text-white">৳{reportSummary.rejectedFlexiAmt.toLocaleString('bn-BD')}</span>
                      <span className="text-[9.5px] text-rose-200 block">{reportSummary.rejectedFlexiCount} টি</span>
                    </div>
                    <div className="bg-sky-950/60 border border-sky-500/30 rounded-xl p-2.5">
                      <span className="text-[9.5px] text-sky-300 font-bold block">সফল ড্রাইভ</span>
                      <span className="text-sm font-black font-mono text-white">৳{reportSummary.successDriveAmt.toLocaleString('bn-BD')}</span>
                      <span className="text-[9.5px] text-sky-200 block">{reportSummary.successDriveCount} টি</span>
                    </div>
                    <div className="bg-amber-950/60 border border-amber-500/30 rounded-xl p-2.5">
                      <span className="text-[9.5px] text-amber-300 font-bold block">বাতিল ড্রাইভ</span>
                      <span className="text-sm font-black font-mono text-white">৳{reportSummary.rejectedDriveAmt.toLocaleString('bn-BD')}</span>
                      <span className="text-[9.5px] text-amber-200 block">{reportSummary.rejectedDriveCount} টি</span>
                    </div>
                  </div>
                </div>

                {/* Pending Requests List */}
                {pendingRequests.length === 0 ? (
                  <div className="text-center py-12 text-slate-400 font-bold space-y-2">
                    <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
                    <p className="text-slate-600">বর্তমানে কোনো পেন্ডিং টেলিকম অর্ডার নেই!</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {pendingRequests.map((tx, idx) => {
                      const targetPhone = extractTargetPhone(tx);
                      const opStr = tx.paymentMethod || tx.operator || 'অপারেটর';
                      const fullPost = `${targetPhone || 'নম্বর নেই'} - ৳${tx.amount} [${opStr}] ${tx.description || ''}`.slice(0, 140);
                      const extraComm = txCommissionMap[tx.id] ?? 0;
                      const appCb = txCashbackMap[tx.id] ?? getSuggestedCashback(tx.amount, opStr);

                      return (
                        <div
                          key={`${tx.docId || tx.id}-${idx}`}
                          className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-3"
                        >
                          <div className="flex items-start justify-between gap-2 flex-wrap">
                            <div>
                              <div className="flex items-center gap-1.5 flex-wrap mb-1">
                                <span className={`text-[9px] font-black px-2 py-0.5 rounded-md uppercase ${OPERATOR_BADGE_CLASS(opStr)}`}>
                                  {opStr}
                                </span>
                                <span className="text-[10px] font-bold text-slate-500">
                                  {tx.createdAt ? new Date(tx.createdAt).toLocaleString('bn-BD') : ''}
                                </span>
                              </div>
                              <p className="font-black text-slate-900">
                                {tx.userName} <span className="text-[10px] font-mono text-slate-500">({tx.memberId})</span>
                              </p>
                            </div>
                            <span className="text-base font-black font-mono text-indigo-700">৳{tx.amount}</span>
                          </div>

                          <div className="bg-white border border-slate-200 rounded-xl p-2.5 flex items-center justify-between gap-2 flex-wrap">
                            <div>
                              <span className="text-[9.5px] font-bold text-slate-400 block">টার্গেট নম্বর</span>
                              <span className="font-mono font-black text-emerald-700 text-sm select-all">
                                {targetPhone || 'পাওয়া যায়নি'}
                              </span>
                            </div>
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleCopy(targetPhone, `ph-${tx.id}`)}
                                className="px-2.5 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg text-[10px] font-black cursor-pointer"
                              >
                                {copiedKey === `ph-${tx.id}` ? '✅ কপি হয়েছে' : '📋 নম্বর কপি'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleCopy(fullPost, `post-${tx.id}`)}
                                className="px-2.5 py-1 bg-indigo-50 text-indigo-700 border border-indigo-200 rounded-lg text-[10px] font-black cursor-pointer"
                              >
                                {copiedKey === `post-${tx.id}` ? '✅ কপি হয়েছে' : '📄 ফুল কপি'}
                              </button>
                            </div>
                          </div>

                          {tx.description && (
                            <p className="text-[11px] text-slate-600 font-medium bg-white p-2 rounded-xl border border-slate-100">
                              {tx.description}
                            </p>
                          )}

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                            <div>
                              <label className="text-[9.5px] text-slate-500 font-bold block">কমিশন (৳)</label>
                              <input
                                type="number"
                                value={extraComm}
                                onChange={(e) => setTxCommissionMap({ ...txCommissionMap, [tx.id]: Number(e.target.value) || 0 })}
                                className="w-full p-1.5 bg-white border border-slate-200 rounded-lg font-mono font-black"
                              />
                            </div>
                            <div>
                              <label className="text-[9.5px] text-slate-500 font-bold block">ক্যাশব্যাক (৳)</label>
                              <input
                                type="number"
                                value={appCb}
                                onChange={(e) => setTxCashbackMap({ ...txCashbackMap, [tx.id]: Number(e.target.value) || 0 })}
                                className="w-full p-1.5 bg-white border border-slate-200 rounded-lg font-mono font-black"
                              />
                            </div>
                            <button
                              type="button"
                              onClick={async () => {
                                if (handleApproveTransaction) {
                                  await handleApproveTransaction({
                                    ...tx,
                                    extraCommission: extraComm,
                                    approvedCashback: appCb,
                                    receiptNo: tx.receiptNo || `REC-${Math.floor(100000 + Math.random() * 900000)}`
                                  });
                                  showToast('অর্ডার অনুমোদন সম্পন্ন হয়েছে!');
                                } else {
                                  showToast('অনুমোদন সিস্টেম সংযুক্ত নেই।', 'error');
                                }
                              }}
                              className="py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl flex items-center justify-center gap-1 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" /> অনুমোদন
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                if (handleRejectTransaction) {
                                  await handleRejectTransaction(tx.docId || tx.id);
                                  showToast('অর্ডার বাতিল করা হয়েছে!', 'info');
                                } else {
                                  showToast('বাতিল সিস্টেম সংযুক্ত নেই।', 'error');
                                }
                              }}
                              className="py-2 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 font-black rounded-xl flex items-center justify-center gap-1 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" /> বাতিল
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* MODAL 9: TELECOM HISTORY & MEMBER BALANCE ADJUST                  */}
      {/* ================================================================= */}
      <AnimatePresence>
        {activeModal === 'history_balance' && (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              className="w-full max-w-lg bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl max-h-[92vh] flex flex-col text-left"
            >
              <div className="bg-gradient-to-r from-indigo-700 via-indigo-800 to-slate-900 text-white px-4 py-4 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2">
                  <ClipboardList className="w-5 h-5 text-indigo-200" />
                  <div>
                    <h3 className="text-sm font-black">টেলিকম খতিয়ান ও ব্যালেন্স সমন্বয়</h3>
                    <p className="text-[10px] text-indigo-200 font-medium">সব লেনদেন দেখুন ও সদস্যের ব্যালেন্স যোগ/কর্তন করুন</p>
                  </div>
                </div>
                <button type="button" onClick={() => setActiveModal(null)} className="p-1.5 bg-white/15 rounded-full cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex gap-2 p-2 bg-slate-100 border-b border-slate-200 shrink-0 text-xs font-black">
                <button
                  type="button"
                  onClick={() => setHistoryModalTab('logs')}
                  className={`flex-1 py-2 rounded-xl cursor-pointer ${
                    historyModalTab === 'logs' ? 'bg-indigo-700 text-white' : 'text-slate-600'
                  }`}
                >
                  📜 লেনদেনের ইতিহাস ({telecomLogs.length})
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryModalTab('balance')}
                  className={`flex-1 py-2 rounded-xl cursor-pointer ${
                    historyModalTab === 'balance' ? 'bg-indigo-700 text-white' : 'text-slate-600'
                  }`}
                >
                  💸 ব্যালেন্স যোগ / কর্তন
                </button>
              </div>

              <div className="p-4 overflow-y-auto flex-1 space-y-3 text-xs">
                {historyModalTab === 'logs' ? (
                  <>
                    <div className="flex gap-2">
                      <div className="relative flex-1">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                        <input
                          type="text"
                          value={searchTxQuery}
                          onChange={(e) => setSearchTxQuery(e.target.value)}
                          placeholder="নাম, আইডি, নম্বর বা পরিমাণ খুঁজুন..."
                          className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-bold"
                        />
                      </div>
                      <select
                        value={filterTxStatus}
                        onChange={(e) => setFilterTxStatus(e.target.value as any)}
                        className="px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl font-bold"
                      >
                        <option value="all">সব</option>
                        <option value="success">সফল</option>
                        <option value="pending">পেন্ডিং</option>
                        <option value="failed">ব্যর্থ</option>
                      </select>
                    </div>

                    {telecomLogs.length === 0 ? (
                      <p className="text-center py-12 text-slate-400 font-bold">কোনো লেনদেন পাওয়া যায়নি।</p>
                    ) : (
                      <div className="space-y-2.5">
                        {telecomLogs.slice(0, 80).map((tx, idx) => (
                          <div
                            key={`${tx.docId || tx.id}-${idx}`}
                            className="p-3 bg-white border border-slate-200 rounded-2xl flex justify-between items-start gap-3"
                          >
                            <div className="space-y-1 min-w-0">
                              <span className="font-black text-slate-900 block truncate">
                                {tx.typeLabel || 'মোবাইল রিচার্জ'} • {tx.userName}
                              </span>
                              <span className="text-[10px] text-slate-400 font-mono block">
                                {tx.createdAt ? new Date(tx.createdAt).toLocaleString('bn-BD') : ''}
                              </span>
                              <p className="text-[11px] text-slate-600 font-medium">{tx.description}</p>
                            </div>
                            <div className="text-right shrink-0">
                              <span className="font-mono font-black text-sm text-indigo-700 block">৳{tx.amount}</span>
                              <span
                                className={`inline-block text-[9px] font-black px-2 py-0.5 mt-1 rounded-md border ${
                                  tx.status === 'success' || tx.status === 'approved'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : tx.status === 'pending'
                                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                                    : 'bg-rose-50 text-rose-700 border-rose-200'
                                }`}
                              >
                                {tx.status === 'success' || tx.status === 'approved'
                                  ? 'সফল'
                                  : tx.status === 'pending'
                                  ? 'অপেক্ষমাণ'
                                  : 'বাতিল'}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <form onSubmit={handleAdjustBalanceSubmit} className="space-y-3.5">
                    <div>
                      <label className="block text-[10.5px] font-black text-slate-600 mb-1">সদস্য খুঁজুন (নাম / ফোন / আইডি)</label>
                      <input
                        type="text"
                        value={searchMemberQuery}
                        onChange={(e) => setSearchMemberQuery(e.target.value)}
                        placeholder="সদস্য সার্চ করুন..."
                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold mb-2"
                      />
                      <select
                        required
                        value={adjustTargetUid}
                        onChange={(e) => setAdjustTargetUid(e.target.value)}
                        className="w-full p-2.5 bg-white border border-slate-300 rounded-xl font-bold"
                      >
                        <option value="">-- সদস্য নির্বাচন করুন --</option>
                        {filteredMembers.map((m) => (
                          <option key={m.uid} value={m.uid}>
                            {m.name} ({m.memberId || m.phone}) — মেইন: ৳{getEffectiveBalance(m)}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setAdjustActionType('bonus')}
                        className={`py-2.5 rounded-xl font-black border cursor-pointer ${
                          adjustActionType === 'bonus' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-slate-50 text-slate-600 border-slate-200'
                        }`}
                      >
                        ➕ টাকা যোগ (বোনাস)
                      </button>
                      <button
                        type="button"
                        onClick={() => setAdjustActionType('deduct')}
                        className={`py-2.5 rounded-xl font-black border cursor-pointer ${
                          adjustActionType === 'deduct' ? 'bg-rose-600 text-white border-rose-600' : 'bg-slate-50 text-slate-600 border-slate-200'
                        }`}
                      >
                        ➖ টাকা কর্তন
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-black text-slate-600 mb-1">ওয়ালেট</label>
                        <select
                          value={adjustWalletType}
                          onChange={(e) => setAdjustWalletType(e.target.value as any)}
                          className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold"
                        >
                          <option value="balance">মেইন ওয়ালেট</option>
                          <option value="telecomBalance">টেলিকম ব্যালেন্স</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-black text-slate-600 mb-1">পরিমাণ (৳)</label>
                        <input
                          type="number"
                          required
                          min={1}
                          value={adjustAmount}
                          onChange={(e) => setAdjustAmount(e.target.value)}
                          placeholder="100"
                          className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-black"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-black text-slate-600 mb-1">কারণ / নোট (সদস্যের নোটিফিকেশনে যাবে) *</label>
                      <input
                        type="text"
                        required
                        value={adjustReason}
                        onChange={(e) => setAdjustReason(e.target.value)}
                        placeholder="যেমন: রিচার্জ ক্যাশব্যাক বোনাস / ভুল রিচার্জ সমন্বয়"
                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-bold"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={saving}
                      className="w-full py-3 bg-indigo-700 hover:bg-indigo-800 text-white font-black rounded-xl shadow-md cursor-pointer"
                    >
                      {saving ? 'প্রসেস হচ্ছে...' : 'ব্যালেন্স আপডেট ও নোটিফিকেশন পাঠান'}
                    </button>
                  </form>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ================================================================= */}
      {/* IN-APP CONFIRMATION DIALOG (ZERO window.confirm)                  */}
      {/* ================================================================= */}
      <AnimatePresence>
        {confirmState && (
          <div className="fixed inset-0 z-[110] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.92, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.92, opacity: 0 }}
              className="w-full max-w-sm bg-white rounded-3xl p-5 space-y-4 shadow-2xl text-left"
            >
              <h4 className="text-sm font-black text-slate-900">{confirmState.title}</h4>
              <p className="text-xs font-bold text-slate-600 leading-relaxed">{confirmState.message}</p>
              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setConfirmState(null)}
                  className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-black rounded-xl text-xs cursor-pointer"
                >
                  না, বাতিল
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const fn = confirmState.onConfirm;
                    setConfirmState(null);
                    await fn();
                  }}
                  className={`flex-1 py-2.5 text-white font-black rounded-xl text-xs cursor-pointer ${
                    confirmState.danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-indigo-600 hover:bg-indigo-700'
                  }`}
                >
                  {confirmState.confirmLabel || 'নিশ্চিত করুন'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
