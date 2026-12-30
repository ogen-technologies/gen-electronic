import { useEffect, useMemo, useRef, useState } from "react";
import type { AssemblyPart } from "../../../../../packages/contracts";
import { call, request } from "../../core/api";
import { NumberField } from "../../ui/NumberField";
import { machineSample, useMachineTest } from "./test-state";
type Vec = [number, number, number];
type Result = {
  faces: { id: number; area: number; center: Vec }[];
  vertices: Vec[];
  triangles: [number, number, number, number][];
  elements: number;
  nodes: number;
  displacement: Vec[];
  vonMises: number[];
  reaction: Vec | null;
  reactionMomentNm: Vec | null;
  loadedMean: Vec | null;
};
const vector = (v: Vec) => v.map((n) => Number(n.toPrecision(4))).join(" · ");
function Plot({
  result,
  gain,
  angle,
  fixed,
  loaded,
  choose,
}: {
  result: Result;
  gain: number;
  angle: number;
  fixed: number;
  loaded: number;
  choose: (face: number) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const paths = useRef<{ face: number; path: Path2D }[]>([]);
  useEffect(() => {
    const canvas = ref.current,
      ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const w = 620,
      h = 360;
    canvas.width = w;
    canvas.height = h;
    ctx.clearRect(0, 0, w, h);
    const a = (angle * Math.PI) / 180,
      c = Math.cos(a),
      s = Math.sin(a);
    const points = result.vertices.map((v, i) => {
      const d = result.displacement[i],
        x = v[0] + gain * (d?.[0] ?? 0),
        y = v[1] + gain * (d?.[1] ?? 0),
        z = v[2] + gain * (d?.[2] ?? 0);
      return [
        x * c - y * s,
        (x * s + y * c) * 0.5 - z * 0.866,
        (x * s + y * c) * 0.866 + z * 0.5,
      ] as Vec;
    });
    const bounds = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of points) {
      bounds[0] = Math.min(bounds[0]!, x);
      bounds[1] = Math.min(bounds[1]!, y);
      bounds[2] = Math.max(bounds[2]!, x);
      bounds[3] = Math.max(bounds[3]!, y);
    }
    const scale = Math.min(
      (w - 36) / Math.max(1e-8, bounds[2]! - bounds[0]!),
      (h - 32) / Math.max(1e-8, bounds[3]! - bounds[1]!),
    );
    const max = result.vonMises.reduce((m, v) => Math.max(m, v), 0);
    const tris = result.triangles
      .map(([face, i, j, k]) => ({
        face,
        ids: [i, j, k],
        depth: points[i]![2] + points[j]![2] + points[k]![2],
      }))
      .sort((a, b) => a.depth - b.depth);
    paths.current = tris.map(({ face, ids }) => {
      const path = new Path2D();
      ids.forEach((n, j) => {
        const p = points[n]!,
          x = (p[0] - (bounds[0]! + bounds[2]!) / 2) * scale + w / 2,
          y = (p[1] - (bounds[1]! + bounds[3]!) / 2) * scale + h / 2;
        if (j === 0) path.moveTo(x, y);
        else path.lineTo(x, y);
      });
      path.closePath();
      const stress = ids.reduce((a, n) => a + (result.vonMises[n] ?? 0), 0) / 3;
      ctx.fillStyle = result.reaction
        ? `hsl(${223 - (213 * stress) / (max || 1)} 76% 56%)`
        : face === fixed
          ? "#4da7d9"
          : face === loaded
            ? "#e49b51"
            : "#80919b";
      ctx.fill(path);
      ctx.lineWidth = 0.6;
      ctx.strokeStyle = result.reaction ? ctx.fillStyle : "#344653";
      ctx.stroke(path);
      return { face, path };
    });
  }, [angle, result, gain, fixed, loaded]);
  return (
    <canvas
      ref={ref}
      style={{ width: "100%", height: "auto" }}
      aria-label="Maillage du solide et faces sélectionnées"
      onClick={(e) => {
        const c = e.currentTarget,
          r = c.getBoundingClientRect(),
          ctx = c.getContext("2d");
        const hit = [...paths.current]
          .reverse()
          .find((t) =>
            ctx?.isPointInPath(
              t.path,
              ((e.clientX - r.left) * c.width) / r.width,
              ((e.clientY - r.top) * c.height) / r.height,
            ),
          );
        if (hit) choose(hit.face);
      }}
    />
  );
}
export function StructuralStudy({ part }: { part: AssemblyPart }) {
  const [size, setSize] = useState(4),
    [young, setYoung] = useState(69000),
    [poisson, setPoisson] = useState(0.33),
    [force, setForce] = useState<Vec>([0, 0, -1]),
    [moment, setMoment] = useState<Vec>([0, 0, 0]),
    [fixed, setFixed] = useState(0),
    [loaded, setLoaded] = useState(0),
    [pick, setPick] = useState("fixed"),
    [angle, setAngle] = useState(26),
    [gain, setGain] = useState(1);
  const [result, setResult] = useState<Result | null>(null),
    [mesh, setMesh] = useState<Result | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [source, setSource] = useState("");
  const [material, setMaterial] = useState("al");
  const job = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (job.current !== null) {
        void call("cancel", { jobId: job.current }).catch(() => {});
        job.current = null;
      }
    },
    [],
  );
  const sample = useMachineTest(machineSample);
  const measured = useMemo(
    () =>
      ["Fx", "Fy", "Fz", "Mx", "My", "Mz"].map(
        (key, i) =>
          sample?.signals[part.id + "/" + key + (i < 3 ? " (N)" : " (N·m)")] ??
          0,
      ),
    [sample, part.id],
  );
  const canLoad = measured.some((v) => v !== 0);
  const display = result ?? mesh;
  const invalidate = () => {
    setResult(null);
    setError("");
  };
  async function run(solve: boolean) {
    setBusy(true);
    setError("");
    const r = request<Result>("structuralStudy", {
      features: part.features,
      stepSource: part.stepSource,
      sizeMm: size,
      load: solve
        ? {
            fixed: [fixed],
            loaded: [loaded],
            force,
            momentNm: moment,
            youngMpa: young,
            poisson,
          }
        : null,
    });
    job.current = r.id;
    try {
      const data = await r.promise;
      if (job.current !== r.id) return;
      if (solve) setResult(data);
      else {
        setMesh(data);
        setResult(null);
        setFixed(0);
        setLoaded(0);
      }
    } catch (e) {
      if (job.current === r.id)
        setError(String(e instanceof Error ? e.message : e));
    } finally {
      if (job.current === r.id) {
        job.current = null;
        setBusy(false);
      }
    }
  }
  const max = result?.displacement.reduce(
    (m, v) => Math.max(m, Math.hypot(...v)),
    0,
  );
  return (
    <details className="structural-study">
      <summary>Déformation statique</summary>
      <fieldset disabled={busy}>
        <NumberField
          label="Taille de maille"
          unit="mm"
          min={0.25}
          max={250}
          value={size}
          onCommit={(n) => {
            setSize(n);
            setMesh(null);
            invalidate();
          }}
        />
        <button type="button" onClick={() => void run(false)}>
          Mailler le solide
        </button>
        {display && (
          <>
            <p>
              {display.elements.toLocaleString("fr-FR")} tétraèdres quadratiques
              · {display.nodes.toLocaleString("fr-FR")} nœuds
            </p>
            <Plot
              result={display}
              angle={angle}
              gain={gain}
              fixed={fixed}
              loaded={loaded}
              choose={(id) => {
                (pick === "fixed" ? setFixed : setLoaded)(id);
                invalidate();
              }}
            />
            <label>
              Orientation{" "}
              <input
                type="range"
                value={angle}
                min="-180"
                max="180"
                onChange={(e) => setAngle(Number(e.target.value))}
              />
            </label>
            <label>
              Au clic sur une face{" "}
              <select value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="fixed">Encastrement</option>
                <option value="loaded">Charge répartie</option>
              </select>
            </label>
            {(["fixed", "loaded"] as const).map((k) => (
              <label key={k}>
                {k === "fixed" ? "Face encastrée" : "Face chargée"}
                <select
                  value={k === "fixed" ? fixed : loaded}
                  onChange={(e) => {
                    (k === "fixed" ? setFixed : setLoaded)(
                      Number(e.target.value),
                    );
                    invalidate();
                  }}
                >
                  <option value={0}>Choisir une face</option>
                  {mesh?.faces.map((f) => (
                    <option key={f.id} value={f.id}>
                      Face {f.id} · {f.area.toFixed(1)} mm² · (
                      {vector(f.center)}) mm
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <label>
              Matériau{" "}
              <select
                value={material}
                onChange={(e) => {
                  setMaterial(e.target.value);
                  if (e.target.value !== "custom") {
                    setYoung(e.target.value === "al" ? 69000 : 210000);
                    setPoisson(e.target.value === "al" ? 0.33 : 0.3);
                    invalidate();
                  }
                }}
              >
                <option value="al">Aluminium générique</option>
                <option value="steel">Acier générique</option>
                <option value="custom">Paramètres libres</option>
              </select>
            </label>
            <NumberField
              label="Module de Young"
              unit="MPa"
              value={young}
              min={1}
              max={1e7}
              onCommit={(n) => {
                setMaterial("custom");
                setYoung(n);
                invalidate();
              }}
            />
            <NumberField
              label="Coefficient de Poisson"
              value={poisson}
              min={-0.9}
              max={0.495}
              onCommit={(n) => {
                setMaterial("custom");
                setPoisson(n);
                invalidate();
              }}
            />
            {(["X", "Y", "Z"] as const).map((k, i) => (
              <NumberField
                key={k}
                label={"Force locale " + k}
                unit="N"
                min={-1e8}
                max={1e8}
                value={force[i]!}
                onCommit={(n) => {
                  const next: Vec = [...force];
                  next[i] = n;
                  setForce(next);
                  setSource("");
                  invalidate();
                }}
              />
            ))}
            <details>
              <summary>Moment local</summary>
              {["X", "Y", "Z"].map((k, i) => (
                <NumberField
                  key={k}
                  label={"Moment " + k}
                  unit="N·m"
                  min={-1e6}
                  max={1e6}
                  value={moment[i]!}
                  onCommit={(n) => {
                    const next: Vec = [...moment];
                    next[i] = n;
                    setMoment(next);
                    setSource("");
                    invalidate();
                  }}
                />
              ))}
            </details>
            {canLoad && (
              <button
                onClick={() => {
                  setForce(measured.slice(0, 3) as Vec);
                  setMoment(measured.slice(3) as Vec);
                  setSource(
                    "Effort du montage à " + sample!.time.toFixed(3) + " s",
                  );
                  invalidate();
                }}
              >
                Reprendre l’effort à {sample?.time.toFixed(3)} s
              </button>
            )}
            {source && <small>{source}</small>}
            <button
              disabled={
                !fixed ||
                !loaded ||
                fixed === loaded ||
                (!force.some(Boolean) && !moment.some(Boolean))
              }
              onClick={() => void run(true)}
            >
              Calculer la déformation
            </button>
          </>
        )}
      </fieldset>
      {busy && (
        <button
          onClick={() =>
            void call("cancel", { jobId: job.current }).catch((e) =>
              setError(String(e)),
            )
          }
        >
          Annuler le calcul
        </button>
      )}
      {error && <p role="alert">{error}</p>}
      {result && (
        <>
          <p>
            Déplacement maximal <strong>{max?.toPrecision(4)} mm</strong>
            <br />
            Von Mises maximale{" "}
            <strong>
              {result.vonMises
                .reduce((m, v) => Math.max(m, v), 0)
                .toPrecision(4)}{" "}
              MPa
            </strong>
            <br />
            Réaction de l’encastrement ({vector(result.reaction!)}) N
            <br />
            Moment de réaction au centre de la charge (
            {vector(result.reactionMomentNm!)}) N·m
          </p>
          <NumberField
            label="Amplification visuelle"
            value={gain}
            min={0}
            max={1e6}
            onCommit={setGain}
          />
          <small>
            Bleu à 0 MPa, rouge à la contrainte maximale. Élasticité linéaire
            isotrope, petites déformations.
          </small>
        </>
      )}
    </details>
  );
}
