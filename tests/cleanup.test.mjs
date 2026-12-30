import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "gen-electronic-clean-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "scripts"));
  for (const script of ["clean.mjs", "pinned-download.mjs"])
    await cp(resolve("scripts", script), join(root, "scripts", script));
  const files = {
    "package.json": '{"version":"0.4.0"}',
    ".gitignore": ".tooling/\ntarget/\nrelease/\n.data/\n",
    "source.rs": "original source",
    ".data/recovery.genelec.json": "user project",
    "target/debug/gen-host": "runnable binary",
    "target/debug/deps/cache": "generated object",
    "target/x86_64-pc-windows-gnu/release/gen-host.exe": "Windows binary",
    "target/x86_64-pc-windows-gnu/release/deps/old.rlib": "cross-build cache",
    ".tooling/occt/sysroot/usr/include/header.hxx": "extracted header",
    ".tooling/occt/package.deb": "CAD archive",
    ".tooling/movement-tests/movement.js": "compiled test bundle",
    ".tooling/release-validation/coupled/firmware/sdk/tool": "test SDK",
    ".tooling/release-validation/coupled/recordings/run.json": "trace",
    ".tooling/release-validation/windows/msys/ucrt64/bin/tool.exe":
      "extracted tool",
    ".tooling/windows/msys/.verified/checksum": "extraction marker",
    ".tooling/windows/runtime.pkg.tar.zst": "Windows archive",
    ".tooling/native/runtime/bin/ngspice": "native engine",
    ".tooling/native/archives/source.tar.gz": "verified source archive",
    ".tooling/native/validation/firmware/old-build.elf": "generated firmware",
    ".tooling/native/world-validation/world-qualification.json":
      "qualification report",
    ".tooling/multiphysics/registers/firmware/program.elf": "test firmware",
    "release/linux/GenElectronic/program": "portable app",
    "release/linux/gen-electronic_0.3.1_amd64.deb": "old release",
    "release/linux/gen-electronic_0.4.0_amd64.deb": "current release",
    "release/linux/gen-electronic_0.5.0_amd64.deb": "future release",
    "release/linux/custom-backup.deb": "unrecognized artifact",
    "release/windows/SHA256SUMS":
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  GenElectronic-0.3.1-windows-x64-Setup.exe\n",
    "release/windows/GenElectronic-0.3.1-windows-x64-Setup.exe":
      "referenced installer",
    "release/windows/gen-electronic_0.3.1_windows-x64.zip": "old build",
  };
  for (const [name, text] of Object.entries(files)) {
    await mkdir(join(root, name, ".."), { recursive: true });
    await writeFile(join(root, name), text);
  }
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  execFileSync("git", ["add", "source.rs", "package.json", ".gitignore"], {
    cwd: root,
  });
  const run = (args = [], env = {}) =>
    spawnSync(process.execPath, [join(root, "scripts/clean.mjs"), ...args], {
      cwd: root,
      env: { ...process.env, GEN_DATA_DIR: "", ...env },
      encoding: "utf8",
    });
  return { root, files, run };
}

test("cleanup refuses a source archive without its own Git metadata", async (t) => {
  const { root, run } = await fixture(t);
  await rename(join(root, ".git"), join(root, "fixture-git"));
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /clone Git/);
  assert.equal(
    await readFile(join(root, "target/debug/deps/cache"), "utf8"),
    "generated object",
  );
});

test("cleanup preview is read only; execution preserves source, data, runtime and current/future releases", async (t) => {
  const { root, files, run } = await fixture(t);
  const preview = run(["--dry-run"]);
  assert.equal(preview.status, 0, preview.stderr);
  for (const [file, text] of Object.entries(files))
    assert.equal(await readFile(join(root, file), "utf8"), text);
  const cleaned = run();
  assert.equal(cleaned.status, 0, cleaned.stderr);
  const removed = [
    "target/debug/deps/cache",
    "target/x86_64-pc-windows-gnu/release/deps/old.rlib",
    ".tooling/occt/sysroot/usr/include/header.hxx",
    ".tooling/movement-tests/movement.js",
    ".tooling/release-validation/coupled/firmware/sdk/tool",
    ".tooling/release-validation/windows/msys/ucrt64/bin/tool.exe",
    ".tooling/windows/msys/.verified/checksum",
    ".tooling/native/validation/firmware/old-build.elf",
    ".tooling/multiphysics/registers/firmware/program.elf",
    "release/linux/gen-electronic_0.3.1_amd64.deb",
    "release/windows/gen-electronic_0.3.1_windows-x64.zip",
  ];
  for (const file of removed)
    await assert.rejects(readFile(join(root, file)), { code: "ENOENT" });
  for (const [file, text] of Object.entries(files).filter(
    ([file]) => !removed.includes(file),
  ))
    assert.equal(await readFile(join(root, file), "utf8"), text);
  assert.equal(run().status, 0, "repeated cleanup must be harmless");
});

