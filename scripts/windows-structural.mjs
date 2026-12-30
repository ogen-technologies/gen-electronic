import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pinned, run } from "./pinned-download.mjs";
const repo =
  "https://raw.githubusercontent.com/calculix/CalculiX-Windows/60c9a10b350ec813f4d493098f47f7a8b96cd276/";
const entries = [
  [
    "https://gmsh.info/bin/Windows/gmsh-4.15.2-Windows64.zip",
    39178263,
    "a8208b56aedee3434907a893e303422acacd9003140766e09f2abbc664ba7157",
  ],
  [
    repo + "releases/CalculiX-2.23.0-win-x64.zip",
    26400736,
    "79a674fdee735a22720bbd12bb9ccbadad1e8c8ad5b1de74e1c62f8808b2d395",
  ],
  [
    "https://gmsh.info/src/gmsh-4.15.2-source.tgz",
    18496049,
    "be3f66f225d27ba9fa014f07e83169285da8a051b0e8ab7103d88066b39bdd3e",
  ],
  [
    "https://www.dhondt.de/ccx_2.23.src.tar.bz2",
    1551289,
    "9c88385c10fb04f5dc6c4e98027a51bebdd8aee3920e05190d6c1dd08357d6e7",
  ],
];
export async function windowsStructural(cache, native) {
  const dest = join(native, "structural");
  await mkdir(dest, { recursive: true });
  const work = await mkdtemp(join(cache, "structural-"));
  const members = [
    [
      ["gmsh-4.15.2-Windows64/gmsh.exe", "gmsh.exe"],
      ["gmsh-4.15.2-Windows64/LICENSE.txt", "Gmsh-LICENSE.txt"],
    ],
    [
      "ccx.exe",
      "libgcc_s_seh-1.dll",
      "libgfortran-3.dll",
      "libquadmath-0.dll",
      "libwinpthread-1.dll",
      "libgomp-1.dll",
      "pthreadGC2.dll",
      "LICENSE.txt",
    ].map((n) => [
      "CalculiX-2.23.0-win-x64/bin/" + n,
      n === "LICENSE.txt" ? "CalculiX-LICENSE.txt" : n,
    ]),
  ];
  try {
    for (const [i, [url, size, sha256]] of entries.entries()) {
      const name = url.split("/").at(-1),
        file = await pinned(cache, { name, url, sha256, size });
      if (i >= 2) {
        await cp(file, join(dest, name));
        continue;
      }
      const paths = members[i].map(([src]) => src);
      if (process.platform === "win32")
        run(process.env.GEN_ARCHIVE_TOOL ?? "tar", [
          "-xf",
          file,
          "-C",
          work,
          ...paths,
        ]);
      else run("unzip", ["-oq", file, ...paths, "-d", work]);
      for (const [src, target] of members[i])
        await cp(join(work, src), join(dest, target));
    }
    await writeFile(
      join(dest, "SOURCES.txt"),
      "CalculiX Windows build scripts: https://github.com/calculix/CalculiX-Windows/tree/60c9a10b350ec813f4d493098f47f7a8b96cd276/src\n" +
        entries.map(([url, _, sha]) => sha + "  " + url).join("\n") +
        "\n",
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
