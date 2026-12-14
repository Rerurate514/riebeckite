import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Hono } from "hono";
import { ssgParams } from "hono/ssg";
import {
  computeBundleFingerprint,
  fingerprintDirectory,
  fingerprintOutputContent,
  fingerprintOutputDirectory,
  fingerprintOutputInventory,
} from "../src/ssg/inventory.js";
import { nativeInventory } from "../src/ssg/native_inventory.js";
import {
  loadOutputCacheMetadata,
  validateOutputCache,
} from "../src/ssg/output_cache.js";
import {
  prepareColdCache,
  saveOutputCacheEntries,
} from "../src/ssg/output_cache_entries.js";
import {
  decodeOutput,
  outputCacheEntriesPath,
} from "../src/ssg/output_cache_paths.js";
import { runSsg } from "../src/ssg/runner.js";
import type { OutputCacheDecision } from "../src/ssg_plugin.js";
import {
  assertRequiredOutputsWereGenerated,
  createNoChangeFastPathOutputMetrics,
  decideOutputCacheRejection,
  emptyBuildOutputDirectory,
  findBuildOutputSiteCollisions,
  loadOutputCache,
  saveOutputCache,
  shouldApplyRiebeckiteSsg,
  verifyNoChangeFastPath,
} from "../src/ssg_plugin.js";

test("cold cache copies are independent of published files and reused at finalization", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "riebeckite-cold-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const cache = path.join(root, "cache.json");
  const source = path.join(root, "page.html");
  await fs.writeFile(source, "original");
  const copy = await prepareColdCache(cache);
  assert.ok(copy);
  const checksum = fingerprintOutputContent("original");
  const entry = await copy(source, "page.html", checksum);
  assert.equal(await prepareColdCache(cache), undefined);
  await fs.writeFile(source, "edited");
  assert.equal(
    Buffer.from(await decodeOutput(cache, entry)).toString(),
    "original",
  );
  await fs.unlink(source);
  const saved = await saveOutputCacheEntries(
    outputCacheEntriesPath(cache),
    root,
    { "page.html": entry },
    { "page.html": checksum },
    undefined,
  );
  assert.equal(saved["page.html"].size, 8);
});

test("output inventory fingerprint matches directory fingerprint", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-inventory-"),
  );
  await fs.mkdir(path.join(directory, "nested"));
  await fs.writeFile(path.join(directory, "index.html"), "index");
  const asset = Buffer.alloc(256 * 1024, 0xff);
  await fs.writeFile(path.join(directory, "nested", "asset.bin"), asset);

  const inventory = await fingerprintOutputDirectory(directory);
  assert.equal(
    inventory["nested/asset.bin"],
    createHash("sha256").update(asset).digest("hex"),
  );
  assert.equal(
    fingerprintOutputInventory(inventory),
    await fingerprintDirectory(directory),
  );
});

test("native and Node inventories agree on binary files, unusual names and symlinks", {
  skip:
    process.platform !== "linux" ||
    process.arch !== "x64" ||
    !existsSync(new URL("../native/bin/riebeckite-inventory", import.meta.url)),
}, async (t) => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-native-"),
  );
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  await fs.mkdir(path.join(directory, "記事"));
  const file = path.join(directory, "記事", "a\nb");
  await fs.writeFile(file, Buffer.alloc(300000, 0xff));
  await fs.symlink(file, path.join(directory, "link"));
  await fs.writeFile(path.join(directory, "empty"), "");
  const expected = await fingerprintOutputDirectory(
    directory,
    "",
    createNoChangeFastPathOutputMetrics(),
  );
  assert.deepEqual(await nativeInventory(directory), expected);
  await fs.writeFile(file, Buffer.alloc(300000));
  assert.notDeepEqual(await nativeInventory(directory), expected);
  assert.deepEqual(
    await nativeInventory(directory),
    await fingerprintOutputDirectory(
      directory,
      "",
      createNoChangeFastPathOutputMetrics(),
    ),
  );
});

