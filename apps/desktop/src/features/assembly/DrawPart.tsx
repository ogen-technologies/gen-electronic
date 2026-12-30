import { StructuralStudy } from "./StructuralStudy";
import { PlantEditor } from "./PlantEditor";
import { call } from "../../core/api";
import { change } from "./commands";
import { useState } from "react";
import type {
  AssemblyPart,
  MachineAssembly,
  Point,
  ProjectSnapshot,
  SketchFeature,
} from "../../../../../packages/contracts";
import { design, rectangle } from "./model";
import { saveGeometry, usePartDrawing } from "./part-design";
import { PartDimensions } from "./PartDimensions";
import { useAssemblyUi } from "./state";
import { binaryStl, meshPart } from "./mesh";
import { NumberField } from "../../ui/NumberField";
import { download } from "../../core/download";
import { useWorkbench } from "../../core/store";
import { terminalChoices } from "./WireEditor";
export function DrawPart({ p, a }: { p: ProjectSnapshot; a: MachineAssembly }) {
  const selected = useAssemblyUi((s) => s.selected),
    part = a.parts.find((v) => v.id === selected);
  const [shape, setShape] = useState("rectangle"),
    [width, setWidth] = useState(140),
    [height, setHeight] = useState(100),
    [depth, setDepth] = useState(5),
    [base, setBase] = useState(0),
    [x, setX] = useState(0),
    [y, setY] = useState(0),
    [points, setPoints] = useState<Point[]>([]),
    [exporting, setExporting] = useState(false);
  const working = usePartDrawing((state) => state.working) || exporting;
  const commit = (
    features: SketchFeature[],
    newPart = false,
    source?: { name: string; data: string },
  ) => saveGeometry({ part: newPart ? undefined : part, features, source });
  const feature = (operation: string): SketchFeature => {
    const f = rectangle(width, height, depth);
    return {
      ...f,
      operation,
      base,
      center: { x, y },
      radius: shape === "circle" ? width / 2 : 0,
      profile:
        shape === "circle"
          ? []
          : shape === "polygon"
            ? points
            : f.profile.map((p) => ({ x: p.x + x, y: p.y + y })),
    };
  };
  const patch = (fn: (v: AssemblyPart) => void) =>
    change((data) => {
      if (part) fn(data.parts.find((v) => v.id === part.id)!);
    });
  const terminals = terminalChoices(p, a);
  return (
    <>
      <label>
        Pièce
        <select
          value={part?.id ?? ""}
          onChange={(e) =>
            useAssemblyUi.setState({ selected: e.target.value || null })
          }
        >
          <option value="">Nouvelle pièce</option>
          {a.parts.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </label>
      {part && <PartDimensions part={part} disabled={working} />}
      <details open={!part}>
        <summary>Esquisse cotée</summary>
        <label>
          Profil
          <select value={shape} onChange={(e) => setShape(e.target.value)}>
            <option value="rectangle">Rectangle</option>
            <option value="circle">Cercle</option>
            <option value="polygon">Contour libre</option>
          </select>
        </label>
        {shape === "polygon" ? (
          <>
            <svg
              className="sketch-plane"
              viewBox="-100 -75 200 150"
              role="img"
              aria-label="Esquisse XY, 200 par 150 millimètres"
              onClick={(e) => {
                const svg = e.currentTarget,
                  m = svg.getScreenCTM();
                if (m) {
                  const point = new DOMPoint(
                    e.clientX,
                    e.clientY,
                  ).matrixTransform(m.inverse());
                  setPoints([
                    ...points,
                    { x: Math.round(point.x), y: -Math.round(point.y) },
                  ]);
                }
              }}
            >
              <path
                d="M-100 0H100 M0 -75V75"
                stroke="currentColor"
                opacity=".3"
              />
              <polygon
                points={points.map((p) => p.x + "," + -p.y).join(" ")}
                fill="#528caf44"
                stroke="#74bdfa"
              />
            </svg>
            <button onClick={() => setPoints([...points, { x, y }])}>
              Ajouter le point X/Y
            </button>
            <button onClick={() => setPoints(points.slice(0, -1))}>
              Retirer le dernier point
            </button>
          </>
        ) : (
          <NumberField
            label={shape === "circle" ? "Diamètre" : "Largeur"}
            unit="mm"
            value={width}
            min={0.1}
            onCommit={setWidth}
          />
        )}
        {shape === "rectangle" && (
          <NumberField
            label="Longueur"
            unit="mm"
            value={height}
            min={0.1}
            onCommit={setHeight}
          />
        )}
        <NumberField label="X" unit="mm" value={x} onCommit={setX} />
        <NumberField label="Y" unit="mm" value={y} onCommit={setY} />
        <NumberField label="Plan Z" unit="mm" value={base} onCommit={setBase} />
        <NumberField
          label="Profondeur"
          unit="mm"
          min={0.01}
          value={depth}
          onCommit={setDepth}
        />
        <button
          disabled={working}
          onClick={() =>
            void commit([...(part?.features ?? []), feature("add")])
          }
        >
          {part ? "Unir l’extrusion" : "Extruder la pièce"}
        </button>
        {part && (
          <button
            disabled={working}
            onClick={() =>
              void saveGeometry({
                part,
                features: [...part.features, feature("cut")],
                throughCut: true,
              })
            }
          >
            Soustraire l’extrusion
          </button>
        )}
      </details>
      <label>
        Importer un solide STEP
        <input
          type="file"
          accept=".step,.stp"
          disabled={working}
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (!file) return;
            try {
              if (file.size > 2_000_000)
                throw Error("Pièce STEP limitée à 2 Mo.");
              await commit([], true, {
                name: file.name.replace(/\.(stp|step)$/i, "").slice(0, 160),
                data: await file.text(),
              });
            } catch (error) {
              useWorkbench.setState({ error: String(error) });
            }
          }}
        />
      </label>
      {part && (
        <>
          <label>
            Perçages centrés sur le modèle
            <select
              value=""
              onChange={(e) => {
                const d = design(p, a, e.target.value);
                const z = Math.min(0, ...part.features.map((f) => f.base)) - 1,
                  top =
                    Math.max(
                      depth,
                      ...part.features.map((f) => f.base + f.depth),
                    ) + 1;
                const holes = [-1, 1].flatMap((s) =>
                  [-1, 1].map((t) => ({
                    ...feature("cut"),
                    base: z,
                    depth: top - z,
                    radius: 1.6,
                    profile: [],
                    center: {
                      x: x + s * (d.board.width / 2 - 4),
                      y: y + t * (d.board.height / 2 - 4),
                    },
                  })),
                );
                void commit([...part.features, ...holes]);
              }}
            >
              <option value="">Choisir la carte</option>
              {[a.active, ...a.designs.map((d) => d.id)].map((id) => (
                <option key={id} value={id}>
                  {design(p, a, id).name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Liaison mécanique
            <select
              value={part.joint?.kind ?? "fixed"}
              onChange={(e) => {
                const kind = e.target.value;
                void patch((v) => {
                  v.joint =
                    kind === "fixed"
                      ? null
                      : {
                          kind,
                          axis:
                            kind === "pivot"
                              ? { x: 0, y: 0, z: 1 }
                              : { x: 1, y: 0, z: 0 },
                          travel: kind === "pivot" ? 90 : 50,
                          inertia: 0.05,
                          friction: 0.01,
                          drive: null,
                          sensor: null,
                        };
                });
              }}
            >
              <option value="fixed">Fixation rigide</option>
              <option value="slider">Glissière</option>
              <option value="pivot">Pivot</option>
            </select>
          </label>
          {part.joint && (
            <>
              <NumberField
                label="Course"
                unit={part.joint.kind === "pivot" ? "°" : "mm"}
                value={part.joint.travel}
                min={0.001}
                onCommit={(travel) =>
                  void patch((v) => {
                    v.joint!.travel = travel;
                  })
                }
              />
              {part.joint.kind === "slider" && (
                <NumberField
                  label="Rayon primitif du pignon"
                  unit="mm"
                  min={0.01}
                  max={10000}
                  value={part.joint.pinionRadiusMm ?? 5}
                  onCommit={(radius) =>
                    void patch((v) => {
                      v.joint!.pinionRadiusMm = radius;
                    })
                  }
                />
              )}
              {(["inertia", "friction"] as const).map((k) => (
                <NumberField
                  key={k}
                  label={
                    k === "friction"
                      ? "Frottement visqueux"
                      : part.joint!.kind === "pivot"
                        ? "Inertie (kg·m²)"
                        : "Masse (kg)"
                  }
                  value={part.joint![k]}
                  min={k === "friction" ? 0 : 0.000001}
                  onCommit={(n) =>
                    void patch((v) => {
                      v.joint![k] = n;
                    })
                  }
                />
              ))}
              {(["drive", "sensor"] as const).map((k) => (
                <label key={k}>
                  {k === "drive" ? "Borne moteur" : "Entrée de fin de course"}
                  <select
                    value={JSON.stringify(part.joint![k])}
                    onChange={(e) => {
                      const t = JSON.parse(e.target.value);
                      void patch((v) => {
                        v.joint![k] = t;
                      });
                    }}
                  >
                    <option value="null">Choisir</option>
                    {terminals
                      .filter((v) =>
                        k === "drive"
                          ? v.kind === "motor" && v.t.pinId === "1"
                          : v.kind === "mcu" &&
                            /^(IO\d+|VP|VN)$/.test(v.pinName),
                      )
                      .map((v) => (
                        <option
                          key={JSON.stringify(v.t)}
                          value={JSON.stringify(v.t)}
                        >
                          {v.label}
                        </option>
                      ))}
                  </select>
                </label>
              ))}
            </>
          )}
          <button
            onClick={async () => {
              try {
                download(
                  part.name.replace(/[^\p{L}\d_-]/gu, "_") + ".stl",
                  binaryStl(await meshPart(part.features, part.stepSource)),
                  "application/octet-stream",
                );
              } catch (e) {
                useWorkbench.setState({ error: String(e) });
              }
            }}
          >
            Exporter la pièce STL
          </button>
          <button
            disabled={working}
            onClick={async () => {
              setExporting(true);
              try {
                const text = await call<string>("stepPart", {
                  features: part.features,
                  stepSource: part.stepSource,
                });
                download(part.id + ".step", text, "application/step");
              } catch (error) {
                useWorkbench.setState({ error: String(error) });
              } finally {
                setExporting(false);
              }
            }}
          >
            Exporter la pièce STEP
          </button>
          <StructuralStudy key={part.id + "-" + p.revision} part={part} />
          <PlantEditor key={part.id} p={p} part={part} />
        </>
      )}
    </>
  );
}
