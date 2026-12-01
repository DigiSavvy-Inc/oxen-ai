import { useEffect, useMemo, useState } from "react";
import { useAuth } from "../auth/AuthContext";
import {
  ALL_MODES,
  MODE_LABELS,
  api,
  type ApiToken,
  type GenerationMode,
  type OxenModel,
  type InstanceBranding,
  type StudioSettings,
} from "../lib/api";
import { brandMarkClass, DEFAULT_LOGO_URL, DEFAULT_SITE_NAME } from "../lib/branding";
import { copyText } from "../lib/clipboard";
import { timeAgo } from "../lib/time-ago";
import { oxenFilesNote } from "../lib/media-delete";
import { defaultModelChoices, modelLabel } from "../lib/model-menu";
import { MODE_ICON_LABELS, modelModes } from "../lib/mode-icons";
import { ModeIcon, ModeIcons } from "./ModeIcon";
import { ModelMenu } from "./ModelMenu";
import {
  canPromptInstall,
  canUseNotifications,
  disablePushNotifications,
  enablePushNotifications,
  isStandaloneDisplay,
  notificationPermission,
  onInstallAvailable,
  promptInstall,
} from "../lib/pwa";
import { StatusWait } from "./StatusWait";
import { ProviderKeySection } from "./ProviderKeySection";
import type { ProviderSummary } from "../lib/providers";
import {
  DEFAULT_HISTORY_PAGE_SIZE,
  HISTORY_PAGE_SIZES,
  clampHistoryPageSize,
} from "../../worker/history-page-size";
import { clampVideoThumbSeconds, MAX_VIDEO_THUMB_SECONDS } from "../../worker/video-thumb";

type AllowRow = {
  github_login: string;
  added_by: string | null;
  created_at: number;
};

type SettingsPane =
  | "api-key"
  | "api-tokens"
  | "models"
  | "library"
  | "notifications"
  | "cleanup"
  | "branding"
  | "allowlist";
type CleanupAction = "failed" | "thumbs" | "all";

