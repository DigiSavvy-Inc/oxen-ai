import { useRef, useState } from "react";
import { NAME_FILTER_EMPTY, nameMatches } from "../lib/name-filter";
import { usePopClose } from "../lib/use-pop-close";
import { NameFilterField } from "./NameFilterField";

export type GalleryPickOption = {
  value: string;
  name: string;
  /** Extra words after the name, such as a count. The filter ignores them. */
  detail?: string;
};

/**
 * Choose a gallery. The closed control shows the current choice. Open, it is the same
 * cream menu as Add to gallery: a name filter, then the galleries. Picking a row only
 * sets the value. Copy, move, and import still use that value as they did.
 */
export function GalleryPickMenu({
  label,
  emptyLabel,
  value,
  options,
  pinned = [],
  onChange,
}: {
  label: string;
  emptyLabel: string;
  value: string;
  options: GalleryPickOption[];
  /** Rows that stay put, such as New gallery. They are not gallery names. */
  pinned?: GalleryPickOption[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  function close() {
    setOpen(false);
    setQuery("");
  }

  usePopClose(open, rootRef, close);

  const filtering = query.trim().length > 0;
  const shown = options.filter((option) => nameMatches(option.name, query));
  const current =
    options.find((option) => option.value === value)?.name ??
    pinned.find((option) => option.value === value)?.name ??
    emptyLabel;

  function choose(next: string) {
    onChange(next);
    close();
  }

  return (
    <div className="gallery-pick" ref={rootRef}>
      <button
        type="button"
        className="field gallery-pick-trigger"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          setQuery("");
          setOpen((currentOpen) => !currentOpen);
        }}
      >
        {current}
      </button>
      {open ? (
        <div className="history-gallery-pop" role="menu" aria-label={label}>
          {options.length > 0 ? <NameFilterField value={query} onChange={setQuery} label="Filter galleries" /> : null}
          <div className="history-gallery-choices">
            {!filtering ? (
              <>
                <button type="button" role="menuitem" className="history-gallery-choice" onClick={() => choose("")}>
                  <span className="history-gallery-choice-name">{emptyLabel}</span>
                </button>
                {pinned.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="menuitem"
                    className={`history-gallery-choice${value === option.value ? " is-done" : ""}`}
                    onClick={() => choose(option.value)}
                  >
                    <span className="history-gallery-choice-name">{option.name}</span>
                  </button>
                ))}
              </>
            ) : null}
            {filtering && shown.length === 0 ? <p className="history-gallery-note">{NAME_FILTER_EMPTY}</p> : null}
            {shown.map((option) => (
              <button
                key={option.value}
                type="button"
                role="menuitem"
                className={`history-gallery-choice${value === option.value ? " is-done" : ""}`}
                onClick={() => choose(option.value)}
              >
                <span className="history-gallery-choice-name">
                  {option.detail ? `${option.name}, ${option.detail}` : option.name}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
