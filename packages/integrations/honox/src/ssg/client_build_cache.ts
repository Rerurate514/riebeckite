import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  copyFile,
  link,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { runConcurrent } from "./concurrency.js";
import { resolveWithinDirectory } from "./file_system.js";
import {
  isRegularFile,
  isSafeCacheEntry,
  isSafeOutputCacheDirectory,
} from "./output_cache_paths.js";
import { isOutputInventory } from "./output_cache_validate.js";

const CLIENT_BUILD_CACHE_VERSION = 1;
const CLIENT_BUILD_CACHE_DIR = "client-build-cache";

type ClientBuildCacheMetadata = {
  readonly version: number;
  readonly bundleFingerprint: string;
  readonly configFile: string;
  readonly files: Readonly<Record<string, string>>;
};

export function clientBuildCacheDirectory(root: string): string {
  return join(resolve(root), ".riebeckite", CLIENT_BUILD_CACHE_DIR);
}

export async function saveClientBuildCache(input: {
  readonly root: string;
  readonly sourceDirectory: string;
  readonly buildPaths?: ReadonlySet<string>;
  readonly bundleFingerprint: string;
  readonly configFile: string;
}): Promise<void> {
  const manifestRel = ".vite/manifest.json";
  let manifestSource: string;
  try {
    manifestSource = await readFile(
      join(input.sourceDirectory, manifestRel),
      "utf8",
    );
  } catch {
    return;
  }

  const paths = [
    ...new Set([
      manifestRel,
      ...extractManifestAssetPaths(manifestSource),
      ...(input.buildPaths ?? []),
    ]),
  ];
  const cacheDir = clientBuildCacheDirectory(input.root);
  const tempDir = join(
    resolve(input.root),
    ".riebeckite",
    `.client-build-cache-${randomUUID()}.tmp`,
  );

  try {
    await mkdir(tempDir, { recursive: true });
    const files: Record<string, string> = {};
    await runConcurrent(paths, 16, async (relativePath) => {
      const source = resolveWithinDirectory(
        input.sourceDirectory,
        relativePath,
        "Client build cache source path",
      );
      const target = resolveWithinDirectory(
        tempDir,
        relativePath,
        "Client build cache target path",
      );
      const content = await readFile(source);
      files[relativePath] = createHash("sha256").update(content).digest("hex");
      await mkdir(dirname(target), { recursive: true });
      await linkOrClone(source, target);
    });
    const metadata: ClientBuildCacheMetadata = {
      version: CLIENT_BUILD_CACHE_VERSION,
      bundleFingerprint: input.bundleFingerprint,
      configFile: input.configFile,
      files,
    };
    await writeFile(
      join(tempDir, "cache-metadata.json"),
      `${JSON.stringify(metadata)}\n`,
      "utf8",
    );
    await rm(cacheDir, { recursive: true, force: true });
    await rename(tempDir, cacheDir);
  } catch {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function canReuseCachedClientBuild(input: {
  readonly root: string;
  readonly computeFingerprint: (configFile: string) => Promise<string>;
}): Promise<boolean> {
  const cacheDir = clientBuildCacheDirectory(input.root);
  const metadata = await readClientBuildCacheMetadata(cacheDir);
  if (!metadata) return false;
  if (
    metadata.bundleFingerprint !==
    (await input.computeFingerprint(metadata.configFile))
  ) {
    return false;
  }
  const entries = Object.entries(metadata.files);
  if (entries.length === 0 || !(".vite/manifest.json" in metadata.files)) {
    return false;
  }
  let valid = true;
  await runConcurrent(entries, 16, async ([relativePath, expectedHash]) => {
    if (!valid) return;
    try {
      const file = resolveWithinDirectory(
        cacheDir,
        relativePath,
        "Client build cache path",
      );
      if (!(await isSafeCacheEntry(cacheDir, relativePath))) {
        valid = false;
        return;
      }
      const content = await readFile(file);
      const actualHash = createHash("sha256").update(content).digest("hex");
      if (actualHash !== expectedHash) valid = false;
    } catch {
      valid = false;
    }
  });
  if (!valid) return false;
  try {
    const source = await readFile(
      join(cacheDir, ".vite/manifest.json"),
      "utf8",
    );
    return extractManifestAssetPaths(source).every((path) =>
      Object.hasOwn(metadata.files, path),
    );
  } catch {
    return false;
  }
}

export async function restoreClientBuildCacheTo(input: {
  readonly root: string;
  readonly targetDirectory: string;
}): Promise<boolean> {
  const cacheDir = clientBuildCacheDirectory(input.root);
  const metadata = await readClientBuildCacheMetadata(cacheDir);
  if (!metadata) return false;

  try {
    await mkdir(input.targetDirectory, { recursive: true });
    await runConcurrent(
      Object.keys(metadata.files),
      16,
      async (relativePath) => {
        const source = resolveWithinDirectory(
          cacheDir,
          relativePath,
          "Client build cache path",
        );
        const target = resolveWithinDirectory(
          input.targetDirectory,
          relativePath,
          "Client build output path",
        );
        await mkdir(dirname(target), { recursive: true });
        await linkOrClone(source, target);
      },
    );
    return true;
  } catch {
    return false;
  }
}

async function readClientBuildCacheMetadata(
  cacheDir: string,
): Promise<ClientBuildCacheMetadata | undefined> {
  try {
    if (
      !(await isSafeOutputCacheDirectory(cacheDir)) ||
      !(await isRegularFile(join(cacheDir, "cache-metadata.json")))
    )
      return;
    const parsed: unknown = JSON.parse(
      await readFile(join(cacheDir, "cache-metadata.json"), "utf8"),
    );
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return undefined;
    }
    const candidate = parsed as Partial<ClientBuildCacheMetadata>;
    if (
      candidate.version !== CLIENT_BUILD_CACHE_VERSION ||
      typeof candidate.bundleFingerprint !== "string" ||
      typeof candidate.configFile !== "string" ||
      !isOutputInventory(candidate.files)
    ) {
      return undefined;
    }
    return candidate as ClientBuildCacheMetadata;
  } catch {
    return undefined;
  }
}

function extractManifestAssetPaths(manifestSource: string): string[] {
  const manifest: unknown = JSON.parse(manifestSource);
  if (
    typeof manifest !== "object" ||
    manifest === null ||
    Array.isArray(manifest)
  ) {
    return [];
  }
  const paths = new Set<string>();
  for (const entry of Object.values(manifest)) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    if (typeof record.file === "string") paths.add(record.file);
    if (Array.isArray(record.css)) {
      for (const item of record.css) {
        if (typeof item === "string") paths.add(item);
      }
    }
    if (Array.isArray(record.assets)) {
      for (const item of record.assets) {
        if (typeof item === "string") paths.add(item);
      }
    }
  }
  return [...paths].sort();
}

async function linkOrClone(source: string, target: string): Promise<void> {
  await rm(target, { force: true });
  try {
    await link(source, target);
  } catch {
    await copyFile(source, target, constants.COPYFILE_FICLONE);
  }
}
