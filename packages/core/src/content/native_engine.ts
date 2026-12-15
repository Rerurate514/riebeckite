import { fileURLToPath } from "node:url";

export type NativeCache = {
  get(key: string): string | null;
  put(key: string, value: string): void;
  prune(keys: string[]): number;
};

type Engine = {
  readonly PROTOCOL: number;
  fingerprints(sources: Buffer[]): Buffer;
  contentGraph(input: string): string;
  outputGraph(input: string): string;
  parseMarkdown(source: string): string | null;
  ContentCache: new (file: string) => NativeCache;
};

let engine: Engine | null | undefined;

export function nativeEngine() {
  if (
    process.env.RIEBECKITE_NATIVE_ENGINE === "0" ||
    process.platform !== "linux" ||
    process.arch !== "x64"
  )
    return;
  if (engine !== undefined) return engine;
  try {
    const root = import.meta.resolve("@riebeckite/core/package.json");
    const require = process.getBuiltinModule("module").createRequire(root);
    const addon: Engine = require(
      fileURLToPath(new URL("native/bin/engine.node", root)),
    );
    engine = addon.PROTOCOL === 1 ? addon : null;
  } catch {
    engine = null;
  }
  return engine;
}
