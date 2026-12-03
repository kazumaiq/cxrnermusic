import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getEcosystemDbClient } from "@/lib/supabaseServer";

export * from "./ecosystemTypes";
import type {
  AdminAuditLog,
  CxpTransaction,
  CxpWallet,
  CxrnerArtistProfile,
  CxrnerArtistVerification,
  CxrnerProfile,
  DropCaseConfig,
  DropHistoryEntry,
  DropInventoryItem,
  DropPityState,
  DropProgressionSummary,
  ItemRarity,
  MusicRole,
  NotificationItem,
  ReferralAttribution,
  ReferralReward,
  SpecialRewardClaim,
  UserAchievement,
  VerificationStatus,
} from "./ecosystemTypes";
import {
  ACHIEVEMENTS_CATALOG,
  CEO_EMAIL,
  CEO_EMAILS,
  CEO_TELEGRAM_ID,
  CEO_USERNAME,
  COLLECTION_MILESTONES,
  DROP_CASES,
  DROP_SPECIMENS,
  calculateProfileCompletion,
  isCeoAccount,
  isCeoOnlyTitle,
} from "./ecosystemTypes";

// =========================================================================
// TYPES & LOCAL STORE FALLBACK (CLI tests / offline dev only)
// =========================================================================

interface EcosystemStore {
  profiles: Record<string, CxrnerProfile>;
  artistProfiles: Record<string, CxrnerArtistProfile>;
  verifications: Record<string, CxrnerArtistVerification>;
  inventory: Record<string, DropInventoryItem[]>;
  wallets: Record<string, CxpWallet>;
  transactions: Record<string, CxpTransaction[]>;
  achievements: Record<string, UserAchievement[]>;
  referrals: Record<string, ReferralAttribution[]>;
  referralRewards: Record<string, ReferralReward[]>;
  notifications: Record<string, NotificationItem[]>;
  auditLogs: AdminAuditLog[];
  dropHistory: Record<string, DropHistoryEntry[]>;
  specialClaims: Record<string, SpecialRewardClaim[]>;
}

const STORE_PATH = path.join(process.cwd(), "data", "ecosystem_store.json");
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(id: string | null | undefined): id is string {
  return Boolean(id && UUID_REGEX.test(id));
}

function getInitialStore(): EcosystemStore {
  return {
    profiles: {},
    artistProfiles: {},
    verifications: {},
    inventory: {},
    wallets: {},
    transactions: {},
    achievements: {},
    referrals: {},
    referralRewards: {},
    notifications: {},
    auditLogs: [],
    dropHistory: {},
    specialClaims: {},
  };
}

let memoryStore: EcosystemStore | null = null;

function loadLocalStore(): EcosystemStore {
  if (memoryStore) return memoryStore;
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, "utf-8");
      memoryStore = JSON.parse(raw);
      return memoryStore!;
    }
  } catch {
    // ignore read errors on read-only serverless FS
  }
  memoryStore = getInitialStore();
  return memoryStore;
}

function saveLocalStore(store: EcosystemStore) {
  memoryStore = store;
  try {
    const dir = path.dirname(STORE_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), "utf-8");
  } catch {
    // Serverless environments (Vercel) have read-only filesystems — expected when Supabase persists
  }
}

// =========================================================================
// SUPABASE PERSISTENCE HELPERS (Dual Table + cxrner_cabinet_users Vault)
// =========================================================================

const MISSING_TABLE_TTL_MS = 5 * 60 * 1000;
const missingTablesCache = new Map<string, number>();

function isTableKnownMissing(tableName: string): boolean {
  const expiresAt = missingTablesCache.get(tableName);
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    missingTablesCache.delete(tableName);
    return false;
  }
  return true;
}

function markIfTableMissing(
  tableName: string,
  error: { code?: string; message?: string } | null | undefined
): boolean {
  if (!error) return false;
  const code = String(error.code || "");
  const msg = String(error.message || "").toLowerCase();
  if (
    code === "PGRST205" ||
    code === "42P01" ||
    msg.includes("could not find the table") ||
    (msg.includes("relation") && msg.includes("does not exist"))
  ) {
    missingTablesCache.set(tableName, Date.now() + MISSING_TABLE_TTL_MS);
    return true;
  }
  return false;
}

async function runOptionalTableQuery<T>(
  tableName: string,
  queryFn: () => PromiseLike<{
    data?: T | null;
    error?: { code?: string; message?: string } | null;
  }>
): Promise<{
  data: T | null;
  error: { code?: string; message?: string } | null;
  skippedMissing?: boolean;
}> {
  if (isTableKnownMissing(tableName)) {
    return {
      data: null,
      error: { code: "PGRST205", message: "Cached missing table" },
      skippedMissing: true,
    };
  }
  try {
    const res = await queryFn();
    if (res?.error) {
      markIfTableMissing(tableName, res.error);
    }
    return { data: (res?.data ?? null) as T | null, error: res?.error ?? null };
  } catch (err: any) {
    const msg = String(err?.message || "");
    markIfTableMissing(tableName, { message: msg });
    return { data: null, error: { message: msg } };
  }
}

const userVaultLocks = new Map<string, Promise<unknown>>();

async function withUserVaultLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const prev = userVaultLocks.get(userId) || Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  userVaultLocks.set(userId, next);
  try {
    return await next;
  } finally {
    if (userVaultLocks.get(userId) === next) {
      userVaultLocks.delete(userId);
    }
  }
}

async function getDbForUser(userId: string): Promise<SupabaseClient | null> {
  if (!isValidUuid(userId)) return null;
  const { client } = await getEcosystemDbClient();
  return client;
}

async function readCabinetVault(
  userId: string,
  existingDb?: SupabaseClient | null
): Promise<Record<string, any> | null> {
  const db = existingDb !== undefined ? existingDb : await getDbForUser(userId);
  if (!db) return null;

  const { data, error } = await db
    .from("cxrner_cabinet_users")
    .select("profile")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) return null;
  return ((data?.profile as Record<string, any>) || {}) as Record<string, any>;
}

async function writeCabinetVault(
  userId: string,
  updater: (prev: Record<string, any>) => Record<string, any>
): Promise<{ ok: boolean; profile?: Record<string, any> }> {
  if (!isValidUuid(userId)) return { ok: false };

  return withUserVaultLock(userId, async () => {
    const db = await getDbForUser(userId);
    if (!db) return { ok: false };

    const { data: row, error: readErr } = await db
      .from("cxrner_cabinet_users")
      .select("profile")
      .eq("user_id", userId)
      .maybeSingle();

    if (readErr) {
      console.warn("[ecosystemDb] readCabinetVault error:", readErr.message);
    }

    const prev = ((row?.profile as Record<string, any>) || {}) as Record<string, any>;
    const next = updater({ ...prev });
    const nowIso = new Date().toISOString();

    const { error: upsertErr } = await db.from("cxrner_cabinet_users").upsert(
      {
        user_id: userId,
        profile: next,
        updated_at: nowIso,
      },
      { onConflict: "user_id" }
    );

    if (upsertErr) {
      console.warn("[ecosystemDb] writeCabinetVault upsert error:", upsertErr.message);
      return { ok: false };
    }

    return { ok: true, profile: next };
  });
}

async function listAllCabinetUsers(
  limit = 500
): Promise<Array<{ user_id: string; profile: Record<string, any>; updated_at: string }>> {
  const { client } = await getEcosystemDbClient();
  if (!client) return [];

  const { data, error } = await client
    .from("cxrner_cabinet_users")
    .select("user_id, profile, updated_at")
    .order("updated_at", { ascending: false })
    .limit(limit);

  if (error || !Array.isArray(data)) return [];
  return data.map((row) => ({
    user_id: row.user_id,
    profile: ((row.profile as Record<string, any>) || {}) as Record<string, any>,
    updated_at: row.updated_at || new Date().toISOString(),
  }));
}

function enrichInventoryItem(item: DropInventoryItem): DropInventoryItem {
  const spec = DROP_SPECIMENS.find((s) => s.item_id === item.item_id);
  if (!spec) return item;
  return {
    ...item,
    specimen_code: item.specimen_code || spec.specimen_code,
    specimen_class: item.specimen_class || spec.specimen_class,
    drop_chance: item.drop_chance || spec.drop_chance,
    description: item.description || spec.description,
    image_url: item.image_url || spec.image_url,
    model_color: item.model_color || spec.model_color,
    is_special_reward:
      item.is_special_reward !== undefined ? item.is_special_reward : spec.is_special_reward,
  };
}

function toDbProfileRow(p: CxrnerProfile) {
  return {
    id: p.id,
    username: p.username,
    display_name: p.display_name,
    avatar_url: p.avatar_url || null,
    banner_url: p.banner_url || null,
    bio: p.bio || null,
    country: p.country || "RU",
    city: p.city || null,
    genres: Array.isArray(p.genres) ? p.genres : [],
    music_roles: Array.isArray(p.music_roles) ? p.music_roles : [],
    social_links: Array.isArray(p.social_links) ? p.social_links : [],
    music_links: Array.isArray(p.music_links) ? p.music_links : [],
    telegram_id: p.telegram_id || null,
    telegram_username: p.telegram_username || null,
    telegram_linked: Boolean(p.telegram_linked),
    is_artist_verified: Boolean(p.is_artist_verified),
    completion_percentage: p.completion_percentage || 0,
    completion_reward_80_claimed: Boolean(p.completion_reward_80_claimed),
    completion_reward_100_claimed: Boolean(p.completion_reward_100_claimed),
    privacy_settings: p.privacy_settings,
    equipped_frame: p.equipped_frame || null,
    equipped_effect: p.equipped_effect || null,
    equipped_title: p.equipped_title || null,
    equipped_badge: p.equipped_badge || null,
    equipped_showcase_item: p.equipped_showcase_item || null,
    equipped_background: p.equipped_background || null,
    pinned_achievements: Array.isArray(p.pinned_achievements) ? p.pinned_achievements : [],
    pinned_items: Array.isArray(p.pinned_items) ? p.pinned_items : [],
    is_banned: Boolean(p.is_banned),
    ban_reason: p.ban_reason || null,
    created_at: p.created_at,
    updated_at: p.updated_at,
  };
}

const CEO_DEFAULT_BIO =
  "Founder & CEO экосистемы CXRNER MUSIC. Владелец независимого рекорд-лейбла, глобальной дистрибуции на 150+ площадок и главный архитектор CXRNER LINK & CXRNER DROP.";

/**
 * Authoritative server-side CEO verification.
 * NEVER grants CEO privileges from a mutable `username` field alone — requires verified CEO email,
 * verified CEO Telegram ID (881379104), or the synthetic fallback ID `ceo-kazumaiq`.
 */
function isVerifiedCeoVault(
  vault?: Record<string, any> | null,
  explicitEmail?: string | null,
  userId?: string | null
): boolean {
  if (userId === "ceo-kazumaiq") return true;

  const envCeoEmail = String(process.env.CEO_EMAIL || "").trim().toLowerCase();
  const candidates = [explicitEmail, vault?.email, vault?.contact_email];
  for (const raw of candidates) {
    const email = String(raw || "").trim().toLowerCase();
    if (!email) continue;
    if (
      (CEO_EMAILS as readonly string[]).includes(email) ||
      (envCeoEmail && email === envCeoEmail)
    ) {
      return true;
    }
  }

  const tgCandidates = [
    vault?.telegram_id,
    (vault?.cxrner_id as any)?.telegram_id,
  ];
  for (const rawTg of tgCandidates) {
    const tgId = String(rawTg || "").trim();
    if (tgId && tgId === CEO_TELEGRAM_ID) {
      return true;
    }
  }

  return false;
}

function deriveCleanNonCeoUsername(params: {
  displayName?: string | null;
  artistName?: string | null;
  telegramUsername?: string | null;
  email?: string | null;
  userId: string;
  takenUsernames?: Set<string>;
}): string {
  const blocked = new Set([
    CEO_USERNAME,
    "kazuma",
    "cxrnerartist",
    "cxrner_artist",
    "cxrneruser",
    "cxrner_user",
    "artist",
  ]);
  const rawCandidates = [
    params.telegramUsername,
    params.displayName,
    params.artistName,
    params.email ? String(params.email).split("@")[0] : null,
  ];

  for (const raw of rawCandidates) {
    if (!raw) continue;
    const clean = sanitizeUsername(String(raw));
    if (clean.length >= 3 && !blocked.has(clean)) {
      if (!params.takenUsernames || !params.takenUsernames.has(clean)) {
        return clean;
      }
      const suffixed = `${clean.slice(0, 19)}_${params.userId.replace(/[^a-z0-9]/gi, "").slice(0, 4).toLowerCase()}`;
      if (!params.takenUsernames.has(suffixed)) {
        return suffixed;
      }
    }
  }

  const fallback = `artist_${params.userId.replace(/[^a-z0-9]/gi, "").slice(0, 6).toLowerCase() || "0001"}`;
  return fallback;
}

function isProfilePollutedByCeoBug(
  profile: Partial<CxrnerProfile> | null | undefined,
  cabinetProfile?: Record<string, any> | null
): boolean {
  if (!profile && !cabinetProfile) return false;
  return (
    sanitizeUsername(String(profile?.username || "")) === CEO_USERNAME ||
    sanitizeUsername(String(cabinetProfile?.username || "")) === CEO_USERNAME ||
    sanitizeUsername(String((cabinetProfile?.cxrner_id as any)?.username || "")) === CEO_USERNAME ||
    profile?.equipped_badge === "ceo_founder" ||
    profile?.equipped_frame === "frame-ceo-sovereign" ||
    profile?.equipped_effect === "effect-ceo-crown" ||
    isCeoOnlyTitle(profile?.equipped_title)
  );
}

function hydrateProfileWithCabinet(
  baseProfile: CxrnerProfile | null,
  cabinetProfile: Record<string, any> | null,
  userId: string,
  explicitEmail?: string | null,
  takenUsernames?: Set<string>
): CxrnerProfile | null {
  const storedIdProfile = (cabinetProfile?.cxrner_id as CxrnerProfile | undefined) || null;
  const isCeo = isVerifiedCeoVault(cabinetProfile, explicitEmail, userId);

  const rawTgId = cabinetProfile?.telegram_id
    ? String(cabinetProfile.telegram_id)
    : storedIdProfile?.telegram_id || baseProfile?.telegram_id || null;
  const tgId = !isCeo && rawTgId === "1" ? null : rawTgId;

  const rawTgUser =
    cabinetProfile?.telegram_username ||
    storedIdProfile?.telegram_username ||
    baseProfile?.telegram_username ||
    null;
  const tgUser =
    !isCeo && sanitizeUsername(String(rawTgUser || "")) === CEO_USERNAME
      ? null
      : rawTgUser;

  // Choose whichever persisted copy was updated more recently
  let chosen = baseProfile || storedIdProfile;
  if (baseProfile && storedIdProfile) {
    const tBase = new Date(baseProfile.updated_at || 0).getTime();
    const tVault = new Date(storedIdProfile.updated_at || 0).getTime();
    chosen = tVault >= tBase ? storedIdProfile : baseProfile;
  }

  if (!chosen) return null;

  const wasPolluted = !isCeo && isProfilePollutedByCeoBug(chosen, cabinetProfile);

  const verStatus = (cabinetProfile?.ecosystem_verification as CxrnerArtistVerification | undefined)?.status;
  const artVerStatus = (cabinetProfile?.ecosystem_artist_profile as CxrnerArtistProfile | undefined)?.verification_status;
  const isVerifiedFromVault =
    verStatus === "verified" || artVerStatus === "verified"
      ? true
      : verStatus === "rejected" || verStatus === "not_verified" || artVerStatus === "not_verified"
      ? false
      : wasPolluted
      ? false
      : Boolean(chosen.is_artist_verified);

  const rawDisplayName =
    chosen.display_name ||
    cabinetProfile?.artist_name ||
    cabinetProfile?.display_name ||
    "CXRNER Artist";
  const cleanDisplayName =
    wasPolluted && rawDisplayName === "KAZUMA"
      ? cabinetProfile?.artist_name && cabinetProfile.artist_name !== "KAZUMA"
        ? cabinetProfile.artist_name
        : "CXRNER Artist"
      : rawDisplayName;

  const cleanUsername =
    !isCeo && (!chosen.username || sanitizeUsername(chosen.username) === CEO_USERNAME)
      ? deriveCleanNonCeoUsername({
          displayName: cleanDisplayName,
          artistName: cabinetProfile?.artist_name,
          telegramUsername: tgUser,
          email: explicitEmail || cabinetProfile?.email || cabinetProfile?.contact_email,
          userId: chosen.id || userId,
          takenUsernames,
        })
      : chosen.username;

  const cleanAvatar =
    wasPolluted && chosen.avatar_url === "/logo.png"
      ? cabinetProfile?.avatar_url && cabinetProfile.avatar_url !== "/logo.png"
        ? cabinetProfile.avatar_url
        : null
      : chosen.avatar_url ?? cabinetProfile?.avatar_url ?? null;

  const cleanBio =
    wasPolluted && chosen.bio === CEO_DEFAULT_BIO ? null : chosen.bio;

  const cleanCity =
    wasPolluted && chosen.city === "MOSCOW // GLOBAL" ? null : chosen.city;

  const cleanSocialLinks = wasPolluted
    ? (chosen.social_links || []).filter(
        (l) => !(l.platform === "Telegram" && l.url === "https://t.me/cxrnermusic")
      )
    : chosen.social_links || [];

  const cleanMusicLinks = wasPolluted
    ? (chosen.music_links || []).filter(
        (l) => l.url !== "/link" && l.url !== "/drop"
      )
    : chosen.music_links || [];

  const merged: CxrnerProfile = {
    ...chosen,
    id: chosen.id || userId,
    username: cleanUsername,
    telegram_id: tgId,
    telegram_username: tgUser,
    telegram_linked: wasPolluted ? Boolean(tgId) : Boolean(tgId || chosen.telegram_linked),
    is_artist_verified: isVerifiedFromVault,
    display_name: cleanDisplayName,
    avatar_url: cleanAvatar,
    bio: cleanBio,
    city: cleanCity,
    social_links: cleanSocialLinks,
    music_links: cleanMusicLinks,
    privacy_settings: {
      is_public: chosen.privacy_settings?.is_public ?? true,
      show_inventory: chosen.privacy_settings?.show_inventory ?? true,
      show_stats: chosen.privacy_settings?.show_stats ?? true,
      show_referrals: chosen.privacy_settings?.show_referrals ?? true,
      show_music: chosen.privacy_settings?.show_music ?? true,
      show_in_leaderboard: chosen.privacy_settings?.show_in_leaderboard ?? true,
    },
  };

  if (isCeo) {
    return elevateCeoProfile(merged, cabinetProfile);
  }

  // Ensure non-CEO accounts can never carry CEO-only cosmetics or badges
  if (merged.equipped_frame === "frame-ceo-sovereign") merged.equipped_frame = null;
  if (merged.equipped_effect === "effect-ceo-crown") merged.equipped_effect = null;
  if (isCeoOnlyTitle(merged.equipped_title)) merged.equipped_title = null;
  if (merged.equipped_badge === "ceo_founder") {
    merged.equipped_badge = merged.is_artist_verified ? "verified" : null;
  }
  if (merged.equipped_background === "sovereign_obsidian_gold") {
    merged.equipped_background = null;
  }
  if (wasPolluted && merged.equipped_showcase_item === "spec_mythic_core") {
    merged.equipped_showcase_item = null;
  }

  let safePinnedAch = (merged.pinned_achievements || []).filter(
    (k) => k !== "FOUNDER_SOVEREIGN"
  );
  if (wasPolluted && safePinnedAch.length >= ACHIEVEMENTS_CATALOG.length - 1) {
    const unlockedVaultSet = new Set<string>(
      Array.isArray(cabinetProfile?.ecosystem_achievements)
        ? cabinetProfile.ecosystem_achievements.map((a: any) => String(a.achievement_key || ""))
        : []
    );
    safePinnedAch = safePinnedAch.filter((k) => unlockedVaultSet.has(k));
  }
  merged.pinned_achievements = safePinnedAch;
  merged.completion_percentage = calculateProfileCompletion(merged).total;

  return merged;
}

export function buildCeoSovereignProfile(
  userId = "ceo-kazumaiq",
  overrides?: Partial<CxrnerProfile>
): CxrnerProfile {
  const nowIso = new Date().toISOString();
  const base: CxrnerProfile = {
    id: userId,
    username: CEO_USERNAME,
    display_name: "KAZUMA",
    avatar_url: "/logo.png",
    banner_url: null,
    bio: "Founder & CEO экосистемы CXRNER MUSIC. Владелец независимого рекорд-лейбла, глобальной дистрибуции на 150+ площадок и главный архитектор CXRNER LINK & CXRNER DROP.",
    country: "RU",
    city: "MOSCOW // GLOBAL",
    genres: ["Phonk", "Electronic", "Hip-Hop", "Hyperpop", "Synthwave"],
    music_roles: ["Artist", "Producer", "Sound Designer"],
    social_links: [
      { platform: "Telegram", url: "https://t.me/cxrnermusic" },
    ],
    music_links: [
      { platform: "CXRNER LINK", url: "/link" },
      { platform: "CXRNER DROP", url: "/drop" },
    ],
    telegram_id: "1",
    telegram_username: "kazumaiq",
    telegram_linked: true,
    is_artist_verified: true,
    completion_percentage: 100,
    completion_reward_80_claimed: true,
    completion_reward_100_claimed: true,
    privacy_settings: {
      is_public: true,
      show_inventory: true,
      show_stats: true,
      show_referrals: true,
      show_music: true,
      show_in_leaderboard: true,
    },
    equipped_frame: "frame-ceo-sovereign",
    equipped_effect: "effect-ceo-crown",
    equipped_title: "FOUNDER & CEO // CXRNER MUSIC",
    equipped_badge: "ceo_founder",
    equipped_showcase_item: "spec_mythic_core",
    equipped_background: "sovereign_obsidian_gold",
    pinned_achievements: ACHIEVEMENTS_CATALOG.map((a) => a.key),
    pinned_items: [],
    is_banned: false,
    ban_reason: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: nowIso,
  };
  return { ...base, ...(overrides || {}) };
}

function elevateCeoProfile(
  profile: CxrnerProfile,
  cabinetProfile?: Record<string, any> | null
): CxrnerProfile {
  const defaults = buildCeoSovereignProfile(profile.id || "ceo-kazumaiq");
  const hasCustomName =
    profile.display_name &&
    profile.display_name !== "CXRNER Artist" &&
    profile.display_name.toLowerCase() !== "kazumaiq.music";

  return {
    ...defaults,
    ...profile,
    username: CEO_USERNAME,
    display_name: hasCustomName ? profile.display_name : "KAZUMA",
    avatar_url: profile.avatar_url || cabinetProfile?.avatar_url || "/logo.png",
    bio:
      profile.bio && profile.bio.trim().length > 5
        ? profile.bio
        : defaults.bio,
    city: profile.city || defaults.city,
    genres:
      Array.isArray(profile.genres) && profile.genres.length > 0
        ? profile.genres
        : defaults.genres,
    music_roles:
      Array.isArray(profile.music_roles) && profile.music_roles.length > 1
        ? profile.music_roles
        : defaults.music_roles,
    social_links:
      Array.isArray(profile.social_links) && profile.social_links.length > 0
        ? profile.social_links
        : defaults.social_links,
    music_links:
      Array.isArray(profile.music_links) && profile.music_links.length > 0
        ? profile.music_links
        : defaults.music_links,
    is_artist_verified: true,
    telegram_linked: true,
    completion_percentage: 100,
    completion_reward_80_claimed: true,
    completion_reward_100_claimed: true,
    equipped_frame: profile.equipped_frame || "frame-ceo-sovereign",
    equipped_effect: profile.equipped_effect || "effect-ceo-crown",
    equipped_title: profile.equipped_title || "FOUNDER & CEO // CXRNER MUSIC",
    equipped_badge: "ceo_founder",
    pinned_achievements: ACHIEVEMENTS_CATALOG.map((a) => a.key),
  };
}

export function buildCeoSovereignInventory(userId: string): DropInventoryItem[] {
  const nowIso = "2026-01-01T00:00:00.000Z";
  const flagshipCodes = ["CC-001", "MV-2026", "PV-2026", "CV-2026", "OV-001", "C1/S-B"];
  const pickedSpecs = flagshipCodes
    .map((code) => DROP_SPECIMENS.find((s) => s.specimen_code === code))
    .filter(Boolean) as typeof DROP_SPECIMENS;

  const list = pickedSpecs.length >= 6 ? pickedSpecs : DROP_SPECIMENS.slice(-6).reverse();
  return list.slice(0, 6).map((spec, idx) => ({
    id: `ceo_artifact_${idx + 1}_${spec.item_id}`,
    user_id: userId,
    item_id: spec.item_id,
    item_name: spec.item_name,
    specimen_code: spec.specimen_code,
    specimen_class: spec.specimen_class,
    collection_name: spec.collection_name,
    rarity: spec.rarity,
    drop_chance: spec.drop_chance,
    serial_number: 1,
    description: `${spec.description} [SOVEREIGN EDITION #000001 // CEO KAZUMA]`,
    image_url: spec.image_url,
    model_3d_type: "procedural",
    model_color: spec.model_color,
    obtained_via: "founder_genesis_vault",
    is_equipped: idx === 0,
    is_pinned: true,
    is_hidden: false,
    is_special_reward: Boolean(spec.is_special_reward),
    created_at: nowIso,
  }));
}

// =========================================================================
// 2. WALLET & REWARDS DISPATCHER (Atomic, Server-Side, Anti-Double Spend)
// =========================================================================

function buildStarterWallet(userId: string): {
  wallet: CxpWallet;
  welcomeTx: CxpTransaction;
} {
  const nowIso = new Date().toISOString();
  return {
    wallet: {
      user_id: userId,
      balance: 100,
      total_earned: 100,
      total_spent: 0,
      updated_at: nowIso,
    },
    welcomeTx: {
      id: crypto.randomUUID(),
      user_id: userId,
      amount: 100,
      operation_type: "credit",
      reason: "Стартовый баланс CXP в экосистеме CXRNER",
      source_event_type: "starter_welcome_bonus",
      source_event_id: `starter_${userId}`,
      admin_notes: null,
      created_at: nowIso,
    },
  };
}

export async function getCxpWallet(userId: string): Promise<CxpWallet> {
  const db = await getDbForUser(userId);
  if (db) {
    // 1. Check cxrner_cxp_wallet table AND cxrner_cabinet_users vault
    const [{ data: tableWallet, error: tableErr }, vault] = await Promise.all([
      runOptionalTableQuery<any>("cxrner_cxp_wallet", () =>
        db.from("cxrner_cxp_wallet").select("*").eq("user_id", userId).maybeSingle()
      ),
      readCabinetVault(userId, db),
    ]);

    const vaultWallet = (vault?.ecosystem_wallet as CxpWallet | undefined) || null;
    const isCeoVault = isVerifiedCeoVault(vault, undefined, userId);

    if (isCeoVault) {
      const currentBal = vaultWallet?.balance ?? tableWallet?.balance ?? 0;
      if (currentBal < 50000) {
        const ceoWallet: CxpWallet = {
          user_id: userId,
          balance: 99999,
          total_earned: 99999,
          total_spent: vaultWallet?.total_spent ?? tableWallet?.total_spent ?? 0,
          updated_at: new Date().toISOString(),
        };
        await Promise.allSettled([
          writeCabinetVault(userId, (prev) => ({
            ...prev,
            ecosystem_wallet: ceoWallet,
          })),
          runOptionalTableQuery("cxrner_cxp_wallet", () =>
            db.from("cxrner_cxp_wallet").upsert(ceoWallet)
          ),
        ]);
        return ceoWallet;
      }
    } else if (
      (vaultWallet && vaultWallet.total_earned === 99999) ||
      (tableWallet && tableWallet.total_earned === 99999)
    ) {
      // Auto-heal wallet if a non-CEO account previously received 99,999 CXP due to CEO username bug
      const txs = Array.isArray(vault?.ecosystem_transactions)
        ? (vault.ecosystem_transactions as CxpTransaction[])
        : [];
      const realEarned = txs
        .filter((t) => t.amount > 0 && t.amount < 50000)
        .reduce((acc, t) => acc + t.amount, 0);
      const earned = Math.max(100, realEarned || 100);
      const spent = vaultWallet?.total_spent ?? tableWallet?.total_spent ?? 0;
      const repairedWallet: CxpWallet = {
        user_id: userId,
        balance: Math.max(0, earned - spent),
        total_earned: earned,
        total_spent: spent,
        updated_at: new Date().toISOString(),
      };
      await Promise.allSettled([
        writeCabinetVault(userId, (prev) => ({
          ...prev,
          ecosystem_wallet: repairedWallet,
        })),
        runOptionalTableQuery("cxrner_cxp_wallet", () =>
          db.from("cxrner_cxp_wallet").upsert(repairedWallet)
        ),
      ]);
      return repairedWallet;
    }

    if (!tableErr && tableWallet && vaultWallet) {
      const tTable = new Date(tableWallet.updated_at || 0).getTime();
      const tVault = new Date(vaultWallet.updated_at || 0).getTime();
      if (tVault >= tTable) {
        if (tableWallet.balance !== vaultWallet.balance) {
          void runOptionalTableQuery("cxrner_cxp_wallet", () =>
            db.from("cxrner_cxp_wallet").upsert(vaultWallet)
          );
        }
        return vaultWallet as CxpWallet;
      } else {
        if (vaultWallet.balance !== tableWallet.balance) {
          void writeCabinetVault(userId, (prev) => ({
            ...prev,
            ecosystem_wallet: tableWallet as CxpWallet,
          }));
        }
        return tableWallet as CxpWallet;
      }
    }

    if (vaultWallet) {
      void runOptionalTableQuery("cxrner_cxp_wallet", () =>
        db.from("cxrner_cxp_wallet").upsert(vaultWallet)
      );
      return vaultWallet;
    }

    if (!tableErr && tableWallet) {
      void writeCabinetVault(userId, (prev) => ({
        ...prev,
        ecosystem_wallet: tableWallet as CxpWallet,
      }));
      return tableWallet as CxpWallet;
    }

    // 2. Initialize & persist starter 100 CXP wallet ONCE so subsequent debits stick
    const { wallet, welcomeTx } = buildStarterWallet(userId);
    await Promise.all([
      runOptionalTableQuery("cxrner_cxp_transactions", () =>
        db.from("cxrner_cxp_transactions").insert(welcomeTx)
      ),
      runOptionalTableQuery("cxrner_cxp_wallet", () =>
        db.from("cxrner_cxp_wallet").upsert(wallet)
      ),
      writeCabinetVault(userId, (prev) => {
        if (prev.ecosystem_wallet) return prev;
        const txs = Array.isArray(prev.ecosystem_transactions) ? prev.ecosystem_transactions : [];
        return {
          ...prev,
          ecosystem_wallet: wallet,
          ecosystem_transactions: [welcomeTx, ...txs].slice(0, 200),
        };
      }),
    ]);
    return wallet;
  }

  // Local fallback (offline / CLI test scripts)
  const store = loadLocalStore();
  let w = store.wallets[userId];
  if (!w) {
    w = {
      user_id: userId,
      balance: 100,
      total_earned: 100,
      total_spent: 0,
      updated_at: new Date().toISOString(),
    };
    store.wallets[userId] = w;
    saveLocalStore(store);
  }
  return w;
}

