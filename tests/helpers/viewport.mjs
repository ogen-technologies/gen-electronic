import { openExamples } from "./new-project.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

export function hardwareViewportArgs() {
  if (process.platform === "linux")
    return ["--enable-gpu", "--use-gl=angle", "--use-angle=vulkan"];
  return ["--enable-gpu"];
}

export async function measureRobotOrbit(
  page,
  { directory, runtime, revision },
) {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openExamples(page);
  await page.getByRole("button", { name: /Bras.*six|Bras.*6/i }).click();
  await page.getByRole("dialog").locator('button[type="submit"]').click();
  const canvas = page.getByTestId("three-viewport").locator("canvas");
  await canvas.waitFor({ state: "visible" });
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  const compass = page.getByRole("img", { name: "Orientation du montage" });
  await compass.waitFor({ state: "visible" });
  await page
    .getByRole("complementary", { name: "Inspecteur du montage" })
    .waitFor();
  await page.getByText(/Ouverture du montage/).waitFor({ state: "hidden" });
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  );
  const point = await canvas.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    for (const fy of [0.35, 0.55, 0.7, 0.2])
      for (const fx of [0.5, 0.7, 0.3, 0.82]) {
        const x = rect.left + rect.width * fx;
        const y = rect.top + rect.height * fy;
        if (
          [-70, 0, 70].every((dx) =>
            [-22, 0, 22].every(
              (dy) => document.elementFromPoint(x + dx, y + dy) === element,
            ),
          )
        )
          return { x, y };
      }
    return null;
  });
  if (!point) {
    const obstruction = await canvas.evaluate((element) => {
      const r = element.getBoundingClientRect();
      const top = document.elementFromPoint(
        r.x + r.width / 2,
        r.y + r.height / 2,
      );
      return (
        top &&
        [top.tagName, top.getAttribute("class")].filter(Boolean).join(" ")
      );
    });
    throw Error(
      "La zone de rotation de la scène est recouverte par " + obstruction,
    );
  }
  const { x, y } = point;
  const orientationBefore = await compass.innerHTML();
  await page.mouse.move(x, y);
  await page.mouse.down();
  // The compass updates once after Three.js renders a changed camera pose.
  // Idle animation callbacks between two rendered poses are not frame samples.
  let complete = false;
  const timings = compass
    .evaluate(
      (element) =>
        new Promise((done) => {
          const intervals = [];
          let previous;
          const finish = () => {
            observer.disconnect();
            clearTimeout(timeout);
            done(intervals);
          };
          const observer = new MutationObserver(() => {
            const now = performance.now();
            if (previous !== undefined) intervals.push(now - previous);
            previous = now;
            if (intervals.length === 120) finish();
          });
          const timeout = setTimeout(finish, 60_000);
          observer.observe(element.querySelector(".axis-x line"), {
            attributes: true,
            attributeFilter: ["x2"],
          });
        }),
    )
    .then((values) => {
      complete = true;
      return values;
    });
  try {
    for (let i = 0; i < 360 && !complete; i++) {
      await page.mouse.move(
        x + 65 * Math.sin(i / 12),
        y + 20 * Math.cos(i / 12),
      );
      await page.waitForTimeout(16);
    }
  } finally {
    await page.mouse.up();
  }
  const values = await timings;
  if (values.length !== 120)
    throw Error(
      `Seulement ${values.length} intervalles de caméra rendue ont été enregistrés.`,
    );
  if ((await compass.innerHTML()) === orientationBefore)
    throw Error("La caméra du montage est restée immobile pendant la mesure.");
  const renderer = await canvas.evaluate((c) => {
    const gl = c.getContext("webgl2");
    const e = gl?.getExtension("WEBGL_debug_renderer_info");
    return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : "inconnu";
  });
  await mkdir(directory, { recursive: true });
  const results = {
    renderer,
    platform: process.platform,
    scenario: "robotArm",
    viewport: [1920, 1080],
    revision: await revision(),
    runtime,
    sample: "rendered-camera-pose",
    p95Ms: [...values].sort((a, b) => a - b)[
      Math.ceil(0.95 * values.length) - 1
    ],
    frames: values.length,
  };
  await writeFile(join(directory, "frame-times.json"), JSON.stringify(values));
  await writeFile(
    join(directory, "renderer.json"),
    JSON.stringify(results, null, 2),
  );
  return results;
}
