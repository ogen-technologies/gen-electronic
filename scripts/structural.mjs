// Provision the two independent FEM executables and corresponding sources for offline Linux builds.
import { digest, pinned } from "./pinned-download.mjs";
import {
  mkdir,
  readFile,
  writeFile,
  copyFile,
  chmod,
  rename,
  mkdtemp,
  rm,
} from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
const root = fileURLToPath(new URL("../", import.meta.url));
if (process.argv.includes("--for-tests") && process.env.GEN_NATIVE_DIR) {
  for (const name of ["gmsh", "ccx"]) {
    const executable = process.platform === "win32" ? name + ".exe" : name;
    const path =
      process.env["GEN_" + name.toUpperCase()] ||
      join(process.env.GEN_NATIVE_DIR, "structural", executable);
    if (!existsSync(path)) throw Error(`Exécutable de calcul absent · ${path}`);
  }
  console.log("Outils de calcul mécanique fournis par GEN_NATIVE_DIR.");
  process.exit(0);
}
if (process.platform !== "linux" || process.arch !== "x64")
  throw Error(
    "Ces archives sont destinées à Linux x64. Configurez GEN_GMSH et GEN_CCX sur les autres plateformes.",
  );
const cache = join(root, ".tooling/multiphysics/downloads"),
  runtime = join(root, ".tooling/native/runtime/structural");
await mkdir(cache, { recursive: true });
await mkdir(runtime, { recursive: true });
const gcc = "https://archive.ubuntu.com/ubuntu/pool/main/g/gcc-7/";
const archives = [
  [
    "https://gmsh.info/bin/Linux/gmsh-4.15.2-Linux64.tgz",
    "6c62116e072db29fd1f701fdb9d3d34b46ed5373545063e177b965a008274745",
  ],
  [
    "https://www.dhondt.de/ccx_2.24.tar.bz2",
    "bc8625a6db3aa2db66c842c2ebeaf730428fa7bc77dfa53220488c3125c6ba17",
  ],
  [
    "https://gmsh.info/src/gmsh-4.15.2-source.tgz",
    "be3f66f225d27ba9fa014f07e83169285da8a051b0e8ab7103d88066b39bdd3e",
  ],
  [
    "https://www.dhondt.de/ccx_2.24.src.tar.bz2",
    "aacf7a861a3612f742171dfbe6e3dbecf4b1b59ddd1188f3a45fd51b25639005",
  ],
  [
    gcc + "libgfortran4_7.5.0-3ubuntu1~18.04_amd64.deb",
    "f89b2473bc251ba0c8eb9479ad31d5f96019e2ea1f8be466beea3a68b11b19fc",
  ],
  [
    gcc + "gcc-7_7.5.0.orig.tar.gz",
    "dd7f095be2cd6aa61bd914b5b8e78daccae741a816cf19357cd767bef24ec390",
  ],
  [
    gcc + "gcc-7_7.5.0-3ubuntu1~18.04.diff.gz",
    "42d3fef17cd5561df6187ce0c11bdb61f78cbb2da56bfd6e9983b138077f82f2",
  ],
  [
    "https://www.gnu.org/licenses/old-licenses/gpl-2.0.txt",
    "edaef632cbb643e4e7a221717a6c441a4c1a7c918e6e4d56debc3d8739b233f6",
  ],
];
const outputs = [
  "gmsh",
  "ccx",
  "libgfortran.so.4",
  "Gmsh-LICENSE.txt",
  "CalculiX-GPL-2.txt",
  "GCC-GPL-3.txt",
  "GCC-runtime-exception.txt",
  "SOURCES.txt",
  ...[2, 3, 5, 6].map((i) => archives[i][0].split("/").at(-1)),
];
const key = await digest(fileURLToPath(import.meta.url));
const stamp = join(runtime, ".provision.json");
const prior = await readFile(stamp, "utf8")
  .then(JSON.parse)
  .catch(() => null);
if (
  prior?.key === key &&
  (
    await Promise.all(
      outputs.map(
        async (name) =>
          (await digest(join(runtime, name)).catch(() => "")) ===
          prior.hashes?.[name],
      ),
    )
  ).every(Boolean)
) {
  console.log("Gmsh et CalculiX vérifiés.");
  process.exit(0);
}
const work = await mkdtemp(join(cache, "stage-"));
const ready = join(work, "runtime");
await mkdir(ready);
try {
  const files = [];
  for (const [url, hash] of archives) {
    const name = url.split("/").at(-1);
    files.push(await pinned(cache, { name, url, sha256: hash }));
  }
  const entries = [
    [0, "gmsh-4.15.2-Linux64/bin/gmsh", "gmsh"],
    [1, "./CalculiX/ccx_2.24/src/ccx_2.24", "ccx"],
    [0, "gmsh-4.15.2-Linux64/share/doc/gmsh/LICENSE.txt", "Gmsh-LICENSE.txt"],
  ];
  for (const [i, member, name] of entries) {
    execFileSync("tar", ["-xf", files[i], "-C", work, member], {
      stdio: "inherit",
    });
    const dest = join(ready, name);
    await copyFile(join(work, member), dest);
    if (i === 1 || name === "gmsh") await chmod(dest, 0o755);
  }
  execFileSync("dpkg-deb", ["-x", files[4], work], { stdio: "inherit" });
  await copyFile(
    join(work, "usr/lib/x86_64-linux-gnu/libgfortran.so.4.0.0"),
    join(ready, "libgfortran.so.4"),
  );
  execFileSync(
    "tar",
    ["-xf", files[5], "-C", work, "gcc-7-7.5.0/gcc-7.5.0.tar.xz"],
    { stdio: "inherit" },
  );
  execFileSync(
    "tar",
    [
      "-xf",
      join(work, "gcc-7-7.5.0/gcc-7.5.0.tar.xz"),
      "-C",
      work,
      "gcc-7.5.0/COPYING3",
      "gcc-7.5.0/COPYING.RUNTIME",
    ],
    { stdio: "inherit" },
  );
  await copyFile(
    join(work, "gcc-7.5.0/COPYING3"),
    join(ready, "GCC-GPL-3.txt"),
  );
  await copyFile(
    join(work, "gcc-7.5.0/COPYING.RUNTIME"),
    join(ready, "GCC-runtime-exception.txt"),
  );
  for (const file of [files[2], files[3], files[5], files[6]])
    await copyFile(file, join(ready, file.split("/").at(-1)));
  await copyFile(files[7], join(ready, "CalculiX-GPL-2.txt"));
  await writeFile(
    join(ready, "SOURCES.txt"),
    "Gmsh 4.15.2 (GPL) and CalculiX CrunchiX 2.24 (GPL v2 or later) run as separate programs. The corresponding source archives accompany the executables.\n" +
      archives.map(([url, hash]) => hash + "  " + url).join("\n") +
      "\n",
  );
  const hashes = Object.fromEntries(
    await Promise.all(
      outputs.map(async (name) => [name, await digest(join(ready, name))]),
    ),
  );
  await writeFile(
    join(ready, ".provision.json"),
    JSON.stringify({ key, hashes }),
  );
  for (const name of outputs)
    await rename(join(ready, name), join(runtime, name));
  await rename(join(ready, ".provision.json"), stamp);
  console.log("Gmsh 4.15.2 et CalculiX 2.24 prêts pour les études hors ligne.");
} finally {
  await rm(work, { recursive: true, force: true });
}
