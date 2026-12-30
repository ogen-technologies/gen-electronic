import { test, expect } from "@playwright/test";
import { readFile, writeFile, mkdtemp, rm } from "node:fs/promises";
import { resolve, join, extname, sep } from "node:path";
import { tmpdir } from "node:os";
import { Host } from "../helpers/host.mjs";
import { plateClearance } from "../helpers/assembly-clearance.mjs";
import { PerspectiveCamera, Vector3, Vector2, Raycaster, Plane } from "three";

// Real Rust transactions, with a gate on their replies to exercise IPC latency.
const bundle = resolve(process.env.GEN_E2E_BUNDLE ?? "dist");
test.beforeEach(async ({ page }, info) => {
  const dir = await mkdtemp(join(tmpdir(), "gen-movement-"));
  const host = new Host(dir);
  info.host = host;
  info.directory = dir;
  info.replies = [];
  info.hold = false;
  info.applies = 0;
  await page.exposeFunction("nativeRpc", async (_name, args) => {
    if (args.method === "apply") info.applies++;
    if (info.rejectNext && args.method === "apply") {
      info.rejectNext = false;
      throw new Error("Connexion interrompue pendant le déplacement (test)");
    }
    if (
      args.method === "simulationControl" &&
      args.params.control.type === "input" &&
      info.holdInputs
    )
      await new Promise((release) => info.replies.push(release));
    const result = await host.call(args.method, args.params);
    if (result?.sample?.readings?.load?.thermalAvailable)
      info.peakTemperature = Math.max(
        info.peakTemperature ?? 0,
        result.sample.readings.load.temperature,
      );
    if (args.method === "apply" && info.hold)
      await new Promise((release) => info.replies.push(release));
    return result;
  });
  await page.addInitScript(() => {
    window.__TAURI__ = {
      core: { invoke: (name, args) => window.nativeRpc(name, args) },
    };
  });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://gen-electronic.test") return route.abort();
    const file = resolve(
      bundle,
      url.pathname === "/"
        ? "index.html"
        : decodeURIComponent(url.pathname.slice(1)),
    );
    if (!file.startsWith(bundle + sep)) return route.abort();
    try {
      await route.fulfill({
        body: await readFile(file),
        contentType:
          {
            ".html": "text/html",
            ".js": "text/javascript",
            ".css": "text/css",
            ".svg": "image/svg+xml",
          }[extname(file)] ?? "application/octet-stream",
      });
    } catch {
      await route.fulfill({ status: 404, body: "Missing asset" });
    }
  });
  await page.goto("https://gen-electronic.test");
  await expect(
    page.getByRole("button", { name: "Simuler", exact: true }),
  ).toBeVisible({ timeout: 15000 });
});
test.afterEach(async ({}, info) => {
  info.hold = false;
  for (const release of info.replies ?? []) release();
  await info.host?.close();
  await rm(info.directory, { recursive: true, force: true });
});

async function dragPart(page, id, dx, dy, release = true) {
  const body = page.getByTestId(`part-${id}`).locator("rect").first();
  const box = await body.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + dx,
    box.y + box.height / 2 + dy,
    { steps: 8 },
  );
  const preview = await page
    .getByTestId(`part-${id}`)
    .getAttribute("transform");
  if (release) await page.mouse.up();
  return preview;
}

async function handlePoint(page, name, fraction = 0.65) {
  const handle = page.getByRole("button", { name, exact: true });
  await expect(handle).toBeVisible();
  return handle.locator(".gizmo-line").evaluate((line, fraction) => {
    const box = line.getBBox();
    const point = line.closest("[data-handle=plane]")
      ? new DOMPoint(box.x + box.width / 2, box.y + box.height / 2)
      : line.getPointAtLength(line.getTotalLength() * fraction);
    const screen = point.matrixTransform(line.getScreenCTM());
    return { x: screen.x, y: screen.y };
  }, fraction);
}
async function grab(page, point) {
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
}
async function interruptGesture(page, canvas, type) {
  if (type === "Escape" || type === "Control+z")
    await page.keyboard.press(type);
  else if (type === "blur")
    await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  else
    await canvas.evaluate((element, type) => {
      if (type === "lostpointercapture") element.releasePointerCapture(1);
      else
        element.dispatchEvent(
          new PointerEvent(type, { bubbles: true, pointerId: 1 }),
        );
    }, type);
  await page.mouse.up();
}

test("Schéma shows branch points during a gesture and restores them on cancellation", async ({
  page,
}, info) => {
  await page.getByRole("button", { name: "Schéma", exact: true }).click();
  await page.keyboard.press("m");
  const dots = page.locator(".schematic-net .wire-junctions");
  await expect(dots).toHaveCount(2);
  const branch = page.locator('[data-net-id="protected"] .wire-junctions');
  const before = await branch.getAttribute("d");
  expect(before).toMatch(/^M/);
  expect(
    await branch.evaluate((path) =>
      path.isPointInStroke(path.getPointAtLength(0)),
    ),
  ).toBe(true);
  await dragPart(page, "load", 36, 20, false);
  await expect(branch).not.toHaveAttribute("d", before);
  await expect(branch).toHaveAttribute("d", /^M/);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(branch).toHaveAttribute("d", before);
  expect(info.applies).toBe(0);
});

