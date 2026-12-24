import { Hono } from "hono";
import type { Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import {
  SESSION_COOKIE,
  clearOxenKey,
  createSession,
  deleteSession,
  deleteSessionsForAllowlistLogin,
  exchangeGithubCode,
  fetchGithubUser,
  getOxenKey,
  OxenKeySealError,
  readOxenKey,
  getSessionId,
  isLoopbackHost,
  isNumericAdminEntry,
  loadAuthorizedUser,
  oauthConfigured,
  saveOxenKey,
  sealGithubToken,
  sessionCookieOptions,
  toSessionUser,
  upsertUser,
  userHasAccess,
} from "./auth";
import {
  NATIVE_COOKIE,
  NATIVE_HEADER,
  NATIVE_SCHEME,
  openHandoff,
  parseNativeChallenge,
  sealHandoff,
} from "./native-auth";
import {
  QA_GITHUB_ID,
  QA_HEADER,
  QA_LOGIN,
  QA_NAME,
  QA_SESSION_TTL_SECONDS,
  qaAttemptAllowed,
  qaLoginHash,
  qaSecretMatches,
} from "./qa-login";
import { creditBalanceResponse, fetchOxenCredits, OXEN_BILLING_URL } from "./credits";
import {
  authenticateBearer,
  capExceededMessage,
  tokenRunCents,
  createToken,
  listTokens,
  releaseSpend,
  reserveSpend,
  revokeToken,
  spentTodayCents,
  tokenSummary,
  utcDay,
  TOKEN_CAP_MAX_USD,
  TOKEN_CAP_MIN_USD,
  TOKEN_MAX_LIVE,
  TOKEN_NAME_MAX,
  type ApiTokenFailure,
  type SignedInToken,
} from "./api-tokens";
import { TOKEN_SCOPE_DENIED, tokenMayCall } from "./api-scope";
import { resolvePromptNames } from "./api-names";
import { estimateGenerationCost } from "./pricing";
import {
  buildReferenceMediaUrl,
  displayStoredMediaUrl,
  guessMediaContentType,
  isUnsatisfiableRangeError,
  mediaRangeRequestHeaders,
  mediaServeDisposition,
  mediaSignatureState,
  mediaSigningSecret,
  putMediaObject,
  servedByteRange,
  sniffSafeMediaType,
} from "./media";
import { SEEDANCE_IMAGE_RATIO } from "./image-frame";
import {
  collectOxenRefs,
  OxenMediaInlineError,
  renewStudioMediaUrl,
  resolveRefsForOxen,
  StudioMediaRefRejected,
} from "./oxen-refs";
import {
  buildEnqueuePayload,
  completeChat,
  draftMetaFromParams,
  extractDraftMeta,
  favoriteModel,
  filterModelsForMode,
  getModel,
  mergeDraftIntoParams,
  normalizeMultiPrompt,
  isD1TooBig,
  isMediaGenerationModel,
  listFavoriteModels,
  OxenApiError,
  listModels,
  listQueue,
  mergeMissingFeaturedModels,
  notePollFailure,
  pollErrorMessage,
  presentGenerationError,
  resetPollFailures,
  searchModels,
  shouldPersistPollFailure,
  unfavoriteModel,
  unionModelsById,
  type OxenModel,
} from "./oxen";
import {
  asSingleString,
  asStringList,
  clampDuration,
  clampNumericControl,
  imageSlotRequired,
  lockedResolution,
  mapMediaUrls,
  modelControlsOrEmpty,
  parseGenerationListScope,
  showGetLastFrame,
  lockedAspectRatio,
  lockedDuration,
  seedanceReferenceVideoRatio,
  pickCompatible,
  referenceTaskMissingVideoMessage,
  referenceTaskNeedsVideo,
  explicitBoolean,
  resolveModeration,
  resolveSafetyChecker,
  resolveSafetyTolerance,
  resolutionPayloadFields,
  unsupportedReferenceMessage,
  videoSlotRequired,
  type GenerationListScope,
} from "./schema";
import {
  captureLastFrameRequested,
  generationParamsForStorage,
  rejectLastFrameUpload,
  sniffImageContentType,
} from "./last-frame";
import {
  acceptGalleryItems,
  acceptGalleryName,
  deleteGallery,
  getGallery,
  GalleryRejected,
  ownedMediaKey,
  saveGallery,
} from "./galleries";
import {
  collectionAssets,
  collectionExists,
  createCollection,
  deleteCollection,
  fileGallery,
  getCollection,
  listCollections,
  orderCollectionGalleries,
  orderCollections,
  parseCollectionAssetsQuery,
  updateCollection,
  type CollectionFailure,
} from "./collections";
import { deleteGalleryFiles, parseGalleryFileKeys } from "./gallery-delete";
import { COLLECTION_MAX_PER_PROFILE, COLLECTION_NAME_MAX, GALLERY_MAX_ITEMS } from "./gallery-limits";
import { presentGallery, presentGalleryList } from "./gallery-present";
import {
  appendSlotFiles,
  createSlot,
  deleteSlot,
  getSlot,
  listSlots,
  saveProjectSlotsAsGallery,
  saveSlotAsGallery,
  SlotRejected,
  updateSlot,
} from "./slots";
import { acceptProjectBudget, acceptProjectCast } from "./project-cast";
import { referenceModels } from "./reference-models";
import {
  acceptProjectName,
  acceptProjectPrompt,
  acceptStyleBody,
  acceptStyleName,
  createProject,
  createShare,
  createStyle,
  deleteProject,
  deleteStyle,
  getProject,
  listProjects,
  listStyles,
  ownsProject,
  projectProfileId,
  readShare,
  revokeShare,
  saveProjectDraft,
  shareExpiresAt,
  updateProject,
  updateStyle,
} from "./projects";
import { acceptComposerDefaults, acceptComposerDraft } from "./project-draft";
import { hostFromParams, mergeStudioCost, mergeStudioHost, parseJobParams } from "./job-record";
import { acceptBasePrompt, acceptJobCost, acceptJobRefs, listProjectJobs, loadProjectSpend } from "./project-jobs";
import { acceptAssignProjectId, assignGenerationsToProject, projectAssignable } from "./generation-project";
import { acceptAppliedLooks, acceptLookGroup, acceptLookIds, looksFromParams } from "./looks";
import {
  createProjectPrompt,
  deleteProjectPrompt,
  listProjectPrompts,
  reorderProjectPrompts,
  updateProjectPrompt,
  type ProjectPromptFailure,
} from "./project-prompt-store";
import {
  acceptAppliedPrompts,
  acceptPromptIds,
  PROJECT_PROMPT_MAX,
  PROJECT_PROMPT_NAME_MAX,
  PROJECT_PROMPTS_MAX,
  promptsFromParams,
} from "./project-prompts";
import { parseServedThumbWidth, resizeServedImage } from "./gallery-thumbs";
import {
  deleteSavedPrompt,
  listSavedPrompts,
  saveSavedPrompt,
  updateSavedPrompt,
} from "./saved-prompts";
import { parseTagList } from "./tags";
import { createImageThumbnail, isRasterImage } from "./thumbs";
import {
  activateProfile,
  createProfile,
  deleteProfile,
  ensureDefaultProfile,
  ownsProfile,
  profileState,
  renameProfile,
  stampGenerationProfile,
  type ProfileFailure,
} from "./profiles";
import {
  backfillMissingThumbnails,
  BULK_DELETE_MAX_IDS,
  deleteAllUserMedia,
  deleteFailedGenerations,
  deleteStoredMedia,
  findOwnedGenerations,
  parseBulkDeleteIds,
  parseCleanupAction,
  parseFromOxenFlag,
  removeStudioGeneration,
  removeStudioGenerations,
} from "./library";
import { chatReplyText, chatUsageCost, sanitizeChatRequest } from "./chat";
import { GENERATION_MODES } from "./model-modes";
import { flux3VideoModel } from "./flux-video";
import { seedAudioModel } from "./seed-audio";
import type { Env, GenerationMode, SessionUser, UserRow } from "./types";
import {
  acceptProviderId,
  acceptProviderSettings,
  getProvider,
  inlineJobId,
  partialEnqueueMessage,
  PROVIDER_LABELS,
  ProviderApiError,
  ProviderPartialEnqueue,
  rowProviderId,
  type DownloadedResult,
  type Provider,
  type ProviderEnqueued,
  type ProviderId,
  type ProviderJob,
  type ProviderQuote,
  type ProviderRun,
  type ProviderSettings,
} from "./providers";
import { oxenChargedUsd } from "./providers/oxen";
import {
  clearProviderKey,
  isMissingProviderSchema,
  listUserProviders,
  getProviderKey,
  providerKeyResolver,
  readProviderKey,
  readProviderSettings,
  saveProviderKey,
  saveProviderSettings,
} from "./providers/keys";
import {
  providerJobFromBody,
  providerJobRecord,
  providerJobRefCount,
  type ProviderRequestBody,
} from "./providers/job";
import { multiplyQuote, VIDEOROUTER_KEY_PREFIX } from "./providers/videorouter";
import {
  libraryCountSql,
  libraryFacetsFromRows,
  libraryFacetsSql,
  libraryListSql,
  parseLibraryPage,
  userTagsSql,
  type LibraryFacetModel,
} from "./library-page";
import { getStudioSettings, saveStudioSettings } from "./user-settings";
import { reserveUploadBytes } from "./upload-quota";
import {
  acceptLogoBytes,
  INSTANCE_LOGO_KEY,
  normalizeSiteName,
  readInstanceBranding,
  saveInstanceBranding,
  saveInstanceLogo,
} from "./branding";
import { frameLogoPng } from "./logo-frame";
import {
  deletePushSubscription,
  notifyGenerationComplete,
  parsePushSubscription,
  savePushSubscription,
  userHasPushSubscription,
  vapidConfigured,
} from "./push";

type Variables = {
  user: UserRow;
  sessionUser: SessionUser;
  /** Set only for a request signed in with an API token. */
  apiToken: SignedInToken | undefined;
  /** The X-Studio-Profile a token request chose, already checked against the owner. */
  profileOverride: string | undefined;
};

const app = new Hono<{ Bindings: Env; Variables: Variables }>();

const MODE_META: Record<
  Exclude<GenerationMode, "chat">,
  { mediaType: "image" | "video" | "audio"; needsImage?: boolean; needsVideo?: boolean }
> = {
  "text-to-image": { mediaType: "image" },
  "image-to-image": { mediaType: "image", needsImage: true },
  "text-to-video": { mediaType: "video" },
  "reference-to-video": { mediaType: "video", needsImage: true },
  "video-to-video": { mediaType: "video", needsVideo: true },
  "text-to-audio": { mediaType: "audio" },
};

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    const message = err.message || "Request failed";
    return c.json({ error: message }, err.status);
  }
  if (err instanceof OxenApiError) {
    return c.json({ error: err.message || "Oxen request failed" }, 502);
  }
  if (err instanceof ProviderApiError) {
    return c.json({ error: err.message || "Provider request failed" }, 502);
  }
  // Internal errors (D1, R2, GitHub) can carry schema or infrastructure detail. Log it
  // with a short reference and give the browser only the reference.
  const ref = crypto.randomUUID().slice(0, 8);
  console.error(`internal error ${ref}`, err);
  return c.json({ error: `Something went wrong (ref ${ref})` }, 500);
});

// API responses never need to run script or be framed. A locked-down CSP means media
// served from /api/media renders as a document with no script, even if mislabeled.
// Static assets get the app CSP from public/_headers.
app.use("/api/*", async (c, next) => {
  await next();
  const headers = c.res.headers;
  headers.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self'; frame-ancestors 'none'");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Strict-Transport-Security", "max-age=31536000");
});

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// SameSite=Lax still sends the session cookie from other *.digisavvy.dev subdomains,
// and c.req.json() parses text/plain bodies, so browser writes must come from Studio.
// Requests without an Origin header (curl, server-to-server) are not browser CSRF.
app.use("/api/*", async (c, next) => {
  if (UNSAFE_METHODS.has(c.req.method)) {
    const origin = c.req.header("Origin");
    if (origin && origin !== new URL(c.req.url).origin && origin !== publicOrigin(c)) {
      throw new HTTPException(403, { message: "Cross-origin request blocked" });
    }
  }
  await next();
});

/** Header a token request may send to work in one of the owner's profiles for that request. */
const PROFILE_HEADER = "X-Studio-Profile";

/** The token from `Authorization: Bearer …`, or null when there is no bearer header. */
function bearerToken(header: string | undefined): string | null {
  const match = header?.match(/^Bearer(?:\s+(\S*))?\s*$/i);
  return match ? (match[1] ?? "") : null;
}

// API tokens (#78). A token is read only when there is no session cookie, so a cookie always
// wins. A signed-in token request is checked against worker/api-scope.ts here, once, before
// any route runs.
app.use("/api/*", async (c, next) => {
  const presented = bearerToken(c.req.header("Authorization"));
  if (presented === null || getSessionId(c.req.header("Cookie"))) {
    await next();
    return;
  }
  const ip = c.req.header("CF-Connecting-IP")?.trim() || "unknown";
  const result = await authenticateBearer(c.env, presented, ip);
  if (!result.ok) {
    throw new HTTPException(result.status, { message: result.message });
  }
  if (!tokenMayCall(c.req.method, c.req.path)) {
    throw new HTTPException(403, { message: TOKEN_SCOPE_DENIED });
  }
  const requested = c.req.header(PROFILE_HEADER)?.trim();
  if (requested && !(await ownsProfile(c.env.DB, result.user.id, requested))) {
    throw new HTTPException(400, { message: "Profile not found" });
  }
  c.set("user", result.user);
  c.set("sessionUser", toSessionUser(result.user, c.env));
  c.set("apiToken", result.token);
  // A token always works in exactly one profile: the one it named, or else the active one.
  c.set("profileOverride", requested || ((await ensureDefaultProfile(c.env.DB, result.user.id)) ?? undefined));
  await next();
});

async function requireUser(c: Context<{ Bindings: Env; Variables: Variables }>): Promise<UserRow> {
  const sessionId = getSessionId(c.req.header("Cookie"));
  if (!sessionId) {
    // Signed in by the token middleware above, which runs only when there is no cookie.
    if (c.get("apiToken")) return c.get("user");
    throw new HTTPException(401, { message: "Unauthorized" });
  }
  const user = await loadAuthorizedUser(c.env, sessionId);
  if (!user) {
    throw new HTTPException(401, { message: "Unauthorized" });
  }
  c.set("user", user);
  c.set("sessionUser", toSessionUser(user, c.env));
  return user;
}

/** A browser session only: an API token can never reach routes that manage tokens. */
async function requireSessionUser(c: Context<{ Bindings: Env; Variables: Variables }>): Promise<UserRow> {
  if (c.get("apiToken")) {
    throw new HTTPException(403, { message: TOKEN_SCOPE_DENIED });
  }
  return requireUser(c);
}

/**
 * The profile this request works in: the X-Studio-Profile a token request named, or else the
 * account's active profile. Never changes the active profile.
 */
async function requestProfile(
  c: Context<{ Bindings: Env; Variables: Variables }>,
  user: UserRow,
): Promise<string | null> {
  return c.get("profileOverride") ?? ensureDefaultProfile(c.env.DB, user.id);
}

/**
 * True when this is a token request and the row is on a profile other than the one the token
 * is working in (X-Studio-Profile, or the active profile without it). Routes that look a row
 * up by id answer "not found" then, so a token can neither read nor change another profile's
 * galleries, projects, or generations. Cookie requests are unchanged.
 */
function outsideRequestProfile(
  c: Context<{ Bindings: Env; Variables: Variables }>,
  rowProfileId: string | null | undefined,
): boolean {
  const chosen = c.get("profileOverride");
  return chosen !== undefined && (rowProfileId ?? null) !== chosen;
}

/** A token request with X-Studio-Profile reaches only that profile's projects. */
async function assertProjectInRequestProfile(
  c: Context<{ Bindings: Env; Variables: Variables }>,
  userId: string,
  projectId: string,
): Promise<void> {
  if (c.get("profileOverride") === undefined) return;
  if (outsideRequestProfile(c, await projectProfileId(c.env.DB, userId, projectId))) {
    throw new HTTPException(404, { message: "Project not found" });
  }
}

function requireAdmin(sessionUser: SessionUser) {
  if (!sessionUser.isAdmin) {
    throw new HTTPException(403, { message: "Admin only" });
  }
}

async function requireOxenKey(user: UserRow, env: Env): Promise<string> {
  const { key, unreadable } = await readOxenKey(user, env.ENCRYPTION_KEY);
  if (!key) {
    throw new HTTPException(400, {
      message: unreadable
        ? "Your saved Oxen API key can't be read. Re-enter it in Settings."
        : "Add your Oxen API key in Settings before generating",
    });
  }
  return key;
}

/** The caller's key for a provider other than Oxen, or a 400 that says to add it in Settings. */
async function requireProviderKey(env: Env, user: UserRow, providerId: ProviderId): Promise<string> {
  const provider = getProvider(providerId);
  const { key, unreadable } = await readProviderKey(env.DB, user, providerId, env.ENCRYPTION_KEY);
  if (!key) {
    throw new HTTPException(400, {
      message: unreadable
        ? `Your saved ${provider.label} API key can't be read. Re-enter it in Settings.`
        : `Add your ${provider.label} API key in Settings first`,
    });
  }
  return key;
}

function publicOrigin(c: { req: { url: string }; env: Env }): string {
  if (c.env.PUBLIC_BASE_URL) return c.env.PUBLIC_BASE_URL.replace(/\/$/, "");
  return new URL(c.req.url).origin;
}

function isSecureRequest(c: { req: { url: string }; env: Env }): boolean {
  return publicOrigin(c).startsWith("https://");
}

/**
 * Last step of every sign-in. The browser gets the session cookie; the Mac app gets a
 * short-lived code to trade for one, because the cookie has to land in its own jar.
 */
async function completeSignIn(
  c: Context<{ Bindings: Env; Variables: Variables }>,
  userId: string,
  githubToken: string,
  nativeChallenge: string | null,
) {
  const sealed = await sealGithubToken(githubToken, c.env.ENCRYPTION_KEY);
  if (nativeChallenge) {
    if (!c.env.ENCRYPTION_KEY?.trim()) {
      throw new HTTPException(500, { message: "ENCRYPTION_KEY is not configured" });
    }
    const code = await sealHandoff(
      { userId, github: sealed, challenge: nativeChallenge },
      c.env.ENCRYPTION_KEY,
    );
    return c.redirect(`${NATIVE_SCHEME}://auth?code=${encodeURIComponent(code)}`);
  }
  const ttl = Number(c.env.SESSION_TTL_SECONDS || 604800);
  const sessionId = await createSession(c.env.DB, userId, ttl, sealed);
  setCookie(c, SESSION_COOKIE, sessionId, sessionCookieOptions(ttl, isSecureRequest(c)));
  return c.redirect("/");
}

async function signInWithLocalGithub(
  c: Context<{ Bindings: Env; Variables: Variables }>,
  nativeChallenge: string | null,
) {
  const host = new URL(c.req.url).hostname;
  if (!isLoopbackHost(host)) {
    throw new HTTPException(500, {
      message: "GitHub OAuth is not configured. Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET.",
    });
  }
  const token = c.env.GH_TOKEN?.trim();
  if (!token) {
    return c.html(
      `<!doctype html><html><body style="font-family:system-ui;background:#f6f5f2;color:#1c1b19;padding:3rem;max-width:40rem">
        <h1>GitHub sign-in isn’t set up</h1>
        <p>There is no OAuth app yet, so GitHub returns a 404 for a placeholder client id.</p>
        <p>For local use, run <code>gh auth login</code>, then restart the dev server so <code>GH_TOKEN</code> is available.</p>
        <p><a href="/" style="color:#1d4e89">Back</a></p>
      </body></html>`,
      500,
    );
  }

  const ghUser = await fetchGithubUser(token);
  const access = await userHasAccess(c.env.DB, ghUser, token, c.env);
  if (!access.allowed) {
    return c.html(
      `<!doctype html><html><body style="font-family:system-ui;background:#f6f5f2;color:#1c1b19;padding:3rem">
        <h1>Access denied</h1>
        <p>${access.reason ?? "You are not allowed to use Oxen Studio."}</p>
        <p>Add <strong>${ghUser.login}</strong> to <code>GITHUB_ADMINS</code> in <code>.dev.vars</code>.</p>
        <p><a href="/" style="color:#1d4e89">Back</a></p>
      </body></html>`,
      403,
    );
  }

  const user = await upsertUser(c.env.DB, {
    githubId: ghUser.id,
    login: ghUser.login,
    name: ghUser.name,
    avatarUrl: ghUser.avatar_url,
  });
  return completeSignIn(c, user.id, token, nativeChallenge);
}

