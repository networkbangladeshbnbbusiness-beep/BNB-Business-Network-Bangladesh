import { useEffect, useRef } from 'react';
import { App as CapApp } from '@capacitor/app';

export type BackHandler = () => boolean;

interface RegisteredHandler {
  id: string;
  handler: BackHandler;
  priority: number;
}

class NavigationManager {
  private handlers: RegisteredHandler[] = [];
  private showExitConfirmCallback: ((show: boolean) => void) | null = null;
  private showExitToastCallback: ((show: boolean) => void) | null = null;
  private isProcessingBack = false;
  private lastHandledTick = 0;
  private lastNativeBackTick = 0;
  private lastPopStateTick = 0;
  private trapArmed = false;
  private backBlocked = false;
  private isIgnoringNextPopState = false;

  // Home screen double-back exit state (strictly 1-second window)
  private lastHomeBackPressAt = 0;
  private exitToastTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly DOUBLE_BACK_EXIT_WINDOW_MS = 1000;

  constructor() {
    this.armBrowserHistoryTrap();
  }

  public setExitConfirmCallback(cb: ((show: boolean) => void) | null) {
    this.showExitConfirmCallback = cb;
  }

  public setExitToastCallback(cb: ((show: boolean) => void) | null) {
    this.showExitToastCallback = cb;
  }

  /**
   * Clears any pending Home Screen double-back exit timer and hides the toast.
   * Called automatically whenever an inner screen handles Back or user navigates.
   */
  public resetHomeExitState() {
    this.lastHomeBackPressAt = 0;
    if (this.exitToastTimer) {
      clearTimeout(this.exitToastTimer);
      this.exitToastTimer = null;
    }
    if (this.showExitToastCallback) {
      this.showExitToastCallback(false);
    }
  }

  /**
   * Blocks or unblocks all back navigation while a payment or transaction is processing.
   */
  public setBackBlocked(blocked: boolean) {
    this.backBlocked = Boolean(blocked);
  }

  public isBackBlocked(): boolean {
    return this.backBlocked;
  }

  /**
   * Single owner of browser history:
   * Arms a single stable 2-step history trap ({ amb_root: true } -> { amb_active: true }).
   */
  public armBrowserHistoryTrap() {
    if (typeof window !== 'undefined' && window.history) {
      try {
        if (!this.trapArmed) {
          const currentPath = window.location.pathname + window.location.search + window.location.hash;
          window.history.replaceState({ amb_root: true }, '', currentPath);
          window.history.pushState({ amb_active: true }, '', currentPath);
          this.trapArmed = true;
        }
      } catch (e) {
        console.warn('History trap arming error:', e);
      }
    }
  }

  /**
   * Resets the browser history trap cleanly (e.g. on login, logout, or returning home from payment result)
   * so the user cannot navigate back to Login after logging in, or back into inner screens after logging out.
   */
  public resetHistoryTrap(targetUrl?: string) {
    this.resetHomeExitState();
    if (typeof window !== 'undefined' && window.history) {
      try {
        const url = targetUrl || (window.location.pathname + window.location.search + window.location.hash);
        window.history.replaceState({ amb_root: true }, '', url);
        window.history.pushState({ amb_active: true }, '', url);
        this.trapArmed = true;
      } catch (e) {}
    }
  }

  /**
   * Re-arms the single history trap entry only when popstate popped off amb_active.
   */
  public rearmHistory() {
    if (typeof window !== 'undefined' && window.history) {
      try {
        if (!window.history.state || !window.history.state.amb_active) {
          const currentPath = window.location.pathname + window.location.search + window.location.hash;
          window.history.pushState({ amb_active: true }, '', currentPath);
        }
        this.trapArmed = true;
      } catch (e) {}
    }
  }

  /**
   * Does NOT push duplicate browser history entries; keeps history under single trap ownership.
   */
  public pushNavigationState(_type: string, _id: string) {
    this.resetHomeExitState();
    if (!this.trapArmed) {
      this.armBrowserHistoryTrap();
    }
  }

  /**
   * Register a BackHandler in LIFO (stack) order.
   * Priority hierarchy:
   *  95-100: Exit confirmation modal / alert
   *  70-90:  Full modals / Dialogs / Location / PIN prompt / Payment Notice / Drawer
   *  50:     Admin Panel
   *  30-40:  Dashboard modals
   *  25-30:  Sub-views / Internal tabs inside one of 12 sections
   *  18:     Active Service Section close (modalStack pop)
   *  15:     Tab History step-by-step back
   */
  public register(handler: BackHandler, priority = 10): () => void {
    const id = 'h_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now();
    this.handlers.push({ id, handler, priority });
    this.handlers.sort((a, b) => a.priority - b.priority);

    return () => {
      this.unregister(id);
    };
  }

  public unregister(id: string) {
    this.handlers = this.handlers.filter(h => h.id !== id);
  }

