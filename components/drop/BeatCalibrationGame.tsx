"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { Activity, CheckCircle2, Play, RotateCcw, Sparkles } from "lucide-react";
import { isSfxEnabled, playClickSound } from "@/lib/soundFX";

interface BeatCalibrationGameProps {
  isLoggedIn: boolean;
  alreadyClaimedToday: boolean;
  onClaimSuccess: (awardedCxp: number, newBalance: number) => void;
  onRequireLogin: () => void;
}

const TOTAL_BEATS = 5;

function playSynthTone(freq: number, ok: boolean) {
  if (typeof window === "undefined" || !isSfxEnabled()) return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = ok ? "triangle" : "sawtooth";
    const now = ctx.currentTime;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(ok ? freq * 1.25 : freq * 0.72, now + 0.14);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.19);
    setTimeout(() => ctx.close().catch(() => {}), 260);
  } catch {}
}

export default function BeatCalibrationGame({
  isLoggedIn,
  alreadyClaimedToday,
  onClaimSuccess,
  onRequireLogin,
}: BeatCalibrationGameProps) {
  const [phase, setPhase] = useState<"idle" | "playing" | "saving" | "done">("idle");
  const [round, setRound] = useState(1);
  const [score, setScore] = useState(0);
  const [cursorPos, setCursorPos] = useState(10); // 0..100
  const [targetStart, setTargetStart] = useState(40);
  const [targetWidth, setTargetWidth] = useState(24);
  const [lastFeedback, setLastFeedback] = useState<"hit" | "miss" | null>(null);
  const [resultInfo, setResultInfo] = useState<{
    awardedCxp: number;
    score: number;
    practiceOnly?: boolean;
  } | null>(null);

  const cursorRef = useRef(10);
  const dirRef = useRef(1);
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number>(0);

  const stopLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (phase !== "playing") {
      stopLoop();
      return;
    }

    lastTsRef.current = performance.now();
    // Speed scales gently per round so round 5 feels exciting
    const speedPerSec = 95 + round * 22;

    const tick = (now: number) => {
      const dt = Math.min((now - lastTsRef.current) / 1000, 0.05);
      lastTsRef.current = now;
      let next = cursorRef.current + dirRef.current * speedPerSec * dt;
      if (next >= 96) {
        next = 96;
        dirRef.current = -1;
      } else if (next <= 4) {
        next = 4;
        dirRef.current = 1;
      }
      cursorRef.current = next;
      setCursorPos(next);
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return stopLoop;
  }, [phase, round, stopLoop]);

  const startSession = () => {
    if (!isLoggedIn) {
      onRequireLogin();
      return;
    }
    playClickSound();
    cursorRef.current = 8;
    dirRef.current = 1;
    setCursorPos(8);
    setTargetStart(36 + Math.floor(Math.random() * 14));
    setTargetWidth(26);
    setRound(1);
    setScore(0);
    setLastFeedback(null);
    setResultInfo(null);
    setPhase("playing");
  };

  const finishGame = async (finalScore: number) => {
    stopLoop();
    if (alreadyClaimedToday) {
      setResultInfo({ awardedCxp: 0, score: finalScore, practiceOnly: true });
      setPhase("done");
      return;
    }

    setPhase("saving");
    try {
      const res = await fetch("/api/cabinet/drop/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "beat_calibration", score: finalScore }),
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setResultInfo({ awardedCxp: data.awardedCxp, score: finalScore });
        onClaimSuccess(data.awardedCxp, data.newBalance);
      } else {
        setResultInfo({ awardedCxp: 0, score: finalScore, practiceOnly: true });
      }
    } catch {
      setResultInfo({ awardedCxp: 0, score: finalScore, practiceOnly: true });
    } finally {
      setPhase("done");
    }
  };

  const handleHit = () => {
    if (phase !== "playing") return;
    const pos = cursorRef.current;
    const isHit = pos >= targetStart && pos <= targetStart + targetWidth;
    const nextScore = score + (isHit ? 1 : 0);
    setScore(nextScore);
    setLastFeedback(isHit ? "hit" : "miss");

    const chords = [523.25, 587.33, 659.25, 783.99, 880];
    playSynthTone(isHit ? chords[(round - 1) % chords.length] : 220, isHit);

    if (round >= TOTAL_BEATS) {
      void finishGame(nextScore);
      return;
    }

    const nextRound = round + 1;
    const nextW = Math.max(17, 26 - nextRound * 2);
    const nextStart = 18 + Math.floor(Math.random() * (64 - nextW));
    setTargetWidth(nextW);
    setTargetStart(nextStart);
    setRound(nextRound);
  };

  return (
    <div className="cxr-panel rounded-3xl p-5 sm:p-7 border border-sky-300/20 bg-gradient-to-br from-[#09101D]/85 via-[#070510]/90 to-[#110820]/85 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-sky-400/12 border border-sky-300/25 font-mono text-[10px] uppercase tracking-widest text-sky-200 font-semibold">
            <Activity className="w-3.5 h-3.5 text-sky-300" />
            <span>Студийный Бит-Скан · Мини-игра</span>
          </div>
          <h3 className="font-display font-black text-lg sm:text-xl text-white">
            Поймай 5 импульсов частоты — забери до +40 CXP
          </h3>
          <p className="text-xs text-white/65 font-sans">
            Нажимай кнопку в момент, когда маркер проходит подсвеченную зону. Базовая награда +15 CXP, каждое точное попадание добавляет +5 CXP (1 раз в сутки).
          </p>
        </div>

        <div className="shrink-0">
          {alreadyClaimedToday ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 font-mono text-[10px] font-bold uppercase text-emerald-300">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Выполнено сегодня
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-500/15 border border-amber-400/35 font-mono text-[10px] font-bold uppercase text-amber-200">
              <Sparkles className="w-3.5 h-3.5" />
              Доступно: +15..40 CXP
            </span>
          )}
        </div>
      </div>

      {/* Interactive Rhythm Track */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[#05040A]/80 border border-white/10 space-y-4">
        <div className="flex items-center justify-between font-mono text-[11px]">
          <span className="text-white/60">
            ТАКТ: <strong className="text-white">{phase === "idle" ? 0 : round}/{TOTAL_BEATS}</strong>
          </span>
          <span className="text-sky-300 font-bold">
            ПОПАДАНИЯ: {score}/{TOTAL_BEATS}
          </span>
        </div>

        {/* Calibration Bar */}
        <div className="relative h-12 rounded-2xl bg-white/[0.04] border border-white/12 overflow-hidden select-none">
          {/* Grid ticks */}
          <div className="absolute inset-0 flex justify-between px-4 opacity-20 pointer-events-none">
            {Array.from({ length: 9 }).map((_, idx) => (
              <div key={idx} className="w-px h-full bg-white/40" />
            ))}
          </div>

          {/* Target Beat Zone */}
          <div
            className="absolute inset-y-1.5 rounded-xl border border-sky-300/60 bg-gradient-to-r from-sky-400/20 via-violet-400/30 to-sky-400/20 transition-all duration-200"
            style={{
              left: `${targetStart}%`,
              width: `${targetWidth}%`,
            }}
          >
            <div className="w-full h-full flex items-center justify-center font-mono text-[9px] font-bold text-sky-200 uppercase tracking-widest">
              BEAT
            </div>
          </div>

          {/* Moving Needle */}
          <div
            className={`absolute inset-y-0 w-1.5 -ml-[3px] rounded-full transition-colors ${
              lastFeedback === "hit"
                ? "bg-emerald-300 shadow-[0_0_18px_#6EE7B7]"
                : lastFeedback === "miss"
                ? "bg-rose-400 shadow-[0_0_16px_#FB7185]"
                : "bg-white shadow-[0_0_16px_#FFFFFF]"
            }`}
            style={{ left: `${cursorPos}%` }}
          />
        </div>

        {/* Control Row */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
          {phase === "idle" && (
            <button
              type="button"
              onClick={startSession}
              className="w-full sm:w-auto btn-energy px-7 py-3 rounded-full font-display text-xs uppercase font-black tracking-wider text-white flex items-center justify-center gap-2 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{alreadyClaimedToday ? "Тренировка ритма" : "Запустить калибровку (+15..40 CXP)"}</span>
            </button>
          )}

          {phase === "playing" && (
            <button
              type="button"
              onClick={handleHit}
              className="w-full py-3.5 rounded-full bg-gradient-to-r from-sky-400 to-violet-500 text-[#05040A] font-display text-sm uppercase font-black tracking-wider shadow-[0_0_28px_rgba(125,211,252,0.4)] active:scale-[0.98] transition cursor-pointer"
            >
              ПОЙМАТЬ ИМПУЛЬС ({round}/{TOTAL_BEATS})
            </button>
          )}

          {phase === "saving" && (
            <div className="w-full text-center font-mono text-xs text-sky-200 py-2">
              Фиксируем результат и начисляем CXP...
            </div>
          )}

          {phase === "done" && resultInfo && (
            <div className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="font-mono text-xs text-white">
                Результат: <strong className="text-sky-300">{resultInfo.score}/{TOTAL_BEATS}</strong>{" "}
                {resultInfo.awardedCxp > 0 ? (
                  <span className="text-emerald-300 font-bold">
                    · Начислено +{resultInfo.awardedCxp} CXP!
                  </span>
                ) : (
                  <span className="text-white/55">
                    · Тренировочный прогон (награда уже получена сегодня)
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={startSession}
                className="px-5 py-2 rounded-full border border-white/15 bg-white/[0.06] hover:bg-white/12 font-mono text-xs text-white inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Ещё раз (тренировка)</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