function fallbackModels(mode: GenerationMode): OxenModel[] {
  const catalog: Record<GenerationMode, OxenModel[]> = {
    "text-to-image": [
      {
        id: "black-forest-labs-flux-2-klein-4b",
        display_name: "FLUX.2 Klein 4B",
        endpoint: "/images/generate",
        capabilities: { input: ["text"], output: ["image"] },
      },
      {
        id: "gpt-image-2-5-flare",
        display_name: "GPT Image 2.5 Flare",
        endpoint: "/images/edit",
        capabilities: { input: ["text", "image"], output: ["image"] },
      },
      {
        id: "gpt-image-2-5-sunburst",
        display_name: "GPT Image 2.5 Sunburst",
        endpoint: "/images/edit",
        capabilities: { input: ["text", "image"], output: ["image"] },
      },
      {
        id: "bytedance-seedream-5-lite",
        display_name: "Seedream 5.0 Lite",
        endpoint: "/images/edit",
        capabilities: { input: ["text", "image"], output: ["image"] },
      },
      {
        id: "bytedance-seedream-5-pro",
        display_name: "Seedream 5.0 Pro",
        endpoint: "/images/edit",
        capabilities: { input: ["text", "image"], output: ["image"] },
      },
      {
        id: "bytedance-seedream-5-0-lite",
        display_name: "Seedream 5.0 Lite",
        endpoint: "/images/generate",
        capabilities: { input: ["text"], output: ["image"] },
      },
      {
        id: "bytedance-seedream-5-0-pro",
        display_name: "Seedream 5.0 Pro",
        endpoint: "/images/generate",
        capabilities: { input: ["text"], output: ["image"] },
      },
    ],
    "image-to-image": [
      {
        id: "qwen-image-edit",
        display_name: "Qwen Image Edit",
        endpoint: "/images/edit",
        capabilities: { input: ["text", "image"], output: ["image"] },
      },
      {
        id: "bytedance-seedream-5-lite",
        display_name: "Seedream 5.0 Lite",
        endpoint: "/images/edit",
        capabilities: { input: ["text", "image"], output: ["image"] },
      },
      {
        id: "bytedance-seedream-5-pro",
        display_name: "Seedream 5.0 Pro",
        endpoint: "/images/edit",
        capabilities: { input: ["text", "image"], output: ["image"] },
      },
      {
        id: "gpt-image-2-5-flare",
        display_name: "GPT Image 2.5 Flare",
        endpoint: "/images/edit",
        capabilities: { input: ["text", "image"], output: ["image"] },
      },
      {
        id: "gpt-image-2-5-sunburst",
        display_name: "GPT Image 2.5 Sunburst",
        endpoint: "/images/edit",
        capabilities: { input: ["text", "image"], output: ["image"] },
      },
    ],
    "text-to-video": [
      {
        id: "kling-video-v2-6-pro-text-to-video",
        display_name: "Kling v2.6 Pro Text-to-Video",
        endpoint: "/videos/generate",
        capabilities: { input: ["text"], output: ["video"] },
      },
      {
        id: "bytedance-seedance-2-5-text-to-video",
        display_name: "Seedance 2.5 Text-to-Video",
        endpoint: "/videos/generate",
        capabilities: { input: ["text"], output: ["video"] },
      },
      {
        id: "wan-3-0",
        display_name: "Wan 3.0",
        endpoint: "/videos/generate",
        capabilities: { input: ["text"], output: ["video"] },
      },
      flux3VideoModel,
    ],
    "reference-to-video": [
      {
        id: "kling-video-o3-pro-reference-to-video",
        display_name: "Kling O3 Pro Reference-to-Video",
        endpoint: "/videos/generate",
        capabilities: { input: ["text", "image"], output: ["video"] },
      },
      {
        id: "bytedance-seedance-2-0-reference-to-video",
        display_name: "Seedance 2.0 Reference-to-Video",
        endpoint: "/videos/generate",
        capabilities: { input: ["text", "image"], output: ["video"] },
      },
      {
        id: "kling-video-v2-6-pro-image-to-video",
        display_name: "Kling v2.6 Pro Image-to-Video",
        endpoint: "/videos/generate",
        capabilities: { input: ["text", "image"], output: ["video"] },
      },
      {
        id: "bytedance-seedance-2-5-image-to-video",
        display_name: "Seedance 2.5 Image-to-Video",
        endpoint: "/videos/generate",
        capabilities: { input: ["text", "image"], output: ["video"] },
      },
      {
        id: "bytedance-seedance-2-5-reference-to-video",
        display_name: "Seedance 2.5 Reference-to-Video",
        endpoint: "/videos/generate",
        capabilities: { input: ["text", "image", "video", "audio"], output: ["video"] },
      },
      {
        id: "kling-video-v3-pro-motion-control",
        display_name: "Kling 3.0 Pro Motion Control",
        endpoint: "/videos/generate",
        capabilities: { input: ["text", "image", "video"], output: ["video"] },
      },
      {
        id: "wan-3-0",
        display_name: "Wan 3.0",
        endpoint: "/videos/generate",
        capabilities: { input: ["text"], output: ["video"] },
      },
      {
        id: "wan-3-0-prime",
        display_name: "Wan 3.0 Prime",
        endpoint: "/videos/generate",
        capabilities: { input: ["text", "image"], output: ["video"] },
      },
      flux3VideoModel,
    ],
    "video-to-video": [
      {
        id: "kling-video-o3-pro-video-to-video-edit",
        display_name: "Kling O3 Pro Video-to-Video Edit",
        endpoint: "/videos/generate",
        capabilities: { input: ["text", "video", "image"], output: ["video"] },
      },
      {
        id: "bytedance-seedance-2-5-reference-to-video",
        display_name: "Seedance 2.5 Reference-to-Video",
        endpoint: "/videos/generate",
        capabilities: { input: ["text", "image", "video", "audio"], output: ["video"] },
      },
      {
        id: "kling-video-v3-pro-motion-control",
        display_name: "Kling 3.0 Pro Motion Control",
        endpoint: "/videos/generate",
        capabilities: { input: ["text", "image", "video"], output: ["video"] },
      },
      flux3VideoModel,
    ],
    "text-to-audio": [seedAudioModel],
    chat: [],
  };
  return catalog[mode];
}

function featuredVideoFallbacks(mode: GenerationMode): OxenModel[] {
  const featured = new Set([
    "bytedance-seedance-2-5-text-to-video",
    "bytedance-seedance-2-5-image-to-video",
    "bytedance-seedance-2-5-reference-to-video",
    "kling-video-v3-pro-motion-control",
    "wan-3-0",
    "wan-3-0-prime",
    "flux-3-video",
  ]);
  return fallbackModels(mode).filter((model) => featured.has(model.id));
}

function fallbackModelsFor(mode: GenerationMode | null): OxenModel[] {
  if (mode) return fallbackModels(mode);
  return GENERATION_MODES.reduce(
    (models, item) => unionModelsById(models, fallbackModels(item)),
    [] as OxenModel[],
  );
}

function catalogForMode(all: OxenModel[], mode: GenerationMode | null): OxenModel[] {
  if (!mode) return all.filter(isMediaGenerationModel);
  return unionModelsById(filterModelsForMode(all, mode), featuredVideoFallbacks(mode));
}

type GenerationRow = {
  id: string;
  user_id?: string;
  /** The remote job id for every provider, not only Oxen (see migrations/0035_providers.sql). */
  oxen_generation_id: string;
  /** Missing before migration 0035; read through rowProviderId, which treats that as Oxen. */
  provider?: string | null;
  actual_cost_usd?: number | null;
  mode: string;
  model: string;
  prompt: string | null;
  status: string;
  media_type: string | null;
  result_url: string | null;
  result_key?: string | null;
  thumb_key?: string | null;
  last_frame_key?: string | null;
  params_json?: string | null;
  error_message: string | null;
  batch_id?: string | null;
  profile_id?: string | null;
  project_id?: string | null;
  created_at: number;
  updated_at: number;
};

async function displayResultUrl(
  env: Env,
  resultKey: string | null | undefined,
  resultUrl: string | null,
): Promise<string | null> {
  return displayStoredMediaUrl(env, resultKey, resultUrl);
}

function toGenerationJson(
  row: GenerationRow,
  resultUrl: string | null,
  extras?: {
    status?: string;
    errorMessage?: string | null;
    updatedAt?: number;
    enqueuedAt?: number | null;
    startedAt?: number | null;
    etaSeconds?: number | null;
    progress?: number | null;
    typicalSeconds?: number | null;
    tags?: string[];
    thumbUrl?: string | null;
    lastFrameUrl?: string | null;
    resultKey?: string | null;
    actualCostUsd?: number | null;
  },
) {
  return {
    id: row.id,
    oxenGenerationId: row.oxen_generation_id,
    provider: rowProviderId(row),
    /** The host a routing provider ran the job on, when it reported one. */
    providerHost: hostFromParams(row.params_json),
    actualCostUsd:
      extras?.actualCostUsd !== undefined ? extras.actualCostUsd : (row.actual_cost_usd ?? null),
    mode: row.mode,
    model: row.model,
    prompt: row.prompt,
    status: extras?.status ?? row.status,
    mediaType: row.media_type,
    resultUrl,
    resultKey: extras?.resultKey ?? row.result_key ?? null,
    thumbUrl: extras?.thumbUrl ?? null,
    captureLastFrame: captureLastFrameRequested(row.params_json),
    lastFrameUrl: extras?.lastFrameUrl ?? null,
    errorMessage: presentGenerationError(
      extras?.errorMessage === undefined ? row.error_message : extras.errorMessage,
    ),
    batchId: row.batch_id ?? null,
    createdAt: row.created_at,
    updatedAt: extras?.updatedAt ?? row.updated_at,
    enqueuedAt: extras?.enqueuedAt ?? null,
    startedAt: extras?.startedAt ?? null,
    etaSeconds: extras?.etaSeconds ?? null,
    progress: extras?.progress ?? null,
    typicalSeconds: extras?.typicalSeconds ?? null,
    tags: extras?.tags ?? [],
    profileId: row.profile_id ?? null,
    projectId: row.project_id ?? null,
    draftTaskId: draftMetaFromParams(row.params_json)?.draftTaskId ?? null,
    draftExpiresAt: draftMetaFromParams(row.params_json)?.draftExpiresAt ?? null,
    looks: looksFromParams(row.params_json),
    prompts: promptsFromParams(row.params_json),
    writtenPrompt: acceptBasePrompt(parseJobParams(row.params_json)?.studio_prompt),
  };
}

function shouldPollOxen(
  status: string,
  resultUrl: string | null,
  resultKey: string | null | undefined,
  pollActive: boolean,
): boolean {
  if (status === "failed" || status === "cancelled") return false;
  if (status === "succeeded") return !resultUrl && !resultKey;
  return pollActive;
}

async function tagsByGeneration(
  env: Env,
  userId: string,
  generationIds?: string[],
): Promise<Map<string, string[]>> {
  if (generationIds && generationIds.length === 0) return new Map();
  try {
    const rows =
      generationIds && generationIds.length > 0
        ? await env.DB.prepare(
            `SELECT generation_id as generationId, tag
             FROM generation_tags
             WHERE user_id = ? AND generation_id IN (${generationIds.map(() => "?").join(",")})
             ORDER BY created_at ASC`,
          )
            .bind(userId, ...generationIds)
            .all<{ generationId: string; tag: string }>()
        : await env.DB.prepare(
            `SELECT generation_id as generationId, tag
             FROM generation_tags
             WHERE user_id = ?
             ORDER BY created_at ASC`,
          )
            .bind(userId)
            .all<{ generationId: string; tag: string }>();
    const map = new Map<string, string[]>();
    for (const row of rows.results ?? []) {
      const list = map.get(row.generationId) ?? [];
      list.push(row.tag);
      map.set(row.generationId, list);
    }
    return map;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes("generation_tags") || message.includes("SQLITE_ERROR")) {
      console.error("generation_tags missing; apply migrations/0004_generation_tags.sql");
      return new Map();
    }
    throw err;
  }
}

async function replaceGenerationTags(
  env: Env,
  userId: string,
  generationId: string,
  tags: string[],
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const statements = [
    env.DB.prepare(`DELETE FROM generation_tags WHERE generation_id = ? AND user_id = ?`).bind(
      generationId,
      userId,
    ),
    ...tags.map((tag) =>
      env.DB.prepare(
        `INSERT INTO generation_tags (generation_id, user_id, tag, created_at) VALUES (?, ?, ?, ?)`,
      ).bind(generationId, userId, tag, now),
    ),
  ];
  await env.DB.batch(statements);
}

async function typicalWaitByMedia(
  env: Env,
  userId: string,
): Promise<Record<string, number>> {
  const rows = await env.DB.prepare(
    `SELECT media_type as mediaType, AVG(updated_at - created_at) as avgSecs
     FROM generations
     WHERE user_id = ? AND status = 'succeeded' AND media_type IN ('image', 'video', 'audio')
       AND updated_at > created_at
     GROUP BY media_type`,
  )
    .bind(userId)
    .all<{ mediaType: string; avgSecs: number }>();
  const out: Record<string, number> = {};
  for (const row of rows.results ?? []) {
    if (!row.mediaType || !Number.isFinite(row.avgSecs)) continue;
    const clamped =
      row.mediaType === "video"
        ? Math.min(900, Math.max(30, row.avgSecs))
        : Math.min(120, Math.max(5, row.avgSecs));
    out[row.mediaType] = Math.round(clamped);
  }
  return out;
}

function generationListQuery(scope: GenerationListScope, profileId?: string | null): string {
  switch (scope) {
    case "active": {
      const profile = profileId ? " AND profile_id = ?" : "";
      return `SELECT * FROM generations WHERE user_id = ?${profile} AND status NOT IN ('succeeded', 'failed', 'cancelled') ORDER BY created_at DESC LIMIT 50`;
    }
    case "library":
      throw new Error("Library lists use libraryListSql");
    default: {
      const _never: never = scope;
      throw new Error(`Unhandled generation list scope: ${_never}`);
    }
  }
}

/** One file per library open. Archiving the whole page inline held the response for minutes. */
const LIBRARY_ARCHIVE_LIMIT = 1;

async function archiveMissingLibraryResults(
  env: Env,
  userId: string,
  keyFor: ProviderKeyFor,
): Promise<void> {
  const rows = await env.DB.prepare(
    `SELECT * FROM generations
     WHERE user_id = ? AND status = 'succeeded'
       AND result_url IS NOT NULL AND (result_key IS NULL OR result_key = '')
     ORDER BY created_at DESC
     LIMIT ?`,
  )
    .bind(userId, LIBRARY_ARCHIVE_LIMIT)
    .all<GenerationRow>();
  for (const row of rows.results ?? []) {
    await syncGenerationRow(env, userId, keyFor, row, {
      persistMissing: true,
      pollActive: false,
    });
  }
}

/** Looks up the caller's key for a provider; null when there is none. */
type ProviderKeyFor = (providerId: ProviderId) => Promise<string | null>;

/** Downloads a finished result from its provider and archives it (and a thumbnail) in R2. */
async function persistProviderResult(
  env: Env,
  userId: string,
  provider: Provider,
  apiKey: string,
  resultUrl: string,
): Promise<{ resultKey: string; thumbKey: string | null; oxenUrl: string }> {
  const stored = await archiveProviderFile(env, userId, await provider.download(apiKey, resultUrl));
  return { ...stored, oxenUrl: resultUrl };
}

/** Archives a finished file (and a thumbnail) in the user's R2. */
async function archiveProviderFile(
  env: Env,
  userId: string,
  file: DownloadedResult,
): Promise<{ resultKey: string; thumbKey: string | null }> {
  const { bytes, contentType } = file;
  const { key } = await putMediaObject(env.MEDIA, bytes, contentType, `u/${userId}/results`);
  let thumbKey: string | null = null;
  const thumb = await createImageThumbnail(env.IMAGES, bytes, contentType);
  if (thumb) {
    const stored = await putMediaObject(
      env.MEDIA,
      thumb.bytes,
      thumb.contentType,
      `u/${userId}/thumbs`,
    );
    thumbKey = stored.key;
  }
  return { resultKey: key, thumbKey };
}

async function writeGenerationRow(
  env: Env,
  row: {
    id: string;
    status: string;
    resultUrl: string | null;
    resultKey: string | null;
    thumbKey: string | null;
    errorMessage: string | null;
    updatedAt: number;
    /** Set only when a provider reports a real charge. */
    actualCostUsd?: number | null;
  },
) {
  if (row.actualCostUsd != null) {
    // Rows exist only once migration 0035 is applied.
    await env.DB.prepare(
      `UPDATE generations SET status = ?, result_url = ?, result_key = ?, thumb_key = ?, error_message = ?, actual_cost_usd = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(
        row.status,
        row.resultUrl,
        row.resultKey,
        row.thumbKey,
        row.errorMessage,
        row.actualCostUsd,
        row.updatedAt,
        row.id,
      )
      .run();
    return;
  }
  try {
    await env.DB.prepare(
      `UPDATE generations SET status = ?, result_url = ?, result_key = ?, thumb_key = ?, error_message = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(
        row.status,
        row.resultUrl,
        row.resultKey,
        row.thumbKey,
        row.errorMessage,
        row.updatedAt,
        row.id,
      )
      .run();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!message.includes("thumb_key") && !message.includes("SQLITE_ERROR")) throw err;
    await env.DB.prepare(
      `UPDATE generations SET status = ?, result_url = ?, result_key = ?, error_message = ?, updated_at = ? WHERE id = ?`,
    )
      .bind(row.status, row.resultUrl, row.resultKey, row.errorMessage, row.updatedAt, row.id)
      .run();
  }
}

