import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// The CLI is plain JavaScript (Node 20, no build step), so these imports are untyped.
import { EXIT, main, parseArgs, priceLabel } from "../scripts/studio.mjs";

/**
 * scripts/studio.mjs (#97) against a fake Studio. An agent drives it, so what matters is that it
 * uploads before it generates, waits and downloads correctly, maps every outcome to the right
 * exit code, and never prints the token.
 */

const TOKEN = `dss_${"S".repeat(43)}`;
const ORIGIN = "https://studio.test";

type Call = { method: string; url: URL; headers: Record<string, string>; body: unknown };
type Handler = (call: Call) => Response | Promise<Response>;

function harness(routes: Record<string, Handler>, options: { env?: Record<string, string>; files?: Record<string, string> } = {}) {
  const calls: Call[] = [];
  const written = new Map<string, Uint8Array>();
  let stdout = "";
  let stderr = "";
  let slept = 0;
  let clock = 0;
  const files = options.files ?? {};
  const io = {
    env: options.env ?? { STUDIO_URL: ORIGIN, STUDIO_TOKEN: TOKEN },
    fetch: async (input: URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>));
      const call: Call = { method: init.method ?? "GET", url, headers, body: init.body };
      calls.push(call);
      const key = `${call.method} ${url.pathname}`;
      const handler = routes[key];
      if (!handler) return Response.json({ error: `no route ${key}` }, { status: 404 });
      return handler(call);
    },
    stdout: (text: string) => {
      stdout += text;
    },
    stderr: (text: string) => {
      stderr += text;
    },
    readFile: async (path: string) => new TextEncoder().encode(files[path] ?? ""),
    readText: async (path: string) => files[path] ?? "",
    isFile: (path: string) => path in files,
    writeFile: async (path: string, bytes: Uint8Array) => {
      written.set(path, bytes);
    },
    mkdir: async () => undefined,
    sleep: async (ms: number) => {
      slept += 1;
      clock += ms;
    },
    now: () => clock,
    extractLastFrame: async () => false,
  };
  return {
    io,
    calls,
    written,
    run: (argv: string[]) => main(argv, io) as Promise<number>,
    out: () => stdout,
    err: () => stderr,
    json: () => JSON.parse(stdout) as Record<string, unknown>,
    slept: () => slept,
  };
}

const priced = (amountUsd: number) => () => Response.json({ model: "img", priced: true, amountUsd, label: "", settings: {} });

function generation(id: string, status: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    status,
    mediaType: "image",
    model: "img",
    resultUrl: status === "succeeded" ? `${ORIGIN}/api/media/u/me/results/${id}.png?exp=1&sig=x` : null,
    resultKey: status === "succeeded" ? `u/me/results/${id}.png` : null,
    errorMessage: status === "failed" ? "Provider error" : null,
    source: "api",
    sourceTokenName: "Claude Code",
    tags: [],
    ...extra,
  };
}

