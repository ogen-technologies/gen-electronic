use gen_adapters::{
    firmware::valid_serial_port,
    manufacturing::{KiCadAdapter, pcb},
    ngspice::parse_raw,
    storage::JsonProjectRepository,
};
use gen_application::ports::{ManufacturingBackend, ProjectRepository};
use gen_domain::{catalog::builtin_catalog, generator};
fn temp() -> std::path::PathBuf {
    std::env::temp_dir().join(format!(
        "gen-electronic-test-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ))
}
#[test]
fn project_save_is_portable_and_survives_reopening() {
    let dir = temp();
    let repo = JsonProjectRepository {
        path: dir.join("project.json"),
    };
    let p = generator::demo(&builtin_catalog());
    repo.save(&p).unwrap();
    assert_eq!(repo.load().unwrap().unwrap(), p);
    assert!(!dir.join("project.pending").exists());
    std::fs::write(&repo.path, b"broken").unwrap();
    assert!(repo.load().is_err());
    std::fs::remove_dir_all(dir).unwrap();
}
#[test]
fn native_design_exports_preserve_nets_and_do_not_claim_validation() {
    let p = generator::demo(&builtin_catalog());
    let pcb = pcb(&p).unwrap();
    assert!(pcb.starts_with("(kicad_pcb"));
    assert_eq!(pcb.matches(" (footprint ").count(), p.components.len() + 4);
    assert_eq!(pcb.matches("np_thru_hole").count(), 4);
    assert_eq!(pcb.matches(" (net ").count() > p.nets.len(), true);
    let export = KiCadAdapter { root: temp() }.export_design(&p).unwrap();
    assert!(export.files.iter().any(|f| f.name == "board.kicad_pcb"));
    assert!(export.files.iter().any(|f| f.name == "main.cpp"));
    assert!(!export.warnings.is_empty());
    assert!(!export.files.iter().any(|f| f.name.ends_with(".gbr")));
}

#[test]
fn imported_catalog_names_cannot_create_csv_formulas() {
    let mut p = generator::demo(&builtin_catalog());
    p.definitions[0].name = "\t=1+1".into();
    let bundle = KiCadAdapter { root: temp() }.export_design(&p).unwrap();
    let bom = &bundle
        .files
        .iter()
        .find(|f| f.name == "bom.csv")
        .unwrap()
        .content;
    assert!(bom.contains("\"'\t=1+1\""));
}
#[test]
fn raw_spice_parser_checks_completeness_and_finiteness() {
    let raw = "Title: Example\nFlags: real\nNo. Variables: 2\nNo. Points: 2\nVariables:\n0 time time\n1 v(n1) voltage\nValues:\n0 0\n 12\n1 0.1\n 11\n";
    let (vars, rows) = parse_raw(raw).unwrap();
    assert_eq!(vars, vec!["time", "v(n1)"]);
    assert_eq!(rows, vec![vec![0., 12.], vec![0.1, 11.]]);
    assert!(parse_raw(&raw.replace(" 11\n", " NaN\n")).is_err());
    assert!(parse_raw(&raw.replace(" 11\n", "")).is_err());
    assert!(parse_raw(&raw.replace("No. Points: 2", "No. Points: 20")).is_err());
    assert!(parse_raw(&raw.replace("1 0.1", "1 -0.1")).is_err());
}
#[test]
fn serial_port_policy_rejects_paths_and_argument_injection() {
    for p in [
        "/dev/ttyUSB0",
        "/dev/ttyACM1",
        "COM3",
        "/dev/cu.usbserial-100",
    ] {
        assert!(valid_serial_port(p));
    }
    for p in [
        "/etc/passwd",
        "/dev/ttyUSB../../secret",
        "COM3 --erase-all",
        "$(echo bad)",
        "",
    ] {
        assert!(!valid_serial_port(p));
    }
}
