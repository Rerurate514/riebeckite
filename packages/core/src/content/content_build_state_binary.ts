import { hash } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import {
  type BuildProvenance,
  MAX_PROVENANCE_HISTORY,
} from "../provenance/provenance.js";
import {
  type ContentBuildState,
  MAX_CONTENT_BUILD_STATE_BYTES,
} from "./content_build_state.js";
import { isRecord } from "./content_build_state_guards.js";
import {
  isBuildProvenance,
  isContentBuildState,
} from "./content_build_state_validate.js";

const magic = "RBS1";
const historyHeader = 72;

const frames = new WeakMap<ContentBuildState, readonly Buffer[]>();

export function hasHistoryFrames(state: ContentBuildState | undefined) {
  return state !== undefined && frames.has(state);
}

function historyFrame(record: BuildProvenance) {
  const json = Buffer.from(JSON.stringify(record));
  const compressed = deflateRawSync(json, { level: 1 });
  const frame = Buffer.alloc(historyHeader + compressed.length);
  frame.writeUInt32LE(compressed.length);
  Buffer.from(record.buildId, "hex").copy(frame, 36);
  frame.writeUInt32LE(json.length, 68);
  compressed.copy(frame, historyHeader);
  hash("sha256", frame.subarray(36), "buffer").copy(frame, 4);
  return frame;
}

export function preparePendingBinary(
  state: ContentBuildState,
  limit: number,
  previous?: ContentBuildState,
) {
  const { provenance, provenanceHistory, ...base } = state;
  const active = Buffer.from(JSON.stringify(base));
  const prior =
    (previous && frames.get(previous)) ??
    (provenanceHistory ?? []).slice(0, -1).map(historyFrame);
  const records = prior
    .filter((frame) => frame.toString("hex", 36, 68) !== provenance?.buildId)
    .slice(1 - MAX_PROVENANCE_HISTORY);
  return (latest: BuildProvenance) => {
    const last = historyFrame(latest);
    const header = Buffer.alloc(9);
    header.write("RBS2");
    header.writeUInt32LE(active.length, 5);
    let size = header.length + active.length + last.length;
    let expanded = header.length + active.length + last.readUInt32LE(68);
    let start = records.length;
    while (start && size + records[start - 1].length <= limit) {
      expanded += records[start - 1].readUInt32LE(68);
      if (expanded > MAX_CONTENT_BUILD_STATE_BYTES) break;
      size += records[--start].length;
    }
    header[4] = records.length - start + 1;
    return Buffer.concat([header, active, ...records.slice(start), last], size);
  };
}

function readFramedState(
  data: Buffer,
  planning: true,
): ContentBuildState | undefined;
function readFramedState(data: Buffer, planning: false): unknown;
function readFramedState(data: Buffer, planning: boolean): unknown {
  const count = data[4];
  if (!count || count > MAX_PROVENANCE_HISTORY || data.length < 9) return;
  let offset = 9 + data.readUInt32LE(5);
  let expanded = offset;
  const active: unknown = JSON.parse(data.toString("utf8", 9, offset));
  if (
    !isRecord(active) ||
    "provenance" in active ||
    "provenanceHistory" in active
  )
    return;
  const records: Buffer[] = [];
  for (let index = 0; index < count; index++) {
    if (offset + historyHeader > data.length)
      throw new SyntaxError("Missing history frame");
    const end = offset + historyHeader + data.readUInt32LE(offset);
    if (end > data.length) throw new SyntaxError("Truncated history frame");
    const frame = data.subarray(offset, end);
    const length = frame.readUInt32LE(68);
    expanded += length;
    if (!length || expanded > MAX_CONTENT_BUILD_STATE_BYTES) return;
    if (
      !hash("sha256", frame.subarray(36), "buffer").equals(
        frame.subarray(4, 36),
      )
    )
      return;
    records.push(frame);
    offset = end;
  }
  if (offset !== data.length) return;
  let history: BuildProvenance[] | undefined;
  function readHistory() {
    history ??= records.map((frame) => {
      const length = frame.readUInt32LE(68);
      const json = inflateRawSync(frame.subarray(historyHeader), {
        maxOutputLength: length,
      });
      if (json.length !== length)
        throw new SyntaxError("Invalid history length");
      const record = JSON.parse(json.toString("utf8"));
      if (
        !isBuildProvenance(record) ||
        record.buildId !== frame.toString("hex", 36, 68)
      )
        throw new SyntaxError("Invalid history frame");
      return record;
    });
    return history;
  }
  if (!planning) {
    const provenanceHistory = readHistory();
    return {
      ...active,
      provenanceHistory,
      provenance: provenanceHistory.at(-1),
    };
  }
  if (!isContentBuildState(active)) return;
  Object.defineProperties(active, {
    provenance: { enumerable: true, get: () => readHistory().at(-1) },
    provenanceHistory: { enumerable: true, get: readHistory },
  });
  frames.set(active, records);
  return active;
}

