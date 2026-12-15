import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { determineAffectedContent } from "../src/content/affected_content.js";
import {
  CONTENT_BUILD_STATE_VERSION,
  type ContentBuildState,
} from "../src/content/content_build_state.js";
import { extractLinkOccurrences } from "../src/content/link_occurrences.js";
import { extractMarkdownImages } from "../src/content/markdown_image.js";
import {
  nativeDependents,
  simpleMarkdownLinks,
} from "../src/content/native_content.js";

const skip = !existsSync(
  new URL("../native/bin/content.wasm", import.meta.url),
);

test("large graphs preserve the order of transitive dependencies across cycles and changed files", {
  skip,
}, () => {
  assert.deepEqual(Array.from(nativeDependents(2, 1, 0, [0, 0, 1]) ?? []), [1]);
  const entries: Record<string, ContentBuildState["entries"][string]> = {};
  const run = () =>
    determineAffectedContent(
      {
        added: [],
        removed: [],
        changed: ["a.md", "files/photo.png"],
        unchanged: [],
      },
      { version: CONTENT_BUILD_STATE_VERSION, entries, contentIndex: {} },
      [],
      new Map(),
    );
  for (const [name, id] of [
    ["b", "a"],
    ["記事", "b"],
    ["a", "記事"],
    ["c", "files/photo.png"],
  ] as const) {
    entries[`${name}.md`] = {
      aliases: [],
      fingerprint: name,
      dependencies: [{ kind: id.includes("/") ? "file" : "content", id }],
    };
  }
  const small = run();
  for (let i = 0; i < 512; i++) {
    entries[`${i}.md`] = {
      aliases: [],
      fingerprint: String(i),
      dependencies: [],
    };
  }
  assert.deepEqual([...run().dependent], [...small.dependent]);
  assert.deepEqual([...run().dependent], ["c", "b", "記事"]);
});

test("simple Markdown matches the parser's UTF-16 offsets and falls back on ambiguous syntax", {
  skip,
}, () => {
  const source = "🗒️\n[記事](note.md#test)\n![図](img.png)\n[[wiki]]";
  assert.equal(simpleMarkdownLinks(source)?.length, 2);
  const parsed = `${source}\n\n\`code\``;
  assert.equal(simpleMarkdownLinks(parsed), undefined);
  assert.deepEqual(
    extractLinkOccurrences(source),
    extractLinkOccurrences(parsed),
  );
  assert.deepEqual(
    extractMarkdownImages(source, "a"),
    extractMarkdownImages(parsed, "a"),
  );
  for (const text of [
    "[link]: url",
    "[x](a&amp;b)",
    "```\n[x](a)\n```",
    "\\[x](a)",
    "    [x](a)",
    "[[a](b)]",
    "\uFEFF[x](a)",
  ]) {
    assert.equal(simpleMarkdownLinks(text), undefined);
  }
});
