import type { TriageCategory } from '../types/complaint.ts';

export function roundCoord5(value: number): number {
  return Number(value.toFixed(5));
}

export function buildGoogleMapsLink(lat: number, lng: number): string {
  const rLat = roundCoord5(lat);
  const rLng = roundCoord5(lng);
  return `https://www.google.com/maps?q=${rLat},${rLng}`;
}

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

let lastNominatimCallMs = 0;

export async function reverseGeocodeNominatim(
  lat: number,
  lng: number,
): Promise<{ address: string; ok: boolean }> {
  const now = Date.now();
  const waitMs = Math.max(0, 1100 - (now - lastNominatimCallMs));
  if (waitMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
  lastNominatimCallMs = Date.now();

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 5000);

  try {
    const rLat = roundCoord5(lat);
    const rLng = roundCoord5(lng);
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      String(rLat),
    )}&lon=${encodeURIComponent(String(rLng))}&zoom=17&addressdetails=1`;

    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      return { address: 'Location selected on map', ok: false };
    }
    const data = (await res.json()) as {
      display_name?: string;
      address?: Record<string, string>;
    };
    const addr = data.address;
    if (addr) {
      const parts = [
        addr.road || addr.pedestrian || addr.residential,
        addr.neighbourhood || addr.suburb || addr.quarter,
        addr.city || addr.town || addr.county,
      ].filter((p): p is string => Boolean(p && p.trim()));
      if (parts.length > 0) {
        return { address: parts.join(', '), ok: true };
      }
    }
    if (typeof data.display_name === 'string' && data.display_name.trim()) {
      const short = data.display_name.split(',').slice(0, 3).join(',').trim();
      return { address: short || 'Location selected on map', ok: true };
    }
    return { address: 'Location selected on map', ok: false };
  } catch {
    return { address: 'Location selected on map', ok: false };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export function inferCategoryFromText(text: string): TriageCategory {
  const rules: Array<{ cat: TriageCategory; patterns: RegExp[] }> = [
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
  for (const rule of rules) {
    if (rule.patterns.some((rx) => rx.test(text))) {
      return rule.cat;
    }
  }
  return 'other';
}
