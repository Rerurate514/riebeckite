import crypto from "node:crypto";
import { mapConcurrent } from "../utils/concurrency.js";
import type { FingerprintedContentEntry } from "./content_build_state.js";
import type {
  ContentSourceContent,
  ContentSourceEntry,
} from "./content_source.js";
import { nativeEngine } from "./native_engine.js";

export async function fingerprintContentEntries(
  entries: readonly ContentSourceEntry[],
  read: (entry: ContentSourceEntry) => Promise<ContentSourceContent>,
  includeMetadata = true,
  previousEntries?: Readonly<
    Record<
      string,
      { readonly fingerprint: string; readonly metadataFingerprint?: string }
    >
  >,
  isContentPath: (path: string) => boolean = (path) =>
    path.toLowerCase().endsWith(".md"),
): Promise<readonly FingerprintedContentEntry[]> {
  const sortedEntries = [...entries].sort((left, right) =>
    left.path.localeCompare(right.path),
  );
  const engine = nativeEngine();
  const result: FingerprintedContentEntry[] = [];
  for (let start = 0; start < sortedEntries.length; start += 64) {
    const batch = sortedEntries.slice(start, start + 64);
    const sources: Buffer[] = [];
    const fingerprints = await mapConcurrent(batch, 64, async (entry) => {
      const known = knownFingerprint(
        entry,
        includeMetadata,
        previousEntries?.[entry.path],
        isContentPath,
      );
      if (known !== undefined) return known;
      const content = await read(entry);
      if (!engine)
        return withMetadata(
          entry,
          `sha256:${crypto.hash("sha256", content)}`,
          includeMetadata,
        );
      const bytes =
        typeof content === "string"
          ? Buffer.from(content)
          : Buffer.from(content.buffer, content.byteOffset, content.byteLength);
      return sources.push(bytes) - 1;
    });
    const digests = sources.length ? engine?.fingerprints(sources) : undefined;
    for (const [i, entry] of batch.entries()) {
      const value = fingerprints[i];
      if (typeof value === "string") result.push({ entry, fingerprint: value });
      else {
        if (value === undefined || digests?.length !== sources.length * 32)
          throw new Error("Incomplete native content fingerprints");
        const digest = digests.toString("hex", value * 32, (value + 1) * 32);
        result.push({
          entry,
          fingerprint: withMetadata(entry, `blake3:${digest}`, includeMetadata),
        });
      }
    }
  }
  return result;
}

function knownFingerprint(
  entry: ContentSourceEntry,
  includeMetadata: boolean,
  previousEntry:
    | {
        readonly fingerprint: string;
        readonly metadataFingerprint?: string;
      }
    | undefined,
  isContentPath: (path: string) => boolean,
) {
  const metadataFingerprint = fingerprintContentMetadata(entry);
  const contentIdentity = entry.metadata?.hash
    ? `hash:${entry.metadata.hash}`
    : entry.metadata?.etag
      ? `etag:${entry.metadata.etag}`
      : undefined;
  const previousMetadataMatches = includeMetadata
    ? previousEntry?.fingerprint.endsWith(`:${metadataFingerprint}`)
    : previousEntry?.metadataFingerprint === metadataFingerprint;
  if (
    contentIdentity === undefined &&
    entry.metadata !== undefined &&
    previousEntry !== undefined &&
    previousMetadataMatches &&
    process.env.RIEBECKITE_IGNORE_FS_TIMESTAMPS !== "1" &&
    !isContentPath(entry.path)
  ) {
    return previousEntry.fingerprint;
  }
  if (contentIdentity)
    return withMetadata(entry, contentIdentity, includeMetadata);
}

function withMetadata(
  entry: ContentSourceEntry,
  contentFingerprint: string,
  includeMetadata: boolean,
) {
  return includeMetadata
    ? `${contentFingerprint}:${fingerprintContentMetadata(entry)}`
    : contentFingerprint;
}

export function fingerprintContentMetadata(entry: ContentSourceEntry): string {
  const metadata = entry.metadata;
  if (!metadata) return "metadata:none";
  if (process.env.RIEBECKITE_IGNORE_FS_TIMESTAMPS === "1") {
    return JSON.stringify({
      size: finiteMetadataValue(metadata.size),
    });
  }
  return JSON.stringify({
    createdAt: finiteMetadataValue(metadata.createdAt),
    modifiedAt: finiteMetadataValue(metadata.modifiedAt),
    size: finiteMetadataValue(metadata.size),
  });
}

function finiteMetadataValue(value: number | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
