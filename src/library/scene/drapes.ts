import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/** Pleated velvet gathered at brass tiebacks, hung clear of the pointed arch. */
export function drapes(index: number) {
  const root = new THREE.Group();
  const velvet = new THREE.MeshStandardMaterial({
    color: ["#852336", "#16574c", "#253e69"][index % 3], roughness: 0.82, side: THREE.DoubleSide,
  });
  const gold = new THREE.MeshStandardMaterial({ color: "#e9af58", metalness: 0.32, roughness: 0.4 });
  const trim: THREE.BufferGeometry[] = [];
  const panels: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const panel = new THREE.PlaneGeometry(1, 1, 32, 32);
    const pos = panel.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const u = pos.getX(i) + 0.5;
      const t = pos.getY(i) + 0.5;
      const width = 0.25 + 0.48 * Math.pow(Math.abs(t - 0.29) / 0.71, 1.5) + 0.29 * Math.max(0, 1 - t / 0.29);
      const pleat = Math.cos(8 * Math.PI * u + 0.45 * Math.sin(t * 7));
      pos.setXYZ(i, side * (1.96 - u * width), 1.05 + t * 5.05 + 0.05 * pleat * (1 - t), 0.37 + width * (0.18 + 0.13 * pleat));
    }
    panel.computeVertexNormals();
    panels.push(panel);
    trim.push(new THREE.CylinderGeometry(0.19, 0.175, 0.105, 18).scale(1, 1, 0.7).translate(side * 1.83, 2.52, 0.43));
    trim.push(new THREE.CylinderGeometry(0.015, 0.015, 0.32, 6).translate(side * 1.73, 2.36, 0.55));
    trim.push(new THREE.CylinderGeometry(0.028, 0.075, 0.18, 12).translate(side * 1.73, 2.15, 0.55));
    trim.push(new THREE.CylinderGeometry(0.036, 0.036, 0.86, 12).rotateZ(Math.PI / 2).translate(side * 1.59, 6.12, 0.47));
    trim.push(new THREE.SphereGeometry(0.085, 12, 8).translate(side * 1.16, 6.12, 0.47));
  }
  root.add(new THREE.Mesh(mergeGeometries(panels)!, velvet), new THREE.Mesh(mergeGeometries(trim)!, gold));
  return root;
}
