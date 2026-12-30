use crate::{commands::validate_project, document, *};
pub(super) struct Builder<'a> {
    pub(super) p: ProjectSnapshot,
    catalog: &'a [ComponentDefinition],
}
impl<'a> Builder<'a> {
    pub(super) fn new(intent: &DesignIntent, catalog: &'a [ComponentDefinition]) -> Self {
        Self {
            p: super::blank(intent),
            catalog,
        }
    }
    pub(super) fn part(
        &mut self,
        id: &str,
        def: &str,
        reference: &str,
        x: f64,
        y: f64,
    ) -> DomainResult<()> {
        let d = self
            .catalog
            .iter()
            .find(|d| d.id == def)
            .ok_or("Composant du gabarit absent")?;
        self.p.components.push(ComponentInstance {
            placement_locked: None,
            id: id.into(),
            definition_id: def.into(),
            reference: reference.into(),
            position: Point {
                x: x * self.p.board.width / 120.,
                y: y * self.p.board.height / 90.,
            },
            rotation: 0.,
            values: d
                .parameters
                .iter()
                .map(|s| (s.key.clone(), s.initial))
                .collect(),
        });
        if !self.p.definitions.iter().any(|a| a.id == d.id) {
            self.p.definitions.push(d.clone());
        }
        Ok(())
    }
    pub(super) fn value(&mut self, id: &str, key: &str, value: f64) {
        self.p
            .components
            .iter_mut()
            .find(|c| c.id == id)
            .expect("builder component")
            .values
            .insert(key.into(), value);
    }
    pub(super) fn net(&mut self, id: &str, name: &str, pins: &[(&str, &str)]) {
        self.p.nets.push(Net {
            id: id.into(),
            name: name.into(),
            nodes: pins
                .iter()
                .map(|(c, p)| PinRef {
                    component_id: (*c).into(),
                    pin_id: (*p).into(),
                })
                .collect(),
        });
    }
    pub(super) fn finish(mut self) -> DomainResult<ProjectSnapshot> {
        document::initialize_symbols(&mut self.p);
        crate::symbols::arrange_new(&mut self.p)?;
        validate_project(&self.p)?;
        crate::pcb::fit_template(&mut self.p)?;
        validate_project(&self.p)?;
        Ok(self.p)
    }
}
