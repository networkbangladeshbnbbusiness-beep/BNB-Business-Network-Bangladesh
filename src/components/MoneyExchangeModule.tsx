import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { X, Bell, Megaphone, ShieldCheck, Clock, CheckCircle, CheckCircle2, AlertCircle, Lock, HelpCircle, FileText, ArrowRight, Copy, Loader2, Check, Plus, Edit3, Search, ArrowLeftRight, Sparkles, MessageCircle, Send } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { User as UserType, AppConfig } from '../types';
import { db } from '../lib/firebase';
import { collection, query, onSnapshot, doc, runTransaction, getDocs, where } from 'firebase/firestore';
import { BiometricStatusNotice, useBiometricAutoPrompt } from './BiometricAutoTrigger';
import { consumeServerActionToken, hasRealBiometricEnrolled, verifyRealBiometric } from '../lib/biometricAuth';
import { convertBengaliToEnglishDigits, verifyUserPinWithServer } from '../lib/memberUtils';
import { getStoredLanguage } from '../lib/i18n';
import { apiUrl } from '../config/api';
import { getCachedTransactionSecurityMeta } from '../lib/deviceSecurity';

interface MoneyExchangeModuleProps {
  user: UserType;
  onClose?: () => void;
  syncLiveProfile?: () => void;
  appConfig?: AppConfig;
}

export interface TransactionReceipt {
  txnId: string;
  type: 'hold' | 'sent' | 'received' | 'completed' | 'error';
  title: string;
  amount: number;
  senderName: string;
  senderPhone?: string;
  recipientName: string;
  recipientPhone?: string;
  timestamp: string;
  statusBadge: string;
  statusColor: 'emerald' | 'amber' | 'indigo' | 'rose';
  note: string;
  fine?: number;
}

export interface AdminDealPost {
  id: string;
  slotNumber: 1 | 2;
  creatorId: string;
  creatorName: string;
  creatorPhone: string;
  creatorMemberId: string;
  whatsappNumber: string;
  whatsappDisplay?: string;
  giveMethod: string;
  giveAmount: number;
  receiveMethod: string;
  receiveAmount: number;
  note?: string;
  isLocked: boolean;
  activeDealId?: string;
  confirmedRequestId?: string;
  confirmedAt?: string;
  confirmedRequesterUid?: string;
  confirmedRequesterName?: string;
  confirmedRequesterPhone?: string;
  confirmedRequesterMemberId?: string;
  dealStatus: 'available' | 'active';
  createdAt: any;
  updatedAt: any;
  lockedAt?: string;
  lastCompletedAt?: string;
}

export interface AdminDealRequest {
  id: string;
  postId: string;
  postOwnerId: string;
  postOwnerName: string;
  postOwnerPhone?: string;
  postOwnerMemberId?: string;
  postOwnerWhatsapp?: string;
  giveMethod: string;
  giveAmount: number;
  receiveMethod: string;
  receiveAmount: number;
  postSummary: string;
  requesterId: string;
  requesterName: string;
  requesterPhone?: string;
  requesterMemberId?: string;
  status: 'pending' | 'confirmed' | 'rejected' | 'cancelled' | 'completed';
  escrowDealId?: string;
  createdAt: string;
  respondedAt?: string;
  completedAt?: string;
}

const normalizeWhatsappClient = (raw: string): string => {
  const digits = convertBengaliToEnglishDigits(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('880') && digits.length >= 13) return digits;
  if (digits.startsWith('01') && digits.length === 11) return `88${digits}`;
  if (digits.startsWith('1') && digits.length === 10) return `880${digits}`;
  return digits;
};

const buildWhatsappUrl = (raw: string, message?: string): string => {
  const digits = normalizeWhatsappClient(raw);
  if (!digits) return '#';
  const query = message ? `?text=${encodeURIComponent(message)}` : '';
  return `https://wa.me/${digits}${query}`;
};