async function syncGenerationRow(
  env: Env,
  userId: string,
  keyFor: ProviderKeyFor,
  row: GenerationRow,
  options: {
    persistMissing: boolean;
    pollActive: boolean;
    typicalSeconds?: number | null;
    tags?: string[];
  },
) {
  const provider = getProvider(rowProviderId(row));
  let status = row.status;
  let resultUrl = row.result_url;
  let resultKey = row.result_key ?? null;
  let thumbKey = row.thumb_key ?? null;
  let errorMessage = row.error_message;
  let updatedAt = row.updated_at;
  let actualCostUsd = row.actual_cost_usd ?? null;
  let costChanged = false;
  let dirty = false;
  let remotePayload: Record<string, unknown> | null = null;
  let remoteHost: string | null = null;
  let enqueuedAt: number | null = null;
  let startedAt: number | null = null;
  let etaSeconds: number | null = null;
  let progress: number | null = null;

  const needsPoll = shouldPollOxen(status, resultUrl, resultKey, options.pollActive);
  // Finished Oxen rows skip the queue poll, but the bill lives on the details endpoint.
  const fillOxenCost =
    provider.id === "oxen" &&
    actualCostUsd == null &&
    (options.pollActive || options.persistMissing) &&
    (status === "succeeded" || status === "failed" || status === "cancelled");
  // A VideoRouter video's cost_usd often lands after the file. The job poll stops once the
  // file is saved, so a finished video with no charge is asked again. Images and audio
  // already store the charge from the call that returned the file.
  const mayFillVideoCost =
    provider.id === "videorouter" &&
    row.media_type === "video" &&
    actualCostUsd == null &&
    (options.pollActive || options.persistMissing);
  // The key is read only when this row may call its provider (a poll, archiving, or the bill).
  const apiKey =
    needsPoll || options.persistMissing || fillOxenCost || mayFillVideoCost
      ? await keyFor(provider.id)
      : null;

  let remoteFile: DownloadedResult | null = null;
  if (apiKey && needsPoll) {
    try {
      const remote = await provider.poll(apiKey, row.oxen_generation_id, { kind: row.media_type });
      resetPollFailures(row.id);
      // An inline call still in flight owns the row; writing it here could undo its result.
      if (!remote.unchanged) {
        remotePayload = remote.raw ?? null;
        remoteFile = remote.file ?? null;
        remoteHost = remote.host ?? null;
        status = remote.status || status;
        resultUrl = remote.resultUrl ?? resultUrl;
        enqueuedAt = remote.enqueuedAt ?? null;
        startedAt = remote.startedAt ?? null;
        etaSeconds = remote.etaSeconds ?? null;
        progress = remote.progress ?? null;
        if (remote.costUsd != null && remote.costUsd !== actualCostUsd) {
          actualCostUsd = remote.costUsd;
          costChanged = true;
        }
        if (status === "failed") {
          errorMessage = remote.error ?? errorMessage ?? `${provider.label} generation failed`;
        } else {
          errorMessage = remote.error;
        }
        dirty = true;
      }
    } catch (err) {
      console.error("poll error", err);
      const failures = notePollFailure(row.id);
      if (shouldPersistPollFailure(failures)) {
        errorMessage = pollErrorMessage(err);
        dirty = true;
      }
    }
  }

  // A provider that sent the file itself (a base64 image) is archived now; there is no link to
  // fetch it from later. If that fails, nothing from this poll is written: the row stays as it was
  // (still running), so the next poll fetches the finished image again and retries the copy.
  if (remoteFile && status === "succeeded" && !resultKey) {
    try {
      const stored = await archiveProviderFile(env, userId, remoteFile);
      resultKey = stored.resultKey;
      thumbKey = stored.thumbKey ?? thumbKey;
      dirty = true;
    } catch (err) {
      console.error("result persist error", err);
      status = row.status;
      resultUrl = row.result_url;
      errorMessage = row.error_message;
      actualCostUsd = row.actual_cost_usd ?? null;
      costChanged = false;
      dirty = false;
    }
  }

  if (apiKey && options.persistMissing && status === "succeeded" && resultUrl && !resultKey) {
    try {
      const persisted = await persistProviderResult(env, userId, provider, apiKey, resultUrl);
      resultKey = persisted.resultKey;
      thumbKey = persisted.thumbKey ?? thumbKey;
      resultUrl = persisted.oxenUrl;
      dirty = true;
    } catch (err) {
      console.error("result persist error", err);
    }
  }

  if (
    apiKey &&
    provider.id === "oxen" &&
    actualCostUsd == null &&
    (status === "succeeded" || status === "failed" || status === "cancelled")
  ) {
    const billed = await oxenChargedUsd(apiKey, row.oxen_generation_id, remotePayload);
    if (billed != null) {
      actualCostUsd = billed;
      costChanged = true;
      dirty = true;
    }
  }

  // The poll above already ran when the job was still open. This is the later read, once
  // the file is saved and that poll has stopped. A missing cost_usd stays unknown: the
  // quote on the row is not a charge.
  if (
    apiKey &&
    mayFillVideoCost &&
    actualCostUsd == null &&
    (status === "succeeded" || status === "failed") &&
    !needsPoll
  ) {
    try {
      const remote = await provider.poll(apiKey, row.oxen_generation_id, { kind: "video" });
      if (remote.costUsd != null && remote.costUsd !== actualCostUsd) {
        actualCostUsd = remote.costUsd;
        costChanged = true;
        dirty = true;
      }
    } catch (err) {
      console.error("videorouter cost", err instanceof Error ? err.name : "unknown");
    }
  }

  if (dirty) {
    updatedAt = Math.floor(Date.now() / 1000);
    await writeGenerationRow(env, {
      id: row.id,
      status,
      resultUrl,
      resultKey,
      thumbKey,
      errorMessage,
      updatedAt,
      actualCostUsd: costChanged ? actualCostUsd : undefined,
    });
    await notifyGenerationComplete(env, userId, row.status, {
      id: row.id,
      status,
      prompt: row.prompt,
      mediaType: row.media_type,
      errorMessage,
    });
  }

  // The host a routing provider ran the job on, recorded once with the run's bookkeeping.
  if (remoteHost) {
    const merged = mergeStudioHost(row.params_json, remoteHost);
    if (merged) {
      row.params_json = merged;
      await env.DB.prepare(`UPDATE generations SET params_json = ? WHERE id = ?`).bind(merged, row.id).run();
    }
  }

  // Draft renders are an Oxen feature; other providers' responses are never read for them.
  if (remotePayload && provider.id === "oxen") {
    const found = extractDraftMeta(remotePayload);
    if (found) {
      const merged = mergeDraftIntoParams(row.params_json, found);
      if (merged !== (row.params_json ?? "")) {
        row.params_json = merged;
        const stamped = Math.floor(Date.now() / 1000);
        await env.DB.prepare(`UPDATE generations SET params_json = ?, updated_at = ? WHERE id = ?`)
          .bind(merged, stamped, row.id)
          .run();
      }
    }
  }

  const [displayUrl, thumbUrl, lastFrameUrl] = await Promise.all([
    displayResultUrl(env, resultKey, resultUrl),
    displayStoredMediaUrl(env, thumbKey, null),
    displayStoredMediaUrl(env, row.last_frame_key, null),
  ]);
  return toGenerationJson(row, displayUrl, {
    status,
    errorMessage,
    updatedAt,
    enqueuedAt,
    startedAt,
    etaSeconds,
    progress,
    typicalSeconds: options.typicalSeconds ?? null,
    tags: options.tags ?? [],
    thumbUrl,
    lastFrameUrl,
    resultKey,
    actualCostUsd,
  });
}

app.get("/api/health", (c) => c.json({ ok: true, service: "oxen-studio" }));

app.get("/api/auth/me", async (c) => {
  try {
    const user = await requireUser(c);
    const sessionUser = c.get("sessionUser");
    const apiToken = c.get("apiToken");
    // A token request learns its own name, cap, and spend. Never the Oxen key.
    const token = apiToken ? { token: await tokenSummary(c.env.DB, apiToken) } : {};
    if (sessionUser.hasOxenKey) {
      const { unreadable } = await readOxenKey(user, c.env.ENCRYPTION_KEY);
      if (unreadable) {
        return c.json({ user: { ...sessionUser, hasOxenKey: false, oxenKeyUnreadable: true }, ...token });
      }
    }
    return c.json({ user: sessionUser, ...token });
  } catch {
    return c.json({ user: null });
  }
});

function tokenError(error: ApiTokenFailure): never {
  switch (error) {
    case "name":
      throw new HTTPException(400, { message: `A token needs a name of up to ${TOKEN_NAME_MAX} characters` });
    case "cap":
      throw new HTTPException(400, {
        message: `Set a daily cap from $${TOKEN_CAP_MIN_USD.toFixed(2)} to $${TOKEN_CAP_MAX_USD}`,
      });
    case "limit":
      throw new HTTPException(400, {
        message: `You can have ${TOKEN_MAX_LIVE} tokens. Revoke one to make another.`,
      });
    case "unavailable":
      throw new HTTPException(400, { message: "API tokens are not available yet" });
    default: {
      const _never: never = error;
      return _never;
    }
  }
}

// Token management is for the browser only: a token can never list, create, or revoke tokens.
app.get("/api/settings/tokens", async (c) => {
  const user = await requireSessionUser(c);
  return c.json(await listTokens(c.env.DB, user.id));
});

app.post("/api/settings/tokens", async (c) => {
  const user = await requireSessionUser(c);
  const body = await c.req
    .json<{ name?: unknown; dailyCapUsd?: unknown }>()
    .catch((): { name?: unknown; dailyCapUsd?: unknown } => ({}));
  const result = await createToken(c.env.DB, user.id, { name: body.name, dailyCapUsd: body.dailyCapUsd });
  if ("error" in result) tokenError(result.error);
  // The only response that ever carries the token itself.
  return c.json(result);
});

app.delete("/api/settings/tokens/:id", async (c) => {
  const user = await requireSessionUser(c);
  if (!(await revokeToken(c.env.DB, user.id, c.req.param("id")))) {
    throw new HTTPException(404, { message: "Token not found" });
  }
  return c.json({ ok: true });
});

app.get("/api/auth/config", (c) => {
  const oauth = oauthConfigured(c.env);
  const org = c.env.GITHUB_ORG?.trim() || null;
  return c.json({
    mode: oauth ? "oauth" : "local",
    org,
  });
});

app.get("/api/auth/github", async (c) => {
  // Set only when the Mac app starts the sign-in; it carries the PKCE challenge.
  const nativeChallenge = parseNativeChallenge(c.req.query("native"));
  if (!oauthConfigured(c.env)) {
    return signInWithLocalGithub(c, nativeChallenge);
  }
  const redirectUri = `${publicOrigin(c)}/api/auth/callback`;
  const state = crypto.randomUUID();
  if (nativeChallenge) {
    setCookie(c, NATIVE_COOKIE, nativeChallenge, {
      httpOnly: true,
      secure: isSecureRequest(c),
      sameSite: "Lax",
      path: "/",
      maxAge: 600,
    });
  } else {
    // An abandoned app sign-in must not hijack the next ordinary browser sign-in.
    deleteCookie(c, NATIVE_COOKIE, { path: "/" });
  }
  setCookie(c, "oauth_state", state, {
    httpOnly: true,
    secure: isSecureRequest(c),
    sameSite: "Lax",
    path: "/",
    maxAge: 600,
  });
  const url = new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", c.env.GITHUB_CLIENT_ID);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("scope", "read:user read:org");
  url.searchParams.set("state", state);
  return c.redirect(url.toString());
});

app.get("/api/auth/callback", async (c) => {
  const code = c.req.query("code");
  const state = c.req.query("state");
  const stored = getCookie(c, "oauth_state");
  deleteCookie(c, "oauth_state", { path: "/" });
  const nativeChallenge = parseNativeChallenge(getCookie(c, NATIVE_COOKIE));
  deleteCookie(c, NATIVE_COOKIE, { path: "/" });

  if (!code || !state || !stored || state !== stored) {
    throw new HTTPException(400, { message: "Invalid OAuth state" });
  }

  const redirectUri = `${publicOrigin(c)}/api/auth/callback`;
  const accessToken = await exchangeGithubCode(code, c.env, redirectUri);
  const ghUser = await fetchGithubUser(accessToken);
  const access = await userHasAccess(c.env.DB, ghUser, accessToken, c.env);
  if (!access.allowed) {
    return c.html(
      `<!doctype html><html><body style="font-family:system-ui;background:#f6f5f2;color:#1c1b19;padding:3rem">
        <h1>Access denied</h1>
        <p>${access.reason ?? "You are not allowed to use Oxen Studio."}</p>
        <p>Ask an admin to add <strong>${ghUser.login}</strong> to the allowlist, or join the ${c.env.GITHUB_ORG} org.</p>
        <p><a href="/" style="color:#1d4e89">Back</a></p>
      </body></html>`,
      403,
    );
  }

  const user = await upsertUser(c.env.DB, {
    githubId: ghUser.id,
    login: ghUser.login,
    name: ghUser.name,
    avatarUrl: ghUser.avatar_url,
  });
  return completeSignIn(c, user.id, accessToken, nativeChallenge);
});

// The Mac app trades its handoff code for the session cookie. The code is useless
// without the verifier, and the custom header keeps browsers from posting here cross-site.
app.post("/api/auth/native", async (c) => {
  if (c.req.header(NATIVE_HEADER) !== "1") {
    throw new HTTPException(403, { message: "Native sign-in only" });
  }
  const body = await c.req.json<{ code?: unknown; verifier?: unknown }>().catch(() => null);
  const handoff = await openHandoff(body?.code, body?.verifier, c.env.ENCRYPTION_KEY ?? "");
  if (!handoff) {
    throw new HTTPException(400, { message: "Sign-in expired. Try again." });
  }
  const ttl = Number(c.env.SESSION_TTL_SECONDS || 604800);
  const sessionId = await createSession(c.env.DB, handoff.userId, ttl, handoff.github);
  setCookie(c, SESSION_COOKIE, sessionId, sessionCookieOptions(ttl, isSecureRequest(c)));
  return c.json({ ok: true });
});

// Sign-in for the after-deploy browser check. Off (404) unless QA_LOGIN_SHA256 is set.
// It can only sign in the fixed QA user. See worker/qa-login.ts.
app.post("/api/auth/qa-login", async (c) => {
  if (!qaLoginHash(c.env)) {
    throw new HTTPException(404, { message: "Not found" });
  }
  if (c.req.header(QA_HEADER) !== "1") {
    throw new HTTPException(403, { message: "QA sign-in only" });
  }
  if (!(await qaAttemptAllowed(c.env.DB))) {
    throw new HTTPException(429, { message: "Too many attempts. Try again in ten minutes." });
  }
  const body = await c.req.json<{ secret?: unknown }>().catch(() => null);
  if (!(await qaSecretMatches(body?.secret, c.env))) {
    throw new HTTPException(401, { message: "Unauthorized" });
  }
  const user = await upsertUser(c.env.DB, {
    githubId: QA_GITHUB_ID,
    login: QA_LOGIN,
    name: QA_NAME,
    avatarUrl: null,
  });
  const sessionId = await createSession(c.env.DB, user.id, QA_SESSION_TTL_SECONDS, null);
  setCookie(
    c,
    SESSION_COOKIE,
    sessionId,
    sessionCookieOptions(QA_SESSION_TTL_SECONDS, isSecureRequest(c)),
  );
  return c.json({ ok: true });
});

app.post("/api/auth/logout", async (c) => {
  const sessionId = getSessionId(c.req.header("Cookie"));
  if (sessionId) {
    await deleteSession(c.env.DB, sessionId);
  }
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

app.get("/api/settings/oxen-key", async (c) => {
  await requireUser(c);
  return c.json({ hasOxenKey: c.get("sessionUser").hasOxenKey });
});

app.put("/api/settings/oxen-key", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json<{ apiKey?: string }>();
  const apiKey = body.apiKey?.trim();
  if (!apiKey) {
    throw new HTTPException(400, { message: "apiKey is required" });
  }
  if (!c.env.ENCRYPTION_KEY) {
    throw new HTTPException(500, { message: "ENCRYPTION_KEY is not configured" });
  }
  try {
    await saveOxenKey(c.env.DB, user.id, apiKey, c.env.ENCRYPTION_KEY);
  } catch (err) {
    if (err instanceof OxenKeySealError) {
      throw new HTTPException(400, { message: err.message });
    }
    throw err;
  }
  return c.json({ ok: true, hasOxenKey: true });
});

app.delete("/api/settings/oxen-key", async (c) => {
  const user = await requireUser(c);
  await clearOxenKey(c.env.DB, user.id);
  return c.json({ ok: true, hasOxenKey: false });
});

/** GITHUB_ADMINS may hold account ids; show the login of anyone who has signed in. */
async function adminDisplayNames(env: Env): Promise<string[]> {
  const entries = (env.GITHUB_ADMINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  return Promise.all(
    entries.map(async (entry) => {
      if (!isNumericAdminEntry(entry)) return entry;
      const row = await env.DB.prepare(`SELECT login FROM users WHERE github_id = ?`)
        .bind(Number(entry))
        .first<{ login: string }>();
      return row?.login ?? entry;
    }),
  );
}

app.get("/manifest.webmanifest", async (c) => {
  const branding = await readInstanceBranding(c.env.DB);
  const body = {
    name: branding.name,
    short_name: branding.name,
    description: "Image and video generation",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#f6f5f2",
    theme_color: "#f6f5f2",
    icons: [
      {
        src: branding.logoUrl,
        sizes: "any",
        type: branding.logoType,
        purpose: "any",
      },
    ],
  };
  return c.body(JSON.stringify(body), 200, {
    "Content-Type": "application/manifest+json; charset=utf-8",
    "Cache-Control": "no-cache",
  });
});

app.get("/api/branding", async (c) => {
  return c.json(await readInstanceBranding(c.env.DB));
});

app.put("/api/branding", async (c) => {
  await requireUser(c);
  requireAdmin(c.get("sessionUser"));
  const body = await c.req.json<{ name?: unknown; clearLogo?: unknown }>();
  const parsed = normalizeSiteName(body.name);
  if (!parsed.ok) throw new HTTPException(400, { message: parsed.error });
  const branding = await saveInstanceBranding(c.env.DB, c.env.MEDIA, {
    name: parsed.name,
    clearLogo: body.clearLogo === true,
  });
  return c.json(branding);
});

app.put("/api/branding/logo", async (c) => {
  await requireUser(c);
  requireAdmin(c.get("sessionUser"));
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  const accepted = acceptLogoBytes(bytes);
  if ("error" in accepted) throw new HTTPException(400, { message: accepted.error });
  const branding = await saveInstanceLogo(c.env.DB, c.env.MEDIA, bytes, accepted.contentType);
  return c.json(branding);
});

app.get("/api/branding/logo", async (c) => {
  const object = await c.env.MEDIA.get(INSTANCE_LOGO_KEY);
  if (!object) throw new HTTPException(404, { message: "No custom logo" });
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  if (!headers.get("Content-Type")) headers.set("Content-Type", "application/octet-stream");
  headers.set("Cache-Control", "public, max-age=300");
  const bytes = new Uint8Array(await object.arrayBuffer());
  const type = headers.get("Content-Type") ?? "";
  if (type.includes("png") || isPng(bytes)) {
    try {
      const framed = await frameLogoPng(bytes);
      if (framed) {
        headers.set("Content-Type", "image/png");
        return new Response(framed, { headers });
      }
    } catch (err) {
      console.error("logo frame error", err);
    }
  }
  return new Response(bytes, { headers });
});

function isPng(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 8 &&
    bytes[0] === 137 &&
    bytes[1] === 80 &&
    bytes[2] === 78 &&
    bytes[3] === 71
  );
}

app.get("/api/admin/allowlist", async (c) => {
  await requireUser(c);
  requireAdmin(c.get("sessionUser"));
  const rows = await c.env.DB.prepare(
    `SELECT github_login, added_by, created_at FROM allowlist ORDER BY github_login COLLATE NOCASE`,
  ).all<{ github_login: string; added_by: string | null; created_at: number }>();
  return c.json({
    org: c.env.GITHUB_ORG,
    admins: await adminDisplayNames(c.env),
    allowlist: rows.results ?? [],
  });
});

app.post("/api/admin/allowlist", async (c) => {
  await requireUser(c);
  requireAdmin(c.get("sessionUser"));
  const body = await c.req.json<{ login?: string }>();
  const login = body.login?.trim().replace(/^@/, "");
  if (!login) {
    throw new HTTPException(400, { message: "login is required" });
  }
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    `INSERT INTO allowlist (github_login, added_by, created_at) VALUES (?, ?, ?)
     ON CONFLICT(github_login) DO UPDATE SET added_by = excluded.added_by`,
  )
    .bind(login, c.get("sessionUser").login, now)
    .run();
  return c.json({ ok: true, login });
});

app.delete("/api/admin/allowlist/:login", async (c) => {
  await requireUser(c);
  requireAdmin(c.get("sessionUser"));
  const login = c.req.param("login");
  await deleteSessionsForAllowlistLogin(c.env.DB, login);
  await c.env.DB.prepare(`DELETE FROM allowlist WHERE github_login = ? COLLATE NOCASE`)
    .bind(login)
    .run();
  return c.json({ ok: true });
});

app.get("/api/settings/studio", async (c) => {
  const user = await requireUser(c);
  const settings = await getStudioSettings(c.env.DB, user.id);
  return c.json(settings);
});

app.put("/api/settings/studio", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json<{
    defaultModelByMode?: Partial<Record<GenerationMode, string>>;
    lastParams?: Record<string, unknown>;
    historyPageSize?: number;
    videoThumbSeconds?: number;
  }>();
  const settings = await saveStudioSettings(c.env.DB, user.id, {
    defaultModelByMode: body.defaultModelByMode,
    lastParams: body.lastParams,
    historyPageSize: body.historyPageSize,
    videoThumbSeconds: body.videoThumbSeconds,
  });
  return c.json(settings);
});

app.get("/api/prompts", async (c) => {
  const user = await requireUser(c);
  const prompts = await listSavedPrompts(c.env.DB, user.id);
  return c.json({ prompts });
});

app.post("/api/prompts", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json<{ name?: unknown; body?: unknown }>();
  const prompt = await saveSavedPrompt(c.env.DB, user.id, { name: body.name, body: body.body });
  if (!prompt) {
    throw new HTTPException(400, { message: "Prompt needs a name and text" });
  }
  return c.json({ prompt });
});

app.patch("/api/prompts/:id", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json<{ name?: unknown; body?: unknown }>();
  const result = await updateSavedPrompt(c.env.DB, user.id, c.req.param("id"), {
    name: body.name,
    body: body.body,
  });
  if ("error" in result) {
    throw new HTTPException(result.error === "missing" ? 404 : 400, {
      message: result.error === "missing" ? "Saved prompt not found" : "Prompt needs a name and text",
    });
  }
  return c.json({ prompt: result.prompt });
});

app.delete("/api/prompts/:id", async (c) => {
  const user = await requireUser(c);
  const removed = await deleteSavedPrompt(c.env.DB, user.id, c.req.param("id"));
  if (!removed) {
    throw new HTTPException(404, { message: "Saved prompt not found" });
  }
  return c.json({ ok: true });
});

