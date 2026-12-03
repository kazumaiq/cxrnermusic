import crypto from "node:crypto";

const TOKEN_PREFIX = "weblogin_";
const DEFAULT_TTL_MS = 10 * 60 * 1000; // 10 minutes

function getSigningSecret(): string {
  return (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.TELEGRAM_BOT_TOKEN ||
    process.env.BOT_TOKEN ||
    "cxrner-telegram-login-fallback-secret"
  );
}

function signPayload(payload: string): string {
  return crypto
    .createHmac("sha256", getSigningSecret())
    .update(payload)
    .digest("hex")
    .slice(0, 16);
}

export function createTelegramLoginToken(): string {
  const ts = Date.now().toString(36);
  const nonce = crypto.randomBytes(6).toString("hex");
  const payload = `${ts}_${nonce}`;
  const sig = signPayload(payload);
  return `${TOKEN_PREFIX}${payload}_${sig}`;
}

export function verifyTelegramLoginToken(token: string, ttlMs = DEFAULT_TTL_MS): boolean {
  const clean = String(token || "").trim();
  if (!clean.startsWith(TOKEN_PREFIX)) return false;

  const rest = clean.slice(TOKEN_PREFIX.length);
  const parts = rest.split("_");
  if (parts.length !== 3) return false;

  const [tsStr, nonce, sig] = parts;
  if (!tsStr || !nonce || !sig) return false;

  const ts = parseInt(tsStr, 36);
  if (!Number.isFinite(ts)) return false;
  if (Date.now() - ts > ttlMs || ts - Date.now() > 60_000) return false;

  const expectedSig = signPayload(`${tsStr}_${nonce}`);
  try {
    return crypto.timingSafeEqual(Buffer.from(sig, "utf8"), Buffer.from(expectedSig, "utf8"));
  } catch {
    return false;
  }
}
