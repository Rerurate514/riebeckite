import { readFileSync } from "node:fs";

type ContentModule = {
  memory: WebAssembly.Memory;
  reserve(words: number): number;
  affected(nodes: number, roots: number, blocked: number): number;
  markdown(): number;
};

let instance: ContentModule | null | undefined;

function contentModule() {
  if (instance !== undefined) return instance;
  try {
    const file = new URL(
      "native/bin/content.wasm",
      import.meta.resolve("@riebeckite/core/package.json"),
    );
    const module = new WebAssembly.Module(readFileSync(file));
    instance = new WebAssembly.Instance(module).exports as ContentModule;
  } catch {
    instance = null;
  }
  return instance;
}

export function hasNativeContent() {
  return contentModule() !== null;
}

export function nativeDependents(
  nodes: number,
  roots: number,
  blocked: number,
  graph: readonly number[],
) {
  const wasm = contentModule();
  if (!wasm || graph.length > 4_000_000) return;
  const offset = wasm.reserve(graph.length);
  new Uint32Array(wasm.memory.buffer, offset, graph.length).set(graph);
  const length = wasm.affected(nodes, roots, blocked);
  return new Uint32Array(wasm.memory.buffer, offset, length);
}

export function simpleMarkdownLinks(source: string) {
  const wasm = contentModule();
  if (!wasm || source.length > 256 * 1024) return;
  const offset = wasm.reserve(source.length);
  const input = new Uint32Array(wasm.memory.buffer, offset, source.length);
  for (let i = 0; i < source.length; i++) input[i] = source.charCodeAt(i);
  const length = wasm.markdown();
  if (length < 0) return;
  const links = new Uint32Array(wasm.memory.buffer, offset, length);
  const result = [];
  for (let i = 0; i < length; i += 3) {
    const start = links[i] ?? 0;
    const destination = links[i + 1] ?? 0;
    const end = links[i + 2] ?? 0;
    result.push({
      start,
      destination,
      end,
      image: source[start] === "!",
      url: source.slice(destination, end),
    });
  }
  return result;
}
