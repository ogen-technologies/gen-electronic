import * as T from "three";
import { orientation } from "./pose.ts";
import { STLExporter } from "three/addons/exporters/STLExporter.js";
import type { Vector3, WorldObject } from "../../../../../packages/contracts";

export const solidLabels = {
  box: "Pavé",
  cylinder: "Cylindre",
  sphere: "Ellipsoïde",
  wedge: "Prisme triangulaire",
  tube: "Tube",
};
export function printable(kind?: string) {
  return !!kind && Object.hasOwn(solidLabels, kind);
}

// The viewport and STL writer use exactly the same closed, centred mesh.
export function primitiveGeometry(
  kind: string,
  size: Vector3,
): T.BufferGeometry {
  let geometry: T.BufferGeometry;
  if (kind === "cylinder") geometry = new T.CylinderGeometry(0.5, 0.5, 1, 48);
  else if (kind === "sphere") geometry = new T.SphereGeometry(0.5, 32, 24);
  else if (kind === "tube" || kind === "wedge") {
    const shape = new T.Shape();
    if (kind === "tube") {
      shape.absarc(0, 0, 0.5, 0, 2 * Math.PI, false);
      const bore = new T.Path();
      bore.absarc(0, 0, 0.35, 0, 2 * Math.PI, true);
      shape.holes.push(bore);
    } else {
      shape.moveTo(-0.5, -0.5);
      shape.lineTo(0.5, -0.5);
      shape.lineTo(-0.5, 0.5);
      shape.closePath();
    }
    geometry = new T.ExtrudeGeometry(shape, {
      depth: 1,
      bevelEnabled: false,
      curveSegments: 24,
    });
    geometry.translate(0, 0, -0.5);
    if (kind === "tube") geometry.rotateX(-Math.PI / 2);
  } else geometry = new T.BoxGeometry(1, 1, 1);
  return geometry.scale(size.x, size.y, size.z);
}
export function printableStl(objects: WorldObject[]): ArrayBuffer {
  const assembly = new T.Group();
  for (const o of objects.filter((o) => printable(o.kind))) {
    const mesh = new T.Mesh(primitiveGeometry(o.kind, o.size));
    mesh.position.set(o.position.x, o.position.y, o.position.z);
    mesh.rotation.copy(orientation(o));
    assembly.add(mesh);
  }
  if (!assembly.children.length)
    throw Error("Sélectionnez une forme à imprimer.");
  assembly.scale.setScalar(1000);
  assembly.rotation.x = Math.PI / 2; // Y-up metres to Z-up millimetres
  assembly.updateMatrixWorld(true);
  const bounds = new T.Box3().setFromObject(assembly, true);
  assembly.position.z = -bounds.min.z;
  assembly.updateMatrixWorld(true);
  try {
    return new STLExporter().parse(assembly, { binary: true })
      .buffer as ArrayBuffer;
  } finally {
    for (const obj of assembly.children) {
      const mesh = obj as T.Mesh<T.BufferGeometry, T.Material>;
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
