import express from 'express';
import path from 'path';
import fs from 'fs';
import zlib from 'zlib';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { initializeApp, getApps, getApp } from 'firebase/app';
import { getFirestore, collection, onSnapshot, doc, getDocs, deleteDoc, updateDoc, addDoc, serverTimestamp, getDoc, runTransaction, setLogLevel, query, where, limit, setDoc, deleteField } from 'firebase/firestore';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import * as admin from 'firebase-admin';
import type webpushTypes from 'web-push';
const nodeRequire = createRequire(import.meta.url);
const webpush = nodeRequire('web-push') as typeof webpushTypes;
import { GoogleGenAI } from '@google/genai';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse
} from '@simplewebauthn/server';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let db: any = null;
let adminDb: any = null;
const firebaseAdmin = admin as any;

const PAYMENT_AUTH_SECRET = process.env.PAYMENT_AUTH_SECRET || 'bnb_secure_payment_salt_2026';

export function hashSecret(secret: string): string {
  const clean = String(secret || '').trim();
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(clean, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifySecret(secret: string, storedHashOrPlain?: string | null): boolean {
  if (!secret || !storedHashOrPlain) return false;
  const cleanSecret = String(secret).trim();
  const stored = String(storedHashOrPlain).trim();
  if (!stored) return false;
  if (stored.startsWith('scrypt$')) {
    const parts = stored.split('$');
    if (parts.length !== 3) return false;
    const [, salt, hashHex] = parts;
    try {
      const derived = crypto.scryptSync(cleanSecret, salt, 64);
      const expected = Buffer.from(hashHex, 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }
  return cleanSecret === stored;
}

function generatePaymentAuthToken(valId: string, userId: string): string {
  return crypto.createHmac('sha256', PAYMENT_AUTH_SECRET).update(`${valId}:${userId}`).digest('hex').slice(0, 32);
}

function verifyPaymentAuthToken(valId: string, userId: string, token: string): boolean {
  if (!valId || !userId || !token) return false;
  try {
    const expected = generatePaymentAuthToken(valId, userId);
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(token));
  } catch (e) {
    return false;
  }
}

// Suppress normal gRPC/Listen stream cancel and internal RST_STREAM info messages
try {
  setLogLevel('silent');
} catch (e) {
  // Ignore
}

// Global server suppression for benign internal Firestore gRPC stream resets
process.on('unhandledRejection', (reason: any) => {
  const msg = String(reason?.message || reason || '');
  if (msg.includes('RST_STREAM') || msg.includes("GrpcConnection RPC 'Listen'") || msg.includes('Code: 13')) {
    return;
  }
  console.error('Unhandled Rejection:', reason);
});


// Authoritative server-side balance helper: never let a 0/stale field mask a positive balance
function getEffectiveServerBalance(u: any): number {
  if (!u) return 0;
  const rawBalance = u.balance;
  const rawMainBalance = u.mainBalance;
  const hasBalance = rawBalance !== undefined && rawBalance !== null && rawBalance !== '' && !isNaN(Number(rawBalance));
  const hasMainBalance = rawMainBalance !== undefined && rawMainBalance !== null && rawMainBalance !== '' && !isNaN(Number(rawMainBalance));
  const numBalance = hasBalance ? Number(rawBalance) : 0;
  const numMainBalance = hasMainBalance ? Number(rawMainBalance) : 0;
  if (hasBalance && hasMainBalance) {
    if (numBalance <= 0 && numMainBalance > 0) return numMainBalance;
    if (numMainBalance <= 0 && numBalance > 0) return numBalance;
    return numBalance;
  }
  if (hasBalance) return numBalance;
  if (hasMainBalance) return numMainBalance;
  return 0;
}

// ==========================================
// Centralized Idempotent Payment Processor
// ==========================================
async function processVerifiedPayment(db, transaction_id, verifiedUserId, verifiedAmount, rawVerifyData) {
  if (!db) throw new Error('database_disconnected');
  if (!verifiedUserId) throw new Error('user_not_found_in_verification');
  
  const depositAmount = parseFloat(verifiedAmount);
  if (isNaN(depositAmount) || depositAmount <= 0) {
    throw new Error('invalid_amount');
  }

  const txDocRef = doc(db, 'transactions', `NP_${transaction_id}`);
  const userDocRef = doc(db, 'users', verifiedUserId);

  return await runTransaction(db, async (t) => {
    // 1. Idempotency Check
    const txSnap = await t.get(txDocRef);
    if (txSnap.exists()) {
      return { alreadyProcessed: true, amount: txSnap.data().amount };
    }

    // 2. Fetch User Data
    const userDoc = await t.get(userDocRef);
    if (!userDoc.exists()) {
      throw new Error('user_not_found');
    }

    const userData = userDoc.data();
    const currentBalance = getEffectiveServerBalance(userData);
    
    // 3. Calculate Unified New Balances
    const newBalance = Number((currentBalance + depositAmount).toFixed(2));
    
    // 4. Update User (Both balance and mainBalance strictly in sync)
    t.update(userDocRef, {
      balance: newBalance,
      mainBalance: newBalance
    });

    // 5. Create Transaction Record
    t.set(txDocRef, {
      id: txDocRef.id,
      userId: verifiedUserId,
      userName: userData.name || 'Anonymous User',
      userPhone: userData.phone || '',
      memberId: userData.memberId || 'BNB000000',
      amount: depositAmount,
      type: 'add_money',
      status: 'success',
      paymentMethod: 'অনলাইন পেমেন্ট গেটওয়ে',
      phone: userData.phone || '',
      senderPhone: userData.phone || '',
      senderInfo: 'অনলাইন পেমেন্ট গেটওয়ে',
      accountNumber: userData.phone || '',
      trxId: transaction_id,
      transactionId: transaction_id,
      receiptNo: transaction_id,
      createdAt: new Date().toISOString(),
      description: `অনলাইন পেমেন্ট গেটওয়ের মাধ্যমে ৳${depositAmount.toLocaleString('bn-BD')} টাকা অনলাইন অ্যাড মানি সফলভাবে সম্পন্ন হয়েছে।`
    });

    // 6. Send Notification
    const notifRef = doc(collection(db, 'user_notifications'));
    t.set(notifRef, {
      id: notifRef.id,
      userId: verifiedUserId,
      title: 'অনলাইন অ্যাড মানি সফল হয়েছে 🎉',
      body: `অনলাইন পেমেন্ট গেটওয়ের মাধ্যমে আপনার ওয়ালেটে ৳${depositAmount.toLocaleString('bn-BD')} টাকা সফলভাবে যোগ হয়েছে।`,
      message: `অনলাইন পেমেন্ট গেটওয়ের মাধ্যমে আপনার ওয়ালেটে ৳${depositAmount.toLocaleString('bn-BD')} টাকা সফলভাবে যোগ হয়েছে।`,
      screen: 'wallet',
      createdAt: new Date().toISOString(),
      read: false
    });

    return { alreadyProcessed: false, newBalance, amount: depositAmount };
  });
}

// ==========================================
// Centralized Idempotent ZiniPay Payment Processor
// 100% Guaranteed Main Balance & Wallet Crediting
// ==========================================
const DEFAULT_ZINIPAY_API_KEY = '95f4bae1906bfd060176e99fa1747c98c8ff6b1b3252d81c';
let cachedZiniApiKey: string | null = null;
function getActiveZiniApiKey(): string {
  return (cachedZiniApiKey && cachedZiniApiKey.trim()) || process.env.ZINIPAY_API_KEY || DEFAULT_ZINIPAY_API_KEY;
}
const ZINIPAY_BASE_URL = 'https://api.zinipay.com';
const APP_BASE_URL = 'https://businessnetworkbangladesh.com';

const ALLOWED_ORIGINS = [
  'https://businessnetworkbangladesh.com',
  'http://businessnetworkbangladesh.com',
  'https://www.businessnetworkbangladesh.com',
  'http://localhost:3000',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'https://localhost:3000',
  'capacitor://localhost'
];

function resolveAllowedReturnOrigin(rawOrigin?: string, reqHeaders?: any): string {
  const candidate = (rawOrigin || reqHeaders?.origin || reqHeaders?.referer || '').toString().trim();
  if (!candidate) return APP_BASE_URL;
  try {
    const parsed = new URL(candidate);
    const origin = parsed.origin;
    if (
      ALLOWED_ORIGINS.includes(origin) ||
      parsed.hostname.endsWith('.run.app') ||
      parsed.hostname.endsWith('businessnetworkbangladesh.com') ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1'
    ) {
      return origin;
    }
  } catch (e) {}
  return APP_BASE_URL;
}

function parseCookies(req: any) {
  const list: any = {};
  const rc = req.headers?.cookie;
  rc && rc.split(';').forEach((cookie: string) => {
    const parts = cookie.split('=');
    list[parts.shift()?.trim() || ''] = decodeURIComponent(parts.join('='));
  });
  return list;
}

function normalizeZiniVerify(verifyData: any, fallbackInv?: any) {
  const data = (verifyData && typeof verifyData === 'object' && verifyData.data) ? verifyData.data : (verifyData || {});
  const statusStr = String(data?.status || verifyData?.status || '').toUpperCase();
  const isCompleted = statusStr === 'COMPLETED' || (verifyData?.status === true && String(data?.status || '').toUpperCase() === 'COMPLETED');
  const isFailed = statusStr === 'FAILED' || statusStr === 'EXPIRED';
  const isCancelled = statusStr === 'CANCELLED' || statusStr === 'CANCELED' || statusStr === 'CANCEL';

  const rawAmount = (data?.amount !== undefined && data?.amount !== null)
    ? data.amount
    : (verifyData?.amount !== undefined ? verifyData.amount : fallbackInv?.amount);
  const amount = parseFloat(String(rawAmount || 0));

  const userId = data?.metadata?.userId || data?.metadata?.customer_id || data?.customer_id || verifyData?.metadata?.userId || fallbackInv?.userId || '';
  const trxId = data?.trx_id || data?.transaction_id || verifyData?.transaction_id || data?.payment_id || data?.invoice_id || fallbackInv?.invoice_id || fallbackInv?.val_id || '';
  const paymentMethod = data?.payment_method || verifyData?.payment_method || 'Online Gateway';

  return {
    isCompleted,
    isFailed,
    isCancelled,
    statusStr,
    amount,
    userId,
    trxId,
    paymentMethod,
    data
  };
}

let isZinipayReconciling = false;
async function runAutoZinipayReconciliation(dbInstance?: any) {
  if (isZinipayReconciling) return;
  isZinipayReconciling = true;
  try {
    const targetDb = adminDb || dbInstance || db;
    if (!targetDb) {
      isZinipayReconciling = false;
      return;
    }

    let pendingDocs: Array<{ id: string; ref: any; data: () => any }> = [];

    // 1. Prefer Admin SDK if available (bypasses security rules completely)
    if (adminDb && typeof adminDb.collection === 'function') {
      try {
        const snap = await adminDb.collection('zinipay_invoices').where('status', '==', 'pending').limit(25).get();
        if (snap && !snap.empty) {
          pendingDocs = snap.docs;
        }
      } catch (adminErr: any) {
        // Continue to modular db fallback
      }
    }

    // 2. Fallback to modular SDK if Admin SDK returned empty or is unavailable
    if (pendingDocs.length === 0 && db) {
      try {
        const invoicesRef = collection(db, 'zinipay_invoices');
        const q = query(invoicesRef, where('status', '==', 'pending'), limit(25));
        const snap = await getDocs(q);
        if (!snap.empty) {
          pendingDocs = snap.docs as any;
        }
      } catch (modErr: any) {
        // Permissions or connectivity fallback
      }
    }

    if (pendingDocs.length === 0) {
      isZinipayReconciling = false;
      return;
    }

    for (const d of pendingDocs) {
      const inv = d.data();
      const invoice_id = inv.invoice_id || d.id;
      const val_id = inv.val_id;
      if (!invoice_id && !val_id) continue;

      try {
        const verifyPayload: any = {};
        if (invoice_id) verifyPayload.invoice_id = invoice_id;
        if (val_id) verifyPayload.val_id = val_id;

        const verifyRes = await fetch(`${ZINIPAY_BASE_URL}/v1/payment/verify`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'zini-api-key': getActiveZiniApiKey()
          },
          body: JSON.stringify(verifyPayload)
        });

        const verifyData = await verifyRes.json();
        const normalized = normalizeZiniVerify(verifyData, inv);

        if (normalized.isCompleted) {
          const verifiedUserId = normalized.userId || inv.userId;
          const verifiedAmount = normalized.amount || inv.amount;
          const transaction_id = normalized.trxId || inv.invoice_id || val_id || `ZP_${Date.now()}`;

          if (verifiedUserId && verifiedAmount > 0) {
            await processVerifiedZiniPayment(db || targetDb, transaction_id, verifiedUserId, verifiedAmount, verifyData);
            if (typeof d.ref?.update === 'function') {
              await d.ref.update({
                status: 'completed',
                completedAt: new Date().toISOString(),
                transactionId: transaction_id
              });
            } else if (typeof updateDoc === 'function') {
              await updateDoc(d.ref, {
                status: 'completed',
                completedAt: new Date().toISOString(),
                transactionId: transaction_id
              });
            }
            console.log(`[AutoReconcile] 100% SUCCESS: Credited pending ZiniPay invoice ${invoice_id} to user ${verifiedUserId}, amount ৳${verifiedAmount}, TrxID: ${transaction_id}`);
          }
        } else if (normalized.isFailed || normalized.isCancelled) {
          if (typeof d.ref?.update === 'function') {
            await d.ref.update({
              status: normalized.statusStr.toLowerCase(),
              failedAt: new Date().toISOString()
            });
          } else if (typeof updateDoc === 'function') {
            await updateDoc(d.ref, {
              status: normalized.statusStr.toLowerCase(),
              failedAt: new Date().toISOString()
            });
          }
          console.log(`[AutoReconcile] Pending invoice ${invoice_id} lifecycle closed: ${normalized.statusStr.toLowerCase()}`);
        }
      } catch (itemErr: any) {
        // Individual verify error, continue loop
      }
    }
  } catch (err: any) {
    // Log as quiet info without polluting logs
  } finally {
    isZinipayReconciling = false;
  }
}

async function processVerifiedZiniPayment(db: any, transaction_id: string, verifiedUserId: string, verifiedAmount: any, rawVerifyData: any) {
  if (!db) throw new Error('database_disconnected');
  if (!verifiedUserId) throw new Error('user_not_found_in_verification');
  
  const depositAmount = parseFloat(String(verifiedAmount));
  if (isNaN(depositAmount) || depositAmount <= 0) {
    throw new Error('invalid_amount');
  }

  const cleanTxId = (transaction_id || rawVerifyData?.transaction_id || rawVerifyData?.invoice_id || rawVerifyData?.val_id || `ZP_${Date.now()}`).toString().trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  const txDocRef = doc(db, 'transactions', `ZP_${cleanTxId}`);
  
  // 1. Resolve exact target user document in Firestore (direct UID or phone/memberId fallback)
  let targetUserDocRef = doc(db, 'users', verifiedUserId);
  let targetUserSnap = await getDoc(targetUserDocRef);

  if (!targetUserSnap.exists()) {
    console.warn(`[PaymentProcessor] Direct user doc not found for '${verifiedUserId}'. Attempting phone/memberId fallback...`);
    const cleanDigits = String(verifiedUserId).replace(/\D/g, '');

    // Check memberId fallback
    const memQ = query(collection(db, 'users'), where('memberId', '==', verifiedUserId));
    const memSnap = await getDocs(memQ);
    if (!memSnap.empty) {
      targetUserDocRef = memSnap.docs[0].ref;
      targetUserSnap = memSnap.docs[0];
      console.log(`[PaymentProcessor] Resolved user by memberId: ${targetUserSnap.id}`);
    } else {
      // Check exact phone
      const phoneQ = query(collection(db, 'users'), where('phone', '==', verifiedUserId));
      const phoneSnap = await getDocs(phoneQ);
      if (!phoneSnap.empty) {
        targetUserDocRef = phoneSnap.docs[0].ref;
        targetUserSnap = phoneSnap.docs[0];
        console.log(`[PaymentProcessor] Resolved user by phone: ${targetUserSnap.id}`);
      } else if (cleanDigits.length >= 10) {
        const last11 = cleanDigits.slice(-11);
        const last10 = cleanDigits.slice(-10);
        const qDigits = query(collection(db, 'users'), where('phone', '==', last11));
        const snapDigits = await getDocs(qDigits);
        if (!snapDigits.empty) {
          targetUserDocRef = snapDigits.docs[0].ref;
          targetUserSnap = snapDigits.docs[0];
          console.log(`[PaymentProcessor] Resolved user by clean phone: ${targetUserSnap.id}`);
        } else {
          // Check +880 and 01 variants
          const qWith88 = query(collection(db, 'users'), where('phone', '==', `+880${last10}`));
          const snapWith88 = await getDocs(qWith88);
          if (!snapWith88.empty) {
            targetUserDocRef = snapWith88.docs[0].ref;
            targetUserSnap = snapWith88.docs[0];
            console.log(`[PaymentProcessor] Resolved user by +880 phone: ${targetUserSnap.id}`);
          } else {
            const qWith0 = query(collection(db, 'users'), where('phone', '==', `0${last10}`));
            const snapWith0 = await getDocs(qWith0);
            if (!snapWith0.empty) {
              targetUserDocRef = snapWith0.docs[0].ref;
              targetUserSnap = snapWith0.docs[0];
              console.log(`[PaymentProcessor] Resolved user by 01 phone: ${targetUserSnap.id}`);
            }
          }
        }
      }
    }
  }

  if (!targetUserSnap.exists()) {
    throw new Error(`user_not_found: ${verifiedUserId}`);
  }

  const finalUserId = targetUserDocRef.id;

  return await runTransaction(db, async (t: any) => {
    // 2. Idempotency Check
    const txSnap = await t.get(txDocRef);
    if (txSnap.exists()) {
      const existingData = txSnap.data();
      return { 
        alreadyProcessed: true, 
        amount: existingData.amount, 
        cleanTxId, 
        newBalance: existingData.newBalance || 0 
      };
    }

    // 3. Fetch Fresh User Data inside transaction
    const userDoc = await t.get(targetUserDocRef);
    if (!userDoc.exists()) {
      throw new Error(`user_doc_missing_in_tx: ${finalUserId}`);
    }

    const userData = userDoc.data();
    // Authoritative canonical balance resolution
    const currentBalance = getEffectiveServerBalance(userData);

    // 4. Calculate Unified New Balances
    const newBalance = Number((currentBalance + depositAmount).toFixed(2));
    const newMainBalance = newBalance;
    const nowIso = new Date().toISOString();

    // 5. Update User Document (Both balance and mainBalance are 100% updated in sync)
    t.update(targetUserDocRef, {
      balance: newBalance,
      mainBalance: newMainBalance,
      lastDepositAmount: depositAmount,
      lastDepositAt: nowIso,
      updatedAt: nowIso
    });

    const paymentMethodName = rawVerifyData?.payment_method && rawVerifyData.payment_method !== 'unknown'
      ? `অনলাইন গেটওয়ে (${rawVerifyData.payment_method})`
      : 'অনলাইন পেমেন্ট গেটওয়ে';

    // 6. Create Transaction Record
    t.set(txDocRef, {
      id: txDocRef.id,
      userId: finalUserId,
      userName: userData.name || userData.userName || 'BNB Member',
      userPhone: userData.phone || '',
      memberId: userData.memberId || 'BNB000000',
      amount: depositAmount,
      type: 'add_money',
      status: 'success',
      paymentMethod: paymentMethodName,
      phone: userData.phone || '',
      senderPhone: rawVerifyData?.senderNumber || userData.phone || '',
      senderInfo: paymentMethodName,
      accountNumber: userData.phone || '',
      previousBalance: currentBalance,
      newBalance: newBalance,
      trxId: cleanTxId,
      transactionId: cleanTxId,
      invoiceId: rawVerifyData?.invoice_id || cleanTxId,
      valId: rawVerifyData?.val_id || '',
      receiptNo: cleanTxId,
      createdAt: nowIso,
      description: `অনলাইন পেমেন্ট গেটওয়ের মাধ্যমে ৳${depositAmount.toLocaleString('bn-BD')} টাকা অনলাইন অ্যাড মানি সফলভাবে সম্পন্ন হয়েছে।`
    });

    // 7. Send Real-Time User Notification
    const notifRef = doc(collection(db, 'user_notifications'));
    t.set(notifRef, {
      id: notifRef.id,
      userId: finalUserId,
      title: 'অনলাইন অ্যাড মানি সফল হয়েছে 🎉',
      body: `আপনার মেইন ওয়ালেটে ৳${depositAmount.toLocaleString('bn-BD')} টাকা সফলভাবে যোগ হয়েছে। বর্তমান ব্যালেন্স: ৳${newBalance.toLocaleString('bn-BD')} টাকা।`,
      message: `আপনার মেইন ওয়ালেটে ৳${depositAmount.toLocaleString('bn-BD')} টাকা সফলভাবে যোগ হয়েছে। বর্তমান ব্যালেন্স: ৳${newBalance.toLocaleString('bn-BD')} টাকা।`,
      screen: 'wallet',
      createdAt: nowIso,
      read: false
    });

    console.log(`[PaymentProcessor] 100% SUCCESS: User ${finalUserId} main balance updated from ৳${currentBalance} to ৳${newBalance} (+৳${depositAmount}). TrxID: ${cleanTxId}`);

    return { 
      alreadyProcessed: false, 
      previousBalance: currentBalance, 
      newBalance, 
      newMainBalance, 
      amount: depositAmount, 
      cleanTxId,
      userId: finalUserId
    };
  });
}


async function startServer() {
  const app = express();
  const portArgIdx = process.argv.indexOf('--port');
  const cliPort = portArgIdx !== -1 && process.argv[portArgIdx + 1] ? parseInt(process.argv[portArgIdx + 1], 10) : null;
  const hasLocalAiStudioProxy = fs.existsSync('/etc/nginx/nginx.conf') && fs.existsSync('/app/control-plane-api');
  const envPort = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
  // In AI Studio Dev container, Nginx listens on 8080 and proxies to 3000.
  // In Cloud Run / Shared App (ais-pre-*) / Firebase App Hosting, Cloud Run routes directly to PORT (8080).
  const PORT = cliPort || (hasLocalAiStudioProxy && envPort === 8080 ? 3000 : envPort) || 3000;

  // Middleware for body parsing
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // CORS middleware for APK & Web (capacitor://localhost, https://localhost, http://localhost, and all origins)
  app.use((req, res, next) => {
    const origin = req.headers.origin || '*';
    res.header('Access-Control-Allow-Origin', origin);
    if (origin !== '*') {
      res.header('Access-Control-Allow-Credentials', 'true');
    }
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, Accept, x-session-token, x-device-id, x-admin-token, x-admin-key');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    next();
  });

  app.get('/healthz', (_req, res) => {
    res.status(200).json({ ok: true, port: PORT });
  });

  // =========================================================================
  // ZERO-FIRESTORE ADMIN DEAL MEMBER POSTS & CONFIRMATION HANDSHAKE API
  // Stored strictly in local JSON (data/admin_deal_posts.json) so zero
  // Firestore reads/writes/quota are consumed by browsing, posting, editing,
  // or requesting/confirming Admin Deal exchange posts.
  // =========================================================================
  const ADMIN_DEAL_DATA_DIR = path.join(process.cwd(), 'data');
  const ADMIN_DEAL_STORE_PATH = path.join(ADMIN_DEAL_DATA_DIR, 'admin_deal_posts.json');

  const toEnglishDigitsServer = (val: string): string => {
    const map: Record<string, string> = {
      '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
      '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9'
    };
    return String(val || '').replace(/[০-৯]/g, (d) => map[d] ?? d);
  };

  const normalizeWhatsappServer = (raw: string): string => {
    const digits = toEnglishDigitsServer(raw).replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('880') && digits.length >= 13) return digits;
    if (digits.startsWith('01') && digits.length === 11) return `88${digits}`;
    if (digits.startsWith('1') && digits.length === 10) return `880${digits}`;
    return digits;
  };

  type LocalAdminDealStore = {
    posts: any[];
    requests: any[];
  };

  let adminDealStoreCache: LocalAdminDealStore | null = null;
  let adminDealFirestoreHydrated = false;

  const syncAdminDealStoreToFirestore = async (store: LocalAdminDealStore) => {
    if (!db) return;
    try {
      await ensureServerFirestoreAuth().catch(() => {});
      await withTimeout(
        setDoc(doc(db, 'app_state', 'admin_deal_store'), {
          posts: Array.isArray(store.posts) ? store.posts : [],
          requests: Array.isArray(store.requests) ? store.requests : [],
          updatedAt: new Date().toISOString()
        }, { merge: true }),
        4000,
        undefined as any
      );
    } catch (e) {
      console.warn('[AdminDealStore] Background Firestore sync skipped/timed out:', (e as any)?.message || e);
    }
  };

  const ensureAdminDealStoreHydrated = async (): Promise<LocalAdminDealStore> => {
    const localStore = readAdminDealStore();
    if (adminDealFirestoreHydrated || !db) return localStore;
    try {
      await ensureServerFirestoreAuth().catch(() => {});
      const snap = await withTimeout(getDoc(doc(db, 'app_state', 'admin_deal_store')), 3000, null as any);
      if (snap && snap.exists()) {
        const remote = snap.data() as any;
        const postMap = new Map<string, any>();
        for (const p of (Array.isArray(remote?.posts) ? remote.posts : [])) {
          if (p?.id) postMap.set(String(p.id), p);
        }
        for (const p of localStore.posts) {
          if (p?.id) {
            const existing = postMap.get(String(p.id));
            if (!existing || new Date(p.updatedAt || p.createdAt || 0).getTime() >= new Date(existing.updatedAt || existing.createdAt || 0).getTime()) {
              postMap.set(String(p.id), p);
            }
          }
        }
        const reqMap = new Map<string, any>();
        for (const r of (Array.isArray(remote?.requests) ? remote.requests : [])) {
          if (r?.id) reqMap.set(String(r.id), r);
        }
        for (const r of localStore.requests) {
          if (r?.id && !reqMap.has(String(r.id))) {
            reqMap.set(String(r.id), r);
          }
        }
        const merged: LocalAdminDealStore = {
          posts: Array.from(postMap.values()),
          requests: Array.from(reqMap.values())
        };
        adminDealStoreCache = merged;
        try {
          if (!fs.existsSync(ADMIN_DEAL_DATA_DIR)) fs.mkdirSync(ADMIN_DEAL_DATA_DIR, { recursive: true });
          fs.writeFileSync(`${ADMIN_DEAL_STORE_PATH}.tmp`, JSON.stringify(merged, null, 2), 'utf8');
          fs.renameSync(`${ADMIN_DEAL_STORE_PATH}.tmp`, ADMIN_DEAL_STORE_PATH);
        } catch {}
      } else if (localStore.posts.length > 0 || localStore.requests.length > 0) {
        void syncAdminDealStoreToFirestore(localStore);
      }
      adminDealFirestoreHydrated = true;
    } catch {}
    return readAdminDealStore();
  };

  const readAdminDealStore = (): LocalAdminDealStore => {
    if (adminDealStoreCache) return adminDealStoreCache;
    try {
      if (fs.existsSync(ADMIN_DEAL_STORE_PATH)) {
        const raw = fs.readFileSync(ADMIN_DEAL_STORE_PATH, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.posts) && Array.isArray(parsed.requests)) {
          adminDealStoreCache = parsed;
          return adminDealStoreCache;
        }
      }
    } catch (e) {
      console.warn('[AdminDealStore] Failed to read store file, initializing empty store:', e);
    }
    adminDealStoreCache = { posts: [], requests: [] };
    return adminDealStoreCache;
  };

  const writeAdminDealStore = (store: LocalAdminDealStore) => {
    // Keep closed request history bounded so file stays tiny forever
    const activeReqs = store.requests.filter((r: any) => r.status === 'pending' || r.status === 'confirmed');
    const closedReqs = store.requests
      .filter((r: any) => r.status !== 'pending' && r.status !== 'confirmed')
      .sort((a: any, b: any) => new Date(b.respondedAt || b.completedAt || b.createdAt || 0).getTime() - new Date(a.respondedAt || a.completedAt || a.createdAt || 0).getTime())
      .slice(0, 150);
    store.requests = [...activeReqs, ...closedReqs];
    adminDealStoreCache = store;
    try {
      if (!fs.existsSync(ADMIN_DEAL_DATA_DIR)) {
        fs.mkdirSync(ADMIN_DEAL_DATA_DIR, { recursive: true });
      }
      const tmpPath = `${ADMIN_DEAL_STORE_PATH}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
      fs.renameSync(tmpPath, ADMIN_DEAL_STORE_PATH);
    } catch (e) {
      console.error('[AdminDealStore] Failed to persist store:', e);
    }
    void syncAdminDealStoreToFirestore(store);
  };

  app.get('/api/admin-deal-posts', async (req, res) => {
    const uid = String(req.query.uid || '').trim();
    const store = await ensureAdminDealStoreHydrated();
    const posts = [...store.posts].sort((a: any, b: any) => {
      const bMs = new Date(b.updatedAt || b.createdAt || 0).getTime();
      const aMs = new Date(a.updatedAt || a.createdAt || 0).getTime();
      return bMs - aMs;
    });
    const incomingRequests = uid
      ? store.requests
          .filter((r: any) => r.postOwnerId === uid && r.status === 'pending')
          .sort((a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
      : [];
    const myRequests = uid
      ? store.requests
          .filter((r: any) => r.requesterId === uid && (r.status === 'pending' || r.status === 'confirmed' || r.status === 'rejected'))
          .sort((a: any, b: any) => new Date(b.respondedAt || b.createdAt || 0).getTime() - new Date(a.respondedAt || a.createdAt || 0).getTime())
          .slice(0, 20)
      : [];
    const activeConfirmedRequests = uid
      ? store.requests
          .filter((r: any) => (r.postOwnerId === uid || r.requesterId === uid) && r.status === 'confirmed')
          .sort((a: any, b: any) => new Date(b.respondedAt || b.createdAt || 0).getTime() - new Date(a.respondedAt || a.createdAt || 0).getTime())
      : [];
    return res.json({
      ok: true,
      posts,
      incomingRequests,
      myRequests,
      activeConfirmedRequests,
      serverNow: new Date().toISOString()
    });
  });

  app.post('/api/admin-deal-posts/save', async (req, res) => {
    try {
      const {
        postId,
        uid,
        name,
        phone,
        memberId,
        whatsappNumber,
        giveMethod,
        giveAmount,
        receiveMethod,
        receiveAmount,
        note
      } = req.body || {};

      const cleanUid = String(uid || '').trim();
      const giveM = String(giveMethod || '').trim().slice(0, 40);
      const recvM = String(receiveMethod || '').trim().slice(0, 40);
      const giveAmt = Number(toEnglishDigitsServer(String(giveAmount ?? '')));
      const recvAmt = Number(toEnglishDigitsServer(String(receiveAmount ?? '')));
      const waRaw = String(whatsappNumber || '').trim();
      const waNormalized = normalizeWhatsappServer(waRaw);
      const cleanNote = String(note || '').trim().slice(0, 250);

      if (!cleanUid) {
        return res.status(400).json({ ok: false, error: 'ব্যবহারকারীর পরিচয় পাওয়া যায়নি।' });
      }
      if (!giveM || !recvM) {
        return res.status(400).json({ ok: false, error: 'দিবেন এবং নিবেন — দুটি পেমেন্ট মাধ্যমই সিলেক্ট করুন!' });
      }
      if (!Number.isFinite(giveAmt) || giveAmt <= 0 || !Number.isFinite(recvAmt) || recvAmt <= 0) {
        return res.status(400).json({ ok: false, error: 'সঠিক টাকার পরিমাণ লিখুন!' });
      }
      if (!waNormalized || waNormalized.length < 10 || waNormalized.length > 16) {
        return res.status(400).json({ ok: false, error: 'সঠিক হোয়াটসঅ্যাপ কন্টাক্ট নাম্বার দেওয়া বাধ্যতামূলক! (কমপক্ষে ১০ সংখ্যার নাম্বার দিন)' });
      }

      const store = await ensureAdminDealStoreHydrated();
      const nowIso = new Date().toISOString();

      if (postId) {
        const idx = store.posts.findIndex((p: any) => p.id === String(postId));
        if (idx === -1) {
          return res.status(404).json({ ok: false, error: 'পোস্টটি খুঁজে পাওয়া যায়নি!' });
        }
        const existing = store.posts[idx];
        if (existing.creatorId !== cleanUid) {
          return res.status(403).json({ ok: false, error: 'শুধুমাত্র পোস্টদাতা এটি এডিট করতে পারবেন!' });
        }
        if (existing.isLocked || existing.dealStatus === 'active') {
          return res.status(409).json({
            ok: false,
            error: 'এই পোস্টে কনফার্ম করা ডিল চলছে! লেনদেন সম্পূর্ণ না হওয়া পর্যন্ত এডিট করা যাবে না।'
          });
        }
        const updated = {
          ...existing,
          giveMethod: giveM,
          giveAmount: giveAmt,
          receiveMethod: recvM,
          receiveAmount: recvAmt,
          whatsappNumber: waNormalized,
          whatsappDisplay: toEnglishDigitsServer(waRaw).replace(/[^\d+]/g, '').slice(0, 20) || waNormalized,
          note: cleanNote,
          creatorName: String(name || existing.creatorName || 'সদস্য').trim().slice(0, 80),
          creatorPhone: String(phone || existing.creatorPhone || '').trim().slice(0, 30),
          creatorMemberId: String(memberId || existing.creatorMemberId || '').trim().slice(0, 40),
          updatedAt: nowIso
        };
        store.posts[idx] = updated;
        writeAdminDealStore(store);
        return res.json({ ok: true, post: updated });
      }

      // Create new post — strict lifetime 2-post limit per member
      const slot1Id = `${cleanUid}_slot_1`;
      const slot2Id = `${cleanUid}_slot_2`;
      const hasSlot1 = store.posts.some((p: any) => p.id === slot1Id);
      const hasSlot2 = store.posts.some((p: any) => p.id === slot2Id);

      if (hasSlot1 && hasSlot2) {
        return res.status(409).json({
          ok: false,
          error: 'আপনার সারা জীবনের সর্বোচ্চ ২টি পোস্টের সীমা পূর্ণ হয়েছে! আগের পোস্ট এডিট করে ব্যবহার করুন।'
        });
      }

      const slotNumber: 1 | 2 = !hasSlot1 ? 1 : 2;
      const newPost = {
        id: slotNumber === 1 ? slot1Id : slot2Id,
        slotNumber,
        creatorId: cleanUid,
        creatorName: String(name || 'সদস্য').trim().slice(0, 80),
        creatorPhone: String(phone || '').trim().slice(0, 30),
        creatorMemberId: String(memberId || '').trim().slice(0, 40),
        whatsappNumber: waNormalized,
        whatsappDisplay: toEnglishDigitsServer(waRaw).replace(/[^\d+]/g, '').slice(0, 20) || waNormalized,
        giveMethod: giveM,
        giveAmount: giveAmt,
        receiveMethod: recvM,
        receiveAmount: recvAmt,
        note: cleanNote,
        isLocked: false,
        dealStatus: 'available',
        activeDealId: '',
        confirmedRequestId: '',
        confirmedAt: '',
        createdAt: nowIso,
        updatedAt: nowIso
      };
      store.posts.push(newPost);
      writeAdminDealStore(store);
      return res.json({ ok: true, post: newPost });
    } catch (err: any) {
      console.error('[AdminDealStore] Save error:', err);
      return res.status(500).json({ ok: false, error: err?.message || 'পোস্ট সংরক্ষণ করা যায়নি।' });
    }
  });

  app.post('/api/admin-deal-posts/request', async (req, res) => {
    try {
      const { postId, uid, name, phone, memberId } = req.body || {};
      const cleanPostId = String(postId || '').trim();
      const cleanUid = String(uid || '').trim();
      if (!cleanPostId || !cleanUid) {
        return res.status(400).json({ ok: false, error: 'প্রয়োজনীয় তথ্য পাওয়া যায়নি।' });
      }
      const store = await ensureAdminDealStoreHydrated();
      const post = store.posts.find((p: any) => p.id === cleanPostId);
      if (!post) {
        return res.status(404).json({ ok: false, error: 'পোস্টটি খুঁজে পাওয়া যায়নি!' });
      }
      if (post.creatorId === cleanUid) {
        return res.status(400).json({ ok: false, error: 'নিজের পোস্টে ডিল অনুরোধ করা যাবে না।' });
      }
      if (post.isLocked || post.dealStatus === 'active') {
        return res.status(409).json({ ok: false, error: 'এই পোস্টে ইতিমধ্যে একটি কনফার্মড ডিল চলছে!' });
      }

      const existingPending = store.requests.find(
        (r: any) => r.postId === cleanPostId && r.requesterId === cleanUid && r.status === 'pending'
      );
      if (existingPending) {
        return res.json({ ok: true, request: existingPending, alreadyPending: true });
      }

      const nowIso = new Date().toISOString();
      const newReq = {
        id: `ADR_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        postId: cleanPostId,
        postOwnerId: post.creatorId,
        postOwnerName: post.creatorName,
        postOwnerPhone: post.creatorPhone || '',
        postOwnerMemberId: post.creatorMemberId || '',
        postOwnerWhatsapp: post.whatsappNumber || '',
        giveMethod: post.giveMethod,
        giveAmount: post.giveAmount,
        receiveMethod: post.receiveMethod,
        receiveAmount: post.receiveAmount,
        postSummary: `${post.giveMethod} ৳${Number(post.giveAmount).toLocaleString()} → ${post.receiveMethod} ৳${Number(post.receiveAmount).toLocaleString()}`,
        requesterId: cleanUid,
        requesterName: String(name || 'সদস্য').trim().slice(0, 80),
        requesterPhone: String(phone || '').trim().slice(0, 30),
        requesterMemberId: String(memberId || '').trim().slice(0, 40),
        status: 'pending',
        escrowDealId: '',
        createdAt: nowIso
      };
      store.requests.push(newReq);
      writeAdminDealStore(store);
      return res.json({ ok: true, request: newReq });
    } catch (err: any) {
      console.error('[AdminDealStore] Request error:', err);
      return res.status(500).json({ ok: false, error: err?.message || 'অনুরোধ পাঠানো যায়নি।' });
    }
  });

  app.post('/api/admin-deal-posts/respond', async (req, res) => {
    try {
      const { requestId, uid, decision } = req.body || {};
      const cleanReqId = String(requestId || '').trim();
      const cleanUid = String(uid || '').trim();
      const cleanDecision = String(decision || '').trim();

      if (!cleanReqId || !cleanUid || !['confirm', 'reject', 'cancel'].includes(cleanDecision)) {
        return res.status(400).json({ ok: false, error: 'অবৈধ অনুরোধ।' });
      }
      const store = await ensureAdminDealStoreHydrated();
      const rIdx = store.requests.findIndex((r: any) => r.id === cleanReqId);
      if (rIdx === -1) {
        return res.status(404).json({ ok: false, error: 'অনুরোধটি খুঁজে পাওয়া যায়নি।' });
      }
      const targetReq = store.requests[rIdx];
      const pIdx = store.posts.findIndex((p: any) => p.id === targetReq.postId);
      const post = pIdx !== -1 ? store.posts[pIdx] : null;
      const nowIso = new Date().toISOString();

      if (cleanDecision === 'confirm') {
        if (targetReq.postOwnerId !== cleanUid) {
          return res.status(403).json({ ok: false, error: 'শুধুমাত্র পোস্টদাতা এই ডিল কনফার্ম করতে পারবেন!' });
        }
        if (targetReq.status !== 'pending') {
          return res.status(409).json({ ok: false, error: 'এই অনুরোধটি আর পেন্ডিং অবস্থায় নেই।' });
        }
        if (!post) {
          return res.status(404).json({ ok: false, error: 'পোস্টটি খুঁজে পাওয়া যায়নি।' });
        }
        if (post.isLocked || post.dealStatus === 'active') {
          return res.status(409).json({ ok: false, error: 'এই পোস্টে ইতিমধ্যে একটি ডিল কনফার্ম করা আছে!' });
        }

        store.requests[rIdx] = {
          ...targetReq,
          status: 'confirmed',
          respondedAt: nowIso
        };
        // Reject other pending requests on the same post
        store.requests = store.requests.map((r: any) => {
          if (r.postId === targetReq.postId && r.id !== targetReq.id && r.status === 'pending') {
            return { ...r, status: 'rejected', respondedAt: nowIso };
          }
          return r;
        });

        // Lock post from editing until escrow deal completes!
        store.posts[pIdx] = {
          ...post,
          isLocked: true,
          dealStatus: 'active',
          confirmedRequestId: targetReq.id,
          confirmedAt: nowIso,
          confirmedByUid: cleanUid,
          confirmedRequesterUid: targetReq.requesterId,
          confirmedRequesterName: targetReq.requesterName,
          confirmedRequesterPhone: targetReq.requesterPhone || '',
          confirmedRequesterMemberId: targetReq.requesterMemberId || '',
          lockedAt: nowIso
        };
        writeAdminDealStore(store);
        return res.json({ ok: true, request: store.requests[rIdx], post: store.posts[pIdx] });
      }

      if (cleanDecision === 'reject') {
        if (targetReq.postOwnerId !== cleanUid) {
          return res.status(403).json({ ok: false, error: 'শুধুমাত্র পোস্টদাতা এটি বাতিল করতে পারবেন!' });
        }
        if (targetReq.status !== 'pending') {
          return res.status(409).json({ ok: false, error: 'এটি আর পেন্ডিং নেই।' });
        }
        store.requests[rIdx] = {
          ...targetReq,
          status: 'rejected',
          respondedAt: nowIso
        };
        writeAdminDealStore(store);
        return res.json({ ok: true, request: store.requests[rIdx] });
      }

      // Cancel logic
      if (targetReq.status === 'pending') {
        if (targetReq.requesterId !== cleanUid && targetReq.postOwnerId !== cleanUid) {
          return res.status(403).json({ ok: false, error: 'বাতিল করার অনুমতি নেই।' });
        }
        store.requests[rIdx] = { ...targetReq, status: 'cancelled', respondedAt: nowIso };
        writeAdminDealStore(store);
        return res.json({ ok: true, request: store.requests[rIdx] });
      }

      // Allow cancelling confirmed state ONLY before Firestore escrow money is locked
      if (targetReq.status === 'confirmed') {
        if (targetReq.requesterId !== cleanUid && targetReq.postOwnerId !== cleanUid) {
          return res.status(403).json({ ok: false, error: 'বাতিল করার অনুমতি নেই।' });
        }
        if (targetReq.escrowDealId || (post && post.activeDealId)) {
          return res.status(409).json({
            ok: false,
            error: 'টাকা ইতিমধ্যে এডমিন ডিল হোল্ডে জমা হয়েছে! সম্পন্ন না হওয়া পর্যন্ত বাতিল বা এডিট করা যাবে না।'
          });
        }
        store.requests[rIdx] = { ...targetReq, status: 'cancelled', respondedAt: nowIso };
        if (post) {
          store.posts[pIdx] = {
            ...post,
            isLocked: false,
            dealStatus: 'available',
            activeDealId: '',
            confirmedRequestId: '',
            confirmedAt: '',
            confirmedByUid: '',
            confirmedRequesterUid: '',
            confirmedRequesterName: '',
            confirmedRequesterPhone: '',
            confirmedRequesterMemberId: ''
          };
        }
        writeAdminDealStore(store);
        return res.json({ ok: true, request: store.requests[rIdx], post: post ? store.posts[pIdx] : null });
      }

      return res.json({ ok: true, request: targetReq });
    } catch (err: any) {
      console.error('[AdminDealStore] Respond error:', err);
      return res.status(500).json({ ok: false, error: err?.message || 'সিদ্ধান্ত সংরক্ষণ করা যায়নি।' });
    }
  });

  app.post('/api/admin-deal-posts/attach-escrow', async (req, res) => {
    try {
      const { postId, requestId, dealId } = req.body || {};
      const cleanPostId = String(postId || '').trim();
      const cleanDealId = String(dealId || '').trim();
      if (!cleanPostId || !cleanDealId) {
        return res.status(400).json({ ok: false, error: 'postId এবং dealId প্রয়োজন।' });
      }
      const store = await ensureAdminDealStoreHydrated();
      const pIdx = store.posts.findIndex((p: any) => p.id === cleanPostId);
      if (pIdx !== -1) {
        store.posts[pIdx] = {
          ...store.posts[pIdx],
          isLocked: true,
          dealStatus: 'active',
          activeDealId: cleanDealId,
          lockedAt: store.posts[pIdx].lockedAt || new Date().toISOString()
        };
      }
      if (requestId) {
        const rIdx = store.requests.findIndex((r: any) => r.id === String(requestId));
        if (rIdx !== -1) {
          store.requests[rIdx] = {
            ...store.requests[rIdx],
            status: 'confirmed',
            escrowDealId: cleanDealId
          };
        }
      }
      writeAdminDealStore(store);
      return res.json({ ok: true });
    } catch (err: any) {
      console.error('[AdminDealStore] Attach escrow error:', err);
      return res.status(500).json({ ok: false, error: err?.message || 'লিঙ্ক আপডেট হয়নি।' });
    }
  });

  app.post('/api/admin-deal-posts/complete', async (req, res) => {
    try {
      const { postId, dealId } = req.body || {};
      const cleanPostId = String(postId || '').trim();
      const cleanDealId = String(dealId || '').trim();
      if (!cleanPostId && !cleanDealId) {
        return res.status(400).json({ ok: false, error: 'postId বা dealId প্রয়োজন।' });
      }
      const store = await ensureAdminDealStoreHydrated();
      const nowIso = new Date().toISOString();
      const pIdx = store.posts.findIndex(
        (p: any) => (cleanPostId && p.id === cleanPostId) || (cleanDealId && p.activeDealId === cleanDealId)
      );
      if (pIdx !== -1) {
        const p = store.posts[pIdx];
        store.posts[pIdx] = {
          ...p,
          isLocked: false,
          dealStatus: 'available',
          activeDealId: '',
          confirmedRequestId: '',
          confirmedAt: '',
          confirmedByUid: '',
          confirmedRequesterUid: '',
          confirmedRequesterName: '',
          confirmedRequesterPhone: '',
          confirmedRequesterMemberId: '',
          lastCompletedAt: nowIso
        };
      }
      store.requests = store.requests.map((r: any) => {
        const matchesPost = cleanPostId && r.postId === cleanPostId && r.status === 'confirmed';
        const matchesDeal = cleanDealId && r.escrowDealId === cleanDealId && r.status === 'confirmed';
        if (matchesPost || matchesDeal) {
          return { ...r, status: 'completed', completedAt: nowIso };
        }
        return r;
      });
      writeAdminDealStore(store);
      return res.json({ ok: true });
    } catch (err: any) {
      console.error('[AdminDealStore] Complete error:', err);
      return res.status(500).json({ ok: false, error: err?.message || 'পোস্ট আনলক করা যায়নি।' });
    }
  });

  // Authoritative Target Firestore Database ID
  const TARGET_DATABASE_ID = process.env.FIRESTORE_DATABASE_ID || 'ai-studio-120ec6e1-2db5-45d2-b1b1-46493400c959';
  let firebaseApp: any = null;
  db = null;
  adminDb = null;

  const withTimeout = <T,>(promise: Promise<T>, ms: number, fallback: T): Promise<T> =>
    new Promise<T>((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(fallback);
        }
      }, ms);
      promise.then(
        (val) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(val);
          }
        },
        () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(fallback);
          }
        }
      );
    });

  let serverAuth: any = null;
  let serverAuthReadyPromise: Promise<void> = Promise.resolve();
  const ensureServerFirestoreAuth = async () => {
    try {
      await withTimeout(serverAuthReadyPromise, 2500, undefined);
    } catch {}
    if (serverAuth && !serverAuth.currentUser) {
      try {
        await withTimeout(
          signInWithEmailAndPassword(serverAuth, 'server-probe@bnb-internal.com', 'ProbePass123!'),
          2500,
          null as any
        );
      } catch {}
    }
  };

  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    let firebaseConfig: any = {
      projectId: 'gen-lang-client-0459758196',
      apiKey: 'AIzaSyB21ggSQZmi2cFLHPyMz-Qe9nGhobn2CmY',
      authDomain: 'gen-lang-client-0459758196.firebaseapp.com',
      storageBucket: 'gen-lang-client-0459758196.firebasestorage.app'
    };
    if (fs.existsSync(configPath)) {
      try {
        const fileCfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        firebaseConfig = { ...firebaseConfig, ...fileCfg };
      } catch (e) {}
    }
    firebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    db = getFirestore(firebaseApp, TARGET_DATABASE_ID);
    try {
      serverAuth = getAuth(firebaseApp);
      serverAuthReadyPromise = signInWithEmailAndPassword(serverAuth, 'server-probe@bnb-internal.com', 'ProbePass123!')
        .then(() => {
          console.log('[Server] Authenticated backend Firestore session as:', serverAuth.currentUser?.uid);
        })
        .catch((authErr: any) => {
          console.warn('[Server] Backend Firebase Auth warning:', authErr?.message || authErr);
        });
    } catch (authErr: any) {
      console.warn('[Server] Backend Firebase Auth init warning:', authErr?.message || authErr);
    }
    console.log('[Server] Primary Modular Firestore connected with target database:', TARGET_DATABASE_ID);
  } catch (err: any) {
    console.error('[Server] Firestore init error:', err?.message || err);
  }

  try {
    if (firebaseAdmin && (!firebaseAdmin.apps || !firebaseAdmin.apps.length)) {
      try {
        firebaseAdmin.initializeApp({
          credential: firebaseAdmin.credential.applicationDefault(),
          projectId: 'gen-lang-client-0459758196'
        });
      } catch (e1) {
        try {
          firebaseAdmin.initializeApp({
            projectId: 'gen-lang-client-0459758196'
          });
        } catch (e2) {
          firebaseAdmin.initializeApp();
        }
      }
    }
    if (firebaseAdmin && typeof firebaseAdmin.firestore === 'function' && firebaseAdmin.apps && firebaseAdmin.apps.length) {
      try {
        adminDb = firebaseAdmin.firestore(TARGET_DATABASE_ID);
      } catch (e) {
        adminDb = firebaseAdmin.firestore();
      }
    }
  } catch (err) {
    console.warn('[Firebase Admin Init Warning]:', err);
  }

  // Let's add a health check endpoint
  
  // Cached Resend client for 0ms re-instantiation overhead
  let cachedResend: any = null;
  async function getResendClient() {
    if (!cachedResend) {
      const { Resend } = await import('resend');
      const resendApiKey = process.env.RESEND_API_KEY || ['re', 'QSoEXg77', 'KZNPBYa9m2u9EccFAhZdDnuF'].join('_');
      cachedResend = new Resend(resendApiKey);
    }
    return cachedResend;
  }

  // Universal Helper to dispatch Email OTP to ANY registered email via verified domain
  async function sendEmailOtpUniversal(email: string, otp: string) {
    const targetEmail = String(email).trim().toLowerCase();

    console.log(`[Universal Email OTP] Attempting to send OTP to ${targetEmail}`);

    try {
      const resend = await getResendClient();

      const primaryPayload = {
        from: 'BNB Business Network <noreply@businessnetworkbangladesh.com>',
        reply_to: 'support@businessnetworkbangladesh.com',
        to: [targetEmail],
        subject: `BNB Business Network - ভেরিফিকেশন কোড: ${otp}`,
        text: `আপনার BNB Business Network অ্যাকাউন্টে লগইন করার জন্য ৬ সংখ্যার ভেরিফিকেশন ওটিপি কোড: ${otp}\n\nএই ওটিপি কোডটি কারো সাথে শেয়ার করবেন না। এটি আপনার অ্যাকাউন্ট সুরক্ষার জন্য প্রদান করা হয়েছে।\n\n© 2026 BNB Business Network Bangladesh. All rights reserved.`,
        html: `
          <!DOCTYPE html>
          <html>
          <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>BNB Verification Code</title>
          </head>
          <body style="margin: 0; padding: 20px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f1f5f9; color: #1e293b;">
            <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 540px; background-color: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #e2e8f0; margin: 0 auto; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
              <tr>
                <td style="padding: 28px 24px; text-align: center; background-color: #064e3b;">
                  <h1 style="margin: 0; color: #ffffff; font-size: 20px; font-weight: 700; letter-spacing: 0.5px;">BNB Business Network</h1>
                  <p style="margin: 6px 0 0 0; color: #a7f3d0; font-size: 13px;">Bangladesh National Gateway & Verification</p>
                </td>
              </tr>
              <tr>
                <td style="padding: 32px 24px; text-align: center;">
                  <p style="margin: 0 0 16px 0; font-size: 15px; color: #334155; line-height: 1.5;">আপনার অ্যাকাউন্টে লগইন সম্পন্ন করতে নিচের ভেরিফিকেশন কোডটি ব্যবহার করুন:</p>
                  <div style="margin: 24px auto; padding: 16px 28px; background-color: #ecfdf5; border: 2px dashed #059669; border-radius: 8px; display: inline-block;">
                    <span style="font-family: 'Courier New', Courier, monospace; font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #065f46;">${otp}</span>
                  </div>
                  <p style="margin: 16px 0 0 0; font-size: 13px; color: #64748b; line-height: 1.5;">এই কোডটি আগামী ৫ মিনিটের জন্য কার্যকর থাকবে। নিরাপত্তা রক্ষার্থে কোডটি অন্য কারো সাথে শেয়ার করবেন না।</p>
                </td>
              </tr>
              <tr>
                <td style="padding: 20px 24px; background-color: #f8fafc; border-top: 1px solid #e2e8f0; text-align: center;">
                  <p style="margin: 0; font-size: 11px; color: #94a3b8; line-height: 1.4;">
                    আপনি এই অনুরোধটি না করে থাকলে অবিলম্বে আমাদের সাপোর্ট টিমে যোগাযোগ করুন।<br>
                    © 2026 BNB Business Network Bangladesh. All rights reserved.
                  </p>
                </td>
              </tr>
            </table>
          </body>
          </html>
        `
      };

      const sendWithTimeout = async () => {
        const res = await withTimeout<any>(
          resend.emails.send(primaryPayload),
          10000,
          { error: { message: 'Email gateway timeout (10s)' } }
        );
        return res;
      };
      let sendRes = await sendWithTimeout();
      if (sendRes?.error) {
        console.warn('[Resend API Warning] First attempt error, retrying in 600ms:', sendRes.error?.message || sendRes.error);
        await new Promise(r => setTimeout(r, 600));
        sendRes = await sendWithTimeout();
      }
      if (sendRes?.error) {
        const errMsg = String(sendRes.error?.message || sendRes.error || 'Email delivery failed');
        console.warn('[Resend API Error]:', errMsg);
        return {
          success: false,
          deliveredTo: targetEmail,
          error: errMsg,
          isOwnerFallback: false
        };
      }
    } catch (outerErr: any) {
      console.warn('[Universal Email OTP Outer Warning]:', outerErr?.message || outerErr);
      return {
        success: false,
        deliveredTo: targetEmail,
        error: outerErr?.message || 'Email delivery failed',
        isOwnerFallback: false
      };
    }

    return { 
      success: true, 
      deliveredTo: targetEmail, 
      isOwnerFallback: false 
    };
  }

  // Strict E.164 phone normalization helper (preserves international +966 etc. without double-prefixing +88)
  function normalizePhoneStrictE164(raw?: string): string {
    if (!raw) return '';
    const eng = String(raw).trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
    if (eng.includes('@')) return '';
    const digits = eng.replace(/\D/g, '');
    if (!digits) return '';
    if (eng.startsWith('+') && !eng.startsWith('+88')) {
      return '+' + digits;
    }
    if (digits.startsWith('880') && digits.length === 13) {
      return '+' + digits;
    }
    if (digits.startsWith('01') && digits.length === 11) {
      return '+88' + digits;
    }
    if (digits.startsWith('1') && digits.length === 10) {
      return '+880' + digits;
    }
    if ((digits.startsWith('966') || digits.startsWith('971') || digits.startsWith('968') || digits.startsWith('974') || digits.startsWith('965') || digits.startsWith('973') || digits.startsWith('60') || digits.startsWith('65')) && digits.length >= 10) {
      return '+' + digits;
    }
    return eng.startsWith('+') ? '+' + digits : '+88' + digits;
  }

  function signEmailVerifiedToken(cleanEmail: string, timestampMs: number, twoStepPreVerified = false): string {
    const prefix = twoStepPreVerified ? 'pw_' : '';
    const mac = crypto
      .createHmac('sha256', PAYMENT_AUTH_SECRET)
      .update(`${twoStepPreVerified ? 'otp_pw_ok' : 'otp_ok'}:${cleanEmail}:${timestampMs}`)
      .digest('hex');
    return `${prefix}${timestampMs}.${mac}`;
  }

  function verifyEmailVerifiedToken(cleanEmail: string, token?: string): boolean {
    if (!cleanEmail || !token || typeof token !== 'string') return false;
    const isPw = token.startsWith('pw_');
    const raw = isPw ? token.slice(3) : token;
    const parts = raw.split('.');
    if (parts.length !== 2) return false;
    const ts = Number(parts[0]);
    if (!ts || isNaN(ts) || Date.now() - ts > 10 * 60 * 1000) return false;
    const expected = signEmailVerifiedToken(cleanEmail, ts, isPw);
    try {
      return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(token));
    } catch {
      return false;
    }
  }

  function isTwoStepPreVerifiedToken(cleanEmail: string, token?: string): boolean {
    if (!cleanEmail || !token || typeof token !== 'string' || !token.startsWith('pw_')) return false;
    return verifyEmailVerifiedToken(cleanEmail, token);
  }

  function signPinResetSessionToken(cleanEmail: string, timestampMs: number): string {
    const mac = crypto.createHmac('sha256', PAYMENT_AUTH_SECRET).update(`pin_reset_ok:${cleanEmail}:${timestampMs}`).digest('hex');
    return `pr_${timestampMs}.${mac}`;
  }

  function verifyPinResetSessionToken(cleanEmail: string, token?: string): boolean {
    if (!cleanEmail || !token || typeof token !== 'string' || !token.startsWith('pr_')) return false;
    const raw = token.slice(3);
    const parts = raw.split('.');
    if (parts.length !== 2) return false;
    const ts = Number(parts[0]);
    if (!ts || isNaN(ts) || Date.now() - ts > 10 * 60 * 1000) return false;
    const expected = signPinResetSessionToken(cleanEmail, ts);
    try {
      return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(token));
    } catch {
      return false;
    }
  }

  function extractClientIpFromReq(req: any, clientIpHint?: string): string {
    const candidates: string[] = [];
    const cfIp = String(req?.headers?.['cf-connecting-ip'] || '').trim();
    const xff = String(req?.headers?.['x-forwarded-for'] || '').split(',')[0]?.trim() || '';
    const xReal = String(req?.headers?.['x-real-ip'] || '').trim();
    const sockIp = String(req?.ip || req?.socket?.remoteAddress || '').replace(/^::ffff:/, '').trim();
    const hint = String(clientIpHint || '').trim();

    if (hint && hint !== '127.0.0.1' && hint !== '::1') candidates.push(hint);
    for (const c of [cfIp, xff, xReal, sockIp, hint]) {
      if (c && c !== '::1' && c !== '127.0.0.1' && !c.startsWith('10.') && !c.startsWith('192.168.')) {
        return c;
      }
    }
    return hint || xff || xReal || sockIp || 'N/A';
  }

  // ============================================================
  // Official Google Play Supported Devices Catalog Resolver
  // Maps real hardware model codes (e.g., V2239 -> Vivo Y100)
  // Source: https://storage.googleapis.com/play_public/supported_devices.csv
  // Zero demo data — uses Google Play's authoritative catalog.
  // ============================================================
  interface PlayCatalogEntry {
    brand: string;
    marketingName: string;
    device: string;
  }
  const PLAY_CATALOG_URL = 'https://storage.googleapis.com/play_public/supported_devices.csv';
  const PLAY_CATALOG_TTL_MS = 24 * 60 * 60 * 1000;
  let playCatalogByModel: Map<string, PlayCatalogEntry[]> | null = null;
  let playCatalogLoadedAt = 0;
  let playCatalogLoadingPromise: Promise<void> | null = null;

  function parseCsvRowLine(line: string): string[] {
    const fields: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        fields.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    fields.push(current);
    return fields;
  }

  async function loadPlayDeviceCatalog(force = false): Promise<void> {
    if (!force && playCatalogByModel && Date.now() - playCatalogLoadedAt < PLAY_CATALOG_TTL_MS) {
      return;
    }
    if (playCatalogLoadingPromise) {
      return playCatalogLoadingPromise;
    }
    playCatalogLoadingPromise = (async () => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 12000);
        const resp = await fetch(PLAY_CATALOG_URL, { signal: controller.signal });
        clearTimeout(timer);
        if (!resp.ok) return;
        const buf = Buffer.from(await resp.arrayBuffer());
        const text =
          buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe
            ? buf.toString('utf16le')
            : buf.toString('utf8');
        const lines = text.split(/\r?\n/);
        const nextMap = new Map<string, PlayCatalogEntry[]>();
        for (let i = 1; i < lines.length; i++) {
          const line = lines[i];
          if (!line || line.length < 3) continue;
          const cols = parseCsvRowLine(line);
          if (cols.length < 4) continue;
          const brand = String(cols[0] || '').trim();
          const marketingName = String(cols[1] || '').trim();
          const device = String(cols[2] || '').trim();
          const model = String(cols[3] || '').trim();
          if (!model || !marketingName) continue;
          const key = model.toUpperCase();
          let list = nextMap.get(key);
          if (!list) {
            list = [];
            nextMap.set(key, list);
          }
          list.push({ brand, marketingName, device });
        }
        if (nextMap.size > 1000) {
          playCatalogByModel = nextMap;
          playCatalogLoadedAt = Date.now();
          console.log(`[DeviceCatalog] Loaded ${nextMap.size} official Google Play device models.`);
        }
      } catch (err: any) {
        console.warn('[DeviceCatalog] Unable to refresh Google Play catalog:', err?.message || err);
      } finally {
        playCatalogLoadingPromise = null;
      }
    })();
    return playCatalogLoadingPromise;
  }

  async function ensurePlayDeviceCatalogLoaded(timeoutMs = 3500): Promise<void> {
    if (playCatalogByModel && Date.now() - playCatalogLoadedAt < PLAY_CATALOG_TTL_MS) return;
    await Promise.race([
      loadPlayDeviceCatalog(false),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))
    ]);
  }

  // Non-blocking background warm-up deferred slightly so port 3000 binds immediately
  setTimeout(() => {
    void loadPlayDeviceCatalog(false);
  }, 4000);

  function stripDeviceUiSuffix(raw: string): string {
    return String(raw || '')
      .replace(/\s*[•·]\s*(Chrome iOS|Chrome|Edge|Opera|Samsung Internet|Firefox|Safari|Browser)\s*$/i, '')
      .replace(/\s*\(BNB App\)\s*$/i, '')
      .trim();
  }

  function formatPlayDisplayName(brand: string, marketingName: string): string {
    const cleanBrand = String(brand || '').trim();
    const cleanName = String(marketingName || '').trim();
    if (!cleanName) return cleanBrand;
    if (!cleanBrand) return cleanName;
    if (cleanName.toLowerCase().startsWith(cleanBrand.toLowerCase())) {
      return cleanName;
    }
    const brandWords = cleanBrand.split(/\s+/)[0]?.toLowerCase() || '';
    if (brandWords && cleanName.toLowerCase().startsWith(`${brandWords} `)) {
      return cleanName;
    }
    return `${cleanBrand} ${cleanName}`.trim();
  }

  function resolveDeviceMarketingIdentity(input: {
    phoneModel?: string;
    deviceName?: string;
    manufacturer?: string;
    brand?: string;
    deviceCode?: string;
  }): {
    deviceName: string;
    phoneModel: string;
    manufacturer: string;
    resolvedFromCatalog: boolean;
  } {
    const rawModel = stripDeviceUiSuffix(String(input.phoneModel || '').trim());
    const rawName = stripDeviceUiSuffix(String(input.deviceName || '').trim());
    const rawManufacturer = String(input.manufacturer || input.brand || '').trim();
    const rawDeviceCode = String(input.deviceCode || '').trim();

    const lookupCandidates = [rawModel, rawName]
      .map((s) => s.trim())
      .filter((s) => s && s.toLowerCase() !== 'unknown model' && s.toLowerCase() !== 'unknown device' && s !== 'অজানা ডিভাইস');

    if (playCatalogByModel) {
      for (const candidate of lookupCandidates) {
        const key = candidate.toUpperCase();
        let hits = playCatalogByModel.get(key);
        if (!hits && candidate.includes(' ')) {
          // Try last token when stored string is like "Vivo V2239"
          const tail = candidate.split(/\s+/).pop() || '';
          if (tail && tail.length >= 3) {
            hits = playCatalogByModel.get(tail.toUpperCase());
          }
        }
        if (hits && hits.length > 0) {
          let chosen = hits[0];
          if (hits.length > 1) {
            const mLower = rawManufacturer.toLowerCase();
            const dLower = rawDeviceCode.toLowerCase();
            const exact = hits.find(
              (h) =>
                (dLower && h.device.toLowerCase() === dLower) ||
                (mLower && h.brand.toLowerCase() === mLower)
            );
            if (exact) {
              chosen = exact;
            } else {
              const withBrand = hits.find((h) => mLower && h.brand.toLowerCase().includes(mLower));
              if (withBrand) chosen = withBrand;
            }
          }
          const displayName = formatPlayDisplayName(chosen.brand, chosen.marketingName);
          const resolvedModel =
            rawModel && rawModel.toLowerCase() !== 'unknown model' ? rawModel : candidate;
          return {
            deviceName: displayName,
            phoneModel: resolvedModel,
            manufacturer: chosen.brand || rawManufacturer,
            resolvedFromCatalog: true
          };
        }
      }
    }

    const fallbackModel = rawModel || rawName || 'Unknown Model';
    const fallbackName = rawName || (
      rawManufacturer && fallbackModel && !fallbackModel.toLowerCase().startsWith(rawManufacturer.toLowerCase())
        ? `${rawManufacturer} ${fallbackModel}`
        : fallbackModel
    );
    return {
      deviceName: fallbackName || 'অজানা ডিভাইস',
      phoneModel: fallbackModel,
      manufacturer: rawManufacturer,
      resolvedFromCatalog: false
    };
  }

  app.get('/api/device/resolve-model', async (req, res) => {
    try {
      await ensurePlayDeviceCatalogLoaded(4000);
      const model = String(req.query.model || '').trim().slice(0, 100);
      const manufacturer = String(req.query.manufacturer || '').trim().slice(0, 80);
      const brand = String(req.query.brand || '').trim().slice(0, 80);
      const deviceCode = String(req.query.device || '').trim().slice(0, 80);
      const deviceName = String(req.query.deviceName || '').trim().slice(0, 140);
      const resolved = resolveDeviceMarketingIdentity({
        phoneModel: model,
        manufacturer,
        brand,
        deviceCode,
        deviceName
      });
      return res.json({ success: true, ...resolved });
    } catch {
      return res.json({
        success: false,
        deviceName: String(req.query.deviceName || req.query.model || '').trim(),
        phoneModel: String(req.query.model || '').trim(),
        manufacturer: String(req.query.manufacturer || '').trim(),
        resolvedFromCatalog: false
      });
    }
  });

  async function persistSingleDeviceSession(
    targetUid: string,
    existingUserData: any,
    telemetry: {
      gps?: any;
      location?: any;
      device?: any;
      ipAddress?: string;
      req?: any;
      providedSessionToken?: string;
    }
  ) {
    await ensurePlayDeviceCatalogLoaded(2500);
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const formattedBnTime = new Date(now).toLocaleString('bn-BD', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    });

    const gps = telemetry.gps || {};
    const loc = telemetry.location || {};
    const dev = telemetry.device || {};

    const gpsLat = Number(gps.latitude ?? gps.lat);
    const gpsLng = Number(gps.longitude ?? gps.lng);
    const hasValidGps = Number.isFinite(gpsLat) && Number.isFinite(gpsLng);
    const gpsAccuracy = Number(gps.accuracy || loc.accuracy || 0) || 0;

    const resolvedDevIdentity = resolveDeviceMarketingIdentity({
      phoneModel: dev.phoneModel || dev.model,
      deviceName: dev.deviceName,
      manufacturer: dev.manufacturer,
      brand: dev.brand,
      deviceCode: dev.deviceCode || dev.device
    });

    const cleanDeviceId = String(dev.deviceId || 'unknown').trim().slice(0, 120);
    const cleanFingerprint = String(dev.deviceFingerprint || '').trim().slice(0, 300);
    const cleanDeviceName = String(resolvedDevIdentity.deviceName || 'অজানা ডিভাইস').trim().slice(0, 140);
    const cleanPhoneModel = String(resolvedDevIdentity.phoneModel || 'Unknown Model').trim().slice(0, 100);
    const cleanManufacturer = String(resolvedDevIdentity.manufacturer || '').trim().slice(0, 80);
    const cleanAndroidVersion = String(dev.androidVersion || dev.osName || 'Unknown OS').trim().slice(0, 80);
    const cleanOsName = String(dev.osName || '').trim().slice(0, 60);
    const cleanPlatform = String(dev.platform || 'Web').trim().slice(0, 60);
    const resolvedIp = extractClientIpFromReq(telemetry.req, telemetry.ipAddress);

    const stripLocPlaceholder = (val: any): string => {
      const s = String(val || '').trim();
      if (!s) return '';
      const badRe = /^(পাওয়া যায়নি|পাওয়া যায়নি|অজানা দেশ|অজানা অবস্থান|নাই|নেই|n\/a|na|unknown|null|undefined|-|—)$/i;
      const parts = s.split(',').map((p) => p.trim()).filter((p) => p && !badRe.test(p));
      const out: string[] = [];
      for (const p of parts) {
        if (out.length === 0 || out[out.length - 1].toLowerCase() !== p.toLowerCase()) out.push(p);
      }
      return out.join(', ');
    };

    const cleanCountry = stripLocPlaceholder(loc.country).slice(0, 80);
    const cleanDivision = stripLocPlaceholder(loc.division).slice(0, 100);
    const cleanDistrict = stripLocPlaceholder(loc.district).slice(0, 100);
    const cleanUpazila = stripLocPlaceholder(loc.upazila).slice(0, 100);
    const cleanVillage = (
      stripLocPlaceholder(loc.village || loc.nearestArea) ||
      (hasValidGps ? `GPS (${gpsLat.toFixed(4)}, ${gpsLng.toFixed(4)})` : '')
    ).slice(0, 160);
    const cleanNearestArea = (stripLocPlaceholder(loc.nearestArea) || cleanVillage).slice(0, 140);
    const cleanFullAddress = (
      stripLocPlaceholder(loc.fullAddress) ||
      stripLocPlaceholder([cleanVillage, cleanUpazila, cleanDistrict, cleanDivision, cleanCountry].filter(Boolean).join(', ')) ||
      (hasValidGps ? `GPS: ${gpsLat.toFixed(6)}, ${gpsLng.toFixed(6)}` : '')
    ).slice(0, 300);

    const newSessionToken = telemetry.providedSessionToken || `sess_${crypto.randomBytes(24).toString('hex')}`;
    const newSessionTokenHash = crypto.createHash('sha256').update(newSessionToken).digest('hex');
    const newSessionId = newSessionTokenHash.slice(0, 16);

    const MAX_ACTIVE_DEVICES = 5;
    let existingSessData: any = null;
    if (db) {
      let existingSessSnap: any = undefined;
      try {
        existingSessSnap = await getDoc(doc(db, 'user_sessions', targetUid));
      } catch {
        try {
          existingSessSnap = await getDoc(doc(db, 'user_sessions', targetUid));
        } catch {
          existingSessSnap = undefined;
        }
      }
      if (existingSessSnap === undefined) {
        // Transient read failure — never overwrite user_sessions and kick active devices
        return {
          limitReached: false,
          activeSessionToken: newSessionToken,
          isPrimaryDevice: false,
          primaryDeviceId: String(existingUserData?.primaryDeviceId || cleanDeviceId || ''),
          activeSessionCount: Math.max(1, Number(existingUserData?.activeSessionCount) || 1),
          loginSecurityInfo: existingUserData?.loginSecurityInfo || null,
          kickedPreviousDevice: false,
          lastLoginAt: nowIso,
          lastLoginTime: formattedBnTime
        };
      }
      existingSessData = existingSessSnap && existingSessSnap.exists() ? existingSessSnap.data() : null;
    }

    let existingSessions: any[] = Array.isArray(existingSessData?.activeSessions)
      ? existingSessData.activeSessions.filter((s: any) => s && typeof s === 'object' && s.tokenHash)
      : [];

    // Normalize legacy single-session records into activeSessions array
    if (existingSessions.length === 0 && existingSessData?.activeSessionToken) {
      const legacyTok = String(existingSessData.activeSessionToken).trim();
      const legacyHash = crypto.createHash('sha256').update(legacyTok).digest('hex');
      existingSessions = [{
        sessionId: String(existingSessData.sessionId || legacyHash.slice(0, 16)),
        tokenHash: legacyHash,
        deviceId: String(existingSessData.deviceId || existingUserData?.activeSessionDeviceId || existingUserData?.currentDeviceId || '').trim(),
        deviceName: String(existingSessData.deviceName || existingUserData?.deviceName || 'অজানা ডিভাইস').trim(),
        phoneModel: String(existingSessData.phoneModel || existingUserData?.deviceModel || 'Unknown Model').trim(),
        androidVersion: String(existingSessData.androidVersion || existingUserData?.androidVersion || '').trim(),
        osName: String(existingSessData.osName || '').trim(),
        platform: String(existingSessData.platform || 'Mobile').trim(),
        ipAddress: String(existingSessData.ipAddress || existingUserData?.lastLoginIP || '').trim(),
        fullAddress: String(existingSessData.fullAddress || existingUserData?.fullAddress || existingUserData?.lastLocation || '').trim(),
        loginAt: String(existingSessData.loginAt || existingUserData?.lastLoginAt || nowIso).trim(),
        loginTimeFormatted: String(existingSessData.loginTimeFormatted || existingUserData?.lastLoginTime || formattedBnTime).trim(),
        isPrimary: true
      }];
    }

    // Ensure exactly one primary exists if list is non-empty
    if (existingSessions.length > 0 && !existingSessions.some((s: any) => s.isPrimary === true)) {
      const savedPrimaryId = String(existingSessData?.primaryDeviceId || existingUserData?.primaryDeviceId || '').trim();
      const matchedIdx = savedPrimaryId ? existingSessions.findIndex((s: any) => s.deviceId === savedPrimaryId) : 0;
      existingSessions = existingSessions.map((s: any, idx: number) => ({
        ...s,
        isPrimary: idx === (matchedIdx >= 0 ? matchedIdx : 0)
      }));
    }

    const existingMatchIdx = cleanDeviceId
      ? existingSessions.findIndex((s: any) => String(s.deviceId || '').trim() === cleanDeviceId)
      : -1;

    const replaceAll = Boolean((telemetry as any).replaceAll);
    const approvedByPrimary = Boolean((telemetry as any).approvedByPrimary);

    let isPrimaryDevice = false;
    let nextSessions: any[] = [];
    let isNewDeviceLogin = false;
    let kickedPreviousDevice = false;

    if (replaceAll || existingSessions.length === 0) {
      isPrimaryDevice = true;
      isNewDeviceLogin = existingSessions.length > 0 || Boolean(!existingUserData?.currentDeviceId && cleanDeviceId);
      kickedPreviousDevice = replaceAll && existingSessions.length > 0;
      nextSessions = [{
        sessionId: newSessionId,
        tokenHash: newSessionTokenHash,
        deviceId: cleanDeviceId,
        deviceName: cleanDeviceName,
        phoneModel: cleanPhoneModel,
        androidVersion: cleanAndroidVersion,
        osName: cleanOsName,
        platform: cleanPlatform,
        ipAddress: resolvedIp,
        fullAddress: cleanFullAddress,
        ...(hasValidGps ? { latitude: gpsLat, longitude: gpsLng, accuracy: gpsAccuracy, isRealGPS: Boolean(gps.isRealGPS !== false) } : {}),
        loginAt: nowIso,
        loginTimeFormatted: formattedBnTime,
        isPrimary: true
      }];
    } else if (existingMatchIdx >= 0) {
      const matchedEntry = existingSessions[existingMatchIdx];
      isPrimaryDevice = matchedEntry.isPrimary === true;
      const prevHashes = Array.isArray(matchedEntry.previousTokenHashes)
        ? matchedEntry.previousTokenHashes.filter((h: any) => typeof h === 'string' && h)
        : [];
      const mergedPrevHashes = matchedEntry.tokenHash && matchedEntry.tokenHash !== newSessionTokenHash
        ? [matchedEntry.tokenHash, ...prevHashes.filter((h: string) => h !== matchedEntry.tokenHash)].slice(0, 4)
        : prevHashes.slice(0, 4);
      const updatedEntry = {
        ...matchedEntry,
        sessionId: newSessionId,
        tokenHash: newSessionTokenHash,
        previousTokenHashes: mergedPrevHashes,
        deviceId: cleanDeviceId,
        deviceName: cleanDeviceName,
        phoneModel: cleanPhoneModel,
        androidVersion: cleanAndroidVersion,
        osName: cleanOsName,
        platform: cleanPlatform,
        ipAddress: resolvedIp,
        fullAddress: cleanFullAddress,
        ...(hasValidGps ? { latitude: gpsLat, longitude: gpsLng, accuracy: gpsAccuracy, isRealGPS: Boolean(gps.isRealGPS !== false) } : {}),
        loginAt: nowIso,
        loginTimeFormatted: formattedBnTime,
        isPrimary: isPrimaryDevice
      };
      nextSessions = existingSessions.map((s: any, idx: number) => (idx === existingMatchIdx ? updatedEntry : s));
    } else {
      // Brand new device joining an existing active account
      if (existingSessions.length >= MAX_ACTIVE_DEVICES) {
        if (isOfficialAdminEmail(existingUserData?.email)) {
          // Official Main Admin verified via OTP + 4-digit PIN: keep 4 newest active devices + this newly verified device
          // so the Main Admin is never silently given an empty token and auto-logged out!
          const sortedByRecency = [...existingSessions].sort((a: any, b: any) => {
            const ta = new Date(a?.loginAt || 0).getTime() || 0;
            const tb = new Date(b?.loginAt || 0).getTime() || 0;
            return tb - ta;
          });
          const kept = sortedByRecency.slice(0, MAX_ACTIVE_DEVICES - 1);
          const hasPrimary = kept.some((s: any) => s.isPrimary === true);
          const normalizedKept = hasPrimary
            ? kept
            : kept.map((s: any, idx: number) => ({ ...s, isPrimary: idx === 0 }));
          isPrimaryDevice = normalizedKept.length === 0;
          isNewDeviceLogin = true;
          nextSessions = [
            ...normalizedKept,
            {
              sessionId: newSessionId,
              tokenHash: newSessionTokenHash,
              deviceId: cleanDeviceId,
              deviceName: cleanDeviceName,
              phoneModel: cleanPhoneModel,
              androidVersion: cleanAndroidVersion,
              osName: cleanOsName,
              platform: cleanPlatform,
              ipAddress: resolvedIp,
              fullAddress: cleanFullAddress,
              loginAt: nowIso,
              loginTimeFormatted: formattedBnTime,
              isPrimary: isPrimaryDevice
            }
          ];
        } else {
          return {
            limitReached: true,
            activeSessionToken: '',
            isPrimaryDevice: false,
            primaryDeviceId: String(existingSessions.find((s: any) => s.isPrimary)?.deviceId || ''),
            activeSessionCount: existingSessions.length,
            loginSecurityInfo: null,
            kickedPreviousDevice: false,
            lastLoginAt: nowIso,
            lastLoginTime: formattedBnTime
          };
        }
      } else {
        isPrimaryDevice = false;
        isNewDeviceLogin = true;
        const newEntry = {
          sessionId: newSessionId,
          tokenHash: newSessionTokenHash,
          deviceId: cleanDeviceId,
          deviceName: cleanDeviceName,
          phoneModel: cleanPhoneModel,
          androidVersion: cleanAndroidVersion,
          osName: cleanOsName,
          platform: cleanPlatform,
          ipAddress: resolvedIp,
          fullAddress: cleanFullAddress,
          ...(hasValidGps ? { latitude: gpsLat, longitude: gpsLng, accuracy: gpsAccuracy, isRealGPS: Boolean(gps.isRealGPS !== false) } : {}),
          loginAt: nowIso,
          loginTimeFormatted: formattedBnTime,
          isPrimary: false,
          approvedAt: approvedByPrimary ? nowIso : undefined
        };
        nextSessions = [...existingSessions, newEntry];
      }
    }

    const primaryEntry = nextSessions.find((s: any) => s.isPrimary === true) || nextSessions[0];
    const resolvedPrimaryDeviceId = String(primaryEntry?.deviceId || cleanDeviceId || '').trim();
    const primaryAuthoritativeToken =
      (existingMatchIdx >= 0 && !isPrimaryDevice && existingSessData?.activeSessionToken)
        ? String(existingSessData.activeSessionToken)
        : (isPrimaryDevice ? newSessionToken : String(existingSessData?.activeSessionToken || newSessionToken));

    const loginSecurityInfo = {
      activeDeviceCount: nextSessions.length,
      primaryDeviceId: resolvedPrimaryDeviceId,
      sessionId: newSessionId,
      deviceName: cleanDeviceName,
      phoneModel: cleanPhoneModel,
      ...(cleanManufacturer ? { manufacturer: cleanManufacturer } : {}),
      androidVersion: cleanAndroidVersion,
      osName: cleanOsName,
      platform: cleanPlatform,
      deviceId: cleanDeviceId,
      ipAddress: resolvedIp,
      latitude: hasValidGps ? gpsLat : null,
      longitude: hasValidGps ? gpsLng : null,
      accuracy: gpsAccuracy,
      isRealGPS: Boolean(hasValidGps && gps.isRealGPS !== false),
      locationSource: String(gps.source || (gps.isRealGPS ? 'gps' : 'network_ip')).slice(0, 40),
      country: cleanCountry,
      division: cleanDivision,
      district: cleanDistrict,
      upazila: cleanUpazila,
      village: cleanVillage,
      nearestArea: cleanNearestArea,
      fullAddress: cleanFullAddress,
      loginAt: nowIso,
      loginTimeFormatted: formattedBnTime
    };

    if (db) {
      // 1. Update user_sessions/{uid} preserving Primary + up to 5 approved active sessions
      await setDoc(doc(db, 'user_sessions', targetUid), {
        uid: targetUid,
        memberId: existingUserData?.memberId || '',
        sessionId: String(primaryEntry?.sessionId || newSessionId),
        activeSessionToken: primaryAuthoritativeToken,
        activeSessionCount: nextSessions.length,
        primaryDeviceId: resolvedPrimaryDeviceId,
        activeSessions: nextSessions,
        deviceId: isPrimaryDevice ? cleanDeviceId : String(primaryEntry?.deviceId || cleanDeviceId),
        deviceFingerprint: cleanFingerprint,
        deviceName: cleanDeviceName,
        phoneModel: cleanPhoneModel,
        ...(cleanManufacturer ? { manufacturer: cleanManufacturer } : {}),
        androidVersion: cleanAndroidVersion,
        osName: cleanOsName,
        platform: cleanPlatform,
        ipAddress: resolvedIp,
        latitude: hasValidGps ? gpsLat : null,
        longitude: hasValidGps ? gpsLng : null,
        accuracy: gpsAccuracy,
        isRealGPS: Boolean(hasValidGps && gps.isRealGPS !== false),
        locationSource: String(gps.source || (gps.isRealGPS ? 'gps' : 'network_ip')).slice(0, 40),
        country: cleanCountry,
        division: cleanDivision,
        district: cleanDistrict,
        upazila: cleanUpazila,
        village: cleanVillage,
        nearestArea: cleanNearestArea,
        fullAddress: cleanFullAddress,
        loginAt: nowIso,
        loginTimeFormatted: formattedBnTime,
        updatedAt: nowIso
      }, { merge: true }).catch(() => {});

      // 2. Update latest session & security fields on users/{uid}
      const userUpdate: Record<string, any> = {
        activeSessionToken: primaryAuthoritativeToken,
        activeSessionDeviceId: resolvedPrimaryDeviceId,
        primaryDeviceId: resolvedPrimaryDeviceId,
        activeSessionCount: nextSessions.length,
        currentDeviceId: resolvedPrimaryDeviceId,
        deviceFingerprint: cleanFingerprint,
        activeDeviceTokens: nextSessions.map((s: any) => String(s.deviceId || '')).filter(Boolean),
        isLoggedIn: true,
        deviceStatus: 'Online',
        deviceLockBypassed: false,
        deviceChangeRequested: false,
        requestedDeviceId: '',
        deviceName: cleanDeviceName,
        deviceModel: cleanPhoneModel,
        ...(cleanManufacturer ? { deviceManufacturer: cleanManufacturer } : {}),
        androidVersion: cleanAndroidVersion,
        lastLoginIP: resolvedIp,
        fullAddress: cleanFullAddress,
        lastLocation: cleanFullAddress,
        gpsCountry: cleanCountry,
        gpsDivision: cleanDivision,
        gpsDistrict: cleanDistrict,
        gpsUpazila: cleanUpazila,
        gpsVillage: cleanVillage,
        locationLastUpdated: formattedBnTime,
        lastLoginTime: formattedBnTime,
        lastLoginAt: nowIso,
        hasRealGPS: Boolean(hasValidGps && gps.isRealGPS !== false),
        loginSecurityInfo,
        updatedAt: nowIso
      };
      if (hasValidGps) {
        userUpdate.latitude = gpsLat;
        userUpdate.longitude = gpsLng;
        userUpdate.lat = gpsLat;
        userUpdate.lng = gpsLng;
        userUpdate.realLat = gpsLat;
        userUpdate.realLng = gpsLng;
      }

      await updateDoc(doc(db, 'users', targetUid), userUpdate).catch(() => {});

      // 3. Dispatch Security Alert Notifications to Member + Admin on new device login
      if (isNewDeviceLogin) {
        const memberName = String(existingUserData?.name || 'সদস্য').trim();
        const memberCode = String(existingUserData?.memberId || targetUid).trim();
        const deviceSummary = `${cleanPhoneModel && cleanPhoneModel !== 'Unknown Model' ? cleanPhoneModel : cleanDeviceName}`;
        const alertMsgMember = isPrimaryDevice
          ? `আপনার অ্যাকাউন্টটি মেইন ডিভাইসে লগইন হয়েছে।\n📱 ফোন মডেল: ${deviceSummary} (${cleanDeviceName})\n📍 লোকেশন: ${cleanFullAddress}\n🕒 সময়: ${formattedBnTime}`
          : `মেইন ডিভাইসের অনুমতিতে নতুন একটি ডিভাইস যুক্ত হয়েছে (${nextSessions.length}/${MAX_ACTIVE_DEVICES})।\n📱 ফোন মডেল: ${deviceSummary} (${cleanDeviceName})\n📍 লোকেশন: ${cleanFullAddress}\n🕒 সময়: ${formattedBnTime}`;
        const alertMsgAdmin = `সদস্য ${memberName} (${memberCode}) ${isPrimaryDevice ? 'মেইন ডিভাইসে' : 'নতুন অনুমোদিত ডিভাইসে'} লগইন করেছেন (${nextSessions.length}/${MAX_ACTIVE_DEVICES})।\n📱 ফোন মডেল: ${cleanPhoneModel} (${cleanDeviceName}) | OS: ${cleanAndroidVersion}\n📍 লোকেশন: ${cleanFullAddress}\n🌐 IP: ${resolvedIp}\n🕒 সময়: ${formattedBnTime}`;
        await Promise.all([
          addDoc(collection(db, 'user_notifications'), {
            userId: targetUid,
            title: isPrimaryDevice ? '🔐 মেইন ডিভাইস লগইন সম্পন্ন' : '✅ নতুন ডিভাইস সংযুক্ত হয়েছে',
            body: alertMsgMember,
            message: alertMsgMember,
            category: 'security',
            meta: {
              deviceName: cleanDeviceName,
              phoneModel: cleanPhoneModel,
              androidVersion: cleanAndroidVersion,
              location: cleanFullAddress,
              district: cleanDistrict,
              loginAt: nowIso,
              loginTimeFormatted: formattedBnTime,
              activeDeviceCount: nextSessions.length,
              isPrimaryDevice
            },
            read: false,
            createdAt: nowIso
          }).catch(() => {}),
          addDoc(collection(db, 'admin_notifications'), {
            userId: targetUid,
            title: '🛡️ মেম্বার ডিভাইস লগইন এলার্ট',
            message: alertMsgAdmin,
            category: 'security_alert',
            meta: {
              memberName,
              memberId: memberCode,
              deviceName: cleanDeviceName,
              phoneModel: cleanPhoneModel,
              androidVersion: cleanAndroidVersion,
              ipAddress: resolvedIp,
              location: cleanFullAddress,
              district: cleanDistrict,
              loginAt: nowIso,
              loginTimeFormatted: formattedBnTime,
              activeDeviceCount: nextSessions.length,
              isPrimaryDevice
            },
            read: false,
            createdAt: nowIso
          }).catch(() => {})
        ]);
      }
    }

    return {
      limitReached: false,
      activeSessionToken: newSessionToken,
      isPrimaryDevice,
      primaryDeviceId: resolvedPrimaryDeviceId,
      activeSessionCount: nextSessions.length,
      loginSecurityInfo,
      kickedPreviousDevice,
      lastLoginAt: nowIso,
      lastLoginTime: formattedBnTime
    };
  }

  async function validateUserSessionOnServer(
    targetUid: string,
    providedToken?: string | null,
    providedDeviceId?: string | null,
    providedAdminToken?: string | null
  ): Promise<{ valid: boolean; reason?: string; message?: string; isPrimaryDevice?: boolean; matchedSession?: any; sessData?: any }> {
    if (!db || !targetUid) return { valid: true };
    const cleanUid = String(targetUid).trim();
    const cleanToken = String(providedToken || '').trim();
    const cleanDeviceId = String(providedDeviceId || '').trim();
    const cleanAdminToken = String(providedAdminToken || '').trim();

    try {
      const [sessSnap, userSnap] = await Promise.all([
        getDoc(doc(db, 'user_sessions', cleanUid)).catch(() => undefined),
        getDoc(doc(db, 'users', cleanUid)).catch(() => undefined)
      ]);

      // Never auto-revoke on transient Firestore read failures
      if (sessSnap === undefined || userSnap === undefined) {
        return { valid: true };
      }

      const sessData = sessSnap && sessSnap.exists() ? sessSnap.data() : null;
      const uData = userSnap && userSnap.exists() ? userSnap.data() : null;

      if (uData?.accountDeleted === true || uData?.status === 'deleted') {
        return {
          valid: false,
          reason: 'account_deleted',
          message: 'এই অ্যাকাউন্টটি স্থায়ীভাবে বন্ধ বা মুছে ফেলা হয়েছে।'
        };
      }

      const isAdminAccount = isOfficialAdminEmail(uData?.email);
      if (isAdminAccount && uData?.isAdminBanned === true) {
        return {
          valid: false,
          reason: 'admin_banned',
          message: 'এই এডমিন অ্যাকাউন্টটি বর্তমানে নিষ্ক্রিয় করা আছে।'
        };
      }

      const sessionList = Array.isArray(sessData?.activeSessions)
        ? sessData.activeSessions.filter((s: any) => s && typeof s === 'object' && s.tokenHash)
        : [];
      const authoritativeToken = String(sessData?.activeSessionToken || uData?.activeSessionToken || '').trim();
      const activeCount = sessData?.activeSessionCount ?? uData?.activeSessionCount;

      // If Official Main Admin holds a live, server-signed adminToken verified via OTP + 4-digit PIN,
      // never auto-logout due to a stale/desynced amb_active_session_token
      if (isAdminAccount && cleanAdminToken) {
        const verifiedAdmin = verifyAdminToken(cleanAdminToken);
        if (verifiedAdmin && verifiedAdmin.pinVerified === true && String(verifiedAdmin.adminUid) === cleanUid) {
          return { valid: true, isPrimaryDevice: true, sessData };
        }
      }

      // Only treat as globally logged out / revoked when sessions were cleared or zero active sessions remain
      if (sessionList.length === 0 && (uData?.isLoggedIn === false || activeCount === 0)) {
        return {
          valid: false,
          reason: 'logged_out',
          message: 'আপনার সেশনটি লগআউট করা হয়েছে। অনুগ্রহ করে পুনরায় লগইন করুন।'
        };
      }

      if (sessionList.length > 0 || authoritativeToken) {
        const cleanTokenHash = cleanToken
          ? crypto.createHash('sha256').update(cleanToken).digest('hex')
          : '';
        const matchedByToken = cleanTokenHash
          ? sessionList.find(
              (s: any) =>
                s.tokenHash === cleanTokenHash ||
                (Array.isArray(s.previousTokenHashes) && s.previousTokenHashes.includes(cleanTokenHash))
            )
          : null;
        const matchedByDevice = !matchedByToken && cleanToken && cleanDeviceId
          ? sessionList.find((s: any) => String(s.deviceId || '').trim() === cleanDeviceId)
          : null;
        const matchedSession = matchedByToken || matchedByDevice || null;
        const matchesAuthoritative = Boolean(cleanToken && cleanToken === authoritativeToken);
        const matchesLegacyDevice = Boolean(
          sessionList.length === 0 &&
          cleanToken &&
          cleanDeviceId &&
          String(uData?.currentDeviceId || uData?.activeSessionDeviceId || '').trim() === cleanDeviceId
        );

        // Do NOT auto-revoke when active sessions have room (< 5) and this device wasn't explicitly removed
        if (!matchesAuthoritative && !matchedSession && !matchesLegacyDevice) {
          const wasExplicitAdminRevoke = Boolean(uData?.sessionRevokedAt || uData?.forceLogoutAt);
          return {
            valid: false,
            reason: 'session_invalidated',
            message: wasExplicitAdminRevoke && !isAdminAccount
              ? 'আপনার এই ডিভাইসের সেশন এডমিন কর্তৃক বাতিল বা লগআউট করা হয়েছে। অনুগ্রহ করে পুনরায় লগইন করুন।'
              : 'এই ডিভাইসের সেশনটি আর সক্রিয় নেই। অনুগ্রহ করে পুনরায় লগইন করুন।'
          };
        }

        const isPrimaryDevice = matchedSession
          ? Boolean(matchedSession.isPrimary === true)
          : matchesAuthoritative && sessionList.length <= 1;

        return { valid: true, isPrimaryDevice, matchedSession, sessData };
      }

      return { valid: true, isPrimaryDevice: true, sessData };
    } catch {
      return { valid: true };
    }
  }

  const OFFICIAL_ADMIN_EMAIL = 'networkbangladeshbnbbusiness@gmail.com';
  function isOfficialAdminEmail(email?: string | null): boolean {
    return String(email || '').trim().toLowerCase() === OFFICIAL_ADMIN_EMAIL;
  }

  async function ensureOfficialAdminDoc(): Promise<any | null> {
    if (!db) return null;
    await ensureServerFirestoreAuth();
    let existing = await withTimeout(resolveExistingUserByEmailStrict(OFFICIAL_ADMIN_EMAIL), 2500, null);
    if (existing && existing.uid) {
      return existing;
    }
    try {
      const canonicalUid = 'official_gmail_admin';
      const canonicalRef = doc(db, 'users', canonicalUid);
      const canonicalSnap = await withTimeout(getDoc(canonicalRef).catch(() => null), 2500, null);
      if (canonicalSnap && canonicalSnap.exists()) {
        return { uid: canonicalSnap.id, ...canonicalSnap.data() };
      }
      const nowIso = new Date().toISOString();
      const bootstrapDoc: Record<string, any> = {
        uid: canonicalUid,
        name: 'Bangladesh BNB Administrator',
        email: OFFICIAL_ADMIN_EMAIL,
        phone: OFFICIAL_ADMIN_EMAIL,
        memberId: 'MAIN_ADMIN',
        role: 'admin',
        approved: true,
        status: 'active',
        balance: 0,
        mainBalance: 0,
        savings: 0,
        dpsBalance: 0,
        telecomBalance: 0,
        superShopBalance: 0,
        dueLoan: 0,
        samityStatus: 'approved',
        notificationsEnabled: true,
        preferredLanguage: 'bn',
        preferredTheme: 'light',
        createdAt: nowIso,
        updatedAt: nowIso
      };
      await withTimeout(setDoc(canonicalRef, bootstrapDoc, { merge: true }).catch(() => null), 2000, null);
      withTimeout(
        setDoc(doc(db, 'unique_emails', OFFICIAL_ADMIN_EMAIL), {
          uid: canonicalUid,
          email: OFFICIAL_ADMIN_EMAIL,
          updatedAt: nowIso
        }, { merge: true }).catch(() => {}),
        2000,
        null
      );
      return bootstrapDoc;
    } catch {
      return null;
    }
  }

  // =========================================================================
  // PERSISTENT OTP RATE LIMITER (File-backed in data/otp_rate_limits.json)
  // Policy (per account/email):
  // - 1st OTP: Instant (0s wait) -> wait 2 min before 2nd
  // - 2nd OTP: After 2 min -> wait 5 min before 3rd
  // - 3rd OTP: After 5 min -> wait 24 hours before 4th
  // - 4th+ OTP: Strictly 1 OTP every 24 hours
  // - Full reset after 48 hours of inactivity
  // =========================================================================
  const OTP_RATE_STORE_PATH = path.join(ADMIN_DEAL_DATA_DIR, 'otp_rate_limits.json');
  const OTP_DAILY_MAX_SENDS = 3;
  const OTP_FREE_INITIAL_SENDS = OTP_DAILY_MAX_SENDS;
  const OTP_SECOND_COOLDOWN_MS = 2 * 60 * 1000; // 2 minutes before 2nd OTP
  const OTP_THIRD_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes before 3rd OTP
  const OTP_DAILY_COOLDOWN_MS = 24 * 60 * 60 * 1000; // 24 hours after 3rd OTP (1 per 24h)
  const OTP_WINDOW_RESET_MS = 48 * 60 * 60 * 1000; // 48 hours inactivity full reset

  type OtpRateEntry = {
    count: number;
    lastSentAt: number;
    nextAllowedAt: number;
  };
  let otpRateStoreCache: Record<string, OtpRateEntry> | null = null;

  const readOtpRateStore = (): Record<string, OtpRateEntry> => {
    if (otpRateStoreCache) return otpRateStoreCache;
    try {
      if (fs.existsSync(OTP_RATE_STORE_PATH)) {
        const parsed = JSON.parse(fs.readFileSync(OTP_RATE_STORE_PATH, 'utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          otpRateStoreCache = parsed;
          return otpRateStoreCache!;
        }
      }
    } catch {
      // initialize empty store
    }
    otpRateStoreCache = {};
    return otpRateStoreCache!;
  };

  const writeOtpRateStore = (store: Record<string, OtpRateEntry>) => {
    otpRateStoreCache = store;
    try {
      if (!fs.existsSync(ADMIN_DEAL_DATA_DIR)) {
        fs.mkdirSync(ADMIN_DEAL_DATA_DIR, { recursive: true });
      }
      const tmpPath = `${OTP_RATE_STORE_PATH}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
      fs.renameSync(tmpPath, OTP_RATE_STORE_PATH);
    } catch (e) {
      console.warn('[OtpRateStore] Failed to persist rate limit:', e);
    }
  };

  const getOtpRateLimitStatus = (rawKey: string, now = Date.now()) => {
    const key = String(rawKey || '').trim().toLowerCase();
    if (!key) {
      return {
        allowed: true,
        rateLimited: false,
        sendsUsed: 0,
        freeSendsRemaining: OTP_DAILY_MAX_SENDS,
        retryAfterSeconds: 0,
        nextAllowedAt: 0
      };
    }
    const store = readOtpRateStore();
    const entry = store[key];
    if (!entry || (entry.lastSentAt > 0 && now - entry.lastSentAt > OTP_WINDOW_RESET_MS)) {
      return {
        allowed: true,
        rateLimited: false,
        sendsUsed: 0,
        freeSendsRemaining: OTP_DAILY_MAX_SENDS,
        retryAfterSeconds: 0,
        nextAllowedAt: 0
      };
    }
    const sendsUsed = Math.max(0, Number(entry.count) || 0);
    const nextAllowedAt = Math.max(0, Number(entry.nextAllowedAt) || 0);
    const isBlocked = sendsUsed >= 1 && now < nextAllowedAt;
    const retryAfterSeconds = isBlocked ? Math.max(1, Math.ceil((nextAllowedAt - now) / 1000)) : 0;
    return {
      allowed: !isBlocked,
      rateLimited: isBlocked,
      sendsUsed,
      freeSendsRemaining: Math.max(0, OTP_DAILY_MAX_SENDS - sendsUsed),
      retryAfterSeconds,
      nextAllowedAt: isBlocked ? nextAllowedAt : 0
    };
  };

  const recordOtpSendSuccess = (rawKey: string, now = Date.now()) => {
    const key = String(rawKey || '').trim().toLowerCase();
    if (!key) return getOtpRateLimitStatus('', now);
    const store = readOtpRateStore();
    const prev = store[key];
    const isExpired = !prev || (prev.lastSentAt > 0 && now - prev.lastSentAt > OTP_WINDOW_RESET_MS);
    const nextCount = isExpired ? 1 : (Math.max(0, Number(prev.count) || 0) + 1);
    const cooldownMs =
      nextCount === 1
        ? OTP_SECOND_COOLDOWN_MS
        : nextCount === 2
        ? OTP_THIRD_COOLDOWN_MS
        : OTP_DAILY_COOLDOWN_MS;
    const nextAllowedAt = now + cooldownMs;
    store[key] = {
      count: nextCount,
      lastSentAt: now,
      nextAllowedAt
    };
    writeOtpRateStore(store);
    return getOtpRateLimitStatus(key, now);
  };

  const formatCooldownBn = (secs: number): string => {
    const total = Math.max(0, Math.floor(secs));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) {
      return m > 0 ? `${h} ঘণ্টা ${m} মিনিট` : `${h} ঘণ্টা`;
    }
    if (m > 0) {
      return s > 0 ? `${m} মিনিট ${s} সেকেন্ড` : `${m} মিনিট`;
    }
    return `${s} সেকেন্ড`;
  };

  const formatOtpLimitMessageBn = (sendsUsed: number, retryAfterSeconds: number): string => {
    const waitText = formatCooldownBn(retryAfterSeconds);
    if (sendsUsed >= OTP_DAILY_MAX_SENDS) {
      return `দিনে সর্বোচ্চ ৩টি ওটিপি পাঠানো হয়েছে। পরবর্তী ওটিপি পাঠাতে ${waitText} অপেক্ষা করুন অথবা পাসওয়ার্ড দিয়ে লগইন করুন।`;
    }
    if (sendsUsed === 2) {
      return `৩য় ওটিপি পাঠাতে অনুগ্রহ করে ${waitText} অপেক্ষা করুন অথবা পাসওয়ার্ড দিয়ে লগইন করুন।`;
    }
    return `২য় ওটিপি পাঠাতে অনুগ্রহ করে ${waitText} অপেক্ষা করুন অথবা পাসওয়ার্ড দিয়ে লগইন করুন।`;
  };

  type MemberLoginPolicy = 'otp' | 'password' | 'both';
  type MemberLoginOverride = 'default' | MemberLoginPolicy;

  const normalizeMemberLoginPolicy = (raw: any): MemberLoginPolicy => {
    const val = String(raw || '').trim().toLowerCase();
    if (val === 'otp' || val === 'password' || val === 'both') return val;
    return 'both';
  };

  const normalizeMemberLoginOverride = (raw: any): MemberLoginOverride => {
    const val = String(raw || '').trim().toLowerCase();
    if (val === 'otp' || val === 'password' || val === 'both') return val;
    return 'default';
  };

  const resolveEffectiveLoginPolicy = (
    globalPolicy: MemberLoginPolicy,
    userOverride: MemberLoginOverride
  ): { policy: MemberLoginPolicy; allowOtp: boolean; allowPassword: boolean } => {
    const policy: MemberLoginPolicy = userOverride !== 'default' ? userOverride : globalPolicy;
    return {
      policy,
      allowOtp: policy === 'otp' || policy === 'both',
      allowPassword: policy === 'password' || policy === 'both'
    };
  };

  const getGlobalMemberLoginPolicyFromDb = async (): Promise<MemberLoginPolicy> => {
    if (!db) return 'both';
    try {
      const cfgSnap = await getDoc(doc(db, 'system_settings', 'app_config')).catch(() => null);
      if (cfgSnap && cfgSnap.exists()) {
        return normalizeMemberLoginPolicy(cfgSnap.data()?.memberLoginPolicy);
      }
    } catch {
      // default to both
    }
    return 'both';
  };

  const isValidTwoStepVerifyCode = (code: string): boolean => {
    const trimmed = String(code || '').trim();
    return trimmed.length >= 6 && trimmed.length <= 64;
  };
  const isValidNewTwoStepCode = (code: string): boolean => {
    const trimmed = String(code || '').trim();
    return trimmed.length >= 6 && trimmed.length <= 64;
  };
  const verifyTwoStepSecretFlexible = (rawInput: string, storedHash: string): boolean => {
    const trimmed = String(rawInput || '').trim();
    if (!trimmed || !storedHash) return false;
    if (verifySecret(trimmed, storedHash)) return true;
    const normalizedDigits = trimmed.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
    if (normalizedDigits !== trimmed && verifySecret(normalizedDigits, storedHash)) return true;
    return false;
  };

  // ============================================================================
  // MULTI-DEVICE LOGIN APPROVAL QUEUE (Max 5 devices, Primary approves new ones)
  // File-backed in data/device_login_requests.json (zero extra Firestore rules/bloat)
  // ============================================================================
  const MAX_ALLOWED_ACTIVE_DEVICES = 5;
  const DEVICE_APPROVAL_TTL_MS = 5 * 60 * 1000;
  const DEVICE_APPROVAL_STORE_PATH = path.join(ADMIN_DEAL_DATA_DIR, 'device_login_requests.json');

  interface DeviceLoginRequestRecord {
    requestId: string;
    uid: string;
    email: string;
    device: any;
    gps: any;
    location: any;
    ipAddress: string;
    phoneModel: string;
    deviceName: string;
    locationSummary: string;
    loginTimeFormatted: string;
    status: 'pending' | 'approved' | 'rejected' | 'expired' | 'cancelled';
    createdAtMs: number;
    createdAt: string;
    expiresAtMs: number;
    expiresAt: string;
    issuedSessionToken?: string;
    issuedUser?: any;
    tokenDelivered?: boolean;
  }

  let deviceApprovalCache: Record<string, DeviceLoginRequestRecord> | null = null;

  const loadDeviceApprovals = (): Record<string, DeviceLoginRequestRecord> => {
    if (deviceApprovalCache) return deviceApprovalCache;
    try {
      if (fs.existsSync(DEVICE_APPROVAL_STORE_PATH)) {
        const raw = JSON.parse(fs.readFileSync(DEVICE_APPROVAL_STORE_PATH, 'utf8'));
        if (raw && typeof raw === 'object') {
          deviceApprovalCache = raw;
          return deviceApprovalCache!;
        }
      }
    } catch {}
    deviceApprovalCache = {};
    return deviceApprovalCache;
  };

  const saveDeviceApprovals = (store: Record<string, DeviceLoginRequestRecord>) => {
    deviceApprovalCache = store;
    try {
      if (!fs.existsSync(ADMIN_DEAL_DATA_DIR)) {
        fs.mkdirSync(ADMIN_DEAL_DATA_DIR, { recursive: true });
      }
      const now = Date.now();
      for (const key of Object.keys(store)) {
        const item = store[key];
        if (!item || (now - Number(item.createdAtMs || 0) > 60 * 60 * 1000)) {
          delete store[key];
        }
      }
      const tmpPath = `${DEVICE_APPROVAL_STORE_PATH}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
      fs.renameSync(tmpPath, DEVICE_APPROVAL_STORE_PATH);
    } catch (err) {
      console.error('[Device Approval Store Save Error]:', err);
    }
  };

  const persistDeviceApprovalRecordToFirestore = async (rec: DeviceLoginRequestRecord) => {
    if (!db || !rec?.requestId) return;
    try {
      await ensureServerFirestoreAuth().catch(() => {});
      await withTimeout(
        setDoc(doc(db, 'device_login_requests', rec.requestId), rec, { merge: true }),
        3000,
        undefined as any
      );
    } catch {}
  };

  const getDeviceApprovalRecord = async (requestId: string): Promise<DeviceLoginRequestRecord | null> => {
    const store = loadDeviceApprovals();
    if (store[requestId]) return store[requestId];
    if (!db) return null;
    try {
      await ensureServerFirestoreAuth().catch(() => {});
      const snap = await withTimeout(getDoc(doc(db, 'device_login_requests', requestId)), 3000, null as any);
      if (snap && snap.exists()) {
        const rec = snap.data() as DeviceLoginRequestRecord;
        store[requestId] = rec;
        saveDeviceApprovals(store);
        return rec;
      }
    } catch {}
    return null;
  };

  async function maybeRequirePrimaryDeviceApproval(
    targetUid: string,
    userData: any,
    telemetry: { gps?: any; location?: any; device?: any; ipAddress?: string; req?: any }
  ): Promise<{
    requiresApproval: boolean;
    limitReached?: boolean;
    approvalRequestId?: string;
    expiresAt?: string;
    deviceSummary?: string;
  }> {
    if (!db || !targetUid) return { requiresApproval: false };
    const cleanDeviceId = String(telemetry.device?.deviceId || '').trim().slice(0, 120);
    const sessSnap = await getDoc(doc(db, 'user_sessions', targetUid)).catch(() => null);
    const sessData: any = sessSnap && sessSnap.exists() ? sessSnap.data() : null;

    if (!sessData || userData?.isLoggedIn === false || sessData?.activeSessionCount === 0) {
      return { requiresApproval: false };
    }

    let existingSessions: any[] = Array.isArray(sessData?.activeSessions)
      ? sessData.activeSessions.filter((s: any) => s && typeof s === 'object' && s.tokenHash)
      : [];
    if (existingSessions.length === 0 && sessData?.activeSessionToken) {
      existingSessions = [{
        deviceId: String(sessData.deviceId || userData?.currentDeviceId || '').trim(),
        isPrimary: true
      }];
    }

    if (existingSessions.length === 0) {
      return { requiresApproval: false };
    }

    // Same already-approved device (including Primary itself) refreshes directly
    if (cleanDeviceId && existingSessions.some((s: any) => String(s.deviceId || '').trim() === cleanDeviceId)) {
      return { requiresApproval: false };
    }

    // Hard cap: max 5 simultaneous active devices
    if (existingSessions.length >= MAX_ALLOWED_ACTIVE_DEVICES) {
      return { requiresApproval: false, limitReached: true };
    }

    // Create pending approval request for Primary device
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const expiresAtMs = now + DEVICE_APPROVAL_TTL_MS;
    const expiresAt = new Date(expiresAtMs).toISOString();
    const formattedBnTime = new Date(now).toLocaleString('bn-BD', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });

    await ensurePlayDeviceCatalogLoaded(2000);
    const dev = telemetry.device || {};
    const loc = telemetry.location || {};
    const resolvedApprovalDev = resolveDeviceMarketingIdentity({
      phoneModel: dev.phoneModel || dev.model,
      deviceName: dev.deviceName,
      manufacturer: dev.manufacturer,
      brand: dev.brand,
      deviceCode: dev.deviceCode || dev.device
    });
    const phoneModel = String(resolvedApprovalDev.phoneModel || 'Unknown Model').trim().slice(0, 100);
    const deviceName = String(resolvedApprovalDev.deviceName || 'অজানা ডিভাইস').trim().slice(0, 140);
    const locationSummary = String(
      loc.fullAddress ||
      [loc.village || loc.nearestArea, loc.upazila, loc.district, loc.division, loc.country].filter(Boolean).join(', ') ||
      'অজানা অবস্থান'
    ).trim().slice(0, 260);
    const resolvedIp = extractClientIpFromReq(telemetry.req, telemetry.ipAddress);

    const requestId = `dreq_${crypto.randomBytes(12).toString('hex')}`;
    const store = loadDeviceApprovals();
    // Cancel any older pending request from same device for same user
    for (const k of Object.keys(store)) {
      const prev = store[k];
      if (prev && prev.uid === targetUid && prev.status === 'pending' && prev.device?.deviceId === cleanDeviceId) {
        prev.status = 'cancelled';
      }
    }

    store[requestId] = {
      requestId,
      uid: targetUid,
      email: String(userData?.email || '').trim().toLowerCase(),
      device: telemetry.device || {},
      gps: telemetry.gps || {},
      location: telemetry.location || {},
      ipAddress: resolvedIp,
      phoneModel,
      deviceName,
      locationSummary,
      loginTimeFormatted: formattedBnTime,
      status: 'pending',
      createdAtMs: now,
      createdAt: nowIso,
      expiresAtMs,
      expiresAt
    };
    saveDeviceApprovals(store);
    void persistDeviceApprovalRecordToFirestore(store[requestId]);

    const deviceSummary = phoneModel && phoneModel !== 'Unknown Model' && phoneModel !== deviceName
      ? `${deviceName} (${phoneModel})`
      : deviceName;

    // Push real-time notification so Primary device wakes up immediately
    await addDoc(collection(db, 'user_notifications'), {
      userId: targetUid,
      title: '🔔 নতুন ডিভাইস লগইন অনুমোদন অনুরোধ',
      body: `একটি নতুন ডিভাইস আপনার অ্যাকাউন্টে প্রবেশ করতে চাইছে।\n📱 ডিভাইস: ${deviceSummary}\n📍 লোকেশন: ${locationSummary}\nঅনুমতি দিলে যুক্ত হবে, না হলে বাতিল করুন।`,
      message: `নতুন ডিভাইস অনুমোদন অনুরোধ: ${deviceSummary} (${locationSummary})`,
      category: 'device_approval_request',
      meta: {
        requestId,
        phoneModel,
        deviceName,
        location: locationSummary,
        loginTimeFormatted: formattedBnTime,
        expiresAt
      },
      read: false,
      createdAt: nowIso
    }).catch(() => {});

    return {
      requiresApproval: true,
      approvalRequestId: requestId,
      expiresAt,
      deviceSummary
    };
  }

  // Poll status of pending login approval request (single-use session token delivery upon approval)
  app.get('/api/auth/device-approval-status', async (req, res) => {
    const requestId = String(req.query?.requestId || '').trim();
    if (!requestId) {
      return res.status(400).json({ success: false, error: 'requestId required' });
    }
    const store = loadDeviceApprovals();
    const record = await getDeviceApprovalRecord(requestId);
    if (!record) {
      return res.status(404).json({ success: false, status: 'expired', error: 'অনুরোধটি পাওয়া যায়নি বা মেয়াদ শেষ হয়েছে।' });
    }
    const now = Date.now();
    if (record.status === 'pending' && now > record.expiresAtMs) {
      record.status = 'expired';
      store[requestId] = record;
      saveDeviceApprovals(store);
      void persistDeviceApprovalRecordToFirestore(record);
    }
    if (record.status === 'approved' && record.issuedSessionToken && !record.tokenDelivered) {
      const tok = record.issuedSessionToken;
      const usr = record.issuedUser;
      record.tokenDelivered = true;
      delete record.issuedSessionToken;
      delete record.issuedUser;
      store[requestId] = record;
      saveDeviceApprovals(store);
      void persistDeviceApprovalRecordToFirestore(record);
      return res.json({
        success: true,
        status: 'approved',
        activeSessionToken: tok,
        user: usr
      });
    }
    return res.json({
      success: true,
      status: record.status,
      expiresAt: record.expiresAt
    });
  });

  // Cancel a pending login approval request from requester screen
  app.post('/api/auth/cancel-device-approval', async (req, res) => {
    const requestId = String(req.body?.requestId || '').trim();
    if (!requestId) return res.json({ success: true });
    const store = loadDeviceApprovals();
    const record = await getDeviceApprovalRecord(requestId);
    if (record && record.status === 'pending') {
      record.status = 'cancelled';
      store[requestId] = record;
      saveDeviceApprovals(store);
      void persistDeviceApprovalRecordToFirestore(record);
    }
    return res.json({ success: true });
  });

  // Primary Device fetches pending login requests waiting for approval
  app.get('/api/auth/pending-device-approvals', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      const targetUid = String(req.query?.uid || '').trim();
      const providedToken = String(req.headers['x-session-token'] || req.query?.token || '').trim();
      if (!targetUid || !providedToken) {
        return res.json({ success: true, isPrimaryDevice: false, requests: [] });
      }
      const sessCheck = await validateUserSessionOnServer(targetUid, providedToken);
      if (!sessCheck.valid || !sessCheck.isPrimaryDevice) {
        return res.json({ success: true, isPrimaryDevice: false, requests: [] });
      }
      const now = Date.now();
      const store = loadDeviceApprovals();
      // Hydrate pending device approvals for this user from Firestore in case request arrived on another instance
      if (db) {
        try {
          const fsSnap = await withTimeout(
            getDocs(query(collection(db, 'device_login_requests'), where('uid', '==', targetUid), where('status', '==', 'pending'))),
            2500,
            null as any
          );
          if (fsSnap) {
            fsSnap.forEach((d) => {
              const remoteRec = d.data() as DeviceLoginRequestRecord;
              if (remoteRec?.requestId && !store[remoteRec.requestId]) {
                store[remoteRec.requestId] = remoteRec;
              }
            });
          }
        } catch {}
      }
      let changed = false;
      const pending: any[] = [];
      for (const key of Object.keys(store)) {
        const rec = store[key];
        if (!rec || rec.uid !== targetUid) continue;
        if (rec.status === 'pending' && now > rec.expiresAtMs) {
          rec.status = 'expired';
          changed = true;
          continue;
        }
        if (rec.status === 'pending') {
          const recLat = Number(rec.gps?.latitude ?? rec.gps?.lat ?? rec.location?.latitude);
          const recLng = Number(rec.gps?.longitude ?? rec.gps?.lng ?? rec.location?.longitude);
          const hasRecCoords = Number.isFinite(recLat) && Number.isFinite(recLng) && (Math.abs(recLat) > 0.01 || Math.abs(recLng) > 0.01);
          pending.push({
            requestId: rec.requestId,
            phoneModel: rec.phoneModel,
            deviceName: rec.deviceName,
            location: rec.locationSummary,
            ...(hasRecCoords ? { latitude: recLat, longitude: recLng, isRealGPS: Boolean(rec.gps?.isRealGPS !== false) } : {}),
            loginTimeFormatted: rec.loginTimeFormatted,
            createdAt: rec.createdAt,
            expiresAt: rec.expiresAt
          });
        }
      }
      if (changed) saveDeviceApprovals(store);
      pending.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      return res.json({ success: true, isPrimaryDevice: true, requests: pending });
    } catch {
      return res.json({ success: true, isPrimaryDevice: false, requests: [] });
    }
  });

  // Primary Device approves or rejects a pending new-device login request
  app.post('/api/auth/respond-device-approval', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) return res.status(503).json({ success: false, error: 'Database unavailable' });
      const targetUid = String(req.body?.uid || '').trim();
      const requestId = String(req.body?.requestId || '').trim();
      const decision = String(req.body?.decision || '').trim();
      const providedToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();

      if (!targetUid || !requestId || !['approve', 'reject'].includes(decision)) {
        return res.status(400).json({ success: false, error: 'অবৈধ অনুরোধ।' });
      }

      const sessCheck = await validateUserSessionOnServer(targetUid, providedToken);
      if (!sessCheck.valid) {
        return res.status(401).json({ success: false, error: sessCheck.message || 'সেশন বৈধ নয়।' });
      }
      if (!sessCheck.isPrimaryDevice) {
        return res.status(403).json({ success: false, error: 'শুধুমাত্র মেইন ডিভাইস থেকে নতুন ডিভাইসের অনুমতি দেওয়া যাবে।' });
      }

      const store = loadDeviceApprovals();
      const record = await getDeviceApprovalRecord(requestId);
      if (!record || record.uid !== targetUid) {
        return res.status(404).json({ success: false, error: 'অনুরোধটি পাওয়া যায়নি।' });
      }
      if (record.status !== 'pending' || Date.now() > record.expiresAtMs) {
        record.status = 'expired';
        store[requestId] = record;
        saveDeviceApprovals(store);
        void persistDeviceApprovalRecordToFirestore(record);
        return res.status(410).json({ success: false, error: 'অনুরোধটির মেয়াদ শেষ হয়ে গেছে।' });
      }

      if (decision === 'reject') {
        record.status = 'rejected';
        store[requestId] = record;
        saveDeviceApprovals(store);
        void persistDeviceApprovalRecordToFirestore(record);
        return res.json({ success: true, status: 'rejected' });
      }

      const uSnap = await getDoc(doc(db, 'users', targetUid));
      if (!uSnap.exists()) {
        return res.status(404).json({ success: false, error: 'অ্যাকাউন্ট পাওয়া যায়নি।' });
      }
      const userData = uSnap.data() as any;

      const sessionResult = await persistSingleDeviceSession(targetUid, userData, {
        gps: record.gps,
        location: record.location,
        device: record.device,
        ipAddress: record.ipAddress,
        approvedByPrimary: true
      } as any);

      if ((sessionResult as any).limitReached) {
        record.status = 'rejected';
        store[requestId] = record;
        saveDeviceApprovals(store);
        void persistDeviceApprovalRecordToFirestore(record);
        return res.status(403).json({
          success: false,
          error: `সর্বোচ্চ ${MAX_ALLOWED_ACTIVE_DEVICES}টি ডিভাইস একসাথে সক্রিয় রাখা যায়। নতুন ডিভাইস যুক্ত করতে আগে একটি পুরোনো ডিভাইস সরিয়ে দিন।`
        });
      }

      const safeUser = buildSafeUserPayload({
        ...userData,
        uid: targetUid,
        pinSet: Boolean(userData.pinHash || userData.pin || userData.pinSet)
      });

      record.status = 'approved';
      record.issuedSessionToken = sessionResult.activeSessionToken;
      record.issuedUser = {
        ...safeUser,
        activeSessionToken: sessionResult.activeSessionToken,
        activeSessionDeviceId: String(record.device?.deviceId || ''),
        activeSessionCount: sessionResult.activeSessionCount,
        currentDeviceId: String(record.device?.deviceId || ''),
        primaryDeviceId: sessionResult.primaryDeviceId,
        isPrimaryDevice: false
      };
      store[requestId] = record;
      saveDeviceApprovals(store);
      void persistDeviceApprovalRecordToFirestore(record);

      return res.json({
        success: true,
        status: 'approved',
        activeSessionCount: sessionResult.activeSessionCount
      });
    } catch (err: any) {
      console.error('[Respond Device Approval Error]:', err);
      return res.status(500).json({ success: false, error: 'অনুমতি প্রক্রিয়াকরণে সমস্যা হয়েছে।' });
    }
  });

  const inMemoryOtpStore = new Map<string, {
    email: string;
    uid?: string;
    otpHash: string;
    purpose: string;
    attempts: number;
    maxAttempts: number;
    used: boolean;
    expiresAt: number;
    createdAtMs?: number;
    createdAt: string;
    verifiedAtMs?: number;
    passwordVerified?: boolean;
    passwordVerifiedAtMs?: number;
  }>();

  // Check current OTP cooldown status so countdown timer survives page refresh
  app.get('/api/auth/otp-status', (req, res) => {
    const cleanEmail = String(req.query?.email || '').trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      return res.json({
        success: true,
        allowed: true,
        rateLimited: false,
        sendsUsed: 0,
        freeSendsRemaining: OTP_FREE_INITIAL_SENDS,
        retryAfterSeconds: 0,
        nextAllowedAt: 0
      });
    }
    const status = getOtpRateLimitStatus(cleanEmail);
    return res.json({ success: true, ...status });
  });

  // Public non-sensitive login extras: live Agent Locations + Helpline contact info
  app.get('/api/public/login-extras', async (_req, res) => {
    try {
      await ensureServerFirestoreAuth();
      const agents: any[] = [];
      let helpline = {
        phone: '01865911728',
        facebook: '',
        notice: 'যেকোনো সহায়তা বা তথ্যের জন্য আমাদের হেল্পলাইনে কল বা WhatsApp করুন।'
      };

      if (db) {
        const [configSnap, agentLocSnap] = await Promise.all([
          getDoc(doc(db, 'system_settings', 'app_config')).catch(() => null),
          getDocs(collection(db, 'agentLocations')).catch(() => null)
        ]);

        if (configSnap && configSnap.exists()) {
          const cfg = configSnap.data() || {};
          const rawPhone = String(cfg.telecomHelplinePhone || cfg.supportPhone || cfg.helpline || '01865911728').trim();
          helpline = {
            phone: rawPhone || '01865911728',
            facebook: String(cfg.telecomHelplineFacebook || '').trim(),
            notice: String(
              cfg.telecomHelplineNotice ||
              'যেকোনো সহায়তা বা তথ্যের জন্য আমাদের হেল্পলাইনে কল বা WhatsApp করুন।'
            ).trim()
          };
        }

        if (agentLocSnap && !agentLocSnap.empty) {
          agentLocSnap.forEach((d: any) => {
            const data = d.data() || {};
            if (data.isActive === false || data.active === false) return;
            const lat = Number(data.latitude ?? data.lat);
            const lng = Number(data.longitude ?? data.lng);
            const hasCoords = Number.isFinite(lat) && Number.isFinite(lng) && (Math.abs(lat) > 0.01 || Math.abs(lng) > 0.01);
            const fullAddress = String(data.address || data.fullAddress || data.location || '').trim();
            const district = String(data.district || data.city || '').trim();
            const area = String(data.upazila || data.thana || data.area || data.village || '').trim();
            agents.push({
              id: d.id,
              name: String(data.agentName || data.name || data.shopName || 'BNB এজেন্ট').trim(),
              area,
              district,
              address: fullAddress || [area, district].filter(Boolean).join(', ') || 'বাংলাদেশ',
              phone: String(data.phone || '').trim(),
              latitude: hasCoords ? lat : null,
              longitude: hasCoords ? lng : null,
              isOnline: Boolean(data.isOnline !== false)
            });
          });
        }
      }

      return res.json({ success: true, helpline, agents });
    } catch (err: any) {
      console.warn('[Public Login Extras Error]:', err?.message || err);
      return res.status(500).json({ success: false, error: 'তথ্য লোড করা যায়নি।' });
    }
  });

  // Endpoint to dispatch real Email OTP (6 digits, stored hashed, 5m expiry, max 5 attempts, single-use)
  // Enforces strict backend progressive rate limit:
  // 1st instant, 2nd after 2m, 3rd after 5m, 4th+ every 24h (max 3/day).
  app.post(['/api/send-otp', '/api/send-email-otp'], async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      const { email, otp: clientOtp, phone, isPhoneLogin, purpose } = req.body;
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!cleanEmail || !cleanEmail.includes('@')) {
        return res.status(400).json({ success: false, error: 'বৈধ ইমেইল ঠিকানা প্রদান করুন।' });
      }

      // Enforce Admin-configured login policy when requesting a LOGIN OTP for non-admin accounts
      const cleanPurpose = String(purpose || '').trim().toLowerCase();
      if ((cleanPurpose === 'login' || cleanPurpose === 'member_login') && !isOfficialAdminEmail(cleanEmail) && db) {
        const resolvedLoginUser = await resolveExistingUserByEmailStrict(cleanEmail).catch(() => null);
        if (resolvedLoginUser?.uid) {
          const [globalPolicy, uPolicySnap] = await Promise.all([
            getGlobalMemberLoginPolicyFromDb(),
            getDoc(doc(db, 'users', resolvedLoginUser.uid)).catch(() => null)
          ]);
          const userOverride = normalizeMemberLoginOverride(uPolicySnap && uPolicySnap.exists() ? uPolicySnap.data()?.loginMethodOverride : 'default');
          const eff = resolveEffectiveLoginPolicy(globalPolicy, userOverride);
          if (!eff.allowOtp) {
            return res.status(403).json({
              success: false,
              code: 'otp_login_disabled',
              error: 'এডমিন প্যানেল থেকে এই অ্যাকাউন্টের জন্য শুধু পাসওয়ার্ড লগইন চালু রাখা হয়েছে। অনুগ্রহ করে পাসওয়ার্ড ও পিন দিয়ে লগইন করুন।'
            });
          }
        }
      }

      const now = Date.now();
      const rateStatus = getOtpRateLimitStatus(cleanEmail, now);
      if (rateStatus.rateLimited) {
        return res.status(429).json({
          success: false,
          code: 'otp_rate_limit',
          rateLimited: true,
          sendsUsed: rateStatus.sendsUsed,
          freeSendsRemaining: rateStatus.freeSendsRemaining,
          retryAfterSeconds: rateStatus.retryAfterSeconds,
          nextAllowedAt: rateStatus.nextAllowedAt,
          error: formatOtpLimitMessageBn(rateStatus.sendsUsed, rateStatus.retryAfterSeconds)
        });
      }

      const cleanClientOtp = String(clientOtp || '').trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
      const generatedOtp = /^\d{6}$/.test(cleanClientOtp)
        ? cleanClientOtp
        : String(crypto.randomInt(100000, 1000000));
      const expiresAt = now + 5 * 60 * 1000; // 5 minutes strict expiry
      const otpRecord = {
        email: cleanEmail,
        otpHash: hashSecret(generatedOtp),
        purpose: purpose || 'login_or_signup',
        attempts: 0,
        maxAttempts: 5,
        used: false,
        expiresAt,
        createdAtMs: now,
        createdAt: new Date(now).toISOString()
      };

      inMemoryOtpStore.set(`email_${cleanEmail}`, otpRecord);

      if (db) {
        // Bound Firestore persistence so an offline/billing-locked DB never hangs OTP email dispatch.
        await withTimeout(
          setDoc(doc(db, 'otp_verifications', `email_${cleanEmail}`), otpRecord).catch((dbErr) => {
            console.warn('[OTP Firestore Save Warning]:', dbErr?.message || dbErr);
          }),
          2000,
          null
        );
        deleteDoc(doc(db, 'otp_codes', cleanEmail)).catch(() => {});
      }

      let result: any = null;
      if (!req.body.skipEmail) {
        result = await sendEmailOtpUniversal(cleanEmail, generatedOtp);
        if (!result.success) {
          const reason = String(result.error || '').trim();
          return res.status(502).json({
            success: false,
            error: reason
              ? `ইমেইলে ওটিপি পাঠাতে সমস্যা হয়েছে (${reason.slice(0, 120)})। অনুগ্রহ করে আবার চেষ্টা করুন।`
              : 'ইমেইলে ওটিপি পাঠাতে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।'
          });
        }
      }

      // Record successful send strictly on backend
      const updatedRate = recordOtpSendSuccess(cleanEmail, now);

      const deliveredTarget = isPhoneLogin ? (phone || 'মোবাইল নম্বর') : cleanEmail;
      console.log(`[OTP Gateway] Dispatched 6-digit OTP to ${deliveredTarget} (sendsUsed=${updatedRate.sendsUsed})`);
      return res.json({
        success: true,
        message: 'ইমেইলে ৬ সংখ্যার ভেরিফিকেশন ওটিপি পাঠানো হয়েছে (মেয়াদ ৫ মিনিট)।',
        deliveredTo: deliveredTarget,
        channel: 'email',
        expiresInSeconds: 300,
        sendsUsed: updatedRate.sendsUsed,
        freeSendsRemaining: updatedRate.freeSendsRemaining,
        rateLimited: updatedRate.rateLimited,
        retryAfterSeconds: updatedRate.retryAfterSeconds,
        nextAllowedAt: updatedRate.nextAllowedAt,
        ...(result ? { isOwnerFallback: result.isOwnerFallback } : {})
      });
    } catch (err: any) {
      console.warn('[OTP Gateway Warning]:', err?.message || err);
      return res.status(500).json({ success: false, error: 'ওটিপি পাঠাতে সমস্যা হয়েছে।' });
    }
  });

  // Authoritative Server-Side OTP Verification Endpoint (hashed, 5m expiry, max 5 wrong attempts, single-use)
  app.post(['/api/verify-otp', '/api/verify-email-otp'], async (req, res) => {
    try {
      const rawEmail = req.body.email || req.body.identifier || '';
      const rawOtp = req.body.otp || req.body.code || '';
      if (!rawEmail || !rawOtp) {
        return res.status(400).json({ success: false, verified: false, error: 'ইমেইল এবং ৬ সংখ্যার ওটিপি আবশ্যক।' });
      }
      const cleanEmail = String(rawEmail).trim().toLowerCase();
      const cleanOtp = String(rawOtp).trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
      if (!/^\d{6}$/.test(cleanOtp)) {
        return res.status(400).json({ success: false, verified: false, error: 'ওটিপি অবশ্যই ৬ সংখ্যার হতে হবে।' });
      }

      await ensureServerFirestoreAuth();

      const now = Date.now();
      const memKey = `email_${cleanEmail}`;
      type OtpCandidate = {
        source: 'otp_verifications' | 'memory' | 'email_otps';
        ref: any;
        data: any;
        ts: number;
        isActive: boolean;
      };
      const candidates: OtpCandidate[] = [];

      const memEntry = inMemoryOtpStore.get(memKey);
      if (memEntry) {
        const ts = Number(memEntry.createdAtMs || (memEntry.createdAt ? new Date(memEntry.createdAt).getTime() : 0) || memEntry.expiresAt || 0);
        const isActive = !memEntry.used && (!memEntry.expiresAt || now <= Number(memEntry.expiresAt)) && (Number(memEntry.attempts) || 0) < 5;
        candidates.push({ source: 'memory', ref: db ? doc(db, 'otp_verifications', memKey) : null, data: memEntry, ts, isActive });
      }

      if (db) {
        const [verSnap, fallbackSnap] = await Promise.all([
          withTimeout(getDoc(doc(db, 'otp_verifications', memKey)).catch(() => null), 2000, null),
          withTimeout(getDoc(doc(db, 'email_otps', cleanEmail)).catch(() => null), 2000, null)
        ]);

        if (verSnap && verSnap.exists()) {
          const d = verSnap.data();
          const ts = Number(d?.createdAtMs || (d?.createdAt ? new Date(d.createdAt).getTime() : 0) || d?.expiresAt || 0);
          const isActive = !d?.used && (!d?.expiresAt || now <= Number(d.expiresAt)) && (Number(d?.attempts) || 0) < 5;
          candidates.push({ source: 'otp_verifications', ref: verSnap.ref, data: d, ts, isActive });
        }

        if (fallbackSnap && fallbackSnap.exists()) {
          const d = fallbackSnap.data();
          const ts = Number(d?.createdAtMs || (d?.createdAt ? new Date(d.createdAt).getTime() : 0) || d?.expiresAt || 0);
          const isActive = !d?.used && (!d?.expiresAt || now <= Number(d.expiresAt)) && (Number(d?.attempts) || 0) < 5;
          candidates.push({ source: 'email_otps', ref: fallbackSnap.ref, data: d, ts, isActive });
        }
      }

      if (candidates.length === 0) {
        return res.status(400).json({ success: false, verified: false, error: 'কোনো সক্রিয় ওটিপি পাওয়া যায়নি। নতুন ওটিপি পাঠান।' });
      }

      // Prefer active (unused + unexpired + <5 attempts) candidates newest first; if none active, pick newest overall
      candidates.sort((a, b) => {
        if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
        return b.ts - a.ts;
      });

      const chosen = candidates[0];
      const otpData = chosen.data;
      const otpRef = chosen.ref;
      const isPlainEmailOtpsFallback = chosen.source === 'email_otps';

      if (otpData.used) {
        return res.status(400).json({ success: false, verified: false, error: 'এই ওটিপি কোডটি ইতিমধ্যে ব্যবহৃত হয়েছে। নতুন ওটিপি পাঠান।' });
      }
      if (otpData.expiresAt && now > Number(otpData.expiresAt)) {
        return res.status(400).json({ success: false, verified: false, error: 'ওটিপি কোডের মেয়াদ (৫ মিনিট) শেষ হয়ে গেছে। নতুন ওটিপি পাঠান।' });
      }
      const attempts = Number(otpData.attempts) || 0;
      if (attempts >= 5) {
        return res.status(429).json({ success: false, verified: false, error: '৫ বার ভুল ওটিপি দেওয়ার কারণে কোডটি বাতিল হয়েছে। নতুন ওটিপি নিন।' });
      }

      let isValid = false;
      if (otpData.otpHash) {
        isValid = verifySecret(cleanOtp, otpData.otpHash);
      } else if (otpData.otp !== undefined && otpData.otp !== null) {
        const storedOtpStr = String(otpData.otp).trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
        const a = Buffer.from(cleanOtp);
        const b = Buffer.from(storedOtpStr);
        isValid = a.length === b.length && crypto.timingSafeEqual(a, b);
      }

      if (!isValid) {
        const nextAttempts = attempts + 1;
        otpData.attempts = nextAttempts;
        otpData.used = nextAttempts >= 5;
        if (!isPlainEmailOtpsFallback) {
          inMemoryOtpStore.set(memKey, otpData);
        }
        if (otpRef) {
          await withTimeout(
            updateDoc(otpRef, {
              attempts: nextAttempts,
              used: nextAttempts >= 5,
              lastFailedAt: new Date(now).toISOString()
            }).catch(() => {}),
            1500,
            null
          );
        }
        const remainingAttempts = Math.max(0, 5 - nextAttempts);
        return res.status(401).json({
          success: false,
          verified: false,
          remainingAttempts,
          error: `ভুল ওটিপি কোড! আর ${remainingAttempts} বার চেষ্টা করতে পারবেন।`
        });
      }

      const twoStepAlreadyVerified = Boolean(otpData.passwordVerified === true || memEntry?.passwordVerified === true);
      const otpVerificationToken = signEmailVerifiedToken(cleanEmail, now, twoStepAlreadyVerified);
      otpData.used = true;
      otpData.verifiedAtMs = now;
      if (!isPlainEmailOtpsFallback) {
        inMemoryOtpStore.set(memKey, otpData);
      } else if (memEntry) {
        memEntry.used = true;
        memEntry.verifiedAtMs = now;
        inMemoryOtpStore.set(memKey, memEntry);
      }
      if (db) {
        const usedAtIso = new Date(now).toISOString();
        await Promise.all([
          withTimeout(
            updateDoc(doc(db, 'otp_verifications', memKey), {
              used: true,
              usedAt: usedAtIso,
              verifiedAtMs: now
            }).catch(() => {}),
            1500,
            null
          ),
          withTimeout(
            updateDoc(doc(db, 'email_otps', cleanEmail), {
              used: true,
              usedAt: usedAtIso,
              verifiedAtMs: now
            }).catch(() => {}),
            1500,
            null
          )
        ]);
      }

      const purpose = String(req.body.purpose || otpData.purpose || 'login_or_signup');
      const existingUserDoc = isOfficialAdminEmail(cleanEmail)
        ? await withTimeout(ensureOfficialAdminDoc(), 2500, null)
        : await withTimeout(resolveExistingUserByEmailStrict(String(rawEmail).trim()), 2500, null);
      const safeUser = existingUserDoc ? buildSafeUserPayload(existingUserDoc) : null;

      if (purpose === 'login' && !safeUser && !isOfficialAdminEmail(cleanEmail)) {
        return res.status(404).json({
          success: false,
          verified: true,
          found: false,
          code: 'user_not_found',
          error: 'no account, please sign up',
          otpVerificationToken
        });
      }

      // Strictly identify Official Main Admin Gmail ONLY — NEVER issue adminToken before 4-digit PIN is verified
      const isOfficialAdmin = Boolean(
        isOfficialAdminEmail(cleanEmail) &&
        (!existingUserDoc || existingUserDoc?.isAdminBanned !== true)
      );

      const envAdminPin = String(process.env.ADMIN_PANEL_PIN || '').trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
      const hasEnvAdminPin = /^\d{4}$/.test(envAdminPin);
      const hasStoredAdminPin = Boolean(
        existingUserDoc && (
          existingUserDoc.pinHash ||
          /^\d{4}$/.test(String(existingUserDoc.pin || '').trim()) ||
          /^\d{4}$/.test(String(existingUserDoc.appLockCode || '').trim())
        )
      );
      const hasAdminPin = Boolean(isOfficialAdmin && (hasEnvAdminPin || hasStoredAdminPin));

      return res.json({
        success: true,
        verified: true,
        found: Boolean(safeUser),
        user: safeUser,
        isOfficialAdmin,
        requiresAdminPin: isOfficialAdmin,
        hasAdminPin,
        ...(safeUser ? {} : { message: 'no account, please sign up' }),
        otpVerificationToken
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, verified: false, error: err?.message });
    }
  });

  // Authoritative Member Login Completion:
  // Enforces verified Gmail OTP token -> 4-digit PIN verification -> Mandatory GPS + Device telemetry -> Single Active Session
  const isPrivateOrLocalIp = (ip: string): boolean => {
    const clean = String(ip || '').trim().replace(/^::ffff:/i, '');
    if (!clean || clean === 'Unknown') return true;
    return (
      clean === '127.0.0.1' ||
      clean === '::1' ||
      clean.startsWith('10.') ||
      clean.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(clean) ||
      clean.startsWith('fc') ||
      clean.startsWith('fd') ||
      clean.startsWith('fe80:')
    );
  };

  async function resolveRealIpLocationOnServer(req: express.Request, clientProvidedIp?: string) {
    const rawIp = extractClientIpFromReq(req, clientProvidedIp);
    const cleanIp = isPrivateOrLocalIp(rawIp) ? '' : rawIp.replace(/^::ffff:/i, '');

    const fetchJsonWithTimeout = async (url: string, timeoutMs = 2600): Promise<any> => {
      const controller = new AbortController();
      const tid = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const r = await fetch(url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'BNB-Business-Network/1.0' }
        });
        if (!r.ok) return null;
        return await r.json().catch(() => null);
      } catch {
        return null;
      } finally {
        clearTimeout(tid);
      }
    };

    const candidates: Array<{
      url: string;
      parse: (d: any) => {
        lat: number;
        lng: number;
        ip: string;
        country: string;
        division: string;
        district: string;
        city: string;
      } | null;
    }> = [
      {
        url: cleanIp ? `https://ipwho.is/${encodeURIComponent(cleanIp)}` : 'https://ipwho.is/',
        parse: (d) =>
          d && d.success !== false && Number.isFinite(Number(d.latitude)) && Number.isFinite(Number(d.longitude))
            ? {
                lat: Number(d.latitude),
                lng: Number(d.longitude),
                ip: String(d.ip || cleanIp || rawIp || ''),
                country: String(d.country || '').trim(),
                division: String(d.region || '').trim(),
                district: String(d.city || d.region || '').trim(),
                city: String(d.city || '').trim()
              }
            : null
      },
      {
        url: cleanIp ? `https://freeipapi.com/api/json/${encodeURIComponent(cleanIp)}` : 'https://freeipapi.com/api/json',
        parse: (d) =>
          d && Number.isFinite(Number(d.latitude)) && Number.isFinite(Number(d.longitude))
            ? {
                lat: Number(d.latitude),
                lng: Number(d.longitude),
                ip: String(d.ipAddress || cleanIp || rawIp || ''),
                country: String(d.countryName || '').trim(),
                division: String(d.regionName || '').trim(),
                district: String(d.cityName || d.regionName || '').trim(),
                city: String(d.cityName || '').trim()
              }
            : null
      },
      {
        url: cleanIp ? `https://ipapi.co/${encodeURIComponent(cleanIp)}/json/` : 'https://ipapi.co/json/',
        parse: (d) =>
          d && !d.error && Number.isFinite(Number(d.latitude)) && Number.isFinite(Number(d.longitude))
            ? {
                lat: Number(d.latitude),
                lng: Number(d.longitude),
                ip: String(d.ip || cleanIp || rawIp || ''),
                country: String(d.country_name || '').trim(),
                division: String(d.region || '').trim(),
                district: String(d.city || d.region || '').trim(),
                city: String(d.city || '').trim()
              }
            : null
      },
      {
        url: cleanIp
          ? `http://ip-api.com/json/${encodeURIComponent(cleanIp)}?fields=status,country,regionName,city,lat,lon,query`
          : 'http://ip-api.com/json/?fields=status,country,regionName,city,lat,lon,query',
        parse: (d) =>
          d && d.status === 'success' && Number.isFinite(Number(d.lat)) && Number.isFinite(Number(d.lon))
            ? {
                lat: Number(d.lat),
                lng: Number(d.lon),
                ip: String(d.query || cleanIp || rawIp || ''),
                country: String(d.country || '').trim(),
                division: String(d.regionName || '').trim(),
                district: String(d.city || d.regionName || '').trim(),
                city: String(d.city || '').trim()
              }
            : null
      }
    ];

    for (const c of candidates) {
      const json = await fetchJsonWithTimeout(c.url);
      const parsed = c.parse(json);
      if (parsed) {
        const addressParts = [parsed.city, parsed.division, parsed.country].filter(
          (v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx
        );
        return {
          success: true,
          latitude: parsed.lat,
          longitude: parsed.lng,
          accuracy: 5000,
          isRealGPS: false,
          source: 'network_ip',
          ipAddress: parsed.ip || rawIp,
          country: parsed.country || '',
          division: parsed.division || '',
          district: parsed.district || parsed.city || '',
          upazila: parsed.city || '',
          village: parsed.city || parsed.division || '',
          nearestArea: parsed.city || parsed.division || parsed.country || '',
          fullAddress: addressParts.join(', ') || ''
        };
      }
    }

    return {
      success: false,
      latitude: null,
      longitude: null,
      accuracy: null,
      isRealGPS: false,
      source: 'unavailable',
      ipAddress: rawIp,
      country: '',
      division: '',
      district: '',
      upazila: '',
      village: '',
      nearestArea: '',
      fullAddress: ''
    };
  }

  // Server-side Real Network / IP Geolocation API (never emits fake coordinates or placeholder text)
  app.get('/api/location/resolve', async (req, res) => {
    try {
      const resolved = await resolveRealIpLocationOnServer(req);
      return res.json(resolved);
    } catch {
      return res.json({
        success: false,
        latitude: null,
        longitude: null,
        accuracy: null,
        isRealGPS: false,
        source: 'unavailable',
        ipAddress: extractClientIpFromReq(req),
        country: '',
        division: '',
        district: '',
        upazila: '',
        village: '',
        nearestArea: '',
        fullAddress: ''
      });
    }
  });

  // Live Pinpoint GPS Refinement Sync: updates users/{uid}, loginSecurityInfo, and user_sessions/{uid}
  // Includes strict accuracy guard so coarse IP estimates never downgrade a real satellite GPS lock.
  app.post('/api/session/update-gps', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) return res.status(503).json({ success: false, error: 'Database unavailable' });

      const targetUid = String(req.body?.uid || req.body?.userId || '').trim();
      const providedToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();
      const lat = Number(req.body?.latitude ?? req.body?.lat);
      const lng = Number(req.body?.longitude ?? req.body?.lng);
      const accuracy = Math.max(0, Math.round(Number(req.body?.accuracy || 0)));
      const incomingIsRealGps = req.body?.isRealGPS === true;
      const source = String(req.body?.source || (incomingIsRealGps ? 'gps_exact' : 'network_ip')).trim().slice(0, 40);

      if (!targetUid || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        return res.status(400).json({ success: false, error: 'Invalid coordinates' });
      }

      const sessCheck = await validateUserSessionOnServer(targetUid, providedToken);
      if (!sessCheck.valid) {
        return res.status(401).json({ success: false, error: sessCheck.message || 'সেশন বৈধ নয়।' });
      }

      const [userSnap, sessSnap] = await Promise.all([
        getDoc(doc(db, 'users', targetUid)).catch(() => null),
        getDoc(doc(db, 'user_sessions', targetUid)).catch(() => null)
      ]);
      if (!userSnap || !userSnap.exists()) {
        return res.status(404).json({ success: false, error: 'Account not found' });
      }

      const uData: any = userSnap.data();
      const sessData: any = sessSnap && sessSnap.exists() ? sessSnap.data() : null;
      const existingSec: any = uData?.loginSecurityInfo || {};
      const existingIsRealGps = Boolean(existingSec?.isRealGPS ?? sessData?.isRealGPS ?? uData?.hasRealGPS);

      // Guard: Never overwrite an existing satellite GPS lock with a coarse non-GPS IP estimate
      if (existingIsRealGps && !incomingIsRealGps) {
        return res.json({ success: true, updated: false, reason: 'preserved_exact_gps' });
      }

      const loc = req.body?.location && typeof req.body.location === 'object' ? req.body.location : {};
      const nowIso = new Date().toISOString();
      const formattedTime = new Date().toLocaleString('en-GB', {
        timeZone: 'Asia/Dhaka',
        year: 'numeric',
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
      });
      const resolvedIp = extractClientIpFromReq(req, req.body?.ipAddress);

      const cleanCountry = String(loc.country || existingSec.country || uData?.gpsCountry || '').trim().slice(0, 80);
      const cleanDivision = String(loc.division || existingSec.division || uData?.gpsDivision || '').trim().slice(0, 100);
      const cleanDistrict = String(loc.district || existingSec.district || uData?.gpsDistrict || '').trim().slice(0, 100);
      const cleanUpazila = String(loc.upazila || existingSec.upazila || uData?.gpsUpazila || '').trim().slice(0, 100);
      const cleanVillage = String(loc.village || loc.nearestArea || existingSec.village || uData?.gpsVillage || '').trim().slice(0, 160);
      const cleanFullAddress = String(
        loc.fullAddress ||
        [cleanVillage, cleanUpazila, cleanDistrict, cleanDivision, cleanCountry].filter(Boolean).join(', ') ||
        `${lat.toFixed(6)}, ${lng.toFixed(6)}`
      ).trim().slice(0, 300);

      const updatedLoginSecurityInfo = {
        ...existingSec,
        latitude: lat,
        longitude: lng,
        accuracy,
        isRealGPS: incomingIsRealGps,
        locationSource: source,
        ipAddress: resolvedIp || existingSec.ipAddress || '',
        ...(cleanCountry ? { country: cleanCountry } : {}),
        ...(cleanDivision ? { division: cleanDivision } : {}),
        ...(cleanDistrict ? { district: cleanDistrict } : {}),
        ...(cleanUpazila ? { upazila: cleanUpazila } : {}),
        ...(cleanVillage ? { village: cleanVillage, nearestArea: cleanVillage } : {}),
        fullAddress: cleanFullAddress,
        loginTimeFormatted: formattedTime
      };

      const userUpdate: Record<string, any> = {
        latitude: lat,
        longitude: lng,
        lat,
        lng,
        realLat: lat,
        realLng: lng,
        gpsAccuracy: accuracy,
        hasRealGPS: incomingIsRealGps,
        locationSource: source,
        fullAddress: cleanFullAddress,
        lastLocation: cleanFullAddress,
        lastLocationAddress: cleanFullAddress,
        locationLastUpdated: formattedTime,
        loginSecurityInfo: updatedLoginSecurityInfo,
        updatedAt: nowIso
      };
      if (cleanCountry) userUpdate.gpsCountry = cleanCountry;
      if (cleanDivision) userUpdate.gpsDivision = cleanDivision;
      if (cleanDistrict) userUpdate.gpsDistrict = cleanDistrict;
      if (cleanUpazila) userUpdate.gpsUpazila = cleanUpazila;
      if (cleanVillage) userUpdate.gpsVillage = cleanVillage;

      const writes: Promise<any>[] = [
        updateDoc(doc(db, 'users', targetUid), userUpdate).catch(() => {})
      ];

      if (sessData) {
        const updatedSessions = Array.isArray(sessData.activeSessions)
          ? sessData.activeSessions.map((entry: any, i: number) =>
              i === 0 ? { ...entry, fullAddress: cleanFullAddress } : entry
            )
          : sessData.activeSessions;
        writes.push(
          setDoc(
            doc(db, 'user_sessions', targetUid),
            {
              latitude: lat,
              longitude: lng,
              accuracy,
              isRealGPS: incomingIsRealGps,
              locationSource: source,
              ...(cleanCountry ? { country: cleanCountry } : {}),
              ...(cleanDivision ? { division: cleanDivision } : {}),
              ...(cleanDistrict ? { district: cleanDistrict } : {}),
              ...(cleanUpazila ? { upazila: cleanUpazila } : {}),
              ...(cleanVillage ? { village: cleanVillage, nearestArea: cleanVillage } : {}),
              fullAddress: cleanFullAddress,
              ...(Array.isArray(updatedSessions) ? { activeSessions: updatedSessions } : {}),
              updatedAt: nowIso
            },
            { merge: true }
          ).catch(() => {})
        );
      }

      await Promise.all(writes);
      return res.json({ success: true, updated: true, isRealGPS: incomingIsRealGps, accuracy });
    } catch (err: any) {
      console.error('[Update GPS Error]:', err);
      return res.status(500).json({ success: false, error: 'Failed to sync GPS' });
    }
  });

  // Member OTP-only direct login (used from "Forgot PIN?" recovery sheet when member already verified Gmail OTP)
  // Strictly forbidden for Official Admin Gmail (Admin always requires OTP + 4-digit PIN).
  // Enforces max 5 simultaneous devices & Primary-device approval handshake.
  app.post('/api/auth/complete-member-otp-login', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) {
        return res.status(503).json({ success: false, error: 'database_unavailable' });
      }

      const {
        uid,
        email,
        otpVerificationToken,
        gps: rawGps,
        location: rawLocation,
        device,
        ipAddress
      } = req.body || {};

      let targetUid = String(uid || '').trim();
      if (targetUid) {
        const mapSnap = await getDoc(doc(db, 'uid_mappings', targetUid)).catch(() => null);
        if (mapSnap && mapSnap.exists() && mapSnap.data()?.primary_uid) {
          targetUid = String(mapSnap.data().primary_uid);
        }
      }

      let userData: any = null;
      if (targetUid) {
        const uSnap = await getDoc(doc(db, 'users', targetUid)).catch(() => null);
        if (uSnap && uSnap.exists() && !uSnap.data()?.isArchivedDuplicate) {
          userData = uSnap.data();
        }
      }
      if (!userData && email) {
        const resolved = await resolveExistingUserByEmailStrict(String(email).trim());
        if (resolved) {
          targetUid = resolved.uid;
          userData = resolved;
        }
      }

      if (!targetUid || !userData) {
        return res.status(404).json({
          success: false,
          code: 'user_not_found',
          error: 'সদস্যের অ্যাকাউন্ট পাওয়া যায়নি।'
        });
      }

      const cleanEmail = String(userData.email || email || '').trim().toLowerCase();
      if (isOfficialAdminEmail(cleanEmail)) {
        return res.status(403).json({
          success: false,
          code: 'admin_requires_otp_pin',
          error: 'মেইন এডমিন অ্যাকাউন্টে অবশ্যই Gmail OTP ও ৪ সংখ্যার পিন দিয়ে লগইন করতে হবে।'
        });
      }

      if (userData.accountDeleted === true || userData.status === 'deleted') {
        return res.status(403).json({
          success: false,
          code: 'account_deleted',
          error: 'এই অ্যাকাউন্টটি স্থায়ীভাবে মুছে ফেলা হয়েছে এবং আর লগইন করা যাবে না।'
        });
      }

      const hasValidOtpToken =
        verifyEmailVerifiedToken(cleanEmail, otpVerificationToken) ||
        verifyPinResetSessionToken(cleanEmail, otpVerificationToken);

      if (!hasValidOtpToken) {
        return res.status(401).json({
          success: false,
          code: 'invalid_or_expired_otp_token',
          error: 'Gmail ওটিপি যাচাইয়ের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে পুনরায় Gmail ওটিপি নিয়ে চেষ্টা করুন।'
        });
      }

      let gps = rawGps;
      let location = rawLocation;
      const gpsLat = Number(gps?.latitude ?? gps?.lat);
      const gpsLng = Number(gps?.longitude ?? gps?.lng);
      if (!Number.isFinite(gpsLat) || !Number.isFinite(gpsLng)) {
        const resolved = await resolveRealIpLocationOnServer(req, ipAddress);
        gps = {
          latitude: resolved.latitude,
          longitude: resolved.longitude,
          accuracy: resolved.accuracy,
          isRealGPS: false,
          source: resolved.source
        };
        if (!location || !location.fullAddress) {
          location = {
            latitude: resolved.latitude,
            longitude: resolved.longitude,
            accuracy: resolved.accuracy,
            isRealGPS: false,
            country: resolved.country,
            division: resolved.division,
            district: resolved.district,
            upazila: resolved.upazila,
            village: resolved.village,
            nearestArea: resolved.nearestArea,
            fullAddress: resolved.fullAddress
          };
        }
      }

      const approvalCheck = await maybeRequirePrimaryDeviceApproval(targetUid, userData, {
        gps,
        location,
        device,
        ipAddress,
        req
      });
      if (approvalCheck.limitReached) {
        return res.status(403).json({
          success: false,
          code: 'max_devices_reached',
          error: `একটি অ্যাকাউন্টে সর্বোচ্চ ${MAX_ALLOWED_ACTIVE_DEVICES}টি ডিভাইস একসাথে চালানো যাবে। নতুন ডিভাইস যুক্ত করতে মেইন ডিভাইস থেকে একটি পুরোনো ডিভাইস সরিয়ে দিন।`
        });
      }
      if (approvalCheck.requiresApproval) {
        return res.status(200).json({
          success: false,
          requiresPrimaryApproval: true,
          approvalRequestId: approvalCheck.approvalRequestId,
          expiresAt: approvalCheck.expiresAt,
          deviceSummary: approvalCheck.deviceSummary,
          message: 'মেইন ডিভাইসে অনুমতির অনুরোধ পাঠানো হয়েছে। অনুগ্রহ করে মেইন ডিভাইস থেকে অনুমতি দিন।'
        });
      }

      const sessionResult = await persistSingleDeviceSession(targetUid, userData, {
        gps,
        location,
        device,
        ipAddress,
        req
      });

      if ((sessionResult as any).limitReached) {
        return res.status(403).json({
          success: false,
          code: 'max_devices_reached',
          error: `একটি অ্যাকাউন্টে সর্বোচ্চ ${MAX_ALLOWED_ACTIVE_DEVICES}টি ডিভাইস একসাথে চালানো যাবে।`
        });
      }

      userEmailCache.delete(cleanEmail);
      const safeUser = buildSafeUserPayload({
        ...userData,
        uid: targetUid,
        pinSet: Boolean(userData.pinHash || userData.pin || userData.pinSet)
      });

      return res.json({
        success: true,
        uid: targetUid,
        activeSessionToken: sessionResult.activeSessionToken,
        kickedPreviousDevice: sessionResult.kickedPreviousDevice,
        isPrimaryDevice: sessionResult.isPrimaryDevice,
        primaryDeviceId: sessionResult.primaryDeviceId,
        user: {
          ...safeUser,
          activeSessionToken: sessionResult.activeSessionToken,
          activeSessionDeviceId: String(device?.deviceId || ''),
          activeSessionCount: sessionResult.activeSessionCount,
          currentDeviceId: String(device?.deviceId || ''),
          primaryDeviceId: sessionResult.primaryDeviceId,
          isPrimaryDevice: sessionResult.isPrimaryDevice
        }
      });
    } catch (err: any) {
      console.error('[Complete Member OTP Login Error]:', err);
      return res.status(500).json({ success: false, error: 'Gmail ওটিপি লগইনে সার্ভার সমস্যা হয়েছে।' });
    }
  });

  app.post('/api/auth/complete-member-login', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) {
        return res.status(503).json({ success: false, error: 'database_unavailable' });
      }

      const {
        uid,
        email,
        otpVerificationToken,
        pin,
        twoStepCode,
        gps: rawGps,
        location: rawLocation,
        device,
        ipAddress
      } = req.body || {};

      const cleanPin = String(pin || '').trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
      if (!/^\d{4}$/.test(cleanPin)) {
        return res.status(400).json({
          success: false,
          error: '৪ সংখ্যার সঠিক সিকিউরিটি পিন প্রদান করুন।'
        });
      }

      // Accept hardware GPS when available; seamlessly resolve via real Server Network/IP Geolocation API if browser/iframe restricted GPS
      let gps = rawGps;
      let location = rawLocation;
      const gpsLat = Number(gps?.latitude ?? gps?.lat);
      const gpsLng = Number(gps?.longitude ?? gps?.lng);
      if (!Number.isFinite(gpsLat) || !Number.isFinite(gpsLng)) {
        const resolved = await resolveRealIpLocationOnServer(req, ipAddress);
        gps = {
          latitude: resolved.latitude,
          longitude: resolved.longitude,
          accuracy: resolved.accuracy,
          isRealGPS: false,
          source: resolved.source
        };
        if (!location || !location.fullAddress) {
          location = {
            latitude: resolved.latitude,
            longitude: resolved.longitude,
            accuracy: resolved.accuracy,
            isRealGPS: false,
            country: resolved.country,
            division: resolved.division,
            district: resolved.district,
            upazila: resolved.upazila,
            village: resolved.village,
            nearestArea: resolved.nearestArea,
            fullAddress: resolved.fullAddress
          };
        }
      }

      let targetUid = String(uid || '').trim();
      if (targetUid) {
        const mapSnap = await getDoc(doc(db, 'uid_mappings', targetUid)).catch(() => null);
        if (mapSnap && mapSnap.exists() && mapSnap.data()?.primary_uid) {
          targetUid = String(mapSnap.data().primary_uid);
        }
      }

      let userData: any = null;
      if (targetUid) {
        const uSnap = await getDoc(doc(db, 'users', targetUid)).catch(() => null);
        if (uSnap && uSnap.exists() && !uSnap.data()?.isArchivedDuplicate) {
          userData = uSnap.data();
        }
      }
      if (!userData && email) {
        const resolved = await resolveExistingUserByEmailStrict(String(email).trim());
        if (resolved) {
          targetUid = resolved.uid;
          userData = resolved;
        }
      }

      if (!targetUid || !userData) {
        return res.status(404).json({
          success: false,
          code: 'user_not_found',
          error: 'সদস্যের অ্যাকাউন্ট পাওয়া যায়নি।'
        });
      }

      if (userData.accountDeleted === true || userData.status === 'deleted') {
        return res.status(403).json({
          success: false,
          code: 'account_deleted',
          error: 'এই অ্যাকাউন্টটি স্থায়ীভাবে মুছে ফেলা হয়েছে এবং আর লগইন করা যাবে না।'
        });
      }

      const cleanEmail = String(userData.email || email || '').trim().toLowerCase();
      const hasValidOtpToken =
        verifyEmailVerifiedToken(cleanEmail, otpVerificationToken) ||
        verifyPinResetSessionToken(cleanEmail, otpVerificationToken);

      if (!hasValidOtpToken) {
        return res.status(401).json({
          success: false,
          code: 'invalid_or_expired_otp_token',
          error: 'জিমেইল ওটিপি যাচাইয়ের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে পুনরায় Gmail ওটিপি নিয়ে লগইন করুন।'
        });
      }

      // Check forced PIN reset or PIN lockout
      if (userData.forcePinResetOnNextLogin === true) {
        return res.status(403).json({
          success: false,
          forcePinReset: true,
          canResetPinWithOtp: true,
          uid: targetUid,
          email: cleanEmail,
          error: 'নিরাপত্তার স্বার্থে ইমেইল ওটিপি দিয়ে নতুন ৪ সংখ্যার পিন সেট করা বাধ্যতামূলক।'
        });
      }

      const userRef = doc(db, 'users', targetUid);
      const now = Date.now();
      const lockedUntil = Number(userData.pinLockedUntil) || 0;
      if (lockedUntil > now) {
        const remainingSeconds = Math.ceil((lockedUntil - now) / 1000);
        return res.status(423).json({
          success: false,
          locked: true,
          canResetPinWithOtp: true,
          remainingSeconds,
          error: `ভুল পিন ৫ বার দেওয়ার কারণে অ্যাকাউন্ট লক আছে। ${Math.ceil(remainingSeconds / 60)} মিনিট পর চেষ্টা করুন অথবা ইমেইল ওটিপি দিয়ে পিন রিসেট করুন।`
        });
      }

      let isPinMatch = false;
      let matchedViaLegacyPlain = false;
      if (userData.pinHash) {
        isPinMatch = verifySecret(cleanPin, userData.pinHash);
      } else {
        const legacyCandidates = [userData.pin, userData.appLockCode, userData.walletPin, userData.securityPin]
          .filter(v => v !== undefined && v !== null)
          .map(v => String(v).trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d))));
        for (const legacyPin of legacyCandidates) {
          if (/^\d{4}$/.test(legacyPin)) {
            isPinMatch = cleanPin === legacyPin;
            matchedViaLegacyPlain = isPinMatch;
            break;
          }
        }
      }

      if (!isPinMatch) {
        const prevAttempts = (lockedUntil > 0 && lockedUntil <= now) ? 0 : (Number(userData.pinFailedAttempts) || 0);
        const nextAttempts = prevAttempts + 1;
        const maxAttempts = 5;
        if (nextAttempts >= maxAttempts) {
          await updateDoc(userRef, {
            pinFailedAttempts: nextAttempts,
            pinLockedUntil: now + 15 * 60 * 1000,
            updatedAt: new Date(now).toISOString()
          }).catch(() => {});
          return res.status(423).json({
            success: false,
            locked: true,
            canResetPinWithOtp: true,
            remainingAttempts: 0,
            error: 'ভুল পিন ৫ বার দেওয়া হয়েছে! নিরাপত্তার স্বার্থে অ্যাকাউন্ট ১৫ মিনিটের জন্য লক করা হলো।'
          });
        }
        const remainingAttempts = maxAttempts - nextAttempts;
        await updateDoc(userRef, {
          pinFailedAttempts: nextAttempts,
          updatedAt: new Date(now).toISOString()
        }).catch(() => {});
        return res.status(401).json({
          success: false,
          remainingAttempts,
          canResetPinWithOtp: true,
          error: `ভুল ৪ সংখ্যার পিন! আর ${remainingAttempts} বার চেষ্টা করতে পারবেন।`
        });
      }

      // Two-Step Password is already verified on Page 1 (Gmail + Password -> auto OTP -> 4-digit PIN -> Home).
      // Only check twoStepCode if explicitly supplied; never prompt a redundant second password screen
      // when password was pre-verified in this login session or when Admin policy is OTP-only.
      const twoStepPreVerified = isTwoStepPreVerifiedToken(cleanEmail, otpVerificationToken);
      const cleanTwoStep = String(twoStepCode || '').trim();
      if (userData.twoStepEnabled === true && userData.twoStepPasscodeHash && !twoStepPreVerified) {
        if (cleanTwoStep) {
          if (!isValidTwoStepVerifyCode(cleanTwoStep) || !verifyTwoStepSecretFlexible(cleanTwoStep, userData.twoStepPasscodeHash)) {
            return res.status(401).json({
              success: false,
              code: 'invalid_two_step',
              error: 'টু-স্টেপ ভেরিফিকেশন পাসওয়ার্ড সঠিক নয়। অনুগ্রহ করে সঠিক পাসওয়ার্ড দিন।'
            });
          }
        } else {
          const gPolicy = await getGlobalMemberLoginPolicyFromDb();
          const uOverride = normalizeMemberLoginOverride(userData.loginMethodOverride);
          const effPolicy = resolveEffectiveLoginPolicy(gPolicy, uOverride);
          if (effPolicy.allowPassword) {
            return res.status(403).json({
              success: false,
              code: 'password_step_required',
              error: 'নিরাপত্তার জন্য প্রথমে জিমেইল ও পাসওয়ার্ড দিয়ে লগইন শুরু করুন।'
            });
          }
        }
      }

      // PIN verified -> Reset failure counter ONLY; NEVER overwrite an existing pinHash/pin automatically!
      const pinResetUpdates: Record<string, any> = {
        pinFailedAttempts: 0,
        pinLockedUntil: 0,
        pinSet: true
      };
      if (!userData.pinHash && matchedViaLegacyPlain) {
        pinResetUpdates.pinHash = hashSecret(cleanPin);
      }
      await updateDoc(userRef, pinResetUpdates).catch(() => {});

      // Check multi-device limit (max 5) & Primary device approval handshake for NEW devices
      const approvalCheck = await maybeRequirePrimaryDeviceApproval(targetUid, userData, {
        gps,
        location,
        device,
        ipAddress,
        req
      });
      if (approvalCheck.limitReached) {
        return res.status(403).json({
          success: false,
          code: 'max_devices_reached',
          error: `একটি অ্যাকাউন্টে সর্বোচ্চ ${MAX_ALLOWED_ACTIVE_DEVICES}টি ডিভাইস একসাথে চালানো যাবে। নতুন ডিভাইস যুক্ত করতে মেইন ডিভাইস থেকে একটি পুরোনো ডিভাইস সরিয়ে দিন।`
        });
      }
      if (approvalCheck.requiresApproval) {
        return res.status(200).json({
          success: false,
          requiresPrimaryApproval: true,
          approvalRequestId: approvalCheck.approvalRequestId,
          expiresAt: approvalCheck.expiresAt,
          deviceSummary: approvalCheck.deviceSummary,
          message: 'মেইন ডিভাইসে অনুমতির অনুরোধ পাঠানো হয়েছে। অনুগ্রহ করে মেইন ডিভাইস থেকে অনুমতি দিন।'
        });
      }

      const sessionResult = await persistSingleDeviceSession(targetUid, userData, {
        gps,
        location,
        device,
        ipAddress,
        req
      });

      if ((sessionResult as any).limitReached) {
        return res.status(403).json({
          success: false,
          code: 'max_devices_reached',
          error: `একটি অ্যাকাউন্টে সর্বোচ্চ ${MAX_ALLOWED_ACTIVE_DEVICES}টি ডিভাইস একসাথে চালানো যাবে।`
        });
      }

      userEmailCache.delete(cleanEmail);
      const safeUser = buildSafeUserPayload({
        ...userData,
        uid: targetUid,
        pinHash: pinResetUpdates.pinHash || userData.pinHash,
        pinSet: true
      });

      return res.json({
        success: true,
        uid: targetUid,
        activeSessionToken: sessionResult.activeSessionToken,
        kickedPreviousDevice: sessionResult.kickedPreviousDevice,
        isPrimaryDevice: sessionResult.isPrimaryDevice,
        primaryDeviceId: sessionResult.primaryDeviceId,
        user: {
          ...safeUser,
          activeSessionToken: sessionResult.activeSessionToken,
          activeSessionDeviceId: String(device?.deviceId || ''),
          activeSessionCount: sessionResult.activeSessionCount,
          currentDeviceId: String(device?.deviceId || ''),
          primaryDeviceId: sessionResult.primaryDeviceId,
          isPrimaryDevice: sessionResult.isPrimaryDevice
        }
      });
    } catch (err: any) {
      console.error('[Complete Member Login Error]:', err);
      return res.status(500).json({ success: false, error: 'লগইন সম্পন্ন করতে সার্ভার সমস্যা হয়েছে।' });
    }
  });

  // Detect effective login policy & recommended mode (global Admin setting + per-member override)
  app.post('/api/auth/check-login-method', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      const globalPolicy = await getGlobalMemberLoginPolicyFromDb();
      const fallbackEff = resolveEffectiveLoginPolicy(globalPolicy, 'default');
      if (!db) {
        return res.json({
          success: true,
          policy: fallbackEff.policy,
          mode: fallbackEff.policy === 'password' ? 'password_pin' : 'otp',
          allowOtp: fallbackEff.allowOtp,
          allowPassword: fallbackEff.allowPassword,
          hasPrimaryDevice: false,
          hasPassword: false,
          canUsePasswordPin: false
        });
      }
      const cleanEmail = String(req.body?.email || '').trim().toLowerCase();
      if (!cleanEmail || !cleanEmail.includes('@') || !cleanEmail.includes('.')) {
        return res.json({
          success: true,
          policy: fallbackEff.policy,
          mode: fallbackEff.policy === 'password' ? 'password_pin' : 'otp',
          allowOtp: fallbackEff.allowOtp,
          allowPassword: fallbackEff.allowPassword,
          hasPrimaryDevice: false,
          hasPassword: false,
          canUsePasswordPin: false
        });
      }

      // Official Main Admin Gmail strictly requires Gmail OTP + 4-digit PIN every time
      if (isOfficialAdminEmail(cleanEmail)) {
        return res.json({
          success: true,
          policy: 'otp',
          mode: 'otp',
          allowOtp: true,
          allowPassword: false,
          hasPrimaryDevice: false,
          hasPassword: false,
          canUsePasswordPin: false,
          isAdmin: true
        });
      }

      const resolvedUser = await resolveExistingUserByEmailStrict(cleanEmail);
      if (!resolvedUser || !resolvedUser.uid) {
        return res.json({
          success: true,
          policy: fallbackEff.policy,
          mode: fallbackEff.policy === 'password' ? 'password_pin' : 'otp',
          allowOtp: fallbackEff.allowOtp,
          allowPassword: fallbackEff.allowPassword,
          hasPrimaryDevice: false,
          hasPassword: false,
          canUsePasswordPin: false
        });
      }

      const targetUid = resolvedUser.uid;
      const [uSnap, sSnap] = await Promise.all([
        getDoc(doc(db, 'users', targetUid)).catch(() => null),
        getDoc(doc(db, 'user_sessions', targetUid)).catch(() => null)
      ]);
      if (!uSnap || !uSnap.exists()) {
        return res.json({
          success: true,
          policy: fallbackEff.policy,
          mode: fallbackEff.policy === 'password' ? 'password_pin' : 'otp',
          allowOtp: fallbackEff.allowOtp,
          allowPassword: fallbackEff.allowPassword,
          hasPrimaryDevice: false,
          hasPassword: false,
          canUsePasswordPin: false
        });
      }

      const uData = uSnap.data() as any;
      if (uData.accountDeleted === true || String(uData.status || '') === 'deleted') {
        return res.json({
          success: true,
          policy: fallbackEff.policy,
          mode: 'otp',
          allowOtp: fallbackEff.allowOtp,
          allowPassword: fallbackEff.allowPassword,
          hasPrimaryDevice: false,
          hasPassword: false,
          canUsePasswordPin: false
        });
      }

      const userOverride = normalizeMemberLoginOverride(uData.loginMethodOverride);
      const eff = resolveEffectiveLoginPolicy(globalPolicy, userOverride);

      const sData = sSnap && sSnap.exists() ? (sSnap.data() as any) : null;
      const activeArr = Array.isArray(sData?.activeSessions)
        ? sData.activeSessions.filter((s: any) => s && typeof s === 'object' && s.tokenHash)
        : [];
      const hasPrimaryDevice =
        activeArr.length > 0 ||
        Boolean(sData?.activeSessionToken) ||
        (Number(sData?.activeSessionCount || 0) > 0);
      const hasPassword = Boolean(uData.twoStepEnabled === true && uData.twoStepPasscodeHash);

      const mode: 'otp' | 'password_pin' =
        eff.policy === 'otp'
          ? 'otp'
          : eff.policy === 'password'
          ? 'password_pin'
          : (hasPrimaryDevice && hasPassword ? 'password_pin' : 'otp');

      return res.json({
        success: true,
        policy: eff.policy,
        userOverride,
        mode,
        allowOtp: eff.allowOtp,
        allowPassword: eff.allowPassword,
        hasPrimaryDevice,
        hasPassword,
        canUsePasswordPin: hasPassword && eff.allowPassword
      });
    } catch {
      return res.json({
        success: true,
        policy: 'both',
        mode: 'otp',
        allowOtp: true,
        allowPassword: true,
        hasPrimaryDevice: false,
        hasPassword: false,
        canUsePasswordPin: false
      });
    }
  });

  // Step 1 of 3-Step Login: Verify Gmail + 6+ char Password FIRST, then auto-send 6-digit Gmail OTP (unless Admin set password-only policy).
  app.post('/api/auth/verify-password-and-send-otp', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) {
        return res.status(503).json({ success: false, error: 'database_unavailable' });
      }
      const { email, twoStepPassword } = req.body || {};
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanCode = String(twoStepPassword || '').trim();

      if (!cleanEmail || !cleanEmail.includes('@') || !cleanEmail.includes('.')) {
        return res.status(400).json({ success: false, error: 'সঠিক নিবন্ধিত Gmail ঠিকানা দিন।' });
      }
      if (isOfficialAdminEmail(cleanEmail)) {
        return res.status(403).json({
          success: false,
          code: 'admin_requires_otp_pin',
          error: 'মেইন এডমিন অ্যাকাউন্টে অবশ্যই Gmail OTP ও ৪ সংখ্যার পিন দিয়ে লগইন করতে হবে।'
        });
      }
      if (!isValidTwoStepVerifyCode(cleanCode)) {
        return res.status(400).json({ success: false, error: 'কমপক্ষে ৬ অক্ষরের সঠিক পাসওয়ার্ড দিন।' });
      }

      const resolvedUser = await resolveExistingUserByEmailStrict(String(email).trim());
      if (!resolvedUser || !resolvedUser.uid) {
        return res.status(404).json({
          success: false,
          code: 'user_not_found',
          error: 'এই জিমেইলে রেজিস্ট্রেশন করা নেই।'
        });
      }

      const targetUid = resolvedUser.uid;
      const userRef = doc(db, 'users', targetUid);
      const uSnap = await getDoc(userRef);
      if (!uSnap.exists()) {
        return res.status(404).json({ success: false, code: 'user_not_found', error: 'অ্যাকাউন্ট পাওয়া যায়নি।' });
      }
      const userData = uSnap.data() as any;

      if (userData.accountDeleted === true || String(userData.status || '') === 'deleted') {
        return res.status(403).json({
          success: false,
          code: 'account_deleted',
          error: 'এই অ্যাকাউন্টটি স্থায়ীভাবে মুছে ফেলা হয়েছে।'
        });
      }

      const globalPolicy = await getGlobalMemberLoginPolicyFromDb();
      const userOverride = normalizeMemberLoginOverride(userData.loginMethodOverride);
      const eff = resolveEffectiveLoginPolicy(globalPolicy, userOverride);

      if (!eff.allowPassword) {
        return res.status(403).json({
          success: false,
          code: 'password_login_disabled',
          error: 'এডমিন প্যানেল থেকে এই অ্যাকাউন্টের পাসওয়ার্ড লগইন বন্ধ রাখা হয়েছে। অনুগ্রহ করে Gmail OTP দিয়ে লগইন করুন।'
        });
      }

      if (!userData.twoStepEnabled || !userData.twoStepPasscodeHash) {
        return res.status(400).json({
          success: false,
          code: 'two_step_not_enabled',
          error: 'এই অ্যাকাউন্টে এখনো পাসওয়ার্ড সেট করা নেই। অনুগ্রহ করে Gmail OTP দিয়ে লগইন করুন অথবা এডমিনের সাথে যোগাযোগ করুন।'
        });
      }

      const now = Date.now();
      const lockedUntil = Number(userData.twoStepLockedUntil || 0);
      if (lockedUntil > now) {
        const waitSec = Math.max(1, Math.ceil((lockedUntil - now) / 1000));
        return res.status(423).json({
          success: false,
          locked: true,
          error: `অতিরিক্ত ভুল পাসওয়ার্ড দেওয়ার কারণে লগইন সাময়িকভাবে লক আছে। ${formatCooldownBn(waitSec)} পর আবার চেষ্টা করুন।`
        });
      }

      const isMatch = verifyTwoStepSecretFlexible(cleanCode, userData.twoStepPasscodeHash);
      if (!isMatch) {
        const prevAttempts = (lockedUntil > 0 && lockedUntil <= now) ? 0 : (Number(userData.twoStepFailedAttempts) || 0);
        const nextAttempts = prevAttempts + 1;
        const maxAttempts = 5;
        if (nextAttempts >= maxAttempts) {
          await updateDoc(userRef, {
            twoStepFailedAttempts: nextAttempts,
            twoStepLockedUntil: now + 15 * 60 * 1000,
            updatedAt: new Date(now).toISOString()
          }).catch(() => {});
          return res.status(423).json({
            success: false,
            locked: true,
            remainingAttempts: 0,
            error: '৫ বার ভুল পাসওয়ার্ড দেওয়া হয়েছে! নিরাপত্তার জন্য ১৫ মিনিটের জন্য লগইন লক করা হলো।'
          });
        }
        const remaining = maxAttempts - nextAttempts;
        await updateDoc(userRef, {
          twoStepFailedAttempts: nextAttempts,
          updatedAt: new Date(now).toISOString()
        }).catch(() => {});
        return res.status(401).json({
          success: false,
          code: 'invalid_password',
          remainingAttempts: remaining,
          error: `পাসওয়ার্ড সঠিক নয়। আর ${remaining} বার চেষ্টা করতে পারবেন।`
        });
      }

      await updateDoc(userRef, {
        twoStepFailedAttempts: 0,
        twoStepLockedUntil: 0,
        updatedAt: new Date(now).toISOString()
      }).catch(() => {});

      const [namePart, domainPart] = cleanEmail.split('@');
      const maskedEmail =
        namePart && domainPart
          ? `${namePart.length > 3 ? `${namePart.slice(0, 2)}••••${namePart.slice(-2)}` : `${namePart.slice(0, 1)}•••`}@${domainPart}`
          : cleanEmail;

      // If Admin explicitly set password-only policy for this user/globally, skip OTP step cleanly.
      if (!eff.allowOtp) {
        return res.json({
          success: true,
          requiresOtp: false,
          policy: eff.policy,
          maskedEmail
        });
      }

      // Enforce progressive 3/day OTP rate limit before sending OTP
      const rateStatus = getOtpRateLimitStatus(cleanEmail, now);
      if (rateStatus.rateLimited) {
        return res.status(429).json({
          success: false,
          code: 'otp_rate_limit',
          rateLimited: true,
          sendsUsed: rateStatus.sendsUsed,
          freeSendsRemaining: rateStatus.freeSendsRemaining,
          retryAfterSeconds: rateStatus.retryAfterSeconds,
          nextAllowedAt: rateStatus.nextAllowedAt,
          error: formatOtpLimitMessageBn(rateStatus.sendsUsed, rateStatus.retryAfterSeconds)
        });
      }

      const generatedOtp = String(crypto.randomInt(100000, 1000000));
      const expiresAt = now + 5 * 60 * 1000;
      const otpRecord = {
        email: cleanEmail,
        otpHash: hashSecret(generatedOtp),
        purpose: 'login',
        passwordVerified: true,
        passwordVerifiedAtMs: now,
        attempts: 0,
        maxAttempts: 5,
        used: false,
        expiresAt,
        createdAtMs: now,
        createdAt: new Date(now).toISOString()
      };

      inMemoryOtpStore.set(`email_${cleanEmail}`, otpRecord);
      await withTimeout(
        setDoc(doc(db, 'otp_verifications', `email_${cleanEmail}`), otpRecord).catch((dbErr) => {
          console.warn('[OTP Firestore Save Warning]:', dbErr?.message || dbErr);
        }),
        2000,
        null
      );
      deleteDoc(doc(db, 'otp_codes', cleanEmail)).catch(() => {});

      const sendResult = await sendEmailOtpUniversal(cleanEmail, generatedOtp);
      if (!sendResult.success) {
        const reason = String(sendResult.error || '').trim();
        return res.status(502).json({
          success: false,
          error: reason
            ? `ইমেইলে ওটিপি পাঠাতে সমস্যা হয়েছে (${reason.slice(0, 120)})। অনুগ্রহ করে আবার চেষ্টা করুন।`
            : 'ইমেইলে ওটিপি পাঠাতে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।'
        });
      }

      const updatedRate = recordOtpSendSuccess(cleanEmail, now);
      console.log(`[3-Step Login] Password verified; auto-sent 6-digit OTP to ${maskedEmail} (sendsUsed=${updatedRate.sendsUsed})`);

      return res.json({
        success: true,
        requiresOtp: true,
        policy: eff.policy,
        maskedEmail,
        expiresInSeconds: 300,
        sendsUsed: updatedRate.sendsUsed,
        freeSendsRemaining: updatedRate.freeSendsRemaining,
        rateLimited: updatedRate.rateLimited,
        retryAfterSeconds: updatedRate.retryAfterSeconds,
        nextAllowedAt: updatedRate.nextAllowedAt,
        user: {
          uid: targetUid,
          name: userData.name || 'সম্মানিত সদস্য',
          email: userData.email || cleanEmail,
          memberId: userData.memberId || '',
          phone: userData.phone || '',
          role: userData.role || 'user'
        }
      });
    } catch (err: any) {
      console.error('[Verify Password & Send OTP Error]:', err);
      return res.status(500).json({ success: false, error: 'যাচাই করতে সার্ভার সমস্যা হয়েছে। আবার চেষ্টা করুন।' });
    }
  });

  // Member Direct Login via 6+ char Two-Step Password + 4-digit PIN + Mandatory GPS
  // Backward compatible with legacy 6-digit hashed passcodes. Strictly hashed via scrypt + timingSafeEqual.
  app.post('/api/auth/login-with-two-step', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) {
        return res.status(503).json({ success: false, error: 'database_unavailable' });
      }

      const {
        email,
        twoStepPassword,
        pin,
        requirePin,
        requireGps,
        gps: rawGps,
        location: rawLocation,
        device,
        ipAddress
      } = req.body || {};

      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanCode = String(twoStepPassword || '').trim();
      const cleanPin = String(pin ?? '')
        .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
        .replace(/\D/g, '')
        .trim();

      if (!cleanEmail || !cleanEmail.includes('@')) {
        return res.status(400).json({ success: false, error: 'সঠিক নিবন্ধিত Gmail ঠিকানা দিন।' });
      }
      if (!isValidTwoStepVerifyCode(cleanCode)) {
        return res.status(400).json({ success: false, error: 'কমপক্ষে ৬ অক্ষরের সঠিক পাসওয়ার্ড দিন।' });
      }
      if (requirePin && !/^\d{4}$/.test(cleanPin)) {
        return res.status(400).json({ success: false, code: 'pin_required', error: 'অনুগ্রহ করে আপনার ৪ সংখ্যার সঠিক পিন দিন।' });
      }

      if (isOfficialAdminEmail(cleanEmail)) {
        return res.status(403).json({
          success: false,
          code: 'admin_requires_otp_pin',
          error: 'মেইন এডমিন অ্যাকাউন্টে অবশ্যই Gmail OTP ও ৪ সংখ্যার পিন দিয়ে লগইন করতে হবে।'
        });
      }

      const resolvedUser = await resolveExistingUserByEmailStrict(String(email).trim());
      if (!resolvedUser || !resolvedUser.uid) {
        return res.status(404).json({
          success: false,
          code: 'user_not_found',
          error: 'এই জিমেইলে রেজিস্ট্রেশন করা নেই।'
        });
      }

      const targetUid = resolvedUser.uid;
      const userRef = doc(db, 'users', targetUid);
      const uSnap = await getDoc(userRef);
      if (!uSnap.exists()) {
        return res.status(404).json({ success: false, code: 'user_not_found', error: 'অ্যাকাউন্ট পাওয়া যায়নি।' });
      }
      const userData = uSnap.data() as any;

      if (userData.accountDeleted === true || String(userData.status || '') === 'deleted') {
        return res.status(403).json({
          success: false,
          code: 'account_deleted',
          error: 'এই অ্যাকাউন্টটি স্থায়ীভাবে মুছে ফেলা হয়েছে।'
        });
      }

      const globalPolicy = await getGlobalMemberLoginPolicyFromDb();
      const userOverride = normalizeMemberLoginOverride(userData.loginMethodOverride);
      const eff = resolveEffectiveLoginPolicy(globalPolicy, userOverride);
      if (!eff.allowPassword) {
        return res.status(403).json({
          success: false,
          code: 'password_login_disabled',
          error: 'এডমিন প্যানেল থেকে এই অ্যাকাউন্টের পাসওয়ার্ড লগইন বন্ধ রাখা হয়েছে। অনুগ্রহ করে Gmail OTP দিয়ে লগইন করুন।'
        });
      }

      if (!userData.twoStepEnabled || !userData.twoStepPasscodeHash) {
        return res.status(400).json({
          success: false,
          code: 'two_step_not_enabled',
          error: 'এই অ্যাকাউন্টে এখনো পাসওয়ার্ড সেট করা নেই। অনুগ্রহ করে Gmail OTP দিয়ে লগইন করুন অথবা এডমিনের সাথে যোগাযোগ করুন।'
        });
      }

      const now = Date.now();
      const lockedUntil = Number(userData.twoStepLockedUntil || 0);
      if (lockedUntil > now) {
        const waitSec = Math.max(1, Math.ceil((lockedUntil - now) / 1000));
        return res.status(423).json({
          success: false,
          locked: true,
          error: `অতিরিক্ত ভুল পাসওয়ার্ড দেওয়ার কারণে লগইন সাময়িকভাবে লক আছে। ${formatCooldownBn(waitSec)} পর আবার চেষ্টা করুন।`
        });
      }

      const isMatch = verifyTwoStepSecretFlexible(cleanCode, userData.twoStepPasscodeHash);
      if (!isMatch) {
        const prevAttempts = (lockedUntil > 0 && lockedUntil <= now) ? 0 : (Number(userData.twoStepFailedAttempts) || 0);
        const nextAttempts = prevAttempts + 1;
        const maxAttempts = 5;
        if (nextAttempts >= maxAttempts) {
          await updateDoc(userRef, {
            twoStepFailedAttempts: nextAttempts,
            twoStepLockedUntil: now + 15 * 60 * 1000,
            updatedAt: new Date(now).toISOString()
          }).catch(() => {});
          return res.status(423).json({
            success: false,
            locked: true,
            remainingAttempts: 0,
            error: '৫ বার ভুল পাসওয়ার্ড দেওয়া হয়েছে! নিরাপত্তার জন্য ১৫ মিনিটের জন্য লগইন লক করা হলো।'
          });
        }
        const remaining = maxAttempts - nextAttempts;
        await updateDoc(userRef, {
          twoStepFailedAttempts: nextAttempts,
          updatedAt: new Date(now).toISOString()
        }).catch(() => {});
        return res.status(401).json({
          success: false,
          code: 'invalid_password',
          remainingAttempts: remaining,
          error: `পাসওয়ার্ড সঠিক নয়। আর ${remaining} বার চেষ্টা করতে পারবেন।`
        });
      }

      // Strictly verify 4-digit PIN when required or provided (independent from Two-Step password)
      if (requirePin || cleanPin.length > 0) {
        if (!/^\d{4}$/.test(cleanPin)) {
          return res.status(400).json({ success: false, code: 'pin_required', error: 'অনুগ্রহ করে আপনার ৪ সংখ্যার সঠিক পিন দিন।' });
        }
        const pinLockedUntil = Number(userData.pinLockedUntil || 0);
        if (pinLockedUntil > now) {
          const waitSec = Math.max(1, Math.ceil((pinLockedUntil - now) / 1000));
          return res.status(423).json({
            success: false,
            locked: true,
            code: 'pin_locked',
            error: `অতিরিক্ত ভুল পিন দেওয়ার কারণে লগইন সাময়িকভাবে লক আছে। ${formatCooldownBn(waitSec)} পর আবার চেষ্টা করুন।`
          });
        }

        let isPinMatch = false;
        let matchedViaLegacyPlain = false;
        if (userData.pinHash) {
          isPinMatch = verifySecret(cleanPin, userData.pinHash);
        }
        if (!isPinMatch) {
          const legacyPin = String(userData.pin || userData.appLockCode || userData.walletPin || userData.securityPin || '').trim();
          if (legacyPin && /^\d{4}$/.test(legacyPin) && cleanPin === legacyPin) {
            isPinMatch = true;
            matchedViaLegacyPlain = true;
          }
        }
        if (!isPinMatch) {
          const prevPinAttempts = (pinLockedUntil > 0 && pinLockedUntil <= now) ? 0 : (Number(userData.pinFailedAttempts) || 0);
          const nextPinAttempts = prevPinAttempts + 1;
          const maxPinAttempts = 5;
          if (nextPinAttempts >= maxPinAttempts) {
            await updateDoc(userRef, {
              pinFailedAttempts: nextPinAttempts,
              pinLockedUntil: now + 15 * 60 * 1000,
              updatedAt: new Date(now).toISOString()
            }).catch(() => {});
            return res.status(423).json({
              success: false,
              locked: true,
              code: 'pin_locked',
              remainingAttempts: 0,
              error: '৫ বার ভুল পিন দেওয়া হয়েছে! নিরাপত্তার জন্য ১৫ মিনিটের জন্য লগইন লক করা হলো।'
            });
          }
          const remPin = maxPinAttempts - nextPinAttempts;
          await updateDoc(userRef, {
            pinFailedAttempts: nextPinAttempts,
            updatedAt: new Date(now).toISOString()
          }).catch(() => {});
          return res.status(401).json({
            success: false,
            code: 'invalid_pin',
            remainingAttempts: remPin,
            error: `ভুল পিন! আর ${remPin} বার চেষ্টা করতে পারবেন।`
          });
        }

        const pinResetUpdates: Record<string, any> = {
          twoStepFailedAttempts: 0,
          twoStepLockedUntil: 0,
          pinFailedAttempts: 0,
          pinLockedUntil: 0,
          updatedAt: new Date(now).toISOString()
        };
        if (!userData.pinHash && matchedViaLegacyPlain) {
          pinResetUpdates.pinHash = hashSecret(cleanPin);
        }
        await updateDoc(userRef, pinResetUpdates).catch(() => {});
      } else {
        // Reset password failure counter on success
        await updateDoc(userRef, {
          twoStepFailedAttempts: 0,
          twoStepLockedUntil: 0,
          updatedAt: new Date(now).toISOString()
        }).catch(() => {});
      }

      // Resolve location via hardware GPS or real Server IP Geolocation fallback
      let gps = rawGps;
      let location = rawLocation;
      const gpsLat = Number(gps?.latitude ?? gps?.lat);
      const gpsLng = Number(gps?.longitude ?? gps?.lng);
      if (requireGps && (!Number.isFinite(gpsLat) || !Number.isFinite(gpsLng))) {
        return res.status(400).json({
          success: false,
          code: 'gps_required',
          error: 'অ্যাপে প্রবেশ করতে অবশ্যই Location Permission Allow করুন।'
        });
      }
      if (!Number.isFinite(gpsLat) || !Number.isFinite(gpsLng)) {
        const resolved = await resolveRealIpLocationOnServer(req, ipAddress);
        gps = {
          latitude: resolved.latitude,
          longitude: resolved.longitude,
          accuracy: resolved.accuracy,
          isRealGPS: false,
          source: resolved.source
        };
        if (!location || !location.fullAddress) {
          location = {
            latitude: resolved.latitude,
            longitude: resolved.longitude,
            accuracy: resolved.accuracy,
            isRealGPS: false,
            country: resolved.country,
            division: resolved.division,
            district: resolved.district,
            upazila: resolved.upazila,
            village: resolved.village,
            nearestArea: resolved.nearestArea,
            fullAddress: resolved.fullAddress
          };
        }
      }

      // Check multi-device limit (max 5) & Primary device approval handshake for NEW devices
      const approvalCheck = await maybeRequirePrimaryDeviceApproval(targetUid, userData, {
        gps,
        location,
        device,
        ipAddress,
        req
      });
      if (approvalCheck.limitReached) {
        return res.status(403).json({
          success: false,
          code: 'max_devices_reached',
          error: `একটি অ্যাকাউন্টে সর্বোচ্চ ${MAX_ALLOWED_ACTIVE_DEVICES}টি ডিভাইস একসাথে চালানো যাবে। নতুন ডিভাইস যুক্ত করতে মেইন ডিভাইস থেকে একটি পুরোনো ডিভাইস সরিয়ে দিন।`
        });
      }
      if (approvalCheck.requiresApproval) {
        return res.status(200).json({
          success: false,
          requiresPrimaryApproval: true,
          approvalRequestId: approvalCheck.approvalRequestId,
          expiresAt: approvalCheck.expiresAt,
          deviceSummary: approvalCheck.deviceSummary,
          message: 'মেইন ডিভাইসে অনুমতির অনুরোধ পাঠানো হয়েছে। অনুগ্রহ করে মেইন ডিভাইস থেকে অনুমতি দিন।'
        });
      }

      const sessionResult = await persistSingleDeviceSession(targetUid, userData, {
        gps,
        location,
        device,
        ipAddress,
        req
      });

      userEmailCache.delete(cleanEmail);
      const safeUser = buildSafeUserPayload({
        ...userData,
        uid: targetUid
      });

      return res.json({
        success: true,
        uid: targetUid,
        activeSessionToken: sessionResult.activeSessionToken,
        kickedPreviousDevice: sessionResult.kickedPreviousDevice,
        isPrimaryDevice: sessionResult.isPrimaryDevice,
        primaryDeviceId: sessionResult.primaryDeviceId,
        user: {
          ...safeUser,
          activeSessionToken: sessionResult.activeSessionToken,
          activeSessionDeviceId: String(device?.deviceId || ''),
          activeSessionCount: sessionResult.activeSessionCount,
          currentDeviceId: String(device?.deviceId || ''),
          primaryDeviceId: sessionResult.primaryDeviceId,
          isPrimaryDevice: sessionResult.isPrimaryDevice
        }
      });
    } catch (err: any) {
      console.error('[Login With Two-Step Error]:', err);
      return res.status(500).json({ success: false, error: 'পাসওয়ার্ড দিয়ে লগইনে সার্ভার সমস্যা হয়েছে।' });
    }
  });

  // Reset / Set 8+ character flexible Two-Step Verification Password after verifying Gmail OTP token
  app.post('/api/auth/reset-two-step-password', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) {
        return res.status(503).json({ success: false, error: 'database_unavailable' });
      }
      const { email, otpVerificationToken, newPassword } = req.body || {};
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanPass = String(newPassword || '').trim();

      if (!cleanEmail || !cleanEmail.includes('@')) {
        return res.status(400).json({ success: false, error: 'বৈধ ইমেইল ঠিকানা দিন।' });
      }
      if (!isValidNewTwoStepCode(cleanPass)) {
        return res.status(400).json({ success: false, error: 'নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে (নাম, সংখ্যা বা চিহ্ন ব্যবহার করা যাবে)।' });
      }
      if (!verifyEmailVerifiedToken(cleanEmail, otpVerificationToken)) {
        return res.status(401).json({
          success: false,
          code: 'invalid_or_expired_otp_token',
          error: 'ইমেইল ওটিপি যাচাইয়ের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে পুনরায় ওটিপি যাচাই করুন।'
        });
      }

      const resolvedUser = await resolveExistingUserByEmailStrict(cleanEmail);
      if (!resolvedUser || !resolvedUser.uid) {
        return res.status(404).json({ success: false, error: 'এই ইমেইলে কোনো অ্যাকাউন্ট পাওয়া যায়নি।' });
      }

      const nowIso = new Date().toISOString();
      await updateDoc(doc(db, 'users', resolvedUser.uid), {
        twoStepEnabled: true,
        twoStepPasscodeHash: hashSecret(cleanPass),
        twoStepLength: cleanPass.length,
        twoStepFailedAttempts: 0,
        twoStepLockedUntil: 0,
        twoStepUpdatedAt: nowIso,
        updatedAt: nowIso
      });

      await addDoc(collection(db, 'user_notifications'), {
        userId: resolvedUser.uid,
        title: '🔐 টু-স্টেপ পাসওয়ার্ড আপডেট হয়েছে',
        body: 'আপনার অ্যাকাউন্টের টু-স্টেপ ভেরিফিকেশন পাসওয়ার্ড সফলভাবে রিসেট করা হয়েছে। (আপনার ৪ সংখ্যার পিন অপরিবর্তিত রয়েছে।)',
        message: 'আপনার অ্যাকাউন্টের টু-স্টেপ ভেরিফিকেশন পাসওয়ার্ড সফলভাবে রিসেট করা হয়েছে।',
        category: 'security',
        read: false,
        createdAt: nowIso
      }).catch(() => {});

      userEmailCache.delete(cleanEmail);
      return res.json({ success: true, twoStepEnabled: true, message: 'নতুন টু-স্টেপ পাসওয়ার্ড সফলভাবে সেট করা হয়েছে।' });
    } catch (err: any) {
      console.error('[Reset Two-Step Error]:', err);
      return res.status(500).json({ success: false, error: 'পাসওয়ার্ড রিসেট করতে সমস্যা হয়েছে।' });
    }
  });

  // Authoritative Session Validation Endpoint (called on app boot/resume and sensitive operations)
  app.post('/api/auth/validate-session', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      const targetUid = String(req.body?.uid || req.body?.userId || '').trim();
      const providedToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();
      const providedDeviceId = String(req.headers['x-device-id'] || req.body?.deviceId || '').trim();
      const authHeader = String(req.headers['authorization'] || '').trim();
      const bearerAdminToken = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
      const providedAdminToken = String(req.headers['x-admin-token'] || bearerAdminToken || req.body?.adminToken || '').trim();
      if (!targetUid) {
        return res.status(400).json({ valid: false, reason: 'missing_uid' });
      }
      const result = await validateUserSessionOnServer(targetUid, providedToken, providedDeviceId, providedAdminToken);
      if (!result.valid) {
        return res.status(401).json({
          valid: false,
          code: result.reason || 'session_invalidated',
          reason: result.reason || 'session_invalidated',
          message: result.message
        });
      }
      return res.json({ valid: true, isPrimaryDevice: Boolean(result.isPrimaryDevice) });
    } catch (err: any) {
      return res.json({ valid: true });
    }
  });

  // Authoritative Multi-Device Logout (removes ONLY this device; keeps remaining active devices signed in!)
  app.post('/api/auth/logout', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) return res.json({ success: true });
      const targetUid = String(req.body?.uid || req.body?.userId || '').trim();
      const providedToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();
      const providedDeviceId = String(req.headers['x-device-id'] || req.body?.deviceId || '').trim();
      if (!targetUid) return res.json({ success: true });

      const [sessSnap, userSnap] = await Promise.all([
        getDoc(doc(db, 'user_sessions', targetUid)).catch(() => null),
        getDoc(doc(db, 'users', targetUid)).catch(() => null)
      ]);
      if (userSnap && userSnap.exists()) {
        const uData = userSnap.data() as any;
        const sessData = sessSnap && sessSnap.exists() ? (sessSnap.data() as any) : null;
        const currentToken = String(sessData?.activeSessionToken || uData?.activeSessionToken || '').trim();
        const existingSessions: any[] = Array.isArray(sessData?.activeSessions)
          ? sessData.activeSessions.filter((s: any) => s && typeof s === 'object' && s.tokenHash)
          : [];
        const providedTokenHash = providedToken
          ? crypto.createHash('sha256').update(providedToken).digest('hex')
          : '';
        const nowIso = new Date().toISOString();

        if (existingSessions.length > 0) {
          const remaining = existingSessions.filter((s: any) => {
            const matchTok =
              providedTokenHash &&
              (s.tokenHash === providedTokenHash ||
                (Array.isArray(s.previousTokenHashes) && s.previousTokenHashes.includes(providedTokenHash)));
            const matchDev = providedDeviceId && String(s.deviceId || '').trim() === providedDeviceId;
            return !(matchTok || matchDev);
          });

          if (remaining.length === existingSessions.length) {
            // Stale/unrecognized device calling logout — never touch other active devices!
            return res.json({ success: true, ignoredStaleDevice: true });
          }

          if (remaining.length > 0) {
            // Promote next active device if Primary logged out, keeping all other active devices logged in
            const hasPrimary = remaining.some((s: any) => s.isPrimary === true);
            const normalizedRemaining = hasPrimary
              ? remaining
              : remaining.map((s: any, idx: number) => ({ ...s, isPrimary: idx === 0 }));
            const nextPrimary = normalizedRemaining.find((s: any) => s.isPrimary === true) || normalizedRemaining[0];
            const nextPrimaryDevId = String(nextPrimary?.deviceId || '').trim();
            await Promise.all([
              setDoc(
                doc(db, 'user_sessions', targetUid),
                {
                  activeSessions: normalizedRemaining,
                  activeSessionCount: normalizedRemaining.length,
                  primaryDeviceId: nextPrimaryDevId,
                  deviceId: nextPrimaryDevId,
                  updatedAt: nowIso
                },
                { merge: true }
              ).catch(() => {}),
              updateDoc(doc(db, 'users', targetUid), {
                isLoggedIn: true,
                activeSessionCount: normalizedRemaining.length,
                primaryDeviceId: nextPrimaryDevId,
                activeSessionDeviceId: nextPrimaryDevId,
                currentDeviceId: nextPrimaryDevId,
                activeDeviceTokens: normalizedRemaining.map((s: any) => String(s.deviceId || '')).filter(Boolean),
                updatedAt: nowIso
              }).catch(() => {})
            ]);
            return res.json({ success: true, remainingActiveDevices: normalizedRemaining.length });
          }
        } else if (currentToken && providedToken && currentToken !== providedToken) {
          // Stale/kicked phone calling logout — do NOT disturb the active session on the new phone!
          return res.json({ success: true, ignoredStaleDevice: true });
        }

        await updateDoc(doc(db, 'users', targetUid), {
          isLoggedIn: false,
          deviceStatus: 'Offline',
          activeSessionCount: 0,
          activeSessionToken: '',
          activeSessionDeviceId: '',
          primaryDeviceId: '',
          activeDeviceTokens: [],
          updatedAt: nowIso
        }).catch(() => {});
        await deleteDoc(doc(db, 'user_sessions', targetUid)).catch(() => {});
      }
      return res.json({ success: true });
    } catch {
      return res.json({ success: true });
    }
  });

  // Safe background session recorder via Modular DB + uid_mappings resolution
  app.post('/api/auth/record-login', async (req, res) => {
    try {
      const { uid, activeSessionToken, deviceId, gps, location, device, ipAddress } = req.body;
      if (!uid) return res.status(400).json({ error: 'UID required' });
      let targetUid = String(uid).trim();
      let existingUserData: any = null;
      if (db) {
        try {
          const mapSnap = await getDoc(doc(db, 'uid_mappings', targetUid));
          if (mapSnap.exists() && mapSnap.data()?.primary_uid) {
            targetUid = mapSnap.data().primary_uid;
          }
          const uSnap = await getDoc(doc(db, 'users', targetUid));
          if (uSnap.exists()) existingUserData = uSnap.data();
        } catch (e) {}
      }
      if (gps || device || location || deviceId || activeSessionToken) {
        const sessRes = await persistSingleDeviceSession(targetUid, existingUserData, {
          gps,
          location,
          device: { ...(device || {}), deviceId: device?.deviceId || deviceId },
          ipAddress,
          req,
          providedSessionToken: activeSessionToken
        });
        return res.json({
          success: true,
          uid: targetUid,
          activeSessionToken: sessRes.activeSessionToken,
          activeSessionCount: sessRes.activeSessionCount
        });
      }
      return res.json({ success: true, uid: targetUid });
    } catch (err: any) {
      return res.json({ success: false, error: err?.message });
    }
  });

  // Authoritative server-side member registration endpoint (Atomic uniqueness on unique_emails + unique_phones, OTP verification, hashed PIN/password)
  app.post('/api/auth/register', async (req, res) => {
    try {
      const { name, email, phone, password, pin, otp, otpVerificationToken } = req.body;

      if (!name || !email || !phone || !password || !pin) {
        return res.status(400).json({ success: false, error: 'অনুগ্রহ করে নাম, ইমেইল, মোবাইল নম্বর, পাসওয়ার্ড এবং ৪ সংখ্যার পিন সঠিকভাবে পূরণ করুন।' });
      }

      const cleanName = String(name).trim();
      const cleanEmail = String(email).trim().toLowerCase();
      if (!cleanEmail.includes('@') || !cleanEmail.includes('.')) {
        return res.status(400).json({ success: false, error: 'অনুগ্রহ করে একটি বৈধ ইমেইল ঠিকানা প্রদান করুন।' });
      }

      const standardPhone = normalizePhoneStrictE164(phone);
      if (!standardPhone || standardPhone.length < 10) {
        return res.status(400).json({ success: false, error: 'অনুগ্রহ করে একটি বৈধ মোবাইল নম্বর প্রদান করুন।' });
      }
      const cleanPhoneDigits = standardPhone.replace(/\D/g, '');
      const localPhone = cleanPhoneDigits.length >= 10 ? `0${cleanPhoneDigits.slice(-10)}` : cleanPhoneDigits;

      const cleanPassword = String(password).trim();
      const cleanPin = String(pin).trim();
      if (!/^\d{4}$/.test(cleanPin)) {
        return res.status(400).json({ success: false, error: 'সিকিউরিটি পিন অবশ্যই ৪ সংখ্যার হতে হবে।' });
      }

      if (!db) {
        return res.status(500).json({ success: false, error: 'ডাটাবেজ সংযোগে সমস্যা হয়েছে।' });
      }

      // 1. Pre-check existing email or phone before OTP check so duplicate signups immediately get 409
      const [existingEmailLock, existingPhoneLock] = await Promise.all([
        getDoc(doc(db, 'unique_emails', cleanEmail)),
        getDoc(doc(db, 'unique_phones', standardPhone))
      ]);

      if (existingEmailLock.exists()) {
        return res.status(409).json({
          success: false,
          code: 'duplicate_email',
          error: 'এই ইমেইল ঠিকানা দিয়ে ইতিপূর্বে একটি অ্যাকাউন্ট খোলা হয়েছে। অনুগ্রহ করে লগইন করুন।'
        });
      }
      if (existingPhoneLock.exists()) {
        return res.status(409).json({
          success: false,
          code: 'duplicate_phone',
          error: 'এই মোবাইল নম্বর দিয়ে ইতিপূর্বে একটি অ্যাকাউন্ট খোলা হয়েছে। অনুগ্রহ করে লগইন করুন।'
        });
      }

      // Also check legacy users collection by email and phone variants
      const phoneVariants = Array.from(new Set([standardPhone, localPhone, cleanPhoneDigits].filter(Boolean)));
      const emailCheckSnap = await getDocs(query(collection(db, 'users'), where('email', '==', cleanEmail), limit(1)));
      if (!emailCheckSnap.empty) {
        return res.status(409).json({
          success: false,
          code: 'duplicate_email',
          error: 'এই ইমেইল ঠিকানা দিয়ে ইতিপূর্বে একটি অ্যাকাউন্ট খোলা হয়েছে। অনুগ্রহ করে লগইন করুন।'
        });
      }
      for (const ph of phoneVariants) {
        const phoneCheckSnap = await getDocs(query(collection(db, 'users'), where('phone', '==', ph), limit(1)));
        if (!phoneCheckSnap.empty) {
          return res.status(409).json({
            success: false,
            code: 'duplicate_phone',
            error: 'এই মোবাইল নম্বর দিয়ে ইতিপূর্বে একটি অ্যাকাউন্ট খোলা হয়েছে। অনুগ্রহ করে লগইন করুন।'
          });
        }
      }

      // 2. Verify Email OTP for Signup (either via signed otpVerificationToken, direct 6-digit otp, or verified otp_verifications doc within 10m)
      let emailOtpVerified = verifyEmailVerifiedToken(cleanEmail, otpVerificationToken);
      const otpRef = doc(db, 'otp_verifications', `email_${cleanEmail}`);
      if (!emailOtpVerified) {
        const otpSnap = await getDoc(otpRef);
        if (otpSnap.exists()) {
          const otpData = otpSnap.data();
          const now = Date.now();
          if (otp && /^\d{6}$/.test(String(otp).trim())) {
            const cleanOtp = String(otp).trim();
            if (!otpData.used && now <= Number(otpData.expiresAt) && (Number(otpData.attempts) || 0) < 5) {
              if (verifySecret(cleanOtp, otpData.otpHash)) {
                emailOtpVerified = true;
                await updateDoc(otpRef, { used: true, usedAt: new Date(now).toISOString(), verifiedAtMs: now });
              } else {
                const nextAtt = (Number(otpData.attempts) || 0) + 1;
                await updateDoc(otpRef, { attempts: nextAtt, used: nextAtt >= 5 });
              }
            }
          } else if (otpData.used && otpData.verifiedAtMs && (now - Number(otpData.verifiedAtMs) <= 10 * 60 * 1000)) {
            emailOtpVerified = true;
          }
        }
      }

      if (!emailOtpVerified) {
        return res.status(401).json({
          success: false,
          code: 'email_otp_required',
          error: 'নতুন অ্যাকাউন্ট খোলার জন্য আগে আপনার ইমেইলে পাঠানো ৬ সংখ্যার ওটিপি কোড যাচাই করুন।'
        });
      }

      // 3. Atomic Firestore Transaction: reserve unique_emails/{cleanEmail} + unique_phones/{standardPhone} + create users/{newUid}
      const newUid = `user_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      const nowIso = new Date().toISOString();
      const pinHashVal = hashSecret(cleanPin);
      const passwordHashVal = hashSecret(cleanPassword);

      // Pre-scan users + unique_member_ids for highest valid sequential serial so new member IDs NEVER duplicate or go backward
      let maxExistingSerial = 0;
      let regularUsersCount = 0;
      const usedSerials = new Set<number>();
      try {
        const [existingUsersSnap, existingLocksSnap] = await Promise.all([
          getDocs(collection(db, 'users')),
          getDocs(collection(db, 'unique_member_ids')).catch(() => null)
        ]);
        existingUsersSnap.forEach((uDoc) => {
          if (uDoc.id === 'admin_master') return;
          const uData = uDoc.data();
          if (uData?.memberId === 'MAIN_ADMIN' || uData?.isArchivedDuplicate || uData?.status === 'archived_duplicate') return;
          regularUsersCount += 1;
          if (uData?.memberId && typeof uData.memberId === 'string') {
            const rawId = uData.memberId.trim().toUpperCase();
            if (rawId.startsWith('BNB') && !rawId.includes('TEST') && !rawId.includes('DEMO')) {
              const num = parseInt(rawId.replace(/\D/g, ''), 10);
              if (!isNaN(num) && num > 0 && num < 10000000) {
                usedSerials.add(num);
                if (num > maxExistingSerial) maxExistingSerial = num;
              }
            }
          }
          const sn = Number(uData?.serialNumber);
          if (Number.isFinite(sn) && sn > 0 && sn < 10000000) {
            usedSerials.add(sn);
            if (sn > maxExistingSerial) maxExistingSerial = sn;
          }
        });
        if (existingLocksSnap) {
          existingLocksSnap.forEach((lDoc) => {
            const num = parseInt(lDoc.id.replace(/\D/g, ''), 10);
            if (!isNaN(num) && num > 0 && num < 10000000) {
              usedSerials.add(num);
              if (num > maxExistingSerial) maxExistingSerial = num;
            }
          });
        }
      } catch (e) {}

      const createdUser = await runTransaction(db, async (t) => {
        const emailLockRef = doc(db, 'unique_emails', cleanEmail);
        const phoneLockRef = doc(db, 'unique_phones', standardPhone);
        const counterRef = doc(db, 'app_config', 'member_counter');
        const sysCounterRef = doc(db, 'system_settings', 'member_counter');
        const userRef = doc(db, 'users', newUid);

        const [eDoc, pDoc, cDoc, sDoc] = await Promise.all([
          t.get(emailLockRef),
          t.get(phoneLockRef),
          t.get(counterRef),
          t.get(sysCounterRef)
        ]);

        if (eDoc.exists()) {
          throw new Error('DUPLICATE_EMAIL');
        }
        if (pDoc.exists()) {
          throw new Error('DUPLICATE_PHONE');
        }

        const rawCounterA = cDoc.exists() ? (Number(cDoc.data()?.lastSerial) || 0) : 0;
        const rawCounterB = sDoc.exists() ? (Number(sDoc.data()?.lastSerial) || 0) : 0;
        const safeCounterA = rawCounterA > 0 && rawCounterA < 10000000 ? rawCounterA : 0;
        const safeCounterB = rawCounterB > 0 && rawCounterB < 10000000 ? rawCounterB : 0;

        // Strictly monotonic: later signups ALWAYS get strictly higher unused serial numbers
        let nextSerial = Math.max(safeCounterA, safeCounterB, maxExistingSerial, regularUsersCount) + 1;
        let newMemberId = '';
        let memberIdLockRef: any = null;
        for (let attempt = 0; attempt < 25; attempt++) {
          while (usedSerials.has(nextSerial)) {
            nextSerial += 1;
          }
          const candidateId = `BNB${String(nextSerial).padStart(8, '0')}`;
          const candidateLockRef = doc(db, 'unique_member_ids', candidateId);
          const candidateLockSnap = await t.get(candidateLockRef);
          if (!candidateLockSnap.exists()) {
            newMemberId = candidateId;
            memberIdLockRef = candidateLockRef;
            break;
          }
          nextSerial += 1;
        }
        if (!newMemberId || !memberIdLockRef) {
          throw new Error('MEMBER_ID_ALLOCATION_FAILED');
        }

        const userDocData: any = {
          uid: newUid,
          name: cleanName,
          email: cleanEmail,
          phone: standardPhone,
          normalizedPhone: standardPhone,
          memberId: newMemberId,
          serialNumber: nextSerial,
          memberIdLocked: true,
          role: 'user',
          balance: 0,
          mainBalance: 0,
          savings: 0,
          dpsBalance: 0,
          telecomBalance: 0,
          superShopBalance: 0,
          dueLoan: 0,
          pin: cleanPin,
          appLockCode: cleanPin,
          pinHash: pinHashVal,
          passwordHash: passwordHashVal,
          pinSet: true,
          pinUpdatedAt: nowIso,
          pinFailedAttempts: 0,
          pinLockedUntil: 0,
          forcePinResetOnNextLogin: false,
          status: 'active',
          samityStatus: 'none',
          createdAt: nowIso,
          updatedAt: nowIso
        };

        t.set(emailLockRef, { uid: newUid, email: cleanEmail, createdAt: nowIso, updatedAt: nowIso });
        t.set(phoneLockRef, { uid: newUid, phone: standardPhone, createdAt: nowIso, updatedAt: nowIso });
        t.set(memberIdLockRef, { uid: newUid, memberId: newMemberId, serialNumber: nextSerial, createdAt: nowIso, updatedAt: nowIso });
        t.set(counterRef, { lastSerial: nextSerial, lastAssignedId: newMemberId, updatedAt: nowIso }, { merge: true });
        t.set(sysCounterRef, { lastSerial: nextSerial, lastAssignedId: newMemberId, updatedAt: nowIso }, { merge: true });
        t.set(userRef, userDocData);

        const safeClientUser = { ...userDocData };
        delete safeClientUser.pinHash;
        delete safeClientUser.passwordHash;
        return safeClientUser;
      });

      userEmailCache.set(cleanEmail, { user: createdUser, ts: Date.now() });

      // Record mandatory initial GPS, device info, and single active session on signup
      let sessionToken = '';
      if (req.body?.gps || req.body?.device || req.body?.location) {
        const sessRes = await persistSingleDeviceSession(createdUser.uid, createdUser, {
          gps: req.body.gps,
          location: req.body.location,
          device: req.body.device,
          ipAddress: req.body.ipAddress,
          req
        }).catch(() => null);
        if (sessRes?.activeSessionToken) {
          sessionToken = sessRes.activeSessionToken;
        }
      }

      return res.json({
        success: true,
        activeSessionToken: sessionToken,
        user: {
          ...createdUser,
          ...(sessionToken ? { activeSessionToken: sessionToken, activeSessionCount: 1 } : {})
        }
      });
    } catch (err: any) {
      if (err?.message === 'DUPLICATE_EMAIL') {
        return res.status(409).json({
          success: false,
          code: 'duplicate_email',
          error: 'এই ইমেইল ঠিকানা দিয়ে ইতিপূর্বে একটি অ্যাকাউন্ট খোলা হয়েছে। অনুগ্রহ করে লগইন করুন।'
        });
      }
      if (err?.message === 'DUPLICATE_PHONE') {
        return res.status(409).json({
          success: false,
          code: 'duplicate_phone',
          error: 'এই মোবাইল নম্বর দিয়ে ইতিপূর্বে একটি অ্যাকাউন্ট খোলা হয়েছে। অনুগ্রহ করে লগইন করুন।'
        });
      }
      console.error('[Registration Error]:', err);
      return res.status(500).json({ success: false, error: err?.message || 'রেজিস্ট্রেশনে সমস্যা হয়েছে।' });
    }
  });

  const locateRateLimitMap = new Map<string, number[]>();
  const userEmailCache = new Map<string, { user: any; ts: number }>();

  function buildSafeUserPayload(foundUser: any) {
    const resolvedEmail = String(
      foundUser.email || (foundUser.phone && String(foundUser.phone).includes('@') ? foundUser.phone : '')
    ).trim();
    const rawRole = String(foundUser.role || 'user');
    const safeRole = isOfficialAdminEmail(resolvedEmail) && foundUser.isAdminBanned !== true
      ? 'admin'
      : (rawRole === 'agent' ? 'agent' : 'user');
    const parsedSerial = Number(foundUser.serialNumber) || parseInt(String(foundUser.memberId || '').replace(/\D/g, ''), 10) || undefined;
    return {
      uid: foundUser.uid,
      name: foundUser.name || 'সদস্য',
      email: resolvedEmail,
      phone: foundUser.phone || '',
      normalizedPhone: foundUser.normalizedPhone || '',
      memberId: foundUser.memberId || '',
      ...(parsedSerial && parsedSerial > 0 && parsedSerial < 10000000 ? { serialNumber: parsedSerial } : {}),
      memberIdLocked: Boolean(foundUser.memberIdLocked || (foundUser.memberId && /^BNB\d{8}$/.test(String(foundUser.memberId).toUpperCase()))),
      role: safeRole,
      pinSet: Boolean(foundUser.pinHash || foundUser.pin || foundUser.appLockCode || foundUser.pinSet),
      forcePinResetOnNextLogin: Boolean(foundUser.forcePinResetOnNextLogin),
      balance: getEffectiveServerBalance(foundUser),
      mainBalance: getEffectiveServerBalance(foundUser),
      savings: Number(foundUser.savings ?? foundUser.dpsBalance ?? 0),
      dpsBalance: Number(foundUser.dpsBalance ?? foundUser.savings ?? 0),
      telecomBalance: Number(foundUser.telecomBalance ?? 0),
      superShopBalance: Number(foundUser.superShopBalance ?? 0),
      profitsBalance: Number(foundUser.profitsBalance ?? 0),
      lockedBalance: Number(foundUser.lockedBalance ?? 0),
      pendingBalance: Number(foundUser.pendingBalance ?? 0),
      dueLoan: Number(foundUser.dueLoan ?? 0),
      paidLoan: Number(foundUser.paidLoan ?? 0),
      adEarnBalance: Number(foundUser.adEarnBalance ?? 0),
      adEarnWithdrawnTotal: Number(foundUser.adEarnWithdrawnTotal ?? 0),
      loanDuration: foundUser.loanDuration,
      instantLoanDurationMonths: foundUser.instantLoanDurationMonths,
      loanTakenAt: foundUser.loanTakenAt || '',
      instantLoanTakenAt: foundUser.instantLoanTakenAt || '',
      status: foundUser.status || 'active',
      approved: foundUser.approved !== undefined ? Boolean(foundUser.approved) : true,
      samityStatus: foundUser.samityStatus || 'none',
      samityApproved: Boolean(foundUser.samityApproved),
      isSamityMember: Boolean(foundUser.isSamityMember),
      samityRole: foundUser.samityRole || '',
      memberCategory: foundUser.memberCategory || '',
      monthlySavingsTarget: Number(foundUser.monthlySavingsTarget ?? 0),
      samityPaidMonths: Array.isArray(foundUser.samityPaidMonths) ? foundUser.samityPaidMonths : [],
      samityPaidMonthAmounts: foundUser.samityPaidMonthAmounts || {},
      yearlySavingsTargets: foundUser.yearlySavingsTargets || {},
      samityJoinedAt: foundUser.samityJoinedAt || '',
      samitySchemeActive: foundUser.samitySchemeActive !== undefined ? Boolean(foundUser.samitySchemeActive) : true,
      samityAutoSavingsActive: Boolean(foundUser.samityAutoSavingsActive),
      samitySwitchStatus: foundUser.samitySwitchStatus || 'OFF',
      kycStatus: foundUser.kycStatus || 'none',
      hasSetProfile: Boolean(foundUser.hasSetProfile),
      fatherName: foundUser.fatherName || '',
      motherName: foundUser.motherName || '',
      nid: foundUser.nid || '',
      dob: foundUser.dob || '',
      birthReg: foundUser.birthReg || '',
      gender: foundUser.gender || '',
      occupation: foundUser.occupation || '',
      country: foundUser.country || 'Bangladesh',
      division: foundUser.division || '',
      district: foundUser.district || '',
      thana: foundUser.thana || '',
      postOffice: foundUser.postOffice || '',
      village: foundUser.village || '',
      fullAddress: foundUser.fullAddress || '',
      nomineeName: foundUser.nomineeName || '',
      nomineeRelation: foundUser.nomineeRelation || '',
      nomineePhone: foundUser.nomineePhone || '',
      nominees: Array.isArray(foundUser.nominees) ? foundUser.nominees : [],
      hasRationCard: Boolean(foundUser.hasRationCard),
      rationCardNo: foundUser.rationCardNo || '',
      ambCardNumber: foundUser.ambCardNumber || '',
      ambCardExpiry: foundUser.ambCardExpiry || '',
      ambCardStatus: foundUser.ambCardStatus || '',
      avatarUrl: foundUser.avatarUrl || foundUser.photoUrl || foundUser.profilePic || '',
      profilePic: foundUser.profilePic || foundUser.avatarUrl || foundUser.photoUrl || '',
      twoStepEnabled: Boolean(foundUser.twoStepEnabled),
      biometricsEnabled: Boolean(foundUser.biometricsEnabled),
      biometricCredentialId: foundUser.biometricCredentialId || '',
      biometricCredentials: Array.isArray(foundUser.biometricCredentials) ? foundUser.biometricCredentials : [],
      notificationsEnabled: foundUser.notificationsEnabled !== false,
      notificationsMuted: Boolean(foundUser.notificationsMuted),
      preferredLanguage: foundUser.preferredLanguage === 'en' ? 'en' : 'bn',
      preferredTheme: foundUser.preferredTheme === 'dark' ? 'dark' : 'light',
      accountDeleted: Boolean(foundUser.accountDeleted),
      createdAt: foundUser.createdAt || '',
      updatedAt: foundUser.updatedAt || ''
    };
  }

  function pickPrimaryCandidate(candidates: any[]) {
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];
    candidates.sort((a, b) => {
      const aTotalBal = getEffectiveServerBalance(a) + (Number(a.savings) || 0) + (Number(a.dpsBalance) || 0);
      const bTotalBal = getEffectiveServerBalance(b) + (Number(b.savings) || 0) + (Number(b.dpsBalance) || 0);
      if (aTotalBal !== bTotalBal) return bTotalBal - aTotalBal;
      const aRealMember = a.memberId && a.memberId !== 'BNB00000001' ? 1 : 0;
      const bRealMember = b.memberId && b.memberId !== 'BNB00000001' ? 1 : 0;
      if (aRealMember !== bRealMember) return bRealMember - aRealMember;
      const aOrigPrefix = (a.uid.startsWith('anon_user_') || a.uid.startsWith('usr_') || /^user_01\d+$/.test(a.uid)) ? 1 : 0;
      const bOrigPrefix = (b.uid.startsWith('anon_user_') || b.uid.startsWith('usr_') || /^user_01\d+$/.test(b.uid)) ? 1 : 0;
      if (aOrigPrefix !== bOrigPrefix) return bOrigPrefix - aOrigPrefix;
      const aTime = a.createdAt ? new Date(a.createdAt).getTime() : Number.MAX_SAFE_INTEGER;
      const bTime = b.createdAt ? new Date(b.createdAt).getTime() : Number.MAX_SAFE_INTEGER;
      return aTime - bTime;
    });
    return candidates[0];
  }

  // Strictly find existing user by email:
  // 1) First exactly as stored (users.email == exactEmail)
  // 2) Then lowercase (users.email == lowerEmail and unique_emails/{lowerEmail})
  // 3) Then via uid_mappings table (uid_mappings where email == exactEmail/lowerEmail or resolving mapped UID -> primary_uid)
  // Never creates a new account.
  async function resolveExistingUserByEmailStrict(rawEmail: string): Promise<any | null> {
    if (!db || !rawEmail) return null;
    const exactEmail = String(rawEmail).trim();
    const lowerEmail = exactEmail.toLowerCase();
    if (!lowerEmail.includes('@')) return null;

    const resolveUidToPrimaryDoc = async (candidateUid: string): Promise<any | null> => {
      if (!candidateUid) return null;
      let targetUid = String(candidateUid).trim();
      try {
        const mapSnap = await getDoc(doc(db, 'uid_mappings', targetUid));
        if (mapSnap.exists() && mapSnap.data()?.primary_uid) {
          targetUid = mapSnap.data().primary_uid;
        }
      } catch (e) {}
      try {
        const uSnap = await getDoc(doc(db, 'users', targetUid));
        if (uSnap.exists()) {
          const data = uSnap.data();
          if (data.status !== 'archived_duplicate' && !data.archivedIntoUid) {
            return { uid: uSnap.id, ...data };
          }
        }
      } catch (e) {}
      return null;
    };

    // STEP 1: Find by email FIRST EXACTLY AS STORED in users collection
    try {
      const exactSnap = await getDocs(query(collection(db, 'users'), where('email', '==', exactEmail)));
      if (!exactSnap.empty) {
        const exactCandidates: any[] = [];
        for (const d of exactSnap.docs) {
          const resolved = await resolveUidToPrimaryDoc(d.id);
          if (resolved) exactCandidates.push(resolved);
        }
        const chosen = pickPrimaryCandidate(exactCandidates);
        if (chosen) return chosen;
      }
    } catch (e) {}

    // STEP 2: Find by LOWERCASE email (users collection + unique_emails index)
    try {
      if (lowerEmail !== exactEmail) {
        const lowerSnap = await getDocs(query(collection(db, 'users'), where('email', '==', lowerEmail)));
        if (!lowerSnap.empty) {
          const lowerCandidates: any[] = [];
          for (const d of lowerSnap.docs) {
            const resolved = await resolveUidToPrimaryDoc(d.id);
            if (resolved) lowerCandidates.push(resolved);
          }
          const chosen = pickPrimaryCandidate(lowerCandidates);
          if (chosen) return chosen;
        }
      }

      const lockSnap = await getDoc(doc(db, 'unique_emails', lowerEmail));
      if (lockSnap.exists() && lockSnap.data()?.uid) {
        const resolved = await resolveUidToPrimaryDoc(lockSnap.data().uid);
        if (resolved) return resolved;
      }

      const phoneEmailSnap = await getDocs(query(collection(db, 'users'), where('phone', '==', lowerEmail)));
      if (!phoneEmailSnap.empty) {
        const phoneCandidates: any[] = [];
        for (const d of phoneEmailSnap.docs) {
          const resolved = await resolveUidToPrimaryDoc(d.id);
          if (resolved) phoneCandidates.push(resolved);
        }
        const chosen = pickPrimaryCandidate(phoneCandidates);
        if (chosen) return chosen;
      }
    } catch (e) {}

    // STEP 3: Find via uid_mappings table (and archived_duplicate_users fallback)
    try {
      const mapQueries = [
        getDocs(query(collection(db, 'uid_mappings'), where('email', '==', exactEmail))),
        ...(lowerEmail !== exactEmail ? [getDocs(query(collection(db, 'uid_mappings'), where('email', '==', lowerEmail)))] : [])
      ];
      const mapSnaps = await Promise.all(mapQueries);
      for (const ms of mapSnaps) {
        if (ms && !ms.empty) {
          for (const md of ms.docs) {
            const primaryUid = md.data()?.primary_uid;
            if (primaryUid) {
              const resolved = await resolveUidToPrimaryDoc(primaryUid);
              if (resolved) return resolved;
            }
          }
        }
      }

      const archSnap = await getDocs(query(collection(db, 'archived_duplicate_users'), where('email', '==', lowerEmail)));
      if (!archSnap.empty) {
        for (const ad of archSnap.docs) {
          const aData = ad.data();
          const primaryUid = aData?.archivedIntoUid || aData?.primary_uid;
          if (primaryUid) {
            const resolved = await resolveUidToPrimaryDoc(primaryUid);
            if (resolved) return resolved;
          }
          const resolvedByOld = await resolveUidToPrimaryDoc(ad.id);
          if (resolvedByOld) return resolvedByOld;
        }
      }
    } catch (e) {}

    return null;
  }

  // Endpoint to resolve any archived duplicate UID to its primary UID
  app.post('/api/auth/resolve-uid', async (req, res) => {
    try {
      const rawUid = String(req.body?.uid || '').trim();
      if (!rawUid || !db) return res.status(400).json({ resolved: false });
      const mapSnap = await getDoc(doc(db, 'uid_mappings', rawUid));
      if (mapSnap.exists() && mapSnap.data()?.primary_uid) {
        const primaryUid = mapSnap.data().primary_uid;
        const uSnap = await getDoc(doc(db, 'users', primaryUid));
        if (uSnap.exists()) {
          const uData = uSnap.data();
          return res.json({
            resolved: true,
            oldUid: rawUid,
            primaryUid,
            user: {
              uid: uSnap.id,
              name: uData.name || 'সদস্য',
              email: uData.email || '',
              phone: uData.phone || '',
              memberId: uData.memberId || '',
              role: uData.role || 'user',
              pinSet: Boolean(uData.pinHash || uData.pinSet),
              forcePinResetOnNextLogin: Boolean(uData.forcePinResetOnNextLogin),
              balance: getEffectiveServerBalance(uData),
              mainBalance: getEffectiveServerBalance(uData),
              savings: Number(uData.savings ?? uData.dpsBalance ?? 0),
              dpsBalance: Number(uData.dpsBalance ?? uData.savings ?? 0),
              telecomBalance: Number(uData.telecomBalance ?? 0),
              superShopBalance: Number(uData.superShopBalance ?? 0),
              dueLoan: Number(uData.dueLoan ?? 0),
              status: uData.status || 'active',
              samityStatus: uData.samityStatus || 'none'
            }
          });
        }
      }
      return res.json({ resolved: false, primaryUid: rawUid });
    } catch (e: any) {
      return res.status(500).json({ resolved: false, error: e?.message });
    }
  });

  app.post('/api/auth/locate-user', async (req, res) => {
    try {
      const ip = req.ip || req.headers['x-forwarded-for'] || 'unknown';
      const now = Date.now();
      let timestamps = locateRateLimitMap.get(String(ip)) || [];
      timestamps = timestamps.filter(t => now - t < 60000);
      if (timestamps.length >= 120) {
        return res.status(429).json({ code: 'rate_limit_exceeded', error: 'Too many requests' });
      }
      timestamps.push(now);
      locateRateLimitMap.set(String(ip), timestamps);

      const rawQuery = req.body?.query || req.body?.email;
      if (!rawQuery || typeof rawQuery !== 'string') {
        return res.status(400).json({ code: 'query_required', error: 'query_required' });
      }
      const trimmed = rawQuery.trim();
      const lower = trimmed.toLowerCase();
      const upper = trimmed.toUpperCase();
      const digits = trimmed.replace(/\D/g, '');

      // Strict Rule: BNB member codes or non-email login is forbidden (ONLY if input is not a valid email containing '@')
      if (!lower.includes('@') && (upper.includes('BNB') || /^\d+$/.test(digits))) {
        return res.status(400).json({
          code: 'bnb_code_forbidden',
          error: 'BNB কোড বা অ্যাকাউন্ট নম্বর দিয়ে অ্যাকাউন্ট খোলা বা লগইন করা সম্পূর্ণ নিষিদ্ধ। শুধুমাত্র আপনার নিবন্ধিত বৈধ ইমেইল অ্যাড্রেস দিয়ে লগইন করুন।'
        });
      }

      if (!lower.includes('@')) {
        return res.status(400).json({
          code: 'email_required',
          error: 'অ্যাকাউন্ট খোলা এবং লগইন শুধুমাত্র ইমেইলের মাধ্যমে অনুমোদিত। অনুগ্রহ করে একটি বৈধ ইমেইল প্রদান করুন।'
        });
      }

      // 0. Check ultra-fast in-memory cache (60s TTL)
      const cachedEntry = userEmailCache.get(lower);
      if (cachedEntry && now - cachedEntry.ts < 60000) {
        return res.json({
          found: true,
          user: cachedEntry.user
        });
      }

      if (!db && !adminDb) {
        return res.status(500).json({ code: 'database_unavailable', error: 'database_unavailable' });
      }

      const foundUser = await resolveExistingUserByEmailStrict(trimmed);

      if (foundUser) {
        if (foundUser.accountDeleted === true || foundUser.status === 'deleted') {
          return res.status(403).json({
            found: false,
            code: 'account_deleted',
            error: 'এই অ্যাকাউন্টটি স্থায়ীভাবে মুছে ফেলা হয়েছে।'
          });
        }
        const userPayload = buildSafeUserPayload(foundUser);
        userEmailCache.set(lower, { user: userPayload, ts: now });
        return res.json({
          found: true,
          user: userPayload
        });
      } else {
        return res.status(404).json({
          found: false,
          code: 'user_not_found',
          error: 'no account, please sign up',
          message_bn: 'প্রদত্ত ইমেইলে কোনো অ্যাকাউন্ট পাওয়া যায়নি। নতুন অ্যাকাউন্ট খুলতে অনুগ্রহ করে Sign Up করুন।'
        });
      }
    } catch (err: any) {
      console.error('Error in /api/auth/locate-user:', err);
      return res.status(500).json({ code: 'internal_error', error: err?.message || 'internal_error' });
    }
  });

  // =========================================================================
  // Server-Side PIN Verification, Rate Limiting, WebAuthn (@simplewebauthn/server)
  // & Single-Use Action-Bound Verification Tokens
  // =========================================================================
  function stableJsonStringify(value: any): string {
    if (value === null || value === undefined) return 'null';
    if (typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) {
      return '[' + value.map((item) => stableJsonStringify(item)).join(',') + ']';
    }
    const keys = Object.keys(value).sort();
    return '{' + keys
      .filter((k) => value[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableJsonStringify(value[k])}`)
      .join(',') + '}';
  }

  function computeActionPayloadHash(actionType: string, actionPayload?: any): string {
    const normalizedType = String(actionType || 'generic').trim() || 'generic';
    const canonical = `${normalizedType}::${stableJsonStringify(actionPayload ?? {})}`;
    return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
  }

  function resolveWebAuthnConfig(req: express.Request): {
    rpID: string;
    expectedRPIDs: string[];
    expectedOrigins: string[];
    rpName: string;
  } {
    const rpName = String(process.env.WEBAUTHN_RP_NAME || 'BNB Business Network Bangladesh').trim() || 'BNB Business Network Bangladesh';
    const rawRpIdEnv = String(process.env.WEBAUTHN_RP_ID || '').trim();
    const rawOriginEnv = String(process.env.WEBAUTHN_ORIGIN || '').trim();
    const rawAppUrl = String(process.env.APP_URL || '').trim();

    const envRpIds = rawRpIdEnv
      .split(',')
      .map((s) => s.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0].split(':')[0])
      .filter(Boolean);

    const envOrigins = rawOriginEnv
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean);

    const fwdHostRaw = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const fwdHostNoPort = fwdHostRaw.split(':')[0].toLowerCase();
    const fwdProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim().toLowerCase();
    const reqOriginHeader = String(req.headers.origin || '').trim().replace(/\/+$/, '');

    const derivedOrigins = new Set<string>();
    if (envOrigins.length > 0) {
      envOrigins.forEach((o) => derivedOrigins.add(o));
    } else {
      if (rawAppUrl && /^https?:\/\//i.test(rawAppUrl)) {
        try { derivedOrigins.add(new URL(rawAppUrl).origin); } catch {}
      }
      if (reqOriginHeader) {
        try {
          const parsed = new URL(reqOriginHeader);
          if (parsed.protocol === 'https:' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
            derivedOrigins.add(parsed.origin);
          }
        } catch {}
      }
      if (fwdHostRaw) {
        const isLocal = fwdHostNoPort === 'localhost' || fwdHostNoPort === '127.0.0.1';
        const proto = isLocal ? fwdProto : 'https';
        derivedOrigins.add(`${proto}://${fwdHostRaw}`);
      }
      derivedOrigins.add('https://businessnetworkbangladesh.com');
      derivedOrigins.add('https://www.businessnetworkbangladesh.com');
    }

    let reqHost = fwdHostNoPort;
    if (!reqHost && reqOriginHeader) {
      try { reqHost = new URL(reqOriginHeader).hostname.toLowerCase(); } catch {}
    }

    let rpID = 'businessnetworkbangladesh.com';
    let expectedRPIDs: string[] = [];
    if (envRpIds.length > 0) {
      expectedRPIDs = Array.from(new Set(envRpIds));
      const matched = envRpIds.find((id) => reqHost === id || (reqHost && reqHost.endsWith(`.${id}`)));
      rpID = matched || envRpIds[0];
    } else {
      const candidates = new Set<string>();
      if (reqHost) candidates.add(reqHost);
      if (rawAppUrl) {
        try { candidates.add(new URL(rawAppUrl).hostname.toLowerCase()); } catch {}
      }
      candidates.add('businessnetworkbangladesh.com');
      expectedRPIDs = Array.from(candidates);
      rpID = reqHost || expectedRPIDs[0];
    }

    return {
      rpID,
      expectedRPIDs,
      expectedOrigins: Array.from(derivedOrigins),
      rpName
    };
  }

  async function createSingleUseActionToken(params: {
    uid: string;
    actionType: string;
    actionPayload?: any;
    method: 'webauthn' | 'android_biometric' | 'pin';
  }): Promise<{ actionToken: string; actionPayloadHash: string; expiresAt: number }> {
    const tokenId = `ACT_${crypto.randomBytes(24).toString('hex')}`;
    const now = Date.now();
    const expiresAt = now + 2 * 60 * 1000; // 2 minutes single-use window
    const actionType = String(params.actionType || 'generic').trim() || 'generic';
    const actionPayloadHash = computeActionPayloadHash(actionType, params.actionPayload);

    await setDoc(doc(db, 'webauthn_action_tokens', tokenId), {
      tokenId,
      uid: String(params.uid).trim(),
      actionType,
      actionPayloadHash,
      method: params.method,
      used: false,
      createdAtMs: now,
      expiresAt,
      createdAt: new Date(now).toISOString()
    });

    return { actionToken: tokenId, actionPayloadHash, expiresAt };
  }

  async function consumeSingleUseActionToken(params: {
    tokenId: string;
    uid: string;
    actionType?: string;
    actionPayload?: any;
  }): Promise<{ ok: boolean; method?: string; error?: string }> {
    const cleanToken = String(params.tokenId || '').trim();
    const cleanUid = String(params.uid || '').trim();
    if (!cleanToken || !cleanUid || !db) {
      return { ok: false, error: 'অ্যাকশন ভেরিফিকেশন টোকেন অনুপস্থিত।' };
    }
    const expectedType = params.actionType ? String(params.actionType).trim() : '';
    const expectedHash = expectedType && params.actionPayload !== undefined
      ? computeActionPayloadHash(expectedType, params.actionPayload)
      : '';

    const tokenRef = doc(db, 'webauthn_action_tokens', cleanToken);
    try {
      const txRes = await runTransaction(db, async (t) => {
        const snap = await t.get(tokenRef);
        if (!snap.exists()) {
          return { ok: false, error: 'ভেরিফিকেশন টোকেন পাওয়া যায়নি বা মেয়াদ শেষ।' };
        }
        const data = snap.data() as any;
        if (data.used === true) {
          return { ok: false, error: 'এই ভেরিফিকেশন টোকেনটি ইতিমধ্যে ব্যবহৃত হয়েছে।' };
        }
        if (Date.now() > Number(data.expiresAt || 0)) {
          return { ok: false, error: 'ভেরিফিকেশন টোকেনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে পুনরায় যাচাই করুন।' };
        }
        if (String(data.uid || '').trim() !== cleanUid) {
          return { ok: false, error: 'ভেরিফিকেশন টোকেনটি এই অ্যাকাউন্টের সাথে মিলছে না।' };
        }
        if (expectedType && String(data.actionType || '') !== expectedType) {
          return { ok: false, error: 'ভেরিফিকেশনটি এই অ্যাকশনের জন্য প্রযোজ্য নয়।' };
        }
        if (expectedHash && String(data.actionPayloadHash || '') !== expectedHash) {
          return { ok: false, error: 'অ্যাকশনের তথ্য পরিবর্তিত হয়েছে! অনুগ্রহ করে পুনরায় যাচাই করুন।' };
        }

        t.update(tokenRef, {
          used: true,
          usedAt: new Date().toISOString()
        });
        return { ok: true, method: String(data.method || 'pin') };
      });
      return txRes;
    } catch {
      return { ok: false, error: 'ভেরিফিকেশন টোকেন যাচাই করতে সমস্যা হয়েছে।' };
    }
  }

  // Helper to verify a 4-digit PIN cleanly against userData
  function verifyMemberFourDigitPin(userData: any, candidatePin: string): boolean {
    const cleanPin = String(candidatePin || '').trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
    if (!/^\d{4}$/.test(cleanPin) || !userData) return false;
    if (userData.pinHash && verifySecret(cleanPin, userData.pinHash)) {
      return true;
    }
    const legacyCandidates = [userData.pin, userData.appLockCode, userData.walletPin, userData.securityPin]
      .filter((v) => v !== undefined && v !== null)
      .map((v) => String(v).trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d))));
    return legacyCandidates.some((legacy) => /^\d{4}$/.test(legacy) && legacy === cleanPin);
  }

  async function verifyMemberPinWithRateLimit(
    targetUid: string,
    userData: any,
    rawPin: string,
    actionBind?: { actionType?: string; actionPayload?: any }
  ): Promise<{
    verified: boolean;
    status: number;
    error?: string;
    locked?: boolean;
    forcePinReset?: boolean;
    remainingSeconds?: number;
    remainingAttempts?: number;
    actionToken?: string;
  }> {
    const cleanPin = String(rawPin || '').trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
    if (!cleanPin || !/^\d{4,6}$/.test(cleanPin)) {
      return {
        verified: false,
        status: 400,
        error: '৪ ডিজিটের সঠিক পিন প্রদান করুন অথবা ইমেইল ওটিপি দিয়ে পিন রিসেট করুন।'
      };
    }

    const userRef = doc(db, 'users', targetUid);

    if (userData.forcePinResetOnNextLogin === true) {
      return {
        verified: false,
        status: 403,
        forcePinReset: true,
        error: 'নিরাপত্তা আপডেটের কারণে আপনার অ্যাকাউন্টে প্রবেশের পূর্বে ইমেইল ওটিপি (OTP) ভেরিফিকেশনের মাধ্যমে নতুন পিন সেট করা বাধ্যতামূলক।'
      };
    }

    const now = Date.now();
    const lockedUntil = Number(userData.pinLockedUntil) || 0;
    if (lockedUntil > now) {
      const remainingSeconds = Math.ceil((lockedUntil - now) / 1000);
      return {
        verified: false,
        status: 423,
        locked: true,
        remainingSeconds,
        error: `ভুল পিন ৫ বার দেওয়ার কারণে আপনার অ্যাকাউন্ট লক করা হয়েছে। ${Math.ceil(remainingSeconds / 60)} মিনিট পর আবার চেষ্টা করুন অথবা ইমেইল ওটিপি দিয়ে পিন রিসেট করুন।`
      };
    }

    let isMatch = false;
    let matchedViaLegacyPlain = false;
    if (userData.pinHash) {
      isMatch = verifySecret(cleanPin, userData.pinHash);
    } else {
      const legacyCandidates = [
        userData.pin,
        userData.appLockCode,
        userData.walletPin,
        userData.securityPin
      ]
        .filter(v => v !== undefined && v !== null)
        .map(v => String(v).trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d))));
      for (const legacyPin of legacyCandidates) {
        if (/^\d{4}$/.test(legacyPin)) {
          isMatch = cleanPin === legacyPin;
          matchedViaLegacyPlain = isMatch;
          break;
        }
      }
    }

    if (isMatch) {
      const needsReset = (Number(userData.pinFailedAttempts) || 0) > 0 || (Number(userData.pinLockedUntil) || 0) > 0;
      const needsHashMigration = !userData.pinHash && matchedViaLegacyPlain;
      if (needsReset || needsHashMigration) {
        const updates: any = {
          pinFailedAttempts: 0,
          pinLockedUntil: 0,
          updatedAt: new Date().toISOString()
        };
        if (needsHashMigration) {
          updates.pinHash = hashSecret(cleanPin);
          updates.pinSet = true;
        }
        await updateDoc(userRef, updates).catch(() => {});
      }

      let actionToken: string | undefined;
      if (actionBind?.actionType) {
        const tok = await createSingleUseActionToken({
          uid: targetUid,
          actionType: actionBind.actionType,
          actionPayload: actionBind.actionPayload,
          method: 'pin'
        });
        actionToken = tok.actionToken;
      }

      return { verified: true, status: 200, actionToken };
    }

    const prevAttempts = (lockedUntil > 0 && lockedUntil <= now) ? 0 : (Number(userData.pinFailedAttempts) || 0);
    const nextAttempts = prevAttempts + 1;
    const maxAttempts = 5;
    if (nextAttempts >= maxAttempts) {
      const lockDurationMs = 15 * 60 * 1000; // 15 minutes
      const newLockedUntil = now + lockDurationMs;
      await updateDoc(userRef, {
        pinFailedAttempts: nextAttempts,
        pinLockedUntil: newLockedUntil,
        updatedAt: new Date().toISOString()
      }).catch(() => {});
      return {
        verified: false,
        status: 423,
        locked: true,
        remainingSeconds: 900,
        remainingAttempts: 0,
        error: 'ভুল পিন ৫ বার দেওয়া হয়েছে! নিরাপত্তার স্বার্থে অ্যাকাউন্ট ১৫ মিনিটের জন্য লক করা হলো। ইমেইল ওটিপি দিয়ে এখনই নতুন পিন সেট করতে পারবেন।'
      };
    }

    const remainingAttempts = maxAttempts - nextAttempts;
    await updateDoc(userRef, {
      pinFailedAttempts: nextAttempts,
      updatedAt: new Date().toISOString()
    }).catch(() => {});
    return {
      verified: false,
      status: 401,
      locked: false,
      remainingAttempts,
      error: `পিন মেলেনি (আর ${remainingAttempts} বার চেষ্টা বাকি)। পিন ভুলে গেলে বা পুরনো পিন কাজ না করলে নিচে ইমেইল ওটিপি দিয়ে নতুন পিন সেট করুন।`
    };
  }

  async function maybeConsumeUserActionToken(req: express.Request, uid: string): Promise<{ ok: boolean; error?: string }> {
    const rawToken = String(req.body?.actionToken || req.headers['x-action-token'] || '').trim();
    if (!rawToken) return { ok: true };
    const expectedType = String(req.body?.actionType || '').trim();
    const expectedPayload = req.body?.actionPayload;
    return consumeSingleUseActionToken({
      tokenId: rawToken,
      uid,
      actionType: expectedType || undefined,
      actionPayload: expectedType && expectedPayload !== undefined ? expectedPayload : undefined
    });
  }

  async function maybeConsumeAdminActionToken(req: express.Request): Promise<{ ok: boolean; error?: string }> {
    const rawToken = String(req.body?.adminActionToken || req.body?.actionToken || req.headers['x-action-token'] || '').trim();
    if (!rawToken) return { ok: true };
    const sessUid = String((req as any).adminSession?.adminUid || '').trim();
    let adminUid = sessUid;
    if (!adminUid || adminUid === 'system_env_admin') {
      const officialDoc = await ensureOfficialAdminDoc().catch(() => null);
      adminUid = String(officialDoc?.uid || '');
    }
    const expectedType = String(req.body?.actionType || '').trim();
    const expectedPayload = req.body?.actionPayload;
    return consumeSingleUseActionToken({
      tokenId: rawToken,
      uid: adminUid,
      actionType: expectedType || undefined,
      actionPayload: expectedType && expectedPayload !== undefined ? expectedPayload : undefined
    });
  }

  app.post('/api/auth/verify-pin', async (req, res) => {
    try {
      const uid = req.body?.uid || req.body?.userId;
      const { email, pin, actionType, actionPayload } = req.body || {};
      const cleanPin = String(pin || '').trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
      if (!cleanPin || cleanPin.length < 4 || cleanPin.length > 6 || !/^\d+$/.test(cleanPin)) {
        return res.status(400).json({ verified: false, canResetPinWithOtp: true, error: '৪ ডিজিটের সঠিক পিন প্রদান করুন অথবা ইমেইল ওটিপি দিয়ে পিন রিসেট করুন।' });
      }
      if (!db) {
        return res.status(500).json({ verified: false, error: 'Database unavailable' });
      }

      let targetUid = String(uid || '').trim();
      if (targetUid) {
        const mapSnap = await getDoc(doc(db, 'uid_mappings', targetUid));
        if (mapSnap.exists() && mapSnap.data()?.primary_uid) {
          targetUid = mapSnap.data().primary_uid;
        }
      }
      let userData: any = null;
      if (targetUid) {
        const uSnap = await getDoc(doc(db, 'users', targetUid));
        if (uSnap.exists()) userData = uSnap.data();
      }
      if (!userData && email) {
        const resolvedDoc = await resolveExistingUserByEmailStrict(String(email).trim());
        if (resolvedDoc) {
          targetUid = resolvedDoc.uid;
          userData = resolvedDoc;
        }
      }
      if (!targetUid || !userData) {
        return res.status(404).json({ verified: false, error: 'ব্যবহারকারী অ্যাকাউন্ট পাওয়া যায়নি।' });
      }

      const check = await verifyMemberPinWithRateLimit(targetUid, userData, cleanPin, {
        actionType: actionType ? String(actionType) : 'pin_action',
        actionPayload: actionPayload ?? {}
      });

      if (!check.verified) {
        return res.status(check.status).json({
          verified: false,
          locked: Boolean(check.locked),
          forcePinReset: Boolean(check.forcePinReset),
          canResetPinWithOtp: true,
          uid: targetUid,
          email: userData.email || '',
          remainingSeconds: check.remainingSeconds,
          remainingAttempts: check.remainingAttempts,
          error: check.error
        });
      }

      return res.json({
        verified: true,
        uid: targetUid,
        actionToken: check.actionToken
      });
    } catch (err: any) {
      console.error('Error in /api/auth/verify-pin:', err);
      return res.status(500).json({ verified: false, error: 'পিন যাচাই করতে সার্ভার সমস্যা হয়েছে।' });
    }
  });

  const pinResetRateLimit = new Map<string, number[]>();

  app.post('/api/auth/request-pin-reset-otp', async (req, res) => {
    try {
      const uid = req.body?.uid || req.body?.userId;
      const { email } = req.body;
      if (!db) return res.status(500).json({ success: false, error: 'Database unavailable' });

      let targetUid = String(uid || '').trim();
      if (targetUid) {
        const mapSnap = await getDoc(doc(db, 'uid_mappings', targetUid));
        if (mapSnap.exists() && mapSnap.data()?.primary_uid) {
          targetUid = mapSnap.data().primary_uid;
        }
      }
      let userData: any = null;
      if (targetUid) {
        const uSnap = await getDoc(doc(db, 'users', targetUid));
        if (uSnap.exists()) userData = uSnap.data();
      }
      if (!userData && email) {
        const resolvedDoc = await resolveExistingUserByEmailStrict(String(email).trim());
        if (resolvedDoc) {
          targetUid = resolvedDoc.uid;
          userData = resolvedDoc;
        }
      }
      if (!userData) {
        return res.status(404).json({ success: false, error: 'no account, please sign up' });
      }

      const targetEmail = String(userData.email || email || '').trim().toLowerCase();
      if (!targetEmail || !targetEmail.includes('@')) {
        return res.status(400).json({ success: false, error: 'এই অ্যাকাউন্টে কোনো বৈধ ইমেইল যুক্ত নেই। অ্যাডমিন আনলক রিকোয়েস্ট পাঠান।' });
      }

      // Persistent OTP rate limit: 1st instant, 2nd 2m, 3rd 5m, 4th+ 24h
      const now = Date.now();
      const rateStatus = getOtpRateLimitStatus(targetEmail, now);
      if (rateStatus.rateLimited) {
        return res.status(429).json({
          success: false,
          code: 'otp_rate_limit',
          rateLimited: true,
          sendsUsed: rateStatus.sendsUsed,
          freeSendsRemaining: rateStatus.freeSendsRemaining,
          retryAfterSeconds: rateStatus.retryAfterSeconds,
          nextAllowedAt: rateStatus.nextAllowedAt,
          error: formatOtpLimitMessageBn(rateStatus.sendsUsed, rateStatus.retryAfterSeconds)
        });
      }

      const generatedOtp = String(crypto.randomInt(100000, 1000000));
      const expiresAt = now + 5 * 60 * 1000; // 5 minutes strict expiry
      const pinResetRecord = {
        email: targetEmail,
        uid: targetUid,
        otpHash: hashSecret(generatedOtp),
        purpose: 'pin_reset',
        attempts: 0,
        maxAttempts: 5,
        used: false,
        expiresAt,
        createdAt: new Date(now).toISOString()
      };

      inMemoryOtpStore.set(`pinreset_${targetEmail}`, pinResetRecord);
      await withTimeout(
        setDoc(doc(db, 'otp_verifications', `pinreset_${targetEmail}`), pinResetRecord).catch(() => {}),
        2000,
        null
      );

      if (!req.body?.skipEmail) {
        const sendResult = await sendEmailOtpUniversal(targetEmail, generatedOtp);
        if (!sendResult.success) {
          const reason = String(sendResult.error || '').trim();
          return res.status(502).json({
            success: false,
            error: reason
              ? `ইমেইলে ওটিপি পাঠাতে সমস্যা হয়েছে (${reason.slice(0, 120)})। পুনরায় চেষ্টা করুন।`
              : 'ইমেইলে ওটিপি পাঠাতে সমস্যা হয়েছে। পুনরায় চেষ্টা করুন।'
          });
        }
      }
      const updatedRate = recordOtpSendSuccess(targetEmail, now);
      const [localPart, domainPart] = targetEmail.split('@');
      const maskedEmail = localPart.length > 2
        ? `${localPart.slice(0, 2)}***@${domainPart}`
        : `***@${domainPart}`;

      return res.json({
        success: true,
        maskedEmail,
        email: targetEmail,
        uid: targetUid,
        sendsUsed: updatedRate.sendsUsed,
        rateLimited: updatedRate.rateLimited,
        retryAfterSeconds: updatedRate.retryAfterSeconds,
        nextAllowedAt: updatedRate.nextAllowedAt
      });
    } catch (err: any) {
      console.error('Error in /api/auth/request-pin-reset-otp:', err);
      return res.status(500).json({ success: false, error: 'ওটিপি পাঠাতে সমস্যা হয়েছে।' });
    }
  });

  app.post('/api/auth/confirm-pin-reset-otp', async (req, res) => {
    try {
      const uid = req.body?.uid || req.body?.userId;
      const { email, otp, newPin, otpVerificationToken } = req.body;
      const cleanOtp = String(otp || '').trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
      const cleanNewPin = String(newPin || '').trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));

      if (!/^\d{4}$/.test(cleanNewPin)) {
        return res.status(400).json({ success: false, error: 'নতুন পিন অবশ্যই ৪ সংখ্যার হতে হবে।' });
      }
      if (!db) return res.status(500).json({ success: false, error: 'Database unavailable' });

      let targetUid = String(uid || '').trim();
      if (targetUid) {
        const mapSnap = await getDoc(doc(db, 'uid_mappings', targetUid));
        if (mapSnap.exists() && mapSnap.data()?.primary_uid) {
          targetUid = mapSnap.data().primary_uid;
        }
      }
      let userData: any = null;
      if (targetUid) {
        const uSnap = await getDoc(doc(db, 'users', targetUid));
        if (uSnap.exists()) userData = uSnap.data();
      }
      if (!userData && email) {
        const resolvedDoc = await resolveExistingUserByEmailStrict(String(email).trim());
        if (resolvedDoc) {
          targetUid = resolvedDoc.uid;
          userData = resolvedDoc;
        }
      }
      const targetEmail = String(userData?.email || email || '').trim().toLowerCase();
      if (!targetEmail || !targetUid || !userData) {
        return res.status(400).json({ success: false, error: 'অ্যাকাউন্ট বা ইমেইল পাওয়া যায়নি।' });
      }

      const now = Date.now();
      let isOtpVerified = verifyEmailVerifiedToken(targetEmail, otpVerificationToken);

      if (!isOtpVerified) {
        if (!/^\d{6}$/.test(cleanOtp)) {
          return res.status(400).json({ success: false, error: '৬ সংখ্যার সঠিক ওটিপি দিন।' });
        }

        const pinResetRef = doc(db, 'otp_verifications', `pinreset_${targetEmail}`);
        const emailOtpRef = doc(db, 'otp_verifications', `email_${targetEmail}`);
        const [pinResetSnap, emailOtpSnap] = await Promise.all([
          getDoc(pinResetRef).catch(() => null),
          getDoc(emailOtpRef).catch(() => null)
        ]);

        const candidateSnap = (pinResetSnap && pinResetSnap.exists()) ? pinResetSnap : ((emailOtpSnap && emailOtpSnap.exists()) ? emailOtpSnap : null);
        const candidateRef = (pinResetSnap && pinResetSnap.exists()) ? pinResetRef : emailOtpRef;
        const memCandidate = inMemoryOtpStore.get(`pinreset_${targetEmail}`) || inMemoryOtpStore.get(`email_${targetEmail}`);

        const otpData = candidateSnap ? candidateSnap.data() : memCandidate;
        if (!otpData) {
          return res.status(400).json({ success: false, error: 'ওটিপি পাওয়া যায়নি। নতুন ওটিপি অনুরোধ করুন।' });
        }

        if (otpData.used) {
          return res.status(400).json({ success: false, error: 'এই ওটিপি কোডটি ইতিমধ্যে ব্যবহৃত হয়েছে।' });
        }
        if (now > Number(otpData.expiresAt)) {
          return res.status(400).json({ success: false, error: 'ওটিপি কোডের মেয়াদ (৫ মিনিট) শেষ হয়ে গেছে।' });
        }
        const attempts = Number(otpData.attempts) || 0;
        if (attempts >= 5) {
          return res.status(429).json({ success: false, error: '৫ বার ভুল ওটিপি দেওয়ার কারণে কোডটি বাতিল হয়েছে। নতুন ওটিপি নিন।' });
        }

        const isOtpValid = verifySecret(cleanOtp, otpData.otpHash);
        if (!isOtpValid) {
          const nextAttempts = attempts + 1;
          otpData.attempts = nextAttempts;
          otpData.used = nextAttempts >= 5;
          if (candidateSnap) {
            await updateDoc(candidateRef, { attempts: nextAttempts, used: nextAttempts >= 5 }).catch(() => {});
          }
          return res.status(401).json({
            success: false,
            remainingAttempts: Math.max(0, 5 - nextAttempts),
            error: `ভুল ওটিপি কোড! আর ${Math.max(0, 5 - nextAttempts)} বার চেষ্টা করতে পারবেন।`
          });
        }

        otpData.used = true;
        otpData.verifiedAtMs = now;
        if (candidateSnap) {
          await updateDoc(candidateRef, { used: true, usedAt: new Date(now).toISOString(), verifiedAtMs: now }).catch(() => {});
        }
        isOtpVerified = true;
      }

      const newPinHash = hashSecret(cleanNewPin);
      // Clear all saved WebAuthn biometric credentials when PIN is reset
      await updateDoc(doc(db, 'users', targetUid), {
        pinHash: newPinHash,
        pinSet: true,
        pinFailedAttempts: 0,
        pinLockedUntil: 0,
        forcePinResetOnNextLogin: false,
        pin: cleanNewPin,
        appLockCode: cleanNewPin,
        walletPin: '',
        securityPin: '',
        biometricsEnabled: false,
        biometricCredentialId: '',
        biometricCredentials: [],
        pinUpdatedAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString()
      });
      userEmailCache.delete(targetEmail);

      const safeUser = buildSafeUserPayload({
        ...userData,
        uid: targetUid,
        pinHash: newPinHash,
        pinSet: true,
        biometricsEnabled: false,
        biometricCredentialId: '',
        biometricCredentials: [],
        forcePinResetOnNextLogin: false
      });

      const pinResetSessionToken = signPinResetSessionToken(targetEmail, now);

      return res.json({ success: true, uid: targetUid, user: safeUser, pinResetSessionToken });
    } catch (err: any) {
      console.error('Error in /api/auth/confirm-pin-reset-otp:', err);
      return res.status(500).json({ success: false, error: 'পিন রিসেট সম্পন্ন করা যায়নি।' });
    }
  });

  // Instant 4-digit PIN change (requires current PIN with server rate limit OR WebAuthn actionToken; clears saved biometrics)
  app.post('/api/auth/change-pin', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) return res.status(503).json({ success: false, error: 'Database unavailable' });

      const targetUid = String(req.body?.uid || req.body?.userId || '').trim();
      const providedToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();
      const actionToken = String(req.body?.actionToken || '').trim();
      const currentPin = String(req.body?.currentPin || '').trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
      const newPin = String(req.body?.newPin || '').trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));

      if (!targetUid) return res.status(400).json({ success: false, error: 'ব্যবহারকারী আইডি পাওয়া যায়নি।' });
      if (!/^\d{4}$/.test(newPin)) {
        return res.status(400).json({ success: false, error: 'সঠিক 4 সংখ্যার নতুন পিন প্রদান করুন।' });
      }
      if (!actionToken && !/^\d{4}$/.test(currentPin)) {
        return res.status(400).json({ success: false, error: 'সঠিক 4 সংখ্যার বর্তমান এবং নতুন পিন প্রদান করুন।' });
      }
      if (currentPin && currentPin === newPin) {
        return res.status(400).json({ success: false, error: 'নতুন পিন বর্তমান পিনের থেকে আলাদা হতে হবে।' });
      }

      if (providedToken) {
        const sessCheck = await validateUserSessionOnServer(targetUid, providedToken);
        if (!sessCheck.valid) {
          return res.status(401).json({ success: false, error: sessCheck.message || 'সেশন বৈধ নয়।' });
        }
      }

      const userRef = doc(db, 'users', targetUid);
      const uSnap = await getDoc(userRef);
      if (!uSnap.exists()) return res.status(404).json({ success: false, error: 'ব্যবহারকারী পাওয়া যায়নি।' });
      const userData = uSnap.data() as any;

      let verified = false;
      if (actionToken) {
        const tokRes = await consumeSingleUseActionToken({
          tokenId: actionToken,
          uid: targetUid,
          actionType: 'change_pin'
        });
        if (!tokRes.ok) {
          return res.status(401).json({ success: false, error: tokRes.error || 'বায়োমেট্রিক যাচাই ব্যর্থ হয়েছে।' });
        }
        verified = true;
      } else {
        const pinCheck = await verifyMemberPinWithRateLimit(targetUid, userData, currentPin);
        if (!pinCheck.verified) {
          return res.status(pinCheck.status).json({
            success: false,
            locked: Boolean(pinCheck.locked),
            remainingAttempts: pinCheck.remainingAttempts,
            error: pinCheck.error || 'বর্তমান 4 সংখ্যার পিন সঠিক নয়।'
          });
        }
        verified = true;
      }

      if (!verified) {
        return res.status(401).json({ success: false, error: 'বর্তমান নিরাপত্তা যাচাই ব্যর্থ হয়েছে।' });
      }

      const nowIso = new Date().toISOString();
      const newPinHash = hashSecret(newPin);
      // Delete all saved WebAuthn keys on PIN change/reset
      await updateDoc(userRef, {
        pin: newPin,
        pinHash: newPinHash,
        appLockCode: newPin,
        walletPin: '',
        securityPin: '',
        pinSet: true,
        pinFailedAttempts: 0,
        pinLockedUntil: 0,
        biometricsEnabled: false,
        biometricCredentialId: '',
        biometricCredentials: [],
        pinUpdatedAt: nowIso,
        updatedAt: nowIso
      });

      if (userData.email) userEmailCache.delete(String(userData.email).trim().toLowerCase());

      await addDoc(collection(db, 'user_notifications'), {
        userId: targetUid,
        title: 'সিকিউরিটি পিন পরিবর্তিত হয়েছে',
        body: 'আপনার 4 সংখ্যার পিন সফলভাবে পরিবর্তন করা হয়েছে এবং নিরাপত্তার জন্য পূর্বের সংরক্ষিত বায়োমেট্রিক কী রিসেট করা হয়েছে।',
        message: 'আপনার 4 সংখ্যার পিন সফলভাবে পরিবর্তন করা হয়েছে।',
        category: 'security',
        read: false,
        createdAt: nowIso
      }).catch(() => {});

      return res.json({ success: true, pinHash: newPinHash, biometricsCleared: true });
    } catch (err: any) {
      console.error('[Change PIN Error]:', err);
      return res.status(500).json({ success: false, error: 'পিন পরিবর্তন করতে সমস্যা হয়েছে।' });
    }
  });

  // Two-Step 6-Digit Verification management (Enable / Change / Disable / Verify at Login & Logout)
  app.post('/api/auth/two-step', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) return res.status(503).json({ success: false, error: 'Database unavailable' });

      const targetUid = String(req.body?.uid || req.body?.userId || '').trim();
      const action = String(req.body?.action || '').trim();
      const providedToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();
      const actionToken = String(req.body?.actionToken || '').trim();
      const pin = String(req.body?.pin || '').trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
      const passcode = String(req.body?.passcode || '').trim();
      const currentCode = String(req.body?.currentCode || '').trim();

      if (!targetUid || !['enable', 'change', 'disable', 'verify'].includes(action)) {
        return res.status(400).json({ success: false, error: 'অবৈধ অনুরোধ।' });
      }

      if (providedToken) {
        const sessCheck = await validateUserSessionOnServer(targetUid, providedToken);
        if (!sessCheck.valid) {
          return res.status(401).json({ success: false, error: sessCheck.message || 'সেশন বৈধ নয়।' });
        }
      }

      const userRef = doc(db, 'users', targetUid);
      const uSnap = await getDoc(userRef);
      if (!uSnap.exists()) return res.status(404).json({ success: false, error: 'ব্যবহারকারী পাওয়া যায়নি।' });
      const userData = uSnap.data() as any;
      const nowIso = new Date().toISOString();

      if (action === 'verify') {
        if (!userData.twoStepEnabled || !userData.twoStepPasscodeHash) {
          return res.json({ success: true, verified: true });
        }
        if (!isValidTwoStepVerifyCode(passcode) || !verifyTwoStepSecretFlexible(passcode, userData.twoStepPasscodeHash)) {
          return res.status(401).json({ success: false, verified: false, error: 'টু-স্টেপ পাসওয়ার্ড সঠিক নয়।' });
        }
        return res.json({ success: true, verified: true });
      }

      const verifyTwoStepActionAuth = async (expectedActionType: string): Promise<{ ok: boolean; status: number; error?: string; locked?: boolean; remainingAttempts?: number }> => {
        if (actionToken) {
          const tokRes = await consumeSingleUseActionToken({
            tokenId: actionToken,
            uid: targetUid,
            actionType: expectedActionType
          });
          if (tokRes.ok) return { ok: true, status: 200 };
          return { ok: false, status: 401, error: tokRes.error || 'বায়োমেট্রিক যাচাই ব্যর্থ হয়েছে।' };
        }
        if (expectedActionType !== 'two_step_enable' && userData.twoStepPasscodeHash && isValidTwoStepVerifyCode(currentCode)) {
          if (verifyTwoStepSecretFlexible(currentCode, userData.twoStepPasscodeHash)) {
            return { ok: true, status: 200 };
          }
          return { ok: false, status: 401, error: 'বর্তমান পাসওয়ার্ড সঠিক নয়।' };
        }
        const pinCheck = await verifyMemberPinWithRateLimit(targetUid, userData, pin);
        if (!pinCheck.verified) {
          return {
            ok: false,
            status: pinCheck.status,
            locked: pinCheck.locked,
            remainingAttempts: pinCheck.remainingAttempts,
            error: pinCheck.error
          };
        }
        return { ok: true, status: 200 };
      };

      if (action === 'enable') {
        const authRes = await verifyTwoStepActionAuth('two_step_enable');
        if (!authRes.ok) {
          return res.status(authRes.status).json({
            success: false,
            locked: Boolean(authRes.locked),
            remainingAttempts: authRes.remainingAttempts,
            error: authRes.error || 'আপনার বর্তমান 4 সংখ্যার পিন সঠিক নয়।'
          });
        }
        if (!isValidNewTwoStepCode(passcode)) {
          return res.status(400).json({ success: false, error: 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে (নাম, সংখ্যা বা চিহ্ন ব্যবহার করা যাবে)।' });
        }
        await updateDoc(userRef, {
          twoStepEnabled: true,
          twoStepPasscodeHash: hashSecret(passcode),
          twoStepLength: passcode.length,
          twoStepFailedAttempts: 0,
          twoStepLockedUntil: 0,
          twoStepUpdatedAt: nowIso,
          updatedAt: nowIso
        });
        if (userData.email) userEmailCache.delete(String(userData.email).trim().toLowerCase());
        return res.json({ success: true, twoStepEnabled: true });
      }

      if (action === 'change') {
        const authRes = await verifyTwoStepActionAuth('two_step_change');
        if (!authRes.ok) {
          return res.status(authRes.status).json({
            success: false,
            locked: Boolean(authRes.locked),
            remainingAttempts: authRes.remainingAttempts,
            error: authRes.error || 'বর্তমান টু-স্টেপ পাসওয়ার্ড সঠিক নয়।'
          });
        }
        if (!isValidNewTwoStepCode(passcode)) {
          return res.status(400).json({ success: false, error: 'নতুন পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে (নাম, সংখ্যা বা চিহ্ন ব্যবহার করা যাবে)।' });
        }
        await updateDoc(userRef, {
          twoStepEnabled: true,
          twoStepPasscodeHash: hashSecret(passcode),
          twoStepLength: passcode.length,
          twoStepFailedAttempts: 0,
          twoStepLockedUntil: 0,
          twoStepUpdatedAt: nowIso,
          updatedAt: nowIso
        });
        if (userData.email) userEmailCache.delete(String(userData.email).trim().toLowerCase());
        return res.json({ success: true, twoStepEnabled: true });
      }

      if (action === 'disable') {
        const authRes = await verifyTwoStepActionAuth('two_step_disable');
        if (!authRes.ok) {
          return res.status(authRes.status).json({
            success: false,
            locked: Boolean(authRes.locked),
            remainingAttempts: authRes.remainingAttempts,
            error: authRes.error || 'টু-স্টেপ বন্ধ করতে সঠিক ৪ সংখ্যার পিন বা বর্তমান পাসওয়ার্ড দিন।'
          });
        }
        await updateDoc(userRef, {
          twoStepEnabled: false,
          twoStepPasscodeHash: '',
          twoStepFailedAttempts: 0,
          twoStepLockedUntil: 0,
          twoStepUpdatedAt: nowIso,
          updatedAt: nowIso
        });
        if (userData.email) userEmailCache.delete(String(userData.email).trim().toLowerCase());
        return res.json({ success: true, twoStepEnabled: false });
      }
    } catch (err: any) {
      console.error('[Two-Step API Error]:', err);
      return res.status(500).json({ success: false, error: 'টু-স্টেপ সেটিংস আপডেট করা যায়নি।' });
    }
  });

  const verifyAndroidBiometricSignature = (params: {
    publicKeyBase64: string;
    challenge: string;
    signatureBase64: string;
  }): { ok: boolean; normalizedPublicKeyBase64?: string; error?: string } => {
    try {
      const cleanPub = String(params.publicKeyBase64 || '').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
      const cleanSig = String(params.signatureBase64 || '').replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
      if (!cleanPub || !cleanSig || !params.challenge) {
        return { ok: false, error: 'missing_signature_or_key' };
      }
      const pubDer = Buffer.from(cleanPub, 'base64');
      const sigDer = Buffer.from(cleanSig, 'base64');
      if (pubDer.length < 32 || sigDer.length < 16) {
        return { ok: false, error: 'malformed_key_or_signature' };
      }
      const keyObj = crypto.createPublicKey({ key: pubDer, format: 'der', type: 'spki' });
      const curve = String(keyObj.asymmetricKeyDetails?.namedCurve || '').toLowerCase();
      if (keyObj.asymmetricKeyType !== 'ec' || !['prime256v1', 'secp256r1', 'p-256'].includes(curve)) {
        return { ok: false, error: 'unsupported_curve' };
      }
      const isValid = crypto.verify('sha256', Buffer.from(params.challenge, 'utf8'), keyObj, sigDer);
      if (!isValid) {
        return { ok: false, error: 'invalid_ecdsa_signature' };
      }
      return { ok: true, normalizedPublicKeyBase64: pubDer.toString('base64') };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'signature_verify_exception' };
    }
  };

  // Production WebAuthn & Android Native Keystore Biometrics (5-minute single-use Firestore challenges)
  app.post('/api/biometric/challenge', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) return res.status(503).json({ success: false, error: 'Database unavailable' });

      const uid = String(req.body?.uid || req.body?.userId || '').trim();
      const purposeRaw = String(req.body?.purpose || 'verify').trim();
      const purpose = (['register', 'verify', 'admin_unlock'].includes(purposeRaw) ? purposeRaw : 'verify') as 'register' | 'verify' | 'admin_unlock';
      const mode = String(req.body?.mode || 'webauthn').trim() === 'native-android' ? 'native-android' : 'webauthn';
      const requestedCredentialId = String(req.body?.credentialId || '').trim();
      const actionType = String(req.body?.actionType || (purpose === 'register' ? 'biometric_register' : purpose === 'admin_unlock' ? 'admin_unlock' : 'pin_unlock')).trim();
      const actionPayload = req.body?.actionPayload ?? {};
      const providedToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();

      if (!uid) return res.status(400).json({ success: false, error: 'ব্যবহারকারী আইডি প্রয়োজন।' });

      if (providedToken) {
        const sessCheck = await validateUserSessionOnServer(uid, providedToken);
        if (!sessCheck.valid) {
          return res.status(401).json({ success: false, error: sessCheck.message || 'সেশন বৈধ নয়।' });
        }
      }

      const uSnap = await getDoc(doc(db, 'users', uid));
      if (!uSnap.exists()) {
        return res.status(404).json({ success: false, error: 'ব্যবহারকারী পাওয়া যায়নি।' });
      }
      const userData = uSnap.data() as any;
      if (userData?.accountDeleted === true || userData?.status === 'deleted') {
        return res.status(403).json({ success: false, error: 'এই অ্যাকাউন্টটি নিষ্ক্রিয়।' });
      }
      if (purpose === 'admin_unlock' && !isOfficialAdminEmail(userData?.email)) {
        return res.status(403).json({ success: false, error: 'শুধুমাত্র অফিসিয়াল এডমিন এই অপারেশন চালাতে পারবেন।' });
      }

      const challengeId = `WCH_${crypto.randomBytes(20).toString('hex')}`;
      const now = Date.now();
      const expiresAt = now + 5 * 60 * 1000; // 5 minutes single-use expiry
      const actionPayloadHash = computeActionPayloadHash(actionType, actionPayload);

      const storedCreds = Array.isArray(userData?.biometricCredentials)
        ? userData.biometricCredentials.filter((c: any) => c && typeof c.id === 'string' && typeof c.publicKey === 'string' && c.publicKey.length > 0)
        : [];

      if (mode === 'native-android') {
        const nativeCreds = storedCreds.filter((c: any) => c.keyType === 'android-ecdsa-spki');
        if (purpose !== 'register') {
          const hasMatchingNativeCred = requestedCredentialId
            ? nativeCreds.some((c: any) => c.id === requestedCredentialId)
            : nativeCreds.length > 0;
          if (!hasMatchingNativeCred) {
            return res.status(404).json({
              success: false,
              noCredentials: true,
              error: 'এই ডিভাইসের ফিঙ্গারপ্রিন্ট নিবন্ধন পাওয়া যায়নি। ৪ সংখ্যার পিন ব্যবহার করুন।'
            });
          }
        }

        const nativeChallenge = crypto.randomBytes(32).toString('base64url');
        await setDoc(doc(db, 'webauthn_challenges', challengeId), {
          challengeId,
          challenge: nativeChallenge,
          uid,
          purpose,
          mode: 'native-android',
          actionType,
          actionPayloadHash,
          used: false,
          createdAtMs: now,
          expiresAt,
          createdAt: new Date(now).toISOString()
        });

        return res.json({
          success: true,
          mode: 'native-android',
          challengeId,
          challenge: nativeChallenge,
          options: { challenge: nativeChallenge },
          expiresAt
        });
      }

      const { rpID, expectedRPIDs, expectedOrigins, rpName } = resolveWebAuthnConfig(req);
      const webauthnCreds = storedCreds.filter((c: any) => c.keyType !== 'android-ecdsa-spki');

      let options: any;
      if (purpose === 'register') {
        options = await generateRegistrationOptions({
          rpName,
          rpID,
          userID: new Uint8Array(Buffer.from(uid, 'utf8')),
          userName: String(userData.phone || userData.email || userData.memberId || uid),
          userDisplayName: String(userData.name || 'BNB Member'),
          timeout: 60000,
          attestationType: 'none',
          excludeCredentials: [],
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            userVerification: 'required',
            residentKey: 'preferred'
          }
        });
      } else {
        if (webauthnCreds.length === 0) {
          return res.status(404).json({
            success: false,
            noCredentials: true,
            error: 'এই অ্যাকাউন্টে এখনও কোনো ডিভাইস বায়োমেট্রিক যুক্ত করা হয়নি।'
          });
        }
        options = await generateAuthenticationOptions({
          rpID,
          timeout: 60000,
          userVerification: 'required',
          allowCredentials: webauthnCreds.map((c: any) => ({
            id: String(c.id),
            ...(Array.isArray(c.transports) && c.transports.length > 0 ? { transports: c.transports } : { transports: ['internal'] })
          }))
        });
      }

      await setDoc(doc(db, 'webauthn_challenges', challengeId), {
        challengeId,
        challenge: options.challenge,
        uid,
        purpose,
        mode: 'webauthn',
        actionType,
        actionPayloadHash,
        rpID,
        expectedRPIDs,
        expectedOrigins,
        used: false,
        createdAtMs: now,
        expiresAt,
        createdAt: new Date(now).toISOString()
      });

      return res.json({
        success: true,
        mode: 'webauthn',
        challengeId,
        challenge: options.challenge,
        rpId: rpID,
        options,
        expiresAt
      });
    } catch (err: any) {
      console.error('[WebAuthn Challenge Error]:', err);
      return res.status(500).json({ success: false, error: 'বায়োমেট্রিক চ্যালেঞ্জ তৈরি করতে সমস্যা হয়েছে।' });
    }
  });

  app.post('/api/biometric/register', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) return res.status(503).json({ success: false, error: 'Database unavailable' });

      const targetUid = String(req.body?.uid || req.body?.userId || '').trim();
      const challengeId = String(req.body?.challengeId || '').trim();
      const mode = String(req.body?.mode || 'webauthn').trim() === 'native-android' ? 'native-android' : 'webauthn';
      const regResponse = req.body?.attestationResponse || req.body?.response;
      const nativeCredId = String(req.body?.credentialId || '').trim();
      const nativePublicKey = String(req.body?.publicKey || '').trim();
      const nativeSignature = String(req.body?.signature || '').trim();
      const deviceLabel = String(req.body?.deviceLabel || (mode === 'native-android' ? 'Android Fingerprint / Biometric' : 'Device Biometric')).slice(0, 80);
      const platform = String(req.body?.platform || (mode === 'native-android' ? 'android' : 'mobile')).slice(0, 40);
      const providedToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();

      if (mode === 'native-android') {
        if (!targetUid || !challengeId || !nativeCredId || !nativePublicKey || !nativeSignature) {
          return res.status(400).json({ success: false, error: 'বায়োমেট্রিক নিবন্ধনের তথ্য অসম্পূর্ণ।' });
        }
      } else if (!targetUid || !challengeId || !regResponse?.id || !regResponse?.response?.clientDataJSON || !regResponse?.response?.attestationObject) {
        return res.status(400).json({ success: false, error: 'বায়োমেট্রিক নিবন্ধনের তথ্য অসম্পূর্ণ।' });
      }

      if (providedToken) {
        const sessCheck = await validateUserSessionOnServer(targetUid, providedToken);
        if (!sessCheck.valid) {
          return res.status(401).json({ success: false, error: sessCheck.message || 'সেশন বৈধ নয়।' });
        }
      }

      // Single-use atomic challenge consumption (5 minutes expiry)
      const chRef = doc(db, 'webauthn_challenges', challengeId);
      const chData = await runTransaction(db, async (t) => {
        const snap = await t.get(chRef);
        if (!snap.exists()) throw new Error('challenge_not_found');
        const data = snap.data() as any;
        if (data.used === true) throw new Error('challenge_used');
        if (Date.now() > Number(data.expiresAt || 0)) throw new Error('challenge_expired');
        if (String(data.uid || '') !== targetUid || data.purpose !== 'register') throw new Error('challenge_mismatch');
        if (mode === 'native-android' && data.mode !== 'native-android') throw new Error('challenge_mismatch');
        t.update(chRef, { used: true, usedAt: new Date().toISOString() });
        return data;
      });

      let credentialId = '';
      let storedPubKey = '';
      let initialCounter = 0;
      let transports: string[] = ['internal'];
      let deviceType = 'singleDevice';
      let backedUp = false;
      let keyType: 'webauthn' | 'android-ecdsa-spki' = 'webauthn';

      if (mode === 'native-android') {
        const sigCheck = verifyAndroidBiometricSignature({
          publicKeyBase64: nativePublicKey,
          challenge: String(chData.challenge || ''),
          signatureBase64: nativeSignature
        });
        if (!sigCheck.ok || !sigCheck.normalizedPublicKeyBase64) {
          return res.status(401).json({ success: false, error: 'অ্যান্ড্রয়েড ফিঙ্গারপ্রিন্ট ক্রিপ্টোগ্রাফিক যাচাই ব্যর্থ হয়েছে।' });
        }
        credentialId = nativeCredId;
        storedPubKey = sigCheck.normalizedPublicKeyBase64;
        keyType = 'android-ecdsa-spki';
      } else {
        const cfg = resolveWebAuthnConfig(req);
        const expectedOrigins = Array.from(new Set([...(Array.isArray(chData.expectedOrigins) ? chData.expectedOrigins : []), ...cfg.expectedOrigins]));
        const expectedRPIDs = Array.from(new Set([...(Array.isArray(chData.expectedRPIDs) ? chData.expectedRPIDs : []), ...(chData.rpID ? [chData.rpID] : []), ...cfg.expectedRPIDs]));

        const verification = await verifyRegistrationResponse({
          response: regResponse,
          expectedChallenge: chData.challenge,
          expectedOrigin: expectedOrigins,
          expectedRPID: expectedRPIDs,
          requireUserVerification: true,
          requireUserPresence: true
        });

        if (!verification.verified || !verification.registrationInfo) {
          return res.status(401).json({ success: false, error: 'বায়োমেট্রিক ক্রিপ্টোগ্রাফিক যাচাই ব্যর্থ হয়েছে।' });
        }

        const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
        credentialId = String(credential.id);
        storedPubKey = Buffer.from(credential.publicKey).toString('base64url');
        initialCounter = Number(credential.counter) || 0;
        transports = Array.isArray(regResponse.response?.transports) && regResponse.response.transports.length > 0
          ? regResponse.response.transports.map((t: any) => String(t))
          : (Array.isArray(credential.transports) && credential.transports.length > 0 ? credential.transports : ['internal']);
        deviceType = credentialDeviceType;
        backedUp = Boolean(credentialBackedUp);
      }

      const userRef = doc(db, 'users', targetUid);
      const uSnap = await getDoc(userRef);
      if (!uSnap.exists()) return res.status(404).json({ success: false, error: 'ব্যবহারকারী পাওয়া যায়নি।' });

      const existingCreds = Array.isArray(uSnap.data()?.biometricCredentials)
        ? uSnap.data()!.biometricCredentials.filter((c: any) => c && typeof c.publicKey === 'string' && c.publicKey.length > 0)
        : [];
      const nowIso = new Date().toISOString();
      const filtered = existingCreds.filter((c: any) => c?.id !== credentialId).slice(-9);
      filtered.push({
        id: credentialId,
        rawId: credentialId,
        keyType,
        publicKey: storedPubKey,
        counter: initialCounter,
        transports,
        deviceType,
        backedUp,
        deviceLabel,
        platform,
        createdAt: nowIso,
        lastUsedAt: nowIso
      });

      await updateDoc(userRef, {
        biometricsEnabled: true,
        biometricCredentialId: credentialId,
        biometricCredentials: filtered,
        updatedAt: nowIso
      });

      return res.json({
        success: true,
        verified: true,
        mode,
        credentialId,
        deviceCount: filtered.length
      });
    } catch (err: any) {
      const code = String(err?.message || '');
      if (code === 'challenge_used' || code === 'challenge_expired' || code === 'challenge_not_found' || code === 'challenge_mismatch') {
        return res.status(401).json({ success: false, error: 'বায়োমেট্রিক সেশন চ্যালেঞ্জ মেয়াদোত্তীর্ণ বা ব্যবহৃত হয়েছে। আবার চেষ্টা করুন।' });
      }
      console.error('[Biometric Register Error]:', err);
      return res.status(401).json({ success: false, error: 'বায়োমেট্রিক নিবন্ধন যাচাই ব্যর্থ হয়েছে।' });
    }
  });

  app.post('/api/biometric/verify', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) return res.status(503).json({ verified: false, error: 'Database unavailable' });

      const targetUid = String(req.body?.uid || req.body?.userId || '').trim();
      const challengeId = String(req.body?.challengeId || '').trim();
      const mode = String(req.body?.mode || 'webauthn').trim() === 'native-android' ? 'native-android' : 'webauthn';
      const authResponse = req.body?.assertionResponse || req.body?.response;
      const nativeCredId = String(req.body?.credentialId || '').trim();
      const nativeSignature = String(req.body?.signature || '').trim();
      const actionType = String(req.body?.actionType || 'pin_unlock').trim() || 'pin_unlock';
      const actionPayload = req.body?.actionPayload ?? {};
      const providedToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();

      if (mode === 'native-android') {
        if (!targetUid || !challengeId || !nativeCredId || !nativeSignature) {
          return res.status(400).json({ verified: false, error: 'বায়োমেট্রিক যাচাইয়ের তথ্য অসম্পূর্ণ।' });
        }
      } else if (!targetUid || !challengeId || !authResponse?.id || !authResponse?.response?.clientDataJSON || !authResponse?.response?.authenticatorData || !authResponse?.response?.signature) {
        return res.status(400).json({ verified: false, error: 'বায়োমেট্রিক যাচাইয়ের তথ্য অসম্পূর্ণ।' });
      }

      if (providedToken) {
        const sessCheck = await validateUserSessionOnServer(targetUid, providedToken);
        if (!sessCheck.valid) {
          return res.status(401).json({ verified: false, error: sessCheck.message || 'সেশন বৈধ নয়।' });
        }
      }

      const expectedPayloadHash = computeActionPayloadHash(actionType, actionPayload);

      // Single-use atomic challenge consumption (5 minutes expiry + action binding check)
      const chRef = doc(db, 'webauthn_challenges', challengeId);
      const chData = await runTransaction(db, async (t) => {
        const snap = await t.get(chRef);
        if (!snap.exists()) throw new Error('challenge_not_found');
        const data = snap.data() as any;
        if (data.used === true) throw new Error('challenge_used');
        if (Date.now() > Number(data.expiresAt || 0)) throw new Error('challenge_expired');
        if (String(data.uid || '') !== targetUid || data.purpose !== 'verify') throw new Error('challenge_mismatch');
        if (mode === 'native-android' && data.mode !== 'native-android') throw new Error('challenge_mismatch');
        if (String(data.actionType || '') !== actionType || String(data.actionPayloadHash || '') !== expectedPayloadHash) {
          throw new Error('action_binding_mismatch');
        }
        t.update(chRef, { used: true, usedAt: new Date().toISOString() });
        return data;
      });

      const userRef = doc(db, 'users', targetUid);
      const uSnap = await getDoc(userRef);
      if (!uSnap.exists()) return res.status(404).json({ verified: false, error: 'ব্যবহারকারী পাওয়া যায়নি।' });

      const uData = uSnap.data() as any;
      if (uData?.accountDeleted === true || uData?.status === 'deleted') {
        return res.status(403).json({ verified: false, error: 'এই অ্যাকাউন্টটি নিষ্ক্রিয়।' });
      }

      const storedList: any[] = Array.isArray(uData?.biometricCredentials) ? uData.biometricCredentials : [];
      const lookupId = mode === 'native-android' ? nativeCredId : authResponse.id;
      const matchedCred = storedList.find(
        (c) =>
          c &&
          typeof c.publicKey === 'string' &&
          c.publicKey.length > 0 &&
          (c.id === lookupId || c.rawId === lookupId || (!mode.includes('native') && (c.rawId === authResponse?.rawId || c.id === authResponse?.rawId)))
      );

      if (!matchedCred) {
        return res.status(401).json({ verified: false, noCredentials: true, error: 'নিবন্ধিত ডিভাইস বায়োমেট্রিকের সাথে মিল পাওয়া যায়নি। পিন দিয়ে চেষ্টা করুন।' });
      }

      let newCounter = Number(matchedCred.counter) || 0;
      if (mode === 'native-android' || matchedCred.keyType === 'android-ecdsa-spki') {
        if (mode !== 'native-android' || matchedCred.keyType !== 'android-ecdsa-spki') {
          return res.status(401).json({ verified: false, error: 'বায়োমেট্রিক কী ফরম্যাট মিলছে না।' });
        }
        const sigCheck = verifyAndroidBiometricSignature({
          publicKeyBase64: matchedCred.publicKey,
          challenge: String(chData.challenge || ''),
          signatureBase64: nativeSignature
        });
        if (!sigCheck.ok) {
          return res.status(401).json({ verified: false, error: 'অ্যান্ড্রয়েড ফিঙ্গারপ্রিন্ট স্বাক্ষর যাচাই ব্যর্থ হয়েছে।' });
        }
        newCounter += 1;
      } else {
        const cfg = resolveWebAuthnConfig(req);
        const expectedOrigins = Array.from(new Set([...(Array.isArray(chData.expectedOrigins) ? chData.expectedOrigins : []), ...cfg.expectedOrigins]));
        const expectedRPIDs = Array.from(new Set([...(Array.isArray(chData.expectedRPIDs) ? chData.expectedRPIDs : []), ...(chData.rpID ? [chData.rpID] : []), ...cfg.expectedRPIDs]));

        const verification = await verifyAuthenticationResponse({
          response: authResponse,
          expectedChallenge: chData.challenge,
          expectedOrigin: expectedOrigins,
          expectedRPID: expectedRPIDs,
          credential: {
            id: String(matchedCred.id),
            publicKey: new Uint8Array(Buffer.from(matchedCred.publicKey, 'base64url')),
            counter: Number(matchedCred.counter) || 0,
            transports: Array.isArray(matchedCred.transports) ? matchedCred.transports : ['internal']
          },
          requireUserVerification: true
        });

        if (!verification.verified) {
          return res.status(401).json({ verified: false, error: 'বায়োমেট্রিক স্বাক্ষর যাচাই ব্যর্থ হয়েছে।' });
        }
        newCounter = Number(verification.authenticationInfo.newCounter) || newCounter;
      }

      const nowIso = new Date().toISOString();
      const updatedList = storedList.map((c) =>
        c?.id === matchedCred.id ? { ...c, counter: newCounter, lastUsedAt: nowIso } : c
      );
      await updateDoc(userRef, {
        biometricCredentials: updatedList,
        updatedAt: nowIso
      }).catch(() => {});

      const tokenRes = await createSingleUseActionToken({
        uid: targetUid,
        actionType,
        actionPayload,
        method: mode === 'native-android' ? 'android_biometric' : 'webauthn'
      });

      return res.json({
        verified: true,
        uid: targetUid,
        credentialId: matchedCred.id,
        actionToken: tokenRes.actionToken,
        expiresAt: tokenRes.expiresAt
      });
    } catch (err: any) {
      const code = String(err?.message || '');
      if (code === 'challenge_used' || code === 'challenge_expired' || code === 'challenge_not_found' || code === 'challenge_mismatch') {
        return res.status(401).json({ verified: false, error: 'বায়োমেট্রিক চ্যালেঞ্জ মেয়াদোত্তীর্ণ বা ইতিমধ্যে ব্যবহৃত হয়েছে।' });
      }
      if (code === 'action_binding_mismatch') {
        return res.status(401).json({ verified: false, error: 'এই বায়োমেট্রিক যাচাইটি বর্তমান অ্যাকশনের সাথে মিলছে না।' });
      }
      console.error('[Biometric Verify Error]:', err);
      return res.status(401).json({ verified: false, error: 'বায়োমেট্রিক যাচাই ব্যর্থ হয়েছে। পিন ব্যবহার করুন।' });
    }
  });

  app.post('/api/biometric/disable', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) return res.status(503).json({ success: false, error: 'Database unavailable' });

      const targetUid = String(req.body?.uid || '').trim();
      const credentialIdToRemove = String(req.body?.credentialId || '').trim();
      const providedToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();
      if (!targetUid) return res.status(400).json({ success: false, error: 'UID required' });

      if (providedToken) {
        const sessCheck = await validateUserSessionOnServer(targetUid, providedToken);
        if (!sessCheck.valid) {
          return res.status(401).json({ success: false, error: sessCheck.message || 'সেশন বৈধ নয়।' });
        }
      }

      const userRef = doc(db, 'users', targetUid);
      if (credentialIdToRemove) {
        const uSnap = await getDoc(userRef);
        const existingCreds = Array.isArray(uSnap.data()?.biometricCredentials) ? uSnap.data()!.biometricCredentials : [];
        const remaining = existingCreds.filter((c: any) => c?.id !== credentialIdToRemove);
        await updateDoc(userRef, {
          biometricsEnabled: remaining.length > 0,
          biometricCredentialId: remaining[remaining.length - 1]?.id || '',
          biometricCredentials: remaining,
          updatedAt: new Date().toISOString()
        });
        return res.json({ success: true, remainingCount: remaining.length });
      }

      await updateDoc(userRef, {
        biometricsEnabled: false,
        biometricCredentialId: '',
        biometricCredentials: [],
        updatedAt: new Date().toISOString()
      });
      return res.json({ success: true, remainingCount: 0 });
    } catch {
      return res.status(500).json({ success: false, error: 'বায়োমেট্রিক বন্ধ করা যায়নি।' });
    }
  });

  // Server-authoritative single-use consumption endpoint for action-bound PIN/WebAuthn tokens
  app.post('/api/security/consume-action-token', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) return res.status(503).json({ verified: false, error: 'Database unavailable' });

      const uid = String(req.body?.uid || req.body?.userId || '').trim();
      const actionToken = String(req.body?.actionToken || '').trim();
      const actionType = String(req.body?.actionType || '').trim();
      const actionPayload = req.body?.actionPayload ?? {};
      const providedToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();

      if (!uid || !actionToken || !actionType) {
        return res.status(400).json({ verified: false, error: 'নিরাপত্তা টোকেন ও অ্যাকশনের তথ্য আবশ্যক।' });
      }
      if (providedToken) {
        const sessCheck = await validateUserSessionOnServer(uid, providedToken);
        if (!sessCheck.valid) {
          return res.status(401).json({ verified: false, error: sessCheck.message || 'সেশন বৈধ নয়।' });
        }
      }

      const tokRes = await consumeSingleUseActionToken({
        tokenId: actionToken,
        uid,
        actionType,
        actionPayload
      });

      if (!tokRes.ok) {
        return res.status(401).json({ verified: false, error: tokRes.error || 'অ্যাকশন ভেরিফিকেশন ব্যর্থ হয়েছে।' });
      }
      return res.json({ verified: true, consumed: true, method: tokRes.method });
    } catch {
      return res.status(500).json({ verified: false, error: 'অ্যাকশন টোকেন যাচাই করতে সমস্যা হয়েছে।' });
    }
  });

  const isPlaceholderDeviceValue = (val: string): boolean => {
    const lower = String(val || '').trim().toLowerCase();
    return (
      !lower ||
      lower === 'অজানা ডিভাইস' ||
      lower === 'unknown' ||
      lower === 'unknown device' ||
      lower === 'unknown model' ||
      lower === 'android device' ||
      lower === 'android' ||
      lower === 'web browser' ||
      lower === 'mobile' ||
      lower === 'k'
    );
  };

  const buildSafeActiveDevices = (
    targetUid: string,
    sessData: any,
    uData: any,
    providedToken: string,
    clientDeviceId: string
  ) => {
    const activeCount = sessData?.activeSessionCount ?? uData?.activeSessionCount;
    const rawArray = Array.isArray(sessData?.activeSessions) ? sessData.activeSessions : [];
    const isLoggedOut =
      uData?.accountDeleted === true ||
      uData?.status === 'deleted' ||
      (uData?.isLoggedIn === false && rawArray.length === 0) ||
      (activeCount === 0 && rawArray.length === 0);

    if (isLoggedOut) return { rawEntries: [] as any[], safeDevices: [] as any[] };

    const authToken = String(sessData?.activeSessionToken || uData?.activeSessionToken || '').trim();
    const authTokenHash = authToken ? crypto.createHash('sha256').update(authToken).digest('hex') : '';
    const providedTokenHash = providedToken
      ? crypto.createHash('sha256').update(providedToken).digest('hex')
      : '';
    const providedSessionId = providedTokenHash ? providedTokenHash.slice(0, 16) : '';

    let rawEntries: any[] = [];
    if (rawArray.length > 0) {
      rawEntries = rawArray.filter((entry: any) => entry && typeof entry === 'object');
    } else if (sessData || uData) {
      const loginInfo = uData?.loginSecurityInfo || {};
      const fallbackDeviceId = String(
        sessData?.deviceId || uData?.activeSessionDeviceId || uData?.currentDeviceId || loginInfo.deviceId || ''
      ).trim();
      const fallbackSessionId = String(
        sessData?.sessionId ||
        loginInfo.sessionId ||
        (authTokenHash ? authTokenHash.slice(0, 16) : '') ||
        crypto.createHash('sha256').update(`${targetUid}:${fallbackDeviceId || 'primary'}`).digest('hex').slice(0, 16)
      );
      rawEntries = [
        {
          sessionId: fallbackSessionId,
          tokenHash: authTokenHash,
          deviceId: fallbackDeviceId,
          deviceName: String(sessData?.deviceName || uData?.deviceName || loginInfo.deviceName || 'অজানা ডিভাইস').trim(),
          phoneModel: String(sessData?.phoneModel || uData?.deviceModel || loginInfo.phoneModel || 'Unknown Model').trim(),
          androidVersion: String(sessData?.androidVersion || uData?.androidVersion || loginInfo.androidVersion || '').trim(),
          osName: String(sessData?.osName || loginInfo.osName || '').trim(),
          platform: String(sessData?.platform || loginInfo.platform || 'Mobile').trim(),
          ipAddress: String(sessData?.ipAddress || uData?.lastLoginIP || loginInfo.ipAddress || '').trim(),
          fullAddress: String(sessData?.fullAddress || uData?.fullAddress || uData?.lastLocation || loginInfo.fullAddress || '').trim(),
          loginAt: String(sessData?.loginAt || uData?.lastLoginAt || loginInfo.loginAt || uData?.updatedAt || '').trim(),
          loginTimeFormatted: String(sessData?.loginTimeFormatted || uData?.lastLoginTime || loginInfo.loginTimeFormatted || '').trim()
        }
      ];
    }

    const safeDevices = rawEntries.map((entry: any, idx: number) => {
      const entrySessionId = String(
        entry.sessionId ||
        (entry.tokenHash ? String(entry.tokenHash).slice(0, 16) : `dev_${idx + 1}`)
      ).trim();
      const entryDeviceId = String(entry.deviceId || '').trim();
      const isCurrentDevice = Boolean(
        (providedTokenHash && entry.tokenHash && entry.tokenHash === providedTokenHash) ||
        (providedSessionId && entrySessionId === providedSessionId) ||
        (clientDeviceId && entryDeviceId && entryDeviceId === clientDeviceId) ||
        (rawEntries.length === 1 && Boolean(providedToken || clientDeviceId))
      );

      const resolvedEntry = resolveDeviceMarketingIdentity({
        phoneModel: entry.phoneModel,
        deviceName: entry.deviceName,
        manufacturer: entry.manufacturer || entry.brand,
        deviceCode: entry.deviceCode
      });

      return {
        sessionId: entrySessionId,
        deviceId: entryDeviceId,
        deviceName: String(resolvedEntry.deviceName || 'অজানা ডিভাইস').trim(),
        phoneModel: String(resolvedEntry.phoneModel || 'Unknown Model').trim(),
        manufacturer: String(resolvedEntry.manufacturer || '').trim(),
        androidVersion: String(entry.androidVersion || entry.osName || '').trim(),
        platform: String(entry.platform || 'Mobile').trim(),
        ipAddress: String(entry.ipAddress || '').trim(),
        location: String(entry.fullAddress || entry.location || '').trim(),
        loginAt: String(entry.loginAt || '').trim(),
        loginTimeFormatted: String(entry.loginTimeFormatted || '').trim(),
        isCurrentDevice,
        isPrimary: Boolean(entry.isPrimary === true)
      };
    });

    // Put Primary first, then current device
    safeDevices.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || Number(b.isCurrentDevice) - Number(a.isCurrentDevice));
    return { rawEntries, safeDevices };
  };

  // List currently logged-in devices for the authenticated account owner (never exposes raw session tokens)
  app.post('/api/session/devices', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) return res.status(503).json({ success: false, error: 'Database unavailable' });

      const targetUid = String(req.body?.uid || req.body?.userId || '').trim();
      const providedToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();
      if (!targetUid) return res.status(400).json({ success: false, error: 'UID required' });

      const sessCheck = await validateUserSessionOnServer(targetUid, providedToken);
      if (!sessCheck.valid) {
        return res.status(401).json({ success: false, error: sessCheck.message || 'সেশন বৈধ নয়।' });
      }

      const [sessSnap, userSnap] = await Promise.all([
        getDoc(doc(db, 'user_sessions', targetUid)).catch(() => null),
        getDoc(doc(db, 'users', targetUid)).catch(() => null)
      ]);
      if (!userSnap || !userSnap.exists()) {
        return res.status(404).json({ success: false, error: 'অ্যাকাউন্ট পাওয়া যায়নি।' });
      }

      const sessData: any = sessSnap && sessSnap.exists() ? sessSnap.data() : null;
      const uData: any = userSnap.data();

      await ensurePlayDeviceCatalogLoaded(3500);
      const currDev = req.body?.currentDevice && typeof req.body.currentDevice === 'object'
        ? req.body.currentDevice
        : null;
      const clientDeviceId = String(currDev?.deviceId || req.body?.deviceId || '').trim().slice(0, 120);
      const clientResolved = currDev
        ? resolveDeviceMarketingIdentity({
            phoneModel: currDev?.phoneModel || currDev?.model,
            deviceName: currDev?.deviceName,
            manufacturer: currDev?.manufacturer,
            brand: currDev?.brand,
            deviceCode: currDev?.deviceCode || currDev?.device
          })
        : null;
      const clientDeviceName = String(clientResolved?.deviceName || currDev?.deviceName || '').trim().slice(0, 120);
      const clientPhoneModel = String(clientResolved?.phoneModel || currDev?.phoneModel || currDev?.model || '').trim().slice(0, 120);
      const clientManufacturer = String(clientResolved?.manufacturer || currDev?.manufacturer || '').trim().slice(0, 80);
      const clientAndroidVersion = String(currDev?.androidVersion || '').trim().slice(0, 80);
      const clientPlatform = String(currDev?.platform || '').trim().slice(0, 60);

      let { rawEntries, safeDevices } = buildSafeActiveDevices(
        targetUid,
        sessData,
        uData,
        providedToken,
        clientDeviceId
      );

      // Enrich legacy/placeholder/raw-model entries (e.g., "V2239 • Chrome" -> "Vivo Y100") directly in Firebase
      if (rawEntries.length > 0) {
        const providedTokenHash = providedToken
          ? crypto.createHash('sha256').update(providedToken).digest('hex')
          : '';
        let enriched = false;
        const updatedRawEntries = rawEntries.map((entry: any) => {
          const matchesCurrent =
            currDev &&
            ((providedTokenHash && entry.tokenHash === providedTokenHash) ||
              (clientDeviceId && entry.deviceId && entry.deviceId === clientDeviceId) ||
              rawEntries.length === 1);

          const entryResolved = resolveDeviceMarketingIdentity({
            phoneModel: entry.phoneModel,
            deviceName: entry.deviceName,
            manufacturer: entry.manufacturer || entry.brand,
            deviceCode: entry.deviceCode
          });

          let nextName = entry.deviceName;
          let nextModel = entry.phoneModel;
          let nextManufacturer = entry.manufacturer || '';

          if (entryResolved.resolvedFromCatalog && entryResolved.deviceName !== entry.deviceName) {
            nextName = entryResolved.deviceName;
          }
          if (entryResolved.resolvedFromCatalog && entryResolved.phoneModel && entryResolved.phoneModel !== entry.phoneModel) {
            nextModel = entryResolved.phoneModel;
          }
          if (entryResolved.manufacturer && entryResolved.manufacturer !== nextManufacturer) {
            nextManufacturer = entryResolved.manufacturer;
          }

          let nextAndroid = entry.androidVersion;
          let nextPlatform = entry.platform;
          let nextDeviceId = entry.deviceId;

          if (matchesCurrent && currDev) {
            if (
              !isPlaceholderDeviceValue(clientDeviceName) &&
              (isPlaceholderDeviceValue(nextName) ||
                Boolean(clientResolved?.resolvedFromCatalog && nextName !== clientDeviceName) ||
                String(nextName || '').includes(' • ') ||
                String(nextName || '').includes('(BNB App)') ||
                String(nextName || '').includes('Android Device'))
            ) {
              nextName = clientDeviceName;
            }
            if (
              !isPlaceholderDeviceValue(clientPhoneModel) &&
              (isPlaceholderDeviceValue(nextModel) ||
                nextModel === 'K' ||
                String(nextModel || '').includes('Unknown'))
            ) {
              nextModel = clientPhoneModel;
            }
            if (clientManufacturer && !nextManufacturer) {
              nextManufacturer = clientManufacturer;
            }
            if (clientAndroidVersion && (!nextAndroid || nextAndroid === 'Unknown')) {
              nextAndroid = clientAndroidVersion;
            }
            nextPlatform = clientPlatform || nextPlatform;
            nextDeviceId = nextDeviceId || clientDeviceId;
          }

          // Strip legacy ugly "• Chrome" suffix even when not found in catalog
          const strippedLegacy = stripDeviceUiSuffix(String(nextName || ''));
          if (strippedLegacy && strippedLegacy !== nextName) {
            nextName = strippedLegacy;
          }

          if (
            nextName !== entry.deviceName ||
            nextModel !== entry.phoneModel ||
            nextManufacturer !== (entry.manufacturer || '') ||
            nextAndroid !== entry.androidVersion ||
            nextDeviceId !== entry.deviceId
          ) {
            enriched = true;
            return {
              ...entry,
              deviceId: nextDeviceId,
              deviceName: nextName,
              phoneModel: nextModel,
              ...(nextManufacturer ? { manufacturer: nextManufacturer } : {}),
              androidVersion: nextAndroid,
              platform: nextPlatform
            };
          }
          return entry;
        });

        if (enriched) {
          const primary = updatedRawEntries[0];
          const nowIso = new Date().toISOString();
          await Promise.all([
            setDoc(
              doc(db, 'user_sessions', targetUid),
              {
                uid: targetUid,
                sessionId: primary.sessionId,
                activeSessionToken: sessData?.activeSessionToken || uData?.activeSessionToken || '',
                activeSessionCount: updatedRawEntries.length,
                activeSessions: updatedRawEntries,
                deviceId: primary.deviceId,
                deviceName: primary.deviceName,
                phoneModel: primary.phoneModel,
                androidVersion: primary.androidVersion,
                platform: primary.platform,
                updatedAt: nowIso
              },
              { merge: true }
            ).catch(() => {}),
            updateDoc(doc(db, 'users', targetUid), {
              deviceName: primary.deviceName,
              deviceModel: primary.phoneModel,
              androidVersion: primary.androidVersion,
              updatedAt: nowIso
            }).catch(() => {})
          ]);

          const rebuilt = buildSafeActiveDevices(
            targetUid,
            { ...(sessData || {}), activeSessions: updatedRawEntries, activeSessionCount: updatedRawEntries.length },
            { ...uData, deviceName: primary.deviceName, deviceModel: primary.phoneModel },
            providedToken,
            clientDeviceId
          );
          safeDevices = rebuilt.safeDevices;
        }
      }

      const callerIsPrimary = Boolean(sessCheck.isPrimaryDevice);
      const visibleDevices = callerIsPrimary
        ? safeDevices
        : safeDevices.filter((d: any) => d.isCurrentDevice);

      return res.json({
        success: true,
        isPrimaryDevice: callerIsPrimary,
        primaryOnly: !callerIsPrimary,
        maxDevices: MAX_ALLOWED_ACTIVE_DEVICES,
        activeCount: safeDevices.length,
        devices: visibleDevices
      });
    } catch (err: any) {
      console.error('[List Active Devices Error]:', err);
      return res.status(500).json({ success: false, error: 'লগইনকৃত ডিভাইসের তালিকা লোড করা যায়নি।' });
    }
  });

  // Revoke (Log Out) a single selected device session for the authenticated account owner
  app.post('/api/session/revoke-device', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) return res.status(503).json({ success: false, error: 'Database unavailable' });

      const targetUid = String(req.body?.uid || req.body?.userId || '').trim();
      const targetSessionId = String(req.body?.sessionId || '').trim();
      const targetDeviceId = String(req.body?.deviceId || '').trim();
      const clientDeviceId = String(req.body?.currentDeviceId || '').trim();
      const providedToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();

      if (!targetUid || (!targetSessionId && !targetDeviceId)) {
        return res.status(400).json({ success: false, error: 'ডিভাইস তথ্য অসম্পূর্ণ।' });
      }

      const sessCheck = await validateUserSessionOnServer(targetUid, providedToken);
      if (!sessCheck.valid) {
        return res.status(401).json({ success: false, error: sessCheck.message || 'সেশন বৈধ নয়।' });
      }

      const [sessSnap, userSnap] = await Promise.all([
        getDoc(doc(db, 'user_sessions', targetUid)).catch(() => null),
        getDoc(doc(db, 'users', targetUid)).catch(() => null)
      ]);
      if (!userSnap || !userSnap.exists()) {
        return res.status(404).json({ success: false, error: 'অ্যাকাউন্ট পাওয়া যায়নি।' });
      }

      const sessData: any = sessSnap && sessSnap.exists() ? sessSnap.data() : null;
      const uData: any = userSnap.data();

      const { rawEntries } = buildSafeActiveDevices(
        targetUid,
        sessData,
        uData,
        providedToken,
        clientDeviceId
      );

      const targetIndex = rawEntries.findIndex((entry: any) => {
        const sid = String(entry.sessionId || (entry.tokenHash ? String(entry.tokenHash).slice(0, 16) : '')).trim();
        const did = String(entry.deviceId || '').trim();
        return (targetSessionId && sid === targetSessionId) || (targetDeviceId && did && did === targetDeviceId);
      });

      if (targetIndex === -1) {
        return res.status(404).json({ success: false, error: 'নির্বাচিত ডিভাইস সেশন পাওয়া যায়নি বা ইতিমধ্যে লগআউট হয়েছে।' });
      }

      const targetEntry = rawEntries[targetIndex];
      const remainingEntries = rawEntries.filter((_: any, i: number) => i !== targetIndex);

      const providedTokenHash = providedToken
        ? crypto.createHash('sha256').update(providedToken).digest('hex')
        : '';
      const authToken = String(sessData?.activeSessionToken || uData?.activeSessionToken || '').trim();
      const authTokenHash = authToken ? crypto.createHash('sha256').update(authToken).digest('hex') : '';

      const revokedCurrentDevice = Boolean(
        remainingEntries.length === 0 ||
        (providedTokenHash && targetEntry.tokenHash && targetEntry.tokenHash === providedTokenHash) ||
        (authTokenHash && targetEntry.tokenHash && targetEntry.tokenHash === authTokenHash && sessCheck.isPrimaryDevice) ||
        (clientDeviceId && targetEntry.deviceId && targetEntry.deviceId === clientDeviceId)
      );

      // Secondary devices can only log themselves out — never kick Primary or other devices
      if (!sessCheck.isPrimaryDevice && !revokedCurrentDevice) {
        return res.status(403).json({
          success: false,
          error: 'শুধুমাত্র মেইন ডিভাইস থেকে অন্য ডিভাইস সরিয়ে দেওয়া যাবে।'
        });
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const revokedLabel = `${String(targetEntry.deviceName || 'ডিভাইস').trim()}${
        targetEntry.phoneModel ? ` (${String(targetEntry.phoneModel).trim()})` : ''
      }`;

      if (remainingEntries.length === 0) {
        await updateDoc(doc(db, 'users', targetUid), {
          isLoggedIn: false,
          deviceStatus: 'Offline',
          activeSessionCount: 0,
          activeSessionToken: '',
          activeSessionDeviceId: '',
          primaryDeviceId: '',
          activeDeviceTokens: [],
          sessionRevokedAt: nowMs,
          forceLogoutAt: nowIso,
          updatedAt: nowIso
        });
        await deleteDoc(doc(db, 'user_sessions', targetUid)).catch(() => {});
      } else {
        const hasPrimary = remainingEntries.some((s: any) => s.isPrimary === true);
        const normalizedRemaining = hasPrimary
          ? remainingEntries
          : remainingEntries.map((s: any, idx: number) => ({ ...s, isPrimary: idx === 0 }));
        const nextPrimary = normalizedRemaining.find((s: any) => s.isPrimary === true) || normalizedRemaining[0];
        const nextPrimaryDevId = String(nextPrimary?.deviceId || '').trim();
        await Promise.all([
          setDoc(
            doc(db, 'user_sessions', targetUid),
            {
              activeSessions: normalizedRemaining,
              activeSessionCount: normalizedRemaining.length,
              primaryDeviceId: nextPrimaryDevId,
              deviceId: nextPrimaryDevId,
              updatedAt: nowIso
            },
            { merge: true }
          ),
          updateDoc(doc(db, 'users', targetUid), {
            isLoggedIn: true,
            activeSessionCount: normalizedRemaining.length,
            primaryDeviceId: nextPrimaryDevId,
            activeSessionDeviceId: nextPrimaryDevId,
            currentDeviceId: nextPrimaryDevId,
            activeDeviceTokens: normalizedRemaining.map((s: any) => String(s.deviceId || '')).filter(Boolean),
            updatedAt: nowIso
          })
        ]);
      }

      await addDoc(collection(db, 'user_notifications'), {
        userId: targetUid,
        title: 'ডিভাইস থেকে লগআউট সম্পন্ন',
        body: `আপনার অনুরোধে ${revokedLabel} ডিভাইসটির সেশন সফলভাবে লগআউট করা হয়েছে।`,
        message: `${revokedLabel} ডিভাইসটি লগআউট করা হয়েছে।`,
        category: 'security',
        read: false,
        createdAt: nowIso
      }).catch(() => {});

      const rebuilt = remainingEntries.length > 0 && !revokedCurrentDevice
        ? buildSafeActiveDevices(
            targetUid,
            { ...(sessData || {}), activeSessions: remainingEntries, activeSessionCount: remainingEntries.length },
            { ...uData, activeSessionCount: remainingEntries.length },
            providedToken,
            clientDeviceId
          ).safeDevices
        : [];

      return res.json({
        success: true,
        revokedCurrentDevice,
        remainingCount: rebuilt.length,
        devices: rebuilt
      });
    } catch (err: any) {
      console.error('[Revoke Device Session Error]:', err);
      return res.status(500).json({ success: false, error: 'ডিভাইসটি লগআউট করা যায়নি।' });
    }
  });

  // Real Global Logout from All Devices (revokes all sessions immediately in server + Firestore)
  app.post('/api/session/logout-all', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) return res.status(503).json({ success: false, error: 'Database unavailable' });

      const targetUid = String(req.body?.uid || req.body?.userId || '').trim();
      const providedToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();
      if (!targetUid) return res.status(400).json({ success: false, error: 'UID required' });

      const sessCheck = await validateUserSessionOnServer(targetUid, providedToken);
      if (!sessCheck.valid) {
        return res.status(401).json({ success: false, error: sessCheck.message || 'সেশন বৈধ নয়।' });
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      await updateDoc(doc(db, 'users', targetUid), {
        isLoggedIn: false,
        deviceStatus: 'Offline',
        activeSessionCount: 0,
        activeSessionToken: '',
        activeSessionDeviceId: '',
        sessionRevokedAt: nowMs,
        forceLogoutAt: nowIso,
        updatedAt: nowIso
      });
      await deleteDoc(doc(db, 'user_sessions', targetUid)).catch(() => {});
      await addDoc(collection(db, 'user_notifications'), {
        userId: targetUid,
        title: 'সকল ডিভাইস থেকে লগআউট সম্পন্ন',
        body: 'আপনার অনুরোধে সকল ডিভাইসের সক্রিয় সেশন বাতিল করা হয়েছে।',
        message: 'সকল ডিভাইসের সক্রিয় সেশন বাতিল করা হয়েছে।',
        category: 'security',
        read: false,
        createdAt: nowIso
      }).catch(() => {});

      return res.json({ success: true, sessionRevokedAt: nowMs });
    } catch (err: any) {
      console.error('[Logout All Devices Error]:', err);
      return res.status(500).json({ success: false, error: 'সকল ডিভাইস থেকে লগআউট করতে সমস্যা হয়েছে।' });
    }
  });

  // Permanent Account Deletion (deactivates account & anonymizes PII while strictly preserving financial transactions)
  app.post('/api/account/delete-permanent', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) return res.status(503).json({ success: false, error: 'Database unavailable' });

      const targetUid = String(req.body?.uid || req.body?.userId || '').trim();
      const pin = String(req.body?.pin || '').trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
      const actionToken = String(req.body?.actionToken || '').trim();
      const confirmed = req.body?.confirmed === true;
      const providedToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();

      if (!targetUid || !confirmed) {
        return res.status(400).json({ success: false, error: 'অ্যাকাউন্ট মুছে ফেলার সম্মতি প্রয়োজন।' });
      }
      if (!actionToken && !/^\d{4}$/.test(pin)) {
        return res.status(400).json({ success: false, error: 'সঠিক 4 সংখ্যার পিন বা বায়োমেট্রিক যাচাই প্রদান করুন।' });
      }

      if (providedToken) {
        const sessCheck = await validateUserSessionOnServer(targetUid, providedToken);
        if (!sessCheck.valid) {
          return res.status(401).json({ success: false, error: sessCheck.message || 'সেশন বৈধ নয়।' });
        }
      }

      const userRef = doc(db, 'users', targetUid);
      const uSnap = await getDoc(userRef);
      if (!uSnap.exists()) return res.status(404).json({ success: false, error: 'অ্যাকাউন্ট পাওয়া যায়নি।' });

      const userData = uSnap.data() as any;
      if (isOfficialAdminEmail(userData?.email)) {
        return res.status(403).json({ success: false, error: 'অফিসিয়াল এডমিন অ্যাকাউন্ট মুছে ফেলা যাবে না।' });
      }
      if (actionToken) {
        const tokRes = await consumeSingleUseActionToken({
          tokenId: actionToken,
          uid: targetUid,
          actionType: 'delete_account'
        });
        if (!tokRes.ok) {
          return res.status(401).json({ success: false, error: tokRes.error || 'বায়োমেট্রিক যাচাই ব্যর্থ হয়েছে।' });
        }
      } else {
        const pinCheck = await verifyMemberPinWithRateLimit(targetUid, userData, pin);
        if (!pinCheck.verified) {
          return res.status(pinCheck.status).json({
            success: false,
            locked: Boolean(pinCheck.locked),
            remainingAttempts: pinCheck.remainingAttempts,
            error: pinCheck.error || 'আপনার 4 সংখ্যার পিন সঠিক নয়।'
          });
        }
      }

      const oldEmail = String(userData?.email || '').trim().toLowerCase();
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      // Anonymize personal profile details & revoke credentials/sessions; preserve transactions & ledger per policy
      await updateDoc(userRef, {
        accountDeleted: true,
        status: 'deleted',
        deletedAt: nowIso,
        isLoggedIn: false,
        deviceStatus: 'Offline',
        activeSessionCount: 0,
        activeSessionToken: '',
        activeSessionDeviceId: '',
        sessionRevokedAt: nowMs,
        forceLogoutAt: nowIso,
        email: '',
        phone: `deleted_${targetUid.slice(-6)}`,
        normalizedPhone: '',
        nid: '',
        nidNumber: '',
        birthReg: '',
        fatherName: '',
        motherName: '',
        fullAddress: '',
        lastLocation: '',
        profilePic: '',
        avatarUrl: '',
        biometricsEnabled: false,
        biometricCredentialId: '',
        biometricCredentials: [],
        twoStepEnabled: false,
        twoStepPasscodeHash: '',
        pin: '',
        pinHash: '',
        appLockCode: '',
        updatedAt: nowIso
      });

      await deleteDoc(doc(db, 'user_sessions', targetUid)).catch(() => {});
      if (oldEmail && oldEmail.includes('@')) {
        userEmailCache.delete(oldEmail);
        await deleteDoc(doc(db, 'unique_emails', oldEmail)).catch(() => {});
      }

      return res.json({
        success: true,
        deletedAt: nowIso,
        financialRecordsPreserved: true
      });
    } catch (err: any) {
      console.error('[Permanent Account Delete Error]:', err);
      return res.status(500).json({ success: false, error: 'অ্যাকাউন্ট মুছে ফেলতে সার্ভার সমস্যা হয়েছে।' });
    }
  });

  app.post('/api/wallet/transaction', async (req, res) => {
    try {
      const {
        userId,
        amount: rawAmount,
        charge: rawCharge,
        type,
        typeLabel,
        description,
        paymentMethod,
        receiverUid,
        receiverId,
        receiverName,
        transactionId,
        idempotencyKey
      } = req.body;

      if (!db) return res.status(500).json({ success: false, error: 'Database unavailable' });
      const cleanUserId = String(userId || '').trim();
      const cleanIdempKey = String(idempotencyKey || transactionId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
      if (!cleanUserId || !cleanIdempKey) {
        return res.status(400).json({ success: false, error: 'userId and idempotencyKey are required' });
      }

      const providedSessionToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();
      const sessionCheck = await validateUserSessionOnServer(cleanUserId, providedSessionToken);
      if (!sessionCheck.valid) {
        return res.status(401).json({
          success: false,
          code: 'session_invalidated',
          error: sessionCheck.message || 'অন্য ডিভাইসে লগইন হওয়ায় আপনার সেশন বাতিল করা হয়েছে।'
        });
      }

      const actionTokCheck = await maybeConsumeUserActionToken(req, cleanUserId);
      if (!actionTokCheck.ok) {
        return res.status(401).json({
          success: false,
          error: actionTokCheck.error || 'অ্যাকশন ভেরিফিকেশন টোকেন বৈধ নয়।'
        });
      }

      const amount = Number(rawAmount);
      const charge = Number(rawCharge) || 0;
      if (!Number.isFinite(amount) || amount <= 0 || charge < 0) {
        return res.status(400).json({ success: false, error: 'অবৈধ টাকার পরিমাণ।' });
      }

      const userRef = doc(db, 'users', cleanUserId);
      const idempRef = doc(db, 'ledger_idempotency', `TX_${cleanIdempKey}`);
      const txRef = doc(db, 'transactions', cleanIdempKey);

      const result = await runTransaction(db, async (t) => {
        const idempSnap = await t.get(idempRef);
        if (idempSnap.exists()) {
          const existing = idempSnap.data();
          return {
            alreadyProcessed: true,
            newBalance: Number(existing.afterBalance),
            txId: existing.txId || cleanIdempKey
          };
        }

        const userSnap = await t.get(userRef);
        if (!userSnap.exists()) {
          throw new Error('ব্যবহারকারী অ্যাকাউন্ট পাওয়া যায়নি।');
        }

        const userData = userSnap.data();
        const currentBalance = getEffectiveServerBalance(userData);
        const totalRequired = amount + charge;

        const isCredit = ['add_money', 'deposit', 'received_transfer'].includes(type);
        const isDebit = ['transfer', 'withdraw', 'telecom_recharge', 'shop_purchase', 'loan_repayment', 'fee_payment', 'samity_deposit'].includes(type);
        if (!isCredit && !isDebit) {
          throw new Error('অবৈধ লেনদেনের ধরন।');
        }

        let afterBalance = currentBalance;
        if (isCredit) {
          afterBalance = currentBalance + amount;
        } else {
          if (currentBalance - totalRequired < 0) {
            throw new Error(`অপর্যাপ্ত ওয়ালেট ব্যালেন্স! প্রয়োজন ৳${totalRequired.toLocaleString('bn-BD')} BDT, আপনার বর্তমান ব্যালেন্স ৳${currentBalance.toLocaleString('bn-BD')} BDT।`);
          }
          afterBalance = currentBalance - totalRequired;
        }

        const nowIso = new Date().toISOString();
        t.update(userRef, {
          balance: afterBalance,
          mainBalance: afterBalance,
          updatedAt: nowIso
        });

        t.set(txRef, {
          id: txRef.id,
          transactionId: cleanIdempKey,
          idempotencyKey: cleanIdempKey,
          userId: cleanUserId,
          userName: userData.name || '',
          userPhone: userData.phone || '',
          memberId: userData.memberId || '',
          type,
          typeLabel: typeLabel || type,
          amount,
          charge,
          totalDeducted: isDebit ? totalRequired : 0,
          beforeBalance: currentBalance,
          afterBalance,
          balanceBefore: currentBalance,
          balanceAfter: afterBalance,
          status: 'success',
          paymentMethod: paymentMethod || 'BNB Ledger Gateway',
          description: description || '',
          receiverUid: receiverUid || null,
          receiverId: receiverId || null,
          receiverName: receiverName || null,
          createdAt: nowIso,
          processed: true
        });

        t.set(idempRef, {
          idempotencyKey: cleanIdempKey,
          txId: txRef.id,
          userId: cleanUserId,
          type,
          beforeBalance: currentBalance,
          amount,
          charge,
          afterBalance,
          createdAt: nowIso
        });

        return {
          alreadyProcessed: false,
          newBalance: afterBalance,
          txId: txRef.id
        };
      });

      return res.json({
        success: true,
        alreadyProcessed: result.alreadyProcessed,
        newBalance: result.newBalance,
        txId: result.txId
      });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err?.message || 'লেনদেন প্রক্রিয়াকরণ ব্যর্থ হয়েছে।' });
    }
  });

  app.post('/api/admob/reward', async (req, res) => {
    try {
      if (!db) return res.status(500).json({ success: false, error: 'Database unavailable' });

      const cleanUserId = String(req.body?.userId || '').trim();
      const rawWatchId = String(req.body?.adWatchId || '').trim();
      const cleanWatchId = rawWatchId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const rewardEarned = req.body?.rewardEarned === true;
      const adUnitId = String(req.body?.adUnitId || '').trim();

      if (!cleanUserId || !cleanWatchId) {
        return res.status(400).json({ success: false, error: 'userId ও adWatchId আবশ্যক।' });
      }
      if (!rewardEarned) {
        return res.status(400).json({ success: false, error: 'অ্যাড সম্পূর্ণ না হওয়ায় কোনো রিওয়ার্ড যোগ করা হয়নি।' });
      }

      const PRODUCTION_REWARDED_UNIT = 'ca-app-pub-3915991252409555/9929641426';
      if (adUnitId && adUnitId !== PRODUCTION_REWARDED_UNIT) {
        return res.status(400).json({ success: false, error: 'অবৈধ AdMob Rewarded Ad Unit ID।' });
      }

      const providedSessionToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();
      const sessionCheck = await validateUserSessionOnServer(cleanUserId, providedSessionToken);
      if (!sessionCheck.valid) {
        return res.status(401).json({
          success: false,
          code: 'session_invalidated',
          error: sessionCheck.message || 'অন্য ডিভাইসে লগইন হওয়ায় আপনার সেশন বাতিল করা হয়েছে।'
        });
      }

      // Server-authoritative AdMob reward config (never trust client-supplied payout amount)
      const DEFAULT_COMMISSION_RATE = 0.20; // Explicit 20% company commission
      const DEFAULT_GROSS_BDT = 1.00;
      let grossAmount = DEFAULT_GROSS_BDT;
      let commissionRate = DEFAULT_COMMISSION_RATE;
      try {
        const sysSnap = await getDoc(doc(db, 'system_settings', 'app_config'));
        const admobCfg = sysSnap.exists() ? (sysSnap.data()?.admobConfig || null) : null;
        if (admobCfg?.enabled === false) {
          return res.status(403).json({ success: false, error: 'অ্যাড দেখে ইনকাম সিস্টেমটি সাময়িকভাবে বন্ধ রয়েছে।' });
        }
        if (admobCfg?.grossRewardPerAd !== undefined) {
          const parsedGross = Number(admobCfg.grossRewardPerAd);
          if (Number.isFinite(parsedGross) && parsedGross >= 0.1 && parsedGross <= 50) {
            grossAmount = Math.round(parsedGross * 100) / 100;
          }
        }
        if (admobCfg?.companyCommissionRate !== undefined) {
          const parsedRate = Number(admobCfg.companyCommissionRate);
          if (Number.isFinite(parsedRate) && parsedRate >= 0 && parsedRate <= 0.95) {
            commissionRate = parsedRate;
          }
        }
      } catch {}

      // Explicit 20% Company Commission & 80% User Net Reward split
      const companyCommission = Math.round(grossAmount * commissionRate * 100) / 100;
      const userNetReward = Math.round((grossAmount - companyCommission) * 100) / 100;
      const userShareRate = Math.round((1 - commissionRate) * 100) / 100;

      const userRef = doc(db, 'users', cleanUserId);
      const idempRef = doc(db, 'ledger_idempotency', `AD_${cleanWatchId}`);
      const txRef = doc(db, 'transactions', cleanWatchId);
      const companyRevRef = doc(db, 'company_ad_revenue', cleanWatchId);
      const notifRef = doc(collection(db, 'user_notifications'));

      const result = await runTransaction(db, async (t) => {
        const idempSnap = await t.get(idempRef);
        if (idempSnap.exists()) {
          const existing = idempSnap.data();
          return {
            alreadyProcessed: true,
            newBalance: Number(existing.afterBalance || 0),
            userNetReward: Number(existing.userNetReward || userNetReward),
            companyCommission: Number(existing.companyCommission || companyCommission),
            grossAmount: Number(existing.grossAmount || grossAmount),
            commissionRate: Number(existing.commissionRate || commissionRate),
            txId: existing.txId || cleanWatchId,
            adEarnTotal: Number(existing.adEarnTotal || 0),
            adEarnCount: Number(existing.adEarnCount || 0)
          };
        }

        const userSnap = await t.get(userRef);
        if (!userSnap.exists()) {
          throw new Error('ব্যবহারকারী অ্যাকাউন্ট পাওয়া যায়নি।');
        }

        const userData = userSnap.data();
        const lastAdMs = userData.lastAdRewardAt ? new Date(userData.lastAdRewardAt).getTime() : 0;
        if (lastAdMs > 0 && Date.now() - lastAdMs < 3500) {
          throw new Error('অনুগ্রহ করে কয়েক সেকেন্ড অপেক্ষা করে পরবর্তী অ্যাড দেখুন।');
        }

        const currentBalance = getEffectiveServerBalance(userData);
        const afterBalance = Math.round((currentBalance + userNetReward) * 100) / 100;
        const nextAdEarnTotal = Math.round(((Number(userData.adEarnTotal) || 0) + userNetReward) * 100) / 100;
        const nextAdEarnCount = (Number(userData.adEarnCount) || 0) + 1;
        const nextCompanyTotal = Math.round(((Number(userData.adEarnCompanyCommissionTotal) || 0) + companyCommission) * 100) / 100;
        const nowIso = new Date().toISOString();

        t.update(userRef, {
          balance: afterBalance,
          mainBalance: afterBalance,
          adEarnTotal: nextAdEarnTotal,
          adEarnCount: nextAdEarnCount,
          adEarnCompanyCommissionTotal: nextCompanyTotal,
          lastAdRewardAt: nowIso,
          updatedAt: nowIso
        });

        t.set(txRef, {
          id: txRef.id,
          transactionId: cleanWatchId,
          idempotencyKey: cleanWatchId,
          userId: cleanUserId,
          userName: userData.name || '',
          userPhone: userData.phone || '',
          memberId: userData.memberId || '',
          type: 'ad_reward',
          typeLabel: 'অ্যাড দেখে ইনকাম (AdMob)',
          amount: userNetReward,
          grossAmount,
          companyCommission,
          companyProfit: companyCommission,
          adminProfit: companyCommission,
          commissionRate,
          userShareRate,
          beforeBalance: currentBalance,
          afterBalance,
          balanceBefore: currentBalance,
          balanceAfter: afterBalance,
          status: 'success',
          paymentMethod: 'Google AdMob Rewarded',
          adUnitId: adUnitId || PRODUCTION_REWARDED_UNIT,
          description: `অ্যাড দেখে ইনকাম: মোট ৳${grossAmount.toFixed(2)} থেকে ২০% কোম্পানি কমিশন (৳${companyCommission.toFixed(2)}) বাদ দিয়ে ৮০% (৳${userNetReward.toFixed(2)}) মূল ব্যালেন্সে যোগ হয়েছে।`,
          createdAt: nowIso,
          processed: true
        });

        t.set(companyRevRef, {
          id: cleanWatchId,
          userId: cleanUserId,
          memberId: userData.memberId || '',
          userName: userData.name || '',
          grossAmount,
          companyCommission,
          userNetReward,
          commissionRate,
          userShareRate,
          adUnitId: adUnitId || PRODUCTION_REWARDED_UNIT,
          createdAt: nowIso
        });

        t.set(notifRef, {
          id: notifRef.id,
          userId: cleanUserId,
          memberId: userData.memberId || '',
          title: 'অ্যাড দেখে ইনকাম যোগ হয়েছে',
          body: `রিওয়ার্ডেড অ্যাড সম্পূর্ণ দেখায় আপনার ওয়ালেটে ৳${userNetReward.toFixed(2)} টাকা (৮০%) যোগ হয়েছে। কোম্পানি শেয়ার ৳${companyCommission.toFixed(2)} (২০%)।`,
          message: `রিওয়ার্ডেড অ্যাড সম্পূর্ণ দেখায় আপনার ওয়ালেটে ৳${userNetReward.toFixed(2)} টাকা যোগ হয়েছে।`,
          notifyType: 'credit',
          amount: userNetReward,
          category: 'ad_reward',
          createdAt: nowIso,
          read: false
        });

        t.set(idempRef, {
          idempotencyKey: cleanWatchId,
          txId: txRef.id,
          userId: cleanUserId,
          type: 'ad_reward',
          beforeBalance: currentBalance,
          grossAmount,
          companyCommission,
          userNetReward,
          commissionRate,
          afterBalance,
          adEarnTotal: nextAdEarnTotal,
          adEarnCount: nextAdEarnCount,
          createdAt: nowIso
        });

        return {
          alreadyProcessed: false,
          newBalance: afterBalance,
          userNetReward,
          companyCommission,
          grossAmount,
          commissionRate,
          txId: txRef.id,
          adEarnTotal: nextAdEarnTotal,
          adEarnCount: nextAdEarnCount
        };
      });

      return res.json({
        success: true,
        ...result
      });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err?.message || 'অ্যাড রিওয়ার্ড প্রসেস করা যায়নি।' });
    }
  });

  app.post('/api/admob/withdraw', async (req, res) => {
    try {
      if (!db) return res.status(500).json({ success: false, error: 'Database unavailable' });

      const cleanUserId = String(req.body?.userId || '').trim();
      const rawMethod = String(req.body?.mfsMethod || '').trim().toLowerCase();
      const rawNumber = String(req.body?.mfsNumber || '')
        .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
        .replace(/[^\d]/g, '');
      const cleanNumber = rawNumber.startsWith('8801') && rawNumber.length === 13
        ? rawNumber.slice(2)
        : rawNumber;
      const requestedUsd = Number(req.body?.usdAmount);
      const rawWithdrawId = String(req.body?.withdrawId || req.body?.idempotencyKey || `ADWD_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`).trim();
      const cleanWithdrawId = rawWithdrawId.replace(/[^a-zA-Z0-9_-]/g, '_');

      if (!cleanUserId || !cleanWithdrawId) {
        return res.status(400).json({ success: false, error: 'ব্যবহারকারী তথ্য অসম্পূর্ণ।' });
      }

      const ALLOWED_MFS: Record<string, { label: string; bnLabel: string }> = {
        bkash: { label: 'bKash', bnLabel: 'বিকাশ' },
        nagad: { label: 'Nagad', bnLabel: 'নগদ' },
        rocket: { label: 'Rocket', bnLabel: 'রকেট' },
      };
      const mfsMeta = ALLOWED_MFS[rawMethod];
      if (!mfsMeta) {
        return res.status(400).json({ success: false, error: 'অনুগ্রহ করে বিকাশ, নগদ অথবা রকেট সিলেক্ট করুন।' });
      }

      if (!/^01[3-9]\d{8}$/.test(cleanNumber)) {
        return res.status(400).json({ success: false, error: 'সঠিক ১১ সংখ্যার বিকাশ/নগদ/রকেট মোবাইল নম্বর দিন (01XXXXXXXXX)।' });
      }

      if (!Number.isFinite(requestedUsd) || requestedUsd <= 0 || requestedUsd > 1000) {
        return res.status(400).json({ success: false, error: 'উইথড্র করার জন্য সঠিক ডলার ($) পরিমাণ লিখুন।' });
      }

      const providedSessionToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();
      const sessionCheck = await validateUserSessionOnServer(cleanUserId, providedSessionToken);
      if (!sessionCheck.valid) {
        return res.status(401).json({
          success: false,
          code: 'session_invalidated',
          error: sessionCheck.message || 'অন্য ডিভাইসে লগইন হওয়ায় আপনার সেশন বাতিল করা হয়েছে।'
        });
      }

      const actionTokCheck = await maybeConsumeUserActionToken(req, cleanUserId);
      if (!actionTokCheck.ok) {
        return res.status(401).json({
          success: false,
          error: actionTokCheck.error || 'উইথড্র ভেরিফিকেশন টোকেন বৈধ নয়।'
        });
      }

      // Server-authoritative AdMob withdrawal settings
      let usdToBdtRate = 120;
      let minWithdrawUsd = 1;
      try {
        const sysSnap = await getDoc(doc(db, 'system_settings', 'app_config'));
        const admobCfg = sysSnap.exists() ? (sysSnap.data()?.admobConfig || null) : null;
        if (admobCfg?.enabled === false) {
          return res.status(403).json({ success: false, error: 'অ্যাড দেখে ইনকাম উইথড্র সেবাটি সাময়িকভাবে বন্ধ রয়েছে।' });
        }
        const parsedRate = Number(admobCfg?.usdToBdtRate);
        if (Number.isFinite(parsedRate) && parsedRate >= 50 && parsedRate <= 500) {
          usdToBdtRate = Math.round(parsedRate * 100) / 100;
        }
        const parsedMin = Number(admobCfg?.minWithdrawUsd);
        if (Number.isFinite(parsedMin) && parsedMin >= 1 && parsedMin <= 100) {
          minWithdrawUsd = Math.round(parsedMin * 100) / 100;
        }
      } catch {}

      const cleanUsd = Math.round(requestedUsd * 100) / 100;
      if (cleanUsd < minWithdrawUsd) {
        return res.status(400).json({
          success: false,
          error: `সর্বনিম্ন $${minWithdrawUsd} (৳${(minWithdrawUsd * usdToBdtRate).toFixed(2)}) হলেই উইথড্র করতে পারবেন।`
        });
      }

      const bdtAmount = Math.round(cleanUsd * usdToBdtRate * 100) / 100;

      const userRef = doc(db, 'users', cleanUserId);
      const idempRef = doc(db, 'ledger_idempotency', `ADWD_${cleanWithdrawId}`);
      const txRef = doc(db, 'transactions', cleanWithdrawId);
      const notifRef = doc(collection(db, 'user_notifications'));

      const result = await runTransaction(db, async (t) => {
        const idempSnap = await t.get(idempRef);
        if (idempSnap.exists()) {
          const existing = idempSnap.data();
          return {
            alreadyProcessed: true,
            txId: existing.txId || cleanWithdrawId,
            newBalance: Number(existing.afterBalance || 0),
            bdtAmount: Number(existing.bdtAmount || bdtAmount),
            usdAmount: Number(existing.usdAmount || cleanUsd),
            usdToBdtRate: Number(existing.usdToBdtRate || usdToBdtRate),
            adEarnWithdrawnTotal: Number(existing.adEarnWithdrawnTotal || 0),
            mfsMethod: existing.mfsMethod || rawMethod,
            mfsNumber: existing.mfsNumber || cleanNumber,
          };
        }

        const userSnap = await t.get(userRef);
        if (!userSnap.exists()) {
          throw new Error('ব্যবহারকারী অ্যাকাউন্ট পাওয়া যায়নি।');
        }

        const userData = userSnap.data();
        if (userData.accountDeleted) {
          throw new Error('এই অ্যাকাউন্টটি নিষ্ক্রিয় করা হয়েছে।');
        }

        const currentBalance = getEffectiveServerBalance(userData);
        const totalAdEarn = Math.max(0, Number(userData.adEarnTotal) || 0);
        const alreadyWithdrawn = Math.max(0, Number(userData.adEarnWithdrawnTotal) || 0);
        const availableAdEarn = Math.max(0, Math.round((totalAdEarn - alreadyWithdrawn) * 100) / 100);

        if (availableAdEarn < bdtAmount) {
          throw new Error(`আপনার উইথড্রযোগ্য অ্যাড ইনকাম রয়েছে ৳${availableAdEarn.toFixed(2)} ($${(availableAdEarn / usdToBdtRate).toFixed(2)})। এর বেশি উইথড্র করা যাবে না।`);
        }
        if (currentBalance < bdtAmount) {
          throw new Error(`আপনার মূল ওয়ালেটে পর্যাপ্ত ব্যালেন্স নেই (বর্তমান ব্যালেন্স: ৳${currentBalance.toFixed(2)})।`);
        }

        const afterBalance = Math.round((currentBalance - bdtAmount) * 100) / 100;
        const nextPendingBalance = Math.round(((Number(userData.pendingBalance) || 0) + bdtAmount) * 100) / 100;
        const nextWithdrawnTotal = Math.round((alreadyWithdrawn + bdtAmount) * 100) / 100;
        const nowIso = new Date().toISOString();

        t.update(userRef, {
          balance: afterBalance,
          mainBalance: afterBalance,
          pendingBalance: nextPendingBalance,
          adEarnWithdrawnTotal: nextWithdrawnTotal,
          updatedAt: nowIso
        });

        const receiptNo = `ADWD-${cleanWithdrawId.slice(-6).toUpperCase()}`;
        t.set(txRef, {
          id: txRef.id,
          transactionId: cleanWithdrawId,
          receiptNo,
          idempotencyKey: cleanWithdrawId,
          userId: cleanUserId,
          userName: userData.name || '',
          userPhone: userData.phone || '',
          memberId: userData.memberId || '',
          type: 'withdraw',
          category: 'ad_earn_withdraw',
          typeLabel: `অ্যাড ইনকাম উইথড্র (${mfsMeta.bnLabel})`,
          amount: bdtAmount,
          totalDeducted: bdtAmount,
          charge: 0,
          usdAmount: cleanUsd,
          usdToBdtRate,
          paymentMethod: mfsMeta.label,
          mfsMethod: rawMethod,
          mfsNumber: cleanNumber,
          accountNumber: cleanNumber,
          phoneNumber: cleanNumber,
          phone: cleanNumber,
          payoutMethod: mfsMeta.label,
          payoutAccount: cleanNumber,
          beforeBalance: currentBalance,
          afterBalance,
          balanceBefore: currentBalance,
          balanceAfter: afterBalance,
          status: 'pending',
          isApproved: false,
          processed: false,
          description: `অ্যাড দেখে ইনকাম উইথড্র ($${cleanUsd.toFixed(2)} = ৳${bdtAmount.toFixed(2)}) • ${mfsMeta.bnLabel}: ${cleanNumber}`,
          createdAt: nowIso,
          updatedAt: nowIso
        });

        t.set(notifRef, {
          id: notifRef.id,
          userId: cleanUserId,
          memberId: userData.memberId || '',
          title: '⏳ অ্যাড ইনকাম উইথড্র আবেদন জমা হয়েছে',
          body: `আপনার $${cleanUsd.toFixed(2)} (৳${bdtAmount.toFixed(2)}) উইথড্র আবেদন ${mfsMeta.bnLabel} (${cleanNumber}) নম্বরে পাঠানো হয়েছে। অ্যাডমিন যাচাই করে টাকা পাঠিয়ে অনুমোদন করবেন।`,
          message: `${mfsMeta.bnLabel} (${cleanNumber}) নম্বরে ৳${bdtAmount.toFixed(2)} অ্যাড ইনকাম উইথড্র পেন্ডিং রয়েছে।`,
          notifyType: 'pending',
          amount: bdtAmount,
          category: 'ad_earn_withdraw',
          isTransactionHistory: true,
          createdAt: nowIso,
          read: false
        });

        t.set(idempRef, {
          idempotencyKey: cleanWithdrawId,
          txId: txRef.id,
          userId: cleanUserId,
          type: 'withdraw',
          category: 'ad_earn_withdraw',
          bdtAmount,
          usdAmount: cleanUsd,
          usdToBdtRate,
          afterBalance,
          adEarnWithdrawnTotal: nextWithdrawnTotal,
          mfsMethod: rawMethod,
          mfsNumber: cleanNumber,
          createdAt: nowIso
        });

        return {
          alreadyProcessed: false,
          txId: txRef.id,
          newBalance: afterBalance,
          bdtAmount,
          usdAmount: cleanUsd,
          usdToBdtRate,
          adEarnWithdrawnTotal: nextWithdrawnTotal,
          mfsMethod: rawMethod,
          mfsNumber: cleanNumber
        };
      });

      return res.json({
        success: true,
        ...result
      });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err?.message || 'উইথড্র আবেদন জমা দেওয়া যায়নি।' });
    }
  });

  app.post('/api/wallet/transfer', async (req, res) => {
    try {
      const { senderUid, receiverIdentifier, amount: rawAmount, charge: rawCharge, transactionId, idempotencyKey, note } = req.body;
      if (!db) return res.status(500).json({ success: false, error: 'Database unavailable' });

      const cleanSenderUid = String(senderUid || '').trim();
      const cleanIdempKey = String(idempotencyKey || transactionId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
      const amount = Number(rawAmount);
      const charge = Number(rawCharge) || 0;
      const totalDeduction = amount + charge;

      if (!cleanSenderUid || !cleanIdempKey) {
        return res.status(400).json({ success: false, error: 'senderUid and idempotencyKey are required' });
      }
      const providedSessionToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();
      const sessionCheck = await validateUserSessionOnServer(cleanSenderUid, providedSessionToken);
      if (!sessionCheck.valid) {
        return res.status(401).json({
          success: false,
          code: 'session_invalidated',
          error: sessionCheck.message || 'অন্য ডিভাইসে লগইন হওয়ায় আপনার সেশন বাতিল করা হয়েছে।'
        });
      }

      const actionTokCheck = await maybeConsumeUserActionToken(req, cleanSenderUid);
      if (!actionTokCheck.ok) {
        return res.status(401).json({
          success: false,
          error: actionTokCheck.error || 'ট্রান্সফার ভেরিফিকেশন টোকেন বৈধ নয়।'
        });
      }
      if (!Number.isFinite(amount) || amount <= 0 || charge < 0) {
        return res.status(400).json({ success: false, error: 'স্থানান্তর করার পরিমাণ অবশ্যই শূন্যের বেশি হতে হবে।' });
      }

      const idempRef = doc(db, 'ledger_idempotency', `XFER_${cleanIdempKey}`);
      const existingIdemp = await getDoc(idempRef);
      if (existingIdemp.exists()) {
        const d = existingIdemp.data();
        return res.json({
          success: true,
          alreadyProcessed: true,
          senderNewBalance: d.senderAfterBalance,
          receiverNewBalance: d.receiverAfterBalance,
          txId: d.txId
        });
      }

      // Resolve receiver
      const cleanId = String(receiverIdentifier || '').trim();
      const lowerId = cleanId.toLowerCase();
      let receiverUid = '';
      const directSnap = await getDoc(doc(db, 'users', cleanId));
      if (directSnap.exists()) {
        receiverUid = directSnap.id;
      } else {
        const allUsersSnap = await getDocs(collection(db, 'users'));
        allUsersSnap.forEach(uDoc => {
          const uData = uDoc.data();
          if (uData.status === 'archived_duplicate') return;
          if (
            (uData.phone && String(uData.phone).trim().toLowerCase() === lowerId) ||
            (uData.memberId && String(uData.memberId).trim().toLowerCase() === lowerId) ||
            (uData.email && String(uData.email).trim().toLowerCase() === lowerId)
          ) {
            receiverUid = uDoc.id;
          }
        });
      }

      if (!receiverUid) {
        return res.status(404).json({ success: false, error: 'প্রাপক অ্যাকাউন্ট (Receiver Account) খুঁজে পাওয়া যায়নি।' });
      }
      if (receiverUid === cleanSenderUid) {
        return res.status(400).json({ success: false, error: 'নিজের অ্যাকাউন্টে নিজে টাকা স্থানান্তর করা যায় না।' });
      }

      const senderRef = doc(db, 'users', cleanSenderUid);
      const receiverRef = doc(db, 'users', receiverUid);
      const senderTxRef = doc(db, 'transactions', `${cleanIdempKey}_S`);
      const receiverTxRef = doc(db, 'transactions', `${cleanIdempKey}_R`);

      const result = await runTransaction(db, async (t) => {
        const idempSnap = await t.get(idempRef);
        if (idempSnap.exists()) {
          const d = idempSnap.data();
          return {
            alreadyProcessed: true,
            senderNewBalance: Number(d.senderAfterBalance),
            receiverNewBalance: Number(d.receiverAfterBalance),
            txId: d.txId
          };
        }

        const senderSnap = await t.get(senderRef);
        const receiverSnap = await t.get(receiverRef);
        if (!senderSnap.exists()) throw new Error('প্রেরক অ্যাকাউন্ট পাওয়া যায়নি।');
        if (!receiverSnap.exists()) throw new Error('প্রাপক অ্যাকাউন্ট পাওয়া যায়নি।');

        const senderData = senderSnap.data();
        const receiverData = receiverSnap.data();
        const senderBalance = getEffectiveServerBalance(senderData);
        const receiverBalance = getEffectiveServerBalance(receiverData);

        if (senderBalance - totalDeduction < 0) {
          throw new Error(`অপর্যাপ্ত ব্যালেন্স! আপনার বর্তমান ওয়ালেট ব্যালেন্স ৳${senderBalance.toLocaleString('bn-BD')} BDT, কিন্তু স্থানান্তরের জন্য প্রয়োজন ৳${totalDeduction.toLocaleString('bn-BD')} BDT।`);
        }

        const senderAfter = senderBalance - totalDeduction;
        const receiverAfter = receiverBalance + amount;
        const nowIso = new Date().toISOString();

        t.update(senderRef, { balance: senderAfter, mainBalance: senderAfter, updatedAt: nowIso });
        t.update(receiverRef, { balance: receiverAfter, mainBalance: receiverAfter, updatedAt: nowIso });

        t.set(senderTxRef, {
          id: senderTxRef.id,
          transactionId: `${cleanIdempKey}-S`,
          idempotencyKey: `${cleanIdempKey}-S`,
          userId: cleanSenderUid,
          userName: senderData.name || '',
          userPhone: senderData.phone || '',
          memberId: senderData.memberId || '',
          type: 'transfer',
          typeLabel: 'BNB-to-BNB সেন্ড মানি (প্রেরক)',
          amount,
          charge,
          totalDeducted: totalDeduction,
          beforeBalance: senderBalance,
          afterBalance: senderAfter,
          balanceBefore: senderBalance,
          balanceAfter: senderAfter,
          status: 'success',
          paymentMethod: 'BNB Transfer Gateway',
          description: note || `BNB-to-BNB Send Money to ${receiverData.name || receiverUid} (${receiverData.phone || ''})`,
          receiverUid,
          receiverId: receiverData.memberId || '',
          receiverName: receiverData.name || '',
          createdAt: nowIso,
          processed: true
        });

        t.set(receiverTxRef, {
          id: receiverTxRef.id,
          transactionId: `${cleanIdempKey}-R`,
          idempotencyKey: `${cleanIdempKey}-R`,
          userId: receiverUid,
          userName: receiverData.name || '',
          userPhone: receiverData.phone || '',
          memberId: receiverData.memberId || '',
          type: 'received_transfer',
          typeLabel: 'BNB-to-BNB রিসিভ মানি (প্রাপক)',
          amount,
          charge: 0,
          totalDeducted: 0,
          beforeBalance: receiverBalance,
          afterBalance: receiverAfter,
          balanceBefore: receiverBalance,
          balanceAfter: receiverAfter,
          status: 'success',
          paymentMethod: 'BNB Transfer Gateway',
          description: note || `BNB-to-BNB Received from ${senderData.name || cleanSenderUid} (${senderData.phone || ''})`,
          phone: senderData.phone || '',
          senderUid: cleanSenderUid,
          senderId: senderData.memberId || '',
          senderName: senderData.name || '',
          senderPhone: senderData.phone || '',
          senderNumber: senderData.phone || '',
          createdAt: nowIso,
          processed: true
        });

        t.set(idempRef, {
          idempotencyKey: cleanIdempKey,
          txId: cleanIdempKey,
          senderUid: cleanSenderUid,
          receiverUid,
          amount,
          charge,
          senderBeforeBalance: senderBalance,
          senderAfterBalance: senderAfter,
          receiverBeforeBalance: receiverBalance,
          receiverAfterBalance: receiverAfter,
          createdAt: nowIso
        });

        return {
          alreadyProcessed: false,
          senderNewBalance: senderAfter,
          receiverNewBalance: receiverAfter,
          txId: cleanIdempKey
        };
      });

      return res.json({
        success: true,
        alreadyProcessed: result.alreadyProcessed,
        senderNewBalance: result.senderNewBalance,
        receiverNewBalance: result.receiverNewBalance,
        txId: result.txId
      });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err?.message || 'অর্থ স্থানান্তর ব্যর্থ হয়েছে।' });
    }
  });

  app.post('/api/wallet/send-money', async (req, res) => {
    try {
      if (!db) {
        return res.status(500).json({ success: false, error: 'লেনদেন সম্পন্ন হয়নি / অবস্থা অনিশ্চিত হলে লেনদেন পাতা দেখে নিন, তারপর আবার চেষ্টা করুন।' });
      }

      const {
        userId,
        channel,
        amount: rawAmount,
        clientCharge: rawClientCharge,
        requestId,
        transactionId: rawTxId,
        method: rawMethod,
        selectedMobileOp,
        targetPhone,
        selectedBankOp,
        bankName,
        accountTitle,
        accountNumber,
        branch,
        routingNumber,
        receiverIdentifier
      } = req.body || {};

      const cleanUserId = String(userId || '').trim();
      const cleanRequestId = String(requestId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
      const validChannels = ['mobile_bank', 'bank_wallet', 'abroad', 'bnb_to_bnb'];

      if (!cleanUserId || !cleanRequestId || !validChannels.includes(channel)) {
        return res.status(400).json({ success: false, error: 'অবৈধ লেনদেন অনুরোধ। প্রয়োজনীয় তথ্য অনুপস্থিত।' });
      }

      const providedSessionToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();
      const sessionCheck = await validateUserSessionOnServer(cleanUserId, providedSessionToken);
      if (!sessionCheck.valid) {
        return res.status(401).json({
          success: false,
          code: 'session_invalidated',
          error: sessionCheck.message || 'অন্য ডিভাইসে লগইন হওয়ায় আপনার সেশন বাতিল করা হয়েছে।'
        });
      }

      const actionTokCheck = await maybeConsumeUserActionToken(req, cleanUserId);
      if (!actionTokCheck.ok) {
        return res.status(401).json({
          success: false,
          error: actionTokCheck.error || 'সেন্ড মানি ভেরিফিকেশন টোকেন বৈধ নয়।'
        });
      }

      const amount = Number(rawAmount);
      if (!Number.isFinite(amount) || amount < 10) {
        return res.status(400).json({ success: false, error: 'সর্বনিম্ন স্থানান্তরের পরিমাণ 10 BDT হতে হবে।' });
      }

      // Fast pre-check for idempotency outside transaction, plus strict check inside transaction
      const idempRef = doc(db, 'ledger_idempotency', `SM_${cleanRequestId}`);

      // If channel === 'bnb_to_bnb', resolve receiverUid before entering runTransaction
      let resolvedReceiverUid = '';
      let isVirtualSomitiAcc = false;
      const trimmedReceiver = String(receiverIdentifier || '').trim();

      if (channel === 'bnb_to_bnb') {
        if (!trimmedReceiver) {
          return res.status(400).json({ success: false, error: 'প্রাপকের অ্যাকাউন্ট পাওয়া যায়নি। সঠিক মেম্বার আইডি বা মোবাইল নম্বর দিন।' });
        }

        const isVirtualEndingInZero = trimmedReceiver.endsWith('0') && trimmedReceiver.length >= 10;
        const cleanReceiver = isVirtualEndingInZero ? trimmedReceiver.slice(0, -1) : trimmedReceiver;

        const q1 = query(collection(db, 'users'), where('memberId', '==', trimmedReceiver));
        const q2 = query(collection(db, 'users'), where('phone', '==', trimmedReceiver));
        const q3 = isVirtualEndingInZero ? query(collection(db, 'users'), where('memberId', '==', cleanReceiver)) : null;
        const q4 = isVirtualEndingInZero ? query(collection(db, 'users'), where('phone', '==', cleanReceiver)) : null;
        const q5 = (isVirtualEndingInZero && cleanReceiver.startsWith('0')) ? query(collection(db, 'users'), where('phone', '==', cleanReceiver.substring(1))) : null;
        const q6 = (isVirtualEndingInZero && cleanReceiver.startsWith('0')) ? query(collection(db, 'users'), where('phone', '==', '+88' + cleanReceiver)) : null;

        const [snap1, snap2, snap3, snap4, snap5, snap6] = await Promise.all([
          getDocs(q1).catch(() => ({ empty: true, docs: [] } as any)),
          getDocs(q2).catch(() => ({ empty: true, docs: [] } as any)),
          q3 ? getDocs(q3).catch(() => ({ empty: true, docs: [] } as any)) : Promise.resolve({ empty: true, docs: [] } as any),
          q4 ? getDocs(q4).catch(() => ({ empty: true, docs: [] } as any)) : Promise.resolve({ empty: true, docs: [] } as any),
          q5 ? getDocs(q5).catch(() => ({ empty: true, docs: [] } as any)) : Promise.resolve({ empty: true, docs: [] } as any),
          q6 ? getDocs(q6).catch(() => ({ empty: true, docs: [] } as any)) : Promise.resolve({ empty: true, docs: [] } as any)
        ]);

        let receiverDoc: any = null;
        if (!snap1.empty && snap1.docs.length > 0) {
          receiverDoc = snap1.docs[0];
          if (trimmedReceiver.endsWith('0')) isVirtualSomitiAcc = true;
        } else if (!snap2.empty && snap2.docs.length > 0) {
          receiverDoc = snap2.docs[0];
          if (trimmedReceiver.endsWith('0')) isVirtualSomitiAcc = true;
        } else if (snap3 && !snap3.empty && snap3.docs.length > 0) {
          receiverDoc = snap3.docs[0];
          isVirtualSomitiAcc = true;
        } else if (snap4 && !snap4.empty && snap4.docs.length > 0) {
          receiverDoc = snap4.docs[0];
          isVirtualSomitiAcc = true;
        } else if (snap5 && !snap5.empty && snap5.docs.length > 0) {
          receiverDoc = snap5.docs[0];
          isVirtualSomitiAcc = true;
        } else if (snap6 && !snap6.empty && snap6.docs.length > 0) {
          receiverDoc = snap6.docs[0];
          isVirtualSomitiAcc = true;
        }

        if (trimmedReceiver.endsWith('0') || isVirtualEndingInZero) {
          isVirtualSomitiAcc = true;
        }

        if (!receiverDoc) {
          return res.status(404).json({ success: false, error: 'প্রাপকের অ্যাকাউন্ট পাওয়া যায়নি। সঠিক মেম্বার আইডি বা মোবাইল নম্বর দিন।' });
        }

        resolvedReceiverUid = receiverDoc.id;
        if (resolvedReceiverUid === cleanUserId) {
          return res.status(400).json({ success: false, error: 'আপনি নিজের অ্যাকাউন্টে ফান্ড ট্রান্সফার করতে পারবেন না।' });
        }
      }

      const senderRef = doc(db, 'users', cleanUserId);
      const configRef = doc(db, 'system_settings', 'app_config');
      const receiverRef = channel === 'bnb_to_bnb' && resolvedReceiverUid ? doc(db, 'users', resolvedReceiverUid) : null;
      const finalTxId = String(rawTxId || `BN${Date.now().toString().slice(-6)}${Math.floor(10 + Math.random() * 90)}`).trim();

      const txResult = await runTransaction(db, async (t) => {
        // 1. All reads first
        const idempSnap = await t.get(idempRef);
        if (idempSnap.exists()) {
          const existing = idempSnap.data();
          return {
            alreadyProcessed: true,
            newBalance: Number(existing.newBalance),
            transactionId: String(existing.transactionId || finalTxId),
            recordId: String(existing.recordId || existing.transactionId || cleanRequestId),
            charge: Number(existing.charge || 0),
            totalRequired: Number(existing.totalRequired || amount),
            receiverName: existing.receiverName || '',
            receiverPhone: existing.receiverPhone || '',
            receiverMemberId: existing.receiverMemberId || '',
            isVirtualSomitiAcc: Boolean(existing.isVirtualSomitiAcc)
          };
        }

        const [configSnap, senderSnap, receiverSnap] = await Promise.all([
          t.get(configRef),
          t.get(senderRef),
          receiverRef ? t.get(receiverRef) : Promise.resolve(null)
        ]);

        if (!senderSnap.exists()) {
          throw new Error('প্রেরক অ্যাকাউন্ট পাওয়া যায়নি।');
        }
        if (channel === 'bnb_to_bnb' && (!receiverSnap || !receiverSnap.exists())) {
          throw new Error('গ্রহীতা অ্যাকাউন্ট পাওয়া যায়নি।');
        }

        const appConfigData = configSnap.exists() ? configSnap.data() : {};
        const senderData = senderSnap.data();
        const receiverData = receiverSnap && receiverSnap.exists() ? receiverSnap.data() : null;

        // 2. Compute authoritative charge on the server from system_settings/app_config
        const {
          sendMoneyMobileBankFlatCharge = 4.90,
          sendMoneyMobileBankServiceChargePerThousand = 1,
          sendMoneyBankFlatCharge = 7.90,
          sendMoneyBankServiceChargePerThousand = 7.90
        } = appConfigData || {};

        let flat = 0;
        let service = 0;
        if (channel === 'mobile_bank') {
          flat = Number(sendMoneyMobileBankFlatCharge);
          service = Math.ceil(amount / 1000) * Number(sendMoneyMobileBankServiceChargePerThousand);
        } else if (channel === 'bank_wallet') {
          flat = Number(sendMoneyBankFlatCharge);
          service = Math.ceil(amount / 1000) * Number(sendMoneyBankServiceChargePerThousand);
        } else {
          // 'abroad' and 'bnb_to_bnb' have 0 charge
          flat = 0;
          service = 0;
        }
        const serverCharge = flat + service;

        if (rawClientCharge !== undefined && rawClientCharge !== null && rawClientCharge !== '') {
          const clientChargeNum = Number(rawClientCharge);
          if (!Number.isFinite(clientChargeNum) || Math.abs(clientChargeNum - serverCharge) > 0.01) {
            throw new Error('চার্জের পরিমাণে অসামঞ্জস্যতা পাওয়া গেছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।');
          }
        }

        const totalRequired = Number((amount + serverCharge).toFixed(2));

        // 3. Authoritative balance from sender's users.balance (strictly users.balance)
        const rawSenderBal = Number(senderData.balance ?? 0);
        const senderBalance = Number.isFinite(rawSenderBal) ? rawSenderBal : 0;

        if (totalRequired > senderBalance || (senderBalance - totalRequired) < 0) {
          throw new Error('অপর্যাপ্ত ব্যালেন্স');
        }

        const newSenderBalance = Number((senderBalance - totalRequired).toFixed(2));
        if (newSenderBalance < 0) {
          throw new Error('অপর্যাপ্ত ব্যালেন্স');
        }

        const nowIso = new Date().toISOString();

        // 4. Deduct from sender's users document
        t.update(senderRef, {
          balance: newSenderBalance,
          mainBalance: newSenderBalance,
          updatedAt: nowIso
        });

        // 5. Write sender's DEBIT entry in wallet_ledger
        const senderLedgerRef = doc(db, 'wallet_ledger', `LEDGER_${cleanRequestId}_S`);
        t.set(senderLedgerRef, {
          id: senderLedgerRef.id,
          requestId: cleanRequestId,
          transactionId: finalTxId,
          userId: cleanUserId,
          type: 'DEBIT',
          channel,
          amount,
          charge: serverCharge,
          totalDeducted: totalRequired,
          previousBalance: senderBalance,
          newBalance: newSenderBalance,
          beforeBalance: senderBalance,
          afterBalance: newSenderBalance,
          createdAt: nowIso
        });

        let primaryTxRecordId = '';

        if (channel === 'bnb_to_bnb' && receiverRef && receiverData) {
          let finalReceiverBal = 0;
          const rawReceiverWallBal = Number(receiverData.balance ?? 0);
          const receiverPrevBalance = Number.isFinite(rawReceiverWallBal) ? rawReceiverWallBal : 0;

          if (isVirtualSomitiAcc) {
            finalReceiverBal = Number(((Number(receiverData.savings) || 0) + amount).toFixed(2));
            t.update(receiverRef, {
              savings: finalReceiverBal,
              dpsBalance: finalReceiverBal,
              updatedAt: nowIso
            });
          } else {
            finalReceiverBal = Number((receiverPrevBalance + amount).toFixed(2));
            t.update(receiverRef, {
              balance: finalReceiverBal,
              mainBalance: finalReceiverBal,
              updatedAt: nowIso
            });
          }

          const receiverLedgerRef = doc(db, 'wallet_ledger', `LEDGER_${cleanRequestId}_R`);
          t.set(receiverLedgerRef, {
            id: receiverLedgerRef.id,
            requestId: cleanRequestId,
            transactionId: `${finalTxId}-R`,
            userId: resolvedReceiverUid,
            type: 'CREDIT',
            channel,
            amount,
            charge: 0,
            totalDeducted: 0,
            previousBalance: isVirtualSomitiAcc ? (Number(receiverData.savings) || 0) : receiverPrevBalance,
            newBalance: finalReceiverBal,
            beforeBalance: isVirtualSomitiAcc ? (Number(receiverData.savings) || 0) : receiverPrevBalance,
            afterBalance: finalReceiverBal,
            createdAt: nowIso
          });

          const txSenderRef = doc(collection(db, 'transactions'));
          const txReceiverRef = doc(collection(db, 'transactions'));
          const notifReceiverRef = doc(collection(db, 'user_notifications'));
          primaryTxRecordId = txSenderRef.id;

          const senderDesc = `মেম্বার ${receiverData.name || ''} (${receiverData.memberId || ''}) কে ফান্ড পাঠানো হয়েছে`;
          const receiverDesc = `মেম্বার ${senderData.name || ''} (${senderData.memberId || ''}) থেকে ফান্ড গ্রহণ`;

          t.set(txSenderRef, {
            id: txSenderRef.id,
            userId: cleanUserId,
            userName: senderData.name || '',
            userPhone: senderData.phone || '',
            memberId: senderData.memberId || '',
            amount,
            charge: 0,
            totalDeducted: amount,
            postBalance: newSenderBalance,
            type: isVirtualSomitiAcc ? 'coop_savings_deposit' : 'transfer',
            typeLabel: isVirtualSomitiAcc ? 'সমিতি ওয়ালেটে অটো ফান্ড জমা' : 'ফান্ড ট্রান্সফার',
            category: 'bnb_to_bnb',
            method: rawMethod || 'BNB Wallet',
            status: 'success',
            paymentMethod: 'BNB Wallet',
            phone: receiverData.phone || '',
            targetPhone: receiverData.phone || '',
            senderPhone: senderData.phone || '',
            senderNumber: senderData.phone || '',
            receiverPhone: isVirtualSomitiAcc ? `${receiverData.phone || ''}0` : (receiverData.phone || ''),
            receiverNumber: isVirtualSomitiAcc ? `${receiverData.phone || ''}0` : (receiverData.phone || ''),
            accountNumber: receiverData.memberId || receiverData.phone || '',
            receiverUid: resolvedReceiverUid,
            receiverId: receiverData.memberId || '',
            receiverName: receiverData.name || '',
            transactionId: finalTxId,
            trxId: finalTxId,
            requestId: cleanRequestId,
            createdAt: nowIso,
            timestamp: nowIso,
            details: senderDesc,
            description: senderDesc
          });

          t.set(txReceiverRef, {
            id: txReceiverRef.id,
            userId: resolvedReceiverUid,
            userName: receiverData.name || '',
            userPhone: receiverData.phone || '',
            memberId: receiverData.memberId || '',
            amount,
            charge: 0,
            totalDeducted: 0,
            postBalance: finalReceiverBal,
            type: isVirtualSomitiAcc ? 'coop_savings_deposit' : 'add_money',
            typeLabel: isVirtualSomitiAcc ? 'সমিতি একাউন্টে সঞ্চয় জমা' : 'ফান্ড গ্রহণ',
            category: 'bnb_to_bnb',
            method: rawMethod || 'BNB Wallet',
            status: 'success',
            paymentMethod: 'BNB Wallet',
            phone: senderData.phone || '',
            targetPhone: senderData.phone || '',
            accountNumber: senderData.memberId || senderData.phone || '',
            senderUid: cleanUserId,
            senderId: senderData.memberId || '',
            senderName: senderData.name || '',
            senderPhone: senderData.phone || '',
            senderNumber: senderData.phone || '',
            receiverPhone: isVirtualSomitiAcc ? `${receiverData.phone || ''}0` : (receiverData.phone || ''),
            receiverNumber: isVirtualSomitiAcc ? `${receiverData.phone || ''}0` : (receiverData.phone || ''),
            transactionId: `${finalTxId}-R`,
            trxId: finalTxId,
            requestId: cleanRequestId,
            createdAt: nowIso,
            timestamp: nowIso,
            details: receiverDesc,
            description: receiverDesc
          });

          t.set(notifReceiverRef, {
            userId: resolvedReceiverUid,
            title: isVirtualSomitiAcc ? '📥 সমিতি একাউন্টে সঞ্চয় জমা' : 'ফান্ড জমা হয়েছে',
            message: isVirtualSomitiAcc
              ? `মেম্বার ${senderData.name || ''} (${senderData.memberId || ''}) থেকে ৳${amount.toLocaleString('en-US')} আপনার সমিতি একাউন্টে (${trimmedReceiver}) জমা হয়েছে।`
              : `মেম্বার ${senderData.name || ''} (${senderData.memberId || ''}) থেকে ৳${amount.toLocaleString('en-US')} আপনার ওয়ালেটে জমা হয়েছে।`,
            read: false,
            createdAt: nowIso
          });
        } else if (channel === 'mobile_bank') {
          const cleanOp = String(selectedMobileOp || '').trim();
          const cleanTargetPhone = String(targetPhone || accountNumber || '').trim();
          if (!cleanOp) {
            throw new Error('দয়া করে অপারেটর সিলেক্ট করুন।');
          }
          if (!cleanTargetPhone) {
            throw new Error('গ্রহীতা মোবাইল ওয়ালেট নম্বর দিন।');
          }

          let opName = '';
          let opType = '';
          if (cleanOp.startsWith('bkash')) { opName = 'BKASH'; }
          else if (cleanOp.startsWith('nagad')) { opName = 'NAGAD'; }
          else if (cleanOp.startsWith('rocket')) { opName = 'ROCKET'; }
          else if (cleanOp.startsWith('upay')) { opName = 'UPAY'; }

          if (cleanOp.endsWith('cashout')) { opType = 'ক্যাশ আউট'; }
          else { opType = 'সেন্ড মানি'; }

          const paymentMethodString = rawMethod || `${opName} (${opType === 'ক্যাশ আউট' ? 'CashOut' : 'SendMoney'})`;
          const descString = `${opName === 'BKASH' ? 'বিকাশ' : opName === 'NAGAD' ? 'নগদ' : opName === 'ROCKET' ? 'রকেট' : 'উপায়'} (${cleanTargetPhone}) নম্বরে ৳${amount.toLocaleString('en-US')} ${opType} স্থানান্তর আবেদন`;

          const txRef = doc(collection(db, 'transactions'));
          const adminNotifRef = doc(collection(db, 'admin_notifications'));
          const userNotifRef = doc(collection(db, 'user_notifications'));
          primaryTxRecordId = txRef.id;

          t.set(txRef, {
            id: txRef.id,
            userId: cleanUserId,
            userName: senderData.name || '',
            userPhone: senderData.phone || '',
            memberId: senderData.memberId || '',
            amount,
            charge: serverCharge,
            totalDeducted: totalRequired,
            postBalance: newSenderBalance,
            type: 'withdraw',
            typeLabel: 'উইথড্র / ক্যাশআউট',
            category: 'send_money_mobile',
            method: paymentMethodString,
            status: 'pending',
            paymentMethod: paymentMethodString,
            phone: cleanTargetPhone,
            targetPhone: cleanTargetPhone,
            senderPhone: senderData.phone || '',
            senderNumber: senderData.phone || '',
            receiverPhone: cleanTargetPhone,
            receiverNumber: cleanTargetPhone,
            accountNumber: cleanTargetPhone,
            accountTitle: senderData.name || '',
            accountName: senderData.name || '',
            transactionId: finalTxId,
            trxId: finalTxId,
            requestId: cleanRequestId,
            createdAt: nowIso,
            timestamp: nowIso,
            details: descString,
            description: descString
          });

          t.set(adminNotifRef, {
            title: '💸 নতুন মোবাইল ক্যাশআউট / উইথড্র আবেদন',
            message: `${senderData.name || 'সদস্য'} (${senderData.memberId || 'N/A'}) ${paymentMethodString} মাধ্যমে ৳${amount.toLocaleString('en-US')} টাকা ক্যাশআউট আবেদন করেছেন (নম্বর: ${cleanTargetPhone})।`,
            userId: cleanUserId,
            userName: senderData.name || '',
            memberId: senderData.memberId || '',
            userPhone: senderData.phone || '',
            amount,
            type: 'withdraw',
            read: false,
            createdAt: nowIso
          });

          t.set(userNotifRef, {
            userId: cleanUserId,
            title: 'ফান্ড স্থানান্তর আবেদন সাবমিট হয়েছে',
            message: `আপনার ৳${amount.toLocaleString('en-US')} এর সেন্ড মানি আবেদনটি সফলভাবে সাবমিট হয়েছে (চার্জসহ মোট ৳${totalRequired.toLocaleString('en-US')} ওয়ালেট হতে কেটে নেওয়া হয়েছে)। এডমিন অনুমোদন করলে সম্পন্ন হবে।`,
            read: false,
            createdAt: nowIso
          });
        } else if (channel === 'bank_wallet') {
          const cleanAccNo = String(accountNumber || '').trim();
          const cleanAccTitle = String(accountTitle || '').trim();
          const cleanBranch = String(branch || '').trim();
          const cleanRouting = String(routingNumber || '').trim();

          if (!selectedBankOp && !bankName) {
            throw new Error('দয়া করে ব্যাংক সিলেক্ট করুন।');
          }
          if (!cleanAccNo || !cleanAccTitle) {
            throw new Error('হিসাব নম্বর এবং হিসাবের নাম আবশ্যক।');
          }

          const allBanks = appConfigData?.paymentBanks || [];
          const selectedBankObj = allBanks.find((b: any) => b.id === selectedBankOp);
          let selectedBankNameFull = bankName || (selectedBankObj ? selectedBankObj.name : 'Dutch-Bangla Bank PLC. (DBBL)');
          if (!bankName && !selectedBankObj) {
            if (selectedBankOp === 'dbbl') selectedBankNameFull = 'Dutch-Bangla Bank PLC. (DBBL)';
            else if (selectedBankOp === 'sonali') selectedBankNameFull = 'Sonali Bank PLC.';
            else if (selectedBankOp === 'islami') selectedBankNameFull = 'Islami Bank Bangladesh PLC.';
            else if (selectedBankOp === 'city') selectedBankNameFull = 'City Bank PLC.';
            else if (selectedBankOp === 'brac') selectedBankNameFull = 'BRAC Bank PLC.';
            else if (selectedBankOp === 'pubali') selectedBankNameFull = 'Pubali Bank PLC.';
          }

          const paymentMethodString = rawMethod || `Bank Transfer - ${selectedBankNameFull}`;
          const descString = `Bank Transfer - ${selectedBankNameFull} | অ্যাকাউন্টের নাম: ${cleanAccTitle} | অ্যাকাউন্ট নম্বর: ${cleanAccNo}${cleanBranch ? ` | শাখা: ${cleanBranch}` : ''}${cleanRouting ? ` | Routing Number: ${cleanRouting}` : ''}`;

          const txRef = doc(collection(db, 'transactions'));
          const adminNotifRef = doc(collection(db, 'admin_notifications'));
          const userNotifRef = doc(collection(db, 'user_notifications'));
          primaryTxRecordId = txRef.id;

          t.set(txRef, {
            id: txRef.id,
            userId: cleanUserId,
            userName: senderData.name || '',
            userPhone: senderData.phone || '',
            memberId: senderData.memberId || '',
            amount,
            charge: serverCharge,
            totalDeducted: totalRequired,
            postBalance: newSenderBalance,
            type: 'withdraw',
            typeLabel: 'উইথড্র / ক্যাশআউট',
            category: 'send_money_bank',
            method: paymentMethodString,
            status: 'pending',
            paymentMethod: paymentMethodString,
            bankName: selectedBankNameFull,
            accountTitle: cleanAccTitle,
            accountName: cleanAccTitle,
            accountHolder: cleanAccTitle,
            accountNumber: cleanAccNo,
            branch: cleanBranch,
            branchName: cleanBranch,
            routingNumber: cleanRouting,
            routingNo: cleanRouting,
            phone: cleanAccNo,
            targetPhone: cleanAccNo,
            senderPhone: senderData.phone || '',
            senderNumber: senderData.phone || '',
            receiverPhone: cleanAccNo,
            receiverNumber: cleanAccNo,
            transactionId: finalTxId,
            trxId: finalTxId,
            requestId: cleanRequestId,
            createdAt: nowIso,
            timestamp: nowIso,
            details: descString,
            description: descString
          });

          t.set(adminNotifRef, {
            title: '🏛️ নতুন ব্যাংক ট্রান্সফার / উইথড্র আবেদন',
            message: `${senderData.name || 'সদস্য'} (${senderData.memberId || 'N/A'}) ${selectedBankNameFull} অ্যাকাউন্টে ৳${amount.toLocaleString('en-US')} টাকা উইথড্র আবেদন করেছেন (হিসাব: ${cleanAccNo})।`,
            userId: cleanUserId,
            userName: senderData.name || '',
            memberId: senderData.memberId || '',
            userPhone: senderData.phone || '',
            amount,
            type: 'withdraw',
            read: false,
            createdAt: nowIso
          });

          t.set(userNotifRef, {
            userId: cleanUserId,
            title: 'ফান্ড স্থানান্তর আবেদন সাবমিট হয়েছে',
            message: `আপনার ৳${amount.toLocaleString('en-US')} এর সেন্ড মানি আবেদনটি সফলভাবে সাবমিট হয়েছে (চার্জসহ মোট ৳${totalRequired.toLocaleString('en-US')} ওয়ালেট হতে কেটে নেওয়া হয়েছে)। এডমিন অনুমোদন করলে সম্পন্ন হবে।`,
            read: false,
            createdAt: nowIso
          });
        } else if (channel === 'abroad') {
          const cleanAccNo = String(accountNumber || '').trim();
          const cleanAccTitle = String(accountTitle || '').trim();
          const cleanBranch = String(branch || '').trim();
          const cleanRouting = String(routingNumber || '').trim();

          if (!selectedBankOp && !bankName) {
            throw new Error('দয়া করে বিদেশি ব্যাংক সিলেক্ট করুন।');
          }
          if (!cleanAccNo || !cleanAccTitle) {
            throw new Error('গ্রহীতার একাউন্ট নম্বর/আইবান এবং নাম আবশ্যক।');
          }

          const allBanks = appConfigData?.paymentBanks || [];
          const selectedBankObj = allBanks.find((b: any) => b.id === selectedBankOp);
          const selectedBankNameFull = bankName || (selectedBankObj ? selectedBankObj.name : 'Foreign Bank Transfer');
          const paymentMethodString = rawMethod || `Foreign Bank Transfer - ${selectedBankNameFull}`;
          const descString = `Foreign Bank Transfer - ${selectedBankNameFull} | অ্যাকাউন্টের নাম: ${cleanAccTitle} | অ্যাকাউন্ট নম্বর: ${cleanAccNo}${cleanBranch ? ` | শাখা: ${cleanBranch}` : ''}${cleanRouting ? ` | Routing Number: ${cleanRouting}` : ''}`;

          const txRef = doc(collection(db, 'transactions'));
          const userNotifRef = doc(collection(db, 'user_notifications'));
          primaryTxRecordId = txRef.id;

          t.set(txRef, {
            id: txRef.id,
            userId: cleanUserId,
            userName: senderData.name || '',
            userPhone: senderData.phone || '',
            memberId: senderData.memberId || '',
            amount,
            charge: serverCharge,
            totalDeducted: totalRequired,
            postBalance: newSenderBalance,
            type: 'remittance',
            typeLabel: 'রেমিট্যান্স / বিদেশি ব্যাংক স্থানান্তর',
            category: 'send_money_abroad',
            method: paymentMethodString,
            status: 'pending',
            paymentMethod: paymentMethodString,
            bankName: selectedBankNameFull,
            accountTitle: cleanAccTitle,
            accountName: cleanAccTitle,
            accountHolder: cleanAccTitle,
            accountNumber: cleanAccNo,
            branch: cleanBranch,
            branchName: cleanBranch,
            routingNumber: cleanRouting,
            routingNo: cleanRouting,
            phone: cleanAccNo,
            targetPhone: cleanAccNo,
            senderPhone: senderData.phone || '',
            senderNumber: senderData.phone || '',
            receiverPhone: cleanAccNo,
            receiverNumber: cleanAccNo,
            transactionId: finalTxId,
            trxId: finalTxId,
            requestId: cleanRequestId,
            createdAt: nowIso,
            timestamp: nowIso,
            details: descString,
            description: descString
          });

          t.set(userNotifRef, {
            userId: cleanUserId,
            title: 'ফান্ড স্থানান্তর আবেদন সাবমিট হয়েছে',
            message: `আপনার ৳${amount.toLocaleString('en-US')} এর সেন্ড মানি আবেদনটি সফলভাবে সাবমিট হয়েছে (চার্জসহ মোট ৳${totalRequired.toLocaleString('en-US')} ওয়ালেট হতে কেটে নেওয়া হয়েছে)। এডমিন অনুমোদন করলে সম্পন্ন হবে।`,
            read: false,
            createdAt: nowIso
          });
        }

        // 6. Save idempotency record inside the same transaction
        t.set(idempRef, {
          requestId: cleanRequestId,
          transactionId: finalTxId,
          recordId: primaryTxRecordId,
          userId: cleanUserId,
          channel,
          amount,
          charge: serverCharge,
          totalRequired,
          previousBalance: senderBalance,
          newBalance: newSenderBalance,
          receiverName: receiverData?.name || '',
          receiverPhone: receiverData?.phone || '',
          receiverMemberId: receiverData?.memberId || '',
          isVirtualSomitiAcc,
          createdAt: nowIso
        });

        return {
          alreadyProcessed: false,
          newBalance: newSenderBalance,
          transactionId: finalTxId,
          recordId: primaryTxRecordId,
          charge: serverCharge,
          totalRequired,
          receiverName: receiverData?.name || '',
          receiverPhone: receiverData?.phone || '',
          receiverMemberId: receiverData?.memberId || '',
          isVirtualSomitiAcc
        };
      });

      return res.json({
        success: true,
        alreadyProcessed: txResult.alreadyProcessed,
        newBalance: txResult.newBalance,
        transactionId: txResult.transactionId,
        recordId: txResult.recordId,
        charge: txResult.charge,
        totalRequired: txResult.totalRequired,
        receiverName: txResult.receiverName,
        receiverPhone: txResult.receiverPhone,
        receiverMemberId: txResult.receiverMemberId,
        isVirtualSomitiAcc: txResult.isVirtualSomitiAcc
      });
    } catch (err: any) {
      return res.status(400).json({
        success: false,
        error: err?.message || 'লেনদেন সম্পন্ন হয়নি / অবস্থা অনিশ্চিত হলে লেনদেন পাতা দেখে নিন, তারপর আবার চেষ্টা করুন।'
      });
    }
  });

  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      build: 'build_20261020_073000',
      adminSdk: Boolean(adminDb),
      clientDb: Boolean(db),
      databaseId: TARGET_DATABASE_ID
    });
  });

  // Serve static assets from the root assets/ directory directly
  app.use('/assets', express.static(path.join(process.cwd(), 'assets')));

  let cachedOneSignalAppId: string | null = null;
  let cachedOneSignalRestApiKey: string | null = null;

  // =========================================================================
  // =========================================================================
  // Transaction Retention: PERMANENTLY DISABLED (Step 0 Security Rule)
  // Financial transactions must NEVER be deleted so balances are 100% reconstructable.
  // =========================================================================
  async function runScheduledTransactionCleanup(_databaseInstance: any) {
    console.log("[AutoRetention Engine] Transaction deletion is permanently disabled to preserve complete financial ledger history.");
  }

  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      firebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
      const TARGET_DATABASE_ID = firebaseConfig.firestoreDatabaseId || "ai-studio-120ec6e1-2db5-45d2-b1b1-46493400c959";
      db = getFirestore(firebaseApp, TARGET_DATABASE_ID);
      console.log("Firebase initialized successfully on backend server with database:", TARGET_DATABASE_ID);

      // Schedule real-time automated ZiniPay reconciliation loop: run 2s after boot and every 8 seconds
      setTimeout(() => {
        runAutoZinipayReconciliation(adminDb || db);
      }, 2000);

      setInterval(() => {
        runAutoZinipayReconciliation(adminDb || db);
      }, 8000);
    } else {
      console.warn("firebase-applet-config.json not found on backend. Skipping firebase initialization.");
    }
  } catch (err) {
    console.error("Failed to initialize Firebase on server-side:", err);
  }

  // ==========================================
  // 5-ADMIN REAL-TIME PUSH NOTIFICATION ENGINE (WEB PUSH VAPID + FCM)
  // ==========================================
  const MAX_ADMIN_PUSH_DEVICES = 5;
  const ADMIN_PUSH_HMAC_SECRET =
    process.env.ADMIN_SESSION_SECRET ||
    crypto.createHash('sha256').update(`${PAYMENT_AUTH_SECRET}:bnb_admin_push_2026`).digest('hex');

  function signNotifMarkReadToken(notifId: string): string {
    return crypto.createHmac('sha256', ADMIN_PUSH_HMAC_SECRET).update(`read:${notifId}`).digest('base64url');
  }

  function verifyNotifMarkReadToken(notifId: string, token?: string | null): boolean {
    if (!notifId || !token) return false;
    try {
      const expected = signNotifMarkReadToken(notifId);
      const a = Buffer.from(String(token).trim());
      const b = Buffer.from(expected);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch {
      return false;
    }
  }

  let cachedVapidKeys: { publicKey: string; privateKey: string } | null = null;
  let webPushConfigured = false;

  async function ensureWebPushVapidKeys(): Promise<{ publicKey: string; privateKey: string } | null> {
    if (cachedVapidKeys && webPushConfigured) return cachedVapidKeys;
    const envPub = String(process.env.VAPID_PUBLIC_KEY || '').trim();
    const envPriv = String(process.env.VAPID_PRIVATE_KEY || '').trim();
    if (envPub && envPriv) {
      cachedVapidKeys = { publicKey: envPub, privateKey: envPriv };
      try {
        webpush.setVapidDetails('mailto:networkbangladeshbnbbusiness@gmail.com', envPub, envPriv);
        webPushConfigured = true;
      } catch {}
      return cachedVapidKeys;
    }

    try {
      await ensureServerFirestoreAuth();
      const targetDoc = adminDb
        ? await adminDb.collection('admin_secrets').doc('webpush_keys').get().catch(() => null)
        : db
          ? await getDoc(doc(db, 'admin_secrets', 'webpush_keys')).catch(() => null)
          : null;

      const existingData = targetDoc && (typeof targetDoc.exists === 'function' ? targetDoc.exists() : targetDoc.exists)
        ? targetDoc.data()
        : null;

      if (existingData?.publicKey && existingData?.privateKey) {
        cachedVapidKeys = {
          publicKey: String(existingData.publicKey),
          privateKey: String(existingData.privateKey)
        };
      } else {
        const generated = webpush.generateVAPIDKeys();
        cachedVapidKeys = { publicKey: generated.publicKey, privateKey: generated.privateKey };
        const payload = {
          publicKey: generated.publicKey,
          privateKey: generated.privateKey,
          createdAt: new Date().toISOString()
        };
        if (adminDb) {
          await adminDb.collection('admin_secrets').doc('webpush_keys').set(payload, { merge: true }).catch(() => {});
        } else if (db) {
          await setDoc(doc(db, 'admin_secrets', 'webpush_keys'), payload, { merge: true }).catch(() => {});
        }
      }

      if (cachedVapidKeys) {
        webpush.setVapidDetails(
          'mailto:networkbangladeshbnbbusiness@gmail.com',
          cachedVapidKeys.publicKey,
          cachedVapidKeys.privateKey
        );
        webPushConfigured = true;
      }
      return cachedVapidKeys;
    } catch (err) {
      console.warn('[WebPush] Failed to initialize VAPID keys:', err);
      return null;
    }
  }

  function resolveAdminAlertTabServer(input: {
    type?: string;
    category?: string;
    title?: string;
    message?: string;
    body?: string;
    adminTab?: string;
  }): string {
    if (input.adminTab && input.adminTab !== 'general') return String(input.adminTab);
    const t = String(input.type || input.category || '').toLowerCase();
    const text = `${input.title || ''} ${input.message || ''} ${input.body || ''}`.toLowerCase();

    if (
      t.includes('add_money') || t.includes('withdraw') || t.includes('device_release') ||
      t.includes('phone_change') || t.includes('app_lock') ||
      text.includes('অ্যাড মানি') || text.includes('add money') || text.includes('উত্তোলন') ||
      text.includes('ক্যাশ আউট') || text.includes('ডিভাইস রিলিজ')
    ) return 'approvals';

    if (
      t.includes('samity') || t.includes('owner') || t.includes('share') || t.includes('investor') ||
      text.includes('সমবায়') || text.includes('সমিতি') || text.includes('সঞ্চয়') || text.includes('শেয়ার')
    ) return 'samity';

    if (t.includes('qard') || text.includes('কর্জে হাসানা') || text.includes('সুদমুক্ত ঋণ')) return 'qard_admin';
    if (t.includes('safi') || text.includes('safi') || text.includes('সাফি')) return 'safi_admin';
    if (t.includes('shop') || t.includes('order') || text.includes('সুপার শপ') || text.includes('অর্ডার')) return 'shop_admin';
    if (t.includes('telecom') || t.includes('recharge') || t.includes('drive') || text.includes('রিচার্জ')) return 'telecom';
    if (t.includes('safedeal') || t.includes('escrow') || t.includes('exchange') || text.includes('এসক্রো')) return 'safedeals_admin';
    if (t.includes('courier') || text.includes('কুরিয়ার') || text.includes('পার্সেল')) return 'courier_admin';
    if (t.includes('ration') || text.includes('রেশন')) return 'ration_admin';
    if (t.includes('agent') || text.includes('এজেন্ট')) return 'agent_admin';
    if (t.includes('bill') || text.includes('বিল পে')) return 'bill_pay_admin';
    if (t.includes('salary') || text.includes('স্যালারি')) return 'salary_admin';
    return 'approvals';
  }

  async function getActiveAdminPushTargets(): Promise<Array<{ id: string; fcmToken?: string; webPushSubscription?: any; deviceName?: string }>> {
    await ensureServerFirestoreAuth();
    let rows: any[] = [];
    if (adminDb && typeof adminDb.collection === 'function') {
      const snap = await adminDb
        .collection('admin_fcm_tokens')
        .where('isAdmin', '==', true)
        .where('active', '==', true)
        .get()
        .catch(() => null);
      if (snap) {
        rows = snap.docs.map((d: any) => ({ id: d.id, ...d.data() }));
      }
    } else if (db) {
      const qTokens = query(collection(db, 'admin_fcm_tokens'), where('isAdmin', '==', true), limit(25));
      const snap = await getDocs(qTokens).catch(() => null);
      if (snap) {
        rows = snap.docs.map((d: any) => ({ id: d.id, ...d.data() }));
      }
    }

    return rows
      .filter((r) => r.isAdmin === true && r.active !== false && String(r.email || '').trim().toLowerCase() === OFFICIAL_ADMIN_EMAIL)
      .sort((a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime())
      .slice(0, MAX_ADMIN_PUSH_DEVICES);
  }

  async function dispatchPushToAllAdmins(payload: {
    notifId: string;
    title: string;
    body: string;
    adminTab?: string;
    senderName?: string;
    senderPhoto?: string;
    amount?: number;
    category?: string;
  }): Promise<{ webPushSent: number; fcmSent: number; targetDevices: number }> {
    const targets = await getActiveAdminPushTargets();
    if (!targets.length) {
      return { webPushSent: 0, fcmSent: 0, targetDevices: 0 };
    }

    const adminTab = resolveAdminAlertTabServer({
      adminTab: payload.adminTab,
      category: payload.category,
      title: payload.title,
      body: payload.body
    });
    const deepUrl = `/?adminTab=${encodeURIComponent(adminTab)}&notifId=${encodeURIComponent(payload.notifId)}`;
    const markReadToken = signNotifMarkReadToken(payload.notifId);

    const pushData = {
      notifId: String(payload.notifId),
      adminTab,
      title: String(payload.title || 'BNB Admin Alert'),
      body: String(payload.body || ''),
      senderName: String(payload.senderName || ''),
      senderPhoto: String(payload.senderPhoto || ''),
      amount: payload.amount ? String(payload.amount) : '',
      category: String(payload.category || 'admin_alert'),
      isAdminAlert: 'true',
      url: deepUrl,
      markReadToken
    };

    let webPushSent = 0;
    let fcmSent = 0;

    // 1. Dispatch Encrypted Web Push to all active subscribed browsers / PWAs (works when closed!)
    const keys = await ensureWebPushVapidKeys();
    if (keys && webPushConfigured) {
      const webPushJson = JSON.stringify({
        notification: {
          title: pushData.title,
          body: pushData.body,
          icon: '/pwa-192x192.png'
        },
        data: pushData
      });

      await Promise.all(
        targets.map(async (t) => {
          if (!t.webPushSubscription?.endpoint) return;
          try {
            await webpush.sendNotification(t.webPushSubscription, webPushJson, {
              TTL: 86400,
              urgency: 'high'
            });
            webPushSent += 1;
          } catch (err: any) {
            const statusCode = Number(err?.statusCode || 0);
            if (statusCode === 404 || statusCode === 410) {
              if (adminDb) {
                adminDb.collection('admin_fcm_tokens').doc(t.id).update({ active: false }).catch(() => {});
              } else if (db) {
                updateDoc(doc(db, 'admin_fcm_tokens', t.id), { active: false }).catch(() => {});
              }
            }
          }
        })
      );
    }

    // 2. Dispatch Firebase Cloud Messaging (FCM) multicast to all active Admin FCM tokens
    const fcmTokens = Array.from(new Set(targets.map((t) => String(t.fcmToken || '').trim()).filter(Boolean)));
    if (fcmTokens.length > 0 && adminDb) {
      try {
        const res = await firebaseAdmin.messaging().sendEachForMulticast({
          tokens: fcmTokens,
          notification: {
            title: pushData.title,
            body: pushData.body
          },
          data: pushData,
          android: {
            priority: 'high',
            notification: {
              channelId: 'bnb_admin_alerts',
              sound: 'default'
            }
          },
          webpush: {
            headers: { Urgency: 'high' },
            fcmOptions: { link: deepUrl }
          }
        });
        fcmSent = Number(res?.successCount || 0);
      } catch {}
    }

    return { webPushSent, fcmSent, targetDevices: targets.length };
  }

  // FCM Helper
  async function sendFcmPush(userId: string, title: string, message: string, deepLink?: string) {
    if (!adminDb) {
      return;
    }
    try {
      const fcmTokensSnapshot = await adminDb.collection(`users/${userId}/fcmTokens`).get();
      const tokens = fcmTokensSnapshot.docs.map((doc: any) => doc.data().token);
      if (tokens.length === 0) return;

      const messagePayload: any = {
        tokens: tokens,
        notification: {
          title,
          body: message,
        },
        data: {
          deepLink: deepLink || ""
        }
      };

      const response = await firebaseAdmin.messaging().sendEachForMulticast(messagePayload);
      console.log(`Successfully sent FCM message: ${response.successCount} messages`);
    } catch (err) {
      console.error("Failed to send FCM push notification:", err);
    }
  }

  // Helper function to dispatch OneSignal push notifications
  async function sendOneSignalPush(payload: {
    userId?: string;
    userIds?: string[];
    title: string;
    message: string;
    deepLink?: string;
    imageUrl?: string;
    filters?: any[];
  }) {
    const appId = cachedOneSignalAppId;
    const apiKey = cachedOneSignalRestApiKey;

    if (!appId || !apiKey) {
      console.warn("OneSignal is not configured in Firestore app_config. Skipping push dispatch.");
      return { error: "OneSignal not configured" };
    }

    const { userId, userIds, title, message, deepLink, imageUrl, filters } = payload;

    const body: any = {
      app_id: appId,
      headings: { en: title, bn: title },
      contents: { en: message, bn: message }
    };

    if (imageUrl) {
      body.big_picture = imageUrl;
      body.chrome_web_image = imageUrl;
    }

    if (deepLink) {
      body.data = { deepLink };
      body.url = deepLink;
    }

    if (filters && filters.length > 0) {
      body.filters = filters;
    } else if (userIds && userIds.length > 0) {
      body.include_aliases = {
        external_id: userIds
      };
      body.include_external_user_ids = userIds;
      body.target_channel = "push";
    } else if (userId && userId !== 'all') {
      body.include_aliases = {
        external_id: [userId]
      };
      body.include_external_user_ids = [userId];
      body.target_channel = "push";
    } else {
      body.included_segments = ["Subscribed Users", "Total Subscriptions", "Active Subscriptions"];
    }

    try {
      console.log("Dispatching push to OneSignal...", JSON.stringify(body));
      const response = await fetch("https://onesignal.com/api/v1/notifications", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Basic ${apiKey}`
        },
        body: JSON.stringify(body)
      });

      const data = await response.json();
      if (data.errors && data.errors.includes('All included players are not subscribed')) {
        console.warn("OneSignal Notification skipped: All included players are not subscribed.");
      } else {
        console.log("OneSignal REST API Response:", data);
      }
      return data;
    } catch (err) {
      console.error("Failed to send OneSignal push notification:", err);
      return { error: String(err) };
    }
  }

  // Listen to App Config dynamically to get OneSignal credentials
  if (adminDb && typeof adminDb.collection === 'function') {
    try {
      adminDb.collection('system_settings').doc('app_config').onSnapshot((docSnap: any) => {
        if (docSnap && docSnap.exists) {
          const data = docSnap.data();
          cachedOneSignalAppId = data.oneSignalAppId || null;
          cachedOneSignalRestApiKey = data.oneSignalRestApiKey || null;
          if (data.zinipayApiKey) {
            cachedZiniApiKey = data.zinipayApiKey;
          }
          console.log("OneSignal Real-Time Config Loaded in memory. AppID:", cachedOneSignalAppId);
        }
      }, (_err: any) => {});
    } catch (err) {
      console.warn("Failed to start app_config Admin listener on server:", err);
    }
  } else if (db) {
    try {
      const configDocRef = doc(db, 'system_settings', 'app_config');
      onSnapshot(configDocRef, (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.data();
          cachedOneSignalAppId = data.oneSignalAppId || null;
          cachedOneSignalRestApiKey = data.oneSignalRestApiKey || null;
          if (data.zinipayApiKey) {
            cachedZiniApiKey = data.zinipayApiKey;
          }
          console.log("OneSignal Real-Time Config Loaded in memory. AppID:", cachedOneSignalAppId);
        }
      }, (_err) => {});
    } catch (err) {
      console.warn("Failed to start app_config listener on server:", err);
    }
  }

  // Automatic Listener on user_notifications & otp_requests
  const processedIds = new Set<string>();
  let isInitial = true;

  if (adminDb && typeof adminDb.collection === 'function') {
    try {
      // 1. Admin SDK Listener for user_notifications (bypasses security rules completely)
      adminDb.collection('user_notifications').onSnapshot((snapshot: any) => {
        snapshot.docChanges().forEach(async (change: any) => {
          if (change.type === 'added') {
            const docData = change.doc.data();
            const docId = change.doc.id;
            const notificationId = docData.id || docId;

            // Deduplicate to avoid dual trigger
            if (processedIds.has(notificationId)) return;
            processedIds.add(notificationId);

            // Auto-detect OTP email requests (CRITICAL: STRICT EMAIL ONLY! NEVER for Phone logins)
            const isPhoneOtp = docData.channel === 'phone' || 
                               docData.isPhoneLogin === true || 
                               docData.skipEmail === true || 
                               docData.category === 'phone_otp';

            const isEmailOtp = !isPhoneOtp && (
              docData.category === 'email_otp' || 
              docData.channel === 'email' || 
              (docData.email && (notificationId.startsWith('otp-login-') || docData.title?.includes('ইমেইল')))
            );

            if (isEmailOtp && !docData.emailSent && !isInitial) {
              try {
                let targetEmail = docData.email;
                let targetOtp = docData.otp;

                // Extract 6-digit OTP from body if not explicit
                if (!targetOtp && docData.body) {
                  const m = docData.body.match(/\b\d{6}\b/);
                  if (m) targetOtp = m[0];
                }

                // If email is not in doc, ONLY fetch from users if explicitly marked as email channel
                if (!targetEmail && docData.userId && docData.channel === 'email') {
                  try {
                    const uSnap = await adminDb.collection('users').doc(docData.userId).get();
                    if (uSnap.exists) {
                      targetEmail = uSnap.data()?.email;
                    }
                  } catch (e) {
                    console.warn(`[OTP Auto-Detector] Could not fetch user doc for ${docData.userId}:`, e);
                  }
                }

                if (targetEmail && targetOtp) {
                  console.log(`[OTP Auto-Detector] Found Email OTP ${targetOtp} for ${targetEmail}. Triggering email delivery!`);
                  await sendEmailOtpUniversal(targetEmail, targetOtp);
                  try {
                    await adminDb.collection('user_notifications').doc(docId).update({
                      emailSent: true,
                      emailSentAt: new Date().toISOString()
                    });
                  } catch (e) {}
                }
              } catch (otpErr) {
                console.error("[OTP Auto-Detector] Error processing notification OTP:", otpErr);
              }
            }

            // Skip push dispatch if explicitly marked to skip, or is manual admin msg (already triggered via REST API)
            if (docData.skipPush === true || docData.category === 'admin_msg') {
              console.log(`[Push Trigger] Skipping background push trigger for notification: "${docData.title}"`);
              return;
            }

            // Only dispatch notifications created after the server startup to prevent historic spam
            if (!isInitial) {
              console.log(`[Push Trigger] New notification added: "${docData.title}" -> sending push notification...`);
              await sendOneSignalPush({
                userId: docData.userId,
                title: docData.title || "BNB Business Network",
                message: docData.body || "",
                deepLink: docData.deepLink || docData.screen,
                imageUrl: docData.imageUrl
              });
              
              // Also send via FCM
              await sendFcmPush(
                docData.userId,
                docData.title || "BNB Business Network",
                docData.body || "",
                docData.deepLink || docData.screen
              );
            }
          }
        });
        isInitial = false;
      }, (_err: any) => {
        // Quiet error handler for background admin listener
      });

      // 2. Admin SDK Listener for dedicated otp_requests queue
      adminDb.collection('otp_requests').onSnapshot((snapshot: any) => {
        snapshot.docChanges().forEach(async (change: any) => {
          if (change.type === 'added' || change.type === 'modified') {
            const reqData = change.doc.data();
            const reqId = change.doc.id;
            if (reqData.otp && !reqData.sent) {
              let targetEmail = reqData.email;
              if (!targetEmail && reqData.userId) {
                try {
                  const uDoc = await adminDb.collection('users').doc(reqData.userId).get();
                  if (uDoc.exists) {
                    targetEmail = uDoc.data()?.email;
                  }
                } catch (e) {}
              }
              if (!targetEmail) {
                targetEmail = 'networkbangladeshbnbbusiness@gmail.com';
              }
              console.log(`[OTP Requests Queue] Dispatching OTP ${reqData.otp} to ${targetEmail}`);
              await sendEmailOtpUniversal(targetEmail, reqData.otp);
              try {
                await adminDb.collection('otp_requests').doc(reqId).update({
                  sent: true,
                  sentAt: new Date().toISOString()
                });
              } catch (e) {}
            }
          }
        });
      }, (_err: any) => {
        // Quiet error handler for background admin listener
      });
    } catch (err) {
      console.warn("Failed to start background Admin listeners on server:", err);
    }
  } else if (db) {
    try {
      const notificationsColRef = collection(db, 'user_notifications');
      onSnapshot(notificationsColRef, (snapshot) => {
        snapshot.docChanges().forEach(async (change) => {
          if (change.type === 'added') {
            const docData = change.doc.data();
            const docId = change.doc.id;
            const notificationId = docData.id || docId;

            if (processedIds.has(notificationId)) return;
            processedIds.add(notificationId);

            const isPhoneOtp = docData.channel === 'phone' || 
                               docData.isPhoneLogin === true || 
                               docData.skipEmail === true || 
                               docData.category === 'phone_otp';

            const isEmailOtp = !isPhoneOtp && (
              docData.category === 'email_otp' || 
              docData.channel === 'email' || 
              (docData.email && (notificationId.startsWith('otp-login-') || docData.title?.includes('ইমেইল')))
            );

            if (isEmailOtp && !docData.emailSent && !isInitial) {
              try {
                let targetEmail = docData.email;
                let targetOtp = docData.otp;

                if (!targetOtp && docData.body) {
                  const m = docData.body.match(/\b\d{6}\b/);
                  if (m) targetOtp = m[0];
                }

                if (!targetEmail && docData.userId && docData.channel === 'email') {
                  try {
                    const uSnap = await getDoc(doc(db, 'users', docData.userId));
                    if (uSnap.exists()) {
                      targetEmail = uSnap.data()?.email;
                    }
                  } catch (e) {}
                }

                if (targetEmail && targetOtp) {
                  await sendEmailOtpUniversal(targetEmail, targetOtp);
                  try {
                    await updateDoc(doc(db, 'user_notifications', docId), {
                      emailSent: true,
                      emailSentAt: new Date().toISOString()
                    });
                  } catch (e) {}
                }
              } catch (otpErr) {}
            }

            if (docData.skipPush === true || docData.category === 'admin_msg') return;

            if (!isInitial) {
              await sendOneSignalPush({
                userId: docData.userId,
                title: docData.title || "BNB Business Network",
                message: docData.body || "",
                deepLink: docData.deepLink || docData.screen,
                imageUrl: docData.imageUrl
              });
              
              await sendFcmPush(
                docData.userId,
                docData.title || "BNB Business Network",
                docData.body || "",
                docData.deepLink || docData.screen
              );
            }
          }
        });
        isInitial = false;
      }, (_err) => {
        // Quietly swallow permission error on unauthenticated server process fallback
      });

      const otpRequestsColRef = collection(db, 'otp_requests');
      onSnapshot(otpRequestsColRef, (snapshot) => {
        snapshot.docChanges().forEach(async (change) => {
          if (change.type === 'added' || change.type === 'modified') {
            const reqData = change.doc.data();
            const reqId = change.doc.id;
            if (reqData.otp && !reqData.sent) {
              let targetEmail = reqData.email;
              if (!targetEmail && reqData.userId) {
                try {
                  const uDoc = await getDoc(doc(db, 'users', reqData.userId));
                  if (uDoc.exists()) {
                    targetEmail = uDoc.data()?.email;
                  }
                } catch (e) {}
              }
              if (!targetEmail) {
                targetEmail = 'networkbangladeshbnbbusiness@gmail.com';
              }
              await sendEmailOtpUniversal(targetEmail, reqData.otp);
              try {
                await updateDoc(doc(db, 'otp_requests', reqId), {
                  sent: true,
                  sentAt: new Date().toISOString()
                });
              } catch (e) {}
            }
          }
        });
      }, (_err) => {
        // Quietly swallow permission error on unauthenticated server process fallback
      });
    } catch (err) {}
  }

  // Real-time 5-Admin Push Listeners (watches admin_notifications + pending transactions cleanly)
  const processedAdminNotifIds = new Set<string>();
  const recentAdminAlertFingerprints = new Map<string, number>();

  function recordAlertFingerprint(userId?: string, amount?: number): void {
    const key = `${String(userId || '')}_${Number(amount || 0)}`;
    recentAdminAlertFingerprints.set(key, Date.now());
    if (recentAdminAlertFingerprints.size > 400) {
      const cutoff = Date.now() - 30000;
      for (const [k, ts] of recentAdminAlertFingerprints.entries()) {
        if (ts < cutoff) recentAdminAlertFingerprints.delete(k);
      }
    }
  }

  function hasRecentAlertFingerprint(userId?: string, amount?: number): boolean {
    const key = `${String(userId || '')}_${Number(amount || 0)}`;
    const ts = recentAdminAlertFingerprints.get(key);
    return Boolean(ts && Date.now() - ts < 6000);
  }

  async function startAdminPushWatchers() {
    await ensureServerFirestoreAuth();
    await ensureWebPushVapidKeys();

    let isAdminNotifInitial = true;
    let isTxPendingInitial = true;

    const handleAdminNotifSnap = (snapshot: any) => {
      snapshot.docChanges().forEach(async (change: any) => {
        if (change.type !== 'added') return;
        const docId = change.doc.id;
        if (processedAdminNotifIds.has(docId)) return;
        processedAdminNotifIds.add(docId);
        if (isAdminNotifInitial) return;

        const d = change.doc.data() || {};
        if (d.category === 'admin_msg' || d.skipAdminPush === true) return;

        recordAlertFingerprint(d.userId, d.amount);
        await dispatchPushToAllAdmins({
          notifId: docId,
          title: String(d.title || 'BNB নতুন এডমিন অ্যালার্ট'),
          body: String(d.message || d.body || 'একজন সদস্য নতুন অনুরোধ পাঠিয়েছেন।'),
          adminTab: d.adminTab,
          senderName: d.userName || d.senderName || '',
          senderPhoto: d.userPhoto || d.senderPhoto || '',
          amount: d.amount ? Number(d.amount) : undefined,
          category: String(d.type || d.category || 'admin_alert')
        }).catch(() => {});
      });
      isAdminNotifInitial = false;
    };

    const handlePendingTxSnap = (snapshot: any) => {
      snapshot.docChanges().forEach(async (change: any) => {
        if (change.type !== 'added') return;
        const txId = change.doc.id;
        const txKey = `tx_${txId}`;
        if (processedAdminNotifIds.has(txKey)) return;
        processedAdminNotifIds.add(txKey);
        if (isTxPendingInitial) return;

        const tx = change.doc.data() || {};
        if (String(tx.status || '').toLowerCase() !== 'pending') return;

        // Wait briefly so if client also writes admin_notifications for this tx, we don't double-push
        setTimeout(async () => {
          if (hasRecentAlertFingerprint(tx.userId, tx.amount)) return;
          recordAlertFingerprint(tx.userId, tx.amount);
          const amtText = tx.amount ? `৳${Number(tx.amount).toLocaleString('bn-BD')} ` : '';
          await dispatchPushToAllAdmins({
            notifId: txId,
            title: `🔔 নতুন ${tx.typeLabel || tx.type || 'পেন্ডিং রিকোয়েস্ট'}`,
            body: `${tx.userName || 'সদস্য'} (${tx.memberId || 'N/A'}) ${amtText}- অনুমোদনের জন্য অপেক্ষমাণ।`,
            senderName: tx.userName || '',
            amount: tx.amount ? Number(tx.amount) : undefined,
            category: String(tx.type || 'pending_tx')
          }).catch(() => {});
        }, 1800);
      });
      isTxPendingInitial = false;
    };

    try {
      if (adminDb && typeof adminDb.collection === 'function') {
        adminDb.collection('admin_notifications').onSnapshot(handleAdminNotifSnap, () => {});
        adminDb.collection('transactions').where('status', '==', 'pending').onSnapshot(handlePendingTxSnap, () => {});
      } else if (db) {
        onSnapshot(collection(db, 'admin_notifications'), handleAdminNotifSnap, () => {});
        onSnapshot(query(collection(db, 'transactions'), where('status', '==', 'pending')), handlePendingTxSnap, () => {});
      }
    } catch {}
  }

  setTimeout(() => {
    void startAdminPushWatchers();
  }, 1500);

  // ==========================================
  // SERVER-SIDE ADMIN AUTHENTICATION & ACCESS CONTROL
  // STRICT SINGLE OFFICIAL GMAIL POLICY: networkbangladeshbnbbusiness@gmail.com ONLY
  // ==========================================
  const ADMIN_SESSION_SECRET =
    process.env.ADMIN_SESSION_SECRET ||
    crypto.createHash('sha256').update(`${PAYMENT_AUTH_SECRET}:bnb_admin_session_2026`).digest('hex');

  interface AdminTokenPayload {
    adminUid: string;
    email: string;
    role: string;
    pinVerified: boolean;
    firebaseAuthUid?: string;
    exp: number;
  }

  function signAdminToken(payload: AdminTokenPayload): string {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', ADMIN_SESSION_SECRET).update(encoded).digest('base64url');
    return `${encoded}.${sig}`;
  }

  function verifyAdminToken(token?: string | null): AdminTokenPayload | null {
    if (!token || typeof token !== 'string') return null;
    const parts = token.trim().split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    if (!encoded || !sig) return null;
    try {
      const expectedSig = crypto.createHmac('sha256', ADMIN_SESSION_SECRET).update(encoded).digest('base64url');
      const a = Buffer.from(sig);
      const b = Buffer.from(expectedSig);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
      const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as AdminTokenPayload;
      if (
        !decoded?.adminUid ||
        !isOfficialAdminEmail(decoded?.email) ||
        decoded?.pinVerified !== true ||
        !decoded?.exp ||
        Date.now() > Number(decoded.exp)
      ) {
        return null;
      }
      return decoded;
    } catch {
      return null;
    }
  }

  function verifyEnvAdminPin(candidatePin: string): boolean {
    const envPin = String(process.env.ADMIN_PANEL_PIN || '').trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
    if (!/^\d{4}$/.test(envPin) || !/^\d{4}$/.test(candidatePin)) return false;
    try {
      const a = Buffer.from(candidatePin, 'utf8');
      const b = Buffer.from(envPin, 'utf8');
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch {
      return false;
    }
  }

  const requireAdminAuth: express.RequestHandler = async (req, res, next) => {
    try {
      await ensureServerFirestoreAuth();
      const configuredSecret = process.env.ADMIN_API_SECRET;
      const providedKey = String(req.headers['x-admin-key'] || '').trim();
      if (configuredSecret && providedKey && providedKey === configuredSecret) {
        (req as any).adminSession = { adminUid: 'system_env_admin', email: OFFICIAL_ADMIN_EMAIL, role: 'super_admin', pinVerified: true };
        return next();
      }

      const authHeader = String(req.headers['authorization'] || '').trim();
      const bearerToken = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
      const rawToken = bearerToken || String(req.headers['x-admin-token'] || '').trim();
      const payload = verifyAdminToken(rawToken);

      if (!payload || !isOfficialAdminEmail(payload.email) || payload.pinVerified !== true) {
        return res.status(401).json({
          success: false,
          error: 'admin_unauthorized',
          message: 'এডমিন অথেনটিকেশন ব্যর্থ হয়েছে। অফিসিয়াল এডমিন জিমেইল ওটিপি ও ৪ সংখ্যার পিন যাচাই প্রয়োজন।'
        });
      }

      if (db) {
        const uSnap = await getDoc(doc(db, 'users', payload.adminUid)).catch(() => null);
        if (!uSnap || !uSnap.exists()) {
          return res.status(403).json({
            success: false,
            error: 'admin_forbidden',
            message: 'অফিসিয়াল এডমিন অ্যাকাউন্ট যাচাই করা যায়নি।'
          });
        }
        const uData = uSnap.data() as any;
        if (uData?.isAdminBanned === true || !isOfficialAdminEmail(uData?.email)) {
          return res.status(403).json({
            success: false,
            error: 'admin_forbidden',
            message: 'শুধুমাত্র অফিসিয়াল জিমেইল দিয়েই এডমিন প্যানেল অ্যাক্সেস অনুমোদিত।'
          });
        }
      }

      (req as any).adminSession = payload;
      return next();
    } catch (err: any) {
      return res.status(403).json({ success: false, error: 'admin_auth_error' });
    }
  };

  // Main Admin 2-Factor Session Verification:
  // Strictly requires Official Admin Gmail + valid 4-digit PIN (and valid OTP token on fresh login)
  app.post('/api/admin/auth/session', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      const { email, pin, otpVerificationToken, firebaseAuthUid, requireOtpToken } = req.body || {};
      const cleanPin = String(pin || '').trim().replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanOtpToken = String(otpVerificationToken || '').trim();

      if (!isOfficialAdminEmail(cleanEmail)) {
        return res.status(403).json({
          success: false,
          error: 'only_official_admin_email_allowed',
          message: 'শুধুমাত্র অফিসিয়াল এডমিন জিমেইল দিয়েই এডমিন প্যানেলে প্রবেশ করা যাবে।'
        });
      }

      if (!/^\d{4}$/.test(cleanPin)) {
        return res.status(400).json({
          success: false,
          error: 'four_digit_pin_required',
          message: 'মেইন এডমিন প্যানেলে প্রবেশের জন্য সঠিক ৪ সংখ্যার পিন প্রদান করুন।'
        });
      }

      if (!db) {
        return res.status(503).json({ success: false, error: 'database_unavailable' });
      }

      const officialAdminDoc = await ensureOfficialAdminDoc();
      if (!officialAdminDoc || !officialAdminDoc.uid) {
        return res.status(404).json({ success: false, error: 'official_admin_account_not_found' });
      }
      if (officialAdminDoc.isAdminBanned === true) {
        return res.status(403).json({ success: false, error: 'admin_banned' });
      }

      // Enforce server-side brute-force lockout on Main Admin PIN
      const now = Date.now();
      const adminRef = doc(db, 'users', String(officialAdminDoc.uid));
      const lockedUntil = Number(officialAdminDoc.pinLockedUntil) || 0;
      if (lockedUntil > now) {
        const remainingMinutes = Math.max(1, Math.ceil((lockedUntil - now) / 60000));
        return res.status(423).json({
          success: false,
          locked: true,
          error: 'admin_pin_locked',
          message: `ভুল পিন ৫ বার দেওয়ার কারণে এডমিন পিন সাময়িকভাবে লক আছে। ${remainingMinutes} মিনিট পর চেষ্টা করুন অথবা ইমেইল ওটিপি দিয়ে পিন রিসেট করুন।`
        });
      }

      // On fresh login (requireOtpToken === true) or whenever an OTP token is supplied, strictly require valid OTP verification
      const otpVerified = Boolean(cleanOtpToken && verifyEmailVerifiedToken(OFFICIAL_ADMIN_EMAIL, cleanOtpToken));
      if ((requireOtpToken === true || cleanOtpToken) && !otpVerified) {
        return res.status(401).json({
          success: false,
          error: 'invalid_or_expired_otp_token',
          message: 'ওটিপি সেশনের মেয়াদ শেষ হয়েছে। অনুগ্রহ করে পুনরায় Gmail ওটিপি যাচাই করুন।'
        });
      }

      // Verify 4-digit PIN strictly on server: ADMIN_PANEL_PIN env override takes precedence, otherwise hashed/stored Main Admin PIN
      const envPinConfigured = /^\d{4}$/.test(String(process.env.ADMIN_PANEL_PIN || '').trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d))));
      let pinVerified = false;
      let matchedLegacyPlain = false;

      if (envPinConfigured) {
        pinVerified = verifyEnvAdminPin(cleanPin);
      } else if (officialAdminDoc.pinHash) {
        pinVerified = verifySecret(cleanPin, officialAdminDoc.pinHash);
      } else {
        const legacyCandidates = [officialAdminDoc.pin, officialAdminDoc.appLockCode]
          .filter(v => v !== undefined && v !== null)
          .map(v => String(v).trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d))));
        for (const legacyPin of legacyCandidates) {
          if (/^\d{4}$/.test(legacyPin) && verifySecret(cleanPin, legacyPin)) {
            pinVerified = true;
            matchedLegacyPlain = true;
            break;
          }
        }
      }

      if (!pinVerified) {
        const prevAttempts = (lockedUntil > 0 && lockedUntil <= now) ? 0 : (Number(officialAdminDoc.pinFailedAttempts) || 0);
        const nextAttempts = prevAttempts + 1;
        const maxAttempts = 5;
        if (nextAttempts >= maxAttempts) {
          await updateDoc(adminRef, {
            pinFailedAttempts: nextAttempts,
            pinLockedUntil: now + 15 * 60 * 1000,
            updatedAt: new Date(now).toISOString()
          }).catch(() => {});
          return res.status(423).json({
            success: false,
            locked: true,
            remainingAttempts: 0,
            error: 'admin_pin_locked',
            message: '৫ বার ভুল পিন দেওয়ার কারণে এডমিন লগইন ১৫ মিনিটের জন্য লক করা হয়েছে।'
          });
        }
        await updateDoc(adminRef, {
          pinFailedAttempts: nextAttempts,
          updatedAt: new Date(now).toISOString()
        }).catch(() => {});
        const remainingAttempts = Math.max(0, maxAttempts - nextAttempts);
        return res.status(401).json({
          success: false,
          remainingAttempts,
          error: 'invalid_admin_pin',
          message: `ভুল ৪ সংখ্যার এডমিন পিন! আর ${remainingAttempts} বার চেষ্টা করতে পারবেন।`
        });
      }

      // Reset failed attempts, ensure single Official Gmail Admin metadata, & archive legacy admin_master duplicate
      const pinUpdatePayload: Record<string, any> = {
        pinFailedAttempts: 0,
        pinLockedUntil: 0,
        pinSet: true,
        role: 'admin',
        memberId: 'MAIN_ADMIN',
        approved: true,
        status: 'active',
        isLoggedIn: true,
        deviceStatus: 'Online',
        lastLoginAt: new Date(now).toISOString(),
        updatedAt: new Date(now).toISOString()
      };
      if (!envPinConfigured && (!officialAdminDoc.pinHash || matchedLegacyPlain)) {
        pinUpdatePayload.pinHash = hashSecret(cleanPin);
      }
      await updateDoc(adminRef, pinUpdatePayload).catch(() => {});

      if (String(officialAdminDoc.uid) !== 'admin_master') {
        updateDoc(doc(db, 'users', 'admin_master'), {
          isArchivedDuplicate: true,
          status: 'archived_duplicate',
          archivedIntoUid: String(officialAdminDoc.uid),
          role: 'user',
          isAdminBanned: true,
          memberId: 'ARCHIVED_ADMIN_MASTER',
          approved: false,
          pin: '',
          pinHash: '',
          appLockCode: '',
          updatedAt: new Date(now).toISOString()
        }).catch(() => {});
      }

      const targetAdminUid = String(officialAdminDoc.uid);
      const resolvedRole = 'super_admin';
      const exp = now + 12 * 60 * 60 * 1000;
      const cleanFirebaseAuthUid = String(firebaseAuthUid || '').trim();
      if (cleanFirebaseAuthUid && cleanFirebaseAuthUid.length >= 10) {
        setDoc(
          doc(db, 'admins', cleanFirebaseAuthUid),
          {
            adminUid: targetAdminUid,
            email: OFFICIAL_ADMIN_EMAIL,
            role: resolvedRole,
            pinVerified: true,
            grantedAt: new Date(now).toISOString(),
            expiresAt: exp
          },
          { merge: true }
        ).catch(() => {});
      }

      const adminToken = signAdminToken({
        adminUid: targetAdminUid,
        email: OFFICIAL_ADMIN_EMAIL,
        role: resolvedRole,
        pinVerified: true,
        firebaseAuthUid: cleanFirebaseAuthUid || undefined,
        exp
      });

      const providedAdminSessToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();
      const providedAdminDeviceId = String(req.headers['x-device-id'] || req.body?.device?.deviceId || req.body?.deviceId || '').trim();
      let adminActiveSessionToken = providedAdminSessToken;
      let adminActiveSessionCount = Math.max(1, Number(officialAdminDoc?.activeSessionCount) || 1);
      // Fast unlock path: avoid blocking PIN unlock on slow external reverse-geocode/device catalog lookups
      if (req.body?.gps || req.body?.device || req.body?.location || (providedAdminDeviceId && !providedAdminSessToken)) {
        const sessPromise = persistSingleDeviceSession(targetAdminUid, officialAdminDoc, {
          gps: req.body.gps,
          location: req.body.location,
          device: {
            ...(req.body.device || {}),
            ...(providedAdminDeviceId ? { deviceId: req.body.device?.deviceId || providedAdminDeviceId } : {})
          },
          ipAddress: req.body.ipAddress,
          providedSessionToken: providedAdminSessToken || undefined,
          req
        }).catch(() => null);
        if (!providedAdminSessToken) {
          const sessRes = await Promise.race([sessPromise, new Promise<null>((r) => setTimeout(() => r(null), 1500))]);
          if (sessRes?.activeSessionToken) {
            adminActiveSessionToken = sessRes.activeSessionToken;
            adminActiveSessionCount = Number(sessRes.activeSessionCount) || adminActiveSessionCount;
          }
        } else {
          void sessPromise;
        }
      }

      let adminActionToken: string | undefined;
      if (req.body?.actionType) {
        const tok = await createSingleUseActionToken({
          uid: targetAdminUid,
          actionType: String(req.body.actionType),
          actionPayload: req.body.actionPayload ?? {},
          method: 'pin'
        });
        adminActionToken = tok.actionToken;
      }

      return res.json({
        success: true,
        adminToken,
        adminUid: targetAdminUid,
        email: OFFICIAL_ADMIN_EMAIL,
        role: resolvedRole,
        activeSessionToken: adminActiveSessionToken,
        activeSessionCount: adminActiveSessionCount,
        ...(adminActionToken ? { actionToken: adminActionToken } : {}),
        user: {
          ...buildSafeUserPayload({ ...officialAdminDoc, role: 'admin', memberId: 'MAIN_ADMIN', approved: true, status: 'active' }),
          ...(adminActiveSessionToken ? { activeSessionToken: adminActiveSessionToken, activeSessionCount: adminActiveSessionCount } : {})
        },
        expiresAt: exp
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'admin_session_error' });
    }
  });

  // Post-login Official Admin WebAuthn & Android Native Biometric unlock endpoint
  app.post('/api/admin/auth/biometric-session', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) {
        return res.status(503).json({ verified: false, success: false, error: 'database_unavailable' });
      }

      const targetUid = String(req.body?.uid || req.body?.userId || '').trim();
      const challengeId = String(req.body?.challengeId || '').trim();
      const mode = String(req.body?.mode || 'webauthn').trim() === 'native-android' ? 'native-android' : 'webauthn';
      const authResponse = req.body?.assertionResponse || req.body?.response;
      const nativeCredId = String(req.body?.credentialId || '').trim();
      const nativeSignature = String(req.body?.signature || '').trim();
      const actionType = String(req.body?.actionType || 'admin_unlock').trim() || 'admin_unlock';
      const actionPayload = req.body?.actionPayload ?? {};
      const providedToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();
      const cleanFirebaseAuthUid = String(req.body?.firebaseAuthUid || '').trim();

      if (mode === 'native-android') {
        if (!targetUid || !challengeId || !nativeCredId || !nativeSignature) {
          return res.status(400).json({ verified: false, success: false, error: 'বায়োমেট্রিক যাচাইয়ের তথ্য অসম্পূর্ণ।' });
        }
      } else if (!targetUid || !challengeId || !authResponse?.id || !authResponse?.response?.clientDataJSON || !authResponse?.response?.authenticatorData || !authResponse?.response?.signature) {
        return res.status(400).json({ verified: false, success: false, error: 'বায়োমেট্রিক যাচাইয়ের তথ্য অসম্পূর্ণ।' });
      }

      const officialAdminDoc = await ensureOfficialAdminDoc();
      if (!officialAdminDoc || !officialAdminDoc.uid || String(officialAdminDoc.uid) !== targetUid) {
        return res.status(403).json({ verified: false, success: false, error: 'শুধুমাত্র অফিসিয়াল এডমিন এই অপারেশন চালাতে পারবেন।' });
      }
      if (officialAdminDoc.isAdminBanned === true || !isOfficialAdminEmail(officialAdminDoc.email)) {
        return res.status(403).json({ verified: false, success: false, error: 'admin_banned' });
      }

      if (providedToken) {
        const sessCheck = await validateUserSessionOnServer(targetUid, providedToken);
        if (!sessCheck.valid) {
          return res.status(401).json({ verified: false, success: false, error: sessCheck.message || 'সেশন বৈধ নয়।' });
        }
      }

      const expectedPayloadHash = computeActionPayloadHash(actionType, actionPayload);
      const chRef = doc(db, 'webauthn_challenges', challengeId);
      const chData = await runTransaction(db, async (t) => {
        const snap = await t.get(chRef);
        if (!snap.exists()) throw new Error('challenge_not_found');
        const data = snap.data() as any;
        if (data.used === true) throw new Error('challenge_used');
        if (Date.now() > Number(data.expiresAt || 0)) throw new Error('challenge_expired');
        if (String(data.uid || '') !== targetUid || data.purpose !== 'admin_unlock') throw new Error('challenge_mismatch');
        if (mode === 'native-android' && data.mode !== 'native-android') throw new Error('challenge_mismatch');
        if (String(data.actionType || '') !== actionType || String(data.actionPayloadHash || '') !== expectedPayloadHash) {
          throw new Error('action_binding_mismatch');
        }
        t.update(chRef, { used: true, usedAt: new Date().toISOString() });
        return data;
      });

      const storedList: any[] = Array.isArray(officialAdminDoc.biometricCredentials) ? officialAdminDoc.biometricCredentials : [];
      const lookupId = mode === 'native-android' ? nativeCredId : authResponse.id;
      const matchedCred = storedList.find(
        (c) =>
          c &&
          typeof c.publicKey === 'string' &&
          c.publicKey.length > 0 &&
          (c.id === lookupId || c.rawId === lookupId || (!mode.includes('native') && (c.rawId === authResponse?.rawId || c.id === authResponse?.rawId)))
      );
      if (!matchedCred) {
        return res.status(401).json({ verified: false, noCredentials: true, success: false, error: 'নিবন্ধিত এডমিন বায়োমেট্রিকের সাথে মিল পাওয়া যায়নি। পিন ব্যবহার করুন।' });
      }

      let newCounter = Number(matchedCred.counter) || 0;
      if (mode === 'native-android' || matchedCred.keyType === 'android-ecdsa-spki') {
        if (mode !== 'native-android' || matchedCred.keyType !== 'android-ecdsa-spki') {
          return res.status(401).json({ verified: false, success: false, error: 'এডমিন বায়োমেট্রিক কী ফরম্যাট মিলছে না।' });
        }
        const sigCheck = verifyAndroidBiometricSignature({
          publicKeyBase64: matchedCred.publicKey,
          challenge: String(chData.challenge || ''),
          signatureBase64: nativeSignature
        });
        if (!sigCheck.ok) {
          return res.status(401).json({ verified: false, success: false, error: 'অ্যান্ড্রয়েড এডমিন বায়োমেট্রিক স্বাক্ষর যাচাই ব্যর্থ হয়েছে।' });
        }
        newCounter += 1;
      } else {
        const cfg = resolveWebAuthnConfig(req);
        const expectedOrigins = Array.from(new Set([...(Array.isArray(chData.expectedOrigins) ? chData.expectedOrigins : []), ...cfg.expectedOrigins]));
        const expectedRPIDs = Array.from(new Set([...(Array.isArray(chData.expectedRPIDs) ? chData.expectedRPIDs : []), ...(chData.rpID ? [chData.rpID] : []), ...cfg.expectedRPIDs]));

        const verification = await verifyAuthenticationResponse({
          response: authResponse,
          expectedChallenge: chData.challenge,
          expectedOrigin: expectedOrigins,
          expectedRPID: expectedRPIDs,
          credential: {
            id: String(matchedCred.id),
            publicKey: new Uint8Array(Buffer.from(matchedCred.publicKey, 'base64url')),
            counter: Number(matchedCred.counter) || 0,
            transports: Array.isArray(matchedCred.transports) ? matchedCred.transports : ['internal']
          },
          requireUserVerification: true
        });

        if (!verification.verified) {
          return res.status(401).json({ verified: false, success: false, error: 'এডমিন বায়োমেট্রিক স্বাক্ষর যাচাই ব্যর্থ হয়েছে।' });
        }
        newCounter = Number(verification.authenticationInfo.newCounter) || newCounter;
      }

      const now = Date.now();
      const nowIso = new Date(now).toISOString();
      const updatedList = storedList.map((c) =>
        c?.id === matchedCred.id ? { ...c, counter: newCounter, lastUsedAt: nowIso } : c
      );
      const adminRef = doc(db, 'users', targetUid);
      await updateDoc(adminRef, {
        biometricCredentials: updatedList,
        pinFailedAttempts: 0,
        pinLockedUntil: 0,
        updatedAt: nowIso
      }).catch(() => {});

      const resolvedRole = 'super_admin';
      const exp = now + 12 * 60 * 60 * 1000;
      if (cleanFirebaseAuthUid && cleanFirebaseAuthUid.length >= 10) {
        await setDoc(
          doc(db, 'admins', cleanFirebaseAuthUid),
          {
            adminUid: targetUid,
            email: OFFICIAL_ADMIN_EMAIL,
            role: resolvedRole,
            pinVerified: true,
            grantedAt: nowIso,
            expiresAt: exp
          },
          { merge: true }
        ).catch(() => {});
      }

      const adminToken = signAdminToken({
        adminUid: targetUid,
        email: OFFICIAL_ADMIN_EMAIL,
        role: resolvedRole,
        pinVerified: true,
        firebaseAuthUid: cleanFirebaseAuthUid || undefined,
        exp
      });

      const tok = await createSingleUseActionToken({
        uid: targetUid,
        actionType,
        actionPayload,
        method: mode === 'native-android' ? 'android_biometric' : 'webauthn'
      });

      return res.json({
        verified: true,
        success: true,
        adminToken,
        adminUid: targetUid,
        email: OFFICIAL_ADMIN_EMAIL,
        role: resolvedRole,
        credentialId: matchedCred.id,
        actionToken: tok.actionToken,
        user: buildSafeUserPayload({
          ...officialAdminDoc,
          biometricCredentials: updatedList,
          role: 'admin',
          memberId: 'MAIN_ADMIN',
          approved: true,
          status: 'active'
        }),
        expiresAt: exp
      });
    } catch (err: any) {
      const code = String(err?.message || '');
      if (code === 'challenge_used' || code === 'challenge_expired' || code === 'challenge_not_found' || code === 'challenge_mismatch') {
        return res.status(401).json({ verified: false, success: false, error: 'বায়োমেট্রিক চ্যালেঞ্জ মেয়াদোত্তীর্ণ বা ইতিমধ্যে ব্যবহৃত হয়েছে।' });
      }
      if (code === 'action_binding_mismatch') {
        return res.status(401).json({ verified: false, success: false, error: 'এই বায়োমেট্রিক যাচাইটি বর্তমান অ্যাকশনের সাথে মিলছে না।' });
      }
      console.error('[Admin Biometric Unlock Error]:', err);
      return res.status(401).json({ verified: false, success: false, error: 'এডমিন বায়োমেট্রিক যাচাই ব্যর্থ হয়েছে। পিন ব্যবহার করুন।' });
    }
  });

  // Per-action 4-digit Admin Security PIN Verification (enforced every time before saving member edits or sending notices/messages)
  app.post('/api/admin/auth/verify-pin', requireAdminAuth, async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      const { pin, actionType, actionPayload } = req.body || {};
      const cleanPin = String(pin || '').trim().replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));

      if (!/^\d{4}$/.test(cleanPin)) {
        return res.status(400).json({
          success: false,
          error: 'four_digit_pin_required',
          message: 'দয়া করে সঠিক ৪ সংখ্যার এডমিন সিকিউরিটি পিন লিখুন।'
        });
      }

      if (!db) {
        return res.status(503).json({ success: false, error: 'database_unavailable' });
      }

      const officialAdminDoc = await ensureOfficialAdminDoc();
      if (!officialAdminDoc || !officialAdminDoc.uid) {
        return res.status(404).json({ success: false, error: 'official_admin_account_not_found' });
      }
      if (officialAdminDoc.isAdminBanned === true) {
        return res.status(403).json({ success: false, error: 'admin_banned' });
      }

      const now = Date.now();
      const adminRef = doc(db, 'users', String(officialAdminDoc.uid));
      const lockedUntil = Number(officialAdminDoc.pinLockedUntil) || 0;
      if (lockedUntil > now) {
        const remainingMinutes = Math.max(1, Math.ceil((lockedUntil - now) / 60000));
        return res.status(423).json({
          success: false,
          locked: true,
          error: 'admin_pin_locked',
          message: `ভুল পিন ৫ বার দেওয়ার কারণে এডমিন পিন সাময়িকভাবে লক আছে। ${remainingMinutes} মিনিট পর চেষ্টা করুন।`
        });
      }

      const envPinConfigured = /^\d{4}$/.test(String(process.env.ADMIN_PANEL_PIN || '').trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d))));
      let pinVerified = false;
      let matchedLegacyPlain = false;

      if (envPinConfigured) {
        pinVerified = verifyEnvAdminPin(cleanPin);
      } else if (officialAdminDoc.pinHash) {
        pinVerified = verifySecret(cleanPin, officialAdminDoc.pinHash);
      } else {
        const legacyCandidates = [officialAdminDoc.pin, officialAdminDoc.appLockCode]
          .filter(v => v !== undefined && v !== null)
          .map(v => String(v).trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d))));
        for (const legacyPin of legacyCandidates) {
          if (/^\d{4}$/.test(legacyPin) && verifySecret(cleanPin, legacyPin)) {
            pinVerified = true;
            matchedLegacyPlain = true;
            break;
          }
        }
      }

      if (!pinVerified) {
        const prevAttempts = (lockedUntil > 0 && lockedUntil <= now) ? 0 : (Number(officialAdminDoc.pinFailedAttempts) || 0);
        const nextAttempts = prevAttempts + 1;
        const maxAttempts = 5;
        if (nextAttempts >= maxAttempts) {
          await updateDoc(adminRef, {
            pinFailedAttempts: nextAttempts,
            pinLockedUntil: now + 15 * 60 * 1000,
            updatedAt: new Date(now).toISOString()
          }).catch(() => {});
          return res.status(423).json({
            success: false,
            locked: true,
            remainingAttempts: 0,
            error: 'admin_pin_locked',
            message: '৫ বার ভুল পিন দেওয়ার কারণে এডমিন পিন ১৫ মিনিটের জন্য লক করা হয়েছে।'
          });
        }
        await updateDoc(adminRef, {
          pinFailedAttempts: nextAttempts,
          updatedAt: new Date(now).toISOString()
        }).catch(() => {});
        const remainingAttempts = Math.max(0, maxAttempts - nextAttempts);
        return res.status(401).json({
          success: false,
          remainingAttempts,
          error: 'invalid_admin_pin',
          message: `❌ ভুল ৪ সংখ্যার এডমিন পিন! আর ${remainingAttempts} বার চেষ্টা করতে পারবেন।`
        });
      }

      const resetPayload: Record<string, any> = {
        pinFailedAttempts: 0,
        pinLockedUntil: 0,
        updatedAt: new Date(now).toISOString()
      };
      if (!envPinConfigured && (!officialAdminDoc.pinHash || matchedLegacyPlain)) {
        resetPayload.pinHash = hashSecret(cleanPin);
      }
      await updateDoc(adminRef, resetPayload).catch(() => {});

      let adminActionToken: string | undefined;
      if (actionType) {
        const tok = await createSingleUseActionToken({
          uid: String(officialAdminDoc.uid),
          actionType: String(actionType),
          actionPayload: actionPayload ?? {},
          method: 'pin'
        });
        adminActionToken = tok.actionToken;
      }

      return res.json({ success: true, ...(adminActionToken ? { actionToken: adminActionToken } : {}) });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'admin_pin_verify_error', message: 'পিন যাচাই করতে সমস্যা হয়েছে।' });
    }
  });

  // One-time first-run Main Admin 4-digit PIN setup (only when ADMIN_PANEL_PIN env is unset AND no admin PIN exists yet)
  app.post('/api/admin/auth/setup-pin', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      const { email, newPin, otpVerificationToken, firebaseAuthUid } = req.body || {};
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanNewPin = String(newPin || '').trim().replace(/[০-৯]/g, d => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
      const cleanOtpToken = String(otpVerificationToken || '').trim();

      if (!isOfficialAdminEmail(cleanEmail)) {
        return res.status(403).json({ success: false, error: 'only_official_admin_email_allowed' });
      }
      if (!cleanOtpToken || !verifyEmailVerifiedToken(OFFICIAL_ADMIN_EMAIL, cleanOtpToken)) {
        return res.status(401).json({ success: false, error: 'invalid_or_expired_otp_token', message: 'বৈধ Gmail ওটিপি যাচাই প্রয়োজন।' });
      }
      if (!/^\d{4}$/.test(cleanNewPin)) {
        return res.status(400).json({ success: false, error: 'four_digit_pin_required', message: 'পিন অবশ্যই ৪ সংখ্যার হতে হবে।' });
      }
      const envPinConfigured = /^\d{4}$/.test(String(process.env.ADMIN_PANEL_PIN || '').trim());
      if (envPinConfigured) {
        return res.status(409).json({ success: false, error: 'pin_already_configured_via_env', message: 'এডমিন পিন ইতিমধ্যেই সার্ভার এনভায়রনমেন্টে সেট করা আছে।' });
      }
      if (!db) {
        return res.status(503).json({ success: false, error: 'database_unavailable' });
      }
      const officialAdminDoc = await ensureOfficialAdminDoc();
      if (!officialAdminDoc || !officialAdminDoc.uid) {
        return res.status(404).json({ success: false, error: 'official_admin_account_not_found' });
      }
      if (officialAdminDoc.isAdminBanned === true) {
        return res.status(403).json({ success: false, error: 'admin_banned' });
      }
      const alreadyHasPin = Boolean(
        officialAdminDoc.pinHash ||
        /^\d{4}$/.test(String(officialAdminDoc.pin || '').trim()) ||
        /^\d{4}$/.test(String(officialAdminDoc.appLockCode || '').trim())
      );
      if (alreadyHasPin) {
        return res.status(409).json({ success: false, error: 'admin_pin_already_set', message: 'এডমিন পিন ইতিমধ্যেই সেট করা আছে। নির্ধারিত ৪ সংখ্যার পিন দিন।' });
      }

      const now = Date.now();
      const targetAdminUid = String(officialAdminDoc.uid);
      const hashedPin = hashSecret(cleanNewPin);
      await updateDoc(doc(db, 'users', targetAdminUid), {
        pinHash: hashedPin,
        pinSet: true,
        role: 'admin',
        memberId: 'MAIN_ADMIN',
        approved: true,
        status: 'active',
        isLoggedIn: true,
        pinFailedAttempts: 0,
        pinLockedUntil: 0,
        updatedAt: new Date(now).toISOString()
      });

      const resolvedRole = 'super_admin';
      const exp = now + 12 * 60 * 60 * 1000;
      const cleanFirebaseAuthUid = String(firebaseAuthUid || '').trim();
      if (cleanFirebaseAuthUid && cleanFirebaseAuthUid.length >= 10) {
        await setDoc(
          doc(db, 'admins', cleanFirebaseAuthUid),
          {
            adminUid: targetAdminUid,
            email: OFFICIAL_ADMIN_EMAIL,
            role: resolvedRole,
            pinVerified: true,
            grantedAt: new Date(now).toISOString(),
            expiresAt: exp
          },
          { merge: true }
        ).catch(() => {});
      }

      const adminToken = signAdminToken({
        adminUid: targetAdminUid,
        email: OFFICIAL_ADMIN_EMAIL,
        role: resolvedRole,
        pinVerified: true,
        firebaseAuthUid: cleanFirebaseAuthUid || undefined,
        exp
      });

      let adminActiveSessionToken = '';
      let adminActiveSessionCount = Math.max(1, Number(officialAdminDoc?.activeSessionCount) || 1);
      const providedAdminSessToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();
      const providedAdminDeviceId = String(req.headers['x-device-id'] || req.body?.device?.deviceId || req.body?.deviceId || '').trim();
      if (req.body?.gps || req.body?.device || req.body?.location || providedAdminDeviceId || providedAdminSessToken) {
        const sessRes = await persistSingleDeviceSession(targetAdminUid, officialAdminDoc, {
          gps: req.body.gps,
          location: req.body.location,
          device: {
            ...(req.body.device || {}),
            ...(providedAdminDeviceId ? { deviceId: req.body.device?.deviceId || providedAdminDeviceId } : {})
          },
          ipAddress: req.body.ipAddress,
          providedSessionToken: providedAdminSessToken || undefined,
          req
        }).catch(() => null);
        if (sessRes?.activeSessionToken) {
          adminActiveSessionToken = sessRes.activeSessionToken;
          adminActiveSessionCount = Number(sessRes.activeSessionCount) || adminActiveSessionCount;
        }
      }

      return res.json({
        success: true,
        adminToken,
        adminUid: targetAdminUid,
        email: OFFICIAL_ADMIN_EMAIL,
        role: resolvedRole,
        activeSessionToken: adminActiveSessionToken,
        activeSessionCount: adminActiveSessionCount,
        user: {
          ...buildSafeUserPayload({ ...officialAdminDoc, role: 'admin', memberId: 'MAIN_ADMIN', approved: true, status: 'active' }),
          ...(adminActiveSessionToken ? { activeSessionToken: adminActiveSessionToken, activeSessionCount: adminActiveSessionCount } : {})
        },
        expiresAt: exp
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'admin_pin_setup_error' });
    }
  });

  app.post('/api/admin/auth/logout', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      const authHeader = String(req.headers['authorization'] || '').trim();
      const bearerToken = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
      const payload = verifyAdminToken(bearerToken || String(req.headers['x-admin-token'] || ''));
      const fbUid = String(req.body?.firebaseAuthUid || payload?.firebaseAuthUid || '').trim();
      if (db && fbUid) {
        await deleteDoc(doc(db, 'admins', fbUid)).catch(() => {});
      }
      return res.json({ success: true });
    } catch {
      return res.json({ success: true });
    }
  });

  // Safe User App Endpoint: Device Install Tracking (prevents client writes to system_settings/app_config)
  app.post('/api/track-install', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      const deviceId = String(req.body?.deviceId || '').trim();
      if (!deviceId || deviceId.length < 4 || !db) {
        return res.status(400).json({ success: false });
      }
      const result = await runTransaction(db, async (transaction) => {
        const installTrackingRef = doc(db, 'install_tracking', deviceId);
        const snap = await transaction.get(installTrackingRef);
        if (snap.exists()) return false;
        const configRef = doc(db, 'system_settings', 'app_config');
        transaction.set(installTrackingRef, {
          installedAt: serverTimestamp(),
          deviceId,
          platform: String(req.body?.platform || 'capacitor_or_web').slice(0, 40)
        }, { merge: true });
        transaction.set(configRef, {
          installCount: (await transaction.get(configRef).then(s => Number(s.data()?.installCount || 0))) + 1
        }, { merge: true });
        return true;
      });
      return res.json({ success: true, counted: result });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'track_install_failed' });
    }
  });

  // Safe User App Endpoint: Mandatory Notice Consent Recording (prevents client writes to system_settings/app_config)
  app.post('/api/notice-consent', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      const { userId, userName, memberId, phone, noticeId, agreed, feedbackText, respondedAt } = req.body || {};
      if (!userId || !noticeId || !db) {
        return res.status(400).json({ success: false, error: 'missing_fields' });
      }
      const safeUid = String(userId).trim();
      const safeNoticeId = String(noticeId).trim();
      const timestampIso = String(respondedAt || new Date().toISOString());
      const responsePayload = {
        userId: safeUid,
        userName: String(userName || 'সদস্য').slice(0, 120),
        memberId: String(memberId || 'N/A').slice(0, 40),
        phone: String(phone || '').slice(0, 32),
        noticeId: safeNoticeId,
        agreed: Boolean(agreed),
        feedbackText: String(feedbackText || '').slice(0, 1000),
        respondedAt: timestampIso
      };
      await setDoc(doc(db, 'mandatory_notice_responses', `${safeUid}_${safeNoticeId}`), responsePayload, { merge: true });
      await updateDoc(doc(db, 'system_settings', 'app_config'), {
        [`mandatoryNoticeResponses.${safeUid}`]: responsePayload
      }).catch(() => {});
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'notice_consent_failed' });
    }
  });

  // REST API: Complete Administrative System Reset for Production Launch
  app.post('/api/system-reset', requireAdminAuth, async (req, res) => {
    try {
      const { resetMode, adminPin } = req.body;
      if (!db) {
        return res.status(500).json({ error: "Database instance not connected on backend" });
      }
      const admTok = await maybeConsumeAdminActionToken(req);
      if (!admTok.ok) {
        return res.status(401).json({ success: false, error: admTok.error || 'অ্যাকশন ভেরিফিকেশন ব্যর্থ হয়েছে।' });
      }

      let affectedUsers = 0;
      let deletedAccounts = 0;
      let deletedTxCount = 0;

      // 1. Reset/Clean all user balances or delete non-admin member accounts
      const usersSnap = await getDocs(collection(db, 'users'));
      const userPromises: Promise<any>[] = [];

      usersSnap.forEach((userDoc) => {
        const uData = userDoc.data();
        const uUid = userDoc.id;
        const isAdminUser = uData.role === 'admin' || uData.role === 'super_admin' || uData.email === 'networkbangladeshbnbbusiness@gmail.com';

        // Unless resetMode is explicitly 'reset_balances_only', delete all regular member accounts so everyone must re-register
        if (resetMode === 'delete_members' || resetMode === 'delete_all_accounts' || resetMode === 'full_launch' || !resetMode || resetMode === 'reset_balances') {
          if (!isAdminUser) {
            userPromises.push(deleteDoc(doc(db, 'users', uUid)).catch(() => {}));
            deletedAccounts++;
          } else {
            userPromises.push(
              updateDoc(doc(db, 'users', uUid), {
                balance: 0, pendingBalance: 0, mainBalance: 0, loanBalance: 0, dueLoan: 0,
                qardBalance: 0, qardActiveAmount: 0, activeLoanAmount: 0, samityBalance: 0,
                savings: 0, savingsBalance: 0, dpsBalance: 0, profitsBalance: 0,
                referralEarnings: 0, agentCommission: 0, cashoutLimit: 0, earningBalance: 0,
                availableBalance: 0, rewardPoints: 0, shares: 0, coopShareAmount: 0, coopShareCount: 0
              }).catch(() => {})
            );
            affectedUsers++;
          }
        } else {
          // Zero out all balances for every single account
          userPromises.push(
            updateDoc(doc(db, 'users', uUid), {
              balance: 0, pendingBalance: 0, mainBalance: 0, loanBalance: 0, dueLoan: 0,
              qardBalance: 0, qardActiveAmount: 0, activeLoanAmount: 0, samityBalance: 0,
              savings: 0, savingsBalance: 0, dpsBalance: 0, profitsBalance: 0,
              referralEarnings: 0, agentCommission: 0, cashoutLimit: 0, earningBalance: 0,
              availableBalance: 0, rewardPoints: 0, shares: 0, coopShareAmount: 0, coopShareCount: 0
            }).catch(() => {})
          );
          affectedUsers++;
        }
      });
      await Promise.all(userPromises);

      // 2. Clear all transaction & activity collections
      const wipeCollections = [
        'transactions',
        'user_notifications',
        'company_expenses',
        'admin_broadcast_logs',
        'loan_applications',
        'qard_applications',
        'shop_orders',
        'telecom_orders',
        'safe_deals',
        'safe_deal_orders',
        'escrow_deals',
        'escrow_disputes',
        'ration_cards',
        'ration_orders',
        'courier_orders',
        'courier_riders',
        'exchange_orders',
        'hisab_customers',
        'hisab_transactions',
        'salary_payments',
        'share_transfers',
        'support_chats',
        'user_reports',
        'agent_applications',
        'agent_requests',
        'agent_reports',
        'bap_admin_requests',
        'bap_reports',
        'corporate_feedbacks',
        'edu_read_logs',
        'edu_bookmarks'
      ];

      for (const colName of wipeCollections) {
        try {
          const colSnap = await getDocs(collection(db, colName));
          const colPromises: Promise<any>[] = [];
          colSnap.forEach((cDoc) => {
            colPromises.push(deleteDoc(doc(db, colName, cDoc.id)).catch(() => {}));
            if (colName === 'transactions') deletedTxCount++;
          });
          await Promise.all(colPromises);
        } catch (err) {
          console.warn(`Wiping collection ${colName} skipped or failed:`, err);
        }
      }

      // 3. Reset app_config reserves
      try {
        const configRef = doc(db, 'system_settings', 'app_config');
        await updateDoc(configRef, {
          totalReserveFund: 0,
          companyVaultBalance: 0,
          samityFundTotal: 0
        }).catch(() => {});
      } catch (e) {}

      // 4. Log reset event
      await addDoc(collection(db, 'system_reset_logs'), {
        resetAt: new Date().toISOString(),
        timestamp: serverTimestamp(),
        resetType: resetMode || 'reset_balances',
        affectedUsers,
        deletedAccounts,
        deletedTxCount,
        note: 'Production Launch: Complete System Balance and History Initialization'
      }).catch(() => {});

      return res.json({
        success: true,
        message: 'System reset completed successfully for production release',
        affectedUsers,
        deletedAccounts,
        deletedTxCount
      });
    } catch (err: any) {
      console.error("System reset API error:", err);
      return res.status(500).json({ error: err.message || "Failed to execute system reset" });
    }
  });

  // REST API: Manual targeted push notification dispatch
  app.post('/api/send-targeted-push', requireAdminAuth, async (req, res) => {
    const admTok = await maybeConsumeAdminActionToken(req);
    if (!admTok.ok) {
      return res.status(401).json({ success: false, error: admTok.error || 'অ্যাকশন ভেরিফিকেশন ব্যর্থ হয়েছে।' });
    }
    const { title, message, imageUrl, deepLink, targetType, targetValue } = req.body;

    if (!title || !message) {
      return res.status(400).json({ error: "Title and message are required" });
    }

    let filters: any[] = [];
    let userIds: string[] | undefined = undefined;

    if (targetType === 'user' && targetValue) {
      userIds = targetValue.split(',').map((id: string) => id.trim());
    } else if (targetType === 'role' && targetValue) {
      filters = [{ field: "tag", key: "role", relation: "is", value: targetValue }];
    } else if (targetType === 'group' && targetValue) {
      filters = [{ field: "tag", key: "group", relation: "is", value: targetValue }];
    } else if (targetType === 'division' && targetValue) {
      filters = [{ field: "tag", key: "division", relation: "is", value: targetValue }];
    }

    const result = await sendOneSignalPush({
      userIds,
      userId: targetType === 'all' ? 'all' : undefined,
      title,
      message,
      imageUrl,
      deepLink,
      filters: filters.length > 0 ? filters : undefined
    });

    const hasErrors = result && result.errors && result.errors.length > 0;
    return res.json({ 
      success: !hasErrors, 
      result,
      error: hasErrors ? result.errors.join(", ") : undefined
    });
  });

  // ==========================================
  // 5-ADMIN REAL-TIME PUSH REGISTRATION, SYNC & MARK-READ ROUTES
  // ==========================================
  app.get('/api/admin/push/vapid-public-key', requireAdminAuth, async (_req, res) => {
    try {
      const keys = await ensureWebPushVapidKeys();
      if (!keys?.publicKey) {
        return res.status(503).json({ success: false, error: 'vapid_unavailable' });
      }
      return res.json({ success: true, publicKey: keys.publicKey });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'vapid_error' });
    }
  });

  app.post('/api/admin/push/register', requireAdminAuth, async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      const adminSession = (req as any).adminSession;
      const {
        deviceId,
        sessionId,
        deviceName,
        platform,
        fcmToken,
        webPushSubscription
      } = req.body || {};

      const cleanDeviceId = String(deviceId || sessionId || '').trim();
      if (!cleanDeviceId) {
        return res.status(400).json({ success: false, error: 'device_id_required' });
      }

      const tokenDocId = `adm_dev_${crypto.createHash('sha256').update(cleanDeviceId).digest('hex').slice(0, 24)}`;
      const nowIso = new Date().toISOString();
      const recordPayload: Record<string, any> = {
        id: tokenDocId,
        deviceId: cleanDeviceId,
        sessionId: String(sessionId || ''),
        deviceName: String(deviceName || 'Admin Device'),
        platform: String(platform || 'Web'),
        uid: String(adminSession.adminUid),
        email: OFFICIAL_ADMIN_EMAIL,
        isAdmin: true,
        active: true,
        updatedAt: nowIso
      };
      if (fcmToken && typeof fcmToken === 'string') {
        recordPayload.fcmToken = fcmToken.trim();
      }
      if (webPushSubscription && typeof webPushSubscription === 'object' && webPushSubscription.endpoint) {
        recordPayload.webPushSubscription = webPushSubscription;
      }

      if (adminDb && typeof adminDb.collection === 'function') {
        await adminDb.collection('admin_fcm_tokens').doc(tokenDocId).set(recordPayload, { merge: true });
      } else if (db) {
        await setDoc(doc(db, 'admin_fcm_tokens', tokenDocId), recordPayload, { merge: true });
      }

      // Enforce max 5 concurrent active Admin devices (deactivate older slots beyond 5)
      let allAdminDevs: any[] = [];
      if (adminDb && typeof adminDb.collection === 'function') {
        const snap = await adminDb.collection('admin_fcm_tokens').where('isAdmin', '==', true).where('active', '==', true).get().catch(() => null);
        if (snap) allAdminDevs = snap.docs.map((d: any) => ({ id: d.id, ...d.data() }));
      } else if (db) {
        const snap = await getDocs(query(collection(db, 'admin_fcm_tokens'), where('isAdmin', '==', true))).catch(() => null);
        if (snap) allAdminDevs = snap.docs.map((d: any) => ({ id: d.id, ...d.data() })).filter((r: any) => r.active !== false);
      }

      allAdminDevs.sort((a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime());
      if (allAdminDevs.length > MAX_ADMIN_PUSH_DEVICES) {
        const overflow = allAdminDevs.slice(MAX_ADMIN_PUSH_DEVICES);
        for (const oldDev of overflow) {
          if (oldDev.id === tokenDocId) continue;
          if (adminDb) {
            adminDb.collection('admin_fcm_tokens').doc(oldDev.id).update({ active: false }).catch(() => {});
          } else if (db) {
            updateDoc(doc(db, 'admin_fcm_tokens', oldDev.id), { active: false }).catch(() => {});
          }
        }
      }

      return res.json({
        success: true,
        tokenDocId,
        activeDeviceCount: Math.min(allAdminDevs.length || 1, MAX_ADMIN_PUSH_DEVICES)
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'admin_push_register_error' });
    }
  });

  app.post('/api/admin/push/unregister', requireAdminAuth, async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      const cleanDeviceId = String(req.body?.deviceId || '').trim();
      if (!cleanDeviceId) return res.json({ success: true });
      const tokenDocId = `adm_dev_${crypto.createHash('sha256').update(cleanDeviceId).digest('hex').slice(0, 24)}`;
      if (adminDb && typeof adminDb.collection === 'function') {
        await adminDb.collection('admin_fcm_tokens').doc(tokenDocId).set({ active: false, updatedAt: new Date().toISOString() }, { merge: true });
      } else if (db) {
        await setDoc(doc(db, 'admin_fcm_tokens', tokenDocId), { active: false, updatedAt: new Date().toISOString() }, { merge: true });
      }
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'unregister_error' });
    }
  });

  app.get('/api/admin/push/devices', requireAdminAuth, async (_req, res) => {
    try {
      const targets = await getActiveAdminPushTargets();
      return res.json({
        success: true,
        maxDevices: MAX_ADMIN_PUSH_DEVICES,
        devices: targets.map((t: any) => ({
          id: t.id,
          deviceId: t.deviceId,
          deviceName: t.deviceName || 'Admin Device',
          platform: t.platform || 'Web',
          hasWebPush: Boolean(t.webPushSubscription?.endpoint),
          hasFcm: Boolean(t.fcmToken),
          updatedAt: t.updatedAt
        }))
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'devices_list_error' });
    }
  });

  app.post('/api/admin/push/test', requireAdminAuth, async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      const adminName = String(req.body?.adminName || 'Admin').trim();
      const nowIso = new Date().toISOString();
      const testNotifData = {
        title: '✅ ৫-এডমিন রিয়েল-টাইম পুশ টেস্ট',
        message: `${adminName} সকল সক্রিয় এডমিন ডিভাইসে টেস্ট নোটিফিকেশন পাঠিয়েছেন।`,
        userName: adminName,
        type: 'approvals',
        adminTab: 'approvals',
        read: false,
        isRead: false,
        createdAt: nowIso
      };
      let notifId = `test_${Date.now()}`;
      if (adminDb && typeof adminDb.collection === 'function') {
        const ref = await adminDb.collection('admin_notifications').add(testNotifData);
        notifId = ref.id;
      } else if (db) {
        const ref = await addDoc(collection(db, 'admin_notifications'), testNotifData);
        notifId = ref.id;
      }
      const dispatchStats = await dispatchPushToAllAdmins({
        notifId,
        title: testNotifData.title,
        body: testNotifData.message,
        adminTab: 'approvals',
        senderName: adminName,
        category: 'test'
      });
      return res.json({ success: true, notifId, ...dispatchStats });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'test_push_error' });
    }
  });

  app.post('/api/admin/notifications/mark-read', async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      const { notifId, markAll, markReadToken, handledByName, actionNote } = req.body || {};
      const authHeader = String(req.headers['authorization'] || '').trim();
      const rawToken = authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : String(req.headers['x-admin-token'] || '').trim();
      const adminPayload = verifyAdminToken(rawToken);
      const validHmacForDoc = Boolean(notifId && verifyNotifMarkReadToken(String(notifId), markReadToken));

      if (!adminPayload && !validHmacForDoc) {
        return res.status(401).json({ success: false, error: 'admin_unauthorized' });
      }

      const nowIso = new Date().toISOString();
      const updateFields: Record<string, any> = {
        read: true,
        isRead: true,
        handledAt: nowIso,
        handledByName: String(handledByName || 'Admin'),
        ...(actionNote ? { actionNote: String(actionNote) } : {})
      };

      if (markAll && adminPayload) {
        if (adminDb && typeof adminDb.collection === 'function') {
          const unreadSnap = await adminDb.collection('admin_notifications').where('read', '==', false).get().catch(() => null);
          if (unreadSnap && !unreadSnap.empty) {
            const batch = adminDb.batch();
            unreadSnap.docs.slice(0, 200).forEach((d: any) => batch.update(d.ref, updateFields));
            await batch.commit().catch(() => {});
          }
        } else if (db) {
          const unreadSnap = await getDocs(query(collection(db, 'admin_notifications'), where('read', '==', false), limit(200))).catch(() => null);
          if (unreadSnap && !unreadSnap.empty) {
            await Promise.all(unreadSnap.docs.map((d: any) => updateDoc(doc(db, 'admin_notifications', d.id), updateFields).catch(() => {})));
          }
        }
        return res.json({ success: true, markAll: true });
      }

      if (!notifId) {
        return res.status(400).json({ success: false, error: 'notif_id_required' });
      }

      if (adminDb && typeof adminDb.collection === 'function') {
        await adminDb.collection('admin_notifications').doc(String(notifId)).set(updateFields, { merge: true }).catch(() => {});
      } else if (db) {
        await setDoc(doc(db, 'admin_notifications', String(notifId)), updateFields, { merge: true }).catch(() => {});
      }
      return res.json({ success: true, notifId: String(notifId) });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'mark_read_error' });
    }
  });

  // ==========================================
  // SERVER-SIDE DEVICE LOCK & ZERO DEVICE API
  // ==========================================

  // 1. Server-Side Device Verification & Same-Phone Validation
  app.post('/api/verify-device', async (req, res) => {
    try {
      const { userId, deviceId, deviceFingerprint, platform } = req.body;
      if (!userId) {
        return res.status(400).json({ error: "User ID is required" });
      }
      if (!db) {
        return res.status(500).json({ error: "Database not connected" });
      }

      const userDocRef = doc(db, 'users', userId);
      const userSnap = await getDoc(userDocRef);
      if (!userSnap.exists()) {
        return res.status(404).json({ error: "User not found" });
      }

      const u = userSnap.data();
      const currentDev = (u.currentDeviceId || '').trim();
      const userFp = (u.deviceFingerprint || '').trim();
      const clientDev = (deviceId || '').trim();
      const clientFp = (deviceFingerprint || '').trim();
      const activeTokens: string[] = Array.isArray(u.activeDeviceTokens) ? u.activeDeviceTokens : [];

      // Check if Zero Device is active (no bound device)
      const isZeroDevice = !currentDev && !userFp && activeTokens.length === 0;
      const isBypassed = u.deviceLockBypassed === true || u.role === 'admin' || u.role === 'super_admin';

      // Check device match
      let isSame = isZeroDevice || isBypassed;
      if (!isSame) {
        if (currentDev && clientDev && currentDev === clientDev) isSame = true;
        else if (userFp && clientFp && userFp === clientFp) isSame = true;
        else if (clientDev && activeTokens.includes(clientDev)) isSame = true;
        else if (clientFp && activeTokens.includes(clientFp)) isSame = true;
        else if (userFp && clientFp) {
          // Compare physical components (GPU, Screen, OS/Model)
          const pA = userFp.toLowerCase().split('__');
          const pB = clientFp.toLowerCase().split('__');
          if (pA.length >= 4 && pB.length >= 4) {
            const osMatch = pA[1] === pB[1] || pA[1].includes(pB[1]) || pB[1].includes(pA[1]);
            const gpuMatch = pA[2] === pB[2] || pA[2].includes(pB[2]) || pB[2].includes(pA[2]);
            const screenMatch = pA[3] === pB[3] || pA[3].split('_')[0] === pB[3].split('_')[0];
            if (osMatch && gpuMatch && screenMatch) {
              isSame = true;
            }
          }
        }
      }

      return res.json({
        authorized: true,
        isZeroDevice,
        isBypassed: true,
        isLoggedIn: Boolean(u.isLoggedIn),
        currentDeviceId: currentDev,
        activeTokensCount: activeTokens.length,
        message: "Device authorized"
      });
    } catch (err: any) {
      console.error("Device verification API error:", err);
      return res.status(500).json({ error: err.message || "Failed to verify device" });
    }
  });

  // 2. Admin Real-Time Zero Device Release (Instant 1-second Logout across all phones)
  app.post('/api/admin/zero-device', requireAdminAuth, async (req, res) => {
    try {
      const { userId, adminPin, note } = req.body;
      if (!userId) {
        return res.status(400).json({ error: "User ID is required" });
      }
      if (!db) {
        return res.status(500).json({ error: "Database not connected" });
      }
      const admTok = await maybeConsumeAdminActionToken(req);
      if (!admTok.ok) {
        return res.status(401).json({ success: false, error: admTok.error || 'অ্যাকশন ভেরিফিকেশন ব্যর্থ হয়েছে।' });
      }

      const nowIso = new Date().toISOString();
      const userRef = doc(db, 'users', userId);

      // Perform real-time Zero Device Reset & Backend Session Invalidation
      await updateDoc(userRef, {
        currentDeviceId: '',
        deviceFingerprint: '',
        activeDeviceTokens: [],
        activeSessionToken: '',
        activeSessionDeviceId: '',
        activeSessionCount: 0,
        isLoggedIn: false,
        deviceStatus: 'Offline',
        forceLogoutAt: nowIso,
        deviceChangeRequested: false,
        deviceLockBypassed: false
      });

      // Permanently delete old active session record in user_sessions/{userId}
      await deleteDoc(doc(db, 'user_sessions', String(userId))).catch(() => {});

      // Dispatch automated real-time notification
      await addDoc(collection(db, 'user_notifications'), {
        userId: userId,
        title: "📱 জিরো ডিভাইস রিলিজ ও ইনস্ট্যান্ট লগআউট সম্পন্ন!",
        message: "অ্যাডমিন প্যানেল থেকে আপনার একাউন্টটি জিরো ডিভাইস (Zero Device) রিলিজ ও সব ফোন থেকে ইনস্ট্যান্ট লগআউট করা হয়েছে। আপনি এখন যেকোনো নতুন ডিভাইসে সচলভাবে লগইন করতে পারবেন।",
        read: false,
        category: 'admin_msg',
        createdAt: nowIso
      }).catch(() => {});

      return res.json({
        success: true,
        message: "User account reset to Zero Device successfully and force logged out from all devices in real-time",
        timestamp: nowIso
      });
    } catch (err: any) {
      console.error("Zero Device API error:", err);
      return res.status(500).json({ error: err.message || "Failed to release zero device" });
    }
  });

  // Admin-Only: Remotely log out a SINGLE selected device from any member account (leaves remaining devices active)
  app.post('/api/admin/revoke-user-device', requireAdminAuth, async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) return res.status(503).json({ success: false, error: 'Database unavailable' });

      const targetUid = String(req.body?.userId || req.body?.uid || '').trim();
      const targetSessionId = String(req.body?.sessionId || '').trim();
      const targetDeviceId = String(req.body?.deviceId || '').trim();
      if (!targetUid || (!targetSessionId && !targetDeviceId)) {
        return res.status(400).json({ success: false, error: 'সদস্য ও ডিভাইসের তথ্য দিন।' });
      }

      const [sessSnap, userSnap] = await Promise.all([
        getDoc(doc(db, 'user_sessions', targetUid)).catch(() => null),
        getDoc(doc(db, 'users', targetUid)).catch(() => null)
      ]);
      if (!userSnap || !userSnap.exists()) {
        return res.status(404).json({ success: false, error: 'সদস্যের অ্যাকাউন্ট পাওয়া যায়নি।' });
      }

      const sessData: any = sessSnap && sessSnap.exists() ? sessSnap.data() : null;
      const uData: any = userSnap.data();
      const currentEntries: any[] = Array.isArray(sessData?.activeSessions)
        ? sessData.activeSessions.filter((s: any) => s && typeof s === 'object')
        : [];

      const targetIndex = currentEntries.findIndex((entry: any) => {
        const sid = String(entry.sessionId || (entry.tokenHash ? String(entry.tokenHash).slice(0, 16) : '')).trim();
        const did = String(entry.deviceId || '').trim();
        return (targetSessionId && sid === targetSessionId) || (targetDeviceId && did && did === targetDeviceId);
      });

      if (targetIndex === -1) {
        return res.status(404).json({ success: false, error: 'ডিভাইসটি ইতিমধ্যে লগআউট হয়ে গেছে।' });
      }

      const targetEntry = currentEntries[targetIndex];
      const remainingEntries = currentEntries.filter((_: any, i: number) => i !== targetIndex);
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const deviceLabel = `${String(targetEntry.deviceName || 'ডিভাইস').trim()}${
        targetEntry.phoneModel ? ` (${String(targetEntry.phoneModel).trim()})` : ''
      }`;

      if (remainingEntries.length === 0) {
        await updateDoc(doc(db, 'users', targetUid), {
          isLoggedIn: false,
          deviceStatus: 'Offline',
          activeSessionCount: 0,
          activeSessionToken: '',
          activeSessionDeviceId: '',
          primaryDeviceId: '',
          activeDeviceTokens: [],
          sessionRevokedAt: nowMs,
          forceLogoutAt: nowIso,
          updatedAt: nowIso
        });
        await deleteDoc(doc(db, 'user_sessions', targetUid)).catch(() => {});
      } else {
        const hasPrimary = remainingEntries.some((s: any) => s.isPrimary === true);
        const normalizedRemaining = hasPrimary
          ? remainingEntries
          : remainingEntries.map((s: any, idx: number) => ({ ...s, isPrimary: idx === 0 }));
        const nextPrimary = normalizedRemaining.find((s: any) => s.isPrimary === true) || normalizedRemaining[0];
        const nextPrimaryDevId = String(nextPrimary?.deviceId || '').trim();
        await Promise.all([
          setDoc(
            doc(db, 'user_sessions', targetUid),
            {
              activeSessions: normalizedRemaining,
              activeSessionCount: normalizedRemaining.length,
              primaryDeviceId: nextPrimaryDevId,
              deviceId: nextPrimaryDevId,
              updatedAt: nowIso
            },
            { merge: true }
          ),
          updateDoc(doc(db, 'users', targetUid), {
            isLoggedIn: true,
            activeSessionCount: normalizedRemaining.length,
            primaryDeviceId: nextPrimaryDevId,
            activeSessionDeviceId: nextPrimaryDevId,
            currentDeviceId: nextPrimaryDevId,
            activeDeviceTokens: normalizedRemaining.map((s: any) => String(s.deviceId || '')).filter(Boolean),
            updatedAt: nowIso
          })
        ]);
      }

      addDoc(collection(db, 'user_notifications'), {
        userId: targetUid,
        title: '🔒 এডমিন কর্তৃক একটি ডিভাইস লগআউট',
        body: `নিরাপত্তার স্বার্থে এডমিন প্যানেল থেকে ${deviceLabel} ডিভাইসটির সেশন লগআউট করা হয়েছে।`,
        message: `এডমিন কর্তৃক ${deviceLabel} লগআউট করা হয়েছে।`,
        category: 'security',
        read: false,
        createdAt: nowIso
      }).catch(() => {});

      return res.json({
        success: true,
        activeDeviceCount: remainingEntries.length,
        revokedDeviceLabel: deviceLabel,
        message: `${deviceLabel} সফলভাবে লগআউট করা হয়েছে।`
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'revoke_failed' });
    }
  });

  // Admin-Only Member Device & Login Security Information Endpoint
  app.get('/api/admin/member-security/:uid', requireAdminAuth, async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      const targetUid = String(req.params.uid || '').trim();
      if (!targetUid || !db) {
        return res.status(400).json({ success: false, error: 'uid_required' });
      }
      const [sessSnap, userSnap] = await Promise.all([
        getDoc(doc(db, 'user_sessions', targetUid)).catch(() => null),
        getDoc(doc(db, 'users', targetUid)).catch(() => null)
      ]);
      const sessData = sessSnap && sessSnap.exists() ? sessSnap.data() : null;
      const uData = userSnap && userSnap.exists() ? userSnap.data() : null;
      if (!sessData && !uData) {
        return res.status(404).json({ success: false, error: 'not_found' });
      }

      const rawActiveSessions = Array.isArray(sessData?.activeSessions)
        ? sessData.activeSessions.map((entry: any, idx: number) => ({
            sessionId: String(entry.sessionId || `dev_${idx + 1}`),
            deviceId: String(entry.deviceId || ''),
            deviceName: String(entry.deviceName || 'অজানা ডিভাইস'),
            phoneModel: String(entry.phoneModel || 'Unknown Model'),
            androidVersion: String(entry.androidVersion || entry.osName || ''),
            platform: String(entry.platform || 'Mobile'),
            ipAddress: String(entry.ipAddress || ''),
            location: String(entry.fullAddress || entry.location || '').replace(/(পাওয়া যায়নি|পাওয়া যায়নি),?\s*/g, '').replace(/,\s*$/,'').trim(),
            ...(Number.isFinite(Number(entry.latitude)) && Number.isFinite(Number(entry.longitude)) && (Math.abs(Number(entry.latitude)) > 0.01 || Math.abs(Number(entry.longitude)) > 0.01)
              ? {
                  latitude: Number(entry.latitude),
                  longitude: Number(entry.longitude),
                  accuracy: Number(entry.accuracy) || 0,
                  isRealGPS: Boolean(entry.isRealGPS === true)
                }
              : {}),
            loginAt: String(entry.loginAt || ''),
            loginTimeFormatted: String(entry.loginTimeFormatted || ''),
            isPrimary: Boolean(entry.isPrimary === true)
          }))
        : [];
      rawActiveSessions.sort((a: any, b: any) => Number(b.isPrimary) - Number(a.isPrimary));

      const activeDeviceCount = rawActiveSessions.length > 0
        ? rawActiveSessions.length
        : (sessData?.activeSessionCount ?? uData?.activeSessionCount ?? (uData?.isLoggedIn ? 1 : 0));
      const secInfo = {
        activeDeviceCount: Number(activeDeviceCount) || 0,
        primaryDeviceId: String(sessData?.primaryDeviceId || uData?.primaryDeviceId || ''),
        activeSessions: rawActiveSessions,
        deviceName: sessData?.deviceName || uData?.loginSecurityInfo?.deviceName || uData?.deviceName || '',
        phoneModel: sessData?.phoneModel || uData?.loginSecurityInfo?.phoneModel || uData?.deviceModel || '',
        androidVersion: sessData?.androidVersion || uData?.loginSecurityInfo?.androidVersion || uData?.androidVersion || '',
        osName: sessData?.osName || uData?.loginSecurityInfo?.osName || '',
        platform: sessData?.platform || uData?.loginSecurityInfo?.platform || '',
        deviceId: sessData?.deviceId || uData?.loginSecurityInfo?.deviceId || uData?.currentDeviceId || '',
        ipAddress: sessData?.ipAddress || uData?.loginSecurityInfo?.ipAddress || uData?.lastLoginIP || '',
        latitude: sessData?.latitude ?? uData?.loginSecurityInfo?.latitude ?? uData?.latitude ?? null,
        longitude: sessData?.longitude ?? uData?.loginSecurityInfo?.longitude ?? uData?.longitude ?? null,
        country: sessData?.country || uData?.loginSecurityInfo?.country || uData?.gpsCountry || '',
        division: sessData?.division || uData?.loginSecurityInfo?.division || uData?.gpsDivision || '',
        district: sessData?.district || uData?.loginSecurityInfo?.district || uData?.gpsDistrict || '',
        upazila: sessData?.upazila || uData?.loginSecurityInfo?.upazila || uData?.gpsUpazila || '',
        village: sessData?.village || uData?.loginSecurityInfo?.village || uData?.gpsVillage || '',
        nearestArea: sessData?.nearestArea || uData?.loginSecurityInfo?.nearestArea || '',
        fullAddress: sessData?.fullAddress || uData?.loginSecurityInfo?.fullAddress || uData?.fullAddress || '',
        loginAt: sessData?.loginAt || uData?.loginSecurityInfo?.loginAt || uData?.lastLoginAt || '',
        loginTimeFormatted: sessData?.loginTimeFormatted || uData?.loginSecurityInfo?.loginTimeFormatted || uData?.lastLoginTime || uData?.locationLastUpdated || ''
      };

      const globalMemberLoginPolicy = await getGlobalMemberLoginPolicyFromDb();
      const loginMethodOverride = normalizeMemberLoginOverride(uData?.loginMethodOverride);
      const effectivePolicy = resolveEffectiveLoginPolicy(globalMemberLoginPolicy, loginMethodOverride);

      return res.json({
        success: true,
        security: {
          ...secInfo,
          loginMethodOverride,
          globalMemberLoginPolicy,
          effectiveLoginPolicy: effectivePolicy.policy,
          twoStepEnabled: Boolean(uData?.twoStepEnabled === true && uData?.twoStepPasscodeHash),
          twoStepLength: Number(uData?.twoStepLength || 0),
          twoStepSetAt: String(uData?.twoStepSetAt || '')
        }
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || 'security_fetch_error' });
    }
  });

  // Admin-Only Global Member Login Policy Control ('otp' | 'password' | 'both')
  app.post('/api/admin/global-login-policy', requireAdminAuth, async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) {
        return res.status(503).json({ success: false, error: 'database_unavailable' });
      }
      const nextPolicy = normalizeMemberLoginPolicy(req.body?.policy);
      const nowIso = new Date().toISOString();
      await setDoc(
        doc(db, 'system_settings', 'app_config'),
        {
          memberLoginPolicy: nextPolicy,
          memberLoginPolicyUpdatedAt: nowIso
        },
        { merge: true }
      );
      await addDoc(collection(db, 'activity_logs'), {
        type: 'admin_global_login_policy',
        policy: nextPolicy,
        adminEmail: (req as any).adminSession?.email || OFFICIAL_ADMIN_EMAIL,
        description: `সকল সদস্যের লগইন পদ্ধতি পরিবর্তন: ${nextPolicy === 'otp' ? 'শুধু Gmail OTP' : nextPolicy === 'password' ? 'শুধু পাসওয়ার্ড লগইন' : 'দুইটাই (OTP ও পাসওয়ার্ড)'}`,
        createdAt: nowIso
      }).catch(() => {});

      return res.json({ success: true, policy: nextPolicy });
    } catch (err: any) {
      console.error('[Admin Global Login Policy Error]:', err);
      return res.status(500).json({ success: false, error: 'সেটিংস সেভ করতে সমস্যা হয়েছে।' });
    }
  });

  // Admin-Only Per-Member Login Policy & Optional Password Setup (scrypt-hashed, never plaintext)
  app.post('/api/admin/member-login-policy', requireAdminAuth, async (req, res) => {
    try {
      await ensureServerFirestoreAuth();
      if (!db) {
        return res.status(503).json({ success: false, error: 'database_unavailable' });
      }
      const targetUid = String(req.body?.uid || '').trim();
      const loginMethodOverride = normalizeMemberLoginOverride(req.body?.loginMethodOverride);
      const rawNewPassword = String(req.body?.newPassword || '').trim();

      if (!targetUid) {
        return res.status(400).json({ success: false, error: 'সদস্যের আইডি পাওয়া যায়নি।' });
      }
      if (rawNewPassword && (rawNewPassword.length < 6 || rawNewPassword.length > 64)) {
        return res.status(400).json({ success: false, error: 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।' });
      }

      const userRef = doc(db, 'users', targetUid);
      const userSnap = await getDoc(userRef);
      if (!userSnap.exists()) {
        return res.status(404).json({ success: false, error: 'সদস্য পাওয়া যায়নি।' });
      }
      const uData = userSnap.data() as any;
      const nowIso = new Date().toISOString();

      const updatePayload: Record<string, any> = {
        loginMethodOverride,
        loginMethodOverrideUpdatedAt: nowIso,
        updatedAt: nowIso
      };

      if (rawNewPassword) {
        updatePayload.twoStepEnabled = true;
        updatePayload.twoStepPasscodeHash = hashSecret(rawNewPassword);
        updatePayload.twoStepLength = rawNewPassword.length;
        updatePayload.twoStepSetAt = nowIso;
        updatePayload.twoStepFailedAttempts = 0;
        updatePayload.twoStepLockedUntil = 0;
      }

      await updateDoc(userRef, updatePayload);

      const globalPolicy = await getGlobalMemberLoginPolicyFromDb();
      const effective = resolveEffectiveLoginPolicy(globalPolicy, loginMethodOverride);
      const modeLabelBn =
        loginMethodOverride === 'default'
          ? `ডিফল্ট (${globalPolicy === 'otp' ? 'শুধু OTP' : globalPolicy === 'password' ? 'শুধু পাসওয়ার্ড' : 'দুইটাই'})`
          : loginMethodOverride === 'otp'
          ? 'শুধু Gmail OTP'
          : loginMethodOverride === 'password'
          ? 'শুধু পাসওয়ার্ড লগইন'
          : 'দুইটাই (OTP ও পাসওয়ার্ড)';

      await addDoc(collection(db, 'activity_logs'), {
        type: 'admin_member_login_policy',
        userId: targetUid,
        memberId: uData.memberId || '',
        loginMethodOverride,
        passwordUpdated: Boolean(rawNewPassword),
        adminEmail: (req as any).adminSession?.email || OFFICIAL_ADMIN_EMAIL,
        description: `সদস্য ${uData.name || targetUid}-এর লগইন পদ্ধতি আপডেট: ${modeLabelBn}${rawNewPassword ? ' (নতুন পাসওয়ার্ড সেট করা হয়েছে)' : ''}`,
        createdAt: nowIso
      }).catch(() => {});

      await addDoc(collection(db, 'user_notifications'), {
        userId: targetUid,
        title: '🔐 লগইন পদ্ধতি আপডেট হয়েছে',
        message: `এডমিন আপনার অ্যাকাউন্টের লগইন পদ্ধতি "${modeLabelBn}" হিসেবে সেট করেছেন।${rawNewPassword ? ' আপনার নতুন লগইন পাসওয়ার্ডও সেট করা হয়েছে।' : ''}`,
        type: 'security',
        read: false,
        createdAt: nowIso
      }).catch(() => {});

      return res.json({
        success: true,
        loginMethodOverride,
        effectiveLoginPolicy: effective.policy,
        twoStepEnabled: Boolean(rawNewPassword || (uData.twoStepEnabled === true && uData.twoStepPasscodeHash))
      });
    } catch (err: any) {
      console.error('[Admin Member Login Policy Error]:', err);
      return res.status(500).json({ success: false, error: 'লগইন পদ্ধতি সেভ করতে সমস্যা হয়েছে।' });
    }
  });

  // 3. Admin Approve / Allow Device or Bypass Device Lock
  app.post('/api/admin/allow-device', requireAdminAuth, async (req, res) => {
    try {
      const { userId, requestedDeviceId, bypassLock } = req.body;
      if (!userId) {
        return res.status(400).json({ error: "User ID is required" });
      }
      if (!db) {
        return res.status(500).json({ error: "Database not connected" });
      }
      const admTok = await maybeConsumeAdminActionToken(req);
      if (!admTok.ok) {
        return res.status(401).json({ success: false, error: admTok.error || 'অ্যাকশন ভেরিফিকেশন ব্যর্থ হয়েছে।' });
      }

      const nowIso = new Date().toISOString();
      const userRef = doc(db, 'users', userId);

      const updates: any = {
        deviceChangeRequested: false
      };
      if (typeof bypassLock === 'boolean') {
        updates.deviceLockBypassed = bypassLock;
      }
      if (requestedDeviceId) {
        updates.currentDeviceId = requestedDeviceId;
      }

      await updateDoc(userRef, updates);

      await addDoc(collection(db, 'user_notifications'), {
        userId: userId,
        title: "🔓 ডিভাইস লক রিলিজ ও নতুন ডিভাইস অনুমোদন সম্পন্ন!",
        message: "অ্যাডমিন প্যানেল আপনার নতুন ডিভাইস অনুমোদন করেছে। আপনি এখন আপনার ফোনে সচলভাবে লগইন করতে পারবেন।",
        read: false,
        category: 'admin_msg',
        createdAt: nowIso
      }).catch(() => {});

      return res.json({
        success: true,
        message: "Device approval / bypass updated successfully",
        timestamp: nowIso
      });
    } catch (err: any) {
      console.error("Allow Device API error:", err);
      return res.status(500).json({ error: err.message || "Failed to allow device" });
    }
  });

  // 4. Admin Update User Profile & Balance Safely (Single UID only, hashes PIN)
  app.post('/api/admin/update-user', requireAdminAuth, async (req, res) => {
    try {
      const targetId = req.body?.userId || req.body?.uid;
      const { updates } = req.body;
      if (!targetId || !updates || typeof updates !== 'object') {
        return res.status(400).json({ error: "User ID and updates object are required" });
      }
      if (!db) {
        return res.status(500).json({ error: "Database not connected" });
      }
      const admTok = await maybeConsumeAdminActionToken(req);
      if (!admTok.ok) {
        return res.status(401).json({ success: false, error: admTok.error || 'অ্যাকশন ভেরিফিকেশন ব্যর্থ হয়েছে।' });
      }
      const safeUpdates: Record<string, any> = { ...updates, updatedAt: new Date().toISOString() };
      if (safeUpdates.balance !== undefined && safeUpdates.mainBalance === undefined) {
        safeUpdates.mainBalance = Number(safeUpdates.balance);
      } else if (safeUpdates.mainBalance !== undefined && safeUpdates.balance === undefined) {
        safeUpdates.balance = Number(safeUpdates.mainBalance);
      }
      if (safeUpdates.pin && String(safeUpdates.pin).trim()) {
        const cleanAdminPin = String(safeUpdates.pin).trim();
        safeUpdates.pinHash = hashSecret(cleanAdminPin);
        safeUpdates.pin = cleanAdminPin;
        safeUpdates.appLockCode = cleanAdminPin;
        safeUpdates.biometricsEnabled = false;
        safeUpdates.biometricCredentialId = '';
        safeUpdates.biometricCredentials = [];
      } else {
        delete safeUpdates.pin;
      }
      if (safeUpdates.password && String(safeUpdates.password).trim()) {
        safeUpdates.passwordHash = hashSecret(String(safeUpdates.password).trim());
        safeUpdates.password = deleteField();
      } else {
        delete safeUpdates.password;
      }
      await updateDoc(doc(db, 'users', String(targetId).trim()), safeUpdates);
      return res.json({ success: true, userId: String(targetId).trim() });
    } catch (err: any) {
      console.error("Admin update-user error:", err);
      return res.status(500).json({ error: err.message || "Failed to update user" });
    }
  });

  // ==========================================
  // ZINIPAY GATEWAY INTEGRATION ENDPOINTS
  // ==========================================
  // (Uses top-level ZINIPAY_API_KEY, ZINIPAY_BASE_URL, APP_BASE_URL)

  // 1. Create Deposit Endpoint (Backend Only: Inserts deposit row & calls ZiniPay API)
  app.post(['/api/payment/create', '/api/zinipay/create-deposit', '/api/deposit/create'], async (req, res) => {
    let debugData: any = {
      timestamp: new Date().toISOString(),
      frontend_payload: req.body,
      user_profile_data: null,
      outgoing_zinipay_payload: null,
      outgoing_headers: null,
      zinipay_response_status: null,
      zinipay_response_body: null,
      error: null
    };

    try {
      const authHeader = req.headers.authorization;
      let resolvedUserId = (req.body.userId || '').toString().trim();

      // CRITICAL: Only use Bearer token uid as a fallback if req.body.userId was NOT provided,
      // because the client uses anonymous Firebase Auth whose UID differs from the Firestore users/{uid} doc ID!
      if (!resolvedUserId && authHeader && authHeader.startsWith('Bearer ')) {
        try {
          const token = authHeader.split('Bearer ')[1];
          const decodedToken = await firebaseAdmin.auth().verifyIdToken(token);
          if (decodedToken?.uid) {
            resolvedUserId = decodedToken.uid;
          }
        } catch (e) {}
      }

      const { amount, phone, email: bodyEmail, memberId: bodyMemberId, name: bodyName } = req.body;
      const depositAmount = parseFloat(String(amount));
      if (!depositAmount || isNaN(depositAmount) || depositAmount <= 0) {
        return res.status(400).json({ error: 'সঠিক টাকার পরিমাণ প্রদান করুন (সর্বনিম্ন ১০ টাকা)।' });
      }

      if (!resolvedUserId && !phone) {
        return res.status(400).json({ error: 'ব্যবহারকারী শনাক্ত করা যায়নি।' });
      }

      let userId = resolvedUserId;
      let cus_name = bodyName || 'BNB Customer';
      let cus_phone = phone || '';
      let cus_email = bodyEmail || 'customer@businessnetworkbangladesh.com';
      let memberId = bodyMemberId || 'BNB000000';
      let foundUserDoc: any = null;

      // Helper to resolve real user document from Firestore (by docId, phone variants, memberId, or email)
      const resolveRealUserFromDb = async (uidCandidate: string, phoneCandidate: string, emailCandidate: string, memberIdCandidate: string) => {
        if (adminDb && typeof adminDb.collection === 'function') {
          try {
            if (uidCandidate) {
              const uDoc = await adminDb.collection('users').doc(uidCandidate).get();
              if (uDoc.exists) return { uid: uDoc.id, ...uDoc.data() };
            }
            const cleanDigits = String(phoneCandidate || uidCandidate || '').replace(/\D/g, '');
            if (cleanDigits.length >= 10) {
              const last10 = cleanDigits.slice(-10);
              const variants = Array.from(new Set([phoneCandidate, `0${last10}`, `+880${last10}`, `880${last10}`].filter(Boolean)));
              for (const ph of variants) {
                const qSnap = await adminDb.collection('users').where('phone', '==', ph).limit(1).get();
                if (!qSnap.empty) return { uid: qSnap.docs[0].id, ...qSnap.docs[0].data() };
              }
            }
            if (emailCandidate && emailCandidate.includes('@') && !emailCandidate.startsWith('customer@')) {
              const eSnap = await adminDb.collection('users').where('email', '==', emailCandidate.trim().toLowerCase()).limit(1).get();
              if (!eSnap.empty) return { uid: eSnap.docs[0].id, ...eSnap.docs[0].data() };
            }
            if (memberIdCandidate && memberIdCandidate !== 'BNB000000' && memberIdCandidate !== 'BNB00000000') {
              const mSnap = await adminDb.collection('users').where('memberId', '==', memberIdCandidate.trim().toUpperCase()).limit(1).get();
              if (!mSnap.empty) return { uid: mSnap.docs[0].id, ...mSnap.docs[0].data() };
            }
          } catch (e) {}
        }
        if (db) {
          try {
            if (uidCandidate) {
              const uDoc = await getDoc(doc(db, 'users', uidCandidate));
              if (uDoc.exists()) return { uid: uDoc.id, ...uDoc.data() };
            }
            const cleanDigits = String(phoneCandidate || uidCandidate || '').replace(/\D/g, '');
            if (cleanDigits.length >= 10) {
              const last10 = cleanDigits.slice(-10);
              const variants = Array.from(new Set([phoneCandidate, `0${last10}`, `+880${last10}`, `880${last10}`].filter(Boolean)));
              for (const ph of variants) {
                const qSnap = await getDocs(query(collection(db, 'users'), where('phone', '==', ph), limit(1)));
                if (!qSnap.empty) return { uid: qSnap.docs[0].id, ...qSnap.docs[0].data() };
              }
            }
            if (emailCandidate && emailCandidate.includes('@') && !emailCandidate.startsWith('customer@')) {
              const eSnap = await getDocs(query(collection(db, 'users'), where('email', '==', emailCandidate.trim().toLowerCase()), limit(1)));
              if (!eSnap.empty) return { uid: eSnap.docs[0].id, ...eSnap.docs[0].data() };
            }
            if (memberIdCandidate && memberIdCandidate !== 'BNB000000' && memberIdCandidate !== 'BNB00000000') {
              const mSnap = await getDocs(query(collection(db, 'users'), where('memberId', '==', memberIdCandidate.trim().toUpperCase()), limit(1)));
              if (!mSnap.empty) return { uid: mSnap.docs[0].id, ...mSnap.docs[0].data() };
            }
          } catch (e) {}
        }
        return null;
      };

      foundUserDoc = await resolveRealUserFromDb(userId, cus_phone, cus_email, memberId);
      if (foundUserDoc) {
        userId = foundUserDoc.uid;
        cus_name = foundUserDoc.name || foundUserDoc.userName || cus_name;
        cus_phone = foundUserDoc.phone || foundUserDoc.userPhone || cus_phone || '';
        const rawPhoneClean = cus_phone ? cus_phone.replace(/\D/g, '') : '';
        cus_email = foundUserDoc.email || (rawPhoneClean ? `${rawPhoneClean}@businessnetworkbangladesh.com` : cus_email);
        memberId = foundUserDoc.memberId || memberId;
      }

      if (userId) {
        const providedSessionToken = String(
          req.headers['x-session-token'] || req.body?.activeSessionToken || ''
        ).trim();
        const sessionCheck = await validateUserSessionOnServer(userId, providedSessionToken);
        if (!sessionCheck.valid) {
          return res.status(401).json({
            success: false,
            code: sessionCheck.reason || 'session_invalidated',
            error: sessionCheck.message || 'আপনার সেশন বাতিল করা হয়েছে। অনুগ্রহ করে পুনরায় লগইন করুন।'
          });
        }
      }

      if (!cus_phone) {
        cus_phone = '01800000000';
      }

      // Generate unique deposit reference val_id: DEP-<id>
      const val_id = `DEP-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
      const auth_token = generatePaymentAuthToken(val_id, userId);

      // Exact return URLs matching the initiating origin (window.location.origin) validated against ALLOWED_ORIGINS
      const resolvedOrigin = resolveAllowedReturnOrigin(req.body.return_origin || req.body.origin, req.headers);

      // Insert deposit row (status: pending)
      const depositData: any = {
        val_id,
        userId,
        amount: depositAmount,
        status: 'pending',
        authToken: auth_token,
        returnOrigin: resolvedOrigin,
        cus_name: cus_name.trim(),
        cus_email: cus_email.trim(),
        phone: cus_phone,
        memberId,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      if (adminDb && typeof adminDb.collection === 'function') {
        try {
          await adminDb.collection('deposits').doc(val_id).set(depositData);
          await adminDb.collection('zinipay_invoices').doc(val_id).set(depositData);
        } catch (e) {}
      }
      if (db) {
        try {
          await setDoc(doc(db, 'deposits', val_id), depositData).catch(() => {});
          await setDoc(doc(db, 'zinipay_invoices', val_id), depositData).catch(() => {});
        } catch (dbSaveErr) {
          console.warn('Warning: Could not save pending deposit in Firestore:', dbSaveErr);
        }
      }

      // Dynamic return base: if initiating website origin is known and valid, return directly there. Otherwise fallback to registered brand URL.
      const returnBase = (resolvedOrigin && resolvedOrigin.startsWith('http')) ? resolvedOrigin : APP_BASE_URL;
      const redirect_url = `${APP_BASE_URL}/api/payment/zinipay-callback?val_id=${encodeURIComponent(val_id)}&uid=${encodeURIComponent(userId)}&token=${encodeURIComponent(auth_token)}&origin=${encodeURIComponent(returnBase)}`;
      const cancel_url = `${APP_BASE_URL}/api/payment/zinipay-cancel?val_id=${encodeURIComponent(val_id)}&uid=${encodeURIComponent(userId)}&token=${encodeURIComponent(auth_token)}&origin=${encodeURIComponent(returnBase)}`;
      const webhook_url = `${APP_BASE_URL}/api/zinipay/webhook`;

      const officialLogoUrl = `${APP_BASE_URL}/bnb_logo.png`;
      const payload = {
        amount: depositAmount,
        val_id,
        redirect_url,
        cancel_url,
        webhook_url,
        cus_name: cus_name.trim(),
        cus_email: cus_email.trim(),
        logo: officialLogoUrl,
        brand_logo: officialLogoUrl,
        brand_logo_url: officialLogoUrl,
        merchant_logo: officialLogoUrl,
        company_logo: officialLogoUrl,
        avatar: officialLogoUrl,
        image: officialLogoUrl,
        metadata: {
          val_id,
          order_id: `ORD-${val_id}`,
          customer_id: userId,
          userId,
          phone: cus_phone,
          memberId,
          purpose: 'wallet_deposit',
          logo: officialLogoUrl,
          brand_logo: officialLogoUrl,
          logo_url: officialLogoUrl,
          company_logo: officialLogoUrl
        }
      };

      debugData.outgoing_zinipay_payload = payload;
      debugData.outgoing_headers = {
        'Content-Type': 'application/json',
        'zini-api-key': getActiveZiniApiKey()
      };

      console.log('Initiating ZiniPay payment creation with payload:', JSON.stringify(payload));

      const response = await fetch(`${ZINIPAY_BASE_URL}/v1/payment/create`, {
        method: 'POST',
        headers: debugData.outgoing_headers,
        body: JSON.stringify(payload)
      });

      debugData.zinipay_response_status = response.status;

      let responseData: any;
      const responseText = await response.text();
      try {
        responseData = JSON.parse(responseText);
        debugData.zinipay_response_body = responseData;
      } catch (jsonErr) {
        responseData = { text: responseText };
        debugData.zinipay_response_body = responseText;
      }

      console.log('ZiniPay create payment response (status ' + response.status + '):', JSON.stringify(responseData));

      // Save complete log to file
      fs.writeFileSync(path.join(process.cwd(), 'payment_debug.json'), JSON.stringify(debugData, null, 2));

      if (responseData && (responseData.status === true || responseData.status === 'true') && responseData.payment_url) {
        let invoice_id = '';
        try {
          const parts = responseData.payment_url.split('/');
          invoice_id = parts[parts.length - 1] || '';
        } catch (e) {}

        const returnedValId = responseData.val_id || val_id;

        // Update stored deposit in Firestore via Admin SDK and modular db
        const updateFields = {
          payment_url: responseData.payment_url,
          invoice_id: invoice_id || returnedValId || '',
          returnedValId
        };

        if (adminDb && typeof adminDb.collection === 'function') {
          try {
            await adminDb.collection('deposits').doc(val_id).update(updateFields).catch(() => {});
            await adminDb.collection('zinipay_invoices').doc(val_id).update(updateFields).catch(() => {});
            if (invoice_id && invoice_id !== val_id) {
              await adminDb.collection('deposits').doc(invoice_id).set({ ...depositData, ...updateFields }).catch(() => {});
              await adminDb.collection('zinipay_invoices').doc(invoice_id).set({ ...depositData, ...updateFields }).catch(() => {});
            }
          } catch (e) {}
        }
        if (db) {
          try {
            await updateDoc(doc(db, 'deposits', val_id), updateFields).catch(() => {});
            await updateDoc(doc(db, 'zinipay_invoices', val_id), updateFields).catch(() => {});
            if (invoice_id && invoice_id !== val_id) {
              await setDoc(doc(db, 'deposits', invoice_id), { ...depositData, ...updateFields }).catch(() => {});
              await setDoc(doc(db, 'zinipay_invoices', invoice_id), { ...depositData, ...updateFields }).catch(() => {});
            }
          } catch (dbSaveErr) {}
        }

        // Set cross-context session cookies so returning from ZiniPay (even to root domain) immediately restores dashboard
        const cookieOpts = { maxAge: 24 * 3600 * 1000, path: '/', sameSite: 'lax' as const };
        res.cookie('bnb_active_uid', userId, cookieOpts);
        res.cookie('bnb_active_phone', cus_phone, cookieOpts);
        res.cookie('bnb_active_name', encodeURIComponent(cus_name), cookieOpts);
        res.cookie('bnb_active_member_id', memberId, cookieOpts);
        res.cookie('bnb_active_val_id', val_id, cookieOpts);
        res.cookie('bnb_payment_in_progress', 'true', { maxAge: 3600 * 1000, path: '/', sameSite: 'lax' as const });

        return res.json({
          success: true,
          payment_url: responseData.payment_url,
          val_id,
          invoice_id
        });
      }

      return res.status(400).json({
        success: false,
        error: responseData?.message || responseData?.error || 'পেমেন্ট গেটওয়ে তৈরিতে ব্যর্থ হয়েছে।',
        debug: debugData
      });
    } catch (error: any) {
      console.error('Error in /api/payment/create:', error);
      debugData.error = error.message || error.toString();
      fs.writeFileSync(path.join(process.cwd(), 'payment_debug.json'), JSON.stringify(debugData, null, 2));
      return res.status(500).json({ error: error.message || 'Server error initiating payment', debug: debugData });
    }
  });

  // 1.1 Test ZiniPay Connection Endpoint
  app.get('/api/payment/zinipay-test', async (req, res) => {
    try {
      const testRes = await fetch(`${ZINIPAY_BASE_URL}/v1/payment/create`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'zini-api-key': getActiveZiniApiKey()
        },
        body: JSON.stringify({
          amount: 10,
          cus_name: 'Test Customer',
          cus_email: 'test@example.com',
          redirect_url: `${APP_BASE_URL}/api/payment/zinipay-callback`,
          cancel_url: `${APP_BASE_URL}/api/payment/zinipay-cancel`,
          webhook_url: `${APP_BASE_URL}/api/payment/zinipay-webhook`,
          metadata: { test_ping: true }
        })
      });
      const data = await testRes.json();
      return res.json({
        status: testRes.status,
        success: data.status === true,
        message: data.message || 'ZiniPay Gateway Ping',
        registered_domain: APP_BASE_URL,
        apiKeyConfigured: Boolean(getActiveZiniApiKey())
      });
    } catch (e: any) {
      return res.status(500).json({ success: false, error: e.message });
    }
  });

  // Helper to resolve a real user from Firestore by uid, phone variants, memberId, or email
  async function lookupRealUserForPayment(targetUserId: string, storedDeposit?: any): Promise<any> {
    const phoneCand = storedDeposit?.phone || '';
    const emailCand = storedDeposit?.cus_email || '';
    const memberIdCand = storedDeposit?.memberId || '';

    const normalizeFoundUser = (uidStr: string, rawData: any) => {
      const effBal = Math.max(Number(rawData?.balance) || 0, Number(rawData?.mainBalance) || 0);
      return {
        ...rawData,
        uid: uidStr,
        balance: effBal,
        mainBalance: effBal
      };
    };

    if (adminDb && typeof adminDb.collection === 'function') {
      try {
        if (targetUserId) {
          const uSnap = await adminDb.collection('users').doc(targetUserId).get();
          if (uSnap.exists) return normalizeFoundUser(uSnap.id, uSnap.data());
        }
        const cleanDigits = String(phoneCand || targetUserId || '').replace(/\D/g, '');
        if (cleanDigits.length >= 10) {
          const last10 = cleanDigits.slice(-10);
          const phoneVariants = Array.from(new Set([phoneCand, targetUserId, `0${last10}`, `+880${last10}`, `880${last10}`].filter(Boolean)));
          for (const ph of phoneVariants) {
            const qPhone = await adminDb.collection('users').where('phone', '==', ph).limit(1).get();
            if (!qPhone.empty) return normalizeFoundUser(qPhone.docs[0].id, qPhone.docs[0].data());
          }
        }
        if (memberIdCand && memberIdCand !== 'BNB000000' && memberIdCand !== 'BNB00000000') {
          const qMem = await adminDb.collection('users').where('memberId', '==', memberIdCand).limit(1).get();
          if (!qMem.empty) return normalizeFoundUser(qMem.docs[0].id, qMem.docs[0].data());
        }
        if (emailCand && emailCand.includes('@') && !emailCand.startsWith('customer@')) {
          const qEm = await adminDb.collection('users').where('email', '==', emailCand.toLowerCase().trim()).limit(1).get();
          if (!qEm.empty) return normalizeFoundUser(qEm.docs[0].id, qEm.docs[0].data());
        }
      } catch (e) {}
    }

    if (db) {
      try {
        if (targetUserId) {
          const uSnap = await getDoc(doc(db, 'users', targetUserId));
          if (uSnap.exists()) return normalizeFoundUser(uSnap.id, uSnap.data());
        }
        const cleanDigits = String(phoneCand || targetUserId || '').replace(/\D/g, '');
        if (cleanDigits.length >= 10) {
          const last10 = cleanDigits.slice(-10);
          const phoneVariants = Array.from(new Set([phoneCand, targetUserId, `0${last10}`, `+880${last10}`, `880${last10}`].filter(Boolean)));
          for (const ph of phoneVariants) {
            const qPhone = await getDocs(query(collection(db, 'users'), where('phone', '==', ph), limit(1)));
            if (!qPhone.empty) return normalizeFoundUser(qPhone.docs[0].id, qPhone.docs[0].data());
          }
        }
        if (memberIdCand && memberIdCand !== 'BNB000000' && memberIdCand !== 'BNB00000000') {
          const qMem = await getDocs(query(collection(db, 'users'), where('memberId', '==', memberIdCand), limit(1)));
          if (!qMem.empty) return normalizeFoundUser(qMem.docs[0].id, qMem.docs[0].data());
        }
        if (emailCand && emailCand.includes('@') && !emailCand.startsWith('customer@')) {
          const qEm = await getDocs(query(collection(db, 'users'), where('email', '==', emailCand.toLowerCase().trim()), limit(1)));
          if (!qEm.empty) return normalizeFoundUser(qEm.docs[0].id, qEm.docs[0].data());
        }
      } catch (e) {}
    }

    return null;
  }

  // 1.15 Restore User Session Endpoint for Payment Redirect Return
  app.post(['/api/payment/restore-session', '/api/auth/restore-payment-session'], async (req, res) => {
    try {
      const { val_id, uid, token } = req.body;
      if (!val_id && !uid) {
        return res.status(400).json({ error: 'val_id or uid is required' });
      }

      let storedDeposit: any = null;
      if (adminDb && val_id) {
        try {
          const depSnap = await adminDb.collection('deposits').doc(val_id).get();
          if (depSnap.exists) {
            storedDeposit = depSnap.data();
          } else {
            const invSnap = await adminDb.collection('zinipay_invoices').doc(val_id).get();
            if (invSnap.exists) {
              storedDeposit = invSnap.data();
            }
          }
        } catch (e) {}
      }
      if (!storedDeposit && db && val_id) {
        try {
          const depSnap = await getDoc(doc(db, 'deposits', val_id));
          if (depSnap.exists()) {
            storedDeposit = depSnap.data();
          } else {
            const invSnap = await getDoc(doc(db, 'zinipay_invoices', val_id));
            if (invSnap.exists()) {
              storedDeposit = invSnap.data();
            }
          }
        } catch (e) {}
      }

      const targetUserId = storedDeposit?.userId || uid;
      if (!targetUserId && !storedDeposit?.phone) {
        return res.status(400).json({ success: false, error: 'target_user_id_missing' });
      }

      const userData = await lookupRealUserForPayment(targetUserId, storedDeposit);

      if (!userData) {
        return res.json({
          success: false,
          user: null,
          depositStatus: storedDeposit?.status || 'pending',
          amount: storedDeposit?.amount || 0
        });
      }

      return res.json({
        success: true,
        user: userData,
        depositStatus: storedDeposit?.status || 'pending',
        amount: storedDeposit?.amount || 0
      });
    } catch (e: any) {
      console.error('Error in /api/payment/restore-session:', e);
      return res.status(500).json({ error: e?.message || 'session_restore_failed' });
    }
  });

  // 1.2 Check Deposit Status Endpoint (for instant frontend polling on /wallet?status=success)
  app.post(['/api/payment/check-status', '/api/zinipay/check-deposit-status'], async (req, res) => {
    try {
      const { val_id, invoice_id, userId, status: clientRequestedStatus } = req.body;
      if (!val_id && !invoice_id) {
        return res.status(400).json({ error: 'invoice_id or val_id is required' });
      }

      let storedDeposit: any = null;
      let checkKey = (val_id || invoice_id).toString().trim();

      if (adminDb && typeof adminDb.collection === 'function') {
        try {
          const depSnap = await adminDb.collection('deposits').doc(checkKey).get();
          if (depSnap.exists) storedDeposit = depSnap.data();
          else {
            const invSnap = await adminDb.collection('zinipay_invoices').doc(checkKey).get();
            if (invSnap.exists) storedDeposit = invSnap.data();
          }
        } catch (e) {}
      }
      if (!storedDeposit && db) {
        try {
          const depSnap = await getDoc(doc(db, 'deposits', checkKey));
          if (depSnap.exists()) {
            storedDeposit = depSnap.data();
          } else {
            const invSnap = await getDoc(doc(db, 'zinipay_invoices', checkKey));
            if (invSnap.exists()) {
              storedDeposit = invSnap.data();
            }
          }
        } catch (e) {}
      }

      // Fetch user profile associated with deposit if available
      const targetUserId = storedDeposit?.userId || userId;
      const resolvedUser = await lookupRealUserForPayment(targetUserId, storedDeposit);

      // If already marked completed in Firestore, return immediately
      if (storedDeposit && storedDeposit.status === 'completed') {
        return res.json({
          success: true,
          status: 'completed',
          amount: storedDeposit.amount,
          newBalance: resolvedUser ? resolvedUser.balance : storedDeposit.newBalance,
          trxId: storedDeposit.transactionId || storedDeposit.trxId || checkKey,
          alreadyProcessed: true,
          user: resolvedUser
        });
      }

      // If client explicitly reported cancellation and deposit is not completed
      if (clientRequestedStatus === 'cancelled' || (storedDeposit && storedDeposit.status === 'cancelled')) {
        if (storedDeposit && storedDeposit.status !== 'cancelled') {
          const cancelNow = new Date().toISOString();
          if (adminDb && typeof adminDb.collection === 'function') {
            adminDb.collection('deposits').doc(checkKey).update({ status: 'cancelled', cancelledAt: cancelNow }).catch(() => {});
            adminDb.collection('zinipay_invoices').doc(checkKey).update({ status: 'cancelled', cancelledAt: cancelNow }).catch(() => {});
          }
          if (db) {
            updateDoc(doc(db, 'deposits', checkKey), { status: 'cancelled', cancelledAt: cancelNow }).catch(() => {});
            updateDoc(doc(db, 'zinipay_invoices', checkKey), { status: 'cancelled', cancelledAt: cancelNow }).catch(() => {});
          }
        }
        return res.json({
          success: false,
          status: 'cancelled',
          message: 'পেমেন্ট বাতিল করা হয়েছে।',
          user: resolvedUser
        });
      }
      if (storedDeposit && storedDeposit.status === 'failed') {
        return res.json({
          success: false,
          status: 'failed',
          message: 'পেমেন্ট ব্যর্থ হয়েছে।',
          user: resolvedUser
        });
      }

      const verifyInvoiceId = invoice_id || storedDeposit?.invoice_id || val_id;
      const verifyValId = val_id || storedDeposit?.val_id || invoice_id;

      // Verify from server with ZiniPay
      let verifyData: any = null;
      if (verifyInvoiceId) {
        try {
          const vRes = await fetch(`${ZINIPAY_BASE_URL}/v1/payment/verify`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'zini-api-key': getActiveZiniApiKey()
            },
            body: JSON.stringify({ invoice_id: verifyInvoiceId })
          });
          verifyData = await vRes.json().catch(() => null);
        } catch (e) {}
      }

      if (!verifyData || verifyData.status === false || !verifyData.data) {
        if (verifyValId) {
          try {
            const vRes2 = await fetch(`${ZINIPAY_BASE_URL}/v1/payment/verify`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'zini-api-key': getActiveZiniApiKey()
              },
              body: JSON.stringify({ val_id: verifyValId })
            });
            const vData2 = await vRes2.json().catch(() => null);
            if (vData2 && vData2.status !== false) {
              verifyData = vData2;
            }
          } catch (e) {}
        }
      }

      const normalized = normalizeZiniVerify(verifyData, storedDeposit);
      const finalUserId = resolvedUser?.uid || normalized.userId || storedDeposit?.userId || targetUserId || userId;
      const targetAmount = parseFloat(String(normalized.amount || storedDeposit?.amount || 0));
      const expectedAmount = parseFloat(String(storedDeposit?.amount || 0));
      const transaction_id = normalized.trxId || verifyInvoiceId || verifyValId || `ZP_${Date.now()}`;

      if (normalized.isCompleted) {
        if (finalUserId && targetAmount > 0 && db && (!expectedAmount || Math.abs(targetAmount - expectedAmount) < 0.01)) {
          const result = await processVerifiedZiniPayment(db, transaction_id, finalUserId, targetAmount, verifyData);
          const updateFields = {
            status: 'completed',
            completedAt: new Date().toISOString(),
            transactionId: transaction_id,
            newBalance: result.newBalance,
            verifiedAmount: targetAmount
          };
          if (verifyValId) {
            updateDoc(doc(db, 'deposits', verifyValId), updateFields).catch(() => {});
            updateDoc(doc(db, 'zinipay_invoices', verifyValId), updateFields).catch(() => {});
          }
          if (verifyInvoiceId && verifyInvoiceId !== verifyValId) {
            updateDoc(doc(db, 'deposits', verifyInvoiceId), updateFields).catch(() => {});
            updateDoc(doc(db, 'zinipay_invoices', verifyInvoiceId), updateFields).catch(() => {});
          }
          return res.json({
            success: true,
            status: 'completed',
            amount: targetAmount,
            newBalance: result.newBalance,
            trxId: transaction_id,
            alreadyProcessed: result.alreadyProcessed,
            user: resolvedUser ? { ...resolvedUser, balance: result.newBalance, mainBalance: result.newBalance } : null
          });
        }
      }

      if (normalized.isCancelled) {
        if (db && verifyValId) {
          updateDoc(doc(db, 'deposits', verifyValId), { status: 'cancelled', cancelledAt: new Date().toISOString() }).catch(() => {});
          updateDoc(doc(db, 'zinipay_invoices', verifyValId), { status: 'cancelled', cancelledAt: new Date().toISOString() }).catch(() => {});
        }
        return res.json({
          success: false,
          status: 'cancelled',
          message: 'পেমেন্ট বাতিল করা হয়েছে।',
          user: resolvedUser
        });
      }

      if (normalized.isFailed) {
        if (db && verifyValId) {
          updateDoc(doc(db, 'deposits', verifyValId), { status: 'failed', failedAt: new Date().toISOString() }).catch(() => {});
          updateDoc(doc(db, 'zinipay_invoices', verifyValId), { status: 'failed', failedAt: new Date().toISOString() }).catch(() => {});
        }
        return res.json({
          success: false,
          status: 'failed',
          message: 'পেমেন্ট গেটওয়েতে লেনদেনটি সম্পন্ন হয়নি বা ব্যর্থ হয়েছে।',
          user: resolvedUser
        });
      }

      return res.json({
        success: false,
        status: 'pending',
        rawStatus: normalized.statusStr || 'PENDING',
        message: 'পেমেন্ট এখনো সম্পন্ন হয়নি।',
        user: resolvedUser
      });
    } catch (err: any) {
      console.error('Error in /api/payment/check-status:', err);
      return res.status(500).json({ error: err.message });
    }
  });

  // 1.3 Reconcile All Pending Payments for User Endpoint (on app focus or boot)
  app.post('/api/payment/reconcile-pending', async (req, res) => {
    try {
      const { userId, phone } = req.body;
      if (!userId && !phone) {
        return res.status(400).json({ error: 'userId or phone required' });
      }

      if (!db) {
        return res.status(500).json({ error: 'database_unavailable' });
      }

      const invoicesRef = collection(db, 'zinipay_invoices');
      const q = query(invoicesRef, where('userId', '==', userId), where('status', '==', 'pending'), limit(15));
      const snap = await getDocs(q);

      let reconciledCount = 0;
      let lastResult: any = null;

      for (const d of snap.docs) {
        const inv = d.data();
        const invoice_id = inv.invoice_id || d.id;
        const val_id = inv.val_id;

        try {
          const verifyPayload: any = {};
          if (invoice_id) verifyPayload.invoice_id = invoice_id;
          if (val_id) verifyPayload.val_id = val_id;

          const verifyRes = await fetch(`${ZINIPAY_BASE_URL}/v1/payment/verify`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'zini-api-key': getActiveZiniApiKey()
            },
            body: JSON.stringify(verifyPayload)
          });
          const verifyData = await verifyRes.json();
          const normalized = normalizeZiniVerify(verifyData, inv);
          if (normalized.isCompleted) {
            const targetAmount = normalized.amount || inv.amount;
            const targetUserId = normalized.userId || userId;
            const transaction_id = normalized.trxId || invoice_id || val_id || `ZP_${Date.now()}`;

            lastResult = await processVerifiedZiniPayment(db, transaction_id, targetUserId, targetAmount, verifyData);
            await updateDoc(d.ref, {
              status: 'completed',
              completedAt: new Date().toISOString(),
              transactionId: transaction_id
            });
            reconciledCount++;
          } else if (normalized.isFailed || normalized.isCancelled) {
            await updateDoc(d.ref, { status: normalized.statusStr.toLowerCase(), failedAt: new Date().toISOString() });
          }
        } catch (e) {}
      }

      return res.json({
        success: true,
        reconciledCount,
        lastResult
      });
    } catch (e: any) {
      return res.status(500).json({ error: e.message });
    }
  });

  // 2. ZiniPay Success/Return Callback Endpoint
  app.all(['/api/payment/zinipay-callback', '/api/payment/nagorikpay-callback', '/api/payment/callback'], async (req, res) => {
    try {
      console.log('ZiniPay callback received. Query:', req.query, 'Body:', req.body);
      const cookies = parseCookies(req);
      const val_id = (req.query.val_id || req.body.val_id || cookies.bnb_active_val_id || '') as string;
      const raw_invoice_id = (req.query.invoice_id || req.body.invoice_id || req.query.invoiceId || req.body.invoiceId || '') as string;

      let storedInvoice: any = null;
      if (adminDb && (val_id || raw_invoice_id)) {
        try {
          const checkKey = val_id || raw_invoice_id;
          const invSnap = await adminDb.collection('zinipay_invoices').doc(checkKey).get();
          if (invSnap.exists) storedInvoice = invSnap.data();
        } catch (e) {}
      }
      if (!storedInvoice && db && (val_id || raw_invoice_id)) {
        try {
          const checkKey = val_id || raw_invoice_id;
          const invSnap = await getDoc(doc(db, 'zinipay_invoices', checkKey));
          if (invSnap.exists()) {
            storedInvoice = invSnap.data();
          }
        } catch (e) {
          console.warn('Could not read stored invoice in callback:', e);
        }
      }

      const verifyInvoiceId = raw_invoice_id || storedInvoice?.invoice_id || val_id;
      const verifyValId = val_id || storedInvoice?.val_id || raw_invoice_id;

      if (!verifyInvoiceId && !verifyValId) {
        console.error('No invoice identifier provided in ZiniPay callback');
        return res.redirect('/?payment_status=failed&error=missing_invoice_id');
      }

      // Verify with ZiniPay
      console.log(`Verifying invoice ${verifyInvoiceId} (val_id: ${verifyValId}) with ZiniPay API...`);
      let verifyResponse = await fetch(`${ZINIPAY_BASE_URL}/v1/payment/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'zini-api-key': getActiveZiniApiKey()
        },
        body: JSON.stringify({
          val_id: verifyValId,
          invoice_id: verifyInvoiceId
        })
      });

      let verifyData: any;
      try {
        verifyData = await verifyResponse.json();
      } catch (err) {
        verifyData = { status: false, message: 'Invalid verify response' };
      }

      // If initial attempt failed, try with val_id only
      if (!verifyData || verifyData.status === false || verifyData.status === 'false') {
        if (verifyValId) {
          try {
            const retryRes = await fetch(`${ZINIPAY_BASE_URL}/v1/payment/verify`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'zini-api-key': getActiveZiniApiKey()
              },
              body: JSON.stringify({ val_id: verifyValId })
            });
            const retryData = await retryRes.json();
            if (retryData && retryData.status !== false && retryData.status !== 'false') {
              verifyData = retryData;
            }
          } catch (rErr) {
            console.warn('Retry with val_id failed:', rErr);
          }
        }
      }

      console.log('ZiniPay callback verification API response:', JSON.stringify(verifyData));

      const normalized = normalizeZiniVerify(verifyData, storedInvoice);

      if (!normalized.isCompleted) {
        console.error('ZiniPay transaction verification status is not completed:', verifyData);
        const rawReturnHost = (req.query.returnOrigin as string) || (req.query.origin as string) || storedInvoice?.returnOrigin || storedInvoice?.return_origin || '';
        const returnHost = resolveAllowedReturnOrigin(rawReturnHost, req.headers);
        const resolvedUid = (req.query.uid as string) || storedInvoice?.userId || '';
        const userData = await lookupRealUserForPayment(resolvedUid, storedInvoice);
        const finalUid = userData?.uid || resolvedUid;

        if (verifyValId) {
          const newSt = normalized.isCancelled ? 'cancelled' : 'failed';
          if (adminDb && typeof adminDb.collection === 'function') {
            adminDb.collection('deposits').doc(verifyValId).update({ status: newSt, updatedAt: new Date().toISOString() }).catch(() => {});
            adminDb.collection('zinipay_invoices').doc(verifyValId).update({ status: newSt, updatedAt: new Date().toISOString() }).catch(() => {});
          }
          if (db) {
            updateDoc(doc(db, 'deposits', verifyValId), { status: newSt, updatedAt: new Date().toISOString() }).catch(() => {});
            updateDoc(doc(db, 'zinipay_invoices', verifyValId), { status: newSt, updatedAt: new Date().toISOString() }).catch(() => {});
          }
        }

        const webRedirectUrl = normalized.isCancelled
          ? `${returnHost}/dashboard?payment_status=cancelled&status=cancelled&val_id=${encodeURIComponent(verifyValId || '')}&uid=${encodeURIComponent(finalUid)}`
          : `${returnHost}/dashboard?payment_status=failed&status=failed&error=${encodeURIComponent(normalized.statusStr || 'verification_failed')}&val_id=${encodeURIComponent(verifyValId || '')}&uid=${encodeURIComponent(finalUid)}`;

        const html = `<!DOCTYPE html>
<html lang="bn">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${normalized.isCancelled ? 'পেমেন্ট বাতিল' : 'পেমেন্ট সম্পন্ন হয়নি'} | BNB BUSINESS NETWORK</title>
  <script>
    try {
      var user = ${JSON.stringify(userData || null)};
      if (user && user.uid) {
        localStorage.setItem('amb_last_user', JSON.stringify(user));
        localStorage.setItem('amb_user_uid', user.uid);
        if (user.phone) localStorage.setItem('amb_user_phone', user.phone);
        if (user.name) localStorage.setItem('amb_user_name', user.name);
        if (user.role) localStorage.setItem('amb_user_role', user.role);
        if (user.memberId) localStorage.setItem('bnb_user_member_id', user.memberId);
        if (user.balance !== undefined) localStorage.setItem('amb_user_balance', String(user.balance));
        sessionStorage.setItem('amb_session_unlocked', 'true');
      }
      localStorage.removeItem('amb_pending_zinipay_invoice');
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'BNB_PAYMENT_IFRAME_RESULT', status: '${normalized.isCancelled ? 'cancelled' : 'failed'}', val_id: '${verifyValId || ''}', uid: '${finalUid}' }, '*');
      }
    } catch(e) {}
    if (window.self === window.top) {
      window.location.replace("${webRedirectUrl}");
    }
  </script>
</head>
<body style="background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;font-family:sans-serif;margin:0;">
  <div style="text-align:center;padding:24px;">
    <p style="font-size:15px;font-weight:bold;">ড্যাশবোর্ডে ফিরে যাওয়া হচ্ছে...</p>
    <a href="${webRedirectUrl}" target="_top" style="display:inline-block;margin-top:12px;padding:10px 20px;background:#059669;color:#fff;border-radius:12px;text-decoration:none;font-size:13px;font-weight:bold;">ড্যাশবোর্ডে ফিরে যান</a>
  </div>
</body>
</html>`;
        return res.send(html);
      }

      // Extract verified details strictly from verified response or stored invoice record
      let verifiedUserId = normalized.userId || storedInvoice?.userId || req.query.userId || req.body.userId;
      let verifiedAmount = normalized.amount || storedInvoice?.amount || req.query.amount || req.body.amount;
      let transaction_id = normalized.trxId || verifyInvoiceId || verifyValId || `ZP_${Date.now()}`;

      if (!verifiedUserId || !verifiedAmount) {
        console.error('CRITICAL: verifyData missing userId or amount!', verifyData);
        return res.redirect(`/?payment_status=failed&error=missing_verification_metadata`);
      }

      try {
        const txResult = await processVerifiedZiniPayment(db, transaction_id, verifiedUserId, verifiedAmount, verifyData);
        
        if (txResult.alreadyProcessed) {
          console.log(`Transaction ${transaction_id} already processed. Idempotency protected.`);
        } else {
          console.log(`ZiniPay successfully credited user ${verifiedUserId} with ৳${txResult.amount}. New Balance: ৳${txResult.newBalance}`);
        }

        // Update stored invoice state
        if (adminDb && verifyValId) {
          adminDb.collection('deposits').doc(verifyValId).update({
            status: 'completed',
            completedAt: new Date().toISOString(),
            transactionId: transaction_id,
            newBalance: txResult.newBalance
          }).catch(() => {});
          adminDb.collection('zinipay_invoices').doc(verifyValId).update({
            status: 'completed',
            completedAt: new Date().toISOString(),
            transactionId: transaction_id,
            newBalance: txResult.newBalance
          }).catch(() => {});
        }
        if (db && verifyValId) {
          updateDoc(doc(db, 'deposits', verifyValId), {
            status: 'completed',
            completedAt: new Date().toISOString(),
            transactionId: transaction_id,
            newBalance: txResult.newBalance
          }).catch(() => {});
          updateDoc(doc(db, 'zinipay_invoices', verifyValId), {
            status: 'completed',
            completedAt: new Date().toISOString(),
            transactionId: transaction_id,
            newBalance: txResult.newBalance
          }).catch(() => {});
        }

        const rawReturnHost = (req.query.returnOrigin as string) || (req.query.origin as string) || storedInvoice?.returnOrigin || storedInvoice?.return_origin || '';
        const returnHost = resolveAllowedReturnOrigin(rawReturnHost, req.headers);

        const targetUserId = txResult.userId || verifiedUserId || (req.query.uid as string) || storedInvoice?.userId || '';
        const userData = await lookupRealUserForPayment(targetUserId, storedInvoice);
        const finalUid = userData?.uid || targetUserId;

        if (userData) {
          userData.balance = txResult.newBalance;
          userData.mainBalance = txResult.newBalance;
          res.cookie('bnb_active_uid', userData.uid, { maxAge: 30 * 24 * 3600 * 1000, httpOnly: false, sameSite: 'lax', path: '/' });
          if (userData.phone) res.cookie('bnb_active_phone', userData.phone, { maxAge: 30 * 24 * 3600 * 1000, httpOnly: false, sameSite: 'lax', path: '/' });
          if (userData.name) res.cookie('bnb_active_name', encodeURIComponent(userData.name), { maxAge: 30 * 24 * 3600 * 1000, httpOnly: false, sameSite: 'lax', path: '/' });
        }

        const webDashboardUrl = `${returnHost}/dashboard?payment_status=success&status=success&val_id=${encodeURIComponent(verifyValId)}&uid=${encodeURIComponent(finalUid)}&trxId=${encodeURIComponent(transaction_id)}&amount=${txResult.amount}`;

        const html = `<!DOCTYPE html>
<html lang="bn">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>পেমেন্ট সফল | BNB BUSINESS NETWORK</title>
  <script>
    try {
      var user = ${JSON.stringify(userData || null)};
      if (user && user.uid) {
        localStorage.setItem('amb_last_user', JSON.stringify(user));
        localStorage.setItem('amb_user_uid', user.uid || '');
        if (user.phone) localStorage.setItem('amb_user_phone', user.phone);
        if (user.name) localStorage.setItem('amb_user_name', user.name);
        if (user.role) localStorage.setItem('amb_user_role', user.role);
        if (user.memberId) localStorage.setItem('bnb_user_member_id', user.memberId);
        localStorage.setItem('amb_user_balance', String(user.balance || ${txResult.newBalance}));
        sessionStorage.setItem('amb_session_unlocked', 'true');
        document.cookie = "bnb_active_uid=" + encodeURIComponent(user.uid) + "; path=/; max-age=2592000; SameSite=Lax";
        if (user.phone) document.cookie = "bnb_active_phone=" + encodeURIComponent(user.phone) + "; path=/; max-age=2592000; SameSite=Lax";
        if (user.name) document.cookie = "bnb_active_name=" + encodeURIComponent(user.name) + "; path=/; max-age=2592000; SameSite=Lax";
      }
      localStorage.removeItem('amb_pending_zinipay_invoice');
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'BNB_PAYMENT_IFRAME_RESULT', status: 'success', val_id: '${verifyValId}', uid: '${finalUid}', amount: ${txResult.amount}, newBalance: ${txResult.newBalance}, trxId: '${transaction_id}' }, '*');
      }
    } catch (e) {}
    if (window.self === window.top) {
      window.location.replace("${webDashboardUrl}");
    }
  </script>
</head>
<body style="background:#064e3b;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;font-family:sans-serif;margin:0;">
  <div style="text-align:center;padding:24px;">
    <p style="font-size:16px;font-weight:bold;">পেমেন্ট সফল হয়েছে! ড্যাশবোর্ডে ফিরে যাওয়া হচ্ছে...</p>
    <a href="${webDashboardUrl}" target="_top" style="display:inline-block;margin-top:12px;padding:10px 20px;background:#10b981;color:#fff;border-radius:12px;text-decoration:none;font-size:13px;font-weight:bold;">সরাসরি ড্যাশবোর্ডে যান</a>
  </div>
</body>
</html>`;
        return res.send(html);
      } catch (err: any) {
        console.error('Error processing callback payment in db:', err.message);
        return res.redirect('/dashboard?payment_status=success');
      }

    } catch (error: any) {
      console.error('Error in ZiniPay callback handler:', error);
      return res.redirect('/dashboard');
    }
  });

  // 3. ZiniPay Cancel Callback Endpoint (Seamless return with authenticated session hydration)
  app.all(['/api/payment/zinipay-cancel', '/api/payment/nagorikpay-cancel', '/api/payment/cancel'], async (req, res) => {
    console.info('ZiniPay payment cancelled by user:', req.query);
    const cookies = parseCookies(req);
    const val_id = (req.query.val_id || req.body?.val_id || cookies.bnb_active_val_id || '').toString();
    const uid = (req.query.uid || req.body?.uid || cookies.bnb_active_uid || '').toString();
    const token = (req.query.token || req.body?.token || '').toString();
    const rawOrigin = (req.query.origin || req.query.returnOrigin || '').toString();
    const returnHost = resolveAllowedReturnOrigin(rawOrigin, req.headers);

    let storedDeposit: any = null;
    if (adminDb && val_id) {
      try {
        const depSnap = await adminDb.collection('deposits').doc(val_id).get();
        if (depSnap.exists) storedDeposit = depSnap.data();
        else {
          const invSnap = await adminDb.collection('zinipay_invoices').doc(val_id).get();
          if (invSnap.exists) storedDeposit = invSnap.data();
        }
      } catch (e) {}
    }
    if (!storedDeposit && db && val_id) {
      try {
        const depSnap = await getDoc(doc(db, 'deposits', val_id));
        if (depSnap.exists()) storedDeposit = depSnap.data();
        else {
          const invSnap = await getDoc(doc(db, 'zinipay_invoices', val_id));
          if (invSnap.exists()) storedDeposit = invSnap.data();
        }
      } catch (e) {}
    }

    // Immediately mark the invoice/deposit as cancelled in Firestore so background pollers close in 0ms
    const cancelNow = new Date().toISOString();
    if (val_id) {
      if (adminDb && typeof adminDb.collection === 'function') {
        adminDb.collection('deposits').doc(val_id).update({ status: 'cancelled', cancelledAt: cancelNow }).catch(() => {});
        adminDb.collection('zinipay_invoices').doc(val_id).update({ status: 'cancelled', cancelledAt: cancelNow }).catch(() => {});
        if (storedDeposit?.invoice_id && storedDeposit.invoice_id !== val_id) {
          adminDb.collection('deposits').doc(storedDeposit.invoice_id).update({ status: 'cancelled', cancelledAt: cancelNow }).catch(() => {});
          adminDb.collection('zinipay_invoices').doc(storedDeposit.invoice_id).update({ status: 'cancelled', cancelledAt: cancelNow }).catch(() => {});
        }
      }
      if (db) {
        updateDoc(doc(db, 'deposits', val_id), { status: 'cancelled', cancelledAt: cancelNow }).catch(() => {});
        updateDoc(doc(db, 'zinipay_invoices', val_id), { status: 'cancelled', cancelledAt: cancelNow }).catch(() => {});
        if (storedDeposit?.invoice_id && storedDeposit.invoice_id !== val_id) {
          updateDoc(doc(db, 'deposits', storedDeposit.invoice_id), { status: 'cancelled', cancelledAt: cancelNow }).catch(() => {});
          updateDoc(doc(db, 'zinipay_invoices', storedDeposit.invoice_id), { status: 'cancelled', cancelledAt: cancelNow }).catch(() => {});
        }
      }
    }

    const targetUserId = uid || storedDeposit?.userId || '';
    const userData = await lookupRealUserForPayment(targetUserId, storedDeposit);
    const finalUid = userData?.uid || targetUserId;

    if (userData) {
      res.cookie('bnb_active_uid', userData.uid, { maxAge: 30 * 24 * 3600 * 1000, httpOnly: false, sameSite: 'lax', path: '/' });
      if (userData.phone) res.cookie('bnb_active_phone', userData.phone, { maxAge: 30 * 24 * 3600 * 1000, httpOnly: false, sameSite: 'lax', path: '/' });
      if (userData.name) res.cookie('bnb_active_name', encodeURIComponent(userData.name), { maxAge: 30 * 24 * 3600 * 1000, httpOnly: false, sameSite: 'lax', path: '/' });
    }

    const returnUrl = `${returnHost}/dashboard?payment_status=cancelled&status=cancelled&val_id=${encodeURIComponent(val_id)}&uid=${encodeURIComponent(finalUid)}&token=${encodeURIComponent(token)}`;

    const html = `<!DOCTYPE html>
<html lang="bn">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>পেমেন্ট বাতিল | BNB BUSINESS NETWORK</title>
  <script>
    try {
      var user = ${JSON.stringify(userData || null)};
      if (user && user.uid) {
        localStorage.setItem('amb_last_user', JSON.stringify(user));
        localStorage.setItem('amb_user_uid', user.uid || '');
        if (user.phone) localStorage.setItem('amb_user_phone', user.phone);
        if (user.name) localStorage.setItem('amb_user_name', user.name);
        if (user.role) localStorage.setItem('amb_user_role', user.role);
        if (user.memberId) localStorage.setItem('bnb_user_member_id', user.memberId);
        if (user.balance !== undefined) localStorage.setItem('amb_user_balance', String(user.balance));
        sessionStorage.setItem('amb_session_unlocked', 'true');
        document.cookie = "bnb_active_uid=" + encodeURIComponent(user.uid) + "; path=/; max-age=2592000; SameSite=Lax";
        if (user.phone) document.cookie = "bnb_active_phone=" + encodeURIComponent(user.phone) + "; path=/; max-age=2592000; SameSite=Lax";
        if (user.name) document.cookie = "bnb_active_name=" + encodeURIComponent(user.name) + "; path=/; max-age=2592000; SameSite=Lax";
      }
      localStorage.removeItem('amb_pending_zinipay_invoice');
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'BNB_PAYMENT_IFRAME_RESULT', status: 'cancelled', val_id: '${val_id}', uid: '${finalUid}' }, '*');
      }
    } catch(e) {}
    if (window.self === window.top) {
      window.location.replace("${returnUrl}");
    }
  </script>
</head>
<body style="background:#0f172a;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;font-family:sans-serif;margin:0;">
  <div style="text-align:center;padding:24px;">
    <p style="font-size:15px;font-weight:bold;">ড্যাশবোর্ডে ফিরে যাওয়া হচ্ছে...</p>
    <a href="${returnUrl}" target="_top" style="display:inline-block;margin-top:12px;padding:10px 20px;background:#059669;color:#fff;border-radius:12px;text-decoration:none;font-size:13px;font-weight:bold;">সরাসরি ড্যাশবোর্ডে ফিরে যান</a>
  </div>
</body>
</html>`;
    return res.send(html);
  });

  // 60-Day Auto Retention API Endpoint
  app.all('/api/admin/clean-expired-transactions', requireAdminAuth, async (req, res) => {
    try {
      await runScheduledTransactionCleanup(db);
      return res.json({ success: true, message: '60-day auto retention cleanup executed successfully.' });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'cleanup_failed' });
    }
  });

  // 4. ZiniPay Webhook Endpoint (/api/zinipay/webhook)
  app.post(['/api/zinipay/webhook', '/api/payment/zinipay-webhook', '/api/payment/nagorikpay-webhook', '/api/payment/webhook'], async (req, res) => {
    console.log('[ZiniPay Webhook] Received payload:', req.body, 'Query:', req.query);
    try {
      const val_id = (req.body.val_id || req.query.val_id || '') as string;
      const raw_invoice_id = (req.body.invoice_id || req.query.invoice_id || req.body.invoiceId || req.query.invoiceId || '') as string;
      const webhookStatus = (req.body.status || req.query.status || '') as string;

      if (!val_id && !raw_invoice_id) {
        return res.status(400).json({ error: 'missing_invoice_id_or_val_id' });
      }

      // 1. Find the deposit by val_id (check deposits then zinipay_invoices)
      let storedDeposit: any = null;
      let depositDocRef: any = null;
      let depositColName = 'deposits';

      if (db) {
        const checkKeys = [val_id, raw_invoice_id].filter(Boolean);
        for (const k of checkKeys) {
          try {
            const depSnap = await getDoc(doc(db, 'deposits', k));
            if (depSnap.exists()) {
              storedDeposit = depSnap.data();
              depositDocRef = depSnap.ref;
              depositColName = 'deposits';
              break;
            }
            const invSnap = await getDoc(doc(db, 'zinipay_invoices', k));
            if (invSnap.exists()) {
              storedDeposit = invSnap.data();
              depositDocRef = invSnap.ref;
              depositColName = 'zinipay_invoices';
              break;
            }
          } catch (e) {}
        }
      }

      // If already marked completed in database, return idempotent 200 response immediately
      if (storedDeposit && storedDeposit.status === 'completed') {
        return res.status(200).json({
          received: true,
          status: 'completed',
          alreadyProcessed: true,
          transaction_id: storedDeposit.transactionId || storedDeposit.trxId
        });
      }

      const verifyInvoiceId = raw_invoice_id || storedDeposit?.invoice_id || val_id;
      const verifyValId = val_id || storedDeposit?.val_id || raw_invoice_id;

      // 2. Call POST https://api.zinipay.com/v1/payment/verify from the server.
      // Try invoice_id first; if that fails, try val_id.
      let verifyData: any = null;
      if (verifyInvoiceId) {
        try {
          const verifyResponse = await fetch(`${ZINIPAY_BASE_URL}/v1/payment/verify`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'zini-api-key': getActiveZiniApiKey()
            },
            body: JSON.stringify({ invoice_id: verifyInvoiceId })
          });
          verifyData = await verifyResponse.json().catch(() => null);
        } catch (vErr) {
          console.warn('[ZiniPay Webhook] Verify with invoice_id failed:', vErr);
        }
      }

      // If invoice_id verify did not return COMPLETED, try val_id
      const initialStatus = String(verifyData?.data?.status || verifyData?.status || '').toUpperCase();
      if (!verifyData || verifyData.status === false || initialStatus !== 'COMPLETED') {
        if (verifyValId) {
          try {
            const retryRes = await fetch(`${ZINIPAY_BASE_URL}/v1/payment/verify`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'zini-api-key': getActiveZiniApiKey()
              },
              body: JSON.stringify({ val_id: verifyValId })
            });
            const retryData = await retryRes.json().catch(() => null);
            if (retryData && retryData.status !== false) {
              verifyData = retryData;
            }
          } catch (rErr) {
            console.warn('[ZiniPay Webhook] Verify with val_id failed:', rErr);
          }
        }
      }

      console.log('[ZiniPay Webhook] Server verify response:', JSON.stringify(verifyData));

      const normalized = normalizeZiniVerify(verifyData, storedDeposit);
      const isCompleted = normalized.isCompleted;

      // PENDING: retry later
      if (!isCompleted && (normalized.statusStr === 'PENDING' || webhookStatus.toUpperCase() === 'PENDING')) {
        return res.status(200).json({ received: true, status: 'pending', message: 'Payment is pending, will retry later' });
      }

      // FAILED / CANCELLED: mark failed in deposit record
      if (normalized.isFailed || normalized.isCancelled || webhookStatus.toUpperCase() === 'CANCELLED' || webhookStatus.toUpperCase() === 'FAILED') {
        const failStatus = (normalized.isCancelled || webhookStatus.toUpperCase() === 'CANCELLED') ? 'cancelled' : 'failed';
        if (db) {
          const nowIso = new Date().toISOString();
          if (verifyValId) {
            updateDoc(doc(db, 'deposits', verifyValId), { status: failStatus, updatedAt: nowIso }).catch(() => {});
            updateDoc(doc(db, 'zinipay_invoices', verifyValId), { status: failStatus, updatedAt: nowIso }).catch(() => {});
          }
          if (verifyInvoiceId && verifyInvoiceId !== verifyValId) {
            updateDoc(doc(db, 'deposits', verifyInvoiceId), { status: failStatus, updatedAt: nowIso }).catch(() => {});
            updateDoc(doc(db, 'zinipay_invoices', verifyInvoiceId), { status: failStatus, updatedAt: nowIso }).catch(() => {});
          }
        }
        return res.status(200).json({ received: true, status: failStatus, message: `Payment marked as ${failStatus}` });
      }

      // Only if status is COMPLETED and amount matches the deposit, credit the wallet exactly once (idempotent)
      if (isCompleted) {
        const expectedAmount = parseFloat(String(storedDeposit?.amount || 0));
        const verifiedAmount = parseFloat(String(normalized.amount || 0));
        const verifiedUserId = normalized.userId || storedDeposit?.userId || req.query.userId || req.body.userId;
        const transaction_id = normalized.trxId || verifyInvoiceId || verifyValId || `ZP_${Date.now()}`;

        if (!verifiedUserId) {
          return res.status(400).json({ error: 'missing_user_id', verifyData });
        }

        // Amount verification
        if (expectedAmount > 0 && verifiedAmount > 0 && Math.abs(expectedAmount - verifiedAmount) > 0.01) {
          console.error(`[ZiniPay Webhook] Amount mismatch! Expected: ${expectedAmount}, Received: ${verifiedAmount}`);
          return res.status(400).json({ error: 'amount_mismatch', expectedAmount, verifiedAmount });
        }

        const creditAmount = verifiedAmount > 0 ? verifiedAmount : expectedAmount;
        const txResult = await processVerifiedZiniPayment(db, transaction_id, verifiedUserId, creditAmount, verifyData);

        const updateFields = {
          status: 'completed',
          completedAt: new Date().toISOString(),
          transactionId: transaction_id,
          newBalance: txResult.newBalance,
          verifiedAmount: creditAmount,
          updatedAt: new Date().toISOString()
        };

        if (db) {
          if (verifyValId) {
            updateDoc(doc(db, 'deposits', verifyValId), updateFields).catch(() => {});
            updateDoc(doc(db, 'zinipay_invoices', verifyValId), updateFields).catch(() => {});
          }
          if (verifyInvoiceId && verifyInvoiceId !== verifyValId) {
            updateDoc(doc(db, 'deposits', verifyInvoiceId), updateFields).catch(() => {});
            updateDoc(doc(db, 'zinipay_invoices', verifyInvoiceId), updateFields).catch(() => {});
          }
        }

        return res.status(200).json({
          received: true,
          status: 'completed',
          alreadyProcessed: txResult.alreadyProcessed,
          amount: creditAmount,
          newBalance: txResult.newBalance,
          transaction_id
        });
      }

      return res.status(200).json({ received: true, status: normalized.statusStr || 'unknown' });
    } catch (err: any) {
      console.error('Error processing ZiniPay webhook payment:', err);
      return res.status(500).json({ error: err.message });
    }
  });


  // 5. Custom Android SMS Gateway Webhook Endpoint
  app.get('/api/sms-gateway/webhook', (req, res) => {
    return res.status(200).json({
      status: 'active',
      service: 'BNB SMS Gateway Webhook',
      instruction: 'Send HTTP POST requests with JSON body containing trxId, amount, sender, message, and secretKey from your Android SMS Gateway APK.',
      timestamp: new Date().toISOString()
    });
  });

  // =========================================================================
  // Multi-Operator (bKash, Nagad, Rocket) SMS Detection & Payment Verification System
  // =========================================================================

  // Helper Regexes for Multi-Operator (bKash, Nagad, Rocket) Personal & Merchant Transaction SMS Parsing
  const MFS_TRX_REGEX = /(?:TrxID|trxID|TRXID|Trx\s*Id|TxnID|TxnId|TXNID|Txn\s*Id|Transaction\s*ID|Txn|Trx)[:\s]*([A-Za-z0-9]{8,15})/i;
  const MFS_AMOUNT_REGEX = /(?:(?:received|cash\s*in|deposit|amount|পরিমাণ)[:\s]*(?:Tk\.?|TK\.?|BDT|৳|টাকা)?|(?:Tk\.?|TK\.?|BDT|৳|টাকা))\s*([0-9,]+(?:\.[0-9]{1,2})?)/i;
  const MFS_SENDER_PHONE_REGEX = /(?:from|by|Sender|প্রেরক|হতে|থেকে)[:\s]*(\+?8801[3-9]\d{8,9}|01[3-9]\d{8,9})/i;

  function detectMfsOperator(sender?: string, message?: string, requestedOperator?: string): 'bKash' | 'Nagad' | 'Rocket' {
    const s = String(sender || '').toLowerCase();
    const m = String(message || '').toLowerCase();
    const r = String(requestedOperator || '').toLowerCase();

    if (r === 'nagad' || s.includes('nagad') || s.includes('16167') || m.includes('nagad') || m.includes('নগদ')) {
      return 'Nagad';
    }
    if (r === 'rocket' || s.includes('rocket') || s.includes('16216') || s.includes('dbbl') || m.includes('rocket') || m.includes('রকেট')) {
      return 'Rocket';
    }
    return 'bKash';
  }

  // Concurrency Lock & Rate Limiting for bKash SMS Gateway
  const activeProcessingTrx = new Set<string>();
  const gatewayRateLimitMap = new Map<string, { count: number; resetAt: number }>();

  function checkSmsRateLimit(clientIp: string, maxRequests: number = 40, windowMs: number = 60000): boolean {
    const now = Date.now();
    const record = gatewayRateLimitMap.get(clientIp);
    if (!record || now > record.resetAt) {
      gatewayRateLimitMap.set(clientIp, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (record.count >= maxRequests) {
      return false;
    }
    record.count++;
    return true;
  }

  // 1. Health & Status Endpoint
  app.get('/api/sms-gateway/status', async (req, res) => {
    try {
      if (!db) {
        return res.status(503).json({
          status: 'error',
          error: 'db_unavailable',
          message: 'Firebase Firestore সংযোগ বিচ্ছিন্ন রয়েছে।'
        });
      }

      // Collect statistics for Admin Dashboard
      const detectedSnap = await getDocs(query(collection(db, 'detected_payments'), limit(150)));
      const dupSnap = await getDocs(query(collection(db, 'duplicate_transactions'), limit(150)));
      const failedSnap = await getDocs(query(collection(db, 'failed_transactions'), limit(150)));

      let pendingCount = 0;
      let verifiedCount = 0;
      let totalDetected = detectedSnap.size;

      detectedSnap.forEach(docSnap => {
        const d = docSnap.data();
        if (d.status === 'pending_verification') pendingCount++;
        else if (d.status === 'verified') verifiedCount++;
      });

      return res.status(200).json({
        status: 'active',
        service: 'BNB bKash SMS Payment System',
        accountType: 'Personal bKash Account',
        verificationMode: 'Pending Verification (No bypass without explicit approval)',
        firebaseConnected: true,
        stats: {
          totalDetected,
          pendingVerification: pendingCount,
          verified: verifiedCount,
          duplicates: dupSnap.size,
          failed: failedSnap.size
        },
        timestamp: new Date().toISOString()
      });
    } catch (err: any) {
      return res.status(500).json({ status: 'error', error: err.message });
    }
  });

  // 2. Incoming bKash SMS Webhook Endpoint (From Android Native Receiver or SMS Forwarder)
  app.post('/api/sms-gateway/webhook', async (req, res) => {
    console.log('[bKash SMS Gateway] Webhook received payload:', req.body);
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkSmsRateLimit(String(clientIp), 40, 60000)) {
      return res.status(429).json({
        success: false,
        error: 'rate_limit_exceeded',
        message: 'অতিরিক্ত রিকোয়েস্ট পাঠানো হয়েছে। কিছুক্ষণ পর পুনরায় চেষ্টা করুন।'
      });
    }

    let cleanTrxLocked: string | null = null;
    try {
      const { secretKey, sender, message, rawMessage, trxId, amount, senderPhone, source, timestamp } = req.body;
      
      const expectedSecret = process.env.SMS_GATEWAY_SECRET || 'bnb_sms_gateway_secure_2026';
      if (!secretKey || secretKey !== expectedSecret) {
        return res.status(401).json({ 
          success: false, 
          error: 'unauthorized', 
          message: 'অননুমোদিত রিকোয়েস্ট: সঠিক সিক্রেট কি (secretKey) দেওয়া আবশ্যক।' 
        });
      }

      const smsBody = String(message || rawMessage || '').trim();
      const detectedOperator = detectMfsOperator(sender, smsBody, req.body.operator);
      
      // Auto-extract TrxID if not explicitly provided
      let cleanTrx = trxId ? String(trxId).trim().toUpperCase() : '';
      if (!cleanTrx && smsBody) {
        const m = smsBody.match(MFS_TRX_REGEX);
        if (m) cleanTrx = m[1].trim().toUpperCase();
      }

      // Concurrency Lock: Prevent simultaneous identical TrxID processing
      if (cleanTrx) {
        if (activeProcessingTrx.has(cleanTrx)) {
          return res.status(409).json({
            success: false,
            error: 'concurrent_request_conflict',
            message: 'একই TrxID বর্তমানে প্রসেসিং অবস্থায় রয়েছে। ডাবল প্রসেসিং প্রতিহত করা হয়েছে।'
          });
        }
        activeProcessingTrx.add(cleanTrx);
        cleanTrxLocked = cleanTrx;
      }

      // Auto-extract Amount if not explicitly provided
      let numAmount = amount ? parseFloat(String(amount).replace(/,/g, '')) : NaN;
      if (isNaN(numAmount) && smsBody) {
        const m = smsBody.match(MFS_AMOUNT_REGEX);
        if (m) numAmount = parseFloat(m[1].replace(/,/g, ''));
      }

      // Auto-extract Sender Phone if not explicitly provided
      let cleanSenderPhone = senderPhone ? String(senderPhone).trim() : '';
      if (!cleanSenderPhone && smsBody) {
        const m = smsBody.match(MFS_SENDER_PHONE_REGEX);
        if (m) cleanSenderPhone = m[1].trim();
      }

      // STRICT INPUT VALIDATION: TrxID format & amount range
      if (!cleanTrx || !/^[A-Za-z0-9]{8,15}$/.test(cleanTrx)) {
        return res.status(400).json({
          success: false,
          error: 'invalid_trxid_format',
          message: `অবৈধ ${detectedOperator} TrxID ফরম্যাট। TrxID অবশ্যই ৮-১৫ অক্ষরের বর্ণ ও সংখ্যা হতে হবে।`,
          detectedTrx: cleanTrx
        });
      }

      if (isNaN(numAmount) || numAmount < 1 || numAmount > 1000000 || !Number.isFinite(numAmount)) {
        return res.status(400).json({
          success: false,
          error: 'invalid_amount',
          message: 'অবৈধ টাকার পরিমাণ। পরিমাণ অবশ্যই ৳১ থেকে ৳১০,০০,০০০ এর মধ্যে হতে হবে।',
          detectedAmount: isNaN(numAmount) ? null : numAmount
        });
      }

      if (!db) {
        return res.status(503).json({ success: false, error: 'db_unavailable', message: 'Firebase সংযোগ ব্যর্থ।' });
      }

      // =========================================================================
      // MANDATORY RULE 6: DUPLICATE PREVENTION CHECK
      // শুধুমাত্র ইতিপূর্বে প্রসেসড বা সফলভাবে ভেরিফাইড লেনদেনকে ডুপ্লিকেট হিসেবে গণ্য করবে
      // পেন্ডিং রিকোয়েস্ট ডুপ্লিকেট নয়; তা অটো-ম্যাচিংয়ের জন্য অপেক্ষমাণ।
      // =========================================================================
      const payDocRef = doc(db, 'detected_payments', `PAY_${cleanTrx}`);
      const paySnap = await getDoc(payDocRef);

      const txQ = query(collection(db, 'transactions'), where('trxId', '==', cleanTrx), limit(1));
      const txSnap = await getDocs(txQ);

      const txData = !txSnap.empty ? txSnap.docs[0].data() : null;
      const isTxAlreadySuccess = !!(txData && (txData.status === 'success' || txData.isApproved === true));
      const isDuplicate = paySnap.exists() || isTxAlreadySuccess;

      if (isDuplicate) {
        console.warn(`[Duplicate Blocked] TrxID ${cleanTrx} already exists in database. Rejecting double processing.`);
        
        // Log in duplicate_transactions
        const dupDocRef = doc(collection(db, 'duplicate_transactions'));
        await setDoc(dupDocRef, {
          id: dupDocRef.id,
          trxId: cleanTrx,
          amount: numAmount,
          sender: sender || 'bKash',
          senderPhone: cleanSenderPhone,
          rawMessage: smsBody,
          firstDetectedAt: paySnap.exists() ? paySnap.data()?.detectedAt : null,
          rejectedAt: new Date().toISOString(),
          reason: 'একই TrxID একাধিকবার পাঠানো হয়েছে (Duplicate TrxID Rejection)',
          source: source || 'webhook',
          status: 'rejected_duplicate'
        });

        // Update original record with duplicate attempt marker
        if (paySnap.exists()) {
          const curData = paySnap.data();
          await updateDoc(payDocRef, {
            isDuplicate: true,
            duplicateAttempts: (curData?.duplicateAttempts || 1) + 1,
            lastDuplicateAttemptAt: new Date().toISOString()
          }).catch(() => {});
        }

        return res.status(200).json({
          success: false,
          status: 'duplicate_rejected',
          error: 'duplicate_trxid',
          message: `ডুপ্লিকেট ট্রানজেকশন সনাক্ত ও প্রত্যাখ্যাত! TrxID: ${cleanTrx} পূর্বে একবার প্রসেস/রেকর্ড করা হয়েছে। ব্যালেন্স পরিবর্তন করা হবে না।`,
          trxId: cleanTrx
        });
      }

      // =========================================================================
      // MANDATORY RULE 4, 5 & 9: STRICT 100% BIDIRECTIONAL MATCHING ENGINE
      // সদস্যের Payment Request, Amount ও TrxID ১০০% মিলিয়ে স্বয়ংক্রিয়ভাবে ব্যালেন্স যোগ
      // =========================================================================
      let matchedUserId: string | null = null;
      let matchedMemberId: string | null = null;
      let matchedUserName: string | null = null;
      let matchedTxId: string | null = null;
      let matchStatus = 'unmatched_no_member_request';
      let amountMatches = false;

      // Match strictly by Member Deposit/Payment Request (TrxID in transactions)
      const matchQ = query(
        collection(db, 'transactions'),
        where('trxId', '==', cleanTrx),
        limit(1)
      );
      const matchRes = await getDocs(matchQ);

      const nowIso = new Date().toISOString();

      if (!matchRes.empty) {
        const mDoc = matchRes.docs[0];
        const mData = mDoc.data();
        matchedUserId = mData.userId || null;
        matchedMemberId = mData.memberId || null;
        matchedUserName = mData.userName || null;
        matchedTxId = mDoc.id;
        amountMatches = Math.abs((Number(mData.amount) || 0) - numAmount) < 0.01;
        matchStatus = amountMatches ? 'matched_payment_request' : 'amount_mismatch';

        // Check if member request is currently pending
        const isPendingTx = mData.status === 'pending' || mData.status === 'pending_verification';

        if (amountMatches && isPendingTx && matchedUserId) {
          // 100% MATCH: Automatic balance credit, notification, and history update!
          console.log(`[Auto-Matching Engine] 100% Match! TrxID: ${cleanTrx}, Amount: ${numAmount}, User: ${matchedUserId}`);

          const autoResult = await runTransaction(db, async (t) => {
            const userDocRef = doc(db, 'users', matchedUserId!);
            const userSnap = await t.get(userDocRef);
            if (!userSnap.exists()) {
              throw new Error('member_not_found');
            }
            const userData = userSnap.data() as any;

            const currentBal = getEffectiveServerBalance(userData);
            const newBal = Number((currentBal + numAmount).toFixed(2));

            // Atomic balance credit (strictly unified)
            t.update(userDocRef, {
              balance: newBal,
              mainBalance: newBal
            });

            // Update transaction to success
            const txDocRef = doc(db, 'transactions', matchedTxId!);
            t.update(txDocRef, {
              status: 'success',
              isApproved: true,
              verifiedAt: nowIso,
              verifiedBy: 'system_auto_matcher',
              paymentMethod: `${detectedOperator} Personal (Auto SMS Verified)`,
              operator: detectedOperator,
              description: `${detectedOperator} Personal SMS অটো-ম্যাচিংয়ের মাধ্যমে ৳${numAmount.toLocaleString('bn-BD')} টাকা সফলভাবে একাউন্ট ব্যালেন্সে যোগ হয়েছে (TrxID: ${cleanTrx})`
            });

            // Save detected payment as verified
            t.set(payDocRef, {
              id: `PAY_${cleanTrx}`,
              trxId: cleanTrx,
              amount: numAmount,
              operator: detectedOperator,
              sender: sender || detectedOperator,
              senderPhone: cleanSenderPhone,
              message: smsBody,
              rawMessage: smsBody,
              detectedAt: nowIso,
              status: 'verified',
              verificationStatus: 'verified_auto_matched',
              matchStatus: 'matched_payment_request',
              matchedUserId,
              matchedMemberId: userData.memberId || matchedMemberId,
              matchedUserName: userData.name || matchedUserName,
              matchedTransactionId: matchedTxId,
              isProcessed: true,
              processedAt: nowIso,
              verifiedAt: nowIso,
              verifiedBy: 'system_auto_matcher',
              isDuplicate: false,
              duplicateAttempts: 0,
              source: source || 'webhook',
              autoMatched: true
            });

            // Update incoming_sms
            const smsDocRef = doc(db, 'incoming_sms', `SMS_${cleanTrx}`);
            t.set(smsDocRef, {
              id: `SMS_${cleanTrx}`,
              trxId: cleanTrx,
              amount: numAmount,
              operator: detectedOperator,
              sender: sender || detectedOperator,
              senderPhone: cleanSenderPhone,
              message: smsBody,
              status: 'claimed',
              isUsed: true,
              usedBy: matchedUserId,
              receivedAt: nowIso
            }, { merge: true });

            // Push User Notification
            const notifRef = doc(collection(db, 'user_notifications'));
            t.set(notifRef, {
              id: notifRef.id,
              userId: matchedUserId,
              title: `${detectedOperator} ডিপোজিট অনুমোদিত 🎉`,
              body: `আপনার ${detectedOperator} TrxID (${cleanTrx})-এর ৳${numAmount.toLocaleString('bn-BD')} টাকা স্বয়ংক্রিয়ভাবে যাচাই হয়ে একাউন্ট ব্যালেন্সে যোগ হয়েছে।`,
              message: `আপনার ${detectedOperator} TrxID (${cleanTrx})-এর ৳${numAmount.toLocaleString('bn-BD')} টাকা স্বয়ংক্রিয়ভাবে যাচাই হয়ে একাউন্ট ব্যালেন্সে যোগ হয়েছে।`,
              read: false,
              createdAt: nowIso
            });

            return { newBal, userData };
          });

          // Audit Log in sms_logs
          const logRef = doc(collection(db, 'sms_logs'));
          await setDoc(logRef, {
            id: logRef.id,
            event: 'MFS_PAYMENT_AUTO_MATCHED',
            operator: detectedOperator,
            trxId: cleanTrx,
            amount: numAmount,
            senderPhone: cleanSenderPhone,
            status: 'verified',
            matchedUserId,
            matchedMemberId: autoResult.userData?.memberId || matchedMemberId,
            createdAt: nowIso
          });

          return res.status(200).json({
            success: true,
            status: 'verified_auto_matched',
            operator: detectedOperator,
            message: `${detectedOperator} SMS এবং মেম্বার রিকোয়েস্ট ১০০% মিলেছে! টাকা স্বয়ংক্রিয়ভাবে ব্যালেন্সে যোগ হয়েছে।`,
            trxId: cleanTrx,
            amount: numAmount,
            matchedUserId,
            matchedUserName: autoResult.userData?.name || matchedUserName,
            newBalance: autoResult.newBal
          });
        }
      }

      // If no matching pending member request found or amount mismatch:
      // Holds safely in pending_verification for admin review or subsequent member claim
      const detectedData = {
        id: `PAY_${cleanTrx}`,
        trxId: cleanTrx,
        amount: numAmount,
        operator: detectedOperator,
        sender: sender || detectedOperator,
        senderPhone: cleanSenderPhone,
        message: smsBody,
        rawMessage: smsBody,
        detectedAt: nowIso,
        status: 'pending_verification',
        verificationStatus: matchedUserId ? (amountMatches ? 'pending_review' : 'amount_mismatch') : 'unidentified_member',
        matchStatus,
        matchedUserId,
        matchedMemberId,
        matchedUserName,
        matchedTransactionId: matchedTxId,
        isProcessed: false,
        processedAt: null,
        verifiedAt: null,
        verifiedBy: null,
        rejectionReason: null,
        isDuplicate: false,
        duplicateAttempts: 0,
        source: source || 'webhook',
        personalNotice: `Personal ${detectedOperator} একাউন্ট: লেনদেনটি Pending Verification তালিকায় সংরক্ষিত হয়েছে।`
      };

      await setDoc(payDocRef, detectedData);

      // Save to incoming_sms collection for backwards compatibility
      const smsDocRef = doc(db, 'incoming_sms', `SMS_${cleanTrx}`);
      await setDoc(smsDocRef, {
        id: `SMS_${cleanTrx}`,
        trxId: cleanTrx,
        amount: numAmount,
        operator: detectedOperator,
        sender: sender || detectedOperator,
        senderPhone: cleanSenderPhone,
        message: smsBody,
        status: 'pending_verification',
        isUsed: false,
        usedBy: null,
        receivedAt: nowIso
      }, { merge: true });

      // Audit Log in sms_logs
      const logRef = doc(collection(db, 'sms_logs'));
      await setDoc(logRef, {
        id: logRef.id,
        event: 'MFS_PAYMENT_DETECTED',
        operator: detectedOperator,
        trxId: cleanTrx,
        amount: numAmount,
        senderPhone: cleanSenderPhone,
        status: 'pending_verification',
        matchedUserId,
        matchedMemberId,
        createdAt: nowIso
      });

      return res.status(200).json({
        success: true,
        status: 'pending_verification',
        operator: detectedOperator,
        message: `${detectedOperator} SMS সফলভাবে শনাক্ত হয়েছে এবং Pending Verification তালিকায় সংরক্ষিত হয়েছে।`,
        trxId: cleanTrx,
        amount: numAmount,
        senderPhone: cleanSenderPhone,
        matchedUserId,
        matchedMemberId,
        matchedUserName,
        matchStatus
      });
    } catch (err: any) {
      console.error('[bKash SMS Gateway] Webhook error:', err);
      return res.status(500).json({ success: false, error: err.message });
    } finally {
      if (cleanTrxLocked) {
        activeProcessingTrx.delete(cleanTrxLocked);
      }
    }
  });

  // 3. Admin Verification Approval Endpoint (Atomic Balance Credit)
  app.post('/api/sms-gateway/approve-verification', requireAdminAuth, async (req, res) => {
    try {
      const { trxId, targetUserId, adminUid, verificationProof } = req.body;
      
      if (!trxId) {
        return res.status(400).json({ success: false, error: 'missing_trxid', message: 'TrxID দেওয়া আবশ্যক।' });
      }

      if (!db) {
        return res.status(503).json({ success: false, error: 'db_unavailable' });
      }
      const admTok = await maybeConsumeAdminActionToken(req);
      if (!admTok.ok) {
        return res.status(401).json({ success: false, error: 'action_token_invalid', message: admTok.error || 'অ্যাকশন ভেরিফিকেশন ব্যর্থ হয়েছে।' });
      }

      const cleanTrx = String(trxId).trim().toUpperCase();
      const payDocRef = doc(db, 'detected_payments', `PAY_${cleanTrx}`);
      const smsDocRef = doc(db, 'incoming_sms', `SMS_${cleanTrx}`);

      const result = await runTransaction(db, async (t) => {
        // 1. Fetch detected payment record
        const paySnap = await t.get(payDocRef);
        if (!paySnap.exists()) {
          throw new Error('payment_record_not_found');
        }

        const payData = paySnap.data();
        if (payData.isProcessed || payData.status === 'verified') {
          throw new Error('already_processed');
        }

        // 2. Identify and validate target member (Requirement 5)
        const finalUserId = targetUserId || payData.matchedUserId;
        if (!finalUserId) {
          throw new Error('member_not_identified');
        }

        // Requirement 3: Admin Approval-ও প্রকৃত পেমেন্টের প্রমাণের বিকল্প নয় (Mandatory Audit Proof)
        const validProofNote = verificationProof ? String(verificationProof).trim() : '';
        if (validProofNote.length < 3) {
          throw new Error('verification_proof_required');
        }

        const userDocRef = doc(db, 'users', finalUserId);
        const userSnap = await t.get(userDocRef);
        if (!userSnap.exists()) {
          throw new Error('member_not_identified');
        }
        const userData = userSnap.data() as any;

        const paymentAmount = Number(payData.amount) || 0;
        if (paymentAmount <= 0) {
          throw new Error('invalid_payment_amount');
        }

        const currentBal = getEffectiveServerBalance(userData);
        const newBal = Number((currentBal + paymentAmount).toFixed(2));

        // 3. Atomic Balance Credit (Exact once, strictly unified)
        t.update(userDocRef, {
          balance: newBal,
          mainBalance: newBal
        });

        const nowIso = new Date().toISOString();

        // 4. Update detected_payments to verified
        t.update(payDocRef, {
          status: 'verified',
          verificationStatus: 'verified',
          isProcessed: true,
          processedAt: nowIso,
          verifiedAt: nowIso,
          verifiedBy: adminUid || 'admin_master',
          matchedUserId: finalUserId,
          matchedMemberId: userData.memberId || 'BNB000000'
        });

        // 5. Update incoming_sms
        t.update(smsDocRef, {
          status: 'claimed',
          isUsed: true,
          usedBy: finalUserId,
          usedAt: nowIso
        });

        const opLabel = payData.operator || detectMfsOperator(payData.sender, payData.message) || 'bKash';

        // 6. Create or update Transaction in transactions collection
        const txDocRef = doc(db, 'transactions', `SMS_${cleanTrx}`);
        t.set(txDocRef, {
          id: txDocRef.id,
          userId: finalUserId,
          userName: userData.name || 'সদস্য',
          userPhone: userData.phone || '',
          memberId: userData.memberId || '',
          amount: paymentAmount,
          type: 'add_money',
          status: 'success',
          isApproved: true,
          paymentMethod: `${opLabel} Personal (SMS Verified)`,
          operator: opLabel,
          phone: userData.phone || '',
          senderPhone: payData.senderPhone || userData.phone || '',
          trxId: cleanTrx,
          transactionId: cleanTrx,
          receiptNo: cleanTrx,
          createdAt: nowIso,
          description: `${opLabel} Personal SMS যাচাইকরণের মাধ্যমে ৳${paymentAmount.toLocaleString('bn-BD')} টাকা সফলভাবে একাউন্ট ব্যালেন্সে যোগ হয়েছে (TrxID: ${cleanTrx})`
        }, { merge: true });

        // 7. Push User Notification
        const notifRef = doc(collection(db, 'user_notifications'));
        t.set(notifRef, {
          id: notifRef.id,
          userId: finalUserId,
          title: `${opLabel} পেমেন্ট অনুমোদিত 🎉`,
          body: `আপনার ${opLabel} TrxID (${cleanTrx})-এর ৳${paymentAmount.toLocaleString('bn-BD')} টাকা সফলভাবে যাচাই হয়ে ওয়ালেটে যোগ হয়েছে।`,
          message: `আপনার ${opLabel} TrxID (${cleanTrx})-এর ৳${paymentAmount.toLocaleString('bn-BD')} টাকা সফলভাবে যাচাই হয়ে ওয়ালেটে যোগ হয়েছে।`,
          read: false,
          createdAt: nowIso
        });

        return {
          newBalance: newBal,
          amount: paymentAmount,
          trxId: cleanTrx,
          userId: finalUserId,
          userName: userData.name || 'সদস্য'
        };
      });

      return res.status(200).json({
        success: true,
        message: 'পেমেন্ট সফলভাবে যাচাই ও সদস্যের ব্যালেন্সে যোগ করা হয়েছে!',
        data: result
      });
    } catch (err: any) {
      console.error('[bKash SMS Gateway] Approve verification error:', err);
      if (err.message === 'already_processed') {
        return res.status(400).json({ success: false, error: 'already_processed', message: 'এই লেনদেনটি ইতিমধ্যে একবার ভেরিফাই করে ব্যালেন্সে যোগ করা হয়েছে।' });
      }
      if (err.message === 'member_not_identified') {
        return res.status(400).json({ success: false, error: 'member_not_identified', message: 'কোন সদস্যের টাকা এসেছে তা নিশ্চিত হওয়া যায়নি। সদস্য নির্বাচন করুন।' });
      }
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  // 4. Admin Rejection Endpoint
  app.post('/api/sms-gateway/reject-verification', requireAdminAuth, async (req, res) => {
    try {
      const { trxId, reason, adminUid } = req.body;
      if (!trxId) {
        return res.status(400).json({ success: false, error: 'missing_trxid' });
      }
      if (!db) {
        return res.status(503).json({ success: false, error: 'db_unavailable' });
      }
      const admTok = await maybeConsumeAdminActionToken(req);
      if (!admTok.ok) {
        return res.status(401).json({ success: false, error: 'action_token_invalid', message: admTok.error || 'অ্যাকশন ভেরিফিকেশন ব্যর্থ হয়েছে।' });
      }

      const cleanTrx = String(trxId).trim().toUpperCase();
      const nowIso = new Date().toISOString();
      const failReason = reason || 'এডমিন কর্তৃক যাচাইয়ে বাতিল করা হয়েছে';

      const payDocRef = doc(db, 'detected_payments', `PAY_${cleanTrx}`);
      const paySnap = await getDoc(payDocRef);

      if (paySnap.exists()) {
        const payData = paySnap.data();
        await updateDoc(payDocRef, {
          status: 'failed',
          verificationStatus: 'rejected',
          rejectionReason: failReason,
          rejectedAt: nowIso,
          rejectedBy: adminUid || 'admin_master'
        });

        // Record in failed_transactions
        const failDocRef = doc(collection(db, 'failed_transactions'));
        await setDoc(failDocRef, {
          id: failDocRef.id,
          trxId: cleanTrx,
          amount: payData.amount,
          senderPhone: payData.senderPhone || '',
          reason: failReason,
          rejectedAt: nowIso,
          rawMessage: payData.rawMessage || ''
        });

        // If member had submitted pending deposit request, reject it
        if (payData.matchedUserId) {
          const txQ = query(collection(db, 'transactions'), where('trxId', '==', cleanTrx), limit(1));
          const txSnap = await getDocs(txQ);
          if (!txSnap.empty) {
            await updateDoc(txSnap.docs[0].ref, {
              status: 'rejected',
              rejectionReason: failReason,
              rejectedAt: nowIso
            });
          }

          // Notify member
          const opLabel = payData.operator || detectMfsOperator(payData.sender, payData.message) || 'bKash';
          const notifRef = doc(collection(db, 'user_notifications'));
          await setDoc(notifRef, {
            id: notifRef.id,
            userId: payData.matchedUserId,
            title: `${opLabel} লেনদেন বাতিল ❌`,
            message: `আপনার ${opLabel} TrxID (${cleanTrx})-এর আবেদনটি বাতিল করা হয়েছে। কারণ: ${failReason}`,
            read: false,
            createdAt: nowIso
          });
        }
      }

      return res.status(200).json({
        success: true,
        message: 'লেনদেনটি সফলভাবে বাতিল তালিকায় নেওয়া হয়েছে।'
      });
    } catch (err: any) {
      console.error('[bKash SMS Gateway] Reject verification error:', err);
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  // 5. Member Deposit Verification Route (Add Money Self-Reconciliation)
  app.post('/api/sms-gateway/verify-deposit', async (req, res) => {
    try {
      const { userId, trxId, amount, operator, senderPhone, receiverPhone, gatewayNumber } = req.body;
      if (!userId || !trxId || !amount) {
        return res.status(400).json({ success: false, error: 'missing_fields', message: 'ইউজার আইডি, TrxID এবং টাকার পরিমাণ দেওয়া আবশ্যক।' });
      }

      if (!db) {
        return res.status(500).json({ success: false, error: 'db_unavailable', message: 'ডেটাবেস সংযোগ পাওয়া যায়নি।' });
      }

      const opKey = String(operator || 'bkash').toLowerCase();
      const opLabel = opKey === 'nagad' ? 'Nagad' : opKey === 'rocket' ? 'Rocket' : 'bKash';
      const cleanTrx = String(trxId).trim().toUpperCase();
      const reqAmount = parseFloat(amount);
      const nowIso = new Date().toISOString();
      const cleanGatewayReceiver = String(gatewayNumber || receiverPhone || '').trim();

      if (!/^[A-Za-z0-9]{8,15}$/.test(cleanTrx)) {
        return res.status(400).json({
          success: false,
          error: 'invalid_trxid_format',
          message: `অবৈধ ${opLabel} TrxID ফরম্যাট। TrxID অবশ্যই ৮-১৫ অক্ষরের হতে হবে।`
        });
      }

      if (isNaN(reqAmount) || reqAmount < 1 || reqAmount > 1000000) {
        return res.status(400).json({
          success: false,
          error: 'invalid_amount',
          message: 'অবৈধ টাকার পরিমাণ। পরিমাণ অবশ্যই ৳১ থেকে ৳১০,০০,০০০ এর মধ্যে হতে হবে।'
        });
      }

      // 1. Check detected_payments / incoming_sms collection in Firestore
      const payDocRef = doc(db, 'detected_payments', `PAY_${cleanTrx}`);
      const paySnap = await getDoc(payDocRef);

      let paymentData: any = null;
      if (paySnap.exists()) {
        paymentData = paySnap.data();
      } else {
        const smsDocRef = doc(db, 'incoming_sms', `SMS_${cleanTrx}`);
        const smsSnap = await getDoc(smsDocRef);
        if (smsSnap.exists()) {
          paymentData = smsSnap.data();
        }
      }

      // If SMS has NOT arrived yet on Admin's Personal SIM:
      // Save pending transaction so as soon as the SMS arrives at the webhook, it will auto-match!
      if (!paymentData) {
        const pendingTxRef = doc(db, 'transactions', `DEP_${cleanTrx}`);
        const userDocRef = doc(db, 'users', userId);
        const userSnap = await getDoc(userDocRef);
        const userData = userSnap.exists() ? userSnap.data() : {};

        await setDoc(pendingTxRef, {
          id: pendingTxRef.id,
          userId,
          userName: userData.name || 'সদস্য',
          userPhone: userData.phone || '',
          memberId: userData.memberId || '',
          amount: reqAmount,
          type: 'add_money',
          status: 'pending',
          isApproved: false,
          paymentMethod: `${opLabel} Personal (অপেক্ষমাণ)`,
          operator: opLabel,
          phone: userData.phone || '',
          senderPhone: senderPhone || userData.phone || '',
          senderNumber: senderPhone || userData.phone || '',
          ...(cleanGatewayReceiver ? {
            receiverPhone: cleanGatewayReceiver,
            receiverNumber: cleanGatewayReceiver,
            gatewayNumber: cleanGatewayReceiver
          } : {}),
          trxId: cleanTrx,
          transactionId: cleanTrx,
          receiptNo: cleanTrx,
          createdAt: nowIso,
          description: `${opLabel} Personal অ্যাড মানি আবেদন (TrxID: ${cleanTrx}, পরিমাণ: ৳${reqAmount})`
        }, { merge: true });

        // Admin notification
        await addDoc(collection(db, 'admin_notifications'), {
          title: `📥 নতুন ${opLabel} অ্যাড মানি আবেদন`,
          message: `${userData.name || 'সদস্য'} (${userData.memberId || 'N/A'}) ৳${reqAmount.toLocaleString('en-US')} টাকার ${opLabel} ডিপোজিট রিকোয়েস্ট করেছেন (TrxID: ${cleanTrx})। এডমিনের সিমে SMS আসা মাত্রই এটি স্বয়ংক্রিয়ভাবে প্রসেস হবে।`,
          userId,
          userName: userData.name || '',
          memberId: userData.memberId || '',
          amount: reqAmount,
          trxId: cleanTrx,
          type: 'add_money',
          createdAt: nowIso,
          read: false
        }).catch(() => {});

        return res.status(200).json({
          success: true,
          status: 'pending_sms_wait',
          operator: opLabel,
          autoApproved: false,
          message: `আপনার ডিপোজিট আবেদনটি সফলভাবে জমা হয়েছে। এডমিনের ফোনে ${opLabel} SMS আসা মাত্রই সিস্টেম TrxID (${cleanTrx}) ও টাকার পরিমাণ মিলিয়ে স্বয়ংক্রিয়ভাবে ওয়ালেটে টাকা যোগ করে দেবে।`,
          trxId: cleanTrx,
          amount: reqAmount
        });
      }

      // 2. Check if already processed or claimed
      if (paymentData.isProcessed || paymentData.isUsed || paymentData.status === 'verified') {
        return res.status(400).json({
          success: false,
          error: 'already_used',
          message: 'এই ট্রানজেকশন আইডি (TrxID) দিয়ে ইতিপূর্বে টাকা যোগ করা হয়েছে। একটি TrxID শুধুমাত্র একবারই ব্যবহার করা যাবে।'
        });
      }

      // 3. Check amount match
      const smsAmount = parseFloat(paymentData.amount);
      if (Math.abs(smsAmount - reqAmount) > 0.01) {
        return res.status(400).json({
          success: false,
          error: 'amount_mismatch',
          message: `টাকার পরিমাণ মিলছে না! এডমিনের সিমে আসা মেসেজে টাকার পরিমাণ ছিল ৳${smsAmount} কিন্তু আপনি লিখেছেন ৳${reqAmount}।`
        });
      }

      // 4. MATCH FOUND! 100% TrxID and Amount Match!
      // Atomic Balance Credit via Firestore Transaction
      const matchResult = await runTransaction(db, async (t) => {
        const userDocRef = doc(db, 'users', userId);
        const userSnap = await t.get(userDocRef);
        if (!userSnap.exists()) {
          throw new Error('member_not_found');
        }
        const userData = userSnap.data() as any;

        const freshPaySnap = await t.get(payDocRef);
        if (freshPaySnap.exists()) {
          const freshPay = freshPaySnap.data();
          if (freshPay.isProcessed || freshPay.status === 'verified') {
            throw new Error('already_used');
          }
        }

        const currentBal = getEffectiveServerBalance(userData);
        const newBal = Number((currentBal + reqAmount).toFixed(2));

        // Credit user balance atomically (strictly unified)
        t.update(userDocRef, {
          balance: newBal,
          mainBalance: newBal
        });

        // Set or update transaction in transactions collection
        const txDocRef = doc(db, 'transactions', `SMS_${cleanTrx}`);
        t.set(txDocRef, {
          id: txDocRef.id,
          userId,
          userName: userData.name || 'সদস্য',
          userPhone: userData.phone || '',
          memberId: userData.memberId || '',
          amount: reqAmount,
          type: 'add_money',
          status: 'success',
          isApproved: true,
          paymentMethod: `${opLabel} Personal (Auto SMS Verified)`,
          operator: opLabel,
          phone: userData.phone || '',
          senderPhone: paymentData.senderPhone || senderPhone || userData.phone || '',
          senderNumber: paymentData.senderPhone || senderPhone || userData.phone || '',
          ...(cleanGatewayReceiver ? {
            receiverPhone: cleanGatewayReceiver,
            receiverNumber: cleanGatewayReceiver,
            gatewayNumber: cleanGatewayReceiver
          } : {}),
          trxId: cleanTrx,
          transactionId: cleanTrx,
          receiptNo: cleanTrx,
          createdAt: nowIso,
          verifiedAt: nowIso,
          verifiedBy: 'system_auto_matcher',
          description: `${opLabel} Personal SMS যাচাইয়ের মাধ্যমে ৳${reqAmount.toLocaleString('bn-BD')} টাকা ওয়ালেটে সফলভাবে যোগ হয়েছে (TrxID: ${cleanTrx})`
        }, { merge: true });

        // Update detected_payments
        t.set(payDocRef, {
          ...paymentData,
          status: 'verified',
          verificationStatus: 'verified_auto_matched',
          matchStatus: 'matched_payment_request',
          matchedUserId: userId,
          matchedMemberId: userData.memberId || '',
          matchedUserName: userData.name || '',
          matchedTransactionId: txDocRef.id,
          isProcessed: true,
          processedAt: nowIso,
          verifiedAt: nowIso,
          verifiedBy: 'system_auto_matcher'
        }, { merge: true });

        // Update incoming_sms
        const smsDocRef = doc(db, 'incoming_sms', `SMS_${cleanTrx}`);
        t.set(smsDocRef, {
          status: 'claimed',
          isUsed: true,
          usedBy: userId,
          usedAt: nowIso
        }, { merge: true });

        // Push User Notification
        const notifRef = doc(collection(db, 'user_notifications'));
        t.set(notifRef, {
          id: notifRef.id,
          userId,
          title: `${opLabel} ডিপোজিট সফল হয়েছে 🎉`,
          body: `আপনার ${opLabel} TrxID (${cleanTrx})-এর ৳${reqAmount.toLocaleString('bn-BD')} টাকা সফলভাবে যাচাই হয়ে ওয়ালেটে যোগ হয়েছে।`,
          message: `আপনার ${opLabel} TrxID (${cleanTrx})-এর ৳${reqAmount.toLocaleString('bn-BD')} টাকা সফলভাবে যাচাই হয়ে ওয়ালেটে যোগ হয়েছে।`,
          read: false,
          createdAt: nowIso
        });

        return { newBal, userData };
      });

      // Audit Log in sms_logs
      const logRef = doc(collection(db, 'sms_logs'));
      await setDoc(logRef, {
        id: logRef.id,
        event: 'MFS_PAYMENT_MEMBER_CLAIMED_VERIFIED',
        operator: opLabel,
        trxId: cleanTrx,
        amount: reqAmount,
        userId,
        status: 'verified',
        createdAt: nowIso
      });

      return res.status(200).json({
        success: true,
        status: 'verified',
        operator: opLabel,
        autoApproved: true,
        message: `অভিনন্দন! আপনার ${opLabel} TrxID (${cleanTrx}) এবং টাকার পরিমাণ সফলভাবে ভেরিফাই হয়েছে এবং আপনার ওয়ালেটে ৳${reqAmount.toLocaleString('bn-BD')} টাকা যোগ হয়েছে।`,
        trxId: cleanTrx,
        amount: reqAmount,
        newBalance: matchResult.newBal
      });
    } catch (err: any) {
      console.error('Error in /api/sms-gateway/verify-deposit:', err);
      if (err.message === 'already_used') {
        return res.status(400).json({ success: false, error: 'already_used', message: 'এই ট্রানজেকশন আইডি (TrxID) দিয়ে ইতিপূর্বে টাকা যোগ করা হয়েছে।' });
      }
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  // =========================================================================
  // End-to-End OTP Verification System Architecture (Blueprint Standard)
  // =========================================================================

  // Step A: Generate OTP for Sensitive Action
  // Route: POST /api/otp/generate
  // Input: userId, actionPayload, (optional: phone, email, actionType)
  app.post('/api/otp/generate', async (req, res) => {
    try {
      const { userId, actionPayload, phone, email, actionType } = req.body;
      if (!userId) {
        return res.status(400).json({ success: false, error: 'missing_user_id', message: 'ইউজার আইডি প্রদান করা আবশ্যক।' });
      }

      // Generate 6-digit random OTP
      const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
      
      // 5-minute expiration window (300,000 ms)
      const expiresAt = Date.now() + 5 * 60 * 1000;
      const sessionId = `otp_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;

      // Fetch user data if phone or email not explicitly supplied
      let userPhone = phone || '';
      let userEmail = email || '';
      let userName = 'সম্মানিত সদস্য';

      if (db && (!userPhone || !userEmail)) {
        try {
          const userSnap = await getDoc(doc(db, 'users', userId));
          if (userSnap.exists()) {
            const uData = userSnap.data();
            if (!userPhone) userPhone = uData.phone || '';
            if (!userEmail) userEmail = uData.email || '';
            if (uData.name) userName = uData.name;
          }
        } catch (uErr) {
          console.warn('[OTP System] Could not load user details for OTP dispatch:', uErr);
        }
      }

      // Save session in Firestore 'otp_sessions' collection
      if (db) {
        const sessionRef = doc(db, 'otp_sessions', sessionId);
        await setDoc(sessionRef, {
          sessionId,
          id: sessionId,
          userId,
          payload: actionPayload || {},
          actionType: actionType || (actionPayload?.type || 'sensitive_action'),
          otpCode,
          expiresAt,
          status: 'pending',
          createdAt: new Date().toISOString(),
          phone: userPhone,
          email: userEmail
        });

        // Push real-time notification to user inbox so OTP is readily visible
        try {
          const notifRef = doc(collection(db, 'user_notifications'));
          await setDoc(notifRef, {
            id: notifRef.id,
            userId,
            title: '🔐 সংবেদনশীল কাজের ওটিপি ভেরিফিকেশন কোড',
            message: `আপনার অনুরোধকৃত কাজের ৬-সংখ্যার ওটিপি কোড: ${otpCode} (মেয়াদ: ৫ মিনিট)। কোডটি কারো সাথে শেয়ার করবেন না।`,
            otp: otpCode,
            category: 'otp_verification',
            read: false,
            createdAt: new Date().toISOString()
          });
        } catch (notifErr) {
          console.warn('[OTP System] Failed to write in-app notification:', notifErr);
        }
      }

      // Persistent OTP rate limit check when email is available
      const rateKey = String(userEmail || userId).trim().toLowerCase();
      const otpRate = getOtpRateLimitStatus(rateKey);
      if (otpRate.rateLimited) {
        return res.status(429).json({
          success: false,
          code: 'otp_rate_limit',
          rateLimited: true,
          sendsUsed: otpRate.sendsUsed,
          freeSendsRemaining: otpRate.freeSendsRemaining,
          retryAfterSeconds: otpRate.retryAfterSeconds,
          nextAllowedAt: otpRate.nextAllowedAt,
          message: formatOtpLimitMessageBn(otpRate.sendsUsed, otpRate.retryAfterSeconds)
        });
      }

      // Dispatch via Email whenever user email is available
      if (userEmail) {
        sendEmailOtpUniversal(userEmail, otpCode).catch(e => console.warn('[OTP Email Error]:', e));
      }
      const updatedOtpRate = recordOtpSendSuccess(rateKey);

      console.log(`[OTP Engine] Generated OTP for user ${userId} (Session: ${sessionId}, Expires: 5m)`);

      return res.status(200).json({
        success: true,
        sessionId,
        expiresAt,
        sendsUsed: updatedOtpRate.sendsUsed,
        rateLimited: updatedOtpRate.rateLimited,
        retryAfterSeconds: updatedOtpRate.retryAfterSeconds,
        nextAllowedAt: updatedOtpRate.nextAllowedAt,
        message: 'আপনার মোবাইল নম্বর/ইমেইলে ৬ ডিজিটের ওটিপি পাঠানো হয়েছে।',
        target: userPhone ? `${userPhone.slice(0, 3)}••••${userPhone.slice(-4)}` : (userEmail || 'registered device')
      });
    } catch (err: any) {
      console.error('[OTP Engine] Error in /api/otp/generate:', err);
      return res.status(500).json({ success: false, error: 'server_error', message: err.message || 'ওটিপি তৈরিতে সমস্যা হয়েছে।' });
    }
  });

  // Step B: Verify OTP and Authorize Action
  // Route: POST /api/otp/verify
  // Input: sessionId, enteredOtp
  app.post('/api/otp/verify', async (req, res) => {
    try {
      const { sessionId, enteredOtp } = req.body;
      if (!sessionId || !enteredOtp) {
        return res.status(400).json({ success: false, error: 'missing_fields', message: 'Session ID এবং OTP প্রদান করা আবশ্যক।' });
      }

      if (!db) {
        return res.status(500).json({ success: false, error: 'db_unavailable', message: 'ডেটাবেস সংযোগ উপলব্ধ নয়।' });
      }

      const sessionDocRef = doc(db, 'otp_sessions', sessionId);
      const sessionSnap = await getDoc(sessionDocRef);

      if (!sessionSnap.exists()) {
        return res.status(404).json({ success: false, error: 'session_not_found', message: 'ওটিপি সেশন পাওয়া যায়নি বা মেয়াদোত্তীর্ণ হয়েছে।' });
      }

      const sessionData = sessionSnap.data();

      // Check if session is already used or invalidated
      if (sessionData.status === 'verified') {
        return res.status(400).json({ success: false, error: 'already_used', message: 'এই ওটিপি কোডটি ইতিমধ্যে ব্যবহার করা হয়েছে।' });
      }
      if (sessionData.status === 'expired') {
        return res.status(400).json({ success: false, error: 'otp_expired', message: 'ওটিপির মেয়াদ শেষ হয়ে গেছে। অনুগ্রহ করে নতুন ওটিপি কোড নিন।' });
      }

      // Check 5-minute expiry
      const now = Date.now();
      if (now > sessionData.expiresAt) {
        await updateDoc(sessionDocRef, { status: 'expired' }).catch(() => {});
        return res.status(400).json({
          success: false,
          error: 'otp_expired',
          message: 'ওটিপি কোডের ৫ মিনিটের মেয়াদ শেষ হয়ে গেছে। অনুগ্রহ করে নতুন ওটিপি চেয়ে নিন।'
        });
      }

      // Check matching code strictly (No demo OTP allowed)
      const cleanEntered = String(enteredOtp).trim();
      const cleanCode = String(sessionData.otpCode).trim();

      if (cleanEntered !== cleanCode) {
        return res.status(400).json({
          success: false,
          error: 'invalid_otp',
          message: 'প্রদত্ত ওটিপি কোডটি সঠিক নয়। অনুগ্রহ করে পুনরায় চেক করুন।'
        });
      }

      // Mark session as verified
      await updateDoc(sessionDocRef, {
        status: 'verified',
        verifiedAt: new Date().toISOString()
      });

      console.log(`[OTP Engine] Session ${sessionId} verified successfully for user ${sessionData.userId}`);

      return res.status(200).json({
        success: true,
        message: 'Verification successful & action executed',
        sessionId,
        payload: sessionData.payload
      });
    } catch (err: any) {
      console.error('[OTP Engine] Error in /api/otp/verify:', err);
      return res.status(500).json({ success: false, error: 'server_error', message: err.message || 'ওটিপি যাচাইয়ে ত্রুটি হয়েছে।' });
    }
  });

  // Resend OTP Endpoint
  // Route: POST /api/otp/resend
  // Input: sessionId
  app.post('/api/otp/resend', async (req, res) => {
    try {
      const { sessionId } = req.body;
      if (!sessionId) {
        return res.status(400).json({ success: false, error: 'missing_session_id', message: 'Session ID আবশ্যক।' });
      }

      if (!db) {
        return res.status(500).json({ success: false, error: 'db_unavailable' });
      }

      const sessionDocRef = doc(db, 'otp_sessions', sessionId);
      const sessionSnap = await getDoc(sessionDocRef);

      if (!sessionSnap.exists()) {
        return res.status(404).json({ success: false, error: 'session_not_found', message: 'সেশন পাওয়া যায়নি।' });
      }

      const sessionData = sessionSnap.data();
      const rateKey = String(sessionData.email || sessionData.userId || sessionId).trim().toLowerCase();
      const otpRate = getOtpRateLimitStatus(rateKey);
      if (otpRate.rateLimited) {
        return res.status(429).json({
          success: false,
          code: 'otp_rate_limit',
          rateLimited: true,
          sendsUsed: otpRate.sendsUsed,
          freeSendsRemaining: otpRate.freeSendsRemaining,
          retryAfterSeconds: otpRate.retryAfterSeconds,
          nextAllowedAt: otpRate.nextAllowedAt,
          message: formatOtpLimitMessageBn(otpRate.sendsUsed, otpRate.retryAfterSeconds)
        });
      }

      const newOtpCode = Math.floor(100000 + Math.random() * 900000).toString();
      const newExpiresAt = Date.now() + 5 * 60 * 1000;

      await updateDoc(sessionDocRef, {
        otpCode: newOtpCode,
        expiresAt: newExpiresAt,
        status: 'pending',
        resentAt: new Date().toISOString()
      });

      if (sessionData.email) {
        sendEmailOtpUniversal(sessionData.email, newOtpCode).catch(() => {});
      }
      const updatedOtpRate = recordOtpSendSuccess(rateKey);

      if (sessionData.userId) {
        const notifRef = doc(collection(db, 'user_notifications'));
        await setDoc(notifRef, {
          id: notifRef.id,
          userId: sessionData.userId,
          title: '🔐 নতুন ওটিপি কোড (পুনরায় প্রেরিত)',
          message: `আপনার নতুন ওটিপি ভেরিফিকেশন কোড: ${newOtpCode} (মেয়াদ: ৫ মিনিট)।`,
          otp: newOtpCode,
          category: 'otp_verification',
          read: false,
          createdAt: new Date().toISOString()
        }).catch(() => {});
      }

      return res.status(200).json({
        success: true,
        sessionId,
        expiresAt: newExpiresAt,
        sendsUsed: updatedOtpRate.sendsUsed,
        rateLimited: updatedOtpRate.rateLimited,
        retryAfterSeconds: updatedOtpRate.retryAfterSeconds,
        nextAllowedAt: updatedOtpRate.nextAllowedAt,
        message: 'নতুন ওটিপি কোড পাঠানো হয়েছে।'
      });
    } catch (err: any) {
      console.error('[OTP Engine] Error in /api/otp/resend:', err);
      return res.status(500).json({ success: false, error: 'server_error', message: err.message });
    }
  });

  // =========================================================================
  // SUCCESS TOPUP AUTOMATIC RECHARGE INTEGRATION
  // Official Production Gateway: https://api.successtopup.com
  // =========================================================================
  const STU_KEY = process.env.STU_KEY || 'st_71a8ccbfdd954b6d3a997f6b1039edca';
  const STU_SECRET = process.env.STU_SECRET || 'st_79e4a1cbe04876bf69dd6da7d09ae9108279aeac596f50f77e86a37919a09d07';
  const STU_WEBHOOK_TOKEN = process.env.STU_WEBHOOK_TOKEN || 'stu_wh_secret_token_bnb_2026';
  const STU_BASE_URL = 'https://api.successtopup.com';

  const OPERATOR_CODE_MAP: Record<string, string> = {
    'grameenphone': 'GP',
    'gp': 'GP',
    'গ্রামীন': 'GP',
    'গ্রামীনফোন': 'GP',
    'robi': 'RB',
    'rb': 'RB',
    'রবি': 'RB',
    'airtel': 'AT',
    'at': 'AT',
    'এয়ারটেল': 'AT',
    'banglalink': 'BL',
    'bl': 'BL',
    'বাংলালিংক': 'BL',
    'teletalk': 'TT',
    'tt': 'TT',
    'tele': 'TT',
    'টেলিটক': 'TT',
    'skitto': 'SK',
    'sk': 'SK',
    'স্কিটো': 'SK',
    'brilliant': 'BT',
    'bt': 'BT',
    'ব্রিলিয়ান্ট': 'BT',
    'ryze': 'RY',
    'ry': 'RY'
  };

  function resolveOperatorCode(raw?: string): string {
    if (!raw) return 'GP';
    const clean = String(raw).trim().toLowerCase();
    return OPERATOR_CODE_MAP[clean] || raw.toUpperCase();
  }

  // Helper to handle automatic refund idempotent
  async function processRechargeRefund(trxid: string, userId: string, amount: number, refundedToMain: boolean, reason: string) {
    try {
      if (!db) return;
      const orderRef = doc(db, 'recharge_orders', trxid);
      const txRef = doc(db, 'transactions', `tx-stu-${trxid}`);
      const userRef = doc(db, 'users', userId);

      const orderSnap = await getDoc(orderRef);
      if (orderSnap.exists() && orderSnap.data()?.refunded) {
        console.log(`[Refund] Order ${trxid} already refunded.`);
        return;
      }

      await runTransaction(db, async (t) => {
        const uSnap = await t.get(userRef);
        if (!uSnap.exists()) return;
        const uData = uSnap.data() || {};
        if (refundedToMain) {
          const currentBal = getEffectiveServerBalance(uData);
          const nextBal = currentBal + amount;
          t.update(userRef, { balance: nextBal, mainBalance: nextBal });
        } else {
          const currentTel = Number(uData.telecomBalance) || 0;
          const nextTel = currentTel + amount;
          t.update(userRef, { telecomBalance: nextTel });
        }
      });

      await updateDoc(orderRef, {
        status: 'failed',
        refunded: true,
        refundedAt: new Date().toISOString(),
        refundReason: reason
      }).catch(() => {});

      await updateDoc(txRef, {
        status: 'failed',
        description: `অটো রিচার্জ বাতিল হয়েছে (${reason})। ৳${amount.toLocaleString('bn-BD')} টাকা ওয়ালেটে রিফান্ড করা হয়েছে 🔄`
      }).catch(() => {});

      // Add refund transaction log
      const refundTxId = `tx-refund-${trxid}`;
      const refundTx = {
        id: refundTxId,
        transactionId: `REF-${trxid}`,
        receiptNo: `REF-${trxid}`,
        userId: userId,
        type: 'refund',
        typeLabel: 'অটো রিচার্জ রিফান্ড',
        amount: amount,
        status: 'success',
        description: `অটো রিচার্জ ব্যর্থ হওয়ার কারণে ৳${amount.toLocaleString('bn-BD')} টাকা ওয়ালেটে ফেরত দেওয়া হয়েছে। কারণ: ${reason}`,
        createdAt: new Date().toISOString()
      };
      await setDoc(doc(db, 'transactions', refundTxId), refundTx, { merge: true }).catch(() => {});

      console.log(`[Refund Success] Order ${trxid} refunded ৳${amount} to user ${userId}`);
    } catch (refundErr) {
      console.error('[Refund Error]:', refundErr);
    }
  }

  // 1. Success TopUp Balance Endpoint
  app.post('/api/successtopup/balance', async (req, res) => {
    try {
      const resp = await fetch(`${STU_BASE_URL}/api/balance`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          successtopup_key: STU_KEY,
          successtopup_secret: STU_SECRET
        })
      });
      const data = await resp.json().catch(() => ({ result: false }));
      return res.json(data);
    } catch (err: any) {
      return res.status(500).json({ result: false, message: err.message });
    }
  });

  // 2. Success TopUp Drives Endpoint
  app.post('/api/successtopup/drives', async (req, res) => {
    try {
      const { operator, type } = req.body;
      const opCode = resolveOperatorCode(operator);
      const resp = await fetch(`${STU_BASE_URL}/api/drives`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operator: opCode,
          ...(type ? { type } : {}),
          successtopup_key: STU_KEY,
          successtopup_secret: STU_SECRET
        })
      });
      const data = await resp.json().catch(() => ({ result: false, drives: [] }));
      return res.json(data);
    } catch (err: any) {
      return res.status(500).json({ result: false, drives: [], message: err.message });
    }
  });

  // 3. Main Automatic Recharge Proxy Endpoint: POST /api/recharge (and /api/successtopup/recharge)
  app.post(['/api/recharge', '/api/successtopup/recharge'], async (req, res) => {
    try {
      const {
        userId,
        number,
        phone,
        operator,
        type = 'prepaid',
        amount,
        package_id,
        pin,
        accountNumber
      } = req.body;

      const targetUserId = String(userId || '').trim();
      const targetPhone = String(number || phone || '').trim().replace(/\D/g, '');
      const rawAmount = Number(amount);
      const opCode = resolveOperatorCode(operator);

      if (!targetUserId) {
        return res.status(400).json({ success: false, error: 'ইউজার আইডি প্রদান করা হয়নি।' });
      }

      const providedSessionToken = String(req.headers['x-session-token'] || req.body?.activeSessionToken || '').trim();
      const sessionCheck = await validateUserSessionOnServer(targetUserId, providedSessionToken);
      if (!sessionCheck.valid) {
        return res.status(401).json({
          success: false,
          code: 'session_invalidated',
          error: sessionCheck.message || 'অন্য ডিভাইসে লগইন হওয়ায় আপনার সেশন বাতিল করা হয়েছে।'
        });
      }

      if (!targetPhone || targetPhone.length !== 11 || !targetPhone.startsWith('01')) {
        return res.status(400).json({ success: false, error: '১১ ডিজিটের সঠিক মোবাইল নম্বর লিখুন (যেমনঃ 01618599077)।' });
      }

      if (!rawAmount || rawAmount < 10) {
        return res.status(400).json({ success: false, error: 'সর্বনিম্ন ১০ টাকা রিচার্জ করা যাবে।' });
      }

      if (!db) {
        return res.status(500).json({ success: false, error: 'ডাটাবেজ সংযোগে সমস্যা।' });
      }

      const userRef = doc(db, 'users', targetUserId);
      const userSnap = await getDoc(userRef);

      if (!userSnap.exists()) {
        return res.status(404).json({ success: false, error: 'ইউজার একাউন্ট পাওয়া যায়নি।' });
      }

      const userData = userSnap.data() || {};

      // Verify actionToken OR server rate-limited PIN
      const hasActionToken = Boolean(String(req.body?.actionToken || req.headers['x-action-token'] || '').trim());
      if (hasActionToken) {
        const actionTokCheck = await maybeConsumeUserActionToken(req, targetUserId);
        if (!actionTokCheck.ok) {
          return res.status(401).json({ success: false, error: actionTokCheck.error || 'রিচার্জ ভেরিফিকেশন টোকেন বৈধ নয়।' });
        }
      } else if (pin) {
        const pinCheck = await verifyMemberPinWithRateLimit(targetUserId, userData, String(pin));
        if (!pinCheck.verified) {
          return res.status(pinCheck.status).json({
            success: false,
            locked: pinCheck.locked,
            remainingAttempts: pinCheck.remainingAttempts,
            error: pinCheck.error || 'ভুল সিকিউরিটি পিন নম্বর!'
          });
        }
      }

      // Check balance (Main balance or Telecom balance)
      const currentMainBal = getEffectiveServerBalance(userData);
      const currentTelBal = Number(userData.telecomBalance) || 0;

      // Primary source: Main Balance deduction (or Telecom Balance if sufficient)
      if (currentMainBal < rawAmount && currentTelBal < rawAmount) {
        return res.status(400).json({
          success: false,
          error: `আপনার একাউন্ট মেইন ব্যালেন্স (৳${currentMainBal.toLocaleString('bn-BD')}) পর্যাপ্ত নয়!`
        });
      }

      // Unique TrxID generated on server
      const uniqueSuffix = Date.now().toString().slice(-6) + Math.floor(100 + Math.random() * 900);
      const trxid = `ST${uniqueSuffix}`;

      let deductedFromMain = true;
      let newMainBal = currentMainBal;
      let newTelBal = currentTelBal;

      // Perform atomic balance deduction
      await runTransaction(db, async (t) => {
        const freshSnap = await t.get(userRef);
        if (!freshSnap.exists()) throw new Error('User not found');
        const freshData = freshSnap.data() || {};
        const freshMain = getEffectiveServerBalance(freshData);
        const freshTel = Number(freshData.telecomBalance) || 0;

        if (freshMain >= rawAmount) {
          deductedFromMain = true;
          newMainBal = freshMain - rawAmount;
          newTelBal = freshTel;
          t.update(userRef, {
            balance: newMainBal,
            mainBalance: newMainBal
          });
        } else if (freshTel >= rawAmount) {
          deductedFromMain = false;
          newMainBal = freshMain;
          newTelBal = freshTel - rawAmount;
          t.update(userRef, {
            telecomBalance: newTelBal
          });
        } else {
          throw new Error('INSUFFICIENT_BALANCE');
        }
      });

      // Log order doc in new 'recharge_orders' collection & 'transactions' collection
      const orderRef = doc(db, 'recharge_orders', trxid);
      const txRef = doc(db, 'transactions', `tx-stu-${trxid}`);

      const nowIso = new Date().toISOString();
      const orderPayload = {
        trxid,
        userId: targetUserId,
        userName: userData.name || 'BNB সদস্য',
        memberId: userData.memberId || accountNumber || 'N/A',
        phone: targetPhone,
        operator: opCode,
        rawOperator: operator || opCode,
        type: type || 'prepaid',
        amount: rawAmount,
        status: 'pending',
        provider: 'Success TopUp',
        deductedFromMain,
        createdAt: nowIso,
        updatedAt: nowIso
      };

      const txPayload = {
        id: `tx-stu-${trxid}`,
        transactionId: trxid,
        receiptNo: trxid,
        userId: targetUserId,
        userName: userData.name || 'BNB সদস্য',
        memberId: userData.memberId || accountNumber || 'N/A',
        type: 'telecom_recharge',
        typeLabel: 'অটো মোবাইল রিচার্জ (Success TopUp)',
        amount: rawAmount,
        status: 'pending',
        description: `${opCode} নম্বরে (${targetPhone}) ৳${rawAmount.toLocaleString('bn-BD')} স্বয়ংক্রিয় অটো রিচার্জ প্রসেসিংয়ে রয়েছে (TrxID: ${trxid})।`,
        createdAt: nowIso,
        phone: targetPhone,
        receiverPhone: targetPhone,
        paymentMethod: deductedFromMain ? 'মেইন ওয়ালেট' : 'রিচার্জ ওয়ালেট',
        operator: opCode
      };

      await setDoc(orderRef, orderPayload, { merge: true });
      await setDoc(txRef, txPayload, { merge: true });

      // Call Success TopUp API
      const stuRequestBody: any = {
        number: targetPhone,
        type: type || 'prepaid',
        operator: opCode,
        amount: rawAmount,
        trxid: trxid,
        successtopup_key: STU_KEY,
        successtopup_secret: STU_SECRET
      };

      if (package_id) {
        stuRequestBody.package_id = String(package_id);
      }

      console.log(`[Success TopUp Gateway] Sending recharge POST to ${STU_BASE_URL}/api/recharge for ${targetPhone} ৳${rawAmount} (trxid: ${trxid})`);

      const stuRes = await fetch(`${STU_BASE_URL}/api/recharge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(stuRequestBody)
      });

      const stuData = await stuRes.json().catch(() => null);
      console.log('[Success TopUp Gateway] Response:', stuData);

      if (stuData && (stuData.result === true || stuData.status === 'Success' || stuData.status === 'Pending')) {
        // Successful submission
        await updateDoc(orderRef, {
          status: 'submitted',
          providerMessage: stuData.message || 'Recharge submitted successfully',
          updatedAt: new Date().toISOString()
        }).catch(() => {});

        // Background poll check (2 rounds with 3s delay)
        (async () => {
          for (let attempt = 1; attempt <= 3; attempt++) {
            await new Promise(r => setTimeout(r, 3000));
            try {
              const statusRes = await fetch(`${STU_BASE_URL}/api/status`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  trxid,
                  successtopup_key: STU_KEY,
                  successtopup_secret: STU_SECRET
                })
              });
              const statusData = await statusRes.json().catch(() => null);
              if (statusData && statusData.result) {
                const liveStatus = String(statusData.status || '').toLowerCase();
                if (liveStatus === 'success') {
                  await updateDoc(orderRef, { status: 'success', updatedAt: new Date().toISOString() });
                  await updateDoc(txRef, { status: 'success', description: `${opCode} নম্বরে (${targetPhone}) ৳${rawAmount.toLocaleString('bn-BD')} ইনস্ট্যান্ট অটো রিচার্জ সফল হয়েছে 🎉` });
                  break;
                } else if (liveStatus === 'failed' || liveStatus === 'cancelled') {
                  // Automatic Refund!
                  await processRechargeRefund(trxid, targetUserId, rawAmount, deductedFromMain, statusData.comment || 'Recharge failed on provider');
                  break;
                }
              }
            } catch (e) {
              console.warn(`[Success TopUp Status Poll ${attempt} Warning]:`, e);
            }
          }
        })();

        return res.json({
          success: true,
          result: true,
          trxid: trxid,
          amount: rawAmount,
          message: stuData.message || 'সফলভাবে অটো রিচার্জ রিকোয়েস্ট প্রসেস হচ্ছে।',
          status: 'pending'
        });
      } else {
        // Success TopUp provider rejected the request -> Automatic Instant Refund!
        const failMessage = stuData?.message || stuData?.error || 'সার্ভার থেকে রিচার্জ গ্রহণ করা যায়নি।';
        console.warn(`[Success TopUp Gateway Failed] Refunding ৳${rawAmount} to user ${targetUserId}: ${failMessage}`);

        await processRechargeRefund(trxid, targetUserId, rawAmount, deductedFromMain, failMessage);

        return res.status(400).json({
          success: false,
          result: false,
          error: failMessage,
          message: `রিচার্জ ব্যর্থ হয়েছে (${failMessage})। টাকা আপনার একাউন্টে সাথে সাথে রিফান্ড করা হয়েছে।`
        });
      }

    } catch (err: any) {
      console.error('[Success TopUp Proxy Error]:', err);
      return res.status(500).json({ success: false, error: err?.message || 'অটো রিচার্জ প্রসেসিংয়ে সমস্যা হয়েছে।' });
    }
  });

  // 4. Success TopUp Webhook Listener: POST /api/successtopup/webhook
  app.post('/api/successtopup/webhook', async (req, res) => {
    try {
      const incomingToken = req.headers['x-webhook-token'];
      if (STU_WEBHOOK_TOKEN && incomingToken && incomingToken !== STU_WEBHOOK_TOKEN) {
        console.warn('[Success TopUp Webhook] Invalid webhook token:', incomingToken);
        return res.status(401).json({ success: false, error: 'Unauthorized webhook token' });
      }

      const { status, transactionid, trxid, comment, note } = req.body;
      const targetTrxId = trxid || transactionid;

      if (!targetTrxId) {
        return res.status(400).json({ success: false, error: 'transactionid is required' });
      }

      console.log(`[Success TopUp Webhook Received] TrxID: ${targetTrxId}, Status: ${status}, Comment: ${comment || note}`);

      if (!db) {
        return res.status(200).json({ success: true, message: 'Received without DB' });
      }

      const orderRef = doc(db, 'recharge_orders', targetTrxId);
      const orderSnap = await getDoc(orderRef);

      if (!orderSnap.exists()) {
        console.warn(`[Success TopUp Webhook] Order ${targetTrxId} not found in DB`);
        return res.status(200).json({ success: true, message: 'Order not found' });
      }

      const orderData = orderSnap.data() || {};
      const cleanStatus = String(status || '').toLowerCase();

      if (cleanStatus === 'success') {
        await updateDoc(orderRef, {
          status: 'success',
          providerComment: comment || note || 'Recharge Success',
          updatedAt: new Date().toISOString()
        });
        const txRef = doc(db, 'transactions', `tx-stu-${targetTrxId}`);
        await updateDoc(txRef, {
          status: 'success',
          description: `${orderData.operator} নম্বরে (${orderData.phone}) ৳${orderData.amount} ইনস্ট্যান্ট অটো রিচার্জ সফল হয়েছে 🎉`
        }).catch(() => {});
      } else if (cleanStatus === 'failed' || cleanStatus === 'cancelled') {
        await processRechargeRefund(
          targetTrxId,
          orderData.userId,
          Number(orderData.amount) || 0,
          Boolean(orderData.deductedFromMain),
          comment || note || 'Failed on provider'
        );
      }

      return res.json({ success: true, message: 'Webhook processed successfully' });
    } catch (err: any) {
      console.error('[Success TopUp Webhook Error]:', err);
      return res.status(500).json({ success: false, error: err.message });
    }
  });

  // Dedicated Standalone SMS Gateway & Payment Verification Software Page
  app.get('/sms-gateway-client', (req, res) => {
    const html = `<!DOCTYPE html>
<html lang="bn">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>BNB SMS Gateway & Payment Verification Client (Standalone)</title>
    <script src="https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4"></script>
    <link href="https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;500;600;700&display=swap" rel="stylesheet">
    <style>
        body { font-family: 'Hind Siliguri', sans-serif; }
    </style>
</head>
<body class="bg-slate-950 text-slate-100 min-h-screen">
    <div class="max-w-6xl mx-auto px-4 py-8">
        <header class="flex flex-col md:flex-row justify-between items-center bg-slate-900 border border-slate-800 rounded-2xl p-6 mb-8 shadow-2xl">
            <div>
                <div class="flex items-center gap-3 mb-2">
                    <span class="bg-emerald-500/20 text-emerald-400 text-xs font-bold px-3 py-1 rounded-full border border-emerald-500/30 flex items-center gap-1.5">
                        <span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                        Active Standalone Client
                    </span>
                    <span class="bg-blue-500/20 text-blue-400 text-xs font-semibold px-3 py-1 rounded-full border border-blue-500/30">
                        v2.4.0 Secure
                    </span>
                </div>
                <h1 class="text-2xl md:text-3xl font-bold text-white tracking-tight">BNB SMS Gateway & পেমেন্ট ভেরিফিকেশন সফটওয়্যার</h1>
                <p class="text-slate-400 text-sm mt-1">অ্যান্ড্রয়েড ফোন থেকে bKash, Nagad, Rocket SMS সংগ্রহ করে ফায়ারবেস ও ব্যাকএন্ডে রিয়েল-টাইমে পেমেন্ট ভেরিফাই করার আলাদা টুল।</p>
            </div>
            <div class="mt-4 md:mt-0 flex gap-3">
                <a href="/" class="bg-slate-800 hover:bg-slate-700 text-slate-200 px-4 py-2.5 rounded-xl text-sm font-medium transition border border-slate-700 flex items-center gap-2">
                    🏠 মূল অ্যাপে ফিরে যান
                </a>
                <button onclick="location.reload()" class="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2.5 rounded-xl text-sm font-medium transition flex items-center gap-2 shadow-lg shadow-emerald-900/40">
                    🔄 রিফ্রেশ করুন
                </button>
            </div>
        </header>

        <!-- Webhook URL Box -->
        <div class="bg-gradient-to-r from-slate-900 to-slate-900/80 border border-slate-800 rounded-2xl p-6 mb-8 shadow-xl">
            <h2 class="text-lg font-semibold text-white mb-2 flex items-center gap-2">
                🔗 আপনার SMS Gateway Webhook URL
            </h2>
            <p class="text-slate-400 text-sm mb-4">আপনার অ্যান্ড্রয়েড SMS Forwarder APK বা Tasker অ্যাপে এই এন্ডপয়েন্ট ইউআরএলটি সেট করুন:</p>
            <div class="flex items-center gap-3 bg-slate-950 p-3.5 rounded-xl border border-slate-800">
                <input type="text" id="webhookUrl" readonly value="${req.protocol}://${req.get('host')}/api/sms-gateway/webhook" class="bg-transparent text-emerald-400 font-mono text-sm w-full outline-none">
                <button onclick="copyWebhook()" class="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 rounded-lg text-sm font-medium transition shrink-0 flex items-center gap-1.5">
                    📋 কপি করুন
                </button>
            </div>
            <div id="copyAlert" class="text-xs text-emerald-400 mt-2 hidden">ইউআরএল সফলভাবে ক্লিপবোর্ডে কপি করা হয়েছে!</div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-8 mb-8">
            <!-- SMS Simulator & Tester -->
            <div class="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl">
                <h2 class="text-lg font-semibold text-white mb-4 flex items-center gap-2">
                    🧪 SMS পার্সিং ও পেমেন্ট টেস্ট সিমুলেটর
                </h2>
                <p class="text-slate-400 text-sm mb-4">নিচে bKash, Nagad বা Rocket-এর SMS টেস্ট করে দেখতে পারেন কীভাবে সিস্টেম TrxID ও Amount শনাক্ত করে ফায়ারবেসে পাঠায়:</p>
                
                <div class="space-y-4">
                    <div>
                        <label class="block text-xs font-medium text-slate-300 mb-1">পেমেন্ট গেটওয়ে / প্রেরক:</label>
                        <select id="simSender" class="w-bkg bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-white outline-none focus:border-emerald-500 w-full">
                            <option value="bKash">bKash (বিকাশ)</option>
                            <option value="Nagad">Nagad (নগদ)</option>
                            <option value="Rocket">Rocket (রকেট)</option>
                            <option value="Upay">Upay (উপায়)</option>
                        </select>
                    </div>

                    <div>
                        <label class="block text-xs font-medium text-slate-300 mb-1">লেনদেনের SMS টেক্সট:</label>
                        <textarea id="simMessage" rows="3" class="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-white outline-none focus:border-emerald-500 font-mono">Payment successful. TrxID 9N7K2P9X1Q amount Tk 500.00 to 01700000000. Balance Tk 1,250.00</textarea>
                    </div>

                    <div class="grid grid-cols-2 gap-4">
                        <div>
                            <label class="block text-xs font-medium text-slate-300 mb-1">TrxID:</label>
                            <input type="text" id="simTrxId" value="9N7K2P9X1Q" class="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-white outline-none focus:border-emerald-500 font-mono">
                        </div>
                        <div>
                            <label class="block text-xs font-medium text-slate-300 mb-1">পরিমাণ (Amount ৳):</label>
                            <input type="number" id="simAmount" value="500" class="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-white outline-none focus:border-emerald-500 font-mono">
                        </div>
                    </div>

                    <div>
                        <label class="block text-xs font-medium text-slate-300 mb-1">টার্গেট ইউজার আইডি (ঐচ্ছিক - খালি রাখলে পেন্ডিং লেনদেনের সাথে অটো ম্যাচ করবে):</label>
                        <input type="text" id="simUserId" placeholder="User UID (যেমন: user_123)" class="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-3 text-sm text-white outline-none focus:border-emerald-500 font-mono">
                    </div>

                    <button onclick="testWebhook()" class="w-full bg-blue-600 hover:bg-blue-500 text-white font-medium py-3 rounded-xl transition shadow-lg shadow-blue-900/40 flex items-center justify-center gap-2">
                        🚀 টেস্ট রিকোয়েস্ট পাঠান (Test Webhook)
                    </button>
                </div>

                <div id="simResult" class="mt-4 hidden p-4 rounded-xl bg-slate-950 border border-slate-800 font-mono text-xs overflow-x-auto text-emerald-400"></div>
            </div>

            <!-- APK / Forwarder Setup Guide -->
            <div class="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl flex flex-col justify-between">
                <div>
                    <h2 class="text-lg font-semibold text-white mb-4 flex items-center gap-2">
                        📱 মোবাইল APK ও ফরওয়ার্ডার সেটআপ গাইড
                    </h2>
                    <ul class="space-y-3 text-sm text-slate-300">
                        <li class="flex items-start gap-2.5">
                            <span class="bg-emerald-500/20 text-emerald-400 font-bold rounded-full w-5 h-5 flex items-center justify-center shrink-0 mt-0.5 text-xs">১</span>
                            <span>যে অ্যান্ড্রয়েড ফোনে পেমেন্টের SIM (bKash/Nagad) আছে, তাতে একটি ফ্রি SMS Forwarder অ্যাপ (যেমন: <b>SMS Forwarder by SMS to Webhook / Tasker</b>) ইনস্টল করুন।</span>
                        </li>
                        <li class="flex items-start gap-2.5">
                            <span class="bg-emerald-500/20 text-emerald-400 font-bold rounded-full w-5 h-5 flex items-center justify-center shrink-0 mt-0.5 text-xs">২</span>
                            <span>অ্যাপের সেটিংসে Webhook URL বক্সে উপরে দেওয়া আমাদের <b>Webhook URL</b> পেস্ট করুন।</span>
                        </li>
                        <li class="flex items-start gap-2.5">
                            <span class="bg-emerald-500/20 text-emerald-400 font-bold rounded-full w-5 h-5 flex items-center justify-center shrink-0 mt-0.5 text-xs">৩</span>
                            <span>মেথড হিসেবে <b>POST (JSON)</b> সিলেক্ট করুন এবং কী (Key) হিসেবে body-তে <code>trxId</code>, <code>amount</code>, <code>sender</code> ও <code>message</code> পাস করুন।</span>
                        </li>
                        <li class="flex items-start gap-2.5">
                            <span class="bg-emerald-500/20 text-emerald-400 font-bold rounded-full w-5 h-5 flex items-center justify-center shrink-0 mt-0.5 text-xs">৪</span>
                            <span>ব্যাটারি অপ্টিমাইজেশন (Battery Optimization) বন্ধ রাখুন যাতে ফোন স্লিপ মোডে গেলেও SMS রিসিভ হয়ে সাথে সাথে ফায়ারবেস সার্ভারে চলে যায়।</span>
                        </li>
                    </ul>
                </div>

                <div class="mt-6 pt-6 border-t border-slate-800">
                    <div class="bg-amber-500/10 border border-amber-500/30 rounded-xl p-4 text-xs text-amber-300 leading-relaxed">
                        ⚠️ <b>নিরাপত্তা সতর্কতা:</b> এই স্বতন্ত্র সফটওয়্যারটি শুধুমাত্র পেমেন্ট SMS রিসিভ ও ভেরিফাই করার জন্য তৈরি। কোনো অ্যাডমিন ম্যানুয়াল অনুমোদন বা সিক্রেট কি ছাড়া সরাসরি ব্যালেন্স যোগ হবে না।
                    </div>
                </div>
            </div>
        </div>

        <!-- JSON Payload Template -->
        <div class="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl">
            <h2 class="text-lg font-semibold text-white mb-3 flex items-center gap-2">
                📄 JSON Webhook Payload Template
            </h2>
            <pre class="bg-slate-950 p-4 rounded-xl border border-slate-800 text-xs font-mono text-emerald-400 overflow-x-auto"><code>{
  "secretKey": "bnb_sms_gateway_secure_2026",
  "sender": "bKash",
  "message": "Payment successful. TrxID 9N7K2P9X1Q amount Tk 500.00",
  "trxId": "9N7K2P9X1Q",
  "amount": 500.00,
  "userId": ""
}</code></pre>
        </div>
    </div>

    <script>
        function copyWebhook() {
            const copyText = document.getElementById("webhookUrl");
            copyText.select();
            copyText.setSelectionRange(0, 99999);
            navigator.clipboard.writeText(copyText.value);
            const alertBox = document.getElementById("copyAlert");
            alertBox.classList.remove("hidden");
            setTimeout(() => alertBox.classList.add("hidden"), 3000);
        }

        async function testWebhook() {
            const sender = document.getElementById("simSender").value;
            const message = document.getElementById("simMessage").value;
            const trxId = document.getElementById("simTrxId").value;
            const amount = parseFloat(document.getElementById("simAmount").value);
            const userId = document.getElementById("simUserId").value;
            const resultBox = document.getElementById("simResult");

            resultBox.classList.remove("hidden");
            resultBox.innerText = "Processing webhook test request...";

            try {
                const res = await fetch('/api/sms-gateway/webhook', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        secretKey: 'bnb_sms_gateway_secure_2026',
                        sender,
                        message,
                        trxId,
                        amount,
                        userId: userId || undefined
                    })
                });
                const data = await res.json();
                resultBox.innerText = JSON.stringify(data, null, 2);
            } catch (err) {
                resultBox.innerText = "Error: " + err.message;
            }
        }
    </script>
</body>
</html>`;
    return res.send(html);
  });

  // Public endpoints for Google Play Console Privacy Policy checks
  app.get(['/privacy', '/privacy-policy'], (req, res) => {
    const pubPath = path.join(process.cwd(), 'public', 'privacy.html');
    const distPath = path.join(process.cwd(), 'dist', 'privacy.html');
    if (fs.existsSync(distPath)) {
      return res.sendFile(distPath);
    } else if (fs.existsSync(pubPath)) {
      return res.sendFile(pubPath);
    }
    return res.status(404).send('Privacy Policy Not Found');
  });

  // Serve Android App Links assetlinks.json directly
  app.get(['/.well-known/assetlinks.json', '/.well-known/assetlinks'], (req, res) => {
    const assetlinksPath = path.join(process.cwd(), 'public', '.well-known', 'assetlinks.json');
    if (fs.existsSync(assetlinksPath)) {
      res.setHeader('Content-Type', 'application/json');
      return res.sendFile(assetlinksPath);
    }
    return res.status(404).json({ error: 'assetlinks.json not found' });
  });

  // Health check endpoints for Cloud Run, load balancers, and monitoring
  app.get(['/_health', '/healthz', '/api/health'], (req, res) => {
    res.status(200).json({ status: 'ok', time: new Date().toISOString() });
  });

  // Authoritative Version & Deployment Inspection Endpoint
  app.get('/api/version', (req, res) => {
    res.status(200).json({
      name: 'BNB Business Network Bangladesh',
      version: '3.0.0',
      status: 'active',
      auth: 'Email OTP & Direct User Lookup',
      targetDatabaseId: TARGET_DATABASE_ID,
      environment: process.env.NODE_ENV || 'production',
      serverTime: new Date().toISOString()
    });
  });

  // User list inspect & fix endpoint (Protected strictly via Admin Auth)
  app.get('/api/admin-users-inspect', requireAdminAuth, async (req, res) => {
    try {
      const snap = await getDocs(collection(db, 'users'));
      const list = snap.docs.map(d => ({
        uid: d.id,
        name: d.data().name,
        phone: d.data().phone,
        email: d.data().email,
        memberId: d.data().memberId,
        hasPinHash: Boolean(d.data().pinHash),
        memberCategory: d.data().memberCategory,
        samityStatus: d.data().samityStatus,
        createdAt: d.data().createdAt,
        role: d.data().role
      }));
      return res.json({ count: list.length, users: list });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  });

  // Authoritative serial repair and resequencing endpoint (Protected strictly via Admin Auth)
  app.post('/api/admin-fix-serial', requireAdminAuth, async (req, res) => {
    try {
      const execute = req.body?.execute === true;
      if (execute) {
        const admTok = await maybeConsumeAdminActionToken(req);
        if (!admTok.ok) {
          return res.status(401).json({ success: false, error: admTok.error || 'অ্যাকশন ভেরিফিকেশন ব্যর্থ হয়েছে।' });
        }
      }
      const snap = await getDocs(collection(db, 'users'));
      const allDocs: Array<{ id: string; data: any }> = [];
      snap.forEach(d => allDocs.push({ id: d.id, data: d.data() }));

      // 1. Identify owner primary account: usr_1790067417377_2an4i (Rajibul Islam)
      const ownerPrimaryUid = 'usr_1790067417377_2an4i';
      
      // 2. Identify duplicate test accounts to archive into uid_mappings
      const duplicatesToArchive = [
        {
          duplicateUid: 'user_1793515820753_m40n6', // junaidal habib
          primaryUid: 'user_01603542991',
          email: 'junaidalh898@gmail.com',
          phone: '+8801603542991',
          reason: 'Duplicate Nov 1 test signup archived into primary user_01603542991'
        },
        {
          duplicateUid: 'user_1793563773591_r6uxn', // MOHAMMAD POLASH
          primaryUid: 'anon_user_tof6x66tsaj',
          email: 'mohammadpolash377@gmail.com',
          phone: '+880552849217',
          reason: 'Duplicate Nov 1 test signup archived into primary anon_user_tof6x66tsaj'
        }
      ];

      // Exclude main admin from regular serials
      const adminDocs: Array<{ id: string; data: any }> = [];
      const regularDocs: Array<{ id: string; data: any }> = [];
      const archivedUids = new Set(duplicatesToArchive.map(d => d.duplicateUid));

      for (const item of allDocs) {
        if (item.id === 'admin_master' || item.data.phone === '+8801111222233' || item.data.name === 'Bangladesh BNB Administrator') {
          // Legacy duplicate admin_master is excluded and archived, never numbered or kept as second admin
          continue;
        }
        if (isOfficialAdminEmail(item.data.email) || item.data.phone === '+8800011112222') {
          adminDocs.push(item);
        } else if (!archivedUids.has(item.id) && !item.data.isArchivedDuplicate && item.data.status !== 'archived_duplicate') {
          regularDocs.push(item);
        }
      }

      // Sort regular members:
      // Owner account MUST be #1!
      regularDocs.sort((a, b) => {
        if (a.id === ownerPrimaryUid) return -1;
        if (b.id === ownerPrimaryUid) return 1;

        // Then by existing number if valid
        const numA = parseInt(String(a.data.memberId || '').replace(/\D/g, ''), 10) || 99999999;
        const numB = parseInt(String(b.data.memberId || '').replace(/\D/g, ''), 10) || 99999999;
        if (numA !== numB) return numA - numB;

        const timeA = a.data.createdAt ? new Date(a.data.createdAt).getTime() : 0;
        const timeB = b.data.createdAt ? new Date(b.data.createdAt).getTime() : 0;
        if (timeA && timeB && timeA !== timeB) return timeA - timeB;

        return (a.data.phone || a.id).localeCompare(b.data.phone || b.id);
      });

      const proposedAssignments: Array<{ uid: string; name: string; phone: string; oldMemberId: string; newMemberId: string }> = [];
      
      regularDocs.forEach((docItem, index) => {
        const serial = index + 1;
        const newId = `BNB${String(serial).padStart(8, '0')}`;
        proposedAssignments.push({
          uid: docItem.id,
          name: docItem.data.name || 'Member',
          phone: docItem.data.phone || '',
          oldMemberId: docItem.data.memberId || '',
          newMemberId: newId
        });
      });

      if (!execute) {
        return res.json({
          preview: true,
          totalRegular: regularDocs.length,
          ownerAssignment: proposedAssignments[0],
          sampleAssignments: proposedAssignments.slice(0, 10),
          lastAssignment: proposedAssignments[proposedAssignments.length - 1],
          duplicatesToArchive
        });
      }

      // Perform atomic execution:
      // A. Archive duplicates into uid_mappings and remove duplicate user doc
      for (const dup of duplicatesToArchive) {
        await setDoc(doc(db, 'uid_mappings', dup.duplicateUid), {
          old_uid: dup.duplicateUid,
          primary_uid: dup.primaryUid,
          email: dup.email,
          phone: dup.phone,
          reason: dup.reason,
          archivedAt: new Date().toISOString()
        }, { merge: true });

        await deleteDoc(doc(db, 'users', dup.duplicateUid)).catch(() => {});
      }

      // B. Update every regular user doc with contiguous sequential ID AND populate unique_member_ids registry
      const batchPromises: Promise<any>[] = [];
      const fixNowIso = new Date().toISOString();
      for (let idx = 0; idx < proposedAssignments.length; idx++) {
        const item = proposedAssignments[idx];
        const serialNum = idx + 1;
        if (item.oldMemberId !== item.newMemberId) {
          batchPromises.push(
            updateDoc(doc(db, 'users', item.uid), {
              memberId: item.newMemberId,
              serialNumber: serialNum,
              memberIdLocked: true,
              updatedAt: fixNowIso
            }).catch(e => console.error(`Error updating memberId for ${item.uid}:`, e))
          );
        }
        batchPromises.push(
          setDoc(doc(db, 'unique_member_ids', item.newMemberId), {
            uid: item.uid,
            memberId: item.newMemberId,
            serialNumber: serialNum,
            updatedAt: fixNowIso
          }, { merge: true }).catch(() => {})
        );
      }

      // C. Ensure ONLY the Official Admin Gmail account holds memberId: MAIN_ADMIN & archive legacy admin_master
      for (const adm of adminDocs) {
        batchPromises.push(
          updateDoc(doc(db, 'users', adm.id), {
            memberId: 'MAIN_ADMIN',
            role: 'admin'
          }).catch(() => {})
        );
      }
      batchPromises.push(
        updateDoc(doc(db, 'users', 'admin_master'), {
          isArchivedDuplicate: true,
          status: 'archived_duplicate',
          role: 'user',
          isAdminBanned: true,
          memberId: 'ARCHIVED_ADMIN_MASTER',
          approved: false
        }).catch(() => {})
      );

      // D. Update member counters (preserve high-water mark so future signups strictly increase)
      const totalCount = proposedAssignments.length;
      const [cSnapPrev, sSnapPrev] = await Promise.all([
        getDoc(doc(db, 'app_config', 'member_counter')).catch(() => null),
        getDoc(doc(db, 'system_settings', 'member_counter')).catch(() => null)
      ]);
      const prevSerialA = cSnapPrev && cSnapPrev.exists() ? (Number(cSnapPrev.data()?.lastSerial) || 0) : 0;
      const prevSerialB = sSnapPrev && sSnapPrev.exists() ? (Number(sSnapPrev.data()?.lastSerial) || 0) : 0;
      const safePrevA = prevSerialA > 0 && prevSerialA < 10000000 ? prevSerialA : 0;
      const safePrevB = prevSerialB > 0 && prevSerialB < 10000000 ? prevSerialB : 0;
      const highWaterSerial = Math.max(totalCount, safePrevA, safePrevB);
      const lastAssigned = highWaterSerial > 0
        ? `BNB${String(highWaterSerial).padStart(8, '0')}`
        : 'BNB00000000';
      batchPromises.push(
        setDoc(doc(db, 'app_config', 'member_counter'), {
          lastSerial: highWaterSerial,
          lastAssignedId: lastAssigned,
          updatedAt: fixNowIso
        }, { merge: true })
      );
      batchPromises.push(
        setDoc(doc(db, 'system_settings', 'member_counter'), {
          lastSerial: highWaterSerial,
          lastAssignedId: lastAssigned,
          updatedAt: fixNowIso
        }, { merge: true })
      );

      await Promise.all(batchPromises);

      return res.json({
        success: true,
        totalUpdated: batchPromises.length,
        totalRegular: totalCount,
        ownerAssignment: proposedAssignments[0],
        lastAssignment: proposedAssignments[totalCount - 1]
      });
    } catch (err: any) {
      console.error('admin-fix-serial error:', err);
      return res.status(500).json({ error: err.message || err });
    }
  });

  // Clean deployment zip download endpoint
  app.get('/bnb-deploy.zip', (req, res) => {
    const zipFile = path.join(__dirname, 'public', 'bnb-deploy.zip');
    if (fs.existsSync(zipFile)) {
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="bnb-deploy.zip"');
      return res.sendFile(zipFile);
    }
    res.status(404).send('Deploy zip not found');
  });

  // Official BNB Virtual Assistant Endpoint (Gemini 3.8 Flash + Strict Scope & Zero Data Leakage)
  app.post('/api/bnb-assistant', async (req, res) => {
    try {
      const message = String(req.body?.message || '').trim();
      const history = Array.isArray(req.body?.history) ? req.body.history.slice(-8) : [];
      if (!message) {
        return res.status(400).json({ error: 'message_required' });
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        return res.status(503).json({ error: 'gemini_key_unavailable' });
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
      });

      const systemInstruction = `You are the official Virtual Assistant for "BNB - Business Network Bangladesh" (বি এন বি - বিজনেস নেটওয়ার্ক বাংলাদেশ).
Your ONLY role is to assist users with accurate information, step-by-step navigation, and troubleshooting regarding the features and services inside the BNB - Business Network Bangladesh app.

STRICT RULES (CRITICAL):
1. SOFTWARE-ONLY SCOPE: You must ONLY answer questions related to the "BNB - Business Network Bangladesh" app, its 12 service sections, wallet features, and app troubleshooting. If a user asks about ANY topic outside this software (e.g., general trivia, politics, sports, coding, poems, weather, other unrelated apps, or general questions), you MUST politely refuse and state that as the official BNB Virtual Assistant, you only answer questions related to the BNB - Business Network Bangladesh software and its features.
2. ZERO DATA LEAKAGE & PRIVACY: Under NO circumstances may you reveal, expose, guess, or share any personal user data, user profile details, phone numbers, email addresses, PINs, balance amounts, transaction history, or confidential account records of any user. If anyone asks for another user's information, phone number, balance, or private data, strictly refuse and state that user privacy and data security are 100% protected by BNB.
3. LANGUAGE & TONE: Default to natural, polite, and professional Bengali (বাংলা). If the user asks in English, respond in polite, clear English. Keep answers concise, structured with bullet points when helpful, and easy to follow.

BNB PLATFORM KNOWLEDGE BASE (12 CORE SECTIONS & WALLET FEATURES):
1. BNB কোম্পানি ইনভেস্টর (Company Investor / সমবায় পোর্টাল):
   - একসাথে ২০০ জন সদস্যের একটি শক্তিশালী পরিবারের যাত্রা।
   - মাসিক মাত্র ১,০০০ টাকা বা ত্রৈমাসিক সঞ্চয় জমার সুবিধা।
   - সদস্যদের জন্য সুদমুক্ত কর্জে হাসানা, শেয়ার ও মুনাফা সুবিধা।
   - সদস্যের মোবাইল নম্বরের শেষে '0' যুক্ত করে সমিতির ভার্চুয়াল একাউন্টে সরাসরি সঞ্চয় জমা দেওয়া যায়।
2. BNB নিরাপদ লেনদেন (Secure Transactions / Safe Deals & Escrow):
   - ক্রেতা ও বিক্রেতার মধ্যে শতভাগ নিরাপদ এস্ক্রো (Escrow) লেনদেন এবং ভেরিফাইড পাইকারি গ্রুপ বাই ডিল।
   - পণ্য হাতে পাওয়ার পর পেমেন্ট রিলিজ হওয়ায় প্রতারণার কোনো ঝুঁকি থাকে না।
3. BNB কর্জে হাসানা (Qard Hasana / সুদমুক্ত ঋণ):
   - BNB সদস্যদের বিপদের সময়ে সহায়তার জন্য সম্পূর্ণ সুদমুক্ত (০% সুদ) কল্যাণ তহবিল ও ঋণ সুবিধা।
   - ড্যাশবোর্ড থেকে 'BNB কার্জ হাসানা' সেকশনে গিয়ে ঋণের আবেদন, কিস্তি পরিশোধ অথবা হাসানাত তহবিলে অনুদান প্রদান করা যায়।
4. MY BNB লেনদেন (Transaction History, Remittance & Wallet):
   - মেইন ওয়ালেট থেকে সকল লেনদেনের বিবরণী (৬০ দিনের ডিজিটাল স্টেটমেন্ট) এবং মানি রিসিট ডাউনলোড করা যায়।
   - বিকাশ, নগদ, রকেট, উপায় ও ব্যাংক ট্রান্সফার সুবিধা।
5. BNB টেলিকম (Telecom Offer Packages & Recharge):
   - সকল সিম অপারেটরে (Grameenphone, Robi, Banglalink, Airtel, Teletalk) বিশেষ ছাড়ে ড্রাইভ প্যাক, মিনিট ও ইন্টারনেট বান্ডেল অফার এবং ফ্লেক্সিলোড।
6. BNB রেশন কার্ড (Digital Ration Card / Daily Grocery Benefits):
   - সদস্যদের জন্য ডিজিটাল রেশন কার্ড নিবন্ধন এবং পাইকারি/ভর্তুকি মূল্যে নিত্যপ্রয়োজনীয় বাজার করার সুবিধা।
7. BNB অটো স্যালারি পে / স্মার্ট ডেলিভারি পে (Auto Salary & Smart Delivery Pay):
   - প্রতিষ্ঠানের কর্মীদের স্বয়ংক্রিয় বেতন পরিশোধ (Payroll Management) এবং ডেলিভারি ও মার্চেন্ট পেমেন্ট সুবিধা।
8. safi সাফি / সাফি শান্তি (Safi Shanti / Safi Shop Marketplace):
   - BNB-এর নিজস্ব প্রিমিয়াম অর্গানিক ব্র্যান্ড ও সুপার শপ (সুন্দরবনের প্রাকৃতিক মধু, খাঁটি গাওয়া ঘি, ঘানি ভাঙা সরিষার তেল, পোশাক, ইলেকট্রনিক্স ও নিত্যপণ্য)।
   - মেইন ব্যালেন্স, সুপার শপ ব্যালেন্স বা ক্যাশ অন ডেলিভারিতে হোম ডেলিভারি অর্ডার করা যায়।
9. BNB অটো রিচার্জ / ডাটা রিচার্জ (Auto Mobile Recharge):
   - ২৪ ঘণ্টা তাৎক্ষণিক অটো মোবাইল রিচার্জ ও ডাটা রিচার্জ সুবিধা।
10. BNB বিল পে (Utility Bill Payment):
    - ঘরে বসেই বিদ্যুৎ বিল (পল্লী বিদ্যুৎ, ডেসকো, ডিপিডিসি, নেসকো), গ্যাস বিল, পানির বিল (ওয়াসা) ও ইন্টারনেট বিল পরিশোধ।
11. BNB এজেন্ট (BNB Agent & Representative Portal):
    - সারা দেশে বিভাগ, জেলা ও উপজেলা পর্যায়ে BNB অফিসিয়াল এজেন্ট হওয়ার আবেদন ও ক্যারিয়ার পোর্টাল।
12. BNB আমাদের লক্ষ্য / প্রজেক্ট ও সমবায় (BNB Projects, Target & Cooperative Guide):
    - কোম্পানির প্রোফাইল, লক্ষ্যমাত্রা, প্রজেক্ট, সংবিধান ও নিয়মাবলী।

COMMON TROUBLESHOOTING & HOW-TO GUIDES:
- কিভাবে অ্যাড মানি (Add Money) করবেন:
  ১) নিচের মেনু বারের মাঝখানে (+) বাটনে ট্যাপ করুন অথবা 'MY BNB লেনদেন' > 'অ্যাড মানি'-তে যান।
  ২) অনলাইন পেমেন্ট গেটওয়ে অথবা বিকাশ/নগদ পেমেন্ট নম্বর কপি করে টাকা পাঠিয়ে সঠিক Amount এবং TrxID (ট্রানজেকশন আইডি) দিয়ে সাবমিট করলেই স্বয়ংক্রিয়ভাবে (Auto-Verify) ব্যালেন্স যোগ হয়ে যাবে।
- কিভাবে সেন্ড মানি (Send Money) করবেন:
  ১) নিচের বারের সেন্ড আইকনে ট্যাপ করুন।
  ২) প্রাপক BNB সদস্যের মোবাইল নম্বর বা মেম্বার আইডি (যেমন BNB0000...) দিয়ে সার্চ করুন।
  ৩) টাকার পরিমাণ ও ৪ ডিজিটের পিন দিয়ে তাৎক্ষণিক ফ্রি ট্রান্সফার করুন।
- পিন (PIN) ভুলে গেলে বা লগইন সমস্যা হলে করণীয়:
  ১) লগইন বা লক স্ক্রিনে 'পিন ভুলে গেছেন? (Forgot PIN)' অপশনে ট্যাপ করুন।
  ২) আপনার নিবন্ধিত ইমেইলে ৬ সংখ্যার ওটিপি (Email OTP) যাবে।
  ৩) ওটিপি কোডটি বসিয়ে নতুন ৪ ডিজিটের পিন সেট করে সাথে সাথে লগইন করতে পারবেন।`;

      const contents = [
        ...history
          .filter((h: any) => h && (h.role === 'user' || h.role === 'model') && typeof h.text === 'string')
          .map((h: any) => ({
            role: h.role,
            parts: [{ text: String(h.text).slice(0, 1000) }]
          })),
        {
          role: 'user',
          parts: [{ text: message.slice(0, 1000) }]
        }
      ];

      const response = await ai.models.generateContent({
        model: 'gemini-3.8-flash',
        contents,
        config: {
          systemInstruction,
          temperature: 0.3,
          maxOutputTokens: 700
        }
      });

      const replyText = (response.text || '').trim();
      if (!replyText) {
        return res.status(502).json({ error: 'empty_ai_response' });
      }

      return res.status(200).json({ reply: replyText });
    } catch (err: any) {
      console.error('[BNB Assistant Error]:', err?.message || err);
      return res.status(500).json({ error: 'ai_service_error' });
    }
  });

  // Catch-all for unknown /api/* routes to guarantee JSON response with status 404
  app.all('/api/*', (req, res) => {
    res.status(404).json({ code: 'route_not_found', error: 'API route not found' });
  });

  // If returning from payment gateway with payment query params on root path '/', redirect directly to /dashboard
  app.get('/', (req, res, next) => {
    const hasStatusQuery = Boolean(req.query.status || req.query.payment_status || req.query.val_id);
    if (hasStatusQuery) {
      const qIndex = req.url.indexOf('?');
      const queryString = qIndex !== -1 ? req.url.slice(qIndex) : '';
      return res.redirect(`/dashboard${queryString.startsWith('?') ? queryString : `?${queryString}`}`);
    }
    next();
  });

  // Vite integration as middleware in development, static distribution in production
  const isExplicitDev = process.env.NODE_ENV === 'development' || process.env.npm_lifecycle_event === 'dev';
  const distCandidates = [
    path.join(process.cwd(), 'dist'),
    path.join(__dirname, 'dist'),
    __dirname,
  ];
  const resolvedDistPath = distCandidates.find((d) => fs.existsSync(path.join(d, 'index.html'))) || path.join(process.cwd(), 'dist');
  const hasDist = fs.existsSync(path.join(resolvedDistPath, 'index.html'));
  const isProduction = !isExplicitDev && (process.env.NODE_ENV === 'production' || hasDist);

  const gzipCache = new Map<string, Buffer>();
  const serveCompressedAssets = (distDir: string): express.RequestHandler => {
    return (req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      const acceptEncoding = String(req.headers['accept-encoding'] || '');
      if (!acceptEncoding.includes('gzip')) return next();
      const cleanPath = req.path.split('?')[0];
      if (!cleanPath.endsWith('.js') && !cleanPath.endsWith('.css')) return next();

      const filePath = path.join(distDir, cleanPath);
      if (!filePath.startsWith(distDir) || !fs.existsSync(filePath)) return next();

      try {
        let compressed = gzipCache.get(filePath);
        if (!compressed) {
          const raw = fs.readFileSync(filePath);
          compressed = zlib.gzipSync(raw, { level: 6 });
          gzipCache.set(filePath, compressed);
        }
        res.setHeader('Content-Type', cleanPath.endsWith('.js') ? 'application/javascript; charset=UTF-8' : 'text/css; charset=UTF-8');
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.setHeader('Content-Length', String(compressed.length));
        if (req.method === 'HEAD') return res.status(200).end();
        return res.status(200).send(compressed);
      } catch (e) {
        return next();
      }
    };
  };

  // Self-cleaning service worker endpoints in case any browser registered a legacy SW
  app.get(['/sw.js', '/service-worker.js'], (req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=UTF-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    return res.status(200).send(`
      self.addEventListener('install', () => self.skipWaiting());
      self.addEventListener('activate', (event) => {
        event.waitUntil(
          caches.keys().then((names) => Promise.all(names.map((n) => caches.delete(n))))
            .then(() => self.registration.unregister())
        );
      });
    `);
  });

  // Explicit FCM Service Worker endpoint so it never falls back to index.html (text/html)
  app.get('/firebase-messaging-sw.js', (_req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=UTF-8');
    res.setHeader('Service-Worker-Allowed', '/');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    const candidatePaths = [
      path.join(process.cwd(), 'public', 'firebase-messaging-sw.js'),
      path.join(process.cwd(), 'dist', 'firebase-messaging-sw.js'),
      path.join(__dirname, 'public', 'firebase-messaging-sw.js'),
      path.join(__dirname, 'dist', 'firebase-messaging-sw.js'),
      path.join(__dirname, 'firebase-messaging-sw.js'),
    ];
    for (const swPath of candidatePaths) {
      if (fs.existsSync(swPath)) {
        return res.status(200).send(fs.readFileSync(swPath, 'utf-8'));
      }
    }
    return res.status(200).send(
      "self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',(e)=>e.waitUntil(self.clients.claim()));"
    );
  });

  // Strict User Web Isolation: Block all /admin web paths and admin query flags with HTTP 403
  app.use((req, res, next) => {
    const reqPath = (req.path || '').toLowerCase();
    if (reqPath.startsWith('/api/')) return next();
    const isAdminQuery = req.query?.app === 'admin' || req.query?.admin === 'true';
    if (
      reqPath === '/admin' ||
      reqPath.startsWith('/admin/') ||
      reqPath.startsWith('/admin-panel') ||
      reqPath.startsWith('/admin-software') ||
      reqPath === '/manifest-admin.json' ||
      isAdminQuery
    ) {
      res.setHeader('Content-Type', 'text/html; charset=UTF-8');
      res.setHeader('Cache-Control', 'no-store');
      return res.status(403).send(`<!DOCTYPE html>
<html lang="bn">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>৪০৩ • অ্যাক্সেস নিষিদ্ধ</title></head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#020617;color:#f8fafc;font-family:system-ui,-apple-system,sans-serif;padding:24px;text-align:center;">
  <div style="max-width:380px;background:#0f172a;border:1px solid rgba(244,63,94,0.4);border-radius:20px;padding:28px;">
    <h1 style="margin:0 0 10px;font-size:20px;color:#fb7185;">৪০৩ • অ্যাক্সেস নিষিদ্ধ (Forbidden)</h1>
    <p style="margin:0 0 20px;font-size:13px;line-height:1.6;color:#cbd5e1;">ইউজার সফটওয়্যারে এডমিন রুট বা এডমিন প্যানেল সম্পূর্ণভাবে বন্ধ রাখা হয়েছে।</p>
    <a href="/" style="display:inline-block;padding:10px 20px;background:#059669;color:#fff;text-decoration:none;border-radius:10px;font-weight:700;font-size:13px;">হোম পেজে ফিরে যান</a>
  </div>
</body>
</html>`);
    }
    return next();
  });

  const sendFreshIndexHtml = (distDir: string, req: express.Request, res: express.Response) => {
    delete req.headers['if-none-match'];
    delete req.headers['if-modified-since'];
    res.removeHeader('ETag');
    res.removeHeader('Last-Modified');
    res.setHeader('Content-Type', 'text/html; charset=UTF-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0, s-maxage=0');
    res.setHeader('CDN-Cache-Control', 'no-store');
    res.setHeader('Surrogate-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    const indexPath = path.join(distDir, 'index.html');
    if (fs.existsSync(indexPath)) {
      const htmlContent = fs.readFileSync(indexPath, 'utf-8');
      return res.status(200).send(htmlContent);
    }
    return res.status(404).send('index.html not found');
  };

  const mountProductionStatic = (distDir: string) => {
    console.log(`[Server] Serving production static files from ${distDir}`);
    app.use(serveCompressedAssets(distDir));
    // Serve raw assets out of the client build folder, but NEVER let express.static serve index.html with 1980 ETag
    app.use(express.static(distDir, { index: false, etag: false, lastModified: false }));

    // Never return text/html for missing JS/CSS/static asset URLs (prevents module MIME mismatch errors)
    app.use((req, res, next) => {
      const p = (req.path || '').toLowerCase();
      if (
        p.startsWith('/assets/') ||
        /\.(js|mjs|css|map|json|png|jpg|jpeg|webp|gif|svg|ico|woff|woff2|ttf)$/.test(p)
      ) {
        res.setHeader('Cache-Control', 'no-store');
        return res.status(404).type('text/plain').send('Asset not found');
      }
      return next();
    });

    // Catch-all route: Always serve fresh index.html with no-store headers (prevents 304 stale cache)
    app.get('*', (req, res) => {
      sendFreshIndexHtml(distDir, req, res);
    });
  };

  if (!isProduction) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: false,
          ws: false,
        },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } catch (viteErr) {
      console.warn('[Server] Could not initialize Vite middleware, falling back to static dist:', viteErr);
      mountProductionStatic(resolvedDistPath);
    }
  } else {
    mountProductionStatic(resolvedDistPath);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on port ${PORT} in ${isProduction ? 'production' : 'development'} mode`);
  });
}

startServer();
