import * as THREE from "three";

export const SERIF_DISPLAY = '"Cormorant Garamond", "EB Garamond", Georgia, serif';

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  return { c, ctx };
}

function toTexture(c: HTMLCanvasElement, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Loads an image texture; resolves to null if the file is missing. */
export function loadTexture(url: string, repeat?: [number, number]): Promise<THREE.Texture | null> {
  return new Promise((resolve) => {
    new THREE.TextureLoader().load(
      url,
      (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 8;
        if (repeat) {
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.repeat.set(repeat[0], repeat[1]);
        }
        resolve(t);
      },
      undefined,
      () => resolve(null),
    );
  });
}

let leatherImage: HTMLImageElement | null = null;
export function setLeatherImage(img: HTMLImageElement | null) {
  leatherImage = img;
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else line = test;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].replace(/\s*\S*$/, "") + "…";
    return kept;
  }
  return lines;
}

const spineCache = new Map<string, THREE.Texture>();
let gilded = false;
/** The "gold leaf" gift: every spine gets tooled gilt panels and a gold title. */
export function setGildedSpines(on: boolean) {
  gilded = on;
}

/** Book spine: tinted leather, gilt bands, and the title set vertically in gold. */
export function spineTexture(color: string, title: string | null): THREE.Texture {
  const key = `${color}|${title ?? ""}|${gilded ? "g" : ""}`;
  const hit = spineCache.get(key);
  if (hit) return hit;
  const W = 96;
  const H = 384;
  const { c, ctx } = canvas(W, H);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, W, H);
  if (leatherImage) {
    ctx.globalCompositeOperation = "multiply";
    ctx.globalAlpha = 0.55;
    ctx.drawImage(leatherImage, 0, 0, W, H);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  }
  // rounded spine shading
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, "rgba(0,0,0,0.45)");
  g.addColorStop(0.3, "rgba(255,255,255,0.10)");
  g.addColorStop(0.55, "rgba(255,255,255,0.04)");
  g.addColorStop(1, "rgba(0,0,0,0.5)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // gilt bands
  const gold = "#d9b45a";
  ctx.fillStyle = gold;
  for (const y of [22, 32, H - 36, H - 26]) ctx.fillRect(6, y, W - 12, 3);
  if (gilded) {
    // gold leaf: solid gilt caps, raised bands and a tooled frame
    const leaf = ctx.createLinearGradient(0, 0, W, 0);
    leaf.addColorStop(0, "#8a6420");
    leaf.addColorStop(0.35, "#f6dc8c");
    leaf.addColorStop(0.6, "#d9ad4c");
    leaf.addColorStop(1, "#7a561a");
    ctx.fillStyle = leaf;
    ctx.fillRect(0, 0, W, 16);
    ctx.fillRect(0, H - 16, W, 16);
    for (const y of [44, H - 52]) ctx.fillRect(4, y, W - 8, 7);
    ctx.strokeStyle = "#e9c66b";
    ctx.lineWidth = 2;
    ctx.strokeRect(12, 60, W - 24, H - 120);
    ctx.lineWidth = 1;
    ctx.strokeRect(17, 65, W - 34, H - 130);
  }
  if (title) {
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = "#f0d58a";
    ctx.shadowColor = "rgba(0,0,0,0.6)";
    ctx.shadowBlur = 2;
    let size = 30;
    ctx.font = `600 ${size}px ${SERIF_DISPLAY}`;
    let lines = wrapLines(ctx, title, H - 100, 2);
    while (lines.some((l) => ctx.measureText(l).width > H - 100) && size > 16) {
      size -= 2;
      ctx.font = `600 ${size}px ${SERIF_DISPLAY}`;
      lines = wrapLines(ctx, title, H - 100, 2);
    }
    if (lines.length === 2 && size > 24) {
      size = 24;
      ctx.font = `600 ${size}px ${SERIF_DISPLAY}`;
      lines = wrapLines(ctx, title, H - 100, 2);
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const lh = size * 1.05;
    lines.forEach((l, i) => ctx.fillText(l, 0, (i - (lines.length - 1) / 2) * lh));
    ctx.restore();
  } else {
    // blank book: a small gilt lozenge
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.rotate(Math.PI / 4);
    ctx.strokeStyle = gold;
    ctx.lineWidth = 2;
    ctx.strokeRect(-8, -8, 16, 16);
    ctx.restore();
  }
  const t = toTexture(c);
  spineCache.set(key, t);
  return t;
}

const coverCache = new Map<string, THREE.Texture>();
/** Front/back cover: tinted leather with a gilt frame. */
export function coverTexture(color: string): THREE.Texture {
  const hit = coverCache.get(color);
  if (hit) return hit;
  const { c, ctx } = canvas(256, 320);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 256, 320);
  if (leatherImage) {
    ctx.globalCompositeOperation = "multiply";
    ctx.globalAlpha = 0.55;
    ctx.drawImage(leatherImage, 0, 0, 256, 320);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  }
  ctx.strokeStyle = "rgba(217,180,90,0.85)";
  ctx.lineWidth = 3;
  ctx.strokeRect(18, 18, 220, 284);
  ctx.lineWidth = 1;
  ctx.strokeRect(26, 26, 204, 268);
  const t = toTexture(c);
  coverCache.set(color, t);
  return t;
}

