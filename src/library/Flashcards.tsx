import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { isDue, newCard, nextReview, rate, stage, type Grade } from "./cards";
import type { Card } from "./types";

/* ------------------------------------------------------------------ */
/* The cards of one book: add, edit, delete, and start practising       */
/* ------------------------------------------------------------------ */

type PanelProps = {
  bookTitle: string;
  cards: Card[];
  /** Text the reader had selected on the page when opening the panel: it becomes the answer. */
  seed?: string;
  onChange: (cards: Card[]) => void;
  onPractise: (all: boolean) => void;
  onClose: () => void;
};

export function CardsPanel({ bookTitle, cards, seed, onChange, onPractise, onClose }: PanelProps) {
  const [front, setFront] = useState("");
  const [back, setBack] = useState(seed ?? "");
  const [editing, setEditing] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const frontRef = useRef<HTMLTextAreaElement>(null);
  const due = cards.filter((c) => isDue(c));
  const next = nextReview(cards);

  useEffect(() => {
    frontRef.current?.focus();
  }, []);

  const add = (e: FormEvent) => {
    e.preventDefault();
    if (!front.trim() || !back.trim()) return;
    onChange([...cards, newCard(front, back)]);
    setFront("");
    setBack("");
    frontRef.current?.focus();
  };

  return (
    <aside
      className="bt-cards"
      role="dialog"
      aria-label={`Flashcards for ${bookTitle}`}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
      }}
    >
      <header className="bt-cards-head">
        <div>
          <strong>Flashcards</strong>
          <span>{bookTitle}</span>
        </div>
        <button className="ac-x" onClick={onClose} aria-label="Close flashcards">
          ×
        </button>
      </header>

      <div className="bt-cards-practise">
        {cards.length === 0 ? (
          <p>Write a question on the front and its answer on the back. Then practise them here, a few minutes a day.</p>
        ) : due.length ? (
          <>
            <p>
              <b>{due.length}</b> {due.length === 1 ? "card is" : "cards are"} ready to practise.
            </p>
            <button className="ac-btn ac-btn-primary" onClick={() => onPractise(false)}>
              Practise now
            </button>
          </>
        ) : (
          <>
            <p>All caught up. {next ? `Next cards come back ${next}.` : ""}</p>
            <button className="ac-btn ac-btn-soft" onClick={() => onPractise(true)}>
              Practise all {cards.length} anyway
            </button>
          </>
        )}
      </div>

      <form className="bt-card-form" onSubmit={add}>
        <label>
          <span>Front (question)</span>
          <textarea
            ref={frontRef}
            value={front}
            onChange={(e) => setFront(e.target.value)}
            rows={2}
            maxLength={2000}
            placeholder="What is the speed of light?"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) add(e);
            }}
          />
        </label>
        <label>
          <span>Back (answer)</span>
          <textarea
            value={back}
            onChange={(e) => setBack(e.target.value)}
            rows={2}
            maxLength={2000}
            placeholder="About 300,000 km per second"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) add(e);
            }}
          />
        </label>
        <button className="ac-btn ac-btn-soft" type="submit" disabled={!front.trim() || !back.trim()}>
          Add card
        </button>
        <p className="bt-card-tip">Tip: select words on a page before opening Cards, and they become the answer.</p>
      </form>

      {cards.length > 0 && (
        <ul className="bt-card-list" aria-label={`${cards.length} cards`}>
          {[...cards].reverse().map((c) =>
            editing === c.id ? (
              <CardEditor
                key={c.id}
                card={c}
                onSave={(f, b) => {
                  onChange(cards.map((x) => (x.id === c.id ? { ...x, front: f.trim(), back: b.trim() } : x)));
                  setEditing(null);
                }}
                onCancel={() => setEditing(null)}
              />
            ) : (
              <li key={c.id} className="bt-card-item">
                <div className="bt-card-text">
                  <b>{c.front}</b>
                  <span>{c.back}</span>
                </div>
                <div className="bt-card-meta">
                  <span className={`bt-cstage bt-cstage-${stage(c).toLowerCase()}`}>{stage(c)}</span>
                  {confirm === c.id ? (
                    <>
                      <button className="bt-linkish" onClick={() => setConfirm(null)}>
                        Keep
                      </button>
                      <button
                        className="bt-linkish bt-danger"
                        onClick={() => {
                          onChange(cards.filter((x) => x.id !== c.id));
                          setConfirm(null);
                        }}
                      >
                        Delete card
                      </button>
                    </>
                  ) : (
                    <>
                      <button className="bt-linkish" onClick={() => setEditing(c.id)}>
                        Edit
                      </button>
                      <button className="bt-linkish bt-danger" onClick={() => setConfirm(c.id)} aria-label={`Delete the card “${c.front}”`}>
                        Delete
                      </button>
                    </>
                  )}
                </div>
              </li>
            ),
          )}
        </ul>
      )}
    </aside>
  );
}

