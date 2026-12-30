//! Damped least-squares inverse kinematics, using the same local frames as the scene.
use super::{iso, rest, vector};
use gen_domain::*;
use rapier3d_f64::na::{
    Isometry3, SMatrix, SVector, Translation3, Unit, UnitQuaternion, Vector3 as V,
};
use std::collections::BTreeMap;
pub fn inverse(
    a: &MachineAssembly,
    target: &MeasuredPose,
    seed: &BTreeMap<String, f64>,
) -> DomainResult<BTreeMap<String, f64>> {
    let cfg = a
        .plant
        .as_ref()
        .filter(|p| p.robot_chain.len() == 6)
        .ok_or("Sélectionnez un bras à six pivots")?;
    let chain: Vec<_> = cfg
        .robot_chain
        .iter()
        .map(|id| a.parts.iter().find(|p| &p.id == id).ok_or("Pivot absent"))
        .collect::<Result<_, _>>()?;
    let joints: Vec<_> = chain
        .iter()
        .map(|p| p.joint.as_ref().ok_or("Articulation absente"))
        .collect::<Result<_, _>>()?;
    let limit = SVector::<f64, 6>::from_fn(|i, _| joints[i].travel.to_radians());
    let target = Isometry3::from_parts(
        Translation3::from(vector(&target.position) * 0.001),
        UnitQuaternion::from_euler_angles(
            target.rotation.x.to_radians(),
            target.rotation.y.to_radians(),
            target.rotation.z.to_radians(),
        ),
    );
    let forward = |q: &SVector<f64, 6>| {
        let mut pose = rest(a, chain[0]);
        let mut origins = [V::zeros(); 6];
        let mut axes = [V::zeros(); 6];
        for i in 0..6 {
            if i != 0 {
                pose *= iso(chain[i]);
            }
            let axis = Unit::new_normalize(vector(&joints[i].axis));
            origins[i] = pose.translation.vector;
            axes[i] = pose.rotation * axis.into_inner();
            pose *= Isometry3::from_parts(
                Translation3::identity(),
                UnitQuaternion::from_axis_angle(&axis, q[i]),
            );
        }
        pose *= Isometry3::from_parts(
            Translation3::from(vector(&cfg.tool_offset) * 0.001),
            UnitQuaternion::identity(),
        );
        (pose, origins, axes)
    };
    for initial in [0., 0.32, 0.65] {
        let mut q = SVector::<f64, 6>::from_fn(|i, _| {
            seed.get(&chain[i].id)
                .map_or(limit[i] * initial, |d| d.to_radians())
                .clamp(0., limit[i])
        });
        for _ in 0..160 {
            let (pose, origins, axes) = forward(&q);
            let dp = target.translation.vector - pose.translation.vector;
            let dr = (target.rotation * pose.rotation.inverse()).scaled_axis();
            if dp.norm() < 0.0003 && dr.norm() < 0.008 {
                return Ok(chain
                    .iter()
                    .enumerate()
                    .map(|(i, p)| (p.id.clone(), q[i] / limit[i]))
                    .collect());
            }
            let mut error = SVector::<f64, 6>::zeros();
            error.fixed_rows_mut::<3>(0).copy_from(&dp);
            error.fixed_rows_mut::<3>(3).copy_from(&(dr * 0.12));
            let jac = SMatrix::<f64, 6, 6>::from_fn(|row, i| {
                if row < 3 {
                    axes[i].cross(&(pose.translation.vector - origins[i]))[row]
                } else {
                    axes[i][row - 3] * 0.12
                }
            });
            let lhs = jac * jac.transpose() + SMatrix::<f64, 6, 6>::identity() * 0.000012;
            let Some(delta) = lhs.lu().solve(&error) else {
                break;
            };
            let dq = jac.transpose() * delta;
            for i in 0..6 {
                q[i] = (q[i] + dq[i].clamp(-0.15, 0.15)).clamp(0., limit[i]);
            }
        }
    }
    Err("Pose inaccessible dans les limites des six pivots".into())
}
