import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { nativeEngine } from "../src/content/native_engine.js";
import { useNativeMarkdown } from "../src/pipeline_execution.js";

const skip =
  process.arch !== "x64" ||
  process.platform !== "linux" ||
  process.env.RIEBECKITE_NATIVE_ENGINE === "0" ||
  !existsSync(new URL("../native/bin/engine.node", import.meta.url));

test("native batches preserve BLAKE3 vectors including buffer views", {
  skip,
}, () => {
  const engine = nativeEngine();
  assert.ok(engine);
  assert.deepEqual(
    engine
      .fingerprints([Buffer.alloc(0), Buffer.from("xabcx").subarray(1, 4)])
      .toString("hex"),
    "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262" +
      "6437b3ac38465133ffb63b75273a8db548c558465d79db03fd359c6cd5bd9d85",
  );
});

test("SQLite persists content between builds and prunes only unreferenced entries", {
  skip,
}, async (t) => {
  const engine = nativeEngine();
  assert.ok(engine);
  const dir = await mkdtemp(path.join(os.tmpdir(), "riebeckite-db-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "content.sqlite");
  const first = new engine.ContentCache(file);
  first.put("a", "記事");
  first.put("b", "B");
  const second = new engine.ContentCache(file);
  assert.equal(second.get("a"), "記事");
  assert.equal(second.prune(["b"]), 1);
  assert.equal(first.get("a"), null);
  assert.equal(first.get("b"), "B");
  assert.equal(first.prune(["b"]), 0);
});

test("native Markdown preserves remark nodes and UTF-16 positions; extensions keep their parser", {
  skip,
}, () => {
  const engine = nativeEngine();
  assert.ok(engine);
  const processor = unified()
    .use(remarkParse)
    .use(remarkFrontmatter, ["yaml", "toml"])
    .use(remarkMath)
    .use(remarkGfm);
  const native = processor().use(useNativeMarkdown);
  for (const source of [
    "---\ntitle: 記事\n---\n\n# 日本語 🎵\n\n[リンク](a.md) &amp; **bold**",
    "```ts\nlet a = 1\n```\n\n![図](pic.png)",
    "| a | b |\n| - | - |\n| c | d |",
    "- [x] **done**\r\n- [ ] 未完",
    "~~del~~ https://example.com\n\n[[wiki]]",
  ]) {
    const parsed = engine.parseMarkdown(source);
    assert.ok(parsed);
    assert.deepEqual(JSON.parse(parsed), processor.parse(source));
    assert.deepEqual(native.parse(source), processor.parse(source));
  }
  for (const source of [
    "$x^2$",
    "\\*escaped*",
    "``\nfoo\n``",
    "[foo bar]: /url\n\n[foo bar]",
    "![foo ![bar](/pic)](/url)",
    "- a\n- b\n\nend",
  ]) {
    assert.equal(engine.parseMarkdown(source), null);
    assert.deepEqual(native.parse(source), processor.parse(source));
  }
  const extended = unified()
    .use(remarkParse)
    .use(useNativeMarkdown)
    .use(remarkFrontmatter, ["yaml"]);
  const toml = "+++\ntitle = 'test'\n+++";
  assert.deepEqual(
    extended.parse(toml),
    unified().use(remarkParse).parse(toml),
  );
});
