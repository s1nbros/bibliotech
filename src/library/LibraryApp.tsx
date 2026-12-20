import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import "./library.css";
import "../account/account.css";
import type { Book, Mode, Shelf, ShelfView } from "./types";
import { colorForSlot, MAX_BOOKS_PER_SHELF, MAX_CASES, SLOTS_PER_CASE } from "./topics";
import { addCopy, deleteBook, deleteShelf, loadBooks, loadShelves, saveBook, saveShelf, uid } from "./db";
import type { LibraryScene } from "./scene/LibraryScene";
import Reader from "./Reader";
import { useStudyRadio } from "./StudyRadio";
import { Icon } from "../ui/Icon";
import Welcome from "../account/Welcome";
import AuthDialog from "../account/AuthDialog";
import Hub, { type HubTab } from "../account/Hub";
import { useReader } from "../account/useReader";
import { liveStreak, type ScanResult } from "../account/service";
import { beep } from "../account/Hub";
import type { ScanOutcome } from "./scene/LibraryScene";
import { today } from "../account/gifts";

const ASSETS = "/assets/library";

type Modal =
  | { kind: "name-book"; shelfId: string; slot: number }
  | { kind: "rename-book"; bookId: string }
  | { kind: "rename-shelf"; shelfId: string }
  | { kind: "name-shelf"; shelfId: string }
  | { kind: "new-shelf" }
  | { kind: "delete-book"; bookId: string }
  | { kind: "delete-shelf"; shelfId: string }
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
      "https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;0,700;1,500&family=Crimson+Pro:ital,wght@0,400;0,600;1,400&family=IBM+Plex+Sans:wght@400;500;600&family=Inter:wght@400;500;600;700&display=swap";
    document.head.append(pre, link);
  }, []);
}

