import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type {
  PublicationEntry,
  PublicationOutput,
  PublicationRedirect,
} from "@riebeckite/core";
import {
  resolveContentBuildStatePath,
  resolveManagedStateRoot,
} from "@riebeckite/core";
import type { RiebeckiteProject } from "../application_root.js";

export const PUBLICATION_SNAPSHOT_CACHE_FILE = "publication-snapshot.json";
const PUBLICATION_SNAPSHOT_CACHE_VERSION = 1;

export type CachedPublicationManifestData = {
  readonly version: 1;
  readonly contentStateChecksum: string;
  readonly contentTreeFingerprint: string;
  readonly markerCompletedAt?: string;
  readonly publicationFingerprint: string;
  readonly entries: readonly PublicationEntry[];
  readonly redirects: readonly PublicationRedirect[];
  readonly outputs: readonly PublicationOutput[];
};

export function resolvePublicationSnapshotCachePath(
  project: RiebeckiteProject,
): string | undefined {
  const stateRoot = resolveManagedStateRoot(project.config);
  return stateRoot
    ? path.join(stateRoot, "build", PUBLICATION_SNAPSHOT_CACHE_FILE)
    : undefined;
}

export async function computeContentTreeFingerprint(
  contentRoot: string,
  configPath?: string,
): Promise<string | undefined> {
  const hash = crypto.createHash("sha256");
  if (configPath) {
    const info = await fs.lstat(configPath).catch(() => undefined);
    if (info?.isFile()) {
      hash.update(`config:${info.size}:${info.mtimeMs}\0`);
    }
  }
  const files: { rel: string; size: number; mtimeMs: number }[] = [];
  const walk = async (directory: string, prefix: string): Promise<void> => {
    const entries = await fs
      .readdir(directory, { withFileTypes: true })
      .catch(() => undefined);
    if (!entries) return;
    for (const entry of entries) {
      if (
        entry.name === ".riebeckite" ||
        entry.name === ".git" ||
        entry.name === "node_modules"
      ) {
        continue;
      }
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(full, rel);
      } else if (entry.isFile()) {
        const info = await fs.lstat(full).catch(() => undefined);
        if (info?.isFile()) {
          files.push({ rel, size: info.size, mtimeMs: info.mtimeMs });
        }
      }
    }
  };
  const rootInfo = await fs.lstat(contentRoot).catch(() => undefined);
  if (!rootInfo?.isDirectory()) return undefined;
  await walk(contentRoot, "");
  files.sort((left, right) => left.rel.localeCompare(right.rel));
  for (const file of files) {
    hash.update(`${file.rel}\0${file.size}\0${file.mtimeMs}\0`);
  }
  return hash.digest("hex");
}

export async function readPublicationSnapshotCache(
  project: RiebeckiteProject,
  expected: {
    readonly markerCompletedAt?: string;
    readonly markerPublicationFingerprint?: string;
  },
): Promise<CachedPublicationManifestData | undefined> {
  if (project.config.content.source) return undefined;
  if (!expected.markerCompletedAt || !expected.markerPublicationFingerprint) {
    return undefined;
  }
  const snapshotPath = resolvePublicationSnapshotCachePath(project);
  if (!snapshotPath) return undefined;

  let parsed: unknown;
  try {
    parsed = JSON.parse(await fs.readFile(snapshotPath, "utf8"));
  } catch {
    return undefined;
  }
  if (!isCachedPublicationManifestData(parsed)) return undefined;
  if (parsed.publicationFingerprint !== expected.markerPublicationFingerprint) {
    return undefined;
  }
  if (
    parsed.markerCompletedAt !== undefined &&
    parsed.markerCompletedAt !== expected.markerCompletedAt
  ) {
    return undefined;
  }

  const [currentStateChecksum, currentTreeFingerprint] = await Promise.all([
    sha256File(
      resolveContentBuildStatePath(project.config, project.contentRoot),
    ),
    computeContentTreeFingerprint(project.contentRoot, project.configPath),
  ]);
  if (
    !currentStateChecksum ||
    currentStateChecksum !== parsed.contentStateChecksum ||
    !currentTreeFingerprint ||
    currentTreeFingerprint !== parsed.contentTreeFingerprint
  ) {
    return undefined;
  }

  return parsed;
}

export async function writePublicationSnapshotCache(
  project: RiebeckiteProject,
  input: {
    readonly markerCompletedAt?: string;
    readonly publicationFingerprint: string;
    readonly entries: readonly PublicationEntry[];
    readonly redirects: readonly PublicationRedirect[];
    readonly outputs: readonly PublicationOutput[];
  },
): Promise<void> {
  if (project.config.content.source) return;
  const snapshotPath = resolvePublicationSnapshotCachePath(project);
  if (!snapshotPath) return;
  const [contentStateChecksum, contentTreeFingerprint] = await Promise.all([
    sha256File(
      resolveContentBuildStatePath(project.config, project.contentRoot),
    ),
    computeContentTreeFingerprint(project.contentRoot, project.configPath),
  ]);
  if (!contentStateChecksum || !contentTreeFingerprint) return;

  const payload: CachedPublicationManifestData = {
    version: PUBLICATION_SNAPSHOT_CACHE_VERSION,
    contentStateChecksum,
    contentTreeFingerprint,
    ...(input.markerCompletedAt === undefined
      ? {}
      : { markerCompletedAt: input.markerCompletedAt }),
    publicationFingerprint: input.publicationFingerprint,
    entries: input.entries,
    redirects: input.redirects,
    outputs: input.outputs,
  };
  const tempPath = `${snapshotPath}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.mkdir(path.dirname(snapshotPath), { recursive: true });
    await fs.writeFile(tempPath, `${JSON.stringify(payload)}\n`, "utf8");
    await fs.rename(tempPath, snapshotPath);
  } catch {
    await fs.rm(tempPath, { force: true }).catch(() => undefined);
  }
}

async function sha256File(filePath: string): Promise<string | undefined> {
  try {
    const content = await fs.readFile(filePath);
    return crypto.createHash("sha256").update(content).digest("hex");
  } catch {
    return undefined;
  }
}

function isCachedPublicationManifestData(
  value: unknown,
): value is CachedPublicationManifestData {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Partial<CachedPublicationManifestData>;
  return (
    candidate.version === PUBLICATION_SNAPSHOT_CACHE_VERSION &&
    typeof candidate.contentStateChecksum === "string" &&
    typeof candidate.contentTreeFingerprint === "string" &&
    typeof candidate.publicationFingerprint === "string" &&
    Array.isArray(candidate.entries) &&
    Array.isArray(candidate.redirects) &&
    Array.isArray(candidate.outputs)
  );
}