describe("config and usage", () => {
  it("exits 2 with one line naming STUDIO_TOKEN when it is missing", async () => {
    const h = harness({}, { env: { STUDIO_URL: ORIGIN } });
    expect(await h.run(["whoami"])).toBe(EXIT.USAGE);
    expect(h.err().trim().split("\n")).toHaveLength(1);
    expect(h.err()).toContain("STUDIO_TOKEN");
    expect(h.calls).toHaveLength(0);
  });

  it("refuses an http Studio URL that is not local, so the token never travels in the clear", async () => {
    const h = harness({}, { env: { STUDIO_URL: "http://studio.test", STUDIO_TOKEN: TOKEN } });
    expect(await h.run(["whoami"])).toBe(EXIT.USAGE);
    expect(h.calls).toHaveLength(0);
  });

  it("exits 2 on bad usage before calling Studio", async () => {
    const h = harness({});
    expect(await h.run(["launch"])).toBe(EXIT.USAGE);
    expect(await h.run(["generate", "--model", "img", "--mode", "text-to-image", "--prompt", "x", "--count", "5"])).toBe(
      EXIT.USAGE,
    );
    expect(h.err()).toContain("--count is 4 at most");
    expect(await h.run(["generate", "--model", "img", "--mode", "sideways", "--prompt", "x"])).toBe(EXIT.USAGE);
    expect(await h.run(["generate", "--model", "img", "--mode", "text-to-image", "--prompt", "x", "--note", "n".repeat(121)])).toBe(
      EXIT.USAGE,
    );
    expect(await h.run(["generate", "--model", "img", "--mode", "text-to-image", "--prompt", "x", "--bogus", "1"])).toBe(
      EXIT.USAGE,
    );
    expect(await h.run(["list", "--source", "robot"])).toBe(EXIT.USAGE);
    expect(h.calls).toHaveLength(0);
  });

  it("has no delete command", async () => {
    const h = harness({});
    expect(await h.run(["delete", "gen-1"])).toBe(EXIT.USAGE);
    expect(h.calls).toHaveLength(0);
  });

  it("reads repeated and = flags", () => {
    expect(parseArgs(["generate", "--image", "a.png", "--image=b.png", "--wait", "--count=2"])).toMatchObject({
      command: "generate",
      flags: { image: ["a.png", "b.png"], wait: true, count: "2" },
    });
  });

  it("runs as a script and exits 2 without a token", () => {
    const script = fileURLToPath(new URL("../scripts/studio.mjs", import.meta.url));
    const env = { ...process.env, STUDIO_TOKEN: "" };
    const result = spawnSync(process.execPath, [script, "whoami"], { env, encoding: "utf8" });
    expect(result.status).toBe(EXIT.USAGE);
    expect(result.stderr).toContain("STUDIO_TOKEN");
    expect(result.stdout).toBe("");
  });
});

describe("upload then generate", () => {
  it("uploads local files first, sends keys and URLs as given, and reports what was attached and left out", async () => {
    const h = harness(
      {
        "GET /api/models/seedance/estimate": priced(1.2),
        "POST /api/upload": () =>
          Response.json({ key: "u/me/uploads/face.jpg", url: `${ORIGIN}/api/media/u/me/uploads/face.jpg?sig=1`, contentType: "image/jpeg" }),
        "POST /api/generate": () =>
          Response.json({
            generations: [generation("gen-1", "queued")],
            names: { notes: [{ token: "@Maya", note: "tall" }], missing: ["@Nobody"], trimmed: ["Dropped @Loft.wide; the model takes 4 images"] },
          }),
      },
      { files: { "face.jpg": "jpeg-bytes", "shot.txt": "@Maya walks in from @Loft.wide\n" } },
    );
    const code = await h.run([
      "generate",
      "--model",
      "seedance",
      "--mode",
      "reference-to-video",
      "--prompt",
      "@shot.txt",
      "--image",
      "face.jpg",
      "--image",
      "u/me/uploads/room.png",
      "--video",
      "https://example.com/clip.mp4",
      "--duration",
      "8",
      "--note",
      "  The Sponsor, shot 14 ",
      "--profile",
      "profile-2",
    ]);
    expect(code).toBe(EXIT.OK);
    const order = h.calls.map((call) => `${call.method} ${call.url.pathname}`);
    expect(order).toEqual(["GET /api/models/seedance/estimate", "POST /api/upload", "POST /api/generate"]);
    const sent = JSON.parse(String(h.calls[2]!.body)) as Record<string, unknown>;
    expect(sent).toEqual({
      mode: "reference-to-video",
      model: "seedance",
      prompt: "@Maya walks in from @Loft.wide",
      num_generations: 1,
      images: [`${ORIGIN}/api/media/u/me/uploads/face.jpg?sig=1`, "u/me/uploads/room.png"],
      videos: ["https://example.com/clip.mp4"],
      duration: 8,
      client_note: "The Sponsor, shot 14",
    });
    // Every API call carries the token and the profile.
    for (const call of h.calls) {
      expect(call.headers.Authorization).toBe(`Bearer ${TOKEN}`);
      expect(call.headers["X-Studio-Profile"]).toBe("profile-2");
    }
    expect(h.err()).toContain("attached: @Maya");
    expect(h.err()).toContain("not found, left as typed: @Nobody");
    expect(h.err()).toContain("left out: Dropped @Loft.wide");
    expect(h.json()).toMatchObject({ generations: [{ id: "gen-1" }], names: { missing: ["@Nobody"] } });
  });

  it("needs --yes before a run the estimate prices above $5", async () => {
    const routes = {
      "GET /api/models/img/estimate": priced(6.5),
      "POST /api/generate": () => Response.json({ generations: [generation("gen-1", "queued")] }),
    };
    const h = harness(routes);
    const args = ["generate", "--model", "img", "--mode", "text-to-image", "--prompt", "x", "--count", "4"];
    expect(await h.run(args)).toBe(EXIT.USAGE);
    expect(h.err()).toContain("$6.50");
    expect(h.calls.map((call) => call.url.pathname)).not.toContain("/api/generate");
    const yes = harness(routes);
    expect(await yes.run([...args, "--yes"])).toBe(EXIT.OK);
  });

  it("prices a run with estimate and queues nothing", async () => {
    const h = harness({ "GET /api/models/img/estimate": priced(0.5) });
    expect(await h.run(["estimate", "--model", "img", "--mode", "text-to-image", "--count", "2", "--audio-off"])).toBe(EXIT.OK);
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]!.url.searchParams.get("count")).toBe("2");
    expect(h.calls[0]!.url.searchParams.get("audio")).toBe("false");
    expect(h.json()).toMatchObject({ estimate: { priced: true, amountUsd: 0.5 } });
  });
});

