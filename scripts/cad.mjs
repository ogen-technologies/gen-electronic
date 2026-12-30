import { execFileSync } from "node:child_process";
import { pinned } from "./pinned-download.mjs";
import { createHash } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  cpSync,
  copyFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
if (process.argv.includes("--for-tests") && process.env.GEN_NATIVE_DIR) {
  const solid = process.platform === "win32" ? "gen-solid.exe" : "gen-solid";
  if (!existsSync(join(process.env.GEN_NATIVE_DIR, "cad", solid)))
    throw Error(
      "Moteur de CAO absent de GEN_NATIVE_DIR/cad. Vérifiez le chemin configuré.",
    );
  console.log("CAO fournie par GEN_NATIVE_DIR.");
  process.exit(0);
}
if (process.platform !== "linux" || process.arch !== "x64")
  throw Error(
    "La CAO intégrée demande Ubuntu x64. Utilisez GEN_NATIVE_DIR avec les ressources de votre plateforme ou npm run dev pour l’éditeur.",
  );
const dir = resolve(".tooling/occt"),
  sys = join(dir, "sysroot"),
  out = resolve(".tooling/native/runtime/cad");
mkdirSync(dir, { recursive: true });
mkdirSync(out, { recursive: true });
const lock = readFileSync("data/native/cad.lock.json");
const key = createHash("sha256")
  .update(lock)
  .update(readFileSync("native/cad/solid.cpp"))
  .update(readFileSync("scripts/cad.mjs"))
  .digest("hex");
if (
  existsSync(join(out, "build-key")) &&
  readFileSync(join(out, "build-key"), "utf8") === key &&
  existsSync(join(out, "gen-solid"))
)
  process.exit(0);
for (const pkg of JSON.parse(lock)) {
  const file = await pinned(dir, pkg);
  execFileSync("dpkg-deb", ["-x", file, sys]);
}
const lib = join(sys, "usr/lib/x86_64-linux-gnu");
execFileSync(
  "c++",
  [
    "-std=c++17",
    "-O2",
    "-I" + join(sys, "usr/include/opencascade"),
    "native/cad/solid.cpp",
    "-L" + lib,
    "-Wl,-rpath-link," + lib,
    "-Wl,-rpath,$ORIGIN",
    "-lTKDESTEP",
    "-lTKXSBase",
    "-lTKBO",
    "-lTKMesh",
    "-lTKPrim",
    "-lTKTopAlgo",
    "-lTKBRep",
    "-lTKMath",
    "-lTKG3d",
    "-lTKernel",
    "-o",
    join(out, "gen-solid"),
  ],
  { stdio: "inherit" },
);
const dependencies = execFileSync("ldd", [join(out, "gen-solid")], {
  encoding: "utf8",
  env: { ...process.env, LD_LIBRARY_PATH: lib },
});
if (dependencies.includes("not found")) throw Error(dependencies);
for (const match of dependencies.matchAll(
  /\s+(lib(?:TK|tbb)[^\s]+) => (\/[^\n]+?) \(0x/g,
))
  copyFileSync(match[2], join(out, match[1]));
cpSync(
  join(sys, "usr/share/doc/libocct-foundation-7.9/copyright"),
  join(out, "OCCT-COPYRIGHT"),
);
copyFileSync(
  join(sys, "usr/share/doc/libtbb12/copyright"),
  join(out, "TBB-COPYRIGHT"),
);
copyFileSync("native/cad/solid.cpp", join(out, "solid.cpp"));
copyFileSync("data/native/cad.lock.json", join(out, "packages.json"));
writeFileSync(join(out, "build-key"), key);
