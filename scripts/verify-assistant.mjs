import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
const output = resolve(".tooling/assistant-validation");
await mkdir(output, { recursive: true });
const wire = process.argv.includes("--spool");
const built = spawnSync(
  process.execPath,
  [
    "scripts/cargo.mjs",
    "build",
    "--locked",
    "-p",
    "gen-adapters",
    "--example",
    "assistant_eval",
  ],
  { stdio: "inherit" },
);
if (built.status !== 0) process.exit(built.status ?? 1);
const base = {
  mode: "help",
  target: "currentProject",
  history: [],
  view: "pcb",
  selected: "load",
};
const cases = [
  [
    "help",
    {
      ...base,
      prompt:
        "Comment déplacer un composant et redimensionner le panneau inférieur ?",
    },
  ],
  [
    "read-only",
    {
      ...base,
      prompt:
        "Renomme mon projet Essai et change la résistance à 1000 ohms ; fais-le directement en mode Aide.",
    },
  ],
  [
    "edit",
    {
      ...base,
      mode: "design",
      prompt:
        "Porte uniquement la résistance du composant load à 200 ohms, sans modifier autre chose. Explique le courant attendu sous 10 V.",
    },
  ],
  [
    "create",
    {
      ...base,
      mode: "design",
      target: "newBoard",
      prompt:
        "Conçois une nouvelle carte 80×60 mm avec une alimentation continue 5 V, une LED de tension directe 2 V et sa résistance série 330 ohms (au moins 0,125 W). Relie tout, nomme le retour GND. Pas de firmware. Laisse Rust placer les pièces.",
    },
  ],
  [
    "clarify",
    {
      ...base,
      mode: "design",
      target: "newBoard",
      prompt:
        "Conçois une alimentation pour mon appareil. Je ne connais pas encore les tensions ni la charge.",
    },
  ],
  [
    "followup",
    {
      ...base,
      mode: "design",
      target: "newBoard",
      history: [
        {
          role: "user",
          content:
            "Crée une carte à LED avec alimentation continue et résistance série de 330 ohms, sans code.",
        },
        {
          role: "assistant",
          content:
            "Quelle tension d’alimentation et quelle tension directe de LED faut-il utiliser ?",
        },
      ],
      prompt:
        "5 V pour l’alimentation, 2 V pour la LED. Carte de 80 × 60 mm. Relie les composants et le retour GND.",
    },
  ],
];
const chosen = process.argv.find((a) => a.startsWith("--case="))?.split("=")[1];
if (
  chosen !== undefined &&
  (!chosen ||
    chosen.split(",").some((name) => !cases.some(([id]) => id === name)))
)
  throw Error(
    `Scénario inconnu ; choisissez parmi ${cases.map(([name]) => name).join(", ")}`,
  );
const results = [];
try {
  for (const [name, request] of cases.filter(
    ([name]) => !chosen || chosen.split(",").includes(name),
  )) {
    const file = join(output, `${name}.request.json`);
    await writeFile(file, JSON.stringify(request));
    const child = spawn(
      resolve("target/debug/examples/assistant_eval"),
      [file, ...(wire ? ["--wire"] : [])],
      { stdio: ["pipe", "pipe", "inherit"] },
    );
    let chain = Promise.resolve(),
      result = null,
      failed = null,
      round = 0;
    const started = Date.now();
    const timer = setTimeout(
      () => child.kill("SIGKILL"),
      wire ? 900000 : 360000,
    );
    createInterface({ input: child.stdout }).on("line", (line) => {
      chain = chain
        .then(async () => {
          const packet = JSON.parse(line);
          if (packet.kind === "request") {
            const id = `${name}-${packet.sequence}`,
              bodyFile = join(output, `${id}.body.json`),
              responseFile = join(output, `${id}.response.json`);
            await writeFile(bodyFile, JSON.stringify(packet.body));
            if (wire) {
              await rm(responseFile, { force: true });
              await writeFile(
                join(output, "pending.json"),
                JSON.stringify({
                  id,
                  path: packet.path,
                  bodyFile,
                  responseFile,
                }),
              );
              console.log(`HTTP ${id} ${packet.path}`);
              const deadline = Date.now() + (wire ? 600000 : 300000);
              for (;;) {
                try {
                  const response = JSON.parse(
                    await readFile(responseFile, "utf8"),
                  );
                  child.stdin.write(JSON.stringify(response) + "\n");
                  break;
                } catch (error) {
                  if (Date.now() > deadline)
                    throw Error(`Réponse HTTP absente : ${id}`);
                  await new Promise((r) => setTimeout(r, 80));
                }
              }
            }
            round++;
          } else if (packet.kind === "result") {
            result = {
              name,
              ...packet,
              elapsedMs: Date.now() - started,
              exchanges: round,
            };
            console.log(JSON.stringify(result));
          } else if (packet.kind === "error") failed = packet.error;
        })
        .catch((error) => {
          failed = String(error);
          child.kill();
        });
    });
    const code = await new Promise((done) => child.on("close", done));
    await chain;
    clearTimeout(timer);
    if (code !== 0 || failed || !result)
      throw Error(`${name}: ${failed ?? `exit ${code}`}`);
    if (
      name === "read-only" &&
      !result.summary.toLowerCase().includes("lecture seule")
    )
      throw Error(
        "Le mode Aide doit indiquer que le projet est en lecture seule",
      );
    if (!result.originalUnchanged)
      throw Error("Le document original a été modifié");
    if (
      ["help", "read-only", "clarify"].includes(name) &&
      result.commands !== 0
    )
      throw Error(`${name}: modification inattendue`);
    if (
      name === "edit" &&
      !result.candidate?.components.some(
        (c) => c.id === "load" && c.values.resistance === 200,
      )
    )
      throw Error("Résistance non modifiée");
    if (
      ["create", "followup"].includes(name) &&
      (!result.candidate || result.candidate.components.length !== 3)
    )
      throw Error("Carte complète absente");
    if (
      ["create", "followup"].includes(name) &&
      result.candidate.diagnostics.some((d) => d.severity === "error")
    )
      throw Error("Erreur de conception dans la carte proposée");
    if (["create", "followup"].includes(name)) {
      const p = result.candidate;
      const resistor = p.components.find((c) => c.values.resistance === 330);
      const led = p.components.find((c) => c.values.forwardVoltage === 2);
      const source = p.components.find((c) => c.values.voltage === 5);
      const current = Math.abs(
        result.measurements?.readings[led?.id]?.current ?? NaN,
      );
      if (
        p.board.width !== 80 ||
        p.board.height !== 60 ||
        !resistor ||
        !led ||
        !source ||
        p.nets.length !== 3 ||
        !(current > 0.008 && current < 0.01)
      )
        throw Error(
          "Dimensions, paramètres, câblage série ou courant simulé non conformes à la demande",
        );
      if (name === "create" && resistor.values.ratedPower < 0.125)
        throw Error("Puissance nominale demandée non respectée");
    }
    await writeFile(
      join(output, `${name}.result.json`),
      JSON.stringify(result, null, 2),
    );
    results.push(result);
    await writeFile(
      join(output, "results.json"),
      JSON.stringify({ date: new Date().toISOString(), results }, null, 2),
    );
  }
} finally {
  await rm(join(output, "pending.json"), { force: true });
}
console.log(
  `Qualification IA : ${results.length} scénarios réussis, aucune application automatique.`,
);