test("output directory fingerprint trusts known checksums", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-inventory-known-"),
  );
  await fs.writeFile(path.join(directory, "known.bin"), "changed");
  await fs.writeFile(path.join(directory, "unknown.bin"), "hashed");
  const knownChecksum = "a".repeat(64);

  const inventory = await fingerprintOutputDirectory(
    directory,
    "",
    undefined,
    new Map([["known.bin", knownChecksum]]),
  );

  assert.equal(inventory["known.bin"], knownChecksum);
  assert.equal(inventory["unknown.bin"], fingerprintOutputContent("hashed"));
});

test("SSG runner renders without Vite lifecycle state", async () => {
  const output = new Map<string, string | Uint8Array>();
  const app = new Hono();
  app.get("/", (context) => context.html("<h1>ok</h1>"));

  const result = await runSsg({
    app,
    outDir: "/virtual-output",
    incremental: false,
    write: async (file, content) => {
      output.set(file, content);
    },
  });

  assert.equal(result.success, true);
  assert.equal(output.get("/virtual-output/index.html"), "<h1>ok</h1>");
});

test("SSG HTML bytes preserve text decoding and leave binary routes intact", async () => {
  const app = new Hono();
  app.get("/", (c) => c.html("日本語🌱"));
  app.get("/bom", (c) => c.html("\uFEFFa"));
  app.get(
    "/invalid",
    () =>
      new Response(Uint8Array.of(255), {
        headers: { "Content-Type": "text/html" },
      }),
  );
  app.get(
    "/asset.html",
    () =>
      new Response(Uint8Array.of(255), {
        headers: { "Content-Type": "application/x-asset" },
      }),
  );
  const output = new Map<string, string | Uint8Array>();
  const result = await runSsg({
    app,
    outDir: "/out",
    incremental: false,
    htmlAsBytes: true,
    write: async (path, data, htmlBytes) => {
      assert.equal(Boolean(htmlBytes), path === "/out/index.html");
      output.set(path, data);
    },
  });
  assert.equal(result.success, true);
  assert.deepEqual(
    output.get("/out/index.html"),
    new TextEncoder().encode("日本語🌱"),
  );
  assert.equal(output.get("/out/bom.html"), "a");
  assert.equal(output.get("/out/invalid.html"), "\uFFFD");
  assert.deepEqual(output.get("/out/asset.html"), Uint8Array.of(255));
});

test("SSG pauses rendering behind slow HTML writes and resumes until completion", async () => {
  const app = new Hono();
  const params = Array.from({ length: 128 }, (_, i) => ({ id: String(i) }));
  app.get("/:id", ssgParams(params), (c) => c.html("page"));
  let pending = 0;
  let peak = 0;
  let completed = 0;
  const result = await runSsg({
    app,
    outDir: "/out",
    incremental: false,
    htmlAsBytes: true,
    concurrency: 4,
    write: async () => {
      peak = Math.max(peak, ++pending);
      await new Promise<void>((resolve) => setImmediate(resolve));
      pending--;
      completed++;
    },
  });
  assert.equal(result.success, true);
  assert.equal(completed, 128);
  assert.equal(peak, 4);
  assert.deepEqual(
    result.files,
    params.map(({ id }) => `/out/${id}.html`),
  );
});

test("bounded SSG drains active writes before reporting a failure", async () => {
  const app = new Hono();
  app.get("/:id", ssgParams([{ id: "a" }, { id: "b" }]), (c) => c.html("page"));
  const failure = new Error("write failed");
  let finished = false;
  const result = await runSsg({
    app,
    outDir: "/out",
    incremental: false,
    htmlAsBytes: true,
    concurrency: 2,
    write: async (path) => {
      if (path === "/out/a.html") throw failure;
      await new Promise<void>((resolve) => setImmediate(resolve));
      finished = true;
    },
  });
  assert.equal(result.success, false);
  assert.equal(result.error, failure);
  assert.equal(finished, true);
});

test("SSG runner rejects a route that responds with a server error", async () => {
  const output = new Map<string, string | Uint8Array>();
  const app = new Hono();
  app.get("/", (context) => context.text("render failed", 500));

  const result = await runSsg({
    app,
    outDir: "/virtual-output",
    incremental: false,
    write: async (file, content) => {
      output.set(file, content);
    },
  });

  assert.equal(result.success, false);
  assert.match(String(result.error), /500/u);
  assert.equal(output.size, 0);
});

