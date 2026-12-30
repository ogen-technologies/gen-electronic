import { simulationMode, useSimulationChoice } from "../simulation/workflow";
import { assembly } from "../assembly/document";
import { boardKey } from "../../core/api";
import { evidenceLabel } from "../../core/qualification";
import { machineSample, useMachineTest } from "../assembly/test-state";
import { useAssemblyUi, enterBoard } from "../assembly/state";
import type {
  PinRef,
  ComponentReading,
} from "../../../../../packages/contracts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { BoardScene, type TargetInfo } from "./scene";
import "./transform.css";
import { usePresentedProject, useWorkbench } from "../../core/store";
import { usePreferences } from "../../core/preferences";
import { useLaboratory, labFrozen } from "../simulation/state";
import { engineering } from "../../ui/format";
import { Icon } from "../../ui/Icon";
const noReadings: Record<string, ComponentReading> = {};
export function Board3D({
  onReady,
  endExtrusion,
}: {
  endExtrusion: () => void;
  onReady: (s: BoardScene | null) => void;
}) {
  const assembling = useWorkbench((s) => s.workspace === "assembly");
  const [isolated, setIsolated] = useState(false);
  const worldId = useAssemblyUi((s) => s.worldId);
  const worldMount = useAssemblyUi((s) => s.worldMount);
  const machine = assembling,
    entity = useAssemblyUi((s) => s.selected),
    assemblySelection = useAssemblyUi((s) => s.selection),
    hiddenParts = useAssemblyUi((s) => s.hiddenParts);
  const assemblyEditing = useAssemblyUi(
    (s) =>
      (s.section === "assembly" || s.section === "draw") &&
      !s.wiring &&
      s.selection.length <= 1,
  );

  const machineBusy = useMachineTest((s) => s.job !== null);
  const [mode, setMode] = useState<"translate" | "rotate">("translate"),
    [snapping, setSnapping] = useState(true);
  const [target, setTarget] = useState<TargetInfo | null>(null);
  const dialog = useWorkbench((s) => s.dialog);
  const element = useRef<HTMLDivElement>(null),
    scene = useRef<BoardScene | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [hover, setHover] = useState<{
    pin: PinRef;
    name: string;
    x: number;
    y: number;
  } | null>(null);
  const sceneGrid = usePreferences((s) => s.sceneGrid);
  const quality = usePreferences((s) => s.quality);
  const detailed = usePreferences((s) => s.detailed3D),
    performance = usePreferences((s) => s.performance);
  const frame = useLaboratory((s) => s.frame);
  const sample = useLaboratory((s) =>
    s.inspect === null ? s.frame?.sample : s.history[s.inspect],
  );
  const frozen = useLaboratory((s) => labFrozen(s.frame));
  const project = usePresentedProject(),
    epoch = useWorkbench((s) => s.documentEpoch),
    busy = useWorkbench((s) => !!s.busy),
    selection = useWorkbench((s) => s.selection),
    tool = useWorkbench((s) => s.tool),
    thermal = useWorkbench((s) => s.thermal),
    ratsnest = useWorkbench((s) => s.ratsnest),
    run = useWorkbench((s) =>
      s.runBoardId === boardKey(s.session?.project) ? s.run : null,
    ),
    cursor = useWorkbench((s) => s.cursor);
  const qualification = useWorkbench((s) => s.session?.qualification);
  const airwires = useWorkbench((s) => s.session?.airwires);
  const silkscreens = useWorkbench((s) => s.session?.silkscreens);
  const labSample =
    useLaboratory((s) => s.sourceBoard) === boardKey(project) &&
    (frozen || frame?.revision === project.revision)
      ? sample
      : undefined;
  const boardField=labSample ? (labSample.boardField ?? null) : (run?.revision===project.revision ? run.samples[cursor]?.boardField ?? null : null);
  const [face,setFace]=useState(0),[probe,setProbe]=useState([0.5,0.5]);
  const cell=boardField ? Math.min(boardField.rows-1,Math.floor(probe[1]!*boardField.rows))*boardField.columns+Math.min(boardField.columns-1,Math.floor(probe[0]!*boardField.columns)):0;
  const readings =
    labSample?.readings ??
    (run?.revision === project.revision
      ? run.samples[cursor]?.readings
      : undefined) ??
    noReadings;
  useLayoutEffect(() => {
    if (!element.current) return;
    try {
      scene.current = new BoardScene(element.current, {
        failure: setFailure,
        recovered: () => setFailure(null),
        hover: setHover,
        connect: (from, to) =>
          void useWorkbench
            .getState()
            .command([{ type: "connectPins", from, to }]),
        select: (id, additive) => useWorkbench.getState().select(id, additive),
        target: setTarget,
        commit: (move) => {
          const lab = useLaboratory.getState();
          if (lab.inspect !== null || useWorkbench.getState().busy)
            return Promise.resolve(false);
          if (labFrozen(lab.frame)) {
            if (
              lab.sourceBoard !==
              boardKey(useWorkbench.getState().session?.project)
            )
              return Promise.resolve(false);
            const [entry] = Object.entries(move.positions);
            return move.space === "world" &&
              entry &&
              !move.rotations &&
              !move.heights
              ? lab.moveObject(entry[0], move.positions[entry[0]]!)
              : Promise.resolve(false);
          }
          return useWorkbench.getState().move(move);
        },
      });
      onReady(scene.current);
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e));
    }
    return () => {
      onReady(null);
      scene.current?.dispose();
      scene.current = null;
    };
  }, []);
  useEffect(() => {
    scene.current?.setQuality(
      performance ? "fast" : detailed ? "high" : quality,
    );
  }, [detailed, performance, quality]);
  useLayoutEffect(() => {
    if (project) {
      scene.current?.setProject(
        project,
        airwires,
        silkscreens?.[boardKey(project)],
      );
      scene.current?.setRatsnest(ratsnest);
    }
  }, [project, airwires, silkscreens]);
  useLayoutEffect(() => {
    scene.current?.setMachine(
      machine ? project : null,
      entity,
      assemblySelection,
      hiddenParts,
      worldMount,
      silkscreens,
    );
  }, [
    machine,
    entity,
    assemblySelection,
    hiddenParts,
    project,
    worldMount,
    silkscreens,
  ]);
  useLayoutEffect(() => {
    scene.current?.setGrid(sceneGrid);
  }, [sceneGrid]);
  const sampleMotion = useMachineTest((s) =>
    machine ? machineSample(s) : undefined,
  );
  const sourceIsAssembly =
    simulationMode(
      project,
      useSimulationChoice((s) => s.mode),
    ) === "assembly";
  useLayoutEffect(() => {
    if (!machine) return;
    let temperatures: Record<string, number> | null = null;
    if (thermal) {
      temperatures = sourceIsAssembly ? (sampleMotion?.temperatures ?? {}) : {};
      if (!sourceIsAssembly) {
        const a = assembly(project);
        const mount =
          a.mounts.find(
            (m) => m.id === worldMount && m.designId === a.active,
          ) ?? a.mounts.find((m) => m.designId === a.active);
        if (mount)
          for (const [id, r] of Object.entries(readings))
            if (r.thermalAvailable)
              temperatures[mount.id + "/" + id] = r.temperature;
      }
    }
    scene.current?.showMachineFrame(
      sourceIsAssembly ? (sampleMotion?.positions ?? {}) : {},
      temperatures,
      sourceIsAssembly ? sampleMotion?.poses : undefined,
    );
  }, [
    machine,
    sampleMotion,
    project,
    thermal,
    sourceIsAssembly,
    readings,
    worldMount,
  ]);
  useLayoutEffect(() => {
    scene.current?.select(machine ? [] : selection);
  }, [selection, project, machine]);
  const historic = useLaboratory((s) => s.inspect !== null);
  useLayoutEffect(() => {
    scene.current?.setTransformOptions(
      mode,
      snapping,
      frozen || historic || busy,
      assemblyEditing && !machineBusy,
    );
  }, [mode, snapping, frozen, historic, busy, assemblyEditing, machineBusy]);
  useEffect(() => {
    scene.current?.setTool(
      (frozen || busy) && tool !== "select" ? "select" : tool,
    );
  }, [tool, frozen, busy]);
  useEffect(() => {
    scene.current?.cancelGesture();
  }, [epoch, dialog]);
  useEffect(() => {
    scene.current?.setRatsnest(ratsnest);
  }, [ratsnest]);
  useEffect(() => {
    scene.current?.readings(
      readings,
      thermal,
      false,
      labSample?.time ?? run?.samples[cursor]?.time ?? 0,
      labSample?.ambient ??
        (run?.revision === project.revision
          ? run.samples[cursor]?.ambient
          : null) ??
        project.simulationSettings.ambient,
      boardField,face,
    );
  }, [readings, thermal, labSample, run, cursor, project, boardField,face]);
  const canIsolate = machine
    ? !!worldId || !!assemblySelection.length
    : !!selection.length;
  useEffect(
    () => setIsolated(false),
    [epoch, machine, project.assembly?.active],
  );
  useLayoutEffect(() => {
    if (!canIsolate && isolated) setIsolated(false);
    scene.current?.isolate(
      isolated && canIsolate,
      machine ? assemblySelection : selection,
      machine ? worldId : "",
    );
  }, [
    isolated,
    canIsolate,
    machine,
    selection,
    assemblySelection,
    worldId,
    hiddenParts,
    project,
  ]);
  function chooseMode(value: "translate" | "rotate") {
    endExtrusion();
    setMode(value);
    if (useWorkbench.getState().tool !== "select")
      useWorkbench.setState({ tool: "select" });
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        useWorkbench.getState().dialog ||
        (e.target instanceof HTMLElement &&
          (e.target.isContentEditable ||
            e.target.closest("input,select,textarea,[role=textbox]")))
      )
        return;
      const k = e.key.toLowerCase();
      if (k === "m" || (k === "r" && target?.rotate)) {
        e.preventDefault();
        chooseMode(k === "m" ? "translate" : "rotate");
      }
      if (k === "f" && (target || (entity && machine))) {
        e.preventDefault();
        scene.current?.view("selection");
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [target, entity, machine, endExtrusion]);
  return (
    <>
      <div
        ref={element}
        className="three-canvas"
        data-testid="three-viewport"
      />
      {hover && !failure && (
        <div
          className="pin-tooltip"
          style={{
            left: Math.max(
              12,
              Math.min(
                hover.x + 14,
                (element.current?.clientWidth ?? 800) - 240,
              ),
            ),
            top: Math.max(15, hover.y - 36),
          }}
        >
          {hover.name}
        </div>
      )}
      {failure && (
        <div className="viewport-failure">
          <Icon name="warning" />
          <h3>Le rendu 3D est indisponible</h3>
          <p>{failure}</p>
          <button
            onClick={() =>
              void enterBoard(project.assembly?.active ?? "main", true)
            }
          >
            Ouvrir la carte 2D
          </button>
        </div>
      )}
      {thermal && (
        <div className="thermal-legend">
          <span>Vision thermique</span>
          <div />
          <p>
            <span>≤ 20 °C</span>
            <span>≥ 150 °C</span>
          </p>
          <small>
            {machine
              ? (
                  sourceIsAssembly
                    ? sampleMotion &&
                      Object.keys(sampleMotion.temperatures).length > 0
                    : Object.values(readings).some((r) => r.thermalAvailable)
                )
                ? "Mesures par composant · gris : sans mesure"
                : "Gris · sans mesure thermique"
              : Object.values(readings).some((r) => r.thermalAvailable)
                ? (boardField ? "Température calculée du PCB" : "Températures des composants")
                : "En attente de mesures"}
          </small>
          {!machine&&boardField&&<details><summary>Sonde de carte</summary>
            <label>Face <select value={face} onChange={e=>setFace(Number(e.target.value))}><option value={0}>Dessus</option><option value={1}>Dessous</option></select></label>
            {["X","Y"].map((axis,i)=><label key={axis}>{axis} · {((probe[i]??0)*(i?project.board.height:project.board.width)).toFixed(1)} mm <input aria-label={"Position "+axis} type="range" min="0" max="1" step="0.005" value={probe[i]} onChange={e=>setProbe(probe.map((p,k)=>k===i?Number(e.target.value):p))}/></label>)}
            <output>{boardField.layers[face]?.[cell]?.toFixed(2)} °C</output>
          </details>}
        </div>
      )}
      <div className="view-presets">
        <select
          aria-label="Qualité du rendu 3D"
          value={quality}
          disabled={performance || detailed}
          onChange={(e) =>
            usePreferences
              .getState()
              .set({ quality: e.target.value as typeof quality })
          }
        >
          <option value="auto">Qualité auto</option>
          <option value="fast">Rapide</option>
          <option value="balanced">Équilibrée</option>
          <option value="high">Détaillée</option>
        </select>
        <select
          aria-label="Cadrage 3D"
          value=""
          onChange={(e) => {
            const preset = e.target.value as
              | "top"
              | "bottom"
              | "iso"
              | "fit"
              | "selection"
              | "environment";
            if (preset === "environment") scene.current?.frameEnvironment();
            else scene.current?.view(preset);
          }}
        >
          <option value="" disabled>
            Cadrage
          </option>
          <option value="top">Dessus</option>
          <option value="bottom">Dessous</option>
          <option value="iso">Isométrique</option>
          <option value="fit">
            {machine ? "Centrer le montage" : "Centrer la carte"}
          </option>
          <option value="environment">Toute la scène</option>
          <option
            value="selection"
            disabled={
              !target && (machine ? !entity && !worldId : !selection.length)
            }
          >
            Sélection
          </option>
        </select>
        <button
          aria-label="Isoler la sélection"
          title="Isoler la sélection"
          aria-pressed={isolated}
          disabled={!canIsolate}
          onClick={() => setIsolated(!isolated)}
        >
          <Icon name="eye" size={15} />
        </button>
        <button
          aria-pressed={sceneGrid}
          aria-label="Grille de référence"
          title="Grille de référence"
          onClick={() =>
            usePreferences.getState().set({ sceneGrid: !sceneGrid })
          }
        >
          <Icon name="grid" size={15} />
        </button>
        {machine && (
          <button
            title="Vision thermique"
            aria-label="Thermique"
            aria-pressed={thermal}
            onClick={() => useWorkbench.setState({ thermal: !thermal })}
          >
            <Icon name="temperature" size={16} />
          </button>
        )}
      </div>
      {!machine &&
        selection.length === 1 &&
        (() => {
          const id = selection[0]!,
            reading =
              labSample?.readings[id] ??
              (run?.revision === project?.revision
                ? run?.samples[cursor]?.readings[id]
                : null);
          if (!reading) return null;
          return (
            <div className="viewport-measurement">
              <strong>
                {project?.components.find((c) => c.id === id)?.reference}
              </strong>
              <span>{engineering(reading.voltage, "V")}</span>
              <span>{engineering(reading.current, "A")}</span>
              {reading.thermalAvailable && (
                <span>
                  {engineering(reading.temperature, "°C")} · modèle{" "}
                  {evidenceLabel(
                    qualification?.[id]?.thermal,
                  ).toLocaleLowerCase("fr")}
                </span>
              )}
              {["open", "damaged", "overheat", "current-limited"].includes(
                reading.state,
              ) && (
                <span className="danger-text">
                  {
                    {
                      open: "Ouvert",
                      damaged: "Dégradé",
                      overheat: "Surchauffe",
                      "current-limited": "Limitation de courant",
                    }[reading.state]
                  }
                </span>
              )}
            </div>
          );
        })()}
      {target && !failure && (
        <div
          className="transform-bar"
          role="toolbar"
          aria-label="Transformation de la sélection"
        >
          <span className="transform-name" title={target.name}>
            {target.extrude ? "Extrusion" : target.name}
          </span>
          <button
            aria-label="Déplacer la sélection"
            title="Glisser une flèche pour déplacer sur un axe · M"
            aria-pressed={
              !target.extrude && (mode === "translate" || !target.rotate)
            }
            onClick={() => chooseMode("translate")}
          >
            <Icon name="move" size={16} />
            <span>Déplacer</span>
          </button>
          <button
            aria-label="Tourner la sélection"
            title="Glisser un anneau pour tourner autour d’un axe · R"
            aria-pressed={!target.extrude && mode === "rotate" && target.rotate}
            disabled={!target.rotate}
            onClick={() => chooseMode("rotate")}
          >
            <Icon name="rotate" size={16} />
            <span>Tourner</span>
          </button>
          <button
            className="transform-snap"
            aria-label="Accrocher au pas"
            aria-pressed={snapping}
            title="Activer ou désactiver l’accrochage"
            onClick={() => setSnapping((v) => !v)}
          >
            <Icon name="grid" size={15} />
            <span>
              {snapping
                ? mode === "rotate" && target.rotate && !target.extrude
                  ? "15°"
                  : target.step.toLocaleString("fr-FR") + " mm"
                : "Libre"}
            </span>
          </button>
          <button
            aria-label="Cadrer la sélection"
            title="Cadrer la sélection · F"
            onClick={() => scene.current?.view("selection")}
          >
            <Icon name="fit" size={16} />
          </button>
        </div>
      )}
    </>
  );
}
