import { openAssistant } from "../core/panes";

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useWorkbench, message } from "../core/store";
import { usePreferences } from "../core/preferences";
import {
  call,
  request,
  isDesktop,
  type ExportBundle,
  type ToolResult,
  type EngineStatus,
} from "../core/api";
import type { DesignReview } from "../../../../packages/contracts";
import { Icon } from "./Icon";
import { zipSync, strToU8 } from "fflate";

import { GlobalSearch } from "../features/search/GlobalSearch";
import { download } from "../core/download";
import { Modal } from "./Modal";
export { Modal } from "./Modal";
import { NewProjectDialog } from "../features/projects/NewProjectDialog";

import { downloadProject } from "../core/project-file";
import { LayoutDialog } from "../features/layout/LayoutDialog";

const AddBoardDialog = lazy(() =>
  import("../features/assembly/AddBoardDialog").then((m) => ({
    default: m.AddBoardDialog,
  })),
);

export function Dialogs() {
  const dialog = useWorkbench((s) => s.dialog);
  const impact = useWorkbench((s) => s.copperImpact);
  if (dialog === "pcbLayout") return <LayoutDialog />;
  if (dialog === "copperImpact" && impact)
    return (
      <Modal title="Modifier le cuivre existant ?">
        <p>
          Cette modification retirera{" "}
          {[
            impact.traces &&
              `tout ou partie de ${impact.traces} piste${impact.traces > 1 ? "s" : ""}`,
            impact.vias && `${impact.vias} via${impact.vias > 1 ? "s" : ""}`,
          ]
            .filter(Boolean)
            .join(" et ")}
          . Les autres branches seront conservées.
        </p>
        <div className="modal-footer">
          <button
            className="secondary-button"
            onClick={() => impact.decide(false)}
          >
            Conserver la carte
          </button>
          <button
            className="primary-button"
            onClick={() => impact.decide(true)}
          >
            Confirmer la modification
          </button>
        </div>
      </Modal>
    );
  return dialog === "addBoard" ? (
    <Suspense>
      <AddBoardDialog />
    </Suspense>
  ) : dialog === "newProject" || dialog === "examples" ? (
    <NewProjectDialog initialExamples={dialog === "examples"} />
  ) : dialog === "export" ? (
    <ExportDialog />
  ) : dialog === "settings" ? (
    <SettingsDialog />
  ) : dialog === "commands" ? (
    <GlobalSearch />
  ) : null;
}

