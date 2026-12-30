import {
  WireDraft,
  manualVia,
  oppositeFace,
  routeSpans,
  type DraftCursor,
  type CopperFace,
  type Waypoint,
} from "./WireDraft";
import { useCopperInspection } from "./CopperInspection";
import { useNavigation2D } from "./navigation2d";
import { boardKey } from "../../core/api";
import { projectNet, type DrawingEdge } from "./wiring";
import { AntennaArea, bodyBounds, padGeometry, PcbLand } from "./pcb-geometry";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  PinRef,
  Point,
  ProjectSnapshot,
  ProjectCommand,
  SymbolDefinition,
} from "../../../../../packages/contracts";
import { usePresentedProject, useWorkbench } from "../../core/store";
import { labFrozen, useLaboratory } from "../simulation/state";
import { SymbolGraphicView } from "./SymbolGraphicView";
import { Icon } from "../../ui/Icon";

function indexProject(p: ProjectSnapshot) {
  return {
    components: new Map(p.components.map((c) => [c.id, c])),
    definitions: new Map(p.definitions.map((d) => [d.id, d])),
    nets: new Map(p.nets.map((n) => [n.id, n])),
  };
}

export function pinPosition(
  p: ProjectSnapshot,
  pin: PinRef,
  schematic = false,
  symbols: Record<string, SymbolDefinition> = {},
  index?: ReturnType<typeof indexProject>,
): Point | null {
  const c = index
      ? index.components.get(pin.componentId)
      : p.components.find((c) => c.id === pin.componentId),
    d = index
      ? index.definitions.get(c?.definitionId ?? "")
      : p.definitions.find((d) => d.id === c?.definitionId),
    spec = schematic
      ? symbols[d?.id ?? ""]?.pins.find((s) => s.id === pin.pinId)
      : d?.pins.find((s) => s.id === pin.pinId);
  if (!c || !spec) return null;
  const placement = schematic ? p.schematic[c.id]! : c;
  if (!placement) return null;
  const local = "position" in spec ? spec.position : { x: spec.x, y: spec.y };
  const r = (placement.rotation * Math.PI) / 180;
  return {
    x: placement.position.x + local.x * Math.cos(r) - local.y * Math.sin(r),
    y: placement.position.y + local.x * Math.sin(r) + local.y * Math.cos(r),
  };
}

