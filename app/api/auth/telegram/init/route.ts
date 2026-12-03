import { NextResponse } from "next/server";
import { createTelegramLoginToken } from "@/lib/telegramAuthToken";

export async function POST() {
  try {
    const token = createTelegramLoginToken();
    const botUsername = (
      process.env.NEXT_PUBLIC_BOT_USERNAME || "moder_cxrner_bot"
    ).replace(/^@/, "");
    const botDeepLink = `https://t.me/${botUsername}?start=${token}`;

    return NextResponse.json(
      {
        ok: true,
        token,
        botUsername,
        botDeepLink,
        expiresInMinutes: 10,
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed to initialize Telegram login" },
      { status: 500 }
    );
  }
}
