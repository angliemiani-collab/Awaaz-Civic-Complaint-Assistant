export type LanguageOption = 'Auto' | 'Urdu' | 'Pashto' | 'English';

export type IntakeLanguageCode = 'ur' | 'ps' | 'en' | 'mixed';

export type AudioQuality = 'clear' | 'noisy' | 'unusable';

export interface IntakeResult {
  language: IntakeLanguageCode;
  transcript_original: string;
  transcript_en: string;
  uncertain_words: string[];
  audio_quality: AudioQuality;
}

export type TriageCategory =
  | 'water_supply'
  | 'sewage_drainage'
  | 'electricity'
  | 'roads_streets'
  | 'waste_sanitation'
  | 'traffic_safety'
  | 'public_safety'
  | 'other';

export interface TriageResult {
  category: TriageCategory;
  urgency: 1 | 2 | 3 | 4;
  safety_flag: boolean;
  summary_en: string;
  summary_ur: string;
  location_hint: string;
  missing_info: string[];
  confidence: number;
}

export type EvidenceMatch = 'yes' | 'partly' | 'no' | 'unknown';

export interface EvidenceResult {
  observed_facts: string[];
  visible_hazards: string[];
  cannot_determine: string[];
  matches_complaint: EvidenceMatch;
}

export interface RoutingResult {
  department_id: string | null;
  reason: string;
  alternative_id: string | null;
  ambiguous: boolean;
}

export interface DraftingResult {
  reference_no: string;
  subject_en: string;
  body_en: string;
  subject_ur: string;
  body_ur: string;
}

export type CriticSeverity = 'low' | 'medium' | 'high';

export type CriticVerdict = 'pass' | 'revise';

export interface CriticIssue {
  type: string;
  severity: CriticSeverity;
  detail: string;
}

export interface CriticDraft {
  subject_en: string;
  body_en: string;
  subject_ur: string;
  body_ur: string;
}

export interface CriticResponse {
  verdict: CriticVerdict;
  issues: CriticIssue[];
  corrected_draft: CriticDraft | null;
}

export interface CriticSummary {
  verdict: CriticVerdict;
  rounds: number;
  remaining_issues: CriticIssue[];
}

export type ComplaintStatus =
  | 'draft'
  | 'approved'
  | 'sent_simulated'
  | 'escalated'
  | 'resolved';

export type UrgencyLevel = 1 | 2 | 3 | 4 | 'low' | 'medium' | 'high' | 'critical';

export interface EvidenceItem {
  id: string;
  name: string;
  type: string;
  dataUrl: string;
  uploaded_at: string;
}

export interface TimelineEvent {
  ts: string;
  event: string;
}

export interface AgentTraceStep {
  agent: string;
  status:
    | 'done'
    | 'completed'
    | 'in_progress'
    | 'pending'
    | 'skipped'
    | 'warning'
    | 'error';
  flagged?: boolean;
  error?: string;
  message: string;
  data: Record<string, unknown> | null;
  ts: string;
}

export type FollowupAction = 'wait' | 'reminder' | 'escalate';

export interface FollowupAgentResult {
  action: FollowupAction;
  reason: string;
  draft_en: string;
  draft_ur: string;
  next_check_in_days: number;
}

export interface FollowupRecommendation extends FollowupAgentResult {
  days_elapsed: number;
  approved: boolean;
  ts: string;
}

export interface ComplaintLocation {
  lat: number;
  lng: number;
  accuracy?: number;
  address: string;
  map_link: string;
}

export interface AiStatusInfo {
  mode: 'ai' | 'basic';
  gemini_configured: boolean;
  quota_paused: boolean;
  pause_remaining_seconds: number;
  pause_until: string | null;
  reason: string | null;
}

export interface UnderstandResult {
  english_translation: string;
  triage: TriageResult;
  evidence?: EvidenceResult;
  routing: RoutingResult;
}

export interface ComplaintRecord {
  id: string;
  reference_no?: string;
  created_at: string;
  language: string;
  transcript: string;
  summary_en: string;
  summary_ur: string;
  category: string;
  urgency: UrgencyLevel;
  safety_flag?: boolean;
  location_hint?: string;
  location?: ComplaintLocation;
  supporter_count?: number;
  prepared_mode?: 'ai' | 'basic';
  cached_hit?: boolean;
  gemini_calls_used?: number;
  missing_info?: string[];
  followup_answers?: Record<string, string>;
  followup_resolved?: boolean;
  safety_acknowledged?: boolean;
  area: string;
  evidence: EvidenceItem[];
  department_id: string | null;
  draft_en: string;
  draft_ur: string;
  critic_verdict: string;
  critic?: CriticSummary;
  status: ComplaintStatus;
  timeline: TimelineEvent[];
  trace: AgentTraceStep[];
  intake?: IntakeResult;
  triage?: TriageResult;
  evidence_analysis?: EvidenceResult;
  routing?: RoutingResult;
  drafting?: DraftingResult;
  processing_ms?: number;
  prepared_seconds?: number;
  simulated_days_elapsed?: number;
  followup_recommendation?: FollowupRecommendation;
  demo?: boolean;
}

export interface InsightsHotspot {
  area: string;
  category: string;
  count: number;
  note: string;
}

export interface InsightsBriefingResult {
  hotspots: InsightsHotspot[];
  briefing_en: string;
  briefing_ur: string;
  generated_at?: string;
  total_analyzed?: number;
  demo_count?: number;
}

export interface Department {
  id: string;
  name_en: string;
  name_ur: string;
  categories_handled: string[];
  escalation_level_2: string;
  contact: string;
}

export type UiLanguage = 'en' | 'ur';

export type AppView =
  | 'home'
  | 'agents'
  | 'review'
  | 'complaints'
  | 'insights'
  | 'about';
