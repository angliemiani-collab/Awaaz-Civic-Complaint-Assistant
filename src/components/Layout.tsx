import type { ReactNode } from 'react';
import {
  Activity,
  BarChart3,
  ClipboardList,
  FileCheck2,
  Info,
  Mic,
} from 'lucide-react';
import type { AppView } from '../types/complaint.ts';
import { useUiLanguage } from '../lib/i18n.tsx';

interface LayoutProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
  onQuickStart: () => void;
  onReplayIntro?: () => void;
  children: ReactNode;
}

const NAV_ITEMS: {
  id: AppView;
  labelEn: string;
  labelUr: string;
  shortEn: string;
  shortUr: string;
  Icon: typeof Mic;
}[] = [
  {
    id: 'home',
    labelEn: 'New Complaint',
    labelUr: 'نئی شکایت',
    shortEn: 'Home',
    shortUr: 'گھر',
    Icon: Mic,
  },
  {
    id: 'agents',
    labelEn: 'Live Agents',
    labelUr: 'لائیو ایجنٹس',
    shortEn: 'Agents',
    shortUr: 'ایجنٹس',
    Icon: Activity,
  },
  {
    id: 'review',
    labelEn: 'Review',
    labelUr: 'جائزہ',
    shortEn: 'Review',
    shortUr: 'جائزہ',
    Icon: FileCheck2,
  },
  {
    id: 'complaints',
    labelEn: 'My Complaints',
    labelUr: 'میری شکایات',
    shortEn: 'Track',
    shortUr: 'شکایات',
    Icon: ClipboardList,
  },
  {
    id: 'insights',
    labelEn: 'Insights',
    labelUr: 'بصیرت',
    shortEn: 'Insights',
    shortUr: 'بصیرت',
    Icon: BarChart3,
  },
  {
    id: 'about',
    labelEn: 'About Awaaz',
    labelUr: 'تعارف',
    shortEn: 'About',
    shortUr: 'تعارف',
    Icon: Info,
  },
];

