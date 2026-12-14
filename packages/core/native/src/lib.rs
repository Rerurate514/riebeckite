mod cache;
mod graph;
mod outputs;
mod parser;

use napi::bindgen_prelude::{Buffer, Result};
use napi_derive::napi;
use rayon::prelude::*;
use std::sync::OnceLock;

#[napi]
pub const PROTOCOL: u32 = 1;

fn error(e: impl std::fmt::Display) -> napi::Error {
    napi::Error::from_reason(e.to_string())
}

fn pool() -> Result<&'static rayon::ThreadPool> {
    static POOL: OnceLock<std::result::Result<rayon::ThreadPool, rayon::ThreadPoolBuildError>> =
        OnceLock::new();
    POOL.get_or_init(|| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(
                std::thread::available_parallelism()
                    .map_or(1, usize::from)
                    .min(8),
            )
            .build()
    })
    .as_ref()
    .map_err(error)
}

#[napi]
pub fn fingerprints(sources: Vec<Buffer>) -> Result<Buffer> {
    let slices: Vec<&[u8]> = sources.iter().map(|b| b.as_ref()).collect();
    let mut result = vec![0; sources.len() * 32];
    pool()?.install(|| {
        result
            .par_chunks_mut(32)
            .zip(slices)
            .for_each(|(dest, source)| {
                dest.copy_from_slice(blake3::hash(source).as_bytes());
            })
    });
    Ok(result.into())
}
