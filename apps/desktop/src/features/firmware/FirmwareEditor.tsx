import { boardKey } from "../../core/api";
import { projectFileAction } from "../../core/project-file";
import { useEffect, useRef, useState } from "react";
import { useWorkbench, message, toast } from "../../core/store";
import { call, request, type ToolResult } from "../../core/api";
import { useLaboratory, labFrozen } from "../simulation/state";
import { Icon } from "../../ui/Icon";
const drafts = new Map<string, string>();
useWorkbench.subscribe((s, before) => {
  if (s.documentEpoch !== before.documentEpoch) drafts.clear();
});
export function FirmwareEditor() {
  const p = useWorkbench((s) => s.session!.project),
    engines = useWorkbench((s) => s.engines),
    ports = useWorkbench((s) => s.ports),
    busy = useWorkbench((s) => s.busy),
    epoch = useWorkbench((s) => s.documentEpoch);
  const programSource = useLaboratory((s) => s.programSource);
  const frame = useLaboratory((s) =>
      s.sourceBoard === boardKey(p) ? s.frame : null,
    ),
    preparing = useLaboratory((s) => s.pending);
  const [progress, setProgress] = useState("");
  useEffect(() => {
    if (!preparing && !busy) return;
    let active = true;
    const poll = async () => {
      try {
        const value = await call<{ detail: string }>("firmwareStatus");
        if (active) setProgress(value.detail);
      } catch {}
    };
    void poll();
    const timer = setInterval(() => void poll(), 800);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [preparing, !!busy]);
  const key = boardKey(p);
  const [source, setSource] = useState(drafts.get(key) ?? p.firmware.source),
    [log, setLog] = useState(
      "Écrivez votre programme Arduino/C++, puis cliquez sur Simuler mon programme. Les outils sont préparés automatiquement au premier lancement ; les lancements suivants fonctionnent hors ligne.",
    ),
    [port, setPort] = useState(ports[0] ?? "");
  const gutter = useRef<HTMLDivElement>(null),
    editor = useRef<HTMLTextAreaElement>(null),
    serialPort = useRef<HTMLSelectElement>(null);
  const saving = useRef<Promise<boolean> | null>(null);
  useEffect(() => {
    if (drafts.get(key) === p.firmware.source) drafts.delete(key);
    setSource(drafts.get(key) ?? p.firmware.source);
  }, [p.firmware.source, key, p.id]);
  const editSource = (value: string) => {
    drafts.set(key, value);
    setSource(value);
  };
  const available = (id: string) =>
    engines.some((e) => e.id === id && e.available);
  const save = async () => {
    if (saving.current) await saving.current;
    const state = useWorkbench.getState();
    if (
      state.documentEpoch !== epoch ||
      boardKey(state.session?.project) !== key
    )
      return false;
    if (source === state.session?.project.firmware.source) return true;
    const edit = state.command([{ type: "setFirmware", source }]);
    saving.current = edit;
    try {
      await edit;
    } finally {
      if (saving.current === edit) saving.current = null;
    }
    const current = useWorkbench.getState();
    const saved =
      current.documentEpoch === epoch &&
      boardKey(current.session?.project) === key &&
      current.session?.project.firmware.source === source;
    if (saved) toast("Source du firmware enregistrée.");
    return saved;
  };
  const execute = async (method: string) => {
    if (!(await save())) return;
    const r = request<ToolResult>(method, method === "flash" ? { port } : {});
    useWorkbench.setState({
      busy: {
        id: r.id,
        label:
          method === "compile"
            ? "Compilation du firmware"
            : method === "flash"
              ? "Programmation USB"
              : "Exécution du firmware",
      },
      error: null,
    });
    setLog("Opération en cours…");
    try {
      const result = await r.promise;
      setLog(
        result.output +
          (result.artifacts.length
            ? "\n\nFichiers :\n" + result.artifacts.join("\n")
            : ""),
      );
      if (!result.success)
        useWorkbench.setState({
          error: "L’opération a échoué. Consultez la console.",
        });
    } catch (e) {
      setLog(message(e));
      useWorkbench.setState({ error: message(e) });
    } finally {
      useWorkbench.setState({ busy: null });
    }
  };
  return (
    <div className="firmware-workspace">
      <div className="firmware-toolbar">
        <span>
          <Icon name="file" size={16} />
          main.cpp
          {source !== p.firmware.source && <i className="unsaved-dot" />}
        </span>
        <span className="micro-badge">C++ · Arduino ESP32</span>
        {frame?.firmware && programSource !== source && (
          <span className="micro-badge amber">
            Code modifié · relancez pour l’exécuter
          </span>
        )}
        <div />
        {(busy || preparing) && (
          <button
            className="small-button"
            disabled={!busy}
            onClick={() => void useWorkbench.getState().cancel()}
          >
            Annuler
          </button>
        )}
        <button
          className="small-button"
          onClick={() => void save()}
          disabled={!!busy || source === p.firmware.source}
        >
          <Icon name="save" size={14} />
          Enregistrer
        </button>
        <button
          className="primary-button"
          disabled={!!busy || preparing || labFrozen(frame)}
          onClick={async () => {
            if (!(await save())) return;
            await useLaboratory.getState().start(true);
            if (useLaboratory.getState().error)
              setLog(useLaboratory.getState().error!);
          }}
        >
          <Icon name="play" size={15} />
          {preparing ? "Préparation…" : "Simuler mon programme"}
        </button>
      </div>
      <div className="code-area">
        <div className="line-numbers" ref={gutter} aria-hidden="true">
          {source.split("\n").map((_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
        </div>
        <textarea
          ref={editor}
          aria-label="Code du firmware ESP32"
          aria-describedby="firmware-key-help"
          spellCheck={false}
          value={source}
          onChange={(e) => editSource(e.target.value)}
          onBlur={() => void save()}
          onScroll={(e) => {
            if (gutter.current)
              gutter.current.scrollTop = e.currentTarget.scrollTop;
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              serialPort.current?.focus();
            }
            if (
              e.key === "Tab" &&
              !e.shiftKey &&
              !e.altKey &&
              !e.ctrlKey &&
              !e.metaKey
            ) {
              e.preventDefault();
              const start = e.currentTarget.selectionStart,
                end = e.currentTarget.selectionEnd;
              editSource(source.slice(0, start) + "  " + source.slice(end));
              requestAnimationFrame(() => {
                editor.current?.setSelectionRange(start + 2, start + 2);
              });
            }
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
              e.preventDefault();
              e.stopPropagation();
              const saveAs = e.shiftKey;
              void save().then((saved) => {
                if (!saved) return;
                return projectFileAction(saveAs ? "saveAs" : "save");
              });
            }
          }}
        />
      </div>
      <p className="firmware-key-help" id="firmware-key-help">
        Tab pour indenter · Échap pour quitter l’éditeur
      </p>
      <div className="firmware-console">
        <div className="console-header">
          <span>
            <Icon name="code" size={15} />
            Console du programme
          </span>
          <select
            ref={serialPort}
            aria-label="Port série"
            value={port}
            onChange={(e) => setPort(e.target.value)}
          >
            <option value="">Aucun port sélectionné</option>
            {ports.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
          <button
            className="small-button"
            disabled={!port || !!busy || !available("esptool")}
            onClick={() => void execute("flash")}
          >
            <Icon name="upload" size={14} />
            Flasher la carte
          </button>
        </div>
        {progress && (preparing || busy) && (
          <p className="firmware-progress" role="status">
            {progress}
          </p>
        )}
        <pre>{frame?.firmware?.uart || log}</pre>
        {frame?.firmware?.limitations.map((line) => (
          <p className="simulation-note" key={line}>
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}
