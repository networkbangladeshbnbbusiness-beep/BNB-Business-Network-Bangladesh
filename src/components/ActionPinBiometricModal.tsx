import React, { useState, useEffect } from 'react';
import { X, Lock, ShieldCheck } from 'lucide-react';
import { User } from '../types';
import { BiometricStatusNotice, useBiometricAutoPrompt } from './BiometricAutoTrigger';
import { consumeServerActionToken } from '../lib/biometricAuth';
import { convertBengaliToEnglishDigits, verifyUserPinWithServer } from '../lib/memberUtils';

export interface ActionPinBiometricModalProps {
  isOpen: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  user: User;
  actionType: string;
  actionPayload: Record<string, any>;
  onClose: () => void;
  onVerified: (result: { actionToken?: string; method: 'webauthn' | 'pin' }) => void | Promise<void>;
}

export const ActionPinBiometricModal: React.FC<ActionPinBiometricModalProps> = ({
  isOpen,
  title,
  description,
  confirmLabel = 'নিশ্চিত করুন',
  user,
  actionType,
  actionPayload,
  onClose,
  onVerified
}) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setPin('');
      setError('');
      setSubmitting(false);
    }
  }, [isOpen]);

  const { enrolled, checking, errorMsg, retryBiometric } = useBiometricAutoPrompt({
    active: isOpen,
    user,
    actionType,
    actionPayload,
    onVerified: async (res) => {
      setSubmitting(true);
      try {
        if (res.actionToken) {
          const consumed = await consumeServerActionToken(user.uid, res.actionToken, actionType, actionPayload);
          if (!consumed.ok) {
            setError(consumed.error || 'বায়োমেট্রিক টোকেন যাচাই ব্যর্থ হয়েছে। ৪ সংখ্যার পিন ব্যবহার করুন।');
            setSubmitting(false);
            return;
          }
        }
        await onVerified({ actionToken: res.actionToken, method: 'webauthn' });
      } catch (err: any) {
        setError(err?.message || 'অ্যাকশন সম্পন্ন করতে সমস্যা হয়েছে।');
      } finally {
        setSubmitting(false);
      }
    }
  });

  if (!isOpen) return null;

  const handleSubmitPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = convertBengaliToEnglishDigits(pin).replace(/\D/g, '').trim();
    if (!/^\d{4}$/.test(clean)) {
      setError('সঠিক ৪ সংখ্যার সিকিউরিটি পিন লিখুন।');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const pinRes = await verifyUserPinWithServer(user, clean, { actionType, actionPayload });
      if (!pinRes.verified) {
        setError(pinRes.error || 'ভুল ৪ সংখ্যার সিকিউরিটি পিন!');
        setSubmitting(false);
        return;
      }
      if (pinRes.actionToken) {
        const consumed = await consumeServerActionToken(user.uid, pinRes.actionToken, actionType, actionPayload);
        if (!consumed.ok) {
          setError(consumed.error || 'ভেরিফিকেশন টোকেন যাচাই ব্যর্থ হয়েছে।');
          setSubmitting(false);
          return;
        }
      }
      await onVerified({ actionToken: pinRes.actionToken, method: 'pin' });
    } catch (err: any) {
      setError(err?.message || 'পিন যাচাই করতে সমস্যা হয়েছে।');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white shadow-2xl border border-slate-100 overflow-hidden">
        <div className="flex items-center justify-between bg-slate-900 px-5 py-4 text-white">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-400" />
            <h3 className="font-bold text-sm">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-lg p-1 text-slate-300 hover:bg-white/10 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmitPin} className="p-5 space-y-4">
          <p className="text-xs font-medium text-slate-600 leading-relaxed">{description}</p>

          <BiometricStatusNotice
            enrolled={enrolled}
            checking={checking}
            errorMsg={errorMsg}
            onRetry={retryBiometric}
          />

          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
              <Lock className="w-3.5 h-3.5 text-slate-500" />
              ৪ সংখ্যার সিকিউরিটি পিন দিন
            </label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={pin}
              onChange={(e) => {
                setPin(convertBengaliToEnglishDigits(e.target.value).replace(/\D/g, '').slice(0, 4));
                setError('');
              }}
              placeholder="••••"
              disabled={submitting}
              className="w-full rounded-xl border-2 border-slate-200 px-4 py-3 text-center text-lg font-black tracking-[0.6em] text-slate-800 focus:border-emerald-600 focus:outline-none"
              autoFocus
            />
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
              {error}
            </div>
          )}

          <div className="flex gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="flex-1 rounded-xl border border-slate-200 bg-slate-50 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
            >
              বাতিল করুন
            </button>
            <button
              type="submit"
              disabled={submitting || pin.length < 4}
              className="flex-1 rounded-xl bg-emerald-600 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {submitting ? 'যাচাই হচ্ছে...' : confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
