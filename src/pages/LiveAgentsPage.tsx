import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Camera,
  CheckCircle2,
  ChevronDown,
  Clock,
  FileText,
  Flag,
  HelpCircle,
  Loader2,
  Mic,
  PhoneCall,
  RefreshCw,
  Scale,
  SkipForward,
  SlidersHorizontal,
  Timer,
} from 'lucide-react';
import type {
  AgentTraceStep,
  AiStatusInfo,
  ComplaintRecord,
} from '../types/complaint.ts';
import { formatTimestamp } from '../lib/format.ts';
import { subscribeComplaintStream, submitFollowup } from '../lib/api.ts';
import { UrgencyText, formatCategoryLabel } from '../components/StatusLabel.tsx';
import { useUiLanguage } from '../lib/i18n.tsx';

interface LiveAgentsPageProps {
  complaints: ComplaintRecord[];
  selectedComplaintId: string | null;
  onSelectComplaint: (id: string) => void;
  onReplaceComplaint: (updated: ComplaintRecord) => void;
  onGoToReview: (id: string) => void;
  aiStatus?: AiStatusInfo | null;
}

type StreamPhase =
  | 'idle'
  | 'streaming'
  | 'paused'
  | 'error'
  | 'complete';

function getAgentMeta(agentName: string, isUrdu: boolean) {
  if (agentName === 'Intake') {
    return {
      displayName: isUrdu ? 'انٹیک ایجنٹ' : 'Intake Agent',
      Icon: Mic,
    };
  }
  if (agentName === 'Triage') {
    return {
      displayName: isUrdu ? 'ٹرائیج ایجنٹ' : 'Triage Agent',
      Icon: SlidersHorizontal,
    };
  }
  if (agentName === 'Evidence') {
    return {
      displayName: isUrdu ? 'شواہد ایجنٹ' : 'Evidence Agent',
      Icon: Camera,
    };
  }
  if (agentName === 'Routing') {
    return {
      displayName: isUrdu ? 'راؤٹنگ ایجنٹ' : 'Routing Agent',
      Icon: Building2,
    };
  }
  if (agentName === 'Drafting') {
    return {
      displayName: isUrdu ? 'ڈرافٹنگ ایجنٹ' : 'Drafting Agent',
      Icon: FileText,
    };
  }
  if (agentName === 'Critic (Round 1)') {
    return {
      displayName: isUrdu ? 'نقاد ایجنٹ (پہلا دور)' : 'Critic Agent (Round 1)',
      Icon: Scale,
    };
  }
  if (agentName === 'Critic (Round 2)') {
    return {
      displayName: isUrdu ? 'نقاد ایجنٹ (دوسرا دور)' : 'Critic Agent (Round 2)',
      Icon: Scale,
    };
  }
  return {
    displayName: isUrdu ? 'نقاد ایجنٹ' : 'Critic Agent',
    Icon: Scale,
  };
}

function isStepCompleteOrSkipped(status: AgentTraceStep['status']): boolean {
  return (
    status === 'done' ||
    status === 'completed' ||
    status === 'warning' ||
    status === 'skipped'
  );
}

function getDefaultSeconds(complaint: ComplaintRecord | null): number {
  if (!complaint) return 0;
  if (typeof complaint.prepared_seconds === 'number' && complaint.prepared_seconds > 0) {
    return complaint.prepared_seconds;
  }
  if (typeof complaint.processing_ms === 'number' && complaint.processing_ms > 0) {
    return Math.max(1, Math.round(complaint.processing_ms / 1000));
  }
  if (complaint.trace.length >= 2) {
    const first = new Date(complaint.created_at).getTime();
    const last = new Date(
      complaint.trace[complaint.trace.length - 1].ts,
    ).getTime();
    if (Number.isFinite(first) && Number.isFinite(last) && last >= first) {
      return Math.max(1, Math.round((last - first) / 1000));
    }
  }
  return 1;
}

