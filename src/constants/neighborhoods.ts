export interface NeighborhoodOption {
  id: string;
  label: string;
  city: string;
  urduLabel: string;
}

export const DEMO_NEIGHBORHOODS: NeighborhoodOption[] = [
  {
    id: 'gulberg_3_lhr',
    label: 'Gulberg III, Lahore',
    city: 'Lahore',
    urduLabel: 'گلبرگ سوم، لاہور',
  },
  {
    id: 'dha_6_khi',
    label: 'DHA Phase 6, Karachi',
    city: 'Karachi',
    urduLabel: 'ڈی ایچ اے فیز 6، کراچی',
  },
  {
    id: 'f10_isb',
    label: 'F-10 Markaz, Islamabad',
    city: 'Islamabad',
    urduLabel: 'ایف ٹین مرکز، اسلام آباد',
  },
  {
    id: 'satellite_rwp',
    label: 'Satellite Town, Rawalpindi',
    city: 'Rawalpindi',
    urduLabel: 'سیٹلائٹ ٹاؤن، راولپنڈی',
  },
  {
    id: 'saddar_psw',
    label: 'Saddar, Peshawar',
    city: 'Peshawar',
    urduLabel: 'صدر، پشاور',
  },
  {
    id: 'model_town_mux',
    label: 'Model Town, Multan',
    city: 'Multan',
    urduLabel: 'ماڈل ٹاؤن، ملتان',
  },
  {
    id: 'latifabad_7_hyd',
    label: 'Latifabad Unit 7, Hyderabad',
    city: 'Hyderabad',
    urduLabel: 'لطیف آباد یونٹ 7، حیدرآباد',
  },
  {
    id: 'jinnah_town_qta',
    label: 'Jinnah Town, Quetta',
    city: 'Quetta',
    urduLabel: 'جناح ٹاؤن، کوئٹہ',
  },
];

export const LANGUAGE_OPTIONS = ['Auto', 'Urdu', 'Pashto', 'English'] as const;