function profileError(error: ProfileFailure): { status: 400 | 404; message: string } {
  switch (error) {
    case "missing":
      return { status: 404, message: "Profile not found" };
    case "last":
      return { status: 400, message: "Keep at least one profile" };
    case "name":
      return { status: 400, message: "Profile needs a name" };
    case "limit":
      return { status: 400, message: "Profile limit is 20" };
    case "unavailable":
      return { status: 400, message: "Profiles are not available yet" };
    default: {
      const _never: never = error;
      return _never;
    }
  }
}

app.get("/api/profiles", async (c) => {
  const user = await requireUser(c);
  return c.json(await profileState(c.env.DB, user.id));
});

app.post("/api/profiles", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json<{ name?: unknown }>();
  const result = await createProfile(c.env.DB, user.id, body.name);
  if ("error" in result) {
    const failure = profileError(result.error);
    throw new HTTPException(failure.status, { message: failure.message });
  }
  return c.json(result);
});

app.patch("/api/profiles/:id", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json<{ name?: unknown }>();
  const result = await renameProfile(c.env.DB, user.id, c.req.param("id"), body.name);
  if ("error" in result) {
    const failure = profileError(result.error);
    throw new HTTPException(failure.status, { message: failure.message });
  }
  return c.json(result);
});

app.post("/api/profiles/:id/activate", async (c) => {
  const user = await requireUser(c);
  const result = await activateProfile(c.env.DB, user.id, c.req.param("id"));
  if ("error" in result) {
    const failure = profileError(result.error);
    throw new HTTPException(failure.status, { message: failure.message });
  }
  return c.json(result);
});

app.delete("/api/profiles/:id", async (c) => {
  const user = await requireUser(c);
  const result = await deleteProfile(c.env.DB, user.id, c.req.param("id"));
  if ("error" in result) {
    const failure = profileError(result.error);
    throw new HTTPException(failure.status, { message: failure.message });
  }
  return c.json(result);
});

app.get("/api/galleries", async (c) => {
  const user = await requireUser(c);
  const galleries = await presentGalleryList(
    c.env,
    user.id,
    c.req.query("q") || "",
    await requestProfile(c, user),
  );
  return c.json({ galleries });
});

app.get("/api/galleries/:id", async (c) => {
  const user = await requireUser(c);
  const gallery = await getGallery(c.env.DB, user.id, c.req.param("id"));
  if (!gallery || outsideRequestProfile(c, gallery.profileId)) {
    throw new HTTPException(404, { message: "Gallery not found" });
  }
  return c.json({ gallery: await presentGallery(c.env, user.id, gallery) });
});

app.delete("/api/galleries/:id", async (c) => {
  const user = await requireUser(c);
  const existing = await getGallery(c.env.DB, user.id, c.req.param("id"));
  if (!existing || outsideRequestProfile(c, existing.profileId)) {
    throw new HTTPException(404, { message: "Gallery not found" });
  }
  const removed = await deleteGallery(c.env.DB, user.id, c.req.param("id"));
  if (!removed) {
    throw new HTTPException(404, { message: "Gallery not found" });
  }
  return c.json({ ok: true });
});

// Deletes the files themselves, not only their place in a gallery.
app.post("/api/galleries/files/delete", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json<{ keys?: unknown; fromOxen?: unknown }>().catch(() => ({
    keys: null,
    fromOxen: null,
  }));
  const keys = parseGalleryFileKeys(user.id, body.keys);
  if (!keys) {
    throw new HTTPException(400, {
      message: `Send 1 to ${GALLERY_MAX_ITEMS} files that belong to you`,
    });
  }
  const result = await deleteGalleryFiles(c.env, user.id, keys, {
    apiKey: await getOxenKey(user, c.env.ENCRYPTION_KEY),
    keyFor: providerKeyResolver(c.env.DB, user, c.env.ENCRYPTION_KEY),
    fromOxen: parseFromOxenFlag(body.fromOxen),
  });
  return c.json({ ok: true, ...result });
});

app.post("/api/galleries", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json<{
    id?: unknown;
    name?: unknown;
    items?: unknown;
    handle?: unknown;
    takeCount?: unknown;
    caption?: unknown;
    collectionId?: unknown;
  }>();
  const id = typeof body.id === "string" ? body.id : null;
  const profileId = id ? null : await requestProfile(c, user);
  if (id && c.get("profileOverride") !== undefined) {
    const existing = await getGallery(c.env.DB, user.id, id);
    if (existing && outsideRequestProfile(c, existing.profileId)) {
      throw new HTTPException(404, { message: "Gallery not found" });
    }
  }
  // Create only: a gallery made inside an open collection is filed there. A full save ignores it.
  let fileInto = !id && typeof body.collectionId === "string" && body.collectionId ? body.collectionId : null;
  if (fileInto) {
    const exists = await collectionExists(c.env.DB, user.id, profileId, fileInto);
    if (exists === false) throw new HTTPException(404, { message: "Collection not found" });
    // Before the migration there is nowhere to file it, so the gallery is made ungrouped as today.
    if (exists === null) fileInto = null;
  }
  const gallery = await saveGallery(c.env.DB, user.id, {
    id,
    name: body.name,
    items: body.items,
    profileId,
    handle: body.handle,
    takeCount: body.takeCount,
    caption: body.caption,
  }).catch((err: unknown) => {
    if (err instanceof GalleryRejected) throw new HTTPException(400, { message: err.message });
    throw err;
  });
  if (!gallery) {
    const named = acceptGalleryName(body.name);
    const items = acceptGalleryItems(user.id, body.items);
    if (id && named && items) {
      throw new HTTPException(404, { message: "Gallery not found" });
    }
    throw new HTTPException(400, { message: "Gallery needs a name and media that belong to you" });
  }
  if (fileInto) {
    const filed = await fileGallery(c.env.DB, user.id, profileId, gallery.id, fileInto);
    if ("error" in filed) {
      // The collection went away after the check. Remove the new gallery so it is not left ungrouped.
      await deleteGallery(c.env.DB, user.id, gallery.id);
      collectionError(filed.error);
    }
  }
  return c.json({ gallery: await presentGallery(c.env, user.id, gallery) });
});

function collectionError(error: CollectionFailure): never {
  switch (error) {
    case "name":
      throw new HTTPException(400, { message: `Collection needs a name of up to ${COLLECTION_NAME_MAX} characters` });
    case "limit":
      throw new HTTPException(400, {
        message: `A profile can have ${COLLECTION_MAX_PER_PROFILE} collections. Delete one to make another.`,
      });
    case "missing":
      throw new HTTPException(404, { message: "Collection not found" });
    case "gallery":
      throw new HTTPException(404, { message: "Gallery not found" });
    case "cover":
      throw new HTTPException(400, { message: "Pick a cover from an image or video in this collection" });
    case "order":
      throw new HTTPException(400, { message: "Send the ids in the order you want" });
    case "unavailable":
      throw new HTTPException(400, { message: "Collections are not available yet" });
    default: {
      const _never: never = error;
      return _never;
    }
  }
}

async function collectionJson(env: Env, userId: string, profileId: string | null, id: string) {
  const collection = await getCollection(env, userId, profileId, id);
  if (!collection) collectionError("missing");
  return collection;
}

app.get("/api/collections", async (c) => {
  const user = await requireUser(c);
  const profileId = await requestProfile(c, user);
  return c.json(await listCollections(c.env, user.id, profileId));
});

app.get("/api/collections/:id", async (c) => {
  const user = await requireUser(c);
  const profileId = await requestProfile(c, user);
  return c.json({ collection: await collectionJson(c.env, user.id, profileId, c.req.param("id")) });
});

app.post("/api/collections", async (c) => {
  const user = await requireUser(c);
  const profileId = await requestProfile(c, user);
  const body = await c.req.json<{ name?: unknown }>().catch(() => ({ name: null }));
  const result = await createCollection(c.env.DB, user.id, profileId, body.name);
  if ("error" in result) collectionError(result.error);
  return c.json({ collection: await collectionJson(c.env, user.id, profileId, result.id) });
});

app.put("/api/collections/order", async (c) => {
  const user = await requireUser(c);
  const profileId = await requestProfile(c, user);
  const body = await c.req.json<{ ids?: unknown }>().catch(() => ({ ids: null }));
  const result = await orderCollections(c.env.DB, user.id, profileId, body.ids);
  if ("error" in result) collectionError(result.error);
  return c.json(result);
});

app.patch("/api/collections/:id", async (c) => {
  const user = await requireUser(c);
  const profileId = await requestProfile(c, user);
  const body = await c.req
    .json<{ name?: unknown; coverKey?: unknown }>()
    .catch((): { name?: unknown; coverKey?: unknown } => ({}));
  const result = await updateCollection(c.env.DB, user.id, profileId, c.req.param("id"), {
    name: body.name,
    coverKey: body.coverKey,
  });
  if ("error" in result) collectionError(result.error);
  return c.json({ collection: await collectionJson(c.env, user.id, profileId, result.id) });
});

app.delete("/api/collections/:id", async (c) => {
  const user = await requireUser(c);
  const profileId = await requestProfile(c, user);
  const result = await deleteCollection(c.env.DB, user.id, profileId, c.req.param("id"));
  if ("error" in result) collectionError(result.error);
  return c.json({ ok: true, ungrouped: result.ungrouped });
});

app.put("/api/collections/:id/order", async (c) => {
  const user = await requireUser(c);
  const profileId = await requestProfile(c, user);
  const body = await c.req.json<{ galleryIds?: unknown }>().catch(() => ({ galleryIds: null }));
  const result = await orderCollectionGalleries(c.env.DB, user.id, profileId, c.req.param("id"), body.galleryIds);
  if ("error" in result) collectionError(result.error);
  return c.json(result);
});

app.get("/api/collections/:id/assets", async (c) => {
  const user = await requireUser(c);
  const profileId = await requestProfile(c, user);
  const settings = await getStudioSettings(c.env.DB, user.id);
  const query = parseCollectionAssetsQuery(
    c.req.query("media"),
    c.req.query("page"),
    c.req.query("pageSize"),
    settings.historyPageSize,
  );
  const result = await collectionAssets(c.env, user.id, profileId, c.req.param("id"), query);
  if ("error" in result) collectionError(result.error);
  return c.json(result);
});

// Files one gallery into a collection, or ungroups it with null. Never goes through POST /api/galleries,
// which rewrites every item row and bumps updated_at.
app.put("/api/galleries/:id/collection", async (c) => {
  const user = await requireUser(c);
  const profileId = await requestProfile(c, user);
  const body = await c.req.json<{ collectionId?: unknown }>().catch((): { collectionId?: unknown } => ({}));
  let target: string | null;
  if (body.collectionId === null) {
    target = null;
  } else if (typeof body.collectionId === "string" && body.collectionId.trim()) {
    target = body.collectionId.trim();
  } else {
    throw new HTTPException(400, { message: "Send a collection id, or null for no collection" });
  }
  const result = await fileGallery(c.env.DB, user.id, profileId, c.req.param("id"), target);
  if ("error" in result) collectionError(result.error);
  return c.json({ ok: true, ...result });
});

app.get("/api/slots", async (c) => {
  const user = await requireUser(c);
  const profileId = await requestProfile(c, user);
  if (!profileId) return c.json({ slots: [] });
  return c.json({ slots: await listSlots(c.env, user.id, profileId) });
});

app.get("/api/slots/:id", async (c) => {
  const user = await requireUser(c);
  const profileId = await requestProfile(c, user);
  if (!profileId) throw new HTTPException(404, { message: "Slot not found" });
  const slot = await getSlot(c.env, user.id, profileId, c.req.param("id"));
  if (!slot) throw new HTTPException(404, { message: "Slot not found" });
  return c.json({ slot });
});

app.post("/api/slots", async (c) => {
  const user = await requireUser(c);
  const profileId = await requestProfile(c, user);
  if (!profileId) throw new HTTPException(400, { message: "A slot needs a profile" });
  const body = await c.req.json<{
    name?: unknown;
    handle?: unknown;
    takeCount?: unknown;
    note?: unknown;
    projectId?: unknown;
    galleryId?: unknown;
    files?: unknown;
  }>();
  const slot = await createSlot(c.env, user.id, profileId, body).catch((err: unknown) => {
    if (err instanceof SlotRejected) throw new HTTPException(400, { message: err.message });
    throw err;
  });
  if (!slot) throw new HTTPException(400, { message: "A slot needs a name" });
  return c.json({ slot });
});

app.post("/api/slots/as-gallery", async (c) => {
  const user = await requireUser(c);
  const profileId = await requestProfile(c, user);
  if (!profileId) throw new HTTPException(400, { message: "A slot needs a profile" });
  const body = await c.req.json<{ projectId?: unknown }>();
  const projectId = typeof body.projectId === "string" ? body.projectId.trim() : "";
  if (!projectId) throw new HTTPException(400, { message: "Choose a project" });
  const saved = await saveProjectSlotsAsGallery(c.env, user.id, profileId, projectId).catch((err: unknown) => {
    if (err instanceof SlotRejected) throw new HTTPException(400, { message: err.message });
    throw err;
  });
  if (!saved) throw new HTTPException(404, { message: "Project not found" });
  const gallery = await getGallery(c.env.DB, user.id, saved.galleryId);
  if (!gallery) throw new HTTPException(400, { message: "These slots have no files of their own" });
  return c.json({ gallery: await presentGallery(c.env, user.id, gallery), omitted: saved.omitted });
});

app.patch("/api/slots/:id", async (c) => {
  const user = await requireUser(c);
  const profileId = await requestProfile(c, user);
  if (!profileId) throw new HTTPException(400, { message: "A slot needs a profile" });
  const body = await c.req.json<{
    name?: unknown;
    handle?: unknown;
    takeCount?: unknown;
    note?: unknown;
    projectId?: unknown;
    galleryId?: unknown;
    files?: unknown;
  }>();
  const slot = await updateSlot(c.env, user.id, profileId, c.req.param("id"), body).catch((err: unknown) => {
    if (err instanceof SlotRejected) throw new HTTPException(400, { message: err.message });
    throw err;
  });
  if (!slot) throw new HTTPException(404, { message: "Slot not found" });
  return c.json({ slot });
});

app.delete("/api/slots/:id", async (c) => {
  const user = await requireUser(c);
  const profileId = await requestProfile(c, user);
  if (!profileId) throw new HTTPException(404, { message: "Slot not found" });
  const removed = await deleteSlot(c.env.DB, user.id, profileId, c.req.param("id"));
  if (!removed) throw new HTTPException(404, { message: "Slot not found" });
  return c.json({ ok: true });
});

app.post("/api/slots/:id/files", async (c) => {
  const user = await requireUser(c);
  const profileId = await requestProfile(c, user);
  if (!profileId) throw new HTTPException(404, { message: "Slot not found" });
  const body = await c.req.json<{ files?: unknown }>();
  const result = await appendSlotFiles(c.env, user.id, profileId, c.req.param("id"), body.files).catch(
    (err: unknown) => {
      if (err instanceof SlotRejected) throw new HTTPException(400, { message: err.message });
      throw err;
    },
  );
  if (!result) throw new HTTPException(404, { message: "Slot not found" });
  return c.json(result);
});

app.post("/api/slots/:id/as-gallery", async (c) => {
  const user = await requireUser(c);
  const profileId = await requestProfile(c, user);
  if (!profileId) throw new HTTPException(400, { message: "A slot needs a profile" });
  const saved = await saveSlotAsGallery(c.env, user.id, profileId, c.req.param("id")).catch((err: unknown) => {
    if (err instanceof SlotRejected) throw new HTTPException(400, { message: err.message });
    if (err instanceof GalleryRejected) throw new HTTPException(400, { message: err.message });
    throw err;
  });
  if (!saved) throw new HTTPException(404, { message: "Slot not found" });
  const gallery = await getGallery(c.env.DB, user.id, saved.galleryId);
  if (!gallery) throw new HTTPException(400, { message: "This slot has no files to save" });
  return c.json({ slot: saved.slot, gallery: await presentGallery(c.env, user.id, gallery) });
});

app.get("/api/projects", async (c) => {
  const user = await requireUser(c);
  const profileId = await requestProfile(c, user);
  if (!profileId) return c.json({ projects: [], looks: [] });
  const [projects, looks] = await Promise.all([
    listProjects(c.env.DB, user.id, profileId),
    listStyles(c.env.DB, user.id, profileId),
  ]);
  return c.json({ projects, looks });
});

app.post("/api/projects", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json<{ name?: unknown }>();
  const name = acceptProjectName(body.name);
  if (!name) throw new HTTPException(400, { message: "Project needs a name" });
  const profileId = await requestProfile(c, user);
  if (!profileId) throw new HTTPException(400, { message: "Project needs a profile" });
  const id = await createProject(c.env.DB, user.id, profileId, name);
  const project = await getProject(c.env, user.id, id);
  return c.json({ project });
});

app.get("/api/projects/:id", async (c) => {
  const user = await requireUser(c);
  await assertProjectInRequestProfile(c, user.id, c.req.param("id"));
  const project = await getProject(c.env, user.id, c.req.param("id"));
  if (!project) throw new HTTPException(404, { message: "Project not found" });
  return c.json({ project });
});

app.put("/api/projects/:id", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json<{
    name?: unknown;
    prompt?: unknown;
    lookIds?: unknown;
    budget?: unknown;
    cast?: unknown;
  }>();
  const name = acceptProjectName(body.name);
  const prompt = acceptProjectPrompt(body.prompt);
  const cast = acceptProjectCast(user.id, body.cast);
  const budget = acceptProjectBudget(body.budget);
  if (!name || prompt == null || !cast || budget == null) {
    throw new HTTPException(400, { message: "A project needs a name, a prompt, a budget, and your own media" });
  }
  const lookIds = body.lookIds === undefined ? [] : acceptLookIds(body.lookIds);
  if (!lookIds) throw new HTTPException(400, { message: "A project applies up to five of your looks" });
  const saved = await updateProject(c.env.DB, user.id, c.req.param("id"), {
    name,
    prompt,
    lookIds,
    budget,
    cast,
  });
  if (!saved) throw new HTTPException(404, { message: "Project or look not found" });
  return c.json({ project: await getProject(c.env, user.id, c.req.param("id")) });
});

app.delete("/api/projects/:id", async (c) => {
  const user = await requireUser(c);
  const removed = await deleteProject(c.env.DB, user.id, c.req.param("id"));
  if (!removed) throw new HTTPException(404, { message: "Project not found" });
  return c.json({ ok: true });
});

app.post("/api/styles", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json<{ name?: unknown; body?: unknown; group?: unknown }>();
  const name = acceptStyleName(body.name);
  const text = acceptStyleBody(body.body);
  if (!name || !text) throw new HTTPException(400, { message: "A look needs a name and a description" });
  if (body.group != null && body.group !== "" && !acceptLookGroup(body.group)) {
    throw new HTTPException(400, { message: "That look group is not one of Camera, Light, Color, Era, Motion, or Other" });
  }
  const profileId = await requestProfile(c, user);
  if (!profileId) throw new HTTPException(400, { message: "A look needs a profile" });
  const look = await createStyle(c.env.DB, user.id, profileId, name, text, acceptLookGroup(body.group));
  return c.json({ look });
});

app.patch("/api/styles/:id", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json<{ name?: unknown; body?: unknown; group?: unknown; starred?: unknown }>();
  const patch: Parameters<typeof updateStyle>[3] = {};
  if (body.name !== undefined) {
    const name = acceptStyleName(body.name);
    if (!name) throw new HTTPException(400, { message: "A look needs a name" });
    patch.name = name;
  }
  if (body.body !== undefined) {
    const text = acceptStyleBody(body.body);
    if (!text) throw new HTTPException(400, { message: "A look needs a description up to 2000 characters" });
    patch.body = text;
  }
  if (body.group !== undefined) {
    if (body.group != null && body.group !== "" && !acceptLookGroup(body.group)) {
      throw new HTTPException(400, { message: "That look group is not one of Camera, Light, Color, Era, Motion, or Other" });
    }
    patch.group = acceptLookGroup(body.group);
  }
  if (body.starred !== undefined) {
    if (typeof body.starred !== "boolean") throw new HTTPException(400, { message: "starred must be true or false" });
    patch.starred = body.starred;
  }
  const look = await updateStyle(c.env.DB, user.id, c.req.param("id"), patch);
  if (!look) throw new HTTPException(404, { message: "Look not found" });
  return c.json({ look });
});

