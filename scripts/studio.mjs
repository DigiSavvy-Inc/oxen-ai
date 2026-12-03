#!/usr/bin/env node
/**
 * studio: a command-line client for the DS Studio API, written for an AI agent to drive (#97).
 * Node 20 or later, no dependencies. Every run goes through POST /api/generate and the Oxen
 * queue, the same as the web app, and is recorded as an API run of the token.
 *
 *   STUDIO_URL    Studio origin (default https://studio.digisavvy.dev)
 *   STUDIO_TOKEN  a personal API token from Settings → API tokens (dss_…). Never printed.
 *
 * Output is one JSON object per command on stdout (--human for a table). Progress and errors go
 * to stderr. Exit codes: 0 ok, 1 the API refused, 2 bad usage or missing config, 3 a generation
 * failed or was cancelled, 4 the token's daily cap is used up. Full guide: docs/cli.md.
 *
 * The CLI never deletes anything.
 */
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { realpathSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const EXIT = { OK: 0, REFUSED: 1, USAGE: 2, FAILED: 3, CAP: 4 };
export const DEFAULT_URL = "https://studio.digisavvy.dev";
export const MAX_COUNT = 4;
/** A run the estimate prices above this needs --yes. */
export const CONFIRM_ABOVE_USD = 5;
export const NOTE_MAX = 120;
const POLL_MS = 5000;
const DEFAULT_TIMEOUT_SECONDS = 30 * 60;
const LIST_PAGE_SIZE = 48;
const MODES = [
  "text-to-image",
  "image-to-image",
  "text-to-video",
  "reference-to-video",
  "video-to-video",
  "text-to-audio",
];
const TERMINAL = new Set(["succeeded", "failed", "cancelled"]);

const USAGE = `studio: DS Studio from the command line

  studio whoami
  studio models [--mode <mode>] [--search <text>]
  studio model <id>
  studio upload <file>...
  studio generate --model <id> --mode <mode> --prompt <text | @file>
                  [--image <file|key|url>]... [--video ...]... [--audio ...]...
                  [--duration N] [--resolution R] [--aspect A] [--count N]
                  [--audio-on | --audio-off] [--project <id>] [--profile <id>]
                  [--note <text>] [--wait] [--out <dir>] [--timeout <seconds>] [--yes]
  studio estimate <same flags as generate>
  studio status <id>...
  studio wait <id>... [--out <dir>] [--timeout <seconds>]
  studio list [--source web|api] [--since <date>] [--limit N]
  studio last-frame <id> [--out <file>]
  studio tag <id> <tag>...

Env: STUDIO_URL (default ${DEFAULT_URL}), STUDIO_TOKEN (required).
Add --human for a table instead of JSON. Exit: 0 ok, 1 refused, 2 usage, 3 failed, 4 daily cap.
Modes: ${MODES.join(", ")}.
`;

export class CliError extends Error {
  constructor(code, message, status = null) {
    super(message);
    this.code = code;
    /** The HTTP status when Studio refused. */
    this.status = status;
  }
}

const usage = (message) => new CliError(EXIT.USAGE, message);

// ---------------------------------------------------------------------------------------------
// Arguments

const VALUE_FLAGS = new Set([
  "model",
  "mode",
  "prompt",
  "image",
  "video",
  "audio",
  "duration",
  "resolution",
  "aspect",
  "count",
  "project",
  "profile",
  "note",
  "out",
  "search",
  "source",
  "since",
  "limit",
  "timeout",
]);
const REPEATED_FLAGS = new Set(["image", "video", "audio"]);
const BOOLEAN_FLAGS = new Set(["wait", "yes", "human", "audio-on", "audio-off", "help"]);

/** `--flag value`, `--flag=value`, repeated --image/--video/--audio, and positionals. */
export function parseArgs(argv) {
  const flags = { image: [], video: [], audio: [] };
  const positionals = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--") {
      positionals.push(...argv.slice(index + 1));
      break;
    }
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const name = arg.slice(2, eq === -1 ? undefined : eq);
    if (BOOLEAN_FLAGS.has(name)) {
      if (eq !== -1) throw usage(`--${name} takes no value`);
      flags[name] = true;
      continue;
    }
    if (!VALUE_FLAGS.has(name)) throw usage(`Unknown flag --${name}. Run "studio help".`);
    let value;
    if (eq !== -1) value = arg.slice(eq + 1);
    else {
      value = argv[index + 1];
      index += 1;
    }
    if (value === undefined) throw usage(`--${name} needs a value`);
    if (REPEATED_FLAGS.has(name)) flags[name].push(value);
    else if (name in flags) throw usage(`--${name} was given twice`);
    else flags[name] = value;
  }
  return { command: positionals[0], args: positionals.slice(1), flags };
}