/** Page-block edge texture: thin horizontal paper lines. */
export function pageEdgeTexture(): THREE.Texture {
  const { c, ctx } = canvas(64, 64);
  ctx.fillStyle = "#e9dcc0";
  ctx.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 2) {
    ctx.fillStyle = `rgba(120,95,60,${0.08 + Math.random() * 0.1})`;
    ctx.fillRect(0, y, 64, 1);
  }
  return toTexture(c);
}

/** Brass plaque with an engraved subject name, mounted on top of each bookcase. */
export function signTexture(title: string, count: number, highlighted: boolean): THREE.Texture {
  const W = 1024;
  const H = 256;
  const { c, ctx } = canvas(W, H);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, highlighted ? "#3b2a17" : "#2c1f12");
  g.addColorStop(1, highlighted ? "#2a1c0e" : "#1d140b");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // brass frame
  const brass = ctx.createLinearGradient(0, 0, W, H);
  brass.addColorStop(0, "#b8913f");
  brass.addColorStop(0.5, "#f3d68b");
  brass.addColorStop(1, "#a07a2e");
  ctx.strokeStyle = brass;
  ctx.lineWidth = 14;
  ctx.strokeRect(10, 10, W - 20, H - 20);
  ctx.lineWidth = 3;
  ctx.strokeRect(30, 30, W - 60, H - 60);
  ctx.fillStyle = brass;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (!title) {
    // an empty plaque waiting for its engraving
    ctx.font = `italic 500 76px ${SERIF_DISPLAY}`;
    ctx.fillStyle = highlighted ? "rgba(243,214,139,0.95)" : "rgba(243,214,139,0.6)";
    ctx.fillText("Name this bookcase", W / 2, H / 2 - 12);
    ctx.font = `500 34px ${SERIF_DISPLAY}`;
    ctx.fillStyle = "rgba(243,214,139,0.5)";
    ctx.fillText("click to engrave", W / 2, H - 58);
    return toTexture(c);
  }
  let size = 120;
  ctx.font = `700 ${size}px ${SERIF_DISPLAY}`;
  while (ctx.measureText(title).width > W - 140 && size > 50) {
    size -= 6;
    ctx.font = `700 ${size}px ${SERIF_DISPLAY}`;
  }
  ctx.shadowColor = highlighted ? "rgba(255,220,140,0.9)" : "rgba(0,0,0,0.7)";
  ctx.shadowBlur = highlighted ? 24 : 4;
  ctx.fillText(title, W / 2, H / 2 - 14);
  ctx.shadowBlur = 0;
  ctx.font = `500 34px ${SERIF_DISPLAY}`;
  ctx.fillStyle = "rgba(243,214,139,0.75)";
  ctx.fillText(count === 1 ? "1 book" : `${count} books`, W / 2, H - 58);
  return toTexture(c);
}

