/** Validate generated projects with the independent KiCad reader and DRC.
 * No fabrication jobs are sent. Temporary Gerbers and drill files stay local.
 */
import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { basename, join, relative, resolve } from "node:path";
import { tmpdir } from "node:os";
import { Host } from "../helpers/host.mjs";

const dir = await mkdtemp(join(tmpdir(), "gen-kicad-pcb-"));
const host = new Host(dir, { timeoutMs: 180000 });
const evidence = process.env.GEN_PCB_EVIDENCE;
const testRepairs = process.argv.includes("--repairs");
const testCopper = process.argv.includes("--copper");

async function checkReport(path) {
  const report = JSON.parse(await readFile(join(path, "drc.json"), "utf8"));
  assert.deepEqual(report.violations, []);
  assert.deepEqual(report.unconnected_items, []);
  assert.deepEqual(report.schematic_parity, []);
  return report;
}

// Each move starts from the same fully routed board. Take the first legal
// location before starting the router. No trial is skipped or retried on
// routing or DRC failure.
async function relocate(project, component) {
  for (const [x, y, turn = 0] of [
    [0.78, 0.48],
    [0.78, 0.25],
    [0.78, 0.72],
    [0.87, 0.33],
    [0.842, 0.48],
    [0.75, 0.84],
    [0.69, 0.2, 90],
  ]) {
    const base = await host.call("import", project);
    const moved = await host.call("apply", {
      expectedRevision: base.project.revision,
      commands: [
        {
          type: "setComponentPose",
          id: component.id,
          position: { x: x * project.board.width, y: y * project.board.height },
          rotation: (component.rotation + turn) % 360,
        },
      ],
    });
    if (
      !moved.diagnostics.some(
        (d) => d.severity === "error" || d.code === "drc.antenna",
      )
    )
      return moved;
  }
  assert.fail(`Aucune position libre pour ${component.reference}.`);
}

async function reconnect(partial, name) {
  assert.ok(partial.airwires.length > 0, name);
  const preview = await host.call("previewPcbLayout", {
    expectedRevision: partial.project.revision,
    mode: "routing",
  });
  assert.ok(preview.applicable, name + " " + preview.warnings.join(" "));
  assert.deepEqual(preview.openCopper, [], name);
  const fixed = await host.call("applyPcbLayout", {
    previewId: preview.id,
    expectedRevision: preview.revision,
  });
  for (const key of ["components", "nets", "schematic"]) {
    assert.deepEqual(fixed.project[key], partial.project[key], name);
  }
  for (const key of ["traces", "vias"]) {
    const old = partial.project[key];
    assert.deepEqual(fixed.project[key].slice(0, old.length), old, name);
  }
  assert.deepEqual(fixed.airwires, [], name);
  assert.deepEqual(fixed.openCopper, [], name);
  const production = await host.call("manufacture");
  assert.ok(production.success, name);
  const report = await checkReport(production.artifacts[0]);
  return {
    addedTraces: fixed.project.traces.length - partial.project.traces.length,
    addedVias: fixed.project.vias.length - partial.project.vias.length,
    missingBefore: partial.airwires.length,
    openCopperBefore: partial.openCopper.length,
    keptTraces: partial.project.traces.length,
    keptVias: partial.project.vias.length,
    after: preview.after,
    kicad: {
      violations: report.violations.length,
      unconnected: report.unconnected_items.length,
      parityErrors: report.schematic_parity.length,
    },
  };
}

async function checkCopper(template, project, removals) {
  for (const [type, items] of [
    ["deleteTrace", project.traces],
    ["deleteVia", project.vias],
  ]) {
    for (const item of items) {
      const base = await host.call("import", project);
      const partial = await host.call("apply", {
        expectedRevision: base.project.revision,
        commands: [{ type, id: item.id }],
      });
      const name = `${template} · ${item.id}`;
      const result = await reconnect(partial, name);
      if (type === "deleteVia") {
        assert.equal(result.addedVias, 1, name);
        assert.equal(result.addedTraces, 0, name);
      }
      removals.push({
        template,
        type,
        id: item.id,
        net: item.netId,
        ...result,
      });
    }
    if (items.length)
      console.log(
        "  ✓",
        template,
        "· réparations après retrait",
        type === "deleteVia" ? "de vias" : "de pistes",
        items.length,
      );
  }
}

async function checkRepairs(template, project, repairs) {
  for (const component of project.components) {
    const name = `${template} · ${component.reference}`;
    const moved = await relocate(project, component);
    const result = await reconnect(moved, name);
    const target = moved.project.components.find((c) => c.id === component.id);
    repairs.push({
      template,
      component: component.id,
      position: target.position,
      rotation: target.rotation,
      ...result,
    });
    console.log("  ✓", name, "· cuivre conservé, routage réparé");
  }
}

