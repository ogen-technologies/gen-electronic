// Generated from crates/domain/src/models.rs. Do not edit.

export interface Vector3 {
  x: number;
  y: number;
  z: number;
}

export interface WorldEnvironment {
  irradiance: number;
  rain: number;
  temperature: number;
  evaporation: number;
}

export interface WorldObject {
  group: string | null;
  id: string;
  name: string;
  kind: string;
  position: Vector3;
  size: Vector3;
  rotation: number;
  tiltX: number;
  tiltZ: number;
  capacity: number;
  initial: number;
}

export interface WorldPlacement {
  position: Vector3;
  yaw: number;
  pitch: number;
  target: string | null;
  drives: string | null;
}

export interface WaterLink {
  id: string;
  from: string;
  to: string;
  actuator: string;
  gate: string | null;
}

export interface WorldScene {
  objects: Array<WorldObject>;
  placements: Record<string, WorldPlacement>;
  waterLinks: Array<WaterLink>;
  environment: WorldEnvironment;
}

export interface PeripheralReading {
  kind: string;
  text: Array<string>;
  pixels: Array<number>;
  width: number;
  height: number;
  metrics: Record<string, number>;
}

export interface WorldObjectReading {
  id: string;
  position: Vector3;
  rotation: number;
  amount: number;
  overflow: number;
}

export interface WorldFrame {
  objects: Array<WorldObjectReading>;
  devices: Record<string, PeripheralReading>;
  environment: WorldEnvironment;
}

export interface Point {
  x: number;
  y: number;
}

export interface PadGeometry {
  width: number;
  height: number;
  drill: number | null;
  shape: string;
}

export type EvidenceLevel = 'estimated' | 'datasheet' | 'measured';

export interface ParameterRange {
  minimum: number;
  maximum: number;
}

export interface ModelEvidence {
  level: EvidenceLevel;
  reference: string;
  modelRevision: string;
  conditions: string;
  unit: string;
  range: ParameterRange;
  parameters: Record<string, ParameterRange>;
  maximumError: number | null;
}

export interface ComponentEvidence {
  electrical: ModelEvidence | null;
  footprint: ModelEvidence | null;
  thermal: ModelEvidence | null;
  mechanical: ModelEvidence | null;
}

export interface PinDefinition {
  pad: PadGeometry | null;
  id: string;
  name: string;
  x: number;
  y: number;
  role: string;
}

export interface ParameterSpec {
  key: string;
  label: string;
  unit: string;
  min: number;
  max: number;
  initial: number;
}

export interface ThermalModel {
  resistance: number;
  capacity: number;
  maxTemperature: number;
  fidelity: string;
}

export interface ComponentDefinition {
  package?: PackageProfile | null;
  qualification: ComponentEvidence | null;
  id: string;
  name: string;
  category: string;
  description: string;
  kind: string;
  packageName: string;
  color: string;
  width: number;
  depth: number;
  height: number;
  pins: Array<PinDefinition>;
  parameters: Array<ParameterSpec>;
  thermal: ThermalModel | null;
  electricalModel: string;
  source: string;
  license: string;
}

export interface PackageProfile {
  family: string;
  surfaceMount: boolean;
  standoffMm: number;
  manufacturerPart: string | null;
  data: Array<DatasheetDatum>;
}

export interface DatasheetDatum {
  basis?: DatumBasis | null;
  quantity: string;
  unit: string;
  nominal: number;
  minimum: number | null;
  maximum: number | null;
  source: string;
  conditions: string;
}

export type DatumBasis = 'family' | 'preferredValue';

export interface ComponentInstance {
  placementLocked?: boolean | null;
  id: string;
  definitionId: string;
  reference: string;
  position: Point;
  rotation: number;
  values: Record<string, number>;
}

export interface PinRef {
  componentId: string;
  pinId: string;
}

export interface Net {
  id: string;
  name: string;
  nodes: Array<PinRef>;
}

export interface Trace {
  id: string;
  netId: string;
  layer: string;
  width: number;
  points: Array<Point>;
}

export interface Via {
  id: string;
  netId: string;
  position: Point;
  diameter: number;
  drill: number;
}

export interface SymbolPlacement {
  position: Point;
  rotation: number;
}

export interface SymbolPin {
  id: string;
  name: string;
  position: Point;
  orientation: number;
  role: string;
}

export type SymbolGraphic =
  | { type: 'line'; from: Point; to: Point; }
  | { type: 'polyline'; points: Array<Point>; }
  | { type: 'circle'; center: Point; radius: number; }
  | { type: 'rectangle'; from: Point; to: Point; };

