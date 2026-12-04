import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Clock,
  Database,
  FileText,
  Flame,
  Loader2,
  MapPin,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AiStatusInfo,
  ComplaintRecord,
  Department,
  InsightsBriefingResult,
} from '../types/complaint.ts';
import { HotspotInsightsMap } from '../components/LeafletMap.tsx';
import { formatCategoryLabel } from '../components/StatusLabel.tsx';
import { formatTimestamp } from '../lib/format.ts';
import {
  clearDemoInsightsData,
  generateInsightsBriefing,
  loadDemoInsightsData,
} from '../lib/api.ts';
import { useUiLanguage } from '../lib/i18n.tsx';

interface InsightsPageProps {
  complaints: ComplaintRecord[];
  departments: Department[];
  onReplaceComplaints: (next: ComplaintRecord[]) => void;
  aiStatus?: AiStatusInfo | null;
  onRefreshAiStatus?: () => void;
}

interface AreaCategoryCluster {
  key: string;
  area: string;
  category: string;
  count: number;
  last10DaysCount: number;
  demoCount: number;
}

export function InsightsPage({
  complaints,
  departments,
  onReplaceComplaints,
  aiStatus,
  onRefreshAiStatus,
}: InsightsPageProps) {
  const { uiLang, t } = useUiLanguage();
  const [isLoadingDemo, setIsLoadingDemo] = useState(false);
  const [isClearingDemo, setIsClearingDemo] = useState(false);
  const [demoMessage, setDemoMessage] = useState<string | null>(null);
  const [demoError, setDemoError] = useState<string | null>(null);

  const [isGeneratingBriefing, setIsGeneratingBriefing] = useState(false);
  const [briefing, setBriefing] = useState<InsightsBriefingResult | null>(null);
  const [briefingError, setBriefingError] = useState<string | null>(null);

  const stats = useMemo(() => {
    const nowMs = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const tenDaysAgoMs = nowMs - 10 * dayMs;

    const demoCount = complaints.filter((c) => c.demo === true).length;
    const realCount = complaints.length - demoCount;
    const openActive = complaints.filter((c) => c.status !== 'resolved').length;
    const escalated = complaints.filter((c) => c.status === 'escalated').length;
    const resolved = complaints.filter((c) => c.status === 'resolved').length;

    const categoryMap: Record<string, number> = {};
    const areaMap: Record<string, number> = {};
    const clusterMap = new Map<string, AreaCategoryCluster>();

    let totalDaysOpen = 0;

    for (const c of complaints) {
      categoryMap[c.category] = (categoryMap[c.category] || 0) + 1;
      areaMap[c.area] = (areaMap[c.area] || 0) + 1;

      const createdMs = new Date(c.created_at).getTime();
      const clusterKey = `${c.area}|||${c.category}`;
      const existing = clusterMap.get(clusterKey) || {
        key: clusterKey,
        area: c.area,
        category: c.category,
        count: 0,
        last10DaysCount: 0,
        demoCount: 0,
      };
      existing.count += 1;
      if (c.demo) {
        existing.demoCount += 1;
      }
      if (Number.isFinite(createdMs) && createdMs >= tenDaysAgoMs) {
        existing.last10DaysCount += 1;
      }
      clusterMap.set(clusterKey, existing);

      let endMs = nowMs;
      if (c.status === 'resolved' && c.timeline.length > 0) {
        const resolvedEvt = [...c.timeline]
          .reverse()
          .find((evt) => /resolved/i.test(evt.event));
        const candidateMs = new Date(
          (resolvedEvt || c.timeline[c.timeline.length - 1]).ts,
        ).getTime();
        if (Number.isFinite(candidateMs) && candidateMs >= createdMs) {
          endMs = candidateMs;
        }
      }
      if (Number.isFinite(createdMs)) {
        totalDaysOpen += Math.max(0, (endMs - createdMs) / dayMs);
      }
    }

    const averageDaysOpen =
      complaints.length > 0
        ? Number((totalDaysOpen / complaints.length).toFixed(1))
        : 0;

    const categoryEntries = Object.entries(categoryMap).sort(
      (a, b) => b[1] - a[1],
    );
    const areaEntries = Object.entries(areaMap).sort((a, b) => b[1] - a[1]);
    const clusters = Array.from(clusterMap.values()).sort(
      (a, b) =>
        b.count - a.count ||
        b.last10DaysCount - a.last10DaysCount ||
        a.area.localeCompare(b.area),
    );

    return {
      total: complaints.length,
      demoCount,
      realCount,
      openActive,
      escalated,
      resolved,
      averageDaysOpen,
      categoryEntries,
      areaEntries,
      clusters,
    };
  }, [complaints]);

  async function handleLoadDemoData() {
    setIsLoadingDemo(true);
    setDemoError(null);
    setDemoMessage(null);
    try {
      const firstGeo = complaints.find(
        (c) => !c.demo && c.location && Number.isFinite(c.location.lat) && Number.isFinite(c.location.lng),
      );
      const center = firstGeo?.location
        ? { centerLat: firstGeo.location.lat, centerLng: firstGeo.location.lng }
        : undefined;
      const res = await loadDemoInsightsData(center);
      onReplaceComplaints(res.complaints);
      setBriefing(null);
      setBriefingError(null);
      setDemoMessage(
        t(
          `Loaded ${res.inserted} demo complaints (demo: true) across 8 neighborhoods, including 9 water supply reports in one area within 10 days.`,
          `8 علاقوں میں ${res.inserted} ڈیمو شکایات (demo: true) شامل کر دی گئیں، جن میں گزشتہ 10 دنوں میں ایک ہی علاقے سے پانی کی 9 شکایات شامل ہیں۔`,
        ),
      );
    } catch (err) {
      setDemoError(
        err instanceof Error
          ? err.message
          : t('Unable to load demo dataset.', 'ڈیمو ڈیٹا لوڈ نہیں ہو سکا۔'),
      );
    } finally {
      setIsLoadingDemo(false);
    }
  }

  async function handleClearDemoData() {
    setIsClearingDemo(true);
    setDemoError(null);
    setDemoMessage(null);
    try {
      const res = await clearDemoInsightsData();
      onReplaceComplaints(res.complaints);
      setBriefing(null);
      setBriefingError(null);
      setDemoMessage(
        t(
          'Removed demo records. Only live complaints remain.',
          'ڈیمو ریکارڈز ہٹا دیے گئے۔ اب صرف اصل شکایات باقی ہیں۔',
        ),
      );
    } catch (err) {
      setDemoError(
        err instanceof Error
          ? err.message
          : t('Unable to clear demo dataset.', 'ڈیمو ڈیٹا صاف نہیں ہو سکا۔'),
      );
    } finally {
      setIsClearingDemo(false);
    }
  }

  async function handleGenerateBriefing() {
    setIsGeneratingBriefing(true);
    setBriefingError(null);
    try {
      const result = await generateInsightsBriefing();
      setBriefing(result);
    } catch (err) {
      setBriefingError(
        err instanceof Error
          ? err.message
          : t(
              'Insights Agent failed to generate briefing.',
              'بصیرت ایجنٹ بریفنگ تیار کرنے میں ناکام رہا۔',
            ),
      );
    } finally {
      setIsGeneratingBriefing(false);
      onRefreshAiStatus?.();
    }
  }

  const maxCategoryCount = stats.categoryEntries[0]?.[1] || 1;
  const maxAreaCount = stats.areaEntries[0]?.[1] || 1;
  const topClusterMax = stats.clusters[0]?.count || 1;

  return (
    <div className="space-y-8">
      {/* Header & Primary Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 border-b border-[#DCE6DF] pb-5">
        <div className="space-y-1.5">
          <h1 className="text-2xl sm:text-3xl xl:text-4xl font-bold tracking-tight text-[#112218]">
            {t('Insights', 'بصیرت اور اعداد و شمار')}
          </h1>
          <p className="text-sm sm:text-base xl:text-lg text-[#4A5D50]">
            {t(
              'Neighborhood complaint patterns, category breakdown, turnaround time, and bilingual councillor briefings.',
              'محلوں کے لحاظ سے شکایات کے رجحانات، اقسام، اوسط مدت اور کونسلر کے لیے دو لسانی بریفنگ۔',
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleLoadDemoData}
            disabled={isLoadingDemo || isClearingDemo}
            className="inline-flex items-center gap-2 min-h-[44px] rounded-xl border border-[#C6D8CC] bg-white hover:bg-[#F3F8F5] disabled:opacity-60 text-[#112218] px-4 py-2 text-sm font-semibold transition-colors cursor-pointer"
          >
            {isLoadingDemo ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#0D6E43]" />
            ) : (
              <Database className="w-4 h-4 text-[#0D6E43]" />
            )}
            <span>{t('Load demo data', 'ڈیمو ڈیٹا لوڈ کریں')}</span>
          </button>

          {stats.demoCount > 0 && (
            <button
              type="button"
              onClick={handleClearDemoData}
              disabled={isClearingDemo || isLoadingDemo}
              className="inline-flex items-center gap-1.5 min-h-[44px] rounded-xl border border-[#DCE6DF] bg-[#F8FAF8] hover:bg-[#EEF4F0] disabled:opacity-60 text-[#4A5D50] px-3.5 py-2 text-sm font-medium transition-colors cursor-pointer"
            >
              {isClearingDemo ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Trash2 className="w-4 h-4" />
              )}
              <span>{t('Clear demo data', 'ڈیمو ڈیٹا ہٹائیں')}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleGenerateBriefing}
            disabled={isGeneratingBriefing || stats.total === 0}
            className="inline-flex items-center gap-2 min-h-[44px] rounded-xl bg-[#0D6E43] hover:bg-[#095332] disabled:opacity-60 text-white px-4 py-2 text-sm font-semibold transition-colors cursor-pointer"
          >
            {isGeneratingBriefing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
            <span>{t('Generate briefing', 'بریفنگ تیار کریں')}</span>
          </button>
        </div>
      </div>

      {/* Demo Data Notice / Status */}
      {stats.demoCount > 0 && (
        <div className="bg-[#F3F8F5] border border-[#C6D8CC] rounded-2xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex items-start sm:items-center gap-2.5">
            <span className="inline-block rounded-md bg-[#E1F0E7] border border-[#B7D7C4] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[#084D2E] shrink-0">
              {t('Demo Data', 'ڈیمو ڈیٹا')}
            </span>
            <p className="text-xs sm:text-sm text-[#1F3527]">
              {t(
                `Showing ${stats.demoCount} demo complaints (demo: true) alongside ${stats.realCount} live citizen records. For demonstration purposes only.`,
                `${stats.realCount} اصل شہری شکایات کے ساتھ ${stats.demoCount} ڈیمو شکایات (demo: true) دکھائی جا رہی ہیں۔ صرف ڈیمو مقصد کے لیے۔`,
              )}
            </p>
          </div>
          {demoMessage && (
            <span className="text-xs font-medium text-[#0D6E43] shrink-0">
              {t('Dataset active', 'ڈیمو ڈیٹا فعال')}
            </span>
          )}
        </div>
      )}

      {demoMessage && stats.demoCount === 0 && (
        <div className="bg-[#F3F8F5] border border-[#DCE6DF] rounded-xl px-4 py-2.5 text-xs sm:text-sm text-[#394D40]">
          {demoMessage}
        </div>
      )}

      {demoError && (
        <div
          role="alert"
          className="bg-[#FDF3F3] border border-[#E7B7B7] rounded-xl px-4 py-3 flex items-center gap-2 text-sm text-[#8B1E1E]"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{demoError}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-5 space-y-1.5">
          <p className="text-xs font-medium text-[#4A5D50]">
            {t('Total Complaints', 'کل شکایات')}
          </p>
          <p className="text-2xl sm:text-3xl font-bold text-[#112218] tabular-nums">
            {stats.total}
          </p>
          <p className="text-xs text-[#4A5D50]">
            {stats.demoCount > 0
              ? t(
                  `${stats.demoCount} demo · ${stats.realCount} live`,
                  `${stats.demoCount} ڈیمو · ${stats.realCount} اصل`,
                )
              : t(
                  `${stats.realCount} citizen records`,
                  `${stats.realCount} شہری ریکارڈز`,
                )}
          </p>
        </div>

        <div className="bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-[#4A5D50]">
              {t('Average Days Open', 'اوسط کھلے دن')}
            </p>
            <Clock className="w-4 h-4 text-[#0D6E43]" />
          </div>
          <p dir="ltr" className="text-2xl sm:text-3xl font-bold text-[#0D6E43] tabular-nums">
            {stats.averageDaysOpen}d
          </p>
          <p className="text-xs text-[#4A5D50]">
            {t(
              'Mean duration across open & closed',
              'کھلی اور بند شکایات کا اوسط',
            )}
          </p>
        </div>

        <div className="bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-5 space-y-1.5">
          <p className="text-xs font-medium text-[#4A5D50]">
            {t('Open / Active', 'زیرِ غور / فعال')}
          </p>
          <p className="text-2xl sm:text-3xl font-bold text-[#112218] tabular-nums">
            {stats.openActive}
          </p>
          <p className="text-xs text-[#4A5D50]">
            {t(
              `${stats.escalated} escalated to Level 2`,
              `${stats.escalated} اعلیٰ سطح پر بھیجی گئیں`,
            )}
          </p>
        </div>

        <div className="bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-5 space-y-1.5">
          <p className="text-xs font-medium text-[#4A5D50]">
            {t('Resolved', 'حل شدہ')}
          </p>
          <p className="text-2xl sm:text-3xl font-bold text-[#084D2E] tabular-nums">
            {stats.resolved}
          </p>
          <p className="text-xs text-[#4A5D50]">
            {t('Closed by citizen', 'شہری کی جانب سے بند')}
          </p>
        </div>
      </div>

      {/* Live Civic Hotspot Map */}
      <section className="bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-[#E6EEE8] pb-3.5">
          <div className="flex items-start gap-2.5">
            <MapPin className="w-5 h-5 text-[#0D6E43] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-0.5">
              <h2 className="text-lg font-semibold text-[#112218]">
                {t('Live Civic Hotspot Map', 'لائیو شہری ہاٹ اسپاٹ نقشہ')}
              </h2>
              <p className="text-xs sm:text-sm text-[#4A5D50]">
                {t(
                  'Privacy-safe civic markers scaled by cluster density and neighbor support. Map data © OpenStreetMap contributors.',
                  'کلسٹر کی شدت اور شہری حمایت کے لحاظ سے نشان زد محفوظ نقشہ۔ نقشے کا ڈیٹا © OpenStreetMap contributors۔',
                )}
              </p>
            </div>
          </div>
          {stats.demoCount > 0 && (
            <span className="self-start rounded-md bg-[#E1F0E7] border border-[#B7D7C4] px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-[#084D2E] shrink-0">
              {t('Demo data', 'ڈیمو ڈیٹا')}
            </span>
          )}
        </div>

        <HotspotInsightsMap complaints={complaints} lang={uiLang} />
      </section>

      {/* Insights Agent Councillor Briefing */}
      <section className="bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#E6EEE8] pb-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#E1F0E7] text-[#0D6E43] flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="space-y-0.5">
              <h2 className="text-lg font-semibold text-[#112218]">
                {t(
                  'Insights Agent — Councillor Briefing',
                  'بصیرت ایجنٹ — کونسلر بریفنگ',
                )}
              </h2>
              <p className="text-xs sm:text-sm text-[#4A5D50]">
                {t(
                  'Identifies the top 3 area + category hotspots and prepares a factual Urdu & English briefing using observed counts only.',
                  'علاقے اور قسم کے لحاظ سے 3 اہم ہاٹ اسپاٹس کی نشاندہی کر کے اردو اور انگریزی میں حقائق پر مبنی بریفنگ تیار کرتا ہے۔',
                )}
              </p>
            </div>
          </div>

          {briefing?.generated_at && (
            <div className="text-xs text-[#4A5D50] sm:text-right shrink-0">
              <p>
                {t('Generated', 'تیار شدہ:')}{' '}
                <span dir="ltr">{formatTimestamp(briefing.generated_at)}</span>
              </p>
              {typeof briefing.total_analyzed === 'number' && (
                <p>
                  {t(
                    `${briefing.total_analyzed} complaints analyzed`,
                    `${briefing.total_analyzed} شکایات کا تجزیہ`,
                  )}
                  {briefing.demo_count ? ` (${briefing.demo_count} demo)` : ''}
                </p>
              )}
            </div>
          )}
        </div>

        {aiStatus?.mode === 'basic' && (
          <div className="rounded-xl border border-[#DCE6DF] bg-[#F4F8F5] px-4 py-2.5 text-xs sm:text-sm text-[#394D40]">
            {t(
              'Basic mode active: briefings are generated offline from observed counts without using AI quota.',
              'بنیادی موڈ فعال ہے: بریفنگ بغیر اے آئی کوٹہ استعمال کیے مقامی اعداد و شمار سے تیار کی جاتی ہے۔',
            )}
          </div>
        )}

        {briefingError && (
          <div
            role="alert"
            className="bg-[#FDF3F3] border border-[#E7B7B7] rounded-xl px-4 py-3 flex items-start gap-2.5 text-sm text-[#8B1E1E]"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold">
                {t('Unable to generate briefing', 'بریفنگ تیار نہیں ہو سکی')}
              </p>
              <p className="text-xs sm:text-sm">{briefingError}</p>
            </div>
          </div>
        )}

        {isGeneratingBriefing && (
          <div className="bg-[#F8FAF8] border border-[#DCE6DF] rounded-xl p-6 flex items-center gap-3 text-sm text-[#394D40]">
            <Loader2 className="w-5 h-5 animate-spin text-[#0D6E43] shrink-0" />
            <span>
              {t(
                `Insights Agent is analyzing ${stats.total} complaint records and preparing Urdu & English councillor briefings…`,
                `بصیرت ایجنٹ ${stats.total} شکایات کا تجزیہ کر کے اردو اور انگریزی بریفنگ تیار کر رہا ہے…`,
              )}
            </span>
          </div>
        )}

        {!isGeneratingBriefing && !briefing && (
          <div className="bg-[#F8FAF8] border border-dashed border-[#C6D8CC] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <p className="text-sm text-[#394D40]">
              {t(
                'Click Generate briefing to have the Insights Agent summarize the top 3 repeating clusters into a concise bilingual report for local councillors.',
                'مقامی کونسلرز کے لیے سرفہرست 3 مسئلہ زدہ کلسٹرز کا دو لسانی خلاصہ حاصل کرنے کے لیے بریفنگ تیار کریں پر کلک کریں۔',
              )}
            </p>
            <button
              type="button"
              onClick={handleGenerateBriefing}
              disabled={stats.total === 0}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] rounded-xl bg-[#0D6E43] hover:bg-[#095332] disabled:opacity-60 text-white px-4 py-2 text-sm font-semibold shrink-0 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              <span>{t('Generate briefing', 'بریفنگ تیار کریں')}</span>
            </button>
          </div>
        )}

        {!isGeneratingBriefing && briefing && (
          <div className="space-y-5">
            {briefing.hotspots.length > 0 && (
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#4A5D50]">
                  {t(
                    `Top ${briefing.hotspots.length} Identified Hotspots`,
                    `سرفہرست ${briefing.hotspots.length} شناخت شدہ ہاٹ اسپاٹس`,
                  )}
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                  {briefing.hotspots.slice(0, 3).map((spot, idx) => (
                    <div
                      key={`${spot.area}-${spot.category}-${idx}`}
                      className="rounded-xl border border-[#DCE6DF] bg-[#F8FAF8] p-4 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold text-[#0D6E43]">
                          #{idx + 1} · {formatCategoryLabel(spot.category, uiLang)}
                        </span>
                        <span className="font-mono-tabular rounded-md bg-[#E1F0E7] px-2 py-0.5 text-xs font-bold text-[#084D2E] shrink-0">
                          {t(`${spot.count} reports`, `${spot.count} شکایات`)}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-[#112218]">
                        {spot.area}
                      </p>
                      <p dir="ltr" className="text-xs text-[#394D40] leading-relaxed">
                        {spot.note}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div
                dir="ltr"
                className="rounded-xl border border-[#DCE6DF] bg-[#FCFEFC] p-4 sm:p-5 space-y-2 text-left"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#4A5D50]">
                    Councillor Briefing (English)
                  </h3>
                  {stats.demoCount > 0 && (
                    <span className="text-[11px] font-medium text-[#4A5D50]">
                      Includes demo data
                    </span>
                  )}
                </div>
                <p className="text-sm sm:text-base text-[#112218] leading-relaxed whitespace-pre-line">
                  {briefing.briefing_en}
                </p>
              </div>

              <div
                dir="rtl"
                lang="ur"
                className="rounded-xl border border-[#DCE6DF] bg-[#FCFEFC] p-4 sm:p-5 space-y-2 text-right"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-urdu-ui text-xs font-semibold text-[#4A5D50]">
                    کونسلر بریفنگ (اردو)
                  </h3>
                  {stats.demoCount > 0 && (
                    <span className="font-urdu-ui text-[11px] text-[#4A5D50]">
                      ڈیمو ڈیٹا شامل ہے
                    </span>
                  )}
                </div>
                <p className="font-urdu text-base sm:text-lg text-[#112218] leading-loose whitespace-pre-line">
                  {briefing.briefing_ur}
                </p>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Hotspots Card + Category & Area Distributions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Hotspots Cluster Card */}
        <section className="lg:col-span-5 bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-6 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Flame className="w-4 h-4 text-[#B45309]" />
                <h2 className="text-lg font-semibold text-[#112218]">
                  {t('Area + Category Hotspots', 'علاقہ اور قسم کے ہاٹ اسپاٹس')}
                </h2>
              </div>
              <p className="text-xs text-[#4A5D50]">
                {t(
                  'Repeating civic issue clusters ranked by report count',
                  'بار بار آنے والے مسائل کی تعداد کے لحاظ سے ترتیب',
                )}
              </p>
            </div>
          </div>

          {stats.clusters.length === 0 ? (
            <p className="text-sm text-[#4A5D50]">
              {t('No clusters recorded yet.', 'ابھی کوئی کلسٹر موجود نہیں۔')}
            </p>
          ) : (
            <div className="space-y-3">
              {stats.clusters.slice(0, 7).map((cluster) => {
                const isSevereHotspot = cluster.last10DaysCount >= 5;
                const pct = Math.max(
                  10,
                  Math.round((cluster.count / topClusterMax) * 100),
                );
                return (
                  <div
                    key={cluster.key}
                    className={`rounded-xl border p-3.5 space-y-2 ${
                      isSevereHotspot
                        ? 'border-[#E6C596] bg-[#FFFBF4]'
                        : 'border-[#E6EEE8] bg-[#FCFEFC]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="space-y-0.5 min-w-0">
                        <p className="text-sm font-semibold text-[#112218] truncate">
                          {cluster.area}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#4A5D50]">
                          <span className="font-medium text-[#084D2E]">
                            {formatCategoryLabel(cluster.category, uiLang)}
                          </span>
                          {cluster.last10DaysCount > 0 && (
                            <span>
                              ·{' '}
                              {t(
                                `${cluster.last10DaysCount} in last 10 days`,
                                `گزشتہ 10 دنوں میں ${cluster.last10DaysCount}`,
                              )}
                            </span>
                          )}
                          {cluster.demoCount > 0 && (
                            <span className="rounded bg-[#EEF4F0] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[#4A5D50]">
                              {t('demo', 'ڈیمو')}
                            </span>
                          )}
                        </div>
                      </div>
                      <span
                        className={`font-mono-tabular rounded-md px-2 py-0.5 text-xs font-bold shrink-0 ${
                          isSevereHotspot
                            ? 'bg-[#FDE8C8] text-[#92400E]'
                            : 'bg-[#E1F0E7] text-[#084D2E]'
                        }`}
                      >
                        {cluster.count}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#EEF4F0] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          isSevereHotspot ? 'bg-[#C27803]' : 'bg-[#0D6E43]'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Complaints by Category & Area */}
        <div className="lg:col-span-7 grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* By Category */}
          <section className="bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#0D6E43]" />
              <h2 className="text-lg font-semibold text-[#112218]">
                {t('By Category', 'اقسام کے لحاظ سے')}
              </h2>
            </div>
            {stats.categoryEntries.length === 0 ? (
              <p className="text-sm text-[#4A5D50]">
                {t('No complaints yet.', 'ابھی کوئی شکایت موجود نہیں۔')}
              </p>
            ) : (
              <div className="space-y-3.5">
                {stats.categoryEntries.map(([category, count]) => {
                  const pct = Math.max(
                    10,
                    Math.round((count / maxCategoryCount) * 100),
                  );
                  return (
                    <div key={category} className="space-y-1.5">
                      <div className="flex items-center justify-between text-sm">
                        <span className="font-medium text-[#112218] truncate pe-2">
                          {formatCategoryLabel(category, uiLang)}
                        </span>
                        <span className="font-mono-tabular text-xs font-semibold text-[#0D6E43]">
                          {count}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[#EEF4F0] overflow-hidden">
                        <div
                          className="h-full bg-[#0D6E43] rounded-full"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* By Area */}
          <section className="bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-[#0D6E43]" />
              <h2 className="text-lg font-semibold text-[#112218]">
                {t('By Area', 'علاقے کے لحاظ سے')}
              </h2>
            </div>
            {stats.areaEntries.length === 0 ? (
              <p className="text-sm text-[#4A5D50]">
                {t('No complaints yet.', 'ابھی کوئی شکایت موجود نہیں۔')}
              </p>
            ) : (
              <div className="space-y-3.5">
                {stats.areaEntries.map(([areaName, count]) => {
                  const pct = Math.max(
                    10,
                    Math.round((count / maxAreaCount) * 100),
                  );
                  return (
                    <div key={areaName} className="space-y-1.5">
                      <div className="flex items-center justify-between text-sm">
                        <span className="font-medium text-[#112218] truncate pe-2">
                          {areaName}
                        </span>
                        <span className="font-mono-tabular text-xs font-semibold text-[#0D6E43]">
                          {count}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-[#EEF4F0] overflow-hidden">
                        <div
                          className="h-full bg-[#084D2E] rounded-full"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Civic Departments Directory */}
      <section className="bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold text-[#112218]">
            {t('Civic Departments Directory', 'شہری محکموں کی ڈائریکٹری')}
          </h2>
          <span className="text-xs text-[#4A5D50]">
            {t(
              'Demo directory. Verify real contacts before use.',
              'ڈیمو ڈائریکٹری۔ استعمال سے پہلے اصل رابطہ نمبروں کی تصدیق کریں۔',
            )}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 divide-y md:divide-y-0 divide-[#E6EEE8]">
          {departments.map((dept) => (
            <div
              key={dept.id}
              className="py-3.5 border-b border-[#E6EEE8] last:border-b-0 space-y-1.5"
            >
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                <h3 className="text-sm sm:text-base font-semibold text-[#112218]">
                  {dept.name_en}
                </h3>
                <p
                  dir="rtl"
                  lang="ur"
                  className="font-urdu-ui text-sm font-medium text-[#0D6E43] text-right"
                >
                  {dept.name_ur}
                </p>
              </div>
              <p className="text-xs text-[#4A5D50]">
                {t('Categories:', 'شعبے:')}{' '}
                {dept.categories_handled
                  .map((cat) => formatCategoryLabel(cat, uiLang))
                  .join(' · ')}
              </p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#394D40]">
                <span>
                  {t('Escalation L2:', 'اعلیٰ سطح:')}{' '}
                  {dept.escalation_level_2}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {t('Contact:', 'رابطہ:')}{' '}
                  <span dir="ltr">{dept.contact}</span>
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
