// Real binary header inspectors for CXRNER MUSIC 4.0 (isomorphic browser + Node.js)
// Never mutates or re-encodes original files.

function readU16BE(view: Uint8Array, off: number) {
  return ((view[off] << 8) | view[off + 1]) >>> 0;
}
function readU32BE(view: Uint8Array, off: number) {
  return (
    (view[off] * 0x1000000 + ((view[off + 1] << 16) | (view[off + 2] << 8) | view[off + 3])) >>> 0
  );
}
function readU16LE(view: Uint8Array, off: number) {
  return (view[off] | (view[off + 1] << 8)) >>> 0;
}
function readU32LE(view: Uint8Array, off: number) {
  return (
    (view[off] | (view[off + 1] << 8) | (view[off + 2] << 16) | (view[off + 3] * 0x1000000)) >>> 0
  );
}
function ascii(view: Uint8Array, start: number, len: number) {
  let s = "";
  for (let i = start; i < start + len && i < view.length; i++) {
    s += String.fromCharCode(view[i]);
  }
  return s;
}

export interface ValidationResult {
  ok: boolean;
  error?: string;
  meta?: Record<string, any>;
}

export function validateCoverBytes(view: Uint8Array, fileSizeBytes: number): ValidationResult {
  const maxBytes = 20 * 1024 * 1024;
  if (fileSizeBytes > maxBytes) {
    return {
      ok: false,
      error: `Размер обложки (${(fileSizeBytes / (1024 * 1024)).toFixed(1)} МБ) превышает лимит 20 МБ.`,
    };
  }
  if (view.length < 4 || view[0] !== 0xff || view[1] !== 0xd8 || view[2] !== 0xff) {
    return { ok: false, error: "Обложка должна быть в оригинальном формате JPG." };
  }

  let offset = 2;
  while (offset + 4 < view.length) {
    if (view[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < view.length && view[offset] === 0xff) offset += 1;
    if (offset >= view.length) break;
    const marker = view[offset];
    offset += 1;
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      continue;
    }
    if (offset + 2 > view.length) break;
    const segLen = readU16BE(view, offset);
    if (segLen < 2 || offset + segLen > view.length) break;

    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && segLen >= 7) {
      const height = readU16BE(view, offset + 3);
      const width = readU16BE(view, offset + 5);
      if (width !== 3000 || height !== 3000) {
        return {
          ok: false,
          meta: { format: "JPG", width, height },
          error: `Разрешение обложки ${width}×${height} px. Требуется ровно 3000×3000 px.`,
        };
      }
      return { ok: true, meta: { format: "JPG", width, height, fileSizeBytes } };
    }
    offset += segLen;
  }

  return { ok: false, error: "Не удалось прочитать разрешение JPG." };
}

export function validateWavBytes(view: Uint8Array, fileSizeBytes: number): ValidationResult {
  const head4 = view.length >= 12 ? ascii(view, 0, 4) : "";
  if (view.length < 44 || (head4 !== "RIFF" && head4 !== "RF64") || ascii(view, 8, 4) !== "WAVE") {
    return { ok: false, error: "Файл не является корректным WAV (RIFF/WAVE)." };
  }

  let offset = 12;
  while (offset + 8 <= view.length) {
    const chunkId = ascii(view, offset, 4);
    const chunkSize = readU32LE(view, offset + 4);
    if (chunkId === "fmt ") {
      if (offset + 24 > view.length) {
        return { ok: false, error: "Повреждён заголовок WAV." };
      }
      const audioFormat = readU16LE(view, offset + 8);
      const channels = readU16LE(view, offset + 10);
      const sampleRate = readU32LE(view, offset + 12);
      const bitsPerSample = readU16LE(view, offset + 22);
      const issues: string[] = [];
      if (audioFormat !== 1 && audioFormat !== 65534) {
        issues.push(`формат PCM (код ${audioFormat})`);
      }
      if (sampleRate !== 44100) issues.push(`частота ${sampleRate} Hz (нужно 44100 Hz)`);
      if (bitsPerSample !== 16) issues.push(`разрядность ${bitsPerSample} bit (нужно 16 bit)`);
      if (channels !== 2) issues.push(`каналы: ${channels} (нужно Stereo)`);

      if (issues.length) {
        return {
          ok: false,
          meta: { format: "WAV", audioFormat, channels, sampleRate, bitsPerSample },
          error: `WAV не соответствует требованиям: ${issues.join(", ")}.`,
        };
      }
      return {
        ok: true,
        meta: { format: "WAV", audioFormat, channels, sampleRate, bitsPerSample, fileSizeBytes },
      };
    }
    const advance = 8 + chunkSize + (chunkSize % 2);
    if (advance < 8) break;
    offset += advance;
  }

  return { ok: false, error: "В WAV-файле не найден блок fmt." };
}

export function validateProofBytes(view: Uint8Array): ValidationResult {
  if (view.length < 24) return { ok: false, error: "Файл пуст или слишком мал." };
  const isPng = view[0] === 0x89 && view[1] === 0x50 && view[2] === 0x4e && view[3] === 0x47;
  const isJpg = view[0] === 0xff && view[1] === 0xd8 && view[2] === 0xff;
  if (!isPng && !isJpg) {
    return { ok: false, error: "Доказательство авторства должно быть в формате PNG или JPG." };
  }
  return { ok: true, meta: { format: isPng ? "PNG" : "JPG" } };
}
