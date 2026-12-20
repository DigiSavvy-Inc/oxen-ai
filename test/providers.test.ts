import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { encryptSecret } from "../worker/crypto";
import { removeStudioGenerations, selectAssetRows } from "../worker/library";
import { getProvider, listProviders, PROVIDERS, rowProviderId } from "../worker/providers";
import { oxenPollFromRemote } from "../worker/providers/oxen";
import {
  clearProviderKey,
  getProviderKey,
  isMissingProviderSchema,
  listUserProviders,
  providerKeyResolver,
  readProviderKey,
} from "../worker/providers/keys";
import { acceptProviderId, acceptProviderSettings } from "../worker/providers/types";
import { createEnv, TEST_SECRET, TEST_USER } from "./helpers";
import type { UserRow } from "../worker/types";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

/** Real SQLite and the real migrations. `withProviders: false` is a database before 0035. */
function providerD1(withProviders = true): { db: D1Database; raw: DatabaseSync } {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys = OFF");
  const files = ["0001_init.sql", "0003_generation_batches.sql", "0005_generation_thumbs.sql", "0008_last_frame.sql"];
  if (withProviders) files.push("0035_providers.sql");
  for (const file of files) raw.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: (string | number | null)[]) {
          return {
            async first() {
              return raw.prepare(sql).get(...args) ?? null;
            },
            async all() {
              return { results: raw.prepare(sql).all(...args) };
            },
            async run() {
              const info = raw.prepare(sql).run(...args);
              return { success: true, meta: { changes: Number(info.changes) } };
            },
          };
        },
      };
    },
  } as unknown as D1Database;
  return { db, raw };
}

describe("provider registry", () => {
  it("keys every provider by its own id and falls back to Oxen", () => {
    for (const provider of listProviders()) {
      expect(PROVIDERS[provider.id]).toBe(provider);
    }
    expect(getProvider("oxen").label).toBe("Oxen");
    // An id that is no longer registered must not crash a poll of an old row.
    expect(getProvider("gone" as never).id).toBe("oxen");
  });

  it("Oxen keeps cancel, a 4x count, and every kind it had", () => {
    const oxen = getProvider("oxen");
    expect(oxen.canCancel).toBe(true);
    expect(oxen.maxCount).toBe(4);
    expect([...oxen.kinds].sort()).toEqual(["audio", "chat", "image", "video"]);
  });

  it("reads a row with no provider (before migration 0035) as Oxen", () => {
    expect(rowProviderId({})).toBe("oxen");
    expect(rowProviderId({ provider: null })).toBe("oxen");
    expect(rowProviderId({ provider: "made-up" })).toBe("oxen");
    expect(rowProviderId({ provider: "oxen" })).toBe("oxen");
    expect(acceptProviderId(" OXEN ")).toBe("oxen");
    expect(acceptProviderId(42)).toBeNull();
  });

  it("accepts only known settings", () => {
    expect(acceptProviderSettings('{"allowFallbacks":true,"other":1}')).toEqual({ allowFallbacks: true });
    expect(acceptProviderSettings("{bad")).toEqual({});
    expect(acceptProviderSettings({ allowFallbacks: "yes" })).toEqual({});
  });
});

describe("Oxen poll mapping", () => {
  it("passes Oxen's status, result, error, and timing through unchanged", () => {
    const poll = oxenPollFromRemote({
      status: "succeeded",
      images: [{ url: "https://hub.oxen.ai/x.png" }],
      started_at: 1_700_000_000,
    });
    expect(poll).toMatchObject({
      status: "succeeded",
      resultUrl: "https://hub.oxen.ai/x.png",
      costUsd: null,
      error: null,
      startedAt: 1_700_000_000,
    });
    expect(oxenPollFromRemote({ status: "failed" }).error).toBe("Oxen generation failed");
    expect(oxenPollFromRemote({ status: "succeeded", cost: "0.184" }).costUsd).toBe(0.184);
  });
});

