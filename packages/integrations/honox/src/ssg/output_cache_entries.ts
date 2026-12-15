import { constants } from "node:fs";
import { copyFile, lstat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { runConcurrent } from "./concurrency.js";
import { nativeInventory } from "./native_inventory.js";
import {
  assertSafeLogicalOutputPath,
  ensureOutputCacheEntriesDirectory,
  isSafeCacheFileTarget,
  isSafeLogicalOutputPath,
  isSafeOutputCacheDirectory,
  isSafeOutputCacheEntriesDirectory,
  outputCacheEntriesPath,
  outputCacheEntryName,
  resolveOutputCacheFile,
} from "./output_cache_paths.js";
import {
  checksumFile,
  replaceOutputCacheEntry,
} from "./output_cache_replace.js";
import {
  type OutputCacheEntry,
  outputCacheValidationConcurrency,
} from "./output_cache_types.js";
import { isChecksum } from "./output_cache_validate.js";
import { measure } from "./runtime_metrics.js";

export async function prepareColdCache(outputCachePath: string) {
  const directory = outputCacheEntriesPath(outputCachePath);
  if (
    !(await isSafeOutputCacheDirectory(dirname(outputCachePath))) ||
    !(await isSafeCacheFileTarget(outputCachePath)) ||
    !(await ensureOutputCacheEntriesDirectory(directory))
  )
    return;
  return async (source: string, outputPath: string, checksum: string) => {
    assertSafeLogicalOutputPath(outputPath);
    const cachePath = outputCacheEntryName(outputPath);
    await copyFile(
      source,
      join(directory, cachePath),
      constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL,
    );
    return { cachePath, checksum };
  };
}

export async function saveOutputCacheEntries(
  directory: string,
  outputDirectory: string,
  outputs: Readonly<Record<string, OutputCacheEntry>>,
  finalOutputInventory: Readonly<Record<string, string>> | undefined,
  timingsMs: Record<string, number> | undefined,
): Promise<Record<string, OutputCacheEntry>> {
  const created = await ensureOutputCacheEntriesDirectory(directory);
  const sortedPaths = Object.keys(outputs).sort();
  const resolved = new Map<string, OutputCacheEntry>();
  await runConcurrent(sortedPaths, 24, async (outputPath) => {
    assertSafeLogicalOutputPath(outputPath);
    const existing = outputs[outputPath];
    if (existing.cachePath && existing.checksum) {
      if (
        existing.cachePath !== outputCacheEntryName(outputPath) ||
        !isChecksum(existing.checksum)
      ) {
        throw new Error(`Invalid SSG output cache entry: ${outputPath}`);
      }
      if (!created) {
        const cached = await existingOutputCacheEntry(
          existing,
          join(directory, existing.cachePath),
        );
        if (cached) {
          resolved.set(outputPath, cached);
          return;
        }
      }
    }
    const source = resolveOutputCacheFile(outputDirectory, outputPath);
    const cachePath = outputCacheEntryName(outputPath);
    const destination = join(directory, cachePath);
    if (created) {
      await measure(timingsMs, "outputCacheEntryCopy", () =>
        copyFile(
          source,
          destination,
          constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL,
        ),
      );
    } else {
      await replaceOutputCacheEntry(source, destination, timingsMs);
    }
    const checksum = finalOutputInventory?.[outputPath];
    if (!checksum) {
      const cachedChecksum = await checksumFile(destination);
      if (!cachedChecksum) {
        throw new Error(`Could not checksum cached output: ${outputPath}`);
      }
      resolved.set(
        outputPath,
        await withOutputCacheEntryStat(
          { cachePath, checksum: cachedChecksum },
          destination,
        ),
      );
      return;
    }
    resolved.set(
      outputPath,
      await withOutputCacheEntryStat({ cachePath, checksum }, destination),
    );
  });
  const entries: Record<string, OutputCacheEntry> = {};
  for (const outputPath of sortedPaths) {
    const entry = resolved.get(outputPath);
    if (entry) entries[outputPath] = entry;
  }
  return entries;
}

export async function withOutputCacheEntryStat(
  entry: OutputCacheEntry,
  path: string,
): Promise<OutputCacheEntry> {
  const info = await lstat(path).catch(() => undefined);
  if (!info?.isFile() || info.isSymbolicLink()) return entry;
  return { ...entry, size: info.size, modifiedAtMs: info.mtimeMs };
}

export async function existingOutputCacheEntry(
  entry: OutputCacheEntry,
  path: string,
): Promise<OutputCacheEntry | undefined> {
  const info = await lstat(path).catch(() => undefined);
  if (!info?.isFile() || info.isSymbolicLink()) return undefined;
  return { ...entry, size: info.size, modifiedAtMs: info.mtimeMs };
}

export async function validateOutputCacheEntries(
  outputCachePath: string,
  entries: Readonly<Record<string, OutputCacheEntry>>,
  timingsMs?: Record<string, number>,
): Promise<boolean> {
  try {
    const directory = outputCacheEntriesPath(outputCachePath);
    if (!(await isSafeOutputCacheEntriesDirectory(directory))) return false;
    const entriesToValidate = Object.entries(entries);
    const inventory =
      process.env.GITHUB_ACTIONS === "true"
        ? await nativeInventory(directory)
        : undefined;
    let nextEntryIndex = 0;
    let valid = true;
    const validateEntry = async (): Promise<void> => {
      while (valid) {
        const next = entriesToValidate[nextEntryIndex++];
        if (!next) return;
        const [outputPath, entry] = next;
        if (
          !isSafeLogicalOutputPath(outputPath) ||
          entry.cachePath !== outputCacheEntryName(outputPath) ||
          !isChecksum(entry.checksum)
        ) {
          valid = false;
          return;
        }
        if (inventory) {
          if (inventory[entry.cachePath] !== entry.checksum) {
            valid = false;
            return;
          }
          if (entry.size !== undefined && entry.modifiedAtMs !== undefined) {
            continue;
          }
        }
        const path = resolveOutputCacheFile(directory, entry.cachePath);
        const info = await lstat(path).catch(() => undefined);
        if (!info?.isFile() || info.isSymbolicLink()) {
          valid = false;
          return;
        }
        if (entry.size === info.size && entry.modifiedAtMs === info.mtimeMs) {
          continue;
        }
        const checksum =
          inventory?.[entry.cachePath] ??
          (await measure(timingsMs, "outputCacheEntryChecksum", () =>
            checksumFile(path),
          ));
        if (checksum !== entry.checksum) {
          valid = false;
          return;
        }
        entry.size = info.size;
        entry.modifiedAtMs = info.mtimeMs;
      }
    };
    await Promise.all(
      Array.from(
        {
          length: Math.min(
            outputCacheValidationConcurrency,
            entriesToValidate.length,
          ),
        },
        validateEntry,
      ),
    );
    return valid;
  } catch {
    return false;
  }
}
