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
import { computeContentTreeFingerprint } from "@riebeckite/honox";
import type { RiebeckiteProject } from "../application_root.js";

export const PUBLICATION_SNAPSHOT_CACHE_FILE = "publication-snapshot.json";
const PUBLICATION_SNAPSHOT_CACHE_VERSION = 1;

export type CachedPublicationManifestData = {
  readonly version: 1;
  readonly contentStateChecksum: string;
  readonly contentTreeFingerprint: string;
  readonly markerCompletedAt: string;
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
  if (parsed.markerCompletedAt !== expected.markerCompletedAt) {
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
    typeof candidate.markerCompletedAt === "string" &&
    typeof candidate.contentStateChecksum === "string" &&
    typeof candidate.contentTreeFingerprint === "string" &&
    typeof candidate.publicationFingerprint === "string" &&
    Array.isArray(candidate.entries) &&
    Array.isArray(candidate.redirects) &&
    Array.isArray(candidate.outputs)
  );
}
