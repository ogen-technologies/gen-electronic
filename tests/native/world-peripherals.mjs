/** Real compiled Wire/GPIO firmware must affect the physical scene and framebuffer. */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Host } from "../helpers/host.mjs";
const directory = resolve(
  process.env.GEN_WORLD_TEST_DATA ?? ".tooling/native/world-validation",
);
await mkdir(directory, { recursive: true });
const host = new Host(directory, { timeoutMs: 900000 });
let sessionId;
async function until(test, timeout = 120000) {
  const start = Date.now();
  let f;
  while (Date.now() - start < timeout) {
    f = await host.call("simulationRead", { sessionId });
    if (["failed", "stopped"].includes(f.status))
      throw Error(f.reason ?? f.status);
    if (test(f)) return f;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw Error(`Timeout à ${f?.sample.time}s : ${f?.firmware?.uart}`);
}
async function start(template) {
  const session = await host.call("generate", {
    name: template,
    template,
    inputVoltage: 12,
    loadCurrent: 1,
    boardWidth: 200,
    boardHeight: 140,
  });
  const compiled = await host.call("compile");
  assert.equal(
    compiled.success,
    true,
    compiled.log ?? JSON.stringify(compiled),
  );
  const recipe = await host.call("simulationRecipe");
  recipe.firmware.mode = "program";
  recipe.speed = 100;
  const f = await host.call("simulationStart", {
    expectedRevision: session.project.revision,
    recipe,
  });
  sessionId = f.sessionId;
}
try {
  await host.call("bootstrap");
  console.log("Compilation et exécution native LCD/OLED/LED…");
  await start("displayLab");
  const screens = await until((f) =>
    f.firmware?.uart.includes("LCD_OLED_LED_OK"),
  );
  assert.match(screens.sample.world.devices.lcd.text[0], /^ECRANS CONNECTES/);
  assert.ok(screens.sample.world.devices.oled.pixels.length > 100);
  assert.ok(screens.sample.world.devices.matrix.pixels.length > 0);
  await host.call("simulationControl", {
    sessionId,
    control: { type: "stop" },
  });
  await host.call("simulationClose", { sessionId });
  sessionId = undefined;
  console.log("Compilation et exécution native barrière laser/PIR…");
  await start("opticalLab");
  let frame = await until((f) => f.firmware?.uart.includes("BEAM=0 PIR=0"));
  await host.call("simulationControl", {
    sessionId,
    immediate: true,
    control: {
      type: "input",
      stimulus: {
        type: "moveObject",
        time: 0,
        objectId: "obstacle",
        position: { x: 0, y: 0.6, z: 0 },
      },
    },
  });
  frame = await until((f) => f.firmware?.uart.includes("BEAM=1 PIR=0"));
  assert.match(frame.sample.world.devices.lcd.text[0], /^LASER OBSTRUE/);
  await host.call("simulationControl", {
    sessionId,
    immediate: true,
    control: {
      type: "input",
      stimulus: {
        type: "moveObject",
        time: 0,
        objectId: "person",
        position: { x: 0.1, y: 0.9, z: -0.5 },
      },
    },
  });
  frame = await until((f) => f.firmware?.uart.includes("BEAM=1 PIR=1"));
  assert.match(frame.sample.world.devices.lcd.text[1], /^MOUVEMENT DETECT/);
  await host.call("simulationControl", {
    sessionId,
    control: { type: "stop" },
  });
  await host.call("simulationClose", { sessionId });
  sessionId = undefined;
  console.log("Compilation et exécution native robot d’irrigation…");
  await start("gardenRobot");
  const garden = await until(
    (f) => f.sample.time > 0.5 && f.firmware?.uart.includes("WATERING=1"),
  );
  assert.ok(
    garden.sample.world.objects.find((o) => o.id === "bed").amount > 0.3,
  );
  assert.ok(garden.sample.world.devices.actuator.metrics.position > 0);
  await host.call("simulationControl", {
    sessionId,
    control: { type: "stop" },
  });
  await host.call("simulationClose", { sessionId });
  sessionId = undefined;
  console.log("Compilation et exécution native comptage débitmètre…");
  await start("rainwaterSystem");
  const water = await until((f) =>
    /FLOW_PULSES=[1-9]/.test(f.firmware?.uart ?? ""),
  );
  assert.ok(
    water.sample.world.objects.find((o) => o.id === "reuse").amount > 2,
  );
  await writeFile(
    resolve(directory, "world-qualification.json"),
    JSON.stringify(
      {
        date: new Date().toISOString(),
        screens: screens.sample.world.devices,
        barrier: frame.firmware.uart,
        garden: garden.firmware.uart,
        water: water.firmware.uart,
      },
      null,
      2,
    ),
  );
  console.log(
    "Qualification native réussie : écrans, obstacles, PIR, irrigation, vérin et débitmètre.",
  );
} finally {
  if (sessionId)
    await host
      .call("simulationControl", { sessionId, control: { type: "stop" } })
      .catch(() => {});
  await host.close();
}
