import { createHash, hash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  copyFile,
  link,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { ResolvedConfig } from "vite";
import { runConcurrent } from "./concurrency.js";
import {
  isRegularFile,
  isSafeCacheEntry,
  isSafeLogicalOutputPath,
  isSafeOutputCacheDirectory,
} from "./output_cache_paths.js";

const STANDALONE_BUNDLE_CACHE_VERSION = 2;
const STANDALONE_CACHE_DIR = "ssg-bundle-cache";
const MAX_RETAINED_BUNDLES = 3;

type StandaloneBundleCacheManifest = {
  readonly version: number;
  readonly cacheKey: string;
  readonly files: Readonly<
    Record<string, { readonly size: number; readonly checksum: string }>
  >;
};

export function standaloneConfigFingerprint(
  config: Pick<ResolvedConfig, "define" | "oxc" | "plugins" | "resolve">,
): string {
  return hash(
    "sha256",
    safeStableStringify({
      define: config.define ?? null,
      oxc: config.oxc ?? null,
      plugins: config.plugins.map((plugin) => plugin.name),
      alias: config.resolve?.alias ?? null,
      conditions: config.resolve?.conditions ?? null,
      extensions: config.resolve?.extensions ?? null,
    }),
  );
}

export function computeStandaloneSsgCacheKey(input: {
  readonly root: string;
  readonly entry: string;
  readonly bundleFingerprint: string;
  readonly clientManifestFingerprint?: string;
  readonly configFingerprint?: string;
}): string {
  const hash = createHash("sha256");
  hash.update(`standalone-ssg-cache:v${STANDALONE_BUNDLE_CACHE_VERSION}\0`);
  hash.update(`node:${process.version}\0`);
  hash.update(`platform:${process.platform}:${process.arch}\0`);
  hash.update(`root:${resolve(input.root)}\0`);
  hash.update(`entry:${resolve(input.root, input.entry)}\0`);
  hash.update(`bundle:${input.bundleFingerprint}\0`);
  hash.update(`clientManifest:${input.clientManifestFingerprint ?? ""}\0`);
  if (input.configFingerprint)
    hash.update(`config:${input.configFingerprint}\0`);
  return hash.digest("hex");
}

export function standaloneBundleCacheRoot(root: string): string {
  return join(resolve(root), ".riebeckite", STANDALONE_CACHE_DIR);
}

export async function restoreStandaloneSsgBundleFromCache(input: {
  readonly root: string;
  readonly cacheKey: string;
  readonly targetDirectory: string;
}): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/u.test(input.cacheKey)) return false;
  const entryDir = join(standaloneBundleCacheRoot(input.root), input.cacheKey);
  const manifestPath = join(entryDir, "cache-manifest.json");
  if (
    !(await isSafeOutputCacheDirectory(dirname(entryDir))) ||
    !(await isSafeOutputCacheDirectory(entryDir)) ||
    !(await isRegularFile(manifestPath))
  )
    return false;
  let manifest: StandaloneBundleCacheManifest;
  try {
    const parsed: unknown = JSON.parse(await readFile(manifestPath, "utf8"));
    if (!isValidManifest(parsed, input.cacheKey)) return false;
    manifest = parsed;
  } catch {
    return false;
  }

  const fileEntries = Object.entries(manifest.files);
  if (fileEntries.length === 0 || !("ssg-server.mjs" in manifest.files)) {
    return false;
  }

  try {
    await mkdir(input.targetDirectory, { recursive: true });
    await runConcurrent(fileEntries, 16, async ([relativePath, expected]) => {
      const source = join(entryDir, relativePath);
      if (
        !(await isSafeCacheEntry(entryDir, relativePath)) ||
        (await lstat(source)).size !== expected.size ||
        hash("sha256", await readFile(source)) !== expected.checksum
      ) {
        throw new Error(`Standalone SSR cache entry mismatch: ${relativePath}`);
      }
      const target = join(input.targetDirectory, relativePath);
      await mkdir(dirname(target), { recursive: true });
      await linkOrClone(source, target);
    });
    return true;
  } catch {
    await rm(input.targetDirectory, { recursive: true, force: true }).catch(
      () => undefined,
    );
    await rm(entryDir, { recursive: true, force: true }).catch(() => undefined);
    return false;
  }
}