// ---------------------------------------------------------------------------------------------
// Config and the API

export function readConfig(env) {
  const token = (env.STUDIO_TOKEN ?? "").trim();
  if (!token) throw usage("Set STUDIO_TOKEN to a Studio API token (dss_…) from Settings → API tokens.");
  const raw = (env.STUDIO_URL ?? "").trim() || DEFAULT_URL;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw usage(`STUDIO_URL is not a URL: ${raw}`);
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    // The token would travel in the clear.
    throw usage("STUDIO_URL must be https (http only for localhost).");
  }
  return { token, origin: url.origin };
}

function makeApi(io, config, profile) {
  async function request(method, path, options = {}) {
    const url = new URL(path, config.origin);
    const headers = { Authorization: `Bearer ${config.token}`, Accept: "application/json" };
    if (profile) headers["X-Studio-Profile"] = profile;
    let body;
    if (options.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(options.json);
    } else if (options.form) {
      body = options.form;
    }
    let res;
    try {
      res = await io.fetch(url, { method, headers, body });
    } catch (err) {
      throw new CliError(EXIT.REFUSED, `Could not reach ${config.origin}: ${err?.message ?? err}`);
    }
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      const said = data && typeof data.error === "string" ? data.error : text.slice(0, 300).trim();
      throw new CliError(
        res.status === 402 ? EXIT.CAP : EXIT.REFUSED,
        `Studio refused (${res.status}): ${said || res.statusText || "no reason given"}`,
        res.status,
      );
    }
    return data ?? {};
  }
  return { request, origin: config.origin };
}

const enc = encodeURIComponent;

// ---------------------------------------------------------------------------------------------
// Media

const TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".heic": "image/heic",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".m4v": "video/x-m4v",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
};

function typeFor(path) {
  return TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";
}

function extFromType(contentType) {
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  const found = Object.entries(TYPES).find(([, value]) => value === type);
  return found ? found[0].slice(1) : null;
}

function extFromPath(path) {
  const ext = extname(path ?? "").slice(1).toLowerCase();
  return /^[a-z0-9]{2,5}$/.test(ext) ? ext : null;
}

async function uploadFile(api, io, path) {
  io.stderr(`uploading ${path}\n`);
  const bytes = await io.readFile(path);
  const form = new FormData();
  form.append("file", new Blob([bytes], { type: typeFor(path) }), basename(path));
  const data = await api.request("POST", "/api/upload", { form });
  return { file: path, key: data.key ?? null, url: data.url ?? null, contentType: data.contentType ?? null, size: data.size ?? null };
}

/** A local file is uploaded; a Studio key (u/…) or a URL goes as it is. */
async function resolveRef(api, io, flag, value, uploads) {
  if (/^(https?:|data:)/i.test(value)) return value;
  if (io.isFile(value)) {
    const made = await uploadFile(api, io, value);
    uploads.push(made);
    return made.url ?? made.key;
  }
  if (/^u\/[^/]+\/.+/.test(value)) return value;
  throw usage(`--${flag} ${value}: not a file, a Studio key (u/…), or a URL`);
}