app.delete("/api/styles/:id", async (c) => {
  const user = await requireUser(c);
  const removed = await deleteStyle(c.env.DB, user.id, c.req.param("id"));
  if (!removed) throw new HTTPException(404, { message: "Look not found" });
  return c.json({ ok: true });
});

app.get("/api/projects/:id/jobs", async (c) => {
  const user = await requireUser(c);
  await assertProjectInRequestProfile(c, user.id, c.req.param("id"));
  if (!(await ownsProject(c.env.DB, user.id, c.req.param("id")))) {
    throw new HTTPException(404, { message: "Project not found" });
  }
  const jobs = await listProjectJobs(c.env, user.id, c.req.param("id"));
  return c.json({ jobs });
});

app.get("/api/projects/:id/spend", async (c) => {
  const user = await requireUser(c);
  await assertProjectInRequestProfile(c, user.id, c.req.param("id"));
  if (!(await ownsProject(c.env.DB, user.id, c.req.param("id")))) {
    throw new HTTPException(404, { message: "Project not found" });
  }
  const spend = await loadProjectSpend(c.env.DB, user.id, c.req.param("id"), {
    timeZone: c.req.query("tz"),
    range: c.req.query("range"),
    now: Math.floor(Date.now() / 1000),
  });
  return c.json({ spend });
});

app.put("/api/projects/:id/draft", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json<{ draft?: unknown; defaults?: unknown }>().catch(() => ({}) as {
    draft?: unknown;
    defaults?: unknown;
  });
  const draft = body.draft === undefined ? null : acceptComposerDraft(body.draft);
  const defaults = body.defaults === undefined ? null : acceptComposerDefaults(body.defaults);
  if (body.draft !== undefined && !draft) {
    throw new HTTPException(400, { message: "A draft is the composer state: prompt, mode, model, settings" });
  }
  const saved = await saveProjectDraft(c.env.DB, user.id, c.req.param("id"), { draft, defaults });
  if (!saved) throw new HTTPException(404, { message: "Project not found" });
  return c.json({ ok: true });
});

async function requireOwnedProject(
  c: Context<{ Bindings: Env; Variables: Variables }>,
  userId: string,
  projectId: string,
): Promise<void> {
  await assertProjectInRequestProfile(c, userId, projectId);
  if (!(await ownsProject(c.env.DB, userId, projectId))) {
    throw new HTTPException(404, { message: "Project not found" });
  }
}

function projectPromptError(error: ProjectPromptFailure): HTTPException {
  switch (error) {
    case "missing":
      return new HTTPException(404, { message: "Project prompt not found" });
    case "limit":
      return new HTTPException(400, { message: `A project keeps up to ${PROJECT_PROMPTS_MAX} prompts` });
    default:
      return new HTTPException(400, {
        message: `A project prompt needs a name up to ${PROJECT_PROMPT_NAME_MAX} characters and text up to ${PROJECT_PROMPT_MAX.toLocaleString("en-US")}`,
      });
  }
}

app.get("/api/projects/:id/prompts", async (c) => {
  const user = await requireUser(c);
  const projectId = c.req.param("id");
  await requireOwnedProject(c, user.id, projectId);
  return c.json({ prompts: await listProjectPrompts(c.env.DB, user.id, projectId) });
});

app.post("/api/projects/:id/prompts", async (c) => {
  const user = await requireUser(c);
  const projectId = c.req.param("id");
  await requireOwnedProject(c, user.id, projectId);
  const body = await c.req.json<{ name?: unknown; body?: unknown; everyScene?: unknown }>();
  const result = await createProjectPrompt(c.env.DB, user.id, projectId, body);
  if ("error" in result) throw projectPromptError(result.error);
  return c.json({ prompt: result.prompt });
});

app.put("/api/projects/:id/prompts/order", async (c) => {
  const user = await requireUser(c);
  const projectId = c.req.param("id");
  await requireOwnedProject(c, user.id, projectId);
  const body = await c.req.json<{ ids?: unknown }>();
  const ids = acceptPromptIds(body.ids);
  if (!ids) throw new HTTPException(400, { message: "Send the prompt ids in their new order" });
  return c.json({ prompts: await reorderProjectPrompts(c.env.DB, user.id, projectId, ids) });
});

app.patch("/api/projects/:id/prompts/:promptId", async (c) => {
  const user = await requireUser(c);
  const projectId = c.req.param("id");
  await requireOwnedProject(c, user.id, projectId);
  const body = await c.req.json<{ name?: unknown; body?: unknown; everyScene?: unknown }>();
  const result = await updateProjectPrompt(c.env.DB, user.id, projectId, c.req.param("promptId"), body);
  if ("error" in result) throw projectPromptError(result.error);
  return c.json({ prompt: result.prompt });
});

app.delete("/api/projects/:id/prompts/:promptId", async (c) => {
  const user = await requireUser(c);
  const projectId = c.req.param("id");
  await requireOwnedProject(c, user.id, projectId);
  const removed = await deleteProjectPrompt(c.env.DB, user.id, projectId, c.req.param("promptId"));
  if (!removed) throw projectPromptError("missing");
  return c.json({ ok: true });
});

app.post("/api/projects/:id/shares", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json<{ days?: unknown }>();
  const days = body.days == null || body.days === "" ? null : Number(body.days);
  if (days != null && (!Number.isFinite(days) || days < 1 || days > 90)) {
    throw new HTTPException(400, { message: "Share expiry is 1 to 90 days, or open until you revoke it" });
  }
  const share = await createShare(
    c.env.DB,
    user.id,
    c.req.param("id"),
    shareExpiresAt(Math.floor(Date.now() / 1000), days),
  );
  if (!share) throw new HTTPException(404, { message: "Project not found" });
  return c.json({ share });
});

app.delete("/api/projects/:id/shares/:shareId", async (c) => {
  const user = await requireUser(c);
  const removed = await revokeShare(c.env.DB, user.id, c.req.param("id"), c.req.param("shareId"));
  if (!removed) throw new HTTPException(404, { message: "Share link not found" });
  return c.json({ ok: true });
});

app.get("/api/shares/:token", async (c) => {
  await requireUser(c);
  const share = await readShare(c.env, c.req.param("token"));
  if (!share) throw new HTTPException(404, { message: "That share link is closed" });
  return c.json({ share });
});

app.get("/api/models/favorites", async (c) => {
  const user = await requireUser(c);
  const apiKey = await requireOxenKey(user, c.env);
  const models = await listFavoriteModels(apiKey);
  return c.json({ models });
});

app.post("/api/models/:id/favorite", async (c) => {
  const user = await requireUser(c);
  const apiKey = await requireOxenKey(user, c.env);
  await favoriteModel(apiKey, c.req.param("id"));
  return c.json({ ok: true });
});

app.delete("/api/models/:id/favorite", async (c) => {
  const user = await requireUser(c);
  const apiKey = await requireOxenKey(user, c.env);
  await unfavoriteModel(apiKey, c.req.param("id"));
  return c.json({ ok: true });
});

app.get("/api/models/search", async (c) => {
  const user = await requireUser(c);
  const mode = c.req.query("mode") as GenerationMode | undefined;
  if (mode && !(mode in MODE_META)) {
    throw new HTTPException(400, { message: "Invalid mode" });
  }
  const query = (c.req.query("q") || "").trim();
  if (!query) return c.json({ mode: mode ?? null, models: [] });
  const apiKey = await requireOxenKey(user, c.env);
  const found = await searchModels(apiKey, query);
  return c.json({
    mode: mode ?? null,
    models: mode ? filterModelsForMode(found, mode) : found.filter(isMediaGenerationModel),
  });
});

/** Models a project can pin: the live catalog, kept to those whose schema takes references. */
app.get("/api/models/references", async (c) => {
  const user = await requireUser(c);
  let models: OxenModel[] = [];
  try {
    const apiKey = await getOxenKey(user, c.env.ENCRYPTION_KEY);
    if (apiKey) models = await mergeMissingFeaturedModels(apiKey, await listModels(apiKey));
  } catch (err) {
    console.error("reference model list error", err);
  }
  if (models.length === 0) models = fallbackModelsFor(null);
  return c.json({ models: referenceModels(models) });
});

app.get("/api/models/:id", async (c) => {
  const user = await requireUser(c);
  const apiKey = await requireOxenKey(user, c.env);
  const modelId = c.req.param("id");
  try {
    const model = await getModel(apiKey, modelId);
    return c.json({ model, controls: modelControlsOrEmpty(model) });
  } catch (err) {
    // Generate already uses the bundled schema when live detail fails. The composer
    // needs the same controls, or a schema outage blanks every option.
    console.error("model schema error", err);
    const fallback = fallbackModelsFor(null).find((item) => item.id === modelId);
    if (fallback?.request_schema) {
      return c.json({ model: fallback, controls: modelControlsOrEmpty(fallback) });
    }
    throw err;
  }
});

app.get("/api/models", async (c) => {
  const user = await requireUser(c);
  const modeQuery = c.req.query("mode");
  if (modeQuery && !(GENERATION_MODES as readonly string[]).includes(modeQuery)) {
    throw new HTTPException(400, { message: "Invalid mode" });
  }
  const mode = modeQuery ? (modeQuery as GenerationMode) : null;

  let models: OxenModel[] = [];
  try {
    const apiKey = await getOxenKey(user, c.env.ENCRYPTION_KEY);
    if (apiKey) {
      const all = await mergeMissingFeaturedModels(apiKey, await listModels(apiKey));
      models = catalogForMode(all, mode);
    }
  } catch (err) {
    console.error("model list error", err);
  }

  if (models.length === 0) {
    models = fallbackModelsFor(mode);
  }

  return c.json({ mode, models });
});

app.get("/api/billing/credits", async (c) => {
  const user = await requireUser(c);
  const apiKey = await requireOxenKey(user, c.env);
  const remaining = await fetchOxenCredits(apiKey);
  return c.json(
    creditBalanceResponse(remaining, c.env.OXEN_BILLING_URL || OXEN_BILLING_URL),
  );
});

app.post("/api/upload", async (c) => {
  const user = await requireUser(c);
  const form = await c.req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) {
    throw new HTTPException(400, { message: "file is required" });
  }
  if (file.size > 80 * 1024 * 1024) {
    throw new HTTPException(400, { message: "File too large (max 80MB)" });
  }

  const buffer = await file.arrayBuffer();
  const contentType = sniffSafeMediaType(new Uint8Array(buffer));
  if (!contentType) {
    throw new HTTPException(400, { message: "Only image, video, audio, and PDF files are accepted" });
  }
  if (contentType === "application/pdf" && file.size > 24 * 1024 * 1024) {
    throw new HTTPException(400, { message: "PDFs must be 24MB or smaller" });
  }
  if (!(await reserveUploadBytes(c.env.DB, user.id, buffer.byteLength))) {
    throw new HTTPException(429, {
      message: "Daily upload limit reached (2 GB). Try again tomorrow.",
    });
  }
  const folder = form.get("folder");
  const prefix = folder === "galleries" ? `u/${user.id}/galleries` : `u/${user.id}`;
  const { key } = await putMediaObject(c.env.MEDIA, buffer, contentType, prefix);
  const secret = mediaSigningSecret(c.env);
  const { url } = await buildReferenceMediaUrl({
    publicBaseUrl: c.env.PUBLIC_BASE_URL,
    key,
    secret,
    bytes: buffer,
    contentType,
  });

  return c.json({ key, url, contentType, size: file.size, name: file.name });
});

const OWNER_VIEW_CACHE_SECONDS = 60 * 60;
const MEDIA_RENEW_MAX_URLS = 64;

/** True when the request carries a live Studio session for the user who owns `key`. */
async function sessionOwnsMediaKey(
  c: { req: { header: (name: string) => string | undefined }; env: Env },
  key: string,
): Promise<boolean> {
  const sessionId = getSessionId(c.req.header("Cookie"));
  if (!sessionId) return false;
  const user = await loadAuthorizedUser(c.env, sessionId);
  return Boolean(user && ownedMediaKey(user.id, key));
}

// New signatures for links this user already holds, so a reference attached before its
// link expired can still be submitted. /api/generate keeps refusing an expired link.
app.post("/api/media/renew", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json<{ urls?: unknown }>().catch(() => null);
  const urls = body?.urls;
  if (
    !Array.isArray(urls) ||
    urls.length > MEDIA_RENEW_MAX_URLS ||
    urls.some((url) => typeof url !== "string")
  ) {
    throw new HTTPException(400, { message: `Send up to ${MEDIA_RENEW_MAX_URLS} media links` });
  }
  const auth = { userId: user.id, secret: mediaSigningSecret(c.env) };
  const renewed = await Promise.all(
    (urls as string[]).map((url) => renewStudioMediaUrl(url, auth, c.env.PUBLIC_BASE_URL)),
  );
  return c.json({ urls: renewed });
});