function CardEditor({ card, onSave, onCancel }: { card: Card; onSave: (front: string, back: string) => void; onCancel: () => void }) {
  const [f, setF] = useState(card.front);
  const [b, setB] = useState(card.back);
  return (
    <li className="bt-card-item is-editing">
      <textarea value={f} onChange={(e) => setF(e.target.value)} rows={2} aria-label="Front" autoFocus maxLength={2000} />
      <textarea value={b} onChange={(e) => setB(e.target.value)} rows={2} aria-label="Back" maxLength={2000} />
      <div className="bt-card-meta">
        <button className="bt-linkish" onClick={onCancel}>
          Cancel
        </button>
        <button className="ac-btn ac-btn-soft ac-btn-sm" onClick={() => onSave(f, b)} disabled={!f.trim() || !b.trim()}>
          Save
        </button>
      </div>
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* Practising: one card at a time                                       */
/* ------------------------------------------------------------------ */

export type PractiseItem = { card: Card; bookId: string; bookTitle: string };

type PractiseProps = {
  items: PractiseItem[];
  title: string;
  onRate: (bookId: string, card: Card) => void;
  onClose: () => void;
};

export function Practise({ items, title, onRate, onClose }: PractiseProps) {
  // cards that are new come after the ones due for review
  const initial = useMemo(() => [...items].sort((a, b) => (a.card.due ? 0 : 1) - (b.card.due ? 0 : 1)), [items]);
  const [queue, setQueue] = useState<PractiseItem[]>(initial);
  const [shown, setShown] = useState(false);
  const [doneCount, setDoneCount] = useState(0);
  const [tally, setTally] = useState({ good: 0, again: 0 });
  const total = initial.length;
  const current = queue[0];
  const showRef = useRef<HTMLButtonElement>(null);
  const goodRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    (shown ? goodRef : showRef).current?.focus();
  }, [shown, current]);

  const grade = (g: Grade) => {
    if (!current) return;
    const updated = rate(current.card, g);
    onRate(current.bookId, updated);
    setTally((t) => ({ good: t.good + (g === "again" ? 0 : 1), again: t.again + (g === "again" ? 1 : 0) }));
    // a forgotten card comes round once more at the end of this session
    const rest = queue.slice(1);
    setQueue(g === "again" ? [...rest, { ...current, card: updated }] : rest);
    if (g !== "again") setDoneCount((n) => n + 1);
    setShown(false);
  };

  return (
    <div
      className="bt-practise-wrap"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
        else if (current && !shown && (e.key === " " || e.key === "Enter")) {
          e.preventDefault();
          setShown(true);
        } else if (current && shown && ["1", "2", "3"].includes(e.key)) {
          e.preventDefault();
          grade(e.key === "1" ? "again" : e.key === "2" ? "hard" : "good");
        }
      }}
    >
      <div className="bt-practise" role="dialog" aria-modal aria-label={`Practising ${title}`}>
        <header className="bt-practise-head">
          <span>{title}</span>
          <span className="bt-practise-count">{current ? `${Math.min(doneCount + 1, total)} of ${total}` : `${total} of ${total}`}</span>
          <button className="ac-x" onClick={onClose} aria-label="Stop practising">
            ×
          </button>
        </header>
        <div className="bt-practise-bar" aria-hidden>
          <span style={{ width: `${(doneCount / Math.max(1, total)) * 100}%` }} />
        </div>

        {current ? (
          <>
            <div className={`bt-flashcard ${shown ? "is-flipped" : ""}`} aria-live="polite">
              <div className="bt-flashcard-face bt-flashcard-front">
                <span className="bt-flashcard-label">Question{items.length && new Set(items.map((x) => x.bookId)).size > 1 ? ` · ${current.bookTitle}` : ""}</span>
                <p>{current.card.front}</p>
              </div>
              <div className="bt-flashcard-face bt-flashcard-back" aria-hidden={!shown}>
                <span className="bt-flashcard-label">Answer</span>
                <p className="bt-flashcard-q">{current.card.front}</p>
                <p>{current.card.back}</p>
              </div>
            </div>
            {!shown ? (
              <div className="bt-practise-actions">
                <button ref={showRef} className="ac-btn ac-btn-primary ac-btn-lg" onClick={() => setShown(true)}>
                  Show answer
                </button>
                <span className="bt-practise-hint">or press Space</span>
              </div>
            ) : (
              <div className="bt-practise-actions bt-grades">
                <button className="bt-grade bt-grade-again" onClick={() => grade("again")}>
                  <b>Forgot</b>
                  <span>again today · 1</span>
                </button>
                <button className="bt-grade bt-grade-hard" onClick={() => grade("hard")}>
                  <b>Hard</b>
                  <span>tomorrow · 2</span>
                </button>
                <button ref={goodRef} className="bt-grade bt-grade-good" onClick={() => grade("good")}>
                  <b>Got it</b>
                  <span>later · 3</span>
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="bt-practise-done">
            <h3>Done for now</h3>
            <p>
              {tally.good} {tally.good === 1 ? "card" : "cards"} answered
              {tally.again ? `, ${tally.again} ${tally.again === 1 ? "slip" : "slips"} along the way` : ""}. Each card comes back just
              before you'd forget it.
            </p>
            <button className="ac-btn ac-btn-primary" onClick={onClose} autoFocus>
              Back to studying
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