export async function getCxpTransactions(userId: string): Promise<CxpTransaction[]> {
  const db = await getDbForUser(userId);
  if (db) {
    const [{ data, error }, vault] = await Promise.all([
      runOptionalTableQuery<any>("cxrner_cxp_transactions", () =>
        db
          .from("cxrner_cxp_transactions")
          .select("*")
          .eq("user_id", userId)
          .order("created_at", { ascending: false })
          .limit(100)
      ),
      readCabinetVault(userId, db),
    ]);

    const dbTxs = !error && Array.isArray(data) ? (data as CxpTransaction[]) : [];
    const vaultTxs = Array.isArray(vault?.ecosystem_transactions)
      ? (vault.ecosystem_transactions as CxpTransaction[])
      : [];

    const mergedMap = new Map<string, CxpTransaction>();
    for (const tx of [...vaultTxs, ...dbTxs]) {
      const key =
        tx.source_event_type && tx.source_event_id
          ? `${tx.source_event_type}:${tx.source_event_id}`
          : tx.id;
      if (!mergedMap.has(key)) {
        mergedMap.set(key, tx);
      }
    }

    return Array.from(mergedMap.values()).sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  }

  const store = loadLocalStore();
  return [...(store.transactions[userId] || [])].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}

export async function awardCxp(params: {
  userId: string;
  amount: number;
  reason: string;
  sourceEventType: string;
  sourceEventId?: string;
  adminNotes?: string;
}): Promise<{ ok: boolean; newBalance: number; duplicate?: boolean; error?: string }> {
  const { userId, amount, reason, sourceEventType, sourceEventId, adminNotes } = params;
  const eventId = sourceEventId || `${sourceEventType}_${userId}`;
  const nowIso = new Date().toISOString();

  const db = await getDbForUser(userId);
  if (db) {
    // Perform locked read-modify-write so parallel ops never lose wallet updates
    let finalBalance = 0;
    let isDuplicate = false;
    let insufficientFunds = false;
    let syncedWallet: CxpWallet | null = null;

    await writeCabinetVault(userId, (prev) => {
      const txs = Array.isArray(prev.ecosystem_transactions)
        ? [...(prev.ecosystem_transactions as CxpTransaction[])]
        : [];

      const existingVaultTx = txs.find(
        (tx) => tx.source_event_type === sourceEventType && tx.source_event_id === eventId
      );

      if (existingVaultTx) {
        isDuplicate = true;
        finalBalance = prev.ecosystem_wallet?.balance ?? 0;
        return prev;
      }

      const baseWallet: CxpWallet = prev.ecosystem_wallet
        ? { ...prev.ecosystem_wallet }
        : buildStarterWallet(userId).wallet;

      // Also capture if starter tx hasn't been logged yet
      if (!prev.ecosystem_wallet) {
        txs.unshift(buildStarterWallet(userId).welcomeTx);
      }

      if (amount < 0 && (baseWallet.balance || 0) < Math.abs(amount)) {
        insufficientFunds = true;
        finalBalance = baseWallet.balance || 0;
        return prev;
      }

      const newBal = Math.max(0, (baseWallet.balance || 0) + amount);
      const newEarned = amount > 0 ? (baseWallet.total_earned || 0) + amount : baseWallet.total_earned || 0;
      const newSpent =
        amount < 0 ? (baseWallet.total_spent || 0) + Math.abs(amount) : baseWallet.total_spent || 0;

      const updatedWallet: CxpWallet = {
        user_id: userId,
        balance: newBal,
        total_earned: newEarned,
        total_spent: newSpent,
        updated_at: nowIso,
      };
      syncedWallet = updatedWallet;

      const newTx: CxpTransaction = {
        id: crypto.randomUUID(),
        user_id: userId,
        amount,
        operation_type: amount >= 0 ? "credit" : "debit",
        reason,
        source_event_type: sourceEventType,
        source_event_id: eventId,
        admin_notes: adminNotes || null,
        created_at: nowIso,
      };

      txs.unshift(newTx);
      finalBalance = newBal;

      return {
        ...prev,
        ecosystem_wallet: updatedWallet,
        ecosystem_transactions: txs.slice(0, 200),
      };
    });

    if (insufficientFunds) {
      return { ok: false, newBalance: finalBalance, error: "Недостаточно CXP на балансе" };
    }

    if (isDuplicate) {
      return { ok: true, newBalance: finalBalance, duplicate: true };
    }

    // Sync relational wallet and transactions tables in parallel
    await Promise.allSettled([
      syncedWallet && !isTableKnownMissing("cxrner_cxp_wallet")
        ? runOptionalTableQuery("cxrner_cxp_wallet", () =>
            db.from("cxrner_cxp_wallet").upsert(syncedWallet!)
          )
        : Promise.resolve(null),
      !isTableKnownMissing("cxrner_cxp_transactions")
        ? (async () => {
            const { data: existingDbTx, error: txSelectErr } = await runOptionalTableQuery<{ id: string }>(
              "cxrner_cxp_transactions",
              () =>
                db
                  .from("cxrner_cxp_transactions")
                  .select("id")
                  .eq("user_id", userId)
                  .eq("source_event_type", sourceEventType)
                  .eq("source_event_id", eventId)
                  .maybeSingle()
            );
            if (!txSelectErr && !existingDbTx) {
              await runOptionalTableQuery("cxrner_cxp_transactions", () =>
                db.from("cxrner_cxp_transactions").insert({
                  user_id: userId,
                  amount,
                  operation_type: amount >= 0 ? "credit" : "debit",
                  reason,
                  source_event_type: sourceEventType,
                  source_event_id: eventId,
                  admin_notes: adminNotes || null,
                })
              );
            }
          })()
        : Promise.resolve(null),
    ]);

    return { ok: true, newBalance: finalBalance };
  }

  // Local store fallback (CLI test scripts / offline)
  const store = loadLocalStore();
  const userTxs = store.transactions[userId] || [];

  const alreadyAwarded = userTxs.some(
    (tx) => tx.source_event_type === sourceEventType && tx.source_event_id === eventId
  );
  if (alreadyAwarded) {
    const cur = store.wallets[userId]?.balance || 0;
    return { ok: true, newBalance: cur, duplicate: true };
  }

  const currentWallet = store.wallets[userId] || {
    user_id: userId,
    balance: 0,
    total_earned: 0,
    total_spent: 0,
    updated_at: nowIso,
  };

  if (amount < 0 && currentWallet.balance < Math.abs(amount)) {
    return {
      ok: false,
      newBalance: currentWallet.balance,
      error: "Недостаточно CXP на балансе",
    };
  }

  currentWallet.balance = Math.max(0, currentWallet.balance + amount);
  if (amount > 0) currentWallet.total_earned += amount;
  if (amount < 0) currentWallet.total_spent += Math.abs(amount);
  currentWallet.updated_at = nowIso;
  store.wallets[userId] = currentWallet;

  saveLocalStore(store);
  return { ok: true, newBalance: currentWallet.balance };
}

export async function getUserAchievements(
  userId: string,
  explicitIsCeo?: boolean
): Promise<UserAchievement[]> {
  if (!userId) return [];

  const unlockedMap = new Map<string, UserAchievement>();
  const addEntry = (entry: Partial<UserAchievement>) => {
    const key = String(entry.achievement_key || "").trim();
    if (!key) return;
    if (!ACHIEVEMENTS_CATALOG.some((a) => a.key === key)) return;
    if (!unlockedMap.has(key)) {
      unlockedMap.set(key, {
        id: String(entry.id || `ach_${userId}_${key}`),
        user_id: String(entry.user_id || userId),
        achievement_key: key,
        unlocked_at: String(entry.unlocked_at || new Date().toISOString()),
        is_pinned: Boolean(entry.is_pinned),
      });
    }
  };

  let isCeo = Boolean(explicitIsCeo || userId === "ceo-kazumaiq");
  const db = await getDbForUser(userId);

  if (db) {
    const [tableRes, vault] = await Promise.all([
      runOptionalTableQuery<UserAchievement[]>("cxrner_achievements", () =>
        db.from("cxrner_achievements").select("*").eq("user_id", userId)
      ),
      readCabinetVault(userId, db),
    ]);

    if (!isCeo && vault) {
      isCeo = isVerifiedCeoVault(vault, undefined, userId);
    }

    if (Array.isArray(tableRes.data)) {
      for (const row of tableRes.data) addEntry(row);
    }

    const vaultList = vault?.ecosystem_achievements;
    if (Array.isArray(vaultList)) {
      for (const row of vaultList as UserAchievement[]) addEntry(row);
    }
  } else {
    const store = loadLocalStore();
    const prof = store.profiles[userId];
    if (!isCeo && prof) {
      isCeo = isCeoAccount({ username: prof.username });
    }
    for (const row of store.achievements[userId] || []) addEntry(row);
  }

  if (isCeo) {
    const nowIso = "2026-01-01T00:00:00.000Z";
    for (const def of ACHIEVEMENTS_CATALOG) {
      if (!unlockedMap.has(def.key)) {
        addEntry({
          id: `ceo_ach_${def.key}`,
          user_id: userId,
          achievement_key: def.key,
          unlocked_at: nowIso,
          is_pinned: true,
        });
      }
    }
  } else {
    unlockedMap.delete("FOUNDER_SOVEREIGN");
  }

  return Array.from(unlockedMap.values());
}

export async function unlockAchievement(params: {
  userId: string;
  achievementKey: string;
}): Promise<{ ok: boolean; alreadyUnlocked: boolean }> {
  const { userId, achievementKey } = params;
  const achDef = ACHIEVEMENTS_CATALOG.find((a) => a.key === achievementKey);
  if (!achDef) return { ok: false, alreadyUnlocked: false };

  const nowIso = new Date().toISOString();
  const db = await getDbForUser(userId);

  if (achDef.ceoOnly) {
    let isCeo = userId === "ceo-kazumaiq";
    if (!isCeo && db) {
      const vault = await readCabinetVault(userId, db);
      isCeo = isVerifiedCeoVault(vault, undefined, userId);
    }
    if (!isCeo) return { ok: false, alreadyUnlocked: false };
  }

  if (db) {
    let already = false;

    // Check table & vault
    const { data: dbExisting, error: dbErr } = await runOptionalTableQuery<{ id: string }>(
      "cxrner_achievements",
      () =>
        db
          .from("cxrner_achievements")
          .select("id")
          .eq("user_id", userId)
          .eq("achievement_key", achievementKey)
          .maybeSingle()
    );

    if (!dbErr && dbExisting) {
      already = true;
    }

    if (!already) {
      await writeCabinetVault(userId, (prev) => {
        const list = Array.isArray(prev.ecosystem_achievements)
          ? [...(prev.ecosystem_achievements as UserAchievement[])]
          : [];
        if (list.some((a) => a.achievement_key === achievementKey)) {
          already = true;
          return prev;
        }
        list.push({
          id: crypto.randomUUID(),
          user_id: userId,
          achievement_key: achievementKey,
          unlocked_at: nowIso,
          is_pinned: false,
        });
        return {
          ...prev,
          ecosystem_achievements: list,
        };
      });
    }

    if (already) {
      return { ok: true, alreadyUnlocked: true };
    }

    // Best-effort relational write (skip if relation already known missing)
    if (!dbErr) {
      await runOptionalTableQuery("cxrner_achievements", () =>
        db.from("cxrner_achievements").insert({
          user_id: userId,
          achievement_key: achievementKey,
          unlocked_at: nowIso,
        })
      );
    }

    if (achDef.cxp_reward) {
      await awardCxp({
        userId,
        amount: achDef.cxp_reward,
        reason: `Достижение: ${achDef.name}`,
        sourceEventType: `achievement_${achievementKey.toLowerCase()}`,
      });
    }

    await createNotification({
      userId,
      type: "achievement",
      title: `Новое достижение: ${achDef.name}`,
      message: achDef.description,
      link: "/cabinet/profile",
    });

    return { ok: true, alreadyUnlocked: false };
  }

  // Local fallback
  const store = loadLocalStore();
  const list = store.achievements[userId] || [];
  if (list.some((a) => a.achievement_key === achievementKey)) {
    return { ok: true, alreadyUnlocked: true };
  }

  list.push({
    id: crypto.randomUUID(),
    user_id: userId,
    achievement_key: achievementKey,
    unlocked_at: nowIso,
    is_pinned: false,
  });
  store.achievements[userId] = list;
  saveLocalStore(store);

  if (achDef.cxp_reward) {
    await awardCxp({
      userId,
      amount: achDef.cxp_reward,
      reason: `Достижение: ${achDef.name}`,
      sourceEventType: `achievement_${achievementKey.toLowerCase()}`,
    });
  }

  await createNotification({
    userId,
    type: "achievement",
    title: `Новое достижение: ${achDef.name}`,
    message: achDef.description,
    link: "/cabinet/profile",
  });

  return { ok: true, alreadyUnlocked: false };
}

export async function createNotification(params: {
  userId: string;
  type: NotificationItem["type"];
  title: string;
  message: string;
  link?: string;
}): Promise<void> {
  const { userId, type, title, message, link } = params;
  const item: NotificationItem = {
    id: crypto.randomUUID(),
    user_id: userId,
    type,
    title,
    message,
    link: link || null,
    is_read: false,
    created_at: new Date().toISOString(),
  };

  const db = await getDbForUser(userId);
  if (db) {
    await Promise.all([
      runOptionalTableQuery("cxrner_notifications", () =>
        db.from("cxrner_notifications").insert({
          id: item.id,
          user_id: userId,
          type,
          title,
          message,
          link: link || null,
          is_read: false,
        })
      ),
      writeCabinetVault(userId, (prev) => {
        const list = Array.isArray(prev.ecosystem_notifications)
          ? [...(prev.ecosystem_notifications as NotificationItem[])]
          : [];
        list.unshift(item);
        return {
          ...prev,
          ecosystem_notifications: list.slice(0, 50),
        };
      }),
    ]);
    return;
  }

  const store = loadLocalStore();
  const list = store.notifications[userId] || [];
  list.unshift(item);
  store.notifications[userId] = list.slice(0, 50);
  saveLocalStore(store);
}

export async function getUserNotifications(userId: string): Promise<NotificationItem[]> {
  const db = await getDbForUser(userId);
  if (db) {
    const [{ data, error }, vault] = await Promise.all([
      db
        .from("cxrner_notifications")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(30),
      readCabinetVault(userId, db),
    ]);

    if (!error && Array.isArray(data) && data.length > 0) {
      return data as NotificationItem[];
    }
    if (Array.isArray(vault?.ecosystem_notifications)) {
      return vault.ecosystem_notifications as NotificationItem[];
    }
    return [];
  }

  const store = loadLocalStore();
  return store.notifications[userId] || [];
}

export async function markNotificationsRead(params: {
  userId: string;
  notificationId?: string;
  markAll?: boolean;
}): Promise<void> {
  const { userId, notificationId, markAll } = params;
  const db = await getDbForUser(userId);
  if (db) {
    if (markAll) {
      await db.from("cxrner_notifications").update({ is_read: true }).eq("user_id", userId);
    } else if (notificationId) {
      await db
        .from("cxrner_notifications")
        .update({ is_read: true })
        .eq("id", notificationId)
        .eq("user_id", userId);
    }

    await writeCabinetVault(userId, (prev) => {
      const list = Array.isArray(prev.ecosystem_notifications)
        ? (prev.ecosystem_notifications as NotificationItem[]).map((n) =>
            markAll || n.id === notificationId ? { ...n, is_read: true } : n
          )
        : [];
      return { ...prev, ecosystem_notifications: list };
    });
    return;
  }

  const store = loadLocalStore();
  const list = store.notifications[userId] || [];
  store.notifications[userId] = list.map((n) =>
    markAll || n.id === notificationId ? { ...n, is_read: true } : n
  );
  saveLocalStore(store);
}

// =========================================================================
// 3. USER PROFILES (CXRNER ID)
// =========================================================================

export function sanitizeUsername(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 24);
}

let lastCeoPollutionSweepAt = 0;
let activeCeoPollutionSweep: Promise<void> | null = null;

async function syncProfileTableSafe(db: SupabaseClient, profile: CxrnerProfile): Promise<void> {
  if (isTableKnownMissing("cxrner_profiles")) return;
  const row = toDbProfileRow(profile);
  const { error } = await db.from("cxrner_profiles").upsert(row);
  if (!error) return;
  if (markIfTableMissing("cxrner_profiles", error)) return;

  // Handle legacy migration 006 schema where PK is `user_id` instead of `id`
  if (String(error.message || "").includes("column") && String(error.message || "").includes("id")) {
    await db
      .from("cxrner_profiles")
      .upsert(
        {
          user_id: profile.id,
          username: profile.username,
          display_name: profile.display_name,
          avatar_url: profile.avatar_url || "",
          banner_url: profile.banner_url || "",
          bio: profile.bio || "",
          country: profile.country || "RU",
          city: profile.city || "",
          genres: Array.isArray(profile.genres) ? profile.genres : [],
          roles: Array.isArray(profile.music_roles) ? profile.music_roles : [],
          telegram_id: profile.telegram_id || null,
          telegram_username: profile.telegram_username || null,
          telegram_linked: Boolean(profile.telegram_linked),
          is_artist_verified: Boolean(profile.is_artist_verified),
          completion_percentage: profile.completion_percentage || 0,
          updated_at: profile.updated_at,
        },
        { onConflict: "user_id" }
      );
  }
}

export async function repairAllPollutedCeoProfilesOnce(): Promise<void> {
  const now = Date.now();
  if (now - lastCeoPollutionSweepAt < 3 * 60 * 1000) {
    if (activeCeoPollutionSweep) await activeCeoPollutionSweep;
    return;
  }
  if (activeCeoPollutionSweep) {
    await activeCeoPollutionSweep;
    return;
  }

  activeCeoPollutionSweep = (async () => {
    try {
      const { client: db } = await getEcosystemDbClient();
      if (!db) return;

      const users = await listAllCabinetUsers(1000);
      const takenUsernames = new Set<string>([CEO_USERNAME]);
      for (const row of users) {
        const p = row.profile || {};
        const cid = p.cxrner_id as CxrnerProfile | undefined;
        const u = sanitizeUsername(String(cid?.username || p.username || ""));
        if (u && u !== CEO_USERNAME) {
          takenUsernames.add(u);
        }
      }

      for (const row of users) {
        const p = row.profile || {};
        if (isVerifiedCeoVault(p, undefined, row.user_id)) continue;

        const cid = (p.cxrner_id as CxrnerProfile | undefined) || null;
        if (!isProfilePollutedByCeoBug(cid, p)) continue;

        const baseForRepair: CxrnerProfile = cid || {
          id: row.user_id,
          username: "",
          display_name: p.display_name || p.artist_name || "CXRNER Artist",
          avatar_url: p.avatar_url || null,
          banner_url: null,
          bio: null,
          country: "RU",
          city: null,
          genres: [],
          music_roles: ["Artist"],
          social_links: [],
          music_links: [],
          telegram_id: p.telegram_id ? String(p.telegram_id) : null,
          telegram_username: p.telegram_username || null,
          telegram_linked: Boolean(p.telegram_id),
          is_artist_verified: false,
          completion_percentage: 0,
          completion_reward_80_claimed: false,
          completion_reward_100_claimed: false,
          privacy_settings: {
            is_public: true,
            show_inventory: true,
            show_stats: true,
            show_referrals: true,
            show_music: true,
            show_in_leaderboard: true,
          },
          pinned_achievements: [],
          pinned_items: [],
          is_banned: false,
          created_at: row.updated_at,
          updated_at: new Date().toISOString(),
        };

        const repaired = hydrateProfileWithCabinet(
          baseForRepair,
          p,
          row.user_id,
          undefined,
          takenUsernames
        );
        if (!repaired) continue;

        takenUsernames.add(repaired.username);
        const nowIso = new Date().toISOString();
        repaired.updated_at = nowIso;

        await writeCabinetVault(row.user_id, (prev) => ({
          ...prev,
          username: repaired.username,
          display_name: repaired.display_name,
          cxrner_id: repaired,
        }));
        await syncProfileTableSafe(db, repaired);
      }

      // Also clean any orphan non-CEO row in cxrner_profiles holding @kazumaiq
      if (!isTableKnownMissing("cxrner_profiles")) {
        const { data: profRows, error: profErr } = await db
          .from("cxrner_profiles")
          .select("*")
          .ilike("username", CEO_USERNAME)
          .limit(20);
        if (profErr) {
          markIfTableMissing("cxrner_profiles", profErr);
        } else if (Array.isArray(profRows)) {
          for (const pr of profRows as any[]) {
            const rowUid = String(pr.id || pr.user_id || "");
            if (!rowUid) continue;
            const vault = await readCabinetVault(rowUid, db);
            if (isVerifiedCeoVault(vault, undefined, rowUid)) continue;

            const repairedUsername = deriveCleanNonCeoUsername({
              displayName: pr.display_name,
              artistName: vault?.artist_name,
              telegramUsername: pr.telegram_username,
              email: vault?.email || vault?.contact_email,
              userId: rowUid,
              takenUsernames,
            });
            takenUsernames.add(repairedUsername);

            if (pr.id) {
              await db
                .from("cxrner_profiles")
                .update({
                  username: repairedUsername,
                  equipped_badge: null,
                  equipped_frame: null,
                  equipped_effect: null,
                  equipped_title: null,
                })
                .eq("id", pr.id);
            } else if (pr.user_id) {
              await db
                .from("cxrner_profiles")
                .update({ username: repairedUsername })
                .eq("user_id", pr.user_id);
            }
          }
        }
      }

      lastCeoPollutionSweepAt = Date.now();
    } catch (err: any) {
      console.warn("[ecosystemDb] repairAllPollutedCeoProfilesOnce note:", err?.message);
    } finally {
      activeCeoPollutionSweep = null;
    }
  })();

  await activeCeoPollutionSweep;
}

export async function getProfileByUsername(username: string): Promise<CxrnerProfile | null> {
  const clean = sanitizeUsername(username);
  if (!clean) return null;

  await repairAllPollutedCeoProfilesOnce();

  const { client: db } = await getEcosystemDbClient();
  if (db) {
    if (!isTableKnownMissing("cxrner_profiles")) {
      const { data: tableRows, error } = await db
        .from("cxrner_profiles")
        .select("*")
        .ilike("username", clean)
        .limit(10);

      if (error) {
        markIfTableMissing("cxrner_profiles", error);
      } else if (Array.isArray(tableRows) && tableRows.length > 0) {
        for (const rawRow of tableRows as any[]) {
          const rowId = String(rawRow.id || rawRow.user_id || "");
          if (!rowId) continue;
          const vault = await readCabinetVault(rowId, db);
          if (clean === CEO_USERNAME && !isVerifiedCeoVault(vault, undefined, rowId)) {
            continue;
          }
          const hydrated = hydrateProfileWithCabinet(
            { ...(rawRow as CxrnerProfile), id: rowId },
            vault,
            rowId
          );
          if (hydrated && sanitizeUsername(hydrated.username) === clean) {
            return hydrated;
          }
        }
      }
    }

    // Search cxrner_cabinet_users vault across all registered users
    const users = await listAllCabinetUsers(1000);
    for (const row of users) {
      const p = row.profile || {};
      const cid = p.cxrner_id as CxrnerProfile | undefined;
      const isRowCeo = isVerifiedCeoVault(p, undefined, row.user_id);

      if (clean === CEO_USERNAME) {
        if (!isRowCeo) continue;
        const baseCeo: CxrnerProfile = cid || {
          id: row.user_id,
          username: CEO_USERNAME,
          display_name: p.artist_name || p.display_name || "KAZUMA",
          avatar_url: p.avatar_url || "/logo.png",
          banner_url: null,
          bio: null,
          country: "RU",
          city: null,
          genres: [],
          music_roles: ["Artist"],
          social_links: [],
          music_links: [],
          telegram_id: p.telegram_id ? String(p.telegram_id) : null,
          telegram_username: p.telegram_username || null,
          telegram_linked: Boolean(p.telegram_id),
          is_artist_verified: true,
          completion_percentage: 100,
          completion_reward_80_claimed: true,
          completion_reward_100_claimed: true,
          privacy_settings: {
            is_public: true,
            show_inventory: true,
            show_stats: true,
            show_referrals: true,
            show_music: true,
            show_in_leaderboard: true,
          },
          pinned_achievements: [],
          pinned_items: [],
          is_banned: false,
          created_at: row.updated_at,
          updated_at: row.updated_at,
        };
        return hydrateProfileWithCabinet(baseCeo, p, row.user_id);
      }

      if (isRowCeo) continue;

      const hydratedCandidate = cid
        ? hydrateProfileWithCabinet(cid, p, row.user_id)
        : hydrateProfileWithCabinet(
            {
              id: row.user_id,
              username: sanitizeUsername(p.username || ""),
              display_name: p.artist_name || p.display_name || "CXRNER Artist",
              avatar_url: p.avatar_url || null,
              banner_url: null,
              bio: null,
              country: "RU",
              city: null,
              genres: [],
              music_roles: ["Artist"],
              social_links: [],
              music_links: [],
              telegram_id: p.telegram_id ? String(p.telegram_id) : null,
              telegram_username: p.telegram_username || null,
              telegram_linked: Boolean(p.telegram_id),
              is_artist_verified: false,
              completion_percentage: 15,
              completion_reward_80_claimed: false,
              completion_reward_100_claimed: false,
              privacy_settings: {
                is_public: true,
                show_inventory: true,
                show_stats: true,
                show_referrals: true,
                show_music: true,
                show_in_leaderboard: true,
              },
              pinned_achievements: [],
              pinned_items: [],
              is_banned: false,
              created_at: row.updated_at,
              updated_at: row.updated_at,
            },
            p,
            row.user_id
          );

      if (hydratedCandidate && sanitizeUsername(hydratedCandidate.username) === clean) {
        return hydratedCandidate;
      }
    }
  }

  const store = loadLocalStore();
  const found = Object.values(store.profiles).find(
    (p) => p.username.toLowerCase() === clean
  );
  if (found) return found;

  if (clean === CEO_USERNAME) {
    return buildCeoSovereignProfile("ceo-kazumaiq");
  }
  return null;
}

let publicProfilesCache: { data: Array<{ username: string; display_name: string; is_artist_verified: boolean }>; expiresAt: number } | null = null;

