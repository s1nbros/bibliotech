import type { Page } from "./types";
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

/** Keeps formatting, drops anything that could run code. */
export function sanitizeHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild as HTMLElement;
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      if (!ALLOWED_TAGS.has(child.tagName)) {
        if (["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "LINK", "META"].includes(child.tagName)) {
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
        const keep =
          (name === "href" && !val.startsWith("javascript:")) ||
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
  document.body.appendChild(m);
  return m;
}

async function waitImages(root: HTMLElement) {
  await Promise.all(
    Array.from(root.querySelectorAll("img")).map((img) =>
      img.complete ? Promise.resolve() : img.decode().catch(() => undefined),
    ),
  );
}

/** Flows HTML onto as many book pages as it needs. */
export async function paginateHtml(html: string): Promise<string[]> {
  const src = document.createElement("div");
  src.innerHTML = sanitizeHtml(html);
  await waitImages(src);
  const m = measurer();
  const pages: string[] = [];
  const fits = () => m.scrollHeight <= m.clientHeight + 1;
  const flush = () => {
    if (m.innerHTML.trim()) pages.push(m.innerHTML);
    m.innerHTML = "";
  };

  const splitList = (el: HTMLElement) => {
    let shell = el.cloneNode(false) as HTMLElement;
    m.appendChild(shell);
    for (const li of Array.from(el.children)) {
      shell.appendChild(li);
      if (!fits()) {
        shell.removeChild(li);
        if (!shell.children.length) shell.remove();
        flush();
        shell = el.cloneNode(false) as HTMLElement;
        m.appendChild(shell);
        shell.appendChild(li);
      }
    }
  };

  const splitText = (el: HTMLElement) => {
    const words = (el.textContent ?? "").split(/(\s+)/);
    let shell = el.cloneNode(false) as HTMLElement;
    m.appendChild(shell);
    let text = "";
    for (const w of words) {
      shell.textContent = text + w;
      if (!fits() && text.trim()) {
        shell.textContent = text;
        flush();
        shell = el.cloneNode(false) as HTMLElement;
        m.appendChild(shell);
        text = w.trimStart();
        shell.textContent = text;
      } else text += w;
    }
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
    } else if (el instanceof HTMLElement && !el.querySelector("img,table") && (el.textContent ?? "").length > 40) {
      splitText(el);
    } else {
      flush();
      m.appendChild(el); // oversized figures or tables get a page to themselves
    }
  }
  flush();
  m.remove();
  return pages.length ? pages : [""];
}

const textPages = async (html: string): Promise<Page[]> =>
  (await paginateHtml(html)).map((h) => ({ id: uid(), kind: "text" as const, html: h }));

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

async function importPdf(file: File, progress: Progress): Promise<Page[]> {
  const pdfjs = await import("pdfjs-dist");
  const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const total = Math.min(doc.numPages, 500);
  const pages: Page[] = [];
  for (let i = 1; i <= total; i++) {
    progress(`Binding page ${i} of ${total}…`);
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const scale = 1500 / Math.max(base.width, base.height);
    const viewport = page.getViewport({ scale });
    const c = document.createElement("canvas");
    c.width = Math.ceil(viewport.width);
    c.height = Math.ceil(viewport.height);
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport, canvas: c }).promise;
    pages.push({ id: uid(), kind: "image", blob: await canvasToBlob(c) });
    page.cleanup();
  }
  await doc.destroy();
  return pages;
}

const DML = "http://schemas.openxmlformats.org/drawingml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

async function importPptx(file: File, progress: Progress): Promise<Page[]> {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const num = (f: string) => Number(/slide(\d+)\.xml$/.exec(f)?.[1] ?? 0);
  const slides = Object.keys(zip.files)
    .filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f))
    .sort((a, b) => num(a) - num(b));
  const parser = new DOMParser();
  const pages: Page[] = [];
  for (let i = 0; i < slides.length; i++) {
    progress(`Reading slide ${i + 1} of ${slides.length}…`);
    const path = slides[i];
    const xml = parser.parseFromString(await zip.file(path)!.async("string"), "application/xml");
    let title = "";
    const bullets: string[] = [];
    for (const sp of Array.from(xml.getElementsByTagNameNS("*", "sp"))) {
      const ph = sp.getElementsByTagNameNS("*", "ph")[0];
      const type = ph?.getAttribute("type") ?? "";
      const paras = Array.from(sp.getElementsByTagNameNS(DML, "p"))
        .map((p) =>
          Array.from(p.getElementsByTagNameNS(DML, "t"))
            .map((t) => t.textContent ?? "")
            .join("")
            .trim(),
        )
        .filter(Boolean);
      if (!paras.length) continue;
      if ((type === "title" || type === "ctrTitle") && !title) title = paras.join(" ");
      else if (type !== "sldNum" && type !== "dt" && type !== "ftr") bullets.push(...paras);
    }
    // first picture on the slide
    let blob: Blob | undefined;
    const blip = xml.getElementsByTagNameNS(DML, "blip")[0];
    const rid = blip?.getAttributeNS(REL, "embed") ?? blip?.getAttribute("r:embed");
    if (rid) {
      const relPath = path.replace("slides/", "slides/_rels/") + ".rels";
      const relXml = await zip.file(relPath)?.async("string");
      if (relXml) {
        const rel = Array.from(parser.parseFromString(relXml, "application/xml").getElementsByTagName("Relationship")).find(
          (r) => r.getAttribute("Id") === rid,
        );
        const target = rel?.getAttribute("Target");
        if (target && /\.(png|jpe?g|gif|webp)$/i.test(target)) {
          const media = "ppt/" + target.replace(/^\.\.\//, "");
          const data = await zip.file(media)?.async("blob");
          if (data) {
            const ext = target.split(".").pop()!.toLowerCase();
            blob = await shrinkImage(new Blob([data], { type: ext === "jpg" ? "image/jpeg" : `image/${ext}` }), 1600);
          }
        }
      }
    }
    if (!title && !bullets.length && blob) pages.push({ id: uid(), kind: "image", blob });
    else pages.push({ id: uid(), kind: "slide", title, bullets: bullets.slice(0, 14), blob, number: i + 1 });
  }
  if (!pages.length) throw new Error("This presentation has no slides we could read.");
  return pages;
}

async function importDocx(file: File, progress: Progress): Promise<Page[]> {
  progress("Reading the document…");
  const mammoth = (await import("mammoth")).default;
  const result = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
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
