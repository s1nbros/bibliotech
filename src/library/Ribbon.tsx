import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";

/**
 * A Word-style formatting ribbon for the pages being written.
 * It works on whichever page the reader last clicked into, through the browser's editing commands.
 */

const FONTS: [string, string][] = [
  ["Crimson Pro", '"Crimson Pro", Georgia, serif'],
  ["Cormorant Garamond", '"Cormorant Garamond", Georgia, serif'],
  ["Inter", "Inter, system-ui, sans-serif"],
  ["Georgia", "Georgia, serif"],
  ["Times New Roman", '"Times New Roman", Times, serif'],
  ["Arial", "Arial, Helvetica, sans-serif"],
  ["Verdana", "Verdana, Geneva, sans-serif"],
  ["Trebuchet MS", '"Trebuchet MS", sans-serif'],
  ["Courier New", '"Courier New", monospace'],
];
const SIZES = [10, 11, 12, 13, 14, 16, 18, 19, 20, 22, 24, 28, 32, 36, 42, 48, 60, 72];
const STYLES: [string, string][] = [
  ["p", "Normal"],
  ["h1", "Title"],
  ["h2", "Heading 1"],
  ["h3", "Heading 2"],
  ["h4", "Heading 3"],
  ["blockquote", "Quote"],
  ["pre", "Code"],
];
const INK = ["#2b2118", "#5b4636", "#8a8a8a", "#b3261e", "#d9480f", "#b7791f", "#1f7a4a", "#1c6bb0", "#5b3cc4", "#a61e75"];
const MARKS = ["#fff176", "#ffd59a", "#c8f7c5", "#bde3ff", "#f3c4ff", "#ffc9c9"];

type State = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  sup: boolean;
  sub: boolean;
  ul: boolean;
  ol: boolean;
  align: "left" | "center" | "right" | "justify";
  block: string;
  font: string;
  size: number;
  words: number;
  chars: number;
};

const EMPTY: State = {
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  sup: false,
  sub: false,
  ul: false,
  ol: false,
  align: "justify",
  block: "p",
  font: "Crimson Pro",
  size: 19,
  words: 0,
  chars: 0,
};

const EDITOR = ".bt-page-content.is-editing";

function exec(cmd: string, value?: string, css = false) {
  document.execCommand("styleWithCSS", false, css ? "true" : "false");
  return document.execCommand(cmd, false, value);
}

function q(cmd: string) {
  try {
    return document.queryCommandState(cmd);
  } catch {
    return false;
  }
}