function cleanupWaitLabel(action: CleanupAction): string {
  switch (action) {
    case "failed":
      return "Deleting failed jobs";
    case "thumbs":
      return "Building missing thumbnails";
    case "all":
      return "Deleting all media";
    default: {
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}

export function SettingsModal({
  onClose,
  favorites,
  settings,
  onSettingsChange,
  onFavoritesChange,
  onLibraryCleanup,
  branding,
  onBrandingChange,
  providers,
  onProvidersChange,
}: {
  /** Providers other than Oxen get their own key section (#92). */
  providers?: ProviderSummary[];
  onProvidersChange?: () => Promise<void> | void;
  onClose: () => void;
  favorites: OxenModel[];
  settings: StudioSettings | null;
  onSettingsChange: (settings: StudioSettings) => void;
  onFavoritesChange: () => Promise<void> | void;
  onLibraryCleanup?: (action: "failed" | "thumbs" | "all") => void;
  branding: InstanceBranding;
  onBrandingChange: (branding: InstanceBranding) => void;
}) {
  const { user, setHasOxenKey } = useAuth();
  const [pane, setPane] = useState<SettingsPane>("api-key");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [keyWait, setKeyWait] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [org, setOrg] = useState("");
  const [admins, setAdmins] = useState<string[]>([]);
  const [rows, setRows] = useState<AllowRow[]>([]);
  const [login, setLogin] = useState("");
  const [allowBusy, setAllowBusy] = useState(false);
  const [allowError, setAllowError] = useState<string | null>(null);
  const [modelSearch, setModelSearch] = useState("");
  const [modelHits, setModelHits] = useState<OxenModel[]>([]);
  const [catalogByMode, setCatalogByMode] = useState<
    Partial<Record<GenerationMode, OxenModel[]>>
  >({});
  const [catalogLoading, setCatalogLoading] = useState(false);
  // A starred or searched row may carry less than the catalog's copy, so read kinds from the catalog first.
  const catalogById = useMemo(() => {
    const byId = new Map<string, OxenModel>();
    for (const mode of ALL_MODES) {
      for (const item of catalogByMode[mode] ?? []) byId.set(item.id, item);
    }
    return byId;
  }, [catalogByMode]);
  const kindsOf = (item: OxenModel) => modelModes(catalogById.get(item.id) ?? item);
  const [modelBusy, setModelBusy] = useState(false);
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [cleanupRunning, setCleanupRunning] = useState<CleanupAction | null>(null);
  const [cleanupMessage, setCleanupMessage] = useState<string | null>(null);
  const [cleanupError, setCleanupError] = useState<string | null>(null);
  const cleanupBusy = cleanupRunning !== null;
  const [nukeConfirm, setNukeConfirm] = useState(false);
  const [nukeOxen, setNukeOxen] = useState(true);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [notifyPermission, setNotifyPermission] = useState<
    NotificationPermission | "unsupported"
  >(() => notificationPermission());
  const [notifyBusy, setNotifyBusy] = useState(false);
  const [notifyMessage, setNotifyMessage] = useState<string | null>(null);
  const [notifyError, setNotifyError] = useState<string | null>(null);
  const [installReady, setInstallReady] = useState(() => canPromptInstall());
  const [installed, setInstalled] = useState(() => isStandaloneDisplay());
  const [siteName, setSiteName] = useState(branding.savedName ?? "");
  const [clearLogo, setClearLogo] = useState(false);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [brandBusy, setBrandBusy] = useState(false);
  const [brandMessage, setBrandMessage] = useState<string | null>(null);
  const [brandError, setBrandError] = useState<string | null>(null);
  const [tokens, setTokens] = useState<ApiToken[]>([]);
  const [tokensReady, setTokensReady] = useState(true);
  const [tokenName, setTokenName] = useState("");
  const [tokenCap, setTokenCap] = useState("5");
  const [tokenBusy, setTokenBusy] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [newToken, setNewToken] = useState<{ name: string; token: string } | null>(null);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [revokeConfirm, setRevokeConfirm] = useState<string | null>(null);

  async function loadTokens() {
    const data = await api.apiTokens();
    setTokens(data.tokens);
    setTokensReady(data.ready);
  }

  useEffect(() => {
    if (pane !== "api-tokens") return;
    let cancelled = false;
    void api
      .apiTokens()
      .then((data) => {
        if (cancelled) return;
        setTokens(data.tokens);
        setTokensReady(data.ready);
      })
      .catch((err) => {
        if (!cancelled) setTokenError(err instanceof Error ? err.message : "Failed to load tokens");
      });
    return () => {
      cancelled = true;
    };
  }, [pane]);

  async function createApiToken() {
    setTokenBusy(true);
    setTokenError(null);
    try {
      const created = await api.createApiToken(tokenName.trim(), Number(tokenCap));
      setNewToken({ name: created.item.name, token: created.token });
      setTokenCopied(false);
      setTokenName("");
      await loadTokens();
    } catch (err) {
      setTokenError(err instanceof Error ? err.message : "Failed to create token");
    } finally {
      setTokenBusy(false);
    }
  }

  async function copyNewToken() {
    if (!newToken) return;
    setTokenCopied(await copyText(newToken.token));
  }

  async function revokeApiToken(id: string) {
    setTokenBusy(true);
    setTokenError(null);
    try {
      await api.revokeApiToken(id);
      setRevokeConfirm(null);
      await loadTokens();
    } catch (err) {
      setTokenError(err instanceof Error ? err.message : "Failed to revoke token");
    } finally {
      setTokenBusy(false);
    }
  }

  async function loadAllowlist() {
    const data = await api.allowlist();
    setOrg(data.org);
    setAdmins(data.admins);
    setRows(data.allowlist);
  }

  useEffect(() => {
    if (!user?.isAdmin) return;
    void loadAllowlist().catch((err) =>
      setAllowError(err instanceof Error ? err.message : "Failed to load allowlist"),
    );
  }, [user?.isAdmin]);

  function chooseLogo(file: File | null) {
    if (logoPreview) URL.revokeObjectURL(logoPreview);
    setLogoFile(file);
    setLogoPreview(file ? URL.createObjectURL(file) : null);
    if (file) setClearLogo(false);
  }

  useEffect(() => {
    return onInstallAvailable(() => setInstallReady(canPromptInstall()));
  }, []);

  useEffect(() => {
    if (pane !== "notifications") return;
    void api
      .pushConfig()
      .then((data) => {
        setPushEnabled(data.enabled);
        setPushSubscribed(data.subscribed);
      })
      .catch((err) =>
        setNotifyError(err instanceof Error ? err.message : "Failed to load notification settings"),
      );
  }, [pane]);

  useEffect(() => {
    if (pane !== "models" || !user?.hasOxenKey) return;
    let cancelled = false;
    setCatalogLoading(true);
    void Promise.all(
      ALL_MODES.map(async (mode) => {
        const data = await api.models(mode);
        return [mode, data.models] as const;
      }),
    )
      .then((entries) => {
        if (cancelled) return;
        const next: Partial<Record<GenerationMode, OxenModel[]>> = {};
        for (const [mode, models] of entries) next[mode] = models;
        setCatalogByMode(next);
      })
      .catch((err) => {
        if (!cancelled) {
          setModelError(err instanceof Error ? err.message : "Failed to load models");
        }
      })
      .finally(() => {
        if (!cancelled) setCatalogLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pane, user?.hasOxenKey]);

  useEffect(() => {
    if (!user?.hasOxenKey || !modelSearch.trim()) {
      setModelHits([]);
      return;
    }
    const handle = window.setTimeout(() => {
      void api
        .searchModels("", modelSearch.trim())
        .then((data) => setModelHits(data.models))
        .catch((err) =>
          setModelError(err instanceof Error ? err.message : "Search failed"),
        );
    }, 300);
    return () => window.clearTimeout(handle);
  }, [modelSearch, user?.hasOxenKey]);

  async function saveBranding() {
    setBrandBusy(true);
    setBrandError(null);
    setBrandMessage(null);
    try {
      if (logoFile && logoFile.size > 512 * 1024) {
        setBrandError("Logo must be 512 KB or smaller");
        return;
      }
      const dropLogo = clearLogo && !logoFile;
      let next = await api.saveBranding({ name: siteName, clearLogo: dropLogo });
      if (logoFile && !clearLogo) {
        next = await api.saveBrandingLogo(logoFile);
      }
      onBrandingChange(next);
      setSiteName(next.savedName ?? "");
      setClearLogo(false);
      chooseLogo(null);
      setBrandMessage(
        next.savedName || next.customLogo
          ? "Site name and logo saved."
          : "Using the Oxen Studio defaults.",
      );
    } catch (err) {
      setBrandError(err instanceof Error ? err.message : "Failed to save branding");
    } finally {
      setBrandBusy(false);
    }
  }

  function selectPane(next: SettingsPane) {
    setPane(next);
    if (next !== "cleanup") setNukeConfirm(false);
    if (next !== "api-tokens") {
      setRevokeConfirm(null);
      setNewToken(null);
    }
  }

  async function save() {
    setBusy(true);
    setKeyWait("Saving key");
    setError(null);
    setMessage(null);
    try {
      await api.saveOxenKey(apiKey);
      setHasOxenKey(true);
      setApiKey("");
      setMessage("Oxen API key saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save key");
    } finally {
      setBusy(false);
      setKeyWait(null);
    }
  }

  async function clear() {
    setBusy(true);
    setKeyWait("Removing key");
    setError(null);
    try {
      await api.clearOxenKey();
      setHasOxenKey(false);
      setMessage("Oxen API key removed.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to clear key");
    } finally {
      setBusy(false);
      setKeyWait(null);
    }
  }

  async function addAllowlistUser() {
    setAllowBusy(true);
    setAllowError(null);
    try {
      await api.addAllowlist(login);
      setLogin("");
      await loadAllowlist();
    } catch (err) {
      setAllowError(err instanceof Error ? err.message : "Failed to add user");
    } finally {
      setAllowBusy(false);
    }
  }

  async function removeAllowlistUser(name: string) {
    setAllowBusy(true);
    setAllowError(null);
    try {
      await api.removeAllowlist(name);
      await loadAllowlist();
    } catch (err) {
      setAllowError(err instanceof Error ? err.message : "Failed to remove user");
    } finally {
      setAllowBusy(false);
    }
  }

  async function setModeDefault(mode: GenerationMode, modelId: string) {
    setModelBusy(true);
    setModelError(null);
    try {
      const nextMap = { ...(settings?.defaultModelByMode ?? {}) };
      if (modelId) nextMap[mode] = modelId;
      else delete nextMap[mode];
      const next = await api.saveStudioSettings({
        defaultModelByMode: nextMap,
      });
      onSettingsChange(next);
    } catch (err) {
      setModelError(err instanceof Error ? err.message : "Failed to save default");
    } finally {
      setModelBusy(false);
    }
  }

  async function setVideoThumbSeconds(value: string) {
    setLibraryBusy(true);
    setLibraryError(null);
    try {
      const next = await api.saveStudioSettings({
        videoThumbSeconds: clampVideoThumbSeconds(value),
      });
      onSettingsChange(next);
    } catch (err) {
      setLibraryError(err instanceof Error ? err.message : "Failed to save library settings");
    } finally {
      setLibraryBusy(false);
    }
  }

  async function setHistoryPageSize(value: string) {
    setLibraryBusy(true);
    setLibraryError(null);
    try {
      const next = await api.saveStudioSettings({
        historyPageSize: clampHistoryPageSize(value),
      });
      onSettingsChange(next);
    } catch (err) {
      setLibraryError(err instanceof Error ? err.message : "Failed to save library settings");
    } finally {
      setLibraryBusy(false);
    }
  }

  async function toggleFavorite(id: string, favorited: boolean) {
    setModelBusy(true);
    setModelError(null);
    try {
      if (favorited) await api.unfavorite(id);
      else await api.favorite(id);
      await onFavoritesChange();
    } catch (err) {
      setModelError(err instanceof Error ? err.message : "Failed to update favorite");
    } finally {
      setModelBusy(false);
    }
  }

  async function installApp() {
    setNotifyError(null);
    const outcome = await promptInstall();
    if (outcome === "accepted") {
      setInstallReady(false);
      setInstalled(true);
      setNotifyMessage(`${branding.name} is installing. Open it from your home screen.`);
      return;
    }
    if (outcome === "unavailable") {
      setNotifyError("Your browser did not offer an install prompt. Use the Add to Home Screen steps below.");
    }
  }

  async function enableNotifications() {
    setNotifyBusy(true);
    setNotifyError(null);
    setNotifyMessage(null);
    try {
      const result = await enablePushNotifications();
      setNotifyPermission(result.permission);
      setPushSubscribed(result.subscribed);
      if (result.permission === "denied") {
        setNotifyError("Notifications are blocked. Allow them for this site in your phone settings.");
      } else if (result.permission === "unsupported") {
        setNotifyError("This browser does not support notifications.");
      } else if (result.subscribed) {
        setNotifyMessage(
          `You’ll get a notification when a generation finishes, even if ${branding.name} is closed.`,
        );
      } else {
        setNotifyMessage(
          `Notifications are on while ${branding.name} is open. Install the app and enable again for alerts after you leave.`,
        );
      }
    } catch (err) {
      setNotifyError(err instanceof Error ? err.message : "Failed to enable notifications");
    } finally {
      setNotifyBusy(false);
    }
  }

  async function disableNotifications() {
    setNotifyBusy(true);
    setNotifyError(null);
    setNotifyMessage(null);
    try {
      await disablePushNotifications();
      setPushSubscribed(false);
      setNotifyMessage("Push notifications turned off on this device.");
    } catch (err) {
      setNotifyError(err instanceof Error ? err.message : "Failed to disable notifications");
    } finally {
      setNotifyBusy(false);
    }
  }

  async function runCleanup(action: CleanupAction, fromOxen = false) {
    setCleanupRunning(action);
    setCleanupError(null);
    setCleanupMessage(null);
    try {
      const result = await api.cleanupLibrary(action, { fromOxen });
      onLibraryCleanup?.(action);
      switch (action) {
        case "failed":
          setCleanupMessage(
            result.deleted === 0
              ? "No failed or cancelled jobs to remove."
              : `Removed ${result.deleted} job${result.deleted === 1 ? "" : "s"} from the library.`,
          );
          break;
        case "thumbs": {
          const more = result.remaining ? " Run again to continue." : "";
          setCleanupMessage(
            result.built === 0
              ? "No missing thumbnails to build."
              : `Built ${result.built} thumbnail${result.built === 1 ? "" : "s"}.${more}`,
          );
          break;
        }
        case "all": {
          const oxenFiles = fromOxen ? oxenFilesNote(result) : "";
          const oxenNote = oxenFiles ? ` ${oxenFiles}` : fromOxen ? " There were no Oxen files to remove." : "";
          setCleanupMessage(
            result.deleted === 0
              ? `Studio media is empty.${oxenNote}`
              : `Removed ${result.deleted} job${result.deleted === 1 ? "" : "s"} from Studio.${oxenNote}`,
          );
          setNukeConfirm(false);
          break;
        }
        default: {
          const _exhaustive: never = action;
          return _exhaustive;
        }
      }
    } catch (err) {
      setCleanupError(err instanceof Error ? err.message : "Cleanup failed");
    } finally {
      setCleanupRunning(null);
    }
  }

  function renderPane(selected: SettingsPane) {
    switch (selected) {
      case "api-key":
        return (
          <>
            <h3>Oxen API key</h3>
            <p>
              Encrypted at rest and only sent server-side to{" "}
              <code>hub.oxen.ai</code>. Get a key from your Oxen account settings.
            </p>
            <label htmlFor="oxen-key">API key</label>
            <input
              id="oxen-key"
              className="field"
              type="password"
              placeholder={user?.hasOxenKey ? "•••••••• (saved — paste to replace)" : "oxen_…"}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              autoComplete="off"
            />
            {message ? <p className="settings-ok">{message}</p> : null}
            {error ? <p className="settings-bad">{error}</p> : null}
            <div className="modal-actions">
              {user?.hasOxenKey ? (
                <button className="ghost-btn" disabled={busy} onClick={() => void clear()}>
                  Remove key
                </button>
              ) : null}
              <button
                className="primary-btn"
                style={{ marginLeft: "auto" }}
                disabled={busy || !apiKey.trim()}
                onClick={() => void save()}
              >
                Save key
              </button>
            </div>
            {keyWait ? <StatusWait label={keyWait} /> : null}
            {(providers ?? [])
              .filter((provider) => provider.id === "videorouter")
              .map((provider) => (
                <ProviderKeySection
                  key={provider.id}
                  provider={provider}
                  placeholder="llmr_sk_…"
                  host="videorouter.sh"
                  onChange={() => onProvidersChange?.()}
                />
              ))}
          </>
        );
      case "models":
        return (
          <>
            <h3>Models</h3>
            <p>
              Stars are stored on your Oxen account. Optional defaults are per
              Studio user and start empty. Each menu lists models that support
              that mode.
            </p>
            {!user?.hasOxenKey ? (
              <p className="settings-bad">Add an Oxen API key first.</p>
            ) : (
              <>
                {catalogLoading ? <StatusWait label="Loading models" /> : null}
                {ALL_MODES.map((mode) => {
                  const current = settings?.defaultModelByMode[mode];
                  const choices = defaultModelChoices(
                    catalogByMode[mode] ?? [],
                    favorites,
                    current,
                  );
                  return (
                    <div className="settings-default" key={mode}>
                      <span className="settings-default-label">
                        <ModeIcon mode={mode} />
                        Default · {MODE_LABELS[mode]}
                      </span>
                      <ModelMenu
                        block
                        id={`default-${mode}`}
                        label={`Default for ${MODE_ICON_LABELS[mode]}`}
                        emptyOption="None"
                        models={[...choices.preferred, ...choices.rest]}
                        preferred={favorites}
                        value={current || ""}
                        disabled={modelBusy || catalogLoading}
                        onChange={(id) => void setModeDefault(mode, id)}
                      />
                    </div>
                  );
                })}
                <h3>Preferred</h3>
                <div className="allow-list">
                  {favorites.length === 0 ? (
                    <div className="history-empty" style={{ margin: 0 }}>
                      No Oxen favorites yet. Search below and star a model.
                    </div>
                  ) : (
                    favorites.map((item) => (
                      <div className="allow-row" key={item.id}>
                        <span className="allow-row-name">{modelLabel(item)}</span>
                        <ModeIcons modes={kindsOf(item)} />
                        <button
                          className="ghost-btn"
                          disabled={modelBusy}
                          onClick={() => void toggleFavorite(item.id, true)}
                        >
                          Unstar
                        </button>
                      </div>
                    ))
                  )}
                </div>
                <label htmlFor="model-search">Find a model to star</label>
                <input
                  id="model-search"
                  className="field"
                  placeholder="seedream, gpt-image, kling…"
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                />
                <div className="allow-list">
                  {modelHits.map((item) => {
                    const starred = favorites.some((fav) => fav.id === item.id);
                    return (
                      <div className="allow-row" key={`hit-${item.id}`}>
                        <span className="allow-row-name">{modelLabel(item)}</span>
                        <ModeIcons modes={kindsOf(item)} />
                        <button
                          className="ghost-btn"
                          disabled={modelBusy}
                          onClick={() => void toggleFavorite(item.id, starred)}
                        >
                          {starred ? "Unstar" : "Star"}
                        </button>
                      </div>
                    );
                  })}
                </div>
                {modelError ? <p className="settings-bad">{modelError}</p> : null}
                {modelBusy ? <StatusWait label="Updating models" /> : null}
              </>
            )}
          </>
        );
      case "library":
        return (
          <>
            <h3>Library</h3>
            <p>
              How many history groups to show at once. A group of variations counts as one.
              The default is {DEFAULT_HISTORY_PAGE_SIZE}. Older work stays on the next pages.
            </p>
            <label htmlFor="history-page-size">
              History per page
              <select
                id="history-page-size"
                className="field"
                disabled={libraryBusy}
                value={settings?.historyPageSize ?? DEFAULT_HISTORY_PAGE_SIZE}
                onChange={(event) => void setHistoryPageSize(event.target.value)}
              >
                {HISTORY_PAGE_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </label>
            <label htmlFor="video-thumb-seconds">
              Video still, seconds into the clip
              <input
                id="video-thumb-seconds"
                className="field"
                type="number"
                min={0}
                max={MAX_VIDEO_THUMB_SECONDS}
                step={0.5}
                disabled={libraryBusy}
                defaultValue={settings?.videoThumbSeconds ?? 1}
                key={settings?.videoThumbSeconds ?? 1}
                onBlur={(event) => void setVideoThumbSeconds(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void setVideoThumbSeconds((event.target as HTMLInputElement).value);
                  }
                }}
              />
            </label>
            <p>Gallery tiles grab one frame at this time. A shorter clip uses its last moment.</p>
            {libraryError ? <p className="settings-bad">{libraryError}</p> : null}
            {libraryBusy ? <StatusWait label="Saving library settings" /> : null}
          </>
        );
      case "notifications":
        return (
          <>
            <h3>Install {branding.name}</h3>
            <p>
              Add it to your phone’s home screen so it opens like an app. iPhone needs this
              step before notifications can work in the background.
            </p>
            {installed ? (
              <p className="settings-ok">This session is already running as an installed app.</p>
            ) : (
              <ol className="settings-steps">
                <li>
                  <strong>iPhone / iPad:</strong> Safari → Share → Add to Home Screen.
                </li>
                <li>
                  <strong>Android:</strong> Chrome menu → Install app or Add to Home Screen.
                </li>
                <li>
                  <strong>Desktop Chrome:</strong> the install icon in the address bar, or the
                  button below when it appears.
                </li>
              </ol>
            )}
            {!installed && installReady ? (
              <div className="modal-actions" style={{ justifyContent: "flex-start" }}>
                <button
                  type="button"
                  className="primary-btn"
                  style={{ marginLeft: 0 }}
                  onClick={() => void installApp()}
                >
                  Install {branding.name}
                </button>
              </div>
            ) : null}

            <h3>Notifications</h3>
            <p>
              Get an alert when an image or video finishes. On iPhone, open the installed app
              first, then tap Enable.
            </p>
            {!canUseNotifications() ? (
              <p className="settings-bad">This browser does not support notifications.</p>
            ) : (
              <div className="modal-actions" style={{ justifyContent: "flex-start" }}>
                {pushSubscribed || notifyPermission === "granted" ? (
                  <button
                    type="button"
                    className="ghost-btn"
                    disabled={notifyBusy}
                    onClick={() => void disableNotifications()}
                  >
                    Turn off
                  </button>
                ) : null}
                <button
                  type="button"
                  className="primary-btn"
                  style={{ marginLeft: 0 }}
                  disabled={notifyBusy}
                  onClick={() => void enableNotifications()}
                >
                  Enable notifications
                </button>
              </div>
            )}
            {pushEnabled && pushSubscribed ? (
              <p className="settings-ok">Background alerts are on for this device.</p>
            ) : null}
            {!pushEnabled && notifyPermission === "granted" ? (
              <p>
                Local alerts work while the app is open. Background push is not configured on
                this server yet.
              </p>
            ) : null}
            {notifyMessage ? <p className="settings-ok">{notifyMessage}</p> : null}
            {notifyError ? <p className="settings-bad">{notifyError}</p> : null}
            {notifyBusy ? <StatusWait label="Updating notifications" /> : null}
          </>
        );
      case "cleanup":
        return (
          <>
            <h3>Library cleanup</h3>
            <p>
              Removes jobs from {branding.name} and their files in R2. Delete in the library
              asks first: Remove from Studio keeps the Oxen copy, Delete everywhere also removes
              the file from your Oxen repo. Queue billing is unchanged.
              Thumbnails are 320px JPEGs for the library grid; full results stay for the canvas
              and downloads.
            </p>
            <div className="modal-actions" style={{ justifyContent: "flex-start" }}>
              <button
                type="button"
                className="ghost-btn"
                disabled={cleanupBusy}
                onClick={() => void runCleanup("failed")}
              >
                {cleanupRunning === "failed" ? "Deleting…" : "Delete failed jobs"}
              </button>
              <button
                type="button"
                className="ghost-btn"
                disabled={cleanupBusy}
                onClick={() => void runCleanup("thumbs")}
              >
                {cleanupRunning === "thumbs" ? "Building…" : "Build missing thumbnails"}
              </button>
            </div>
            {cleanupRunning ? <StatusWait label={cleanupWaitLabel(cleanupRunning)} /> : null}
            {cleanupMessage ? <p className="settings-ok">{cleanupMessage}</p> : null}
            {cleanupError ? <p className="settings-bad">{cleanupError}</p> : null}
            <div className="settings-danger">
              <h4>Delete all media</h4>
              <p>
                Permanently removes every generation for this account from D1 and R2, including
                uploads. Optionally also removes the matching files from your Oxen repo. Oxen
                storage stays the same, because the repo history keeps removed files. Queue
                billing is unchanged.
              </p>
              <label className="settings-check" htmlFor="nuke-oxen">
                <input
                  id="nuke-oxen"
                  type="checkbox"
                  checked={nukeOxen}
                  onChange={(e) => setNukeOxen(e.target.checked)}
                  disabled={cleanupBusy}
                />
                Also delete from Oxen
              </label>
              <div className="modal-actions" style={{ justifyContent: "flex-start" }}>
                {nukeConfirm ? (
                  <>
                    <button
                      type="button"
                      className="ghost-btn"
                      disabled={cleanupBusy}
                      onClick={() => setNukeConfirm(false)}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="ghost-btn danger-btn"
                      disabled={cleanupBusy}
                      onClick={() => void runCleanup("all", nukeOxen)}
                    >
                      Yes, delete everything
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="ghost-btn danger-btn"
                    disabled={cleanupBusy}
                    onClick={() => setNukeConfirm(true)}
                  >
                    Delete all media
                  </button>
                )}
              </div>
            </div>
          </>
        );
      case "branding": {
        const previewName = siteName.trim() || DEFAULT_SITE_NAME;
        const previewLogo = logoPreview
          ? logoPreview
          : clearLogo
            ? DEFAULT_LOGO_URL
            : branding.logoUrl;
        return (
          <>
            <h3>Site name and logo</h3>
            <p>
              Everyone on this instance sees the same name and logo: the browser title,
              favicon, sign-in page, and navigation. Leave the name blank to use Oxen Studio.
              Save with the default logo checked to restore Oxen’s mark.
            </p>
            <label htmlFor="site-name">Site name</label>
            <input
              id="site-name"
              className="field"
              placeholder={DEFAULT_SITE_NAME}
              value={siteName}
              maxLength={80}
              onChange={(e) => setSiteName(e.target.value)}
            />
            <div className="brand" style={{ margin: "14px 0" }}>
              <img className={brandMarkClass(previewLogo)} src={previewLogo} alt="" />
              <div className="brand-copy">
                <strong>{previewName}</strong>
                <span>Preview</span>
              </div>
            </div>
            <label htmlFor="site-logo">Logo</label>
            <input
              id="site-logo"
              className="settings-logo-input"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
              disabled={brandBusy || clearLogo}
              onChange={(e) => {
                chooseLogo(e.target.files?.[0] ?? null);
              }}
            />
            <label className="settings-check" htmlFor="clear-logo">
              <input
                id="clear-logo"
                type="checkbox"
                checked={clearLogo || (!branding.customLogo && !logoFile)}
                disabled={brandBusy || (!branding.customLogo && !logoFile)}
                onChange={(e) => {
                  setClearLogo(e.target.checked);
                  if (e.target.checked) chooseLogo(null);
                }}
              />
              Use the default logo
            </label>
            <div className="modal-actions" style={{ justifyContent: "flex-start" }}>
              <button
                type="button"
                className="primary-btn"
                style={{ marginLeft: 0 }}
                disabled={brandBusy}
                onClick={() => void saveBranding()}
              >
                Save
              </button>
            </div>
            {brandMessage ? <p className="settings-ok">{brandMessage}</p> : null}
            {brandError ? <p className="settings-bad">{brandError}</p> : null}
            {brandBusy ? <StatusWait label="Saving site name" /> : null}
          </>
        );
      }
      case "api-tokens": {
        const capValue = Number(tokenCap);
        const capValid = Number.isFinite(capValue) && capValue >= 0.5 && capValue <= 500;
        return (
          <>
            <h3>API tokens</h3>
            <p>
              A token lets a script or an agent use the Studio API as you: generate, read your
              library, and organise galleries, slots, and collections. It cannot change settings
              or delete anything. Each token has a daily dollar cap; the day is UTC.
            </p>
            {!tokensReady ? <p className="settings-bad">API tokens are not available yet.</p> : null}
            {newToken ? (
              <div className="token-reveal">
                <label htmlFor="new-token">New token: {newToken.name}</label>
                <div className="allow-add">
                  <input
                    id="new-token"
                    className="field token-value"
                    readOnly
                    value={newToken.token}
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <button
                    type="button"
                    className="primary-btn"
                    style={{ marginLeft: 0 }}
                    onClick={() => void copyNewToken()}
                  >
                    {tokenCopied ? "Copied" : "Copy"}
                  </button>
                </div>
                <p>This is the only time it is shown.</p>
                <button type="button" className="ghost-btn" onClick={() => setNewToken(null)}>
                  Done
                </button>
              </div>
            ) : null}
            <div className="allow-list" aria-label="API tokens">
              {tokens.length === 0 ? (
                <div className="history-empty" style={{ margin: 0 }}>
                  No tokens yet.
                </div>
              ) : (
                tokens.map((token) => (
                  <div className="allow-row token-row" key={token.id}>
                    <span>
                      <strong>{token.name}</strong> <code>{token.prefix}…</code>
                      <span className="token-meta">
                        ${token.dailyCapUsd.toFixed(2)} a day · ${token.spentTodayUsd.toFixed(2)} spent today ·{" "}
                        {token.lastUsedAt ? `used ${timeAgo(token.lastUsedAt)}` : "never used"}
                      </span>
                    </span>
                    {revokeConfirm === token.id ? (
                      <span className="token-revoke">
                        <button
                          type="button"
                          className="ghost-btn"
                          disabled={tokenBusy}
                          onClick={() => setRevokeConfirm(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="ghost-btn danger-btn"
                          disabled={tokenBusy}
                          onClick={() => void revokeApiToken(token.id)}
                        >
                          Yes, revoke
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="ghost-btn danger-btn"
                        disabled={tokenBusy}
                        onClick={() => setRevokeConfirm(token.id)}
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
            <label htmlFor="token-name">Name</label>
            <input
              id="token-name"
              className="field"
              placeholder="Render agent"
              maxLength={60}
              value={tokenName}
              onChange={(e) => setTokenName(e.target.value)}
            />
            <label htmlFor="token-cap">Daily cap (USD, 0.50 to 500)</label>
            <div className="allow-add">
              <input
                id="token-cap"
                className="field"
                type="number"
                min={0.5}
                max={500}
                step={0.5}
                value={tokenCap}
                onChange={(e) => setTokenCap(e.target.value)}
              />
              <button
                type="button"
                className="primary-btn"
                style={{ marginLeft: 0 }}
                disabled={tokenBusy || !tokensReady || !tokenName.trim() || !capValid}
                onClick={() => void createApiToken()}
              >
                Create
              </button>
            </div>
            {tokenError ? <p className="settings-bad">{tokenError}</p> : null}
            {tokenBusy ? <StatusWait label="Updating tokens" /> : null}
          </>
        );
      }
      case "allowlist":
        return (
          <>
            <h3>Access allowlist</h3>
            <p>
              Org members of <strong>{org || "…"}</strong> can sign in automatically.
              Admins ({admins.join(", ") || "none configured"}) can also add individual
              GitHub users here.
            </p>
            <div className="allow-list">
              {rows.length === 0 ? (
                <div className="history-empty" style={{ margin: 0 }}>
                  No ad-hoc users yet.
                </div>
              ) : (
                rows.map((row) => (
                  <div className="allow-row" key={row.github_login}>
                    <span>
                      @{row.github_login}
                      {row.added_by ? (
                        <span style={{ color: "var(--text-dim)" }}> · by {row.added_by}</span>
                      ) : null}
                    </span>
                    <button
                      className="ghost-btn"
                      disabled={allowBusy}
                      onClick={() => void removeAllowlistUser(row.github_login)}
                    >
                      Remove
                    </button>
                  </div>
                ))
              )}
            </div>
            <label htmlFor="gh-login">GitHub username</label>
            <div className="allow-add">
              <input
                id="gh-login"
                className="field"
                placeholder="octocat"
                value={login}
                onChange={(e) => setLogin(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && login.trim() && !allowBusy) {
                    e.preventDefault();
                    void addAllowlistUser();
                  }
                }}
              />
              <button
                className="primary-btn"
                style={{ marginLeft: 0 }}
                disabled={allowBusy || !login.trim()}
                onClick={() => void addAllowlistUser()}
              >
                Add user
              </button>
            </div>
            {allowError ? <p className="settings-bad">{allowError}</p> : null}
            {allowBusy ? <StatusWait label="Updating allowlist" /> : null}
          </>
        );
      default: {
        const _exhaustive: never = selected;
        return _exhaustive;
      }
    }
  }

  return (
    <div className="modal-backdrop is-drawer" onClick={onClose}>
      <div className="modal settings-modal" onClick={(e) => e.stopPropagation()}>
        <div className="settings-head">
          <h2>Settings</h2>
          <button className="ghost-btn" type="button" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="settings-body">
          <nav className="settings-nav" aria-label="Settings">
            <button
              type="button"
              className={`settings-nav-btn${pane === "api-key" ? " active" : ""}`}
              onClick={() => selectPane("api-key")}
            >
              Providers
            </button>
            <button
              type="button"
              className={`settings-nav-btn${pane === "api-tokens" ? " active" : ""}`}
              onClick={() => selectPane("api-tokens")}
            >
              API tokens
            </button>
            <button
              type="button"
              className={`settings-nav-btn${pane === "models" ? " active" : ""}`}
              onClick={() => selectPane("models")}
            >
              Models
            </button>
            <button
              type="button"
              className={`settings-nav-btn${pane === "library" ? " active" : ""}`}
              onClick={() => selectPane("library")}
            >
              Library
            </button>
            <button
              type="button"
              className={`settings-nav-btn${pane === "notifications" ? " active" : ""}`}
              onClick={() => selectPane("notifications")}
            >
              Notifications
            </button>
            <button
              type="button"
              className={`settings-nav-btn${pane === "cleanup" ? " active" : ""}`}
              onClick={() => selectPane("cleanup")}
            >
              Cleanup
            </button>
            {user?.isAdmin ? (
              <button
                type="button"
                className={`settings-nav-btn${pane === "branding" ? " active" : ""}`}
                onClick={() => selectPane("branding")}
              >
                Branding
              </button>
            ) : null}
            {user?.isAdmin ? (
              <button
                type="button"
                className={`settings-nav-btn${pane === "allowlist" ? " active" : ""}`}
                onClick={() => selectPane("allowlist")}
              >
                Allowlist
              </button>
            ) : null}
          </nav>
          <div className="settings-pane">{renderPane(pane)}</div>
        </div>
      </div>
    </div>
  );
}