test("parallel SSG delegates requests and propagates worker failures", {
  skip: os.availableParallelism() < 2,
}, async (t) => {
  const previous = process.env.RIEBECKITE_SSG_WORKERS;
  t.after(() => {
    if (previous === undefined) delete process.env.RIEBECKITE_SSG_WORKERS;
    else process.env.RIEBECKITE_SSG_WORKERS = previous;
  });
  process.env.RIEBECKITE_SSG_WORKERS = "2";
  const app = new Hono();
  app.get("/", (c) => c.html("main"));
  app.get("/other", (c) => c.html("main"));
  const outputs = new Set<string>();
  const run = (module: string) =>
    runSsg({
      app,
      bundleUrl: `data:text/javascript,${encodeURIComponent(module)}`,
      outDir: "/virtual-output",
      incremental: false,
      write: async (_, data) => {
        outputs.add(String(data));
      },
    });
  const result = await run(`
    import { threadId } from "node:worker_threads";
    export default { request: () => new Response(String(threadId)) };
  `);
  assert.equal(result.success, true);
  assert.equal(outputs.size, 2);
  assert.ok([...outputs].every((id) => Number(id) > 0));
  const html = await runSsg({
    app,
    bundleUrl: `data:text/javascript,${encodeURIComponent('export default { request: () => new Response("日本語", {headers: {"Content-Type": "text/html; charset=utf-8"}}) }')}`,
    outDir: "/virtual-output",
    incremental: false,
    htmlAsBytes: true,
    write: async (_, data, htmlBytes) => {
      assert.equal(htmlBytes, true);
      assert.deepEqual(data, new TextEncoder().encode("日本語"));
    },
  });
  assert.equal(html.success, true);
  assert.equal(html.files.length, 2);
  const failed = await run('throw new Error("render failed")');
  assert.equal(failed.success, false);
  assert.match(String(failed.error), /render failed/);
  const rejected = await run(
    'export default { request: async () => { throw new Error("request failed") } }',
  );
  assert.equal(rejected.success, false);
  assert.match(String(rejected.error), /request failed/);
});

test("output cache reuse is rejected whenever a safety condition fails", () => {
  const reusable: OutputCacheDecision = {
    changeSetPresent: true,
    changeSetRequiresFullRegeneration: false,
    outputCacheLoaded: true,
    appFingerprintMatch: true,
    clientManifestFingerprintMatch: true,
    uncoveredUnchangedCount: 0,
  };
  assert.equal(decideOutputCacheRejection(reusable), undefined);
  assert.equal(
    decideOutputCacheRejection({ ...reusable, changeSetPresent: false }),
    "change-set-unavailable",
  );
  assert.equal(
    decideOutputCacheRejection({
      ...reusable,
      changeSetRequiresFullRegeneration: true,
    }),
    "full-regeneration-required",
  );
  assert.equal(
    decideOutputCacheRejection({ ...reusable, outputCacheLoaded: false }),
    "output-cache-missing-or-invalid",
  );
  assert.equal(
    decideOutputCacheRejection({ ...reusable, appFingerprintMatch: false }),
    "app-fingerprint-changed",
  );
  assert.equal(
    decideOutputCacheRejection({
      ...reusable,
      clientManifestFingerprintMatch: false,
    }),
    "client-manifest-fingerprint-changed",
  );
  assert.equal(
    decideOutputCacheRejection({ ...reusable, uncoveredUnchangedCount: 2 }),
    "unchanged-output-not-cached",
  );
});

test("riebeckite SSG is disabled for the HonoX client build", () => {
  assert.equal(
    shouldApplyRiebeckiteSsg({}, { command: "build", mode: "client" }),
    false,
  );
});

test("riebeckite SSG is enabled for the normal production build", () => {
  assert.equal(
    shouldApplyRiebeckiteSsg({}, { command: "build", mode: "production" }),
    true,
  );
});

test("riebeckite SSG is disabled during dev server", () => {
  assert.equal(
    shouldApplyRiebeckiteSsg({}, { command: "serve", mode: "development" }),
    false,
  );
});

test("SSG output cleanup preserves the output directory", async (t) => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-ssg-output-"),
  );
  const output = path.join(root, "dist");
  await fs.mkdir(path.join(output, "assets"), { recursive: true });
  await fs.writeFile(path.join(output, "index.html"), "stale");
  await fs.writeFile(path.join(output, "assets", "app.js"), "stale");
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  await emptyBuildOutputDirectory(output);

  assert.equal((await fs.stat(output)).isDirectory(), true);
  assert.deepEqual(await fs.readdir(output), []);
});

