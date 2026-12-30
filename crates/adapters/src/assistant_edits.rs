// Bind unambiguous, literal edits to the selected project before decoding a local model.
pub(crate) fn deletion_target<'a>(
    text: &str,
    components: impl IntoIterator<Item = (&'a str, &'a str)>,
) -> Option<&'a str> {
    let mut clauses = text
        .split(['.', ';', '\n'])
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let first = clauses.next()?;
    let (verb, target) = first.split_once(' ')?;
    if !["supprime", "retire", "enleve", "delete", "remove"].contains(&verb)
        || clauses.any(|c| {
            !["garde ", "conserve ", "keep ", "preserve "]
                .iter()
                .any(|s| c.starts_with(s))
        })
        || [
            " si ", " if ", " sauf ", " except ", " ou ", " or ", "?", " ne ", " pas ",
        ]
        .iter()
        .any(|s| first.contains(s))
    {
        return None;
    }
    let target = [
        " et ses seules connexions",
        " et ses connexions",
        " and its connections",
    ]
    .iter()
    .find_map(|suffix| target.strip_suffix(suffix))
    .unwrap_or(target);
    if target.contains(" et ") || target.contains(" and ") {
        return None;
    }
    let words: Vec<_> = target
        .split(|c: char| !c.is_alphanumeric() && c != '-' && c != '_')
        .filter(|s| !s.is_empty())
        .collect();
    let id = words
        .windows(2)
        .find(|w| matches!(w[0], "identifiant" | "id"))
        .map(|w| w[1]);
    let bare: Vec<_> = words
        .iter()
        .copied()
        .filter(|w| {
            ![
                "uniquement",
                "seulement",
                "only",
                "le",
                "la",
                "the",
                "composant",
                "piece",
                "component",
            ]
            .contains(w)
        })
        .collect();
    let mut candidates = components.into_iter().filter(|(key, reference)| {
        words
            .iter()
            .any(|w| key.eq_ignore_ascii_case(w) || reference.eq_ignore_ascii_case(w))
    });
    let (key, reference) = candidates.next()?;
    if candidates.next().is_some() {
        return None;
    }
    let subject = words
        .iter()
        .copied()
        .find(|w| !["uniquement", "seulement", "only", "le", "la", "the"].contains(w))?;
    if !reference.eq_ignore_ascii_case(subject)
        && !key.eq_ignore_ascii_case(subject)
        && ![
            "composant",
            "piece",
            "component",
            "led",
            "resistance",
            "resistor",
            "diode",
            "condensateur",
            "capacitor",
            "transistor",
            "fusible",
            "fuse",
            "capteur",
            "sensor",
            "connecteur",
            "connector",
        ]
        .contains(&subject)
    {
        return None;
    }
    if [
        " puis ",
        " then ",
        " et ajoute",
        " et modifie",
        " and add",
        " and change",
        " et branche",
    ]
    .iter()
    .any(|s| text.contains(s))
    {
        return None;
    }
    let explicit = id.is_some_and(|id| key.eq_ignore_ascii_case(id))
        || (bare.len() == 1
            && (reference.eq_ignore_ascii_case(bare[0]) || key.eq_ignore_ascii_case(bare[0])));
    explicit.then_some(key)
}

#[cfg(test)]
mod deletion_tests {
    use super::deletion_target;
    #[test]
    fn binds_only_a_positive_single_component_deletion() {
        let parts = [("load", "R1"), ("part-2", "R2")];
        assert_eq!(
            deletion_target(
                "retire la resistance parallele R2 (identifiant part-2) et ses seules connexions. garde la source et R1 intactes.",
                parts
            ),
            Some("part-2")
        );
        assert_eq!(deletion_target("remove R1.", parts), Some("load"));
        for prompt in [
            "Ne supprime pas R1.",
            "Supprime R1 et R2.",
            "Supprime la connexion de R1 (identifiant load).",
            "Supprime R1. Ajoute un fusible.",
            "Retire R2 si R1 est ouverte.",
            "remove R1. Keep R2 and add a capacitor.",
        ] {
            assert_eq!(
                deletion_target(&prompt.to_lowercase(), parts),
                None,
                "{prompt}"
            );
        }
    }
}
