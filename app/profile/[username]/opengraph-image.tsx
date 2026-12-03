import { ImageResponse } from "next/og";
import { getProfileByUsername, isCeoAccount } from "@/lib/ecosystemDb";

export const runtime = "nodejs";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function ProfileOpenGraphImage(props: {
  params: Promise<{ username: string }>;
}) {
  const { username } = await props.params;
  const profile = await getProfileByUsername(username).catch(() => null);

  const siteBase = (
    process.env.NEXT_PUBLIC_SITE_URL || "https://cxrnermusic.vercel.app"
  ).replace(/\/$/, "");

  const displayName = profile?.display_name || `@${username}`;
  const cleanUsername = profile?.username || username;
  const isCeo =
    profile &&
    isCeoAccount({
      userId: profile.id,
      username: profile.username,
      telegramId: profile.telegram_id,
    }) &&
    (profile.id === "ceo-kazumaiq" || profile.equipped_badge === "ceo_founder");
  const isVerified = Boolean(profile?.is_artist_verified);
  const bio =
    profile?.bio ||
    `Официальная страница артиста в экосистеме CXRNER MUSIC: релизы, смарт-ссылки и коллекция DROP.`;
  const genres = Array.isArray(profile?.genres) ? profile.genres.slice(0, 4) : [];

  const rawAvatar = profile?.avatar_url || "";
  const avatarSrc =
    rawAvatar && (rawAvatar.startsWith("http") || rawAvatar.startsWith("data:"))
      ? rawAvatar
      : rawAvatar
      ? `${siteBase}${rawAvatar.startsWith("/") ? "" : "/"}${rawAvatar}`
      : null;

  return new ImageResponse(
    (
      <div
        style={{
          width: "1200px",
          height: "630px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 64px",
          background: "linear-gradient(135deg, #06040C 0%, #140B29 52%, #07131D 100%)",
          color: "#FFFFFF",
          fontFamily: "sans-serif",
          position: "relative",
        }}
      >
        {/* Top Row */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "12px",
              padding: "10px 20px",
              borderRadius: "999px",
              background: isCeo ? "rgba(245, 158, 11, 0.16)" : "rgba(135, 55, 255, 0.18)",
              border: isCeo
                ? "1px solid rgba(251, 191, 36, 0.55)"
                : "1px solid rgba(180, 107, 255, 0.45)",
              fontSize: "18px",
              fontWeight: 700,
              letterSpacing: "0.14em",
              color: isCeo ? "#FDE68A" : "#E9D5FF",
            }}
          >
            <span>{isCeo ? "FOUNDER & CEO · #000001" : "CXRNER ID // RESIDENT"}</span>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              fontSize: "22px",
              fontWeight: 900,
              letterSpacing: "0.18em",
              color: "#22D3EE",
            }}
          >
            CXRNER MUSIC
          </div>
        </div>

        {/* Center Identity Row */}
        <div style={{ display: "flex", alignItems: "center", gap: "44px" }}>
          <div
            style={{
              width: "220px",
              height: "220px",
              borderRadius: "36px",
              overflow: "hidden",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              background: "linear-gradient(135deg, #1E1138 0%, #0D1B2A 100%)",
              border: isCeo
                ? "4px solid rgba(251, 191, 36, 0.85)"
                : "3px solid rgba(180, 107, 255, 0.65)",
              flexShrink: 0,
            }}
          >
            {avatarSrc ? (
              <img
                src={avatarSrc}
                alt={displayName}
                width={220}
                height={220}
                style={{ width: "220px", height: "220px", objectFit: "cover" }}
              />
            ) : (
              <span style={{ fontSize: "96px", fontWeight: 900, color: "#FFFFFF" }}>
                {displayName.charAt(0).toUpperCase()}
              </span>
            )}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "14px", maxWidth: "800px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "16px", flexWrap: "wrap" }}>
              <span style={{ fontSize: "58px", fontWeight: 900, lineHeight: 1.05 }}>
                {displayName}
              </span>
              {isVerified && (
                <span
                  style={{
                    padding: "8px 18px",
                    borderRadius: "999px",
                    background: "rgba(34, 211, 238, 0.16)",
                    border: "1px solid rgba(34, 211, 238, 0.55)",
                    color: "#22D3EE",
                    fontSize: "18px",
                    fontWeight: 800,
                    letterSpacing: "0.1em",
                  }}
                >
                  ✓ VERIFIED
                </span>
              )}
            </div>

            <span style={{ fontSize: "26px", fontWeight: 700, color: "#C084FC" }}>
              @{cleanUsername}
            </span>

            <span
              style={{
                fontSize: "22px",
                color: "rgba(230, 225, 250, 0.82)",
                lineHeight: 1.4,
              }}
            >
              {bio.length > 135 ? `${bio.slice(0, 132)}...` : bio}
            </span>

            {genres.length > 0 && (
              <div style={{ display: "flex", gap: "10px", marginTop: "4px" }}>
                {genres.map((g) => (
                  <span
                    key={g}
                    style={{
                      padding: "6px 14px",
                      borderRadius: "10px",
                      background: "rgba(255,255,255,0.08)",
                      border: "1px solid rgba(255,255,255,0.16)",
                      fontSize: "16px",
                      fontWeight: 600,
                      color: "#E9D5FF",
                    }}
                  >
                    #{g}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderTop: "1px solid rgba(255,255,255,0.12)",
            paddingTop: "20px",
            fontSize: "18px",
            color: "rgba(255,255,255,0.55)",
          }}
        >
          <span>cxrnermusic.vercel.app/profile/{cleanUsername}</span>
          <span>150+ PLATFORMS · 70/30 ROYALTY</span>
        </div>
      </div>
    ),
    { ...size }
  );
}
