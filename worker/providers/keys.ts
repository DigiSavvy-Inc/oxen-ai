import { clearOxenKey, OxenKeySealError, readOxenKey, saveOxenKey } from "../auth";
import { decryptSecret, encryptSecret } from "../crypto";
import type { UserRow } from "../types";
import { listProviders } from "./index";
import { acceptProviderSettings, type ProviderId, type ProviderKind, type ProviderSettings } from "./types";

/**
 * Per-user provider keys (#92). The Oxen key stays in `users.oxen_key_*`; every other provider's
 * key is in `provider_keys`, encrypted with ENCRYPTION_KEY the same way. Nothing here returns a
 * key to the browser: routes use `readProviderKey` to call the provider and report `hasKey` only.
 */

export type ProviderKeyState = { key: string | null; unreadable: boolean };

type KeyRow = {
  provider: string;
  key_ciphertext: string | null;
  key_iv: string | null;
  settings_json: string | null;
};

/** True for a D1 error that means migration 0035 is not applied yet. */
export function isMissingProviderSchema(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /no such (table|column)/i.test(message) || message.includes("provider_keys");
}

async function readKeyRow(db: D1Database, userId: string, providerId: ProviderId): Promise<KeyRow | null> {
  try {
    return await db
      .prepare(
        `SELECT provider, key_ciphertext, key_iv, settings_json FROM provider_keys WHERE user_id = ? AND provider = ?`,
      )
      .bind(userId, providerId)
      .first<KeyRow>();
  } catch (err) {
    if (isMissingProviderSchema(err)) return null;
    throw err;
  }
}

/** The decrypted key for any provider, or null. A stored value that cannot be read counts as missing. */
export async function readProviderKey(
  db: D1Database,
  user: UserRow,
  providerId: ProviderId,
  encryptionKey: string,
): Promise<ProviderKeyState> {
  if (providerId === "oxen") return readOxenKey(user, encryptionKey);
  const row = await readKeyRow(db, user.id, providerId);
  if (!row?.key_ciphertext || !row.key_iv) return { key: null, unreadable: false };
  try {
    const key = await decryptSecret(row.key_ciphertext, row.key_iv, encryptionKey);
    return key ? { key, unreadable: false } : { key: null, unreadable: true };
  } catch (err) {
    console.warn("provider_key_unreadable", {
      userId: user.id,
      provider: providerId,
      error: err instanceof Error ? err.name : "unknown",
    });
    return { key: null, unreadable: true };
  }
}

export async function getProviderKey(
  db: D1Database,
  user: UserRow,
  providerId: ProviderId,
  encryptionKey: string,
): Promise<string | null> {
  return (await readProviderKey(db, user, providerId, encryptionKey)).key;
}

/** One lookup per provider per request, for routes that poll rows from several providers. */
export function providerKeyResolver(
  db: D1Database,
  user: UserRow,
  encryptionKey: string,
): (providerId: ProviderId) => Promise<string | null> {
  const cache = new Map<ProviderId, Promise<string | null>>();
  return (providerId) => {
    let pending = cache.get(providerId);
    if (!pending) {
      pending = getProviderKey(db, user, providerId, encryptionKey).catch((err) => {
        console.error("provider key read error", err instanceof Error ? err.name : "unknown");
        return null;
      });
      cache.set(providerId, pending);
    }
    return pending;
  };
}

