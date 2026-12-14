/**
 * Whether the builder's "Audio and advanced" section is open after the user toggles it.
 * While a control inside blocks Generate, it stays open, so the reason stays in view.
 */
export function advancedOpenAfterToggle(requestedOpen: boolean, blocked: boolean): boolean {
  return requestedOpen || blocked;
}

/**
 * The phone's one-line Settings summary: "Seedance 2.5 · 30s · 16:9 · 1×", or "Pick a model".
 * Length and aspect show only when the model has them.
 */
export function settingsSummary(input: {
  model: string | null;
  length?: string | null;
  aspect?: string | null;
  outputs?: number | null;
}): string {
  if (!input.model) return "Pick a model";
  const parts = [input.model];
  const length = input.length?.trim();
  if (length) parts.push(/^\d+(\.\d+)?$/.test(length) ? `${length}s` : length === "auto" ? "Auto" : length);
  if (input.aspect?.trim()) {
    const aspect = input.aspect.trim();
    parts.push(aspect === "auto" ? "Auto" : aspect);
  }
  if (input.outputs) parts.push(`${input.outputs}×`);
  return parts.join(" · ");
}