describe("provider keys", () => {
  async function userWithOxenKey(): Promise<UserRow> {
    const sealed = await encryptSecret("oxen-secret", TEST_SECRET);
    return { ...TEST_USER, oxen_key_ciphertext: sealed.ciphertext, oxen_key_iv: sealed.iv };
  }

  it("returns the Oxen key from the users row, as before", async () => {
    const { db } = providerD1();
    const user = await userWithOxenKey();
    expect(await getProviderKey(db, user, "oxen", TEST_SECRET)).toBe("oxen-secret");
    expect(await getProviderKey(db, TEST_USER, "oxen", TEST_SECRET)).toBeNull();
  });

  it("works before migration 0035: Oxen only, nothing else has a key", async () => {
    const { db } = providerD1(false);
    const user = await userWithOxenKey();
    const providers = await listUserProviders(db, user, TEST_SECRET);
    expect(providers.find((entry) => entry.id === "oxen")).toMatchObject({ hasKey: true });
    await expect(clearProviderKey(db, user.id, "oxen")).resolves.toBeUndefined();
  });

  it("resolves each provider's key once per request", async () => {
    const { db } = providerD1();
    const user = await userWithOxenKey();
    const keyFor = providerKeyResolver(db, user, TEST_SECRET);
    expect(await keyFor("oxen")).toBe("oxen-secret");
    expect(await keyFor("oxen")).toBe("oxen-secret");
  });

  it("never lists a key, only whether one is saved", async () => {
    const { db } = providerD1();
    const user = await userWithOxenKey();
    const json = JSON.stringify(await listUserProviders(db, user, TEST_SECRET));
    expect(json).not.toContain("oxen-secret");
    expect(json).not.toContain(user.oxen_key_ciphertext!);
  });

  it("treats an unreadable Oxen key as missing", async () => {
    const { db } = providerD1();
    const state = await readProviderKey(
      db,
      { ...TEST_USER, oxen_key_ciphertext: "AAAA", oxen_key_iv: "AAAA" },
      "oxen",
      TEST_SECRET,
    );
    expect(state).toEqual({ key: null, unreadable: true });
  });

  it("recognises the errors of a database before 0035", () => {
    expect(isMissingProviderSchema(new Error("D1_ERROR: no such column: provider: SQLITE_ERROR"))).toBe(true);
    expect(isMissingProviderSchema(new Error("no such table: provider_keys"))).toBe(true);
    expect(isMissingProviderSchema(new Error("UNIQUE constraint failed"))).toBe(false);
  });
});

describe("Oxen rows without a provider column", () => {
  function insert(raw: DatabaseSync, id: string, status: string) {
    raw
      .prepare(
        `INSERT INTO generations (id, user_id, oxen_generation_id, mode, model, prompt, status, media_type,
           result_url, created_at, updated_at)
         VALUES (?, ?, ?, 'text-to-video', 'm', 'p', ?, 'video', ?, 1, 1)`,
      )
      .run(id, TEST_USER.id, `ox-${id}`, status, `https://hub.oxen.ai/api/repos/a/b/file/main/${id}.mp4`);
  }

  it("still select, and still cancel through Oxen, before the migration", async () => {
    const { db, raw } = providerD1(false);
    insert(raw, "g1", "queued");
    const rows = await selectAssetRows({ DB: db }, `SELECT {cols} FROM generations WHERE user_id = ?`, [TEST_USER.id]);
    expect(rows).toHaveLength(1);
    expect(rowProviderId(rows[0])).toBe("oxen");

    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${String(input)}`);
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    await removeStudioGenerations(createEnv({ DB: db }), TEST_USER.id, rows, { apiKey: "oxen-secret" });
    expect(calls).toEqual(["DELETE https://hub.oxen.ai/api/ai/queue/ox-g1"]);
  });

  it("read the default 'oxen' once the migration is applied", async () => {
    const { db, raw } = providerD1(true);
    insert(raw, "g2", "succeeded");
    const rows = await selectAssetRows({ DB: db }, `SELECT {cols} FROM generations WHERE user_id = ?`, [TEST_USER.id]);
    expect(rows[0]?.provider).toBe("oxen");
  });
});