/** Coffered stone vault, echoing the reference reading room. */
export function cofferTexture(): THREE.Texture {
  const S = 512;
  const { c, ctx } = canvas(S, S);
  ctx.fillStyle = "#cbb894";
  ctx.fillRect(0, 0, S, S);
  const pad = 46;
  for (let i = 0; i < 5; i++) {
    const inset = pad + i * 18;
    const shade = 150 - i * 18;
    ctx.fillStyle = `rgb(${shade + 40},${shade + 25},${shade})`;
    ctx.fillRect(inset, inset, S - inset * 2, S - inset * 2);
  }
  ctx.strokeStyle = "rgba(255,245,220,0.35)";
  ctx.lineWidth = 4;
  ctx.strokeRect(pad, pad, S - pad * 2, S - pad * 2);
  // rosette
  ctx.fillStyle = "#d8c08a";
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, 34, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#9c8352";
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(S / 2 + Math.cos(a) * 22, S / 2 + Math.sin(a) * 22, 8, 0, Math.PI * 2);
    ctx.fill();
  }
  // stone noise
  for (let n = 0; n < 2500; n++) {
    ctx.fillStyle = `rgba(60,45,25,${Math.random() * 0.06})`;
    ctx.fillRect(Math.random() * S, Math.random() * S, 2, 2);
  }
  const t = toTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Long crimson runner for the central aisle. */
export function rugTexture(): THREE.Texture {
  const W = 256;
  const H = 1024;
  const { c, ctx } = canvas(W, H);
  ctx.fillStyle = "#5e1414";
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "#c79a45";
  ctx.lineWidth = 6;
  ctx.strokeRect(14, 14, W - 28, H - 28);
  ctx.strokeStyle = "#2a0808";
  ctx.lineWidth = 12;
  ctx.strokeRect(30, 30, W - 60, H - 60);
  ctx.fillStyle = "rgba(199,154,69,0.55)";
  for (let y = 90; y < H - 60; y += 90) {
    ctx.save();
    ctx.translate(W / 2, y);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-18, -18, 36, 36);
    ctx.restore();
  }
  for (let n = 0; n < 5000; n++) {
    ctx.fillStyle = `rgba(0,0,0,${Math.random() * 0.12})`;
    ctx.fillRect(Math.random() * W, Math.random() * H, 1, 2);
  }
  return toTexture(c);
}

/** Soft radial gradient used for lamp light pools and glows. */
export function radialTexture(inner: string, outer: string): THREE.Texture {
  const { c, ctx } = canvas(256, 256);
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return toTexture(c);
}

/** Fallback window view used if the generated winter image is unavailable. */
export function fallbackWinter(): THREE.Texture {
  const { c, ctx } = canvas(512, 256);
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, "#0d1a3a");
  g.addColorStop(0.6, "#2b4a7a");
  g.addColorStop(1, "#dfe8f5");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);
  ctx.fillStyle = "#e9f0fa";
  ctx.fillRect(0, 200, 512, 56);
  return toTexture(c);
}

/** Plain colour fallback for a missing tiling texture. */
export function solidTexture(color: string): THREE.Texture {
  const { c, ctx } = canvas(4, 4);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 4, 4);
  return toTexture(c);
}

/** Large patterned rug for under the reading tables. */
export function bigRugTexture(): THREE.Texture {
  const W = 1024;
  const H = 640;
  const { c, ctx } = canvas(W, H);
  ctx.fillStyle = "#a12f2c";
  ctx.fillRect(0, 0, W, H);
  // borders
  ctx.fillStyle = "#e08a3c";
  ctx.fillRect(0, 0, W, 26);
  ctx.fillRect(0, H - 26, W, 26);
  ctx.fillRect(0, 0, 26, H);
  ctx.fillRect(W - 26, 0, 26, H);
  ctx.fillStyle = "#6e1d1f";
  ctx.fillRect(26, 26, W - 52, 44);
  ctx.fillRect(26, H - 70, W - 52, 44);
  ctx.fillRect(26, 26, 44, H - 52);
  ctx.fillRect(W - 70, 26, 44, H - 52);
  ctx.fillStyle = "#f2d9a0";
  for (let x = 40; x < W - 40; x += 22) {
    ctx.fillRect(x, 44, 8, 8);
    ctx.fillRect(x, H - 52, 8, 8);
  }
  for (let y = 70; y < H - 70; y += 22) {
    ctx.fillRect(44, y, 8, 8);
    ctx.fillRect(W - 52, y, 8, 8);
  }
  // dotted field
  const dots = ["#f2b84b", "#f2d9a0", "#3a6f8f", "#e08a3c"];
  let i = 0;
  for (let y = 100; y < H - 90; y += 26) {
    for (let x = 100 + ((y / 26) % 2) * 13; x < W - 90; x += 26) {
      ctx.fillStyle = dots[i++ % dots.length];
      ctx.fillRect(x - 3, y - 3, 6, 6);
    }
  }
  // central medallion
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.scale(1.6, 1);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = "#6e1d1f";
  ctx.fillRect(-110, -110, 220, 220);
  ctx.strokeStyle = "#e08a3c";
  ctx.lineWidth = 10;
  ctx.strokeRect(-92, -92, 184, 184);
  ctx.fillStyle = "#f2b84b";
  ctx.fillRect(-34, -34, 68, 68);
  ctx.restore();
  for (let n = 0; n < 9000; n++) {
    ctx.fillStyle = `rgba(0,0,0,${Math.random() * 0.1})`;
    ctx.fillRect(Math.random() * W, Math.random() * H, 1, 2);
  }
  return toTexture(c);
}

