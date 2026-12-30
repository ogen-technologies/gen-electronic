import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  symlink,
  writeFile,
  rm,
} from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Data, NtExecutable, NtExecutableResource, Resource } from "resedit";
import { embedWindowsIcon } from "../scripts/release/windows-setup.mjs";
import {
  entry,
  verified,
  validateViewport,
  version,
} from "../scripts/release/evidence.mjs";

test("the Windows package replaces the existing icon group with every size of the application icon", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "genelec-icon-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "GenElectronic.exe");
  const icon = new URL(
    "../apps/desktop/src-tauri/icons/icon.ico",
    import.meta.url,
  );
  const { icons } = Data.IconFile.from(await readFile(icon));
  const exe = NtExecutable.createEmpty(false, false);
  const resources = NtExecutableResource.from(exe);
  Resource.IconGroupEntry.replaceIconsForResource(resources.entries, 1, 1033, [
    icons[0].data,
  ]);
  resources.outputResource(exe);
  await writeFile(path, Buffer.from(exe.generate()));

  await embedWindowsIcon(path, icon);
  const { entries } = NtExecutableResource.from(
    NtExecutable.from(await readFile(path)),
  );
  const groups = Resource.IconGroupEntry.fromEntries(entries);
  assert.equal(groups.length, 1);
  const images = groups[0].getIconItemsFromEntries(entries);
  assert.deepEqual(
    images.map((image) => image.width || 256),
    [16, 24, 32, 48, 64, 128, 256],
  );
  assert.deepEqual(
    images.map((image) => image.bin),
    icons.map(({ data }) => data.bin),
  );
});

test("a previous release of the same version cannot qualify the requested revision", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "genelec-release-revision-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "source"));
  const previous = "a".repeat(40);
  await writeFile(
    join(dir, "source/receipt.json"),
    JSON.stringify({ version, clean: true, revision: previous }),
  );
  const run = promisify(execFile);
  const script = fileURLToPath(
    new URL("../scripts/qualification.mjs", import.meta.url),
  );
  const args = [script, "--target", "ubuntu-24.04", "--dir", dir, "--revision"];
  // Keep the HEAD test meaningful when the suite itself was downloaded as a ZIP.
  await run("git", ["init", "--quiet"], { cwd: dir });
  await run(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--allow-empty",
      "--no-gpg-sign",
      "-m",
      "fixture",
    ],
    { cwd: dir },
  );
  await assert.rejects(
    run(process.execPath, [...args, "HEAD"], { cwd: join(dir, "source") }),
    (error) => error.code === 2 && error.stderr.includes("HEAD indisponible"),
  );
  for (const requested of ["HEAD", "b".repeat(40)]) {
    await assert.rejects(
      run(process.execPath, [...args, requested], { cwd: dir }),
      (error) =>
        error.code === 2 &&
        error.stderr.includes(
          `Essais de la révision ${previous}, révision demandée`,
        ),
    );
  }
  await assert.rejects(
    run(process.execPath, [...args, previous]),
    (error) =>
      error.code === 2 &&
      error.stderr.includes("Justificatif ou SHA-256 absent"),
  );
});

test("qualification checks immutable local artifacts and rendered GPU poses", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "genelec-qualification-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "package");
  await writeFile(path, "candidate");
  const ref = await entry(dir, path);
  assert.equal(await verified(dir, ref), path);
  await writeFile(path, "rebuilt");
  await assert.rejects(verified(dir, ref), /Empreinte/);
  if (process.platform !== "win32") {
    await symlink(process.execPath, join(dir, "elsewhere"));
    await assert.rejects(entry(dir, join(dir, "elsewhere")), /hors/);
  }
  const v = {
    platform: "linux",
    runtime: "electron",
    sample: "rendered-camera-pose",
    scenario: "robotArm",
    viewport: [1920, 1080],
    renderer: "Intel UHD",
    frames: 120,
    p95Ms: 16,
  };
  const trace = new Array(120).fill(16);
  assert.equal(validateViewport(v, trace, "ubuntu-24.04"), 16);
  assert.throws(() =>
    validateViewport({ ...v, renderer: "llvmpipe" }, trace, "ubuntu-26.04"),
  );
  assert.throws(() => validateViewport(v, trace.slice(1), "ubuntu-24.04"));
  assert.throws(() =>
    validateViewport({ ...v, p95Ms: 40 }, trace.fill(40), "ubuntu-24.04"),
  );
});
