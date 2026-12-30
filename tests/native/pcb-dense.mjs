/** End-to-end boards created through the public editor. No manufacturing order is sent. */
import assert from "node:assert/strict";
import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Host } from "../helpers/host.mjs";
import { layoutBoard, makeBoard } from "../helpers/pcb-scenarios.mjs";

const evidence = process.env.GEN_PCB_EVIDENCE;
const fabrication = evidence && process.argv.includes("--fabrication");
const cases = [
  ["timer", 3],
  ["timer", 6],
  ["mos", 8],
  ["mos", 16],
  ["mixed", 8],
  ["mos", 24],
];

// Keep the initial inrush sample distinct from steady-state measurements.
async function saveMeasurements(path, project, samples) {
  const lights = project.components.filter((c) => c.definitionId === "led-red");
  const source = project.components.find((c) => c.definitionId === "supply-dc");
  const columns = [
    "time_s",
    source.reference + "_V",
    source.reference + "_A",
    ...lights.map((c) => c.reference + "_A"),
  ];
  const rows = samples.map(({ time, readings }) =>
    [
      time,
      readings[source.id].voltage,
      readings[source.id].current,
      ...lights.map((c) => readings[c.id].current),
    ]
      .map((value) => Number(value.toPrecision(10)))
      .join(","),
  );
  await writeFile(path, [columns.join(","), ...rows].join("\n") + "\n");
}

async function checkOutputs(
  host,
  project,
  { lights, switches, indicators },
  mode,
  { inverted = false, csv } = {},
) {
  const { samples } = await host.call("simulate", { mode });
  const last = samples.at(-1);
  assert.ok(samples.length > 10);
  assert.ok(Math.abs(last.time - project.simulationSettings.duration) < 1e-8);
  const outputs = [...lights, ...indicators];
  for (const sample of samples) {
    assert.ok(Object.values(sample.nodes).every(Number.isFinite));
    for (const id of outputs) {
      const { voltage, current } = sample.readings[id];
      assert.ok(Number.isFinite(voltage) && Number.isFinite(current), id);
    }
  }
  const currents = outputs.map((id, index) => {
    const channel = index % lights.length;
    const enabled = !switches.length || (channel % 2 === 0) !== inverted;
    if (!enabled) {
      assert.ok(
        samples.every((s) => Math.abs(s.readings[id].current) < 1e-5),
        id + " · disabled output",
      );
    } else if (!switches.length || indicators.length) {
      // Require a full cycle, not just the power-up transient.
      const threshold = index < lights.length ? 0.003 : 0.001;
      const on = samples.map((s) => s.readings[id].current > threshold);
      const rising = on.filter((high, j) => high && j > 0 && !on[j - 1]).length;
      assert.ok(rising >= 2, id + " · oscillation");
    } else {
      const current = last.readings[id].current;
      assert.ok(
        current > 0.006 && current < 0.008,
        id + " · " + current + " A",
      );
    }
    return last.readings[id].current;
  });
  if (csv) await saveMeasurements(csv, project, samples);
  return { samples: samples.length, duration: last.time, currents };
}

async function checkFabrication(host, name) {
  const result = await host.call("manufacture");
  assert.ok(result.success, result.output);
  const [dir] = result.artifacts;
  const report = JSON.parse(await readFile(join(dir, "drc.json"), "utf8"));
  assert.deepEqual(report.violations, []);
  assert.deepEqual(report.unconnected_items, []);
  assert.deepEqual(report.schematic_parity, []);
  const gerbers = await readdir(join(dir, "gerbers"));
  const drills = await readdir(join(dir, "drill"));
  for (const name of ["F_Cu", "B_Cu", "Edge_Cuts"]) {
    assert.ok(
      gerbers.some((file) => file.includes(name)),
      name,
    );
  }
  assert.ok(drills.some((file) => file.endsWith(".drl")));
  if (fabrication) {
    const destination = join(evidence, name);
    await mkdir(destination, { recursive: true });
    for (const file of await readdir(dir)) {
      if (
        [
          "gerbers",
          "drill",
          "GenElectronic.pretty",
          "GenElectronic.kicad_sym",
          "board.kicad_sch",
          "board.kicad_pcb",
          "board.kicad_pro",
          "fp-lib-table",
          "sym-lib-table",
          "placement.csv",
          "bom.csv",
          "drc.json",
          "erc.rpt",
          "NOTICE.txt",
        ].includes(file)
      )
        await cp(join(dir, file), join(destination, file), {
          recursive: true,
        });
    }
  }
  return {
    version: report.kicad_version,
    violations: report.violations.length,
    unconnected: report.unconnected_items.length,
    parityErrors: report.schematic_parity.length,
    gerbers: gerbers.length,
    drill: drills.length,
  };
}