// The host includes the local path in an ERC or DRC rejection. Keep the
// diagnostic readable in CI after the temporary workspace has been cleaned.
async function readReport(message) {
  const start = message.lastIndexOf(dir);
  if (start < 0) return "";
  const path = resolve(message.slice(start).trim());
  if (
    relative(dir, path).startsWith("..") ||
    !["erc.rpt", "drc.json"].includes(basename(path))
  )
    return "";
  return readFile(path, "utf8").catch(() => "");
}

// An empty DRC report alone would also pass if the exported rule area were
// missing or rotated twice. Check the same board with known faults on each face.
async function checkAntenna(project) {
  project.board.width = 205;
  project.board.height = 155;
  const module = project.components.find(
    (c) => c.definitionId === "esp32-devkit",
  );
  module.rotation = 37;
  module.position = { x: 148, y: 78 };
  const initial = await host.call("import", project);
  const preview = await host.call("previewPcbLayout", {
    expectedRevision: initial.project.revision,
  });
  const routed = await host.call("applyPcbLayout", {
    previewId: preview.id,
    expectedRevision: preview.revision,
  });
  assert.ok((await host.call("manufacture")).success);
  const angle = (module.rotation * Math.PI) / 180;
  const points = [-5, 5].map((x) => ({
    x: module.position.x + x * Math.cos(angle) + 25 * Math.sin(angle),
    y: module.position.y + x * Math.sin(angle) - 25 * Math.cos(angle),
  }));
  const layers = ["F.Cu", "B.Cu"];
  const faulty = await host.call("apply", {
    expectedRevision: routed.project.revision,
    commands: layers.map((layer) => ({
      type: "addTrace",
      netId: routed.project.nets[0].id,
      points,
      width: 0.3,
      layer,
    })),
  });
  assert.ok(faulty.diagnostics.some((d) => d.code === "drc.antenna"));
  const failure = await host.call("manufacture").then(
    () => assert.fail("KiCad a accepté du cuivre sous l’antenne."),
    (error) => error,
  );
  const raw = await readReport(failure.message);
  assert.ok(raw, failure.message);
  const blocked = JSON.parse(raw).violations.filter(
    (v) => v.type === "items_not_allowed",
  );
  assert.equal(blocked.length, layers.length);
  for (const layer of layers) {
    assert.ok(
      blocked.some((v) => v.items.some((i) => i.description.includes(layer))),
    );
  }
  console.log("✓ Antenne à 37° · les deux pistes interdites ont été détectées");
}
// Build through the workbench commands. The USB-powered module is the only
// supply. Each interchangeable return must also work in KiCad's ERC.
async function checkUsbBoard(ground) {
  const { project } = await host.call("session");
  const blank = await host.call("createProject", {
    id: "usb-board-" + ground,
    expectedRevision: project.revision,
    start: {
      type: "blank",
      name: "USB " + ground,
      boardWidth: 80,
      boardHeight: 42,
    },
  });
  const parts = await host.call("apply", {
    expectedRevision: blank.project.revision,
    commands: ["esp32-devkit", "resistor-smd"].map((definitionId) => ({
      type: "insertComponent",
      definitionId,
    })),
  });
  const [mcu, resistor] = parts.project.components;
  assert.equal(mcu.rotation, 90);
  assert.deepEqual(parts.placementLocks, [mcu.id]);
  const wired = await host.call("apply", {
    expectedRevision: parts.project.revision,
    commands: [
      ["1", "1"],
      [ground, "2"],
    ].map(([pinId, terminal]) => ({
      type: "connectPins",
      from: { componentId: mcu.id, pinId },
      to: { componentId: resistor.id, pinId: terminal },
    })),
  });
  assert.equal(wired.project.nets[1].name, "GND");
  const preview = await host.call("previewPcbLayout", {
    expectedRevision: wired.project.revision,
  });
  const result = await host.call("applyPcbLayout", {
    expectedRevision: preview.revision,
    previewId: preview.id,
  });
  assert.deepEqual(result.project.components[0], mcu);
  assert.deepEqual(result.airwires, []);
  assert.deepEqual(result.openCopper, []);
  const production = await host.call("manufacture");
  assert.ok(production.success);
  const report = await checkReport(production.artifacts[0]);
  console.log("✓ Carte USB créée sans gabarit · retour par GND", ground);
  return {
    ground,
    kicad: report.kicad_version,
    lengthMm: preview.after.lengthMm,
    vias: preview.after.vias,
    traces: result.project.traces.length,
  };
}

