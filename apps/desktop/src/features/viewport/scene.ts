import type { RecordedPoses } from "../assembly/model";
import { ViewCompass } from "./view-compass";
import { TransformGizmo } from "./transform-gizmo";
import {
  boardTarget,
  assemblyTarget,
  featureDepthTarget,
  type TransformResult,
  type TransformMode,
} from "./transform-target";
import {
  movedAssembly,
  movedComponents,
  type EntityMove,
} from "../../core/movement";
import { assembly, itemBounds, transform } from "../assembly/model";
import { editFeature, type DrawingTool } from "../assembly/part-design";
import { AssemblyLayer } from "../assembly/layer";
import {
  enterBoard,
  inspectMountedWorld,
  selectAssemblyEntity,
  useAssemblyUi,
} from "../assembly/state";
import * as THREE from "three";
import { SolidSketch, type SolidFootprint } from "../world/solid-sketch";
import { PhysicalLayer } from "../world/scene";
import { ThermalField } from "./thermal-field";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { AdaptiveQuality, qualityLevels, type RenderQuality } from "./quality";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type {
  AssemblyPart,
  ComponentDefinition,
  ComponentInstance,
  ProjectSnapshot,
  ComponentReading,
  BoardTemperature,
  Airwire,
  Point,
  SessionView,
  PinRef,
} from "../../../../../packages/contracts";
import { disposeTree } from "./models";
import { boardMesh, copperMesh, pcbDrills } from "./pcb-mesh";
import { fitPcbDistance, pcbBounds } from "./pcb-framing";
import { DemandLoop } from "./render-loop";
import { SimulationMarkers } from "./simulation-markers";
import { PartGraph } from "./part-graph";
export type TargetInfo = {
  key: string;
  name: string;
  rotate: boolean;
  step: number;
  extrude: boolean;
};
type Callbacks = {
  select: (id: string | null, additive?: boolean) => void;
  commit: (move: EntityMove) => Promise<boolean>;
  target: (info: TargetInfo | null) => void;
  failure?: (message: string) => void;
  recovered?: () => void;
  connect?: (from: PinRef, to: PinRef) => void;
  hover?: (
    pin: { pin: PinRef; name: string; x: number; y: number } | null,
  ) => void;
};
type PartSketch = {
  kind: "box" | "cylinder";
  height: number;
  top?: number;
  part?: AssemblyPart;
  commit: (shape: SolidFootprint) => void;
};