for (const view of ["PCB", "Schéma"]) {
  test(`${view}: release keeps the preview until Rust acknowledges; repeated moves and undo`, async ({
    page,
  }, info) => {
    await page.getByRole("button", { name: view, exact: true }).click();
    await page.keyboard.press("m");
    const part = page.getByTestId("part-load");
    const before = await part.getAttribute("transform");
    info.hold = true;
    const preview = await dragPart(page, "load", 45, 20, false);
    expect(preview).not.toBe(before);
    await page.screenshot({ path: info.outputPath("drag.png") });
    await page.mouse.up();
    await expect.poll(() => info.replies.length).toBe(1);
    await page.screenshot({ path: info.outputPath("pending.png") });
    await expect(part).toHaveAttribute("transform", preview);
    await expect(part).toHaveClass(/\bselected\b/);
    const second = await dragPart(page, "load", -25, 20);
    expect(second).not.toBe(preview);
    await expect(part).toHaveAttribute("transform", second);
    await expect(part).toHaveClass(/\bselected\b/);
    info.replies.shift()();
    await expect.poll(() => info.replies.length).toBe(1);
    await expect(part).toHaveAttribute("transform", second);
    info.hold = false;
    info.replies.shift()();
    await expect(part).toHaveAttribute("transform", second);
    await page.keyboard.press("Control+z");
    await expect(part).toHaveAttribute("transform", preview);
    await page.keyboard.press("Control+z");
    await expect(part).toHaveAttribute("transform", before);
  });
}

test("PCB and schematic: cancelled pointers, blur, Escape, group movement and stable camera", async ({
  page,
}, info) => {
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await page.keyboard.press("m");
  const part = page.getByTestId("part-load");
  const before = await part.getAttribute("transform");
  const revision = (await info.host.call("session")).project.revision;
  for (const interruption of [
    "pointercancel",
    "lostpointercapture",
    "blur",
    "Escape",
  ]) {
    await dragPart(page, "load", 35, 15, false);
    if (interruption === "Escape") await page.keyboard.press("Escape");
    else
      await page.evaluate((type) => {
        if (type === "blur") window.dispatchEvent(new Event("blur"));
        else if (type === "lostpointercapture")
          document.querySelector(".board-svg").releasePointerCapture(1);
        else
          document
            .querySelector(".board-svg")
            .dispatchEvent(
              new PointerEvent(type, { pointerId: 1, bubbles: true }),
            );
      }, interruption);
    await page.mouse.up();
    await expect(part).toHaveAttribute("transform", before);
    expect((await info.host.call("session")).project.revision).toBe(revision);
  }
  await page.keyboard.press("v");
  await part.locator("rect").first().click();
  await page
    .getByTestId("part-mosfet")
    .locator(".pcb-pin")
    .nth(1)
    .click({ modifiers: ["Shift"] });
  const oldProject = (await info.host.call("session")).project;
  await page.keyboard.press("m");
  await dragPart(page, "load", 30, 15);
  await expect
    .poll(async () => (await info.host.call("session")).project.revision)
    .toBe(revision + 1);
  const newProject = (await info.host.call("session")).project;
  const delta = (id) => {
    const a = oldProject.components.find((c) => c.id === id).position;
    const b = newProject.components.find((c) => c.id === id).position;
    return [b.x - a.x, b.y - a.y];
  };
  expect(delta("load")).toEqual(delta("mosfet"));
  await page.getByRole("button", { name: "Schéma", exact: true }).click();
  const svg = page.locator(".board-svg");
  const viewBox = await svg.getAttribute("viewBox");
  await dragPart(page, "load", 100, 20);
  await expect(svg).toHaveAttribute("viewBox", viewBox);
});

