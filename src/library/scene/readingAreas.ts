import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/** A stable plan for each arm. Adding a bay never rearranges the ones already furnished. */
const hall = ["salon", "study", "round", "pair", "writing", "round", "sofa", "study", "pair", "salon"] as const;
const wing = ["round", "writing", "pair", "sofa", "study", "salon", "writing", "round", "sofa", "pair", "round", "salon"] as const;
export type Area = typeof hall[number];

export function areaAt(index: number, inWing: boolean): Area {
  const plan = inWing ? wing : hall;
  return plan[index % plan.length];
}

// Woven borders and small eight-pointed rosettes. Only baked once per furniture template.
export function carpet(width: number, depth: number, field: string, round = false) {
  const c = document.createElement("canvas");
  c.width = 768;
  c.height = Math.round(c.width * depth / width);
  const ctx = c.getContext("2d")!;
  const w = c.width, h = c.height;
  const gold = "#dfb16e", ivory = "#efd8a4", ink = "#292636", rust = "#a44730";
  ctx.translate(w / 2, h / 2);
  function band(inset: number, color: string) {
    ctx.fillStyle = color;
    ctx.beginPath();
    if (round) ctx.ellipse(0, 0, w / 2 - inset, h / 2 - inset, 0, 0, Math.PI * 2);
    else ctx.rect(inset - w / 2, inset - h / 2, w - 2 * inset, h - 2 * inset);
    ctx.fill();
  }
  function star(x: number, y: number, r: number, color: string) {
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
      const a = i * Math.PI / 8, d = i % 2 ? r * 0.57 : r;
      ctx.lineTo(x + d * Math.cos(a), y + d * Math.sin(a));
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }
  for (const [i, color] of [[0, ink], [6, gold], [10, field], [19, gold], [23, ink], [59, gold], [63, field], [72, gold], [75, field]] as const) band(i, color);
  if (round) {
    for (let i = 0; i < 48; i++) {
      const angle = i * Math.PI / 24;
      star(Math.cos(angle) * (w / 2 - 41), Math.sin(angle) * (h / 2 - 41), 17, i % 2 ? ivory : rust);
    }
  } else {
    for (const s of [-1, 1]) {
      for (let i = -10; i <= 10; i++) star(i * 34, s * (h / 2 - 41), 16, i % 2 ? ivory : rust);
      const n = Math.round((h - 82) / 34);
      for (let i = 1; i < n; i++) star(s * (w / 2 - 41), (i / n - 0.5) * (h - 82), 16, i % 2 ? gold : ivory);
    }
  }
  for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) {
    const x = i * 48, y = j * 48;
    if (Math.abs(y) > h / 2 - 90 || (round && Math.hypot(x, y) > w / 2 - 90)) continue;
    star(x, y, (i + j) % 2 ? 5 : 10, (i + j) % 2 ? ivory : gold);
  }
  const radius = h * 0.29;
  [gold, ink, rust, ivory, field, gold].forEach((color, i) => star(0, 0, radius * [1, 0.94, 0.73, 0.6, 0.54, 0.29][i], color));
  ctx.fillStyle = "rgba(35,12,8,.12)";
  for (let i = 0; i < h; i += 3) ctx.fillRect(-w / 2, i - h / 2, w, 1);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const rug = new THREE.Mesh(round ? new THREE.CircleGeometry(width / 2, 64) : new THREE.PlaneGeometry(width, depth),
    new THREE.MeshStandardMaterial({ map, roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
  rug.rotation.x = -Math.PI / 2;
  rug.position.y = 0.012;
  return rug;
}

/** Batch the upholstery, turned feet, trim and accessories into a single vertex-coloured mesh per bay. */
export function readingArea(kind: Exclude<Area, "study" | "writing"> | "hearth", wood: THREE.Material) {
  const root = new THREE.Group();
  const parts: THREE.BufferGeometry[] = [];
  const walnut = "#60351f", brass = "#dca755", linen = "#ffdfa6", green = "#267461", red = "#9c3740";
  const hearth = kind === "hearth";
  const round = kind === "round", pair = kind === "pair" || hearth;
  const fabric = kind === "salon" ? green : pair ? "#b34e34" : "#345675";
  root.add(round ? carpet(3.68, 3.68, "#254c51", true) : carpet(pair ? 3.95 : 4.65, 3.35, hearth ? "#822f32" : pair ? "#254654" : "#882f32"));

  let frame = new THREE.Matrix4();
  function part(geometry: THREE.BufferGeometry, color: string, x: number, y: number, z: number, pitch = 0, roll = 0) {
    const geo = geometry.index ? geometry.toNonIndexed() : geometry;
    geo.rotateX(pitch).rotateZ(roll).translate(x, y, z).applyMatrix4(frame);
    const tint = new THREE.Color(color);
    const colors = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) tint.toArray(colors, i);
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    parts.push(geo);
  }
  function turned(x: number, y: number, z: number, top: number, bottom: number, h: number, color: string) {
    part(new THREE.CylinderGeometry(top, bottom, h, 20), color, x, y, z);
  }
  function cushion(x: number, y: number, z: number, w: number, h: number, d: number, color: string, tilt = 0, roll = 0) {
    part(new RoundedBoxGeometry(w, h, d, 2, 0.09), color, x, y, z, tilt, roll);
  }
  // Seats face local +Z, with individual seat pads, sloped backs and rolled arms.
  function seat(x: number, z: number, angle: number, count: number, color: string) {
    frame.makeRotationY(angle).setPosition(x, 0, z);
    const w = count * 0.74 + 0.34;
    for (const s of [-1, 1]) {
      const side = s * (w / 2 - 0.1);
      for (const end of [-1, 1]) turned(side, 0.12, end * 0.32, 0.06, 0.038, 0.22, walnut);
      cushion(side, 0.49, 0, 0.2, 0.54, 0.92, color);
      part(new THREE.CylinderGeometry(0.113, 0.113, 0.9, 12), color, side, 0.71, 0.02, Math.PI / 2);
      part(new THREE.SphereGeometry(0.023, 8, 5), brass, side, 0.71, 0.47);
    }
    cushion(0, 0.28, 0, w - 0.1, 0.25, 0.88, color);
    cushion(0, 0.69, -0.39, w, 0.89, 0.22, color, -0.12);
    for (let i = 0; i < count; i++) {
      const dx = (i - (count - 1) / 2) * 0.74;
      cushion(dx, 0.46, 0.1, 0.73, 0.19, 0.75, color);
      cushion(dx, 0.82, -0.25, 0.73, 0.57, 0.18, color, -0.18);
      for (const s of [-1, 1]) part(new THREE.SphereGeometry(0.026, 6, 4), walnut, dx + s * 0.16, 0.84, -0.165);
    }
    if (!round) {
      const side = x > 0 ? 1 : -1;
      cushion(side * (w / 2 - 0.41), 0.76, 0.03, 0.43, 0.43, 0.19, x > 0 ? linen : "#e4a43c", -0.27, side * -0.26);
      if (count > 1) cushion(w / 2 - 0.43, 0.75, 0.05, 0.44, 0.4, 0.21, linen, -0.3, 0.23);
    }
    frame.identity();
  }
  if (round) {
    for (let i = 0; i < 3; i++) {
      const a = i * 2 * Math.PI / 3 + 0.26;
      seat(-Math.sin(a) * 1.38, -Math.cos(a) * 1.38, a, 1, red);
    }
  } else if (hearth) {
    seat(-1.22, -0.12, 2.24, 1, green);
    seat(1.22, -0.12, -2.24, 1, green);
  } else if (pair) {
    seat(-1.04, -0.26, 1.03, 1, fabric);
    seat(1.04, -0.26, -1.03, 1, fabric);
  } else {
    seat(0, -0.85, 0, 3, fabric);
    seat(kind === "salon" ? -1.58 : 1.58, 0.58, kind === "salon" ? 2.02 : -2.02, 1, kind === "salon" ? red : "#b56232");
  }

  const z = round ? 0 : hearth ? -0.35 : pair ? 0.28 : 0.53;
  const height = round ? 0.79 : 0.5;
  const r = round ? 0.88 : pair ? 0.49 : 0.63;
  const table = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.085, 48), wood);
  table.position.set(0, height - 0.0425, z);
  root.add(table);
  turned(0, height - 0.095, z, r - 0.035, r - 0.07, 0.04, brass);
  turned(0, height / 2, z, 0.115, 0.16, height - 0.14, walnut);
  turned(0, 0.08, z, r * 0.38, r * 0.57, 0.13, walnut);
  turned(0, 0.17, z, 0.16, 0.19, 0.05, brass);
  // A leather-bound open book with a ribbon and a cup of tea.
  const pageZ = z + (round ? 0.5 : 0.11);
  frame.makeRotationY(-0.2).setPosition(-0.12, height, pageZ);
  for (const s of [-1, 1]) {
    part(new THREE.BoxGeometry(0.222, 0.015, 0.308), red, s * 0.11, 0.018, 0, 0, s * 0.085);
    part(new THREE.BoxGeometry(0.205, 0.038, 0.29), "#fff0cb", s * 0.105, 0.045, 0, 0, s * 0.085);
    if (hearth) {
      for (let line = 0; line < 10; line++) {
        const run = line === 9 ? 0.084 : 0.147;
        part(new THREE.BoxGeometry(run, 0.002, 0.005), "#aa825d", s * 0.105, 0.065, -0.105 + line * 0.022, 0, s * 0.085);
      }
    }
  }
  part(new THREE.BoxGeometry(0.018, 0.008, 0.22), red, 0, 0.06, 0.085);
  frame.identity();
  turned(0.27, height + 0.012, z + 0.07, 0.115, 0.09, 0.022, linen);
  turned(0.27, height + 0.08, z + 0.07, 0.078, 0.052, 0.12, linen);
  turned(0.27, height + 0.141, z + 0.07, 0.067, 0.067, 0.004, walnut);
  part(new THREE.TorusGeometry(0.038, 0.011, 6, 12), linen, 0.344, height + 0.085, z + 0.07);

  // The fabric shade glows even in bays beyond the fixed pool of point lights.
  const lampX = round || pair ? 0 : kind === "salon" ? 1.65 : -1.65;
  const lampZ = round ? 0 : pair ? -0.94 : -0.65;
  if (!hearth) {
    const base = round ? height : 0, h = round ? 0.62 : 1.83;
    turned(lampX, base + 0.04, lampZ, 0.15, 0.21, 0.08, brass);
    turned(lampX, base + h / 2, lampZ, 0.024, 0.032, h, brass);
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.205, 0.36, 0.42, 32, 1, true),
      new THREE.MeshStandardMaterial({ color: linen, emissive: "#ffb858", emissiveIntensity: round ? 0.72 : 0.98, roughness: 1 }));
    shade.position.set(lampX, base + h, lampZ);
    shade.material.side = THREE.DoubleSide;
    const diffuser = new THREE.Mesh(new THREE.CircleGeometry(0.21, 32),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(1.65, 1.04, 0.46) }));
    diffuser.rotation.x = -Math.PI / 2;
    diffuser.position.set(lampX, base + h + 0.205, lampZ);
    root.add(shade, diffuser);
    for (const side of [-1, 1]) {
      const radius = side === 1 ? 0.21 : 0.365;
      part(new THREE.TorusGeometry(radius, 0.012, 5, 32), brass, lampX, base + h + side * 0.21, lampZ, Math.PI / 2);
    }
    turned(lampX, base + h + 0.25, lampZ, 0.035, 0.06, 0.07, brass);
  }
  root.add(new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.76 })));
  return { root, lampX, lampZ, height, z };
}

