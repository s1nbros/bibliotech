import type { Book, Page, Shelf } from "./types";

/**
 * Searching the whole library: bookcase names, book titles, the words on every
 * page (written pages, and the text read from uploaded PDFs and slides) and
 * flashcards. Everything stays in the browser; nothing is sent anywhere.
 */

export type Hit =
  | { kind: "shelf"; id: string; shelfId: string; title: string; sub: string }
  | { kind: "book"; id: string; book: Book; shelfTitle: string; sub: string }
  | { kind: "page"; id: string; book: Book; shelfTitle: string; page: number; snippet: Snip }
  | { kind: "card"; id: string; book: Book; shelfTitle: string; front: string; back: string };

/** A short piece of text with the matching words marked: [text, isMatch] pairs. */
export type Snip = [string, boolean][];

const textCache = new WeakMap<Page, string>();
let scratch: HTMLDivElement | null = null;

/** Without a browser (tests): strip tags and the common entities. */
function roughText(html: string) {
  return html
    .replace(/<(\/p|\/h\d|\/li|br|\/div|\/td|\/tr)[^>]*>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

function htmlToText(html: string) {
  if (!html) return "";
  if (typeof document === "undefined") return roughText(html);
  scratch ??= document.createElement("div");
  // block ends become spaces so words from separate paragraphs don't run together
  scratch.innerHTML = html.replace(/<(\/p|\/h\d|\/li|br|\/div|\/td|\/tr)[^>]*>/gi, " $&");
  const t = scratch.textContent ?? "";
  scratch.innerHTML = "";
  return t;
}

/** All the words on a page that search can see. */
export function pageText(p: Page): string {
  const hit = textCache.get(p);
  if (hit !== undefined) return hit;
  let t = "";
  if (p.kind === "text") t = htmlToText(p.html);
  else if (p.kind === "image") t = [p.caption, p.text].filter(Boolean).join(" ");
  else if (p.kind === "slide") t = [p.title, ...p.bullets, p.text].filter(Boolean).join(" ");
  else t = [...p.items.flatMap((it) => [it.label, it.notes]), p.text].filter(Boolean).join(" ");
  t = t.replace(/\s+/g, " ").trim();
  textCache.set(p, t);
  return t;
}

/** Lower case, accents off, so "café" finds "cafe" and the other way round. */
export function fold(s: string) {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export function terms(query: string) {
  return fold(query).split(/\s+/).filter(Boolean).slice(0, 8);
}

function allIn(hay: string, words: string[]) {
  return words.every((w) => hay.includes(w));
}

/**
 * A window of text round the first match, with every match marked. Folding
 * keeps the length of plain text the same, so positions carry over; where it
 * would not (unusual letters), the text is shown without marks.
 */
export function snippet(text: string, words: string[], room = 150): Snip {
  const folded = fold(text);
  if (folded.length !== text.length) return [[text.slice(0, room) + (text.length > room ? "…" : ""), false]];
  const first = Math.min(...words.map((w) => folded.indexOf(w)).filter((i) => i >= 0));
  let start = Number.isFinite(first) ? Math.max(0, first - Math.floor(room / 3)) : 0;
  if (start > 0) {
    const space = text.indexOf(" ", start);
    if (space !== -1 && space < first) start = space + 1;
  }
  const end = Math.min(text.length, start + room);
  const part = text.slice(start, end);
  const fpart = folded.slice(start, end);
  const marks = new Array(part.length).fill(false);
  for (const w of words) {
    let i = fpart.indexOf(w);
    while (i !== -1) {
      for (let k = i; k < i + w.length; k++) marks[k] = true;
      i = fpart.indexOf(w, i + w.length);
    }
  }
  const out: Snip = [];
  if (start > 0) out.push(["…", false]);
  let run = "";
  let mark = marks[0] ?? false;
  for (let k = 0; k < part.length; k++) {
    if (marks[k] !== mark) {
      if (run) out.push([run, mark]);
      run = "";
      mark = marks[k];
    }
    run += part[k];
  }
  if (run) out.push([run, mark]);
  if (end < text.length) out.push(["…", false]);
  return out;
}

const MAX_PAGE_HITS = 40;

export function search(query: string, shelves: Shelf[], books: Book[]): Hit[] {
  const words = terms(query);
  if (!words.length) return [];
  const shelfTitle = new Map(shelves.map((s) => [s.id, s.title]));
  const named = books.filter((b) => shelfTitle.get(b.shelfId));
  const out: Hit[] = [];

  for (const s of shelves) {
    if (s.title && allIn(fold(s.title), words)) {
      const n = books.filter((b) => b.shelfId === s.id).length;
      out.push({ kind: "shelf", id: `s:${s.id}`, shelfId: s.id, title: s.title, sub: `Bookcase · ${n} ${n === 1 ? "book" : "books"}` });
    }
  }
  for (const b of named) {
    const st = shelfTitle.get(b.shelfId)!;
    // a book counts when its title holds one of the words and its title and bookcase hold them all
    const title = fold(b.title);
    if (words.some((w) => title.includes(w)) && allIn(fold(`${b.title} ${st}`), words)) {
      out.push({ kind: "book", id: `b:${b.id}`, book: b, shelfTitle: st, sub: `${st} · ${b.pages.length} ${b.pages.length === 1 ? "page" : "pages"}` });
    }
  }
  for (const b of named) {
    const st = shelfTitle.get(b.shelfId)!;
    for (const c of b.cards ?? []) {
      if (allIn(fold(`${c.front} ${c.back}`), words)) out.push({ kind: "card", id: `c:${c.id}`, book: b, shelfTitle: st, front: c.front, back: c.back });
    }
  }
  let pageHits = 0;
  outer: for (const b of named) {
    const st = shelfTitle.get(b.shelfId)!;
    for (let i = 0; i < b.pages.length; i++) {
      const text = pageText(b.pages[i]);
      if (!text || !allIn(fold(text), words)) continue;
      out.push({ kind: "page", id: `p:${b.pages[i].id}`, book: b, shelfTitle: st, page: i, snippet: snippet(text, words) });
      if (++pageHits >= MAX_PAGE_HITS) break outer;
    }
  }
  return out;
}