export function Layout({
  activeView,
  onNavigate,
  onQuickStart,
  children,
}: LayoutProps) {
  const { uiLang, isUrdu, setUiLang, t } = useUiLanguage();

  return (
    <div
      dir={isUrdu ? 'rtl' : 'ltr'}
      lang={isUrdu ? 'ur' : 'en'}
      className={`min-h-screen flex flex-col bg-[#F8FAF8] text-[#112218] overflow-x-hidden ${
        isUrdu ? 'font-urdu-ui' : ''
      }`}
    >
      {/* Top Bar — clean 3-zone bar optimized for small phones through wide projectors */}
      <header className="no-print md:sticky md:top-0 z-30 bg-white/95 backdrop-blur-md border-b border-[#E1EAE3]">
        <div className="mx-auto max-w-7xl px-3 sm:px-6 h-14 md:h-16 flex items-center justify-between gap-3 sm:gap-6">
          {/* Zone 1: Single-element brand wordmark */}
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="text-lg sm:text-xl font-bold tracking-tight text-[#0D6E43] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0D6E43] rounded-sm cursor-pointer"
          >
            {t('Awaaz', 'آواز')}
          </button>

          {/* Zone 2: Primary navigation links (desktop & projector) */}
          <nav
            aria-label={t('Primary navigation', 'بنیادی نیویگیشن')}
            className="hidden md:flex items-center gap-5 lg:gap-7"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative py-2 text-sm xl:text-base font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0D6E43] ${
                    isActive
                      ? 'text-[#0D6E43] font-semibold'
                      : 'text-[#4A5D50] hover:text-[#112218]'
                  }`}
                >
                  {isUrdu ? item.labelUr : item.labelEn}
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 -bottom-[1px] h-0.5 bg-[#0D6E43]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Language toggle (EN / اردو) + Quick Speak CTA */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div
              role="group"
              aria-label={t('Interface language', 'انٹرفیس کی زبان')}
              className="inline-flex items-center rounded-lg border border-[#DCE6DF] bg-[#F1F6F2] p-0.5"
            >
              <button
                type="button"
                onClick={() => setUiLang('en')}
                aria-pressed={uiLang === 'en'}
                className={`min-h-[34px] px-2 sm:px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  uiLang === 'en'
                    ? 'bg-white text-[#0D6E43] shadow-sm'
                    : 'text-[#4A5D50] hover:text-[#112218]'
                }`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => setUiLang('ur')}
                aria-pressed={uiLang === 'ur'}
                className={`min-h-[34px] px-2 sm:px-2.5 py-1 rounded-md text-xs font-semibold font-urdu-ui transition-colors whitespace-nowrap cursor-pointer ${
                  uiLang === 'ur'
                    ? 'bg-white text-[#0D6E43] shadow-sm'
                    : 'text-[#4A5D50] hover:text-[#112218]'
                }`}
              >
                اردو
              </button>
            </div>

            <button
              type="button"
              onClick={onQuickStart}
              className="px-3 sm:px-4 py-2 min-h-[40px] rounded-lg bg-[#0D6E43] text-white text-xs sm:text-sm font-semibold hover:bg-[#095432] active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0D6E43]"
            >
              {t('Speak Now', 'ابھی بولیں')}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 mx-auto w-full max-w-7xl px-3 sm:px-6 pt-5 sm:pt-6 pb-24 md:py-10">
        {children}
      </main>

      {/* Footer */}
      <footer className="no-print border-t border-[#E1EAE3] bg-white pb-20 md:pb-8 pt-6">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 text-sm text-[#4A5D50]">
          <div className="flex flex-col gap-1">
            <p className="font-semibold text-[#112218]">
              {t(
                'Awaaz — Your voice, turned into action',
                'آواز — آپ کی آواز، فوری عمل میں',
              )}
            </p>
            <p className="text-xs text-[#4A5D50]">
              {t(
                'Demo directory. Verify real contacts before use.',
                'ڈیمو ڈائریکٹری۔ استعمال سے پہلے اصل رابطہ نمبروں کی تصدیق کریں۔',
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4 sm:gap-5 text-xs text-[#4A5D50]">
            <button
              type="button"
              onClick={() => onNavigate('home')}
              className="hover:text-[#0D6E43] transition-colors whitespace-nowrap cursor-pointer"
            >
              {t('New Complaint', 'نئی شکایت')}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('complaints')}
              className="hover:text-[#0D6E43] transition-colors whitespace-nowrap cursor-pointer"
            >
              {t('My Complaints', 'میری شکایات')}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('insights')}
              className="hover:text-[#0D6E43] transition-colors whitespace-nowrap cursor-pointer"
            >
              {t('Insights', 'بصیرت')}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('about')}
              className="hover:text-[#0D6E43] transition-colors whitespace-nowrap cursor-pointer"
            >
              {t('About Awaaz', 'تعارف')}
            </button>
          </div>
        </div>
      </footer>

      {/* Mobile Fixed Bottom Navigation Bar (56px height, well under 15% sticky cap) */}
      <nav
        aria-label={t('Mobile navigation', 'موبائل نیویگیشن')}
        className="no-print md:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-white/95 backdrop-blur-md border-t border-[#DCE6DF] grid grid-cols-6 items-center"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeView === item.id;
          const Icon = item.Icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex flex-col items-center justify-center h-full min-h-[44px] px-0.5 transition-colors cursor-pointer ${
                isActive ? 'text-[#0D6E43]' : 'text-[#5A6E61] hover:text-[#112218]'
              }`}
            >
              <Icon
                className="h-4 w-4 sm:h-5 sm:w-5 shrink-0"
                strokeWidth={isActive ? 2.4 : 1.8}
                aria-hidden="true"
              />
              <span className="text-[10px] font-medium tracking-tight mt-0.5 whitespace-nowrap truncate max-w-full px-0.5">
                {isUrdu ? item.shortUr : item.shortEn}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
