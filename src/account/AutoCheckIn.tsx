import { useEffect, useRef, useState } from "react";
import type { Reader, ScanResult } from "./service";
import { today } from "./gifts";

type Phase =
  | { name: "scanning" }
  | { name: "done"; res: ScanResult }
  | { name: "error"; message: string };

/**
 * Once a day, the first time the room is open, a little card slides in at the
 * top right and scans itself: the day's check-in without a trip to the desk.
 */
export function AutoCheckIn({
  reader,
  active,
  scan,
  onOpenCard,
}: {
  reader: Reader | null;
  active: boolean;
  scan: () => Promise<ScanResult>;
  onOpenCard: () => void;
}) {
  const [phase, setPhase] = useState<Phase | null>(null);
  const [day, setDay] = useState(today);
  const tried = useRef("");
  const scanRef = useRef(scan);
  scanRef.current = scan;

  // notice midnight, and coming back to the tab the next morning
  useEffect(() => {
    const check = () => setDay(today());
    const t = window.setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  const run = () => {
    setPhase({ name: "scanning" });
    const shown = Date.now();
    scanRef.current().then(
      (res) => {
        // let the scan line run at least once before the answer
        window.setTimeout(() => setPhase({ name: "done", res }), Math.max(0, 1600 - (Date.now() - shown)));
      },
      (e: unknown) => setPhase({ name: "error", message: e instanceof Error ? e.message : "The card couldn't be read." }),
    );
  };
  const runRef = useRef(run);
  runRef.current = run;

  const due = Boolean(active && reader && reader.lastVisit !== day);
  const key = reader ? `${reader.id}:${day}` : "";
  useEffect(() => {
    if (!due || tried.current === key) return;
    let gone = false;
    const start = window.setTimeout(() => {
      if (gone) return;
      tried.current = key;
      runRef.current();
    }, 1200);
    return () => {
      gone = true;
      window.clearTimeout(start);
    };
  }, [due, key]);

  // the good news stays a few seconds, then the card slides away
  useEffect(() => {
    if (phase?.name !== "done") return;
    const t = window.setTimeout(() => setPhase(null), 5000);
    return () => window.clearTimeout(t);
  }, [phase]);

  if (!phase || !reader) return null;

  let title: string;
  let sub: string;
  if (phase.name === "scanning") {
    title = "Scanning your library card";
    sub = "Checking you in for today…";
  } else if (phase.name === "done") {
    const r = phase.res;
    title = r.already ? "You're checked in for today" : `Checked in · +${r.gained} XP`;
    sub = r.already
      ? "See you tomorrow."
      : r.streak === 1
        ? "Day one of a new streak."
        : `That's ${r.streak} days in a row.${r.streak % 7 === 0 ? " Seventh-day bonus!" : ""}`;
  } else {
    title = "The card wasn't read";
    sub = phase.message;
  }

  return (
    <div className={`ac-autoscan is-${phase.name}`} role="status" aria-live="polite">
      <button className="ac-autoscan-card" onClick={onOpenCard} aria-label="Open your library card">
        <span className="ac-autoscan-chip" />
        <span className="ac-autoscan-no">{reader.cardNo}</span>
        <span className="ac-autoscan-line" aria-hidden />
        {phase.name === "done" && (
          <svg className="ac-autoscan-tick" viewBox="0 0 24 24" aria-hidden>
            <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </button>
      <div className="ac-autoscan-text">
        <strong>{title}</strong>
        <span>{sub}</span>
        {phase.name === "error" && (
          <span className="ac-autoscan-actions">
            <button onClick={run}>Try again</button>
            <button onClick={() => setPhase(null)}>Not now</button>
          </span>
        )}
      </div>
      {phase.name !== "error" && (
        <button className="ac-autoscan-x" onClick={() => setPhase(null)} aria-label="Hide">
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden>
            <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      )}
    </div>
  );
}
