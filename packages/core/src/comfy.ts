/**
 * Comfy Extractor (#85, feature 41): a ComfyUI result → prompt fields. The positive prompt becomes
 * the text; the negative prompt, models, LoRAs and sampler settings become meta fields, and so
 * does a readable list of all nodes, which is also what an unknown graph falls back to.
 *
 * ComfyUI stores two graphs. `prompt` is what ran (input names and values, subgraphs flattened)
 * and is preferred. `workflow` is the editor's state; from it only the common nodes can be read,
 * because values are stored there without names.
 */
import { readMediaTexts, type ByteSource } from "./mediameta";
import { META_VALUE_MAX, type Meta } from "./meta";
import type { PromptFile } from "./promptfile";

export const COMFY_FILE_EXTENSIONS = [".png", ".mp4"] as const;

export function isComfyFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return COMFY_FILE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export type ComfyResult =
  | { ok: true; file: PromptFile }
  /** `none`: a fine file without ComfyUI data, e.g. after an editor or a chat app stripped it. */
  | { ok: false; error: "none" | "damaged" | "tooLarge" };

interface Node {
  type: string;
  inputs: Record<string, unknown>;
}
type Graph = Map<string, Node>;
type Link = [id: string, slot: number];

const MAX_NODES = 5000;
const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/**
 * ComfyUI's JSON → value. Seeds go up to 2^64 and would lose digits as numbers, so long ones are
 * quoted first (inside a string the quotes would be escaped, so prompt texts are never touched).
 * Python also writes `NaN`, which JSON does not know.
 */
function parseJson(text: string): unknown {
  const quoted = text.replace(/"((?:noise_)?seed|value)"(\s*:\s*)(\d{16,})/g, '"$1"$2"$3"');
  try {
    return JSON.parse(quoted);
  } catch {
    try {
      return JSON.parse(
        quoted.replace(/([:[,]\s*)(?:NaN|-?Infinity)(?=\s*[,\]}])/g, "$1null"),
      ) as unknown;
    } catch {
      return undefined;
    }
  }
}

/** The graph that ran; undefined when the value is something else. */
function apiGraph(value: unknown): Graph | undefined {
  if (!isObject(value)) return undefined;
  const graph: Graph = new Map();
  for (const [id, node] of Object.entries(value)) {
    if (!isObject(node) || typeof node.class_type !== "string") continue;
    graph.set(id, { type: node.class_type, inputs: isObject(node.inputs) ? node.inputs : {} });
  }
  return graph.size > 0 && graph.size <= MAX_NODES ? graph : undefined;
}

/** Names of the stored values of common nodes, in the editor's order ("" = not needed). */
const WIDGETS: Record<string, string[]> = {
  CLIPTextEncode: ["text"],
  CheckpointLoaderSimple: ["ckpt_name"],
  UNETLoader: ["unet_name"],
  CLIPLoader: ["clip_name"],
  VAELoader: ["vae_name"],
  LoraLoader: ["lora_name", "strength_model"],
  LoraLoaderModelOnly: ["lora_name", "strength_model"],
  KSampler: ["seed", "", "steps", "cfg", "sampler_name", "scheduler", "denoise"],
  EmptyLatentImage: ["width", "height"],
  RandomNoise: ["noise_seed"],
  KSamplerSelect: ["sampler_name"],
  BasicScheduler: ["scheduler", "steps", "denoise"],
};

