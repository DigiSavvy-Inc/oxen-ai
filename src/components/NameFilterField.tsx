import type { KeyboardEvent, Ref } from "react";

/**
 * The text filter at the top of a long gallery, slot, or model menu.
 * It mounts with focus, and typing does not close the menu.
 */
export function NameFilterField({
  value,
  onChange,
  label,
  onKeyDown,
  inputRef,
  controls,
  activeDescendant,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  /** Arrow keys and Enter stay with the menu. Enter still does not submit. */
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  inputRef?: Ref<HTMLInputElement>;
  controls?: string;
  activeDescendant?: string;
}) {
  return (
    <input
      ref={inputRef}
      type="search"
      className="field name-filter"
      value={value}
      placeholder="Filter"
      aria-label={label}
      aria-controls={controls}
      aria-activedescendant={activeDescendant}
      autoComplete="off"
      spellCheck={false}
      autoFocus
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (event.key === "Enter") event.preventDefault();
      }}
    />
  );
}
