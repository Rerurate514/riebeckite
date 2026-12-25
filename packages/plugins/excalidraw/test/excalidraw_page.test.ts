import assert from "node:assert/strict";
import { test } from "node:test";
import type { ContentSource } from "@riebeckite/core";
import { ContentManager, resolveConfig } from "@riebeckite/core";
import { excalidraw } from "../index.ts";

const DRAWING = JSON.stringify({
  type: "excalidraw",
  version: 2,
  elements: [],
  appState: {},
});

function drawingMarkdown(): string {
  return `---\npublish: true\nexcalidraw-plugin: parsed\n---\n\n## Drawing\n\`\`\`json\n${DRAWING}\n\`\`\`\n`;
}

function unpublishedDrawingMarkdown(): string {
  return `---\nexcalidraw-plugin: parsed\n---\n\n## Drawing\n\`\`\`json\n${DRAWING}\n\`\`\`\n`;
}

function source(
  files: Record<string, string> = {
    "index.md": "---\npublish: true\n---\n# Home\n\n![[note]]",
    "drawing.excalidraw.md": drawingMarkdown(),
    "note.md": drawingMarkdown(),
    "plain.md": "---\npublish: true\n---\n# Plain",
  },
): ContentSource {
  return {
    async scan() {
      return Object.keys(files).map((path) => ({ path }));
    },
    async read(entry) {
      return files[entry.path] ?? "";
    },
  };
}

function createManager(plugin = excalidraw(), contentSource = source()) {
  return new ContentManager(contentSource, [], {
    config: resolveConfig({ site: { title: "Test" }, plugins: [plugin] }),
  });
}

test("excalidraw documents declare SSG page paths from the manifest", async () => {
  const manager = createManager();

  assert.deepEqual([...(await manager.getPagePaths())].sort(), [
    "/drawing",
    "/note",
  ]);
});

test("excalidraw page routes record their source content", async () => {
  const manager = createManager();
  const manifest = await manager.getManifest();

  assert.deepEqual(
    manifest.pageRoutes.map((route) => ({
      pathname: route.pathname,
      sourceSlugs: route.sourceSlugs,
    })),
    [
      { pathname: "/drawing", sourceSlugs: ["drawing.excalidraw"] },
      { pathname: "/note", sourceSlugs: ["note"] },
    ],
  );
});

test("excalidraw documents resolve to a plugin page", async () => {
  const manager = createManager();

  const page = await manager.resolvePage("/note");
  assert.equal(page?.type, "excalidraw-document");
  assert.equal(page?.pluginName, "excalidraw");
  assert.equal(page?.pathname, "/note");
  assert.equal(page?.title, "note");
  assert.match(page?.body ?? "", /class="rr-excalidraw-page"/);
  assert.match(page?.body ?? "", /data-excalidraw="ready"/);
  assert.match(page?.body ?? "", /<svg /);
});

test("a .excalidraw.md permalink is stripped of its extension", async () => {
  const manager = createManager();

  const page = await manager.resolvePage("/drawing");
  assert.equal(page?.type, "excalidraw-document");
  assert.equal(page?.title, "drawing");
  assert.match(page?.body ?? "", /class="rr-excalidraw__canvas"/);
});

test("plain markdown is not claimed as an excalidraw page", async () => {
  const manager = createManager();

  assert.equal(await manager.resolvePage("/plain"), null);
});

test("excalidraw embeds replace sanitized placeholders with SVG", async () => {
  const manager = createManager();
  const { html } = await manager.getProcessedContent("index");

  assert.match(html, /class="rr-excalidraw"/);
  assert.match(html, /data-excalidraw="ready"/);
  assert.match(html, /<svg /);
  assert.doesNotMatch(html, /data-excalidraw-embed/);
});

test("excalidraw drawings are published by default under explicit strategy", async () => {
  const manager = createManager(
    excalidraw(),
    source({
      "drawing.excalidraw.md": unpublishedDrawingMarkdown(),
      "plaindrawing.md": unpublishedDrawingMarkdown(),
    }),
  );
  const manifest = await manager.getManifest();

  assert.deepEqual(manifest.publicEntries.map((entry) => entry.slug).sort(), [
    "drawing.excalidraw",
    "plaindrawing",
  ]);
  assert.equal(
    (await manager.resolvePage("/drawing"))?.type,
    "excalidraw-document",
  );
  assert.equal(
    (await manager.resolvePage("/plaindrawing"))?.type,
    "excalidraw-document",
  );
});

test("explicit publishing opt-outs are preserved for excalidraw drawings", async () => {
  const manager = createManager(
    excalidraw(),
    source({
      "hidden.excalidraw.md": `---\npublish: false\nexcalidraw-plugin: parsed\n---\n\n## Drawing\n\`\`\`json\n${DRAWING}\n\`\`\`\n`,
      "draft.excalidraw.md": `---\ndraft: true\nexcalidraw-plugin: parsed\n---\n\n## Drawing\n\`\`\`json\n${DRAWING}\n\`\`\`\n`,
      "private.excalidraw.md": `---\nprivate: true\nexcalidraw-plugin: parsed\n---\n\n## Drawing\n\`\`\`json\n${DRAWING}\n\`\`\`\n`,
      "visibility.excalidraw.md": `---\nvisibility: draft\nexcalidraw-plugin: parsed\n---\n\n## Drawing\n\`\`\`json\n${DRAWING}\n\`\`\`\n`,
    }),
  );
  const manifest = await manager.getManifest();

  assert.deepEqual(manifest.publicEntries, []);
});

test("defaultPublish: false requires publish: true for excalidraw drawings", async () => {
  const manager = createManager(
    excalidraw({ defaultPublish: false }),
    source({
      "hidden.excalidraw.md": unpublishedDrawingMarkdown(),
      "shown.excalidraw.md": drawingMarkdown(),
    }),
  );
  const manifest = await manager.getManifest();

  assert.deepEqual(
    manifest.publicEntries.map((entry) => entry.slug),
    ["shown.excalidraw"],
  );
});
