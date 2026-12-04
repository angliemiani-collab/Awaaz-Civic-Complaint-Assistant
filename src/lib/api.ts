import type {
  AiStatusInfo,
  ComplaintLocation,
  ComplaintRecord,
  ComplaintStatus,
  Department,
  DraftingResult,
  EvidenceItem,
  InsightsBriefingResult,
  IntakeResult,
  LanguageOption,
  UrgencyLevel,
} from '../types/complaint.ts';

async function parseJsonSafe<T>(res: Response, fallbackError: string): Promise<T> {
  const raw = await res.text();
  let parsed: unknown = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      if (!res.ok) {
        throw new Error(`${fallbackError} (HTTP ${res.status})`);
      }
      throw new Error('Server returned invalid JSON response.');
    }
  }

  if (!res.ok) {
    const errObj = parsed as { error?: string } | null;
    throw new Error(errObj?.error || `${fallbackError} (HTTP ${res.status})`);
  }

  if (parsed === null || typeof parsed !== 'object') {
    throw new Error('Server returned an unexpected response shape.');
  }

  return parsed as T;
}

export async function fetchDepartments(): Promise<Department[]> {
  const res = await fetch('/api/departments');
  const data = await parseJsonSafe<Department[]>(
    res,
    'Unable to load departments directory',
  );
  if (!Array.isArray(data)) {
    throw new Error('Invalid departments directory response.');
  }
  return data;
}

export async function fetchComplaints(): Promise<ComplaintRecord[]> {
  const res = await fetch('/api/complaints');
  const data = await parseJsonSafe<ComplaintRecord[]>(
    res,
    'Unable to load complaints',
  );
  if (!Array.isArray(data)) {
    throw new Error('Invalid complaints response.');
  }
  return data;
}

export async function fetchAiStatus(): Promise<AiStatusInfo> {
  const res = await fetch('/api/ai-status');
  return parseJsonSafe<AiStatusInfo>(res, 'Unable to check AI mode status.');
}

export interface IntakeApiResponse {
  ok: boolean;
  unusable: boolean;
  intake: IntakeResult;
  cnicMasked?: boolean;
  aiStatus?: AiStatusInfo;
  complaint?: ComplaintRecord;
  message?: string;
}

export async function submitIntake(payload: {
  text: string;
  photo: EvidenceItem | null;
  area: string;
  language: LanguageOption;
  location?: ComplaintLocation | null;
}): Promise<IntakeApiResponse> {
  const res = await fetch('/api/intake', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  return parseJsonSafe<IntakeApiResponse>(
    res,
    'Intake submission failed. Please try again.',
  );
}

export async function supportComplaint(complaintId: string): Promise<ComplaintRecord> {
  const res = await fetch(
    `/api/complaints/${encodeURIComponent(complaintId)}/support`,
    {
      method: 'POST',
    },
  );
  return parseJsonSafe<ComplaintRecord>(res, 'Unable to add your voice.');
}

export async function runTriage(complaintId: string): Promise<ComplaintRecord> {
  const res = await fetch(
    `/api/complaints/${encodeURIComponent(complaintId)}/triage`,
    {
      method: 'POST',
    },
  );
  return parseJsonSafe<ComplaintRecord>(res, 'Triage processing failed.');
}

export async function submitFollowup(
  complaintId: string,
  payload: {
    answers?: Record<string, string>;
    skipped?: boolean;
    acknowledgeSafety?: boolean;
  },
): Promise<ComplaintRecord> {
  const res = await fetch(
    `/api/complaints/${encodeURIComponent(complaintId)}/followup`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
  return parseJsonSafe<ComplaintRecord>(res, 'Unable to save follow-up details.');
}

export async function runEvidence(complaintId: string): Promise<ComplaintRecord> {
  const res = await fetch(
    `/api/complaints/${encodeURIComponent(complaintId)}/evidence`,
    {
      method: 'POST',
    },
  );
  return parseJsonSafe<ComplaintRecord>(res, 'Evidence analysis failed.');
}

export async function runRouting(complaintId: string): Promise<ComplaintRecord> {
  const res = await fetch(
    `/api/complaints/${encodeURIComponent(complaintId)}/routing`,
    {
      method: 'POST',
    },
  );
  return parseJsonSafe<ComplaintRecord>(res, 'Routing failed.');
}

export async function runDrafting(complaintId: string): Promise<ComplaintRecord> {
  const res = await fetch(
    `/api/complaints/${encodeURIComponent(complaintId)}/drafting`,
    {
      method: 'POST',
    },
  );
  return parseJsonSafe<ComplaintRecord>(res, 'Drafting failed.');
}

export async function runCritic(complaintId: string): Promise<ComplaintRecord> {
  const res = await fetch(
    `/api/complaints/${encodeURIComponent(complaintId)}/critic`,
    {
      method: 'POST',
    },
  );
  return parseJsonSafe<ComplaintRecord>(res, 'Critic review failed.');
}

export async function updateComplaint(
  id: string,
  patch: Partial<{
    draft_en: string;
    draft_ur: string;
    drafting: DraftingResult;
    summary_en: string;
    summary_ur: string;
    area: string;
    department_id: string | null;
    urgency: UrgencyLevel;
    status: ComplaintStatus;
    eventNote: string;
  }>,
): Promise<ComplaintRecord> {
  const res = await fetch(`/api/complaints/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  return parseJsonSafe<ComplaintRecord>(res, 'Unable to update complaint.');
}

export async function deleteComplaint(
  id: string,
): Promise<{ ok: boolean; id: string }> {
  const res = await fetch(`/api/complaints/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return parseJsonSafe<{ ok: boolean; id: string }>(
    res,
    'Unable to discard complaint.',
  );
}

export async function advanceComplaintTime(
  id: string,
  advanceDays: 3 | 7 | 14,
): Promise<ComplaintRecord> {
  const res = await fetch(
    `/api/complaints/${encodeURIComponent(id)}/time-advance`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ advanceDays }),
    },
  );
  return parseJsonSafe<ComplaintRecord>(res, 'Follow-up Agent failed.');
}

