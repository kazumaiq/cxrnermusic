"use client";

import { useState } from "react";
import { Download, Loader2, Sparkles } from "lucide-react";
import QRCode from "qrcode";

export interface StoriesPosterButtonProps {
  title: string;
  subtitle: string;
  coverUrl?: string | null;
  shareUrl: string;
  badgeText?: string;
  accentColor?: string;
  fileName?: string;
  buttonLabel?: string;
  className?: string;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2
): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let currentLine = "";

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word;
    if (ctx.measureText(testLine).width <= maxWidth) {
      currentLine = testLine;
    } else {
      if (currentLine) {
        lines.push(currentLine);
        if (lines.length >= maxLines) break;
        currentLine = word;
      } else {
        lines.push(word.slice(0, 18) + "…");
        if (lines.length >= maxLines) break;
        currentLine = "";
      }
    }
  }
  if (currentLine && lines.length < maxLines) {
    lines.push(currentLine);
  }
  if (lines.length === maxLines && words.join(" ").length > lines.join(" ").length + 2) {
    lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + "…";
  }
  return lines;
}

export default function StoriesPosterButton({
  title,
  subtitle,
  coverUrl,
  shareUrl,
  badgeText = "OUT NOW // CXRNER MUSIC",
  accentColor = "#8737FF",
  fileName = "cxrner-stories-poster.png",
  buttonLabel = "Постер для Stories (9:16)",
  className = "",
}: StoriesPosterButtonProps) {
  const [generating, setGenerating] = useState(false);

  const handleGenerate = async () => {
    if (generating) return;
    setGenerating(true);

    try {
      const W = 1080;
      const H = 1920;
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas context unavailable");

      // 1. Cyber-Dark Background Gradient
      const bgGrad = ctx.createLinearGradient(0, 0, W, H);
      bgGrad.addColorStop(0, "#05040A");
      bgGrad.addColorStop(0.5, "#110824");
      bgGrad.addColorStop(1, "#040308");
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      // Ambient Glow Orbs
      const orb1 = ctx.createRadialGradient(W * 0.5, H * 0.36, 40, W * 0.5, H * 0.36, 560);
      orb1.addColorStop(0, `${accentColor}55`);
      orb1.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = orb1;
      ctx.fillRect(0, 0, W, H);

      const orb2 = ctx.createRadialGradient(W * 0.8, H * 0.82, 20, W * 0.8, H * 0.82, 460);
      orb2.addColorStop(0, "rgba(0, 240, 255, 0.18)");
      orb2.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = orb2;
      ctx.fillRect(0, 0, W, H);

      // Subtle Technical Grid
      ctx.strokeStyle = "rgba(255,255,255,0.035)";
      ctx.lineWidth = 1;
      for (let x = 0; x <= W; x += 72) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
        ctx.stroke();
      }
      for (let y = 0; y <= H; y += 72) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }

      // 2. Top Brand Header + Logo
      const resolvedUrl =
        shareUrl.startsWith("http")
          ? shareUrl
          : `${window.location.origin}${shareUrl.startsWith("/") ? "" : "/"}${shareUrl}`;

      let logoImg: HTMLImageElement | null = null;
      try {
        logoImg = await loadImage(`${window.location.origin}/logo.png`);
      } catch {
        logoImg = null;
      }

      if (logoImg) {
        ctx.save();
        drawRoundedRect(ctx, 88, 96, 84, 84, 22);
        ctx.fillStyle = "rgba(10, 8, 18, 0.9)";
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.2)";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.clip();
        ctx.drawImage(logoImg, 100, 108, 60, 60);
        ctx.restore();
      }

      ctx.fillStyle = "#FFFFFF";
      ctx.font = "900 32px Inter, system-ui, sans-serif";
      ctx.textAlign = "left";
      ctx.fillText("CXRNER MUSIC", logoImg ? 192 : 88, 136);

      ctx.fillStyle = "#22D3EE";
      ctx.font = "700 20px monospace";
      ctx.fillText(badgeText.toUpperCase(), logoImg ? 192 : 88, 170);

      // 3. Cover Art Frame (760x760)
      const coverSize = 760;
      const coverX = (W - coverSize) / 2;
      const coverY = 260;

      // Soft shadow behind cover
      ctx.save();
      ctx.shadowColor = `${accentColor}88`;
      ctx.shadowBlur = 70;
      drawRoundedRect(ctx, coverX, coverY, coverSize, coverSize, 42);
      ctx.fillStyle = "#0E0A1B";
      ctx.fill();
      ctx.restore();

      let coverImg: HTMLImageElement | null = null;
      if (coverUrl) {
        try {
          const absoluteCover = coverUrl.startsWith("http")
            ? coverUrl
            : `${window.location.origin}${coverUrl.startsWith("/") ? "" : "/"}${coverUrl}`;
          coverImg = await loadImage(absoluteCover);
        } catch {
          coverImg = null;
        }
      }

      ctx.save();
      drawRoundedRect(ctx, coverX, coverY, coverSize, coverSize, 42);
      ctx.clip();
      if (coverImg) {
        // Cover-fit crop
        const scale = Math.max(coverSize / coverImg.width, coverSize / coverImg.height);
        const dw = coverImg.width * scale;
        const dh = coverImg.height * scale;
        ctx.drawImage(
          coverImg,
          coverX + (coverSize - dw) / 2,
          coverY + (coverSize - dh) / 2,
          dw,
          dh
        );
      } else {
        const fbGrad = ctx.createLinearGradient(coverX, coverY, coverX + coverSize, coverY + coverSize);
        fbGrad.addColorStop(0, "#1C1036");
        fbGrad.addColorStop(1, "#0B1D2C");
        ctx.fillStyle = fbGrad;
        ctx.fillRect(coverX, coverY, coverSize, coverSize);
        ctx.fillStyle = "rgba(255,255,255,0.85)";
        ctx.font = "900 220px Inter, system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(
          (subtitle || title || "C").charAt(0).toUpperCase(),
          W / 2,
          coverY + coverSize / 2 + 75
        );
      }
      ctx.restore();

      // Cover border highlight
      drawRoundedRect(ctx, coverX, coverY, coverSize, coverSize, 42);
      ctx.strokeStyle = "rgba(255,255,255,0.22)";
      ctx.lineWidth = 3;
      ctx.stroke();

      // 4. Typography Block (Artist + Title)
      ctx.textAlign = "center";
      ctx.fillStyle = "#C084FC";
      ctx.font = "700 34px monospace";
      ctx.fillText(subtitle.toUpperCase().slice(0, 36), W / 2, 1110);

      ctx.fillStyle = "#FFFFFF";
      ctx.font = "900 66px Inter, system-ui, sans-serif";
      const titleLines = wrapText(ctx, title.toUpperCase(), 900, 2);
      titleLines.forEach((line, idx) => {
        ctx.fillText(line, W / 2, 1195 + idx * 80);
      });

      // 5. Bottom QR & CTA Glass Card
      const cardX = 96;
      const cardY = 1430;
      const cardW = W - 192;
      const cardH = 310;

      ctx.save();
      drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 36);
      ctx.fillStyle = "rgba(14, 11, 24, 0.88)";
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.16)";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      const qrDataUrl = await QRCode.toDataURL(resolvedUrl, {
        width: 240,
        margin: 1,
        color: {
          dark: "#05040A",
          light: "#FFFFFF",
        },
      });
      const qrImg = await loadImage(qrDataUrl);
      const qrSize = 220;
      const qrX = cardX + 44;
      const qrY = cardY + (cardH - qrSize) / 2;

      ctx.save();
      drawRoundedRect(ctx, qrX - 10, qrY - 10, qrSize + 20, qrSize + 20, 22);
      ctx.fillStyle = "#FFFFFF";
      ctx.fill();
      ctx.drawImage(qrImg, qrX, qrY, qrSize, qrSize);
      ctx.restore();

      ctx.textAlign = "left";
      const textX = qrX + qrSize + 48;
      ctx.fillStyle = "#22D3EE";
      ctx.font = "700 22px monospace";
      ctx.fillText("СКАНИРУЙ QR-КОД", textX, cardY + 100);

      ctx.fillStyle = "#FFFFFF";
      ctx.font = "800 38px Inter, system-ui, sans-serif";
      ctx.fillText("СЛУШАТЬ И ОТКРЫТЬ", textX, cardY + 154);

      ctx.fillStyle = "rgba(217, 217, 226, 0.72)";
      ctx.font = "500 22px monospace";
      const shortUrl = resolvedUrl.replace(/^https?:\/\//, "").slice(0, 34);
      ctx.fillText(shortUrl, textX, cardY + 204);

      // Footer
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(255,255,255,0.45)";
      ctx.font = "600 22px monospace";
      ctx.fillText("CXRNER MUSIC ECOSYSTEM · 150+ PLATFORMS · 70/30", W / 2, 1825);

      // Export PNG
      const dataUrl = canvas.toDataURL("image/png");
      const link = document.createElement("a");
      link.download = fileName.endsWith(".png") ? fileName : `${fileName}.png`;
      link.href = dataUrl;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch (err) {
      console.error("[StoriesPosterButton] Failed to generate poster:", err);
    } finally {
      setGenerating(false);
    }
  };

  return (
    <button
      type="button"
      onClick={handleGenerate}
      disabled={generating}
      className={
        className ||
        "inline-flex items-center gap-2 px-4 py-2 rounded-full bg-gradient-to-r from-[#8737FF]/25 to-[#00F0FF]/20 hover:from-[#8737FF]/40 hover:to-[#00F0FF]/35 border border-[#B46BFF]/45 text-xs font-mono font-bold text-white transition cursor-pointer disabled:opacity-60"
      }
    >
      {generating ? (
        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#00F0FF]" />
      ) : (
        <Download className="w-3.5 h-3.5 text-[#00F0FF]" />
      )}
      <span>{generating ? "Генерируем PNG..." : buttonLabel}</span>
      <Sparkles className="w-3 h-3 text-[#B46BFF]" />
    </button>
  );
}
