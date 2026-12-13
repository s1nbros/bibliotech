import * as THREE from "three";

/* ------------------------------------------------------------------ */
/* Sculptures for the niches of the right arcade. Each one stands on  */
/* its pedestal in an arched niche against the wall: the wall's face   */
/* is z = 0, the hall lies towards +z. They take turns, so no two      */
/* neighbours are alike.                                               */
/* ------------------------------------------------------------------ */

export const STATUE_KINDS = 5;

type Mats = {
  marble: THREE.Material;
  bronze: THREE.Material;
  gilt: THREE.Material;
  stone: THREE.Material;
  recess: THREE.Material;
  terracotta: THREE.Material;
  glaze: THREE.Material;
  dark: THREE.Material;
};

let mats: Mats | null = null;
function materials(): Mats {
  mats ??= {
    marble: new THREE.MeshStandardMaterial({ color: "#efe4d2", roughness: 0.42 }),
    bronze: new THREE.MeshStandardMaterial({ color: "#8a5f30", roughness: 0.4, metalness: 0.55 }),
    gilt: new THREE.MeshStandardMaterial({ color: "#d4aa52", roughness: 0.32, metalness: 0.6 }),
    stone: new THREE.MeshStandardMaterial({ color: "#c9a272", roughness: 0.7 }),
    recess: new THREE.MeshStandardMaterial({ color: "#2a170d", roughness: 0.9 }),
    terracotta: new THREE.MeshStandardMaterial({ color: "#b5643a", roughness: 0.6 }),
    glaze: new THREE.MeshStandardMaterial({ color: "#1d1410", roughness: 0.35 }),
    dark: new THREE.MeshStandardMaterial({ color: "#120c08", roughness: 0.5 }),
  };
  return mats;
}

/** Where the statue stands, out from the wall. */
const Z = 0.78;

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  return m;
}

function lathe(profile: [number, number][], segments = 32) {
  return new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
  );
}

/** A rounded limb from a to b. */
function limb(a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material) {
  const d = b.clone().sub(a);
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(0.01, d.length() - r), 4, 10), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  return m;
}

/** A moulded pedestal; returns the height of its top. */
function pedestal(g: THREE.Group, h: number, w: number, mat: THREE.Material, round = false) {
  const m = materials();
  if (round) {
    g.add(
      mesh(
        lathe([
          [0, 0],
          [w * 0.62, 0],
          [w * 0.62, 0.12],
          [w * 0.52, 0.2],
          [w * 0.42, 0.3],
          [w * 0.4, h - 0.3],
          [w * 0.48, h - 0.2],
          [w * 0.6, h - 0.12],
          [w * 0.6, h],
          [0, h],
        ]),
        mat,
        0,
        0,
        Z,
      ),
    );
    return h;
  }
  g.add(mesh(new THREE.BoxGeometry(w + 0.16, 0.16, w + 0.16), mat, 0, 0.08, Z));
  g.add(mesh(new THREE.BoxGeometry(w + 0.06, 0.08, w + 0.06), mat, 0, 0.2, Z));
  g.add(mesh(new THREE.BoxGeometry(w, h - 0.42, w), mat, 0, 0.24 + (h - 0.42) / 2, Z));
  g.add(mesh(new THREE.BoxGeometry(w + 0.06, 0.06, w + 0.06), m.gilt, 0, h - 0.15, Z));
  g.add(mesh(new THREE.BoxGeometry(w + 0.16, 0.12, w + 0.16), mat, 0, h - 0.06, Z));
  return h;
}

/** The arched niche in the wall: a dark recess with a stone surround and a scallop shell in its head. */
function niche(g: THREE.Group, h: number) {
  const m = materials();
  const w = 1.9;
  const r = w / 2;
  const s = new THREE.Shape();
  s.moveTo(-r, 0);
  s.lineTo(r, 0);
  s.lineTo(r, h);
  s.absarc(0, h, r, 0, Math.PI, false);
  s.lineTo(-r, 0);
  g.add(mesh(new THREE.ShapeGeometry(s, 24), m.recess, 0, 0, 0.06));
  for (const sx of [-1, 1]) g.add(mesh(new THREE.BoxGeometry(0.16, h, 0.14), m.stone, sx * (r + 0.08), h / 2, 0.1));
  const arch = mesh(new THREE.TorusGeometry(r + 0.08, 0.08, 8, 32, Math.PI), m.stone, 0, h, 0.1);
  arch.scale.z = 0.9;
  g.add(arch);
  g.add(mesh(new THREE.BoxGeometry(0.22, 0.3, 0.16), m.stone, 0, h + r + 0.06, 0.12));
  // scallop shell
  for (let i = 0; i <= 10; i++) {
    const a = (i / 10) * Math.PI;
    const rib = mesh(new THREE.BoxGeometry(0.05, r * 0.86, 0.04), m.stone, 0, 0, 0.09);
    rib.position.set(Math.cos(a) * r * 0.43, h + Math.sin(a) * r * 0.43, 0.09);
    rib.rotation.z = a - Math.PI / 2;
    g.add(rib);
  }
}

