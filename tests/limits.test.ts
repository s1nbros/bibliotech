import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import test from "node:test";
import { addCopy, deleteBook, insertBook, insertShelf, loadBooks, loadShelves, saveBook } from "../src/library/db";
import { FREE, limitsFor, pageLimit } from "../src/library/limits";
import type { Book } from "../src/library/types";

const pro = limitsFor(true, false);
const shelf = (i: number) => ({ id: "s" + i, title: "Test", order: i, slotCount: 8 });
function book(i: number, pages = 0): Book {
  return { id: "b" + i, title: "Test", color: "#cc9911", createdAt: 0, updatedAt: 0, shelfId: "s0", slot: i,
    pages: Array.from({ length: pages }, (_, n) => ({ kind: "text", id: String(n), html: "Text" })) };
}

test("Free accepts the fifteenth page and blocks oversized batches, including after a downgrade", () => {
  assert.equal(pageLimit(14, 1, FREE), null);
  assert.match(pageLimit(15, 1, FREE)!, /full/);
  assert.match(pageLimit(9, 7, FREE)!, /room for 6/);
  assert.match(pageLimit(30, 1, FREE)!, /full/);
  assert.equal(pageLimit(30, 0, FREE), null);
  assert.equal(pageLimit(30, 1000, pro), null);
});

test("The XP expansion applies only to Pro", () => {
  assert.deepEqual(limitsFor(false, true), { shelves: 4, books: 3, pages: 15 });
  assert.equal(pro.shelves, 16);
  assert.equal(pro.books, 39);
  assert.equal(limitsFor(true, true).shelves, 20);
});

test("Creation, imports and concurrent tabs respect capacity without deleting content", async () => {
  const attempts = await Promise.allSettled([0,1,2,3,4].map(i => insertShelf(shelf(i), FREE)));
  assert.equal(attempts.filter(a => a.status === "fulfilled").length, 4);
  assert.equal((await loadShelves()).length, 4);
  await insertBook(book(0), FREE);
  await insertBook(book(1), FREE);
  const one = [{ ...shelf(0), books: [book(5, 15)] }];
  const imports = await Promise.allSettled([addCopy(one, FREE, "s0"), insertBook(book(7), FREE)]);
  assert.equal(imports.filter(a => a.status === "fulfilled").length, 1);
  await assert.rejects(insertBook(book(4), FREE), /full/);
  await assert.rejects(addCopy(one, FREE, "s0"), /full/);
  await assert.rejects(addCopy(one, FREE), /spaces/);
  await assert.rejects(addCopy([{ ...shelf(0), books: [book(5,16)] }], FREE, "s1"), /15 pages/);
  await assert.rejects(addCopy([{ ...shelf(5), books: [0,1,2,3].map(i => book(i)) }], FREE), /3 books/);
  assert.equal((await loadBooks()).length, 3);
  await insertShelf(shelf(5), pro);
  await insertBook(book(4, 20), pro);
  await saveBook({ ...book(4,20), title: "Edited" }, FREE);
  await assert.rejects(saveBook(book(4,21), FREE), /page limit/);
  await assert.rejects(insertBook({ ...book(6,16), shelfId: "s1" }, FREE), /15 pages/);
  await assert.rejects(insertBook(book(5), FREE), /full/);
  assert.equal((await loadBooks()).find(b => b.title === "Edited")?.pages.length, 20);
  assert.equal((await loadShelves()).length, 5);
  await deleteBook("b4");
  await assert.rejects(saveBook(book(4, 12), FREE), /removed/);
});
