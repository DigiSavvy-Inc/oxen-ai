import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { DOC_ARTICLES, DOC_CATEGORIES, filterDocs, type DocCategory } from "../lib/docs";

function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
}

/**
 * The Help trigger: an icon in the rail on desktop and in the phone header. Both open the one
 * dialog that HelpDock renders.
 */
export function HelpButton({
  open,
  onOpen,
  className,
  children,
}: {
  open: boolean;
  onOpen: () => void;
  className: string;
  /** What the button shows; an icon unless given. */
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className={className}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label="Help"
      title="Help (?)"
      onClick={onOpen}
    >
      {children ?? (
      <svg
        viewBox="0 0 24 24"
        width="20"
        height="20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6" />
        <path d="M12 17h.01" />
      </svg>
      )}
    </button>
  );
}

export function HelpDock({ open, setOpen }: { open: boolean; setOpen: (open: boolean) => void }) {
  const titleId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<DocCategory | "All">("All");
  const matches = filterDocs(DOC_ARTICLES, query, category);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "?" || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      if (isTypingTarget(event.target)) return;
      event.preventDefault();
      setOpen(true);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen]);

  useEffect(() => {
    if (!open) return;
    const field = searchRef.current;
    field?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, setOpen]);

  return (
    <>
      {open ? (
        <div className="modal-backdrop help-backdrop" onClick={() => setOpen(false)}>
          <div
            className="modal help-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="help-head">
              <h2 id={titleId}>Docs</h2>
              <button type="button" className="ghost-btn" onClick={() => setOpen(false)}>
                Close
              </button>
            </div>
            <div className="help-tools">
              <input
                ref={searchRef}
                className="field"
                type="search"
                value={query}
                placeholder="Search docs"
                aria-label="Search docs"
                onChange={(event) => setQuery(event.target.value)}
              />
              <div className="help-filters" role="group" aria-label="Filter docs">
                <button
                  type="button"
                  className={`help-filter${category === "All" ? " is-on" : ""}`}
                  aria-pressed={category === "All"}
                  onClick={() => setCategory("All")}
                >
                  All
                </button>
                {DOC_CATEGORIES.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={`help-filter${category === item ? " is-on" : ""}`}
                    aria-pressed={category === item}
                    onClick={() => setCategory(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>
            <div className="help-docs">
              {matches.length === 0 ? (
                <p className="help-empty">No docs match that search.</p>
              ) : (
                matches.map((article) => (
                  <article key={article.id} className="help-article">
                    <p className="help-kicker">{article.category}</p>
                    <h3>{article.title}</h3>
                    {article.blocks.map((block, index) => {
                      switch (block.type) {
                        case "p":
                          return <p key={`${article.id}-${index}`}>{block.text}</p>;
                        case "ul":
                          return (
                            <ul key={`${article.id}-${index}`}>
                              {block.items.map((item) => (
                                <li key={item}>{item}</li>
                              ))}
                            </ul>
                          );
                        default: {
                          const _exhaustive: never = block;
                          return _exhaustive;
                        }
                      }
                    })}
                  </article>
                ))
              )}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