/** A bearded philosopher's bust with a gilt laurel wreath, on a square pedestal. */
function bust(g: THREE.Group) {
  const m = materials();
  const top = pedestal(g, 1.5, 0.62, m.marble);
  const y = top;
  g.add(
    mesh(
      lathe([
        [0, 0],
        [0.2, 0],
        [0.2, 0.05],
        [0.12, 0.09],
        [0.1, 0.16],
        [0, 0.16],
      ]),
      m.marble,
      0,
      y,
      Z,
    ),
  );
  // a classical bust: broad shoulders cut square, tapering down to the socle
  const chest = mesh(
    lathe([
      [0, 0],
      [0.07, 0],
      [0.15, 0.05],
      [0.25, 0.15],
      [0.31, 0.28],
      [0.34, 0.38],
      [0.32, 0.45],
      [0.2, 0.5],
      [0.09, 0.53],
      [0, 0.53],
    ]),
    m.marble,
    0,
    y + 0.15,
    Z,
  );
  chest.scale.set(1.15, 1, 0.55);
  g.add(chest);
  const hy = y + 0.9;
  g.add(mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.22, 14), m.marble, 0, y + 0.68, Z));
  const head = mesh(new THREE.SphereGeometry(0.19, 24, 18), m.marble, 0, hy, Z);
  head.scale.set(0.86, 1.1, 0.98);
  g.add(head);
  const hair = mesh(new THREE.SphereGeometry(0.198, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), m.marble, 0, hy + 0.01, Z - 0.02);
  hair.scale.set(0.88, 1.1, 1.0);
  g.add(hair);
  const beard = mesh(new THREE.SphereGeometry(0.14, 18, 14), m.marble, 0, hy - 0.13, Z + 0.05);
  beard.scale.set(0.95, 1.05, 0.75);
  g.add(beard);
  const moustache = mesh(new THREE.TorusGeometry(0.05, 0.016, 6, 14, Math.PI), m.marble, 0, hy - 0.09, Z + 0.15);
  g.add(moustache);
  g.add(mesh(new THREE.BoxGeometry(0.04, 0.09, 0.07), m.marble, 0, hy + 0.0, Z + 0.17));
  for (const sx of [-1, 1]) g.add(mesh(new THREE.SphereGeometry(0.04, 8, 6), m.marble, sx * 0.165, hy, Z));
  const wreath = mesh(new THREE.TorusGeometry(0.175, 0.025, 6, 28), m.gilt, 0, hy + 0.08, Z - 0.01);
  wreath.rotation.x = Math.PI / 2 - 0.25;
  g.add(wreath);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const leaf = mesh(new THREE.SphereGeometry(0.035, 6, 4), m.gilt, Math.cos(a) * 0.175, hy + 0.08 + Math.sin(a) * 0.04, Z - 0.01 + Math.sin(a) * 0.175);
    leaf.scale.set(1, 0.45, 1.6);
    leaf.rotation.y = -a;
    g.add(leaf);
  }
}

/** A robed muse holding an open book, on a low plinth. */
function muse(g: THREE.Group) {
  const m = materials();
  const y = pedestal(g, 0.62, 0.8, m.marble);
  const robeGeo = lathe(
    [
      [0, 0],
      [0.34, 0],
      [0.33, 0.12],
      [0.28, 0.55],
      [0.21, 0.95],
      [0.17, 1.07],
      [0.2, 1.27],
      [0.21, 1.4],
      [0.15, 1.5],
      [0.06, 1.56],
      [0, 1.57],
    ],
    48,
  );
  // deep folds falling from the waist
  const p = robeGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const yy = p.getY(i);
    const z = p.getZ(i);
    const a = Math.atan2(z, x);
    const k = 1 + 0.08 * Math.sin(a * 9) * Math.max(0, 1 - yy / 1.1);
    p.setXYZ(i, x * k, yy, z * k * 0.78);
  }
  robeGeo.computeVertexNormals();
  g.add(mesh(robeGeo, m.marble, 0, y, Z));
  // a sash across the chest
  const sash = mesh(new THREE.TorusGeometry(0.2, 0.03, 6, 24), m.marble, 0, y + 1.3, Z);
  sash.rotation.set(Math.PI / 2, 0.5, 0);
  sash.scale.set(1, 0.8, 1);
  g.add(sash);
  const hy = y + 1.72;
  g.add(mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.16, 12), m.marble, 0, y + 1.6, Z));
  const head = mesh(new THREE.SphereGeometry(0.12, 22, 16), m.marble, 0, hy, Z + 0.01);
  head.scale.set(0.9, 1.1, 1);
  head.rotation.x = 0.25;
  g.add(head);
  g.add(mesh(new THREE.SphereGeometry(0.075, 12, 10), m.marble, 0, hy + 0.04, Z - 0.1));
  const hair = mesh(new THREE.SphereGeometry(0.125, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), m.marble, 0, hy + 0.01, Z - 0.005);
  g.add(hair);
  // arms bent to hold the book before her
  const book = new THREE.Vector3(0, y + 1.2, Z + 0.26);
  for (const sx of [-1, 1]) {
    const sh = new THREE.Vector3(sx * 0.21, y + 1.42, Z);
    const el = new THREE.Vector3(sx * 0.25, y + 1.12, Z + 0.05);
    const hand = new THREE.Vector3(sx * 0.13, y + 1.2, Z + 0.24);
    g.add(limb(sh, el, 0.055, m.marble), limb(el, hand, 0.045, m.marble));
  }
  for (const sx of [-1, 1]) {
    const page = mesh(new THREE.BoxGeometry(0.16, 0.02, 0.2), m.marble, book.x + sx * 0.08, book.y + 0.03, book.z);
    page.rotation.set(-0.5, 0, -sx * 0.12);
    g.add(page);
  }
}

