use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;

fn collect(dir: &Path, files: &mut Vec<PathBuf>) -> io::Result<()> {
    let mut children = fs::read_dir(dir)?.collect::<io::Result<Vec<_>>>()?;
    children.sort_unstable_by_key(|entry| entry.file_name());
    let mut local = Vec::new();
    for entry in children {
        let kind = entry.file_type()?;
        if kind.is_dir() {
            collect(&entry.path(), files)?;
        } else if kind.is_file() {
            local.push(entry.path());
        }
    }
    files.extend(local);
    Ok(())
}

fn main() -> io::Result<()> {
    let root = std::env::args_os()
        .nth(1)
        .map(PathBuf::from)
        .ok_or(io::ErrorKind::InvalidInput)?;
    let mut files = Vec::new();
    collect(&root, &mut files)?;
    let count = thread::available_parallelism()
        .map_or(1, usize::from)
        .min(8)
        .min(files.len());
    let next = AtomicUsize::new(0);
    let worker = || -> io::Result<Vec<(usize, [u8; 32])>> {
        let mut buf = vec![0; 128 * 1024];
        let mut results = Vec::new();
        loop {
            let i = next.fetch_add(1, Ordering::Relaxed);
            let Some(path) = files.get(i) else { break };
            let mut file = File::open(path)?;
            let mut hash = Sha256::new();
            loop {
                let len = file.read(&mut buf)?;
                if len == 0 {
                    break;
                }
                hash.update(&buf[..len]);
            }
            results.push((i, hash.finalize().into()));
        }
        Ok(results)
    };
    let mut hashes = vec![[0; 32]; files.len()];
    thread::scope(|scope| -> io::Result<()> {
        let workers: Vec<_> = (0..count).map(|_| scope.spawn(worker)).collect();
        for handle in workers {
            for (i, hash) in handle.join().map_err(|_| io::ErrorKind::Other)?? {
                hashes[i] = hash;
            }
        }
        Ok(())
    })?;
    let mut out = BufWriter::new(io::stdout().lock());
    for (path, hash) in files.iter().zip(hashes) {
        let relative = path
            .strip_prefix(&root)
            .map_err(io::Error::other)?
            .to_str()
            .ok_or(io::ErrorKind::InvalidData)?;
        if relative.contains('\\') {
            return Err(io::ErrorKind::InvalidData.into());
        }
        out.write_all(&hash)?;
        out.write_all(relative.as_bytes())?;
        out.write_all(&[0])?;
    }
    out.flush()
}
