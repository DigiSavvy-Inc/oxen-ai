import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { jobCostLabel } from "../lib/project-jobs";
import {
  rollUpSpend,
  SPEND_KINDS,
  type ProjectSpendJson,
  type SpendBucket,
  type SpendKind,
  type SpendRange,
  type SpendUnit,
} from "../../worker/project-spend";
import { Loader } from "./Loader";
import { providerDisplayLabel } from "../lib/providers";

type Props = {
  projectId: string;
  /** Changes when media moves in or out of the project, so the spend reloads (#104). */
  version?: number;
};

const KIND_LABELS: Record<SpendKind, string> = { image: "Images", video: "Video", audio: "Audio" };

/** "VideoRouter $1.92 · Oxen $0.40", shown once a job ran somewhere other than Oxen (#92). */
function spendProviderLine(spend: ProjectSpendJson): string | null {
  const entries = Object.entries(spend.providers ?? {}).filter(([, total]) => total && total.jobs > 0);
  if (!entries.some(([id]) => id !== "oxen")) return null;
  return entries
    .map(([id, total]) => `${providerDisplayLabel(id)} ${jobCostLabel(total?.usd ?? 0)}`)
    .join(" · ");
}

const RANGE_LABELS: Record<SpendRange, string> = {
  all: "All time",
  "30d": "Last 30 days",
  "7d": "Last 7 days",
};

const UNIT_LABELS: Record<SpendUnit, string> = { day: "By day", week: "By week", month: "By month" };

function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function jobsLabel(count: number): string {
  return `${count} ${count === 1 ? "job" : "jobs"}`;
}

function usd(amount: number): string {
  return jobCostLabel(amount);
}

function dateFromKey(key: string): Date {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(Date.UTC(year!, (month ?? 1) - 1, day ?? 1));
}

function bucketLabel(bucket: SpendBucket, unit: SpendUnit): string {
  const date = dateFromKey(bucket.start);
  if (unit === "month") {
    return date.toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" });
  }
  const day = date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  return unit === "week" ? `Week of ${day}` : day;
}

function firstCostedLabel(seconds: number): string {
  return new Date(seconds * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function ProjectSpend(props: Props) {
  const [range, setRange] = useState<SpendRange>("all");
  const [unit, setUnit] = useState<SpendUnit>("day");
  const [spend, setSpend] = useState<ProjectSpendJson | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(() => {
    const id = ++request.current;
    setLoading(true);
    setError(null);
    api
      .projectSpend(props.projectId, range, browserTimeZone())
      .then(({ spend: next }) => {
        if (id === request.current) setSpend(next);
      })
      .catch((err) => {
        if (id === request.current) setError(err instanceof Error ? err.message : "Couldn’t load the spend");
      })
      .finally(() => {
        if (id === request.current) setLoading(false);
      });
  }, [props.projectId, range]);

  useEffect(() => {
    load();
  }, [load, props.version]);

  const buckets = spend ? rollUpSpend(spend.days, unit) : [];
  const peak = Math.max(0, ...buckets.map((bucket) => bucket.total));
  const kinds = spend ? SPEND_KINDS.filter((kind) => spend.kinds[kind].jobs > 0) : [];

  return (
    <section className="jobs-panel spend-panel" aria-label="Spend">
      <div className="jobs-filters">
        <select
          className="field"
          aria-label="Range"
          value={range}
          onChange={(event) => setRange(event.target.value as SpendRange)}
        >
          {(Object.keys(RANGE_LABELS) as SpendRange[]).map((value) => (
            <option key={value} value={value}>
              {RANGE_LABELS[value]}
            </option>
          ))}
        </select>
        <button type="button" className="ghost-btn" disabled={loading} onClick={load}>
          Refresh
        </button>
      </div>
      {error ? <p className="settings-bad">{error}</p> : null}
      {loading && !spend ? (
        <div className="jobs-loading">
          <Loader size="sm" label="Loading spend" />
        </div>
      ) : null}
      {spend ? (
        <>
          {spend.total.jobs === 0 ? (
            <p className="project-rail-empty">
              {range === "all"
                ? "No costed jobs yet. Each run from this project records the estimate the composer showed, and the runs add up here."
                : `No costed jobs in the ${RANGE_LABELS[range].toLowerCase()}.`}
            </p>
          ) : (
            <>
              <dl className="spend-totals" aria-label="Totals">
                <div className="spend-total is-all">
                  <dt>Total</dt>
                  <dd>
                    <strong>{usd(spend.total.usd)}</strong>
                    <span>{jobsLabel(spend.total.jobs)}</span>
                  </dd>
                </div>
                {kinds.map((kind) => (
                  <div key={kind} className="spend-total">
                    <dt>
                      <span className={`spend-swatch is-${kind}`} aria-hidden />
                      {KIND_LABELS[kind]}
                    </dt>
                    <dd>
                      <strong>{usd(spend.kinds[kind].usd)}</strong>
                      <span>{jobsLabel(spend.kinds[kind].jobs)}</span>
                    </dd>
                  </div>
                ))}
              </dl>
              <div className="spend-when">
                <h4 className="job-heading">When</h4>
                <div className="spend-units" role="group" aria-label="Group by">
                  {(Object.keys(UNIT_LABELS) as SpendUnit[]).map((value) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={unit === value}
                      className={`spend-unit${unit === value ? " is-on" : ""}`}
                      onClick={() => setUnit(value)}
                    >
                      {UNIT_LABELS[value]}
                    </button>
                  ))}
                </div>
              </div>
              <ul className="spend-list">
                {buckets.map((bucket) => (
                  <li key={bucket.start} className="spend-row">
                    <span className="spend-row-head">
                      <span className="spend-row-date">{bucketLabel(bucket, unit)}</span>
                      <span className="spend-row-amount">
                        {usd(bucket.total)} · {jobsLabel(bucket.jobs)}
                      </span>
                    </span>
                    <span
                      className="spend-bar"
                      aria-hidden
                      style={{ width: `${peak > 0 ? Math.max(2, (bucket.total / peak) * 100) : 0}%` }}
                    >
                      {SPEND_KINDS.map((kind) =>
                        bucket[kind] > 0 ? (
                          <span
                            key={kind}
                            className={`spend-bar-part is-${kind}`}
                            style={{ width: `${(bucket[kind] / bucket.total) * 100}%` }}
                            title={`${KIND_LABELS[kind]} ${usd(bucket[kind])}`}
                          />
                        ) : null,
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {spend.failed.jobs > 0 ? (
            <p className="spend-note">
              Failed or cancelled: {jobsLabel(spend.failed.jobs)}
              {spend.failed.usd > 0 ? `, ${usd(spend.failed.usd)} estimated` : ""}. Not in the totals.
            </p>
          ) : null}
          {spend.unknownJobs > 0 ? (
            <p className="spend-note">
              {spend.unknownJobs} {spend.unknownJobs === 1 ? "job has" : "jobs have"} no cost recorded.
              {spend.firstCostedAt ? ` Costs are recorded from ${firstCostedLabel(spend.firstCostedAt)}.` : ""}
            </p>
          ) : null}
          {spendProviderLine(spend) ? <p className="spend-note spend-providers">{spendProviderLine(spend)}</p> : null}
          <p className="spend-note">
            {(spend.actualJobs ?? 0) > 0
              ? `${spend.actualJobs} of ${jobsLabel(spend.total.jobs)} use what the provider actually charged. The rest are Studio’s estimates at the time of each run, not Oxen’s bill.`
              : "Figures are Studio’s estimates at the time of each run, not Oxen’s bill."}
          </p>
        </>
      ) : null}
    </section>
  );
}
