import { createClient } from "@supabase/supabase-js";
import { verifyAdminRequest } from "../../../lib/admin";
import { validateCoverBytes, validateProofBytes, validateWavBytes } from "../../../lib/fileValidator";

const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const defaultBucket = process.env.SUPABASE_STORAGE_BUCKET || "covers";
const materialsBucket = process.env.SUPABASE_MATERIALS_BUCKET || defaultBucket;

function safeFolder(input: string) {
  const cleaned = input.replace(/[^a-z0-9-_]/gi, "").trim();
  return cleaned || "uploads";
}

function buildFilePath(folder: string, fileName: string) {
  const ext = fileName.includes(".") ? fileName.split(".").pop() : "bin";
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return `${safeFolder(folder)}/${id}.${ext}`;
}

async function authorizeUploader(request: Request): Promise<{ ok: boolean; userId?: string }> {
  if (await verifyAdminRequest(request)) {
    return { ok: true, userId: "admin" };
  }
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token || !supabaseUrl || !(supabaseServiceKey || supabaseAnonKey)) {
    return { ok: false };
  }
  const authClient = createClient(supabaseUrl, (supabaseServiceKey || supabaseAnonKey) as string, {
    auth: { persistSession: false },
  });
  const { data, error } = await authClient.auth.getUser(token);
  if (error || !data?.user?.id) {
    return { ok: false };
  }
  return { ok: true, userId: data.user.id };
}

export async function POST(request: Request) {
  const auth = await authorizeUploader(request);
  if (!auth.ok) {
    return Response.json({ ok: false, error: "Требуется авторизация" }, { status: 401 });
  }
  if (!supabaseUrl || !supabaseServiceKey) {
    return Response.json({ ok: false, error: "Supabase env не настроены" }, { status: 500 });
  }

  const form = await request.formData();
  const file = form.get("file");
  const folder = typeof form.get("folder") === "string" ? String(form.get("folder")) : "release-materials";
  const kind = typeof form.get("kind") === "string" ? String(form.get("kind")) : "other";

  if (!file || !(file instanceof File)) {
    return Response.json({ ok: false, error: "Файл не найден" }, { status: 400 });
  }

  const rawBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(rawBuffer);

  let validationStatus: "passed" | "rejected" | "warning" = "passed";
  let validationMeta: Record<string, unknown> = {};

  if (kind === "cover") {
    const check = validateCoverBytes(bytes, file.size);
    if (!check.ok) {
      return Response.json({ ok: false, error: check.error || "Обложка не соответствует требованиям" }, { status: 422 });
    }
    validationMeta = (check.meta || {}) as Record<string, unknown>;
  } else if (kind === "wav") {
    const check = validateWavBytes(bytes, file.size);
    if (!check.ok) {
      return Response.json({ ok: false, error: check.error || "WAV не соответствует требованиям" }, { status: 422 });
    }
    validationMeta = (check.meta || {}) as Record<string, unknown>;
  } else if (kind === "proof") {
    const check = validateProofBytes(bytes);
    if (!check.ok) {
      return Response.json({ ok: false, error: check.error || "Допустимы только оригиналы PNG или JPG" }, { status: 422 });
    }
    validationMeta = { ...(check.meta || {}) } as Record<string, unknown>;
  }

  const client = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { persistSession: false },
  });

  const path = buildFilePath(`${folder}/${auth.userId || "artist"}`, file.name || "file.bin");
  let usedBucket = materialsBucket;
  let uploadErr = (
    await client.storage.from(usedBucket).upload(path, rawBuffer, {
      contentType: file.type || "application/octet-stream",
      upsert: false,
    })
  ).error;

  if (uploadErr && usedBucket !== defaultBucket) {
    usedBucket = defaultBucket;
    uploadErr = (
      await client.storage.from(usedBucket).upload(path, rawBuffer, {
        contentType: file.type || "application/octet-stream",
        upsert: false,
      })
    ).error;
  }

  if (uploadErr) {
    return Response.json({ ok: false, error: uploadErr.message }, { status: 500 });
  }

  const { data } = client.storage.from(usedBucket).getPublicUrl(path);
  return Response.json({
    ok: true,
    url: data.publicUrl,
    storage_path: `${usedBucket}/${path}`,
    original_filename: file.name,
    mime_type: file.type || "application/octet-stream",
    file_size: file.size,
    validation_status: validationStatus,
    validation_meta: validationMeta,
  });
}