describe("--wait", () => {
  it("polls each id until it finishes, then downloads it as <id>.<ext> without sending the token to the file", async () => {
    let polls = 0;
    const h = harness({
      "GET /api/models/img/estimate": priced(0.5),
      "POST /api/generate": () =>
        Response.json({ generations: [generation("gen-1", "queued"), generation("gen-2", "queued")] }),
      "GET /api/generations/gen-1": () => {
        polls += 1;
        return Response.json({ generation: generation("gen-1", polls < 3 ? "running" : "succeeded") });
      },
      "GET /api/generations/gen-2": () => Response.json({ generation: generation("gen-2", "succeeded") }),
      "GET /api/media/u/me/results/gen-1.png": () => new Response("png-1", { headers: { "Content-Type": "image/png" } }),
      "GET /api/media/u/me/results/gen-2.png": () => new Response("png-2", { headers: { "Content-Type": "image/png" } }),
    });
    const code = await h.run([
      "generate",
      "--model",
      "img",
      "--mode",
      "text-to-image",
      "--prompt",
      "x",
      "--count",
      "2",
      "--wait",
      "--out",
      "renders",
    ]);
    expect(code).toBe(EXIT.OK);
    expect(polls).toBe(3);
    // gen-2 is asked once; it was done on the first pass.
    expect(h.calls.filter((call) => call.url.pathname === "/api/generations/gen-2")).toHaveLength(1);
    expect(h.slept()).toBe(2);
    expect([...h.written.keys()].sort()).toEqual(["renders/gen-1.png", "renders/gen-2.png"]);
    expect(new TextDecoder().decode(h.written.get("renders/gen-1.png"))).toBe("png-1");
    for (const call of h.calls.filter((item) => item.url.pathname.startsWith("/api/media/"))) {
      expect(call.headers.Authorization).toBeUndefined();
    }
    expect(h.json()).toMatchObject({
      generations: [
        { id: "gen-1", status: "succeeded", file: "renders/gen-1.png" },
        { id: "gen-2", status: "succeeded", file: "renders/gen-2.png" },
      ],
    });
  });

  it("exits 3 when a generation fails or is cancelled", async () => {
    const h = harness({
      "GET /api/generations/gen-1": () => Response.json({ generation: generation("gen-1", "succeeded") }),
      "GET /api/generations/gen-2": () => Response.json({ generation: generation("gen-2", "failed") }),
    });
    expect(await h.run(["wait", "gen-1", "gen-2"])).toBe(EXIT.FAILED);
    expect(h.json()).toMatchObject({ generations: [{ status: "succeeded" }, { status: "failed", errorMessage: "Provider error" }] });
    const cancelled = harness({
      "GET /api/generations/gen-3": () => Response.json({ generation: generation("gen-3", "cancelled") }),
    });
    expect(await cancelled.run(["wait", "gen-3"])).toBe(EXIT.FAILED);
  });

  it("stops at --timeout and says what is still running", async () => {
    const h = harness({
      "GET /api/generations/gen-1": () => Response.json({ generation: generation("gen-1", "running") }),
    });
    expect(await h.run(["wait", "gen-1", "--timeout", "12"])).toBe(EXIT.REFUSED);
    expect(h.err()).toContain("Still running after 12s: gen-1");
  });
});