export class BoardScene {
  private machine = new AssemblyLayer(() => this.invalidate());
  private machineOpen = false;
  private gizmo: TransformGizmo;
  private compass: ViewCompass;
  private transformMode: "translate" | "rotate" = "translate";
  private snapping = true;
  private editsLocked = false;
  private assemblyEditing = true;
  private physicalSelection = {
    open: false,
    id: "",
    device: false,
    editable: true,
    live: false,
    extrude: false,
    drawing: false,
  };
  private targetInfo = "";
  private machineSelected: string | null = null;
  private machinePoses: RecordedPoses = {};
  private machinePositions: Record<string, number> = {};
  readonly sketch: SolidSketch;
  private partSketch: SolidSketch;
  private partPlane = new THREE.Group();
  private partTool: DrawingTool = "select";
  private featureIndex = -1;
  private drawingEnabled = true;
  private depthPreview: THREE.Mesh<
    THREE.BufferGeometry,
    THREE.MeshBasicMaterial
  > | null = null;
  readonly physical: PhysicalLayer;
  private mountedWorlds = new Map<string, PhysicalLayer>();
  private sketchPlane = new THREE.Group();
  private worldMount: string | null = null;
  private worldProject: ProjectSnapshot | null = null;
  private field = new ThermalField();
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private perspective = new THREE.PerspectiveCamera(38, 1, 0.1, 2000);
  private orthographic = new THREE.OrthographicCamera(
    -100,
    100,
    100,
    -100,
    0.1,
    2000,
  );
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera =
    this.perspective;
  private environment: THREE.WebGLRenderTarget | null = null;
  private quality: RenderQuality = "auto";
  private softwareRasterizer = false;
  private cameraGesture = false;
  private reducedResolution = false;
  private adaptive = new AdaptiveQuality();
  private contextLost = false;
  private pendingPin: PinRef | null = null;
  private pins = new THREE.Group();
  private controls: OrbitControls;
  private content = new THREE.Group();
  private graph = new PartGraph(this.content);
  private parts = this.graph.parts;
  private dirtyParts = new Set<string>();
  private previewIds: string[] = [];
  private links: Airwire[] = [];
  private markers = new SimulationMarkers();
  private simulationTime = 0;
  private board = new THREE.Group();
  private routing = new THREE.Group();
  private rats = new THREE.Group();
  private boardKey = "";
  private boardSpan = 0;
  private routingKey = "";
  private netsKey = "";
  private loop: DemandLoop;
  private shadows: THREE.DirectionalLight;
  private ratsVisible = false;
  private renderCount = 0;
  private project: ProjectSnapshot | null = null;
  private observer: ResizeObserver;
  private selection: THREE.BoxHelper[] = [];
  private selected: string[] = [];
  private ray = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private tool = "select";
  private activePointer: number | null = null;
  private pendingPointer: PointerEvent | null = null;
  private down = { x: 0, y: 0 };
  private disposed = false;
  private thermal = false;
  private ambient?: number;
  private boardField: BoardTemperature | null = null;
  private fieldLayer = 0;
  private grid = new THREE.GridHelper(600, 60, "#30414e", "#1d2d3a");
  private gridEnabled = false;
  private currentReadings: Record<string, ComponentReading> = {};
  constructor(
    private element: HTMLDivElement,
    private callbacks: Callbacks,
  ) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    const gl = this.renderer.getContext(),
      debug = gl.getExtension("WEBGL_debug_renderer_info");
    const rendererName = debug
      ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL))
      : "";
    this.softwareRasterizer =
      /swiftshader|llvmpipe|softpipe|software rasterizer/i.test(rendererName);
    if (this.softwareRasterizer) this.adaptive.level = "fast";
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));
    this.renderer.setClearColor("#0b1423");
    this.renderer.shadowMap.enabled = false;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.3;
    element.appendChild(this.renderer.domElement);
    this.camera.position.set(110, 150, 145);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    const sketch = (plane: THREE.Group) =>
      new SolidSketch(
        plane,
        this.renderer.domElement,
        (e) => {
          this.updateRay(e);
          const ray = this.ray.ray
            .clone()
            .applyMatrix4(plane.matrixWorld.clone().invert());
          return ray.intersectPlane(
            new THREE.Plane(new THREE.Vector3(0, 1, 0), 0),
            new THREE.Vector3(),
          );
        },
        this.invalidate,
      );
    this.sketch = sketch(this.sketchPlane);
    this.partSketch = sketch(this.partPlane);
    this.partPlane.matrixAutoUpdate = false;
    this.physical = new PhysicalLayer(this.invalidate);
    this.compass = new ViewCompass(element);
    this.gizmo = new TransformGizmo(element, {
      camera: () => this.camera,
      preview: this.previewTransform,
      restore: this.restoreTransform,
      commit: (result) => {
        const move = result.move;
        if (move.space === "part-depth") {
          const feature = move.part.features[move.index];
          void (
            feature && feature.depth !== move.depth
              ? editFeature(move.part, move.index, {
                  ...feature,
                  depth: move.depth,
                })
              : Promise.resolve(false)
          ).finally(() => this.clearDepthPreview());
          return;
        }
        this.previewTransform(result);
        void this.callbacks.commit(move).then((ok) => {
          if (!ok && !this.disposed) {
            this.restoreTransform();
            this.gizmo.reapply();
          }
        });
      },
      invalidate: this.invalidate,
      orbit: (enabled) => {
        this.controls.enabled = enabled;
        this.callbacks.hover?.(null);
      },
    });
    this.scene.add(
      this.physical.root,
      this.machine.root,
      this.sketchPlane,
      this.partPlane,
    );
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.1;
    this.controls.minDistance = 40;
    this.controls.maxDistance = 450;
    this.controls.maxPolarAngle = Math.PI;
    this.loop = new DemandLoop((time) => {
      if (this.contextLost || this.disposed) return false;
      try {
        const moving = !this.gizmo.dragging && this.controls.update();
        // Preserve the drawing resolution throughout a precision edit and its save.
        const navigating =
          !this.gizmo.dragging && (this.cameraGesture || moving);
        if (this.softwareRasterizer && this.reducedResolution !== navigating) {
          this.reducedResolution = navigating;
          this.setRenderResolution();
        }
        const distance = this.camera.position.distanceTo(this.controls.target);
        if (this.grid.visible)
          this.grid.scale.setScalar(
            10 ** Math.floor(Math.log10(Math.max(1, distance) / 100)),
          );
        const near = Math.max(0.1, distance / 5000),
          far = Math.max(2000, distance * 10);
        if (this.camera.near !== near || this.camera.far !== far) {
          this.camera.near = near;
          this.camera.far = far;
          this.camera.updateProjectionMatrix();
        }
        if (this.graph.pending && this.graph.continueBuild(4)) {
          this.gizmo.reapply();
          this.renderer.shadowMap.needsUpdate = true;
          this.refreshSelection();
          this.readings(this.currentReadings, this.thermal, true);
        }
        if (this.pendingPointer) {
          const event = this.pendingPointer;
          this.pendingPointer = null;
          if (!this.gizmo.dragging && !this.cameraGesture)
            this.callbacks.hover?.(this.nearestPin(event));
        }
        if (
          this.quality === "auto" &&
          this.adaptive.observe(time, moving || this.graph.pending > 0)
        )
          this.applyQuality();
        this.gizmo.flush();
        this.flushDirtyParts();
        this.renderer.render(this.scene, this.camera);
        this.gizmo.draw();
        this.compass.update(
          this.camera,
          this.machineOpen
            ? "assembly"
            : this.physicalSelection.open
              ? "world"
              : "board",
        );
        this.renderCount++;
        return moving || this.graph.pending > 0;
      } catch (error) {
        this.loop.dispose();
        this.callbacks.failure?.(
          error instanceof Error ? error.message : String(error),
        );
        return false;
      }
    });
    this.controls.addEventListener("change", this.invalidate);
    this.controls.addEventListener("start", this.startCameraGesture);
    this.controls.addEventListener("end", this.endCameraGesture);
    this.makeEnvironment();
    this.scene.add(new THREE.HemisphereLight("#e4fff5", "#5d6579", 2.8));
    const key = new THREE.DirectionalLight("#ffffff", 3.4);
    this.shadows = key;
    key.position.set(-40, 120, 70);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -110;
    key.shadow.camera.right = 110;
    key.shadow.camera.top = 110;
    key.shadow.camera.bottom = -110;
    key.shadow.normalBias = 0.15;
    this.scene.add(key);
    const rim = new THREE.DirectionalLight("#82b9ce", 1.6);
    rim.position.set(80, 50, -100);
    this.scene.add(rim);
    this.grid.visible = false;
    // Draw the construction grid first so solid faces occlude it from either side.
    this.grid.renderOrder = -1000;
    this.grid.material.depthWrite = false;
    this.content.add(
      this.board,
      this.routing,
      this.rats,
      this.pins,
      this.markers.mesh,
    );
    this.scene.add(this.grid, this.content);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(element);
    this.renderer.domElement.addEventListener("dblclick", this.machineDouble);
    this.renderer.domElement.addEventListener(
      "pointerdown",
      this.pointerDown,
      true,
    );
    this.renderer.domElement.addEventListener("pointermove", this.pointerMove);
    this.renderer.domElement.addEventListener("pointerup", this.pointerUp);
    this.renderer.domElement.addEventListener(
      "pointercancel",
      this.pointerCancel,
    );
    this.renderer.domElement.addEventListener(
      "lostpointercapture",
      this.pointerCancel,
    );
    this.renderer.domElement.addEventListener(
      "webglcontextlost",
      this.onContextLost,
    );
    this.renderer.domElement.addEventListener(
      "webglcontextrestored",
      this.onContextRestored,
    );
    this.renderer.domElement.addEventListener(
      "pointerleave",
      this.pointerLeave,
    );
    window.addEventListener("blur", this.pointerCancel);
    window.addEventListener("keydown", this.keyDown, true);
    this.resize();
    this.invalidate();
  }
  private startCameraGesture = () => {
    this.cameraGesture = true;
    this.invalidate();
  };
  private endCameraGesture = () => {
    this.cameraGesture = false;
    this.invalidate();
  };
  private setRenderResolution() {
    const level =
      qualityLevels[
        this.quality === "auto" ? this.adaptive.level : this.quality
      ];
    const pixels = this.element.clientWidth * this.element.clientHeight;
    const softwareCap =
      this.softwareRasterizer &&
      pixels > 0 &&
      (this.quality === "auto" || this.quality === "fast")
        ? Math.sqrt((this.reducedResolution ? 110000 : 600000) / pixels)
        : Infinity;
    const ratio = Math.min(devicePixelRatio, level.ratio, softwareCap);
    if (Math.abs(this.renderer.getPixelRatio() - ratio) > 0.001)
      this.renderer.setPixelRatio(ratio);
  }
  private resize = () => {
    const w = this.element.clientWidth,
      h = this.element.clientHeight;
    if (!w || !h) return;
    this.setRenderResolution();
    this.renderer.setSize(w, h);
    this.updateProjection(w, h);
    this.invalidate();
  };
  private updateProjection(w: number, h: number) {
    if (!w || !h) return;
    if (this.camera instanceof THREE.PerspectiveCamera)
      this.camera.aspect = w / h;
    else {
      const height = this.camera.top - this.camera.bottom;
      this.camera.left = (-height * w) / h / 2;
      this.camera.right = (height * w) / h / 2;
    }
    this.camera.updateProjectionMatrix();
  }
  invalidate = () => {
    this.loop?.invalidate();
  };
  metrics() {
    return {
      frames: this.renderCount,
      modelBuilds: this.graph.builds,
      ...this.graph.metrics(),
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
    };
  }
  setQuality(quality: RenderQuality) {
    this.quality = quality;
    this.applyQuality();
  }
  private applyQuality() {
    const value =
      qualityLevels[
        this.quality === "auto" ? this.adaptive.level : this.quality
      ];
    this.setRenderResolution();
    this.updateShadows();
    this.graph.setLabelsVisible(value.labels && !this.thermal);
    this.resize();
  }
  private updateShadows() {
    // Orbital camera changes reuse the same shadow map. Reserve automatic
    // shadows for small boards with a hardware renderer.
    const enabled =
      this.quality === "high" ||
      (this.quality === "auto" &&
        this.adaptive.level !== "fast" &&
        !this.softwareRasterizer &&
        !this.machineOpen &&
        !!this.project &&
        this.project.components.length <= 48);
    if (this.renderer.shadowMap.enabled !== enabled) {
      this.renderer.shadowMap.enabled = enabled;
      this.renderer.shadowMap.needsUpdate = true;
      this.invalidate();
    }
  }
  private makeEnvironment() {
    this.environment?.dispose();
    const generator = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.environment = generator.fromScene(room, 0.04);
    room.dispose();
    generator.dispose();
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = 0.35;
  }
  private onContextLost = (event: Event) => {
    event.preventDefault();
    this.contextLost = true;
    this.callbacks.failure?.(
      "Le contexte graphique a été interrompu. Restauration du rendu en cours…",
    );
  };
  private onContextRestored = () => {
    if (this.disposed) return;
    this.contextLost = false;
    this.makeEnvironment();
    this.renderer.shadowMap.needsUpdate = true;
    this.callbacks.recovered?.();
    this.resize();
  };
  private clear(group: THREE.Group) {
    disposeTree(group);
    group.clear();
  }
  private syncBoard(p: ProjectSnapshot) {
    const drills = pcbDrills(p);
    const boardKey = JSON.stringify([
      p.board.width,
      p.board.height,
      p.board.thickness,
      drills,
    ]);
    let changed = false;
    if (boardKey !== this.boardKey) {
      this.boardKey = boardKey;
      const board = boardMesh(p, drills);
      board.applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
      this.clear(this.board);
      this.board.add(board);
      changed = true;
    }
    const size = Math.hypot(p.board.width, p.board.height) * 0.55 + 12;
    if (this.boardSpan !== size) {
      this.boardSpan = size;
      this.controls.maxDistance = 3000000;
      this.perspective.far = this.orthographic.far = 4000000;
      this.camera.updateProjectionMatrix();
      this.shadows.position.setLength(size * 1.5 + 100);
      this.shadows.shadow.camera.far = size * 3 + 200;
      this.shadows.shadow.camera.left = -size;
      this.shadows.shadow.camera.right = size;
      this.shadows.shadow.camera.top = size;
      this.shadows.shadow.camera.bottom = -size;
      this.shadows.shadow.camera.updateProjectionMatrix();
    }
    // Via positions and land profiles are already part of the drill key.
    const routingKey = JSON.stringify(p.traces);
    if (changed || routingKey !== this.routingKey) {
      this.routingKey = routingKey;
      this.clear(this.routing);
      const copper = copperMesh(p, drills);
      copper.applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
      this.routing.add(copper);
      changed = true;
    }
    return changed;
  }
  setProject(
    p: ProjectSnapshot,
    airwires: Airwire[] = [],
    silkscreen?: Record<string, Point>,
  ) {
    if (
      this.project &&
      (this.project.id !== p.id ||
        this.project.board.width !== p.board.width ||
        this.project.board.height !== p.board.height ||
        this.project.assembly?.active !== p.assembly?.active)
    )
      this.cancelGesture();
    const first = !this.project;
    this.project = p;
    this.updateShadows();
    if (!this.gizmo.dragging) this.previewIds = [];
    let changed = this.graph.sync(p, 4, silkscreen);
    if (this.syncBoard(p)) changed = true;
    this.gizmo.reapply();
    const netsKey = JSON.stringify([
      p.board.width,
      p.board.height,
      airwires,
      p.components.map((c) => [c.id, c.definitionId, c.position, c.rotation]),
      p.definitions.map((d) => [d.id, d.pins]),
    ]);
    if (netsKey !== this.netsKey) {
      this.netsKey = netsKey;
      this.clear(this.rats);
      this.links = airwires;
      const points: THREE.Vector3[] = [];
      for (const wire of airwires) {
        const from = this.pinPosition(wire.from),
          to = this.pinPosition(wire.to);
        if (from && to) points.push(from, to);
      }
      if (points.length) {
        const lines = new THREE.LineSegments(
          new THREE.BufferGeometry().setFromPoints(points),
          new THREE.LineDashedMaterial({
            color: "#9bbdd7",
            transparent: true,
            opacity: 0.45,
            dashSize: 1,
            gapSize: 1,
          }),
        );
        lines.computeLineDistances();
        this.rats.add(lines);
      }
      this.rats.visible = this.ratsVisible && !this.thermal;
      changed = true;
    }
    if (changed) {
      this.renderer.shadowMap.needsUpdate = true;
      this.refreshSelection();
      this.readings(this.currentReadings, this.thermal, true);
      this.invalidate();
    }
    this.refreshPins();
    this.syncTransform();
    if (this.graph.pending) this.invalidate();
    if (first) this.view("fit");
  }
  // Keep the live rubber bands attached to the previewed pad positions.
  // Reuse the same GPU buffer throughout the gesture.
  private updateLinks() {
    const lines = this.rats.children[0];
    if (!(lines instanceof THREE.LineSegments)) return;
    const pos = lines.geometry.getAttribute("position");
    const distance = lines.geometry.getAttribute("lineDistance");
    let i = 0,
      length = 0;
    for (const wire of this.links) {
      const a = this.pinPosition(wire.from),
        b = this.pinPosition(wire.to);
      if (!a || !b) continue;
      distance.setX(i, length);
      pos.setXYZ(i++, a.x, a.y, a.z);
      length += a.distanceTo(b);
      distance.setX(i, length);
      pos.setXYZ(i++, b.x, b.y, b.z);
    }
    pos.needsUpdate = distance.needsUpdate = true;
    lines.geometry.computeBoundingSphere();
  }
  private pinPosition(n: PinRef) {
    return this.project
      ? this.graph.pinPosition(
          n,
          this.project,
          this.previewIds.includes(n.componentId),
        )
      : null;
  }
  setRatsnest(show: boolean) {
    if (this.ratsVisible === show) return;
    this.ratsVisible = show;
    this.rats.visible = show && !this.thermal;
    this.invalidate();
  }
  setTool(tool: string) {
    if (this.tool !== tool) this.cancelGesture();
    this.tool = tool;
    this.pendingPin = null;
    this.refreshPins();
    this.renderer.domElement.style.cursor =
      tool === "connect" ? "crosshair" : "";
    this.syncTransform();
  }
  select(ids: string[]) {
    if (
      ids.length === this.selected.length &&
      ids.every((id, i) => this.selected[i] === id)
    )
      return;
    this.selected = [...ids];
    this.refreshSelection();
    this.syncTransform();
  }
  private refreshSelection() {
    const ids = this.selected;
    for (const helper of this.selection) {
      this.scene.remove(helper);
      helper.geometry.dispose();
      (helper.material as THREE.Material).dispose();
    }
    this.selection = [];
    for (const id of ids) {
      const part = this.parts.get(id);
      if (!part) continue;
      const helper = new THREE.BoxHelper(part, "#66b6ff");
      (helper.material as THREE.LineBasicMaterial).transparent = true;
      (helper.material as THREE.LineBasicMaterial).opacity = 0.75;
      this.scene.add(helper);
      this.selection.push(helper);
    }
    this.invalidate();
  }
  readings(
    readings: Record<string, ComponentReading>,
    thermal: boolean,
    force = false,
    time = this.simulationTime,
    ambient = this.ambient,
    boardField = this.boardField,
    layer = this.fieldLayer,
  ) {
    if (
      !force &&
      this.currentReadings === readings &&
      this.thermal === thermal &&
      ambient === this.ambient &&
      boardField === this.boardField &&
      layer === this.fieldLayer &&
      time === this.simulationTime
    )
      return;
    this.ambient = ambient;
    this.boardField = boardField;
    this.fieldLayer = layer;
    this.simulationTime = time;
    if (this.project)
      this.markers.update(
        this.project,
        readings,
        time,
        this.renderer.getPixelRatio(),
      );
    if (thermal && this.project)
      this.field.update(
        this.project,
        readings,
        this.ambient ?? this.project.simulationSettings.ambient,
        boardField,
        layer,
      );
    this.scene.overrideMaterial =
      thermal && !this.machineOpen ? this.field.material : null;
    this.markers.mesh.visible &&= !thermal;
    this.grid.visible = this.gridEnabled && !thermal;
    const modeChanged = this.thermal !== thermal;
    if (modeChanged) {
      this.physical.setThermal(thermal);
      for (const layer of this.mountedWorlds.values())
        layer.setThermal(thermal);
    }
    this.currentReadings = readings;
    this.thermal = thermal;
    if (modeChanged) this.applyQuality();
    this.rats.visible = this.ratsVisible && !thermal;
    for (const [id, part] of this.parts) {
      const r = readings[id];
      const key = `${thermal}:${r?.state}:${r?.temperature}:${r?.current}`;
      if (!force && !modeChanged && part.userData.readingKey === key) continue;
      part.userData.readingKey = key;
      this.graph.appearance(id, r);
    }
    this.invalidate();
  }
  setGrid(enabled: boolean) {
    this.gridEnabled = enabled;
    this.grid.visible = enabled && !this.thermal;
    this.invalidate();
  }
  setMachine(
    p: ProjectSnapshot | null,
    selected: string | null,
    selection: string[],
    hidden: string[],
    worldMount: string | null,
    silkscreens?: SessionView["silkscreens"],
  ) {
    const open = !!p,
      changed = open !== this.machineOpen;
    this.machineOpen = open;
    this.updateShadows();
    this.machineSelected = selected;
    this.content.visible = !open;
    if (!open) this.physical.root.visible = false;
    this.machine.root.visible = open;

    if (p) this.machine.sync(p, selection, hidden, silkscreens);
    else if (changed) this.machine.clear();
    this.scene.overrideMaterial =
      this.thermal && !open ? this.field.material : null;
    for (const h of this.selection) h.visible = !open;
    if (p !== this.worldProject || this.worldMount !== worldMount) {
      this.worldProject = p;
      this.worldMount = worldMount;
      this.syncWorlds(p);
    }
    if (changed) this.cancelGesture();
    this.syncTransform();
    this.invalidate();
  }
  private syncWorlds(p: ProjectSnapshot | null, poseOnly = false) {
    const keep = new Set<string>();
    if (p) {
      const a = assembly(p),
        mounts = a.mounts.filter((m) => m.designId === a.active);
      const active = mounts.find((m) => m.id === this.worldMount) ?? mounts[0];
      this.physical.root.visible = !!active;
      const upright = new THREE.Matrix4().makeRotationX(Math.PI / 2);
      for (const m of a.mounts) {
        const basis = this.machine.root.matrix
          .clone()
          .multiply(transform(a, m, this.machinePositions, this.machinePoses))
          .multiply(upright);
        if (m === active) {
          this.physical.place(basis);
          basis.decompose(
            this.sketchPlane.position,
            this.sketchPlane.quaternion,
            this.sketchPlane.scale,
          );
          this.sketchPlane.updateMatrixWorld(true);
          continue;
        }
        const board =
          m.designId === a.active
            ? p
            : a.designs.find((d) => d.id === m.designId);
        if (!board?.world) continue;
        keep.add(m.id);
        let layer = this.mountedWorlds.get(m.id);
        if (!layer) {
          layer = new PhysicalLayer(this.invalidate);
          this.mountedWorlds.set(m.id, layer);
          this.scene.add(layer.root);
        }
        layer.callbacks = {
          clear: () => {},
          inspect: (id, device) =>
            void inspectMountedWorld(m.designId, m.id, id, device),
        };
        if (!poseOnly) layer.setProject(board, board.world);
        layer.place(basis);
        layer.setThermal(this.thermal);
      }
    }
    for (const [id, layer] of this.mountedWorlds)
      if (!keep.has(id)) {
        layer.dispose();
        this.mountedWorlds.delete(id);
      }
  }
  isolate(enabled: boolean, selection: string[], worldId: string) {
    this.graph.isolate(enabled && !this.machineOpen ? selection : null);
    this.renderer.shadowMap.needsUpdate = true;
    this.board.visible = this.routing.visible = !enabled;
    this.rats.visible = !enabled && this.ratsVisible && !this.thermal;
    if (this.machineOpen) {
      this.machine.isolate(enabled ? selection : null);
      this.physical.isolate(enabled ? worldId : null);
      for (const layer of this.mountedWorlds.values())
        layer.root.visible = !enabled;
    }
    this.invalidate();
  }
  captureCamera() {
    return {
      top: this.camera === this.orthographic,
      height: this.orthographic.top - this.orthographic.bottom,
      fov: this.perspective.fov,
      zoom: this.camera.zoom,
      at: this.controls.target.clone(),
      position: this.camera.position.clone(),
      up: this.camera.up.clone(),
    };
  }
  // Linked cameras follow the same input without independent inertial steps.
  // Both software renderers switch resolution for the same gesture.
  linkCamera(peer: BoardScene) {
    let syncing = false;
    const follow = (source: BoardScene, target: BoardScene) => {
      const controls = source.controls;
      const previousDamping = controls.enableDamping;
      controls.enableDamping = false;
      const copy = () => {
        if (syncing) return;
        syncing = true;
        try {
          target.restoreCamera(source.captureCamera());
        } finally {
          syncing = false;
        }
      };
      controls.addEventListener("start", target.startCameraGesture);
      controls.addEventListener("change", copy);
      controls.addEventListener("end", target.endCameraGesture);
      return () => {
        controls.removeEventListener("start", target.startCameraGesture);
        controls.removeEventListener("change", copy);
        controls.removeEventListener("end", target.endCameraGesture);
        controls.enableDamping = previousDamping;
      };
    };
    const forward = follow(this, peer);
    const reverse = follow(peer, this);
    return () => {
      forward();
      reverse();
    };
  }
  restoreCamera(saved: ReturnType<BoardScene["captureCamera"]>) {
    this.cancelGesture();
    this.camera = saved.top ? this.orthographic : this.perspective;
    this.controls.object = this.camera;
    this.controls.enableRotate = !saved.top;
    this.controls.mouseButtons.LEFT = saved.top
      ? THREE.MOUSE.PAN
      : THREE.MOUSE.ROTATE;
    this.controls.minDistance = 3;
    this.orthographic.top = saved.height / 2;
    this.orthographic.bottom = -saved.height / 2;
    this.perspective.fov = saved.fov;
    this.camera.zoom = saved.zoom;
    this.camera.position.copy(saved.position);
    this.camera.up.copy(saved.up);
    this.controls.target.copy(saved.at);
    // A linked orbit only changes the camera. Reallocating the drawing
    // buffer on every pointer event would clear the peer's current frame.
    this.updateProjection(this.element.clientWidth, this.element.clientHeight);
    this.controls.update();
    this.invalidate();
  }
  showMachineFrame(
    positions: Record<string, number>,
    temperatures: Record<string, number> | null,
    poses: RecordedPoses = {},
  ) {
    if (this.machineOpen && this.project) {
      this.machinePositions = positions;
      this.machinePoses = poses;
      this.machine.display(this.project, positions, poses);
      if (this.project.world || this.mountedWorlds.size)
        this.syncWorlds(this.project, true);
      this.gizmo.reapply();
      this.machine.temperature(temperatures);
    }
  }
  private machineDouble = (event: MouseEvent) => {
    if (!this.machineOpen || !this.project || useAssemblyUi.getState().wiring)
      return;
    this.updateRay(event as PointerEvent);
    const mountDistance = this.machine.hitDistance(this.ray);
    if (
      [this.physical, ...this.mountedWorlds.values()].some(
        (layer) => layer.hitDistance(this.ray) < mountDistance,
      )
    )
      return;
    const id = this.machine.pick(this.ray),
      m = assembly(this.project).mounts.find((v) => v.id === id);
    if (m) enterBoard(m.designId, true);
  };
  frameEnvironment(objectId?: string) {
    this.cancelGesture();
    this.camera = this.perspective;
    this.controls.object = this.camera;
    this.controls.minDistance = 3;
    this.controls.enableRotate = true;
    this.controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
    this.camera.fov = 42;
    const bounds = this.physical.bounds(objectId);
    if (this.machineOpen && !objectId) {
      bounds.union(this.machine.visibleBounds());
      for (const layer of this.mountedWorlds.values())
        bounds.union(layer.bounds());
    }
    if (!this.machineOpen && !objectId)
      bounds.union(new THREE.Box3().setFromObject(this.board));
    const center = bounds.getCenter(new THREE.Vector3());
    const radius = Math.max(
      3,
      bounds.getSize(new THREE.Vector3()).length() / 2,
    );
    const aspect =
      this.element.clientWidth / Math.max(1, this.element.clientHeight);
    const distance =
      (1.12 * radius) /
      Math.sin(Math.atan(Math.tan((Math.PI * 42) / 360) * Math.min(1, aspect)));
    this.controls.target.copy(center);
    this.camera.position
      .copy(center)
      .addScaledVector(new THREE.Vector3(4, 3, 5).normalize(), distance);
    this.resize();
    this.controls.update();
    this.invalidate();
  }
  view(mode: "top" | "bottom" | "iso" | "fit" | "selection") {
    this.cancelGesture();
    const p = this.project;
    if (!p) return;
    const bounds = this.machineOpen ? new THREE.Box3() : pcbBounds(p);
    if (this.machineOpen) {
      const chosen = useAssemblyUi.getState().selected;
      if (mode === "selection") bounds.copy(this.machine.selectionBounds());
      else {
        bounds.copy(this.machine.visibleBounds());
        if (this.physical.root.visible) bounds.union(this.physical.bounds());
        for (const layer of this.mountedWorlds.values())
          bounds.union(layer.bounds());
      }
      if (mode === "selection" && this.physicalSelection.id)
        bounds.copy(this.physical.bounds(this.physicalSelection.id));
      if (mode !== "selection") {
        const a = assembly(p);
        for (const part of a.parts) {
          if (useAssemblyUi.getState().hiddenParts.includes(part.id)) continue;
          bounds.union(
            itemBounds(p, a, part)
              .applyMatrix4(transform(a, part))
              .applyMatrix4(this.machine.root.matrixWorld),
          );
        }
      }
      if (bounds.isEmpty() && mode === "selection") {
        const a = assembly(p),
          item = [...a.parts, ...a.mounts].find((v) => v.id === chosen);
        if (item && !useAssemblyUi.getState().hiddenParts.includes(item.id))
          bounds
            .copy(itemBounds(p, a, item))
            .applyMatrix4(transform(a, item))
            .applyMatrix4(this.machine.root.matrixWorld);
      }
      if (bounds.isEmpty()) return;
    } else if (
      mode === "selection" &&
      this.physicalSelection.open &&
      this.physicalSelection.id
    ) {
      bounds.copy(this.physical.bounds(this.physicalSelection.id));
      if (bounds.isEmpty()) return;
    } else if (mode === "selection" && this.selected.length) {
      bounds.makeEmpty();
      this.flushDirtyParts();
      for (const id of this.selected) {
        const part = this.parts.get(id);
        if (part) bounds.expandByObject(part);
      }
      if (bounds.isEmpty()) return;
    }
    const center = bounds.getCenter(new THREE.Vector3()),
      size = bounds.getSize(new THREE.Vector3());
    const aspect =
      this.element.clientWidth / Math.max(1, this.element.clientHeight);
    if (mode === "top" || mode === "bottom") this.camera = this.orthographic;
    else if (mode === "iso") this.camera = this.perspective;
    this.controls.object = this.camera;
    const directionBefore = this.camera.position
      .clone()
      .sub(this.controls.target);
    this.controls.target.copy(center);
    if (this.camera instanceof THREE.OrthographicCamera) {
      const height = Math.max(size.z, size.x / aspect) * 1.2;
      this.camera.top = height / 2;
      this.camera.bottom = -height / 2;
      this.camera.left = (-height * aspect) / 2;
      this.camera.right = (height * aspect) / 2;
      this.camera.zoom = 1;
      this.camera.up.set(0, 0, -1);
      const underside =
        mode === "bottom" || (mode !== "top" && directionBefore.y < 0);
      this.camera.position
        .copy(center)
        .add(
          new THREE.Vector3(
            0,
            (underside ? -1 : 1) * Math.max(200, size.y * 4),
            0.001,
          ),
        );
      this.controls.enableRotate = false;
      this.controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
    } else {
      const fov = THREE.MathUtils.degToRad(this.camera.fov),
        radius = size.length() / 2;
      const direction =
        mode === "iso" ? new THREE.Vector3(1, 1.3, 1.4) : directionBefore;
      if (direction.lengthSq() < 0.01) direction.set(1, 1.3, 1.4);
      const distance =
        this.machineOpen || mode === "selection"
          ? (radius /
              Math.sin(
                Math.min(fov, 2 * Math.atan(Math.tan(fov / 2) * aspect)) / 2,
              )) *
            1.12
          : fitPcbDistance(size, direction, fov, aspect);
      this.camera.position
        .copy(center)
        .add(direction.normalize().multiplyScalar(distance));
      this.camera.up.set(0, 1, 0);
      this.controls.enableRotate = true;
      this.controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
      this.controls.minDistance = 3;
    }
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(center);
    this.controls.update();
    this.invalidate();
  }
  private refreshPins() {
    this.clear(this.pins);
    if (!this.project || this.tool !== "connect") return;
    const points: THREE.Vector3[] = [];
    for (const c of this.project.components) {
      const d = this.graph.definitions.get(c.definitionId);
      for (const p of d?.pins ?? []) {
        const point = this.pinPosition({ componentId: c.id, pinId: p.id });
        if (point) points.push(point);
      }
    }
    if (points.length)
      this.pins.add(
        new THREE.Points(
          new THREE.BufferGeometry().setFromPoints(points),
          new THREE.PointsMaterial({
            color: "#9acaff",
            size: 6,
            sizeAttenuation: false,
            depthTest: false,
          }),
        ),
      );
    this.invalidate();
  }
  private nearestPin(e: PointerEvent) {
    if (!this.project) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    let nearest: { pin: PinRef; name: string; x: number; y: number } | null =
        null,
      best = 11;
    for (const c of this.project.components) {
      const d = this.graph.definitions.get(c.definitionId);
      for (const p of d?.pins ?? []) {
        const pin = { componentId: c.id, pinId: p.id },
          position = this.pinPosition(pin);
        if (!position) continue;
        const projected = position.project(this.camera);
        if (projected.z < -1 || projected.z > 1) continue;
        const x = ((projected.x + 1) / 2) * rect.width,
          y = ((1 - projected.y) / 2) * rect.height,
          distance = Math.hypot(
            e.clientX - rect.left - x,
            e.clientY - rect.top - y,
          );
        if (distance < best) {
          best = distance;
          nearest = { pin, name: `${c.reference}.${p.name}`, x, y };
        }
      }
    }
    return nearest;
  }
  private pointerLeave = () => this.callbacks.hover?.(null);
  private updateRay(e: PointerEvent) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(
      ((e.clientX - r.left) / r.width) * 2 - 1,
      (-(e.clientY - r.top) / r.height) * 2 + 1,
    );
    this.ray.setFromCamera(this.pointer, this.camera);
  }
  private hit() {
    this.flushDirtyParts();
    for (const h of this.ray.intersectObjects(
      [...this.parts.values()].filter(
        (p) => p.visible && this.ray.ray.intersectsBox(p.userData.pickBounds),
      ),
      true,
    )) {
      let o: THREE.Object3D | null = h.object;
      while (o && !o.userData.componentId) o = o.parent;
      if (o?.userData.componentId)
        return { id: o.userData.componentId as string, distance: h.distance };
    }
    return null;
  }
  private coveredByBoard = (distance: number) => {
    const boardHit =
      this.board.children[0] &&
      this.ray.intersectObject(this.board.children[0])[0];
    return (
      (boardHit?.distance ?? Infinity) < distance ||
      (this.hit()?.distance ?? Infinity) < distance
    );
  };
  setTransformOptions(
    mode: "translate" | "rotate",
    snapping: boolean,
    editsLocked: boolean,
    assemblyEditing: boolean,
  ) {
    this.transformMode = mode;
    this.snapping = snapping;
    this.editsLocked = editsLocked;
    this.assemblyEditing = assemblyEditing;
    this.syncTransform();
  }
  setPhysicalSelection(options: typeof this.physicalSelection) {
    this.physicalSelection = options;
    this.syncTransform();
    this.gizmo.reapply();
  }
  setPartTools(
    tool: DrawingTool,
    index: number,
    sketch?: PartSketch,
    enabled = true,
  ) {
    const raiseFromTop =
      enabled &&
      tool === "push" &&
      this.partTool !== "push" &&
      this.camera === this.orthographic;
    if (this.partTool !== tool || this.featureIndex !== index)
      this.cancelGesture();
    this.partTool = tool;
    this.featureIndex = index;
    this.drawingEnabled = enabled;
    if (sketch && this.project) {
      const basis = this.machine.root.matrix.clone();
      if (sketch.part)
        basis.multiply(transform(assembly(this.project), sketch.part));
      const matrix = basis
        .multiply(new THREE.Matrix4().makeTranslation(0, 0, sketch.top ?? 0))
        .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
      if (!matrix.equals(this.partPlane.matrix)) this.partSketch.cancel();
      this.partPlane.matrix.copy(matrix);
      this.partPlane.updateMatrixWorld(true);
    }
    this.partSketch.configure(
      sketch?.kind ?? null,
      sketch?.height ?? 1,
      sketch?.commit ?? (() => {}),
      {
        direction: tool === "cut" ? -1 : 1,
        round: sketch?.kind === "cylinder",
        dragOnly: true,
      },
    );
    if (raiseFromTop) {
      this.view("iso");
      this.view("selection");
    }
    this.syncTransform();
  }
  private syncTransform() {
    const p = this.project,
      physical = this.physicalSelection;
    let target = null,
      mode: TransformMode = this.transformMode;
    if (p && this.machineOpen && this.partTool !== "select") {
      const part = assembly(p).parts.find(
        (item) => item.id === this.machineSelected,
      );
      if (
        part &&
        this.partTool === "push" &&
        this.drawingEnabled &&
        this.assemblyEditing &&
        !this.editsLocked
      ) {
        target = featureDepthTarget(p, part, this.featureIndex);
        mode = "extrude";
      }
    } else if (p && this.machineOpen && !(physical.open && physical.id)) {
      if (
        this.machineSelected &&
        this.assemblyEditing &&
        !this.editsLocked &&
        !useAssemblyUi.getState().hiddenParts.includes(this.machineSelected)
      )
        target = assemblyTarget(p, this.machineSelected);
    } else if (physical.open) {
      if (physical.id && physical.editable && !physical.drawing) {
        target = this.physical.target(
          physical.id,
          physical.device,
          physical.live,
          physical.extrude,
          p?.components.find((c) => c.id === physical.id)?.reference,
        );
        if (physical.extrude) mode = "extrude";
      }
    } else if (
      p &&
      this.selected.length &&
      !this.editsLocked &&
      (this.tool === "select" || this.tool === "move")
    ) {
      target = boardTarget(p, this.selected);
    }
    if (mode === "rotate" && !target?.rotate.length) mode = "translate";
    this.gizmo.configure(target, mode, this.snapping);
    const info = target
      ? {
          key: target.key,
          name: target.name,
          rotate: !!target.rotate.length,
          step: target.step,
          extrude: mode === "extrude",
        }
      : null;
    const signature = JSON.stringify(info);
    if (signature !== this.targetInfo) {
      this.targetInfo = signature;
      this.callbacks.target(info);
      if (
        target &&
        (this.machineOpen || physical.open) &&
        !this.gizmo.dragging
      ) {
        const clip = target.pivot.clone().project(this.camera);
        if (
          Math.abs(clip.x) > 0.96 ||
          Math.abs(clip.y) > 0.96 ||
          Math.abs(clip.z) > 1
        )
          this.view("selection");
      }
    }
  }
  private flushDirtyParts() {
    if (!this.dirtyParts.size) return;
    this.graph.flushTransforms(this.dirtyParts);
    this.dirtyParts.clear();
  }
  private previewTransform = ({ move }: TransformResult) => {
    const project = this.project;
    if (!project) return;
    if (move.space === "part-depth") {
      const feature = move.part.features[move.index]!;
      if (!this.depthPreview) {
        const outline = new THREE.Shape();
        if (feature.radius)
          outline.absarc(
            feature.center.x,
            feature.center.y,
            feature.radius,
            0,
            2 * Math.PI,
          );
        else {
          outline.setFromPoints(
            feature.profile.map(({ x, y }) => new THREE.Vector2(x, y)),
          );
          outline.closePath();
        }
        const ghost = new THREE.Mesh(
          new THREE.ExtrudeGeometry(outline, { depth: 1, bevelEnabled: false }),
          new THREE.MeshBasicMaterial({
            transparent: true,
            opacity: 0.48,
            depthWrite: false,
            color: feature.operation === "cut" ? 0xff8070 : 0x66b6ff,
          }),
        );
        const basis = this.machine.root.matrix
          .clone()
          .multiply(transform(assembly(project), move.part))
          .multiply(new THREE.Matrix4().makeTranslation(0, 0, feature.base));
        basis.decompose(ghost.position, ghost.quaternion, ghost.scale);
        this.scene.add(ghost);
        this.depthPreview = ghost;
      }
      this.depthPreview.scale.z = move.depth;
    } else if (move.space === "pcb") {
      this.previewIds = Object.keys(move.positions);
      for (const [id, pos] of Object.entries(move.positions)) {
        this.dirtyParts.add(id);
        const part = this.parts.get(id);
        if (!part) continue;
        part.position.set(
          pos.x - project.board.width / 2,
          0,
          pos.y - project.board.height / 2,
        );
        const angle =
          move.rotations?.[id] ?? this.graph.instances.get(id)?.rotation;
        if (angle !== undefined)
          part.rotation.y = -THREE.MathUtils.degToRad(angle);
      }
      this.syncBoard({
        ...project,
        components: movedComponents(project.components, move),
      });
      this.updateLinks();
      for (const helper of this.selection) helper.update();
      this.renderer.shadowMap.needsUpdate = true;
    } else if (move.space === "assembly")
      this.machine.display(
        { ...project, assembly: movedAssembly(project, move) },
        {},
      );
    else if (move.space === "device" || move.space === "world")
      this.physical.preview(move);
    this.invalidate();
  };
  private clearDepthPreview() {
    const ghost = this.depthPreview;
    if (!ghost) return;
    ghost.removeFromParent();
    ghost.geometry.dispose();
    ghost.material.dispose();
    this.depthPreview = null;
    this.invalidate();
  }
  private restoreTransform = () => {
    this.clearDepthPreview();
    const p = this.project;
    if (!p) return;
    if (this.machineOpen)
      this.machine.display(p, this.machinePositions, this.machinePoses);
    this.physical.restore();
    if (this.previewIds.length) {
      for (const id of this.previewIds) {
        const c = this.graph.instances.get(id),
          part = this.parts.get(id);
        if (c && part) {
          part.position.set(
            c.position.x - p.board.width / 2,
            0,
            c.position.y - p.board.height / 2,
          );
          part.rotation.y = -THREE.MathUtils.degToRad(c.rotation);
          this.dirtyParts.add(id);
        }
      }
      this.previewIds = [];
      this.syncBoard(p);
      this.updateLinks();
      for (const h of this.selection) h.update();
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.invalidate();
  };
  private pointerDown = (e: PointerEvent) => {
    if (this.gizmo.dragging || this.activePointer !== null || e.button !== 0)
      return;
    if (
      this.partSketch.down(e) ||
      (this.physicalSelection.open && this.sketch.down(e))
    ) {
      e.stopImmediatePropagation();
      return;
    }
    this.activePointer = e.pointerId;
    this.down = { x: e.clientX, y: e.clientY };
    if (!this.machineOpen && this.tool === "connect" && this.nearestPin(e)) {
      this.controls.enabled = false;
      this.renderer.domElement.setPointerCapture(e.pointerId);
      e.stopImmediatePropagation();
    }
  };
  private pointerMove = (e: PointerEvent) => {
    if (
      this.gizmo.dragging ||
      this.partSketch.move(e) ||
      this.sketch.move(e) ||
      this.machineOpen ||
      this.activePointer !== null
    )
      return;
    this.pendingPointer = e;
    this.invalidate();
  };
  private pointerUp = (e: PointerEvent) => {
    if (
      this.partSketch.up(e) ||
      (this.physicalSelection.open && this.sketch.up(e))
    )
      return;
    if (e.button !== 0 || this.activePointer !== e.pointerId) return;
    this.activePointer = null;
    this.pendingPointer = null;
    this.controls.enabled = true;
    if (Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) >= 4)
      return;
    this.updateRay(e);
    if (this.machineOpen && this.project) {
      const ui = useAssemblyUi.getState();
      if (ui.wiring) {
        const t = this.machine.terminal(this.project, this.ray);
        if (t)
          useAssemblyUi.setState({
            endpoints: [...(ui.endpoints.length < 2 ? ui.endpoints : []), t],
          });
      } else {
        const layers = [this.physical, ...this.mountedWorlds.values()];
        let distance = this.machine.hitDistance(this.ray);
        let nearest: PhysicalLayer | undefined;
        for (const layer of layers) {
          const d = layer.hitDistance(this.ray);
          if (d < distance) {
            distance = d;
            nearest = layer;
          }
        }
        if (nearest?.inspect(this.ray, () => false)) return;
        const additive = e.shiftKey || e.ctrlKey || e.metaKey;
        selectAssemblyEntity(
          this.machine.pick(this.ray, additive) ?? null,
          additive,
        );
      }
      return;
    }
    if (this.tool === "connect") {
      const hit = this.nearestPin(e);
      if (hit) {
        if (this.pendingPin) {
          if (
            this.pendingPin.componentId !== hit.pin.componentId ||
            this.pendingPin.pinId !== hit.pin.pinId
          )
            this.callbacks.connect?.(this.pendingPin, hit.pin);
          this.pendingPin = null;
        } else this.pendingPin = hit.pin;
        this.callbacks.hover?.({
          ...hit,
          name: this.pendingPin
            ? hit.name + " · Choisissez la seconde broche"
            : hit.name,
        });
      }
      return;
    }
    if (this.physical.inspect(this.ray, this.coveredByBoard)) return;
    const id = this.hit()?.id ?? null;
    this.physical.callbacks?.clear(!!id);
    this.callbacks.select(id, e.shiftKey || e.ctrlKey || e.metaKey);
  };
  cancelGesture() {
    this.gizmo.cancel();
    this.sketch.cancel();
    this.partSketch.cancel();
    this.clearDepthPreview();
    this.activePointer = null;
    this.pendingPointer = null;
    this.controls.enabled = true;
  }
  private pointerCancel = (event: Event) => {
    if (event instanceof PointerEvent) {
      this.sketch.cancel(event.pointerId);
      this.partSketch.cancel(event.pointerId);
      if (event.pointerId !== this.activePointer) return;
    }
    this.cancelGesture();
  };
  private keyDown = (event: KeyboardEvent) => {
    if (
      this.gizmo.dragging &&
      (event.ctrlKey || event.metaKey) &&
      event.key.toLowerCase() === "z"
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.cancelGesture();
      return;
    }
    if (event.key === "Escape") this.cancelGesture();
  };
  dispose() {
    this.disposed = true;
    this.loop.dispose();
    this.observer.disconnect();
    window.removeEventListener("blur", this.pointerCancel);
    window.removeEventListener("keydown", this.keyDown, true);
    this.renderer.domElement.removeEventListener(
      "lostpointercapture",
      this.pointerCancel,
    );
    this.controls.removeEventListener("start", this.startCameraGesture);
    this.controls.removeEventListener("end", this.endCameraGesture);
    this.controls.dispose();
    this.renderer.domElement.removeEventListener(
      "pointerdown",
      this.pointerDown,
      true,
    );
    this.renderer.domElement.removeEventListener(
      "pointermove",
      this.pointerMove,
    );
    this.renderer.domElement.removeEventListener("pointerup", this.pointerUp);
    this.renderer.domElement.removeEventListener(
      "pointercancel",
      this.pointerCancel,
    );
    this.renderer.domElement.removeEventListener(
      "webglcontextlost",
      this.onContextLost,
    );
    this.renderer.domElement.removeEventListener(
      "webglcontextrestored",
      this.onContextRestored,
    );
    this.renderer.domElement.removeEventListener(
      "pointerleave",
      this.pointerLeave,
    );
    this.environment?.dispose();
    this.markers.mesh.removeFromParent();
    this.markers.dispose();
    this.sketch.cancel();
    this.partSketch.cancel();
    this.clearDepthPreview();
    this.graph.dispose();
    this.renderer.domElement.removeEventListener(
      "dblclick",
      this.machineDouble,
    );
    this.gizmo.dispose();
    this.compass.dispose();
    this.machine.dispose();
    for (const layer of this.mountedWorlds.values()) layer.dispose();
    this.physical.dispose();
    this.field.dispose();
    disposeTree(this.scene);
    this.shadows.shadow.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
