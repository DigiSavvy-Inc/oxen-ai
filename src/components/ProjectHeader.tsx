import type { StudioProject } from "../lib/api";
import { castSummaryLabel, type CastSelection } from "../lib/cast";
import { ORIGIN_LABELS, type ComposerOrigin } from "../lib/project-model";
import { timeAgo } from "../lib/time-ago";

export type ProjectPanelView = "list" | "cast" | "jobs" | "spend" | "brief";

type Props = {
  /** The open project, or null: the switcher then reads "No project". */
  project: StudioProject | null;
  selection: CastSelection;
  galleryCount: number;
  view: ProjectPanelView | null;
  /** What the composer holds right now: last visit's draft, or a job started from the brief. */
  origin: ComposerOrigin;
  busy: boolean;
  onOpen: (view: ProjectPanelView) => void;
  onNewJob: () => void;
  onClose: () => void;
  slotHandles?: string[];
  onOpenSlots?: () => void;
  /** The project name is a button that opens Projects. */
  onOpenProjects: () => void;
  projectsOpen?: boolean;
};

function lastRunLabel(project: StudioProject): string {
  const latest = project.lastRunAt ?? 0;
  if (!latest) return "No runs yet";
  return `Ran ${timeAgo(latest)}`;
}

function ProjectSwitch({ label, open, onClick }: { label: string; open?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className="project-header-switch"
      aria-expanded={open === true}
      aria-controls="project-slide"
      title="Open Projects"
      onClick={onClick}
    >
      {label}
    </button>
  );
}

export function ProjectHeader(props: Props) {
  const project = props.project;
  if (!project) {
    return (
      <header className="project-header is-empty" aria-label="Project">
        <strong className="project-header-name">
          <ProjectSwitch label="No project" open={props.projectsOpen} onClick={props.onOpenProjects} />
        </strong>
      </header>
    );
  }
  const refs = props.selection.total;
  const galleries = props.galleryCount;
  const attached = castSummaryLabel(props.selection);
  const overBudget = props.selection.attached.length < refs;
  const slotHandles = props.slotHandles ?? [];
  const slotsTitle =
    slotHandles.length > 0 ? `Open slots: ${slotHandles.map((handle) => `@${handle}`).join(" ")}` : "Open slots";
  const slotsLabel = slotHandles.length > 0 ? `Slots · ${slotHandles.length}` : "Slots";
  return (
    <>
      {/* Desktop only: says the builder is tied to a project. */}
      <span className="builder-label project-header-label" aria-hidden="true">
        Project
      </span>
      <header className="project-header" aria-label={`Project ${project.name}`}>
        <div className="project-header-copy">
          <strong className="project-header-name">
            <ProjectSwitch label={project.name} open={props.projectsOpen} onClick={props.onOpenProjects} />
            <span
              className={`project-origin is-${props.origin}`}
              title={
                props.origin === "draft"
                  ? "The composer is showing the draft from your last visit"
                  : "The composer started from the brief"
              }
            >
              {ORIGIN_LABELS[props.origin]}
            </span>
          </strong>
          <span className="project-header-meta">
            {refs} {refs === 1 ? "ref" : "refs"} · {galleries} {galleries === 1 ? "gallery" : "galleries"} ·{" "}
            <button
              type="button"
              className={`project-header-attached${overBudget ? " is-partial" : ""}`}
              title="Open the references to choose which are active"
              onClick={() => props.onOpen("cast")}
            >
              {attached}
            </button>{" "}
            ·{" "}
            <button
              type="button"
              className="project-header-attached"
              title="Open the jobs list"
              onClick={() => props.onOpen("jobs")}
            >
              {lastRunLabel(project)}
            </button>
          </span>
          {props.onOpenSlots ? (
            // Desktop: one Slots button after the summary. The phone has its own in the row of views.
            <button
              type="button"
              className="ghost-btn project-header-bar-slots"
              title={slotsTitle}
              onClick={props.onOpenSlots}
            >
              {slotsLabel}
            </button>
          ) : null}
        </div>
        <div className="project-header-actions">
          <button
            type="button"
            className="primary-btn project-new-job"
            disabled={props.busy}
            title="Start a job from the brief: its prompt, looks, references, and the project model"
            onClick={props.onNewJob}
          >
            New job
          </button>
          {/* On a phone these views are one row that scrolls sideways; desktop hides them (Projects has them as tabs). */}
          <div className="project-header-tools">
            <button
              type="button"
              className={`ghost-btn${props.view === "cast" ? " active" : ""}`}
              aria-pressed={props.view === "cast"}
              onClick={() => props.onOpen("cast")}
            >
              References
            </button>
            <button
              type="button"
              className={`ghost-btn${props.view === "jobs" ? " active" : ""}`}
              aria-pressed={props.view === "jobs"}
              onClick={() => props.onOpen("jobs")}
            >
              Jobs
            </button>
            <button
              type="button"
              className={`ghost-btn${props.view === "spend" ? " active" : ""}`}
              aria-pressed={props.view === "spend"}
              onClick={() => props.onOpen("spend")}
            >
              Spend
            </button>
            <button
              type="button"
              className={`ghost-btn${props.view === "brief" ? " active" : ""}`}
              aria-pressed={props.view === "brief"}
              onClick={() => props.onOpen("brief")}
            >
              Brief
            </button>
            {props.onOpenSlots ? (
              <button
                type="button"
                className="ghost-btn project-header-slots"
                title={slotsTitle}
                onClick={props.onOpenSlots}
              >
                {slotsLabel}
              </button>
            ) : null}
          </div>
          <button type="button" className="gallery-close project-header-close" aria-label="Close project" title="Close project" onClick={props.onClose}>
            ×
          </button>
        </div>
      </header>
    </>
  );
}