async function verify(circuit, count) {
  const name = circuit + "-" + count;
  const dir = await mkdtemp(join(tmpdir(), "gen-pcb-series-"));
  const host = new Host(dir, { timeoutMs: 180000, desktopFiles: true });
  try {
    const board = await makeBoard(host, circuit, count);
    const { session, lights, switches } = board;
    const { project, metrics } = await layoutBoard(host, session);
    const path = join(dir, name + ".genelec");
    await host.call("desktopSave", {
      path,
      expectedRevision: project.revision,
    });
    const { session: reopened } = await host.call("desktopOpen", {
      path,
      expectedRevision: project.revision,
    });
    const expectedRevision = reopened.project.revision;
    assert.deepEqual(reopened.project, {
      ...project,
      revision: expectedRevision,
    });
    assert.deepEqual(reopened.airwires, []);
    // Recompute only the copper on the retained placement. No editing or
    // reuse of the saved traces is allowed in this comparison.
    const replay = await host.call("previewPcbLayout", {
      expectedRevision,
      mode: "routing",
      copper: "reroute",
    });
    assert.deepEqual(replay.poses, []);
    assert.deepEqual(replay.traces, project.traces);
    assert.deepEqual(replay.vias, project.vias);
    assert.deepEqual(replay.after, metrics);
    const csv = fabrication && join(dir, "simulation.csv");
    const interactive = await checkOutputs(
      host,
      project,
      board,
      "interactive",
      { csv },
    );
    const kicad = await checkFabrication(host, name);
    let comparison;
    if (circuit === "mos") {
      const detailed = await checkOutputs(host, project, board, "detailed");
      const maxDeltaA = Math.max(
        ...detailed.currents.map((current, i) =>
          Math.abs(current - interactive.currents[i]),
        ),
      );
      assert.ok(maxDeltaA < 1e-4);
      comparison = { samples: detailed.samples, maxDeltaA };
      if (count === 8) {
        // Reverse all switches on the assembled board and check each output.
        const flipped = await host.call("apply", {
          expectedRevision,
          commands: lights.map((_, i) => ({
            type: "setParameter",
            id: switches[0],
            key: "closed" + (i + 1),
            value: i % 2,
          })),
        });
        assert.deepEqual(flipped.project.traces, project.traces);
        for (const mode of ["interactive", "detailed"])
          await checkOutputs(host, flipped.project, board, mode, {
            inverted: true,
          });
      }
    }
    if (csv) await copyFile(csv, join(evidence, name, "simulation.csv"));
    if (evidence) await copyFile(path, join(evidence, name + ".genelec"));
    console.log(
      "✓",
      name,
      project.components.length,
      "composants",
      project.nets.length,
      "réseaux",
      metrics.lengthMm.toFixed(1),
      "mm",
      metrics.vias,
      "vias",
    );
    return {
      name,
      components: project.components.length,
      nets: project.nets.length,
      initialConnections: session.airwires.length,
      locked: session.placementLocks.length,
      traces: project.traces.length,
      ...metrics,
      interactive: {
        samples: interactive.samples,
        duration: interactive.duration,
      },
      ngspice: comparison,
      kicad,
    };
  } finally {
    await host.close();
    await rm(dir, { recursive: true, force: true });
  }
}

if (evidence) await mkdir(evidence, { recursive: true });
const results = [];
for (const [circuit, count] of cases)
  results.push(await verify(circuit, count));
if (evidence)
  await writeFile(
    join(evidence, "pcb-dense.json"),
    JSON.stringify(results, null, 2) + "\n",
  );