test("build outputs that collide with site public assets are reported", () => {
  assert.deepEqual(
    findBuildOutputSiteCollisions(
      ["index.js", "assets/app.txt", "index.html"],
      new Set(["index.js", "assets/app.txt", "favicon.ico"]),
    ),
    ["assets/app.txt", "index.js"],
  );
});

test("build outputs without site public assets report no collision", () => {
  assert.deepEqual(
    findBuildOutputSiteCollisions(
      ["index.js"],
      new Set(["favicon.ico", "assets/logo.png"]),
    ),
    [],
  );
});

test("SSG rejects a staged artifact when a required output is missing", () => {
  assert.throws(
    () =>
      assertRequiredOutputsWereGenerated({
        missingInDist: ["index.html", "notes/missing.html"],
      }),
    /SSG did not generate required output: index\.html, notes\/missing\.html/,
  );
  assert.doesNotThrow(() =>
    assertRequiredOutputsWereGenerated({ missingInDist: [] }),
  );
});

test("malformed SSG output cache falls back instead of throwing", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-ssg-cache-"),
  );
  const cachePath = path.join(directory, "ssg-output-cache.json");

  for (const body of [
    "not json",
    JSON.stringify({ version: 3 }),
    JSON.stringify({ version: 3, outputs: null }),
    JSON.stringify({ version: 3, outputs: { "index.html": null } }),
    JSON.stringify({
      version: 3,
      outputs: { "index.html": { source: 1, encoding: "utf8" } },
    }),
    JSON.stringify({
      version: 3,
      outputs: { "index.html": { source: "", encoding: "raw" } },
    }),
    JSON.stringify({ version: 4, outputs: { "index.html": null } }),
    JSON.stringify({
      version: 4,
      outputs: { "index.html": { cachePath: "0", checksum: "a".repeat(64) } },
    }),
  ]) {
    await fs.writeFile(cachePath, body, "utf8");
    assert.equal(await loadOutputCache(cachePath), undefined);
  }
});

test("valid SSG output cache round-trips string and binary outputs", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-ssg-cache-"),
  );
  const cachePath = path.join(directory, "ssg-output-cache.json");
  const output = path.join(directory, "dist");
  const html = "<h1>ok</h1>";
  const binary = Buffer.from([1, 2, 3]);
  await fs.mkdir(path.join(output, "assets"), { recursive: true });
  await fs.writeFile(path.join(output, "index.html"), html);
  await fs.writeFile(path.join(output, "assets", "a.bin"), binary);

  const state = {
    version: 4 as const,
    outputs: {
      "index.html": {
        cachePath: "",
        checksum: "",
      },
      "assets/a.bin": {
        cachePath: "",
        checksum: "",
      },
    },
  };

  await saveOutputCache(cachePath, state, output);

  const loaded = await loadOutputCache(cachePath);
  const htmlEntry = loaded?.outputs["index.html"];
  const binaryEntry = loaded?.outputs["assets/a.bin"];
  assert.equal(
    htmlEntry?.cachePath,
    createHash("sha256").update("index.html").digest("hex"),
  );
  assert.equal(
    htmlEntry?.checksum,
    createHash("sha256").update(html).digest("hex"),
  );
  assert.equal(htmlEntry?.size, html.length);
  assert.equal(typeof htmlEntry?.modifiedAtMs, "number");
  assert.equal(
    binaryEntry?.cachePath,
    createHash("sha256").update("assets/a.bin").digest("hex"),
  );
  assert.equal(
    binaryEntry?.checksum,
    createHash("sha256").update(binary).digest("hex"),
  );
  assert.equal(binaryEntry?.size, binary.length);
  assert.equal(typeof binaryEntry?.modifiedAtMs, "number");
});

