import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import type { Book, Page } from "./types";
import { ACCEPT, PAGE_H, PAGE_W, importFile, sanitizeHtml } from "./importers";
import { uid } from "./db";
import Ribbon from "./Ribbon";
import { Icon } from "../ui/Icon";

/** An uploaded file as the Files panel lists it: its pages, wherever they sit in the book. */
type Upload = { key: string; name: string; ids: string[]; first: number; last: number; at?: number };

function uploadsOf(pages: Page[]): Upload[] {
  const out = new Map<string, Upload>();
  let run: Upload | null = null;
  pages.forEach((p, i) => {
    if (p.source) {
      run = null;
      const u = out.get(p.source.id) ?? { key: p.source.id, name: p.source.name, ids: [], first: i, last: i, at: p.source.at };
      u.ids.push(p.id);
      u.last = i;
      out.set(u.key, u);
    } else if (p.kind !== "text") {
      // pages uploaded before files were remembered: a run of them counts as one upload
      if (!run) {
        run = { key: `old:${p.id}`, name: "", ids: [], first: i, last: i };
        out.set(run.key, run);
      }
      run.ids.push(p.id);
      run.last = i;
    } else run = null;
  });
  return [...out.values()].map((u) => (u.name ? u : { ...u, name: `Uploaded pages ${u.first + 1}–${u.last + 1}` }));
}

type VPage =
  | { kind: "title" }
  | { kind: "end" }
  | { kind: "blank" }
  | { kind: "page"; page: Page; number: number };

type Props = {
  book: Book;
  shelfTitle: string;
  onSave: (book: Book) => void;
  onClose: () => void;
  onRename: () => void;
  onDelete: () => void;
};

const FLIP_MS = 760;

