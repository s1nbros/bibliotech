import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import "./library.css";
import type { Book, Mode, Shelf, ShelfView } from "./types";
import { colorForSlot, MAX_BOOKS_PER_SHELF, MAX_CASES, SLOTS_PER_CASE } from "./topics";
import { deleteBook, loadBooks, loadShelves, saveBook, saveShelf, uid } from "./db";
import type { LibraryScene } from "./scene/LibraryScene";
import Reader from "./Reader";

const ASSETS = "/assets/library";

type Modal =
  | { kind: "name-book"; shelfId: string; slot: number }
  | { kind: "rename-book"; bookId: string }
  | { kind: "rename-shelf"; shelfId: string }
  | { kind: "name-shelf"; shelfId: string }
  | { kind: "new-shelf" }
  | { kind: "delete-book"; bookId: string }
  | null;

function useFonts() {
  useEffect(() => {
    if (document.getElementById("bt-fonts")) return;
    const pre = document.createElement("link");
    pre.rel = "preconnect";
    pre.href = "https://fonts.gstatic.com";
    pre.crossOrigin = "anonymous";
    const link = document.createElement("link");
    link.id = "bt-fonts";
    link.rel = "stylesheet";
    link.href =
      "https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;0,700;1,500&family=Crimson+Pro:ital,wght@0,400;0,600;1,400&display=swap";
    document.head.append(pre, link);
  }, []);
}

function buildViews(shelves: Shelf[], books: Book[]): ShelfView[] {
  return shelves.map((s) => {
    const mine = books.filter((b) => b.shelfId === s.id);
    const slotCount = Math.max(s.slotCount, ...mine.map((b) => b.slot + 1));
    return {
      id: s.id,
      title: s.title,
      slots: Array.from({ length: slotCount }, (_, slot) => {
        const b = mine.find((x) => x.slot === slot);
        return { slot, title: b?.title ?? null, color: b?.color ?? colorForSlot(slot) };
      }),
    };
  });
}