export function LiveAgentsPage({
  complaints,
  selectedComplaintId,
  onSelectComplaint,
  onReplaceComplaint,
  onGoToReview,
  aiStatus,
}: LiveAgentsPageProps) {
  const { uiLang, isUrdu, t } = useUiLanguage();
  const activeComplaint =
    complaints.find((c) => c.id === selectedComplaintId) || complaints[0] || null;

  const [streamPhase, setStreamPhase] = useState<StreamPhase>('idle');
  const [runningAgent, setRunningAgent] = useState<string | null>(null);
  const [failedStepError, setFailedStepError] = useState<{
    agent: string;
    message: string;
  } | null>(null);
  const [expandedSteps, setExpandedSteps] = useState<Record<string, boolean>>({});
  const [liveExtraSeconds, setLiveExtraSeconds] = useState<number>(0);

  const [followupDrafts, setFollowupDrafts] = useState<Record<string, string>>(
    {},
  );
  const [isSavingFollowup, setIsSavingFollowup] = useState(false);
  const [followupError, setFollowupError] = useState<string | null>(null);

  const cleanupStreamRef = useRef<(() => void) | null>(null);
  const onReplaceRef = useRef(onReplaceComplaint);
  onReplaceRef.current = onReplaceComplaint;

  const stopStream = useCallback(() => {
    if (cleanupStreamRef.current) {
      cleanupStreamRef.current();
      cleanupStreamRef.current = null;
    }
  }, []);

  const connectStream = useCallback(
    (complaintId: string, retryAgent?: string) => {
      stopStream();
      setFailedStepError(null);
      setStreamPhase('streaming');
      if (retryAgent) {
        setRunningAgent(retryAgent);
      }

      const close = subscribeComplaintStream(
        complaintId,
        {
          onInit: ({ complaint }) => {
            onReplaceRef.current(complaint);
          },
          onStepStart: ({ agent, complaint }) => {
            setRunningAgent(agent);
            setStreamPhase('streaming');
            setFailedStepError(null);
            onReplaceRef.current(complaint);
          },
          onStepProgress: ({ agent, complaint }) => {
            setRunningAgent(agent);
            onReplaceRef.current(complaint);
          },
          onStepDone: ({ complaint }) => {
            setRunningAgent(null);
            onReplaceRef.current(complaint);
          },
          onPaused: ({ complaint }) => {
            setRunningAgent(null);
            setStreamPhase('paused');
            onReplaceRef.current(complaint);
          },
          onStepError: ({ agent, error, complaint }) => {
            setRunningAgent(null);
            setStreamPhase('error');
            setFailedStepError({ agent, message: error });
            onReplaceRef.current(complaint);
          },
          onComplete: ({ complaint }) => {
            setRunningAgent(null);
            setStreamPhase('complete');
            setLiveExtraSeconds(0);
            onReplaceRef.current(complaint);
          },
          onConnectionError: (message) => {
            setRunningAgent(null);
            setStreamPhase('error');
            setFailedStepError((prev) =>
              prev || { agent: 'Pipeline', message },
            );
          },
        },
        retryAgent,
      );

      cleanupStreamRef.current = close;
    },
    [stopStream],
  );

  // Reset UI state when user switches active complaint
  useEffect(() => {
    stopStream();
    setFailedStepError(null);
    setFollowupDrafts({});
    setFollowupError(null);
    setExpandedSteps({});
    setLiveExtraSeconds(0);
    setRunningAgent(null);

    if (!activeComplaint) {
      setStreamPhase('idle');
      return;
    }

    const triageDone = activeComplaint.trace.some(
      (s) => s.agent === 'Triage' && isStepCompleteOrSkipped(s.status),
    );
    const needsSafety = Boolean(
      triageDone &&
        (activeComplaint.safety_flag || activeComplaint.urgency === 4) &&
        !activeComplaint.safety_acknowledged,
    );
    const needsFollowupQ = Boolean(
      triageDone &&
        (activeComplaint.missing_info?.length || 0) > 0 &&
        !activeComplaint.followup_resolved,
    );
    const errorStep = activeComplaint.trace.find((s) => s.status === 'error');
    const hasPending = activeComplaint.trace.some(
      (s) => s.status === 'pending' || s.status === 'in_progress',
    );

    if (errorStep) {
      setStreamPhase('error');
      setFailedStepError({
        agent: errorStep.agent,
        message: errorStep.error || errorStep.message,
      });
      return;
    }

    if (needsSafety || needsFollowupQ) {
      setStreamPhase('paused');
      return;
    }

    if (hasPending) {
      connectStream(activeComplaint.id);
    } else {
      setStreamPhase('complete');
    }

    return () => {
      stopStream();
    };
  }, [activeComplaint?.id, connectStream, stopStream]);

  // Live ticking counter while SSE pipeline is actively streaming
  useEffect(() => {
    if (streamPhase !== 'streaming') return;
    const timer = window.setInterval(() => {
      setLiveExtraSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [streamPhase]);

  const isEmergency = Boolean(
    activeComplaint &&
      (activeComplaint.safety_flag === true || activeComplaint.urgency === 4),
  );
  const triageCompleted = Boolean(
    activeComplaint?.trace.some(
      (s) => s.agent === 'Triage' && isStepCompleteOrSkipped(s.status),
    ),
  );
  const needsSafetyAck = Boolean(
    triageCompleted &&
      isEmergency &&
      activeComplaint &&
      !activeComplaint.safety_acknowledged,
  );
  const missingQuestions = (activeComplaint?.missing_info || []).slice(0, 2);
  const needsFollowup = Boolean(
    triageCompleted &&
      activeComplaint &&
      missingQuestions.length > 0 &&
      !activeComplaint.followup_resolved,
  );

  async function handleAcknowledgeSafety() {
    if (!activeComplaint) return;
    setIsSavingFollowup(true);
    setFollowupError(null);
    try {
      const updated = await submitFollowup(activeComplaint.id, {
        acknowledgeSafety: true,
      });
      onReplaceComplaint(updated);
      connectStream(activeComplaint.id);
    } catch (err) {
      setFollowupError(
        err instanceof Error
          ? err.message
          : t('Unable to continue pipeline.', 'پائپ لائن جاری نہیں رہ سکی۔'),
      );
    } finally {
      setIsSavingFollowup(false);
    }
  }

  async function handleSubmitFollowup(skipped: boolean) {
    if (!activeComplaint) return;
    setIsSavingFollowup(true);
    setFollowupError(null);
    try {
      const updated = await submitFollowup(activeComplaint.id, {
        answers: skipped ? {} : followupDrafts,
        skipped,
        acknowledgeSafety: isEmergency ? true : undefined,
      });
      onReplaceComplaint(updated);
      connectStream(activeComplaint.id);
    } catch (err) {
      setFollowupError(
        err instanceof Error
          ? err.message
          : t('Unable to save follow-up details.', 'اضافی تفصیلات محفوظ نہیں ہو سکیں۔'),
      );
    } finally {
      setIsSavingFollowup(false);
    }
  }

  function handleRetryStep(agentName: string) {
    if (!activeComplaint) return;
    setFailedStepError(null);
    connectStream(activeComplaint.id, agentName);
  }

  function toggleDetails(stepKey: string) {
    setExpandedSteps((prev) => ({
      ...prev,
      [stepKey]: !prev[stepKey],
    }));
  }

  const baseSeconds = getDefaultSeconds(activeComplaint);
  const totalSecondsDisplay =
    streamPhase === 'complete'
      ? baseSeconds
      : baseSeconds + liveExtraSeconds;

  const isFinished =
    streamPhase === 'complete' &&
    Boolean(
      activeComplaint &&
        activeComplaint.trace.length > 0 &&
        activeComplaint.trace.every((s) => isStepCompleteOrSkipped(s.status)),
    );

  return (
    <div className="space-y-6">
      {/* Header + Complaint Selector */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-[#DCE6DF] pb-5">
        <div className="space-y-1.5">
          <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-[#112218]">
            {t('Live Agents', 'لائیو ایجنٹس')}
          </h1>
          <p className="text-sm sm:text-lg text-[#4A5D50]">
            {t(
              'Real-time multi-agent pipeline streamed live from server to browser.',
              'سرور سے براؤزر تک تمام ایجنٹس کی کارروائی براہِ راست دیکھیں۔',
            )}
          </p>
        </div>

        {complaints.length > 0 && (
          <select
            aria-label={t('Select complaint for agent trace', 'شکایت منتخب کریں')}
            value={activeComplaint?.id || ''}
            onChange={(e) => onSelectComplaint(e.target.value)}
            className="min-h-[48px] w-full sm:w-auto max-w-full rounded-xl border border-[#C9D8CE] bg-white px-4 py-2.5 text-sm sm:text-base font-medium text-[#112218] focus:border-[#0D6E43] focus:outline-none"
          >
            {complaints.map((c) => (
              <option key={c.id} value={c.id}>
                {c.reference_no || c.id} · {c.area}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Basic Mode or Cached Hit Status Banner */}
      {(activeComplaint?.prepared_mode === 'basic' ||
        activeComplaint?.cached_hit ||
        aiStatus?.mode === 'basic') && (
        <div
          role="status"
          className="rounded-xl border border-[#DCE6DF] bg-[#F4F8F5] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-[#273A2E]"
        >
          <span>
            {activeComplaint?.cached_hit
              ? t(
                  'Loaded from cache (0 AI calls used).',
                  'کیش سے لوڈ کیا گیا (کوئی اے آئی کال استعمال نہیں ہوئی)۔',
                )
              : t(
                  'AI quota is reached. Awaaz is continuing in basic mode using reliable local preparation.',
                  'اے آئی کوٹہ پورا ہو چکا ہے۔ آواز بنیادی موڈ میں مقامی اصولوں کے ساتھ جاری ہے۔',
                )}
          </span>
          {typeof activeComplaint?.gemini_calls_used === 'number' && (
            <span className="font-mono-tabular text-xs font-semibold text-[#0D6E43]">
              {t(
                `AI calls: ${activeComplaint.gemini_calls_used}`,
                `اے آئی کالز: ${activeComplaint.gemini_calls_used}`,
              )}
            </span>
          )}
        </div>
      )}

      {/* Prominent Total Time Counter Banner */}
      {activeComplaint && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          className={`rounded-2xl border px-4 py-4 sm:px-6 sm:py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 ${
            streamPhase === 'error'
              ? 'bg-[#FEF2F2] border-[#E7B7B7] text-[#7F1D1D]'
              : isFinished
                ? 'bg-[#E9F6EE] border-[#A7DCBD] text-[#084D2E]'
                : 'bg-white border-[#C9D8CE] text-[#112218]'
          }`}
        >
          <div className="flex items-center gap-3.5">
            <div
              className={`h-11 w-11 rounded-full flex items-center justify-center shrink-0 border ${
                streamPhase === 'error'
                  ? 'bg-[#FEE2E2] border-[#F5B5B5] text-[#991B1B]'
                  : isFinished
                    ? 'bg-[#D5EFE0] border-[#8ED0A9] text-[#0D6E43]'
                    : 'bg-[#EEF7F1] border-[#BBE0CB] text-[#0D6E43]'
              }`}
            >
              {streamPhase === 'streaming' ? (
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              ) : streamPhase === 'error' ? (
                <AlertTriangle className="h-5 w-5" aria-hidden="true" />
              ) : isFinished ? (
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Timer className="h-5 w-5" aria-hidden="true" />
              )}
            </div>

            <div>
              <p className="text-base sm:text-2xl font-bold tracking-tight font-mono-tabular">
                {isFinished
                  ? t(
                      `Complaint prepared in ${totalSecondsDisplay} ${
                        totalSecondsDisplay === 1 ? 'second' : 'seconds'
                      }`,
                      `شکایت ${totalSecondsDisplay} سیکنڈ میں تیار ہو گئی`,
                    )
                  : streamPhase === 'error'
                    ? t(
                        `Stopped on ${failedStepError?.agent || 'agent'} · ${totalSecondsDisplay}s elapsed`,
                        `${failedStepError?.agent || 'ایجنٹ'} پر رک گیا · ${totalSecondsDisplay} سیکنڈ`,
                      )
                    : streamPhase === 'paused'
                      ? t(
                          `Waiting for citizen input · ${totalSecondsDisplay}s elapsed`,
                          `شہری کے جواب کا انتظار · ${totalSecondsDisplay} سیکنڈ`,
                        )
                      : t(
                          `Preparing complaint… ${totalSecondsDisplay}s`,
                          `شکایت تیار کی جا رہی ہے… ${totalSecondsDisplay} سیکنڈ`,
                        )}
              </p>
              <p className="text-sm sm:text-base opacity-85">
                {isFinished
                  ? t(
                      'All agents finished. Ready to review Urdu and English letters.',
                      'تمام ایجنٹس مکمل ہو گئے۔ اردو اور انگریزی مسودے دیکھنے کے لیے تیار ہیں۔',
                    )
                  : streamPhase === 'error'
                    ? t(
                        'Retry the failed step below without losing completed progress.',
                        'پچھلے مراحل محفوظ ہیں؛ نیچے سے ناکام مرحلہ دوبارہ چلائیں۔',
                      )
                    : streamPhase === 'paused'
                      ? t(
                          'Confirm safety or answer optional follow-up details below to continue.',
                          'آگے بڑھنے کے لیے حفاظت کی تصدیق کریں یا اختیاری تفصیلات درج کریں۔',
                        )
                      : t(
                          'Streaming step-by-step progress over Server-Sent Events.',
                          'ہر مرحلے کی پیشرفت براہِ راست موصول ہو رہی ہے۔',
                        )}
              </p>
            </div>
          </div>

          {isFinished && (
            <button
              type="button"
              onClick={() => onGoToReview(activeComplaint.id)}
              className="min-h-[48px] rounded-xl bg-[#0D6E43] hover:bg-[#095432] text-white px-5 sm:px-6 py-3 text-sm sm:text-base font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <span>{t('Open in Review', 'جائزہ صفحے پر جائیں')}</span>
              <ArrowRight
                className={`h-5 w-5 shrink-0 ${isUrdu ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>
          )}
        </motion.div>
      )}

      {/* Emergency Banner when safety_flag is true or urgency is 4 */}
      {isEmergency && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          role="alert"
          className="rounded-2xl border border-[#D98282] bg-[#FEF2F2] p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 text-[#7F1D1D]"
        >
          <div className="flex items-start gap-4">
            <div className="h-11 w-11 rounded-full bg-[#FEE2E2] border border-[#F5B5B5] flex items-center justify-center shrink-0">
              <PhoneCall className="h-5 w-5 text-[#991B1B]" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <p className="text-base sm:text-xl font-bold text-[#7F1D1D]">
                {t(
                  'If someone is in danger, call Rescue 1122 or Police 15 now',
                  'اگر کسی کی جان کو خطرہ ہے تو فوراً ریسکیو 1122 یا پولیس 15 پر کال کریں',
                )}
              </p>
              <p className="text-sm sm:text-base text-[#991B1B]">
                {t(
                  'Triage flagged an immediate life-safety or high-urgency risk in this report.',
                  'ٹرائیج ایجنٹ نے اس شکایت میں فوری خطرے یا ہنگامی صورتحال کی نشاندہی کی ہے۔',
                )}
              </p>
            </div>
          </div>

          {needsSafetyAck && !needsFollowup && (
            <button
              type="button"
              disabled={isSavingFollowup}
              onClick={handleAcknowledgeSafety}
              className="min-h-[48px] rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white px-5 py-3 text-sm sm:text-base font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 inline-flex items-center justify-center gap-2"
            >
              {isSavingFollowup && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {isSavingFollowup
                  ? t('Continuing…', 'جاری ہے…')
                  : t('Acknowledge & Continue', 'تصدیق کریں اور آگے بڑھیں')}
              </span>
            </button>
          )}
        </motion.div>
      )}

      {/* Missing Info Follow-up Questions (up to 2) with Skip */}
      {needsFollowup && activeComplaint && (
        <motion.section
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          className="bg-white border border-[#BBE0CB] rounded-2xl p-4 sm:p-6 space-y-4"
        >
          <div className="flex items-start gap-3">
            <HelpCircle
              className="h-6 w-6 text-[#0D6E43] shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <h2 className="text-base sm:text-xl font-bold text-[#112218]">
                {t(
                  'A couple of quick details will strengthen your complaint',
                  'چند مختصر تفصیلات آپ کی شکایت کو مزید مضبوط بنائیں گی',
                )}
              </h2>
              <p className="text-sm sm:text-base text-[#4A5D50]">
                {t(
                  'Answer what you know below, or tap Skip to resume the pipeline immediately.',
                  'جو تفصیلات معلوم ہوں نیچے لکھیں، یا فوری آگے بڑھنے کے لیے چھوڑ دیں۔',
                )}
              </p>
            </div>
          </div>

          {followupError && (
            <div
              role="alert"
              className="rounded-lg border border-[#E7B7B7] bg-[#FDF2F2] px-3.5 py-2.5 text-sm font-medium text-[#8B1E1E]"
            >
              {followupError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {missingQuestions.map((question, idx) => (
              <div key={question} className="space-y-1.5">
                <label
                  htmlFor={`followup-${idx}`}
                  className="block text-sm sm:text-base font-medium text-[#112218]"
                >
                  {question}
                </label>
                <input
                  id={`followup-${idx}`}
                  type="text"
                  value={followupDrafts[question] || ''}
                  onChange={(e) =>
                    setFollowupDrafts((prev) => ({
                      ...prev,
                      [question]: e.target.value,
                    }))
                  }
                  placeholder={t('Optional answer…', 'اختیاری جواب…')}
                  className="w-full min-h-[48px] rounded-xl border border-[#C9D8CE] bg-[#FCFDFC] px-4 py-2.5 text-base text-[#112218] focus:border-[#0D6E43] focus:outline-none focus:ring-2 focus:ring-[#0D6E43]/20"
                />
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              disabled={isSavingFollowup}
              onClick={() => handleSubmitFollowup(false)}
              className="min-h-[48px] rounded-xl bg-[#0D6E43] hover:bg-[#095432] text-white px-5 sm:px-6 py-2.5 text-sm sm:text-base font-semibold cursor-pointer disabled:opacity-60 inline-flex items-center gap-2"
            >
              {isSavingFollowup && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {isSavingFollowup
                  ? t('Saving…', 'محفوظ ہو رہا ہے…')
                  : t('Save Details & Continue', 'تفصیلات محفوظ کریں اور جاری رکھیں')}
              </span>
            </button>
            <button
              type="button"
              disabled={isSavingFollowup}
              onClick={() => handleSubmitFollowup(true)}
              className="min-h-[48px] rounded-xl border border-[#C9D8CE] bg-white hover:bg-[#F4F8F5] text-[#394D40] px-5 sm:px-6 py-2.5 text-sm sm:text-base font-semibold cursor-pointer disabled:opacity-60"
            >
              {t('Skip', 'چھوڑ دیں')}
            </button>
          </div>
        </motion.section>
      )}

      {/* Empty State if no complaints */}
      {!activeComplaint && (
        <div className="bg-white border border-[#DCE6DF] rounded-2xl p-8 text-center space-y-2">
          <h2 className="text-xl font-bold text-[#112218]">
            {t('No active complaint yet', 'ابھی کوئی فعال شکایت موجود نہیں')}
          </h2>
          <p className="text-base text-[#4A5D50]">
            {t(
              'Speak or type a complaint on the Home tab to watch every agent run live.',
              'تمام ایجنٹس کو لائیو کام کرتے دیکھنے کے لیے ہوم ٹیب پر شکایت درج کریں۔',
            )}
          </p>
        </div>
      )}

      {/* Live Agent Vertical Timeline */}
      {activeComplaint && (
        <div className="bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-8">
          <ol className="relative space-y-6">
            {activeComplaint.trace.map((step, index) => {
              const isLast = index === activeComplaint.trace.length - 1;
              const { displayName, Icon: AgentIcon } = getAgentMeta(
                step.agent,
                isUrdu,
              );
              const stepKey = `${activeComplaint.id}:${step.agent}:${index}`;

              const effectiveStatus: AgentTraceStep['status'] =
                runningAgent &&
                (step.agent === runningAgent ||
                  (runningAgent === 'Critic' && step.agent.startsWith('Critic')))
                  ? 'in_progress'
                  : step.status;

              const isRunning = effectiveStatus === 'in_progress';
              const isError = effectiveStatus === 'error';
              const isSkipped = effectiveStatus === 'skipped';
              const isFlagged = Boolean(
                !isError &&
                  !isRunning &&
                  !isSkipped &&
                  (step.flagged || effectiveStatus === 'warning'),
              );
              const isDoneClean = Boolean(
                !isError &&
                  !isRunning &&
                  !isSkipped &&
                  !isFlagged &&
                  isStepCompleteOrSkipped(effectiveStatus),
              );

              const stepErrorMsg =
                step.error ||
                (failedStepError &&
                (failedStepError.agent === step.agent ||
                  (failedStepError.agent === 'Critic' &&
                    step.agent.startsWith('Critic')))
                  ? failedStepError.message
                  : null);

              const isExpanded = Boolean(expandedSteps[stepKey]);
              const rawJsonPayload = {
                agent: step.agent,
                status: effectiveStatus,
                flagged: isFlagged,
                timestamp: step.ts,
                message: step.message,
                ...(stepErrorMsg ? { error: stepErrorMsg } : {}),
                data: step.data,
              };

              return (
                <motion.li
                  key={stepKey}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, delay: index * 0.03, ease: 'easeOut' }}
                  className="relative ps-11 sm:ps-14"
                >
                  {!isLast && (
                    <span
                      aria-hidden="true"
                      className="absolute start-[17px] sm:start-[20px] top-10 bottom-[-24px] w-0.5 bg-[#DCE6DF]"
                    />
                  )}

                  {/* Timeline Status Icon (Spinner / Green Check / Amber Flag / Red Error) */}
                  <span
                    aria-label={`Status: ${
                      isRunning
                        ? 'running'
                        : isError
                          ? 'error'
                          : isFlagged
                            ? 'flagged issue'
                            : isDoneClean
                              ? 'done'
                              : isSkipped
                                ? 'skipped'
                                : 'pending'
                    }`}
                    className={`absolute start-0 top-1 h-9 w-9 sm:h-10 sm:w-10 rounded-full flex items-center justify-center border-2 transition-colors ${
                      isRunning
                        ? 'bg-[#EEF7F1] border-[#0D6E43] text-[#0D6E43]'
                        : isError
                          ? 'bg-[#FEF2F2] border-[#DC2626] text-[#991B1B]'
                          : isFlagged
                            ? 'bg-[#FEF3C7] border-[#D97706] text-[#B45309]'
                            : isDoneClean
                              ? 'bg-[#E7F4EC] border-[#0D6E43] text-[#0D6E43]'
                              : 'bg-[#F4F7F5] border-[#DCE6DF] text-[#5C6F63]'
                    }`}
                  >
                    {isRunning ? (
                      <Loader2 className="h-5 w-5 animate-spin" />
                    ) : isError ? (
                      <AlertTriangle className="h-5 w-5" />
                    ) : isFlagged ? (
                      <Flag className="h-5 w-5" />
                    ) : isDoneClean ? (
                      <CheckCircle2 className="h-5 w-5" />
                    ) : isSkipped ? (
                      <SkipForward className="h-4 w-4" />
                    ) : (
                      <Clock className="h-4 w-4" />
                    )}
                  </span>

                  {/* Step Card */}
                  <div
                    className={`rounded-2xl border p-3.5 sm:p-5 space-y-3 transition-colors ${
                      isError
                        ? 'border-[#E7B7B7] bg-[#FFF8F8]'
                        : isFlagged
                          ? 'border-[#F3D19E] bg-[#FFFDF7]'
                          : isRunning
                            ? 'border-[#9CD5B5] bg-[#F6FBF8]'
                            : 'border-[#E3ECE6] bg-[#FCFDFC]'
                    }`}
                  >
                    {/* Top Row: Agent Icon + Name + Timestamp + Show Details */}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <span
                          aria-hidden="true"
                          className={`h-9 w-9 rounded-xl flex items-center justify-center border shrink-0 ${
                            isFlagged
                              ? 'bg-[#FEF3C7] border-[#F5D08A] text-[#92400E]'
                              : isError
                                ? 'bg-[#FEE2E2] border-[#F5B5B5] text-[#991B1B]'
                                : 'bg-[#EEF7F1] border-[#CDE4D5] text-[#0D6E43]'
                          }`}
                        >
                          <AgentIcon className="h-5 w-5" />
                        </span>
                        <h2 className="text-base sm:text-xl font-bold text-[#112218]">
                          {displayName}
                        </h2>
                      </div>

                      <div className="flex items-center gap-2.5 sm:gap-3">
                        <span
                          dir="ltr"
                          className="font-mono-tabular text-xs sm:text-sm text-[#4A5D50]"
                        >
                          {formatTimestamp(step.ts)}
                        </span>
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => toggleDetails(stepKey)}
                          className="min-h-[38px] rounded-lg border border-[#C9D8CE] bg-white hover:bg-[#F2F7F4] px-3 py-1.5 text-xs sm:text-sm font-semibold text-[#112218] inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                        >
                          <span>
                            {isExpanded
                              ? t('Hide details', 'تفصیلات چھپائیں')
                              : t('Show details', 'تفصیلات دیکھیں')}
                          </span>
                          <ChevronDown
                            className={`h-4 w-4 transition-transform duration-150 ${
                              isExpanded ? 'rotate-180' : ''
                            }`}
                            aria-hidden="true"
                          />
                        </button>
                      </div>
                    </div>

                    {/* One-line plain-language message */}
                    <p
                      dir="ltr"
                      className={`text-sm sm:text-lg font-medium text-[#24382C] leading-snug ${
                        isUrdu ? 'text-right' : 'text-left'
                      }`}
                    >
                      {step.message}
                    </p>

                    {/* Per-step clear error + Retry this step button */}
                    {isError && stepErrorMsg && (
                      <div
                        role="alert"
                        className="rounded-xl border border-[#E7B7B7] bg-white p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                      >
                        <p className="text-sm sm:text-base font-medium text-[#8B1E1E]">
                          {stepErrorMsg}
                        </p>
                        <button
                          type="button"
                          onClick={() => handleRetryStep(step.agent)}
                          className="min-h-[44px] rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white px-4 py-2 text-sm sm:text-base font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <RefreshCw className="h-4 w-4" aria-hidden="true" />
                          <span>{t('Retry this step', 'یہ مرحلہ دوبارہ چلائیں')}</span>
                        </button>
                      </div>
                    )}

                    {/* Expandable "Show details" Raw JSON Panel for Judges */}
                    <AnimatePresence initial={false}>
                      {isExpanded && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.18, ease: 'easeOut' }}
                          className="overflow-hidden"
                        >
                          <div className="pt-1">
                            <pre
                              dir="ltr"
                              className="rounded-xl border border-[#DCE6DF] bg-[#112218] text-[#E6F4EC] p-3.5 sm:p-4 text-xs sm:text-sm font-mono-tabular overflow-x-auto leading-relaxed text-left"
                            >
                              {JSON.stringify(rawJsonPayload, null, 2)}
                            </pre>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </motion.li>
              );
            })}
          </ol>

          {/* Fallback connection error if pipeline halted outside a named step */}
          {streamPhase === 'error' &&
            failedStepError &&
            !activeComplaint.trace.some((s) => s.status === 'error') && (
              <div
                role="alert"
                className="mt-6 rounded-xl border border-[#E7B7B7] bg-[#FDF2F2] p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
              >
                <p className="text-sm sm:text-base font-medium text-[#8B1E1E]">
                  {failedStepError.message}
                </p>
                <button
                  type="button"
                  onClick={() => handleRetryStep(failedStepError.agent)}
                  className="min-h-[44px] rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white px-4 py-2 text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  <span>{t('Retry this step', 'یہ مرحلہ دوبارہ چلائیں')}</span>
                </button>
              </div>
            )}
        </div>
      )}

      {/* Compact Bilingual Summary Card (readable on phone & projector) */}
      {activeComplaint && (
        <div className="bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center gap-2.5 text-sm sm:text-base text-[#4A5D50]">
            <span dir="ltr" className="font-mono-tabular font-bold text-[#112218]">
              {activeComplaint.reference_no || activeComplaint.id}
            </span>
            <span aria-hidden="true">·</span>
            <span>{activeComplaint.area}</span>
            <span aria-hidden="true">·</span>
            <span>{formatCategoryLabel(activeComplaint.category, uiLang)}</span>
            <span aria-hidden="true">·</span>
            <UrgencyText urgency={activeComplaint.urgency} />
          </div>

          <p dir="ltr" className="text-base sm:text-xl font-semibold text-[#112218]">
            {activeComplaint.summary_en}
          </p>
          <p
            dir="rtl"
            lang="ur"
            className="font-urdu-ui text-base sm:text-xl text-[#0D6E43] text-right"
          >
            {activeComplaint.summary_ur}
          </p>

          {activeComplaint.critic &&
            activeComplaint.critic.remaining_issues.length > 0 && (
              <div className="border-t border-[#E6EEE8] pt-4 space-y-2">
                <p className="text-sm font-semibold text-[#8F430C]">
                  {t(
                    `Notes from Critic Review (${activeComplaint.critic.rounds} ${
                      activeComplaint.critic.rounds === 1 ? 'round' : 'rounds'
                    })`,
                    `نقاد ایجنٹ کے نکات (${activeComplaint.critic.rounds} دور)`,
                  )}
                </p>
                <ul className="space-y-1.5 text-sm sm:text-base text-[#394D40]">
                  {activeComplaint.critic.remaining_issues.map((issue, idx) => (
                    <li key={idx}>
                      <span className="font-semibold text-[#112218]">
                        [{issue.severity}] {issue.type}:
                      </span>{' '}
                      {issue.detail}
                    </li>
                  ))}
                </ul>
              </div>
            )}
        </div>
      )}
    </div>
  );
}