export async function saveStandaloneSsgBundleToCache(input: {
  readonly root: string;
  readonly cacheKey: string;
  readonly sourceDirectory: string;
}): Promise<void> {
  const cacheRoot = standaloneBundleCacheRoot(input.root);
  if (!/^[a-f0-9]{64}$/u.test(input.cacheKey)) return;
  const finalDir = join(cacheRoot, input.cacheKey);
  const tempDir = join(cacheRoot, `.tmp-${input.cacheKey}-${randomUUID()}`);
  try {
    await mkdir(cacheRoot, { recursive: true });
    if (!(await isSafeOutputCacheDirectory(cacheRoot))) return;
    await mkdir(tempDir, { recursive: true });
    const relativePaths = await collectRelativeFiles(input.sourceDirectory);
    const files: Record<string, { size: number; checksum: string }> = {};
    await runConcurrent(relativePaths, 16, async (relativePath) => {
      const source = join(input.sourceDirectory, relativePath);
      const target = join(tempDir, relativePath);
      const info = await stat(source);
      if (!info.isFile()) return;
      await mkdir(dirname(target), { recursive: true });
      await linkOrClone(source, target);
      files[relativePath] = {
        size: info.size,
        checksum: hash("sha256", await readFile(source)),
      };
    });
    const manifest: StandaloneBundleCacheManifest = {
      version: STANDALONE_BUNDLE_CACHE_VERSION,
      cacheKey: input.cacheKey,
      files,
    };
    await writeFile(
      join(tempDir, "cache-manifest.json"),
      `${JSON.stringify(manifest)}\n`,
      "utf8",
    );
    await rm(finalDir, { recursive: true, force: true });
    await rename(tempDir, finalDir);
    await pruneOldStandaloneBundles(cacheRoot, input.cacheKey);
  } catch {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function pruneOldStandaloneBundles(
  cacheRoot: string,
  keepKey: string,
): Promise<void> {
  const entries = await readdir(cacheRoot, { withFileTypes: true }).catch(
    () => [],
  );
  const dirs: { name: string; mtimeMs: number }[] = [];
  for (const entry of entries) {
    if (
      !entry.isDirectory() ||
      entry.name === keepKey ||
      !/^[a-f0-9]{64}$/u.test(entry.name)
    ) {
      continue;
    }
    const info = await stat(join(cacheRoot, entry.name)).catch(() => undefined);
    if (info) dirs.push({ name: entry.name, mtimeMs: info.mtimeMs });
  }
  dirs.sort((left, right) => right.mtimeMs - left.mtimeMs);
  for (const stale of dirs.slice(MAX_RETAINED_BUNDLES - 1)) {
    await rm(join(cacheRoot, stale.name), {
      recursive: true,
      force: true,
    }).catch(() => undefined);
  }
}

async function collectRelativeFiles(
  directory: string,
  prefix = "",
): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(
    () => [],
  );
  const files: string[] = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectRelativeFiles(full, rel)));
    } else if (entry.isFile()) {
      files.push(rel);
    }
  }
  return files.sort();
}

async function linkOrClone(source: string, target: string): Promise<void> {
  await rm(target, { force: true });
  try {
    await link(source, target);
  } catch {
    await copyFile(source, target, constants.COPYFILE_FICLONE);
  }
}

function isValidManifest(
  value: unknown,
  expectedKey: string,
): value is StandaloneBundleCacheManifest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Partial<StandaloneBundleCacheManifest>;
  if (
    candidate.version !== STANDALONE_BUNDLE_CACHE_VERSION ||
    candidate.cacheKey !== expectedKey ||
    typeof candidate.files !== "object" ||
    candidate.files === null ||
    Array.isArray(candidate.files)
  ) {
    return false;
  }
  return Object.entries(candidate.files).every(
    ([rel, entry]) =>
      isSafeLogicalOutputPath(rel) &&
      typeof entry === "object" &&
      entry !== null &&
      typeof entry.size === "number" &&
      Number.isSafeInteger(entry.size) &&
      typeof entry.checksum === "string" &&
      /^[a-f0-9]{64}$/u.test(entry.checksum) &&
      entry.size >= 0,
  );
}

function safeStableStringify(value: unknown, depth = 0): string {
  if (depth > 8) return '"[Depth]"';
  if (value === null || value === undefined) return "null";
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return JSON.stringify(value);
  }
  if (value instanceof RegExp) return JSON.stringify(value.toString());
  if (typeof value === "function") return '"[Function]"';
  if (Array.isArray(value)) {
    return `[${value.map((item) => safeStableStringify(item, depth + 1)).join(",")}]`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(
        ([k, v]) => `${JSON.stringify(k)}:${safeStableStringify(v, depth + 1)}`,
      );
    return `{${entries.join(",")}}`;
  }
  return "null";
}
