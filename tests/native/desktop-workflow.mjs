import { openExamples } from "../helpers/new-project.mjs";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { _electron as electron, expect } from "@playwright/test";
import { plateClearance } from "../helpers/assembly-clearance.mjs";

const exe = resolve(process.argv[2]),
  dir = await mkdtemp(join(tmpdir(), "genelec-parcours-"));
const env = {
  ...process.env,
  GEN_DATA_DIR: dir,
  GEN_ASSISTANT_URL: "http://127.0.0.1:1",
};
let app,
  page,
  seq = 10_000_000;
const rpc = (method, params = {}) =>
  page.evaluate(
    ([m, p, id]) => window.__GEN_ELECTRONIC_NATIVE__.request(m, p, id),
    [method, params, seq++],
  );
async function start(args = []) {
  app = await electron.launch({
    executablePath: exe,
    args,
    env,
    chromiumSandbox: true,
    timeout: 60_000,
  });
  page = await app.firstWindow();
  await page.locator(".workbench").waitFor({ timeout: 60_000 });
}
const doc = join(dir, "Montage complet.genelec"),
  copy = join(dir, "Copie.genelec");
try {
  await start();
  assert.equal(await page.evaluate(() => typeof window.require), "undefined");
  await assert.rejects(rpc("desktopInfo"));
  await openExamples(page);
  await page.getByRole("button", { name: /Chariot Modbus/ }).click();
  await page.getByRole("dialog").locator('button[type="submit"]').click();
  const panel = page.getByRole("complementary", {
    name: "Inspecteur du montage",
  });
  await page
    .locator(".assembly-tree-row")
    .getByRole("button", { name: /Commande.*PCB/ })
    .click();
  await page.getByRole("button", { name: "Cadrer la sélection" }).click();
  const project = async () => (await rpc("session")).project;
  const initial = await project();
  const mount = async () =>
    (await project()).assembly.mounts.find((m) => m.id === "control");
  const before = await mount();
  await page
    .getByRole("button", { name: "Déplacer sur Z", exact: true })
    .focus();
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => (await mount()).position.z)
    .not.toBe(before.position.z);
  await page.keyboard.press("Control+z");
  await expect
    .poll(async () => (await mount()).position.z)
    .toBe(before.position.z);
  await page.getByRole("button", { name: "Tourner la sélection" }).click();
  await page.getByRole("button", { name: "Tourner autour de Y" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => (await mount()).rotation.y)
    .toBe(before.rotation.y + 15);
  const tilted = await project();
  const clearance = plateClearance(tilted, "control");
  assert.ok(
    clearance > 0 &&
      Math.abs(clearance - plateClearance(initial, "control")) < 1e-5,
  );
  assert.deepEqual(
    tilted.assembly.mounts.find((m) => m.id === "drive"),
    initial.assembly.mounts.find((m) => m.id === "drive"),
  );
  await page.getByRole("button", { name: "Câbler", exact: true }).click();
  if (process.env.GEN_QUALIFICATION_DIR) {
    await page.getByLabel("Cadrage 3D").selectOption("fit");
    await page.locator(".three-canvas canvas").screenshot({
      path: join(
        process.env.GEN_QUALIFICATION_DIR,
        "chariot-modbus-rotation.png",
      ),
    });
    console.log(
      `Chariot Modbus · Commande à 15° · jeu minimal mesuré aux huit coins : ${clearance.toFixed(3)} mm`,
    );
  }
  const ends = await panel
    .getByLabel("Départ")
    .locator("option")
    .evaluateAll((os) =>
      os
        .map((o) => o.value)
        .filter(Boolean)
        .map((v) => JSON.parse(v)),
    );
  const free = ends.filter(
    (t) =>
      !initial.assembly.wires.some((w) =>
        [w.from, w.to].some(
          (v) =>
            v.instanceId === t.instanceId &&
            v.componentId === t.componentId &&
            v.pinId === t.pinId,
        ),
      ),
  );
  const from = free[0],
    to = free.find((t) => t.instanceId !== from.instanceId);
  for (const [label, v] of [
    ["Départ", from],
    ["Arrivée", to],
  ])
    await panel.getByLabel(label).selectOption(JSON.stringify(v));
  await panel
    .getByRole("button", {
      name: /Créer le conducteur|Ajouter le conducteur|Relier les bornes/i,
    })
    .click();
  await expect
    .poll(async () => (await project()).assembly.wires.length)
    .toBe(initial.assembly.wires.length + 1);
  await page.keyboard.press("Control+z");
  await expect
    .poll(async () => (await project()).assembly.wires.length)
    .toBe(initial.assembly.wires.length);
  const beforeCancel = await project();
  await app.evaluate(({ dialog }) => {
    dialog.showSaveDialog = async () => ({ canceled: true });
  });
  await openExamples(page);
  const chooser = page.getByRole("dialog");
  await chooser.getByLabel("Nom du projet").fill("Essai de remplacement");
  const saveAndCreate = chooser.getByRole("button", {
    name: "Enregistrer et créer le projet",
  });
  await saveAndCreate.click();
  await expect(saveAndCreate).toBeEnabled();
  await expect(chooser.getByLabel("Nom du projet")).toHaveValue(
    "Essai de remplacement",
  );
  assert.deepEqual(await project(), beforeCancel);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Exporter", exact: true }).click();
  await page.getByRole("button", { name: /Projet portable/ }).click();
  await expect(page.getByRole("dialog").getByRole("status")).toHaveText(
    "Export annulé.",
  );
  await page.keyboard.press("Escape");
  await app.evaluate(({ dialog }, f) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: f });
  }, doc);
  await page.keyboard.press("Control+s");
  await expect.poll(async () => (await rpc("session")).dirty).toBe(false);
  assert.equal((await readFile(doc)).subarray(0, 2).toString(), "PK");
  await app.evaluate(({ dialog }, f) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: f });
  }, copy);
  await page.keyboard.press("Control+Shift+s");
  await expect
    .poll(async () =>
      readFile(copy).then(
        () => true,
        () => false,
      ),
    )
    .toBe(true);
  const saved = await project();
  const exported = await rpc("exportDesign");
  assert.ok(exported.files.some((f) => f.name.includes("board.kicad_pcb")));
  const step = await rpc("stepPart", {
    features: saved.assembly.parts[0].features,
  });
  assert.match(step, /ISO-10303-21/);
  const faulty = await rpc("machineRun", {
    expectedRevision: saved.revision,
    duration: 0.55,
    unplug: "W0",
  });
  assert.ok(
    faulty.dropped >= 8 && faulty.samples.at(-1).positions.carriage < 0.001,
  );
  const bad = join(dir, "Fichier endommagé.genelec");
  await writeFile(bad, "corrompu");
  await app.evaluate(({ dialog }, f) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] });
  }, bad);
  await page.keyboard.press("Control+o");
  await expect(
    page.getByText(/Archive .genelec illisible/).first(),
  ).toBeVisible();
  assert.deepEqual(await project(), saved);
  // Exercise OS file activation while the first instance is already rendering.
  if (process.platform === "linux" && process.env.GEN_DESKTOP_ENTRY)
    await promisify(execFile)(
      "gio",
      ["launch", process.env.GEN_DESKTOP_ENTRY, doc],
      { env },
    );
  else await promisify(execFile)(exe, [doc], { env, timeout: 30000 });
  await expect
    .poll(async () => (await project()).revision)
    .toBeGreaterThan(saved.revision);
  const opened = await project();
  assert.deepEqual({ ...opened, revision: saved.revision }, saved);
  await app.close();
  app = null;
  await start([copy]);
  await expect
    .poll(async () => (await project()).revision)
    .toBeGreaterThan(opened.revision);
  assert.deepEqual({ ...(await project()), revision: saved.revision }, saved);
  const originalArchive = await readFile(copy);
  await page
    .getByRole("button", { name: "Nouveau projet", exact: true })
    .click();
  const creation = page.getByRole("dialog", { name: "Nouveau projet" });
  await expect(creation.getByLabel("Nom du projet")).toBeFocused();
  if (process.env.GEN_QUALIFICATION_DIR) {
    await page.mouse.move(0, 0);
    await page.screenshot({
      path: join(process.env.GEN_QUALIFICATION_DIR, "nouveau-projet.png"),
      animations: "disabled",
    });
  }
  await creation.getByLabel("Nom du projet").fill("Carte de mesures");
  await creation
    .getByRole("button", { name: "Créer le projet", exact: true })
    .click();
  const firstPart = page.getByRole("button", {
    name: "Ajouter le premier composant",
  });
  await expect(firstPart).toBeVisible();
  const blank = await project();
  assert.notEqual(blank.id, saved.id);
  assert.equal(blank.components.length, 0);
  if (process.env.GEN_QUALIFICATION_DIR) {
    await page.screenshot({
      path: join(process.env.GEN_QUALIFICATION_DIR, "premier-composant.png"),
      animations: "disabled",
    });
  }
  await app.evaluate(({ dialog }) => {
    dialog.showSaveDialog = async () => ({ canceled: true });
  });
  await page.keyboard.press("Control+n");
  await creation
    .getByRole("button", { name: "Enregistrer et créer le projet" })
    .click();
  await expect(
    creation.getByRole("button", { name: "Enregistrer et créer le projet" }),
  ).toBeEnabled();
  assert.deepEqual(await project(), blank);
  await page.keyboard.press("Escape");
  const blankFile = join(dir, "Carte de mesures.genelec");
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, blankFile);
  await page.keyboard.press("Control+s");
  await expect.poll(async () => (await rpc("session")).dirty).toBe(false);
  const decoded = await rpc("readPortable", {
    archive: (await readFile(blankFile)).toString("base64"),
  });
  assert.deepEqual(decoded, blank);
  assert.deepEqual(await readFile(copy), originalArchive);
  console.log(
    "OK desktop workflow · projet vide, exemples, fichiers, récupération, activation, édition 3D, annulation, câblage, rupture, KiCad, STEP, assistant hors ligne",
  );
} finally {
  try {
    await app?.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
