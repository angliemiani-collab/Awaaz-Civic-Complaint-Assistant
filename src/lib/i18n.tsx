import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { UiLanguage } from '../types/complaint.ts';

interface UiLanguageContextValue {
  uiLang: UiLanguage;
  isUrdu: boolean;
  setUiLang: (lang: UiLanguage) => void;
  toggleUiLang: () => void;
  t: (en: string, ur: string) => string;
}

const STORAGE_KEY = 'awaaz_ui_lang';

const UiLanguageContext = createContext<UiLanguageContextValue | null>(null);

export function UiLanguageProvider({ children }: { children: ReactNode }) {
  const [uiLang, setUiLangState] = useState<UiLanguage>(() => {
    if (typeof window === 'undefined') return 'en';
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      return saved === 'ur' ? 'ur' : 'en';
    } catch {
      return 'en';
    }
  });

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = uiLang === 'ur' ? 'ur' : 'en';
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, uiLang);
    } catch {
      // Ignore storage failures in private browsing
    }
  }, [uiLang]);

  function setUiLang(lang: UiLanguage) {
    setUiLangState(lang);
  }

  function toggleUiLang() {
    setUiLangState((prev) => (prev === 'en' ? 'ur' : 'en'));
  }

  function t(en: string, ur: string): string {
    return uiLang === 'ur' ? ur : en;
  }

  return (
    <UiLanguageContext.Provider
      value={{
        uiLang,
        isUrdu: uiLang === 'ur',
        setUiLang,
        toggleUiLang,
        t,
      }}
    >
      {children}
    </UiLanguageContext.Provider>
  );
}

export function useUiLanguage(): UiLanguageContextValue {
  const ctx = useContext(UiLanguageContext);
  if (!ctx) {
    throw new Error('useUiLanguage must be used within UiLanguageProvider');
  }
  return ctx;
}
