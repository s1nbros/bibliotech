/** The uploaded file a page came from, so a whole upload can be removed at once. */
export type PageSource = { id: string; name: string; at?: number };
export type TextPage = { id: string; kind: "text"; html: string; source?: PageSource };
export type ImagePage = { id: string; kind: "image"; blob: Blob; caption?: string; source?: PageSource };
export type SlidePage = {
  id: string;
  source?: PageSource;
  kind: "slide";
  title: string;
  bullets: string[];
  blob?: Blob;
  number?: number;
};
/** Landscape material (slides, landscape PDF pages) laid out like a printed handout: up to two per page, with notes. */
export type HandoutItem = { blob: Blob; label?: string; notes?: string; aspect?: number };
export type HandoutPage = { id: string; kind: "handout"; items: HandoutItem[]; source?: PageSource };
export type Page = TextPage | ImagePage | SlidePage | HandoutPage;

export type Book = {
  id: string;
  shelfId: string;
  slot: number;
  title: string;
  color: string;
  pages: Page[];
  createdAt: number;
  updatedAt: number;
};

export type Shelf = {
  id: string;
  title: string;
  /** How many book slots are visible on this bookcase (blank or named). */
  slotCount: number;
  order: number;
};

/** What the 3D scene needs to know to draw a bookcase. */
export type ShelfView = {
  id: string;
  title: string;
  slots: { slot: number; title: string | null; color: string }[];
};

export type Mode =
  | { name: "intro" }
  | { name: "hall" }
  | { name: "shelf"; shelfId: string }
  | { name: "reading"; shelfId: string; bookId: string };
