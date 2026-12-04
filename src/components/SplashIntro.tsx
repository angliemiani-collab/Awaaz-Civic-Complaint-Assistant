import { useEffect, useState, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Mic, ArrowRight, ShieldCheck, Sparkles, Volume2, HelpCircle } from 'lucide-react';
import { useUiLanguage } from '../lib/i18n.tsx';
import { useTheme } from '../lib/theme.tsx';

interface SplashIntroProps {
  onComplete: () => void;
  onGoToHome: () => void;
  onGoToDemo: () => void;
}

export const SPLASH_CONFIG = {
  TOTAL_DURATION_SECONDS: 9,
  SHORT_DURATION_SECONDS: 2.5,
  DURATION_SCALE: 1,
  PARTICLE_COUNT: 16,
  RING_COUNT: 3,
  NODE_COUNT: 6,
  GLOW_STRENGTH: 0.35,
  NAVY_BG: '#0D1520',
  EMERALD: '#0D6E43',
  GOLD: '#D99B26',
};

export function SplashIntro({ onComplete, onGoToHome, onGoToDemo }: SplashIntroProps) {
  const { isUrdu, t } = useUiLanguage();
  const { theme, toggleTheme } = useTheme();
  const [phase, setPhase] = useState<'intro' | 'landing'>('intro');
  const [skipRequested, setSkipRequested] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  const completeCalledRef = useRef(false);

  const handleFinish = useCallback(() => {
    if (completeCalledRef.current) return;
    completeCalledRef.current = true;
    onComplete();
  }, [onComplete]);

  // Check prefers-reduced-motion
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      setReducedMotion(mq.matches);
      if (mq.matches) {
        const timer = window.setTimeout(() => {
          setPhase('landing');
        }, 800);
        return () => window.clearTimeout(timer);
      }
    }

    // Check if seen before in session
    let isReturnVisit = false;
    try {
      if (window.sessionStorage.getItem('awaaz_splash_seen') === '1') {
        isReturnVisit = true;
      } else {
        window.sessionStorage.setItem('awaaz_splash_seen', '1');
      }
    } catch {
      // Ignore storage errors
    }

    const duration = isReturnVisit
      ? SPLASH_CONFIG.SHORT_DURATION_SECONDS * 1000
      : SPLASH_CONFIG.TOTAL_DURATION_SECONDS * 1000;

    const timer = window.setTimeout(() => {
      setPhase('landing');
    }, duration);

    return () => window.clearTimeout(timer);
  }, []);

  // Handle keyboard skip (Enter, Escape)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setSkipRequested(true);
        setPhase('landing');
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div
      dir={isUrdu ? 'rtl' : 'ltr'}
      lang={isUrdu ? 'ur' : 'en'}
      className="min-h-screen flex flex-col bg-[#0D1520] text-white overflow-x-hidden selection:bg-[#D99B26]/30 selection:text-white"
    >
      <AnimatePresence mode="wait">
        {phase === 'intro' && !skipRequested && !reducedMotion ? (
          <motion.div
            key="splash-screen"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, scale: 1.03 }}
            transition={{ duration: 0.7, ease: 'easeOut' }}
            onClick={() => {
              setSkipRequested(true);
              setPhase('landing');
            }}
            className="fixed inset-0 z-50 flex flex-col items-center justify-center p-6 bg-[#0D1520] cursor-pointer overflow-hidden select-none"
          >
            {/* Background radial glow & aura gradient */}
            <div
              aria-hidden="true"
              className="absolute inset-0 pointer-events-none flex items-center justify-center"
            >
              <div className="w-[600px] h-[600px] rounded-full bg-gradient-to-tr from-[#0D6E43]/20 via-[#D99B26]/15 to-transparent blur-3xl opacity-60 animate-pulse" />
            </div>

            {/* Floating Gold Dust Particles (16 count) */}
            <div aria-hidden="true" className="absolute inset-0 pointer-events-none">
              {Array.from({ length: SPLASH_CONFIG.PARTICLE_COUNT }).map((_, idx) => {
                const left = (idx * 6.25) % 100;
                const topDelay = (idx * 0.4) % 4;
                const size = 2 + (idx % 3);
                return (
                  <motion.span
                    key={idx}
                    initial={{ opacity: 0, y: 40 }}
                    animate={{ opacity: [0, 0.7, 0], y: -120 }}
                    transition={{
                      duration: 3 + (idx % 3),
                      repeat: Infinity,
                      delay: topDelay,
                      ease: 'easeInOut',
                    }}
                    className="absolute rounded-full bg-[#D99B26]"
                    style={{
                      left: `${left}%`,
                      bottom: '20%',
                      width: `${size}px`,
                      height: `${size}px`,
                    }}
                  />
                );
              })}
            </div>

            {/* Central Logo & Waveform Animation Container */}
            <div className="relative z-10 flex flex-col items-center text-center space-y-6 max-w-xl px-4">
              {/* Expanding Sound Wave Rings */}
              <div
                aria-hidden="true"
                className="absolute -inset-16 flex items-center justify-center pointer-events-none"
              >
                {Array.from({ length: SPLASH_CONFIG.RING_COUNT }).map((_, idx) => (
                  <motion.div
                    key={idx}
                    initial={{ scale: 0.6, opacity: 0 }}
                    animate={{ scale: [0.6, 1.8], opacity: [0.4, 0] }}
                    transition={{
                      duration: 2.2,
                      repeat: Infinity,
                      delay: idx * 0.7,
                      ease: 'easeOut',
                    }}
                    className="absolute rounded-full border border-[#D99B26]/30 w-44 h-44"
                  />
                ))}
              </div>

              {/* Logo container with radial feather mask */}
              <motion.div
                initial={{ opacity: 0, y: 28, filter: 'blur(8px)' }}
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                transition={{ duration: 1.4, delay: 0.8, ease: [0.16, 1, 0.3, 1] }}
                className="relative w-28 h-28 sm:w-36 sm:h-36 rounded-3xl overflow-hidden shadow-2xl shadow-[#D99B26]/10 border border-[#D99B26]/20 bg-[#0D1520] p-2 flex items-center justify-center"
              >
                <img
                  src="/public/assets/aistudio/Minimalist_pen_nib_logo_symbol_50174034_8dbc3092.jpg"
                  alt="Awaaz Logo"
                  className="w-full h-full object-contain rounded-2xl"
                  style={{
                    maskImage: 'radial-gradient(circle at center, black 65%, transparent 95%)',
                    WebkitMaskImage: 'radial-gradient(circle at center, black 65%, transparent 95%)',
                  }}
                />
              </motion.div>

              {/* Wordmark Awaaz & Urdu آواز with staggered reveal */}
              <div className="space-y-2">
                <motion.h1
                  initial={{ opacity: 0, y: 12, filter: 'blur(6px)' }}
                  animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                  transition={{ duration: 1.0, delay: 2.2, ease: 'easeOut' }}
                  className="text-3xl sm:text-5xl font-bold tracking-tight text-white font-serif"
                >
                  Awaaz
                </motion.h1>

                <motion.div
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.8, delay: 2.6, ease: 'easeOut' }}
                >
                  <span className="font-urdu-ui text-xl sm:text-2xl text-[#D99B26] font-semibold">
                    آواز
                  </span>
                </motion.div>

                {/* Thin gold divider */}
                <motion.div
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 0.8, delay: 3.0, ease: 'easeOut' }}
                  className="w-24 h-[1px] bg-gradient-to-r from-transparent via-[#D99B26] to-transparent mx-auto my-3"
                />

                {/* Taglines */}
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.8, delay: 3.4, ease: 'easeOut' }}
                  className="space-y-1 text-sm sm:text-base text-slate-300 font-medium"
                >
                  <p>{t('Your voice, turned into action', 'آپ کی آواز، فوری عمل میں')}</p>
                </motion.div>
              </div>

              {/* Agent Nodes (6 subtle connected dots) */}
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 0.75 }}
                transition={{ duration: 0.8, delay: 4.0 }}
                className="flex items-center gap-3 pt-2"
              >
                {Array.from({ length: SPLASH_CONFIG.NODE_COUNT }).map((_, idx) => (
                  <div key={idx} className="flex items-center gap-3">
                    <span className="w-2 h-2 rounded-full bg-[#0D6E43] border border-[#D99B26]/60 animate-pulse" />
                    {idx < SPLASH_CONFIG.NODE_COUNT - 1 && (
                      <span className="w-4 h-[1px] bg-[#D99B26]/30" />
                    )}
                  </div>
                ))}
              </motion.div>
            </div>

            {/* Skip Button */}
            <div className="absolute bottom-6 right-6 z-20">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSkipRequested(true);
                  setPhase('landing');
                }}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs sm:text-sm font-semibold tracking-wide backdrop-blur-md border border-white/15 transition-colors cursor-pointer"
              >
                {t('Skip intro', 'اسکیپ کریں')}
              </button>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="landing-page"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.6, ease: 'easeOut' }}
            onAnimationComplete={handleFinish}
            className="flex-1 flex flex-col bg-[#0D1520] text-white"
          >
            {/* Sticky Header */}
            <header className="sticky top-0 z-40 bg-[#0D1520]/90 backdrop-blur-md border-b border-white/10">
              <div className="mx-auto max-w-7xl px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl overflow-hidden border border-[#D99B26]/30 bg-[#0D1520] p-1 flex items-center justify-center shrink-0">
                    <img
                      src="/public/assets/aistudio/Minimalist_pen_nib_logo_symbol_50174034_8dbc3092.jpg"
                      alt="Awaaz Logo"
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <span className="text-lg sm:text-xl font-bold tracking-tight text-white font-serif">
                    {t('Awaaz', 'آواز')}
                  </span>
                </div>

                <nav aria-label="Landing Navigation" className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-300">
                  <a href="#how-it-works" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
                    {t('How it works', 'طریقہ کار')}
                  </a>
                  <a href="#agents" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
                    {t('Agents', 'ایجنٹس')}
                  </a>
                  <a href="#safety" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
                    {t('Safety & Trust', 'حفاظت')}
                  </a>
                  <a href="#about" className="hover:text-white transition-colors whitespace-nowrap shrink-0">
                    {t('About', 'تعارف')}
                  </a>
                </nav>

                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={toggleTheme}
                    aria-label="Toggle theme"
                    className="min-h-[40px] w-10 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 flex items-center justify-center text-slate-300 transition-colors cursor-pointer"
                  >
                    {theme === 'dark' ? '☀️' : '🌙'}
                  </button>

                  <button
                    type="button"
                    onClick={onGoToDemo}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl border border-[#D99B26]/40 bg-white/5 hover:bg-white/10 text-[#D99B26] text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {t('Demo Mode', 'ڈیمو موڈ')}
                  </button>

                  <button
                    type="button"
                    onClick={onGoToHome}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0D6E43] hover:bg-[#095432] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-lg shadow-[#0D6E43]/30"
                  >
                    <span>{t('Speak your complaint', 'اپنی شکایت درج کریں')}</span>
                    <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </header>

            {/* Hero Section */}
            <section className="relative overflow-hidden py-16 sm:py-24 px-4 sm:px-6">
              <div
                aria-hidden="true"
                className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[700px] h-[700px] rounded-full bg-gradient-to-tr from-[#0D6E43]/15 via-[#D99B26]/10 to-transparent blur-3xl pointer-events-none"
              />

              <div className="relative mx-auto max-w-5xl text-center space-y-8">
                <div className="inline-flex items-center gap-2 rounded-full border border-[#D99B26]/30 bg-white/5 px-4 py-1.5 text-xs font-medium text-[#D99B26] backdrop-blur-md">
                  <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('AI-Powered Civic Assistant for Pakistan', 'پاکستان کے لیے ذہین شہری معاون')}</span>
                </div>

                <div className="space-y-4">
                  <h1 className="text-4xl sm:text-6xl xl:text-7xl font-bold tracking-tight text-white font-serif leading-[1.1]">
                    {t('Your voice, turned into action', 'آپ کی آواز، فوری عمل میں')}
                  </h1>
                  <p
                    dir={isUrdu ? 'rtl' : 'ltr'}
                    className={`font-urdu-ui text-xl sm:text-2xl text-[#D99B26] ${isUrdu ? '' : 'hidden'}`}
                  >
                    آواز — آپ کی آواز، فوری عمل میں
                  </p>
                </div>

                <p className="max-w-2xl mx-auto text-base sm:text-xl text-slate-300 leading-relaxed">
                  {t(
                    'Speak or type a problem in Urdu, Pashto or English. A team of AI agents prepares a clear, evidence-backed complaint for you to approve.',
                    'اردو، پشتو یا انگریزی میں اپنا مسئلہ بولیں یا ٹائپ کریں۔ اے آئی ایجنٹس کی ٹیم آپ کی منظوری کے لیے ایک واضح اور دستاویزی شکایت تیار کرتی ہے۔',
                  )}
                </p>

                <div className="flex flex-wrap items-center justify-center gap-4 pt-4">
                  <button
                    type="button"
                    onClick={onGoToHome}
                    className="min-h-[52px] rounded-2xl bg-[#0D6E43] hover:bg-[#095432] text-white px-7 py-3.5 text-base font-semibold inline-flex items-center gap-3 transition-transform active:scale-[0.98] cursor-pointer shadow-xl shadow-[#0D6E43]/30"
                  >
                    <Mic className="h-5 w-5 shrink-0" aria-hidden="true" />
                    <span>{t('Speak your complaint', 'اپنی شکایت درج کریں')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={onGoToDemo}
                    className="min-h-[52px] rounded-2xl border border-white/20 bg-white/5 hover:bg-white/10 text-white px-7 py-3.5 text-base font-semibold inline-flex items-center gap-2.5 transition-colors cursor-pointer backdrop-blur-md"
                  >
                    <span>{t('Try Demo Mode & Hotspots', 'ڈیمو موڈ اور ہاٹ اسپاٹس دیکھیں')}</span>
                    <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                  </button>
                </div>

                {/* Live status badge */}
                <div className="pt-8 flex items-center justify-center gap-2 text-xs text-slate-400">
                  <span className="w-2 h-2 rounded-full bg-[#0D6E43]" />
                  <span>{t('Awaaz Engine v2.4 · Secure & Citizen-Controlled', 'محفوظ اور شہری کے کنٹرول میں')}</span>
                </div>
              </div>
            </section>

            {/* How It Works Section */}
            <section id="how-it-works" className="border-t border-white/10 bg-[#0A1017] py-20 px-4 sm:px-6">
              <div className="mx-auto max-w-6xl space-y-12">
                <div className="text-center space-y-3 max-w-2xl mx-auto">
                  <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-white font-serif">
                    {t('How Awaaz Works in 4 Steps', 'آواز چار آسان مراحل میں کام کرتا ہے')}
                  </h2>
                  <p className="text-sm sm:text-base text-slate-300">
                    {t(
                      'From spoken words to a formal municipal letter in seconds.',
                      'بولے گئے الفاظ سے لے کر چند سیکنڈ میں باضابطہ میونسپل درخواست تک۔',
                    )}
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
                  {[
                    {
                      step: '01',
                      titleEn: 'Speak or Type',
                      titleUr: 'بولیں یا ٹائپ کریں',
                      descEn: 'Use free browser speech recognition in Urdu, Pashto or English.',
                      descUr: 'اردو، پشتو یا انگریزی میں مفت براؤزر اسپیچ استعمال کریں۔',
                    },
                    {
                      step: '02',
                      titleEn: 'Agent Pipeline',
                      titleUr: 'ایجنٹ پائپ لائن',
                      descEn: 'Intake, Triage, Evidence, Routing & Drafting agents process your report.',
                      descUr: 'انٹیک، ٹرائیج، شواہد، راؤٹنگ اور ڈرافٹنگ ایجنٹس آپ کی رپورٹ تیار کرتے ہیں۔',
                    },
                    {
                      step: '03',
                      titleEn: 'Review & Approve',
                      titleUr: 'جائزہ اور منظوری',
                      descEn: 'Inspect bilingual letters side by side. Nothing is ever sent automatically.',
                      descUr: 'اردو اور انگریزی مسودے ساتھ ساتھ دیکھیں۔ کچھ بھی خودکار نہیں بھیجا جاتا۔',
                    },
                    {
                      step: '04',
                      titleEn: 'Send & Follow Up',
                      titleUr: 'ارسال اور فالو اپ',
                      descEn: 'Copy text, download PDF, or use email handoff. Simulate follow-ups over time.',
                      descUr: 'متن کاپی کریں، پی ڈی ایف ڈاؤن لوڈ کریں، یا فالو اپ ایجنٹ استعمال کریں۔',
                    },
                  ].map((item, idx) => (
                    <div
                      key={idx}
                      className="rounded-2xl border border-white/10 bg-white/5 p-6 space-y-4 backdrop-blur-sm"
                    >
                      <span className="font-mono-tabular text-sm font-bold text-[#D99B26]">
                        {item.step}
                      </span>
                      <h3 className="text-lg font-bold text-white">
                        {isUrdu ? item.titleUr : item.titleEn}
                      </h3>
                      <p className="text-sm text-slate-300 leading-relaxed">
                        {isUrdu ? item.descUr : item.descEn}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* Meet the Agents Section */}
            <section id="agents" className="border-t border-white/10 py-20 px-4 sm:px-6">
              <div className="mx-auto max-w-6xl space-y-12">
                <div className="text-center space-y-3 max-w-2xl mx-auto">
                  <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-white font-serif">
                    {t('Meet the Specialized Agent Team', 'خصوصی ایجنٹس کی ٹیم سے ملیں')}
                  </h2>
                  <p className="text-sm sm:text-base text-slate-300">
                    {t(
                      'Each agent has strict factual rules and JSON validation guardrails.',
                      'ہر ایجنٹ سخت ضابطوں اور قواعد کے تحت کام کرتا ہے۔',
                    )}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {[
                    { name: 'Intake Agent', role: 'Transcribes voice & detects language.' },
                    { name: 'Triage Agent', role: 'Classifies category & urgency 1-4.' },
                    { name: 'Evidence Agent', role: 'Inspects photo facts and hazards.' },
                    { name: 'Routing Agent', role: 'Matches municipal department directory.' },
                    { name: 'Drafting Agent', role: 'Writes formal Urdu & English letters.' },
                    { name: 'Critic Agent', role: 'Audits claims for strict factual support.' },
                    { name: 'Follow-up Agent', role: 'Recommends reminders and escalations.' },
                    { name: 'Insights Agent', role: 'Summarizes area hotspots for councillors.' },
                  ].map((agent, idx) => (
                    <div
                      key={idx}
                      className="rounded-xl border border-white/10 bg-white/5 p-5 space-y-2 hover:border-[#0D6E43] transition-colors"
                    >
                      <h3 className="text-base font-bold text-white">{agent.name}</h3>
                      <p className="text-xs text-slate-300 leading-relaxed">{agent.role}</p>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* Trust and Safety Section */}
            <section id="safety" className="border-t border-white/10 bg-[#0A1017] py-20 px-4 sm:px-6">
              <div className="mx-auto max-w-4xl space-y-8">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#0D6E43] text-white flex items-center justify-center shrink-0">
                    <ShieldCheck className="h-6 w-6" />
                  </div>
                  <div>
                    <h2 className="text-2xl sm:text-3xl font-bold text-white font-serif">
                      {t('Trust, Privacy & Safety Commitments', 'رازداری اور حفاظت کے اصول')}
                    </h2>
                    <p className="text-sm text-slate-300">
                      {t('Built with citizen sovereignty at the core.', 'شہری کے بنیادی اختیار کے تحت بنایا گیا۔')}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm text-slate-300">
                  <div className="rounded-xl border border-white/10 bg-white/5 p-5 space-y-2">
                    <h3 className="font-bold text-white">
                      {t('AI Prepares, You Approve', 'اے آئی تیار کرتا ہے، آپ منظور کرتے ہیں')}
                    </h3>
                    <p className="leading-relaxed">
                      {t(
                        'Awaaz never sends anything automatically. Simulated submission means you review every word before sending.',
                        'آواز کبھی خودکار طور پر کچھ نہیں بھیجتا۔ آپ ہر لفظ کا خود جائزہ لیتے ہیں۔',
                      )}
                    </p>
                  </div>

                  <div className="rounded-xl border border-white/10 bg-white/5 p-5 space-y-2">
                    <h3 className="font-bold text-white">
                      {t('CNIC Masking & Privacy', 'شناختی کارڈ نمبر کی حفاظت')}
                    </h3>
                    <p className="leading-relaxed">
                      {t(
                        'CNIC-like number patterns are automatically detected and masked before saving.',
                        'شناختی کارڈ جیسے نمبر محفوظ ہونے سے پہلے خودکار طور پر چھپا دیے جاتے ہیں۔',
                      )}
                    </p>
                  </div>

                  <div className="rounded-xl border border-white/10 bg-white/5 p-5 space-y-2">
                    <h3 className="font-bold text-white">
                      {t('Emergency Situations', 'ہنگامی حالات')}
                    </h3>
                    <p className="leading-relaxed">
                      {t(
                        'If someone is in danger, please call Rescue 1122 or Police 15 immediately.',
                        'اگر کسی کی جان کو خطرہ ہے تو فوراً ریسکیو 1122 یا پولیس 15 پر کال کریں۔',
                      )}
                    </p>
                  </div>

                  <div className="rounded-xl border border-white/10 bg-white/5 p-5 space-y-2">
                    <h3 className="font-bold text-white">
                      {t('Quota Saver & Offline Fallback', 'کوٹا سیور اور آف لائن موڈ')}
                    </h3>
                    <p className="leading-relaxed">
                      {t(
                        'Optimized to use ≤ 3 AI calls with a smooth basic mode fallback when API quota is reached.',
                        'زیادہ سے زیادہ 3 اے آئی کالز اور کوٹا ختم ہونے پر خودکار بنیادی موڈ۔',
                      )}
                    </p>
                  </div>
                </div>
              </div>
            </section>

            {/* Footer */}
            <footer className="border-t border-white/10 bg-[#070C12] py-10 px-4 sm:px-6 text-sm text-slate-400">
              <div className="mx-auto max-w-7xl flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <span className="font-bold text-white font-serif">Awaaz</span>
                  <span>·</span>
                  <span>{t('Your voice, turned into action', 'آپ کی آواز، فوری عمل میں')}</span>
                </div>
                <p className="text-xs text-slate-500">
                  Built for the Agents of Change buildathon · © {new Date().getFullYear()} Awaaz
                </p>
              </div>
            </footer>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
