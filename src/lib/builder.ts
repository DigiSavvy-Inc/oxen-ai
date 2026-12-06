/**
 * Whether the builder's "Audio and advanced" section is open after the user toggles it.
 * While a control inside blocks Generate, it stays open, so the reason stays in view.
 */
export function advancedOpenAfterToggle(requestedOpen: boolean, blocked: boolean): boolean {
  return requestedOpen || blocked;
}
