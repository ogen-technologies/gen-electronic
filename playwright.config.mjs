import { defineConfig } from "@playwright/test";
import { hardwareViewportArgs } from "./tests/helpers/viewport.mjs";
const hardwareViewport = process.env.GEN_VIEWPORT_GPU === "hardware";
export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 45000,
  use: {
    headless: true,
    viewport: { width: 1600, height: 1000 },
    trace: "retain-on-failure",
    launchOptions: {
      ...(hardwareViewport ? { channel: "chromium" } : {}),
      ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
        ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
        : {}),
      args: hardwareViewport
        ? hardwareViewportArgs()
        : ["--enable-unsafe-swiftshader"],
    },
  },
  reporter: [["list"], ["html", { open: "never" }]],
});
