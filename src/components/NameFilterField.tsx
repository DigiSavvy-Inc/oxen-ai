/**
 * The text filter at the top of a long gallery or slot menu.
 * It mounts with focus, and typing does not close the menu.
 */
export function NameFilterField({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  return (
    <input
      type="search"
      className="field name-filter"
      value={value}
      placeholder="Filter"
      aria-label={label}
      autoComplete="off"
      spellCheck={false}
      autoFocus
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.preventDefault();
      }}
    />
  );
}