test("SSG output cache upgrades entries without file statistics", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-ssg-cache-"),
  );
  const cachePath = path.join(directory, "ssg-output-cache.json");
  const output = path.join(directory, "dist");
  await fs.mkdir(output, { recursive: true });
  await fs.writeFile(path.join(output, "index.html"), "original");

  await saveOutputCache(
    cachePath,
    { version: 4, outputs: { "index.html": { cachePath: "", checksum: "" } } },
    output,
  );
  const serialized: Record<string, unknown> = JSON.parse(
    await fs.readFile(cachePath, "utf8"),
  );
  const outputs = serialized.outputs as Record<string, Record<string, unknown>>;
  delete outputs["index.html"].size;
  delete outputs["index.html"].modifiedAtMs;
  await fs.writeFile(cachePath, JSON.stringify(serialized), "utf8");

  const loaded = await loadOutputCache(cachePath);
  assert.equal(loaded?.outputs["index.html"]?.size, "original".length);
  assert.equal(typeof loaded?.outputs["index.html"]?.modifiedAtMs, "number");
});

test("SSG output cache rejects entries with an invalid checksum", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-ssg-cache-"),
  );
  const cachePath = path.join(directory, "ssg-output-cache.json");
  await fs.writeFile(
    cachePath,
    JSON.stringify({
      version: 4,
      outputs: {
        "index.html": {
          cachePath: "0",
          checksum: "a".repeat(64),
        },
      },
    }),
    "utf8",
  );

  assert.equal(await loadOutputCache(cachePath), undefined);
});

test("SSG output cache reuses carried entries and recopies missing ones", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-ssg-cache-"),
  );
  const cachePath = path.join(directory, "ssg-output-cache.json");
  const output = path.join(directory, "dist");
  await fs.mkdir(output, { recursive: true });
  await fs.writeFile(path.join(output, "index.html"), "<h1>original</h1>");
  await saveOutputCache(
    cachePath,
    {
      version: 4,
      outputs: { "index.html": { cachePath: "", checksum: "" } },
    },
    output,
  );
  const cached = await loadOutputCache(cachePath);
  const entry = cached?.outputs["index.html"];
  assert.ok(entry);
  const entryPath = path.join(
    directory,
    "ssg-output-cache.entries",
    entry.cachePath,
  );

  await fs.writeFile(path.join(output, "index.html"), "<h1>changed</h1>");
  await saveOutputCache(
    cachePath,
    { version: 4, outputs: { "index.html": entry } },
    output,
  );
  assert.equal(await fs.readFile(entryPath, "utf8"), "<h1>original</h1>");

  await fs.writeFile(path.join(output, "index.html"), "<h1>original</h1>");
  await fs.rm(entryPath);
  await saveOutputCache(
    cachePath,
    { version: 4, outputs: { "index.html": entry } },
    output,
  );
  assert.equal(await fs.readFile(entryPath, "utf8"), "<h1>original</h1>");
});

test("SSG output cache falls back when a cached entry is corrupted", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-ssg-cache-"),
  );
  const cachePath = path.join(directory, "ssg-output-cache.json");
  const output = path.join(directory, "dist");
  await fs.mkdir(output, { recursive: true });
  await fs.writeFile(path.join(output, "index.html"), "<h1>ok</h1>");
  await saveOutputCache(
    cachePath,
    {
      version: 4,
      outputs: {
        "index.html": { cachePath: "", checksum: "" },
      },
    },
    output,
  );

  const cached = await loadOutputCache(cachePath);
  assert.ok(cached);
  await fs.writeFile(
    path.join(
      directory,
      "ssg-output-cache.entries",
      cached.outputs["index.html"].cachePath,
    ),
    "corrupted",
  );

  assert.equal(await loadOutputCache(cachePath), undefined);
});

test("output cache metadata can be inspected before entry validation", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-ssg-cache-"),
  );
  const cachePath = path.join(directory, "ssg-output-cache.json");
  const output = path.join(directory, "dist");
  await fs.mkdir(output, { recursive: true });
  await fs.writeFile(path.join(output, "index.html"), "original");
  await saveOutputCache(
    cachePath,
    {
      version: 4,
      outputs: { "index.html": { cachePath: "", checksum: "" } },
    },
    output,
  );
  const entryPath = path.join(
    directory,
    "ssg-output-cache.entries",
    createHash("sha256").update("index.html").digest("hex"),
  );
  await fs.writeFile(entryPath, "corrupted");

  const cache = await loadOutputCacheMetadata(cachePath);
  assert.ok(cache);
  assert.equal(await validateOutputCache(cache, cachePath), false);
  assert.equal(await loadOutputCache(cachePath), undefined);
});

