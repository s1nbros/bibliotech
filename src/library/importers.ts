import type { HandoutItem, Page } from "./types";
import { uid } from "./db";

/** Logical page size. The reader scales the whole spread to fit the screen. */
export const PAGE_W = 520;
export const PAGE_H = 720;
export const PAGE_PAD = 46;
export const CONTENT_W = PAGE_W - PAGE_PAD * 2;
export const CONTENT_H = PAGE_H - PAGE_PAD * 2 - 26;

export type Progress = (message: string) => void;

const ALLOWED_TAGS = new Set([
  "P", "H1", "H2", "H3", "H4", "H5", "H6", "UL", "OL", "LI", "STRONG", "B", "EM", "I", "U", "S",
  "BLOCKQUOTE", "PRE", "CODE", "BR", "HR", "A", "IMG", "TABLE", "THEAD", "TBODY", "TR", "TD", "TH",
  "SUB", "SUP", "SPAN", "DIV", "FIGURE", "FIGCAPTION",
]);

/** Inline styles the page editor may keep (fonts, sizes, colours, alignment, indents). */
const RICH_STYLES = new Set([
  "color", "background-color", "font-family", "font-size", "font-weight", "font-style",
  "text-decoration", "text-decoration-line", "text-align", "margin-left", "padding-left",
  "vertical-align", "width",
]);
const FONT_SIZES = ["", "11px", "13px", "16px", "19px", "24px", "32px", "48px"];

