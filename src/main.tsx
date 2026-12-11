import { Component, ErrorInfo, ReactNode, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App, { isStandaloneAdminRoute } from './App.tsx';
import { LanguageProvider } from './lib/LanguageContext';
import { GlobalLanguageSync } from './components/GlobalLanguageSync';
import './index.css';

interface RootErrorBoundaryProps {
  children: ReactNode;
}

interface RootErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class RootErrorBoundary extends Component<RootErrorBoundaryProps, RootErrorBoundaryState> {
  state: RootErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): RootErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unknown startup error',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('RootErrorBoundary caught error:', error, info);
    if (typeof window !== 'undefined' && typeof (window as any).__hideAppSplash === 'function') {
      (window as any).__hideAppSplash();
    }
  }

  private handleReload = () => {
    if (typeof window !== 'undefined' && typeof (window as any).__bnbRecoverReload === 'function') {
      (window as any).__bnbRecoverReload();
      return;
    }
    window.location.reload();
  };

  private handleRetry = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen w-full bg-[#06822e] flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-2xl">
            <h2 className="text-lg font-bold text-emerald-900">
              সফটওয়্যার চালু হতে সমস্যা হয়েছে
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              অনুগ্রহ করে পুনরায় চেষ্টা করুন অথবা পেজটি রিলোড করুন।
            </p>
            {this.state.errorMessage && (
              <div className="mt-3 rounded-lg bg-red-50 p-2.5 text-left text-xs text-red-800 break-words">
                {this.state.errorMessage}
              </div>
            )}
            <div className="mt-4 flex flex-col gap-2">
              <button
                type="button"
                onClick={this.handleReload}
                className="w-full rounded-xl bg-[#06822e] px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-800 transition"
              >
                পুনরায় লোড করুন
              </button>
              <button
                type="button"
                onClick={this.handleRetry}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 transition"
              >
                আবার চেষ্টা করুন
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

// Global monkeypatch for English numerals & currency formatting
const originalNumberToLocaleString = Number.prototype.toLocaleString;
Number.prototype.toLocaleString = function(locales?: any, options?: any): string {
  let targetLocale = locales;
  if (locales === 'bn-BD' || (Array.isArray(locales) && locales.includes('bn-BD'))) {
    targetLocale = 'en-US';
  }
  const isTargetLocale = !targetLocale || 
    targetLocale === 'en-US' || 
    targetLocale === 'en-IN' || 
    (Array.isArray(targetLocale) && (targetLocale.includes('en-US') || targetLocale.includes('en-IN')));

  if (isTargetLocale) {
    const hasExplicitFraction = options && (options.minimumFractionDigits !== undefined || options.maximumFractionDigits !== undefined);
    if (!hasExplicitFraction) {
      const updatedOptions = {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
        ...options
      };
      return originalNumberToLocaleString.call(this, targetLocale, updatedOptions);
    }
  }
  return originalNumberToLocaleString.call(this, targetLocale, options);
};

const originalDateToLocaleString = Date.prototype.toLocaleString;
Date.prototype.toLocaleString = function(locales?: any, options?: any): string {
  let targetLocale = locales;
  if (locales === 'bn-BD' || (Array.isArray(locales) && locales.includes('bn-BD'))) {
    targetLocale = 'en-US';
  }
  return originalDateToLocaleString.call(this, targetLocale, options);
};

const originalDateToLocaleDateString = Date.prototype.toLocaleDateString;
Date.prototype.toLocaleDateString = function(locales?: any, options?: any): string {
  let targetLocale = locales;
  if (locales === 'bn-BD' || (Array.isArray(locales) && locales.includes('bn-BD'))) {
    targetLocale = 'en-US';
  }
  return originalDateToLocaleDateString.call(this, targetLocale, options);
};

const originalDateToLocaleTimeString = Date.prototype.toLocaleTimeString;
Date.prototype.toLocaleTimeString = function(locales?: any, options?: any): string {
  let targetLocale = locales;
  if (locales === 'bn-BD' || (Array.isArray(locales) && locales.includes('bn-BD'))) {
    targetLocale = 'en-US';
  }
  return originalDateToLocaleTimeString.call(this, targetLocale, options);
};

// Synchronize title for Standalone Admin Software build variant
if (typeof window !== 'undefined' && isStandaloneAdminRoute()) {
  document.title = 'BNB এডমিন সফটওয়্যার | Admin Control Panel';
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RootErrorBoundary>
      <LanguageProvider>
        <GlobalLanguageSync />
        <App />
      </LanguageProvider>
    </RootErrorBoundary>
  </StrictMode>
);

if (typeof window !== 'undefined') {
  (window as any).__bnbBooted = true;
}