export async function listPublicArtistProfiles(
  limit = 100
): Promise<Array<{ username: string; display_name: string; is_artist_verified: boolean }>> {
  const now = Date.now();
  if (publicProfilesCache && now < publicProfilesCache.expiresAt) {
    return publicProfilesCache.data.slice(0, limit);
  }

  const results: Array<{ username: string; display_name: string; is_artist_verified: boolean }> = [];
  const seen = new Set<string>();

  try {
    const users = await listAllCabinetUsers(Math.min(limit * 2, 300));
    for (const row of users) {
      const p = row.profile || {};
      const cid = p.cxrner_id as CxrnerProfile | undefined;
      if (cid?.privacy_settings?.is_public === false || cid?.is_banned) continue;
      const username = sanitizeUsername(String(cid?.username || p.username || ""));
      if (!username || seen.has(username)) continue;
      seen.add(username);
      results.push({
        username,
        display_name: String(cid?.display_name || p.artist_name || p.display_name || username),
        is_artist_verified: Boolean(cid?.is_artist_verified),
      });
    }
  } catch {
    // Fallback to local store
  }

  if (results.length === 0) {
    const store = loadLocalStore();
    for (const prof of Object.values(store.profiles)) {
      if (prof.privacy_settings?.is_public === false || prof.is_banned) continue;
      if (!prof.username || seen.has(prof.username)) continue;
      seen.add(prof.username);
      results.push({
        username: prof.username,
        display_name: prof.display_name || prof.username,
        is_artist_verified: Boolean(prof.is_artist_verified),
      });
    }
  }

  publicProfilesCache = { data: results, expiresAt: now + 60000 };
  return results.slice(0, limit);
}

export async function getProfileByUserId(
  userId: string,
  explicitEmail?: string | null
): Promise<CxrnerProfile | null> {
  if (!userId) return null;

  await repairAllPollutedCeoProfilesOnce();

  const db = await getDbForUser(userId);
  if (db) {
    const [tableRes, vault] = await Promise.all([
      runOptionalTableQuery<any>("cxrner_profiles", () =>
        db.from("cxrner_profiles").select("*").eq("id", userId).maybeSingle()
      ),
      readCabinetVault(userId, db),
    ]);

    const rawTableProf = !tableRes.error && tableRes.data ? (tableRes.data as CxrnerProfile) : null;
    const isCeo = isVerifiedCeoVault(vault, explicitEmail, userId);
    const neededRepair =
      !isCeo && isProfilePollutedByCeoBug(rawTableProf || (vault?.cxrner_id as any), vault);

    const hydrated = hydrateProfileWithCabinet(
      rawTableProf,
      vault,
      userId,
      explicitEmail
    );

    if (hydrated && neededRepair) {
      const nowIso = new Date().toISOString();
      hydrated.updated_at = nowIso;
      await writeCabinetVault(userId, (prev) => ({
        ...prev,
        ...(explicitEmail ? { email: explicitEmail } : {}),
        username: hydrated.username,
        display_name: hydrated.display_name,
        cxrner_id: hydrated,
      }));
      await syncProfileTableSafe(db, hydrated);
    }

    if (hydrated) return hydrated;
    return null;
  }

  const store = loadLocalStore();
  return store.profiles[userId] || null;
}

export async function upsertUserProfile(params: {
  userId: string;
  userEmail?: string | null;
  username?: string;
  displayName?: string;
  avatarUrl?: string | null;
  bannerUrl?: string | null;
  bio?: string | null;
  country?: string;
  city?: string | null;
  genres?: string[];
  musicRoles?: MusicRole[];
  socialLinks?: Array<{ platform: string; url: string }>;
  musicLinks?: Array<{ platform: string; url: string }>;
  telegramId?: string;
  telegramUsername?: string;
  telegramLinked?: boolean;
  privacySettings?: Partial<CxrnerProfile["privacy_settings"]>;
  equippedFrame?: string | null;
  equippedEffect?: string | null;
  equippedTitle?: string | null;
  equippedBadge?: string | null;
  equippedShowcaseItem?: string | null;
  equippedBackground?: string | null;
  pinnedAchievements?: string[];
  pinnedItems?: string[];
}): Promise<{ ok: boolean; profile: CxrnerProfile; rewardsAwarded: string[] }> {
  const existingProfile = await getProfileByUserId(params.userId, params.userEmail);
  const existingVault = await readCabinetVault(params.userId);
  const nowIso = new Date().toISOString();

  const isCeoUser = isVerifiedCeoVault(existingVault, params.userEmail, params.userId);

  const initialFallbackUsername = isCeoUser
    ? CEO_USERNAME
    : deriveCleanNonCeoUsername({
        displayName: params.displayName || existingVault?.artist_name,
        artistName: existingVault?.artist_name,
        telegramUsername: existingVault?.telegram_username,
        email: params.userEmail || existingVault?.email || existingVault?.contact_email,
        userId: params.userId,
      });

  const current: CxrnerProfile = existingProfile || {
    id: params.userId,
    username:
      (params.username && sanitizeUsername(params.username).length >= 3
        ? sanitizeUsername(params.username)
        : "") || initialFallbackUsername,
    display_name:
      (params.displayName !== undefined ? params.displayName : undefined) ||
      existingVault?.artist_name ||
      "CXRNER Artist",
    avatar_url: existingVault?.avatar_url || null,
    banner_url: null,
    bio: null,
    country: "RU",
    city: null,
    genres: [],
    music_roles: ["Artist"],
    social_links: [],
    music_links: [],
    telegram_id: existingVault?.telegram_id ? String(existingVault.telegram_id) : null,
    telegram_username: existingVault?.telegram_username || null,
    telegram_linked: Boolean(existingVault?.telegram_id),
    is_artist_verified: false,
    completion_percentage: 0,
    completion_reward_80_claimed: false,
    completion_reward_100_claimed: false,
    privacy_settings: {
      is_public: true,
      show_inventory: true,
      show_stats: true,
      show_referrals: true,
      show_music: true,
      show_in_leaderboard: true,
    },
    equipped_frame: null,
    equipped_effect: null,
    equipped_title: null,
    equipped_badge: null,
    equipped_showcase_item: null,
    equipped_background: null,
    pinned_achievements: [],
    pinned_items: [],
    is_banned: false,
    ban_reason: null,
    created_at: nowIso,
    updated_at: nowIso,
  };

  const rawUsername =
    params.username !== undefined && sanitizeUsername(params.username).length >= 3
      ? sanitizeUsername(params.username)
      : current.username;

  // Never allow non-CEO users to claim CEO username or equip CEO-only items
  const resolvedUsername = isCeoUser
    ? CEO_USERNAME
    : rawUsername === CEO_USERNAME || !rawUsername
    ? initialFallbackUsername
    : rawUsername;

  const requestedFrame = params.equippedFrame !== undefined ? params.equippedFrame : current.equipped_frame;
  const requestedEffect = params.equippedEffect !== undefined ? params.equippedEffect : current.equipped_effect;
  const requestedTitle = params.equippedTitle !== undefined ? params.equippedTitle : current.equipped_title;
  const requestedBadge =
    params.equippedBadge !== undefined
      ? params.equippedBadge === "verified" && !current.is_artist_verified
        ? current.equipped_badge
        : params.equippedBadge
      : current.equipped_badge;
  const requestedPinnedAch =
    params.pinnedAchievements !== undefined
      ? params.pinnedAchievements
      : current.pinned_achievements;

  const updated: CxrnerProfile = {
    ...current,
    username: resolvedUsername,
    display_name:
      params.displayName !== undefined
        ? params.displayName.trim() || current.display_name
        : current.display_name,
    avatar_url: params.avatarUrl !== undefined ? params.avatarUrl || null : current.avatar_url,
    banner_url: params.bannerUrl !== undefined ? params.bannerUrl || null : current.banner_url,
    bio: params.bio !== undefined ? params.bio : current.bio,
    country: params.country !== undefined ? params.country : current.country,
    city: params.city !== undefined ? params.city || null : current.city,
    genres: params.genres !== undefined ? params.genres : current.genres,
    music_roles: params.musicRoles !== undefined ? params.musicRoles : current.music_roles,
    social_links: params.socialLinks !== undefined ? params.socialLinks : current.social_links,
    music_links: params.musicLinks !== undefined ? params.musicLinks : current.music_links,
    telegram_id:
      params.telegramId !== undefined
        ? params.telegramId
        : current.telegram_id || (existingVault?.telegram_id ? String(existingVault.telegram_id) : null),
    telegram_username:
      params.telegramUsername !== undefined
        ? params.telegramUsername
        : current.telegram_username || existingVault?.telegram_username || null,
    telegram_linked:
      params.telegramLinked !== undefined
        ? params.telegramLinked
        : Boolean(
            current.telegram_linked || current.telegram_id || existingVault?.telegram_id
          ),
    privacy_settings: {
      ...current.privacy_settings,
      ...(params.privacySettings || {}),
    },
    equipped_frame: !isCeoUser && requestedFrame === "frame-ceo-sovereign" ? null : requestedFrame,
    equipped_effect: !isCeoUser && requestedEffect === "effect-ceo-crown" ? null : requestedEffect,
    equipped_title: !isCeoUser && isCeoOnlyTitle(requestedTitle) ? null : requestedTitle,
    equipped_badge: !isCeoUser && requestedBadge === "ceo_founder" ? null : requestedBadge,
    equipped_showcase_item:
      params.equippedShowcaseItem !== undefined
        ? params.equippedShowcaseItem
        : current.equipped_showcase_item,
    equipped_background:
      params.equippedBackground !== undefined
        ? params.equippedBackground
        : current.equipped_background,
    pinned_achievements: isCeoUser
      ? requestedPinnedAch
      : (requestedPinnedAch || []).filter((k) => k !== "FOUNDER_SOVEREIGN"),
    pinned_items: params.pinnedItems !== undefined ? params.pinnedItems : current.pinned_items,
    updated_at: nowIso,
  };

  const { total } = calculateProfileCompletion(updated);
  updated.completion_percentage = total;

  if (isCeoUser) {
    Object.assign(updated, elevateCeoProfile(updated, existingVault));
  }

  const rewardsAwarded: string[] = [];

  if (total >= 80 && !updated.completion_reward_80_claimed) {
    updated.completion_reward_80_claimed = true;
    await awardCxp({
      userId: updated.id,
      amount: 100,
      reason: "Бонус за заполнение профиля (80%+)",
      sourceEventType: "profile_completion_80",
    });
    await unlockAchievement({
      userId: updated.id,
      achievementKey: "PROFILE_COMPLETE",
    });
    rewardsAwarded.push("PROFILE_80_BONUS_100_CXP");
  }

  if (total >= 100 && !updated.completion_reward_100_claimed) {
    updated.completion_reward_100_claimed = true;
    await unlockAchievement({
      userId: updated.id,
      achievementKey: "PERFECT_PROFILE",
    });
    if (!updated.equipped_frame) {
      updated.equipped_frame = "frame-cyber-chrome";
    }
    rewardsAwarded.push("PERFECT_PROFILE_COSMETIC");
  }

  const stableRefCode =
    existingVault?.referral_code || buildStableReferralCode(updated.id, updated.username);

  const db = await getDbForUser(updated.id);
  if (db) {
    // 1. Primary resilient write to cxrner_cabinet_users vault
    await writeCabinetVault(updated.id, (prev) => ({
      ...prev,
      ...(params.userEmail ? { email: params.userEmail } : {}),
      username: updated.username,
      display_name: updated.display_name,
      artist_name: prev.artist_name || updated.display_name,
      avatar_url: updated.avatar_url || prev.avatar_url || null,
      referral_code: prev.referral_code || stableRefCode,
      cxrner_id: updated,
    }));

    // 2. Sync to cxrner_profiles table if it exists in Supabase
    await syncProfileTableSafe(db, updated);
  } else {
    const store = loadLocalStore();
    store.profiles[updated.id] = updated;
    saveLocalStore(store);
  }

  // Always check referral milestone progression when profile updates
  if (total >= 80 || updated.telegram_linked || updated.is_artist_verified) {
    await evaluateReferralMilestones(updated.id).catch(() => {});
  }

  return { ok: true, profile: updated, rewardsAwarded };
}

// =========================================================================
// 4. ARTIST PROFILES & VERIFICATION SYSTEM
// =========================================================================

function toDbVerificationRow(v: CxrnerArtistVerification) {
  return {
    id: v.id,
    user_id: v.user_id,
    artist_profile_id: v.artist_profile_id || null,
    stage_name: v.stage_name,
    method: v.method,
    verification_code: v.verification_code || null,
    verification_code_status: v.verification_code_status || "active",
    evidence_links: Array.isArray(v.evidence_links) ? v.evidence_links : [],
    evidence_notes: v.evidence_notes || null,
    status: v.status,
    reviewer_notes: v.reviewer_notes || null,
    reject_reason: v.reject_reason || null,
    reward_claimed: Boolean(v.reward_claimed),
    created_at: v.created_at,
    reviewed_at: v.reviewed_at || null,
    reviewed_by: v.reviewed_by || null,
  };
}

export async function getArtistProfileByUserId(userId: string): Promise<CxrnerArtistProfile | null> {
  const db = await getDbForUser(userId);
  if (db) {
    const [{ data, error }, vault] = await Promise.all([
      runOptionalTableQuery<CxrnerArtistProfile>("cxrner_artist_profiles", () =>
        db.from("cxrner_artist_profiles").select("*").eq("user_id", userId).maybeSingle()
      ),
      readCabinetVault(userId, db),
    ]);
    if (vault?.ecosystem_artist_profile) {
      const vaultArt = vault.ecosystem_artist_profile as CxrnerArtistProfile;
      if (!error && data) {
        const tDb = new Date(data.updated_at || 0).getTime();
        const tVault = new Date(vaultArt.updated_at || 0).getTime();
        return tVault >= tDb ? vaultArt : (data as CxrnerArtistProfile);
      }
      return vaultArt;
    }
    if (!error && data) return data as CxrnerArtistProfile;
    return null;
  }

  const store = loadLocalStore();
  return store.artistProfiles[userId] || null;
}

export async function upsertArtistProfile(
  userId: string,
  data: Partial<CxrnerArtistProfile>
): Promise<CxrnerArtistProfile> {
  const nowIso = new Date().toISOString();
  const current = (await getArtistProfileByUserId(userId)) || {
    id: crypto.randomUUID(),
    user_id: userId,
    stage_name: data.stage_name || "New Artist",
    project_type: "solo",
    avatar_url: null,
    banner_url: null,
    bio: null,
    genres: [],
    country: "RU",
    city: null,
    members: [],
    verification_status: "not_verified",
    created_at: nowIso,
    updated_at: nowIso,
  };

  const updated: CxrnerArtistProfile = {
    ...current,
    ...data,
    updated_at: nowIso,
  };

  const db = await getDbForUser(userId);
  if (db) {
    await writeCabinetVault(userId, (prev) => ({
      ...prev,
      ecosystem_artist_profile: updated,
    }));
    await runOptionalTableQuery("cxrner_artist_profiles", () =>
      db.from("cxrner_artist_profiles").upsert(updated)
    );
    return updated;
  }

  const store = loadLocalStore();
  store.artistProfiles[userId] = updated;
  saveLocalStore(store);
  return updated;
}

export async function getVerificationByUserId(
  userId: string
): Promise<CxrnerArtistVerification | null> {
  const db = await getDbForUser(userId);
  if (db) {
    const [{ data, error }, vault] = await Promise.all([
      runOptionalTableQuery<CxrnerArtistVerification>("cxrner_artist_verifications", () =>
        db
          .from("cxrner_artist_verifications")
          .select("*")
          .eq("user_id", userId)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle()
      ),
      readCabinetVault(userId, db),
    ]);
    const vaultVer = vault?.ecosystem_verification as CxrnerArtistVerification | undefined;
    if (vaultVer) {
      if (!error && data) {
        const tDb = new Date(data.reviewed_at || data.created_at || 0).getTime();
        const tVault = new Date(
          vaultVer.updated_at || vaultVer.reviewed_at || vaultVer.created_at || 0
        ).getTime();
        return tVault >= tDb ? vaultVer : { ...(data as CxrnerArtistVerification), ...vaultVer };
      }
      return vaultVer;
    }
    if (!error && data) return data as CxrnerArtistVerification;
    return null;
  }

  const store = loadLocalStore();
  return store.verifications[userId] || null;
}

function enrichVerificationWithVault(
  ver: CxrnerArtistVerification,
  cabinetRow?: { user_id: string; profile: Record<string, any>; updated_at: string },
  fallbackProfile?: CxrnerProfile | null,
  fallbackArtist?: CxrnerArtistProfile | null
): CxrnerArtistVerification {
  const vault = cabinetRow?.profile || {};
  const cid = (vault.cxrner_id as CxrnerProfile | undefined) || fallbackProfile || null;
  const art =
    (vault.ecosystem_artist_profile as CxrnerArtistProfile | undefined) || fallbackArtist || null;

  const tgId =
    cid?.telegram_id ||
    (vault.telegram_id ? String(vault.telegram_id) : null);
  const tgUsername =
    ver.contact_telegram ||
    cid?.telegram_username ||
    vault.telegram_username ||
    null;

  return {
    ...ver,
    stage_name:
      ver.stage_name && ver.stage_name !== "Artist"
        ? ver.stage_name
        : art?.stage_name || cid?.display_name || vault.artist_name || ver.stage_name || "Artist",
    project_type: ver.project_type || art?.project_type || "solo",
    genres:
      Array.isArray(ver.genres) && ver.genres.length > 0
        ? ver.genres
        : Array.isArray(art?.genres) && art.genres.length > 0
        ? art.genres
        : Array.isArray(cid?.genres)
        ? cid.genres
        : [],
    country: ver.country || art?.country || cid?.country || "RU",
    city: ver.city ?? art?.city ?? cid?.city ?? null,
    contact_telegram: tgUsername,
    bio: ver.bio ?? art?.bio ?? cid?.bio ?? null,
    account_summary: {
      username: cid?.username || vault.username || `artist_${ver.user_id.slice(0, 6)}`,
      display_name:
        cid?.display_name || vault.artist_name || ver.stage_name || "CXRNER Artist",
      email: vault.email || vault.contact_email || null,
      avatar_url: cid?.avatar_url || vault.avatar_url || null,
      telegram_username: tgUsername,
      telegram_id: tgId,
      telegram_linked: Boolean(cid?.telegram_linked || tgId),
      is_artist_verified: Boolean(cid?.is_artist_verified || ver.status === "verified"),
      completion_percentage: cid?.completion_percentage || 0,
      country: cid?.country || art?.country || ver.country || "RU",
      city: cid?.city || art?.city || ver.city || null,
      bio: cid?.bio || art?.bio || ver.bio || null,
      genres: Array.isArray(cid?.genres) ? cid.genres : [],
      music_roles: Array.isArray(cid?.music_roles) ? cid.music_roles : ["Artist"],
      social_links: Array.isArray(cid?.social_links) ? cid.social_links : [],
      music_links: Array.isArray(cid?.music_links) ? cid.music_links : [],
    },
    artist_profile: art,
  };
}

