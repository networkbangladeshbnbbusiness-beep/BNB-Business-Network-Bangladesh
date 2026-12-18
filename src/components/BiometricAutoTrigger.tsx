import React, { useEffect, useRef, useState, useCallback } from 'react';
import { User } from '../types';
import {
  BiometricVerifyResult,
  isDeviceBiometricReadyForUser,
  verifyRealBiometric
} from '../lib/biometricAuth';
import { getStoredLanguage } from '../lib/i18n';

export interface UseBiometricAutoPromptOptions {
  active: boolean;
  user?: (Partial<User> & { uid: string }) | null;
  actionType: string;
  actionPayload?: Record<string, any>;
  isAdminUnlock?: boolean;
  firebaseAuthUid?: string | null;
  onVerified: (result: BiometricVerifyResult) => void | Promise<void>;
}

export function useBiometricAutoPrompt({
  active,
  user,
  actionType,
  actionPayload,
  isAdminUnlock = false,
  firebaseAuthUid,
  onVerified
}: UseBiometricAutoPromptOptions) {
  const [checking, setChecking] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [enrolled, setEnrolled] = useState(false);

  const onVerifiedRef = useRef(onVerified);
  onVerifiedRef.current = onVerified;

  const userRef = useRef(user);
  userRef.current = user;

  const payloadRef = useRef(actionPayload);
  payloadRef.current = actionPayload;

  const hasAutoTriggeredRef = useRef(false);
  const isRunningRef = useRef(false);

  const runPrompt = useCallback(async () => {
    const u = userRef.current;
    if (!u?.uid || isRunningRef.current) return;

    const ready = await isDeviceBiometricReadyForUser(u);
    if (!ready) {
      setEnrolled(false);
      return;
    }

    isRunningRef.current = true;
    setEnrolled(true);
    setChecking(true);
    setErrorMsg('');

    try {
      const res = await verifyRealBiometric(u, getStoredLanguage(), {
        actionType,
        actionPayload: payloadRef.current ?? {},
        isAdminUnlock,
        firebaseAuthUid
      });
      if (res.verified) {
        setErrorMsg('');
        await onVerifiedRef.current(res);
      } else {
        if (res.unsupported) {
          setEnrolled(false);
        }
        setErrorMsg(res.message || 'ফিঙ্গারপ্রিন্ট যাচাই সম্পন্ন হয়নি। অনুগ্রহ করে ৪ সংখ্যার পিন দিন।');
      }
    } catch {
      setErrorMsg('ফিঙ্গারপ্রিন্ট যাচাই করা যায়নি। অনুগ্রহ করে ৪ সংখ্যার পিন দিন।');
    } finally {
      isRunningRef.current = false;
      setChecking(false);
    }
  }, [actionType, isAdminUnlock, firebaseAuthUid]);

  const credCount = Array.isArray(user?.biometricCredentials) ? user.biometricCredentials.length : 0;

  useEffect(() => {
    let cancelled = false;

    if (!active || !user?.uid) {
      hasAutoTriggeredRef.current = false;
      setErrorMsg('');
      setChecking(false);
      setEnrolled(false);
      return;
    }

    isDeviceBiometricReadyForUser(user).then((ready) => {
      if (cancelled) return;
      setEnrolled(ready);
      if (ready && !hasAutoTriggeredRef.current) {
        hasAutoTriggeredRef.current = true;
        setTimeout(() => {
          if (!cancelled) {
            runPrompt();
          }
        }, 120);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [active, user?.uid, user?.biometricsEnabled, credCount, runPrompt]);

  return {
    enrolled,
    checking,
    errorMsg,
    clearError: () => setErrorMsg(''),
    retryBiometric: runPrompt
  };
}

export const BiometricStatusNotice: React.FC<{
  enrolled: boolean;
  checking: boolean;
  errorMsg: string;
  onRetry?: () => void;
  className?: string;
}> = ({ enrolled, checking, errorMsg, onRetry, className = '' }) => {
  if (!enrolled && !errorMsg) return null;

  return (
    <div className={`space-y-1.5 ${className}`}>
      {checking && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-center text-xs font-semibold text-emerald-800">
          ফোনের সিস্টেম ফিঙ্গারপ্রিন্ট যাচাই চালু হয়েছে...
        </div>
      )}
      {errorMsg && !checking && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-center text-xs font-semibold text-amber-800">
          {errorMsg}
        </div>
      )}
      {enrolled && !checking && onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 transition-colors"
        >
          সিস্টেম বায়োমেট্রিক দিয়ে পুনরায় যাচাই করুন
        </button>
      )}
    </div>
  );
};