/** The editor's graph, as far as its nodes are known; bypassed and muted nodes are left out. */
function editorGraph(value: unknown): Graph | undefined {
  if (!isObject(value) || !Array.isArray(value.nodes)) return undefined;
  const links = new Map<unknown, Link>();
  for (const link of Array.isArray(value.links) ? (value.links as unknown[]) : []) {
    if (Array.isArray(link)) links.set(link[0], [String(link[1]), Number(link[2])]);
  }
  const graph: Graph = new Map();
  for (const node of (value.nodes as unknown[]).slice(0, MAX_NODES)) {
    if (!isObject(node) || typeof node.type !== "string") continue;
    if (node.mode === 2 || node.mode === 4 || /Note$/.test(node.type)) continue;
    const inputs: Record<string, unknown> = {};
    const values = Array.isArray(node.widgets_values) ? (node.widgets_values as unknown[]) : [];
    WIDGETS[node.type]?.forEach((name, i) => {
      if (name) inputs[name] = values[i];
    });
    for (const input of Array.isArray(node.inputs) ? (node.inputs as unknown[]) : []) {
      if (!isObject(input) || typeof input.name !== "string") continue;
      const link = links.get(input.link);
      if (link) inputs[input.name] = link;
    }
    graph.set(String(node.id), { type: node.type, inputs });
  }
  return graph.size > 0 ? graph : undefined;
}

function asLink(value: unknown): Link | null {
  return Array.isArray(value) &&
    value.length === 2 &&
    (typeof value[0] === "string" || typeof value[0] === "number") &&
    typeof value[1] === "number"
    ? [String(value[0]), value[1]]
    : null;
}

/** Questions about one graph. All walks keep a visited set: a hostile graph may have cycles. */
class ComfyGraph {
  constructor(readonly nodes: Graph) {}

