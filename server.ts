import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import type {
  AgentTraceStep,
  AiStatusInfo,
  ComplaintLocation,
  ComplaintRecord,
  ComplaintStatus,
  CriticDraft,
  CriticIssue,
  CriticResponse,
  CriticSeverity,
  CriticVerdict,
  Department,
  DraftingResult,
  EvidenceItem,
  EvidenceMatch,
  EvidenceResult,
  FollowupAction,
  FollowupAgentResult,
  InsightsBriefingResult,
  InsightsHotspot,
  IntakeLanguageCode,
  IntakeResult,
  LanguageOption,
  RoutingResult,
  TriageCategory,
  TriageResult,
  UnderstandResult,
} from './src/types/complaint.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const DEPARTMENTS_PATH = path.resolve(__dirname, 'departments.json');
const DATA_DIR = path.resolve(__dirname, 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'complaints.json');
const CACHE_PATH = path.resolve(DATA_DIR, 'pipeline-cache.json');
const LIGHT_GEMINI_MODEL = 'gemini-3.1-flash-lite';
const QUOTA_PAUSE_MS = 60_000;

let aiPausedUntilMs = 0;
let aiPauseReason: string | null = null;

const UNDERSTAND_SYSTEM_INSTRUCTION =
  'You are the Intake Translation, Triage, Evidence (only if photo attached), and Routing engine for Awaaz. Using ONLY the provided transcript, area, optional confirmed location, and optional photo: (1) provide a faithful English translation, (2) classify category (water_supply, sewage_drainage, electricity, roads_streets, waste_sanitation, traffic_safety, public_safety, other), urgency 1..4, safety_flag true only if text mentions life danger (gas leak, live wire, flooding into homes, collapse, injury, violence), summary_en, summary_ur, location_hint, missing_info, confidence 0..1, (3) if a photo is attached, list only clearly visible facts, hazards, cannot_determine, and matches_complaint (strictly one of: "yes", "partly", "no", "unknown") without inferring causes or reading faces/plates, (4) choose best department_id from the provided departments list (plus alternative_id if ambiguous, or null if none fit). Never invent facts or departments. Return only JSON.';

const DRAFTING_SYSTEM_INSTRUCTION =
  'You are the Drafting Agent for Awaaz. Write a formal, polite complaint letter in BOTH Urdu and English addressed to the chosen department. Use only facts from the transcript, triage result, confirmed location (if provided), and evidence list. Structure: reference number, date, area, confirmed location/map link (only if provided), clear problem statement, how long and who is affected (only if stated), evidence summary (only if a photo exists), a specific request, and a respectful closing. If a detail is unknown, write nothing about it; never fill gaps with guesses. Keep each version under 200 words. Return only JSON.';

const CRITIC_SYSTEM_INSTRUCTION =
  'You are the Critic Agent for Awaaz. You audit a drafted complaint. Inputs: original transcript, confirmed user location (if any, treat as verified fact), triage result, evidence result, routing result, and the draft (Urdu and English). Check: (1) Every factual claim in the draft is supported by the inputs; list any unsupported claim. (2) The department choice is reasonable. (3) The Urdu and English versions say the same thing. (4) The tone is formal, respectful, not accusatory. (5) Important missing details that should be flagged to the user. Return a verdict: pass or revise, a list of issues with severity (low, medium, high), and, if verdict is revise, a corrected draft. Return only JSON.';

const FOLLOWUP_SYSTEM_INSTRUCTION =
  "You are the Follow-up Agent for Awaaz. Given a complaint and days elapsed with no resolution, decide the next action: wait, send a polite reminder, or escalate to the department's escalation_level_2. Draft the reminder or escalation in Urdu and English, referencing the original reference number and date, stating how many days have passed, mentioning supporter count if greater than 1, and requesting a specific response. Escalations must stay polite and factual. Return only JSON.";

const INSIGHTS_SYSTEM_INSTRUCTION =
  'You are the Insights Agent for Awaaz. From the aggregated complaint data provided, identify the top 3 hotspots (same area and category repeating), explain in plain language why they matter, and write a short, factual briefing (under 150 words) in Urdu and English that a local councillor could read. Use only the numbers provided. Do not speculate about causes.';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function formatAgentError(
  err: unknown,
  fallback: string,
): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err || '');
  let status = 500;
  let parsedMsg = raw;

  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as {
        error?: { code?: number; message?: string; status?: string };
        code?: number;
        message?: string;
        status?: string;
      };
      const code = obj.error?.code ?? obj.code;
      const errStatus = obj.error?.status ?? obj.status ?? '';
      const msg = obj.error?.message ?? obj.message ?? '';

      if (code === 429 || errStatus === 'RESOURCE_EXHAUSTED') {
        return {
          status: 429,
          message:
            'Gemini API free-tier daily request limit reached. Select a billing-enabled API key in Settings > Secrets or retry later.',
        };
      }
      if (
        code === 401 ||
        code === 403 ||
        errStatus === 'PERMISSION_DENIED' ||
        /api[ _]?key/i.test(msg)
      ) {
        return {
          status: 403,
          message:
            'Invalid or unauthorized Gemini API key. Please check Settings > Secrets.',
        };
      }
      if (typeof code === 'number' && code >= 400 && code < 600) {
        status = code;
      }
      if (msg) {
        parsedMsg = msg;
      }
    } catch {
      // Keep raw string fallback if not valid JSON
    }
  }

  if (/RESOURCE_EXHAUSTED|quota exceeded|429/i.test(raw)) {
    return {
      status: 429,
      message:
        'Gemini API free-tier daily request limit reached. Select a billing-enabled API key in Settings > Secrets or retry later.',
    };
  }
  if (/PERMISSION_DENIED|API_KEY_INVALID|API key not valid/i.test(raw)) {
    return {
      status: 403,
      message:
        'Invalid or unauthorized Gemini API key. Please check Settings > Secrets.',
    };
  }

  return {
    status,
    message: parsedMsg || fallback,
  };
}

function maskCnicPatterns(text: string): { masked: string; redactedCount: number } {
  if (!text) return { masked: text, redactedCount: 0 };
  let redactedCount = 0;
  // Matches 5-7-1 Pakistani CNIC formats (dash/space/dot) and standalone 13-digit numbers
  const pattern = /\b\d{5}[-\s.]\d{7}[-\s.]\d\b|(?<!\d)\d{13}(?!\d)/g;
  const masked = text.replace(pattern, () => {
    redactedCount += 1;
    return '[CNIC REDACTED]';
  });
  return { masked, redactedCount };
}


function getAiStatus(): AiStatusInfo {
  const configured = Boolean(process.env.GEMINI_API_KEY);
  const now = Date.now();
  const quotaPaused = now < aiPausedUntilMs;
  if (!quotaPaused && aiPausedUntilMs > 0) {
    aiPausedUntilMs = 0;
    aiPauseReason = null;
  }
  const remainingSec = quotaPaused
    ? Math.max(1, Math.ceil((aiPausedUntilMs - now) / 1000))
    : 0;
  return {
    mode: configured && !quotaPaused ? 'ai' : 'basic',
    gemini_configured: configured,
    quota_paused: quotaPaused,
    pause_remaining_seconds: remainingSec,
    pause_until: quotaPaused ? new Date(aiPausedUntilMs).toISOString() : null,
    reason: quotaPaused
      ? aiPauseReason || 'AI quota is reached. Awaaz is continuing in basic mode.'
      : !configured
        ? 'GEMINI_API_KEY not set — continuing in basic mode.'
        : null,
  };
}

function tripQuotaBreaker(reason: string): void {
  aiPausedUntilMs = Date.now() + QUOTA_PAUSE_MS;
  aiPauseReason = reason;
}

class QuotaPausedError extends Error {
  constructor(message = 'AI quota is reached. Awaaz is continuing in basic mode.') {
    super(message);
    this.name = 'QuotaPausedError';
  }
}

function isQuotaStatusOrMessage(err: unknown): boolean {
  if (err instanceof QuotaPausedError) return true;
  const formatted = formatAgentError(err, '');
  return formatted.status === 429;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withJsonRetry<T>(
  agentLabel: string,
  attemptFn: (extraRetryHint?: string) => Promise<T>,
  retryHint: string,
): Promise<T> {
  if (!process.env.GEMINI_API_KEY || Date.now() < aiPausedUntilMs) {
    throw new QuotaPausedError(
      aiPauseReason || 'AI quota is reached. Awaaz is continuing in basic mode.',
    );
  }

  const delays = [1000, 3000];
  let lastError: unknown;

  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      return await attemptFn(attempt > 0 ? retryHint : undefined);
    } catch (err) {
      lastError = err;
      const formatted = formatAgentError(err, '');
      if (formatted.status === 429) {
        tripQuotaBreaker(
          'AI quota is reached. Awaaz is continuing in basic mode.',
        );
        throw new QuotaPausedError();
      }
      if (formatted.status === 403 || formatted.status === 401) {
        throw err;
      }
      if (attempt < delays.length) {
        console.warn(
          `${agentLabel} attempt ${attempt + 1} failed, retrying in ${delays[attempt]}ms:`,
          err,
        );
        await sleep(delays[attempt]);
      }
    }
  }

  throw lastError;
}

function loadDepartments(): Department[] {
  const raw = fs.readFileSync(DEPARTMENTS_PATH, 'utf-8');
  return JSON.parse(raw) as Department[];
}

function generateReferenceNumber(date = new Date()): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const rand = String(Math.floor(1000 + Math.random() * 9000));
  return `AWZ-${yyyy}${mm}${dd}-${rand}`;
}

function formatCategoryPlain(category: string): string {
  const map: Record<string, string> = {
    water_supply: 'water supply problem',
    sewage_drainage: 'sewage and drainage problem',
    electricity: 'electricity problem',
    roads_streets: 'roads and streets problem',
    waste_sanitation: 'waste and sanitation problem',
    traffic_safety: 'traffic safety problem',
    public_safety: 'public safety problem',
    other: 'civic problem',
  };
  return map[category] || category.replace(/_/g, ' ');
}

function formatLanguageLabel(code: string): string {
  const map: Record<string, string> = {
    ur: 'Urdu',
    ps: 'Pashto',
    en: 'English',
    mixed: 'Urdu/English',
  };
  return map[code] || code;
}

const SEED_COMPLAINTS: ComplaintRecord[] = [
  {
    id: 'AWZ-20261203-1042',
    reference_no: 'AWZ-20261203-1042',
    created_at: '2026-12-03T08:15:00.000Z',
    language: 'ur',
    transcript:
      'گلبرگ سوم بلاک بی میں گزشتہ تین دن سے پینے کا پانی گندا اور بدبودار آ رہا ہے، اور گلی نمبر 4 کا مین ہول بھی کھلا پڑا ہے۔',
    summary_en:
      'Contaminated drinking water supply for three days and an uncovered manhole on Street 4 in Gulberg III, Block B.',
    summary_ur:
      'گلبرگ سوم بلاک بی میں تین دن سے آلودہ پانی کی فراہمی اور گلی نمبر 4 میں کھلے مین ہول کی شکایت۔',
    category: 'water_supply',
    urgency: 3,
    safety_flag: false,
    location_hint: 'Block B, Street 4',
    missing_info: ['Approximate number of affected households'],
    followup_resolved: true,
    safety_acknowledged: true,
    area: 'Gulberg III, Lahore',
    evidence: [],
    department_id: 'water_sanitation',
    processing_ms: 8000,
    prepared_seconds: 8,
    routing: {
      department_id: 'water_sanitation',
      reason:
        'WASA handles contaminated drinking water supply and open sewerage manholes.',
      alternative_id: 'roads_streets',
      ambiguous: false,
    },
    drafting: {
      reference_no: 'AWZ-20261203-1042',
      subject_en:
        'Contaminated Drinking Water and Open Manhole in Gulberg III, Block B',
      body_en:
        'Reference: AWZ-20261203-1042 | Date: 2026-12-03 | Area: Gulberg III, Lahore\n\nTo the Water & Sanitation Agency (WASA),\n\nRespected Sir/Madam,\n\nFor the past three days, drinking water in Gulberg III, Block B has been dirty and foul-smelling. In addition, a manhole on Street 4 has been left open.\n\nWe respectfully request an urgent inspection of the water line to restore clean water and immediate placement of a cover on the open manhole.\n\nRespectfully,\nResident, Gulberg III, Lahore',
      subject_ur:
        'گلبرگ سوم بلاک بی میں آلودہ پانی اور کھلے مین ہول کی شکایت',
      body_ur:
        'حوالہ نمبر: AWZ-20261203-1042 | تاریخ: 2026-12-03 | علاقہ: گلبرگ سوم، لاہور\n\nبخدمت واٹر اینڈ سینیٹیشن ایجنسی (واسا)،\n\nجناب عالی،\n\nگلبرگ سوم بلاک بی میں گزشتہ تین دن سے پینے کا پانی گندا اور بدبودار آ رہا ہے اور گلی نمبر 4 میں مین ہول بھی کھلا پڑا ہے۔\n\nگزارش ہے کہ پانی کی لائن کا فوری معائنہ کر کے صاف پانی بحال کیا جائے اور کھلے مین ہول پر ڈھکن لگایا جائے۔\n\nوالسلام،\nرہائشی، گلبرگ سوم، لاہور',
    },
    draft_en:
      'Reference: AWZ-20261203-1042 | Date: 2026-12-03 | Area: Gulberg III, Lahore\n\nTo the Water & Sanitation Agency (WASA),\n\nRespected Sir/Madam,\n\nFor the past three days, drinking water in Gulberg III, Block B has been dirty and foul-smelling. In addition, a manhole on Street 4 has been left open.\n\nWe respectfully request an urgent inspection of the water line to restore clean water and immediate placement of a cover on the open manhole.\n\nRespectfully,\nResident, Gulberg III, Lahore',
    draft_ur:
      'حوالہ نمبر: AWZ-20261203-1042 | تاریخ: 2026-12-03 | علاقہ: گلبرگ سوم، لاہور\n\nبخدمت واٹر اینڈ سینیٹیشن ایجنسی (واسا)،\n\nجناب عالی،\n\nگلبرگ سوم بلاک بی میں گزشتہ تین دن سے پینے کا پانی گندا اور بدبودار آ رہا ہے اور گلی نمبر 4 میں مین ہول بھی کھلا پڑا ہے۔\n\nگزارش ہے کہ پانی کی لائن کا فوری معائنہ کر کے صاف پانی بحال کیا جائے اور کھلے مین ہول پر ڈھکن لگایا جائے۔\n\nوالسلام،\nرہائشی، گلبرگ سوم، لاہور',
    critic_verdict:
      'Demo seed record: Ready for citizen review.',
    status: 'draft',
    timeline: [
      { ts: '2026-12-03T08:15:00.000Z', event: 'Complaint recorded in Urdu' },
      { ts: '2026-12-03T08:15:08.000Z', event: 'Draft generated for Water & Sanitation Agency (WASA)' },
    ],
    trace: [
      {
        agent: 'Intake',
        status: 'done',
        flagged: false,
        message: 'Intake Agent: captured Urdu complaint (clear audio)',
        data: { language: 'ur', audio_quality: 'clear' },
        ts: '2026-12-03T08:15:02.000Z',
      },
      {
        agent: 'Triage',
        status: 'done',
        flagged: false,
        message: 'Triage Agent: water supply problem, urgency 3',
        data: {
          category: 'water_supply',
          urgency: 3,
          safety_flag: false,
          confidence: 0.92,
        },
        ts: '2026-12-03T08:15:04.000Z',
      },
      {
        agent: 'Evidence',
        status: 'skipped',
        flagged: false,
        message: 'Evidence Agent: no photo uploaded, step skipped',
        data: null,
        ts: '2026-12-03T08:15:05.000Z',
      },
      {
        agent: 'Routing',
        status: 'done',
        flagged: false,
        message: 'Routing Agent: assigned to Water & Sanitation Agency (WASA)',
        data: { department_id: 'water_sanitation', ambiguous: false },
        ts: '2026-12-03T08:15:06.000Z',
      },
      {
        agent: 'Drafting',
        status: 'done',
        flagged: false,
        message: 'Drafting Agent: Urdu and English letters prepared (AWZ-20261203-1042)',
        data: { reference_no: 'AWZ-20261203-1042' },
        ts: '2026-12-03T08:15:08.000Z',
      },
      {
        agent: 'Critic',
        status: 'done',
        flagged: false,
        message: 'Critic Agent: passed all checks — factual, bilingual, respectful',
        data: { round: 1, verdict: 'pass', issues: [] },
        ts: '2026-12-03T08:15:08.000Z',
      },
    ],
  },
  {
    id: 'AWZ-20261202-1039',
    reference_no: 'AWZ-20261202-1039',
    created_at: '2026-12-02T14:20:00.000Z',
    language: 'en',
    transcript:
      'The pole-mounted transformer near F-10 Markaz parking lane has been sparking since morning and voltage keeps fluctuating.',
    summary_en:
      'Sparking electrical transformer and severe voltage fluctuations near F-10 Markaz parking lane.',
    summary_ur:
      'ایف ٹین مرکز پارکنگ کے قریب ٹرانسفارمر میں چنگاریاں نکلنے اور وولٹیج کے اتار چڑھاؤ کی شکایت۔',
    category: 'electricity',
    urgency: 4,
    safety_flag: true,
    location_hint: 'Near F-10 Markaz parking lane',
    missing_info: [],
    followup_resolved: true,
    safety_acknowledged: true,
    area: 'F-10 Markaz, Islamabad',
    evidence: [],
    department_id: 'electricity_distribution',
    processing_ms: 9000,
    prepared_seconds: 9,
    routing: {
      department_id: 'electricity_distribution',
      reason:
        'Electricity Distribution handles faulty transformers and electrical line hazards.',
      alternative_id: null,
      ambiguous: false,
    },
    drafting: {
      reference_no: 'AWZ-20261202-1039',
      subject_en:
        'Sparking Transformer Near F-10 Markaz Parking Lane',
      body_en:
        'Reference: AWZ-20261202-1039 | Date: 2026-12-02 | Area: F-10 Markaz, Islamabad\n\nTo Electricity Distribution (DISCO / WAPDA),\n\nRespected Sir/Madam,\n\nSince this morning, the pole-mounted transformer near the F-10 Markaz parking lane has been sparking and voltage has been fluctuating.\n\nPlease dispatch a technical team promptly to inspect and repair the transformer.\n\nRespectfully,\nResident, F-10 Markaz, Islamabad',
      subject_ur:
        'ایف ٹین مرکز پارکنگ لین کے قریب ٹرانسفارمر میں چنگاریوں کی شکایت',
      body_ur:
        'حوالہ نمبر: AWZ-20261202-1039 | تاریخ: 2026-12-02 | علاقہ: ایف ٹین مرکز، اسلام آباد\n\nبخدمت بجلی کی تقسیم کار کمپنی (ڈیسکو / واپڈا)،\n\nجناب عالی،\n\nآج صبح سے ایف ٹین مرکز پارکنگ لین کے قریب کھمبے پر نصب ٹرانسفارمر سے چنگاریاں نکل رہی ہیں اور وولٹیج میں مسلسل اتار چڑھاؤ ہو رہا ہے۔\n\nگزارش ہے کہ فوری طور پر تکنیکی عملہ بھیج کر ٹرانسفارمر کا معائنہ اور مرمت کرائی جائے۔\n\nوالسلام،\nرہائشی، ایف ٹین مرکز، اسلام آباد',
    },
    draft_en:
      'Reference: AWZ-20261202-1039 | Date: 2026-12-02 | Area: F-10 Markaz, Islamabad\n\nTo Electricity Distribution (DISCO / WAPDA),\n\nRespected Sir/Madam,\n\nSince this morning, the pole-mounted transformer near the F-10 Markaz parking lane has been sparking and voltage has been fluctuating.\n\nPlease dispatch a technical team promptly to inspect and repair the transformer.\n\nRespectfully,\nResident, F-10 Markaz, Islamabad',
    draft_ur:
      'حوالہ نمبر: AWZ-20261202-1039 | تاریخ: 2026-12-02 | علاقہ: ایف ٹین مرکز، اسلام آباد\n\nبخدمت بجلی کی تقسیم کار کمپنی (ڈیسکو / واپڈا)،\n\nجناب عالی،\n\nآج صبح سے ایف ٹین مرکز پارکنگ لین کے قریب کھمبے پر نصب ٹرانسفارمر سے چنگاریاں نکل رہی ہیں اور وولٹیج میں مسلسل اتار چڑھاؤ ہو رہا ہے۔\n\nگزارش ہے کہ فوری طور پر تکنیکی عملہ بھیج کر ٹرانسفارمر کا معائنہ اور مرمت کرائی جائے۔\n\nوالسلام،\nرہائشی، ایف ٹین مرکز، اسلام آباد',
    critic_verdict:
      'Demo seed record: Approved and simulated dispatch sent.',
    status: 'sent_simulated',
    timeline: [
      { ts: '2026-12-02T14:20:00.000Z', event: 'Complaint recorded in English' },
      { ts: '2026-12-02T14:22:00.000Z', event: 'Approved by citizen' },
      { ts: '2026-12-02T14:23:00.000Z', event: 'Simulated dispatch sent to Electricity Distribution' },
    ],
    trace: [
      {
        agent: 'Intake',
        status: 'done',
        flagged: false,
        message: 'Intake Agent: captured English complaint (clear audio)',
        data: { language: 'en', audio_quality: 'clear' },
        ts: '2026-12-02T14:20:03.000Z',
      },
      {
        agent: 'Triage',
        status: 'warning',
        flagged: true,
        message: 'Triage Agent: electricity problem, urgency 4 — safety risk flagged',
        data: {
          category: 'electricity',
          urgency: 4,
          safety_flag: true,
          confidence: 0.96,
        },
        ts: '2026-12-02T14:20:05.000Z',
      },
      {
        agent: 'Evidence',
        status: 'skipped',
        flagged: false,
        message: 'Evidence Agent: no photo uploaded, step skipped',
        data: null,
        ts: '2026-12-02T14:20:06.000Z',
      },
      {
        agent: 'Routing',
        status: 'done',
        flagged: false,
        message: 'Routing Agent: assigned to Electricity Distribution (DISCO / WAPDA)',
        data: { department_id: 'electricity_distribution', ambiguous: false },
        ts: '2026-12-02T14:20:07.000Z',
      },
      {
        agent: 'Drafting',
        status: 'done',
        flagged: false,
        message: 'Drafting Agent: Urdu and English safety letters prepared (AWZ-20261202-1039)',
        data: { reference_no: 'AWZ-20261202-1039' },
        ts: '2026-12-02T14:20:08.000Z',
      },
      {
        agent: 'Critic',
        status: 'done',
        flagged: false,
        message: 'Critic Agent: passed all checks — factual, bilingual, respectful',
        data: { round: 1, verdict: 'pass', issues: [] },
        ts: '2026-12-02T14:20:09.000Z',
      },
    ],
  },
];

