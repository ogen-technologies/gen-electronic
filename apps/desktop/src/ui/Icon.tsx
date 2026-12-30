import type { CSSProperties } from "react";
const paths: Record<string, string> = {
  message: "M4 4h16v12H9l-5 4V4Z",
  cube: "m12 3 9 5v8l-9 5-9-5V8l9-5ZM3 8l9 5 9-5M12 13v8",
  square: "M4 4h16v16H4z",
  circle: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  extrude: "M12 3v13m-5-5 5 5 5-5M4 17l8 4 8-4M4 17v-4m16 4v-4",
  cut: "M5 20 20 5M8 8a3 3 0 1 0-6 0 3 3 0 0 0 6 0Zm0 11a3 3 0 1 0-6 0 3 3 0 0 0 6 0ZM8 9l5 5m2 2 5 4",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  circuit: "M3 6h5v5h8V6h5M3 18h5v-7m8 0v7h5M1 6h2M21 6h2M1 18h2M21 18h2",
  search: "m20 20-5-5M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0",
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6 6 18",
  chevron: "m9 5 7 7-7 7",
  down: "m6 9 6 6 6-6",
  play: "m8 4 12 8-12 8V4Z",
  pause: "M8 4v16M16 4v16",
  stop: "M6 6h12v12H6z",
  undo: "M4 10h10a6 6 0 0 1 0 12M4 10l5-5M4 10l5 5",
  redo: "M20 10H10a6 6 0 0 0 0 12m10-12-5-5m5 5-5 5",
  save: "M4 3h13l4 4v14H3V3h1ZM7 3v6h10V3M7 21v-8h10v8",
  folder: "M3 7V4h6l3 3h9v13H3V7Z",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
  upload: "M12 16V4m-5 5 5-5 5 5M4 17v4h16v-4",
  pointer: "m4 3 15 9-7 2-3 7L4 3Z",
  move: "M12 2v20M2 12h20M12 2 8 6m4-4 4 4M12 22l-4-4m4 4 4-4M2 12l4-4m-4 4 4 4M22 12l-4-4m4 4-4 4",
  rotate: "M3 8a9 9 0 1 1-1 8M3 3v5h5",
  fit: "M3 9V3h6m6 0h6v6m0 6v6h-6M9 21H3v-6",
  layers: "m12 3 10 6-10 6L2 9l10-6ZM2 13l10 6 10-6M2 17l10 6 10-6",
  code: "m8 5-7 7 7 7m8-14 7 7-7 7M14 2l-4 20",
  chip: "M6 6h12v12H6zM9 9h6v6H9zM9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4",
  bolt: "m13 2-9 12h7l-1 8 10-13h-7l1-7Z",
  temperature: "M9 14V5a3 3 0 0 1 6 0v9a5 5 0 1 1-6 0ZM12 8v10",
  check: "m5 12 4 4L20 5",
  warning: "m12 3 10 18H2L12 3ZM12 9v5m0 3v1",
  info: "M12 8h.01M12 11v6M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
  settings:
    "M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8ZM12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2",
  spark: "m12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3 3-7Z",
  trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7",
  sun: "M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8ZM12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2",
  moon: "M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z",
  wave: "M2 12h3l3-8 5 16 3-8h6",
  chart: "M4 3v17h17M7 14l4-5 4 3 5-7",
  link: "m9 15 6-6M8 16l-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m4 8a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2",
  file: "M5 2h9l5 5v15H5V2Zm9 0v6h5M8 12h8M8 16h6",
  newFile: "M5 2h9l5 5v15H5V2Zm9 0v6h5M8.5 14h7m-3.5-3.5v7",
  eye: "M2 12c4-9 16-9 20 0-4 9-16 9-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  route: "M5 3v12a4 4 0 0 0 4 4h10M2 6l3-3 3 3m8 10 3 3-3 3",
  book: "M3 3h6a3 3 0 0 1 3 3 3 3 0 0 1 3-3h6v17h-6a3 3 0 0 0-3 2 3 3 0 0 0-3-2H3V3Zm9 3v16",
  arrow: "M4 12h16m-6-6 6 6-6 6",
  lock: "M6 10h12v11H6zM8 10V6a4 4 0 0 1 8 0v4",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  refresh:
    "M3 8a9 9 0 0 1 16-3l2 3M21 3v5h-5M21 16a9 9 0 0 1-16 3l-2-3M3 21v-5h5",
};
export function Icon({
  name,
  size = 18,
  style,
  className = "",
}: {
  name: string;
  size?: number;
  style?: CSSProperties;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      style={style}
    >
      <path d={paths[name] ?? paths.cube} />
    </svg>
  );
}
export function Logo() {
  return (
    <img
      className="brand-mark"
      src="/brand/logo.svg"
      alt=""
      width={32}
      height={32}
      draggable={false}
    />
  );
}
