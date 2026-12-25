import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  createResolvedRiebeckiteConfig,
  type JsonValue,
  Pipeline,
  type PluginCache,
} from "@riebeckite/core";
import { codeEnhance } from "../index.ts";
import { element, text } from "../src/hast.ts";
import { rehypeCodeEnhance } from "../src/rehype.ts";
import type { ElementNode } from "../src/types.ts";

function createMemoryCache(): {
  cache: PluginCache;
  entries: Map<string, JsonValue>;
  hits: number;
  writes: number;
} {
  const entries = new Map<string, JsonValue>();
  const state = {
    entries,
    hits: 0,
    writes: 0,
    cache: {
      async get<T extends JsonValue>(key: string): Promise<T | undefined> {
        const value = entries.get(key);
        if (value !== undefined) state.hits += 1;
        return value as T | undefined;
      },
      async set<T extends JsonValue>(key: string, value: T): Promise<void> {
        state.writes += 1;
        entries.set(key, value);
      },
      async delete(key: string): Promise<void> {
        entries.delete(key);
      },
      async clear(): Promise<void> {
        entries.clear();
      },
    },
  };
  return state;
}

test("warm block cache produces identical HTML to uncached and cold runs when ordinary inline code is present", async () => {
  const cacheDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-code-enhance-cache-"),
  );
  try {
    const config = createResolvedRiebeckiteConfig({
      cache: { enabled: true, directory: cacheDirectory },
    });
    const markdown = [
      "Use `npm run build` before deploying.",
      "",
      "```ts",
      "const answer = 42;",
      "```",
    ].join("\n");

    const uncachedPipeline = new Pipeline(new Map(), new Map(), undefined, {
      plugins: [codeEnhance()],
    });
    const coldPipeline = new Pipeline(
      new Map(),
      new Map(),
      undefined,
      { plugins: [codeEnhance()], config },
      true,
    );
    const warmPipeline = new Pipeline(
      new Map(),
      new Map(),
      undefined,
      { plugins: [codeEnhance()], config },
      true,
    );

    const uncachedHtml = (await uncachedPipeline.execute(markdown)).html;
    const coldHtml = (await coldPipeline.execute(markdown)).html;
    const warmHtml = (await warmPipeline.execute(markdown)).html;

    assert.equal(coldHtml, uncachedHtml);
    assert.equal(warmHtml, uncachedHtml);
    assert.match(warmHtml, /data-rehype-pretty-code-figure=""/);
    assert.match(warmHtml, /npm run build/);
  } finally {
    await fs.rm(cacheDirectory, { recursive: true, force: true });
  }
});

test("build-time cache produces identical HTML when a document has only ordinary inline code", async () => {
  const cacheDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-code-enhance-inline-only-"),
  );
  try {
    const config = createResolvedRiebeckiteConfig({
      cache: { enabled: true, directory: cacheDirectory },
    });
    const markdown = "Run `pnpm test` to verify.";

    const uncachedPipeline = new Pipeline(new Map(), new Map(), undefined, {
      plugins: [codeEnhance()],
    });
    const cachedPipeline = new Pipeline(
      new Map(),
      new Map(),
      undefined,
      { plugins: [codeEnhance()], config },
      true,
    );

    const uncachedHtml = (await uncachedPipeline.execute(markdown)).html;
    const cachedHtml = (await cachedPipeline.execute(markdown)).html;

    assert.equal(cachedHtml, uncachedHtml);
  } finally {
    await fs.rm(cacheDirectory, { recursive: true, force: true });
  }
});

test("warm block cache produces identical HTML to uncached and cold runs for fenced-only documents", async () => {
  const cacheDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-code-enhance-fenced-only-"),
  );
  try {
    const config = createResolvedRiebeckiteConfig({
      cache: { enabled: true, directory: cacheDirectory },
    });
    const markdown = ["```ts", "const value = 1;", "```"].join("\n");

    const uncachedPipeline = new Pipeline(new Map(), new Map(), undefined, {
      plugins: [codeEnhance()],
    });
    const coldPipeline = new Pipeline(
      new Map(),
      new Map(),
      undefined,
      { plugins: [codeEnhance()], config },
      true,
    );
    const warmPipeline = new Pipeline(
      new Map(),
      new Map(),
      undefined,
      { plugins: [codeEnhance()], config },
      true,
    );

    const uncachedHtml = (await uncachedPipeline.execute(markdown)).html;
    const coldHtml = (await coldPipeline.execute(markdown)).html;
    const warmHtml = (await warmPipeline.execute(markdown)).html;

    assert.equal(coldHtml, uncachedHtml);
    assert.equal(warmHtml, uncachedHtml);
  } finally {
    await fs.rm(cacheDirectory, { recursive: true, force: true });
  }
});

test("cached fenced block is reused while ordinary inline code is still transformed", async () => {
  const memory = createMemoryCache();
  const buildTree = () =>
    element("div", {}, [
      element("p", {}, [element("code", {}, [text("inlineValue")])]),
      element("pre", {}, [
        element("code", { className: ["language-ts"] }, [
          text("const value = 1;\n"),
        ]),
      ]),
    ]);

  const uncachedTree = buildTree();
  await rehypeCodeEnhance()(uncachedTree, {});

  const coldTree = buildTree();
  await rehypeCodeEnhance({ cache: memory.cache })(coldTree, {});
  assert.equal(memory.writes, 1);
  assert.equal(memory.hits, 0);

  const warmTree = buildTree();
  await rehypeCodeEnhance({ cache: memory.cache })(warmTree, {});
  assert.equal(memory.hits, 1);
  assert.equal(memory.writes, 1);

  assert.deepEqual(
    JSON.parse(JSON.stringify(coldTree)),
    JSON.parse(JSON.stringify(uncachedTree)),
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(warmTree)),
    JSON.parse(JSON.stringify(uncachedTree)),
  );
  const inlineParagraph = warmTree.children?.[0] as ElementNode;
  const inlineWrapper = inlineParagraph.children?.[0] as ElementNode;
  assert.equal(inlineWrapper.tagName, "span");
});
