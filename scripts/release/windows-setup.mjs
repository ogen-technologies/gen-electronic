import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Data, NtExecutable, NtExecutableResource, Resource } from "resedit";
import { run } from "../pinned-download.mjs";

// Explorer reads the executable's icon before Electron creates a window.
export async function embedWindowsIcon(executable, icon) {
  const exe = NtExecutable.from(await readFile(executable));
  const resources = NtExecutableResource.from(exe);
  const [group] = Resource.IconGroupEntry.fromEntries(resources.entries);
  if (!group) throw Error("Icône de l’application Electron introuvable.");
  const file = Data.IconFile.from(await readFile(icon));
  Resource.IconGroupEntry.replaceIconsForResource(
    resources.entries,
    group.id,
    group.lang,
    file.icons.map((frame) => frame.data),
  );
  resources.outputResource(exe);
  await writeFile(executable, Buffer.from(exe.generate()));
}

export async function windowsSetup(stage, payload, version) {
  const remove = [],
    dirs = [];
  async function enumerate(relative) {
    for (const e of await readdir(join(payload, relative), {
      withFileTypes: true,
    })) {
      const member = join(relative, e.name);
      if (/["$\r\n]/.test(member))
        throw Error("Nom de ressource incompatible avec NSIS.");
      const dest = '"$INSTDIR\\' + member.replaceAll("/", "\\") + '"';
      if (e.isDirectory()) {
        await enumerate(member);
        dirs.push("RMDir " + dest);
      } else remove.push("Delete " + dest);
    }
  }
  await enumerate("");
  const list = join(stage, "remove.nsh");
  await writeFile(list, [...remove, ...dirs].join("\n") + "\n");
  const name = "GenElectronic-" + version + "-windows-x64-Setup.exe";
  const define = process.platform === "win32" ? "/D" : "-D";
  run(process.env.GEN_MAKENSIS || "makensis", [
    define + "PAYLOAD=" + payload,
    define + "OUTPUT=" + join(stage, name),
    define + "VERSION=" + version,
    define + "UNINSTALL_FILES=" + list,
    resolve("packaging/windows/setup.nsi"),
  ]);
  return name;
}