export default function Ribbon() {
  const editor = useRef<HTMLElement | null>(null);
  const range = useRef<Range | null>(null);
  const [st, setSt] = useState<State>(EMPTY);
  const [has, setHas] = useState(false);
  const [pop, setPop] = useState<null | "ink" | "mark" | "link" | "table">(null);
  const [link, setLink] = useState("");
  const [grid, setGrid] = useState<[number, number]>([0, 0]);
  const picRef = useRef<HTMLInputElement>(null);

  const read = useCallback(() => {
    const ed = editor.current;
    if (!ed || !ed.isConnected) {
      setHas(false);
      return;
    }
    const sel = window.getSelection();
    let node: Node | null = sel && sel.rangeCount ? sel.getRangeAt(0).startContainer : null;
    if (node && !ed.contains(node)) node = null;
    const el = (node?.nodeType === 1 ? (node as Element) : node?.parentElement) ?? ed;
    const cs = getComputedStyle(el);
    const fam = cs.fontFamily.split(",")[0].replace(/["']/g, "").trim();
    let block = "p";
    for (let p: Element | null = el; p && p !== ed; p = p.parentElement) {
      const t = p.tagName.toLowerCase();
      if (["p", "h1", "h2", "h3", "h4", "blockquote", "pre"].includes(t)) {
        block = t;
        break;
      }
    }
    const ta = cs.textAlign;
    const text = ed.innerText.trim();
    setSt({
      bold: q("bold"),
      italic: q("italic"),
      underline: q("underline"),
      strike: q("strikeThrough"),
      sup: q("superscript"),
      sub: q("subscript"),
      ul: q("insertUnorderedList"),
      ol: q("insertOrderedList"),
      align: ta === "center" ? "center" : ta === "right" || ta === "end" ? "right" : ta === "justify" ? "justify" : "left",
      block,
      font: FONTS.find(([n]) => n.toLowerCase() === fam.toLowerCase())?.[0] ?? fam,
      size: Math.round(parseFloat(cs.fontSize)) || 19,
      words: text ? text.split(/\s+/).length : 0,
      chars: text.length,
    });
    setHas(true);
  }, []);

  // follow the page being written and the caret inside it
  useEffect(() => {
    const onFocus = (e: FocusEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.matches?.(EDITOR)) {
        editor.current = t;
        read();
      }
    };
    const onSel = () => {
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      const r = sel.getRangeAt(0);
      const host = (r.startContainer.nodeType === 1 ? (r.startContainer as Element) : r.startContainer.parentElement)?.closest(EDITOR);
      if (!host) return;
      editor.current = host as HTMLElement;
      range.current = r.cloneRange();
      read();
    };
    document.addEventListener("focusin", onFocus);
    document.addEventListener("selectionchange", onSel);
    // Enter starts a new <p>, as in a word processor, not a <div>
    document.execCommand("defaultParagraphSeparator", false, "p");
    // start on the first page on show, so the ribbon works straight away
    const first = document.querySelector<HTMLElement>(EDITOR);
    if (first) {
      editor.current = first;
      read();
    }
    return () => {
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("selectionchange", onSel);
    };
  }, [read]);

  /** Puts the caret back where it was before a menu or a picker took the focus. */
  const restore = () => {
    let ed = editor.current;
    if (!ed || !ed.isConnected) {
      ed = document.querySelector<HTMLElement>(EDITOR);
      editor.current = ed;
      range.current = null;
    }
    if (!ed) return null;
    ed.focus({ preventScroll: true });
    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      if (range.current && ed.contains(range.current.startContainer)) sel.addRange(range.current);
      else {
        const r = document.createRange();
        r.selectNodeContents(ed);
        r.collapse(false);
        sel.addRange(r);
      }
    }
    return ed;
  };

  const changed = (ed: HTMLElement) => {
    tidy(ed);
    ed.dispatchEvent(new Event("input", { bubbles: true }));
    const sel = window.getSelection();
    if (sel && sel.rangeCount) range.current = sel.getRangeAt(0).cloneRange();
    read();
  };

  const run = (cmd: string, value?: string, css = false) => {
    const ed = restore();
    if (!ed) return;
    exec(cmd, value, css);
    changed(ed);
  };

  const setSize = (px: number) => {
    const ed = restore();
    if (!ed) return;
    exec("fontSize", "7");
    ed.querySelectorAll('font[size="7"]').forEach((f) => {
      const span = document.createElement("span");
      span.style.fontSize = `${px}px`;
      while (f.firstChild) span.appendChild(f.firstChild);
      span.querySelectorAll<HTMLElement>("[style]").forEach((inner) => (inner.style.fontSize = ""));
      f.replaceWith(span);
      const sel = window.getSelection();
      if (sel) {
        const r = document.createRange();
        r.selectNodeContents(span);
        sel.removeAllRanges();
        sel.addRange(r);
      }
    });
    changed(ed);
  };

  const insertTable = (rows: number, cols: number) => {
    setPop(null);
    const ed = restore();
    if (!ed) return;
    const table = document.createElement("table");
    const body = table.createTBody();
    for (let r = 0; r < rows; r++) {
      const tr = body.insertRow();
      for (let c = 0; c < cols; c++) tr.insertCell().appendChild(document.createElement("br"));
    }
    const after = document.createElement("p");
    after.appendChild(document.createElement("br"));
    // the block the caret is in: an empty one is replaced, otherwise the table goes after it
    const sel = window.getSelection();
    let block: Node | null = sel && sel.rangeCount ? sel.getRangeAt(0).startContainer : null;
    while (block && block.parentNode !== ed) block = block.parentNode;
    if (block && block.parentNode === ed) {
      const empty = !(block.textContent ?? "").trim() && !(block as Element).querySelector?.("img,table,hr");
      if (empty) (block as Element).replaceWith(table, after);
      else ed.insertBefore(after, block.nextSibling), ed.insertBefore(table, after);
    } else ed.append(table, after);
    const cell = table.rows[0].cells[0];
    if (sel) {
      const r = document.createRange();
      r.selectNodeContents(cell);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    changed(ed);
  };

  const insertPicture = async (file: File | undefined) => {
    if (!file || !file.type.startsWith("image/")) return;
    const url = await new Promise<string>((res, rej) => {
      const img = new Image();
      const src = URL.createObjectURL(file);
      img.onload = () => {
        const scale = Math.min(1, 860 / img.naturalWidth);
        const c = document.createElement("canvas");
        c.width = Math.round(img.naturalWidth * scale);
        c.height = Math.round(img.naturalHeight * scale);
        c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(src);
        res(c.toDataURL(file.type === "image/png" ? "image/png" : "image/jpeg", 0.85));
      };
      img.onerror = () => rej(new Error("That picture could not be opened."));
      img.src = src;
    }).catch(() => "");
    if (url) run("insertImage", url);
    if (picRef.current) picRef.current.value = "";
  };

  const applyLink = () => {
    const raw = link.trim();
    setPop(null);
    if (!raw) return;
    const href = /^(https?:|mailto:)/i.test(raw) ? raw : `https://${raw}`;
    const ed = restore();
    if (!ed) return;
    const sel = window.getSelection();
    if (sel && sel.isCollapsed) {
      const a = document.createElement("a");
      a.href = href;
      a.textContent = raw;
      exec("insertHTML", a.outerHTML);
    } else exec("createLink", href);
    changed(ed);
  };

  const clearAll = () => {
    const ed = restore();
    if (!ed) return;
    exec("removeFormat");
    exec("unlink");
    exec("formatBlock", "<p>");
    changed(ed);
  };

  // close the pop-overs on an outside click
  const ribbonRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pop) return;
    const off = (e: PointerEvent) => {
      if (!ribbonRef.current?.contains(e.target as Node)) setPop(null);
    };
    window.addEventListener("pointerdown", off);
    return () => window.removeEventListener("pointerdown", off);
  }, [pop]);

  const sizes = SIZES.includes(st.size) ? SIZES : [...SIZES, st.size].sort((a, b) => a - b);
  /** The native colour picker reports its choice when it closes. */
  const picker = (cmd: string) => (el: HTMLInputElement | null) => {
    if (!el || el.dataset.wired) return;
    el.dataset.wired = "1";
    el.addEventListener("change", () => {
      setPop(null);
      run(cmd, el.value, true);
    });
  };

  return (
    <div className="rb" ref={ribbonRef}>
      <div className="rb-row">
        <div className="rb-group" aria-label="History">
          <RB disabled={!has} title="Undo (Ctrl+Z)" onClick={() => run("undo")}>
            <Icon d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />
          </RB>
          <RB disabled={!has} title="Redo (Ctrl+Y)" onClick={() => run("redo")}>
            <Icon d="m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" />
          </RB>
        </div>

        <div className="rb-group" aria-label="Style">
          <select
            className="rb-select rb-style"
            value={st.block}
            disabled={!has}
            title="Paragraph style"
            onChange={(e) => run("formatBlock", `<${e.target.value}>`)}
          >
            {STYLES.map(([v, n]) => (
              <option key={v} value={v}>
                {n}
              </option>
            ))}
          </select>
        </div>

        <div className="rb-group" aria-label="Font">
          <select
            className="rb-select rb-font"
            value={FONTS.some(([n]) => n === st.font) ? st.font : ""}
            disabled={!has}
            title="Font"
            onChange={(e) => {
              const f = FONTS.find(([n]) => n === e.target.value);
              if (f) run("fontName", f[1], true);
            }}
            style={{ fontFamily: FONTS.find(([n]) => n === st.font)?.[1] }}
          >
            {!FONTS.some(([n]) => n === st.font) && <option value="">{st.font}</option>}
            {FONTS.map(([n, css]) => (
              <option key={n} value={n} style={{ fontFamily: css }}>
                {n}
              </option>
            ))}
          </select>
          <select
            className="rb-select rb-size"
            value={st.size}
            disabled={!has}
            title="Font size"
            onChange={(e) => setSize(Number(e.target.value))}
          >
            {sizes.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <RB disabled={!has} title="Bigger" onClick={() => setSize(SIZES.find((s) => s > st.size) ?? st.size + 6)}>
            <span className="rb-txt">A<sup>+</sup></span>
          </RB>
          <RB disabled={!has} title="Smaller" onClick={() => setSize([...SIZES].reverse().find((s) => s < st.size) ?? Math.max(8, st.size - 2))}>
            <span className="rb-txt rb-small">A<sup>−</sup></span>
          </RB>
        </div>

        <div className="rb-group" aria-label="Character">
          <RB disabled={!has} title="Bold (Ctrl+B)" on={st.bold} onClick={() => run("bold")}>
            <b className="rb-txt">B</b>
          </RB>
          <RB disabled={!has} title="Italic (Ctrl+I)" on={st.italic} onClick={() => run("italic")}>
            <i className="rb-txt rb-serif">I</i>
          </RB>
          <RB disabled={!has} title="Underline (Ctrl+U)" on={st.underline} onClick={() => run("underline")}>
            <u className="rb-txt">U</u>
          </RB>
          <RB disabled={!has} title="Strikethrough" on={st.strike} onClick={() => run("strikeThrough")}>
            <s className="rb-txt">S</s>
          </RB>
          <RB disabled={!has} title="Superscript" on={st.sup} onClick={() => run("superscript")}>
            <span className="rb-txt">
              x<sup>2</sup>
            </span>
          </RB>
          <RB disabled={!has} title="Subscript" on={st.sub} onClick={() => run("subscript")}>
            <span className="rb-txt">
              x<sub>2</sub>
            </span>
          </RB>
          <div className="rb-pop-wrap">
            <RB disabled={!has} title="Text colour" on={pop === "ink"} onClick={() => setPop(pop === "ink" ? null : "ink")}>
              <span className="rb-txt rb-ink">A</span>
            </RB>
            {pop === "ink" && (
              <div className="rb-pop rb-swatches" onMouseDown={keep}>
                {INK.map((c) => (
                  <button key={c} type="button" style={{ background: c }} title={c} onClick={() => (setPop(null), run("foreColor", c, true))} />
                ))}
                <label className="rb-custom" title="Any colour">
                  <input type="color" ref={picker("foreColor")} />
                  Custom…
                </label>
              </div>
            )}
          </div>
          <div className="rb-pop-wrap">
            <RB disabled={!has} title="Highlight" on={pop === "mark"} onClick={() => setPop(pop === "mark" ? null : "mark")}>
              <Icon d="m9 11-6 6v3h3l6-6M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />
            </RB>
            {pop === "mark" && (
              <div className="rb-pop rb-swatches" onMouseDown={keep}>
                {MARKS.map((c) => (
                  <button key={c} type="button" style={{ background: c }} title={c} onClick={() => (setPop(null), run("hiliteColor", c, true))} />
                ))}
                <button type="button" className="rb-none" title="No highlight" onClick={() => (setPop(null), run("hiliteColor", "transparent", true))}>
                  ⊘
                </button>
              </div>
            )}
          </div>
          <RB disabled={!has} title="Clear formatting" onClick={clearAll}>
            <Icon d="M4 7V4h16v3M9 20h6M12 4 9 20M3 21 21 3" />
          </RB>
        </div>

        <div className="rb-group" aria-label="Paragraph">
          <RB disabled={!has} title="Bulleted list" on={st.ul} onClick={() => run("insertUnorderedList")}>
            <Icon d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />
          </RB>
          <RB disabled={!has} title="Numbered list" on={st.ol} onClick={() => run("insertOrderedList")}>
            <Icon d="M10 6h10M10 12h10M10 18h10M4 4h1v4M4 8h2M4 14h2l-2 3h2" />
          </RB>
          <RB disabled={!has} title="Decrease indent" onClick={() => run("outdent", undefined, true)}>
            <Icon d="M21 5H3M21 19H3M21 12h-9M7 9l-3 3 3 3" />
          </RB>
          <RB disabled={!has} title="Increase indent" onClick={() => run("indent", undefined, true)}>
            <Icon d="M21 5H3M21 19H3M21 12h-9M4 9l3 3-3 3" />
          </RB>
          <RB disabled={!has} title="Align left" on={st.align === "left"} onClick={() => run("justifyLeft", undefined, true)}>
            <Icon d="M3 5h18M3 10h12M3 15h18M3 20h12" />
          </RB>
          <RB disabled={!has} title="Centre" on={st.align === "center"} onClick={() => run("justifyCenter", undefined, true)}>
            <Icon d="M3 5h18M6 10h12M3 15h18M6 20h12" />
          </RB>
          <RB disabled={!has} title="Align right" on={st.align === "right"} onClick={() => run("justifyRight", undefined, true)}>
            <Icon d="M3 5h18M9 10h12M3 15h18M9 20h12" />
          </RB>
          <RB disabled={!has} title="Justify" on={st.align === "justify"} onClick={() => run("justifyFull", undefined, true)}>
            <Icon d="M3 5h18M3 10h18M3 15h18M3 20h18" />
          </RB>
        </div>

        <div className="rb-group" aria-label="Insert">
          <div className="rb-pop-wrap">
            <RB disabled={!has} title="Insert link" on={pop === "link"} onClick={() => (setLink(""), setPop(pop === "link" ? null : "link"))}>
              <Icon d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
            </RB>
            {pop === "link" && (
              <form
                className="rb-pop rb-link"
                onSubmit={(e) => {
                  e.preventDefault();
                  applyLink();
                }}
              >
                <input autoFocus value={link} onChange={(e) => setLink(e.target.value)} placeholder="Paste or type a web address" aria-label="Link address" />
                <button type="submit" className="ac-btn ac-btn-primary ac-btn-sm">
                  Link
                </button>
                <button type="button" className="ac-btn ac-btn-ghost ac-btn-sm" onClick={() => (setPop(null), run("unlink"))}>
                  Remove
                </button>
              </form>
            )}
          </div>
          <div className="rb-pop-wrap">
            <RB disabled={!has} title="Insert table" on={pop === "table"} onClick={() => (setGrid([0, 0]), setPop(pop === "table" ? null : "table"))}>
              <Icon d="M3 4h18v16H3zM3 10h18M3 15h18M9 4v16M15 4v16" />
            </RB>
            {pop === "table" && (
              <div className="rb-pop rb-grid" onMouseDown={keep} onMouseLeave={() => setGrid([0, 0])}>
                <div className="rb-grid-cells">
                  {Array.from({ length: 6 * 6 }, (_, i) => {
                    const r = Math.floor(i / 6) + 1;
                    const c = (i % 6) + 1;
                    return (
                      <button
                        key={i}
                        type="button"
                        className={r <= grid[0] && c <= grid[1] ? "is-on" : ""}
                        onMouseEnter={() => setGrid([r, c])}
                        onFocus={() => setGrid([r, c])}
                        onClick={() => insertTable(r, c)}
                        aria-label={`${r} by ${c} table`}
                      />
                    );
                  })}
                </div>
                <span>{grid[0] ? `${grid[0]} × ${grid[1]} table` : "Pick a size"}</span>
              </div>
            )}
          </div>
          <RB disabled={!has} title="Insert picture" onClick={() => picRef.current?.click()}>
            <Icon d="M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M15.5 9.5h.01" />
          </RB>
          <input ref={picRef} type="file" accept="image/*" hidden onChange={(e) => void insertPicture(e.target.files?.[0])} />
          <RB disabled={!has} title="Horizontal line" onClick={() => run("insertHorizontalRule")}>
            <Icon d="M3 12h18M7 7h10M7 17h10" />
          </RB>
        </div>

        <div className="rb-count" aria-live="polite">
          {has ? (
            <>
              <b>{st.words}</b> {st.words === 1 ? "word" : "words"} · {st.chars} characters
            </>
          ) : (
            "Add a page to start writing"
          )}
        </div>
      </div>
    </div>
  );
}