function ExportDialog() {
  const routingFile = useRef<HTMLInputElement>(null);
  const session = useWorkbench((s) => s.session)!,
    engines = useWorkbench((s) => s.engines),
    busy = useWorkbench((s) => s.busy);
  const [report, setReport] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const result = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (report) result.current?.scrollIntoView({ block: "nearest" });
  }, [report]);
  const issues = session.diagnostics.filter(
    (d) => d.severity === "error" || d.code === "drc.unrouted",
  );
  const canFabricate =
    engines.some((e) => e.id === "kicad" && e.available) && issues.length === 0;
  const exportFile = async (portable: boolean) => {
    setReport(null);
    setExporting(true);
    try {
      if (portable) {
        setReport(
          (await downloadProject())
            ? "Projet portable exporté."
            : (useWorkbench.getState().error ?? "Export annulé."),
        );
        return;
      }
      if (isDesktop()) {
        const r = await call<ToolResult>("exportLocal");
        setReport(r.output + "\n" + r.artifacts.join("\n"));
        return;
      }
      const bundle = await call<ExportBundle>("exportDesign");
      const files = Object.fromEntries(
        bundle.files.map((f) => [f.name, strToU8(f.content)]),
      );
      const data = zipSync(files, { level: 6 });
      const saved = await download(
        "gen-electronic-design.zip",
        new Uint8Array(data),
        "application/zip",
      );
      setReport(
        saved
          ? "Dossier de conception exporté."
          : (useWorkbench.getState().error ?? "Export annulé."),
      );
    } catch (e) {
      setReport(message(e));
    } finally {
      setExporting(false);
    }
  };
  const runKiCad = async (method: "manufacture" | "validateSchematic") => {
    const r = request<ToolResult>(method);
    useWorkbench.setState({
      busy: {
        id: r.id,
        label:
          method === "manufacture"
            ? "Contrôle et export de fabrication"
            : "Vérification du schéma KiCad",
      },
    });
    try {
      const output = await r.promise;
      setReport(output.output + "\n" + output.artifacts.join("\n"));
    } catch (e) {
      setReport(message(e));
    } finally {
      useWorkbench.setState({ busy: null });
    }
  };
  const importRouting = async (file: File | undefined) => {
    if (!file) return;
    try {
      if (file.size > 16_000_000) throw Error("Fichier KiCad limité à 16 Mo.");
      const source = await file.text();
      const r = request<DesignReview>("reviewRoutingImport", { source });
      useWorkbench.setState({
        busy: { id: r.id, label: "Vérification du routage KiCad" },
        error: null,
      });
      const review = await r.promise;
      useWorkbench.setState({ assistantReview: review });
      openAssistant();
    } catch (e) {
      useWorkbench.setState({ error: message(e) });
      setReport(message(e));
    } finally {
      useWorkbench.setState({ busy: null });
      if (routingFile.current) routingFile.current.value = "";
    }
  };
  return (
    <Modal title="Exporter le projet">
      <div className="export-options">
        <button
          className="export-option"
          disabled={!!busy || exporting}
          onClick={() => void exportFile(true)}
        >
          <span className="export-icon">
            <Icon name="file" size={24} />
          </span>
          <div>
            <strong>Projet portable</strong>
            <p>Composants figés, connexions, implantation et firmware.</p>
            <small>.genelec · cartes, montage et programmes</small>
          </div>
          <Icon name="download" />
        </button>
        <button
          className="export-option"
          disabled={!!busy || exporting}
          onClick={() => void exportFile(false)}
        >
          <span className="export-icon">
            <Icon name="layers" size={24} />
          </span>
          <div>
            <strong>Dossier de conception</strong>
            <p>Projet KiCad, schéma, bibliothèques, nomenclature et code.</p>
            <small>
              {isDesktop() ? "Dossier local" : "Archive ZIP"} · modèles
              génériques à qualifier
            </small>
          </div>
          <Icon name="download" />
        </button>
        <button
          className="export-option"
          disabled={
            !!busy ||
            exporting ||
            !engines.some((e) => e.id === "kicad" && e.available)
          }
          onClick={() => void runKiCad("validateSchematic")}
        >
          <span className="export-icon">
            <Icon name="check" size={24} />
          </span>
          <div>
            <strong>Vérifier le schéma KiCad</strong>
            <p>
              Relire le schéma avec KiCad et comparer toutes les connexions.
            </p>
            <small>KiCad CLI requis · références et empreintes associées</small>
          </div>
          <Icon name="arrow" />
        </button>
        <button
          className="export-option"
          disabled={!canFabricate || !!busy || exporting}
          onClick={() => void runKiCad("manufacture")}
        >
          <span className="export-icon">
            <Icon name="chip" size={24} />
          </span>
          <div>
            <strong>Dossier de fabrication</strong>
            <p>DRC KiCad, Gerber, perçages et placement.</p>
            <small>
              {!engines.some((e) => e.id === "kicad" && e.available)
                ? "Installation de KiCad CLI requise"
                : issues.length
                  ? `${issues.length} contrôle(s) à résoudre avant export`
                  : "Vérification native avant export"}
            </small>
          </div>
          <Icon name="arrow" />
        </button>
        <button
          className="export-option"
          disabled={!!busy || exporting}
          onClick={() => routingFile.current?.click()}
        >
          <span className="export-icon">
            <Icon name="upload" size={24} />
          </span>
          <div>
            <strong>Récupérer un routage KiCad</strong>
            <p>Réimporter les pistes et vias sur l’implantation conservée.</p>
            <small>.kicad_pcb · aperçu et contrôles avant application</small>
          </div>
          <Icon name="arrow" />
        </button>
        <input
          hidden
          ref={routingFile}
          type="file"
          accept=".kicad_pcb"
          aria-label="Fichier de routage KiCad"
          onChange={(e) => void importRouting(e.target.files?.[0])}
        />
      </div>
      {(report || busy || exporting) && (
        <pre className="tool-report" role="status" ref={result}>
          {busy?.label ?? (exporting ? "Export en cours…" : report)}
        </pre>
      )}
      <div className="export-warning">
        <Icon name="info" size={16} />
        <p>
          Les géométries génériques et les paramètres estimés doivent être
          vérifiés pour les composants physiques retenus.
        </p>
      </div>
    </Modal>
  );
}