export function Board2D({ schematic = false }: { schematic?: boolean }) {
  const p = usePresentedProject(),
    epoch = useWorkbench((s) => s.documentEpoch),
    pending = useWorkbench((s) => s.pending),
    busy = useWorkbench((s) => !!s.busy),
    selected = useWorkbench((s) => s.selected),
    selection = useWorkbench((s) => s.selection),
    symbols = useWorkbench((s) => s.session!.symbols),
    airwires = useWorkbench((s) => s.session!.airwires),
    silkscreen = useWorkbench((s) => s.session!.silkscreens[boardKey(p)]),
    schematicWires = useWorkbench((s) => s.session!.schematicWires),
    schematicBounds = useWorkbench((s) => s.session!.schematicBounds),
    tool = useWorkbench((s) => s.tool),
    ratsnest = useWorkbench((s) => s.ratsnest);
  const svg = useRef<SVGSVGElement>(null);
  const cursor = useRef<DraftCursor>(null);
  const [first, setFirst] = useState<PinRef | null>(null),
    [waypoints, setWaypoints] = useState<Waypoint[]>([]),
    [layer, setLayer] = useState<CopperFace>("F.Cu"),
    [traceWidth, setTraceWidth] = useState(0.45),
    [fitVersion, setFitVersion] = useState(0);
  const activeLayer =
    first && waypoints.filter((w) => w.via).length % 2
      ? oppositeFace(layer)
      : layer;
  const routeWidth = Math.max(traceWidth, p.board.minTraceWidth);
  const frozen = useLaboratory((s) => labFrozen(s.frame));
  const drag = useRef<{
    pointerId: number;
    epoch: number;
    matrix: DOMMatrix;
    start: Point;
    originals: Record<string, Point>;
    delta: Point;
    bounds: { minX: number; maxX: number; minY: number; maxY: number };
    parts: Map<string, SVGGElement>;
    nets: Map<string, SVGGElement>;
  } | null>(null);
  // A move must never implicitly zoom/pan the schematic by changing its viewBox.
  const sheet = useRef<{
    key: string;
    center: Point;
    width: number;
    height: number;
  } | null>(null);
  const sheetKey = `${epoch}:${p.assembly?.active}:${schematic}:${fitVersion}:${p.components.length}:${p.board.width}:${p.board.height}`;
  const copper = useCopperInspection(
    schematic ? null : p,
    tool,
    JSON.stringify([epoch, p.id, boardKey(p)]),
    frozen || busy || pending,
  );
  if (sheet.current?.key !== sheetKey) {
    const { min, max } =
      schematic && schematicBounds
        ? schematicBounds
        : { min: { x: 0, y: 0 }, max: { x: p.board.width, y: p.board.height } };
    sheet.current = {
      key: sheetKey,
      center: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2 },
      width: schematic ? Math.max(max.x - min.x, 65) : p.board.width,
      height: schematic ? Math.max(max.y - min.y, 55) : p.board.height,
    };
  }
  const { width: sheetWidth, height: sheetHeight, center } = sheet.current;
  const nav = useNavigation2D(sheetWidth, sheetHeight, sheetKey);
  const { zoom } = nav.view;
  const animation = useRef(0);
  const suppressClick = useRef(false);
  const index = useMemo(
    () => indexProject(p),
    [p.components, p.definitions, p.nets],
  );
  const edges = useMemo(() => {
    const map = new Map<string, DrawingEdge[]>();
    const wires = schematic ? schematicWires : ratsnest ? airwires : [];
    for (const edge of wires ?? []) {
      const parts = map.get(edge.netId) ?? [];
      parts.push(edge);
      map.set(edge.netId, parts);
    }
    return map;
  }, [schematicWires, airwires, schematic, ratsnest]);
  const current = useRef({ p, symbols, index, edges });
  current.current = { p, symbols, index, edges };
  const dragPosition = (id: string, fallback: Point): Point => {
    const gesture = drag.current,
      origin =
        gesture && Object.hasOwn(gesture.originals, id)
          ? gesture.originals[id]
          : undefined;
    return gesture && origin
      ? { x: origin.x + gesture.delta.x, y: origin.y + gesture.delta.y }
      : fallback;
  };
  const displayPin = (pin: PinRef): Point | null => {
    const { p, symbols, index } = current.current;
    const point = pinPosition(p, pin, schematic, symbols, index);
    const component = index.components.get(pin.componentId);
    const placement = schematic ? p.schematic[pin.componentId] : component;
    if (!point || !placement) return point;
    const position = dragPosition(pin.componentId, placement.position);
    return {
      x: point.x + position.x - placement.position.x,
      y: point.y + position.y - placement.position.y,
    };
  };
  // Coalesce pointer packets into one transform update per display frame. The
  // component artwork and the rest of the application do not rerender per packet.
  const paintDrag = (gesture = drag.current) => {
    animation.current = 0;
    if (!gesture) return;
    const { p, index } = current.current;
    for (const [id, group] of gesture.parts) {
      const placement = schematic ? p.schematic[id] : index.components.get(id);
      if (!placement) continue;
      const pos = dragPosition(id, placement.position);
      group.setAttribute(
        "transform",
        `translate(${pos.x} ${pos.y}) rotate(${placement.rotation})`,
      );
    }
    for (const [id, group] of gesture.nets) {
      const net = index.nets.get(id);
      if (!net) continue;
      const ends = current.current.edges.get(id);
      if (!ends) continue;
      const { drawings, dots } = projectNet(ends, displayPin);
      if (dots !== null)
        group.querySelector(".wire-junctions")?.setAttribute("d", dots);
      group.querySelectorAll("polyline").forEach((line, i) => {
        const drawing = drawings[i];
        if (!drawing) return;
        line.setAttribute("points", drawing.points);
        if (drawing.label) {
          const text = line.nextElementSibling;
          text?.setAttribute("x", String(drawing.label.x));
          text?.setAttribute("y", String(drawing.label.y));
        }
      });
    }
  };
  const releaseCapture = (pointerId: number) => {
    if (svg.current?.hasPointerCapture(pointerId))
      svg.current.releasePointerCapture(pointerId);
  };
  const cancelDrag = () => {
    const gesture = drag.current;
    if (!gesture) return;
    cancelAnimationFrame(animation.current);
    // Paint the latest acknowledged/pending presentation, not a stale snapshot.
    gesture.originals = {};
    paintDrag();
    drag.current = null;
    releaseCapture(gesture.pointerId);
  };
  useEffect(() => {
    const cancel = () => {
      cancelDrag();
      nav.stop();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        cancel();
        setFirst(null);
        setWaypoints([]);
      }
    };
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", key);
    return () => {
      cancel();
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", key);
    };
  }, [schematic]);
  useEffect(() => {
    cancelDrag();
  }, [tool, epoch, frozen, busy, zoom, fitVersion]);
  useLayoutEffect(() => {
    const gesture = drag.current;
    if (
      gesture &&
      (gesture.epoch !== epoch ||
        Object.keys(gesture.originals).some(
          (id) => !p.components.some((c) => c.id === id),
        ))
    )
      cancelDrag();
    else if (gesture) paintDrag();
  }, [p, selection, epoch]);
  useEffect(() => {
    setFirst(null);
    setWaypoints([]);
  }, [tool, epoch, p.id, p.assembly?.active, p.revision, schematic, frozen]);
  const pointer = (e: { clientX: number; clientY: number }) => {
    const point = svg.current!.createSVGPoint();
    point.x = e.clientX;
    point.y = e.clientY;
    const transformed = point.matrixTransform(
      svg.current!.getScreenCTM()!.inverse(),
    );
    return {
      x: Math.round(transformed.x * 2) / 2,
      y: Math.round(transformed.y * 2) / 2,
    };
  };
  const connect = async (pin: PinRef) => {
    useWorkbench.setState({ selected: pin.componentId });
    if (frozen || (tool !== "connect" && tool !== "route")) return;
    if (tool === "route") {
      const def = index.definitions.get(
        index.components.get(pin.componentId)?.definitionId ?? "",
      );
      const spec = def?.pins.find((s) => s.id === pin.pinId);
      if (
        def &&
        spec &&
        activeLayer === "B.Cu" &&
        padGeometry(def, spec).drill == null
      ) {
        useWorkbench.setState({
          error: first
            ? "Cette pastille CMS est en face avant. Ajoutez un via avec Maj + clic avant de la rejoindre."
            : "Cette pastille CMS est en face avant. Sélectionnez F.Cu pour démarrer la piste.",
        });
        return;
      }
    }
    if (!first) {
      setFirst(pin);
      setWaypoints([]);
      return;
    }
    if (first.componentId === pin.componentId && first.pinId === pin.pinId) {
      setFirst(null);
      return;
    }
    if (tool === "connect") {
      await useWorkbench
        .getState()
        .command([{ type: "connectPins", from: first, to: pin }]);
    } else {
      const a = p.nets.find((n) =>
        n.nodes.some(
          (r) => r.componentId === first.componentId && r.pinId === first.pinId,
        ),
      );
      const b = p.nets.find((n) =>
        n.nodes.some(
          (r) => r.componentId === pin.componentId && r.pinId === pin.pinId,
        ),
      );
      if (!a || a.id !== b?.id) {
        useWorkbench.setState({
          error:
            "Les deux pastilles doivent appartenir au même réseau. Connectez-les d’abord dans le schéma.",
        });
        return;
      }
      const start = pinPosition(p, first)!,
        end = pinPosition(p, pin)!;
      if (!start || !end) {
        setFirst(null);
        return;
      }
      const commands: ProjectCommand[] = [];
      const spans = routeSpans(start, waypoints, end, layer);
      spans.forEach((span, i) => {
        if (i > 0)
          commands.push({
            type: "addVia",
            netId: a.id,
            ...span.points[0]!,
            ...manualVia,
          });
        commands.push({
          type: "addTrace",
          netId: a.id,
          width: routeWidth,
          ...span,
        });
      });
      await useWorkbench.getState().command(commands);
    }
    setFirst(null);
    setWaypoints([]);
  };
  const moveDrag = (e: {
    pointerId: number;
    clientX: number;
    clientY: number;
  }) => {
    const gesture = drag.current;
    if (!gesture || gesture.pointerId !== e.pointerId) return;
    const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      gesture.matrix,
    );
    const bounds = gesture.bounds;
    gesture.delta = {
      x: Math.max(
        -bounds.minX,
        Math.min(
          (schematic ? 1950 : p.board.width) - bounds.maxX,
          Math.round((point.x - gesture.start.x) * 2) / 2,
        ),
      ),
      y: Math.max(
        -bounds.minY,
        Math.min(
          (schematic ? 1950 : p.board.height) - bounds.maxY,
          Math.round((point.y - gesture.start.y) * 2) / 2,
        ),
      ),
    };
    if (!animation.current)
      animation.current = requestAnimationFrame(() => paintDrag());
  };
  const finishDrag = (e: {
    pointerId: number;
    clientX: number;
    clientY: number;
  }) => {
    const gesture = drag.current;
    if (!gesture || gesture.pointerId !== e.pointerId) return;
    moveDrag(e);
    cancelAnimationFrame(animation.current);
    paintDrag();
    if (gesture.delta.x || gesture.delta.y)
      void useWorkbench
        .getState()
        .move({
          space: schematic ? "schematic" : "pcb",
          positions: Object.fromEntries(
            Object.entries(gesture.originals).map(([id, origin]) => [
              id,
              {
                x: origin.x + gesture.delta.x,
                y: origin.y + gesture.delta.y,
              },
            ]),
          ),
        })
        .then((accepted) => {
          if (!accepted) paintDrag(gesture);
        });
    drag.current = null;
    releaseCapture(gesture.pointerId);
  };
  const startPoint = first
    ? pinPosition(p, first, schematic, symbols, index)
    : null;
  const origin = first && index.components.get(first.componentId);
  const originPin =
    origin &&
    index.definitions
      .get(origin.definitionId)
      ?.pins.find((pad) => pad.id === first.pinId);
  const padding = schematic ? Math.max(10, sheetHeight * 0.2) : 15;
  const w = (sheetWidth + padding * 2) / zoom,
    h = (sheetHeight + padding * 2) / zoom;
  const vx = center.x + nav.view.x - w / 2,
    vy = center.y + nav.view.y - h / 2;
  return (
    <>
      <svg
        ref={svg}
        className={`board-svg ${schematic ? "schematic" : ""} tool-${tool}`}
        viewBox={`${vx} ${vy} ${w} ${h}`}
        aria-label={
          schematic
            ? "Schéma électrique interactif"
            : "Implantation PCB interactive"
        }
        onWheel={(e) => {
          if (!drag.current) nav.wheel(e);
        }}
        onPointerDownCapture={(e) => {
          if (!drag.current) nav.start(e);
          if (!drag.current) suppressClick.current = false;
        }}
        onClickCapture={(e) => {
          // Capturing on the SVG makes Chromium target the post-drop click at
          // the background. It must not clear the selection we just moved.
          if (drag.current || suppressClick.current) {
            e.stopPropagation();
            e.preventDefault();
            if (!drag.current) suppressClick.current = false;
          }
        }}
        onPointerMove={(e) => {
          if (nav.move(e)) return;
          if (drag.current) moveDrag(e);
          else if (first && cursor.current) {
            const pad = (e.target as Element).closest<SVGGElement>(
              ".pcb-pin",
            )?.dataset;
            const target =
              pad?.component && pad.pin
                ? pinPosition(
                    p,
                    { componentId: pad.component, pinId: pad.pin },
                    schematic,
                    symbols,
                    index,
                  )
                : null;
            cursor.current(target ?? pointer(e), !!target);
          }
        }}
        onPointerLeave={() => cursor.current?.(null)}
        onPointerUp={(e) => {
          nav.end(e);
          finishDrag(e);
        }}
        onPointerCancel={(e) => {
          nav.end(e);
          if (e.pointerId === drag.current?.pointerId) cancelDrag();
        }}
        onLostPointerCapture={(e) => {
          nav.end(e);
          if (e.pointerId === drag.current?.pointerId) cancelDrag();
        }}
        onClick={(e) => {
          if (e.target === svg.current) {
            if (first && tool === "route") {
              const turn = { point: pointer(e), via: e.shiftKey };
              setWaypoints((v) => [...v, turn]);
            } else {
              useWorkbench.getState().select(null);
              copper.clear();
              setFirst(null);
            }
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setFirst(null);
          setWaypoints([]);
        }}
      >
        <defs>
          <pattern
            id="pcb-grid"
            width="2.54"
            height="2.54"
            patternUnits="userSpaceOnUse"
          >
            <circle cx="0" cy="0" r=".1" fill="currentColor" />
          </pattern>
        </defs>
        <rect
          x={vx}
          y={vy}
          width={w}
          height={h}
          fill="url(#pcb-grid)"
          className="svg-grid"
          pointerEvents="none"
        />
        {!schematic && (
          <>
            <rect
              width={p.board.width}
              height={p.board.height}
              className="pcb-outline"
              pointerEvents="none"
            />
            {[4, p.board.width - 4].flatMap((x) =>
              [4, p.board.height - 4].map((y) => (
                <circle
                  key={`${x}-${y}`}
                  cx={x}
                  cy={y}
                  r="1.6"
                  className="mounting-hole"
                />
              )),
            )}
          </>
        )}
        {!schematic &&
          Array.from({ length: Math.floor(p.board.width / 10) + 1 }, (_, i) => (
            <g key={i} className="svg-ruler">
              <text x={i * 10} y="-4" textAnchor="middle">
                {i * 10}
              </text>
              <path d={`M${i * 10} -2v1`} />
            </g>
          ))}
        {!schematic &&
          Array.from(
            { length: Math.floor(p.board.height / 10) + 1 },
            (_, i) => (
              <text
                key={i}
                x="-5"
                y={i * 10 + 1}
                textAnchor="end"
                className="svg-ruler"
              >
                {i * 10}
              </text>
            ),
          )}
        {(schematic || ratsnest) &&
          p.nets.map((net) => {
            const links = edges.get(net.id);
            if (!links?.length) return null;
            const { drawings, dots } = projectNet(links, displayPin);
            const active = net.nodes.some((node) =>
              selection.includes(node.componentId),
            );
            return (
              <g
                key={net.id}
                data-net-id={net.id}
                className={
                  (schematic ? "schematic-net" : "ratsnest-lines") +
                  (active ? " active" : "")
                }
              >
                {drawings.map((drawing, i) => {
                  if (!drawing) return null;
                  return (
                    <g key={i}>
                      <polyline points={drawing.points}>
                        <title>{net.name}</title>
                      </polyline>
                      {drawing.label && (
                        <text
                          x={drawing.label.x}
                          y={drawing.label.y}
                          textAnchor="middle"
                          dominantBaseline="central"
                        >
                          {net.name}
                        </text>
                      )}
                    </g>
                  );
                })}
                {dots !== null && <path className="wire-junctions" d={dots} />}
              </g>
            );
          })}
        {copper.geometry}
        {p.components.map((c) => {
          const d = index.definitions.get(c.definitionId)!;
          const symbol = schematic ? symbols[d.id] : null;
          const pins = symbol
            ? symbol.pins.map((pin) => ({
                ...pin,
                x: pin.position.x,
                y: pin.position.y,
              }))
            : d.pins;
          const body = bodyBounds(d);
          const width = symbol?.width ?? body.width,
            height = symbol?.height ?? body.height;
          const top = schematic ? -height / 2 : body.y;
          const placement = schematic ? p.schematic[c.id]! : c;
          const mark = schematic ? undefined : silkscreen?.[c.id];
          const pos = dragPosition(c.id, placement.position);
          return (
            <g
              key={c.id}
              transform={`translate(${pos.x} ${pos.y}) rotate(${placement.rotation})`}
              className={`pcb-component ${selection.includes(c.id) ? "selected" : ""}`}
              data-testid={`part-${c.id}`}
              onClick={(e) => {
                e.stopPropagation();
                if (tool === "select")
                  useWorkbench
                    .getState()
                    .select(c.id, e.shiftKey || e.ctrlKey || e.metaKey);
              }}
              onPointerDown={(e) => {
                if (
                  tool === "move" &&
                  !frozen &&
                  !busy &&
                  e.button === 0 &&
                  !drag.current
                ) {
                  const matrix = svg.current!.getScreenCTM()!.inverse();
                  const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(
                    matrix,
                  );
                  const additive = e.shiftKey || e.ctrlKey || e.metaKey;
                  const ids = selection.includes(c.id)
                    ? selection
                    : additive
                      ? [...selection, c.id]
                      : [c.id];
                  if (!selection.includes(c.id))
                    useWorkbench.getState().select(c.id, additive);
                  const originals = Object.fromEntries(
                    p.components
                      .filter((c) => ids.includes(c.id))
                      .map((c) => [
                        c.id,
                        schematic ? p.schematic[c.id]!.position : c.position,
                      ]),
                  );
                  const points = Object.values(originals);
                  drag.current = {
                    pointerId: e.pointerId,
                    epoch,
                    matrix,
                    start: pt,
                    originals,
                    delta: { x: 0, y: 0 },
                    bounds: {
                      minX: Math.min(...points.map((p) => p.x)),
                      maxX: Math.max(...points.map((p) => p.x)),
                      minY: Math.min(...points.map((p) => p.y)),
                      maxY: Math.max(...points.map((p) => p.y)),
                    },
                    parts: new Map(
                      [
                        ...svg.current!.querySelectorAll<SVGGElement>(
                          "[data-testid^='part-']",
                        ),
                      ].flatMap((group) => {
                        const id = group.dataset.testid!.slice(5);
                        return ids.includes(id) ? [[id, group] as const] : [];
                      }),
                    ),
                    nets: new Map(
                      [
                        ...svg.current!.querySelectorAll<SVGGElement>(
                          "[data-net-id]",
                        ),
                      ].flatMap((group) => {
                        const id = group.dataset.netId!;
                        return p.nets
                          .find((n) => n.id === id)
                          ?.nodes.some((n) => ids.includes(n.componentId))
                          ? [[id, group] as const]
                          : [];
                      }),
                    ),
                  };
                  suppressClick.current = true;
                  e.preventDefault();
                  svg.current?.setPointerCapture(e.pointerId);
                  e.stopPropagation();
                }
              }}
            >
              <rect
                x={-width / 2}
                y={top}
                width={width}
                height={height}
                rx={schematic ? 0 : 0.5}
                className={schematic ? "symbol-hitbox" : "component-body"}
              />
              {!schematic && <AntennaArea definition={d} />}
              {symbol ? (
                <SymbolGraphicView symbol={symbol} />
              ) : (
                <text
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className="component-value"
                >
                  {d.id.startsWith("esp32-devkit")
                    ? "ESP32"
                    : d.kind === "mosfet"
                      ? "MOSFET"
                      : d.kind === "resistor"
                        ? `${c.values.resistance} Ω`
                        : ""}
                </text>
              )}
              <text
                transform={
                  mark
                    ? `translate(${mark.x} ${mark.y}) rotate(${-placement.rotation})`
                    : undefined
                }
                y={mark ? 0 : top - 1.6}
                textAnchor="middle"
                dominantBaseline={mark ? "central" : undefined}
                className={mark ? "component-ref pcb-print" : "component-ref"}
              >
                {c.reference}
              </text>
              {pins.map((pin, i) => (
                <g
                  key={pin.id}
                  data-component={c.id}
                  data-pin={pin.id}
                  transform={`translate(${pin.x} ${pin.y})`}
                  data-smd={
                    !schematic && padGeometry(d, d.pins[i]!).drill == null
                      ? ""
                      : undefined
                  }
                  className={`pcb-pin ${first?.componentId === c.id && first.pinId === pin.id ? "connecting" : ""}`}
                  onPointerDown={(e) => {
                    if (tool !== "move") e.stopPropagation();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (tool === "move") return;
                    if (tool === "select") {
                      useWorkbench
                        .getState()
                        .select(c.id, e.shiftKey || e.ctrlKey || e.metaKey);
                      return;
                    }
                    if (schematic && e.altKey) {
                      setFirst(null);
                      void useWorkbench.getState().command([
                        {
                          type: "disconnectPin",
                          pin: { componentId: c.id, pinId: pin.id },
                        },
                      ]);
                    } else void connect({ componentId: c.id, pinId: pin.id });
                  }}
                >
                  {!schematic ? (
                    <PcbLand pad={padGeometry(d, d.pins[i]!)} />
                  ) : (
                    <circle
                      r={tool === "connect" || tool === "route" ? 1.25 : 0.85}
                    />
                  )}
                  <title>
                    {c.reference} · Broche {pin.id}
                    {pin.name !== pin.id ? " · " + pin.name : ""}
                  </title>
                  {schematic && d.pins.length > 2 && (
                    <text
                      x={pin.x < 0 ? 1.5 : -1.5}
                      textAnchor={pin.x < 0 ? "start" : "end"}
                      y=".5"
                      className="pin-name"
                    >
                      {pin.name}
                    </text>
                  )}
                </g>
              ))}
            </g>
          );
        })}
        {startPoint && !frozen && (tool === "route" || tool === "connect") && (
          <WireDraft
            ref={cursor}
            start={startPoint}
            waypoints={waypoints}
            layer={tool === "route" ? layer : undefined}
            width={routeWidth}
          />
        )}
      </svg>
      {copper.panel}
      {!schematic && tool === "route" && (
        <div className="routing-controls">
          <label>
            Couche initiale
            <select
              aria-label="Couche de routage"
              disabled={!!first}
              value={layer}
              onChange={(e) => setLayer(e.target.value as typeof layer)}
            >
              <option value="F.Cu">Avant · F.Cu</option>
              <option value="B.Cu">Arrière · B.Cu</option>
            </select>
          </label>
          <label>
            Largeur (mm)
            <input
              aria-label="Largeur de piste"
              type="number"
              min={p.board.minTraceWidth}
              max="10"
              step="0.05"
              value={traceWidth}
              onChange={(e) => setTraceWidth(Number(e.target.value))}
            />
          </label>
          <span>Maj + clic pour changer de face avec un via</span>
        </div>
      )}
      <div className="view-presets">
        <button
          onClick={() => nav.zoomTo(zoom / 1.2)}
          disabled={zoom <= nav.minimum}
          aria-label="Dézoomer"
        >
          −
        </button>
        <span>{Math.round(zoom * 100)} %</span>
        <button
          onClick={() => nav.zoomTo(zoom * 1.2)}
          disabled={zoom >= nav.maximum}
          aria-label="Zoomer"
        >
          +
        </button>
        <button
          onClick={() => {
            cancelDrag();
            nav.reset();
            setFitVersion((version) => version + 1);
          }}
          aria-label="Ajuster la carte"
          title="Ajuster la carte · Molette pour zoomer, clic du milieu pour déplacer la vue"
        >
          <Icon name="fit" size={16} />
        </button>
      </div>
      {!frozen && (tool === "connect" || tool === "route") && (
        <div className="connection-hint" role="status">
          <Icon name="link" size={15} />
          {origin && originPin ? (
            <span>
              <strong>
                {origin.reference} · {originPin.id}
                {originPin.name !== originPin.id ? " " + originPin.name : ""}
              </strong>
              {tool === "route" && (
                <>
                  {" "}
                  · {activeLayer === "F.Cu" ? "Avant" : "Arrière"} (
                  {activeLayer})
                </>
              )}
              {" · "}
              {tool === "route"
                ? "Choisissez une pastille du même réseau"
                : "Choisissez la seconde broche"}
            </span>
          ) : tool === "route" ? (
            "Choisissez une pastille pour commencer."
          ) : (
            "Cliquez sur une broche pour commencer."
          )}
        </div>
      )}
    </>
  );
}