function ensureStore(): ComplaintRecord[] {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(STORE_PATH)) {
    fs.writeFileSync(STORE_PATH, JSON.stringify(SEED_COMPLAINTS, null, 2), 'utf-8');
    return [...SEED_COMPLAINTS];
  }
  const raw = fs.readFileSync(STORE_PATH, 'utf-8');
  return JSON.parse(raw) as ComplaintRecord[];
}

function saveStore(records: ComplaintRecord[]): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(STORE_PATH, JSON.stringify(records, null, 2), 'utf-8');
}

function stripJsonFences(rawText: string): string {
  return rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}


function validateTriageJson(rawText: string | undefined): TriageResult {
  if (!rawText) {
    throw new Error('Empty response from Triage model');
  }
  const parsed = JSON.parse(stripJsonFences(rawText)) as Record<string, unknown>;

  const validCategories: TriageCategory[] = [
    'water_supply',
    'sewage_drainage',
    'electricity',
    'roads_streets',
    'waste_sanitation',
    'traffic_safety',
    'public_safety',
    'other',
  ];

  const category = parsed.category;
  const urgency = Number(parsed.urgency);
  const safetyFlag = parsed.safety_flag;
  const summaryEn = parsed.summary_en;
  const summaryUr = parsed.summary_ur;
  const locationHint = parsed.location_hint;
  const missingInfo = parsed.missing_info;
  const confidence = Number(parsed.confidence);

  if (
    typeof category !== 'string' ||
    !validCategories.includes(category as TriageCategory)
  ) {
    throw new Error('Invalid category in Triage JSON');
  }
  if (![1, 2, 3, 4].includes(urgency)) {
    throw new Error('Invalid urgency in Triage JSON (expected 1-4)');
  }
  if (typeof safetyFlag !== 'boolean') {
    throw new Error('Invalid safety_flag in Triage JSON');
  }
  if (typeof summaryEn !== 'string' || !summaryEn.trim()) {
    throw new Error('Invalid summary_en in Triage JSON');
  }
  if (typeof summaryUr !== 'string' || !summaryUr.trim()) {
    throw new Error('Invalid summary_ur in Triage JSON');
  }
  if (typeof locationHint !== 'string') {
    throw new Error('Invalid location_hint in Triage JSON');
  }
  if (
    !Array.isArray(missingInfo) ||
    !missingInfo.every((item) => typeof item === 'string')
  ) {
    throw new Error('Invalid missing_info in Triage JSON');
  }
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    throw new Error('Invalid confidence in Triage JSON (expected 0..1)');
  }

  return {
    category: category as TriageCategory,
    urgency: urgency as 1 | 2 | 3 | 4,
    safety_flag: safetyFlag,
    summary_en: summaryEn.trim(),
    summary_ur: summaryUr.trim(),
    location_hint: locationHint.trim(),
    missing_info: (missingInfo as string[]).map((s) => s.trim()).filter(Boolean),
    confidence,
  };
}

function normalizeEvidenceMatch(raw: unknown): EvidenceMatch {
  if (typeof raw === 'boolean') {
    return raw ? 'yes' : 'no';
  }
  if (typeof raw === 'number') {
    if (raw === 1) return 'yes';
    if (raw === 0) return 'no';
  }
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase();
    if (
      s === 'yes' ||
      s === 'y' ||
      s === 'true' ||
      s.startsWith('yes') ||
      (s.includes('match') && !s.includes('not') && !s.includes('part') && !s.includes('no'))
    ) {
      return 'yes';
    }
    if (
      s === 'partly' ||
      s === 'partial' ||
      s === 'partially' ||
      s.includes('part')
    ) {
      return 'partly';
    }
    if (
      s === 'no' ||
      s === 'n' ||
      s === 'false' ||
      s.startsWith('no') ||
      s.includes('not match') ||
      s.includes('mismatch') ||
      s.includes('unrelated')
    ) {
      return 'no';
    }
    if (
      s === 'unknown' ||
      s === 'unclear' ||
      s.includes('unknown') ||
      s.includes('cannot determine') ||
      s.includes('determine')
    ) {
      return 'unknown';
    }
  }
  return 'unknown';
}

function toStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => (typeof item === 'string' ? item.trim() : String(item ?? '').trim()))
      .filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    return [raw.trim()];
  }
  return [];
}

function validateEvidenceJson(rawText: string | undefined): EvidenceResult {
  if (!rawText) {
    throw new Error('Empty response from Evidence model');
  }
  const parsed = JSON.parse(stripJsonFences(rawText)) as Record<string, unknown>;

  const observedFacts = toStringArray(parsed.observed_facts);
  const visibleHazards = toStringArray(parsed.visible_hazards);
  const cannotDetermine = toStringArray(parsed.cannot_determine);
  const matchesComplaint = normalizeEvidenceMatch(parsed.matches_complaint);

  return {
    observed_facts: observedFacts,
    visible_hazards: visibleHazards,
    cannot_determine: cannotDetermine,
    matches_complaint: matchesComplaint,
  };
}

function validateRoutingJson(
  rawText: string | undefined,
  validDepartmentIds: string[],
): RoutingResult {
  if (!rawText) {
    throw new Error('Empty response from Routing model');
  }
  const parsed = JSON.parse(stripJsonFences(rawText)) as Record<string, unknown>;

  const rawDeptId = parsed.department_id;
  const rawReason = parsed.reason;
  const rawAltId = parsed.alternative_id;
  const rawAmbiguous = parsed.ambiguous;

  let departmentId: string | null = null;
  if (rawDeptId === null || rawDeptId === 'null' || rawDeptId === '') {
    departmentId = null;
  } else if (
    typeof rawDeptId === 'string' &&
    validDepartmentIds.includes(rawDeptId)
  ) {
    departmentId = rawDeptId;
  } else {
    throw new Error(`Invalid department_id "${String(rawDeptId)}" in Routing JSON`);
  }

  if (typeof rawReason !== 'string' || !rawReason.trim()) {
    throw new Error('Invalid reason in Routing JSON');
  }

  let alternativeId: string | null = null;
  if (
    typeof rawAltId === 'string' &&
    rawAltId !== 'null' &&
    validDepartmentIds.includes(rawAltId) &&
    rawAltId !== departmentId
  ) {
    alternativeId = rawAltId;
  }

  if (typeof rawAmbiguous !== 'boolean') {
    throw new Error('Invalid ambiguous flag in Routing JSON');
  }

  return {
    department_id: departmentId,
    reason: rawReason.trim(),
    alternative_id: alternativeId,
    ambiguous: rawAmbiguous,
  };
}

function validateDraftingJson(
  rawText: string | undefined,
  serverReferenceNo: string,
): DraftingResult {
  if (!rawText) {
    throw new Error('Empty response from Drafting model');
  }
  const parsed = JSON.parse(stripJsonFences(rawText)) as Record<string, unknown>;

  const subjectEn = parsed.subject_en;
  const bodyEn = parsed.body_en;
  const subjectUr = parsed.subject_ur;
  const bodyUr = parsed.body_ur;

  if (typeof subjectEn !== 'string' || !subjectEn.trim()) {
    throw new Error('Invalid subject_en in Drafting JSON');
  }
  if (typeof bodyEn !== 'string' || !bodyEn.trim()) {
    throw new Error('Invalid body_en in Drafting JSON');
  }
  if (typeof subjectUr !== 'string' || !subjectUr.trim()) {
    throw new Error('Invalid subject_ur in Drafting JSON');
  }
  if (typeof bodyUr !== 'string' || !bodyUr.trim()) {
    throw new Error('Invalid body_ur in Drafting JSON');
  }

  return {
    reference_no: serverReferenceNo,
    subject_en: subjectEn.trim(),
    body_en: bodyEn.trim(),
    subject_ur: subjectUr.trim(),
    body_ur: bodyUr.trim(),
  };
}

function validateCriticJson(rawText: string | undefined): CriticResponse {
  if (!rawText) {
    throw new Error('Empty response from Critic model');
  }
  const parsed = JSON.parse(stripJsonFences(rawText)) as Record<string, unknown>;

  const validVerdicts: CriticVerdict[] = ['pass', 'revise'];
  const validSeverities: CriticSeverity[] = ['low', 'medium', 'high'];

  const verdict = parsed.verdict;
  if (typeof verdict !== 'string' || !validVerdicts.includes(verdict as CriticVerdict)) {
    throw new Error('Invalid verdict in Critic JSON (expected pass or revise)');
  }

  const rawIssues = parsed.issues;
  if (!Array.isArray(rawIssues)) {
    throw new Error('Invalid issues array in Critic JSON');
  }

  const issues: CriticIssue[] = rawIssues.map((item) => {
    if (!item || typeof item !== 'object') {
      throw new Error('Invalid issue object in Critic JSON');
    }
    const obj = item as Record<string, unknown>;
    const type = obj.type;
    const severity = obj.severity;
    const detail = obj.detail;

    if (typeof type !== 'string' || !type.trim()) {
      throw new Error('Invalid issue.type in Critic JSON');
    }
    if (
      typeof severity !== 'string' ||
      !validSeverities.includes(severity as CriticSeverity)
    ) {
      throw new Error('Invalid issue.severity in Critic JSON');
    }
    if (typeof detail !== 'string' || !detail.trim()) {
      throw new Error('Invalid issue.detail in Critic JSON');
    }
    return {
      type: type.trim(),
      severity: severity as CriticSeverity,
      detail: detail.trim(),
    };
  });

  let correctedDraft: CriticDraft | null = null;
  if (parsed.corrected_draft !== null && parsed.corrected_draft !== undefined) {
    if (typeof parsed.corrected_draft !== 'object') {
      throw new Error('Invalid corrected_draft in Critic JSON');
    }
    const d = parsed.corrected_draft as Record<string, unknown>;
    if (
      typeof d.subject_en !== 'string' ||
      !d.subject_en.trim() ||
      typeof d.body_en !== 'string' ||
      !d.body_en.trim() ||
      typeof d.subject_ur !== 'string' ||
      !d.subject_ur.trim() ||
      typeof d.body_ur !== 'string' ||
      !d.body_ur.trim()
    ) {
      throw new Error('Incomplete fields in Critic corrected_draft');
    }
    correctedDraft = {
      subject_en: d.subject_en.trim(),
      body_en: d.body_en.trim(),
      subject_ur: d.subject_ur.trim(),
      body_ur: d.body_ur.trim(),
    };
  }

  if (verdict === 'revise' && !correctedDraft) {
    throw new Error('Critic returned revise without a valid corrected_draft');
  }

  return {
    verdict: verdict as CriticVerdict,
    issues,
    corrected_draft: correctedDraft,
  };
}

function validateFollowupAgentJson(rawText: string | undefined): FollowupAgentResult {
  if (!rawText) {
    throw new Error('Empty response from Follow-up model');
  }
  const parsed = JSON.parse(stripJsonFences(rawText)) as Record<string, unknown>;

  const validActions: FollowupAction[] = ['wait', 'reminder', 'escalate'];
  const action = parsed.action;
  const reason = parsed.reason;
  const draftEn = parsed.draft_en;
  const draftUr = parsed.draft_ur;
  const nextCheckInDays = Number(parsed.next_check_in_days);

  if (typeof action !== 'string' || !validActions.includes(action as FollowupAction)) {
    throw new Error('Invalid action in Follow-up JSON (expected wait, reminder, or escalate)');
  }
  if (typeof reason !== 'string' || !reason.trim()) {
    throw new Error('Invalid reason in Follow-up JSON');
  }
  if (typeof draftEn !== 'string') {
    throw new Error('Invalid draft_en in Follow-up JSON');
  }
  if (typeof draftUr !== 'string') {
    throw new Error('Invalid draft_ur in Follow-up JSON');
  }
  if ((action === 'reminder' || action === 'escalate') && (!draftEn.trim() || !draftUr.trim())) {
    throw new Error('Follow-up reminder/escalate requires non-empty draft_en and draft_ur');
  }
  if (!Number.isFinite(nextCheckInDays) || nextCheckInDays < 0) {
    throw new Error('Invalid next_check_in_days in Follow-up JSON');
  }

  return {
    action: action as FollowupAction,
    reason: reason.trim(),
    draft_en: draftEn.trim(),
    draft_ur: draftUr.trim(),
    next_check_in_days: Math.round(nextCheckInDays),
  };
}

function validateInsightsJson(rawText: string | undefined): InsightsBriefingResult {
  if (!rawText) {
    throw new Error('Empty response from Insights model');
  }
  const parsed = JSON.parse(stripJsonFences(rawText)) as Record<string, unknown>;

  const rawHotspots = parsed.hotspots;
  const briefingEn = parsed.briefing_en;
  const briefingUr = parsed.briefing_ur;

  if (!Array.isArray(rawHotspots)) {
    throw new Error('Invalid hotspots array in Insights JSON');
  }

  const hotspots: InsightsHotspot[] = rawHotspots.map((item) => {
    if (!item || typeof item !== 'object') {
      throw new Error('Invalid hotspot item in Insights JSON');
    }
    const obj = item as Record<string, unknown>;
    const area = obj.area;
    const category = obj.category;
    const count = Number(obj.count);
    const note = obj.note;

    if (typeof area !== 'string' || !area.trim()) {
      throw new Error('Invalid hotspot.area in Insights JSON');
    }
    if (typeof category !== 'string' || !category.trim()) {
      throw new Error('Invalid hotspot.category in Insights JSON');
    }
    if (!Number.isFinite(count) || count < 0) {
      throw new Error('Invalid hotspot.count in Insights JSON');
    }
    if (typeof note !== 'string' || !note.trim()) {
      throw new Error('Invalid hotspot.note in Insights JSON');
    }

    return {
      area: area.trim(),
      category: category.trim(),
      count: Math.round(count),
      note: note.trim(),
    };
  });

  if (typeof briefingEn !== 'string' || !briefingEn.trim()) {
    throw new Error('Invalid briefing_en in Insights JSON');
  }
  if (typeof briefingUr !== 'string' || !briefingUr.trim()) {
    throw new Error('Invalid briefing_ur in Insights JSON');
  }

  return {
    hotspots: hotspots.slice(0, 3),
    briefing_en: briefingEn.trim(),
    briefing_ur: briefingUr.trim(),
  };
}

interface CachedPipelineEntry {
  understand: UnderstandResult;
  drafting?: DraftingResult;
  critic?: CriticResponse;
  ts: string;
}

function loadPipelineCache(): Record<string, CachedPipelineEntry> {
  try {
    if (!fs.existsSync(CACHE_PATH)) return {};
    const raw = fs.readFileSync(CACHE_PATH, 'utf-8');
    return JSON.parse(raw) as Record<string, CachedPipelineEntry>;
  } catch {
    return {};
  }
}

function savePipelineCache(cache: Record<string, CachedPipelineEntry>): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const entries = Object.entries(cache);
    const trimmed =
      entries.length > 60 ? Object.fromEntries(entries.slice(-60)) : cache;
    fs.writeFileSync(CACHE_PATH, JSON.stringify(trimmed, null, 2), 'utf-8');
  } catch {
    // Non-fatal cache write error
  }
}