test("3D: the visible transform stays at the drop target during a delayed save and a second gesture", async ({
  page,
}, info) => {
  await page.getByRole("button", { name: "3D", exact: true }).click();
  const canvas = page.getByTestId("three-viewport").locator("canvas");
  const modelPixels = (options = {}) =>
    canvas.screenshot({
      style:
        ".scene-gizmo,.transform-bar,.pin-tooltip,.canvas-hint{visibility:hidden!important}",
      ...options,
    });
  await expect(canvas).toBeVisible();
  await page.getByRole("combobox", { name: "Cadrage 3D" }).selectOption("top");
  await page.addStyleTag({ content: ".canvas-toolbox {visibility:hidden}" });
  await page.keyboard.press("m");
  const p = (await info.host.call("session")).project;
  const point = p.components.find((c) => c.id === "load").position;
  const box = await canvas.boundingBox();
  const scale =
    box.height /
    (Math.max(p.board.height, p.board.width / (box.width / box.height)) * 1.2);
  const x = box.x + box.width / 2 + (point.x - p.board.width / 2) * scale;
  const y = box.y + box.height / 2 + (point.y - p.board.height / 2) * scale;
  await page.mouse.click(x, y);
  const handle = "Déplacer dans le plan XY",
    overlay = page.getByRole("group", { name: "Repère de transformation" });
  const start = await handlePoint(page, handle);
  await expect(
    page.getByRole("button", { name: "Déplacer sur Z", exact: true }),
  ).toBeHidden();
  let restored;
  for (const interruption of [
    "Escape",
    "Control+z",
    "blur",
    "lostpointercapture",
    "pointercancel",
  ]) {
    await grab(page, start);
    await page.mouse.move(start.x + 35, start.y + 10, { steps: 5 });
    await interruptGesture(page, overlay, interruption);
    expect((await info.host.call("session")).project.revision).toBe(p.revision);
    const pixels = await modelPixels();
    if (restored) expect(pixels.equals(restored)).toBe(true);
    restored = pixels;
  }
  info.hold = true;
  await grab(page, start);
  await page.mouse.move(start.x + 50, start.y + 25, { steps: 10 });
  const drag = await modelPixels({
    path: info.outputPath("3d-drag.png"),
  });
  await page.mouse.up();
  await expect.poll(() => info.replies.length).toBe(1);
  const pending = await modelPixels({
    path: info.outputPath("3d-pending.png"),
  });
  expect(
    pending.equals(drag),
    "the rendered canvas must not revert to the original pose while awaiting IPC",
  ).toBe(true);
  const moved = (await info.host.call("session")).project.components.find(
    (c) => c.id === "load",
  ).position;
  expect(moved.x).toBeGreaterThan(point.x);
  const second = await handlePoint(page, handle);
  await grab(page, second);
  await page.mouse.move(second.x - 15, second.y + 15, { steps: 6 });
  // Acknowledging the first drag while the second is held must keep capture.
  info.hold = false;
  info.replies.shift()();
  const secondDrag = await modelPixels();
  await page.mouse.up();
  await expect
    .poll(async () => (await info.host.call("session")).project.revision)
    .toBe(p.revision + 2);
  expect((await modelPixels()).equals(secondDrag)).toBe(true);
  await page.keyboard.press("Control+z");
  await expect
    .poll(
      async () =>
        (await info.host.call("session")).project.components.find(
          (c) => c.id === "load",
        ).position,
    )
    .toEqual(moved);
});

