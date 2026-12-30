/** Real Arduino compile + LX6 firmware + ADC/PWM circuit feedback, no mock runtime. */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { Host } from "../helpers/host.mjs";
const directory = resolve(
  process.env.GEN_NATIVE_TEST_DATA ?? ".tooling/native/validation",
);
await mkdir(directory, { recursive: true });
const host = new Host(directory, { timeoutMs: 900000 });
const started = Date.now();
let sessionId;
async function until(predicate, timeout = 90000) {
  const begin = Date.now();
  let frame;
  while (Date.now() - begin < timeout) {
    frame = await host.call("simulationRead", { sessionId });
    if (["failed", "stopped"].includes(frame.status))
      throw Error(frame.reason ?? frame.status);
    if (predicate(frame)) return frame;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw Error(`Virtual time timeout: ${frame?.sample.time}s`);
}
try {
  await host.call("bootstrap");
  const generated = await host.call("generate", {
    name: "Native ADC/PWM qualification",
    template: "powerDriver",
    inputVoltage: 12,
    loadCurrent: 1,
    boardWidth: 120,
    boardHeight: 90,
  });
  // This ADC reference is specified at 25 °C.
  const session = await host.call("apply", {
    expectedRevision: generated.project.revision,
    commands: [
      {
        type: "setSimulation",
        settings: { ...generated.project.simulationSettings, ambient: 25 },
      },
    ],
  });
  console.log("Préparation C++ automatique…");
  const compilation = await host.call("compile");
  assert.equal(compilation.success, true);
  const recipe = await host.call("simulationRecipe");
  recipe.firmware.mode = "program";
  recipe.speed = 100;
  recipe.physics.ntc.parameters = {
    thermalResistance: 1,
    thermalCapacity: 0.0001,
  };
  recipe.physics.ntc.source =
    "Qualification : RC accéléré pour tester la boucle ADC et la coupure C++";
  recipe.probes = [
    { type: "component", componentId: "load", quantity: "current" },
    { type: "component", componentId: "ntc", quantity: "temperature" },
    { type: "voltage", positive: "pwm", negative: "ground" },
  ];
  const start = await host.call("simulationStart", {
    expectedRevision: session.project.revision,
    recipe,
  });
  sessionId = start.sessionId;
  // Two consecutive firmware reports cover at least one full sampling period.
  await until((f) =>
    /T=25\.\d C \| PWM=50%\r?\nT=25\.\d C \| PWM=50%/.test(
      f.firmware?.uart ?? "",
    ),
  );
  const pause = await host.call("simulationControl", {
    sessionId,
    control: { type: "pause" },
  });
  const trace = await host.call("simulationTrace", {
    sessionId,
    start: pause.sample.time - 0.08,
    end: pause.sample.time,
    pixels: 2000,
  });
  assert.ok(trace.series[0].maximum > 0.8, "real GPIO must switch the load on");
  assert.ok(
    trace.series[0].minimum < 1e-5,
    "real GPIO must switch the load off",
  );
  assert.ok(
    trace.series[0].mean > 0.3 && trace.series[0].mean < 0.65,
    `PWM mean ${trace.series[0].mean}`,
  );
  const control = await host.call("simulationControl", {
    sessionId,
    immediate: true,
    control: {
      type: "input",
      stimulus: { type: "ambient", time: 0, value: 85 },
    },
  });
  await host.call("simulationControl", {
    sessionId,
    control: { type: "resume" },
  });
  // A soldered NTC exchanges heat with both the air and the slower PCB.
  const reportedShutdownTemperature = (f) =>
    Number(
      f.firmware?.uart
        .trimEnd()
        .split("\n")
        .at(-1)
        ?.match(/^T=(\d+\.\d) C \| PWM=0%$/)?.[1],
    );
  const cutoff = await until(
    (f) =>
      f.sample.time > control.sample.time &&
      reportedShutdownTemperature(f) >= 70,
  );
  const cutoffTemperature = reportedShutdownTemperature(cutoff);
  assert.ok(
    cutoffTemperature <= 86,
    `firmware reported ${cutoffTemperature} °C in 85 °C air`,
  );
  assert.ok(cutoff.sample.readings.ntc.temperature >= 70);
  const frame = await until((f) => f.sample.time >= cutoff.sample.time + 0.04);
  await host.call("simulationControl", {
    sessionId,
    control: { type: "pause" },
  });
  const off = await host.call("simulationTrace", {
    sessionId,
    start: cutoff.sample.time,
    end: frame.sample.time,
    pixels: 1000,
  });
  assert.ok(
    off.series[0].maximum < 1e-5,
    `firmware thermal shutdown must open the MOSFET: ${off.series[0].maximum}`,
  );
  assert.deepEqual((await host.call("session")).project, session.project);
  const report = {
    date: new Date().toISOString(),
    engine: frame.firmware.target,
    core: "Arduino ESP32 3.3.12",
    virtualTime: frame.sample.time,
    ioEvents: frame.firmware.ioEvents,
    pwmCurrent: {
      min: trace.series[0].minimum,
      max: trace.series[0].maximum,
      mean: trace.series[0].mean,
      rms: trace.series[0].rms,
    },
    shutdownTemperature: cutoffTemperature,
    shutdownMaximumCurrent: off.series[0].maximum,
    uart: frame.firmware.uart,
    elapsedMs: Date.now() - started,
    limitations: frame.firmware.limitations,
  };
  await writeFile(
    resolve(".tooling/native/qualification.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(
    JSON.stringify({ ...report, uart: report.uart.slice(-200) }, null, 2),
  );
  const reset = await host.call("simulationControl", {
    sessionId,
    control: { type: "reset" },
  });
  assert.equal(reset.sample.time, 0);
  assert.equal(reset.status, "paused");
  await host.call("simulationClose", { sessionId });
  sessionId = null;
  async function startSketch(source) {
    const current = await host.call("session");
    const changed = await host.call("apply", {
      expectedRevision: current.project.revision,
      commands: [{ type: "setFirmware", source }],
    });
    const compiled = await host.call("compile");
    assert.equal(compiled.success, true, compiled.log);
    const recipe = await host.call("simulationRecipe");
    recipe.firmware.mode = "program";
    recipe.speed = 100;
    const run = await host.call("simulationStart", {
      expectedRevision: changed.project.revision,
      recipe,
    });
    sessionId = run.sessionId;
  }

  await startSketch(`#include <Arduino.h>
#include <Wire.h>
void setup() {
  Serial.begin(115200);
  const bool initialized = Wire.begin(21, 22);
  Wire.beginTransmission(0x40);
  const unsigned probe = Wire.endTransmission();
  Wire.beginTransmission(0x40);
  Wire.write(0);
  const unsigned write = Wire.endTransmission();
  Serial.printf("I2C_INIT=%d PROBE=%u WRITE=%u\\n", initialized, probe, write);
}
void loop() { delay(100); }
`);
  const bus = await until((f) =>
    /I2C_INIT=\d PROBE=\d+ WRITE=\d+/.test(f.firmware?.uart ?? ""),
  );
  assert.match(
    bus.firmware.uart,
    /I2C_INIT=1 PROBE=2 WRITE=4\b/,
    "Arduino-ESP32 3.3.12 must report the absent address on probe and reject the write",
  );
  assert.ok(bus.sample.readings.load.current < 1e-5);
  report.unconnectedI2cStatus = { probe: 2, write: 4 };
  await host.call("simulationClose", { sessionId });
  sessionId = null;

  await startSketch(`#include <Arduino.h>
#include <SPI.h>
void setup() {
  SPI.begin(18, 19, 23, 5);
  SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
  SPI.transfer(0x9F);
  SPI.endTransaction();
}
void loop() { delay(100); }
`);
  let rejected;
  const deadline = Date.now() + 90000;
  do {
    rejected = await host.call("simulationRead", { sessionId });
    if (["failed", "completed", "stopped"].includes(rejected.status)) break;
    await new Promise((r) => setTimeout(r, 50));
  } while (Date.now() < deadline);
  assert.equal(rejected.status, "failed");
  assert.match(rejected.reason, /SPI/);
  assert.ok(
    rejected.sample.readings.load.current < 1e-5,
    "unsupported SPI must never fall back to the PWM bench",
  );
  report.unsupportedPeripheralRejected = rejected.reason;
  await writeFile(
    resolve(".tooling/native/qualification.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(
    "Adresse I²C sans réponse et arrêt sur SPI non modélisé vérifiés dans le firmware.",
  );
  await host.call("simulationClose", { sessionId });
  sessionId = null;
} finally {
  if (sessionId)
    await host.call("simulationClose", { sessionId }).catch(() => {});
  await host.close();
}