const formatRemaining15Min = (startIso?: string): { text: string; expired: boolean } => {
  if (!startIso) return { text: '15:00', expired: false };
  const startMs = new Date(startIso).getTime();
  if (!Number.isFinite(startMs)) return { text: '15:00', expired: false };
  const remainingMs = 15 * 60 * 1000 - (Date.now() - startMs);
  if (remainingMs <= 0) return { text: '00:00', expired: true };
  const mins = Math.floor(remainingMs / 60000);
  const secs = Math.floor((remainingMs % 60000) / 1000);
  return {
    text: `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
    expired: false
  };
};

const EXCHANGE_METHODS = ['বিকাশ', 'নগদ', 'রকেট', 'উপায়', 'ব্যাংক', 'সেলফিন', 'মেইন ব্যালেন্স'];

const getMethodBadgeStyle = (method: string): string => {
  const m = (method || '').toLowerCase();
  if (m.includes('বিকাশ') || m.includes('bkash')) return 'bg-pink-600 text-white';
  if (m.includes('নগদ') || m.includes('nagad')) return 'bg-orange-500 text-white';
  if (m.includes('রকেট') || m.includes('rocket')) return 'bg-purple-600 text-white';
  if (m.includes('উপায়') || m.includes('upay')) return 'bg-sky-600 text-white';
  if (m.includes('ব্যাংক') || m.includes('bank')) return 'bg-slate-800 text-white';
  if (m.includes('সেলফিন') || m.includes('cellfin')) return 'bg-emerald-700 text-white';
  if (m.includes('মেইন') || m.includes('balance')) return 'bg-[#015E34] text-white';
  return 'bg-indigo-600 text-white';
};

const safeToMillis = (val: any): number => {
  if (!val) return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val?.toMillis === 'function') return val.toMillis();
  if (typeof val?.seconds === 'number') return val.seconds * 1000;
  const parsed = new Date(val).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
};

const safeFormatDate = (val: any): string => {
  const ms = safeToMillis(val);
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleString('bn-BD', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
  } catch {
    return '';
  }
};

const MoneyExchangeModule: React.FC<MoneyExchangeModuleProps> = ({
  user,
  onClose,
  syncLiveProfile,
  appConfig
}) => {
  // Live user snapshot for real-time balance sync
  const [liveUser, setLiveUser] = useState<UserType>(user);

  // Active deal & history states
  const [activeDeal, setActiveDeal] = useState<any | null>(null);
  const [allActiveLinkedPostIds, setAllActiveLinkedPostIds] = useState<Set<string>>(new Set());
  const [historyDeals, setHistoryDeals] = useState<any[]>([]);
  const [showHistoryModal, setShowHistoryModal] = useState(false);

  // Modal visibility states (no inline forms expanding below top buttons!)
  const [showHoldModal, setShowHoldModal] = useState(false);
  const [showActiveDealModal, setShowActiveDealModal] = useState(false);

  // Zero-Firestore member P2P exchange posts & confirmation handshake
  const [posts, setPosts] = useState<AdminDealPost[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<AdminDealRequest[]>([]);
  const [myRequests, setMyRequests] = useState<AdminDealRequest[]>([]);
  const [activeConfirmedRequests, setActiveConfirmedRequests] = useState<AdminDealRequest[]>([]);
  const [confirmModalReq, setConfirmModalReq] = useState<AdminDealRequest | null>(null);
  const [respondingReqId, setRespondingReqId] = useState<string | null>(null);
  const [requestingPostId, setRequestingPostId] = useState<string | null>(null);
  const [confirmTick, setConfirmTick] = useState(0);
  const seenIncomingIdsRef = useRef<Set<string>>(new Set());

  const [postsLoading, setPostsLoading] = useState(true);
  const [feedTab, setFeedTab] = useState<'all' | 'mine'>('all');
  const [methodFilter, setMethodFilter] = useState<string>('সব মাধ্যম');
  const [searchQuery, setSearchQuery] = useState('');
  const [showPostFormModal, setShowPostFormModal] = useState(false);
  const [editingPost, setEditingPost] = useState<AdminDealPost | null>(null);
  const [isSavingPost, setIsSavingPost] = useState(false);

  // Post form fields (manual empty inputs by default for new posts)
  const [postGiveMethod, setPostGiveMethod] = useState('');
  const [postGiveAmount, setPostGiveAmount] = useState('');
  const [postReceiveMethod, setPostReceiveMethod] = useState('');
  const [postReceiveAmount, setPostReceiveAmount] = useState('');
  const [postWhatsapp, setPostWhatsapp] = useState('');
  const [postNote, setPostNote] = useState('');

  // Linked post/request when starting an escrow deal from a confirmed member post
  const [linkedPostId, setLinkedPostId] = useState<string | null>(null);
  const [linkedRequestId, setLinkedRequestId] = useState<string | null>(null);
  const [linkedConfirmedAt, setLinkedConfirmedAt] = useState<string | null>(null);
  const [linkedPostSummary, setLinkedPostSummary] = useState<AdminDealPost | null>(null);

  // High speed transaction state & custom feedback modals
  const [isProcessing, setIsProcessing] = useState(false);
  const [receiptModal, setReceiptModal] = useState<TransactionReceipt | null>(null);
  const [toastNotice, setToastNotice] = useState<{ text: string; type: 'error' | 'success' | 'info' } | null>(null);
  const [copiedReceipt, setCopiedReceipt] = useState(false);

  // Form states for creating a new deal
  const [recipientInput, setRecipientInput] = useState('');
  const [holdAmountInput, setHoldAmountInput] = useState('');
  const [walletPinInput, setWalletPinInput] = useState('');

  // Recipient resolution states
  const [resolvingRecipient, setResolvingRecipient] = useState(false);
  const [resolvedRecipient, setResolvedRecipient] = useState<{ uid: string; name: string; memberId: string; phone: string } | null>(null);

  // Interactive PIN prompt modal states for action verification
  const [showPinPrompt, setShowPinPrompt] = useState<{ action: 'yes_received' | 'complete'; dealId: string } | null>(null);
  const [actionPin, setActionPin] = useState('');

  // Local state for the countdown timer
  const [timeStr, setTimeStr] = useState('15:00:00');
  const [penaltyText, setPenaltyText] = useState<string | null>(null);

  // Toast Auto-dismiss
  useEffect(() => {
    if (toastNotice) {
      const timer = setTimeout(() => setToastNotice(null), 4000);
      return () => clearTimeout(timer);
    }
  }, [toastNotice]);

  // Fetch real-time updates for logged-in user
  useEffect(() => {
    if (!user.uid) return;
    const unsub = onSnapshot(doc(db, 'users', user.uid), (snap) => {
      if (snap.exists()) {
        setLiveUser({ uid: snap.id, ...snap.data() } as UserType);
      }
    });
    return unsub;
  }, [user.uid]);

  // Recipient live resolution debouncer (Optimized for instant 300ms speed!)
  useEffect(() => {
    const cleaned = recipientInput.trim();
    if (cleaned.length < 5) {
      setResolvedRecipient(null);
      return;
    }
    setResolvingRecipient(true);
    const resolveUser = async () => {
      try {
        const usersRef = collection(db, 'users');
        // Resolve by phone number
        const qPhone = query(usersRef, where('phone', '==', cleaned));
        const snapPhone = await getDocs(qPhone);
        if (!snapPhone.empty) {
          const data = snapPhone.docs[0].data();
          setResolvedRecipient({
            uid: snapPhone.docs[0].id,
            name: data.name || 'অজ্ঞাত সদস্য',
            memberId: data.memberId || 'N/A',
            phone: data.phone || cleaned
          });
          return;
        }

        // Resolve by Member ID
        const qMem = query(usersRef, where('memberId', '==', cleaned));
        const snapMem = await getDocs(qMem);
        if (!snapMem.empty) {
          const data = snapMem.docs[0].data();
          setResolvedRecipient({
            uid: snapMem.docs[0].id,
            name: data.name || 'অজ্ঞাত সদস্য',
            memberId: data.memberId || cleaned,
            phone: data.phone || ''
          });
          return;
        }
        setResolvedRecipient(null);
      } catch (err) {
        console.error('Error resolving recipient:', err);
      } finally {
        setResolvingRecipient(false);
      }
    };

    const timer = setTimeout(() => {
      resolveUser();
    }, 300); // 300ms for high-speed resolution
    return () => clearTimeout(timer);
  }, [recipientInput]);

  // Listen to safe deals (escrow deals) in real-time
  useEffect(() => {
    const q = query(
      collection(db, 'exchange_orders'),
      where('type', '==', 'safe_deal')
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const deals = snapshot.docs.map(d => ({
        id: d.id,
        ...d.data()
      })) as any[];

      // Track all active escrow deals linked to member exchange posts so posts lock accurately in real-time
      const activeLinkedIds = new Set<string>();
      deals.forEach(d => {
        if (d.linkedPostId && d.status !== 'completed' && d.status !== 'cancelled') {
          activeLinkedIds.add(String(d.linkedPostId));
        }
      });
      setAllActiveLinkedPostIds(activeLinkedIds);

      // Filter active deal involving current user
      const userActive = deals.find(d =>
        (d.creatorId === user.uid || d.recipientUid === user.uid || d.recipientPhone === user.phone || d.recipientPhone === user.memberId) &&
        d.status !== 'completed' && d.status !== 'cancelled'
      );

      setActiveDeal(userActive || null);

      // Save history deals
      const userHistory = deals.filter(d =>
        (d.creatorId === user.uid || d.recipientUid === user.uid || d.recipientPhone === user.phone || d.recipientPhone === user.memberId) &&
        d.status === 'completed'
      );
      // Sort newest first
      userHistory.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      setHistoryDeals(userHistory);
    }, (err) => {
      console.error('Error listening to safe deals:', err);
    });

    return () => unsubscribe();
  }, [user.uid, user.phone, user.memberId]);

  // Fetch peer-to-peer member exchange posts & confirmation requests from ZERO-FIRESTORE server API
  const fetchAdminDealPosts = useCallback(async () => {
    try {
      const uidParam = encodeURIComponent(liveUser.uid || user.uid || '');
      const resp = await fetch(apiUrl(`/api/admin-deal-posts?uid=${uidParam}`), { cache: 'no-store' });
      const data = await resp.json();
      if (data && data.ok) {
        const nextPosts = Array.isArray(data.posts) ? (data.posts as AdminDealPost[]) : [];
        const nextIncoming = Array.isArray(data.incomingRequests) ? (data.incomingRequests as AdminDealRequest[]) : [];
        const nextMyReqs = Array.isArray(data.myRequests) ? (data.myRequests as AdminDealRequest[]) : [];
        const nextConfirmed = Array.isArray(data.activeConfirmedRequests) ? (data.activeConfirmedRequests as AdminDealRequest[]) : [];

        setPosts(nextPosts);
        setIncomingRequests(nextIncoming);
        setMyRequests(nextMyReqs);
        setActiveConfirmedRequests(nextConfirmed);

        // Automatically pop up the confirmation modal for the post owner when a NEW deal request arrives!
        for (const r of nextIncoming) {
          if (!seenIncomingIdsRef.current.has(r.id)) {
            seenIncomingIdsRef.current.add(r.id);
            setConfirmModalReq(prev => prev || r);
          }
        }
      }
    } catch (err) {
      console.error('Error fetching zero-Firestore admin deal posts:', err);
    } finally {
      setPostsLoading(false);
    }
  }, [liveUser.uid, user.uid]);

  useEffect(() => {
    void fetchAdminDealPosts();
    const timer = setInterval(() => {
      void fetchAdminDealPosts();
    }, 4000);
    return () => clearInterval(timer);
  }, [fetchAdminDealPosts]);

  // 1-second ticker for confirmed-deal 15-minute countdown badges
  useEffect(() => {
    if (activeConfirmedRequests.length === 0) return;
    const t = setInterval(() => setConfirmTick(v => v + 1), 1000);
    return () => clearInterval(t);
  }, [activeConfirmedRequests.length]);

  // Countdown timer clock ticking system
  useEffect(() => {
    if (!activeDeal) {
      setTimeStr('15:00:00');
      setPenaltyText(null);
      return;
    }

    const interval = setInterval(() => {
      const startMs = new Date(activeDeal.createdAt).getTime();
      const elapsedMs = Date.now() - startMs;
      const limitMs = 15 * 60 * 1000; // 15 Minutes
      const remainingMs = limitMs - elapsedMs;

      if (remainingMs > 0) {
        const mins = Math.floor(remainingMs / 60000);
        const secs = Math.floor((remainingMs % 60000) / 1000);
        const centis = Math.floor((remainingMs % 1000) / 10);

        const mStr = mins.toString().padStart(2, '0');
        const sStr = secs.toString().padStart(2, '0');
        const cStr = centis.toString().padStart(2, '0');

        setTimeStr(`${mStr}:${sStr}:${cStr}`);
        setPenaltyText(null);
      } else {
        // Limit exceeded, calculate penalty: 1 Taka per extra minute
        setTimeStr('00:00:00');
        const extraMins = Math.floor(Math.abs(remainingMs) / 60000);
        const penaltyAmount = extraMins + 1; // At least 1 Taka for the first extra minute
        setPenaltyText(`নির্ধারিত 15 মিনিট সময় অতিক্রম হয়েছে! জরিমানা: ৳${penaltyAmount} (প্রতি অতিরিক্ত মিনিটে 1 টাকা)`);
      }
    }, 100);

    return () => clearInterval(interval);
  }, [activeDeal]);

  // Helper to format date & time in Bengali
  const getFormattedNow = () => {
    return new Date().toLocaleString('bn-BD', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    });
  };

  // 🟢 STEP 1: BNB ডিল হোল্ড (Create a New Escrow Deal)
  const handleCreateDeal = async () => {
    if (activeDeal) {
      setToastNotice({ text: 'দুঃখিত, ইতিমধ্যে একটি নিরাপদ এক্সচেঞ্জ ডিল সচল রয়েছে! নতুন ডিল শুরু করার আগে বর্তমান ডিলটি সম্পন্ন করুন।', type: 'error' });
      return;
    }

    const holdAmount = Number(holdAmountInput);
    if (isNaN(holdAmount) || holdAmount <= 0) {
      setToastNotice({ text: 'দয়া করে সঠিক হোল্ড পরিমাণ উল্লেখ করুন!', type: 'error' });
      return;
    }

    if (!resolvedRecipient) {
      setToastNotice({ text: 'দয়া করে সঠিক প্রাপকের BNB অ্যাপে নিবন্ধিত মোবাইল নম্বর বা মেম্বার আইডি দিন!', type: 'error' });
      return;
    }

    if ((liveUser.balance || 0) < holdAmount) {
      setToastNotice({ text: `দুঃখিত, আপনার মেইন ব্যালেন্সে পর্যাপ্ত টাকা নেই! বর্তমান ব্যালেন্স: ৳${(liveUser.balance || 0).toLocaleString()}`, type: 'error' });
      return;
    }

    const actionType = 'exchange_create_deal';
    const actionPayload = { recipientUid: resolvedRecipient.uid, holdAmount };
    const cleanPin = convertBengaliToEnglishDigits(walletPinInput).replace(/\D/g, '').trim();

    if (!cleanPin) {
      if (hasRealBiometricEnrolled(liveUser)) {
        await handleCreateDealBiometric();
      } else {
        setToastNotice({ text: 'দয়া করে আপনার ৪ ডিজিটের ওয়ালেট পিন নম্বরটি প্রদান করুন!', type: 'error' });
      }
      return;
    }

    setIsProcessing(true);
    const pinCheck = await verifyUserPinWithServer(liveUser, cleanPin, { actionType, actionPayload });
    if (!pinCheck.verified) {
      setIsProcessing(false);
      setToastNotice({ text: pinCheck.error || 'দুঃখিত, আপনার ওয়ালেট পিন নম্বরটি সঠিক নয়!', type: 'error' });
      return;
    }
    if (pinCheck.actionToken) {
      const tokRes = await consumeServerActionToken(liveUser.uid, pinCheck.actionToken, actionType, actionPayload);
      if (!tokRes.ok) {
        setIsProcessing(false);
        setToastNotice({ text: tokRes.error || 'ভেরিফিকেশন টোকেন যাচাই ব্যর্থ হয়েছে।', type: 'error' });
        return;
      }
    }

    await executeCreateDeal(holdAmount);
  };

  const handleCreateDealBiometric = async () => {
    if (activeDeal) {
      setToastNotice({ text: 'দুঃখিত, ইতিমধ্যে একটি নিরাপদ এক্সচেঞ্জ ডিল সচল রয়েছে!', type: 'error' });
      return;
    }
    const holdAmount = Number(holdAmountInput);
    if (isNaN(holdAmount) || holdAmount <= 0 || !resolvedRecipient) {
      setToastNotice({ text: 'বায়োমেট্রিক যাচাইয়ের আগে সঠিক প্রাপক ও হোল্ড পরিমাণ লিখুন।', type: 'error' });
      return;
    }
    if ((liveUser.balance || 0) < holdAmount) {
      setToastNotice({ text: `দুঃখিত, আপনার মেইন ব্যালেন্সে পর্যাপ্ত টাকা নেই!`, type: 'error' });
      return;
    }

    setIsProcessing(true);
    try {
      const actionPayload = { recipientUid: resolvedRecipient.uid, holdAmount };
      const bioRes = await verifyRealBiometric(liveUser, getStoredLanguage(), {
        actionType: 'exchange_create_deal',
        actionPayload
      });
      if (!bioRes.verified) {
        setToastNotice({ text: bioRes.message || 'ফিঙ্গারপ্রিন্ট যাচাই সম্পন্ন হয়নি। ৪ সংখ্যার পিন দিন।', type: 'error' });
        setIsProcessing(false);
        return;
      }
      if (bioRes.actionToken) {
        const tokRes = await consumeServerActionToken(liveUser.uid, bioRes.actionToken, 'exchange_create_deal', actionPayload);
        if (!tokRes.ok) {
          setToastNotice({ text: tokRes.error || 'বায়োমেট্রিক টোকেন যাচাই ব্যর্থ হয়েছে। ৪ সংখ্যার পিন দিন।', type: 'error' });
          setIsProcessing(false);
          return;
        }
      }
      await executeCreateDeal(holdAmount);
    } catch {
      setToastNotice({ text: 'বায়োমেট্রিক যাচাই করা যায়নি। পিন ব্যবহার করুন।', type: 'error' });
      setIsProcessing(false);
    }
  };

  // Check if a post is currently locked by a confirmed deal or active escrow deal
  const isPostLocked = (post: AdminDealPost): boolean => {
    return Boolean(post.isLocked) || post.dealStatus === 'active' || allActiveLinkedPostIds.has(post.id);
  };

  // Current user's lifetime posts (max 2 ever)
  const myPosts = useMemo(() => {
    return posts.filter(p => p.creatorId === liveUser.uid);
  }, [posts, liveUser.uid]);

  const hasUsedSlot1 = myPosts.some(p => p.id === `${liveUser.uid}_slot_1` || p.slotNumber === 1);
  const hasUsedSlot2 = myPosts.some(p => p.id === `${liveUser.uid}_slot_2` || p.slotNumber === 2);
  const usedLifetimeSlots = (hasUsedSlot1 ? 1 : 0) + (hasUsedSlot2 ? 1 : 0);
  const canCreateNewPost = usedLifetimeSlots < 2;

  const filteredPosts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return posts.filter(post => {
      if (feedTab === 'mine' && post.creatorId !== liveUser.uid) return false;
      if (methodFilter !== 'সব মাধ্যম') {
        const gm = (post.giveMethod || '').toLowerCase();
        const rm = (post.receiveMethod || '').toLowerCase();
        const mf = methodFilter.toLowerCase();
        if (!gm.includes(mf) && !rm.includes(mf)) return false;
      }
      if (q) {
        const hay = `${post.giveMethod} ${post.receiveMethod} ${post.giveAmount} ${post.receiveAmount} ${post.note || ''} ${post.creatorName || ''} ${post.creatorMemberId || ''} ${post.whatsappDisplay || post.whatsappNumber || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [posts, feedTab, methodFilter, searchQuery, liveUser.uid]);

  const openCreatePostModal = () => {
    if (!canCreateNewPost) {
      setToastNotice({ text: 'আপনার সারা জীবনের সর্বোচ্চ ২টি পোস্টের সীমা পূর্ণ হয়েছে! আগের পোস্ট এডিট করে ব্যবহার করুন।', type: 'error' });
      return;
    }
    setEditingPost(null);
    setPostGiveMethod('');
    setPostGiveAmount('');
    setPostReceiveMethod('');
    setPostReceiveAmount('');
    setPostWhatsapp('');
    setPostNote('');
    setShowPostFormModal(true);
  };

  const openEditPostModal = (post: AdminDealPost) => {
    if (post.creatorId !== liveUser.uid) return;
    if (isPostLocked(post)) {
      setToastNotice({ text: 'এই পোস্টে কনফার্ম করা ডিল চলছে! লেনদেন সম্পূর্ণ না হওয়া পর্যন্ত এডিট করা যাবে না।', type: 'error' });
      return;
    }
    setEditingPost(post);
    setPostGiveMethod(post.giveMethod || '');
    setPostGiveAmount(post.giveAmount ? String(post.giveAmount) : '');
    setPostReceiveMethod(post.receiveMethod || '');
    setPostReceiveAmount(post.receiveAmount ? String(post.receiveAmount) : '');
    setPostWhatsapp(post.whatsappDisplay || post.whatsappNumber || '');
    setPostNote(post.note || '');
    setShowPostFormModal(true);
  };

  const handleSavePost = async () => {
    const giveM = postGiveMethod.trim();
    const recvM = postReceiveMethod.trim();
    const giveAmt = Number(convertBengaliToEnglishDigits(postGiveAmount));
    const recvAmt = Number(convertBengaliToEnglishDigits(postReceiveAmount));
    const waClean = normalizeWhatsappClient(postWhatsapp);
    const noteClean = postNote.trim().slice(0, 250);

    if (!giveM || !recvM) {
      setToastNotice({ text: 'দিবেন এবং নিবেন — দুটি পেমেন্ট মাধ্যমই সিলেক্ট করুন!', type: 'error' });
      return;
    }
    if (!Number.isFinite(giveAmt) || giveAmt <= 0 || !Number.isFinite(recvAmt) || recvAmt <= 0) {
      setToastNotice({ text: 'সঠিক টাকার পরিমাণ লিখুন!', type: 'error' });
      return;
    }
    if (!waClean || waClean.length < 10 || waClean.length > 16) {
      setToastNotice({ text: 'সঠিক হোয়াটসঅ্যাপ কন্টাক্ট নাম্বার দেওয়া বাধ্যতামূলক! (কমপক্ষে ১০ সংখ্যার নাম্বার দিন)', type: 'error' });
      return;
    }

    setIsSavingPost(true);
    try {
      const resp = await fetch(apiUrl('/api/admin-deal-posts/save'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          postId: editingPost?.id || undefined,
          uid: liveUser.uid,
          name: liveUser.name || 'সদস্য',
          phone: liveUser.phone || '',
          memberId: liveUser.memberId || '',
          whatsappNumber: postWhatsapp.trim(),
          giveMethod: giveM,
          giveAmount: giveAmt,
          receiveMethod: recvM,
          receiveAmount: recvAmt,
          note: noteClean
        })
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || 'পোস্ট সংরক্ষণ করা যায়নি।');
      }

      setToastNotice({
        text: editingPost
          ? 'পোস্ট সফলভাবে আপডেট হয়েছে এবং সবার উপরে চলে গেছে!'
          : 'নতুন এক্সচেঞ্জ পোস্ট সফলভাবে প্রকাশিত হয়েছে!',
        type: 'success'
      });
      setShowPostFormModal(false);
      setEditingPost(null);
      await fetchAdminDealPosts();
    } catch (err: any) {
      console.error('Error saving admin deal post:', err);
      setToastNotice({ text: err.message || 'পোস্ট সংরক্ষণ করা যায়নি।', type: 'error' });
    } finally {
      setIsSavingPost(false);
    }
  };

  // Step 1 of Handshake: Requester taps "ডিল করুন" -> sends confirmation request to post owner (ZERO Firestore!)
  const handleStartDealFromPost = async (post: AdminDealPost) => {
    if (post.creatorId === liveUser.uid) {
      openEditPostModal(post);
      return;
    }
    if (isPostLocked(post)) {
      const myConfirmed = activeConfirmedRequests.find(
        r => r.postId === post.id && r.requesterId === liveUser.uid && r.status === 'confirmed'
      );
      if (myConfirmed && !myConfirmed.escrowDealId) {
        openEscrowHoldFromConfirmed(myConfirmed, post);
        return;
      }
      setToastNotice({ text: 'এই পোস্টে ইতিমধ্যে একটি কনফার্মড এডমিন ডিল চলছে!', type: 'error' });
      return;
    }
    if (activeDeal) {
      setToastNotice({ text: 'আপনার ইতিমধ্যে একটি সচল এডমিন ডিল রয়েছে! আগে সেটি সম্পন্ন করুন।', type: 'info' });
      setShowActiveDealModal(true);
      return;
    }

    setRequestingPostId(post.id);
    try {
      const resp = await fetch(apiUrl('/api/admin-deal-posts/request'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          postId: post.id,
          uid: liveUser.uid,
          name: liveUser.name || 'সদস্য',
          phone: liveUser.phone || '',
          memberId: liveUser.memberId || ''
        })
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || 'অনুরোধ পাঠানো যায়নি।');
      }
      setToastNotice({
        text: data.alreadyPending
          ? 'আপনার অনুরোধ ইতিমধ্যে পোস্টদাতার কাছে পাঠানো আছে — অনুমতির অপেক্ষা করুন!'
          : 'পোস্টদাতার কাছে কনফার্মেশন মেসেজ পাঠানো হয়েছে! তিনি অনুমতি দিলেই ১৫ মিনিটের এডমিন ডিল শুরু হবে।',
        type: 'success'
      });
      await fetchAdminDealPosts();
    } catch (err: any) {
      setToastNotice({ text: err.message || 'অনুরোধ পাঠানো যায়নি।', type: 'error' });
    } finally {
      setRequestingPostId(null);
    }
  };

  // Poster responds "কনফার্ম করুন" / "বাতিল করুন" (or requester cancels pending/unfunded confirmed)
  const handleRespondDealRequest = async (reqItem: AdminDealRequest, decision: 'confirm' | 'reject' | 'cancel') => {
    setRespondingReqId(reqItem.id);
    try {
      const resp = await fetch(apiUrl('/api/admin-deal-posts/respond'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: reqItem.id,
          uid: liveUser.uid,
          decision
        })
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || 'সিদ্ধান্ত সংরক্ষণ করা যায়নি।');
      }
      if (decision === 'confirm') {
        setToastNotice({
          text: 'ডিল কনফার্ম হয়েছে! ১৫ মিনিটের মধ্যে লেনদেন সম্পন্ন করুন। শেষ না হওয়া পর্যন্ত পোস্টটি এডিট করা যাবে না।',
          type: 'success'
        });
      } else if (decision === 'reject') {
        setToastNotice({ text: 'ডিল অনুরোধ বাতিল করা হয়েছে।', type: 'info' });
      } else {
        setToastNotice({ text: 'ডিল বাতিল করা হয়েছে এবং পোস্ট পুনরায় আনলক হয়েছে।', type: 'info' });
      }
      setConfirmModalReq(null);
      await fetchAdminDealPosts();
    } catch (err: any) {
      setToastNotice({ text: err.message || 'সিদ্ধান্ত সংরক্ষণ করা যায়নি।', type: 'error' });
    } finally {
      setRespondingReqId(null);
    }
  };

  // Open escrow hold modal pre-filled from a poster-CONFIRMED deal request
  const openEscrowHoldFromConfirmed = (reqItem: AdminDealRequest, postObj?: AdminDealPost) => {
    if (activeDeal) {
      setShowActiveDealModal(true);
      return;
    }
    const postMatch = postObj || posts.find(p => p.id === reqItem.postId) || null;
    const targetIdentifier = (reqItem.postOwnerMemberId || reqItem.postOwnerPhone || postMatch?.creatorMemberId || postMatch?.creatorPhone || '').trim();
    setRecipientInput(targetIdentifier);
    setHoldAmountInput(String(reqItem.giveAmount || postMatch?.giveAmount || ''));
    setWalletPinInput('');
    setLinkedPostId(reqItem.postId);
    setLinkedRequestId(reqItem.id);
    setLinkedConfirmedAt(reqItem.respondedAt || new Date().toISOString());
    setLinkedPostSummary(postMatch);
    setShowHoldModal(true);
  };

  const executeCreateDeal = async (holdAmount: number) => {
    if (!resolvedRecipient) {
      setIsProcessing(false);
      return;
    }
    setIsProcessing(true);
    const txnId = `TXN-BNB-${Math.floor(10000000 + Math.random() * 90000000)}`;
    const activeLinkedPostId = linkedPostId || '';
    const activeLinkedRequestId = linkedRequestId || '';
    const effectiveStartIso = linkedConfirmedAt || new Date().toISOString();
    let createdDealId = '';

    try {
      await runTransaction(db, async (transaction) => {
        const userRef = doc(db, 'users', liveUser.uid);
        const userSnap = await transaction.get(userRef);
        if (!userSnap.exists()) throw new Error('ব্যবহারকারী তথ্য খুঁজে পাওয়া যায়নি!');

        const curBal = userSnap.data().balance || 0;
        const curLock = userSnap.data().lockedBalance || 0;

        if (curBal < holdAmount) throw new Error('পর্যাপ্ত ব্যালেন্স নেই!');

        // Update balances
        transaction.update(userRef, {
          balance: curBal - holdAmount,
          lockedBalance: curLock + holdAmount
        });

        // Create the escrow safe deal document (timer anchored to confirmation time if linked)
        const newDealRef = doc(collection(db, 'exchange_orders'));
        createdDealId = newDealRef.id;
        transaction.set(newDealRef, {
          type: 'safe_deal',
          status: 'hold',
          step: 1,
          amount: holdAmount,
          creatorId: liveUser.uid,
          creatorName: liveUser.name,
          creatorPhone: liveUser.phone,
          recipientPhone: resolvedRecipient.phone || recipientInput.trim(),
          recipientUid: resolvedRecipient.uid,
          recipientName: resolvedRecipient.name,
          linkedPostId: activeLinkedPostId,
          linkedRequestId: activeLinkedRequestId,
          confirmedAt: effectiveStartIso,
          createdAt: effectiveStartIso,
          fine: 0
        });

        // Log transaction history
        const txRef = doc(collection(db, 'transactions'));
        transaction.set(txRef, {
          userId: liveUser.uid,
          userName: liveUser.name,
          memberId: liveUser.memberId || 'MEM',
          type: 'fee_payment',
          typeLabel: 'নিরাপদ লেনদেন হোল্ড',
          amount: holdAmount,
          status: 'success',
          description: `সরাসরি নিরাপদ লেনদেন হোল্ডঃ প্রাপক ${resolvedRecipient.name} (আইডি: ${resolvedRecipient.memberId})। টাকা এসক্রো লক করা হয়েছে।`,
          createdAt: new Date().toISOString(),
          paymentMethod: 'BNB Wallet',
          ...getCachedTransactionSecurityMeta(liveUser)
        });

        // Send Notification to recipient
        const notifRef = doc(collection(db, 'user_notifications'));
        transaction.set(notifRef, {
          userId: resolvedRecipient.uid,
          memberId: resolvedRecipient.memberId,
          title: 'নিরাপদ লেনদেন সুরক্ষায় ফান্ড জমা!',
          body: `${liveUser.name} আপনার নম্বরে ৳${holdAmount.toLocaleString()} টাকার একটি নিরাপদ ডিল ফান্ড বুক করেছেন। আপনি টাকা গ্রহণের পর ডিল রিলিজ হবে।`,
          read: false,
          createdAt: new Date().toISOString(),
          isPersonal: true
        });
      });

      // Attach escrow deal id on zero-Firestore server store (post stays locked until completed)
      if (activeLinkedPostId && createdDealId) {
        fetch(apiUrl('/api/admin-deal-posts/attach-escrow'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            postId: activeLinkedPostId,
            requestId: activeLinkedRequestId || undefined,
            dealId: createdDealId
          })
        }).then(() => void fetchAdminDealPosts()).catch(() => {});
      }

      // Close hold modal & show high-speed digital receipt popup
      setShowHoldModal(false);
      setReceiptModal({
        txnId,
        type: 'hold',
        title: 'নিরাপদ লেনদেন এসক্রো হোল্ড মানি রিসিট',
        amount: holdAmount,
        senderName: liveUser.name || 'সবুজ পক্ষ (দাতা)',
        senderPhone: liveUser.phone || '',
        recipientName: resolvedRecipient.name || 'লাল পক্ষ (প্রাপক)',
        recipientPhone: resolvedRecipient.phone || '',
        timestamp: getFormattedNow(),
        statusBadge: '🟢 এসক্রো ফান্ড লক্ড (স্ট্যাটাস: হোল্ড)',
        statusColor: 'emerald',
        note: 'আলহামদুলিল্লাহ! আপনার নিরাপদ এক্সচেঞ্জ ডিল সফলভাবে শুরু হয়েছে এবং টাকা নিরাপদে BNB হোল্ডে সংরক্ষিত করা হয়েছে।'
      });

      setHoldAmountInput('');
      setRecipientInput('');
      setWalletPinInput('');
      setResolvedRecipient(null);
      setLinkedPostId(null);
      setLinkedRequestId(null);
      setLinkedConfirmedAt(null);
      setLinkedPostSummary(null);
      if (syncLiveProfile) syncLiveProfile();
    } catch (err: any) {
      console.error(err);
      setToastNotice({ text: err.message || 'ডিল শুরু করতে সমস্যা হয়েছে।', type: 'error' });
    } finally {
      setIsProcessing(false);
    }
  };

  // 🔴 STEP 2: টাকা পাঠানো শেষ (Money Sent Confirmation)
  const handleMoneySent = async () => {
    if (!activeDeal) {
      setToastNotice({ text: 'কোনো সচল ডিল খুঁজে পাওয়া যায়নি!', type: 'error' });
      return;
    }

    const isRecipient = activeDeal.recipientUid === liveUser.uid || activeDeal.recipientPhone === liveUser.phone || activeDeal.recipientPhone === liveUser.memberId;
    if (!isRecipient) {
      setToastNotice({ text: 'দুঃখিত, শুধুমাত্র ক্রেতা বা প্রাপক পক্ষ (লাল পক্ষ) টাকা পাঠানো নিশ্চিত করতে পারবেন!', type: 'error' });
      return;
    }

    if (activeDeal.step !== 1) {
      setToastNotice({ text: 'ইতিমধ্যে পরবর্তী ধাপে যাওয়া হয়েছে!', type: 'error' });
      return;
    }

    setIsProcessing(true);
    // Optimistically update local active deal state for <1s instant response
    setActiveDeal(prev => prev ? { ...prev, step: 2, status: 'sent' } : null);

    try {
      await runTransaction(db, async (transaction) => {
        const dealRef = doc(db, 'exchange_orders', activeDeal.id);
        transaction.update(dealRef, {
          step: 2,
          status: 'sent'
        });

        // Send notification to the creator (Green side)
        const notifRef = doc(collection(db, 'user_notifications'));
        transaction.set(notifRef, {
          userId: activeDeal.creatorId,
          memberId: 'MEM',
          title: 'টাকা পাঠানো হয়েছে!',
          body: `${liveUser.name} জানিয়েছেন যে তিনি আপনাকে টাকা পাঠিয়েছেন। দয়া করে ব্যালেন্স পরীক্ষা করে 'হ্যাঁ, পাইছি' বাটনে চাপ দিন।`,
          read: false,
          createdAt: new Date().toISOString(),
          isPersonal: true
        });
      });

      // Instant digital money receipt popup modal
      setReceiptModal({
        txnId: activeDeal.id ? `TXN-BNB-${activeDeal.id.substring(0, 8).toUpperCase()}` : `TXN-BNB-${Math.floor(10000000 + Math.random() * 90000000)}`,
        type: 'sent',
        title: 'টাকা পাঠানো সম্পন্ন মানি রিসিট (Receipt)',
        amount: activeDeal.amount,
        senderName: liveUser.name || 'লাল পক্ষ (প্রাপক)',
        senderPhone: liveUser.phone || '',
        recipientName: activeDeal.creatorName || 'সবুজ পক্ষ (দাতা)',
        recipientPhone: activeDeal.creatorPhone || '',
        timestamp: getFormattedNow(),
        statusBadge: '✅ টাকা পাঠানো সফলভাবে রেকর্ড করা হয়েছে',
        statusColor: 'amber',
        note: 'টাকা পাঠানো সম্পন্ন হওয়ার কথা সফলভাবে রেকর্ড করা হয়েছে। এখন সবুজ পক্ষের নিশ্চিতকরণের জন্য অপেক্ষা করুন।'
      });
    } catch (err: any) {
      console.error(err);
      setToastNotice({ text: 'ব্যর্থ হয়েছে, দয়া করে আবার চেষ্টা করুন।', type: 'error' });
    } finally {
      setIsProcessing(false);
    }
  };

  // 🔵 STEP 3: হ্যাঁ, পাইছি (Received Cash Confirmation)
  const handleConfirmReceived = async () => {
    if (!activeDeal) {
      setToastNotice({ text: 'কোনো সচল ডিল খুঁজে পাওয়া যায়নি!', type: 'error' });
      return;
    }

    const isCreator = activeDeal.creatorId === liveUser.uid;
    if (!isCreator) {
      setToastNotice({ text: 'দুঃখিত, শুধুমাত্র টাকা হোল্ডকারী সবুজ পক্ষ টাকা পাওয়ার বিষয়টি নিশ্চিত করতে পারবেন!', type: 'error' });
      return;
    }

    if (activeDeal.step !== 2) {
      setToastNotice({ text: 'দয়া করে অপেক্ষা করুন! লাল পক্ষ প্রথমে টাকা পাঠানো শেষ করার পর আপনি এই ধাপটি নিশ্চিত করতে পারবেন।', type: 'error' });
      return;
    }

    // Open PIN prompt
    setShowPinPrompt({ action: 'yes_received', dealId: activeDeal.id });
    setActionPin('');
  };

  // 🟠 STEP 4: সম্পূর্ণ (Complete Escrow Deal)
  const handleFinalComplete = async () => {
    if (!activeDeal) {
      setToastNotice({ text: 'কোনো সচল ডিল খুঁজে পাওয়া যায়নি!', type: 'error' });
      return;
    }

    const isRecipient = activeDeal.recipientUid === liveUser.uid || activeDeal.recipientPhone === liveUser.phone || activeDeal.recipientPhone === liveUser.memberId;
    if (!isRecipient) {
      setToastNotice({ text: 'দুঃখিত, শুধুমাত্র লাল পক্ষ লেনদেনটি চূড়ান্ত সম্পন্ন করতে পারবেন!', type: 'error' });
      return;
    }

    if (activeDeal.step !== 3) {
      setToastNotice({ text: 'দয়া করে অপেক্ষা করুন! সবুজ পক্ষ প্রথমে "হ্যাঁ, পাইছি" বাটন প্রেস করার পর আপনি লেনদেন সম্পূর্ণ করতে পারবেন।', type: 'error' });
      return;
    }

    // Open PIN prompt
    setShowPinPrompt({ action: 'complete', dealId: activeDeal.id });
    setActionPin('');
  };

  // Process PIN or Biometric verified actions
  const runPinVerifiedAction = async (promptCtx: { action: 'yes_received' | 'complete'; dealId: string }) => {
    const { action, dealId } = promptCtx;
    setIsProcessing(true);

    try {
      if (action === 'yes_received') {
        // Optimistically update active deal step
        setActiveDeal(prev => prev ? { ...prev, step: 3, status: 'received' } : null);

        await runTransaction(db, async (transaction) => {
          const dealRef = doc(db, 'exchange_orders', dealId);
          transaction.update(dealRef, {
            step: 3,
            status: 'received'
          });

          // Send notification to the recipient (Red side)
          const notifRef = doc(collection(db, 'user_notifications'));
          transaction.set(notifRef, {
            userId: activeDeal.recipientUid,
            memberId: 'MEM',
            title: 'টাকা প্রাপ্তি নিশ্চিত হয়েছে!',
            body: `${liveUser.name} আপনার পেমেন্ট পাওয়ার বিষয়টি নিশ্চিত করেছেন। এবার ডিলটি সম্পন্ন করতে 'সম্পূর্ণ' বাটনে চাপ দিন।`,
            read: false,
            createdAt: new Date().toISOString(),
            isPersonal: true
          });
        });

        // Instant Digital Receipt
        setReceiptModal({
          txnId: activeDeal.id ? `TXN-BNB-${activeDeal.id.substring(0, 8).toUpperCase()}` : `TXN-BNB-${Math.floor(10000000 + Math.random() * 90000000)}`,
          type: 'received',
          title: 'টাকা প্রাপ্তি নিশ্চয়তা মানি রিসিট',
          amount: activeDeal.amount,
          senderName: activeDeal.creatorName,
          senderPhone: activeDeal.creatorPhone,
          recipientName: activeDeal.recipientName,
          recipientPhone: activeDeal.recipientPhone,
          timestamp: getFormattedNow(),
          statusBadge: '✅ টাকা প্রাপ্তি সফলভাবে নিশ্চিত করা হয়েছে',
          statusColor: 'indigo',
          note: 'সফলভাবে টাকা প্রাপ্তির তথ্য নিশ্চিত করা হয়েছে! এখন লাল পক্ষ সম্পূর্ণ করলেই ফান্ড রিলিজ হবে।'
        });
      } else if (action === 'complete') {
        // Calculate penalty/fine if any
        let overtimeFine = 0;
        const startMs = new Date(activeDeal.createdAt).getTime();
        const elapsedMs = Date.now() - startMs;
        const limitMs = 15 * 60 * 1000;
        if (elapsedMs > limitMs) {
          const extraMins = Math.floor((elapsedMs - limitMs) / 60000);
          overtimeFine = extraMins + 1;
        }

        const refundAmount = activeDeal.amount;

        // Optimistically complete deal locally
        setActiveDeal(null);

        await runTransaction(db, async (transaction) => {
          // Get creator user (Green side) to update their balances
          const creatorRef = doc(db, 'users', activeDeal.creatorId);
          const creatorSnap = await transaction.get(creatorRef);
          if (!creatorSnap.exists()) throw new Error('মুল লেনদেনের তথ্য পাওয়া যায়নি!');

          const curBal = creatorSnap.data().balance || 0;
          const curLock = creatorSnap.data().lockedBalance || 0;

          // Release locked balance back to green side's main balance as requested
          transaction.update(creatorRef, {
            lockedBalance: Math.max(0, curLock - refundAmount),
            balance: curBal + refundAmount - overtimeFine
          });

          // Update Deal order status to completed
          const dealRef = doc(db, 'exchange_orders', dealId);
          transaction.update(dealRef, {
            step: 4,
            status: 'completed',
            fine: overtimeFine,
            completedAt: new Date().toISOString()
          });

          // Record transaction log of completion and release back
          const txRef = doc(collection(db, 'transactions'));
          transaction.set(txRef, {
            userId: activeDeal.creatorId,
            userName: activeDeal.creatorName,
            memberId: 'MEM',
            type: 'deposit',
            typeLabel: 'নিরাপদ লেনদেন রিলিজ',
            amount: refundAmount - overtimeFine,
            status: 'success',
            description: `নিরাপদ এক্সচেঞ্জ ডিল সফলভাবে সম্পন্ন ও টাকা রিলিজ। জরিমানা: ৳${overtimeFine}।`,
            createdAt: new Date().toISOString(),
            paymentMethod: 'BNB Wallet',
            ...getCachedTransactionSecurityMeta(user)
          });

          // Notifications to both users
          const notifCreator = doc(collection(db, 'user_notifications'));
          transaction.set(notifCreator, {
            userId: activeDeal.creatorId,
            memberId: 'MEM',
            title: 'নিরাপদ লেনদেন সম্পূর্ণ!',
            body: `আপনার ৳${refundAmount.toLocaleString()} টাকার নিরাপদ লেনদেন ডিলটি সফলভাবে সম্পূর্ণ হয়েছে। ফান্ড রিলিজ হয়ে আপনার মেইন ব্যালেন্সে ফিরেছে।`,
            read: false,
            createdAt: new Date().toISOString(),
            isPersonal: true
          });

          const notifRecipient = doc(collection(db, 'user_notifications'));
          transaction.set(notifRecipient, {
            userId: activeDeal.recipientUid,
            memberId: 'MEM',
            title: 'নিরাপদ লেনদেন সম্পূর্ণ!',
            body: `আপনার এবং ${activeDeal.creatorName} এর মধ্যকার লেনদেনটি চূড়ান্ত সম্পন্ন হয়েছে। আমাদের সাথে থাকার জন্য ধন্যবাদ!`,
            read: false,
            createdAt: new Date().toISOString(),
            isPersonal: true
          });
        });

        // Automatically unlock linked post in zero-Firestore server store so poster can edit again!
        if (activeDeal.linkedPostId || dealId) {
          fetch(apiUrl('/api/admin-deal-posts/complete'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              postId: activeDeal.linkedPostId || '',
              dealId
            })
          }).then(() => void fetchAdminDealPosts()).catch(() => {});
        }

        setShowActiveDealModal(false);

        // High-speed Completion Receipt Modal
        setReceiptModal({
          txnId: activeDeal.id ? `TXN-BNB-${activeDeal.id.substring(0, 8).toUpperCase()}` : `TXN-BNB-${Math.floor(10000000 + Math.random() * 90000000)}`,
          type: 'completed',
          title: 'নিরাপদ লেনদেন চূড়ান্ত রিলিজ মানি রিসিট',
          amount: refundAmount - overtimeFine,
          senderName: activeDeal.creatorName,
          senderPhone: activeDeal.creatorPhone,
          recipientName: activeDeal.recipientName,
          recipientPhone: activeDeal.recipientPhone,
          timestamp: getFormattedNow(),
          statusBadge: '🎉 লেনদেন সম্পূর্ণ ও ফান্ড সফলভাবে রিলিজড',
          statusColor: 'emerald',
          note: 'অভিনন্দন! নিরাপদ লেনদেন ডিলটি সফলভাবে সম্পন্ন হয়েছে এবং হোল্ড ফান্ড রিলিজ করে মেইন ব্যালেন্সে যুক্ত করা হয়েছে।',
          fine: overtimeFine
        });
      }

      setShowPinPrompt(null);
      setActionPin('');
      if (syncLiveProfile) syncLiveProfile();
    } catch (err: any) {
      console.error(err);
      setToastNotice({ text: err.message || 'লেনদেন প্রক্রিয়াকরণে সমস্যা হয়েছে।', type: 'error' });
    } finally {
      setIsProcessing(false);
    }
  };

  const exchangeStepBioPrompt = useBiometricAutoPrompt({
    active: Boolean(showPinPrompt && !isProcessing),
    user: liveUser,
    actionType: showPinPrompt ? `exchange_${showPinPrompt.action}` : 'exchange_step',
    actionPayload: { dealId: showPinPrompt?.dealId || '' },
    onVerified: async (res) => {
      if (!showPinPrompt) return;
      const actionType = `exchange_${showPinPrompt.action}`;
      const actionPayload = { dealId: showPinPrompt.dealId };
      if (res.actionToken) {
        const tokRes = await consumeServerActionToken(liveUser.uid, res.actionToken, actionType, actionPayload);
        if (!tokRes.ok) {
          setToastNotice({ text: tokRes.error || 'বায়োমেট্রিক টোকেন যাচাই ব্যর্থ হয়েছে। ৪ সংখ্যার পিন দিন।', type: 'error' });
          return;
        }
      }
      await runPinVerifiedAction(showPinPrompt);
    }
  });

  const executePinVerifiedAction = async () => {
    if (!showPinPrompt) return;
    const cleanPin = convertBengaliToEnglishDigits(actionPin).replace(/\D/g, '').trim();
    if (!cleanPin) {
      if (exchangeStepBioPrompt.enrolled) {
        await exchangeStepBioPrompt.retryBiometric();
      } else {
        setToastNotice({ text: 'দয়া করে আপনার ৪ সংখ্যার ওয়ালেট পিন লিখুন!', type: 'error' });
      }
      return;
    }
    const actionType = `exchange_${showPinPrompt.action}`;
    const actionPayload = { dealId: showPinPrompt.dealId };
    setIsProcessing(true);
    const pinCheck = await verifyUserPinWithServer(liveUser, cleanPin, { actionType, actionPayload });
    if (!pinCheck.verified) {
      setIsProcessing(false);
      setToastNotice({ text: pinCheck.error || 'দুঃখিত, আপনার প্রবেশ করানো পিন নম্বরটি সঠিক নয়!', type: 'error' });
      return;
    }
    if (pinCheck.actionToken) {
      const tokRes = await consumeServerActionToken(liveUser.uid, pinCheck.actionToken, actionType, actionPayload);
      if (!tokRes.ok) {
        setIsProcessing(false);
        setToastNotice({ text: tokRes.error || 'ভেরিফিকেশন টোকেন যাচাই ব্যর্থ হয়েছে।', type: 'error' });
        return;
      }
    }
    await runPinVerifiedAction(showPinPrompt);
  };

  // Copy receipt to clipboard
  const copyReceiptToClipboard = () => {
    if (!receiptModal) return;
    const text = `=================================\n   BNB ডিজিটাল মানি এক্সচেঞ্জ রিসিট\n=================================\nরিসিট শিরোনাম: ${receiptModal.title}\nট্রানজেকশন নম্বর: ${receiptModal.txnId}\nটাকার পরিমাণ: ৳${receiptModal.amount.toLocaleString('bn-BD')}\nলেনদেনের তারিখ ও সময়: ${receiptModal.timestamp}\nবর্তমান স্ট্যাটাস: ${receiptModal.statusBadge}\nসবুজ পক্ষ (দাতা): ${receiptModal.senderName} (${receiptModal.senderPhone || 'N/A'})\nলাল পক্ষ (প্রাপক): ${receiptModal.recipientName} (${receiptModal.recipientPhone || 'N/A'})\nবিবরণ: ${receiptModal.note}\n=================================\nBNB Business Network Gateway`;

    navigator.clipboard.writeText(text);
    setCopiedReceipt(true);
    setTimeout(() => setCopiedReceipt(false), 3000);
  };

  // Helper values for current role
  const isCreator = activeDeal?.creatorId === liveUser.uid;
  const isRecipient = activeDeal?.recipientUid === liveUser.uid || activeDeal?.recipientPhone === liveUser.phone || activeDeal?.recipientPhone === liveUser.memberId;
  const partnerName = activeDeal ? (isCreator ? activeDeal.recipientName : activeDeal.creatorName) : '';

  return (
    <div className="bg-[#F8FAFC] min-h-screen text-slate-800 font-sans flex flex-col w-full h-full pb-12 overflow-y-auto relative">
      {/* Toast Notice Banner (No Native Alert!) */}
      {toastNotice && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[1100] w-[90%] max-w-md animate-bounce-short">
          <div className={`p-3.5 rounded-2xl shadow-2xl border flex items-center justify-between gap-3 text-xs font-black ${
            toastNotice.type === 'error'
              ? 'bg-rose-900 text-rose-100 border-rose-700'
              : 'bg-emerald-900 text-emerald-100 border-emerald-700'
          }`}>
            <div className="flex items-center gap-2 min-w-0">
              {toastNotice.type === 'error' ? (
                <AlertCircle className="w-5 h-5 text-rose-300 shrink-0" />
              ) : (
                <CheckCircle2 className="w-5 h-5 text-emerald-300 shrink-0" />
              )}
              <span className="truncate">{toastNotice.text}</span>
            </div>
            <button
              onClick={() => setToastNotice(null)}
              className="p-1 rounded-full bg-white/10 hover:bg-white/20 text-white shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* 1. HEADER (BNB নিরাপদ এক্সচেঞ্জ / BNB Business Network Gateway) */}
      <div className="bg-gradient-to-r from-[#014022] to-[#015E34] text-white p-4 pb-6 rounded-b-[2rem] shadow-xl relative shrink-0">
        <div className="flex justify-between items-start gap-2">
          {/* Back Action */}
          <button onClick={onClose} className="p-2 bg-white/10 hover:bg-white/20 active:scale-95 rounded-full transition cursor-pointer mt-1">
            <X className="w-5 h-5" />
          </button>

          {/* Core Applet Title */}
          <div className="flex-1 mt-1 text-center sm:text-left sm:pl-3">
            <div className="flex items-center justify-center sm:justify-start gap-1.5">
              <span className="bg-white/20 text-xs font-black px-2 py-0.5 rounded-lg tracking-widest">BNB</span>
              <h1 className="font-extrabold text-lg tracking-tight leading-none">BNB নিরাপদ এক্সচেঞ্জ</h1>
            </div>
            <p className="text-[9px] opacity-80 font-mono mt-1 uppercase tracking-wider">BNB Business Network Gateway</p>
          </div>

          {/* Right Balanced Frame: User Balance Display Box (সাদা বক্স) */}
          <div className="flex items-center gap-2">
            <div className="bg-white text-slate-800 px-4 py-2 rounded-2xl shadow-md border border-emerald-100 flex flex-col items-end shrink-0">
              <span className="text-[8px] font-black text-emerald-700 uppercase tracking-widest">মেইন ব্যালেন্স</span>
              <span className="text-sm font-black font-mono text-emerald-800">
                ৳{(liveUser.balance || 0).toLocaleString('bn-BD', { minimumFractionDigits: 2 })}
              </span>
            </div>

            {/* 2. লেনদেন আইকন (গোল হলুদ নোটিফিকেশন/স্ট্যাটাস আইকন) */}
            <button 
              onClick={() => setShowHistoryModal(true)} 
              className="bg-[#FFDE00] hover:bg-[#FFE844] active:scale-95 w-10 h-10 rounded-full flex items-center justify-center shadow-lg transition-all border border-yellow-200 shrink-0 cursor-pointer relative"
              title="পূর্ববর্তী লেনদেনের ইতিহাস"
            >
              <Bell className="w-5 h-5 text-[#014022] animate-bounce-slow" />
              {historyDeals.length > 0 && (
                <span className="absolute -top-1 -right-1 bg-rose-600 text-white font-mono text-[9px] font-black h-5 w-5 rounded-full flex items-center justify-center animate-pulse">
                  {historyDeals.length}
                </span>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Marquee Ticker Notice Banner */}
      <div className="mx-4 mt-4 shrink-0 bg-[#E6F4EA] border border-[#A7F3D0] rounded-2xl p-2 flex items-center gap-2 overflow-hidden shadow-xs">
        <div className="bg-gradient-to-r from-[#DC2626] to-[#EF4444] text-white px-3 py-1 rounded-xl flex items-center gap-1 shrink-0 font-extrabold text-[11px] tracking-tight">
          <Megaphone className="w-3 h-3" />
          <span>ঘোষণা</span>
        </div>
        <marquee className="text-xs font-extrabold text-[#065F46] flex-1">
          জনমানুষের একটি জনকল্যাণমুখী উদ্যোগ নিচ্ছি। আমাদের সাথে নিরাপদ লেনদেন করুন। অতিরিক্ত সাহায্য বা সাপোর্টের জন্য যোগাযোগ করুন।
        </marquee>
      </div>

      {/* 3. COUNTDOWN TIMER */}
      <div className="flex flex-col items-center justify-center py-6 shrink-0 bg-white shadow-xs mx-4 mt-4 rounded-3xl border border-slate-100">
        <span className="text-[10px] text-slate-400 font-extrabold uppercase tracking-widest mb-1">এসক্রো সময়সীমা</span>
        
        {/* Large red timer text - stable, no blinking */}
        <div className="text-red-500 text-5xl md:text-6xl font-black font-mono tracking-widest select-none tabular-nums drop-shadow-sm">
          {timeStr}
        </div>

        {penaltyText && (
          <p className="text-xs font-black text-rose-600 mt-2 px-4 text-center animate-bounce">
            {penaltyText}
          </p>
        )}
      </div>

      {/* 4. FOUR BUTTONS & ESCROW HOLD MAIN BOARD */}
      <div className="p-4 flex flex-col gap-4">
        {/* Step Buttons Grid */}
        <div className="grid grid-cols-2 gap-4">
          
          {/* 🔴 টাকা পাঠানো শেষ (Step 2 Button) */}
          <button
            onClick={handleMoneySent}
            disabled={!activeDeal || activeDeal.step !== 1 || !isRecipient || isProcessing}
            className={`py-6 px-4 rounded-[2rem] flex flex-col items-center justify-center gap-2 transition-all cursor-pointer shadow-md select-none ${
              activeDeal && activeDeal.step === 1 && isRecipient
                ? 'bg-[#EF4444] text-white hover:bg-[#DC2626] animate-pulse ring-4 ring-[#EF4444]/20'
                : 'bg-[#FEE2E2] text-[#EF4444] border border-[#FCA5A5] cursor-not-allowed opacity-80'
            }`}
          >
            <div className={`w-10 h-10 rounded-full flex items-center justify-center font-bold shadow-sm ${
              activeDeal && activeDeal.step === 1 && isRecipient
                ? 'bg-white text-[#EF4444]'
                : 'bg-[#FEE2E2] text-[#EF4444]'
            }`}>
              {isProcessing ? <Loader2 className="w-5 h-5 animate-spin" /> : <span className="text-xl">↑</span>}
            </div>
            <span className="font-extrabold text-base tracking-tight">
              {isProcessing ? 'রেকর্ড হচ্ছে...' : 'টাকা পাঠানো শেষ'}
            </span>
          </button>

          {/* 🟢 BNB ডিল হোল্ড (Step 1 Button — Opens full-screen modal, never inline below) */}
          <button
            onClick={() => {
              if (activeDeal) {
                setToastNotice({ text: 'ইতিমধ্যে একটি ডিল সচল রয়েছে!', type: 'info' });
                setShowActiveDealModal(true);
              } else {
                setLinkedPostId(null);
                setLinkedRequestId(null);
                setLinkedConfirmedAt(null);
                setLinkedPostSummary(null);
                setShowHoldModal(true);
              }
            }}
            className={`py-6 px-4 rounded-[2rem] flex flex-col items-center justify-center gap-2 transition-all cursor-pointer shadow-md select-none ${
              !activeDeal
                ? 'bg-[#059669] text-white hover:bg-[#047857] animate-pulse ring-4 ring-[#059669]/20'
                : 'bg-slate-200 text-slate-500 opacity-80'
            }`}
          >
            <div className="w-10 h-10 bg-white text-emerald-600 rounded-full flex items-center justify-center font-bold shadow-sm">
              <span className="text-xl">↑</span>
            </div>
            <span className="font-extrabold text-base tracking-tight">BNB ডিল হোল্ড</span>
          </button>

        </div>

        {/* Bottom Tri-Module Row (হ্যাঁ পাইছি | BNB Hold | সম্পূর্ণ) */}
        <div className="grid grid-cols-3 gap-3 items-stretch">

          {/* 🟢 হ্যাঁ, পাইছি (Step 3 Button) */}
          <button
            onClick={handleConfirmReceived}
            disabled={!activeDeal || activeDeal.step !== 2 || !isCreator || isProcessing}
            className={`rounded-3xl p-4 flex flex-col items-center justify-center gap-2 transition-all cursor-pointer shadow-md text-center ${
              activeDeal && activeDeal.step === 2 && isCreator
                ? 'bg-[#059669] text-white hover:bg-[#047857] animate-pulse ring-4 ring-[#059669]/20'
                : 'bg-[#D1FAE5] text-[#065F46] border border-[#A7F3D0] cursor-not-allowed opacity-80'
            }`}
          >
            <span className="font-black text-sm tracking-tight block">হ্যাঁ<br/>পাইছি</span>
          </button>

          {/* ⚫ BNB HOLD (Middle Black Box / Escrow Hold Balance Display) */}
          <button
            type="button"
            onClick={() => {
              if (activeDeal) {
                setShowActiveDealModal(true);
              } else {
                setLinkedPostId(null);
                setLinkedRequestId(null);
                setLinkedConfirmedAt(null);
                setLinkedPostSummary(null);
                setShowHoldModal(true);
              }
            }}
            className="bg-black text-white p-4 flex flex-col items-center justify-center rounded-tr-[2.5rem] rounded-bl-[2.5rem] shadow-2xl border border-slate-800 text-center select-none min-h-[110px] cursor-pointer active:scale-95 transition"
          >
            <span className="text-[14px] font-black font-mono text-emerald-400">
              ৳{activeDeal ? activeDeal.amount.toLocaleString() : '0.00'}
            </span>
            <div className="flex items-center gap-1 mt-1 shrink-0">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 animate-pulse" />
              <span className="text-[11px] font-extrabold text-slate-300">BNB</span>
            </div>
          </button>

          {/* 🔴 সম্পূর্ণ (Step 4 Button) */}
          <button
            onClick={handleFinalComplete}
            disabled={!activeDeal || activeDeal.step !== 3 || !isRecipient || isProcessing}
            className={`rounded-3xl p-4 flex flex-col items-center justify-center gap-2 transition-all cursor-pointer shadow-md text-center ${
              activeDeal && activeDeal.step === 3 && isRecipient
                ? 'bg-[#EF4444] text-white hover:bg-[#DC2626] animate-pulse ring-4 ring-[#EF4444]/20'
                : 'bg-[#FEE2E2] text-[#EF4444] border border-[#FCA5A5] cursor-not-allowed opacity-80'
            }`}
          >
            <span className="font-black text-sm tracking-tight block">সম্পূর্ণ</span>
          </button>

        </div>

        {/* Compact trigger when user has an active escrow deal (opens inside modal) */}
        {activeDeal && (
          <button
            type="button"
            onClick={() => setShowActiveDealModal(true)}
            className="w-full bg-gradient-to-r from-slate-900 to-[#015E34] text-white px-4 py-3 rounded-2xl shadow-md flex items-center justify-between gap-3 cursor-pointer active:scale-[0.99] transition"
          >
            <div className="flex items-center gap-2.5 min-w-0 text-left">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-black truncate">সচল এডমিন ডিল • ৳{activeDeal.amount.toLocaleString()} ({partnerName})</p>
                <p className="text-[10px] text-emerald-200 font-bold">ধাপ {activeDeal.step}/4 — বিস্তারিত দেখতে ট্যাপ করুন</p>
              </div>
            </div>
            <span className="text-[10px] font-black bg-white/15 px-3 py-1.5 rounded-xl shrink-0">দেখুন →</span>
          </button>
        )}
      </div>

      {/* 5. PEER-TO-PEER MEMBER EXCHANGE OFFERS BOARD (Zero-Firestore, Max 2 lifetime posts) */}
      <div className="mx-4 mt-1 mb-6 space-y-3">
        {/* INCOMING DEAL CONFIRMATION ALERTS FOR POST OWNER */}
        {incomingRequests.length > 0 && (
          <div className="space-y-2">
            {incomingRequests.map(reqItem => (
              <div
                key={reqItem.id}
                className="bg-gradient-to-r from-amber-50 to-orange-50 border-2 border-amber-400 rounded-3xl p-4 shadow-md space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="inline-flex items-center gap-1 text-[10px] font-black bg-amber-500 text-white px-2.5 py-0.5 rounded-full">
                      <Bell className="w-3 h-3 animate-bounce" />
                      নতুন ডিল অনুরোধ! কনফার্ম করুন
                    </span>
                    <p className="text-xs font-black text-slate-900 mt-1.5">
                      {reqItem.requesterName} {reqItem.requesterMemberId ? `(${reqItem.requesterMemberId})` : ''}
                    </p>
                    <p className="text-[11px] font-bold text-slate-700 mt-0.5">
                      অফার: {reqItem.postSummary}
                    </p>
                    <p className="text-[10px] font-bold text-amber-800 mt-0.5">
                      কনফার্ম করলে ১৫ মিনিটের এডমিন ডিল শুরু হবে এবং শেষ না হওয়া পর্যন্ত পোস্ট এডিট বন্ধ থাকবে।
                    </p>
                  </div>
                  {reqItem.requesterPhone && (
                    <a
                      href={buildWhatsappUrl(reqItem.requesterPhone, `হ্যালো ${reqItem.requesterName}, BNB এক্সচেঞ্জ অফার (${reqItem.postSummary}) নিয়ে কথা বলছি।`)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2 bg-[#25D366] text-white rounded-xl shrink-0 shadow-sm"
                      title="হোয়াটসঅ্যাপে যোগাযোগ"
                    >
                      <MessageCircle className="w-4 h-4" />
                    </a>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={respondingReqId === reqItem.id}
                    onClick={() => void handleRespondDealRequest(reqItem, 'reject')}
                    className="py-2.5 bg-white border border-rose-200 text-rose-700 rounded-xl text-xs font-black cursor-pointer hover:bg-rose-50"
                  >
                    বাতিল করুন
                  </button>
                  <button
                    type="button"
                    disabled={respondingReqId === reqItem.id}
                    onClick={() => void handleRespondDealRequest(reqItem, 'confirm')}
                    className="py-2.5 bg-[#015E34] hover:bg-[#014022] text-white rounded-xl text-xs font-black cursor-pointer shadow-sm flex items-center justify-center gap-1"
                  >
                    {respondingReqId === reqItem.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                    <span>কনফার্ম করুন</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* ACTIVE CONFIRMED 15-MIN DEALS (For BOTH Poster & Requester!) */}
        {activeConfirmedRequests.length > 0 && (
          <div className="space-y-2">
            {activeConfirmedRequests.map(reqItem => {
              const amOwner = reqItem.postOwnerId === liveUser.uid;
              const rem = formatRemaining15Min(reqItem.respondedAt);
              const contactWa = amOwner ? reqItem.requesterPhone : reqItem.postOwnerWhatsapp || reqItem.postOwnerPhone;
              const contactName = amOwner ? reqItem.requesterName : reqItem.postOwnerName;
              const escrowAttached = Boolean(reqItem.escrowDealId) || Boolean(activeDeal && activeDeal.linkedPostId === reqItem.postId);

              return (
                <div
                  key={`conf-${reqItem.id}-${confirmTick}`}
                  className="bg-gradient-to-r from-[#014022] to-[#059669] text-white rounded-3xl p-4 shadow-md space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-[10px] font-black bg-white/20 px-2.5 py-0.5 rounded-full">
                      <Lock className="w-3 h-3" />
                      ডিল কনফার্মড • লকড
                    </span>
                    <span className={`font-mono text-xs font-black px-2.5 py-0.5 rounded-full ${rem.expired ? 'bg-rose-500 text-white' : 'bg-white text-[#014022]'}`}>
                      {rem.expired ? 'সময় শেষ' : `⏱ ${rem.text}`}
                    </span>
                  </div>
                  <div className="text-xs space-y-0.5">
                    <p className="font-black">{reqItem.postSummary}</p>
                    <p className="text-[11px] text-emerald-100 font-bold">
                      {amOwner
                        ? `অনুমতিপ্রাপ্ত সদস্য: ${reqItem.requesterName} — লেনদেন সম্পূর্ণ হলে পোস্ট আবার এডিট করা যাবে।`
                        : `পোস্টদাতা (${reqItem.postOwnerName}) কনফার্ম করেছেন! ১৫ মিনিটের মধ্যে এডমিন ডিল সম্পন্ন করুন।`}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {!amOwner && !escrowAttached && !activeDeal && (
                      <button
                        type="button"
                        onClick={() => openEscrowHoldFromConfirmed(reqItem)}
                        className="flex-1 py-2.5 px-3 bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-xl text-xs font-black cursor-pointer shadow"
                      >
                        ১৫ মিনিটের ডিল হোল্ড শুরু করুন →
                      </button>
                    )}
                    {escrowAttached && activeDeal && (
                      <button
                        type="button"
                        onClick={() => setShowActiveDealModal(true)}
                        className="flex-1 py-2.5 px-3 bg-white text-[#014022] rounded-xl text-xs font-black cursor-pointer shadow"
                      >
                        চলমান এডমিন ডিল দেখুন →
                      </button>
                    )}
                    {contactWa && (
                      <a
                        href={buildWhatsappUrl(contactWa, `হ্যালো ${contactName}, BNB এডমিন ডিল (${reqItem.postSummary}) নিয়ে যোগাযোগ করছি।`)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="py-2.5 px-3 bg-[#25D366] hover:bg-[#1ebe5a] text-white rounded-xl text-xs font-black inline-flex items-center gap-1 shrink-0"
                      >
                        <MessageCircle className="w-4 h-4" />
                        <span>হোয়াটসঅ্যাপ</span>
                      </a>
                    )}
                    {!escrowAttached && (
                      <button
                        type="button"
                        disabled={respondingReqId === reqItem.id}
                        onClick={() => void handleRespondDealRequest(reqItem, 'cancel')}
                        className="py-2.5 px-3 bg-white/15 hover:bg-white/25 text-white rounded-xl text-[11px] font-black cursor-pointer shrink-0"
                      >
                        বাতিল
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Banner Header */}
        <div className="bg-gradient-to-r from-[#5B21B6] via-[#6D28D9] to-[#015E34] text-white p-4 rounded-3xl shadow-md flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
              <h2 className="font-black text-sm tracking-tight truncate">সদস্যদের মানি এক্সচেঞ্জ অফার</h2>
            </div>
            <p className="text-[10px] text-white/85 font-bold mt-1 leading-snug">
              প্রতি সদস্য সারা জীবনে ২টি পোস্ট • হোয়াটসঅ্যাপ বাধ্যতামূলক • যেকোনো সময় এডিট
            </p>
          </div>
          <button
            type="button"
            onClick={openCreatePostModal}
            className={`px-3 py-2 rounded-2xl text-[11px] font-black flex items-center gap-1 shrink-0 shadow transition cursor-pointer ${
              canCreateNewPost
                ? 'bg-white text-[#5B21B6] hover:bg-emerald-50 active:scale-95'
                : 'bg-white/20 text-white/80 cursor-not-allowed'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{canCreateNewPost ? 'নতুন পোস্ট' : `২/২ পূর্ণ`}</span>
          </button>
        </div>

        {/* Feed Tabs: All Posts / My Posts (X/2) */}
        <div className="grid grid-cols-2 gap-2 bg-slate-200/70 p-1 rounded-2xl">
          <button
            type="button"
            onClick={() => setFeedTab('all')}
            className={`py-2 rounded-xl text-xs font-black transition cursor-pointer ${
              feedTab === 'all' ? 'bg-white text-[#015E34] shadow-sm' : 'text-slate-600'
            }`}
          >
            সকল পোস্ট ({posts.length})
          </button>
          <button
            type="button"
            onClick={() => setFeedTab('mine')}
            className={`py-2 rounded-xl text-xs font-black transition cursor-pointer ${
              feedTab === 'mine' ? 'bg-white text-[#015E34] shadow-sm' : 'text-slate-600'
            }`}
          >
            আমার পোস্ট ({usedLifetimeSlots}/2)
          </button>
        </div>

        {/* Method Filter Chips */}
        <div className="flex gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          {['সব মাধ্যম', ...EXCHANGE_METHODS].map(method => (
            <button
              key={method}
              type="button"
              onClick={() => setMethodFilter(method)}
              className={`px-3 py-1.5 rounded-full text-[11px] font-extrabold whitespace-nowrap border transition cursor-pointer shrink-0 ${
                methodFilter === method
                  ? 'bg-[#5B21B6] text-white border-[#5B21B6] shadow-xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-purple-300'
              }`}
            >
              {method}
            </button>
          ))}
        </div>

        {/* Search Bar */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="বিকাশ, ব্যাংক, নগদ, হোয়াটসঅ্যাপ বা পরিমাণ খুঁজুন..."
            className="w-full bg-white pl-10 pr-4 py-2.5 rounded-2xl border border-slate-200 text-xs font-bold outline-none focus:border-[#015E34] shadow-xs"
          />
        </div>

        {/* Posts List */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-black text-slate-700">আজকের এক্সচেঞ্জ অফার লিস্ট</span>
            <span className="text-[9px] font-black bg-emerald-100 text-emerald-800 px-2.5 py-0.5 rounded-full uppercase tracking-wider">
              Live Offers
            </span>
          </div>

          {postsLoading ? (
            <div className="bg-white rounded-3xl border border-slate-200 p-8 text-center">
              <Loader2 className="w-6 h-6 animate-spin text-[#015E34] mx-auto mb-2" />
              <p className="text-xs font-bold text-slate-500">অফার লোড হচ্ছে...</p>
            </div>
          ) : filteredPosts.length === 0 ? (
            <div className="bg-white rounded-3xl border border-dashed border-slate-300 p-8 text-center space-y-2">
              <ArrowLeftRight className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-xs font-black text-slate-600">
                {feedTab === 'mine'
                  ? 'আপনি এখনো কোনো এক্সচেঞ্জ পোস্ট করেননি।'
                  : 'এই মুহূর্তে কোনো এক্সচেঞ্জ অফার নেই।'}
              </p>
              {canCreateNewPost && (
                <button
                  type="button"
                  onClick={openCreatePostModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#015E34] text-white text-xs font-black rounded-xl cursor-pointer mt-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>প্রথম পোস্ট করুন</span>
                </button>
              )}
            </div>
          ) : (
            filteredPosts.map(post => {
              const locked = isPostLocked(post);
              const isMine = post.creatorId === liveUser.uid;
              const myPendingReq = myRequests.find(r => r.postId === post.id && r.status === 'pending');
              const myConfirmedReq = activeConfirmedRequests.find(r => r.postId === post.id && r.requesterId === liveUser.uid && r.status === 'confirmed');
              const ownerIncomingCount = isMine ? incomingRequests.filter(r => r.postId === post.id).length : 0;
              const diff = Number(post.receiveAmount) - Number(post.giveAmount);
              const diffLabel =
                diff > 0
                  ? `${diff.toLocaleString('bn-BD')} টাকা বেশি`
                  : diff < 0
                    ? `${Math.abs(diff).toLocaleString('bn-BD')} টাকা কম`
                    : 'সমান রেট';
              const diffColor =
                diff > 0
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : diff < 0
                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                    : 'bg-slate-100 text-slate-700 border-slate-200';
              const timeLabel = safeFormatDate(post.updatedAt || post.createdAt);
              const waNum = post.whatsappDisplay || post.whatsappNumber || '';

              return (
                <div
                  key={post.id}
                  className={`bg-white rounded-3xl border p-4 shadow-xs transition ${
                    locked ? 'border-amber-300 bg-amber-50/30' : 'border-slate-200 hover:border-emerald-300'
                  }`}
                >
                  {/* Top Badges */}
                  <div className="flex flex-wrap items-center justify-between gap-1.5 mb-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`text-[10px] font-black px-2 py-0.5 rounded-lg ${getMethodBadgeStyle(post.giveMethod)}`}>
                        দিব: {post.giveMethod}
                      </span>
                      <span className="text-slate-400 text-xs font-black">→</span>
                      <span className={`text-[10px] font-black px-2 py-0.5 rounded-lg ${getMethodBadgeStyle(post.receiveMethod)}`}>
                        নিব: {post.receiveMethod}
                      </span>
                      <span className={`text-[10px] font-black px-2 py-0.5 rounded-lg border ${diffColor}`}>
                        {diffLabel}
                      </span>
                    </div>
                    {locked ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300 px-2 py-0.5 rounded-full">
                        <Lock className="w-3 h-3" />
                        ডিল চলছে
                      </span>
                    ) : ownerIncomingCount > 0 ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-black bg-amber-500 text-white px-2 py-0.5 rounded-full animate-pulse">
                        {ownerIncomingCount}টি অনুরোধ
                      </span>
                    ) : null}
                  </div>

                  {/* Main Info + Right Action */}
                  <div className="flex items-end justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-xs font-black text-slate-900 leading-snug">
                        {post.giveMethod}-এ দিব {Number(post.giveAmount).toLocaleString()} → {post.receiveMethod}-এ নিব {Number(post.receiveAmount).toLocaleString()}
                      </p>
                      {post.note && (
                        <p className="text-[11px] font-bold text-slate-600 line-clamp-2">{post.note}</p>
                      )}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] font-bold text-slate-500 pt-0.5">
                        <span className="text-slate-700 font-extrabold">
                          {post.creatorName || 'সদস্য'}
                          {post.creatorMemberId ? ` (${post.creatorMemberId})` : ''}
                        </span>
                        {timeLabel && (
                          <span className="inline-flex items-center gap-0.5">
                            <Clock className="w-3 h-3" />
                            {timeLabel}
                          </span>
                        )}
                      </div>
                      {/* Mandatory WhatsApp Contact Pill */}
                      {waNum && (
                        <div className="pt-1">
                          <a
                            href={buildWhatsappUrl(
                              post.whatsappNumber || waNum,
                              `আসসালামু আলাইকুম, BNB এক্সচেঞ্জ অফার (${post.giveMethod} ৳${post.giveAmount} → ${post.receiveMethod} ৳${post.receiveAmount}) নিয়ে যোগাযোগ করছি।`
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#25D366]/15 hover:bg-[#25D366]/25 text-[#128C7E] border border-[#25D366]/40 rounded-lg text-[10px] font-black transition"
                          >
                            <MessageCircle className="w-3 h-3 text-[#25D366]" />
                            <span className="font-mono">{waNum}</span>
                          </a>
                        </div>
                      )}
                    </div>

                    <div className="text-right shrink-0 space-y-1.5">
                      <div>
                        <p className="text-[10px] font-bold text-slate-400 leading-none">
                          দিব: ৳{Number(post.giveAmount).toLocaleString()}
                        </p>
                        <p className="text-sm font-black font-mono text-[#015E34] leading-tight mt-0.5">
                          ৳{Number(post.receiveAmount).toLocaleString()}
                        </p>
                      </div>

                      {isMine ? (
                        <button
                          type="button"
                          onClick={() => openEditPostModal(post)}
                          disabled={locked}
                          className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-[11px] font-black transition ${
                            locked
                              ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
                              : 'bg-[#015E34] hover:bg-[#014022] text-white cursor-pointer active:scale-95'
                          }`}
                        >
                          {locked ? <Lock className="w-3 h-3" /> : <Edit3 className="w-3 h-3" />}
                          <span>{locked ? 'লকড' : 'এডিট'}</span>
                        </button>
                      ) : myConfirmedReq && !myConfirmedReq.escrowDealId ? (
                        <button
                          type="button"
                          onClick={() => openEscrowHoldFromConfirmed(myConfirmedReq, post)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-[11px] font-black bg-[#059669] hover:bg-[#047857] text-white cursor-pointer shadow-xs animate-pulse"
                        >
                          <span>শুরু করুন →</span>
                        </button>
                      ) : myPendingReq ? (
                        <button
                          type="button"
                          disabled={respondingReqId === myPendingReq.id}
                          onClick={() => void handleRespondDealRequest(myPendingReq, 'cancel')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[10px] font-black bg-amber-100 text-amber-900 border border-amber-300 cursor-pointer"
                          title="অনুরোধ বাতিল করতে ট্যাপ করুন"
                        >
                          <Clock className="w-3 h-3" />
                          <span>অপেক্ষায়...</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleStartDealFromPost(post)}
                          disabled={locked || requestingPostId === post.id}
                          className={`inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl text-[11px] font-black transition shadow-xs ${
                            locked
                              ? 'bg-amber-100 text-amber-800 border border-amber-200 cursor-not-allowed'
                              : 'bg-[#5B21B6] hover:bg-[#4C1D95] text-white cursor-pointer active:scale-95'
                          }`}
                        >
                          {requestingPostId === post.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : locked ? (
                            <>
                              <Lock className="w-3 h-3" />
                              <span>ডিল চলছে</span>
                            </>
                          ) : (
                            <>
                              <Send className="w-3 h-3" />
                              <span>ডিল করুন</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <AnimatePresence>
        {/* MODAL A: FULL-SCREEN BNB ডিল হোল্ড (CREATE ESCROW DEAL FORM) */}
        {showHoldModal && (
          <div className="fixed inset-0 z-[95] flex flex-col bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 26, stiffness: 220 }}
              className="flex-1 bg-white flex flex-col overflow-hidden text-left"
            >
              <div className="bg-gradient-to-r from-[#014022] to-[#015E34] text-white px-5 py-4 flex items-center justify-between shrink-0 shadow">
                <div>
                  <h3 className="font-extrabold text-base flex items-center gap-2">
                    🟢 নতুন ডিল তৈরি করুন (ফান্ড হোল্ডার)
                  </h3>
                  <p className="text-[10px] text-emerald-200 font-bold uppercase tracking-wider mt-0.5">
                    Safe Escrow Transaction • BNB Hold
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowHoldModal(false);
                    setLinkedPostId(null);
                    setLinkedRequestId(null);
                    setLinkedConfirmedAt(null);
                    setLinkedPostSummary(null);
                  }}
                  className="p-2 bg-white/10 hover:bg-white/20 rounded-full transition cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {/* Linked member post summary */}
                {linkedPostSummary && (
                  <div className="bg-purple-50 border border-purple-200 rounded-2xl p-3.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[10px] font-black text-purple-700 uppercase">কনফার্মড এক্সচেঞ্জ পোস্ট</p>
                      <p className="text-xs font-black text-slate-900 truncate mt-0.5">
                        {linkedPostSummary.giveMethod} ৳{Number(linkedPostSummary.giveAmount).toLocaleString()} → {linkedPostSummary.receiveMethod} ৳{Number(linkedPostSummary.receiveAmount).toLocaleString()}
                      </p>
                      <p className="text-[10px] font-bold text-slate-600">
                        পোস্টদাতা: {linkedPostSummary.creatorName} • ডিল সম্পন্ন না হওয়া পর্যন্ত পোস্ট লকড
                      </p>
                      {(linkedPostSummary.whatsappNumber || linkedPostSummary.whatsappDisplay) && (
                        <a
                          href={buildWhatsappUrl(
                            linkedPostSummary.whatsappNumber || linkedPostSummary.whatsappDisplay || '',
                            `হ্যালো ${linkedPostSummary.creatorName}, BNB এডমিন ডিল নিয়ে যোগাযোগ করছি।`
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 mt-1.5 text-[10px] font-black text-[#128C7E]"
                        >
                          <MessageCircle className="w-3 h-3 text-[#25D366]" />
                          <span className="font-mono">{linkedPostSummary.whatsappDisplay || linkedPostSummary.whatsappNumber}</span>
                        </a>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setLinkedPostId(null);
                        setLinkedRequestId(null);
                        setLinkedConfirmedAt(null);
                        setLinkedPostSummary(null);
                      }}
                      className="text-[10px] font-black text-rose-600 bg-white border border-rose-200 px-2.5 py-1 rounded-lg shrink-0 cursor-pointer"
                    >
                      আলাদা করুন
                    </button>
                  </div>
                )}

                {/* Balance indicator */}
                <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5 flex items-center justify-between">
                  <span className="text-xs font-black text-emerald-900">আপনার মেইন ব্যালেন্স</span>
                  <span className="text-base font-black font-mono text-emerald-800">
                    ৳{(liveUser.balance || 0).toLocaleString('bn-BD', { minimumFractionDigits: 2 })}
                  </span>
                </div>

                {/* Recipient Input */}
                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider block mb-1">প্রাপকের BNB নিবন্ধিত নম্বর বা মেম্বার আইডি</label>
                  <input
                    type="text"
                    placeholder="যেমনঃ 017xxxxxxxx বা মেম্বার আইডি"
                    value={recipientInput}
                    onChange={e => setRecipientInput(e.target.value)}
                    className="w-full bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs font-extrabold focus:bg-white outline-none"
                  />

                  {/* Live Resolution result */}
                  {resolvingRecipient && (
                    <p className="text-[10px] text-indigo-600 font-bold mt-1.5 animate-pulse flex items-center gap-1">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>গ্রাহক যাচাই করা হচ্ছে...</span>
                    </p>
                  )}
                  {resolvedRecipient ? (
                    <div className="mt-2 p-2 bg-emerald-50 border border-emerald-150 rounded-xl text-[10px] font-black text-emerald-800 flex items-center gap-1.5 animate-fade-in">
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                      <span>প্রাপক সচলঃ <strong>{resolvedRecipient.name}</strong> (আইডিঃ {resolvedRecipient.memberId})</span>
                    </div>
                  ) : recipientInput.trim().length >= 5 && !resolvingRecipient ? (
                    <div className="mt-2 p-2 bg-rose-50 border border-rose-150 rounded-xl text-[10px] font-black text-rose-700 flex items-center gap-1.5 animate-fade-in">
                      <AlertCircle className="w-3.5 h-3.5 text-rose-500" />
                      <span>দুঃখিত, কোনো নিবন্ধিত BNB সদস্য খুঁজে পাওয়া যায়নি!</span>
                    </div>
                  ) : null}
                </div>

                {/* Amount Input */}
                <div>
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider block mb-1">কত টাকা হোল্ডে রাখতে চান (Amount)</label>
                  <input
                    type="number"
                    placeholder="হোল্ডের পরিমাণ লিখুন"
                    value={holdAmountInput}
                    onChange={e => setHoldAmountInput(e.target.value)}
                    className="w-full bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs font-extrabold focus:bg-white outline-none font-mono"
                  />
                  {/* Quick select tags */}
                  <div className="flex gap-1.5 mt-2 overflow-x-auto pb-1">
                    {[500, 1000, 2000, 5000, 10000].map((amt, idx) => (
                      <button
                        key={`${amt}-${idx}`}
                        type="button"
                        onClick={() => setHoldAmountInput(amt.toString())}
                        className="bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-extrabold px-3 py-1 rounded-lg border border-slate-200 transition shrink-0 cursor-pointer"
                      >
                        ৳{amt.toLocaleString()}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Wallet PIN / Biometric */}
                <div className="space-y-2">
                  <BiometricStatusNotice
                    enrolled={hasRealBiometricEnrolled(liveUser)}
                    checking={false}
                    errorMsg=""
                    onRetry={() => { void handleCreateDealBiometric(); }}
                  />
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider block mb-1">আপনার ওয়ালেট সিকিউরিটি পিন (PIN)</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    placeholder="৪ ডিজিটের পিন লিখুন"
                    maxLength={4}
                    value={walletPinInput}
                    onChange={e => setWalletPinInput(convertBengaliToEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 4))}
                    className="w-full bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs font-extrabold focus:bg-white outline-none font-mono"
                  />
                </div>

                {/* Guidelines / Help details */}
                <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-150 text-[10.5px] font-bold text-slate-600 leading-relaxed space-y-1.5">
                  <p className="text-slate-800 font-extrabold flex items-center gap-1"><HelpCircle className="w-3.5 h-3.5 text-[#015E34]" /> নিয়োমাবলীঃ</p>
                  <p>• টাকা হোল্ডে রাখলে তা আপনার ব্যালেন্স থেকে সাময়িক লক হয়ে থাকবে।</p>
                  <p>• ডিল সফলভাবে শেষ হলে উক্ত লক ব্যালেন্সটি স্বয়ংক্রিয়ভাবে আপনার মেইন ব্যালেন্সে ফেরত দেওয়া হবে।</p>
                  <p>• 15 মিনিট অতিক্রান্ত হয়ে গেলে অতিরিক্ত প্রতি মিনিটের জন্য 1 টাকা জরিমানা কার্যকর হবে।</p>
                </div>

                {/* Submit Action */}
                <button
                  onClick={handleCreateDeal}
                  disabled={isProcessing}
                  className="w-full py-3.5 bg-[#059669] hover:bg-[#047857] text-white font-black text-xs rounded-2xl shadow-md tracking-wider transition-all active:scale-98 flex items-center justify-center gap-1 cursor-pointer"
                >
                  {isProcessing ? (
                    <div className="flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>প্রক্রিয়াকরণ হচ্ছে...</span>
                    </div>
                  ) : (
                    <>
                      <span>নিরাপদ এক্সচেঞ্জ ডিল শুরু করুন</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {/* MODAL B: FULL-SCREEN ACTIVE DEAL INSTRUCTIONS */}
        {showActiveDealModal && activeDeal && (
          <div className="fixed inset-0 z-[95] flex flex-col bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 26, stiffness: 220 }}
              className="flex-1 bg-slate-900 text-white flex flex-col overflow-hidden text-left"
            >
              <div className="bg-slate-950 px-5 py-4 flex items-center justify-between border-b border-slate-800 shrink-0">
                <div>
                  <h3 className="font-extrabold text-base text-emerald-400 flex items-center gap-2">
                    <span className="animate-pulse bg-emerald-500 h-2.5 w-2.5 rounded-full" />
                    সচল নিরাপদ এক্সচেঞ্জ ডিল
                  </h3>
                  <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider mt-0.5">
                    ধাপঃ {activeDeal.step} / 4 • ৳{activeDeal.amount.toLocaleString()}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowActiveDealModal(false)}
                  className="p-2 bg-white/10 hover:bg-white/20 rounded-full transition cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                <div className="grid grid-cols-2 gap-4 bg-white/5 p-4 rounded-2xl border border-white/10">
                  <div>
                    <p className="text-[9px] text-slate-400 font-extrabold uppercase">সবুজ পক্ষ (দাতা)</p>
                    <p className="font-extrabold text-sm text-white mt-0.5">{activeDeal.creatorName}</p>
                  </div>
                  <div>
                    <p className="text-[9px] text-slate-400 font-extrabold uppercase">লাল পক্ষ (প্রাপক)</p>
                    <p className="font-extrabold text-sm text-white mt-0.5">{activeDeal.recipientName}</p>
                  </div>
                </div>

                <div className="bg-emerald-500/10 text-emerald-200 p-5 rounded-2xl border border-emerald-500/20 leading-relaxed font-bold text-xs">
                  {activeDeal.step === 1 && (
                    <>
                      {isCreator ? (
                        <p>✅ আপনি সফলভাবে ফান্ড হোল্ড করেছেন। এখন অপর পক্ষকে (লাল পক্ষ) টাকা পাঠাতে বলুন। টাকা পাঠানো সম্পন্ন হলে তিনি "টাকা পাঠানো শেষ" বাটনে চাপবেন।</p>
                      ) : (
                        <p>👉 সবুজ পক্ষ ৳{activeDeal.amount.toLocaleString()} নিরাপদ হোল্ডে রেখেছেন। আপনি তাকে বিকাশ, নগদ বা ব্যাংকের মাধ্যমে টাকা পাঠিয়ে দ্রুত বামদিকের লাল <strong className="text-white">"টাকা পাঠানো শেষ"</strong> বাটনে ক্লিক করুন।</p>
                      )}
                    </>
                  )}
                  {activeDeal.step === 2 && (
                    <>
                      {isCreator ? (
                        <p>👉 লাল পক্ষ টাকা পাঠিয়েছেন বলে নিশ্চিত করেছেন। অনুগ্রহ করে আপনার পেমেন্ট ওয়ালেট চেক করুন। পেমেন্ট সঠিক পেয়ে থাকলে আপনার পিন কোড দিয়ে <strong className="text-white">"হ্যাঁ, পাইছি"</strong> বাটনে চাপ দিন।</p>
                      ) : (
                        <p>⌛ আপনি টাকা পাঠানো সম্পন্ন করেছেন। এখন সবুজ পক্ষ টাকা প্রাপ্তি নিশ্চিত করে "হ্যাঁ, পাইছি" বাটনে ক্লিক করার জন্য অপেক্ষা করুন।</p>
                      )}
                    </>
                  )}
                  {activeDeal.step === 3 && (
                    <>
                      {isCreator ? (
                        <p>⌛ আপনি টাকা পাওয়ার কথা স্বীকার করেছেন। এখন লাল পক্ষ ডানদিকের <strong className="text-white">"সম্পূর্ণ"</strong> বাটনে ক্লিক করলে ডিলটি রিলিজ হয়ে সফলভাবে শেষ হবে।</p>
                      ) : (
                        <p>✅ সবুজ পক্ষ টাকা বুঝে পেয়েছেন বলে নিশ্চিত করেছেন। লেনদেনটি সফলভাবে ক্লোজ করতে এবং ফান্ড রিলিজ করতে এখনই আপনার পিন দিয়ে ডানদিকের <strong className="text-white">"সম্পূর্ণ"</strong> বাটনে চাপ দিন।</p>
                      )}
                    </>
                  )}
                </div>

                {/* Quick step action trigger right inside the modal */}
                {activeDeal.step === 1 && isRecipient && (
                  <button
                    type="button"
                    onClick={() => { setShowActiveDealModal(false); void handleMoneySent(); }}
                    disabled={isProcessing}
                    className="w-full py-3.5 bg-[#EF4444] hover:bg-[#DC2626] text-white rounded-2xl text-xs font-black cursor-pointer shadow-lg"
                  >
                    টাকা পাঠানো শেষ ✓
                  </button>
                )}
                {activeDeal.step === 2 && isCreator && (
                  <button
                    type="button"
                    onClick={() => { setShowActiveDealModal(false); void handleConfirmReceived(); }}
                    disabled={isProcessing}
                    className="w-full py-3.5 bg-[#059669] hover:bg-[#047857] text-white rounded-2xl text-xs font-black cursor-pointer shadow-lg"
                  >
                    হ্যাঁ, পাইছি ✓
                  </button>
                )}
                {activeDeal.step === 3 && isRecipient && (
                  <button
                    type="button"
                    onClick={() => { setShowActiveDealModal(false); void handleFinalComplete(); }}
                    disabled={isProcessing}
                    className="w-full py-3.5 bg-[#EF4444] hover:bg-[#DC2626] text-white rounded-2xl text-xs font-black cursor-pointer shadow-lg"
                  >
                    সম্পূর্ণ করুন ✓
                  </button>
                )}

                <a
                  href={`https://wa.me/8801865911728`}
                  target="_blank"
                  rel="noreferrer"
                  className="w-full py-3.5 bg-[#25D366] hover:bg-[#20BA5A] text-white rounded-2xl text-xs font-black flex items-center justify-center gap-2 transition"
                >
                  💬 আমাদের সাহায্য বা ডিল সাপোর্ট
                </a>
              </div>
            </motion.div>
          </div>
        )}

        {/* MODAL C: FULL-SCREEN CREATE / EDIT MEMBER EXCHANGE POST */}
        {showPostFormModal && (
          <div className="fixed inset-0 z-[98] flex flex-col bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 26, stiffness: 220 }}
              className="flex-1 bg-white flex flex-col overflow-hidden text-left"
            >
              <div className="bg-gradient-to-r from-[#5B21B6] to-[#015E34] text-white px-5 py-4 flex items-center justify-between shrink-0 shadow">
                <div>
                  <h3 className="font-extrabold text-base">
                    {editingPost ? 'এক্সচেঞ্জ পোস্ট এডিট করুন' : 'নতুন এক্সচেঞ্জ পোস্ট করুন'}
                  </h3>
                  <p className="text-[10px] text-white/80 font-bold mt-0.5">
                    {editingPost
                      ? `স্লট ${editingPost.slotNumber}/2 • আপডেট করলে পোস্টটি সবার উপরে যাবে`
                      : `বাকি স্লট: ${2 - usedLifetimeSlots}/2 • সারা জীবনে সর্বোচ্চ ২টি পোস্ট`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowPostFormModal(false);
                    setEditingPost(null);
                  }}
                  className="p-2 bg-white/10 hover:bg-white/20 rounded-full transition cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3 text-[11px] font-bold text-amber-900 leading-relaxed">
                  প্রতি সদস্য সারা জীবনে সর্বোচ্চ ২টি পোস্ট করতে পারবেন (ডিলিট করা যাবে না)। কোনো ডিল চলাকালীন পোস্টটি লক থাকবে এবং ডিল শেষ হলে আবার এডিট করে ব্যবহার করা যাবে।
                </div>

                {/* Give Method */}
                <div>
                  <label className="text-[10px] font-black text-slate-600 uppercase tracking-wider block mb-1.5">আপনি কোন মাধ্যমে দিবেন *</label>
                  <div className="flex flex-wrap gap-1.5">
                    {EXCHANGE_METHODS.map(m => (
                      <button
                        key={`give-${m}`}
                        type="button"
                        onClick={() => setPostGiveMethod(m)}
                        className={`px-3 py-2 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                          postGiveMethod === m
                            ? 'bg-[#5B21B6] text-white border-[#5B21B6]'
                            : 'bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Give Amount */}
                <div>
                  <label className="text-[10px] font-black text-slate-600 uppercase tracking-wider block mb-1">কত টাকা দিবেন *</label>
                  <input
                    type="number"
                    placeholder="যেমনঃ 1000"
                    value={postGiveAmount}
                    onChange={e => setPostGiveAmount(e.target.value)}
                    className="w-full bg-slate-50 p-3 rounded-xl border border-slate-200 text-sm font-black font-mono outline-none focus:bg-white focus:border-[#5B21B6]"
                  />
                </div>

                {/* Receive Method */}
                <div>
                  <label className="text-[10px] font-black text-slate-600 uppercase tracking-wider block mb-1.5">আপনি কোন মাধ্যমে নিবেন *</label>
                  <div className="flex flex-wrap gap-1.5">
                    {EXCHANGE_METHODS.map(m => (
                      <button
                        key={`recv-${m}`}
                        type="button"
                        onClick={() => setPostReceiveMethod(m)}
                        className={`px-3 py-2 rounded-xl text-xs font-extrabold border transition cursor-pointer ${
                          postReceiveMethod === m
                            ? 'bg-[#015E34] text-white border-[#015E34]'
                            : 'bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Receive Amount */}
                <div>
                  <label className="text-[10px] font-black text-slate-600 uppercase tracking-wider block mb-1">কত টাকা নিবেন *</label>
                  <input
                    type="number"
                    placeholder="যেমনঃ 1007"
                    value={postReceiveAmount}
                    onChange={e => setPostReceiveAmount(e.target.value)}
                    className="w-full bg-slate-50 p-3 rounded-xl border border-slate-200 text-sm font-black font-mono outline-none focus:bg-white focus:border-[#015E34]"
                  />
                </div>

                {/* Live Preview */}
                {postGiveMethod && postReceiveMethod && Number(postGiveAmount) > 0 && Number(postReceiveAmount) > 0 && (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5 text-center space-y-1">
                    <p className="text-[10px] font-black text-emerald-700 uppercase">পোস্ট প্রিভিউ</p>
                    <p className="text-xs font-black text-slate-900">
                      {postGiveMethod}-এ দিব {Number(postGiveAmount).toLocaleString()} → {postReceiveMethod}-এ নিব {Number(postReceiveAmount).toLocaleString()}
                    </p>
                    <p className="text-[11px] font-extrabold text-emerald-800">
                      {(() => {
                        const d = Number(postReceiveAmount) - Number(postGiveAmount);
                        if (d > 0) return `(${d.toLocaleString('bn-BD')} টাকা বেশি)`;
                        if (d < 0) return `(${Math.abs(d).toLocaleString('bn-BD')} টাকা কম)`;
                        return '(সমান রেট)';
                      })()}
                    </p>
                  </div>
                )}

                {/* Mandatory WhatsApp Contact Number */}
                <div>
                  <label className="text-[10px] font-black text-[#128C7E] uppercase tracking-wider flex items-center gap-1 mb-1">
                    <MessageCircle className="w-3.5 h-3.5 text-[#25D366]" />
                    <span>হোয়াটসঅ্যাপ কন্টাক্ট নাম্বার * (বাধ্যতামূলক)</span>
                  </label>
                  <input
                    type="tel"
                    inputMode="tel"
                    placeholder="যেমনঃ 01XXXXXXXXX"
                    value={postWhatsapp}
                    onChange={e => setPostWhatsapp(e.target.value)}
                    className="w-full bg-[#25D366]/5 p-3 rounded-xl border border-[#25D366]/40 text-sm font-black font-mono outline-none focus:bg-white focus:border-[#25D366]"
                  />
                  <p className="text-[10px] font-bold text-slate-500 mt-1">
                    কোনো সমস্যা হলে অন্য সদস্যরা এই নাম্বারে সরাসরি হোয়াটসঅ্যাপে যোগাযোগ করতে পারবেন।
                  </p>
                </div>

                {/* Note */}
                <div>
                  <label className="text-[10px] font-black text-slate-600 uppercase tracking-wider block mb-1">মন্তব্য / শর্ত (ঐচ্ছিক)</label>
                  <textarea
                    rows={3}
                    maxLength={250}
                    placeholder="কোনো বাড়তি শর্ত বা সময়সীমা থাকলে লিখুন..."
                    value={postNote}
                    onChange={e => setPostNote(e.target.value)}
                    className="w-full bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs font-bold outline-none focus:bg-white focus:border-[#015E34]"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleSavePost}
                  disabled={isSavingPost}
                  className="w-full py-3.5 bg-[#015E34] hover:bg-[#014022] text-white font-black text-sm rounded-2xl shadow-lg flex items-center justify-center gap-2 cursor-pointer active:scale-98 transition"
                >
                  {isSavingPost ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>সংরক্ষণ হচ্ছে...</span>
                    </>
                  ) : (
                    <span>{editingPost ? 'পোস্ট আপডেট করুন' : 'পোস্ট প্রকাশ করুন'}</span>
                  )}
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {/* MODAL D: AUTO POPUP FOR POST OWNER TO CONFIRM / REJECT DEAL REQUEST */}
        {confirmModalReq && (
          <div className="fixed inset-0 z-[105] flex items-center justify-center bg-slate-900/70 backdrop-blur-sm p-4">
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="w-full max-w-md bg-white rounded-3xl overflow-hidden shadow-2xl border border-amber-300"
            >
              <div className="bg-gradient-to-r from-amber-500 to-orange-500 text-white px-5 py-4 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Bell className="w-5 h-5 animate-bounce" />
                  <div>
                    <h3 className="font-black text-base leading-tight">ডিল কনফার্ম করুন</h3>
                    <p className="text-[10px] font-bold text-amber-100">অনুমতি দিলে ১৫ মিনিটের এডমিন ডিল শুরু হবে</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmModalReq(null)}
                  className="p-1.5 bg-white/15 hover:bg-white/25 rounded-full cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-5 space-y-4 text-left">
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-1 text-xs">
                  <p className="text-[10px] font-black text-slate-400 uppercase">অনুরোধকারী সদস্য</p>
                  <p className="font-black text-slate-900 text-sm">
                    {confirmModalReq.requesterName} {confirmModalReq.requesterMemberId ? `(${confirmModalReq.requesterMemberId})` : ''}
                  </p>
                  <p className="font-bold text-emerald-800 pt-1">{confirmModalReq.postSummary}</p>
                </div>

                {confirmModalReq.requesterPhone && (
                  <a
                    href={buildWhatsappUrl(confirmModalReq.requesterPhone, `হ্যালো ${confirmModalReq.requesterName}, BNB ডিল (${confirmModalReq.postSummary}) নিয়ে কথা বলছি।`)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-2.5 bg-[#25D366]/15 text-[#128C7E] border border-[#25D366]/40 rounded-xl text-xs font-black flex items-center justify-center gap-1.5"
                  >
                    <MessageCircle className="w-4 h-4 text-[#25D366]" />
                    <span>হোয়াটসঅ্যাপে যোগাযোগ করুন</span>
                  </a>
                )}

                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3 text-[11px] font-bold text-amber-900">
                  কনফার্ম করার পর এই ডিলটি সম্পূর্ণ না হওয়া পর্যন্ত আপনি পোস্টটি এডিট করতে পারবেন না। লেনদেন সম্পন্ন হলেই আবার এডিট করতে পারবেন।
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={respondingReqId === confirmModalReq.id}
                    onClick={() => void handleRespondDealRequest(confirmModalReq, 'reject')}
                    className="py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-2xl text-xs font-black cursor-pointer"
                  >
                    বাতিল করুন
                  </button>
                  <button
                    type="button"
                    disabled={respondingReqId === confirmModalReq.id}
                    onClick={() => void handleRespondDealRequest(confirmModalReq, 'confirm')}
                    className="py-3 bg-[#015E34] hover:bg-[#014022] text-white rounded-2xl text-xs font-black cursor-pointer shadow-md flex items-center justify-center gap-1.5"
                  >
                    {respondingReqId === confirmModalReq.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                    <span>কনফার্ম করুন</span>
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
        {/* 6. PIN VERIFICATION DIALOG MODAL */}
        {showPinPrompt && (
          <div className="fixed inset-0 z-[100] flex flex-col bg-slate-900/60 backdrop-blur-sm">
            <div className="h-10 shrink-0 bg-[#004a2c] w-full"></div>
            <motion.div 
              initial={{ y: "100%" }} 
              animate={{ y: 0 }} 
              exit={{ y: "100%" }} 
              transition={{ type: "spring", damping: 25, stiffness: 200 }} 
              className="flex-1 bg-white rounded-t-[32px] flex flex-col overflow-hidden text-left"
            >
              <div className="bg-[#004a2c] text-white px-6 py-4 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-white/10 rounded-xl">
                    <Lock className="w-5 h-5 text-white" />
                  </div>
                  <div>
                    <h3 className="font-bold text-lg">নিরাপত্তা নিশ্চিতকরণ</h3>
                    <p className="text-[10px] text-emerald-200 uppercase tracking-widest font-bold">Wallet Security PIN</p>
                  </div>
                </div>
                <button onClick={() => setShowPinPrompt(null)} className="p-2 hover:bg-white/10 rounded-full transition cursor-pointer">
                  <X className="w-6 h-6" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-6 space-y-6">
                <div className="text-center space-y-2">
                  <p className="text-sm text-slate-600 font-bold leading-normal">
                    {showPinPrompt.action === 'yes_received'
                      ? 'টাকা বুঝে পেয়েছেন তা নিশ্চিত করতে দয়া করে আপনার ওয়ালেট পিন নম্বরটি প্রদান করুন।'
                      : 'লেনদেন সম্পূর্ণ করতে দয়া করে আপনার ওয়ালেট পিন নম্বরটি প্রদান করুন।'}
                  </p>
                </div>

                <div className="space-y-4">
                  <BiometricStatusNotice
                    enrolled={exchangeStepBioPrompt.enrolled}
                    checking={exchangeStepBioPrompt.checking}
                    errorMsg={exchangeStepBioPrompt.errorMsg}
                    onRetry={exchangeStepBioPrompt.retryBiometric}
                  />
                  <input
                    type="password"
                    inputMode="numeric"
                    placeholder="আপনার ৪ ডিজিট ওয়ালেট পিন লিখুন"
                    maxLength={4}
                    value={actionPin}
                    onChange={e => setActionPin(convertBengaliToEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 4))}
                    className="w-full bg-slate-50 p-5 rounded-2xl border border-slate-200 text-2xl font-extrabold text-center font-mono focus:bg-white outline-none focus:ring-4 focus:ring-emerald-500/10 transition-all"
                  />

                  <div className="grid grid-cols-2 gap-4 pt-4">
                    <button
                      onClick={() => setShowPinPrompt(null)}
                      disabled={isProcessing}
                      className="py-4 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-2xl text-sm font-black transition cursor-pointer"
                    >
                      বাতিল করুন
                    </button>
                    <button
                      onClick={executePinVerifiedAction}
                      disabled={isProcessing}
                      className="py-4 bg-[#004a2c] hover:bg-[#003a22] text-white rounded-2xl text-sm font-black transition cursor-pointer flex items-center justify-center gap-2 shadow-lg shadow-emerald-900/20"
                    >
                      {isProcessing ? <Loader2 className="w-5 h-5 animate-spin" /> : 'নিশ্চিত করুন'}
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        )}

        {/* 7. HIGH-SPEED CUSTOM DIGITAL TRANSACTION MONEY RECEIPT POPUP MODAL */}
        {receiptModal && (
          <div className="fixed inset-0 z-[200] flex flex-col bg-slate-900/60 backdrop-blur-sm">
            <div className="h-10 shrink-0 bg-[#004a2c] w-full"></div>
            <motion.div 
              initial={{ y: "100%" }} 
              animate={{ y: 0 }} 
              exit={{ y: "100%" }} 
              transition={{ type: "spring", damping: 25, stiffness: 200 }} 
              className="flex-1 bg-white rounded-t-[32px] flex flex-col overflow-hidden text-left"
            >
              <div className="bg-[#004a2c] text-white px-6 py-4 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-white/10 rounded-xl">
                    <FileText className="w-5 h-5 text-white" />
                  </div>
                  <div>
                    <h3 className="font-bold text-lg">{receiptModal.title}</h3>
                    <p className="text-[10px] text-emerald-200 uppercase tracking-widest font-bold">BNB Business Network Gateway</p>
                  </div>
                </div>
                <button onClick={() => setReceiptModal(null)} className="p-2 hover:bg-white/10 rounded-full transition cursor-pointer">
                  <X className="w-6 h-6" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-6 space-y-6">
                <div className="bg-emerald-50 border border-emerald-200/80 rounded-[2rem] p-8 text-center space-y-2">
                  <span className="text-[12px] font-black text-emerald-800 uppercase tracking-widest block">টাকার পরিমাণ (Amount)</span>
                  <span className="text-5xl font-black text-emerald-950 font-mono block">
                    ৳{receiptModal.amount.toLocaleString('bn-BD')}
                  </span>
                  <div className="inline-flex items-center gap-2 mt-4 px-4 py-2 bg-emerald-100 text-emerald-900 border border-emerald-200 text-xs font-black rounded-full shadow-sm">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    {receiptModal.statusBadge}
                  </div>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-[2rem] p-6 space-y-4">
                  <div className="flex justify-between items-center border-b border-slate-200/60 pb-3">
                    <span className="text-slate-500 font-bold text-xs uppercase tracking-wider">ট্রানজেকশন আইডি</span>
                    <span className="font-mono font-black text-slate-950 bg-white px-3 py-1 rounded-lg border border-slate-200">
                      {receiptModal.txnId}
                    </span>
                  </div>

                  <div className="flex justify-between items-start border-b border-slate-200/60 pb-3">
                    <span className="text-slate-500 font-bold text-xs uppercase tracking-wider">সময় ও তারিখ</span>
                    <span className="font-black text-slate-900 text-right text-xs">
                      {receiptModal.timestamp}
                    </span>
                  </div>

                  <div className="flex justify-between items-center border-b border-slate-200/60 pb-3">
                    <span className="text-slate-500 font-bold text-xs uppercase tracking-wider">সবুজ পক্ষ (দাতা)</span>
                    <span className="font-black text-slate-900 text-xs">
                      {receiptModal.senderName} {receiptModal.senderPhone ? `(${receiptModal.senderPhone})` : ''}
                    </span>
                  </div>

                  <div className="flex justify-between items-center border-b border-slate-200/60 pb-3">
                    <span className="text-slate-500 font-bold text-xs uppercase tracking-wider">লাল পক্ষ (গ্রহীতা)</span>
                    <span className="font-black text-slate-900 text-xs">
                      {receiptModal.recipientName} {receiptModal.recipientPhone ? `(${receiptModal.recipientPhone})` : ''}
                    </span>
                  </div>

                  {receiptModal.fine !== undefined && receiptModal.fine > 0 && (
                    <div className="flex justify-between items-center border-b border-slate-200/60 pb-3 text-rose-700">
                      <span className="font-bold text-xs uppercase tracking-wider">জরিমানা</span>
                      <span className="font-black font-mono text-sm">৳{receiptModal.fine}</span>
                    </div>
                  )}

                  <div className="pt-2 text-xs text-slate-700 leading-relaxed font-bold bg-white/50 p-4 rounded-2xl border border-slate-100">
                    <span className="text-slate-400 block mb-1 uppercase tracking-tighter text-[10px]">লেনদেন বিবরণ</span>
                    {receiptModal.note}
                  </div>
                </div>

                <div className="text-[10px] text-slate-400 text-center font-bold pb-4">
                  🔒 100% নিরাপদ এনক্রিপ্টেড ডিজিটাল মানি রিসিট • BNB Bangladesh
                </div>
              </div>

              <div className="p-6 bg-slate-50 border-t border-slate-200 flex gap-4 shrink-0">
                <button
                  onClick={copyReceiptToClipboard}
                  className="flex-1 py-4 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-2xl text-sm font-black transition cursor-pointer flex items-center justify-center gap-2 shadow-sm"
                >
                  {copiedReceipt ? (
                    <>
                      <Check className="w-5 h-5 text-emerald-600" />
                      <span className="text-emerald-700">কপি হয়েছে!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-5 h-5" />
                      <span>রিসিট কপি করুন</span>
                    </>
                  )}
                </button>

                <button
                  onClick={() => setReceiptModal(null)}
                  className="flex-1 py-4 bg-[#004a2c] hover:bg-[#003a22] text-white rounded-2xl text-sm font-black transition cursor-pointer shadow-lg shadow-emerald-900/20"
                >
                  সম্পন্ন
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {/* 8. PREVIOUS DEALS HISTORY MODAL */}
        {showHistoryModal && (
          <div className="fixed inset-0 z-[100] flex flex-col bg-slate-900/60 backdrop-blur-sm">
            <div className="h-10 shrink-0 bg-[#004a2c] w-full"></div>
            <motion.div 
              initial={{ y: "100%" }} 
              animate={{ y: 0 }} 
              exit={{ y: "100%" }} 
              transition={{ type: "spring", damping: 25, stiffness: 200 }} 
              className="flex-1 bg-white rounded-t-[32px] flex flex-col overflow-hidden text-left"
            >
              <div className="bg-[#004a2c] text-white px-6 py-4 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-white/10 rounded-xl">
                    <Clock className="w-5 h-5 text-white" />
                  </div>
                  <div>
                    <h3 className="font-bold text-lg">পূর্ববর্তী লেনদেন হিসাব</h3>
                    <p className="text-[10px] text-emerald-200 uppercase tracking-widest font-bold">Transaction History</p>
                  </div>
                </div>
                <button onClick={() => setShowHistoryModal(false)} className="p-2 hover:bg-white/10 rounded-full transition cursor-pointer">
                  <X className="w-6 h-6" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
                {historyDeals.length === 0 ? (
                  <div className="py-20 text-center space-y-4">
                    <div className="w-20 h-20 bg-slate-50 rounded-full flex items-center justify-center mx-auto border border-slate-100">
                      <Clock className="w-10 h-10 text-slate-200" />
                    </div>
                    <p className="text-slate-400 font-bold">এখনো কোনো নিরাপদ লেনদেন সম্পন্ন হয়নি।</p>
                  </div>
                ) : (
                  <div className="space-y-4 pb-12">
                    {historyDeals.map((deal, idx) => (
                      <div key={`${deal.id}-${idx}`} className="bg-white p-5 rounded-[2rem] border border-slate-100 shadow-sm hover:shadow-md transition-shadow flex justify-between items-center group">
                        <div className="space-y-1 text-left">
                          <p className="font-black text-lg text-slate-900">৳{deal.amount.toLocaleString()} <span className="text-[10px] text-slate-400 font-mono">BNB</span></p>
                          <p className="text-xs text-slate-500 font-bold">প্রাপকঃ <span className="text-slate-800">{deal.recipientName}</span></p>
                          <div className="flex items-center gap-1 text-[10px] text-slate-400 font-bold uppercase tracking-tighter">
                            <Clock className="w-3 h-3" />
                            {deal.completedAt ? new Date(deal.completedAt).toLocaleString('bn-BD') : ''}
                          </div>
                        </div>
                        <div className="text-right space-y-2">
                          <span className="text-[10px] bg-emerald-50 text-emerald-700 border border-emerald-100 px-4 py-1 rounded-full font-black uppercase tracking-widest shadow-xs">
                            সম্পন্ন
                          </span>
                          {deal.fine > 0 && (
                            <p className="text-[11px] text-rose-600 font-black bg-rose-50 px-3 py-1 rounded-lg">জরিমানাঃ ৳{deal.fine}</p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="p-6 bg-slate-50 border-t border-slate-100 shrink-0">
                <button
                  onClick={() => setShowHistoryModal(false)}
                  className="w-full py-4 bg-[#004a2c] hover:bg-[#003a22] text-white rounded-2xl text-sm font-black transition cursor-pointer shadow-lg shadow-emerald-900/20"
                >
                  ফিরে যান
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default MoneyExchangeModule;