export async function approveFollowupRecommendation(
  id: string,
): Promise<ComplaintRecord> {
  const res = await fetch(
    `/api/complaints/${encodeURIComponent(id)}/followup-approve`,
    {
      method: 'POST',
    },
  );
  return parseJsonSafe<ComplaintRecord>(res, 'Unable to approve follow-up draft.');
}

export async function loadDemoInsightsData(center?: {
  centerLat: number;
  centerLng: number;
}): Promise<{
  inserted: number;
  complaints: ComplaintRecord[];
}> {
  const res = await fetch('/api/insights/demo-data', {
    method: 'POST',
    headers: center ? { 'Content-Type': 'application/json' } : undefined,
    body: center ? JSON.stringify(center) : undefined,
  });
  const data = await parseJsonSafe<{
    inserted: number;
    complaints: ComplaintRecord[];
  }>(res, 'Unable to load demo data.');
  return { inserted: data.inserted, complaints: data.complaints };
}

export async function clearDemoInsightsData(): Promise<{
  complaints: ComplaintRecord[];
}> {
  const res = await fetch('/api/insights/demo-data', {
    method: 'DELETE',
  });
  const data = await parseJsonSafe<{
    complaints: ComplaintRecord[];
  }>(res, 'Unable to clear demo data.');
  return { complaints: data.complaints };
}

export async function generateInsightsBriefing(): Promise<InsightsBriefingResult> {
  const res = await fetch('/api/insights/briefing', {
    method: 'POST',
  });
  return parseJsonSafe<InsightsBriefingResult>(
    res,
    'Insights Agent failed to generate briefing.',
  );
}

export interface ComplaintStreamHandlers {
  onInit?: (data: { complaint: ComplaintRecord }) => void;
  onStepStart?: (data: { agent: string; complaint: ComplaintRecord }) => void;
  onStepProgress?: (data: {
    agent: string;
    message: string;
    complaint: ComplaintRecord;
  }) => void;
  onStepDone?: (data: { agent: string; complaint: ComplaintRecord }) => void;
  onPaused?: (data: {
    reason: 'safety' | 'followup';
    complaint: ComplaintRecord;
  }) => void;
  onStepError?: (data: {
    agent: string;
    error: string;
    complaint: ComplaintRecord;
  }) => void;
  onComplete?: (data: {
    complaint: ComplaintRecord;
    prepared_seconds?: number;
  }) => void;
  onConnectionError?: (message: string) => void;
}

export function subscribeComplaintStream(
  complaintId: string,
  handlers: ComplaintStreamHandlers,
  retryAgent?: string,
): () => void {
  const query = retryAgent ? `?retry=${encodeURIComponent(retryAgent)}` : '';
  const url = `/api/complaints/${encodeURIComponent(complaintId)}/stream${query}`;
  const es = new EventSource(url);
  let closedCleanly = false;

  const safeParse = <T,>(raw: string): T | null => {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  };

  es.addEventListener('init', (evt) => {
    const data = safeParse<{ complaint: ComplaintRecord }>((evt as MessageEvent).data);
    if (data) handlers.onInit?.(data);
  });

  es.addEventListener('step_start', (evt) => {
    const data = safeParse<{ agent: string; complaint: ComplaintRecord }>(
      (evt as MessageEvent).data,
    );
    if (data) handlers.onStepStart?.(data);
  });

  es.addEventListener('step_progress', (evt) => {
    const data = safeParse<{
      agent: string;
      message: string;
      complaint: ComplaintRecord;
    }>((evt as MessageEvent).data);
    if (data) handlers.onStepProgress?.(data);
  });

  es.addEventListener('step_done', (evt) => {
    const data = safeParse<{ agent: string; complaint: ComplaintRecord }>(
      (evt as MessageEvent).data,
    );
    if (data) handlers.onStepDone?.(data);
  });

  es.addEventListener('paused', (evt) => {
    closedCleanly = true;
    es.close();
    const data = safeParse<{
      reason: 'safety' | 'followup';
      complaint: ComplaintRecord;
    }>((evt as MessageEvent).data);
    if (data) handlers.onPaused?.(data);
  });

  es.addEventListener('step_error', (evt) => {
    closedCleanly = true;
    es.close();
    const data = safeParse<{
      agent: string;
      error: string;
      complaint: ComplaintRecord;
    }>((evt as MessageEvent).data);
    if (data) handlers.onStepError?.(data);
  });

  es.addEventListener('complete', (evt) => {
    closedCleanly = true;
    es.close();
    const data = safeParse<{
      complaint: ComplaintRecord;
      prepared_seconds?: number;
    }>((evt as MessageEvent).data);
    if (data) handlers.onComplete?.(data);
  });

  es.onerror = () => {
    if (closedCleanly) return;
    closedCleanly = true;
    es.close();
    handlers.onConnectionError?.(
      'Stream connection interrupted. Please retry the current step.',
    );
  };

  return () => {
    closedCleanly = true;
    es.close();
  };
}