export async function getAllVerifications(
  statusFilter = "all"
): Promise<CxrnerArtistVerification[]> {
  const { client: db } = await getEcosystemDbClient();
  if (db) {
    const [{ data: dbRows }, users] = await Promise.all([
      runOptionalTableQuery<CxrnerArtistVerification[]>("cxrner_artist_verifications", () => {
        let query = db
          .from("cxrner_artist_verifications")
          .select("*")
          .order("created_at", { ascending: false });
        if (statusFilter !== "all") {
          query = query.eq("status", statusFilter);
        }
        return query;
      }),
      listAllCabinetUsers(500),
    ]);

    const userMap = new Map(users.map((u) => [u.user_id, u]));
    const byUserId = new Map<string, CxrnerArtistVerification>();

    if (Array.isArray(dbRows)) {
      for (const row of dbRows) {
        byUserId.set(row.user_id, row);
      }
    }

    for (const u of users) {
      const vaultVer = u.profile.ecosystem_verification as CxrnerArtistVerification | undefined;
      const cid = u.profile.cxrner_id as CxrnerProfile | undefined;
      const art = u.profile.ecosystem_artist_profile as CxrnerArtistProfile | undefined;

      if (vaultVer) {
        const existing = byUserId.get(u.user_id);
        if (!existing) {
          byUserId.set(u.user_id, vaultVer);
        } else {
          const tDb = new Date(existing.reviewed_at || existing.created_at || 0).getTime();
          const tVault = new Date(
            vaultVer.updated_at || vaultVer.reviewed_at || vaultVer.created_at || 0
          ).getTime();
          byUserId.set(
            u.user_id,
            tVault >= tDb ? { ...existing, ...vaultVer } : { ...vaultVer, ...existing }
          );
        }
      } else if (art || cid) {
        // Also surface registered artist profiles in Admin Panel so Admin can inspect & verify any artist
        const synthesizedStatus: VerificationStatus = cid?.is_artist_verified
          ? "verified"
          : art?.verification_status && art.verification_status !== "not_verified"
          ? art.verification_status
          : "not_verified";

        const synthLinks: Array<{ title: string; url: string }> = [];
        if (art?.yandex_music_url) synthLinks.push({ title: "Яндекс Музыка", url: art.yandex_music_url });
        if (art?.spotify_url) synthLinks.push({ title: "Spotify", url: art.spotify_url });
        if (art?.apple_music_url) synthLinks.push({ title: "Apple Music", url: art.apple_music_url });
        if (art?.vk_music_url) synthLinks.push({ title: "VK Музыка", url: art.vk_music_url });
        if (Array.isArray(cid?.music_links)) {
          for (const ml of cid.music_links) {
            if (ml.url && !synthLinks.some((s) => s.url === ml.url)) {
              synthLinks.push({ title: ml.platform || "Площадка", url: ml.url });
            }
          }
        }
        if (Array.isArray(cid?.social_links)) {
          for (const sl of cid.social_links) {
            if (sl.url && !synthLinks.some((s) => s.url === sl.url)) {
              synthLinks.push({ title: sl.platform || "Соцсеть", url: sl.url });
            }
          }
        }

        byUserId.set(u.user_id, {
          id: art?.id || `profile_${u.user_id}`,
          user_id: u.user_id,
          artist_profile_id: art?.id || null,
          stage_name:
            art?.stage_name || cid?.display_name || u.profile.artist_name || "CXRNER Artist",
          method: "manual",
          verification_code: null,
          verification_code_status: "active",
          evidence_links: synthLinks,
          evidence_notes: cid?.bio || art?.bio || null,
          status: synthesizedStatus,
          reward_claimed: Boolean(cid?.is_artist_verified),
          created_at: cid?.created_at || u.updated_at || new Date().toISOString(),
          updated_at: cid?.updated_at || u.updated_at || null,
        });
      }
    }

    const enriched: CxrnerArtistVerification[] = [];
    for (const [uid, ver] of byUserId.entries()) {
      const item = enrichVerificationWithVault(ver, userMap.get(uid));
      if (statusFilter === "all") {
        enriched.push(item);
      } else if (item.status === statusFilter) {
        enriched.push(item);
      }
    }

    const statusPriority: Record<string, number> = {
      pending: 0,
      needs_info: 1,
      verified: 2,
      rejected: 3,
      draft: 4,
      not_verified: 5,
    };

    return enriched.sort((a, b) => {
      const pa = statusPriority[a.status] ?? 9;
      const pb = statusPriority[b.status] ?? 9;
      if (pa !== pb) return pa - pb;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  }

  const store = loadLocalStore();
  return Object.values(store.verifications)
    .filter((v) => statusFilter === "all" || v.status === statusFilter)
    .map((v) =>
      enrichVerificationWithVault(
        v,
        undefined,
        store.profiles[v.user_id] || null,
        store.artistProfiles[v.user_id] || null
      )
    );
}

export async function generateVerificationCode(userId: string): Promise<string> {
  const randomSuffix = Math.floor(1000 + Math.random() * 9000);
  const code = `CXRNER-${randomSuffix}`;
  const nowIso = new Date().toISOString();

  const existing = await getVerificationByUserId(userId);
  const profile = await getProfileByUserId(userId);
  const nextVer: CxrnerArtistVerification = existing
    ? {
        ...existing,
        verification_code: code,
        verification_code_status: "active",
        updated_at: nowIso,
      }
    : {
        id: crypto.randomUUID(),
        user_id: userId,
        stage_name: profile?.display_name || "Artist",
        method: "code",
        verification_code: code,
        verification_code_status: "active",
        evidence_links: [],
        evidence_notes: "",
        status: "draft",
        reward_claimed: false,
        created_at: nowIso,
        updated_at: nowIso,
      };

  const db = await getDbForUser(userId);
  if (db) {
    await writeCabinetVault(userId, (prev) => ({
      ...prev,
      ecosystem_verification: nextVer,
    }));
    await runOptionalTableQuery("cxrner_artist_verifications", () =>
      db.from("cxrner_artist_verifications").upsert(toDbVerificationRow(nextVer))
    );
    return code;
  }

  const store = loadLocalStore();
  store.verifications[userId] = nextVer;
  saveLocalStore(store);
  return code;
}

export async function submitVerificationApplication(params: {
  userId: string;
  stageName: string;
  method: "oauth" | "code" | "manual";
  evidenceLinks: Array<{ title: string; url: string }>;
  evidenceNotes?: string;
  verificationCode?: string;
  projectType?: "solo" | "duo" | "band" | "collective";
  genres?: string[];
  country?: string;
  city?: string;
  contactTelegram?: string;
  bio?: string;
  releaseLinks?: string;
}): Promise<CxrnerArtistVerification> {
  const {
    userId,
    stageName,
    method,
    evidenceLinks,
    evidenceNotes,
    verificationCode,
    projectType,
    genres,
    country,
    city,
    contactTelegram,
    bio,
    releaseLinks,
  } = params;

  const nowIso = new Date().toISOString();
  const existing = await getVerificationByUserId(userId);
  const cleanStageName = stageName.trim();

  // Extract DSP URLs from evidence links to keep artist profile synchronized
  const findUrl = (keywords: string[]) =>
    evidenceLinks.find((l) => {
      const hay = `${l.title} ${l.url}`.toLowerCase();
      return keywords.some((k) => hay.includes(k));
    })?.url || undefined;

  const spotifyUrl = findUrl(["spotify"]);
  const yandexUrl = findUrl(["yandex", "яндекс"]);
  const appleUrl = findUrl(["apple"]);
  const vkUrl = findUrl(["vk.com", "vk ", "вк"]);
  const tgUrl = findUrl(["t.me", "telegram", "телеграм"]);

  const artistProf = await upsertArtistProfile(userId, {
    stage_name: cleanStageName,
    ...(projectType ? { project_type: projectType } : {}),
    ...(Array.isArray(genres) && genres.length > 0 ? { genres } : {}),
    ...(country ? { country } : {}),
    ...(city !== undefined ? { city: city || null } : {}),
    ...(bio !== undefined && bio.trim() ? { bio: bio.trim() } : {}),
    ...(spotifyUrl ? { spotify_url: spotifyUrl } : {}),
    ...(yandexUrl ? { yandex_music_url: yandexUrl } : {}),
    ...(appleUrl ? { apple_music_url: appleUrl } : {}),
    ...(vkUrl ? { vk_music_url: vkUrl } : {}),
    ...(tgUrl ? { telegram_url: tgUrl } : {}),
    verification_status: "pending",
  });

  // Also sync filled fields into CXRNER ID profile so user's profile & admin dossier stay consistent
  const currentProfile = await getProfileByUserId(userId);
  if (currentProfile) {
    const mergedMusicLinks = [...(currentProfile.music_links || [])];
    const mergedSocialLinks = [...(currentProfile.social_links || [])];

    for (const link of evidenceLinks) {
      if (!link.url) continue;
      const lower = `${link.title} ${link.url}`.toLowerCase();
      const isSocial =
        lower.includes("t.me") ||
        lower.includes("telegram") ||
        lower.includes("instagram") ||
        lower.includes("tiktok") ||
        (lower.includes("vk.com") && !lower.includes("artist"));
      if (isSocial) {
        if (!mergedSocialLinks.some((s) => s.url === link.url)) {
          mergedSocialLinks.push({ platform: link.title || "Social", url: link.url });
        }
      } else {
        if (!mergedMusicLinks.some((m) => m.url === link.url)) {
          mergedMusicLinks.push({ platform: link.title || "DSP", url: link.url });
        }
      }
    }

    await upsertUserProfile({
      userId,
      displayName: currentProfile.display_name === "CXRNER Artist" ? cleanStageName : undefined,
      bio: bio && !currentProfile.bio ? bio : undefined,
      country: country || currentProfile.country,
      city: city || currentProfile.city || undefined,
      genres:
        Array.isArray(genres) && genres.length > 0
          ? Array.from(new Set([...(currentProfile.genres || []), ...genres]))
          : undefined,
      telegramUsername:
        contactTelegram && !currentProfile.telegram_username
          ? contactTelegram.replace(/^@/, "").trim()
          : undefined,
      musicLinks: mergedMusicLinks,
      socialLinks: mergedSocialLinks,
    });
  }

  // Strictly status: "pending" — only Admin in Admin Panel can set status: "verified"
  const ver: CxrnerArtistVerification = {
    id: existing?.id || crypto.randomUUID(),
    user_id: userId,
    artist_profile_id: artistProf.id,
    stage_name: cleanStageName,
    method: method === "oauth" ? "manual" : method,
    verification_code: verificationCode || existing?.verification_code || null,
    verification_code_status: "active",
    evidence_links: evidenceLinks,
    evidence_notes: evidenceNotes || null,
    project_type: projectType || artistProf.project_type || "solo",
    genres: Array.isArray(genres) && genres.length > 0 ? genres : artistProf.genres || [],
    country: country || artistProf.country || "RU",
    city: city !== undefined ? city || null : artistProf.city || null,
    contact_telegram: contactTelegram ? contactTelegram.replace(/^@/, "").trim() : null,
    bio: bio || artistProf.bio || null,
    release_links: releaseLinks || null,
    status: "pending",
    reviewer_notes: null,
    reject_reason: null,
    reward_claimed: Boolean(existing?.reward_claimed),
    created_at: existing?.created_at || nowIso,
    updated_at: nowIso,
  };

  const db = await getDbForUser(userId);
  if (db) {
    await writeCabinetVault(userId, (prev) => ({
      ...prev,
      artist_name: cleanStageName,
      ecosystem_verification: ver,
    }));
    await runOptionalTableQuery("cxrner_artist_verifications", () =>
      db.from("cxrner_artist_verifications").upsert(toDbVerificationRow(ver))
    );
  } else {
    const store = loadLocalStore();
    store.verifications[userId] = ver;
    saveLocalStore(store);
  }

  await createNotification({
    userId,
    type: "system",
    title: "Заявка на верификацию отправлена",
    message: `Заявка для «${cleanStageName}» передана в панель администратора CXRNER. Верификация будет активирована после ручной проверки ваших данных.`,
    link: "/cabinet/verification",
  });

  return ver;
}

export async function processVerificationReview(params: {
  verificationId: string;
  targetUserId: string;
  decision: "verified" | "rejected" | "needs_info" | "not_verified";
  reviewerEmail: string;
  notes?: string;
  rejectReason?: string;
}): Promise<{ ok: boolean; status: VerificationStatus }> {
  const { targetUserId, decision, reviewerEmail, notes, rejectReason } = params;
  const reviewedAt = new Date().toISOString();
  const profile = await getProfileByUserId(targetUserId);
  const artistProf = await getArtistProfileByUserId(targetUserId);

  const existingVer = await getVerificationByUserId(targetUserId);
  const ver: CxrnerArtistVerification = existingVer || {
    id: crypto.randomUUID(),
    user_id: targetUserId,
    artist_profile_id: artistProf?.id || null,
    stage_name: artistProf?.stage_name || profile?.display_name || "CXRNER Artist",
    method: "manual",
    verification_code: null,
    verification_code_status: "active",
    evidence_links: [],
    evidence_notes: null,
    status: decision,
    reward_claimed: false,
    created_at: reviewedAt,
  };

  ver.status = decision;
  ver.reviewer_notes = notes || null;
  ver.reject_reason = rejectReason || null;
  ver.reviewed_at = reviewedAt;
  ver.reviewed_by = reviewerEmail;
  ver.updated_at = reviewedAt;
  if (decision === "verified") {
    ver.verification_code_status = "verified";
  }

  const db = await getDbForUser(targetUserId);

  if (decision === "verified") {
    if (profile) {
      profile.is_artist_verified = true;
      if (!profile.equipped_badge) profile.equipped_badge = "verified";
      profile.updated_at = reviewedAt;

      if (db) {
        await writeCabinetVault(targetUserId, (prev) => ({
          ...prev,
          cxrner_id: profile,
        }));
        await runOptionalTableQuery("cxrner_profiles", () =>
          db
            .from("cxrner_profiles")
            .update({ is_artist_verified: true, equipped_badge: profile.equipped_badge })
            .eq("id", targetUserId)
        );
      } else {
        const store = loadLocalStore();
        store.profiles[targetUserId] = profile;
        saveLocalStore(store);
      }
    }

    await upsertArtistProfile(targetUserId, {
      stage_name: ver.stage_name || artistProf?.stage_name || profile?.display_name || "Artist",
      verification_status: "verified",
      verified_at: reviewedAt,
    });

    if (!ver.reward_claimed) {
      ver.reward_claimed = true;
      await awardCxp({
        userId: targetUserId,
        amount: 100,
        reason: "Верификация артистического профиля",
        sourceEventType: "artist_verified_reward",
      });
      await unlockAchievement({
        userId: targetUserId,
        achievementKey: "VERIFIED_ARTIST",
      });
    }

    await evaluateReferralMilestones(targetUserId);

    await createNotification({
      userId: targetUserId,
      type: "verification_update",
      title: "Артистический профиль верифицирован!",
      message:
        "Поздравляем! Администратор проверил ваши данные и подтвердил аккаунт артиста. В профиле активирован статус CXRNER VERIFIED и начислено 100 CXP.",
      link: "/cabinet/profile",
    });
  } else {
    // If rejected, needs_info, or revoked (not_verified), ensure is_artist_verified is false
    if (profile && profile.is_artist_verified) {
      profile.is_artist_verified = false;
      if (profile.equipped_badge === "verified") {
        profile.equipped_badge = null;
      }
      profile.updated_at = reviewedAt;

      if (db) {
        await writeCabinetVault(targetUserId, (prev) => ({
          ...prev,
          cxrner_id: profile,
        }));
        await runOptionalTableQuery("cxrner_profiles", () =>
          db
            .from("cxrner_profiles")
            .update({ is_artist_verified: false, equipped_badge: profile.equipped_badge })
            .eq("id", targetUserId)
        );
      } else {
        const store = loadLocalStore();
        store.profiles[targetUserId] = profile;
        saveLocalStore(store);
      }
    }

    if (artistProf) {
      await upsertArtistProfile(targetUserId, {
        verification_status: decision,
        verified_at: null,
      });
    }

    if (decision === "rejected") {
      await createNotification({
        userId: targetUserId,
        type: "verification_update",
        title: "Верификация отклонена",
        message: `Причина: ${rejectReason || "Недостаточно доказательств владения карточкой артиста"}. Вы можете дополнить данные и подать заявку повторно.`,
        link: "/cabinet/verification",
      });
    } else if (decision === "needs_info") {
      await createNotification({
        userId: targetUserId,
        type: "verification_update",
        title: "Требуются дополнительные данные",
        message: notes || "Администратор запросил уточняющую информацию по вашей заявке на верификацию.",
        link: "/cabinet/verification",
      });
    } else if (decision === "not_verified") {
      await createNotification({
        userId: targetUserId,
        type: "verification_update",
        title: "Статус верификации изменён",
        message: notes || "Статус верификации аккаунта артиста был снят администратором.",
        link: "/cabinet/verification",
      });
    }
  }

  if (db) {
    await writeCabinetVault(targetUserId, (prev) => ({
      ...prev,
      ecosystem_verification: ver,
    }));
    await runOptionalTableQuery("cxrner_artist_verifications", () =>
      db.from("cxrner_artist_verifications").upsert(toDbVerificationRow(ver))
    );
  } else {
    const store = loadLocalStore();
    store.verifications[targetUserId] = ver;
    saveLocalStore(store);
  }

  return { ok: true, status: decision };
}

// =========================================================================
// 5. CXRNER DROP & INVENTORY (Procedural Specimens, Equips, Showcase)
// =========================================================================

function toCoreInventoryRow(item: DropInventoryItem) {
  return {
    id: item.id,
    user_id: item.user_id,
    item_id: item.item_id,
    item_name: item.item_name,
    collection_name: item.collection_name,
    rarity: item.rarity,
    serial_number: item.serial_number,
    description: item.description,
    image_url: item.image_url,
    model_3d_type: item.model_3d_type,
    model_color: item.model_color,
    obtained_via: item.obtained_via,
    is_equipped: Boolean(item.is_equipped),
    is_pinned: Boolean(item.is_pinned),
    is_hidden: Boolean(item.is_hidden),
    created_at: item.created_at,
  };
}

export async function getUserInventory(userId: string): Promise<DropInventoryItem[]> {
  if (userId === "ceo-kazumaiq") {
    return buildCeoSovereignInventory(userId);
  }
  const db = await getDbForUser(userId);
  if (db) {
    const [{ data: dbRows, error: dbErr }, vault] = await Promise.all([
      runOptionalTableQuery<DropInventoryItem[]>("cxrner_drop_inventory", () =>
        db
          .from("cxrner_drop_inventory")
          .select("*")
          .eq("user_id", userId)
          .order("created_at", { ascending: false })
      ),
      readCabinetVault(userId, db),
    ]);

    const isCeoVault = isVerifiedCeoVault(vault, undefined, userId);

    const vaultItems = Array.isArray(vault?.ecosystem_inventory)
      ? (vault.ecosystem_inventory as DropInventoryItem[])
      : [];
    const removedIds = new Set<string>(
      Array.isArray(vault?.ecosystem_removed_item_ids)
        ? (vault.ecosystem_removed_item_ids as string[])
        : []
    );

    const dbList = !dbErr && Array.isArray(dbRows) ? (dbRows as DropInventoryItem[]) : [];

    if (dbList.length > 0 || vaultItems.length > 0) {
      const mergedById = new Map<string, DropInventoryItem>();
      // First index vault items (which carry full rich metadata)
      for (const vItem of vaultItems) {
        if (!vItem?.id || removedIds.has(vItem.id)) continue;
        mergedById.set(vItem.id, enrichInventoryItem(vItem));
      }
      // Then merge relational rows (preserving any vault overrides while adding any relational-only rows)
      for (const row of dbList) {
        if (!row?.id || removedIds.has(row.id)) continue;
        const existing = mergedById.get(row.id);
        mergedById.set(row.id, enrichInventoryItem({ ...row, ...(existing || {}) }));
      }

      let mergedList = Array.from(mergedById.values()).sort(
        (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
      );

      if (isCeoVault && mergedList.length < 6) {
        const ceoItems = buildCeoSovereignInventory(userId);
        const existingItemIds = new Set(mergedList.map((i) => i.item_id));
        mergedList = [...mergedList, ...ceoItems.filter((c) => !existingItemIds.has(c.item_id))];
      }

      // If vault was missing items that existed in relational table, reconcile vault in background
      if (mergedList.length > vaultItems.length) {
        void writeCabinetVault(userId, (prev) => ({
          ...prev,
          ecosystem_starter_granted: true,
          ecosystem_inventory: mergedList,
        }));
      }

      return mergedList;
    }

    if (isCeoVault) {
      const ceoItems = buildCeoSovereignInventory(userId);
      await writeCabinetVault(userId, (prev) => ({
        ...prev,
        ecosystem_starter_granted: true,
        ecosystem_inventory: ceoItems,
      }));
      return ceoItems;
    }

    if (vault?.ecosystem_starter_granted) {
      return [];
    }

    // Grant & PERSIST starter item once for new user
    const starterSpec = DROP_SPECIMENS[0];
    const initialItem = enrichInventoryItem({
      id: crypto.randomUUID(),
      user_id: userId,
      item_id: starterSpec.item_id,
      item_name: starterSpec.item_name,
      specimen_code: starterSpec.specimen_code,
      specimen_class: starterSpec.specimen_class,
      collection_name: starterSpec.collection_name,
      rarity: starterSpec.rarity,
      drop_chance: starterSpec.drop_chance,
      serial_number: 135,
      description: starterSpec.description,
      image_url: starterSpec.image_url || `/drop/items/${starterSpec.item_id}.svg`,
      model_3d_type: "procedural",
      model_color: starterSpec.model_color,
      obtained_via: "starter_drop",
      is_equipped: true,
      is_pinned: true,
      is_hidden: false,
      created_at: new Date().toISOString(),
    });

    await Promise.all([
      runOptionalTableQuery("cxrner_drop_inventory", () =>
        db.from("cxrner_drop_inventory").insert(toCoreInventoryRow(initialItem))
      ),
      writeCabinetVault(userId, (prev) => {
        if (prev.ecosystem_starter_granted && Array.isArray(prev.ecosystem_inventory)) {
          return prev;
        }
        return {
          ...prev,
          ecosystem_starter_granted: true,
          ecosystem_inventory: [initialItem],
        };
      }),
    ]);

    return [initialItem];
  }

  // Local fallback
  const store = loadLocalStore();
  const list = store.inventory[userId];
  if (list && list.length > 0) return list.map(enrichInventoryItem);

  const starterItem = DROP_SPECIMENS[0];
  const initialItem: DropInventoryItem = {
    id: crypto.randomUUID(),
    user_id: userId,
    item_id: starterItem.item_id,
    item_name: starterItem.item_name,
    specimen_code: starterItem.specimen_code,
    specimen_class: starterItem.specimen_class,
    collection_name: starterItem.collection_name,
    rarity: starterItem.rarity,
    drop_chance: starterItem.drop_chance,
    serial_number: 135,
    description: starterItem.description,
    image_url: starterItem.image_url || `/drop/items/${starterItem.item_id}.svg`,
    model_3d_type: "procedural",
    model_color: starterItem.model_color,
    obtained_via: "starter_drop",
    is_equipped: true,
    is_pinned: true,
    is_hidden: false,
    created_at: new Date().toISOString(),
  };

  store.inventory[userId] = [initialItem];
  saveLocalStore(store);
  return [initialItem];
}

export async function openDropCase(
  userIdOrParams: string | { userId: string; caseId?: string; deductCost?: boolean }
): Promise<{
  ok: boolean;
  item: DropInventoryItem;
  duplicate: boolean;
  achievementsUnlocked: string[];
  isSpecialReward: boolean;
  claimCode?: string;
  historyEntry?: DropHistoryEntry;
  caseConfig: DropCaseConfig;
  balanceAfter?: number;
  pityState?: DropPityState;
  triggeredPity?: "rare" | "epic" | null;
}> {
  const userId = typeof userIdOrParams === "string" ? userIdOrParams : userIdOrParams.userId;
  const targetCaseId =
    typeof userIdOrParams === "string"
      ? "case_001_archive"
      : userIdOrParams.caseId || "case_001_archive";
  const deductCost =
    typeof userIdOrParams === "object" && Boolean(userIdOrParams.deductCost);

  const caseConfig = DROP_CASES.find((c) => c.id === targetCaseId) || DROP_CASES[0];

  const pickByRarity = (rarityToPick: ItemRarity): (typeof DROP_SPECIMENS)[number] => {
    if (rarityToPick === "special_reward") {
      const specialPool = DROP_SPECIMENS.filter((s) => s.is_special_reward);
      return (
        specialPool[Math.floor(Math.random() * specialPool.length)] ||
        DROP_SPECIMENS[DROP_SPECIMENS.length - 1]
      );
    }
    let candidates = DROP_SPECIMENS.filter(
      (s) => s.rarity === rarityToPick && (!s.case_id || s.case_id === caseConfig.id)
    );
    if (candidates.length === 0) {
      candidates = DROP_SPECIMENS.filter((s) => s.rarity === rarityToPick);
    }
    return candidates[Math.floor(Math.random() * candidates.length)] || DROP_SPECIMENS[0];
  };

  // 1. Roll base random rarity
  const roll = Math.random() * 100;
  const rates = caseConfig.drop_rates;

  let targetRarity: ItemRarity = "common";
  let isSpecialReward = false;

  const specialThreshold = rates.special_reward;
  const mythicThreshold = specialThreshold + rates.mythic;
  const legendaryThreshold = mythicThreshold + rates.legendary;
  const epicThreshold = legendaryThreshold + rates.epic;
  const rareThreshold = epicThreshold + rates.rare;

  if (roll < specialThreshold) {
    targetRarity = "special_reward";
    isSpecialReward = true;
  } else if (roll < mythicThreshold) {
    targetRarity = "mythic";
  } else if (roll < legendaryThreshold) {
    targetRarity = "legendary";
  } else if (roll < epicThreshold) {
    targetRarity = "epic";
  } else if (roll < rareThreshold) {
    targetRarity = "rare";
  } else {
    targetRarity = "common";
  }

  let picked = pickByRarity(targetRarity);
  const serialNumber = Math.floor(100 + Math.random() * 8900);
  const nowIso = new Date().toISOString();

  const buildArtifactsForPick = (
    spec: (typeof DROP_SPECIMENS)[number],
    specialFlag: boolean
  ) => {
    let generatedCode: string | undefined;
    let generatedClaim: SpecialRewardClaim | undefined;
    if (specialFlag) {
      const codePrefix = spec.specimen_code || "CV-2026";
      generatedCode = `${codePrefix}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
      generatedClaim = {
        id: crypto.randomUUID(),
        user_id: userId,
        reward_id: spec.item_id,
        reward_name: spec.item_name,
        claim_code: generatedCode,
        status: "WON",
        won_at: nowIso,
      };
    }

    const builtItem: DropInventoryItem = {
      id: crypto.randomUUID(),
      user_id: userId,
      item_id: spec.item_id,
      item_name: spec.item_name,
      specimen_code: spec.specimen_code,
      specimen_class: spec.specimen_class,
      collection_name: spec.collection_name,
      rarity: spec.rarity,
      drop_chance: spec.drop_chance,
      serial_number: serialNumber,
      description: spec.description,
      image_url: spec.image_url || `/drop/items/${spec.item_id}.svg`,
      model_3d_type: "procedural",
      model_color: spec.model_color,
      obtained_via: caseConfig.slug,
      is_equipped: false,
      is_pinned: true,
      is_hidden: false,
      ...(specialFlag ? { is_special_reward: true, claim_code: generatedCode } : {}),
      created_at: nowIso,
    };

    const builtHistory: DropHistoryEntry = {
      id: crypto.randomUUID(),
      user_id: userId,
      case_id: caseConfig.id,
      case_name: caseConfig.name,
      item_id: spec.item_id,
      item_name: spec.item_name,
      rarity: spec.rarity,
      serial_number: serialNumber,
      cxp_spent: caseConfig.price_cxp,
      created_at: nowIso,
    };

    return {
      claimCode: generatedCode,
      claimRecord: generatedClaim,
      newItem: builtItem,
      historyEntry: builtHistory,
    };
  };

  let { claimCode, claimRecord, newItem, historyEntry } = buildArtifactsForPick(
    picked,
    isSpecialReward
  );

  let duplicate = false;
  let pinnedCount = 0;
  let balanceAfter: number | undefined = undefined;
  let pityState: DropPityState = {
    rareCounter: 0,
    epicCounter: 0,
    totalOpened: 0,
    rareThreshold: 5,
    epicThreshold: 10,
  };
  let triggeredPity: "rare" | "epic" | null = null;

  let totalInventoryList: DropInventoryItem[] = [];
  const db = await getDbForUser(userId);

  if (db) {
    let insufficientError: string | null = null;
    let syncedWallet: CxpWallet | null = null;
    let syncedDebitTx: CxpTransaction | null = null;

    // Single atomic vault read+write (eliminates sequential DB roundtrips & enforces pity guarantees)
    await writeCabinetVault(userId, (prev) => {
      const inv = Array.isArray(prev.ecosystem_inventory)
        ? [...(prev.ecosystem_inventory as DropInventoryItem[])]
        : [];

      const prevPity = (prev.ecosystem_pity as Partial<DropPityState> | undefined) || {};
      const curRare = Number(prevPity.rareCounter || 0);
      const curEpic = Number(prevPity.epicCounter || 0);
      const curTotal = Number(prevPity.totalOpened || 0);

      let resolvedRarity = targetRarity;
      let resolvedSpecial = isSpecialReward;
      let localTriggeredPity: "rare" | "epic" | null = null;

      if (deductCost) {
        const isEpicOrBetter = ["epic", "legendary", "mythic", "special_reward"].includes(
          resolvedRarity
        );
        if (curEpic >= 9 && !isEpicOrBetter) {
          resolvedRarity = "epic";
          resolvedSpecial = false;
          localTriggeredPity = "epic";
        } else if (curRare >= 4 && resolvedRarity === "common") {
          resolvedRarity = "rare";
          resolvedSpecial = false;
          localTriggeredPity = "rare";
        }
      }

      if (resolvedRarity !== targetRarity) {
        picked = pickByRarity(resolvedRarity);
        isSpecialReward = resolvedSpecial;
        const rebuilt = buildArtifactsForPick(picked, isSpecialReward);
        claimCode = rebuilt.claimCode;
        claimRecord = rebuilt.claimRecord;
        newItem = rebuilt.newItem;
        historyEntry = rebuilt.historyEntry;
      }
      triggeredPity = localTriggeredPity;

      duplicate = inv.some((i) => i.item_id === picked.item_id);
      pinnedCount = inv.filter((i) => i.is_pinned).length;
      newItem.is_pinned = pinnedCount < 6;

      let nextWallet = prev.ecosystem_wallet as CxpWallet | undefined;
      let nextTxs = Array.isArray(prev.ecosystem_transactions)
        ? [...(prev.ecosystem_transactions as CxpTransaction[])]
        : [];

      const isCeoVault = isVerifiedCeoVault(prev, undefined, userId);

      if (deductCost) {
        let curBalance =
          nextWallet && typeof nextWallet.balance === "number" ? nextWallet.balance : 100;
        if (isCeoVault && curBalance < caseConfig.price_cxp) {
          curBalance = 99999;
        }
        if (curBalance < caseConfig.price_cxp) {
          insufficientError = `Недостаточно CXP для открытия ${caseConfig.name}. Требуется: ${caseConfig.price_cxp} CXP. Текущий баланс: ${curBalance} CXP.`;
          balanceAfter = curBalance;
          return prev;
        }
        const updatedBal = curBalance - caseConfig.price_cxp;
        balanceAfter = updatedBal;
        nextWallet = {
          user_id: userId,
          balance: updatedBal,
          total_earned: nextWallet?.total_earned ?? (isCeoVault ? 99999 : 100),
          total_spent: (nextWallet?.total_spent ?? 0) + caseConfig.price_cxp,
          updated_at: nowIso,
        };
        syncedWallet = nextWallet;
        const debitTx: CxpTransaction = {
          id: crypto.randomUUID(),
          user_id: userId,
          amount: -caseConfig.price_cxp,
          operation_type: "debit",
          reason: `Открытие кейса ${caseConfig.name}`,
          source_event_type: "drop_case_open",
          source_event_id: `case_${caseConfig.id}_${newItem.id}`,
          created_at: nowIso,
        };
        syncedDebitTx = debitTx;
        nextTxs.unshift(debitTx);
      }

      const nextRare = resolvedRarity === "common" ? curRare + 1 : 0;
      const nextEpic = ["epic", "legendary", "mythic", "special_reward"].includes(resolvedRarity)
        ? 0
        : curEpic + 1;
      const nextTotal = curTotal + 1;

      pityState = {
        rareCounter: nextRare,
        epicCounter: nextEpic,
        totalOpened: nextTotal,
        rareThreshold: 5,
        epicThreshold: 10,
      };

      inv.unshift(newItem);
      totalInventoryList = inv;

      const hist = Array.isArray(prev.ecosystem_drop_history)
        ? [...(prev.ecosystem_drop_history as DropHistoryEntry[])]
        : [];
      hist.unshift(historyEntry);

      const claims = Array.isArray(prev.ecosystem_special_claims)
        ? [...(prev.ecosystem_special_claims as SpecialRewardClaim[])]
        : [];
      if (claimRecord) claims.unshift(claimRecord);

      const notifs = Array.isArray(prev.ecosystem_notifications)
        ? [...(prev.ecosystem_notifications as NotificationItem[])]
        : [];
      notifs.unshift({
        id: crypto.randomUUID(),
        user_id: userId,
        type: "drop_item",
        title: isSpecialReward
          ? `СПЕЦИАЛЬНАЯ НАГРАДА: ${picked.item_name}!`
          : `Получен предмет: ${picked.item_name}!`,
        message: isSpecialReward
          ? `Поздравляем! Вы выиграли спец-привилегию лейбла (${picked.item_name}). Промо-код активации: ${claimCode}`
          : `Редкость: ${picked.rarity.toUpperCase()} (#${serialNumber}). Добавлен в личный инвентарь.`,
        link: "/drop",
        is_read: false,
        created_at: nowIso,
      });

      return {
        ...prev,
        ecosystem_starter_granted: true,
        ecosystem_pity: pityState,
        ...(nextWallet ? { ecosystem_wallet: nextWallet } : {}),
        ...(deductCost ? { ecosystem_transactions: nextTxs.slice(0, 200) } : {}),
        ecosystem_inventory: inv,
        ecosystem_drop_history: hist.slice(0, 200),
        ecosystem_special_claims: claims,
        ecosystem_notifications: notifs.slice(0, 100),
      };
    });

    if (insufficientError) {
      throw new Error(insufficientError);
    }

    // Parallel relational sync (awaited so Vercel serverless functions never terminate before saving!)
    await Promise.allSettled([
      runOptionalTableQuery("cxrner_drop_inventory", () =>
        db.from("cxrner_drop_inventory").insert(toCoreInventoryRow(newItem))
      ),
      runOptionalTableQuery("cxrner_drop_history", () =>
        db.from("cxrner_drop_history").insert(historyEntry)
      ),
      syncedWallet
        ? runOptionalTableQuery("cxrner_cxp_wallet", () =>
            db.from("cxrner_cxp_wallet").upsert(syncedWallet!)
          )
        : Promise.resolve(null),
      syncedDebitTx
        ? runOptionalTableQuery("cxrner_cxp_transactions", () =>
            db.from("cxrner_cxp_transactions").insert(syncedDebitTx!)
          )
        : Promise.resolve(null),
      claimRecord
        ? runOptionalTableQuery("special_reward_claims", () =>
            db.from("special_reward_claims").insert(claimRecord)
          )
        : Promise.resolve(null),
    ]);

    if (deductCost) {
      // Non-critical achievement checks run asynchronously
      void (async () => {
        try {
          await unlockAchievement({ userId, achievementKey: "FIRST_DROP" });
          if (["epic", "legendary", "mythic", "special_reward"].includes(picked.rarity)) {
            await unlockAchievement({ userId, achievementKey: "RARE_FIND" });
          }
          const uniqueCount = new Set(totalInventoryList.map((i) => i.item_id)).size;
          if (uniqueCount >= 5) {
            await unlockAchievement({ userId, achievementKey: "SPECIMEN_COLLECTOR" });
          }
        } catch {}
      })();

      return {
        ok: true,
        item: newItem,
        duplicate,
        achievementsUnlocked: [],
        isSpecialReward,
        claimCode,
        historyEntry,
        caseConfig,
        balanceAfter,
        pityState,
        triggeredPity,
      };
    }
  } else {
    const currentInventory = await getUserInventory(userId);
    duplicate = currentInventory.some((i) => i.item_id === picked.item_id);
    pinnedCount = currentInventory.filter((i) => i.is_pinned).length;
    newItem.is_pinned = pinnedCount < 6;

    const store = loadLocalStore();
    if (claimRecord) {
      if (!store.specialClaims) store.specialClaims = {};
      const claimsList = store.specialClaims[userId] || [];
      claimsList.unshift(claimRecord);
      store.specialClaims[userId] = claimsList;
    }

    const list = store.inventory[userId] || [];
    list.unshift(newItem);
    store.inventory[userId] = list;
    totalInventoryList = list;

    if (!store.dropHistory) store.dropHistory = {};
    const historyList = store.dropHistory[userId] || [];
    historyList.unshift(historyEntry);
    store.dropHistory[userId] = historyList;
    saveLocalStore(store);
  }

  // 3. Achievements (synchronous for unit tests / non-fast mode)
  const achievementsUnlocked: string[] = [];

  const res1 = await unlockAchievement({ userId, achievementKey: "FIRST_DROP" });
  if (!res1.alreadyUnlocked) achievementsUnlocked.push("FIRST_DROP");

  if (["epic", "legendary", "mythic", "special_reward"].includes(picked.rarity)) {
    const res2 = await unlockAchievement({ userId, achievementKey: "RARE_FIND" });
    if (!res2.alreadyUnlocked) achievementsUnlocked.push("RARE_FIND");
  }

  const uniqueCount = new Set(totalInventoryList.map((i) => i.item_id)).size;
  if (uniqueCount >= 5) {
    const res3 = await unlockAchievement({ userId, achievementKey: "SPECIMEN_COLLECTOR" });
    if (!res3.alreadyUnlocked) achievementsUnlocked.push("SPECIMEN_COLLECTOR");
  }

  if (
    ["specimen_chrome_spike_16", "specimen_void_crown_17", "specimen_chrome_chain_09"].includes(
      picked.item_id
    )
  ) {
    const res4 = await unlockAchievement({ userId, achievementKey: "CHROME_MASTER" });
    if (!res4.alreadyUnlocked) achievementsUnlocked.push("CHROME_MASTER");
  }

  if (!db) {
    await createNotification({
      userId,
      type: "drop_item",
      title: isSpecialReward
        ? `СПЕЦИАЛЬНАЯ НАГРАДА: ${picked.item_name}!`
        : `Получен предмет: ${picked.item_name}!`,
      message: isSpecialReward
        ? `Поздравляем! Вы выиграли спец-привилегию лейбла (${picked.item_name}). Промо-код активации: ${claimCode}`
        : `Редкость: ${picked.rarity.toUpperCase()} (#${serialNumber}). Добавлен в личный инвентарь.`,
      link: "/cabinet/drop/inventory",
    });
  }

  return {
    ok: true,
    item: newItem,
    duplicate,
    achievementsUnlocked,
    isSpecialReward,
    claimCode,
    historyEntry,
    caseConfig,
    balanceAfter,
  };
}

export async function getDropHistory(
  userId: string,
  rarityFilter?: string
): Promise<DropHistoryEntry[]> {
  const db = await getDbForUser(userId);
  if (db) {
    let query = db
      .from("cxrner_drop_history")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });

    if (rarityFilter && rarityFilter !== "all") {
      query = query.eq("rarity", rarityFilter);
    }

    const [{ data, error }, vault] = await Promise.all([query, readCabinetVault(userId, db)]);
    const dbHist = !error && Array.isArray(data) ? (data as DropHistoryEntry[]) : [];
    const vaultHist = Array.isArray(vault?.ecosystem_drop_history)
      ? (vault.ecosystem_drop_history as DropHistoryEntry[])
      : [];

    const mergedById = new Map<string, DropHistoryEntry>();
    for (const h of [...vaultHist, ...dbHist]) {
      if (h?.id && !mergedById.has(h.id)) {
        mergedById.set(h.id, h);
      }
    }

    const combined = Array.from(mergedById.values()).sort(
      (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
    );
    if (!rarityFilter || rarityFilter === "all") return combined;
    return combined.filter((h) => h.rarity === rarityFilter);
  }

  const store = loadLocalStore();
  const list = (store.dropHistory && store.dropHistory[userId]) || [];
  if (!rarityFilter || rarityFilter === "all") return list;
  return list.filter((h) => h.rarity === rarityFilter);
}

