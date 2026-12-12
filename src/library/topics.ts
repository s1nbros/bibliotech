import type { Shelf } from "./types";

/** The eight bookcases the library opens with. Users can rename any of them. */
export const DEFAULT_SHELVES: Shelf[] = [
  { id: "physics", title: "Physics", slotCount: 8, order: 0 },
  { id: "mathematics", title: "Mathematics", slotCount: 8, order: 1 },
  { id: "chemistry", title: "Chemistry", slotCount: 8, order: 2 },
  { id: "biology", title: "Biology", slotCount: 8, order: 3 },
  { id: "history", title: "History", slotCount: 8, order: 4 },
  { id: "literature", title: "Literature", slotCount: 8, order: 5 },
  { id: "geography", title: "Geography", slotCount: 8, order: 6 },
  { id: "computer-science", title: "Computer Science", slotCount: 8, order: 7 },
];

/** Cover colours for the first eight books on every shelf, then repeating. */
export const BOOK_COLORS = [
  "#b03a2e", // red
  "#2f7a4f", // green
  "#2b5f8f", // blue
  "#c8641f", // orange
  "#6b3f86", // plum
  "#1f7a78", // teal
  "#b8861b", // mustard
  "#8a2f24", // brick
]

export const colorForSlot = (slot: number) => BOOK_COLORS[slot % BOOK_COLORS.length];

/** Rows 1..3 of each bookcase hold user books, 13 per row. */
export const BOOKS_PER_ROW = 13;
export const USER_ROWS = 3;
export const MAX_BOOKS_PER_SHELF = BOOKS_PER_ROW * USER_ROWS;
