import type {
  Point,
  Vector3,
  ProjectSnapshot,
  ProjectCommand,
  WorldScene,
  WorldObject,
} from "../../../../packages/contracts";
export type SolidAngles = Pick<WorldObject, "rotation" | "tiltX" | "tiltZ">;
import { assembly } from "../features/assembly/document.ts";

type Destinations<T> = Record<string, T>;
type AssemblyMove = {
  space: "assembly";
  positions: Destinations<Vector3>;
  rotations?: Destinations<Vector3>;
  parents: Record<string, string | null>;
};
export type WorldMove = {
  space: "world";
  positions: Destinations<Vector3>;
  rotations?: Destinations<SolidAngles>;
  heights?: Destinations<number>;
};
type DeviceMove = {
  space: "device";
  positions: Destinations<Vector3>;
  yaw?: Destinations<number>;
  pitch?: Destinations<number>;
};
export type EntityMove =
  | {
      space: "pcb";
      positions: Destinations<Point>;
      rotations?: Destinations<number>;
    }
  | { space: "schematic"; positions: Destinations<Point> }
  | AssemblyMove
  | WorldMove
  | DeviceMove;
export type PendingMove = EntityMove & {
  token: number;
  documentEpoch: number;
  projectId: string;
  designId?: string;
};

export function movedAssembly(project: ProjectSnapshot, move: AssemblyMove) {
  const data = assembly(project);
  const patch = <
    T extends { id: string; position: Vector3; rotation: Vector3 },
  >(
    item: T,
  ) =>
    Object.hasOwn(move.positions, item.id)
      ? {
          ...item,
          position: move.positions[item.id]!,
          rotation: move.rotations?.[item.id] ?? item.rotation,
        }
      : item;
  return {
    ...data,
    mounts: data.mounts.map(patch),
    parts: data.parts.map(patch),
  };
}

function movedWorld(
  world: WorldScene,
  move: WorldMove | DeviceMove,
): WorldScene {
  if (move.space === "device") {
    const placements = { ...world.placements };
    for (const [id, position] of Object.entries(move.positions)) {
      const placement = placements[id];
      if (placement)
        placements[id] = {
          ...placement,
          position,
          yaw: move.yaw?.[id] ?? placement.yaw,
          pitch: move.pitch?.[id] ?? placement.pitch,
        };
    }
    return { ...world, placements };
  }
  return {
    ...world,
    objects: world.objects.map((o) => {
      if (!Object.hasOwn(move.positions, o.id)) return o;
      const height = move.heights?.[o.id];
      return {
        ...o,
        position: move.positions[o.id]!,
        ...move.rotations?.[o.id],
        size: height === undefined ? o.size : { ...o.size, y: height },
      };
    }),
  };
}

export function movedComponents(
  components: ProjectSnapshot["components"],
  move: Extract<EntityMove, { space: "pcb" }>,
) {
  return components.map((c) =>
    Object.hasOwn(move.positions, c.id)
      ? {
          ...c,
          position: move.positions[c.id]!,
          rotation: move.rotations?.[c.id] ?? c.rotation,
        }
      : c,
  );
}

// Revision and history belong to Rust. Outstanding absolute destinations are
// composed in input order so that acknowledgements cannot rewind a newer drag.
export function presentProject(
  project: ProjectSnapshot,
  moves: readonly PendingMove[],
  epoch: number,
): ProjectSnapshot {
  let result = project;
  for (const move of moves) {
    if (
      move.documentEpoch !== epoch ||
      move.projectId !== project.id ||
      (move.designId !== undefined &&
        move.designId !== (project.assembly?.active ?? "main"))
    )
      continue;
    if (move.space === "pcb") {
      result = {
        ...result,
        components: movedComponents(result.components, move),
      };
    } else if (move.space === "schematic") {
      result = {
        ...result,
        schematic: Object.fromEntries(
          Object.entries(result.schematic).map(([id, placement]) => [
            id,
            Object.hasOwn(move.positions, id)
              ? { ...placement, position: move.positions[id]! }
              : placement,
          ]),
        ),
      };
    } else if (move.space === "assembly") {
      result = { ...result, assembly: movedAssembly(result, move) };
    } else if (result.world) {
      result = { ...result, world: movedWorld(result.world, move) };
    }
  }
  return result;
}

export function movementCommands(
  project: ProjectSnapshot,
  move: EntityMove,
): ProjectCommand[] {
  const ids = Object.keys(move.positions);
  if (move.space === "assembly") {
    const a = assembly(project);
    const items = new Map(
      [...a.mounts, ...a.parts].map((item) => [item.id, item]),
    );
    if (
      ids.some(
        (id) => !items.has(id) || items.get(id)!.parentId !== move.parents[id],
      )
    )
      throw Error(
        "Le support de l’élément a changé. Reprenez la transformation.",
      );
    return [{ type: "setAssembly", assembly: movedAssembly(project, move) }];
  }
  if (move.space === "world" || move.space === "device") {
    const world = project.world;
    if (
      !world ||
      ids.some((id) =>
        move.space === "device"
          ? !Object.hasOwn(world.placements, id)
          : !world.objects.some((o) => o.id === id),
      )
    )
      throw Error("Un objet déplacé n’existe plus dans cette scène.");
    return [{ type: "setWorld", world: movedWorld(world, move) }];
  }
  return Object.entries(move.positions).map(([id, position]) => {
    const rotation = move.space === "pcb" ? move.rotations?.[id] : undefined;
    if (rotation !== undefined)
      return { type: "setComponentPose", id, position, rotation };
    return {
      type: move.space === "pcb" ? "moveComponent" : "moveSymbol",
      id,
      x: position.x,
      y: position.y,
    };
  });
}
