import { createReadStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { basename, join } from "node:path";
import { spawnSync } from "node:child_process";
export function run(tool, args, options = {}) {
  const result = spawnSync(tool, args, { stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw Error(tool + " a échoué (" + result.status + ")");
}
export async function digest(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
export async function pinned(dir, entry, name = entry.name) {
  const { size, sha256, url } = entry;
  if (
    basename(name) !== name ||
    !/^[a-f0-9]{64}$/.test(sha256) ||
    !url.startsWith("https://") ||
    (size !== undefined && (!Number.isSafeInteger(size) || size <= 0))
  )
    throw Error("Archive non identifiée");
  await mkdir(dir, { recursive: true });
  const file = join(dir, name);
  const valid = async (path) => {
    const info = await stat(path).catch(() => null);
    return (
      info?.isFile() &&
      (size === undefined || info.size === size) &&
      (await digest(path)) === sha256
    );
  };
  if (await valid(file)) return file;
  console.log(`Téléchargement de ${name} (${new URL(url).hostname})…`);
  const partial = file + "." + randomUUID() + ".partial";
  try {
    run("curl", [
      "-fsSL",
      "--proto",
      "=https",
      "--proto-redir",
      "=https",
      "--connect-timeout",
      "15",
      "--retry",
      "3",
      "--max-time",
      "1800",
      ...(size === undefined ? [] : ["--max-filesize", String(size)]),
      "-o",
      partial,
      url,
    ]);
    if (!(await valid(partial)))
      throw Error("Intégrité incorrecte pour " + name);
    await rename(partial, file);
    return file;
  } catch (error) {
    throw Error(
      `Échec du téléchargement de ${name} depuis ${url} · ${error.message}`,
    );
  } finally {
    await rm(partial, { force: true });
  }
}
