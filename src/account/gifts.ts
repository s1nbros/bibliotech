import type { IconName } from "../ui/Icon";
/** Gifts bought with XP. Prices must match public.gift_cost() in supabase/schema.sql. */
export type GiftId = "cat" | "candles" | "gold" | "night" | "cases";

export type Gift = {
  id: GiftId;
  name: string;
  blurb: string;
  cost: number;
  icon: IconName;
};

export const GIFTS: Gift[] = [
  { id: "cat", name: "Library cat", blurb: "A ginger cat curls up asleep on the reading desk.", cost: 120, icon: "cat" },
  { id: "candles", name: "Candlelight", blurb: "Tall candles flicker on every reading table.", cost: 200, icon: "candle" },
  { id: "gold", name: "Gilded spines", blurb: "Your book titles are stamped in gold leaf.", cost: 300, icon: "gilded" },
  { id: "night", name: "Winter night", blurb: "The room follows your clock from dawn to night. This keeps it a starry evening all day.", cost: 400, icon: "moon" },
  { id: "cases", name: "Four more bookcases", blurb: "The room can grow to 20 bookcases instead of 16.", cost: 500, icon: "bookcase" },
  { id: "night", name: "Winter night", blurb: "Switch the room to a starry evening, lamps aglow.", cost: 400, icon: "moon" },
  { id: "cases", name: "Four more bookcases", blurb: "With Pro, grow from 16 to 20 bookcases. Requires an active Pro plan.", cost: 500, icon: "bookcase" },
];

/** XP for checking in on the n-th day of a streak (mirrors public.visit_xp). */
export function visitXp(streak: number, first: boolean) {
  return 10 + Math.min(streak - 1, 6) * 5 + (streak % 7 === 0 ? 50 : 0) + (first ? 40 : 0);
}

/** Levels: each one needs 100 XP more than the last (100, 300, 600, 1000...). */
export function levelFor(xp: number) {
  let level = 1;
  let need = 100;
  let floor = 0;
  while (xp >= floor + need) {
    floor += need;
    level++;
    need += 100;
  }
  return { level, into: xp - floor, need };
}

/** Today as the reader's own calendar date, YYYY-MM-DD. */
export function today(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addDays(day: string, n: number) {
  const [y, m, d] = day.split("-").map(Number);
  return today(new Date(y, m - 1, d + n));
}
