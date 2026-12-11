import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App, { isStandaloneAdminRoute } from './App.tsx';
import { LanguageProvider } from './lib/LanguageContext';
import { GlobalLanguageSync } from './components/GlobalLanguageSync';
import './index.css';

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
    <LanguageProvider>
      <GlobalLanguageSync />
      <App />
    </LanguageProvider>
  </StrictMode>
);
