import { readFileSync } from "node:fs";
import { zlibSync } from "fflate";
import { describe, expect, it } from "vitest";
import { isComfyFileName, readComfyFile } from "./comfy";
import { MEDIA_LIMITS, type ByteSource } from "./mediameta";
import { metaSchema } from "./meta";

const enc = new TextEncoder();
const join = (...parts: Uint8Array[]): Uint8Array => new Uint8Array(parts.flatMap((p) => [...p]));
const num = (n: number): Uint8Array => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n);
  return b;
};
const source = (bytes: Uint8Array): ByteSource => ({
  size: bytes.length,
  read: (start, end) => Promise.resolve(bytes.slice(start, end)),
});

const SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const chunk = (type: string, data: Uint8Array) =>
  join(num(data.length), enc.encode(type), data, num(0));
const text = (key: string, value: string) => chunk("tEXt", enc.encode(`${key}\0${value}`));
const png = (...chunks: Uint8Array[]) =>
  join(SIGNATURE, chunk("IHDR", new Uint8Array(13)), ...chunks, chunk("IEND", new Uint8Array()));
const box = (type: string, ...data: Uint8Array[]) => {
  const body = join(...data);
  return join(
    num(body.length + 8),
    Uint8Array.from(type, (c) => c.charCodeAt(0)),
    body,
  );
};

const read = (bytes: Uint8Array, name = "dir/ComfyUI_00001_.png") =>
  readComfyFile(name, source(bytes));
const readGraph = async (graph: unknown) => {
  const result = await read(png(text("prompt", JSON.stringify(graph))));
  if (!result.ok) throw new Error(result.error);
  return result.file;
};

/** The default ComfyUI graph with two LoRAs, one of them switched off by its strength. */
const basic = {
  "3": {
    class_type: "KSampler",
    inputs: {
      seed: 42,
      steps: 20,
      cfg: 7.5,
      sampler_name: "euler",
      scheduler: "normal",
      denoise: 1,
      model: ["11", 0],
      positive: ["6", 0],
      negative: ["7", 0],
      latent_image: ["5", 0],
    },
  },
  "4": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "sd\\base.safetensors" } },
  "5": { class_type: "EmptyLatentImage", inputs: { width: 512, height: 768, batch_size: 1 } },
  "6": { class_type: "CLIPTextEncode", inputs: { text: "a red fox", clip: ["4", 1] } },
  "7": { class_type: "CLIPTextEncode", inputs: { text: "blurry", clip: ["4", 1] } },
  "8": { class_type: "VAEDecode", inputs: { samples: ["3", 0], vae: ["4", 2] } },
  "9": { class_type: "SaveImage", inputs: { filename_prefix: "x", images: ["8", 0] } },
  "10": {
    class_type: "LoraLoaderModelOnly",
    inputs: { lora_name: "fur.safetensors", strength_model: 0.8, model: ["4", 0] },
  },
  "11": {
    class_type: "LoraLoaderModelOnly",
    inputs: { lora_name: "off.safetensors", strength_model: 0, model: ["10", 0] },
  },
};

