import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { resolve } from "node:path";

/** Talks to the same Rust runtime that Tauri and the development bridge use. */
export class Host {
  constructor(
    directory,
    { timeoutMs = 45000, env = {}, executable, desktopFiles = false } = {},
  ) {
    this.serial = 1;
    this.timeoutMs = timeoutMs;
    this.pending = new Map();
    this.stderr = "";
    this.child = spawn(
      executable ??
        env.GEN_TEST_HOST ??
        process.env.GEN_TEST_HOST ??
        resolve(
          `target/debug/gen-host${process.platform === "win32" ? ".exe" : ""}`,
        ),
      desktopFiles ? ["--desktop-files"] : [],
      {
        env: { ...process.env, ...env, GEN_DATA_DIR: directory },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    this.child.stderr.on("data", (b) => {
      this.stderr += b;
    });
    const fail = (message) => {
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(Error(message));
      }
      this.pending.clear();
    };
    this.child.on("error", (e) => fail(e.message));
    this.exited = new Promise((resolveExit) =>
      this.child.once("exit", (code) => {
        fail(`Host exited (${code}): ${this.stderr}`);
        resolveExit(code);
      }),
    );
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      const response = JSON.parse(line),
        p = this.pending.get(response.id);
      if (!p) return;
      this.pending.delete(response.id);
      clearTimeout(p.timer);
      response.error
        ? p.reject(Error(response.error))
        : p.resolve(response.result);
    });
  }
  start(method, params = {}) {
    const id = this.serial++;
    const promise = new Promise((resolveResult, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Error(`Timeout: ${method}`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve: resolveResult, reject, timer });
      this.child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    });
    return { id, promise };
  }
  call(method, params = {}) {
    return this.start(method, params).promise;
  }
  async close() {
    this.child.stdin.end();
    const timer = setTimeout(() => this.child.kill(), 1500);
    await this.exited;
    clearTimeout(timer);
  }
}