describe("exit codes for refusals", () => {
  it("exits 4 when the daily cap is used up", async () => {
    const h = harness({
      "GET /api/models/img/estimate": priced(1),
      "POST /api/generate": () =>
        Response.json({ error: "This token's daily limit of $5.00 is used up ($4.87 spent today)." }, { status: 402 }),
    });
    expect(await h.run(["generate", "--model", "img", "--mode", "text-to-image", "--prompt", "x"])).toBe(EXIT.CAP);
    expect(h.err()).toContain("daily limit of $5.00 is used up");
    expect(h.out()).toBe("");
  });

  it("exits 1 and prints Studio's words when it refuses", async () => {
    const h = harness({
      "GET /api/models/img/estimate": priced(1),
      "POST /api/generate": () =>
        Response.json({ error: "Studio cannot price this model, so a token cannot run it." }, { status: 400 }),
    });
    expect(await h.run(["generate", "--model", "img", "--mode", "text-to-image", "--prompt", "x"])).toBe(EXIT.REFUSED);
    expect(h.err()).toContain("Studio cannot price this model, so a token cannot run it.");
    const scope = harness({ "GET /api/auth/me": () => Response.json({ error: "This token cannot do that." }, { status: 403 }) });
    expect(await scope.run(["whoami"])).toBe(EXIT.REFUSED);
    expect(scope.err()).toContain("This token cannot do that.");
  });
});

describe("the token", () => {
  it("never appears in output, even when Studio echoes it back", async () => {
    const h = harness({
      "GET /api/auth/me": () =>
        Response.json({ user: { login: "ada" }, token: { name: "Claude Code", dailyCapUsd: 5, spentTodayUsd: 1.25 } }),
      "GET /api/billing/credits": () => Response.json({ remaining: 42.5, currency: "USD" }),
      "GET /api/generations/gen-1": () => Response.json({ error: `Bad bearer ${TOKEN}` }, { status: 401 }),
      "GET /api/models": () => Response.json({ models: [{ id: "img", display_name: `Leaky ${TOKEN}` }] }),
    });
    expect(await h.run(["whoami"])).toBe(EXIT.OK);
    expect(h.json()).toEqual({
      login: "ada",
      token: "Claude Code",
      dailyCapUsd: 5,
      spentTodayUsd: 1.25,
      remainingTodayUsd: 3.75,
      creditsUsd: 42.5,
    });
    expect(await h.run(["status", "gen-1"])).toBe(EXIT.REFUSED);
    expect(await h.run(["models", "--human"])).toBe(EXIT.OK);
    expect(await h.run(["generate", "--model", "img", "--mode", "text-to-image", "--prompt", "x"])).not.toBe(EXIT.OK);
    expect(h.out() + h.err()).not.toContain(TOKEN);
    expect(h.out() + h.err()).not.toContain(TOKEN.slice(4));
  });
});

