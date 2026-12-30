import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { loadTexture } from "./textures";

/*
 * Four old masters, repainted in the room's own colours (made with
 * Higgsfield): Spitzweg's Bookworm and Friedrich's Wanderer either side of
 * the great window, Bruegel's Hunters in the Snow over the fire, and
 * Vermeer's Astronomer on an easel by the desk. The pictures load after the
 * room is up, so they never hold up the first view.
 */
export type ArtName = "bookworm" | "wanderer" | "hunters" | "astronomer";

const cache = new Map<ArtName, Promise<THREE.Texture | null>>();
function artTexture(base: string, name: ArtName) {
  let t = cache.get(name);
  if (!t) {
    t = loadTexture(`${base}/art-${name}.webp`);
    cache.set(name, t);
  }
  return t;
}

const gilt = () => new THREE.MeshStandardMaterial({ color: "#c99a45", metalness: 0.55, roughness: 0.38 });
const liner = () => new THREE.MeshStandardMaterial({ color: "#2a1a10", roughness: 0.85 });

/**
 * A framed canvas, w × h (the picture itself), its back at z = 0, facing +z.
 * With a brass picture lamp over the top unless lamp is false.
 */
export function framedPainting(base: string, name: ArtName, w: number, h: number, lamp = true) {
  const g = new THREE.Group();
  const frameW = Math.min(0.16, 0.07 * Math.max(w, h));
  const lip = 0.035;
  const depth = 0.09;

  // the gilt moulding: an outer bar and a raised inner bead on every side
  const parts: THREE.BufferGeometry[] = [];
  const bar = (bw: number, bh: number, bd: number, x: number, y: number, z: number) => {
    const b = new THREE.BoxGeometry(bw, bh, bd);
    b.translate(x, y, z);
    parts.push(b);
  };
  const ow = w + 2 * (frameW + lip);
  const oh = h + 2 * (frameW + lip);
  for (const s of [-1, 1]) {
    bar(ow, frameW, depth, 0, s * (oh / 2 - frameW / 2), depth / 2);
    bar(frameW, oh - 2 * frameW, depth, s * (ow / 2 - frameW / 2), 0, depth / 2);
    bar(w + 2 * lip + 0.02, 0.025, 0.03, 0, s * (h / 2 + lip + 0.005), depth + 0.012);
    bar(0.025, h + 2 * lip, 0.03, s * (w / 2 + lip + 0.005), 0, depth + 0.012);
  }
  g.add(new THREE.Mesh(mergeGeometries(parts)!, gilt()));
  // a dark liner between frame and canvas
  const linerMesh = new THREE.Mesh(new THREE.BoxGeometry(w + 2 * lip, h + 2 * lip, 0.04), liner());
  linerMesh.position.z = 0.03;
  g.add(linerMesh);

  // the canvas: dark until the picture arrives, then lit by the room like everything else
  const canvasMat = new THREE.MeshStandardMaterial({ color: "#3a2a1c", roughness: 0.78, metalness: 0 });
  const canvas = new THREE.Mesh(new THREE.PlaneGeometry(w, h), canvasMat);
  canvas.position.z = 0.052;
  canvas.userData.noShadow = true;
  g.add(canvas);
  void artTexture(base, name).then((tex) => {
    if (!tex) return;
    canvasMat.map = tex;
    canvasMat.color.set("#ffffff");
    canvasMat.needsUpdate = true;
  });

  if (lamp) {
    // a brass picture lamp: two arms and a hood with a warm glow beneath it
    const brass = gilt();
    const hoodW = Math.min(w * 0.6, 1.1);
    const hood = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, hoodW, 16, 1, false, 0, Math.PI), brass);
    hood.rotation.z = Math.PI / 2;
    hood.rotation.y = Math.PI;
    hood.position.set(0, oh / 2 + 0.12, 0.3);
    g.add(hood);
    for (const s of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.3, 6), brass);
      arm.rotation.x = Math.PI / 2;
      arm.position.set(s * hoodW * 0.35, oh / 2 + 0.13, 0.15);
      g.add(arm);
    }
    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(hoodW * 0.95, 0.03),
      new THREE.MeshBasicMaterial({ color: "#ffd08a" }),
    );
    glow.rotation.x = Math.PI / 2;
    glow.position.set(0, oh / 2 + 0.07, 0.3);
    glow.userData.noShadow = true;
    g.add(glow);
    // the pool of light the lamp throws down the canvas
    const wash = new THREE.Mesh(
      new THREE.PlaneGeometry(w + 0.1, h * 0.75),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {},
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `varying vec2 vUv;
          void main(){
            float across = pow(max(sin(3.14159 * vUv.x), 0.0), 0.8);
            float down = pow(clamp(vUv.y, 0.0, 1.0), 1.6);
            gl_FragColor = vec4(vec3(1.0, 0.78, 0.5) * 0.16 * across * down, 1.0);
          }`,
      }),
    );
    wash.position.set(0, h / 2 - (h * 0.75) / 2, 0.06);
    wash.userData.noShadow = true;
    g.add(wash);
  }
  return g;
}

/** A painter's easel holding a framed canvas, standing on the floor at y = 0 and facing +z. */
export function easelWithPainting(base: string, name: ArtName, wood: THREE.Material, w = 1.2, h = 1.6) {
  const g = new THREE.Group();
  const tilt = 0.14;
  const legH = h + 1.6;
  const leg = (x: number, z: number, rx: number, rz: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.07, legH, 0.06), wood);
    m.position.set(x, legH / 2 - 0.02, z);
    m.rotation.set(rx, 0, rz);
    g.add(m);
  };
  leg(-w * 0.42, 0.05, -tilt, 0.1);
  leg(w * 0.42, 0.05, -tilt, -0.1);
  leg(0, -0.55, 0.32, 0);
  // the ledge the canvas rests on, and a cross bar
  const ledgeY = 0.95;
  const ledge = new THREE.Mesh(new THREE.BoxGeometry(w + 0.25, 0.06, 0.16), wood);
  ledge.position.set(0, ledgeY, 0.05 - ledgeY * Math.tan(tilt) + 0.08);
  g.add(ledge);
  const cross = new THREE.Mesh(new THREE.BoxGeometry(w * 0.9, 0.05, 0.05), wood);
  cross.position.set(0, ledgeY + h + 0.05, 0.05 - (ledgeY + h) * Math.tan(tilt) + 0.02);
  g.add(cross);

  const pic = framedPainting(base, name, w, h, false);
  const holder = new THREE.Group();
  holder.position.set(0, ledgeY + 0.03, 0.05 - ledgeY * Math.tan(tilt) + 0.04);
  holder.rotation.x = -tilt;
  pic.position.y = h / 2 + 0.14;
  holder.add(pic);
  g.add(holder);
  return g;
}
