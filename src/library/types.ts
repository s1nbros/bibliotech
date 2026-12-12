export type TextPage = { id: string; kind: "text"; html: string };
export type ImagePage = { id: string; kind: "image"; blob: Blob; caption?: string };
export type SlidePage = {
  id: string;
  kind: "slide";
  title: string;
  bullets: string[];
  blob?: Blob;
  number?: number;
};
export type Page = TextPage | ImagePage | SlidePage;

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
