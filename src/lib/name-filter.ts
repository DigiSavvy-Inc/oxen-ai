/** The line a name menu shows when the filter matches nothing. */
export const NAME_FILTER_EMPTY = "No match";

/**
 * Case-insensitive substring of a gallery or slot name.
 * A blank field matches every name, so clearing it restores the full list.
 */
export function nameMatches(name: string, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return name.toLowerCase().includes(needle);
}
