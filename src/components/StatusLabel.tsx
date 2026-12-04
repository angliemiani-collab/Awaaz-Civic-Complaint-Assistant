import {
  AlertTriangle,
  CheckCircle2,
  FileEdit,
  Send,
  ShieldCheck,
} from 'lucide-react';
import type {
  ComplaintStatus,
  UiLanguage,
  UrgencyLevel,
} from '../types/complaint.ts';
import { useUiLanguage } from '../lib/i18n.tsx';

const STATUS_META: Record<
  ComplaintStatus,
  { labelEn: string; labelUr: string; colorClass: string; Icon: typeof FileEdit }
> = {
  draft: {
    labelEn: 'Draft',
    labelUr: 'مسودہ',
    colorClass: 'text-[#526559] bg-[#F1F5F2] border-[#D6E2DA]',
    Icon: FileEdit,
  },
  approved: {
    labelEn: 'Approved',
    labelUr: 'منظور شدہ',
    colorClass: 'text-[#0B5D38] bg-[#E8F5EE] border-[#BBE0CB]',
    Icon: CheckCircle2,
  },
  sent_simulated: {
    labelEn: 'Sent (Simulated)',
    labelUr: 'بھیجا گیا (سمولیٹڈ)',
    colorClass: 'text-[#0F5C6E] bg-[#E8F4F7] border-[#BDDCE4]',
    Icon: Send,
  },
  escalated: {
    labelEn: 'Escalated',
    labelUr: 'اعلیٰ سطح پر بھیجا گیا',
    colorClass: 'text-[#8F430C] bg-[#FDF3EA] border-[#F0CFAF]',
    Icon: AlertTriangle,
  },
  resolved: {
    labelEn: 'Resolved',
    labelUr: 'حل شدہ',
    colorClass: 'text-[#084D2E] bg-[#DFF2E7] border-[#9CD5B5]',
    Icon: ShieldCheck,
  },
};

export function StatusLabel({ status }: { status: ComplaintStatus }) {
  const { isUrdu } = useUiLanguage();
  const meta = STATUS_META[status] || STATUS_META.draft;
  const Icon = meta.Icon;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold whitespace-nowrap shrink-0 ${
        isUrdu ? 'font-urdu-ui' : ''
      } ${meta.colorClass}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{isUrdu ? meta.labelUr : meta.labelEn}</span>
    </span>
  );
}

const URGENCY_LABEL: Record<
  string,
  { labelEn: string; labelUr: string; className: string }
> = {
  '1': {
    labelEn: 'Urgency 1 · Routine',
    labelUr: 'اہمیت 1 · معمول',
    className: 'text-[#4F6356]',
  },
  '2': {
    labelEn: 'Urgency 2 · Moderate',
    labelUr: 'اہمیت 2 · درمیانی',
    className: 'text-[#2D5A40]',
  },
  '3': {
    labelEn: 'Urgency 3 · High',
    labelUr: 'اہمیت 3 · زیادہ',
    className: 'text-[#964B00]',
  },
  '4': {
    labelEn: 'Urgency 4 · Immediate Danger',
    labelUr: 'اہمیت 4 · فوری خطرہ',
    className: 'text-[#9E1C1C]',
  },
  low: {
    labelEn: 'Low Priority',
    labelUr: 'کم ترجیح',
    className: 'text-[#4F6356]',
  },
  medium: {
    labelEn: 'Medium Priority',
    labelUr: 'درمیانی ترجیح',
    className: 'text-[#2D5A40]',
  },
  high: {
    labelEn: 'High Priority',
    labelUr: 'زیادہ ترجیح',
    className: 'text-[#964B00]',
  },
  critical: {
    labelEn: 'Critical Urgency',
    labelUr: 'انتہائی ہنگامی',
    className: 'text-[#9E1C1C]',
  },
};

export function UrgencyText({ urgency }: { urgency: UrgencyLevel }) {
  const { isUrdu } = useUiLanguage();
  const meta = URGENCY_LABEL[String(urgency)] || URGENCY_LABEL['2'];
  return (
    <span
      className={`text-xs font-semibold whitespace-nowrap ${
        isUrdu ? 'font-urdu-ui' : ''
      } ${meta.className}`}
    >
      {isUrdu ? meta.labelUr : meta.labelEn}
    </span>
  );
}

const CATEGORY_LABELS: Record<string, { en: string; ur: string }> = {
  water_supply: { en: 'Water Supply', ur: 'پانی کی فراہمی' },
  sewage_drainage: { en: 'Sewage & Drainage', ur: 'سیوریج اور نکاسی آب' },
  electricity: { en: 'Electricity', ur: 'بجلی' },
  roads_streets: { en: 'Roads & Streets', ur: 'سڑکیں اور گلیاں' },
  waste_sanitation: { en: 'Waste & Sanitation', ur: 'کوڑا اور صفائی' },
  traffic_safety: { en: 'Traffic Safety', ur: 'ٹریفک تحفظ' },
  public_safety: { en: 'Public Safety', ur: 'عوامی تحفظ' },
  other: { en: 'Other Civic Issue', ur: 'دیگر شہری مسئلہ' },
};

export function formatCategoryLabel(
  category: string,
  lang: UiLanguage = 'en',
): string {
  const entry = CATEGORY_LABELS[category];
  if (!entry) return category;
  return lang === 'ur' ? entry.ur : entry.en;
}
