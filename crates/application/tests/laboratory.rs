use gen_application::laboratory::Laboratory;
use gen_domain::*;
#[test]
fn programmed_firmware_requires_a_real_runtime_and_never_falls_back_to_the_bench() {
    let catalog = gen_domain::catalog::builtin_catalog();
    let mut project = gen_domain::generator::generate(
        &DesignIntent {
            name: "Firmware guard".into(),
            template: "powerDriver".into(),
            input_voltage: 12.,
            load_current: 1.,
            board_width: 120.,
            board_height: 90.,
        },
        &catalog,
    )
    .unwrap();
    let mut recipe = gen_domain::physics::recipe(&project);
    recipe.firmware.as_mut().unwrap().mode = "program".into();
    project.simulation_recipe = Some(recipe);
    let mut laboratory = Laboratory::new("guard".into(), project, None).unwrap();
    laboratory.tick();
    let frame = laboratory.frame();
    assert_eq!(frame.status, "failed");
    assert!(frame.reason.unwrap().contains("runtime ESP32"));
    assert_eq!(frame.sample.time, 0.);
}