export default function LibraryApp() {
  useFonts();
  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<LibraryScene | null>(null);
  const [progress, setProgress] = useState(0);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [shelves, setShelves] = useState<Shelf[]>([]);
  const [books, setBooks] = useState<Book[]>([]);
  const [mode, setMode] = useState<Mode>({ name: "intro" });
  const [readerOpen, setReaderOpen] = useState(false);
  const [modal, setModal] = useState<Modal>(null);
  const [hover, setHover] = useState<{ label: string; x: number; y: number } | null>(null);
  const [moving, setMoving] = useState(false);

  const state = useRef({ mode, books, shelves, moving });
  state.current = { mode, books, shelves, moving };

  const views = useMemo(() => buildViews(shelves, books), [shelves, books]);

  const openBook = useCallback(async (book: Book) => {
    const scene = sceneRef.current;
    if (!scene) return;
    setMoving(true);
    setHover(null);
    setMode({ name: "reading", shelfId: book.shelfId, bookId: book.id });
    await scene.openBook(book.shelfId, book.slot);
    setReaderOpen(true);
    setMoving(false);
  }, []);

  const focusShelf = useCallback(async (shelfId: string) => {
    const scene = sceneRef.current;
    if (!scene || state.current.moving) return;
    setMoving(true);
    setMode({ name: "shelf", shelfId });
    await scene.focusShelf(shelfId);
    setMoving(false);
  }, []);

  const goHall = useCallback(async () => {
    const scene = sceneRef.current;
    if (!scene || state.current.moving) return;
    setMoving(true);
    setMode({ name: "hall" });
    await scene.focusHall();
    setMoving(false);
  }, []);

  // Build the 3D room once, on the client only.
  useEffect(() => {
    let cancelled = false;
    let scene: LibraryScene | null = null;
    (async () => {
      try {
        const [{ LibraryScene: SceneClass }, loadedShelves, loadedBooks] = await Promise.all([
          import("./scene/LibraryScene"),
          loadShelves(),
          loadBooks(),
        ]);
        if (cancelled || !mountRef.current) return;
        setShelves(loadedShelves);
        setBooks(loadedBooks);
        scene = new SceneClass(
          mountRef.current,
          {
            onShelfClick: (id) => {
              const m = state.current.mode;
              if (m.name !== "hall" && m.name !== "shelf") return;
              const shelf = state.current.shelves.find((s) => s.id === id);
              if (shelf && !shelf.title) setModal({ kind: "name-shelf", shelfId: id });
              else void focusShelf(id);
            },
            onBookClick: (shelfId, slot) => {
              if (state.current.moving) return;
              const book = state.current.books.find((b) => b.shelfId === shelfId && b.slot === slot);
              if (book) void openBook(book);
              else setModal({ kind: "name-book", shelfId, slot });
            },
            onHover: setHover,
          },
          ASSETS,
        );
        sceneRef.current = scene;
        await scene.init(setProgress);
        await scene.setShelves(buildViews(loadedShelves, loadedBooks));
        if (!cancelled) setReady(true);
      } catch (e) {
        console.error(e);
        setFailed(
          e instanceof Error && /WebGL/i.test(e.message)
            ? "Your browser could not start 3D graphics (WebGL). Try another browser or enable hardware acceleration."
            : "The library could not be opened in this browser.",
        );
      }
    })();
    return () => {
      cancelled = true;
      scene?.dispose();
      sceneRef.current = null;
    };
  }, [focusShelf, openBook]);

  // Keep the shelves in the room in step with the data (not while a book is out on the desk).
  useEffect(() => {
    if (!ready || mode.name === "reading") return;
    void sceneRef.current?.setShelves(views);
  }, [views, ready, mode.name]);

  // Escape walks back one level.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || modal || readerOpen) return;
      if (state.current.mode.name === "shelf") void goHall();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modal, readerOpen, goHall]);

  const enter = () => {
    try {
      localStorage.setItem("bt-visited", "1");
    } catch {
      /* private mode */
    }
    setMode({ name: "hall" });
  };

  useEffect(() => {
    if (!ready) return;
    let visited = false;
    try {
      visited = localStorage.getItem("bt-visited") === "1";
    } catch {
      visited = false;
    }
    if (visited) setMode((m) => (m.name === "intro" ? { name: "hall" } : m));
  }, [ready]);

  const currentShelf = mode.name === "shelf" || mode.name === "reading" ? shelves.find((s) => s.id === mode.shelfId) : undefined;
  const currentView = currentShelf ? views.find((v) => v.id === currentShelf.id) : undefined;
  const readingBook = mode.name === "reading" ? books.find((b) => b.id === mode.bookId) : undefined;

  const persistBook = useCallback((book: Book) => {
    setBooks((all) => {
      const i = all.findIndex((b) => b.id === book.id);
      if (i === -1) return [...all, book];
      const copy = all.slice();
      copy[i] = book;
      return copy;
    });
    void saveBook(book);
  }, []);

  const updateShelf = (shelf: Shelf) => {
    setShelves((all) => all.map((s) => (s.id === shelf.id ? shelf : s)));
    void saveShelf(shelf);
  };

  /** Engraves the plaque of a new or unnamed bookcase, then walks up to it. */
  const nameShelf = async (shelfId: string, title: string) => {
    const s = state.current.shelves.find((x) => x.id === shelfId);
    if (!s) return;
    const next = state.current.shelves.map((x) => (x.id === shelfId ? { ...x, title } : x));
    setShelves(next);
    await saveShelf({ ...s, title });
    void sceneRef.current?.setShelves(buildViews(next, state.current.books));
    await focusShelf(shelfId);
  };

  /** A new bookcase: the room grows to make space for it, then the camera goes to it. */
  const addShelf = async (title: string) => {
    const scene = sceneRef.current;
    if (!scene || state.current.moving || state.current.shelves.length >= MAX_CASES) return;
    const order = Math.max(-1, ...state.current.shelves.map((s) => s.order)) + 1;
    const shelf: Shelf = { id: uid(), title, slotCount: SLOTS_PER_CASE, order };
    const next = [...state.current.shelves, shelf];
    setMoving(true);
    setHover(null);
    // start growing before React re-renders, so this call is the one that animates
    const grown = scene.setShelves(buildViews(next, state.current.books));
    setShelves(next);
    await saveShelf(shelf);
    await grown;
    setMoving(false);
    state.current.moving = false;
    await focusShelf(shelf.id);
  };

  const pickShelf = (v: ShelfView) => {
    if (!v.title) setModal({ kind: "name-shelf", shelfId: v.id });
    else void focusShelf(v.id);
  };

  const addBook = () => {
    if (!currentShelf || !currentView) return;
    const blank = currentView.slots.find((s) => !s.title);
    if (blank) {
      setModal({ kind: "name-book", shelfId: currentShelf.id, slot: blank.slot });
      return;
    }
    if (currentView.slots.length >= MAX_BOOKS_PER_SHELF) return;
    const slot = currentView.slots.length;
    updateShelf({ ...currentShelf, slotCount: slot + 1 });
    setModal({ kind: "name-book", shelfId: currentShelf.id, slot });
  };

  const createBook = async (shelfId: string, slot: number, title: string) => {
    const book: Book = {
      id: uid(),
      shelfId,
      slot,
      title,
      color: colorForSlot(slot),
      pages: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const nextBooks = [...state.current.books, book];
    setBooks(nextBooks);
    await saveBook(book);
    void sceneRef.current?.setShelves(buildViews(state.current.shelves, nextBooks));
    if (state.current.mode.name !== "shelf" || state.current.mode.shelfId !== shelfId) {
      await focusShelf(shelfId);
    }
    await openBook(book);
  };

  const closeReader = async () => {
    const scene = sceneRef.current;
    if (!scene || mode.name !== "reading") return;
    setReaderOpen(false);
    setMoving(true);
    await scene.closeBook();
    setMode({ name: "shelf", shelfId: mode.shelfId });
    setMoving(false);
  };

  const shelfIndex = currentShelf ? shelves.findIndex((s) => s.id === currentShelf.id) : -1;
  const stepShelf = (d: number) => {
    if (shelfIndex < 0) return;
    // walk to the next bookcase that has a name; unnamed ones wait to be named from the hall
    for (let i = 1; i <= shelves.length; i++) {
      const next = shelves[(shelfIndex + d * i + shelves.length * i) % shelves.length];
      if (next.title) {
        if (next.id !== currentShelf?.id) void focusShelf(next.id);
        return;
      }
    }
  };

  const totalNamed = books.length;
  const showIntro = mode.name === "intro";

  return (
    <div className="bt-root">
      <div ref={mountRef} className="bt-stage" />
      <div className="bt-vignette" aria-hidden />

      {!showIntro && !readerOpen && (
        <header className="bt-topbar">
          <button className="bt-brand" onClick={() => void goHall()} aria-label="Back to the reading hall">
            <img src={`${ASSETS}/logo.png`} alt="" />
            <span>
              <strong>Bibliotech</strong>
              <em>Winter reading room</em>
            </span>
          </button>
          <div className="bt-count">
            {totalNamed} {totalNamed === 1 ? "book" : "books"} on the shelves
          </div>
        </header>
      )}

      {mode.name === "hall" && ready && (
        <nav className="bt-directory" aria-label="Bookcases">
          <p className="bt-dir-hint">
            <span className="bt-desk-only">Drag to turn the room · scroll to zoom · </span>
            {!views.length ? "add your first bookcase to begin" : views.some((v) => !v.title) ? "name a bookcase to begin" : "pick a bookcase"}
          </p>
          <ul>
            {views.map((v) => (
              <li key={v.id}>
                <button
                  className={`bt-dir-item ${v.title ? "" : "is-unnamed"}`}
                  onClick={() => pickShelf(v)}
                  disabled={moving}
                >
                  <span className="bt-dir-name">{v.title || "Name me"}</span>
                  {v.title && <span className="bt-dir-n">{v.slots.filter((s) => s.title).length}</span>}
                </button>
              </li>
            ))}
            <li>
              <button
                className="bt-dir-item bt-dir-add"
                onClick={() => setModal({ kind: "new-shelf" })}
                disabled={moving || shelves.length >= MAX_CASES}
                title={shelves.length >= MAX_CASES ? "The room is as big as it gets" : "The room grows to make space"}
              >
                <span aria-hidden>＋</span>
                <span className="bt-dir-name">Add a bookcase</span>
              </button>
            </li>
          </ul>
          <div className="bt-walk">
            <button onClick={() => sceneRef.current?.walk(1)} aria-label="Zoom in">
              +
            </button>
            <button onClick={() => sceneRef.current?.walk(-1)} aria-label="Zoom out">
              −
            </button>
          </div>
        </nav>
      )}

      {mode.name === "shelf" && currentShelf && currentView && (
        <section className="bt-shelfbar" aria-label={`${currentShelf.title} bookcase`}>
          <button className="bt-hall-btn" onClick={() => void goHall()} disabled={moving}>
            <span aria-hidden>←</span> Reading hall
          </button>
          <div className="bt-shelf-heading">
            <button className="bt-step" onClick={() => stepShelf(-1)} disabled={moving} aria-label="Previous bookcase">
              ‹
            </button>
            <div>
              <h1>{currentShelf.title}</h1>
              <p>
                {currentView.slots.filter((s) => s.title).length} of {currentView.slots.length} books named · click a
                book to open it
              </p>
            </div>
            <button className="bt-step" onClick={() => stepShelf(1)} disabled={moving} aria-label="Next bookcase">
              ›
            </button>
          </div>
          <div className="bt-shelf-actions">
            <button
              className="bt-add-book"
              onClick={addBook}
              disabled={moving || currentView.slots.filter((s) => s.title).length >= MAX_BOOKS_PER_SHELF}
            >
              <span aria-hidden>＋</span> Add a book
            </button>
            <button className="bt-rename-shelf" onClick={() => setModal({ kind: "rename-shelf", shelfId: currentShelf.id })}>
              Rename shelf
            </button>
          </div>
        </section>
      )}

      {hover && !readerOpen && !modal && (
        <div className="bt-tip" style={{ left: hover.x, top: hover.y }}>
          {hover.label}
        </div>
      )}

      {readerOpen && readingBook && currentShelf && (
        <Reader
          key={readingBook.id}
          book={readingBook}
          shelfTitle={currentShelf.title}
          onSave={persistBook}
          onClose={() => void closeReader()}
          onRename={() => setModal({ kind: "rename-book", bookId: readingBook.id })}
          onDelete={() => setModal({ kind: "delete-book", bookId: readingBook.id })}
        />
      )}

      {(showIntro || !ready) && !failed && (
        <div className={`bt-intro ${ready && !showIntro ? "is-hidden" : ""}`}>
          <div className="bt-intro-card">
            <img className="bt-intro-logo" src={`${ASSETS}/logo.png`} alt="" />
            <h1>Bibliotech</h1>
            <p className="bt-intro-lede">
              A winter reading room for your study materials. Every bookcase is a subject, every book a topic.
            </p>
            <ol className="bt-intro-steps">
              <li>
                <b>Add a bookcase</b> for each subject you study. The room starts small and grows with every one.
              </li>
              <li>
                <b>Pick a blank book</b> and give it the topic it will hold.
              </li>
              <li>
                <b>Write in it or upload</b> presentations, worksheets and textbooks. They are bound as real pages you
                can turn.
              </li>
            </ol>
            {ready ? (
              <button className="bt-enter" onClick={enter}>
                Enter the library
              </button>
            ) : (
              <div className="bt-loading">
                <div className="bt-loading-bar">
                  <span style={{ width: `${Math.round(progress * 100)}%` }} />
                </div>
                <p>Lighting the lamps…</p>
              </div>
            )}
            <p className="bt-privacy">Your books are kept privately in this browser.</p>
          </div>
        </div>
      )}

      {failed && (
        <div className="bt-intro">
          <div className="bt-intro-card">
            <h1>Bibliotech</h1>
            <p className="bt-intro-lede">{failed}</p>
          </div>
        </div>
      )}

      {modal && (
        <ModalView
          modal={modal}
          books={books}
          shelves={shelves}
          onCancel={() => setModal(null)}
          onNameBook={(shelfId, slot, title) => {
            setModal(null);
            void createBook(shelfId, slot, title);
          }}
          onRenameBook={(bookId, title) => {
            setModal(null);
            const b = books.find((x) => x.id === bookId);
            if (!b) return;
            const next = { ...b, title, updatedAt: Date.now() };
            persistBook(next);
            sceneRef.current?.refreshOpenBook(title, b.color);
          }}
          onRenameShelf={(shelfId, title) => {
            setModal(null);
            const s = shelves.find((x) => x.id === shelfId);
            if (s) updateShelf({ ...s, title });
          }}
          onNameShelf={(shelfId, title) => {
            setModal(null);
            void nameShelf(shelfId, title);
          }}
          onAddShelf={(title) => {
            setModal(null);
            void addShelf(title);
          }}
          onDeleteBook={async (bookId) => {
            setModal(null);
            const b = books.find((x) => x.id === bookId);
            if (!b) return;
            await deleteBook(bookId);
            await closeReader();
            setBooks((all) => all.filter((x) => x.id !== bookId));
          }}
        />
      )}
    </div>
  );
}