const templates = [
  "resistorLab",
  "linearSupply",
  "rectifierSupply",
  "timerOscillator",
  "powerDriver",
  "motorDriver",
  "opticalLab",
  "displayLab",
  "gardenRobot",
  "rainwaterSystem",
  "solarCharging",
  "machineCarriage",
  "conveyorCell",
  "pneumaticStation",
  "robotArm",
];
try {
  const { engines, session: demo } = await host.call("bootstrap");
  if (!engines.some((e) => e.id === "kicad" && e.available))
    throw Error(
      "KiCad CLI requis. Renseignez GEN_KICAD_CLI ou ajoutez kicad-cli au PATH.",
    );
  let cards = 0,
    nets = 0,
    length = 0,
    vias = 0;
  let standaloneLength = 0,
    standaloneVias = 0;
  const failures = [];
  const results = [];
  const repairs = [];
  const removals = [];
  for (const [index, template] of templates.entries()) {
    try {
      const { project } = await host.call("generate", {
        template,
        name: template,
        inputVoltage: template === "solarCharging" ? 6 : 12,
        loadCurrent: template === "timerOscillator" ? 0.02 : 1,
        boardWidth: index < 6 ? 120 : 200,
        boardHeight: index < 6 ? 90 : 140,
      });
      const boards = project.assembly
        ? [
            project.assembly.active,
            ...project.assembly.designs.map((b) => b.id),
          ]
        : ["main"];
      const measurements = [];
      for (const boardId of boards) {
        const session = await host.call("session", { boardId });
        const expectedRevision = session.project.revision;
        const baseline = await host.call("previewPcbLayout", {
          boardId,
          expectedRevision,
          mode: "routing",
        });
        const proposal = await host.call("previewPcbLayout", {
          boardId,
          expectedRevision,
        });
        assert.ok(proposal.applicable, proposal.warnings.join("\n"));
        assert.equal(proposal.after.errors, 0);
        assert.equal(proposal.after.missingConnections, 0);
        assert.equal(baseline.after.errors, 0);
        assert.equal(baseline.after.missingConnections, 0);
        assert.ok(
          proposal.poses.every((p) => !session.placementLocks.includes(p.id)),
        );
        const result = await host.call("applyPcbLayout", {
          boardId,
          expectedRevision,
          previewId: proposal.id,
        });
        assert.deepEqual(result.project.nets, session.project.nets);
        assert.deepEqual(result.airwires, []);
        assert.deepEqual(result.openCopper, []);
        assert.deepEqual(result.project.schematic, session.project.schematic);
        assert.deepEqual(result.silkscreens[boardId], proposal.silkscreen);
        measurements.push({
          template,
          boardId,
          components: session.project.components.length,
          locked: session.placementLocks.length,
          moved: proposal.poses.length,
          printedReferences: Object.keys(proposal.silkscreen).length,
          nets: session.project.nets.length,
          routing: baseline.after,
          combined: proposal.after,
        });
        standaloneLength += baseline.after.lengthMm;
        standaloneVias += baseline.after.vias;
        length += proposal.after.lengthMm;
        vias += proposal.after.vias;
        nets += result.project.nets.length;
      }
      const result = await host.call("manufacture");
      assert.ok(result.success, result.output);
      assert.equal(result.artifacts.length, boards.length);
      for (const [i, path] of result.artifacts.entries()) {
        const report = await checkReport(path);
        const gerbers = (await readdir(join(path, "gerbers"))).length;
        const drill = (await readdir(join(path, "drill"))).length;
        assert.ok(gerbers > 0);
        assert.ok(drill > 0);
        results.push({
          ...measurements[i],
          kicad: {
            version: report.kicad_version,
            violations: report.violations.length,
            unconnected: report.unconnected_items.length,
            parityErrors: report.schematic_parity.length,
            gerbers,
            drill,
          },
        });
        cards++;
      }
      console.log("✓", template, boards.join(" + "));
      if ((testRepairs || testCopper) && boards.length === 1) {
        const original = (await host.call("session")).project;
        if (testRepairs) await checkRepairs(template, original, repairs);
        if (testCopper) await checkCopper(template, original, removals);
      }
    } catch (error) {
      console.error("✕", template, error.message);
      const report = await readReport(error.message);
      if (report) console.error(report.slice(0, 3000));
      failures.push(template);
    }
  }
  assert.deepEqual(failures, []);
  assert.equal(cards, 19);
  assert.equal(nets, 153);
  if (testRepairs) assert.equal(repairs.length, 90);
  assert.ok(length < standaloneLength);
  assert.ok(vias < standaloneVias);
  await checkAntenna(demo.project);
  const usbBoards = [];
  for (const ground of ["14", "20", "26"]) {
    usbBoards.push(await checkUsbBoard(ground));
  }
  if (evidence) {
    await mkdir(evidence, { recursive: true });
    const report = {
      cards,
      nets,
      routing: { lengthMm: standaloneLength, vias: standaloneVias },
      combined: { lengthMm: length, vias },
      results,
      usbBoards,
      ...(testRepairs ? { repairs } : {}),
      ...(testCopper ? { removals } : {}),
    };
    await writeFile(
      join(evidence, "pcb.json"),
      JSON.stringify(report, null, 2) + "\n",
    );
  }
  console.log(
    `${cards} cartes · ${nets} réseaux · ${standaloneLength.toFixed(1)} → ${length.toFixed(1)} mm · ${standaloneVias} → ${vias} vias`,
  );
} finally {
  await host.close();
  await rm(dir, { recursive: true, force: true });
}
