import { useCallback, useEffect, useRef, useState } from 'react';
import { Layout } from './components/Layout.tsx';
import { SplashIntro } from './components/SplashIntro.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { LiveAgentsPage } from './pages/LiveAgentsPage.tsx';
import { ReviewPage } from './pages/ReviewPage.tsx';
import { ComplaintsPage } from './pages/ComplaintsPage.tsx';
import { InsightsPage } from './pages/InsightsPage.tsx';
import { AboutPage } from './pages/AboutPage.tsx';
import { UiLanguageProvider, useUiLanguage } from './lib/i18n.tsx';
import { ThemeProvider } from './lib/theme.tsx';
import {
  deleteComplaint,
  fetchAiStatus,
  fetchComplaints,
  fetchDepartments,
  submitIntake,
  updateComplaint,
} from './lib/api.ts';
import type {
  AiStatusInfo,
  AppView,
  ComplaintLocation,
  ComplaintRecord,
  Department,
  EvidenceItem,
  LanguageOption,
} from './types/complaint.ts';

function AppContent() {
  const { t } = useUiLanguage();
  const [showSplash, setShowSplash] = useState(true);
  const [activeView, setActiveView] = useState<AppView>('home');
  const [complaints, setComplaints] = useState<ComplaintRecord[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [aiStatus, setAiStatus] = useState<AiStatusInfo | null>(null);
  const [selectedComplaintId, setSelectedComplaintId] = useState<string | null>(
    null,
  );
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const inputFocusRef = useRef<HTMLTextAreaElement | null>(null);

  const refreshAiStatus = useCallback(async () => {
    try {
      const status = await fetchAiStatus();
      setAiStatus(status);
    } catch {
      // Non-fatal status poll failure
    }
  }, []);

  const loadInitialData = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const [deptList, complaintList, status] = await Promise.all([
        fetchDepartments(),
        fetchComplaints(),
        fetchAiStatus().catch(() => null),
      ]);
      setDepartments(deptList);
      setComplaints(complaintList);
      if (status) setAiStatus(status);
      if (complaintList.length > 0) {
        setSelectedComplaintId((prev) => prev || complaintList[0].id);
      }
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to connect to server.',
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  // Periodically refresh AI quota pause countdown when in basic mode
  useEffect(() => {
    if (!aiStatus?.quota_paused) return;
    const timer = window.setInterval(() => {
      void refreshAiStatus();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [aiStatus?.quota_paused, refreshAiStatus]);

  async function handleSubmitIntake(payload: {
    text: string;
    photo: EvidenceItem | null;
    area: string;
    language: LanguageOption;
    location?: ComplaintLocation | null;
  }): Promise<{ unusable: boolean; message?: string }> {
    if (isSubmitting) {
      return { unusable: false };
    }
    setIsSubmitting(true);
    try {
      const response = await submitIntake(payload);
      if (response.aiStatus) {
        setAiStatus(response.aiStatus);
      }
      if (response.unusable || !response.complaint) {
        return {
          unusable: true,
          message: response.message,
        };
      }
      const created = response.complaint;
      setComplaints((prev) => [created, ...prev]);
      setSelectedComplaintId(created.id);
      setActiveView('agents');
      return { unusable: false };
    } finally {
      setIsSubmitting(false);
    }
  }

  function handleReplaceComplaint(updated: ComplaintRecord) {
    setComplaints((prev) =>
      prev.map((c) => (c.id === updated.id ? updated : c)),
    );
    void refreshAiStatus();
  }

  async function handleUpdateComplaint(
    id: string,
    patch: Partial<ComplaintRecord> & { eventNote?: string },
  ) {
    const updated = await updateComplaint(id, patch);
    handleReplaceComplaint(updated);
  }

  async function handleDeleteComplaint(id: string) {
    await deleteComplaint(id);
    setComplaints((prev) => {
      const next = prev.filter((c) => c.id !== id);
      setSelectedComplaintId((curr) => (curr === id ? next[0]?.id ?? null : curr));
      return next;
    });
  }

  function handleQuickStart() {
    setShowSplash(false);
    setActiveView('home');
    window.setTimeout(() => {
      inputFocusRef.current?.focus();
    }, 60);
  }

  function handleReplaceComplaints(next: ComplaintRecord[]) {
    setComplaints(next);
    setSelectedComplaintId((curr) =>
      curr && next.some((c) => c.id === curr) ? curr : next[0]?.id ?? null,
    );
  }

  if (showSplash) {
    return (
      <SplashIntro
        onComplete={() => {}}
        onGoToHome={() => {
          setShowSplash(false);
          setActiveView('home');
        }}
        onGoToDemo={() => {
          setShowSplash(false);
          setActiveView('insights');
        }}
      />
    );
  }

  return (
    <Layout
      activeView={activeView}
      onNavigate={setActiveView}
      onQuickStart={handleQuickStart}
      onReplayIntro={() => setShowSplash(true)}
    >
      {isLoading ? (
        <div className="bg-white border border-[#DCE6DF] rounded-2xl p-8 text-center text-sm sm:text-base text-[#4A5D50]">
          {t('Loading Awaaz workspace…', 'آواز ورک اسپیس لوڈ ہو رہا ہے…')}
        </div>
      ) : loadError ? (
        <div className="bg-white border border-[#E7B7B7] rounded-2xl p-6 space-y-3">
          <p className="text-sm sm:text-base font-medium text-[#8B1E1E]">
            {loadError}
          </p>
          <button
            type="button"
            onClick={loadInitialData}
            className="min-h-[44px] rounded-xl bg-[#0D6E43] text-white px-4 py-2 text-sm font-semibold cursor-pointer"
          >
            {t('Retry', 'دوبارہ کوشش کریں')}
          </button>
        </div>
      ) : (
        <>
          {activeView === 'home' && (
            <HomePage
              inputFocusRef={inputFocusRef}
              onSubmitIntake={handleSubmitIntake}
              isSubmitting={isSubmitting}
              aiStatus={aiStatus}
              complaints={complaints}
              onSupportedComplaint={(updated) => {
                handleReplaceComplaint(updated);
                setSelectedComplaintId(updated.id);
                setActiveView('complaints');
              }}
            />
          )}

          {activeView === 'agents' && (
            <LiveAgentsPage
              complaints={complaints}
              selectedComplaintId={selectedComplaintId}
              onSelectComplaint={setSelectedComplaintId}
              onReplaceComplaint={handleReplaceComplaint}
              aiStatus={aiStatus}
              onGoToReview={(id) => {
                setSelectedComplaintId(id);
                setActiveView('review');
              }}
            />
          )}

          {activeView === 'review' && (
            <ReviewPage
              complaints={complaints}
              departments={departments}
              selectedComplaintId={selectedComplaintId}
              onSelectComplaint={setSelectedComplaintId}
              onUpdateComplaint={handleUpdateComplaint}
              onReplaceComplaint={handleReplaceComplaint}
              onDeleteComplaint={handleDeleteComplaint}
              onOpenComplaints={() => setActiveView('complaints')}
            />
          )}

          {activeView === 'complaints' && (
            <ComplaintsPage
              complaints={complaints}
              departments={departments}
              onOpenReview={(id) => {
                setSelectedComplaintId(id);
                setActiveView('review');
              }}
              onOpenAgents={(id) => {
                setSelectedComplaintId(id);
                setActiveView('agents');
              }}
              onUpdateComplaint={handleUpdateComplaint}
              onReplaceComplaint={handleReplaceComplaint}
            />
          )}

          {activeView === 'insights' && (
            <InsightsPage
              complaints={complaints}
              departments={departments}
              aiStatus={aiStatus}
              onReplaceComplaints={handleReplaceComplaints}
              onRefreshAiStatus={refreshAiStatus}
            />
          )}

          {activeView === 'about' && (
            <AboutPage onReplayIntro={() => setShowSplash(true)} />
          )}
        </>
      )}
    </Layout>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <UiLanguageProvider>
        <AppContent />
      </UiLanguageProvider>
    </ThemeProvider>
  );
}
