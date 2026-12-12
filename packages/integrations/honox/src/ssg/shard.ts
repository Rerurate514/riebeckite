import { constants } from "node:fs";
import {
  copyFile,
  link,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { runConcurrent } from "./concurrency.js";

export type SsgShardSpec = {
  /** 1-based shard index (1..total). */
  readonly index: number;
  /** Total number of shards (>= 2). */
  readonly total: number;
};

export const SHARD_MANIFEST_FILE = ".riebeckite-shard.json";

export function parseSsgShard(
  raw: string | undefined = process.env.RIEBECKITE_SSG_SHARD,
): SsgShardSpec | undefined {
  if (!raw || raw.trim() === "") return undefined;
  const match = /^(\d+)\s*\/\s*(\d+)$/u.exec(raw.trim());
  if (!match) {
    throw new Error(
      `Invalid SSG shard "${raw}". Expected "<index>/<total>" such as "1/4".`,
    );
  }
  const index = Number.parseInt(match[1] ?? "", 10);
  const total = Number.parseInt(match[2] ?? "", 10);
  if (
    !Number.isInteger(index) ||
    !Number.isInteger(total) ||
    total < 1 ||
    index < 1 ||
    index > total
  ) {
    throw new Error(
      `Invalid SSG shard "${raw}". Index must be between 1 and total.`,
    );
  }
  return total === 1 ? undefined : { index, total };
}

export function selectShardItems<T>(
  items: readonly T[],
  shard: SsgShardSpec | undefined,
  keyOf: (item: T) => string,
): T[] {
  if (!shard) return [...items];
  const sorted = [...items].sort((left, right) =>
    keyOf(left).localeCompare(keyOf(right)),
  );
  const zeroBased = shard.index - 1;
  return sorted.filter((_, idx) => idx % shard.total === zeroBased);
}

export type ShardManifest = {
  readonly version: 1;
  readonly shard: SsgShardSpec;
  readonly files: readonly string[];
};

export async function writeShardManifest(
  outputDirectory: string,
  shard: SsgShardSpec,
  files: readonly string[],
): Promise<void> {
  const manifest: ShardManifest = {
    version: 1,
    shard,
    files: [...files].sort(),
  };
  await writeFile(
    join(outputDirectory, SHARD_MANIFEST_FILE),
    `${JSON.stringify(manifest, null, 2)}\n`,
    "utf8",
  );
}

export async function mergeSsgShardDirectories(input: {
  readonly shardDirectories: readonly string[];
  readonly outputDirectory: string;
}): Promise<{
  readonly mergedFileCount: number;
  readonly shardCount: number;
}> {
  if (input.shardDirectories.length === 0) {
    throw new Error("At least one shard directory is required for merging.");
  }
  const outputDirectory = resolve(input.outputDirectory);
  const seenShards = new Set<number>();
  let expectedTotal: number | undefined;
  const filesToCopy: { source: string; relativePath: string }[] = [];
  const claimedPaths = new Map<string, number>();

  for (const dir of input.shardDirectories) {
    const resolvedDir = resolve(dir);
    const raw = await readFile(join(resolvedDir, SHARD_MANIFEST_FILE), "utf8");
    const manifest = JSON.parse(raw) as ShardManifest;
    if (manifest.version !== 1 || !manifest.shard) {
      throw new Error(`Invalid shard manifest in ${resolvedDir}`);
    }
    if (expectedTotal === undefined) {
      expectedTotal = manifest.shard.total;
    } else if (expectedTotal !== manifest.shard.total) {
      throw new Error(
        `Shard total mismatch: expected ${expectedTotal}, found ${manifest.shard.total} in ${resolvedDir}.`,
      );
    }
    if (seenShards.has(manifest.shard.index)) {
      throw new Error(`Duplicate shard index ${manifest.shard.index}.`);
    }
    seenShards.add(manifest.shard.index);

    const allFiles = await collectShardFiles(resolvedDir);
    for (const relativePath of allFiles) {
      if (relativePath === SHARD_MANIFEST_FILE) continue;
      // Primary shard (1) takes precedence for shared assets (client assets, index.js, etc.)
      const owner = claimedPaths.get(relativePath);
      if (owner === undefined || manifest.shard.index === 1) {
        claimedPaths.set(relativePath, manifest.shard.index);
        filesToCopy.push({
          source: join(resolvedDir, relativePath),
          relativePath,
        });
      }
    }
  }

  if (expectedTotal !== undefined && seenShards.size !== expectedTotal) {
    const missing: number[] = [];
    for (let i = 1; i <= expectedTotal; i += 1) {
      if (!seenShards.has(i)) missing.push(i);
    }
    throw new Error(
      `Missing shard(s) ${missing.join(", ")} out of ${expectedTotal}.`,
    );
  }

  // Deduplicate keeping final winner (shard 1 overrides if present)
  const finalMap = new Map<string, string>();
  for (const entry of filesToCopy) {
    finalMap.set(entry.relativePath, entry.source);
  }

  await rm(outputDirectory, { recursive: true, force: true });
  await mkdir(outputDirectory, { recursive: true });
  await runConcurrent(
    [...finalMap.entries()],
    24,
    async ([relativePath, source]) => {
      const target = join(outputDirectory, relativePath);
      await mkdir(dirname(target), { recursive: true });
      await rm(target, { force: true });
      try {
        await link(source, target);
      } catch {
        await copyFile(source, target, constants.COPYFILE_FICLONE);
      }
    },
  );

  return {
    mergedFileCount: finalMap.size,
    shardCount: seenShards.size,
  };
}

async function collectShardFiles(
  directory: string,
  prefix = "",
): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectShardFiles(full, rel)));
    } else if (entry.isFile()) {
      files.push(rel);
    }
  }
  return files;
}
