"use client";

import { useState } from "react";
import { X, ArrowRight, ArrowLeft, Check, Sparkles, Boxes, Coins, ShieldCheck, Layers, Eye } from "lucide-react";

interface OnboardingTourModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function OnboardingTourModal({
  isOpen,
  onClose,
}: OnboardingTourModalProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [dontShowAgain, setDontShowAgain] = useState(true);

  if (!isOpen) return null;

  const tourSteps = [
    {
      title: "Добро пожаловать в CXRNER DROP",
      subtitle: "ШАГ 1 ИЗ 5 · СМЫСЛ ИГРЫ",
      text: "CXRNER DROP — официальная игра лейбла CXRNER MUSIC без реальных вложений. Ты зарабатываешь CXP за активность, открываешь 3D-кейсы и выигрываешь реальные бонусы для своих релизов.",
      icon: Boxes,
      color: "#8B5CF6",
    },
    {
      title: "Откуда брать CXP на кейсы",
      subtitle: "ШАГ 2 ИЗ 5 · ЛЁГКИЙ ЗАРАБОТОК",
      text: "Каждый день забирай Ежедневный Скан (+15..+75 CXP), играй в мини-игру «Студийный Бит-Скан» (+15..+40 CXP) и активируй промокоды вроде WINTER27 во вкладке «Заработок CXP».",
      icon: Coins,
      color: "#7DD3FC",
    },
    {
      title: "Гарант редкости и Синтез 5→1",
      subtitle: "ШАГ 3 ИЗ 5 · ЧЕСТНАЯ МЕХАНИКА",
      text: "Каждые 5 кейсов гарантированно дают Rare+, а каждые 10 — Epic+. Лишние дубликаты можно распылить в CXP в 1 клик или объединить 5 штук в предмет уровнем выше.",
      icon: ShieldCheck,
      color: "#F59E0B",
    },
    {
      title: "4 реальных ваучера лейбла",
      subtitle: "ШАГ 4 ИЗ 5 · ГЛАВНЫЕ ПРИЗЫ",
      text: "Внутри кейсов спрятаны: бесплатная обложка от @kazumaiq, быстрый питчинг за 24ч, повышенная ставка роялти 85/15 и промо-слот на витрине CXRNER MUSIC.",
      icon: Sparkles,
      color: "#EC4899",
    },
    {
      title: "Витрина в твоём CXRNER ID",
      subtitle: "ШАГ 5 ИЗ 5 · ПРОФИЛЬ И ТОП",
      text: "Закрепляй до 6 редких находок на публичном профиле /profile/:username, забирай бонусы за 3, 6, 10 и 15 уникальных предметов и поднимайся в Зале Славы.",
      icon: Eye,
      color: "#A855F7",
    },
  ];

  const current = tourSteps[stepIndex];
  const Icon = current.icon;

  const handleFinish = () => {
    if (dontShowAgain && typeof window !== "undefined") {
      window.localStorage.setItem("cxrner_drop_onboarded", "true");
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-xl animate-fade-in">
      <div className="relative w-full max-w-xl rounded-3xl border border-[#B46BFF]/45 bg-[#090611] p-6 sm:p-8 shadow-[0_0_80px_rgba(135,55,255,0.35)] space-y-6">
        {/* Ambient Top Glow */}
        <div
          className="absolute top-0 left-1/2 -translate-x-1/2 w-80 h-28 blur-3xl pointer-events-none"
          style={{
            background: `radial-gradient(circle, ${current.color}40, transparent 70%)`,
          }}
        />

        {/* Header */}
        <div className="flex items-start justify-between gap-4 relative z-10">
          <div className="space-y-1">
            <span
              className="font-mono text-[10px] uppercase tracking-widest font-bold"
              style={{ color: current.color }}
            >
              {current.subtitle}
            </span>
            <h2 className="font-display font-black text-xl sm:text-2xl uppercase tracking-tight text-white">
              {current.title}
            </h2>
          </div>
          <button
            onClick={handleFinish}
            className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white/70 hover:text-white transition shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Step Visual Art / Icon Card */}
        <div className="relative p-8 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-col items-center justify-center text-center space-y-4">
          <div
            className="w-16 h-16 rounded-2xl flex items-center justify-center border shadow-xl"
            style={{
              backgroundColor: `${current.color}20`,
              borderColor: `${current.color}60`,
              color: current.color,
              boxShadow: `0 0 30px ${current.color}40`,
            }}
          >
            <Icon className="w-8 h-8" />
          </div>

          <p className="text-xs sm:text-sm text-[#D9D9E2]/90 leading-relaxed max-w-md font-sans">
            {current.text}
          </p>

          {/* Dots Indicator */}
          <div className="flex items-center gap-1.5 pt-2">
            {tourSteps.map((_, idx) => (
              <span
                key={idx}
                className="h-1.5 rounded-full transition-all duration-300"
                style={{
                  width: idx === stepIndex ? "24px" : "6px",
                  backgroundColor: idx === stepIndex ? current.color : "rgba(255,255,255,0.2)",
                }}
              />
            ))}
          </div>
        </div>

        {/* Don't show again toggle */}
        <label className="flex items-center gap-2.5 text-xs text-[#D9D9E2]/70 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={dontShowAgain}
            onChange={(e) => setDontShowAgain(e.target.checked)}
            className="rounded border-white/30 bg-black/60 text-[#8737FF] focus:ring-0 w-4 h-4 cursor-pointer"
          />
          <span>Больше не показывать обучение при входе</span>
        </label>

        {/* Navigation Buttons */}
        <div className="flex items-center justify-between gap-3 pt-2">
          {stepIndex > 0 ? (
            <button
              onClick={() => setStepIndex((prev) => prev - 1)}
              className="px-4 py-2.5 rounded-full border border-white/15 bg-white/[0.04] hover:bg-white/10 font-mono text-xs uppercase tracking-wider text-[#D9D9E2] flex items-center gap-1.5 transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Назад</span>
            </button>
          ) : (
            <div />
          )}

          {stepIndex < tourSteps.length - 1 ? (
            <button
              onClick={() => setStepIndex((prev) => prev + 1)}
              className="btn-energy px-6 py-2.5 rounded-full font-sans text-xs uppercase font-bold tracking-wider text-white flex items-center gap-2 shadow-[0_0_20px_rgba(135,55,255,0.4)]"
            >
              <span>Далее</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              onClick={handleFinish}
              className="btn-energy px-7 py-2.5 rounded-full font-sans text-xs uppercase font-bold tracking-wider text-white shadow-[0_0_25px_rgba(135,55,255,0.5)] flex items-center gap-2 cursor-pointer"
            >
              <span>Начать игру</span>
              <Check className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
