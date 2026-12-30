import DOMPurify from "dompurify";
import { z } from "zod";
import { uid } from "./db";
import { sanitizeHtml } from "./importers";
import { MAX_BOOKS_PER_SHELF, MAX_CASES, SLOTS_PER_CASE } from "./topics";
import type { Book, Page, Shelf } from "./types";

export type ShareKind = "book" | "shelf" | "library";
export type Copy = { title: string; slotCount: number; books: Pick<Book, "title" | "slot" | "color" | "pages" | "cards">[] }[];
const limit = 50 * 1024 * 1024;
const mime = /^image\/(png|jpeg|jpg|gif|webp|avif|bmp)$/i;
const invalid = "This copy is damaged or uses an unsupported format.";
const tooBig = "Copies can be up to 50 MB. Try sending fewer books or smaller uploads.";

// A length-prefixed UTF-8 manifest followed by the original image bytes.
// No base64 expansion, archive paths or decompression of untrusted archives.
export function packCopy(copy: Copy, kind: ShareKind) {
  const images: Blob[] = [];
  let size = 0;
  const json = JSON.stringify({ version: 1, kind, copy }, (_, value) => {
    if (!(value instanceof Blob)) return value;
    if (!mime.test(value.type)) throw new Error("This copy includes an unsupported image. Use PNG, JPEG, GIF, WebP, BMP or AVIF.");
    size += value.size;
    if (size > limit) throw new Error(tooBig);
    images.push(value);
    return { type: value.type, bytes: value.size };
  });
  const manifest = new TextEncoder().encode(json);
  if (size + manifest.length + 4 > limit) throw new Error(tooBig);
  const header = new ArrayBuffer(4);
  new DataView(header).setUint32(0, manifest.length);
  return new Blob([header, manifest, ...images], { type: "application/octet-stream" });
}

function cleanText(html: string) {
  const fragment = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: "p h1 h2 h3 h4 h5 h6 ul ol li strong b em i u s blockquote pre code br hr a img table thead tbody tr td th sub sup span div figure figcaption mark".split(" "),
    ALLOWED_ATTR: ["alt", "src", "href", "rowspan", "colspan", "style"],
    ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
  });
  if (!fragment) throw new Error(invalid);
  // Do not let opening a gift contact a tracking server.
  for (const img of fragment.querySelectorAll("img")) {
    if (!/^data:image\/(png|jpe?g|gif|webp|avif|bmp);base64,/i.test(img.getAttribute("src") ?? "")) img.remove();
  }
  const container = document.createElement("div");
  container.append(fragment);
  return sanitizeHtml(container.innerHTML, true);
}

const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const image = z.object({ type: z.string().regex(mime), bytes: z.int().min(0).max(limit) });
const common = {
  text: z.string().max(50000).optional(),
  source: z.object({ id: z.string().max(128), name: z.string().max(1024), at: z.number().optional() }).optional(),
  ink: z.array(z.object({
    tool: z.enum(["pen", "marker"]), color, size: z.number().positive().max(128), sim: z.boolean().optional(),
    pts: z.array(z.number().min(-100000).max(100000)).max(600000).refine(a => a.length % 3 === 0),
  })).max(20000).optional(),
};
const page = z.discriminatedUnion("kind", [
  z.object({ ...common, kind: z.literal("text"), html: z.string() }),
  z.object({ ...common, kind: z.literal("image"), blob: image, caption: z.string().optional() }),
  z.object({ ...common, kind: z.literal("slide"), blob: image.optional(), title: z.string(), bullets: z.array(z.string()), number: z.int().optional() }),
  z.object({ ...common, kind: z.literal("handout"), items: z.array(z.object({
    blob: image, label: z.string().optional(), notes: z.string().optional(), aspect: z.number().positive().optional(),
  })).min(1).max(2) }),
]);
const shelf = z.object({
  title: z.string().trim().min(1).max(80),
  slotCount: z.int().min(1).max(MAX_BOOKS_PER_SHELF),
  books: z.array(z.object({
    title: z.string().trim().min(1).max(160), color,
    slot: z.int().min(0).max(MAX_BOOKS_PER_SHELF - 1), pages: z.array(page).max(10000),
    cards: z.array(z.object({ front: z.string().max(4000), back: z.string().max(4000) })).max(5000).optional(),
  })).max(MAX_BOOKS_PER_SHELF),
});

export async function unpackCopy(file: Blob, kind: ShareKind): Promise<Copy> {
  if (file.size > limit || file.size < 4) throw new Error(invalid);
  const length = new DataView(await file.slice(0, 4).arrayBuffer()).getUint32(0);
  let offset = length + 4;
  if (offset > file.size) throw new Error(invalid);
  const json = await file.slice(4, offset).text();
  const schema = z.object({ version: z.literal(1), kind: z.literal(kind), copy: z.array(shelf).min(1).max(MAX_CASES + 4) });
  const { copy } = schema.parse(JSON.parse(json));
  if ((kind !== "library" && copy.length !== 1) || (kind === "book" && copy[0].books.length !== 1)) throw new Error(invalid);
  function read({ bytes, type }: z.infer<typeof image>) {
    offset += bytes;
    if (offset > file.size) throw new Error(invalid);
    return file.slice(offset - bytes, offset, type);
  }
  function restore(p: z.infer<typeof page>): Page {
    const id = uid();
    switch (p.kind) {
      case "text": return { ...p, id, html: cleanText(p.html) };
      case "image": return { ...p, id, blob: read(p.blob) };
      case "slide": return { ...p, id, blob: p.blob && read(p.blob) };
      case "handout": return { ...p, id, items: p.items.map(item => ({ ...item, blob: read(item.blob) })) };
    }
  }
  const result = copy.map(s => {
    if (new Set(s.books.map(b => b.slot)).size !== s.books.length) throw new Error(invalid);
    // flashcards arrive as new cards: the friend starts learning them from the beginning
    const fresh = (cards: { front: string; back: string }[] | undefined) =>
      cards?.map((c) => ({ id: uid(), front: c.front, back: c.back, box: 0, due: "", createdAt: Date.now() }));
    return { ...s, books: s.books.map(b => ({ ...b, pages: b.pages.map(restore), cards: fresh(b.cards) })) };
  });
  if (offset !== file.size) throw new Error(invalid);
  return result;
}

export function selectCopy(shelves: Shelf[], books: Book[], kind: ShareKind, id: string): Copy {
  const entry = ({ title, color, pages, slot, cards }: Book) => ({ title, color, pages, slot, cards });
  if (kind === "book") {
    const book = books.find(b => b.id === id);
    return book ? [{ title: "Shared books", slotCount: SLOTS_PER_CASE, books: [{ ...entry(book), slot: 0 }] }] : [];
  }
  return shelves.filter(s => kind === "library" || s.id === id).map(s => ({
    title: s.title || "Shared shelf", slotCount: s.slotCount,
    books: books.filter(b => b.shelfId === s.id).map(entry),
  }));
}
