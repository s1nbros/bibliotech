import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { FREE, pageLimit, type Limits } from "./limits";
import type { Book, Page, Stroke } from "./types";
import { ACCEPT, PAGE_H, PAGE_W, importFile, sanitizeHtml } from "./importers";
import { uid } from "./db";
import Ribbon from "./Ribbon";
import { DEFAULT_INK, InkBar, InkLayer, strokeHit, strokePath, type InkSettings } from "./ink";
import { Icon } from "../ui/Icon";
import { CardsPanel, Practise } from "./Flashcards";
import { isDue } from "./cards";
import type { Card } from "./types";

/** An uploaded file as the Files panel lists it: its pages, wherever they sit in the book. */
type Upload = { key: string; name: string; ids: string[]; first: number; last: number; at?: number };

function uploadsOf(pages: Page[]): Upload[] {
  const out = new Map<string, Upload>();
  let run: Upload | null = null;
  pages.forEach((p, i) => {
    if (p.source) {
      run = null;
      const u = out.get(p.source.id) ?? { key: p.source.id, name: p.source.name, ids: [], first: i, last: i, at: p.source.at };
      u.ids.push(p.id);
      u.last = i;
      out.set(u.key, u);
    } else if (p.kind !== "text") {
      // pages uploaded before files were remembered: a run of them counts as one upload
      if (!run) {
        run = { key: `old:${p.id}`, name: "", ids: [], first: i, last: i };
        out.set(run.key, run);
      }
      run.ids.push(p.id);
      run.last = i;
    } else run = null;
  });
  return [...out.values()].map((u) => (u.name ? u : { ...u, name: `Uploaded pages ${u.first + 1}–${u.last + 1}` }));
}

type VPage =
  | { kind: "title" }
  | { kind: "end" }
  | { kind: "blank" }
  | { kind: "page"; page: Page; number: number };

type Props = {
  radio: ReactNode;
  /** Friends studying right now, if any (a small lit window). */
  studying?: ReactNode;
  limits: Limits;
  verifyPro: () => Promise<boolean>;
  onPlan: () => void;
  book: Book;
  shelfTitle: string;
  onSave: (book: Book) => void;
  onClose: () => void;
  onRename: () => void;
  onDelete: () => void;
  /** Open at a page (an index into book.pages) or with the flashcards showing; a new n repeats it. */
  goto?: { page?: number; cards?: boolean; n: number };
  onSearch: () => void;
};

const FLIP_MS = 760;
const MAX_ZOOM = 4;
const SVG_NS = "http://www.w3.org/2000/svg";

type Pt = { x: number; y: number; type: string };
type Gesture =
  | { kind: "none" }
  | { kind: "maybe"; id: number; x0: number; y0: number; t0: number; onBook: boolean; tappable: boolean }
  | { kind: "flip"; id: number; x0: number; dir: "next" | "prev"; lastX: number; lastT: number; v: number }
  | { kind: "pan"; id: number; x0: number; y0: number; pan0: { x: number; y: number } }
  | { kind: "pinch"; d0: number; z0: number; mid0: { x: number; y: number }; pan0: { x: number; y: number } }
  | { kind: "draw"; id: number; svg: SVGSVGElement; pageId: string; stroke: Stroke; path: SVGPathElement }
  | { kind: "erase"; id: number; svg: SVGSVGElement; pageId: string; erased: Set<number> };

/** Keeps a pointer's events coming to the stage while it moves outside it; harmless if the pointer is already gone. */
function capture(el: Element, id: number) {
  try {
    el.setPointerCapture(id);
  } catch {
    /* the pointer ended already */
  }
}

type Ease = (k: number) => number;
const easeInOut: Ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
const easeOut: Ease = (k) => 1 - (1 - k) ** 3;
const easeSine: Ease = (k) => -(Math.cos(Math.PI * k) - 1) / 2;
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function loadInk(): InkSettings {
  try {
    return { ...DEFAULT_INK, ...JSON.parse(localStorage.getItem("bt-ink") || "{}"), tool: "pen" };
  } catch {
    return DEFAULT_INK;
  }
}