async function downloadResult(api, io, generation, dir) {
  let current = generation;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (!current.resultUrl) return null;
    const url = new URL(current.resultUrl, api.origin);
    // Signed media links need no token, so the token never goes to a media host.
    const res = await io.fetch(url, { method: "GET" });
    if (res.ok) {
      const ext =
        extFromPath(current.resultKey) ?? extFromPath(url.pathname) ?? extFromType(res.headers.get("content-type")) ?? "bin";
      const file = join(dir, `${current.id}.${ext}`);
      await io.mkdir(dir, { recursive: true });
      await io.writeFile(file, new Uint8Array(await res.arrayBuffer()));
      io.stderr(`saved ${file}\n`);
      return file;
    }
    // An expired link: ask Studio for a fresh one, once.
    current = (await api.request("GET", `/api/generations/${enc(current.id)}`)).generation ?? current;
  }
  throw new CliError(EXIT.REFUSED, `Could not download ${generation.id}`);
}

// ---------------------------------------------------------------------------------------------
// Polling

function finished(generation) {
  if (!TERMINAL.has(generation.status)) return false;
  // A success is done once Studio has a file for it.
  return generation.status !== "succeeded" || Boolean(generation.resultUrl || generation.resultKey);
}

async function waitFor(api, io, ids, timeoutSeconds) {
  const done = new Map();
  const started = io.now();
  for (;;) {
    for (const id of ids) {
      if (done.has(id)) continue;
      const { generation } = await api.request("GET", `/api/generations/${enc(id)}`);
      if (generation && finished(generation)) {
        done.set(id, generation);
        io.stderr(`${id}: ${generation.status}\n`);
      }
    }
    if (done.size === ids.length) return ids.map((id) => done.get(id));
    if ((io.now() - started) / 1000 >= timeoutSeconds) {
      const left = ids.filter((id) => !done.has(id));
      throw new CliError(EXIT.REFUSED, `Still running after ${timeoutSeconds}s: ${left.join(", ")}. Run "studio wait" again.`);
    }
    io.stderr(`waiting on ${ids.length - done.size} of ${ids.length}…\n`);
    await io.sleep(POLL_MS);
  }
}

function failedOf(generations) {
  return generations.filter((item) => item.status === "failed" || item.status === "cancelled");
}

async function finishRun(api, io, generations, flags) {
  const timeout = flags.timeout === undefined ? DEFAULT_TIMEOUT_SECONDS : positiveNumber("timeout", flags.timeout);
  const final = await waitFor(api, io, generations.map((item) => item.id), timeout);
  if (flags.out) {
    for (const item of final) {
      if (item.status === "succeeded") item.file = await downloadResult(api, io, item, flags.out);
    }
  }
  return final;
}

// ---------------------------------------------------------------------------------------------
// Run flags shared by generate and estimate

function positiveNumber(name, raw) {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw usage(`--${name} must be a positive number`);
  return value;
}

/** Checks every flag before anything is sent. */
export function readRunFlags(flags) {
  if (!flags.model) throw usage("--model is required");
  if (!flags.mode) throw usage(`--mode is required (${MODES.join(", ")})`);
  if (!MODES.includes(flags.mode)) throw usage(`--mode must be one of ${MODES.join(", ")}`);
  let count = 1;
  if (flags.count !== undefined) {
    count = Number(flags.count);
    if (!Number.isInteger(count) || count < 1) throw usage("--count must be a whole number from 1 to 4");
    if (count > MAX_COUNT) throw usage(`--count is ${MAX_COUNT} at most`);
  }
  if (flags["audio-on"] && flags["audio-off"]) throw usage("Use --audio-on or --audio-off, not both");
  let note = null;
  if (flags.note !== undefined) {
    note = flags.note.replace(/\s+/g, " ").trim();
    if ([...note].length > NOTE_MAX) throw usage(`--note is ${NOTE_MAX} characters at most`);
  }
  let duration;
  if (flags.duration !== undefined) {
    duration = /^\d+(\.\d+)?$/.test(flags.duration) ? Number(flags.duration) : flags.duration;
  }
  return {
    model: flags.model,
    mode: flags.mode,
    count,
    duration,
    resolution: flags.resolution,
    aspect: flags.aspect,
    audio: flags["audio-on"] ? true : flags["audio-off"] ? false : undefined,
    note: note || null,
  };
}

async function estimateRun(api, run) {
  const query = new URLSearchParams({ count: String(run.count) });
  if (run.duration !== undefined) query.set("duration", String(run.duration));
  if (run.resolution) query.set("resolution", run.resolution);
  if (run.audio !== undefined) query.set("audio", String(run.audio));
  return api.request("GET", `/api/models/${enc(run.model)}/estimate?${query}`);
}

