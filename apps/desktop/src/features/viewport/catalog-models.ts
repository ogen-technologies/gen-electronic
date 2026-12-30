import * as THREE from "three";
import type {
  ComponentDefinition,
  ComponentInstance,
} from "../../../../../packages/contracts";

// Procedural library geometry; no downloaded assets or resources with separate lifetimes.
export function catalogModel(
  d: ComponentDefinition,
  c: ComponentInstance,
  body: THREE.Material,
  metal: THREE.Material,
  dark: THREE.Material,
) {
  const group = new THREE.Group();
  const box = (
    w: number,
    h: number,
    depth: number,
    mat: THREE.Material,
    x: number,
    y: number,
    z = 0,
  ) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, depth), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const cylinder = (
    radius: number,
    length: number,
    mat: THREE.Material,
    x: number,
    y: number,
    z = 0,
    horizontal = false,
  ) => {
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, length, 24),
      mat,
    );
    mesh.position.set(x, y, z);
    if (horizontal) mesh.rotation.z = Math.PI / 2;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  if (
    d.kind.startsWith("lcd_") ||
    ["oled_i2c", "led_matrix", "seven_segment", "solar_panel"].includes(d.kind)
  ) {
    box(d.width, d.height * 0.25, d.depth, body, 0, d.height * 0.125 + 0.5);
    box(
      d.width * 0.92,
      d.height * 0.75 - 0.12,
      d.depth * 0.85,
      dark,
      0,
      d.height * 0.625 + 0.44,
    );
    if (d.kind === "solar_panel") {
      for (let x = 0; x < 4; x++)
        for (let z = 0; z < 6; z++)
          box(
            d.width * 0.2,
            0.1,
            d.depth * 0.12,
            body,
            (x - 1.5) * d.width * 0.22,
            d.height + 0.44,
            (z - 2.5) * d.depth * 0.13,
          );
    } else if (d.kind === "led_matrix") {
      for (let x = 0; x < 8; x++)
        for (let z = 0; z < 8; z++)
          cylinder(
            1.05,
            0.12,
            body,
            (x - 3.5) * d.width * 0.1,
            d.height + 0.44,
            (z - 3.5) * d.depth * 0.1,
          );
    } else box(d.width * 0.75, 0.1, d.depth * 0.6, body, 0, d.height + 0.44);
  } else if (d.kind === "linear_actuator") {
    cylinder(
      d.depth * 0.35,
      d.width * 0.65,
      body,
      -d.width * 0.12,
      d.height / 2,
      0,
      true,
    );
    cylinder(
      d.depth * 0.12,
      d.width * 0.45,
      metal,
      d.width * 0.275,
      d.height / 2,
      0,
      true,
    );
  } else if (["pump", "valve", "laser"].includes(d.kind)) {
    cylinder(
      Math.min(d.depth, d.height) * 0.4,
      d.width * 0.8,
      body,
      0,
      d.height / 2,
      0,
      true,
    );
    cylinder(
      Math.min(d.depth, d.height) * 0.2,
      d.width * 0.12,
      d.kind === "laser" ? dark : metal,
      d.width * 0.44,
      d.height / 2,
      0,
      true,
    );
  } else if (
    [
      "world_sensor",
      "ultrasonic",
      "servo",
      "stepper_driver",
      "solar_charger",
      "hbridge",
    ].includes(d.kind)
  ) {
    box(d.width, d.height * 0.45, d.depth, body, 0, d.height * 0.225 + 0.5);
    if (d.id.includes("pir"))
      cylinder(
        d.depth * 0.36,
        d.height * 0.55,
        metal,
        0,
        d.height * 0.725 + 0.5,
      );
    else if (d.kind === "ultrasonic")
      for (const x of [-d.width * 0.25, d.width * 0.25])
        cylinder(
          d.depth * 0.3,
          d.height * 0.55,
          metal,
          x,
          d.height * 0.725 + 0.5,
        );
    else if (d.kind === "servo" || d.kind === "stepper_driver") {
      cylinder(
        d.depth * 0.12,
        d.height * 0.55,
        metal,
        0,
        d.height * 0.725 + 0.5,
      );
      box(d.width * 0.65, 1, 2, dark, 0, d.height);
    } else
      box(
        d.width * 0.45,
        d.height * 0.55,
        d.depth * 0.45,
        dark,
        0,
        d.height * 0.725 + 0.5,
      );
  } else if (d.kind === "battery") {
    if (d.packageName.startsWith("Bouton")) {
      const radius = d.width / 2;
      cylinder(radius, d.height - 0.25, metal, 0, d.height / 2 + 0.375);
      cylinder(radius * 0.95, 0.12, body, 0, d.height + 0.32);
      box(radius * 0.7, 0.1, 0.6, metal, 0, d.height + 0.45);
      box(0.6, 0.1, radius * 0.7, metal, 0, d.height + 0.45);
    } else if (d.packageName.startsWith("Cylindrique")) {
      const radius = Math.min(d.depth, d.height) / 2;
      const y = radius + 0.5;
      cylinder(radius - 0.02, d.width - 1.2, body, 0, y, 0, true);
      cylinder(radius * 0.98, 0.5, metal, d.width / 2 - 0.3, y, 0, true);
      cylinder(radius * 0.95, 0.5, dark, -d.width / 2 + 0.8, y, 0, true);
      cylinder(radius * 0.35, 0.8, metal, -d.width / 2 + 0.4, y, 0, true);
      // Positive band and an unambiguous + marking on the upper surface.
      cylinder(
        radius,
        Math.min(3, d.width / 8),
        metal,
        -d.width / 2 + 3,
        y,
        0,
        true,
      );
      box(2.8, 0.08, 0.5, metal, -d.width / 4, d.height + 0.55);
      box(0.5, 0.08, 2.8, metal, -d.width / 4, d.height + 0.55);
    } else {
      const contact = Math.min(1.5, d.height / 5);
      const shell = d.height - contact - 0.1;
      const cap = Math.min(3, d.height / 5);
      box(d.width, shell - cap, d.depth, body, 0, (shell - cap) / 2 + 0.5);
      box(d.width, cap, d.depth, dark, 0, shell + 0.5 - cap / 2);
      for (const [i, pin] of d.pins.entries()) {
        cylinder(
          Math.min(2, d.depth / 5),
          contact,
          metal,
          pin.x,
          shell + 0.5 + contact / 2,
          pin.y,
        );
        if (i === 0) {
          box(2.5, 0.1, 0.5, metal, pin.x, d.height + 0.45, pin.y);
          box(0.5, 0.1, 2.5, metal, pin.x, d.height + 0.45, pin.y);
        }
      }
    }
    group.userData.libraryShape = "battery";
  } else if (d.kind === "potentiometer") {
    box(d.width, d.height * 0.7, d.depth, body, 0, d.height * 0.35 + 0.5);
    cylinder(1.6, d.height * 0.3, metal, 0, d.height * 0.85 + 0.5);
    box(2.5, 0.1, 0.4, dark, 0, d.height + 0.55);
  } else if (d.kind.startsWith("switch_dip")) {
    box(d.width, d.height - 0.8, d.depth, body, 0, d.height / 2 + 0.1);
    const count = d.pins.length / 2;
    for (let i = 0; i < count; i++) {
      const z = (i - (count - 1) / 2) * 2.54;
      box(4.5, 0.1, 1.5, dark, 0, d.height - 0.25, z);
      box(
        1.6,
        0.8,
        1.35,
        metal,
        c.values[`closed${i + 1}`] ? 1.1 : -1.1,
        d.height + 0.1,
        z,
      );
    }
  } else if (d.kind.startsWith("switch_rotary")) {
    cylinder(
      Math.min(d.width, d.depth) / 2,
      d.height * 0.5,
      body,
      0,
      d.height / 4 + 0.5,
    );
    const knob = cylinder(3.2, d.height * 0.5, dark, 0, d.height * 0.75 + 0.5);
    const count = d.pins.length - 1;
    const angle = (((c.values.position ?? 1) - 1) * 2 * Math.PI) / count;
    box(
      3,
      0.12,
      0.5,
      metal,
      Math.cos(angle) * 1.5,
      knob.position.y + d.height / 4 + 0.01,
      Math.sin(angle) * 1.5,
    ).rotation.y = -angle;
  } else if (
    d.kind === "switch" &&
    (d.id.includes("reed") || d.id.endsWith("tilt"))
  ) {
    const radius = Math.min(d.depth, d.height) / 2;
    cylinder(radius, d.width, body, 0, radius + 0.5, 0, true);
    cylinder(
      radius * 0.95,
      0.6,
      metal,
      -d.width / 2 + 0.3,
      radius + 0.5,
      0,
      true,
    );
    cylinder(
      radius * 0.95,
      0.6,
      metal,
      d.width / 2 - 0.3,
      radius + 0.5,
      0,
      true,
    );
  } else if (d.kind === "switch" && d.id.includes("slide")) {
    box(d.width, d.height * 0.6, d.depth, metal, 0, d.height * 0.3 + 0.5);
    box(d.width * 0.6, 0.1, d.depth * 0.5, dark, 0, d.height * 0.6 + 0.56);
    box(
      d.width * 0.25,
      d.height * 0.4,
      d.depth * 0.4,
      body,
      c.values.closed ? d.width * 0.18 : -d.width * 0.18,
      d.height * 0.8 + 0.5,
    );
  } else if (d.kind === "switch" && d.id.includes("rocker")) {
    box(d.width, d.height * 0.5, d.depth, dark, 0, d.height * 0.25 + 0.5);
    const rocker = box(
      d.width * 0.8,
      d.height * 0.4,
      d.depth * 0.85,
      body,
      0,
      d.height * 0.7 + 0.5,
    );
    rocker.rotation.z = c.values.closed ? 0.12 : -0.12;
  } else if (
    d.kind === "switch" &&
    (d.id.includes("push") ||
      d.id.includes("emergency") ||
      d.id.includes("key"))
  ) {
    box(d.width, d.height * 0.4, d.depth, metal, 0, d.height * 0.2 + 0.5);
    cylinder(
      Math.min(d.width, d.depth) * 0.32,
      d.height * 0.6,
      body,
      0,
      d.height * 0.7 + 0.5,
    );
    if (d.id.includes("key"))
      box(d.width * 0.4, 0.1, 0.6, dark, 0, d.height + 0.03 + 0.5);
  } else {
    box(d.width, d.height * 0.5, d.depth, body, 0, d.height * 0.25 + 0.5);
    const actuator = box(
      Math.min(3, d.width / 3),
      d.height * 0.5,
      Math.min(3, d.depth / 2),
      metal,
      0,
      d.height * 0.75 + 0.5,
    );
    if (d.kind === "switch_spdt" || d.kind === "switch_dpdt") {
      const tilt =
        c.values.position === 2 ? 0 : c.values.position ? -0.25 : 0.25;
      actuator.rotation.z = tilt;
      actuator.position.y -=
        (Math.abs(Math.sin(tilt)) * Math.min(3, d.width / 3)) / 2;
    }
  }
  return group;
}
