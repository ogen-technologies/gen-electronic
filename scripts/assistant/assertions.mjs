import assert from "node:assert/strict";
export { assert };
// Keep literal contents intact; whitespace inside printf strings is program data.
export const cppTokens = (source) =>
  source
    .match(
      /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\/|[A-Za-z_]\w*|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[A-Za-z]*|[^\s]/g,
    )
    ?.filter((token) => !token.startsWith("//") && !token.startsWith("/*")) ??
  [];
export const kind = (p, c) =>
  p.definitions.find((d) => d.id === c.definitionId)?.kind;
export const parts = (p, family) =>
  p.components.filter((c) => kind(p, c) === family);
export const pin = (p, c, name) =>
  p.definitions
    .find((d) => d.id === c.definitionId)
    ?.pins.find((x) => x.name === name || x.id === name)?.id;
export const net = (p, c, name) =>
  p.nets.find((n) =>
    n.nodes.some((r) => r.componentId === c.id && r.pinId === pin(p, c, name)),
  );
export function joined(p, a, ap, b, bp) {
  const x = net(p, a, ap),
    y = net(p, b, bp);
  return !!x && !!y && x.id === y.id;
}
export function board(p, width, height, count) {
  assert.equal(p.board.width, width, "Largeur demandée");
  assert.equal(p.board.height, height, "Hauteur demandée");
  if (count !== undefined)
    assert.equal(p.components.length, count, "Nombre de composants demandé");
  assert.ok(
    p.nets.some((n) => ["GND", "0", "ground"].includes(n.name)),
    "Retour de référence identifié",
  );
}
export function parameterOnly(before, after, id, key, value) {
  const expected = structuredClone(before);
  expected.revision = after.revision;
  expected.components.find((c) => c.id === id).values[key] = value;
  assert.deepEqual(
    after,
    expected,
    "La modification doit rester strictement ciblée",
  );
}
export function retained(before, after, except = []) {
  for (const c of before.components.filter((c) => !except.includes(c.id)))
    assert.deepEqual(
      after.components.find((x) => x.id === c.id),
      c,
      `${c.reference} doit être conservé`,
    );
  assert.deepEqual(
    after.firmware,
    before.firmware,
    "Le programme doit être conservé",
  );
  assert.deepEqual(after.board, before.board, "La carte doit être conservée");
}
export function reading(sample, c, quantity) {
  const value = sample?.readings[c?.id]?.[quantity];
  assert.ok(Number.isFinite(value), `Mesure ${quantity} disponible`);
  return value;
}
export function between(value, min, max, label) {
  assert.ok(
    value >= min && value <= max,
    `${label ?? "Mesure"} : ${value}, attendu ${min}…${max}`,
  );
}
export function ledSeries(
  { after: p, sample },
  {
    width = 80,
    height = 60,
    count = 3,
    resistance,
    current = [0.008, 0.0115],
  } = {},
) {
  board(p, width, height, count);
  const [source] = parts(p, "source"),
    [led] = parts(p, "led"),
    [r] = parts(p, "resistor");
  assert.ok(source && led && r, "Source, LED et résistance présentes");
  assert.equal(source.values.voltage, 5);
  assert.equal(led.values.forwardVoltage, 2);
  if (resistance) assert.equal(r.values.resistance, resistance);
  const upstream =
    ((joined(p, source, "1", r, "1") && joined(p, r, "2", led, "1")) ||
      (joined(p, source, "1", r, "2") && joined(p, r, "1", led, "1"))) &&
    joined(p, led, "2", source, "2");
  const downstream =
    joined(p, source, "1", led, "1") &&
    ((joined(p, led, "2", r, "1") && joined(p, r, "2", source, "2")) ||
      (joined(p, led, "2", r, "2") && joined(p, r, "1", source, "2")));
  assert.ok(
    upstream || downstream,
    "La résistance doit être en série avec la LED",
  );
  assert.ok(r.values.ratedPower >= 0.125, "Calibre minimal demandé : 0,125 W");
  between(reading(sample, led, "current"), ...current, "Courant de LED");
  assert.ok(
    reading(sample, r, "power") <= r.values.ratedPower,
    "Puissance nominale suffisante",
  );
}