async function readPrompt(io, raw) {
  if (raw === undefined) throw usage("--prompt is required (text, or @file to read it from a file)");
  // @file reads the prompt from a file. Anything else, @Maya handles included, is sent as typed
  // and the server resolves the handles.
  if (raw.startsWith("@") && io.isFile(raw.slice(1))) return (await io.readText(raw.slice(1))).trim();
  return raw;
}

function reportNames(io, names) {
  if (!names) return;
  const notes = names.notes ?? [];
  const missing = names.missing ?? [];
  const trimmed = names.trimmed ?? [];
  if (notes.length) io.stderr(`attached: ${notes.map((note) => note.token).join(", ")}\n`);
  if (missing.length) io.stderr(`not found, left as typed: ${missing.join(", ")}\n`);
  for (const line of trimmed) io.stderr(`left out: ${line}\n`);
  if (!notes.length && !missing.length && !trimmed.length) io.stderr("names: nothing to resolve\n");
}

// ---------------------------------------------------------------------------------------------
// Commands

async function whoami(api, io) {
  const me = await api.request("GET", "/api/auth/me");
  let creditsUsd = null;
  try {
    creditsUsd = (await api.request("GET", "/api/billing/credits")).remaining ?? null;
  } catch (err) {
    io.stderr(`credits unavailable: ${err.message}\n`);
  }
  const token = me.token ?? null;
  const cap = token?.dailyCapUsd ?? null;
  const spent = token?.spentTodayUsd ?? null;
  return {
    login: me.user?.login ?? null,
    token: token?.name ?? null,
    dailyCapUsd: cap,
    spentTodayUsd: spent,
    remainingTodayUsd: cap != null && spent != null ? Math.max(0, Math.round((cap - spent) * 100) / 100) : null,
    creditsUsd,
  };
}

function money(amount) {
  return `$${amount < 0.1 ? amount.toFixed(3) : amount.toFixed(2)}`;
}

function lowest(map) {
  const values = Object.values(map ?? {})
    .flatMap((value) => (value && typeof value === "object" ? Object.values(value) : [value]))
    .map(Number)
    .filter((value) => Number.isFinite(value) && value > 0);
  return values.length ? Math.min(...values) : null;
}

/** A short price from a model's Oxen pricing, or null when it has none. */
export function priceLabel(pricing) {
  if (!pricing || typeof pricing !== "object") return null;
  const perImage = Number(pricing.cost_per_image);
  if (Number.isFinite(perImage) && perImage > 0) return `${money(perImage)}/image`;
  const gridFrom = lowest(pricing.cost_per_image_grid);
  if (gridFrom != null) return `from ${money(gridFrom)}/image`;
  const perSecond = Number(pricing.cost_per_second);
  if (Number.isFinite(perSecond) && perSecond > 0) return `${money(perSecond)}/s`;
  const byResolution = lowest(pricing.cost_per_second_by_resolution);
  if (byResolution != null) return `from ${money(byResolution)}/s`;
  return null;
}

async function models(api, flags) {
  if (flags.mode && !MODES.includes(flags.mode)) throw usage(`--mode must be one of ${MODES.join(", ")}`);
  const query = new URLSearchParams();
  if (flags.mode) query.set("mode", flags.mode);
  let path = `/api/models?${query}`;
  if (flags.search) {
    query.set("q", flags.search);
    path = `/api/models/search?${query}`;
  }
  const data = await api.request("GET", path);
  return {
    models: (data.models ?? []).map((model) => ({
      id: model.id,
      name: model.display_name ?? model.name ?? model.id,
      price: priceLabel(model.pricing),
    })),
  };
}

const CONTROL_KEYS = [
  "slots",
  "aspectRatios",
  "duration",
  "resolution",
  "quality",
  "generateAudio",
  "generateAudioDefault",
  "frames",
  "multiPrompt",
  "imageVideoExclusive",
  "imageAudioExclusive",
];

