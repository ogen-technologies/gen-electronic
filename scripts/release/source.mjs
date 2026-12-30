import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { digest } from "../pinned-download.mjs";
import { join } from "node:path";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

// A downloaded archive has no attributable commit, even inside another repo.
export function gitRevision() {
  return existsSync(".git") ? git("rev-parse", "HEAD") : null;
}

export async function sourceRevision() {
  const version = JSON.parse(await readFile("package.json")).version;
  const rust = await readFile("Cargo.toml", "utf8");
  const manifests = await Promise.all(
    [
      "apps/electron/package.json",
      "apps/desktop/package.json",
      "package-lock.json",
    ].map(async (f) => JSON.parse(await readFile(f)).version),
  );
  if (
    !/^\d+\.\d+\.\d+$/.test(version) ||
    manifests.some((v) => v !== version) ||
    !rust.includes('version = "' + version + '"')
  )
    throw Error("Les manifestes de version divergent.");
  const revision = gitRevision();
  return {
    version,
    revision,
    clean:
      revision !== null &&
      git("status", "--porcelain", "--untracked-files=normal") === "",
  };
}

export async function stamp(resources, initial, engine = "gen-host") {
  const actual = await sourceRevision();
  if (JSON.stringify(actual) !== JSON.stringify(initial))
    throw Error("Les sources ont changé pendant la construction.");
  await writeFile(
    join(resources, "build.json"),
    JSON.stringify(
      { ...actual, engineSha256: await digest(join(resources, engine)) },
      null,
      2,
    ) + "\n",
  );
}
