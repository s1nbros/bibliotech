import { useEffect, useState } from "react";
import type { Friend } from "./service";
import { listShares, receiveCopy, removeCopy, sendCopy, type Share } from "./shareService";
import type { Book, Shelf } from "../library/types";
import type { Copy, ShareKind } from "../library/copies";
import { copyLimit, type Limits } from "../library/limits";

export type Room = {
  shelves: Shelf[];
  books: Book[];
  limits: Limits;
  saveCopy: (copy: Copy, destination?: string) => Promise<void>;
};
type Props = { readerId: string; friends: Friend[]; room: Room };
const labels = { book: "Book", shelf: "Bookshelf", library: "Entire library" };

export default function Sharing({ readerId, friends, room }: Props) {
  const { shelves, books } = room;
  const [kind, setKind] = useState<ShareKind>("book");
  const [item, setItem] = useState("");
  const [recipient, setRecipient] = useState("");
  const [shares, setShares] = useState<Share[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [destination, setDestination] = useState("");
  const [review, setReview] = useState<{ path: string; copy: Copy } | null>(null);
  const friend = (id: string) => friends.find(f => f.id === id);
  const to = friend(recipient);
  const selected = (kind === "book" ? books : shelves).find(b => b.id === item);
  const title = kind === "library" ? "Entire library" : selected?.title;
  const count = kind === "library" ? books.length : kind === "book" ? 1 : books.filter(b => b.shelfId === item).length;
  const available = shelves.filter(s => books.filter(b => b.shelfId === s.id).length < room.limits.books);
  const free = Math.max(0, room.limits.shelves - shelves.length);
  const contacts = friends.map(f => f.id).join(",");
  useEffect(() => {
    let active = true;
    listShares().then(rows => { if (active) setShares(rows); })
      .catch(() => { if (active) setError("Couldn’t load copies. Try refreshing."); });
    return () => { active = false; };
  }, [readerId, refresh, contacts]);

  async function act(label: string, work: () => Promise<void>) {
    setBusy(label);
    setError("");
    setMessage("");
    try { await work(); }
    catch (e) { setError(e instanceof Error ? e.message : "Something went wrong. Try again."); }
    finally { setBusy(""); }
  }
  async function send() {
    if (!title || !to) return;
    const { selectCopy } = await import("../library/copies");
    await sendCopy(readerId, to.id, kind, title, selectCopy(shelves, books, kind, item));
    setMessage(`Sent “${title}” to @${to.username}.`);
    setRecipient("");
    setItem("");
    setKind("book");
    setRefresh(n => n + 1);
  }
  async function remove(path: string) {
    await removeCopy(path);
    setShares(rows => rows.filter(s => s.path !== path));
    setReview(null);
  }
  async function save() {
    if (!review) return;
    await room.saveCopy(review.copy, destination || undefined);
    setReview(null);
    setMessage("Saved to this browser. You can now open the copy in the room.");
    try { await remove(review.path); }
    catch { setError("Saved locally, but the inbox copy remains. Dismiss it when you’re ready."); }
  }

  const rows = (sent: boolean) => shares.map(s => {
    const [from, recipient, file] = s.path.split("/");
    if ((from === readerId) !== sent) return null;
    const person = friend(sent ? recipient : from);
    if (!sent && !person) return null;
    const type = file.split(".").pop() as ShareKind;
    const copy = review?.path === s.path ? review.copy : null;
    const problem = copy && copyLimit(copy, room.limits);
    const full = copy && !destination && free < copy.length;
    return (
      <div key={s.path} className="ac-copy">
        <strong>{s.title || labels[type]}</strong>
        <time dateTime={s.sent}>{new Date(s.sent).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</time>
        <span>{sent ? "To" : "From"} {person ? "@" + person.username : "former friend"} · {labels[type]} · {s.bytes >= 1048576 ? (s.bytes / 1048576).toFixed(1) + " MB" : Math.max(1, Math.ceil(s.bytes / 1024)) + " KB"}</span>
        {copy && <>
          <div className="ac-copy-preview">
            {copy.map((s, i) => <div key={i}>
              {type !== "book" && <b>{s.title} · {s.books.length} {s.books.length === 1 ? "book" : "books"}</b>}
              {s.books.map(b => <div key={b.slot}>{b.title} · {b.pages.length} {b.pages.length === 1 ? "page" : "pages"}</div>)}
            </div>)}
          </div>
          {type === "book" && <label>Save to
            <select value={destination} onChange={e => setDestination(e.target.value)}>
              {free > 0 && <option value="">New shelf · Shared books</option>}
              {available.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select>
          </label>}
          {problem ? <span>{problem} The copy will stay in your inbox.</span> : full ? <span>Make room first. This copy needs {copy.length} free bookcase {copy.length === 1 ? "space" : "spaces"}.</span>
            : <span>Saved copies are yours to edit. Your existing books stay in place.</span>}
        </>}
        <div className="ac-copy-actions">
          {copy ? <>
            <button className="ac-btn ac-btn-primary ac-btn-sm" disabled={!!full || !!problem} onClick={() => void act("Saving…", save)}>Add to library</button>
            <button className="ac-btn ac-btn-ghost ac-btn-sm" onClick={() => setReview(null)}>Cancel</button>
          </> : <>
            {!sent && <button className="ac-btn ac-btn-primary ac-btn-sm" onClick={() => void act("Opening…", async () => {
              const contents = await receiveCopy(s.path, type);
              setDestination(type === "book" ? available[0]?.id ?? "" : "");
              setReview({ path: s.path, copy: contents });
            })}>Review</button>}
            <button className="ac-btn ac-btn-soft ac-btn-sm" onClick={() => void act("Removing…", () => remove(s.path))}>
              {sent ? "Withdraw" : "Dismiss"}
            </button>
          </>}
        </div>
      </div>
    );
  }).filter(Boolean);
  const inbox = rows(false);
  const sent = rows(true);

  return (
    <fieldset className="ac-sharing" disabled={!!busy}>
      <div className="ac-share-head">
        <h4 className="ac-h4">Library sharing</h4>
        <button className="ac-btn ac-btn-ghost ac-btn-sm" onClick={() => { setError(""); setMessage(""); setReview(null); setRefresh(n => n + 1); }}>Refresh</button>
      </div>
      {(busy || message) && <div role="status" className="ac-ok">{busy || message}</div>}
      {error && <div className="ac-error" role="alert">{error}</div>}
      {inbox.length > 0 && <><h5>Shared with you · {inbox.length}</h5>{inbox}</>}
      {!friends.length ? <p>Add a friend to exchange books, bookshelves and whole libraries.</p> :
        !shelves.length ? <p>Add a bookcase to start sharing your library.</p> :
        <details className="ac-send" open={!inbox.length}>
          <summary>Send a copy</summary>
          <label>Friend
            <select value={to?.id ?? ""} onChange={e => { setRecipient(e.target.value); setMessage(""); }}>
              <option value="">Choose a friend</option>
              {friends.map(f => <option key={f.id} value={f.id}>{f.displayName} · @{f.username}</option>)}
            </select>
          </label>
          <div className="ac-seg" role="group" aria-label="What to share">
            {(Object.keys(labels) as ShareKind[]).map(k =>
              <button key={k} className={kind === k ? "is-on" : ""} aria-pressed={kind === k} onClick={() => { setKind(k); setItem(""); setMessage(""); }}>{labels[k]}</button>)}
          </div>
          {kind !== "library" && <select aria-label={labels[kind]} value={item} onChange={e => setItem(e.target.value)}>
            <option value="">{kind === "book" ? books.length ? "Choose a book" : "No books yet" : "Choose a bookshelf"}</option>
            {shelves.map(s => kind === "shelf" ? <option key={s.id} value={s.id}>{s.title}</option> :
              <optgroup key={s.id} label={s.title}>{books.filter(b => b.shelfId === s.id).map(b => <option value={b.id} key={b.id}>{b.title}</option>)}</optgroup>)}
          </select>}
          <p>{title && <strong>{kind === "library" && `${shelves.length} ${shelves.length === 1 ? "shelf" : "shelves"} · `}{count} {count === 1 ? "book" : "books"}. </strong>}
            Includes notes, drawings and uploads. Your friend can keep and edit a copy. Up to 50 MB.</p>
          <button className="ac-btn ac-btn-primary ac-btn-block" disabled={!to || !title} onClick={() => void act("Sending…", send)}>
            {to ? "Send copy to @" + to.username : "Send copy"}
          </button>
        </details>}
      {sent.length > 0 && <><h5>Sent · {sent.length}</h5><p>Withdrawing a copy won’t erase downloads.</p>{sent}</>}
    </fieldset>
  );
}
