import {
  chooseSimulation,
  toggleSimulation,
  useSimulationChoice,
} from "../simulation/workflow";
import { useMachineTest } from "../assembly/test-state";
import { useAssemblyUi, selectWorldEntity } from "../assembly/state";
import { boardKey } from "../../core/api";
import { createPortal } from "react-dom";
import { usePreferences } from "../../core/preferences";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  Vector3,
  WorldEnvironment,
  WorldObject,
  WorldPlacement,
  WorldScene,
} from "../../../../../packages/contracts";
import { usePresentedProject, useWorkbench } from "../../core/store";
import { labFrozen, useLaboratory } from "../simulation/state";
import { NumberField } from "../../ui/NumberField";
import type { SolidFootprint } from "./solid-sketch";
import { Board3D } from "../viewport/Board3D";
import type { BoardScene } from "../viewport/scene";
import { printable, solidLabels } from "./solids";
import { setObjectAngles, topNormal, orientation } from "./pose";
import { Box3, Matrix4, Vector3 as ThreeVector } from "three";
import { SolidTools } from "./SolidTools";
import { DrawingTools } from "../assembly/DrawingTools";

import "./world.css";

const maxOutdoorTemperature = 85;
const labels: Record<string, string> = {
  ...solidLabels,
  block: "Bloc opaque",
  person: "Personne mobile",
  tank: "Réservoir",
  soil: "Sol cultivé",
  roof: "Toiture",
};
const supported = new Set([
  "lcd_parallel",
  "lcd_i2c",
  "oled_i2c",
  "led_matrix",
  "seven_segment",
  "world_sensor",
  "ultrasonic",
  "laser",
  "pump",
  "valve",
  "linear_actuator",
  "servo",
  "stepper_driver",
  "solar_panel",
  "solar_charger",
  "hbridge",
]);
const cameras = new Map<string, ReturnType<BoardScene["captureCamera"]>>();
useWorkbench.subscribe((s, prev) => {
  if (s.documentEpoch !== prev.documentEpoch) cameras.clear();
});
export function WorldEditor() {
  const project = usePresentedProject(),
    busy = useWorkbench((s) => !!s.busy),
    epoch = useWorkbench((s) => s.documentEpoch),
    pending = useWorkbench((s) => s.pending),
    editing = useAssemblyUi((s) => s.section === "environment"),
    designing = useAssemblyUi((s) => s.section === "draw"),
    assembling = useWorkbench((s) => s.workspace === "assembly");
  const selected = useAssemblyUi((s) => s.worldId),
    tab = useAssemblyUi((s) => s.worldTab),
    setSelected = selectWorldEntity;
  const tools = assembling && (editing || !!selected);
  const frame = useLaboratory((s) =>
      s.sourceBoard === boardKey(project) ? s.frame : null,
    ),
    sample = useLaboratory((s) =>
      s.inspect === null ? s.frame?.sample : s.history[s.inspect],
    ),
    inspect = useLaboratory((s) => s.inspect),
    labPending = useLaboratory((s) => s.pending),
    objectMoves = useLaboratory((s) => s.objectMoves);
  const frozen = labFrozen(frame),
    historical = inspect !== null;
  const world = useMemo<WorldScene>(
    () =>
      project.world ?? {
        objects: [],
        placements: {},
        waterLinks: [],
        environment: {
          irradiance: 1000,
          rain: 0,
          temperature: Math.min(
            project.simulationSettings.ambient,
            maxOutdoorTemperature,
          ),
          evaporation: 0.1,
        },
      },
    [project.world, project.simulationSettings.ambient],
  );
  const live = useMemo(() => {
    const base =
      frozen || frame?.revision === project.revision
        ? (sample?.world ?? null)
        : null;
    if (!base) return null;
    return {
      ...base,
      objects: base.objects.map((state) => {
        const object = world.objects.find((o) => o.id === state.id);
        const position = historical
          ? undefined
          : frozen
            ? objectMoves[state.id]?.position
            : object?.position;
        return position
          ? {
              ...state,
              position,
              rotation:
                !frozen && !historical && object
                  ? object.rotation
                  : state.rotation,
            }
          : state;
      }),
    };
  }, [
    sample,
    frozen,
    historical,
    frame?.revision,
    project.revision,
    world,
    objectMoves,
  ]);
  const [kind, setKind] = useState("box"),
    [extruding, setExtruding] = useState(false),
    [drawing, setDrawing] = useState(false),
    [height, setHeight] = useState(15),
    [scene, setScene] = useState<BoardScene | null>(null);
  const mobileProperties = usePreferences((s) => s.inspectorOpen);
  const setMobileProperties = (open: boolean) =>
    usePreferences.getState().set({ inspectorOpen: open });
  const slot = document.getElementById("environment-inspector");
  const properties = useRef<HTMLElement>(null);
  useEffect(() => {
    if (mobileProperties && properties.current)
      properties.current.scrollTop = 0;
  }, [mobileProperties]);
  const save = (next: WorldScene) =>
    void useWorkbench.getState().command([{ type: "setWorld", world: next }]);
  const moveObject = (id: string, position: Vector3) => {
    const lab = useLaboratory.getState();
    if (
      lab.inspect !== null ||
      (labFrozen(lab.frame) && lab.sourceBoard !== boardKey(project))
    )
      return Promise.resolve(false);
    if (labFrozen(lab.frame)) return lab.moveObject(id, position);
    else {
      const source = world.objects.find((o) => o.id === id);
      const positions: Record<string, Vector3> = { [id]: position };
      if (source?.group)
        for (const o of world.objects) {
          if (o.id !== id && o.group === source.group)
            positions[o.id] = {
              x: o.position.x + position.x - source.position.x,
              y: o.position.y + position.y - source.position.y,
              z: o.position.z + position.z - source.position.z,
            };
        }
      return useWorkbench.getState().move({ space: "world", positions });
    }
  };
  useLayoutEffect(() => {
    if (!scene) return;
    scene.physical.callbacks = {
      inspect: (id, device) => {
        if (!assembling) return;
        useWorkbench.setState({ rightTab: "properties" });
        useWorkbench.getState().select(device ? id : null);
        setSelected(id, device);
      },
      clear: () => {
        if (selected) setSelected("");
      },
    };
    return () => {
      scene.physical.callbacks = null;
    };
  }, [scene, assembling, selected]);
  useLayoutEffect(() => {
    if (assembling) scene?.physical.setProject(project, world);
  }, [scene, project, world, assembling]);
  const cameraKey =
    epoch + "/" + (assembling ? "assembly" : "board/" + boardKey(project));
  useLayoutEffect(() => {
    if (!scene) return;
    const camera = cameras.get(cameraKey);
    if (camera) scene.restoreCamera(camera);
    else if (assembling) scene.frameEnvironment();
    else scene.view("iso");
    return () => {
      if (epoch === useWorkbench.getState().documentEpoch)
        cameras.set(cameraKey, scene.captureCamera());
    };
  }, [scene, cameraKey]);
  useLayoutEffect(() => {
    scene?.physical.update(live);
  }, [scene, live]);
  useLayoutEffect(() => {
    scene?.physical.highlight(tools ? selected : "");
  }, [scene, selected, tools, world]);
  const object = world.objects.find((o) => o.id === selected),
    objectState = live?.objects.find((o) => o.id === selected);
  const devices = useMemo(
    () =>
      project.components.flatMap((c) => {
        const d = project.definitions.find((d) => d.id === c.definitionId);
        return d && supported.has(d.kind) ? [{ c, d }] : [];
      }),
    [project],
  );
  const device = devices.find(({ c }) => c.id === selected),
    placement = world.placements[selected];
  const otherTrial = useLaboratory(
    (s) => labFrozen(s.frame) && s.sourceBoard !== boardKey(project),
  );
  const machineRunning = useMachineTest((s) => s.job !== null);
  const locked =
    frozen || otherTrial || machineRunning || pending || historical || busy;
  useLayoutEffect(() => {
    scene?.setPhysicalSelection({
      open: tools,
      id: tab === "water" ? "" : selected,
      device: tab === "devices",
      live: frozen,
      editable:
        !historical &&
        !busy &&
        !otherTrial &&
        !machineRunning &&
        !(frozen && tab === "devices"),
      drawing,
      extrude: extruding && !locked && tab === "objects",
    });
  }, [
    scene,
    tools,
    selected,
    tab,
    frozen,
    historical,
    busy,
    labPending,
    drawing,
    extruding,
    locked,
    live,
    world,
  ]);
  const updateObject = (patch: Partial<WorldObject>) => {
    if (object)
      save({
        ...world,
        objects: world.objects.map((o) =>
          o.id === selected ? { ...o, ...patch } : o,
        ),
      });
  };
  const updatePlacement = (patch: Partial<WorldPlacement>) => {
    if (placement)
      save({
        ...world,
        placements: {
          ...world.placements,
          [selected]: { ...placement, ...patch },
        },
      });
  };
  const addObject = (shape?: SolidFootprint) => {
    const id = crypto.randomUUID(),
      name = labels[kind] ?? "Objet";
    const size = printable(kind)
      ? { x: 0.03, y: 0.015, z: 0.02 }
      : kind === "person"
        ? { x: 0.4, y: 1.8, z: 0.4 }
        : kind === "roof"
          ? { x: 2, y: 0.08, z: 2 }
          : kind === "block"
            ? { x: 0.3, y: 0.8, z: 0.3 }
            : { x: 0.8, y: 0.6, z: 0.8 };
    const right = world.objects.reduce((edge, o) => {
      const half = new ThreeVector().copy(o.size).multiplyScalar(0.5);
      const bounds = new Box3(half.clone().negate(), half).applyMatrix4(
        new Matrix4().makeRotationFromEuler(orientation(o)),
      );
      return Math.max(edge, o.position.x + bounds.max.x);
    }, project.board.width / 2000);
    const o: WorldObject = {
      id,
      name,
      kind,
      group: null,
      position: {
        x: right + size.x / 2 + 0.005,
        y: size.y / 2,
        z: 0,
      },
      size,
      ...shape,
      rotation: 0,
      tiltX: 0,
      tiltZ: 0,
      capacity: kind === "tank" ? 40 : kind === "soil" ? 10 : 1,
      initial: kind === "tank" ? 0.5 : kind === "soil" ? 0.2 : 0,
    };
    save({ ...world, objects: [...world.objects, o] });
    setSelected(id);
  };
  useLayoutEffect(() => {
    scene?.sketch.configure(
      tools && drawing && printable(kind) && !locked ? kind : null,
      height,
      (shape) => {
        addObject(shape);
        setDrawing(false);
      },
    );
  }, [scene, tools, drawing, kind, height, locked, world, project]);
  useEffect(() => {
    if (!drawing && !extruding) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDrawing(false);
        setExtruding(false);
      }
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [drawing, extruding]);
  useEffect(() => {
    setDrawing(false);
    setExtruding(false);
  }, [epoch, tools, kind]);
  useEffect(() => setExtruding(false), [selected]);
  const environment = live?.environment ?? world.environment;
  const weather = (patch: Partial<WorldEnvironment>) => {
    const next = { ...environment, ...patch };
    if (frozen)
      void useLaboratory.getState().input({
        type: "environment",
        time: frame!.sample.time,
        environment: next,
      });
    else save({ ...world, environment: next });
  };
  return (
    <section
      className={`world-editor ${tools ? "tools-open" : "tools-closed"}${mobileProperties ? " world-properties-open" : ""}`}
      aria-label="Scène physique"
    >
      {assembling && designing && <DrawingTools scene={scene} />}
      <div className="world-content">
        <div className="world-stage">
          <Board3D
            onReady={setScene}
            endExtrusion={() => setExtruding(false)}
          />
          {drawing && (
            <p className="world-hint">
              Glissez entre deux coins · Grille 1 mm · Échap pour annuler
            </p>
          )}
        </div>
        {tools &&
          slot &&
          createPortal(
            <aside
              ref={properties}
              className="world-properties"
              aria-label="Propriétés de la scène"
            >
              {tools && (
                <div className="world-toolbar">
                  <div>
                    <select
                      aria-label="Type d’objet physique"
                      value={kind}
                      onChange={(e) => setKind(e.target.value)}
                      disabled={locked}
                    >
                      {Object.entries(labels).map(([id, label]) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <button
                      className="secondary"
                      onClick={() => addObject()}
                      disabled={locked}
                    >
                      Ajouter un objet
                    </button>
                    {printable(kind) && (
                      <button
                        className="secondary"
                        disabled={locked}
                        aria-pressed={drawing}
                        onClick={() => {
                          setExtruding(false);
                          setDrawing(!drawing);
                          if (window.innerWidth < 1100)
                            setMobileProperties(false);
                        }}
                      >
                        Tracer au sol
                      </button>
                    )}
                  </div>
                </div>
              )}
              <nav aria-label="Outils de la scène">
                {(
                  [
                    ["objects", "Objets"],
                    ["devices", "Composants"],
                    ["water", "Eau"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    aria-pressed={tab === id}
                    className={tab === id ? "active" : ""}
                    onClick={() => useAssemblyUi.setState({ worldTab: id })}
                  >
                    {label}
                  </button>
                ))}
              </nav>

              {tab === "objects" && (
                <>
                  {printable(kind) && (
                    <NumberField
                      label="Hauteur de tracé"
                      unit="mm"
                      value={height}
                      min={1}
                      max={100000}
                      disabled={locked}
                      onCommit={setHeight}
                    />
                  )}
                  <label className="world-field">
                    Objet sélectionné
                    <select
                      value={object ? selected : ""}
                      onChange={(e) => setSelected(e.target.value)}
                    >
                      <option value="">Sélectionner un objet</option>
                      {world.objects.map((o) => (
                        <option value={o.id} key={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {object ? (
                    <>
                      <button
                        className="secondary"
                        onClick={() => scene?.frameEnvironment(selected)}
                      >
                        Cadrer l’objet
                      </button>
                      <label className="world-field">
                        Nom
                        <input
                          disabled={locked}
                          key={`${object.id}:${object.name}`}
                          defaultValue={object.name}
                          maxLength={120}
                          onBlur={(e) => {
                            if (e.target.value !== object.name)
                              updateObject({ name: e.target.value });
                          }}
                        />
                      </label>
                      {printable(object.kind) && (
                        <SolidTools
                          object={object}
                          objects={world.objects}
                          locked={locked}
                          extruding={extruding}
                          toggleExtrusion={() => {
                            setExtruding(!extruding);
                            setDrawing(false);
                            if (window.innerWidth < 1100)
                              setMobileProperties(false);
                            scene?.frameEnvironment(selected);
                          }}
                          onGroup={(group) => updateObject({ group })}
                          onDuplicate={() => {
                            const copy = {
                              ...object,
                              id: crypto.randomUUID(),
                              name: (object.name + " (copie)").slice(0, 120),
                              position: {
                                ...object.position,
                                x: object.position.x + object.size.x + 0.002,
                              },
                            };
                            save({
                              ...world,
                              objects: [...world.objects, copy],
                            });
                            setSelected(copy.id);
                          }}
                        />
                      )}
                      <div className="world-numbers">
                        {(["x", "y", "z"] as const).map((axis) => (
                          <NumberField
                            key={axis}
                            label={`Position ${axis.toUpperCase()}`}
                            value={
                              (objectState?.position ?? object.position)[axis] *
                              (printable(object.kind) ? 1000 : 1)
                            }
                            unit={printable(object.kind) ? "mm" : "m"}
                            min={printable(object.kind) ? -1e6 : -1000}
                            max={printable(object.kind) ? 1e6 : 1000}
                            disabled={pending || labPending || historical}
                            onCommit={(v) =>
                              moveObject(selected, {
                                ...(objectState?.position ?? object.position),
                                [axis]: v / (printable(object.kind) ? 1000 : 1),
                              })
                            }
                          />
                        ))}
                      </div>
                      <div className="world-numbers">
                        {(["x", "y", "z"] as const).map((axis) => (
                          <NumberField
                            key={axis}
                            label={`Dimension ${axis.toUpperCase()}`}
                            value={
                              object.size[axis] *
                              (printable(object.kind) ? 1000 : 1)
                            }
                            unit={printable(object.kind) ? "mm" : "m"}
                            min={printable(object.kind) ? 1 : 0.001}
                            max={printable(object.kind) ? 100000 : 100}
                            disabled={locked}
                            onCommit={(v) =>
                              updateObject({
                                size: {
                                  ...object.size,
                                  [axis]:
                                    v / (printable(object.kind) ? 1000 : 1),
                                },
                                ...(axis === "y" && printable(object.kind)
                                  ? {
                                      position: new ThreeVector()
                                        .copy(object.position)
                                        .addScaledVector(
                                          topNormal(object),
                                          (v / 1000 - object.size.y) / 2,
                                        ),
                                    }
                                  : {}),
                              })
                            }
                          />
                        ))}
                      </div>
                      <div className="world-numbers world-angles">
                        {(printable(object.kind) || object.kind === "block"
                          ? (["tiltX", "rotation", "tiltZ"] as const)
                          : (["rotation"] as const)
                        ).map((field) => (
                          <NumberField
                            key={field}
                            label={
                              field === "rotation"
                                ? "Cap (Y)"
                                : field === "tiltX"
                                  ? "Inclinaison X"
                                  : "Inclinaison Z"
                            }
                            value={object[field]}
                            unit="°"
                            min={-360}
                            max={360}
                            disabled={locked}
                            onCommit={(v) =>
                              void useWorkbench.getState().move(
                                setObjectAngles(world.objects, object, {
                                  [field]: v,
                                }),
                              )
                            }
                          />
                        ))}
                      </div>
                      {["tank", "soil", "roof"].includes(object.kind) && (
                        <>
                          <NumberField
                            label="Capacité utile"
                            value={object.capacity}
                            unit="L"
                            min={0.001}
                            max={1e7}
                            disabled={locked}
                            onCommit={(v) => updateObject({ capacity: v })}
                          />
                          <NumberField
                            label="Remplissage initial"
                            value={object.initial * 100}
                            unit="%"
                            min={0}
                            max={100}
                            disabled={locked}
                            onCommit={(v) => updateObject({ initial: v / 100 })}
                          />
                          <p className="world-measure">
                            Volume :{" "}
                            {(
                              objectState?.amount ??
                              object.capacity * object.initial
                            ).toFixed(3)}{" "}
                            L · Débordement :{" "}
                            {(objectState?.overflow ?? 0).toFixed(3)} L
                          </p>
                        </>
                      )}
                      <button
                        className="secondary"
                        disabled={locked}
                        onClick={() => {
                          const placements = Object.fromEntries(
                            Object.entries(world.placements).map(([id, a]) => [
                              id,
                              {
                                ...a,
                                target: a.target === selected ? null : a.target,
                                drives: a.drives === selected ? null : a.drives,
                              },
                            ]),
                          );
                          save({
                            ...world,
                            objects: world.objects.filter(
                              (o) => o.id !== selected,
                            ),
                            placements,
                            waterLinks: world.waterLinks.filter(
                              (l) => l.from !== selected && l.to !== selected,
                            ),
                          });
                          setSelected("");
                        }}
                      >
                        Supprimer l’objet
                      </button>
                    </>
                  ) : (
                    <p className="world-note">
                      Sélectionnez un objet dans la scène ou dans cette liste.
                      Le déplacement reste possible pendant l’essai et
                      s’enregistre dans sa recette.
                    </p>
                  )}
                </>
              )}
              {tab === "devices" && (
                <>
                  <label className="world-field">
                    Composant du circuit
                    <select
                      value={device ? selected : ""}
                      onChange={(e) => {
                        setSelected(e.target.value, true);
                        useWorkbench.getState().select(e.target.value || null);
                      }}
                    >
                      <option value="">Sélectionner un composant</option>
                      {devices.map(({ c, d }) => (
                        <option key={c.id} value={c.id}>
                          {c.reference} · {d.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {device && !placement && (
                    <button
                      className="secondary"
                      disabled={locked}
                      onClick={() =>
                        save({
                          ...world,
                          placements: {
                            ...world.placements,
                            [selected]: {
                              position: { x: 0, y: 0.5, z: 0 },
                              yaw: 0,
                              pitch: 0,
                              target: null,
                              drives: null,
                            },
                          },
                        })
                      }
                    >
                      Placer dans la scène
                    </button>
                  )}
                  {device && placement && (
                    <>
                      <div className="world-numbers">
                        {(["x", "y", "z"] as const).map((axis) => (
                          <NumberField
                            key={axis}
                            label={`Position ${axis.toUpperCase()}`}
                            value={placement.position[axis]}
                            unit="m"
                            min={-1000}
                            max={1000}
                            disabled={locked}
                            onCommit={(v) =>
                              updatePlacement({
                                position: { ...placement.position, [axis]: v },
                              })
                            }
                          />
                        ))}
                      </div>
                      <NumberField
                        label="Direction horizontale"
                        value={placement.yaw}
                        min={-360}
                        max={360}
                        unit="°"
                        disabled={locked}
                        onCommit={(yaw) => updatePlacement({ yaw })}
                      />
                      <NumberField
                        label="Inclinaison"
                        value={placement.pitch}
                        min={-90}
                        max={90}
                        unit="°"
                        disabled={locked}
                        onCommit={(pitch) => updatePlacement({ pitch })}
                      />
                      <label className="world-field">
                        Objet / émetteur / conduite observé
                        <select
                          value={placement.target ?? ""}
                          disabled={locked}
                          onChange={(e) =>
                            updatePlacement({ target: e.target.value || null })
                          }
                        >
                          <option value="">Sans liaison</option>
                          {world.objects.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.name}
                            </option>
                          ))}
                          {devices
                            .filter(({ d }) => d.kind === "laser")
                            .map(({ c }) => (
                              <option key={c.id} value={c.id}>
                                {c.reference} · laser
                              </option>
                            ))}
                          {world.waterLinks.map((l) => (
                            <option value={l.id} key={l.id}>
                              Conduite {l.id}
                            </option>
                          ))}
                        </select>
                      </label>
                      {["linear_actuator", "servo", "stepper_driver"].includes(
                        device.d.kind,
                      ) && (
                        <label className="world-field">
                          Objet entraîné
                          <select
                            value={placement.drives ?? ""}
                            disabled={locked}
                            onChange={(e) =>
                              updatePlacement({
                                drives: e.target.value || null,
                              })
                            }
                          >
                            <option value="">Sans liaison mécanique</option>
                            {world.objects.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      {live?.devices[selected] && (
                        <dl className="world-readings">
                          {Object.entries(live.devices[selected].metrics)
                            .filter(([key]) =>
                              [
                                "signal",
                                "position",
                                "distance",
                                "flow",
                                "speed",
                              ].includes(key),
                            )
                            .map(([key, v]) => (
                              <div key={key}>
                                <dt>
                                  {
                                    {
                                      signal: "Sortie normalisée",
                                      position: "Position (m / °)",
                                      distance: "Distance (m)",
                                      flow: "Débit (L/min)",
                                      speed: "Vitesse (m/s / °/s)",
                                    }[key]
                                  }
                                </dt>
                                <dd>{v.toFixed(3)}</dd>
                              </div>
                            ))}
                        </dl>
                      )}
                      <button
                        className="secondary"
                        disabled={locked}
                        onClick={() => {
                          const placements = { ...world.placements };
                          delete placements[selected];
                          save({ ...world, placements });
                        }}
                      >
                        Retirer de la scène
                      </button>
                    </>
                  )}
                  {!devices.length && (
                    <p className="world-note">
                      Ajoutez un écran, un capteur, un actionneur ou un panneau
                      solaire à votre circuit depuis la bibliothèque.
                    </p>
                  )}
                </>
              )}
              {tab === "water" && (
                <WaterLinks
                  world={world}
                  disabled={locked}
                  devices={devices.map(({ c, d }) => ({
                    id: c.id,
                    name: `${c.reference} · ${d.name}`,
                    kind: d.kind,
                  }))}
                  save={save}
                />
              )}
              <button
                className="secondary-button"
                disabled={
                  !!busy || pending || labPending || frozen || machineRunning
                }
                onClick={async () => {
                  await chooseSimulation("laboratory", boardKey(project));
                  if (useSimulationChoice.getState().mode === "laboratory")
                    await toggleSimulation();
                }}
              >
                Simuler cet environnement
              </button>
              <details className="world-weather" open>
                <summary>Météo de la simulation</summary>
                <NumberField
                  label="Ensoleillement"
                  value={environment.irradiance}
                  unit="W/m²"
                  min={0}
                  max={1500}
                  disabled={historical || pending || labPending}
                  onCommit={(irradiance) => weather({ irradiance })}
                />
                <NumberField
                  label="Pluie"
                  value={environment.rain}
                  unit="mm/h"
                  min={0}
                  max={500}
                  disabled={historical || pending || labPending}
                  onCommit={(rain) => weather({ rain })}
                />
                <NumberField
                  label="Température extérieure"
                  value={environment.temperature}
                  unit="°C"
                  min={-40}
                  max={maxOutdoorTemperature}
                  disabled={historical || pending || labPending}
                  onCommit={(temperature) => weather({ temperature })}
                />
                <NumberField
                  label="Évaporation"
                  value={environment.evaporation}
                  unit="mm/h"
                  min={0}
                  max={20}
                  disabled={historical || pending || labPending}
                  onCommit={(evaporation) => weather({ evaporation })}
                />
              </details>
              {frozen && (
                <p className="world-note">
                  Structure figée pendant l’essai. Déplacez les objets et
                  modifiez la météo pour stimuler le circuit.
                </p>
              )}
            </aside>,
            slot,
          )}
      </div>
    </section>
  );
}
function WaterLinks({
  world,
  disabled,
  devices,
  save,
}: {
  world: WorldScene;
  disabled: boolean;
  devices: { id: string; name: string; kind: string }[];
  save: (w: WorldScene) => void;
}) {
  const water = world.objects.filter((o) =>
      ["tank", "soil", "roof"].includes(o.kind),
    ),
    actuators = devices.filter((d) => ["pump", "valve"].includes(d.kind));
  const [from, setFrom] = useState(""),
    [to, setTo] = useState(""),
    [actuator, setActuator] = useState(""),
    [gate, setGate] = useState("");
  return (
    <div className="world-water">
      <p className="world-note">
        Reliez la sortie d’une pompe ou d’une vanne à deux volumes. Le débit est
        limité par l’eau disponible et la capacité d’arrivée.
      </p>
      {world.waterLinks.map((l) => (
        <div className="world-water-link" key={l.id}>
          <span>
            {world.objects.find((o) => o.id === l.from)?.name} →{" "}
            {world.objects.find((o) => o.id === l.to)?.name}
            <small>
              {devices.find((d) => d.id === l.actuator)?.name}
              {l.gate ? ` · vanne ${l.gate}` : ""}
            </small>
          </span>
          <button
            disabled={disabled}
            aria-label={`Supprimer la conduite ${l.id}`}
            onClick={() =>
              save({
                ...world,
                waterLinks: world.waterLinks.filter((x) => x.id !== l.id),
                placements: Object.fromEntries(
                  Object.entries(world.placements).map(([id, a]) => [
                    id,
                    { ...a, target: a.target === l.id ? null : a.target },
                  ]),
                ),
              })
            }
          >
            Retirer
          </button>
        </div>
      ))}
      <label className="world-field">
        Départ
        <select
          value={from}
          disabled={disabled}
          onChange={(e) => setFrom(e.target.value)}
        >
          <option value="">Choisir un volume</option>
          {water.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
      <label className="world-field">
        Arrivée
        <select
          value={to}
          disabled={disabled}
          onChange={(e) => setTo(e.target.value)}
        >
          <option value="">Choisir un volume</option>
          {water
            .filter((o) => o.id !== from)
            .map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
        </select>
      </label>
      <label className="world-field">
        Pompe / vanne
        <select
          value={actuator}
          disabled={disabled}
          onChange={(e) => setActuator(e.target.value)}
        >
          <option value="">Choisir un actionneur</option>
          {actuators
            .filter((d) => !world.waterLinks.some((l) => l.actuator === d.id))
            .map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
        </select>
      </label>
      <label className="world-field">
        Vanne en série
        <select
          value={gate}
          disabled={disabled}
          onChange={(e) => setGate(e.target.value)}
        >
          <option value="">Aucune</option>
          {devices
            .filter((d) => d.kind === "valve" && d.id !== actuator)
            .map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
        </select>
      </label>
      <button
        className="secondary"
        disabled={disabled || !from || !to || from === to || !actuator}
        onClick={() => {
          save({
            ...world,
            waterLinks: [
              ...world.waterLinks,
              {
                id: crypto.randomUUID(),
                from,
                to,
                actuator,
                gate: gate || null,
              },
            ],
          });
          setActuator("");
        }}
      >
        Relier les volumes
      </button>
    </div>
  );
}
