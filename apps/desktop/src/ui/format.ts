const formats = new Map<number, Intl.NumberFormat>();
function formatter(digits: number) {
  let format = formats.get(digits);
  if (!format) {
    format = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: digits });
    formats.set(digits, format);
  }
  return format;
}

export function engineering(value: number, unit = "", digits = 2) {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const prefixes: [number, string][] = [
    [1e9, "G"],
    [1e6, "M"],
    [1e3, "k"],
    [1, ""],
    [1e-3, "m"],
    [1e-6, "µ"],
    [1e-9, "n"],
    [1e-12, "p"],
  ];
  const scale = prefixes.find(([n]) => abs >= n) ?? [1, ""];
  const n = value / scale[0];
  return `${formatter(digits).format(n)} ${scale[1]}${unit}`.trim();
}
export function decimal(value: number, digits = 1) {
  return formatter(digits).format(value);
}