describe("other commands", () => {
  it("lists by source until --since or --limit", async () => {
    const day = (iso: string) => Math.floor(Date.parse(iso) / 1000);
    const h = harness({
      "GET /api/generations": (call) => {
        const page = Number(call.url.searchParams.get("page"));
        const items =
          page === 1
            ? [generation("a", "succeeded", { createdAt: day("2026-12-03") }), generation("b", "succeeded", { createdAt: day("2026-12-02") })]
            : [generation("c", "succeeded", { createdAt: day("2026-11-01") })];
        return Response.json({ generations: items, total: 96 });
      },
    });
    expect(await h.run(["list", "--source", "api", "--since", "2026-12-01"])).toBe(EXIT.OK);
    expect((h.json().generations as { id: string }[]).map((item) => item.id)).toEqual(["a", "b"]);
    expect(h.calls[0]!.url.searchParams.get("source")).toBe("api");
    expect(h.calls[0]!.url.searchParams.get("scope")).toBe("library");
    const limited = harness({ "GET /api/generations": () => Response.json({ generations: [generation("a", "succeeded")], total: 1 }) });
    expect(await limited.run(["list", "--limit", "1"])).toBe(EXIT.OK);
    expect(limited.calls[0]!.url.searchParams.has("source")).toBe(false);
  });

  it("adds tags without dropping the ones already there", async () => {
    let saved: unknown = null;
    const h = harness({
      "GET /api/generations/gen-1": () => Response.json({ generation: generation("gen-1", "succeeded", { tags: ["sponsor"] }) }),
      "PUT /api/generations/gen-1/tags": (call) => {
        saved = JSON.parse(String(call.body));
        return Response.json({ generation: generation("gen-1", "succeeded", { tags: ["sponsor", "shot-14"] }) });
      },
    });
    expect(await h.run(["tag", "gen-1", "shot-14", "sponsor"])).toBe(EXIT.OK);
    expect(saved).toEqual({ tags: ["sponsor", "shot-14"] });
  });

  it("downloads a saved last frame, and refuses when there is none and no ffmpeg", async () => {
    const video = (extra: Record<string, unknown>) =>
      generation("vid-1", "succeeded", { mediaType: "video", resultUrl: `${ORIGIN}/api/media/u/me/results/vid-1.mp4`, ...extra });
    const h = harness({
      "GET /api/generations/vid-1": () => Response.json({ generation: video({ lastFrameUrl: `${ORIGIN}/api/media/u/me/last-frames/f.jpg` }) }),
      "GET /api/media/u/me/last-frames/f.jpg": () => new Response("jpg", { headers: { "Content-Type": "image/jpeg" } }),
    });
    expect(await h.run(["last-frame", "vid-1", "--out", "start.jpg"])).toBe(EXIT.OK);
    expect([...h.written.keys()]).toEqual(["start.jpg"]);
    const none = harness({ "GET /api/generations/vid-1": () => Response.json({ generation: video({ lastFrameUrl: null }) }) });
    expect(await none.run(["last-frame", "vid-1"])).toBe(EXIT.REFUSED);
    expect(none.err()).toContain("ffmpeg");
  });

  it("shows each model's id, name, and price", async () => {
    const h = harness({
      "GET /api/models": () =>
        Response.json({
          models: [
            { id: "img", display_name: "Image One", pricing: { method: "per_image", cost_per_image: 0.04 } },
            { id: "vid", display_name: "Video One", pricing: { cost_per_second_by_resolution: { "720p": 0.1, "1080p": 0.2 } } },
          ],
        }),
    });
    expect(await h.run(["models", "--mode", "text-to-image"])).toBe(EXIT.OK);
    expect(h.calls[0]!.url.searchParams.get("mode")).toBe("text-to-image");
    expect(h.json()).toEqual({
      models: [
        { id: "img", name: "Image One", price: "$0.040/image" },
        { id: "vid", name: "Video One", price: "from $0.10/s" },
      ],
    });
    expect(priceLabel(null)).toBeNull();
  });
});
