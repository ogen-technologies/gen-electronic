import {
  Camera,
  MathUtils,
  Matrix4,
  Plane,
  Raycaster,
  Vector2,
  Vector3,
} from "three";
import type {
  Axis,
  TransformDelta,
  TransformMode,
  TransformResult,
  TransformTarget,
} from "./transform-target";

const ns = "http://www.w3.org/2000/svg";
function node<K extends keyof SVGElementTagNameMap>(tag: K, cls: string) {
  const element = document.createElementNS(ns, tag);
  element.setAttribute("class", cls);
  return element;
}
const axes = ["x", "y", "z"] as const;
const otherAxes: Record<Axis, [Axis, Axis]> = {
  x: ["y", "z"],
  y: ["z", "x"],
  z: ["x", "y"],
};
const zero = (): TransformDelta => ({
  offset: new Vector3(),
  axis: "x",
  degrees: 0,
});
const snap = (v: number, step: number) => Math.round(v / step) * step;
const xy = (v: Vector2) => v.x.toFixed(2) + " " + v.y.toFixed(2);
const closed = (points: Vector2[]) => "M" + points.map(xy).join("L") + "Z";
type Handle = Axis | "plane";
type Gesture = {
  pointer: number;
  target: TransformTarget;
  mode: TransformMode;
  handle: Handle;
  start: Vector2;
  plane: Plane;
  anchor: Vector3 | null;
  previous: Vector3 | null;
  tangent: Vector2;
  angle: number;
  last: TransformDelta;
  result: TransformResult | null;
};
type Actions = {
  camera: () => Camera;
  preview: (result: TransformResult) => void;
  restore: () => void;
  commit: (result: TransformResult) => void;
  invalidate: () => void;
  orbit: (enabled: boolean) => void;
};

/** Draws in CSS pixels over the framebuffer. Handles and their hit regions share
 * the same projection, independently of device pixel ratio and thermal shading. */
