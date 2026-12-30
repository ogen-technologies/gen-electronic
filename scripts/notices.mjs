import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
export async function licenses(root) {
  const texts = [];
  for (const name of [
    "react",
    "react-dom",
    "scheduler",
    "three",
    "zustand",
    "fflate",
  ]) {
    const directory = join(root, "node_modules", name);
    const file = (await readdir(directory)).find((n) =>
      /^licen[cs]e(?:\.|$)/i.test(n),
    );
    if (!file) throw Error(`Licence de ${name} introuvable.`);
    const pkg = JSON.parse(
      await readFile(join(directory, "package.json"), "utf8"),
    );
    texts.push(
      `${name} ${pkg.version}\n${await readFile(join(directory, file), "utf8")}`,
    );
  }
  const lock = await readFile(join(root, "Cargo.lock"), "utf8");
  const registries = new Set([
    join(root, ".tooling/cargo/registry/src"),
    join(process.env.CARGO_HOME || join(homedir(), ".cargo"), "registry/src"),
  ]);
  const indexes = [];
  for (const registry of registries) {
    try {
      indexes.push(...(await readdir(registry)).map((p) => join(registry, p)));
    } catch {}
  }
  const external = [
    ...lock.matchAll(
      /\[\[package\]\]\nname = "([^"]+)"\nversion = "([^"]+)"\nsource = "registry[^\n]+/g,
    ),
  ];
  for (const entry of external) {
    const name = `${entry[1]}-${entry[2]}`;
    let included = false;
    for (const index of indexes) {
      const directory = join(index, name);
      let entries;
      try {
        entries = await readdir(directory, { withFileTypes: true });
      } catch {
        continue;
      }
      const notices = [];
      for (const e of entries) {
        if (
          !/^(licen[cs]e|copying|copyright|notice)(?:[-_. ]|$)/i.test(e.name) &&
          e.name !== "licenses"
        )
          continue;
        if (e.isFile()) notices.push(join(directory, e.name));
        if (e.isDirectory())
          for (const nested of await readdir(join(directory, e.name), {
            withFileTypes: true,
          }))
            if (nested.isFile())
              notices.push(join(directory, e.name, nested.name));
      }
      if (!notices.length) {
        // These crates ship their license at the workspace root upstream, outside the crate tarball.
        const upstream = {
          profiling: "profiling-MIT.txt",
          "profiling-procmacros": "profiling-MIT.txt",
          rstar: "rstar-upstream.txt",
          "r-efi": "r-efi-upstream.txt",
        }[entry[1]];
        if (!upstream) continue;
        notices.push(join(root, "data/native/licenses", upstream));
      }
      for (const file of notices.sort())
        texts.push(name + "\n" + (await readFile(file, "utf8")));
      included = true;
      break;
    }
    if (!included)
      throw Error(
        `Licence Rust introuvable pour ${name}. Conservez les sources Cargo après compilation.`,
      );
  }
  for (const font of ["dm-sans", "manrope"])
    texts.push(
      `${font} — local font\n${await readFile(join(root, "apps/desktop/src/styles/design-system/fonts", font, "LICENSE"), "utf8")}`,
    );
  return texts.join("\n\n----------------------------------------\n\n");
}
