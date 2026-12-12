import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { ShelfView } from "../types";
import { BOOKS_PER_ROW } from "../topics";
import {
  cofferTexture,
  coverTexture,
  fallbackWinter,
  loadTexture,
  pageEdgeTexture,
  radialTexture,
  rugTexture,
  setLeatherImage,
  signTexture,
  solidTexture,
  spineTexture,
} from "./textures";

/* ------------------------------------------------------------------ */
/* Room layout (metres)                                                */
/* ------------------------------------------------------------------ */
const HALF_W = 11;
const Z_BACK = -16;
const Z_FRONT = 14;
const WALL_H = 6;
const VAULT_RISE = 4.5;

const CASE_W = 3.6;
const CASE_H = 4.1;
const CASE_D = 0.55;
const ROW_H = 0.76;
const ROW_BASE = 0.15;
const USER_ROW_ORDER = [2, 1, 3];
const CASE_Z = [3.5, -1.5, -6.5, -11.5];

const TABLE_Z = [2, -3.5, -9];
const TABLE_X = 4.0;
const TABLE_W = 4.8;
const TABLE_D = 1.5;
const TABLE_H = 0.78;

const DESK = new THREE.Vector3(0, 0, 8.6);
const DESK_H = 0.8;

const HALL_POS = new THREE.Vector3(0, 1.95, 12.6);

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