function cleanStyle(style: string): string {
  const out: string[] = [];
  for (const decl of style.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const val = decl.slice(i + 1).trim();
    if (!RICH_STYLES.has(prop) || !val) continue;
    // no urls, expressions, escapes or anything that could load or run something
    if (/url\(|expression|javascript:|[\\<>{}]|@import/i.test(val) || val.length > 120) continue;
    out.push(`${prop}: ${val}`);
  }
  return out.join("; ");
}

/**
 * Keeps formatting, drops anything that could run code.
 * With `rich`, safe inline styles from the page editor are kept too.
 */
export function sanitizeHtml(html: string, rich = false): string {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild as HTMLElement;
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      if (rich && child.tagName === "FONT") {
        // <font> from the browser's editing commands becomes a styled span
        const span = doc.createElement("span");
        const parts: string[] = [];
        const face = child.getAttribute("face");
        const color = child.getAttribute("color");
        const size = Number(child.getAttribute("size"));
        if (face) parts.push(`font-family: ${face}`);
        if (color) parts.push(`color: ${color}`);
        if (FONT_SIZES[size]) parts.push(`font-size: ${FONT_SIZES[size]}`);
        const st = child.getAttribute("style");
        if (st) parts.push(st);
        span.setAttribute("style", parts.join("; "));
        while (child.firstChild) span.appendChild(child.firstChild);
        child.replaceWith(span);
        walk(el);
        return;
      }
      if (!ALLOWED_TAGS.has(child.tagName) && !(rich && child.tagName === "MARK")) {
        if (["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "LINK", "META", "SVG", "MATH", "TEMPLATE"].includes(child.tagName)) {
          child.remove();
          continue;
        }
        // unwrap unknown tags but keep their text
        const frag = doc.createDocumentFragment();
        while (child.firstChild) frag.appendChild(child.firstChild);
        child.replaceWith(frag);
        walk(el);
        return;
      }
      for (const attr of Array.from(child.attributes)) {
        const name = attr.name.toLowerCase();
        const val = attr.value.trim().toLowerCase();
        if (rich && name === "style") {
          const clean = cleanStyle(attr.value);
          if (clean) child.setAttribute("style", clean);
          else child.removeAttribute("style");
          continue;
        }
        const keep =
          (name === "href" && /^(https?:|mailto:|#)/.test(val)) ||
          (name === "src" && (val.startsWith("data:image/") || val.startsWith("https://"))) ||
          name === "alt" ||
          name === "colspan" ||
          name === "rowspan";
        if (!keep) child.removeAttribute(attr.name);
      }
      if (child.tagName === "A") {
        child.setAttribute("target", "_blank");
        child.setAttribute("rel", "noopener noreferrer");
      }
      if (rich && child.tagName === "SPAN" && !child.attributes.length) {
        const frag = doc.createDocumentFragment();
        while (child.firstChild) frag.appendChild(child.firstChild);
        child.replaceWith(frag);
        walk(el);
        return;
      }
      walk(child);
    }
  };
  walk(root);
  return root.innerHTML;
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Plain text or simple Markdown to HTML. */
export function textToHtml(text: string): string {
  const out: string[] = [];
  let list: string[] = [];
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) out.push(`<p>${para.join(" ")}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list.length) out.push(`<ul>${list.map((l) => `<li>${l}</li>`).join("")}</ul>`);
    list = [];
  };
  const inline = (s: string) =>
    escapeHtml(s)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*(?!\s)(.+?)\*/g, "$1<em>$2</em>");
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    const li = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(line);
    if (!line.trim()) {
      flushPara();
      flushList();
    } else if (h) {
      flushPara();
      flushList();
      out.push(`<h${h[1].length + 1}>${inline(h[2])}</h${h[1].length + 1}>`);
    } else if (li) {
      flushPara();
      list.push(inline(li[1]));
    } else {
      flushList();
      para.push(inline(line.trim()));
    }
  }
  flushPara();
  flushList();
  return out.join("");
}

function measurer() {
  const m = document.createElement("div");
  m.className = "bt-page-content bt-measure";
  m.style.cssText = `position:fixed;left:-10000px;top:0;width:${CONTENT_W}px;height:${CONTENT_H}px;overflow:hidden;visibility:hidden;`;
  // inside the app, so the book's own typefaces and sizes apply while measuring
  (document.querySelector(".bt-root") ?? document.body).appendChild(m);
  return m;
}

async function waitImages(root: HTMLElement) {
  await Promise.all(
    Array.from(root.querySelectorAll("img")).map((img) =>
      img.complete ? Promise.resolve() : img.decode().catch(() => undefined),
    ),
  );
}

const HEADING = /^H[1-6]$/;

/**
 * Flows HTML onto as many book pages as it needs, the way a typesetter would:
 * paragraphs and lists break between lines, tables between rows (the header
 * row repeats), a heading never sits alone at the foot of a page, and a
 * figure too big for what is left of a page moves to the next one.
 */
export async function paginateHtml(html: string): Promise<string[]> {
  const src = document.createElement("div");
  src.innerHTML = sanitizeHtml(html);
  for (const img of Array.from(src.querySelectorAll("img"))) if (!img.getAttribute("src")) img.remove();
  for (const p of Array.from(src.querySelectorAll("p"))) if (!p.textContent?.trim() && !p.querySelector("img")) p.remove();
  await waitImages(src);
  // measure with the book's own typeface, or lines wrap differently on the page
  await Promise.race([
    Promise.all(
      ['400 19px "Crimson Pro"', '600 19px "Crimson Pro"', 'italic 400 19px "Crimson Pro"'].map((f) =>
        document.fonts.load(f),
      ),
    ),
    new Promise((r) => setTimeout(r, 3000)),
  ]).catch(() => undefined);
  const m = measurer();
  const pages: string[] = [];
  const fits = () => m.scrollHeight <= m.clientHeight + 1;
  const flush = () => {
    // keep a trailing heading with what follows it
    let carry: Element | null = null;
    const last = m.lastElementChild;
    if (last && HEADING.test(last.tagName) && m.children.length > 1) {
      carry = last;
      last.remove();
    }
    if (m.innerHTML.trim()) pages.push(m.innerHTML);
    m.innerHTML = "";
    if (carry) m.appendChild(carry);
  };

  const splitList = (el: HTMLElement) => {
    let shell = el.cloneNode(false) as HTMLElement;
    m.appendChild(shell);
    let n = 0;
    for (const li of Array.from(el.children)) {
      shell.appendChild(li);
      if (!fits()) {
        shell.removeChild(li);
        if (!shell.children.length) shell.remove();
        flush();
        shell = el.cloneNode(false) as HTMLElement;
        // numbered lists carry on counting on the next page
        if (el.tagName === "OL") shell.setAttribute("start", String(n + 1));
        m.appendChild(shell);
        shell.appendChild(li);
      }
      n++;
    }
  };

  const splitTable = (table: HTMLTableElement) => {
    const first = table.rows[0];
    // Word header rows often come through as ordinary cells in bold
    const boldRow =
      !!first &&
      table.rows.length > 2 &&
      Array.from(first.cells).every(
        (c) => !c.textContent?.trim() || c.textContent.trim() === c.querySelector("strong,b")?.textContent?.trim(),
      ) &&
      Array.from(first.cells).some((c) => c.textContent?.trim());
    const head = table.tHead ?? (first?.querySelector("th") || boldRow ? first : null);
    const rows = Array.from(table.rows).filter((r) => r !== head && !(table.tHead && table.tHead.contains(r)));
    const fresh = () => {
      const t = table.cloneNode(false) as HTMLTableElement;
      if (head) {
        const thead = document.createElement("thead");
        thead.appendChild((head instanceof HTMLTableSectionElement ? head.rows[0] : head).cloneNode(true));
        t.appendChild(thead);
      }
      const body = document.createElement("tbody");
      t.appendChild(body);
      m.appendChild(t);
      return body;
    };
    let body = fresh();
    for (const row of rows) {
      body.appendChild(row);
      if (!fits()) {
        body.removeChild(row);
        if (!body.rows.length) body.closest("table")?.remove();
        flush();
        body = fresh();
        body.appendChild(row);
      }
    }
  };

  /** Splits a paragraph between words, keeping bold, italics and links intact. */
  const splitInline = (el: HTMLElement) => {
    let shell = el.cloneNode(false) as HTMLElement;
    m.appendChild(shell);
    const add = (node: Node) => {
      shell.appendChild(node);
      if (fits()) return;
      shell.removeChild(node);
      if (node.nodeType === Node.TEXT_NODE) {
        const words = (node.textContent ?? "").split(/(\s+)/);
        let text = document.createTextNode("");
        shell.appendChild(text);
        for (const w of words) {
          text.textContent += w;
          if (!fits() && text.textContent!.trim() !== w.trim()) {
            text.textContent = text.textContent!.slice(0, -w.length);
            flush();
            shell = el.cloneNode(false) as HTMLElement;
            m.appendChild(shell);
            text = document.createTextNode(w.trimStart());
            shell.appendChild(text);
          }
        }
        return;
      }
      flush();
      shell = el.cloneNode(false) as HTMLElement;
      m.appendChild(shell);
      shell.appendChild(node);
    };
    for (const child of Array.from(el.childNodes)) add(child);
  };

  for (const node of Array.from(src.childNodes)) {
    let el: Node = node;
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.textContent?.trim()) continue;
      const p = document.createElement("p");
      p.textContent = node.textContent;
      el = p;
    }
    m.appendChild(el);
    if (fits()) continue;
    m.removeChild(el);
    if (el instanceof HTMLElement && (el.tagName === "UL" || el.tagName === "OL")) {
      splitList(el);
    } else if (el instanceof HTMLTableElement && el.rows.length > 1) {
      splitTable(el);
    } else if (el instanceof HTMLElement && !el.querySelector("img,table") && (el.textContent ?? "").length > 40) {
      splitInline(el);
    } else {
      flush();
      m.appendChild(el); // a figure or table taller than a page gets a page to itself, scaled down
    }
  }
  flush();
  m.remove();
  return pages.length ? pages : [""];
}

const textPages = async (html: string): Promise<Page[]> =>
  (await paginateHtml(html)).map((h) => ({ id: uid(), kind: "text" as const, html: h }));

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

function canvasToBlob(c: HTMLCanvasElement, type = "image/jpeg", q = 0.86): Promise<Blob> {
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not encode page"))), type, q));
}

async function shrinkImage(file: Blob, max = 2200): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 2_500_000) return file;
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    return await canvasToBlob(c);
  } catch {
    return file;
  }
}

type Sheet = { blob: Blob; label: string; notes?: string; aspect: number; text?: string };

/**
 * Landscape sheets (slides, landscape PDF pages) are laid out like a printed
 * handout: two to a page, each with its label. A slide with speaker notes gets
 * a page of its own with the notes underneath; very long notes follow on
 * pages of their own.
 */
/** Words read from an uploaded page, kept (trimmed) so search can find them. */
function withText(text?: string): { text?: string } {
  const t = text?.replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
  return t ? { text: t.slice(0, 20000) } : {};
}

async function handoutPages(sheets: Sheet[]): Promise<Page[]> {
  const pages: Page[] = [];
  let pair: HandoutItem[] = [];
  let pairText: string[] = [];
  const flushPair = () => {
    if (pair.length) pages.push({ id: uid(), kind: "handout", items: pair, ...withText(pairText.join("\n")) });
    pair = [];
    pairText = [];
  };
  for (const sh of sheets) {
    const notes = sh.notes?.trim();
    const item: HandoutItem = { blob: sh.blob, label: sh.label, aspect: sh.aspect };
    if (notes) {
      flushPair();
      if (notes.length <= 650) pages.push({ id: uid(), kind: "handout", items: [{ ...item, notes }], ...withText(sh.text) });
      else {
        pages.push({ id: uid(), kind: "handout", items: [item], ...withText(sh.text) });
        pages.push(...(await textPages(`<h3>Notes · ${escapeHtml(sh.label)}</h3>${textToHtml(notes)}`)));
      }
    } else {
      pair.push(item);
      if (sh.text) pairText.push(sh.text);
      if (pair.length === 2) flushPair();
    }
  }
  flushPair();
  return pages;
}

async function importPdf(file: File, progress: Progress): Promise<Page[]> {
  const pdfjs = await import("pdfjs-dist");
  const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const total = Math.min(doc.numPages, 500);
  const pages: Page[] = [];
  // portrait pages fill a book page; runs of landscape pages (exported slides, wide charts) become handouts
  let run: Sheet[] = [];
  const flushRun = async () => {
    if (run.length) pages.push(...(await handoutPages(run)));
    run = [];
  };
  for (let i = 1; i <= total; i++) {
    progress(`Binding page ${i} of ${total}…`);
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const landscape = base.width > base.height * 1.08;
    const scale = (landscape ? 1600 : 1500) / Math.max(base.width, base.height);
    const viewport = page.getViewport({ scale });
    const c = document.createElement("canvas");
    c.width = Math.ceil(viewport.width);
    c.height = Math.ceil(viewport.height);
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport, canvas: c }).promise;
    const blob = await canvasToBlob(c);
    // the page's own words, so search can find what is printed on it
    let text = "";
    try {
      const content = await page.getTextContent();
      text = content.items.map((it) => ("str" in it ? it.str + (it.hasEOL ? "\n" : " ") : "")).join("");
    } catch {
      /* scanned pages have no text layer */
    }
    if (landscape) run.push({ blob, label: `Page ${i}`, aspect: c.width / c.height, text });
    else {
      await flushRun();
      pages.push({ id: uid(), kind: "image", blob, ...withText(text) });
    }
    page.cleanup();
  }
  await flushRun();
  await doc.destroy();
  return pages;
}

async function importPptx(file: File, progress: Progress): Promise<Page[]> {
  const [{ default: JSZip }, { renderPptx }] = await Promise.all([import("jszip"), import("./pptx")]);
  progress("Opening the presentation…");
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const slides = await renderPptx(zip, (n, total) => progress(`Drawing slide ${n} of ${total}…`));
  if (!slides.length) throw new Error("This presentation has no slides we could read.");
  progress("Binding the handout…");
  return handoutPages(
    slides.map((sl) => ({
      blob: sl.image,
      label: sl.title ? `Slide ${sl.number} · ${sl.title}` : `Slide ${sl.number}`,
      notes: sl.notes,
      aspect: 16 / 9,
      text: sl.text,
    })),
  );
}

async function importDocx(file: File, progress: Progress): Promise<Page[]> {
  progress("Reading the document…");
  const mammoth = (await import("mammoth")).default;
  const result = await mammoth.convertToHtml(
    { arrayBuffer: await file.arrayBuffer() },
    {
      styleMap: [
        "p[style-name='Title'] => h1:fresh",
        "p[style-name='Subtitle'] => h3:fresh",
        "p[style-name='Quote'] => blockquote:fresh",
        "p[style-name='Intense Quote'] => blockquote:fresh",
      ],
      // pictures come along, shrunk to page size; formats a browser can't show are left out
      convertImage: mammoth.images.imgElement(async (image) => {
        if (!/png|jpe?g|gif|webp|bmp/i.test(image.contentType)) return { src: "" };
        const blob = await shrinkImage(new Blob([await image.readAsArrayBuffer()], { type: image.contentType }), 1200);
        return { src: await blobToDataUrl(blob) };
      }),
    },
  );
  progress("Setting the type…");
  return textPages(result.value);
}

/** Turns any supported upload into book pages. */
export async function importFile(file: File, progress: Progress): Promise<Page[]> {
  const name = file.name.toLowerCase();
  const ext = name.split(".").pop() ?? "";
  if (ext === "pdf" || file.type === "application/pdf") return importPdf(file, progress);
  if (ext === "pptx") return importPptx(file, progress);
  if (ext === "docx") return importDocx(file, progress);
  if (file.type.startsWith("image/") || ["png", "jpg", "jpeg", "webp", "gif"].includes(ext)) {
    progress("Pasting in the picture…");
    return [{ id: uid(), kind: "image", blob: await shrinkImage(file), caption: file.name.replace(/\.[^.]+$/, "") }];
  }
  if (["txt", "md", "markdown", "csv"].includes(ext) || file.type.startsWith("text/")) {
    progress("Setting the type…");
    return textPages(textToHtml(await file.text()));
  }
  if (["html", "htm"].includes(ext)) return textPages(await file.text());
  if (["doc", "ppt", "xls", "xlsx", "odt", "odp", "key", "pages"].includes(ext)) {
    throw new Error(`.${ext} files can't be read in the browser. Save it as PDF (File › Save as › PDF) and upload that.`);
  }
  throw new Error(`Unsupported file type: ${file.name}`);
}

export const ACCEPT =
  ".pdf,.pptx,.docx,.png,.jpg,.jpeg,.webp,.gif,.txt,.md,.markdown,.csv,.html,.htm,application/pdf,image/*,text/plain";