function ModalView(props: {
  modal: NonNullable<Modal>;
  books: Book[];
  shelves: Shelf[];
  onCancel: () => void;
  onNameBook: (shelfId: string, slot: number, title: string) => void;
  onRenameBook: (bookId: string, title: string) => void;
  onRenameShelf: (shelfId: string, title: string) => void;
  onNameShelf: (shelfId: string, title: string) => void;
  onAddShelf: (title: string) => void;
  onDeleteBook: (bookId: string) => void;
}) {
  const { modal, books, shelves, onCancel } = props;
  const initial =
    modal.kind === "rename-book"
      ? books.find((b) => b.id === modal.bookId)?.title ?? ""
      : modal.kind === "rename-shelf"
        ? shelves.find((s) => s.id === modal.shelfId)?.title ?? ""
        : "";
  const [value, setValue] = useState(initial);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  if (modal.kind === "delete-book") {
    const b = books.find((x) => x.id === modal.bookId);
    return (
      <div className="bt-modal-wrap" onClick={onCancel}>
        <div className="bt-modal" role="dialog" aria-modal onClick={(e) => e.stopPropagation()}>
          <h2>Remove “{b?.title}”?</h2>
          <p>Its {b?.pages.length ?? 0} pages will be erased and the book goes back on the shelf blank.</p>
          <div className="bt-modal-actions">
            <button className="bt-cancel" onClick={onCancel}>
              Keep it
            </button>
            <button className="bt-confirm-delete" onClick={() => props.onDeleteBook(modal.bookId)}>
              Remove book
            </button>
          </div>
        </div>
      </div>
    );
  }

  const shelfTitle =
    modal.kind === "name-book" ? shelves.find((s) => s.id === modal.shelfId)?.title : undefined;
  const forShelf = modal.kind === "rename-shelf" || modal.kind === "name-shelf" || modal.kind === "new-shelf";
  const heading = {
    "name-book": "Name this book",
    "rename-book": "Rename the book",
    "rename-shelf": "Rename the bookcase",
    "name-shelf": "Name this bookcase",
    "new-shelf": "A new bookcase",
  }[modal.kind];
  const hint = {
    "name-book": `What topic of ${shelfTitle} will it hold?`,
    "rename-book": "The new title is stamped on the spine.",
    "rename-shelf": "The new name is engraved on the brass plaque.",
    "name-shelf": "Which subject will this bookcase keep? Its name is engraved on the brass plaque.",
    "new-shelf": "Name the subject. The room grows to make space for its bookcase.",
  }[modal.kind];
  const placeholder = forShelf
    ? "e.g. Physics, Economics, French"
    : shelfTitle === "Physics"
      ? "e.g. Newton's laws of motion"
      : "e.g. Chapter 3 · Revision notes";

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = value.trim().slice(0, 80);
    if (!t) return;
    if (modal.kind === "name-book") props.onNameBook(modal.shelfId, modal.slot, t);
    else if (modal.kind === "rename-book") props.onRenameBook(modal.bookId, t);
    else if (modal.kind === "name-shelf") props.onNameShelf(modal.shelfId, t.slice(0, 28));
    else if (modal.kind === "new-shelf") props.onAddShelf(t.slice(0, 28));
    else props.onRenameShelf(modal.shelfId, t.slice(0, 28));
  };

  return (
    <div className="bt-modal-wrap" onClick={onCancel}>
      <form className="bt-modal" role="dialog" aria-modal onSubmit={submit} onClick={(e) => e.stopPropagation()}>
        <h2>{heading}</h2>
        <p>{hint}</p>
        <input
          ref={inputRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={placeholder}
          maxLength={forShelf ? 28 : 80}
          aria-label={heading}
        />
        <div className="bt-modal-actions">
          <button type="button" className="bt-cancel" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="bt-stamp" disabled={!value.trim()}>
            {modal.kind === "name-book"
              ? "Stamp the spine & open"
              : modal.kind === "new-shelf"
                ? "Build the bookcase"
                : modal.kind === "name-shelf"
                  ? "Engrave the plaque"
                  : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}
