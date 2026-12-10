import { nameMatches } from "./name-filter";

export type NamedModel = {
  id: string;
  display_name?: string;
  description?: string | null;
};

/** A row in a model picker: a name, plus the catalog fields its kind icons are read from. */
export type MenuModel = NamedModel & {
  endpoint?: string;
  capabilities?: { input?: string[]; output?: string[] };
};

export function modelLabel(model: NamedModel): string {
  return model.display_name || model.id;
}

/**
 * Models already in the menu whose shown name matches the query.
 * A blank query keeps every one. Matching is a case-insensitive substring of that name.
 * Ids spell versions with hyphens and dots ("flux-3.1-video"), so "flux 3.1" matches once
 * spaces and separators are dropped. The description is not part of the name.
 */
export function filterModels<T extends NamedModel>(models: T[], query: string): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return models;
  const compact = (value: string) => value.replace(/[\s\-_./]+/g, "");
  const compactNeedle = compact(needle);
  return models.filter((model) => {
    const label = modelLabel(model);
    if (nameMatches(label, needle)) return true;
    return compactNeedle !== "" && compact(label.toLowerCase()).includes(compactNeedle);
  });
}

const POP_WIDTH = 320;
const POP_HEIGHT = 320;
const POP_MARGIN = 8;

export type ModelMenuBox = {
  left: number;
  width?: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
};

/**
 * Where the model menu opens. On a phone, a trigger near the top of the Shot settings sheet
 * opens downward, and the box stops above the tab bar so the filter stays on screen.
 */
export function placeModelMenu(input: {
  trigger: { top: number; bottom: number; left: number; width: number };
  viewport: { width: number; height: number };
  block: boolean;
  tabBar: number;
}): ModelMenuBox {
  const { trigger, viewport, block, tabBar } = input;
  const viewBottom = viewport.height - Math.max(0, tabBar);
  const width = block
    ? Math.min(Math.max(trigger.width, POP_WIDTH), viewport.width - 16)
    : undefined;
  const popWidth = width ?? POP_WIDTH;
  const left = Math.max(POP_MARGIN, Math.min(trigger.left, viewport.width - popWidth - POP_MARGIN));
  const above = Math.max(0, trigger.top - POP_MARGIN);
  const below = Math.max(0, viewBottom - trigger.bottom - POP_MARGIN);
  const openDown = block
    ? below >= POP_HEIGHT || below >= above
    : tabBar > 0 && above < 160 && below > above;
  if (openDown) {
    return {
      left,
      width,
      top: trigger.bottom + 6,
      maxHeight: Math.min(POP_HEIGHT, below),
    };
  }
  return {
    left,
    width,
    bottom: viewport.height - trigger.top + 6,
    maxHeight: Math.min(POP_HEIGHT, above),
  };
}

export function groupPreferredModels<T extends { id: string }>(
  models: T[],
  preferred: T[],
): { preferred: T[]; rest: T[] } {
  const preferredIds = new Set(preferred.map((model) => model.id));
  return {
    preferred: models.filter((model) => preferredIds.has(model.id)),
    rest: models.filter((model) => !preferredIds.has(model.id)),
  };
}

/** Mode defaults list every catalog model for that mode. A saved id stays selectable. */
export function defaultModelChoices<T extends { id: string }>(
  catalog: T[],
  preferred: { id: string }[],
  currentId: string | undefined,
): { preferred: T[]; rest: Array<T | { id: string }> } {
  const preferredIds = new Set(preferred.map((model) => model.id));
  const starred = catalog.filter((model) => preferredIds.has(model.id));
  const rest: Array<T | { id: string }> = catalog.filter((model) => !preferredIds.has(model.id));
  if (currentId && !catalog.some((model) => model.id === currentId)) {
    rest.push({ id: currentId });
  }
  return { preferred: starred, rest };
}

export function generationCountForModelChange(
  previousModel: string,
  nextModel: string,
  currentCount: number,
): number {
  if (previousModel && previousModel === nextModel) return currentCount;
  return 1;
}

export function pickModel(
  models: { id: string }[],
  favorites: { id: string }[],
  preferredId: string | undefined,
  previous: string,
  modeSelected: boolean,
): string {
  const ids = new Set(models.map((model) => model.id));
  if (!modeSelected) {
    return previous && ids.has(previous) ? previous : "";
  }
  if (preferredId && ids.has(preferredId)) return preferredId;
  if (previous && ids.has(previous)) return previous;
  return favorites.find((model) => ids.has(model.id))?.id ?? "";
}
