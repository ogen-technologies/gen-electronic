import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";

export function coreBridge(root) {
  const token = randomBytes(32).toString("hex");
  let child,
    requests = new Map();
  const start = () => {
    child = spawn(
      resolve(
        root,
        `target/debug/gen-host${process.platform === "win32" ? ".exe" : ""}`,
      ),
      [],
      {
        cwd: root,
        env: {
          ...process.env,
          GEN_DATA_DIR: process.env.GEN_DATA_DIR || resolve(root, ".data"),
        },
        stdio: ["pipe", "pipe", "inherit"],
      },
    );
    createInterface({ input: child.stdout }).on("line", (line) => {
      try {
        const response = JSON.parse(line);
        const pending = requests.get(response.id);
        if (pending) {
          clearTimeout(pending.timer);
          requests.delete(response.id);
          pending.resolve(response);
        }
      } catch {
        /* Protocol never executes received text. */
      }
    });
    const fail = (error) => {
      for (const p of requests.values()) {
        clearTimeout(p.timer);
        p.resolve({ error: `Cœur Rust arrêté : ${error}` });
      }
      requests.clear();
    };
    child.on("error", (e) => fail(e.message));
    child.on("exit", (code) => fail(`code ${code}`));
  };
  let serial = 1;
  const submit = (request) =>
    new Promise((resolveRequest) => {
      const id = serial++;
      const timer = setTimeout(() => {
        requests.delete(id);
        resolveRequest({ error: "Délai de réponse dépassé." });
      }, 660000);
      requests.set(id, { resolve: resolveRequest, timer });
      child.stdin.write(JSON.stringify({ ...request, id }) + "\n");
    });
  const clientJobs = new Map();
  return {
    name: "gen-rust-bridge",
    transformIndexHtml: {
      order: "pre",
      handler: (html) =>
        html.replace(
          "</head>",
          `<meta name="gen-session-token" content="${token}"/></head>`,
        ),
    },
    configureServer(server) {
      start();
      server.httpServer?.once("close", () => child?.kill());
      server.middlewares.use("/__gen/rpc", (req, res) => {
        const host = req.headers.host || "";
        const expected = new Set([`http://${host}`]);
        if (
          req.method !== "POST" ||
          !/^127\.0\.0\.1:\d+$|^localhost:\d+$/.test(host) ||
          req.headers["x-gen-token"] !== token ||
          (req.headers.origin && !expected.has(req.headers.origin))
        ) {
          res.statusCode = 403;
          res.end("Accès refusé");
          return;
        }
        let bytes = 0,
          chunks = [];
        req.on("data", (chunk) => {
          bytes += chunk.length;
          if (bytes > 16_000_000) {
            res.statusCode = 413;
            res.end("Projet trop volumineux");
            req.destroy();
          } else chunks.push(chunk);
        });
        req.on("end", async () => {
          try {
            const message = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            if (
              typeof message.method !== "string" ||
              !Number.isSafeInteger(message.id)
            )
              throw Error("Requête invalide");
            if (message.method === "cancel")
              message.params = {
                jobId: clientJobs.get(message.params?.jobId) ?? 0,
              };
            const internal = serial;
            clientJobs.set(message.id, internal);
            const response = await submit(message);
            clientJobs.delete(message.id);
            res.setHeader("Content-Type", "application/json");
            res.setHeader("Cache-Control", "no-store");
            res.end(JSON.stringify({ ...response, id: message.id }));
          } catch (e) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: e.message }));
          }
        });
      });
    },
  };
}
