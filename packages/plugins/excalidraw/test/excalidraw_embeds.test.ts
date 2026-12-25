import assert from "node:assert/strict";
import { test } from "node:test";
import type { ContentSource, PluginRenderContext } from "@riebeckite/core";
import { ContentManager, resolveConfig } from "@riebeckite/core";
import { obsidianMarkdown } from "@riebeckite/plugin-obsidian-markdown";
import { renderAttachment } from "../excalidraw_scene.ts";
import type { ExcalidrawSession } from "../excalidraw_shared.ts";
import { excalidraw } from "../index.ts";
import { isObsidianExcalidrawMarkdown } from "../src/parse.ts";

const DRAWING = JSON.stringify({
  type: "excalidraw",
  version: 2,
  elements: [],
  appState: {},
});

function drawingMarkdown(pluginLine = "parsed"): string {
  return `---\npublish: true\nexcalidraw-plugin: ${pluginLine}\n---\n\n## Drawing\n\`\`\`json\n${DRAWING}\n\`\`\`\n`;
}

function source(files: Record<string, string>): ContentSource {
  return {
    async scan() {
      return Object.keys(files).map((path) => ({ path }));
    },
    async read(entry) {
      return files[entry.path] ?? "";
    },
  };
}

function createManager(files: Record<string, string>) {
  return new ContentManager(source(files), [], {
    config: resolveConfig({
      site: { title: "Test" },
      plugins: [obsidianMarkdown(), excalidraw()],
    }),
  });
}

test("excalidraw embeds accept YAML-quoted frontmatter values", async () => {
  const manager = createManager({
    "index.md":
      "---\npublish: true\n---\n# Home\n\n![[double]]\n\n![[single]]\n\n![[comment]]",
    "double.md": drawingMarkdown('"parsed"'),
    "single.md": drawingMarkdown("'parsed'"),
    "comment.md": drawingMarkdown("parsed # note"),
  });

  const { html } = await manager.getProcessedContent("index");
  assert.equal(html.match(/data-excalidraw="ready"/g)?.length, 3);
  assert.doesNotMatch(html, /rr-obsidian-wikilink-embed/);
});

test("excalidraw embeds resolve .excalidraw.md drawings and plain scenes", async () => {
  const manager = createManager({
    "index.md":
      "---\npublish: true\n---\n# Home\n\n![[drawing.excalidraw]]\n\n![[sketch.excalidraw.md]]\n\n![[raw.excalidraw]]",
    "drawing.excalidraw.md": drawingMarkdown('"parsed"'),
    "sketch.excalidraw.md": drawingMarkdown(),
    "raw.excalidraw": DRAWING,
  });

  const { html } = await manager.getProcessedContent("index");
  assert.equal(html.match(/data-excalidraw="ready"/g)?.length, 3);
  assert.doesNotMatch(html, /rr-obsidian-wikilink--attachment/);
  assert.doesNotMatch(html, /rr-obsidian-wikilink-embed/);
  assert.doesNotMatch(html, /Unresolved embed/);
});

test("excalidraw standalone pages render quoted frontmatter", async () => {
  const manager = createManager({
    "quoted.md": drawingMarkdown('"parsed"'),
  });

  const page = await manager.resolvePage("/quoted");
  assert.equal(page?.type, "excalidraw-document");
  assert.match(page?.body ?? "", /data-excalidraw="ready"/);
});

test("malformed frontmatter is not treated as an excalidraw document", () => {
  assert.equal(isObsidianExcalidrawMarkdown("---\n: bad: [yaml\n---\n"), false);
  assert.equal(isObsidianExcalidrawMarkdown(DRAWING), false);
});

test("renderAttachment resolves a .excalidraw.md source from its slug", async () => {
  const session: ExcalidrawSession = {
    async render() {
      return "<svg></svg>";
    },
    async dispose() {},
  };
  const html = await renderAttachment(
    {
      kind: "attachment",
      path: "drawing.excalidraw",
      raw: "drawing.excalidraw",
      label: "drawing.excalidraw",
      url: "/assets/attachments/drawing.excalidraw",
      embed: true,
      contentIndex: new Map(),
      contentSource: source({
        "drawing.excalidraw.md": drawingMarkdown('"parsed"'),
      }),
    } as PluginRenderContext,
    session,
  );

  assert.match(html ?? "", /data-excalidraw="ready"/);
  assert.match(html ?? "", /<svg /);
});