function buildComplaintCacheKey(params: {
  text: string;
  area: string;
  location?: ComplaintLocation;
  evidence: EvidenceItem[];
}): string {
  const photoSig =
    params.evidence.length > 0
      ? `${params.evidence[0].dataUrl.length}:${params.evidence[0].dataUrl.slice(0, 96)}:${params.evidence[0].dataUrl.slice(-64)}`
      : 'no-photo';
  const payload = JSON.stringify({
    t: params.text.trim().replace(/\s+/g, ' ').toLowerCase(),
    a: params.area.trim().toLowerCase(),
    la: params.location?.address?.trim().toLowerCase() || '',
    lm: params.location?.map_link || '',
    p: photoSig,
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function detectLanguageLocal(text: string): IntakeLanguageCode {
  if (!text) return 'en';
  // Pashto-specific letters: ټ ډ ړ ږ ښ ڼ ځ څ ې ۍ
  if (/[ټډړږښڼځڅېۍ]/.test(text)) {
    return 'ps';
  }
  // Arabic / Urdu script
  if (/[\u0600-\u06FF]/.test(text)) {
    return 'ur';
  }
  return 'en';
}

function roundCoord5(n: number): number {
  return Number(n.toFixed(5));
}

function sanitizeIncomingLocation(
  rawLoc: Partial<ComplaintLocation> | null | undefined,
): ComplaintLocation | undefined {
  if (!rawLoc || typeof rawLoc !== 'object') return undefined;
  const lat = Number(rawLoc.lat);
  const lng = Number(rawLoc.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return undefined;

  const roundedLat = roundCoord5(lat);
  const roundedLng = roundCoord5(lng);
  const cleanAddress = maskCnicPatterns(
    typeof rawLoc.address === 'string' && rawLoc.address.trim()
      ? rawLoc.address.trim()
      : 'Location selected on map',
  ).masked;
  const accuracy = Number.isFinite(Number(rawLoc.accuracy))
    ? Math.max(1, Math.round(Number(rawLoc.accuracy)))
    : undefined;

  return {
    lat: roundedLat,
    lng: roundedLng,
    ...(accuracy ? { accuracy } : {}),
    address: cleanAddress,
    map_link: `https://www.google.com/maps?q=${roundedLat},${roundedLng}`,
  };
}

function buildOfflineUnderstand(params: {
  transcriptOriginal: string;
  language: IntakeLanguageCode;
  area: string;
  location?: ComplaintLocation;
  hasPhoto: boolean;
  departments: Department[];
}): UnderstandResult {
  const textLower = params.transcriptOriginal.toLowerCase();

  const dangerPatterns = [
    /\bgas\s*leak/i,
    /گیس/,
    /\blive\s*wire/i,
    /\bexposed\s*wire/i,
    /\bcurrent\b/i,
    /کرنٹ/,
    /بجلی کی تار/,
    /\bfire\b/i,
    /آگ/,
    /\baccident\b/i,
    /حادثہ/,
    /\bcollaps/i,
    /گر گئی/,
    /flooding into home/i,
    /\binjur/i,
    /\bviolence\b/i,
  ];
  const safetyFlag = dangerPatterns.some((rx) => rx.test(params.transcriptOriginal));

  const categoryRules: Array<{
    cat: TriageCategory;
    patterns: RegExp[];
  }> = [
    {
      cat: 'water_supply',
      patterns: [/\bwater\b/i, /\bpani\b/i, /\bpaani\b/i, /\btanker\b/i, /\btap\b/i, /پانی/, /ٹینکر/, /اوبه/],
    },
    {
      cat: 'sewage_drainage',
      patterns: [/\bsewage\b/i, /\bsewerage\b/i, /\bdrain/i, /\bgutter\b/i, /\bmanhole\b/i, /\bnaali\b/i, /\bnala\b/i, /گٹر/, /نالی/, /سیوریج/, /مین ہول/],
    },
    {
      cat: 'electricity',
      patterns: [/\belectric/i, /\bbijli\b/i, /\bstreet\s*light/i, /\bstreetlight/i, /\btransformer\b/i, /\bfeeder\b/i, /\bvoltage\b/i, /\bwire\b/i, /\bpower\b/i, /بجلی/, /اسٹریٹ لائٹ/, /ٹرانسفارمر/, /برېښنا/],
    },
    {
      cat: 'waste_sanitation',
      patterns: [/\bwaste\b/i, /\bgarbage\b/i, /\btrash\b/i, /\bdump/i, /\bkachra\b/i, /\bkoora\b/i, /\bsafai\b/i, /کوڑا/, /کچرا/, /صفائی/],
    },
    {
      cat: 'roads_streets',
      patterns: [/\broad\b/i, /\bsarak\b/i, /\bpothole\b/i, /\bfootpath\b/i, /\bculvert\b/i, /سڑک/, /گڑھا/],
    },
    {
      cat: 'traffic_safety',
      patterns: [/\btraffic\b/i, /\bsignal\b/i, /\bcongestion\b/i, /\bzebra\b/i, /\baccident\b/i, /ٹریفک/, /سگنل/, /حادثہ/],
    },
    {
      cat: 'public_safety',
      patterns: [/\bpolice\b/i, /\btheft\b/i, /\brobbery\b/i, /\bpatrol\b/i, /\bsafety\b/i, /\bchori\b/i, /پولیس/, /چوری/, /تحفظ/],
    },
  ];

  let category: TriageCategory = 'other';
  for (const rule of categoryRules) {
    if (rule.patterns.some((rx) => rx.test(params.transcriptOriginal))) {
      category = rule.cat;
      break;
    }
  }

  let urgency: 1 | 2 | 3 | 4 = 2;
  if (safetyFlag) {
    urgency = 4;
  } else if (
    /\b(days|week|weeks|broken|overflow|burst|blocked|no water|dark|danger)\b/i.test(
      textLower,
    ) ||
    /دن|ہفتہ|بند|خراب|ٹوٹ/.test(params.transcriptOriginal)
  ) {
    urgency = 3;
  }

  const missingInfo: string[] = [];
  const hasLocationDetail =
    Boolean(params.location?.address) ||
    /\b(street|lane|block|sector|road|chowk|near)\b/i.test(textLower) ||
    /گلی|بلاک|سڑک|چوک|قریب/.test(params.transcriptOriginal);
  if (!hasLocationDetail) {
    missingInfo.push('Exact street, block, or nearby landmark');
  }
  const hasDuration =
    /\b(since|day|days|week|weeks|hour|hours|morning|yesterday|night)\b/i.test(
      textLower,
    ) || /دن|گھنٹ|ہفت|صبح|رات|کل/.test(params.transcriptOriginal);
  if (!hasDuration) {
    missingInfo.push('Since when this issue started');
  }

  const locationHint = params.location?.address || '';
  const summaryEn =
    params.language === 'en'
      ? params.transcriptOriginal.slice(0, 220)
      : `Citizen report (${formatCategoryPlain(category)}) in ${params.area}: ${params.transcriptOriginal.slice(0, 180)}`;
  const summaryUr =
    params.language === 'ur' || params.language === 'ps'
      ? params.transcriptOriginal.slice(0, 220)
      : `${params.area} میں شہری شکایت (${formatCategoryPlain(category)}): ${params.transcriptOriginal.slice(0, 180)}`;

  const categoryToDept: Record<TriageCategory, string | null> = {
    water_supply: 'water_sanitation',
    sewage_drainage: 'water_sanitation',
    electricity: 'electricity_distribution',
    waste_sanitation: 'municipal_waste',
    roads_streets: 'roads_streets',
    traffic_safety: 'traffic_police',
    public_safety: 'local_police',
    other: null,
  };

  let deptId = categoryToDept[category];
  if (deptId && !params.departments.some((d) => d.id === deptId)) {
    deptId = null;
  }
  const isStreetLightAmbiguous =
    category === 'electricity' &&
    (/street\s*light|streetlight|اسٹریٹ لائٹ/i.test(params.transcriptOriginal));
  const alternativeId = isStreetLightAmbiguous ? 'roads_streets' : null;
  const chosenDept = params.departments.find((d) => d.id === deptId);

  const routing: RoutingResult = {
    department_id: deptId,
    reason: chosenDept
      ? `Matched ${chosenDept.name_en} based on complaint keywords in basic mode.`
      : 'No exact department match from basic keyword rules.',
    alternative_id: alternativeId,
    ambiguous: Boolean(alternativeId),
  };

  const triage: TriageResult = {
    category,
    urgency,
    safety_flag: safetyFlag,
    summary_en: summaryEn,
    summary_ur: summaryUr,
    location_hint: locationHint,
    missing_info: missingInfo,
    confidence: 0.65,
  };

  const evidence: EvidenceResult | undefined = params.hasPhoto
    ? {
        observed_facts: ['Citizen attached one photograph (visual inspection skipped in basic mode).'],
        visible_hazards: [],
        cannot_determine: ['Automated image inspection requires AI mode.'],
        matches_complaint: 'unknown',
      }
    : undefined;

  return {
    english_translation: summaryEn,
    triage,
    ...(evidence ? { evidence } : {}),
    routing,
  };
}

function buildOfflineDrafting(params: {
  referenceNo: string;
  dateStr: string;
  area: string;
  location?: ComplaintLocation;
  department: Department | null;
  transcriptOriginal: string;
  transcriptEn: string;
  followupAnswers?: Record<string, string>;
  hasPhoto: boolean;
  supporterCount?: number;
}): DraftingResult {
  const deptEn = params.department
    ? params.department.name_en
    : 'Concerned Civic Authority';
  const deptUr = params.department
    ? params.department.name_ur
    : 'متعلقہ شہری ادارہ';

  const followupEntries = Object.entries(params.followupAnswers || {}).filter(
    ([, val]) => typeof val === 'string' && val.trim().length > 0,
  );
  const followupEn =
    followupEntries.length > 0
      ? `\nAdditional details: ${followupEntries.map(([k, v]) => `${k}: ${v}`).join('; ')}`
      : '';
  const followupUr =
    followupEntries.length > 0
      ? `\nمزید تفصیلات: ${followupEntries.map(([k, v]) => `${k}: ${v}`).join('؛ ')}`
      : '';

  const locEn = params.location
    ? `\nLocation: ${params.location.address}\nMap: ${params.location.map_link}`
    : '';
  const locUr = params.location
    ? `\nمقام: ${params.location.address}\nنقشہ لنک: ${params.location.map_link}`
    : '';

  const photoEn = params.hasPhoto
    ? '\nA photograph was attached by the citizen for reference.'
    : '';
  const photoUr = params.hasPhoto
    ? '\nشہری کی جانب سے حوالہ کے لیے ایک تصویر منسلک کی گئی ہے۔'
    : '';

  const supEn =
    (params.supporterCount || 1) > 1
      ? `\nSupporters: ${params.supporterCount} neighbors have added their voice to this issue.`
      : '';
  const supUr =
    (params.supporterCount || 1) > 1
      ? `\nحمایتی: اس مسئلے پر ${params.supporterCount} شہریوں نے اپنی آواز شامل کی ہے۔`
      : '';

  const subjectEn = `Civic Complaint — ${params.area}`;
  const bodyEn = `Reference: ${params.referenceNo} | Date: ${params.dateStr} | Area: ${params.area}${locEn}

To ${deptEn},

Respected Sir/Madam,

I am writing to report the following neighborhood issue in ${params.area}:
"${params.transcriptEn}"${followupEn}${photoEn}${supEn}

We respectfully request prompt inspection and necessary action to resolve this matter.

Respectfully,
Resident, ${params.area}`;

  const subjectUr = `شہری شکایت — ${params.area}`;
  const bodyUr = `حوالہ نمبر: ${params.referenceNo} | تاریخ: ${params.dateStr} | علاقہ: ${params.area}${locUr}

بخدمت ${deptUr}،

جناب عالی،

گزارش ہے کہ ${params.area} میں درج ذیل شہری مسئلہ درپیش ہے:
"${params.transcriptOriginal}"${followupUr}${photoUr}${supUr}

براہِ کرم اس معاملے کا فوری معائنہ کر کے مناسب کارروائی عمل میں لائی جائے۔

والسلام،
رہائشی، ${params.area}`;

  return {
    reference_no: params.referenceNo,
    subject_en: subjectEn,
    body_en: bodyEn,
    subject_ur: subjectUr,
    body_ur: bodyUr,
  };
}

function validateUnderstandJson(
  rawText: string | undefined,
  validDepartmentIds: string[],
  hasPhoto: boolean,
): UnderstandResult {
  if (!rawText) {
    throw new Error('Empty response from Understand model');
  }
  const parsed = JSON.parse(stripJsonFences(rawText)) as Record<string, unknown>;
  const englishTranslation =
    typeof parsed.english_translation === 'string' && parsed.english_translation.trim()
      ? parsed.english_translation.trim()
      : '';
  if (!englishTranslation) {
    throw new Error('Missing english_translation in Understand JSON');
  }
  const triage = validateTriageJson(JSON.stringify(parsed.triage ?? {}));
  const routing = validateRoutingJson(
    JSON.stringify(parsed.routing ?? {}),
    validDepartmentIds,
  );
  let evidence: EvidenceResult | undefined;
  if (hasPhoto && parsed.evidence) {
    evidence = validateEvidenceJson(JSON.stringify(parsed.evidence));
  }
  return {
    english_translation: englishTranslation,
    triage,
    ...(evidence ? { evidence } : {}),
    routing,
  };
}

async function runUnderstandAgent(params: {
  transcriptOriginal: string;
  language: IntakeLanguageCode;
  area: string;
  location?: ComplaintLocation;
  photo?: EvidenceItem;
  departments: Department[];
}): Promise<UnderstandResult> {
  const ai = getGeminiClient();
  const validIds = params.departments.map((d) => d.id);
  const deptListForPrompt = params.departments.map((d) => ({
    id: d.id,
    name_en: d.name_en,
    categories_handled: d.categories_handled,
  }));

  const parts: Array<
    | { inlineData: { mimeType: string; data: string } }
    | { text: string }
  > = [];

  if (params.photo) {
    const { mimeType, base64 } = parseDataUrl(params.photo.dataUrl);
    parts.push({
      inlineData: { mimeType, data: base64 },
    });
  }

  const promptLines = [
    `Detected Language: ${params.language}`,
    `Area: ${params.area}`,
    params.location
      ? `Confirmed User Location: ${params.location.address} (${params.location.map_link})`
      : 'Confirmed User Location: None',
    `Complaint Transcript: ${params.transcriptOriginal}`,
    `Photo Attached: ${params.photo ? 'Yes (analyze visible facts only)' : 'No (omit evidence)'}`,
    `Departments List: ${JSON.stringify(deptListForPrompt)}`,
  ];

  parts.push({ text: promptLines.join('\n\n') });

  const callGemini = async (extraRetryHint?: string) => {
    const requestParts = extraRetryHint
      ? [...parts, { text: extraRetryHint }]
      : parts;

    const response = await ai.models.generateContent({
      model: LIGHT_GEMINI_MODEL,
      contents: { parts: requestParts },
      config: {
        systemInstruction: UNDERSTAND_SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        maxOutputTokens: 1200,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            english_translation: { type: Type.STRING },
            triage: {
              type: Type.OBJECT,
              properties: {
                category: { type: Type.STRING },
                urgency: { type: Type.INTEGER },
                safety_flag: { type: Type.BOOLEAN },
                summary_en: { type: Type.STRING },
                summary_ur: { type: Type.STRING },
                location_hint: { type: Type.STRING },
                missing_info: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                confidence: { type: Type.NUMBER },
              },
              required: [
                'category',
                'urgency',
                'safety_flag',
                'summary_en',
                'summary_ur',
                'location_hint',
                'missing_info',
                'confidence',
              ],
            },
            evidence: {
              type: Type.OBJECT,
              nullable: true,
              properties: {
                observed_facts: { type: Type.ARRAY, items: { type: Type.STRING } },
                visible_hazards: { type: Type.ARRAY, items: { type: Type.STRING } },
                cannot_determine: { type: Type.ARRAY, items: { type: Type.STRING } },
                matches_complaint: {
                  type: Type.STRING,
                  enum: ['yes', 'partly', 'no', 'unknown'],
                  description: 'Strictly one of: "yes", "partly", "no", "unknown"',
                },
              },
              required: [
                'observed_facts',
                'visible_hazards',
                'cannot_determine',
                'matches_complaint',
              ],
            },
            routing: {
              type: Type.OBJECT,
              properties: {
                department_id: { type: Type.STRING, nullable: true },
                reason: { type: Type.STRING },
                alternative_id: { type: Type.STRING, nullable: true },
                ambiguous: { type: Type.BOOLEAN },
              },
              required: ['department_id', 'reason', 'alternative_id', 'ambiguous'],
            },
          },
          required: ['english_translation', 'triage', 'routing'],
        },
      },
    });
    return validateUnderstandJson(response.text, validIds, Boolean(params.photo));
  };

  return withJsonRetry(
    'Understand',
    callGemini,
    `Return ONLY valid JSON with english_translation, triage, ${params.photo ? 'evidence, ' : ''}and routing (department_id from [${validIds.join(', ')}] or null).`,
  );
}

function parseDataUrl(dataUrl: string): { mimeType: string; base64: string } {
  const match = /^data:([^;]+);base64,(.+)$/s.exec(dataUrl);
  if (!match) {
    return { mimeType: 'image/jpeg', base64: dataUrl };
  }
  return { mimeType: match[1], base64: match[2] };
}

async function runDraftingAgent(params: {
  referenceNo: string;
  dateStr: string;
  area: string;
  location?: ComplaintLocation;
  department: Department | null;
  transcriptOriginal: string;
  transcriptEn: string;
  followupAnswers?: Record<string, string>;
  triage: TriageResult | undefined;
  evidenceAnalysis: EvidenceResult | undefined;
  hasPhoto: boolean;
  supporterCount?: number;
}): Promise<DraftingResult> {
  const ai = getGeminiClient();

  const followupEntries = Object.entries(params.followupAnswers || {}).filter(
    ([, val]) => typeof val === 'string' && val.trim().length > 0,
  );

  const lines = [
    `Reference Number: ${params.referenceNo}`,
    `Date: ${params.dateStr}`,
    `Area: ${params.area}`,
    params.location
      ? `Confirmed User Location: ${params.location.address} | Google Maps: ${params.location.map_link}`
      : 'Confirmed User Location: None',
    `Target Department: ${
      params.department
        ? `${params.department.name_en} (${params.department.name_ur})`
        : 'Concerned Civic Authority (Unassigned — no exact match in directory)'
    }`,
    `Transcript (Original): ${params.transcriptOriginal}`,
    `Transcript (English): ${params.transcriptEn}`,
    `Triage Summary: ${JSON.stringify(params.triage || {})}`,
  ];

  if (followupEntries.length > 0) {
    lines.push(
      `Additional Citizen Follow-up Details: ${JSON.stringify(
        Object.fromEntries(followupEntries),
      )}`,
    );
  }

  if ((params.supporterCount || 1) > 1) {
    lines.push(`Neighbor Supporters Count: ${params.supporterCount}`);
  }

  if (params.hasPhoto && params.evidenceAnalysis) {
    lines.push(
      `Photo Evidence Summary: ${JSON.stringify(params.evidenceAnalysis)}`,
    );
  } else {
    lines.push('Photo Evidence: None provided (do NOT mention any photo or evidence).');
  }

  lines.push(
    'Keep both body_en and body_ur under 200 words each. Use the exact Reference Number and include the confirmed location/map link if provided.',
  );

  const promptText = lines.join('\n\n');

  const callGemini = async (extraRetryHint?: string) => {
    const content = extraRetryHint
      ? `${promptText}\n\n${extraRetryHint}`
      : promptText;

    const response = await ai.models.generateContent({
      model: LIGHT_GEMINI_MODEL,
      contents: content,
      config: {
        systemInstruction: DRAFTING_SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        maxOutputTokens: 1200,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            reference_no: {
              type: Type.STRING,
              description: 'The exact reference number AWZ-YYYYMMDD-####',
            },
            subject_en: {
              type: Type.STRING,
              description: 'Formal English complaint subject line',
            },
            body_en: {
              type: Type.STRING,
              description: 'Formal polite English complaint letter under 200 words',
            },
            subject_ur: {
              type: Type.STRING,
              description: 'Formal Urdu complaint subject line',
            },
            body_ur: {
              type: Type.STRING,
              description: 'Formal polite Urdu complaint letter under 200 words',
            },
          },
          required: [
            'reference_no',
            'subject_en',
            'body_en',
            'subject_ur',
            'body_ur',
          ],
        },
      },
    });
    return validateDraftingJson(response.text, params.referenceNo);
  };

  return withJsonRetry(
    'Drafting',
    callGemini,
    'Return ONLY valid JSON with non-empty string fields: reference_no, subject_en, body_en, subject_ur, body_ur.',
  );
}

