import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  BarChart3,
  Building2,
  Camera,
  CheckCircle2,
  Clock,
  FileText,
  Lock,
  Mic,
  Scale,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
} from 'lucide-react';
import { useUiLanguage } from '../lib/i18n.tsx';

interface AgentProfile {
  id: string;
  order: string;
  nameEn: string;
  nameUr: string;
  roleEn: string;
  roleUr: string;
  inputEn: string;
  inputUr: string;
  ruleEn: string;
  ruleUr: string;
  Icon: typeof Mic;
}

const AGENT_TEAM: AgentProfile[] = [
  {
    id: 'intake',
    order: '01',
    nameEn: 'Intake Agent',
    nameUr: 'انٹیک ایجنٹ',
    roleEn:
      'Transcribes voice or typed problems in Urdu, Pashto, English, or Roman Urdu, detects the language, and provides a faithful English translation.',
    roleUr:
      'آواز یا تحریر کو اردو، پشتو، انگریزی یا رومن اردو میں نقل کرتا ہے، زبان کی شناخت کرتا ہے اور درست انگریزی ترجمہ بناتا ہے۔',
    inputEn: 'Audio recording + typed text + area',
    inputUr: 'آواز کی ریکارڈنگ + تحریر + علاقہ',
    ruleEn: 'Never adds or alters user facts; flags unclear audio.',
    ruleUr: 'صارف کے حقائق میں کوئی اضافہ یا تبدیلی نہیں کرتا؛ غیر واضح آواز کی نشاندہی کرتا ہے۔',
    Icon: Mic,
  },
  {
    id: 'triage',
    order: '02',
    nameEn: 'Triage Agent',
    nameUr: 'ٹرائیج ایجنٹ',
    roleEn:
      'Classifies the civic category, sets urgency (1 to 4), detects life-safety hazards, and lists any missing details such as exact street or duration.',
    roleUr:
      'شہری مسئلے کی قسم متعین کرتا ہے، اہمیت (1 تا 4) طے کرتا ہے، فوری خطرات کی نشاندہی کرتا ہے اور ضروری اضافی تفصیلات پوچھتا ہے۔',
    inputEn: 'Original & English transcripts + area',
    inputUr: 'اصل اور انگریزی متن + علاقہ',
    ruleEn: 'Never guesses locations or unstated facts.',
    ruleUr: 'کبھی غیر مصدقہ مقام یا تفصیلات کا اندازہ نہیں لگاتا۔',
    Icon: SlidersHorizontal,
  },
  {
    id: 'evidence',
    order: '03',
    nameEn: 'Evidence Agent',
    nameUr: 'شواہد ایجنٹ',
    roleEn:
      'Runs only when you attach a photo. Lists clearly visible facts and hazards while explicitly noting what cannot be determined from the image.',
    roleUr:
      'صرف تصویر شامل کرنے کی صورت میں کام کرتا ہے۔ تصویر میں واضح حقائق اور خطرات بیان کرتا ہے اور غیر واضح امور الگ لکھتا ہے۔',
    inputEn: 'Uploaded photo + complaint context',
    inputUr: 'اپ لوڈ کی گئی تصویر + شکایت کا سیاق و سباق',
    ruleEn: 'Never reads faces, license plates, or private documents.',
    ruleUr: 'چہرے، نمبر پلیٹ یا نجی دستاویزات نہیں پڑھتا۔',
    Icon: Camera,
  },
  {
    id: 'routing',
    order: '04',
    nameEn: 'Routing Agent',
    nameUr: 'راؤٹنگ ایجنٹ',
    roleEn:
      'Selects the single best municipal department strictly from the verified directory and gives a one-sentence explanation plus an alternative when ambiguous.',
    roleUr:
      'فراہم کردہ ڈائریکٹری میں سے موزوں ترین محکمہ منتخب کرتا ہے اور ایک جملے میں وجہ یا متبادل محکمہ بتاتا ہے۔',
    inputEn: 'Triage classification + area + department directory',
    inputUr: 'ٹرائیج نتیجہ + علاقہ + محکموں کی فہرست',
    ruleEn: 'Never invents departments or contact numbers.',
    ruleUr: 'خود سے کوئی محکمہ یا رابطہ نمبر نہیں بناتا۔',
    Icon: Building2,
  },
  {
    id: 'drafting',
    order: '05',
    nameEn: 'Drafting Agent',
    nameUr: 'ڈرافٹنگ ایجنٹ',
    roleEn:
      'Writes a formal, respectful complaint letter in both Urdu and English under 200 words using your reference number and confirmed facts.',
    roleUr:
      'حوالہ نمبر اور مصدقہ حقائق کی بنیاد پر اردو اور انگریزی دونوں زبانوں میں 200 الفاظ سے کم باوقار اور رسمی درخواست تیار کرتا ہے۔',
    inputEn: 'Transcript + triage + evidence + department',
    inputUr: 'متن + ٹرائیج + شواہد + متعلقہ محکمہ',
    ruleEn: 'Leaves out unknown details instead of guessing.',
    ruleUr: 'نامعلوم تفصیلات کے بارے میں خود سے کچھ نہیں لکھتا۔',
    Icon: FileText,
  },
  {
    id: 'critic',
    order: '06',
    nameEn: 'Critic Agent',
    nameUr: 'نقاد (کریٹک) ایجنٹ',
    roleEn:
      'Audits the drafted Urdu and English letters against every input for unsupported claims, parity, tone, and department fit—revising up to 1 round.',
    roleUr:
      'تیار شدہ اردو اور انگریزی مسودوں کی حقائق، یکسانیت، شائستہ لہجے اور محکمے کی مطابقت کے لیے جانچ اور زیادہ سے زیادہ 1 بار اصلاح کرتا ہے۔',
    inputEn: 'All prior outputs + Urdu & English drafts',
    inputUr: 'تمام پچھلے مراحل + اردو اور انگریزی مسودے',
    ruleEn: 'Flags remaining issues plainly for the citizen.',
    ruleUr: 'باقی رہ جانے والے نکات شہری کے سامنے واضح رکھتا ہے۔',
    Icon: Scale,
  },
  {
    id: 'followup',
    order: '07',
    nameEn: 'Follow-up Agent',
    nameUr: 'فالو اپ ایجنٹ',
    roleEn:
      'Evaluates days elapsed without resolution and recommends whether to wait, send a polite reminder, or draft a Level 2 escalation in Urdu and English.',
    roleUr:
      'گزرے ہوئے دنوں کے مطابق فیصلہ کرتا ہے کہ انتظار کیا جائے، شائستہ یاددہانی بھیجی جائے یا اعلیٰ سطح پر شکایت کی جائے۔',
    inputEn: 'Complaint record + timeline + days elapsed',
    inputUr: 'شکایت کا ریکارڈ + ٹائم لائن + گزرے دن',
    ruleEn: 'Drafts require explicit citizen approval before use.',
    ruleUr: 'ہر یاددہانی یا اعلیٰ سطح کا مسودہ شہری کی منظوری کا پابند ہے۔',
    Icon: Clock,
  },
  {
    id: 'insights',
    order: '08',
    nameEn: 'Insights Agent',
    nameUr: 'بصیرت ایجنٹ',
    roleEn:
      'Aggregates complaints across neighborhoods to highlight the top 3 repeating area-and-category clusters in a short bilingual briefing for councillors.',
    roleUr:
      'علاقوں اور اقسام کے لحاظ سے شکایات جمع کر کے کونسلرز کے لیے اردو اور انگریزی میں مختصر حقائق پر مبنی بریفنگ تیار کرتا ہے۔',
    inputEn: 'Aggregated complaint counts only',
    inputUr: 'صرف مجموعی اعداد و شمار',
    ruleEn: 'Uses strictly provided counts; never speculates causes.',
    ruleUr: 'صرف فراہم کردہ اعداد استعمال کرتا ہے؛ وجوہات پر قیاس نہیں کرتا۔',
    Icon: BarChart3,
  },
];

