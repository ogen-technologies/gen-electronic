/** Real loopback HTTP relay for isolated qualification fixtures; never used by the app. */
import http from "node:http";
import { mkdir, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
const routes = new Set([
  "/props",
  "/apply-template",
  "/tokenize",
  "/completion",
]);
export async function recorder(directory) {
  const endpoint = new URL(
    process.env.GEN_ASSISTANT_URL ?? "http://127.0.0.1:8080",
  );
  if (
    endpoint.protocol !== "http:" ||
    !["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname) ||
    endpoint.username ||
    endpoint.password
  )
    throw Error("Le banc IA requiert une adresse HTTP locale.");
  await mkdir(directory, { recursive: true });
  let active = "probe",
    sequence = 0;
  const metrics = new Map();
  const server = http.createServer(async (request, response) => {
    const label = active,
      id = `${label}-${++sequence}`;
    const disconnected = new AbortController();
    response.once("close", () => {
      if (!response.writableFinished) disconnected.abort();
    });
    try {
      if (!routes.has(request.url) || !["GET", "POST"].includes(request.method))
        throw Error("Route de qualification interdite");
      const chunks = [];
      let length = 0;
      for await (const chunk of request) {
        length += chunk.length;
        if (length > 512000)
          throw Error("Requête de qualification trop grande");
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      await writeFile(
        join(directory, `${id}.request.json`),
        body.length ? body : "{}",
      );
      const begin = performance.now();
      const upstream = await fetch(new URL(request.url, endpoint), {
        method: request.method,
        body: request.method === "POST" ? body : undefined,
        redirect: "error",
        headers: {
          "Content-Type": "application/json",
          "Accept-Encoding": "identity",
        },
        signal: AbortSignal.any([
          disconnected.signal,
          AbortSignal.timeout(305000),
        ]),
      });
      const data = Buffer.from(await upstream.arrayBuffer());
      if (data.length > 524288)
        throw Error("Réponse de qualification trop grande");
      const file = join(directory, `${id}.response.json`);
      await writeFile(file + ".tmp", data);
      await rename(file + ".tmp", file);
      const value = JSON.parse(data);
      if (request.url === "/completion") {
        const rows = metrics.get(label) ?? [];
        const sent = JSON.parse(body);
        rows.push({
          request: `${id}.request.json`,
          response: `${id}.response.json`,
          inputTokens: sent.prompt.length,
          reservedOutput: sent.n_predict,
          elapsedMs: performance.now() - begin,
          model: value.model,
          timings: value.timings,
          stop: value.stop_type,
          cached: value.timings?.cache_n,
        });
        metrics.set(label, rows);
      }
      response.writeHead(upstream.status, {
        "Content-Type": "application/json",
        "Content-Length": data.length,
        Connection: "close",
      });
      response.end(data);
    } catch (error) {
      if (response.destroyed) return;
      response.writeHead(502, {
        "Content-Type": "application/json",
        Connection: "close",
      });
      response.end(JSON.stringify({ error: error.message }));
    }
  });
  server.requestTimeout = 310000;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    select(name) {
      if (!/^[a-z0-9-]+$/.test(name)) throw Error("Nom de scénario invalide");
      active = name;
    },
    metrics(name) {
      return metrics.get(name) ?? [];
    },
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