export interface SymbolDefinition {
  width: number;
  height: number;
  pins: Array<SymbolPin>;
  graphics: Array<SymbolGraphic>;
}

export interface ThermalLink {
  id: string;
  from: string;
  to: string;
  resistance: number;
}

export interface Board {
  thermalStack?: ThermalStack | null;
  width: number;
  height: number;
  thickness: number;
  layers: number;
  clearance: number;
  minTraceWidth: number;
}

export interface ThermalStack {
  copperUm: number;
  substrateConductivity: number;
  volumetricCapacity: number;
  convection: number;
  cellMm: number;
}

export interface FirmwareSource {
  target: string;
  filename: string;
  source: string;
}

export interface SimulationSettings {
  duration: number;
  ambient: number;
  duty: number;
  frequency: number;
  fault: string;
  mode: string;
  maxTimeStep: number | null;
}

export interface BoardDesign {
  id: string;
  name: string;
  board: Board;
  components: Array<ComponentInstance>;
  definitions: Array<ComponentDefinition>;
  nets: Array<Net>;
  traces: Array<Trace>;
  vias: Array<Via>;
  schematic: Record<string, SymbolPlacement>;
  thermalLinks: Array<ThermalLink>;
  firmware: FirmwareSource;
  simulationSettings: SimulationSettings;
  simulationRecipe: SimulationRecipe | null;
  world: WorldScene | null;
}

export interface BoardMount {
  parentId: string | null;
  program: FirmwareSource | null;
  id: string;
  name: string;
  designId: string;
  position: Vector3;
  rotation: Vector3;
}

export interface Terminal {
  instanceId: string;
  componentId: string;
  pinId: string;
}

export interface Conductor {
  id: string;
  name: string;
  from: Terminal;
  to: Terminal;
  via: Array<Vector3>;
  lengthMm: number;
  sectionMm2: number;
}

export interface SketchFeature {
  operation: string;
  profile: Array<Point>;
  center: Point;
  radius: number;
  base: number;
  depth: number;
}

export interface GuidedJoint {
  pinionRadiusMm?: number | null;
  kind: string;
  axis: Vector3;
  travel: number;
  inertia: number;
  friction: number;
  drive: Terminal | null;
  sensor: Terminal | null;
}

export interface AssemblyPart {
  stepSource: string | null;
  id: string;
  name: string;
  parentId: string | null;
  position: Vector3;
  rotation: Vector3;
  features: Array<SketchFeature>;
  joint: GuidedJoint | null;
}

export interface MachinePlant {
  bodies: Array<PlantBody>;
  axes: Array<PlantAxis>;
  steps: Array<PlantStep>;
  robotChain: Array<string>;
  toolOffset: Vector3;
}

export interface PlantBody {
  partId: string;
  massKg: number;
  friction: number;
}

export interface PlantAxis {
  partId: string;
  enablePin: Terminal | null;
  drive: PlantDrive;
}

export type PlantDrive =
  | { type: 'servo'; stiffness: number; damping: number; maxEffort: number; }
  | { type: 'cylinder'; boreMm: number; rodMm: number; deadCm3: number; supplyBar: number; orificeMm2: number; leakMm2: number; }
  | { type: 'belt'; speedMmS: number; };

export interface PlantStep {
  time: number;
  partId: string;
  demand: number;
}

export interface MeasuredPose {
  position: Vector3;
  rotation: Vector3;
}

export interface MachineAssembly {
  qualification: Record<string, ModelEvidence> | null;
  plant: MachinePlant | null;
  parts: Array<AssemblyPart>;
  active: string;
  activeName: string;
  designs: Array<BoardDesign>;
  mounts: Array<BoardMount>;
  wires: Array<Conductor>;
}

export interface ProjectSnapshot {
  assembly: MachineAssembly | null;
  schemaVersion: number;
  id: string;
  name: string;
  revision: number;
  board: Board;
  components: Array<ComponentInstance>;
  nets: Array<Net>;
  traces: Array<Trace>;
  vias: Array<Via>;
  schematic: Record<string, SymbolPlacement>;
  thermalLinks: Array<ThermalLink>;
  firmware: FirmwareSource;
  simulationSettings: SimulationSettings;
  simulationRecipe: SimulationRecipe | null;
  world: WorldScene | null;
  definitions: Array<ComponentDefinition>;
}

export interface DesignIntent {
  name: string;
  template: string;
  inputVoltage: number;
  loadCurrent: number;
  boardWidth: number;
  boardHeight: number;
}

export type ProjectStart =
  | { type: 'blank'; name: string; boardWidth: number; boardHeight: number; }
  | { type: 'example'; intent: DesignIntent; };

