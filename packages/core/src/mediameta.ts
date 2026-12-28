/**
 * Finds the text metadata ComfyUI writes into its results (#85), without decoding any picture:
 * - PNG: `tEXt` / `zTXt` / `iTXt` chunks with the keywords `prompt` and `workflow`;
 * - MP4: `moov/udta/meta` (or `moov/meta`) with `keys` + `ilst` (the core SaveVideo node), or a
 *   JSON object with both in the comment (VideoHelperSuite).
 *
 * The file is untrusted. It is read in small windows through `ByteSource`, so a long video is
 * never loaded into memory; every length is checked against its container, the number of chunks
 * and boxes is capped, and so is the size of a text before and after inflating.
 */
import { Unzlib } from "fflate";

/** Random access to a file: a `Blob` in the browser, a byte array in tests. */
export interface ByteSource {
  size: number;
  /** Bytes from `start` to `end` (exclusive); the caller stays within `size`. */
  read(start: number, end: number): Promise<Uint8Array>;
}

/** The raw JSON texts as found in the file. */
export interface MediaTexts {
  prompt?: string | undefined;
  workflow?: string | undefined;
}

export type MediaResult =
  { ok: true; texts: MediaTexts } | { ok: false; error: "damaged" | "tooLarge" };

export const MEDIA_LIMITS = {
  /** One metadata text; real workflows are 5 KB to 2 MB. */
  textBytes: 8 * 1024 * 1024,
  /** PNG chunks or MP4 boxes looked at. */
  parts: 100_000,
} as const;

const WINDOW = 256 * 1024;

class MediaError extends Error {
  constructor(readonly kind: "damaged" | "tooLarge") {
    super(kind);
  }
}

/** Reads through one cached window, so walking many small chunks does not mean many reads. */
class Reader {
  private start = 0;
  private bytes: Uint8Array = new Uint8Array(0);
  constructor(private readonly source: ByteSource) {}

  get size(): number {
    return this.source.size;
  }

  async take(offset: number, length: number): Promise<Uint8Array> {
    if (offset < 0 || length < 0 || offset + length > this.size) throw new MediaError("damaged");
    if (offset < this.start || offset + length > this.start + this.bytes.length) {
      const end = Math.min(this.size, offset + Math.max(length, WINDOW));
      this.bytes = await this.source.read(offset, end);
      this.start = offset;
      if (this.bytes.length < length) throw new MediaError("damaged");
    }
    return this.bytes.subarray(offset - this.start, offset - this.start + length);
  }
}

const u32 = (b: Uint8Array, at: number): number =>
  new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(at);
const latin1 = (b: Uint8Array): string => new TextDecoder("latin1").decode(b);
const utf8 = (b: Uint8Array): string => new TextDecoder("utf-8").decode(b);

