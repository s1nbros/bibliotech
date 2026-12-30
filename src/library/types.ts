/** The uploaded file a page came from, so a whole upload can be removed at once. */
export type PageSource = { id: string; name: string; at?: number };
/**
 * A pen or highlighter line drawn on a page. Points are flat x, y, pressure
 * triples in page units (the page is 520 x 720); sim means the pressure was
 * made up (mouse or finger) rather than read from a stylus.
 */
export type Stroke = { tool: "pen" | "marker"; color: string; size: number; pts: number[]; sim?: boolean };
/** ink: drawings on the page; text: words read from an uploaded page (a PDF's text layer), so search can find them. */
type Inked = { ink?: Stroke[]; text?: string };
export type TextPage = Inked & { id: string; kind: "text"; html: string; source?: PageSource };
export type ImagePage = Inked & { id: string; kind: "image"; blob: Blob; caption?: string; source?: PageSource };
export type SlidePage = Inked & {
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
export type HandoutPage = Inked & { id: string; kind: "handout"; items: HandoutItem[]; source?: PageSource };
export type Page = TextPage | ImagePage | SlidePage | HandoutPage;

/**
 * A flashcard. Cards move up a box each time they are answered right and come
 * back after longer and longer gaps (box 0 is new or forgotten); due is the
 * day it is next asked, as YYYY-MM-DD.
 */
export type Card = { id: string; front: string; back: string; box: number; due: string; createdAt: number };

export type Book = {
  id: string;
  shelfId: string;
  slot: number;
  title: string;
  color: string;
  pages: Page[];
  cards?: Card[];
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
  | { name: "hearth" }
  | { name: "shelf"; shelfId: string }
  | { name: "reading"; shelfId: string; bookId: string };
