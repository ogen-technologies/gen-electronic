const { join } = require("node:path");
const {
  readFile,
  readdir,
  access,
  mkdir,
  writeFile,
} = require("node:fs/promises");
const { createHash } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { Script } = require("node:vm");
const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { CoreClient } = require("./core-client.cjs");
const { readResource, ORIGIN } = require("./resources.cjs");

(async () => {
  let core, directory;
  const windows = process.platform === "win32",
    executable = (name) => name + (windows ? ".exe" : "");
  const timeout = setTimeout(() => {
    console.error("Contrôle interrompu : moteur sans réponse.");
    process.exitCode = 1;
    void core?.close();
  }, 15000);
  try {
    const resources = join(__dirname, "..");
    for (const file of (await readdir(__dirname)).filter((name) =>
      name.endsWith(".cjs"),
    )) {
      const source = await readFile(join(__dirname, file), "utf8");
      new Script(source, { filename: file });
      for (const match of source.matchAll(/require\("(\.\/[^"\n]+)"\)/g))
        await access(join(__dirname, match[1]));
    }
    const version = (
      await readFile(join(resources, "../version"), "utf8")
    ).trim();
    for (const asset of ["index.html", "startup.js", "startup.css"])
      await readResource(join(resources, "ui"), ORIGIN + "/" + asset);
    directory = await mkdtemp(join(tmpdir(), "gen-electronic-check-"));
    const native = join(resources, "native");
    const manifest = JSON.parse(
      await readFile(join(native, "manifest.json"), "utf8"),
    );
    for (const [file, expected] of Object.entries(manifest.hashes)) {
      const actual = createHash("sha256")
        .update(await readFile(join(native, file)))
        .digest("hex");
      if (actual !== expected)
        throw Error(`Ressource native altérée : ${file}`);
    }
    const sandboxDirectory = join(directory, "sandbox");
    await mkdir(join(sandboxDirectory, "tmp"), { recursive: true });
    await writeFile(join(directory, "outside-sandbox"), "verification-only");
    const sandbox = join(native, executable("bin/gen-build-sandbox"));
    const nativeCheck = spawnSync(
      sandbox,
      [
        sandboxDirectory,
        native,
        sandboxDirectory,
        join(native, executable("bin/gen-esp32-bridge")),
        join(
          native,
          windows ? "lib/libqemu-xtensa.dll" : "lib/libqemu-xtensa.so",
        ),
        join(native, "share/esp32"),
        "--check",
      ],
      { encoding: "utf8", timeout: 5000 },
    );
    if (
      nativeCheck.status !== 0 ||
      !nativeCheck.stdout.includes("ESP32 bridge ABI 1")
    )
      throw Error(`Moteur ESP32 invalide : ${nativeCheck.stderr}`);
    const denied = spawnSync(
      sandbox,
      [
        sandboxDirectory,
        native,
        sandboxDirectory,
        ...(windows
          ? [
              join(
                process.env.SystemRoot || "C:\\Windows",
                "System32",
                "findstr.exe",
              ),
              "verification-only",
            ]
          : ["/bin/cat"]),
        join(directory, "outside-sandbox"),
      ],
      { encoding: "utf8", timeout: 5000 },
    );
    if (
      denied.error ||
      denied.status === null ||
      denied.status === 0 ||
      denied.stdout
    )
      throw Error("Le confinement natif n’a pas refusé la lecture extérieure");
    const spice = spawnSync(
      join(native, executable("bin/ngspice")),
      ["--version"],
      {
        encoding: "utf8",
        timeout: 5000,
      },
    );
    if (spice.status !== 0 || !spice.stdout.includes("ngspice-47"))
      throw Error(`Moteur SPICE invalide : ${spice.stderr}`);
    core = new CoreClient(join(resources, executable("gen-host")), directory);
    const boot = await core.request({ id: 1, method: "bootstrap", params: {} });
    if (
      !Array.isArray(boot.catalog) ||
      !boot.catalog.length ||
      !boot.session.project
    )
      throw Error("Démarrage du moteur incomplet.");
    console.log(
      `Gen Electronic : Electron ${version}, interface, bootstrap Rust, intégrité des moteurs, ABI ESP32 et isolation validés (${boot.catalog.length} composants). L’affichage se vérifie avec --smoke-test sur un bureau.`,
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    clearTimeout(timeout);
    await core?.close();
    if (directory) await rm(directory, { recursive: true, force: true });
  }
})();
