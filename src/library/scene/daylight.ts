/*
 * The light of the room through the day, following the reader's own clock:
 * a pink winter dawn, bright afternoon sun, an orange sunset, a blue dusk and
 * a lamplit night. Between these moments the light blends smoothly.
 */
import * as THREE from "three";

export type Daylight = {
  /** The sun through the great window. */
  key: THREE.Color;
  keyI: number;
  ambientI: number;
  hemi: THREE.Color;
  hemiI: number;
  fillI: number;
  /** Tint of the snowy view outside and of the leaded glass. */
  sky: THREE.Color;
  glass: THREE.Color;
  /** How bright the room's own lamps are, and the sunbeam's strength and colour. */
  lamps: number;
  beam: number;
  beamColor: THREE.Color;
  exposure: number;
};

type Stop = { h: number; v: Daylight };

const c = (hex: string) => new THREE.Color(hex);
const rgb = (r: number, g: number, b: number) => new THREE.Color(r, g, b);

const NIGHT: Daylight = {
  key: c("#9fb6ff"),
  keyI: 0.35,
  ambientI: 0.28,
  hemi: c("#b9c6ff"),
  hemiI: 0.5,
  fillI: 0.15,
  sky: rgb(0.06, 0.08, 0.2),
  glass: rgb(0.2, 0.24, 0.44),
  lamps: 1.45,
  beam: 0,
  beamColor: rgb(0.6, 0.7, 1),
  exposure: 1.05,
};
const DAWN: Daylight = {
  key: c("#ff9f8c"),
  keyI: 1.25,
  ambientI: 0.42,
  hemi: c("#f4d8d0"),
  hemiI: 0.72,
  fillI: 0.38,
  sky: rgb(1.08, 0.7, 0.86),
  glass: rgb(1.12, 0.76, 0.8),
  lamps: 1.2,
  beam: 0.75,
  beamColor: rgb(1.0, 0.58, 0.62),
  exposure: 1.0,
};
const DAY: Daylight = {
  key: c("#ffbf73"),
  keyI: 2.2,
  ambientI: 0.55,
  hemi: c("#fff1da"),
  hemiI: 0.92,
  fillI: 0.55,
  sky: rgb(1.25, 1.1, 0.9),
  glass: rgb(1.15, 1.0, 0.8),
  lamps: 1,
  beam: 1,
  beamColor: rgb(1.0, 0.72, 0.4),
  exposure: 0.95,
};
const SUNSET: Daylight = {
  key: c("#ff8a3d"),
  keyI: 1.9,
  ambientI: 0.45,
  hemi: c("#ffc79a"),
  hemiI: 0.78,
  fillI: 0.4,
  sky: rgb(1.4, 0.74, 0.45),
  glass: rgb(1.25, 0.8, 0.52),
  lamps: 1.2,
  beam: 1.25,
  beamColor: rgb(1.0, 0.5, 0.22),
  exposure: 0.98,
};
const DUSK: Daylight = {
  key: c("#8f8fd8"),
  keyI: 0.6,
  ambientI: 0.34,
  hemi: c("#c2b8f0"),
  hemiI: 0.6,
  fillI: 0.25,
  sky: rgb(0.34, 0.26, 0.58),
  glass: rgb(0.52, 0.44, 0.7),
  lamps: 1.35,
  beam: 0.2,
  beamColor: rgb(0.8, 0.55, 0.7),
  exposure: 1.03,
};

/** Winter hours: a late sunrise and an early sunset. */
const STOPS: Stop[] = [
  { h: 0, v: NIGHT },
  { h: 6, v: NIGHT },
  { h: 7.5, v: DAWN },
  { h: 9.5, v: DAY },
  { h: 15, v: DAY },
  { h: 16.75, v: SUNSET },
  { h: 18, v: DUSK },
  { h: 19.25, v: NIGHT },
  { h: 24, v: NIGHT },
];

function mix(a: Daylight, b: Daylight, k: number): Daylight {
  const n = (x: number, y: number) => x + (y - x) * k;
  const col = (x: THREE.Color, y: THREE.Color) => x.clone().lerp(y, k);
  return {
    key: col(a.key, b.key),
    keyI: n(a.keyI, b.keyI),
    ambientI: n(a.ambientI, b.ambientI),
    hemi: col(a.hemi, b.hemi),
    hemiI: n(a.hemiI, b.hemiI),
    fillI: n(a.fillI, b.fillI),
    sky: col(a.sky, b.sky),
    glass: col(a.glass, b.glass),
    lamps: n(a.lamps, b.lamps),
    beam: n(a.beam, b.beam),
    beamColor: col(a.beamColor, b.beamColor),
    exposure: n(a.exposure, b.exposure),
  };
}

/** The light at a time of day, in hours from midnight (0–24). */
export function daylightAt(hours: number): Daylight {
  const h = ((hours % 24) + 24) % 24;
  for (let i = 1; i < STOPS.length; i++) {
    const a = STOPS[i - 1];
    const b = STOPS[i];
    if (h <= b.h) {
      const k = b.h === a.h ? 0 : (h - a.h) / (b.h - a.h);
      return mix(a.v, b.v, k * k * (3 - 2 * k));
    }
  }
  return NIGHT;
}

export const NIGHT_LIGHT = NIGHT;

/** The reader's local time in hours, or a time given in the address (?time=17.5) for previews. */
export function localHours(now = new Date()) {
  const forced = Number(new URLSearchParams(window.location.search).get("time"));
  if (new URLSearchParams(window.location.search).has("time") && Number.isFinite(forced)) return forced;
  return now.getHours() + now.getMinutes() / 60;
}
