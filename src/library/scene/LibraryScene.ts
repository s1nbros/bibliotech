import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { ShelfView } from "../types";
import { BOOKS_PER_ROW, STARTER_CASES } from "../topics";
import { areaAt, carpet, deskChair, readingArea, type Area } from "./readingAreas";
import { HEARTH_PICTURE, makeHearth } from "./hearth";
import { ARTWORKS, framedPainting, type ArtName } from "./paintings";
import { drapes } from "./drapes";
import { makeStatue } from "./statues";
import { daylightAt, localHours, NIGHT_LIGHT, type Daylight } from "./daylight";
import {
  backdropTexture,
  coverTexture,
  fallbackWinter,
  friezeTexture,
  leadedGlassTexture,
  loadTexture,
  pageEdgeTexture,
  radialTexture,
  setLeatherImage,
  signTexture,
  solidTexture,
  spineTexture,
  setGildedSpines,
} from "./textures";

/* ------------------------------------------------------------------ */
/* The hall (metres). A long galleried reading room, cut away: a floor */
/* slab with a back wall and two side walls, no ceiling, seen from the */
/* open end. Along each side wall runs an arcade of bays with a gallery */
/* on top; every bay holds one bookcase. The back wall, with its tall  */
/* window, stays put; new bookcases add bays at the open end, so the   */
/* hall grows towards the camera, bringing more tables with it.        */
/* ------------------------------------------------------------------ */
/** Half the inside width of the hall. */
const HW = 5.6;
/** Inside face of the back wall. */
const ZB = -8;
const WALL_H = 9.6;
const WALL_T = 0.5;
const SLAB_D = 0.8;

const CASE_W = 3.6;
const CASE_D = 0.55;
const ROW_H = 0.76;
const ROW_BASE = 0.15;
const CASE_ROWS = 6;
const CASE_H = ROW_BASE + CASE_ROWS * ROW_H + 0.04;
const USER_ROW_ORDER = [2, 1, 3];
const DECO_ROWS = [0, 4, 5];

/** One arcade bay along a side wall. */
const BAY = 4.4;
/** Gap between the back wall and the first bay. */
const BACK_ZONE = 0.5;
const FRONT_MARGIN = 0.3;
/** Depth of the gallery, from the wall to the face of the arcade. */
const GAL_D = 1.45;
/** Arcade: columns rise to SPRING, the flat arches peak at APEX, the gallery floor sits on top. */
const SPRING = 4.2;
const APEX = 4.92;
const GAL_Y = 5.05;
const GAL_FLOOR = 0.26;
const RAIL_H = 1.0;
const COL_R = 0.17;
const GROW_MS = 1900;

/** The tall window in the back wall. */
const WIN = { w: 3.4, bottom: 1.35, spring: 5.0 };
const WIN_APEX = WIN.spring + WIN.w * 0.866;
/** Low afternoon sun, shining in through the window towards the open end. */
const SUN_DIR = new THREE.Vector3(0.2, -0.47, 1).normalize();

const TABLE_W = 4.6;
const TABLE_D = 1.4;
const TABLE_H = 0.78;
const DESK_H = 0.8;

const HALL_FOV = 34;
const TABLE_LIGHTS = 4;
const WALL_LIGHTS = 4;

const PAINT = {
  wall: "#5b3219",
  panel: "#7a4626",
  trim: "#b57a45",
  slabSide: "#2e1d14",
  case: "#7a4422",
  caseDark: "#3f2111",
  gallery: "#9a5e34",
  frame: "#3a2414",
};

/** Depth of the wing that opens off the back of the hall, to the left. */
const WING_D = 6.4;
/** Spare floor at the far end of the wing, before its end wall. */
const WING_END = 0.3;
/** The open sides of the room are closed with a balustrade, set this far out from the hall. */
const EDGE = 0.12;

/**
 * Where the i-th bookcase stands. The room is shaped like a mirrored Г: the
 * main hall runs from the back wall towards the camera, with an arcade only
 * on its right; a wing opens off the back of the hall to the left. Bookcases
 * take turns: right arcade, wing, right arcade, wing...
 */
function sideOf(i: number) {
  return { side: i % 2 === 0 ? ("right" as const) : ("wing" as const), k: Math.floor(i / 2) };
}
/** A statue in its niche after every RIGHT_RUN bookcases down the right arcade; a tall window after every WING_RUN along the wing. */
const RIGHT_RUN = 3;
const WING_RUN = 2;
function rightCases(n: number) {
  return Math.ceil(Math.max(n, STARTER_CASES) / 2);
}
function wingCases(n: number) {
  return Math.floor(Math.max(n, STARTER_CASES) / 2);
}
/** The slot (bay-sized stretch of wall) the k-th bookcase of an arm stands in, counting windows. */
function caseSlot(k: number, run: number) {
  return k + Math.floor(k / run);
}
/** Window slots of an arm holding `cases` bookcases. */
function windowSlots(cases: number, run: number) {
  const out: number[] = [];
  for (let m = 0; (m + 1) * run <= cases; m++) out.push((m + 1) * run + m);
  return out;
}
/** Bays down the right side: bookcases and windows, plus the open bay at the front with the reading desk. */
function bayCount(n: number) {
  const r = rightCases(n);
  return r + Math.floor(r / RIGHT_RUN) + 1;
}
/** Bays along the wing: bookcases and windows. */
function wingBays(n: number) {
  const w = wingCases(n);
  return w + Math.floor(w / WING_RUN);
}
function hallDepth(bays: number) {
  return BACK_ZONE + bays * BAY + FRONT_MARGIN;
}
function bayZ(k: number) {
  return ZB + BACK_ZONE + (k + 0.5) * BAY;
}
/** Centre of the k-th bay of the wing, counting outwards from the hall. */
function wingX(k: number) {
  return -HW - (k + 0.5) * BAY;
}

/** Where a piece of furniture (or a light) stands. s scales it in and out. */
type Place = { x: number; y: number; z: number; rotY: number; s: number; w: number; d: number };
const place = (x: number, z: number, rotY = 0, extra: Partial<Place> = {}): Place => ({
  x,
  y: 0,
  z,
  rotY,
  s: 1,
  w: 1,
  d: 1,
  ...extra,
});

/** D: depth of the main hall; L: length of the left wing; WD: its depth (both 0 until it is built). */
type Dims = { D: number; L: number; WD: number };
/** winW: x of each window along the wing's back wall. */
type Layout = Dims & { n: number; places: Map<string, Place>; winW: number[] };

function dimsFor(n: number): Dims {
  const w = wingBays(n);
  // The first bay at the join of the two arms is reserved for the fireplace.
  return { D: hallDepth(bayCount(n)), L: w ? (w + 1) * BAY + WING_END : 0, WD: w ? WING_D : 0 };
}

/** Everything in the room, worked out from how many bookcases it holds. */
function computeLayout(n: number): Layout {
  const bays = bayCount(n);
  const wing = wingBays(n);
  const dims = dimsFor(n);
  const ZF = ZB + dims.D;
  const places = new Map<string, Place>();
  const right = -Math.PI / 2;
  const statueSlots = windowSlots(rightCases(n), RIGHT_RUN);
  const winWSlots = windowSlots(wingCases(n), WING_RUN);

  places.set("back", place(0, ZB));
  if (wing) places.set("hearth", place(wingX(0), ZB));
  // every slot along an arm is an arcade bay, except the wing's windows; the right arcade's statues stand in bays of their own
  for (let k = 0; k < bays; k++) places.set(`bay:R:${k}`, place(HW, bayZ(k), right));
  for (let k = 0; k < wing; k++) {
    if (!winWSlots.includes(k)) places.set(`bay:W:${k}`, place(wingX(k + 1), ZB, 0));
  }
  statueSlots.forEach((k, m) => places.set(`statue:${m}`, place(HW, bayZ(k), right)));
  winWSlots.forEach((k, m) => places.set(`win:W:${m}`, place(wingX(k + 1), ZB, 0)));
  places.set("newel:R", place(HW - GAL_D + 0.1, ZF - FRONT_MARGIN));
  // the wing's gallery ends where the wing opens into the hall
  if (wing) places.set("newel:W", place(-HW, ZB + GAL_D - 0.1));

  // The desk travels with the front edge. Each reading area stays in its own bay.
  const front = bayZ(bays - 1);
  const tables: { x: number; z: number }[] = [];
  for (let k = 0; k < bays - 1; k++) {
    const x = [-0.38, 0.15, -0.82, 0.3, -0.45][k % 5];
    tables.push({ x, z: bayZ(k) });
    places.set(`table:${k}`, place(x, bayZ(k), k % 2 ? 0.065 : -0.045));
  }
  // Fit the wider settings between the wing’s bookcases and balustrade.
  const wingTableZ = ZB + GAL_D + (WING_D - GAL_D) / 2 + 0.15;
  for (let k = 0; k < wing; k++) {
    tables.push({ x: wingX(k + 1), z: wingTableZ });
    const kind = areaAt(k, true);
    const wide = kind === "study" || kind === "writing" || kind === "salon" || kind === "sofa";
    places.set(`table:W:${k}`, place(wingX(k + 1), wingTableZ, 0, { w: wide ? 0.83 : 1 }));
  }
  places.set("desk", place(0, front + 0.2));
  places.set("tree", place(-3.0, front - 0.1));
  places.set("globe", place(3.3, front + 0.6));
  places.set("plant", place(-(HW - GAL_D - 0.6), ZB + 0.8));
  places.set("plant2", place(HW - GAL_D - 0.6, ZB + 0.8));

  // a fixed set of lamps: the same number of lights whatever the size, so nothing recompiles
  for (let i = 0; i < TABLE_LIGHTS; i++) {
    const t = tables.length <= TABLE_LIGHTS ? tables[i] : tables[Math.round((i * (tables.length - 1)) / (TABLE_LIGHTS - 1))];
    // no table yet: the lamp waits, switched off, over the desk
    places.set(`tl:${i}`, place(t?.x ?? 0, t?.z ?? front, 0, { y: 1.9, s: t === undefined ? 0 : 1 }));
  }
  // gallery lights: along the right arcade, and along the wing once there is one
  const span = bays * BAY;
  const wingLights = wing ? 2 : 0;
  const rightLights = WALL_LIGHTS - wingLights;
  for (let i = 0; i < rightLights; i++) {
    const z = ZB + BACK_ZONE + span * ((i + 0.5) / rightLights);
    places.set(`wl:${i}`, place(HW - 0.9, z, 0, { y: GAL_Y + 1.9 }));
  }
  for (let i = 0; i < wingLights; i++) {
    const x = -HW - (dims.L - WING_END) * ((i + 0.5) / wingLights);
    places.set(`wl:${rightLights + i}`, place(x, ZB + 0.9, 0, { y: GAL_Y + 1.9 }));
  }
  return { n, ...dims, places, winW: winWSlots.map(k => wingX(k + 1)) };
}

export type SceneCallbacks = {
  onShelfClick: (shelfId: string) => void;
  onBookClick: (shelfId: string, slot: number) => void;
  onHover: (info: { label: string; x: number; y: number } | null) => void;
  /** The card reader on the reading desk was clicked. */
  onReaderClick: () => void;
  onHearthClick: () => void;
  onPaintingClick: (name: ArtName) => void;
};

/** What the reader's library card shows when it is swiped in the room. */
export type CardFace = { name: string; cardNo: string };
export type ScanOutcome = "ok" | "already" | "error";

/* The card reader's size on the desk, in metres */
const READER_W = 0.34;
const READER_D = 0.27;
const READER_H = 0.065;
const AMBER = new THREE.Color("#ffae3c");
const GREEN = new THREE.Color("#63e08f");
const RED = new THREE.Color("#ff5a4a");

type Ease = (k: number) => number;
const easeInOut: Ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const easeOutBack: Ease = (k) => 1 + 2.2 * Math.pow(k - 1, 3) + 1.2 * Math.pow(k - 1, 2);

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

/** An equilateral pointed (gothic) arch outline, as a path. */
function gothicPath(c: number, w: number, bottom: number, spring: number, grow = 0) {
  const p = new THREE.Path();
  const hw = w / 2 + grow;
  const r = 2 * hw;
  p.moveTo(c - hw, bottom - grow);
  p.lineTo(c + hw, bottom - grow);
  p.lineTo(c + hw, spring);
  p.absarc(c - hw, spring, r, 0, Math.PI / 3, false);
  p.absarc(c + hw, spring, r, (2 * Math.PI) / 3, Math.PI, false);
  p.lineTo(c - hw, bottom - grow);
  return p;
}
function gothicShape(c: number, w: number, bottom: number, spring: number) {
  const s = new THREE.Shape();
  s.curves = gothicPath(c, w, bottom, spring).curves;
  s.currentPoint.set(c - w / 2, bottom);
  return s;
}
/** The moulded hood round the window: a pointed ring. */
function gothicRing(c: number, w: number, bottom: number, spring: number, t: number) {
  const outer = new THREE.Shape();
  outer.curves = gothicPath(c, w, bottom, spring, t).curves;
  outer.holes.push(gothicPath(c, w, bottom, spring));
  return outer;
}

