import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { ShelfView } from "../types";
import { BOOKS_PER_ROW } from "../topics";
import {
  backdropTexture,
  bigRugTexture,
  coverTexture,
  fallbackWinter,
  loadTexture,
  pageEdgeTexture,
  radialTexture,
  setLeatherImage,
  signTexture,
  solidTexture,
  spineTexture,
} from "./textures";

/* ------------------------------------------------------------------ */
/* Room layout (metres). The room is a cutaway: a floor slab with a    */
/* back wall and a left wall, no ceiling, seen from outside.           */
/* ------------------------------------------------------------------ */
const HALF_W = 14;
const Z_BACK = -9;
const Z_FRONT = 7;
const WALL_H = 6.8;
const WALL_T = 0.5;
const SLAB_D = 0.8;
const CHAMFER = 3.6;

const CASE_W = 3.6;
const CASE_D = 0.55;
const ROW_H = 0.76;
const ROW_BASE = 0.15;
const CASE_ROWS = 6;
const CASE_H = ROW_BASE + CASE_ROWS * ROW_H + 0.04;
const USER_ROW_ORDER = [2, 1, 3];
const DECO_ROWS = [0, 4, 5];
/** Five bookcases along the back wall, three along the left wall. */
const BACK_CASE_X = [-10.4, -6.6, -2.8, 1.0, 4.8];
const LEFT_CASE_Z = [-5.6, -1.8, 2.0];

type Win = { c: number; w: number; bottom: number; spring: number };
const BACK_WINDOW: Win = { c: 9.9, w: 2.8, bottom: 1.3, spring: 4.7 };
const LEFT_WINDOW: Win = { c: 5.3, w: 2.2, bottom: 1.35, spring: 4.5 };

const TABLES: [number, number][] = [
  [-6, -3.0],
  [1.8, -3.0],
  [-6, 1.5],
  [1.8, 1.5],
];
const TABLE_W = 5.6;
const TABLE_D = 1.6;
const TABLE_H = 0.78;

const DESK = new THREE.Vector3(7.0, 0, 4.3);
const DESK_H = 0.8;
const TREE = new THREE.Vector3(11.6, 0, -6.4);

const HALL_TARGET = new THREE.Vector3(-0.5, 1.4, -1.2);
const HALL_FOV = 34;
const HALL_BOUNDS = [
  [-HALF_W - WALL_T, -SLAB_D, Z_BACK - WALL_T],
  [HALF_W, -SLAB_D, Z_BACK - WALL_T],
  [HALF_W, -SLAB_D, Z_FRONT - CHAMFER],
  [HALF_W - CHAMFER, -SLAB_D, Z_FRONT],
  [-HALF_W - WALL_T, -SLAB_D, Z_FRONT],
  [-HALF_W - WALL_T, WALL_H, Z_BACK - WALL_T],
  [HALF_W, WALL_H, Z_BACK - WALL_T],
  [-HALF_W - WALL_T, WALL_H, Z_FRONT],
].map(([x, y, z]) => new THREE.Vector3(x, y, z));

const PAINT = {
  wall: "#6f8660",
  wainscot: "#55704c",
  trim: "#e2b98c",
  slabSide: "#3a2a2e",
  case: "#4d6b45",
  caseDark: "#33492f",
  frame: "#efe3c8",
};

export type SceneCallbacks = {
  onShelfClick: (shelfId: string) => void;
  onBookClick: (shelfId: string, slot: number) => void;
  onHover: (info: { label: string; x: number; y: number } | null) => void;
};

type Ease = (k: number) => number;
const easeInOut: Ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

type Tween = {
  start: number;
  dur: number;
  ease: Ease;
  update: (k: number) => void;
  resolve: () => void;
};

type CaseRecord = {
  id: string;
  index: number;
  group: THREE.Group;
  hit: THREE.Mesh;
  sign: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  books: THREE.Mesh[];
  signature: string;
  view: ShelfView;
  front: THREE.Vector3; // world point at the centre of the case front
  normal: THREE.Vector3; // world direction the case faces
  hovered: boolean;
};

type BookData = {
  shelfId: string;
  slot: number;
  baseZ: number;
  hover: number;
  hoverTarget: number;
};

type Snowfall = { points: THREE.Points; top: number; bottom: number };

function rand(seed: number) {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** Every lit solid casts and receives shadows; glows, sprites and pick volumes do not. */
function enableShadows(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    if (mats.every((x) => (x as THREE.MeshStandardMaterial).isMeshStandardMaterial && !x.transparent)) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });
}

function archPath(c: number, w: number, bottom: number, spring: number, grow = 0) {
  const p = new THREE.Path();
  const hw = w / 2 + grow;
  p.moveTo(c - hw, bottom - grow);
  p.lineTo(c + hw, bottom - grow);
  p.lineTo(c + hw, spring);
  p.absarc(c, spring, hw, 0, Math.PI, false);
  p.lineTo(c - hw, bottom - grow);
  return p;
}