async function runCriticAgent(params: {
  round: number;
  area: string;
  location?: ComplaintLocation;
  transcriptOriginal: string;
  transcriptEn: string;
  followupAnswers?: Record<string, string>;
  triage: TriageResult | undefined;
  evidenceAnalysis: EvidenceResult | undefined;
  routing: RoutingResult | undefined;
  department: Department | null;
  draft: CriticDraft;
}): Promise<CriticResponse> {
  const ai = getGeminiClient();

  const promptText = [
    `Audit Round: ${params.round}`,
    `Area: ${params.area}`,
    params.location
      ? `Verified User Location: ${params.location.address} (${params.location.map_link})`
      : 'Verified User Location: None',
    `Original Transcript: ${params.transcriptOriginal}`,
    `English Transcript: ${params.transcriptEn}`,
    params.followupAnswers && Object.keys(params.followupAnswers).length > 0
      ? `Follow-up Details Provided by User: ${JSON.stringify(params.followupAnswers)}`
      : 'Follow-up Details Provided by User: None',
    `Triage Result: ${JSON.stringify(params.triage || {})}`,
    `Evidence Result: ${
      params.evidenceAnalysis
        ? JSON.stringify(params.evidenceAnalysis)
        : 'No photo uploaded'
    }`,
    `Routing Result: ${JSON.stringify(params.routing || {})}`,
    `Chosen Department: ${
      params.department ? params.department.name_en : 'None / Unassigned'
    }`,
    `Draft Under Review (Urdu & English): ${JSON.stringify(params.draft)}`,
    'Audit all 5 criteria. Verified User Location and Map link are user-confirmed facts. If verdict is "revise", provide a complete corrected_draft with subject_en, body_en, subject_ur, body_ur. If verdict is "pass", set corrected_draft to null.',
  ].join('\n\n');

  const callGemini = async (extraRetryHint?: string) => {
    const content = extraRetryHint
      ? `${promptText}\n\n${extraRetryHint}`
      : promptText;

    const response = await ai.models.generateContent({
      model: LIGHT_GEMINI_MODEL,
      contents: content,
      config: {
        systemInstruction: CRITIC_SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        maxOutputTokens: 1200,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            verdict: {
              type: Type.STRING,
              description: 'Either pass or revise',
            },
            issues: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  type: { type: Type.STRING },
                  severity: {
                    type: Type.STRING,
                    description: 'One of: low, medium, high',
                  },
                  detail: { type: Type.STRING },
                },
                required: ['type', 'severity', 'detail'],
              },
            },
            corrected_draft: {
              type: Type.OBJECT,
              nullable: true,
              properties: {
                subject_en: { type: Type.STRING },
                body_en: { type: Type.STRING },
                subject_ur: { type: Type.STRING },
                body_ur: { type: Type.STRING },
              },
              required: ['subject_en', 'body_en', 'subject_ur', 'body_ur'],
            },
          },
          required: ['verdict', 'issues', 'corrected_draft'],
        },
      },
    });
    return validateCriticJson(response.text);
  };

  return withJsonRetry(
    'Critic',
    callGemini,
    'Return ONLY valid JSON: { verdict: "pass"|"revise", issues: [{type, severity: "low"|"medium"|"high", detail}], corrected_draft: {subject_en, body_en, subject_ur, body_ur} | null }. When verdict is "revise", corrected_draft must be non-null.',
  );
}

function runOfflineFollowup(params: {
  complaint: ComplaintRecord;
  department: Department | null;
  daysElapsed: number;
}): FollowupAgentResult {
  const { complaint, department, daysElapsed } = params;
  const referenceNo = complaint.reference_no || complaint.id;
  const createdDate = complaint.created_at.slice(0, 10);
  const deptEn = department?.name_en || 'Concerned Civic Authority';
  const deptUr = department?.name_ur || 'متعلقہ شہری ادارہ';
  const level2 = department?.escalation_level_2 || 'District Civic Cell';
  const supporters = complaint.supporter_count || 1;
  const supLineEn =
    supporters > 1 ? ` (${supporters} community supporters)` : '';
  const supLineUr =
    supporters > 1 ? ` (${supporters} شہریوں کی تائید کے ساتھ)` : '';

  if (daysElapsed < 3) {
    return {
      action: 'wait',
      reason: `Only ${daysElapsed} day(s) elapsed; allow standard initial review time before sending a reminder.`,
      draft_en: '',
      draft_ur: '',
      next_check_in_days: 3,
    };
  }

  if (daysElapsed < 10) {
    return {
      action: 'reminder',
      reason: `${daysElapsed} days have elapsed without resolution; a polite reminder is recommended.`,
      draft_en: `Reference: ${referenceNo} | Original Date: ${createdDate}\n\nTo ${deptEn},\n\nRespected Sir/Madam,\n\nIt has been ${daysElapsed} days since we submitted complaint ${referenceNo} regarding ${complaint.area}${supLineEn}. We kindly request an update and prompt resolution.\n\nRespectfully,\nResident, ${complaint.area}`,
      draft_ur: `حوالہ نمبر: ${referenceNo} | اصل تاریخ: ${createdDate}\n\nبخدمت ${deptUr}،\n\nجناب عالی،\n\nعلاقہ ${complaint.area} سے متعلق شکایت نمبر ${referenceNo} جمع کرائے ${daysElapsed} دن گزر چکے ہیں${supLineUr}۔ براہِ کرم اس پر پیش رفت سے آگاہ کریں اور جلد حل یقینی بنائیں۔\n\nوالسلام،\nرہائشی، ${complaint.area}`,
      next_check_in_days: 4,
    };
  }

  return {
    action: 'escalate',
    reason: `${daysElapsed} days have elapsed with no resolution; polite escalation to ${level2} is recommended.`,
    draft_en: `Reference: ${referenceNo} | Original Date: ${createdDate}\n\nTo ${level2},\n\nRespected Sir/Madam,\n\nComplaint ${referenceNo} concerning ${complaint.area} has remained unresolved for ${daysElapsed} days${supLineEn}. We respectfully request Level 2 review and timely corrective action.\n\nRespectfully,\nResident, ${complaint.area}`,
    draft_ur: `حوالہ نمبر: ${referenceNo} | اصل تاریخ: ${createdDate}\n\nبخدمت ${level2}،\n\nجناب عالی،\n\nعلاقہ ${complaint.area} کی شکایت نمبر ${referenceNo} کو ${daysElapsed} دن گزرنے کے باوجود حل نہیں کیا جا سکا${supLineUr}۔ گزارش ہے کہ اعلیٰ سطح پر اس کا جائزہ لے کر فوری کارروائی کی جائے۔\n\nوالسلام،\nرہائشی، ${complaint.area}`,
    next_check_in_days: 5,
  };
}

async function runFollowupAgent(params: {
  complaint: ComplaintRecord;
  department: Department | null;
  daysElapsed: number;
}): Promise<FollowupAgentResult> {
  if (!process.env.GEMINI_API_KEY || Date.now() < aiPausedUntilMs) {
    return runOfflineFollowup(params);
  }

  const ai = getGeminiClient();
  const { complaint, department, daysElapsed } = params;
  const referenceNo = complaint.reference_no || complaint.id;
  const createdDate = complaint.created_at.slice(0, 10);

  const complaintSummaryForPrompt = {
    reference_no: referenceNo,
    original_date: createdDate,
    area: complaint.area,
    category: complaint.category,
    urgency: complaint.urgency,
    supporter_count: complaint.supporter_count || 1,
    safety_flag: Boolean(complaint.safety_flag),
    summary_en: complaint.summary_en,
    summary_ur: complaint.summary_ur,
    department: department
      ? {
          id: department.id,
          name_en: department.name_en,
          name_ur: department.name_ur,
          escalation_level_2: department.escalation_level_2,
        }
      : {
          id: complaint.department_id,
          name_en: 'Concerned Civic Authority',
          escalation_level_2: 'District Civic Cell',
        },
  };

  const promptText = [
    `Complaint Record: ${JSON.stringify(complaintSummaryForPrompt)}`,
    `Timeline: ${JSON.stringify(complaint.timeline)}`,
    `Days Elapsed Without Resolution: ${daysElapsed}`,
    `Current Status: ${complaint.status}`,
    'Decide action ("wait" | "reminder" | "escalate") and return JSON only.',
  ].join('\n\n');

  const callGemini = async (extraRetryHint?: string) => {
    const content = extraRetryHint
      ? `${promptText}\n\n${extraRetryHint}`
      : promptText;

    const response = await ai.models.generateContent({
      model: LIGHT_GEMINI_MODEL,
      contents: content,
      config: {
        systemInstruction: FOLLOWUP_SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        maxOutputTokens: 900,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            action: {
              type: Type.STRING,
              description: 'One of: wait, reminder, escalate',
            },
            reason: {
              type: Type.STRING,
              description: 'Plain-language reason for the decision',
            },
            draft_en: {
              type: Type.STRING,
              description:
                'Polite factual reminder or escalation letter in English referencing reference_no, original date, days elapsed, and specific request (empty string if wait)',
            },
            draft_ur: {
              type: Type.STRING,
              description:
                'Polite factual reminder or escalation letter in Urdu script referencing reference_no, original date, days elapsed, and specific request (empty string if wait)',
            },
            next_check_in_days: {
              type: Type.INTEGER,
              description: 'Number of days until the next check-in',
            },
          },
          required: [
            'action',
            'reason',
            'draft_en',
            'draft_ur',
            'next_check_in_days',
          ],
        },
      },
    });
    return validateFollowupAgentJson(response.text);
  };

  try {
    return await withJsonRetry(
      'Follow-up',
      callGemini,
      'Return ONLY valid JSON: { action: "wait"|"reminder"|"escalate", reason: string, draft_en: string, draft_ur: string, next_check_in_days: number }.',
    );
  } catch (err) {
    if (isQuotaStatusOrMessage(err)) {
      return runOfflineFollowup(params);
    }
    throw err;
  }
}

const DEMO_AREA_CENTERS: Record<string, { lat: number; lng: number }> = {
  'Satellite Town, Rawalpindi': { lat: 33.6352, lng: 73.0695 },
  'DHA Phase 6, Karachi': { lat: 24.8056, lng: 67.0748 },
  'Latifabad Unit 7, Hyderabad': { lat: 25.3792, lng: 68.3522 },
  'Gulberg III, Lahore': { lat: 31.5105, lng: 74.3487 },
  'F-10 Markaz, Islamabad': { lat: 33.6967, lng: 73.0124 },
  'Saddar, Peshawar': { lat: 33.9996, lng: 71.5441 },
  'Model Town, Multan': { lat: 30.2145, lng: 71.4823 },
  'Jinnah Town, Quetta': { lat: 30.2054, lng: 67.0012 },
};