export function decodePlanState(data: Buffer) {
  if (data.toString("latin1", 0, 4) === "RBS2")
    return readFramedState(data, true);
  const state = decodeBuildState(data);
  return isContentBuildState(state) ? state : undefined;
}

export function encodeBuildState(
  state: ContentBuildState,
  limit: number,
): Buffer {
  return prepareBuildState(state, limit)(state.provenance);
}

export function prepareBuildState(state: ContentBuildState, limit: number) {
  const { provenance, provenanceHistory, ...base } = state;
  const shared = Boolean(
    provenance && provenanceHistory?.at(-1) === provenance,
  );
  const history =
    (shared ? provenanceHistory?.slice(0, -1) : provenanceHistory) ?? [];
  const prefix = Buffer.from(
    JSON.stringify({
      ...base,
      provenanceHistory: provenanceHistory ? [] : undefined,
    }).slice(0, -1),
  );
  const records = history.map((record) => Buffer.from(JSON.stringify(record)));
  return (latest: ContentBuildState["provenance"]) => {
    const suffix = Buffer.from(
      latest ? `,"provenance":${JSON.stringify(latest)}}` : "}",
    );
    return encodeRecords(prefix, suffix, records, shared, limit);
  };
}

function encodeRecords(
  prefix: Buffer,
  suffix: Buffer,
  history: readonly Buffer[],
  shared: boolean,
  limit: number,
) {
  const records = history.slice();
  let bytes =
    9 +
    prefix.length +
    suffix.length +
    records.reduce((sum, record) => sum + 4 + record.length, 0);
  while (bytes > limit && records.length)
    bytes -= 4 + (records.shift()?.length ?? 0);
  const output = Buffer.allocUnsafe(bytes);
  output.write(magic);
  output[4] = records.length * 2 + Number(shared);
  let offset = output.writeUInt32LE(prefix.length + suffix.length, 5);
  offset += prefix.copy(output, offset);
  offset += suffix.copy(output, offset);
  for (const record of records) {
    offset = output.writeUInt32LE(record.length, offset);
    offset += record.copy(output, offset);
  }
  return output;
}

export function decodeBuildState(data: Buffer): unknown {
  if (data.toString("latin1", 0, 4) === "RBS2")
    return readFramedState(data, false);
  if (data.toString("latin1", 0, 4) !== magic || data[4] === undefined) return;
  const count = data[4] >> 1;
  const shared = data[4] & 1;
  if (count + shared > MAX_PROVENANCE_HISTORY) return;
  let offset = 5;
  const next = () => {
    if (offset + 4 > data.length) throw new SyntaxError("Missing build record");
    const length = data.readUInt32LE(offset);
    offset += 4;
    if (offset + length > data.length)
      throw new SyntaxError("Truncated build record");
    const value: unknown = JSON.parse(
      data.toString("utf8", offset, offset + length),
    );
    offset += length;
    return value;
  };
  const state = next();
  if (!isRecord(state)) return;
  if (state.provenanceHistory === undefined)
    return offset === data.length && data[4] === 0 ? state : undefined;
  const history = state.provenanceHistory;
  if (!Array.isArray(history) || history.length) return;
  while (history.length < count) history.push(next());
  if (offset !== data.length || (shared && !state.provenance)) return;
  if (shared) history.push(state.provenance);
  return state;
}
