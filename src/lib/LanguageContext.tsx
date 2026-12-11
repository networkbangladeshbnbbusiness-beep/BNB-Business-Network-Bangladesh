import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import {
  Language,
  getStoredLanguage,
  setStoredLanguage,
  t as i18nTranslate,
  toEnglishDigits
} from './i18n';
import { translateBnbText } from './bnbTranslator';

interface LanguageContextValue {
  lang: Language;
  isBn: boolean;
  isEn: boolean;
  setLanguage: (nextLang: Language) => void;
  toggleLanguage: () => void;
  t: (key: string, params?: Record<string, string>) => string;
  translateText: (text: string | null | undefined) => string;
  toEnglishDigits: typeof toEnglishDigits;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Language>(() => {
    const initial = getStoredLanguage();
    if (typeof document !== 'undefined') {
      document.documentElement.lang = initial;
    }
    return initial;
  });

  useEffect(() => {
    const onCustomLangChange = (e: Event) => {
      const detailLang = (e as CustomEvent)?.detail?.lang;
      const resolved: Language = detailLang === 'en' ? 'en' : detailLang === 'bn' ? 'bn' : getStoredLanguage();
      setLangState(resolved);
      if (typeof document !== 'undefined') {
        document.documentElement.lang = resolved;
      }
    };

    const onStorageChange = (e: StorageEvent) => {
      if (e.key === 'amb_app_language' || e.key === 'bnb_app_lang' || e.key === 'amb_lang') {
        const resolved = getStoredLanguage();
        setLangState(resolved);
        if (typeof document !== 'undefined') {
          document.documentElement.lang = resolved;
        }
      }
    };

    window.addEventListener('bnb-language-change', onCustomLangChange);
    window.addEventListener('storage', onStorageChange);
    return () => {
      window.removeEventListener('bnb-language-change', onCustomLangChange);
      window.removeEventListener('storage', onStorageChange);
    };
  }, []);

  const setLanguage = useCallback((nextLang: Language) => {
    const clean: Language = nextLang === 'en' ? 'en' : 'bn';
    setStoredLanguage(clean);
    setLangState(clean);
  }, []);

  const toggleLanguage = useCallback(() => {
    setLanguage(lang === 'en' ? 'bn' : 'en');
  }, [lang, setLanguage]);

  const t = useCallback(
    (key: string, params?: Record<string, string>) => i18nTranslate(key, lang, params),
    [lang]
  );

  const translateText = useCallback(
    (text: string | null | undefined) => translateBnbText(text, lang),
    [lang]
  );

  const value = useMemo<LanguageContextValue>(
    () => ({
      lang,
      isBn: lang === 'bn',
      isEn: lang === 'en',
      setLanguage,
      toggleLanguage,
      t,
      translateText,
      toEnglishDigits
    }),
    [lang, setLanguage, toggleLanguage, t, translateText]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (ctx) return ctx;
  // Safe fallback if a component ever renders outside LanguageProvider
  const fallbackLang = getStoredLanguage();
  return {
    lang: fallbackLang,
    isBn: fallbackLang === 'bn',
    isEn: fallbackLang === 'en',
    setLanguage: (next) => setStoredLanguage(next),
    toggleLanguage: () => setStoredLanguage(fallbackLang === 'en' ? 'bn' : 'en'),
    t: (key, params) => i18nTranslate(key, fallbackLang, params),
    translateText: (text) => translateBnbText(text, fallbackLang),
    toEnglishDigits
  };
}
