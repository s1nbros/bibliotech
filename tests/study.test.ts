import assert from "node:assert/strict";
import test from "node:test";
import { isDue, newCard, rate, stage } from "../src/library/cards";
import { fold, search, snippet } from "../src/library/search";
import type { Book, Shelf } from "../src/library/types";

const day = "2026-12-30";

test("a new card is due at once and moves up when known", () => {
  const c = newCard("Capital of France?", "Paris");
  assert.equal(isDue(c, day), true);
  assert.equal(stage(c), "New");
  const once = rate(c, "good", day);
  assert.equal(once.box, 1);
  assert.equal(once.due, "2026-12-31", "a known card comes back tomorrow");
  assert.equal(isDue(once, day), false);
  assert.equal(isDue(once, "2026-12-31"), true);
  const twice = rate(once, "good", "2026-12-31");
  assert.equal(twice.box, 2);
  assert.equal(twice.due, "2027-01-03", "then in 3 days");
});

test("forgetting a card sends it back to the start", () => {
  let c = newCard("Q", "A");
  for (let i = 0; i < 4; i++) c = rate(c, "good", day);
  assert.equal(stage(c), "Known");
  c = rate(c, "again", day);
  assert.equal(c.box, 0);
  assert.equal(c.due, day);
  assert.equal(rate(c, "hard", day).due, "2026-12-31");
});

const shelves: Shelf[] = [
  { id: "s1", title: "Physics", order: 0, slotCount: 8 },
  { id: "s2", title: "", order: 1, slotCount: 8 },
];
const book = (id: string, shelfId: string, title: string, extra: Partial<Book> = {}): Book => ({
  id, title, color: "#335544", createdAt: 0, updatedAt: 0, shelfId, slot: 0, pages: [], ...extra,
});
const books: Book[] = [
  book("b1", "s1", "Optics", {
    pages: [
      { kind: "text", id: "p1", html: "<p>Light travels in <b>straight</b> lines.</p>" },
      { kind: "text", id: "p2", html: "<p>Réfraction bends light.</p>" },
    ],
    cards: [{ id: "c1", front: "Speed of light?", back: "300,000 km/s", box: 0, due: "", createdAt: 0 }],
  }),
  book("b2", "s2", "Hidden optics", { pages: [{ kind: "text", id: "p3", html: "<p>straight lines</p>" }] }),
];

test("search finds pages, cards, books and bookcases", () => {
  const pages = search("straight lines", shelves, books).filter((h) => h.kind === "page");
  assert.equal(pages.length, 1, "books on an unnamed bookcase are left out");
  assert.equal(pages[0].kind === "page" && pages[0].page, 0);
  const accent = search("refraction", shelves, books);
  assert.equal(accent.some((h) => h.kind === "page" && h.page === 1), true, "accents do not matter");
  assert.equal(search("speed", shelves, books)[0].kind, "card");
  assert.equal(search("optics", shelves, books)[0].kind, "book");
  assert.equal(search("physics", shelves, books)[0].kind, "shelf");
  assert.deepEqual(search("   ", shelves, books), []);
});

test("snippets mark every match", () => {
  const s = snippet("Light travels in straight lines.", [fold("straight"), fold("lines")]);
  assert.deepEqual(s.filter(([, m]) => m).map(([t]) => t), ["straight", "lines"]);
});

test("flashcards travel with a shared book", async () => {
  const { packCopy, selectCopy, unpackCopy } = await import("../src/library/copies");
  const src: Book = {
    ...books[0],
    pages: [], // written pages need a browser to clean, so only cards here
    cards: [{ id: "c1", front: "Speed of light?", back: "300,000 km/s", box: 4, due: "2027-02-01", createdAt: 0 }],
  };
  const copy = selectCopy(shelves, [src], "book", "b1");
  const back = await unpackCopy(await packCopy(copy, "book"), "book");
  const cards = back[0].books[0].cards ?? [];
  assert.equal(cards.length, 1);
  assert.equal(cards[0].front, "Speed of light?");
  assert.equal(cards[0].box, 0, "the friend starts learning from the beginning");
  assert.equal(cards[0].due, "");
});
