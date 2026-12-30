import { useEffect, useRef, useState, type FormEvent } from "react";
import { ACCEPT, importFile } from "./importers";
import { pageLimit, type Limits } from "./limits";
import { uid } from "./db";
import { MAX_BOOKS_PER_SHELF } from "./topics";
import type { Book, Page, Shelf } from "./types";

type Props = {
  shelves: Shelf[];
  books: Book[];
  limits: Limits;
  /** Files dropped on the room, if any. */
  files?: File[];
  /** The bookcase to suggest (the one on show). */
  shelfId?: string;
  onCreate: (shelfId: string, title: string, pages: Page[]) => Promise<void>;
  onNewShelf: () => void;
  onPlan: () => void;
  onClose: () => void;
};

const coarse = () => typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;

/** "chapter_3-optics.pdf" → "Chapter 3 optics"; several photos → "Photos, 30 Dec". */
export function titleFor(files: File[]) {
  if (!files.length) return "";
  const allPhotos = files.every((f) => f.type.startsWith("image/"));
  if (files.length > 1 && allPhotos) return `Photos, ${new Date().toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
  const base = files[0].name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if (/^(img|image|photo|dsc|pxl|screenshot)\s?\d/i.test(base)) return `Photo, ${new Date().toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
  const t = base.charAt(0).toUpperCase() + base.slice(1);
  return t.slice(0, 80);
}

/**
 * Make a new book straight from files: a PDF, slides, a Word document, or
 * photos of notes (taken with the phone's camera, too). Pick the bookcase,
 * check the title, and the book is bound and opened.
 */
export default function ImportDialog({ shelves, books, limits, files: dropped, shelfId, onCreate, onNewShelf, onPlan, onClose }: Props) {
  const named = shelves.filter((s) => s.title);
  const used = (id: string) => books.filter((b) => b.shelfId === id).length;
  const hasRoom = (id: string) => used(id) < Math.min(limits.books, MAX_BOOKS_PER_SHELF);
  const firstOpen = (shelfId && named.some((s) => s.id === shelfId) ? shelfId : undefined) ?? named.find((s) => hasRoom(s.id))?.id ?? named[0]?.id ?? "";

  const [files, setFiles] = useState<File[]>(dropped ?? []);
  const [target, setTarget] = useState(firstOpen);
  const [title, setTitle] = useState(titleFor(dropped ?? []));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [limitMsg, setLimitMsg] = useState<string | null>(null);
  const pickRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (files.length) titleRef.current?.select();
  }, [files.length]);

  const choose = (list: FileList | null, add = false) => {
    if (!list?.length) return;
    const next = add ? [...files, ...Array.from(list)] : Array.from(list);
    setFiles(next);
    setTitle(titleFor(next));
    setError(null);
    setLimitMsg(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!files.length || !target || !title.trim() || busy) return;
    if (!hasRoom(target)) {
      setLimitMsg(`That bookcase is full (${used(target)} books). Choose another one${limits.books < MAX_BOOKS_PER_SHELF ? ", or see Pro for more books per shelf" : ""}.`);
      return;
    }
    setError(null);
    setLimitMsg(null);
    try {
      const pages: Page[] = [];
      for (const f of files) {
        setBusy(`Opening ${f.name}…`);
        const source = { id: uid(), name: f.name, at: Date.now() };
        pages.push(...(await importFile(f, (m) => setBusy(m))).map((p) => ({ ...p, source })));
      }
      const tooMany = pageLimit(0, pages.length, limits);
      if (tooMany) {
        setLimitMsg(`This makes ${pages.length} pages. ${tooMany}`);
        return;
      }
      setBusy("Binding the book…");
      await onCreate(target, title.trim().slice(0, 80), pages);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That file could not be read.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="ac-modal-wrap ac-auth-wrap" onClick={() => !busy && onClose()}>
      <form
        className="ac-auth bt-import"
        role="dialog"
        aria-modal
        aria-labelledby="bt-import-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape" && !busy) onClose();
        }}
        onSubmit={submit}
      >
        <h2 id="bt-import-title">Make a book from a file</h2>
        <p className="ac-auth-sub">A PDF, slides (.pptx), a Word document, text, or photos of your notes. Each becomes the pages of a new book.</p>

        {named.length === 0 ? (
          <>
            <p className="ac-auth-note">First add a bookcase and give it a name, so the new book has somewhere to go.</p>
            <button type="button" className="ac-auth-primary" onClick={onNewShelf}>
              Add a bookcase
            </button>
          </>
        ) : (
          <>
            <div className="bt-import-files">
              {files.length ? (
                <ul>
                  {files.map((f, i) => (
                    <li key={`${f.name}-${i}`}>
                      <span className="bt-import-name">{f.name}</span>
                      <span className="bt-import-size">{size(f.size)}</span>
                      <button
                        type="button"
                        className="bt-import-x"
                        aria-label={`Remove ${f.name}`}
                        disabled={!!busy}
                        onClick={() => {
                          const next = files.filter((_, k) => k !== i);
                          setFiles(next);
                          setTitle(titleFor(next));
                        }}
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="bt-import-empty">No file chosen yet.</p>
              )}
              <div className="bt-import-pick">
                <button type="button" className="ac-auth-secondary" onClick={() => pickRef.current?.click()} disabled={!!busy}>
                  {files.length ? "Add more files" : "Choose files"}
                </button>
                {coarse() && (
                  <button type="button" className="ac-auth-secondary" onClick={() => cameraRef.current?.click()} disabled={!!busy}>
                    Take a photo
                  </button>
                )}
              </div>
              <input ref={pickRef} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { choose(e.target.files, files.length > 0); e.target.value = ""; }} />
              <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { choose(e.target.files, true); e.target.value = ""; }} />
            </div>

            <label className="ac-field">
              <span>Bookcase</span>
              <select value={target} onChange={(e) => setTarget(e.target.value)} disabled={!!busy}>
                {named.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title}
                    {hasRoom(s.id) ? "" : " (full)"}
                  </option>
                ))}
              </select>
            </label>
            <label className="ac-field">
              <span>Book title</span>
              <input ref={titleRef} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="Optics, chapter 3" disabled={!!busy} />
            </label>

            {busy && (
              <p className="bt-import-busy" role="status">
                <span className="ac-spin" aria-hidden /> {busy}
              </p>
            )}
            {error && (
              <p className="ac-auth-error" role="alert">
                {error}
              </p>
            )}
            {limitMsg && (
              <div className="bt-import-limit" role="alert">
                <p>{limitMsg}</p>
                {limits.pages !== Infinity && (
                  <button type="button" className="ac-btn ac-btn-soft ac-btn-sm" onClick={onPlan}>
                    See Pro
                  </button>
                )}
              </div>
            )}

            <div className="ac-confirm-actions">
              <button type="button" className="ac-auth-secondary" onClick={onClose} disabled={!!busy}>
                Cancel
              </button>
              <button type="submit" className="ac-auth-primary" disabled={!files.length || !title.trim() || !target || !!busy}>
                Make the book
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}

function size(n: number) {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
