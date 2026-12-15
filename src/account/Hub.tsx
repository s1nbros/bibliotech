import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { account, accountsEnabled, balance, liveStreak, type Friend, type Reader, type ScanResult } from "./service";
import { CardFace } from "./LibraryCard";
import { Icon } from "../ui/Icon";
import { GIFTS, addDays, levelFor, today, type GiftId } from "./gifts";

export type HubTab = "card" | "gifts" | "friends";

type Props = {
  tab: HubTab;
  reader: Reader;
  onTab: (t: HubTab) => void;
  onClose: () => void;
  scan: () => Promise<ScanResult>;
  buy: (g: GiftId) => Promise<void>;
  onAuth: (tab: "login" | "signup") => void;
  onSignOut: () => void;
  night: boolean;
  onNight: (on: boolean) => void;
};

export default function Hub(props: Props) {
  const { tab, reader, onTab, onClose } = props;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const { level, into, need } = levelFor(reader.xp);

  return (
    <div className="ac-drawer-wrap" onClick={onClose}>
      <aside className="ac-drawer" onClick={(e) => e.stopPropagation()} aria-label="Your library card, gifts and friends">
        <header className="ac-drawer-head">
          <div className="ac-who">
            <span className="ac-avatar ac-avatar-lg">{reader.displayName.slice(0, 1).toUpperCase()}</span>
            <div>
              <strong>{reader.displayName}</strong>
              <span>{reader.guest ? "Guest · card kept in this browser" : `@${reader.username}`}</span>
            </div>
          </div>
          <button className="ac-x" onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>
        <div className="ac-stats">
          <div>
            <b>
              <Icon name="flame" size={20} />
              {liveStreak(reader)}
            </b>
            <span>Day streak</span>
          </div>
          <div>
            <b>Lv {level}</b>
            <span>
              {into} / {need} XP
            </span>
          </div>
          <div>
            <b>
              <Icon name="xp" size={20} />
              {balance(reader)}
            </b>
            <span>XP to spend</span>
          </div>
        </div>
        <div className="ac-level-bar" aria-hidden>
          <span style={{ width: `${Math.round((into / need) * 100)}%` }} />
        </div>
        <nav className="ac-seg" role="tablist">
          {(
            [
              ["card", "Library card"],
              ["gifts", "Gift shop"],
              ["friends", "Friends"],
            ] as [HubTab, string][]
          ).map(([t, label]) => (
            <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "is-on" : ""} onClick={() => onTab(t)}>
              {label}
            </button>
          ))}
        </nav>
        <div className="ac-drawer-body">
          {tab === "card" && <CardTab {...props} />}
          {tab === "gifts" && <GiftsTab {...props} />}
          {tab === "friends" && <FriendsTab {...props} />}
        </div>
        <footer className="ac-drawer-foot">
          {reader.guest ? (
            accountsEnabled ? (
              <>
                <span>Save your streak and add friends with an account.</span>
                <button className="ac-btn ac-btn-primary ac-btn-sm" onClick={() => props.onAuth("signup")}>
                  Sign up
                </button>
                <button className="ac-btn ac-btn-ghost ac-btn-sm" onClick={() => props.onAuth("login")}>
                  Log in
                </button>
                <button className="ac-btn ac-btn-ghost ac-btn-sm" onClick={props.onSignOut} title="Back to the welcome page; your guest card stays in this browser">
                  Log out
                </button>
              </>
            ) : (
              <>
                <span>Guest: your card is kept in this browser.</span>
                <button className="ac-btn ac-btn-ghost ac-btn-sm" onClick={props.onSignOut} title="Back to the welcome page; your guest card stays in this browser">
                  Log out
                </button>
              </>
            )
          ) : (
            <>
              <span>{reader.email}</span>
              <button className="ac-btn ac-btn-ghost ac-btn-sm" onClick={props.onSignOut}>
                Log out
              </button>
            </>
          )}
        </footer>
      </aside>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* The library card and the reader at the door                         */
/* ------------------------------------------------------------------ */

function beep(ok: boolean) {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const tones = ok ? [1320, 1760] : [660];
    tones.forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "square";
      o.frequency.value = f;
      const t = ctx.currentTime + i * 0.11;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.05, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.1);
    });
    window.setTimeout(() => void ctx.close(), 600);
  } catch {
    /* no sound, no matter */
  }
}

