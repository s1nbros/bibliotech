import { MAX_BOOKS_PER_SHELF, MAX_CASES } from "./topics";
import type { Copy } from "./copies";

export type Limits = { shelves: number; books: number; pages: number };
export const FREE: Limits = { shelves: 4, books: 3, pages: 15 };
export function limitsFor(pro: boolean, extraCases: boolean): Limits {
  return pro ? { shelves: MAX_CASES + (extraCases ? 4 : 0), books: MAX_BOOKS_PER_SHELF, pages: Infinity } : FREE;
}

export function pageLimit(current: number, added: number, limits: Limits) {
  if (added <= 0 || current + added <= limits.pages) return null;
  const left = Math.max(0, limits.pages - current);
  return `Free books hold ${limits.pages} pages. ${left ? `You have room for ${left} more.` : "This book is full."} See Pro in your profile for unlimited pages.`;
}

export function copyLimit(copy: Copy, limits: Limits) {
  for (const shelf of copy) {
    if (shelf.books.length > limits.books) return `“${shelf.title}” exceeds the Free limit of ${limits.books} books per shelf.`;
    for (const book of shelf.books) {
      if (book.pages.length > limits.pages) return `“${book.title}” exceeds the Free limit of ${limits.pages} pages per book.`;
    }
  }
  return null;
}
