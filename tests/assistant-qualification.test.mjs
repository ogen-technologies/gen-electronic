import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cppTokens,
  parameterOnly,
  ledSeries,
} from "../scripts/assistant/assertions.mjs";

test("firmware qualification preserves strings while ignoring comments and formatting", () => {
  assert.deepEqual(
    cppTokens('printf("a // b /* c */"); // x\n'),
    cppTokens('printf ( "a // b /* c */" ); /* y */'),
  );
  assert.notDeepEqual(cppTokens('printf("a b");'), cppTokens('printf("ab");'));
  assert.notDeepEqual(
    cppTokens("constexpr int f=1000;"),
    cppTokens("constexpr int f=2000;"),
  );
});

test("targeted edit qualification detects an unrequested net or firmware change", () => {
  const before = {
    revision: 1,
    components: [{ id: "r", values: { resistance: 100 } }],
    nets: [{ id: "gnd" }],
    firmware: { source: "original" },
  };
  const changed = structuredClone(before);
  changed.revision++;
  changed.components[0].values.resistance = 200;
  parameterOnly(before, changed, "r", "resistance", 200);
  changed.nets = [];
  assert.throws(() => parameterOnly(before, changed, "r", "resistance", 200));
  changed.nets = before.nets;
  changed.firmware.source = "rewritten";
  assert.throws(() => parameterOnly(before, changed, "r", "resistance", 200));
});

test("electrical qualification rejects a directly powered LED despite plausible reported readings", () => {
  const definitions = ["source", "resistor", "led"].map((kind) => ({
    id: kind,
    kind,
    pins: [
      { id: "1", name: "1" },
      { id: "2", name: "2" },
    ],
  }));
  const p = {
    board: { width: 80, height: 60 },
    definitions,
    components: [
      { id: "v", definitionId: "source", values: { voltage: 5 } },
      {
        id: "r",
        definitionId: "resistor",
        values: { resistance: 330, ratedPower: 0.25 },
      },
      { id: "d", definitionId: "led", values: { forwardVoltage: 2 } },
    ],
    nets: [
      {
        id: "vcc",
        name: "VCC",
        nodes: [
          { componentId: "v", pinId: "1" },
          { componentId: "r", pinId: "1" },
        ],
      },
      {
        id: "anode",
        name: "ANODE",
        nodes: [
          { componentId: "r", pinId: "2" },
          { componentId: "d", pinId: "1" },
        ],
      },
      {
        id: "gnd",
        name: "GND",
        nodes: [
          { componentId: "v", pinId: "2" },
          { componentId: "d", pinId: "2" },
        ],
      },
    ],
  };
  const result = {
    after: p,
    sample: { readings: { d: { current: 0.009 }, r: { power: 0.027 } } },
  };
  ledSeries(result, { resistance: 330 });
  p.nets[1].nodes = [{ componentId: "r", pinId: "2" }];
  p.nets[0].nodes.push({ componentId: "d", pinId: "1" });
  assert.throws(() => ledSeries(result, { resistance: 330 }), /série/);
});
