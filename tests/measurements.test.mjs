import test from "node:test";
import assert from "node:assert/strict";
import {
  readMeasurements,
  compareMeasurements,
} from "../apps/desktop/src/features/assembly/measurements.ts";
test("comparaison instrumentée en unité du signal et temps irréguliers", () => {
  const sim = readMeasurements("time_s,value\n0,0\n1,10\n2,20\n"),
    meas = readMeasurements("\uFEFFtime_s;value\n0,2;3\n1,5;14");
  assert.deepEqual(compareMeasurements(sim, meas), {
    rmse: 1,
    maximum: 1,
    count: 2,
  });
  assert.throws(() => readMeasurements("time_s,value\n0,0\n0,1"));
  assert.throws(() => readMeasurements("time_s,value\n0,0\n1,"));
  assert.throws(() => compareMeasurements(sim, [{ time: 3, value: 30 }]));
});
