/**
 * Draws PowerPoint slides the way PowerPoint lays them out: every shape at
 * its place and size, theme colours and fonts, slide/layout/master
 * inheritance, pictures (with cropping), text with wrapping, bullets and
 * autofit, tables, simple charts and SmartArt drawings. Each slide becomes
 * an image; speaker notes come along as text.
 */
import type JSZip from "jszip";

export type RenderedSlide = { image: Blob; title: string; notes: string; number: number; text: string };

type RGBA = { r: number; g: number; b: number; a: number };
type Theme = { colors: Record<string, string>; major: string; minor: string };
type Rels = Map<string, { target: string; type: string }>;
type Part = { path: string; doc: Document; rels: Rels };
type Box = { x: number; y: number; w: number; h: number };

/** Run (character) properties after the whole style cascade. */
type RunProps = { sz?: number; b?: boolean; i?: boolean; u?: boolean; color?: RGBA | null; font?: string; caps?: boolean; baseline?: number };
/** Paragraph properties after the cascade. */
type ParaProps = {
  algn?: string;
  marL?: number;
  indent?: number;
  bullet?: { kind: "none" | "char" | "num"; char?: string; scheme?: string; color?: RGBA | null; sizePct?: number; font?: string };
  lnSpcPct?: number;
  lnSpcPts?: number;
  spcBefPts?: number;
  spcBefPct?: number;
  spcAftPts?: number;
  rpr: RunProps;
};

const EMU_PER_PT = 12700;
const TARGET_W = 1600;

/* ------------------------------------------------------------------ */
/* XML helpers (match on local names: OOXML prefixes vary by producer)  */
/* ------------------------------------------------------------------ */
const kids = (el: Element | null | undefined, name?: string) =>
  el ? Array.from(el.children).filter((c) => !name || c.localName === name) : [];
const kid = (el: Element | null | undefined, name: string) => kids(el, name)[0] ?? null;
const dig = (el: Element | null | undefined, ...names: string[]) => {
  let cur: Element | null = el ?? null;
  for (const n of names) cur = kid(cur, n);
  return cur;
};
const attrNum = (el: Element | null | undefined, name: string, def: number) => {
  const v = el?.getAttribute(name);
  if (v == null || v === "") return def;
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
};
const attrBool = (el: Element | null | undefined, name: string) => {
  const v = el?.getAttribute(name);
  return v == null ? undefined : v === "1" || v === "true";
};
/** First descendant with this local name, in document order. */
const find = (el: Element | Document | null | undefined, name: string): Element | null =>
  el ? (Array.from(el.getElementsByTagNameNS("*", name))[0] ?? null) : null;

function parseXml(text: string) {
  return new DOMParser().parseFromString(text, "application/xml");
}

