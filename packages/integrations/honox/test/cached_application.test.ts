import assert from "node:assert/strict";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { resolveConfig } from "@riebeckite/core";
import { buildFromCachedApplication } from "../src/cached_application.js";
import {
  computeAppFingerprint,
  computeBundleFingerprint,
  fingerprintDirectory,
  fingerprintOutputContent,
  fingerprintOutputDirectory,
} from "../src/ssg/inventory.js";
import {
  computeStandaloneSsgCacheKey,
  saveStandaloneSsgBundleToCache,
} from "../src/ssg/standalone_cache.js";
import { defaultSsgEntry } from "../src/ssg.js";

test("a fresh checkout can render with verified scaffold bundles and current Markdown", async (t) => {
  const root = await mkdtemp(join(import.meta.dirname, "cached-site-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const configFile = join(root, "vite.config.ts");
  const contentRoot = join(root, "content");
  const publicDirectory = join(root, "public");
  const client = join(root, ".riebeckite/build-output-client");
  const server = join(root, "server");
  const dist = join(root, "dist");
  const application = {
    config: resolveConfig({ site: { title: "Cached site" } }),
    configRoot: root,
    configFile: join(root, "riebeckite.config.ts"),
    appRoot: root,
    contentRoot,
  };
  for (const directory of [
    contentRoot,
    publicDirectory,
    server,
    join(root, "app"),
    join(client, ".vite"),
  ]) {
    await mkdir(directory, { recursive: true });
  }
  await copyFile(
    new URL(
      "../../../create-riebeckite/test/__golden__/scaffold/deploy-github-actions/vite.config.ts",
      import.meta.url,
    ),
    configFile,
  );
  await writeFile(application.configFile, "export default {}");
  await writeFile(join(root, "tsconfig.json"), "{}");
  await writeFile(join(publicDirectory, "robots.txt"), "public");
  await writeFile(join(client, ".vite/manifest.json"), "{}");
  await writeFile(join(client, "index.js"), "bundle");
  await writeFile(
    join(server, "ssg-server.mjs"),
    [
      'import { Hono } from "hono";',
      'import { readFile } from "node:fs/promises";',
      'export default new Hono().get("/", async c => c.html(await readFile(new URL("../../content/note.md", import.meta.url), "utf8")));',
    ].join("\n"),
  );
  const appFingerprint = await computeAppFingerprint(root, configFile);
  const bundleFingerprint = await computeBundleFingerprint(
    root,
    configFile,
    appFingerprint,
  );
  const standaloneConfigFingerprint = fingerprintOutputContent("vite");
  const clientManifestFingerprint = fingerprintOutputContent("{}");
  const metadata = {
    version: 4,
    appFingerprint,
    bundleFingerprint,
    standaloneConfigFingerprint,
    clientManifestFingerprint,
    configFile,
    outputs: {},
    publicDirectory,
    publicFingerprint: await fingerprintDirectory(publicDirectory),
    finalOutputInventory: {
      ...(await fingerprintOutputDirectory(client)),
      ...(await fingerprintOutputDirectory(publicDirectory)),
    },
  };
  await writeFile(
    join(root, ".riebeckite/ssg-output-cache.json"),
    JSON.stringify(metadata),
  );
  const build = () => buildFromCachedApplication(application, client, dist);
  assert.equal(await build(), false);
  await saveStandaloneSsgBundleToCache({
    root,
    cacheKey: computeStandaloneSsgCacheKey({
      root,
      entry: defaultSsgEntry,
      bundleFingerprint,
      clientManifestFingerprint,
      configFingerprint: standaloneConfigFingerprint,
    }),
    sourceDirectory: server,
  });
  await writeFile(join(client, "index.js"), "broken");
  assert.equal(await build(), false);
  await writeFile(join(client, "index.js"), "bundle");
  await writeFile(join(root, ".env"), "VITE_TITLE=custom");
  assert.equal(await build(), false);
  await rm(join(root, ".env"));
  await writeFile(join(contentRoot, "note.md"), "edited");
  assert.equal(await build(), true);
  assert.equal(await readFile(join(dist, "index.html"), "utf8"), "edited");
  assert.equal(await readFile(join(dist, "robots.txt"), "utf8"), "public");
  assert.equal(await readFile(join(dist, "index.js"), "utf8"), "bundle");
});
