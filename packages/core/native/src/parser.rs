use markdown::{to_mdast, Constructs, ParseOptions};
use napi_derive::napi;
use serde_json::Value;

fn normalize(node: &mut Value, source: &str, offsets: &[usize]) -> Option<()> {
    let nullable: &[&str] = match node["type"].as_str()? {
        "definition" | "linkReference" | "imageReference" => return None,
        "inlineCode" if node["position"]["start"]["line"] != node["position"]["end"]["line"] => {
            return None
        }
        "link" | "image" => &["title"],
        "list" => &["start"],
        "listItem" => {
            if node["position"]["end"]["column"] == 1 {
                return None;
            }
            &["checked"]
        }
        "code" => &["lang", "meta"],
        _ => &[],
    };
    for key in nullable {
        node.as_object_mut()?.entry(*key).or_insert(Value::Null);
    }
    if node["type"] == "image" {
        let start = node["position"]["start"]["offset"].as_u64()? as usize;
        let end = node["position"]["end"]["offset"].as_u64()? as usize;
        if source.get(start + 2..end)?.contains("![") {
            return None;
        }
    }
    if node["checked"].is_boolean()
        && node["children"][0]["type"] == "paragraph"
        && node["children"][0]["children"][0]["type"] != "text"
    {
        let start = &mut node["children"][0]["position"]["start"];
        for key in ["column", "offset"] {
            start[key] = start[key].as_u64()?.checked_sub(4)?.into();
        }
    }
    if !offsets.is_empty() {
        let position = node.get_mut("position")?;
        for key in ["start", "end"] {
            let point = &mut position[key];
            let byte = point["offset"].as_u64()? as usize;
            let column = point["column"].as_u64()? as usize;
            let start = byte.checked_add(1)?.checked_sub(column)?;
            point["offset"] = (*offsets.get(byte)?).into();
            point["column"] = (offsets[byte].checked_sub(offsets[start])? + 1).into();
        }
    }
    if let Some(children) = node.get_mut("children").and_then(Value::as_array_mut) {
        for child in children {
            normalize(child, source, offsets)?;
        }
    }
    Some(())
}

#[napi]
pub fn parse_markdown(source: String) -> Option<String> {
    if source.len() > 512 * 1024
        || source.contains(['$', '\0', '\u{feff}', '\t', '\\'])
        || source.contains(">  ")
        || source.lines().any(|line| line.starts_with(' '))
        || source
            .matches(['>', '[', '*', '_', '~', '-', '+', '.', ')'])
            .take(128)
            .count()
            == 128
    {
        return None;
    }
    let options = ParseOptions {
        constructs: Constructs {
            frontmatter: true,
            ..Constructs::gfm()
        },
        ..ParseOptions::default()
    };
    let tree = to_mdast(&source, &options).ok()?;
    let mut offsets = Vec::new();
    if !source.is_ascii() {
        offsets.resize(source.len() + 1, 0);
        let mut units = 0;
        for (i, c) in source.char_indices() {
            offsets[i] = units;
            units += c.len_utf16();
        }
        offsets[source.len()] = units;
    }
    let mut tree = serde_json::to_value(tree).ok()?;
    normalize(&mut tree, &source, &offsets)?;
    serde_json::to_string(&tree).ok()
}