describe("readComfyFile", () => {
  it("reads a real MiniMax H3 render", async () => {
    const bytes = new Uint8Array(
      readFileSync(new URL("../../../e2e/fixtures/comfy-h3.mp4", import.meta.url)),
    );
    const result = await read(bytes, "comfy-h3.mp4");
    if (!result.ok) throw new Error(result.error);
    expect(result.file.title).toBe("comfy-h3");
    expect(result.file.body).toMatch(/^integrated_multimodal_description: \[Shot 1\]/);
    expect(result.file.meta).toMatchObject({
      Checkpoint: "minimax_h3_fl2va_pruned_int8_convrot.safetensors",
      LoRA: "minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors (1)",
      VAE: "minimax_h3_video_vae_fp16.safetensors\nminimax_h3_audio_vae_fp32.safetensors",
      "Text encoder": "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
      Seed: "20261023",
      Steps: "8",
      Sampler: "euler",
      Scheduler: "simple",
    });
    expect(result.file.meta.Workflow).toContain("MiniMaxH3ImageToVideo");
    expect(metaSchema.safeParse(result.file.meta).success).toBe(true);
  });

  it("reads the standard text-to-image graph", async () => {
    const file = await readGraph(basic);
    expect(file.title).toBe("ComfyUI_00001_");
    expect(file.body).toBe("a red fox");
    expect(file.meta).toMatchObject({
      "Negative prompt": "blurry",
      Checkpoint: "base.safetensors",
      LoRA: "fur.safetensors (0.8)",
      Seed: "42",
      Steps: "20",
      CFG: "7.5",
      Sampler: "euler",
      Size: "512×768",
    });
  });

  it("reads compressed and international text chunks, non-Latin text included", async () => {
    const graph = JSON.stringify({
      ...basic,
      "6": { class_type: "CLIPTextEncode", inputs: { text: "Лиса, Größe" } },
    });
    const itxt = chunk(
      "iTXt",
      join(enc.encode("prompt\0"), new Uint8Array([1, 0, 0, 0]), zlibSync(enc.encode(graph))),
    );
    const result = await read(png(itxt));
    expect(result.ok && result.file.body).toBe("Лиса, Größe");
  });

  it("keeps every digit of a 64-bit seed and leaves the prompt text alone", async () => {
    const raw = JSON.stringify({
      ...basic,
      "6": { class_type: "CLIPTextEncode", inputs: { text: 'say "seed": 12345678901234567890' } },
    }).replace('"seed":42', '"seed": 18446744073709551615');
    const result = await read(png(text("prompt", raw)));
    if (!result.ok) throw new Error(result.error);
    expect(result.file.meta.Seed).toBe("18446744073709551615");
    expect(result.file.body).toBe('say "seed": 12345678901234567890');
  });

  it("follows switches, primitive nodes and a zeroed negative", async () => {
    const file = await readGraph({
      ...basic,
      "7": { class_type: "ConditioningZeroOut", inputs: { conditioning: ["6", 0] } },
      "6": { class_type: "CLIPTextEncode", inputs: { text: ["20", 0] } },
      "20": { class_type: "PrimitiveStringMultiline", inputs: { value: "from a primitive" } },
      "11": {
        class_type: "ComfySwitchNode",
        inputs: { switch: false, on_false: ["4", 0], on_true: ["10", 0] },
      },
    });
    expect(file.body).toBe("from a primitive");
    expect(file.meta["Negative prompt"]).toBeUndefined();
    expect(file.meta.LoRA).toBeUndefined();
  });

  it("keeps positive and negative apart behind a ControlNet node", async () => {
    const file = await readGraph({
      ...basic,
      "3": {
        class_type: "KSampler",
        inputs: { ...basic["3"].inputs, positive: ["30", 0], negative: ["30", 1] },
      },
      "30": {
        class_type: "ControlNetApplyAdvanced",
        inputs: { positive: ["6", 0], negative: ["7", 0] },
      },
    });
    expect(file.body).toBe("a red fox");
    expect(file.meta["Negative prompt"]).toBe("blurry");
  });

  it("lists the nodes of a graph it does not know", async () => {
    const file = await readGraph({ "1": { class_type: "Mystery", inputs: { level: 3 } } });
    expect(file.body).toBe("");
    expect(file.meta).toEqual({ Workflow: "#1 Mystery: level=3" });
  });

  it("falls back to the editor's workflow when there is no prompt graph", async () => {
    const workflow = {
      nodes: [
        {
          id: 1,
          type: "CLIPTextEncode",
          widgets_values: ["editor text"],
          inputs: [{ name: "clip", link: null }],
        },
        {
          id: 2,
          type: "KSampler",
          widgets_values: [7, "fixed", 12, 1, "euler", "beta", 1],
          inputs: [{ name: "positive", link: 5 }],
        },
        { id: 3, type: "MarkdownNote", widgets_values: ["not a prompt"] },
      ],
      links: [[5, 1, 0, 2, 1, "CONDITIONING"]],
    };
    const result = await read(png(text("workflow", JSON.stringify(workflow))));
    if (!result.ok) throw new Error(result.error);
    expect(result.file.body).toBe("editor text");
    expect(result.file.meta).toMatchObject({ Seed: "7", Steps: "12", Scheduler: "beta" });
  });

  it("reads the comment VideoHelperSuite writes", async () => {
    const comment = JSON.stringify({ prompt: JSON.stringify(basic), workflow: {} });
    const mp4 = join(
      box("ftyp", enc.encode("isom0000")),
      box(
        "moov",
        box(
          "udta",
          box(
            "meta",
            num(0),
            box("ilst", box("\u00a9cmt", box("data", num(1), num(0), enc.encode(comment)))),
          ),
        ),
      ),
    );
    const result = await read(mp4, "clip.mp4");
    expect(result.ok && result.file.body).toBe("a red fox");
  });

  it("accepts NaN and removes control characters", async () => {
    const raw = JSON.stringify({
      ...basic,
      "6": { class_type: "CLIPTextEncode", inputs: { text: "a\u0000b", is_changed: ["x"] } },
    }).replace('["x"]', "[NaN]");
    const result = await read(png(text("prompt", raw)));
    expect(result.ok && result.file.body).toBe("ab");
  });
});

