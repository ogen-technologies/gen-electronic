const { spawn } = require("node:child_process");
const { StringDecoder } = require("node:string_decoder");
const { mkdirSync } = require("node:fs");
const { resolve } = require("node:path");

const MAX_REQUEST = 16_000_000;
const MAX_RESPONSE = 32_000_000;
const MAX_PENDING = 16;

function validateRequest(request) {
  if (
    !request ||
    typeof request !== "object" ||
    Array.isArray(request) ||
    Object.keys(request).some(
      (key) => !["id", "method", "params"].includes(key),
    ) ||
    !Number.isSafeInteger(request.id) ||
    request.id < 1 ||
    typeof request.method !== "string" ||
    !request.method ||
    request.method.length > 64
  )
    throw Error("Requête native invalide.");
  const encoded = JSON.stringify(request);
  if (Buffer.byteLength(encoded) > MAX_REQUEST)
    throw Error("Requête limitée à 16 Mo.");
  return encoded;
}

class CoreClient {
  /** @param {(kind: string, message: string) => void} [log] */
  constructor(executable, directory, log = () => {}, desktopFiles = false) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.pending = new Map();
    this.closed = false;
    /** @type {Promise<void> | null} */
    this.closing = null;
    this.buffer = "";
    this.decoder = new StringDecoder("utf8");
    this.child = spawn(resolve(executable), desktopFiles ? ["--desktop-files"] : [], {
      cwd: directory,
      env: { ...process.env, GEN_DATA_DIR: resolve(directory) },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.child.stdout.on("data", (bytes) => this.receive(bytes));
    this.child.stderr.on("data", (bytes) =>
      log("core", bytes.toString("utf8").slice(-8000)),
    );
    this.child.stdin.on("error", (error) => this.fail(error.message));
    this.child.once("error", (error) =>
      this.fail(`Démarrage du moteur impossible : ${error.message}`),
    );
    this.exited = new Promise((done) =>
      this.child.once("close", (code, signal) => {
        this.fail(
          `Le moteur s’est arrêté (${signal || code}). Relancez l’atelier.`,
        );
        done();
      }),
    );
  }

  request(request) {
    const encoded = validateRequest(request);
    if (this.closed) throw Error("Le moteur est arrêté. Relancez l’atelier.");
    if (this.pending.has(request.id))
      throw Error("Identifiant de requête déjà actif.");
    if (this.pending.size >= MAX_PENDING)
      throw Error("Trop de requêtes actives. Patientez un instant.");
    return new Promise((resolveResult, reject) => {
      this.pending.set(request.id, { resolve: resolveResult, reject });
      this.child.stdin.write(encoded + "\n", (error) => {
        if (error)
          this.fail(
            `Communication avec le moteur interrompue : ${error.message}`,
          );
      });
    });
  }

  receive(bytes) {
    try {
      this.buffer += this.decoder.write(bytes);
      let end;
      while ((end = this.buffer.indexOf("\n")) >= 0) {
        if (Buffer.byteLength(this.buffer.slice(0, end)) > MAX_RESPONSE)
          throw Error("Réponse native trop volumineuse.");
        const response = JSON.parse(this.buffer.slice(0, end));
        this.buffer = this.buffer.slice(end + 1);
        if (!response || !Number.isSafeInteger(response.id))
          throw Error("Réponse native invalide.");
        const pending = this.pending.get(response.id);
        if (!pending) continue;
        this.pending.delete(response.id);
        response.error
          ? pending.reject(Error(response.error))
          : pending.resolve(response.result);
      }
      if (Buffer.byteLength(this.buffer) > MAX_RESPONSE)
        throw Error("Réponse native trop volumineuse.");
    } catch (error) {
      this.fail(error.message);
      this.child.kill();
    }
  }

  fail(message) {
    this.closed = true;
    for (const pending of this.pending.values()) pending.reject(Error(message));
    this.pending.clear();
  }

  close() {
    return (this.closing ||= this.shutdown());
  }

  async shutdown() {
    this.closed = true;
    // Cancellation can arrive before the Rust worker has registered its job.
    // Briefly repeat it before EOF so closing during a calculation also stops tools.
    const deadline = Date.now() + 1000;
    while (
      this.pending.size &&
      this.child.exitCode === null &&
      Date.now() < deadline &&
      !this.child.stdin.destroyed
    ) {
      let id = Number.MAX_SAFE_INTEGER;
      for (const jobId of this.pending.keys()) {
        while (this.pending.has(id)) id--;
        this.child.stdin.write(
          JSON.stringify({ id: id--, method: "cancel", params: { jobId } }) +
            "\n",
        );
      }
      await new Promise((done) => setTimeout(done, 30));
    }
    this.child.stdin.end();
    let hardKill;
    const terminate = setTimeout(() => {
      this.child.kill();
      hardKill = setTimeout(() => this.child.kill("SIGKILL"), 1000);
    }, 3000);
    await this.exited;
    clearTimeout(terminate);
    clearTimeout(hardKill);
  }
}

module.exports = { CoreClient, validateRequest };