app.get("/api/media/*", async (c) => {
  let key = c.req.path.replace(/^\/api\/media\//, "");
  try {
    key = decodeURIComponent(key);
  } catch {
    throw new HTTPException(400, { message: "Invalid media key" });
  }
  if (!key || key.includes("..")) {
    throw new HTTPException(400, { message: "Invalid media key" });
  }
  const exp = c.req.query("exp") || "";
  const sig = c.req.query("sig") || "";
  const signature = await mediaSignatureState(key, exp, sig, mediaSigningSecret(c.env));
  // A tab left open past the link's expiry still shows the signed-in owner their own
  // files. Everyone without that session, Oxen and providers included, needs a live link.
  const ownerView = signature === "expired" && (await sessionOwnsMediaKey(c, key));
  if (signature !== "valid" && !ownerView) {
    console.warn(`media link refused: ${signature}`);
    throw new HTTPException(403, { message: "Invalid or expired media signature" });
  }
  // Gallery thumbs are resized from the whole image, so a Range on `w=` is ignored.
  const width = parseServedThumbWidth(c.req.query("w"));
  const rangeHeaders = width ? undefined : mediaRangeRequestHeaders(c.req.raw.headers);
  let object: R2ObjectBody | null;
  try {
    object = rangeHeaders
      ? await c.env.MEDIA.get(key, { range: rangeHeaders })
      : await c.env.MEDIA.get(key);
  } catch (error) {
    if (!isUnsatisfiableRangeError(error)) throw error;
    const head = await c.env.MEDIA.head(key);
    if (!head) {
      throw new HTTPException(404, { message: "Not found" });
    }
    return new Response("Range Not Satisfiable", {
      status: 416,
      headers: { "Content-Range": `bytes */${head.size}` },
    });
  }
  if (!object) {
    throw new HTTPException(404, { message: "Not found" });
  }
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  const storedType = object.httpMetadata?.contentType || guessMediaContentType(key);
  const served = mediaServeDisposition(storedType);
  headers.set("Content-Disposition", served.disposition);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Accept-Ranges", "bytes");
  if (ownerView) {
    headers.set("Cross-Origin-Resource-Policy", "same-origin");
    headers.set("Cache-Control", `private, max-age=${OWNER_VIEW_CACHE_SECONDS}`);
  } else {
    headers.set("Access-Control-Allow-Origin", "*");
    headers.set("Cross-Origin-Resource-Policy", "cross-origin");
    const remaining = Number(exp) - Math.floor(Date.now() / 1000);
    headers.set(
      "Cache-Control",
      `public, max-age=${Math.max(0, remaining)}, immutable`,
    );
  }
  if (width && isRasterImage(served.contentType)) {
    const bytes = await object.arrayBuffer();
    const resized = await resizeServedImage(c.env.IMAGES, bytes, width);
    const body = resized?.bytes ?? bytes;
    headers.set("Content-Type", resized?.contentType ?? served.contentType);
    headers.set("Content-Length", String(body.byteLength));
    const response = new Response(body, { headers });
    if (resized && !ownerView) {
      try {
        c.executionCtx.waitUntil(caches.default.put(c.req.raw, response.clone()));
      } catch {
        /* tests have no cache or execution context */
      }
    }
    return response;
  }
  headers.set("Content-Type", served.contentType);
  const slice = servedByteRange(object.size, object.range);
  if (slice) {
    const end = slice.offset + slice.length - 1;
    headers.set("Content-Range", `bytes ${slice.offset}-${end}/${object.size}`);
    headers.set("Content-Length", String(slice.length));
    return new Response(object.body, { status: 206, headers });
  }
  if (typeof object.size === "number" && Number.isFinite(object.size)) {
    headers.set("Content-Length", String(object.size));
  }
  return new Response(object.body, { headers });
});

type StudioContext = Context<{ Bindings: Env; Variables: Variables }>;

function requireProvider(raw: string): Provider {
  const id = acceptProviderId(raw);
  if (!id) throw new HTTPException(404, { message: "Unknown provider" });
  return getProvider(id);
}

/** Why a job with references cannot go to a provider from a Studio with no public address. */
function noPublicReferencesMessage(label: string): string {
  return `${label} has to download reference files from a public address, and this copy of Studio is running on your own machine. Remove the references to test here, or use the live Studio.`;
}

/** A reference link a quote can price. Non-https links (data URIs, local dev) stand in as a placeholder. */
function quoteReference(c: StudioContext, url: string): string {
  return url.startsWith("https://") ? url : `${publicOrigin(c).replace(/^http:/, "https:")}/api/media/quote-reference`;
}

app.get("/api/providers", async (c) => {
  const user = await requireSessionUser(c);
  return c.json({ providers: await listUserProviders(c.env.DB, user, c.env.ENCRYPTION_KEY) });
});

app.put("/api/providers/:id/key", async (c) => {
  const user = await requireSessionUser(c);
  const provider = requireProvider(c.req.param("id"));
  const body = await c.req.json<{ apiKey?: unknown }>().catch(() => ({ apiKey: null }));
  const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
  if (!apiKey) throw new HTTPException(400, { message: "apiKey is required" });
  if (provider.id === "videorouter" && !apiKey.startsWith(VIDEOROUTER_KEY_PREFIX)) {
    throw new HTTPException(400, { message: `A VideoRouter key starts with ${VIDEOROUTER_KEY_PREFIX}` });
  }
  if (!c.env.ENCRYPTION_KEY) {
    throw new HTTPException(500, { message: "ENCRYPTION_KEY is not configured" });
  }
  try {
    await saveProviderKey(c.env.DB, user.id, provider.id, apiKey, c.env.ENCRYPTION_KEY);
  } catch (err) {
    if (err instanceof OxenKeySealError) throw new HTTPException(400, { message: err.message });
    if (isMissingProviderSchema(err)) {
      throw new HTTPException(503, { message: `${provider.label} keys need the latest database update. Try again shortly.` });
    }
    throw err;
  }
  return c.json({ ok: true, hasKey: true });
});

app.delete("/api/providers/:id/key", async (c) => {
  const user = await requireSessionUser(c);
  const provider = requireProvider(c.req.param("id"));
  await clearProviderKey(c.env.DB, user.id, provider.id);
  return c.json({ ok: true, hasKey: false });
});

app.put("/api/providers/:id/settings", async (c) => {
  const user = await requireSessionUser(c);
  const provider = requireProvider(c.req.param("id"));
  const body = await c.req.json<unknown>().catch(() => null);
  const settings = acceptProviderSettings(body);
  if (!(await saveProviderSettings(c.env.DB, user.id, provider.id, settings))) {
    throw new HTTPException(400, { message: `Save a ${provider.label} key first` });
  }
  return c.json({ ok: true, settings });
});

app.get("/api/providers/:id/balance", async (c) => {
  const user = await requireSessionUser(c);
  const provider = requireProvider(c.req.param("id"));
  const apiKey =
    provider.id === "oxen" ? await requireOxenKey(user, c.env) : await requireProviderKey(c.env, user, provider.id);
  const remaining = provider.balance ? await provider.balance(apiKey) : null;
  const billingUrl =
    provider.id === "oxen" ? c.env.OXEN_BILLING_URL || OXEN_BILLING_URL : (provider.billingUrl ?? null);
  return c.json({ provider: provider.id, remaining, currency: "USD", billingUrl });
});

app.get("/api/providers/:id/models", async (c) => {
  const user = await requireSessionUser(c);
  const provider = requireProvider(c.req.param("id"));
  const apiKey =
    provider.id === "oxen" ? await requireOxenKey(user, c.env) : await requireProviderKey(c.env, user, provider.id);
  return c.json({ provider: provider.id, models: await provider.listModels(apiKey) });
});

// Free on VideoRouter. The browser asks while the composer changes (debounced); the price shown is
// for the whole press, so it is multiplied by the count.
app.post("/api/providers/:id/quote", async (c) => {
  const user = await requireSessionUser(c);
  const provider = requireProvider(c.req.param("id"));
  if (provider.id === "oxen") return c.json({ quote: null });
  const body = await c.req.json<ProviderRequestBody>().catch(() => null);
  if (!body) throw new HTTPException(400, { message: "Send the composer settings to price" });
  const parsed = providerJobFromBody(body, provider);
  if (!parsed.ok) throw new HTTPException(400, { message: parsed.message });
  const apiKey = await requireProviderKey(c.env, user, provider.id);
  const settings = await readProviderSettings(c.env.DB, user.id, provider.id);
  const job = parsed.job;
  // Without a public address the provider cannot fetch references, and it refuses to price a
  // localhost link. Say so plainly instead of passing its error along.
  if (providerJobRefCount(job) > 0 && !c.env.PUBLIC_BASE_URL) {
    throw new HTTPException(400, { message: noPublicReferencesMessage(provider.label) });
  }
  const priced = {
    ...job,
    count: 1,
    startImageUrl: job.startImageUrl ? quoteReference(c, job.startImageUrl) : undefined,
    endImageUrl: job.endImageUrl ? quoteReference(c, job.endImageUrl) : undefined,
    images: job.images.map((url) => quoteReference(c, url)),
    videos: job.videos.map((url) => quoteReference(c, url)),
    audios: job.audios.map((url) => quoteReference(c, url)),
  };
  const quote = await provider.quote(apiKey, priced, settings);
  return c.json({ quote: quote ? { ...multiplyQuote(quote, job.count), count: job.count } : null });
});

/**
 * One inline job (#94: VideoRouter images and audio) as the runner holds it. Never the key: the
 * runner reads the user's key from D1 itself. References are the signed Studio links the route
 * resolved, the same ones a queued job would carry.
 */
export type InlineBatch = {
  userId: string;
  providerId: ProviderId;
  job: ProviderJob;
  settings: ProviderSettings;
  /** One row per output, each holding its placeholder job id until its call answers. */
  outputs: { id: string; placeholder: string }[];
  /** The batch estimate, re-priced for the outputs made when some are refused. */
  quote: ProviderQuote | null;
  fallbackCost: number | null;
};

const ARCHIVE_TRIES = 3;

/** Archives a paid file, trying again before giving up: bytes with no link cannot be fetched later. */
async function archiveWithRetry(env: Env, userId: string, file: DownloadedResult) {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < ARCHIVE_TRIES; attempt += 1) {
    try {
      return await archiveProviderFile(env, userId, file);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

/**
 * Records one finished (or handed-off) inline output on its row, archiving the file in R2. The
 * write only lands while the row still holds its placeholder, so a row removed meanwhile stays gone.
 */
async function recordInlineRun(
  env: Env,
  userId: string,
  label: string,
  output: InlineBatch["outputs"][number],
  out: ProviderRun,
): Promise<void> {
  const { id, placeholder } = output;
  const row = await env.DB.prepare(`SELECT params_json FROM generations WHERE id = ? AND user_id = ?`)
    .bind(id, userId)
    .first<{ params_json: string | null }>();
  if (!row) return;
  const params = (out.host ? mergeStudioHost(row.params_json, out.host) : null) ?? row.params_json ?? null;
  const now = Math.floor(Date.now() / 1000);
  if (out.status !== "succeeded") {
    // Handed off: the poll path follows the job id from here.
    await env.DB.prepare(
      `UPDATE generations SET oxen_generation_id = ?, status = ?, params_json = ?, updated_at = ? WHERE id = ? AND user_id = ? AND oxen_generation_id = ?`,
    )
      .bind(out.jobId, out.status, params, now, id, userId, placeholder)
      .run();
    return;
  }
  let resultKey: string | null = null;
  let thumbKey: string | null = null;
  let error: string | null = null;
  let status = "succeeded";
  if (out.file) {
    try {
      ({ resultKey, thumbKey } = await archiveWithRetry(env, userId, out.file));
    } catch (err) {
      console.error("result persist error", err instanceof Error ? err.name : "unknown");
      // A link can still be archived later by the poll path; bytes with no link cannot.
      if (!out.resultUrl) {
        status = "failed";
        error = `${label} made this file and charged for it, but Studio could not save it.`;
      }
    }
  }
  await env.DB.prepare(
    `UPDATE generations SET oxen_generation_id = ?, status = ?, result_url = ?, result_key = ?, thumb_key = ?, error_message = ?, actual_cost_usd = ?, params_json = ?, updated_at = ? WHERE id = ? AND user_id = ? AND oxen_generation_id = ?`,
  )
    .bind(out.jobId ?? placeholder, status, out.resultUrl, resultKey, thumbKey, error, out.costUsd, params, now, id, userId, placeholder)
    .run();
}

/** Marks an output failed while it still holds its placeholder. `costUsd` 0 means nothing was charged. */
async function failInlineOutput(
  env: Env,
  userId: string,
  output: InlineBatch["outputs"][number],
  message: string,
  costUsd: number | null,
): Promise<void> {
  await env.DB.prepare(
    `UPDATE generations SET status = 'failed', error_message = ?, actual_cost_usd = ?, updated_at = ? WHERE id = ? AND user_id = ? AND oxen_generation_id = ?`,
  )
    .bind(message, costUsd, Math.floor(Date.now() / 1000), output.id, userId, output.placeholder)
    .run();
}

/**
 * Runs every output of an inline job side by side and records each on its row. A call the provider
 * refused made nothing and charged nothing: its row fails with the provider's own words and a $0
 * charge. A call with no answer at all (network, a timeout), or one that answered without a file,
 * may have run, so its row fails and says to check the balance.
 */
export async function runInlineBatch(env: Env, batch: InlineBatch, apiKey: string): Promise<void> {
  const provider = getProvider(batch.providerId);
  const label = provider.label;
  const run = provider.run?.bind(provider);
  let refused = 0;
  await Promise.all(
    batch.outputs.map(async (output) => {
      let out: ProviderRun;
      try {
        if (!run) throw new ProviderApiError(`${label} cannot run this job`);
        // The row id is the output's Idempotency-Key: one key per output, never shared.
        out = await run(apiKey, { ...batch.job, count: 1 }, batch.settings, output.id);
      } catch (err) {
        if (err instanceof ProviderApiError && !err.mayHaveCharged) {
          refused += 1;
          await failInlineOutput(env, batch.userId, output, err.message, 0);
        } else {
          console.error("inline run error", err instanceof Error ? err.name : "unknown");
          const said = err instanceof ProviderApiError ? `${err.message.replace(/\.$/, "")}. ` : "";
          await failInlineOutput(
            env,
            batch.userId,
            output,
            `${said}${label} did not send a file, so Studio cannot tell whether this job was charged. Check your ${label} balance before trying again.`,
            null,
          );
        }
        return;
      }
      try {
        await recordInlineRun(env, batch.userId, label, output, out);
      } catch (err) {
        console.error("inline record error", err instanceof Error ? err.name : "unknown");
        await failInlineOutput(env, batch.userId, output, `${label} made this file, but Studio could not save it.`, out.status === "succeeded" ? out.costUsd : null);
      }
    }),
  );
  const made = batch.outputs.length - refused;
  if (refused === 0 || made === 0) return;
  // The batch estimate covers only the outputs that were made; every row carries it.
  const total = batch.quote ? multiplyQuote(batch.quote, made) : null;
  const cost = total?.estimateUsd ?? batch.fallbackCost;
  for (const { id } of batch.outputs) {
    const row = await env.DB.prepare(`SELECT params_json FROM generations WHERE id = ? AND user_id = ?`)
      .bind(id, batch.userId)
      .first<{ params_json: string | null }>();
    const merged = mergeStudioCost(row?.params_json, cost, total?.maxUsd ?? null);
    if (merged) {
      await env.DB.prepare(`UPDATE generations SET params_json = ? WHERE id = ? AND user_id = ?`)
        .bind(merged, id, batch.userId)
        .run();
    }
  }
}

/** Fails every output still holding its placeholder: its call started and never reported back. */
async function abandonInlineBatch(env: Env, batch: InlineBatch): Promise<void> {
  const label = PROVIDER_LABELS[batch.providerId] ?? batch.providerId;
  for (const output of batch.outputs) {
    await failInlineOutput(
      env,
      batch.userId,
      output,
      `Studio lost this job before ${label} answered, so no file was saved. ${label} may still have charged for it; check your balance there.`,
      null,
    );
  }
}

/**
 * Runs inline jobs away from the browser's request (#94). A Worker keeps going only about 30
 * seconds after the page goes away, and music can take longer, so the route stores the job here
 * and sets an alarm; the alarm handler may run for 15 minutes whether or not anyone is waiting.
 * The batch is marked started before any paid call. If the alarm is retried after that (the object
 * was restarted mid-call), the calls are never sent again: their rows fail and say they may have
 * been charged. Nothing here throws, so the platform never retries a paid call.
 */
class InlineRunner {
  private readonly state: DurableObjectState;
  private readonly env: Env;

  constructor(state: DurableObjectState, env: Env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    const batch = (await request.json()) as InlineBatch;
    await this.state.storage.put("batch", batch);
    await this.state.storage.setAlarm(Date.now());
    return new Response(null, { status: 202 });
  }

  async alarm(): Promise<void> {
    const batch = await this.state.storage.get<InlineBatch>("batch");
    if (!batch) return;
    try {
      if (await this.state.storage.get<boolean>("started")) {
        await abandonInlineBatch(this.env, batch);
      } else {
        await this.state.storage.put("started", true);
        const user = await this.env.DB.prepare(`SELECT * FROM users WHERE id = ?`).bind(batch.userId).first<UserRow>();
        const apiKey = user
          ? await getProviderKey(this.env.DB, user, batch.providerId, this.env.ENCRYPTION_KEY)
          : null;
        if (!apiKey) {
          const label = PROVIDER_LABELS[batch.providerId] ?? batch.providerId;
          for (const output of batch.outputs) {
            await failInlineOutput(this.env, batch.userId, output, `The ${label} key was removed before this job was sent. Nothing was charged.`, 0);
          }
        } else {
          await runInlineBatch(this.env, batch, apiKey);
        }
      }
    } catch (err) {
      console.error("inline runner error", err instanceof Error ? err.name : "unknown");
      await abandonInlineBatch(this.env, batch).catch(() => undefined);
    }
    await this.state.storage.deleteAll();
  }
}

/**
 * Hands an inline job to its runner. Without the INLINE_RUNNER binding (unit tests call the app
 * directly; wrangler.jsonc always binds it) the batch runs here, before the response.
 */
async function startInlineBatch(env: Env, batch: InlineBatch, apiKey: string): Promise<void> {
  const runner = env.INLINE_RUNNER;
  if (!runner) {
    await runInlineBatch(env, batch, apiKey);
    return;
  }
  const stub = runner.get(runner.newUniqueId());
  const res = await stub.fetch("https://inline-runner/start", { method: "POST", body: JSON.stringify(batch) });
  if (!res.ok) throw new Error(`inline runner start failed (${res.status})`);
}

/**
 * A job whose calls answer in the same request (VideoRouter images and audio; Oxen stays on its
 * queue). One row per output is recorded first, holding a placeholder job id, so the job is on
 * record before anything is paid. The calls then run in the InlineRunner Durable Object, not in this
 * request, and the rows come back as running: the composer follows them on the poll path like any
 * queued job, and a closed page cannot lose a paid file. A refused output fails with the
 * provider's words; a row whose call never reported back is marked lost (INLINE_LOST_MS).
 */
async function generateInline(
  c: StudioContext,
  userId: string,
  provider: Provider,
  apiKey: string,
  settings: ProviderSettings,
  job: ProviderJob,
  plan: {
    wanted: number;
    insertRow: (id: string, jobId: string, status: string, host: string | null, paramsJson: string) => Promise<string>;
    paramsFor: (made: number) => string;
    costFor: (made: number) => { total: ProviderQuote | null; cost: number | null; max: number | null };
    quote: ProviderQuote | null;
    fallbackCost: number | null;
  },
) {
  const paramsJson = plan.paramsFor(plan.wanted);
  const outputs: InlineBatch["outputs"] = [];
  for (let index = 0; index < plan.wanted; index += 1) {
    const id = crypto.randomUUID();
    const placeholder = inlineJobId();
    await plan.insertRow(id, placeholder, "running", null, paramsJson);
    outputs.push({ id, placeholder });
  }
  const ids = outputs.map((output) => output.id);
  const batch: InlineBatch = {
    userId,
    providerId: provider.id,
    job,
    settings,
    outputs,
    quote: plan.quote,
    fallbackCost: plan.fallbackCost,
  };
  try {
    await startInlineBatch(c.env, batch, apiKey);
  } catch (err) {
    // Nothing was sent: the rows go, and the person can try again.
    console.error("inline start error", err instanceof Error ? err.name : "unknown");
    const placeholders = ids.map(() => "?").join(", ");
    await c.env.DB.prepare(`DELETE FROM generations WHERE user_id = ? AND id IN (${placeholders})`)
      .bind(userId, ...ids)
      .run();
    throw new HTTPException(502, { message: `Studio could not start this ${provider.label} job. Nothing was sent.` });
  }
  const placeholders = ids.map(() => "?").join(", ");
  const rows = await c.env.DB.prepare(`SELECT * FROM generations WHERE user_id = ? AND id IN (${placeholders})`)
    .bind(userId, ...ids)
    .all<GenerationRow>();
  const byId = new Map((rows.results ?? []).map((row) => [row.id, row]));
  const noKey: ProviderKeyFor = async () => null;
  const generations = await Promise.all(
    ids
      .map((id) => byId.get(id))
      .filter((row): row is GenerationRow => Boolean(row))
      .map((row) => syncGenerationRow(c.env, userId, noKey, row, { persistMissing: false, pollActive: false })),
  );
  return c.json({ generations, quote: plan.costFor(plan.wanted).total });
}

/**
 * /api/generate for every provider but Oxen. References go out as signed Studio https links, the
 * free quote is recorded with the rows, and a count above 1 is that many separate jobs in one batch.
 */
async function generateWithProvider(
  c: StudioContext,
  user: UserRow,
  providerId: ProviderId,
  body: ProviderRequestBody & {
    looks?: unknown;
    prompts?: unknown;
    project_id?: unknown;
    refs?: unknown;
    estimated_cost?: unknown;
    base_prompt?: unknown;
  },
) {
  // API tokens run Oxen only; a token cannot spend another provider's balance.
  if (c.get("apiToken")) throw new HTTPException(403, { message: TOKEN_SCOPE_DENIED });
  const provider = getProvider(providerId);
  const parsed = providerJobFromBody(body, provider);
  if (!parsed.ok) throw new HTTPException(400, { message: parsed.message });
  const { job, mode } = parsed;
  const apiKey = await requireProviderKey(c.env, user, providerId);
  const settings = await readProviderSettings(c.env.DB, user.id, providerId);

  if (providerJobRefCount(job) > 0) {
    if (!c.env.PUBLIC_BASE_URL) {
      throw new HTTPException(400, {
        message: noPublicReferencesMessage(provider.label),
      });
    }
    const signing = {
      publicBaseUrl: c.env.PUBLIC_BASE_URL,
      secret: mediaSigningSecret(c.env),
      userId: user.id,
      // Only to copy an Oxen-hosted file into R2 first; the Oxen key never goes to the provider.
      apiKey: (await getOxenKey(user, c.env.ENCRYPTION_KEY)) ?? undefined,
      db: c.env.DB,
    };
    const asHttps = (urls: string[]) =>
      resolveRefsForOxen(c.env.MEDIA, urls, c.env.IMAGES, urls.map(() => true), signing);
    try {
      const frames = await asHttps([job.startImageUrl, job.endImageUrl].filter((url): url is string => Boolean(url)));
      if (job.startImageUrl) job.startImageUrl = frames[0];
      if (job.endImageUrl) job.endImageUrl = frames[job.startImageUrl ? 1 : 0];
      job.images = await asHttps(job.images);
      job.videos = await asHttps(job.videos);
      job.audios = await asHttps(job.audios);
    } catch (err) {
      if (err instanceof StudioMediaRefRejected) {
        console.warn(`media reference refused: ${err.reason}`);
        throw new HTTPException(400, { message: err.message });
      }
      if (err instanceof OxenMediaInlineError) throw new HTTPException(400, { message: err.message });
      throw err;
    }
    const sent = [job.startImageUrl, job.endImageUrl, ...job.images, ...job.videos, ...job.audios].filter(Boolean);
    if (sent.some((url) => !url?.startsWith("https://"))) {
      throw new HTTPException(400, { message: `${provider.label} needs every reference as a Studio link. Attach the files again.` });
    }
  }

  const projectId = typeof body.project_id === "string" && body.project_id.trim() ? body.project_id.trim() : null;
  if (projectId && !(await ownsProject(c.env.DB, user.id, projectId))) {
    throw new HTTPException(404, { message: "Project not found" });
  }
  if (projectId) await assertProjectInRequestProfile(c, user.id, projectId);

  // The quote is free; it is recorded with the rows so the job shows what it could cost. A provider
  // that quotes never gets a job it could not price: nothing is sent, so nothing is charged.
  let quote: ProviderQuote | null = null;
  let quoteError: unknown = null;
  try {
    quote = await provider.quote(apiKey, { ...job, count: 1 }, settings);
  } catch (err) {
    quoteError = err;
    console.error("provider quote error", err instanceof Error ? err.name : "unknown");
  }
  if (provider.quotes && !quote) {
    const why = quoteError instanceof ProviderApiError ? ` (${quoteError.message.replace(/\.$/, "")})` : "";
    throw new HTTPException(502, {
      message: `${provider.label} could not price this job${why}, so it was not sent. Try again in a moment.`,
    });
  }

  const studioRecord: Record<string, unknown> = {};
  const appliedLooks = acceptAppliedLooks(body.looks);
  if (appliedLooks.length > 0) studioRecord.studio_looks = appliedLooks;
  const appliedPrompts = acceptAppliedPrompts(body.prompts);
  if (appliedPrompts.length > 0) studioRecord.studio_prompts = appliedPrompts;
  const basePrompt = acceptBasePrompt(body.base_prompt);
  if (basePrompt && basePrompt !== job.prompt) studioRecord.studio_prompt = basePrompt;
  if (projectId) {
    const refs = acceptJobRefs(user.id, body.refs);
    if (refs.length > 0) studioRecord.studio_refs = refs;
  }
  // The estimate for the jobs actually made, as the composer would have shown it. A quote with no
  // price (settled after the job) records none; the real charge is recorded when it is known.
  const costFor = (made: number) => {
    const total = quote ? multiplyQuote(quote, made) : null;
    const cost = total?.estimateUsd ?? acceptJobCost(body.estimated_cost);
    return { total, cost, max: total?.maxUsd ?? null };
  };
  const paramsFor = (made: number) => {
    const { cost, max } = costFor(made);
    const record: Record<string, unknown> = { ...studioRecord };
    if (cost != null) record.studio_cost = cost;
    if (max != null) record.studio_cost_max = max;
    return generationParamsForStorage({ ...providerJobRecord(job), ...record }, false);
  };
  const media = MODE_META[mode as Exclude<GenerationMode, "chat">].mediaType;
  const now = Math.floor(Date.now() / 1000);
  const batchId = crypto.randomUUID();
  const profileId = await requestProfile(c, user);

  const insertRow = async (id: string, jobId: string, status: string, host: string | null, paramsJson: string) => {
    // `oxen_generation_id` is the remote job id for every provider (migrations/0035_providers.sql).
    const rowParams = (host ? mergeStudioHost(paramsJson, host) : null) ?? paramsJson;
    await c.env.DB.prepare(
      `INSERT INTO generations
        (id, user_id, oxen_generation_id, provider, mode, model, prompt, status, media_type, params_json, batch_id, project_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(id, user.id, jobId, provider.id, mode, job.model, job.prompt, status, media, rowParams, batchId, projectId, now, now)
      .run();
    await stampGenerationProfile(c.env.DB, user.id, id, profileId);
    return rowParams;
  };

  if (provider.answersInline?.(job) && provider.run) {
    return generateInline(c, user.id, provider, apiKey, settings, job, {
      wanted: job.count,
      insertRow,
      paramsFor,
      costFor,
      quote,
      fallbackCost: acceptJobCost(body.estimated_cost),
    });
  }

  let enqueued: ProviderEnqueued[];
  let warning: string | null = null;
  try {
    enqueued = await provider.enqueue(apiKey, job, settings);
  } catch (err) {
    if (!(err instanceof ProviderPartialEnqueue)) throw err;
    // Some jobs exist (and may be charged); record them, and say the rest were not sent.
    enqueued = err.created;
    warning = partialEnqueueMessage(provider.label, err.created.length, err.wanted, err.reason);
  }
  const { total } = costFor(enqueued.length);
  const paramsJson = paramsFor(enqueued.length);

  const saved = [];
  for (const gen of enqueued) {
    const id = crypto.randomUUID();
    const rowParams = await insertRow(id, gen.jobId, gen.status, gen.host?.trim() || null, paramsJson);
    saved.push({
      id,
      oxenGenerationId: gen.jobId,
      provider: provider.id,
      providerHost: hostFromParams(rowParams),
      actualCostUsd: null as number | null,
      mode,
      model: job.model,
      prompt: job.prompt,
      status: gen.status,
      mediaType: media,
      resultUrl: null as string | null,
      resultKey: null as string | null,
      thumbUrl: null as string | null,
      captureLastFrame: false,
      lastFrameUrl: null as string | null,
      errorMessage: null as string | null,
      batchId,
      projectId,
      createdAt: now,
      updatedAt: now,
      enqueuedAt: now,
      startedAt: null as number | null,
      etaSeconds: null as number | null,
      progress: null as number | null,
      typicalSeconds: null as number | null,
      tags: [] as string[],
    });
  }
  return c.json({ generations: saved, quote: total, ...(warning ? { warning } : {}) });
}

app.post("/api/generate", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json<{
    /** Which provider runs the job. Missing means Oxen. */
    provider?: unknown;
    mode: GenerationMode;
    model: string;
    prompt?: string;
    aspect_ratio?: string;
    duration?: number | string;
    seed?: number;
    input_image?: string | string[];
    input_images?: string[];
    input_face_images?: string[];
    input_video?: string;
    input_videos?: string[];
    input_face_videos?: string[];
    input_audios?: string[];
    images?: string[];
    videos?: string[];
    audios?: string[];
    image_roles?: string[];
    video_roles?: string[];
    generate_audio?: boolean;
    draft?: boolean;
    get_last_frame?: boolean;
    /** The image the video starts on, for a model with start and end frames. */
    first_frame?: string;
    /** The image the video ends on. Needs a first frame. */
    last_frame?: string;
    first_frame_has_face?: boolean;
    last_frame_has_face?: boolean;
    num_generations?: number;
    quality?: string;
    resolution?: string;
    output_format?: string;
    omni_reference_task_type?: string;
    background?: string;
    moderation?: string;
    disable_safety_checker?: boolean | string;
    enable_safety_checker?: boolean | string;
    safety_tolerance?: number | string;
    sample_rate?: number;
    speed?: number;
    volume?: number;
    pitch?: number;
    image_url?: string;
    audio_urls?: string[];
    draft_task_id?: string;
    multi_prompt?: { prompt?: string; duration?: number | string }[];
    /** Looks applied for this run, ids and names only. Recorded, never sent to Oxen. */
    looks?: unknown;
    /** Project prompts switched on for this run, ids and names only. Recorded, never sent to Oxen. */
    prompts?: unknown;
    /** The project this run belongs to. Recorded on the rows so the Jobs view can list it. */
    project_id?: unknown;
    /** The references as attached: project number, role, name, Studio key. Recorded only. */
    refs?: unknown;
    /** The estimate the composer showed, in USD. Recorded only. */
    estimated_cost?: unknown;
    /** The composer prompt before the looks were placed ahead of it. Recorded only. */
    base_prompt?: unknown;
  }>();

  const providerId = body.provider === undefined || body.provider === null ? "oxen" : acceptProviderId(body.provider);
  if (!providerId) {
    throw new HTTPException(400, { message: "Unknown provider" });
  }
  if (providerId !== "oxen") {
    return generateWithProvider(c, user, providerId, body);
  }
  const apiKey = await requireOxenKey(user, c.env);

  const mode = body.mode;
  if (mode === "chat" || !(mode in MODE_META)) {
    throw new HTTPException(400, { message: "Invalid mode" });
  }
  if (!body.model?.trim()) {
    throw new HTTPException(400, { message: "model is required" });
  }
  const draftTaskId = body.draft_task_id?.trim() ?? "";

  const meta = MODE_META[mode];
  const modelId = body.model.trim();
  let controls = modelControlsOrEmpty({ id: modelId });
  let displayName: string | null = null;
  try {
    const detail = await getModel(apiKey, modelId);
    controls = modelControlsOrEmpty(detail);
    displayName = detail.display_name ?? null;
  } catch (err) {
    console.error("model schema error", err);
    const fallback = fallbackModelsFor(null).find((item) => item.id === modelId);
    if (fallback?.request_schema) {
      controls = modelControlsOrEmpty(fallback);
      displayName = fallback.display_name ?? null;
    }
  }

  // A token caller writes @Maya the way a person does in the composer. The browser has already
  // turned its names into files and numbers, so this runs for token requests only.
  let namesReport: { notes: { token: string; note: string }[]; missing: string[]; trimmed: string[] } | null = null;
  if (c.get("apiToken") && body.prompt) {
    const named = await resolvePromptNames(c.env, user.id, await requestProfile(c, user), {
      prompt: body.prompt,
      modelControls: controls,
      mode,
      images: body.images,
      videos: body.videos,
      audios: body.audios,
      projectId: typeof body.project_id === "string" ? body.project_id.trim() || null : null,
    });
    // A role the caller sent for its own file stays; a named file brings its saved role.
    const roles = (given: string[] | undefined, found: (string | null)[]) =>
      found.map((role, index) => role ?? given?.[index] ?? "");
    // Named files come back as stored keys. The rest of this route takes signed Studio links,
    // so a key this user owns is signed here. A link the caller sent is left as it is.
    const signed = (values: string[]) =>
      Promise.all(
        values.map(async (value) => {
          const key = ownedMediaKey(user.id, value);
          return key ? ((await displayStoredMediaUrl(c.env, key, null)) ?? value) : value;
        }),
      );
    body.prompt = named.prompt;
    body.images = await signed(named.images);
    body.videos = await signed(named.videos);
    body.audios = await signed(named.audios);
    body.image_roles = roles(body.image_roles, named.roles.image);
    body.video_roles = roles(body.video_roles, named.roles.video);
    namesReport = { notes: named.notes, missing: named.missing, trimmed: named.trimmed };
  }

  const imageHasFace = controls.slots.some((slot) => slot.field === "input_face_images");
  const videoHasFace = controls.slots.some((slot) => slot.field === "input_face_videos");
  // Image refs stay Studio https. A data URI is rehosted as a hub playground
  // file, and ByteDance times out downloading that URL. Face slots already
  // require https; this flag covers every other image input too.
  const imageRefs = collectOxenRefs([
    { urls: body.images ?? [], roles: body.image_roles, face: imageHasFace, https: true },
    {
      urls: Array.isArray(body.input_image)
        ? body.input_image
        : body.input_image
          ? [body.input_image]
          : [],
      https: true,
    },
    { urls: body.input_images ?? [], https: true },
    { urls: body.input_face_images ?? [], face: true, https: true },
  ]);
  const videoRefs = collectOxenRefs([
    { urls: body.videos ?? [], roles: body.video_roles, face: videoHasFace },
    { urls: body.input_video ? [body.input_video] : [] },
    { urls: body.input_videos ?? [] },
    { urls: body.input_face_videos ?? [], face: true },
  ]);
  const signing = {
    publicBaseUrl: c.env.PUBLIC_BASE_URL,
    secret: mediaSigningSecret(c.env),
    userId: user.id,
    apiKey,
    db: c.env.DB,
  };
  const frames = controls.frames;
  const firstFrameRef = frames ? (body.first_frame?.trim() ?? "") : "";
  const lastFrameRef = frames ? (body.last_frame?.trim() ?? "") : "";
  let imageUrls: string[];
  let videoUrls: string[];
  let audioUrls: string[];
  let frameUrls: string[];
  try {
    const frameRefs = [firstFrameRef, lastFrameRef].filter(Boolean);
    frameUrls = await resolveRefsForOxen(
      c.env.MEDIA,
      frameRefs,
      c.env.IMAGES,
      frameRefs.map(() => true),
      {
        ...signing,
        fitImageRatio: modelId.toLowerCase().includes("seedance") ? SEEDANCE_IMAGE_RATIO : undefined,
      },
    );
    imageUrls = await resolveRefsForOxen(
      c.env.MEDIA,
      imageRefs.urls,
      c.env.IMAGES,
      imageRefs.keepHttps,
      {
        ...signing,
        fitImageRatio: modelId.toLowerCase().includes("seedance") ? SEEDANCE_IMAGE_RATIO : undefined,
      },
    );
    videoUrls = await resolveRefsForOxen(
      c.env.MEDIA,
      videoRefs.urls,
      c.env.IMAGES,
      videoRefs.keepHttps,
      signing,
    );
    audioUrls = await resolveRefsForOxen(
      c.env.MEDIA,
      [...(body.audios ?? []), ...(body.input_audios ?? [])].filter((url) => url.trim()),
      c.env.IMAGES,
      undefined,
      signing,
    );
  } catch (err) {
    if (err instanceof StudioMediaRefRejected) {
      console.warn(`media reference refused: ${err.reason}`);
      throw new HTTPException(400, { message: err.message });
    }
    if (err instanceof OxenMediaInlineError) {
      throw new HTTPException(400, { message: err.message });
    }
    throw err;
  }

  const firstFrameUrl = firstFrameRef ? frameUrls[0] : undefined;
  const lastFrameUrl = lastFrameRef ? frameUrls[firstFrameRef ? 1 : 0] : undefined;
  // With a first frame named, `images` are references only and stay out of the frame field.
  const referenceSlots = firstFrameUrl
    ? controls.slots.filter((slot) => slot.field !== "input_image")
    : controls.slots;
  const mapped =
    controls.slots.length > 0
      ? mapMediaUrls(
          referenceSlots,
          {
            image: imageUrls,
            video: videoUrls,
            audio: audioUrls,
          },
          {
            image: body.image_roles,
            video: body.video_roles,
          },
        )
      : {};
  const useFallback = controls.slots.length === 0;

  const needsImage =
    imageSlotRequired(controls) ||
    (useFallback &&
      (mode === "image-to-image" || (mode === "reference-to-video" && Boolean(meta.needsImage))));
  const needsVideo =
    videoSlotRequired(controls) ||
    (useFallback && (mode === "video-to-video" || Boolean(meta.needsVideo)));

  const shots = controls.multiPrompt ? normalizeMultiPrompt(body.multi_prompt) : undefined;
  const promptText = body.prompt?.trim() ?? "";
  if (!draftTaskId && !shots && !promptText) {
    throw new HTTPException(400, { message: "prompt is required" });
  }
  if (!draftTaskId && needsImage && imageUrls.length === 0 && !firstFrameUrl) {
    throw new HTTPException(400, {
      message: frames ? "Add a first frame for this model" : "input_image is required for this mode",
    });
  }
  const startFrameUrl = firstFrameUrl ?? asSingleString(mapped.input_image);
  // Seedance image-to-video stores the start frame as one URI. A second image
  // is the end frame (`tail_image_url`), not another item in that field.
  const framesOnly = Boolean(frames && !frames.references);
  const endFrameUrl =
    lastFrameUrl ??
    (framesOnly && !firstFrameUrl && imageUrls.length > 1 ? imageUrls[1] : undefined);
  if (!draftTaskId && endFrameUrl && !startFrameUrl) {
    throw new HTTPException(400, { message: "A last frame needs a first frame" });
  }
  if (!draftTaskId && needsVideo && videoUrls.length === 0) {
    throw new HTTPException(400, { message: "input_video is required for this mode" });
  }
  const referenceTask = pickCompatible(body.omni_reference_task_type, controls.referenceTask);
  const referenceTaskVideoMessage = referenceTaskMissingVideoMessage(referenceTask);
  if (
    !draftTaskId &&
    referenceTaskNeedsVideo(referenceTask) &&
    videoUrls.length === 0 &&
    referenceTaskVideoMessage
  ) {
    throw new HTTPException(400, { message: referenceTaskVideoMessage });
  }
  if (controls.imageVideoExclusive && imageUrls.length > 0 && videoUrls.length > 0) {
    throw new HTTPException(400, {
      message: "Keyframes and a continuation clip can’t be used together",
    });
  }
  if (controls.imageVideoExclusive && mode === "text-to-video" && (imageUrls.length > 0 || videoUrls.length > 0)) {
    throw new HTTPException(400, {
      message: "Text to video does not take keyframes or a continuation clip",
    });
  }
  if (controls.imageVideoExclusive && mode === "reference-to-video" && videoUrls.length > 0) {
    throw new HTTPException(400, {
      message: "Keyframes and a continuation clip can’t be used together",
    });
  }
  if (controls.imageVideoExclusive && mode === "video-to-video" && imageUrls.length > 0) {
    throw new HTTPException(400, {
      message: "Keyframes and a continuation clip can’t be used together",
    });
  }

  const rejectedMedia = unsupportedReferenceMessage(
    controls.slots,
    { image: imageUrls.length, video: videoUrls.length, audio: audioUrls.length },
    controls.imageAudioExclusive,
    controls.imageVideoExclusive,
  );
  if (rejectedMedia) {
    throw new HTTPException(400, { message: rejectedMedia });
  }

  const audioFieldUrls =
    asStringList(mapped.audio_urls) ??
    asStringList(mapped.input_audios) ??
    asStringList(mapped.input_audio) ??
    (useFallback && audioUrls.length > 0 ? audioUrls : undefined);
  const safetyTolerance = resolveSafetyTolerance(body.safety_tolerance, controls.safetyTolerance);
  const moderation = controls.moderation
    ? resolveModeration(body.moderation, controls.moderation)
    : useFallback
      ? body.moderation
      : undefined;
  const safetyChecker = controls.safetyChecker
    ? resolveSafetyChecker(
        controls.safetyChecker.field === "disable_safety_checker"
          ? body.disable_safety_checker
          : body.enable_safety_checker,
        controls.safetyChecker,
      )
    : undefined;
  const disableSafetyChecker =
    controls.safetyChecker?.field === "disable_safety_checker"
      ? safetyChecker
      : useFallback
        ? explicitBoolean(body.disable_safety_checker)
        : undefined;
  const enableSafetyChecker =
    controls.safetyChecker?.field === "enable_safety_checker"
      ? safetyChecker
      : useFallback
        ? explicitBoolean(body.enable_safety_checker)
        : undefined;
  const sampleRate = clampNumericControl(body.sample_rate, controls.sampleRate);
  const speed = clampNumericControl(body.speed, controls.speed);
  const volume = clampNumericControl(body.volume, controls.volume);
  const pitch = clampNumericControl(body.pitch, controls.pitch);

  const storedPrompt = draftTaskId
    ? "1080p render"
    : shots
      ? shots.map((shot, index) => `Shot ${index + 1}: ${shot.prompt}`).join("\n\n")
      : promptText;

  // Resolved once so the payload and a token's price use the same settings.
  const runDuration = lockedDuration(controls.durationLock, referenceTask, controls.duration, body.duration);
  const runGenerateAudio =
    controls.generateAudio || useFallback
      ? typeof body.generate_audio === "boolean"
        ? body.generate_audio
        : (controls.generateAudioDefault ?? undefined)
      : undefined;
  const runCount = draftTaskId ? 1 : body.num_generations;
  const runQuality = pickCompatible(body.quality, controls.quality) ?? (useFallback ? body.quality : undefined);
  const runResolution = lockedResolution(
    !draftTaskId && body.draft === true,
    controls.resolutionDraftLock,
    pickCompatible(body.resolution, controls.resolution) ?? (useFallback ? body.resolution : undefined),
  );

  const payload = buildEnqueuePayload(meta.mediaType, {
    model: modelId,
    prompt: shots ? "" : promptText,
    draft_task_id: draftTaskId || undefined,
    draft: !draftTaskId && controls.draft ? body.draft === true : undefined,
    multi_prompt: draftTaskId ? undefined : shots,
    aspect_ratio:
      // A frames model with no ratio choice takes its shape from the first frame
      // and rejects a ratio outright.
      (meta.mediaType === "audio" || frames) && !controls.aspectRatios?.length
        ? undefined
        : seedanceReferenceVideoRatio(
            modelId,
            videoUrls.length,
            lockedAspectRatio(
              controls.aspectLock,
              referenceTask,
              body.aspect_ratio,
              controls.aspectRatios,
            ),
          ),
    omni_reference_task_type: meta.mediaType === "video" ? referenceTask : undefined,
    duration: runDuration,
    seed: controls.seed || useFallback ? body.seed : undefined,
    generate_audio: runGenerateAudio,
    num_generations: runCount,
    quality: runQuality,
    ...resolutionPayloadFields(controls.resolutionField, runResolution),
    output_format:
      pickCompatible(body.output_format, controls.outputFormat) ??
      (useFallback ? body.output_format : undefined),
    background:
      pickCompatible(body.background, controls.background) ??
      (useFallback ? body.background : undefined),
    moderation,
    disable_safety_checker: disableSafetyChecker,
    enable_safety_checker: enableSafetyChecker,
    safety_tolerance: safetyTolerance,
    input_image:
      firstFrameUrl ??
      mapped.input_image ??
      (useFallback && imageUrls.length === 1 ? imageUrls[0] : undefined),
    tail_image_url: meta.mediaType === "video" ? endFrameUrl : undefined,
    input_image_has_face:
      frames?.firstFace && startFrameUrl && body.first_frame_has_face === true ? true : undefined,
    tail_image_url_has_face:
      frames?.lastFace && endFrameUrl && body.last_frame_has_face === true ? true : undefined,
    input_images:
      asStringList(mapped.input_images) ??
      (useFallback && imageUrls.length > 1 ? imageUrls : undefined),
    input_face_images: asStringList(mapped.input_face_images),
    input_video:
      asSingleString(mapped.input_video) ??
      (useFallback && videoUrls.length === 1 ? videoUrls[0] : undefined),
    input_videos:
      asStringList(mapped.input_videos) ??
      (useFallback && videoUrls.length > 1 ? videoUrls : undefined),
    input_face_videos: asStringList(mapped.input_face_videos),
    input_audios: meta.mediaType === "audio" ? undefined : audioFieldUrls,
    audio_urls: meta.mediaType === "audio" ? audioFieldUrls : undefined,
    image_url:
      meta.mediaType === "audio" ? asSingleString(mapped.image_url) : undefined,
    sample_rate: typeof sampleRate === "number" ? sampleRate : undefined,
    speed,
    volume,
    pitch,
  });
  const captureLastFrame =
    body.get_last_frame === true &&
    meta.mediaType === "video" &&
    showGetLastFrame({
      modelId: body.model.trim(),
      displayName,
      mode,
    });

  // A run from a project is a job: the rows carry the project and what was attached.
  const projectId =
    !draftTaskId && typeof body.project_id === "string" && body.project_id.trim()
      ? body.project_id.trim()
      : null;
  if (projectId && !(await ownsProject(c.env.DB, user.id, projectId))) {
    throw new HTTPException(404, { message: "Project not found" });
  }
  if (projectId) await assertProjectInRequestProfile(c, user.id, projectId);

  // A token run is priced here from the model and the settings above. The client's
  // estimated_cost is a record only and never counts toward the cap.
  const apiToken = c.get("apiToken");
  const spendDay = utcDay();
  let reservedCents = 0;
  if (apiToken) {
    const estimate = estimateGenerationCost({
      pricing: controls.pricing,
      numGenerations: runCount ?? 1,
      duration: runDuration,
      generateAudio: runGenerateAudio,
      resolution: runResolution,
      quality: runQuality,
    });
    const cents = tokenRunCents(estimate.amount);
    if (cents == null) {
      throw new HTTPException(400, { message: "Studio cannot price this model, so a token cannot run it." });
    }
    reservedCents = cents;
    if (!(await reserveSpend(c.env.DB, apiToken, reservedCents, spendDay))) {
      const spent = await spentTodayCents(c.env.DB, apiToken.id, spendDay);
      throw new HTTPException(402, { message: capExceededMessage(apiToken.dailyCapCents, spent) });
    }
  }

  let generations: Awaited<ReturnType<Provider["enqueue"]>>;
  try {
    generations = await getProvider("oxen").enqueue(apiKey, payload, {});
  } catch (err) {
    // Nothing reached the queue, so the run does not count.
    if (apiToken && reservedCents > 0) await releaseSpend(c.env.DB, apiToken.id, reservedCents, spendDay);
    throw err;
  }
  const now = Math.floor(Date.now() / 1000);
  const batchId = crypto.randomUUID();
  const profileId = await requestProfile(c, user);
  const appliedLooks = draftTaskId ? [] : acceptAppliedLooks(body.looks);
  const studioRecord: Record<string, unknown> = {};
  if (appliedLooks.length > 0) studioRecord.studio_looks = appliedLooks;
  const appliedPrompts = draftTaskId ? [] : acceptAppliedPrompts(body.prompts);
  if (appliedPrompts.length > 0) studioRecord.studio_prompts = appliedPrompts;
  const basePrompt = acceptBasePrompt(body.base_prompt);
  if (basePrompt && basePrompt !== storedPrompt) studioRecord.studio_prompt = basePrompt;
  if (projectId) {
    const refs = acceptJobRefs(user.id, body.refs);
    const cost = acceptJobCost(body.estimated_cost);
    if (refs.length > 0) studioRecord.studio_refs = refs;
    if (cost != null) studioRecord.studio_cost = cost;
  }
  const storedPayload: Record<string, unknown> = { ...payload, ...studioRecord };
  const saved = [];

  for (const gen of generations) {
    const id = crypto.randomUUID();
    const row = [
      id,
      user.id,
      gen.jobId,
      mode,
      body.model.trim(),
      storedPrompt,
      gen.status,
      meta.mediaType,
      generationParamsForStorage(storedPayload, captureLastFrame),
      batchId,
      projectId,
      now,
      now,
    ] as const;
    try {
      await c.env.DB.prepare(
        `INSERT INTO generations
          (id, user_id, oxen_generation_id, mode, model, prompt, status, media_type, params_json, batch_id, project_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(...row)
        .run();
    } catch (err) {
      if (!isD1TooBig(err)) throw err;
      await c.env.DB.prepare(
        `INSERT INTO generations
          (id, user_id, oxen_generation_id, mode, model, prompt, status, media_type, params_json, batch_id, project_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          id,
          user.id,
          gen.jobId,
          mode,
          body.model.trim(),
          storedPrompt,
          gen.status,
          meta.mediaType,
          generationParamsForStorage(studioRecord, captureLastFrame),
          batchId,
          projectId,
          now,
          now,
        )
        .run();
    }
    await stampGenerationProfile(c.env.DB, user.id, id, profileId);
    saved.push({
      id,
      oxenGenerationId: gen.jobId,
      mode,
      model: body.model.trim(),
      prompt: storedPrompt,
      status: gen.status,
      mediaType: meta.mediaType,
      resultUrl: null as string | null,
      resultKey: null as string | null,
      thumbUrl: null as string | null,
      captureLastFrame,
      lastFrameUrl: null as string | null,
      errorMessage: null as string | null,
      batchId,
      createdAt: now,
      updatedAt: now,
      enqueuedAt: now,
      startedAt: null as number | null,
      etaSeconds: null as number | null,
      progress: null as number | null,
      typicalSeconds: null as number | null,
      tags: [] as string[],
    });
  }

  try {
    await saveStudioSettings(c.env.DB, user.id, {
      lastParams: {
        aspect_ratio: body.aspect_ratio,
        duration: controls.duration ? clampDuration(body.duration, controls.duration) : undefined,
        seed: body.seed,
        generate_audio: body.generate_audio,
        quality: body.quality,
        resolution: body.resolution,
        output_format: body.output_format,
        omni_reference_task_type: referenceTask,
        background: body.background,
        moderation,
        disable_safety_checker: disableSafetyChecker,
        enable_safety_checker: enableSafetyChecker,
        safety_tolerance: safetyTolerance,
        sample_rate: typeof sampleRate === "number" ? sampleRate : undefined,
        speed,
        volume,
        pitch,
      },
    });
  } catch (err) {
    console.error("settings persist error", err);
  }

  return c.json(namesReport ? { generations: saved, names: namesReport } : { generations: saved });
});

app.post("/api/chat", async (c) => {
  const user = await requireUser(c);
  const apiKey = await requireOxenKey(user, c.env);
  const body = await c.req.json().catch(() => null);
  const request = sanitizeChatRequest(body);
  if (!request) {
    throw new HTTPException(400, { message: "A model and a message are required" });
  }
  const remote = await completeChat(apiKey, request);
  const reply = chatReplyText(remote);
  if (!reply) {
    throw new HTTPException(502, { message: "Oxen chat returned no text" });
  }
  return c.json({ reply, costUsd: chatUsageCost(remote) });
});

function runInBackground(c: Context<{ Bindings: Env; Variables: Variables }>, work: Promise<unknown>) {
  const task = work.catch((err) => {
    console.error("background task error", err);
  });
  try {
    c.executionCtx.waitUntil(task);
  } catch {
    /* unit tests call app.request without an execution context */
  }
}

app.get("/api/generations", async (c) => {
  const user = await requireUser(c);
  const scope = parseGenerationListScope(c.req.query("scope"));
  if (!scope) {
    throw new HTTPException(400, { message: "Invalid generation list scope" });
  }
  const keyFor = providerKeyResolver(c.env.DB, user, c.env.ENCRYPTION_KEY);
  const profileId = await requestProfile(c, user);
  let pageMeta: {
    page: number;
    pageSize: number;
    total: number;
    tags: string[];
    providers: string[];
    models: LibraryFacetModel[];
  } | null = null;
  let rows: { results?: GenerationRow[] };
  if (scope === "library") {
    const query = parseLibraryPage(
      c.req.query("page"),
      c.req.query("pageSize"),
      c.req.query("tag"),
      c.req.query("media"),
      c.req.query("provider"),
      c.req.query("model"),
    );
    const listed = await readLibraryPage(c.env.DB, user.id, query, profileId);
    rows = listed.rows;
    pageMeta = {
      page: query.page,
      pageSize: query.pageSize,
      total: listed.total,
      tags: await listLibraryTags(c.env, user.id),
      providers: listed.facets.providers,
      models: listed.facets.models,
    };
  } else if (scope === "active") {
    const binds = profileId ? [user.id, profileId] : [user.id];
    rows = await c.env.DB.prepare(generationListQuery(scope, profileId)).bind(...binds).all<GenerationRow>();
  } else {
    const _never: never = scope;
    throw new Error(`Unhandled generation list scope: ${_never}`);
  }

  const typicals = await typicalWaitByMedia(c.env, user.id);
  const tagMap = await tagsByGeneration(
    c.env,
    user.id,
    (rows.results ?? []).map((row) => row.id),
  );
  const generations = await Promise.all(
    (rows.results ?? []).map((row) =>
      syncGenerationRow(c.env, user.id, keyFor, row, {
        persistMissing: false,
        pollActive: false,
        typicalSeconds: row.media_type ? typicals[row.media_type] ?? null : null,
        tags: tagMap.get(row.id) ?? [],
      }),
    ),
  );

  if (scope === "library") {
    runInBackground(c, backfillMissingThumbnails(c.env, user.id));
    runInBackground(c, archiveMissingLibraryResults(c.env, user.id, keyFor));
  }

  if (pageMeta) return c.json({ generations, ...pageMeta });
  return c.json({ generations });
});

/**
 * Library page, count, and the provider/model pairs already stored for this user.
 * Before migration 0035 there is no provider column; the read is retried without it, and every
 * row counts as Oxen.
 */
async function readLibraryPage(
  db: D1Database,
  userId: string,
  query: ReturnType<typeof parseLibraryPage>,
  profileId: string | null,
): Promise<{
  total: number;
  rows: { results?: GenerationRow[] };
  facets: { providers: string[]; models: LibraryFacetModel[] };
}> {
  try {
    return await queryLibraryPage(db, userId, query, profileId, true);
  } catch (err) {
    if (!isMissingProviderSchema(err)) throw err;
    return await queryLibraryPage(db, userId, query, profileId, false);
  }
}

async function queryLibraryPage(
  db: D1Database,
  userId: string,
  query: ReturnType<typeof parseLibraryPage>,
  profileId: string | null,
  providerColumn: boolean,
): Promise<{
  total: number;
  rows: { results?: GenerationRow[] };
  facets: { providers: string[]; models: LibraryFacetModel[] };
}> {
  const count = libraryCountSql(userId, query, profileId, providerColumn);
  const totalRow = await db.prepare(count.sql).bind(...count.binds).first<{ total: number }>();
  const list = libraryListSql(userId, query, profileId, providerColumn);
  const rows = await db.prepare(list.sql).bind(...list.binds).all<GenerationRow>();
  const facets = libraryFacetsSql(userId, profileId, providerColumn);
  const facetRows = await db
    .prepare(facets.sql)
    .bind(...facets.binds)
    .all<{ provider: string | null; model: string | null }>();
  return {
    total: Number(totalRow?.total ?? 0),
    rows,
    facets: libraryFacetsFromRows(facetRows.results ?? []),
  };
}

async function listLibraryTags(env: Env, userId: string): Promise<string[]> {
  try {
    const rows = await env.DB.prepare(userTagsSql()).bind(userId).all<{ tag: string }>();
    return (rows.results ?? []).map((row) => row.tag).filter(Boolean);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes("generation_tags") || message.includes("SQLITE_ERROR")) return [];
    throw err;
  }
}

app.post("/api/generations/:id/last-frame", async (c) => {
  const user = await requireUser(c);
  const id = c.req.param("id");
  const row = await c.env.DB.prepare(`SELECT * FROM generations WHERE id = ? AND user_id = ?`)
    .bind(id, user.id)
    .first<GenerationRow>();
  if (!row || outsideRequestProfile(c, row.profile_id)) {
    throw new HTTPException(404, { message: "Generation not found" });
  }
  const form = await c.req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) {
    throw new HTTPException(400, { message: "file is required" });
  }
  const bytes = await file.arrayBuffer();
  const contentType = sniffImageContentType(new Uint8Array(bytes.slice(0, 12)), file.type || "");
  const reason = rejectLastFrameUpload({
    mediaType: row.media_type,
    status: row.status,
    paramsJson: row.params_json ?? null,
    contentType,
    size: bytes.byteLength,
  });
  if (reason || !contentType) {
    throw new HTTPException(400, { message: reason || "Last frame must be an image" });
  }
  const stored = await putMediaObject(
    c.env.MEDIA,
    bytes,
    contentType,
    `u/${user.id}/last-frames`,
  );
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    `UPDATE generations SET last_frame_key = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
  )
    .bind(stored.key, now, id, user.id)
    .run();
  if (row.last_frame_key && row.last_frame_key !== stored.key) {
    await deleteStoredMedia(c.env, [row.last_frame_key]);
  }
  const lastFrameUrl = await displayStoredMediaUrl(c.env, stored.key, null);
  return c.json({ lastFrameUrl, updatedAt: now });
});

app.get("/api/generations/:id", async (c) => {
  const user = await requireUser(c);
  const id = c.req.param("id");

  const row = await c.env.DB.prepare(
    `SELECT * FROM generations WHERE id = ? AND user_id = ?`,
  )
    .bind(id, user.id)
    .first<GenerationRow>();

  if (!row || outsideRequestProfile(c, row.profile_id)) {
    throw new HTTPException(404, { message: "Generation not found" });
  }

  // Polling needs the key of the provider that ran this row. Oxen rows answer as before.
  const providerId = rowProviderId(row);
  const apiKey =
    providerId === "oxen"
      ? await requireOxenKey(user, c.env)
      : await requireProviderKey(c.env, user, providerId);
  const typicals = await typicalWaitByMedia(c.env, user.id);
  const tagMap = await tagsByGeneration(c.env, user.id, [row.id]);
  const keyFor: ProviderKeyFor = async (wanted) => (wanted === providerId ? apiKey : null);
  const generation = await syncGenerationRow(c.env, user.id, keyFor, row, {
    persistMissing: true,
    pollActive: true,
    typicalSeconds: row.media_type ? typicals[row.media_type] ?? null : null,
    tags: tagMap.get(row.id) ?? [],
  });
  return c.json({ generation });
});

app.put("/api/generations/:id/tags", async (c) => {
  const user = await requireUser(c);
  const id = c.req.param("id");
  const body = await c.req.json<{ tags?: unknown }>().catch(() => ({ tags: [] as unknown }));
  const tags = parseTagList(body.tags);
  const row = await c.env.DB.prepare(`SELECT * FROM generations WHERE id = ? AND user_id = ?`)
    .bind(id, user.id)
    .first<GenerationRow>();
  if (!row || outsideRequestProfile(c, row.profile_id)) {
    throw new HTTPException(404, { message: "Generation not found" });
  }
  await replaceGenerationTags(c.env, user.id, id, tags);
  const typicals = await typicalWaitByMedia(c.env, user.id);
  const generation = await syncGenerationRow(
    c.env,
    user.id,
    providerKeyResolver(c.env.DB, user, c.env.ENCRYPTION_KEY),
    row,
    {
      persistMissing: false,
      pollActive: false,
      typicalSeconds: row.media_type ? typicals[row.media_type] ?? null : null,
      tags,
    },
  );
  return c.json({ generation });
});

app.delete("/api/generations/:id", async (c) => {
  const user = await requireUser(c);
  const id = c.req.param("id");
  const fromOxen = parseFromOxenFlag(c.req.query("fromOxen"));
  const row = await c.env.DB.prepare(`SELECT * FROM generations WHERE id = ? AND user_id = ?`)
    .bind(id, user.id)
    .first<GenerationRow>();
  if (!row) {
    throw new HTTPException(404, { message: "Generation not found" });
  }
  const apiKey = await getOxenKey(user, c.env.ENCRYPTION_KEY);
  const keyFor = providerKeyResolver(c.env.DB, user, c.env.ENCRYPTION_KEY);
  const result = await removeStudioGeneration(c.env, user.id, row, { apiKey, keyFor, fromOxen });
  return c.json({ ok: true, ...result });
});

// One request for a whole selection, so the Oxen copies are removed together.
app.post("/api/generations/delete", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json<{ ids?: unknown; fromOxen?: unknown }>().catch(() => ({
    ids: null,
    fromOxen: null,
  }));
  const ids = parseBulkDeleteIds(body.ids);
  if (!ids) {
    throw new HTTPException(400, {
      message: `Send 1 to ${BULK_DELETE_MAX_IDS} generation ids`,
    });
  }
  const rows = await findOwnedGenerations(c.env, user.id, ids);
  const result = await removeStudioGenerations(c.env, user.id, rows, {
    apiKey: await getOxenKey(user, c.env.ENCRYPTION_KEY),
    keyFor: providerKeyResolver(c.env.DB, user, c.env.ENCRYPTION_KEY),
    fromOxen: parseFromOxenFlag(body.fromOxen),
  });
  return c.json({
    ok: true,
    deleted: rows.length,
    missing: ids.length - rows.length,
    ...result,
  });
});

// Moves whole runs into a project, or out with projectId null, so their cost counts there (#104).
app.post("/api/generations/project", async (c) => {
  const user = await requireUser(c);
  const body = await c.req
    .json<{ ids?: unknown; projectId?: unknown; dryRun?: unknown }>()
    .catch(() => ({ ids: null, projectId: undefined, dryRun: undefined }));
  const ids = parseBulkDeleteIds(body.ids);
  if (!ids) {
    throw new HTTPException(400, { message: `Send 1 to ${BULK_DELETE_MAX_IDS} generation ids` });
  }
  const projectId = acceptAssignProjectId(body.projectId);
  if (projectId === undefined) {
    throw new HTTPException(400, { message: "projectId must be a project id, or null to remove" });
  }
  const profileId = await requestProfile(c, user);
  if (projectId && !(await projectAssignable(c.env.DB, user.id, profileId, projectId))) {
    throw new HTTPException(404, { message: "Project not found" });
  }
  return c.json(
    await assignGenerationsToProject(c.env.DB, user.id, profileId, ids, projectId, {
      dryRun: body.dryRun === true,
    }),
  );
});

app.post("/api/library/cleanup", async (c) => {
  const user = await requireUser(c);
  const body = await c.req.json<{ action?: unknown; fromOxen?: unknown }>().catch(() => ({
    action: null,
    fromOxen: null,
  }));
  const action = parseCleanupAction(body.action);
  if (!action) {
    throw new HTTPException(400, { message: "Invalid cleanup action" });
  }
  const fromOxen = parseFromOxenFlag(body.fromOxen);
  switch (action) {
    case "failed": {
      const deleted = await deleteFailedGenerations(c.env, user.id);
      return c.json({
        action,
        deleted,
        built: 0,
        remaining: false,
        oxenDeleted: 0,
        oxenAlreadyGone: 0,
        oxenFailed: 0,
      });
    }
    case "thumbs": {
      const result = await backfillMissingThumbnails(c.env, user.id, {
        rebuildOversized: true,
      });
      return c.json({
        action,
        deleted: 0,
        built: result.built,
        remaining: result.remaining,
        oxenDeleted: 0,
        oxenAlreadyGone: 0,
        oxenFailed: 0,
      });
    }
    case "all": {
      const result = await deleteAllUserMedia(c.env, user.id, {
        apiKey: await getOxenKey(user, c.env.ENCRYPTION_KEY),
        keyFor: providerKeyResolver(c.env.DB, user, c.env.ENCRYPTION_KEY),
        fromOxen,
      });
      return c.json({
        action,
        deleted: result.deleted,
        built: 0,
        remaining: false,
        r2Deleted: result.r2Deleted,
        oxenDeleted: result.oxenDeleted,
        oxenAlreadyGone: result.oxenAlreadyGone,
        oxenFailed: result.oxenFailed,
      });
    }
    default: {
      const _never: never = action;
      throw new HTTPException(400, { message: `Unhandled cleanup action: ${_never}` });
    }
  }
});

app.get("/api/oxen/queue", async (c) => {
  const user = await requireUser(c);
  const apiKey = await requireOxenKey(user, c.env);
  const url = new URL(c.req.url);
  const data = await listQueue(apiKey, url.searchParams);
  return c.json(data);
});

app.get("/api/push/config", async (c) => {
  const user = await requireUser(c);
  const enabled = vapidConfigured(c.env);
  const subscribed = enabled ? await userHasPushSubscription(c.env.DB, user.id) : false;
  return c.json({
    enabled,
    vapidPublicKey: enabled ? c.env.VAPID_PUBLIC_KEY : null,
    subscribed,
  });
});

app.post("/api/push/subscribe", async (c) => {
  const user = await requireUser(c);
  if (!vapidConfigured(c.env)) {
    throw new HTTPException(503, { message: "Push notifications are not configured" });
  }
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new HTTPException(400, { message: "Invalid push subscription" });
  }
  let subscription: ReturnType<typeof parsePushSubscription>;
  try {
    subscription = parsePushSubscription(body);
  } catch {
    throw new HTTPException(400, { message: "Invalid push subscription" });
  }
  // Outside the try: a storage failure is a 500 with a reference, not a 400 carrying D1 text.
  await savePushSubscription(c.env.DB, user.id, subscription);
  return c.json({ ok: true });
});

app.delete("/api/push/subscribe", async (c) => {
  const user = await requireUser(c);
  let endpoint = "";
  try {
    const body = (await c.req.json()) as { endpoint?: unknown };
    endpoint = typeof body.endpoint === "string" ? body.endpoint.trim() : "";
  } catch {
    endpoint = "";
  }
  if (!endpoint) {
    throw new HTTPException(400, { message: "Missing push endpoint" });
  }
  await deletePushSubscription(c.env.DB, user.id, endpoint);
  return c.json({ ok: true });
});

export async function pollActiveGenerations(env: Env): Promise<{ polled: number }> {
  const { results } = await env.DB.prepare(
    `SELECT * FROM generations
     WHERE status NOT IN ('succeeded', 'failed', 'cancelled')
     ORDER BY updated_at ASC
     LIMIT 80`,
  ).all<GenerationRow & { user_id: string }>();
  const rows = results ?? [];
  const users = new Map<string, UserRow>();
  const resolvers = new Map<string, ProviderKeyFor>();
  let polled = 0;
  for (const row of rows) {
    if (!row.user_id) continue;
    let user = users.get(row.user_id);
    if (!user) {
      const loaded = await env.DB.prepare(`SELECT * FROM users WHERE id = ?`)
        .bind(row.user_id)
        .first<UserRow>();
      if (!loaded) continue;
      user = loaded;
      users.set(row.user_id, loaded);
    }
    let keyFor = resolvers.get(user.id);
    if (!keyFor) {
      keyFor = providerKeyResolver(env.DB, user, env.ENCRYPTION_KEY);
      resolvers.set(user.id, keyFor);
    }
    await syncGenerationRow(env, user.id, keyFor, row, {
      persistMissing: true,
      pollActive: true,
    });
    polled += 1;
  }
  return { polled };
}

export { app };
export { InlineRunner };

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return app.fetch(request, env, ctx);
  },
  scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(pollActiveGenerations(env));
  },
};