function buildDemo40Complaints(
  now = new Date(),
  centerLat?: number,
  centerLng?: number,
): ComplaintRecord[] {
  const hasCustomCenter =
    typeof centerLat === 'number' &&
    typeof centerLng === 'number' &&
    Number.isFinite(centerLat) &&
    Number.isFinite(centerLng) &&
    centerLat >= -90 &&
    centerLat <= 90 &&
    centerLng >= -180 &&
    centerLng <= 180;

  const specs: Array<{
    area: string;
    category: TriageCategory;
    departmentId: string;
    urgency: 1 | 2 | 3 | 4;
    status: ComplaintStatus;
    daysAgo: number;
    resolvedAfterDays?: number;
    language: 'ur' | 'en' | 'ps' | 'mixed';
    summaryEn: string;
    summaryUr: string;
    street: string;
  }> = [
    // Deliberate hotspot: 9 water_supply complaints in Satellite Town, Rawalpindi within 10 days
    {
      area: 'Satellite Town, Rawalpindi',
      category: 'water_supply',
      departmentId: 'water_sanitation',
      urgency: 3,
      status: 'sent_simulated',
      daysAgo: 1,
      language: 'ur',
      summaryEn: 'Zero municipal water pressure in Block A lanes for 48 hours.',
      summaryUr: 'سیٹلائٹ ٹاؤن بلاک اے کی گلیوں میں دو دن سے سرکاری پانی بند ہے۔',
      street: 'Block A, Street 2',
    },
    {
      area: 'Satellite Town, Rawalpindi',
      category: 'water_supply',
      departmentId: 'water_sanitation',
      urgency: 4,
      status: 'escalated',
      daysAgo: 2,
      language: 'ur',
      summaryEn: 'Brown foul-smelling water mixing into Block B household taps.',
      summaryUr: 'بلاک بی کے گھریلو نلکوں میں بدبودار اور گندا پانی آ رہا ہے۔',
      street: 'Block B, Street 5',
    },
    {
      area: 'Satellite Town, Rawalpindi',
      category: 'water_supply',
      departmentId: 'water_sanitation',
      urgency: 3,
      status: 'sent_simulated',
      daysAgo: 3,
      language: 'mixed',
      summaryEn: 'Main supply valve near Chandni Chowk leaking clean water onto street.',
      summaryUr: 'چاندنی چوک کے قریب مین سپلائی والو سے صاف پانی ضائع ہو رہا ہے۔',
      street: 'Near Chandni Chowk, Block C',
    },
    {
      area: 'Satellite Town, Rawalpindi',
      category: 'water_supply',
      departmentId: 'water_sanitation',
      urgency: 3,
      status: 'approved',
      daysAgo: 4,
      language: 'ur',
      summaryEn: 'Morning water supply schedule skipped for three consecutive days in Block D.',
      summaryUr: 'بلاک ڈی میں مسلسل تین دن سے صبح کے وقت پانی کی سپلائی معطل ہے۔',
      street: 'Block D, Lane 3',
    },
    {
      area: 'Satellite Town, Rawalpindi',
      category: 'water_supply',
      departmentId: 'water_sanitation',
      urgency: 4,
      status: 'escalated',
      daysAgo: 5,
      language: 'en',
      summaryEn: 'Burst underground water pipe near Commercial Market flooding lane.',
      summaryUr: 'کمرشل مارکیٹ کے قریب زیر زمین پانی کی پائپ لائن پھٹنے سے گلی میں پانی بھر گیا۔',
      street: 'Commercial Market Road',
    },
    {
      area: 'Satellite Town, Rawalpindi',
      category: 'water_supply',
      departmentId: 'water_sanitation',
      urgency: 2,
      status: 'draft',
      daysAgo: 6,
      language: 'ur',
      summaryEn: 'Very weak water flow in Block E leaving upper-floor tanks dry.',
      summaryUr: 'بلاک ای میں پانی کا پریشر انتہائی کم ہونے سے ٹینکیاں خالی ہیں۔',
      street: 'Block E, Street 7',
    },
    {
      area: 'Satellite Town, Rawalpindi',
      category: 'water_supply',
      departmentId: 'water_sanitation',
      urgency: 3,
      status: 'sent_simulated',
      daysAgo: 7,
      language: 'ur',
      summaryEn: 'Tube well pump breakdown affecting 18 households in Block F.',
      summaryUr: 'بلاک ایف میں ٹیوب ویل خراب ہونے سے اٹھارہ گھرانے پانی سے محروم ہیں۔',
      street: 'Block F, Street 1',
    },
    {
      area: 'Satellite Town, Rawalpindi',
      category: 'water_supply',
      departmentId: 'water_sanitation',
      urgency: 3,
      status: 'sent_simulated',
      daysAgo: 8,
      language: 'en',
      summaryEn: 'Rusty sediment in morning tap water near Siddiqui Chowk.',
      summaryUr: 'صدیقی چوک کے قریب صبح کے پانی میں زنگ آلود مٹی آ رہی ہے۔',
      street: 'Siddiqui Chowk',
    },
    {
      area: 'Satellite Town, Rawalpindi',
      category: 'water_supply',
      departmentId: 'water_sanitation',
      urgency: 3,
      status: 'approved',
      daysAgo: 9,
      language: 'ur',
      summaryEn: 'Repeated water cutoff without notice in Block B extension.',
      summaryUr: 'بلاک بی ایکسٹینشن میں بغیر اطلاع پانی کی بندش معمول بن گئی ہے۔',
      street: 'Block B Extension',
    },
    // Cluster 2: 5 waste_sanitation in DHA Phase 6, Karachi
    {
      area: 'DHA Phase 6, Karachi',
      category: 'waste_sanitation',
      departmentId: 'municipal_waste',
      urgency: 3,
      status: 'sent_simulated',
      daysAgo: 2,
      language: 'en',
      summaryEn: 'Overflowing garbage skip beside Khayaban-e-Ittehad service lane.',
      summaryUr: 'خیابان اتحاد سروس لین کے پاس کوڑے کا کنٹینر ابل رہا ہے۔',
      street: 'Khayaban-e-Ittehad',
    },
    {
      area: 'DHA Phase 6, Karachi',
      category: 'waste_sanitation',
      departmentId: 'municipal_waste',
      urgency: 2,
      status: 'sent_simulated',
      daysAgo: 4,
      language: 'ur',
      summaryEn: 'Household waste uncollected for four days on Nishat Commercial Lane 2.',
      summaryUr: 'نشاط کمرشل لین 2 سے چار دن سے گھریلو کچرا نہیں اٹھایا گیا۔',
      street: 'Nishat Lane 2',
    },
    {
      area: 'DHA Phase 6, Karachi',
      category: 'waste_sanitation',
      departmentId: 'municipal_waste',
      urgency: 3,
      status: 'escalated',
      daysAgo: 6,
      language: 'mixed',
      summaryEn: 'Open burning of commercial trash near Bukhari Commercial park.',
      summaryUr: 'بخاری کمرشل پارک کے قریب کچرا جلائے جانے سے دھواں پھیل رہا ہے۔',
      street: 'Bukhari Commercial',
    },
    {
      area: 'DHA Phase 6, Karachi',
      category: 'waste_sanitation',
      departmentId: 'municipal_waste',
      urgency: 2,
      status: 'resolved',
      daysAgo: 12,
      resolvedAfterDays: 4,
      language: 'en',
      summaryEn: 'Construction debris dumped blocking pedestrian footpath on Shahbaz Commercial.',
      summaryUr: 'شہباز کمرشل کے فٹ پاتھ پر تعمیراتی ملبہ راستہ روک رہا ہے۔',
      street: 'Shahbaz Commercial',
    },
    {
      area: 'DHA Phase 6, Karachi',
      category: 'waste_sanitation',
      departmentId: 'municipal_waste',
      urgency: 3,
      status: 'draft',
      daysAgo: 5,
      language: 'ur',
      summaryEn: 'Missed sanitation sweep around Rahat Commercial market entrance.',
      summaryUr: 'راحت کمرشل مارکیٹ کے داخلی راستے پر صفائی عملہ نہیں آیا۔',
      street: 'Rahat Commercial',
    },
    // Cluster 3: 5 electricity in Latifabad Unit 7, Hyderabad
    {
      area: 'Latifabad Unit 7, Hyderabad',
      category: 'electricity',
      departmentId: 'electricity_distribution',
      urgency: 4,
      status: 'escalated',
      daysAgo: 2,
      language: 'ur',
      summaryEn: 'Low-hanging live service cable near Unit 7 primary school gate.',
      summaryUr: 'یونٹ 7 پرائمری اسکول گیٹ کے قریب بجلی کی تار خطرناک حد تک نیچے لٹک رہی ہے۔',
      street: 'School Road, Unit 7',
    },
    {
      area: 'Latifabad Unit 7, Hyderabad',
      category: 'electricity',
      departmentId: 'electricity_distribution',
      urgency: 3,
      status: 'sent_simulated',
      daysAgo: 5,
      language: 'ur',
      summaryEn: 'Unscheduled 8-hour feeder tripping every evening in Block C.',
      summaryUr: 'بلاک سی میں روزانہ شام آٹھ گھنٹے کی غیر اعلانیہ لوڈ شیڈنگ ہو رہی ہے۔',
      street: 'Block C, Unit 7',
    },
    {
      area: 'Latifabad Unit 7, Hyderabad',
      category: 'electricity',
      departmentId: 'electricity_distribution',
      urgency: 3,
      status: 'sent_simulated',
      daysAgo: 7,
      language: 'mixed',
      summaryEn: 'Severe voltage surge burning household appliances near Autobhan crossing.',
      summaryUr: 'آٹوبھان کراسنگ کے قریب تیز وولٹیج سے گھریلو آلات خراب ہو رہے ہیں۔',
      street: 'Near Autobhan Crossing',
    },
    {
      area: 'Latifabad Unit 7, Hyderabad',
      category: 'electricity',
      departmentId: 'electricity_distribution',
      urgency: 4,
      status: 'approved',
      daysAgo: 3,
      language: 'ur',
      summaryEn: 'Pole transformer oil leaking and sparking during afternoon load.',
      summaryUr: 'کھمبے پر نصب ٹرانسفارمر سے تیل رس رہا ہے اور چنگاریاں نکل رہی ہیں۔',
      street: 'Main Bazaar Lane',
    },
    {
      area: 'Latifabad Unit 7, Hyderabad',
      category: 'electricity',
      departmentId: 'electricity_distribution',
      urgency: 2,
      status: 'resolved',
      daysAgo: 15,
      resolvedAfterDays: 5,
      language: 'en',
      summaryEn: 'Broken electricity meter box cover exposed to rain on Street 9.',
      summaryUr: 'اسٹریٹ 9 پر بجلی کے میٹر بکس کا ٹوٹا ہوا ڈھکن کھلا پڑا ہے۔',
      street: 'Street 9',
    },
    // Remaining 21 varied complaints across all 8 neighborhoods
    {
      area: 'Gulberg III, Lahore',
      category: 'sewage_drainage',
      departmentId: 'water_sanitation',
      urgency: 3,
      status: 'sent_simulated',
      daysAgo: 3,
      language: 'ur',
      summaryEn: 'Blocked sewerage drain overflowing onto Main Boulevard service lane.',
      summaryUr: 'مین بلیوارڈ سروس لین پر بند سیوریج نالے کا گندا پانی جمع ہو رہا ہے۔',
      street: 'Main Boulevard Service Lane',
    },
    {
      area: 'Gulberg III, Lahore',
      category: 'roads_streets',
      departmentId: 'roads_streets',
      urgency: 2,
      status: 'resolved',
      daysAgo: 14,
      resolvedAfterDays: 6,
      language: 'en',
      summaryEn: 'Deep pothole near Liberty roundabout causing two-wheeler skids.',
      summaryUr: 'لبرٹی چوک کے قریب گہرے گڑھے سے موٹر سائیکل سوار پھسل رہے ہیں۔',
      street: 'Liberty Roundabout',
    },
    {
      area: 'Gulberg III, Lahore',
      category: 'traffic_safety',
      departmentId: 'traffic_police',
      urgency: 3,
      status: 'sent_simulated',
      daysAgo: 6,
      language: 'en',
      summaryEn: 'Malfunctioning traffic signal at Kalma Underpass slip road.',
      summaryUr: 'کلمہ انڈر پاس سلپ روڈ پر ٹریفک سگنل کام نہیں کر رہا۔',
      street: 'Kalma Underpass Slip Road',
    },
    {
      area: 'Gulberg III, Lahore',
      category: 'waste_sanitation',
      departmentId: 'municipal_waste',
      urgency: 2,
      status: 'approved',
      daysAgo: 8,
      language: 'ur',
      summaryEn: 'Garden trimmings piled up blocking Block K corner.',
      summaryUr: 'بلاک کے کونے پر باغات کا کچرا راستہ روک رہا ہے۔',
      street: 'Block K Corner',
    },
    {
      area: 'F-10 Markaz, Islamabad',
      category: 'roads_streets',
      departmentId: 'roads_streets',
      urgency: 3,
      status: 'sent_simulated',
      daysAgo: 4,
      language: 'en',
      summaryEn: 'Broken street lights along F-10/3 pedestrian walkway after dusk.',
      summaryUr: 'ایف ٹین تھری پیدل راستے پر اسٹریٹ لائٹس بند ہونے سے اندھیرا ہے۔',
      street: 'F-10/3 Walkway',
    },
    {
      area: 'F-10 Markaz, Islamabad',
      category: 'traffic_safety',
      departmentId: 'traffic_police',
      urgency: 3,
      status: 'escalated',
      daysAgo: 9,
      language: 'en',
      summaryEn: 'Double-parked delivery vans blocking ambulance exit lane.',
      summaryUr: 'ڈبل پارکنگ کی وجہ سے ایمرجنسی راستہ بند ہو رہا ہے۔',
      street: 'Markaz East Entry',
    },
    {
      area: 'F-10 Markaz, Islamabad',
      category: 'water_supply',
      departmentId: 'water_sanitation',
      urgency: 2,
      status: 'resolved',
      daysAgo: 18,
      resolvedAfterDays: 3,
      language: 'ur',
      summaryEn: 'Leaking public water filtration tap outside F-10/2 mosque.',
      summaryUr: 'ایف ٹین ٹو مسجد کے باہر واٹر فلٹریشن نلکے سے پانی رس رہا تھا۔',
      street: 'F-10/2 Mosque Lane',
    },
    {
      area: 'Saddar, Peshawar',
      category: 'traffic_safety',
      departmentId: 'traffic_police',
      urgency: 3,
      status: 'sent_simulated',
      daysAgo: 2,
      language: 'ps',
      summaryEn: 'Missing zebra crossing and school-zone sign on Mall Road Saddar.',
      summaryUr: 'مال روڈ صدر پر اسکول زون کا نشان اور زیبرا کراسنگ غائب ہے۔',
      street: 'Mall Road, Saddar',
    },
    {
      area: 'Saddar, Peshawar',
      category: 'roads_streets',
      departmentId: 'roads_streets',
      urgency: 3,
      status: 'approved',
      daysAgo: 7,
      language: 'ps',
      summaryEn: 'Uneven excavated trench left unpaved near Dean Trade Center.',
      summaryUr: 'ڈینز ٹریڈ سینٹر کے قریب کھودی گئی سڑک تاحال مرمت نہیں ہوئی۔',
      street: 'Near Deans Trade Center',
    },
    {
      area: 'Saddar, Peshawar',
      category: 'electricity',
      departmentId: 'electricity_distribution',
      urgency: 2,
      status: 'resolved',
      daysAgo: 16,
      resolvedAfterDays: 4,
      language: 'ur',
      summaryEn: 'Frequent phase drop in Saddar Bazaar electronics row.',
      summaryUr: 'صدر بازار الیکٹرانکس لائن میں بار بار ایک فیز بند ہو جاتا ہے۔',
      street: 'Electronics Row',
    },
    {
      area: 'Saddar, Peshawar',
      category: 'public_safety',
      departmentId: 'local_police',
      urgency: 3,
      status: 'sent_simulated',
      daysAgo: 5,
      language: 'ps',
      summaryEn: 'Request for evening foot patrol near Railway Road bus stop.',
      summaryUr: 'ریلوے روڈ بس اسٹاپ کے قریب شام کے وقت پولیس گشت کی درخواست۔',
      street: 'Railway Road Stop',
    },
    {
      area: 'Model Town, Multan',
      category: 'sewage_drainage',
      departmentId: 'water_sanitation',
      urgency: 4,
      status: 'escalated',
      daysAgo: 3,
      language: 'ur',
      summaryEn: 'Sewage backflow entering courtyards in Block A after storm.',
      summaryUr: 'بارش کے بعد بلاک اے کے گھروں کے صحن میں گندا پانی داخل ہو رہا ہے۔',
      street: 'Block A, Street 6',
    },
    {
      area: 'Model Town, Multan',
      category: 'water_supply',
      departmentId: 'water_sanitation',
      urgency: 2,
      status: 'draft',
      daysAgo: 10,
      language: 'ur',
      summaryEn: 'Chlorine smell and cloudy tap water in Model Town Block B.',
      summaryUr: 'ماڈل ٹاؤن بلاک بی میں نلکوں کا پانی دھندلا آ رہا ہے۔',
      street: 'Block B',
    },
    {
      area: 'Model Town, Multan',
      category: 'roads_streets',
      departmentId: 'roads_streets',
      urgency: 2,
      status: 'resolved',
      daysAgo: 19,
      resolvedAfterDays: 7,
      language: 'en',
      summaryEn: 'Damaged concrete speed breaker damaging vehicle undersides.',
      summaryUr: 'ٹوٹے ہوئے اسپیڈ بریکر سے گاڑیوں کو نقصان پہنچ رہا ہے۔',
      street: 'Northern Bypass Link',
    },
    {
      area: 'Model Town, Multan',
      category: 'waste_sanitation',
      departmentId: 'municipal_waste',
      urgency: 2,
      status: 'sent_simulated',
      daysAgo: 6,
      language: 'ur',
      summaryEn: 'Street drain choked with plastic bags near park gate.',
      summaryUr: 'پارک گیٹ کے قریب نالی پلاسٹک کے لفافوں سے بند ہے۔',
      street: 'Park Gate Lane',
    },
    {
      area: 'Jinnah Town, Quetta',
      category: 'water_supply',
      departmentId: 'water_sanitation',
      urgency: 3,
      status: 'sent_simulated',
      daysAgo: 4,
      language: 'ur',
      summaryEn: 'Water tanker rotation delayed over a week on Street 3.',
      summaryUr: 'اسٹریٹ 3 پر سرکاری واٹر ٹینکر کی باری ایک ہفتے سے تاخیر کا شکار ہے۔',
      street: 'Street 3',
    },
    {
      area: 'Jinnah Town, Quetta',
      category: 'roads_streets',
      departmentId: 'roads_streets',
      urgency: 3,
      status: 'approved',
      daysAgo: 8,
      language: 'en',
      summaryEn: 'Broken culvert slab at Jinnah Town main entrance road.',
      summaryUr: 'جناح ٹاؤن کی مرکزی سڑک پر پلیٹ ٹوٹی ہوئی ہے۔',
      street: 'Main Entrance Road',
    },
    {
      area: 'Jinnah Town, Quetta',
      category: 'public_safety',
      departmentId: 'local_police',
      urgency: 2,
      status: 'resolved',
      daysAgo: 17,
      resolvedAfterDays: 5,
      language: 'ur',
      summaryEn: 'Dark alley behind Samungli corner needs night patrol check.',
      summaryUr: 'سمنگلی کارنر کے پیچھے تاریک گلی میں رات کی نگرانی کی ضرورت ہے۔',
      street: 'Samungli Corner Lane',
    },
    {
      area: 'Jinnah Town, Quetta',
      category: 'electricity',
      departmentId: 'electricity_distribution',
      urgency: 3,
      status: 'sent_simulated',
      daysAgo: 6,
      language: 'ur',
      summaryEn: 'Frequent voltage drops affecting heating units in Jinnah Town.',
      summaryUr: 'جناح ٹاؤن میں کم وولٹیج کی وجہ سے گھریلو ضروریات متاثر ہو رہی ہیں۔',
      street: 'Block C, Jinnah Town',
    },
    {
      area: 'DHA Phase 6, Karachi',
      category: 'traffic_safety',
      departmentId: 'traffic_police',
      urgency: 2,
      status: 'resolved',
      daysAgo: 13,
      resolvedAfterDays: 3,
      language: 'en',
      summaryEn: 'Faded lane markings at Khayaban-e-Saher intersection.',
      summaryUr: 'خیابان سحر چوراہے پر سڑک کے نشانات مٹ چکے ہیں۔',
      street: 'Khayaban-e-Saher',
    },
    {
      area: 'Satellite Town, Rawalpindi',
      category: 'roads_streets',
      departmentId: 'roads_streets',
      urgency: 2,
      status: 'resolved',
      daysAgo: 11,
      resolvedAfterDays: 4,
      language: 'ur',
      summaryEn: 'Sunken manhole collar patched near Sixth Road junction.',
      summaryUr: 'سکسھ روڈ جنکشن کے قریب دھنسا ہوا مین ہول فریم مرمت کیا گیا۔',
      street: 'Sixth Road Junction',
    },
  ];

  const dayMs = 24 * 60 * 60 * 1000;
  const areaNames = Object.keys(DEMO_AREA_CENTERS);

  return specs.map((spec, idx) => {
    const createdDate = new Date(now.getTime() - spec.daysAgo * dayMs);
    const createdIso = createdDate.toISOString();
    const yyyy = createdDate.getUTCFullYear();
    const mm = String(createdDate.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(createdDate.getUTCDate()).padStart(2, '0');
    const seq = String(2001 + idx);
    const refNo = `AWZ-${yyyy}${mm}${dd}-${seq}`;

    // Deterministic scatter so complaints appear naturally across neighborhoods/clusters
    const angle = (idx * 2.39996) % (Math.PI * 2);
    let baseLat = DEMO_AREA_CENTERS[spec.area]?.lat ?? 33.6352;
    let baseLng = DEMO_AREA_CENTERS[spec.area]?.lng ?? 73.0695;
    let radius = idx < 9 ? 0.0014 : 0.0045;

    if (hasCustomCenter) {
      const areaIdx = Math.max(0, areaNames.indexOf(spec.area));
      if (idx < 9) {
        baseLat = centerLat! + 0.003;
        baseLng = centerLng! + 0.003;
        radius = 0.0014;
      } else {
        const ringAngle = (areaIdx / Math.max(1, areaNames.length)) * Math.PI * 2;
        baseLat = centerLat! + Math.sin(ringAngle) * 0.018;
        baseLng = centerLng! + Math.cos(ringAngle) * 0.022;
        radius = 0.004;
      }
    }

    const distFactor = 0.35 + ((idx * 37) % 65) / 100;
    const lat = roundCoord5(baseLat + Math.sin(angle) * radius * distFactor);
    const lng = roundCoord5(baseLng + Math.cos(angle) * radius * distFactor);
    const demoLocation: ComplaintLocation = {
      lat,
      lng,
      address: spec.area,
      map_link: `https://www.google.com/maps?q=${lat},${lng}`,
    };

    const timeline: ComplaintRecord['timeline'] = [
      { ts: createdIso, event: `Complaint recorded (${spec.language.toUpperCase()})` },
      {
        ts: new Date(createdDate.getTime() + 60 * 1000).toISOString(),
        event: `Triage & routing completed (${spec.category})`,
      },
    ];

    if (spec.status !== 'draft') {
      timeline.push({
        ts: new Date(createdDate.getTime() + 5 * 60 * 1000).toISOString(),
        event: 'Approved by citizen — simulated submission prepared',
      });
    }
    if (spec.status === 'escalated') {
      timeline.push({
        ts: new Date(createdDate.getTime() + 3 * dayMs).toISOString(),
        event: 'Escalated to Level 2 authority after follow-up review',
      });
    }
    if (spec.status === 'resolved') {
      const resDays = spec.resolvedAfterDays || 4;
      timeline.push({
        ts: new Date(createdDate.getTime() + resDays * dayMs).toISOString(),
        event: 'Marked resolved by citizen',
      });
    }

    return {
      id: refNo,
      reference_no: refNo,
      created_at: createdIso,
      language: spec.language,
      transcript: spec.summaryEn,
      summary_en: spec.summaryEn,
      summary_ur: spec.summaryUr,
      category: spec.category,
      urgency: spec.urgency,
      safety_flag: spec.urgency === 4,
      location_hint: spec.street,
      location: demoLocation,
      supporter_count: idx < 3 ? idx + 2 : 1,
      missing_info: [],
      followup_resolved: true,
      safety_acknowledged: true,
      area: spec.area,
      evidence: [],
      department_id: spec.departmentId,
      draft_en: `Reference: ${refNo} | Date: ${createdIso.slice(0, 10)} | Area: ${spec.area}\n\n${spec.summaryEn}\n\nLocation: ${spec.street}\n\nRespectfully,\nResident, ${spec.area}`,
      draft_ur: `حوالہ نمبر: ${refNo} | تاریخ: ${createdIso.slice(0, 10)} | علاقہ: ${spec.area}\n\n${spec.summaryUr}\n\nمقام: ${spec.street}\n\nوالسلام،\nرہائشی، ${spec.area}`,
      critic_verdict: 'pass — Demo record ready.',
      status: spec.status,
      timeline,
      trace: [
        {
          agent: 'Intake',
          status: 'done',
          flagged: false,
          message: `Intake Agent: captured ${formatLanguageLabel(spec.language)} complaint`,
          data: { language: spec.language, demo: true },
          ts: createdIso,
        },
      ],
      prepared_seconds: 6,
      prepared_mode: 'basic',
      demo: true,
    };
  });
}

function computeInsightsAggregates(records: ComplaintRecord[], now = new Date()) {
  const dayMs = 24 * 60 * 60 * 1000;
  const tenDaysAgoMs = now.getTime() - 10 * dayMs;

  const byCategory: Record<string, number> = {};
  const byArea: Record<string, number> = {};
  const clusterMap = new Map<
    string,
    { area: string; category: string; count: number; last10DaysCount: number }
  >();
  const statusCounts: Record<string, number> = {
    draft: 0,
    approved: 0,
    sent_simulated: 0,
    escalated: 0,
    resolved: 0,
  };

  let totalDaysOpenSum = 0;

  for (const r of records) {
    byCategory[r.category] = (byCategory[r.category] || 0) + 1;
    byArea[r.area] = (byArea[r.area] || 0) + 1;
    statusCounts[r.status] = (statusCounts[r.status] || 0) + 1;

    const createdMs = new Date(r.created_at).getTime();
    const key = `${r.area}|||${r.category}`;
    const existing = clusterMap.get(key) || {
      area: r.area,
      category: r.category,
      count: 0,
      last10DaysCount: 0,
    };
    existing.count += 1;
    if (Number.isFinite(createdMs) && createdMs >= tenDaysAgoMs) {
      existing.last10DaysCount += 1;
    }
    clusterMap.set(key, existing);

    let endMs = now.getTime();
    if (r.status === 'resolved' && r.timeline.length > 0) {
      const resolvedEvt = [...r.timeline]
        .reverse()
        .find((evt) => /resolved/i.test(evt.event));
      const candidateMs = new Date(
        (resolvedEvt || r.timeline[r.timeline.length - 1]).ts,
      ).getTime();
      if (Number.isFinite(candidateMs) && candidateMs >= createdMs) {
        endMs = candidateMs;
      }
    }
    if (Number.isFinite(createdMs)) {
      totalDaysOpenSum += Math.max(0, (endMs - createdMs) / dayMs);
    }
  }

  const clusters = Array.from(clusterMap.values()).sort(
    (a, b) => b.count - a.count || b.last10DaysCount - a.last10DaysCount,
  );

  return {
    total_complaints: records.length,
    demo_complaints: records.filter((r) => r.demo === true).length,
    real_complaints: records.filter((r) => !r.demo).length,
    average_days_open:
      records.length > 0
        ? Number((totalDaysOpenSum / records.length).toFixed(1))
        : 0,
    status_counts: statusCounts,
    by_category: Object.entries(byCategory)
      .sort((a, b) => b[1] - a[1])
      .map(([category, count]) => ({ category, count })),
    by_area: Object.entries(byArea)
      .sort((a, b) => b[1] - a[1])
      .map(([area, count]) => ({ area, count })),
    area_category_clusters: clusters.slice(0, 12),
  };
}

function buildOfflineInsightsBriefing(
  aggregates: ReturnType<typeof computeInsightsAggregates>,
): InsightsBriefingResult {
  const top3 = aggregates.area_category_clusters.slice(0, 3);
  const hotspots: InsightsHotspot[] = top3.map((cluster) => ({
    area: cluster.area,
    category: cluster.category,
    count: cluster.count,
    note: `${cluster.count} total report(s) in ${cluster.area} (${cluster.last10DaysCount} in the last 10 days), indicating a repeated local service issue.`,
  }));

  const hotspotSummaryEn =
    hotspots.length > 0
      ? hotspots
          .map((h) => `${h.area} (${formatCategoryPlain(h.category)}: ${h.count})`)
          .join('; ')
      : 'no repeating clusters yet';

  const briefingEn = `Across ${aggregates.total_complaints} recorded civic complaints (average ${aggregates.average_days_open} days open), the leading local clusters are: ${hotspotSummaryEn}. Prioritizing inspection at the highest-count cluster is recommended based strictly on reported counts.`;

  const hotspotSummaryUr =
    hotspots.length > 0
      ? hotspots.map((h) => `${h.area} (${h.category}: ${h.count})`).join('، ')
      : 'ابھی کوئی نمایاں کلسٹر نہیں';

  const briefingUr = `کل ${aggregates.total_complaints} شہری شکایات (اوسطاً ${aggregates.average_days_open} دن زیرِ التوا) میں نمایاں کلسٹرز یہ ہیں: ${hotspotSummaryUr}۔ اعداد و شمار کے مطابق سب سے زیادہ شکایات والے علاقوں میں فوری معائنہ تجویز کیا جاتا ہے۔`;

  return {
    hotspots,
    briefing_en: briefingEn,
    briefing_ur: briefingUr,
    generated_at: new Date().toISOString(),
    total_analyzed: aggregates.total_complaints,
    demo_count: aggregates.demo_complaints,
  };
}

async function runInsightsAgent(records: ComplaintRecord[]): Promise<InsightsBriefingResult> {
  const aggregates = computeInsightsAggregates(records);
  if (!process.env.GEMINI_API_KEY || Date.now() < aiPausedUntilMs) {
    return buildOfflineInsightsBriefing(aggregates);
  }

  const ai = getGeminiClient();
  const promptText = [
    `Aggregated Complaint Data: ${JSON.stringify(aggregates)}`,
    'Identify the top 3 repeating area + category hotspots, explain in plain language why they matter, and write a factual councillor briefing under 150 words in both English and Urdu using ONLY these exact numbers.',
  ].join('\n\n');

  const callGemini = async (extraRetryHint?: string) => {
    const content = extraRetryHint
      ? `${promptText}\n\n${extraRetryHint}`
      : promptText;

    const response = await ai.models.generateContent({
      model: LIGHT_GEMINI_MODEL,
      contents: content,
      config: {
        systemInstruction: INSIGHTS_SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        maxOutputTokens: 900,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            hotspots: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  area: { type: Type.STRING },
                  category: { type: Type.STRING },
                  count: { type: Type.INTEGER },
                  note: { type: Type.STRING },
                },
                required: ['area', 'category', 'count', 'note'],
              },
            },
            briefing_en: {
              type: Type.STRING,
              description: 'Factual English briefing under 150 words for a local councillor',
            },
            briefing_ur: {
              type: Type.STRING,
              description: 'Factual Urdu script briefing under 150 words for a local councillor',
            },
          },
          required: ['hotspots', 'briefing_en', 'briefing_ur'],
        },
      },
    });
    const validated = validateInsightsJson(response.text);
    return {
      ...validated,
      generated_at: new Date().toISOString(),
      total_analyzed: aggregates.total_complaints,
      demo_count: aggregates.demo_complaints,
    };
  };

  try {
    return await withJsonRetry(
      'Insights',
      callGemini,
      'Return ONLY valid JSON: { hotspots: [{area, category, count, note}], briefing_en: string, briefing_ur: string }.',
    );
  } catch (err) {
    if (isQuotaStatusOrMessage(err)) {
      return buildOfflineInsightsBriefing(aggregates);
    }
    throw err;
  }
}