function CardTab({ reader, scan }: Props) {
  const day = today();
  const scannedToday = reader.lastVisit === day;
  const [phase, setPhase] = useState<"idle" | "scanning" | "done">(scannedToday ? "done" : "idle");
  const [result, setResult] = useState<ScanResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const filmTimer = useRef<number | undefined>(undefined);
  const video = useRef<HTMLVideoElement>(null);
  // the scan film plays over the reader while the card is read; it is skipped for reduced motion
  const [film, setFilm] = useState<"off" | "on" | "fading">("off");
  const [filmBroken, setFilmBroken] = useState(false);
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      window.clearTimeout(filmTimer.current);
    },
    [],
  );

  const doScan = async () => {
    if (phase === "scanning") return;
    setError(null);
    setPhase("scanning");
    const started = performance.now();
    const still = filmBroken || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let playing = false;
    if (!still && video.current) {
      const v = video.current;
      v.currentTime = 0;
      setFilm("on");
      playing = await v.play().then(
        () => true,
        () => false,
      );
      if (!playing) setFilm("off");
    }
    try {
      const res = await scan();
      // let the film reach the moment the reader turns green (about 4.3 s in)
      const wait = Math.max(0, (playing ? 4300 : 1500) - (performance.now() - started));
      timer.current = window.setTimeout(() => {
        setResult(res);
        setPhase("done");
        beep(true);
        if (playing) {
          filmTimer.current = window.setTimeout(() => {
            setFilm("fading");
            filmTimer.current = window.setTimeout(() => setFilm("off"), 700);
          }, 1000);
        }
      }, wait);
    } catch (e) {
      setFilm("off");
      video.current?.pause();
      setPhase("idle");
      beep(false);
      setError(e instanceof Error ? e.message : "The reader couldn't read the card.");
    }
  };

  // the last ten weeks, a column per week, Monday at the top
  const visits = new Set(reader.visits);
  const end = new Date();
  const mondayOffset = (end.getDay() + 6) % 7;
  const start = addDays(day, -mondayOffset - 9 * 7);
  const weeks: string[][] = [];
  for (let w = 0; w < 10; w++) weeks.push(Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)));
  const lastSeven = Array.from({ length: 7 }, (_, i) => addDays(day, i - 6));
  const streak = liveStreak(reader);

  return (
    <div className="ac-cardtab">
      <div className={`ac-scanner is-${phase}`}>
        <div className="ac-scanner-card">
          <CardFace reader={reader} compact />
        </div>
        <div className="ac-reader" aria-hidden>
          <div className="ac-reader-glass">
            <span className="ac-laser" />
          </div>
          <span className="ac-led" />
          <span className="ac-reader-label">Bibliotech · entrance</span>
        </div>
        {!filmBroken && (
          <video
            ref={video}
            className={`ac-scan-film is-${film}`}
            muted
            playsInline
            preload="auto"
            poster="/assets/library/scan-poster.jpg"
            aria-hidden
          >
            <source src="/assets/library/scan.webm" type="video/webm" />
            <source src="/assets/library/scan.mp4" type="video/mp4" onError={() => setFilmBroken(true)} />
          </video>
        )}
      </div>

      <div className="ac-scan-status" aria-live="polite">
        {phase === "done" ? (
          result && !result.already ? (
            <>
              <strong>Welcome in! +{result.gained} XP</strong>
              <span>
                {result.streak === 1 ? "Day one of a new streak." : `That's ${result.streak} days in a row.`}
                {result.streak % 7 === 0 && " Seventh-day bonus!"}
              </span>
            </>
          ) : (
            <>
              <strong>You're checked in for today ✓</strong>
              <span>Come back tomorrow to make it {streak + 1} days in a row.</span>
            </>
          )
        ) : phase === "scanning" ? (
          <>
            <strong>Reading your card…</strong>
            <span>Hold still</span>
          </>
        ) : (
          <>
            <strong>{streak ? `Keep your ${streak}-day streak going` : "Check in for today"}</strong>
            <span>Scan your card once a day to earn XP.</span>
          </>
        )}
      </div>
      {error && (
        <p className="ac-error" role="alert">
          {error}
        </p>
      )}
      <button className="ac-btn ac-btn-primary ac-btn-block ac-btn-lg" onClick={() => void doScan()} disabled={phase !== "idle"}>
        {phase === "scanning" ? <span className="ac-spin" aria-hidden /> : <span aria-hidden>⌁</span>}
        {phase === "done" ? "Checked in today" : phase === "scanning" ? "Scanning…" : "Scan my card"}
      </button>

      <h4 className="ac-h4">This week</h4>
      <div className="ac-week">
        {lastSeven.map((d) => {
          const on = visits.has(d) || (d === day && phase === "done");
          const wd = new Date(d + "T12:00:00").toLocaleDateString(undefined, { weekday: "narrow" });
          return (
            <div key={d} className={`ac-day ${on ? "is-on" : ""} ${d === day ? "is-today" : ""}`}>
              <span>{wd}</span>
              <i>{on ? "✓" : ""}</i>
            </div>
          );
        })}
      </div>

      <h4 className="ac-h4">Last ten weeks</h4>
      <div className="ac-heat" role="img" aria-label={`${reader.visits.length} check-ins in the last ten weeks`}>
        {weeks.map((w, i) => (
          <div key={i} className="ac-heat-col">
            {w.map((d) => (
              <span key={d} className={`${visits.has(d) || (d === day && phase === "done") ? "is-on" : ""} ${d > day ? "is-future" : ""}`} title={d} />
            ))}
          </div>
        ))}
      </div>
      <p className="ac-muted ac-small">
        Best streak: {Math.max(reader.bestStreak, streak)} days · XP per check-in grows with your streak (10 → 40), plus 50 every
        seventh day.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Gift shop                                                           */
/* ------------------------------------------------------------------ */

function GiftsTab({ reader, buy, night, onNight }: Props) {
  const [busy, setBusy] = useState<GiftId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [just, setJust] = useState<GiftId | null>(null);
  const money = balance(reader);
  const purchase = async (id: GiftId) => {
    setError(null);
    setBusy(id);
    try {
      await buy(id);
      setJust(id);
      if (id === "night") onNight(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="ac-gifts">
      <p className="ac-muted">
        You have <b className="ac-inline-ico"><Icon name="xp" size={18} /> {money} XP</b> to spend. Gifts change your reading room.
      </p>
      {error && (
        <p className="ac-error" role="alert">
          {error}
        </p>
      )}
      <ul>
        {GIFTS.map((g) => {
          const owned = reader.gifts.includes(g.id);
          const short = g.cost - money;
          return (
            <li key={g.id} className={`ac-gift ${owned ? "is-owned" : ""} ${just === g.id ? "is-new" : ""}`}>
              <span className="ac-gift-icon" aria-hidden>
                <Icon name={g.icon} size={42} />
              </span>
              <div className="ac-gift-text">
                <strong>{g.name}</strong>
                <span>{g.blurb}</span>
              </div>
              {owned ? (
                g.id === "night" ? (
                  <button className={`ac-toggle ${night ? "is-on" : ""}`} role="switch" aria-checked={night} onClick={() => onNight(!night)} aria-label="Winter night">
                    <i />
                  </button>
                ) : (
                  <span className="ac-owned">Owned</span>
                )
              ) : (
                <button className="ac-btn ac-btn-primary ac-btn-sm" disabled={short > 0 || busy !== null} onClick={() => void purchase(g.id)} title={short > 0 ? `${short} more XP needed` : undefined}>
                  {busy === g.id ? <span className="ac-spin" aria-hidden /> : null}
                  <Icon name="xp" size={16} /> {g.cost}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Friends                                                             */
/* ------------------------------------------------------------------ */

function FriendsTab({ reader, onAuth }: Props) {
  const [list, setList] = useState<Friend[] | null>(null);
  const [handle, setHandle] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      setList(await account.friends());
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Couldn't load your friends." });
      setList([]);
    }
  }, []);
  useEffect(() => {
    if (!reader.guest) void load();
  }, [reader.guest, load]);

  if (reader.guest) {
    return (
      <div className="ac-empty">
        <Icon name="wave" size={40} />
        <strong>Friends need an account</strong>
        <p>Sign up to add friends by username or card number, and see each other's streaks.</p>
        {accountsEnabled ? (
          <button className="ac-btn ac-btn-primary" onClick={() => onAuth("signup")}>
            Sign up free
          </button>
        ) : (
          <p className="ac-muted ac-small">Accounts aren't switched on for this site yet.</p>
        )}
      </div>
    );
  }

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!handle.trim()) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await account.requestFriend(handle);
      setMsg({ ok: true, text: r === "friends" ? "You're friends now!" : "Request sent. They'll see it next time they visit." });
      setHandle("");
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "That didn't work." });
    } finally {
      setBusy(false);
    }
  };
  const act = async (fn: () => Promise<void>) => {
    try {
      await fn();
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "That didn't work." });
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(reader.cardNo);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* the number is on screen anyway */
    }
  };

  const friends = (list ?? []).filter((f) => f.status === "friend");
  const incoming = (list ?? []).filter((f) => f.status === "incoming");
  const outgoing = (list ?? []).filter((f) => f.status === "outgoing");
  // a leaderboard of you and your friends, by live streak
  const board = [
    { id: reader.id, displayName: "You", username: reader.username, streak: liveStreak(reader), xp: reader.xp, me: true, lastVisit: reader.lastVisit },
    ...friends.map((f) => ({ ...f, me: false })),
  ].sort((a, b) => b.streak - a.streak || b.xp - a.xp);

  return (
    <div className="ac-friends">
      <div className="ac-mycode">
        <div>
          <span className="ac-muted ac-small">Your card number</span>
          <strong>{reader.cardNo}</strong>
          <span className="ac-muted ac-small">or @{reader.username}</span>
        </div>
        <button className="ac-btn ac-btn-soft ac-btn-sm" onClick={() => void copy()}>
          {copied ? "Copied ✓" : "Copy"}
        </button>
      </div>
      <form className="ac-addfriend" onSubmit={add}>
        <input value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="Username or card number" aria-label="Friend's username or card number" />
        <button className="ac-btn ac-btn-primary" type="submit" disabled={busy || !handle.trim()}>
          Add friend
        </button>
      </form>
      {msg && <p className={msg.ok ? "ac-ok" : "ac-error"}>{msg.text}</p>}

      {incoming.length > 0 && (
        <>
          <h4 className="ac-h4">Requests</h4>
          {incoming.map((f) => (
            <div key={f.id} className="ac-person">
              <span className="ac-avatar">{f.displayName.slice(0, 1).toUpperCase()}</span>
              <div className="ac-person-text">
                <strong>{f.displayName}</strong>
                <span>@{f.username} wants to be friends</span>
              </div>
              <button className="ac-btn ac-btn-primary ac-btn-sm" onClick={() => void act(() => account.respondFriend(f.id, true))}>
                Accept
              </button>
              <button className="ac-btn ac-btn-ghost ac-btn-sm" onClick={() => void act(() => account.respondFriend(f.id, false))}>
                Decline
              </button>
            </div>
          ))}
        </>
      )}

      <h4 className="ac-h4">Streak leaderboard</h4>
      {list === null ? (
        <p className="ac-muted">Loading…</p>
      ) : (
        <div className="ac-board ac-board-tight">
          {board.map((f, i) => (
            <div key={f.id} className={`ac-board-row ${f.me ? "is-me" : ""}`}>
              <span className="ac-board-rank">{i + 1}</span>
              <span className="ac-avatar">{f.displayName.slice(0, 1).toUpperCase()}</span>
              <span className="ac-board-name">
                {f.displayName}
                {f.lastVisit === today() && <em title="Checked in today"> · in today</em>}
              </span>
              <span className="ac-board-level">Lv {levelFor(f.xp).level}</span>
              <span className="ac-board-streak">
                <Icon name="flame" size={16} /> {f.streak}
              </span>
              {!f.me && (
                <button className="ac-mini-x" title="Remove friend" aria-label={`Remove ${f.displayName}`} onClick={() => void act(() => account.removeFriend(f.id))}>
                  ×
                </button>
              )}
            </div>
          ))}
          {!friends.length && <p className="ac-muted ac-small">No friends yet: share your card number to get started.</p>}
        </div>
      )}

      {outgoing.length > 0 && (
        <>
          <h4 className="ac-h4">Waiting for an answer</h4>
          {outgoing.map((f) => (
            <div key={f.id} className="ac-person is-pending">
              <span className="ac-avatar">{f.displayName.slice(0, 1).toUpperCase()}</span>
              <div className="ac-person-text">
                <strong>{f.displayName}</strong>
                <span>@{f.username}</span>
              </div>
              <button className="ac-btn ac-btn-ghost ac-btn-sm" onClick={() => void act(() => account.removeFriend(f.id))}>
                Cancel
              </button>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
