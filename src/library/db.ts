import type { Book, Shelf } from "./types";
import { LEGACY_SHELF_IDS, SLOTS_PER_CASE, STARTER_CASES } from "./topics";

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

function starterShelves(): Shelf[] {
  return Array.from({ length: STARTER_CASES }, (_, order) => ({
    id: uid(),
    title: "",
    slotCount: SLOTS_PER_CASE,
    order,
  }));
}

/**
 * First visit: three unnamed bookcases. Visitors of the old version who never
 * wrote a book still have the eight pre-named cases; those move to the new
 * starter room too. Anyone with books keeps their shelves as they are.
 */
export async function loadShelves(): Promise<Shelf[]> {
  const s = await store("shelves", "readonly");
  const existing = (await done(s.getAll())) as Shelf[];
  let fresh = existing.length === 0;
  if (!fresh && existing.every((x) => LEGACY_SHELF_IDS.includes(x.id))) {
    const books = await loadBooks();
    fresh = books.length === 0;
  }
  if (fresh) {
    const w = await store("shelves", "readwrite");
    for (const old of existing) w.delete(old.id);
    const shelves = starterShelves();
    for (const shelf of shelves) w.put(shelf);
    await new Promise<void>((resolve, reject) => {
      w.transaction.oncomplete = () => resolve();
      w.transaction.onerror = () => reject(w.transaction.error);
    });
    return shelves;
  }
  return existing.sort((a, b) => a.order - b.order);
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

export const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
