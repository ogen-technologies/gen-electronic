//! Offline linear small-strain elasticity, with mm, N and MPa throughout.
use crate::{cad, tools};
use gen_domain::{DomainResult, SketchFeature};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    fmt::Write,
    fs,
    path::Path,
    sync::atomic::AtomicBool,
    time::Duration,
};
type V = [f64; 3];
fn sub(a: V, b: V) -> V {
    std::array::from_fn(|i| a[i] - b[i])
}
fn norm(a: V) -> f64 {
    a.iter().map(|x| x * x).sum::<f64>().sqrt()
}
fn area(a: V, b: V, c: V) -> f64 {
    let u = sub(b, a);
    let v = sub(c, a);
    norm([
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
    ]) / 2.
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Load {
    fixed: Vec<usize>,
    loaded: Vec<usize>,
    young_mpa: f64,
    poisson: f64,
    force: V,
    #[serde(default)]
    moment_nm: V,
}
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct Face {
    id: usize,
    area: f64,
    center: V,
}
struct Mesh {
    nodes: Vec<V>,
    surfaces: Vec<(usize, [usize; 6])>,
    tets: Vec<[usize; 10]>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Study {
    faces: Vec<Face>,
    vertices: Vec<V>,
    triangles: Vec<[usize; 4]>,
    elements: usize,
    nodes: usize,
    displacement: Vec<V>,
    von_mises: Vec<f64>,
    reaction: Option<V>,
    reaction_moment_nm: Option<V>,
    loaded_mean: Option<V>,
}
// CalculiX writes adjacent %12.5E fields. On Windows the C runtime uses
// three exponent digits, making a negative value one character wider.
fn frd_values(mut fields: &str) -> Option<Vec<f64>> {
    let mut values = Vec::new();
    loop {
        fields = fields.trim_start();
        if fields.is_empty() {
            return Some(values);
        }
        let exponent = fields.get(fields.find('E')? + 1..)?;
        let unsigned = exponent
            .strip_prefix('+')
            .or_else(|| exponent.strip_prefix('-'))?;
        let digits = unsigned.bytes().take_while(u8::is_ascii_digit).count();
        // A following unsigned mantissa can touch the exponent without padding.
        let adjacent = unsigned.as_bytes().get(digits) == Some(&b'.');
        let exponent_len = digits.checked_sub(usize::from(adjacent))?;
        if !(2..=3).contains(&exponent_len) {
            return None;
        }
        let end = fields.len() - unsigned.len() + exponent_len;
        let (field, remaining) = fields.split_at(end);
        let value = field.parse::<f64>().ok().filter(|v| v.is_finite())?;
        values.push(value);
        fields = remaining;
    }
}

// Gmsh ASCII MSH 2.2 retains the elementary CAD face tag on each boundary triangle.
fn parse(s: &str) -> DomainResult<Mesh> {
    let mut nodes = vec![[0.; 3]];
    let mut tags = BTreeMap::new();
    let mut tets = vec![];
    let mut surfaces = vec![];
    let mut lines = s.lines();
    while let Some(section) = lines.next() {
        if section != "$Nodes" && section != "$Elements" {
            continue;
        }
        let count = lines
            .next()
            .and_then(|s| s.parse::<usize>().ok())
            .ok_or("Entête Gmsh invalide")?;
        if count > 100000 {
            return Err("Maillage trop dense. Augmentez la taille de maille.".into());
        }
        for _ in 0..count {
            let mut v = lines.next().ok_or("Maillage tronqué")?.split_whitespace();
            let number = |s: Option<&str>| {
                s.and_then(|i| i.parse::<usize>().ok())
                    .ok_or("Index Gmsh invalide")
            };
            let tag = number(v.next())?;
            if section == "$Nodes" {
                let mut pos = [0.; 3];
                for x in &mut pos {
                    *x = v
                        .next()
                        .and_then(|a| a.parse::<f64>().ok())
                        .filter(|x| x.is_finite())
                        .ok_or("Coordonnée non finie")?;
                }
                if tags.insert(tag, nodes.len()).is_some() {
                    return Err("Nœud dupliqué".into());
                }
                nodes.push(pos);
                continue;
            }
            let ty = number(v.next())?;
            let nt = number(v.next())?;
            if ty != 9 && ty != 11 {
                continue;
            }
            let mut face = 0;
            for index in 0..nt {
                let t = number(v.next())?;
                if index == 1 {
                    face = t;
                }
            }
            let take = |s: &str| tags.get(&s.parse::<usize>().ok()?).copied();
            let ids = v
                .map(|s| take(s).ok_or("Nœud de maille inconnu"))
                .collect::<Result<Vec<_>, _>>()?;
            if ty == 9 {
                surfaces.push((
                    face,
                    ids.try_into()
                        .map_err(|_| "Triangle quadratique invalide")?,
                ));
            } else {
                let mut tet: [usize; 10] = ids
                    .try_into()
                    .map_err(|_| "Tétraèdre quadratique invalide")?;
                tet.swap(8, 9);
                tets.push(tet);
            }
        }
    }
    if tets.is_empty() || surfaces.is_empty() || nodes.len() > 45001 {
        return Err("Solide non maillé ou limite de 45 000 nœuds dépassée.".into());
    }
    Ok(Mesh {
        nodes,
        tets,
        surfaces,
    })
}
fn read_limited(file: &Path, max: u64) -> DomainResult<String> {
    let size = fs::metadata(file).map_err(|e| e.to_string())?.len();
    if size == 0 || size > max {
        return Err("Sortie de calcul vide ou trop volumineuse".into());
    }
    fs::read_to_string(file).map_err(|e| e.to_string())
}
fn run(id: &str, args: &[&str], dir: &Path, cancel: &AtomicBool) -> DomainResult<()> {
    let output = tools::run(
        id,
        &args.iter().map(Into::into).collect::<Vec<_>>(),
        dir,
        &[
            (
                "LD_LIBRARY_PATH",
                tools::native_dir().join("structural").into_os_string(),
            ),
            ("OMP_NUM_THREADS", "1".into()),
            ("CCX_NPROC_RESULTS", "1".into()),
        ],
        Duration::from_secs(75),
        cancel,
    )?;
    if !output.success || output.output.contains("*ERROR") || output.output.contains("Error   :") {
        return Err(format!(
            "{id} a arrêté le calcul. {}",
            output
                .output
                .chars()
                .rev()
                .take(1400)
                .collect::<String>()
                .chars()
                .rev()
                .collect::<String>()
        ));
    }
    Ok(())
}
pub fn study(
    f: &[SketchFeature],
    source: Option<&str>,
    size: f64,
    load: Option<Load>,
    root: &Path,
    cancel: &AtomicBool,
) -> DomainResult<Study> {
    if !(0.25..=250.).contains(&size) {
        return Err("Taille de maille attendue entre 0,25 mm et 250 mm".into());
    }
    let dir = tempfile::Builder::new()
        .prefix("fem-")
        .tempdir_in({
            fs::create_dir_all(root).map_err(|e| e.to_string())?;
            root
        })
        .map_err(|e| e.to_string())?;
    let path = dir.path();
    let solid = cad::step(f, source, root, cancel)?;
    fs::write(path.join("part.step"), solid).map_err(|e| e.to_string())?;
    let geo = format!(
        "SetFactory(\"OpenCASCADE\");\nv()=ShapeFromFile(\"part.step\");\nbb()=BoundingBox Volume{{v()}};\nIf ((bb(3)-bb(0))*(bb(4)-bb(1))*(bb(5)-bb(2))/{size}^3 > 24000)\n Error(\"Maillage trop dense\"); Exit;\nEndIf\nMesh.MeshSizeMin={size}; Mesh.MeshSizeMax={size}; Mesh.ElementOrder=2; Mesh.MshFileVersion=2.2; Mesh.Binary=0; Mesh.SaveAll=1; General.NumThreads=1;\n"
    );
    fs::write(path.join("mesh.geo"), geo).map_err(|e| e.to_string())?;
    run(
        "gmsh",
        &[
            "mesh.geo", "-3", "-format", "msh2", "-o", "part.msh", "-v", "2", "-nt", "1",
            "-nopopup",
        ],
        path,
        cancel,
    )?;
    let m = parse(&read_limited(&path.join("part.msh"), 32_000_000)?)?;
    let mut faces: BTreeMap<usize, Face> = BTreeMap::new();
    let mut index = BTreeMap::new();
    let mut boundary = vec![];
    let mut tris = vec![];
    let mut fixed = BTreeSet::new();
    let mut weights: BTreeMap<usize, f64> = BTreeMap::new();
    for &(id, t) in &m.surfaces {
        let g = faces.entry(id).or_insert_with(|| Face {
            id,
            ..Default::default()
        });
        let mut total = 0.;
        for tri in [
            [t[0], t[3], t[5]],
            [t[1], t[4], t[3]],
            [t[2], t[5], t[4]],
            [t[3], t[4], t[5]],
        ] {
            let [a, b, c] = tri.map(|n| m.nodes[n]);
            let ar = area(a, b, c);
            total += ar;
            g.area += ar;
            for i in 0..3 {
                g.center[i] += ar * (a[i] + b[i] + c[i]) / 3.;
            }
            let [i, j, k] = tri.map(|n| {
                *index.entry(n).or_insert_with(|| {
                    boundary.push(n);
                    boundary.len() - 1
                })
            });
            tris.push([id, i, j, k]);
        }
        if let Some(l) = &load {
            if l.fixed.contains(&id) {
                fixed.extend(t);
            }
            if l.loaded.contains(&id) {
                for n in &t[3..] {
                    *weights.entry(*n).or_default() += total / 3.;
                }
            }
        }
    }
    for f in faces.values_mut() {
        if f.area <= 0. {
            return Err("Face de surface nulle".into());
        }
        for x in &mut f.center {
            *x /= f.area;
        }
    }
    let mut result = Study {
        elements: m.tets.len(),
        nodes: m.nodes.len() - 1,
        faces: faces.into_values().collect(),
        vertices: boundary.iter().map(|i| m.nodes[*i]).collect(),
        triangles: tris,
        displacement: vec![],
        von_mises: vec![],
        reaction: None,
        reaction_moment_nm: None,
        loaded_mean: None,
    };
    let Some(l) = load else {
        return Ok(result);
    };
    let valid = |ids: &[usize]| {
        !ids.is_empty()
            && ids.len() <= 64
            && ids
                .iter()
                .all(|id| result.faces.iter().any(|f| f.id == *id))
    };
    if !valid(&l.fixed)
        || !valid(&l.loaded)
        || l.loaded.iter().any(|f| l.fixed.contains(f))
        || !(1.0..=1e7).contains(&l.young_mpa)
        || !(-0.9..=0.495).contains(&l.poisson)
        || !l.force.iter().all(|f| f.is_finite() && f.abs() <= 1e8)
        || !l.moment_nm.iter().all(|m| m.is_finite() && m.abs() <= 1e6)
        || norm(l.force) + norm(l.moment_nm) == 0.
    {
        return Err(
            "Sélectionnez des faces distinctes, un matériau et une force non nulle.".into(),
        );
    }
    // Every disconnected solid needs a clamped surface.
    let mut parent: Vec<usize> = (0..m.nodes.len()).collect();
    fn root_id(p: &mut [usize], mut n: usize) -> usize {
        while p[n] != n {
            p[n] = p[p[n]];
            n = p[n];
        }
        n
    }
    for tet in &m.tets {
        let r = root_id(&mut parent, tet[0]);
        for &n in &tet[1..] {
            let o = root_id(&mut parent, n);
            parent[o] = r;
        }
    }
    let anchored: BTreeSet<_> = fixed.iter().map(|&i| root_id(&mut parent, i)).collect();
    if m.tets
        .iter()
        .any(|t| !anchored.contains(&root_id(&mut parent, t[0])))
    {
        return Err("Chaque solide indépendant doit comporter une face encastrée.".into());
    }
    let mut deck = String::from("*HEADING\nGen Electronic - static, mm N MPa\n*NODE\n");
    for (i, v) in m.nodes.iter().enumerate().skip(1) {
        writeln!(deck, "{i},{},{},{}", v[0], v[1], v[2]).unwrap();
    }
    deck.push_str("*ELEMENT,TYPE=C3D10,ELSET=BODY\n");
    for (i, t) in m.tets.iter().enumerate() {
        write!(deck, "{}", i + 1).unwrap();
        for n in t {
            write!(deck, ",{n}").unwrap();
        }
        deck.push('\n');
    }
    writeln!(deck,"*MATERIAL,NAME=SOLID\n*ELASTIC\n{},{}\n*SOLID SECTION,ELSET=BODY,MATERIAL=SOLID\n*BOUNDARY",l.young_mpa,l.poisson).unwrap();
    for i in &fixed {
        writeln!(deck, "{i},1,3").unwrap();
    }
    deck.push_str("*STEP\n*STATIC\n*CLOAD\n");
    let total = weights.values().sum::<f64>();
    use rapier3d_f64::na::{Matrix3, Vector3};
    let center = weights.iter().fold(Vector3::zeros(), |v, (n, w)| {
        v + Vector3::from(m.nodes[*n]) * (*w / total)
    });
    let mut inertia = Matrix3::<f64>::zeros();
    for (n, w) in &weights {
        let arm = Vector3::from(m.nodes[*n]) - center;
        inertia +=
            (Matrix3::identity() * arm.norm_squared() - arm * arm.transpose()) * (*w / total);
    }
    let spin = inertia
        .lu()
        .solve(&(Vector3::from(l.moment_nm) * 1000.))
        .ok_or("Surface de chargement dégénérée")?;
    let mut applied = 0.;
    for (n, w) in &weights {
        let arm = Vector3::from(m.nodes[*n]) - center;
        let f = (Vector3::from(l.force) + spin.cross(&arm)) * (*w / total);
        applied += f.norm();
        for i in 0..3 {
            if f[i] != 0. {
                writeln!(deck, "{n},{},{:.10e}", i + 1, f[i]).unwrap();
            }
        }
    }
    deck.push_str("*NODE FILE\nU,RF\n*EL FILE\nS\n*END STEP\n");
    fs::write(path.join("part.inp"), deck).map_err(|e| e.to_string())?;
    run("ccx", &["-i", "part"], path, cancel)?;
    let frd = read_limited(&path.join("part.frd"), 48_000_000)?;
    let mut u = BTreeMap::new();
    let mut stress = BTreeMap::new();
    let mut reaction = [0.; 3];
    let mut reaction_moment = Vector3::zeros();
    let mut block = "";
    for line in frd.lines() {
        if line.starts_with(" -4") {
            block = line.split_whitespace().nth(1).unwrap_or("");
            continue;
        }
        if line.starts_with(" -3") {
            block = "";
            continue;
        }
        if !line.starts_with(" -1") || !matches!(block, "DISP" | "STRESS" | "FORC") {
            continue;
        }
        let id = line
            .get(3..13)
            .and_then(|s| s.trim().parse::<usize>().ok())
            .ok_or("Nœud FRD invalide")?;
        let vals = frd_values(&line[13..]).ok_or("Champ numérique FRD invalide ou non fini")?;
        match (block, vals.as_slice()) {
            ("DISP", [x, y, z, ..]) => {
                u.insert(id, [*x, *y, *z]);
            }
            ("STRESS", [x, y, z, xy, yz, zx, ..]) => {
                stress.insert(
                    id,
                    (((x - y).powi(2) + (y - z).powi(2) + (z - x).powi(2)) / 2.
                        + 3. * (xy * xy + yz * yz + zx * zx))
                        .sqrt(),
                );
            }
            ("FORC", v) if v.len() >= 3 && fixed.contains(&id) => {
                reaction_moment += (Vector3::from(m.nodes[id]) - center)
                    .cross(&Vector3::new(v[0], v[1], v[2]))
                    * 0.001;
                for i in 0..3 {
                    reaction[i] += v[i];
                }
            }
            _ => {}
        }
    }
    let mut mean = [0.; 3];
    for (n, w) in weights {
        let d = u.get(&n).ok_or("Déplacement de la face chargée absent")?;
        for i in 0..3 {
            mean[i] += d[i] * w / total;
        }
    }
    for n in boundary {
        result
            .displacement
            .push(*u.get(&n).ok_or("Déplacement nodal absent")?);
        result
            .von_mises
            .push(*stress.get(&n).ok_or("Contrainte nodale absente")?);
    }
    let residual = norm(std::array::from_fn(|i| reaction[i] + l.force[i]));
    if residual > applied * 0.005 + 1e-7 {
        return Err(
            "Équilibre des réactions non atteint. Vérifiez les appuis et le maillage.".into(),
        );
    }
    result.reaction = Some(reaction);
    result.reaction_moment_nm = Some(reaction_moment.into());
    result.loaded_mean = Some(mean);
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::frd_values;
    #[test]
    fn decodes_real_frd_records_on_unix_and_windows() {
        assert_eq!(
            frd_values(" 0.00000E+00 1.00000E-03-8.69565E-06"),
            Some(vec![0., 0.001, -8.69565e-6])
        );
        assert_eq!(
            frd_values("3.46945E-0183.46945E-018-6.00000E-0020.00000E+000"),
            Some(vec![3.46945e-18, 3.46945e-18, -0.06, 0.])
        );
        assert_eq!(
            frd_values("-5.78241E-017-5.78241E-0171.00000E+000"),
            Some(vec![-5.78241e-17, -5.78241e-17, 1.])
        );
        for invalid in ["NaN", "0.00000E+", "0.00000E+0000", "1.00000E+999"] {
            assert_eq!(frd_values(invalid), None);
        }
    }
}
