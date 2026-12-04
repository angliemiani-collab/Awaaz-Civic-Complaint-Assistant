import { useEffect, useRef, useState } from 'react';
import { buildGoogleMapsLink, haversineMeters, roundCoord5 } from '../lib/location.ts';
import type { ComplaintRecord, TriageCategory } from '../types/complaint.ts';

interface LeafletMapInstance {
  setView: (coords: [number, number], zoom?: number) => LeafletMapInstance;
  on: (event: string, handler: (e: { latlng: { lat: number; lng: number } }) => void) => void;
  fitBounds: (bounds: [[number, number], [number, number]], opts?: { padding?: [number, number]; maxZoom?: number }) => void;
  invalidateSize: () => void;
  remove: () => void;
}

interface LeafletLayer {
  addTo: (map: LeafletMapInstance | LeafletLayerGroup) => LeafletLayer;
  setLatLng?: (coords: [number, number]) => void;
  setRadius?: (radius: number) => void;
  on?: (event: string, handler: () => void) => void;
  getLatLng?: () => { lat: number; lng: number };
  bindPopup?: (html: string) => LeafletLayer;
}

interface LeafletLayerGroup {
  addTo: (map: LeafletMapInstance) => LeafletLayerGroup;
  clearLayers: () => void;
}

interface LeafletGlobal {
  map: (el: HTMLElement, opts?: Record<string, unknown>) => LeafletMapInstance;
  tileLayer: (url: string, opts?: Record<string, unknown>) => LeafletLayer;
  marker: (coords: [number, number], opts?: Record<string, unknown>) => LeafletLayer;
  circle: (coords: [number, number], opts?: Record<string, unknown>) => LeafletLayer;
  circleMarker: (coords: [number, number], opts?: Record<string, unknown>) => LeafletLayer;
  layerGroup: () => LeafletLayerGroup;
}

