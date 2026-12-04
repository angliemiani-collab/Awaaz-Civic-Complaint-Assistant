import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FileCheck2,
  Loader2,
  Mail,
  Send,
} from 'lucide-react';
import type {
  ComplaintRecord,
  ComplaintStatus,
  Department,
} from '../types/complaint.ts';
import {
  StatusLabel,
  UrgencyText,
  formatCategoryLabel,
} from '../components/StatusLabel.tsx';
import { formatTimestamp } from '../lib/format.ts';
import {
  advanceComplaintTime,
  approveFollowupRecommendation,
} from '../lib/api.ts';
import { useUiLanguage } from '../lib/i18n.tsx';

interface ComplaintsPageProps {
  complaints: ComplaintRecord[];
  departments: Department[];
  onOpenReview: (id: string) => void;
  onOpenAgents: (id: string) => void;
  onUpdateComplaint: (
    id: string,
    patch: Partial<ComplaintRecord> & { eventNote?: string },
  ) => Promise<void>;
  onReplaceComplaint: (updated: ComplaintRecord) => void;
}

const FILTER_OPTIONS: {
  id: 'all' | ComplaintStatus;
  labelEn: string;
  labelUr: string;
}[] = [
  { id: 'all', labelEn: 'All', labelUr: 'تمام' },
  { id: 'draft', labelEn: 'Draft', labelUr: 'مسودہ' },
  { id: 'approved', labelEn: 'Approved', labelUr: 'منظور شدہ' },
  { id: 'sent_simulated', labelEn: 'Sent', labelUr: 'بھیجی گئی' },
  { id: 'escalated', labelEn: 'Escalated', labelUr: 'اعلیٰ سطح' },
  { id: 'resolved', labelEn: 'Resolved', labelUr: 'حل شدہ' },
];

const DEMO_TIME_STEPS: Array<3 | 7 | 14> = [3, 7, 14];