test("SSG output cache validates every entry when loading in parallel", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-ssg-cache-"),
  );
  const cachePath = path.join(directory, "ssg-output-cache.json");
  const output = path.join(directory, "dist");
  const outputs = Object.fromEntries(
    Array.from({ length: 13 }, (_, index) => [
      `output-${index}.txt`,
      { cachePath: "", checksum: "" },
    ]),
  );
  await fs.mkdir(output, { recursive: true });
  await Promise.all(
    Object.keys(outputs).map((fileName) =>
      fs.writeFile(path.join(output, fileName), fileName),
    ),
  );
  await saveOutputCache(cachePath, { version: 4, outputs }, output);

  const cached = await loadOutputCache(cachePath);
  assert.ok(cached);
  const corrupted = cached.outputs["output-12.txt"];
  assert.ok(corrupted);
  await fs.writeFile(
    path.join(directory, "ssg-output-cache.entries", corrupted.cachePath),
    "corrupted",
  );

  assert.equal(await loadOutputCache(cachePath), undefined);
});

test("SSG output cache rejects unsafe logical paths and mismatched entry names", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-ssg-cache-"),
  );
  const cachePath = path.join(directory, "ssg-output-cache.json");
  const checksum = "a".repeat(64);
  for (const outputPath of [
    "../outside.html",
    "/outside.html",
    "C:\\outside.html",
  ]) {
    await fs.writeFile(
      cachePath,
      JSON.stringify({
        version: 4,
        outputs: {
          [outputPath]: {
            cachePath: createHash("sha256").update(outputPath).digest("hex"),
            checksum,
          },
        },
      }),
      "utf8",
    );
    assert.equal(await loadOutputCache(cachePath), undefined);
  }
  await fs.writeFile(
    cachePath,
    JSON.stringify({
      version: 4,
      outputs: {
        "index.html": { cachePath: "b".repeat(64), checksum },
      },
    }),
    "utf8",
  );
  assert.equal(await loadOutputCache(cachePath), undefined);
});

test("SSG output cache collects unreferenced entries after metadata commit", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-ssg-cache-"),
  );
  const cachePath = path.join(directory, "ssg-output-cache.json");
  const output = path.join(directory, "dist");
  await fs.mkdir(output, { recursive: true });
  await fs.writeFile(path.join(output, "index.html"), "current");
  const orphan = createHash("sha256").update("old.html").digest("hex");
  const entriesDirectory = path.join(directory, "ssg-output-cache.entries");
  await fs.mkdir(entriesDirectory, { recursive: true });
  await fs.writeFile(path.join(entriesDirectory, orphan), "old");

  await saveOutputCache(
    cachePath,
    {
      version: 4,
      outputs: { "index.html": { cachePath: "", checksum: "" } },
    },
    output,
  );

  assert.equal(
    await fs.stat(path.join(entriesDirectory, orphan)).then(
      () => true,
      () => false,
    ),
    false,
  );
  assert.ok(await loadOutputCache(cachePath));
});

test("SSG output cache refuses cache-root junctions without touching their target", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "riebeckite-ssg-link-"));
  const protectedDirectory = path.join(root, "protected");
  const cacheDirectory = path.join(root, ".riebeckite");
  const cachePath = path.join(cacheDirectory, "ssg-output-cache.json");
  const output = path.join(root, "dist");
  const sentinel = path.join(protectedDirectory, "sentinel.txt");
  await fs.mkdir(protectedDirectory);
  await fs.mkdir(output);
  await fs.writeFile(sentinel, "must remain private");
  await fs.writeFile(path.join(output, "index.html"), "output");
  const before = createHash("sha256")
    .update(await fs.readFile(sentinel))
    .digest("hex");
  try {
    await fs.symlink(protectedDirectory, cacheDirectory, "junction");
  } catch (error) {
    t.skip(`Junction could not be created: ${String(error)}`);
    return;
  }

  await assert.rejects(
    saveOutputCache(
      cachePath,
      {
        version: 4,
        outputs: { "index.html": { cachePath: "", checksum: "" } },
      },
      output,
    ),
  );
  assert.equal(await loadOutputCache(cachePath), undefined);
  const after = createHash("sha256")
    .update(await fs.readFile(sentinel))
    .digest("hex");
  assert.equal(after, before);
  assert.equal(
    await fs
      .readdir(protectedDirectory)
      .then((entries) => entries.includes("ssg-output-cache.json")),
    false,
  );
});