test("build cleanup removes replaced candidates but keeps verified releases, projects and the latest installer", async (t) => {
  const { root, run } = await fixture(t);
  const commit = (label) => {
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Cleanup test",
        "-c",
        "user.email=cleanup@example.invalid",
        "commit",
        "--allow-empty",
        "--quiet",
        "-m",
        label,
      ],
      { cwd: root },
    );
    return execFileSync("git", ["rev-parse", "--short=7", "HEAD"], {
      cwd: root,
      encoding: "utf8",
    }).trim();
  };
  const candidate = (revision) => `release/candidates/0.4.0-${revision}`;
  const previous = candidate(commit("Previous build"));
  const qualified = candidate(commit("Qualified build"));
  const project = candidate(commit("Project fixtures"));
  const latest = candidate(commit("Current build"));
  const installer = "/ubuntu-26.04/gen-electronic_0.4.0_amd64.deb";
  const archive = previous.replace("/candidates/", "/archives/") + installer;
  const make = async (path) => {
    await mkdir(join(root, path, ".."), { recursive: true });
    await writeFile(join(root, path), "asset");
  };
  const portable = "release/linux/gen-electronic-0.4.0-linux-amd64.tar.gz";
  const extracted = "release/linux/GenElectronic/program";
  const sysroot = ".tooling/release-validation/windows/sys/usr/bin/tool";
  const compiledLibrary = "target/release/libgen_host.rlib";
  for (const path of [
    previous + installer,
    qualified + installer,
    qualified + "/qualification.json",
    project + installer,
    project + "/source/Projet.genelec",
    latest + "/source/test.log",
    archive,
    portable,
    sysroot,
    compiledLibrary,
  ])
    await make(path);

  let result = run(["--builds", "--dry-run"]);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!result.stdout.includes(previous));
  await make(latest + installer);
  result = run(["--builds", "--dry-run"]);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes(previous));
  assert.equal(
    await readFile(join(root, previous + installer), "utf8"),
    "asset",
  );

  result = run(["--builds"]);
  assert.equal(result.status, 0, result.stderr);
  for (const path of [
    previous + installer,
    extracted,
    sysroot,
    compiledLibrary,
  ])
    await assert.rejects(readFile(join(root, path)), { code: "ENOENT" });
  for (const path of [
    qualified + installer,
    project + "/source/Projet.genelec",
    latest + installer,
    portable,
    archive,
  ])
    assert.equal(await readFile(join(root, path), "utf8"), "asset");
});

test("download cleanup only removes matching locked files from local caches", async (t) => {
  const { root, files, run } = await fixture(t);
  const sha = (text) => createHash("sha256").update(text).digest("hex");
  const source = ".tooling/native/archives/source.tar.gz";
  const cad = ".tooling/occt/package.deb";
  const msys = ".tooling/windows/runtime.pkg.tar.zst";
  const extra = ".tooling/release-validation/windows/electron.zip";
  const locks = {
    "runtime.lock.json": {
      archives: [{ name: "source.tar.gz", checksum: sha(files[source]) }],
    },
    "cad.lock.json": [{ name: "package.deb", sha256: sha(files[cad]) }],
    "windows-engines.lock.json": {
      msys: [{ name: "runtime.pkg.tar.zst", sha256: sha(files[msys]) }],
      upstream: { electron: { name: "electron.zip", sha256: sha("electron") } },
    },
  };
  await mkdir(join(root, "data/native"), { recursive: true });
  for (const [name, content] of Object.entries(locks))
    await writeFile(join(root, "data/native", name), JSON.stringify(content));
  await writeFile(join(root, extra), "electron");
  const custom = ".tooling/occt/custom.deb";
  const different = ".tooling/release-validation/windows/runtime.pkg.tar.zst";
  const alias = ".tooling/windows/electron.zip";
  await writeFile(join(root, custom), files[cad]);
  await writeFile(join(root, different), "local variant");
  await symlink(join(root, extra), join(root, alias));
  const matches = [source, cad, msys, extra];
  const preview = run(["--dry-run", "--downloads"]);
  assert.equal(preview.status, 0, preview.stderr);
  for (const file of matches) {
    assert.ok(preview.stdout.includes(file));
    await readFile(join(root, file));
  }
  const cleaned = run(["--downloads"]);
  assert.equal(cleaned.status, 0, cleaned.stderr);
  for (const file of matches)
    await assert.rejects(readFile(join(root, file)), { code: "ENOENT" });
  assert.equal(await readFile(join(root, custom), "utf8"), files[cad]);
  assert.equal(await readFile(join(root, different), "utf8"), "local variant");
  assert.equal(await readlink(join(root, alias)), join(root, extra));
  assert.equal(
    await readFile(join(root, ".tooling/native/runtime/bin/ngspice"), "utf8"),
    "native engine",
  );
  const repeated = run(["--downloads"]);
  assert.equal(repeated.status, 0, repeated.stderr);
  assert.match(repeated.stdout, /0 éléments/);
});

test("a tracked file inside a cache aborts the entire cleanup before any deletion", async (t) => {
  const { root, run } = await fixture(t);
  execFileSync("git", ["add", "-f", "target/debug/deps/cache"], { cwd: root });
  const result = run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /fichier suivi par Git/);
  assert.equal(
    await readFile(
      join(root, ".tooling/native/validation/firmware/old-build.elf"),
      "utf8",
    ),
    "generated firmware",
  );
});

test("cleanup refuses symbolic parent aliases and protects an explicit application data directory", async (t) => {
  const { root, run } = await fixture(t);
  const external = await mkdtemp(join(tmpdir(), "gen-clean-external-"));
  t.after(() => rm(external, { recursive: true, force: true }));
  await mkdir(join(external, "firmware"));
  await writeFile(join(external, "firmware/keep.txt"), "external data");
  await rm(join(root, ".tooling/native/validation"), { recursive: true });
  await symlink(external, join(root, ".tooling/native/validation"));
  assert.notEqual(run().status, 0);
  assert.equal(
    await readFile(join(external, "firmware/keep.txt"), "utf8"),
    "external data",
  );
  assert.equal(
    await readFile(join(root, "target/debug/deps/cache"), "utf8"),
    "generated object",
  );
  await rm(join(root, ".tooling/native/validation"));
  const explicitData = run([], {
    GEN_DATA_DIR: join(root, "target/debug/deps"),
  });
  assert.notEqual(explicitData.status, 0);
  assert.match(explicitData.stderr, /Données ou métadonnées protégées/);
});