export default function Reader({ book, shelfTitle, onSave, onClose, onRename, onDelete }: Props) {
  const [index, setIndex] = useState(0); // spread index (or page index in single mode)
  const [flip, setFlip] = useState<null | "next" | "prev">(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scale, setScale] = useState(1);
  const [single, setSingle] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [confirmFile, setConfirmFile] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const downOutside = useRef(false);
  const bookRef = useRef(book);
  bookRef.current = book;
  const urls = useRef(new Map<string, string>());
  const saveTimer = useRef<number | undefined>(undefined);

  // Fit the open book into the space between the header and the toolbar.
  const stageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const fit = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const narrow = vw < 760 && vh > vw;
      setSingle(narrow);
      const w = (narrow ? PAGE_W : PAGE_W * 2) + 40;
      const h = PAGE_H + 40;
      const box = stageRef.current?.getBoundingClientRect();
      const availW = box?.width || vw;
      const availH = box?.height || vh - 150;
      setScale(Math.max(0.2, Math.min((availW * 0.96) / w, (availH - 16) / h, 1.2)));
    };
    fit();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(fit) : null;
    if (stageRef.current) ro?.observe(stageRef.current);
    window.addEventListener("resize", fit);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, []);

  useEffect(
    () => () => {
      urls.current.forEach((u) => URL.revokeObjectURL(u));
      window.clearTimeout(saveTimer.current);
    },
    [],
  );

  const urlFor = useCallback((key: string, blob?: Blob) => {
    if (!blob) return "";
    let u = urls.current.get(key);
    if (!u) {
      u = URL.createObjectURL(blob);
      urls.current.set(key, u);
    }
    return u;
  }, []);

  const vpages = useMemo<VPage[]>(() => {
    const list: VPage[] = [{ kind: "title" }];
    book.pages.forEach((page, i) => list.push({ kind: "page", page, number: i + 1 }));
    list.push({ kind: "end" });
    if (!single && list.length % 2 === 1) list.push({ kind: "blank" });
    return list;
  }, [book.pages, single]);

  const per = single ? 1 : 2;
  const count = Math.ceil(vpages.length / per);
  const at = (i: number): VPage | null => (i >= 0 && i < vpages.length ? vpages[i] : null);

  useEffect(() => {
    if (index > count - 1) setIndex(Math.max(0, count - 1));
  }, [count, index]);

  const go = useCallback(
    (dir: "next" | "prev") => {
      if (flip) return;
      if (dir === "next" && index >= count - 1) return;
      if (dir === "prev" && index <= 0) return;
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (reduce) {
        setIndex((i) => i + (dir === "next" ? 1 : -1));
        return;
      }
      setFlip(dir);
      window.setTimeout(() => {
        setIndex((i) => i + (dir === "next" ? 1 : -1));
        setFlip(null);
      }, FLIP_MS);
    },
    [flip, index, count],
  );

  const jumpToPage = useCallback(
    (pageIdx: number) => {
      // pageIdx is an index into book.pages; +1 for the title page
      const v = pageIdx + 1;
      setIndex(Math.floor(v / per));
    },
    [per],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || t.tagName === "INPUT" || t.tagName === "TEXTAREA")) {
        if (e.key === "Escape") t.blur();
        return;
      }
      if (e.key === "ArrowRight") go("next");
      else if (e.key === "ArrowLeft") go("prev");
      else if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, onClose]);

  const commit = (pages: Page[]) => {
    const next = { ...bookRef.current, pages, updatedAt: Date.now() };
    bookRef.current = next;
    onSave(next);
  };

  const editText = (id: string, html: string, now = false) => {
    window.clearTimeout(saveTimer.current);
    const write = () => {
      const pages = bookRef.current.pages.map((p) => (p.id === id && p.kind === "text" ? { ...p, html } : p));
      commit(pages);
    };
    if (now) write();
    else saveTimer.current = window.setTimeout(write, 500);
  };

  const addPage = () => {
    const page: Page = { id: uid(), kind: "text", html: "" };
    const pages = [...bookRef.current.pages, page];
    commit(pages);
    setEditing(true);
    jumpToPage(pages.length - 1);
    window.setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-page-id="${page.id}"]`);
      el?.focus();
    }, 80);
  };

  const removePage = (id: string) => {
    commit(bookRef.current.pages.filter((p) => p.id !== id));
  };

  const uploads = useMemo(() => uploadsOf(book.pages), [book.pages]);
  const removeUpload = (u: Upload) => {
    const gone = new Set(u.ids);
    commit(bookRef.current.pages.filter((p) => !gone.has(p.id)));
    gone.forEach((id) => {
      for (const [k, url] of urls.current) {
        if (k === id || k.startsWith(`${id}:`)) {
          URL.revokeObjectURL(url);
          urls.current.delete(k);
        }
      }
    });
    setConfirmFile(null);
  };

  const upload = async (files: FileList | File[] | null) => {
    if (!files || !files.length) return;
    setError(null);
    const firstNew = bookRef.current.pages.length;
    try {
      for (const f of Array.from(files)) {
        setBusy(`Opening ${f.name}…`);
        const source = { id: uid(), name: f.name, at: Date.now() };
        const pages = (await importFile(f, (m) => setBusy(m))).map((p) => ({ ...p, source }));
        commit([...bookRef.current.pages, ...pages]);
      }
      jumpToPage(firstNew);
    } catch (e) {
      setError(e instanceof Error ? e.message : "That file could not be read.");
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const renderPage = (vp: VPage | null, interactive: boolean, side: "left" | "right"): ReactNode => {
    if (!vp) return <div className={`bt-paper bt-${side}`} />;
    return (
      <div className={`bt-paper bt-${side}`}>
        <PageBody
          vp={vp}
          book={book}
          shelfTitle={shelfTitle}
          editing={editing && interactive}
          urlFor={urlFor}
          onEdit={editText}
          onRemove={removePage}
          onAddPage={addPage}
          onUpload={() => fileRef.current?.click()}
          interactive={interactive}
        />
      </div>
    );
  };

  // Work out what is visible: the static pages underneath and the turning leaf.
  let staticLeft: VPage | null = null;
  let staticRight: VPage | null = null;
  let leafFront: VPage | null = null;
  let leafBack: VPage | null = null;
  if (single) {
    staticRight = at(index);
    if (flip === "next") {
      leafFront = at(index);
      staticRight = at(index + 1);
    } else if (flip === "prev") {
      leafFront = at(index - 1);
    }
  } else {
    const l = index * 2;
    staticLeft = at(l);
    staticRight = at(l + 1);
    if (flip === "next") {
      staticRight = at(l + 3);
      leafFront = at(l + 1);
      leafBack = at(l + 2);
    } else if (flip === "prev") {
      staticLeft = at(l - 2);
      leafFront = at(l);
      leafBack = at(l - 1);
    }
  }

  const pageLabel = (() => {
    if (single) {
      const vp = at(index);
      return vp?.kind === "page" ? `Page ${vp.number} of ${book.pages.length}` : vp?.kind === "title" ? "Title page" : "End";
    }
    const nums = [at(index * 2), at(index * 2 + 1)].filter((v): v is Extract<VPage, { kind: "page" }> => v?.kind === "page").map((v) => v.number);
    if (!nums.length) return index === 0 ? "Title page" : "End of the book";
    return `${nums.length === 2 ? `Pages ${nums[0]}–${nums[1]}` : `Page ${nums[0]}`} of ${book.pages.length}`;
  })();

  const coverStyle = { ["--book-color" as string]: book.color };

  // A click on the room around the book (not a drag that started on a page) puts the book back.
  const isOutside = (t: EventTarget | null) => t instanceof HTMLElement && t.dataset.outside !== undefined;
  const onRootPointerDown = (e: PointerEvent) => {
    downOutside.current = isOutside(e.target);
  };
  const onRootClick = (e: MouseEvent) => {
    if (downOutside.current && isOutside(e.target) && !busy && !flip) onClose();
    downOutside.current = false;
  };
  const w = single ? PAGE_W : PAGE_W * 2;

  return (
    <div
      className={`bt-reader ${editing ? "has-ribbon" : ""}`}
      role="dialog"
      aria-label={`Reading ${book.title}`}
      data-outside=""
      onPointerDown={onRootPointerDown}
      onClick={onRootClick}
    >
      <header className="bt-reader-head" data-outside="">
        <button className="bt-back" onClick={onClose} title="Or click anywhere outside the book">
          <span aria-hidden>←</span> Back to the shelf
        </button>
        <div className="bt-reader-title">
          <span className="bt-reader-shelf">{shelfTitle}</span>
          <h2>{book.title}</h2>
        </div>
        <div className="bt-reader-meta">
          <div className="bt-files-wrap">
            <button
              className={`bt-linkish ${filesOpen ? "is-on" : ""}`}
              onClick={() => {
                setFilesOpen((o) => !o);
                setConfirmFile(null);
              }}
              aria-expanded={filesOpen}
            >
              Files{uploads.length ? ` (${uploads.length})` : ""}
            </button>
            {filesOpen && (
              <div className="bt-files" role="dialog" aria-label="Uploaded files">
                <header>
                  <strong>Uploaded files</strong>
                  <button className="ac-x" onClick={() => setFilesOpen(false)} aria-label="Close">
                    ×
                  </button>
                </header>
                {uploads.length === 0 ? (
                  <p className="bt-files-empty">Nothing uploaded to this book yet. Files you upload are listed here, so you can remove them again.</p>
                ) : (
                  <ul>
                    {uploads.map((u) => (
                      <li key={u.key} className={confirmFile === u.key ? "is-confirm" : ""}>
                        <span className="bt-file-ico" aria-hidden>
                          {fileIcon(u.name)}
                        </span>
                        <button className="bt-file-main" onClick={() => jumpToPage(u.first)} title="Go to its first page">
                          <span className="bt-file-name">{u.name}</span>
                          <span className="bt-file-meta">
                            {u.ids.length} {u.ids.length === 1 ? "page" : "pages"} · p. {u.first + 1}
                            {u.last > u.first ? `–${u.last + 1}` : ""}
                            {u.at ? ` · ${new Date(u.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : ""}
                          </span>
                        </button>
                        {confirmFile === u.key ? (
                          <span className="bt-file-confirm">
                            <button className="ac-btn ac-btn-ghost ac-btn-sm" onClick={() => setConfirmFile(null)}>
                              Keep
                            </button>
                            <button className="ac-btn ac-btn-danger ac-btn-sm" onClick={() => removeUpload(u)}>
                              Delete {u.ids.length} {u.ids.length === 1 ? "page" : "pages"}
                            </button>
                          </span>
                        ) : (
                          <button className="bt-file-del" onClick={() => setConfirmFile(u.key)} aria-label={`Delete ${u.name}`} title="Delete this file">
                            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
                              <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
                            </svg>
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
          <button className="bt-linkish" onClick={onRename}>
            Rename
          </button>
          <button className="bt-linkish bt-danger" onClick={onDelete}>
            Remove book
          </button>
        </div>
      </header>

      {editing && <Ribbon />}

      <div
        ref={stageRef}
        className={`bt-book-stage ${dragOver ? "is-drop" : ""}`}
        data-outside=""
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          void upload(e.dataTransfer.files);
        }}
      >
        <div className="bt-book-scale" style={{ transform: `translate(-50%, -50%) scale(${scale})` }} data-outside="">
          <div className={`bt-book ${single ? "is-single" : ""}`} style={{ ...coverStyle, width: w + 40, height: PAGE_H + 40 }}>
            <div className="bt-cover" />
            <div className="bt-pages" style={{ width: w, height: PAGE_H }}>
              {!single && renderPage(staticLeft, !flip, "left")}
              {renderPage(staticRight, !flip, "right")}
              {!single && <div className="bt-gutter" />}
              {flip && (
                <div className={`bt-leaf bt-leaf-${flip} ${single ? "is-single" : ""}`} style={{ animationDuration: `${FLIP_MS}ms` }}>
                  <div className="bt-face bt-front">{renderPage(leafFront, false, flip === "next" ? "right" : single ? "right" : "left")}</div>
                  {!single && <div className="bt-face bt-verso">{renderPage(leafBack, false, flip === "next" ? "left" : "right")}</div>}
                  <div className="bt-leaf-shade" />
                </div>
              )}
              {index > 0 && !flip && (
                <button className="bt-corner bt-corner-left" aria-label="Previous page" onClick={() => go("prev")} />
              )}
              {index < count - 1 && !flip && (
                <button className="bt-corner bt-corner-right" aria-label="Next page" onClick={() => go("next")} />
              )}
              {busy && (
                <div className="bt-binding">
                  <div className="bt-quill" aria-hidden />
                  <p>{busy}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <footer className="bt-reader-bar" data-outside="">
        <div className="bt-pager" data-outside="">
          <button className="bt-turn" onClick={() => go("prev")} disabled={index === 0 || !!flip} aria-label="Previous page">
            ‹
          </button>
          <span className="bt-page-label">{pageLabel}</span>
          <button className="bt-turn" onClick={() => go("next")} disabled={index >= count - 1 || !!flip} aria-label="Next page">
            ›
          </button>
        </div>
        <div className="bt-tools" data-outside="">
          <button className={`bt-pen ${editing ? "is-on" : ""}`} onClick={() => setEditing((e) => !e)}>
            <Icon name="quill" size={22} /> {editing ? "Done writing" : "Write"}
          </button>
          <button className="bt-blank-page" onClick={addPage}>
            <span aria-hidden>＋</span> New page
          </button>
          <button className="bt-upload" onClick={() => fileRef.current?.click()} disabled={!!busy}>
            <Icon name="upload" size={22} /> Upload material
          </button>
          <input
            ref={fileRef}
            type="file"
            accept={ACCEPT}
            multiple
            hidden
            onChange={(e) => void upload(e.target.files)}
          />
        </div>
      </footer>
      {error && (
        <div className="bt-toast" role="alert" onClick={() => setError(null)}>
          {error}
        </div>
      )}
    </div>
  );
}

function PageBody(props: {
  vp: VPage;
  book: Book;
  shelfTitle: string;
  editing: boolean;
  interactive: boolean;
  urlFor: (key: string, blob?: Blob) => string;
  onEdit: (id: string, html: string, now?: boolean) => void;
  onRemove: (id: string) => void;
  onAddPage: () => void;
  onUpload: () => void;
}) {
  const { vp, book, shelfTitle, editing, interactive, urlFor, onEdit, onRemove, onAddPage, onUpload } = props;

  if (vp.kind === "title") {
    return (
      <div className="bt-titlepage">
        <span className="bt-ex-libris">Ex libris · {shelfTitle}</span>
        <div className="bt-fleuron" aria-hidden>❦</div>
        <h1>{book.title}</h1>
        <div className="bt-rule" aria-hidden />
        <p className="bt-title-sub">
          {book.pages.length === 0
            ? "An empty book, waiting for its first page."
            : `${book.pages.length} ${book.pages.length === 1 ? "page" : "pages"} of study material`}
        </p>
        <p className="bt-title-date">Bound {new Date(book.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}</p>
      </div>
    );
  }
  if (vp.kind === "blank") return <div className="bt-blankpage" />;
  if (vp.kind === "end") {
    return (
      <div className="bt-endpage">
        <div className="bt-fleuron" aria-hidden>❧</div>
        <h3>{book.pages.length ? "The end, for now" : "This book is empty"}</h3>
        <p>Write a page in your own words, or upload a presentation, worksheet or textbook and it will be bound in here.</p>
        {interactive && (
          <div className="bt-end-actions">
            <button className="bt-end-write" onClick={onAddPage}>
              Write a page
            </button>
            <button className="bt-end-upload" onClick={onUpload}>
              Upload material
            </button>
          </div>
        )}
        <p className="bt-end-hint">PDF · PowerPoint (.pptx) · Word (.docx) · images · text</p>
      </div>
    );
  }

  const p = vp.page;
  const remove =
    editing && interactive ? (
      <button className="bt-remove-page" onClick={() => onRemove(p.id)} title="Remove this page">
        Remove page
      </button>
    ) : null;

  let body: ReactNode;
  if (p.kind === "text") {
    body = (
      <EditableText key={p.id} id={p.id} html={p.html} editing={editing && interactive} onEdit={onEdit} />
    );
  } else if (p.kind === "image") {
    body = (
      <figure className="bt-image-page">
        <img src={urlFor(p.id, p.blob)} alt={p.caption ?? `Page ${vp.number}`} draggable={false} />
        {p.caption && <figcaption>{p.caption}</figcaption>}
      </figure>
    );
  } else if (p.kind === "handout") {
    body = (
      <div className={`bt-handout n-${p.items.length}`}>
        {p.items.map((it, i) => (
          <figure key={i} className="bt-handout-item">
            <div className="bt-handout-frame">
              <img src={urlFor(`${p.id}:${i}`, it.blob)} alt={it.label ?? ""} draggable={false} />
            </div>
            {it.label && <figcaption>{it.label}</figcaption>}
            {it.notes && <p className="bt-handout-notes">{it.notes}</p>}
          </figure>
        ))}
      </div>
    );
  } else {
    body = (
      <div className="bt-slide-page">
        {p.number && <span className="bt-slide-no">Slide {p.number}</span>}
        {p.title && <h2>{p.title}</h2>}
        {p.bullets.length > 0 && (
          <ul>
            {p.bullets.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
        )}
        {p.blob && <img src={urlFor(p.id, p.blob)} alt="" draggable={false} />}
      </div>
    );
  }
  return (
    <>
      {remove}
      {body}
      <span className="bt-folio">{vp.number}</span>
    </>
  );
}

function EditableText({
  id,
  html,
  editing,
  onEdit,
}: {
  id: string;
  html: string;
  editing: boolean;
  onEdit: (id: string, html: string, now?: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.innerHTML = html;
    // only on mount: afterwards the DOM is the source of truth while typing
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      ref={ref}
      data-page-id={id}
      className={`bt-page-content ${editing ? "is-editing" : ""} ${!html && !editing ? "is-empty" : ""}`}
      contentEditable={editing}
      suppressContentEditableWarning
      data-placeholder="Start writing…"
      onInput={(e) => onEdit(id, sanitizeHtml((e.currentTarget as HTMLDivElement).innerHTML, true))}
      onBlur={(e) => onEdit(id, sanitizeHtml((e.currentTarget as HTMLDivElement).innerHTML, true), true)}
      onPaste={(e) => {
        e.preventDefault();
        // keep the formatting of text copied from Word or the web, without anything that could run
        const html = e.clipboardData.getData("text/html");
        if (html) document.execCommand("insertHTML", false, sanitizeHtml(html.replace(/<!--[\s\S]*?-->/g, ""), true));
        else document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
      }}
    />
  );
}

function fileIcon(name: string) {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf") return "PDF";
  if (ext === "pptx" || ext === "ppt") return "PPT";
  if (ext === "docx" || ext === "doc") return "DOC";
  if (["png", "jpg", "jpeg", "gif", "webp", "heic"].includes(ext)) return "IMG";
  if (["txt", "md"].includes(ext)) return "TXT";
  return "FILE";
}