export interface CreateProjectRequest {
  expectedRevision: number;
  id: string;
  start: ProjectStart;
}

export type ProjectCommand =
  | { type: 'upgradeModels'; definitionIds: Array<string>; thermal: boolean; }
  | { type: 'setThermalStack'; stack: ThermalStack; }
  | { type: 'setMachineDemand'; partId: string; time: number; demand: number; }
  | { type: 'setMountProgram'; instanceId: string; source: string; }
  | { type: 'setAssemblyPose'; id: string; position: Vector3; rotation: Vector3; }
  | { type: 'setAssembly'; assembly: MachineAssembly; }
  | { type: 'editBoardDesign'; id: string; }
  | { type: 'addComponent'; definitionId: string; x: number; y: number; }
  | { type: 'insertComponent'; definitionId: string; }
  | { type: 'setPlacementLock'; id: string; locked: boolean | null; }
  | { type: 'moveComponent'; id: string; x: number; y: number; }
  | { type: 'setComponentPose'; id: string; position: Point; rotation: number; }
  | { type: 'translateSelection'; ids: Array<string>; dx: number; dy: number; schematic: boolean; }
  | { type: 'rotateSelection'; ids: Array<string>; schematic: boolean; }
  | { type: 'deleteSelection'; ids: Array<string>; }
  | { type: 'duplicateSelection'; ids: Array<string>; dx: number; dy: number; }
  | { type: 'moveSymbol'; id: string; x: number; y: number; }
  | { type: 'rotateSymbol'; id: string; }
  | { type: 'rotateComponent'; id: string; }
  | { type: 'setParameter'; id: string; key: string; value: number; }
  | { type: 'deleteComponent'; id: string; }
  | { type: 'connectPins'; from: PinRef; to: PinRef; }
  | { type: 'disconnectPin'; pin: PinRef; }
  | { type: 'renameNet'; id: string; name: string; }
  | { type: 'renameProject'; name: string; }
  | { type: 'setBoard'; width: number; height: number; }
  | { type: 'setFirmware'; source: string; }
  | { type: 'setSimulation'; settings: SimulationSettings; }
  | { type: 'setSimulationRecipe'; recipe: SimulationRecipe; }
  | { type: 'setWorld'; world: WorldScene; }
  | { type: 'addTrace'; netId: string; layer: string; width: number; points: Array<Point>; }
  | { type: 'deleteTrace'; id: string; }
  | { type: 'addVia'; netId: string; x: number; y: number; diameter: number; drill: number; }
  | { type: 'deleteVia'; id: string; }
  | { type: 'addThermalLink'; from: string; to: string; resistance: number; }
  | { type: 'deleteThermalLink'; id: string; }
  | { type: 'clearRouting';  }
  | { type: 'replaceRouting'; traces: Array<Trace>; vias: Array<Via>; };

export interface ChangeProposal {
  id: string;
  provider: string;
  title: string;
  explanation: string;
  batch: CommandBatch;
  changes: Array<string>;
  diagnostics: Array<Diagnostic>;
  warnings: Array<string>;
}

export interface AssistantStatus {
  localOnly: boolean;
  configured: boolean;
  endpoint: string | null;
  detail: string;
  ready: boolean | null;
  model: string | null;
  serverContext: number | null;
}

export type AssistantMode = 'help' | 'design';

export type AssistantTarget = 'assembly' | 'currentProject' | 'newBoard';

export type AssistantRole = 'user' | 'assistant';

export interface AssistantTurn {
  role: AssistantRole;
  content: string;
}

export interface AssistantRequest {
  prompt: string;
  mode: AssistantMode;
  target: AssistantTarget;
  history: Array<AssistantTurn>;
  view: string | null;
  selected: string | null;
}

export interface AssistantAnswer {
  summary: string;
  commands: Array<ProjectCommand>;
}

export interface DesignReview {
  revision: number;
  summary: string;
  diagnostics: Array<Diagnostic>;
  proposals: Array<ChangeProposal>;
  warnings: Array<string>;
}

export interface ProposalApplication {
  session: SessionView;
  auditWarning: string | null;
}

export interface CommandBatch {
  expectedRevision: number;
  commands: Array<ProjectCommand>;
}

export interface Diagnostic {
  code: string;
  severity: string;
  title: string;
  message: string;
  componentId: string | null;
}

export interface EvidenceStatus {
  level: EvidenceLevel;
  outsideRange: boolean;
}