test("SSG output cache refuses metadata, sidecar, and entry junction targets", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "riebeckite-ssg-link-"));
  const cacheDirectory = path.join(root, ".riebeckite");
  const cachePath = path.join(cacheDirectory, "ssg-output-cache.json");
  const output = path.join(root, "dist");
  const protectedDirectory = path.join(root, "protected");
  const sentinel = path.join(protectedDirectory, "sentinel.txt");
  await fs.mkdir(protectedDirectory);
  await fs.mkdir(output);
  await fs.writeFile(sentinel, "must remain private");
  await fs.writeFile(path.join(output, "index.html"), "output");
  await saveOutputCache(
    cachePath,
    { version: 4, outputs: { "index.html": { cachePath: "", checksum: "" } } },
    output,
  );
  const before = createHash("sha256")
    .update(await fs.readFile(sentinel))
    .digest("hex");
  const entriesDirectory = path.join(
    cacheDirectory,
    "ssg-output-cache.entries",
  );
  const entry = createHash("sha256").update("index.html").digest("hex");
  await fs.rm(path.join(entriesDirectory, entry));
  try {
    await fs.symlink(sentinel, path.join(entriesDirectory, entry), "file");
  } catch (error) {
    t.skip(`File symbolic links could not be created: ${String(error)}`);
    return;
  }
  assert.equal(await loadOutputCache(cachePath), undefined);

  await fs.rm(cachePath);
  await fs.symlink(sentinel, cachePath, "file");
  assert.equal(await loadOutputCache(cachePath), undefined);
  await assert.rejects(
    saveOutputCache(
      cachePath,
      {
        version: 4,
        outputs: { "index.html": { cachePath: "", checksum: "" } },
      },
      output,
    ),
  );

  await fs.rm(cachePath);
  await fs.writeFile(cachePath, '{"version":4,"outputs":{}}\n');
  await fs.rm(path.join(entriesDirectory, entry));
  const sidecar = path.join(cacheDirectory, "ssg-output-cache.fast-path.json");
  await fs.symlink(sentinel, sidecar, "file");
  await assert.rejects(
    saveOutputCache(
      cachePath,
      {
        version: 4,
        configFile: path.join(root, "vite.config.ts"),
        finalOutputInventory: {
          "index.html": createHash("sha256").update("output").digest("hex"),
        },
        outputs: { "index.html": { cachePath: "", checksum: "" } },
      },
      output,
    ),
  );
  const after = createHash("sha256")
    .update(await fs.readFile(sentinel))
    .digest("hex");
  assert.equal(after, before);
});

test("no-change fast path verifies inputs and every final output", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-fast-path-"),
  );
  const app = path.join(root, "app");
  const output = path.join(root, "dist");
  const cache = path.join(root, ".riebeckite", "ssg-output-cache.json");
  const config = path.join(root, "vite.config.ts");
  await fs.mkdir(app, { recursive: true });
  await fs.mkdir(output, { recursive: true });
  await fs.mkdir(path.dirname(cache), { recursive: true });
  await fs.writeFile(config, "export default {};\n");
  await fs.writeFile(path.join(app, "index.tsx"), "export {};\n");
  await fs.writeFile(path.join(output, "index.html"), "<main>ok</main>");

  const outputSource = "<main>ok</main>";
  const outputChecksum = createHash("sha256")
    .update(outputSource)
    .digest("hex");
  const appFingerprint = createHash("sha256")
    .update("app/index.tsx\0")
    .update("export {};\n")
    .update("\0")
    .update("vite.config.ts\0")
    .update("export default {};\n")
    .update("\0")
    .digest("hex");
  await saveOutputCache(
    cache,
    {
      version: 4,
      appFingerprint,
      bundleFingerprint: await computeBundleFingerprint(root, config),
      configFile: config,
      outputs: {
        "index.html": {
          cachePath: "",
          checksum: "",
        },
      },
      finalOutputInventory: { "index.html": outputChecksum },
    },
    output,
  );

  assert.deepEqual(
    await verifyNoChangeFastPath({
      root,
      outputDirectory: output,
      expectedOutputPaths: ["index.html"],
    }),
    { used: true },
  );
  await fs.writeFile(path.join(root, ".env.client"), "VITE_LABEL=changed");
  assert.deepEqual(
    await verifyNoChangeFastPath({
      root,
      outputDirectory: output,
      expectedOutputPaths: ["index.html"],
    }),
    { used: false, blockReason: "app-fingerprint-changed" },
  );
  await fs.rm(path.join(root, ".env.client"));
  await fs.writeFile(path.join(output, "index.html"), "corrupted");
  assert.deepEqual(
    await verifyNoChangeFastPath({
      root,
      outputDirectory: output,
      expectedOutputPaths: ["index.html"],
    }),
    { used: false, blockReason: "output-inventory-mismatch" },
  );
  await fs.writeFile(cache, "corrupted", "utf8");
  assert.deepEqual(
    await verifyNoChangeFastPath({
      root,
      outputDirectory: output,
      expectedOutputPaths: ["index.html"],
    }),
    { used: false, blockReason: "output-cache-missing-or-invalid" },
  );
});

