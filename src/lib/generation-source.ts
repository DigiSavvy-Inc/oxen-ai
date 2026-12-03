import type { LibrarySourceFilter } from "./api";

/** The Source filter beside All / Images / Videos / Audio (#97). */
export const SOURCE_FILTERS: { id: LibrarySourceFilter; label: string }[] = [
  { id: "", label: "All" },
  { id: "web", label: "Web app" },
  { id: "api", label: "API" },
];

/** The badge text for a run an API token made: the token's name then. Web runs have none. */
export function apiSourceName(item: { source?: string | null; sourceTokenName?: string | null }): string | null {
  if (item.source !== "api") return null;
  return item.sourceTokenName?.trim() || "API";
}