test("Scène: a horizontal drag has no initial jump, persists while saving and works during live simulation", async ({
  page,
}, info) => {
  await info.host.call("generate", {
    name: "Movement optical",
    template: "opticalLab",
    inputVoltage: 5,
    loadCurrent: 0.1,
    boardWidth: 200,
    boardHeight: 140,
  });
  await page.addInitScript(() => {
    window.__THREE_DEVTOOLS__ = new EventTarget();
    window.__THREE_DEVTOOLS__.addEventListener("observe", ({ detail }) => {
      if (detail.isScene)
        detail.onBeforeRender = (_renderer, _scene, camera) => {
          window.testCamera = {
            projection: camera.projectionMatrix.toArray(),
            matrix: camera.matrixWorld.toArray(),
          };
        };
    });
  });
  await page.reload();
  await page.getByRole("button", { name: "Montage", exact: true }).click();
  await page
    .getByRole("button", { name: "Environnement", exact: true })
    .click();
  const canvas = page.getByTestId("three-viewport").locator("canvas");
  const modelPixels = (options = {}) =>
    canvas.screenshot({
      style:
        ".scene-gizmo,.transform-bar,.pin-tooltip,.canvas-hint{visibility:hidden!important}",
      ...options,
    });
  await expect(canvas).toBeVisible();
  const p = (await info.host.call("session")).project;
  const original = p.world.objects.find((o) => o.id === "obstacle").position;
  const box = await canvas.boundingBox();
  await page.evaluate(
    () =>
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  const matrices = await page.evaluate(() => window.testCamera);
  const camera = new PerspectiveCamera();
  camera.projectionMatrix.fromArray(matrices.projection);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  camera.matrixWorld.fromArray(matrices.matrix);
  camera.matrixWorld.decompose(
    camera.position,
    camera.quaternion,
    camera.scale,
  );
  camera.position.multiplyScalar(0.001);
  camera.updateMatrixWorld();
  const screen = (pos) => {
    const v = new Vector3(pos.x, pos.y, pos.z).project(camera);
    return {
      x: box.x + ((v.x + 1) * box.width) / 2,
      y: box.y + ((1 - v.y) * box.height) / 2,
    };
  };
  const body = screen(original);
  await page.mouse.click(body.x, body.y);
  const handle = "Déplacer dans le plan XZ",
    overlay = page.getByRole("group", { name: "Repère de transformation" });
  const start = await handlePoint(page, handle);
  for (const interruption of ["blur", "lostpointercapture"]) {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 30, start.y + 10, { steps: 4 });
    await interruptGesture(page, overlay, interruption);
    expect((await info.host.call("session")).project.revision).toBe(p.revision);
  }
  info.hold = true;
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 2, start.y, { steps: 1 });
  // Below the drag threshold a click must not move or save the object.
  await page.mouse.up();
  expect((await info.host.call("session")).project.revision).toBe(p.revision);
  await page.mouse.down();
  await page.mouse.move(start.x + 40, start.y + 8, { steps: 8 });
  const drag = await modelPixels({
    path: info.outputPath("world-drag.png"),
  });
  await page.mouse.up();
  await expect.poll(() => info.replies.length).toBe(1);
  const saved = (await info.host.call("session")).project.world.objects.find(
    (o) => o.id === "obstacle",
  ).position;
  expect(Math.abs(saved.x - original.x)).toBeLessThan(1);
  expect(saved).not.toEqual(original);
  const plane = new Plane(new Vector3(0, 1, 0), -original.y);
  const onPlane = (x, y) => {
    const ray = new Raycaster();
    ray.setFromCamera(
      new Vector2(
        ((x - box.x) / box.width) * 2 - 1,
        1 - ((y - box.y) / box.height) * 2,
      ),
      camera,
    );
    return ray.ray.intersectPlane(plane, new Vector3());
  };
  const from = onPlane(start.x + 2, start.y);
  const to = onPlane(start.x + 40, start.y + 8);
  expect(saved.x).toBeCloseTo(
    original.x + Math.round((to.x - from.x) * 100) / 100,
    8,
  );
  expect(saved.z).toBeCloseTo(
    original.z + Math.round((to.z - from.z) * 100) / 100,
    8,
  );
  expect(saved.y).toBe(original.y);
  const pending = await modelPixels({
    path: info.outputPath("world-pending.png"),
  });
  expect(pending.equals(drag)).toBe(true);
  info.hold = false;
  info.replies.shift()();
  await page.getByRole("button", { name: "Simuler", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Dimension X", exact: true }),
  ).toBeDisabled();
  const next = await handlePoint(page, handle);
  await page.mouse.move(next.x, next.y);
  await page.mouse.down();
  await page.mouse.move(next.x - 35, next.y + 10, { steps: 8 });
  await page.screenshot({ path: info.outputPath("world-live-drag.png") });
  info.holdInputs = true;
  await page.mouse.up();
  await expect.poll(() => info.replies.length).toBe(1);
  const panel = page.getByRole("complementary", {
    name: "Propriétés de la scène",
  });
  await expect(
    panel.getByRole("textbox", { name: "Position X", exact: true }),
  ).not.toHaveValue(String(saved.x));
  const position = await panel
    .getByRole("textbox", { name: "Position X", exact: true })
    .inputValue();
  await page.screenshot({ path: info.outputPath("world-live-pending.png") });
  await expect(
    panel.getByRole("textbox", { name: "Position X", exact: true }),
  ).toHaveValue(position);
  info.holdInputs = false;
  info.replies.shift()();
  await expect(
    panel.getByRole("textbox", { name: "Position X", exact: true }),
  ).toHaveValue(position);
  expect(
    (await info.host.call("session")).project.world.objects.find(
      (o) => o.id === "obstacle",
    ).position,
  ).toEqual(saved);
});

test("schematic wire preview still follows the pointer outside a move gesture", async ({
  page,
}, info) => {
  await page.getByRole("button", { name: "Schéma", exact: true }).click();
  await page.keyboard.press("w");
  const pin = page.getByTestId("part-load").locator(".pcb-pin").first();
  await pin.click();
  const box = await pin.boundingBox();
  await page.mouse.move(box.x + 40, box.y + 20, { steps: 4 });
  await expect(page.locator(".wire-preview")).toBeVisible();
  const before = await page.locator(".wire-preview").getAttribute("points");
  await page.mouse.move(box.x + 65, box.y + 30);
  await expect(page.locator(".wire-preview")).not.toHaveAttribute(
    "points",
    before,
  );
  expect(info.applies).toBe(0);
  await page.keyboard.press("v");
  await expect(page.locator(".wire-preview")).toHaveCount(0);
});