/** Athena's owl in bronze, perched on a stack of stone books. */
function owl(g: THREE.Group) {
  const m = materials();
  let y = pedestal(g, 1.35, 0.62, m.stone);
  const stack: [number, number, number, number][] = [
    [0.56, 0.11, 0.4, 0.05],
    [0.5, 0.1, 0.36, -0.12],
    [0.46, 0.09, 0.33, 0.18],
  ];
  for (const [w, h, d, rot] of stack) {
    const b = mesh(new THREE.BoxGeometry(w, h, d), m.marble, 0, y + h / 2, Z);
    b.rotation.y = rot;
    g.add(b);
    const spine = mesh(new THREE.BoxGeometry(w + 0.01, h * 0.5, 0.01), m.gilt, 0, y + h / 2, Z);
    spine.rotation.y = rot;
    spine.position.add(new THREE.Vector3(Math.sin(rot) * (d / 2), 0, Math.cos(rot) * (d / 2)));
    g.add(spine);
    y += h;
  }
  const by = y + 0.34;
  const body = mesh(new THREE.SphereGeometry(0.25, 24, 18), m.bronze, 0, by, Z);
  body.scale.set(1, 1.35, 0.9);
  g.add(body);
  const breast = mesh(new THREE.SphereGeometry(0.2, 18, 14), m.gilt, 0, by - 0.02, Z + 0.07);
  breast.scale.set(0.9, 1.3, 0.75);
  g.add(breast);
  for (const sx of [-1, 1]) {
    const wing = mesh(new THREE.SphereGeometry(0.2, 16, 12), m.bronze, sx * 0.2, by + 0.02, Z - 0.02);
    wing.scale.set(0.35, 1.2, 0.85);
    wing.rotation.z = sx * 0.12;
    g.add(wing);
    g.add(mesh(new THREE.SphereGeometry(0.045, 8, 6), m.gilt, sx * 0.08, y + 0.03, Z + 0.12));
  }
  const tail = mesh(new THREE.ConeGeometry(0.12, 0.25, 10), m.bronze, 0, by - 0.36, Z - 0.16);
  tail.rotation.x = 2.6;
  g.add(tail);
  const hy = by + 0.43;
  const head = mesh(new THREE.SphereGeometry(0.2, 22, 16), m.bronze, 0, hy, Z);
  head.scale.set(1.18, 0.92, 0.95);
  g.add(head);
  for (const sx of [-1, 1]) {
    const tuft = mesh(new THREE.ConeGeometry(0.05, 0.16, 8), m.bronze, sx * 0.15, hy + 0.2, Z - 0.02);
    tuft.rotation.z = -sx * 0.45;
    g.add(tuft);
    const disc = mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.03, 20), m.gilt, sx * 0.085, hy + 0.01, Z + 0.16);
    disc.rotation.x = Math.PI / 2;
    g.add(disc);
    g.add(mesh(new THREE.SphereGeometry(0.035, 10, 8), m.dark, sx * 0.085, hy + 0.01, Z + 0.18));
  }
  const beak = mesh(new THREE.ConeGeometry(0.03, 0.09, 8), m.gilt, 0, hy - 0.06, Z + 0.19);
  beak.rotation.x = Math.PI + 0.5;
  g.add(beak);
}

