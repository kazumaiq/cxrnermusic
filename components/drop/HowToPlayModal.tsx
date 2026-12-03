"use client";

import { X, Coins, Boxes, Layers, Sparkles, Trophy, ArrowRight } from "lucide-react";

interface HowToPlayModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenGetCxp?: () => void;
}

export default function HowToPlayModal({
  isOpen,
  onClose,
  onOpenGetCxp,
}: HowToPlayModalProps) {
  if (!isOpen) return null;

  const steps = [
    {
      step: "01",
      title: "Зарабатывай CXP без доната",
      desc: "Забирай ежедневный скан (+15..+75 CXP), играй в Студийный Бит-Скан (+15..+40 CXP в день), выполняй задания профиля CXRNER ID и активируй промокоды.",
      icon: Coins,
      color: "#7DD3FC",
    },
    {
      step: "02",
      title: "Открывай кейсы с гарантом",
      desc: "Выбирай Case 001 Archive, Case 002 Black Specimen или Case 003 Chrome Age. Каждые 5 открытий гарантированно дают Rare+, каждые 10 — Epic+.",
      icon: Boxes,
      color: "#A855F7",
    },
    {
      step: "03",
      title: "Собирай коллекцию и делай Синтез 5→1",
      desc: "Забирай крупные бонусы CXP за 3, 6, 10 и 15 уникальных образцов. Лишние дубликаты можно в 1 клик распылить в CXP или объединить 5 штук в более редкий предмет.",
      icon: Layers,
      color: "#EC4899",
    },
    {
      step: "04",
      title: "Выставляй витрину CXRNER ID",
      desc: "Закрепи до 6 лучших артефактов на публичной странице своего профиля /profile/:username и поднимайся в Зале Славы.",
      icon: Sparkles,
      color: "#F59E0B",
    },
    {
      step: "05",
      title: "Выигрывай реальные ваучеры лейбла",
      desc: "В каждом кейсе спрятаны 4 супер-приза: Бесплатная обложка, Питчинг 24ч, Ставка роялти 85/15 и Промо-слот на витрине CXRNER MUSIC.",
      icon: Trophy,
      color: "#10B981",
    },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xl animate-fade-in">
      <div className="relative w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-3xl border border-white/15 bg-[#070510]/95 p-6 sm:p-8 shadow-[0_24px_80px_rgba(0,0,0,0.85)] space-y-6">
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <span className="font-mono text-[10px] uppercase tracking-widest text-sky-300 font-bold">
              Правила и смысл игры
            </span>
            <h2 className="font-display font-black text-2xl uppercase tracking-tight text-white">
              Как работает CXRNER DROP
            </h2>
            <p className="text-xs text-white/70">
              Браузерная коллекционная игра для артистов и слушателей CXRNER MUSIC. Никакого доната — только внутренняя валюта CXP за активность.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white/70 hover:text-white transition shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Steps List */}
        <div className="space-y-3.5">
          {steps.map((st) => {
            const Icon = st.icon;
            return (
              <div
                key={st.step}
                className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex items-start gap-4 transition hover:border-white/25"
              >
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border"
                  style={{
                    backgroundColor: `${st.color}15`,
                    borderColor: `${st.color}40`,
                    color: st.color,
                  }}
                >
                  <Icon className="w-5 h-5" />
                </div>
                <div className="space-y-1 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      className="font-mono text-[10px] font-bold uppercase tracking-widest"
                      style={{ color: st.color }}
                    >
                      {st.step}
                    </span>
                    <h3 className="font-display font-black text-xs sm:text-sm uppercase tracking-wide text-white">
                      {st.title}
                    </h3>
                  </div>
                  <p className="text-xs text-[#D9D9E2]/80 leading-relaxed font-sans">
                    {st.desc}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Action Button */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
          {onOpenGetCxp && (
            <button
              onClick={() => {
                onClose();
                onOpenGetCxp();
              }}
              className="btn-energy py-3 rounded-full font-sans text-xs uppercase font-bold tracking-wider text-white shadow-[0_0_20px_rgba(135,55,255,0.4)]"
            >
              Получить CXP
            </button>
          )}
          <button
            onClick={onClose}
            className="w-full py-3 rounded-full border border-white/15 bg-white/[0.04] hover:bg-white/10 font-mono text-xs uppercase tracking-wider text-white transition"
          >
            Всё понятно
          </button>
        </div>
      </div>
    </div>
  );
}
