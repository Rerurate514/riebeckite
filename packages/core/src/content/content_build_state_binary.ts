import { MAX_PROVENANCE_HISTORY } from "../provenance/provenance.js";
import type { ContentBuildState } from "./content_build_state.js";
import { isRecord } from "./content_build_state_guards.js";

const magic = "RBS1";

export function encodeBuildState(
  state: ContentBuildState,
  limit: number,
): Buffer {
  const { provenance, provenanceHistory, ...base } = state;
  const shared = Boolean(
    provenance && provenanceHistory?.at(-1) === provenance,
  );
  const history =
    (shared ? provenanceHistory?.slice(0, -1) : provenanceHistory) ?? [];
  const header = Buffer.from(
    JSON.stringify({
      ...base,
      provenance,
      provenanceHistory: provenanceHistory ? [] : undefined,
    }),
  );
  const records = history.map((record) => Buffer.from(JSON.stringify(record)));
  let bytes =
    9 +
    header.length +
    records.reduce((sum, record) => sum + 4 + record.length, 0);
  while (bytes > limit && records.length)
    bytes -= 4 + (records.shift()?.length ?? 0);
  const output = Buffer.allocUnsafe(bytes);
  output.write(magic);
  output[4] = records.length * 2 + Number(shared);
  let offset = 5;
  for (const record of [header, ...records]) {
    offset = output.writeUInt32LE(record.length, offset);
    offset += record.copy(output, offset);
  }
  return output;
}

export function decodeBuildState(data: Buffer): unknown {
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