/** Dark blue backdrop the cutaway room floats in. */
export function backdropTexture(): THREE.Texture {
  const { c, ctx } = canvas(512, 512);
  const g = ctx.createRadialGradient(256, 230, 20, 256, 256, 380);
  g.addColorStop(0, "#3a2a1e");
  g.addColorStop(0.55, "#1c130d");
  g.addColorStop(1, "#080504");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);
  return toTexture(c);
}

/** Oval braided rug for the fireside. */
export function ovalRugTexture(): THREE.Texture {
  const S = 512;
  const { c, ctx } = canvas(S, S);
  const rings = ["#6e2a1c", "#c7863a", "#3f5a3a", "#a8452c", "#e2c58e", "#5a2416", "#8f6a2e", "#2f4630", "#b5542f", "#d9b47a"];
  for (let i = 0; i < rings.length; i++) {
    const r = (S / 2) * (1 - i / rings.length) - 2;
    ctx.beginPath();
    ctx.arc(S / 2, S / 2, Math.max(4, r), 0, Math.PI * 2);
    ctx.fillStyle = rings[i];
    ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,0.25)";
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  // braid texture: little diagonal ticks round each ring
  ctx.strokeStyle = "rgba(255,235,200,0.12)";
  ctx.lineWidth = 2;
  for (let i = 0; i < 1600; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.random() * (S / 2 - 6);
    const x = S / 2 + Math.cos(a) * r;
    const y = S / 2 + Math.sin(a) * r;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a + 0.8) * 6, y + Math.sin(a + 0.8) * 6);
    ctx.stroke();
  }
  const t = toTexture(c);
  return t;
}

