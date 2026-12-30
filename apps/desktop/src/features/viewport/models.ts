import { antennaBounds, bodyBounds, padGeometry } from "./footprint.ts";
import { landGeometry } from "./pcb-mesh.ts";
import { buildPackage } from "./package-shapes.ts";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { catalogModel } from "./catalog-models.ts";
import type {
  ComponentDefinition,
  ComponentInstance,
  Point,
} from "../../../../../packages/contracts";

const gold = "#d4b470";
export function mesh(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
export function material(color: string, metalness = 0, roughness = 0.65) {
  const m = new THREE.MeshStandardMaterial({ color, metalness, roughness });
  m.userData.baseColor = color;
  return m;
}
export function box(
  w: number,
  h: number,
  d: number,
  m: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
) {
  return mesh(new THREE.BoxGeometry(w, h, d), m, x, y, z);
}
function cylinder(
  radius: number,
  h: number,
  m: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
) {
  return mesh(new THREE.CylinderGeometry(radius, radius, h, 12), m, x, y, z);
}
export function label(
  text: string,
  width: number,
  color = "#d5dfdc",
  size = 38,
) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  ctx.font = `600 ${size / 2}px sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = color;
  ctx.fillText(text, 256, 32);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  const mat = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
  const plane = mesh(new THREE.PlaneGeometry(width, width / 8), mat);
  plane.rotation.x = -Math.PI / 2;
  plane.castShadow = false;
  plane.receiveShadow = false;
  return plane;
}

export function partModel(
  d: ComponentDefinition,
  c: ComponentInstance,
  labelFactory: typeof label = label,
  mark?: Point | null,
) {
  const makeLabel: typeof label = (text, width, color, size) => {
    const item = labelFactory(text, width, color, size);
    item.rotation.x = -Math.PI / 2;
    item.userData.genLabel = { text, width, color: color ?? "#d5dfdc" };
    return item;
  };
  const g = new THREE.Group();
  g.userData.componentId = c.id;
  const smd =
    d.pins.length > 0 && d.pins.every((p) => padGeometry(d, p).drill == null);
  const dark = material("#25312f"),
    silver = material("#b5bfc3", 0.8, 0.28),
    body = material(d.color);
  const surfaces: THREE.MeshStandardMaterial[] = [body];
  const add = (object: THREE.Object3D) => {
    g.add(object);
    return object;
  };
  const lead = material("#b3b8ae", 0.8, 0.3),
    padMat = material(gold, 0.75, 0.34);
  for (const pin of d.pins) {
    const land = padGeometry(d, pin);
    const pad = mesh(landGeometry(land), padMat, pin.x, 0.06, pin.y);
    pad.rotation.x = -Math.PI / 2;
    pad.userData.pin = { componentId: c.id, pinId: pin.id };
    add(pad);
    if (land.drill == null) continue;
    if (
      !["dip", "axial-resistor", "axial-diode", "pin-header"].includes(
        d.package?.family ?? "",
      )
    )
      add(
        cylinder(
          Math.min(0.23, land.drill * 0.38),
          2.2,
          lead,
          pin.x,
          0.65,
          pin.y,
        ),
      );
  }
  if (!buildPackage(g,d,c,body,silver,dark)) switch (d.kind) {
    case "resistor":
    case "diode":
    case "zener":
    case "tvs":
    case "thermistor": {
      if (d.id === "resistor-power" || d.id.startsWith("power-")) {
        add(box(d.width, d.height, d.depth, body, 0, d.height / 2 + 0.5));
        const t = makeLabel(
          `${Math.round(c.values.resistance ?? 12)} Ω  /  ${c.values.ratedPower ?? 25} W`,
          15,
          "#68675e",
          46,
        );
        t.position.y = d.height + 0.55;
        add(t);
      } else if (d.kind === "thermistor") {
        const disc = mesh(new THREE.SphereGeometry(2, 12, 8), body, 0, 3.5);
        disc.scale.set(1, 1, 0.45);
        add(disc);
      } else if (smd || d.id === "shunt") {
        add(box(d.width, d.height, d.depth, body, 0, d.height / 2 + 0.2));
        add(box(0.6, 0.65, d.depth, silver, -d.width / 2, 0.7));
        add(box(0.6, 0.65, d.depth, silver, d.width / 2, 0.7));
      } else {
        const tube = cylinder(d.depth / 2, d.width, body, 0, 2.1);
        tube.rotation.z = Math.PI / 2;
        add(tube);
        const bandColors =
          d.kind === "diode" || d.kind === "zener"
            ? ["#c8cecb"]
            : ["#775242", "#292d2b", "#cf8b43", "#bda25a"];
        bandColors.forEach((color, i) => {
          const band = cylinder(
            d.depth / 2 + 0.025,
            0.48,
            material(color),
            -d.width / 2 + 1 + (i * (d.width - 2)) / (bandColors.length || 1),
            2.1,
          );
          band.rotation.z = Math.PI / 2;
          add(band);
        });
      }
      if (smd) break;
      const wire = cylinder(
        0.2,
        Math.abs((d.pins[1]?.x ?? 3) - (d.pins[0]?.x ?? -3)),
        lead,
        0,
        1.8,
      );
      wire.rotation.z = Math.PI / 2;
      add(wire);
      break;
    }
    case "capacitor": {
      if (d.id.startsWith("electrolytic")) {
        const shell = material("#283338", 0.25, 0.48);
        surfaces.push(shell);
        add(
          cylinder(
            Math.min(d.width, d.depth) / 2,
            d.height,
            shell,
            0,
            d.height / 2 + 0.5,
          ),
        );
        add(
          cylinder(
            Math.min(d.width, d.depth) / 2 - 0.15,
            0.15,
            silver,
            0,
            d.height + 0.55,
          ),
        );
        add(box(3.5, 0.05, 0.12, dark, 0, d.height + 0.65));
        add(box(0.12, 0.05, 3.5, dark, 0, d.height + 0.65));
        add(
          box(
            0.75,
            7,
            0.12,
            material("#9fb9b7"),
            0,
            d.height / 2 + 0.5,
            Math.min(d.width, d.depth) / 2,
          ),
        );
      } else {
        const ceramic = mesh(new THREE.SphereGeometry(2.2, 12, 8), body, 0, 3);
        ceramic.scale.set(1, 1, 0.4);
        add(ceramic);
      }
      break;
    }
    case "led": {
      const plastic = new THREE.MeshPhysicalMaterial({
        color: d.color,
        roughness: 0.22,
        transparent: true,
        opacity: 0.88,
        metalness: 0,
        emissive: d.color,
        emissiveIntensity: 0.06,
      });
      plastic.userData.led = true;
      plastic.userData.baseColor = d.color;
      surfaces.push(plastic);
      const flange = Math.min(d.width, d.depth) / 2;
      const lens = flange * 0.88;
      const base = d.package?.standoffMm ?? 0.5;
      const shoulder = base + d.height - lens;
      add(
        cylinder(
          lens,
          shoulder - base - 0.7,
          plastic,
          0,
          (shoulder + base + 0.7) / 2,
        ),
      );
      add(
        mesh(
          new THREE.SphereGeometry(
            lens,
            16,
            10,
            0,
            Math.PI * 2,
            0,
            Math.PI / 2,
          ),
          plastic,
          0,
          shoulder,
        ),
      );
      add(cylinder(flange, 0.7, plastic, 0, base + 0.35));
      break;
    }
    case "fuse": {
      const glass = new THREE.MeshPhysicalMaterial({
        color: "#bcd0c9",
        transparent: true,
        opacity: 0.22,
        roughness: 0.12,
        metalness: 0.05,
        depthWrite: false,
      });
      const tube = cylinder(2.5, 17, glass, 0, 4);
      tube.rotation.z = Math.PI / 2;
      add(tube);
      for (const x of [-9, 9]) {
        const cap = cylinder(2.6, 4, silver, x, 4);
        cap.rotation.z = Math.PI / 2;
        add(cap);
        add(box(2, 3, 5, silver, x, 1.7));
      }
      const filament = cylinder(0.14, 15, material("#e2c980", 0.7, 0.3), 0, 4);
      filament.rotation.z = Math.PI / 2;
      filament.userData.filament = true;
      add(filament);
      break;
    }
    case "mosfet": {
      add(box(10, 9, 3.3, body, 0, 6, 0));
      const shape = new THREE.Shape();
      shape.moveTo(-5, 1);
      shape.lineTo(5, 1);
      shape.lineTo(5, 16);
      shape.lineTo(-5, 16);
      shape.closePath();
      const hole = new THREE.Path();
      hole.absarc(0, 13, 1.5, 0, Math.PI * 2, true);
      shape.holes.push(hole);
      const metal = mesh(
        new THREE.ExtrudeGeometry(shape, { depth: 0.8, bevelEnabled: false }),
        silver,
        0,
        0,
        d.depth / 2 - 0.8,
      );
      add(metal);
      break;
    }
    case "mcu": {
      if (!d.id.startsWith("esp32-devkit")) {
        add(box(d.width, 1.1, d.depth, body, 0, 2));
        add(
          box(
            Math.min(12, d.width * 0.6),
            Math.max(0.5, d.height - 2),
            Math.min(12, d.depth * 0.5),
            dark,
            0,
            d.height / 2 + 2,
          ),
        );
        break;
      }
      const pcbLength =
        d.package?.data.find(
          (p) => p.quantity === "Longueur du PCB" && p.unit === "mm",
        )?.nominal ?? d.depth;
      const plate = antennaBounds(d) ?? {
        y: bodyBounds(d).y,
        width: 18,
        height: 10,
      };
      const front = plate.y;
      add(
        box(d.width, 1.1, pcbLength, material("#1d4d43", 0.15, 0.65), 0, 3.5),
      );
      for (const x of [-12.7, 12.7]) {
        add(box(2.5, 2.2, 48, dark, x, 1.4));
        for (let i = 0; i < 19; i++)
          add(box(0.65, 5, 0.65, lead, x, 3.6, (i - 9) * 2.54));
      }
      add(box(17, 2.8, 20, silver, 0, 5.5, -9));
      const mark = makeLabel("ESPRESSIF  ·  ESP32", 17, "#596468", 42);
      mark.position.set(0, 6.95, -10);
      add(mark);
      add(
        box(
          plate.width,
          0.35,
          plate.height,
          material("#223633"),
          0,
          4.25,
          front + plate.height / 2,
        ),
      );
      const antenna = material("#c1a776", 0.5, 0.5);
      for (let i = 0; i < 5; i++) {
        add(box(2, 0.12, 7, antenna, -6 + i * 3, 4.5, front + 5));
        if (i < 4)
          add(
            box(
              3,
              0.12,
              0.7,
              antenna,
              -4.5 + i * 3,
              4.5,
              front + (i % 2 ? 2 : 8),
            ),
          );
      }
      add(box(9, 3, 6, silver, 0, 5.3, d.depth / 2 - 3.1));
      add(box(6, 1.8, 0.2, dark, 0, 5.2, d.depth / 2 - 0.1));
      for (const x of [-8, 8]) {
        add(box(4, 1.8, 4, silver, x, 5, 21));
        add(box(2.3, 0.8, 2.3, dark, x, 6.2, 21));
      }
      add(box(5, 1, 5, dark, 0, 4.7, 9));
      for (let i = 0; i < 8; i++)
        add(
          box(
            1.4,
            0.6,
            2,
            material(i % 2 ? "#b6a585" : "#d7d9cc"),
            i % 2 ? -6 : 6,
            4.5,
            -1 + i * 2,
          ),
        );
      break;
    }
    case "inductor": {
      add(cylinder(4, 4, body, 0, 3));
      const coil = new THREE.Mesh(
        new THREE.TorusGeometry(2.5, 0.65, 8, 20),
        material("#c48b42", 0.65, 0.36),
      );
      coil.rotation.x = Math.PI / 2;
      coil.position.y = 5.1;
      add(coil);
      break;
    }
    case "ptc": {
      const disc = mesh(
        new THREE.SphereGeometry(Math.min(d.width, d.height) / 2, 20, 12),
        body,
        0,
        d.height / 2 + 1.2,
      );
      disc.scale.z = 0.3;
      add(disc);
      break;
    }
    case "motor": {
      const radius = Math.min(d.width, d.depth) / 2;
      add(cylinder(radius, d.height * 0.72, silver, 0, d.height * 0.36 + 1));
      add(cylinder(radius * 0.96, 1.5, dark, 0, 1.1));
      add(cylinder(radius * 0.96, 1.2, body, 0, d.height * 0.72 + 1.5));
      const shaft = d.height * 0.28 - 1.6;
      add(cylinder(0.8, shaft, silver, 0, d.height + 0.5 - shaft / 2));
      for (let i = 0; i < 4; i++) {
        const angle = (i * Math.PI) / 2;
        add(
          box(
            2.8,
            0.12,
            1.2,
            dark,
            Math.cos(angle) * radius * 0.6,
            d.height * 0.72 + 2.15,
            Math.sin(angle) * radius * 0.6,
          ),
        );
      }
      break;
    }
    case "source":
    case "source_ac":
    case "current_source":
    case "connector": {
      add(
        box(d.width, d.height - 0.19, d.depth, body, 0, d.height / 2 + 0.405),
      );
      d.pins.forEach((pin) => {
        add(cylinder(1.35, 0.12, silver, pin.x, d.height + 0.37));
        add(box(1.7, 0.07, 0.22, dark, pin.x, d.height + 0.465));
        add(box(2.5, 2, 0.1, dark, pin.x, 2.5, d.depth / 2 - 0.049));
      });
      break;
    }
    case "lcd_parallel":
    case "lcd_i2c":
    case "oled_i2c":
    case "led_matrix":
    case "seven_segment":
    case "world_sensor":
    case "ultrasonic":
    case "laser":
    case "solar_panel":
    case "solar_charger":
    case "pump":
    case "valve":
    case "linear_actuator":
    case "servo":
    case "stepper_driver":
    case "hbridge":
    case "battery":
    case "potentiometer":
    case "switch_spdt":
    case "switch_dpdt":
    case "switch_dpst":
    case "switch_tactile":
    case "switch_dip2":
    case "switch_dip4":
    case "switch_dip8":
    case "switch_rotary3":
    case "switch_rotary6": {
      const detail = catalogModel(d, c, body, silver, dark);
      for (const child of [...detail.children]) add(child);
      g.userData.libraryShape = d.kind;
      break;
    }
    case "switch": {
      if (d.id !== "switch") {
        const detail = catalogModel(d, c, body, silver, dark);
        for (const child of [...detail.children]) add(child);
        break;
      }
      add(box(6, 2, 6, silver, 0, 1.7));
      add(cylinder(1.8, 2.5, dark, 0, 3.8));
      break;
    }
    default:
      add(
        box(
          d.width,
          d.height,
          d.depth,
          body,
          0,
          d.height / 2 + (d.package?.standoffMm ?? 0.5),
        ),
      );
      break;
  }
  if (mark !== null) {
    const reference = makeLabel(
      c.reference,
      mark ? 27 : Math.max(7, d.width),
      "#ebf5dd",
      52,
    );
    if (mark) {
      reference.position.set(mark.x, 0.12, mark.y);
      reference.rotation.set(
        -Math.PI / 2,
        THREE.MathUtils.degToRad(c.rotation),
        0,
        "YXZ",
      );
    } else reference.position.set(0, 0.12, d.depth / 2 + 1.5);
    add(reference);
  }
  g.userData.surfaces = surfaces;
  g.userData.filaments = g.children.filter((child) => child.userData.filament);
  g.userData.sourceMeshes = g.children.filter(
    (child) => child instanceof THREE.Mesh,
  ).length;
  batchOpaqueMeshes(g, new Set(surfaces));
  g.userData.batchedMeshes = g.children.filter(
    (child) => child instanceof THREE.Mesh,
  ).length;
  return g;
}

export function disposeTree(object: THREE.Object3D) {
  const gs = new Set<THREE.BufferGeometry>(),
    ms = new Set<THREE.Material>(),
    ts = new Set<THREE.Texture>();
  object.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) gs.add(m.geometry);
    if (m.material)
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        ms.add(mat);
        const map = (mat as THREE.MeshBasicMaterial).map;
        if (map) ts.add(map);
      }
  });
  gs.forEach((g) => g.dispose());
  ms.forEach((m) => m.dispose());
  ts.forEach((t) => t.dispose());
}

/** Merge static opaque solids per material; keep temperature surfaces and fuse parts independent. */
export function batchOpaqueMeshes(
  root: THREE.Group,
  dynamic = new Set<THREE.Material>(),
) {
  const batches = new Map<string, THREE.Mesh[]>();
  for (const child of [...root.children]) {
    if (
      !(child instanceof THREE.Mesh) ||
      !(child.material instanceof THREE.MeshStandardMaterial) ||
      child.material.transparent ||
      child.userData.filament
    )
      continue;
    const m = child.material;
    const key = dynamic.has(m)
      ? m.uuid
      : [
          m.color.getHex(),
          m.metalness,
          m.roughness,
          m.side,
          m.emissive.getHex(),
          m.emissiveIntensity,
        ].join(":");
    const batch = batches.get(key) ?? [];
    batch.push(child);
    batches.set(key, batch);
  }
  for (const batch of batches.values()) {
    if (batch.length < 2) continue;
    const geometry = batch.map((child) => {
      child.updateMatrix();
      const copy = child.geometry.index
        ? child.geometry.toNonIndexed()
        : child.geometry.clone();
      return copy.applyMatrix4(child.matrix);
    });
    const combined = mergeGeometries(geometry);
    geometry.forEach((g) => g.dispose());
    if (!combined) continue;
    const kept = batch[0]!.material as THREE.Material;
    const discarded = new Set<THREE.Material>();
    for (const child of batch) {
      root.remove(child);
      child.geometry.dispose();
      if (child.material !== kept)
        discarded.add(child.material as THREE.Material);
    }
    discarded.forEach((m) => m.dispose());
    const solid = mesh(combined, kept);
    root.add(solid);
  }
}