/** A brass armillary sphere: rings for the equator, the ecliptic and the colures, around a little earth. */
function armillary(g: THREE.Group) {
  const m = materials();
  const y = pedestal(g, 1.2, 0.6, m.stone, true);
  g.add(
    mesh(
      lathe([
        [0, 0],
        [0.22, 0],
        [0.22, 0.05],
        [0.12, 0.1],
        [0.05, 0.16],
        [0.04, 0.55],
        [0.07, 0.6],
        [0, 0.6],
      ]),
      m.bronze,
      0,
      y,
      Z,
    ),
  );
  const c = new THREE.Vector3(0, y + 1.05, Z);
  const R = 0.42;
  const ring = (r: number, tube: number, mat: THREE.Material, rx: number, ry: number, rz: number) => {
    const t = mesh(new THREE.TorusGeometry(r, tube, 8, 64), mat, c.x, c.y, c.z);
    t.rotation.set(rx, ry, rz);
    g.add(t);
  };
  // the meridian, held by the stand, and the horizon
  ring(R + 0.05, 0.022, m.bronze, 0, 0, 0);
  ring(R + 0.05, 0.018, m.bronze, Math.PI / 2, 0, 0);
  // the sphere itself, tilted on its axis
  const tilt = 0.41;
  const inner = new THREE.Group();
  inner.position.copy(c);
  inner.rotation.z = tilt;
  g.add(inner);
  const add = (r: number, tube: number, mat: THREE.Material, rx: number, ry: number) => {
    const t = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 8, 64), mat);
    t.rotation.set(rx, ry, 0);
    inner.add(t);
  };
  add(R, 0.016, m.gilt, Math.PI / 2, 0);
  add(R, 0.014, m.bronze, 0, 0);
  add(R, 0.014, m.bronze, 0, Math.PI / 2);
  const ecl = new THREE.Mesh(new THREE.TorusGeometry(R, 0.028, 8, 64), m.gilt);
  ecl.rotation.set(Math.PI / 2 + 0.41, 0, 0);
  inner.add(ecl);
  const axis = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 2 * R + 0.3, 8), m.bronze);
  inner.add(axis);
  const earth = new THREE.Mesh(new THREE.SphereGeometry(0.09, 20, 14), new THREE.MeshStandardMaterial({ color: "#2d4a6a", roughness: 0.5 }));
  inner.add(earth);
  // the stand's arms up to the meridian
  g.add(mesh(new THREE.BoxGeometry(0.04, 0.06, 0.04), m.bronze, 0, y + 0.6, Z));
  g.add(limb(new THREE.Vector3(0, y + 0.58, Z), new THREE.Vector3(0, c.y - R - 0.05, Z), 0.02, m.bronze));
}

/** A tall amphora in terracotta and black glaze, with a gilt band, on a round pedestal. */
function amphora(g: THREE.Group) {
  const m = materials();
  const y = pedestal(g, 1.05, 0.62, m.marble, true);
  const prof: [number, number][] = [
    [0, 0],
    [0.15, 0],
    [0.16, 0.04],
    [0.08, 0.1],
    [0.1, 0.18],
    [0.25, 0.42],
    [0.3, 0.62],
    [0.28, 0.78],
    [0.2, 0.94],
    [0.11, 1.04],
    [0.095, 1.18],
    [0.15, 1.24],
    [0.14, 1.28],
    [0.08, 1.27],
    [0, 1.2],
  ];
  g.add(mesh(lathe(prof, 40), m.terracotta, 0, y, Z));
  // black-glazed bands round the shoulder and foot
  for (const [r, yy, t] of [
    [0.296, 0.66, 0.07],
    [0.27, 0.48, 0.035],
    [0.13, 0.14, 0.04],
  ] as [number, number, number][]) {
    const band = mesh(new THREE.CylinderGeometry(r + 0.004, r + 0.004, t, 40, 1, true), m.glaze, 0, y + yy, Z);
    g.add(band);
  }
  const gilt = mesh(new THREE.TorusGeometry(0.29, 0.012, 6, 48), m.gilt, 0, y + 0.74, Z);
  gilt.rotation.x = Math.PI / 2;
  g.add(gilt);
  for (const sx of [-1, 1]) {
    const handle = mesh(new THREE.TorusGeometry(0.12, 0.022, 8, 20, Math.PI * 1.15), m.glaze, sx * 0.16, y + 1.03, Z);
    handle.rotation.z = sx > 0 ? -0.6 : Math.PI + 0.6 - Math.PI * 0.15;
    g.add(handle);
  }
}

const KINDS = [bust, muse, owl, armillary, amphora];

/** The m-th sculpture of the arcade, in its niche. */
export function makeStatue(m: number) {
  const g = new THREE.Group();
  niche(g, 3.0);
  KINDS[((m % KINDS.length) + KINDS.length) % KINDS.length](g);
  return g;
}
