import * as T from "three";
import type {
  ComponentDefinition,
  ComponentInstance,
} from "../../../../../packages/contracts";

const digits = [
  "#252321",
  "#71452d",
  "#bb3531",
  "#ef852c",
  "#dfbc32",
  "#3c8554",
  "#3865a1",
  "#82488d",
  "#858a8b",
  "#f0e9da",
];
const toleranceColors: Record<number, string> = {
  0.05: "#858a8b",
  0.1: "#82488d",
  0.25: "#3865a1",
  0.5: "#3c8554",
  1: "#71452d",
  2: "#bb3531",
  5: "#b89b50",
  10: "#b8b9b4",
};
export function resistorBands(ohms: number, tolerance: number): string[] {
  if (ohms === 0) return [digits[0]!];
  if (!(ohms > 0) || !toleranceColors[tolerance]) return [];
  const count = tolerance <= 2 ? 3 : 2;
  let exponent = Math.floor(Math.log10(ohms)) - (count - 1);
  let significand = Math.round(ohms / 10 ** exponent);
  if (significand === 10 ** count) {
    exponent++;
    significand /= 10;
  }
  if (
    exponent < -2 ||
    exponent > 9 ||
    Math.abs(significand * 10 ** exponent - ohms) > ohms * 1e-8
  )
    return [];
  return [...String(significand)]
    .map((s) => digits[Number(s)]!)
    .concat(
      exponent === -2
        ? "#b8b9b4"
        : exponent === -1
          ? "#b89b50"
          : digits[exponent]!,
      toleranceColors[tolerance]!,
    );
}
export function buildPackage(
  g: T.Group,
  d: ComponentDefinition,
  c: ComponentInstance,
  body: T.MeshStandardMaterial,
  metal: T.Material,
  dark: T.Material,
): boolean {
  const p = d.package;
  if (!p) return false;
  const w = d.width,
    h = d.height,
    z = d.depth,
    b = p.standoffMm;
  const block = (
    a: number,
    height: number,
    depth: number,
    mat: T.Material,
    x = 0,
    y = b + height / 2,
    az = 0,
  ) => {
    const m = new T.Mesh(new T.BoxGeometry(a, height, depth), mat);
    m.position.set(x, y, az);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
    return m;
  };
  const round = (
    r: number,
    height: number,
    mat: T.Material,
    x = 0,
    y = b + height / 2,
    az = 0,
  ) => {
    const m = new T.Mesh(new T.CylinderGeometry(r, r, height, 20), mat);
    m.position.set(x, y, az);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
    return m;
  };
  const wire = (from: T.Vector3, to: T.Vector3, r: number) => {
    const dir = to.clone().sub(from);
    if (dir.lengthSq() < 1e-10) return;
    const m = round(r, dir.length(), metal);
    m.position.copy(from).add(to).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), dir.normalize());
  };
  const V = (x: number, y: number, z: number) => new T.Vector3(x, y, z);
  switch (p.family) {
    case "connector": {
      if (d.id.startsWith("socket-")) {
        block(w, h - 0.18, z, body);
        for (const pin of d.pins) {
          block(1.48, 0.12, 1.48, metal, pin.x, b + h - 0.12, pin.y);
          block(1.12, 0.06, 1.12, dark, pin.x, b + h - 0.03, pin.y);
        }
        return true;
      }
      if (d.id.startsWith("holder-cr2032")) {
        const r = z / 2;
        round(r, 1, body);
        const rim = new T.Shape();
        rim.absarc(0, 0, r, 0, Math.PI * 2, false);
        const well = new T.Path();
        well.absarc(0, 0, r - 1.25, 0, Math.PI * 2, true);
        rim.holes.push(well);
        const wall = new T.Mesh(
          new T.ExtrudeGeometry(rim, { depth: h - 1, bevelEnabled: false }),
          body,
        );
        wall.rotation.x = -Math.PI / 2;
        wall.position.y = b + 1;
        g.add(wall);
        block(w * 0.52, 0.35, 3, metal, -w * 0.23, b + 1.18);
        block(w * 0.32, 0.35, 4, metal, w * 0.32, b + h - 0.18);
        return true;
      }
      if (d.id.startsWith("holder-")) {
        block(w, 1.6, z, body);
        for (const side of [-1, 1]) {
          block(
            w,
            h * 0.55,
            1.1,
            body,
            0,
            b + h * 0.275,
            (side * (z - 1.1)) / 2,
          );
          block(1.2, h, z, body, (side * (w - 1.2)) / 2);
          block(0.6, h * 0.6, z * 0.5, metal, side * (w / 2 - 1.5), b + h / 2);
        }
        return true;
      }
      if (d.id.startsWith("connector-battery-9v")) {
        block(w, h * 0.6, z, body);
        for (const [index, pin] of d.pins.entries())
          round(
            index === 0 ? 2.3 : 3.1,
            h * 0.4,
            metal,
            pin.x,
            b + h * 0.8,
            pin.y,
          );
        return true;
      }
      return false;
    }
    case "sealed-relay": {
      block(w, Math.max(0.3, h * 0.1), z, dark);
      block(w * 0.98, h * 0.9, z * 0.98, body, 0, b + h * 0.55);
      round(
        Math.min(w, z) * 0.045,
        0.03,
        metal,
        -w * 0.35,
        b + h + 0.015,
        -z * 0.32,
      );
      return true;
    }
    case "buck-pcb": {
      const pcb = new T.MeshStandardMaterial({ color: "#2f654f" });
      block(w, 1, z, pcb);
      block(w * 0.28, h * 0.32, z * 0.32, dark, -w * 0.2, b + 1 + h * 0.16);
      round(Math.min(w, z) * 0.2, h * 0.54, body, w * 0.18, b + 1 + h * 0.27);
      for (const side of [-1, 1]) {
        const r = Math.min(w, z) * 0.09;
        round(r, h * 0.42, metal, side * w * 0.32, b + 1 + h * 0.21, z * 0.29);
      }
      return true;
    }
    case "transistor": {
      const outline = new T.Shape(),
        r = w * 0.48;
      outline.moveTo(-r, -z * 0.28);
      outline.lineTo(r, -z * 0.28);
      outline.quadraticCurveTo(r * 1.18, z * 0.48, 0, z * 0.5);
      outline.quadraticCurveTo(-r * 1.18, z * 0.48, -r, -z * 0.28);
      const shell = new T.Mesh(
        new T.ExtrudeGeometry(outline, {
          depth: h * 0.77,
          bevelEnabled: false,
        }),
        body,
      );
      shell.rotation.x = -Math.PI / 2;
      shell.position.y = b + h * 0.23;
      g.add(shell);
      for (const pin of d.pins)
        wire(V(pin.x * 0.72, b + h * 0.24, 0), V(pin.x, 0, pin.y), 0.17);
      return true;
    }
    case "to220-regulator": {
      block(w, h * 0.59, z, body, 0, b + h * 0.4);
      const outline = new T.Shape();
      outline.moveTo(-w / 2, 0);
      outline.lineTo(w / 2, 0);
      outline.lineTo(w / 2, h * 0.4);
      outline.lineTo(-w / 2, h * 0.4);
      outline.closePath();
      const hole = new T.Path();
      hole.absarc(0, h * 0.23, w * 0.14, 0, Math.PI * 2, true);
      outline.holes.push(hole);
      const tab = new T.Mesh(
        new T.ExtrudeGeometry(outline, { depth: 0.65, bevelEnabled: false }),
        metal,
      );
      tab.position.set(0, b + h * 0.6, -z * 0.48);
      g.add(tab);
      return true;
    }
    case "wound-inductor": {
      const r = Math.min(w, z) / 2;
      round(r, h * 0.18, dark);
      round(r * 0.76, h * 0.72, body, 0, b + h * 0.5);
      round(r, h * 0.16, dark, 0, b + h * 0.92);
      const copper = new T.MeshStandardMaterial({
        color: "#a96339",
        roughness: 0.46,
        metalness: 0.68,
      });
      for (let i = 0; i < 5; i++) {
        const turn = new T.Mesh(
          new T.TorusGeometry(r * 0.8, h * 0.051, 5, 16),
          copper,
        );
        turn.rotation.x = Math.PI / 2;
        turn.position.y = b + h * (0.25 + 0.12 * i);
        g.add(turn);
      }
      return true;
    }
    case "micro-gearmotor": {
      const gearbox = new T.MeshStandardMaterial({
        color: "#ae864c",
        roughness: 0.45,
        metalness: 0.68,
      });
      block(9.4, 12, 10, gearbox, 3.2);
      block(15.6, 10, 10, metal, -9.2, b + 6);
      const shaft = round(1.5, 9, metal, 12.5, b + 6);
      shaft.rotation.z = Math.PI / 2;
      for (const sz of [-3, 3]) block(1.4, 2, 1.4, gearbox, -16, b + 3, sz);
      return true;
    }
    case "chip-resistor":
    case "mlcc":
    case "chip-diode": {
      const end = Math.min(w * 0.22, z * 0.48);
      block(w - 2 * end, h, z, body);
      for (const side of [-1, 1])
        block(end, h, z, metal, (side * (w - end)) / 2);
      if (p.family === "chip-diode") {
        const k = d.pins.find((pin) => pin.name === "K") ?? d.pins[1];
        block(
          end * 0.55,
          0.02,
          z,
          dark,
          Math.sign(k?.x ?? 1) * w * 0.25,
          b + h + 0.01,
        );
      }
      return true;
    }
    case "axial-resistor":
    case "axial-diode": {
      const radius = Math.min(h, z) / 2,
        y = b + radius;
      const tube = round(radius - 0.009, w, body, 0, y);
      tube.rotation.z = Math.PI / 2;
      const cathode = d.pins.find((pin) => pin.name === "K") ?? d.pins[1];
      const bands =
        p.family === "axial-resistor"
          ? resistorBands(c.values.resistance ?? 1000, c.values.tolerance ?? 5)
          : ["#e3e0d6"];
      bands.forEach((color, i) => {
        const x =
          p.family === "axial-diode"
            ? Math.sign(cathode?.x ?? 1) * w * 0.32
            : bands.length === 1
              ? 0
              : (-0.36 + (0.72 * i) / (bands.length - 1)) * w;
        const band = round(
          radius,
          w * 0.067,
          new T.MeshStandardMaterial({ color }),
          x,
          y,
        );
        band.rotation.z = Math.PI / 2;
      });
      for (const pin of d.pins) {
        const corner = V(pin.x, y, pin.y);
        wire(V((Math.sign(pin.x) * w) / 2, y, 0), corner, 0.18);
        wire(corner, V(pin.x, -0.8, pin.y), 0.18);
      }
      return true;
    }
    case "watch-crystal": {
      const radius = w / 2;
      round(radius, h, metal);
      round(radius * 0.92, 0.12, dark, 0, b + 0.06);
      for (const pin of d.pins) {
        const exit = V(Math.sign(pin.x) * 0.4, b + 0.05, 0);
        const bend = V(pin.x, b * 0.3, pin.y);
        wire(exit, bend, 0.17);
        wire(bend, V(pin.x, -0.65, pin.y), 0.17);
      }
      return true;
    }
    case "shrouded-header": {
      const wall = Math.min(0.75, z * 0.15);
      block(w, wall, z, body);
      for (const side of [-1, 1]) {
        block(wall, h, z, body, (side * (w - wall)) / 2, b + h / 2);
        block(
          w,
          h * (side < 0 ? 1 : 0.6),
          wall,
          body,
          0,
          b + h * (side < 0 ? 0.5 : 0.3),
          (side * (z - wall)) / 2,
        );
      }
      for (const pin of d.pins)
        block(0.5, h * 0.73, 0.5, metal, pin.x, b + h * 0.36, pin.y);
      return true;
    }
    case "radial-film":
      block(w, h, z, body);
      return true;
    case "radial-disc": {
      const disk = new T.Mesh(new T.SphereGeometry(1, 20, 12), body);
      disk.scale.set(w / 2, h / 2, z / 2);
      disk.position.y = b + h / 2;
      g.add(disk);
      return true;
    }
    case "radial-can": {
      const r = Math.min(w, z) / 2;
      round(r, h, body);
      round(r * 0.94, 0.05, metal, 0, b + h + 0.025);
      for (const angle of [-0.65, 0.65])
        block(r * 1.15, 0.03, 0.06, dark, 0, b + h + 0.06).rotation.y = angle;
      const negative =
        d.pins.find((pin) => /−|-|NEG/i.test(pin.name)) ?? d.pins[1];
      const stripe = block(
        0.08,
        h * 0.92,
        r * 0.34,
        metal,
        Math.sign(negative?.x ?? 1) * (r - 0.04),
        b + h / 2,
      );
      stripe.userData.polarity = "−";
      return true;
    }
    case "dip":
    case "gull-wing":
    case "lga": {
      const y = b + h / 2;
      block(w, h, z, body);
      const first = d.pins[0]!;
      round(
        Math.min(w, z) * 0.055,
        0.035,
        metal,
        Math.sign(first.x) * w * 0.32,
        b + h + 0.019,
        Math.sign(first.y) * z * 0.35,
      );
      if (p.family !== "lga")
        for (const pin of d.pins) {
          const side = Math.sign(pin.x),
            edge = (side * w) / 2;
          const toe = pin.x,
            knee = toe - side * Math.min(0.23, Math.abs(toe - edge) / 2);
          wire(
            V(edge, y, pin.y),
            V(knee, y, pin.y),
            Math.min(0.13, (z / d.pins.length) * 0.3),
          );
          wire(
            V(knee, y, pin.y),
            V(toe, p.surfaceMount ? 0.1 : -0.8, pin.y),
            Math.min(0.13, (z / d.pins.length) * 0.3),
          );
        }
      return true;
    }
    case "pin-header":
      block(w, Math.min(h, 2.5), z, dark);
      for (const pin of d.pins)
        block(0.64, h + 0.8, 0.64, metal, pin.x, (h - 0.8) / 2, pin.y);
      return true;
    case "quartz-can": {
      const cap = new T.Shape();
      const r = Math.min(w, z) / 2;
      const a = w / 2 - r;
      cap.moveTo(-a, -r);
      cap.lineTo(a, -r);
      cap.absarc(a, 0, r, -Math.PI / 2, Math.PI / 2, false);
      cap.lineTo(-a, r);
      cap.absarc(-a, 0, r, Math.PI / 2, Math.PI * 1.5, false);
      const shell = new T.Mesh(
        new T.ExtrudeGeometry(cap, { depth: h, bevelEnabled: false }),
        metal,
      );
      shell.rotation.x = -Math.PI / 2;
      shell.position.y = b;
      g.add(shell);
      return true;
    }
    case "module-pcb": {
      const green = new T.MeshStandardMaterial({ color: "#235c46" });
      block(w, 1.0, z, green);
      const pico =
        d.id === "raspberry-pi-pico" ||
        d.id.startsWith("raspberry-pi-pico-profile-");
      block(
        Math.min(w * 0.44, 9),
        Math.min(h - 1, 1.3),
        Math.min(z * 0.5, 9),
        dark,
        0,
        b + 1.65,
        0,
      );
      if (pico) block(8, 2.8, 5.8, metal, 0, b + 2.4, -z / 2 + 2.9);
      return true;
    }
    default:
      return false;
  }
}
