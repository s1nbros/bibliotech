import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import "./library.css";
import "../account/account.css";
import type { Book, Card, Mode, Page, Shelf, ShelfView } from "./types";
import Search from "./Search";
import type { Hit } from "./search";
import { isDue } from "./cards";
import type { PractiseItem } from "./Flashcards";
import { usePlan } from "../account/Plan";
import { FREE, limitsFor } from "./limits";
import { colorForSlot, MAX_BOOKS_PER_SHELF, SLOTS_PER_CASE } from "./topics";
import { addCopy, insertBook, insertShelf, deleteBook, deleteShelf, loadBooks, loadShelves, saveBook, saveShelf, uid } from "./db";
import type { LibraryScene } from "./scene/LibraryScene";
import { useStudyRadio } from "./StudyRadio";
import { Icon } from "../ui/Icon";
import Welcome from "../account/Welcome";
import AuthDialog from "../account/AuthDialog";
import Hub, { type HubTab } from "../account/Hub";
import { useReader } from "../account/useReader";
import { StudyingChip, useTogether } from "../account/Together";
import { AutoCheckIn } from "../account/AutoCheckIn";
import PaintingViewer from "./PaintingViewer";
import type { ArtName } from "./scene/paintings";
import { liveStreak, type ScanResult } from "../account/service";
import { beep } from "../account/Hub";
import type { ScanOutcome } from "./scene/LibraryScene";
import { today } from "../account/gifts";

const ASSETS = "/assets/library";

