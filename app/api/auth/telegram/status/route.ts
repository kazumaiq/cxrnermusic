import { NextResponse } from "next/server";
import { getSupabaseAdminClient, getSupabaseServerClient } from "@/lib/supabaseServer";
import { verifyTelegramLoginToken } from "@/lib/telegramAuthToken";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const token = String(url.searchParams.get("token") || "").trim();

    if (!token || !verifyTelegramLoginToken(token)) {
      return NextResponse.json(
        { ok: false, expired: true, error: "Токен входа истёк" },
        { status: 400 }
      );
    }

    const admin = getSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json(
        { ok: false, error: "Server configuration missing" },
        { status: 500 }
      );
    }

    const { data: users } = await admin
      .from("cxrner_cabinet_users")
      .select("user_id, profile")
      .order("updated_at", { ascending: false })
      .limit(500);

    const matchedRow = (users || []).find((u: any) => {
      const wl = (u.profile as any)?.web_login;
      return (
        wl &&
        wl.token === token &&
        wl.hashed_token &&
        new Date(wl.expires_at || 0).getTime() > Date.now()
      );
    });

    if (!matchedRow) {
      return NextResponse.json(
        { ok: true, authenticated: false },
        { headers: { "Cache-Control": "no-store, max-age=0" } }
      );
    }

    const profile = (matchedRow.profile as Record<string, any>) || {};
    const hashedToken = String(profile.web_login.hashed_token);

    // Clear one-time token immediately
    const cleanedProfile = { ...profile };
    delete cleanedProfile.web_login;

    await admin
      .from("cxrner_cabinet_users")
      .update({
        profile: cleanedProfile,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", matchedRow.user_id);

    // Exchange hashed_token for real Supabase session cookies
    const supabase = await getSupabaseServerClient();
    const { error: verifyErr } = await supabase.auth.verifyOtp({
      token_hash: hashedToken,
      type: "magiclink",
    });

    if (verifyErr) {
      return NextResponse.json(
        { ok: false, error: verifyErr.message },
        { status: 401 }
      );
    }

    return NextResponse.json(
      { ok: true, authenticated: true },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Ошибка проверки статуса входа" },
      { status: 500 }
    );
  }
}