export async function saveProviderKey(
  db: D1Database,
  userId: string,
  providerId: ProviderId,
  apiKey: string,
  encryptionKey: string,
): Promise<void> {
  if (providerId === "oxen") return saveOxenKey(db, userId, apiKey, encryptionKey);
  const trimmed = apiKey.trim();
  if (!trimmed) throw new OxenKeySealError("The API key is empty");
  const { ciphertext, iv } = await encryptSecret(trimmed, encryptionKey);
  let roundTrip: string | null = null;
  try {
    roundTrip = await decryptSecret(ciphertext, iv, encryptionKey);
  } catch {
    roundTrip = null;
  }
  if (roundTrip !== trimmed) {
    throw new OxenKeySealError("Could not securely store the API key. Please try again.");
  }
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO provider_keys (user_id, provider, key_ciphertext, key_iv, settings_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?)
       ON CONFLICT (user_id, provider) DO UPDATE SET
         key_ciphertext = excluded.key_ciphertext, key_iv = excluded.key_iv, updated_at = excluded.updated_at`,
    )
    .bind(userId, providerId, ciphertext, iv, now, now)
    .run();
}

/** Removes the key and its settings, so a later key starts from the defaults (fallback off). */
export async function clearProviderKey(db: D1Database, userId: string, providerId: ProviderId): Promise<void> {
  if (providerId === "oxen") return clearOxenKey(db, userId);
  try {
    await db
      .prepare(`DELETE FROM provider_keys WHERE user_id = ? AND provider = ?`)
      .bind(userId, providerId)
      .run();
  } catch (err) {
    if (!isMissingProviderSchema(err)) throw err;
  }
}

export async function readProviderSettings(
  db: D1Database,
  userId: string,
  providerId: ProviderId,
): Promise<ProviderSettings> {
  if (providerId === "oxen") return {};
  const row = await readKeyRow(db, userId, providerId);
  return acceptProviderSettings(row?.settings_json ?? null);
}

/** Saves settings for a provider that already has a key. Returns false when there is no key row. */
export async function saveProviderSettings(
  db: D1Database,
  userId: string,
  providerId: ProviderId,
  settings: ProviderSettings,
): Promise<boolean> {
  if (providerId === "oxen") return false;
  const now = Math.floor(Date.now() / 1000);
  const result = await db
    .prepare(`UPDATE provider_keys SET settings_json = ?, updated_at = ? WHERE user_id = ? AND provider = ?`)
    .bind(JSON.stringify(acceptProviderSettings(settings)), now, userId, providerId)
    .run();
  return Number(result.meta?.changes ?? 0) > 0;
}

export type ProviderSummary = {
  id: ProviderId;
  label: string;
  hasKey: boolean;
  keyUnreadable: boolean;
  settings: ProviderSettings;
  kinds: readonly ProviderKind[];
  canCancel: boolean;
  /** True when Studio must have this provider's quote before a job is sent. */
  quotes: boolean;
  maxCount: number;
};

/** What Settings and the composer need to know about each provider. Never the key itself. */
export async function listUserProviders(
  db: D1Database,
  user: UserRow,
  encryptionKey: string,
): Promise<ProviderSummary[]> {
  let rows: KeyRow[] = [];
  try {
    const found = await db
      .prepare(`SELECT provider, key_ciphertext, key_iv, settings_json FROM provider_keys WHERE user_id = ?`)
      .bind(user.id)
      .all<KeyRow>();
    rows = found.results ?? [];
  } catch (err) {
    if (!isMissingProviderSchema(err)) throw err;
  }
  return Promise.all(
    listProviders().map(async (provider) => {
      let hasKey = false;
      let keyUnreadable = false;
      let settings: ProviderSettings = {};
      if (provider.id === "oxen") {
        const state = await readOxenKey(user, encryptionKey);
        hasKey = Boolean(state.key);
        keyUnreadable = state.unreadable;
      } else {
        const row = rows.find((entry) => entry.provider === provider.id);
        hasKey = Boolean(row?.key_ciphertext && row.key_iv);
        settings = acceptProviderSettings(row?.settings_json ?? null);
      }
      return {
        id: provider.id,
        label: provider.label,
        hasKey,
        keyUnreadable,
        settings,
        kinds: provider.kinds,
        canCancel: provider.canCancel,
        quotes: provider.quotes,
        maxCount: provider.maxCount,
      };
    }),
  );
}
