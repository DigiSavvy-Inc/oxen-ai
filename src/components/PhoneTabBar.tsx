import { NavIcon, type StudioView } from "./IconRail";

export function PhoneTabBar({
  current,
  libraryOpen,
  projectsOpen,
  slotsOpen,
  onCreate,
  onLibrary,
  onProjects,
  onSlots,
}: {
  current: StudioView;
  libraryOpen: boolean;
  projectsOpen: boolean;
  slotsOpen: boolean;
  onCreate: () => void;
  onLibrary: () => void;
  onProjects: () => void;
  onSlots: () => void;
}) {
  // The gallery view has no tab on the phone; it lives inside Library, so Library stays current.
  const shown: StudioView = current === "galleries" ? "library" : current;
  const here = (view: StudioView) => (shown === view ? ("page" as const) : undefined);
  return (
    <nav className="phone-tab-bar" aria-label="Studio">
      <button type="button" className="phone-tab" aria-current={here("create")} onClick={onCreate}>
        <NavIcon name="create" />
        <span>Create</span>
      </button>
      <button
        type="button"
        className="phone-tab"
        aria-current={here("library")}
        aria-expanded={libraryOpen}
        aria-controls="media-library"
        onClick={onLibrary}
      >
        <NavIcon name="library" />
        <span>Library</span>
      </button>
      <button
        type="button"
        className="phone-tab"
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
        className="phone-tab"
        aria-current={here("slots")}
        aria-expanded={slotsOpen}
        aria-controls="slots-panel"
        onClick={onSlots}
      >
        <NavIcon name="slots" />
        <span>Slots</span>
      </button>
    </nav>
  );
}