describe("files that cannot be imported", () => {
  it("tells a plain picture from a damaged file", async () => {
    expect(await read(png())).toEqual({ ok: false, error: "none" });
    expect(await read(new Uint8Array([1]))).toEqual({ ok: false, error: "damaged" });
    expect(await read(enc.encode("<html>not a picture</html>"))).toEqual({
      ok: false,
      error: "damaged",
    });
    expect(await read(png(text("prompt", '{"1": ')))).toEqual({ ok: false, error: "damaged" });
    expect(await read(png(text("prompt", "[1, 2]")))).toEqual({ ok: false, error: "damaged" });
  });

  it("refuses lengths that point outside the file", async () => {
    const lying = join(SIGNATURE, num(1000), enc.encode("tEXt"), enc.encode("prompt\0{}"));
    expect(await read(lying)).toEqual({ ok: false, error: "damaged" });
    const mp4 = join(box("ftyp", num(0)), num(0xffff), enc.encode("moov"));
    expect(await read(mp4)).toEqual({ ok: false, error: "damaged" });
    const tiny = join(box("ftyp", num(0)), num(2), enc.encode("moov"));
    expect(await read(tiny)).toEqual({ ok: false, error: "damaged" });
  });

  it("stops unpacking a zip bomb and refuses a huge declared text", async () => {
    const bomb = zlibSync(new Uint8Array(MEDIA_LIMITS.textBytes + 1));
    const ztxt = chunk("zTXt", join(enc.encode("prompt\0"), new Uint8Array([0]), bomb));
    expect(await read(png(ztxt))).toEqual({ ok: false, error: "tooLarge" });
    const huge = join(SIGNATURE, num(MEDIA_LIMITS.textBytes + 1), enc.encode("tEXt"));
    expect(await read(huge)).toEqual({ ok: false, error: "tooLarge" });
  });

  it("survives cycles and prototype-like names", async () => {
    const file = await readGraph({
      "1": {
        class_type: "KSampler",
        inputs: { steps: 1, positive: ["2", 0], negative: ["2", 1], seed: ["3", 0] },
      },
      "2": { class_type: "Loop", inputs: { conditioning: ["2", 0], other: ["1", 0] } },
      "3": { class_type: "Primitive", inputs: { value: ["3", 0] } },
      constructor: { class_type: "toString", inputs: { __proto__: null } },
    });
    expect(file.meta.Steps).toBe("1");
    expect(file.meta.Seed).toBeUndefined();
  });

  it("knows its file names", () => {
    expect(isComfyFileName("A.PNG")).toBe(true);
    expect(isComfyFileName("a.mp4")).toBe(true);
    expect(isComfyFileName("a.jpg")).toBe(false);
  });
});