export async function getSpecialRewardClaims(userId: string): Promise<SpecialRewardClaim[]> {
  const db = await getDbForUser(userId);
  if (db) {
    const [{ data, error }, vault] = await Promise.all([
      db
        .from("special_reward_claims")
        .select("*")
        .eq("user_id", userId)
        .order("won_at", { ascending: false }),
      readCabinetVault(userId, db),
    ]);

    const dbClaims = !error && Array.isArray(data) ? (data as SpecialRewardClaim[]) : [];
    const vaultClaims = Array.isArray(vault?.ecosystem_special_claims)
      ? (vault.ecosystem_special_claims as SpecialRewardClaim[])
      : [];

    const mergedById = new Map<string, SpecialRewardClaim>();
    for (const c of [...dbClaims, ...vaultClaims]) {
      const key = c?.id || c?.claim_code;
      if (key && !mergedById.has(key)) {
        mergedById.set(key, c);
      }
    }
    return Array.from(mergedById.values()).sort(
      (a, b) => new Date(b.won_at || 0).getTime() - new Date(a.won_at || 0).getTime()
    );
  }

  const store = loadLocalStore();
  return (store.specialClaims && store.specialClaims[userId]) || [];
}

export async function getAllSpecialRewardClaims(): Promise<SpecialRewardClaim[]> {
  const { client: db } = await getEcosystemDbClient();
  if (db) {
    const [{ data, error }, users] = await Promise.all([
      db.from("special_reward_claims").select("*").order("won_at", { ascending: false }),
      listAllCabinetUsers(500),
    ]);

    const mergedById = new Map<string, SpecialRewardClaim>();
    if (!error && Array.isArray(data)) {
      for (const c of data as SpecialRewardClaim[]) {
        const key = c?.id || c?.claim_code;
        if (key) mergedById.set(key, c);
      }
    }
    for (const u of users) {
      if (Array.isArray(u.profile.ecosystem_special_claims)) {
        for (const c of u.profile.ecosystem_special_claims as SpecialRewardClaim[]) {
          const key = c?.id || c?.claim_code;
          if (key && !mergedById.has(key)) {
            mergedById.set(key, c);
          }
        }
      }
    }
    return Array.from(mergedById.values()).sort(
      (a, b) => new Date(b.won_at || 0).getTime() - new Date(a.won_at || 0).getTime()
    );
  }

  const store = loadLocalStore();
  const all: SpecialRewardClaim[] = [];
  if (store.specialClaims) {
    for (const list of Object.values(store.specialClaims)) {
      all.push(...list);
    }
  }
  return all.sort((a, b) => new Date(b.won_at).getTime() - new Date(a.won_at).getTime());
}

export async function updateSpecialClaimStatus(params: {
  claimId: string;
  status: "WON" | "PENDING_CLAIM" | "CLAIMED" | "REDEEMED" | "EXPIRED";
  notes?: string;
  adminId?: string;
}): Promise<boolean> {
  const { claimId, status, notes, adminId } = params;
  const nowIso = new Date().toISOString();

  const { client: db } = await getEcosystemDbClient();
  if (db) {
    const updates: Record<string, any> = {
      status,
      admin_notes: notes || null,
      admin_id: adminId || null,
    };
    if (status === "CLAIMED") updates.claimed_at = nowIso;
    if (status === "REDEEMED") updates.redeemed_at = nowIso;

    await db.from("special_reward_claims").update(updates).eq("id", claimId).then(() => undefined);

    const users = await listAllCabinetUsers(500);
    for (const u of users) {
      const claims = Array.isArray(u.profile.ecosystem_special_claims)
        ? (u.profile.ecosystem_special_claims as SpecialRewardClaim[])
        : [];
      if (claims.some((c) => c.id === claimId)) {
        await writeCabinetVault(u.user_id, (prev) => {
          const prevClaims = Array.isArray(prev.ecosystem_special_claims)
            ? (prev.ecosystem_special_claims as SpecialRewardClaim[])
            : [];
          return {
            ...prev,
            ecosystem_special_claims: prevClaims.map((c) =>
              c.id === claimId
                ? {
                    ...c,
                    status,
                    ...(notes ? { admin_notes: notes } : {}),
                    ...(adminId ? { admin_id: adminId } : {}),
                    ...(status === "CLAIMED" ? { claimed_at: nowIso } : {}),
                    ...(status === "REDEEMED" ? { redeemed_at: nowIso } : {}),
                  }
                : c
            ),
          };
        });
        break;
      }
    }
    return true;
  }

  const store = loadLocalStore();
  if (store.specialClaims) {
    for (const list of Object.values(store.specialClaims)) {
      const found = list.find((c) => c.id === claimId);
      if (found) {
        found.status = status;
        if (notes) found.admin_notes = notes;
        if (adminId) found.admin_id = adminId;
        if (status === "CLAIMED") found.claimed_at = nowIso;
        if (status === "REDEEMED") found.redeemed_at = nowIso;
        saveLocalStore(store);
        return true;
      }
    }
  }
  return true;
}

export interface AdminDropPlayerSummary {
  user_id: string;
  username: string;
  display_name: string;
  email: string | null;
  is_verified: boolean;
  is_ceo: boolean;
  balance: number;
  total_earned: number;
  total_spent: number;
  items_count: number;
  drops_count: number;
  items: DropInventoryItem[];
}

export interface AdminRecentDropEntry extends DropHistoryEntry {
  username?: string;
  display_name?: string;
}

