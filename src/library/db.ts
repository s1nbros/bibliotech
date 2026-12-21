import type { Copy } from "./copies";
import type { Book, Shelf } from "./types";
import { copyLimit, pageLimit, type Limits } from "./limits";
import { LEGACY_SHELF_IDS, MAX_BOOKS_PER_SHELF } from "./topics";

/**
 * The local library is stored in this browser with IndexedDB:
 * shelves (bookcase names + how many slots they show) and books
 * (title, colour and every page, images kept as Blobs).
 */
const DB_NAME = "bibliotech";
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("shelves")) {
        db.createObjectStore("shelves", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("books")) {
        const books = db.createObjectStore("books", { keyPath: "id" });
        books.createIndex("shelfId", "shelfId", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function done<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name: "shelves" | "books", mode: IDBTransactionMode) {
  const db = await open();
  return db.transaction(name, mode).objectStore(name);
}

/**
 * The room starts empty: visitors add and name their own bookcases. Bookcases
 * left over from earlier versions that were never used (the eight pre-named
 * ones, or the unnamed starter ones) are cleared away; any bookcase that holds
 * a book is kept as it is.
 */
export async function loadShelves(): Promise<Shelf[]> {
  const s = await store("shelves", "readonly");
  const existing = (await done(s.getAll())) as Shelf[];
  if (!existing.length) return [];
  const used = new Set((await loadBooks()).map((b) => b.shelfId));
  const stale = existing.filter((x) => !used.has(x.id) && (LEGACY_SHELF_IDS.includes(x.id) || !x.title.trim()));
  if (stale.length) {
    const w = await store("shelves", "readwrite");
    for (const old of stale) w.delete(old.id);
    await new Promise<void>((resolve, reject) => {
      w.transaction.oncomplete = () => resolve();
      w.transaction.onerror = () => reject(w.transaction.error);
    });
  }
  return existing.filter((x) => !stale.includes(x)).sort((a, b) => a.order - b.order);
}

export async function saveShelf(shelf: Shelf) {
  const s = await store("shelves", "readwrite");
  if (!await done(s.getKey(shelf.id))) throw new Error("This shelf was removed. Refresh your library.");
  await done(s.put(shelf));
}

export async function loadBooks(): Promise<Book[]> {
  const s = await store("books", "readonly");
  return (await done(s.getAll())) as Book[];
}

export async function saveBook(book: Book, limits: Limits) {
  const s = await store("books", "readwrite");
  // An old tab cannot recreate a deleted book or grow an oversized one.
  // Only load the full stored book when comparing grandfathered page counts.
  if (book.pages.length > limits.pages) {
    const previous = await done(s.get(book.id)) as Book | undefined;
    if (!previous || previous.pages.length < book.pages.length) throw new Error("This book exceeds your page limit.");
  } else if (!await done(s.getKey(book.id))) {
    throw new Error("This book was removed. Refresh your library.");
  }
  await done(s.put(book));
}

export async function deleteBook(id: string) {
  const s = await store("books", "readwrite");
  await done(s.delete(id));
}

/** Removes a bookcase and every book on it, in one go. */
export async function deleteShelf(id: string) {
  const db = await open();
  const tx = db.transaction(["shelves", "books"], "readwrite");
  tx.objectStore("shelves").delete(id);
  const books = tx.objectStore("books");
  const keys = await done(books.index("shelfId").getAllKeys(id));
  for (const k of keys) books.delete(k);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

/** Recheck capacity and allocate slots under the same lock as the writes. */
export async function addCopy(copy: Copy, limits: Limits, destination?: string) {
  const problem = copyLimit(copy, limits);
  if (problem) throw new Error(problem);
  const maxCases = limits.shelves;
  const db = await open();
  const tx = db.transaction(["shelves", "books"], "readwrite");
  const shelves = tx.objectStore("shelves");
  const books = tx.objectStore("books");
  const [existing, used] = await Promise.all([
    done(shelves.getAll()) as Promise<Shelf[]>,
    destination ? done(books.index("shelfId").getAll(destination)) as Promise<Book[]> : [],
  ]);
  let order = Math.max(-1, ...existing.map(s => s.order));
  const target = existing.find(s => s.id === destination);
  let slot = 0;
  if (destination) {
    if (!target || copy.length !== 1 || copy[0].books.length !== 1) throw new Error("Choose a shelf for this book.");
    while (used.some(b => b.slot === slot)) slot++;
    if (used.length >= limits.books || slot >= MAX_BOOKS_PER_SHELF) throw new Error("That shelf is full. Choose another shelf.");
  } else if (existing.length + copy.length > maxCases) {
    throw new Error(`This copy needs ${copy.length} free bookcase spaces. You have ${Math.max(0, maxCases - existing.length)}.`);
  }
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(new Error("Couldn’t save this copy. Check your browser’s free space."));
    try {
      for (const s of copy) {
        const shelf = target ?? { id: uid(), title: s.title, order: ++order, slotCount: s.slotCount };
        if (target) shelves.put({ ...target, slotCount: Math.max(target.slotCount, slot + 1) });
        else shelves.add(shelf);
        for (const b of s.books) {
          books.add({ ...b, id: uid(), shelfId: shelf.id, slot: target ? slot : b.slot, createdAt: Date.now(), updatedAt: Date.now() });
        }
      }
    } catch { tx.abort(); }
  });
}

/** Serialize creations from different tabs. Editing an existing book remains
 * possible after a downgrade, even if it is now over the limit. */
export async function insertShelf(shelf: Shelf, limits: Limits) {
  const shelves = await store("shelves", "readwrite");
  if (await done(shelves.count()) >= limits.shelves) throw new Error("Your shelf limit has been reached.");
  await done(shelves.add(shelf));
}

export async function insertBook(book: Book, limits: Limits) {
  const problem = pageLimit(0, book.pages.length, limits);
  if (problem) throw new Error(problem);
  const db = await open();
  const tx = db.transaction(["shelves", "books"], "readwrite");
  const books = tx.objectStore("books");
  const [shelf, used] = await Promise.all([
    done(tx.objectStore("shelves").get(book.shelfId)),
    done(books.index("shelfId").getAll(book.shelfId)) as Promise<Book[]>,
  ]);
  if (!shelf || used.length >= limits.books || used.some(b => b.slot === book.slot)) {
    throw new Error("This shelf has changed or is full. Refresh your library.");
  }
  await done(books.add(book));
}