export class TransformGizmo {
  private svg = node("svg", "scene-gizmo");
  private origin = node("circle", "gizmo-origin");
  private feedback = node("text", "gizmo-value");
  private handles = new Map<Handle, ReturnType<TransformGizmo["makeHandle"]>>();
  private gesture: Gesture | null = null;
  private target: TransformTarget | null = null;
  private mode: TransformMode = "translate";
  private snapping = true;
  private pending: PointerEvent | null = null;
  private width = 1;
  private height = 1;
  private ringRadius = 1;
  private projection = new Matrix4();
  private basis = new Matrix4();
  private drawKey = "";
  private ray = new Raycaster();
  constructor(
    private host: HTMLElement,
    private actions: Actions,
  ) {
    this.svg.setAttribute("role", "group");
    this.svg.setAttribute("aria-label", "Repère de transformation");
    this.svg.style.display = "none";
    this.handles.set("plane", this.makeHandle("plane"));
    for (const axis of axes) this.handles.set(axis, this.makeHandle(axis));
    this.origin.setAttribute("r", "4");
    this.svg.append(this.origin, this.feedback);
    host.appendChild(this.svg);
    this.svg.addEventListener("pointerdown", this.down);
    this.svg.addEventListener("pointermove", this.move);
    this.svg.addEventListener("pointerup", this.up);
    this.svg.addEventListener("pointercancel", this.lost);
    this.svg.addEventListener("lostpointercapture", this.lost);
    this.svg.addEventListener("keydown", this.key);
    this.svg.addEventListener("wheel", this.wheel, { passive: false });
  }
  private wheel = (e: WheelEvent) => {
    if (this.gesture) e.preventDefault();
    else {
      // The overlay only receives wheel input directly above a handle.
      this.host
        .querySelector("canvas")
        ?.dispatchEvent(new WheelEvent("wheel", e));
      e.preventDefault();
    }
  };
  private makeHandle(handle: Handle) {
    const group = node("g", "gizmo-handle axis-" + handle);
    group.dataset.handle = handle;
    group.setAttribute("role", "button");
    group.setAttribute("tabindex", "0");
    const title = node("title", ""),
      halo = node("path", "gizmo-halo"),
      line = node("path", "gizmo-line"),
      tip = node("path", "gizmo-tip"),
      label = node("text", "gizmo-label"),
      hit = node("path", "gizmo-hit");
    group.append(title, halo, line, tip, label, hit);
    this.svg.appendChild(group);
    return { group, title, halo, line, tip, label, hit };
  }
  get dragging() {
    return this.gesture !== null;
  }
  configure(
    target: TransformTarget | null,
    mode: TransformMode,
    snapping: boolean,
  ) {
    if (
      this.gesture &&
      (target?.key !== this.gesture.target.key || mode !== this.gesture.mode)
    )
      this.cancel();
    this.target = target;
    this.mode = mode;
    this.snapping = snapping;
    this.actions.invalidate();
  }
  reapply() {
    if (this.gesture?.result) this.actions.preview(this.gesture.result);
  }
  private project(v: Vector3) {
    const p = v.clone().project(this.actions.camera());
    return new Vector2(
      ((p.x + 1) * this.width) / 2,
      ((1 - p.y) * this.height) / 2,
    );
  }
  private pointer(e: PointerEvent) {
    const rect = this.host.getBoundingClientRect();
    return new Vector2(e.clientX - rect.left, e.clientY - rect.top);
  }
  private rayAt(p: Vector2) {
    this.ray.setFromCamera(
      new Vector2((2 * p.x) / this.width - 1, 1 - (2 * p.y) / this.height),
      this.actions.camera(),
    );
    return this.ray.ray;
  }
  private circumference(
    t: TransformTarget,
    axis: Axis,
    pivot: Vector3,
    phase: number,
  ) {
    const [a] = otherAxes[axis];
    // Build a right-handed ring even for editor-specific coordinate conventions.
    const frame = t.rotationAxes ?? t.axes,
      v = frame[a],
      w = frame[axis].clone().cross(v);
    const radius = this.ringRadius * { x: 0.9, y: 1, z: 1.1 }[axis];
    return pivot
      .clone()
      .addScaledVector(v, Math.cos(phase) * radius)
      .addScaledVector(w, Math.sin(phase) * radius);
  }
  draw() {
    const t = this.gesture?.target ?? this.target;
    if (!t) {
      this.svg.style.display = "none";
      return;
    }
    const pivot = this.gesture?.result?.pivot ?? t.pivot,
      camera = this.actions.camera();
    const ndc = pivot.clone().project(camera);
    if (
      !this.gesture &&
      (ndc.z < -1 ||
        ndc.z > 1 ||
        Math.abs(ndc.x) > 1.25 ||
        Math.abs(ndc.y) > 1.25)
    ) {
      this.svg.style.display = "none";
      return;
    }
    this.width = this.host.clientWidth;
    this.height = this.host.clientHeight;
    if (!this.width || !this.height) return;
    this.svg.style.display = "";
    const frame = this.mode === "rotate" ? (t.rotationAxes ?? t.axes) : t.axes;
    const projection = new Matrix4().multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    const basis = new Matrix4()
      .makeBasis(frame.x, frame.y, frame.z)
      .setPosition(pivot);
    const last = this.gesture?.last;
    const drawKey = [
      this.mode,
      t.key,
      t.rotate.join(""),
      this.width,
      this.height,
      this.gesture?.handle,
      last?.degrees,
      last?.offset.x,
      last?.offset.y,
      last?.offset.z,
    ].join("/");
    if (
      drawKey === this.drawKey &&
      projection.equals(this.projection) &&
      basis.equals(this.basis)
    )
      return;
    this.drawKey = drawKey;
    this.projection.copy(projection);
    this.basis.copy(basis);
    this.svg.dataset.mode = this.mode;
    this.svg.dataset.target = t.key;
    const p = this.project(pivot);
    const perPixel = ndc
      .clone()
      .add(new Vector3(2 / this.width, 0, 0))
      .unproject(camera)
      .distanceTo(pivot);
    const length = (this.width < 480 ? 53 : 65) * perPixel;
    this.ringRadius = length * 0.79;
    const pointAt = (axis: Axis, factor: number) =>
      this.project(
        pivot.clone().addScaledVector(t.axes[axis], length * factor),
      );
    this.origin.setAttribute("cx", String(p.x));
    this.origin.setAttribute("cy", String(p.y));
    const allowed =
      this.mode === "rotate"
        ? t.rotate
        : this.mode === "extrude"
          ? ["y"]
          : t.translate;
    const [a, b] = t.plane;
    for (const [id, h] of this.handles) {
      let d = "",
        tip = "",
        label: Vector2 | null = null,
        name = "";
      if (id === "plane" && this.mode === "translate") {
        const u = pointAt(a, 0.33).sub(p),
          v = pointAt(b, 0.33).sub(p);
        if (Math.abs(u.cross(v)) > 35) {
          d = closed([
            p.clone().addScaledVector(u, 0.42).addScaledVector(v, 0.42),
            p.clone().add(u).addScaledVector(v, 0.42),
            p.clone().add(u).add(v),
            p.clone().addScaledVector(u, 0.42).add(v),
          ]);
          name = "Déplacer dans le plan " + (a + b).toUpperCase();
        }
      } else if (id !== "plane" && allowed.includes(id)) {
        if (this.mode === "rotate") {
          const ring = Array.from({ length: 64 }, (_, i) =>
            this.project(this.circumference(t, id, pivot, (Math.PI * i) / 32)),
          );
          d = closed(ring);
          // Choose separated screen labels for the three intersecting rings.
          const direction =
            id === "x"
              ? new Vector2(-1, -0.4)
              : id === "y"
                ? new Vector2(1, -0.5)
                : new Vector2(0, 1);
          const outer = ring.reduce((best, c) =>
            c.dot(direction) > best.dot(direction) ? c : best,
          );
          label = outer
            .clone()
            .addScaledVector(outer.clone().sub(p).normalize(), 9);
          name = "Tourner autour de " + id.toUpperCase();
        } else {
          const end = pointAt(id, 1),
            dir = end.clone().sub(p);
          if (dir.length() > 15) {
            dir.normalize();
            const normal = new Vector2(-dir.y, dir.x),
              base = end.clone().addScaledVector(dir, -9);
            d = "M" + xy(p.clone().addScaledVector(dir, 8)) + "L" + xy(base);
            tip = closed([
              end,
              base.clone().addScaledVector(normal, 4),
              base.clone().addScaledVector(normal, -4),
            ]);
            label = end.clone().addScaledVector(dir, 10);
            name =
              this.mode === "extrude"
                ? "Extruder en hauteur"
                : "Déplacer sur " + id.toUpperCase();
          }
        }
      }
      h.group.style.display = d ? "" : "none";
      if (!d) continue;
      h.group.setAttribute("aria-label", name);
      h.title.textContent = name + " · Flèches du clavier pour ajuster";
      h.line.setAttribute("d", d);
      h.halo.setAttribute("d", d);
      h.tip.setAttribute("d", tip);
      h.hit.setAttribute("d", d + tip);
      h.label.textContent = label ? id.toUpperCase() : "";
      if (label) {
        h.label.setAttribute("x", String(label.x));
        h.label.setAttribute("y", String(label.y));
      }
    }
    this.feedback.textContent = "";
    const g = this.gesture;
    if (g?.result) {
      const value =
        g.mode === "rotate"
          ? g.last.degrees.toLocaleString("fr-FR", {
              maximumFractionDigits: 1,
            }) + "°"
          : (g.handle === "plane"
              ? [a, b]
                  .map(
                    (i) =>
                      i.toUpperCase() +
                      " " +
                      g.last.offset[i].toLocaleString("fr-FR", {
                        maximumFractionDigits: 2,
                      }),
                  )
                  .join(" · ")
              : g.last.offset[g.handle].toLocaleString("fr-FR", {
                  maximumFractionDigits: 2,
                })) + " mm";
      this.feedback.textContent = value;
      this.feedback.setAttribute("x", String(p.x + 12));
      this.feedback.setAttribute("y", String(p.y + 24));
    }
  }
  private handleOf(event: Event) {
    return (event.target as Element).closest<SVGElement>("[data-handle]")
      ?.dataset.handle as Handle | undefined;
  }
  private down = (e: PointerEvent) => {
    const handle = this.handleOf(e),
      t = this.target;
    if (e.button !== 0 || !handle || !t || this.gesture) return;
    e.preventDefault();
    e.stopPropagation();
    const start = this.pointer(e),
      ray = this.rayAt(start);
    const [a, b] = t.plane;
    const axis =
      handle === "plane"
        ? t.axes[a].clone().cross(t.axes[b]).normalize()
        : (this.mode === "rotate" ? (t.rotationAxes ?? t.axes) : t.axes)[
            handle
          ];
    const normal =
      handle === "plane" || this.mode === "rotate"
        ? axis
        : ray.direction
            .clone()
            .addScaledVector(axis, -ray.direction.dot(axis))
            .normalize();
    const plane = new Plane().setFromNormalAndCoplanarPoint(normal, t.pivot);
    const anchor = ray.intersectPlane(plane, new Vector3());
    const tangent = new Vector2();
    let previous: Vector3 | null = null;
    if (this.mode === "rotate" && handle !== "plane") {
      if (anchor && Math.abs(ray.direction.dot(axis)) > 0.15)
        previous = anchor.clone().sub(t.pivot).normalize();
      else {
        // An edge-on ring has no stable ray/plane intersection. Its visible
        // tangent still determines rotation on either side of the silhouette.
        let best = Infinity,
          radial = new Vector3();
        for (let i = 0; i < 96; i++) {
          const pt = this.circumference(t, handle, t.pivot, (i * Math.PI) / 48);
          const dist = this.project(pt).distanceToSquared(start);
          if (dist < best) {
            best = dist;
            radial = pt.sub(t.pivot);
          }
        }
        const at = t.pivot.clone().add(radial),
          along = axis.clone().cross(radial);
        tangent.copy(this.project(at.clone().add(along)).sub(this.project(at)));
        if (tangent.lengthSq() < 64) tangent.set(0, -45);
      }
    }
    this.handles.get(handle)?.group.focus({ preventScroll: true });
    this.gesture = {
      pointer: e.pointerId,
      target: t,
      handle,
      mode: this.mode,
      start,
      plane,
      anchor,
      previous,
      tangent,
      angle: 0,
      last: zero(),
      result: null,
    };
    this.svg.dataset.active = handle;
    this.actions.orbit(false);
    this.svg.setPointerCapture(e.pointerId);
  };
  private move = (e: PointerEvent) => {
    if (this.gesture?.pointer !== e.pointerId) return;
    this.pending = e;
    this.actions.invalidate();
  };
  flush() {
    if (this.pending) this.update(this.pending);
    this.pending = null;
  }
  private update(e: PointerEvent) {
    const g = this.gesture;
    if (!g) return;
    const pos = this.pointer(e),
      motion = pos.clone().sub(g.start);
    if (!g.result && motion.length() < 3) return;
    const t = g.target,
      delta = zero(),
      ray = this.rayAt(pos);
    const hit = ray.intersectPlane(g.plane, new Vector3());
    if (g.mode === "rotate" && g.handle !== "plane") {
      delta.axis = g.handle;
      if (g.previous && hit) {
        const next = hit.sub(t.pivot).normalize();
        g.angle += Math.atan2(
          (t.rotationAxes ?? t.axes)[g.handle].dot(
            g.previous.clone().cross(next),
          ),
          g.previous.dot(next),
        );
        g.previous = next;
      } else if (g.tangent.lengthSq())
        g.angle = motion.dot(g.tangent) / g.tangent.lengthSq();
      delta.degrees = snap(
        MathUtils.radToDeg(g.angle),
        this.snapping ? 15 : 0.1,
      );
    } else {
      if (!hit || !g.anchor) return;
      hit.sub(g.anchor);
      for (const ax of g.handle === "plane" ? t.plane : [g.handle])
        delta.offset[ax] = snap(
          hit.dot(t.axes[ax]),
          this.snapping ? t.step : 0.001,
        );
    }
    g.last = delta;
    g.result = t.resolve(delta, g.mode);
    this.actions.preview(g.result);
  }
  private up = (e: PointerEvent) => {
    const g = this.gesture;
    if (!g || g.pointer !== e.pointerId) return;
    this.update(e);
    this.finish();
    if (
      g.result &&
      (g.last.offset.lengthSq() || g.last.degrees % 360) &&
      JSON.stringify(g.result.move) !==
        JSON.stringify(g.target.resolve(zero(), g.mode).move)
    )
      this.actions.commit(g.result);
    else if (g.result) this.actions.restore();
  };
  private finish() {
    const id = this.gesture?.pointer;
    this.gesture = null;
    this.pending = null;
    delete this.svg.dataset.active;
    if (id !== undefined && this.svg.hasPointerCapture(id))
      this.svg.releasePointerCapture(id);
    this.actions.orbit(true);
    this.actions.invalidate();
  }
  private lost = (e: PointerEvent) => {
    if (e.pointerId === this.gesture?.pointer) this.cancel();
  };
  cancel() {
    if (!this.gesture) return;
    this.finish();
    this.actions.restore();
  }
  private key = (e: KeyboardEvent) => {
    const handle = this.handleOf(e),
      t = this.target;
    if (
      !t ||
      !handle ||
      !["ArrowLeft", "ArrowDown", "ArrowRight", "ArrowUp"].includes(e.key) ||
      this.gesture
    )
      return;
    e.preventDefault();
    e.stopPropagation();
    const sign = e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 1;
    const delta = zero();
    delta.axis =
      handle === "plane"
        ? t.plane[e.key === "ArrowLeft" || e.key === "ArrowRight" ? 0 : 1]
        : handle;
    if (this.mode === "rotate") delta.degrees = sign * (this.snapping ? 15 : 1);
    else delta.offset[delta.axis] = sign * (this.snapping ? t.step : 0.1);
    this.actions.commit(t.resolve(delta, this.mode));
  };
  dispose() {
    this.cancel();
    this.svg.remove();
  }
}
