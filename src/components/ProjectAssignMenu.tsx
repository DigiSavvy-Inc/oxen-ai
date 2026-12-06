import { useEffect, useRef, useState } from "react";
import type { Generation, ProjectSummary } from "../lib/api";
import { anyInProject, sharedProjectId, wholeRunNote } from "../lib/project-assign";

/**
 * Add to project (#104), beside Add to gallery. Lists the active profile's projects with the
 * current one marked, plus Remove from project. Stays open after a choice to say what happened.
 */
export function ProjectAssignMenu({
  items,
  loaded,
  projects,
  onAssign,
  onCountRuns,
  label = "Add to project",
  placement = "above",
}: {
  /** What the action takes: the ticked items, or the one being shown. */
  items: Generation[];
  /** Every output already loaded; stands in for the run size until the server count arrives. */
  loaded: readonly Generation[];
  projects: ProjectSummary[];
  /** Resolves to the plain-words result line. */
  onAssign: (ids: string[], projectId: string | null) => Promise<string>;
  /** Every output in the picked items' runs, counted by the server, since a run can be partly loaded. */
  onCountRuns?: (ids: string[]) => Promise<number | null>;
  label?: string;
  placement?: "above" | "below";
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [runCount, setRunCount] = useState<{ key: string; outputs: number | null } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const current = sharedProjectId(items);
  const idsKey = items.map((item) => item.id).join(",");
  const runNote = wholeRunNote(items, loaded, runCount?.key === idsKey ? runCount.outputs : null);

  // The parent passes a fresh callback each render; a ref keeps the count to one request per pick.
  const countRunsRef = useRef(onCountRuns);
  useEffect(() => {
    countRunsRef.current = onCountRuns;
  });
  useEffect(() => {
    const count = countRunsRef.current;
    if (!open || !count || !idsKey) return;
    let live = true;
    void count(idsKey.split(",")).then((outputs) => {
      if (live) setRunCount({ key: idsKey, outputs });
    });
    return () => {
      live = false;
    };
  }, [open, idsKey]);

  useEffect(() => {
    if (!open) return;
    function shut() {
      setOpen(false);
      setNotice(null);
    }
    function onPointer(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) shut();
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      shut();
    }
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  async function choose(projectId: string | null) {
    if (pending || items.length === 0) return;
    setPending(projectId ?? "remove");
    setNotice(null);
    const text = await onAssign(
      items.map((item) => item.id),
      projectId,
    );
    setPending(null);
    setNotice(text);
  }

  return (
    <div
      className={`history-gallery-tools history-project-tools${placement === "below" ? " is-below" : ""}`}
      ref={rootRef}
    >
      <button
        type="button"
        className="history-gallery-tool"
        aria-expanded={open}
        disabled={items.length === 0}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          setNotice(null);
          setOpen((value) => !value);
        }}
      >
        {label}
      </button>
      {open ? (
        <div className="history-gallery-pop" role="menu" aria-label={label}>
          {notice ? (
            <p className="history-gallery-confirm" role="status">
              {notice}
            </p>
          ) : runNote ? (
            <p className="history-gallery-note">{runNote}</p>
          ) : null}
          <div className="history-gallery-choices">
            {projects.length === 0 ? <p className="history-gallery-note">No projects yet.</p> : null}
            {projects.map((project) => (
              <button
                key={project.id}
                type="button"
                role="menuitem"
                className={`history-gallery-choice${project.id === current ? " is-done" : ""}`}
                disabled={Boolean(pending) || project.id === current}
                onClick={() => void choose(project.id)}
              >
                <span className="history-gallery-choice-name">{project.name}</span>
                {pending === project.id ? (
                  <span className="history-gallery-choice-status">Moving…</span>
                ) : project.id === current ? (
                  <span className="history-gallery-choice-status">Current</span>
                ) : null}
              </button>
            ))}
            {anyInProject(items) ? (
              <button
                type="button"
                role="menuitem"
                className="history-gallery-choice"
                disabled={Boolean(pending)}
                onClick={() => void choose(null)}
              >
                <span className="history-gallery-choice-name">Remove from project</span>
                {pending === "remove" ? <span className="history-gallery-choice-status">Removing…</span> : null}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
