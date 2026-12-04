type EscapeEvent = {
  defaultPrevented: boolean;
  target: unknown;
};

function openSelect(target: unknown): boolean {
  if (typeof target !== "object" || target === null) return false;
  const el = target as { tagName?: unknown; matches?: (selector: string) => boolean };
  if (typeof el.tagName !== "string" || el.tagName.toUpperCase() !== "SELECT") return false;
  try {
    return el.matches?.(":open") === true;
  } catch {
    // Older browsers reject :open. They close the list themselves before the page hears the key.
    return false;
  }
}

/** True while the browser is showing an element full screen, so Escape leaves that first. */
export function fullscreenClaimed(screen: { fullscreenElement?: unknown } | null | undefined): boolean {
  return Boolean(screen && screen.fullscreenElement);
}

/**
 * True when Escape already belongs to something above the panels: a menu, an editor, or a
 * lightbox that claimed the key, a select whose list is showing, or the browser's full screen.
 * The panel stays open.
 */
export function escapeTaken(event: EscapeEvent): boolean {
  if (event.defaultPrevented || openSelect(event.target)) return true;
  if (typeof document !== "undefined" && fullscreenClaimed(document)) return true;
  return false;
}
