use crate::{error, pool};
use napi::Result;
use napi_derive::napi;
use rayon::prelude::*;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

struct Output<'a> {
    kind: &'a str,
    path: &'a str,
    dependencies: &'a [Value],
}

#[derive(Deserialize)]
struct Changes {
    content: HashSet<String>,
    refreshed: HashSet<String>,
    #[serde(skip)]
    tags: HashSet<String>,
    #[serde(skip)]
    folders: HashSet<String>,
    notes: Vec<(String, Vec<String>, Vec<String>)>,
    previous_count: usize,
    files: HashSet<String>,
    external: HashSet<String>,
    scopes: Vec<(String, Value)>,
    projections: HashSet<String>,
    locations: HashMap<String, String>,
    prior_locations: HashMap<String, String>,
    queries: HashSet<(bool, Vec<String>)>,
}

#[derive(Deserialize)]
struct Graph {
    current: Vec<(String, String, usize)>,
    previous: Vec<(String, String, usize)>,
    dependencies: Vec<Vec<Value>>,
    changes: Changes,
}

fn views<'a>(output: &Output<'a>) -> Vec<(&'a str, &'a str)> {
    let mut result = Vec::new();
    for d in output.dependencies {
        if d["type"] != "derived-view" {
            continue;
        }
        let id = d["id"].as_str().unwrap_or_default();
        let version = d["version"].as_str().unwrap_or_default();
        if let Some(i) = result.iter().position(|(key, _)| *key == id) {
            result[i] = (id, version);
        } else {
            result.push((id, version));
        }
    }
    result
}

fn queries(output: &Output) -> Vec<String> {
    let mut items = output
        .dependencies
        .iter()
        .filter(|d| d["type"] == "derived-query")
        .map(|d| {
            format!(
                "{}\0{}",
                d["id"].as_str().unwrap_or_default(),
                d["fingerprint"].as_str().unwrap_or_default()
            )
        })
        .collect::<Vec<_>>();
    items.sort_unstable_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    items
}

fn derived(current: &Output, previous: &Output) -> Option<Value> {
    let now = views(current);
    let before = views(previous);
    for &(id, version) in &now {
        if !before.contains(&(id, version)) {
            return Some(json!({"type":"derived-view","id":id,"version":version}));
        }
    }
    for (id, version) in before {
        if !now.iter().any(|(key, _)| *key == id) {
            return Some(json!({"type":"derived-view","id":id,"version":version}));
        }
    }
    let a = queries(current);
    let b = queries(previous);
    let changed = a
        .iter()
        .enumerate()
        .find(|(i, key)| b.get(*i) != Some(key))
        .map(|(_, key)| key)
        .or_else(|| b.get(a.len()))?;
    Some(json!({"type":"derived-query","id":changed.split('\0').next()}))
}

impl Changes {
    fn expand_content(&mut self) {
        let mut linked = HashSet::new();
        for (slug, _, targets) in &self.notes {
            if self.content.contains(slug) {
                linked.extend(targets.iter().cloned());
            }
        }
        self.content.extend(linked);
        if self.previous_count < self.notes.len()
            && self.notes[self.previous_count..]
                .iter()
                .all(|(slug, _, _)| self.content.contains(slug))
        {
            self.projections.insert("navigation".into());
            self.projections.insert("recent-posts".into());
        }
        for (slug, tags, _) in self.notes.drain(..) {
            if self.content.contains(&slug) {
                self.tags.extend(tags);
            }
        }
        for slug in &self.content {
            let mut path = slug.as_str();
            while let Some((parent, _)) = path.rsplit_once('/') {
                self.folders.insert(parent.to_owned());
                path = parent;
            }
            self.folders.insert(String::new());
        }
    }

    fn affects(&self, slug: &str) -> bool {
        self.content.contains(slug) || self.refreshed.contains(slug)
    }

