import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import {
  createRemoteCacheBackend,
  resolveRemoteCacheConfig,
} from "../src/cache/remote_cache.js";
import { fingerprintContentEntries } from "../src/content/content_fingerprint.js";
import { ContentManager } from "../src/content/content_manager.js";
import {
  CONTENT_CACHE_SCHEMA_VERSION,
  createPersistentContentCache,
} from "../src/content/content_persistent_cache.js";
import { createPluginCache } from "../src/plugin/plugin_cache.js";
import { definePlugin } from "../src/types/plugin.js";
import {
  contentTestConfig,
  memoryContentSource,
} from "./support/content_fixture.js";

test("persistent content cache prunes unreferenced entries and old schema directories", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "riebeckite-gc-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const config = contentTestConfig(root, []);
  config.cache.directory = path.join(root, "cache");
  const cache = createPersistentContentCache({ config });

  const makeEntry = (key: string) => ({
    schemaVersion: CONTENT_CACHE_SCHEMA_VERSION,
    key,
    dependencies: [],
    value: { frontmatter: { title: key }, html: `<p>${key}</p>` },
  });

  await cache.set("keep-a", makeEntry("keep-a"));
  await cache.set("keep-b", makeEntry("keep-b"));
  await cache.set("stale-c", makeEntry("stale-c"));

  const oldVersionDir = path.join(config.cache.directory, "content", "v1");
  await fs.mkdir(oldVersionDir, { recursive: true });
  await fs.writeFile(path.join(oldVersionDir, "old.json"), "{}", "utf8");

  const removed = await cache.prune?.(new Set(["keep-a", "keep-b"]));
  assert.equal(removed, 1);
  assert.ok(await cache.get("keep-a"));
  assert.ok(await cache.get("keep-b"));
  assert.equal(await cache.get("stale-c"), undefined);
  await assert.rejects(fs.access(oldVersionDir));
});

test("plugin cache waits for stale version pruning before set resolves", async (t) => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-plugin-cache-prune-"),
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const cacheDirectory = path.join(root, "cache");

  const first = createPluginCache({
    pluginName: "demo",
    cacheVersion: "v1",
    cacheDirectory,
  });
  await first.set("block-1", { svg: "<svg/>" });

  const second = createPluginCache({
    pluginName: "demo",
    cacheVersion: "v2",
    cacheDirectory,
  });
  await second.set("block-1", { svg: "<svg/>" });

  assert.deepEqual(await fs.readdir(path.join(cacheDirectory, "demo")), [
    createHash("sha256").update("v2").digest("hex"),
  ]);
});

test("remote file cache shares persistent content cache and plugin cache across directories", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "riebeckite-remote-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const remoteDir = path.join(root, "remote");
  const remoteUrl = pathToFileURL(remoteDir).href;

  const writerConfig = contentTestConfig(root, []);
  writerConfig.cache.directory = path.join(root, "local-writer");
  writerConfig.cache.remote = { url: remoteUrl };
  const writerCache = createPersistentContentCache({ config: writerConfig });

  const entry = {
    schemaVersion: CONTENT_CACHE_SCHEMA_VERSION,
    key: "shared-key",
    dependencies: [],
    value: { frontmatter: { title: "Shared" }, html: "<p>Shared</p>" },
  };
  await writerCache.set("shared-key", entry);

  const readerConfig = contentTestConfig(root, []);
  readerConfig.cache.directory = path.join(root, "local-reader");
  readerConfig.cache.remote = { url: remoteUrl, readOnly: true };
  const readerCache = createPersistentContentCache({ config: readerConfig });

  const fetched = await readerCache.get("shared-key");
  assert.deepEqual(fetched, entry);

  const remoteConfig = resolveRemoteCacheConfig(writerConfig);
  assert.ok(remoteConfig);
  const remoteBackend = createRemoteCacheBackend(remoteConfig);
  assert.ok(remoteBackend);

  const writerPlugin = createPluginCache({
    pluginName: "demo",
    cacheVersion: "v1",
    cacheDirectory: path.join(root, "plugin-writer"),
    remote: remoteBackend,
  });
  await writerPlugin.set("block-1", { svg: "<svg/>" });

  const readerPlugin = createPluginCache({
    pluginName: "demo",
    cacheVersion: "v1",
    cacheDirectory: path.join(root, "plugin-reader"),
    remote: remoteBackend,
  });
  assert.deepEqual(await readerPlugin.get("block-1"), { svg: "<svg/>" });
});

test("RIEBECKITE_IGNORE_FS_TIMESTAMPS stabilizes metadata fingerprints across checkout mtime resets", async () => {
  const previous = process.env.RIEBECKITE_IGNORE_FS_TIMESTAMPS;
  process.env.RIEBECKITE_IGNORE_FS_TIMESTAMPS = "1";
  try {
    const [first] = await fingerprintContentEntries(
      [
        {
          path: "a.md",
          metadata: { createdAt: 100, modifiedAt: 200, size: 7 },
        },
      ],
      async () => "# Hello",
      true,
    );
    const [second] = await fingerprintContentEntries(
      [
        {
          path: "a.md",
          metadata: { createdAt: 999, modifiedAt: 888, size: 7 },
        },
      ],
      async () => "# Hello",
      true,
    );
    assert.equal(first?.fingerprint, second?.fingerprint);
  } finally {
    if (previous === undefined)
      delete process.env.RIEBECKITE_IGNORE_FS_TIMESTAMPS;
    else process.env.RIEBECKITE_IGNORE_FS_TIMESTAMPS = previous;
  }
});

test("MarkdownPipelineContext and generated output planning receive plugin cache at build time", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "riebeckite-plcache-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  let sawHtmlCache = false;
  let sawPlanCache = false;

  const plugin = definePlugin({
    name: "cache-probe",
    cacheVersion: "v1",
    processedContentCache: { version: "v1", dependencyMode: "none" },
    extendHtmlPipeline(pipeline, context) {
      if (context.cache) sawHtmlCache = true;
      pipeline.use(() => async (tree) => {
        if (context.cache) {
          await context.cache.set("probe", { ok: true });
        }
        return tree;
      });
    },
    planGeneratedOutputs(context) {
      if (context.cache) sawPlanCache = true;
      return [
        {
          path: "probe.txt",
          content: "ok",
          dependencies: [{ type: "global" }],
        },
      ];
    },
  });

  const config = contentTestConfig(root, [plugin]);
  config.cache.directory = path.join(root, "cache");
  const manager = new ContentManager(
    memoryContentSource({
      "index.md": "---\ntitle: Hi\nvisibility: public\n---\n\nHello",
    }),
    [],
    { config, plugins: config.plugins },
  );
  await manager.build({ incremental: true });
  assert.equal(sawHtmlCache, true);
  assert.equal(sawPlanCache, true);
});