/** Old red brick for the fireplace surround. */
export function brickTexture(): THREE.Texture {
  const W = 512;
  const H = 512;
  const { c, ctx } = canvas(W, H);
  ctx.fillStyle = "#d8c8ae";
  ctx.fillRect(0, 0, W, H);
  const bw = 64;
  const bh = 28;
  for (let row = 0; row * bh < H; row++) {
    const off = row % 2 ? bw / 2 : 0;
    for (let x = -bw; x < W + bw; x += bw) {
      const shade = 0.75 + Math.random() * 0.35;
      const r = Math.round(150 * shade);
      const g = Math.round(68 * shade);
      const b = Math.round(48 * shade);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(x + off + 2, row * bh + 2, bw - 4, bh - 4);
    }
  }
  const t = toTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** A small oil painting of a snowy landscape, for over the mantel. */
export function paintingTexture(): THREE.Texture {
  const W = 512;
  const H = 360;
  const { c, ctx } = canvas(W, H);
  const sky = ctx.createLinearGradient(0, 0, 0, H * 0.6);
  sky.addColorStop(0, "#2b3a5c");
  sky.addColorStop(1, "#c9a27a");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#f1e6cf";
  ctx.beginPath();
  ctx.arc(W * 0.72, H * 0.28, 26, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#4a5a72";
  ctx.beginPath();
  ctx.moveTo(0, H * 0.62);
  ctx.lineTo(W * 0.25, H * 0.38);
  ctx.lineTo(W * 0.45, H * 0.58);
  ctx.lineTo(W * 0.68, H * 0.34);
  ctx.lineTo(W, H * 0.6);
  ctx.lineTo(W, H);
  ctx.lineTo(0, H);
  ctx.fill();
  ctx.fillStyle = "#e9eef5";
  ctx.fillRect(0, H * 0.66, W, H);
  ctx.fillStyle = "#1f3a2a";
  for (let i = 0; i < 9; i++) {
    const x = 30 + i * 55 + (i % 2) * 12;
    const h = 60 + (i % 3) * 22;
    ctx.beginPath();
    ctx.moveTo(x, H * 0.7 - h);
    ctx.lineTo(x - 18, H * 0.72);
    ctx.lineTo(x + 18, H * 0.72);
    ctx.fill();
  }
  ctx.fillStyle = "#ffcf7a";
  ctx.fillRect(W * 0.52, H * 0.6, 14, 10);
  // varnish and brush grain
  for (let i = 0; i < 3000; i++) {
    ctx.fillStyle = `rgba(${Math.random() > 0.5 ? "255,240,210" : "40,25,10"},${Math.random() * 0.05})`;
    ctx.fillRect(Math.random() * W, Math.random() * H, 3, 1);
  }
  return toTexture(c);
}

/** The gilt band of lettering running along the top of the walls. */
export function friezeTexture(): THREE.Texture {
  const W = 1024;
  const H = 96;
  const { c, ctx } = canvas(W, H);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#3a2111");
  g.addColorStop(0.5, "#4a2a15");
  g.addColorStop(1, "#2c180c");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const gold = ctx.createLinearGradient(0, 0, 0, H);
  gold.addColorStop(0, "#f3d68b");
  gold.addColorStop(0.5, "#c9a05a");
  gold.addColorStop(1, "#8a6a2e");
  ctx.fillStyle = gold;
  ctx.fillRect(0, 6, W, 4);
  ctx.fillRect(0, H - 10, W, 4);
  ctx.font = `600 44px ${SERIF_DISPLAY}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("· STUDIUM · SAPIENTIA · LIBRI · LUX · MEMORIA ·", W / 2, H / 2 + 2);
  const t = toTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

/** Leaded lights for the great window: diamond panes, warm glass, colour in the head. */
export function leadedGlassTexture(index: number): THREE.Texture {
  const W = 512;
  const H = 1024;
  const { c, ctx } = canvas(W, H);
  ctx.clearRect(0, 0, W, H);
  // faint warm tint over most of the glass, so the view shows through
  ctx.fillStyle = "rgba(255,220,160,0.16)";
  ctx.fillRect(0, 0, W, H);
  // The rose is centred on the stone tracery. The lower panes stay clear for the snow.
  const [ink, gem, light] = [
    ["#172d55", "#28777a", "#8fc7c0"],
    ["#442042", "#923f47", "#e79a68"],
    ["#173b42", "#277756", "#98cda4"],
  ][index % 3];
  ctx.save();
  ctx.globalAlpha = 0.88;
  ctx.fillStyle = ink;
  ctx.fillRect(0, 0, W, 359);
  ctx.strokeStyle = "#efbe68";
  ctx.lineWidth = 3;
  ctx.translate(W / 2, 185);
  for (let i = 0; i < 24; i++) {
    ctx.beginPath();
    ctx.moveTo(0, -72);
    ctx.lineTo(-16, -123);
    ctx.lineTo(0, -163);
    ctx.lineTo(16, -123);
    ctx.closePath();
    ctx.fillStyle = i % 2 ? gem : light;
    ctx.fill();
    ctx.stroke();
    ctx.rotate(Math.PI / 12);
  }
  ctx.fillStyle = "#ffca62";
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.ellipse(45, 0, 25, 22, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.rotate(Math.PI / 3);
  }
  ctx.restore();
  ctx.fillStyle = "#f4c477";
  for (let i = 0; i < 16; i++) {
    const x = 16 + i * 32;
    ctx.beginPath();
    ctx.moveTo(x, 336);
    ctx.lineTo(x + 13, 357);
    ctx.lineTo(x, 378);
    ctx.lineTo(x - 13, 357);
    ctx.fill();
  }
  ctx.fillRect(0, 383, W, 4);
  const frost = ctx.createLinearGradient(0, H - 140, 0, H);
  frost.addColorStop(0, "rgba(213,234,255,0)");
  frost.addColorStop(1, "rgba(236,245,255,.55)");
  ctx.fillStyle = frost;
  ctx.fillRect(0, H - 140, W, 140);
  // the leading: a diamond lattice
  ctx.strokeStyle = "rgba(40,30,22,0.54)";
  ctx.lineWidth = 2.5;
  const d = 52;
  for (let k = -H; k < W + H; k += d) {
    ctx.beginPath();
    ctx.moveTo(k, 0);
    ctx.lineTo(k + H * 0.7, H);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(k, 0);
    ctx.lineTo(k - H * 0.7, H);
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = true;
  return t;
}
