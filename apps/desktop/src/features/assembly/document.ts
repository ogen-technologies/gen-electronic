import type {
  MachineAssembly,
  ProjectSnapshot,
  Vector3,
} from "../../../../../packages/contracts";
export const origin = (): Vector3 => ({ x: 0, y: 0, z: 0 });

export function assembly(p: ProjectSnapshot): MachineAssembly {
  return (
    p.assembly ?? {
      plant: null,
      qualification: null,
      active: "main",
      activeName: p.name,
      designs: [],
      mounts: [
        {
          id: "main",
          designId: "main",
          name: p.name,
          position: origin(),
          rotation: origin(),
          parentId: null,
          program: null,
        },
      ],
      wires: [],
      parts: [],
    }
  );
}
