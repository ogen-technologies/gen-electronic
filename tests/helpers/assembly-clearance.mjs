import { Euler, MathUtils, Vector3 } from "three";

// Measure the lowest of all eight PCB corners in the plate's own frame.
export function plateClearance(project, id) {
  const a = project.assembly;
  const m = a.mounts.find((mount) => mount.id === id);
  const b =
    m.designId === a.active
      ? project.board
      : a.designs.find((d) => d.id === m.designId).board;
  const plate = a.parts.find((part) => part.id === m.parentId).features[0];
  const { x, y, z } = m.rotation;
  const turn = new Euler(...[x, y, z].map(MathUtils.degToRad), "ZYX");
  let lowest = Infinity;
  for (const dx of [-b.width / 2, b.width / 2])
    for (const dy of [-b.height / 2, b.height / 2])
      for (const dz of [-b.thickness, 0])
        lowest = Math.min(lowest, new Vector3(dx, dy, dz).applyEuler(turn).z);
  return m.position.z + lowest - (plate.base + plate.depth);
}
