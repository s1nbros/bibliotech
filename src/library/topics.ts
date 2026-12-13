/** Bookcases the old version opened with; untouched copies are replaced by the new starter room. */
export const LEGACY_SHELF_IDS = [
  "physics",
  "mathematics",
  "chemistry",
  "biology",
  "history",
  "literature",
  "geography",
  "computer-science",
];

/** The library opens as a small, empty room; every bookcase the visitor adds makes it bigger. */
export const STARTER_CASES = 0;
/** The room keeps growing up to this many bookcases. */
export const MAX_CASES = 16;
export const SLOTS_PER_CASE = 8;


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
