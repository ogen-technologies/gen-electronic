// Original definitions. Datasheets document principles and nominal values, not imported models.
import { readFileSync } from "node:fs";

export const provenance = JSON.parse(
  readFileSync(
    new URL("../../data/catalog/sources.json", import.meta.url),
    "utf8",
  ),
);
export const parameter = (key, label, unit, initial, min, max) => ({
  key,
  label,
  unit,
  initial,
  min,
  max,
});
export const thermal = (resistance, capacity, maxTemperature = 125) => ({
  resistance,
  capacity,
  maxTemperature,
  fidelity: "estimated",
});
export const pin = (id, name, x, y = 0, role = "passive") => ({
  id: String(id),
  name,
  x,
  y,
  role,
});
export const pair = (pitch, names = ["1", "2"], role = "passive") => [
  pin(1, names[0], -pitch / 2, 0, role),
  pin(2, names[1], pitch / 2, 0, role),
];
export const row = (names, pitch = 2.54, y = 0) =>
  names.map((name, i) =>
    pin(
      i + 1,
      name,
      (i - (names.length - 1) / 2) * pitch,
      y,
      /^(GND|VCC|VDD|VIN|3V3|5V|VBAT|VSS)$/.test(name) ? "power" : "passive",
    ),
  );
export const dip = (names, spacing = 7.62) => {
  const half = Math.ceil(names.length / 2);
  return names.map((name, i) =>
    pin(
      i + 1,
      name,
      i < half ? -spacing / 2 : spacing / 2,
      ((i < half ? i : names.length - 1 - i) - (half - 1) / 2) * 2.54,
      /^(GND|VCC|VDD|VSS)$/.test(name) ? "power" : "passive",
    ),
  );
};
export const token = (value) =>
  String(Number(value.toPrecision(10)))
    .replaceAll(".", "p")
    .replaceAll("+", "");
export function engineering(value, unit) {
  for (const [scale, prefix] of [
    [1e9, "G"],
    [1e6, "M"],
    [1e3, "k"],
    [1, ""],
    [1e-3, "m"],
    [1e-6, "µ"],
    [1e-9, "n"],
    [1e-12, "p"],
  ]) {
    if (value >= scale * (1 - 1e-9))
      return `${Number((value / scale).toPrecision(6))} ${prefix}${unit}`;
  }
  return `${value} ${unit}`;
}
export function source(...ids) {
  return (
    "Gen Electronic · définition et géométrie originales ; références : " +
    [...new Set(ids)]
      .map((id) => {
        const ref = provenance.references.find((ref) => ref.id === id);
        if (!ref) throw Error(`Unknown catalog source ${id}`);
        return `[${id}] ${ref.url}`;
      })
      .join(" ; ")
  );
}
export function definition(properties, references) {
  return {
    id: "",
    name: "",
    category: "Passifs",
    description: "",
    kind: "resistor",
    packageName: "Empreinte générique · à qualifier",
    color: "#607d85",
    width: 6,
    depth: 3,
    height: 3,
    pins: pair(7.62),
    parameters: [],
    thermal: null,
    electricalModel: "estimated",
    ...properties,
    source: source(...references),
    license:
      "CC0-1.0 — définition et géométrie originales ; documents référencés exclus",
  };
}
export function context(catalog) {
  const byId = new Map(catalog.map((d) => [d.id, d]));
  return {
    put(d) {
      const previous = byId.get(d.id);
      if (previous) catalog[catalog.indexOf(previous)] = d;
      else catalog.push(d);
      byId.set(d.id, d);
    },
    variant(baseId, id, properties, values = {}, references) {
      const base = byId.get(baseId);
      if (!base) throw Error(`Missing catalog seed ${baseId}`);
      const d = Object.assign(structuredClone(base), { id }, properties);
      for (const [key, initial] of Object.entries(values)) {
        const spec = d.parameters.find((p) => p.key === key);
        if (!spec) throw Error(`${id}: unknown parameter ${key}`);
        if (initial < spec.min || initial > spec.max)
          throw Error(`${id}: ${key} outside bounds`);
        spec.initial = initial;
      }
      if (references) d.source = source(...references);
      this.put(d);
      return d;
    },
  };
}