function createComplaintFromIntake(input: {
  intake: IntakeResult;
  area: string;
  location?: ComplaintLocation;
  evidence: EvidenceItem[];
  intakeMs?: number;
  preparedMode?: 'ai' | 'basic';
}): ComplaintRecord {
  const nowDate = new Date();
  const now = nowDate.toISOString();
  const refNo = generateReferenceNumber(nowDate);

  const { intake, area, location, evidence } = input;
  const intakeMs = Math.max(0, input.intakeMs ?? 300);
  const displayTranscript = intake.transcript_original || intake.transcript_en;
  const langLabel = formatLanguageLabel(intake.language);
  const preparedMode = input.preparedMode || getAiStatus().mode;

  return {
    id: refNo,
    reference_no: refNo,
    created_at: now,
    language: intake.language,
    transcript: displayTranscript,
    summary_en: intake.transcript_en || displayTranscript,
    summary_ur:
      intake.language === 'ur' || intake.language === 'mixed'
        ? intake.transcript_original
        : `شہری شکایت (${area}): تجزیہ جاری ہے…`,
    category: 'other',
    urgency: 2,
    safety_flag: false,
    location_hint: location?.address || '',
    location,
    supporter_count: 1,
    missing_info: [],
    followup_resolved: false,
    safety_acknowledged: false,
    area,
    evidence,
    department_id: null,
    draft_en: `Reference: ${refNo}\n\n[Drafting pending — Routing and Drafting will generate the formal letter shortly.]`,
    draft_ur: `حوالہ نمبر: ${refNo}\n\n[مسودہ سازی باقی ہے — راؤٹنگ اور ڈرافٹنگ جلد مکمل خط تیار کریں گے۔]`,
    critic_verdict: 'Intake complete. Understanding, Routing, and Drafting are running.',
    status: 'draft',
    intake,
    processing_ms: intakeMs,
    prepared_seconds: Math.max(1, Math.round(intakeMs / 1000)),
    prepared_mode: preparedMode,
    cached_hit: false,
    gemini_calls_used: 0,
    timeline: [
      {
        ts: now,
        event: `Complaint captured locally (${langLabel}) for ${area}${
          location ? ' with confirmed live location' : ''
        }`,
      },
    ],
    trace: [
      {
        agent: 'Intake',
        status: 'done',
        flagged: false,
        message: `Intake: captured ${langLabel} complaint locally (0 AI calls)`,
        data: {
          language: intake.language,
          transcript_original: intake.transcript_original,
          has_location: Boolean(location),
          mode: preparedMode,
        },
        ts: now,
      },
      {
        agent: 'Triage',
        status: 'pending',
        flagged: false,
        message: 'Triage Agent: waiting to classify category, urgency, and safety risk',
        data: null,
        ts: now,
      },
      {
        agent: 'Evidence',
        status: evidence.length > 0 ? 'pending' : 'skipped',
        flagged: false,
        message:
          evidence.length > 0
            ? 'Evidence Agent: waiting to inspect uploaded photo evidence'
            : 'Evidence Agent: no photo uploaded, step skipped',
        data: null,
        ts: now,
      },
      {
        agent: 'Routing',
        status: 'pending',
        flagged: false,
        message: 'Routing Agent: waiting to match best civic department',
        data: null,
        ts: now,
      },
      {
        agent: 'Drafting',
        status: 'pending',
        flagged: false,
        message: 'Drafting Agent: waiting to write Urdu and English letters',
        data: null,
        ts: now,
      },
      {
        agent: 'Critic',
        status: 'pending',
        flagged: false,
        message: 'Critic Agent: waiting to audit factual accuracy and tone',
        data: null,
        ts: now,
      },
    ],
  };
}

function upsertTraceStep(
  trace: ComplaintRecord['trace'],
  agentName: string,
  newStep: ComplaintRecord['trace'][number],
): ComplaintRecord['trace'] {
  const idx = trace.findIndex((s) => s.agent === agentName);
  if (idx === -1) {
    return [...trace, newStep];
  }
  const copy = [...trace];
  copy[idx] = newStep;
  return copy;
}

function saveComplaintRecord(updated: ComplaintRecord): ComplaintRecord {
  const records = ensureStore();
  const idx = records.findIndex((item) => item.id === updated.id);
  if (idx !== -1) {
    records[idx] = updated;
    saveStore(records);
  }
  return updated;
}

function isCompletedTraceStatus(status: AgentTraceStep['status']): boolean {
  return (
    status === 'done' ||
    status === 'completed' ||
    status === 'warning' ||
    status === 'skipped'
  );
}

function applyUnderstandResultToRecord(
  current: ComplaintRecord,
  understand: UnderstandResult,
  options: {
    elapsedMs: number;
    usedBasicMode: boolean;
    cachedHit: boolean;
    geminiCallsIncrement: number;
    departments: Department[];
  },
): ComplaintRecord {
  const now = new Date().toISOString();
  const totalMs = (current.processing_ms || 0) + options.elapsedMs;
  const hasPhoto = Boolean(current.evidence && current.evidence.length > 0);
  const triage = understand.triage;
  const routing = understand.routing;
  const evidenceResult = understand.evidence;

  const maskedTranslation = maskCnicPatterns(understand.english_translation).masked;
  const maskedTriage: TriageResult = {
    ...triage,
    summary_en: maskCnicPatterns(triage.summary_en).masked,
    summary_ur: maskCnicPatterns(triage.summary_ur).masked,
    location_hint: maskCnicPatterns(triage.location_hint || current.location?.address || '').masked,
  };

  const needsSafetyPause = maskedTriage.safety_flag || maskedTriage.urgency === 4;
  const hasMissing = maskedTriage.missing_info.length > 0;
  const triageFlagged = needsSafetyPause || hasMissing;

  const categoryPlain = formatCategoryPlain(maskedTriage.category);
  let triageMsg = `Triage Agent: ${categoryPlain}, urgency ${maskedTriage.urgency}`;
  if (maskedTriage.safety_flag) {
    triageMsg += ' — safety risk flagged';
  } else if (hasMissing) {
    triageMsg += ` (${maskedTriage.missing_info.length} detail(s) requested)`;
  }
  if (options.cachedHit) {
    triageMsg += ' (cached)';
  } else if (options.usedBasicMode) {
    triageMsg += ' (basic mode)';
  }

  let nextTrace = upsertTraceStep(current.trace, 'Intake', {
    agent: 'Intake',
    status: 'done',
    flagged: false,
    message: options.cachedHit
      ? `Intake: loaded cached ${formatLanguageLabel(current.language)} translation (0 AI calls)`
      : `Intake: ${formatLanguageLabel(current.language)} complaint ready${options.usedBasicMode ? ' (basic mode)' : ''}`,
    data: {
      language: current.language,
      transcript_original: current.transcript,
      transcript_en: maskedTranslation,
      cached: options.cachedHit,
      mode: options.usedBasicMode ? 'basic' : 'ai',
    },
    ts: now,
  });

  nextTrace = upsertTraceStep(nextTrace, 'Triage', {
    agent: 'Triage',
    status: triageFlagged ? 'warning' : 'done',
    flagged: triageFlagged,
    error: undefined,
    message: triageMsg,
    data: { ...maskedTriage, cached: options.cachedHit },
    ts: now,
  });

  if (hasPhoto && evidenceResult) {
    const evFlagged =
      evidenceResult.visible_hazards.length > 0 ||
      evidenceResult.matches_complaint === 'no' ||
      evidenceResult.matches_complaint === 'partly';
    const evMsg = options.usedBasicMode
      ? 'Evidence Agent: photo attached (visual inspection skipped in basic mode)'
      : evidenceResult.visible_hazards.length > 0
        ? `Evidence Agent: ${evidenceResult.visible_hazards.length} hazard(s) visible, match: ${evidenceResult.matches_complaint}`
        : `Evidence Agent: ${evidenceResult.observed_facts.length} visible fact(s), match: ${evidenceResult.matches_complaint}`;
    nextTrace = upsertTraceStep(nextTrace, 'Evidence', {
      agent: 'Evidence',
      status: options.usedBasicMode ? 'skipped' : evFlagged ? 'warning' : 'done',
      flagged: options.usedBasicMode ? false : evFlagged,
      error: undefined,
      message: evMsg,
      data: { ...evidenceResult },
      ts: now,
    });
  } else {
    nextTrace = upsertTraceStep(nextTrace, 'Evidence', {
      agent: 'Evidence',
      status: 'skipped',
      flagged: false,
      error: undefined,
      message: 'Evidence Agent: no photo uploaded, step skipped',
      data: null,
      ts: now,
    });
  }

  const chosenDept = options.departments.find((d) => d.id === routing.department_id);
  const routingFlagged = routing.ambiguous || routing.department_id === null;
  const routingMsg = chosenDept
    ? `Routing Agent: assigned to ${chosenDept.name_en}${routing.ambiguous ? ' (alternative available)' : ''}`
    : `Routing Agent: no exact department match — ${routing.reason}`;

  nextTrace = upsertTraceStep(nextTrace, 'Routing', {
    agent: 'Routing',
    status: routingFlagged ? 'warning' : 'done',
    flagged: routingFlagged,
    error: undefined,
    message: routingMsg,
    data: { ...routing },
    ts: now,
  });

  const safeLang: IntakeLanguageCode =
    current.language === 'ur' ||
    current.language === 'ps' ||
    current.language === 'en' ||
    current.language === 'mixed'
      ? current.language
      : detectLanguageLocal(current.transcript);

  const nextIntake: IntakeResult = {
    language: safeLang,
    transcript_original: current.transcript,
    transcript_en: maskedTranslation,
    uncertain_words: current.intake?.uncertain_words || [],
    audio_quality: 'clear',
  };

  return {
    ...current,
    intake: nextIntake,
    category: maskedTriage.category,
    urgency: maskedTriage.urgency,
    safety_flag: maskedTriage.safety_flag,
    summary_en: maskedTriage.summary_en,
    summary_ur: maskedTriage.summary_ur,
    location_hint: maskedTriage.location_hint,
    missing_info: maskedTriage.missing_info,
    followup_resolved: current.followup_resolved || !hasMissing,
    safety_acknowledged: current.safety_acknowledged || !needsSafetyPause,
    triage: maskedTriage,
    evidence_analysis: evidenceResult ?? current.evidence_analysis,
    department_id: routing.department_id,
    routing,
    prepared_mode: options.usedBasicMode ? 'basic' : current.prepared_mode || 'ai',
    cached_hit: current.cached_hit || options.cachedHit,
    gemini_calls_used: (current.gemini_calls_used || 0) + options.geminiCallsIncrement,
    processing_ms: totalMs,
    prepared_seconds: Math.max(1, Math.round(totalMs / 1000)),
    timeline: [
      ...current.timeline,
      {
        ts: now,
        event: `Triage & routing completed (${maskedTriage.category}, Urgency ${maskedTriage.urgency}${
          options.cachedHit ? ' · cached' : options.usedBasicMode ? ' · basic mode' : ''
        })`,
      },
    ],
    trace: nextTrace,
  };
}

async function executeUnderstandStep(current: ComplaintRecord): Promise<ComplaintRecord> {
  const t0 = Date.now();
  const departments = loadDepartments();
  const transcriptOriginal = current.intake?.transcript_original || current.transcript;
  const hasPhoto = Boolean(current.evidence && current.evidence.length > 0);

  const cacheKey = buildComplaintCacheKey({
    text: transcriptOriginal,
    area: current.area,
    location: current.location,
    evidence: current.evidence || [],
  });
  const cache = loadPipelineCache();
  const cached = cache[cacheKey];
  if (cached?.understand) {
    return applyUnderstandResultToRecord(current, cached.understand, {
      elapsedMs: Date.now() - t0,
      usedBasicMode: false,
      cachedHit: true,
      geminiCallsIncrement: 0,
      departments,
    });
  }

  const safeLanguage: IntakeLanguageCode =
    current.language === 'ur' ||
    current.language === 'ps' ||
    current.language === 'en' ||
    current.language === 'mixed'
      ? current.language
      : detectLanguageLocal(transcriptOriginal);

  let understand: UnderstandResult;
  let usedBasicMode = getAiStatus().mode === 'basic';
  let geminiCallsIncrement = 0;

  if (usedBasicMode) {
    understand = buildOfflineUnderstand({
      transcriptOriginal,
      language: safeLanguage,
      area: current.area,
      location: current.location,
      hasPhoto,
      departments,
    });
  } else {
    try {
      understand = await runUnderstandAgent({
        transcriptOriginal,
        language: safeLanguage,
        area: current.area,
        location: current.location,
        photo: hasPhoto ? current.evidence[0] : undefined,
        departments,
      });
      geminiCallsIncrement = 1;
      cache[cacheKey] = {
        understand,
        ts: new Date().toISOString(),
      };
      savePipelineCache(cache);
    } catch (err) {
      if (isQuotaStatusOrMessage(err)) {
        usedBasicMode = true;
        understand = buildOfflineUnderstand({
          transcriptOriginal,
          language: safeLanguage,
          area: current.area,
          location: current.location,
          hasPhoto,
          departments,
        });
      } else {
        throw err;
      }
    }
  }

  return applyUnderstandResultToRecord(current, understand, {
    elapsedMs: Date.now() - t0,
    usedBasicMode,
    cachedHit: false,
    geminiCallsIncrement,
    departments,
  });
}

