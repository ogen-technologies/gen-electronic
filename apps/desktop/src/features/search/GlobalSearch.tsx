import { openLayout } from "../layout/state";
import { showAssembly } from "../assembly/state";
import { openAssistant } from "../../core/panes";
import { chooseSimulation, simulationMode, toggleSimulation, useSimulationChoice } from "../simulation/workflow";
import { useMachineTest } from "../assembly/test-state";
import { useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "../../ui/Modal";
import { Icon } from "../../ui/Icon";
import { useWorkbench } from "../../core/store";
import { usePreferences } from "../../core/preferences";
import { projectFileAction } from "../../core/project-file";
import { openNewProject } from "../projects/workflow";
import { addPart } from "../library/Library";
import { useLaboratory } from "../simulation/state";
import { useAssistant } from "../assistant/state";
import {
  circuitEntries,
  searchItems,
  recentSearches,
  rememberSearch,
  type SearchItem,
  type SearchKind,
} from "./model";
const views = [
  ["3d", "cube", "Scène 3D", "Carte, formes, capteurs et environnement"],
  ["pcb", "layers", "Carte 2D", "Implantation et pistes PCB"],
  [
    "schematic",
    "circuit",
    "Schéma électrique",
    "Broches et connexions logiques",
  ],
  ["code", "code", "Code ESP32", "Programme Arduino/C++"],
] as const;
const groupNames = {
  action: "Actions",
  view: "Vues",
  project: "Dans cette carte",
  catalog: "Catalogue",
};
export function GlobalSearch() {
  const project = useWorkbench((s) => s.session!.project),
    catalog = useWorkbench((s) => s.catalog),
    busy = useWorkbench((s) => s.busy),
    pending = useWorkbench((s) => s.pending),
    canUndo = useWorkbench((s) => s.session!.canUndo),
    canRedo = useWorkbench((s) => s.session!.canRedo);
  const status = useLaboratory((s) => s.frame?.status),
    frozen = ["running", "paused", "stepping"].includes(status ?? "");
  const machineBusy = useMachineTest(s => s.job !== null);
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState<SearchKind | "all">("all"),
    [active, setActive] = useState(0),
    [recents] = useState(recentSearches);
  const input = useRef<HTMLInputElement>(null),
    list = useRef<HTMLDivElement>(null);
  const locked =
    busy || pending || machineBusy
      ? "Une opération est en cours"
      : frozen
        ? "Arrêtez l’essai pour modifier le projet"
        : undefined;
  useEffect(() => {
    input.current?.focus();
  }, []);
  const records = useMemo(
    () => circuitEntries(project, catalog),
    [project, catalog],
  );
  const actions: SearchItem[] = [
    {
      id: "newProject",
      kind: "action",
      label: "Nouveau projet",
      detail: "Commencer avec une carte vide",
      icon: "newFile",
      keywords: "nouveau fichier créer projet vide vierge partir de zéro",
      shortcut: "Ctrl N",
      disabled: locked,
    },
    { id: "addBoard", kind: "action", label: "Ajouter une carte au projet", detail: "Créer un PCB vide ou importer une carte", icon: "plus", keywords: "multicarte nouveau circuit montage", disabled: locked },
    {
      id: "generate",
      kind: "action",
      label: "Nouveau projet depuis un exemple",
      detail: "Choisir un exemple dimensionné",
      icon: "spark",
      keywords: "nouveau projet exemple circuit",
      disabled: locked,
    },
    {
      id: "help",
      kind: "action",
      label: "Demander de l’aide à l’IA",
      detail: "Comprendre l’application · lecture seule",
      icon: "book",
      keywords: "assistant aide question tutoriel",
      shortcut: "Ctrl J",
      disabled: busy ? "Une réponse ou opération est en cours" : undefined,
    },
    {
      id: "design",
      kind: "action",
      label: "Concevoir avec l’IA",
      detail: "Composants, dimensionnement et aperçu",
      icon: "spark",
      keywords: "assistant creation créer carte concevoir",
      disabled: busy ? "Une réponse ou opération est en cours" : undefined,
    },
    {
      id: "save",
      kind: "action",
      label: "Enregistrer le projet",
      detail: "Conserver le document localement",
      icon: "save",
      keywords: "sauvegarder fichier",
      shortcut: "Ctrl S",
      disabled: busy || pending ? "Une opération est en cours" : undefined,
    },
    {
      id: "open",
      kind: "action",
      label: "Ouvrir un projet",
      detail: "Choisir un fichier .genelec ou JSON",
      icon: "folder",
      keywords: "charger fichier ouvrir",
      shortcut: "Ctrl O",
      disabled: locked,
    },
    {
      id: "saveAs",
      kind: "action",
      label: "Enregistrer sous…",
      detail: "Enregistrer une copie du projet",
      icon: "download",
      keywords: "copie dupliquer sauvegarder fichier",
      shortcut: "Ctrl Maj S",
      disabled: busy || pending ? "Une opération est en cours" : undefined,
    },
    {
      id: "export",
      kind: "action",
      label: "Exporter le projet",
      detail: "JSON, nomenclature et fabrication",
      icon: "download",
      keywords: "export bom gerber json fichier",
    },
    {
      id: "simulate",
      kind: "action",
      label: "Simuler",
      detail: "Lancer le mode de simulation sélectionné",
      icon: "play",
      keywords: "simulation simuler lancer essai",
      disabled: locked,
    },
    {
      id: "pause",
      kind: "action",
      label:
        status === "paused" ? "Reprendre l’essai" : "Mettre l’essai en pause",
      detail: "Contrôler le temps de simulation",
      icon: status === "paused" ? "play" : "pause",
      keywords: "pause simulation reprendre laboratoire",
      disabled: !frozen ? "Démarrez d’abord un essai" : undefined,
    },
    {
      id: "stop",
      kind: "action",
      label: "Arrêter l’essai",
      detail: "Revenir à l’édition du circuit",
      icon: "stop",
      keywords: "stop simulation arreter laboratoire",
      disabled: !frozen && !machineBusy && busy?.kind !== "analysis" ? "Aucun essai actif" : undefined,
    },
    {
      id: "studies",
      kind: "action",
      label: "Étudier les variantes",
      detail: "Balayages et tolérances",
      icon: "chart",
      keywords: "etude comparer parametre tolerance",
    },
    {
      id: "pcbLayout",
      kind: "action",
      label: "Optimiser le placement et le routage",
      detail: "Comparer la carte et la proposition en 2D et 3D",
      icon: "layers",
      keywords: "PCB implantation automatique connexions optimiser carte",
      disabled: locked,
    },
    {
      id: "route",
      kind: "action",
      label: "Router automatiquement",
      detail: "Compléter les pistes en conservant le cuivre existant",
      icon: "route",
      keywords: "routage cuivre pistes pcb",
      disabled: locked,
    },
    {
      id: "undo",
      kind: "action",
      label: "Annuler la dernière modification",
      detail: "Historique du projet",
      icon: "undo",
      keywords: "undo annuler",
      shortcut: "Ctrl Z",
      disabled:
        locked ?? (!canUndo ? "Aucune modification à annuler" : undefined),
    },
    {
      id: "redo",
      kind: "action",
      label: "Rétablir la modification",
      detail: "Historique du projet",
      icon: "redo",
      keywords: "redo retablir",
      shortcut: "Ctrl Maj Z",
      disabled:
        locked ?? (!canRedo ? "Aucune modification à rétablir" : undefined),
    },
    {
      id: "settings",
      kind: "action",
      label: "Réglages et moteurs",
      detail: "Apparence, outils et configuration locale",
      icon: "settings",
      keywords: "preferences theme reglages",
    },
    {id:"assembly",kind:"view",label:"Montage",detail:"Cartes montées, mécanique et environnement",icon:"cube",keywords:"assemblage machine scène"},
    ...views.map(([id, icon, label, detail]) => ({
      id,
      kind: "view" as const,
      label,
      detail,
      icon,
      keywords: `vue ${id} ${detail}`,
    })),
  ];
  const matches = useMemo(
    () =>
      searchItems(
        [
          ...actions,
          ...records.map((r) =>
            r.kind === "catalog" ? { ...r, disabled: locked } : r,
          ),
        ],
        query,
        filter,
      ),
    [query, filter, records, locked, status, machineBusy, busy, canUndo, canRedo],
  );
  useEffect(() => {
    setActive(0);
  }, [query, filter]);
  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const choose = (item: SearchItem) => {
    if (item.disabled) return;
    rememberSearch(query);
    const w = useWorkbench.getState();
    if (item.kind === "view" && item.id === "assembly") { showAssembly(); useWorkbench.setState({ dialog:null }); return; }
    if (item.kind === "view") {
      useWorkbench.setState({
        workspace:"board", view: item.id as typeof w.view,
        dialog: null,
        tool: "select",
      });
      return;
    }
    if (item.kind === "project") {
      w.select(item.id);
      useWorkbench.setState({
        dialog: null,
        rightTab: "properties",
        workspace:"board", view: ["pcb", "schematic", "3d"].includes(w.view) ? w.view : "3d",
      });
      if (!usePreferences.getState().inspectorOpen)
        usePreferences.getState().togglePanel("inspector");
      return;
    }
    if (item.kind === "catalog") {
      const part = catalog.find((d) => d.id === item.id);
      if (!part) return;
      useWorkbench.setState({
        dialog: null,
        workspace:"board", view: ["pcb", "schematic", "3d"].includes(w.view) ? w.view : "3d",
      });
      void addPart(part);
      return;
    }
    if (item.id === "newProject" || item.id === "generate") {
      openNewProject(item.id === "generate");
      return;
    }
    const dialog = {
      addBoard: "addBoard",
      export: "export",
      settings: "settings",
    } as const;
    if (item.id in dialog) {
      useWorkbench.setState({ dialog: dialog[item.id as keyof typeof dialog] });
      return;
    }
    if (item.id === "help" || item.id === "design") {
      useAssistant
        .getState()
        .prepare(item.id === "help" ? "help" : "design", "");
      openAssistant();
      return;
    }
    useWorkbench.setState({ dialog: null });
    if (item.id === "studies") {
      if (simulationMode(project, useSimulationChoice.getState().mode) === "assembly") void chooseSimulation("interactive");
      useWorkbench.setState({ bottomTab: "studies" });
      usePreferences.getState().set({ bottomPanelCollapsed: false });
    } else if (item.id === "open" || item.id === "saveAs") void projectFileAction(item.id);
    else if (item.id === "simulate") void toggleSimulation();
    else if (item.id === "pause")
      void useLaboratory
        .getState()
        .control({ type: status === "paused" ? "resume" : "pause" });
    else if (item.id === "stop") void toggleSimulation();
    else if (item.id === "route") openLayout("routing");
    else if (item.id === "pcbLayout") openLayout();
    else if (["save", "undo", "redo"].includes(item.id))
      void useWorkbench.getState().operation(item.id);
  };
  const ask = (mode: "help" | "design") => {
    rememberSearch(query);
    useAssistant.getState().prepare(mode, query.trim());
    openAssistant();
  };
  return (
    <Modal
      title="Rechercher dans l’atelier"
      subtitle="Actions, vues et composants, au même endroit."
      className="search-modal"
    >
      <div className="global-search-input">
        <Icon name="search" size={21} />
        <input
          ref={input}
          autoFocus
          role="combobox"
          aria-label="Rechercher dans l’atelier"
          aria-expanded="true"
          aria-controls="global-search-list"
          aria-autocomplete="list"
          aria-activedescendant={
            matches[active] ? `global-result-${active}` : undefined
          }
          placeholder="Une action, R1, ESP32, une résistance…"
          value={query}
          maxLength={160}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) =>
                matches.length
                  ? (i + (e.key === "ArrowDown" ? 1 : matches.length - 1)) %
                    matches.length
                  : 0,
              );
            }
            if (e.key === "Enter") {
              e.preventDefault();
              if (matches[active]) choose(matches[active]);
            }
            if (e.key === "Home" && e.ctrlKey) {
              e.preventDefault();
              setActive(0);
            }
            if (e.key === "End" && e.ctrlKey) {
              e.preventDefault();
              setActive(Math.max(0, matches.length - 1));
            }
          }}
        />
        {query && (
          <button
            aria-label="Effacer la recherche"
            onClick={() => {
              setQuery("");
              input.current?.focus();
            }}
          >
            <Icon name="close" size={16} />
          </button>
        )}
        <kbd>Échap</kbd>
      </div>
      <div className="search-filters" aria-label="Filtrer la recherche">
        {(
          [
            ["all", "Tout"],
            ["action", "Actions et vues"],
            ["project", "Sur la carte"],
            ["catalog", "Catalogue"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            aria-pressed={filter === id}
            onClick={() => {
              setFilter(id);
              input.current?.focus();
            }}
          >
            {label}
          </button>
        ))}
        <span role="status">
          {matches.length}
          {matches.length === 60 ? "+" : ""} résultats
        </span>
      </div>
      {!query && !!recents.length && (
        <div className="search-recents">
          <span>Récemment</span>
          {recents.slice(0, 4).map((q) => (
            <button
              key={q}
              onClick={() => {
                setQuery(q);
                input.current?.focus();
              }}
            >
              <Icon name="refresh" size={12} />
              {q}
            </button>
          ))}
        </div>
      )}
      <div
        className="global-search-results"
        role="listbox"
        id="global-search-list"
        aria-label="Résultats de recherche"
        ref={list}
      >
        {matches.map((item, i) => (
          <button
            role="option"
            aria-selected={active === i}
            aria-disabled={!!item.disabled}
            tabIndex={-1}
            id={`global-result-${i}`}
            data-index={i}
            key={`${item.kind}-${item.id}`}
            onMouseEnter={() => setActive(i)}
            onClick={() => choose(item)}
            className={active === i ? "active" : ""}
          >
            <span className={`search-result-icon ${item.kind}`}>
              <Icon name={item.icon} size={18} />
            </span>
            <span className="search-result-copy">
              <strong>{item.label}</strong>
              <small>{item.disabled ?? item.detail}</small>
            </span>
            <span className="search-result-kind">{groupNames[item.kind]}</span>
            {item.shortcut ? (
              <kbd>{item.shortcut}</kbd>
            ) : (
              <Icon
                name={item.kind === "catalog" ? "plus" : "arrow"}
                size={15}
              />
            )}
          </button>
        ))}
        {!matches.length && (
          <div className="search-empty">
            <Icon name="search" size={25} />
            <strong>Aucun résultat pour « {query} »</strong>
            <p>
              Essayez un nom, une référence comme R1, ou un terme plus court.
            </p>
            <button
              className="small-button"
              onClick={() => {
                setFilter("all");
                setQuery("");
                input.current?.focus();
              }}
            >
              Réinitialiser la recherche
            </button>
          </div>
        )}
      </div>
      {query.trim().length > 2 && (
        <div className="search-ai">
          <span className="search-ai-icon">
            <Icon name="spark" size={18} />
          </span>
          <div>
            <strong>Besoin d’une réponse ou d’un circuit ?</strong>
            <span>Préparez votre demande dans l’assistant local.</span>
          </div>
          <button disabled={!!busy || pending} onClick={() => ask("help")}>
            Aide
            <Icon name="arrow" size={13} />
          </button>
          <button disabled={!!busy || pending} onClick={() => ask("design")}>
            Conception
            <Icon name="arrow" size={13} />
          </button>
        </div>
      )}
      <div className="search-footer">
        <span>
          <kbd>↑</kbd>
          <kbd>↓</kbd> parcourir · <kbd>Entrée</kbd> ouvrir
        </span>
        <span>
          <b>&gt;</b> actions · <b>@</b> carte · <b>+</b> catalogue
        </span>
      </div>
    </Modal>
  );
}
