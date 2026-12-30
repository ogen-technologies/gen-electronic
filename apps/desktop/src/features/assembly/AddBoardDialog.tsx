import { useState } from "react";
import type { BoardDesign } from "../../../../../packages/contracts";
import { readProjectFile } from "../../core/project-file";
import { useWorkbench } from "../../core/store";
import { Modal } from "../../ui/Modal";
import { assembly, design, placeNewDesign, uid } from "./model";
import { enterBoard, useAssemblyUi } from "./state";
import { labFrozen, useLaboratory } from "../simulation/state";
import { useMachineTest } from "./test-state";

export function AddBoardDialog() {
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const project = useWorkbench((s) => s.session!.project);
  const pending = useWorkbench((s) => s.pending || !!s.busy);
  const frozen = useLaboratory((s) => labFrozen(s.frame) || s.pending);
  const machineBusy = useMachineTest((s) => s.job !== null);
  const locked = saving || pending || frozen || machineBusy;
  const create = async () => {
    if (locked) return;
    const store = useWorkbench.getState();
    const epoch = store.documentEpoch;
    const id = uid();
    setSaving(true);
    setError("");
    try {
      const imported = file ? await readProjectFile(file) : null;
      if (useWorkbench.getState().documentEpoch !== epoch) return;
      await store.command((current) => {
        if (current.revision !== project.revision)
          throw Error("Le projet a changé. Relancez l’ajout.");
        const a = structuredClone(assembly(current));
        const base = imported
          ? design(imported, assembly(imported), assembly(imported).active)
          : design(current, a, a.active);
        const title =
          name.trim() ||
          (imported ? base.name : "Carte " + (a.designs.length + 2));
        const board: BoardDesign = imported
          ? { ...base, name: title, id }
          : {
              ...base,
              id,
              name: title,
              components: [],
              schematic: {},
              definitions: [],
              nets: [],
              vias: [],
              traces: [],
              thermalLinks: [],
              simulationRecipe: null,
              world: null,
              firmware: {
                ...base.firmware,
                source: "void setup() {}\nvoid loop() {}\n",
              },
            };
        placeNewDesign(current, a, board);
        return [
          { type: "setAssembly", assembly: a },
          { type: "editBoardDesign", id },
        ];
      });
      const next = useWorkbench.getState();
      if (next.documentEpoch !== epoch) return;
      if (next.session?.project.assembly?.active !== id)
        throw Error(next.error || "Impossible d’ajouter cette carte.");
      useAssemblyUi.setState({
        section: "assembly",
        wiring: false,
      });
      await enterBoard(id, true);
      useWorkbench.setState({ dialog: null });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      title="Ajouter une carte au projet"
      subtitle="La nouvelle carte sera placée dans le montage et ouverte pour édition."
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <label className="board-field">
          Nom de la carte
          <input
            maxLength={100}
            value={name}
            placeholder={
              file
                ? file.name
                : "Carte " + ((project.assembly?.designs.length ?? 0) + 2)
            }
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="board-field">
          Importer une carte existante (facultatif)
          <input
            type="file"
            accept=".genelec,.json"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="modal-footer">
          <button type="submit" className="primary-button" disabled={locked}>
            {saving ? "Ajout…" : "Ajouter la carte"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
