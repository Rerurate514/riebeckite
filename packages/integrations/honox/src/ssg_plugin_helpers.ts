import { createHash, randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { runConcurrent } from "./ssg/concurrency.js";
import type { OutputCacheState } from "./ssg/output_cache.js";
import type { GeneratedOutputAsset, SsgModule } from "./ssg/types.js";

export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory();
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: unknown }).code === "ENOENT"
    ) {
      return false;
    }
    throw error;
  }
}

export function findBuildOutputSiteCollisions(
  buildOutputPaths: Iterable<string>,
  siteOwnedOutputPaths: ReadonlySet<string>,
): readonly string[] {
  const collisions = new Set<string>();
  for (const path of buildOutputPaths) {
    if (siteOwnedOutputPaths.has(path)) collisions.add(path);
  }
  return [...collisions].sort();
}

export function assertRequiredOutputsWereGenerated(comparison: {
  readonly missingInDist: readonly string[];
}): void {
  if (comparison.missingInDist.length === 0) return;
  throw new Error(
    `SSG did not generate required output: ${comparison.missingInDist.join(", ")}`,
  );
}

export function outputCacheEntryFor(
  previous: OutputCacheState | undefined,
  path: string,
  checksum: string,
): OutputCacheState["outputs"][string] {
  const cached = previous?.outputs[path];
  return cached?.checksum === checksum
    ? cached
    : { cachePath: "", checksum: "" };
}

export async function emitGeneratedOutputs(
  module: SsgModule,
  emit: (asset: GeneratedOutputAsset) => Promise<void>,
  affectedPaths?: ReadonlySet<string>,
  shadowedPaths?: ReadonlySet<string>,
  onShadowed?: (path: string) => void,
): Promise<number> {
  const content = module.content;
  if (!content) return 0;
  if (affectedPaths?.size === 0) return 0;

  const { isDeferredGeneratedOutput } = await import("@riebeckite/core");

  const manifest = await content.getManifest();
  let count = 0;
  for (const output of manifest.generatedOutputs ?? []) {
    if (affectedPaths && !affectedPaths.has(output.path)) continue;
    if (shadowedPaths?.has(output.path)) {
      onShadowed?.(output.path);
      continue;
    }
    const source = isDeferredGeneratedOutput(output)
      ? await output.generate()
      : output.content;
    await emit({
      type: "asset",
      fileName: output.path,
      source,
    });
    count += 1;
  }
  return count;
}
export function removeVirtualEntryChunk(
  bundle: Record<
    string,
    { type: string; fileName: string; moduleIds?: string[] }
  >,
  virtualEntryId: string,
): void {
  for (const chunk of Object.values(bundle)) {
    if (chunk.type === "chunk" && chunk.moduleIds?.includes(virtualEntryId)) {
      delete bundle[chunk.fileName];
    }
  }
}

export async function writePublicationMarker(input: {
  readonly root: string;
  readonly outputDirectory: string;
  readonly publicationFingerprint?: string;
  readonly artifactFingerprint?: string;
  readonly completedAt?: Date;
  readonly warn: (message: string) => void;
}): Promise<string | undefined> {
  const {
    BUILD_OUTPUT_MARKER_FILE,
    createBuildOutputMarker,
    serializeBuildOutputMarker,
  } = await import("@riebeckite/core");
  const path = join(input.root, ".riebeckite", BUILD_OUTPUT_MARKER_FILE);
  const completedAt = input.completedAt ?? new Date();
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(
      path,
      serializeBuildOutputMarker(
        createBuildOutputMarker({
          outputDirectory: input.outputDirectory,
          ...(input.publicationFingerprint === undefined
            ? {}
            : { publicationFingerprint: input.publicationFingerprint }),
          ...(input.artifactFingerprint === undefined
            ? {}
            : { artifactFingerprint: input.artifactFingerprint }),
          completedAt,
        }),
      ),
      "utf8",
    );
    return completedAt.toISOString();
  } catch (error) {
    input.warn(
      `Could not write the publication marker; publish will rebuild before deploying. ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return undefined;
  }
}

export async function writePublicationSnapshotFile(input: {
  readonly root: string;
  readonly contentRoot: string;
  readonly configFile: string;
  readonly markerCompletedAt?: string;
  readonly publicationFingerprint?: string;
  readonly snapshot?: {
    readonly entries: readonly unknown[];
    readonly redirects: readonly unknown[];
    readonly outputs: readonly unknown[];
  };
}): Promise<void> {
  if (
    !input.markerCompletedAt ||
    !input.publicationFingerprint ||
    !input.snapshot
  ) {
    return;
  }
  const buildDir = join(input.root, ".riebeckite", "build");
  const contentStatePath = join(buildDir, "content-state.json");
  const [contentStateBytes, contentTreeFingerprint] = await Promise.all([
    readFile(contentStatePath).catch(() => undefined),
    computeContentTreeFingerprint(input.contentRoot, input.configFile),
  ]);
  if (!contentStateBytes || !contentTreeFingerprint) return;
  const contentStateChecksum = createHash("sha256")
    .update(contentStateBytes)
    .digest("hex");

  const targetPath = join(buildDir, "publication-snapshot.json");
  const tempPath = `${targetPath}.${randomUUID()}.tmp`;
  const payload = {
    version: 1,
    contentStateChecksum,
    contentTreeFingerprint,
    markerCompletedAt: input.markerCompletedAt,
    publicationFingerprint: input.publicationFingerprint,
    entries: input.snapshot.entries,
    redirects: input.snapshot.redirects,
    outputs: input.snapshot.outputs,
  };
  try {
    await mkdir(buildDir, { recursive: true });
    await writeFile(tempPath, `${JSON.stringify(payload)}\n`, "utf8");
    await rename(tempPath, targetPath);
  } catch {
    await rm(tempPath, { force: true }).catch(() => undefined);
  }
}

export async function computeContentTreeFingerprint(
  contentRoot: string,
  configFile: string,
): Promise<string | undefined> {
  const files: { path: string; fingerprint: string }[] = [];
  const walk = async (directory: string, prefix: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (
        entry.name === ".riebeckite" ||
        entry.name === ".git" ||
        entry.name === "node_modules"
      ) {
        continue;
      }
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(full, rel);
      } else if (entry.isFile()) {
        files.push({ path: rel, fingerprint: "" });
      }
    }
  };
  try {
    if (!(await isDirectory(contentRoot))) return undefined;
    const hash = createHash("sha256");
    hash
      .update(configFile)
      .update("\0")
      .update(await readFile(configFile));
    hash.update("\0").update(contentRoot).update("\0");
    await walk(contentRoot, "");
    await runConcurrent(files, 16, async (file) => {
      const info = await lstat(join(contentRoot, file.path), { bigint: true });
      if (!info.isFile()) throw new Error("Content changed during inspection.");
      file.fingerprint = `${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
    });
    files.sort((a, b) => a.path.localeCompare(b.path));
    for (const file of files) {
      hash.update(`${file.path}\0${file.fingerprint}\0`);
    }
    return hash.digest("hex");
  } catch {
    return undefined;
  }
}