export function AboutPage({ onReplayIntro }: { onReplayIntro?: () => void }) {
  const { isUrdu, t } = useUiLanguage();

  const pipelineStages = [
    {
      stepEn: 'Citizen Input',
      stepUr: 'شہری کا بیان',
      descEn: 'Voice, text, area & optional photo',
      descUr: 'آواز، تحریر، علاقہ اور تصویر',
      Icon: Mic,
      highlight: false,
    },
    {
      stepEn: '1. Intake & 2. Triage',
      stepUr: '1. انٹیک اور 2. ٹرائیج',
      descEn: 'Transcribe, translate & classify risk',
      descUr: 'نقل، ترجمہ اور اہمیت کا تعین',
      Icon: SlidersHorizontal,
      highlight: false,
    },
    {
      stepEn: '3. Evidence & 4. Routing',
      stepUr: '3. شواہد اور 4. راؤٹنگ',
      descEn: 'Inspect photo & match department',
      descUr: 'تصویر کا جائزہ اور محکمے کا انتخاب',
      Icon: Building2,
      highlight: false,
    },
    {
      stepEn: '5. Drafting & 6. Critic',
      stepUr: '5. ڈرافٹنگ اور 6. کریٹک',
      descEn: 'Bilingual letters audited ≤ 1 round',
      descUr: 'اردو اور انگریزی مسودوں کی جانچ',
      Icon: Scale,
      highlight: false,
    },
    {
      stepEn: 'Citizen Approval Gate',
      stepUr: 'شہری کی حتمی منظوری',
      descEn: 'You edit, approve & send yourself',
      descUr: 'آپ ترمیم، منظوری اور ارسال خود کرتے ہیں',
      Icon: UserCheck,
      highlight: true,
    },
  ];

  return (
    <div className="space-y-8 sm:space-y-10">
      {/* Hero Section */}
      <section className="border-b border-[#DCE6DF] pb-6 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <h1 className="text-2xl sm:text-3xl xl:text-4xl font-bold tracking-tight text-[#112218]">
              {t('About Awaaz', 'آواز کے بارے میں')}
            </h1>
            <p className="text-base sm:text-lg xl:text-xl text-[#4A5D50] leading-relaxed">
              {t(
                'Awaaz helps residents across Pakistan turn spoken or written neighborhood problems into clear, polite Urdu and English civic complaints—while keeping every decision under citizen control.',
                'آواز پاکستان بھر کے شہریوں کو اپنی بولی یا لکھی ہوئی محلے کی شکایات کو صاف، شائستہ اردو اور انگریزی درخواستوں میں بدلنے میں مدد دیتا ہے—جبکہ ہر حتمی فیصلہ شہری کے اختیار میں رہتا ہے۔',
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <p className="text-sm font-semibold text-[#0D6E43] shrink-0">
              {t(
                'Your voice, turned into action',
                'آپ کی آواز، فوری عمل میں',
              )}
            </p>
            {onReplayIntro && (
              <button
                type="button"
                onClick={onReplayIntro}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-[#C9D8CE] bg-white hover:bg-[#F2F7F4] text-xs font-semibold text-[#0D6E43] cursor-pointer"
              >
                {t('Replay intro', 'تعارف دوبارہ دیکھیں')}
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Pipeline Diagram */}
      <section className="bg-white border border-[#DCE6DF] rounded-2xl p-5 sm:p-7 space-y-6">
        <div className="space-y-1">
          <h2 className="text-lg sm:text-xl xl:text-2xl font-bold text-[#112218]">
            {t('How the Awaaz Pipeline Works', 'آواز کا نظام کیسے کام کرتا ہے')}
          </h2>
          <p className="text-sm sm:text-base text-[#4A5D50]">
            {t(
              'Every complaint passes through sequential verification steps before you decide whether to approve and send it.',
              'ہر شکایت ترتیب وار جانچ کے مراحل سے گزرتی ہے، جس کے بعد آپ اسے منظور یا مسترد کرنے کا فیصلہ کرتے ہیں۔',
            )}
          </p>
        </div>

        {/* Visual Flow Diagram: Vertical on Phone, Connected Horizontal on Desktop/Projector */}
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-3 sm:gap-4 items-stretch">
          {pipelineStages.map((stage, idx) => {
            const Icon = stage.Icon;
            const isLast = idx === pipelineStages.length - 1;
            return (
              <div
                key={stage.stepEn}
                className="flex flex-col lg:flex-row items-stretch gap-2"
              >
                <div
                  className={`flex-1 rounded-xl border p-4 flex flex-col justify-between gap-3 ${
                    stage.highlight
                      ? 'border-[#7CC79C] bg-[#ECF7F0]'
                      : 'border-[#DCE6DF] bg-[#F8FAF8]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 ${
                        stage.highlight
                          ? 'bg-[#0D6E43] text-white'
                          : 'bg-[#E1F0E7] text-[#0D6E43]'
                      }`}
                    >
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <span className="font-mono-tabular text-xs font-semibold text-[#4A5D50]">
                      0{idx + 1}
                    </span>
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-sm sm:text-base font-bold text-[#112218]">
                      {isUrdu ? stage.stepUr : stage.stepEn}
                    </h3>
                    <p className="text-xs sm:text-sm text-[#394D40] leading-relaxed">
                      {isUrdu ? stage.descUr : stage.descEn}
                    </p>
                  </div>
                </div>

                {!isLast && (
                  <div
                    className="flex items-center justify-center py-0.5 lg:py-0 text-[#0D6E43]"
                    aria-hidden="true"
                  >
                    <ArrowDown className="h-4 w-4 lg:hidden" />
                    <ArrowRight
                      className={`hidden lg:block h-4 w-4 shrink-0 ${
                        isUrdu ? 'rotate-180' : ''
                      }`}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Post-Approval Loop Note */}
        <div className="rounded-xl border border-[#DCE6DF] bg-[#F4F8F5] px-4 py-3.5 flex flex-col gap-1.5 text-xs sm:text-sm text-[#2A4A36]">
          <span>
            {t(
              'To save resources, some agents run as roles inside one optimized call.',
              'وسائل بچانے کے لیے کچھ ایجنٹس ایک ہی بہتر کال کے اندر کرداروں کے طور پر کام کرتے ہیں۔',
            )}
          </span>
          <span>
            {t(
              'After submission, the Follow-up Agent checks progress (+3, +7, +14 days demo) and the Insights Agent summarizes neighborhood patterns for councillors.',
              'ارسال کے بعد فالو اپ ایجنٹ پیشرفت کا جائزہ لیتا ہے (+3، +7، +14 دن ڈیمو) اور بصیرت ایجنٹ کونسلرز کے لیے علاقائی رجحانات کا خلاصہ بناتا ہے۔',
            )}
          </span>
        </div>
      </section>

      {/* Limits & Human Control Safeguards */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
        <div className="bg-[#FFFBF4] border border-[#E6C596] rounded-2xl p-5 sm:p-6 space-y-2.5">
          <div className="flex items-center gap-2.5 text-[#92400E]">
            <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
            <h2 className="text-base sm:text-lg font-bold">
              {t('AI Can Make Mistakes', 'مصنوعی ذہانت غلطی کر سکتی ہے')}
            </h2>
          </div>
          <p className="text-sm sm:text-base text-[#5C3A12] leading-relaxed">
            {t(
              'Voice transcripts, translations, urgency scores, and photo notes may occasionally miss local context or mishear words. Always double-check names, streets, and details.',
              'آواز کی نقل، ترجمہ، اہمیت کی درجہ بندی اور تصویر کے مشاہدات میں بعض اوقات غلطی ہو سکتی ہے۔ گلی، مقام اور تفصیلات کی خود تصدیق ضرور کریں۔',
            )}
          </p>
        </div>

        <div className="bg-[#ECF7F0] border border-[#9CD5B5] rounded-2xl p-5 sm:p-6 space-y-2.5">
          <div className="flex items-center gap-2.5 text-[#084D2E]">
            <ShieldCheck className="h-5 w-5 shrink-0" aria-hidden="true" />
            <h2 className="text-base sm:text-lg font-bold">
              {t(
                'The Citizen Approves Everything',
                'ہر فیصلہ شہری کی منظوری سے ہوتا ہے',
              )}
            </h2>
          </div>
          <p className="text-sm sm:text-base text-[#1B422C] leading-relaxed">
            {t(
              'Awaaz never sends a complaint, reminder, or escalation on its own. You review, edit, or discard every draft and choose how to send it through official channels.',
              'آواز خودکار طور پر کوئی شکایت، یاددہانی یا اعلیٰ سطح کی درخواست نہیں بھیجتا۔ آپ ہر مسودہ دیکھ کر، ترمیم کر کے اور منظور کر کے خود سرکاری چینل پر بھیجتے ہیں۔',
            )}
          </p>
        </div>

        <div className="bg-white border border-[#DCE6DF] rounded-2xl p-5 sm:p-6 space-y-2.5">
          <div className="flex items-center gap-2.5 text-[#0D6E43]">
            <Lock className="h-5 w-5 shrink-0" aria-hidden="true" />
            <h2 className="text-base sm:text-lg font-bold">
              {t('Privacy & Demo Scope', 'رازداری اور ڈیمو کی حدود')}
            </h2>
          </div>
          <p className="text-sm sm:text-base text-[#394D40] leading-relaxed">
            {t(
              'Photos and voice are used only to prepare your complaint, and CNIC-like number patterns are automatically masked before saving. Department contacts are demo data—verify real numbers before use.',
              'تصاویر اور آواز صرف شکایت تیار کرنے کے لیے استعمال ہوتی ہیں اور شناختی کارڈ نمبر جیسے پیٹرن محفوظ ہونے سے پہلے خودکار طور پر چھپا دیے جاتے ہیں۔ محکموں کے رابطہ نمبر ڈیمو ہیں۔',
            )}
          </p>
        </div>
      </section>

      {/* Agent Team Cards */}
      <section className="space-y-4">
        <div className="space-y-1">
          <h2 className="text-xl sm:text-2xl font-bold text-[#112218]">
            {t('Meet the 8-Agent Team', '8 خصوصی ایجنٹس کی ٹیم')}
          </h2>
          <p className="text-sm sm:text-base text-[#4A5D50]">
            {t(
              'Each agent handles one focused job with strict factual rules and JSON schema checks.',
              'ہر ایجنٹ سخت حقائق اور JSON جانچ کے اصولوں کے تحت ایک مخصوص کام انجام دیتا ہے۔',
            )}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5">
          {AGENT_TEAM.map((agent) => {
            const Icon = agent.Icon;
            return (
              <article
                key={agent.id}
                className="bg-white border border-[#DCE6DF] rounded-2xl p-5 sm:p-6 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-xl bg-[#E1F0E7] text-[#0D6E43] flex items-center justify-center shrink-0">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div>
                      <p className="font-mono-tabular text-xs font-semibold text-[#4A5D50]">
                        {t(`Agent ${agent.order}`, `ایجنٹ ${agent.order}`)}
                      </p>
                      <h3 className="text-base sm:text-lg font-bold text-[#112218]">
                        {isUrdu ? agent.nameUr : agent.nameEn}
                      </h3>
                    </div>
                  </div>
                  <CheckCircle2
                    className="h-4 w-4 text-[#0D6E43] shrink-0 mt-1"
                    aria-hidden="true"
                  />
                </div>

                <p className="text-sm sm:text-base text-[#273A2E] leading-relaxed">
                  {isUrdu ? agent.roleUr : agent.roleEn}
                </p>

                <div className="border-t border-[#E6EEE8] pt-3 space-y-1 text-xs sm:text-sm text-[#4A5D50]">
                  <p>
                    <strong className="font-semibold text-[#112218]">
                      {t('Reads:', 'ان پٹ:')}
                    </strong>{' '}
                    {isUrdu ? agent.inputUr : agent.inputEn}
                  </p>
                  <p>
                    <strong className="font-semibold text-[#084D2E]">
                      {t('Guardrail:', 'حدود:')}
                    </strong>{' '}
                    {isUrdu ? agent.ruleUr : agent.ruleEn}
                  </p>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
