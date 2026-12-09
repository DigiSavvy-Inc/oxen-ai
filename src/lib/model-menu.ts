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

export function filterModels<T extends NamedModel>(models: T[], query: string): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return models;
  // Ids spell versions with hyphens and dots ("flux-3.1-video", "seedance-2-5"), so "flux 3.1"
  // and "seedance 2.5" also match once spaces and separators are dropped from both sides.
  const compact = (value: string) => value.replace(/[\s\-_./]+/g, "");
  const compactNeedle = compact(needle);
  return models.filter((model) => {
    const haystack = [model.id, model.display_name ?? "", model.description ?? ""]
      .join("\n")
      .toLowerCase();
    return haystack.includes(needle) || (compactNeedle !== "" && compact(haystack).includes(compactNeedle));
  });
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
