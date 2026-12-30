import assert from "node:assert/strict";

// Build through the public editor API, with the same insertion, net merging,
// schematic placement, locks and board rules as a project created by hand.
export async function makeBoard(host, circuit, count) {
  const oscillators = circuit !== "mos";
  const switched = circuit !== "timer";
  const mixed = circuit === "mixed";
  assert.ok(
    mixed
      ? count === 8
      : circuit === "timer"
        ? count >= 2 && count <= 8
        : circuit === "mos" && [8, 16, 24].includes(count),
  );
  const large = mixed || count > 8;
  const boardWidth = large ? 112 : oscillators ? 78 : 88;
  const boardHeight = large ? 82 : oscillators ? 52 : 62;
  const { project } = await host.call("session");
  let session = await host.call("createProject", {
    id: circuit + "-" + count,
    expectedRevision: project.revision,
    start: {
      type: "blank",
      name: mixed
        ? "Clignotants 555 et MOSFET · 8 voies commutées"
        : oscillators
          ? "Clignotants 555 · " + count + " voies"
          : "Sorties MOSFET · " + count + " voies",
      boardWidth,
      boardHeight,
    },
  });
  const apply = async (commands) => {
    session = await host.call("apply", {
      expectedRevision: session.project.revision,
      commands,
    });
  };
  const parts = [];
  const nets = new Map();
  function add(definitionId, pins, values = {}, fixed) {
    const index = parts.length;
    parts.push({ definitionId, values, fixed });
    pins.forEach((name, pin) => {
      if (!nets.has(name)) nets.set(name, []);
      nets.get(name).push({ index, pinId: String(pin + 1) });
    });
    return index;
  }
  const v = "VCC",
    g = "GND";
  add("supply-dc", [v, g], { voltage: 5 }, [boardWidth / 2, 5]);
  const lights = [];
  const indicators = [];
  const r = (from, to, resistance) =>
    add("resistor-smd", [from, to], { resistance });
  const c = (from, capacitance) =>
    add("capacitor-smd", [from, g], { capacitance });
  const switches = [];
  if (switched) {
    for (let i = 0; i < count; i += 8) {
      const on = Array.from({ length: 8 }, (_, k) => [
        "closed" + (k + 1),
        Number(k % 2 === 0),
      ]);
      switches.push(
        add(
          "switch-dip-8",
          [
            ...Array(8).fill(v),
            ...Array.from({ length: 8 }, (_, k) => "SW" + (i + 8 - k)),
          ],
          Object.fromEntries(on),
          [count > 16 ? 12 : 8, (boardHeight * (i + 4)) / count],
        ),
      );
    }
  }
  for (let i = 1; i <= count; i++) {
    const y =
      10 + ((boardHeight - 20) * ((i - 1) % 8)) / (Math.min(count, 8) - 1);
    lights.push(
      add("led-red", ["LED" + i, switched ? "OUT" + i : g], {}, [
        boardWidth - 6 - Math.floor((i - 1) / 8) * 10,
        y,
      ]),
    );
    if (mixed)
      indicators.push(
        add("led-red", ["TEST" + i, g], {}, [boardWidth - 16, y]),
      );
  }
  c(v, 10e-6);
  for (let i = 1; i <= count; i++) {
    const out = "OUT" + i,
      pulse = mixed ? "PULSE" + i : out;
    if (oscillators) {
      const timing = "RC" + i,
        ctrl = "CTRL" + i,
        discharge = "DIS" + i;
      add("timer", [
        g,
        timing,
        pulse,
        mixed ? "SW" + i : v,
        ctrl,
        timing,
        discharge,
        v,
      ]);
      r(v, discharge, 10000);
      r(discharge, timing, 22000 + i * 4700);
      c(timing, 1e-6);
      c(ctrl, 1e-8);
      c(v, 1e-7);
      if (mixed) {
        r("SW" + i, g, 10000);
        r(pulse, "TEST" + i, 1000);
      }
    }
    if (switched) {
      const gate = "GATE" + i;
      add("mosfet-n-logic-small", [gate, out, g]);
      r(mixed ? pulse : "SW" + i, gate, 1000);
      r(gate, g, 47000);
      c(gate, 1e-7);
    }
    r(switched ? v : out, "LED" + i, 470);
  }
  // Insert the fixed perimeter first. References below use insertion order.
  const fixed = parts.slice(
    0,
    parts.findIndex((p) => !p.fixed),
  );
  assert.ok(parts.slice(fixed.length).every((p) => !p.fixed));
  const insert = ({ definitionId }) => ({
    type: "insertComponent",
    definitionId,
  });
  await apply(fixed.map(insert));
  const id = (i) => session.project.components[i].id;
  await apply(
    fixed.flatMap(({ fixed: [x, y] }, i) => [
      { type: "setComponentPose", id: id(i), position: { x, y }, rotation: 0 },
      { type: "setPlacementLock", id: id(i), locked: true },
    ]),
  );
  await apply(parts.slice(fixed.length).map(insert));
  const pin = ({ index, pinId }) => ({ componentId: id(index), pinId });
  await apply([
    ...parts.flatMap(({ values }, i) =>
      Object.entries(values).map(([key, value]) => ({
        type: "setParameter",
        id: id(i),
        key,
        value,
      })),
    ),
    ...Array.from(nets.values()).flatMap(([start, ...others]) =>
      others.map((other) => ({
        type: "connectPins",
        from: pin(start),
        to: pin(other),
      })),
    ),
    {
      type: "setSimulation",
      settings: {
        ...session.project.simulationSettings,
        duration: oscillators ? 0.24 : 0.01,
        maxTimeStep: oscillators ? 0.00005 : 0.00001,
      },
    },
  ]);
  const names = new Map(
    Array.from(nets, ([name, [p]]) => [id(p.index) + ":" + p.pinId, name]),
  );
  await apply(
    session.project.nets.map((net) => {
      const ref = net.nodes[0];
      const name = names.get(ref.componentId + ":" + ref.pinId);
      return { type: "renameNet", id: net.id, name };
    }),
  );
  return {
    session,
    lights: lights.map(id),
    switches: switches.map(id),
    indicators: indicators.map(id),
  };
}

