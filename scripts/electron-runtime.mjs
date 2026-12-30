// Electron locates its Linux sandbox beside the resolved executable. Never
// change permissions in node_modules, install a helper or disable isolation.
import { constants } from "node:fs";
import {
  copyFile,
  lstat,
  mkdtemp,
  readdir,
  rm,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { digest } from "./pinned-download.mjs";

const systemHelper = "/usr/lib/gen-electronic/chrome-sandbox";
async function configured(file) {
  const info = await lstat(file).catch(() => null);
  return !!info?.isFile() && info.uid === 0 && (info.mode & 0o7777) === 0o4755;
}

export async function compatibleHelper(executable) {
  if (process.platform !== "linux") return null;
  const local = join(dirname(executable), "chrome-sandbox");
  if (await configured(local)) return local;
  if (!(await configured(systemHelper))) return null;
  if ((await digest(local).catch(() => null)) !== (await digest(systemHelper)))
    return null;
  return systemHelper;
}

export async function developmentRuntime(executable) {
  const original = resolve(executable);
  const helper = await compatibleHelper(original);
  if (!helper || helper === join(dirname(original), "chrome-sandbox")) {
    return { executablePath: original, dispose: async () => {} };
  }
  // An installed Gen Electronic package has the same helper on some systems
  // where user namespaces are restricted. Only reuse a byte-identical copy.
  const stage = await mkdtemp(join(tmpdir(), "gen-electronic-runtime-"));
  const dispose = () => rm(stage, { recursive: true, force: true });
  try {
    const executablePath = join(stage, basename(original));
    await copyFile(original, executablePath, constants.COPYFILE_FICLONE);
    for (const entry of await readdir(dirname(original))) {
      if (entry === basename(original)) continue;
      const target =
        entry === "chrome-sandbox" ? helper : join(dirname(original), entry);
      await symlink(target, join(stage, entry));
    }
    return { executablePath, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
