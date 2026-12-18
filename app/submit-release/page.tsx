"use client";

export const dynamic = "force-dynamic";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import Container from "../../components/Container";
import SoundScannerLab from "../../components/SoundScannerLab";
import confetti from "canvas-confetti";
import { playClickSound, playHoverSound, playReleaseChime } from "../../lib/soundFX";
import { validateCoverBytes, validateProofBytes, validateWavBytes } from "../../lib/fileValidator";
import {
  Sparkles,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  FileAudio,
  User,
  Radio,
  Calendar,
  Send,
  HelpCircle,
  Disc,
  UploadCloud,
  Check,
  Activity,
} from "lucide-react";

const genres = [
  "Phonk",
  "Drift Phonk",
  "Memphis Phonk",
  "Hip-Hop",
  "Trap",
  "Electronic",
  "Synthwave",
  "Dark Wave",
  "Rock",
  "Pop",
  "Другой",
];

const releaseTypes = [
  { id: "single", label: "Single (1 трек)" },
  { id: "ep", label: "EP (2–6 треков)" },
  { id: "album", label: "Album (7+ треков)" },
];

const DRAFT_KEY = "cxrner_release_draft_v2";

export default function SubmitReleasePage() {
  const router = useRouter();
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3 | 4>(1);

  // Form State
  const [releaseType, setReleaseType] = useState<"single" | "ep" | "album">("single");
  const [artistName, setArtistName] = useState("");
  const [artistFullName, setArtistFullName] = useState("");
  const [trackName, setTrackName] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [version, setVersion] = useState("Оригинал");
  const [genre, setGenre] = useState("");

  const [filesLink, setFilesLink] = useState("");
  const [coverLink, setCoverLink] = useState("");
  const [yandexCardLink, setYandexCardLink] = useState("");

  const [hasWords, setHasWords] = useState<"yes" | "no">("yes");
  const [hasExplicit, setHasExplicit] = useState<"yes" | "no">("no");
  const [releaseDate, setReleaseDate] = useState("");
  const [promoText, setPromoText] = useState("");
  const [comment, setComment] = useState("");

  const [contactTelegram, setContactTelegram] = useState("");
  const [agreementChecked, setAgreementChecked] = useState(true);

  // CXRNER 4.0 Distribution State
  const [transferMethod, setTransferMethod] = useState<"cloud" | "telegram">("cloud");
  const [metaLang, setMetaLang] = useState("Русский");
  const [composer, setComposer] = useState("");
  const [lyricist, setLyricist] = useState("");
  const [producer, setProducer] = useState("");
  const [aiUsage, setAiUsage] = useState({
    processing: false,
    vocals: false,
    beatmaking: false,
    full_generation: false,
  });
  const [tracks4, setTracks4] = useState<Array<{ title: string; version: string; explicit: boolean; is_instrumental: boolean; wav_status?: string }>>([
    { title: "", version: "Original", explicit: false, is_instrumental: false },
  ]);
  const [filesManifest, setFilesManifest] = useState<any[]>([]);
  const [uploadMsg, setUploadMsg] = useState<string | null>(null);

  const uploadValidatedFile = async (file: File, kind: "cover" | "wav" | "proof", trackIndex?: number) => {
    setError(null);
    setUploadMsg(`Проверка ${file.name}...`);
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (kind === "cover") {
      const c = validateCoverBytes(bytes, file.size);
      if (!c.ok) { setUploadMsg(null); setError(`Обложка: ${c.error || "неверный формат"}`); return; }
    } else if (kind === "wav") {
      const w = validateWavBytes(bytes, file.size);
      if (!w.ok) { setUploadMsg(null); setError(`WAV: ${w.error || "неверный формат"}`); return; }
    } else if (kind === "proof") {
      const p = validateProofBytes(bytes);
      if (!p.ok) { setUploadMsg(null); setError(`Доказательство: ${p.error}`); return; }
    }

    let token = "";
    try {
      const { createClient } = await import("@supabase/supabase-js");
      const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL || "", process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "");
      const { data } = await sb.auth.getSession();
      token = data.session?.access_token || "";
    } catch {}

    const fd = new FormData();
    fd.append("file", file);
    fd.append("kind", kind);
    fd.append("folder", "release-materials");
    setUploadMsg(`Загрузка ${file.name}...`);
    const res = await fetch("/api/upload", {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: fd,
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      setUploadMsg(null);
      setError(json.error || "Ошибка загрузки файла");
      return;
    }
    const item = {
      id: `${kind}_${trackIndex ?? 0}_${Date.now()}`,
      file_type: kind,
      track_index: trackIndex ?? null,
      original_filename: json.original_filename || file.name,
      mime_type: json.mime_type || file.type,
      file_size: json.file_size || file.size,
      public_url: json.url,
      storage_path: json.storage_path,
      upload_method: "telegram",
      validation_status: json.validation_status || "passed",
      validation_meta: json.validation_meta || {},
    };
    setFilesManifest((prev) => [...prev.filter((x) => !(x.file_type === kind && x.track_index === (trackIndex ?? null))), item]);
    if (kind === "cover" && json.url) setCoverLink(json.url);
    if (kind === "wav" && trackIndex !== undefined) {
      setTracks4((prev) => prev.map((t, i) => (i === trackIndex ? { ...t, wav_status: `✅ ${file.name}` } : t)));
    }
    setUploadMsg(`✅ ${file.name} проверен и загружен`);
  };

  // Status
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const [draftSaved, setDraftSaved] = useState(false);

  // Pro audio waveform & telemetry state
  const [audioMeta, setAudioMeta] = useState<{
    fileName: string;
    duration: string;
    sampleRate: number;
    channels: number;
  } | null>(null);
  const waveformCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const handleAudioFileInspect = async (file: File) => {
    try {
      const arrayBuffer = await file.arrayBuffer();
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const audioBuffer = await ctx.decodeAudioData(arrayBuffer);

      const m = Math.floor(audioBuffer.duration / 60);
      const s = Math.floor(audioBuffer.duration % 60);
      const durStr = `${m}:${s < 10 ? "0" : ""}${s}`;

      setAudioMeta({
        fileName: file.name,
        duration: durStr,
        sampleRate: audioBuffer.sampleRate,
        channels: audioBuffer.numberOfChannels,
      });
      playReleaseChime();

      setTimeout(() => {
        const canvas = waveformCanvasRef.current;
        if (!canvas) return;
        const cCtx = canvas.getContext("2d");
        if (!cCtx) return;

        const w = canvas.width;
        const h = canvas.height;
        cCtx.clearRect(0, 0, w, h);

        const rawData = audioBuffer.getChannelData(0);
        const step = Math.ceil(rawData.length / w);
        const amp = h / 2;

        const gradient = cCtx.createLinearGradient(0, 0, w, 0);
        gradient.addColorStop(0, "#8737FF");
        gradient.addColorStop(0.5, "#B46BFF");
        gradient.addColorStop(1, "#FFFFFF");
        cCtx.fillStyle = gradient;

        for (let i = 0; i < w; i++) {
          let min = 1.0;
          let max = -1.0;
          for (let j = 0; j < step; j++) {
            const val = rawData[i * step + j] || 0;
            if (val < min) min = val;
            if (val > max) max = val;
          }
          const barHeight = Math.max(2, (max - min) * amp * 0.95);
          cCtx.fillRect(i, amp - barHeight / 2, 1.5, barHeight);
        }
      }, 60);
    } catch (err) {
      console.warn("Local audio decode error:", err);
    }
  };

  // Load draft from localStorage on mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem(DRAFT_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.artistName) setArtistName(parsed.artistName);
        if (parsed.artistFullName) setArtistFullName(parsed.artistFullName);
        if (parsed.trackName) setTrackName(parsed.trackName);
        if (parsed.subtitle) setSubtitle(parsed.subtitle);
        if (parsed.version) setVersion(parsed.version);
        if (parsed.genre) setGenre(parsed.genre);
        if (parsed.releaseType) setReleaseType(parsed.releaseType);
        if (parsed.filesLink) setFilesLink(parsed.filesLink);
        if (parsed.coverLink) setCoverLink(parsed.coverLink);
        if (parsed.yandexCardLink) setYandexCardLink(parsed.yandexCardLink);
        if (parsed.hasWords) setHasWords(parsed.hasWords);
        if (parsed.hasExplicit) setHasExplicit(parsed.hasExplicit);
        if (parsed.releaseDate) setReleaseDate(parsed.releaseDate);
        if (parsed.promoText) setPromoText(parsed.promoText);
        if (parsed.comment) setComment(parsed.comment);
        if (parsed.contactTelegram) setContactTelegram(parsed.contactTelegram);
      }
    } catch {}
  }, []);

  // Auto-save draft on changes
  useEffect(() => {
    try {
      const draft = {
        artistName,
        artistFullName,
        trackName,
        subtitle,
        version,
        genre,
        releaseType,
        filesLink,
        coverLink,
        yandexCardLink,
        hasWords,
        hasExplicit,
        releaseDate,
        promoText,
        comment,
        contactTelegram,
      };
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
      setDraftSaved(true);
      const timer = setTimeout(() => setDraftSaved(false), 2000);
      return () => clearTimeout(timer);
    } catch {}
  }, [
    artistName,
    artistFullName,
    trackName,
    subtitle,
    version,
    genre,
    releaseType,
    filesLink,
    coverLink,
    yandexCardLink,
    hasWords,
    hasExplicit,
    releaseDate,
    promoText,
    comment,
    contactTelegram,
  ]);

  // Validation per step
  const validateStep = (step: number): boolean => {
    setError(null);
    if (step === 1) {
      if (!artistName.trim()) {
        setError("Пожалуйста, укажите псевдоним артиста.");
        return false;
      }
      if (!trackName.trim()) {
        setError("Пожалуйста, укажите название трека или альбома.");
        return false;
      }
      if (!genre.trim()) {
        setError("Пожалуйста, выберите жанр музыки.");
        return false;
      }
      return true;
    }
    if (step === 2) {
      if (transferMethod === "cloud" && !filesLink.trim()) {
        setError("Укажите ссылку на облачную папку (Яндекс Диск, Google Drive) или выберите прямую загрузку файлов.");
        return false;
      }
      if (transferMethod === "telegram") {
        if (!filesManifest.some((f) => f.file_type === "cover")) {
          setError("Загрузите обложку (JPG 3000×3000 px) или переключитесь на облачную ссылку.");
          return false;
        }
        const activeTracks = releaseType === "single" ? tracks4.slice(0, 1) : tracks4;
        const wavCount = filesManifest.filter((f) => f.file_type === "wav").length;
        if (wavCount < activeTracks.length) {
          setError("Загрузите WAV-файл (44100 Hz / 16 bit / Stereo) для каждого трека.");
          return false;
        }
      }
      return true;
    }
    if (step === 3) {
      return true;
    }
    if (step === 4) {
      if (!contactTelegram.trim()) {
        setError("Укажите Telegram для связи с модерацией (например, @artist_tg).");
        return false;
      }
      if (!agreementChecked) {
        setError("Необходимо согласие с условиями оферты лейбла.");
        return false;
      }
      return true;
    }
    return true;
  };

  const nextStep = () => {
    if (validateStep(currentStep)) {
      playClickSound();
      setCurrentStep((prev) => Math.min(4, prev + 1) as any);
      window.scrollTo({ top: 120, behavior: "smooth" });
    }
  };

  const prevStep = () => {
    setError(null);
    playClickSound();
    setCurrentStep((prev) => Math.max(1, prev - 1) as any);
    window.scrollTo({ top: 120, behavior: "smooth" });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateStep(4)) return;

    setError(null);
    setWarning(null);
    setLoading(true);

    try {
      const formattedTg = contactTelegram.trim().startsWith("@")
        ? contactTelegram.trim()
        : `@${contactTelegram.trim()}`;

      const res = await fetch("/api/forms/submit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          release_version: "4.0",
          transfer_method: transferMethod,
          cloud_url: filesLink.trim() || null,
          meta_lang: metaLang,
          publisher: "CXRNER MUSIC",
          artist_name: artistName.trim(),
          track_name: trackName.trim(),
          genre: genre.trim(),
          release_type: releaseType,
          release_date: releaseDate || null,
          audio_link: filesLink.trim(),
          files_link: filesLink.trim(),
          cover_link: coverLink.trim() || null,
          links: null,
          promo_text: promoText.trim() || null,
          subtitle: subtitle.trim() || null,
          has_words: hasWords === "yes",
          artist_full_name: artistFullName.trim() || null,
          version: version.trim() || "Original",
          yandex_card_link: yandexCardLink.trim() || null,
          has_explicit: hasExplicit === "yes",
          comment: comment.trim() || null,
          contact_telegram: formattedTg,
          tracks: (releaseType === "single" ? tracks4.slice(0, 1) : tracks4).map((t, idx) => ({
            track_number: idx + 1,
            title: t.title.trim() || trackName.trim(),
            version: t.version || "Original",
            explicit: t.explicit || hasExplicit === "yes",
            has_vocals: !t.is_instrumental && hasWords === "yes",
            is_instrumental: t.is_instrumental || hasWords === "no",
            lang: metaLang,
            genre: genre.trim(),
          })),
          artists: [
            {
              stage_name: artistName.trim(),
              full_name: artistFullName.trim() || "",
              yandex_url: yandexCardLink.trim() || "",
              is_primary: true,
            },
          ],
          contributors: [
            ...(composer.trim() ? [{ full_name: composer.trim(), roles: ["composer"] }] : []),
            ...(lyricist.trim() ? [{ full_name: lyricist.trim(), roles: ["lyricist"] }] : []),
            ...(producer.trim() ? [{ full_name: producer.trim(), roles: ["producer"] }] : []),
          ],
          ai_usage: aiUsage,
          files_manifest: filesManifest,
          rights: {
            audio_rights: agreementChecked,
            cover_rights: agreementChecked,
            authorship_confirmed: agreementChecked,
            offer_accepted: agreementChecked,
          },
        }),
      });

      const json = await res.json();

      if (!res.ok || !json.ok) {
        if (json.needsAuth) {
          setError("Вы не авторизованы. Войдите в личный кабинет, чтобы отправить релиз.");
          setTimeout(() => router.push("/auth/login?redirect=/submit-release"), 2000);
          return;
        }
        throw new Error(json.error || "Не удалось отправить заявку. Попробуйте еще раз.");
      }

      // Success! Clear draft
      try {
        localStorage.removeItem(DRAFT_KEY);
      } catch {}

      setSubmittedId(json.id);
      if (json.warning && !json.warning.includes("бот вернул ошибку") && !json.warning.includes("unauthorized")) {
        setWarning(json.warning);
      }

      // Trigger Confetti & Success Audio Chime!
      playReleaseChime();
      confetti({
        particleCount: 80,
        spread: 70,
        origin: { y: 0.6 },
        colors: ["#b44bff", "#53f6ff", "#ff4bd6", "#ffffff"],
      });
    } catch (err: any) {
      setError(err.message || "Ошибка отправки заявки.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="section-padding pt-28 sm:pt-36">
      <Container className="max-w-3xl">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="mx-auto w-14 h-14 relative flex items-center justify-center p-1.5 rounded-2xl bg-[#0B0816]/85 border border-white/15 shadow-[0_0_24px_rgba(139,92,246,0.28)] mb-3">
            <Image
              src="/logo.png"
              alt="CXRNER MUSIC"
              width={48}
              height={48}
              className="object-contain"
              priority
            />
          </div>
          <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full font-sans text-xs uppercase tracking-wider text-[#B46BFF] mb-3 border border-[#B46BFF]/30 bg-[#8737FF]/10 font-semibold">
            <Sparkles className="w-3.5 h-3.5 text-[#B46BFF]" />
            ДИСТРИБУЦИЯ РЕЛИЗОВ
          </span>
          <h1 className="font-display text-3xl sm:text-4xl md:text-5xl font-black text-white uppercase tracking-tight">
            Отправить релиз
          </h1>
          <p className="mt-2 text-sm text-neutral-400 max-w-lg mx-auto font-sans">
            Заполните анкету трека для модерации и мировой отгрузки на 150+ стриминговых площадок.
          </p>

          {draftSaved && (
            <p className="mt-2 font-mono text-xs text-neutral-400 animate-pulse">
              ✓ Черновик сохранен локально
            </p>
          )}
        </div>

        {/* Success Modal / Card */}
        {submittedId ? (
          <div className="cxr-panel rounded-3xl p-8 sm:p-10 border border-white/12 text-center shadow-2xl space-y-6 bg-[#070510]/85 backdrop-blur-xl">
            <div className="mx-auto w-16 h-16 relative flex items-center justify-center p-2 rounded-2xl bg-black/80 border border-purple-500/40 shadow-[0_0_25px_rgba(168,85,247,0.4)]">
              <Image
                src="/logo.png"
                alt="CXRNER MUSIC"
                width={56}
                height={56}
                className="object-contain"
                priority
              />
            </div>

            <div>
              <h2 className="text-2xl sm:text-3xl font-black text-white font-display uppercase tracking-tight">
                Релиз принят на модерацию
              </h2>
              <p className="mt-2 text-sm text-[#D9D9E2]/80 max-w-md mx-auto font-sans">
                Ваша анкета на трек <strong className="text-white">«{trackName}»</strong> успешно зарегистрирована в системе CXRNER MUSIC.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-black border border-white/10 text-left space-y-2 font-mono text-xs">
              <div className="flex justify-between">
                <span className="text-neutral-500">Номер заявки:</span>
                <span className="text-white font-semibold truncate max-w-[200px]">{submittedId}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">Статус:</span>
                <span className="text-[#00F0FF] font-semibold">На модерации</span>
              </div>
              <div className="flex justify-between">
                <span className="text-neutral-500">Сроки проверки:</span>
                <span className="text-neutral-300">24–72 часа</span>
              </div>
            </div>

            {warning && (
              <div className="p-3.5 rounded-xl bg-yellow-500/10 border border-yellow-500/30 text-yellow-300 font-mono text-xs text-left">
                {warning}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <Link
                href={`/dashboard/release/${submittedId}`}
                className="btn-void-primary flex-1 py-3.5 rounded-xl font-mono text-xs sm:text-sm uppercase tracking-wider font-bold text-center transition active:scale-98"
              >
                Открыть статус в кабинете
              </Link>
              <Link
                href="/dashboard"
                className="btn-void-ghost py-3.5 px-6 rounded-xl border border-white/15 text-neutral-300 font-mono text-xs sm:text-sm uppercase tracking-wider text-center hover:text-white transition"
              >
                Все релизы
              </Link>
            </div>
          </div>
        ) : (
          /* Multi-step Form Container */
          <div className="cxr-panel rounded-3xl p-6 sm:p-8 border border-white/10 shadow-2xl bg-[#070510]/82 backdrop-blur-xl">
            {/* Step Progress Bar */}
            <div className="mb-8">
              <div className="flex items-center justify-between mb-3">
                {[
                  { num: 1, label: "Трек" },
                  { num: 2, label: "Файлы" },
                  { num: 3, label: "Детали" },
                  { num: 4, label: "Контакты" },
                ].map((s) => (
                  <button
                    key={s.num}
                    type="button"
                    onClick={() => {
                      if (s.num < currentStep) setCurrentStep(s.num as any);
                    }}
                    className={`flex items-center gap-2 font-mono text-xs uppercase tracking-wider transition ${
                      currentStep === s.num
                        ? "text-white font-bold"
                        : currentStep > s.num
                        ? "text-neutral-400 cursor-pointer"
                        : "text-neutral-600 cursor-not-allowed"
                    }`}
                  >
                    <span
                      className={`w-6 h-6 rounded flex items-center justify-center font-mono text-[10px] ${
                        currentStep === s.num
                          ? "bg-white text-black font-bold shadow-[0_0_15px_rgba(255,255,255,0.2)]"
                          : currentStep > s.num
                          ? "bg-white/10 text-white border border-white/20"
                          : "bg-white/5 text-neutral-600"
                      }`}
                    >
                      {currentStep > s.num ? "✓" : s.num}
                    </span>
                    <span className="hidden sm:inline">{s.label}</span>
                  </button>
                ))}
              </div>

              {/* Progress Line */}
              <div className="w-full h-1 bg-white/10 rounded-full overflow-hidden">
                <div
                  className="h-full bg-white transition-all duration-300 shadow-[0_0_10px_rgba(255,255,255,0.5)]"
                  style={{ width: `${(currentStep / 4) * 100}%` }}
                />
              </div>
            </div>

            {/* Error Alert */}
            {error && (
              <div className="mb-6 p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-200 text-xs sm:text-sm flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-red-400 flex-shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-6">
              {/* ================= STEP 1: ОСНОВНАЯ ИНФОРМАЦИЯ ================= */}
              {currentStep === 1 && (
                <div className="space-y-5 animate-in fade-in duration-300">
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-white/70 mb-2">
                      Тип релиза
                    </label>
                    <div className="grid grid-cols-3 gap-3">
                      {releaseTypes.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setReleaseType(t.id as any)}
                          className={`p-3.5 rounded-xl border text-xs sm:text-sm font-semibold transition text-left flex items-center gap-2.5 ${
                            releaseType === t.id
                              ? "border-white bg-white/15 text-white"
                              : "border-white/10 bg-black/30 text-white/60 hover:border-white/25"
                          }`}
                        >
                          <Disc className={`w-4 h-4 ${releaseType === t.id ? "text-white" : "text-white/40"}`} />
                          <span>{t.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-white/70 mb-2">
                        Псевдоним артиста *
                      </label>
                      <input
                        type="text"
                        value={artistName}
                        onChange={(e) => setArtistName(e.target.value)}
                        placeholder="Например: KAZUMAI"
                        required
                        className="w-full px-4 py-3 rounded-xl bg-black/40 border border-white/10 text-white text-sm focus:border-white/50 focus:ring-1 focus:ring-white/20 focus:outline-none transition"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-white/70 mb-2">
                        ФИО артиста (по паспорту)
                      </label>
                      <input
                        type="text"
                        value={artistFullName}
                        onChange={(e) => setArtistFullName(e.target.value)}
                        placeholder="Иванов Иван Иванович"
                        className="w-full px-4 py-3 rounded-xl bg-black/40 border border-white/10 text-white text-sm focus:border-white/50 focus:ring-1 focus:ring-white/20 focus:outline-none transition"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-white/70 mb-2">
                        Название трека / альбома *
                      </label>
                      <input
                        type="text"
                        value={trackName}
                        onChange={(e) => setTrackName(e.target.value)}
                        placeholder="Например: Neon Drift"
                        required
                        className="w-full px-4 py-3 rounded-xl bg-black/40 border border-white/10 text-white text-sm focus:border-white/50 focus:ring-1 focus:ring-white/20 focus:outline-none transition"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-white/70 mb-2">
                        Подзаголовок / фит (необязательно)
                      </label>
                      <input
                        type="text"
                        value={subtitle}
                        onChange={(e) => setSubtitle(e.target.value)}
                        placeholder="feat. ARTIST NAME"
                        className="w-full px-4 py-3 rounded-xl bg-black/40 border border-white/10 text-white text-sm focus:border-white/50 focus:ring-1 focus:ring-white/20 focus:outline-none transition"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-white/70 mb-2">
                        Жанр музыки *
                      </label>
                      <input
                        type="text"
                        value={genre}
                        onChange={(e) => setGenre(e.target.value)}
                        placeholder="Введите свой жанр (например: Phonk, Trap, Cloud Rap)"
                        required
                        className="w-full px-4 py-3 rounded-xl bg-black/40 border border-white/10 text-white text-sm focus:border-white/50 focus:ring-1 focus:ring-white/20 focus:outline-none transition"
                      />
                      <div className="flex flex-wrap gap-1.5 mt-2">
                        {genres.filter((g) => g !== "Другой").map((g) => (
                          <button
                            key={g}
                            type="button"
                            onClick={() => setGenre(g)}
                            className={`px-2.5 py-1 rounded-full text-[11px] border transition ${genre === g ? "bg-white text-black border-white font-bold" : "bg-black/40 text-white/70 border-white/10 hover:border-white/30"}`}
                          >
                            {g}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-white/70 mb-2">
                        Версия трека
                      </label>
                      <input
                        type="text"
                        value={version}
                        onChange={(e) => setVersion(e.target.value)}
                        placeholder="Оригинал, Slowed, Sped Up..."
                        className="w-full px-4 py-3 rounded-xl bg-black/40 border border-white/10 text-white text-sm focus:border-white/50 focus:ring-1 focus:ring-white/20 focus:outline-none transition"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* ================= STEP 2: ФАЙЛЫ И ССЫЛКИ ================= */}
              {currentStep === 2 && (
                <div className="space-y-5 animate-in fade-in duration-300">
                  <div className="p-4 rounded-2xl bg-neon/10 border border-neon/30 text-xs leading-relaxed text-white/80">
                    <p className="font-semibold text-whiteSoft mb-1">CXRNER MUSIC 4.0 — Передача материалов:</p>
                    <ul className="list-disc pl-4 space-y-1 text-white/70">
                      <li>Обложка: строго <strong>JPG 3000×3000 px</strong> до 20 МБ без сжатия.</li>
                      <li>Аудио: <strong>WAV 44100 Hz / 16 bit / Stereo</strong>.</li>
                      <li>Доказательства авторства: скриншот проекта в DAW (PNG/JPG).</li>
                    </ul>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setTransferMethod("cloud")}
                      className={`p-3 rounded-xl border text-xs font-bold transition ${transferMethod === "cloud" ? "border-white bg-white/10 text-white" : "border-white/10 bg-black/40 text-white/60"}`}
                    >
                      ☁️ Облачная папка (GDrive / Яндекс)
                    </button>
                    <button
                      type="button"
                      onClick={() => setTransferMethod("telegram")}
                      className={`p-3 rounded-xl border text-xs font-bold transition ${transferMethod === "telegram" ? "border-white bg-white/10 text-white" : "border-white/10 bg-black/40 text-white/60"}`}
                    >
                      📤 Прямая загрузка оригиналов
                    </button>
                  </div>

                  {uploadMsg && (
                    <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
                      {uploadMsg}
                    </div>
                  )}

                  {transferMethod === "telegram" && (
                    <div className="space-y-4 p-4 rounded-2xl bg-black/40 border border-white/10">
                      <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-white/70 mb-2">
                          Обложка (JPG 3000×3000 px) *
                        </label>
                        <input
                          type="file"
                          accept="image/jpeg"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) uploadValidatedFile(f, "cover");
                          }}
                          className="w-full text-xs text-white/80 file:mr-3 file:py-2 file:px-4 file:rounded-full file:border-0 file:bg-white/10 file:text-white"
                        />
                      </div>

                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold uppercase tracking-wider text-white/70">Треклист и WAV-файлы</span>
                          {releaseType !== "single" && (
                            <button
                              type="button"
                              onClick={() => setTracks4((p) => [...p, { title: "", version: "Original", explicit: false, is_instrumental: false }])}
                              className="px-3 py-1 rounded-full bg-white/10 text-[11px] text-white hover:bg-white/20"
                            >
                              + Добавить трек
                            </button>
                          )}
                        </div>
                        {(releaseType === "single" ? tracks4.slice(0, 1) : tracks4).map((t, idx) => (
                          <div key={idx} className="p-3 rounded-xl bg-black/50 border border-white/10 space-y-2">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <input
                                type="text"
                                value={t.title || (idx === 0 ? trackName : "")}
                                onChange={(e) => setTracks4((p) => p.map((x, i) => (i === idx ? { ...x, title: e.target.value } : x)))}
                                placeholder={`Название трека №${idx + 1}`}
                                className="px-3 py-2 rounded-lg bg-black/60 border border-white/10 text-xs text-white"
                              />
                              <select
                                value={t.version}
                                onChange={(e) => setTracks4((p) => p.map((x, i) => (i === idx ? { ...x, version: e.target.value } : x)))}
                                className="px-3 py-2 rounded-lg bg-black/60 border border-white/10 text-xs text-white"
                              >
                                <option value="Original">Original</option>
                                <option value="Remix">Remix</option>
                                <option value="Slowed">Slowed</option>
                                <option value="Speed Up">Speed Up</option>
                                <option value="Instrumental">Instrumental</option>
                              </select>
                            </div>
                            <input
                              type="file"
                              accept=".wav,audio/wav"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) uploadValidatedFile(f, "wav", idx);
                              }}
                              className="w-full text-xs text-white/70 file:mr-3 file:py-1.5 file:px-3 file:rounded-full file:border-0 file:bg-white/10 file:text-white"
                            />
                            <div className="flex flex-wrap gap-4 text-[11px] text-white/75 pt-1">
                              <label className="flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={t.explicit}
                                  onChange={(e) => setTracks4((p) => p.map((x, i) => (i === idx ? { ...x, explicit: e.target.checked } : x)))}
                                />
                                Explicit (18+)
                              </label>
                              <label className="flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={t.is_instrumental}
                                  onChange={(e) => setTracks4((p) => p.map((x, i) => (i === idx ? { ...x, is_instrumental: e.target.checked } : x)))}
                                />
                                Инструментал (без вокала)
                              </label>
                            </div>
                            {t.wav_status && <p className="text-[11px] text-emerald-300">{t.wav_status}</p>}
                          </div>
                        ))}
                      </div>

                      <div>
                        <label className="block text-xs font-bold uppercase tracking-wider text-white/70 mb-2">
                          Скриншот проекта DAW (доказательство авторства PNG/JPG)
                        </label>
                        <input
                          type="file"
                          accept="image/png,image/jpeg"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) uploadValidatedFile(f, "proof");
                          }}
                          className="w-full text-xs text-white/80 file:mr-3 file:py-2 file:px-4 file:rounded-full file:border-0 file:bg-white/10 file:text-white"
                        />
                      </div>
                    </div>
                  )}

                  {/* Pro Audio Ingestion & Local Waveform Diagnostics */}
                  <div className="p-4 sm:p-5 rounded-2xl border border-[#B46BFF]/30 bg-[#160B28]/40 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-[#D9D9E2]">
                        <Activity className="w-4 h-4 text-[#B46BFF] animate-pulse" />
                        <span>Экспресс-анализ мастер-файла</span>
                      </div>
                      <span className="font-mono text-[10px] text-[#B46BFF] uppercase tracking-widest">
                        {audioMeta ? "✓ ПРОВЕРЕН" : "ОПЦИОНАЛЬНО"}
                      </span>
                    </div>

                    <div className="relative border border-dashed border-white/20 hover:border-[#B46BFF]/60 rounded-xl p-4 text-center transition bg-black/30 group">
                      <input
                        type="file"
                        accept="audio/*,.wav,.flac,.mp3"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) handleAudioFileInspect(file);
                        }}
                        className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                      />
                      {audioMeta ? (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between text-left text-xs font-mono">
                            <span className="text-white font-bold truncate max-w-[200px] sm:max-w-xs">{audioMeta.fileName}</span>
                            <span className="text-[#B46BFF]">{audioMeta.duration} • {audioMeta.sampleRate / 1000} kHz</span>
                          </div>
                          <canvas
                            ref={waveformCanvasRef}
                            width={500}
                            height={48}
                            className="w-full h-12 rounded-lg bg-black/60 border border-white/10"
                          />
                          <p className="font-mono text-[10px] text-emerald-400 text-left">
                            ✓ Аудиопоток декодирован: {audioMeta.channels === 2 ? "Stereo" : "Mono"} • {audioMeta.sampleRate} Hz
                          </p>
                        </div>
                      ) : (
                        <div className="flex flex-col items-center justify-center py-2 text-[#D9D9E2]/60 group-hover:text-white transition">
                          <FileAudio className="w-7 h-7 text-[#B46BFF] mb-1.5" />
                          <p className="font-mono text-xs text-white">Перетащите WAV / FLAC сюда для проверки параметров</p>
                          <p className="font-mono text-[10px] text-[#D9D9E2]/50 mt-0.5">Локальная визуализация формы волны и битрейта без отправки на сервер</p>
                        </div>
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-white/70 mb-2">
                      Ссылка на файлы (Аудио WAV + скриншот DAW) *
                    </label>
                    <input
                      type="url"
                      value={filesLink}
                      onChange={(e) => setFilesLink(e.target.value)}
                      placeholder="https://disk.yandex.ru/d/... или Google Drive"
                      required={transferMethod === "cloud"}
                      className="w-full px-4 py-3 rounded-xl bg-black/40 border border-white/10 text-white text-sm focus:border-white/50 focus:ring-1 focus:ring-white/20 focus:outline-none transition"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-white/70 mb-2">
                      Ссылка на обложку (3000x3000px, JPG/PNG)
                    </label>
                    <input
                      type="url"
                      value={coverLink}
                      onChange={(e) => setCoverLink(e.target.value)}
                      placeholder="Ссылка на файл обложки (или приложите в общую папку)"
                      className="w-full px-4 py-3 rounded-xl bg-black/40 border border-white/10 text-white text-sm focus:border-white/50 focus:ring-1 focus:ring-white/20 focus:outline-none transition"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-white/70 mb-2">
                      Ссылка на карточку Яндекс Музыки (если уже есть)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={yandexCardLink}
                        onChange={(e) => setYandexCardLink(e.target.value)}
                        placeholder="https://music.yandex.ru/artist/... или нажмите кнопку справа"
                        className="w-full px-4 py-3 rounded-xl bg-black/40 border border-white/10 text-white text-sm focus:border-white/50 focus:ring-1 focus:ring-white/20 focus:outline-none transition"
                      />
                      <button
                        type="button"
                        onClick={() => setYandexCardLink("Создать новую карточку")}
                        className="px-3 py-2 rounded-xl border border-white/20 bg-white/5 text-xs text-white whitespace-nowrap hover:bg-white/10"
                      >
                        🆕 Новая карточка
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* ================= STEP 3: ДЕТАЛИ И МОДЕРАЦИЯ ================= */}
              {currentStep === 3 && (
                <div className="space-y-5 animate-in fade-in duration-300">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-white/70 mb-2">
                        Наличие текста в треке
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setHasWords("yes")}
                          className={`py-3 rounded-xl text-xs font-semibold border transition ${
                            hasWords === "yes"
                              ? "border-white bg-white/15 text-white"
                              : "border-white/10 bg-black/30 text-white/60"
                          }`}
                        >
                          Да, есть вокал
                        </button>
                        <button
                          type="button"
                          onClick={() => setHasWords("no")}
                          className={`py-3 rounded-xl text-xs font-semibold border transition ${
                            hasWords === "no"
                              ? "border-white bg-white/15 text-white"
                              : "border-white/10 bg-black/30 text-white/60"
                          }`}
                        >
                          Инструментал
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold uppercase tracking-wider text-white/70 mb-2">
                        Ненормативная лексика (Explicit)
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setHasExplicit("no")}
                          className={`py-3 rounded-xl text-xs font-semibold border transition ${
                            hasExplicit === "no"
                              ? "border-white bg-white/15 text-white"
                              : "border-white/10 bg-black/30 text-white/60"
                          }`}
                        >
                          Нет (Clean)
                        </button>
                        <button
                          type="button"
                          onClick={() => setHasExplicit("yes")}
                          className={`py-3 rounded-xl text-xs font-semibold border transition ${
                            hasExplicit === "yes"
                              ? "border-white bg-white/15 text-white"
                              : "border-white/10 bg-black/30 text-white/60"
                          }`}
                        >
                          Да (Explicit 18+)
                        </button>
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-white/70 mb-2">
                      Желаемая дата релиза (рекомендуем за 2-3 недели для промо)
                    </label>
                    <input
                      type="date"
                      value={releaseDate}
                      onChange={(e) => setReleaseDate(e.target.value)}
                      className="w-full px-4 py-3 rounded-xl bg-black/40 border border-white/10 text-white text-sm focus:border-white/50 focus:ring-1 focus:ring-white/20 focus:outline-none transition"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-white/70 mb-2">
                      Язык метаданных
                    </label>
                    <select
                      value={metaLang}
                      onChange={(e) => setMetaLang(e.target.value)}
                      className="w-full px-4 py-3 rounded-xl bg-black/60 border border-white/10 text-white text-sm"
                    >
                      <option value="Русский">Русский</option>
                      <option value="English">English</option>
                      <option value="Instrumental">Instrumental</option>
                    </select>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-white/70">Авторы релиза</span>
                      <button
                        type="button"
                        onClick={() => {
                          const fio = artistFullName.trim() || artistName.trim();
                          if (!fio) return;
                          setComposer(fio);
                          setLyricist(fio);
                          setProducer(fio);
                        }}
                        className="px-3 py-1 rounded-full bg-white/10 text-[11px] text-white hover:bg-white/20"
                      >
                        ⚡ Я — единственный автор
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <input
                        type="text"
                        value={composer}
                        onChange={(e) => setComposer(e.target.value)}
                        placeholder="ФИО композитора"
                        className="px-3 py-2.5 rounded-xl bg-black/40 border border-white/10 text-white text-xs"
                      />
                      <input
                        type="text"
                        value={lyricist}
                        onChange={(e) => setLyricist(e.target.value)}
                        placeholder="ФИО автора слов"
                        className="px-3 py-2.5 rounded-xl bg-black/40 border border-white/10 text-white text-xs"
                      />
                      <input
                        type="text"
                        value={producer}
                        onChange={(e) => setProducer(e.target.value)}
                        placeholder="ФИО продюсера"
                        className="px-3 py-2.5 rounded-xl bg-black/40 border border-white/10 text-white text-xs"
                      />
                    </div>
                  </div>

                  <div className="p-4 rounded-2xl bg-black/40 border border-white/10 space-y-2">
                    <p className="text-xs font-bold uppercase tracking-wider text-white/70">Использование искусственного интеллекта (ИИ)</p>
                    <div className="grid grid-cols-2 gap-2 text-xs text-white/80">
                      <label className="flex items-center gap-2"><input type="checkbox" checked={aiUsage.processing} onChange={(e) => setAiUsage((p) => ({ ...p, processing: e.target.checked }))} /> ИИ в обработке</label>
                      <label className="flex items-center gap-2"><input type="checkbox" checked={aiUsage.vocals} onChange={(e) => setAiUsage((p) => ({ ...p, vocals: e.target.checked }))} /> ИИ в вокале</label>
                      <label className="flex items-center gap-2"><input type="checkbox" checked={aiUsage.beatmaking} onChange={(e) => setAiUsage((p) => ({ ...p, beatmaking: e.target.checked }))} /> ИИ при создании бита</label>
                      <label className="flex items-center gap-2"><input type="checkbox" checked={aiUsage.full_generation} onChange={(e) => setAiUsage((p) => ({ ...p, full_generation: e.target.checked }))} /> Полная генерация ИИ</label>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-white/70 mb-2">
                      Промо-описание для редакторов стримингов
                    </label>
                    <textarea
                      rows={3}
                      value={promoText}
                      onChange={(e) => setPromoText(e.target.value)}
                      placeholder="О чем этот трек, какое настроение, история создания, где планируется продвижение..."
                      className="w-full px-4 py-3 rounded-xl bg-black/40 border border-white/10 text-white text-sm focus:border-white/50 focus:ring-1 focus:ring-white/20 focus:outline-none transition resize-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-white/70 mb-2">
                      Комментарий для команды лейбла
                    </label>
                    <input
                      type="text"
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      placeholder="Особые пожелания или примечания"
                      className="w-full px-4 py-3 rounded-xl bg-black/40 border border-white/10 text-white text-sm focus:border-white/50 focus:ring-1 focus:ring-white/20 focus:outline-none transition"
                    />
                  </div>
                </div>
              )}

              {/* ================= STEP 4: КОНТАКТЫ И ПРОВЕРКА ================= */}
              {currentStep === 4 && (
                <div className="space-y-5 animate-in fade-in duration-300">
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-white/70 mb-2">
                      Ваш контактный Telegram *
                    </label>
                    <div className="relative">
                      <Send className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-white/40" />
                      <input
                        type="text"
                        value={contactTelegram}
                        onChange={(e) => setContactTelegram(e.target.value)}
                        placeholder="@username"
                        required
                        className="w-full pl-10 pr-4 py-3 rounded-xl bg-black/40 border border-white/10 text-white text-sm focus:border-white/50 focus:ring-1 focus:ring-white/20 focus:outline-none transition"
                      />
                    </div>
                    <p className="text-[11px] text-white/50 mt-1">
                      Модератор свяжется с вами по этому никнейму при необходимости правок.
                    </p>
                  </div>

                  {/* Summary Card */}
                  <div className="p-4 rounded-2xl bg-black/50 border border-white/10 space-y-2 text-xs">
                    <p className="font-bold uppercase tracking-wider text-white mb-2">Итоговая проверка анкеты:</p>
                    <div className="grid grid-cols-2 gap-2 text-white/70">
                      <div>Артист: <strong className="text-white">{artistName}</strong></div>
                      <div>Название: <strong className="text-white">{trackName}</strong></div>
                      <div>Тип: <strong className="text-white">{releaseType === "single" ? "Сингл" : "Альбом"}</strong></div>
                      <div>Жанр: <strong className="text-white">{genre}</strong></div>
                      <div>Дата релиза: <strong className="text-white">{releaseDate || "Как можно скорее"}</strong></div>
                      <div>Explicit: <strong className="text-white">{hasExplicit === "yes" ? "Да" : "Нет"}</strong></div>
                    </div>
                  </div>

                  {/* Agreement Checkbox */}
                  <label className="flex items-start gap-3 cursor-pointer pt-2">
                    <input
                      type="checkbox"
                      checked={agreementChecked}
                      onChange={(e) => setAgreementChecked(e.target.checked)}
                      className="mt-1 w-4 h-4 rounded border-white/20 bg-black text-white focus:ring-neon"
                    />
                    <span className="text-xs text-white/65 leading-relaxed">
                      Я подтверждаю, что обладаю полными авторскими правами на аудиоматериал, и согласен с условиями{" "}
                      <Link href="/offer" target="_blank" className="text-neutral-300 underline hover:text-white">
                        Публичной оферты лейбла 70/30
                      </Link>.
                    </span>
                  </label>
                </div>
              )}

              {/* Navigation Controls */}
              <div className="flex items-center justify-between pt-6 border-t border-white/10">
                {currentStep > 1 ? (
                  <button
                    type="button"
                    onClick={prevStep}
                    disabled={loading}
                    className="btn-void-ghost inline-flex items-center gap-1.5 px-5 py-2.5 rounded-full border border-white/20 font-mono text-xs uppercase tracking-wider text-neutral-300 hover:text-white transition"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Назад
                  </button>
                ) : (
                  <div />
                )}

                {currentStep < 4 ? (
                  <button
                    type="button"
                    onClick={nextStep}
                    className="btn-void-primary inline-flex items-center gap-1.5 px-7 py-3 rounded-full font-mono font-bold text-xs uppercase tracking-widest shadow-[0_0_20px_rgba(255,255,255,0.15)] active:scale-95 transition"
                  >
                    <span>Продолжить</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={loading}
                    className="btn-void-primary inline-flex items-center gap-2 px-8 py-3.5 rounded-full font-mono font-bold text-xs sm:text-sm uppercase tracking-widest shadow-[0_0_25px_rgba(255,255,255,0.2)] active:scale-95 transition disabled:opacity-50 disabled:pointer-events-none"
                  >
                    {loading ? (
                      <>
                        <span className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
                        <span>Отправка заявки...</span>
                      </>
                    ) : (
                      <>
                        <span>Отправить релиз на модерацию</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                )}
              </div>
            </form>

            <div className="mt-8">
              <SoundScannerLab />
            </div>
          </div>
        )}
      </Container>
    </div>
  );
}
