import { ImageResponse } from "next/og";
import { getSmartLinkBySlug } from "@/lib/smartLinksDb";

export const runtime = "nodejs";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function SmartLinkOpenGraphImage(props: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await props.params;
  const cleanSlug = slug.toLowerCase().trim();
  const { link } = await getSmartLinkBySlug(cleanSlug).catch(() => ({ link: null }));

  const siteBase = (
    process.env.NEXT_PUBLIC_SITE_URL || "https://cxrnermusic.vercel.app"
  ).replace(/\/$/, "");

  const title = link?.title || "CXRNER LINK";
  const artist = link?.artist || "CXRNER MUSIC";
  const isOutNow = Boolean(link?.is_out_now);
  const genre = link?.genre || "";
  const releaseType = (link?.release_type || "SINGLE").toUpperCase();

  const rawCover = link?.cover_url || "";
  const coverSrc =
    rawCover && (rawCover.startsWith("http") || rawCover.startsWith("data:"))
      ? rawCover
      : rawCover
      ? `${siteBase}${rawCover.startsWith("/") ? "" : "/"}${rawCover}`
      : `${siteBase}/logo.png`;

  return new ImageResponse(
    (
      <div
        style={{
          width: "1200px",
          height: "630px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "56px 64px",
          background: "linear-gradient(135deg, #05040A 0%, #120825 55%, #07131D 100%)",
          color: "#FFFFFF",
          fontFamily: "sans-serif",
          gap: "52px",
        }}
      >
        {/* Left: Cover Art */}
        <div
          style={{
            width: "420px",
            height: "420px",
            borderRadius: "36px",
            overflow: "hidden",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "#120B24",
            border: "3px solid rgba(180, 107, 255, 0.55)",
            flexShrink: 0,
          }}
        >
          <img
            src={coverSrc}
            alt={title}
            width={420}
            height={420}
            style={{ width: "420px", height: "420px", objectFit: "cover" }}
          />
        </div>

        {/* Right: Track Info */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            height: "420px",
            flex: 1,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div
              style={{
                padding: "8px 18px",
                borderRadius: "999px",
                background: isOutNow ? "rgba(34, 211, 238, 0.16)" : "rgba(135, 55, 255, 0.22)",
                border: isOutNow
                  ? "1px solid rgba(34, 211, 238, 0.55)"
                  : "1px solid rgba(180, 107, 255, 0.55)",
                color: isOutNow ? "#22D3EE" : "#E9D5FF",
                fontSize: "18px",
                fontWeight: 800,
                letterSpacing: "0.14em",
              }}
            >
              {isOutNow ? "OUT NOW // СЛУШАТЬ" : "PRE-SAVE // СКОРО"}
            </div>
            <span
              style={{
                fontSize: "18px",
                fontWeight: 800,
                letterSpacing: "0.18em",
                color: "rgba(255,255,255,0.65)",
              }}
            >
              CXRNER LINK
            </span>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <span style={{ fontSize: "28px", fontWeight: 700, color: "#C084FC" }}>
              {artist}
            </span>
            <span style={{ fontSize: "54px", fontWeight: 900, lineHeight: 1.06 }}>
              {title.length > 42 ? `${title.slice(0, 39)}...` : title}
            </span>
            <span style={{ fontSize: "20px", color: "rgba(255,255,255,0.55)", letterSpacing: "0.12em" }}>
              {releaseType}
              {genre ? ` · ${genre.toUpperCase()}` : ""}
            </span>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "18px 26px",
              borderRadius: "20px",
              background: "linear-gradient(90deg, rgba(135, 55, 255, 0.35), rgba(34, 211, 238, 0.2))",
              border: "1px solid rgba(255,255,255,0.2)",
              fontSize: "20px",
              fontWeight: 800,
            }}
          >
            <span>Яндекс · VK · Spotify · Apple Music</span>
            <span style={{ color: "#22D3EE" }}>↗</span>
          </div>
        </div>
      </div>
    ),
    { ...size }
  );
}