/** Lists, tables and rules the browser left inside a <p> are lifted out of it, keeping the caret where it was. */
function tidy(ed: HTMLElement) {
  const blocks = new Set(["UL", "OL", "TABLE", "DIV", "BLOCKQUOTE", "PRE", "H1", "H2", "H3", "H4", "HR"]);
  const bad = Array.from(ed.querySelectorAll("p")).filter((p) => Array.from(p.children).some((c) => blocks.has(c.tagName)));
  if (!bad.length) return;
  const sel = window.getSelection();
  const r = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
  const at = r && [r.startContainer, r.startOffset, r.endContainer, r.endOffset] as const;
  bad.forEach((p) => p.replaceWith(...Array.from(p.childNodes)));
  if (sel && at && ed.contains(at[0]) && ed.contains(at[2])) {
    const nr = document.createRange();
    nr.setStart(at[0], at[1]);
    nr.setEnd(at[2], at[3]);
    sel.removeAllRanges();
    sel.addRange(nr);
  }
}

// buttons must not steal the caret from the page
const keep = (e: MouseEvent) => e.preventDefault();

function RB(p: { on?: boolean; title: string; onClick: () => void; children: ReactNode; disabled: boolean }) {
  return (
    <button
      type="button"
      className={`rb-btn ${p.on ? "is-on" : ""}`}
      title={p.title}
      aria-label={p.title}
      aria-pressed={p.on}
      onMouseDown={keep}
      onClick={p.onClick}
      disabled={p.disabled}
    >
      {p.children}
    </button>
  );
}

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}