async function model(api, args) {
  if (args.length !== 1) throw usage("studio model <id>");
  const data = await api.request("GET", `/api/models/${enc(args[0])}`);
  const controls = data.controls ?? {};
  const picked = {};
  for (const key of CONTROL_KEYS) if (controls[key] !== undefined) picked[key] = controls[key];
  picked.slots = (controls.slots ?? []).map((slot) => ({
    kind: slot.kind,
    field: slot.field,
    required: Boolean(slot.required),
    maxItems: slot.maxItems ?? null,
  }));
  return {
    model: { id: data.model?.id ?? args[0], name: data.model?.display_name ?? null, price: priceLabel(controls.pricing) },
    controls: picked,
  };
}

async function upload(api, io, args) {
  if (args.length === 0) throw usage("studio upload <file>...");
  for (const path of args) if (!io.isFile(path)) throw usage(`Not a file: ${path}`);
  const uploads = [];
  for (const path of args) uploads.push(await uploadFile(api, io, path));
  return { uploads };
}

async function estimate(api, io, flags) {
  const run = readRunFlags(flags);
  const priced = await estimateRun(api, run);
  if (!priced.priced) io.stderr(`Studio cannot price ${run.model}, so a token cannot run it.\n`);
  return { estimate: priced };
}

async function generate(api, io, flags) {
  const run = readRunFlags(flags);
  const prompt = await readPrompt(io, flags.prompt);

  // Price it first. A run above $5 needs --yes; one Studio cannot estimate needs it too.
  let priced = null;
  try {
    priced = await estimateRun(api, run);
  } catch (err) {
    // Only a Studio without the estimate route lets the run go on, and then only with --yes.
    if (!(err instanceof CliError) || err.status !== 404) throw err;
    if (!flags.yes) {
      throw usage(`Studio could not estimate this run (${err.message}). Add --yes to run it anyway.`);
    }
  }
  if (priced?.priced && priced.amountUsd > CONFIRM_ABOVE_USD && !flags.yes) {
    throw usage(`This run is estimated at ${money(priced.amountUsd)}, over $${CONFIRM_ABOVE_USD}. Add --yes to run it.`);
  }

  const uploads = [];
  const refs = async (flag) => {
    const out = [];
    for (const value of flags[flag]) out.push(await resolveRef(api, io, flag, value, uploads));
    return out;
  };
  const images = await refs("image");
  const videos = await refs("video");
  const audios = await refs("audio");

  const body = { mode: run.mode, model: run.model, prompt, num_generations: run.count };
  if (images.length) body.images = images;
  if (videos.length) body.videos = videos;
  if (audios.length) body.audios = audios;
  if (run.duration !== undefined) body.duration = run.duration;
  if (run.resolution) body.resolution = run.resolution;
  if (run.aspect) body.aspect_ratio = run.aspect;
  if (run.audio !== undefined) body.generate_audio = run.audio;
  if (flags.project) body.project_id = flags.project;
  if (run.note) body.client_note = run.note;

  const made = await api.request("POST", "/api/generate", { json: body });
  let generations = made.generations ?? [];
  io.stderr(`queued ${generations.map((item) => item.id).join(", ")}\n`);
  reportNames(io, made.names);
  if (flags.wait || flags.out) generations = await finishRun(api, io, generations, flags);
  return {
    output: { generations, names: made.names ?? null, uploads, estimate: priced },
    failed: flags.wait || flags.out ? failedOf(generations).length > 0 : false,
  };
}

async function status(api, args) {
  if (args.length === 0) throw usage("studio status <id>...");
  const generations = [];
  for (const id of args) generations.push((await api.request("GET", `/api/generations/${enc(id)}`)).generation);
  return { generations };
}

async function waitCommand(api, io, args, flags) {
  if (args.length === 0) throw usage("studio wait <id>... [--out <dir>]");
  const generations = await finishRun(
    api,
    io,
    args.map((id) => ({ id })),
    flags,
  );
  return { output: { generations }, failed: failedOf(generations).length > 0 };
}

