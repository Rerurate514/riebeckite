use crate::error;
use napi::Result;
use napi_derive::napi;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};

#[derive(Deserialize, Hash, Eq, PartialEq)]
struct Dependency {
    kind: String,
    id: String,
}

#[derive(Deserialize)]
struct Graph {
    roots: Vec<Dependency>,
    entries: Vec<(String, Vec<Dependency>, Option<Vec<String>>)>,
    previous: Option<HashMap<String, String>>,
    current: Option<HashMap<String, String>>,
}

#[napi]
pub fn content_graph(input: String) -> Result<String> {
    let Graph {
        mut roots,
        entries,
        previous,
        current,
    } = serde_json::from_str(&input).map_err(error)?;
    let mut seen: HashSet<_> = roots
        .iter()
        .filter(|d| d.kind == "content")
        .map(|d| d.id.clone())
        .collect();
    let mut affected = Vec::new();
    let mut reverse = HashMap::<Dependency, Vec<String>>::new();
    for (slug, dependencies, targets) in entries {
        if let (Some(before), Some(after), Some(links)) = (&previous, &current, targets) {
            if links.iter().any(|link| before.get(link) != after.get(link))
                && seen.insert(slug.clone())
            {
                affected.push(slug.clone());
            }
        }
        for dependency in dependencies {
            reverse.entry(dependency).or_default().push(slug.clone());
        }
    }
    while let Some(root) = roots.pop() {
        for slug in reverse.remove(&root).unwrap_or_default() {
            if seen.insert(slug.clone()) {
                affected.push(slug.clone());
                roots.push(Dependency {
                    kind: "content".into(),
                    id: slug,
                });
            }
        }
    }
    serde_json::to_string(&affected).map_err(error)
}
