import type { GenerationBatch } from "./batches";

export type LibraryDay = { key: string; label: string; batches: GenerationBatch[] };

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/** "Today", "Yesterday", then "Mon 30 Nov", with the year once it is not this year. */
export function libraryDayLabel(at: Date, now: Date): string {
  if (localDayKey(at) === localDayKey(now)) return "Today";
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (localDayKey(at) === localDayKey(yesterday)) return "Yesterday";
  const label = `${WEEKDAYS[at.getDay()]} ${at.getDate()} ${MONTHS[at.getMonth()]}`;
  return at.getFullYear() === now.getFullYear() ? label : `${label} ${at.getFullYear()}`;
}

/**
 * Runs grouped by the local day their first output was made, keeping the list's order.
 * `createdAt` is in seconds.
 */
export function groupBatchesByDay(batches: GenerationBatch[], now = new Date()): LibraryDay[] {
  const days = new Map<string, LibraryDay>();
  for (const batch of batches) {
    const at = new Date((batch.items[0]?.createdAt ?? 0) * 1000);
    const key = localDayKey(at);
    const day = days.get(key);
    if (day) day.batches.push(batch);
    else days.set(key, { key, label: libraryDayLabel(at, now), batches: [batch] });
  }
  return [...days.values()];
}
