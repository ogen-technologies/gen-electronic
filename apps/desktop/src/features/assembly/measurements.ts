export type Measurement = { time: number; value: number };
export function readMeasurements(csv: string): Measurement[] {
  const lines = csv
    .replace(/^\uFEFF/, "")
    .trim()
    .split(/\r?\n/);
  const separator = lines[0]?.includes(";") ? ";" : ",";
  if (lines.shift()?.trim() !== ["time_s", "value"].join(separator))
    throw Error("En-tête attendu « time_s,value » ou « time_s;value ».");
  if (lines.length < 2 || lines.length > 360001)
    throw Error("Le CSV doit contenir entre 2 et 360 001 mesures.");
  let previous = -Infinity;
  return lines.map((line, i) => {
    const cells = line.split(separator).map((v) => v.trim());
    const [time, value] = cells.map((v) =>
      Number(separator === ";" ? v.replace(",", ".") : v),
    );
    if (
      cells.length !== 2 ||
      cells.some((v) => v === "") ||
      !Number.isFinite(time) ||
      !Number.isFinite(value) ||
      time! <= previous
    )
      throw Error(
        "Valeur ou ordre des temps invalide à la ligne " + (i + 2) + ".",
      );
    previous = time!;
    return { time: time!, value: value! };
  });
}
export function compareMeasurements(
  simulation: Measurement[],
  measurement: Measurement[],
) {
  if (simulation.length < 2 || !measurement.length)
    throw Error("Mesures insuffisantes.");
  let i = 0,
    sum = 0,
    max = 0;
  for (const v of measurement) {
    if (v.time < simulation[0]!.time || v.time > simulation.at(-1)!.time)
      throw Error("Les mesures dépassent la durée couverte par la simulation.");
    while (i + 2 < simulation.length && simulation[i + 1]!.time < v.time) i++;
    const a = simulation[i]!,
      b = simulation[i + 1]!;
    const interpolated =
      v.time === b.time
        ? b.value
        : a.value +
          ((b.value - a.value) * (v.time - a.time)) / (b.time - a.time);
    const delta = Math.abs(interpolated - v.value);
    max = Math.max(max, delta);
    sum += delta * delta;
  }
  return {
    rmse: Math.sqrt(sum / measurement.length),
    maximum: max,
    count: measurement.length,
  };
}
