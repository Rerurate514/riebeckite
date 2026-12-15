use std::cell::RefCell;

thread_local! {
    static BUFFER: RefCell<Vec<u32>> = const { RefCell::new(Vec::new()) };
}

#[no_mangle]
pub extern "C" fn reserve(words: usize) -> *mut u32 {
    BUFFER.with_borrow_mut(|buffer| {
        buffer.resize(words, 0);
        buffer.as_mut_ptr()
    })
}

#[no_mangle]
pub extern "C" fn affected(nodes: usize, roots: usize, blocked: usize) -> usize {
    BUFFER.with_borrow_mut(|buffer| {
        let mut pending = buffer[..roots].to_vec();
        let mut seen = vec![false; nodes];
        for &id in &buffer[roots..roots + blocked] {
            seen[id as usize] = true;
        }
        let mut reverse = vec![Vec::new(); nodes];
        for edge in buffer[roots + blocked..].chunks_exact(2) {
            reverse[edge[0] as usize].push(edge[1]);
        }
        let mut count = 0;
        while let Some(id) = pending.pop() {
            for &next in &reverse[id as usize] {
                if !seen[next as usize] {
                    seen[next as usize] = true;
                    buffer[count] = next;
                    count += 1;
                    pending.push(next);
                }
            }
        }
        count
    })
}

fn simple_links(source: &[u32]) -> Option<Vec<u32>> {
    if source.first() == Some(&0xfeff) {
        return None;
    }
    let source: Vec<_> = source
        .iter()
        .map(|&unit| u8::try_from(unit).unwrap_or(255))
        .collect();
    let mut links = Vec::new();
    let mut offset = 0;
    for line in source.split(|&c| c == b'\n') {
        if line
            .iter()
            .any(|&c| matches!(c, 0..=31 | b'<' | b'\\' | b'`' | b'~'))
            || line.starts_with(b"    ")
        {
            return None;
        }
        let start = offset;
        offset += line.len() + 1;
        if !line.contains(&b'[') && !line.contains(&b']') {
            continue;
        }
        let image = line.first() == Some(&b'!');
        let open = usize::from(image);
        if let Some(wiki) = line[open..].strip_prefix(b"[[") {
            if wiki
                .strip_suffix(b"]]")?
                .iter()
                .any(|&c| matches!(c, b'[' | b']'))
            {
                return None;
            }
            continue;
        }
        if line.get(open) != Some(&b'[') {
            let array = line
                .strip_prefix(b"tags: [")
                .or_else(|| line.strip_prefix(b"aliases: ["))?;
            if array
                .strip_suffix(b"]")?
                .iter()
                .any(|&c| matches!(c, b'[' | b']'))
            {
                return None;
            }
            continue;
        }
        let close = line.iter().position(|&c| c == b']')?;
        if line[open + 1..close].contains(&b'[')
            || line.get(close + 1) != Some(&b'(')
            || line.last() != Some(&b')')
            || close + 3 >= line.len()
        {
            return None;
        }
        let url = &line[close + 2..line.len() - 1];
        if url
            .iter()
            .any(|&c| !c.is_ascii_alphanumeric() && !b"#%-./:=?_".contains(&c))
        {
            return None;
        }
        links.extend([
            start as u32,
            (start + close + 2) as u32,
            (offset - 2) as u32,
        ]);
    }
    Some(links)
}

#[no_mangle]
pub extern "C" fn markdown() -> i32 {
    BUFFER.with_borrow_mut(|buffer| {
        let Some(links) = simple_links(buffer) else {
            return -1;
        };
        buffer[..links.len()].copy_from_slice(&links);
        links.len() as i32
    })
}