export async function layoutBoard(host, original) {
  const expectedRevision = original.project.revision;
  const plan = await host.call("previewPcbLayout", {
    expectedRevision,
    mode: "combined",
  });
  assert.ok(plan.applicable, plan.warnings.join("\n"));
  assert.equal(plan.after.errors, 0);
  assert.deepEqual(plan.after.unroutedNets, []);
  assert.equal(plan.after.missingConnections, 0);
  assert.ok(plan.poses.length > 0);
  assert.ok(plan.poses.every((p) => !original.placementLocks.includes(p.id)));
  assert.deepEqual((await host.call("session")).project, original.project);

  const final = await host.call("applyPcbLayout", {
    expectedRevision,
    previewId: plan.id,
  });
  const { project } = final;
  for (const key of ["nets", "schematic", "simulationSettings"]) {
    assert.deepEqual(project[key], original.project[key]);
  }
  const fixed = (p) =>
    p.components.filter((c) => original.placementLocks.includes(c.id));
  assert.deepEqual(fixed(project), fixed(original.project));
  assert.deepEqual(final.airwires, []);
  assert.deepEqual(final.openCopper, []);
  assert.deepEqual(
    final.diagnostics.filter(
      (d) => d.severity === "error" || d.code.startsWith("drc."),
    ),
    [],
  );
  for (const { id, points } of project.traces) {
    for (let i = 1; i < points.length; i++) {
      const dx = Math.abs(points[i].x - points[i - 1].x);
      const dy = Math.abs(points[i].y - points[i - 1].y);
      assert.ok(Math.hypot(dx, dy) > 1e-7, id);
      assert.ok(Math.min(dx, dy, Math.abs(dx - dy)) < 1e-6, id);
    }
  }
  return { project, metrics: plan.after };
}
