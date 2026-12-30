import { readFile, realpath, stat, mkdir, writeFile } from "node:fs/promises";
import { resolve, join, relative, isAbsolute, dirname } from "node:path";
import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { digest } from "../pinned-download.mjs";

export const targets = ["ubuntu-24.04", "ubuntu-26.04", "windows-11"];
export const version = JSON.parse(
  await readFile(new URL("../../package.json", import.meta.url)),
).version;
export const readJSON = async (path) =>
  JSON.parse(await readFile(path, "utf8"));
export const writeJSON = (path, value) =>
  writeFile(path, JSON.stringify(value, null, 2) + "\n");
export async function entry(root, file) {
  const path = await realpath(file);
  const name = relative(await realpath(root), path);
  if (
    !name ||
    isAbsolute(name) ||
    name.split(/[\\/]/)[0] === ".." ||
    !(await stat(path)).isFile()
  )
    throw Error("Justificatif hors du dossier de distribution");
  return { file: name.replaceAll("\\", "/"), sha256: await digest(path) };
}
export async function verified(root, item) {
  if (
    !item ||
    typeof item.file !== "string" ||
    !/^[a-f0-9]{64}$/.test(item.sha256)
  )
    throw Error("Justificatif ou SHA-256 absent");
  const path = resolve(root, item.file);
  if ((await entry(root, path)).sha256 !== item.sha256)
    throw Error("Empreinte incorrecte pour " + item.file);
  return path;
}
export async function logged(file, exe, args, env = {}) {
  await mkdir(dirname(file), { recursive: true });
  const log = createWriteStream(file, { flags: "w" });
  const code = await new Promise((done, reject) => {
    const child = spawn(exe, args, {
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    child.on("error", reject);
    child.on("close", (code, signal) => done(signal || code));
    log.on("error", reject);
  }).finally(() => new Promise((done) => log.end(done)));
  if (code !== 0) throw Error("Échec (" + code + ") dans " + file);
}
export function validateViewport(view, trace, os) {
  if (
    view.platform !== (os === "windows-11" ? "win32" : "linux") ||
    view.runtime !== "electron" ||
    view.sample !== "rendered-camera-pose" ||
    view.scenario !== "robotArm" ||
    String(view.viewport) !== "1920,1080" ||
    !view.renderer?.trim() ||
    /swiftshader|llvmpipe|softpipe|software|basic render driver|\bwarp\b|inconnu|unknown/i.test(
      view.renderer,
    )
  )
    throw Error("Rotation du bras en 1080p sur GPU matériel requise");
  if (
    !Array.isArray(trace) ||
    trace.length < 120 ||
    view.frames !== trace.length ||
    !trace.every((v) => Number.isFinite(v) && v > 0)
  )
    throw Error("Trace de temps de rendu incomplète");
  const p95 = [...trace].sort((a, b) => a - b)[
    Math.ceil(0.95 * trace.length) - 1
  ];
  if (
    !Number.isFinite(view.p95Ms) ||
    Math.abs(view.p95Ms - p95) > 0.001 ||
    p95 > 33.34
  )
    throw Error("P95 hors tolérance : " + p95 + " ms");
  return p95;
}
export function validateIndustrial(report) {
  const m = report.metrics;
  if (
    report.version !== version ||
    !(
      m?.conveyor.toMm > 60 &&
      m.conveyor.contacts > 0 &&
      m.robot.axes === 6 &&
      m.pneumatic.maxMm > 59 &&
      m.pneumatic.finalMm < 3 &&
      m.modbusLoopback.frames >= 4
    )
  )
    throw Error("Essais industriels incomplets");
}
