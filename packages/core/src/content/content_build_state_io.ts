import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { ResolvedRiebeckiteConfig } from "../types/resolved_riebeckite_config.js";
import {
  CONTENT_BUILD_STATE_DIRECTORY,
  CONTENT_BUILD_STATE_VERSION,
  type ContentBuildState,
  MAX_CONTENT_BUILD_STATE_BYTES,
} from "./content_build_state.js";
import {
  decodeBuildState,
  decodePlanState,
  encodeBuildState,
  preparePendingBinary,
} from "./content_build_state_binary.js";
import { isNotFoundError, isRecord } from "./content_build_state_guards.js";
import type { ContentBuildStateStatus } from "./content_build_state_types.js";
import {
  isContentBuildState,
  isContentBuildStateShape,
} from "./content_build_state_validate.js";

async function readState(statePath: string): Promise<unknown> {
  if (!statePath.endsWith(".bin"))
    return JSON.parse(await fs.readFile(statePath, "utf8"));
  const data = await fs.readFile(statePath);
  if (data.length > MAX_CONTENT_BUILD_STATE_BYTES) return;
  return decodeBuildState(data);
}

export async function loadContentBuildState(
  statePath: string,
  mode?: "plan",
): Promise<ContentBuildState | undefined> {
  try {
    const metadata = await fs.stat(statePath);
    if (metadata.size > MAX_CONTENT_BUILD_STATE_BYTES) return undefined;
    if (mode === "plan" && statePath.endsWith(".bin")) {
      const data = await fs.readFile(statePath);
      if (data.length <= MAX_CONTENT_BUILD_STATE_BYTES)
        return decodePlanState(data);
      return;
    }
    const parsed = await readState(statePath);
    return isContentBuildState(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export async function readContentBuildStateStatus(
  statePath: string,
): Promise<ContentBuildStateStatus> {
  let parsed: unknown;
  try {
    parsed = await readState(statePath);
  } catch (error) {
    if (isNotFoundError(error)) return { kind: "missing", path: statePath };
    if (error instanceof SyntaxError) {
      return { kind: "invalid", path: statePath, reason: "malformed-json" };
    }
    throw error;
  }

  if (!isRecord(parsed)) {
    return { kind: "invalid", path: statePath, reason: "invalid-shape" };
  }
  if (parsed.version !== CONTENT_BUILD_STATE_VERSION) {
    return { kind: "invalid", path: statePath, reason: "unsupported-version" };
  }
  if (!isContentBuildStateShape(parsed)) {
    return { kind: "invalid", path: statePath, reason: "invalid-shape" };
  }
  return {
    kind: "valid",
    path: statePath,
    version: parsed.version,
    entryCount: Object.keys(parsed.entries).length,
  };
}

export function serializeContentBuildState(
  state: ContentBuildState,
  maxBytes: number,
): string {
  const serialized = JSON.stringify(state);
  const history = state.provenanceHistory;
  if (!history?.length) return serialized;
  let bytes = Buffer.byteLength(serialized);
  if (bytes <= maxBytes) return serialized;

  for (const [index, record] of history.entries()) {
    bytes -= Buffer.byteLength(JSON.stringify(record));
    if (index + 1 < history.length) bytes -= 1;
    if (bytes <= maxBytes) {
      return JSON.stringify({
        ...state,
        provenanceHistory: history.slice(index + 1),
      });
    }
  }
  return serialized;
}

export async function saveContentBuildState(
  statePath: string,
  state: ContentBuildState,
): Promise<void> {
  await writeState(
    statePath,
    statePath.endsWith(".bin")
      ? encodeBuildState(state, MAX_CONTENT_BUILD_STATE_BYTES)
      : serializeContentBuildState(state, MAX_CONTENT_BUILD_STATE_BYTES),
  );
}

function prepareJsonBuildState(state: ContentBuildState) {
  const { provenanceHistory, provenance: _, ...base } = state;
  const history = provenanceHistory?.slice(0, -1) ?? [];
  const prefix = Buffer.from(
    JSON.stringify({ ...base, provenanceHistory: history }).slice(0, -2) +
      (history.length ? "," : ""),
  );
  return (latest: NonNullable<ContentBuildState["provenance"]>) => {
    const record = Buffer.from(JSON.stringify(latest));
    const separator = Buffer.from('],"provenance":');
    if (
      prefix.length + record.length * 2 + separator.length + 1 >
      MAX_CONTENT_BUILD_STATE_BYTES
    ) {
      return Buffer.from(
        serializeContentBuildState(
          {
            ...base,
            provenance: latest,
            provenanceHistory: [...history, latest],
          },
          MAX_CONTENT_BUILD_STATE_BYTES,
        ),
      );
    }
    return Buffer.concat([prefix, record, separator, record, Buffer.from("}")]);
  };
}

export async function savePendingBuildState(
  statePath: string,
  state: ContentBuildState,
  previous?: ContentBuildState,
) {
  const provenance = state.provenance;
  if (!provenance || state.provenanceHistory?.at(-1) !== provenance) {
    await saveContentBuildState(statePath, state);
    return;
  }
  const encode = statePath.endsWith(".bin")
    ? preparePendingBinary(state, MAX_CONTENT_BUILD_STATE_BYTES, previous)
    : prepareJsonBuildState(state);
  const data = encode(provenance);
  await writeState(statePath, data);
  const size = data.length;
  if (size > MAX_CONTENT_BUILD_STATE_BYTES) return;
  const checksum = crypto.hash("sha256", data);
  return async (latest: typeof provenance) => {
    if (latest.buildId !== provenance.buildId) return;
    if ((await fs.stat(statePath)).size !== size) return;
    if (crypto.hash("sha256", await fs.readFile(statePath)) !== checksum)
      return;
    await writeState(statePath, encode(latest));
  };
}

async function writeState(statePath: string, data: string | Buffer) {
  const directory = path.dirname(statePath);
  const temporaryPath = `${statePath}.${crypto.randomUUID()}.tmp`;
  await fs.mkdir(directory, { recursive: true });

  try {
    await fs.writeFile(temporaryPath, data, "utf8");
    await fs.rename(temporaryPath, statePath);
  } catch (error) {
    await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
    throw error;
  }
}

export function resolveContentBuildStatePath(
  config: ResolvedRiebeckiteConfig | undefined,
  contentDirectory: string | undefined,
): string {
  if (config?.buildDirectory) {
    const file =
      process.env.RIEBECKITE_BINARY_BUILD_STATE === "1"
        ? "content-state.bin"
        : "content-state.json";
    return path.join(config.buildDirectory, "build", file);
  }
  const directory =
    config?.content.directory ?? contentDirectory ?? process.cwd();
  return path.resolve(
    directory,
    CONTENT_BUILD_STATE_DIRECTORY,
    "content-state.json",
  );
}
