use crate::tools;
use gen_domain::{DomainResult, SketchFeature, assembly::validate_geometry};
use std::{fmt::Write, fs, path::Path, sync::atomic::AtomicBool, time::Duration};
fn build(
    source: Option<&str>,
    step_export: bool,
    features: &[SketchFeature],
    root: &Path,
    cancel: &AtomicBool,
) -> DomainResult<Vec<u8>> {
    validate_geometry(features, source)?;
    let dir = tools::work_dir(root, "solid", 0)?;
    let result = (|| {
        let mut input = format!("{}\n", features.len());
        for f in features {
            writeln!(
                input,
                "{} {} {} {} {} {} {}",
                f.operation,
                f.base,
                f.depth,
                f.center.x,
                f.center.y,
                f.radius,
                f.profile.len()
            )
            .unwrap();
            for p in &f.profile {
                writeln!(input, "{} {}", p.x, p.y).unwrap();
            }
        }
        fs::write(dir.join("sketch.txt"), input).map_err(|e| e.to_string())?;
        if let Some(source) = source {
            fs::write(dir.join("source.step"), source).map_err(|e| e.to_string())?;
        }
        let args = if step_export {
            vec!["--step".into()]
        } else {
            vec![]
        };
        let output = tools::run(
            "solid",
            &args,
            &dir,
            &[(
                "LD_LIBRARY_PATH",
                tools::native_dir().join("cad").into_os_string(),
            )],
            Duration::from_secs(15),
            cancel,
        )?;
        if !output.success {
            return Err(format!(
                "Échec de construction de la pièce. {}",
                output.output
            ));
        }
        let file = dir.join(if step_export {
            "output.step"
        } else {
            "mesh.bin"
        });
        let size = fs::metadata(&file).map_err(|e| e.to_string())?.len();
        if size == 0 || size > (if step_export { 8_000_000 } else { 1_800_000 }) {
            return Err("Solide vide ou trop détaillé".into());
        }
        fs::read(file).map_err(|e| e.to_string())
    })();
    let _ = fs::remove_dir_all(dir);
    result
}

pub fn mesh(
    features: &[SketchFeature],
    source: Option<&str>,
    root: &Path,
    cancel: &AtomicBool,
) -> DomainResult<Vec<f32>> {
    let bytes = build(source, false, features, root, cancel)?;
    if bytes.len() % 36 != 0 {
        return Err("Maillage OCCT invalide".into());
    }
    let mesh: Vec<_> = bytes
        .chunks_exact(4)
        .map(|b| f32::from_ne_bytes(b.try_into().unwrap()))
        .collect();
    if mesh.iter().any(|v| !v.is_finite()) {
        return Err("Coordonnée OCCT invalide".into());
    }
    Ok(mesh)
}
pub fn step(
    features: &[SketchFeature],
    source: Option<&str>,
    root: &Path,
    cancel: &AtomicBool,
) -> DomainResult<String> {
    String::from_utf8(build(source, true, features, root, cancel)?).map_err(|e| e.to_string())
}
