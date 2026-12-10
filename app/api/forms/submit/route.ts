import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { createClient } from "@supabase/supabase-js";
import { getSupabaseServerClient } from "../../../../lib/supabaseServer";

type Body = {
  artist_name: string;
  track_name: string;
  genre: string;
  release_type: string;
  release_date: string | null;
  cover_link?: string | null;
  audio_link: string | null;
  files_link?: string | null;
  links: string | null;
  promo_text: string | null;
  subtitle?: string | null;
  has_words?: boolean | null;
  artist_full_name?: string | null;
  version?: string | null;
  yandex_card_link?: string | null;
  has_explicit?: boolean | null;
  comment?: string | null;
  contact_telegram?: string | null;
  release_version?: string | null;
  release_code?: string | null;
  type?: string | null;
  transfer_method?: string | null;
  cloud_url?: string | null;
  meta_lang?: string | null;
  publisher?: string | null;
  copyright_c?: string | null;
  copyright_p?: string | null;
  tracks?: any[];
  artists?: any[];
  contributors?: any[];
  ai_usage?: Record<string, any> | null;
  materials?: Record<string, any> | null;
  rights?: Record<string, any> | null;
  files_manifest?: any[];
  edit_form_id?: string | null;
};

export async function POST(request: Request) {
  try {
    let supabase;
    try {
      supabase = await getSupabaseServerClient();
    } catch {
      return NextResponse.json(
        {
          ok: false,
          error: "База данных Supabase не настроена на сервере. Укажите SUPABASE_URL и SUPABASE_ANON_KEY.",
        },
        { status: 503 },
      );
    }

    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json(
        {
          ok: false,
          error: "Для отправки релиза необходимо войти в личный кабинет.",
          needsAuth: true,
        },
        { status: 401 },
      );
    }

    const body = (await request.json()) as Body;

    // Strict validation
    if (!body.artist_name?.trim()) {
      return NextResponse.json({ ok: false, error: "Укажите имя артиста." }, { status: 400 });
    }
    if (!body.track_name?.trim()) {
      return NextResponse.json({ ok: false, error: "Укажите название релиза/трека." }, { status: 400 });
    }
    if (!body.genre?.trim()) {
      return NextResponse.json({ ok: false, error: "Выберите жанр." }, { status: 400 });
    }

    const releaseType = body.release_type === "album" || body.type === "Album" ? "Album" : body.release_type === "ep" || body.type === "EP" ? "EP" : "Single";
    const filesLink = body.cloud_url?.trim() || body.files_link?.trim() || body.audio_link?.trim() || "";
    const releaseCode = body.release_code || `#CM-${String(Date.now()).slice(-4)}`;

    const formPayload = {
      release_version: "4.0",
      release_code: releaseCode,
      transfer_method: body.transfer_method === "cloud" ? "cloud" : "telegram",
      cloud_url: body.cloud_url?.trim() || filesLink || "",
      type: releaseType,
      name: body.track_name.trim(),
      subname: body.subtitle?.trim() || "",
      meta_lang: body.meta_lang?.trim() || "Русский",
      publisher: body.publisher?.trim() || "Team i8 Music",
      copyright_c: body.copyright_c?.trim() || `© ${new Date().getFullYear()} ${body.artist_name.trim()}`,
      copyright_p: body.copyright_p?.trim() || `℗ ${new Date().getFullYear()} ${body.artist_name.trim()}`,
      has_lyrics: body.has_words === false ? "Нет, это инструментал" : "Да",
      nick: body.artist_name.trim(),
      fio: body.artist_full_name?.trim() || body.artist_name.trim(),
      date: body.release_date || "",
      version: body.version?.trim() || "Original",
      link: filesLink || ".",
      yandex: body.yandex_card_link?.trim() || ".",
      mat: body.has_explicit ? "Да" : "Нет",
      promo: body.promo_text?.trim() || ".",
      comment: body.comment?.trim() || ".",
      tracklist: Array.isArray(body.tracks) && body.tracks.length
        ? body.tracks.map((t: any, i: number) => `${i + 1}. ${t.title} — ${t.version || "Original"}`).join("\n")
        : ".",
      tg: body.contact_telegram?.trim() || "",
      artist_name: body.artist_name.trim(),
      track_name: body.track_name.trim(),
      genre: body.genre.trim(),
      release_type: body.release_type || releaseType.toLowerCase(),
      release_date: body.release_date,
      cover_link: body.cover_link?.trim() || null,
      audio_link: filesLink || null,
      files_link: filesLink || null,
      links: body.links?.trim() || null,
      promo_text: body.promo_text?.trim() || null,
      subtitle: body.subtitle?.trim() || null,
      has_words: body.has_words ?? null,
      artist_full_name: body.artist_full_name?.trim() || null,
      yandex_card_link: body.yandex_card_link?.trim() || null,
      has_explicit: body.has_explicit ?? null,
      contact_telegram: body.contact_telegram?.trim() || null,
      tracks: Array.isArray(body.tracks) ? body.tracks : [],
      artists: Array.isArray(body.artists) ? body.artists : [{ stage_name: body.artist_name.trim(), full_name: body.artist_full_name?.trim() || "", yandex_url: body.yandex_card_link?.trim() || "", is_primary: true }],
      contributors: Array.isArray(body.contributors) ? body.contributors : [],
      ai_usage: body.ai_usage && typeof body.ai_usage === "object" ? body.ai_usage : { processing: false, vocals: false, beatmaking: false, full_generation: false },
      materials: body.materials && typeof body.materials === "object" ? body.materials : {},
      rights: body.rights && typeof body.rights === "object" ? body.rights : { audio_rights: true, cover_rights: true, authorship_confirmed: true, offer_accepted: true },
      files_manifest: Array.isArray(body.files_manifest) ? body.files_manifest : [],
      locked: true,
      source: "web",
    };

    // Unique submission key
    const submissionKey = randomBytes(18).toString("hex");
    const editFormId = typeof body.edit_form_id === "string" ? body.edit_form_id.trim() : "";

    let data: { id: string } | null = null;
    let error: any = null;

    if (editFormId) {
      const { data: existing } = await supabase
        .from("cxrner_forms")
        .select("id, status, telegram_id")
        .eq("id", editFormId)
        .single<{ id: string; status: string; telegram_id: string }>();
      if (!existing || existing.telegram_id !== user.id) {
        return NextResponse.json({ ok: false, error: "Заявка не найдена" }, { status: 404 });
      }
      if (existing.status !== "needs_fix" && existing.status !== "needfix") {
        return NextResponse.json({ ok: false, error: "Заявка заблокирована до решения модератора" }, { status: 409 });
      }
      const upd = await supabase
        .from("cxrner_forms")
        .update({
          username: body.contact_telegram?.trim() || null,
          artist_name: body.artist_name.trim(),
          track_name: body.track_name.trim(),
          genre: body.genre.trim(),
          release_type: body.release_type || releaseType.toLowerCase(),
          status: "pending",
          form_payload: formPayload,
        })
        .eq("id", editFormId)
        .select("id")
        .single<{ id: string }>();
      data = upd.data;
      error = upd.error;
    } else {
      const ins = await supabase
        .from("cxrner_forms")
        .insert({
          telegram_id: user.id,
          username: body.contact_telegram?.trim() || null,
          artist_name: body.artist_name.trim(),
          track_name: body.track_name.trim(),
          genre: body.genre.trim(),
          release_type: body.release_type || releaseType.toLowerCase(),
          submission_key: submissionKey,
          status: "pending",
          source: "web",
          form_payload: formPayload,
        })
        .select("id")
        .single<{ id: string }>();
      data = ins.data;
      error = ins.error;
    }

    if (error || !data) {
      return NextResponse.json(
        { ok: false, error: error?.message || "Не удалось сохранить заявку в базу." },
        { status: 500 },
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const dbUpdater =
      supabaseUrl && serviceRoleKey
        ? createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } })
        : supabase;

    // Notify Telegram bot or direct Telegram API
    const botUrl = (
      process.env.BOT_BACKEND_URL || "https://bot-1787153410-6782-kazumaiq.bothost.tech"
    ).replace(/\/+$/, "");
    const tgToken = process.env.TELEGRAM_BOT_TOKEN || process.env.BOT_TOKEN;
    const tgChat =
      process.env.MODERATION_CHAT_ID ||
      process.env.TELEGRAM_MODERATION_CHAT_ID ||
      process.env.TELEGRAM_CHAT_ID ||
      "-1002117586464";

    let deliveredViaBot = false;
    let savedMsgId: string | number | null = null;
    let isPinned = false;

    if (botUrl) {
      try {
        const botPayload = {
          form_id: data.id,
          artist_name: body.artist_name.trim(),
          track_name: body.track_name.trim(),
          genre: body.genre.trim(),
          release_type: body.release_type,
          source: "web",
        };

        const headers: Record<string, string> = {
          "Content-Type": "application/json",
        };
        if (process.env.BOT_BACKEND_SECRET) {
          headers["x-cxrner-secret"] = process.env.BOT_BACKEND_SECRET;
          headers["authorization"] = `Bearer ${process.env.BOT_BACKEND_SECRET}`;
          headers["x-secret-key"] = process.env.BOT_BACKEND_SECRET;
          headers["x-api-key"] = process.env.BOT_BACKEND_SECRET;
        }

        const botRes = await fetch(`${botUrl}/api/new-release`, {
          method: "POST",
          headers,
          body: JSON.stringify(botPayload),
          signal: AbortSignal.timeout(8000),
        });

        if (botRes.ok) {
          deliveredViaBot = true;
          const botData = await botRes.json().catch(() => ({}));
          if (botData?.moderation_message_id) {
            savedMsgId = botData.moderation_message_id;
            isPinned = Boolean(botData?.moderation_pinned);
            if (!isPinned && tgToken && tgChat) {
              const { pinTelegramChatMessage } = await import("@/lib/telegramSync");
              const pinBackup = await pinTelegramChatMessage(tgToken, tgChat, Number(savedMsgId));
              if (pinBackup.ok) {
                isPinned = true;
              }
            }
            await dbUpdater
              .from("cxrner_forms")
              .update({
                moderation_message_id: String(savedMsgId),
                form_payload: {
                  ...formPayload,
                  moderation_message_id: Number(savedMsgId) || savedMsgId,
                  moderation_pinned: isPinned,
                },
              })
              .eq("id", data.id);
          }
        } else {
          const text = await botRes.text().catch(() => "");
          console.warn(
            `[Forms Submit] Release ${data.id} saved in Supabase, but bot webhook returned ${botRes.status}: ${text || botRes.statusText}`,
          );
        }
      } catch (botErr: any) {
        console.warn(`[Forms Submit] Release ${data.id} saved in Supabase, but bot webhook failed:`, botErr.message);
      }
    }

    // Direct Telegram Bot API Notification Fallback with full inline keyboard, pin & message_id storage
    if (!deliveredViaBot && tgToken && tgChat) {
      try {
        const { sendTelegramNewMessage, sendTelegramDocumentsForRelease } = await import("@/lib/telegramSync");
        const tgRes = await sendTelegramNewMessage({
          formId: data.id,
          telegramId: user.id,
          chatId: tgChat,
          status: "pending",
          artistName: body.artist_name.trim(),
          trackName: body.track_name.trim(),
          genre: body.genre.trim(),
          releaseType: body.release_type || releaseType,
          payload: formPayload,
        });

        if (tgRes.ok && tgRes.messageId) {
          await sendTelegramDocumentsForRelease(tgToken, tgChat, formPayload, Number(tgRes.messageId)).catch(() => {});
          deliveredViaBot = true;
          savedMsgId = tgRes.messageId;
          isPinned = Boolean(tgRes.pinned);
          await dbUpdater
            .from("cxrner_forms")
            .update({
              moderation_message_id: String(tgRes.messageId),
              form_payload: {
                ...formPayload,
                moderation_message_id: Number(tgRes.messageId),
                moderation_pinned: isPinned,
              },
            })
            .eq("id", data.id);
        }
      } catch (tgErr: any) {
        console.error("[Forms Submit] Direct Telegram notification failed:", tgErr.message);
      }
    }

    return NextResponse.json({ ok: true, id: data.id, botNotified: deliveredViaBot, pinned: isPinned });
  } catch (error: any) {
    return NextResponse.json(
      { ok: false, error: error?.message || "Внутренняя ошибка сервера" },
      { status: 500 },
    );
  }
}
