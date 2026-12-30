use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

const DEFAULT_AMBIENT_C: f64 = 19.0;

/// World distances are metres; PCB dimensions remain millimetres. Y is vertical.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Vector3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorldEnvironment {
    pub irradiance: f64,
    pub rain: f64,
    pub temperature: f64,
    pub evaporation: f64,
}
impl Default for WorldEnvironment {
    fn default() -> Self {
        Self {
            irradiance: 1000.,
            rain: 0.,
            temperature: DEFAULT_AMBIENT_C,
            evaporation: 0.1,
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorldObject {
    pub group: Option<String>,
    pub id: String,
    pub name: String,
    pub kind: String,
    pub position: Vector3,
    pub size: Vector3,
    pub rotation: f64,
    #[serde(default)]
    pub tilt_x: f64,
    #[serde(default)]
    pub tilt_z: f64,
    pub capacity: f64,
    pub initial: f64,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorldPlacement {
    pub position: Vector3,
    pub yaw: f64,
    pub pitch: f64,
    pub target: Option<String>,
    pub drives: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WaterLink {
    pub id: String,
    pub from: String,
    pub to: String,
    pub actuator: String,
    pub gate: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorldScene {
    pub objects: Vec<WorldObject>,
    pub placements: BTreeMap<String, WorldPlacement>,
    pub water_links: Vec<WaterLink>,
    pub environment: WorldEnvironment,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeripheralReading {
    pub kind: String,
    pub text: Vec<String>,
    pub pixels: Vec<u32>,
    pub width: u32,
    pub height: u32,
    pub metrics: BTreeMap<String, f64>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorldObjectReading {
    pub id: String,
    pub position: Vector3,
    pub rotation: f64,
    pub amount: f64,
    pub overflow: f64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorldFrame {
    pub objects: Vec<WorldObjectReading>,
    pub devices: BTreeMap<String, PeripheralReading>,
    pub environment: WorldEnvironment,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PadGeometry {
    pub width: f64,
    pub height: f64,
    pub drill: Option<f64>,
    pub shape: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub enum EvidenceLevel {
    Estimated,
    Datasheet,
    Measured,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ParameterRange {
    pub minimum: f64,
    pub maximum: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelEvidence {
    pub level: EvidenceLevel,
    pub reference: String,
    pub model_revision: String,
    pub conditions: String,
    pub unit: String,
    pub range: ParameterRange,
    pub parameters: BTreeMap<String, ParameterRange>,
    pub maximum_error: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ComponentEvidence {
    pub electrical: Option<ModelEvidence>,
    pub footprint: Option<ModelEvidence>,
    pub thermal: Option<ModelEvidence>,
    pub mechanical: Option<ModelEvidence>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PinDefinition {
    pub pad: Option<PadGeometry>,
    pub id: String,
    pub name: String,
    pub x: f64,
    pub y: f64,
    pub role: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ParameterSpec {
    pub key: String,
    pub label: String,
    pub unit: String,
    pub min: f64,
    pub max: f64,
    pub initial: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ThermalModel {
    pub resistance: f64,
    pub capacity: f64,
    pub max_temperature: f64,
    pub fidelity: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ComponentDefinition {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub package: Option<PackageProfile>,
    pub qualification: Option<ComponentEvidence>,
    pub id: String,
    pub name: String,
    pub category: String,
    pub description: String,
    pub kind: String,
    pub package_name: String,
    pub color: String,
    pub width: f64,
    pub depth: f64,
    pub height: f64,
    pub pins: Vec<PinDefinition>,
    pub parameters: Vec<ParameterSpec>,
    pub thermal: Option<ThermalModel>,
    pub electrical_model: String,
    pub source: String,
    pub license: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PackageProfile {
    pub family: String,
    pub surface_mount: bool,
    pub standoff_mm: f64,
    pub manufacturer_part: Option<String>,
    pub data: Vec<DatasheetDatum>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DatasheetDatum {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub basis: Option<DatumBasis>,
    pub quantity: String,
    pub unit: String,
    pub nominal: f64,
    pub minimum: Option<f64>,
    pub maximum: Option<f64>,
    pub source: String,
    pub conditions: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum DatumBasis {
    Family,
    PreferredValue,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ComponentInstance {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub placement_locked: Option<bool>,
    pub id: String,
    pub definition_id: String,
    pub reference: String,
    pub position: Point,
    pub rotation: f64,
    pub values: BTreeMap<String, f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PinRef {
    pub component_id: String,
    pub pin_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Net {
    pub id: String,
    pub name: String,
    pub nodes: Vec<PinRef>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Trace {
    pub id: String,
    pub net_id: String,
    pub layer: String,
    pub width: f64,
    pub points: Vec<Point>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Via {
    pub id: String,
    pub net_id: String,
    pub position: Point,
    pub diameter: f64,
    pub drill: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SymbolPlacement {
    pub position: Point,
    pub rotation: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SymbolPin {
    pub id: String,
    pub name: String,
    pub position: Point,
    pub orientation: f64,
    pub role: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum SymbolGraphic {
    Line { from: Point, to: Point },
    Polyline { points: Vec<Point> },
    Circle { center: Point, radius: f64 },
    Rectangle { from: Point, to: Point },
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SymbolDefinition {
    pub width: f64,
    pub height: f64,
    pub pins: Vec<SymbolPin>,
    pub graphics: Vec<SymbolGraphic>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ThermalLink {
    pub id: String,
    pub from: String,
    pub to: String,
    pub resistance: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Board {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thermal_stack: Option<ThermalStack>,
    pub width: f64,
    pub height: f64,
    pub thickness: f64,
    pub layers: u32,
    pub clearance: f64,
    pub min_trace_width: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ThermalStack {
    pub copper_um: f64,
    pub substrate_conductivity: f64,
    pub volumetric_capacity: f64,
    pub convection: f64,
    pub cell_mm: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FirmwareSource {
    pub target: String,
    pub filename: String,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SimulationSettings {
    pub duration: f64,
    pub ambient: f64,
    pub duty: f64,
    pub frequency: f64,
    pub fault: String,
    pub mode: String,
    #[serde(default)]
    pub max_time_step: Option<f64>,
}

impl Default for SimulationSettings {
    fn default() -> Self {
        Self {
            duration: 10.0,
            ambient: DEFAULT_AMBIENT_C,
            duty: 1.0,
            frequency: 100.0,
            fault: "none".into(),
            mode: "interactive".into(),
            max_time_step: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BoardDesign {
    pub id: String,
    pub name: String,
    pub board: Board,
    pub components: Vec<ComponentInstance>,
    pub definitions: Vec<ComponentDefinition>,
    pub nets: Vec<Net>,
    pub traces: Vec<Trace>,
    pub vias: Vec<Via>,
    pub schematic: BTreeMap<String, SymbolPlacement>,
    pub thermal_links: Vec<ThermalLink>,
    pub firmware: FirmwareSource,
    pub simulation_settings: SimulationSettings,
    pub simulation_recipe: Option<SimulationRecipe>,
    pub world: Option<WorldScene>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BoardMount {
    pub parent_id: Option<String>,
    pub program: Option<FirmwareSource>,
    pub id: String,
    pub name: String,
    pub design_id: String,
    pub position: Vector3,
    pub rotation: Vector3,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Terminal {
    pub instance_id: String,
    pub component_id: String,
    pub pin_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Conductor {
    pub id: String,
    pub name: String,
    pub from: Terminal,
    pub to: Terminal,
    pub via: Vec<Vector3>,
    pub length_mm: f64,
    pub section_mm2: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SketchFeature {
    pub operation: String,
    pub profile: Vec<Point>,
    pub center: Point,
    pub radius: f64,
    pub base: f64,
    pub depth: f64,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GuidedJoint {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pinion_radius_mm: Option<f64>,
    pub kind: String,
    pub axis: Vector3,
    pub travel: f64,
    pub inertia: f64,
    pub friction: f64,
    pub drive: Option<Terminal>,
    pub sensor: Option<Terminal>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssemblyPart {
    pub step_source: Option<String>,
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub position: Vector3,
    pub rotation: Vector3,
    pub features: Vec<SketchFeature>,
    pub joint: Option<GuidedJoint>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MachinePlant {
    pub bodies: Vec<PlantBody>,
    pub axes: Vec<PlantAxis>,
    pub steps: Vec<PlantStep>,
    pub robot_chain: Vec<String>,
    pub tool_offset: Vector3,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlantBody {
    pub part_id: String,
    pub mass_kg: f64,
    pub friction: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlantAxis {
    pub part_id: String,
    pub enable_pin: Option<Terminal>,
    pub drive: PlantDrive,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum PlantDrive {
    Servo {
        stiffness: f64,
        damping: f64,
        max_effort: f64,
    },
    Cylinder {
        bore_mm: f64,
        rod_mm: f64,
        dead_cm3: f64,
        supply_bar: f64,
        orifice_mm2: f64,
        leak_mm2: f64,
    },
    Belt {
        speed_mm_s: f64,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlantStep {
    pub time: f64,
    pub part_id: String,
    pub demand: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MeasuredPose {
    pub position: Vector3,
    pub rotation: Vector3,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MachineAssembly {
    pub qualification: Option<BTreeMap<String, ModelEvidence>>,
    pub plant: Option<MachinePlant>,
    pub parts: Vec<AssemblyPart>,
    pub active: String,
    pub active_name: String,
    pub designs: Vec<BoardDesign>,
    pub mounts: Vec<BoardMount>,
    pub wires: Vec<Conductor>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectSnapshot {
    pub assembly: Option<MachineAssembly>,
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    pub revision: u32,
    pub board: Board,
    pub components: Vec<ComponentInstance>,
    pub nets: Vec<Net>,
    pub traces: Vec<Trace>,
    #[serde(default)]
    pub vias: Vec<Via>,
    #[serde(default)]
    pub schematic: BTreeMap<String, SymbolPlacement>,
    #[serde(default)]
    pub thermal_links: Vec<ThermalLink>,
    pub firmware: FirmwareSource,
    pub simulation_settings: SimulationSettings,
    #[serde(default)]
    pub simulation_recipe: Option<SimulationRecipe>,
    #[serde(default)]
    pub world: Option<WorldScene>,
    pub definitions: Vec<ComponentDefinition>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DesignIntent {
    pub name: String,
    pub template: String,
    pub input_voltage: f64,
    pub load_current: f64,
    pub board_width: f64,
    pub board_height: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum ProjectStart {
    Blank {
        name: String,
        board_width: f64,
        board_height: f64,
    },
    Example {
        intent: DesignIntent,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateProjectRequest {
    pub expected_revision: u32,
    pub id: String,
    pub start: ProjectStart,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum ProjectCommand {
    UpgradeModels {
        definition_ids: Vec<String>,
        thermal: bool,
    },
    SetThermalStack {
        stack: ThermalStack,
    },
    SetMachineDemand {
        part_id: String,
        time: f64,
        demand: f64,
    },
    SetMountProgram {
        instance_id: String,
        source: String,
    },
    SetAssemblyPose {
        id: String,
        position: Vector3,
        rotation: Vector3,
    },
    SetAssembly {
        assembly: MachineAssembly,
    },
    EditBoardDesign {
        id: String,
    },
    AddComponent {
        definition_id: String,
        x: f64,
        y: f64,
    },
    InsertComponent {
        definition_id: String,
    },
    SetPlacementLock {
        id: String,
        locked: Option<bool>,
    },
    MoveComponent {
        id: String,
        x: f64,
        y: f64,
    },
    SetComponentPose {
        id: String,
        position: Point,
        rotation: f64,
    },
    TranslateSelection {
        ids: Vec<String>,
        dx: f64,
        dy: f64,
        schematic: bool,
    },
    RotateSelection {
        ids: Vec<String>,
        schematic: bool,
    },
    DeleteSelection {
        ids: Vec<String>,
    },
    DuplicateSelection {
        ids: Vec<String>,
        dx: f64,
        dy: f64,
    },
    MoveSymbol {
        id: String,
        x: f64,
        y: f64,
    },
    RotateSymbol {
        id: String,
    },
    RotateComponent {
        id: String,
    },
    SetParameter {
        id: String,
        key: String,
        value: f64,
    },
    DeleteComponent {
        id: String,
    },
    ConnectPins {
        from: PinRef,
        to: PinRef,
    },
    DisconnectPin {
        pin: PinRef,
    },
    RenameNet {
        id: String,
        name: String,
    },
    RenameProject {
        name: String,
    },
    SetBoard {
        width: f64,
        height: f64,
    },
    SetFirmware {
        source: String,
    },
    SetSimulation {
        settings: SimulationSettings,
    },
    SetSimulationRecipe {
        recipe: SimulationRecipe,
    },
    SetWorld {
        world: WorldScene,
    },
    AddTrace {
        net_id: String,
        layer: String,
        width: f64,
        points: Vec<Point>,
    },
    DeleteTrace {
        id: String,
    },
    AddVia {
        net_id: String,
        x: f64,
        y: f64,
        diameter: f64,
        drill: f64,
    },
    DeleteVia {
        id: String,
    },
    AddThermalLink {
        from: String,
        to: String,
        resistance: f64,
    },
    DeleteThermalLink {
        id: String,
    },
    ClearRouting {},
    ReplaceRouting {
        traces: Vec<Trace>,
        vias: Vec<Via>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChangeProposal {
    pub id: String,
    pub provider: String,
    pub title: String,
    pub explanation: String,
    pub batch: CommandBatch,
    pub changes: Vec<String>,
    pub diagnostics: Vec<Diagnostic>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssistantStatus {
    pub local_only: bool,
    pub configured: bool,
    pub endpoint: Option<String>,
    pub detail: String,
    pub ready: Option<bool>,
    pub model: Option<String>,
    pub server_context: Option<usize>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AssistantMode {
    Help,
    Design,
}
impl Default for AssistantMode {
    fn default() -> Self {
        Self::Design
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AssistantTarget {
    Assembly,
    CurrentProject,
    NewBoard,
}
impl Default for AssistantTarget {
    fn default() -> Self {
        Self::CurrentProject
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AssistantRole {
    User,
    Assistant,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssistantTurn {
    pub role: AssistantRole,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssistantRequest {
    pub prompt: String,
    #[serde(default)]
    pub mode: AssistantMode,
    #[serde(default)]
    pub target: AssistantTarget,
    #[serde(default)]
    pub history: Vec<AssistantTurn>,
    pub view: Option<String>,
    pub selected: Option<String>,
}

pub const MAX_ASSISTANT_COMMANDS: usize = 512;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssistantAnswer {
    pub summary: String,
    pub commands: Vec<ProjectCommand>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DesignReview {
    pub revision: u32,
    pub summary: String,
    pub diagnostics: Vec<Diagnostic>,
    pub proposals: Vec<ChangeProposal>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProposalApplication {
    pub session: SessionView,
    pub audit_warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CommandBatch {
    pub expected_revision: u32,
    pub commands: Vec<ProjectCommand>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostic {
    pub code: String,
    pub severity: String,
    pub title: String,
    pub message: String,
    pub component_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvidenceStatus {
    pub level: EvidenceLevel,
    pub outside_range: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionView {
    pub airwires: Vec<Airwire>,
    pub open_copper: Vec<OpenCopper>,
    pub silkscreens: BTreeMap<String, BTreeMap<String, Point>>,
    pub schematic_wires: Vec<SchematicWire>,
    pub schematic_bounds: Bounds,
    pub placement_locks: Vec<String>,
    pub copper_anchors: Vec<String>,
    pub qualification: BTreeMap<String, BTreeMap<String, EvidenceStatus>>,
    pub project: ProjectSnapshot,
    pub diagnostics: Vec<Diagnostic>,
    pub can_undo: bool,
    pub can_redo: bool,
    pub dirty: bool,
    pub symbols: BTreeMap<String, SymbolDefinition>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Bounds {
    pub min: Point,
    pub max: Point,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SchematicWire {
    pub net_id: String,
    pub from: PinRef,
    pub to: Option<PinRef>,
    pub points: Vec<Point>,
    pub label: Option<Point>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Airwire {
    pub net_id: String,
    pub from: PinRef,
    pub to: PinRef,
}

/// Display-only marker. Layer indicates the side to continue on, or both
/// sides when a via has no attached track.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OpenCopper {
    pub id: String,
    pub via: bool,
    pub net_id: String,
    pub position: Point,
    pub layer: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PcbLayoutMode {
    Combined,
    Placement,
    Routing,
}
impl Default for PcbLayoutMode {
    fn default() -> Self {
        Self::Combined
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum CopperPolicy {
    Preserve,
    Reroute,
}
impl Default for CopperPolicy {
    fn default() -> Self {
        Self::Preserve
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PcbLayoutRequest {
    pub expected_revision: u32,
    #[serde(default)]
    pub mode: PcbLayoutMode,
    #[serde(default)]
    pub copper: CopperPolicy,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApplyPcbLayout {
    pub expected_revision: u32,
    pub preview_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CopperImpact {
    pub traces: usize,
    pub vias: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PcbMetrics {
    pub errors: usize,
    pub unrouted_nets: Vec<String>,
    pub missing_connections: usize,
    pub airwire_length_mm: f64,
    pub length_mm: f64,
    pub vias: usize,
    pub bends: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PcbPose {
    pub id: String,
    pub position: Point,
    pub rotation: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PcbLayoutPreview {
    pub id: String,
    pub board_id: String,
    pub revision: u32,
    pub mode: PcbLayoutMode,
    pub copper: CopperPolicy,
    pub before: PcbMetrics,
    pub after: PcbMetrics,
    pub poses: Vec<PcbPose>,
    pub silkscreen: BTreeMap<String, Point>,
    pub traces: Vec<Trace>,
    pub vias: Vec<Via>,
    pub airwires: Vec<Airwire>,
    pub open_copper: Vec<OpenCopper>,
    pub diagnostics: Vec<Diagnostic>,
    pub warnings: Vec<String>,
    pub applicable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComponentReading {
    #[serde(default)]
    pub thermal_available: bool,
    #[serde(default)]
    pub terminal_currents: BTreeMap<String, f64>,
    pub current: f64,
    pub voltage: f64,
    pub power: f64,
    pub temperature: f64,
    pub state: String,
    pub angular_velocity: Option<f64>,
    #[serde(default)]
    pub state_of_charge: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimulationSample {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub board_field: Option<BoardTemperature>,
    pub ambient: Option<f64>,
    pub time: f64,
    pub readings: BTreeMap<String, ComponentReading>,
    pub nodes: BTreeMap<String, f64>,
    #[serde(default)]
    pub world: Option<WorldFrame>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardTemperature {
    pub columns: usize,
    pub rows: usize,
    pub layers: Vec<Vec<f64>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimulationEvent {
    pub time: f64,
    pub component_id: String,
    pub kind: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimulationRun {
    pub qualification: BTreeMap<String, BTreeMap<String, EvidenceStatus>>,
    pub revision: u32,
    pub engine: String,
    pub fidelity: String,
    pub duration: f64,
    pub samples: Vec<SimulationSample>,
    pub events: Vec<SimulationEvent>,
    pub warnings: Vec<String>,
    pub steps: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Probe {
    Component {
        component_id: String,
        quantity: String,
    },
    Voltage {
        positive: String,
        negative: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProbeStatistics {
    pub minimum: f64,
    pub maximum: f64,
    pub final_value: f64,
    pub mean: f64,
    pub rms: f64,
    pub peak_time: f64,
    pub start_time: f64,
    pub end_time: f64,
    pub samples: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ToleranceParameter {
    pub component_id: String,
    pub key: String,
    pub percent: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum StudyPlan {
    Sweep {
        component_id: String,
        key: String,
        from: f64,
        to: f64,
        scale: String,
    },
    Tolerance {
        parameters: Vec<ToleranceParameter>,
        seed: u32,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StudyRequest {
    pub expected_revision: u32,
    pub plan: StudyPlan,
    pub points: u32,
    pub probe: Probe,
    pub metric: String,
    pub window_start: f64,
    pub minimum: Option<f64>,
    pub maximum: Option<f64>,
    pub settings: SimulationSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StudyValue {
    pub component_id: String,
    pub reference: String,
    pub key: String,
    pub unit: String,
    pub value: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StudyPoint {
    pub index: u32,
    pub values: Vec<StudyValue>,
    pub statistics: Option<ProbeStatistics>,
    pub measured: Option<f64>,
    pub accepted: Option<bool>,
    pub events: u32,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StudyDistribution {
    pub minimum: f64,
    pub maximum: f64,
    pub mean: f64,
    pub standard_deviation: f64,
    pub p05: f64,
    pub median: f64,
    pub p95: f64,
    pub accepted: u32,
    pub failed: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StudyResult {
    pub id: String,
    pub project_id: String,
    pub project_name: String,
    pub revision: u32,
    pub request: StudyRequest,
    pub unit: String,
    pub nominal: ProbeStatistics,
    pub points: Vec<StudyPoint>,
    pub distribution: Option<StudyDistribution>,
    pub steps: u32,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    pub id: String,
    pub name: String,
    pub available: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportFile {
    pub name: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportBundle {
    pub revision: u32,
    pub files: Vec<ExportFile>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolResult {
    pub success: bool,
    pub output: String,
    pub artifacts: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FailureProfile {
    pub mode: String,
    pub temperature: f64,
    pub exposure: f64,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PhysicsProfile {
    pub model: String,
    pub source: String,
    pub estimated: bool,
    pub parameters: BTreeMap<String, f64>,
    pub failure: Option<FailureProfile>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TimedValue {
    pub time: f64,
    pub value: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum SourceWaveform {
    Constant {
        value: f64,
    },
    Sine {
        offset: f64,
        amplitude: f64,
        frequency: f64,
        phase: f64,
    },
    Pulse {
        low: f64,
        high: f64,
        frequency: f64,
        duty: f64,
        rise: f64,
        fall: f64,
        delay: f64,
    },
    Piecewise {
        points: Vec<TimedValue>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum SimulationStimulus {
    MoveObject {
        time: f64,
        object_id: String,
        position: Vector3,
    },
    Environment {
        time: f64,
        environment: WorldEnvironment,
    },
    Bench {
        time: f64,
        duty: f64,
        frequency: f64,
    },
    Parameter {
        time: f64,
        component_id: String,
        key: String,
        value: f64,
    },
    Ambient {
        time: f64,
        value: f64,
    },
    Fault {
        time: f64,
        component_id: String,
        kind: String,
        enabled: bool,
    },
    Source {
        time: f64,
        component_id: String,
        waveform: SourceWaveform,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FirmwareBinding {
    pub component_id: String,
    pub mode: String,
    pub target: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SimulationRecipe {
    pub stimuli: Vec<SimulationStimulus>,
    pub physics: BTreeMap<String, PhysicsProfile>,
    pub firmware: Option<FirmwareBinding>,
    pub probes: Vec<Probe>,
    pub speed: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimulationFrame {
    pub session_id: String,
    pub sequence: u64,
    pub revision: u32,
    pub status: String,
    pub sample: SimulationSample,
    pub parameters: BTreeMap<String, BTreeMap<String, f64>>,
    pub settings: SimulationSettings,
    pub events: Vec<SimulationEvent>,
    pub warnings: Vec<String>,
    pub steps: u32,
    pub speed: f64,
    pub wall_time: f64,
    pub firmware: Option<FirmwareTelemetry>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum SimulationControl {
    Pause {},
    Probes { probes: Vec<Probe> },
    Resume {},
    Step { seconds: f64 },
    Stop {},
    Reset {},
    Input { stimulus: SimulationStimulus },
    Speed { value: f64 },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TracePoint {
    pub time: f64,
    pub value: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceSeries {
    pub probe: Probe,
    pub points: Vec<TracePoint>,
    pub unit: String,
    pub minimum: f64,
    pub maximum: f64,
    pub mean: f64,
    pub rms: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimulationTrace {
    pub session_id: String,
    pub revision: u32,
    pub start: f64,
    pub end: f64,
    pub series: Vec<TraceSeries>,
    pub events: Vec<SimulationEvent>,
    pub complete: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FirmwareTelemetry {
    pub target: String,
    pub virtual_time: f64,
    pub uart: String,
    pub io_events: u64,
    pub limitations: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WireMeasurement {
    pub current: f64,
    pub drop: f64,
    pub loss: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ElectricalMeasurement {
    pub voltage: f64,
    pub current: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MachineSample {
    #[serde(default)]
    pub electrical: BTreeMap<String, ElectricalMeasurement>,
    pub poses: BTreeMap<String, MeasuredPose>,
    pub signals: BTreeMap<String, f64>,
    pub time: f64,
    pub temperatures: BTreeMap<String, f64>,
    pub positions: BTreeMap<String, f64>,
    pub wires: BTreeMap<String, WireMeasurement>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BusFrame {
    pub time: f64,
    pub instance: String,
    pub bytes: Vec<u8>,
    pub crc: bool,
    pub delivered: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MachineConsole {
    pub instance: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MachineReport {
    pub recording: String,
    pub revision: u32,
    pub duration: f64,
    pub samples: Vec<MachineSample>,
    pub frames: Vec<BusFrame>,
    pub consoles: BTreeMap<String, MachineConsole>,
    pub dropped: u64,
    pub steps: u32,
    pub notes: Vec<String>,
}
