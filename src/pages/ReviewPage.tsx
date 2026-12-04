import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  Edit3,
  Loader2,
  Mail,
  Printer,
  Save,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { ComplaintRecord, Department } from '../types/complaint.ts';
import {
  StatusLabel,
  UrgencyText,
  formatCategoryLabel,
} from '../components/StatusLabel.tsx';
import { formatTimestamp } from '../lib/format.ts';
import { runCritic } from '../lib/api.ts';
import { useUiLanguage } from '../lib/i18n.tsx';

interface ReviewPageProps {
  complaints: ComplaintRecord[];
  departments: Department[];
  selectedComplaintId: string | null;
  onSelectComplaint: (id: string) => void;
  onUpdateComplaint: (
    id: string,
    patch: Partial<ComplaintRecord> & { eventNote?: string },
  ) => Promise<void>;
  onReplaceComplaint: (updated: ComplaintRecord) => void;
  onDeleteComplaint: (id: string) => Promise<void>;
  onOpenComplaints: () => void;
}

export function ReviewPage({
  complaints,
  departments,
  selectedComplaintId,
  onSelectComplaint,
  onUpdateComplaint,
  onReplaceComplaint,
  onDeleteComplaint,
  onOpenComplaints,
}: ReviewPageProps) {
  const { uiLang, t } = useUiLanguage();
  const active =
    complaints.find((c) => c.id === selectedComplaintId) || complaints[0] || null;

  const [isEditing, setIsEditing] = useState(false);
  const [subjectEn, setSubjectEn] = useState('');
  const [bodyEn, setBodyEn] = useState('');
  const [subjectUr, setSubjectUr] = useState('');
  const [bodyUr, setBodyUr] = useState('');

  const [isSaving, setIsSaving] = useState(false);
  const [isReauditing, setIsReauditing] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [isDiscarding, setIsDiscarding] = useState(false);

  const [feedback, setFeedback] = useState<{
    tone: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);
  const [copiedText, setCopiedText] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);

  useEffect(() => {
    if (active) {
      setSubjectEn(active.drafting?.subject_en || '');
      setBodyEn(active.drafting?.body_en || active.draft_en);
      setSubjectUr(active.drafting?.subject_ur || '');
      setBodyUr(active.drafting?.body_ur || active.draft_ur);
      setIsEditing(false);
      setConfirmDiscard(false);
      setFeedback(null);
      setCopiedText(false);
      setShowConfirmation(active.status === 'sent_simulated');
    }
  }, [active?.id]);

  useEffect(() => {
    if (active) {
      setSubjectEn(active.drafting?.subject_en || '');
      setBodyEn(active.drafting?.body_en || active.draft_en);
      setSubjectUr(active.drafting?.subject_ur || '');
      setBodyUr(active.drafting?.body_ur || active.draft_ur);
    }
  }, [
    active?.draft_en,
    active?.draft_ur,
    active?.drafting?.subject_en,
    active?.drafting?.body_en,
    active?.drafting?.subject_ur,
    active?.drafting?.body_ur,
  ]);

  if (!active) {
    return (
      <div className="bg-white border border-[#DCE6DF] rounded-2xl p-8 text-center space-y-2">
        <h1 className="text-xl font-bold text-[#112218]">
          {t('No complaints to review', 'جائزے کے لیے کوئی شکایت موجود نہیں')}
        </h1>
        <p className="text-sm sm:text-base text-[#4A5D50]">
          {t(
            'Create a new complaint on the Home screen to inspect its Urdu and English drafts here.',
            'اردو اور انگریزی مسودے دیکھنے کے لیے ہوم اسکرین سے نئی شکایت درج کریں۔',
          )}
        </p>
      </div>
    );
  }

  const department = active.department_id
    ? departments.find((d) => d.id === active.department_id)
    : undefined;
  const alternativeDept = active.routing?.alternative_id
    ? departments.find((d) => d.id === active.routing?.alternative_id)
    : undefined;
  const refNo = active.drafting?.reference_no || active.reference_no || active.id;

  const formattedPlainText = [
    `Reference: ${refNo}`,
    `Area: ${active.area}`,
    active.location
      ? `Location: ${active.location.address || `${active.location.lat}, ${active.location.lng}`} (${active.location.map_link})`
      : null,
    `Department: ${department ? `${department.name_en} (${department.name_ur})` : 'Concerned Civic Authority'}`,
    '',
    '--- ENGLISH COMPLAINT ---',
    subjectEn ? `Subject: ${subjectEn}` : null,
    bodyEn,
    '',
    '--- URDU COMPLAINT (اردو) ---',
    subjectUr ? `عنوان: ${subjectUr}` : null,
    bodyUr,
  ]
    .filter((line) => line !== null)
    .join('\n');

  const mailtoSubject = encodeURIComponent(
    `[${refNo}] ${subjectEn || `Civic Complaint — ${active.area}`}`,
  );
  const mailtoBody = encodeURIComponent(formattedPlainText.slice(0, 1800));
  const mailtoHref = `mailto:?subject=${mailtoSubject}&body=${mailtoBody}`;

  async function handleSaveEditsAndRecheck() {
    if (!active) return;
    setIsSaving(true);
    setFeedback(null);

    const trimmedSubEn = subjectEn.trim();
    const trimmedBodyEn = bodyEn.trim();
    const trimmedSubUr = subjectUr.trim();
    const trimmedBodyUr = bodyUr.trim();

    try {
      await onUpdateComplaint(active.id, {
        drafting: {
          reference_no: refNo,
          subject_en: trimmedSubEn,
          body_en: trimmedBodyEn,
          subject_ur: trimmedSubUr,
          body_ur: trimmedBodyUr,
        },
        draft_en: trimmedSubEn
          ? `Subject: ${trimmedSubEn}\n\n${trimmedBodyEn}`
          : trimmedBodyEn,
        draft_ur: trimmedSubUr
          ? `عنوان: ${trimmedSubUr}\n\n${trimmedBodyUr}`
          : trimmedBodyUr,
        eventNote: 'Urdu and English drafts edited by citizen',
      });
    } catch (err) {
      setIsSaving(false);
      setFeedback({
        tone: 'error',
        text:
          err instanceof Error
            ? err.message
            : t('Unable to save edits.', 'ترامیم محفوظ نہیں ہو سکیں۔'),
      });
      return;
    }

    setIsSaving(false);
    setIsEditing(false);
    setIsReauditing(true);

    try {
      const audited = await runCritic(active.id);
      onReplaceComplaint(audited);
      setFeedback({
        tone: audited.critic?.verdict === 'pass' ? 'success' : 'warning',
        text:
          audited.critic?.verdict === 'pass'
            ? t(
                'Edits saved and verified by the Critic Agent.',
                'ترامیم محفوظ ہو گئیں اور نقاد ایجنٹ نے تصدیق کر دی۔',
              )
            : t(
                'Edits saved and re-checked by the Critic Agent. See Critic notes below.',
                'ترامیم محفوظ ہو گئیں اور نقاد ایجنٹ نے دوبارہ جانچ کی۔ نیچے نوٹس دیکھیں۔',
              ),
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : t('Critic re-check failed.', 'نقاد ایجنٹ کی دوبارہ جانچ ناکام رہی۔');
      setFeedback({
        tone: 'warning',
        text: t(
          `Your edits were saved, but the Critic Agent could not re-audit right now: ${msg}`,
          `آپ کی ترامیم محفوظ ہو گئی ہیں، لیکن نقاد ایجنٹ اس وقت دوبارہ جانچ نہیں کر سکا: ${msg}`,
        ),
      });
    } finally {
      setIsReauditing(false);
    }
  }

  async function handleApprove() {
    if (!active) return;
    setIsSaving(true);
    setFeedback(null);
    setConfirmDiscard(false);
    try {
      await onUpdateComplaint(active.id, {
        status: 'sent_simulated',
        eventNote: `Approved by citizen — simulated submission prepared for ${
          department?.name_en || 'official channel'
        }`,
      });
      setShowConfirmation(true);
    } catch (err) {
      setFeedback({
        tone: 'error',
        text:
          err instanceof Error
            ? err.message
            : t('Unable to approve complaint.', 'شکایت منظور نہیں ہو سکی۔'),
      });
    } finally {
      setIsSaving(false);
    }
  }

  async function handleConfirmDiscard() {
    if (!active) return;
    setIsDiscarding(true);
    setFeedback(null);
    try {
      await onDeleteComplaint(active.id);
      setConfirmDiscard(false);
    } catch (err) {
      setFeedback({
        tone: 'error',
        text:
          err instanceof Error
            ? err.message
            : t('Unable to discard complaint.', 'شکایت حذف نہیں ہو سکی۔'),
      });
    } finally {
      setIsDiscarding(false);
    }
  }

  async function handleCopyText() {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(formattedPlainText);
      } else {
        const ta = document.createElement('textarea');
        ta.value = formattedPlainText;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedText(true);
      window.setTimeout(() => setCopiedText(false), 2500);
    } catch {
      setFeedback({
        tone: 'error',
        text: t(
          'Clipboard copy was blocked by the browser. You can still select and copy the text below.',
          'براؤزر نے کاپی کرنے کی اجازت نہیں دی۔ آپ نیچے سے متن خود منتخب کر کے کاپی کر سکتے ہیں۔',
        ),
      });
    }
  }

  function handlePrintOrPdf() {
    window.print();
  }

  return (
    <div className="space-y-6">
      {/* Header & Complaint Picker */}
      <div className="no-print flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-[#DCE6DF] pb-5">
        <div className="space-y-1.5">
          <h1 className="text-2xl sm:text-3xl xl:text-4xl font-bold tracking-tight text-[#112218]">
            {t('Complaint Review', 'شکایت کا جائزہ')}
          </h1>
          <p className="text-sm sm:text-base xl:text-lg text-[#4A5D50]">
            {t(
              'Review your bilingual complaint letters, evidence, department routing, and Critic audit before approving.',
              'منظوری سے پہلے اپنے اردو اور انگریزی مسودے، شواہد، محکمہ اور نقاد ایجنٹ کے نوٹس دیکھیں۔',
            )}
          </p>
        </div>

        <select
          aria-label={t('Choose complaint to review', 'جائزے کے لیے شکایت منتخب کریں')}
          value={active.id}
          onChange={(e) => onSelectComplaint(e.target.value)}
          className="min-h-[44px] w-full sm:w-auto max-w-full rounded-xl border border-[#C9D8CE] bg-white px-3.5 py-2 text-sm font-medium text-[#112218] focus:border-[#0D6E43] focus:outline-none"
        >
          {complaints.map((c) => (
            <option key={c.id} value={c.id}>
              {c.reference_no || c.id} · {c.area} ({c.status})
            </option>
          ))}
        </select>
      </div>

      {/* Confirmation & Official Handoff Screen */}
      {showConfirmation && (
        <section
          aria-label={t(
            'Approval confirmation and handoff options',
            'منظوری کی تصدیق اور ارسال کے اختیارات',
          )}
          className="no-print bg-[#ECF7F0] border-2 border-[#7CC79C] rounded-2xl p-5 sm:p-8 space-y-6"
        >
          <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
            <div className="flex items-start gap-4">
              <div className="h-12 w-12 rounded-full bg-[#0D6E43] text-white flex items-center justify-center shrink-0">
                <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-bold uppercase tracking-wider text-[#0D6E43]">
                  {t('Ready for Citizen Handoff', 'شہری کے ارسال کے لیے تیار')}
                </p>
                <h2 className="text-xl sm:text-2xl font-bold text-[#112218]">
                  {t('Reference No:', 'حوالہ نمبر:')}{' '}
                  <span dir="ltr" className="font-mono-tabular">
                    {refNo}
                  </span>
                </h2>
                <p className="text-sm sm:text-base font-medium text-[#1F3A2A]">
                  {t(
                    'Simulated submission. Awaaz prepares your complaint; you send it through the official channel.',
                    'سمولیٹڈ جمع کروائی۔ آواز آپ کی شکایت تیار کرتا ہے؛ آپ اسے سرکاری چینل کے ذریعے خود بھیجتے ہیں۔',
                  )}
                </p>
              </div>
            </div>

            <StatusLabel status={active.status} />
          </div>

          <div className="bg-white border border-[#C8E4D3] rounded-xl p-4 text-sm space-y-1">
            <p className="font-semibold text-[#112218]">
              {t('Target Department:', 'متعلقہ محکمہ:')}{' '}
              {department
                ? department.name_en
                : t('Concerned Civic Authority', 'متعلقہ شہری ادارہ')}
            </p>
            {department && (
              <p
                dir="rtl"
                lang="ur"
                className="font-urdu-ui text-base text-[#0D6E43] text-right"
              >
                {department.name_ur}
              </p>
            )}
            <p className="text-xs text-[#4A5D50]">
              {t('Official contact:', 'سرکاری رابطہ:')}{' '}
              <span dir="ltr">{department?.contact || 'demo contact'}</span> ·{' '}
              {t('Level 2 escalation:', 'دوسری سطح کا ادارہ:')}{' '}
              {department?.escalation_level_2 || 'District Civic Cell'}
            </p>
          </div>

          {/* 3 Handoff Options */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={handleCopyText}
              className="min-h-[48px] rounded-xl bg-[#0D6E43] hover:bg-[#095432] text-white px-4 py-3 text-sm sm:text-base font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              {copiedText ? (
                <>
                  <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{t('Copied Text', 'کاپی ہو گیا')}</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{t('Copy text', 'متن کاپی کریں')}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handlePrintOrPdf}
              className="min-h-[48px] rounded-xl border border-[#0D6E43] bg-white hover:bg-[#F1F9F4] text-[#0D6E43] px-4 py-3 text-sm sm:text-base font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Printer className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('Download PDF / Print', 'پی ڈی ایف / پرنٹ')}</span>
            </button>

            <a
              href={mailtoHref}
              className="min-h-[48px] rounded-xl border border-[#C9D8CE] bg-white hover:bg-[#F4F8F5] text-[#112218] px-4 py-3 text-sm sm:text-base font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Mail className="h-4 w-4 text-[#0D6E43] shrink-0" aria-hidden="true" />
              <span>{t('Open email draft', 'ای میل مسودہ کھولیں')}</span>
            </a>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#CBE7D5] pt-4">
            <button
              type="button"
              onClick={onOpenComplaints}
              className="min-h-[44px] rounded-xl border border-[#C9D8CE] bg-white hover:bg-[#F4F8F5] text-[#112218] px-4 py-2 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <ClipboardList className="h-4 w-4 text-[#0D6E43] shrink-0" aria-hidden="true" />
              <span>{t('View in My Complaints', 'میری شکایات میں دیکھیں')}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowConfirmation(false);
                setIsEditing(true);
              }}
              className="min-h-[44px] rounded-xl text-[#0D6E43] hover:bg-[#E1F2E7] px-4 py-2 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <Edit3 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('Edit Draft & Re-check', 'مسودے میں ترمیم کریں')}</span>
            </button>
          </div>
        </section>
      )}

      {/* Print-only Header Banner */}
      <div className="hidden print-only border-b border-black pb-3 mb-4">
        <h2 className="text-xl font-bold">Awaaz Civic Complaint — {refNo}</h2>
        <p className="text-sm">
          Area: {active.area} · Department:{' '}
          {department ? department.name_en : 'Concerned Civic Authority'} · Date:{' '}
          {formatTimestamp(active.created_at)}
        </p>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          role="status"
          className={`no-print rounded-xl border px-4 py-3 text-sm font-medium ${
            feedback.tone === 'error'
              ? 'border-[#E7B7B7] bg-[#FDF2F2] text-[#8B1E1E]'
              : feedback.tone === 'warning'
                ? 'border-[#F3D19E] bg-[#FFFBEB] text-[#92400E]'
                : 'border-[#BBE0CB] bg-[#E8F5EE] text-[#084D2E]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Re-auditing Critic Progress Banner */}
      {isReauditing && (
        <div className="no-print rounded-xl border border-[#9CD5B5] bg-[#EEF7F1] px-4 py-3 flex items-center gap-3 text-sm font-semibold text-[#0D6E43]">
          <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
          <span>
            {t(
              'Re-running Critic Agent on your edited draft…',
              'آپ کے ترمیم شدہ مسودے پر نقاد ایجنٹ دوبارہ جانچ کر رہا ہے…',
            )}
          </span>
        </div>
      )}

      {/* Metadata, Chosen Department + Routing Reason, and Critic Notes */}
      <div className="print-clean-card bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 text-sm text-[#4A5D50]">
            <span dir="ltr" className="font-mono-tabular font-semibold text-[#112218]">
              {refNo}
            </span>
            <span aria-hidden="true">·</span>
            <span>{active.area}</span>
            <span aria-hidden="true">·</span>
            <span>{formatCategoryLabel(active.category, uiLang)}</span>
            <span aria-hidden="true">·</span>
            <UrgencyText urgency={active.urgency} />
            <span aria-hidden="true">·</span>
            <span dir="ltr" className="font-mono-tabular text-xs">
              {formatTimestamp(active.created_at)}
            </span>
          </div>
          <StatusLabel status={active.status} />
        </div>

        {/* Chosen Department + Routing Reason */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-[#E6EEE8] pt-4 text-sm">
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#4A5D50]">
              <Building2 className="h-3.5 w-3.5 text-[#0D6E43]" aria-hidden="true" />
              <span>
                {t(
                  'Chosen Department & Routing Reason',
                  'منتخب محکمہ اور انتخاب کی وجہ',
                )}
              </span>
            </div>
            <p className="text-base font-semibold text-[#112218]">
              {department
                ? department.name_en
                : active.department_id === null
                  ? t(
                      'No exact department match in directory',
                      'ڈائریکٹری میں عین مطابق محکمہ نہیں ملا',
                    )
                  : active.department_id}
            </p>
            {department && (
              <p dir="rtl" lang="ur" className="font-urdu-ui text-base text-[#0D6E43] text-right">
                {department.name_ur}
              </p>
            )}
            <p dir="ltr" className="text-sm text-[#394D40]">
              {active.routing?.reason ||
                t(
                  'Matched based on complaint category and neighborhood.',
                  'شکایت کی قسم اور علاقے کی بنیاد پر منتخب کیا گیا۔',
                )}
            </p>
            {active.routing?.ambiguous && alternativeDept && (
              <p className="text-xs font-medium text-[#8F430C]">
                {t('Alternative department noted:', 'متبادل محکمہ:')}{' '}
                {alternativeDept.name_en}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-[#4A5D50]">
              {t(
                'Escalation & Official Channel Contact',
                'اعلیٰ سطح اور سرکاری رابطہ',
              )}
            </p>
            <p className="text-[#112218] font-medium">
              {department?.escalation_level_2 || 'District Civic Cell'}
            </p>
            <p className="text-xs text-[#4A5D50]">
              {t('Contact:', 'رابطہ:')}{' '}
              <span dir="ltr">{department?.contact || 'demo contact'}</span>
            </p>
            {(active.supporter_count || 1) > 1 && (
              <p className="text-xs font-semibold text-[#0D6E43]">
                {t(
                  `Supporters: ${active.supporter_count} neighbors added their voice`,
                  `حمایتی: ${active.supporter_count} پڑوسیوں نے آواز شامل کی`,
                )}
              </p>
            )}
            {active.location && (
              <div className="pt-1 space-y-0.5 text-xs text-[#394D40]">
                <p className="font-semibold text-[#112218]">
                  {t('Confirmed Location:', 'تصدیق شدہ مقام:')}
                </p>
                <p dir="ltr" className="break-words">
                  {active.location.address ||
                    `${active.location.lat}, ${active.location.lng}`}
                </p>
                <a
                  href={active.location.map_link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block font-semibold text-[#0D6E43] underline"
                >
                  {t('Open map link', 'نقشہ لنک کھولیں')}
                </a>
              </div>
            )}
          </div>
        </div>

        {/* Critic Notes */}
        <div
          className={`rounded-xl px-4 py-3.5 space-y-2 border ${
            active.prepared_mode === 'basic'
              ? 'bg-[#FFFBEB] border-[#F3D19E]'
              : 'bg-[#F4F8F5] border-[#DCE6DF]'
          }`}
        >
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#0D6E43] shrink-0" aria-hidden="true" />
            <p className="text-xs sm:text-sm font-semibold text-[#112218]">
              {t('Critic Notes:', 'نقاد ایجنٹ کے نوٹس:')}{' '}
              <span dir="ltr">{active.critic_verdict}</span>
            </p>
          </div>
          {active.prepared_mode === 'basic' && (
            <p className="text-xs sm:text-sm font-medium text-[#92400E]">
              {t(
                'Prepared in basic mode (no AI). The Critic check was skipped, so please read carefully before approving.',
                'بنیادی موڈ (بغیر اے آئی) میں تیار کیا گیا۔ نقاد جانچ چھوڑ دی گئی، اس لیے منظوری سے پہلے غور سے پڑھیں۔',
              )}
            </p>
          )}
          {active.critic && active.critic.remaining_issues.length > 0 ? (
            <ul
              dir="ltr"
              className="space-y-1 text-xs sm:text-sm text-[#6B3709] border-t border-[#DCE6DF] pt-2 text-left"
            >
              {active.critic.remaining_issues.map((issue, idx) => (
                <li key={idx}>
                  <strong className="font-semibold">
                    [{issue.severity}] {issue.type}:
                  </strong>{' '}
                  {issue.detail}
                </li>
              ))}
            </ul>
          ) : active.prepared_mode === 'basic' ? null : (
            <p className="text-xs text-[#4A5D50]">
              {t(
                'No unresolved issues flagged by the Critic Agent.',
                'نقاد ایجنٹ کی جانب سے کوئی باقی مسئلہ نشان زد نہیں کیا گیا۔',
              )}
            </p>
          )}
        </div>
      </div>

      {/* Side-by-Side Urdu & English Drafts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        {/* Urdu Draft (RTL) */}
        <section className="print-clean-card bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2 border-b border-[#E6EEE8] pb-3">
            <h2 className="text-base font-semibold text-[#112218]">
              {t('Urdu Complaint Draft', 'اردو شکایت کا مسودہ')}
            </h2>
            <span dir="rtl" lang="ur" className="font-urdu-ui text-sm font-semibold text-[#0D6E43]">
              اردو مسودہ
            </span>
          </div>

          {isEditing ? (
            <div className="flex-1 flex flex-col gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[#4A5D50] text-right">
                  {t('عنوان (Subject)', 'عنوان')}
                </label>
                <input
                  dir="rtl"
                  lang="ur"
                  type="text"
                  value={subjectUr}
                  onChange={(e) => setSubjectUr(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[#C9D8CE] bg-[#FCFDFC] px-3.5 py-2 font-urdu-ui text-base text-[#112218] text-right focus:border-[#0D6E43] focus:outline-none"
                />
              </div>
              <textarea
                dir="rtl"
                lang="ur"
                rows={10}
                value={bodyUr}
                onChange={(e) => setBodyUr(e.target.value)}
                aria-label={t('Edit Urdu complaint draft', 'اردو مسودے میں ترمیم کریں')}
                className="w-full flex-1 rounded-xl border border-[#C9D8CE] bg-[#FCFDFC] p-4 font-urdu text-base sm:text-lg text-[#112218] text-right focus:border-[#0D6E43] focus:outline-none focus:ring-2 focus:ring-[#0D6E43]/20"
              />
            </div>
          ) : (
            <div dir="rtl" lang="ur" className="flex-1 space-y-3 text-right">
              {subjectUr && (
                <p className="font-urdu-ui text-base sm:text-lg font-semibold text-[#0D6E43]">
                  عنوان: {subjectUr}
                </p>
              )}
              <div className="font-urdu text-base sm:text-lg xl:text-xl text-[#112218] whitespace-pre-wrap leading-[2.2]">
                {bodyUr}
              </div>
            </div>
          )}
        </section>

        {/* English Draft (LTR) */}
        <section className="print-clean-card bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2 border-b border-[#E6EEE8] pb-3">
            <h2 className="text-base font-semibold text-[#112218]">
              {t('English Complaint Draft', 'انگریزی شکایت کا مسودہ')}
            </h2>
            <span dir="ltr" className="font-mono-tabular text-xs font-medium text-[#4A5D50]">
              {refNo}
            </span>
          </div>

          {isEditing ? (
            <div className="flex-1 flex flex-col gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[#4A5D50]">
                  {t('Subject', 'موضوع (Subject)')}
                </label>
                <input
                  dir="ltr"
                  type="text"
                  value={subjectEn}
                  onChange={(e) => setSubjectEn(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[#C9D8CE] bg-[#FCFDFC] px-3.5 py-2 text-sm sm:text-base text-[#112218] focus:border-[#0D6E43] focus:outline-none"
                />
              </div>
              <textarea
                dir="ltr"
                rows={10}
                value={bodyEn}
                onChange={(e) => setBodyEn(e.target.value)}
                aria-label={t('Edit English complaint draft', 'انگریزی مسودے میں ترمیم کریں')}
                className="w-full flex-1 rounded-xl border border-[#C9D8CE] bg-[#FCFDFC] p-4 text-base text-[#112218] leading-relaxed focus:border-[#0D6E43] focus:outline-none focus:ring-2 focus:ring-[#0D6E43]/20"
              />
            </div>
          ) : (
            <div dir="ltr" className="flex-1 space-y-3 text-left">
              {subjectEn && (
                <p className="text-base font-semibold text-[#0D6E43]">
                  Subject: {subjectEn}
                </p>
              )}
              <div className="text-base xl:text-lg text-[#112218] whitespace-pre-wrap leading-relaxed">
                {bodyEn}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Evidence List Section */}
      <section className="print-clean-card bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Camera className="h-4 w-4 text-[#0D6E43] shrink-0" aria-hidden="true" />
          <h3 className="text-sm sm:text-base font-semibold text-[#112218]">
            {t(
              `Evidence List (${active.evidence.length})`,
              `شواہد کی فہرست (${active.evidence.length})`,
            )}
          </h3>
        </div>

        {active.evidence.length === 0 ? (
          <p className="text-sm text-[#4A5D50]">
            {t(
              'No photo evidence attached to this complaint.',
              'اس شکایت کے ساتھ کوئی تصویر منسلک نہیں ہے۔',
            )}
          </p>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {active.evidence.map((ev) => (
                <div
                  key={ev.id}
                  className="rounded-xl border border-[#DCE6DF] overflow-hidden bg-[#F4F8F5]"
                >
                  <img
                    src={ev.dataUrl}
                    alt={ev.name}
                    className="h-28 w-full object-cover"
                  />
                  <p className="px-2.5 py-1.5 text-xs text-[#4A5D50] truncate bg-white">
                    {ev.name}
                  </p>
                </div>
              ))}
            </div>

            {active.evidence_analysis && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 border-t border-[#E6EEE8] pt-4 text-sm">
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-[#4A5D50]">
                    {t('Observed Facts', 'مشاہدہ شدہ حقائق')} (
                    {active.evidence_analysis.matches_complaint})
                  </p>
                  <ul
                    dir="ltr"
                    className="list-disc pl-4 space-y-1 text-[#112218] text-left"
                  >
                    {active.evidence_analysis.observed_facts.map((fact, idx) => (
                      <li key={idx}>{fact}</li>
                    ))}
                  </ul>
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-[#4A5D50]">
                    {t('Visible Hazards', 'ظاہری خطرات')}
                  </p>
                  {active.evidence_analysis.visible_hazards.length === 0 ? (
                    <p className="text-[#4A5D50]">
                      {t('None clearly visible', 'کوئی واضح خطرہ نظر نہیں آیا')}
                    </p>
                  ) : (
                    <ul
                      dir="ltr"
                      className="list-disc pl-4 space-y-1 text-[#8F430C] text-left"
                    >
                      {active.evidence_analysis.visible_hazards.map((hazard, idx) => (
                        <li key={idx}>{hazard}</li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-[#4A5D50]">
                    {t('Cannot Determine from Photo', 'تصویر سے ناقابلِ تعین')}
                  </p>
                  {active.evidence_analysis.cannot_determine.length === 0 ? (
                    <p className="text-[#4A5D50]">
                      {t('None noted', 'کوئی نکتہ درج نہیں')}
                    </p>
                  ) : (
                    <ul
                      dir="ltr"
                      className="list-disc pl-4 space-y-1 text-[#4A5D50] text-left"
                    >
                      {active.evidence_analysis.cannot_determine.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Approval Gate Action Bar: Approve, Edit, Discard */}
      <div className="no-print bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {isEditing ? (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={isSaving || isReauditing}
                onClick={handleSaveEditsAndRecheck}
                className="min-h-[48px] rounded-xl bg-[#0D6E43] hover:bg-[#095432] text-white px-5 py-2.5 text-sm sm:text-base font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {isSaving || isReauditing ? (
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <Save className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {isSaving
                    ? t('Saving…', 'محفوظ ہو رہا ہے…')
                    : isReauditing
                      ? t('Re-checking Critic…', 'نقاد جانچ رہا ہے…')
                      : t('Save & Re-run Critic', 'محفوظ کریں اور دوبارہ جانچیں')}
                </span>
              </button>
              <button
                type="button"
                disabled={isSaving || isReauditing}
                onClick={() => {
                  setSubjectEn(active.drafting?.subject_en || '');
                  setBodyEn(active.drafting?.body_en || active.draft_en);
                  setSubjectUr(active.drafting?.subject_ur || '');
                  setBodyUr(active.drafting?.body_ur || active.draft_ur);
                  setIsEditing(false);
                }}
                className="min-h-[48px] rounded-xl border border-[#C9D8CE] bg-white hover:bg-[#F4F8F5] text-[#112218] px-5 py-2.5 text-sm sm:text-base font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <X className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('Cancel', 'منسوخ کریں')}</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3 w-full">
              <button
                type="button"
                disabled={isSaving || isReauditing}
                onClick={handleApprove}
                className="min-h-[48px] rounded-xl bg-[#0D6E43] hover:bg-[#095432] text-white px-6 py-2.5 text-sm sm:text-base font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {isSaving ? (
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {isSaving
                    ? t('Approving…', 'منظور ہو رہا ہے…')
                    : t('Approve', 'منظور کریں')}
                </span>
              </button>

              <button
                type="button"
                disabled={isSaving || isReauditing}
                onClick={() => {
                  setShowConfirmation(false);
                  setConfirmDiscard(false);
                  setIsEditing(true);
                }}
                className="min-h-[48px] rounded-xl border border-[#0D6E43] bg-white hover:bg-[#EEF7F1] text-[#0D6E43] px-5 py-2.5 text-sm sm:text-base font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <Edit3 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('Edit', 'ترمیم کریں')}</span>
              </button>

              <button
                type="button"
                disabled={isSaving || isReauditing || isDiscarding}
                onClick={() => setConfirmDiscard((prev) => !prev)}
                className="min-h-[48px] rounded-xl border border-[#E7B7B7] bg-[#FDF2F2] hover:bg-[#FBE4E4] text-[#991B1B] px-5 py-2.5 text-sm sm:text-base font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 sm:ms-auto"
              >
                <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('Discard', 'مسترد کریں')}</span>
              </button>
            </div>
          )}
        </div>

        {/* Inline Discard Confirmation (avoids window.confirm) */}
        {confirmDiscard && (
          <div
            role="alert"
            className="rounded-xl border border-[#E7B7B7] bg-[#FEF2F2] px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
          >
            <div className="flex items-center gap-2 text-sm font-medium text-[#7F1D1D]">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {t(
                  'Discard this complaint draft permanently?',
                  'کیا آپ اس شکایت کے مسودے کو مستقل طور پر حذف کرنا چاہتے ہیں؟',
                )}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isDiscarding}
                onClick={handleConfirmDiscard}
                className="min-h-[40px] rounded-lg bg-[#991B1B] hover:bg-[#7F1D1D] text-white px-4 py-2 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {isDiscarding && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>
                  {isDiscarding
                    ? t('Discarding…', 'حذف ہو رہا ہے…')
                    : t('Confirm Discard', 'حذف کی تصدیق کریں')}
                </span>
              </button>
              <button
                type="button"
                disabled={isDiscarding}
                onClick={() => setConfirmDiscard(false)}
                className="min-h-[40px] rounded-lg border border-[#C9D8CE] bg-white px-4 py-2 text-xs sm:text-sm font-semibold text-[#112218] cursor-pointer"
              >
                {t('Keep Draft', 'مسودہ محفوظ رکھیں')}
              </button>
            </div>
          </div>
        )}

        <p className="text-xs text-[#4A5D50]">
          {t(
            'Nothing is sent automatically. Tapping Approve marks this complaint as simulated-ready and unlocks your handoff options.',
            'کچھ بھی خودکار طور پر نہیں بھیجا جاتا۔ منظوری پر کلک کرنے سے شکایت ارسال کے لیے تیار ہو جاتی ہے اور کاپی یا ای میل کے اختیارات کھل جاتے ہیں۔',
          )}
        </p>
      </div>
    </div>
  );
}