export default function Reader({ radio, studying, limits, verifyPro, onPlan, book, shelfTitle, onSave, onClose, onRename, onDelete, goto, onSearch }: Props) {
  const [index, setIndex] = useState(0); // spread index (or page index in single mode)
  const [flip, setFlip] = useState<null | "next" | "prev">(null);
  const [editing, setEditing] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [ink, setInk] = useState<InkSettings>(loadInk);
  const [stylusSeen, setStylusSeen] = useState(false);
  const [stylusOnly, setStylusOnly] = useState(true);
  const [undoLen, setUndoLen] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [single, setSingle] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [confirmFile, setConfirmFile] = useState<string | null>(null);
  const [cardsOpen, setCardsOpen] = useState(false);
  const [cardSeed, setCardSeed] = useState("");
  const [practising, setPractising] = useState<Card[] | null>(null);
  const selectionRef = useRef("");
  const fileRef = useRef<HTMLInputElement>(null);
  const downOutside = useRef(false);
  const bookRef = useRef(book);
  bookRef.current = book;
  const urls = useRef(new Map<string, string>());
  const saveTimer = useRef<number | undefined>(undefined);

  // the latest values, for pointer handlers and animation frames
  const live = useRef({ index, count: 0, scale, zoom, pan, single, drawing, editing, ink, stylusOnly, stylusSeen });
  const flipRef = useRef<null | "next" | "prev">(null);
  const turnP = useRef(0);
  const raf = useRef(0);
  const leafRef = useRef<HTMLDivElement>(null);
  const shadeRef = useRef<HTMLDivElement>(null);
  const versoShadeRef = useRef<HTMLDivElement>(null);
  const castLRef = useRef<HTMLDivElement>(null);
  const castRRef = useRef<HTMLDivElement>(null);
  const riffleTo = useRef<number | null>(null);
  const riffling = useRef(false);
  const [scrub, setScrub] = useState<number | null>(null);
  const pointers = useRef(new Map<number, Pt>());
  const gesture = useRef<Gesture>({ kind: "none" });
  const gestured = useRef(false);
  const lastTap = useRef({ t: 0, x: 0, y: 0 });
  const undoStack = useRef<{ pageId: string; ink?: Stroke[] }[][]>([]);

  // Fit the open book into the space between the header and the toolbar.
  const stageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const fit = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const narrow = vw < 760 && vh > vw;
      setSingle(narrow);
      const w = (narrow ? PAGE_W : PAGE_W * 2) + 40;
      const h = PAGE_H + 40;
      const box = stageRef.current?.getBoundingClientRect();
      const availW = box?.width || vw;
      const availH = box?.height || vh - 150;
      setScale(Math.max(0.2, Math.min((availW * 0.96) / w, (availH - 16) / h, 1.2)));
    };
    fit();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    if (stageRef.current) ro?.observe(stageRef.current);
    window.addEventListener("resize", fit);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, []);

  useEffect(
    () => () => {
      urls.current.forEach((u) => URL.revokeObjectURL(u));
      window.clearTimeout(saveTimer.current);
      cancelAnimationFrame(raf.current);
    },
    [],
  );

  useEffect(() => {
    try {
      localStorage.setItem("bt-ink", JSON.stringify(ink));
    } catch {
      /* private mode */
    }
  }, [ink]);

  const urlFor = useCallback((key: string, blob?: Blob) => {
    if (!blob) return "";
    let u = urls.current.get(key);
    if (!u) {
      u = URL.createObjectURL(blob);
      urls.current.set(key, u);
    }
    return u;
  }, []);

  const vpages = useMemo<VPage[]>(() => {
    const list: VPage[] = [{ kind: "title" }];
    book.pages.forEach((page, i) => list.push({ kind: "page", page, number: i + 1 }));
    list.push({ kind: "end" });
    if (!single && list.length % 2 === 1) list.push({ kind: "blank" });
    return list;
  }, [book.pages, single]);

  const per = single ? 1 : 2;
  const count = Math.ceil(vpages.length / per);
  const at = (i: number): VPage | null => (i >= 0 && i < vpages.length ? vpages[i] : null);
  live.current = { index, count, scale, zoom, pan, single, drawing, editing, ink, stylusOnly, stylusSeen };

  useEffect(() => {
    if (index > count - 1) setIndex(Math.max(0, count - 1));
  }, [count, index]);

  /* ------------------------------------------------------------ turning pages */

  // The turning leaf is moved by hand (not by a CSS animation) so it can follow a finger.
  // As it turns, its two faces darken towards the moment it stands upright, and its edge
  // casts a soft shadow on the page it uncovers and on the page it comes down on.
  const applyTurn = useCallback((p: number) => {
    turnP.current = p;
    const el = leafRef.current;
    const dir = flipRef.current;
    if (!el || !dir) return;
    const lift = Math.sin(Math.PI * p);
    const tilt = `translateZ(${(lift * 3).toFixed(2)}px) rotateX(${(lift * 1.2).toFixed(3)}deg)`;
    let t: string;
    let o = 1;
    if (!live.current.single) t = `rotateY(${(dir === "next" ? -180 * p : 180 * p).toFixed(3)}deg) ${tilt}`;
    else if (dir === "next") {
      t = `rotateY(${(-120 * p).toFixed(3)}deg) ${tilt}`;
      o = p > 0.8 ? (1 - p) / 0.2 : 1;
    } else {
      t = `rotateY(${(-120 * (1 - p)).toFixed(3)}deg) ${tilt}`;
      o = p < 0.2 ? p / 0.2 : 1;
    }
    el.style.transform = t;
    el.style.opacity = String(o);
    if (shadeRef.current) shadeRef.current.style.opacity = String(Math.min(1, p / 0.5) * (p < 0.5 ? 1 : 0) * 0.9);
    if (versoShadeRef.current) versoShadeRef.current.style.opacity = String(p > 0.5 ? Math.min(1, (1 - p) / 0.5) * 0.9 : 0);
    // the shadow thrown by the moving edge, on whichever page lies beyond it
    const c = Math.cos(Math.PI * p);
    const leaving = dir === "next" ? castRRef.current : castLRef.current;
    const landing = dir === "next" ? castLRef.current : castRRef.current;
    const W = PAGE_W;
    if (live.current.single) {
      const cast = castRRef.current;
      if (cast) {
        const a = ((dir === "next" ? 120 * p : 120 * (1 - p)) * Math.PI) / 180;
        cast.style.opacity = String(lift * 0.8);
        cast.style.transform = `translateX(${(W * Math.max(0, Math.cos(a))).toFixed(1)}px)`;
      }
      return;
    }
    if (leaving) {
      leaving.style.opacity = String(c > 0 ? lift * 0.9 : 0);
      leaving.style.transform = `translateX(${(dir === "next" ? 1 : -1) * W * Math.max(0, c)}px)`;
    }
    if (landing) {
      landing.style.opacity = String(c < 0 ? lift * 0.9 : 0);
      landing.style.transform = `translateX(${(dir === "next" ? -1 : 1) * W * Math.max(0, -c)}px)`;
    }
  }, []);

  useLayoutEffect(() => {
    if (flip) applyTurn(turnP.current);
    else {
      for (const el of [castLRef.current, castRRef.current]) if (el) el.style.opacity = "0";
    }
  }, [flip, applyTurn]);

  const animateTurn = useCallback(
    (to: number, ms: number, ease: Ease = easeInOut) =>
      new Promise<void>((resolve) => {
        cancelAnimationFrame(raf.current);
        const from = turnP.current;
        const dur = Math.max(160, ms * Math.abs(to - from));
        const t0 = performance.now();
        const step = (now: number) => {
          const k = Math.min(1, (now - t0) / dur);
          applyTurn(from + (to - from) * ease(k));
          if (k < 1) raf.current = requestAnimationFrame(step);
          else resolve();
        };
        raf.current = requestAnimationFrame(step);
      }),
    [applyTurn],
  );

  const startTurn = (dir: "next" | "prev") => {
    flipRef.current = dir;
    turnP.current = 0;
    setFlip(dir);
  };
  const endTurn = useCallback((done: boolean) => {
    const dir = flipRef.current;
    flipRef.current = null;
    turnP.current = 0;
    if (done && dir) setIndex((i) => i + (dir === "next" ? 1 : -1));
    setFlip(null);
  }, []);

  const canTurn = (dir: "next" | "prev") => {
    const { index: i, count: n } = live.current;
    return dir === "next" ? i < n - 1 : i > 0;
  };

  const go = useCallback(
    (dir: "next" | "prev") => {
      if (flipRef.current || !canTurn(dir)) return;
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (reduce) {
        setIndex((i) => i + (dir === "next" ? 1 : -1));
        return;
      }
      startTurn(dir);
      void animateTurn(1, FLIP_MS).then(() => endTurn(true));
    },
    [animateTurn, endTurn],
  );

  /** Leafs quickly through the book to a spread, turning each page, as when riffling the slider. */
  const riffle = async (target: number) => {
    riffleTo.current = target;
    if (riffling.current) return;
    riffling.current = true;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    try {
      for (let guard = 0; guard < 400; guard++) {
        const want = riffleTo.current ?? live.current.index;
        const i = live.current.index;
        if (want === i) break;
        const dist = Math.abs(want - i);
        if (reduce || dist > 8) {
          // a long way: jump most of it, then turn the last few pages
          setIndex(reduce ? want : want + (want > i ? -4 : 4));
          await nextFrame();
          await nextFrame();
          continue;
        }
        if (flipRef.current) {
          await nextFrame();
          continue;
        }
        startTurn(want > i ? "next" : "prev");
        await nextFrame();
        await animateTurn(1, dist > 2 ? 240 : dist > 1 ? 330 : 520, dist > 1 ? easeSine : easeInOut);
        endTurn(true);
        await nextFrame();
        await nextFrame();
      }
    } finally {
      riffling.current = false;
      riffleTo.current = null;
      setScrub(null);
    }
  };

  const jumpToPage = useCallback(
    (pageIdx: number) => {
      // pageIdx is an index into book.pages; +1 for the title page
      const v = pageIdx + 1;
      setIndex(Math.floor(v / per));
    },
    [per],
  );

  // arriving from search: go to the page, or open the flashcards
  const gotoDone = useRef(-1);
  useEffect(() => {
    if (!goto || goto.n === gotoDone.current) return;
    gotoDone.current = goto.n;
    if (goto.page !== undefined) jumpToPage(Math.min(goto.page, bookRef.current.pages.length - 1));
    if (goto.cards) {
      setCardSeed("");
      setCardsOpen(true);
    }
  }, [goto, jumpToPage]);

  /* ------------------------------------------------------------ zoom and pan */

  const clampPan = useCallback((p: { x: number; y: number }, z: number) => {
    const box = stageRef.current?.getBoundingClientRect();
    if (!box || z <= 1.001) return { x: 0, y: 0 };
    const { scale: s, single: one } = live.current;
    const bw = ((one ? PAGE_W : PAGE_W * 2) + 40) * s * z;
    const bh = (PAGE_H + 40) * s * z;
    const mx = Math.max(0, (bw - box.width) / 2 + 60);
    const my = Math.max(0, (bh - box.height) / 2 + 60);
    return { x: clamp(p.x, -mx, mx), y: clamp(p.y, -my, my) };
  }, []);

  const setView = useCallback(
    (z: number, p: { x: number; y: number }) => {
      const nz = clamp(z, 1, MAX_ZOOM);
      const np = clampPan(p, nz);
      live.current.zoom = nz;
      live.current.pan = np;
      setZoom(nz);
      setPan(np);
    },
    [clampPan],
  );

  /** Zooms by a factor, keeping the point c (relative to the stage centre) where it is. */
  const zoomAt = useCallback(
    (factor: number, c = { x: 0, y: 0 }) => {
      const { zoom: z, pan: p } = live.current;
      const nz = clamp(z * factor, 1, MAX_ZOOM);
      const k = nz / z;
      setView(nz, { x: c.x - (c.x - p.x) * k, y: c.y - (c.y - p.y) * k });
    },
    [setView],
  );

  const fromCentre = (clientX: number, clientY: number) => {
    const r = stageRef.current!.getBoundingClientRect();
    return { x: clientX - r.left - r.width / 2, y: clientY - r.top - r.height / 2 };
  };

  // Ctrl + wheel (and pinching a trackpad) zooms; a plain wheel moves around a zoomed page.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025)), fromCentre(e.clientX, e.clientY));
      } else if (live.current.zoom > 1.001) {
        const t = e.target as Element;
        const scroller = t.closest?.(".bt-page-content.is-editing") as HTMLElement | null;
        if (scroller && scroller.scrollHeight > scroller.clientHeight) return;
        e.preventDefault();
        const p = live.current.pan;
        setView(live.current.zoom, { x: p.x - e.deltaX, y: p.y - e.deltaY });
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt, setView]);

  // keep the zoomed book in view when the window or the fit changes
  useEffect(() => {
    setView(live.current.zoom, live.current.pan);
  }, [scale, single, setView]);

  /* ------------------------------------------------------------ saving */

  const limitsRef = useRef(limits);
  limitsRef.current = limits;
  const [limitMessage, setLimitMessage] = useState("");
  const canAppend = (count: number) => {
    const message = pageLimit(bookRef.current.pages.length, count, limitsRef.current);
    setLimitMessage(message ?? "");
    return !message;
  };
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const verifyAppend = async (count: number) => {
    if (!canAppend(count)) return false;
    const message = pageLimit(bookRef.current.pages.length, count, FREE);
    if (!message) return true;
    setBusy("Checking Pro access…");
    try {
      const allowed = await verifyPro();
      if (!mounted.current) return false;
      if (!allowed) setLimitMessage(message);
      return allowed;
    } finally { if (mounted.current) setBusy(null); }
  };

  const commit = (pages: Page[]) => {
    const next = { ...bookRef.current, pages, updatedAt: Date.now() };
    bookRef.current = next;
    onSave(next);
  };

  const commitCards = (cards: Card[]) => {
    const next = { ...bookRef.current, cards, updatedAt: Date.now() };
    bookRef.current = next;
    onSave(next);
  };
  const cards = book.cards ?? [];
  const dueNow = cards.filter((c) => isDue(c)).length;

  const editText = (id: string, html: string, now = false) => {
    window.clearTimeout(saveTimer.current);
    const write = () => {
      const pages = bookRef.current.pages.map((p) => (p.id === id && p.kind === "text" ? { ...p, html } : p));
      commit(pages);
    };
    if (now) write();
    else saveTimer.current = window.setTimeout(write, 500);
  };

  /** Changes the drawing on some pages, remembering what was there so it can be undone. */
  const setInkOn = (changes: { pageId: string; ink: Stroke[] }[]) => {
    const byId = new Map(changes.map((c) => [c.pageId, c.ink]));
    const before: { pageId: string; ink?: Stroke[] }[] = [];
    const pages = bookRef.current.pages.map((p) => {
      if (!byId.has(p.id)) return p;
      before.push({ pageId: p.id, ink: p.ink });
      const strokes = byId.get(p.id)!;
      return { ...p, ink: strokes.length ? strokes : undefined };
    });
    if (!before.length) return;
    undoStack.current.push(before);
    if (undoStack.current.length > 100) undoStack.current.shift();
    setUndoLen(undoStack.current.length);
    commit(pages);
  };

  const undoInk = useCallback(() => {
    const last = undoStack.current.pop();
    setUndoLen(undoStack.current.length);
    if (!last) return;
    const byId = new Map(last.map((c) => [c.pageId, c.ink]));
    commit(bookRef.current.pages.map((p) => (byId.has(p.id) ? { ...p, ink: byId.get(p.id) } : p)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) {
        if (e.key === "Escape") t.blur();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && live.current.drawing) {
        e.preventDefault();
        undoInk();
      } else if (e.key === "ArrowRight") go("next");
      else if (e.key === "ArrowLeft") go("prev");
      else if (e.key === "+" || e.key === "=") zoomAt(1.25);
      else if (e.key === "-" || e.key === "_") zoomAt(1 / 1.25);
      else if (e.key === "0") setView(1, { x: 0, y: 0 });
      else if (e.key === "Escape") {
        if (live.current.zoom > 1.001) setView(1, { x: 0, y: 0 });
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, onClose, undoInk, zoomAt, setView]);

  const addPage = async () => {
    if (busy || !await verifyAppend(1)) return;
    const page: Page = { id: uid(), kind: "text", html: "" };
    const pages = [...bookRef.current.pages, page];
    commit(pages);
    setDrawing(false);
    setEditing(true);
    jumpToPage(pages.length - 1);
    // put the caret on the new page as soon as it is on screen
    let tries = 0;
    const focusNew = () => {
      const el = document.querySelector<HTMLElement>(`[data-page-id="${page.id}"][contenteditable="true"]`);
      if (el) el.focus();
      else if (++tries < 40) window.setTimeout(focusNew, 50);
    };
    window.setTimeout(focusNew, 30);
  };

  const removePage = (id: string) => {
    commit(bookRef.current.pages.filter((p) => p.id !== id));
  };

  const uploads = useMemo(() => uploadsOf(book.pages), [book.pages]);
  const removeUpload = (u: Upload) => {
    const gone = new Set(u.ids);
    commit(bookRef.current.pages.filter((p) => !gone.has(p.id)));
    gone.forEach((id) => {
      for (const [k, url] of urls.current) {
        if (k === id || k.startsWith(`${id}:`)) {
          URL.revokeObjectURL(url);
          urls.current.delete(k);
        }
      }
    });
    setConfirmFile(null);
  };

  const upload = async (files: FileList | File[] | null) => {
    if (!files || !files.length) return;
    setError(null);
    const pending: Page[] = [];
    try {
      if (!canAppend(1)) return;
      for (const f of Array.from(files)) {
        setBusy(`Opening ${f.name}…`);
        const source = { id: uid(), name: f.name, at: Date.now() };
        const pages = (await importFile(f, (m) => setBusy(m))).map((p) => ({ ...p, source }));
        if (!canAppend(pending.length + pages.length)) return;
        pending.push(...pages);
      }
      if (!await verifyAppend(pending.length)) return;
      const firstNew = bookRef.current.pages.length;
      commit([...bookRef.current.pages, ...pending]);
      jumpToPage(firstNew);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That file could not be read.");
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  /* ------------------------------------------------------------ pointer gestures */

  const pagePoint = (svg: SVGSVGElement, e: { clientX: number; clientY: number }) => {
    const r = svg.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * PAGE_W, y: ((e.clientY - r.top) / r.height) * PAGE_H };
  };

  const strokesOf = (pageId: string) => bookRef.current.pages.find((p) => p.id === pageId)?.ink ?? [];

  const eraseAt = (g: Extract<Gesture, { kind: "erase" }>, e: { clientX: number; clientY: number }) => {
    const { x, y } = pagePoint(g.svg, e);
    strokesOf(g.pageId).forEach((s, i) => {
      if (g.erased.has(i) || !strokeHit(s, x, y, 9)) return;
      g.erased.add(i);
      g.svg.querySelectorAll<SVGPathElement>(`path[data-i="${i}"]`).forEach((el) => (el.style.display = "none"));
    });
  };

  /** Stops whatever the pointer was doing: a half-drawn line is dropped, a half-turned page falls back. */
  const abandon = () => {
    const g = gesture.current;
    if (g.kind === "draw") g.path.remove();
    if (g.kind === "erase") g.svg.querySelectorAll<SVGPathElement>("path[data-i]").forEach((el) => (el.style.display = ""));
    if (g.kind === "flip") void animateTurn(0, FLIP_MS * 0.6, easeOut).then(() => endTurn(false));
    gesture.current = { kind: "none" };
  };

  const onStagePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
    if (e.pointerType === "pen" && !live.current.stylusSeen) {
      live.current.stylusSeen = true;
      setStylusSeen(true);
    }
    const touches = [...pointers.current.values()].filter((p) => p.type === "touch");
    if (touches.length === 2) {
      // two fingers: pinch to zoom, whatever the first finger had started
      abandon();
      const [a, b] = touches;
      const mid = fromCentre((a.x + b.x) / 2, (a.y + b.y) / 2);
      gesture.current = { kind: "pinch", d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: live.current.zoom, mid0: mid, pan0: live.current.pan };
      gestured.current = true;
      return;
    }
    if (pointers.current.size > 1 || gesture.current.kind !== "none") return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const target = e.target as Element;
    const st = live.current;

    if (st.drawing && !flipRef.current) {
      const svg = target.closest(".bt-paper")?.querySelector<SVGSVGElement>("svg.bt-ink[data-ink]");
      const fingerBlocked = e.pointerType === "touch" && st.stylusSeen && st.stylusOnly;
      if (svg && !fingerBlocked) {
        e.preventDefault();
        capture(e.currentTarget, e.pointerId);
        const pageId = svg.dataset.ink!;
        if (st.ink.tool === "eraser") {
          const g: Extract<Gesture, { kind: "erase" }> = { kind: "erase", id: e.pointerId, svg, pageId, erased: new Set() };
          gesture.current = g;
          eraseAt(g, e);
          return;
        }
        const marker = st.ink.tool === "marker";
        const { x, y } = pagePoint(svg, e);
        const sim = e.pointerType !== "pen";
        const stroke: Stroke = {
          tool: marker ? "marker" : "pen",
          color: marker ? st.ink.markerColor : st.ink.penColor,
          size: marker ? st.ink.markerSize : st.ink.penSize,
          pts: [x, y, sim ? 0.5 : e.pressure || 0.5],
          sim: sim || undefined,
        };
        const path = document.createElementNS(SVG_NS, "path");
        path.setAttribute("fill", stroke.color);
        if (marker) {
          path.setAttribute("opacity", "0.42");
          path.style.mixBlendMode = "multiply";
        }
        path.setAttribute("d", strokePath(stroke, false));
        svg.querySelector(".bt-ink-live")?.appendChild(path);
        gesture.current = { kind: "draw", id: e.pointerId, svg, pageId, stroke, path };
        return;
      }
    }
    if (st.editing && target.closest('[contenteditable="true"]')) return;
    gesture.current = {
      kind: "maybe",
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      t0: performance.now(),
      onBook: !!target.closest(".bt-book"),
      tappable: !target.closest("button, a, input, select, label, [contenteditable='true']"),
    };
  };

  const onStagePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const pt = pointers.current.get(e.pointerId);
    if (!pt) return;
    pt.x = e.clientX;
    pt.y = e.clientY;
    const g = gesture.current;
    const st = live.current;
    if (g.kind === "pinch") {
      const touches = [...pointers.current.values()].filter((p) => p.type === "touch");
      if (touches.length < 2) return;
      const [a, b] = touches;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = fromCentre((a.x + b.x) / 2, (a.y + b.y) / 2);
      const nz = clamp((g.z0 * d) / g.d0, 1, MAX_ZOOM);
      const k = nz / g.z0;
      setView(nz, { x: mid.x - (g.mid0.x - g.pan0.x) * k, y: mid.y - (g.mid0.y - g.pan0.y) * k });
      return;
    }
    if (e.pointerId !== (g as { id?: number }).id) return;
    if (g.kind === "draw") {
      const evs = e.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const ev of evs.length ? evs : [e.nativeEvent]) {
        const p = pagePoint(g.svg, ev);
        g.stroke.pts.push(p.x, p.y, g.stroke.sim ? 0.5 : ev.pressure || 0.5);
      }
      g.path.setAttribute("d", strokePath(g.stroke, false));
      return;
    }
    if (g.kind === "erase") {
      eraseAt(g, e);
      return;
    }
    if (g.kind === "maybe") {
      const dx = e.clientX - g.x0;
      const dy = e.clientY - g.y0;
      if (st.zoom > 1.001) {
        if (Math.hypot(dx, dy) > 6) {
          capture(e.currentTarget, e.pointerId);
          gesture.current = { kind: "pan", id: g.id, x0: g.x0, y0: g.y0, pan0: st.pan };
          gestured.current = true;
        }
        return;
      }
      if (g.onBook && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2 && !flipRef.current) {
        const dir = dx < 0 ? "next" : "prev";
        if (!canTurn(dir)) {
          gesture.current = { kind: "none" };
          return;
        }
        capture(e.currentTarget, e.pointerId);
        window.getSelection()?.removeAllRanges();
        startTurn(dir);
        gesture.current = { kind: "flip", id: g.id, x0: g.x0, dir, lastX: e.clientX, lastT: performance.now(), v: 0 };
        gestured.current = true;
      } else if (Math.abs(dy) > 14) gesture.current = { kind: "none" };
      return;
    }
    if (g.kind === "flip") {
      const dx = e.clientX - g.x0;
      const pagePx = PAGE_W * st.scale * st.zoom;
      const span = pagePx * (st.single ? 1.1 : 1.6);
      const p = clamp((g.dir === "next" ? -dx : dx) / span, 0, 1);
      cancelAnimationFrame(raf.current);
      applyTurn(p);
      const now = performance.now();
      const dt = Math.max(1, now - g.lastT);
      g.v = 0.7 * g.v + 0.3 * ((e.clientX - g.lastX) / dt);
      g.lastX = e.clientX;
      g.lastT = now;
      return;
    }
    if (g.kind === "pan") {
      setView(st.zoom, { x: g.pan0.x + e.clientX - g.x0, y: g.pan0.y + e.clientY - g.y0 });
    }
  };

  const onStagePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const cancelled = e.type === "pointercancel";
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (g.kind === "pinch") {
      if (pointers.current.size === 0) {
        gesture.current = { kind: "none" };
        if (live.current.zoom < 1.05) setView(1, { x: 0, y: 0 });
      }
      return;
    }
    if (e.pointerId !== (g as { id?: number }).id) return;
    gesture.current = { kind: "none" };
    if (g.kind === "draw") {
      if (cancelled) {
        g.path.remove();
        return;
      }
      const path = g.path;
      path.setAttribute("d", strokePath(g.stroke, true));
      setInkOn([{ pageId: g.pageId, ink: [...strokesOf(g.pageId), g.stroke] }]);
      requestAnimationFrame(() => requestAnimationFrame(() => path.remove()));
      return;
    }
    if (g.kind === "erase") {
      if (g.erased.size && !cancelled) {
        const keep = strokesOf(g.pageId).filter((_, i) => !g.erased.has(i));
        setInkOn([{ pageId: g.pageId, ink: keep }]);
      } else g.svg.querySelectorAll<SVGPathElement>("path[data-i]").forEach((el) => (el.style.display = ""));
      return;
    }
    if (g.kind === "flip") {
      const p = turnP.current;
      const flick = g.dir === "next" ? -g.v : g.v;
      const done = !cancelled && (p > 0.33 || (flick > 0.45 && p > 0.05));
      void animateTurn(done ? 1 : 0, FLIP_MS * (done ? 0.85 : 0.6), easeOut).then(() => endTurn(done));
      return;
    }
    if (g.kind === "maybe" && !cancelled && g.onBook && g.tappable && !live.current.drawing) {
      // a double tap (or double click) on the book zooms in there, or back out
      const now = performance.now();
      const near = Math.hypot(e.clientX - lastTap.current.x, e.clientY - lastTap.current.y) < 30;
      if (now - g.t0 < 300 && now - lastTap.current.t < 320 && near) {
        lastTap.current.t = 0;
        if (live.current.zoom > 1.001) setView(1, { x: 0, y: 0 });
        else zoomAt(2.2, fromCentre(e.clientX, e.clientY));
      } else lastTap.current = { t: now, x: e.clientX, y: e.clientY };
    }
  };

  const toggleDrawing = () => {
    setDrawing((d) => !d);
    setEditing(false);
    (document.activeElement as HTMLElement | null)?.blur?.();
  };

  const renderPage = (vp: VPage | null, interactive: boolean, side: "left" | "right"): ReactNode => {
    if (!vp) return <div className={`bt-paper bt-${side}`} />;
    return (
      <div className={`bt-paper bt-${side}`}>
        <PageBody
          vp={vp}
          book={book}
          shelfTitle={shelfTitle}
          editing={editing && interactive}
          urlFor={urlFor}
          onEdit={editText}
          onRemove={removePage}
          onAddPage={addPage}
          onUpload={() => fileRef.current?.click()}
          interactive={interactive}
        />
      </div>
    );
  };

  // Work out what is visible: the static pages underneath and the turning leaf.
  let staticLeft: VPage | null = null;
  let staticRight: VPage | null = null;
  let leafFront: VPage | null = null;
  let leafBack: VPage | null = null;
  if (single) {
    staticRight = at(index);
    if (flip === "next") {
      leafFront = at(index);
      staticRight = at(index + 1);
    } else if (flip === "prev") {
      leafFront = at(index - 1);
    }
  } else {
    const l = index * 2;
    staticLeft = at(l);
    staticRight = at(l + 1);
    if (flip === "next") {
      staticRight = at(l + 3);
      leafFront = at(l + 1);
      leafBack = at(l + 2);
    } else if (flip === "prev") {
      staticLeft = at(l - 2);
      leafFront = at(l);
      leafBack = at(l - 1);
    }
  }

  // the pages on show, for "clear pages"
  const shownPages = (single ? [at(index)] : [at(index * 2), at(index * 2 + 1)]).filter(
    (v): v is Extract<VPage, { kind: "page" }> => v?.kind === "page",
  );
  const shownInk = shownPages.some((v) => v.page.ink?.length);

  const pageLabel = (() => {
    if (single) {
      const vp = at(index);
      return vp?.kind === "page" ? `Page ${vp.number} of ${book.pages.length}` : vp?.kind === "title" ? "Title page" : "End";
    }
    const nums = shownPages.map((v) => v.number);
    if (!nums.length) return index === 0 ? "Title page" : "End of the book";
    return `${nums.length === 2 ? `Pages ${nums[0]}–${nums[1]}` : `Page ${nums[0]}`} of ${book.pages.length}`;
  })();

  const coverStyle = { ["--book-color" as string]: book.color };

  // A click on the room around the book (not a drag that started on a page) puts the book back.
  const isOutside = (t: EventTarget | null) => t instanceof HTMLElement && t.dataset.outside !== undefined;
  const onRootPointerDown = (e: PointerEvent) => {
    downOutside.current = isOutside(e.target);
  };
  const onRootClick = (e: MouseEvent) => {
    if (downOutside.current && isOutside(e.target) && !busy && !flip && zoom <= 1.001) onClose();
    downOutside.current = false;
  };
  const w = single ? PAGE_W : PAGE_W * 2;
  const zoomed = zoom > 1.001;

  return (
    <div
      className={`bt-reader ${editing || drawing ? "has-ribbon" : ""} ${drawing ? "is-drawing" : ""} ${zoomed ? "is-zoomed" : ""}`}
      role="dialog"
      aria-label={`Reading ${book.title}`}
      data-outside=""
      onPointerDownCapture={() => {
        gestured.current = false;
      }}
      onPointerDown={onRootPointerDown}
      onClickCapture={(e) => {
        // a drag (turning a page, moving a zoomed page) ends without a click
        if (gestured.current) {
          gestured.current = false;
          e.stopPropagation();
          e.preventDefault();
        }
      }}
      onClick={onRootClick}
    >
      <header className="bt-reader-head" data-outside="">
        <button className="bt-back" onClick={onClose} title="Or click anywhere outside the book">
          <span aria-hidden>←</span> Back to the shelf
        </button>
        <div className="bt-reader-title">
          <span className="bt-reader-shelf">{shelfTitle}</span>
          <h2>{book.title}</h2>
        </div>
        <div className="bt-reader-meta">
          {radio}
          {studying}
          <button className="bt-linkish bt-reader-search" onClick={onSearch} title="Search your library (Ctrl+K)" aria-label="Search your library">
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden>
              <circle cx="10.5" cy="10.5" r="6.5" />
              <path d="M15.5 15.5 20 20" />
            </svg>
          </button>
          <button
            className={`bt-linkish ${cardsOpen ? "is-on" : ""}`}
            onPointerDown={() => {
              // words selected on a page become the answer of a new card
              const sel = window.getSelection();
              const inBook = sel?.anchorNode && (sel.anchorNode.parentElement?.closest(".bt-book-stage") ?? null);
              selectionRef.current = inBook ? (sel?.toString().trim().slice(0, 2000) ?? "") : "";
            }}
            onClick={() => {
              setCardSeed(selectionRef.current);
              setCardsOpen((o) => !o);
              setFilesOpen(false);
            }}
            aria-expanded={cardsOpen}
            title="Flashcards for this book"
          >
            Cards
            {dueNow > 0 ? (
              <span className="bt-due-dot" aria-label={`, ${dueNow} to practise`}>{dueNow}</span>
            ) : cards.length ? (
              ` (${cards.length})`
            ) : null}
          </button>
          <div className="bt-files-wrap">
            <button
              className={`bt-linkish ${filesOpen ? "is-on" : ""}`}
              onClick={() => {
                setFilesOpen((o) => !o);
                setConfirmFile(null);
              }}
              aria-expanded={filesOpen}
            >
              Files{uploads.length ? ` (${uploads.length})` : ""}
            </button>
            {filesOpen && (
              <div className="bt-files" role="dialog" aria-label="Uploaded files">
                <header>
                  <strong>Uploaded files</strong>
                  <button className="ac-x" onClick={() => setFilesOpen(false)} aria-label="Close">
                    ×
                  </button>
                </header>
                {uploads.length === 0 ? (
                  <p className="bt-files-empty">Nothing uploaded to this book yet. Files you upload are listed here, so you can remove them again.</p>
                ) : (
                  <ul>
                    {uploads.map((u) => (
                      <li key={u.key} className={confirmFile === u.key ? "is-confirm" : ""}>
                        <span className="bt-file-ico" aria-hidden>
                          {fileIcon(u.name)}
                        </span>
                        <button className="bt-file-main" onClick={() => jumpToPage(u.first)} title="Go to its first page">
                          <span className="bt-file-name">{u.name}</span>
                          <span className="bt-file-meta">
                            {u.ids.length} {u.ids.length === 1 ? "page" : "pages"} · p. {u.first + 1}
                            {u.last > u.first ? `–${u.last + 1}` : ""}
                            {u.at ? ` · ${new Date(u.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : ""}
                          </span>
                        </button>
                        {confirmFile === u.key ? (
                          <span className="bt-file-confirm">
                            <button className="ac-btn ac-btn-ghost ac-btn-sm" onClick={() => setConfirmFile(null)}>
                              Keep
                            </button>
                            <button className="ac-btn ac-btn-danger ac-btn-sm" onClick={() => removeUpload(u)}>
                              Delete {u.ids.length} {u.ids.length === 1 ? "page" : "pages"}
                            </button>
                          </span>
                        ) : (
                          <button className="bt-file-del" onClick={() => setConfirmFile(u.key)} aria-label={`Delete ${u.name}`} title="Delete this file">
                            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
                              <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
                            </svg>
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
          <button className="bt-linkish" onClick={onRename}>
            Rename
          </button>
          <button className="bt-linkish bt-danger" onClick={onDelete}>
            Remove book
          </button>
        </div>
      </header>

      {cardsOpen && (
        <CardsPanel
          key={cardSeed}
          bookTitle={book.title}
          cards={cards}
          seed={cardSeed}
          onChange={commitCards}
          onPractise={(all) => setPractising(all ? cards : cards.filter((c) => isDue(c)))}
          onClose={() => setCardsOpen(false)}
        />
      )}
      {practising && (
        <Practise
          items={practising.map((card) => ({ card, bookId: book.id, bookTitle: book.title }))}
          title={book.title}
          onRate={(_, card) => commitCards((bookRef.current.cards ?? []).map((c) => (c.id === card.id ? card : c)))}
          onClose={() => setPractising(null)}
        />
      )}

      {editing && <Ribbon />}
      {drawing && (
        <InkBar
          ink={ink}
          onChange={setInk}
          canUndo={undoLen > 0}
          onUndo={undoInk}
          canClear={shownInk}
          onClearPage={() => setInkOn(shownPages.map((v) => ({ pageId: v.page.id, ink: [] })))}
          stylusOnly={stylusOnly}
          onStylusOnly={setStylusOnly}
          stylusSeen={stylusSeen}
        />
      )}

      <div
        ref={stageRef}
        className={`bt-book-stage ${dragOver ? "is-drop" : ""}`}
        data-outside=""
        style={{ touchAction: editing ? "pan-x pan-y" : "none" }}
        onPointerDown={onStagePointerDown}
        onPointerMove={onStagePointerMove}
        onPointerUp={onStagePointerUp}
        onPointerCancel={onStagePointerUp}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          void upload(e.dataTransfer.files);
        }}
      >
        <div
          className="bt-book-scale"
          style={{ transform: `translate(-50%, -50%) translate(${pan.x}px, ${pan.y}px) scale(${scale * zoom})` }}
          data-outside=""
        >
          <div className={`bt-book ${single ? "is-single" : ""}`} style={{ ...coverStyle, width: w + 40, height: PAGE_H + 40 }}>
            <div className="bt-cover" />
            <div className="bt-pages" style={{ width: w, height: PAGE_H }}>
              {!single && renderPage(staticLeft, !flip, "left")}
              {renderPage(staticRight, !flip, "right")}
              {!single && <div className="bt-gutter" />}
              {!single && (
                <div className="bt-cast-clip bt-cast-clip-l" aria-hidden>
                  <div ref={castLRef} className="bt-cast bt-cast-l" />
                </div>
              )}
              <div className={`bt-cast-clip bt-cast-clip-r ${single ? "is-single" : ""}`} aria-hidden>
                <div ref={castRRef} className="bt-cast bt-cast-r" />
              </div>
              {flip && (
                <div ref={leafRef} className={`bt-leaf bt-leaf-${flip} ${single ? "is-single" : ""}`}>
                  <div className="bt-face bt-front">
                    {renderPage(leafFront, false, flip === "next" ? "right" : single ? "right" : "left")}
                    <div ref={shadeRef} className={`bt-leaf-shade is-${flip === "next" || single ? "from-left" : "from-right"}`} />
                  </div>
                  {!single && (
                    <div className="bt-face bt-verso">
                      {renderPage(leafBack, false, flip === "next" ? "left" : "right")}
                      <div ref={versoShadeRef} className={`bt-leaf-shade is-${flip === "next" ? "from-right" : "from-left"}`} />
                    </div>
                  )}
                </div>
              )}
              {index > 0 && !flip && !drawing && (
                <button className="bt-corner bt-corner-left" aria-label="Previous page" onClick={() => go("prev")} />
              )}
              {index < count - 1 && !flip && !drawing && (
                <button className="bt-corner bt-corner-right" aria-label="Next page" onClick={() => go("next")} />
              )}
              {busy && (
                <div className="bt-binding">
                  <div className="bt-quill" aria-hidden />
                  <p>{busy}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <footer className="bt-reader-bar" data-outside="">
        <div className="bt-pager" data-outside="">
          <button className="bt-turn" onClick={() => go("prev")} disabled={index === 0 || !!flip} aria-label="Previous page">
            ‹
          </button>
          <div className="bt-page-where">
            <span className="bt-page-label">{pageLabel}</span>
            {count > 2 && (
              <input
                className="bt-scrub"
                type="range"
                min={0}
                max={count - 1}
                value={scrub ?? index}
                aria-label="Leaf through the book"
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setScrub(v);
                  void riffle(v);
                }}
                style={{ ["--fill" as string]: `${((scrub ?? index) / Math.max(1, count - 1)) * 100}%` }}
              />
            )}
          </div>
          <button className="bt-turn" onClick={() => go("next")} disabled={index >= count - 1 || !!flip} aria-label="Next page">
            ›
          </button>
        </div>
        <div className="bt-zoom" role="group" aria-label="Zoom" data-outside="">
          <button className="bt-turn bt-zoom-btn" onClick={() => zoomAt(1 / 1.25)} disabled={!zoomed} aria-label="Zoom out" title="Zoom out (−)">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <path d="M6 12h12" />
            </svg>
          </button>
          <button className="bt-zoom-val" onClick={() => setView(1, { x: 0, y: 0 })} title="Fit the book (0)" disabled={!zoomed}>
            {Math.round(zoom * 100)}%
          </button>
          <button className="bt-turn bt-zoom-btn" onClick={() => zoomAt(1.25)} disabled={zoom >= MAX_ZOOM} aria-label="Zoom in" title="Zoom in (+)">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <path d="M6 12h12M12 6v12" />
            </svg>
          </button>
        </div>
        <div className="bt-tools" data-outside="">
          <button
            className={`bt-pen ${editing ? "is-on" : ""}`}
            onClick={() => {
              setDrawing(false);
              setEditing((e) => !e);
            }}
          >
            <Icon name="quill" size={22} /> {editing ? "Done writing" : "Write"}
          </button>
          <button className={`bt-pen bt-draw ${drawing ? "is-on" : ""}`} onClick={toggleDrawing} title="Draw and highlight with a mouse, finger or stylus">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M4 20l4-1 11-11-3-3L5 16l-1 4z" />
              <path d="M14 7l3 3" />
              <path d="M13 21c2-1.5 4-1.5 7 0" opacity=".6" />
            </svg>
            {drawing ? "Done drawing" : "Draw"}
          </button>
          <button className="bt-blank-page" onClick={addPage} disabled={!!busy}>
            <span aria-hidden>＋</span> New page
          </button>
          <button className="bt-upload" onClick={() => fileRef.current?.click()} disabled={!!busy}>
            <Icon name="upload" size={22} /> Upload material
          </button>
          <input
            ref={fileRef}
            type="file"
            accept={ACCEPT}
            multiple
            hidden
            onChange={(e) => void upload(e.target.files)}
          />
        </div>
      </footer>
      {limitMessage && (
        <div className="bt-toast bt-limit" role="alert">
          <span>{limitMessage}</span>
          <div>
            <button className="ac-btn ac-btn-primary ac-btn-sm" onClick={() => { setLimitMessage(""); onPlan(); }}>View Pro</button>
            <button className="ac-btn ac-btn-ghost ac-btn-sm" onClick={() => setLimitMessage("")}>Dismiss</button>
          </div>
        </div>
      )}
      {error && (
        <div className="bt-toast" role="alert" onClick={() => setError(null)}>
          {error}
        </div>
      )}
    </div>
  );
}

function PageBody(props: {
  vp: VPage;
  book: Book;
  shelfTitle: string;
  editing: boolean;
  interactive: boolean;
  urlFor: (key: string, blob?: Blob) => string;
  onEdit: (id: string, html: string, now?: boolean) => void;
  onRemove: (id: string) => void;
  onAddPage: () => void;
  onUpload: () => void;
}) {
  const { vp, book, shelfTitle, editing, interactive, urlFor, onEdit, onRemove, onAddPage, onUpload } = props;

  if (vp.kind === "title") {
    return (
      <div className="bt-titlepage">
        <span className="bt-ex-libris">Ex libris · {shelfTitle}</span>
        <div className="bt-fleuron" aria-hidden>❦</div>
        <h1>{book.title}</h1>
        <div className="bt-rule" aria-hidden />
        <p className="bt-title-sub">
          {book.pages.length === 0
            ? "An empty book, waiting for its first page."
            : `${book.pages.length} ${book.pages.length === 1 ? "page" : "pages"} of study material`}
        </p>
        <p className="bt-title-date">Bound {new Date(book.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}</p>
      </div>
    );
  }
  if (vp.kind === "blank") return <div className="bt-blankpage" />;
  if (vp.kind === "end") {
    return (
      <div className="bt-endpage">
        <div className="bt-fleuron" aria-hidden>❧</div>
        <h3>{book.pages.length ? "The end, for now" : "This book is empty"}</h3>
        <p>Write a page in your own words, or upload a presentation, worksheet or textbook and it will be bound in here.</p>
        {interactive && (
          <div className="bt-end-actions">
            <button className="bt-end-write" onClick={onAddPage}>
              Write a page
            </button>
            <button className="bt-end-upload" onClick={onUpload}>
              Upload material
            </button>
          </div>
        )}
        <p className="bt-end-hint">PDF · PowerPoint (.pptx) · Word (.docx) · images · text</p>
      </div>
    );
  }

  const p = vp.page;
  const remove =
    editing && interactive ? (
      <button className="bt-remove-page" onClick={() => onRemove(p.id)} title="Remove this page">
        Remove page
      </button>
    ) : null;

  let body: ReactNode;
  if (p.kind === "text") {
    body = (
      <EditableText key={p.id} id={p.id} html={p.html} editing={editing && interactive} onEdit={onEdit} />
    );
  } else if (p.kind === "image") {
    body = (
      <figure className="bt-image-page">
        <img src={urlFor(p.id, p.blob)} alt={p.caption ?? `Page ${vp.number}`} draggable={false} />
        {p.caption && <figcaption>{p.caption}</figcaption>}
      </figure>
    );
  } else if (p.kind === "handout") {
    body = (
      <div className={`bt-handout n-${p.items.length}`}>
        {p.items.map((it, i) => (
          <figure key={i} className="bt-handout-item">
            <div className="bt-handout-frame">
              <img src={urlFor(`${p.id}:${i}`, it.blob)} alt={it.label ?? ""} draggable={false} />
            </div>
            {it.label && <figcaption>{it.label}</figcaption>}
            {it.notes && <p className="bt-handout-notes">{it.notes}</p>}
          </figure>
        ))}
      </div>
    );
  } else {
    body = (
      <div className="bt-slide-page">
        {p.number && <span className="bt-slide-no">Slide {p.number}</span>}
        {p.title && <h2>{p.title}</h2>}
        {p.bullets.length > 0 && (
          <ul>
            {p.bullets.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
        )}
        {p.blob && <img src={urlFor(p.id, p.blob)} alt="" draggable={false} />}
      </div>
    );
  }
  return (
    <>
      {remove}
      {body}
      <span className="bt-folio">{vp.number}</span>
      <InkLayer pageId={interactive ? p.id : undefined} strokes={p.ink} />
    </>
  );
}

function EditableText({
  id,
  html,
  editing,
  onEdit,
}: {
  id: string;
  html: string;
  editing: boolean;
  onEdit: (id: string, html: string, now?: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.innerHTML = html;
    // only on mount: afterwards the DOM is the source of truth while typing
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      ref={ref}
      data-page-id={id}
      className={`bt-page-content ${editing ? "is-editing" : ""} ${!html && !editing ? "is-empty" : ""}`}
      contentEditable={editing}
      suppressContentEditableWarning
      data-placeholder="Start writing…"
      onInput={(e) => onEdit(id, sanitizeHtml((e.currentTarget as HTMLDivElement).innerHTML, true))}
      onBlur={(e) => onEdit(id, sanitizeHtml((e.currentTarget as HTMLDivElement).innerHTML, true), true)}
      onPaste={(e) => {
        e.preventDefault();
        // keep the formatting of text copied from Word or the web, without anything that could run
        const html = e.clipboardData.getData("text/html");
        if (html) document.execCommand("insertHTML", false, sanitizeHtml(html.replace(/<!--[\s\S]*?-->/g, ""), true));
        else document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
      }}
    />
  );
}

function fileIcon(name: string) {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf") return "PDF";
  if (ext === "pptx" || ext === "ppt") return "PPT";
  if (ext === "docx" || ext === "doc") return "DOC";
  if (["png", "jpg", "jpeg", "gif", "webp", "heic"].includes(ext)) return "IMG";
  if (["txt", "md"].includes(ext)) return "TXT";
  return "FILE";
}