function rand(seed: number) {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

export class LibraryScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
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

  private mode: "hall" | "shelf" | "reading" | "busy" = "hall";
  private focusedCase: CaseRecord | null = null;
  private yaw = 0;
  private pitch = 0.04;
  private hallZ = HALL_POS.z;
  private camPos = HALL_POS.clone();
  private camLook = new THREE.Vector3(0, 2.4, 0);
  private pointerNdc = new THREE.Vector2(0, 0);
  private parallax = new THREE.Vector2(0, 0);

  private raycaster = new THREE.Raycaster();
  private hoveredBook: THREE.Mesh | null = null;
  private down: { x: number; y: number; yaw: number; pitch: number; moved: boolean } | null = null;

  private focusLight!: THREE.PointLight;
  private snow!: THREE.Points;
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
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.domElement.className = "bt-canvas";
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(55, 1, 0.05, 80);
    this.scene.background = new THREE.Color("#0b0806");
    this.scene.fog = new THREE.Fog("#1a120c", 22, 46);

    const size = this.size();
    const rt = new THREE.WebGLRenderTarget(size.w, size.h, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.w / 2, size.h / 2), 0.55, 0.55, 0.92);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.resize();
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
    const files: [string, [number, number] | undefined][] = [
      ["wood.jpg", undefined],
      ["damask.jpg", undefined],
      ["leather.jpg", undefined],
      ["winter.jpg", undefined],
    ];
    let loaded = 0;
    const results = await Promise.all(
      files.map(([f, r]) =>
        loadTexture(`${this.assetBase}/${f}`, r).then((t) => {
          loaded++;
          onProgress?.(loaded / (files.length + 1));
          return t;
        }),
      ),
    );
    const [wood, damask, leather, winter] = results;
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
    this.buildRoom(damask, winter);
    this.buildTables();
    this.buildDesk();
    this.buildTree();
    this.buildAtmosphere();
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
    } else map = solidTexture("#5a3420");
    return new THREE.MeshStandardMaterial({ map, color: tint, roughness, metalness: 0 });
  }

  private buildLights() {
    this.scene.add(new THREE.AmbientLight("#ffdcb0", 0.32));
    const hemi = new THREE.HemisphereLight("#9fb6e0", "#5a3a22", 0.45);
    this.scene.add(hemi);
    const moon = new THREE.DirectionalLight("#9db8ff", 0.35);
    moon.position.set(-4, 10, -20);
    this.scene.add(moon);

    // Warm light hanging over each reading table.
    for (const z of TABLE_Z) {
      for (const sx of [-1, 1]) {
        const l = new THREE.PointLight("#ffcf8a", 6, 7, 1.6);
        l.position.set(sx * TABLE_X, 1.45, z);
        this.scene.add(l);
      }
    }
    // Wash of light along the bookcases so spines read from the hall.
    for (const sx of [-1, 1]) {
      for (const z of [4, -4, -11]) {
        const l = new THREE.PointLight("#ffc888", 5, 8, 1.6);
        l.position.set(sx * 8.2, 4.6, z);
        this.scene.add(l);
      }
    }
    this.focusLight = new THREE.PointLight("#ffd9a0", 0, 6, 1.4);
    this.scene.add(this.focusLight);
  }

  private buildRoom(damask: THREE.Texture | null, winter: THREE.Texture | null) {
    const depth = Z_FRONT - Z_BACK;
    const midZ = (Z_FRONT + Z_BACK) / 2;

    // Floor: walnut planks
    const floorMat = this.woodMaterial("#b58a6a", [5, 8], 0.38);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(HALF_W * 2, depth), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.z = midZ;
    this.scene.add(floor);

    // Crimson runner down the aisle
    const rug = new THREE.Mesh(
      new THREE.PlaneGeometry(2.2, 20),
      new THREE.MeshStandardMaterial({ map: rugTexture(), roughness: 0.95 }),
    );
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(0, 0.005, -3.5);
    this.scene.add(rug);

    // Walls (damask)
    const wallTex = (rx: number, ry: number) => {
      if (!damask) return solidTexture("#1f3a26");
      const t = damask.clone();
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(rx, ry);
      t.needsUpdate = true;
      return t;
    };
    const sideMat = new THREE.MeshStandardMaterial({ map: wallTex(depth / 2.4, WALL_H / 2.4), roughness: 0.85 });
    for (const sx of [-1, 1]) {
      const w = new THREE.Mesh(new THREE.PlaneGeometry(depth, WALL_H), sideMat);
      w.rotation.y = sx === -1 ? Math.PI / 2 : -Math.PI / 2;
      w.position.set(sx * HALF_W, WALL_H / 2, midZ);
      this.scene.add(w);
    }
    // Front wall with the shape of the vault
    const endShape = new THREE.Shape();
    endShape.moveTo(-HALF_W, 0);
    endShape.lineTo(HALF_W, 0);
    endShape.lineTo(HALF_W, WALL_H);
    endShape.absellipse(0, WALL_H, HALF_W, VAULT_RISE, 0, Math.PI, false, 0);
    endShape.lineTo(-HALF_W, 0);

    const frontMat = new THREE.MeshStandardMaterial({ map: wallTex(0.42, 0.42), roughness: 0.85 });
    const front = new THREE.Mesh(new THREE.ShapeGeometry(endShape), frontMat);
    front.rotation.y = Math.PI;
    front.position.z = Z_FRONT;
    this.scene.add(front);

    // Back wall with three arched windows
    const windows = [
      { x: -6, w: 2.6 },
      { x: 0, w: 3.1 },
      { x: 6, w: 2.6 },
    ];
    const winBottom = 1.4;
    const winTop = 5.3;
    const backShape = new THREE.Shape();
    backShape.moveTo(-HALF_W, 0);
    backShape.lineTo(HALF_W, 0);
    backShape.lineTo(HALF_W, WALL_H);
    backShape.absellipse(0, WALL_H, HALF_W, VAULT_RISE, 0, Math.PI, false, 0);
    backShape.lineTo(-HALF_W, 0);
    const archPath = (x: number, w: number, grow = 0) => {
      const p = new THREE.Path();
      const hw = w / 2 + grow;
      p.moveTo(x - hw, winBottom - grow);
      p.lineTo(x + hw, winBottom - grow);
      p.lineTo(x + hw, winTop);
      p.absarc(x, winTop, hw, 0, Math.PI, false);
      p.lineTo(x - hw, winBottom - grow);
      return p;
    };
    for (const win of windows) backShape.holes.push(archPath(win.x, win.w));
    const back = new THREE.Mesh(new THREE.ShapeGeometry(backShape, 24), frontMat);
    back.position.z = Z_BACK;
    this.scene.add(back);

    // Window frames, mullions, sills and reveals
    const frameMat = new THREE.MeshStandardMaterial({ color: "#d9c9a6", roughness: 0.6 });
    const ironMat = new THREE.MeshStandardMaterial({ color: "#2a2520", roughness: 0.5, metalness: 0.4 });
    for (const win of windows) {
      const ring = new THREE.Shape();
      const hw = win.w / 2 + 0.16;
      ring.moveTo(win.x - hw, winBottom - 0.16);
      ring.lineTo(win.x + hw, winBottom - 0.16);
      ring.lineTo(win.x + hw, winTop);
      ring.absarc(win.x, winTop, hw, 0, Math.PI, false);
      ring.lineTo(win.x - hw, winBottom - 0.16);
      ring.holes.push(archPath(win.x, win.w));
      const frame = new THREE.Mesh(
        new THREE.ExtrudeGeometry(ring, { depth: 0.08, bevelEnabled: false, curveSegments: 24 }),
        frameMat,
      );
      frame.position.z = Z_BACK;
      this.scene.add(frame);

      // reveal (window depth)
      const revealMat = new THREE.MeshStandardMaterial({ color: "#a89878", roughness: 0.8, side: THREE.DoubleSide });
      for (const s of [-1, 1]) {
        const jamb = new THREE.Mesh(new THREE.PlaneGeometry(0.5, winTop - winBottom), revealMat);
        jamb.rotation.y = Math.PI / 2;
        jamb.position.set(win.x + (s * win.w) / 2, (winTop + winBottom) / 2, Z_BACK - 0.25);
        this.scene.add(jamb);
      }
      const sill = new THREE.Mesh(new THREE.BoxGeometry(win.w + 0.5, 0.08, 0.7), frameMat);
      sill.position.set(win.x, winBottom - 0.2, Z_BACK - 0.05);
      this.scene.add(sill);

      // mullions, set back in the opening
      const r = win.w / 2;
      const zM = Z_BACK - 0.3;
      for (const fx of [-1 / 3, 1 / 3]) {
        const dx = fx * win.w;
        const top = winTop + Math.sqrt(Math.max(0, r * r - dx * dx));
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.05, top - winBottom, 0.05), ironMat);
        bar.position.set(win.x + dx, (top + winBottom) / 2, zM);
        this.scene.add(bar);
      }
      for (let y = winBottom + 0.65; y < winTop + 0.01; y += 0.65) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(win.w, 0.04, 0.04), ironMat);
        bar.position.set(win.x, y, zM);
        this.scene.add(bar);
      }
      const arch = new THREE.Mesh(new THREE.TorusGeometry(r * 0.55, 0.025, 6, 32, Math.PI), ironMat);
      arch.position.set(win.x, winTop, zM);
      this.scene.add(arch);
    }

    // The snowy evening outside
    const view = new THREE.Mesh(
      new THREE.PlaneGeometry(34, 19),
      new THREE.MeshBasicMaterial({ map: winter ?? fallbackWinter(), color: "#d8dcea", fog: false }),
    );
    view.position.set(0, 5.4, Z_BACK - 4.2);
    this.scene.add(view);

    // Wainscot panelling along all walls
    const panelMat = this.woodMaterial("#7a5238", [6, 0.5], 0.5);
    const wainBack = new THREE.Mesh(new THREE.BoxGeometry(HALF_W * 2, 1.1, 0.06), panelMat);
    wainBack.position.set(0, 0.55, Z_BACK + 0.03);
    this.scene.add(wainBack);
    const wainFront = wainBack.clone();
    wainFront.position.z = Z_FRONT - 0.03;
    this.scene.add(wainFront);

    // Cornice and pilasters
    const stoneMat = new THREE.MeshStandardMaterial({ color: "#cdbb93", roughness: 0.7 });
    for (const sx of [-1, 1]) {
      const cornice = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.35, depth), stoneMat);
      cornice.position.set(sx * (HALF_W - 0.17), WALL_H - 0.1, midZ);
      this.scene.add(cornice);
      for (const z of [6.1, 1, -4, -9, -14]) {
        const p = new THREE.Mesh(new THREE.BoxGeometry(0.3, WALL_H, 0.55), stoneMat);
        p.position.set(sx * (HALF_W - 0.15), WALL_H / 2, z);
        this.scene.add(p);
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.18, 0.7), stoneMat);
        cap.position.set(sx * (HALF_W - 0.2), WALL_H - 0.4, z);
        this.scene.add(cap);
      }
    }
    for (const z of [Z_BACK + 0.17, Z_FRONT - 0.17]) {
      const cornice = new THREE.Mesh(new THREE.BoxGeometry(HALF_W * 2, 0.35, 0.35), stoneMat);
      cornice.position.set(0, WALL_H - 0.1, z);
      this.scene.add(cornice);
    }

    // Coffered barrel vault
    const coffer = cofferTexture();
    coffer.repeat.set(14, 14);
    const vaultGeo = new THREE.CylinderGeometry(HALF_W, HALF_W, depth, 64, 1, true, -Math.PI / 2, Math.PI);
    const vault = new THREE.Mesh(
      vaultGeo,
      new THREE.MeshStandardMaterial({
        map: coffer,
        side: THREE.BackSide,
        roughness: 0.9,
        emissive: new THREE.Color("#3a2a18"),
        emissiveIntensity: 0.35,
      }),
    );
    vault.rotation.x = -Math.PI / 2;
    vault.scale.set(1, 1, VAULT_RISE / HALF_W);
    vault.position.set(0, WALL_H, midZ);
    this.scene.add(vault);
    // transverse ribs
    for (const z of [6.1, 1, -4, -9, -14]) {
      const rib = new THREE.Mesh(
        new THREE.CylinderGeometry(HALF_W - 0.25, HALF_W - 0.25, 0.45, 64, 1, true, -Math.PI / 2, Math.PI),
        new THREE.MeshStandardMaterial({ color: "#d8c79f", side: THREE.DoubleSide, roughness: 0.7 }),
      );
      rib.rotation.x = -Math.PI / 2;
      rib.scale.set(1, 1, (VAULT_RISE - 0.2) / (HALF_W - 0.25));
      rib.position.set(0, WALL_H, z);
      this.scene.add(rib);
    }

    // Hanging lanterns down the aisle
    const glow = radialTexture("rgba(255,214,150,1)", "rgba(255,180,90,0)");
    for (const z of [5, -1, -7, -13]) {
      const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 3.2, 4), ironMat);
      chain.position.set(0, 8.8, z);
      this.scene.add(chain);
      const lantern = new THREE.Mesh(
        new THREE.SphereGeometry(0.28, 16, 12),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.2, 0.7), toneMapped: false }),
      );
      lantern.position.set(0, 7.1, z);
      this.scene.add(lantern);
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: glow, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      halo.scale.set(2.6, 2.6, 1);
      halo.position.copy(lantern.position);
      this.scene.add(halo);
      const l = new THREE.PointLight("#ffc98a", 4, 9, 1.5);
      l.position.copy(lantern.position);
      this.scene.add(l);
    }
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

  private buildTables() {
    const topMat = this.woodMaterial("#c79a72", [2, 0.6], 0.32);
    const legMat = this.woodMaterial("#6e4a30", [1, 1], 0.5);
    const chairParts: THREE.BufferGeometry[] = [];
    const seat = new THREE.BoxGeometry(0.46, 0.05, 0.44);
    seat.translate(0, 0.46, 0);
    chairParts.push(seat);
    const backrest = new THREE.BoxGeometry(0.46, 0.42, 0.04);
    backrest.translate(0, 0.72, -0.2);
    chairParts.push(backrest);
    for (const [lx, lz] of [
      [-0.2, -0.19],
      [0.2, -0.19],
      [-0.2, 0.19],
      [0.2, 0.19],
    ]) {
      const leg = new THREE.BoxGeometry(0.04, 0.46, 0.04);
      leg.translate(lx, 0.23, lz);
      chairParts.push(leg);
    }
    const chairGeo = mergeGeometries(chairParts)!;
    const chairs = new THREE.InstancedMesh(chairGeo, legMat, TABLE_Z.length * 2 * 6);
    let ci = 0;
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);

    for (const z of TABLE_Z) {
      for (const sx of [-1, 1]) {
        const cx = sx * TABLE_X;
        const top = new THREE.Mesh(new THREE.BoxGeometry(TABLE_W, 0.07, TABLE_D), topMat);
        top.position.set(cx, TABLE_H, z);
        this.scene.add(top);
        const apron = new THREE.Mesh(new THREE.BoxGeometry(TABLE_W - 0.2, 0.14, TABLE_D - 0.2), legMat);
        apron.position.set(cx, TABLE_H - 0.1, z);
        this.scene.add(apron);
        for (const lx of [-1, 1]) {
          for (const lz of [-1, 1]) {
            const leg = new THREE.Mesh(new THREE.BoxGeometry(0.09, TABLE_H, 0.09), legMat);
            leg.position.set(cx + lx * (TABLE_W / 2 - 0.15), TABLE_H / 2, z + lz * (TABLE_D / 2 - 0.15));
            this.scene.add(leg);
          }
        }
        for (const lx of [-1, 1]) {
          this.buildLamp(cx + lx * 1.2, TABLE_H + 0.035, z);
          this.lightPool(cx + lx * 1.2, TABLE_H + 0.035, z, 1.9, 1.3, 0.45);
        }
        for (const side of [-1, 1]) {
          for (let k = -1; k <= 1; k++) {
            // chairs face the table: rotate so the backrest is away from it
            q.setFromAxisAngle(up, side === 1 ? 0 : Math.PI);
            m4.compose(
              new THREE.Vector3(cx + k * 1.45 + (rand(ci) - 0.5) * 0.12, 0, z + side * (TABLE_D / 2 + 0.28)),
              q,
              new THREE.Vector3(1, 1, 1),
            );
            chairs.setMatrixAt(ci++, m4);
          }
        }
      }
    }
    chairs.instanceMatrix.needsUpdate = true;
    this.scene.add(chairs);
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
    const base = new THREE.Vector3(8.3, 0, -12.6);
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

  private buildAtmosphere() {
    const flake = radialTexture("rgba(255,255,255,1)", "rgba(255,255,255,0)");
    // snow falling outside the windows
    const n = 1400;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 20;
      pos[i * 3 + 1] = Math.random() * 10;
      pos[i * 3 + 2] = Z_BACK - 0.5 - Math.random() * 3.4;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.snow = new THREE.Points(
      g,
      new THREE.PointsMaterial({ size: 0.07, map: flake, transparent: true, depthWrite: false, color: "#f4f8ff", fog: false }),
    );
    this.scene.add(this.snow);

    // dust motes drifting through the lamp light
    const d = 420;
    const dpos = new Float32Array(d * 3);
    for (let i = 0; i < d; i++) {
      dpos[i * 3] = (Math.random() - 0.5) * 18;
      dpos[i * 3 + 1] = 0.6 + Math.random() * 4.5;
      dpos[i * 3 + 2] = Z_BACK + Math.random() * (Z_FRONT - Z_BACK - 2);
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute("position", new THREE.BufferAttribute(dpos, 3));
    this.dust = new THREE.Points(
      dg,
      new THREE.PointsMaterial({
        size: 0.025,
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
    const left = index < 4;
    const z = CASE_Z[index % 4];
    const x = left ? -HALF_W + CASE_D / 2 + 0.02 : HALF_W - CASE_D / 2 - 0.02;
    const rotY = left ? Math.PI / 2 : -Math.PI / 2;
    const normal = new THREE.Vector3(left ? 1 : -1, 0, 0);
    return { x, z, rotY, normal };
  }

  private buildCase(view: ShelfView, index: number): CaseRecord {
    const { x, z, rotY, normal } = this.caseTransform(index);
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    group.rotation.y = rotY;
    const wood = this.woodMaterial("#6a4630", [1, 2], 0.55);
    const woodDark = this.woodMaterial("#4a2f1f", [1, 1], 0.6);

    const back = new THREE.Mesh(new THREE.BoxGeometry(CASE_W, CASE_H, 0.04), woodDark);
    back.position.set(0, CASE_H / 2, -CASE_D / 2 + 0.02);
    group.add(back);
    for (const s of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.08, CASE_H, CASE_D), wood);
      side.position.set(s * (CASE_W / 2 - 0.04), CASE_H / 2, 0);
      group.add(side);
    }
    for (let r = 0; r <= 5; r++) {
      const y = ROW_BASE + r * ROW_H;
      const board = new THREE.Mesh(new THREE.BoxGeometry(CASE_W - 0.12, 0.045, CASE_D - 0.03), wood);
      board.position.set(0, y - 0.0225, 0.0);
      group.add(board);
    }
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(CASE_W + 0.08, ROW_BASE, CASE_D + 0.05), woodDark);
    plinth.position.set(0, ROW_BASE / 2, 0.01);
    group.add(plinth);
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(CASE_W + 0.24, 0.16, CASE_D + 0.14), wood);
    cornice.position.set(0, CASE_H + 0.08, 0.03);
    group.add(cornice);

    // decorative old books on the top and bottom rows
    const deco = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ map: this.leatherTex, roughness: 0.7 }),
      BOOKS_PER_ROW * 2 + 4,
    );
    let di = 0;
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const decoColors = ["#4a1c16", "#2a3b2a", "#3a2a1a", "#5a4120", "#2a2f3d", "#4b3b2b", "#6a5030"];
    for (const row of [0, 4]) {
      let cx = -CASE_W / 2 + 0.12;
      while (cx < CASE_W / 2 - 0.3 && di < deco.count) {
        const seed = index * 997 + row * 131 + di;
        const t = 0.12 + rand(seed) * 0.1;
        const h = 0.46 + rand(seed + 1) * 0.22;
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
    sign.position.set(0, CASE_H + 0.5, CASE_D / 2 + 0.06);
    const signBack = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.7, 0.05), woodDark);
    signBack.position.set(0, CASE_H + 0.5, CASE_D / 2 + 0.03);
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
      new THREE.MeshStandardMaterial({ color: "#1f4a2a", roughness: 0.95, flatShading: true }),
    );
    group.add(garland);
    const gl = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.02, 6, 4),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.1, 0.9), toneMapped: false }),
      18,
    );
    for (let i = 0; i < 18; i++) {
      const p = curve.getPoint((i + 0.5) / 18);
      m4.makeTranslation(p.x, p.y - 0.03, p.z + 0.05);
      gl.setMatrixAt(i, m4);
    }
    group.add(gl);

    // invisible volume used for picking the whole case from the hall
    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(CASE_W, CASE_H + 1, CASE_D + 0.3),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    hit.position.set(0, (CASE_H + 1) / 2, 0.1);
    hit.userData.caseIndex = index;
    group.add(hit);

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

  private hallLook(out = new THREE.Vector3()) {
    const dir = new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * Math.cos(this.pitch),
    );
    return out.copy(new THREE.Vector3(0, HALL_POS.y, this.hallZ)).addScaledVector(dir, 10);
  }

  private moveCamera(pos: THREE.Vector3, look: THREE.Vector3, fov: number, dur = 1500) {
    const p0 = this.camPos.clone();
    const l0 = this.camLook.clone();
    const f0 = this.camera.fov;
    // gentle arc so the camera glides rather than slides
    const lift = Math.min(0.6, p0.distanceTo(pos) * 0.05);
    return this.tween(dur, (k) => {
      this.camPos.lerpVectors(p0, pos, k);
      this.camPos.y += Math.sin(k * Math.PI) * lift;
      this.camLook.lerpVectors(l0, look, k);
      this.camera.fov = f0 + (fov - f0) * k;
      this.camera.updateProjectionMatrix();
    });
  }

  private shelfCameraFor(rec: CaseRecord) {
    const fov = 60;
    const aspect = this.camera.aspect;
    const half = Math.tan(THREE.MathUtils.degToRad(fov / 2));
    const needH = 4.9;
    const needW = CASE_W + 0.5;
    const dist = Math.min(7.5, Math.max(needH / (2 * half), needW / (2 * half * aspect)));
    const look = rec.front.clone().setY(2.5);
    const pos = rec.front.clone().addScaledVector(rec.normal, dist).setY(2.25);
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
    const lightPos = rec.front.clone().addScaledVector(rec.normal, 1.6).setY(3.4);
    const startI = this.focusLight.intensity;
    const startP = this.focusLight.position.clone();
    this.tween(1200, (k) => {
      this.focusLight.position.lerpVectors(prev ? startP : lightPos, lightPos, k);
      this.focusLight.intensity = startI + (9 - startI) * k;
    });
    await this.moveCamera(pos, look, fov, 1600);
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
    await this.moveCamera(new THREE.Vector3(0, HALL_POS.y, this.hallZ), this.hallLook(), 55, 1500);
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
    this.down = { x: e.clientX, y: e.clientY, yaw: this.yaw, pitch: this.pitch, moved: false };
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
        this.yaw = THREE.MathUtils.clamp(this.down.yaw - dx * 0.0035, -1.35, 1.35);
        this.pitch = THREE.MathUtils.clamp(this.down.pitch + dy * 0.0028, -0.35, 0.55);
        this.hallLook(this.camLook);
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
    this.hallZ = THREE.MathUtils.clamp(this.hallZ + e.deltaY * 0.006, -4, HALL_POS.z);
    this.camPos.set(0, HALL_POS.y, this.hallZ);
    this.hallLook(this.camLook);
  };

  /** Walk forwards/backwards down the aisle (buttons on touch screens). */
  walk(delta: number) {
    if (this.mode !== "hall") return;
    const from = this.hallZ;
    const to = THREE.MathUtils.clamp(this.hallZ - delta, -4, HALL_POS.z);
    void this.tween(600, (k) => {
      this.hallZ = from + (to - from) * k;
      this.camPos.set(0, HALL_POS.y, this.hallZ);
      this.hallLook(this.camLook);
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
    if (this.mode === "shelf" && this.focusedCase) {
      const { pos, look } = this.shelfCameraFor(this.focusedCase);
      this.camPos.copy(pos);
      this.camLook.copy(look);
    }
  };

  private applyCamera() {
    this.camera.position.copy(this.camPos);
    if (this.mode === "shelf") {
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
        }
      }
    }

    if (this.snow) {
      const p = this.snow.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        let y = p.getY(i) - dt * (0.35 + (i % 7) * 0.05);
        if (y < 0) y = 10;
        p.setY(i, y);
        p.setX(i, p.getX(i) + Math.sin(t * 0.6 + i) * dt * 0.08);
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
