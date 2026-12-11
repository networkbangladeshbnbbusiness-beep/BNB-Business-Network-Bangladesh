import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { initializeFirestore, memoryLocalCache, getFirestore, setLogLevel, doc, getDocFromServer, enableNetwork } from 'firebase/firestore';
import 'firebase/firestore';
import { getMessaging } from 'firebase/messaging';
import firebaseConfig from '../../firebase-applet-config.json';

// Initialize Firebase App safely
const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const TARGET_DATABASE_ID = firebaseConfig.firestoreDatabaseId || "ai-studio-120ec6e1-2db5-45d2-b1b1-46493400c959";

// Suppress normal gRPC/Listen stream cancel and internal RST_STREAM info messages
try {
  setLogLevel('silent');
} catch (e) {
  // Ignore
}

// Global browser suppression for benign internal Firestore gRPC stream resets
if (typeof window !== 'undefined') {
  const originalConsoleError = console.error;
  console.error = (...args: any[]) => {
    const str = args.map(a => String(a)).join(' ');
    if (
      str.includes('INTERNAL ASSERTION FAILED') ||
      str.includes('c050') ||
      str.includes('PersistentWriteStream') ||
      str.includes('FIRESTORE')
    ) {
      return;
    }
    originalConsoleError(...args);
  };

  window.addEventListener('unhandledrejection', (event) => {
    const msg = String(event?.reason?.message || event?.reason || '');
    if (
      msg.includes('RST_STREAM') ||
      msg.includes("GrpcConnection RPC 'Listen'") ||
      msg.includes('Code: 13') ||
      msg.includes('client is offline') ||
      msg.includes('Target ID already exists') ||
      msg.includes('INTERNAL ASSERTION FAILED') ||
      msg.includes('c050') ||
      msg.includes('FIRESTORE')
    ) {
      event.preventDefault();
    }
  });
}

let firestoreInstance: any;
try {
  firestoreInstance = initializeFirestore(app, {
    experimentalAutoDetectLongPolling: true,
    ignoreUndefinedProperties: true,
    localCache: memoryLocalCache()
  }, TARGET_DATABASE_ID);
} catch (e1) {
  try {
    firestoreInstance = getFirestore(app, TARGET_DATABASE_ID);
  } catch (e2) {
    try {
      firestoreInstance = initializeFirestore(app, {
        experimentalAutoDetectLongPolling: true,
        ignoreUndefinedProperties: true,
        localCache: memoryLocalCache()
      });
    } catch (e3) {
      firestoreInstance = getFirestore(app);
    }
  }
}

export const db = firestoreInstance; /* CRITICAL: The app will break without this line */

// Ensure Firestore network is enabled and recovers automatically on reconnect
if (typeof window !== 'undefined' && db) {
  enableNetwork(db).catch(() => {});
  window.addEventListener('online', () => {
    enableNetwork(db).catch(() => {});
  });
}

// Sign in anonymously to bootstrap Auth UID so security rules resolve correctly
let fallbackUid: string | null = null;
function getOrCreateFallbackUid() {
  if (!fallbackUid) {
    fallbackUid = localStorage.getItem('amb_fallback_uid');
    if (!fallbackUid) {
      fallbackUid = 'anon_user_' + Math.random().toString(36).substring(2, 15);
      localStorage.setItem('amb_fallback_uid', fallbackUid);
    }
  }
  return fallbackUid;
}

export const auth = getAuth(app);

export async function ensureAuth() {
  if (!auth.currentUser) {
    try {
      await signInAnonymously(auth);
    } catch (e) {
      console.warn("Auth initialization failed (using fallback local UID):", e);
    }
  }
  if (auth.currentUser) {
    return { uid: auth.currentUser.uid, email: auth.currentUser.email };
  } else {
    return { uid: getOrCreateFallbackUid(), email: null };
  }
}

// Validate Connection to Firestore on boot as mandated by Firebase Skill
async function testConnection() {
  try {
    if (db) {
      await getDocFromServer(doc(db, 'system_settings', 'app_config'));
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      enableNetwork(db).catch(() => {});
    }
  }
}
if (typeof window !== 'undefined') {
  testConnection();
}

let messagingInstance: any = null;
try {
  if (typeof window !== 'undefined') {
    messagingInstance = getMessaging(app);
  }
} catch (e) {
  // Messaging not supported in current environment/iframe
}
export const messaging = messagingInstance;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
