import type { Env, UserRow } from "../worker/types";

export const TEST_USER: UserRow = {
  id: "user-1",
  github_id: 1,
  login: "tester",
  name: "Tester",
  avatar_url: null,
  oxen_key_ciphertext: null,
  oxen_key_iv: null,
  created_at: 1_700_000_000,
  updated_at: 1_700_000_000,
};

export const TEST_SESSION_ID = "session-1";
export const TEST_SECRET = "test-encryption-key";

type StoredObject = {
  body: ArrayBuffer;
  contentType: string;
};

function mockByteRange(
  size: number,
  range: Headers | { offset?: number; length?: number; suffix?: number } | undefined,
): { offset: number; length: number } | null {
  if (!range) return null;
  let offset = 0;
  let length = size;
  if (range instanceof Headers) {
    const header = range.get("Range") ?? "";
    const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
    if (!match) return null;
    const startText = match[1] ?? "";
    const endText = match[2] ?? "";
    if (!startText && endText) {
      const suffix = Number(endText);
      if (!Number.isFinite(suffix) || suffix <= 0) return null;
      length = Math.min(suffix, size);
      offset = size - length;
    } else {
      offset = startText ? Number(startText) : 0;
      const end = endText ? Number(endText) : size - 1;
      if (!Number.isFinite(offset) || offset >= size) {
        throw new Error("get: The requested range is not satisfiable (10039)");
      }
      length = Math.max(0, Math.min(size - 1, end) - offset + 1);
    }
  } else if (typeof range.suffix === "number") {
    length = Math.min(range.suffix, size);
    offset = size - length;
  } else {
    offset = range.offset ?? 0;
    length = range.length ?? size - offset;
    if (offset >= size) {
      throw new Error("get: The requested range is not satisfiable (10039)");
    }
  }
  return { offset, length };
}

export function createMockR2(): {
  store: Map<string, StoredObject>;
  bucket: R2Bucket;
} {
  const store = new Map<string, StoredObject>();
  const bucket = {
    async put(
      key: string,
      value: ArrayBuffer | ArrayBufferView | string | Blob,
      options?: { httpMetadata?: { contentType?: string } },
    ) {
      let body: ArrayBuffer;
      if (value instanceof ArrayBuffer) {
        body = value;
      } else if (ArrayBuffer.isView(value)) {
        body = value.buffer.slice(
          value.byteOffset,
          value.byteOffset + value.byteLength,
        ) as ArrayBuffer;
      } else if (typeof value === "string") {
        body = new TextEncoder().encode(value).buffer as ArrayBuffer;
      } else {
        body = await value.arrayBuffer();
      }
      store.set(key, {
        body,
        contentType: options?.httpMetadata?.contentType || "application/octet-stream",
      });
      return {};
    },
    async get(key: string, options?: { range?: Headers | { offset?: number; length?: number; suffix?: number } }) {
      const obj = store.get(key);
      if (!obj) return null;
      const size = obj.body.byteLength;
      const slice = mockByteRange(size, options?.range);
      const body = slice ? obj.body.slice(slice.offset, slice.offset + slice.length) : obj.body;
      return {
        body,
        size,
        range: slice ?? undefined,
        httpMetadata: { contentType: obj.contentType },
        arrayBuffer: async () => body,
        writeHttpMetadata(headers: Headers) {
          headers.set("Content-Type", obj.contentType);
        },
      };
    },
    async delete(keys: string | string[]) {
      for (const key of Array.isArray(keys) ? keys : [keys]) store.delete(key);
    },
    async head(key: string) {
      const obj = store.get(key);
      if (!obj) return null;
      return {
        size: obj.body.byteLength,
        httpMetadata: { contentType: obj.contentType },
      };
    },
    async list(options?: { prefix?: string; cursor?: string; limit?: number }) {
      const prefix = options?.prefix ?? "";
      const keys = [...store.keys()].filter((key) => key.startsWith(prefix)).sort();
      return {
        objects: keys.map((key) => ({
          key,
          size: store.get(key)?.body.byteLength ?? 0,
        })),
        truncated: false,
        cursor: undefined,
        delimitedPrefixes: [],
      };
    },
  };
  return { store, bucket: bucket as unknown as R2Bucket };
}

export function createMockDb(user: UserRow, sessionId: string): D1Database {
  return {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async first() {
              if (sql.includes("FROM sessions") && args[0] === sessionId) {
                return user;
              }
              // Quota logic has its own SQLite-backed tests; here every upload fits.
              if (sql.includes("INSERT INTO upload_usage")) {
                return { bytes: Number(args[2]) };
              }
              return null;
            },
            async all() {
              return { results: [] };
            },
            async run() {
              return { success: true };
            },
          };
        },
      };
    },
  } as unknown as D1Database;
}

export function createEnv(overrides: Partial<Env> = {}): Env {
  const { bucket } = createMockR2();
  return {
    DB: createMockDb(TEST_USER, TEST_SESSION_ID),
    MEDIA: bucket,
    GITHUB_CLIENT_ID: "",
    GITHUB_CLIENT_SECRET: "",
    GITHUB_ORG: "DigiSavvy-Inc",
    GITHUB_ADMINS: "tester",
    ENCRYPTION_KEY: TEST_SECRET,
    SESSION_SECRET: "session-secret",
    SESSION_TTL_SECONDS: "604800",
    ...overrides,
  };
}
