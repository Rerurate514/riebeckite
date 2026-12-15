import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  canReuseCachedClientBuild,
  restoreClientBuildCacheTo,
  saveClientBuildCache,
} from "../src/ssg/client_build_cache.js";
import {
  mergeSsgShardDirectories,
  parseSsgShard,
  selectShardItems,
  writeShardManifest,
} from "../src/ssg/shard.js";
import { loadStandaloneSsgBundle } from "../src/ssg/standalone.js";
import {
  computeStandaloneSsgCacheKey,
  saveStandaloneSsgBundleToCache,
  standaloneBundleCacheRoot,
} from "../src/ssg/standalone_cache.js";

test("standalone SSG bundle cache reuses compiled bundle without rebuilding", async (t) => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-ssr-cache-"),
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(
    path.join(root, "entry.js"),
    "export const version = 42;\nexport default { request() { return new Response('ok'); } };\n",
  );
  const cacheKey = computeStandaloneSsgCacheKey({
    root,
    entry: path.join(root, "entry.js"),
    bundleFingerprint: "fp-v1",
  });

  const firstDir = path.join(root, "out-1");
  const first = await loadStandaloneSsgBundle({
    root,
    entry: path.join(root, "entry.js"),
    outputDirectory: firstDir,
    cacheKey,
  });
  assert.equal((first.module as { version?: number }).version, 42);

  // Modify entry on disk without changing cacheKey to prove cache hit skips Vite build
  await fs.writeFile(
    path.join(root, "entry.js"),
    "export const version = 999;\nexport default { request() { return new Response('changed'); } };\n",
  );
  const secondDir = path.join(root, "out-2");
  const second = await loadStandaloneSsgBundle({
    root,
    entry: path.join(root, "entry.js"),
    outputDirectory: secondDir,
    cacheKey,
  });
  assert.equal((second.module as { version?: number }).version, 42);

  // Corrupted cache entry automatically falls back to a clean Vite rebuild
  const cachedServer = path.join(
    standaloneBundleCacheRoot(root),
    cacheKey,
    "ssg-server.mjs",
  );
  const source = await fs.readFile(cachedServer, "utf8");
  assert.match(source, /42/u);
  await fs.writeFile(cachedServer, source.replace("42", "43"), "utf8");
  const thirdDir = path.join(root, "out-3");
  const third = await loadStandaloneSsgBundle({
    root,
    entry: path.join(root, "entry.js"),
    outputDirectory: thirdDir,
    cacheKey,
  });
  assert.equal((third.module as { version?: number }).version, 999);

  const throwing = path.join(root, "throwing");
  await fs.mkdir(throwing);
  await fs.writeFile(
    path.join(throwing, "ssg-server.mjs"),
    'throw new Error("plugin failed");',
  );
  await saveStandaloneSsgBundleToCache({
    root,
    cacheKey,
    sourceDirectory: throwing,
  });
  await assert.rejects(
    loadStandaloneSsgBundle({
      root,
      entry: path.join(root, "entry.js"),
      outputDirectory: path.join(root, "out-4"),
      cacheKey,
    }),
    /plugin failed/u,
  );
});

test("independent client build cache validates and restores without dist/", async (t) => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-client-cache-"),
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const sourceDir = path.join(root, "built-client");
  await fs.mkdir(path.join(sourceDir, ".vite"), { recursive: true });
  await fs.mkdir(path.join(sourceDir, "assets"), { recursive: true });
  await fs.writeFile(
    path.join(sourceDir, "assets", "app.js"),
    "console.log('hi');\n",
  );
  await fs.writeFile(
    path.join(sourceDir, ".vite", "manifest.json"),
    JSON.stringify({ "app/client.ts": { file: "assets/app.js" } }),
  );

  await saveClientBuildCache({
    root,
    sourceDirectory: sourceDir,
    bundleFingerprint: "bundle-abc",
    configFile: "riebeckite.config.ts",
  });

  // Remove original directory to simulate a fresh CI checkout without dist/
  await fs.rm(sourceDir, { recursive: true, force: true });

  assert.equal(
    await canReuseCachedClientBuild({
      root,
      computeFingerprint: async () => "bundle-abc",
    }),
    true,
  );
  assert.equal(
    await canReuseCachedClientBuild({
      root,
      computeFingerprint: async () => "bundle-changed",
    }),
    false,
  );

  const restoredDir = path.join(root, "restored");
  assert.equal(
    await restoreClientBuildCacheTo({ root, targetDirectory: restoredDir }),
    true,
  );
  assert.equal(
    await fs.readFile(path.join(restoredDir, "assets", "app.js"), "utf8"),
    "console.log('hi');\n",
  );
});

test("SSG shard parsing, deterministic selection, and directory merging", async (t) => {
  assert.equal(parseSsgShard(undefined), undefined);
  assert.equal(parseSsgShard("1/1"), undefined);
  assert.deepEqual(parseSsgShard("2/4"), { index: 2, total: 4 });
  assert.throws(() => parseSsgShard("5/4"));
  assert.throws(() => parseSsgShard("bad"));

  const items = ["d", "b", "a", "c", "e"];
  const s1 = selectShardItems(items, { index: 1, total: 2 }, (x) => x);
  const s2 = selectShardItems(items, { index: 2, total: 2 }, (x) => x);
  assert.deepEqual([...s1, ...s2].sort(), ["a", "b", "c", "d", "e"]);
  assert.equal(s1.filter((x) => s2.includes(x)).length, 0);

  const root = await fs.mkdtemp(path.join(os.tmpdir(), "riebeckite-shard-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const d1 = path.join(root, "shard-1");
  const d2 = path.join(root, "shard-2");
  const merged = path.join(root, "dist");
  await fs.mkdir(d1, { recursive: true });
  await fs.mkdir(d2, { recursive: true });
  await fs.writeFile(path.join(d1, "index.html"), "home");
  await fs.writeFile(path.join(d1, "a.html"), "page-a");
  await fs.writeFile(path.join(d2, "b.html"), "page-b");
  await writeShardManifest(d1, { index: 1, total: 2 }, [
    "index.html",
    "a.html",
  ]);
  await writeShardManifest(d2, { index: 2, total: 2 }, ["b.html"]);

  const summary = await mergeSsgShardDirectories({
    shardDirectories: [d2, d1],
    outputDirectory: merged,
  });
  assert.equal(summary.shardCount, 2);
  assert.equal(summary.mergedFileCount, 3);
  assert.equal(
    await fs.readFile(path.join(merged, "index.html"), "utf8"),
    "home",
  );
  assert.equal(
    await fs.readFile(path.join(merged, "a.html"), "utf8"),
    "page-a",
  );
  assert.equal(
    await fs.readFile(path.join(merged, "b.html"), "utf8"),
    "page-b",
  );
});