async function list(api, flags) {
  if (flags.source !== undefined && flags.source !== "web" && flags.source !== "api") {
    throw usage("--source must be web or api");
  }
  let since = null;
  if (flags.since !== undefined) {
    const parsed = Date.parse(flags.since);
    if (!Number.isFinite(parsed)) throw usage(`--since is not a date: ${flags.since}`);
    since = Math.floor(parsed / 1000);
  }
  const limit = flags.limit === undefined ? 20 : Number(flags.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw usage("--limit must be a whole number from 1 to 1000");
  const out = [];
  for (let page = 1; ; page += 1) {
    const query = new URLSearchParams({ scope: "library", page: String(page), pageSize: String(LIST_PAGE_SIZE) });
    if (flags.source) query.set("source", flags.source);
    const data = await api.request("GET", `/api/generations?${query}`);
    const items = data.generations ?? [];
    for (const item of items) {
      // Newest first, so the first older item ends the list.
      if (since != null && item.createdAt < since) return { generations: out };
      out.push(item);
      if (out.length >= limit) return { generations: out };
    }
    if (items.length === 0 || page * LIST_PAGE_SIZE >= (data.total ?? 0)) return { generations: out };
  }
}

async function lastFrame(api, io, args, flags) {
  if (args.length !== 1) throw usage("studio last-frame <id> [--out <file>]");
  const id = args[0];
  const { generation } = await api.request("GET", `/api/generations/${enc(id)}`);
  if (generation.mediaType !== "video") throw new CliError(EXIT.REFUSED, `${id} is not a video`);
  if (generation.status !== "succeeded") throw new CliError(EXIT.REFUSED, `${id} has not finished (${generation.status})`);
  if (generation.lastFrameUrl) {
    const url = new URL(generation.lastFrameUrl, api.origin);
    const res = await io.fetch(url, { method: "GET" });
    if (!res.ok) throw new CliError(EXIT.REFUSED, `Could not download the last frame (${res.status})`);
    const file = flags.out ?? `${id}-last.${extFromPath(url.pathname) ?? extFromType(res.headers.get("content-type")) ?? "jpg"}`;
    await io.writeFile(file, new Uint8Array(await res.arrayBuffer()));
    return { id, lastFrameUrl: generation.lastFrameUrl, file, from: "studio" };
  }
  // Studio has none saved: take it from the video with ffmpeg, when it is installed.
  const file = flags.out ?? `${id}-last.jpg`;
  const extracted = await io.extractLastFrame(new URL(generation.resultUrl, api.origin).href, file);
  if (!extracted) {
    throw new CliError(EXIT.REFUSED, `Studio has no last frame for ${id}, and ffmpeg is not installed to take one.`);
  }
  let lastFrameUrl = null;
  if (generation.captureLastFrame) {
    // The run asked for a last frame, so Studio keeps this one and the web app shows it.
    const form = new FormData();
    form.append("file", new Blob([await io.readFile(file)], { type: "image/jpeg" }), "last-frame.jpg");
    lastFrameUrl = (await api.request("POST", `/api/generations/${enc(id)}/last-frame`, { form })).lastFrameUrl ?? null;
  }
  return { id, lastFrameUrl, file, from: "ffmpeg" };
}

async function tag(api, args) {
  if (args.length < 2) throw usage("studio tag <id> <tag>...");
  const [id, ...add] = args;
  const { generation } = await api.request("GET", `/api/generations/${enc(id)}`);
  const tags = [...new Set([...(generation.tags ?? []), ...add])];
  const saved = await api.request("PUT", `/api/generations/${enc(id)}/tags`, { json: { tags } });
  return { id, tags: saved.generation?.tags ?? tags };
}

// ---------------------------------------------------------------------------------------------
// Output

const COLUMNS = {
  models: ["id", "name", "price"],
  uploads: ["file", "key", "url"],
  generations: ["id", "status", "mediaType", "model", "source", "sourceTokenName", "file", "resultUrl", "errorMessage"],
};

function cell(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value).replace(/\s+/g, " ");
}