function resolvePath(fromPart: string, target: string) {
  if (target.startsWith("/")) return target.slice(1);
  const parts = fromPart.split("/").slice(0, -1);
  for (const seg of target.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

class Package {
  private cache = new Map<string, Promise<Part | null>>();
  private images = new Map<string, Promise<ImageBitmap | null>>();
  constructor(public zip: JSZip) {}

  part(path: string): Promise<Part | null> {
    let p = this.cache.get(path);
    if (!p) {
      p = (async () => {
        const f = this.zip.file(path);
        if (!f) return null;
        const doc = parseXml(await f.async("string"));
        const rels: Rels = new Map();
        const relPath = path.replace(/([^/]+)$/, "_rels/$1.rels");
        const rf = this.zip.file(relPath);
        if (rf) {
          for (const r of Array.from(parseXml(await rf.async("string")).getElementsByTagNameNS("*", "Relationship"))) {
            if (r.getAttribute("TargetMode") === "External") continue;
            rels.set(r.getAttribute("Id") ?? "", {
              target: resolvePath(path, r.getAttribute("Target") ?? ""),
              type: r.getAttribute("Type") ?? "",
            });
          }
        }
        return { path, doc, rels };
      })();
      this.cache.set(path, p);
    }
    return p;
  }

  image(path: string): Promise<ImageBitmap | null> {
    let p = this.images.get(path);
    if (!p) {
      p = (async () => {
        const f = this.zip.file(path);
        if (!f) return null;
        const ext = path.split(".").pop()?.toLowerCase() ?? "";
        if (!["png", "jpg", "jpeg", "gif", "bmp", "webp", "svg"].includes(ext)) return null; // emf/wmf/tiff can't be drawn here
        const type = ext === "jpg" ? "image/jpeg" : ext === "svg" ? "image/svg+xml" : `image/${ext}`;
        const blob = new Blob([await f.async("arraybuffer")], { type });
        try {
          if (ext === "svg") {
            const url = URL.createObjectURL(blob);
            try {
              const img = new Image();
              img.src = url;
              await img.decode();
              return await createImageBitmap(img);
            } finally {
              URL.revokeObjectURL(url);
            }
          }
          return await createImageBitmap(blob);
        } catch {
          return null;
        }
      })();
      this.images.set(path, p);
    }
    return p;
  }
}

const relOfType = (rels: Rels, suffix: string) => {
  for (const r of rels.values()) if (r.type.endsWith(suffix)) return r.target;
  return null;
};

/* ------------------------------------------------------------------ */
/* Colours                                                             */
/* ------------------------------------------------------------------ */
const PRESET: Record<string, string> = {
  black: "000000", white: "FFFFFF", red: "FF0000", green: "008000", blue: "0000FF", yellow: "FFFF00",
  gray: "808080", grey: "808080", darkGray: "A9A9A9", lightGray: "D3D3D3", orange: "FFA500", navy: "000080",
};

function hexToRgba(hex: string): RGBA {
  const h = hex.replace("#", "").padStart(6, "0");
  return { r: parseInt(h.slice(0, 2), 16) / 255, g: parseInt(h.slice(2, 4), 16) / 255, b: parseInt(h.slice(4, 6), 16) / 255, a: 1 };
}
const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
function rgbToHsl({ r, g, b }: RGBA) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function hslToRgb(h: number, s: number, l: number, a: number): RGBA {
  if (s === 0) return { r: l, g: l, b: l, a };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return { r: f(h + 1 / 3), g: f(h), b: f(h - 1 / 3), a };
}
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const css = (c: RGBA) =>
  `rgba(${Math.round(clamp01(c.r) * 255)},${Math.round(clamp01(c.g) * 255)},${Math.round(clamp01(c.b) * 255)},${clamp01(c.a)})`;

/* ------------------------------------------------------------------ */
/* One slide's drawing context                                         */
/* ------------------------------------------------------------------ */
type SlideCtx = {
  pkg: Package;
  theme: Theme;
  clrMap: Record<string, string>;
  ctx: CanvasRenderingContext2D;
  s: number; // canvas px per EMU
  master: Part;
  layout: Part;
  slide: Part;
  defaultText: Element | null;
  tableStyles: Document | null;
};

function colorFrom(sc: SlideCtx, holder: Element | null | undefined, phClr?: RGBA | null): RGBA | null {
  if (!holder) return null;
  const el = kids(holder).find((c) => ["srgbClr", "schemeClr", "sysClr", "prstClr", "scrgbClr", "hslClr"].includes(c.localName));
  if (!el) return null;
  let c: RGBA;
  switch (el.localName) {
    case "srgbClr":
      c = hexToRgba(el.getAttribute("val") ?? "000000");
      break;
    case "sysClr":
      c = hexToRgba(el.getAttribute("lastClr") ?? (el.getAttribute("val") === "window" ? "FFFFFF" : "000000"));
      break;
    case "prstClr":
      c = hexToRgba(PRESET[el.getAttribute("val") ?? ""] ?? "000000");
      break;
    case "scrgbClr":
      c = {
        r: toSrgb(attrNum(el, "r", 0) / 100000),
        g: toSrgb(attrNum(el, "g", 0) / 100000),
        b: toSrgb(attrNum(el, "b", 0) / 100000),
        a: 1,
      };
      break;
    case "hslClr":
      c = hslToRgb(attrNum(el, "hue", 0) / 21600000, attrNum(el, "sat", 0) / 100000, attrNum(el, "lum", 0) / 100000, 1);
      break;
    default: {
      let name = el.getAttribute("val") ?? "tx1";
      if (name === "phClr") {
        if (!phClr) return null;
        c = { ...phClr };
        break;
      }
      name = sc.clrMap[name] ?? name;
      c = hexToRgba(sc.theme.colors[name] ?? "000000");
    }
  }
  for (const m of kids(el)) {
    const v = attrNum(m, "val", 100000) / 100000;
    switch (m.localName) {
      case "alpha":
        c.a = v;
        break;
      case "lumMod":
      case "lumOff": {
        const [h, s, l] = rgbToHsl(c);
        c = hslToRgb(h, s, clamp01(m.localName === "lumMod" ? l * v : l + v), c.a);
        break;
      }
      case "satMod": {
        const [h, s, l] = rgbToHsl(c);
        c = hslToRgb(h, clamp01(s * v), l, c.a);
        break;
      }
      case "tint":
        c = { r: toSrgb(toLin(c.r) * v + (1 - v)), g: toSrgb(toLin(c.g) * v + (1 - v)), b: toSrgb(toLin(c.b) * v + (1 - v)), a: c.a };
        break;
      case "shade":
        c = { r: toSrgb(toLin(c.r) * v), g: toSrgb(toLin(c.g) * v), b: toSrgb(toLin(c.b) * v), a: c.a };
        break;
    }
  }
  return c;
}

/* ------------------------------------------------------------------ */
/* Fonts                                                               */
/* ------------------------------------------------------------------ */
const SERIFS = /times|georgia|cambria|garamond|book antiqua|palatino|caladea|tinos|baskerville|didot|bodoni|serif|constantia|rockwell|merriweather|playfair|lora/i;
/** Metric-compatible stand-ins that are free to load, for fonts most machines lack. */
const STAND_INS: Record<string, string> = {
  calibri: "Carlito",
  "calibri light": "Carlito",
  cambria: "Caladea",
  arial: "Arimo",
  helvetica: "Arimo",
  "times new roman": "Tinos",
  "courier new": "Cousine",
  aptos: "Inter",
  "aptos display": "Inter",
  "segoe ui": "Open Sans",
  "century gothic": "Questrial",
  "trebuchet ms": "Fira Sans",
  verdana: "DejaVu Sans",
  tahoma: "PT Sans",
  "gill sans mt": "Lato",
  garamond: "EB Garamond",
};
const fontLoads = new Map<string, Promise<void>>();

function googleFont(family: string) {
  let p = fontLoads.get(family);
  if (!p) {
    p = new Promise<void>((resolve) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, "+")}:ital,wght@0,400;0,700;1,400;1,700&display=block`;
      const done = () => resolve();
      link.onerror = done;
      link.onload = () => {
        Promise.race([
          Promise.all([document.fonts.load(`16px "${family}"`), document.fonts.load(`bold 16px "${family}"`)]),
          new Promise((r) => setTimeout(r, 2500)),
        ]).then(done, done);
      };
      document.head.appendChild(link);
      setTimeout(done, 4000);
    });
    fontLoads.set(family, p);
  }
  return p;
}

function fontStack(face: string) {
  const stand = STAND_INS[face.toLowerCase()];
  const generic = SERIFS.test(face) ? "Georgia, 'Times New Roman', serif" : "Arial, Helvetica, sans-serif";
  return [`"${face}"`, stand ? `"${stand}"` : null, generic].filter(Boolean).join(", ");
}

/* ------------------------------------------------------------------ */
/* Placeholders and the style cascade                                  */
/* ------------------------------------------------------------------ */
type Ph = { type: string; idx: string | null };

function phOf(shape: Element): Ph | null {
  const nv = kids(shape).find((c) => c.localName.startsWith("nv"));
  const ph = dig(nv, "nvPr", "ph");
  if (!ph) return null;
  return { type: ph.getAttribute("type") ?? "body", idx: ph.getAttribute("idx") };
}

const isTitle = (t: string) => t === "title" || t === "ctrTitle";

function findPh(part: Part | null, ph: Ph, loose: boolean): Element | null {
  if (!part) return null;
  const tree = find(part.doc, "spTree");
  const shapes = kids(tree).filter((c) => c.localName === "sp" || c.localName === "pic");
  const withPh = shapes.map((s) => ({ s, p: phOf(s) })).filter((x) => x.p);
  if (ph.idx != null) {
    const byIdx = withPh.find((x) => x.p!.idx === ph.idx);
    if (byIdx) return byIdx.s;
  }
  const byType = withPh.find((x) => x.p!.type === ph.type);
  if (byType) return byType.s;
  if (loose) {
    const want = isTitle(ph.type) ? "title" : ["dt", "ftr", "sldNum"].includes(ph.type) ? ph.type : "body";
    const t = withPh.find((x) => (want === "title" ? isTitle(x.p!.type) : x.p!.type === want));
    if (t) return t.s;
  }
  return null;
}

/** The chain of shapes a slide placeholder inherits from: master first, slide last. */
function inheritance(sc: SlideCtx, shape: Element, owner: Part): Element[] {
  const ph = phOf(shape);
  if (!ph) return [shape];
  const chain: Element[] = [shape];
  if (owner === sc.slide) {
    const l = findPh(sc.layout, ph, false) ?? findPh(sc.layout, ph, true);
    if (l) chain.unshift(l);
    const m = findPh(sc.master, phOf(l ?? shape) ?? ph, true);
    if (m) chain.unshift(m);
  } else if (owner === sc.layout) {
    const m = findPh(sc.master, ph, true);
    if (m) chain.unshift(m);
  }
  return chain;
}

function masterTextStyle(sc: SlideCtx, ph: Ph | null): Element | null {
  const tx = find(sc.master.doc, "txStyles");
  if (!ph) return sc.defaultText;
  if (isTitle(ph.type)) return kid(tx, "titleStyle");
  if (["body", "subTitle", "obj"].includes(ph.type)) return kid(tx, "bodyStyle");
  return kid(tx, "otherStyle");
}

function applyRunProps(sc: SlideCtx, into: RunProps, el: Element | null) {
  if (!el) return;
  const sz = el.getAttribute("sz");
  if (sz) into.sz = Number(sz);
  const b = attrBool(el, "b");
  if (b !== undefined) into.b = b;
  const i = attrBool(el, "i");
  if (i !== undefined) into.i = i;
  const u = el.getAttribute("u");
  if (u) into.u = u !== "none";
  const cap = el.getAttribute("cap");
  if (cap) into.caps = cap === "all";
  const base = el.getAttribute("baseline");
  if (base) into.baseline = Number(base);
  const fill = kid(el, "solidFill");
  if (fill) into.color = colorFrom(sc, fill);
  else if (kid(el, "noFill")) into.color = { r: 0, g: 0, b: 0, a: 0 };
  const latin = kid(el, "latin");
  if (latin?.getAttribute("typeface")) into.font = latin.getAttribute("typeface")!;
}

function applyParaProps(sc: SlideCtx, into: ParaProps, el: Element | null) {
  if (!el) return;
  const algn = el.getAttribute("algn");
  if (algn) into.algn = algn;
  if (el.hasAttribute("marL")) into.marL = attrNum(el, "marL", 0);
  if (el.hasAttribute("indent")) into.indent = attrNum(el, "indent", 0);
  const ln = kid(el, "lnSpc");
  if (ln) {
    const pct = kid(ln, "spcPct");
    const pts = kid(ln, "spcPts");
    if (pct) {
      into.lnSpcPct = attrNum(pct, "val", 100000) / 100000;
      into.lnSpcPts = undefined;
    } else if (pts) into.lnSpcPts = attrNum(pts, "val", 0) / 100;
  }
  const bef = kid(el, "spcBef");
  if (bef) {
    const pts = kid(bef, "spcPts");
    const pct = kid(bef, "spcPct");
    into.spcBefPts = pts ? attrNum(pts, "val", 0) / 100 : undefined;
    into.spcBefPct = pct ? attrNum(pct, "val", 0) / 100000 : undefined;
  }
  const aft = kid(el, "spcAft");
  if (aft) {
    const pts = kid(aft, "spcPts");
    if (pts) into.spcAftPts = attrNum(pts, "val", 0) / 100;
  }
  const bullet = { ...(into.bullet ?? { kind: "none" as const }) };
  let touched = false;
  if (kid(el, "buNone")) {
    bullet.kind = "none";
    touched = true;
  }
  const ch = kid(el, "buChar");
  if (ch) {
    bullet.kind = "char";
    bullet.char = ch.getAttribute("char") ?? "•";
    touched = true;
  }
  const auto = kid(el, "buAutoNum");
  if (auto) {
    bullet.kind = "num";
    bullet.scheme = auto.getAttribute("type") ?? "arabicPeriod";
    touched = true;
  }
  const buClr = kid(el, "buClr");
  if (buClr) {
    bullet.color = colorFrom(sc, buClr);
    touched = true;
  }
  const buSz = kid(el, "buSzPct");
  if (buSz) {
    bullet.sizePct = attrNum(buSz, "val", 100000) / 100000;
    touched = true;
  }
  const buFont = kid(el, "buFont");
  if (buFont) {
    bullet.font = buFont.getAttribute("typeface") ?? undefined;
    touched = true;
  }
  if (touched) into.bullet = bullet;
  applyRunProps(sc, into.rpr, kid(el, "defRPr"));
}

/* ------------------------------------------------------------------ */
/* Geometry and fills                                                  */
/* ------------------------------------------------------------------ */
type Xfrm = { x: number; y: number; w: number; h: number; rot: number; flipH: boolean; flipV: boolean };

function readXfrm(x: Element | null): Xfrm | null {
  if (!x) return null;
  const off = kid(x, "off");
  const ext = kid(x, "ext");
  if (!off || !ext) return null;
  return {
    x: attrNum(off, "x", 0),
    y: attrNum(off, "y", 0),
    w: attrNum(ext, "cx", 0),
    h: attrNum(ext, "cy", 0),
    rot: attrNum(x, "rot", 0) / 60000,
    flipH: attrBool(x, "flipH") ?? false,
    flipV: attrBool(x, "flipV") ?? false,
  };
}

function shapePath(ctx: CanvasRenderingContext2D, spPr: Element | null, b: Box, s: number) {
  const prst = dig(spPr, "prstGeom")?.getAttribute("prst") ?? "rect";
  const cust = dig(spPr, "custGeom");
  ctx.beginPath();
  if (cust) {
    for (const path of kids(dig(cust, "pathLst"), "path")) {
      const pw = attrNum(path, "w", b.w / s) || b.w / s;
      const ph = attrNum(path, "h", b.h / s) || b.h / s;
      const px = (el: Element | null) => b.x + (attrNum(el, "x", 0) / pw) * b.w;
      const py = (el: Element | null) => b.y + (attrNum(el, "y", 0) / ph) * b.h;
      for (const cmd of kids(path)) {
        const pts = kids(cmd, "pt");
        if (cmd.localName === "moveTo") ctx.moveTo(px(pts[0]), py(pts[0]));
        else if (cmd.localName === "lnTo") ctx.lineTo(px(pts[0]), py(pts[0]));
        else if (cmd.localName === "cubicBezTo" && pts.length === 3)
          ctx.bezierCurveTo(px(pts[0]), py(pts[0]), px(pts[1]), py(pts[1]), px(pts[2]), py(pts[2]));
        else if (cmd.localName === "quadBezTo" && pts.length === 2) ctx.quadraticCurveTo(px(pts[0]), py(pts[0]), px(pts[1]), py(pts[1]));
        else if (cmd.localName === "close") ctx.closePath();
      }
    }
    return;
  }
  const { x, y, w, h } = b;
  switch (prst) {
    case "ellipse":
    case "circle":
    case "donut":
      ctx.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2);
      break;
    case "roundRect":
    case "snipRoundRect":
    case "round2SameRect": {
      const gd = kids(dig(spPr, "prstGeom", "avLst"), "gd")[0];
      const adj = Number(/val\s+(-?\d+)/.exec(gd?.getAttribute("fmla") ?? "")?.[1] ?? 16667);
      const r = (Math.min(Math.abs(w), Math.abs(h)) * adj) / 100000;
      ctx.roundRect(x, y, w, h, Math.max(0, Math.min(r, Math.min(Math.abs(w), Math.abs(h)) / 2)));
      break;
    }
    case "triangle":
      ctx.moveTo(x + w / 2, y);
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
      break;
    case "rtTriangle":
      ctx.moveTo(x, y);
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
      break;
    case "diamond":
      ctx.moveTo(x + w / 2, y);
      ctx.lineTo(x + w, y + h / 2);
      ctx.lineTo(x + w / 2, y + h);
      ctx.lineTo(x, y + h / 2);
      ctx.closePath();
      break;
    case "parallelogram":
      ctx.moveTo(x + w * 0.25, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w * 0.75, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
      break;
    case "hexagon":
      ctx.moveTo(x + w * 0.25, y);
      ctx.lineTo(x + w * 0.75, y);
      ctx.lineTo(x + w, y + h / 2);
      ctx.lineTo(x + w * 0.75, y + h);
      ctx.lineTo(x + w * 0.25, y + h);
      ctx.lineTo(x, y + h / 2);
      ctx.closePath();
      break;
    case "chevron":
    case "homePlate":
      ctx.moveTo(x, y);
      ctx.lineTo(x + w * 0.8, y);
      ctx.lineTo(x + w, y + h / 2);
      ctx.lineTo(x + w * 0.8, y + h);
      ctx.lineTo(x, y + h);
      if (prst === "chevron") ctx.lineTo(x + w * 0.2, y + h / 2);
      ctx.closePath();
      break;
    case "rightArrow": {
      ctx.moveTo(x, y + h * 0.25);
      ctx.lineTo(x + w * 0.7, y + h * 0.25);
      ctx.lineTo(x + w * 0.7, y);
      ctx.lineTo(x + w, y + h / 2);
      ctx.lineTo(x + w * 0.7, y + h);
      ctx.lineTo(x + w * 0.7, y + h * 0.75);
      ctx.lineTo(x, y + h * 0.75);
      ctx.closePath();
      break;
    }
    case "line":
    case "straightConnector1":
      ctx.moveTo(x, y);
      ctx.lineTo(x + w, y + h);
      break;
    default:
      ctx.rect(x, y, w, h);
  }
}

type Fill =
  | { kind: "none" }
  | { kind: "solid"; color: RGBA }
  | { kind: "grad"; stops: { pos: number; color: RGBA }[]; angle: number; radial: boolean }
  | { kind: "image"; path: string; crop: { l: number; t: number; r: number; b: number } };

function readFill(sc: SlideCtx, holder: Element | null, part: Part, phClr?: RGBA | null): Fill | null {
  if (!holder) return null;
  if (kid(holder, "noFill")) return { kind: "none" };
  const solid = kid(holder, "solidFill");
  if (solid) {
    const color = colorFrom(sc, solid, phClr);
    return color ? { kind: "solid", color } : null;
  }
  const grad = kid(holder, "gradFill");
  if (grad) {
    const stops = kids(dig(grad, "gsLst"), "gs")
      .map((gs) => ({ pos: attrNum(gs, "pos", 0) / 100000, color: colorFrom(sc, gs, phClr) }))
      .filter((x): x is { pos: number; color: RGBA } => !!x.color)
      .sort((a, b) => a.pos - b.pos);
    if (!stops.length) return null;
    return { kind: "grad", stops, angle: attrNum(kid(grad, "lin"), "ang", 5400000) / 60000, radial: !!kid(grad, "path") };
  }
  const blip = kid(holder, "blipFill");
  if (blip) {
    const b = kid(blip, "blip");
    const rid = b?.getAttribute("r:embed") ?? b?.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "embed");
    const target = rid ? part.rels.get(rid)?.target : null;
    if (!target) return null;
    const src = kid(blip, "srcRect");
    return {
      kind: "image",
      path: target,
      crop: {
        l: attrNum(src, "l", 0) / 100000,
        t: attrNum(src, "t", 0) / 100000,
        r: attrNum(src, "r", 0) / 100000,
        b: attrNum(src, "b", 0) / 100000,
      },
    };
  }
  const patt = kid(holder, "pattFill");
  if (patt) {
    const color = colorFrom(sc, kid(patt, "fgClr"), phClr);
    return color ? { kind: "solid", color: { ...color, a: color.a * 0.6 } } : null;
  }
  return null;
}

/** Fill style referenced by a shape's p:style (idx into the theme's fill styles; we use the colour). */
function styleRefColor(sc: SlideCtx, shape: Element, ref: string) {
  const r = dig(shape, "style", ref);
  if (!r || attrNum(r, "idx", 0) === 0) return null;
  return colorFrom(sc, r);
}

async function paintFill(sc: SlideCtx, fill: Fill, b: Box) {
  const ctx = sc.ctx;
  if (fill.kind === "none") return;
  if (fill.kind === "solid") {
    ctx.fillStyle = css(fill.color);
    ctx.fill();
    return;
  }
  if (fill.kind === "grad") {
    let g: CanvasGradient;
    if (fill.radial) {
      g = ctx.createRadialGradient(b.x + b.w / 2, b.y + b.h / 2, 0, b.x + b.w / 2, b.y + b.h / 2, Math.hypot(b.w, b.h) / 2);
    } else {
      const a = (fill.angle * Math.PI) / 180;
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      const len = (Math.abs(b.w * Math.cos(a)) + Math.abs(b.h * Math.sin(a))) / 2;
      g = ctx.createLinearGradient(cx - Math.cos(a) * len, cy - Math.sin(a) * len, cx + Math.cos(a) * len, cy + Math.sin(a) * len);
    }
    for (const st of fill.stops) g.addColorStop(clamp01(st.pos), css(st.color));
    ctx.fillStyle = g;
    ctx.fill();
    return;
  }
  const img = await sc.pkg.image(fill.path);
  if (!img) return;
  const { l, t, r, b: bb } = fill.crop;
  const sx = img.width * l;
  const sy = img.height * t;
  const sw = img.width * (1 - l - r);
  const sh = img.height * (1 - t - bb);
  if (sw <= 0 || sh <= 0) return;
  ctx.save();
  ctx.clip();
  ctx.drawImage(img, sx, sy, sw, sh, b.x, b.y, b.w, b.h);
  ctx.restore();
}

function strokeLine(sc: SlideCtx, ln: Element | null, shape: Element | null, fallback: RGBA | null) {
  const ctx = sc.ctx;
  if (ln && kid(ln, "noFill")) return;
  let color = ln ? colorFrom(sc, kid(ln, "solidFill")) : null;
  if (!color && shape) color = styleRefColor(sc, shape, "lnRef");
  if (!color) color = fallback;
  if (!color) return;
  const w = Math.max(1, attrNum(ln, "w", 9525) * sc.s);
  ctx.lineWidth = w;
  ctx.strokeStyle = css(color);
  const dash = dig(ln, "prstDash")?.getAttribute("val");
  ctx.setLineDash(dash && dash !== "solid" ? (dash.includes("dot") ? [w, w * 2] : [w * 4, w * 3]) : []);
  ctx.stroke();
  ctx.setLineDash([]);
}

/* ------------------------------------------------------------------ */
/* Text                                                                */
/* ------------------------------------------------------------------ */
type Seg = { text: string; font: string; size: number; color: string; underline: boolean; dy: number };
type Line = { segs: { seg: Seg; x: number; w: number }[]; width: number; height: number; ascent: number; para: number; first: boolean };

const ROMAN: [number, string][] = [
  [1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"],
];
function autoNumber(scheme: string, n: number) {
  let core: string;
  if (scheme.startsWith("alphaLc")) core = String.fromCharCode(96 + (((n - 1) % 26) + 1));
  else if (scheme.startsWith("alphaUc")) core = String.fromCharCode(64 + (((n - 1) % 26) + 1));
  else if (scheme.startsWith("roman")) {
    let r = "";
    let v = n;
    for (const [k, s] of ROMAN) while (v >= k) (r += s), (v -= k);
    core = scheme.startsWith("romanUc") ? r.toUpperCase() : r;
  } else core = String(n);
  if (scheme.endsWith("ParenBoth")) return `(${core})`;
  if (scheme.endsWith("ParenR")) return `${core})`;
  if (scheme.endsWith("Plain")) return core;
  return `${core}.`;
}

type TextSource = { bodyPr: Element | null; lstStyle: Element | null };

async function drawText(
  sc: SlideCtx,
  txBody: Element,
  b: Box,
  chain: TextSource[],
  base: Element | null,
  opts: { fontColor?: RGBA | null; shrink: boolean; defaultAnchor?: string },
) {
  const ctx = sc.ctx;
  const s = sc.s;
  // body properties: later sources win
  const bodyAttr = (name: string) => {
    for (let i = chain.length - 1; i >= 0; i--) {
      const v = chain[i].bodyPr?.getAttribute(name);
      if (v != null) return v;
    }
    return null;
  };
  const autofit = [...chain].reverse().map((c) => c.bodyPr).find((bp) => bp && (kid(bp, "normAutofit") || kid(bp, "spAutoFit") || kid(bp, "noAutofit")));
  const norm = kid(autofit, "normAutofit");
  const fontScale = norm ? attrNum(norm, "fontScale", 100000) / 100000 : 1;
  const lnReduce = norm ? attrNum(norm, "lnSpcReduction", 0) / 100000 : 0;
  const lIns = Number(bodyAttr("lIns") ?? 91440) * s;
  const rIns = Number(bodyAttr("rIns") ?? 91440) * s;
  const tIns = Number(bodyAttr("tIns") ?? 45720) * s;
  const bIns = Number(bodyAttr("bIns") ?? 45720) * s;
  const anchor = bodyAttr("anchor") ?? opts.defaultAnchor ?? "t";
  const wrap = bodyAttr("wrap") !== "none";
  const vert = bodyAttr("vert");
  const inner: Box = { x: b.x + lIns, y: b.y + tIns, w: Math.max(4, b.w - lIns - rIns), h: Math.max(4, b.h - tIns - bIns) };
  if (vert && vert !== "horz") {
    // vertical text: lay it out in a rotated box
    ctx.save();
    ctx.translate(b.x + b.w / 2, b.y + b.h / 2);
    ctx.rotate(vert === "vert270" ? -Math.PI / 2 : Math.PI / 2);
    const rb: Box = { x: -b.h / 2, y: -b.w / 2, w: b.h, h: b.w };
    await drawText(sc, txBody, rb, chain.map((c) => ({ ...c, bodyPr: null })), base, opts);
    ctx.restore();
    return;
  }

  const paras = kids(txBody, "p");
  const props = paras.map((p) => {
    const lvl = attrNum(kid(p, "pPr"), "lvl", 0);
    const pp: ParaProps = { rpr: {} };
    const tag = `lvl${lvl + 1}pPr`;
    applyParaProps(sc, pp, kid(base, tag));
    // the shape's style colour (p:style/fontRef) outranks the presentation defaults
    if (opts.fontColor) pp.rpr.color = opts.fontColor;
    for (const c of chain) applyParaProps(sc, pp, kid(c.lstStyle, tag));
    applyParaProps(sc, pp, kid(p, "pPr"));
    return pp;
  });

  const layout = (scale: number, spacing: number) => {
    const lines: Line[] = [];
    const numbering = new Map<string, number>();
    let total = 0;
    paras.forEach((p, pi) => {
      const pp = props[pi];
      const runs: Seg[] = [];
      const segFor = (rEl: Element | null, text: string): Seg => {
        const rp: RunProps = { ...pp.rpr };
        applyRunProps(sc, rp, kid(rEl, "rPr") ?? (rEl?.localName === "endParaRPr" ? rEl : null));
        const size = ((rp.sz ?? 1800) / 100) * EMU_PER_PT * s * scale * (rp.baseline ? 0.7 : 1);
        const face = (rp.font ?? "+mn-lt").replace(/^\+mj-.*$/, sc.theme.major).replace(/^\+mn-.*$/, sc.theme.minor);
        const color = rp.color ?? opts.fontColor ?? hexToRgba(sc.theme.colors[sc.clrMap.tx1 ?? "dk1"] ?? "000000");
        return {
          text: rp.caps ? text.toUpperCase() : text,
          font: `${rp.i ? "italic " : ""}${rp.b ? "bold " : ""}${size.toFixed(2)}px ${fontStack(face)}`,
          size,
          color: css(color),
          underline: !!rp.u,
          dy: rp.baseline ? (-rp.baseline / 100000) * size * 1.2 : 0,
        };
      };
      for (const r of kids(p)) {
        if (r.localName === "r" || r.localName === "fld") runs.push(segFor(r, kid(r, "t")?.textContent ?? ""));
        else if (r.localName === "br") runs.push({ ...segFor(r, "\n"), text: "\n" });
      }
      const endSeg = segFor(kid(p, "endParaRPr"), "");
      const hasText = runs.some((r) => r.text.trim());
      const maxSize = Math.max(endSeg.size, ...runs.map((r) => r.size));
      const lineH = (pp.lnSpcPts ? pp.lnSpcPts * EMU_PER_PT * s * scale : maxSize * 1.2 * (pp.lnSpcPct ?? 1)) * (1 - spacing);
      const before = pi === 0 ? 0 : pp.spcBefPts != null ? pp.spcBefPts * EMU_PER_PT * s * scale : (pp.spcBefPct ?? 0) * maxSize * 1.2;
      const after = (pp.spcAftPts ?? 0) * EMU_PER_PT * s * scale;
      const marL = (pp.marL ?? 0) * s;
      const indent = (pp.indent ?? 0) * s;
      let bulletText = "";
      let bulletSeg: Seg | null = null;
      if (hasText && pp.bullet && pp.bullet.kind !== "none") {
        const key = `${attrNum(kid(p, "pPr"), "lvl", 0)}`;
        if (pp.bullet.kind === "num") {
          const n = (numbering.get(key) ?? attrNum(dig(p, "pPr", "buAutoNum"), "startAt", 1) - 1) + 1;
          numbering.set(key, n);
          bulletText = autoNumber(pp.bullet.scheme ?? "arabicPeriod", n);
        } else {
          bulletText = pp.bullet.char ?? "•";
          if (/wingdings|symbol/i.test(pp.bullet.font ?? "")) bulletText = "•";
        }
        const first = runs.find((r) => r.text.trim()) ?? endSeg;
        const bsize = first.size * (pp.bullet.sizePct ?? 1);
        bulletSeg = {
          ...first,
          text: bulletText,
          size: bsize,
          font: first.font.replace(/[\d.]+px/, `${bsize.toFixed(2)}px`),
          color: pp.bullet.color ? css(pp.bullet.color) : first.color,
        };
      } else if (!hasText) numbering.clear();
      total += before;
      // a hanging bullet sits in the indent; otherwise the text moves over to make room for it
      let firstX = marL + indent;
      let bulletX = marL + indent;
      if (bulletSeg) {
        ctx.font = bulletSeg.font;
        const bw = ctx.measureText(bulletSeg.text).width + bulletSeg.size * 0.45;
        if (indent < 0) firstX = Math.max(marL, bulletX + bw);
        else firstX = bulletX + bw;
        if (indent < 0 && marL + indent < 0) bulletX = 0;
      }
      const maxW = inner.w - marL;
      // break runs into words and lay them out
      let line: Line = { segs: [], width: 0, height: lineH, ascent: maxSize, para: pi, first: true };
      const pushLine = () => {
        lines.push(line);
        total += line.height;
        line = { segs: [], width: 0, height: lineH, ascent: maxSize, para: pi, first: false };
      };
      const width = (seg: Seg, t: string) => {
        ctx.font = seg.font;
        return ctx.measureText(t).width;
      };
      for (const seg of runs) {
        if (seg.text === "\n") {
          pushLine();
          continue;
        }
        for (const word of seg.text.split(/(\s+)/)) {
          if (!word) continue;
          let w = width(seg, word);
          const avail = line.first ? inner.w - firstX : maxW;
          if (wrap && line.width + w > avail && line.segs.length && word.trim()) pushLine();
          if (!line.segs.length && !word.trim()) continue;
          let piece = word;
          // a single word wider than the box breaks by letter
          while (wrap && w > avail && piece.length > 1) {
            let k = piece.length - 1;
            while (k > 1 && width(seg, piece.slice(0, k)) > avail - line.width) k--;
            line.segs.push({ seg: { ...seg, text: piece.slice(0, k) }, x: line.width, w: width(seg, piece.slice(0, k)) });
            line.width += width(seg, piece.slice(0, k));
            pushLine();
            piece = piece.slice(k);
            w = width(seg, piece);
          }
          line.segs.push({ seg: { ...seg, text: piece }, x: line.width, w });
          line.width += w;
        }
      }
      if (line.segs.length || !lines.length || lines[lines.length - 1].para !== pi) pushLine();
      total += after;
      const pl = lines.filter((l) => l.para === pi);
      for (const l of pl) {
        // trim trailing spaces for alignment
        while (l.segs.length && !l.segs[l.segs.length - 1].seg.text.trim()) l.width -= l.segs.pop()!.w;
        (l as Line & { meta?: unknown }).meta = { firstX, marL, bulletX, bulletSeg: l.first ? bulletSeg : null, algn: pp.algn ?? "l", before: l.first ? before : 0 };
      }
    });
    return { lines, total };
  };

  let scale = fontScale;
  let spacing = lnReduce;
  let res = layout(scale, spacing);
  if (opts.shrink && wrap) {
    for (let i = 0; i < 14 && res.total > inner.h * 1.01 && scale > 0.35; i++) {
      scale *= 0.92;
      spacing = Math.min(0.2, spacing + 0.02);
      res = layout(scale, spacing);
    }
  }
  let y = inner.y;
  if (anchor === "ctr") y = inner.y + (inner.h - res.total) / 2;
  else if (anchor === "b") y = inner.y + inner.h - res.total;
  ctx.textBaseline = "alphabetic";
  for (const l of res.lines) {
    const meta = (l as Line & { meta: { firstX: number; marL: number; bulletX: number; bulletSeg: Seg | null; algn: string; before: number } }).meta;
    y += meta.before;
    const startX = l.first ? meta.firstX : meta.marL;
    const room = inner.w - startX;
    let x0 = inner.x + startX;
    if (meta.algn === "ctr") x0 += (room - l.width) / 2;
    else if (meta.algn === "r") x0 += room - l.width;
    const baseline = y + l.height * 0.8 - (l.height - l.ascent * 1.2) * 0.2;
    if (meta.bulletSeg) {
      ctx.font = meta.bulletSeg.font;
      ctx.fillStyle = meta.bulletSeg.color;
      const shift = meta.algn === "ctr" || meta.algn === "r" ? x0 - (inner.x + startX) : 0;
      ctx.fillText(meta.bulletSeg.text, inner.x + meta.bulletX + shift, baseline);
    }
    for (const { seg, x, w } of l.segs) {
      ctx.font = seg.font;
      ctx.fillStyle = seg.color;
      ctx.fillText(seg.text, x0 + x, baseline + seg.dy);
      if (seg.underline) ctx.fillRect(x0 + x, baseline + seg.size * 0.12, w, Math.max(1, seg.size * 0.06));
    }
    y += l.height;
  }
}

/* ------------------------------------------------------------------ */
/* Shapes                                                              */
/* ------------------------------------------------------------------ */
async function withTransform(sc: SlideCtx, xf: Xfrm, draw: (b: Box) => Promise<void>) {
  const ctx = sc.ctx;
  const b: Box = { x: xf.x * sc.s, y: xf.y * sc.s, w: xf.w * sc.s, h: xf.h * sc.s };
  ctx.save();
  if (xf.rot || xf.flipH || xf.flipV) {
    ctx.translate(b.x + b.w / 2, b.y + b.h / 2);
    if (xf.rot) ctx.rotate((xf.rot * Math.PI) / 180);
    ctx.scale(xf.flipH ? -1 : 1, xf.flipV ? -1 : 1);
    ctx.translate(-(b.x + b.w / 2), -(b.y + b.h / 2));
  }
  await draw(b);
  ctx.restore();
}

async function drawSp(sc: SlideCtx, shape: Element, part: Part) {
  const chain = inheritance(sc, shape, part);
  let xf: Xfrm | null = null;
  for (let i = chain.length - 1; i >= 0 && !xf; i--) xf = readXfrm(dig(chain[i], "spPr", "xfrm"));
  if (!xf) return;
  const spPr = kid(shape, "spPr");
  const ph = phOf(shape);
  await withTransform(sc, xf, async (b) => {
    // fill & outline: the shape's own, else its placeholder parents', else its style
    let fill: Fill | null = null;
    for (let i = chain.length - 1; i >= 0 && !fill; i--) fill = readFill(sc, kid(chain[i], "spPr"), part);
    if (!fill) {
      const c = styleRefColor(sc, shape, "fillRef");
      if (c) fill = { kind: "solid", color: c };
    }
    if (fill && fill.kind !== "none") {
      shapePath(sc.ctx, spPr, b, sc.s);
      await paintFill(sc, fill, b);
    }
    const ln = kid(spPr, "ln");
    const prst = dig(spPr, "prstGeom")?.getAttribute("prst");
    if (ln || dig(shape, "style", "lnRef")) {
      shapePath(sc.ctx, spPr, b, sc.s);
      strokeLine(sc, ln, shape, null);
    } else if (prst === "line") {
      shapePath(sc.ctx, spPr, b, sc.s);
      strokeLine(sc, null, shape, { r: 0.3, g: 0.3, b: 0.3, a: 1 });
    }
    const txBody = kid(shape, "txBody");
    if (txBody && find(txBody, "t")) {
      // undo flips for the text so it reads the right way round
      const ctx = sc.ctx;
      ctx.save();
      if (xf!.flipH || xf!.flipV) {
        ctx.translate(b.x + b.w / 2, b.y + b.h / 2);
        ctx.scale(xf!.flipH ? -1 : 1, xf!.flipV ? -1 : 1);
        ctx.translate(-(b.x + b.w / 2), -(b.y + b.h / 2));
      }
      const sources: TextSource[] = chain.map((c) => ({ bodyPr: dig(c, "txBody", "bodyPr"), lstStyle: dig(c, "txBody", "lstStyle") }));
      const fontRef = dig(shape, "style", "fontRef");
      await drawText(sc, txBody, b, sources, masterTextStyle(sc, ph), {
        fontColor: fontRef ? colorFrom(sc, fontRef) : null,
        shrink: !!ph,
        defaultAnchor: ph && isTitle(ph.type) ? "ctr" : undefined,
      });
      ctx.restore();
    }
  });
}

async function drawPic(sc: SlideCtx, pic: Element, part: Part) {
  const chain = inheritance(sc, pic, part);
  let xf: Xfrm | null = null;
  for (let i = chain.length - 1; i >= 0 && !xf; i--) xf = readXfrm(dig(chain[i], "spPr", "xfrm"));
  if (!xf) return;
  const fill = readFill(sc, pic, part);
  if (!fill || fill.kind !== "image") return;
  const spPr = kid(pic, "spPr");
  await withTransform(sc, xf, async (b) => {
    shapePath(sc.ctx, spPr, b, sc.s);
    await paintFill(sc, fill, b);
    const ln = kid(spPr, "ln");
    if (ln) {
      shapePath(sc.ctx, spPr, b, sc.s);
      strokeLine(sc, ln, pic, null);
    }
  });
}

async function drawCxn(sc: SlideCtx, cxn: Element) {
  const xf = readXfrm(dig(cxn, "spPr", "xfrm"));
  if (!xf) return;
  await withTransform(sc, xf, async (b) => {
    const ctx = sc.ctx;
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.x + b.w, b.y + b.h);
    strokeLine(sc, kid(kid(cxn, "spPr"), "ln"), cxn, { r: 0.3, g: 0.3, b: 0.3, a: 1 });
  });
}

async function drawTable(sc: SlideCtx, frame: Element, tbl: Element, xf: Xfrm, part: Part) {
  const ctx = sc.ctx;
  const s = sc.s;
  const cols = kids(dig(tbl, "tblGrid"), "gridCol").map((c) => attrNum(c, "w", 0) * s);
  const rows = kids(tbl, "tr");
  const tblPr = kid(tbl, "tblPr");
  const firstRow = attrBool(tblPr, "firstRow") ?? false;
  const bandRow = attrBool(tblPr, "bandRow") ?? false;
  // table style: look it up if the file has it, otherwise PowerPoint's default (Medium Style 2, Accent 1)
  const styleId = find(tblPr, "tableStyleId")?.textContent?.trim();
  const style = styleId && sc.tableStyles ? Array.from(sc.tableStyles.getElementsByTagNameNS("*", "tblStyle")).find((t) => t.getAttribute("styleId") === styleId) : null;
  const styleFill = (name: string) => {
    const el = dig(style, name, "tcStyle", "fill");
    const f = el ? readFill(sc, el, part) : null;
    return f?.kind === "solid" ? f.color : null;
  };
  const accent = hexToRgba(sc.theme.colors.accent1 ?? "4472C4");
  const tint = (c: RGBA, t: number) => ({ r: c.r + (1 - c.r) * t, g: c.g + (1 - c.g) * t, b: c.b + (1 - c.b) * t, a: 1 });
  const x0 = xf.x * s;
  let y = xf.y * s;
  for (let ri = 0; ri < rows.length; ri++) {
    const tr = rows[ri];
    const header = firstRow && ri === 0;
    const band = bandRow && !header && (ri - (firstRow ? 1 : 0)) % 2 === 0;
    const rowH = attrNum(tr, "h", 370840) * s;
    let x = x0;
    let ci = 0;
    for (const tc of kids(tr, "tc")) {
      const span = attrNum(tc, "gridSpan", 1);
      const w = cols.slice(ci, ci + span).reduce((a, b) => a + b, 0);
      ci += span;
      if (attrBool(tc, "hMerge") || attrBool(tc, "vMerge")) {
        x += w;
        continue;
      }
      const rowSpan = attrNum(tc, "rowSpan", 1);
      let h = rowH;
      for (let k = 1; k < rowSpan && rows[ri + k]; k++) h += attrNum(rows[ri + k], "h", 370840) * s;
      const tcPr = kid(tc, "tcPr");
      const own = readFill(sc, tcPr, part);
      let bg: RGBA | null = own?.kind === "solid" ? own.color : own?.kind === "none" ? null : null;
      if (!own) {
        if (style) bg = (header ? styleFill("firstRow") : band ? styleFill("band1H") : null) ?? styleFill("wholeTbl");
        else bg = header ? accent : band ? tint(accent, 0.6) : tint(accent, 0.8);
      }
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      if (bg) {
        ctx.fillStyle = css(bg);
        ctx.fill();
      }
      ctx.lineWidth = Math.max(1, 12700 * s);
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      if (style || own) ctx.strokeStyle = "rgba(0,0,0,0.35)";
      ctx.stroke();
      const txBody = kid(tc, "txBody");
      if (txBody && find(txBody, "t")) {
        const ins = {
          l: attrNum(tcPr, "marL", 91440),
          r: attrNum(tcPr, "marR", 91440),
          t: attrNum(tcPr, "marT", 45720),
          b: attrNum(tcPr, "marB", 45720),
        };
        const bodyPr = parseXml(
          `<a:bodyPr xmlns:a="a" lIns="${ins.l}" rIns="${ins.r}" tIns="${ins.t}" bIns="${ins.b}" anchor="${tcPr?.getAttribute("anchor") ?? "t"}"/>`,
        ).documentElement;
        const headerColor = header && !style ? { r: 1, g: 1, b: 1, a: 1 } : null;
        const fakeStyle = parseXml(`<a:lstStyle xmlns:a="a"><a:lvl1pPr><a:defRPr sz="1400"${header ? ' b="1"' : ""}/></a:lvl1pPr></a:lstStyle>`).documentElement;
        await drawText(sc, txBody, { x, y, w, h }, [{ bodyPr, lstStyle: fakeStyle }], null, { fontColor: headerColor, shrink: true });
      }
      x += w;
    }
    y += rowH;
  }
  void frame;
}

/** Bar, line and pie charts drawn from the values cached in the chart part. */
async function drawChart(sc: SlideCtx, chartPath: string, xf: Xfrm) {
  const part = await sc.pkg.part(chartPath);
  if (!part) return;
  const ctx = sc.ctx;
  const s = sc.s;
  const b: Box = { x: xf.x * s, y: xf.y * s, w: xf.w * s, h: xf.h * s };
  const plot = find(part.doc, "plotArea");
  const kind = kids(plot).find((c) => /Chart$/.test(c.localName));
  if (!kind) return;
  const series = kids(kind, "ser").map((ser, i) => {
    const vals = Array.from(dig(ser, "val")?.getElementsByTagNameNS("*", "pt") ?? []).map((p) => Number(kid(p, "v")?.textContent ?? 0));
    const cats = Array.from(dig(ser, "cat")?.getElementsByTagNameNS("*", "pt") ?? []).map((p) => kid(p, "v")?.textContent ?? "");
    const name = find(dig(ser, "tx"), "v")?.textContent ?? `Series ${i + 1}`;
    const fill = readFill(sc, kid(ser, "spPr"), part);
    const color = fill?.kind === "solid" ? fill.color : hexToRgba(sc.theme.colors[`accent${(i % 6) + 1}`] ?? "4472C4");
    return { vals, cats, name, color };
  });
  if (!series.length) return;
  const title = Array.from(find(part.doc, "title")?.getElementsByTagNameNS("*", "t") ?? []).map((t) => t.textContent).join("");
  const font = (px: number, bold = false) => `${bold ? "bold " : ""}${px}px ${fontStack(sc.theme.minor)}`;
  const fs = Math.max(10, b.h * 0.045);
  ctx.save();
  ctx.fillStyle = "#333";
  ctx.textAlign = "center";
  let top = b.y + fs * 0.6;
  if (title) {
    ctx.font = font(fs * 1.3, true);
    ctx.fillText(title, b.x + b.w / 2, top + fs);
    top += fs * 2;
  }
  const area: Box = { x: b.x + fs * 3, y: top, w: b.w - fs * 4, h: b.y + b.h - top - fs * 3 };
  const cats = series[0].cats.length ? series[0].cats : series[0].vals.map((_, i) => String(i + 1));
  if (kind.localName === "pieChart" || kind.localName === "doughnutChart" || kind.localName === "pie3DChart") {
    const vals = series[0].vals;
    const sum = vals.reduce((a, v) => a + Math.max(0, v), 0) || 1;
    const r = Math.min(area.w, area.h) / 2;
    const cx = area.x + area.w / 2;
    const cy = area.y + area.h / 2;
    let a0 = -Math.PI / 2;
    vals.forEach((v, i) => {
      const a1 = a0 + (Math.max(0, v) / sum) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, a0, a1);
      ctx.closePath();
      const pt = Array.from(kids(series[0] && kids(kind, "ser")[0], "dPt")).find((d) => attrNum(kid(d, "idx"), "val", -1) === i);
      const f = pt ? readFill(sc, kid(pt, "spPr"), part) : null;
      ctx.fillStyle = css(f?.kind === "solid" ? f.color : hexToRgba(sc.theme.colors[`accent${(i % 6) + 1}`] ?? "4472C4"));
      ctx.fill();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.stroke();
      const mid = (a0 + a1) / 2;
      ctx.fillStyle = "#222";
      ctx.font = font(fs);
      ctx.fillText(cats[i] ?? "", cx + Math.cos(mid) * r * 1.18, cy + Math.sin(mid) * r * 1.18);
      a0 = a1;
    });
    if (kind.localName === "doughnutChart") {
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.5, 0, Math.PI * 2);
      ctx.fillStyle = "#fff";
      ctx.fill();
    }
    ctx.restore();
    return;
  }
  const all = series.flatMap((x) => x.vals);
  const max = Math.max(0, ...all);
  const min = Math.min(0, ...all);
  const span = max - min || 1;
  const yOf = (v: number) => area.y + area.h - ((v - min) / span) * area.h;
  ctx.strokeStyle = "rgba(0,0,0,0.15)";
  ctx.lineWidth = 1;
  ctx.font = font(fs * 0.85);
  ctx.textAlign = "right";
  for (let k = 0; k <= 4; k++) {
    const v = min + (span * k) / 4;
    const yy = yOf(v);
    ctx.beginPath();
    ctx.moveTo(area.x, yy);
    ctx.lineTo(area.x + area.w, yy);
    ctx.stroke();
    ctx.fillStyle = "#555";
    ctx.fillText(Number(v.toPrecision(3)).toString(), area.x - fs * 0.4, yy + fs * 0.3);
  }
  const n = cats.length || 1;
  const slot = area.w / n;
  ctx.textAlign = "center";
  cats.forEach((c, i) => {
    ctx.fillStyle = "#444";
    ctx.fillText(c.length > 14 ? c.slice(0, 13) + "…" : c, area.x + slot * (i + 0.5), area.y + area.h + fs * 1.3);
  });
  if (kind.localName.startsWith("line") || kind.localName.startsWith("scatter") || kind.localName.startsWith("area")) {
    for (const ser of series) {
      ctx.beginPath();
      ser.vals.forEach((v, i) => {
        const px = area.x + slot * (i + 0.5);
        if (i === 0) ctx.moveTo(px, yOf(v));
        else ctx.lineTo(px, yOf(v));
      });
      ctx.strokeStyle = css(ser.color);
      ctx.lineWidth = Math.max(2, fs * 0.2);
      ctx.stroke();
    }
  } else {
    const gap = slot * 0.25;
    const bw = (slot - gap) / series.length;
    series.forEach((ser, si) => {
      ctx.fillStyle = css(ser.color);
      ser.vals.forEach((v, i) => {
        const px = area.x + slot * i + gap / 2 + bw * si;
        const y0 = yOf(Math.max(0, min));
        const y1 = yOf(v);
        ctx.fillRect(px, Math.min(y0, y1), bw * 0.92, Math.abs(y1 - y0));
      });
    });
  }
  if (series.length > 1) {
    ctx.textAlign = "left";
    let lx = area.x;
    for (const ser of series) {
      ctx.fillStyle = css(ser.color);
      ctx.fillRect(lx, b.y + b.h - fs * 1.1, fs * 0.8, fs * 0.8);
      ctx.fillStyle = "#333";
      ctx.fillText(ser.name, lx + fs, b.y + b.h - fs * 0.4);
      ctx.font = font(fs * 0.85);
      lx += fs * 2 + ctx.measureText(ser.name).width;
    }
  }
  ctx.restore();
}

async function drawFrame(sc: SlideCtx, frame: Element, part: Part) {
  const xf = readXfrm(kid(frame, "xfrm"));
  if (!xf) return;
  const data = dig(frame, "graphic", "graphicData");
  const tbl = kid(data, "tbl");
  if (tbl) return drawTable(sc, frame, tbl, xf, part);
  const uri = data?.getAttribute("uri") ?? "";
  const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  if (uri.endsWith("/chart")) {
    const c = kid(data, "chart");
    const rid = c?.getAttributeNS(R, "id") ?? c?.getAttribute("r:id");
    const target = rid ? part.rels.get(rid)?.target : null;
    if (target) await drawChart(sc, target, xf);
    return;
  }
  if (uri.endsWith("/diagram")) {
    // SmartArt: PowerPoint stores a ready-made drawing of it; draw that
    const relIds = kid(data, "relIds");
    const dm = relIds?.getAttributeNS(R, "dm") ?? relIds?.getAttribute("r:dm");
    let drawing: string | null = null;
    const dataPart = dm ? await sc.pkg.part(part.rels.get(dm)?.target ?? "") : null;
    const ext = dataPart ? find(dataPart.doc, "dataModelExt") : null;
    const relId = ext?.getAttribute("relId");
    if (relId) drawing = part.rels.get(relId)?.target ?? null;
    drawing ??= relOfType(part.rels, "/diagramDrawing");
    const dp = drawing ? await sc.pkg.part(drawing) : null;
    if (!dp) return;
    sc.ctx.save();
    sc.ctx.translate(xf.x * sc.s, xf.y * sc.s);
    await drawTree(sc, find(dp.doc, "spTree"), dp);
    sc.ctx.restore();
  }
}

async function drawTree(sc: SlideCtx, tree: Element | null, part: Part, skipPlaceholders = false) {
  for (const el of kids(tree)) {
    let node: Element | null = el;
    if (el.localName === "AlternateContent") {
      node = kid(kid(el, "Fallback"), "pic") ?? kids(kid(el, "Choice"))[0] ?? kids(kid(el, "Fallback"))[0] ?? null;
      if (!node) continue;
    }
    if (skipPlaceholders && phOf(node)) continue;
    try {
      switch (node.localName) {
        case "sp":
          await drawSp(sc, node, part);
          break;
        case "pic":
          await drawPic(sc, node, part);
          break;
        case "cxnSp":
          await drawCxn(sc, node);
          break;
        case "graphicFrame":
          await drawFrame(sc, node, part);
          break;
        case "grpSp": {
          const gx = dig(node, "grpSpPr", "xfrm");
          const xf = readXfrm(gx);
          const chOff = kid(gx, "chOff");
          const chExt = kid(gx, "chExt");
          const ctx = sc.ctx;
          ctx.save();
          if (xf && chOff && chExt) {
            const s = sc.s;
            const cw = attrNum(chExt, "cx", xf.w) || 1;
            const ch = attrNum(chExt, "cy", xf.h) || 1;
            if (xf.rot || xf.flipH || xf.flipV) {
              const cx = (xf.x + xf.w / 2) * s;
              const cy = (xf.y + xf.h / 2) * s;
              ctx.translate(cx, cy);
              ctx.rotate((xf.rot * Math.PI) / 180);
              ctx.scale(xf.flipH ? -1 : 1, xf.flipV ? -1 : 1);
              ctx.translate(-cx, -cy);
            }
            ctx.translate(xf.x * s, xf.y * s);
            ctx.scale(xf.w / cw, xf.h / ch);
            ctx.translate(-attrNum(chOff, "x", 0) * s, -attrNum(chOff, "y", 0) * s);
          }
          await drawTree(sc, node, part, skipPlaceholders);
          ctx.restore();
          break;
        }
      }
    } catch (e) {
      console.warn("Skipped a shape the renderer could not draw", e);
    }
  }
}

async function drawBackground(sc: SlideCtx, W: number, H: number) {
  const ctx = sc.ctx;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, W, H);
  for (const part of [sc.slide, sc.layout, sc.master]) {
    const bg = dig(find(part.doc, "cSld"), "bg");
    if (!bg) continue;
    const pr = kid(bg, "bgPr");
    let fill: Fill | null = pr ? readFill(sc, pr, part) : null;
    const ref = kid(bg, "bgRef");
    if (!fill && ref) {
      const c = colorFrom(sc, ref);
      // bgRef idx 1001+ points at the theme's background fills; read them, with the ref colour as phClr
      const idx = attrNum(ref, "idx", 0);
      const themePart = await sc.pkg.part(relOfType(sc.master.rels, "/theme") ?? "");
      const list = themePart ? find(themePart.doc, "bgFillStyleLst") : null;
      const style = idx > 1000 && list ? kids(list)[idx - 1001] : null;
      if (style) {
        const holder = parseXml(`<x/>`).documentElement;
        holder.appendChild(style.cloneNode(true));
        fill = readFill(sc, holder, themePart!, c);
      }
      if (!fill && c) fill = { kind: "solid", color: c };
    }
    if (!fill) continue;
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    await paintFill(sc, fill, { x: 0, y: 0, w: W, h: H });
    return;
  }
}

function readTheme(doc: Document | null): Theme {
  const colors: Record<string, string> = {};
  const scheme = find(doc, "clrScheme");
  for (const c of kids(scheme)) {
    const v = kids(c)[0];
    if (!v) continue;
    colors[c.localName] = v.getAttribute("lastClr") ?? v.getAttribute("val") ?? "000000";
  }
  const major = find(find(doc, "majorFont"), "latin")?.getAttribute("typeface") || "Calibri Light";
  const minor = find(find(doc, "minorFont"), "latin")?.getAttribute("typeface") || "Calibri";
  return { colors, major, minor };
}

function textOf(el: Element | null) {
  if (!el) return "";
  return kids(el, "p")
    .map((p) =>
      Array.from(p.getElementsByTagNameNS("*", "t"))
        .map((t) => t.textContent ?? "")
        .join(""),
    )
    .filter((t) => t.trim())
    .join("\n");
}

/** Renders every visible slide of a .pptx to an image, in presentation order. */
export async function renderPptx(zip: JSZip, progress: (done: number, total: number) => void): Promise<RenderedSlide[]> {
  const pkg = new Package(zip);
  const pres = await pkg.part("ppt/presentation.xml");
  if (!pres) throw new Error("This doesn't look like a PowerPoint file.");
  const sz = find(pres.doc, "sldSz");
  const cx = attrNum(sz, "cx", 12192000);
  const cy = attrNum(sz, "cy", 6858000);
  const s = TARGET_W / cx;
  const W = Math.round(cx * s);
  const H = Math.round(cy * s);
  const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const ids = kids(find(pres.doc, "sldIdLst"), "sldId");
  let slidePaths = ids.map((el) => pres.rels.get(el.getAttributeNS(R, "id") ?? el.getAttribute("r:id") ?? "")?.target).filter((p): p is string => !!p);
  if (!slidePaths.length) {
    slidePaths = Object.keys(zip.files)
      .filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f))
      .sort((a, b) => Number(/(\d+)\.xml/.exec(a)![1]) - Number(/(\d+)\.xml/.exec(b)![1]));
  }
  const tsFile = zip.file("ppt/tableStyles.xml");
  const tableStyles = tsFile ? parseXml(await tsFile.async("string")) : null;
  const defaultText = find(pres.doc, "defaultTextStyle");

  // load the theme fonts (or free stand-ins) before measuring any text
  const themes = new Set<string>();
  for (const f of Object.keys(zip.files).filter((f) => /^ppt\/theme\/theme\d+\.xml$/.test(f))) {
    const t = readTheme(parseXml(await zip.file(f)!.async("string")));
    themes.add(t.major);
    themes.add(t.minor);
  }
  await Promise.all(
    [...themes].map((face) => {
      const stand = STAND_INS[face.toLowerCase()];
      return document.fonts.check(`16px "${face}"`) ? Promise.resolve() : googleFont(stand ?? face);
    }),
  );

  const out: RenderedSlide[] = [];
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  for (let i = 0; i < slidePaths.length; i++) {
    progress(i + 1, slidePaths.length);
    const slide = await pkg.part(slidePaths[i]);
    if (!slide) continue;
    if (slide.doc.documentElement.getAttribute("show") === "0") continue;
    const layout = await pkg.part(relOfType(slide.rels, "/slideLayout") ?? "");
    const master = layout ? await pkg.part(relOfType(layout.rels, "/slideMaster") ?? "") : null;
    if (!layout || !master) continue;
    const themePart = await pkg.part(relOfType(master.rels, "/theme") ?? "");
    const theme = readTheme(themePart?.doc ?? null);
    const clrMap: Record<string, string> = {};
    const cm = find(master.doc, "clrMap");
    for (const a of Array.from(cm?.attributes ?? [])) clrMap[a.name] = a.value;
    for (const p of [layout, slide]) {
      const ovr = find(find(p.doc, "clrMapOvr"), "overrideClrMapping");
      for (const a of Array.from(ovr?.attributes ?? [])) clrMap[a.name] = a.value;
    }
    const sc: SlideCtx = { pkg, theme, clrMap, ctx, s, master, layout, slide, defaultText, tableStyles };
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.textAlign = "left";
    await drawBackground(sc, W, H);
    const showMaster = slide.doc.documentElement.getAttribute("showMasterSp") !== "0";
    if (showMaster && layout.doc.documentElement.getAttribute("showMasterSp") !== "0") {
      await drawTree(sc, find(master.doc, "spTree"), master, true);
    }
    if (showMaster) await drawTree(sc, find(layout.doc, "spTree"), layout, true);
    await drawTree(sc, find(slide.doc, "spTree"), slide);

    const titleSp = kids(find(slide.doc, "spTree"), "sp").find((sp) => {
      const ph = phOf(sp);
      return ph && isTitle(ph.type);
    });
    const notesPath = relOfType(slide.rels, "/notesSlide");
    let notes = "";
    if (notesPath) {
      const np = await pkg.part(notesPath);
      const body = kids(find(np?.doc, "spTree"), "sp").find((sp) => phOf(sp)?.type === "body");
      notes = textOf(kid(body, "txBody"));
    }
    const image = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not draw a slide"))), "image/jpeg", 0.9),
    );
    // every text box on the slide, so search can find words on it
    const text = kids(find(slide.doc, "spTree"), "sp")
      .map((sp) => textOf(kid(sp, "txBody")))
      .filter(Boolean)
      .join("\n");
    out.push({ image, title: textOf(kid(titleSp ?? null, "txBody")).replace(/\n/g, " "), notes, number: i + 1, text });
  }
  return out;
}
