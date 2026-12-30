import { addDays, today } from "../account/gifts";
import { uid } from "./db";
import type { Book, Card } from "./types";

/**
 * Flashcards learned in boxes: a card answered right moves up a box and waits
 * longer before it is asked again (1, 3, 7, 14, 30, then 60 days); a card that
 * is forgotten goes back to the first box and is asked again today.
 */
const GAPS = [0, 1, 3, 7, 14, 30, 60];
export const TOP_BOX = GAPS.length - 1;

export type Grade = "again" | "hard" | "good";

export function newCard(front: string, back: string): Card {
  return { id: uid(), front: front.trim(), back: back.trim(), box: 0, due: "", createdAt: Date.now() };
}

/** New cards (no date yet) and cards whose day has come. */
export function isDue(card: Card, day = today()) {
  return !card.due || card.due <= day;
}

export function dueCards(book: Book, day = today()) {
  return (book.cards ?? []).filter((c) => isDue(c, day));
}

export function rate(card: Card, grade: Grade, day = today()): Card {
  if (grade === "again") return { ...card, box: 0, due: day };
  if (grade === "hard") {
    const box = Math.max(1, Math.min(card.box, TOP_BOX));
    return { ...card, box, due: addDays(day, 1) };
  }
  const box = Math.min(card.box + 1, TOP_BOX);
  return { ...card, box, due: addDays(day, GAPS[box]) };
}

export function stage(card: Card): "New" | "Learning" | "Known" {
  if (!card.due && card.box === 0) return "New";
  return card.box >= 3 ? "Known" : "Learning";
}

/** "today", "tomorrow" or "in 5 days" for the next card coming up, if any. */
export function nextReview(cards: Card[], day = today()) {
  const upcoming = cards.filter((c) => c.due && c.due > day).map((c) => c.due).sort()[0];
  if (!upcoming) return null;
  const [y, m, d] = upcoming.split("-").map(Number);
  const [ty, tm, td] = day.split("-").map(Number);
  const n = Math.round((new Date(y, m - 1, d).getTime() - new Date(ty, tm - 1, td).getTime()) / 86400000);
  return n <= 1 ? "tomorrow" : `in ${n} days`;
}
