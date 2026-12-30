import type {
  ComponentDefinition,
  PadGeometry,
  PinDefinition,
} from "../../../../../packages/contracts";

// Match the domain fallback for frozen projects without per-pad profiles.
export function padGeometry(
  def: ComponentDefinition,
  pin: PinDefinition,
): PadGeometry {
  if (pin.pad) return pin.pad;
  const smd = def.id.endsWith("-smd") || def.id === "shunt";
  return {
    shape: smd ? "rect" : "circle",
    width: 1.7,
    height: 1.7,
    drill: smd ? null : 0.8,
  };
}

export function bodyBounds(def: ComponentDefinition) {
  let top = -def.depth / 2;
  if (def.package?.family === "devkitc-v4") {
    const mm = (key: string) =>
      def.package!.data.find((d) => d.quantity === key && d.unit === "mm")
        ?.nominal;
    const length = mm("Longueur du PCB"),
      offset = mm("Déport de l’antenne");
    if (length != null && offset != null)
      top = Math.min(top, -length / 2 - offset);
  }
  return {
    x: -def.width / 2,
    y: top,
    width: def.width,
    height: def.depth / 2 - top,
  };
}

// Keep in sync with pcb::antenna_keepout. The antenna sits beyond the
// symmetric carrier PCB. Its offset is measured from the footprint origin.
export function antennaBounds(def: ComponentDefinition) {
  if (def.package?.family !== "devkitc-v4") return null;
  return { x: -9, y: bodyBounds(def).y, width: 18, height: 10 };
}