    fn reason(&self, output: &Output, previous: Option<&&Output>) -> Option<Value> {
        let Some(previous) = previous else {
            return Some(json!({"type":"new-output"}));
        };
        if output.kind != previous.kind {
            return Some(json!({"type":"kind-changed","previousKind":previous.kind}));
        }
        if let Some(reason) = derived(output, previous) {
            return Some(reason);
        }
        for (id, scope) in &self.scopes {
            if scope["type"] == "all"
                || (scope["type"] == "content" && output.kind == "content")
                || (scope["type"] == "output"
                    && scope["paths"]
                        .as_array()
                        .is_some_and(|paths| paths.iter().any(|p| p == output.path)))
            {
                return Some(json!({"type":"external","id":id}));
            }
        }
        for d in output.dependencies.iter().chain(previous.dependencies) {
            let field = |key: &str| d[key].as_str().unwrap_or_default();
            let changed = match field("type") {
                "unknown" => return Some(json!({"type":"unknown-dependency"})),
                "external" => self.external.contains(field("id")),
                "global" => !self.content.is_empty(),
                "content" => self.affects(field("slug")),
                "tag" => self.tags.contains(field("tag")),
                "folder" => self.folders.contains(field("folder")),
                "file" => self.files.contains(field("path")),
                "projection" => match field("projection") {
                    "taxonomy-tags" => !self.tags.is_empty(),
                    "taxonomy-folders" => !self.folders.is_empty(),
                    other => self.projections.contains(other),
                },
                "public-location" => {
                    let mut path = String::new();
                    for part in field("pathname")
                        .split(['/', '\\'])
                        .filter(|p| !p.is_empty())
                    {
                        path.push('/');
                        path.push_str(part);
                    }
                    if path.is_empty() {
                        path.push('/');
                    }
                    let owner = self.locations.get(&path);
                    owner != self.prior_locations.get(&path)
                        || owner.is_some_and(|slug| self.affects(slug))
                }
                "content-query" => {
                    let unknown = d["unknown"].as_bool().unwrap_or(false);
                    let fields = d["properties"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|v| v.as_str().map(str::to_owned))
                        .collect();
                    if self.queries.contains(&(unknown, fields)) {
                        return Some(
                            json!({"type":"content-query","properties":d["properties"],"unknown":unknown}),
                        );
                    }
                    false
                }
                _ => false,
            };
            if changed {
                return Some(d.clone());
            }
        }
        None
    }
}

fn resolve_outputs<'a>(
    outputs: &'a [(String, String, usize)],
    dependencies: &'a [Vec<Value>],
) -> Result<Vec<Output<'a>>> {
    outputs
        .iter()
        .map(|(kind, path, index)| {
            Ok(Output {
                kind: kind.as_str(),
                path: path.as_str(),
                dependencies: dependencies
                    .get(*index)
                    .ok_or_else(|| error("Invalid output dependencies"))?,
            })
        })
        .collect()
}

#[napi]
pub fn output_graph(input: String) -> Result<String> {
    let graph: Graph = serde_json::from_str(&input).map_err(error)?;
    let current = resolve_outputs(&graph.current, &graph.dependencies)?;
    let previous = resolve_outputs(&graph.previous, &graph.dependencies)?;
    let mut changes = graph.changes;
    changes.expand_content();
    let prior = previous
        .iter()
        .map(|o| (o.path, o))
        .collect::<HashMap<_, _>>();
    let paths = current.iter().map(|o| o.path).collect::<HashSet<_>>();
    let affected = pool()?.install(|| {
        current
            .par_iter()
            .enumerate()
            .filter_map(|(i, output)| {
                changes
                    .reason(output, prior.get(&output.path))
                    .map(|reason| (i, reason))
            })
            .collect::<Vec<_>>()
    });
    let removed = previous
        .iter()
        .enumerate()
        .filter_map(|(i, o)| (!paths.contains(&o.path)).then_some(i))
        .collect::<Vec<_>>();
    let full = current
        .iter()
        .any(|o| o.dependencies.iter().any(|d| d["type"] == "unknown"));
    serde_json::to_string(&(affected, removed, full)).map_err(error)
}
