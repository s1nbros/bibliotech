import InstallButton from "../app/InstallButton";
import type { Reader } from "./service";
import { liveStreak } from "./service";
import { CardFace } from "./LibraryCard";
import { GIFTS } from "./gifts";
import { Icon, type IconName } from "../ui/Icon";

type Props = {
  reader: Reader | null;
  ready: boolean;
  progress: number;
  onEnter: () => void;
  onAuth: (tab: "login" | "signup") => void;
  onSignOut: () => void;
};

const FEATURES = [
  {
    icon: "bookcase" as IconName,
    title: "A bookcase for every subject",
    text: "Start in a small reading room. Every subject you add builds another bookcase, and the hall grows around you.",
  },
  {
    icon: "upload" as IconName,
    title: "Upload anything, read it as a book",
    text: "Presentations, PDFs, Word files and photos of worksheets are bound into real pages you can turn.",
  },
  {
    icon: "quill" as IconName,
    title: "Write like in Word",
    text: "Headings, fonts, sizes, bold, colours, lists, tables and pictures, right on the page.",
  },
  {
    icon: "ticket" as IconName,
    title: "Scan in every day",
    text: "Your library card is scanned at the door. Keep a daily streak, earn XP and spend it on gifts for your room.",
  },
];

export default function Welcome({ reader, ready, progress, onEnter, onAuth, onSignOut }: Props) {
  const signedIn = reader && !reader.guest;
  const enterLabel = !ready ? `Lighting the lamps… ${Math.round(progress * 100)}%` : signedIn ? "Enter the library" : "Continue as guest";
  const demo: Reader = {
    id: "demo",
    guest: false,
    username: "ada_reads",
    displayName: "Ada Lovelace",
    cardNo: "BT-7KQ4-M2XD",
    xp: 640,
    spent: 120,
    streak: 12,
    bestStreak: 21,
    lastVisit: null,
    gifts: [],
    visits: [],
    joined: "2026-09-01",
  };

  return (
    <div className="ac-welcome">
      <nav className="ac-nav">
        <a className="ac-nav-brand" href="#top">
          <img src="/assets/library/logo.webp" alt="" />
          <span>Bibliotech</span>
          <img src="/assets/library/logo.png" alt="" />
          <span>StudyManor</span>
        </a>
        <div className="ac-nav-links">
          <a href="#features">Features</a>
          <a href="#card">Library card</a>
          <a href="#friends">Friends</a>
        </div>
        <div className="ac-nav-actions">
          {signedIn ? (
            <>
              <span className="ac-nav-hello">Hi, {reader.displayName.split(" ")[0]}</span>
              <button className="ac-btn ac-btn-ghost" onClick={onSignOut}>
                Log out
              </button>
            </>
          ) : (
            <>
              <button className="ac-btn ac-btn-ghost" onClick={() => onAuth("login")}>
                Log in
              </button>
              <button className="ac-btn ac-btn-primary" onClick={() => onAuth("signup")}>
                Sign up
              </button>
            </>
          )}
        </div>
      </nav>

      <header className="ac-hero" id="top">
        <div className="ac-hero-text">
          <span className="ac-eyebrow">Your study archive, in 3D</span>
          <h1>
            Your study materials, shelved in a <em>winter library</em>.
          </h1>
          <p>
            StudyManor turns your notes, slides and textbooks into books on the shelves of a cosy reading room. Pick a
            book, turn its pages, write in it, and come back every day to keep your streak.
          </p>
          <div className="ac-hero-cta">
            {signedIn ? (
              <button className="ac-btn ac-btn-primary ac-btn-lg" onClick={onEnter} disabled={!ready}>
                {!ready && <span className="ac-spin" aria-hidden />}
                {enterLabel}
              </button>
            ) : (
              <>
                <button className="ac-btn ac-btn-primary ac-btn-lg" onClick={() => onAuth("signup")}>
                  Create a free account
                </button>
                <button className="ac-btn ac-btn-soft ac-btn-lg" onClick={onEnter} disabled={!ready}>
                  {!ready && <span className="ac-spin" aria-hidden />}
                  {enterLabel}
                </button>
              </>
            )}
          </div>
          <p className="ac-hero-fine">
            {signedIn
              ? `Card ${reader.cardNo} · ${liveStreak(reader)}-day streak`
              : "Free includes 4 shelves, 3 books per shelf and 15 pages per book. No account needed to try it."}
          </p>
          <InstallButton className="bt-install-link" label="Install the app" />
        </div>
        <div className="ac-hero-art">
          <div className="ac-hero-frame">
            <img src="/assets/library/hero.webp" alt="The Bibliotech reading room: a galleried library hall with bookcases, reading tables and a tall winter window" />
            <img src="/assets/library/hero.jpg" alt="The StudyManor reading room: a galleried library hall with bookcases, reading tables and a tall winter window" />
          </div>
          <div className="ac-float ac-float-a">
            <Icon name="flame" size={22} /> 12-day streak
          </div>
          <div className="ac-float ac-float-b">
            <Icon name="xp" size={22} /> +45 XP today
          </div>
          <div className="ac-float ac-float-c">
            <Icon name="book" size={22} /> Physics · 3 books
          </div>
        </div>
      </header>

      <section className="ac-section" id="features">
        <h2>Everything you study, in one room</h2>
        <p className="ac-section-sub">Made for revision: quick to fill, pleasant to come back to.</p>
        <div className="ac-features">
          {FEATURES.map((f) => (
            <article key={f.title} className="ac-feature">
              <span className="ac-feature-icon" aria-hidden>
                <Icon name={f.icon} size={64} />
              </span>
              <h3>{f.title}</h3>
              <p>{f.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="ac-section ac-split" id="card">
        <div className="ac-split-art">
          <CardFace reader={signedIn ? reader : demo} />
        </div>
        <div>
          <span className="ac-eyebrow">The library card</span>
          <h2>Scan in. Keep the streak. Earn XP.</h2>
          <p>
            Like the card you tap at a real library's turnstile: scan yours once a day to check in. Every day in a row
            adds to your streak and pays more XP, with a bonus every seventh day.
          </p>
          <ul className="ac-gift-row">
            {GIFTS.map((g) => (
              <li key={g.id} title={g.blurb}>
                <Icon name={g.icon} size={22} />
                {g.name}
                <em>{g.cost} XP</em>
              </li>
            ))}
          </ul>
          <p className="ac-muted">Spend XP in the gift shop on things that change your room.</p>
        </div>
      </section>

      <section className="ac-section ac-split ac-split-rev" id="friends">
        <div>
          <span className="ac-eyebrow">Friends</span>
          <h2>Study alongside your friends</h2>
          <p>
            Add friends by username or by the number on their library card. Compare streaks and send each other a copy of a book, a bookshelf or your entire library.
          </p>
          {!signedIn && (
            <button className="ac-btn ac-btn-primary" onClick={() => onAuth("signup")}>
              Sign up to add friends
            </button>
          )}
        </div>
        <div className="ac-board" aria-hidden>
          {[
            ["Ada Lovelace", 12, 7],
            ["Marie C.", 9, 6],
            ["You", 4, 3],
            ["Alan T.", 2, 2],
          ].map(([n, s, l], i) => (
            <div key={n as string} className={`ac-board-row ${n === "You" ? "is-me" : ""}`}>
              <span className="ac-board-rank">{i + 1}</span>
              <span className="ac-avatar">{(n as string).slice(0, 1)}</span>
              <span className="ac-board-name">{n}</span>
              <span className="ac-board-level">Lv {l}</span>
              <span className="ac-board-streak">
                <Icon name="flame" size={16} /> {s}
              </span>
            </div>
          ))}
        </div>
      </section>

      <footer className="ac-foot">
        <span>© {new Date().getFullYear()} StudyManor</span>
        <span>Books and uploads stay in your browser unless you send a copy to a friend.</span>
      </footer>
    </div>
  );
}
