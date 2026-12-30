import { openAssistant } from "../core/panes";
import { projectFileAction, readProjectFile } from "../core/project-file";
import {
  openNewProject,
  useProjectCreationLocked,
} from "../features/projects/workflow";
import { useEffect, useRef } from "react";
import { useWorkbench, message } from "../core/store";
import { Icon, Logo } from "./Icon";
import { WindowControls } from "./WindowControls";

export function WorkbenchHeader() {
  const session = useWorkbench((s) => s.session),
    busy = useWorkbench((s) => s.busy),
    pending = useWorkbench((s) => s.pending);
  const file = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  const creationLocked = useProjectCreationLocked();
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (
        menu.current?.open &&
        event.target instanceof Node &&
        !menu.current.contains(event.target)
      )
        menu.current.open = false;
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, []);
  const desktop =
    typeof window === "undefined"
      ? undefined
      : window.__GEN_ELECTRONIC_NATIVE__?.document;
  const choose = () => void projectFileAction("open");
  useEffect(() => {
    if (!desktop || !session || busy || pending) return;
    let disposed = false;
    const drain = async () => {
      try {
        if ((await desktop.pending()) && !disposed)
          await useWorkbench.getState().operation("openPending");
      } catch (cause) {
        if (!disposed) useWorkbench.setState({ error: message(cause) });
      }
    };
    const unsubscribe = desktop.subscribe(() => {
      void drain();
    });
    void drain();
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [desktop, session, busy, pending]);
  const p = session?.project;
  const open = async (input: File | undefined) => {
    if (!input) return;
    try {
      await useWorkbench
        .getState()
        .operation("import", await readProjectFile(input));
    } catch (e) {
      useWorkbench.setState({ error: message(e) });
    } finally {
      if (file.current) file.current.value = "";
    }
  };
  return (
    <header className="app-header">
      <a
        className="brand"
        href="#"
        aria-label="Gen Electronic"
        onClick={(e) => {
          e.preventDefault();
          useWorkbench.getState().select(null);
        }}
      >
        <Logo />
        <span>
          gen<span className="brand-light"> electronic</span>
        </span>
      </a>
      <div className="header-divider" aria-hidden="true" />
      <div className="project-breadcrumb">
        <Icon name="folder" size={15} />

        <button
          onClick={() =>
            useWorkbench.setState({ selected: null, rightTab: "properties" })
          }
        >
          {p?.name ?? "Atelier électronique"}
        </button>
        <span
          className={session?.dirty ? "unsaved-dot" : "saved-dot"}
          role="img"
          aria-label={
            session?.dirty
              ? "Modifications non enregistrées"
              : "Projet enregistré"
          }
          title={
            session?.dirty
              ? "Modifications récupérables automatiquement"
              : "Projet enregistré"
          }
        />
      </div>
      <button
        className="command-trigger"
        aria-label="Rechercher actions, vues et composants"
        title="Rechercher dans l’atelier · Ctrl K"
        onClick={() => useWorkbench.setState({ dialog: "commands" })}
      >
        <Icon name="search" size={15} />
        <span>Actions, vues, composants…</span>
        <kbd>Ctrl K</kbd>
      </button>
      <div className="header-actions">
        <button
          className="assistant-trigger"
          aria-label="Ouvrir l’assistant local"
          title="Assistant local · Ctrl J"
          onClick={() => openAssistant()}
        >
          <Icon name="spark" size={17} />
          <span>Assistant</span>
        </button>
        <div
          className="document-actions"
          role="group"
          aria-label="Fichiers du projet"
        >
          <button
            className="new-project-button"
            title="Nouveau projet · Ctrl N"
            aria-keyshortcuts="Control+n Meta+n"
            disabled={creationLocked}
            onClick={() => openNewProject()}
          >
            <Icon name="newFile" size={17} />
            Nouveau projet
          </button>
          <button
            className="file-command"
            title="Ouvrir un projet · Ctrl O"
            aria-label="Ouvrir un projet"
            disabled={!session || !!busy || pending}
            onClick={choose}
          >
            <Icon name="folder" />
            <span>Ouvrir</span>
          </button>
          <button
            className="file-command"
            title="Enregistrer · Ctrl S"
            aria-label="Enregistrer le projet"
            disabled={!session || !!busy || pending}
            onClick={() => void useWorkbench.getState().operation("save")}
          >
            <Icon name="save" />
            <span>Enregistrer</span>
          </button>
        </div>
        <button
          className="icon-button"
          title="Réglages"
          aria-label="Réglages"
          onClick={() => useWorkbench.setState({ dialog: "settings" })}
        >
          <Icon name="settings" />
        </button>
      </div>
      <details
        className="compact-actions"
        ref={menu}
        onBlur={(e) => {
          if (
            e.relatedTarget instanceof Node &&
            !e.currentTarget.contains(e.relatedTarget)
          )
            e.currentTarget.open = false;
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && menu.current) {
            event.preventDefault();
            event.stopPropagation();
            menu.current.open = false;
            menu.current.querySelector("summary")?.focus();
          }
        }}
      >
        <summary aria-label="Actions du projet" title="Actions du projet">
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
          >
            <path d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </summary>
        <div
          className="header-menu"
          onClick={(event) => {
            if ((event.target as HTMLElement).closest("button") && menu.current)
              menu.current.open = false;
          }}
        >
          <button onClick={choose} disabled={!session || !!busy || pending}>
            <Icon name="folder" size={17} />
            Ouvrir un projet
          </button>
          <button
            disabled={!session || !!busy || pending}
            onClick={() => void useWorkbench.getState().operation("save")}
          >
            <Icon name="save" size={17} />
            Enregistrer
          </button>
          <button
            disabled={!session || !!busy || pending}
            onClick={() => void projectFileAction("saveAs")}
          >
            <Icon name="download" size={17} />
            Enregistrer sous…
          </button>
          <button onClick={() => openAssistant()}>
            <Icon name="spark" size={17} />
            Assistant local
          </button>
          <button onClick={() => useWorkbench.setState({ dialog: "commands" })}>
            <Icon name="search" size={17} />
            Palette de commandes
          </button>
          <button onClick={() => useWorkbench.setState({ dialog: "settings" })}>
            <Icon name="settings" size={17} />
            Réglages
          </button>
        </div>
      </details>
      <WindowControls />
      <input
        id="project-open-input"
        ref={file}
        type="file"
        accept=".json,.genelec"
        hidden
        onChange={(e) => void open(e.target.files?.[0])}
      />
    </header>
  );
}
