use crate::error;
use napi::Result;
use napi_derive::napi;
use rusqlite::{Connection, OpenFlags, OptionalExtension};

#[napi]
pub struct ContentCache {
    db: Connection,
}

#[napi]
impl ContentCache {
    #[napi(constructor)]
    pub fn new(file: String) -> Result<Self> {
        let db = Connection::open_with_flags(
            file,
            OpenFlags::SQLITE_OPEN_READ_WRITE
                | OpenFlags::SQLITE_OPEN_CREATE
                | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )
        .map_err(error)?;
        db.execute_batch(
            "PRAGMA trusted_schema=OFF;
             PRAGMA journal_mode=WAL;
             PRAGMA synchronous=NORMAL;
             PRAGMA temp_store=MEMORY;
             CREATE TABLE IF NOT EXISTS records (id TEXT PRIMARY KEY, body TEXT NOT NULL, digest BLOB NOT NULL) WITHOUT ROWID;",
        ).map_err(error)?;
        Ok(Self { db })
    }

    #[napi]
    pub fn get(&self, key: String) -> Result<Option<String>> {
        let mut stmt = self
            .db
            .prepare_cached("SELECT body, digest FROM records WHERE id=?1")
            .map_err(error)?;
        let row: Option<(String, Vec<u8>)> = stmt
            .query_row([key], |row| Ok((row.get(0)?, row.get(1)?)))
            .optional()
            .map_err(error)?;
        Ok(row.and_then(|(data, digest)| {
            (blake3::hash(data.as_bytes()).as_bytes().as_slice() == digest).then_some(data)
        }))
    }

    #[napi]
    pub fn put(&self, key: String, value: String) -> Result<()> {
        let digest = blake3::hash(value.as_bytes());
        self.db
            .prepare_cached("INSERT OR REPLACE INTO records VALUES (?1, ?2, ?3)")
            .and_then(|mut stmt| stmt.execute(rusqlite::params![key, value, digest.as_bytes()]))
            .map_err(error)?;
        Ok(())
    }

    #[napi]
    pub fn prune(&mut self, keys: Vec<String>) -> Result<u32> {
        let tx = self.db.transaction().map_err(error)?;
        tx.execute_batch("CREATE TEMP TABLE keep (id TEXT PRIMARY KEY) WITHOUT ROWID")
            .map_err(error)?;
        {
            let mut insert = tx
                .prepare("INSERT OR IGNORE INTO keep VALUES (?1)")
                .map_err(error)?;
            for key in keys {
                insert.execute([key]).map_err(error)?;
            }
        }
        let removed = tx
            .execute(
                "DELETE FROM records WHERE id NOT IN (SELECT id FROM keep)",
                [],
            )
            .map_err(error)?;
        tx.execute_batch("DROP TABLE temp.keep").map_err(error)?;
        tx.commit().map_err(error)?;
        self.db
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE)")
            .map_err(error)?;
        Ok(removed as u32)
    }
}
