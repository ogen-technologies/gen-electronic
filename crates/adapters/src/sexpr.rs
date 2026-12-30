//! Data-only bounded S-expression parser shared by KiCad exchange adapters.
use gen_domain::DomainResult;
#[derive(Debug, Clone, PartialEq)]
pub enum SExpr {
    Atom(String),
    Text(String),
    List(Vec<SExpr>),
}
impl SExpr {
    pub fn text(&self) -> Option<&str> {
        match self {
            Self::Atom(s) | Self::Text(s) => Some(s),
            _ => None,
        }
    }
    pub fn items(&self) -> &[SExpr] {
        if let Self::List(items) = self {
            items
        } else {
            &[]
        }
    }
    pub fn head(&self) -> Option<&str> {
        self.items().first().and_then(Self::text)
    }
    pub fn child(&self, key: &str) -> Option<&SExpr> {
        self.items().iter().skip(1).find(|n| n.head() == Some(key))
    }
    pub fn children<'a>(&'a self, key: &'a str) -> impl Iterator<Item = &'a SExpr> {
        self.items()
            .iter()
            .skip(1)
            .filter(move |n| n.head() == Some(key))
    }
    pub fn field(&self, index: usize) -> DomainResult<&str> {
        self.items()
            .get(index)
            .and_then(Self::text)
            .ok_or_else(|| format!("Champ {index} absent dans {:?}", self.head()))
    }
    pub fn number(&self, index: usize) -> DomainResult<f64> {
        let n = self
            .field(index)?
            .parse::<f64>()
            .map_err(|_| "Nombre ECAD invalide")?;
        if !n.is_finite() {
            Err("Nombre ECAD non fini".into())
        } else {
            Ok(n)
        }
    }
}
pub fn quote(s: &str) -> String {
    format!(
        "\"{}\"",
        s.replace('\\', "\\\\")
            .replace('"', "\\\"")
            .replace('\n', "\\n")
            .replace('\r', "\\r")
            .replace('\t', "\\t")
    )
}
pub fn parse(source: &str) -> DomainResult<SExpr> {
    if source.len() > 16_000_000 {
        return Err("Fichier ECAD limité à 16 Mo.".into());
    }
    let mut chars = source.chars().peekable();
    let mut stack: Vec<Vec<SExpr>> = vec![];
    let mut root = None;
    let mut count = 0;
    while let Some(ch) = chars.next() {
        if ch.is_whitespace() {
            continue;
        }
        let item = match ch {
            '(' => {
                if stack.len() >= 64 {
                    return Err("Imbrication ECAD trop profonde".into());
                }
                stack.push(vec![]);
                continue;
            }
            ')' => SExpr::List(stack.pop().ok_or("Parenthèse fermante inattendue")?),
            '"' => {
                let mut text = String::new();
                let mut closed = false;
                while let Some(c) = chars.next() {
                    match c {
                        '"' => {
                            closed = true;
                            break;
                        }
                        '\\' => {
                            let escaped = chars.next().ok_or("Chaîne ECAD tronquée")?;
                            text.push(match escaped {
                                'n' => '\n',
                                'r' => '\r',
                                't' => '\t',
                                '"' => '"',
                                '\\' => '\\',
                                _ => return Err("Échappement ECAD inconnu".into()),
                            });
                        }
                        _ => text.push(c),
                    }
                    if text.len() > 64_000 {
                        return Err("Chaîne ECAD trop grande".into());
                    }
                }
                if !closed {
                    return Err("Chaîne ECAD non terminée".into());
                }
                SExpr::Text(text)
            }
            _ => {
                let mut atom = String::from(ch);
                while chars
                    .peek()
                    .is_some_and(|c| !c.is_whitespace() && *c != '(' && *c != ')' && *c != '"')
                {
                    atom.push(chars.next().unwrap());
                    if atom.len() > 64000 {
                        return Err("Atome ECAD trop grand".into());
                    }
                }
                SExpr::Atom(atom)
            }
        };
        count += 1;
        if count > 300_000 {
            return Err("Trop d’éléments ECAD".into());
        }
        if let Some(parent) = stack.last_mut() {
            parent.push(item);
        } else if root.replace(item).is_some() {
            return Err("Plusieurs documents ECAD concaténés".into());
        }
    }
    if !stack.is_empty() {
        return Err("Document ECAD incomplet".into());
    }
    let root = root.ok_or("Document ECAD vide")?;
    if !matches!(root, SExpr::List(_)) {
        return Err("Document ECAD attendu entre parenthèses".into());
    }
    Ok(root)
}