function table(rows, columns) {
  const used = columns.filter((column) => rows.some((row) => cell(row[column]) !== ""));
  if (rows.length === 0 || used.length === 0) return "(none)\n";
  const widths = used.map((column) => Math.max(column.length, ...rows.map((row) => cell(row[column]).length)));
  const line = (values) => values.map((value, index) => value.padEnd(widths[index])).join("  ").trimEnd();
  return [line(used), ...rows.map((row) => line(used.map((column) => cell(row[column]))))].join("\n") + "\n";
}

export function renderHuman(output) {
  let text = "";
  const rest = {};
  for (const [key, value] of Object.entries(output)) {
    if (Array.isArray(value) && COLUMNS[key]) text += table(value, COLUMNS[key]);
    else if (value !== null && value !== undefined) rest[key] = value;
  }
  for (const [key, value] of Object.entries(rest)) {
    if (Array.isArray(value) && value.length === 0) continue;
    text += `${key}: ${cell(value)}\n`;
  }
  return text;
}

// ---------------------------------------------------------------------------------------------
// Main

/** Runs one command. Returns the exit code. `io` is injectable so tests need no network. */
export async function main(argv, io = nodeIo()) {
  let token = "";
  // Nothing the CLI writes may carry the token, whatever an error message says.
  const scrub = (text) => (token ? String(text).split(token).join("dss_…") : String(text));
  const out = (text) => io.stdout(scrub(text));
  const err = (text) => io.stderr(scrub(text));
  const safeIo = { ...io, stdout: out, stderr: err };
  try {
    const { command, args, flags } = parseArgs(argv);
    if (!command || command === "help" || flags.help) {
      if (!command && !flags.help) {
        err(USAGE);
        return EXIT.USAGE;
      }
      out(USAGE);
      return EXIT.OK;
    }
    const known = ["whoami", "models", "model", "upload", "generate", "estimate", "status", "wait", "list", "last-frame", "tag"];
    if (!known.includes(command)) throw usage(`Unknown command "${command}". Run "studio help".`);
    const config = readConfig(io.env);
    token = config.token;
    const api = makeApi(safeIo, config, flags.profile);

    let output;
    let failed = false;
    switch (command) {
      case "whoami":
        output = await whoami(api, safeIo);
        break;
      case "models":
        output = await models(api, flags);
        break;
      case "model":
        output = await model(api, args);
        break;
      case "upload":
        output = await upload(api, safeIo, args);
        break;
      case "estimate":
        output = await estimate(api, safeIo, flags);
        break;
      case "generate":
        ({ output, failed } = await generate(api, safeIo, flags));
        break;
      case "status":
        output = await status(api, args);
        break;
      case "wait":
        ({ output, failed } = await waitCommand(api, safeIo, args, flags));
        break;
      case "list":
        output = await list(api, flags);
        break;
      case "last-frame":
        output = await lastFrame(api, safeIo, args, flags);
        break;
      case "tag":
        output = await tag(api, args);
        break;
    }
    out(flags.human ? renderHuman(output) : `${JSON.stringify(output)}\n`);
    if (failed) {
      err("a generation failed or was cancelled\n");
      return EXIT.FAILED;
    }
    return EXIT.OK;
  } catch (error) {
    if (error instanceof CliError) {
      err(`${error.message}\n`);
      return error.code;
    }
    err(`studio: ${error?.message ?? error}\n`);
    return EXIT.REFUSED;
  }
}

function ffmpegLastFrame(url, file) {
  return new Promise((resolve) => {
    // -update 1 keeps overwriting one image, so the file ends on the clip's final frame.
    const child = spawn("ffmpeg", ["-v", "error", "-y", "-sseof", "-1", "-i", url, "-update", "1", "-q:v", "2", file], {
      stdio: ["ignore", "ignore", "inherit"],
    });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
  });
}

export function nodeIo() {
  return {
    env: process.env,
    fetch: (url, init) => fetch(url, init),
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    readFile: (path) => readFile(path),
    readText: (path) => readFile(path, "utf8"),
    isFile: (path) => {
      try {
        return statSync(path).isFile();
      } catch {
        return false;
      }
    },
    writeFile: (path, bytes) => writeFile(path, bytes),
    mkdir: (path, options) => mkdir(path, options),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    extractLastFrame: ffmpegLastFrame,
  };
}

function invokedDirectly() {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
