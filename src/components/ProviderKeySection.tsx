import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { providerDisplayLabel, type ProviderId, type ProviderSummary } from "../lib/providers";
import { StatusWait } from "./StatusWait";

/**
 * Settings for one provider other than Oxen (#92): save or remove the key, the live balance, and
 * "Allow pricier fallback hosts" (off by default). Laid out like the Oxen key section. The key is
 * sent once and never shown again.
 */
export function ProviderKeySection({
  provider,
  placeholder,
  host,
  onChange,
}: {
  provider: ProviderSummary;
  /** What a key looks like, e.g. llmr_sk_…. */
  placeholder: string;
  /** The host the key is sent to, named in the description. */
  host: string;
  onChange: () => Promise<void> | void;
}) {
  const id: ProviderId = provider.id;
  const label = providerDisplayLabel(id);
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [balance, setBalance] = useState<number | null>(null);

  const loadBalance = useCallback(async () => {
    if (!provider.hasKey) {
      setBalance(null);
      return;
    }
    try {
      setBalance((await api.providerBalance(id)).remaining);
    } catch {
      setBalance(null);
    }
  }, [id, provider.hasKey]);

  useEffect(() => {
    void loadBalance();
  }, [loadBalance]);

  async function run(label: string, work: () => Promise<string>) {
    setBusy(true);
    setWait(label);
    setError(null);
    setMessage(null);
    try {
      setMessage(await work());
      await onChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
      setWait(null);
    }
  }

  const fallbacks = provider.settings.allowFallbacks === true;

  return (
    <section className="provider-key-section" aria-labelledby={`provider-${id}`}>
      <h3 id={`provider-${id}`}>{label} API key</h3>
      <p>
        Encrypted at rest and only sent server-side to <code>{host}</code>. Runs video jobs when you pick{" "}
        {label} in the composer. Studio keeps its own copy of every result.
      </p>
      <label htmlFor={`provider-key-${id}`}>API key</label>
      <input
        id={`provider-key-${id}`}
        className="field"
        type="password"
        placeholder={provider.hasKey ? "•••••••• (saved — paste to replace)" : placeholder}
        value={apiKey}
        onChange={(e) => setApiKey(e.target.value)}
        autoComplete="off"
      />
      {provider.hasKey ? (
        <p className="provider-balance">
          Balance: {balance != null ? `$${balance.toFixed(2)}` : "—"}
        </p>
      ) : null}
      {provider.hasKey ? (
        <label className="settings-check">
          <input
            type="checkbox"
            checked={fallbacks}
            disabled={busy}
            onChange={(e) => {
              const next = e.target.checked;
              void run("Saving", async () => {
                await api.saveProviderSettings(id, { allowFallbacks: next });
                return next
                  ? "Pricier fallback hosts are allowed. The price shows a likely top too."
                  : "Fallback is off. Jobs run only on the quoted host.";
              });
            }}
          />
          Allow pricier fallback hosts
        </label>
      ) : null}
      {provider.hasKey ? (
        <p className="settings-hint">
          Off: a job runs only on the host it was priced for. On: {label} may use another host if that one is
          busy, and Generate also shows the likely top price. Either way the price is {label}’s estimate; what it
          actually charged is recorded after the job.
        </p>
      ) : null}
      {message ? <p className="settings-ok">{message}</p> : null}
      {error ? <p className="settings-bad">{error}</p> : null}
      <div className="modal-actions">
        {provider.hasKey ? (
          <button
            className="ghost-btn"
            disabled={busy}
            onClick={() =>
              void run("Removing key", async () => {
                await api.clearProviderKey(id);
                return `${label} API key removed.`;
              })
            }
          >
            Remove key
          </button>
        ) : null}
        <button
          className="primary-btn"
          style={{ marginLeft: "auto" }}
          disabled={busy || !apiKey.trim()}
          onClick={() =>
            void run("Saving key", async () => {
              await api.saveProviderKey(id, apiKey);
              setApiKey("");
              return `${label} API key saved.`;
            })
          }
        >
          Save key
        </button>
      </div>
      {wait ? <StatusWait label={wait} /> : null}
    </section>
  );
}
