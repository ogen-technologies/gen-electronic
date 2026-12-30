//! Pivoted LU with reusable storage and sparse row masks. No numerical dropping.
//! Dense storage bounds fill-in; masks avoid arithmetic on structural zeros.
use super::{Budget, StampMatrix};
use crate::DomainResult;

pub struct LinearSolver {
    n: usize,
    factors: Vec<f64>,
    rhs: Vec<f64>,
    masks: Vec<Vec<u64>>,
    column_masks: Vec<Vec<u64>>,
    rows: Vec<usize>,
    columns: Vec<usize>,
    order: Vec<usize>,
    inverse: Vec<usize>,
}
fn active_from(mask: &[u64], start: usize, columns: &mut Vec<usize>) {
    columns.clear();
    for (word, &bits) in mask.iter().enumerate().skip(start / 64) {
        let mut active = bits;
        while active != 0 {
            let col = word * 64 + active.trailing_zeros() as usize;
            if col >= start {
                columns.push(col);
            }
            active &= active - 1;
        }
    }
}
impl LinearSolver {
    pub fn new(n: usize) -> Self {
        Self {
            n,
            factors: vec![0.; n * n],
            rhs: vec![0.; n],
            masks: vec![vec![0; n.div_ceil(64)]; n],
            column_masks: vec![vec![0; n.div_ceil(64)]; n],
            rows: Vec::with_capacity(n),
            columns: Vec::with_capacity(n),
            order: Vec::with_capacity(n),
            inverse: vec![0; n],
        }
    }
    #[cfg(test)]
    fn solve(
        &mut self,
        matrix: &[Vec<f64>],
        rhs: &[f64],
        budget: &mut Budget,
    ) -> DomainResult<Vec<f64>> {
        let n = self.n;
        self.solve_stamped(
            &StampMatrix {
                values: matrix.to_vec(),
                columns: vec![(0..n).collect(); n],
                entries: n * n,
            },
            rhs,
            budget,
        )
    }
    pub(super) fn solve_stamped(
        &mut self,
        input: &StampMatrix,
        rhs: &[f64],
        budget: &mut Budget,
    ) -> DomainResult<Vec<f64>> {
        let n = self.n;
        let matrix = &input.values;
        if matrix.len() != n || rhs.len() != n || matrix.iter().any(|r| r.len() != n) {
            return Err("Dimensions du système linéaire incompatibles".into());
        }
        if self.order.is_empty() {
            if n > 16 {
                budget.consume(0, (n * n) as u64)?;
            }
            self.order.extend(0..n);
            if n > 16 {
                // Eliminate local nodes before high-degree rails. Reuse this
                // ordering only, never stale coefficients or pivot choices.
                self.order.sort_by_cached_key(|&i| {
                    (0..n)
                        .filter(|&j| matrix[i][j] != 0. || matrix[j][i] != 0.)
                        .count()
                });
            }
            for (j, &col) in self.order.iter().enumerate() {
                self.inverse[col] = j;
            }
        }
        budget.consume(0, (input.entries + n + 2 * n * n.div_ceil(64)) as u64)?;
        for column in &mut self.column_masks {
            column.fill(0);
        }
        let mut cleared = 0;
        for (i, &row) in self.order.iter().enumerate() {
            self.rhs[i] = rhs[row];
            // Reset all entries used by the preceding factorization, even
            // after a row pivot, a singular matrix or an interrupted solve.
            for (word, bits) in self.masks[i].iter_mut().enumerate() {
                while *bits != 0 {
                    let col = word * 64 + bits.trailing_zeros() as usize;
                    self.factors[i * n + col] = 0.;
                    *bits &= *bits - 1;
                    cleared += 1;
                }
            }
            for &col in &input.columns[row] {
                let j = self.inverse[col];
                let coefficient = matrix[row][col];
                self.factors[i * n + j] = coefficient;
                if coefficient != 0. {
                    self.masks[i][j / 64] |= 1u64 << (j % 64);
                    self.column_masks[j][i / 64] |= 1u64 << (i % 64);
                }
            }
        }
        budget.consume(0, cleared)?;
        for k in 0..n {
            // Pivot over all structural candidates, including generated fill.
            // An empty column fails the same singularity check as a zero pivot.
            active_from(&self.column_masks[k], k, &mut self.rows);
            let mut work = 2 * (self.rows.len() + n.div_ceil(64) - k / 64);
            let pivot = self
                .rows
                .iter()
                .copied()
                .max_by(|&i, &j| {
                    self.factors[i * n + k]
                        .abs()
                        .total_cmp(&self.factors[j * n + k].abs())
                })
                .unwrap_or(k);
            let diagonal = self.factors[pivot * n + k];
            if !diagonal.is_finite() || diagonal.abs() < 1e-18 {
                budget.consume(0, work as u64)?;
                return Err(
                    "Matrice singulière : réseau flottant ou contraintes incompatibles".into(),
                );
            }
            if pivot != k {
                work += 2 * n;
                for j in 0..n {
                    self.factors.swap(k * n + j, pivot * n + j);
                    let column = &mut self.column_masks[j];
                    let a = (column[k / 64] >> (k % 64)) & 1;
                    let b = (column[pivot / 64] >> (pivot % 64)) & 1;
                    column[k / 64] ^= (a ^ b) << (k % 64);
                    column[pivot / 64] ^= (a ^ b) << (pivot % 64);
                }
                self.rhs.swap(k, pivot);
                self.masks.swap(k, pivot);
            }
            active_from(&self.masks[k], k + 1, &mut self.columns);
            for &i in &self.rows {
                if i == k {
                    continue;
                }
                let a = self.factors[i * n + k];
                if a == 0. {
                    continue;
                }
                let m = a / self.factors[k * n + k];
                work += self.columns.len() + 2;
                self.factors[i * n + k] = 0.;
                for &j in &self.columns {
                    self.factors[i * n + j] -= m * self.factors[k * n + j];
                    self.masks[i][j / 64] |= 1u64 << (j % 64);
                    self.column_masks[j][i / 64] |= 1u64 << (i % 64);
                }
                self.rhs[i] -= m * self.rhs[k];
            }
            budget.consume(0, work as u64)?;
        }
        let mut x = vec![0.; n];
        for i in (0..n).rev() {
            let mut sum = 0.;
            active_from(&self.masks[i], i + 1, &mut self.columns);
            budget.consume(0, (self.columns.len() + 1 + n.div_ceil(64) - i / 64) as u64)?;
            for &j in &self.columns {
                sum += self.factors[i * n + j] * x[self.order[j]];
            }
            x[self.order[i]] = (self.rhs[i] - sum) / self.factors[i * n + i];
        }
        if x.iter().any(|v| !v.is_finite()) {
            return Err("Résultat linéaire non fini".into());
        }
        Ok(x)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pivoted_sparse_rows_recover_the_known_solution_across_word_boundaries() {
        for n in [2, 8, 16, 17, 63, 64, 65, 128, 129, 160] {
            let mut a = vec![vec![0.; n]; n];
            let solution: Vec<_> = (0..n).map(|i| ((i * 13 % 29) as f64 - 14.) / 7.).collect();
            for i in 0..n {
                a[i][i] = 4.;
                if i > 0 {
                    a[i][i - 1] = -0.7;
                }
                if i + 1 < n {
                    a[i][i + 1] = -1.3;
                }
                a[i][(i + 7) % n] += 0.2;
            }
            a.swap(0, n - 1);
            let b: Vec<_> = a
                .iter()
                .map(|row| row.iter().zip(&solution).map(|(a, x)| a * x).sum())
                .collect();
            let mut solver = LinearSolver::new(n);
            for _ in 0..3 {
                let actual = solver.solve(&a, &b, &mut Budget::interactive()).unwrap();
                assert!(
                    actual
                        .iter()
                        .zip(&solution)
                        .all(|(a, b)| (a - b).abs() < 1e-11)
                );
            }
        }
    }
    #[test]
    fn structural_residual_and_solution_match_dense_products_after_contact_changes() {
        let n = 74;
        let mut a = StampMatrix::new(n, &[], &[]);
        let mut solver = LinearSolver::new(n);
        let exact: Vec<_> = (0..n).map(|i| (i % 7) as f64 - 2.).collect();
        for offset in [1, 7, 5, 1] {
            a.reset();
            for i in 0..n {
                let j = (i + offset) % n;
                a.pair(i, j);
                a.values[i][i] = 4.;
                a.values[i][j] = -1.;
                a.values[j][i] = -0.5;
            }
            let b: Vec<f64> = a
                .values
                .iter()
                .map(|row| row.iter().zip(&exact).map(|(v, x)| v * x).sum())
                .collect();
            assert_eq!(a.residual_norm(&b, &exact), 0.);
            let actual = solver
                .solve_stamped(&a, &b, &mut Budget::interactive())
                .unwrap();
            assert!(
                actual
                    .iter()
                    .zip(&exact)
                    .all(|(v, x)| (v - x).abs() < 1e-12)
            );
            a.reset();
            for (i, row) in a.values.iter().enumerate() {
                for (j, &v) in row.iter().enumerate() {
                    assert_eq!(v, if i == j { 1e-12 } else { 0. });
                }
            }
        }
    }
    #[test]
    fn shared_rail_fill_stays_bounded_and_a_dense_update_is_metered() {
        let n = 129;
        // Eliminating the supply first would turn a star into a dense block.
        let mut a = vec![vec![0.; n]; n];
        a[0][0] = n as f64;
        for i in 1..n {
            a[0][i] = -1.;
            a[i][0] = -1.;
            a[i][i] = 2.;
        }
        let mut solver = LinearSolver::new(n);
        let mut budget = Budget::interactive();
        let allowance = (6 * n * n) as u64;
        budget.work = allowance;
        let b = vec![1.; n];
        let x = solver.solve(&a, &b, &mut budget).unwrap();
        assert!(x.iter().all(|v| (v - 1.).abs() < 1e-12));
        assert!(!budget.exhausted());
        // Changing the active Jacobian must rebuild both masks and factors.
        for (i, row) in a.iter_mut().enumerate() {
            row.fill(-1.);
            row[i] = n as f64;
        }
        budget.work = allowance;
        assert!(
            solver
                .solve(&a, &b, &mut budget)
                .unwrap_err()
                .contains("Budget")
        );
        assert!(budget.exhausted());
        let x = solver.solve(&a, &b, &mut Budget::interactive()).unwrap();
        assert!(x.iter().all(|v| (v - 1.).abs() < 1e-11));
    }
    #[test]
    fn singular_systems_are_refused() {
        assert!(
            LinearSolver::new(2)
                .solve(
                    &[vec![1., 1.], vec![2., 2.]],
                    &[1., 2.],
                    &mut Budget::interactive()
                )
                .is_err()
        );
    }
}