test("PCB: a failed move rolls back cleanly and the next gesture works", async ({
  page,
}, info) => {
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await page.keyboard.press("m");
  const part = page.getByTestId("part-load");
  const before = await part.getAttribute("transform");
  const revision = (await info.host.call("session")).project.revision;
  info.rejectNext = true;
  await dragPart(page, "load", 30, 10);
  await expect(part).toHaveAttribute("transform", before);
  expect((await info.host.call("session")).project.revision).toBe(revision);
  const next = await dragPart(page, "load", 40, 20);
  await expect(part).toHaveAttribute("transform", next);
  await expect
    .poll(async () => (await info.host.call("session")).project.revision)
    .toBe(revision + 1);
});

test("500 components: pointer bursts update transforms once per frame without rendering all components", async ({
  page,
}, info) => {
  const project = (await info.host.call("session")).project;
  const definitionId = project.definitions.find(
    (d) => d.kind === "resistor",
  ).id;
  await info.host.call("apply", {
    expectedRevision: project.revision,
    commands: [
      { type: "setBoard", width: 420, height: 240 },
      ...Array.from({ length: 500 - project.components.length }, (_, i) => ({
        type: "addComponent",
        definitionId,
        x: 130 + (i % 26) * 10,
        y: 5 + Math.floor(i / 26) * 11,
      })),
    ],
  });
  await page.reload();
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await expect(page.locator("[data-testid^='part-']")).toHaveCount(500);
  await page.keyboard.press("m");
  const box = await page
    .getByTestId("part-load")
    .locator("rect")
    .first()
    .boundingBox();
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  const measurements = await page.evaluate(async ({ x, y }) => {
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
    const svg = document.querySelector(".board-svg"),
      part = document.querySelector("[data-testid='part-load']");
    let transformWrites = 0,
      componentRenders = 0;
    const observer = new MutationObserver((changes) => {
      transformWrites += changes.filter(
        (c) => c.type === "attributes" && c.attributeName === "transform",
      ).length;
    });
    observer.observe(part, { attributes: true });
    const map = Array.prototype.map;
    Array.prototype.map = function (...args) {
      if (this.length === 500 && this[0]?.definitionId) componentRenders++;
      return Reflect.apply(map, this, args);
    };
    const start = performance.now();
    try {
      for (let i = 1; i <= 200; i++)
        svg.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            pointerId: 1,
            clientX: x + i / 5,
            clientY: y + i / 10,
          }),
        );
      // An unrelated pointer must neither move nor finish the active gesture.
      svg.dispatchEvent(
        new PointerEvent("pointerup", {
          bubbles: true,
          pointerId: 99,
          clientX: x - 50,
          clientY: y - 50,
        }),
      );
      await new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
    } finally {
      Array.prototype.map = map;
      observer.disconnect();
    }
    return {
      packets: 200,
      transformWrites,
      componentRenders,
      elapsed: performance.now() - start,
    };
  }, start);
  expect(measurements.transformWrites).toBe(1);
  expect(measurements.componentRenders).toBe(0);
  expect(info.applies).toBe(0);
  await page.mouse.move(start.x + 40, start.y + 20);
  await page.mouse.up();
  await expect.poll(() => info.applies).toBe(1);
  await info.attach("pointer-burst.json", {
    body: JSON.stringify(measurements, null, 2),
    contentType: "application/json",
  });
  await writeFile(
    info.outputPath("pointer-burst.json"),
    JSON.stringify(measurements, null, 2),
  );
  await page.screenshot({ path: info.outputPath("pcb-500-components.png") });
});

test("one canvas supports infrared, drawing a printable solid, group transforms and STL", async ({
  page,
}, info) => {
  const canvas = page.getByTestId("three-viewport").locator("canvas");
  await canvas.waitFor();
  const errors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && /THREE|shader/i.test(msg.text()))
      errors.push(msg.text());
  });
  await canvas.evaluate((c) => (c.dataset.identity = "original"));
  await page.getByRole("button", { name: "Thermique", exact: true }).click();
  await expect(page.getByText("En attente de mesures")).toBeVisible();
  await page.getByRole("button", { name: "Simuler", exact: true }).click();
  await expect(page.getByText("Température calculée du PCB")).toBeVisible();
  await page.screenshot({ path: info.outputPath("thermal.png") });
  await page.getByRole("button", { name: "Thermique", exact: true }).click();
  await page
    .getByRole("button", { name: /arrêter l’essai/i })
    .first()
    .click();
  await page.getByRole("button", { name: "Montage", exact: true }).click();
  await page
    .getByRole("button", { name: "Environnement", exact: true })
    .click();
  await expect(canvas).toHaveAttribute("data-identity", "original");
  await page.getByRole("button", { name: "Tracer au sol" }).click();
  const bb = await canvas.boundingBox();
  const start = { x: bb.x + bb.width * 0.3, y: bb.y + bb.height * 0.55 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 45, start.y + 25, { steps: 5 });
  await page.mouse.up();
  const objects = async () =>
    (await info.host.call("session")).project.world?.objects ?? [];
  await expect.poll(async () => (await objects()).length).toBe(1);
  const originalShape = (await objects())[0];
  await page.getByRole("button", { name: "Pousser / tirer" }).click();
  const centre = await handlePoint(page, "Extruder en hauteur");
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  await page.mouse.move(centre.x, centre.y - 35, { steps: 6 });
  await page.mouse.up();
  await expect
    .poll(async () => (await objects())[0].size.y)
    .toBeGreaterThan(originalShape.size.y);
  const raised = (await objects())[0];
  expect(raised.position.y - raised.size.y / 2).toBeCloseTo(
    originalShape.position.y - originalShape.size.y / 2,
    7,
  );
  const group = page.getByLabel("Groupe d’impression");
  await group.fill("Support");
  await group.press("Tab");
  await expect.poll(async () => (await objects())[0]?.group).toBe("Support");
  await page.getByRole("button", { name: "Dupliquer la forme" }).click();
  await expect.poll(async () => (await objects()).length).toBe(2);
  const before = await objects();
  const x = page.getByRole("textbox", { name: "Position X", exact: true });
  const target = Number(await x.inputValue()) + 12;
  await x.fill(String(target));
  await x.press("Tab");
  await expect
    .poll(async () =>
      Math.round(
        1000 * ((await objects())[0].position.x - before[0].position.x),
      ),
    )
    .toBe(12);
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exporter le groupe STL" }).click();
  const data = await readFile(await (await saved).path());
  expect(data.readUInt32LE(80)).toBe(24);
  await page.screenshot({ path: info.outputPath("solids.png") });
  expect(errors).toEqual([]);
});