export type RoomGifts = { cat: boolean; candles: boolean; gold: boolean; night: boolean };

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
  private lastDraw = 0;
  private elapsed = 0;
  private disposed = false;
  private shadowsDirty = true;

  private mode: "hall" | "hearth" | "shelf" | "reading" | "busy" = "hall";
  private focusedCase: CaseRecord | null = null;
  /** Orbit of the overview camera around the room. */
  private az = -0.12;
  private el = 0.62;
  private zoom = 1;
  private hallPos = new THREE.Vector3(30, 25, 40);
  private hallLook = new THREE.Vector3(0, 1.4, 0);
  private camPos = new THREE.Vector3(30, 25, 40);
  private camLook = new THREE.Vector3(0, 1.4, 0);
  private pointerNdc = new THREE.Vector2(0, 0);
  private parallax = new THREE.Vector2(0, 0);

  private raycaster = new THREE.Raycaster();
  private hoveredBook: THREE.Mesh | null = null;
  private down: { x: number; y: number; az: number; el: number; moved: boolean } | null = null;

  /** The room as it stands (while growing, somewhere between two layouts). */
  private layout: Layout | null = null;
  private dims: Dims = dimsFor(STARTER_CASES);
  private pieces = new Map<string, THREE.Object3D>();
  private placed = new Map<string, Place>();
  private growing = false;
  private shell = new THREE.Group();
  private shellMats!: { floor: THREE.Material; side: THREE.Material; step: THREE.Material; wall: THREE.Material[]; panel: THREE.Material; trim: THREE.Material; frieze: THREE.MeshStandardMaterial };
  private key!: THREE.DirectionalLight;
  private tableTemplates = new Map<Area, THREE.Group>();
  private bayTemplate: THREE.Group | null = null;
  private railMats: { oak: THREE.Material; dark: THREE.Material } | null = null;
  private railBaluster: THREE.BufferGeometry | null = null;
  private shadowOnly: THREE.Material | null = null;
  private giltMat: THREE.Material | null = null;
  private winterView: THREE.Texture | null = null;
  private daylight: Daylight | null = null;
  private daylightMinute = -1;
  private gifts: RoomGifts = { cat: false, candles: false, gold: false, night: false };
  private fills: { ambient: THREE.AmbientLight; hemi: THREE.HemisphereLight; fill: THREE.DirectionalLight } | null = null;

  private focusLight!: THREE.PointLight;
  private fireLight = new THREE.PointLight("#ff903b", 0, 6, 1.65);
  private hearth: ReturnType<typeof makeHearth> | null = null;
  private paintingHits: THREE.Mesh[] = [];
  private reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  private snowfalls: Snowfall[] = [];
  private windowBays = new Map<number, THREE.Group>();
  private dust!: THREE.Points;
  private treeLights!: THREE.InstancedMesh;
  private treeLightBase: THREE.Color[] = [];
  private openBookMesh: THREE.Mesh | null = null;
  /** The card reader on the reading desk, its glow over the pad and its little lamp. */
  private reader: {
    group: THREE.Group;
    hit: THREE.Mesh;
    glow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
    sweep: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
    lamp: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
    light: THREE.PointLight;
    pending: boolean;
    /** While a scan plays, the colour it settled on (it stops the idle pulse). */
    flash: THREE.Color | null;
  } | null = null;
  private readerHovered = false;
  private beamMat: THREE.ShaderMaterial | null = null;
  /** Every shaft of sunlight: the great window's and one for each window along the wing. */
  private beamMats: THREE.ShaderMaterial[] = [];
  private beamGeo: THREE.BufferGeometry | null = null;
  private shelvesShown = false;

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
    this.renderer.toneMappingExposure = 0.95;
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
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.w / 2, size.h / 2), 0.28, 0.45, 0.95);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    // tall phone screens start with a more end-on view, so the long room fills more of the width
    if (window.innerWidth / Math.max(1, window.innerHeight) < 0.9) {
      this.az = -0.05;
      this.el = 0.7;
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
    const files = ["wood.webp", "leather.webp", "winter.webp"];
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
    this.winterView = winter;
    if (leather?.image) setLeatherImage(leather.image as HTMLImageElement);

    await Promise.race([
      Promise.all([
        document.fonts.load('700 64px "Cormorant Garamond"'),
        document.fonts.load('600 32px "Cormorant Garamond"'),
        document.fonts.load('italic 500 64px "Cormorant Garamond"'),
      ]),
      new Promise((r) => setTimeout(r, 2500)),
    ]).catch(() => undefined);

    this.buildLights();
    const frieze = friezeTexture();
    this.shellMats = {
      floor: this.woodMaterial("#d39a62", [0.3, 0.3], 0.32),
      side: this.paint(PAINT.slabSide, 0.9),
      step: this.paint("#1c120c", 0.95),
      wall: [this.woodMaterial(PAINT.wall, [0.25, 0.25], 0.6), this.paint(PAINT.trim, 0.6)],
      panel: this.woodMaterial(PAINT.panel, [0.4, 0.4], 0.5),
      trim: this.woodMaterial(PAINT.trim, [0.5, 0.5], 0.45),
      frieze: new THREE.MeshStandardMaterial({ map: frieze, roughness: 0.5, metalness: 0.15 }),
    };
    this.scene.add(this.shell);
    this.buildAtmosphere();
    this.applyLayout(computeLayout(STARTER_CASES), false);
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
    // golden fill, as if the whole hall were full of late sun bouncing off old oak
    const ambient = new THREE.AmbientLight("#ffdfbb", 0.55);
    const hemi = new THREE.HemisphereLight("#fff1da", "#a7785c", 0.92);
    this.scene.add(ambient, hemi);

    // the low sun, slanting in through the great window and over the walls
    const key = new THREE.DirectionalLight("#ffbf73", 2.2);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.04;
    key.shadow.radius = 3;
    this.key = key;
    this.scene.add(key, key.target);

    // a soft warm light from the open end, so the arcades are not lost in shadow
    const fill = new THREE.DirectionalLight("#ffddb0", 0.55);
    fill.position.set(6, 14, 40);
    this.scene.add(fill);
    this.fills = { ambient, hemi, fill };

    // a fixed pool of lamps the layout moves about: over the tables, along the galleries
    for (let i = 0; i < TABLE_LIGHTS; i++) {
      const l = new THREE.PointLight("#ffcf8a", 0, 7, 1.6);
      l.userData.base = l.userData.day = 2.2;
      this.scene.add(l);
      this.pieces.set(`tl:${i}`, l);
    }
    for (let i = 0; i < WALL_LIGHTS; i++) {
      const l = new THREE.PointLight("#ffbd70", 0, 9, 1.4);
      l.userData.base = l.userData.day = 4;
      this.scene.add(l);
      this.pieces.set(`wl:${i}`, l);
    }
    this.focusLight = new THREE.PointLight("#ffd9a0", 0, 6, 1.4);
    this.scene.add(this.focusLight, this.fireLight);
    this.fireLight.position.set(wingX(0), 1.1, ZB + 1.55);
  }

  /* ---------------------------------------------------------------- */
  /* The hall shell: slab, walls and frieze, rebuilt as it grows         */
  /* ---------------------------------------------------------------- */

  private buildShell(d: Dims) {
    this.shell.traverse((c) => {
      const mesh = c as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (!c.userData.sharedGeo) mesh.geometry.dispose();
      if ((c as THREE.InstancedMesh).isInstancedMesh) (c as THREE.InstancedMesh).dispose();
    });
    this.shell.clear();
    const m = this.shellMats;
    const ZF = ZB + d.D;
    const ZW = ZB + d.WD; // front edge of the wing
    const XW = -HW - d.L; // far end of the wing
    const hasWing = d.L > 0.01 && d.WD > 0.01;
    const x1 = HW + WALL_T;
    const z0 = ZB - WALL_T;
    const len = ZF - z0;
    const box = (w: number, h: number, dd: number, x: number, y: number, z: number, mat: THREE.Material | THREE.Material[], shadow = true) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, dd), mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      this.shell.add(mesh);
      return mesh;
    };
    // a floor slab with a dark step beneath it, like a model on a plinth
    const slab = (xa: number, xb: number, za: number, zb: number) => {
      const w = xb - xa;
      const l = zb - za;
      const f = box(w, SLAB_D, l, (xa + xb) / 2, -SLAB_D / 2, (za + zb) / 2, [m.side, m.side, m.floor, m.side, m.side, m.side], false);
      box(Math.max(0.01, w - 0.36), 0.35, Math.max(0.01, l - 0.36), (xa + xb) / 2, -SLAB_D - 0.175, (za + zb) / 2, m.step, false);
      return f;
    };

    // the main hall's floor runs out past the balustrade on its open left side
    const xL = -HW - EDGE - 0.3;
    slab(xL, x1, z0, ZF);
    (m.floor as THREE.MeshStandardMaterial).map?.repeat.set((x1 - xL) * 0.3, len * 0.3);
    if (hasWing) slab(XW - 0.3, xL + 0.01, z0, ZW + EDGE + 0.3);
    // windows that the walls have grown long enough to hold
    const winW = hasWing ? (this.layout?.winW ?? []).filter((x) => x - WIN.w / 2 - 0.3 > XW) : [];

    // the right wall, panelled oak, cut clean at the open end, with its frieze
    const right = this.holedWall(0, len, [], [m.wall[0], m.trim]);
    right.rotation.y = -Math.PI / 2;
    right.position.set(HW + WALL_T, 0, z0);
    box(0.08, 0.55, len - WALL_T, HW - 0.04, WALL_H - 0.55, (ZB + ZF) / 2, m.frieze, false);
    box(0.3, 0.22, len - WALL_T, HW - 0.12, WALL_H - 0.16, (ZB + ZF) / 2, m.trim);
    box(0.22, 0.14, len - WALL_T, HW - 0.09, WALL_H - 0.92, (ZB + ZF) / 2, m.trim);
    const fmap = m.frieze.map;
    if (fmap) fmap.repeat.set(len / 6, 1);

    // the back wall, running on along the wing, with the great window and the wing's windows
    const x0 = hasWing ? XW : -HW - WALL_T;
    const back = this.holedWall(x0, x1, [0, ...winW], [m.wall[0], m.trim]);
    back.position.z = ZB - WALL_T;
    // its frieze runs on along the wing
    const fx0 = hasWing ? XW : -HW;
    box(HW - fx0, 0.55, 0.08, (HW + fx0) / 2, WALL_H - 0.55, ZB + 0.04, m.frieze, false);
    box(HW - fx0, 0.22, 0.3, (HW + fx0) / 2, WALL_H - 0.16, ZB + 0.12, m.trim);

    // the open left end is open to view, but still keeps the low sun off the cut end of the back wall
    // and out of the wing: an unseen wall, a little way out, that only casts shadow
    this.shadowOnly ??= new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    const xe = hasWing ? XW : -HW - WALL_T;
    const endD = (hasWing ? d.WD : 0.4) + WALL_T + 0.4;
    const end = box(0.4, WALL_H + 1, endD, xe - 0.7, (WALL_H + 1) / 2, ZB - WALL_T - 0.4 + endD / 2, this.shadowOnly);
    // the sun comes from behind, so the back wall's shadow carries on past its end too
    const behind = box(4, WALL_H + 1, WALL_T, xe - 2.03, (WALL_H + 1) / 2, ZB - WALL_T / 2, this.shadowOnly);
    end.receiveShadow = behind.receiveShadow = false;

    // the open sides: a balustrade like the galleries', down the hall's left and across the wing's front
    const xr = -HW - EDGE;
    const zr = ZW + EDGE;
    if (ZF - 0.1 > zr) this.railRun(xr, ZF - 0.15, xr, hasWing ? zr : ZB);
    if (hasWing) this.railRun(XW, zr, xr, zr);

    // dust fills the hall, the sun's shadow box follows it
    if (this.dust) {
      this.dust.position.set(-HW + 0.5, 0.6, ZB + 0.5);
      this.dust.scale.set(2 * HW - 1, 6.5, d.D - 1);
    }
    if (this.beamMat) this.beamMat.uniforms.uFront.value = ZF;
    const cx = (XW + HW) / 2;
    const cz = ZB + d.D / 2;
    this.key.target.position.set(cx, 0, cz);
    this.key.position.copy(this.key.target.position).addScaledVector(SUN_DIR, -40);
    const r = Math.hypot(HW - XW + 2, d.D, WALL_H) / 2 + 2;
    const sc = this.key.shadow.camera;
    sc.left = -r;
    sc.right = r;
    sc.top = r;
    sc.bottom = -r;
    sc.near = 40 - r - 4;
    sc.far = 40 + r + 4;
    sc.updateProjectionMatrix();
    this.key.target.updateMatrixWorld();
    this.shadowsDirty = true;
  }

  /**
   * A stretch of wall in the shell, from a to b along its own x axis, full
   * height and WALL_T thick (extruded along +z), with a pointed opening at
   * each window centre.
   */
  private holedWall(a: number, b: number, windows: number[], mats: THREE.Material[]) {
    const sh = new THREE.Shape();
    sh.moveTo(a, 0);
    sh.lineTo(b, 0);
    sh.lineTo(b, WALL_H);
    sh.lineTo(a, WALL_H);
    sh.lineTo(a, 0);
    for (const c of windows) sh.holes.push(gothicPath(c, WIN.w, WIN.bottom, WIN.spring));
    const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: WALL_T, bevelEnabled: false, curveSegments: 24 }), mats);
    mesh.castShadow = mesh.receiveShadow = true;
    this.shell.add(mesh);
    return mesh;
  }

  /**
   * A run of balustrade on the floor, from (xa, za) to (xb, zb): the same
   * turned balusters, rails and square posts as the galleries above.
   */
  private railRun(xa: number, za: number, xb: number, zb: number) {
    const len = Math.hypot(xb - xa, zb - za);
    if (len < 0.05) return;
    this.railMats ??= {
      oak: this.woodMaterial(PAINT.gallery, [0.6, 0.6], 0.45),
      dark: this.woodMaterial(PAINT.caseDark, [0.6, 0.6], 0.6),
    };
    this.railBaluster ??= this.balusterGeometry(RAIL_H - 0.21);
    const { oak, dark } = this.railMats;
    const g = new THREE.Group();
    g.position.set((xa + xb) / 2, 0, (za + zb) / 2);
    g.rotation.y = -Math.atan2(zb - za, xb - xa);
    const part = (mesh: THREE.Mesh, x: number, y: number) => {
      mesh.position.set(x, y, 0);
      mesh.castShadow = mesh.receiveShadow = true;
      g.add(mesh);
    };
    part(new THREE.Mesh(new THREE.BoxGeometry(len, 0.12, 0.24), dark), 0, 0.06);
    part(new THREE.Mesh(new THREE.BoxGeometry(len, 0.11, 0.26), oak), 0, RAIL_H - 0.055);
    const posts = Math.max(1, Math.round(len / (BAY / 2)));
    for (let i = 0; i <= posts; i++) part(new THREE.Mesh(new THREE.BoxGeometry(0.24, RAIL_H + 0.12, 0.3), dark), -len / 2 + (i * len) / posts, (RAIL_H + 0.12) / 2);
    const count = Math.max(1, Math.floor(len / 0.19));
    const bal = new THREE.InstancedMesh(this.railBaluster, oak, count);
    bal.userData.sharedGeo = true;
    const m4 = new THREE.Matrix4();
    for (let i = 0; i < count; i++) {
      m4.makeTranslation(-len / 2 + (i + 0.5) * (len / count), 0.12, 0);
      bal.setMatrixAt(i, m4);
    }
    bal.castShadow = bal.receiveShadow = true;
    g.add(bal);
    this.shell.add(g);
  }

  /* ---------------------------------------------------------------- */
  /* Layout: placing every piece, and growing from one layout to the next */
  /* ---------------------------------------------------------------- */

  private makePiece(key: string): THREE.Object3D | null {
    const kind = key.split(":")[0];
    let obj: THREE.Object3D | null = null;
    if (kind === "back") obj = this.makeBackWall();
    else if (kind === "hearth") {
      if (!this.hearth) {
        this.hearth = makeHearth(this.woodMaterial("#f5bf8d", [1, 1], 0.43));
        // Bruegel's Hunters in the Snow over the fire
        const pic = framedPainting(this.assetBase, "hunters", 2.4, 1.8);
        pic.position.set(0, HEARTH_PICTURE.y, HEARTH_PICTURE.z);
        this.hearth.root.add(pic);
        this.paintingHits.push(pic.userData.hit as THREE.Mesh);
      }
      obj = this.hearth.root;
    } else if (kind === "win") {
      // Reuse the window and its particle system when the same wing grows back.
      const index = Number(key.split(":")[2]);
      const bay = this.windowBays.get(index) ?? this.makeWindowBay(index);
      this.windowBays.set(index, bay);
      obj = bay;
    } else if (kind === "statue") obj = makeStatue(Number(key.split(":")[1]));
    else if (kind === "bay") {
      this.bayTemplate ??= this.makeBay();
      obj = this.bayTemplate.clone();
    } else if (kind === "deco") obj = this.makeDecoCase(key);
    else if (kind === "newel") obj = this.makeNewel();
    else if (kind === "table") {
      const parts = key.split(":");
      const area = areaAt(Number(parts.at(-1)), parts[1] === "W");
      let template = this.tableTemplates.get(area);
      if (!template) {
        template = this.makeReadingArea(area);
        this.tableTemplates.set(area, template);
      }
      obj = template.clone();
    } else if (kind === "desk") obj = this.makeDesk();
    else if (kind === "tree") obj = this.makeTree();
    else if (kind === "globe") obj = this.makeGlobe();
    else if (kind === "plant" || kind === "plant2") obj = this.makePlant();
    if (obj) {
      enableShadows(obj);
      this.dressGifts(obj);
      this.scene.add(obj);
    }
    return obj;
  }

  private put(obj: THREE.Object3D, p: Place) {
    obj.position.set(p.x, p.y, p.z);
    const light = obj as THREE.PointLight;
    if (light.isPointLight) {
      light.intensity = (light.userData.base as number) * p.s;
      return;
    }
    obj.rotation.y = p.rotY;
    const s = Math.max(p.s, 0.0001);
    obj.scale.set(s * p.w, s, s * p.d);
    obj.visible = p.s > 0.002;
  }

  /**
   * Moves the hall to a new layout. Animated, the walls stretch towards the
   * camera, the furniture slides along and anything new grows out of the floor.
   */
  private applyLayout(to: Layout, animate: boolean, onFrame?: (k: number) => void) {
    const fromDims = { ...this.dims };
    const from = new Map(this.placed);
    const first = !this.layout;
    this.layout = to;
    for (const key of to.places.keys()) {
      if (!this.pieces.has(key)) {
        const obj = this.makePiece(key);
        if (obj) this.pieces.set(key, obj);
      }
    }
    const keys = new Set([...from.keys(), ...to.places.keys()]);
    const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
    const frame = (k: number) => {
      const dims: Dims = { D: lerp(fromDims.D, to.D, k), L: lerp(fromDims.L, to.L, k), WD: lerp(fromDims.WD, to.WD, k) };
      this.dims = dims;
      this.buildShell(dims);
      for (const key of keys) {
        const obj = this.pieces.get(key);
        const b0 = to.places.get(key);
        const a0 = from.get(key);
        if (!obj || (!a0 && !b0)) continue;
        const a = a0 ?? { ...b0!, s: 0 };
        const b = b0 ?? { ...a0!, s: 0 };
        // new pieces wait for the floor to reach them, then pop up; old ones sink away early
        const kk = a0 ? k : THREE.MathUtils.clamp((k - 0.55) / 0.45, 0, 1);
        const ks = a0 ? (b0 ? kk : THREE.MathUtils.clamp(k / 0.5, 0, 1)) : easeOutBack(kk);
        const p: Place = {
          x: lerp(a.x, b.x, kk),
          y: lerp(a.y, b.y, kk),
          z: lerp(a.z, b.z, kk),
          rotY: lerp(a.rotY, b.rotY, kk),
          s: lerp(a.s, b.s, ks),
          w: lerp(a.w, b.w, kk),
          d: lerp(a.d, b.d, kk),
        };
        this.placed.set(key, p);
        this.put(obj, p);
      }
      onFrame?.(k);
      if (this.mode === "hall" || this.growing) {
        this.updateHallPose();
        this.camPos.copy(this.hallPos);
        this.camLook.copy(this.hallLook);
      }
    };
    const finish = () => {
      for (const key of keys) {
        if (to.places.has(key)) continue;
        const obj = this.pieces.get(key);
        if (obj && !(obj as THREE.PointLight).isPointLight) {
          this.scene.remove(obj);
          this.pieces.delete(key);
          this.placed.delete(key);
        }
      }
    };
    if (!animate || first) {
      frame(1);
      finish();
      return Promise.resolve();
    }
    return this.tween(GROW_MS, frame, (k) => k).then(finish);
  }

  /* ---------------------------------------------------------------- */
  /* The architecture                                                   */
  /* ---------------------------------------------------------------- */

  /** A turned baluster, as on the gallery rails. */
  private balusterGeometry(h: number) {
    const pts: THREE.Vector2[] = [];
    const prof: [number, number][] = [
      [0.07, 0],
      [0.07, 0.06],
      [0.045, 0.09],
      [0.05, 0.16],
      [0.075, 0.32],
      [0.068, 0.45],
      [0.035, 0.6],
      [0.028, 0.7],
      [0.05, 0.78],
      [0.06, 0.86],
      [0.06, 1],
    ];
    for (const [r, y] of prof) pts.push(new THREE.Vector2(r, y * h));
    return new THREE.LatheGeometry(pts, 10);
  }

  /**
   * One bay of the arcade, in the frame of its wall: x along the wall, centred
   * on the bay; +z into the hall. Two columns carry a flat arch; above it the
   * gallery with its balustrade, and against the wall the gallery's own bookcase.
   */
  private makeBay() {
    const g = new THREE.Group();
    const oak = this.woodMaterial(PAINT.gallery, [0.6, 0.6], 0.45);
    const dark = this.woodMaterial(PAINT.caseDark, [0.6, 0.6], 0.6);
    const panel = this.woodMaterial(PAINT.panel, [0.5, 0.5], 0.55);
    const zA = GAL_D - 0.16; // centre line of the arcade

    // the wall behind, panelled from floor to frieze
    const back = new THREE.Mesh(new THREE.BoxGeometry(BAY, WALL_H - 1.1, 0.04), panel);
    back.position.set(0, (WALL_H - 1.1) / 2, 0.02);
    g.add(back);

    // columns with a base and a capital
    for (const s of [-1, 1]) {
      const x = (s * BAY) / 2;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(COL_R, COL_R * 1.08, SPRING - 0.5, 16), oak);
      shaft.position.set(x, 0.3 + (SPRING - 0.5) / 2, zA);
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.3, 0.46), dark);
      base.position.set(x, 0.15, zA);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.2, 0.42), dark);
      cap.position.set(x, SPRING - 0.1, zA);
      g.add(shaft, base, cap);
    }
    // the spandrel with its flat arch
    const c = 0.25;
    const sp = new THREE.Shape();
    sp.moveTo(-BAY / 2, GAL_Y);
    sp.lineTo(-BAY / 2, SPRING);
    sp.lineTo(-BAY / 2 + c, SPRING);
    sp.absellipse(0, SPRING, BAY / 2 - c, APEX - SPRING, Math.PI, 0, true);
    sp.lineTo(BAY / 2, SPRING);
    sp.lineTo(BAY / 2, GAL_Y);
    sp.lineTo(-BAY / 2, GAL_Y);
    const spandrel = new THREE.Mesh(new THREE.ExtrudeGeometry(sp, { depth: 0.3, bevelEnabled: false, curveSegments: 20 }), oak);
    spandrel.position.set(0, 0, zA - 0.15);
    g.add(spandrel);
    // keystone
    const key = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.34, 0.36), dark);
    key.position.set(0, APEX + 0.06, zA);
    g.add(key);

    // gallery floor, with a moulded fascia along its edge
    const floor = new THREE.Mesh(new THREE.BoxGeometry(BAY, GAL_FLOOR, GAL_D), oak);
    floor.position.set(0, GAL_Y + GAL_FLOOR / 2, GAL_D / 2);
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(BAY, 0.12, 0.1), dark);
    fascia.position.set(0, GAL_Y + GAL_FLOOR - 0.04, GAL_D + 0.03);
    const soffit = new THREE.Mesh(new THREE.BoxGeometry(BAY, 0.08, GAL_D - 0.3), dark);
    soffit.position.set(0, GAL_Y - 0.04, (GAL_D - 0.3) / 2);
    g.add(floor, fascia, soffit);

    // balustrade: bottom rail, turned balusters, handrail, a post at each column
    const top = GAL_Y + GAL_FLOOR;
    const zR = GAL_D - 0.14;
    const rail = new THREE.Mesh(new THREE.BoxGeometry(BAY, 0.1, 0.22), oak);
    rail.position.set(0, top + 0.05, zR);
    const hand = new THREE.Mesh(new THREE.BoxGeometry(BAY, 0.11, 0.26), oak);
    hand.position.set(0, top + RAIL_H - 0.055, zR);
    g.add(rail, hand);
    const count = Math.floor(BAY / 0.19);
    const bal = new THREE.InstancedMesh(this.balusterGeometry(RAIL_H - 0.21), oak, count);
    const m4 = new THREE.Matrix4();
    for (let i = 0; i < count; i++) {
      m4.makeTranslation(-BAY / 2 + (i + 0.5) * (BAY / count), top + 0.1, zR);
      bal.setMatrixAt(i, m4);
    }
    g.add(bal);
    for (const s of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.24, RAIL_H + 0.12, 0.3), dark);
      post.position.set((s * BAY) / 2, top + (RAIL_H + 0.12) / 2, zR);
      g.add(post);
    }

    // the gallery bookcase, floor of the gallery to the frieze
    const y0 = top;
    const h = WALL_H - 1.2 - y0;
    this.caseFrame(g, BAY - 0.08, h, 0.42, y0, 0.23, 4, 7711, PAINT.case, PAINT.caseDark);
    // a little brass sconce glowing between bays
    const sconce = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 12, 8),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 1.35, 0.75), toneMapped: false }),
    );
    sconce.position.set(BAY / 2, top + 1.9, 0.5);
    g.add(sconce);
    return g;
  }

  /**
   * A bookcase's carcass with old books on its shelves. Used for the gallery
   * cases, the cases flanking the window and the bays nobody has taken yet.
   */
  private caseFrame(
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    y0: number,
    z: number,
    rows: number,
    seed: number,
    color: string,
    darkColor: string,
    skipRows: number[] = [],
  ) {
    const wood = this.woodMaterial(color, [0.5, 0.5], 0.55);
    const woodDark = this.paint(darkColor, 0.8);
    const parts: THREE.BufferGeometry[] = [];
    const add = (bw: number, bh: number, bd: number, x: number, y: number, zz: number) => {
      const b = new THREE.BoxGeometry(bw, bh, bd);
      b.translate(x, y, zz);
      parts.push(b);
    };
    for (const s of [-1, 1]) add(0.1, h, d, s * (w / 2 - 0.05), y0 + h / 2, z);
    const rowH = (h - 0.32) / rows;
    for (let r = 0; r <= rows; r++) add(w - 0.12, 0.05, d - 0.03, 0, y0 + 0.14 + r * rowH - 0.025, z);
    add(w + 0.06, 0.14, d + 0.05, 0, y0 + 0.07, z + 0.01);
    add(w + 0.16, 0.16, d + 0.1, 0, y0 + h - 0.02, z + 0.03);
    parent.add(new THREE.Mesh(mergeGeometries(parts)!, wood));
    const back = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.03), woodDark);
    back.position.set(0, y0 + h / 2, z - d / 2 + 0.02);
    parent.add(back);

    const per = Math.ceil((w / 0.13) * rows);
    const deco = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.75 }), per);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    // old leather bindings: browns, ox-blood, faded navy, a little gilt
    const cols = ["#5a2a17", "#7a3b1e", "#3d1f12", "#8c4a26", "#6b1f1a", "#2a3346", "#4a3a22", "#9a6a35", "#2f4a33", "#a0522d", "#c8a46a"];
    let di = 0;
    for (let r = 0; r < rows; r++) {
      if (skipRows.includes(r)) continue;
      let cx = -w / 2 + 0.12;
      const maxH = rowH - 0.1;
      while (cx < w / 2 - 0.2 && di < per) {
        const sd = seed * 31 + r * 131 + di;
        if (rand(sd + 7) > 0.95) {
          cx += 0.18;
          continue;
        }
        const t = 0.07 + rand(sd) * 0.07;
        const bh = maxH * (0.72 + rand(sd + 1) * 0.26);
        const lean = rand(sd + 2) > 0.94 ? 0.1 : 0;
        q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -lean);
        m4.compose(new THREE.Vector3(cx + t / 2 + lean * 0.3, y0 + 0.14 + r * rowH + bh / 2, z + 0.03), q, new THREE.Vector3(t, bh, d * 0.72));
        deco.setMatrixAt(di, m4);
        deco.setColorAt(di, new THREE.Color(cols[Math.floor(rand(sd + 3) * cols.length)]));
        cx += t + 0.008 + lean * 0.4;
        di++;
      }
    }
    deco.count = di;
    deco.instanceMatrix.needsUpdate = true;
    parent.add(deco);
  }

  /** A bay whose bookcase is not anyone's yet: full of old volumes. */
  private makeDecoCase(key: string) {
    const g = new THREE.Group();
    const seed = Array.from(key).reduce((a, ch) => a * 7 + ch.charCodeAt(0), 3) % 9973;
    this.caseFrame(g, CASE_W, CASE_H, CASE_D, 0, CASE_D / 2 + 0.02, CASE_ROWS, seed, PAINT.case, PAINT.caseDark);
    return g;
  }

  /** The newel post at the open end of a gallery, crowned with a great wooden ball. */
  private makeNewel() {
    const g = new THREE.Group();
    const oak = this.woodMaterial(PAINT.gallery, [0.6, 0.6], 0.35);
    const top = GAL_Y + GAL_FLOOR + RAIL_H + 0.3;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.42, top, 0.42), oak);
    post.position.y = top / 2;
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.14, 0.56), oak);
    cap.position.y = top + 0.07;
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.16, 0.18, 16), oak);
    neck.position.y = top + 0.23;
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.34, 32, 20), this.woodMaterial("#9a5c34", [1, 1], 0.22));
    ball.position.y = top + 0.62;
    g.add(post, cap, neck, ball);
    return g;
  }

  /**
   * The back wall: the great pointed window with its tracery and leaded
   * lights, a winter afternoon outside, and tall bookcases either side.
   */
  private makeBackWall() {
    const g = new THREE.Group();
    const w = WIN.w;

    this.addWindow(g);

    // tall bookcases either side of the window, up to the frieze
    const side = HW - GAL_D - w / 2 - 0.55;
    for (const s of [-1, 1]) {
      const cx = s * (w / 2 + 0.35 + side / 2);
      const holder = new THREE.Group();
      holder.position.x = cx;
      this.caseFrame(holder, side, WALL_H - 1.3, 0.5, 0, 0.27, 10, s > 0 ? 401 : 809, PAINT.case, PAINT.caseDark);
      g.add(holder);
    }

    // the shaft of sunlight
    g.add(this.makeSunbeam());
    return g;
  }

  /**
   * The great pointed window, set in a wall whose inside face is z = 0 (the
   * wall itself, with its opening, belongs to the shell): tracery, leaded
   * lights, a deep sill and a winter afternoon outside with snow falling.
   */
  private addWindow(g: THREE.Group, index = 0) {
    const view = this.winterView ?? fallbackWinter();
    const stone = this.paint("#c9a272", 0.7);
    const w = WIN.w;
    const zM = -WALL_T * 0.5;
    // outside: the snowy view, lit by a bright low sun
    const tex = view.clone();
    tex.repeat.set(0.5, 0.8);
    tex.offset.set([0.25, 0.02, 0.47, 0.14, 0.36][index % 5], 0.12);
    tex.needsUpdate = true;
    const outside = new THREE.Mesh(
      new THREE.PlaneGeometry(w + 0.4, WIN_APEX - WIN.bottom + 0.4),
      new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.25, 1.1, 0.9) }),
    );
    outside.position.set(0, (WIN_APEX + WIN.bottom) / 2, -WALL_T - 0.05);
    outside.userData.noShadow = true;
    outside.userData.sky = true;
    g.add(outside);
    // leaded glass, warm and a little coloured in the head
    const glassShape = gothicShape(0, w, WIN.bottom, WIN.spring);
    const glassGeo = new THREE.ShapeGeometry(glassShape, 24);
    const uv = glassGeo.attributes.uv as THREE.BufferAttribute;
    const pos = glassGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) + w / 2) / w, (pos.getY(i) - WIN.bottom) / (WIN_APEX - WIN.bottom));
    const glass = new THREE.Mesh(
      glassGeo,
      new THREE.MeshBasicMaterial({
        map: leadedGlassTexture(index),
        transparent: true,
        color: new THREE.Color(1.15, 1.0, 0.8),
        depthWrite: false,
      }),
    );
    glass.position.z = zM;
    glass.userData.noShadow = true;
    glass.userData.glass = true;
    g.add(glass);

    // tracery: mullions, a transom and a rose in the head
    const bars: THREE.BufferGeometry[] = [];
    const bar = (bw: number, bh: number, x: number, y: number) => {
      const b = new THREE.BoxGeometry(bw, bh, 0.16);
      b.translate(x, y, zM);
      bars.push(b);
    };
    for (const fx of [-1 / 3, 0, 1 / 3]) {
      const x = fx * w;
      const topY = WIN.spring + (fx === 0 ? 1.2 : 0.5);
      bar(fx === 0 ? 0.14 : 0.1, topY - WIN.bottom, x, (topY + WIN.bottom) / 2);
    }
    bar(w, 0.1, 0, WIN.spring - 0.1);
    bar(w, 0.07, 0, WIN.bottom + (WIN.spring - WIN.bottom) * 0.5);
    const rose = new THREE.TorusGeometry(0.5, 0.06, 8, 40);
    rose.translate(0, WIN.spring + 1.75, zM);
    bars.push(rose);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const petal = new THREE.TorusGeometry(0.16, 0.035, 6, 20);
      petal.translate(Math.cos(a) * 0.3, WIN.spring + 1.75 + Math.sin(a) * 0.3, zM);
      bars.push(petal);
    }
    for (const sx of [-1, 1]) {
      const arch = new THREE.TorusGeometry(w / 6, 0.05, 6, 24, Math.PI);
      arch.translate((sx * w) / 6, WIN.spring + 0.5, zM);
      bars.push(arch);
    }
    g.add(new THREE.Mesh(mergeGeometries(bars)!, stone));
    // a deep stone reveal and a sill
    const sill = new THREE.Mesh(new THREE.BoxGeometry(w + 0.6, 0.12, 0.45), stone);
    sill.position.set(0, WIN.bottom - 0.06, 0.12);
    g.add(sill);
    const hood = new THREE.Mesh(
      new THREE.ExtrudeGeometry(gothicRing(0, w, WIN.bottom, WIN.spring, 0.22), { depth: 0.12, bevelEnabled: false, curveSegments: 24 }),
      stone,
    );
    hood.position.z = 0.0;
    g.add(hood, drapes(index));

    // snow drifting past the glass
    const n = 180;
    const pts = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pts[i * 3] = (Math.random() - 0.5) * w;
      pts[i * 3 + 1] = WIN.bottom + Math.random() * (WIN_APEX - WIN.bottom);
      pts[i * 3 + 2] = -WALL_T - 0.02 + Math.random() * 0.1;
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
        color: "#fff6ea",
      }),
    );
    g.add(snow);
    this.snowfalls.push({ points: snow, top: WIN_APEX, bottom: WIN.bottom });
  }

  /** A bay along one of the arms given over to a window, with a cushioned seat beneath it. */
  private makeWindowBay(index: number) {
    const g = new THREE.Group();
    this.addWindow(g, index + 1);
    const oak = this.woodMaterial(PAINT.gallery, [0.6, 0.6], 0.45);
    const seatW = WIN.w - 0.2;
    const seat = new THREE.Mesh(new THREE.BoxGeometry(seatW, 0.42, 0.62), oak);
    seat.position.set(0, 0.21, 0.31);
    const kick = new THREE.Mesh(new THREE.BoxGeometry(seatW - 0.1, 0.34, 0.02), this.paint(PAINT.caseDark, 0.8));
    kick.position.set(0, 0.2, 0.63);
    const cushion = new THREE.Mesh(new THREE.BoxGeometry(seatW - 0.12, 0.12, 0.56), this.paint("#7a2420", 0.9));
    cushion.position.set(0, 0.48, 0.31);
    g.add(seat, kick, cushion);
    // a couple of plump pillows against the reveal
    for (const sx of [-1, 1]) {
      const pillow = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.42, 0.16), this.paint(sx < 0 ? "#2f4a33" : "#b8893e", 0.95));
      pillow.position.set(sx * (seatW / 2 - 0.4), 0.72, 0.12);
      pillow.rotation.set(-0.15, sx * 0.3, 0);
      g.add(pillow);
    }
    this.smallBooks(g, 0.3, 0.54, 0.3, 3, 5150);
    // its own shaft of sunlight, like the great window's, ending where the wing opens into the hall
    g.add(this.makeSunbeam(ZB + WING_D));
    return g;
  }

  /**
   * A soft volume of light from a window, fading as it falls into the room.
   * front: the world z past which it is cut off (the great window's follows the hall as it grows).
   */
  private makeSunbeam(front?: number) {
    const mat = this.beamMaterial(front ?? 1000);
    if (front === undefined) this.beamMat = mat;
    this.beamGeo ??= this.sunbeamGeometry();
    const beam = new THREE.Mesh(this.beamGeo, mat);
    beam.userData.noShadow = true;
    beam.userData.sharedGeo = true;
    beam.frustumCulled = false;
    return beam;
  }

  private sunbeamGeometry() {
    const w = WIN.w * 0.92;
    const y0 = WIN.bottom + 0.2;
    const y1 = WIN.spring + 1.6;
    const L = 16;
    const corners = [
      new THREE.Vector3(-w / 2, y0, 0.05),
      new THREE.Vector3(w / 2, y0, 0.05),
      new THREE.Vector3(w / 2, y1, 0.05),
      new THREE.Vector3(-w / 2, y1, 0.05),
    ];
    const far = corners.map((c) => c.clone().addScaledVector(SUN_DIR, L).add(new THREE.Vector3(c.x * 0.15, 0, 0)));
    const positions: number[] = [];
    const uvs: number[] = [];
    for (let i = 0; i < 4; i++) {
      const a = corners[i];
      const b = corners[(i + 1) % 4];
      const fa = far[i];
      const fb = far[(i + 1) % 4];
      for (const [p, u, v] of [
        [a, 0, 0],
        [b, 1, 0],
        [fb, 1, 1],
        [a, 0, 0],
        [fb, 1, 1],
        [fa, 0, 1],
      ] as [THREE.Vector3, number, number][]) {
        positions.push(p.x, p.y, p.z);
        uvs.push(u, v);
      }
    }
    // a few inner sheets give the beam body from every angle
    for (const f of [0.3, 0.5, 0.7]) {
      const a = corners[0].clone().lerp(corners[3], f);
      const b = corners[1].clone().lerp(corners[2], f);
      const fa = far[0].clone().lerp(far[3], f);
      const fb = far[1].clone().lerp(far[2], f);
      for (const [p, u, v] of [
        [a, 0, 0],
        [b, 1, 0],
        [fb, 1, 1],
        [a, 0, 0],
        [fb, 1, 1],
        [fa, 0, 1],
      ] as [THREE.Vector3, number, number][]) {
        positions.push(p.x, p.y, p.z);
        uvs.push(u, v);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    return geo;
  }

  private beamMaterial(front: number) {
    const d = this.daylight;
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: d ? d.beamColor.clone() : new THREE.Color(1.0, 0.72, 0.4) },
        uStrength: { value: this.beamMat?.uniforms.uStrength.value ?? 0.05 },
        uFront: { value: front },
      },
      vertexShader: `varying vec2 vUv; varying vec3 vWorld; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position,1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `varying vec2 vUv; varying vec3 vWorld; uniform vec3 uColor; uniform float uStrength; uniform float uFront;
        void main(){
          // the light stays inside the hall: nothing below the floor or past the open end
          if (vWorld.y < 0.0 || vWorld.z > uFront) discard;
          // clamp before every pow: a negative base gives NaN on real GPUs, and bloom smears NaN over the screen
          vec2 uv = clamp(vUv, 0.0, 1.0);
          float along = pow(max(1.0 - uv.y, 0.0), 1.5) * smoothstep(0.0, 0.05, uv.y);
          float across = pow(max(sin(3.14159 * uv.x), 0.0), 0.7);
          gl_FragColor = vec4(max(uColor * uStrength * along * across, vec3(0.0)), 1.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.beamMats.push(mat);
    return mat;
  }

  /* ---------------------------------------------------------------- */
  /* Furniture                                                          */
  /* ---------------------------------------------------------------- */

  /** A computer monitor on a stand, its screen glowing. */
  private monitor(parent: THREE.Object3D, x: number, z: number, rotY: number) {
    const g = new THREE.Group();
    const black = new THREE.MeshStandardMaterial({ color: "#1a1a1c", roughness: 0.4, metalness: 0.3 });
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.015, 0.16), black);
    foot.position.y = 0.008;
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.2, 0.03), black);
    neck.position.set(0, 0.11, -0.04);
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.36, 0.035), black);
    body.position.set(0, 0.36, -0.03);
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.54, 0.32),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0.45, 0.6, 0.8) }),
    );
    screen.position.set(0, 0.36, -0.011);
    g.add(foot, neck, body, screen);
    g.position.set(x, TABLE_H + 0.04, z);
    g.rotation.y = rotY;
    parent.add(g);
  }

  /** An open laptop. */
  private laptop(parent: THREE.Object3D, x: number, z: number, rotY: number) {
    const g = new THREE.Group();
    const shell = new THREE.MeshStandardMaterial({ color: "#b9bcc2", roughness: 0.35, metalness: 0.6 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.016, 0.24), shell);
    base.position.y = 0.008;
    const lid = new THREE.Group();
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.23, 0.01), shell);
    back.position.y = 0.115;
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.31, 0.2),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 0.62, 0.8) }),
    );
    screen.position.set(0, 0.118, 0.006);
    lid.add(back, screen);
    lid.position.set(0, 0.016, -0.12);
    lid.rotation.x = -0.32;
    g.add(base, lid);
    g.position.set(x, TABLE_H + 0.04, z);
    g.rotation.y = rotY;
    parent.add(g);
  }

  private makeReadingArea(kind: Area) {
    if (kind === "study" || kind === "writing") return this.makeTable(kind === "study" ? 0 : 1);
    const { root, lampX, lampZ, height, z } = readingArea(kind, this.woodMaterial("#f4bc85", [1, 1], 0.34));
    const round = kind === "round";
    this.lightPool(lampX, round ? height : 0.016, lampZ, round ? 1.65 : 2.6, round ? 1.65 : 2.55, 0.36, root);
    if (!round) this.lightPool(0, height, z, 0.94, 0.94, 0.16, root);
    if (round) this.smallBooks(root, -0.47, height, -0.15, 3, 83);
    else {
      const fern = this.makePlant();
      fern.scale.setScalar(kind === "pair" ? 0.66 : 0.84);
      fern.position.set(kind === "sofa" ? 1.75 : -1.7, 0, -0.98);
      root.add(fern);
    }
    const candles = this.makeCandles([0]);
    candles.position.set(round ? 0.48 : 0, height - TABLE_H - 0.04, round ? -0.15 : z - 0.23);
    root.add(candles);
    return root;
  }

  /** Shared oak tables alternate between a computer station and a quiet writing table. */
  private makeTable(variant: number) {
    const g = new THREE.Group();
    const topMat = this.woodMaterial(variant ? "#f5c99b" : "#df9e65", [2, 0.6], 0.3);
    if (variant) g.add(carpet(4.85, 3.15, "#284d47"));
    const legMat = this.woodMaterial("#7a4526", [1, 1], 0.5);
    const seatMat = this.paint(variant ? "#a33d32" : "#28725c", 0.84);
    const top = new THREE.Mesh(new THREE.BoxGeometry(TABLE_W, 0.08, TABLE_D), topMat);
    top.position.y = TABLE_H;
    g.add(top);
    const frameParts: THREE.BufferGeometry[] = [];
    const apron = new THREE.BoxGeometry(TABLE_W - 0.2, 0.14, TABLE_D - 0.2);
    apron.translate(0, TABLE_H - 0.1, 0);
    frameParts.push(apron);
    for (const lx of [-1, 1]) {
      for (const lz of [-1, 1]) {
        const leg = new THREE.BoxGeometry(0.1, TABLE_H, 0.1);
        leg.translate(lx * (TABLE_W / 2 - 0.15), TABLE_H / 2, lz * (TABLE_D / 2 - 0.15));
        frameParts.push(leg);
      }
    }
    // a low reading rail down the middle, as on old library tables
    const rail = new THREE.BoxGeometry(TABLE_W - 0.4, 0.12, 0.08);
    rail.translate(0, TABLE_H + 0.1, 0);
    frameParts.push(rail);
    // six chairs, merged into one frame and one set of seats
    const chairParts: THREE.BufferGeometry[] = [];
    const seatParts: THREE.BufferGeometry[] = [];
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    let ci = 0;
    const seats: [number, number][] = [];
    for (const side of [-1, 1]) {
      for (let k = -1; k <= 1; k++) {
        const x = k * 1.45;
        seats.push([x, side]);
        // a chair or two pushed back, as if someone just got up
        const out = rand(ci + variant * 17) > 0.7 ? 0.25 : 0;
        q.setFromAxisAngle(up, (side === 1 ? 0 : Math.PI) + (rand(ci + 5) - 0.5) * 0.25);
        m4.compose(new THREE.Vector3(x + (rand(ci) - 0.5) * 0.14, 0, side * (TABLE_D / 2 + 0.25 + out)), q, new THREE.Vector3(1, 1, 1));
        const backrest = new THREE.BoxGeometry(0.44, 0.42, 0.05);
        backrest.translate(0, 0.76, 0.2);
        backrest.applyMatrix4(m4);
        chairParts.push(backrest);
        for (const [lx, lz] of [
          [-0.19, -0.18],
          [0.19, -0.18],
          [-0.19, 0.18],
          [0.19, 0.18],
        ]) {
          const leg = new THREE.BoxGeometry(0.045, 0.46, 0.045);
          leg.translate(lx, 0.23, lz);
          leg.applyMatrix4(m4);
          chairParts.push(leg);
        }
        for (const lx of [-0.19, 0.19]) {
          const post = new THREE.BoxGeometry(0.045, 0.5, 0.045);
          post.translate(lx, 0.72, 0.2);
          post.applyMatrix4(m4);
          chairParts.push(post);
        }
        const seat = new THREE.BoxGeometry(0.46, 0.105, 0.44);
        seat.translate(0, 0.48, 0);
        seat.applyMatrix4(m4);
        seatParts.push(seat);
        ci++;
      }
    }
    g.add(new THREE.Mesh(mergeGeometries(frameParts)!, legMat));
    g.add(new THREE.Mesh(mergeGeometries(chairParts)!, legMat));
    g.add(new THREE.Mesh(mergeGeometries(seatParts)!, seatMat));
    for (const lx of [-0.72, 0.72]) {
      this.buildLamp(lx, TABLE_H + 0.16, 0, 0.9, g);
      this.lightPool(lx, TABLE_H + 0.04, 0, 1.6, 1.2, 0.22, g);
    }
    const candles = this.makeCandles();
    candles.position.y = 0.12;
    g.add(candles);
    // computers, laptops, books and papers at some of the places
    const kit = variant === 0 ? ["monitor", "books", "", "laptop", "", "books"] : ["books", "", "paper", "paper", "books", ""];
    const mats: THREE.BufferGeometry[] = [];
    seats.forEach(([x, side], i) => {
      const z = side * (TABLE_D / 2 - 0.32);
      const face = side === 1 ? 0 : Math.PI;
      const pad = new THREE.BoxGeometry(0.94, 0.008, 0.5);
      mats.push(pad.translate(x, TABLE_H + 0.044, z));
      if (kit[i] === "monitor") this.monitor(g, x, z - side * 0.08, face);
      else if (kit[i] === "laptop") this.laptop(g, x, z, face);
      else if (kit[i] === "books") this.smallBooks(g, x, TABLE_H + 0.048, z, 3, i * 13 + variant);
      if (kit[i] === "paper" || (kit[i] && rand(i + 77) > 0.4)) {
        const paper = new THREE.Mesh(
          new THREE.PlaneGeometry(0.21, 0.3),
          new THREE.MeshStandardMaterial({ color: "#f3ead6", roughness: 0.9 }),
        );
        paper.rotation.set(-Math.PI / 2, 0, (rand(i) - 0.5) * 0.6);
        paper.position.set(x + (kit[i] === "paper" ? 0 : 0.34), TABLE_H + 0.052, z + side * 0.05);
        g.add(paper);
      }
    });
    g.add(new THREE.Mesh(mergeGeometries(mats)!, this.paint(variant ? "#1d5445" : "#672f27", 0.59)));
    return g;
  }

  /* ---------------------------------------------------------------- */
  /* Gifts bought with XP                                               */
  /* ---------------------------------------------------------------- */

  /** Shows or hides the gifts the reader owns: the cat, the candles, gold spines and the night sky. */
  setGifts(next: RoomGifts) {
    const goldChanged = next.gold !== this.gifts.gold;
    this.gifts = { ...next };
    for (const obj of this.pieces.values()) this.dressGifts(obj);
    setGildedSpines(next.gold);
    if (goldChanged) {
      for (const rec of this.cases) {
        if (!rec?.view) continue;
        if (this.openBookMesh && rec.books.includes(this.openBookMesh)) rec.signature = "";
        else this.fillBooks(rec, rec.view);
      }
    }
    this.applyDaylight();
    this.shadowsDirty = true;
  }

  /**
   * Lights the room for the time of day on the reader's clock (or for night
   * all day, with the "Winter night" gift on). Runs again every minute.
   */
  private applyDaylight() {
    const d = this.gifts.night ? NIGHT_LIGHT : daylightAt(localHours());
    this.daylight = d;
    this.daylightMinute = Math.floor(Date.now() / 60000);
    if (this.fills) {
      this.fills.ambient.intensity = d.ambientI;
      this.fills.hemi.intensity = d.hemiI;
      this.fills.hemi.color.copy(d.hemi);
      this.fills.fill.intensity = d.fillI;
    }
    if (this.key) {
      this.key.color.copy(d.key);
      this.key.intensity = d.keyI;
    }
    for (const [key, obj] of this.pieces) {
      const l = obj as THREE.PointLight;
      if (!l.isPointLight || l.userData.day === undefined) continue;
      l.userData.base = (l.userData.day as number) * d.lamps;
      const p = this.placed.get(key);
      if (p) this.put(l, p);
    }
    for (const m of this.beamMats) (m.uniforms.uColor.value as THREE.Color).copy(d.beamColor);
    this.renderer.toneMappingExposure = d.exposure;
    for (const obj of this.pieces.values()) this.tintWindows(obj);
    this.shadowsDirty = true;
  }

  private tintWindows(obj: THREE.Object3D) {
    const d = this.daylight;
    if (!d) return;
    obj.traverse((o) => {
      if (o.userData.sky) ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).color.copy(d.sky);
      if (o.userData.glass) ((o as THREE.Mesh).material as THREE.MeshBasicMaterial).color.copy(d.glass);
    });
  }

  private dressGifts(obj: THREE.Object3D) {
    obj.traverse((o) => {
      const gift = o.userData.gift as keyof RoomGifts | undefined;
      if (gift) o.visible = this.gifts[gift];
    });
    this.tintWindows(obj);
  }

  /** The candlelight gift uses one holder on small tables and three on long rails. */
  private makeCandles(positions = [-1.6, 0, 1.6]) {
    const g = new THREE.Group();
    g.userData.gift = "candles";
    g.visible = false;
    const wax = new THREE.MeshStandardMaterial({ color: "#f4ead4", roughness: 0.55 });
    const brass = new THREE.MeshStandardMaterial({ color: "#b8893a", roughness: 0.3, metalness: 0.8 });
    const flame = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 2.0, 0.7) });
    positions.forEach((x, i) => {
      const h = 0.16 + (i % 2) * 0.06;
      const holder = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.02, 20), brass);
      holder.position.set(x, TABLE_H + 0.05, 0);
      const candle = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, h, 14), wax);
      candle.position.set(x, TABLE_H + 0.06 + h / 2, 0);
      const f = new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 8), flame);
      f.scale.set(1, 2.1, 1);
      f.position.set(x, TABLE_H + 0.06 + h + 0.035, 0);
      f.userData.noShadow = true;
      g.add(holder, candle, f);
    });
    return g;
  }

  /**
   * The library card reader: a walnut base, a brass frame and a dark glass
   * pad (a model made with Higgsfield from the scan film). A simple stand-in
   * shows until the model has loaded, or if it cannot be loaded.
   */
  private makeCardReader() {
    const g = new THREE.Group();
    g.name = "card-reader";
    const stand = new THREE.Group();
    const walnut = new THREE.MeshStandardMaterial({ color: "#5a3420", roughness: 0.55 });
    const brass = new THREE.MeshStandardMaterial({ color: "#c79a4a", metalness: 0.9, roughness: 0.3 });
    const glass = new THREE.MeshStandardMaterial({ color: "#0b0a09", metalness: 0.4, roughness: 0.12 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(READER_W, READER_H * 0.55, READER_D), walnut);
    base.position.y = READER_H * 0.275;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(READER_W * 0.94, READER_H * 0.45, READER_D * 0.92), brass);
    frame.position.y = READER_H * 0.775;
    const pad = new THREE.Mesh(new THREE.BoxGeometry(READER_W * 0.8, 0.004, READER_D * 0.74), glass);
    pad.position.y = READER_H + 0.001;
    stand.add(base, frame, pad);
    g.add(stand);

    // an invisible box to click on, the size of the whole device
    const hit = new THREE.Mesh(
      // generous, so the small device is easy to hit from across the room
      new THREE.BoxGeometry(READER_W * 2, READER_H * 4, READER_D * 2),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hit.position.y = READER_H;
    g.add(hit);

    // the glow over the glass, the scanning line and the indicator lamp
    // a soft-edged pool of light, not a slab
    const soft = document.createElement("canvas");
    soft.width = soft.height = 128;
    const sx = soft.getContext("2d")!;
    const rg = sx.createRadialGradient(64, 64, 8, 64, 64, 64);
    rg.addColorStop(0, "rgba(255,255,255,1)");
    rg.addColorStop(0.55, "rgba(255,255,255,0.45)");
    rg.addColorStop(1, "rgba(255,255,255,0)");
    sx.fillStyle = rg;
    sx.fillRect(0, 0, 128, 128);
    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(READER_W * 0.85, READER_D * 0.75),
      new THREE.MeshBasicMaterial({
        color: AMBER,
        map: new THREE.CanvasTexture(soft),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = READER_H + 0.006;
    const sweep = new THREE.Mesh(
      new THREE.PlaneGeometry(READER_W * 0.7, 0.012),
      new THREE.MeshBasicMaterial({ color: "#fff3d6", transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    sweep.rotation.x = -Math.PI / 2;
    sweep.position.y = READER_H + 0.008;
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.009, 16, 12), new THREE.MeshBasicMaterial({ color: AMBER }));
    lamp.position.set(0, READER_H * 0.62, READER_D / 2 + 0.004);
    const light = new THREE.PointLight(AMBER, 0, 0.9, 2);
    light.position.set(0, READER_H + 0.08, 0.02);
    g.add(glow, sweep, lamp, light);
    this.reader = { group: g, hit, glow, sweep, lamp, light, pending: true, flash: null };

    new GLTFLoader()
      .loadAsync(`${this.assetBase}/card-reader.glb`)
      .then((gltf) => {
        if (this.disposed) return;
        const model = gltf.scene;
        // fit the model to the device's footprint, standing on the desk
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const k = READER_W / Math.max(size.x, 0.0001);
        model.scale.setScalar(k);
        box.setFromObject(model);
        const c = box.getCenter(new THREE.Vector3());
        model.position.set(-c.x, -box.min.y, -c.z);
        model.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh) {
            m.castShadow = m.receiveShadow = true;
            const mat = m.material as THREE.MeshStandardMaterial;
            if (mat.map) mat.map.colorSpace = THREE.SRGBColorSpace;
          }
        });
        const top = box.max.y - box.min.y;
        // put the glow, the scanning line and the lamp on the model's own glass and front
        glow.position.y = top + 0.003;
        sweep.position.y = top + 0.005;
        lamp.position.y = top * 0.45;
        g.remove(stand);
        g.add(model);
        this.shadowsDirty = true;
      })
      .catch(() => {
        /* the stand-in stays */
      });
    return g;
  }

  /** Whether the reader still has to check in today: the device glows amber until they do. */
  setReaderPending(pending: boolean) {
    if (!this.reader) return;
    this.reader.pending = pending;
    this.reader.lamp.material.color.copy(pending ? AMBER : GREEN);
    this.reader.light.color.copy(pending ? AMBER : GREEN);
    this.reader.glow.material.color.copy(pending ? AMBER : GREEN);
  }

  /** A library card with the reader's name and number, as a texture. */
  private cardTexture(face: CardFace) {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 322;
    const x = c.getContext("2d")!;
    const grad = x.createLinearGradient(0, 0, 512, 322);
    grad.addColorStop(0, "#1f5a3c");
    grad.addColorStop(1, "#123726");
    x.fillStyle = grad;
    x.fillRect(0, 0, 512, 322);
    x.strokeStyle = "#d6b36a";
    x.lineWidth = 6;
    x.strokeRect(12, 12, 488, 298);
    // an open book
    x.strokeStyle = "#e7c982";
    x.lineWidth = 5;
    x.beginPath();
    x.moveTo(256, 70);
    x.quadraticCurveTo(220, 52, 178, 60);
    x.lineTo(178, 128);
    x.quadraticCurveTo(220, 120, 256, 138);
    x.quadraticCurveTo(292, 120, 334, 128);
    x.lineTo(334, 60);
    x.quadraticCurveTo(292, 52, 256, 70);
    x.lineTo(256, 138);
    x.stroke();
    x.fillStyle = "#f3e6c4";
    x.textAlign = "left";
    x.font = "600 30px Georgia, serif";
    x.fillText(face.name.slice(0, 24), 40, 200);
    x.font = "500 22px ui-monospace, Menlo, monospace";
    x.fillStyle = "#d6b36a";
    x.fillText(face.cardNo, 40, 234);
    // barcode
    let bx = 40;
    let seed = [...face.cardNo].reduce((a, ch) => a + ch.charCodeAt(0), 7);
    x.fillStyle = "#e7c982";
    while (bx < 470) {
      seed = (seed * 9301 + 49297) % 233280;
      const w = 2 + Math.floor((seed / 233280) * 5);
      x.fillRect(bx, 254, w, 40);
      bx += w + 3;
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  /**
   * Checks the reader in at the desk: the camera sits down at the reading
   * desk, the card glides onto the reader's glass, a line of light reads it,
   * and the lamp turns green (or red if the check-in failed). Then back to
   * the hall. `result` is the check-in itself, running meanwhile.
   */
  async scanCard(face: CardFace, result: Promise<ScanOutcome>, onRead?: (o: ScanOutcome) => void) {
    const r = this.reader;
    if (!r || this.mode !== "hall") return;
    this.mode = "busy";
    this.readerHovered = false;
    this.cb.onHover(null);
    this.setHoveredCase(null);
    this.setHoveredBook(null);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const sp = reduced ? 0.35 : 1;

    r.group.updateWorldMatrix(true, false);
    const at = r.group.getWorldPosition(new THREE.Vector3());
    const top = r.glow.position.y * r.group.getWorldScale(new THREE.Vector3()).y;
    const camGo = this.moveCamera(at.clone().add(new THREE.Vector3(-0.12, 0.62, 0.78)), at.clone().add(new THREE.Vector3(0, 0.03, 0)), 42, 1700 * sp);

    // the card: a thin slab with the reader's face on top
    const faceMat = new THREE.MeshStandardMaterial({ map: this.cardTexture(face), roughness: 0.35, metalness: 0.1 });
    const edge = new THREE.MeshStandardMaterial({ color: "#123726", roughness: 0.5 });
    const card = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.003, 0.126), [edge, edge, faceMat, edge, edge, edge]);
    card.castShadow = true;
    const qDesk = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, r.group.rotation.y, 0));
    const qTilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.9, -0.5, 0.25));
    const start = at.clone().add(new THREE.Vector3(0.3, 0.42, 0.42));
    const hover = at.clone().add(new THREE.Vector3(0, top + 0.09, 0));
    const rest = at.clone().add(new THREE.Vector3(0, top + 0.012, 0));
    card.position.copy(start);
    card.quaternion.copy(qTilt);
    card.scale.setScalar(0.001);
    this.scene.add(card);

    await new Promise((res) => setTimeout(res, 700 * sp));
    await this.tween(900 * sp, (k) => {
      card.scale.setScalar(Math.max(0.001, Math.min(1, k * 2)));
      const mid = start.clone().lerp(hover, 0.5).setY(Math.max(start.y, hover.y) + 0.12);
      const a = start.clone().lerp(mid, k);
      const b = mid.clone().lerp(hover, k);
      card.position.copy(a.lerp(b, k));
      card.quaternion.slerpQuaternions(qTilt, qDesk, k);
    });
    await camGo;
    await this.tween(380 * sp, (k) => card.position.lerpVectors(hover, rest, k));

    // read it: a line of light passes over the glass until the check-in answers
    r.flash = new THREE.Color("#ffe1a8");
    r.glow.material.color.copy(r.flash);
    let reading = true;
    const sweepOnce = () =>
      this.tween(650 * sp, (k) => {
        r.sweep.position.z = (k - 0.5) * READER_D * 0.6;
        r.sweep.material.opacity = Math.sin(k * Math.PI) * 0.55;
        r.glow.material.opacity = 0.1 + Math.sin(k * Math.PI) * 0.08;
      });
    const sweeping = (async () => {
      do await sweepOnce();
      while (reading);
    })();
    const outcome = await Promise.all([result.catch(() => "error" as ScanOutcome), new Promise((res) => setTimeout(res, 1400 * sp))]).then(([o]) => o);
    reading = false;
    await sweeping;

    onRead?.(outcome);
    const done = outcome === "error" ? RED : GREEN;
    r.flash = done.clone();
    r.glow.material.color.copy(done);
    r.lamp.material.color.copy(done);
    r.light.color.copy(done);
    await this.tween(420 * sp, (k) => {
      r.glow.material.opacity = 0.28 * Math.sin(k * Math.PI * 0.5);
      r.light.intensity = 0.55 * k;
      card.position.y = rest.y + 0.03 * k;
    });
    await new Promise((res) => setTimeout(res, 900 * sp));

    // the card lifts away, the glass goes quiet
    const lifted = card.position.clone();
    const away = lifted.clone().add(new THREE.Vector3(0.25, 0.45, 0.35));
    await this.tween(700 * sp, (k) => {
      card.position.lerpVectors(lifted, away, k);
      card.quaternion.slerpQuaternions(qDesk, qTilt, k);
      card.scale.setScalar(Math.max(0.001, 1 - k));
      r.glow.material.opacity = 0.28 * (1 - k);
      r.light.intensity = 0.55 * (1 - k);
    });
    this.scene.remove(card);
    card.geometry.dispose();
    faceMat.map?.dispose();
    faceMat.dispose();
    edge.dispose();
    r.flash = null;
    if (outcome === "error") this.setReaderPending(r.pending);
    else this.setReaderPending(false);
    await this.focusHall();
  }

  /** A ginger cat asleep on the corner of the desk (the "library cat" gift). */
  private makeCat() {
    const g = new THREE.Group();
    g.userData.gift = "cat";
    g.visible = false;
    const fur = new THREE.MeshStandardMaterial({ color: "#c7772f", roughness: 0.95 });
    const pale = new THREE.MeshStandardMaterial({ color: "#f1dcc0", roughness: 0.95 });
    const dark = new THREE.MeshStandardMaterial({ color: "#2a1a10", roughness: 0.6 });
    const body = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), fur);
    body.scale.set(0.2, 0.11, 0.15);
    body.position.y = 0.1;
    const chest = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 12), pale);
    chest.scale.set(0.09, 0.075, 0.1);
    chest.position.set(0.12, 0.08, 0.06);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.085, 20, 14), fur);
    head.scale.set(1, 0.85, 1);
    head.position.set(0.15, 0.12, 0.1);
    const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.04, 14, 10), pale);
    muzzle.position.set(0.2, 0.1, 0.16);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.009, 8, 6), dark);
    nose.position.set(0.215, 0.115, 0.195);
    g.add(body, chest, head, muzzle, nose);
    for (const s of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.06, 4), fur);
      ear.position.set(0.15 + s * 0.045, 0.2, 0.085);
      ear.rotation.z = -s * 0.35;
      g.add(ear);
      // closed eyes, two small dark arcs
      const eye = new THREE.Mesh(new THREE.TorusGeometry(0.012, 0.0035, 4, 10, Math.PI), dark);
      eye.position.set(0.15 + s * 0.032, 0.13, 0.177);
      eye.rotation.z = Math.PI;
      g.add(eye);
    }
    // stripes across the back
    for (let i = 0; i < 4; i++) {
      const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.135 - i * 0.004, 0.008, 4, 18, Math.PI * 0.8), new THREE.MeshStandardMaterial({ color: "#8f4d1c", roughness: 0.95 }));
      stripe.rotation.set(0, Math.PI / 2, Math.PI * 0.1);
      stripe.scale.set(1, 0.8, 1.1);
      stripe.position.set(-0.1 + i * 0.05, 0.1, 0);
      g.add(stripe);
    }
    // the tail curled round to the front
    const tail = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.025, 8, 24, Math.PI * 1.1), fur);
    tail.rotation.x = Math.PI / 2;
    tail.rotation.z = Math.PI * 0.05;
    tail.position.set(0, 0.03, 0.02);
    g.add(tail);
    g.position.set(-1.0, DESK_H + 0.045, 0.38);
    g.rotation.y = 0.5;
    return g;
  }

  private buildLamp(x: number, y: number, z: number, scale = 1, parent: THREE.Object3D = this.scene) {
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
    parent.add(g);
    return g;
  }

  private lightPool(x: number, y: number, z: number, w: number, d: number, strength = 0.5, parent: THREE.Object3D = this.scene) {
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
    parent.add(m);
  }

  /** The reading desk where opened books are laid. */
  private makeDesk() {
    const g = new THREE.Group();
    g.add(carpet(4.15, 3.14, "#812e34"));
    const topMat = this.woodMaterial("#d0a27a", [1.2, 0.6], 0.28);
    const legMat = this.woodMaterial("#5e3c25", [1, 1], 0.5);
    const top = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.09, 1.5), topMat);
    top.position.set(0, DESK_H, 0);
    g.add(top);
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.6, 1.3), legMat);
    body.position.set(0, DESK_H - 0.36, 0);
    g.add(body);
    // Warm brass edging around the writing surface and the recessed drawer fronts.
    const trim: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) {
      trim.push(new THREE.BoxGeometry(1.95, 0.008, 0.018).translate(0, DESK_H + 0.048, side * 0.51));
      trim.push(new THREE.BoxGeometry(0.018, 0.008, 1.02).translate(side * 0.966, DESK_H + 0.048, 0));
      for (const y of [0.23, 0.52]) {
        const drawer = new THREE.Mesh(new THREE.BoxGeometry(0.63, 0.25, 0.052), topMat);
        drawer.position.set(side * 0.93, y, 0.66);
        g.add(drawer);
        trim.push(new THREE.BoxGeometry(0.175, 0.036, 0.04).translate(side * 0.93, y, 0.7));
      }
    }
    g.add(new THREE.Mesh(mergeGeometries(trim)!, this.paint("#dfae61", 0.36)));
    // leather writing inlay
    const inlay = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 1.0),
      new THREE.MeshStandardMaterial({ color: "#123d27", roughness: 0.6, map: this.leatherTex }),
    );
    inlay.rotation.x = -Math.PI / 2;
    inlay.position.set(0, DESK_H + 0.047, 0);
    g.add(inlay);

    this.buildLamp(-1.05, DESK_H + 0.045, -0.45, 1.25, g);
    this.lightPool(-0.4, DESK_H + 0.05, -0.1, 2.2, 1.4, 0.21, g);
    const deskLight = new THREE.PointLight("#ffd79a", 2.2, 4, 1.6);
    deskLight.position.set(0 - 0.6, DESK_H + 0.9, 0 - 0.1);
    g.add(deskLight);

    // tea cup on a saucer
    const china = new THREE.MeshStandardMaterial({ color: "#f4efe6", roughness: 0.25 });
    const saucer = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.08, 0.015, 32), china);
    saucer.position.set(0 + 1.0, DESK_H + 0.055, 0 + 0.15);
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.045, 0.08, 32, 1, true), china);
    cup.position.set(0 + 1.0, DESK_H + 0.1, 0 + 0.15);
    const tea = new THREE.Mesh(
      new THREE.CircleGeometry(0.056, 24),
      new THREE.MeshStandardMaterial({ color: "#5a2d0c", roughness: 0.1 }),
    );
    tea.rotation.x = -Math.PI / 2;
    tea.position.set(0 + 1.0, DESK_H + 0.125, 0 + 0.15);
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.025, 0.007, 8, 16), china);
    handle.position.set(0 + 1.07, DESK_H + 0.1, 0 + 0.15);
    g.add(saucer, cup, tea, handle);

    // a small stack of closed books
    const colors = ["#5a1a1a", "#1d3a5a", "#2c4a2a"];
    colors.forEach((c, i) => {
      const b = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.07, 0.3),
        new THREE.MeshStandardMaterial({ map: coverTexture(c), roughness: 0.6 }),
      );
      b.position.set(0 + 1.0, DESK_H + 0.08 + i * 0.07, 0 - 0.4);
      b.rotation.y = (i - 1) * 0.15;
      g.add(b);
    });
    // inkwell and quill
    const ink = new THREE.Mesh(
      new THREE.CylinderGeometry(0.04, 0.05, 0.07, 16),
      new THREE.MeshStandardMaterial({ color: "#101418", roughness: 0.1, metalness: 0.3 }),
    );
    ink.position.set(0 + 0.65, DESK_H + 0.08, 0 - 0.5);
    const quill = new THREE.Mesh(
      new THREE.ConeGeometry(0.025, 0.42, 6),
      new THREE.MeshStandardMaterial({ color: "#eee6d6", roughness: 0.8 }),
    );
    quill.position.set(0 + 0.62, DESK_H + 0.27, 0 - 0.56);
    quill.rotation.z = 0.5;
    g.add(ink, quill);

    g.add(this.makeCat());

    // the library card reader, front right, where a reader sits down to check in
    const reader = this.makeCardReader();
    reader.position.set(0.78, DESK_H + 0.045, 0.42);
    reader.rotation.y = -0.18;
    g.add(reader);

    g.add(deskChair(legMat));
    return g;
  }

  private makeTree() {
    const root = new THREE.Group();
    const base = new THREE.Vector3();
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
    tree.scale.setScalar(0.74);
    root.add(tree);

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
      root.add(box, r1, r2);
    }

    const tl = new THREE.PointLight("#ffb661", 3.5, 6, 1.6);
    tl.position.set(base.x - 0.6, 2.2, base.z + 1.6);
    root.add(tl);
    return root;
  }

  /** A short stack of closed books lying flat. */
  private smallBooks(parent: THREE.Object3D, x: number, y: number, z: number, count: number, seed: number) {
    const cols = ["#5a1a1a", "#1d3a5a", "#2c4a2a", "#7a5a1a", "#4a2a5a", "#8a2f24"];
    for (let i = 0; i < count; i++) {
      const w = 0.34 + rand(seed + i) * 0.12;
      const b = new THREE.Mesh(
        new THREE.BoxGeometry(w, 0.07, w * 0.72),
        new THREE.MeshStandardMaterial({ map: coverTexture(cols[Math.floor(rand(seed + i * 3) * cols.length)]), roughness: 0.6 }),
      );
      b.position.set(x, y + 0.035 + i * 0.07, z);
      b.rotation.y = (rand(seed + i * 7) - 0.5) * 0.7;
      parent.add(b);
    }
  }

  private makeGlobe() {
    const wood = this.woodMaterial("#8a5530", [1, 1], 0.5);
    const brass = new THREE.MeshStandardMaterial({ color: "#c9a05a", metalness: 0.8, roughness: 0.3 });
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
    return globe;
  }

  private makePlant() {
    const g = new THREE.Group();
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.22, 0.5, 16), this.paint("#a6483a", 0.7));
    pot.position.y = 0.25;
    g.add(pot);
    const leafMat = this.paint("#3f8a5a", 0.7);
    for (let i = 0; i < 9; i++) {
      const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.07, 1.1 + rand(i) * 0.5, 4), leafMat);
      const a = (i / 9) * Math.PI * 2;
      leaf.position.set(Math.cos(a) * 0.12, 0.95, Math.sin(a) * 0.12);
      leaf.rotation.set(Math.sin(a) * 0.45, 0, -Math.cos(a) * 0.45);
      g.add(leaf);
    }
    return g;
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
    // dust motes drifting through the lamp light; spread over a unit box the room stretches
    const d = 380;
    const dpos = new Float32Array(d * 3);
    for (let i = 0; i < d; i++) {
      dpos[i * 3] = Math.random();
      dpos[i * 3 + 1] = Math.random();
      dpos[i * 3 + 2] = Math.random();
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
    this.dust.frustumCulled = false;
    this.scene.add(this.dust);
  }

  /* ---------------------------------------------------------------- */
  /* Bookcases                                                         */
  /* ---------------------------------------------------------------- */

  private caseTransform(index: number) {
    const { side, k } = sideOf(index);
    if (side === "wing") {
      return { x: wingX(caseSlot(k, WING_RUN) + 1), z: ZB + CASE_D / 2 + 0.02, rotY: 0, normal: new THREE.Vector3(0, 0, 1) };
    }
    return {
      x: HW - CASE_D / 2 - 0.02,
      z: bayZ(caseSlot(k, RIGHT_RUN)),
      rotY: -Math.PI / 2,
      normal: new THREE.Vector3(-1, 0, 0),
    };
  }

  private buildCase(view: ShelfView, index: number): CaseRecord {
    const { x, z, rotY, normal } = this.caseTransform(index);
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    group.rotation.y = rotY;
    // the wing's bookcases are a set of their own: green lacquer picked out in gilt, with fluted pilasters
    const wing = sideOf(index).side === "wing";
    const wood = wing ? this.paint("#2d4a36", 0.45) : this.paint(PAINT.case, 0.7);
    const woodDark = wing ? this.paint("#15241a", 0.7) : this.paint(PAINT.caseDark, 0.8);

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
    if (wing) this.dressWingCase(group);

    // decorative books on the rows nobody writes in
    const deco = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ roughness: 0.7 }),
      (BOOKS_PER_ROW + 4) * DECO_ROWS.length,
    );
    let di = 0;
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const decoColors = ["#5a2a17", "#7a3b1e", "#3d1f12", "#8c4a26", "#6b1f1a", "#2a3346", "#4a3a22", "#9a6a35", "#2f4a33", "#a0522d"];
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
    // the plaque hangs on the gallery rail above the bay, where it can be read from across the hall
    const plaqueZ = GAL_D + 0.02 - (CASE_D / 2 + 0.02);
    const plaqueY = GAL_Y + GAL_FLOOR + RAIL_H / 2 + 0.02;
    sign.position.set(0, plaqueY, plaqueZ + 0.035);
    const signBack = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.7, 0.05), woodDark);
    signBack.position.set(0, plaqueY, plaqueZ);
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
      new THREE.BoxGeometry(CASE_W, GAL_Y + GAL_FLOOR + RAIL_H, plaqueZ + CASE_D / 2 + 0.06),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hit.position.set(0, (GAL_Y + GAL_FLOOR + RAIL_H) / 2, (plaqueZ + 0.06 - CASE_D / 2) / 2);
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

  /** Gilt beading on the shelves, cornice and plinth, and a fluted pilaster with gilt capital and base at each side. */
  private dressWingCase(group: THREE.Group) {
    this.giltMat ??= new THREE.MeshStandardMaterial({ color: "#d4aa52", roughness: 0.32, metalness: 0.6 });
    const gilt = this.giltMat;
    const lacquer = this.paint("#2d4a36", 0.45);
    const front = CASE_D / 2;
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      group.add(m);
    };
    for (let r = 1; r < CASE_ROWS; r++) add(new THREE.BoxGeometry(CASE_W - 0.14, 0.022, 0.012), gilt, 0, ROW_BASE + r * ROW_H - 0.025, front - 0.01);
    add(new THREE.BoxGeometry(CASE_W + 0.26, 0.035, 0.012), gilt, 0, CASE_H + 0.09, front + 0.11);
    add(new THREE.BoxGeometry(CASE_W + 0.1, 0.03, 0.012), gilt, 0, ROW_BASE - 0.02, front + 0.04);
    const shaftH = CASE_H - ROW_BASE - 0.3;
    for (const sx of [-1, 1]) {
      const x = sx * (CASE_W / 2 - 0.02);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.08, shaftH, 12), lacquer);
      shaft.material = (lacquer as THREE.MeshStandardMaterial).clone();
      (shaft.material as THREE.MeshStandardMaterial).flatShading = true;
      shaft.position.set(x, ROW_BASE + 0.15 + shaftH / 2, front + 0.04);
      group.add(shaft);
      add(new THREE.BoxGeometry(0.22, 0.12, 0.2), gilt, x, ROW_BASE + 0.08, front + 0.04);
      add(new THREE.BoxGeometry(0.22, 0.14, 0.2), gilt, x, CASE_H - 0.06, front + 0.04);
      add(new THREE.SphereGeometry(0.05, 10, 8), gilt, x, CASE_H - 0.16, front + 0.12);
    }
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

  /**
   * Puts the bookcases in the room. When there are more than before, the room
   * grows to fit them; when there are fewer, the removed bookcases sink away and
   * the room shrinks. The promise resolves once the room has finished changing.
   */
  setShelves(views: ShelfView[]): Promise<void> {
    const first = !this.shelvesShown;
    this.shelvesShown = true;
    // bookcases that were removed, or whose bay now holds a different bookcase
    const gone = this.cases.filter((rec, i) => rec && views[i]?.id !== rec.id);
    if (gone.length) {
      // clear hover while every bay still holds its bookcase, then empty the bays
      this.setHoveredCase(null);
      this.setHoveredBook(null);
      this.cb.onHover(null);
      if (this.focusedCase && gone.includes(this.focusedCase)) this.focusedCase = null;
      this.cases = this.cases.map((rec) => (gone.includes(rec) ? (undefined as unknown as CaseRecord) : rec));
    }
    const fresh: CaseRecord[] = [];
    views.forEach((view, index) => {
      const existing = this.cases[index];
      if (!existing) {
        const rec = this.buildCase(view, index);
        this.cases[index] = rec;
        if (!first) fresh.push(rec);
      } else if (existing.signature !== JSON.stringify(view)) {
        this.fillBooks(existing, view);
      }
    });
    this.cases.length = views.length;
    this.shadowsDirty = true;
    const n = Math.max(STARTER_CASES, views.length);
    if (this.layout && this.layout.n === n && !gone.length) return Promise.resolve();
    if (first || !this.layout) {
      gone.forEach((rec) => this.disposeCase(rec));
      this.growing = false;
      return this.applyLayout(computeLayout(n), false);
    }

    for (const rec of fresh) {
      rec.group.scale.setScalar(0.0001);
      rec.group.visible = false;
    }
    const resume = this.mode === "busy" ? "hall" : this.mode;
    this.growing = true;
    this.mode = "busy";
    this.setHoveredCase(null);
    this.setHoveredBook(null);
    this.cb.onHover(null);
    return this.applyLayout(computeLayout(n), true, (k) => {
      // removed bookcases sink into the floor first, while the room closes in
      const ks = Math.max(0.0001, 1 - THREE.MathUtils.clamp(k / 0.4, 0, 1));
      for (const rec of gone) {
        rec.group.visible = ks > 0.001;
        rec.group.scale.set(1, ks * ks, 1);
      }
      const kk = THREE.MathUtils.clamp((k - 0.62) / 0.38, 0, 1);
      const s = Math.max(0.0001, easeOutBack(kk));
      for (const rec of fresh) {
        rec.group.visible = kk > 0;
        rec.group.scale.set(1, s, 1).multiplyScalar(Math.min(1, 0.4 + kk));
      }
    }).then(() => {
      gone.forEach((rec) => this.disposeCase(rec));
      for (const rec of fresh) {
        rec.group.visible = true;
        rec.group.scale.setScalar(1);
      }
      this.growing = false;
      this.mode = resume;
      this.shadowsDirty = true;
    });
  }

  /** Takes a bookcase out of the room and frees what it used on the graphics card. */
  private disposeCase(rec: CaseRecord) {
    this.scene.remove(rec.group);
    rec.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry && !m.geometry.userData.sharedGeo) m.geometry.dispose();
    });
    for (const b of rec.books) (b.material as THREE.Material[]).forEach((m) => m.dispose());
    rec.sign.material.map?.dispose();
    rec.sign.material.dispose();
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
  private hallBounds() {
    const { D, L, WD } = this.dims;
    const ZF = ZB + D;
    const pts: THREE.Vector3[] = [];
    const corner = (x: number, z: number) => {
      for (const y of [-SLAB_D, WALL_H]) pts.push(new THREE.Vector3(x, y, z));
    };
    const xl = -HW - EDGE - 0.3;
    corner(HW + WALL_T, ZB - WALL_T);
    corner(HW + WALL_T, ZF);
    corner(xl, ZF);
    corner(Math.min(xl, -HW - L - WALL_T), ZB - WALL_T);
    if (L > 0.01) corner(-HW - L - WALL_T, ZB + WD + EDGE + 0.3);
    return pts;
  }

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
    const target = new THREE.Vector3(0, 2.2, ZB + this.dims.D / 2);
    const bounds = this.hallBounds();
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
      for (const p of bounds) {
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
    const look = rec.front.clone().setY(3.45);
    const pos = rec.front.clone().addScaledVector(rec.normal, dist).setY(3.1);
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

  private firesidePose() {
    // Look over the railing and widen the lens on narrow screens to frame the armchairs.
    const aspect = this.camera.aspect;
    const pos = new THREE.Vector3(wingX(0), 2.38, ZB + 7.24);
    const look = new THREE.Vector3(wingX(0), 1.5, ZB + 1.2);
    return { pos, look, fov: THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(0.54 / aspect)), 55, 96) };
  }

  async focusHearth() {
    if (!this.hearth?.root.parent || this.mode !== "hall") return;
    this.mode = "busy";
    this.setHoveredCase(null);
    this.cb.onHover(null);
    const { pos, look, fov } = this.firesidePose();
    await this.moveCamera(pos, look, fov, 1650);
    this.mode = "hearth";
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
    const desk = this.placed.get("desk");
    if (!rec || !mesh || !desk) return;
    this.mode = "busy";
    this.setHoveredBook(null);
    this.openBookMesh = mesh;
    this.scene.attach(mesh);
    const p0 = mesh.position.clone();
    const q0 = mesh.quaternion.clone();
    const pulled = p0.clone().addScaledVector(rec.normal, 0.5);
    const deskPos = new THREE.Vector3(desk.x, DESK_H + 0.045 + 0.1, desk.z + 0.05);
    const qFlat = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(0, 0, -1),
        new THREE.Vector3(-1, 0, 0),
      ),
    );
    const cam = this.moveCamera(
      new THREE.Vector3(desk.x, 2.2, desk.z + 1.75),
      new THREE.Vector3(desk.x, DESK_H, desk.z - 0.05),
      50,
      1900,
    );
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
    if (this.mode === "hall" && this.reader) {
      const hitReader = this.raycaster.intersectObject(this.reader.hit, false)[0];
      if (hitReader) return { device: true as const };
    }
    if (this.mode === "hall" || this.mode === "shelf") {
      const hits = this.raycaster.intersectObjects(
        this.cases.map((c) => c.hit),
        false,
      );
      const first = hits[0];
      if (this.mode === "hall" && this.hearth?.root.parent && this.hearth.root.visible) {
        const art = this.raycaster.intersectObjects(this.paintingHits, false)[0];
        if (art && (!first || art.distance < first.distance)) return { painting: art.object.userData.painting as ArtName };
        const fire = this.raycaster.intersectObject(this.hearth.fire, false)[0];
        if (fire && (!first || fire.distance < first.distance)) return { hearth: true as const };
      }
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
        this.az = THREE.MathUtils.clamp(this.down.az - dx * 0.0035, -0.8, 0.8);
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
    this.readerHovered = Boolean(hit && "device" in hit);
    if (hit && "painting" in hit && hit.painting) {
      this.setHoveredCase(null);
      const art = ARTWORKS[hit.painting];
      this.cb.onHover({ label: `${art.title} · ${art.painter} · click to look closer`, x: e.clientX, y: e.clientY });
      this.renderer.domElement.style.cursor = "zoom-in";
    } else if (hit && "hearth" in hit) {
      this.setHoveredCase(null);
      this.cb.onHover({ label: "Sit by the fire", x: e.clientX, y: e.clientY });
      this.renderer.domElement.style.cursor = "pointer";
    } else if (hit && "device" in hit) {
      this.setHoveredBook(null);
      this.setHoveredCase(null);
      this.cb.onHover({
        label: this.reader?.pending ? "Card reader · scan your library card for today" : "Card reader · you've checked in today",
        x: e.clientX,
        y: e.clientY,
      });
      this.renderer.domElement.style.cursor = "pointer";
    } else if (hit?.book) {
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
        label: hit.rec.view.title
          ? `${hit.rec.view.title} · ${named} of ${hit.rec.view.slots.length} books named`
          : "Unnamed bookcase · click to give it a subject",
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
    if (hit && "painting" in hit && hit.painting) {
      this.cb.onHover(null);
      this.cb.onPaintingClick(hit.painting);
    } else if (hit && "hearth" in hit) {
      this.cb.onHearthClick();
    } else if (hit && "device" in hit) {
      this.readerHovered = false;
      this.cb.onHover(null);
      this.cb.onReaderClick();
    } else if (hit?.book) {
      const data = hit.book.userData as BookData;
      this.cb.onBookClick(data.shelfId, data.slot);
    } else if (hit?.rec) {
      this.setHoveredCase(null);
      this.cb.onShelfClick(hit.rec.id);
    }
  };

  private onPointerLeave = () => {
    this.readerHovered = false;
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
    } else if (this.mode === "hearth") {
      this.camera.fov = this.firesidePose().fov;
      this.camera.updateProjectionMatrix();
    } else if (this.mode === "shelf" && this.focusedCase) {
      const { pos, look } = this.shelfCameraFor(this.focusedCase);
      this.camPos.copy(pos);
      this.camLook.copy(look);
    }
  };

  private applyCamera() {
    this.camera.position.copy(this.camPos);
    if ((this.mode === "hall" || this.growing) && !this.down?.moved) {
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
    // while a book is open the room is only a dim backdrop: redraw it a few times a second
    if (this.mode === "reading" && !this.tweens.length && now - this.lastDraw < 160) return;
    this.lastDraw = now;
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

    // the card reader breathes amber until the reader has checked in today
    if (this.reader && !this.reader.flash) {
      const r = this.reader;
      const lift = this.readerHovered ? 0.12 : 0;
      if (r.pending) {
        const p = 0.5 + 0.5 * Math.sin(t * 2.4);
        r.glow.material.opacity = 0.05 + 0.1 * p + lift * 0.6;
        r.light.intensity = 0.15 + 0.25 * p + lift;
      } else {
        r.glow.material.opacity = lift * 0.4;
        r.light.intensity = 0.08 + lift * 0.5;
      }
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
      if (!s.points.parent?.parent) continue;
      const p = s.points.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        let y = p.getY(i) - dt * (0.3 + (i % 7) * 0.05);
        if (y < s.bottom) y = s.top;
        p.setY(i, y);
        p.setX(i, p.getX(i) + Math.sin(t * 0.6 + i) * dt * 0.05);
      }
      p.needsUpdate = true;
    }
    if (this.dust) this.dust.position.y = 0.6 + Math.sin(t * 0.2) * 0.05;
    if (this.beamMat) {
      const u = this.beamMat.uniforms.uStrength;
      const want = (this.daylight?.beam ?? 1) * (this.mode === "hall" || this.growing ? 0.05 : 0.018);
      u.value += (want - u.value) * Math.min(1, dt * 3);
      // the wing's beams face the camera more squarely: a little softer, so they read like the great window's
      for (const m of this.beamMats) m.uniforms.uStrength.value = m === this.beamMat ? u.value : u.value * 0.65;
    }
    if (this.hearth?.root.parent && this.hearth.root.visible) {
      const flicker = this.hearth.animate(t, this.reducedMotion.matches);
      this.fireLight.intensity = 5.3 * flicker * this.hearth.root.scale.y;
    } else this.fireLight.intensity = 0;
    if (this.treeLights && Math.floor(t * 6) !== Math.floor((t - dt) * 6)) {
      const c = new THREE.Color();
      for (let i = 0; i < this.treeLightBase.length; i++) {
        const f = 0.55 + 0.45 * Math.sin(t * 1.7 + i * 2.39);
        c.copy(this.treeLightBase[i]).multiplyScalar(f);
        this.treeLights.setColorAt(i, c);
      }
      if (this.treeLights.instanceColor) this.treeLights.instanceColor.needsUpdate = true;
    }

    // follow the clock: a fresh light once a minute
    if (Math.floor(Date.now() / 60000) !== this.daylightMinute) this.applyDaylight();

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
