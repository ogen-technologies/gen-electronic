import { call, type ProjectSnapshot } from "./api";
import { download } from "./download";
import { useWorkbench, message } from "./store";

export async function readProjectFile(file: File): Promise<ProjectSnapshot> {
  if (file.size > 16_000_000) throw Error("Projet limité à 16 Mo.");
  const signature = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (signature[0] !== 0x50 || signature[1] !== 0x4b) {
    const content = await file.text();
    try {
      return JSON.parse(content);
    } catch {
      throw Error(
        "Fichier de projet illisible. Ouvrez une archive .genelec ou un projet JSON valide.",
      );
    }
  }
  if (file.size > 11_000_000) throw Error("Archive .genelec limitée à 11 Mo.");
  const data = new Uint8Array(await file.arrayBuffer());
  const chunks = [];
  for (let i = 0; i < data.length; i += 8192)
    chunks.push(String.fromCharCode(...data.subarray(i, i + 8192)));
  return call<ProjectSnapshot>("readPortable", {
    archive: btoa(chunks.join("")),
  });
}

export async function downloadProject() {
  const project = useWorkbench.getState().session?.project;
  if (!project) return false;
  useWorkbench.setState({ error: null });
  try {
    const archive = await call<string>("exportPortable", {
      expectedRevision: project.revision,
    });
    const bytes = Uint8Array.from(atob(archive), (c) => c.charCodeAt(0));
    const name =
      project.name
        .replace(/[^\p{L}\p{N}_ -]/gu, "_")
        .trim()
        .slice(0, 96) || "Projet";
    return await download(name + ".genelec", bytes.buffer, "application/zip");
  } catch (error) {
    useWorkbench.setState({ error: message(error) });
    return false;
  }
}

export async function projectFileAction(
  action: "open" | "save" | "saveAs",
): Promise<void> {
  const state = useWorkbench.getState();
  if (!state.session || state.busy) return;
  if (window.__GEN_ELECTRONIC_NATIVE__?.document || action === "save")
    return state.operation(action);
  if (action === "saveAs") await downloadProject();
  else document.getElementById("project-open-input")?.click();
}