/** zlib data → bytes; stops as soon as the output passes the limit (a "zip bomb"). */
function inflate(data: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  let total = 0;
  const stream = new Unzlib((part) => {
    total += part.length;
    if (total > MEDIA_LIMITS.textBytes) throw new MediaError("tooLarge");
    parts.push(part);
  });
  try {
    // Small input steps, so the limit is checked before much more has been unpacked.
    for (let i = 0; i < data.length; i += 4096) {
      stream.push(data.subarray(i, i + 4096), i + 4096 >= data.length);
    }
  } catch (err) {
    throw err instanceof MediaError ? err : new MediaError("damaged");
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** One PNG text chunk → keyword and text; null when it is not laid out as the format says. */
function pngText(type: string, data: Uint8Array): [string, string] | null {
  const zero = data.indexOf(0);
  if (zero < 1) return null;
  const keyword = latin1(data.subarray(0, zero));
  if (keyword !== "prompt" && keyword !== "workflow") return null;
  if (type === "tEXt") return [keyword, latin1(data.subarray(zero + 1))];
  if (type === "zTXt") return [keyword, latin1(inflate(data.subarray(zero + 2)))];
  // iTXt: compression flag, method, language tag \0, translated keyword \0, text.
  const compressed = data[zero + 1] === 1;
  const language = data.indexOf(0, zero + 3);
  const translated = language < 0 ? -1 : data.indexOf(0, language + 1);
  if (translated < 0) return null;
  const text = data.subarray(translated + 1);
  return [keyword, utf8(compressed ? inflate(text) : text)];
}

async function readPng(reader: Reader): Promise<MediaTexts> {
  const texts: MediaTexts = {};
  let offset = PNG_SIGNATURE.length;
  for (let i = 0; offset < reader.size; i++) {
    if (i >= MEDIA_LIMITS.parts) throw new MediaError("tooLarge");
    const head = await reader.take(offset, 8);
    const length = u32(head, 0);
    const type = latin1(head.subarray(4, 8));
    if (type === "IEND") break;
    if (type === "tEXt" || type === "zTXt" || type === "iTXt") {
      if (length > MEDIA_LIMITS.textBytes) throw new MediaError("tooLarge");
      const entry = pngText(type, await reader.take(offset + 8, length));
      if (entry) texts[entry[0] as keyof MediaTexts] ??= entry[1];
    }
    // ComfyUI writes its texts before the pixels: no need to walk through those as well.
    if (type === "IDAT" && (texts.prompt ?? texts.workflow) !== undefined) break;
    offset += 12 + length; // length, type, data, CRC
  }
  return texts;
}

interface Box {
  type: string;
  start: number;
  end: number;
}

/** The boxes directly inside a range of an MP4 file. */
async function boxes(
  reader: Reader,
  from: number,
  to: number,
  budget: { left: number },
): Promise<Box[]> {
  const out: Box[] = [];
  let offset = from;
  while (offset + 8 <= to) {
    if (budget.left-- <= 0) throw new MediaError("tooLarge");
    const head = await reader.take(offset, 8);
    let size = u32(head, 0);
    const type = latin1(head.subarray(4, 8));
    let header = 8;
    if (size === 1) {
      const long = await reader.take(offset + 8, 8);
      size = u32(long, 0) * 2 ** 32 + u32(long, 4);
      header = 16;
    } else if (size === 0) size = to - offset; // up to the end
    if (size < header || offset + size > to) throw new MediaError("damaged");
    out.push({ type, start: offset + header, end: offset + size });
    offset += size;
  }
  return out;
}

/** VideoHelperSuite: `{"prompt": …, "workflow": …}`, each a JSON text or the object itself. */
function fromComment(text: string): MediaTexts {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return {};
  }
  if (!value || typeof value !== "object") return {};
  const out: MediaTexts = {};
  for (const key of ["prompt", "workflow"] as const) {
    const v = (value as Record<string, unknown>)[key];
    if (typeof v === "string") out[key] = v;
    else if (v && typeof v === "object") out[key] = JSON.stringify(v);
  }
  return out;
}

async function readMp4(reader: Reader): Promise<MediaTexts> {
  const budget = { left: MEDIA_LIMITS.parts as number };
  const texts: MediaTexts = {};
  const inside = (box: Box, skip = 0) => boxes(reader, box.start + skip, box.end, budget);

  const metas: Box[] = [];
  for (const moov of (await boxes(reader, 0, reader.size, budget)).filter(
    (b) => b.type === "moov",
  )) {
    for (const box of await inside(moov)) {
      if (box.type === "meta") metas.push(box);
      // `udta` may end with four zero bytes; too short for a box, so the walk just stops.
      if (box.type === "udta") {
        metas.push(...(await inside(box)).filter((b) => b.type === "meta"));
      }
    }
  }

  for (const meta of metas) {
    // MP4 puts version and flags before the children, QuickTime does not.
    if (meta.end - meta.start < 8) continue;
    const quickTime = latin1((await reader.take(meta.start, 8)).subarray(4, 8)) === "hdlr";
    const children = await inside(meta, quickTime ? 0 : 4);
    const keysBox = children.find((b) => b.type === "keys");
    const ilst = children.find((b) => b.type === "ilst");
    if (!ilst) continue;

    // `keys`: version/flags, count, then boxes named by namespace holding the key name.
    const names: string[] = [];
    if (keysBox) {
      for (const key of await inside(keysBox, 8)) {
        const length = key.end - key.start;
        names.push(length > 256 ? "" : latin1(await reader.take(key.start, length)));
      }
    }
    for (const item of await inside(ilst)) {
      // The item's type is a 1-based index into `keys`, or a classic name such as `©cmt`.
      const code = u32(await reader.take(item.start - 4, 4), 0);
      const name = item.type === "\u00a9cmt" ? "comment" : names[code - 1];
      if (name !== "prompt" && name !== "workflow" && name !== "comment") continue;
      const data = (await inside(item)).find((b) => b.type === "data");
      if (!data) continue;
      const length = data.end - data.start - 8; // type and locale
      if (length < 0) throw new MediaError("damaged");
      if (length > MEDIA_LIMITS.textBytes) throw new MediaError("tooLarge");
      const text = utf8(await reader.take(data.start + 8, length));
      const found = name === "comment" ? fromComment(text) : { [name]: text };
      texts.prompt ??= found.prompt;
      texts.workflow ??= found.workflow;
    }
  }
  return texts;
}

/** The ComfyUI texts of a PNG or MP4, chosen by content, not by file name. */
export async function readMediaTexts(source: ByteSource): Promise<MediaResult> {
  const reader = new Reader(source);
  try {
    const head = await reader.take(0, 12);
    let texts: MediaTexts;
    if (PNG_SIGNATURE.every((byte, i) => head[i] === byte)) texts = await readPng(reader);
    else if (latin1(head.subarray(4, 8)) === "ftyp") texts = await readMp4(reader);
    else return { ok: false, error: "damaged" };
    return { ok: true, texts };
  } catch (err) {
    if (err instanceof MediaError) return { ok: false, error: err.kind };
    throw err;
  }
}