async function executeDraftingStep(current: ComplaintRecord): Promise<ComplaintRecord> {
  const t0 = Date.now();
  const departments = loadDepartments();
  const chosenDept =
    departments.find((d) => d.id === current.department_id) || null;

  const referenceNo =
    current.reference_no && /^AWZ-\d{8}-\d{4}$/.test(current.reference_no)
      ? current.reference_no
      : generateReferenceNumber(new Date(current.created_at));
  const dateStr = current.created_at.slice(0, 10);
  const transcriptOriginal = current.intake?.transcript_original || current.transcript;
  const transcriptEn =
    current.intake?.transcript_en || current.summary_en || current.transcript;
  const hasPhoto = Boolean(current.evidence && current.evidence.length > 0);
  const hasFollowupAnswers = Boolean(
    current.followup_answers &&
      Object.values(current.followup_answers).some((v) => v && v.trim()),
  );

  const cacheKey = buildComplaintCacheKey({
    text: transcriptOriginal,
    area: current.area,
    location: current.location,
    evidence: current.evidence || [],
  });
  const cache = loadPipelineCache();
  const cachedDrafting =
    !hasFollowupAnswers && cache[cacheKey]?.drafting ? cache[cacheKey].drafting : undefined;

  let drafting: DraftingResult;
  let usedBasicMode =
    current.prepared_mode === 'basic' || getAiStatus().mode === 'basic';
  let cachedHit = false;
  let geminiCallsIncrement = 0;

  if (cachedDrafting) {
    drafting = { ...cachedDrafting, reference_no: referenceNo };
    cachedHit = true;
  } else if (usedBasicMode) {
    drafting = buildOfflineDrafting({
      referenceNo,
      dateStr,
      area: current.area,
      location: current.location,
      department: chosenDept,
      transcriptOriginal,
      transcriptEn,
      followupAnswers: current.followup_answers,
      hasPhoto,
      supporterCount: current.supporter_count,
    });
  } else {
    try {
      drafting = await runDraftingAgent({
        referenceNo,
        dateStr,
        area: current.area,
        location: current.location,
        department: chosenDept,
        transcriptOriginal,
        transcriptEn,
        followupAnswers: current.followup_answers,
        triage: current.triage,
        evidenceAnalysis: current.evidence_analysis,
        hasPhoto,
        supporterCount: current.supporter_count,
      });
      geminiCallsIncrement = 1;
      if (!hasFollowupAnswers && cache[cacheKey]) {
        cache[cacheKey] = {
          ...cache[cacheKey],
          drafting,
          ts: new Date().toISOString(),
        };
        savePipelineCache(cache);
      }
    } catch (err) {
      if (isQuotaStatusOrMessage(err)) {
        usedBasicMode = true;
        drafting = buildOfflineDrafting({
          referenceNo,
          dateStr,
          area: current.area,
          location: current.location,
          department: chosenDept,
          transcriptOriginal,
          transcriptEn,
          followupAnswers: current.followup_answers,
          hasPhoto,
          supporterCount: current.supporter_count,
        });
      } else {
        throw err;
      }
    }
  }

  const cleanDrafting: DraftingResult = {
    ...drafting,
    subject_en: maskCnicPatterns(drafting.subject_en).masked,
    body_en: maskCnicPatterns(drafting.body_en).masked,
    subject_ur: maskCnicPatterns(drafting.subject_ur).masked,
    body_ur: maskCnicPatterns(drafting.body_ur).masked,
  };

  const elapsed = Date.now() - t0;
  const totalMs = (current.processing_ms || 0) + elapsed;
  const now = new Date().toISOString();

  return {
    ...current,
    reference_no: referenceNo,
    drafting: cleanDrafting,
    draft_en: `Subject: ${cleanDrafting.subject_en}\n\n${cleanDrafting.body_en}`,
    draft_ur: `عنوان: ${cleanDrafting.subject_ur}\n\n${cleanDrafting.body_ur}`,
    critic_verdict: usedBasicMode
      ? 'Prepared in basic mode (no AI). The Critic check was skipped, so please read carefully before approving.'
      : 'Bilingual complaint letters drafted. Waiting for Critic audit.',
    prepared_mode: usedBasicMode ? 'basic' : current.prepared_mode || 'ai',
    cached_hit: current.cached_hit || cachedHit,
    gemini_calls_used: (current.gemini_calls_used || 0) + geminiCallsIncrement,
    processing_ms: totalMs,
    prepared_seconds: Math.max(1, Math.round(totalMs / 1000)),
    timeline: [
      ...current.timeline,
      {
        ts: now,
        event: `Bilingual drafts generated (${referenceNo}${
          cachedHit ? ' · cached' : usedBasicMode ? ' · basic mode' : ''
        })`,
      },
    ],
    trace: upsertTraceStep(current.trace, 'Drafting', {
      agent: 'Drafting',
      status: 'done',
      flagged: false,
      error: undefined,
      message: `Drafting Agent: Urdu and English letters prepared (${referenceNo}${
        cachedHit ? ', cached' : usedBasicMode ? ', basic mode' : ''
      })`,
      data: {
        reference_no: cleanDrafting.reference_no,
        subject_en: cleanDrafting.subject_en,
        subject_ur: cleanDrafting.subject_ur,
        mode: usedBasicMode ? 'basic' : 'ai',
        cached: cachedHit,
      },
      ts: now,
    }),
  };
}

async function executeCriticStep(
  current: ComplaintRecord,
  _onProgress?: (updatedSnapshot: ComplaintRecord, message: string) => void,
): Promise<ComplaintRecord> {
  const t0 = Date.now();
  const departments = loadDepartments();
  const chosenDept =
    departments.find((d) => d.id === current.department_id) || null;
  const now = new Date().toISOString();

  const referenceNo =
    current.drafting?.reference_no || current.reference_no || current.id;
  let activeDraft: CriticDraft = {
    subject_en: current.drafting?.subject_en || `Civic Complaint — ${current.area}`,
    body_en: current.drafting?.body_en || current.draft_en,
    subject_ur: current.drafting?.subject_ur || `شہری شکایت — ${current.area}`,
    body_ur: current.drafting?.body_ur || current.draft_ur,
  };

  const cleanedBaseTrace = current.trace.filter(
    (step) =>
      step.agent !== 'Critic' &&
      step.agent !== 'Quality & Critic Agent' &&
      !step.agent.startsWith('Critic (Round'),
  );

  const buildBasicModeSkip = (): ComplaintRecord => {
    const elapsed = Date.now() - t0;
    const totalMs = (current.processing_ms || 0) + elapsed;
    const msg =
      'Prepared in basic mode (no AI). The Critic check was skipped, so please read carefully before approving.';
    return {
      ...current,
      prepared_mode: 'basic',
      critic_verdict: msg,
      critic: {
        verdict: 'pass',
        rounds: 0,
        remaining_issues: [],
      },
      processing_ms: totalMs,
      prepared_seconds: Math.max(1, Math.round(totalMs / 1000)),
      timeline: [
        ...current.timeline,
        { ts: now, event: 'Critic check skipped (basic mode)' },
      ],
      trace: [
        ...cleanedBaseTrace,
        {
          agent: 'Critic',
          status: 'skipped',
          flagged: true,
          error: undefined,
          message:
            'Critic Agent: skipped in basic mode — review draft carefully before approving',
          data: { skipped: true, mode: 'basic' },
          ts: now,
        },
      ],
    };
  };

  if (current.prepared_mode === 'basic' || getAiStatus().mode === 'basic') {
    return buildBasicModeSkip();
  }

  const transcriptOriginal =
    current.intake?.transcript_original || current.transcript;
  const transcriptEn =
    current.intake?.transcript_en || current.summary_en || current.transcript;
  const hasFollowupAnswers = Boolean(
    current.followup_answers &&
      Object.values(current.followup_answers).some((v) => v && v.trim()),
  );

  const cacheKey = buildComplaintCacheKey({
    text: transcriptOriginal,
    area: current.area,
    location: current.location,
    evidence: current.evidence || [],
  });
  const cache = loadPipelineCache();
  const cachedCritic =
    current.cached_hit && !hasFollowupAnswers && cache[cacheKey]?.critic
      ? cache[cacheKey].critic
      : undefined;

  let round1: CriticResponse;
  let cachedHit = false;
  let geminiCallsIncrement = 0;

  if (cachedCritic) {
    round1 = cachedCritic;
    cachedHit = true;
  } else {
    try {
      round1 = await runCriticAgent({
        round: 1,
        area: current.area,
        location: current.location,
        transcriptOriginal,
        transcriptEn,
        followupAnswers: current.followup_answers,
        triage: current.triage,
        evidenceAnalysis: current.evidence_analysis,
        routing: current.routing,
        department: chosenDept,
        draft: activeDraft,
      });
      geminiCallsIncrement = 1;
      if (!hasFollowupAnswers && cache[cacheKey]) {
        cache[cacheKey] = {
          ...cache[cacheKey],
          critic: round1,
          ts: new Date().toISOString(),
        };
        savePipelineCache(cache);
      }
    } catch (err) {
      if (isQuotaStatusOrMessage(err)) {
        return buildBasicModeSkip();
      }
      throw err;
    }
  }

  const criticTraces: ComplaintRecord['trace'] = [];
  const timelineEvents: ComplaintRecord['timeline'] = [...current.timeline];

  if (round1.verdict === 'pass') {
    const hasMinorNotes = round1.issues.length > 0;
    criticTraces.push({
      agent: 'Critic (Round 1)',
      status: hasMinorNotes ? 'warning' : 'done',
      flagged: hasMinorNotes,
      error: undefined,
      message: hasMinorNotes
        ? `Critic Agent: passed with ${round1.issues.length} minor note(s)`
        : `Critic Agent: passed all checks${cachedHit ? ' (cached)' : ''}`,
      data: {
        round: 1,
        verdict: round1.verdict,
        issues: round1.issues,
        cached: cachedHit,
      },
      ts: now,
    });
    timelineEvents.push({
      ts: now,
      event: 'Critic passed draft',
    });
  } else {
    // Maximum 1 revision round to conserve quota
    if (round1.corrected_draft) {
      activeDraft = round1.corrected_draft;
    }
    const issueCount = round1.issues.length;
    criticTraces.push({
      agent: 'Critic (Round 1)',
      status: 'warning',
      flagged: true,
      error: undefined,
      message: `Critic Agent: found ${issueCount} ${
        issueCount === 1 ? 'issue' : 'issues'
      }, draft revised (1 round max)`,
      data: {
        round: 1,
        verdict: round1.verdict,
        issues: round1.issues,
        cached: cachedHit,
      },
      ts: now,
    });
    timelineEvents.push({
      ts: now,
      event: `Critic found ${issueCount} ${
        issueCount === 1 ? 'issue' : 'issues'
      }, draft revised`,
    });
  }

  const elapsed = Date.now() - t0;
  const totalMs = (current.processing_ms || 0) + elapsed;

  const criticVerdictText =
    round1.verdict === 'pass'
      ? 'pass — Audited and approved by Critic.'
      : `revise — Critic found ${round1.issues.length} note(s) and applied a corrected draft.`;

  const maskedDraft: CriticDraft = {
    subject_en: maskCnicPatterns(activeDraft.subject_en).masked,
    body_en: maskCnicPatterns(activeDraft.body_en).masked,
    subject_ur: maskCnicPatterns(activeDraft.subject_ur).masked,
    body_ur: maskCnicPatterns(activeDraft.body_ur).masked,
  };

  return {
    ...current,
    drafting: {
      reference_no: referenceNo,
      subject_en: maskedDraft.subject_en,
      body_en: maskedDraft.body_en,
      subject_ur: maskedDraft.subject_ur,
      body_ur: maskedDraft.body_ur,
    },
    draft_en: `Subject: ${maskedDraft.subject_en}\n\n${maskedDraft.body_en}`,
    draft_ur: `عنوان: ${maskedDraft.subject_ur}\n\n${maskedDraft.body_ur}`,
    critic_verdict: criticVerdictText,
    critic: {
      verdict: round1.verdict,
      rounds: 1,
      remaining_issues: round1.issues,
    },
    cached_hit: current.cached_hit || cachedHit,
    gemini_calls_used: (current.gemini_calls_used || 0) + geminiCallsIncrement,
    processing_ms: totalMs,
    prepared_seconds: Math.max(1, Math.round(totalMs / 1000)),
    timeline: timelineEvents,
    trace: [...cleanedBaseTrace, ...criticTraces],
  };
}

type PipelineListener = (event: string, payload: unknown) => void;
const pipelineSubscribers = new Map<string, Set<PipelineListener>>();
const runningPipelines = new Set<string>();

function emitPipelineEvent(complaintId: string, event: string, payload: unknown): void {
  const subs = pipelineSubscribers.get(complaintId);
  if (!subs) return;
  for (const listener of subs) {
    try {
      listener(event, payload);
    } catch {
      // Ignore individual subscriber write errors
    }
  }
}

function resetStepForRetry(current: ComplaintRecord, retryAgent: string): ComplaintRecord {
  const normalized = retryAgent.startsWith('Critic') ? 'Critic' : retryAgent;
  if (normalized === 'Critic') {
    const baseTrace = current.trace.filter(
      (s) =>
        s.agent !== 'Critic' &&
        s.agent !== 'Quality & Critic Agent' &&
        !s.agent.startsWith('Critic (Round'),
    );
    return {
      ...current,
      trace: [
        ...baseTrace,
        {
          agent: 'Critic',
          status: 'pending',
          flagged: false,
          error: undefined,
          message: 'Critic Agent: retrying factual and tone audit…',
          data: null,
          ts: new Date().toISOString(),
        },
      ],
    };
  }

  return {
    ...current,
    trace: current.trace.map((step) =>
      step.agent === normalized
        ? {
            ...step,
            status: 'pending',
            flagged: false,
            error: undefined,
            message: `${normalized} Agent: retrying…`,
          }
        : step,
    ),
  };
}

