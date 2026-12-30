import React from 'react';
import { Bell, BellOff, Check, ChevronUp, Clock, ExternalLink, MessageCircle, ShieldCheck, X } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { AdminBannerNotification, getAdminTabDisplayLabel } from '../lib/adminPushNotifications';

interface NotificationBannerProps {
  notification: AdminBannerNotification;
  onClose: () => void;
  onOpenTarget?: (notification: AdminBannerNotification) => void;
  onMarkRead?: (notification: AdminBannerNotification) => void;
  onMute?: (minutes: number) => void;
}

export const NotificationBanner: React.FC<NotificationBannerProps> = ({
  notification,
  onClose,
  onOpenTarget,
  onMarkRead,
  onMute
}) => {
  const isAdminAlert =
    notification.type === 'admin_alert' ||
    notification.type === 'collab_sync' ||
    Boolean(notification.adminTab);

  const senderLabel = notification.senderName?.trim() || notification.title || 'BNB Admin';
  const initial = senderLabel.charAt(0).toUpperCase();
  const targetTabLabel = notification.adminTab ? getAdminTabDisplayLabel(notification.adminTab) : 'Admin Panel';

  return (
    <AnimatePresence>
      <motion.div
        initial={{ y: -110, opacity: 0, scale: 0.96 }}
        animate={{ y: 0, opacity: 1, scale: 1 }}
        exit={{ y: -110, opacity: 0, scale: 0.96 }}
        transition={{ type: 'spring', stiffness: 360, damping: 28 }}
        className="fixed top-3 left-3 right-3 sm:left-auto sm:right-4 sm:w-[410px] z-[99999] bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border border-slate-200/90 dark:border-slate-700/80 rounded-[26px] shadow-[0_18px_45px_rgba(15,23,42,0.22)] overflow-hidden font-sans text-left"
      >
        <div
          onClick={() => {
            if (isAdminAlert && onOpenTarget) {
              onOpenTarget(notification);
            }
          }}
          className={`px-4 pt-3.5 pb-2.5 flex items-start gap-3 ${isAdminAlert && onOpenTarget ? 'cursor-pointer' : ''}`}
        >
          {/* Circular User Avatar + Mini Green WhatsApp/BNB Messenger Badge */}
          <div className="relative shrink-0 mt-0.5">
            {notification.senderPhoto ? (
              <img
                src={notification.senderPhoto}
                alt={senderLabel}
                className="w-11 h-11 rounded-full object-cover border border-slate-200 dark:border-slate-700 shadow-xs"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-11 h-11 rounded-full bg-gradient-to-br from-emerald-600 to-teal-700 text-white font-black text-base flex items-center justify-center shadow-xs">
                {notification.type === 'collab_sync' ? (
                  <ShieldCheck className="w-5 h-5" />
                ) : (
                  initial || <Bell className="w-5 h-5" />
                )}
              </div>
            )}
            <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-[#25D366] border-2 border-white dark:border-slate-900 flex items-center justify-center shadow-xs">
              <MessageCircle className="w-2.5 h-2.5 text-white fill-white" />
            </span>
          </div>

          {/* Middle Content */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0 text-[11px] font-bold text-slate-600 dark:text-slate-300">
                <span className="truncate font-black text-slate-900 dark:text-white text-xs">
                  {notification.title}
                </span>
                <span className="text-slate-400 shrink-0">•</span>
                <span className="text-emerald-700 dark:text-emerald-400 font-extrabold shrink-0">
                  BNB Admin
                </span>
                <span className="text-slate-400 shrink-0">• এখন</span>
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onClose();
                }}
                aria-label="Close notification"
                className="w-6 h-6 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-300 flex items-center justify-center shrink-0 transition cursor-pointer"
              >
                {isAdminAlert ? <ChevronUp className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
              </button>
            </div>

            <p className="text-xs sm:text-[13px] font-semibold text-slate-800 dark:text-slate-100 mt-1 leading-snug line-clamp-2">
              {notification.body || (notification as any).message || ''}
            </p>

            {isAdminAlert && (
              <div className="mt-1.5 flex items-center flex-wrap gap-1.5">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/50 text-[10px] font-extrabold">
                  📂 {targetTabLabel}
                </span>
                {notification.amount !== undefined && notification.amount > 0 && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/50 text-[10px] font-black font-mono">
                    ৳{Number(notification.amount).toLocaleString('bn-BD')}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Bottom Messenger/WhatsApp Action Strip */}
        {isAdminAlert && (
          <div className="px-4 pb-3 pt-1 flex items-center justify-between border-t border-slate-100 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/60">
            <div className="flex items-center gap-4">
              {onOpenTarget && (
                <button
                  type="button"
                  onClick={() => onOpenTarget(notification)}
                  className="text-xs font-black text-blue-600 dark:text-blue-400 hover:text-blue-700 flex items-center gap-1 cursor-pointer active:scale-95 transition"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>খুলুন</span>
                </button>
              )}

              {onMarkRead && (
                <button
                  type="button"
                  onClick={() => onMarkRead(notification)}
                  className="text-xs font-black text-blue-600 dark:text-blue-400 hover:text-blue-700 flex items-center gap-1 cursor-pointer active:scale-95 transition"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Mark as read</span>
                </button>
              )}

              {onMute && (
                <button
                  type="button"
                  onClick={() => onMute(60)}
                  className="text-xs font-black text-blue-600 dark:text-blue-400 hover:text-blue-700 flex items-center gap-1 cursor-pointer active:scale-95 transition"
                >
                  <BellOff className="w-3.5 h-3.5" />
                  <span>Mute</span>
                </button>
              )}
            </div>

            {onMute && (
              <button
                type="button"
                onClick={() => onMute(15)}
                title="১৫ মিনিটের জন্য স্নুজ করুন"
                className="w-7 h-7 rounded-full hover:bg-blue-50 dark:hover:bg-slate-800 text-blue-600 dark:text-blue-400 flex items-center justify-center cursor-pointer transition"
              >
                <Clock className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </motion.div>
    </AnimatePresence>
  );
};