// the book reader (editor, pen, importers) is loaded once the room is up, not on the first visit
const loadReader = () => import("./Reader");
const Reader = lazy(loadReader);
// making a book from a file, and practising cards from the hall, load when first used
const ImportDialog = lazy(() => import("./ImportDialog"));
const Practise = lazy(() => import("./Flashcards").then((m) => ({ default: m.Practise })));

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
  const [painting, setPainting] = useState<ArtName | null>(null);
  const [toast, setToast] = useState<{ title: string; sub?: string; bad?: boolean } | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [importing, setImporting] = useState<{ files?: File[]; shelfId?: string } | null>(null);
  const [dropping, setDropping] = useState(false);
  const [practise, setPractise] = useState<PractiseItem[] | null>(null);
  /** Where to open the next book: a page from search, or its flashcards. */
  const [goto, setGoto] = useState<{ bookId: string; page?: number; cards?: boolean; n: number } | null>(null);
  const { reader, refresh, scan, buy, signOut, linkReturn, clearLinkReturn } = useReader();
  // back from a password reset email: ask for the new password; back from a failed sign-in: say why
  useEffect(() => {
    if (linkReturn.recovery) setAuth("reset");
    else if (linkReturn.error) setAuth("login");
  }, [linkReturn]);
  useEffect(() => {
    if (!reader || reader.guest || welcome || !ready) return;
    const url = new URL(window.location.href);
    const result = url.searchParams.get("billing");
    if (!result) return;
    url.searchParams.delete("billing");
    history.replaceState(history.state, "", url);
    setHub("card");
    if (result === "cancel") setToast({ title: "Checkout canceled. Your plan is unchanged." });
  }, [reader, welcome, ready]);
  const owned = useMemo(() => new Set(reader?.gifts ?? []), [reader]);
  const plan = usePlan(reader);
  const limits = limitsFor(plan.pro, owned.has("cases"));
  const verifiedLimits = async () => plan.pro && await plan.refresh() ? limits : FREE;
  const maxCases = limits.shelves;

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

  const state = useRef({ mode, books, shelves, moving, limits });
  state.current = { mode, books, shelves, moving, limits };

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

  // fetch the book reader quietly once the room is ready, so the first book opens at once
  useEffect(() => {
    if (!ready) return;
    const t = window.setTimeout(() => void loadReader(), 1500);
    return () => window.clearTimeout(t);
  }, [ready]);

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
              else if (state.current.books.filter(b => b.shelfId === shelfId).length >= state.current.limits.books) setHub("card");
              else setModal({ kind: "name-book", shelfId, slot });
            },
            onHover: setHover,
            onHearthClick: sitByFire,
            onPaintingClick: (name) => {
              if (state.current.mode.name === "hall" && !state.current.moving) setPainting(name);
            },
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
    void saveBook(book, state.current.limits).catch((error: Error) => {
      setToast({ title: "Changes weren’t saved", sub: error.message, bad: true });
    });
  }, []);

  const persistShelf = (shelf: Shelf) => saveShelf(shelf).catch((error: Error) => {
    setToast({ title: "Shelf changes weren’t saved", sub: error.message, bad: true });
  });

  const updateShelf = (shelf: Shelf) => {
    setShelves((all) => all.map((s) => (s.id === shelf.id ? shelf : s)));
    void persistShelf(shelf);
  };

  /** Engraves the plaque of a new or unnamed bookcase, then walks up to it. */
  const nameShelf = async (shelfId: string, title: string) => {
    const s = state.current.shelves.find((x) => x.id === shelfId);
    if (!s) return;
    const next = state.current.shelves.map((x) => (x.id === shelfId ? { ...x, title } : x));
    setShelves(next);
    await persistShelf({ ...s, title });
    void sceneRef.current?.setShelves(buildViews(next, state.current.books));
    await focusShelf(shelfId);
  };

  /** A new bookcase: the room grows to make space for it, then the camera goes to it. */
  const addShelf = async (title: string) => {
    const scene = sceneRef.current;
    if (!scene || state.current.moving || state.current.shelves.length >= maxCases) return;
    const order = Math.max(-1, ...state.current.shelves.map((s) => s.order)) + 1;
    const shelf: Shelf = { id: uid(), title, slotCount: SLOTS_PER_CASE, order };
    setMoving(true);
    try { await insertShelf(shelf, state.current.shelves.length >= FREE.shelves ? await verifiedLimits() : FREE); }
    catch (e) {
      setMoving(false);
      setToast({ title: "Couldn’t add a shelf", sub: e instanceof Error ? e.message : "Please try again.", bad: true });
      return;
    }
    const next = [...state.current.shelves, shelf];
    setHover(null);
    // start growing before React re-renders, so this call is the one that animates
    const grown = scene.setShelves(buildViews(next, state.current.books));
    setShelves(next);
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
    if (moved) await persistShelf(moved);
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
    if (currentView.slots.filter(s => s.title).length >= limits.books) { setHub("card"); return; }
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

  /** quiet: errors are thrown to the caller instead of shown; onInserted runs once the book is saved, before it opens. */
  const createBook = async (shelfId: string, slot: number, title: string, pages: Page[] = [], opts: { quiet?: boolean; onInserted?: () => void } = {}) => {
    const book: Book = {
      id: uid(),
      shelfId,
      slot,
      title,
      color: colorForSlot(slot),
      pages,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const used = state.current.books.filter(b => b.shelfId === shelfId).length;
    try { await insertBook(book, used >= FREE.books || pages.length > FREE.pages ? await verifiedLimits() : FREE); }
    catch (e) {
      if (opts.quiet) throw e;
      setToast({ title: "Couldn’t add this book", sub: e instanceof Error ? e.message : "Please try again.", bad: true });
      return;
    }
    opts.onInserted?.();
    const nextBooks = [...state.current.books, book];
    setBooks(nextBooks);
    void sceneRef.current?.setShelves(buildViews(state.current.shelves, nextBooks));
    if (state.current.mode.name !== "shelf" || state.current.mode.shelfId !== shelfId) {
      await focusShelf(shelfId);
    }
    await openBook(book);
  };

  /** A new book made from files: it takes the first free place on the chosen bookcase, then opens. */
  const importBook = async (shelfId: string, title: string, pages: Page[]) => {
    const shelf = state.current.shelves.find((s) => s.id === shelfId);
    const view = buildViews(state.current.shelves, state.current.books).find((v) => v.id === shelfId);
    if (!shelf || !view) throw new Error("That bookcase is no longer here.");
    let slot = view.slots.find((x) => !x.title)?.slot;
    if (slot === undefined) {
      if (view.slots.length >= MAX_BOOKS_PER_SHELF) throw new Error("That bookcase is full. Choose another one.");
      slot = view.slots.length;
      const grown = { ...shelf, slotCount: slot + 1 };
      setShelves((all) => all.map((s) => (s.id === shelf.id ? grown : s)));
      state.current.shelves = state.current.shelves.map((s) => (s.id === shelf.id ? grown : s));
      await saveShelf(grown);
    }
    await createBook(shelfId, slot, title, pages, { quiet: true, onInserted: () => setImporting(null) });
  };

  /** Goes to a book from anywhere (the hall, a bookcase, another open book), optionally at a page or its cards. */
  const goToBook = async (target: Book, at?: { page?: number; cards?: boolean }) => {
    const book = state.current.books.find((b) => b.id === target.id) ?? target;
    setGoto(at ? { bookId: book.id, ...at, n: Date.now() } : null);
    const m = state.current.mode;
    if (m.name === "reading" && m.bookId === book.id) return;
    let here: string | null = m.name === "shelf" ? m.shelfId : null;
    if (m.name === "reading") {
      await closeReader();
      state.current.moving = false;
      here = m.shelfId;
    }
    if (here !== book.shelfId) {
      await focusShelf(book.shelfId);
      state.current.moving = false;
    }
    await openBook(book);
  };

  const pickHit = async (hit: Hit) => {
    setSearchOpen(false);
    if (state.current.moving) return;
    if (hit.kind === "shelf") {
      const m = state.current.mode;
      if (m.name === "reading") {
        await closeReader();
        state.current.moving = false;
        if (m.shelfId === hit.shelfId) return;
      } else if (m.name === "shelf" && m.shelfId === hit.shelfId) return;
      await focusShelf(hit.shelfId);
      return;
    }
    await goToBook(hit.book, hit.kind === "page" ? { page: hit.page } : hit.kind === "card" ? { cards: true } : undefined);
  };

  // every card due today, across the whole library
  const dueItems = useMemo<PractiseItem[]>(() => {
    const named = new Set(shelves.filter((s) => s.title).map((s) => s.id));
    return books
      .filter((b) => named.has(b.shelfId))
      .flatMap((b) => (b.cards ?? []).filter((c) => isDue(c)).map((card) => ({ card, bookId: b.id, bookTitle: b.title })));
  }, [books, shelves]);

  const rateCard = (bookId: string, card: Card) => {
    const book = state.current.books.find((b) => b.id === bookId);
    if (!book) return;
    const next = { ...book, cards: (book.cards ?? []).map((c) => (c.id === card.id ? card : c)), updatedAt: Date.now() };
    state.current.books = state.current.books.map((b) => (b.id === bookId ? next : b));
    persistBook(next);
  };

  // search from anywhere: Ctrl+K or ⌘K, or "/" when not typing
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.isContentEditable || t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT");
      const combo = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k";
      if (!combo && (e.key !== "/" || typing)) return;
      if (!ready || welcome || state.current.mode.name === "intro") return;
      e.preventDefault();
      setSearchOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ready, welcome]);

  const closeReader = async () => {
    setGoto(null);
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
  // files can be dropped on the room in the hall or at a bookcase (an open book takes its own drops)
  const canDrop = () => ready && !showIntro && !readerOpen && !modal && !importing && (mode.name === "hall" || mode.name === "shelf");
  const radio = useStudyRadio(!showIntro);
  // study together: friends see the bookcase being studied (hall: none)
  const together = useTogether(showIntro ? null : reader, currentShelf?.title ?? "");

  return (
    <div
      className="bt-root"
      onDragOver={(e) => {
        if (!canDrop() || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        if (!dropping) setDropping(true);
      }}
      onDragLeave={(e) => {
        if (e.relatedTarget === null || !(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropping(false);
      }}
      onDrop={(e) => {
        if (!canDrop()) return;
        e.preventDefault();
        setDropping(false);
        const files = Array.from(e.dataTransfer.files);
        if (files.length) setImporting({ files, shelfId: mode.name === "shelf" ? mode.shelfId : undefined });
      }}
    >
      <div ref={mountRef} className="bt-stage" />
      <div className="bt-vignette" aria-hidden />

      {!showIntro && !readerOpen && reader && (
        <header className="bt-topbar bt-topbar-min">
          <button className="ac-chip bt-search-btn" onClick={() => setSearchOpen(true)} aria-label="Search your library (Ctrl+K)" title="Search (Ctrl+K)">
            <SearchIcon />
            <span className="ac-chip-label">Search</span>
          </button>
          {radio}
          <StudyingChip friends={together.friends} onOpen={() => setHub("friends")} />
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
            {dueItems.length > 0 && (
              <li>
                <button className="bt-dir-item bt-dir-cards" onClick={() => setPractise(dueItems)} disabled={moving} title="Practise the flashcards that are due today">
                  <CardsIcon />
                  <span className="bt-dir-name">Practise cards</span>
                  <span className="bt-dir-n">{dueItems.length}</span>
                </button>
              </li>
            )}
            {views.some((v) => v.title) && (
              <li>
                <button className="bt-dir-item" onClick={() => setImporting({})} disabled={moving} title="Make a new book from a PDF, slides, a document or photos">
                  <Icon name="upload" size={18} />
                  <span className="bt-dir-name">Import a file</span>
                </button>
              </li>
            )}
            <li>
              <button
                className="bt-dir-item bt-dir-add"
                onClick={() => shelves.length >= maxCases ? setHub("card") : setModal({ kind: "new-shelf" })}
                disabled={moving || (plan.pro && shelves.length >= maxCases)}
                title={shelves.length >= maxCases ? plan.pro ? "The room is as big as it gets" : "Free includes four shelves" : "The room grows to make space"}
              >
                <span aria-hidden>＋</span>
                <span className="bt-dir-name">{!plan.pro && shelves.length >= maxCases ? "More shelves with Pro" : "Add a bookcase"}</span>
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
                {currentView.slots.filter((s) => s.title).length} of {limits.books} books · click a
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
              <span aria-hidden>＋</span> {!plan.pro && currentView.slots.filter(s => s.title).length >= limits.books ? "More books with Pro" : "Add a book"}
            </button>
            <button
              className="bt-rename-shelf"
              onClick={() => setImporting({ shelfId: currentShelf.id })}
              disabled={moving}
              title="Make a new book on this bookcase from a PDF, slides, a document or photos"
            >
              Import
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
        <Suspense fallback={null}>
        <Reader
          key={readingBook.id}
          radio={radio}
          studying={<StudyingChip friends={together.friends} onOpen={() => setHub("friends")} compact />}
          limits={limits}
          verifyPro={plan.refresh}
          onPlan={() => void closeReader().then(() => setHub("card"))}
          book={readingBook}
          shelfTitle={currentShelf.title}
          onSave={persistBook}
          onClose={() => void closeReader()}
          onRename={() => setModal({ kind: "rename-book", bookId: readingBook.id })}
          onDelete={() => setModal({ kind: "delete-book", bookId: readingBook.id })}
          onSearch={() => setSearchOpen(true)}
          goto={goto?.bookId === readingBook.id ? goto : undefined}
        />
        </Suspense>
      )}

      {painting && <PaintingViewer name={painting} assets={ASSETS} onClose={() => setPainting(null)} />}
      <AutoCheckIn
        reader={reader}
        active={ready && !showIntro && !readerOpen && !moving}
        scan={scan}
        onOpenCard={() => setHub("card")}
      />
      {searchOpen && !showIntro && <Search shelves={shelves} books={books} onPick={(h) => void pickHit(h)} onClose={() => setSearchOpen(false)} />}

      {importing && (
        <Suspense fallback={null}>
          <ImportDialog
            shelves={shelves}
            books={books}
            limits={limits}
            files={importing.files}
            shelfId={importing.shelfId}
            onCreate={importBook}
            onNewShelf={() => {
              setImporting(null);
              setModal({ kind: "new-shelf" });
            }}
            onPlan={() => {
              setImporting(null);
              setHub("card");
            }}
            onClose={() => setImporting(null)}
          />
        </Suspense>
      )}

      {practise && (
        <Suspense fallback={null}>
          <Practise items={practise} title="Today's cards" onRate={rateCard} onClose={() => setPractise(null)} />
        </Suspense>
      )}

      {dropping && (
        <div className="bt-dropzone" aria-hidden>
          <div>
            <Icon name="upload" size={40} />
            <strong>Drop to make a new book</strong>
            <span>PDF, slides, Word, text or photos</span>
          </div>
        </div>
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
            <img className="bt-intro-logo" src={`${ASSETS}/logo.webp`} alt="" />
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
          plan={plan}
          room={{
            shelves, books, limits,
            saveCopy: async (copy, destination) => {
              await addCopy(copy, await verifiedLimits(), destination);
              const [nextShelves, nextBooks] = await Promise.all([loadShelves(), loadBooks()]);
              setShelves(nextShelves);
              setBooks(nextBooks);
            },
          }}
          reader={reader}
          onTab={setHub}
          onClose={() => setHub(null)}
          onScanInRoom={() => void scanInRoom()}
          together={together}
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

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="M15.5 15.5 20 20" />
    </svg>
  );
}

function CardsIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden>
      <rect x="3.5" y="7" width="13" height="10" rx="2" />
      <path d="M7.5 7V5.5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2" />
    </svg>
  );
}