/** Low enough that the camera can look over the back while a book opens. */
export function deskChair(wood: THREE.Material) {
  const chair = new THREE.Group();
  const leather = new THREE.MeshStandardMaterial({ color: "#396d51", roughness: 0.54 });
  const frame: THREE.BufferGeometry[] = [];
  for (const x of [-0.31, 0.31]) {
    for (const z of [-0.24, 0.24]) {
      frame.push(new THREE.CylinderGeometry(0.046, 0.03, 0.46, 10).translate(x, 0.24, z));
    }
    frame.push(new THREE.BoxGeometry(0.06, 0.78, 0.06).translate(x, 0.82, 0.26));
    frame.push(new THREE.BoxGeometry(0.05, 0.26, 0.05).translate(x, 0.58, -0.18));
    frame.push(new THREE.BoxGeometry(0.09, 0.06, 0.54).translate(x, 0.73, 0.015));
  }
  frame.push(new THREE.BoxGeometry(0.7, 0.065, 0.63).translate(0, 0.43, 0));
  frame.push(new THREE.BoxGeometry(0.72, 0.065, 0.09).translate(0, 1.22, 0.26));
  const pad = new THREE.Mesh(new RoundedBoxGeometry(0.63, 0.12, 0.58, 2, 0.05), leather);
  pad.position.set(0, 0.51, -0.03);
  const back = new THREE.Mesh(new RoundedBoxGeometry(0.59, 0.57, 0.135, 2, 0.055), leather);
  back.position.set(0, 0.91, 0.26);
  chair.add(new THREE.Mesh(mergeGeometries(frame)!, wood), pad, back);
  chair.position.set(-0.02, 0, 1.12);
  chair.rotation.y = -0.13;
  return chair;
}