export class LibraryScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private fitCam = new THREE.PerspectiveCamera(HALL_FOV, 1, 0.1, 400);
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private container: HTMLElement;
  private cb: SceneCallbacks;
  private assetBase: string;

  private cases: CaseRecord[] = [];
  private tweens: Tween[] = [];
  private raf = 0;
  private last = 0;
  private elapsed = 0;
  private disposed = false;
  private shadowsDirty = true;

  private mode: "hall" | "shelf" | "reading" | "busy" = "hall";
  private focusedCase: CaseRecord | null = null;
  /** Orbit of the overview camera around the room. */
  private az = 0.52;
  private el = 0.46;
  private zoom = 1;
  private hallPos = new THREE.Vector3(30, 25, 40);
  private hallLook = HALL_TARGET.clone();
  private camPos = new THREE.Vector3(30, 25, 40);
  private camLook = HALL_TARGET.clone();
  private pointerNdc = new THREE.Vector2(0, 0);
  private parallax = new THREE.Vector2(0, 0);

  private raycaster = new THREE.Raycaster();
  private hoveredBook: THREE.Mesh | null = null;
  private down: { x: number; y: number; az: number; el: number; moved: boolean } | null = null;

  private focusLight!: THREE.PointLight;
  private snowfalls: Snowfall[] = [];
  private dust!: THREE.Points;
  private treeLights!: THREE.InstancedMesh;
  private treeLightBase: THREE.Color[] = [];
  private openBookMesh: THREE.Mesh | null = null;

  private woodTex: THREE.Texture | null = null;
  private leatherTex: THREE.Texture | null = null;
  private edgeTex = pageEdgeTexture();

  constructor(container: HTMLElement, cb: SceneCallbacks, assetBase = "/assets/library") {
    this.container = container;
    this.cb = cb;
    this.assetBase = assetBase;

    const small = Math.min(window.innerWidth, window.innerHeight) < 700;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, small ? 1.5 : 1.75));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.domElement.className = "bt-canvas";
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(HALL_FOV, 1, 0.05, 400);
    this.scene.background = backdropTexture();

    const size = this.size();
    const rt = new THREE.WebGLRenderTarget(size.w, size.h, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.w / 2, size.h / 2), 0.45, 0.5, 0.92);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    // tall phone screens start with a more end-on view, so the long room fills more of the width
    if (window.innerWidth / Math.max(1, window.innerHeight) < 0.9) {
      this.az = 0.98;
      this.el = 0.6;
    }
    this.resize();
    this.camPos.copy(this.hallPos);
    this.camLook.copy(this.hallLook);
    window.addEventListener("resize", this.resize);
    const el = this.renderer.domElement;
    el.addEventListener("pointerdown", this.onPointerDown);
    el.addEventListener("pointermove", this.onPointerMove);
    el.addEventListener("pointerup", this.onPointerUp);
    el.addEventListener("pointerleave", this.onPointerLeave);
    el.addEventListener("wheel", this.onWheel, { passive: true });
    document.addEventListener("visibilitychange", this.onVisibility);
  }

  /* ---------------------------------------------------------------- */
  /* Setup                                                             */
  /* ---------------------------------------------------------------- */

  async init(onProgress?: (p: number) => void) {
    const files = ["wood.jpg", "leather.jpg", "winter.jpg"];
    let loaded = 0;
    const [wood, leather, winter] = await Promise.all(
      files.map((f) =>
        loadTexture(`${this.assetBase}/${f}`).then((t) => {
          loaded++;
          onProgress?.(loaded / (files.length + 1));
          return t;
        }),
      ),
    );
    this.woodTex = wood;
    this.leatherTex = leather;
    if (leather?.image) setLeatherImage(leather.image as HTMLImageElement);

    await Promise.race([
      Promise.all([
        document.fonts.load('700 64px "Cormorant Garamond"'),
        document.fonts.load('600 32px "Cormorant Garamond"'),
      ]),
      new Promise((r) => setTimeout(r, 2500)),
    ]).catch(() => undefined);

    this.buildLights();
    this.buildRoom(winter);
    this.buildTables();
    this.buildDesk();
    this.buildTree();
    this.buildFurniture();
    this.buildAtmosphere();
    enableShadows(this.scene);
    onProgress?.(1);
    this.applyCamera();
    this.loop();
  }

  private woodMaterial(tint: string, repeat: [number, number], roughness = 0.55) {
    let map: THREE.Texture;
    if (this.woodTex) {
      map = this.woodTex.clone();
      map.wrapS = map.wrapT = THREE.RepeatWrapping;
      map.repeat.set(repeat[0], repeat[1]);
      map.needsUpdate = true;
    } else map = solidTexture("#8a5a36");
    return new THREE.MeshStandardMaterial({ map, color: tint, roughness, metalness: 0 });
  }

  private paint(color: string, roughness = 0.8) {
    return new THREE.MeshStandardMaterial({ color, roughness, metalness: 0 });
  }

  private buildLights() {
    this.scene.add(new THREE.AmbientLight("#ffe2c0", 0.4));
    this.scene.add(new THREE.HemisphereLight("#b8c6ff", "#6a4a30", 0.55));

    // Warm key light from the open side of the room, casting the shadows.
    const key = new THREE.DirectionalLight("#ffe4c4", 1.5);
    key.position.set(12, 24, 16);
    key.target.position.set(-1, 0, -2);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const sc = key.shadow.camera;
    sc.left = -22;
    sc.right = 22;
    sc.top = 18;
    sc.bottom = -18;
    sc.near = 5;
    sc.far = 70;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.03;
    key.shadow.radius = 3;
    this.scene.add(key, key.target);

    // Cold moonlight through the windows.
    const moon = new THREE.DirectionalLight("#8fb0ff", 0.3);
    moon.position.set(-20, 12, -14);
    this.scene.add(moon);

    // A lamp glow over each reading table.
    for (const [x, z] of TABLES) {
      const l = new THREE.PointLight("#ffcf8a", 5, 7, 1.6);
      l.position.set(x, 1.5, z);
      this.scene.add(l);
    }
    // Light along the bookcases so the spines read from afar.
    for (const [x, z] of [
      [-6, -6.4],
      [2, -6.4],
      [-11, -1.8],
    ]) {
      const l = new THREE.PointLight("#ffc888", 6, 9, 1.5);
      l.position.set(x, 4.2, z);
      this.scene.add(l);
    }
    this.focusLight = new THREE.PointLight("#ffd9a0", 0, 6, 1.4);
    this.scene.add(this.focusLight);
  }

  /** A wall with arched window openings, built in its own (u along the wall, v up) plane. */
  private wallMesh(length: number, wins: Win[], uOrigin: number, mats: THREE.Material[]) {
    const s = new THREE.Shape();
    s.moveTo(0, 0);
    s.lineTo(length, 0);
    s.lineTo(length, WALL_H);
    s.lineTo(0, WALL_H);
    s.lineTo(0, 0);
    for (const w of wins) s.holes.push(archPath(w.c - uOrigin, w.w, w.bottom, w.spring));
    const geo = new THREE.ExtrudeGeometry(s, { depth: WALL_T, bevelEnabled: false, curveSegments: 20 });
    return new THREE.Mesh(geo, mats);
  }

  private buildRoom(winter: THREE.Texture | null) {
    // Floor slab with a chamfered front corner, like a model on a plinth.
    const x0 = -HALF_W - WALL_T;
    const z0 = Z_BACK - WALL_T;
    const shape = new THREE.Shape();
    shape.moveTo(x0, -z0);
    shape.lineTo(HALF_W, -z0);
    shape.lineTo(HALF_W, -(Z_FRONT - CHAMFER));
    shape.lineTo(HALF_W - CHAMFER, -Z_FRONT);
    shape.lineTo(x0, -Z_FRONT);
    shape.lineTo(x0, -z0);
    const slabGeo = new THREE.ExtrudeGeometry(shape, {
      depth: SLAB_D,
      bevelEnabled: true,
      bevelThickness: 0.05,
      bevelSize: 0.05,
      bevelSegments: 2,
    });
    const floorMat = this.woodMaterial("#d49a6a", [0.28, 0.28], 0.45);
    const slab = new THREE.Mesh(slabGeo, [floorMat, this.paint(PAINT.slabSide, 0.9)]);
    slab.rotation.x = -Math.PI / 2;
    slab.position.y = -SLAB_D - 0.05;
    this.scene.add(slab);
    // a darker step under the slab
    const step = new THREE.Mesh(
      new THREE.ExtrudeGeometry(shape, { depth: 0.35, bevelEnabled: false }),
      this.paint("#241a1f", 0.95),
    );
    step.rotation.x = -Math.PI / 2;
    step.scale.set(0.985, 0.985, 1);
    step.position.set(-0.1, -SLAB_D - 0.42, 0);
    this.scene.add(step);

    // Rug under the reading tables
    const rug = new THREE.Mesh(
      new THREE.PlaneGeometry(15, 8.6),
      new THREE.MeshStandardMaterial({ map: bigRugTexture(), roughness: 0.95 }),
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(-2.1, 0.006, -0.75);
    this.scene.add(rug);

    // Walls: painted faces, warm trim on the cut edges and window reveals.
    const wallMats = [this.paint(PAINT.wall, 0.85), this.paint(PAINT.trim, 0.7)];
    const back = this.wallMesh(HALF_W - x0, [BACK_WINDOW], x0, wallMats);
    back.position.set(x0, 0, Z_BACK - WALL_T);
    this.scene.add(back);
    const left = this.wallMesh(Z_FRONT - Z_BACK, [LEFT_WINDOW], Z_BACK, wallMats);
    left.rotation.y = -Math.PI / 2;
    left.position.set(-HALF_W, 0, Z_BACK);
    this.scene.add(left);

    // Wainscot, chair rail, skirting and crown moulding along both walls.
    const wain = this.paint(PAINT.wainscot, 0.75);
    const trim = this.paint(PAINT.trim, 0.6);
    const runs: { from: THREE.Vector3; len: number; along: "x" | "z" }[] = [
      { from: new THREE.Vector3(-HALF_W, 0, Z_BACK), len: HALF_W * 2, along: "x" },
      { from: new THREE.Vector3(-HALF_W, 0, Z_BACK), len: Z_FRONT - Z_BACK, along: "z" },
    ];
    for (const r of runs) {
      const piece = (h: number, y: number, depth: number, mat: THREE.Material) => {
        const geo =
          r.along === "x" ? new THREE.BoxGeometry(r.len, h, depth) : new THREE.BoxGeometry(depth, h, r.len);
        const m = new THREE.Mesh(geo, mat);
        if (r.along === "x") m.position.set(r.from.x + r.len / 2, y, r.from.z + depth / 2);
        else m.position.set(r.from.x + depth / 2, y, r.from.z + r.len / 2);
        this.scene.add(m);
      };
      piece(1.0, 0.5, 0.05, wain);
      piece(0.07, 1.02, 0.09, trim);
      piece(0.16, 0.08, 0.08, trim);
      piece(0.26, WALL_H - 0.13, 0.24, trim);
    }

    // Windows: frame, glazing bars and a snowy view set into the wall thickness.
    const view = winter ?? fallbackWinter();
    const placeWindow = (w: Win, pos: THREE.Vector3, rotY: number, crop: [number, number]) => {
      const g = new THREE.Group();
      g.position.copy(pos);
      g.rotation.y = rotY;
      const apex = w.spring + w.w / 2;
      const ring = new THREE.Shape();
      const hw = w.w / 2 + 0.16;
      ring.moveTo(-hw, w.bottom - 0.16);
      ring.lineTo(hw, w.bottom - 0.16);
      ring.lineTo(hw, w.spring);
      ring.absarc(0, w.spring, hw, 0, Math.PI, false);
      ring.lineTo(-hw, w.bottom - 0.16);
      ring.holes.push(archPath(0, w.w, w.bottom, w.spring));
      const frame = new THREE.Mesh(
        new THREE.ExtrudeGeometry(ring, { depth: 0.08, bevelEnabled: false, curveSegments: 20 }),
        this.paint(PAINT.frame, 0.5),
      );
      g.add(frame);
      const sill = new THREE.Mesh(new THREE.BoxGeometry(w.w + 0.5, 0.08, 0.3), this.paint(PAINT.frame, 0.5));
      sill.position.set(0, w.bottom - 0.2, 0.1);
      g.add(sill);

      const bars = this.paint("#f4ead2", 0.5);
      const zM = -WALL_T * 0.45;
      const r = w.w / 2;
      for (const fx of [-1 / 4, 1 / 4]) {
        const dx = fx * w.w;
        const top = w.spring + Math.sqrt(Math.max(0, r * r - dx * dx));
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.05, top - w.bottom, 0.05), bars);
        bar.position.set(dx, (top + w.bottom) / 2, zM);
        g.add(bar);
      }
      const mid = new THREE.Mesh(new THREE.BoxGeometry(0.08, apex - w.bottom, 0.06), bars);
      mid.position.set(0, (apex + w.bottom) / 2, zM);
      g.add(mid);
      for (let y = w.bottom + 0.9; y < w.spring + 0.01; y += 0.9) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(w.w, 0.05, 0.05), bars);
        bar.position.set(0, y, zM);
        g.add(bar);
      }

      const tex = view.clone();
      tex.repeat.set(0.42, 0.62);
      tex.offset.set(crop[0], crop[1]);
      tex.needsUpdate = true;
      const outside = new THREE.Mesh(
        new THREE.PlaneGeometry(w.w + 0.3, apex - w.bottom + 0.3),
        new THREE.MeshBasicMaterial({ map: tex, color: "#c9d3ea" }),
      );
      outside.position.set(0, (apex + w.bottom) / 2, -WALL_T + 0.02);
      g.add(outside);

      // snow drifting past the glass
      const n = 140;
      const pts = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        pts[i * 3] = (Math.random() - 0.5) * w.w;
        pts[i * 3 + 1] = w.bottom + Math.random() * (apex - w.bottom);
        pts[i * 3 + 2] = -WALL_T + 0.06 + Math.random() * 0.12;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pts, 3));
      const snow = new THREE.Points(
        geo,
        new THREE.PointsMaterial({
          size: 0.06,
          map: radialTexture("rgba(255,255,255,1)", "rgba(255,255,255,0)"),
          transparent: true,
          depthWrite: false,
          color: "#f4f8ff",
        }),
      );
      g.add(snow);
      this.snowfalls.push({ points: snow, top: apex, bottom: w.bottom });

      // a cool glow on the floor below the window
      const pool = new THREE.Mesh(
        new THREE.PlaneGeometry(w.w + 1.4, 2.6),
        new THREE.MeshBasicMaterial({
          map: radialTexture("rgba(150,180,255,0.22)", "rgba(150,180,255,0)"),
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(0, 0.01, 1.2);
      g.add(pool);
      this.scene.add(g);
    };
    placeWindow(BACK_WINDOW, new THREE.Vector3(BACK_WINDOW.c, 0, Z_BACK), 0, [0.3, 0.3]);
    placeWindow(LEFT_WINDOW, new THREE.Vector3(-HALF_W, 0, LEFT_WINDOW.c), Math.PI / 2, [0.05, 0.25]);

  }

  private buildTables() {
    const topMat = this.woodMaterial("#c98a5a", [2, 0.6], 0.35);
    const legMat = this.woodMaterial("#7a4a2c", [1, 1], 0.5);
    const seatMat = this.paint("#a8322c", 0.7);
    const chairParts: THREE.BufferGeometry[] = [];
    const backrest = new THREE.BoxGeometry(0.46, 0.46, 0.05);
    backrest.translate(0, 0.74, -0.2);
    chairParts.push(backrest);
    for (const [lx, lz] of [
      [-0.2, -0.19],
      [0.2, -0.19],
      [-0.2, 0.19],
      [0.2, 0.19],
    ]) {
      const leg = new THREE.BoxGeometry(0.05, 0.46, 0.05);
      leg.translate(lx, 0.23, lz);
      chairParts.push(leg);
    }
    const chairGeo = mergeGeometries(chairParts)!;
    const seatGeo = new THREE.BoxGeometry(0.48, 0.07, 0.46);
    seatGeo.translate(0, 0.48, 0);
    const n = TABLES.length * 6;
    const chairs = new THREE.InstancedMesh(chairGeo, legMat, n);
    const seats = new THREE.InstancedMesh(seatGeo, seatMat, n);
    let ci = 0;
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);

    for (const [cx, z] of TABLES) {
      const top = new THREE.Mesh(new THREE.BoxGeometry(TABLE_W, 0.08, TABLE_D), topMat);
      top.position.set(cx, TABLE_H, z);
      this.scene.add(top);
      const apron = new THREE.Mesh(new THREE.BoxGeometry(TABLE_W - 0.2, 0.14, TABLE_D - 0.2), legMat);
      apron.position.set(cx, TABLE_H - 0.1, z);
      this.scene.add(apron);
      for (const lx of [-1, 1]) {
        for (const lz of [-1, 1]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, TABLE_H, 0.1), legMat);
          leg.position.set(cx + lx * (TABLE_W / 2 - 0.15), TABLE_H / 2, z + lz * (TABLE_D / 2 - 0.15));
          this.scene.add(leg);
        }
      }
      for (const lx of [-1, 1]) {
        this.buildLamp(cx + lx * 1.4, TABLE_H + 0.04, z);
        this.lightPool(cx + lx * 1.4, TABLE_H + 0.04, z, 1.9, 1.3, 0.45);
      }
      // a few books and papers left on the table
      const colors = ["#b03a2e", "#2b5f8f", "#e0a23a", "#2f7a4f"];
      for (let k = 0; k < 3; k++) {
        const s = cx * 13 + z * 7 + k;
        const b = new THREE.Mesh(
          new THREE.BoxGeometry(0.34, 0.06, 0.26),
          this.paint(colors[Math.floor(rand(s) * colors.length)], 0.6),
        );
        b.position.set(cx - 0.3 + rand(s + 1) * 0.6, TABLE_H + 0.07 + k * 0.06, z - 0.2 + rand(s + 2) * 0.3);
        b.rotation.y = (rand(s + 3) - 0.5) * 0.8;
        this.scene.add(b);
      }
      for (const side of [-1, 1]) {
        for (let k = -1; k <= 1; k++) {
          q.setFromAxisAngle(up, side === 1 ? 0 : Math.PI);
          m4.compose(
            new THREE.Vector3(cx + k * 1.7 + (rand(ci) - 0.5) * 0.14, 0, z + side * (TABLE_D / 2 + 0.3)),
            q,
            new THREE.Vector3(1, 1, 1),
          );
          chairs.setMatrixAt(ci, m4);
          seats.setMatrixAt(ci, m4);
          ci++;
        }
      }
    }
    chairs.instanceMatrix.needsUpdate = true;
    seats.instanceMatrix.needsUpdate = true;
    this.scene.add(chairs, seats);
  }

  private buildLamp(x: number, y: number, z: number, scale = 1) {
    const g = new THREE.Group();
    const brass = new THREE.MeshStandardMaterial({ color: "#c9a05a", metalness: 0.85, roughness: 0.3 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.03, 24), brass);
    base.position.y = 0.015;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.36, 8), brass);
    stem.position.y = 0.2;
    const shade = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 0.42, 24, 1, true, 0, Math.PI),
      new THREE.MeshStandardMaterial({
        color: "#0b6b3a",
        emissive: new THREE.Color("#16a34a"),
        emissiveIntensity: 0.55,
        roughness: 0.15,
        metalness: 0.1,
        side: THREE.DoubleSide,
      }),
    );
    shade.rotation.z = Math.PI / 2;
    shade.rotation.y = Math.PI / 2;
    shade.position.y = 0.4;
    const bulb = new THREE.Mesh(
      new THREE.PlaneGeometry(0.36, 0.08),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.5, 1.6), toneMapped: false, side: THREE.DoubleSide }),
    );
    bulb.rotation.x = Math.PI / 2;
    bulb.position.y = 0.37;
    const chainPull = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 0.12, 4), brass);
    chainPull.position.set(0.05, 0.31, 0.06);
    g.add(base, stem, shade, bulb, chainPull);
    g.position.set(x, y, z);
    g.scale.setScalar(scale);
    this.scene.add(g);
    return g;
  }

  private lightPool(x: number, y: number, z: number, w: number, d: number, strength = 0.5) {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d),
      new THREE.MeshBasicMaterial({
        map: radialTexture(`rgba(255,200,120,${strength})`, "rgba(255,170,80,0)"),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, y + 0.002, z);
    this.scene.add(m);
  }

  private buildDesk() {
    const topMat = this.woodMaterial("#d0a27a", [1.2, 0.6], 0.28);
    const legMat = this.woodMaterial("#5e3c25", [1, 1], 0.5);
    const top = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.09, 1.5), topMat);
    top.position.set(DESK.x, DESK_H, DESK.z);
    this.scene.add(top);
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.6, 1.3), legMat);
    body.position.set(DESK.x, DESK_H - 0.36, DESK.z);
    this.scene.add(body);
    // leather writing inlay
    const inlay = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 1.0),
      new THREE.MeshStandardMaterial({ color: "#123d27", roughness: 0.6, map: this.leatherTex }),
    );
    inlay.rotation.x = -Math.PI / 2;
    inlay.position.set(DESK.x, DESK_H + 0.047, DESK.z);
    this.scene.add(inlay);

    this.buildLamp(DESK.x - 1.05, DESK_H + 0.045, DESK.z - 0.45, 1.25);
    this.lightPool(DESK.x - 0.4, DESK_H + 0.05, DESK.z - 0.1, 2.6, 1.6, 0.55);
    const deskLight = new THREE.PointLight("#ffd79a", 5, 5, 1.5);
    deskLight.position.set(DESK.x - 0.6, DESK_H + 0.9, DESK.z - 0.1);
    this.scene.add(deskLight);

    // tea cup on a saucer
    const china = new THREE.MeshStandardMaterial({ color: "#f4efe6", roughness: 0.25 });
    const saucer = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.08, 0.015, 32), china);
    saucer.position.set(DESK.x + 1.0, DESK_H + 0.055, DESK.z + 0.15);
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.045, 0.08, 32, 1, true), china);
    cup.position.set(DESK.x + 1.0, DESK_H + 0.1, DESK.z + 0.15);
    const tea = new THREE.Mesh(
      new THREE.CircleGeometry(0.056, 24),
      new THREE.MeshStandardMaterial({ color: "#5a2d0c", roughness: 0.1 }),
    );
    tea.rotation.x = -Math.PI / 2;
    tea.position.set(DESK.x + 1.0, DESK_H + 0.125, DESK.z + 0.15);
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.025, 0.007, 8, 16), china);
    handle.position.set(DESK.x + 1.07, DESK_H + 0.1, DESK.z + 0.15);
    this.scene.add(saucer, cup, tea, handle);

    // a small stack of closed books
    const colors = ["#5a1a1a", "#1d3a5a", "#2c4a2a"];
    colors.forEach((c, i) => {
      const b = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.07, 0.3),
        new THREE.MeshStandardMaterial({ map: coverTexture(c), roughness: 0.6 }),
      );
      b.position.set(DESK.x + 1.0, DESK_H + 0.08 + i * 0.07, DESK.z - 0.4);
      b.rotation.y = (i - 1) * 0.15;
      this.scene.add(b);
    });
    // inkwell and quill
    const ink = new THREE.Mesh(
      new THREE.CylinderGeometry(0.04, 0.05, 0.07, 16),
      new THREE.MeshStandardMaterial({ color: "#101418", roughness: 0.1, metalness: 0.3 }),
    );
    ink.position.set(DESK.x + 0.65, DESK_H + 0.08, DESK.z - 0.5);
    const quill = new THREE.Mesh(
      new THREE.ConeGeometry(0.025, 0.42, 6),
      new THREE.MeshStandardMaterial({ color: "#eee6d6", roughness: 0.8 }),
    );
    quill.position.set(DESK.x + 0.62, DESK_H + 0.27, DESK.z - 0.56);
    quill.rotation.z = 0.5;
    this.scene.add(ink, quill);

    // the reader's chair
    const chair = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.08, 0.55), legMat);
    chair.position.set(DESK.x, 0.48, DESK.z + 1.05);
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.6, 0.06), legMat);
    back.position.set(DESK.x, 0.85, DESK.z + 1.32);
    this.scene.add(chair, back);
  }

  private buildTree() {
    const base = TREE.clone();
    const tree = new THREE.Group();
    tree.position.copy(base);
    const needles = new THREE.MeshStandardMaterial({ color: "#1d4a2a", roughness: 0.9, flatShading: true });
    const tiers = 7;
    const height = 4.8;
    const layers: { y: number; r: number; h: number }[] = [];
    for (let i = 0; i < tiers; i++) {
      const k = i / (tiers - 1);
      const r = 1.75 * (1 - k) + 0.28;
      const h = 1.3 - k * 0.5;
      const y = 0.45 + k * (height - 1.2);
      layers.push({ y, r, h });
      const geo = new THREE.ConeGeometry(r, h, 18, 3);
      const pos = geo.attributes.position;
      for (let v = 0; v < pos.count; v++) {
        const j = 1 + (rand(v * 7 + i * 131) - 0.5) * 0.18;
        pos.setX(v, pos.getX(v) * j);
        pos.setZ(v, pos.getZ(v) * j);
      }
      geo.computeVertexNormals();
      const cone = new THREE.Mesh(geo, needles);
      cone.position.y = y + h / 2;
      tree.add(cone);
    }
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.18, 0.7, 10),
      new THREE.MeshStandardMaterial({ color: "#4a2e1a", roughness: 0.9 }),
    );
    trunk.position.y = 0.35;
    tree.add(trunk);

    // fairy lights + baubles spiralling round the tiers
    const lightCount = 150;
    const baubleCount = 46;
    this.treeLights = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.028, 8, 6),
      new THREE.MeshBasicMaterial({ toneMapped: false }),
      lightCount,
    );
    const baubles = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.075, 14, 10),
      new THREE.MeshStandardMaterial({ roughness: 0.15, metalness: 0.6 }),
      baubleCount,
    );
    const m4 = new THREE.Matrix4();
    const spot = (seed: number, out: THREE.Vector3) => {
      const t = rand(seed);
      const layer = layers[Math.min(tiers - 1, Math.floor(t * tiers))];
      const a = rand(seed + 3.3) * Math.PI * 2;
      const hk = 0.15 + rand(seed + 9.1) * 0.6;
      const r = layer.r * (1 - hk) + 0.03;
      out.set(Math.cos(a) * r, layer.y + layer.h * hk, Math.sin(a) * r);
      return out;
    };
    const v = new THREE.Vector3();
    const warm = [new THREE.Color(3.2, 2.2, 1.0), new THREE.Color(3.0, 1.6, 0.6), new THREE.Color(2.6, 2.4, 2.0)];
    for (let i = 0; i < lightCount; i++) {
      spot(i * 3.7 + 1, v);
      m4.makeTranslation(v.x, v.y, v.z);
      this.treeLights.setMatrixAt(i, m4);
      const c = warm[i % warm.length].clone();
      this.treeLightBase.push(c);
      this.treeLights.setColorAt(i, c);
    }
    const baubleColors = ["#b3122a", "#d4a531", "#8f1020", "#e8d9b0", "#1f5a8a"];
    for (let i = 0; i < baubleCount; i++) {
      spot(i * 5.1 + 400, v);
      m4.makeTranslation(v.x, v.y - 0.04, v.z);
      baubles.setMatrixAt(i, m4);
      baubles.setColorAt(i, new THREE.Color(baubleColors[i % baubleColors.length]));
    }
    tree.add(this.treeLights, baubles);

    // star
    const star = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? 0.26 : 0.11;
      const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
      if (i === 0) star.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else star.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    const starMesh = new THREE.Mesh(
      new THREE.ExtrudeGeometry(star, { depth: 0.05, bevelEnabled: false }),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(3.5, 2.6, 1.0), toneMapped: false }),
    );
    starMesh.position.set(0, height + 0.35, -0.025);
    tree.add(starMesh);
    tree.rotation.y = -0.5;
    tree.scale.setScalar(0.92);
    this.scene.add(tree);

    // presents
    const gifts: [number, number, number, string, string][] = [
      [-0.9, 0.9, 0.5, "#8f1d24", "#e0c068"],
      [0.7, 1.1, 0.42, "#1f4f3a", "#e8e0cf"],
      [-0.1, 1.55, 0.35, "#d8c9a6", "#8f1d24"],
      [1.2, 0.2, 0.3, "#24406b", "#e0c068"],
      [-1.5, -0.3, 0.38, "#c79a45", "#1f4f3a"],
    ];
    for (const [gx, gz, s, col, rib] of gifts) {
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(s, s * 0.8, s),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.5 }),
      );
      box.position.set(base.x + gx, s * 0.4, base.z + gz);
      box.rotation.y = gx;
      const ribMat = new THREE.MeshStandardMaterial({ color: rib, roughness: 0.4, metalness: 0.3 });
      const r1 = new THREE.Mesh(new THREE.BoxGeometry(s * 1.02, s * 0.82, s * 0.14), ribMat);
      const r2 = new THREE.Mesh(new THREE.BoxGeometry(s * 0.14, s * 0.82, s * 1.02), ribMat);
      r1.position.copy(box.position);
      r2.position.copy(box.position);
      r1.rotation.y = r2.rotation.y = gx;
      this.scene.add(box, r1, r2);
    }

    const tl = new THREE.PointLight("#ffb661", 9, 9, 1.5);
    tl.position.set(base.x - 0.6, 2.2, base.z + 1.6);
    this.scene.add(tl);
  }


  /** Reading corner by the left window, a globe, a plant and a rolling ladder. */
  private buildFurniture() {
    const velvet = this.paint("#d0622c", 0.75);
    const velvetDark = this.paint("#b24f22", 0.8);
    const wood = this.woodMaterial("#8a5530", [1, 1], 0.5);
    const brass = new THREE.MeshStandardMaterial({ color: "#c9a05a", metalness: 0.8, roughness: 0.3 });

    // armchair, facing into the room
    const chair = new THREE.Group();
    const seat = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.32, 0.95), velvet);
    seat.position.set(0, 0.42, 0);
    const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.14, 0.8), velvet);
    cushion.position.set(0, 0.64, 0.04);
    const backrest = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.9, 0.24), velvetDark);
    backrest.position.set(0, 0.95, -0.42);
    chair.add(seat, cushion, backrest);
    for (const s of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.36, 0.95), velvetDark);
      arm.position.set(s * 0.56, 0.72, 0);
      chair.add(arm);
      for (const lz of [-0.38, 0.38]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.03, 0.26, 8), wood);
        leg.position.set(s * 0.42, 0.13, lz);
        chair.add(leg);
      }
    }
    chair.position.set(-12.4, 0, 4.4);
    chair.rotation.y = Math.PI / 2 + 0.35;
    this.scene.add(chair);

    // side table with a little lamp
    const tableTop = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.05, 24), wood);
    tableTop.position.set(-12.9, 0.66, 6.1);
    const tableLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.64, 8), wood);
    tableLeg.position.set(-12.9, 0.32, 6.1);
    const tableFoot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.04, 16), wood);
    tableFoot.position.set(-12.9, 0.02, 6.1);
    const lampStem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.34, 8), brass);
    lampStem.position.set(-12.9, 0.85, 6.1);
    const lampShade = new THREE.Mesh(
      new THREE.CylinderGeometry(0.13, 0.22, 0.26, 20, 1, true),
      new THREE.MeshStandardMaterial({
        color: "#f6e8c8",
        emissive: new THREE.Color("#ffcf8a"),
        emissiveIntensity: 0.9,
        side: THREE.DoubleSide,
      }),
    );
    lampShade.position.set(-12.9, 1.1, 6.1);
    this.scene.add(tableTop, tableLeg, tableFoot, lampStem, lampShade);
    const cornerLight = new THREE.PointLight("#ffc98a", 4, 5, 1.6);
    cornerLight.position.set(-12.6, 1.4, 5.6);
    this.scene.add(cornerLight);
    this.lightPool(-12.6, 0, 5.4, 3.2, 3.2, 0.35);

    // globe on a stand
    const globe = new THREE.Group();
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.0, 10), wood);
    foot.position.y = 0.5;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.34, 0.06, 20), wood);
    base.position.y = 0.03;
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.38, 32, 20),
      new THREE.MeshStandardMaterial({ map: this.globeTexture(), roughness: 0.4 }),
    );
    sphere.position.y = 1.38;
    sphere.rotation.z = 0.4;
    const meridian = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.02, 8, 40), brass);
    meridian.position.y = 1.38;
    meridian.rotation.y = Math.PI / 2;
    meridian.rotation.x = 0.4;
    globe.add(foot, base, sphere, meridian);
    globe.position.set(10.6, 0, 0.8);
    this.scene.add(globe);

    // potted plant
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.22, 0.5, 16), this.paint("#a6483a", 0.7));
    pot.position.set(12.9, 0.25, -2.2);
    this.scene.add(pot);
    const leafMat = this.paint("#3f8a5a", 0.7);
    for (let i = 0; i < 9; i++) {
      const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.07, 1.1 + rand(i) * 0.5, 4), leafMat);
      const a = (i / 9) * Math.PI * 2;
      leaf.position.set(12.9 + Math.cos(a) * 0.12, 0.95, -2.2 + Math.sin(a) * 0.12);
      leaf.rotation.set(Math.sin(a) * 0.45, 0, -Math.cos(a) * 0.45);
      this.scene.add(leaf);
    }

    // brass rail along the back bookcases and a rolling ladder
    const railLen = BACK_CASE_X[BACK_CASE_X.length - 1] - BACK_CASE_X[0] + CASE_W;
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, railLen, 8), brass);
    rail.rotation.z = Math.PI / 2;
    rail.position.set((BACK_CASE_X[0] + BACK_CASE_X[BACK_CASE_X.length - 1]) / 2, CASE_H - 0.2, Z_BACK + CASE_D + 0.14);
    this.scene.add(rail);
    const ladder = new THREE.Group();
    const ladderWood = this.paint("#c8743a", 0.6);
    const len = Math.hypot(CASE_H - 0.2, 0.95);
    for (const s of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.06, len, 0.08), ladderWood);
      side.position.set(s * 0.24, len / 2, 0);
      ladder.add(side);
    }
    for (let y = 0.35; y < len - 0.2; y += 0.36) {
      const rung = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.48, 6), ladderWood);
      rung.rotation.z = Math.PI / 2;
      rung.position.set(0, y, 0);
      ladder.add(rung);
    }
    ladder.position.set((BACK_CASE_X[3] + BACK_CASE_X[4]) / 2, 0, Z_BACK + CASE_D + 1.08);
    ladder.rotation.x = -Math.atan2(0.95, CASE_H - 0.2);
    this.scene.add(ladder);
  }

  private globeTexture() {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#2f6f9f";
    ctx.fillRect(0, 0, 256, 128);
    ctx.fillStyle = "#e8d6a6";
    for (let i = 0; i < 26; i++) {
      ctx.beginPath();
      ctx.ellipse(rand(i) * 256, 20 + rand(i + 50) * 88, 8 + rand(i + 9) * 22, 5 + rand(i + 19) * 14, rand(i + 3), 0, Math.PI * 2);
      ctx.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  private buildAtmosphere() {
    const flake = radialTexture("rgba(255,255,255,1)", "rgba(255,255,255,0)");
    // dust motes drifting through the lamp light
    const d = 380;
    const dpos = new Float32Array(d * 3);
    for (let i = 0; i < d; i++) {
      dpos[i * 3] = (Math.random() - 0.5) * (HALF_W * 2 - 2);
      dpos[i * 3 + 1] = 0.6 + Math.random() * 4.5;
      dpos[i * 3 + 2] = Z_BACK + 1 + Math.random() * (Z_FRONT - Z_BACK - 2);
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute("position", new THREE.BufferAttribute(dpos, 3));
    this.dust = new THREE.Points(
      dg,
      new THREE.PointsMaterial({
        size: 0.03,
        map: flake,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
        color: "#ffd9a0",
        blending: THREE.AdditiveBlending,
      }),
    );
    this.scene.add(this.dust);
  }

  /* ---------------------------------------------------------------- */
  /* Bookcases                                                         */
  /* ---------------------------------------------------------------- */

  private caseTransform(index: number) {
    if (index < BACK_CASE_X.length) {
      return {
        x: BACK_CASE_X[index],
        z: Z_BACK + CASE_D / 2 + 0.02,
        rotY: 0,
        normal: new THREE.Vector3(0, 0, 1),
      };
    }
    const k = (index - BACK_CASE_X.length) % LEFT_CASE_Z.length;
    return {
      x: -HALF_W + CASE_D / 2 + 0.02,
      z: LEFT_CASE_Z[k],
      rotY: Math.PI / 2,
      normal: new THREE.Vector3(1, 0, 0),
    };
  }

  private buildCase(view: ShelfView, index: number): CaseRecord {
    const { x, z, rotY, normal } = this.caseTransform(index);
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    group.rotation.y = rotY;
    const wood = this.paint(PAINT.case, 0.7);
    const woodDark = this.paint(PAINT.caseDark, 0.8);

    const back = new THREE.Mesh(new THREE.BoxGeometry(CASE_W, CASE_H, 0.04), woodDark);
    back.position.set(0, CASE_H / 2, -CASE_D / 2 + 0.02);
    group.add(back);
    for (const s of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.1, CASE_H, CASE_D), wood);
      side.position.set(s * (CASE_W / 2 - 0.05), CASE_H / 2, 0);
      group.add(side);
    }
    for (let r = 0; r <= CASE_ROWS; r++) {
      const y = ROW_BASE + r * ROW_H;
      const board = new THREE.Mesh(new THREE.BoxGeometry(CASE_W - 0.12, 0.05, CASE_D - 0.03), wood);
      board.position.set(0, y - 0.025, 0.0);
      group.add(board);
    }
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(CASE_W + 0.08, ROW_BASE, CASE_D + 0.05), woodDark);
    plinth.position.set(0, ROW_BASE / 2, 0.01);
    group.add(plinth);
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(CASE_W + 0.24, 0.18, CASE_D + 0.14), wood);
    cornice.position.set(0, CASE_H + 0.09, 0.03);
    group.add(cornice);

    // decorative books on the rows nobody writes in
    const deco = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ roughness: 0.7 }),
      (BOOKS_PER_ROW + 4) * DECO_ROWS.length,
    );
    let di = 0;
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const decoColors = ["#b03a2e", "#d9732a", "#e0a23a", "#dccb9f", "#2f7a4f", "#2b5f8f", "#6b3f86", "#1f7a78", "#8a2f24", "#56606e"];
    for (const row of DECO_ROWS) {
      let cx = -CASE_W / 2 + 0.14;
      while (cx < CASE_W / 2 - 0.32 && di < deco.count) {
        const seed = index * 997 + row * 131 + di + Math.floor(cx * 100);
        // occasional gap or a short stack lying flat
        if (rand(seed + 7) > 0.93) {
          cx += 0.22;
          continue;
        }
        const t = 0.1 + rand(seed) * 0.1;
        const h = 0.44 + rand(seed + 1) * 0.24;
        const lean = rand(seed + 2) > 0.92 ? 0.12 : 0;
        q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -lean);
        m4.compose(
          new THREE.Vector3(cx + t / 2 + lean * 0.3, ROW_BASE + row * ROW_H + h / 2, 0.05),
          q,
          new THREE.Vector3(t, h, 0.36),
        );
        deco.setMatrixAt(di, m4);
        deco.setColorAt(di, new THREE.Color(decoColors[Math.floor(rand(seed + 3) * decoColors.length)]));
        cx += t + 0.012 + lean * 0.4;
        di++;
      }
    }
    deco.count = di;
    deco.instanceMatrix.needsUpdate = true;
    group.add(deco);

    // brass plaque with the subject name
    const named = view.slots.filter((s) => s.title).length;
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(2.4, 0.6),
      new THREE.MeshStandardMaterial({
        map: signTexture(view.title, named, false),
        emissive: new THREE.Color("#ffffff"),
        emissiveIntensity: 0.28,
        roughness: 0.4,
        metalness: 0.2,
      }),
    );
    sign.material.emissiveMap = sign.material.map;
    sign.position.set(0, CASE_H + 0.55, CASE_D / 2 + 0.06);
    const signBack = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.7, 0.05), woodDark);
    signBack.position.set(0, CASE_H + 0.55, CASE_D / 2 + 0.03);
    group.add(signBack, sign);

    // evergreen garland with tiny lights along the cornice
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 24; i++) {
      const k = i / 24;
      const px = -CASE_W / 2 - 0.1 + k * (CASE_W + 0.2);
      const sag = Math.abs(Math.sin(k * Math.PI * 3)) * 0.18;
      pts.push(new THREE.Vector3(px, CASE_H + 0.02 - sag, CASE_D / 2 + 0.13));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const garland = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 80, 0.055, 6, false),
      new THREE.MeshStandardMaterial({ color: "#245a32", roughness: 0.95, flatShading: true }),
    );
    group.add(garland);
    const gl = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.022, 6, 4),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.1, 0.9), toneMapped: false }),
      18,
    );
    for (let i = 0; i < 18; i++) {
      const p = curve.getPoint((i + 0.5) / 18);
      m4.makeTranslation(p.x, p.y - 0.03, p.z + 0.05);
      gl.setMatrixAt(i, m4);
    }
    group.add(gl);

    // invisible volume used for picking the whole case from afar
    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(CASE_W, CASE_H + 1, CASE_D + 0.3),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hit.position.set(0, (CASE_H + 1) / 2, 0.1);
    hit.userData.caseIndex = index;
    group.add(hit);

    enableShadows(group);
    this.scene.add(group);
    group.updateMatrixWorld(true);
    const front = new THREE.Vector3(0, 0, CASE_D / 2).applyMatrix4(group.matrixWorld);

    const rec: CaseRecord = {
      id: view.id,
      index,
      group,
      hit,
      sign,
      books: [],
      signature: "",
      view,
      front,
      normal,
      hovered: false,
    };
    this.fillBooks(rec, view);
    return rec;
  }

  private slotPlacement(slot: number) {
    const row = USER_ROW_ORDER[Math.floor(slot / BOOKS_PER_ROW)] ?? 3;
    const col = slot % BOOKS_PER_ROW;
    const x = -CASE_W / 2 + 0.17 + col * 0.255 + 0.11;
    return { row, x };
  }

  private bookSize(index: number, slot: number) {
    const s = index * 1000 + slot * 17;
    return {
      t: 0.17 + rand(s) * 0.05,
      h: 0.52 + rand(s + 1) * 0.15,
      d: 0.37,
    };
  }

  private fillBooks(rec: CaseRecord, view: ShelfView) {
    for (const b of rec.books) {
      rec.group.remove(b);
      b.geometry.dispose();
      (b.material as THREE.Material[]).forEach((m) => m.dispose());
    }
    rec.books = [];
    for (const s of view.slots) {
      const mesh = this.makeBook(rec.index, s.slot, s.color, s.title);
      const { row, x } = this.slotPlacement(s.slot);
      const { h, d } = this.bookSize(rec.index, s.slot);
      const baseZ = CASE_D / 2 - 0.05 - d / 2;
      mesh.position.set(x, ROW_BASE + row * ROW_H + h / 2, baseZ);
      const data: BookData = { shelfId: rec.id, slot: s.slot, baseZ, hover: 0, hoverTarget: 0 };
      mesh.userData = data;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      rec.group.add(mesh);
      rec.books.push(mesh);
    }
    const named = view.slots.filter((s) => s.title).length;
    rec.sign.material.map = signTexture(view.title, named, rec.hovered || this.focusedCase === rec);
    rec.sign.material.emissiveMap = rec.sign.material.map;
    rec.sign.material.needsUpdate = true;
    rec.view = view;
    rec.signature = JSON.stringify(view);
  }

  private makeBook(index: number, slot: number, color: string, title: string | null) {
    const { t, h, d } = this.bookSize(index, slot);
    const geo = new THREE.BoxGeometry(t, h, d);
    const cover = new THREE.MeshStandardMaterial({ map: coverTexture(color), roughness: 0.6 });
    const edge = new THREE.MeshStandardMaterial({ map: this.edgeTex, roughness: 0.9 });
    const spine = new THREE.MeshStandardMaterial({
      map: spineTexture(color, title),
      roughness: 0.45,
      emissive: new THREE.Color("#ffcf80"),
      emissiveIntensity: 0,
    });
    // +x, -x, +y, -y, +z (spine, facing out), -z
    return new THREE.Mesh(geo, [cover, cover.clone(), edge, edge, spine, edge]);
  }

  setShelves(views: ShelfView[]) {
    views.forEach((view, index) => {
      const existing = this.cases[index];
      if (!existing) {
        this.cases[index] = this.buildCase(view, index);
      } else if (existing.signature !== JSON.stringify(view)) {
        this.fillBooks(existing, view);
      }
    });
    this.shadowsDirty = true;
  }

  /* ---------------------------------------------------------------- */
  /* Camera moves                                                       */
  /* ---------------------------------------------------------------- */

  private tween(dur: number, update: (k: number) => void, ease: Ease = easeInOut) {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    return new Promise<void>((resolve) => {
      this.tweens.push({ start: performance.now(), dur: reduce ? Math.min(dur, 250) : dur, ease, update, resolve });
    });
  }


  /* ---------------------------------------------------------------- */
  /* Camera                                                             */
  /* ---------------------------------------------------------------- */

  /**
   * The overview: the camera orbits the cutaway room and stands back just far
   * enough for the whole model to fit the screen, leaving room for the UI below.
   */
  private updateHallPose() {
    const cam = this.fitCam;
    cam.fov = HALL_FOV;
    cam.aspect = this.camera.aspect || 1;
    cam.updateProjectionMatrix();
    const dir = new THREE.Vector3(
      Math.sin(this.az) * Math.cos(this.el),
      Math.sin(this.el),
      Math.cos(this.az) * Math.cos(this.el),
    );
    const target = HALL_TARGET.clone();
    const v = new THREE.Vector3();
    const measure = (d: number) => {
      cam.position.copy(target).addScaledVector(dir, d);
      cam.lookAt(target);
      cam.updateMatrixWorld();
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let behind = false;
      for (const p of HALL_BOUNDS) {
        v.copy(p).project(cam);
        if (v.z > 1 || v.z < -1) behind = true;
        minX = Math.min(minX, v.x);
        maxX = Math.max(maxX, v.x);
        minY = Math.min(minY, v.y);
        maxY = Math.max(maxY, v.y);
      }
      return { minX, maxX, minY, maxY, behind };
    };
    const narrow = cam.aspect < 0.9;
    const maxW = narrow ? 2.15 : 1.78;
    const maxH = narrow ? 1.15 : 1.42;
    let lo = 12;
    let hi = 260;
    for (let i = 0; i < 26; i++) {
      const d = (lo + hi) / 2;
      const m = measure(d);
      if (!m.behind && m.maxX - m.minX <= maxW && m.maxY - m.minY <= maxH) hi = d;
      else lo = d;
    }
    // centre the model, sitting a little high so the bottom bar never covers it
    const halfH = Math.tan(THREE.MathUtils.degToRad(HALL_FOV / 2));
    for (let k = 0; k < 3; k++) {
      const m = measure(hi);
      const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
      target.addScaledVector(right, ((m.minX + m.maxX) / 2) * halfH * cam.aspect * hi);
      target.addScaledVector(up, ((m.minY + m.maxY) / 2 - (narrow ? 0.12 : 0.1)) * halfH * hi);
    }
    this.hallLook.copy(target);
    this.hallPos.copy(target).addScaledVector(dir, hi * this.zoom);
  }

  private moveCamera(pos: THREE.Vector3, look: THREE.Vector3, fov: number, dur = 1500) {
    const p0 = this.camPos.clone();
    const l0 = this.camLook.clone();
    const f0 = this.camera.fov;
    return this.tween(dur, (k) => {
      this.camPos.lerpVectors(p0, pos, k);
      this.camLook.lerpVectors(l0, look, k);
      this.camera.fov = f0 + (fov - f0) * k;
      this.camera.updateProjectionMatrix();
    });
  }

  private shelfCameraFor(rec: CaseRecord) {
    const fov = 55;
    const aspect = this.camera.aspect;
    const half = Math.tan(THREE.MathUtils.degToRad(fov / 2));
    const needH = 6.5;
    const needW = CASE_W + 0.6;
    const dist = Math.min(8.4, Math.max(needH / (2 * half), needW / (2 * half * aspect)));
    const look = rec.front.clone().setY(3.1);
    const pos = rec.front.clone().addScaledVector(rec.normal, dist).setY(2.9);
    return { pos, look, fov };
  }

  async focusShelf(shelfId: string) {
    const rec = this.cases.find((c) => c.id === shelfId);
    if (!rec) return;
    const prev = this.focusedCase;
    this.focusedCase = rec;
    this.mode = "busy";
    if (prev && prev !== rec) this.refreshSign(prev);
    this.refreshSign(rec);
    this.setHoveredBook(null);
    const { pos, look, fov } = this.shelfCameraFor(rec);
    const lightPos = rec.front.clone().addScaledVector(rec.normal, 1.8).setY(2.3);
    const startI = this.focusLight.intensity;
    const startP = this.focusLight.position.clone();
    this.tween(1200, (k) => {
      this.focusLight.position.lerpVectors(prev ? startP : lightPos, lightPos, k);
      this.focusLight.intensity = startI + (6 - startI) * k;
    });
    await this.moveCamera(pos, look, fov, prev ? 1400 : 1800);
    this.mode = "shelf";
  }

  async focusHall() {
    const prev = this.focusedCase;
    this.focusedCase = null;
    this.mode = "busy";
    if (prev) this.refreshSign(prev);
    this.setHoveredBook(null);
    const startI = this.focusLight.intensity;
    this.tween(900, (k) => {
      this.focusLight.intensity = startI * (1 - k);
    });
    this.updateHallPose();
    await this.moveCamera(this.hallPos.clone(), this.hallLook.clone(), HALL_FOV, 1700);
    this.mode = "hall";
  }

  /** Slides the chosen book off its shelf onto the reading desk. */
  async openBook(shelfId: string, slot: number) {
    const rec = this.cases.find((c) => c.id === shelfId);
    const mesh = rec?.books.find((b) => (b.userData as BookData).slot === slot);
    if (!rec || !mesh) return;
    this.mode = "busy";
    this.setHoveredBook(null);
    this.openBookMesh = mesh;
    this.scene.attach(mesh);
    const p0 = mesh.position.clone();
    const q0 = mesh.quaternion.clone();
    const pulled = p0.clone().addScaledVector(rec.normal, 0.5);
    const deskPos = new THREE.Vector3(DESK.x, DESK_H + 0.045 + 0.1, DESK.z + 0.05);
    const qFlat = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(0, 0, -1),
        new THREE.Vector3(-1, 0, 0),
      ),
    );
    const cam = this.moveCamera(new THREE.Vector3(DESK.x, 2.2, DESK.z + 1.75), new THREE.Vector3(DESK.x, DESK_H, DESK.z - 0.05), 50, 1900);
    await this.tween(380, (k) => {
      mesh.position.lerpVectors(p0, pulled, k);
    });
    const mid = pulled.clone().lerp(deskPos, 0.5).setY(Math.max(pulled.y, deskPos.y) + 1.2);
    await this.tween(1450, (k) => {
      // quadratic bezier flight path
      const a = pulled.clone().lerp(mid, k);
      const b = mid.clone().lerp(deskPos, k);
      mesh.position.copy(a.lerp(b, k));
      mesh.quaternion.slerpQuaternions(q0, qFlat, k);
    });
    await cam;
    this.mode = "reading";
  }

  /** Returns the open book to its place on the shelf. */
  async closeBook() {
    const mesh = this.openBookMesh;
    const rec = this.focusedCase;
    if (!mesh || !rec) return;
    this.mode = "busy";
    const data = mesh.userData as BookData;
    const { row, x } = this.slotPlacement(data.slot);
    const { h } = this.bookSize(rec.index, data.slot);
    const local = new THREE.Vector3(x, ROW_BASE + row * ROW_H + h / 2, data.baseZ);
    const target = local.clone().applyMatrix4(rec.group.matrixWorld);
    const qTarget = rec.group.quaternion.clone();
    const p0 = mesh.position.clone();
    const q0 = mesh.quaternion.clone();
    const pulled = target.clone().addScaledVector(rec.normal, 0.5);
    const mid = p0.clone().lerp(pulled, 0.5).setY(Math.max(p0.y, pulled.y) + 1.0);
    const { pos, look, fov } = this.shelfCameraFor(rec);
    const cam = this.moveCamera(pos, look, fov, 1700);
    await this.tween(1300, (k) => {
      const a = p0.clone().lerp(mid, k);
      const b = mid.clone().lerp(pulled, k);
      mesh.position.copy(a.lerp(b, k));
      mesh.quaternion.slerpQuaternions(q0, qTarget, k);
    });
    await this.tween(350, (k) => {
      mesh.position.lerpVectors(pulled, target, k);
    });
    rec.group.attach(mesh);
    mesh.position.copy(local);
    mesh.quaternion.identity();
    this.openBookMesh = null;
    await cam;
    this.mode = "shelf";
  }

  /** Swaps the spine of the book currently on the desk (after renaming). */
  refreshOpenBook(title: string, color: string) {
    const mesh = this.openBookMesh;
    if (!mesh) return;
    const mats = mesh.material as THREE.MeshStandardMaterial[];
    mats[4].map = spineTexture(color, title);
    mats[4].needsUpdate = true;
  }

  isBusy() {
    return this.mode === "busy";
  }

  /* ---------------------------------------------------------------- */
  /* Interaction                                                        */
  /* ---------------------------------------------------------------- */

  private refreshSign(rec: CaseRecord) {
    const named = rec.view.slots.filter((s) => s.title).length;
    const hl = rec.hovered || this.focusedCase === rec;
    rec.sign.material.map = signTexture(rec.view.title, named, hl);
    rec.sign.material.emissiveMap = rec.sign.material.map;
    rec.sign.material.emissiveIntensity = hl ? 0.55 : 0.28;
    rec.sign.material.needsUpdate = true;
  }

  private setHoveredCase(rec: CaseRecord | null) {
    for (const c of this.cases) {
      const want = c === rec;
      if (c.hovered !== want) {
        c.hovered = want;
        this.refreshSign(c);
      }
    }
  }

  private setHoveredBook(mesh: THREE.Mesh | null) {
    if (this.hoveredBook === mesh) return;
    if (this.hoveredBook) {
      (this.hoveredBook.userData as BookData).hoverTarget = 0;
      ((this.hoveredBook.material as THREE.MeshStandardMaterial[])[4]).emissiveIntensity = 0;
    }
    this.hoveredBook = mesh;
    if (mesh) {
      (mesh.userData as BookData).hoverTarget = 1;
      ((mesh.material as THREE.MeshStandardMaterial[])[4]).emissiveIntensity = 0.12;
    }
  }

  private pick(clientX: number, clientY: number) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    if (this.mode === "shelf" && this.focusedCase) {
      const hitBook = this.raycaster.intersectObjects(this.focusedCase.books, false)[0];
      if (hitBook) return { book: hitBook.object as THREE.Mesh, rec: this.focusedCase };
    }
    if (this.mode === "hall" || this.mode === "shelf") {
      const hits = this.raycaster.intersectObjects(
        this.cases.map((c) => c.hit),
        false,
      );
      const first = hits[0];
      if (first) {
        const rec = this.cases[first.object.userData.caseIndex as number];
        if (rec && rec !== this.focusedCase) return { rec };
      }
    }
    return null;
  }


  private onPointerDown = (e: PointerEvent) => {
    this.down = { x: e.clientX, y: e.clientY, az: this.az, el: this.el, moved: false };
    this.renderer.domElement.setPointerCapture?.(e.pointerId);
  };

  private onPointerMove = (e: PointerEvent) => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNdc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    if (this.down) {
      const dx = e.clientX - this.down.x;
      const dy = e.clientY - this.down.y;
      if (Math.abs(dx) + Math.abs(dy) > 5) this.down.moved = true;
      if (this.down.moved && this.mode === "hall") {
        // turn the model: drag sideways to orbit, up/down to tilt
        this.az = THREE.MathUtils.clamp(this.down.az - dx * 0.0035, -0.25, 1.25);
        this.el = THREE.MathUtils.clamp(this.down.el + dy * 0.003, 0.16, 1.1);
        this.updateHallPose();
        this.camPos.copy(this.hallPos);
        this.camLook.copy(this.hallLook);
        this.cb.onHover(null);
        this.renderer.domElement.style.cursor = "grabbing";
        return;
      }
    }
    if (this.mode !== "hall" && this.mode !== "shelf") {
      this.cb.onHover(null);
      return;
    }
    const hit = this.pick(e.clientX, e.clientY);
    if (hit?.book) {
      this.setHoveredBook(hit.book);
      this.setHoveredCase(null);
      const data = hit.book.userData as BookData;
      const slot = hit.rec.view.slots.find((s) => s.slot === data.slot);
      this.cb.onHover({
        label: slot?.title ? slot.title : "Blank book · click to give it a topic",
        x: e.clientX,
        y: e.clientY,
      });
      this.renderer.domElement.style.cursor = "pointer";
    } else if (hit?.rec) {
      this.setHoveredBook(null);
      this.setHoveredCase(hit.rec);
      const named = hit.rec.view.slots.filter((s) => s.title).length;
      this.cb.onHover({
        label: `${hit.rec.view.title} · ${named} of ${hit.rec.view.slots.length} books named`,
        x: e.clientX,
        y: e.clientY,
      });
      this.renderer.domElement.style.cursor = "pointer";
    } else {
      this.setHoveredBook(null);
      this.setHoveredCase(null);
      this.cb.onHover(null);
      this.renderer.domElement.style.cursor = this.mode === "hall" ? "grab" : "default";
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    const wasDrag = this.down?.moved;
    this.down = null;
    if (wasDrag) {
      this.renderer.domElement.style.cursor = "grab";
      return;
    }
    if (this.mode !== "hall" && this.mode !== "shelf") return;
    const hit = this.pick(e.clientX, e.clientY);
    if (hit?.book) {
      const data = hit.book.userData as BookData;
      this.cb.onBookClick(data.shelfId, data.slot);
    } else if (hit?.rec) {
      this.setHoveredCase(null);
      this.cb.onShelfClick(hit.rec.id);
    }
  };

  private onPointerLeave = () => {
    this.cb.onHover(null);
    this.setHoveredCase(null);
    this.setHoveredBook(null);
  };

  private onWheel = (e: WheelEvent) => {
    if (this.mode !== "hall") return;
    this.zoom = THREE.MathUtils.clamp(this.zoom * Math.exp(e.deltaY * 0.0012), 0.4, 1.2);
    this.updateHallPose();
    this.camPos.copy(this.hallPos);
    this.camLook.copy(this.hallLook);
  };

  /** Zoom in (positive) or out (negative); used by the buttons on touch screens. */
  walk(delta: number) {
    if (this.mode !== "hall") return;
    const from = this.zoom;
    const to = THREE.MathUtils.clamp(this.zoom * (delta > 0 ? 0.78 : 1.28), 0.4, 1.2);
    void this.tween(500, (k) => {
      this.zoom = from + (to - from) * k;
      this.updateHallPose();
      this.camPos.copy(this.hallPos);
      this.camLook.copy(this.hallLook);
    });
  }

  private onVisibility = () => {
    if (document.hidden) cancelAnimationFrame(this.raf);
    else if (!this.disposed) {
      this.last = performance.now();
      this.loop();
    }
  };

  private size() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    return { w, h };
  }

  private resize = () => {
    const { w, h } = this.size();
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.bloom.resolution.set(w / 2, h / 2);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.updateHallPose();
    if (this.mode === "hall") {
      this.camPos.copy(this.hallPos);
      this.camLook.copy(this.hallLook);
    } else if (this.mode === "shelf" && this.focusedCase) {
      const { pos, look } = this.shelfCameraFor(this.focusedCase);
      this.camPos.copy(pos);
      this.camLook.copy(look);
    }
  };

  private applyCamera() {
    this.camera.position.copy(this.camPos);
    if (this.mode === "hall" && !this.down?.moved) {
      // the model turns ever so slightly on its own, like a display piece
      const a = Math.sin(this.elapsed * 0.12) * 0.035;
      const off = this.camera.position.clone().sub(this.camLook);
      off.applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
      this.camera.position.copy(this.camLook).add(off);
    } else if (this.mode === "shelf") {
      this.parallax.lerp(this.pointerNdc, 0.05);
      this.camera.position.x += this.parallax.x * 0.12 * (this.focusedCase?.normal.z ?? 0);
      this.camera.position.z += this.parallax.x * -0.18 * (this.focusedCase?.normal.x ?? 0);
      this.camera.position.y += this.parallax.y * 0.08;
    }
    this.camera.lookAt(this.camLook);
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = this.last ? Math.min((now - this.last) / 1000, 0.05) : 0.016;
    this.last = now;
    this.elapsed += dt;
    const t = this.elapsed;

    if (this.tweens.length) {
      this.shadowsDirty = true;
      const still: Tween[] = [];
      for (const tw of this.tweens) {
        const k = Math.min(1, (now - tw.start) / tw.dur);
        tw.update(tw.ease(k));
        if (k >= 1) tw.resolve();
        else still.push(tw);
      }
      this.tweens = still;
    }

    for (const rec of this.cases) {
      for (const b of rec.books) {
        const d = b.userData as BookData;
        if (b === this.openBookMesh) continue;
        if (Math.abs(d.hover - d.hoverTarget) > 0.001) {
          d.hover += (d.hoverTarget - d.hover) * Math.min(1, dt * 12);
          b.position.z = d.baseZ + d.hover * 0.1;
          this.shadowsDirty = true;
        }
      }
    }

    for (const s of this.snowfalls) {
      const p = s.points.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        let y = p.getY(i) - dt * (0.3 + (i % 7) * 0.05);
        if (y < s.bottom) y = s.top;
        p.setY(i, y);
        p.setX(i, p.getX(i) + Math.sin(t * 0.6 + i) * dt * 0.05);
      }
      p.needsUpdate = true;
    }
    if (this.dust) this.dust.rotation.y = Math.sin(t * 0.03) * 0.02;
    if (this.treeLights && Math.floor(t * 6) !== Math.floor((t - dt) * 6)) {
      const c = new THREE.Color();
      for (let i = 0; i < this.treeLightBase.length; i++) {
        const f = 0.55 + 0.45 * Math.sin(t * 1.7 + i * 2.39);
        c.copy(this.treeLightBase[i]).multiplyScalar(f);
        this.treeLights.setColorAt(i, c);
      }
      if (this.treeLights.instanceColor) this.treeLights.instanceColor.needsUpdate = true;
    }

    if (this.shadowsDirty) {
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowsDirty = false;
    }
    this.applyCamera();
    this.composer.render(dt);
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.resize);
    document.removeEventListener("visibilitychange", this.onVisibility);
    const el = this.renderer.domElement;
    el.removeEventListener("pointerdown", this.onPointerDown);
    el.removeEventListener("pointermove", this.onPointerMove);
    el.removeEventListener("pointerup", this.onPointerUp);
    el.removeEventListener("pointerleave", this.onPointerLeave);
    el.removeEventListener("wheel", this.onWheel);
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    this.composer.dispose();
    this.renderer.dispose();
    el.remove();
  }
}
