import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
export async function nativeTarget() {
  if (process.arch !== "x64") throw Error("Architecture x64 requise");
  if (process.platform === "linux") {
    const release = await readFile("/etc/os-release", "utf8");
    const v = release.match(/^VERSION_ID="?([\d.]+)"?$/m)?.[1];
    if (/^ID="?ubuntu"?$/m.test(release) && ["24.04", "26.04"].includes(v))
      return "ubuntu-" + v;
  } else if (process.platform === "win32") {
    const meta = JSON.parse(
      execFileSync(
        "powershell",
        [
          "-NoProfile",
          "-Command",
          "Get-CimInstance Win32_OperatingSystem | Select-Object Caption,BuildNumber,ProductType | ConvertTo-Json -Compress",
        ],
        { encoding: "utf8" },
      ),
    );
    if (
      meta.ProductType === 1 &&
      Number(meta.BuildNumber) >= 22000 &&
      /Windows 11/i.test(meta.Caption)
    )
      return "windows-11";
  }
  throw Error("Ubuntu 24.04/26.04 ou poste Windows 11 natif requis");
}
