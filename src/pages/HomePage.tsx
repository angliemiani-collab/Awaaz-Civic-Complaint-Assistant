import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent, RefObject } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Camera,
  CheckCircle2,
  Loader2,
  Lock,
  MapPin,
  Mic,
  Navigation,
  Square,
  Trash2,
  Users,
} from 'lucide-react';
import {
  DEMO_NEIGHBORHOODS,
  LANGUAGE_OPTIONS,
} from '../constants/neighborhoods.ts';
import type {
  AiStatusInfo,
  ComplaintLocation,
  ComplaintRecord,
  EvidenceItem,
  LanguageOption,
} from '../types/complaint.ts';
import { useUiLanguage } from '../lib/i18n.tsx';
import { resizeAndCompressPhoto } from '../lib/image.ts';
import {
  buildGoogleMapsLink,
  haversineMeters,
  inferCategoryFromText,
  reverseGeocodeNominatim,
  roundCoord5,
} from '../lib/location.ts';
import { LocationPickerMap } from '../components/LeafletMap.tsx';
import { supportComplaint } from '../lib/api.ts';

interface HomePageProps {
  inputFocusRef: RefObject<HTMLTextAreaElement | null>;
  onSubmitIntake: (payload: {
    text: string;
    photo: EvidenceItem | null;
    area: string;
    language: LanguageOption;
    location?: ComplaintLocation | null;
  }) => Promise<{ unusable: boolean; message?: string }>;
  isSubmitting: boolean;
  aiStatus: AiStatusInfo | null;
  complaints: ComplaintRecord[];
  onSupportedComplaint: (updated: ComplaintRecord) => void;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function getSpeechLang(option: LanguageOption, useUsFallback = false): string {
  if (option === 'English') return useUsFallback ? 'en-US' : 'en-PK';
  if (option === 'Pashto') return 'ps-AF';
  return 'ur-PK'; // Urdu and Auto start with ur-PK
}

function hasRtlScript(text: string): boolean {
  return /[\u0600-\u06FF]/.test(text);
}

function hasCnicLikePattern(text: string): boolean {
  return /\b\d{5}[-\s.]\d{7}[-\s.]\d\b|(?<!\d)\d{13}(?!\d)/.test(text);
}

function formatTimer(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function matchNeighborhoodLabel(latitude: number, longitude: number): string {
  let matched = DEMO_NEIGHBORHOODS[0].label;
  if (latitude < 26) {
    matched =
      longitude < 68
        ? 'DHA Phase 6, Karachi'
        : 'Latifabad Unit 7, Hyderabad';
  } else if (latitude > 33 && longitude > 72.5) {
    matched = latitude < 33.66 ? 'Satellite Town, Rawalpindi' : 'F-10 Markaz, Islamabad';
  } else if (latitude > 33.5 && longitude <= 72.5) {
    matched = 'Saddar, Peshawar';
  } else if (latitude >= 29 && latitude < 31 && longitude < 72) {
    matched = 'Model Town, Multan';
  } else if (longitude < 68) {
    matched = 'Jinnah Town, Quetta';
  }
  return matched;
}

const SAMPLE_PROMPTS: Record<LanguageOption, string> = {
  Auto: 'گلی نمبر 5 میں پچھلے دو دن سے گندا پانی کھڑا ہے اور اسٹریٹ لائٹ بھی بند ہے۔',
  Urdu: 'ہمارے محلے میں پچھلے چار دن سے پینے کا پانی نہیں آ رہا اور مین پائپ لائن لیک ہو رہی ہے۔',
  Pashto: 'زموږ په کوڅه کې د برېښنا ټرانسفارمر خراب شوی دی او له سهاره برېښنا نشته.',
  English:
    'Streetlights along the main market road have been out for five nights and there is an uncovered manhole near the bus stop.',
};

const LANGUAGE_LABELS: Record<LanguageOption, { en: string; ur: string }> = {
  Auto: { en: 'Auto', ur: 'خودکار' },
  Urdu: { en: 'Urdu', ur: 'اردو' },
  Pashto: { en: 'Pashto', ur: 'پشتو' },
  English: { en: 'English', ur: 'انگریزی' },
};

const WAVEFORM_BARS = 14;
const SILENCE_AUTO_STOP_MS = 8000;

export function HomePage({
  inputFocusRef,
  onSubmitIntake,
  isSubmitting,
  aiStatus,
  complaints,
  onSupportedComplaint,
}: HomePageProps) {
  const { isUrdu, t } = useUiLanguage();
  const [language, setLanguage] = useState<LanguageOption>('Auto');
  const [text, setText] = useState('');
  const [interimText, setInterimText] = useState('');
  const [area, setArea] = useState(DEMO_NEIGHBORHOODS[0].label);
  const [photo, setPhoto] = useState<EvidenceItem | null>(null);
  const [photoMeta, setPhotoMeta] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [isCompressingPhoto, setIsCompressingPhoto] = useState(false);

  const [isListening, setIsListening] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [micNote, setMicNote] = useState<string | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [waveformLevels, setWaveformLevels] = useState<number[]>(
    () => Array.from({ length: WAVEFORM_BARS }, () => 18),
  );

  // Live location states (Part C)
  const [showLocationConsent, setShowLocationConsent] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [draftCoords, setDraftCoords] = useState<{
    lat: number;
    lng: number;
    accuracy?: number;
  } | null>(null);
  const [draftAddress, setDraftAddress] = useState('');
  const [isGeocoding, setIsGeocoding] = useState(false);
  const [confirmedLocation, setConfirmedLocation] =
    useState<ComplaintLocation | null>(null);

  // Nearby duplicate support states (Part D)
  const [dismissedDupKey, setDismissedDupKey] = useState<string | null>(null);
  const [isAddingVoice, setIsAddingVoice] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const submitLockRef = useRef(false);

  // Web Speech API + Web Audio API refs
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const baseTextRef = useRef<string>('');
  const finalChunkRef = useRef<string>('');
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const retriedUsEnglishRef = useRef(false);

  function stopWaveformAndAudio() {
    if (animFrameRef.current !== null) {
      window.cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    if (audioContextRef.current) {
      const ctx = audioContextRef.current;
      audioContextRef.current = null;
      void ctx.close().catch(() => {});
    }
    setWaveformLevels(Array.from({ length: WAVEFORM_BARS }, () => 18));
  }

  function clearSpeechTimers() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  }

  function stopListeningCleanup() {
    clearSpeechTimers();
    stopWaveformAndAudio();
    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      try {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.stop();
      } catch {
        // Ignore stop errors
      }
    }
    setInterimText('');
    setIsListening(false);
  }

  useEffect(() => {
    return () => {
      stopListeningCleanup();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const displayedTranscript = interimText
    ? `${text}${text && !text.endsWith(' ') ? ' ' : ''}${interimText}`
    : text;

  const isRtlInput =
    language === 'Urdu' ||
    language === 'Pashto' ||
    (language === 'Auto' && (hasRtlScript(displayedTranscript) || isUrdu));

  const containsCnicWarning = hasCnicLikePattern(displayedTranscript);

  function resetSilenceTimer() {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
    }
    silenceTimerRef.current = window.setTimeout(() => {
      stopListeningCleanup();
      setMicNote(
        t(
          'Stopped listening after 8 seconds of silence. Review or edit your complaint below.',
          '8 سیکنڈ خاموشی کے بعد آواز سننا بند کر دیا گیا۔ نیچے اپنی شکایت دیکھیں یا ترمیم کریں۔',
        ),
      );
    }, SILENCE_AUTO_STOP_MS);
  }

  async function startWaveformAnalyser() {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof AudioContext === 'undefined'
    ) {
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext })
          .webkitAudioContext;
      const ctx = new AudioCtx();
      audioContextRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);
      const dataArray = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        if (!audioContextRef.current) return;
        analyser.getByteFrequencyData(dataArray);
        const bars: number[] = [];
        for (let i = 0; i < WAVEFORM_BARS; i += 1) {
          const val = dataArray[i % dataArray.length] || 0;
          bars.push(Math.max(16, Math.min(100, Math.round((val / 255) * 100))));
        }
        setWaveformLevels(bars);
        animFrameRef.current = window.requestAnimationFrame(tick);
      };
      animFrameRef.current = window.requestAnimationFrame(tick);
    } catch {
      // Waveform is visual only; SpeechRecognition can still report permission error if denied
    }
  }

  function startSpeechRecognition(useUsFallback = false) {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setMicError(
        t(
          'Voice typing is not supported in this browser (such as Firefox). Please type your complaint below.',
          'اس براؤزر میں آواز کے ذریعے ٹائپنگ دستیاب نہیں ہے۔ براہِ کرم نیچے اپنی شکایت ٹائپ کریں۔',
        ),
      );
      inputFocusRef.current?.focus();
      return;
    }

    try {
      const recognition = new Ctor();
      recognition.lang = getSpeechLang(language, useUsFallback);
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      baseTextRef.current = text.trim();
      finalChunkRef.current = '';
      setInterimText('');
      setElapsedSeconds(0);
      setMicNote(null);
      setMicError(null);

      recognition.onresult = (event) => {
        resetSilenceTimer();
        let finalized = '';
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const res = event.results[i];
          const transcript = res[0]?.transcript || '';
          if (res.isFinal) {
            finalized += `${transcript} `;
          } else {
            interim += transcript;
          }
        }
        if (finalized) {
          finalChunkRef.current = `${finalChunkRef.current} ${finalized}`.trim();
          const combined = [baseTextRef.current, finalChunkRef.current]
            .filter(Boolean)
            .join(' ');
          setText(combined);
        }
        setInterimText(interim.trim());
      };

      recognition.onerror = (event) => {
        const code = event.error;
        if (code === 'language-not-supported') {
          if (language === 'English' && !useUsFallback && !retriedUsEnglishRef.current) {
            retriedUsEnglishRef.current = true;
            stopListeningCleanup();
            startSpeechRecognition(true);
            return;
          }
          stopListeningCleanup();
          setMicError(
            t(
              'Voice is not available in this language on this device. Please type your complaint.',
              'اس ڈیوائس پر اس زبان میں آواز دستیاب نہیں ہے۔ براہِ کرم اپنی شکایت ٹائپ کریں۔',
            ),
          );
          inputFocusRef.current?.focus();
          return;
        }
        stopListeningCleanup();
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setMicError(
            t(
              'Microphone permission was denied. Please allow microphone access or type your complaint.',
              'مائیکروفون کی اجازت مسترد کر دی گئی۔ براہِ کرم اجازت دیں یا اپنی شکایت ٹائپ کریں۔',
            ),
          );
        } else if (code === 'no-speech') {
          setMicNote(
            t(
              'No speech was detected. Try speaking closer to the mic or type below.',
              'کوئی آواز سنائی نہیں دی۔ مائیک کے قریب بولیں یا نیچے ٹائپ کریں۔',
            ),
          );
        } else if (code === 'network') {
          setMicError(
            t(
              'Your browser speech service had a network error. Please type your complaint below.',
              'براؤزر کی اسپیچ سروس میں نیٹ ورک کی خرابی آئی۔ براہِ کرم نیچے شکایت ٹائپ کریں۔',
            ),
          );
        } else if (code !== 'aborted') {
          setMicError(
            t(
              'Voice recognition stopped unexpectedly. Please type or try again.',
              'آواز کی شناخت اچانک بند ہو گئی۔ براہِ کرم دوبارہ کوشش کریں یا ٹائپ کریں۔',
            ),
          );
        }
      };

      recognition.onend = () => {
        if (recognitionRef.current === recognition) {
          stopListeningCleanup();
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
      resetSilenceTimer();
      void startWaveformAnalyser();

      timerRef.current = window.setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);
    } catch {
      stopListeningCleanup();
      setMicError(
        t(
          'Voice recognition could not start on this device. Please type your complaint.',
          'اس ڈیوائس پر آواز کی سہولت شروع نہیں ہو سکی۔ براہِ کرم شکایت ٹائپ کریں۔',
        ),
      );
      inputFocusRef.current?.focus();
    }
  }

  function handleMicToggle() {
    setFormError(null);
    if (isListening) {
      stopListeningCleanup();
      setMicNote(
        t(
          'Listening stopped. Review or edit your complaint text below.',
          'سننا بند کر دیا گیا۔ نیچے تحریر دیکھیں یا ترمیم کریں۔',
        ),
      );
      return;
    }
    retriedUsEnglishRef.current = false;
    startSpeechRecognition(false);
  }

  async function handlePhotoUpload(event: ChangeEvent<HTMLInputElement>) {
    setPhotoError(null);
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setPhotoError(
        t(
          'Please select an image file (JPG, PNG, or WebP).',
          'براہ کرم تصویر کی فائل منتخب کریں (JPG، PNG یا WebP)۔',
        ),
      );
      return;
    }

    if (file.size > 15 * 1024 * 1024) {
      setPhotoError(
        t(
          'Photo must be under 15 MB.',
          'تصویر کا سائز 15 ایم بی سے کم ہونا چاہیے۔',
        ),
      );
      return;
    }

    setIsCompressingPhoto(true);
    try {
      const compressed = await resizeAndCompressPhoto(file);
      setPhoto({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: compressed.filename,
        type: compressed.mimeType,
        dataUrl: compressed.dataUrl,
        uploaded_at: new Date().toISOString(),
      });
      const kb = Math.max(1, Math.round(compressed.compressedBytes / 1024));
      setPhotoMeta(`${compressed.width}×${compressed.height} · ${kb} KB JPEG`);
    } catch {
      setPhotoError(
        t(
          'Failed to process selected photo. Please try another image.',
          'منتخب تصویر پروسیس نہیں ہو سکی۔ براہِ کرم دوسری تصویر آزمائیں۔',
        ),
      );
    } finally {
      setIsCompressingPhoto(false);
    }
  }

  async function runReverseGeocode(lat: number, lng: number) {
    setIsGeocoding(true);
    const result = await reverseGeocodeNominatim(lat, lng);
    setDraftAddress(result.address);
    setIsGeocoding(false);
  }

  function handleRequestLiveLocation() {
    setLocationError(null);
    setShowLocationConsent(false);

    if (!navigator.geolocation) {
      setLocationError(
        t(
          'Geolocation is not supported in this browser. Pick a neighborhood from the list above.',
          'اس براؤزر میں لوکیشن دستیاب نہیں ہے۔ اوپر فہرست سے اپنا علاقہ منتخب کریں۔',
        ),
      );
      return;
    }

    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = roundCoord5(position.coords.latitude);
        const lng = roundCoord5(position.coords.longitude);
        const accuracy = Math.max(1, Math.round(position.coords.accuracy || 30));
        setDraftCoords({ lat, lng, accuracy });
        setArea(matchNeighborhoodLabel(lat, lng));
        setConfirmedLocation(null);
        setIsLocating(false);
        void runReverseGeocode(lat, lng);
      },
      (err) => {
        setIsLocating(false);
        if (err.code === err.PERMISSION_DENIED) {
          setLocationError(
            t(
              'Location permission was denied. You can still select your neighborhood manually.',
              'مقام کی اجازت مسترد کر دی گئی۔ آپ فہرست سے اپنا علاقہ منتخب کر سکتے ہیں۔',
            ),
          );
        } else if (err.code === err.TIMEOUT) {
          setLocationError(
            t(
              'Location request timed out (10s). Please try again or pick your neighborhood.',
              'مقام حاصل کرنے کا وقت ختم ہو گیا۔ دوبارہ کوشش کریں یا علاقہ منتخب کریں۔',
            ),
          );
        } else {
          setLocationError(
            t(
              'Location is unavailable right now. Please select your neighborhood from the list.',
              'اس وقت مقام دستیاب نہیں ہے۔ براہِ کرم فہرست سے علاقہ منتخب کریں۔',
            ),
          );
        }
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }

  function handleMapPinMove(nextLat: number, nextLng: number) {
    const rLat = roundCoord5(nextLat);
    const rLng = roundCoord5(nextLng);
    setDraftCoords((prev) => ({
      lat: rLat,
      lng: rLng,
      accuracy: prev?.accuracy,
    }));
    setConfirmedLocation(null);
    void runReverseGeocode(rLat, rLng);
  }

  function handleConfirmLocation() {
    if (!draftCoords) return;
    const lat = roundCoord5(draftCoords.lat);
    const lng = roundCoord5(draftCoords.lng);
    const finalAddress = draftAddress.trim() || 'Location selected on map';
    setConfirmedLocation({
      lat,
      lng,
      ...(draftCoords.accuracy ? { accuracy: draftCoords.accuracy } : {}),
      address: finalAddress,
      map_link: buildGoogleMapsLink(lat, lng),
    });
    setDismissedDupKey(null);
  }

  function handleRemoveLocation() {
    setConfirmedLocation(null);
    setDraftCoords(null);
    setDraftAddress('');
    setLocationError(null);
    setDismissedDupKey(null);
  }

  // Nearby duplicate detector (free, zero AI): <= 150m, same category, last 30 days
  const nearbyDuplicates = useMemo(() => {
    const loc = confirmedLocation;
    const trimmed = displayedTranscript.trim();
    if (!loc || !trimmed) return [];

    const inferredCat = inferCategoryFromText(trimmed);
    const thirtyDaysAgoMs = Date.now() - 30 * 24 * 60 * 60 * 1000;

    return complaints
      .filter((c) => {
        if (!c.location || c.status === 'resolved') return false;
        const createdMs = new Date(c.created_at).getTime();
        if (Number.isFinite(createdMs) && createdMs < thirtyDaysAgoMs) return false;
        if (c.category !== inferredCat) return false;
        const dist = haversineMeters(loc.lat, loc.lng, c.location.lat, c.location.lng);
        return dist <= 150;
      })
      .sort(
        (a, b) =>
          haversineMeters(loc.lat, loc.lng, a.location!.lat, a.location!.lng) -
          haversineMeters(loc.lat, loc.lng, b.location!.lat, b.location!.lng),
      );
  }, [confirmedLocation, displayedTranscript, complaints]);

  const currentDupKey = confirmedLocation
    ? `${confirmedLocation.lat},${confirmedLocation.lng}:${inferCategoryFromText(displayedTranscript.trim())}`
    : '';
  const showDuplicatePrompt =
    nearbyDuplicates.length > 0 && dismissedDupKey !== currentDupKey;

  async function handleAddMyVoice() {
    const target = nearbyDuplicates[0];
    if (!target || isAddingVoice) return;
    setIsAddingVoice(true);
    setFormError(null);
    try {
      const updated = await supportComplaint(target.id);
      onSupportedComplaint(updated);
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : t('Unable to add your voice.', 'آپ کی تائید شامل نہیں ہو سکی۔'),
      );
    } finally {
      setIsAddingVoice(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (isSubmitting || submitLockRef.current) return;

    if (isListening) {
      stopListeningCleanup();
    }

    const finalText = displayedTranscript.trim();
    if (!finalText) {
      setFormError(
        t(
          'Please speak or type your complaint before submitting.',
          'جمع کرانے سے پہلے براہ کرم بولیں یا اپنی شکایت لکھیں۔',
        ),
      );
      inputFocusRef.current?.focus();
      return;
    }

    setFormError(null);
    submitLockRef.current = true;
    try {
      await onSubmitIntake({
        text: finalText,
        photo,
        area,
        language,
        location: confirmedLocation,
      });
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : t(
              'Could not save complaint. Please try again.',
              'شکایت محفوظ نہیں ہو سکی۔ براہ کرم دوبارہ کوشش کریں۔',
            ),
      );
    } finally {
      submitLockRef.current = false;
    }
  }

  const isBasicMode = aiStatus?.mode === 'basic';

  return (
    <div className="space-y-5 sm:space-y-7">
      {/* AI Mode Status Chip + Hero Header */}
      <section className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 border-b border-[#DCE6DF] pb-5 sm:pb-6">
        <div className="space-y-2.5 max-w-2xl">
          <div className="inline-flex items-center gap-2 rounded-lg border border-[#DCE6DF] bg-white px-3 py-1.5 text-xs font-semibold">
            <span
              className={`h-2 w-2 rounded-full ${
                isBasicMode ? 'bg-[#D97706]' : 'bg-[#0D6E43]'
              }`}
              aria-hidden="true"
            />
            <span className={isBasicMode ? 'text-[#92400E]' : 'text-[#084D2E]'}>
              {isBasicMode
                ? t('Basic mode', 'بنیادی موڈ')
                : t('AI ready', 'اے آئی تیار ہے')}
            </span>
            {aiStatus?.quota_paused && aiStatus.pause_remaining_seconds > 0 && (
              <span dir="ltr" className="font-mono-tabular text-[#4A5D50]">
                ({aiStatus.pause_remaining_seconds}s)
              </span>
            )}
          </div>

          <h1 className="text-2xl sm:text-4xl xl:text-[2.6rem] font-bold tracking-tight text-[#112218] text-balance">
            {t('Your voice, turned into action', 'آپ کی آواز، فوری عمل میں')}
          </h1>
          <p className="text-base sm:text-lg xl:text-xl text-[#4A5D50] leading-relaxed">
            {t(
              'Report water, power, sanitation, road, or safety issues in your neighborhood. Speak or write in Urdu, Pashto, or English.',
              'اپنے محلے میں پانی، بجلی، صفائی، سڑک یا تحفظ کے مسائل درج کروائیں۔ اردو، پشتو یا انگریزی میں بولیں یا لکھیں۔',
            )}
          </p>
        </div>
        <p
          dir={isUrdu ? 'ltr' : 'rtl'}
          lang={isUrdu ? 'en' : 'ur'}
          className={`${
            isUrdu ? 'text-base sm:text-lg' : 'font-urdu text-xl sm:text-2xl'
          } text-[#0D6E43] font-medium shrink-0`}
        >
          {isUrdu ? 'Your voice, turned into action' : 'آپ کی آواز، فوری عمل میں'}
        </p>
      </section>

      {/* Calm Quota Circuit-Breaker Banner */}
      {isBasicMode && (
        <div
          role="status"
          className="rounded-2xl border border-[#E6C596] bg-[#FFFBF2] px-4 py-3.5 flex items-start gap-3 text-sm sm:text-base text-[#7A3B08]"
        >
          <AlertCircle className="h-5 w-5 shrink-0 mt-0.5 text-[#D97706]" aria-hidden="true" />
          <p className="leading-relaxed">
            {t(
              'AI quota is reached. Awaaz is continuing in basic mode.',
              'اے آئی کوٹہ مکمل ہو گیا ہے۔ آواز بنیادی موڈ میں کام جاری رکھے ہوئے ہے۔',
            )}
          </p>
        </div>
      )}

      {/* Privacy Notice */}
      <div
        role="note"
        className="rounded-2xl border border-[#C6D8CC] bg-[#F3F8F5] px-4 py-3.5 flex items-start gap-3 text-sm sm:text-base text-[#1B3A27]"
      >
        <Lock className="h-4 w-4 sm:h-5 sm:w-5 text-[#0D6E43] shrink-0 mt-0.5" aria-hidden="true" />
        <p className="leading-relaxed">
          {t(
            'Photos and voice are used only to prepare your complaint. Do not include CNIC numbers or private phone numbers.',
            'تصاویر اور آواز صرف آپ کی شکایت تیار کرنے کے لیے استعمال ہوتی ہیں۔ شناختی کارڈ نمبر یا ذاتی فون نمبر شامل نہ کریں۔',
          )}
        </p>
      </div>

      {/* Main Intake Form Grid */}
      <form
        onSubmit={handleSubmit}
        className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start"
      >
        {/* Left / Free Browser Voice & Editable Transcript Column */}
        <div className="lg:col-span-7 bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-7 space-y-5 sm:space-y-6">
          {/* Language Selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-sm sm:text-base font-semibold text-[#112218]">
                {t('Complaint Language', 'شکایت کی زبان')}
              </label>
              <span className="text-xs text-[#4A5D50]">
                {t('Urdu · Pashto · English', 'اردو · پشتو · انگریزی')}
              </span>
            </div>
            <div
              role="group"
              aria-label={t('Complaint language', 'شکایت کی زبان')}
              className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 bg-[#F1F6F2] border border-[#DCE6DF] rounded-xl"
            >
              {LANGUAGE_OPTIONS.map((opt) => {
                const active = language === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    disabled={isListening}
                    onClick={() => setLanguage(opt)}
                    className={`min-h-[44px] px-2.5 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60 ${
                      active
                        ? 'bg-[#0D6E43] text-white font-semibold shadow-sm'
                        : 'text-[#394D40] hover:bg-white/80 hover:text-[#112218]'
                    }`}
                  >
                    {isUrdu ? LANGUAGE_LABELS[opt].ur : LANGUAGE_LABELS[opt].en}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Free Browser SpeechRecognition Mic CTA + Live Waveform */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row items-stretch gap-3">
              <button
                type="button"
                onClick={handleMicToggle}
                aria-pressed={isListening}
                className={`flex-1 min-h-[112px] rounded-2xl px-4 sm:px-6 py-4 sm:py-5 flex flex-col sm:flex-row items-center justify-between gap-4 transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0D6E43] ${
                  isListening
                    ? 'bg-[#084D2E] text-white ring-4 ring-[#BBE0CB] animate-pulse'
                    : 'bg-[#0D6E43] text-white hover:bg-[#095432] active:scale-[0.99]'
                }`}
              >
                <span className="flex flex-col sm:flex-row items-center gap-3 sm:gap-4">
                  <span className="h-14 w-14 rounded-full bg-white/15 flex items-center justify-center shrink-0">
                    {isListening ? (
                      <Square className="h-6 w-6 fill-white text-white" aria-hidden="true" />
                    ) : (
                      <Mic className="h-7 w-7 text-white" aria-hidden="true" />
                    )}
                  </span>
                  <span
                    className={`flex flex-col items-center ${
                      isUrdu ? 'sm:items-end sm:text-right' : 'sm:items-start sm:text-left'
                    } text-center`}
                  >
                    <span className="text-lg sm:text-xl xl:text-2xl font-bold tracking-tight">
                      {isListening
                        ? t('Listening… Tap to stop', 'سن رہا ہے… روکنے کے لیے دبائیں')
                        : t('Speak your problem', 'اپنا مسئلہ بیان کریں')}
                    </span>
                    <span
                      dir={isUrdu ? 'ltr' : 'rtl'}
                      lang={isUrdu ? 'en' : 'ur'}
                      className={`${
                        isUrdu ? 'text-sm' : 'font-urdu-ui text-base'
                      } text-[#E2F3E9] mt-0.5`}
                    >
                      {isUrdu
                        ? isListening
                          ? 'Words appear live below'
                          : 'Speak your problem (live voice typing)'
                        : isListening
                          ? 'الفاظ نیچے براہِ راست لکھے جا رہے ہیں'
                          : 'اپنا مسئلہ آواز میں بیان کریں (مفت اسپیچ ٹو ٹیکسٹ)'}
                    </span>
                  </span>
                </span>

                {isListening && (
                  <span
                    aria-live="polite"
                    dir="ltr"
                    className="font-mono-tabular text-lg font-semibold bg-white/15 px-3 py-1 rounded-lg shrink-0"
                  >
                    {formatTimer(elapsedSeconds)}
                  </span>
                )}
              </button>

              {/* Live Web Audio AnalyserNode Waveform next to Mic */}
              {isListening && (
                <div
                  aria-label={t('Live microphone level', 'مائیکروفون کی آواز کی لہر')}
                  dir="ltr"
                  className="sm:w-36 rounded-2xl border border-[#BBE0CB] bg-[#EEF7F1] px-3 py-3 flex items-center justify-center gap-1 min-h-[72px]"
                >
                  {waveformLevels.map((lvl, idx) => (
                    <span
                      key={idx}
                      className="w-1.5 rounded-full bg-[#0D6E43] transition-all duration-75"
                      style={{ height: `${Math.max(8, Math.round(lvl * 0.56))}px` }}
                    />
                  ))}
                </div>
              )}
            </div>

            <p className="text-xs text-[#4A5D50] leading-relaxed">
              {t(
                "Voice is converted to text by your browser's speech service. Do not say CNIC numbers or private phone numbers.",
                'آپ کے براؤزر کی اسپیچ سروس آواز کو تحریر میں بدلتی ہے۔ شناختی کارڈ نمبر یا ذاتی فون نمبر نہ بولیں۔',
              )}
            </p>

            {micNote && (
              <p className="text-sm text-[#2A593E] bg-[#EEF7F1] border border-[#CBE4D4] rounded-xl px-4 py-2.5">
                {micNote}
              </p>
            )}

            {micError && (
              <div
                role="alert"
                className="rounded-xl border border-[#E6C596] bg-[#FFFBF2] px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-sm text-[#7A3B08]"
              >
                <span>{micError}</span>
                <button
                  type="button"
                  onClick={() => {
                    setMicError(null);
                    inputFocusRef.current?.focus();
                  }}
                  className="min-h-[40px] rounded-lg border border-[#D4A76A] bg-white px-3 py-1.5 text-xs font-semibold text-[#7A3B08] whitespace-nowrap cursor-pointer shrink-0"
                >
                  {t('Type instead', 'خود ٹائپ کریں')}
                </button>
              </div>
            )}
          </div>

          {/* Large Live Editable Transcript Box */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <label
                htmlFor="complaint-transcript"
                className="text-base font-semibold text-[#112218]"
              >
                {t('Complaint text (live voice or type)', 'شکایت کی تحریر (آواز یا ٹائپنگ)')}
              </label>
              <button
                type="button"
                onClick={() => {
                  stopListeningCleanup();
                  setText(SAMPLE_PROMPTS[language]);
                  setFormError(null);
                }}
                className="text-xs sm:text-sm font-semibold text-[#0D6E43] hover:underline whitespace-nowrap cursor-pointer min-h-[44px] px-1"
              >
                {t('Use sample text', 'نمونہ متن استعمال کریں')}
              </button>
            </div>
            <textarea
              ref={inputFocusRef}
              id="complaint-transcript"
              rows={5}
              value={displayedTranscript}
              onChange={(e) => {
                setInterimText('');
                setText(e.target.value);
                if (formError) setFormError(null);
              }}
              dir={isRtlInput ? 'rtl' : 'ltr'}
              placeholder={
                language === 'Urdu' || (language === 'Auto' && isUrdu)
                  ? 'یہاں اردو میں اپنی شکایت بولیں یا لکھیں…'
                  : language === 'Pashto'
                    ? 'دلته خپله ستونزه ووایئ یا ولیکئ…'
                    : 'Speak or describe the issue, street or landmark, and how long it has been happening…'
              }
              className={`w-full rounded-xl border border-[#C9D8CE] bg-[#FCFDFC] px-4 py-3.5 text-base sm:text-lg text-[#112218] placeholder:text-[#708377] focus:border-[#0D6E43] focus:outline-none focus:ring-2 focus:ring-[#0D6E43]/20 ${
                isRtlInput ? 'font-urdu text-right leading-[2.1]' : 'leading-relaxed'
              }`}
            />
            {containsCnicWarning && (
              <p className="text-xs sm:text-sm font-medium text-[#92400E] bg-[#FFFBF2] border border-[#E6C596] rounded-xl px-3.5 py-2">
                {t(
                  'A CNIC-like 13-digit number was detected and will be automatically masked before saving.',
                  'شناختی کارڈ نمبر جیسا 13 ہندسوں کا نمبر ملا ہے، اسے محفوظ کرنے سے پہلے خودکار طور پر چھپا دیا جائے گا۔',
                )}
              </p>
            )}
          </div>
        </div>

        {/* Right / Area, Live Location Picker, Photo Upload & Submit */}
        <div className="lg:col-span-5 bg-white border border-[#DCE6DF] rounded-2xl p-4 sm:p-7 space-y-5 sm:space-y-6">
          {/* Neighborhood Area Selector + Live Location */}
          <div className="space-y-3">
            <label
              htmlFor="area-selector"
              className="block text-base font-semibold text-[#112218]"
            >
              {t('Neighborhood / Area', 'محلہ / علاقہ')}
            </label>
            <div className="relative">
              <MapPin
                className={`pointer-events-none absolute ${
                  isUrdu ? 'right-3.5' : 'left-3.5'
                } top-1/2 -translate-y-1/2 h-5 w-5 text-[#0D6E43]`}
                aria-hidden="true"
              />
              <select
                id="area-selector"
                value={area}
                onChange={(e) => setArea(e.target.value)}
                className={`w-full min-h-[48px] rounded-xl border border-[#C9D8CE] bg-[#FCFDFC] ${
                  isUrdu ? 'pr-11 pl-4' : 'pl-11 pr-4'
                } py-2.5 text-sm sm:text-base text-[#112218] focus:border-[#0D6E43] focus:outline-none focus:ring-2 focus:ring-[#0D6E43]/20`}
              >
                {DEMO_NEIGHBORHOODS.map((item) => (
                  <option key={item.id} value={item.label}>
                    {isUrdu
                      ? `${item.urduLabel} — ${item.label}`
                      : `${item.label} — ${item.urduLabel}`}
                  </option>
                ))}
              </select>
            </div>

            {!showLocationConsent && !draftCoords && !confirmedLocation && (
              <button
                type="button"
                onClick={() => {
                  setLocationError(null);
                  setShowLocationConsent(true);
                }}
                disabled={isLocating}
                className="w-full min-h-[44px] rounded-xl border border-[#C9D8CE] bg-[#F4F8F5] hover:bg-[#E9F2EC] px-4 py-2.5 text-sm font-semibold text-[#1A4D33] flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
              >
                {isLocating ? (
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <Navigation className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {isLocating
                    ? t('Detecting location…', 'مقام تلاش کیا جا رہا ہے…')
                    : t('Use my live location', 'میرا لائیو مقام استعمال کریں')}
                </span>
              </button>
            )}

            {/* Pre-permission disclosure card before browser geolocation prompt */}
            {showLocationConsent && (
              <div className="rounded-xl border border-[#BBE0CB] bg-[#F3F8F5] p-3.5 space-y-3">
                <p className="text-xs sm:text-sm text-[#1B3A27] leading-relaxed">
                  {t(
                    'Awaaz uses your location only to attach it to this complaint. You can choose not to share it.',
                    'آواز آپ کا مقام صرف اس شکایت کے ساتھ منسلک کرنے کے لیے استعمال کرتا ہے۔ آپ اسے شیئر نہ کرنے کا انتخاب بھی کر سکتے ہیں۔',
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleRequestLiveLocation}
                    className="min-h-[44px] rounded-lg bg-[#0D6E43] hover:bg-[#095432] text-white px-4 py-2 text-xs sm:text-sm font-semibold cursor-pointer"
                  >
                    {t('Share live location', 'لائیو مقام شیئر کریں')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowLocationConsent(false)}
                    className="min-h-[44px] rounded-lg border border-[#C9D8CE] bg-white px-4 py-2 text-xs sm:text-sm font-semibold text-[#394D40] cursor-pointer"
                  >
                    {t('Not now', 'ابھی نہیں')}
                  </button>
                </div>
              </div>
            )}

            {locationError && (
              <p
                role="alert"
                className="text-xs sm:text-sm text-[#8B1E1E] bg-[#FDF2F2] border border-[#E7B7B7] rounded-xl px-3 py-2.5"
              >
                {locationError}
              </p>
            )}

            {/* Interactive Map + Draggable Pin + Editable Address + Confirm Location */}
            {draftCoords && !confirmedLocation && (
              <div className="rounded-xl border border-[#BBE0CB] bg-[#F7FBF8] p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2 text-xs text-[#2D5A40]">
                  <span className="font-semibold">
                    {t('Drag pin or tap map to adjust', 'پن گھسیٹیں یا نقشے پر ٹیپ کریں')}
                  </span>
                  <span dir="ltr" className="font-mono-tabular">
                    {draftCoords.lat}, {draftCoords.lng}
                  </span>
                </div>

                <LocationPickerMap
                  lat={draftCoords.lat}
                  lng={draftCoords.lng}
                  accuracy={draftCoords.accuracy}
                  onChange={handleMapPinMove}
                />

                <div className="space-y-1.5">
                  <label
                    htmlFor="location-address-input"
                    className="block text-xs font-semibold text-[#112218]"
                  >
                    {t('Street / Landmark Address (editable)', 'گلی / قریبی مقام کا پتہ (ترمیم قابل)')}
                  </label>
                  <input
                    id="location-address-input"
                    type="text"
                    value={draftAddress}
                    onChange={(e) => setDraftAddress(e.target.value)}
                    placeholder={
                      isGeocoding
                        ? t('Looking up street name…', 'پتہ تلاش کیا جا رہا ہے…')
                        : t('Location selected on map', 'نقشے پر منتخب مقام')
                    }
                    className="w-full min-h-[44px] rounded-lg border border-[#C9D8CE] bg-white px-3 py-2 text-xs sm:text-sm text-[#112218] focus:border-[#0D6E43] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleConfirmLocation}
                    className="min-h-[44px] flex-1 rounded-lg bg-[#0D6E43] hover:bg-[#095432] text-white px-4 py-2 text-xs sm:text-sm font-semibold cursor-pointer"
                  >
                    {t('Confirm location', 'مقام کی تصدیق کریں')}
                  </button>
                  <button
                    type="button"
                    onClick={handleRemoveLocation}
                    className="min-h-[44px] rounded-lg border border-[#C9D8CE] bg-white hover:bg-[#FDF2F2] text-[#8B1E1E] px-3.5 py-2 text-xs sm:text-sm font-semibold cursor-pointer"
                  >
                    {t('Remove location', 'مقام ہٹائیں')}
                  </button>
                </div>
              </div>
            )}

            {/* Confirmed Location Badge Card */}
            {confirmedLocation && (
              <div className="rounded-xl border border-[#9CD5B5] bg-[#ECF7F0] p-3.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 text-xs sm:text-sm text-[#084D2E]">
                    <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="space-y-0.5">
                      <p className="font-semibold">
                        {t('Location confirmed', 'مقام کی تصدیق ہو گئی')}
                      </p>
                      <p className="text-xs text-[#1B422C]">{confirmedLocation.address}</p>
                      <p dir="ltr" className="font-mono-tabular text-[11px] text-[#2D5A40]">
                        {confirmedLocation.lat}, {confirmedLocation.lng}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleRemoveLocation}
                    className="min-h-[38px] rounded-lg border border-[#BBE0CB] bg-white px-2.5 py-1 text-xs font-semibold text-[#8B1E1E] cursor-pointer shrink-0"
                  >
                    {t('Remove location', 'ہٹائیں')}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Nearby Duplicate Prompt (Zero AI, Haversine <= 150m, same category, 30 days) */}
          {showDuplicatePrompt && (
            <div
              role="region"
              aria-label={t('Nearby duplicate reports', 'قریبی ملتی جلتی شکایات')}
              className="rounded-xl border border-[#E6C596] bg-[#FFFBF2] p-4 space-y-3"
            >
              <div className="flex items-start gap-2.5 text-[#7A3B08]">
                <Users className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="text-sm font-bold">
                    {t(
                      `Your neighbors already reported this (${nearbyDuplicates.length} ${
                        nearbyDuplicates.length === 1 ? 'report' : 'reports'
                      } within 150 m). Add your voice?`,
                      `آپ کے پڑوسی پہلے ہی یہ شکایت درج کرا چکے ہیں (150 میٹر میں ${nearbyDuplicates.length} رپورٹ)۔ کیا آپ اپنی آواز شامل کرنا چاہتے ہیں؟`,
                    )}
                  </p>
                  <p dir="ltr" className="text-xs text-[#5C3A12]">
                    {nearbyDuplicates[0].reference_no || nearbyDuplicates[0].id} ·{' '}
                    {nearbyDuplicates[0].summary_en}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={isAddingVoice}
                  onClick={handleAddMyVoice}
                  className="min-h-[44px] rounded-lg bg-[#0D6E43] hover:bg-[#095432] text-white px-4 py-2 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {isAddingVoice && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{t('Add my voice', 'میری آواز شامل کریں')}</span>
                </button>
                <button
                  type="button"
                  disabled={isAddingVoice}
                  onClick={() => setDismissedDupKey(currentDupKey)}
                  className="min-h-[44px] rounded-lg border border-[#D4A76A] bg-white px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#7A3B08] cursor-pointer"
                >
                  {t('Report separately', 'الگ شکایت درج کریں')}
                </button>
              </div>
            </div>
          )}

          {/* Single Photo Evidence Upload (Resized & Compressed <= 1024px, JPEG 0.7) */}
          <div className="space-y-3 border-t border-[#E6EEE8] pt-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-base font-semibold text-[#112218]">
                {t('Photo Evidence', 'تصویری ثبوت')}
              </span>
              <span className="text-xs text-[#4A5D50]">
                {t('Optional (1 photo)', 'اختیاری (1 تصویر)')}
              </span>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handlePhotoUpload}
              className="sr-only"
              aria-label={t('Upload one photo', 'ایک تصویر اپ لوڈ کریں')}
            />

            <button
              type="button"
              disabled={isCompressingPhoto}
              onClick={() => fileInputRef.current?.click()}
              className="w-full min-h-[48px] rounded-xl border border-dashed border-[#8DB59D] bg-[#F8FBF9] hover:bg-[#EEF7F1] px-4 py-3 text-sm font-semibold text-[#0D6E43] flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-60"
            >
              {isCompressingPhoto ? (
                <Loader2 className="h-5 w-5 animate-spin shrink-0" aria-hidden="true" />
              ) : (
                <Camera className="h-5 w-5 shrink-0" aria-hidden="true" />
              )}
              <span>
                {isCompressingPhoto
                  ? t('Compressing photo…', 'تصویر کمپریس ہو رہی ہے…')
                  : photo
                    ? t('Replace Photo', 'تصویر تبدیل کریں')
                    : t('Upload Photo', 'تصویر اپ لوڈ کریں')}
              </span>
            </button>

            {photoError && (
              <p
                role="alert"
                className="text-xs sm:text-sm text-[#8B1E1E] bg-[#FDF2F2] border border-[#E7B7B7] rounded-lg px-3 py-2"
              >
                {photoError}
              </p>
            )}

            {photo && (
              <div className="rounded-xl border border-[#DCE6DF] overflow-hidden bg-[#F4F8F5]">
                <img
                  src={photo.dataUrl}
                  alt={photo.name}
                  className="h-36 w-full object-cover"
                />
                <div className="flex items-center justify-between gap-2 px-3 py-2 bg-white border-t border-[#E6EEE8]">
                  <div className="min-w-0">
                    <p className="text-xs text-[#394D40] truncate">{photo.name}</p>
                    {photoMeta && (
                      <p dir="ltr" className="text-[11px] font-mono-tabular text-[#5A6E61]">
                        {photoMeta}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPhoto(null);
                      setPhotoMeta(null);
                    }}
                    aria-label={t(`Remove ${photo.name}`, `${photo.name} ہٹائیں`)}
                    className="p-1.5 min-h-[40px] min-w-[40px] inline-flex items-center justify-center text-[#6D7F73] hover:text-[#9E1C1C] cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {formError && (
            <div
              role="alert"
              className="rounded-xl border border-[#E7B7B7] bg-[#FDF2F2] px-4 py-3 text-sm font-medium text-[#8B1E1E]"
            >
              {formError}
            </div>
          )}

          {/* Submit Action (Single Submission Guard) */}
          <div className="border-t border-[#E6EEE8] pt-5 space-y-2.5">
            <button
              type="submit"
              disabled={isSubmitting || isCompressingPhoto}
              className="w-full min-h-[52px] rounded-xl bg-[#0D6E43] hover:bg-[#095432] active:scale-[0.99] text-white text-base sm:text-lg font-semibold px-6 py-3.5 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60"
            >
              {isSubmitting ? (
                <Loader2 className="h-5 w-5 animate-spin shrink-0" aria-hidden="true" />
              ) : null}
              <span>
                {isSubmitting
                  ? t('Preparing Intake…', 'شکایت کا جائزہ لیا جا رہا ہے…')
                  : t('Submit', 'جمع کروائیں')}
              </span>
              {!isSubmitting && (
                <ArrowRight
                  className={`h-5 w-5 shrink-0 ${isUrdu ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              )}
            </button>
            <p className="text-center text-xs text-[#4A5D50]">
              {isBasicMode
                ? t(
                    'Prepared immediately in basic mode with zero AI quota used',
                    'بنیادی موڈ میں بغیر اے آئی کوٹہ استعمال کیے فوری تیار کیا جاتا ہے',
                  )
                : t(
                    'Voice runs locally in your browser; optimized pipeline uses ≤ 3 AI calls',
                    'آواز براؤزر میں مقامی طور پر تبدیل ہوتی ہے؛ مختصر پائپ لائن زیادہ سے زیادہ 3 اے آئی کالز استعمال کرتی ہے',
                  )}
            </p>
          </div>
        </div>
      </form>
    </div>
  );
}