export interface SessionView {
  airwires: Array<Airwire>;
  openCopper: Array<OpenCopper>;
  silkscreens: Record<string, Record<string, Point>>;
  schematicWires: Array<SchematicWire>;
  schematicBounds: Bounds;
  placementLocks: Array<string>;
  copperAnchors: Array<string>;
  qualification: Record<string, Record<string, EvidenceStatus>>;
  project: ProjectSnapshot;
  diagnostics: Array<Diagnostic>;
  canUndo: boolean;
  canRedo: boolean;
  dirty: boolean;
  symbols: Record<string, SymbolDefinition>;
}

export interface Bounds {
  min: Point;
  max: Point;
}

export interface SchematicWire {
  netId: string;
  from: PinRef;
  to: PinRef | null;
  points: Array<Point>;
  label: Point | null;
}

export interface Airwire {
  netId: string;
  from: PinRef;
  to: PinRef;
}

export interface OpenCopper {
  id: string;
  via: boolean;
  netId: string;
  position: Point;
  layer: string | null;
}

export type PcbLayoutMode = 'combined' | 'placement' | 'routing';

export type CopperPolicy = 'preserve' | 'reroute';

export interface PcbLayoutRequest {
  expectedRevision: number;
  mode: PcbLayoutMode;
  copper: CopperPolicy;
}

export interface ApplyPcbLayout {
  expectedRevision: number;
  previewId: string;
}

export interface CopperImpact {
  traces: number;
  vias: number;
}

export interface PcbMetrics {
  errors: number;
  unroutedNets: Array<string>;
  missingConnections: number;
  airwireLengthMm: number;
  lengthMm: number;
  vias: number;
  bends: number;
}

export interface PcbPose {
  id: string;
  position: Point;
  rotation: number;
}

export interface PcbLayoutPreview {
  id: string;
  boardId: string;
  revision: number;
  mode: PcbLayoutMode;
  copper: CopperPolicy;
  before: PcbMetrics;
  after: PcbMetrics;
  poses: Array<PcbPose>;
  silkscreen: Record<string, Point>;
  traces: Array<Trace>;
  vias: Array<Via>;
  airwires: Array<Airwire>;
  openCopper: Array<OpenCopper>;
  diagnostics: Array<Diagnostic>;
  warnings: Array<string>;
  applicable: boolean;
}

export interface ComponentReading {
  thermalAvailable: boolean;
  terminalCurrents: Record<string, number>;
  current: number;
  voltage: number;
  power: number;
  temperature: number;
  state: string;
  angularVelocity: number | null;
  stateOfCharge: number | null;
}

export interface SimulationSample {
  boardField?: BoardTemperature | null;
  ambient: number | null;
  time: number;
  readings: Record<string, ComponentReading>;
  nodes: Record<string, number>;
  world: WorldFrame | null;
}

export interface BoardTemperature {
  columns: number;
  rows: number;
  layers: Array<Array<number>>;
}

export interface SimulationEvent {
  time: number;
  componentId: string;
  kind: string;
  message: string;
}

export interface SimulationRun {
  qualification: Record<string, Record<string, EvidenceStatus>>;
  revision: number;
  engine: string;
  fidelity: string;
  duration: number;
  samples: Array<SimulationSample>;
  events: Array<SimulationEvent>;
  warnings: Array<string>;
  steps: number;
}

export type Probe =
  | { type: 'component'; componentId: string; quantity: string; }
  | { type: 'voltage'; positive: string; negative: string; };

export interface ProbeStatistics {
  minimum: number;
  maximum: number;
  finalValue: number;
  mean: number;
  rms: number;
  peakTime: number;
  startTime: number;
  endTime: number;
  samples: number;
}

export interface ToleranceParameter {
  componentId: string;
  key: string;
  percent: number;
}

export type StudyPlan =
  | { type: 'sweep'; componentId: string; key: string; from: number; to: number; scale: string; }
  | { type: 'tolerance'; parameters: Array<ToleranceParameter>; seed: number; };

export interface StudyRequest {
  expectedRevision: number;
  plan: StudyPlan;
  points: number;
  probe: Probe;
  metric: string;
  windowStart: number;
  minimum: number | null;
  maximum: number | null;
  settings: SimulationSettings;
}

export interface StudyValue {
  componentId: string;
  reference: string;
  key: string;
  unit: string;
  value: number;
}

export interface StudyPoint {
  index: number;
  values: Array<StudyValue>;
  statistics: ProbeStatistics | null;
  measured: number | null;
  accepted: boolean | null;
  events: number;
  error: string | null;
}

export interface StudyDistribution {
  minimum: number;
  maximum: number;
  mean: number;
  standardDeviation: number;
  p05: number;
  median: number;
  p95: number;
  accepted: number;
  failed: number;
}

