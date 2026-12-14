import type { Book, Shelf } from "./types";
import { LEGACY_SHELF_IDS } from "./topics";

/**
 * Everything is stored privately in this browser with IndexedDB:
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
  await done(s.put(shelf));
}

export async function loadBooks(): Promise<Book[]> {
  const s = await store("books", "readonly");
  return (await done(s.getAll())) as Book[];
}

export async function saveBook(book: Book) {
  const s = await store("books", "readwrite");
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
