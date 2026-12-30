import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
// @ts-ignore Node development bridge, never shipped in the frontend.
import { coreBridge } from "../../scripts/bridge.mjs";
const root = fileURLToPath(new URL("../..", import.meta.url));
export default defineConfig(({ command }) => ({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: command === "serve" ? [coreBridge(root)] : [],
  esbuild: { jsx: "automatic" },
  server: { host: "127.0.0.1", port: 4371, strictPort: true },
  build: {
    outDir: "../../dist",
    assetsInlineLimit: 0,
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: { three: ["three"], react: ["react", "react-dom"] },
      },
    },
  },
}));
