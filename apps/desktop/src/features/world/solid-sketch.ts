import * as T from "three";
import type { Vector3 } from "../../../../../packages/contracts";
import { primitiveGeometry } from "./solids";

export type SolidFootprint = { position: Vector3; size: Vector3 };

// Scene coordinates in mm, document coordinates in metres. Keep a single
// preview mesh for the entire drag and commit exactly once on release.
export class SolidSketch {
  private preview: T.Mesh<T.BufferGeometry, T.MeshBasicMaterial> | null = null;
  private start: T.Vector3 | null = null;
  private pointer: number | null = null;
  private kind: string | null = null;
  private height = 15;
  private direction = 1;
  private round = false;
  private dragOnly = false;
  private pointerStart = new T.Vector2();
  private commit: ((shape: SolidFootprint) => void) | null = null;
  constructor(
    private parent: T.Object3D,
    private canvas: HTMLCanvasElement,
    private point: (e: PointerEvent) => T.Vector3 | null,
    private invalidate: () => void,
  ) {}
  configure(
    kind: string | null,
    height: number,
    commit: (shape: SolidFootprint) => void,
    { direction = 1, round = false, dragOnly = false } = {},
  ) {
    if (
      kind !== this.kind ||
      height !== this.height ||
      direction !== this.direction ||
      round !== this.round ||
      dragOnly !== this.dragOnly
    )
      this.cancel();
    this.kind = kind;
    this.height = height;
    this.direction = direction;
    this.round = round;
    this.dragOnly = dragOnly;
    this.commit = commit;
  }
  down(e: PointerEvent) {
    if (!this.kind || e.button !== 0) return false;
    if (this.pointer !== null) return true;
    this.start = this.point(e);
    if (!this.start) return false;
    this.start.round();
    this.pointerStart.set(e.clientX, e.clientY);
    this.pointer = e.pointerId;
    this.preview = new T.Mesh(
      primitiveGeometry(this.kind, { x: 1, y: 1, z: 1 }),
      new T.MeshBasicMaterial({
        color: this.direction < 0 ? 0xff8070 : 0x66b6ff,
        transparent: true,
        opacity: 0.6,
        depthWrite: false,
      }),
    );
    this.parent.add(this.preview);
    this.canvas.setPointerCapture(e.pointerId);
    this.move(e);
    return true;
  }
  move(e: PointerEvent) {
    if (!this.preview || !this.start || this.pointer !== e.pointerId)
      return false;
    const end = this.point(e)?.round();
    if (end) {
      if (this.round) {
        const diameter = Math.max(
          Math.abs(end.x - this.start.x),
          Math.abs(end.z - this.start.z),
          1,
        );
        end.x = this.start.x + Math.sign(end.x - this.start.x || 1) * diameter;
        end.z = this.start.z + Math.sign(end.z - this.start.z || 1) * diameter;
      }
      this.preview.scale.set(
        Math.max(1, Math.abs(end.x - this.start.x)),
        this.height,
        Math.max(1, Math.abs(end.z - this.start.z)),
      );
      this.preview.position.set(
        (this.start.x + end.x) / 2,
        (this.direction * this.height) / 2,
        (this.start.z + end.z) / 2,
      );
      this.invalidate();
    }
    return true;
  }
  up(e: PointerEvent) {
    if (!this.move(e) || !this.preview) return false;
    const { scale, position } = this.preview;
    const shape = {
      size: { x: scale.x / 1000, y: scale.y / 1000, z: scale.z / 1000 },
      position: {
        x: position.x / 1000,
        y: position.y / 1000,
        z: position.z / 1000,
      },
    };
    const dragged =
      Math.hypot(
        e.clientX - this.pointerStart.x,
        e.clientY - this.pointerStart.y,
      ) >= 4;
    this.cancel();
    if (!this.dragOnly || dragged) this.commit?.(shape);
    return true;
  }
  cancel(pointer?: number) {
    if (!this.preview || (pointer !== undefined && pointer !== this.pointer))
      return;
    this.preview.removeFromParent();
    this.preview.geometry.dispose();
    this.preview.material.dispose();
    this.preview = null;
    this.start = null;
    const id = this.pointer;
    this.pointer = null;
    if (id !== null && this.canvas.hasPointerCapture(id))
      this.canvas.releasePointerCapture(id);
    this.invalidate();
  }
}
