import { useCallback, useEffect, useRef, useState } from "react";
import { account, TogetherMissing, type Reader, type Studying } from "./service";

/* ------------------------------------------------------------------ */
/* Study together: friends see who is studying right now.              */
/*                                                                     */
/* While a signed-in reader has the app open and is using it (a key,   */
/* click, scroll or touch in the last ten minutes), it checks in once  */
/* a minute with the bookcase being studied. Friends count as studying */
/* until three minutes after their last check-in (supabase/together.sql)*/
/* ------------------------------------------------------------------ */

const EVERY = 60_000;
const IDLE = 10 * 60_000;
const SHARE_KEY = "bt-share-studying";

export type Together = {
  /** Friends studying right now, longest first. */
  friends: Studying[];
  /** Whether this reader lets friends see when they study. */
  share: boolean;
  setShare: (on: boolean) => void;
  /** False for guests, and until supabase/together.sql has been run. */
  available: boolean;
};

function readShare() {
  try {
    return localStorage.getItem(SHARE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function useTogether(reader: Reader | null, subject: string): Together {
  const [friends, setFriends] = useState<Studying[]>([]);
  const [share, setShareState] = useState(readShare);
  const [missing, setMissing] = useState(false);
  const signedIn = Boolean(reader && !reader.guest);
  const live = useRef({ subject, share, lastInput: Date.now(), pinging: false, missing: false });
  live.current.subject = subject;
  live.current.share = share;

  // the reader's own activity: any key, click, scroll or touch
  useEffect(() => {
    const touch = () => (live.current.lastInput = Date.now());
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    return () => events.forEach((e) => window.removeEventListener(e, touch));
  }, []);

  const tick = useCallback(async () => {
    const now = live.current;
    if (now.missing) return;
    const visible = document.visibilityState === "visible";
    const studying = visible && now.share && Date.now() - now.lastInput < IDLE;
    try {
      if (studying) {
        await account.studyPing(now.subject);
        now.pinging = true;
      } else if (now.pinging) {
        now.pinging = false;
        await account.studyStop();
      }
      if (visible) {
        const list = await account.friendsStudying();
        setFriends(list.sort((a, b) => a.since.localeCompare(b.since)));
      }
    } catch (e) {
      if (e instanceof TogetherMissing) {
        now.missing = true;
        setMissing(true);
      }
      // otherwise a dropped connection: try again on the next tick
    }
  }, []);

  useEffect(() => {
    setFriends([]);
    setMissing(false);
    live.current.pinging = false;
    live.current.missing = false;
    if (!signedIn) return;
    void tick();
    const timer = window.setInterval(() => void tick(), EVERY);
    const onVisible = () => {
      if (document.visibilityState === "visible") live.current.lastInput = Date.now();
      void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [signedIn, reader?.id, tick]);

  // a new bookcase shows up for friends soon, not a minute later
  const lastSubject = useRef(subject);
  useEffect(() => {
    if (!signedIn || missing || subject === lastSubject.current) return;
    lastSubject.current = subject;
    const t = window.setTimeout(() => void tick(), 1500);
    return () => window.clearTimeout(t);
  }, [subject, signedIn, missing, tick]);

  const setShare = useCallback(
    (on: boolean) => {
      setShareState(on);
      live.current.share = on;
      try {
        localStorage.setItem(SHARE_KEY, on ? "on" : "off");
      } catch {
        /* private mode: it lasts for this visit */
      }
      if (live.current.missing) return;
      if (!on) {
        live.current.pinging = false;
        void account.studyStop().catch(() => undefined);
      } else {
        live.current.lastInput = Date.now();
        void tick();
      }
    },
    [tick],
  );

  return { friends: missing ? [] : friends, share, setShare, available: signedIn && !missing };
}

/** "for 25 min", "for 1 h 20 min". */
export function studiedFor(since: string, now = Date.now()) {
  const min = Math.max(1, Math.round((now - new Date(since).getTime()) / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** "Ana", "Ana and Ben", "Ana and 2 others". */
export function whoIsStudying(friends: Studying[]) {
  const first = friends[0]?.displayName.split(" ")[0] ?? "";
  if (friends.length <= 1) return first;
  if (friends.length === 2) return `${first} and ${friends[1].displayName.split(" ")[0]}`;
  return `${first} and ${friends.length - 1} others`;
}

/** A little arched library window; lit while someone is studying. */
export function StudyWindow({ lit = true, size = 16 }: { lit?: boolean; size?: number }) {
  return (
    <svg className={`ac-window ${lit ? "is-lit" : ""}`} viewBox="0 0 16 20" width={size * 0.8} height={size} aria-hidden>
      <path d="M2 19V8a6 6 0 0 1 12 0v11Z" className="ac-window-glass" />
      <path d="M2 19V8a6 6 0 0 1 12 0v11Z M8 2.2V19 M2 11.5h12" className="ac-window-frame" />
    </svg>
  );
}

/** The note at the top of the room: only there while a friend is studying. */
export function StudyingChip({ friends, onOpen, compact = false }: { friends: Studying[]; onOpen: () => void; compact?: boolean }) {
  if (!friends.length) return null;
  const who = whoIsStudying(friends);
  const verb = friends.length === 1 ? "is studying" : "are studying";
  return (
    <button
      className={`ac-chip ac-studying ${compact ? "is-compact" : ""}`}
      onClick={onOpen}
      title={`${who} ${verb} right now`}
      aria-label={`${who} ${verb} right now. Open friends`}
    >
      <StudyWindow size={17} />
      {!compact && (
        <span className="ac-studying-long">
          {who} {verb}
        </span>
      )}
      <span className="ac-studying-n">{friends.length}</span>
    </button>
  );
}

/** "Studying now" at the top of the Friends tab, and the switch to keep it private. */
export function StudyingNow({ together }: { together: Together }) {
  const [, redraw] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => redraw((n) => n + 1), 30_000);
    return () => window.clearInterval(t);
  }, []);
  if (!together.available) return null;
  const { friends, share, setShare } = together;
  return (
    <section className="ac-together">
      <h4 className="ac-h4">Studying now</h4>
      {friends.length ? (
        friends.map((f) => (
          <div key={f.id} className="ac-person ac-person-studying">
            <span className="ac-avatar">{f.displayName.slice(0, 1).toUpperCase()}</span>
            <div className="ac-person-text">
              <strong>
                {f.displayName} <StudyWindow size={15} />
              </strong>
              <span>
                {f.subject ? `Studying ${f.subject}` : "In the library"} · {studiedFor(f.since)}
              </span>
            </div>
          </div>
        ))
      ) : (
        <p className="ac-muted ac-small">No friends are studying right now. When one opens StudyManor, their window lights up here.</p>
      )}
      <div className="ac-switch-row">
        <span id="ac-share-studying">
          <b>Let friends see when I'm studying</b>
          <small>They see the bookcase you're in and for how long, never your notes.</small>
        </span>
        <button className={`ac-toggle ${share ? "is-on" : ""}`} role="switch" aria-checked={share} aria-labelledby="ac-share-studying" onClick={() => setShare(!share)}>
          <i />
        </button>
      </div>
    </section>
  );
}