function getLeaflet(): LeafletGlobal | null {
  const win = window as unknown as { L?: LeafletGlobal };
  return win.L || null;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const CATEGORY_COLORS: Record<TriageCategory, string> = {
  water_supply: '#0D6E43',
  sewage_drainage: '#1D4ED8',
  electricity: '#D97706',
  waste_sanitation: '#7C3AED',
  roads_streets: '#475569',
  traffic_safety: '#DC2626',
  public_safety: '#991B1B',
  other: '#0F766E',
};

const CATEGORY_LABELS: Record<TriageCategory, { en: string; ur: string }> = {
  water_supply: { en: 'Water Supply', ur: 'پانی کی فراہمی' },
  sewage_drainage: { en: 'Sewage & Drainage', ur: 'سیوریج اور نکاسی' },
  electricity: { en: 'Electricity', ur: 'بجلی' },
  roads_streets: { en: 'Roads & Streets', ur: 'سڑکیں اور گلیاں' },
  waste_sanitation: { en: 'Waste & Sanitation', ur: 'کوڑا اور صفائی' },
  traffic_safety: { en: 'Traffic Safety', ur: 'ٹریفک تحفظ' },
  public_safety: { en: 'Public Safety', ur: 'عوامی تحفظ' },
  other: { en: 'Other Civic Issue', ur: 'دیگر شہری مسئلہ' },
};

interface LocationPickerMapProps {
  lat: number;
  lng: number;
  accuracy?: number;
  onChange: (lat: number, lng: number) => void;
  className?: string;
}

export function LocationPickerMap({
  lat,
  lng,
  accuracy,
  onChange,
  className = '',
}: LocationPickerMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMapInstance | null>(null);
  const markerRef = useRef<LeafletLayer | null>(null);
  const circleRef = useRef<LeafletLayer | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const [leafletMissing, setLeafletMissing] = useState(false);

  useEffect(() => {
    const L = getLeaflet();
    const container = containerRef.current;
    if (!L || !container) {
      if (!L) setLeafletMissing(true);
      return;
    }

    const map = L.map(container, {
      center: [lat, lng],
      zoom: 16,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const accuracyCircle = L.circle([lat, lng], {
      radius: Math.min(Math.max(accuracy || 35, 15), 600),
      color: '#0D6E43',
      fillColor: '#0D6E43',
      fillOpacity: 0.12,
      weight: 1.5,
    }).addTo(map);

    const marker = L.marker([lat, lng], { draggable: true }).addTo(map);
    marker.on?.('dragend', () => {
      const pos = marker.getLatLng?.();
      if (pos) {
        onChangeRef.current(roundCoord5(pos.lat), roundCoord5(pos.lng));
      }
    });

    map.on('click', (evt) => {
      const nextLat = roundCoord5(evt.latlng.lat);
      const nextLng = roundCoord5(evt.latlng.lng);
      onChangeRef.current(nextLat, nextLng);
    });

    mapRef.current = map;
    markerRef.current = marker;
    circleRef.current = accuracyCircle;

    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 150);

    return () => {
      window.clearTimeout(timer);
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      circleRef.current = null;
    };
    // Initialize map once on mount; prop coordinate updates handled below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    const circle = circleRef.current;
    if (!map || !marker) return;

    marker.setLatLng?.([lat, lng]);
    circle?.setLatLng?.([lat, lng]);
    if (accuracy && circle?.setRadius) {
      circle.setRadius(Math.min(Math.max(accuracy, 15), 600));
    }
    map.setView([lat, lng]);
  }, [lat, lng, accuracy]);

  if (leafletMissing) {
    return (
      <div
        className={`rounded-xl border border-[#C6D5CC] bg-[#F7FAF8] p-4 text-xs sm:text-sm text-[#1F2F25] space-y-2 ${className}`}
      >
        <p className="font-semibold text-[#0D6E43]">
          Map preview unavailable offline ({roundCoord5(lat)}, {roundCoord5(lng)})
        </p>
        <p className="text-xs text-[#4A5D50]">
          Coordinates are saved accurately and can still be confirmed below.
        </p>
        <a
          href={buildGoogleMapsLink(lat, lng)}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block text-xs font-semibold text-[#0D6E43] underline"
        >
          Open in Google Maps
        </a>
      </div>
    );
  }

  return (
    <div dir="ltr" className={`relative w-full overflow-hidden rounded-xl border border-[#C6D5CC] ${className}`}>
      <div ref={containerRef} className="w-full h-56 sm:h-64 bg-[#EEF5F0]" />
    </div>
  );
}

interface HotspotInsightsMapProps {
  complaints: ComplaintRecord[];
  lang: 'en' | 'ur';
}

export function HotspotInsightsMap({
  complaints,
  lang,
}: HotspotInsightsMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<LeafletMapInstance | null>(null);
  const layerGroupRef = useRef<LeafletLayerGroup | null>(null);
  const [leafletMissing, setLeafletMissing] = useState(false);

  const geoComplaints = complaints.filter(
    (c) =>
      c.location &&
      Number.isFinite(c.location.lat) &&
      Number.isFinite(c.location.lng),
  );

  useEffect(() => {
    const L = getLeaflet();
    const container = containerRef.current;
    if (!L || !container) {
      if (!L) setLeafletMissing(true);
      return;
    }

    const map = L.map(container, {
      center: [31.5, 71.5],
      zoom: 6,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 150);

    return () => {
      window.clearTimeout(timer);
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const L = getLeaflet();
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!L || !map || !group) return;

    group.clearLayers();
    if (geoComplaints.length === 0) return;

    const boundsCoords: Array<[number, number]> = [];

    geoComplaints.forEach((item) => {
      const loc = item.location!;
      const nearbyCount = geoComplaints.filter((other) => {
        if (!other.location) return false;
        return (
          other.category === item.category &&
          haversineMeters(loc.lat, loc.lng, other.location.lat, other.location.lng) <= 500
        );
      }).length;

      const supporters = item.supporter_count || 1;
      const radius = Math.min(18, 6 + nearbyCount + Math.min(4, supporters - 1));
      const color = (CATEGORY_COLORS as Record<string, string>)[item.category] || '#0D6E43';
      const catLabel =
        (CATEGORY_LABELS as Record<string, { en: string; ur: string }>)[item.category]?.[lang] ||
        item.category.replace(/_/g, ' ');
      const statusLabel = item.status.replace(/_/g, ' ');

      // Privacy-safe popup: ONLY category, urgency, status, supporter_count (zero personal data)
      const popupHtml = `
        <div style="font-family: system-ui, sans-serif; min-width: 150px; font-size: 12px; line-height: 1.45;">
          <div style="font-weight: 700; color: ${color}; margin-bottom: 4px;">${escapeHtml(catLabel)}</div>
          <div><strong>${lang === 'ur' ? 'فوری نوعیت' : 'Urgency'}:</strong> ${item.urgency} / 4</div>
          <div><strong>${lang === 'ur' ? 'حالت' : 'Status'}:</strong> ${escapeHtml(statusLabel)}</div>
          <div><strong>${lang === 'ur' ? 'حمایتی' : 'Supporters'}:</strong> ${supporters}</div>
        </div>
      `;

      const marker = L.circleMarker([loc.lat, loc.lng], {
        radius,
        color,
        fillColor: color,
        fillOpacity: 0.65,
        weight: 2,
      });
      marker.bindPopup?.(popupHtml);
      marker.addTo(group);
      boundsCoords.push([loc.lat, loc.lng]);
    });

    if (boundsCoords.length === 1) {
      map.setView(boundsCoords[0], 14);
    } else if (boundsCoords.length > 1) {
      let minLat = boundsCoords[0][0];
      let maxLat = boundsCoords[0][0];
      let minLng = boundsCoords[0][1];
      let maxLng = boundsCoords[0][1];
      for (const [lt, lg] of boundsCoords) {
        if (lt < minLat) minLat = lt;
        if (lt > maxLat) maxLat = lt;
        if (lg < minLng) minLng = lg;
        if (lg > maxLng) maxLng = lg;
      }
      map.fitBounds(
        [
          [minLat, minLng],
          [maxLat, maxLng],
        ],
        { padding: [28, 28], maxZoom: 14 },
      );
    }
  }, [geoComplaints, lang]);

  return (
    <div className="space-y-2.5">
      {leafletMissing ? (
        <div className="rounded-xl border border-[#DCE6DF] bg-[#F7FAF8] p-4 text-xs sm:text-sm text-[#4A5D50]">
          {lang === 'ur'
            ? 'انٹرنیٹ یا نقشے کی لائبریری دستیاب نہ ہونے کی وجہ سے نقشہ فی الحال نہیں کھل سکا۔ نیچے اعداد و شمار اور ہاٹ اسپاٹ کارڈز بدستور دستیاب ہیں۔'
            : 'Map tiles could not load right now. All cluster counts and hotspot summaries below remain available.'}
        </div>
      ) : geoComplaints.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#C6D5CC] bg-[#F7FAF8] p-6 text-center text-xs sm:text-sm text-[#4A5D50]">
          {lang === 'ur'
            ? 'نقشے پر مقامات دیکھنے کے لیے لائیو لوکیشن کے ساتھ شکایت شامل کریں یا ڈیمو ڈیٹا لوڈ کریں۔'
            : 'Attach a live location to a complaint or load demo data to view civic hotspots on the map.'}
        </div>
      ) : (
        <div dir="ltr" className="relative w-full overflow-hidden rounded-xl border border-[#C6D5CC]">
          <div ref={containerRef} className="w-full h-72 sm:h-80 bg-[#EEF5F0]" />
        </div>
      )}

      {/* Category color legend */}
      <div className="flex flex-wrap gap-2 text-[11px] sm:text-xs text-[#4A5D50]">
        {(
          [
            'water_supply',
            'sewage_drainage',
            'electricity',
            'waste_sanitation',
            'roads_streets',
            'traffic_safety',
            'public_safety',
          ] as TriageCategory[]
        ).map((cat) => (
          <span
            key={cat}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#E3ECE6] bg-[#F9FBFA] px-2 py-1"
          >
            <span
              className="inline-block h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: CATEGORY_COLORS[cat] }}
            />
            <span>{CATEGORY_LABELS[cat][lang]}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