  /**
   * Handles browser popstate event (e.g. from Android edge gesture or browser back).
   */
  public handlePopState() {
    if (this.isIgnoringNextPopState) {
      this.isIgnoringNextPopState = false;
      this.rearmHistory();
      return;
    }

    const now = Date.now();
    this.lastPopStateTick = now;

    // If native Capacitor backButton already fired in the last 350ms, ignore duplicate popstate
    if (now - this.lastNativeBackTick < 350) {
      this.rearmHistory();
      return;
    }

    const handled = this.handleBack('browser');
    if (handled) {
      this.rearmHistory();
    }
  }

  /**
   * Execute global back action.
   * Returns:
   *  true  -> Handled internally (step-by-step back, blocked during payment, or 1st Home Back press)
   *  false -> 2nd Back press within 1 second on Root Home Screen -> caller should exit app
   */
  public handleBack(source = 'unknown'): boolean {
    const now = Date.now();

    if (source === 'capacitor' || source === 'native') {
      // If popstate already handled this exact press within 350ms, do not run twice
      if (now - this.lastPopStateTick < 350) {
        this.lastNativeBackTick = now;
        return true;
      }
      this.lastNativeBackTick = now;
    }

    // Minimal bounce guard (110ms) to filter accidental hardware double-firing while
    // reliably capturing intentional double-back presses within the 1000ms window.
    if (now - this.lastHandledTick < 110) {
      return true;
    }
    this.lastHandledTick = now;

    // Ignore back completely while payment/transaction is processing
    if (this.backBlocked) {
      return true;
    }

    if (this.isProcessingBack) return true;
    this.isProcessingBack = true;

    try {
      // 1. Iterate through registered handlers in LIFO order (highest priority / last registered first)
      for (let i = this.handlers.length - 1; i >= 0; i--) {
        const item = this.handlers[i];
        try {
          const handled = item.handler();
          if (handled) {
            // An inner page/modal/tab handled Back -> strictly reset Home exit state
            this.resetHomeExitState();
            return true;
          }
        } catch (err) {
          console.error('Error executing back handler:', err);
        }
      }

      // 2. Strictly on Root Home Screen (no inner handler claimed Back): run Double-Back Exit check
      return this.handleHomeScreenExit(source);
    } finally {
      this.isProcessingBack = false;
    }
  }

  /**
   * Home Screen Double-Back Exit System (1-second window):
   * - 1st press on Home Screen: do NOT exit; show "আপনি কি অ্যাপ থেকে বের হয়ে যেতে চান?" toast for 1000ms.
   * - 2nd press within 1000ms: clear timer, hide toast, and exit the app.
   * - If >1000ms passes: timer resets state automatically so next press counts as 1st press again.
   * - Strictly never triggers on inner pages (only called when all inner handlers returned false).
   */
  public handleHomeScreenExit(source = 'unknown'): boolean {
    const now = Date.now();

    if (
      this.lastHomeBackPressAt > 0 &&
      now - this.lastHomeBackPressAt <= this.DOUBLE_BACK_EXIT_WINDOW_MS
    ) {
      this.resetHomeExitState();

      // Best-effort exit when invoked from browser/WebView popstate
      if (source === 'browser') {
        try {
          CapApp.exitApp();
        } catch (e) {}
        try {
          if ((navigator as any).app && typeof (navigator as any).app.exitApp === 'function') {
            (navigator as any).app.exitApp();
          }
        } catch (e) {}
        try {
          this.isIgnoringNextPopState = true;
          window.history.back();
        } catch (e) {}
      }
      return false;
    }

    // First Back press on Home Screen -> show toast and arm 1-second reset timer
    this.lastHomeBackPressAt = now;
    if (this.exitToastTimer) {
      clearTimeout(this.exitToastTimer);
      this.exitToastTimer = null;
    }

    if (this.showExitToastCallback) {
      this.showExitToastCallback(true);
    } else if (this.showExitConfirmCallback && source === 'browser') {
      this.showExitConfirmCallback(true);
    }

    this.exitToastTimer = setTimeout(() => {
      this.lastHomeBackPressAt = 0;
      this.exitToastTimer = null;
      if (this.showExitToastCallback) {
        this.showExitToastCallback(false);
      }
    }, this.DOUBLE_BACK_EXIT_WINDOW_MS);

    return true;
  }
}

export const navigationManager = new NavigationManager();

// Expose globally so Android native MainActivity can invoke directly
if (typeof window !== 'undefined') {
  (window as any).navigationManager = navigationManager;
}

/**
 * React Hook for registering a back handler within any component.
 * Automatically manages mounting and unmounting.
 */
export function useBackHandler(handler: BackHandler, active = true, priority = 10) {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!active) return;

    const unregister = navigationManager.register(() => {
      return handlerRef.current();
    }, priority);

    return () => {
      unregister();
    };
  }, [active, priority]);
}

/**
 * React Hook for blocking back navigation while a transaction/payment is submitting.
 */
export function useBackBlock(blocked: boolean) {
  useEffect(() => {
    if (!blocked) return;
    navigationManager.setBackBlocked(true);
    return () => {
      navigationManager.setBackBlocked(false);
    };
  }, [blocked]);
}
