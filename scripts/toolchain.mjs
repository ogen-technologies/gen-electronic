import { existsSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url));
const suffix = process.platform === "win32" ? ".exe" : "";
export const host = join(root, "target/debug/gen-host" + suffix);

// Doctor and Cargo must inspect the same toolchain, including a local install.
export function rustTools(env = process.env) {
  const toolchain = env.GEN_RUST_TOOLCHAIN || join(root, ".tooling/rust");
  const bin = resolve(toolchain, "bin");
  const local =
    env.GEN_RUST_TOOLCHAIN || existsSync(join(bin, "cargo" + suffix));
  const tool = (name) => (local ? join(bin, name + suffix) : name);
  const cache = join(root, ".tooling/cargo");
  return {
    cargo: tool("cargo"),
    rustc: env.RUSTC || tool("rustc"),
    env: {
      ...env,
      ...(local && { PATH: bin + delimiter + env.PATH }),
      ...(!env.CARGO_HOME && existsSync(cache) && { CARGO_HOME: cache }),
      // The desktop, browser bridge and tests all resolve target/{debug,release}.
      CARGO_TARGET_DIR: join(root, "target"),
    },
  };
}
