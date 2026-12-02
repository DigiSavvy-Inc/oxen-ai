export type { GenerationMode } from "./model-modes";

export type Env = {
  DB: D1Database;
  MEDIA: R2Bucket;
  IMAGES?: ImagesBinding;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  GITHUB_ORG: string;
  GITHUB_ADMINS: string;
  ENCRYPTION_KEY: string;
  SESSION_SECRET: string;
  /** HMAC key for signed /api/media URLs. Separate from ENCRYPTION_KEY so each rotates alone. */
  MEDIA_SIGNING_KEY?: string;
  SESSION_TTL_SECONDS: string;
  PUBLIC_BASE_URL?: string;
  /** Local-only: `gh auth token`. Used when no OAuth app is configured. */
  GH_TOKEN?: string;
  /** Web Push VAPID public key (URL-safe base64). Set as a deploy-time var. */
  VAPID_PUBLIC_KEY?: string;
  /** Web Push VAPID private key. Set with `wrangler secret put`, never commit. */
  VAPID_PRIVATE_KEY?: string;
  /** Optional `mailto:` or HTTPS origin for VAPID. */
  VAPID_SUBJECT?: string;
  /** Buy Credits link. Defaults to the DigiSavvy Oxen billing page. */
  OXEN_BILLING_URL?: string;
  /** SHA-256 (hex) of the QA sign-in secret. Unset means QA sign-in is off. See worker/qa-login.ts. */
  QA_LOGIN_SHA256?: string;
  /** Durable Object that runs VideoRouter image and audio calls away from the request (#94). */
  INLINE_RUNNER?: DurableObjectNamespace;
};

export type UserRow = {
  id: string;
  github_id: number;
  login: string;
  name: string | null;
  avatar_url: string | null;
  oxen_key_ciphertext: string | null;
  oxen_key_iv: string | null;
  created_at: number;
  updated_at: number;
};

export type SessionUser = {
  id: string;
  login: string;
  name: string | null;
  avatarUrl: string | null;
  isAdmin: boolean;
  hasOxenKey: boolean;
};
