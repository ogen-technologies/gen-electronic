import { Camera, Quaternion, Vector3 } from "three";
type Frame = "board" | "world" | "assembly";
const x = new Vector3(1, 0, 0),
  up = new Vector3(0, 1, 0),
  z = new Vector3(0, 0, 1);
const bases = {
  board: [x, z, up],
  world: [x, up, z],
  assembly: [x, z.clone().negate(), up],
};
const ns = "http://www.w3.org/2000/svg";

/** Camera orientation in the document's coordinates, independent of a selected support. */
export class ViewCompass {
  private svg = document.createElementNS(ns, "svg");
  private axes = ["X", "Y", "Z"].map((label) => {
    const group = document.createElementNS(ns, "g"),
      line = document.createElementNS(ns, "line"),
      text = document.createElementNS(ns, "text");
    group.setAttribute("class", "axis-" + label.toLowerCase());
    text.textContent = label;
    group.append(line, text);
    return { group, line, text };
  });
  private previous = new Quaternion();
  private frame: Frame | null = null;
  constructor(host: HTMLElement) {
    this.svg.setAttribute("class", "view-compass");
    this.svg.setAttribute("viewBox", "-30 -30 60 60");
    this.svg.setAttribute("role", "img");
    this.svg.append(...this.axes.map((a) => a.group));
    const center = document.createElementNS(ns, "circle");
    center.setAttribute("r", "2.5");
    this.svg.append(center);
    host.append(this.svg);
  }
  update(camera: Camera, frame: Frame) {
    if (this.frame === frame && this.previous.equals(camera.quaternion)) return;
    this.frame = frame;
    this.previous.copy(camera.quaternion);
    const inverse = camera.quaternion.clone().invert();
    this.svg.setAttribute(
      "aria-label",
      "Orientation " +
        {
          board: "du PCB",
          world: "de la scène physique",
          assembly: "du montage",
        }[frame],
    );
    this.axes.forEach(({ group, line, text }, i) => {
      const v = bases[frame][i]!.clone().applyQuaternion(inverse);
      line.setAttribute("x2", String(v.x * 15));
      line.setAttribute("y2", String(-v.y * 15));
      line.setAttribute("stroke-dasharray", v.z < -0.1 ? "2 2" : "none");
      text.setAttribute("x", String(v.x * 23));
      text.setAttribute("y", String(-v.y * 23));
      if (Math.hypot(v.x, v.y) < 0.15) text.setAttribute("y", "-7");
      group.style.opacity = v.z < -0.35 ? ".72" : "1";
    });
  }
  dispose() {
    this.svg.remove();
  }
}
