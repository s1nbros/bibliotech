import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { readingArea } from "./readingAreas";
import { radialTexture } from "./textures";

/** Turbulence travels up each layer of flame. The red fringes cool faster than the white core. */
function fireMaterial(time: { value: number }, phase: number) {
  return new THREE.ShaderMaterial({
    uniforms: { time, phase: { value: phase } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec2 vUv;
      uniform float time, phase;
      float hash(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * vec3(.1031,.1030,.0973));
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
                   mix(hash(i+vec2(0,1)),hash(i+1.),f.x), f.y);
      }
      void main() {
        float t = time + phase;
        float y = vUv.y;
        float x = 2.*vUv.x - 1.;
        x += y * (.13*sin(t*3.1-y*6.) + .18*(noise(vec2(x*3.,y*4.-3.*t))-.5));
        vec2 p = vec2(x*5.5+phase, y*3.-t*3.3);
        float n = .56*noise(p) + .28*noise(p*2.15) + .16*noise(p*4.3);
        float tongues = .16*sin(x*14.+sin(t*3.)) + .07*sin(x*26.-t);
        float heat = (.47 + tongues + 1.15*(n-.46)) * (1.-.86*x*x) - y;
        float alpha = smoothstep(-.09,.075,heat) * (1.-smoothstep(.76,.99,abs(x)))
          * smoothstep(0.,.09,y) * (1.-smoothstep(.86,1.,y));
        vec3 color = mix(vec3(1.15,.036,.003),vec3(2.15,.41,.018),smoothstep(-.05,.17,heat));
        color = mix(color, vec3(3.2,1.66,.35),smoothstep(.21,.57,heat));
        gl_FragColor = vec4(color,alpha * (phase > 1. ? .76 : 1.));
      }`,
  });
}

function clockFace() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  ctx.translate(256, 256);
  const paper = ctx.createRadialGradient(0, 0, 32, 0, 0, 256);
  paper.addColorStop(0, "#ffefd2");
  paper.addColorStop(1, "#c99956");
  ctx.fillStyle = paper;
  ctx.fillRect(-256, -256, 512, 512);
  ctx.strokeStyle = "#79451b";
  for (const r of [142, 147, 235]) {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, 2 * Math.PI);
    ctx.stroke();
  }
  ctx.fillStyle = "#321b14";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "bold 42px Georgia, serif";
  const hours = ["XII","I","II","III","IV","V","VI","VII","VIII","IX","X","XI"];
  for (let i = 0; i < 60; i++) {
    ctx.fillRect(-2, -230, 4, i % 5 ? 7 : 16);
    if (i % 5 === 0) ctx.fillText(hours[i / 5], 0, -180);
    ctx.rotate(Math.PI / 30);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

/** Where the painting over the fire hangs, on the face of the chimney breast. */
export const HEARTH_PICTURE = { y: 6.6, z: 0.51, maxW: 2.78 };

export function makeHearth(oak: THREE.Material) {
  const root = new THREE.Group();
  const stone = new THREE.MeshStandardMaterial({ color: "#bfa27e", roughness: 0.94 });
  const trim = new THREE.MeshStandardMaterial({ color: "#efd4a5", roughness: 0.8 });
  const brass = new THREE.MeshStandardMaterial({ color: "#e6ac50", metalness: 0.42, roughness: 0.36 });
  const iron = new THREE.MeshStandardMaterial({ color: "#271e1c", roughness: 0.57 });
  const bark = new THREE.MeshStandardMaterial({ color: "#512918" });
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 1.38, 0.35) });
  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  function add(mat: THREE.Material, geo: THREE.BufferGeometry, x: number, y: number, z: number) {
    if (!batches.has(mat)) batches.set(mat, []);
    batches.get(mat)!.push((geo.index ? geo.toNonIndexed() : geo).translate(x, y, z));
  }
  const box = (mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number) =>
    add(mat, new THREE.BoxGeometry(w, h, d), x, y, z);
  // Raised hearth, fluted jambs and individually cut stones around a low arch.
  box(iron, 2.45, 2.06, 0.24, 0, 1.05, 0.17);
  box(stone, 3.78, 0.16, 1.5, 0, 0.08, 0.76);
  box(trim, 3.85, 0.065, 1.54, 0, 0.18, 0.77);
  box(iron, 2.28, 0.055, 1.14, 0, 0.23, 0.89);
  for (const side of [-1, 1]) {
    const x = side * 1.42;
    box(stone, 0.68, 2.06, 0.97, x, 1.22, 0.53);
    for (const y of [0.35, 1.88, 2.1]) box(trim, 0.78, 0.17, 1.07, x, y, 0.55);
    for (let i = -1; i <= 1; i++) box(trim, 0.065, 1.34, 0.07, x + i * 0.155, 1.12, 1.02);
    box(brass, 0.69, 0.035, 0.06, x, 1.77, 1.025);
  }
  const arch = new THREE.Shape();
  arch.moveTo(-1.1, 2.24);
  arch.lineTo(-1.1, 1.28);
  arch.absellipse(0, 1.28, 1.1, 0.62, Math.PI, 0, true, 0);
  arch.lineTo(1.1, 2.24);
  arch.closePath();
  add(stone, new THREE.ExtrudeGeometry(arch, { depth: 0.95, bevelEnabled: false }), 0, 0, 0.04);
  for (let i = 0; i < 13; i++) {
    const a = i * Math.PI / 13 + 0.008, b = (i + 1) * Math.PI / 13 - 0.008;
    const block = new THREE.Shape();
    block.absellipse(0, 1.28, 1.06, 0.59, a, b, false, 0);
    block.absellipse(0, 1.28, 1.28, i === 6 ? 0.91 : 0.79, b, a, true, 0);
    block.closePath();
    add(trim, new THREE.ExtrudeGeometry(block, { depth: 0.09, bevelEnabled: false, curveSegments: 3 }), 0, 0, 0.99);
  }
  // Oak chimney breast with gilt insets, projecting cornice and a working clock.
  box(oak, 3.45, 6.85, 0.48, 0, 5.63, 0.27);
  for (const [y, w, h, d] of [[2.24,3.8,0.16,1.18],[2.37,4,0.12,1.31],[8.65,3.72,0.23,0.73],[8.85,3.95,0.17,0.88]]) {
    box(oak, w, h, d, 0, y, d / 2);
    box(brass, w, 0.025, 0.035, 0, y - 0.04, d);
  }
  for (const s of [-1, 1]) {
    box(oak, 0.22, 6, 0.26, 1.53 * s, 5.49, 0.57);
    box(brass, 0.035, 5.8, 0.04, 1.53 * s, 5.48, 0.71);
  }
  for (const y of [4.94, 8.28]) box(brass, 2.51, 0.032, 0.04, 0, y, 0.52);
  const cy = 3.54;
  add(brass, new THREE.TorusGeometry(0.82, 0.085, 10, 64), 0, cy, 0.67);
  const dial = new THREE.Mesh(new THREE.CircleGeometry(0.79, 64), new THREE.MeshBasicMaterial({ map: clockFace() }));
  dial.position.set(0, cy, 0.665);
  root.add(dial);
  const hands = [0.4, 0.61].map((len, i) => {
    const hand = new THREE.Mesh(new THREE.BoxGeometry(i ? 0.026 : 0.046, len, 0.02).translate(0, len / 2 - 0.07, 0), iron);
    hand.position.set(0, cy, 0.71 + i * 0.024);
    root.add(hand);
    return hand;
  });
  add(brass, new THREE.SphereGeometry(0.055, 12, 8), 0, cy, 0.76);
  // Above the clock the breast is left plain for a painting (HEARTH_PICTURE).
  const needles = new THREE.MeshStandardMaterial({ color: "#245537", roughness: 0.93 });
  const berry = new THREE.MeshStandardMaterial({ color: "#bd2532", roughness: 0.32 });
  for (let i = 0; i <= 56; i++) {
    const x = (i / 56 - 0.5) * 3.83, y = 2.43 - 0.24 * Math.sin(x * 1.62) ** 2;
    add(needles, new THREE.SphereGeometry(0.103, 7, 5).scale(1.3, 1, 1), x, y, 1.31);
    for (const sign of [-1, 1]) {
      const sprig = new THREE.ConeGeometry(0.075, 0.27, 6).rotateZ(sign * (0.7 + 0.4 * Math.cos(i * 5)));
      add(needles, sprig, x, y + 0.025, 1.36);
    }
    if (i % 8 === 2) add(berry, new THREE.SphereGeometry(0.058, 10, 7), x, y - 0.07, 1.42);
    if (i % 4 === 0) add(glow, new THREE.SphereGeometry(0.033, 8, 6), x, y - 0.036, 1.415);
  }
  for (const s of [-1, 1]) {
    const x = 1.34 * s;
    box(brass, 0.22, 0.08, 0.22, x, 2.47, 0.86);
    box(glow, 0.18, 0.32, 0.18, x, 2.67, 0.86);
    add(brass, new THREE.CylinderGeometry(0.045, 0.21, 0.16, 4).rotateY(Math.PI / 4), x, 2.91, 0.86);
    for (const dx of [-0.1, 0.1]) box(brass, 0.024, 0.34, 0.024, x + dx, 2.68, 0.97);
  }

  // Split logs tucked beside the hearth, with exposed end grain.
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 3 - row; i++) {
      const x = 1.48 + (i - 1 + row * 0.5) * 0.245;
      const y = 0.135 + row * 0.21;
      add(bark, new THREE.CylinderGeometry(0.12, 0.12, 0.63, 10).rotateX(Math.PI / 2), x, y, 1.94);
      add(stone, new THREE.CircleGeometry(0.094, 10), x, y, 2.26);
      add(bark, new THREE.TorusGeometry(0.056, 0.005, 4, 12), x, y, 2.263);
    }
  }
  // Charred billets and iron grate sit between two moving layers of flame.
  const coals = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.8, 0.12, 0.008) });
  for (let i = 0; i < 28; i++) {
    add(coals, new THREE.DodecahedronGeometry(0.05 + (i % 4) * 0.014), Math.sin(i * 43) * 0.78, 0.33, 0.67 + 0.32 * Math.cos(i * 23));
  }
  for (let i = 0; i < 5; i++) {
    const log = new THREE.CylinderGeometry(0.095, 0.12, 1.46, 11);
    log.rotateZ(Math.PI / 2 + 0.16 * Math.sin(i * 4)).rotateY(i % 2 ? -0.26 : 0.22);
    add(bark, log, 0, 0.39 + 0.055 * i, 0.58 + 0.108 * i);
  }
  for (let i = -4; i <= 4; i++) box(iron, 0.038, 0.36, 0.045, i * 0.21, 0.42, 1.1);
  box(iron, 1.82, 0.048, 0.06, 0, 0.51, 1.12);
  for (const [mat, pieces] of batches) root.add(new THREE.Mesh(mergeGeometries(pieces)!, mat));

  const time = { value: 0 };
  for (const [i, depth] of [0.58, 0.952].entries()) {
    const flame = new THREE.Mesh(new THREE.PlaneGeometry(1.95, i ? 1.11 : 1.55), fireMaterial(time, i * 17.3));
    flame.position.set(0, i ? 0.89 : 1.11, depth);
    root.add(flame);
  }
  const sparks = new THREE.BufferAttribute(new Float32Array(24 * 3), 3);
  const embers = new THREE.Points(new THREE.BufferGeometry().setAttribute("position", sparks),
    new THREE.PointsMaterial({ size: 0.025, color: new THREE.Color(3, 1.05, 0.14), transparent: true, depthWrite: false }));
  embers.frustumCulled = false;
  root.add(embers);
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(4.1, 4.4),
    new THREE.MeshBasicMaterial({ map: radialTexture("rgba(255,132,34,.5)", "rgba(244,80,0,0)"), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
  pool.rotation.x = -Math.PI / 2;
  pool.position.set(0, 0.024, 1.95);
  root.add(pool);
  // Only the fire itself is a way to sit down: an invisible box over the opening.
  const fire = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.95, 0.7), new THREE.MeshBasicMaterial({ visible: false }));
  fire.position.set(0, 1.2, 0.75);
  root.add(fire);

  const seating = readingArea("hearth", oak);
  seating.root.position.z = 3.5;
  root.add(seating.root);

  let minute = -1;
  function animate(seconds: number, reduced: boolean) {
    const t = reduced ? 1.5 : seconds;
    time.value = t;
    for (let i = 0; i < sparks.count; i++) {
      const age = (i * 0.618 + t * (0.36 + (i % 7) * 0.047)) % 1;
      sparks.setXYZ(i, (Math.sin(i * 23) * 0.75 + 0.09 * Math.sin(t * 3 + i)) * (1 - 0.42 * age), 0.45 + age * 1.23, 0.97);
    }
    sparks.needsUpdate = true;
    const now = Math.floor(Date.now() / 60000);
    if (now !== minute) {
      minute = now;
      const date = new Date();
      hands[0].rotation.z = -(date.getHours() + date.getMinutes() / 60) * Math.PI / 6;
      hands[1].rotation.z = -date.getMinutes() * Math.PI / 30;
    }
    return 0.88 + 0.068 * Math.sin(t * 9.1) + 0.044 * Math.sin(t * 16.7 + 1.3) + 0.027 * Math.sin(t * 31.3);
  }
  return { root, animate, fire };
}
