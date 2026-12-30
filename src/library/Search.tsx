import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { search, type Hit } from "./search";
import type { Book, Shelf } from "./types";

type Props = {
  shelves: Shelf[];
  books: Book[];
  onPick: (hit: Hit) => void;
  onClose: () => void;
};

const GROUPS: { kind: Hit["kind"]; label: string }[] = [
  { kind: "shelf", label: "Bookcases" },
  { kind: "book", label: "Books" },
  { kind: "card", label: "Flashcards" },
  { kind: "page", label: "Pages" },
];

/** The search window: type, then pick a bookcase, book, page or flashcard to go straight to it. */
export default function Search({ shelves, books, onPick, onClose }: Props) {
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const hits = useMemo(() => search(deferred, shelves, books), [deferred, shelves, books]);
  // in the order they are shown: grouped
  const ordered = useMemo(() => GROUPS.flatMap((g) => hits.filter((h) => h.kind === g.kind)), [hits]);
  useEffect(() => setActive(0), [deferred]);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const empty = !books.length && !shelves.some((s) => s.title);
  let i = -1;

  return (
    <div className="bt-search-wrap" onClick={onClose}>
      <div
        className="bt-search"
        role="dialog"
        aria-modal
        aria-label="Search your library"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          // keys typed here are for the search, not for turning pages behind it
          e.stopPropagation();
          if (e.key === "Escape") onClose();
          else if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(ordered.length - 1, a + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === "Enter" && ordered[active]) {
            e.preventDefault();
            onPick(ordered[active]);
          }
        }}
      >
        <div className="bt-search-field">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
            <circle cx="10.5" cy="10.5" r="6.5" />
            <path d="M15.5 15.5 20 20" />
          </svg>
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search your library"
            aria-label="Search"
            aria-controls="bt-search-results"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
          />
          <button className="bt-search-close" onClick={onClose} aria-label="Close search">
            Esc
          </button>
        </div>

        <div className="bt-search-results" id="bt-search-results" ref={listRef} role="listbox" aria-label="Results">
          {!query.trim() ? (
            <p className="bt-search-note">
              {empty
                ? "Your library is empty. Add a bookcase and a book, and everything you write or upload can be found here."
                : "Find any word you wrote, on uploaded PDFs and slides, or on your flashcards."}
            </p>
          ) : !ordered.length ? (
            deferred === query && <p className="bt-search-note">Nothing found for “{query.trim()}”.</p>
          ) : (
            GROUPS.map((g) => {
              const group = ordered.filter((h) => h.kind === g.kind);
              if (!group.length) return null;
              return (
                <section key={g.kind}>
                  <h3>
                    {g.label}
                    {g.kind === "page" && group.length >= 40 ? " (first 40)" : ""}
                  </h3>
                  {group.map((h) => {
                    i++;
                    const n = i;
                    return (
                      <button
                        key={h.id}
                        data-i={n}
                        role="option"
                        aria-selected={n === active}
                        className={`bt-hit ${n === active ? "is-active" : ""}`}
                        onMouseMove={() => n !== active && setActive(n)}
                        onClick={() => onPick(h)}
                      >
                        <HitBody hit={h} />
                      </button>
                    );
                  })}
                </section>
              );
            })
          )}
        </div>
        <footer className="bt-search-foot" aria-hidden>
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> to move
          </span>
          <span>
            <kbd>Enter</kbd> to open
          </span>
        </footer>
      </div>
    </div>
  );
}

function HitBody({ hit }: { hit: Hit }) {
  if (hit.kind === "shelf") {
    return (
      <>
        <span className="bt-hit-title">{hit.title}</span>
        <span className="bt-hit-sub">{hit.sub}</span>
      </>
    );
  }
  if (hit.kind === "book") {
    return (
      <>
        <span className="bt-hit-title">
          <i className="bt-hit-spine" style={{ background: hit.book.color }} aria-hidden />
          {hit.book.title}
        </span>
        <span className="bt-hit-sub">{hit.sub}</span>
      </>
    );
  }
  if (hit.kind === "card") {
    return (
      <>
        <span className="bt-hit-title">{hit.front}</span>
        <span className="bt-hit-sub">
          {hit.back} · <em>{hit.book.title}</em>
        </span>
      </>
    );
  }
  return (
    <>
      <span className="bt-hit-title">
        {hit.book.title} <span className="bt-hit-page">· page {hit.page + 1}</span>
      </span>
      <span className="bt-hit-snip">
        {hit.snippet.map(([t, m], k) => (m ? <mark key={k}>{t}</mark> : <span key={k}>{t}</span>))}
      </span>
    </>
  );
}