function SettingsDialog() {
  const performance = usePreferences((s) => s.performance),
    detailed = usePreferences((s) => s.detailed3D);
  const engines = useWorkbench((s) => s.engines),
    theme = usePreferences((s) => s.theme);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshMessage, setRefreshMessage] = useState("");
  const refresh = async () => {
    setRefreshing(true);
    setRefreshMessage("");
    try {
      const r = await call<{ engines: EngineStatus[]; serialPorts: string[] }>(
        "engines",
      );
      useWorkbench.setState({ engines: r.engines, ports: r.serialPorts });
      setRefreshMessage("État des moteurs actualisé.");
    } catch (cause) {
      setRefreshMessage("Actualisation impossible. " + message(cause));
    } finally {
      setRefreshing(false);
    }
  };
  return (
    <Modal title="Réglages de l’atelier" wide>
      <div className="settings-section">
        <div className="settings-heading">
          <h3>Moteurs locaux</h3>
          <button
            className="small-button"
            disabled={refreshing}
            onClick={() => void refresh()}
          >
            <Icon name="refresh" size={14} />
            {refreshing ? "Actualisation…" : "Actualiser"}
          </button>
        </div>
        {refreshMessage && (
          <p role="status" className="footnote">
            {refreshMessage}
          </p>
        )}
        <div className="engine-grid">
          {engines.map((engine) => (
            <div key={engine.id} className="engine-card">
              <span
                className={`engine-status ${engine.available ? "ready" : ""}`}
              >
                <Icon
                  name={engine.available ? "check" : "download"}
                  size={16}
                />
              </span>
              <div>
                <strong>{engine.name}</strong>
                <p>{engine.detail}</p>
                <code>
                  {(
                    {
                      ngspice: "GEN_NGSPICE",
                      kicad: "GEN_KICAD_CLI",
                      idf: "GEN_IDF_PY + GEN_ARDUINO_CORE",
                      esptool: "GEN_ESPTOOL",
                      qemu: "GEN_QEMU_ESP32",
                      freerouting: "GEN_FREEROUTING",
                      llama: "GEN_ASSISTANT_URL",
                    } as Record<string, string>
                  )[engine.id] ?? "Inclus dans l’application"}
                </code>
              </div>
            </div>
          ))}
        </div>
        <p className="footnote">
          Le moteur SPICE et le pont ESP32 sont inclus dans l’installation
          Ubuntu. Les outils C++ sont préparés automatiquement au premier
          lancement d’un programme, puis réutilisés hors ligne. KiCad et le
          modèle d’IA local restent facultatifs.
        </p>
      </div>
      <div className="settings-section">
        <div className="settings-heading">
          <h3>Apparence</h3>
          <div className="segmented">
            <button
              className={theme === "dark" ? "active" : ""}
              aria-pressed={theme === "dark"}
              onClick={() => usePreferences.getState().set({ theme: "dark" })}
            >
              <Icon name="moon" size={14} />
              Sombre
            </button>
            <button
              className={theme === "light" ? "active" : ""}
              aria-pressed={theme === "light"}
              onClick={() => usePreferences.getState().set({ theme: "light" })}
            >
              <Icon name="sun" size={14} />
              Clair
            </button>
          </div>
        </div>
      </div>
      <div className="settings-section rendering-settings">
        <h3>Fluidité et affichage</h3>
        <label className="settings-toggle">
          <span>
            <strong>Effets visuels réduits</strong>
            <small>
              Surfaces opaques et effets légers pour garder la priorité à la
              carte.
            </small>
          </span>
          <input
            type="checkbox"
            checked={performance}
            onChange={(e) =>
              usePreferences.getState().set({ performance: e.target.checked })
            }
          />
        </label>
        <label className="settings-toggle">
          <span>
            <strong>Rendu 3D détaillé</strong>
            <small>
              Ombres et résolution plus élevées. Le mode fluide est utilisé par
              défaut.
            </small>
          </span>
          <input
            type="checkbox"
            checked={detailed}
            disabled={performance}
            onChange={(e) =>
              usePreferences.getState().set({ detailed3D: e.target.checked })
            }
          />
        </label>
      </div>
      <div className="local-ai-note">
        <Icon name="spark" size={24} />
        <div>
          <strong>Assistant global · local exclusivement</strong>
          <p>
            Analyse calculée, propositions de placement et demandes libres via
            votre serveur llama.cpp local. Chaque modification est prévisualisée
            avant application et reste annulable.
          </p>
        </div>
        <button className="small-button" onClick={() => openAssistant()}>
          Ouvrir l’assistant
        </button>
      </div>
    </Modal>
  );
}
