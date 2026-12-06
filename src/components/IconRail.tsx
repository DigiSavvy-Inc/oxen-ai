import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { ProfileSwitch } from "./ProfileSwitch";

export type StudioView = "create" | "library" | "projects" | "slots" | "galleries" | "settings";

/** Stroke icons for the rail and the phone tab bar (24 viewBox, 1.75 stroke). */
export function NavIcon({ name }: { name: StudioView }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {name === "create" ? <path d="M12 5v14M5 12h14" /> : null}
      {name === "library" ? (
        <>
          <rect x="3" y="3" width="7" height="7" rx="1.5" />
          <rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" />
        </>
      ) : null}
      {name === "projects" ? (
        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      ) : null}
      {name === "slots" ? (
        <>
          <path d="M12 3l9 5-9 5-9-5 9-5z" />
          <path d="M3 13l9 5 9-5" />
        </>
      ) : null}
      {name === "galleries" ? (
        <>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M3 16l5-5 4 4 3-3 6 6" />
        </>
      ) : null}
      {name === "settings" ? (
        <>
          <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h10M18 18h2" />
          <circle cx="16" cy="6" r="2" />
          <circle cx="10" cy="12" r="2" />
          <circle cx="16" cy="18" r="2" />
        </>
      ) : null}
    </svg>
  );
}

export function IconRail({
  logoUrl,
  logoClassName,
  siteName,
  current,
  libraryOpen,
  projectsOpen,
  slotsOpen,
  settingsOpen,
  onCreate,
  onLibrary,
  onProjects,
  onSlots,
  onGalleries,
  onSettings,
  account,
  help,
  profileSwitch,
}: {
  logoUrl: string;
  logoClassName: string;
  siteName: string;
  current: StudioView;
  libraryOpen: boolean;
  projectsOpen: boolean;
  slotsOpen: boolean;
  settingsOpen: boolean;
  onCreate: () => void;
  onLibrary: () => void;
  onProjects: () => void;
  onSlots: () => void;
  onGalleries: () => void;
  onSettings: () => void;
  account: ReactNode;
  /** The Help button, above Settings. */
  help: ReactNode;
  profileSwitch: ComponentProps<typeof ProfileSwitch>;
}) {
  const here = (view: StudioView) => (current === view ? ("page" as const) : undefined);
  return (
    <nav className="icon-rail" aria-label="Studio">
      <div className="icon-rail-brand" title={siteName}>
        <img className={logoClassName} src={logoUrl} alt={siteName} />
      </div>
      <button type="button" className="icon-rail-btn" aria-current={here("create")} onClick={onCreate}>
        <NavIcon name="create" />
        <span>Create</span>
      </button>
      <button
        type="button"
        className="icon-rail-btn"
        aria-current={here("library")}
        aria-expanded={libraryOpen}
        aria-controls="media-library"
        aria-keyshortcuts="Meta+Shift+L"
        title="Library (⌘⇧L)"
        onClick={onLibrary}
      >
        <NavIcon name="library" />
        <span>Library</span>
      </button>
      <button
        type="button"
        className="icon-rail-btn"
        aria-current={here("projects")}
        aria-expanded={projectsOpen}
        aria-controls="project-slide"
        onClick={onProjects}
      >
        <NavIcon name="projects" />
        <span>Projects</span>
      </button>
      <button
        type="button"
        className="icon-rail-btn"
        aria-current={here("slots")}
        aria-expanded={slotsOpen}
        aria-controls="slots-panel"
        onClick={onSlots}
      >
        <NavIcon name="slots" />
        <span>Slots</span>
      </button>
      <button
        type="button"
        className="icon-rail-btn"
        aria-current={here("galleries")}
        aria-keyshortcuts="Meta+Shift+G"
        title="Galleries (⌘⇧G)"
        onClick={onGalleries}
      >
        <NavIcon name="galleries" />
        <span>Galleries</span>
      </button>
      <div className="icon-rail-spacer" />
      {help}
      <button
        type="button"
        className="icon-rail-btn is-icon"
        aria-label="Settings"
        aria-current={here("settings")}
        aria-expanded={settingsOpen}
        aria-keyshortcuts="Meta+Shift+Comma"
        title="Settings (⌘⇧,)"
        onClick={onSettings}
      >
        <NavIcon name="settings" />
      </button>
      <div className="icon-rail-account">{account}</div>
      <RailProfileMenu {...profileSwitch} />
    </nav>
  );
}

/** The profile switch icon under the avatar; it opens the same switcher the account menu holds. */
function RailProfileMenu(props: ComponentProps<typeof ProfileSwitch>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const active = props.profiles.find((profile) => profile.id === props.activeId) ?? props.profiles[0] ?? null;

  useEffect(() => {
    if (!open) return;
    function onPointer(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      setOpen(false);
    }
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!active) return null;
  return (
    <div className="account-menu" ref={rootRef}>
      <button
        type="button"
        className="icon-rail-btn is-icon"
        aria-label={`Switch profile, current ${active.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`Switch profile (${active.name})`}
        onClick={() => setOpen((value) => !value)}
      >
        <svg
          viewBox="0 0 24 24"
          width="20"
          height="20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M7 4L3 8l4 4M3 8h13M17 12l4 4-4 4M21 16H8" />
        </svg>
      </button>
      {open ? (
        <div className="account-menu-pop" role="menu">
          <ProfileSwitch {...props} onDismiss={() => setOpen(false)} />
        </div>
      ) : null}
    </div>
  );
}