async function runComplaintPipeline(complaintId: string): Promise<void> {
  if (runningPipelines.has(complaintId)) return;
  runningPipelines.add(complaintId);

  try {
    const records = ensureStore();
    let current = records.find((item) => item.id === complaintId);
    if (!current) return;

    const findStep = (name: string) => current!.trace.find((s) => s.agent === name);

    const markStepInProgress = (agent: string, message: string): ComplaintRecord => {
      const now = new Date().toISOString();
      const updatedTrace = upsertTraceStep(current!.trace, agent, {
        agent,
        status: 'in_progress',
        flagged: false,
        error: undefined,
        message,
        data: findStep(agent)?.data ?? null,
        ts: now,
      });
      return { ...current!, trace: updatedTrace };
    };

    const markStepError = (agent: string, errorMessage: string): ComplaintRecord => {
      const now = new Date().toISOString();
      const updatedTrace = upsertTraceStep(current!.trace, agent, {
        agent,
        status: 'error',
        flagged: false,
        error: errorMessage,
        message: `${agent} Agent failed: ${errorMessage}`,
        data: findStep(agent)?.data ?? null,
        ts: now,
      });
      const errored: ComplaintRecord = { ...current!, trace: updatedTrace };
      saveComplaintRecord(errored);
      return errored;
    };

    // Call A (or Basic/Cache): Understand = Triage + Evidence + Routing in one optimized step
    const triageStep = findStep('Triage');
    const routingStep = findStep('Routing');
    const evidenceStep = findStep('Evidence');
    const needsUnderstand =
      (triageStep && (triageStep.status === 'pending' || triageStep.status === 'error')) ||
      (routingStep && (routingStep.status === 'pending' || routingStep.status === 'error')) ||
      (evidenceStep && (evidenceStep.status === 'pending' || evidenceStep.status === 'error'));

    if (needsUnderstand) {
      const runningSnapshot = markStepInProgress(
        'Triage',
        'Understanding complaint, photo evidence, and department routing…',
      );
      emitPipelineEvent(complaintId, 'step_start', {
        agent: 'Triage',
        complaint: runningSnapshot,
      });
      try {
        current = await executeUnderstandStep(current);
        saveComplaintRecord(current);
        emitPipelineEvent(complaintId, 'step_done', {
          agent: 'Triage',
          complaint: current,
        });
        emitPipelineEvent(complaintId, 'step_done', {
          agent: 'Evidence',
          complaint: current,
        });
        emitPipelineEvent(complaintId, 'step_done', {
          agent: 'Routing',
          complaint: current,
        });
      } catch (err) {
        const formatted = formatAgentError(err, 'Complaint understanding failed.');
        const errored = markStepError('Triage', formatted.message);
        emitPipelineEvent(complaintId, 'step_error', {
          agent: 'Triage',
          error: formatted.message,
          complaint: errored,
        });
        return;
      }
    }

    // Pause if emergency safety acknowledgment or follow-up answers needed
    const needsSafetyAck = Boolean(
      (current.safety_flag || current.urgency === 4) && !current.safety_acknowledged,
    );
    const needsFollowup = Boolean(
      (current.missing_info?.length || 0) > 0 && !current.followup_resolved,
    );
    if (needsSafetyAck || needsFollowup) {
      emitPipelineEvent(complaintId, 'paused', {
        reason: needsSafetyAck ? 'safety' : 'followup',
        complaint: current,
      });
      return;
    }

    // Call B (or Basic/Cache): Drafting
    const draftingStep = findStep('Drafting');
    if (
      draftingStep &&
      (draftingStep.status === 'pending' || draftingStep.status === 'error')
    ) {
      const runningSnapshot = markStepInProgress(
        'Drafting',
        'Drafting Agent: writing formal Urdu and English letters…',
      );
      emitPipelineEvent(complaintId, 'step_start', {
        agent: 'Drafting',
        complaint: runningSnapshot,
      });
      try {
        current = await executeDraftingStep(current);
        saveComplaintRecord(current);
        emitPipelineEvent(complaintId, 'step_done', {
          agent: 'Drafting',
          complaint: current,
        });
      } catch (err) {
        const formatted = formatAgentError(err, 'Drafting processing failed.');
        const errored = markStepError('Drafting', formatted.message);
        emitPipelineEvent(complaintId, 'step_error', {
          agent: 'Drafting',
          error: formatted.message,
          complaint: errored,
        });
        return;
      }
    }

    // Call C (or Skipped in Basic / Cache): Critic (max 1 round)
    const hasCompletedCritic = current.trace.some(
      (s) =>
        (s.agent === 'Critic' || s.agent.startsWith('Critic (Round')) &&
        isCompletedTraceStatus(s.status),
    );
    const pendingOrErrorCritic = current.trace.find(
      (s) =>
        (s.agent === 'Critic' || s.agent.startsWith('Critic (Round')) &&
        (s.status === 'pending' || s.status === 'error'),
    );

    if (!hasCompletedCritic || pendingOrErrorCritic) {
      const criticStepName = pendingOrErrorCritic?.agent || 'Critic';
      const runningSnapshot = markStepInProgress(
        criticStepName,
        'Critic Agent: auditing factual claims, bilingual parity, and tone…',
      );
      emitPipelineEvent(complaintId, 'step_start', {
        agent: 'Critic',
        complaint: runningSnapshot,
      });
      try {
        current = await executeCriticStep(current);
        saveComplaintRecord(current);
        emitPipelineEvent(complaintId, 'step_done', {
          agent: 'Critic',
          complaint: current,
        });
      } catch (err) {
        const formatted = formatAgentError(err, 'Critic audit failed.');
        const errored = markStepError('Critic', formatted.message);
        emitPipelineEvent(complaintId, 'step_error', {
          agent: 'Critic',
          error: formatted.message,
          complaint: errored,
        });
        return;
      }
    }

    const finalSeconds = Math.max(
      1,
      current.prepared_seconds || Math.round((current.processing_ms || 1000) / 1000),
    );
    if (current.prepared_seconds !== finalSeconds) {
      current = { ...current, prepared_seconds: finalSeconds };
      saveComplaintRecord(current);
    }

    emitPipelineEvent(complaintId, 'complete', {
      complaint: current,
      prepared_seconds: finalSeconds,
    });
  } finally {
    runningPipelines.delete(complaintId);
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  ensureStore();

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      aiStatus: getAiStatus(),
    });
  });

  app.get('/api/ai-status', (_req, res) => {
    res.json(getAiStatus());
  });

  app.get('/api/departments', (_req, res) => {
    try {
      const departments = loadDepartments();
      res.json(departments);
    } catch {
      res.status(500).json({ error: 'Failed to load departments directory.' });
    }
  });

  app.get('/api/complaints', (_req, res) => {
    const records = ensureStore().sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    );
    res.json(records);
  });

  app.get('/api/complaints/:id', (req, res) => {
    const records = ensureStore();
    const found = records.find((item) => item.id === req.params.id);
    if (!found) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }
    res.json(found);
  });

  // Server-Sent Events (SSE) real-time pipeline stream
  app.get('/api/complaints/:id/stream', (req, res) => {
    const complaintId = req.params.id;
    const retryAgent =
      typeof req.query.retry === 'string' ? req.query.retry.trim() : '';

    const records = ensureStore();
    let current = records.find((item) => item.id === complaintId);
    if (!current) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }

    if (retryAgent && !runningPipelines.has(complaintId)) {
      current = saveComplaintRecord(resetStepForRetry(current, retryAgent));
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const writeSse = (event: string, payload: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    const listener: PipelineListener = (event, payload) => {
      writeSse(event, payload);
      if (event === 'complete' || event === 'paused' || event === 'step_error') {
        cleanup();
        if (!res.writableEnded) {
          res.end();
        }
      }
    };

    let subs = pipelineSubscribers.get(complaintId);
    if (!subs) {
      subs = new Set();
      pipelineSubscribers.set(complaintId, subs);
    }
    subs.add(listener);

    const cleanup = () => {
      const set = pipelineSubscribers.get(complaintId);
      if (set) {
        set.delete(listener);
        if (set.size === 0) {
          pipelineSubscribers.delete(complaintId);
        }
      }
    };

    req.on('close', cleanup);

    writeSse('init', { complaint: current });

    const triageDone = current.trace.some(
      (s) => s.agent === 'Triage' && isCompletedTraceStatus(s.status),
    );
    const needsSafetyAck = Boolean(
      triageDone &&
        (current.safety_flag || current.urgency === 4) &&
        !current.safety_acknowledged,
    );
    const needsFollowup = Boolean(
      triageDone &&
        (current.missing_info?.length || 0) > 0 &&
        !current.followup_resolved,
    );

    const hasPendingSteps = current.trace.some(
      (s) =>
        s.status === 'pending' ||
        s.status === 'in_progress' ||
        (retryAgent && s.status === 'error'),
    );

    if (runningPipelines.has(complaintId)) {
      return;
    }

    if (needsSafetyAck || needsFollowup) {
      writeSse('paused', {
        reason: needsSafetyAck ? 'safety' : 'followup',
        complaint: current,
      });
      cleanup();
      res.end();
      return;
    }

    if (!hasPendingSteps) {
      const hasErrored = current.trace.some((s) => s.status === 'error');
      if (hasErrored && !retryAgent) {
        const errStep = current.trace.find((s) => s.status === 'error');
        writeSse('step_error', {
          agent: errStep?.agent || 'Pipeline',
          error: errStep?.error || errStep?.message || 'Agent step failed.',
          complaint: current,
        });
      } else {
        writeSse('complete', {
          complaint: current,
          prepared_seconds: current.prepared_seconds || 1,
        });
      }
      cleanup();
      res.end();
      return;
    }

    void runComplaintPipeline(complaintId);
  });

  // Local zero-AI Intake endpoint (Web Speech API / typed text + optional confirmed location)
  app.post('/api/intake', (req, res) => {
    try {
      const body = req.body as {
        text?: string;
        photo?: EvidenceItem | null;
        area?: string;
        language?: LanguageOption;
        location?: Partial<ComplaintLocation> | null;
      };

      const rawText = typeof body.text === 'string' ? body.text.trim() : '';
      if (!rawText) {
        res.status(400).json({
          error: 'Please speak or type your complaint before submitting.',
        });
        return;
      }

      const t0 = Date.now();
      const area = body.area?.trim() || 'Gulberg III, Lahore';
      const masked = maskCnicPatterns(rawText);
      const langMap: Record<string, IntakeLanguageCode> = {
        Urdu: 'ur',
        Pashto: 'ps',
        English: 'en',
      };
      const chosenLang =
        body.language && langMap[body.language]
          ? langMap[body.language]
          : detectLanguageLocal(masked.masked);

      const intake: IntakeResult = {
        language: chosenLang,
        transcript_original: masked.masked,
        transcript_en: chosenLang === 'en' ? masked.masked : masked.masked,
        uncertain_words: [],
        audio_quality: 'clear',
      };

      const cleanLocation = sanitizeIncomingLocation(body.location);
      const evidence: EvidenceItem[] = body.photo ? [body.photo] : [];
      const intakeMs = Math.max(50, Date.now() - t0);
      const aiStatus = getAiStatus();

      const created = createComplaintFromIntake({
        intake,
        area,
        location: cleanLocation,
        evidence,
        intakeMs,
        preparedMode: aiStatus.mode,
      });

      if (masked.redactedCount > 0) {
        const privacyNow = new Date().toISOString();
        created.timeline.push({
          ts: privacyNow,
          event: `CNIC-like number pattern masked (${masked.redactedCount}) before saving`,
        });
        if (created.trace[0]?.data) {
          created.trace[0].data = {
            ...created.trace[0].data,
            transcript_original: intake.transcript_original,
            cnic_masked: true,
          };
        }
      }

      const records = ensureStore();
      records.unshift(created);
      saveStore(records);

      res.status(201).json({
        ok: true,
        unusable: false,
        intake,
        cnicMasked: masked.redactedCount > 0,
        aiStatus,
        complaint: created,
      });
    } catch (err) {
      console.error('Intake error:', err);
      const formatted = formatAgentError(
        err,
        'Intake processing failed. Please try again.',
      );
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Combined Understand step (Triage + Evidence + Routing)
  app.post('/api/complaints/:id/triage', async (req, res) => {
    try {
      const records = ensureStore();
      const current = records.find((item) => item.id === req.params.id);
      if (!current) {
        res.status(404).json({ error: 'Complaint not found.' });
        return;
      }

      const updated = saveComplaintRecord(await executeUnderstandStep(current));
      res.json(updated);
    } catch (err) {
      console.error('Triage Agent error:', err);
      const formatted = formatAgentError(err, 'Triage processing failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Follow-up answers / safety acknowledgment endpoint
  app.post('/api/complaints/:id/followup', (req, res) => {
    const records = ensureStore();
    const index = records.findIndex((item) => item.id === req.params.id);
    if (index === -1) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }

    const current = records[index];
    const body = req.body as {
      answers?: Record<string, string>;
      skipped?: boolean;
      acknowledgeSafety?: boolean;
    };
    const now = new Date().toISOString();

    const sanitizedIncomingAnswers = body.answers
      ? Object.fromEntries(
          Object.entries(body.answers).map(([k, v]) => [
            k,
            typeof v === 'string' ? maskCnicPatterns(v).masked : v,
          ]),
        )
      : undefined;

    const nextAnswers = sanitizedIncomingAnswers
      ? { ...(current.followup_answers || {}), ...sanitizedIncomingAnswers }
      : current.followup_answers;

    const answeredEntries = Object.entries(sanitizedIncomingAnswers || {}).filter(
      ([, v]) => typeof v === 'string' && v.trim().length > 0,
    );

    const nextTimeline = [...current.timeline];
    if (body.acknowledgeSafety) {
      nextTimeline.push({
        ts: now,
        event: 'Emergency safety notice acknowledged by citizen',
      });
    }
    if (answeredEntries.length > 0) {
      nextTimeline.push({
        ts: now,
        event: `Citizen added ${answeredEntries.length} follow-up detail(s)`,
      });
    } else if (body.skipped) {
      nextTimeline.push({
        ts: now,
        event: 'Follow-up questions skipped by citizen',
      });
    }

    const updated: ComplaintRecord = {
      ...current,
      followup_answers: nextAnswers,
      followup_resolved:
        body.skipped || answeredEntries.length > 0
          ? true
          : current.followup_resolved,
      safety_acknowledged: body.acknowledgeSafety
        ? true
        : current.safety_acknowledged,
      timeline: nextTimeline,
    };

    records[index] = updated;
    saveStore(records);
    res.json(updated);
  });

  // Support / add voice endpoint for nearby duplicates (zero AI)
  app.post('/api/complaints/:id/support', (req, res) => {
    const records = ensureStore();
    const index = records.findIndex((item) => item.id === req.params.id);
    if (index === -1) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }
    const current = records[index];
    const nextSupporters = (current.supporter_count || 1) + 1;
    const now = new Date().toISOString();
    const updated: ComplaintRecord = {
      ...current,
      supporter_count: nextSupporters,
      timeline: [
        ...current.timeline,
        {
          ts: now,
          event: `Neighbor added their voice (total supporters: ${nextSupporters})`,
        },
      ],
    };
    records[index] = updated;
    saveStore(records);
    res.json(updated);
  });

  // Evidence step (delegates to Understand)
  app.post('/api/complaints/:id/evidence', async (req, res) => {
    try {
      const records = ensureStore();
      const current = records.find((item) => item.id === req.params.id);
      if (!current) {
        res.status(404).json({ error: 'Complaint not found.' });
        return;
      }

      const updated = saveComplaintRecord(await executeUnderstandStep(current));
      res.json(updated);
    } catch (err) {
      console.error('Evidence Agent error:', err);
      const formatted = formatAgentError(err, 'Evidence analysis failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Routing step (delegates to Understand)
  app.post('/api/complaints/:id/routing', async (req, res) => {
    try {
      const records = ensureStore();
      const current = records.find((item) => item.id === req.params.id);
      if (!current) {
        res.status(404).json({ error: 'Complaint not found.' });
        return;
      }

      const updated = saveComplaintRecord(await executeUnderstandStep(current));
      res.json(updated);
    } catch (err) {
      console.error('Routing Agent error:', err);
      const formatted = formatAgentError(err, 'Routing processing failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Drafting Agent endpoint
  app.post('/api/complaints/:id/drafting', async (req, res) => {
    try {
      const records = ensureStore();
      const current = records.find((item) => item.id === req.params.id);
      if (!current) {
        res.status(404).json({ error: 'Complaint not found.' });
        return;
      }

      const updated = saveComplaintRecord(await executeDraftingStep(current));
      res.json(updated);
    } catch (err) {
      console.error('Drafting Agent error:', err);
      const formatted = formatAgentError(err, 'Drafting processing failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Critic Agent + 2-round revision loop endpoint
  app.post('/api/complaints/:id/critic', async (req, res) => {
    try {
      const records = ensureStore();
      const current = records.find((item) => item.id === req.params.id);
      if (!current) {
        res.status(404).json({ error: 'Complaint not found.' });
        return;
      }

      const updated = saveComplaintRecord(await executeCriticStep(current));
      res.json(updated);
    } catch (err) {
      console.error('Critic Agent error:', err);
      const formatted = formatAgentError(err, 'Critic audit failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.patch('/api/complaints/:id', (req, res) => {
    const records = ensureStore();
    const index = records.findIndex((item) => item.id === req.params.id);
    if (index === -1) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }

    const current = records[index];
    const patch = req.body as Partial<ComplaintRecord> & { eventNote?: string };
    const now = new Date().toISOString();

    const allowedStatuses: ComplaintStatus[] = [
      'draft',
      'approved',
      'sent_simulated',
      'escalated',
      'resolved',
    ];
    const nextStatus =
      patch.status && allowedStatuses.includes(patch.status)
        ? patch.status
        : current.status;

    const nextTimeline = [...current.timeline];
    if (patch.eventNote) {
      nextTimeline.push({ ts: now, event: patch.eventNote });
    } else if (patch.status && patch.status !== current.status) {
      nextTimeline.push({
        ts: now,
        event: `Status updated to ${patch.status.replace('_', ' ')}`,
      });
    } else if (
      typeof patch.draft_en === 'string' ||
      typeof patch.draft_ur === 'string' ||
      Boolean(patch.drafting)
    ) {
      nextTimeline.push({ ts: now, event: 'Complaint draft edited by citizen' });
    }

    const nextDrafting = patch.drafting
      ? {
          ...(current.drafting || {
            reference_no: current.reference_no || current.id,
            subject_en: '',
            body_en: '',
            subject_ur: '',
            body_ur: '',
          }),
          ...patch.drafting,
        }
      : current.drafting;

    if (nextDrafting) {
      nextDrafting.subject_en = maskCnicPatterns(nextDrafting.subject_en).masked;
      nextDrafting.body_en = maskCnicPatterns(nextDrafting.body_en).masked;
      nextDrafting.subject_ur = maskCnicPatterns(nextDrafting.subject_ur).masked;
      nextDrafting.body_ur = maskCnicPatterns(nextDrafting.body_ur).masked;
    }

    const nextDraftEn = maskCnicPatterns(
      typeof patch.draft_en === 'string'
        ? patch.draft_en
        : patch.drafting
          ? `Subject: ${nextDrafting?.subject_en || ''}\n\n${nextDrafting?.body_en || ''}`
          : current.draft_en,
    ).masked;

    const nextDraftUr = maskCnicPatterns(
      typeof patch.draft_ur === 'string'
        ? patch.draft_ur
        : patch.drafting
          ? `عنوان: ${nextDrafting?.subject_ur || ''}\n\n${nextDrafting?.body_ur || ''}`
          : current.draft_ur,
    ).masked;

    const updated: ComplaintRecord = {
      ...current,
      drafting: nextDrafting,
      draft_en: nextDraftEn,
      draft_ur: nextDraftUr,
      summary_en:
        typeof patch.summary_en === 'string'
          ? maskCnicPatterns(patch.summary_en).masked
          : current.summary_en,
      summary_ur:
        typeof patch.summary_ur === 'string'
          ? maskCnicPatterns(patch.summary_ur).masked
          : current.summary_ur,
      area: typeof patch.area === 'string' ? patch.area : current.area,
      department_id:
        patch.department_id !== undefined
          ? patch.department_id
          : current.department_id,
      urgency: patch.urgency || current.urgency,
      status: nextStatus,
      timeline: nextTimeline,
    };

    records[index] = updated;
    saveStore(records);
    res.json(updated);
  });

  app.delete('/api/complaints/:id', (req, res) => {
    const records = ensureStore();
    const index = records.findIndex((item) => item.id === req.params.id);
    if (index === -1) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }
    const [removed] = records.splice(index, 1);
    saveStore(records);
    res.json({ ok: true, id: removed.id });
  });

  // Follow-up Agent: Simulate time passing (+3, +7, +14 days)
  app.post('/api/complaints/:id/time-advance', async (req, res) => {
    try {
      const records = ensureStore();
      const index = records.findIndex((item) => item.id === req.params.id);
      if (index === -1) {
        res.status(404).json({ error: 'Complaint not found.' });
        return;
      }

      const current = records[index];
      if (current.status === 'resolved') {
        res.status(400).json({ error: 'Resolved complaints do not require follow-up.' });
        return;
      }

      const body = req.body as { advanceDays?: number };
      const advanceDays = Number(body.advanceDays);
      if (!Number.isFinite(advanceDays) || advanceDays <= 0) {
        res.status(400).json({ error: 'Please choose +3, +7, or +14 days.' });
        return;
      }

      const newDaysElapsed = (current.simulated_days_elapsed || 0) + Math.round(advanceDays);
      const departments = loadDepartments();
      const chosenDept =
        departments.find((d) => d.id === current.department_id) || null;

      const result = await runFollowupAgent({
        complaint: current,
        department: chosenDept,
        daysElapsed: newDaysElapsed,
      });

      const now = new Date().toISOString();
      const nextStatus: ComplaintStatus =
        result.action === 'escalate' ? 'escalated' : current.status;

      const actionEvent =
        result.action === 'wait'
          ? `Simulated +${advanceDays}d (Day ${newDaysElapsed}): Follow-up Agent recommended waiting (${result.reason}) — check in after ${result.next_check_in_days}d`
          : result.action === 'reminder'
            ? `Simulated +${advanceDays}d (Day ${newDaysElapsed}): Follow-up Agent drafted a polite reminder (awaiting user approval)`
            : `Simulated +${advanceDays}d (Day ${newDaysElapsed}): Follow-up Agent recommended escalating to ${
                chosenDept?.escalation_level_2 || 'Level 2 Authority'
              } (awaiting user approval)`;

      const traceMsg =
        result.action === 'wait'
          ? `Follow-up Agent (Day ${newDaysElapsed}): wait — ${result.reason}`
          : result.action === 'reminder'
            ? `Follow-up Agent (Day ${newDaysElapsed}): polite reminder drafted (pending approval)`
            : `Follow-up Agent (Day ${newDaysElapsed}): escalation drafted for ${
                chosenDept?.escalation_level_2 || 'Level 2 Authority'
              } (pending approval)`;

      const updated: ComplaintRecord = {
        ...current,
        status: nextStatus,
        simulated_days_elapsed: newDaysElapsed,
        followup_recommendation: {
          ...result,
          days_elapsed: newDaysElapsed,
          approved: false,
          ts: now,
        },
        timeline: [...current.timeline, { ts: now, event: actionEvent }],
        trace: upsertTraceStep(current.trace, 'Follow-up', {
          agent: 'Follow-up',
          status: result.action === 'wait' ? 'done' : 'warning',
          flagged: result.action !== 'wait',
          message: traceMsg,
          data: { days_elapsed: newDaysElapsed, ...result },
          ts: now,
        }),
      };

      records[index] = updated;
      saveStore(records);
      res.json(updated);
    } catch (err) {
      console.error('Follow-up Agent error:', err);
      const formatted = formatAgentError(err, 'Follow-up Agent failed.');
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Explicit user approval before any follow-up reminder/escalation is marked ready to send
  app.post('/api/complaints/:id/followup-approve', (req, res) => {
    const records = ensureStore();
    const index = records.findIndex((item) => item.id === req.params.id);
    if (index === -1) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }

    const current = records[index];
    if (!current.followup_recommendation) {
      res.status(400).json({ error: 'No follow-up draft waiting for approval.' });
      return;
    }

    const departments = loadDepartments();
    const chosenDept =
      departments.find((d) => d.id === current.department_id) || null;
    const rec = current.followup_recommendation;
    const now = new Date().toISOString();

    const eventText =
      rec.action === 'escalate'
        ? `User approved Level 2 escalation to ${
            chosenDept?.escalation_level_2 || 'Level 2 Authority'
          } (Day ${rec.days_elapsed}) — simulated handoff ready`
        : `User approved polite reminder draft (Day ${rec.days_elapsed}) — simulated handoff ready`;

    const updated: ComplaintRecord = {
      ...current,
      status: rec.action === 'escalate' ? 'escalated' : current.status,
      followup_recommendation: {
        ...rec,
        approved: true,
      },
      timeline: [...current.timeline, { ts: now, event: eventText }],
    };

    records[index] = updated;
    saveStore(records);
    res.json(updated);
  });

  // Load 40 realistic demo complaints across 8 neighborhoods (including 9 water complaints in Satellite Town within 10 days)
  app.post('/api/insights/demo-data', (req, res) => {
    const body = (req.body || {}) as { centerLat?: number; centerLng?: number };
    const existing = ensureStore().filter((item) => !item.demo);
    const demoRecords = buildDemo40Complaints(
      new Date(),
      body.centerLat,
      body.centerLng,
    );
    const combined = [...demoRecords, ...existing].sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    );
    saveStore(combined);
    res.json({
      inserted: demoRecords.length,
      complaints: combined,
    });
  });

  // Clear demo-flagged complaints while preserving real user records
  app.delete('/api/insights/demo-data', (_req, res) => {
    const remaining = ensureStore()
      .filter((item) => !item.demo)
      .sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );
    saveStore(remaining);
    res.json({ complaints: remaining });
  });

  // Insights Agent briefing endpoint
  app.post('/api/insights/briefing', async (_req, res) => {
    try {
      const records = ensureStore();
      if (records.length === 0) {
        res.status(400).json({ error: 'No complaints available to analyze.' });
        return;
      }
      const briefing = await runInsightsAgent(records);
      res.json(briefing);
    } catch (err) {
      console.error('Insights Agent error:', err);
      const formatted = formatAgentError(
        err,
        'Insights Agent failed to generate briefing.',
      );
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Awaaz server running on http://localhost:${PORT}`);
  });
}

startServer();