test("no-change fast path metrics count hashed output files and bytes", async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-fast-path-metrics-"),
  );
  const app = path.join(root, "app");
  const output = path.join(root, "dist");
  const cache = path.join(root, ".riebeckite", "ssg-output-cache.json");
  const config = path.join(root, "vite.config.ts");
  await fs.mkdir(path.join(output, "assets"), { recursive: true });
  await fs.mkdir(app, { recursive: true });
  await fs.mkdir(path.dirname(cache), { recursive: true });
  await fs.writeFile(config, "export default {};\n");
  await fs.writeFile(path.join(app, "index.tsx"), "export {};\n");

  const html = "<main>ok</main>";
  const binary = Buffer.from([1, 2, 3, 4]);
  await fs.writeFile(path.join(output, "index.html"), html);
  await fs.writeFile(path.join(output, "assets", "a.bin"), binary);

  const appFingerprint = createHash("sha256")
    .update("app/index.tsx\0")
    .update("export {};\n")
    .update("\0")
    .update("vite.config.ts\0")
    .update("export default {};\n")
    .update("\0")
    .digest("hex");
  await saveOutputCache(
    cache,
    {
      version: 4,
      appFingerprint,
      bundleFingerprint: await computeBundleFingerprint(root, config),
      configFile: config,
      outputs: {
        "index.html": {
          cachePath: "",
          checksum: "",
        },
        "assets/a.bin": {
          cachePath: "",
          checksum: "",
        },
      },
      finalOutputInventory: {
        "index.html": createHash("sha256").update(html).digest("hex"),
        "assets/a.bin": createHash("sha256").update(binary).digest("hex"),
      },
    },
    output,
  );

  const metrics = createNoChangeFastPathOutputMetrics();
  const result = await verifyNoChangeFastPath({
    root,
    outputDirectory: output,
    expectedOutputPaths: ["index.html", "assets/a.bin"],
    metrics,
  });

  assert.deepEqual(result, { used: true });
  assert.equal(metrics.outputFilesHashed, 0);
  assert.equal(metrics.outputBytesHashed, 0);
  assert.ok(metrics.outputInventoryValidationDurationMs >= 0);
  assert.ok(metrics.outputHashValidationDurationMs >= 0);

  const fastPathPath = path.join(
    root,
    ".riebeckite",
    "ssg-output-cache.fast-path.json",
  );
  const fastPath = JSON.parse(await fs.readFile(fastPathPath, "utf8")) as {
    finalOutputStats?: unknown;
  };
  delete fastPath.finalOutputStats;
  await fs.writeFile(fastPathPath, JSON.stringify(fastPath), "utf8");

  const fallbackMetrics = createNoChangeFastPathOutputMetrics();
  assert.deepEqual(
    await verifyNoChangeFastPath({
      root,
      outputDirectory: output,
      expectedOutputPaths: ["index.html", "assets/a.bin"],
      metrics: fallbackMetrics,
    }),
    { used: true },
  );
  assert.equal(fallbackMetrics.outputFilesHashed, 2);
  assert.equal(fallbackMetrics.outputBytesHashed, html.length + binary.length);
});