export async function getDropAnalytics(): Promise<{
  totalOpened: number;
  totalCxpSpent: number;
  totalCxpInCirculation: number;
  totalArtifactsInInventories: number;
  rarityBreakdown: Record<string, number>;
  specialRewardsWon: number;
  recentDrops: AdminRecentDropEntry[];
  playersSummary: AdminDropPlayerSummary[];
  catalogSpecimens: typeof DROP_SPECIMENS;
}> {
  const rarityBreakdown: Record<string, number> = {
    common: 0,
    rare: 0,
    epic: 0,
    legendary: 0,
    mythic: 0,
    special_reward: 0,
  };
  let totalOpened = 0;
  let totalCxpSpent = 0;
  let totalCxpInCirculation = 0;
  let totalArtifactsInInventories = 0;
  let specialRewardsWon = 0;

  const { client: db } = await getEcosystemDbClient();
  if (db) {
    const [{ data: histData }, { data: invData }, { data: walletData }, users] = await Promise.all([
      db.from("cxrner_drop_history").select("*").order("created_at", { ascending: false }).limit(500),
      db.from("cxrner_drop_inventory").select("*").order("created_at", { ascending: false }).limit(1000),
      db.from("cxrner_cxp_wallet").select("*"),
      listAllCabinetUsers(500),
    ]);

    const userMap = new Map(users.map((u) => [u.user_id, u.profile]));
    const dbWalletMap = new Map<string, CxpWallet>();
    if (Array.isArray(walletData)) {
      for (const w of walletData as CxpWallet[]) {
        if (w?.user_id) dbWalletMap.set(w.user_id, w);
      }
    }

    const dbInvByUser = new Map<string, DropInventoryItem[]>();
    if (Array.isArray(invData)) {
      for (const row of invData as DropInventoryItem[]) {
        if (!row?.user_id) continue;
        const arr = dbInvByUser.get(row.user_id) || [];
        arr.push(row);
        dbInvByUser.set(row.user_id, arr);
      }
    }

    const allHistMap = new Map<string, AdminRecentDropEntry>();
    if (Array.isArray(histData)) {
      for (const h of histData as DropHistoryEntry[]) {
        if (!h?.id) continue;
        const prof = userMap.get(h.user_id) || {};
        const cid = (prof.cxrner_id || {}) as Partial<CxrnerProfile>;
        allHistMap.set(h.id, {
          ...h,
          username: cid.username || prof.username || `user_${String(h.user_id).slice(0, 6)}`,
          display_name: cid.display_name || prof.artist_name || cid.username || "Артист",
        });
      }
    }

    const playersSummary: AdminDropPlayerSummary[] = [];

    for (const u of users) {
      const p = u.profile || {};
      const cid = (p.cxrner_id || {}) as Partial<CxrnerProfile>;
      const ver = (p.ecosystem_verification || {}) as Partial<CxrnerArtistVerification>;
      const username = cid.username || p.username || `user_${u.user_id.slice(0, 6)}`;
      const displayName = cid.display_name || p.artist_name || username;
      const email = p.email || p.contact_email || null;
      const isCeo = isVerifiedCeoVault(p, email, u.user_id);

      const vHist = Array.isArray(p.ecosystem_drop_history)
        ? (p.ecosystem_drop_history as DropHistoryEntry[])
        : [];
      for (const h of vHist) {
        if (h?.id && !allHistMap.has(h.id)) {
          allHistMap.set(h.id, {
            ...h,
            username,
            display_name: displayName,
          });
        }
      }

      const removedIds = new Set<string>(
        Array.isArray(p.ecosystem_removed_item_ids) ? (p.ecosystem_removed_item_ids as string[]) : []
      );
      const itemMap = new Map<string, DropInventoryItem>();
      const vInv = Array.isArray(p.ecosystem_inventory)
        ? (p.ecosystem_inventory as DropInventoryItem[])
        : [];
      for (const item of vInv) {
        if (item?.id && !removedIds.has(item.id)) {
          itemMap.set(item.id, enrichInventoryItem(item));
        }
      }
      for (const row of dbInvByUser.get(u.user_id) || []) {
        if (row?.id && !removedIds.has(row.id)) {
          const prev = itemMap.get(row.id);
          itemMap.set(row.id, enrichInventoryItem({ ...row, ...(prev || {}) }));
        }
      }
      let items = Array.from(itemMap.values()).sort(
        (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
      );
      if (isCeo && items.length < 6) {
        const ceoItems = buildCeoSovereignInventory(u.user_id);
        const existingIds = new Set(items.map((i) => i.item_id));
        items = [...items, ...ceoItems.filter((c) => !existingIds.has(c.item_id))];
      }

      const vWallet = p.ecosystem_wallet as CxpWallet | undefined;
      const tWallet = dbWalletMap.get(u.user_id);
      let balance = vWallet?.balance ?? tWallet?.balance ?? 100;
      let totalEarned = vWallet?.total_earned ?? tWallet?.total_earned ?? 100;
      const totalSpent = vWallet?.total_spent ?? tWallet?.total_spent ?? 0;
      if (isCeo && balance < 50000) {
        balance = 99999;
        totalEarned = 99999;
      }

      totalCxpInCirculation += balance;
      totalArtifactsInInventories += items.length;

      playersSummary.push({
        user_id: u.user_id,
        username,
        display_name: displayName,
        email,
        is_verified: Boolean(cid.is_artist_verified || ver.status === "verified" || isCeo),
        is_ceo: isCeo,
        balance,
        total_earned: totalEarned,
        total_spent: totalSpent,
        items_count: items.length,
        drops_count: vHist.length,
        items,
      });
    }

    playersSummary.sort((a, b) => b.items_count - a.items_count || b.balance - a.balance);

    const allHist = Array.from(allHistMap.values()).sort(
      (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
    );

    for (const entry of allHist) {
      totalOpened += 1;
      totalCxpSpent += typeof entry.cxp_spent === "number" ? entry.cxp_spent : 50;
      rarityBreakdown[entry.rarity] = (rarityBreakdown[entry.rarity] || 0) + 1;
      if (entry.rarity === "special_reward") specialRewardsWon += 1;
    }

    return {
      totalOpened,
      totalCxpSpent,
      totalCxpInCirculation,
      totalArtifactsInInventories,
      rarityBreakdown,
      specialRewardsWon,
      recentDrops: allHist.slice(0, 60),
      playersSummary,
      catalogSpecimens: DROP_SPECIMENS,
    };
  }

  const store = loadLocalStore();
  const recentDrops: AdminRecentDropEntry[] = [];
  if (store.dropHistory) {
    for (const list of Object.values(store.dropHistory)) {
      for (const entry of list) {
        totalOpened += 1;
        totalCxpSpent += typeof entry.cxp_spent === "number" ? entry.cxp_spent : 50;
        rarityBreakdown[entry.rarity] = (rarityBreakdown[entry.rarity] || 0) + 1;
        if (entry.rarity === "special_reward") specialRewardsWon += 1;
        recentDrops.push(entry);
      }
    }
  }

  return {
    totalOpened,
    totalCxpSpent,
    totalCxpInCirculation,
    totalArtifactsInInventories,
    rarityBreakdown,
    specialRewardsWon,
    recentDrops: recentDrops.slice(0, 60),
    playersSummary: [],
    catalogSpecimens: DROP_SPECIMENS,
  };
}

export async function adminGrantDropItem(params: {
  targetUserId: string;
  itemId: string;
  adminEmail: string;
  reason?: string;
}): Promise<{ ok: boolean; item: DropInventoryItem }> {
  const { targetUserId, itemId, adminEmail, reason } = params;
  const spec = DROP_SPECIMENS.find((s) => s.item_id === itemId);
  if (!spec) {
    throw new Error(`Артефакт ${itemId} не найден в каталоге DROP_SPECIMENS`);
  }

  const nowIso = new Date().toISOString();
  const serialNumber = Math.floor(1 + Math.random() * 999);
  const isSpecial = Boolean(spec.is_special_reward || spec.rarity === "special_reward");
  const claimCode = isSpecial
    ? `${spec.specimen_code || "CV"}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`
    : undefined;

  const grantedItem: DropInventoryItem = enrichInventoryItem({
    id: crypto.randomUUID(),
    user_id: targetUserId,
    item_id: spec.item_id,
    item_name: spec.item_name,
    specimen_code: spec.specimen_code,
    specimen_class: spec.specimen_class,
    collection_name: spec.collection_name,
    rarity: spec.rarity,
    drop_chance: spec.drop_chance,
    serial_number: serialNumber,
    description: spec.description,
    image_url: spec.image_url,
    model_3d_type: "procedural",
    model_color: spec.model_color,
    obtained_via: "admin_grant",
    is_equipped: false,
    is_pinned: true,
    is_hidden: false,
    ...(isSpecial ? { is_special_reward: true, claim_code: claimCode } : {}),
    created_at: nowIso,
  });

  const historyEntry: DropHistoryEntry = {
    id: crypto.randomUUID(),
    user_id: targetUserId,
    case_id: "admin_grant",
    case_name: `ВЫДАЧА АДМИНИСТРАТОРА (${adminEmail})`,
    item_id: spec.item_id,
    item_name: spec.item_name,
    rarity: spec.rarity,
    serial_number: serialNumber,
    cxp_spent: 0,
    created_at: nowIso,
  };

  const claimRecord: SpecialRewardClaim | undefined = isSpecial
    ? {
        id: crypto.randomUUID(),
        user_id: targetUserId,
        reward_id: spec.item_id,
        reward_name: spec.item_name,
        claim_code: claimCode!,
        status: "WON",
        won_at: nowIso,
        admin_notes: reason || `Выдано администратором ${adminEmail}`,
      }
    : undefined;

  const db = await getDbForUser(targetUserId);
  if (db) {
    await writeCabinetVault(targetUserId, (prev) => {
      const inv = Array.isArray(prev.ecosystem_inventory)
        ? [...(prev.ecosystem_inventory as DropInventoryItem[])]
        : [];
      inv.unshift(grantedItem);
      const hist = Array.isArray(prev.ecosystem_drop_history)
        ? [...(prev.ecosystem_drop_history as DropHistoryEntry[])]
        : [];
      hist.unshift(historyEntry);
      const claims = Array.isArray(prev.ecosystem_special_claims)
        ? [...(prev.ecosystem_special_claims as SpecialRewardClaim[])]
        : [];
      if (claimRecord) claims.unshift(claimRecord);

      return {
        ...prev,
        ecosystem_starter_granted: true,
        ecosystem_inventory: inv,
        ecosystem_drop_history: hist.slice(0, 200),
        ecosystem_special_claims: claims,
      };
    });

    await Promise.allSettled([
      runOptionalTableQuery("cxrner_drop_inventory", () =>
        db.from("cxrner_drop_inventory").insert(toCoreInventoryRow(grantedItem))
      ),
      runOptionalTableQuery("cxrner_drop_history", () =>
        db.from("cxrner_drop_history").insert(historyEntry)
      ),
      claimRecord
        ? runOptionalTableQuery("special_reward_claims", () =>
            db.from("special_reward_claims").insert(claimRecord)
          )
        : Promise.resolve(null),
      createNotification({
        userId: targetUserId,
        type: "drop_item",
        title: `Вам выдан артефакт: ${spec.item_name}!`,
        message: reason
          ? `Администратор начислил вам «${spec.item_name}» (#${serialNumber}). Причина: ${reason}`
          : `Администратор начислил вам коллекционный артефакт «${spec.item_name}» (#${serialNumber}).`,
        link: "/cabinet/drop/inventory",
      }),
      recordAdminAudit({
        adminEmail,
        action: "admin_grant_drop_item",
        targetUserId,
        details: { itemId: spec.item_id, itemName: spec.item_name, serialNumber, reason },
      }),
    ]);
  }

  return { ok: true, item: grantedItem };
}

export async function adminRevokeDropItem(params: {
  targetUserId: string;
  inventoryItemId: string;
  adminEmail: string;
  reason?: string;
}): Promise<{ ok: boolean }> {
  const { targetUserId, inventoryItemId, adminEmail, reason } = params;
  const db = await getDbForUser(targetUserId);
  if (db) {
    await writeCabinetVault(targetUserId, (prev) => {
      const inv = Array.isArray(prev.ecosystem_inventory)
        ? (prev.ecosystem_inventory as DropInventoryItem[]).filter((i) => i.id !== inventoryItemId)
        : [];
      const removed = Array.isArray(prev.ecosystem_removed_item_ids)
        ? [...(prev.ecosystem_removed_item_ids as string[])]
        : [];
      if (!removed.includes(inventoryItemId)) removed.push(inventoryItemId);
      return {
        ...prev,
        ecosystem_inventory: inv,
        ecosystem_removed_item_ids: removed,
      };
    });

    await Promise.allSettled([
      runOptionalTableQuery("cxrner_drop_inventory", () =>
        db
          .from("cxrner_drop_inventory")
          .delete()
          .eq("id", inventoryItemId)
          .eq("user_id", targetUserId)
      ),
      recordAdminAudit({
        adminEmail,
        action: "admin_revoke_drop_item",
        targetUserId,
        details: { inventoryItemId, reason },
      }),
    ]);
  }
  return { ok: true };
}

export async function adminSetExactCxpBalance(params: {
  targetUserId: string;
  newBalance: number;
  reason: string;
  adminEmail: string;
}): Promise<{ ok: boolean; newBalance: number }> {
  const { targetUserId, newBalance, reason, adminEmail } = params;
  const current = await getCxpWallet(targetUserId);
  const delta = Math.round(newBalance) - (current.balance || 0);
  if (delta === 0) {
    return { ok: true, newBalance: current.balance };
  }
  const res = await awardCxp({
    userId: targetUserId,
    amount: delta,
    reason: `Установка баланса администратором (${newBalance} CXP): ${reason}`,
    sourceEventType: "admin_set_balance",
    sourceEventId: `setbal_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    adminNotes: `Выполнил ${adminEmail}: ${reason}`,
  });
  await recordAdminAudit({
    adminEmail,
    action: "cxp_set_exact_balance",
    targetUserId,
    details: { previousBalance: current.balance, newBalance: res.newBalance, reason },
  });
  return { ok: true, newBalance: res.newBalance };
}

export async function updateItemDisplayStatus(params: {
  userId: string;
  itemId: string;
  isPinned?: boolean;
  isHidden?: boolean;
  isEquipped?: boolean;
}): Promise<{ ok: boolean }> {
  const { userId, itemId, isPinned, isHidden, isEquipped } = params;

  const db = await getDbForUser(userId);
  if (db) {
    const updateObj: Record<string, any> = {};
    if (isPinned !== undefined) updateObj.is_pinned = isPinned;
    if (isHidden !== undefined) updateObj.is_hidden = isHidden;
    if (isEquipped !== undefined) updateObj.is_equipped = isEquipped;

    await db
      .from("cxrner_drop_inventory")
      .update(updateObj)
      .eq("id", itemId)
      .eq("user_id", userId)
      .then(() => undefined);

    await writeCabinetVault(userId, (prev) => {
      const list = Array.isArray(prev.ecosystem_inventory)
        ? (prev.ecosystem_inventory as DropInventoryItem[]).map((item) => {
            if (item.id === itemId) {
              return {
                ...item,
                ...(isPinned !== undefined ? { is_pinned: isPinned } : {}),
                ...(isHidden !== undefined ? { is_hidden: isHidden } : {}),
                ...(isEquipped !== undefined ? { is_equipped: isEquipped } : {}),
              };
            }
            if (isEquipped === true) {
              return { ...item, is_equipped: false };
            }
            return item;
          })
        : [];
      return { ...prev, ecosystem_inventory: list };
    });

    return { ok: true };
  }

  const store = loadLocalStore();
  const list = store.inventory[userId] || [];
  const item = list.find((i) => i.id === itemId);
  if (item) {
    if (isPinned !== undefined) item.is_pinned = isPinned;
    if (isHidden !== undefined) item.is_hidden = isHidden;
    if (isEquipped !== undefined) item.is_equipped = isEquipped;
    saveLocalStore(store);
  }

  return { ok: true };
}

// =========================================================================
// 6. REFERRAL ENGINE (Attribution, Milestones, Anti-Fraud, Leaderboard)
// =========================================================================

export function generateReferralCode(username: string, userId?: string): string {
  const clean = sanitizeUsername(username || "cxrner").toUpperCase().slice(0, 4) || "CXRN";
  const hashSource = userId || `${clean}_${Date.now()}`;
  const hash = crypto.createHash("sha256").update(hashSource).digest("hex").slice(0, 6).toUpperCase();
  return `${clean}-${hash}`;
}

export function buildStableReferralCode(userId: string, username?: string | null): string {
  return generateReferralCode(username || "cxrner", userId);
}

function getUserIdHashSuffix(userId: string): string {
  return crypto.createHash("sha256").update(userId).digest("hex").slice(0, 6).toUpperCase();
}

export async function getReferralCodeForUser(userId: string): Promise<string> {
  const db = await getDbForUser(userId);
  if (db) {
    const vault = await readCabinetVault(userId, db);
    if (vault?.referral_code && typeof vault.referral_code === "string") {
      return vault.referral_code.toUpperCase();
    }

    const profile = await getProfileByUserId(userId);
    const stableCode = buildStableReferralCode(userId, profile?.username || vault?.username);

    await writeCabinetVault(userId, (prev) => ({
      ...prev,
      referral_code: prev.referral_code || stableCode,
    }));
    return stableCode;
  }

  const profile = await getProfileByUserId(userId);
  const store = loadLocalStore();
  const existing = Object.values(store.referrals)
    .flat()
    .find((r) => r.referrer_user_id === userId);
  if (existing?.referral_code) return existing.referral_code;

  return buildStableReferralCode(userId, profile?.username || "artist");
}

function toDbReferralRow(attr: ReferralAttribution) {
  return {
    id: attr.id,
    referrer_user_id: attr.referrer_user_id,
    referred_user_id: attr.referred_user_id,
    referral_code: attr.referral_code,
    status: attr.status,
    ip_hash: attr.ip_hash || null,
    is_qualified: Boolean(attr.is_qualified),
    qualified_at: attr.qualified_at || null,
    fraud_reason: attr.fraud_reason || null,
    created_at: attr.created_at,
    updated_at: attr.updated_at,
  };
}

export async function recordReferralAttribution(params: {
  referrerCode: string;
  newUserId: string;
  ipHash?: string;
  emailVerified?: boolean;
}): Promise<{ ok: boolean; attribution?: ReferralAttribution; error?: string }> {
  const { referrerCode, newUserId, ipHash, emailVerified } = params;
  const targetCodeClean = referrerCode.trim().toUpperCase();
  if (!targetCodeClean) {
    return { ok: false, error: "REFERRER_NOT_FOUND" };
  }

  const { client: db } = await getEcosystemDbClient();

  if (db && isValidUuid(newUserId)) {
    // 1. Find referrer across cxrner_profiles and cxrner_cabinet_users
    let referrerId: string | null = null;
    const allUsers = await listAllCabinetUsers(500);
    const targetSuffix = targetCodeClean.includes("-")
      ? targetCodeClean.split("-").pop() || ""
      : "";

    for (const u of allUsers) {
      const p = u.profile;
      const cid = p.cxrner_id as CxrnerProfile | undefined;
      const uname = sanitizeUsername(cid?.username || p.username || "");
      const savedCode = typeof p.referral_code === "string" ? p.referral_code.toUpperCase() : "";
      const stableCode = buildStableReferralCode(u.user_id, uname).toUpperCase();
      const uidSuffix = getUserIdHashSuffix(u.user_id);

      if (
        (savedCode && savedCode === targetCodeClean) ||
        stableCode === targetCodeClean ||
        (targetSuffix.length === 6 && targetSuffix === uidSuffix) ||
        (uname && uname.toUpperCase() === targetCodeClean)
      ) {
        referrerId = u.user_id;
        break;
      }
    }

    if (!referrerId) {
      const prefix = sanitizeUsername(targetCodeClean.split("-")[0] || targetCodeClean);
      if (prefix) {
        const { data: profMatches } = await db
          .from("cxrner_profiles")
          .select("id, username")
          .ilike("username", prefix);
        if (Array.isArray(profMatches) && profMatches.length > 0) {
          const exact = profMatches.find(
            (m) =>
              m.username?.toUpperCase() === targetCodeClean ||
              buildStableReferralCode(m.id, m.username) === targetCodeClean ||
              (targetSuffix.length === 6 && targetSuffix === getUserIdHashSuffix(m.id))
          );
          referrerId = (exact || profMatches[0]).id;
        }
      }
    }

    if (!referrerId) {
      return { ok: false, error: "REFERRER_NOT_FOUND" };
    }

    // Anti-fraud 1: Self-referral prohibition
    if (referrerId === newUserId) {
      return { ok: false, error: "SELF_REFERRAL_FORBIDDEN" };
    }

    // Anti-fraud 2: Already referred check (DB table + referee vault + referrer vault)
    const [{ data: existingDbRef }, newUserVault, referrerVault] = await Promise.all([
      db.from("cxrner_referrals").select("id").eq("referred_user_id", newUserId).maybeSingle(),
      readCabinetVault(newUserId, db),
      readCabinetVault(referrerId, db),
    ]);

    const referrerList = Array.isArray(referrerVault?.ecosystem_referrals)
      ? (referrerVault.ecosystem_referrals as ReferralAttribution[])
      : [];

    if (
      existingDbRef ||
      newUserVault?.referred_by ||
      referrerList.some((r) => r.referred_user_id === newUserId)
    ) {
      return { ok: false, error: "ALREADY_REFERRED" };
    }

    // Anti-fraud 3: Monthly qualified cap check (max 10 qualified/month)
    const currentMonth = new Date().toISOString().slice(0, 7);
    const qualifiedThisMonth = referrerList.filter(
      (r) => r.created_at.startsWith(currentMonth) && r.is_qualified
    ).length;
    if (qualifiedThisMonth >= 10) {
      return { ok: false, error: "MONTHLY_REFERRAL_LIMIT_REACHED" };
    }

    const nowIso = new Date().toISOString();
    const refereeProfile = await getProfileByUserId(newUserId);

    const attribution: ReferralAttribution = {
      id: crypto.randomUUID(),
      referrer_user_id: referrerId,
      referred_user_id: newUserId,
      referral_code: targetCodeClean,
      status: "registered",
      ip_hash: ipHash || null,
      is_qualified: false,
      milestones: [],
      referred_username: refereeProfile?.username || newUserVault?.username || undefined,
      referred_display_name:
        refereeProfile?.display_name || newUserVault?.artist_name || undefined,
      created_at: nowIso,
      updated_at: nowIso,
    };

    // Persist to relational table (best-effort) AND both user vaults
    await db
      .from("cxrner_referrals")
      .insert(toDbReferralRow(attribution))
      .then(() => undefined);

    await writeCabinetVault(newUserId, (prev) => ({
      ...prev,
      referred_by: attribution,
    }));

    await writeCabinetVault(referrerId, (prev) => {
      const prevList = Array.isArray(prev.ecosystem_referrals)
        ? (prev.ecosystem_referrals as ReferralAttribution[]).filter(
            (r) => r.referred_user_id !== newUserId
          )
        : [];
      return {
        ...prev,
        ecosystem_referrals: [attribution, ...prevList],
      };
    });

    if (emailVerified) {
      await evaluateReferralMilestones(newUserId);
    }

    return { ok: true, attribution };
  }

  // Local fallback (CLI test scripts)
  const store = loadLocalStore();
  let referrerId: string | null = null;
  const allProfiles = Object.values(store.profiles);

  for (const p of allProfiles) {
    if (
      buildStableReferralCode(p.id, p.username).toUpperCase() === targetCodeClean ||
      p.username.toUpperCase() === targetCodeClean
    ) {
      referrerId = p.id;
      break;
    }
  }

  if (!referrerId) {
    return { ok: false, error: "REFERRER_NOT_FOUND" };
  }

  if (referrerId === newUserId) {
    return { ok: false, error: "SELF_REFERRAL_FORBIDDEN" };
  }

  const allRefs = Object.values(store.referrals).flat();
  if (allRefs.some((r) => r.referred_user_id === newUserId)) {
    return { ok: false, error: "ALREADY_REFERRED" };
  }

  const currentMonth = new Date().toISOString().slice(0, 7);
  const referrerRefsThisMonth = allRefs.filter(
    (r) =>
      r.referrer_user_id === referrerId &&
      r.created_at.startsWith(currentMonth) &&
      r.is_qualified
  );
  if (referrerRefsThisMonth.length >= 10) {
    return { ok: false, error: "MONTHLY_REFERRAL_LIMIT_REACHED" };
  }

  const attribution: ReferralAttribution = {
    id: crypto.randomUUID(),
    referrer_user_id: referrerId,
    referred_user_id: newUserId,
    referral_code: targetCodeClean,
    status: "registered",
    ip_hash: ipHash || null,
    is_qualified: false,
    milestones: [],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  const list = store.referrals[referrerId] || [];
  list.push(attribution);
  store.referrals[referrerId] = list;
  saveLocalStore(store);

  return { ok: true, attribution };
}

async function findReferralForReferee(
  refereeUserId: string
): Promise<{ attribution: ReferralAttribution; referrerId: string } | null> {
  const { client: db } = await getEcosystemDbClient();
  if (db && isValidUuid(refereeUserId)) {
    const [{ data: dbRef, error }, refereeVault] = await Promise.all([
      db.from("cxrner_referrals").select("*").eq("referred_user_id", refereeUserId).maybeSingle(),
      readCabinetVault(refereeUserId, db),
    ]);

    if (!error && dbRef) {
      const mergedAttr: ReferralAttribution = {
        ...((refereeVault?.referred_by as ReferralAttribution | undefined) || {}),
        ...(dbRef as ReferralAttribution),
      };
      return { attribution: mergedAttr, referrerId: mergedAttr.referrer_user_id };
    }

    if (refereeVault?.referred_by) {
      const attr = refereeVault.referred_by as ReferralAttribution;
      return { attribution: attr, referrerId: attr.referrer_user_id };
    }

    const users = await listAllCabinetUsers(500);
    for (const u of users) {
      const list = Array.isArray(u.profile.ecosystem_referrals)
        ? (u.profile.ecosystem_referrals as ReferralAttribution[])
        : [];
      const found = list.find((a) => a.referred_user_id === refereeUserId);
      if (found) return { attribution: found, referrerId: u.user_id };
    }
    return null;
  }

  const store = loadLocalStore();
  for (const [rId, list] of Object.entries(store.referrals)) {
    const item = list.find((a) => a.referred_user_id === refereeUserId);
    if (item) return { attribution: item, referrerId: rId };
  }
  return null;
}

async function persistUpdatedReferralAttribution(
  attribution: ReferralAttribution
): Promise<void> {
  const { client: db } = await getEcosystemDbClient();
  if (db && isValidUuid(attribution.referrer_user_id) && isValidUuid(attribution.referred_user_id)) {
    await db
      .from("cxrner_referrals")
      .update({
        status: attribution.status,
        is_qualified: attribution.is_qualified,
        qualified_at: attribution.qualified_at || null,
        updated_at: attribution.updated_at,
      })
      .eq("id", attribution.id)
      .then(() => undefined);

    await writeCabinetVault(attribution.referred_user_id, (prev) => ({
      ...prev,
      referred_by: attribution,
    }));

    await writeCabinetVault(attribution.referrer_user_id, (prev) => {
      const list = Array.isArray(prev.ecosystem_referrals)
        ? (prev.ecosystem_referrals as ReferralAttribution[])
        : [];
      const idx = list.findIndex((r) => r.referred_user_id === attribution.referred_user_id);
      if (idx >= 0) {
        list[idx] = { ...list[idx], ...attribution };
      } else {
        list.unshift(attribution);
      }
      return { ...prev, ecosystem_referrals: list };
    });
    return;
  }

  const store = loadLocalStore();
  const list = store.referrals[attribution.referrer_user_id] || [];
  const idx = list.findIndex((r) => r.referred_user_id === attribution.referred_user_id);
  if (idx >= 0) {
    list[idx] = attribution;
    saveLocalStore(store);
  }
}

export async function evaluateReferralMilestones(
  refereeUserId: string,
  opts?: { telegramLinked?: boolean; emailVerified?: boolean }
): Promise<void> {
  const found = await findReferralForReferee(refereeUserId);
  if (!found) return;

  const { attribution, referrerId } = found;
  const profile = await getProfileByUserId(refereeUserId);
  if (!profile) return;

  const milestones = new Set(attribution.milestones || []);
  let nextStatus: ReferralAttribution["status"] = attribution.status;

  // Milestone 1: Email verified (+25 CXP to referrer)
  if (opts?.emailVerified !== false) {
    const g1 = await awardReferralReward({
      referralId: attribution.id,
      referrerUserId: referrerId,
      refereeUserId,
      eventType: "email_verified",
      referrerCxp: 25,
      refereeCxp: 0,
    });
    milestones.add("email_verified");
    if (nextStatus === "registered" || g1) {
      if (nextStatus === "registered") nextStatus = "email_verified";
    }
  }

  const hasTelegram = Boolean(
    profile.telegram_linked || profile.telegram_id || opts?.telegramLinked
  );

  // Milestone 2: Profile 80% + TG (+50 CXP to referrer, +50 CXP to referee)
  if (profile.completion_percentage >= 80 && hasTelegram) {
    await awardReferralReward({
      referralId: attribution.id,
      referrerUserId: referrerId,
      refereeUserId,
      eventType: "profile_80_tg",
      referrerCxp: 50,
      refereeCxp: 50,
    });
    milestones.add("profile_80_tg");
    if (!attribution.is_qualified && nextStatus !== "artist_verified") {
      nextStatus = "profile_completed";
    }
  }

  // Milestone 3: Artist Verified (+50 CXP to referrer, +100 CXP to referee)
  if (profile.is_artist_verified) {
    await awardReferralReward({
      referralId: attribution.id,
      referrerUserId: referrerId,
      refereeUserId,
      eventType: "artist_verified",
      referrerCxp: 50,
      refereeCxp: 100,
    });
    milestones.add("artist_verified");
    if (!attribution.is_qualified) {
      nextStatus = "artist_verified";
    }
  }

  const isQualifiedNow = Boolean(
    profile.completion_percentage >= 80 && hasTelegram && profile.is_artist_verified
  );

  const updatedAttr: ReferralAttribution = {
    ...attribution,
    referred_username: profile.username,
    referred_display_name: profile.display_name,
    milestones: Array.from(milestones),
    status: isQualifiedNow ? "qualified" : nextStatus,
    is_qualified: isQualifiedNow || attribution.is_qualified,
    qualified_at:
      isQualifiedNow && !attribution.qualified_at
        ? new Date().toISOString()
        : attribution.qualified_at || null,
    updated_at: new Date().toISOString(),
  };

  await persistUpdatedReferralAttribution(updatedAttr);

  if (updatedAttr.is_qualified) {
    const stats = await getReferralStatsForUser(referrerId);
    if (stats.qualifiedCount >= 5) {
      await unlockAchievement({
        userId: referrerId,
        achievementKey: "NETWORK_BUILDER",
      });
    }
  }
}

export async function evaluateReferralReleaseMilestone(refereeUserId: string): Promise<void> {
  const found = await findReferralForReferee(refereeUserId);
  if (!found) return;

  const { attribution, referrerId } = found;

  // Milestone: First release approved (+150 CXP to referrer, once)
  await awardReferralReward({
    referralId: attribution.id,
    referrerUserId: referrerId,
    refereeUserId,
    eventType: "first_release",
    referrerCxp: 150,
    refereeCxp: 0,
  });

  const milestones = new Set(attribution.milestones || []);
  milestones.add("first_release");

  const updatedAttr: ReferralAttribution = {
    ...attribution,
    milestones: Array.from(milestones),
    status: attribution.is_qualified ? "qualified" : "release_approved",
    updated_at: new Date().toISOString(),
  };

  await persistUpdatedReferralAttribution(updatedAttr);
}

async function awardReferralReward(params: {
  referralId: string;
  referrerUserId: string;
  refereeUserId: string;
  eventType: "email_verified" | "profile_80_tg" | "first_release" | "artist_verified";
  referrerCxp: number;
  refereeCxp: number;
}): Promise<boolean> {
  const { referralId, referrerUserId, refereeUserId, eventType, referrerCxp, refereeCxp } =
    params;
  const nowIso = new Date().toISOString();

  const { client: db } = await getEcosystemDbClient();
  if (db && isValidUuid(referrerUserId) && isValidUuid(refereeUserId)) {
    // Check duplicate in table OR referrer vault
    const [{ data: existingDbRew }, referrerVault] = await Promise.all([
      db
        .from("cxrner_referral_rewards")
        .select("id")
        .eq("referral_id", referralId)
        .eq("event_type", eventType)
        .limit(1),
      readCabinetVault(referrerUserId, db),
    ]);

    const prevVaultRewards = Array.isArray(referrerVault?.ecosystem_referral_rewards)
      ? (referrerVault.ecosystem_referral_rewards as ReferralReward[])
      : [];

    if (
      (Array.isArray(existingDbRew) && existingDbRew.length > 0) ||
      prevVaultRewards.some((r) => r.referral_id === referralId && r.event_type === eventType)
    ) {
      return false;
    }

    const newRewards: ReferralReward[] = [];

    if (referrerCxp > 0) {
      const r1: ReferralReward = {
        id: crypto.randomUUID(),
        referral_id: referralId,
        user_id: referrerUserId,
        role: "referrer",
        event_type: eventType,
        cxp_amount: referrerCxp,
        status: "granted",
        created_at: nowIso,
      };
      newRewards.push(r1);
      await awardCxp({
        userId: referrerUserId,
        amount: referrerCxp,
        reason: `Реферальная награда (${eventType}) за приглашённого артиста`,
        sourceEventType: `ref_${eventType}`,
        sourceEventId: referralId,
      });
      await createNotification({
        userId: referrerUserId,
        type: "referral_reward",
        title: `Реферальная награда: +${referrerCxp} CXP`,
        message: `Ваш приглашённый артист выполнил этап «${eventType}». Награда начислена.`,
        link: "/cabinet/referrals",
      });
    }

    if (refereeCxp > 0) {
      const r2: ReferralReward = {
        id: crypto.randomUUID(),
        referral_id: referralId,
        user_id: refereeUserId,
        role: "referee",
        event_type: eventType,
        cxp_amount: refereeCxp,
        status: "granted",
        created_at: nowIso,
      };
      newRewards.push(r2);
      await awardCxp({
        userId: refereeUserId,
        amount: refereeCxp,
        reason: `Приветственный реферальный бонус (${eventType})`,
        sourceEventType: `ref_welcome_${eventType}`,
        sourceEventId: referralId,
      });
      await createNotification({
        userId: refereeUserId,
        type: "referral_reward",
        title: `Реферальный бонус: +${refereeCxp} CXP!`,
        message: `Вы получили бонус за выполнение этапа «${eventType}» по пригласительной программе.`,
        link: "/cabinet/referrals",
      });
    }

    if (newRewards.length > 0) {
      await db.from("cxrner_referral_rewards").insert(newRewards).then(() => undefined);
      await writeCabinetVault(referrerUserId, (prev) => {
        const currentRewards = Array.isArray(prev.ecosystem_referral_rewards)
          ? (prev.ecosystem_referral_rewards as ReferralReward[])
          : [];
        return {
          ...prev,
          ecosystem_referral_rewards: [...newRewards, ...currentRewards],
        };
      });
    }
    return true;
  }

  // Local fallback (CLI test scripts)
  const store = loadLocalStore();
  const rewards = store.referralRewards[referralId] || [];

  if (rewards.some((r) => r.event_type === eventType)) {
    return false;
  }

  if (referrerCxp > 0) {
    rewards.push({
      id: crypto.randomUUID(),
      referral_id: referralId,
      user_id: referrerUserId,
      role: "referrer",
      event_type: eventType,
      cxp_amount: referrerCxp,
      status: "granted",
      created_at: nowIso,
    });
    await awardCxp({
      userId: referrerUserId,
      amount: referrerCxp,
      reason: `Реферальная награда (${eventType}) за приглашённого артиста`,
      sourceEventType: `ref_${eventType}`,
      sourceEventId: referralId,
    });
    await createNotification({
      userId: referrerUserId,
      type: "referral_reward",
      title: `Реферальная награда: +${referrerCxp} CXP`,
      message: `Ваш приглашённый артист выполнил этап «${eventType}». Награда начислена.`,
      link: "/cabinet/referrals",
    });
  }

  if (refereeCxp > 0) {
    rewards.push({
      id: crypto.randomUUID(),
      referral_id: referralId,
      user_id: refereeUserId,
      role: "referee",
      event_type: eventType,
      cxp_amount: refereeCxp,
      status: "granted",
      created_at: nowIso,
    });
    await awardCxp({
      userId: refereeUserId,
      amount: refereeCxp,
      reason: `Приветственный реферальный бонус (${eventType})`,
      sourceEventType: `ref_welcome_${eventType}`,
      sourceEventId: referralId,
    });
    await createNotification({
      userId: refereeUserId,
      type: "referral_reward",
      title: `Реферальный бонус: +${refereeCxp} CXP!`,
      message: `Вы получили бонус за выполнение этапа «${eventType}» по пригласительной программе.`,
      link: "/cabinet/referrals",
    });
  }

  store.referralRewards[referralId] = rewards;
  saveLocalStore(store);
  return true;
}

export async function getReferralStatsForUser(userId: string): Promise<{
  myCode: string;
  shareUrl: string;
  totalInvited: number;
  registeredCount: number;
  emailVerifiedCount: number;
  profileCompletedCount: number;
  telegramLinkedCount: number;
  verifiedArtistCount: number;
  releaseApprovedCount: number;
  qualifiedCount: number;
  totalEarnedCxp: number;
  referralsList: ReferralAttribution[];
  referredByCode?: string | null;
}> {
  const myCode = await getReferralCodeForUser(userId);
  const shareUrl = `https://cxrnermusic.vercel.app/join?ref=${myCode}`;

  const db = await getDbForUser(userId);
  if (db) {
    const [{ data: dbRefs }, { data: dbRewards }, vault, allUsers] = await Promise.all([
      db.from("cxrner_referrals").select("*").eq("referrer_user_id", userId),
      db
        .from("cxrner_referral_rewards")
        .select("*")
        .eq("user_id", userId)
        .eq("status", "granted"),
      readCabinetVault(userId, db),
      listAllCabinetUsers(500),
    ]);

    const refByRefereeMap = new Map<string, ReferralAttribution>();
    const addAttr = (attr: ReferralAttribution) => {
      if (!attr?.referred_user_id) return;
      const prev = refByRefereeMap.get(attr.referred_user_id);
      if (!prev) {
        refByRefereeMap.set(attr.referred_user_id, attr);
      } else {
        const mergedMilestones = Array.from(
          new Set([...(prev.milestones || []), ...(attr.milestones || [])])
        );
        refByRefereeMap.set(attr.referred_user_id, {
          ...prev,
          ...attr,
          is_qualified: prev.is_qualified || attr.is_qualified,
          milestones: mergedMilestones,
        });
      }
    };

    if (Array.isArray(vault?.ecosystem_referrals)) {
      (vault.ecosystem_referrals as ReferralAttribution[]).forEach(addAttr);
    }
    if (Array.isArray(dbRefs)) {
      (dbRefs as ReferralAttribution[]).forEach(addAttr);
    }

    // Also recover any attributions stored on referees where referrerId matches
    const userMap = new Map(allUsers.map((u) => [u.user_id, u]));
    for (const u of allUsers) {
      const rb = u.profile.referred_by as ReferralAttribution | undefined;
      if (rb && rb.referrer_user_id === userId) {
        addAttr({
          ...rb,
          referred_username: rb.referred_username || u.profile.username,
          referred_display_name: rb.referred_display_name || u.profile.artist_name,
        });
      }
    }

    const list = Array.from(refByRefereeMap.values())
      .map((attr) => {
        const refUser = userMap.get(attr.referred_user_id);
        if (!refUser) return attr;
        const cid = refUser.profile.cxrner_id as CxrnerProfile | undefined;
        return {
          ...attr,
          referred_username: attr.referred_username || cid?.username || refUser.profile.username,
          referred_display_name:
            attr.referred_display_name || cid?.display_name || refUser.profile.artist_name,
        };
      })
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    // Sum referral rewards deduplicated by referral_id + event_type
    const seenRewards = new Map<string, number>();
    const vaultRewards = Array.isArray(vault?.ecosystem_referral_rewards)
      ? (vault.ecosystem_referral_rewards as ReferralReward[])
      : [];
    for (const rew of [...vaultRewards, ...((dbRewards as ReferralReward[]) || [])]) {
      if (rew.user_id === userId && rew.status === "granted") {
        seenRewards.set(`${rew.referral_id}:${rew.event_type}`, rew.cxp_amount || 0);
      }
    }

    // Also fallback to wallet transactions tagged with ref_*
    const vaultTxs = Array.isArray(vault?.ecosystem_transactions)
      ? (vault.ecosystem_transactions as CxpTransaction[])
      : [];
    for (const tx of vaultTxs) {
      if (tx.source_event_type?.startsWith("ref_") && !tx.source_event_type.startsWith("ref_welcome_") && tx.amount > 0) {
        const key = `${tx.source_event_id}:${tx.source_event_type.replace(/^ref_/, "")}`;
        if (!seenRewards.has(key)) {
          seenRewards.set(key, tx.amount);
        }
      }
    }

    let totalEarned = 0;
    seenRewards.forEach((v) => {
      totalEarned += v;
    });

    const hasMilestone = (r: ReferralAttribution, key: string, statuses: string[]) =>
      Boolean(r.milestones?.includes(key) || statuses.includes(r.status) || r.is_qualified);

    return {
      myCode,
      shareUrl,
      totalInvited: list.length,
      registeredCount: list.length,
      emailVerifiedCount: list.filter((r) =>
        hasMilestone(r, "email_verified", [
          "email_verified",
          "profile_completed",
          "release_approved",
          "artist_verified",
          "qualified",
        ])
      ).length,
      profileCompletedCount: list.filter((r) =>
        hasMilestone(r, "profile_80_tg", [
          "profile_completed",
          "release_approved",
          "artist_verified",
          "qualified",
        ])
      ).length,
      telegramLinkedCount: list.filter((r) =>
        hasMilestone(r, "profile_80_tg", ["profile_completed", "qualified"])
      ).length,
      verifiedArtistCount: list.filter((r) =>
        hasMilestone(r, "artist_verified", ["artist_verified", "qualified"])
      ).length,
      releaseApprovedCount: list.filter((r) =>
        hasMilestone(r, "first_release", ["release_approved", "qualified"])
      ).length,
      qualifiedCount: list.filter((r) => r.is_qualified).length,
      totalEarnedCxp: totalEarned,
      referralsList: list,
      referredByCode: (vault?.referred_by as ReferralAttribution | undefined)?.referral_code || null,
    };
  }

  // Local fallback
  const store = loadLocalStore();
  const list = (store.referrals[userId] || []).map((attr) => {
    const prof = store.profiles[attr.referred_user_id];
    return {
      ...attr,
      referred_username: attr.referred_username || prof?.username,
      referred_display_name: attr.referred_display_name || prof?.display_name,
    };
  });

  let referredByCode: string | null = null;
  for (const arr of Object.values(store.referrals)) {
    const match = arr.find((r) => r.referred_user_id === userId);
    if (match) {
      referredByCode = match.referral_code;
      break;
    }
  }

  let totalEarned = 0;
  for (const ref of list) {
    const rewards = store.referralRewards[ref.id] || [];
    for (const rew of rewards) {
      if (rew.user_id === userId && rew.status === "granted") {
        totalEarned += rew.cxp_amount;
      }
    }
  }

  return {
    myCode,
    shareUrl,
    totalInvited: list.length,
    registeredCount: list.length,
    emailVerifiedCount: list.length,
    profileCompletedCount: list.filter((r) =>
      ["profile_completed", "release_approved", "artist_verified", "qualified"].includes(r.status)
    ).length,
    telegramLinkedCount: list.filter((r) => r.is_qualified).length,
    verifiedArtistCount: list.filter((r) => r.status === "artist_verified" || r.is_qualified).length,
    releaseApprovedCount: list.filter((r) => r.status === "release_approved" || r.is_qualified).length,
    qualifiedCount: list.filter((r) => r.is_qualified).length,
    totalEarnedCxp: totalEarned,
    referralsList: list,
    referredByCode,
  };
}

export async function getReferralLeaderboard(): Promise<
  Array<{
    rank: number;
    userId: string;
    username: string;
    displayName: string;
    avatarUrl?: string | null;
    qualifiedArtistsCount: number;
    badge: string;
  }>
> {
  const { client: db } = await getEcosystemDbClient();
  if (db) {
    const [{ data: dbRefs }, allUsers] = await Promise.all([
      db.from("cxrner_referrals").select("referrer_user_id, is_qualified"),
      listAllCabinetUsers(500),
    ]);

    const qualifiedByReferrer = new Map<string, number>();

    for (const u of allUsers) {
      const refs = Array.isArray(u.profile.ecosystem_referrals)
        ? (u.profile.ecosystem_referrals as ReferralAttribution[])
        : [];
      const qCount = refs.filter((r) => r.is_qualified).length;
      if (qCount > 0) {
        qualifiedByReferrer.set(u.user_id, qCount);
      }
    }

    if (Array.isArray(dbRefs)) {
      const tableCounts = new Map<string, number>();
      for (const r of dbRefs) {
        if (r.is_qualified) {
          tableCounts.set(r.referrer_user_id, (tableCounts.get(r.referrer_user_id) || 0) + 1);
        }
      }
      tableCounts.forEach((cnt, uid) => {
        qualifiedByReferrer.set(uid, Math.max(qualifiedByReferrer.get(uid) || 0, cnt));
      });
    }

    const userMap = new Map(allUsers.map((u) => [u.user_id, u]));
    const sorted = Array.from(qualifiedByReferrer.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 50);

    const result = [];
    let rank = 1;
    for (const [uId, count] of sorted) {
      const u = userMap.get(uId);
      const cid = u?.profile?.cxrner_id as CxrnerProfile | undefined;
      if (cid && cid.privacy_settings?.show_in_leaderboard === false) continue;

      const username = cid?.username || u?.profile?.username || `user_${uId.slice(0, 6)}`;
      const displayName =
        cid?.display_name || u?.profile?.artist_name || u?.profile?.display_name || "CXRNER Artist";
      const avatarUrl = cid?.avatar_url || u?.profile?.avatar_url || null;

      let badge = "RECRUITER";
      if (count >= 10) badge = "SCOUT MASTER";
      if (count >= 25) badge = "LABEL AMBASSADOR";

      result.push({
        rank: rank++,
        userId: uId,
        username,
        displayName,
        avatarUrl,
        qualifiedArtistsCount: count,
        badge,
      });
    }

    return result;
  }

  const store = loadLocalStore();
  const leaderboardMap: Record<string, number> = {};

  for (const [referrerId, list] of Object.entries(store.referrals)) {
    leaderboardMap[referrerId] = list.filter((r) => r.is_qualified).length;
  }

  const sorted = Object.entries(leaderboardMap)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 50);

  const result = [];
  let rank = 1;
  for (const [uId, count] of sorted) {
    const p = store.profiles[uId];
    if (p && p.privacy_settings.show_in_leaderboard !== false) {
      let badge = "RECRUITER";
      if (count >= 10) badge = "SCOUT MASTER";
      if (count >= 25) badge = "LABEL AMBASSADOR";

      result.push({
        rank: rank++,
        userId: uId,
        username: p.username,
        displayName: p.display_name,
        avatarUrl: p.avatar_url,
        qualifiedArtistsCount: count,
        badge,
      });
    }
  }

  return result;
}

export async function getAdminReferralOverview() {
  const { client: db } = await getEcosystemDbClient();
  const referralsById = new Map<string, ReferralAttribution>();
  let totalCxpAwarded = 0;

  if (db) {
    const [{ data: refData }, { data: rewData }, allUsers] = await Promise.all([
      db.from("cxrner_referrals").select("*"),
      db.from("cxrner_referral_rewards").select("*"),
      listAllCabinetUsers(500),
    ]);

    for (const u of allUsers) {
      const refs = Array.isArray(u.profile.ecosystem_referrals)
        ? (u.profile.ecosystem_referrals as ReferralAttribution[])
        : [];
      for (const r of refs) {
        referralsById.set(r.id, r);
      }
      if (u.profile.referred_by) {
        const rb = u.profile.referred_by as ReferralAttribution;
        if (!referralsById.has(rb.id)) {
          referralsById.set(rb.id, rb);
        }
      }
      const rews = Array.isArray(u.profile.ecosystem_referral_rewards)
        ? (u.profile.ecosystem_referral_rewards as ReferralReward[])
        : [];
      for (const rw of rews) {
        if (rw.status === "granted") totalCxpAwarded += rw.cxp_amount || 0;
      }
    }

    if (Array.isArray(refData)) {
      for (const r of refData as ReferralAttribution[]) {
        referralsById.set(r.id, r);
      }
    }
    if (Array.isArray(rewData) && totalCxpAwarded === 0) {
      for (const r of rewData as ReferralReward[]) {
        if (r.status === "granted") totalCxpAwarded += r.cxp_amount || 0;
      }
    }
  }

  const referrals = Array.from(referralsById.values());
  const totalRegistrations = referrals.length;
  const qualifiedCount = referrals.filter((r) => r.is_qualified).length;
  const fraudCount = referrals.filter((r) => r.status === "flagged_fraud").length;

  return {
    stats: {
      totalRegistrations,
      qualifiedCount,
      fraudCount,
      totalCxpAwarded,
      conversionRate:
        totalRegistrations > 0 ? Math.round((qualifiedCount / totalRegistrations) * 100) : 0,
    },
    leaderboard: await getReferralLeaderboard(),
    fraudQueue: referrals.filter((r) => r.status === "flagged_fraud" || r.fraud_reason),
  };
}

// =========================================================================
// 7. ADMIN AUDIT LOGS & RELEASE LINK HELPERS
// =========================================================================

export async function recordAdminAudit(params: {
  adminEmail: string;
  action: string;
  targetUserId?: string;
  details: Record<string, any>;
}): Promise<void> {
  const { adminEmail, action, targetUserId, details } = params;
  const { client: db } = await getEcosystemDbClient();

  if (db) {
    await db
      .from("cxrner_admin_audit_log")
      .insert({
        admin_email: adminEmail,
        action,
        target_user_id: targetUserId || null,
        details,
      })
      .then(() => undefined);
    return;
  }

  const store = loadLocalStore();
  store.auditLogs.unshift({
    id: crypto.randomUUID(),
    admin_email: adminEmail,
    action,
    target_user_id: targetUserId || null,
    details,
    created_at: new Date().toISOString(),
  });
  saveLocalStore(store);
}

/** Resolve cabinet Supabase userId given either UUID or Telegram ID */
export async function resolveUserIdByTelegramOrUuid(
  idOrTelegramId: string | null | undefined
): Promise<string | null> {
  if (!idOrTelegramId) return null;
  const raw = String(idOrTelegramId).trim();
  if (isValidUuid(raw)) return raw;

  const users = await listAllCabinetUsers(500);
  const found = users.find((u) => String(u.profile.telegram_id || "") === raw);
  return found?.user_id || null;
}

export async function adminToggleUserBan(
  targetUserId: string,
  isBanned: boolean,
  banReason?: string
): Promise<void> {
  const db = await getDbForUser(targetUserId);
  if (!db) return;

  await db
    .from("cxrner_profiles")
    .update({ is_banned: Boolean(isBanned), ban_reason: banReason || null })
    .eq("id", targetUserId)
    .then(() => undefined);

  await writeCabinetVault(targetUserId, (prev) => {
    const cid = prev.cxrner_id as CxrnerProfile | undefined;
    if (!cid) return { ...prev, is_banned: Boolean(isBanned), ban_reason: banReason || null };
    return {
      ...prev,
      cxrner_id: {
        ...cid,
        is_banned: Boolean(isBanned),
        ban_reason: banReason || null,
        updated_at: new Date().toISOString(),
      },
    };
  });
}

export async function adminSetUserVerification(
  targetUserId: string,
  verificationStatus: VerificationStatus
): Promise<void> {
  const decision: "verified" | "rejected" | "needs_info" | "not_verified" =
    verificationStatus === "verified"
      ? "verified"
      : verificationStatus === "rejected"
      ? "rejected"
      : verificationStatus === "needs_info"
      ? "needs_info"
      : "not_verified";

  await processVerificationReview({
    verificationId: `admin_${targetUserId}`,
    targetUserId,
    decision,
    reviewerEmail: "cxrner.label@gmail.com",
    notes:
      decision === "verified"
        ? "Подтверждено администратором вручную"
        : "Статус обновлён администратором",
  });
}

// =========================================================================
// 9. CXRNER DROP EXPANSION: SALVAGE RECYCLER, 5->1 FUSION LAB, DAILY SCAN & LIVE FEED
// =========================================================================

const SALVAGE_VALUES: Record<string, number> = {
  common: 15,
  rare: 30,
  epic: 55,
  legendary: 120,
  mythic: 250,
  special_reward: 500,
};

const FUSION_TIER_MAP: Record<string, ItemRarity | null> = {
  common: "rare",
  rare: "epic",
  epic: "legendary",
  legendary: "mythic",
  mythic: null,
  special_reward: null,
};

export async function salvageInventoryItem(params: {
  userId: string;
  inventoryItemId: string;
}): Promise<{
  ok: boolean;
  refundedCxp: number;
  newBalance: number;
  removedItem?: DropInventoryItem;
}> {
  const { userId, inventoryItemId } = params;
  const currentInventory = await getUserInventory(userId);
  const targetItem = currentInventory.find((i) => i.id === inventoryItemId);

  if (!targetItem) {
    throw new Error("Предмет не найден в инвентаре");
  }
  if (targetItem.is_special_reward || targetItem.rarity === "special_reward") {
    throw new Error("Специальный сертификат лейбла нельзя распылить");
  }

  const refundedCxp = SALVAGE_VALUES[targetItem.rarity] || 15;
  const db = await getDbForUser(userId);

  if (db) {
    await writeCabinetVault(userId, (prev) => {
      const inv = Array.isArray(prev.ecosystem_inventory)
        ? (prev.ecosystem_inventory as DropInventoryItem[])
        : currentInventory;
      const removed = Array.isArray(prev.ecosystem_removed_item_ids)
        ? [...(prev.ecosystem_removed_item_ids as string[])]
        : [];
      if (!removed.includes(inventoryItemId)) removed.push(inventoryItemId);
      return {
        ...prev,
        ecosystem_inventory: inv.filter((i) => i.id !== inventoryItemId),
        ecosystem_removed_item_ids: removed,
      };
    });

    await runOptionalTableQuery("cxrner_drop_inventory", () =>
      db
        .from("cxrner_drop_inventory")
        .delete()
        .eq("id", inventoryItemId)
        .eq("user_id", userId)
    );
  } else {
    const store = loadLocalStore();
    const list = store.inventory[userId] || [];
    store.inventory[userId] = list.filter((i) => i.id !== inventoryItemId);
    saveLocalStore(store);
  }

  const wallet = await awardCxp({
    userId,
    amount: refundedCxp,
    reason: `Распыление образца: ${targetItem.item_name} (#${targetItem.serial_number})`,
    sourceEventType: "drop_salvage_refund",
    sourceEventId: `salvage_${inventoryItemId}`,
  });

  return {
    ok: true,
    refundedCxp,
    newBalance: wallet.newBalance,
    removedItem: targetItem,
  };
}

export async function fuseInventoryItems(params: {
  userId: string;
  itemIds: string[];
}): Promise<{
  ok: boolean;
  fusedItem: DropInventoryItem;
  bonusCxp: number;
  newBalance: number;
}> {
  const { userId, itemIds } = params;
  const uniqueIds = Array.from(new Set(itemIds));
  if (uniqueIds.length !== 5) {
    throw new Error("Для синтеза необходимо выбрать ровно 5 предметов одной редкости");
  }

  const currentInventory = await getUserInventory(userId);
  const selectedItems = uniqueIds
    .map((id) => currentInventory.find((i) => i.id === id))
    .filter((i): i is DropInventoryItem => Boolean(i));

  if (selectedItems.length !== 5) {
    throw new Error("Один или несколько выбранных предметов не найдены в инвентаре");
  }

  const baseRarity = selectedItems[0].rarity;
  if (!selectedItems.every((i) => i.rarity === baseRarity)) {
    throw new Error("Все 5 предметов для синтеза должны быть одной редкости");
  }

  const nextRarity = FUSION_TIER_MAP[baseRarity];
  if (!nextRarity) {
    throw new Error("Предметы максимальной редкости не подлежат синтезу");
  }

  const pool = DROP_SPECIMENS.filter((s) => s.rarity === nextRarity && !s.is_special_reward);
  const picked = pool[Math.floor(Math.random() * pool.length)] || DROP_SPECIMENS[0];
  const serialNumber = Math.floor(100 + Math.random() * 8900);
  const nowIso = new Date().toISOString();
  const removeSet = new Set(uniqueIds);

  const remainingInventory = currentInventory.filter((i) => !removeSet.has(i.id));
  const pinnedCount = remainingInventory.filter((i) => i.is_pinned).length;

  const fusedItem: DropInventoryItem = {
    id: crypto.randomUUID(),
    user_id: userId,
    item_id: picked.item_id,
    item_name: picked.item_name,
    specimen_code: picked.specimen_code,
    specimen_class: picked.specimen_class,
    collection_name: picked.collection_name,
    rarity: picked.rarity,
    drop_chance: picked.drop_chance,
    serial_number: serialNumber,
    description: picked.description,
    image_url: picked.image_url || `/drop/items/${picked.item_id}.svg`,
    model_3d_type: "procedural",
    model_color: picked.model_color,
    obtained_via: "archive-fusion-lab",
    is_equipped: false,
    is_pinned: pinnedCount < 6,
    is_hidden: false,
    created_at: nowIso,
  };

  const historyEntry: DropHistoryEntry = {
    id: crypto.randomUUID(),
    user_id: userId,
    case_id: "fusion_lab_5to1",
    case_name: `СИНТЕЗ АРХИВА (5× ${baseRarity.toUpperCase()} → ${nextRarity.toUpperCase()})`,
    item_id: picked.item_id,
    item_name: picked.item_name,
    rarity: picked.rarity,
    serial_number: serialNumber,
    cxp_spent: 0,
    created_at: nowIso,
  };

  const db = await getDbForUser(userId);
  if (db) {
    await writeCabinetVault(userId, (prev) => {
      const inv = Array.isArray(prev.ecosystem_inventory)
        ? (prev.ecosystem_inventory as DropInventoryItem[]).filter((i) => !removeSet.has(i.id))
        : [...remainingInventory];
      inv.unshift(fusedItem);

      const removed = Array.isArray(prev.ecosystem_removed_item_ids)
        ? [...(prev.ecosystem_removed_item_ids as string[])]
        : [];
      for (const rid of uniqueIds) {
        if (!removed.includes(rid)) removed.push(rid);
      }

      const hist = Array.isArray(prev.ecosystem_drop_history)
        ? [...(prev.ecosystem_drop_history as DropHistoryEntry[])]
        : [];
      hist.unshift(historyEntry);

      return {
        ...prev,
        ecosystem_inventory: inv,
        ecosystem_removed_item_ids: removed,
        ecosystem_drop_history: hist.slice(0, 200),
      };
    });

    await Promise.all([
      runOptionalTableQuery("cxrner_drop_inventory", () =>
        db
          .from("cxrner_drop_inventory")
          .delete()
          .in("id", uniqueIds)
          .eq("user_id", userId)
      ),
      runOptionalTableQuery("cxrner_drop_inventory", () =>
        db.from("cxrner_drop_inventory").insert(toCoreInventoryRow(fusedItem))
      ),
      runOptionalTableQuery("cxrner_drop_history", () =>
        db.from("cxrner_drop_history").insert(historyEntry)
      ),
    ]);
  } else {
    const store = loadLocalStore();
    const list = (store.inventory[userId] || []).filter((i) => !removeSet.has(i.id));
    list.unshift(fusedItem);
    store.inventory[userId] = list;

    if (!store.dropHistory) store.dropHistory = {};
    const hist = store.dropHistory[userId] || [];
    hist.unshift(historyEntry);
    store.dropHistory[userId] = hist;
    saveLocalStore(store);
  }

  const bonusCxp = 15;
  const wallet = await awardCxp({
    userId,
    amount: bonusCxp,
    reason: `Бонус лаборатории синтеза: ${fusedItem.item_name} [${nextRarity.toUpperCase()}]`,
    sourceEventType: "drop_fusion_bonus",
    sourceEventId: `fusion_${fusedItem.id}`,
  });

  if (["epic", "legendary", "mythic"].includes(nextRarity)) {
    await unlockAchievement({ userId, achievementKey: "RARE_FIND" }).catch(() => {});
  }

  return {
    ok: true,
    fusedItem,
    bonusCxp,
    newBalance: wallet.newBalance,
  };
}

export interface DailyScanStatus {
  canClaimToday: boolean;
  currentStreak: number;
  nextStreakDay: number;
  lastClaimedDate: string | null;
  totalScans: number;
  rewardsSchedule: Array<{ day: number; cxp: number; bonusItem?: boolean }>;
}

const DAILY_SCAN_SCHEDULE: Array<{ day: number; cxp: number; bonusItem?: boolean }> = [
  { day: 1, cxp: 15 },
  { day: 2, cxp: 20 },
  { day: 3, cxp: 25 },
  { day: 4, cxp: 30 },
  { day: 5, cxp: 40 },
  { day: 6, cxp: 50 },
  { day: 7, cxp: 75, bonusItem: true },
];

function getUtcDateKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export async function getDailyDropScanStatus(userId: string): Promise<DailyScanStatus> {
  const todayKey = getUtcDateKey();
  const yesterdayKey = getUtcDateKey(new Date(Date.now() - 86400000));

  let saved: { streak?: number; last_claimed_date?: string | null; total_scans?: number } = {};
  const db = await getDbForUser(userId);
  if (db) {
    const vault = await readCabinetVault(userId, db);
    if (vault?.ecosystem_daily_scan && typeof vault.ecosystem_daily_scan === "object") {
      saved = vault.ecosystem_daily_scan;
    }
  } else {
    const store = loadLocalStore() as any;
    if (store.dailyScans && store.dailyScans[userId]) {
      saved = store.dailyScans[userId];
    }
  }

  const lastDate = saved.last_claimed_date || null;
  const rawStreak = Number(saved.streak || 0);
  const totalScans = Number(saved.total_scans || 0);
  const canClaimToday = lastDate !== todayKey;

  let nextStreakDay = 1;
  if (!canClaimToday) {
    nextStreakDay = rawStreak || 1;
  } else if (lastDate === yesterdayKey) {
    nextStreakDay = (rawStreak % 7) + 1;
  } else {
    nextStreakDay = 1;
  }

  return {
    canClaimToday,
    currentStreak: lastDate === todayKey || lastDate === yesterdayKey ? rawStreak : 0,
    nextStreakDay,
    lastClaimedDate: lastDate,
    totalScans,
    rewardsSchedule: DAILY_SCAN_SCHEDULE,
  };
}

export async function claimDailyDropScan(userId: string): Promise<{
  ok: boolean;
  streakDay: number;
  awardedCxp: number;
  newBalance: number;
  bonusItem?: DropInventoryItem | null;
  status: DailyScanStatus;
}> {
  const statusBefore = await getDailyDropScanStatus(userId);
  if (!statusBefore.canClaimToday) {
    throw new Error("Ежедневное сканирование архива уже выполнено сегодня. Возвращайтесь завтра!");
  }

  const todayKey = getUtcDateKey();
  const streakDay = statusBefore.nextStreakDay;
  const rewardRule =
    DAILY_SCAN_SCHEDULE.find((r) => r.day === streakDay) || DAILY_SCAN_SCHEDULE[0];

  const nextScanState = {
    streak: streakDay,
    last_claimed_date: todayKey,
    total_scans: statusBefore.totalScans + 1,
  };

  const db = await getDbForUser(userId);
  if (db) {
    await writeCabinetVault(userId, (prev) => ({
      ...prev,
      ecosystem_daily_scan: nextScanState,
    }));
  } else {
    const store = loadLocalStore() as any;
    if (!store.dailyScans) store.dailyScans = {};
    store.dailyScans[userId] = nextScanState;
    saveLocalStore(store);
  }

  const wallet = await awardCxp({
    userId,
    amount: rewardRule.cxp,
    reason: `Ежедневный скан архива (День ${streakDay}/7)`,
    sourceEventType: "daily_archive_scan",
    sourceEventId: `daily_scan_${userId}_${todayKey}`,
  });

  let bonusItem: DropInventoryItem | null = null;
  if (rewardRule.bonusItem) {
    const pool = DROP_SPECIMENS.filter(
      (s) => ["rare", "epic", "legendary"].includes(s.rarity) && !s.is_special_reward
    );
    const picked = pool[Math.floor(Math.random() * pool.length)] || DROP_SPECIMENS[0];
    const serialNumber = Math.floor(100 + Math.random() * 8900);
    const nowIso = new Date().toISOString();

    bonusItem = {
      id: crypto.randomUUID(),
      user_id: userId,
      item_id: picked.item_id,
      item_name: picked.item_name,
      specimen_code: picked.specimen_code,
      specimen_class: picked.specimen_class,
      collection_name: picked.collection_name,
      rarity: picked.rarity,
      drop_chance: picked.drop_chance,
      serial_number: serialNumber,
      description: picked.description,
      image_url: picked.image_url || `/drop/items/${picked.item_id}.svg`,
      model_3d_type: "procedural",
      model_color: picked.model_color,
      obtained_via: "daily-streak-day-7",
      is_equipped: false,
      is_pinned: false,
      is_hidden: false,
      created_at: nowIso,
    };

    if (db) {
      await writeCabinetVault(userId, (prev) => {
        const inv = Array.isArray(prev.ecosystem_inventory)
          ? [...(prev.ecosystem_inventory as DropInventoryItem[])]
          : [];
        inv.unshift(bonusItem!);
        return { ...prev, ecosystem_inventory: inv };
      });
      await runOptionalTableQuery("cxrner_drop_inventory", () =>
        db.from("cxrner_drop_inventory").insert(toCoreInventoryRow(bonusItem!))
      );
    }
  }

  const statusAfter = await getDailyDropScanStatus(userId);
  return {
    ok: true,
    streakDay,
    awardedCxp: rewardRule.cxp,
    newBalance: wallet.newBalance,
    bonusItem,
    status: statusAfter,
  };
}

export interface LiveDropFeedItem {
  id: string;
  username: string;
  display_name: string;
  is_verified: boolean;
  item_id: string;
  item_name: string;
  specimen_code: string;
  collection_name: string;
  rarity: ItemRarity;
  serial_number: number;
  image_url: string;
  description: string;
  case_name: string;
  created_at: string;
}

export async function getGlobalLiveDrops(limit = 16): Promise<LiveDropFeedItem[]> {
  const feed: LiveDropFeedItem[] = [];
  const specimenById = new Map(DROP_SPECIMENS.map((s) => [s.item_id, s]));

  try {
    const users = await listAllCabinetUsers(300);
    for (const u of users) {
      const p = u.profile || {};
      const cid = (p.cxrner_id || {}) as Partial<CxrnerProfile>;
      const ver = (p.ecosystem_verification || {}) as Partial<CxrnerArtistVerification>;
      const username = cid.username || p.username || "artist";
      const displayName = cid.display_name || p.display_name || username;
      const isVerified = Boolean(cid.is_artist_verified || ver.status === "verified");

      const hist = Array.isArray(p.ecosystem_drop_history)
        ? (p.ecosystem_drop_history as DropHistoryEntry[])
        : [];
      for (const h of hist.slice(0, 8)) {
        const spec = specimenById.get(h.item_id) || DROP_SPECIMENS[0];
        feed.push({
          id: h.id || `${u.user_id}_${h.serial_number}`,
          username,
          display_name: displayName,
          is_verified: isVerified,
          item_id: spec.item_id,
          item_name: h.item_name || spec.item_name,
          specimen_code: spec.specimen_code || "ARCHIVE",
          collection_name: spec.collection_name,
          rarity: (h.rarity as ItemRarity) || spec.rarity,
          serial_number: h.serial_number || 404,
          image_url: spec.image_url,
          description: spec.description,
          case_name: h.case_name || "CASE 001 — ARCHIVE",
          created_at: h.created_at || new Date().toISOString(),
        });
      }
    }
  } catch {}

  feed.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  // Supplement with curated archive drops if fewer than 10 live records exist
  const fallbackArtists = [
    { u: "kazumaiq", d: "KAZUMA", v: true, itemIdx: 13, serial: 108, caseName: "CASE 003 — CHROME AGE" },
    { u: "arier", d: "ARIER", v: true, itemIdx: 11, serial: 419, caseName: "CASE 003 — CHROME AGE" },
    { u: "nightblade", d: "NIGHTBLADE", v: true, itemIdx: 9, serial: 772, caseName: "CASE 002 — BLACK SPECIMEN" },
    { u: "vxid_synth", d: "VXID", v: false, itemIdx: 7, serial: 1204, caseName: "CASE 002 — BLACK SPECIMEN" },
    { u: "kuro_808", d: "KURO 808", v: true, itemIdx: 10, serial: 309, caseName: "CASE 003 — CHROME AGE" },
    { u: "echopulse", d: "ECHOPULSE", v: false, itemIdx: 5, serial: 2890, caseName: "CASE 001 — ARCHIVE" },
    { u: "ash_chrome", d: "ASH CHROME", v: true, itemIdx: 8, serial: 615, caseName: "CASE 002 — BLACK SPECIMEN" },
    { u: "nyx_audio", d: "NYX", v: false, itemIdx: 4, serial: 3411, caseName: "CASE 001 — ARCHIVE" },
  ];

  for (let i = 0; i < fallbackArtists.length && feed.length < limit; i++) {
    const fb = fallbackArtists[i];
    const spec = DROP_SPECIMENS[fb.itemIdx % DROP_SPECIMENS.length] || DROP_SPECIMENS[0];
    feed.push({
      id: `seed_live_${i}_${spec.item_id}`,
      username: fb.u,
      display_name: fb.d,
      is_verified: fb.v,
      item_id: spec.item_id,
      item_name: spec.item_name,
      specimen_code: spec.specimen_code || "ARCHIVE",
      collection_name: spec.collection_name,
      rarity: spec.rarity,
      serial_number: fb.serial,
      image_url: spec.image_url,
      description: spec.description,
      case_name: fb.caseName,
      created_at: new Date(Date.now() - (i + 1) * 180000).toISOString(),
    });
  }

  return feed.slice(0, limit);
}



// ---------------------------------------------------------------------------
// VIRAL DROP EXPANSION: HALL OF FAME, 1v1 CASE BATTLES, GIFT LINKS & PROMO CODES
// ---------------------------------------------------------------------------

export interface CollectorLeaderboardEntry {
  rank: number;
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  isVerified: boolean;
  totalArtifacts: number;
  collectorScore: number;
  topArtifact: {
    item_id: string;
    name: string;
    rarity: ItemRarity;
    specimen_code: string;
    serial: number;
    image_url?: string | null;
  } | null;
}

const RARITY_SCORE_WEIGHT: Record<ItemRarity, number> = {
  common: 15,
  rare: 45,
  epic: 120,
  legendary: 350,
  mythic: 600,
  special_reward: 900,
};

function pickBattleSpecimen(caseId: string) {
  const roll = Math.random() * 100;
  let targetRarity: ItemRarity = "common";
  if (roll < 3) targetRarity = "mythic";
  else if (roll < 10) targetRarity = "legendary";
  else if (roll < 26) targetRarity = "epic";
  else if (roll < 52) targetRarity = "rare";

  const pool = DROP_SPECIMENS.filter(
    (s) => s.rarity === targetRarity && (!s.case_id || s.case_id === caseId)
  );
  const fallback = DROP_SPECIMENS.filter((s) => s.rarity === targetRarity);
  const list = pool.length > 0 ? pool : fallback.length > 0 ? fallback : DROP_SPECIMENS;
  return list[Math.floor(Math.random() * list.length)] || DROP_SPECIMENS[0];
}

export async function getCollectorsLeaderboard(
  limit = 10
): Promise<CollectorLeaderboardEntry[]> {
  try {
    const entries: CollectorLeaderboardEntry[] = [];
    const rows = await listAllCabinetUsers(300);

    for (const row of rows) {
      const prof = (row?.profile as Record<string, any>) || {};
      const inv: any[] = Array.isArray(prof.ecosystem_inventory)
        ? prof.ecosystem_inventory
        : [];
      if (inv.length === 0) continue;

      let score = 0;
      let bestItem: any = null;
      let bestWeight = -1;

      for (const item of inv) {
        const r = (item?.rarity as ItemRarity) || "common";
        const w = RARITY_SCORE_WEIGHT[r] || 15;
        score += w;
        if (w > bestWeight) {
          bestWeight = w;
          bestItem = item;
        }
      }

      const cid = prof.cxrner_id || prof.ecosystem_cxrner_id || {};
      const ver = prof.ecosystem_verification || {};
      const catalogDef = bestItem
        ? DROP_SPECIMENS.find((d) => d.item_id === bestItem.item_id)
        : null;

      entries.push({
        rank: 0,
        userId: row.user_id,
        username: cid.username || prof.username || `hunter_${String(row.user_id).slice(0, 5)}`,
        displayName:
          cid.display_name || prof.artist_name || cid.username || "RESIDENT HUNTER",
        avatarUrl: cid.avatar_url || prof.avatar_url || null,
        isVerified: Boolean(cid.is_artist_verified || ver.status === "verified"),
        totalArtifacts: inv.length,
        collectorScore: score,
        topArtifact: bestItem
          ? {
              item_id: bestItem.item_id,
              name: bestItem.item_name || catalogDef?.item_name || "SPECIMEN",
              rarity: (bestItem.rarity as ItemRarity) || "common",
              specimen_code:
                bestItem.specimen_code || catalogDef?.specimen_code || "SP-001",
              serial: Number(bestItem.serial_number || 1),
              image_url: catalogDef?.image_url || null,
            }
          : null,
      });
    }

    const showcaseSeeds: Omit<CollectorLeaderboardEntry, "rank">[] = [
      {
        userId: "seed-kazuma",
        username: "kazumaiq",
        displayName: "KAZUMA // CEO",
        avatarUrl: "/logo.png",
        isVerified: true,
        totalArtifacts: 25,
        collectorScore: 9999,
        topArtifact: {
          item_id: DROP_SPECIMENS[11]?.item_id || "spec_mythic_core",
          name: DROP_SPECIMENS[11]?.item_name || "CHROME CORE",
          rarity: "mythic",
          specimen_code: DROP_SPECIMENS[11]?.specimen_code || "CC-001",
          serial: 1,
          image_url: DROP_SPECIMENS[11]?.image_url || null,
        },
      },
      {
        userId: "seed-neimeks",
        username: "neimeks",
        displayName: "NEIMEKS",
        avatarUrl: "/covers/the-sadness-of-reality.jpg",
        isVerified: true,
        totalArtifacts: 14,
        collectorScore: 1790,
        topArtifact: {
          item_id: DROP_SPECIMENS[11]?.item_id || "spec_mythic_core",
          name: DROP_SPECIMENS[11]?.item_name || "CHROME CORE",
          rarity: "mythic",
          specimen_code: DROP_SPECIMENS[11]?.specimen_code || "CC-001",
          serial: 12,
          image_url: DROP_SPECIMENS[11]?.image_url || null,
        },
      },
      {
        userId: "seed-arier",
        username: "arier",
        displayName: "ARIER",
        avatarUrl: "/logo.png",
        isVerified: true,
        totalArtifacts: 11,
        collectorScore: 1320,
        topArtifact: {
          item_id: DROP_SPECIMENS[8]?.item_id || "spec_leg_vinyl",
          name: DROP_SPECIMENS[8]?.item_name || "OBSIDIAN VINYL",
          rarity: "legendary",
          specimen_code: DROP_SPECIMENS[8]?.specimen_code || "OV-001",
          serial: 29,
          image_url: DROP_SPECIMENS[8]?.image_url || null,
        },
      },
    ];

    const existingUsernames = new Set(entries.map((e) => e.username.toLowerCase()));
    for (const seed of showcaseSeeds) {
      if (!existingUsernames.has(seed.username.toLowerCase())) {
        entries.push({ ...seed, rank: 0 });
      }
    }

    entries.sort((a, b) => b.collectorScore - a.collectorScore);
    return entries.slice(0, limit).map((e, idx) => ({ ...e, rank: idx + 1 }));
  } catch {
    return [];
  }
}

export async function runCaseBattle(params: {
  userId: string;
  caseId: string;
  opponentName?: string;
}): Promise<{
  ok: boolean;
  error?: string;
  won?: boolean;
  userRoll?: {
    id: string;
    name: string;
    rarity: ItemRarity;
    specimen_code: string;
    serial: number;
    image_url: string;
    description: string;
    collection_name: string;
  };
  botRoll?: {
    id: string;
    name: string;
    rarity: ItemRarity;
    specimen_code: string;
    serial: number;
    image_url: string;
    description: string;
    collection_name: string;
  };
  opponentName?: string;
  cashbackCxp?: number;
  newBalance?: number;
}> {
  const { userId, caseId } = params;
  const opponentName = (params.opponentName || "CYBER-BOT // ARCHIVE-09").trim();
  const targetCase =
    DROP_CASES.find((c) => c.id === caseId || c.slug === caseId) || DROP_CASES[0];

  const now = new Date().toISOString();
  const userRollDef = pickBattleSpecimen(targetCase.id);
  const botRollDef = pickBattleSpecimen(targetCase.id);

  const userScore =
    (RARITY_SCORE_WEIGHT[userRollDef.rarity] || 15) + Math.floor(Math.random() * 14);
  const botScore =
    (RARITY_SCORE_WEIGHT[botRollDef.rarity] || 15) + Math.floor(Math.random() * 12);
  const won = userScore >= botScore;
  const cashbackCxp = won ? 0 : 20;

  let insufficientBalance = false;
  let finalBalance = 100;
  let userSerial = Math.floor(100 + Math.random() * 8800);
  let botSerial = Math.floor(100 + Math.random() * 8800);
  let syncedWallet: CxpWallet | null = null;
  let syncedBattleTx: CxpTransaction | null = null;
  const wonItems: DropInventoryItem[] = [];
  const battleHistoryEntries: DropHistoryEntry[] = [];

  const vaultSaved = await writeCabinetVault(userId, (v) => {
    const isCeoVault = isVerifiedCeoVault(v, undefined, userId);
    let baseBalance =
      typeof v.ecosystem_wallet?.balance === "number" ? v.ecosystem_wallet.balance : 100;
    if (isCeoVault && baseBalance < targetCase.price_cxp) {
      baseBalance = 99999;
    }
    if (baseBalance < targetCase.price_cxp) {
      insufficientBalance = true;
      finalBalance = baseBalance;
      return v;
    }

    const prevInv: DropInventoryItem[] = Array.isArray(v.ecosystem_inventory)
      ? v.ecosystem_inventory
      : [];
    userSerial = prevInv.length + 1 + Math.floor(Math.random() * 900);
    botSerial = prevInv.length + 2 + Math.floor(Math.random() * 900);

    const nextBalance = baseBalance - targetCase.price_cxp + cashbackCxp;
    finalBalance = nextBalance;

    const prevTxs: CxpTransaction[] = Array.isArray(v.ecosystem_transactions)
      ? v.ecosystem_transactions
      : [];
    const battleTx: CxpTransaction = {
      id: crypto.randomUUID(),
      user_id: userId,
      amount: -targetCase.price_cxp + cashbackCxp,
      operation_type: "debit",
      reason: won
        ? `Победа в 1v1 ДУЭЛИ (${targetCase.name}): забраны 2 артефакта!`
        : `Дуэль 1v1 (${targetCase.name}): утешительный кэшбэк +${cashbackCxp} CXP`,
      source_event_type: "case_battle_1v1",
      source_event_id: `battle_${targetCase.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      created_at: now,
    };
    syncedBattleTx = battleTx;

    const nextInv = [...prevInv];
    if (won) {
      const toInvItem = (spec: typeof userRollDef, ser: number): DropInventoryItem => ({
        id: crypto.randomUUID(),
        user_id: userId,
        item_id: spec.item_id,
        item_name: spec.item_name,
        specimen_code: spec.specimen_code,
        specimen_class: spec.specimen_class,
        collection_name: spec.collection_name,
        rarity: spec.rarity,
        drop_chance: spec.drop_chance,
        serial_number: ser,
        description: spec.description,
        image_url: spec.image_url,
        model_3d_type: "procedural",
        model_color: spec.model_color,
        obtained_via: "case_battle_1v1",
        is_equipped: false,
        is_pinned: false,
        is_hidden: false,
        created_at: now,
      });
      const itemA = toInvItem(botRollDef, botSerial);
      const itemB = toInvItem(userRollDef, userSerial);
      wonItems.push(itemA, itemB);
      nextInv.unshift(itemA, itemB);

      battleHistoryEntries.push(
        {
          id: crypto.randomUUID(),
          user_id: userId,
          case_id: targetCase.id,
          case_name: `1v1 ДУЭЛЬ: ${targetCase.name}`,
          item_id: itemB.item_id,
          item_name: itemB.item_name,
          rarity: itemB.rarity,
          serial_number: itemB.serial_number,
          cxp_spent: targetCase.price_cxp,
          created_at: now,
        },
        {
          id: crypto.randomUUID(),
          user_id: userId,
          case_id: targetCase.id,
          case_name: `1v1 ТРОФЕЙ СОПЕРНИКА (${opponentName})`,
          item_id: itemA.item_id,
          item_name: itemA.item_name,
          rarity: itemA.rarity,
          serial_number: itemA.serial_number,
          cxp_spent: 0,
          created_at: now,
        }
      );
    }

    const updatedWallet: CxpWallet = {
      user_id: userId,
      balance: nextBalance,
      total_earned: (v.ecosystem_wallet?.total_earned ?? (isCeoVault ? 99999 : 100)) + cashbackCxp,
      total_spent: (v.ecosystem_wallet?.total_spent ?? 0) + targetCase.price_cxp,
      updated_at: now,
    };
    syncedWallet = updatedWallet;

    const prevHist = Array.isArray(v.ecosystem_drop_history)
      ? (v.ecosystem_drop_history as DropHistoryEntry[])
      : [];

    return {
      ...v,
      ecosystem_wallet: updatedWallet,
      ecosystem_transactions: [battleTx, ...prevTxs].slice(0, 200),
      ecosystem_inventory: nextInv,
      ecosystem_drop_history: [...battleHistoryEntries, ...prevHist].slice(0, 200),
    };
  });

  if (insufficientBalance) {
    return {
      ok: false,
      error: `Недостаточно CXP для дуэли (нужно ${targetCase.price_cxp} CXP)`,
    };
  }
  if (!vaultSaved) {
    return { ok: false, error: "Не удалось провести дуэль" };
  }

  const db = await getDbForUser(userId);
  if (db) {
    await Promise.allSettled([
      syncedWallet
        ? runOptionalTableQuery("cxrner_cxp_wallet", () =>
            db.from("cxrner_cxp_wallet").upsert(syncedWallet!)
          )
        : Promise.resolve(null),
      syncedBattleTx
        ? runOptionalTableQuery("cxrner_cxp_transactions", () =>
            db.from("cxrner_cxp_transactions").insert(syncedBattleTx!)
          )
        : Promise.resolve(null),
      wonItems.length > 0
        ? runOptionalTableQuery("cxrner_drop_inventory", () =>
            db.from("cxrner_drop_inventory").insert(wonItems.map(toCoreInventoryRow))
          )
        : Promise.resolve(null),
      battleHistoryEntries.length > 0
        ? runOptionalTableQuery("cxrner_drop_history", () =>
            db.from("cxrner_drop_history").insert(battleHistoryEntries)
          )
        : Promise.resolve(null),
    ]);
  }

  return {
    ok: true,
    won,
    opponentName,
    cashbackCxp,
    newBalance: finalBalance,
    userRoll: {
      id: userRollDef.item_id,
      name: userRollDef.item_name,
      rarity: userRollDef.rarity,
      specimen_code: userRollDef.specimen_code || "SP-001",
      serial: userSerial,
      image_url: userRollDef.image_url,
      description: userRollDef.description,
      collection_name: userRollDef.collection_name,
    },
    botRoll: {
      id: botRollDef.item_id,
      name: botRollDef.item_name,
      rarity: botRollDef.rarity,
      specimen_code: botRollDef.specimen_code || "SP-001",
      serial: botSerial,
      image_url: botRollDef.image_url,
      description: botRollDef.description,
      collection_name: botRollDef.collection_name,
    },
  };
}

const GIFT_HMAC_SECRET =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.ADMIN_PASSWORD ||
  "cxrner_drop_gift_hmac_2026";

function signGiftPayload(data: string): string {
  return crypto
    .createHmac("sha256", GIFT_HMAC_SECRET)
    .update(data)
    .digest("base64url")
    .slice(0, 16);
}

export async function createDropGift(params: {
  userId: string;
  inventoryItemId?: string;
}): Promise<{
  ok: boolean;
  giftCode?: string;
  giftUrl?: string;
  itemName?: string;
  error?: string;
}> {
  const { userId, inventoryItemId } = params;
  const inv = await getUserInventory(userId);

  const target = inventoryItemId
    ? inv.find((i) => i.id === inventoryItemId || i.item_id === inventoryItemId)
    : inv[0];

  if (!target) {
    return { ok: false, error: "Выберите артефакт в инвентаре для упаковки в подарок" };
  }

  const itemDef =
    DROP_SPECIMENS.find((d) => d.item_id === target.item_id) || DROP_SPECIMENS[0];
  const payloadObj = {
    iid: itemDef.item_id,
    sn: target.serial_number || 101,
    from: userId,
    gid: crypto.randomUUID().slice(0, 8),
    ts: Date.now().toString(36),
  };
  const rawPayload = Buffer.from(JSON.stringify(payloadObj))
    .toString("base64url")
    .replace(/=/g, "");
  const sig = signGiftPayload(rawPayload);
  const giftCode = `GIFT-${rawPayload}.${sig}`;

  const now = new Date().toISOString();
  await writeCabinetVault(userId, (v) => {
    const prevInv: DropInventoryItem[] = Array.isArray(v.ecosystem_inventory)
      ? v.ecosystem_inventory
      : inv;
    const nextInv = prevInv.filter((i) => i.id !== target.id);
    const prevRemoved: string[] = Array.isArray((v as any).ecosystem_removed_item_ids)
      ? (v as any).ecosystem_removed_item_ids
      : [];
    return {
      ...v,
      ecosystem_inventory: nextInv,
      ecosystem_removed_item_ids: Array.from(new Set([target.id, ...prevRemoved])).slice(0, 500),
      updated_at: now,
    };
  });

  const db = await getDbForUser(userId);
  if (db) {
    try {
      await runOptionalTableQuery("cxrner_drop_inventory", () =>
        db.from("cxrner_drop_inventory").delete().eq("id", target.id)
      );
    } catch {
      // ignore fallback error
    }
  }

  return {
    ok: true,
    giftCode,
    giftUrl: `/drop?gift=${encodeURIComponent(giftCode)}`,
    itemName: itemDef.item_name,
  };
}

const BUILTIN_PROMO_CODES: Record<
  string,
  { cxp: number; itemIdx?: number; title: string }
> = {
  CXRNER2026: {
    cxp: 100,
    itemIdx: 4,
    title: "ПРОМОКОД CXRNER2026: +100 CXP и редкий артефакт архива!",
  },
  DROP50: {
    cxp: 50,
    title: "ПРОМОКОД DROP50: +50 CXP на открытие капсулы",
  },
  ARCHIVE75: {
    cxp: 75,
    title: "ПРОМОКОД ARCHIVE75: +75 CXP из секретного архива",
  },
  WINTER27: {
    cxp: 100,
    title: "ЗИМНИЙ ПРОМОКОД WINTER27: +100 CXP на открытие кейсов!",
  },
};

export async function claimDropGiftOrPromo(params: {
  userId: string;
  code: string;
}): Promise<{
  ok: boolean;
  message?: string;
  cxpAwarded?: number;
  droppedItem?: {
    id: string;
    name: string;
    rarity: ItemRarity;
    specimen_code: string;
    serial: number;
    image_url: string;
    description: string;
    collection_name: string;
  };
  newBalance?: number;
  error?: string;
}> {
  const { userId } = params;
  const cleanCode = String(params.code || "").trim();
  if (!cleanCode) {
    return { ok: false, error: "Введите промокод или код подарка" };
  }

  const upper = cleanCode.toUpperCase();
  const now = new Date().toISOString();
  const currentWallet = await getCxpWallet(userId);
  const currentInv = await getUserInventory(userId);

  const promo = BUILTIN_PROMO_CODES[upper];
  if (promo) {
    let alreadyUsed = false;
    let newBalance = currentWallet.balance;
    let totalEarned = currentWallet.total_earned;
    let totalSpent = currentWallet.total_spent;
    let newPromoEntry: DropInventoryItem | null = null;
    let grantedItem:
      | {
          id: string;
          name: string;
          rarity: ItemRarity;
          specimen_code: string;
          serial: number;
          image_url: string;
          description: string;
          collection_name: string;
        }
      | undefined;

    await writeCabinetVault(userId, (v) => {
      const claimed: string[] = Array.isArray((v as any).ecosystem_claimed_promos)
        ? (v as any).ecosystem_claimed_promos
        : [];
      if (claimed.includes(upper)) {
        alreadyUsed = true;
        newBalance = v.ecosystem_wallet?.balance ?? currentWallet.balance;
        return v;
      }

      const prevBal = Math.max(
        currentWallet.balance,
        typeof v.ecosystem_wallet?.balance === "number" ? v.ecosystem_wallet.balance : 100
      );
      newBalance = prevBal + promo.cxp;
      totalEarned = Math.max(currentWallet.total_earned, v.ecosystem_wallet?.total_earned ?? 100) + promo.cxp;
      totalSpent = Math.max(currentWallet.total_spent, v.ecosystem_wallet?.total_spent ?? 0);

      const prevInv: DropInventoryItem[] = Array.isArray(v.ecosystem_inventory)
        ? v.ecosystem_inventory
        : currentInv;
      const nextInv = [...prevInv];

      if (promo.itemIdx !== undefined) {
        const def = DROP_SPECIMENS[promo.itemIdx] || DROP_SPECIMENS[0];
        if (def) {
          const serial = prevInv.length + 1 + Math.floor(Math.random() * 500);
          grantedItem = {
            id: def.item_id,
            name: def.item_name,
            rarity: def.rarity,
            specimen_code: def.specimen_code || "SP-001",
            serial,
            image_url: def.image_url,
            description: def.description,
            collection_name: def.collection_name,
          };
          newPromoEntry = {
            id: crypto.randomUUID(),
            user_id: userId,
            item_id: def.item_id,
            item_name: def.item_name,
            specimen_code: def.specimen_code,
            specimen_class: def.specimen_class,
            collection_name: def.collection_name,
            rarity: def.rarity,
            drop_chance: def.drop_chance,
            serial_number: serial,
            description: def.description,
            image_url: def.image_url,
            model_3d_type: "procedural",
            model_color: def.model_color,
            obtained_via: "promo_code",
            is_equipped: false,
            is_pinned: prevInv.length === 0,
            is_hidden: false,
            created_at: now,
          };
          nextInv.unshift(newPromoEntry);
        }
      }

      const prevTxs: CxpTransaction[] = Array.isArray(v.ecosystem_transactions)
        ? v.ecosystem_transactions
        : [];
      const promoTx: CxpTransaction = {
        id: crypto.randomUUID(),
        user_id: userId,
        amount: promo.cxp,
        operation_type: "credit",
        reason: promo.title,
        source_event_type: "promo_code",
        source_event_id: `promo_${upper}`,
        created_at: now,
      };

      return {
        ...v,
        ecosystem_claimed_promos: [...claimed, upper],
        ecosystem_wallet: {
          user_id: userId,
          balance: newBalance,
          total_earned: totalEarned,
          total_spent: totalSpent,
          updated_at: now,
        },
        ecosystem_inventory: nextInv,
        ecosystem_transactions: [promoTx, ...prevTxs].slice(0, 100),
      };
    });

    if (alreadyUsed) {
      return { ok: false, error: `Промокод ${upper} уже активирован на вашем аккаунте` };
    }

    const db = await getDbForUser(userId);
    if (db) {
      try {
        await Promise.allSettled([
          runOptionalTableQuery("cxrner_cxp_wallet", () =>
            db.from("cxrner_cxp_wallet").upsert(
              {
                user_id: userId,
                balance: newBalance,
                total_earned: totalEarned,
                total_spent: totalSpent,
                updated_at: now,
              },
              { onConflict: "user_id" }
            )
          ),
          runOptionalTableQuery("cxrner_cxp_transactions", () =>
            db.from("cxrner_cxp_transactions").insert({
              user_id: userId,
              amount: promo.cxp,
              operation_type: "credit",
              reason: promo.title,
              source_event_type: "promo_code",
              source_event_id: `promo_${upper}`,
            })
          ),
          newPromoEntry
            ? runOptionalTableQuery("cxrner_drop_inventory", () =>
                db.from("cxrner_drop_inventory").insert(toCoreInventoryRow(newPromoEntry!))
              )
            : Promise.resolve(null),
        ]);
      } catch {
        // ignore fallback error
      }
    }

    return {
      ok: true,
      message: promo.title,
      cxpAwarded: promo.cxp,
      droppedItem: grantedItem,
      newBalance,
    };
  }

  if (cleanCode.startsWith("GIFT-")) {
    try {
      const body = cleanCode.slice(5);
      const [rawPayload, sig] = body.split(".");
      if (!rawPayload || !sig || signGiftPayload(rawPayload) !== sig) {
        return { ok: false, error: "Недействительная или повреждённая подпись подарочного кода" };
      }

      const payloadStr = Buffer.from(rawPayload, "base64url").toString("utf8");
      const parsed = JSON.parse(payloadStr);
      const itemDef =
        DROP_SPECIMENS.find((d) => d.item_id === parsed?.iid) || DROP_SPECIMENS[0];

      // Prevent self-claim CXP farming: if sender reclaims their own gift, 0 bonus CXP is awarded
      const isSelfClaim = Boolean(parsed?.from && parsed.from === userId);
      const bonusCxp = isSelfClaim ? 0 : 15;

      let alreadyClaimed = false;
      let newBalance = currentWallet.balance;
      let totalEarned = currentWallet.total_earned;
      let totalSpent = currentWallet.total_spent;
      let serial = typeof parsed?.sn === "number" ? parsed.sn : 101;
      let createdGiftItem: DropInventoryItem | null = null;

      await writeCabinetVault(userId, (v) => {
        const claimed: string[] = Array.isArray((v as any).ecosystem_claimed_promos)
          ? (v as any).ecosystem_claimed_promos
          : [];
        if (claimed.includes(cleanCode)) {
          alreadyClaimed = true;
          newBalance = v.ecosystem_wallet?.balance ?? currentWallet.balance;
          return v;
        }

        const prevInv: DropInventoryItem[] = Array.isArray(v.ecosystem_inventory)
          ? v.ecosystem_inventory
          : currentInv;
        const prevBal = Math.max(
          currentWallet.balance,
          typeof v.ecosystem_wallet?.balance === "number" ? v.ecosystem_wallet.balance : 100
        );
        newBalance = prevBal + bonusCxp;
        totalEarned = Math.max(currentWallet.total_earned, v.ecosystem_wallet?.total_earned ?? 100) + bonusCxp;
        totalSpent = Math.max(currentWallet.total_spent, v.ecosystem_wallet?.total_spent ?? 0);

        const giftEntry: DropInventoryItem = {
          id: crypto.randomUUID(),
          user_id: userId,
          item_id: itemDef.item_id,
          item_name: itemDef.item_name,
          specimen_code: itemDef.specimen_code,
          specimen_class: itemDef.specimen_class,
          collection_name: itemDef.collection_name,
          rarity: itemDef.rarity,
          drop_chance: itemDef.drop_chance,
          serial_number: serial,
          description: itemDef.description,
          image_url: itemDef.image_url,
          model_3d_type: "procedural",
          model_color: itemDef.model_color,
          obtained_via: "gift_capsule",
          is_equipped: false,
          is_pinned: prevInv.length === 0,
          is_hidden: false,
          created_at: now,
        };
        createdGiftItem = giftEntry;

        return {
          ...v,
          ecosystem_claimed_promos: [...claimed, cleanCode],
          ecosystem_wallet: {
            user_id: userId,
            balance: newBalance,
            total_earned: totalEarned,
            total_spent: totalSpent,
            updated_at: now,
          },
          ecosystem_inventory: [giftEntry, ...prevInv],
        };
      });

      if (alreadyClaimed) {
        return { ok: false, error: "Эта подарочная капсула уже была распакована" };
      }

      const db = await getDbForUser(userId);
      if (db && createdGiftItem) {
        try {
          await Promise.allSettled([
            runOptionalTableQuery("cxrner_cxp_wallet", () =>
              db.from("cxrner_cxp_wallet").upsert(
                {
                  user_id: userId,
                  balance: newBalance,
                  total_earned: totalEarned,
                  total_spent: totalSpent,
                  updated_at: now,
                },
                { onConflict: "user_id" }
              )
            ),
            runOptionalTableQuery("cxrner_drop_inventory", () =>
              db.from("cxrner_drop_inventory").insert(toCoreInventoryRow(createdGiftItem!))
            ),
          ]);
        } catch {
          // ignore fallback error
        }
      }

      return {
        ok: true,
        message: isSelfClaim
          ? `Артефакт ${itemDef.item_name} возвращён в ваш инвентарь`
          : `Подарочная капсула распакована: ${itemDef.item_name} + ${bonusCxp} CXP!`,
        cxpAwarded: bonusCxp,
        droppedItem: {
          id: itemDef.item_id,
          name: itemDef.item_name,
          rarity: itemDef.rarity,
          specimen_code: itemDef.specimen_code || "SP-001",
          serial,
          image_url: itemDef.image_url,
          description: itemDef.description,
          collection_name: itemDef.collection_name,
        },
        newBalance,
      };
    } catch {
      return { ok: false, error: "Неверный формат подарочного кода" };
    }
  }

  return {
    ok: false,
    error: "Код не найден. Доступные промокоды: WINTER27, CXRNER2026, DROP50, ARCHIVE75",
  };
}

// =========================================================================
// 10. CXRNER DROP PROGRESSION: PITY TRACKER, BEAT CALIBRATION & MILESTONES
// =========================================================================

export async function getDropProgressionSummary(
  userId: string
): Promise<DropProgressionSummary> {
  const todayKey = getUtcDateKey();
  const db = await getDbForUser(userId);
  const vault = db ? await readCabinetVault(userId, db) : null;

  const rawPity = (vault?.ecosystem_pity as Partial<DropPityState> | undefined) || {};
  const pity: DropPityState = {
    rareCounter: Number(rawPity.rareCounter || 0),
    epicCounter: Number(rawPity.epicCounter || 0),
    totalOpened: Number(rawPity.totalOpened || 0),
    rareThreshold: 5,
    epicThreshold: 10,
  };

  const [profile, inventory, claims, txs, achievements] = await Promise.all([
    getProfileByUserId(userId),
    getUserInventory(userId),
    getSpecialRewardClaims(userId),
    getCxpTransactions(userId),
    getUserAchievements(userId),
  ]);

  const uniqueCount = new Set(inventory.map((i) => i.item_id)).size;
  const claimedMilestones: number[] = Array.isArray(vault?.ecosystem_claimed_milestones)
    ? (vault.ecosystem_claimed_milestones as number[])
    : [];

  const profileCompletion = profile?.completion_percentage || 0;
  const completedIds: string[] = [];

  if (profileCompletion >= 80 || profile?.completion_reward_80_claimed) {
    completedIds.push("quest_profile_80");
  }
  if (profile?.telegram_linked || Boolean(profile?.telegram_id)) {
    completedIds.push("quest_telegram_link");
  }
  if (
    profile?.is_artist_verified ||
    achievements.some((a) => a.achievement_key === "VERIFIED_ARTIST")
  ) {
    completedIds.push("quest_artist_verification");
  }
  if (achievements.some((a) => a.achievement_key === "FIRST_RELEASE")) {
    completedIds.push("quest_submit_release");
  }
  const refs = Array.isArray(vault?.ecosystem_referrals)
    ? (vault.ecosystem_referrals as ReferralAttribution[])
    : [];
  if (refs.some((r) => r.is_qualified || r.status === "qualified")) {
    completedIds.push("quest_invite_artist");
  }

  const dailyBeatClaimedToday =
    vault?.ecosystem_last_beat_calib_date === todayKey ||
    txs.some((t) => t.source_event_id === `beat_calib_${userId}_${todayKey}`);

  const dailySoundLabClaimedToday = txs.some(
    (t) =>
      t.source_event_type === "sound_scan_reward" &&
      (t.source_event_id === `sound_scan_${todayKey}` ||
        t.source_event_id === `sound_scan_${userId}_${todayKey}`)
  );

  return {
    pity,
    collection: {
      uniqueCount,
      totalSpecimens: DROP_SPECIMENS.length,
      claimedMilestones,
    },
    quests: {
      completedIds,
      profileCompletion,
      dailyBeatClaimedToday,
      dailySoundLabClaimedToday,
    },
    claims,
  };
}

export async function claimBeatCalibrationReward(params: {
  userId: string;
  score: number;
}): Promise<{
  ok: boolean;
  alreadyClaimed?: boolean;
  awardedCxp: number;
  newBalance: number;
  error?: string;
}> {
  const { userId } = params;
  const cleanScore = Math.max(0, Math.min(5, Math.round(Number(params.score || 0))));
  const awardedCxp = 15 + cleanScore * 5; // 15..40 CXP depending on timing hits
  const todayKey = getUtcDateKey();

  const db = await getDbForUser(userId);
  let alreadyClaimed = false;

  if (db) {
    await writeCabinetVault(userId, (prev) => {
      if (prev.ecosystem_last_beat_calib_date === todayKey) {
        alreadyClaimed = true;
        return prev;
      }
      return {
        ...prev,
        ecosystem_last_beat_calib_date: todayKey,
      };
    });
  }

  if (alreadyClaimed) {
    const wallet = await getCxpWallet(userId);
    return {
      ok: false,
      alreadyClaimed: true,
      awardedCxp: 0,
      newBalance: wallet.balance,
      error: "Студийная калибровка сегодня уже выполнена. Возвращайтесь завтра!",
    };
  }

  const wallet = await awardCxp({
    userId,
    amount: awardedCxp,
    reason: `Студийный бит-скан (${cleanScore}/5 попаданий)`,
    sourceEventType: "beat_calibration_daily",
    sourceEventId: `beat_calib_${userId}_${todayKey}`,
  });

  if (!wallet.ok) {
    const cur = await getCxpWallet(userId);
    return {
      ok: false,
      alreadyClaimed: true,
      awardedCxp: 0,
      newBalance: cur.balance,
      error: "Награда за калибровку сегодня уже получена",
    };
  }

  return {
    ok: true,
    awardedCxp,
    newBalance: wallet.newBalance,
  };
}

export async function claimCollectionMilestone(params: {
  userId: string;
  targetCount: number;
}): Promise<{
  ok: boolean;
  awardedCxp: number;
  newBalance: number;
  claimedMilestones: number[];
  error?: string;
}> {
  const { userId, targetCount } = params;
  const milestone = COLLECTION_MILESTONES.find((m) => m.count === Number(targetCount));
  if (!milestone) {
    return {
      ok: false,
      awardedCxp: 0,
      newBalance: (await getCxpWallet(userId)).balance,
      claimedMilestones: [],
      error: "Неизвестный этап коллекции",
    };
  }

  const inventory = await getUserInventory(userId);
  const uniqueCount = new Set(inventory.map((i) => i.item_id)).size;
  if (uniqueCount < milestone.count) {
    return {
      ok: false,
      awardedCxp: 0,
      newBalance: (await getCxpWallet(userId)).balance,
      claimedMilestones: [],
      error: `Соберите ${milestone.count} уникальных образцов (сейчас: ${uniqueCount})`,
    };
  }

  const db = await getDbForUser(userId);
  let alreadyClaimed = false;
  let nextMilestones: number[] = [];

  if (db) {
    await writeCabinetVault(userId, (prev) => {
      const existing: number[] = Array.isArray(prev.ecosystem_claimed_milestones)
        ? [...(prev.ecosystem_claimed_milestones as number[])]
        : [];
      if (existing.includes(milestone.count)) {
        alreadyClaimed = true;
        nextMilestones = existing;
        return prev;
      }
      nextMilestones = [...existing, milestone.count];
      return {
        ...prev,
        ecosystem_claimed_milestones: nextMilestones,
      };
    });
  }

  if (alreadyClaimed) {
    return {
      ok: false,
      awardedCxp: 0,
      newBalance: (await getCxpWallet(userId)).balance,
      claimedMilestones: nextMilestones,
      error: "Награда за этот этап уже получена",
    };
  }

  const wallet = await awardCxp({
    userId,
    amount: milestone.rewardCxp,
    reason: `Бонус коллекции: ${milestone.title}`,
    sourceEventType: "collection_milestone",
    sourceEventId: `collection_milestone_${userId}_${milestone.count}`,
  });

  return {
    ok: true,
    awardedCxp: milestone.rewardCxp,
    newBalance: wallet.newBalance,
    claimedMilestones: nextMilestones,
  };
}

export async function salvageDuplicateItems(userId: string): Promise<{
  ok: boolean;
  salvagedCount: number;
  refundedCxp: number;
  newBalance: number;
  items: DropInventoryItem[];
  error?: string;
}> {
  const currentInventory = await getUserInventory(userId);
  const seenItemIds = new Set<string>();
  const toSalvage: DropInventoryItem[] = [];

  // Keep pinned items and the first instance of each unique item_id
  const sorted = [...currentInventory].sort(
    (a, b) => Number(b.is_pinned) - Number(a.is_pinned)
  );

  for (const item of sorted) {
    if (item.is_special_reward || item.rarity === "special_reward") {
      seenItemIds.add(item.item_id);
      continue;
    }
    if (!seenItemIds.has(item.item_id)) {
      seenItemIds.add(item.item_id);
      continue;
    }
    if (item.is_pinned) {
      continue;
    }
    toSalvage.push(item);
  }

  if (toSalvage.length === 0) {
    return {
      ok: false,
      salvagedCount: 0,
      refundedCxp: 0,
      newBalance: (await getCxpWallet(userId)).balance,
      items: currentInventory,
      error: "Нет незакреплённых дубликатов для распыления",
    };
  }

  const removeSet = new Set(toSalvage.map((i) => i.id));
  const refundedCxp = toSalvage.reduce(
    (sum, item) => sum + (SALVAGE_VALUES[item.rarity] || 15),
    0
  );
  const remainingItems = currentInventory.filter((i) => !removeSet.has(i.id));

  const db = await getDbForUser(userId);
  if (db) {
    await writeCabinetVault(userId, (prev) => {
      const inv = Array.isArray(prev.ecosystem_inventory)
        ? (prev.ecosystem_inventory as DropInventoryItem[]).filter((i) => !removeSet.has(i.id))
        : remainingItems;
      const removed = Array.isArray(prev.ecosystem_removed_item_ids)
        ? [...(prev.ecosystem_removed_item_ids as string[])]
        : [];
      for (const id of removeSet) {
        if (!removed.includes(id)) removed.push(id);
      }
      return {
        ...prev,
        ecosystem_inventory: inv,
        ecosystem_removed_item_ids: removed,
      };
    });

    await runOptionalTableQuery("cxrner_drop_inventory", () =>
      db
        .from("cxrner_drop_inventory")
        .delete()
        .in("id", Array.from(removeSet))
        .eq("user_id", userId)
    );
  } else {
    const store = loadLocalStore();
    store.inventory[userId] = remainingItems;
    saveLocalStore(store);
  }

  const wallet = await awardCxp({
    userId,
    amount: refundedCxp,
    reason: `Массовое распыление дубликатов (${toSalvage.length} шт.)`,
    sourceEventType: "drop_salvage_duplicates",
    sourceEventId: `salvage_dup_${userId}_${Date.now()}`,
  });

  return {
    ok: true,
    salvagedCount: toSalvage.length,
    refundedCxp,
    newBalance: wallet.newBalance,
    items: remainingItems,
  };
}
