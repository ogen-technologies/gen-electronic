import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { CoreClient } from "../apps/electron/core-client.cjs";
import {
  createDocuments,
  projectArgument,
} from "../apps/electron/documents.cjs";
function documentCore(dir) {
  return new CoreClient(
    resolve(
      "target/debug/gen-host" + (process.platform === "win32" ? ".exe" : ""),
    ),
    dir,
    () => {},
    true,
  );
}

test("native project transactions survive interruption, stale saves, invalid opens and external changes", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "genelec-files-"));
  let core = documentCore(dir);
  let id = 1;
  const rpc = (method, params = {}) =>
    core.request({ id: id++, method, params });
  t.after(async () => {
    await core.close();
    await rm(dir, { recursive: true, force: true });
  });
  const file = join(dir, "Nouveau projet.genelec"),
    bad = join(dir, "illisible.genelec");
  const { project } = await rpc("generate", {
    template: "machineCarriage",
    name: "Projet mécanique",
    inputVoltage: 12,
    loadCurrent: 1,
    boardWidth: 120,
    boardHeight: 90,
  });
  let revision = project.revision;
  const saved = await rpc("desktopSave", {
    path: file,
    expectedRevision: revision,
  });
  assert.equal(saved.session.dirty, false);
  const archive = await readFile(file);
  assert.equal(archive.subarray(0, 2).toString(), "PK");
  const { project: edited } = await rpc("apply", {
    expectedRevision: revision,
    commands: [{ type: "renameProject", name: "Second état" }],
  });
  await core.close();
  core = documentCore(dir);
  const info = await rpc("desktopInfo");
  assert.equal(info.dirty, true);
  assert.equal(info.bound, true);
  assert.equal(info.name, "Second état");
  await assert.rejects(
    rpc("desktopSave", { expectedRevision: revision }),
    /changé/,
  );
  revision = edited.revision;
  await writeFile(bad, "invalid");
  await assert.rejects(
    rpc("desktopOpen", { path: bad, expectedRevision: revision }),
  );
  assert.deepEqual((await rpc("session")).project, edited);
  await writeFile(file, "external");
  await assert.rejects(
    rpc("desktopSave", { expectedRevision: revision }),
    /sur disque/,
  );
  assert.equal(await readFile(file, "utf8"), "external");
  await writeFile(file, archive);
  const opened = await rpc("desktopOpen", {
    path: file,
    expectedRevision: revision,
  });
  assert.deepEqual(
    { ...opened.session.project, revision: project.revision },
    project,
  );
  assert.equal(opened.session.canUndo, false);
  await core.close();
  core = documentCore(dir);
  assert.equal((await rpc("desktopInfo")).dirty, false);
});

test("new projects have independent recovery, history and file destinations", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "genelec-new-"));
  let core = documentCore(dir),
    sequence = 1;
  const rpc = (method, params = {}) =>
    core.request({ id: sequence++, method, params });
  t.after(async () => {
    await core.close();
    await rm(dir, { recursive: true, force: true });
  });
  const original = (await rpc("session")).project;
  const originalFile = join(dir, "Original.genelec");
  await rpc("desktopSave", {
    expectedRevision: original.revision,
    path: originalFile,
  });
  const archive = await readFile(originalFile);
  const create = {
    id: "essai-vide",
    expectedRevision: original.revision,
    start: {
      type: "blank",
      name: " Essai vide ",
      boardWidth: 120,
      boardHeight: 90,
    },
  };
  await assert.rejects(
    rpc("createProject", {
      ...create,
      expectedRevision: original.revision + 1,
    }),
    /changé/,
  );
  await assert.rejects(
    rpc("createProject", {
      ...create,
      start: { ...create.start, boardWidth: 0 },
    }),
    /Dimensions/,
  );
  assert.deepEqual((await rpc("session")).project, original);
  assert.equal((await rpc("desktopInfo")).bound, true);
  const fresh = await rpc("createProject", create);
  assert.equal(fresh.project.name, "Essai vide");
  assert.equal(fresh.canUndo, false);
  assert.equal(fresh.canRedo, false);
  assert.equal(fresh.dirty, true);
  await assert.rejects(rpc("undo"), /Aucune action/);
  await core.close();
  core = documentCore(dir);
  assert.deepEqual((await rpc("session")).project, fresh.project);
  const info = await rpc("desktopInfo");
  assert.equal(info.dirty, true);
  assert.equal(info.bound, false);
  await assert.rejects(
    rpc("desktopSave", { expectedRevision: info.revision }),
    /nom de fichier/,
  );
  await rpc("desktopSave", {
    expectedRevision: info.revision,
    path: join(dir, "Essai vide.genelec"),
  });
  assert.deepEqual(await readFile(originalFile), archive);
  assert.equal((await rpc("desktopInfo")).dirty, false);
  const second = await rpc("createProject", {
    ...create,
    id: "autre-essai",
    expectedRevision: info.revision,
  });
  assert.notEqual(fresh.project.id, second.project.id);
  assert.equal(second.canUndo, false);
});

test("OS open queue keeps the user's path and cancellation preserves the document", async () => {
  let calls = [];
  const d = createDocuments({
    request: async (method, p) => {
      calls.push([method, p]);
      return method === "desktopInfo"
        ? { revision: 3, dirty: true, bound: false, name: "A" }
        : {};
    },
    notify: () => {},
    parent: () => null,
    dialogs: {
      showMessageBox: async () => ({ response: 0 }),
      showSaveDialog: async () => ({ canceled: true }),
    },
  });
  const path = projectArgument(["--test", "dossier/projet.GENELEC"], tmpdir());
  d.enqueue(path);
  assert.equal(d.pending(), true);
  assert.equal(await d.run("openPending", 3), null);
  assert.deepEqual(
    calls.map((v) => v[0]),
    ["desktopInfo"],
  );
  assert.equal(d.pending(), false);
});