  /** A plain value of an input, through "primitive" nodes that only hold it. */
  value(raw: unknown, depth = 0): string | number | boolean | null {
    if (typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean") return raw;
    const link = asLink(raw);
    const node = link && depth < 20 ? this.nodes.get(link[0]) : undefined;
    if (!node) return null;
    for (const key of ["value", "text", "string", "seed"]) {
      if (key in node.inputs) return this.value(node.inputs[key], depth + 1);
    }
    return null;
  }

  /** Inputs that take effect: a switch passes only its chosen branch on. */
  private links(node: Node): [string, Link][] {
    let entries = Object.entries(node.inputs);
    if ("on_true" in node.inputs || "on_false" in node.inputs) {
      const on = this.value(node.inputs.switch);
      if (on !== null) entries = entries.filter(([k]) => k !== (on ? "on_false" : "on_true"));
    }
    return entries.flatMap(([key, raw]) => {
      const link = asLink(raw);
      return link && this.nodes.has(link[0]) ? [[key, link] as [string, Link]] : [];
    });
  }

  /** Every node upstream of the given ones, nearest first, following only accepted inputs. */
  upstream(from: string[], follow: (input: string) => boolean = () => true): string[] {
    const seen = new Set(from);
    for (const id of seen) {
      const node = this.nodes.get(id);
      if (!node) continue;
      for (const [key, link] of this.links(node)) if (follow(key)) seen.add(link[0]);
    }
    return [...seen];
  }

  /** Nodes that contributed to a saved result; all of them when nothing is saved. */
  used(): string[] {
    const read = new Set<string>();
    for (const node of this.nodes.values()) {
      for (const raw of Object.values(node.inputs)) {
        const link = asLink(raw);
        if (link) read.add(link[0]);
      }
    }
    const outputs = [...this.nodes].filter(
      ([id, node]) => !read.has(id) && /save|preview|combine/i.test(node.type),
    );
    return this.upstream(outputs.length > 0 ? outputs.map(([id]) => id) : [...this.nodes.keys()]);
  }

  /** Prompt texts that reach a conditioning input, in graph order, without repeats. */
  texts(start: unknown, polarity: "positive" | "negative"): string[] {
    const first = asLink(start);
    if (!first) return [];
    const out = new Set<string>();
    const seen = new Set<string>();
    const queue: Link[] = [first];
    const keys =
      polarity === "negative"
        ? ["negative_prompt", "text", "prompt", "text_g", "text_l", "clip_l", "t5xxl"]
        : ["text", "prompt", "positive_prompt", "text_g", "text_l", "clip_l", "t5xxl"];
    for (const [id, slot] of queue) {
      const node = this.nodes.get(id);
      if (!node || seen.has(`${id}:${String(slot)}`)) continue;
      seen.add(`${id}:${String(slot)}`);
      if (/ZeroOut/i.test(node.type)) continue; // an "empty" negative made from the positive
      const own = keys
        .map((key) => (key in node.inputs ? this.value(node.inputs[key]) : null))
        .filter((v): v is string => typeof v === "string" && v.trim() !== "");
      if (own.length > 0) {
        if (polarity === "negative" && "negative_prompt" in node.inputs) out.add(own[0] ?? "");
        else for (const text of own) out.add(text.trim());
        continue;
      }
      // Nodes such as ControlNetApply pass both through: output 0 positive, output 1 negative.
      const both = "positive" in node.inputs && "negative" in node.inputs;
      for (const [key, link] of this.links(node)) {
        if (/^(model|clip|vae|.*image|.*latent|samples|control_net|mask|audio)$/.test(key))
          continue;
        if (both && key === (slot === 1 ? "positive" : "negative")) continue;
        queue.push(link);
      }
    }
    return [...out];
  }
}

/** Helper nodes of a sampler: where seed, steps and CFG live with SamplerCustomAdvanced. */
const SAMPLER_PARTS = /^(noise|guider|sampler|sigmas)$/;

const show = (v: string | number | boolean): string =>
  typeof v === "number" && !Number.isInteger(v) ? String(Number(v.toFixed(4))) : String(v);

/** File name of a model without its folder (ComfyUI uses the separators of its own system). */
const modelName = (v: string): string => v.split(/[\\/]/).at(-1) ?? v;

const clip = (text: string): string =>
  text.length <= META_VALUE_MAX ? text : `${text.slice(0, META_VALUE_MAX - 1)}…`;

/** Readable list of all nodes with their own values: `#3 KSampler: steps=8, cfg=1`. */
function describeNodes(graph: ComfyGraph): string {
  return [...graph.nodes]
    .map(([id, node]) => {
      const values = Object.entries(node.inputs).flatMap(([key, raw]) =>
        typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean"
          ? [`${key}=${typeof raw === "string" ? shorten(raw) : show(raw)}`]
          : [],
      );
      return `#${id} ${node.type}${values.length > 0 ? `: ${values.join(", ")}` : ""}`;
    })
    .join("\n");
}

const shorten = (text: string): string => {
  const line = text.slice(0, 200).replace(/\s+/g, " ").trim();
  return text.length > 80 ? `${line.slice(0, 79)}…` : line;
};

function describe(graph: ComfyGraph): { body: string; meta: Meta } {
  const used = graph.used();
  const node = (id: string) => graph.nodes.get(id) ?? { type: "", inputs: {} };
  const isSampler = (id: string) => {
    const { inputs } = node(id);
    return (
      ("positive" in inputs && ("steps" in inputs || "sigmas" in inputs || "seed" in inputs)) ||
      ("guider" in inputs && "sigmas" in inputs)
    );
  };
  const samplers = used.filter(isSampler);
  // Of several passes, the first one: no other sampler feeds it. The rest is in the node list.
  const main =
    samplers.find((id) => !graph.upstream([id]).some((up) => up !== id && isSampler(up))) ??
    samplers[0];

  const setting = (...keys: string[]): string => {
    if (main === undefined) return "";
    for (const id of graph.upstream([main], (input) => SAMPLER_PARTS.test(input))) {
      for (const key of keys) {
        const value = graph.value(node(id).inputs[key]);
        if (value !== null && value !== "") return show(value);
      }
    }
    return "";
  };
  /** Distinct values of an input over all used nodes. */
  const all = (...keys: string[]): string[] => [
    ...new Set(
      used.flatMap((id) =>
        keys.flatMap((key) => {
          const value = graph.value(node(id).inputs[key]);
          return value === null || value === "" ? [] : [show(value)];
        }),
      ),
    ),
  ];

  const texts = (polarity: "positive" | "negative"): string => {
    if (main === undefined) return "";
    const found = graph
      .upstream([main], (input) => SAMPLER_PARTS.test(input))
      .flatMap((id) => {
        const { inputs } = node(id);
        const start =
          polarity === "negative" ? inputs.negative : (inputs.positive ?? inputs.conditioning);
        return graph.texts(start, polarity);
      });
    return [...new Set(found)].join("\n\n");
  };
  const negative = texts("negative");
  let body = texts("positive");
  if (!body) {
    // No sampler we understand: the longest text of a node that looks like a prompt.
    body = used
      .filter((id) => /TextEncode|Prompt|ToVideo|ToImage/i.test(node(id).type))
      .flatMap((id) => ["text", "prompt"].map((key) => graph.value(node(id).inputs[key])))
      .filter((v): v is string => typeof v === "string" && v.trim() !== negative)
      .reduce((a, b) => (b.length > a.length ? b : a), "");
  }

  const loras = used.flatMap((id) => {
    const { inputs } = node(id);
    const found: [unknown, unknown][] = [];
    if ("lora_name" in inputs)
      found.push([inputs.lora_name, inputs.strength_model ?? inputs.strength]);
    // rgthree's Power Lora Loader: `lora_1: { on, lora, strength }`.
    for (const value of Object.values(inputs)) {
      if (isObject(value) && "lora" in value && value.on !== false) {
        found.push([value.lora, value.strength]);
      }
    }
    return found.flatMap(([name, strength]) => {
      const file = graph.value(name);
      const weight = graph.value(strength) ?? 1;
      return typeof file === "string" && file !== "" && file !== "None" && weight !== 0
        ? [`${modelName(file)} (${show(weight)})`]
        : [];
    });
  });

  const sized = used.find(
    (id) => /latent|ToVideo/i.test(node(id).type) && graph.value(node(id).inputs.width) !== null,
  );
  const size = sized
    ? [node(sized).inputs.width, node(sized).inputs.height].map((v) => graph.value(v))
    : [];
  const frames = sized ? graph.value(node(sized).inputs.length) : null;

  const meta: Meta = {};
  const add = (key: string, value: string) => {
    if (value.trim() !== "") meta[key] = clip(value);
  };
  add("Negative prompt", negative);
  add("Checkpoint", all("ckpt_name", "unet_name").map(modelName).join("\n"));
  add("LoRA", [...new Set(loras)].join("\n"));
  add("VAE", all("vae_name").map(modelName).join("\n"));
  add(
    "Text encoder",
    all("clip_name", "clip_name1", "clip_name2", "clip_name3").map(modelName).join("\n"),
  );
  add("Seed", setting("seed", "noise_seed"));
  add("Steps", setting("steps"));
  add("CFG", setting("cfg"));
  add("Sampler", setting("sampler_name"));
  add("Scheduler", setting("scheduler"));
  add("Denoise", setting("denoise"));
  if (size.every((v) => v !== null) && size.length === 2) add("Size", size.map(String).join("×"));
  if (frames !== null) add("Frames", show(frames));
  add("Workflow", describeNodes(graph));
  return { body: body.trim(), meta };
}

/** Control characters that neither the database nor a text field accepts. */
// eslint-disable-next-line no-control-regex -- control characters are exactly what is removed
const clean = (text: string): string => text.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "");

/** A dropped PNG or MP4 → prompt fields for the import preview; nothing is uploaded. */
export async function readComfyFile(name: string, source: ByteSource): Promise<ComfyResult> {
  const media = await readMediaTexts(source);
  if (!media.ok) return media;
  const { prompt, workflow } = media.texts;
  if (prompt === undefined && workflow === undefined) return { ok: false, error: "none" };

  const nodes =
    (prompt === undefined ? undefined : apiGraph(parseJson(prompt))) ??
    (workflow === undefined ? undefined : editorGraph(parseJson(workflow)));
  if (!nodes) return { ok: false, error: "damaged" };

  const { body, meta } = describe(new ComfyGraph(nodes));
  const file = name.split(/[\\/]/).at(-1) ?? name;
  return {
    ok: true,
    file: {
      title: file.replace(/\.[^.]+$/, "").trim() || "ComfyUI",
      body: clean(body.replace(/\r\n?/g, "\n")),
      tags: [],
      variables: [],
      sections: null,
      meta: Object.fromEntries(Object.entries(meta).map(([k, v]) => [k, clean(v)])),
    },
  };
}