test("review a placement, export its coordinates and undo as one operation", async ({
  page,
}, info) => {
  const before = (await info.host.call("session")).project;
  await page
    .getByRole("button", { name: "Optimiser le placement", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Appliquer cette proposition" })
    .click();
  await expect
    .poll(async () => (await info.host.call("session")).project.revision)
    .toBe(before.revision + 1);
  const next = (await info.host.call("session")).project;
  expect(next.schematic).toEqual(before.schematic);
  expect(next.components).not.toEqual(before.components);
  const bundle = await info.host.call("exportDesign");
  const csv = bundle.files
    .find((f) => f.name === "board-positions.csv")
    .content.trim()
    .split("\n");
  expect(csv.length).toBe(next.components.length + 1);
  for (const [i, c] of next.components.entries())
    expect(csv[i + 1]).toContain(
      [
        c.position.x.toFixed(4),
        c.position.y.toFixed(4),
        c.rotation.toFixed(3),
        "top",
      ].join(","),
    );
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+z");
  await expect
    .poll(async () => (await info.host.call("session")).project.components)
    .toEqual(before.components);
});

test("a simulated hot load renders a red hotspot and a cold substrate", async ({
  page,
}, info) => {
  // An intentionally low thermal mass reaches steady state quickly in this isolated fixture.
  const { project } = await info.host.call("generate", {
    name: "Thermographie",
    template: "resistorLab",
    inputVoltage: 10,
    loadCurrent: 0.1,
    boardWidth: 120,
    boardHeight: 90,
  });
  const load = project.components.find((c) => c.id === "load");
  const profile = project.definitions.find((d) => d.id === load.definitionId);
  profile.thermal.capacity = 0.001;
  profile.thermal.resistance = 180;
  project.simulationSettings.duration = 30;
  await info.host.call("import", project);
  await page.reload();
  await page.getByRole("button", { name: "Thermique", exact: true }).click();
  await page.getByRole("button", { name: "Simuler", exact: true }).click();
  await expect
    .poll(() => info.peakTemperature ?? 0, { timeout: 15000 })
    .toBeGreaterThan(145);
  await page
    .getByRole("button", { name: "Mettre en pause", exact: true })
    .click();
  const canvas = page.getByTestId("three-viewport").locator("canvas");
  // Count renderer pixels only; avoid counting the red gradient in the HTML legend.
  const png = await canvas.screenshot({
    style:
      ".world-stage > :not(.three-canvas), .canvas-toolbox, .view-overlays, .canvas-hint, .viewport-label {visibility:hidden}",
    path: info.outputPath("thermal-hot.png"),
  });
  const counts = await page.evaluate(async (encoded) => {
    const img = new Image();
    img.src = "data:image/png;base64," + encoded;
    await img.decode();
    const buffer = document.createElement("canvas");
    buffer.width = img.width;
    buffer.height = img.height;
    const ctx = buffer.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const pixels = ctx.getImageData(0, 0, img.width, img.height).data;
    let hot = 0,
      cold = 0;
    for (let n = 0; n < pixels.length; n += 4) {
      if (pixels[n] > 170 && pixels[n + 1] < 100 && pixels[n + 2] < 65) hot++;
      if (pixels[n + 2] > 100 && pixels[n + 2] > pixels[n] * 2) cold++;
    }
    return { hot, cold };
  }, png.toString("base64"));
  expect(counts.hot).toBeGreaterThan(50);
  expect(counts.cold).toBeGreaterThan(counts.hot);
});

test("a floating solid is picked directly, orbits on a body drag and can be raised, tilted and undone", async ({
  page,
}, info) => {
  const p = (await info.host.call("session")).project;
  const block = {
    id: "floating",
    name: "Support surélevé",
    kind: "box",
    group: null,
    position: { x: 0, y: 0.028, z: 0 },
    size: { x: 0.04, y: 0.012, z: 0.032 },
    rotation: 0,
    tiltX: 0,
    tiltZ: 0,
    capacity: 1,
    initial: 0,
  };
  const world = {
    objects: [block],
    placements: {},
    waterLinks: [],
    environment: {
      irradiance: 1000,
      rain: 0,
      temperature: 25,
      evaporation: 0.1,
    },
  };
  await info.host.call("apply", {
    expectedRevision: p.revision,
    commands: [{ type: "setWorld", world }],
  });
  await page.reload();
  await page.getByRole("button", { name: "Assembler", exact: true }).click();
  const camera = page.getByRole("combobox", { name: "Cadrage 3D" });
  await camera.selectOption("top");
  const canvas = page.getByTestId("three-viewport").locator("canvas"),
    bb = await canvas.boundingBox();
  const center = { x: bb.x + bb.width / 2, y: bb.y + bb.height / 2 };
  expect(
    await page
      .getByRole("button", { name: "Environnement", exact: true })
      .getAttribute("aria-pressed"),
  ).toBe("false");
  await page.mouse.click(center.x, center.y);
  const props = page.getByRole("complementary", {
    name: "Propriétés de la scène",
  });
  await expect(
    props.getByRole("combobox", { name: "Objet sélectionné" }),
  ).toHaveValue(block.id);
  await camera.selectOption("iso");
  await page.getByRole("button", { name: "Cadrer la sélection" }).click();
  const revision = (await info.host.call("session")).project.revision;
  const marker = page.locator(".gizmo-origin");
  // Framing renders on the next animation frame. Wait for the selected pivot
  // to reach the centre before pressing on the solid under it.
  await expect
    .poll(async () => {
      const box = await marker.boundingBox();
      return box
        ? Math.hypot(
            box.x + box.width / 2 - center.x,
            box.y + box.height / 2 - center.y,
          )
        : Infinity;
    })
    .toBeLessThan(2);
  const origin = await marker.boundingBox();
  // The centre marker lies on the solid but has no transform action.
  await grab(page, {
    x: origin.x + origin.width / 2,
    y: origin.y + origin.height / 2,
  });
  await page.mouse.move(origin.x + 42, origin.y + 22, { steps: 7 });
  await page.mouse.up();
  expect((await info.host.call("session")).project.revision).toBe(revision);
  const arrow = await handlePoint(page, "Déplacer sur Y");
  await grab(page, arrow);
  await page.mouse.move(arrow.x, arrow.y - 28, { steps: 6 });
  await page.mouse.up();
  const object = async () =>
    (await info.host.call("session")).project.world.objects[0];
  await expect
    .poll(async () => (await object()).position.y)
    .toBeGreaterThan(block.position.y);
  const lifted = await object();
  expect(lifted.position.x).toBe(block.position.x);
  expect(lifted.position.z).toBe(block.position.z);
  await page.keyboard.press("r");
  const ring = "Tourner autour de X";
  const path = page.getByRole("button", { name: ring }).locator(".gizmo-line");
  const arc = await path.evaluate((line) => {
    const length = line.getTotalLength(),
      matrix = line.getScreenCTM();
    function at(f) {
      const p = line.getPointAtLength(f * length).matrixTransform(matrix);
      return { x: p.x, y: p.y };
    }
    for (let i = 0; i < 24; i++) {
      const f = i / 24,
        p = at(f);
      if (
        document
          .elementFromPoint(p.x, p.y)
          ?.closest("[data-handle]")
          ?.getAttribute("data-handle") === "x"
      )
        return Array.from({ length: 11 }, (_, j) => at((f + j / 100) % 1));
    }
    return [];
  });
  expect(arc.length).toBeGreaterThan(0);
  await grab(page, arc[0]);
  for (const pt of arc.slice(1)) await page.mouse.move(pt.x, pt.y);
  await page.mouse.up();
  await expect
    .poll(async () => Math.abs((await object()).tiltX))
    .toBeGreaterThan(0);
  const tilted = await object();
  expect(Math.abs(tilted.tiltX) % 15).toBe(0);
  expect(tilted.position).toEqual(lifted.position);
  await page.screenshot({ path: info.outputPath("pivot-rotation.png") });
  await page.keyboard.press("Control+z");
  await expect.poll(object).toEqual(lifted);
  await page.keyboard.press("Control+z");
  await expect.poll(object).toEqual(block);
});

test("a mounted PCB follows its tilted support axes and exposes three rotation rings", async ({
  page,
}, info) => {
  let p = (
    await info.host.call("generate", {
      name: "Montage incliné",
      template: "machineCarriage",
      inputVoltage: 12,
      loadCurrent: 1,
      boardWidth: 160,
      boardHeight: 100,
    })
  ).project;
  const plate = p.assembly.parts.find((v) => v.id === "plate");
  plate.rotation = { x: 18, y: 12, z: 30 };
  p = (
    await info.host.call("apply", {
      expectedRevision: p.revision,
      commands: [{ type: "setAssembly", assembly: p.assembly }],
    })
  ).project;
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Montage", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const panel = page.getByRole("complementary", {
    name: "Inspecteur du montage",
  });
  await page
    .locator(".assembly-tree-row")
    .getByRole("button", { name: /Commande.*PCB/ })
    .click();
  await page.getByRole("button", { name: "Cadrer la sélection" }).click();
  const mount = async () =>
    (await info.host.call("session")).project.assembly.mounts.find(
      (v) => v.id === "control",
    );
  const before = await mount();
  const arrow = await handlePoint(page, "Déplacer sur Z");
  await grab(page, arrow);
  await page.mouse.move(arrow.x, arrow.y - 42, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(async () => (await mount()).position.z)
    .toBeGreaterThan(before.position.z);
  const moved = await mount();
  const clearance = plateClearance(
    (await info.host.call("session")).project,
    "control",
  );
  expect(moved.position.x).toBe(before.position.x);
  expect(moved.position.y).toBe(before.position.y);
  await page.getByRole("button", { name: "Tourner la sélection" }).click();
  for (const axis of ["X", "Y", "Z"])
    await expect(
      page.getByRole("button", { name: "Tourner autour de " + axis }),
    ).toBeVisible();
  await page.getByRole("button", { name: "Tourner autour de Y" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await mount()).rotation.y).toBe(15);
  const doc = (await info.host.call("session")).project;
  expect(plateClearance(doc, "control")).toBeCloseTo(clearance, 5);
  expect(doc.assembly.parts.find((v) => v.id === "plate").rotation).toEqual(
    plate.rotation,
  );
  expect(doc.assembly.wires).toEqual(p.assembly.wires);
  await page.screenshot({ path: info.outputPath("montage-oriente.png") });
  await panel.getByText("Orientation", { exact: true }).click();
  const roll = panel.getByLabel("rotation X");
  await roll.fill("-30");
  await roll.press("Enter");
  await expect.poll(async () => (await mount()).rotation.x).toBe(-30);
  expect(
    plateClearance((await info.host.call("session")).project, "control"),
  ).toBeCloseTo(clearance, 5);
  await roll.blur();
  await page.keyboard.press("Control+z");
  await expect
    .poll(mount)
    .toEqual(doc.assembly.mounts.find((m) => m.id === "control"));
  await page.getByRole("button", { name: "Câbler", exact: true }).click();
  await expect(
    page.getByRole("group", { name: "Repère de transformation" }),
  ).toBeHidden();
});

test("PCB markings lie flat, disappear in infrared and leave with a deleted component", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.__THREE_DEVTOOLS__ = new EventTarget();
    window.__THREE_DEVTOOLS__.addEventListener("observe", ({ detail }) => {
      if (!detail.isScene) return;
      detail.onAfterRender = () => {
        const pages = [];
        detail.traverse((o) => {
          if (o.geometry?.getAttribute("genUv")) pages.push(o);
        });
        if (!pages.length) return;
        window.testMarkings = {
          count: pages.reduce((n, m) => n + (m.visible ? m.count : 0), 0),
          flat: pages.every((m) =>
            Array.from({ length: m.count }, (_, i) =>
              Math.abs(m.instanceMatrix.array[i * 16 + 9]),
            ).every((n) => n > 0.99),
          ),
        };
      };
    });
  });
  await page.reload();
  await page
    .getByRole("combobox", { name: "Qualité du rendu 3D" })
    .selectOption("high");
  const state = () => page.evaluate(() => window.testMarkings);
  await expect.poll(async () => (await state())?.count ?? 0).toBeGreaterThan(0);
  const before = await state();
  expect(before.flat).toBe(true);
  await page.getByRole("button", { name: "Thermique", exact: true }).click();
  await expect.poll(async () => (await state()).count).toBe(0);
  await page.getByRole("button", { name: "Thermique", exact: true }).click();
  await expect.poll(async () => (await state()).count).toBe(before.count);
  await page.getByRole("button", { name: "PCB", exact: true }).click();
  await page.getByTestId("part-load").click();
  await page.getByRole("button", { name: "3D", exact: true }).click();
  await page.keyboard.press("Delete");
  await expect
    .poll(async () => (await state()).count)
    .toBeLessThan(before.count);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await state()).count).toBe(before.count);
});
