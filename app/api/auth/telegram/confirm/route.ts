import { NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/supabaseServer";
import { verifyTelegramLoginToken } from "@/lib/telegramAuthToken";
import { sanitizeUsername, upsertUserProfile } from "@/lib/ecosystemDb";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const token = String(body.token || "").trim();
    const telegramId = String(body.telegram_id || "").trim();
    const username = String(body.username || "").trim().replace(/^@/, "");
    const firstName = String(body.first_name || "").trim();
    const photoUrl = String(body.photo_url || "").trim();

    if (!token || !verifyTelegramLoginToken(token)) {
      return NextResponse.json(
        { ok: false, error: "Ссылка входа устарела или недействительна. Запросите новую на сайте." },
        { status: 400 }
      );
    }

    if (!telegramId) {
      return NextResponse.json(
        { ok: false, error: "telegram_id обязателен" },
        { status: 400 }
      );
    }

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json(
        { ok: false, error: "SUPABASE_SERVICE_ROLE_KEY не настроен на сервере" },
        { status: 500 }
      );
    }

    // 1. Look for existing web user linked to this telegram_id
    let matchedUserId: string | null = null;
    let matchedCabinetProfile: Record<string, any> = {};

    const { data: cabinetUsers } = await admin
      .from("cxrner_cabinet_users")
      .select("user_id, profile, updated_at")
      .order("updated_at", { ascending: false })
      .limit(1000);

    for (const row of cabinetUsers || []) {
      const p = (row.profile as Record<string, any>) || {};
      const cid = (p.cxrner_id as Record<string, any>) || {};
      if (
        String(p.telegram_id || "").trim() === telegramId ||
        String(cid.telegram_id || "").trim() === telegramId
      ) {
        matchedUserId = row.user_id;
        matchedCabinetProfile = p;
        break;
      }
    }

    if (!matchedUserId) {
      const { data: profRow } = await admin
        .from("cxrner_profiles")
        .select("id")
        .eq("telegram_id", telegramId)
        .maybeSingle<{ id: string }>();
      if (profRow?.id) {
        matchedUserId = profRow.id;
      }
    }

    let userEmail = "";
    if (matchedUserId) {
      const { data: authUserRes } = await admin.auth.admin.getUserById(matchedUserId);
      userEmail = authUserRes?.user?.email || matchedCabinetProfile.email || "";
    }

    // 2. If no existing web user, create a real Supabase Auth user for this Telegram artist
    const syntheticEmail = `tg_${telegramId}@telegram.cxrner.local`;
    const displayName = firstName || username || `Artist_${telegramId.slice(-4)}`;

    if (!matchedUserId || !userEmail) {
      userEmail = syntheticEmail;
      const { data: createdUser, error: createErr } = await admin.auth.admin.createUser({
        email: syntheticEmail,
        email_confirm: true,
        user_metadata: {
          telegram_id: telegramId,
          telegram_username: username || undefined,
          artist_name: displayName,
          avatar_url: photoUrl || undefined,
          auth_provider: "telegram",
        },
      });

      if (createdUser?.user?.id) {
        matchedUserId = createdUser.user.id;
      } else if (createErr) {
        const { data: listed } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
        const found = (listed?.users || []).find(
          (u: any) =>
            u.email?.toLowerCase() === syntheticEmail.toLowerCase() ||
            String(u.user_metadata?.telegram_id || "") === telegramId
        );
        if (found) {
          matchedUserId = found.id;
          userEmail = found.email || syntheticEmail;
        }
      }
    }

    if (!matchedUserId || !userEmail) {
      return NextResponse.json(
        { ok: false, error: "Не удалось создать сессию пользователя" },
        { status: 500 }
      );
    }

    // 3. Generate one-time Supabase magiclink hashed_token for instant session verification
    const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
      type: "magiclink",
      email: userEmail,
    });

    const hashedToken = linkData?.properties?.hashed_token;
    if (linkErr || !hashedToken) {
      return NextResponse.json(
        { ok: false, error: linkErr?.message || "Не удалось сгенерировать токен входа" },
        { status: 500 }
      );
    }

    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    const updatedCabinetProfile: Record<string, any> = {
      ...matchedCabinetProfile,
      artist_name: matchedCabinetProfile.artist_name || displayName,
      email: matchedCabinetProfile.email || userEmail,
      telegram_id: telegramId,
      telegram_username: username || matchedCabinetProfile.telegram_username || "",
      telegram_first_name: firstName || matchedCabinetProfile.telegram_first_name || "",
      telegram_linked_at: matchedCabinetProfile.telegram_linked_at || nowIso,
      avatar_url: matchedCabinetProfile.avatar_url || photoUrl || null,
      web_login: {
        token,
        hashed_token: hashedToken,
        email: userEmail,
        expires_at: expiresAt,
      },
    };

    await admin.from("cxrner_cabinet_users").upsert(
      {
        user_id: matchedUserId,
        profile: updatedCabinetProfile,
        updated_at: nowIso,
      },
      { onConflict: "user_id" }
    );

    const cleanUsername =
      sanitizeUsername(username || displayName) || `tg_${telegramId.slice(-6)}`;
    await upsertUserProfile({
      userId: matchedUserId,
      userEmail,
      username: matchedCabinetProfile?.cxrner_id?.username || cleanUsername,
      displayName: matchedCabinetProfile?.cxrner_id?.display_name || displayName,
      avatarUrl: matchedCabinetProfile.avatar_url || photoUrl || null,
      telegramId,
      telegramUsername: username || undefined,
      telegramLinked: true,
    }).catch(() => {});

    return NextResponse.json({
      ok: true,
      user_id: matchedUserId,
      artist_name: updatedCabinetProfile.artist_name,
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Internal server error" },
      { status: 500 }
    );
  }
}