export interface StudyResult {
  id: string;
  projectId: string;
  projectName: string;
  revision: number;
  request: StudyRequest;
  unit: string;
  nominal: ProbeStatistics;
  points: Array<StudyPoint>;
  distribution: StudyDistribution | null;
  steps: number;
  warnings: Array<string>;
}

export interface EngineStatus {
  id: string;
  name: string;
  available: boolean;
  detail: string;
}

export interface ExportFile {
  name: string;
  content: string;
}

export interface ExportBundle {
  revision: number;
  files: Array<ExportFile>;
  warnings: Array<string>;
}

export interface ToolResult {
  success: boolean;
  output: string;
  artifacts: Array<string>;
}

export interface FailureProfile {
  mode: string;
  temperature: number;
  exposure: number;
  source: string;
}

export interface PhysicsProfile {
  model: string;
  source: string;
  estimated: boolean;
  parameters: Record<string, number>;
  failure: FailureProfile | null;
}

export interface TimedValue {
  time: number;
  value: number;
}

export type SourceWaveform =
  | { type: 'constant'; value: number; }
  | { type: 'sine'; offset: number; amplitude: number; frequency: number; phase: number; }
  | { type: 'pulse'; low: number; high: number; frequency: number; duty: number; rise: number; fall: number; delay: number; }
  | { type: 'piecewise'; points: Array<TimedValue>; };

export type SimulationStimulus =
  | { type: 'moveObject'; time: number; objectId: string; position: Vector3; }
  | { type: 'environment'; time: number; environment: WorldEnvironment; }
  | { type: 'bench'; time: number; duty: number; frequency: number; }
  | { type: 'parameter'; time: number; componentId: string; key: string; value: number; }
  | { type: 'ambient'; time: number; value: number; }
  | { type: 'fault'; time: number; componentId: string; kind: string; enabled: boolean; }
  | { type: 'source'; time: number; componentId: string; waveform: SourceWaveform; };

export interface FirmwareBinding {
  componentId: string;
  mode: string;
  target: string;
}

export interface SimulationRecipe {
  stimuli: Array<SimulationStimulus>;
  physics: Record<string, PhysicsProfile>;
  firmware: FirmwareBinding | null;
  probes: Array<Probe>;
  speed: number;
}

export interface SimulationFrame {
  sessionId: string;
  sequence: number;
  revision: number;
  status: string;
  sample: SimulationSample;
  parameters: Record<string, Record<string, number>>;
  settings: SimulationSettings;
  events: Array<SimulationEvent>;
  warnings: Array<string>;
  steps: number;
  speed: number;
  wallTime: number;
  firmware: FirmwareTelemetry | null;
  reason: string | null;
}

export type SimulationControl =
  | { type: 'pause';  }
  | { type: 'probes'; probes: Array<Probe>; }
  | { type: 'resume';  }
  | { type: 'step'; seconds: number; }
  | { type: 'stop';  }
  | { type: 'reset';  }
  | { type: 'input'; stimulus: SimulationStimulus; }
  | { type: 'speed'; value: number; };

export interface TracePoint {
  time: number;
  value: number;
}

export interface TraceSeries {
  probe: Probe;
  points: Array<TracePoint>;
  unit: string;
  minimum: number;
  maximum: number;
  mean: number;
  rms: number;
}

export interface SimulationTrace {
  sessionId: string;
  revision: number;
  start: number;
  end: number;
  series: Array<TraceSeries>;
  events: Array<SimulationEvent>;
  complete: boolean;
}

export interface FirmwareTelemetry {
  target: string;
  virtualTime: number;
  uart: string;
  ioEvents: number;
  limitations: Array<string>;
}

export interface WireMeasurement {
  current: number;
  drop: number;
  loss: number;
}

export interface ElectricalMeasurement {
  voltage: number;
  current: number;
}

export interface MachineSample {
  electrical: Record<string, ElectricalMeasurement>;
  poses: Record<string, MeasuredPose>;
  signals: Record<string, number>;
  time: number;
  temperatures: Record<string, number>;
  positions: Record<string, number>;
  wires: Record<string, WireMeasurement>;
}

export interface BusFrame {
  time: number;
  instance: string;
  bytes: Array<number>;
  crc: boolean;
  delivered: number;
}

export interface MachineConsole {
  instance: string;
  text: string;
}

export interface MachineReport {
  recording: string;
  revision: number;
  duration: number;
  samples: Array<MachineSample>;
  frames: Array<BusFrame>;
  consoles: Record<string, MachineConsole>;
  dropped: number;
  steps: number;
  notes: Array<string>;
}
