/** Real optional engines only. Missing engines are reported as missing, never simulated. */
import {
  mkdtemp,
  rm,
  writeFile,
  readdir,
  readFile,
  mkdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Host } from "../helpers/host.mjs";
const directory = await mkdtemp(join(tmpdir(), "gen-electronic-native-"));
const host = new Host(directory, {
    timeoutMs: process.argv.includes("--firmware") ? 660000 : 360000,
  }),
  results = [];
async function check(name, available, run) {
  if (!available) {
    results.push({ engine: name, status: "missing" });
    console.log(`— ${name} : non configuré`);
    return;
  }
  try {
    const detail = await run();
    results.push({ engine: name, status: "passed", detail });
    console.log(`✓ ${name} : ${detail}`);
  } catch (e) {
    results.push({ engine: name, status: "failed", detail: e.message });
    console.error(`✕ ${name} : ${e.message}`);
  }
}
try {
  const boot = await host.call("bootstrap");
  const available = (id) =>
    boot.engines.some((e) => e.id === id && e.available);
  let session = await host.call("generate", {
    name: "Native verification",
    template: "resistorLab",
    inputVoltage: 10,
    loadCurrent: 0.1,
    boardWidth: 120,
    boardHeight: 90,
  });
  await host.call("apply", {
    expectedRevision: session.project.revision,
    commands: [{ type: "setParameter", id: "load", key: "tempco", value: 0 }],
  });
  await check("ngspice", available("ngspice"), async () => {
    session = await host.call("session");
    await host.call("apply", {
      expectedRevision: session.project.revision,
      commands: [
        {
          type: "setSimulation",
          settings: {
            ...session.project.simulationSettings,
            duration: 0.1,
            mode: "detailed",
          },
        },
      ],
    });
    const run = await host.call("simulate");
    const measured = run.samples.at(-1).readings.load.current;
    const expected = 10 / 100.05;
    if (Math.abs(measured - expected) > 1e-5)
      throw Error(`Courant ${measured} A, attendu ${expected} A`);
    if (run.warnings.some((w) => w.includes("ESP32")))
      throw Error("Stimulus ESP32 inattendu sur le banc résistif");
    // A real board created through the public editing API. The benchmark
    // models a 10 mΩ source and a resistor with a 25 °C rating.
    const empty = await host.call("createProject", {
      id: "usb-temperature",
      expectedRevision: (await host.call("session")).project.revision,
      start: {
        type: "blank",
        name: "Banc ESP32",
        boardWidth: 80,
        boardHeight: 42,
      },
    });
    const parts = await host.call("apply", {
      expectedRevision: empty.project.revision,
      commands: ["esp32-devkit", "resistor-smd"].map((definitionId) => ({
        type: "insertComponent",
        definitionId,
      })),
    });
    const [u, r] = parts.project.components;
    let active = await host.call("apply", {
      expectedRevision: parts.project.revision,
      commands: [
        ...[
          ["1", "1"],
          ["14", "2"],
        ].map(([pinId, end]) => ({
          type: "connectPins",
          from: { componentId: u.id, pinId },
          to: { componentId: r.id, pinId: end },
        })),
        { type: "setParameter", id: r.id, key: "resistance", value: 1000 },
        { type: "setParameter", id: r.id, key: "tempco", value: 100 },
      ],
    });
    for (const [ambient, ohms] of [
      [19, 999.4],
      [25, 1000],
      [85, 1006],
    ]) {
      const expected = 3.3 / (ohms + 0.01);
      for (const mode of ["interactive", "detailed"]) {
        active = await host.call("apply", {
          expectedRevision: active.project.revision,
          commands: [
            {
              type: "setSimulation",
              settings: {
                ...active.project.simulationSettings,
                duration: 0.01,
                ambient,
                mode,
              },
            },
          ],
        });
        const result = await host.call("simulate");
        const { current, voltage } = result.samples[0].readings[r.id];
        if (
          !(
            Math.abs(current - expected) < 1e-9 &&
            Math.abs(voltage - ohms * expected) < 1e-8
          )
        )
          throw Error(
            `Banc USB à ${ambient} °C, ${mode} · ${current} A et ${voltage} V`,
          );
      }
    }
    for (const template of ["linearSupply", "rectifierSupply"]) {
      session = await host.call("generate", {
        name: template,
        template,
        inputVoltage: 12,
        loadCurrent: 0.1,
        boardWidth: 120,
        boardHeight: 90,
      });
      await host.call("apply", {
        expectedRevision: session.project.revision,
        commands: [
          {
            type: "setSimulation",
            settings: {
              ...session.project.simulationSettings,
              duration: 0.15,
              mode: "detailed",
            },
          },
        ],
      });
      const result = await host.call("simulate");
      const sample = result.samples.at(-1);
      const voltage = sample.nodes.vout;
      if (
        template === "linearSupply"
          ? Math.abs(voltage - 5) > 0.02
          : voltage < 8 || voltage > 10.7
      )
        throw Error(`${template} : tension SPICE inattendue ${voltage} V`);
      const reading =
        sample.readings[template === "linearSupply" ? "regulator" : "bridge"];
      if (!reading || !Number.isFinite(reading.current) || reading.power < 0)
        throw Error(`${template} : mesure active absente ou invalide`);
    }
    return `Courant DC ${measured.toFixed(8)} A, banc USB à 19, 25 et 85 °C, LDO et redressement vérifiés sur les sorties RAW`;
  });
  await check("KiCad", available("kicad"), async () => {
    session = await host.call("generate", {
      name: "KiCad verification",
      template: "resistorLab",
      inputVoltage: 10,
      loadCurrent: 0.1,
      boardWidth: 120,
      boardHeight: 90,
    });
    const schematic = await host.call("validateSchematic");
    if (!schematic.success) throw Error(schematic.output);
    await host.call("apply", {
      expectedRevision: session.project.revision,
      commands: [{ type: "rotateSymbol", id: "load" }],
    });
    const rotated = await host.call("validateSchematic");
    if (!rotated.success) throw Error(rotated.output);
    await host.call("route");
    const result = await host.call("manufacture");
    if (!result.success) throw Error(result.output);
    const dir = result.artifacts[0];
    const gerbers = await readdir(join(dir, "gerbers"));
    const drill = await readdir(join(dir, "drill"));
    if (!gerbers.length || !drill.length)
      throw Error("Artefacts de fabrication absents");
    const report = JSON.parse(await readFile(join(dir, "drc.json"), "utf8"));
    if (report.violations?.length || report.unconnected_items?.length)
      throw Error("Rapport KiCad non vide");
    for (const template of [
      "linearSupply",
      "rectifierSupply",
      "powerDriver",
      "motorDriver",
      "timerOscillator",
    ]) {
      await host.call("generate", {
        name: template,
        template,
        inputVoltage: 12,
        loadCurrent: template === "timerOscillator" ? 0.01 : 0.1,
        boardWidth: 120,
        boardHeight: 90,
      });
      const result = await host.call("validateSchematic");
      if (!result.success) throw Error(result.output);
    }
    return `6 gabarits et une rotation de symbole relus par KiCad ; ${gerbers.length} fichiers Gerber, ${drill.length} fichier(s) de perçage, DRC natif réussi`;
  });
  const assistant = boot.assistant.configured
    ? await host.call("assistantProbe").catch(() => null)
    : null;
  await check("llama.cpp local", assistant?.ready, async () => {
    const before = (await host.call("session")).project;
    const reply = await host.call("assistantAsk", {
      mode: "design",
      target: "currentProject",
      prompt:
        "Propose de renommer exactement ce projet « Native local review ». Ne change aucune autre propriété.",
    });
    if (
      reply.proposals.length !== 1 ||
      !reply.proposals[0].batch.commands.some(
        (c) => c.type === "renameProject" && c.name === "Native local review",
      )
    )
      throw Error("Le modèle ne propose pas la modification demandée");
    if ((await host.call("session")).project.name !== before.name)
      throw Error("Le projet a changé sans application");
    return "Inférence locale structurée reçue et validée ; aucune modification automatique";
  });
  if (process.argv.includes("--firmware"))
    await check(
      "ESP32 Arduino",
      available("arduino") && available("bridge"),
      async () => {
        await import("./laboratory-esp32.mjs");
        return "Compilation isolée, boucle ADC/PWM et refus des périphériques non pris en charge qualifiés";
      },
    );
  await mkdir(resolve(".tooling"), { recursive: true });
  await writeFile(
    resolve(".tooling/native-validation.json"),
    JSON.stringify({ at: new Date().toISOString(), results }, null, 2) + "\n",
  );
  process.exitCode = results.some((r) => r.status === "failed")
    ? 1
    : results.some((r) => r.status === "missing")
      ? 2
      : 0;
} finally {
  await host.close();
  await rm(directory, { recursive: true, force: true });
}
