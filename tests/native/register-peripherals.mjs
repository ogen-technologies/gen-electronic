// Read the actual I²C targets through Arduino Wire and the ESP32 virtual machine.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Host } from "../helpers/host.mjs";
const path = resolve(
  process.env.GEN_NATIVE_TEST_DATA ?? ".tooling/native/register-validation",
);
await mkdir(path, { recursive: true });
const host = new Host(path, { timeoutMs: 900000 });
let sessionId;
const program = `#include <Arduino.h>
#include <Wire.h>
uint16_t word(uint8_t addr,uint8_t reg) {
  Wire.beginTransmission(addr);Wire.write(reg);
  if(Wire.endTransmission(false)||Wire.requestFrom(addr,(uint8_t)2)!=2) return 0xffff;
  uint16_t hi=Wire.read();return (hi<<8)|Wire.read();
}
void setup() {
  Serial.begin(115200); Wire.begin(21,22); delay(10);
  Wire.beginTransmission(0x48); Wire.write(1);Wire.write(0xc3);Wire.write(0x83);Wire.endTransmission();
  delay(20);
  const int adc=(int16_t)word(0x48,0);
  const int rtc=word(0x68,0x11)>>8;
  const int bme=word(0x76,0xd0)>>8;
  const int ina=word(0x40,0);
  Serial.printf("ADC=%d RTC=%d BME=%d INA=%d\\n",adc,rtc,bme,ina);
}
void loop(){delay(100);}`;
try {
  let { project } = await host.call("generate", {
    template: "displayLab",
    name: "Validation registres I²C",
    inputVoltage: 5,
    loadCurrent: 0.1,
    boardWidth: 230,
    boardHeight: 150,
  });
  const apply = async (commands) => {
    ({ project } = await host.call("apply", {
      expectedRevision: project.revision,
      commands,
    }));
  };
  for (const [i, id] of [
    "breakout-ads1115",
    "breakout-bme280",
    "breakout-ina219",
    "breakout-ds3231",
  ].entries()) {
    await apply([
      { type: "addComponent", definitionId: id, x: 123 + 24 * i, y: 105 },
    ]);
    const part = project.components.find((c) => c.definitionId === id).id;
    const wires = [
      ["1", "logic-volts"],
      ["2", "ground"],
      ["3", "scl"],
      ["4", "sda"],
    ];
    if (i === 0) wires.push(["7", "ground"]);
    await apply(
      wires.map(([pinId, net]) => ({
        type: "connectPins",
        from: { componentId: part, pinId },
        to: project.nets.find((n) => n.id === net).nodes[0],
      })),
    );
  }
  await apply([{ type: "setFirmware", source: program }]);
  const compiled = await host.call("compile");
  assert.ok(compiled.success, compiled.log ?? JSON.stringify(compiled));
  const recipe = await host.call("simulationRecipe");
  recipe.firmware.mode = "program";
  recipe.speed = 100;
  const start = await host.call("simulationStart", {
    expectedRevision: project.revision,
    recipe,
  });
  sessionId = start.sessionId;
  const end = Date.now() + 150000;
  let line = "";
  while (Date.now() < end) {
    const f = await host.call("simulationRead", { sessionId });
    line = f.firmware?.uart ?? "";
    if (line.includes(" INA=")) break;
    if (["failed", "stopped"].includes(f.status))
      throw Error(f.reason ?? f.status);
    await delay(70);
  }
  assert.match(line, /ADC=0 RTC=19 BME=96 INA=14751/);
  console.log(line.trim());
} finally {
  if (sessionId)
    await host.call("simulationClose", { sessionId }).catch(() => {});
  await host.close();
}