function stored(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function store(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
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
  // the welcome page greets first-time visitors and anyone who just logged out
  const [welcome, setWelcome] = useState(() => stored("bt-visited") !== "1");
  const [auth, setAuth] = useState<"login" | "signup" | "reset" | null>(null);
  const [hub, setHub] = useState<HubTab | null>(null);
  const [night, setNight] = useState(() => stored("bt-night") === "1");
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [toast, setToast] = useState<{ title: string; sub?: string; bad?: boolean } | null>(null);
  const { reader, refresh, scan, buy, signOut, linkReturn, clearLinkReturn } = useReader();
  // back from a password reset email: ask for the new password; back from a failed sign-in: say why
  useEffect(() => {
    if (linkReturn.recovery) setAuth("reset");
    else if (linkReturn.error) setAuth("login");
  }, [linkReturn]);
  const owned = useMemo(() => new Set(reader?.gifts ?? []), [reader]);
  const maxCases = owned.has("cases") ? MAX_CASES + 4 : MAX_CASES;

  const gifts = useMemo(
    () => ({
      cat: owned.has("cat"),
      candles: owned.has("candles"),
      gold: owned.has("gold"),
      night: owned.has("night") && night,
    }),
    [owned, night],
  );
  const giftsRef = useRef(gifts);
  giftsRef.current = gifts;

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

  const sitByFire = useCallback(async () => {
    const scene = sceneRef.current;
    if (!scene || state.current.moving || state.current.mode.name !== "hall" || scene.isBusy()) return;
    setMoving(true);
    setHover(null);
    setMode({ name: "hearth" });
    await scene.focusHearth();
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

  // Checking in at the card reader on the reading desk
  const latest = useRef({ scan, reader });
  latest.current = { scan, reader };
  const scanInRoom = useCallback(async () => {
    const scene = sceneRef.current;
    const { scan, reader } = latest.current;
    if (!scene || !reader || state.current.moving) return;
    setHub(null);
    if (state.current.mode.name !== "hall") await goHall();
    if (reader.lastVisit === today()) {
      setToast({ title: "You're checked in for today", sub: `Come back tomorrow to make it ${liveStreak(reader) + 1} days in a row.` });
      return;
    }
    setMoving(true);
    let res: ScanResult | null = null;
    let err: string | null = null;
    const outcome: Promise<ScanOutcome> = scan().then(
      (r) => {
        res = r;
        return r.already ? "already" : "ok";
      },
      (e: unknown) => {
        err = e instanceof Error ? e.message : "The reader couldn't read the card. Try again.";
        return "error";
      },
    );
    await scene.scanCard({ name: reader.displayName, cardNo: reader.cardNo }, outcome, (o) => beep(o !== "error"));
    setMoving(false);
    const r = res as ScanResult | null;
    if (err) setToast({ title: "The card wasn't read", sub: err, bad: true });
    else if (r && !r.already)
      setToast({
        title: `Welcome in! +${r.gained} XP`,
        sub: r.streak === 1 ? "Day one of a new streak." : `That's ${r.streak} days in a row.${r.streak % 7 === 0 ? " Seventh-day bonus!" : ""}`,
      });
    else setToast({ title: "You're checked in for today" });
  }, [goHall]);
  const scanInRoomRef = useRef(scanInRoom);
  scanInRoomRef.current = scanInRoom;

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(t);
  }, [toast]);

  // the reader on the desk glows until today's check-in
  useEffect(() => {
    if (ready) sceneRef.current?.setReaderPending(reader?.lastVisit !== today());
  }, [reader, ready]);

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
            onHearthClick: sitByFire,
            onReaderClick: () => {
              if (state.current.mode.name === "hall") void scanInRoomRef.current();
            },
          },
          ASSETS,
        );
        sceneRef.current = scene;
        await scene.init(setProgress);
        scene.setGifts(giftsRef.current);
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
  }, [focusShelf, openBook, sitByFire]);

  // Keep the shelves in the room in step with the data (not while a book is out on the desk).
  useEffect(() => {
    if (!ready || mode.name === "reading") return;
    void sceneRef.current?.setShelves(views);
  }, [views, ready, mode.name]);

  // Escape walks back one level.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || modal || readerOpen) return;
      if (state.current.mode.name === "shelf" || state.current.mode.name === "hearth") void goHall();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modal, readerOpen, goHall]);

  const enter = () => {
    store("bt-visited", "1");
    setWelcome(false);
    setMode({ name: "hall" });
  };

  // returning visitors skip the welcome page and walk straight into the hall
  useEffect(() => {
    if (!ready || welcome) return;
    setMode((m) => (m.name === "intro" ? { name: "hall" } : m));
  }, [ready, welcome]);

  // the room's gifts follow the reader's card
  useEffect(() => {
    if (ready) sceneRef.current?.setGifts(gifts);
  }, [gifts, ready]);

  const toggleNight = (on: boolean) => {
    setNight(on);
    store("bt-night", on ? "1" : null);
  };

  const logOut = async () => {
    setHub(null);
    await signOut();
    store("bt-visited", null);
    if (state.current.mode.name === "reading") {
      setReaderOpen(false);
      await sceneRef.current?.closeBook();
    }
    setMode({ name: "intro" });
    void sceneRef.current?.focusHall();
    setWelcome(true);
  };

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
    if (!scene || state.current.moving || state.current.shelves.length >= maxCases) return;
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

  /**
   * Takes a bookcase and its books away. The last bookcase in the room moves into
   * its bay, so the others keep their places, and the room shrinks by one bay.
   */
  const removeShelf = async (shelfId: string) => {
    const scene = sceneRef.current;
    const list = state.current.shelves;
    const i = list.findIndex((s) => s.id === shelfId);
    if (!scene || i < 0) return;
    const next = list.slice();
    const gone = next[i];
    const last = next.pop()!;
    let moved: Shelf | null = null;
    if (last.id !== gone.id) {
      moved = { ...last, order: gone.order };
      next[i] = moved;
    }
    const nextBooks = state.current.books.filter((b) => b.shelfId !== shelfId);
    setMoving(true);
    state.current.moving = true;
    setHover(null);
    if (state.current.mode.name !== "hall") {
      setMode({ name: "hall" });
      await scene.focusHall();
    }
    // start shrinking before React re-renders, so this call is the one that animates
    const shrunk = scene.setShelves(buildViews(next, nextBooks));
    setShelves(next);
    setBooks(nextBooks);
    await deleteShelf(shelfId);
    if (moved) await saveShelf(moved);
    await shrunk;
    setMoving(false);
    state.current.moving = false;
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

  const showIntro = welcome || mode.name === "intro";
  const radio = useStudyRadio(!showIntro);

  return (
    <div className="bt-root">
      <div ref={mountRef} className="bt-stage" />
      <div className="bt-vignette" aria-hidden />

      {!showIntro && !readerOpen && reader && (
        <header className="bt-topbar bt-topbar-min">
          {radio}
          <button className="ac-chip ac-me" onClick={() => setHub("card")} aria-label="Your profile: library card, gifts, friends and log out">
            <span className="ac-avatar">{reader.displayName.slice(0, 1).toUpperCase()}</span>
            <span className="ac-chip-label">{reader.guest ? "Guest" : reader.displayName.split(" ")[0]}</span>
          </button>
        </header>
      )}

      {mode.name === "hall" && ready && (
        <nav className="bt-directory" aria-label="Bookcases">
          <p className="bt-dir-hint">
            <span className="bt-desk-only">Drag to turn the room · scroll to zoom · </span>
            {!views.length ? "add your first bookcase to begin" : views.some((v) => !v.title) ? "name a bookcase to begin" : "pick a bookcase"}
          </p>
          <ul>
            {views.length >= 2 && (
              <li>
                <button className="bt-dir-item" onClick={sitByFire} disabled={moving}>
                  <Icon name="flame" size={18} />
                  <span className="bt-dir-name">By the fire</span>
                </button>
              </li>
            )}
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
                disabled={moving || shelves.length >= maxCases}
                title={shelves.length >= maxCases ? "The room is as big as it gets" : "The room grows to make space"}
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

      {mode.name === "hearth" && (
        <nav className="bt-shelfbar" aria-label="Fireside">
          <button className="bt-hall-btn" onClick={() => void goHall()} disabled={moving}>
            <span aria-hidden>←</span> Reading hall
          </button>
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
            <button
              className="bt-delete-shelf"
              onClick={() => setModal({ kind: "delete-shelf", shelfId: currentShelf.id })}
              disabled={moving}
              title="Delete this bookcase and its books"
            >
              Delete
            </button>
          </div>
        </section>
      )}

      {confirmLogout && reader && (
        <div className="ac-modal-wrap ac-auth-wrap" onClick={() => setConfirmLogout(false)}>
          <div
            className="ac-auth ac-confirm"
            role="alertdialog"
            aria-modal
            aria-labelledby="ac-confirm-title"
            aria-describedby="ac-confirm-text"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.key === "Escape" && setConfirmLogout(false)}
          >
            <h2 id="ac-confirm-title">Log out?</h2>
            <p id="ac-confirm-text" className="ac-auth-sub">
              {reader.guest
                ? "Your guest card, streak and books stay saved in this browser for next time."
                : "Your streak, XP and friends are saved to your account. Log in again to pick up where you left off."}
            </p>
            <div className="ac-confirm-actions">
              <button className="ac-auth-secondary" onClick={() => setConfirmLogout(false)} autoFocus>
                Cancel
              </button>
              <button
                className="ac-auth-primary"
                onClick={() => {
                  setConfirmLogout(false);
                  void logOut();
                }}
              >
                Log out
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className={`bt-toast ${toast.bad ? "is-bad" : ""}`} role="status" onClick={() => setToast(null)}>
          <strong>{toast.title}</strong>
          {toast.sub && <span>{toast.sub}</span>}
        </div>
      )}

      {hover && !readerOpen && !modal && (
        <div className="bt-tip" style={{ left: hover.x, top: hover.y }}>
          {hover.label}
        </div>
      )}

      {readerOpen && readingBook && currentShelf && (
        <Reader
          key={readingBook.id}
          radio={radio}
          book={readingBook}
          shelfTitle={currentShelf.title}
          onSave={persistBook}
          onClose={() => void closeReader()}
          onRename={() => setModal({ kind: "rename-book", bookId: readingBook.id })}
          onDelete={() => setModal({ kind: "delete-book", bookId: readingBook.id })}
        />
      )}

      {showIntro && !failed && (
        <Welcome
          reader={reader}
          ready={ready}
          progress={progress}
          onEnter={enter}
          onAuth={setAuth}
          onSignOut={() => setConfirmLogout(true)}
        />
      )}

      {!showIntro && !ready && !failed && (
        <div className="bt-intro">
          <div className="bt-intro-card">
            <img className="bt-intro-logo" src={`${ASSETS}/logo.png`} alt="" />
            <h1>StudyManor</h1>
            <div className="bt-loading">
              <div className="bt-loading-bar">
                <span style={{ width: `${Math.round(progress * 100)}%` }} />
              </div>
              <p>Lighting the lamps…</p>
            </div>
          </div>
        </div>
      )}

      {hub && reader && !showIntro && (
        <Hub
          tab={hub}
          room={{
            shelves, books, maxCases,
            saveCopy: async (copy, destination) => {
              await addCopy(copy, maxCases, destination);
              const [nextShelves, nextBooks] = await Promise.all([loadShelves(), loadBooks()]);
              setShelves(nextShelves);
              setBooks(nextBooks);
            },
          }}
          reader={reader}
          onTab={setHub}
          onClose={() => setHub(null)}
          onScanInRoom={() => void scanInRoom()}
          buy={buy}
          onAuth={(t) => {
            setHub(null);
            setAuth(t);
          }}
          onSignOut={() => setConfirmLogout(true)}
          night={night}
          onNight={toggleNight}
        />
      )}

      {auth && (
        <AuthDialog
          initial={auth}
          notice={linkReturn.error}
          onClose={() => {
            setAuth(null);
            clearLinkReturn();
          }}
          onSignedIn={() => {
            setAuth(null);
            clearLinkReturn();
            void refresh();
          }}
          onGuest={() => {
            setAuth(null);
            if (welcome) enter();
          }}
        />
      )}

      {failed && (
        <div className="bt-intro">
          <div className="bt-intro-card">
            <h1>StudyManor</h1>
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
          onDeleteShelf={(shelfId) => {
            setModal(null);
            void removeShelf(shelfId);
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
  onDeleteShelf: (shelfId: string) => void;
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

  if (modal.kind === "delete-shelf") {
    const s = shelves.find((x) => x.id === modal.shelfId);
    const mine = books.filter((b) => b.shelfId === modal.shelfId);
    const pages = mine.reduce((n, b) => n + b.pages.length, 0);
    return (
      <div className="bt-modal-wrap" onClick={onCancel}>
        <div className="bt-modal" role="dialog" aria-modal onClick={(e) => e.stopPropagation()}>
          <h2>Delete the “{s?.title || "unnamed"}” bookcase?</h2>
          <p>
            {mine.length
              ? `Its ${mine.length} ${mine.length === 1 ? "book" : "books"} (${pages} ${pages === 1 ? "page" : "pages"}) will be erased for good.`
              : "It has no books yet."}{" "}
            The bookcase is taken away and the room gets smaller.
          </p>
          <div className="bt-modal-actions">
            <button className="bt-cancel" onClick={onCancel}>
              Keep it
            </button>
            <button className="bt-confirm-delete" onClick={() => props.onDeleteShelf(modal.shelfId)}>
              Delete bookcase
            </button>
          </div>
        </div>
      </div>
    );
  }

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
