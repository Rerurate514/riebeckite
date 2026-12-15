import fs from "node:fs/promises";
import path from "node:path";
import {
  createRemoteCacheBackend,
  resolveRemoteCacheConfig,
} from "../cache/remote_cache.js";
import { mapConcurrent } from "../utils/concurrency.js";
import {
  CONTENT_CACHE_SCHEMA_VERSION,
  cacheDirectory,
  cacheFilePath,
  hash,
  isMissingFileError,
  versionDirectory,
  writeAtomically,
} from "./content_cache_io.js";
import type {
  PersistentContentCache,
  PersistentContentCacheEntry,
  PersistentContentCacheLookup,
  PersistentContentCacheOptions,
} from "./content_cache_types.js";
import type { CachedContentDependency } from "./content_dependency_tracker.js";
import { type NativeCache, nativeEngine } from "./native_engine.js";

const REMOTE_NAMESPACE = `content-v${CONTENT_CACHE_SCHEMA_VERSION}`;
const PRUNE_CONCURRENCY = 24;

export function createPersistentContentCache(
  options: PersistentContentCacheOptions,
) {
  const { config, logger, tracer } = options;
  const baseDir = cacheDirectory(config);
  const versionDir = versionDirectory(baseDir);
  const sqlite =
    process.env.RIEBECKITE_BINARY_BUILD_STATE === "1" ||
    process.env.RIEBECKITE_NATIVE_ENGINE === "1"
      ? nativeEngine()?.ContentCache
      : undefined;
  let database: Promise<NativeCache | undefined> | undefined;
  function openDatabase() {
    if (!sqlite) return;
    database ??= fs
      .mkdir(versionDir, { recursive: true })
      .then(() => new sqlite(path.join(versionDir, "content.sqlite")))
      .catch((error) => {
        logger?.warn(
          "SQLite content cache is unavailable; using file entries.",
          { error: String(error) },
        );
        return undefined;
      });
    return database;
  }
  async function persist(filePath: string, key: string, raw: string) {
    const db = await openDatabase();
    if (db) {
      try {
        db.put(key, raw);
        return;
      } catch (error) {
        logger?.warn("SQLite cache write failed; using file entries.", {
          error: String(error),
        });
        database = Promise.resolve(undefined);
      }
    }
    await writeAtomically(filePath, versionDir, raw);
  }
  const remoteConfig = resolveRemoteCacheConfig(config);
  const remote = remoteConfig
    ? createRemoteCacheBackend(remoteConfig, { logger, tracer })
    : undefined;

  const parseAndValidate = (
    raw: string,
    key: string,
  ): PersistentContentCacheLookup => {
    let entry: PersistentContentCacheEntry;
    try {
      entry = JSON.parse(raw) as PersistentContentCacheEntry;
    } catch (error) {
      logger?.warn(
        "Persistent content cache entry is corrupted and will be ignored.",
        {
          key,
          error: error instanceof Error ? error.message : String(error),
        },
      );
      return { status: "miss", reason: "corrupted" };
    }

    if (typeof entry !== "object" || entry === null) {
      return { status: "miss", reason: "invalid-entry" };
    }
    if (entry.schemaVersion !== CONTENT_CACHE_SCHEMA_VERSION) {
      return { status: "miss", reason: "schema-mismatch" };
    }
    if (entry.key !== key) {
      return { status: "miss", reason: "key-mismatch" };
    }
    if (!isValidCacheEntry(entry)) {
      return { status: "miss", reason: "invalid-entry" };
    }

    return { status: "hit", entry };
  };

  const cache: PersistentContentCache = {
    async lookup(key: string): Promise<PersistentContentCacheLookup> {
      if (!config.cache?.enabled) {
        return { status: "miss", reason: "disabled" };
      }

      const filePath = cacheFilePath(baseDir, key);
      let raw: string | undefined;
      const db = await openDatabase();
      if (db) {
        try {
          const record = db.get(key);
          if (record !== null) return parseAndValidate(record, key);
        } catch (error) {
          logger?.warn("SQLite cache read failed; using file entries.", {
            error: String(error),
          });
          database = Promise.resolve(undefined);
        }
      }
      try {
        raw = await fs.readFile(filePath, "utf8");
      } catch (error) {
        if (!isMissingFileError(error)) {
          logger?.warn(
            "Persistent content cache entry could not be read and will be ignored.",
            {
              key,
              error: error instanceof Error ? error.message : String(error),
            },
          );
          return { status: "miss", reason: "unreadable" };
        }
      }

      if (raw !== undefined) {
        return parseAndValidate(raw, key);
      }

      if (remote) {
        const remoteRaw = await remote.get(REMOTE_NAMESPACE, key);
        if (remoteRaw !== undefined) {
          const validated = parseAndValidate(remoteRaw, key);
          if (validated.status === "hit") {
            await persist(filePath, key, remoteRaw).catch(() => undefined);
            return validated;
          }
        }
      }

      return { status: "miss", reason: "no-entry" };
    },

    async get(key: string): Promise<PersistentContentCacheEntry | undefined> {
      const result = await cache.lookup(key);
      return result.status === "hit" ? result.entry : undefined;
    },

    async set(key: string, value: PersistentContentCacheEntry): Promise<void> {
      if (!config.cache?.enabled) return;

      const filePath = cacheFilePath(baseDir, key);
      const serialized = JSON.stringify(value);
      if (serialized === undefined) {
        throw new TypeError(
          "Persistent content cache values must be JSON serializable.",
        );
      }

      try {
        await persist(filePath, key, serialized);
        tracer?.event("persistentContentCache.write", { key });
      } catch (error) {
        logger?.warn(
          "Persistent content cache entry could not be written and will be ignored.",
          {
            key,
            error: error instanceof Error ? error.message : String(error),
          },
        );
      }

      if (remote) {
        await remote.set(REMOTE_NAMESPACE, key, serialized);
      }
    },

    async clear(): Promise<void> {
      database = undefined;
      try {
        await fs.rm(baseDir, { recursive: true, force: true });
      } catch {
        // Ignore errors on clear
      }
    },

    async prune(referencedKeys: ReadonlySet<string>): Promise<number> {
      if (!config.cache?.enabled) return 0;
      const referencedFiles = new Set<string>();
      for (const key of referencedKeys) {
        referencedFiles.add(`${hash(key)}.json`);
      }

      let removed = 0;
      const db = await openDatabase();
      if (db) {
        try {
          removed = db.prune([...referencedKeys]);
        } catch (error) {
          logger?.warn("SQLite cache pruning failed.", {
            error: String(error),
          });
        }
      }
      const versionEntries = await fs
        .readdir(versionDir, { withFileTypes: true })
        .catch(() => []);
      const staleFiles = versionEntries
        .filter(
          (entry) =>
            entry.isFile() &&
            /^[a-f0-9]{64}\.json$/u.test(entry.name) &&
            !referencedFiles.has(entry.name),
        )
        .map((entry) => path.join(versionDir, entry.name));

      await mapConcurrent(staleFiles, PRUNE_CONCURRENCY, async (target) => {
        try {
          await fs.rm(target, { force: true });
          removed += 1;
        } catch {
          // Ignore best-effort GC errors
        }
      });

      // Remove obsolete schema version directories (e.g. v4 when on v5)
      const currentVersionName = path.basename(versionDir);
      const baseEntries = await fs
        .readdir(baseDir, { withFileTypes: true })
        .catch(() => []);
      for (const entry of baseEntries) {
        if (
          entry.isDirectory() &&
          /^v\d+$/u.test(entry.name) &&
          entry.name !== currentVersionName
        ) {
          await fs
            .rm(path.join(baseDir, entry.name), {
              recursive: true,
              force: true,
            })
            .catch(() => undefined);
        }
      }

      if (removed > 0) {
        tracer?.event("persistentContentCache.prune", { removed });
      }
      return removed;
    },
  };

  return cache;
}

export function isValidCacheEntry(
  entry: PersistentContentCacheEntry,
): entry is PersistentContentCacheEntry {
  return (
    typeof entry === "object" &&
    entry !== null &&
    typeof entry.key === "string" &&
    typeof entry.schemaVersion === "number" &&
    Array.isArray(entry.dependencies) &&
    entry.dependencies.every(isValidDependency) &&
    typeof entry.value === "object" &&
    entry.value !== null &&
    typeof entry.value.html === "string" &&
    typeof entry.value.frontmatter === "object" &&
    entry.value.frontmatter !== null &&
    !Array.isArray(entry.value.frontmatter)
  );
}

export function isValidDependency(
  value: unknown,
): value is CachedContentDependency {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<CachedContentDependency>;
  return (
    (candidate.kind === "content" ||
      candidate.kind === "file" ||
      candidate.kind === "link") &&
    typeof candidate.id === "string" &&
    typeof candidate.fingerprint === "string"
  );
}