export function ComplaintsPage({
  complaints,
  departments,
  onOpenReview,
  onOpenAgents,
  onUpdateComplaint,
  onReplaceComplaint,
}: ComplaintsPageProps) {
  const { uiLang, isUrdu, t } = useUiLanguage();
  const [filter, setFilter] = useState<'all' | ComplaintStatus>('all');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [advancingKey, setAdvancingKey] = useState<string | null>(null);
  const [approvingFollowupId, setApprovingFollowupId] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [copiedFollowupId, setCopiedFollowupId] = useState<string | null>(null);

  const visible =
    filter === 'all'
      ? complaints
      : complaints.filter((item) => item.status === filter);

  function clearRowError(id: string) {
    setRowErrors((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  async function handleMarkResolved(id: string) {
    setUpdatingId(id);
    clearRowError(id);
    try {
      await onUpdateComplaint(id, {
        status: 'resolved',
        eventNote: 'Marked resolved by citizen',
      });
    } catch (err) {
      setRowErrors((prev) => ({
        ...prev,
        [id]:
          err instanceof Error
            ? err.message
            : t('Unable to mark complaint as resolved.', 'شکایت کو حل شدہ قرار نہیں دیا جا سکا۔'),
      }));
    } finally {
      setUpdatingId(null);
    }
  }

  async function handleSimulateTime(id: string, days: 3 | 7 | 14) {
    const key = `${id}:${days}`;
    setAdvancingKey(key);
    clearRowError(id);
    try {
      const updated = await advanceComplaintTime(id, days);
      onReplaceComplaint(updated);
    } catch (err) {
      setRowErrors((prev) => ({
        ...prev,
        [id]:
          err instanceof Error
            ? err.message
            : t('Follow-up Agent failed.', 'فالو اپ ایجنٹ ناکام رہا۔'),
      }));
    } finally {
      setAdvancingKey(null);
    }
  }

  async function handleApproveFollowup(id: string) {
    setApprovingFollowupId(id);
    clearRowError(id);
    try {
      const updated = await approveFollowupRecommendation(id);
      onReplaceComplaint(updated);
    } catch (err) {
      setRowErrors((prev) => ({
        ...prev,
        [id]:
          err instanceof Error
            ? err.message
            : t('Unable to approve follow-up draft.', 'فالو اپ مسودہ منظور نہیں ہو سکا۔'),
      }));
    } finally {
      setApprovingFollowupId(null);
    }
  }

  async function handleCopyFollowup(item: ComplaintRecord) {
    const rec = item.followup_recommendation;
    if (!rec) return;
    const refNo = item.reference_no || item.id;
    const text = [
      `Reference: ${refNo} (Follow-up after ${rec.days_elapsed} days)`,
      '',
      rec.draft_en,
      '',
      '--- اردو ---',
      rec.draft_ur,
    ].join('\n');

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedFollowupId(item.id);
      window.setTimeout(() => {
        setCopiedFollowupId((curr) => (curr === item.id ? null : curr));
      }, 2500);
    } catch {
      setRowErrors((prev) => ({
        ...prev,
        [item.id]: t(
          'Clipboard copy blocked. You can copy the text directly below.',
          'کاپی کرنے کی اجازت نہیں ملی۔ آپ نیچے سے متن خود کاپی کر سکتے ہیں۔',
        ),
      }));
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-[#DCE6DF] pb-5">
        <div className="space-y-1.5">
          <h1 className="text-2xl sm:text-3xl xl:text-4xl font-bold tracking-tight text-[#112218]">
            {t('My Complaints', 'میری شکایات')}
          </h1>
          <p className="text-sm sm:text-base xl:text-lg text-[#4A5D50]">
            {t(
              'Track every submitted report, simulate time passing for follow-ups, and review activity timelines.',
              'ہر شکایت کی صورتحال دیکھیں، فالو اپ ایجنٹ چلانے کے لیے وقت آگے بڑھائیں، اور سرگرمی کی ٹائم لائن ملاحظہ کریں۔',
            )}
          </p>
        </div>
        <span className="text-sm font-medium text-[#4A5D50] tabular-nums">
          {t(
            `${visible.length} of ${complaints.length} records`,
            `${complaints.length} میں سے ${visible.length} ریکارڈز`,
          )}
        </span>
      </div>

      {/* Filter Bar */}
      <div
        role="group"
        aria-label={t('Filter complaints by status', 'حالت کے مطابق شکایات فلٹر کریں')}
        className="flex items-center gap-1.5 overflow-x-auto p-1 bg-[#F1F6F2] border border-[#DCE6DF] rounded-xl"
      >
        {FILTER_OPTIONS.map((opt) => {
          const active = filter === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => setFilter(opt.id)}
              className={`min-h-[40px] px-3.5 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-white text-[#0D6E43] font-semibold shadow-sm'
                  : 'text-[#4A5D50] hover:text-[#112218]'
              }`}
            >
              {isUrdu ? opt.labelUr : opt.labelEn}
            </button>
          );
        })}
      </div>

      {/* Complaints List */}
      {visible.length === 0 ? (
        <div className="bg-white border border-[#DCE6DF] rounded-2xl p-8 text-center space-y-2">
          <h2 className="text-lg font-semibold text-[#112218]">
            {t('No complaints in this view', 'اس فلٹر میں کوئی شکایت نہیں ہے')}
          </h2>
          <p className="text-sm text-[#4A5D50]">
            {t(
              'Switch filters or submit a new complaint from the Home tab.',
              'فلٹر تبدیل کریں یا ہوم ٹیب سے نئی شکایت درج کریں۔',
            )}
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {visible.map((item) => {
            const dept = departments.find((d) => d.id === item.department_id);
            const isAdvancingThis = Boolean(
              advancingKey && advancingKey.startsWith(`${item.id}:`),
            );
            const rec = item.followup_recommendation;
            const itemError = rowErrors[item.id];
            const refNo = item.reference_no || item.id;

            const followupMailtoHref = rec
              ? `mailto:?subject=${encodeURIComponent(
                  `[${refNo}] Follow-up (${rec.days_elapsed} days elapsed)`,
                )}&body=${encodeURIComponent(
                  `${rec.draft_en}\n\n${rec.draft_ur}`.slice(0, 1800),
                )}`
              : '#';

            return (
              <article
                key={item.id}
                className="bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-6 space-y-5"
              >
                {/* Top Metadata + Status */}
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#4A5D50]">
                      <span dir="ltr" className="font-mono-tabular font-semibold text-[#112218]">
                        {refNo}
                      </span>
                      {item.demo && (
                        <span className="rounded bg-[#EEF4F0] border border-[#DCE6DF] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#4A5D50]">
                          {t('Demo', 'ڈیمو')}
                        </span>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{item.area}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatCategoryLabel(item.category, uiLang)}</span>
                      <span aria-hidden="true">·</span>
                      <UrgencyText urgency={item.urgency} />
                      <span aria-hidden="true">·</span>
                      <span dir="ltr" className="font-mono-tabular">
                        {formatTimestamp(item.created_at)}
                      </span>
                    </div>
                    <h2 dir="ltr" className="text-base sm:text-lg font-semibold text-[#112218]">
                      {item.summary_en}
                    </h2>
                    <p
                      dir="rtl"
                      lang="ur"
                      className="font-urdu-ui text-base text-[#2D5A40] text-right"
                    >
                      {item.summary_ur}
                    </p>
                  </div>

                  <StatusLabel status={item.status} />
                </div>

                {/* Department Line */}
                <div className="text-sm text-[#394D40] border-t border-[#E6EEE8] pt-3.5 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {t('Department:', 'متعلقہ محکمہ:')}{' '}
                    <strong className="font-semibold text-[#112218]">
                      {dept
                        ? isUrdu
                          ? dept.name_ur
                          : dept.name_en
                        : item.department_id ||
                          t('Pending assignment', 'محکمے کا تعین باقی ہے')}
                    </strong>
                  </span>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-[#4A5D50]">
                    {(item.supporter_count || 1) > 1 && (
                      <span className="font-semibold text-[#0D6E43] font-mono-tabular">
                        {t(
                          `Supporters: ${item.supporter_count}`,
                          `حمایتی: ${item.supporter_count}`,
                        )}
                      </span>
                    )}
                    <span>
                      {t('Language:', 'زبان:')} {item.language}
                    </span>
                  </div>
                </div>

                {/* Demo "Simulate time passing" Follow-up Control */}
                {item.status !== 'resolved' && (
                  <div className="rounded-xl border border-[#DCE6DF] bg-[#F6FAF7] p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Clock
                          className="h-4 w-4 text-[#0D6E43] shrink-0"
                          aria-hidden="true"
                        />
                        <p className="text-xs sm:text-sm font-semibold text-[#112218]">
                          {t('Simulate time passing', 'وقت گزرنے کا ڈیمو')}{' '}
                          <span className="font-normal text-[#4A5D50]">
                            {t(
                              '(for demo purposes — runs Follow-up Agent)',
                              '(ڈیمو کے لیے — فالو اپ ایجنٹ چلاتا ہے)',
                            )}
                          </span>
                        </p>
                      </div>
                      <span className="font-mono-tabular text-xs font-semibold text-[#0D6E43]">
                        {t(
                          `Elapsed: ${item.simulated_days_elapsed || 0} days`,
                          `گزرے دن: ${item.simulated_days_elapsed || 0}`,
                        )}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {DEMO_TIME_STEPS.map((days) => {
                        const isThisBtnRunning = advancingKey === `${item.id}:${days}`;
                        return (
                          <button
                            key={days}
                            type="button"
                            disabled={isAdvancingThis}
                            onClick={() => handleSimulateTime(item.id, days)}
                            className="min-h-[40px] rounded-lg border border-[#BBD4C4] bg-white hover:bg-[#EAF4EE] text-[#0D6E43] px-3.5 py-2 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60 transition-colors"
                          >
                            {isThisBtnRunning && (
                              <Loader2
                                className="h-3.5 w-3.5 animate-spin"
                                aria-hidden="true"
                              />
                            )}
                            <span>
                              {t(`+${days} days`, `+${days} دن`)}
                            </span>
                          </button>
                        );
                      })}
                      {isAdvancingThis && (
                        <span className="text-xs text-[#4A5D50] font-medium ps-1">
                          {t(
                            'Follow-up Agent evaluating timeline…',
                            'فالو اپ ایجنٹ ٹائم لائن کا جائزہ لے رہا ہے…',
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {itemError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-[#E7B7B7] bg-[#FDF2F2] px-3.5 py-2.5 flex items-center gap-2 text-xs sm:text-sm text-[#8B1E1E]"
                  >
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{itemError}</span>
                  </div>
                )}

                {/* Follow-up Agent Recommendation & Bilingual Approval Gate */}
                {rec && (
                  <div
                    className={`rounded-xl border p-4 sm:p-5 space-y-4 ${
                      rec.action === 'escalate'
                        ? 'border-[#E6C596] bg-[#FFFBF2]'
                        : rec.action === 'reminder'
                          ? 'border-[#BBE0CB] bg-[#F5FBF7]'
                          : 'border-[#DCE6DF] bg-[#FCFDFC]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <p className="text-xs font-semibold uppercase tracking-wide text-[#4A5D50]">
                          {t(
                            `Follow-up Agent · Day ${rec.days_elapsed}`,
                            `فالو اپ ایجنٹ · دن ${rec.days_elapsed}`,
                          )}
                        </p>
                        <h3 className="text-base font-bold text-[#112218]">
                          {rec.action === 'escalate'
                            ? t(
                                `Recommended: Escalate to ${
                                  dept?.escalation_level_2 || 'Level 2 Authority'
                                }`,
                                `تجویز: ${
                                  dept?.escalation_level_2 || 'اعلیٰ سطح کے ادارے'
                                } کو شکایت بھیجیں`,
                              )
                            : rec.action === 'reminder'
                              ? t(
                                  'Recommended: Send Polite Reminder',
                                  'تجویز: شائستہ یاددہانی بھیجیں',
                                )
                              : t(
                                  'Recommended: Wait Before Following Up',
                                  'تجویز: فالو اپ سے پہلے انتظار کریں',
                                )}
                        </h3>
                      </div>
                      <span className="font-mono-tabular text-xs font-medium text-[#4A5D50]">
                        {t(
                          `Next check-in: ${rec.next_check_in_days}d`,
                          `اگلا جائزہ: ${rec.next_check_in_days} دن`,
                        )}
                      </span>
                    </div>

                    <p dir="ltr" className="text-sm text-[#394D40]">
                      {rec.reason}
                    </p>

                    {(rec.action === 'reminder' || rec.action === 'escalate') && (
                      <>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 border-t border-[#E3ECE6] pt-4">
                          <div className="space-y-1">
                            <p className="text-xs font-semibold text-[#4A5D50]">
                              {t('English Draft', 'انگریزی مسودہ')}
                            </p>
                            <div
                              dir="ltr"
                              className="text-sm text-[#112218] whitespace-pre-wrap leading-relaxed bg-white border border-[#DCE6DF] rounded-xl p-3.5 text-left"
                            >
                              {rec.draft_en}
                            </div>
                          </div>
                          <div className="space-y-1">
                            <p className="text-xs font-semibold text-[#4A5D50] text-right">
                              {t('اردو مسودہ (Urdu Draft)', 'اردو مسودہ')}
                            </p>
                            <div
                              dir="rtl"
                              lang="ur"
                              className="font-urdu text-sm sm:text-base text-[#112218] text-right whitespace-pre-wrap leading-[2.1] bg-white border border-[#DCE6DF] rounded-xl p-3.5"
                            >
                              {rec.draft_ur}
                            </div>
                          </div>
                        </div>

                        {/* Approval Gate before anything is "sent" */}
                        {!rec.approved ? (
                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-t border-[#E3ECE6] pt-3">
                            <p className="text-xs text-[#4A5D50]">
                              {t(
                                'Nothing is sent automatically. Review and approve before preparing this follow-up for the official channel.',
                                'کچھ بھی خودکار طور پر نہیں بھیجا جاتا۔ سرکاری چینل کے لیے تیار کرنے سے پہلے جائزہ لیں اور منظور کریں۔',
                              )}
                            </p>
                            <button
                              type="button"
                              disabled={approvingFollowupId === item.id}
                              onClick={() => handleApproveFollowup(item.id)}
                              className="min-h-[44px] rounded-xl bg-[#0D6E43] hover:bg-[#095432] text-white px-5 py-2 text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                            >
                              {approvingFollowupId === item.id ? (
                                <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                              ) : (
                                <Send className="h-4 w-4 shrink-0" aria-hidden="true" />
                              )}
                              <span>
                                {approvingFollowupId === item.id
                                  ? t('Approving…', 'منظور ہو رہا ہے…')
                                  : rec.action === 'escalate'
                                    ? t('Approve Escalation', 'ایسکیلیشن منظور کریں')
                                    : t('Approve Reminder', 'یاددہانی منظور کریں')}
                              </span>
                            </button>
                          </div>
                        ) : (
                          <div className="border-t border-[#E3ECE6] pt-3 space-y-2.5">
                            <p className="text-xs sm:text-sm font-medium text-[#084D2E]">
                              {t(
                                'Simulated submission approved. Copy text or open your email draft to send through the official channel.',
                                'سمولیٹڈ جمع کروائی منظور ہو گئی۔ سرکاری چینل کے ذریعے بھیجنے کے لیے متن کاپی کریں یا ای میل مسودہ کھولیں۔',
                              )}
                            </p>
                            <div className="flex flex-wrap items-center gap-2.5">
                              <button
                                type="button"
                                onClick={() => handleCopyFollowup(item)}
                                className="min-h-[40px] rounded-lg bg-[#0D6E43] hover:bg-[#095432] text-white px-3.5 py-2 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                {copiedFollowupId === item.id ? (
                                  <>
                                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>{t('Copied', 'کاپی ہو گیا')}</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>
                                      {t('Copy follow-up text', 'فالو اپ متن کاپی کریں')}
                                    </span>
                                  </>
                                )}
                              </button>
                              <a
                                href={followupMailtoHref}
                                className="min-h-[40px] rounded-lg border border-[#C9D8CE] bg-white hover:bg-[#F4F8F5] text-[#112218] px-3.5 py-2 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5"
                              >
                                <Mail className="h-3.5 w-3.5 text-[#0D6E43]" aria-hidden="true" />
                                <span>{t('Open email draft', 'ای میل مسودہ کھولیں')}</span>
                              </a>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* Timeline per complaint */}
                <div className="border-t border-[#E6EEE8] pt-4 space-y-2.5">
                  <h3 className="text-xs font-semibold text-[#4A5D50]">
                    {t('Activity Timeline', 'سرگرمی کی ٹائم لائن')}
                  </h3>
                  <ol className="space-y-2">
                    {item.timeline.map((entry, idx) => (
                      <li
                        key={`${entry.ts}-${idx}`}
                        className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-4 text-sm"
                      >
                        <span
                          dir="ltr"
                          className="font-mono-tabular text-xs text-[#5A6E61] shrink-0 w-36"
                        >
                          {formatTimestamp(entry.ts)}
                        </span>
                        <span dir="ltr" className="text-[#112218]">
                          {entry.event}
                        </span>
                      </li>
                    ))}
                  </ol>
                </div>

                {/* Row Actions */}
                <div className="border-t border-[#E6EEE8] pt-4 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onOpenReview(item.id)}
                    className="min-h-[44px] rounded-xl bg-[#0D6E43] hover:bg-[#095432] text-white px-4 py-2 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <FileCheck2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{t('Review Drafts', 'مسودے دیکھیں')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenAgents(item.id)}
                    className="min-h-[44px] rounded-xl border border-[#C9D8CE] bg-white hover:bg-[#F4F8F5] text-[#112218] px-4 py-2 text-sm font-medium inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Activity className="h-4 w-4 text-[#0D6E43] shrink-0" aria-hidden="true" />
                    <span>{t('Agent Trace', 'ایجنٹ ٹریس')}</span>
                  </button>
                  {item.status !== 'resolved' && (
                    <button
                      type="button"
                      disabled={updatingId === item.id}
                      onClick={() => handleMarkResolved(item.id)}
                      className="min-h-[44px] rounded-xl border border-[#BBE0CB] bg-[#E8F5EE] hover:bg-[#D8EFE2] text-[#084D2E] px-4 py-2 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                    >
                      {updatingId === item.id ? (
                        <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                      )}
                      <span>
                        {updatingId === item.id
                          ? t('Updating…', 'اپڈیٹ ہو رہا ہے…')
                          : t('Mark Resolved', 'حل شدہ قرار دیں')}
                      </span>
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
