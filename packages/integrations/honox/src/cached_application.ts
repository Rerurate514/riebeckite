import { randomUUID } from "node:crypto";
import { lstat, readdir, readFile, rm } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { writeApplicationStyles } from "./asset_entries.js";
import { createBuildArtifactWriter } from "./ssg/artifact_writer.js";
import { runConcurrent } from "./ssg/concurrency.js";
import { logSsgDiagnostics } from "./ssg/diagnostics.js";
import { isNotFoundError } from "./ssg/file_system.js";
import {
  computeAppFingerprint,
  computeBundleFingerprints,
  fingerprintOutputContent,
  fingerprintOutputDirectory,
  fingerprintOutputInventory,
  inventoriesEqual,
} from "./ssg/inventory.js";
import { loadOutputCacheMetadata } from "./ssg/output_cache.js";
import {
  computeStandaloneSsgCacheKey,
  restoreStandaloneSsgBundleFromCache,
} from "./ssg/standalone_cache.js";
import { resolveSsgOptions } from "./ssg.js";
import { createSsgState, generateSsg } from "./ssg_plugin.js";
import { closeSsgBundle } from "./ssg_plugin_close.js";
import type { ResolvedHonoxApplication } from "./vite_runner_helpers.js";

const scaffoldViteConfig =
  "21759e3a13f59d044610caa2ec88388d53d9956cee9dea8214976b81fe2d36f9";

async function hasKnownInputs(application: ResolvedHonoxApplication) {
  const root = application.appRoot;
  if (
    application.configRoot !== root ||
    application.configFile !== join(root, "riebeckite.config.ts") ||
    application.contentRoot !== join(root, "content") ||
    application.config.content.source ||
    application.config.plugins.some(
      (plugin) => plugin.vitePlugins && plugin.name !== "mdx",
    )
  )
    return false;
  const names = await readdir(root);
  if (
    names.some((name) =>
      /^(\.env(?:\.|$)|\.?postcss|vite\.config\.(?!ts$))/u.test(name),
    )
  )
    return false;
  const vitePath = join(root, "vite.config.ts");
  if (!(await lstat(vitePath)).isFile()) return false;
  const vite = await readFile(vitePath);
  if (fingerprintOutputContent(vite) !== scaffoldViteConfig) return false;
  const app = join(root, "app");
  const sources = [application.configFile, join(root, "tsconfig.json")];
  for (const dir of [app, application.contentRoot, join(root, "public")]) {
    if (!names.includes(dir.slice(root.length + 1))) continue;
    if (!(await lstat(dir)).isDirectory()) return false;
    for (const file of await readdir(dir, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (!file.isFile() && !file.isDirectory()) return false;
      if (
        dir === app &&
        file.isDirectory() &&
        (["dist", "node_modules"].includes(file.name) ||
          (file.name === ".riebeckite" && file.parentPath !== app))
      )
        return false;
      if (
        !file.isFile() ||
        (dir !== app &&
          !(dir === application.contentRoot && /\.mdx$/iu.test(file.name)))
      )
        continue;
      if (file.parentPath === join(app, ".riebeckite")) {
        if (!/^(?:framework|plugin|theme)-styles\.css$/u.test(file.name))
          return false;
        continue;
      }
      if (file.name.endsWith(".d.ts")) continue;
      sources.push(join(file.parentPath, file.name));
    }
  }
  let known = true;
  await runConcurrent(sources, 12, async (file) => {
    if (!known) return;
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > 1024 * 1024) {
      known = false;
      return;
    }
    const source = await readFile(file, "utf8");
    if (
      /\b(?:process|require|import\s*\.|new\s+URL|import\s*\(|url\s*\()|"(?:paths|extends|baseUrl)"\s*:|\.md\b|\b(?:import|from)\s*\/[*/]/iu.test(
        source,
      )
    )
      known = false;
    for (const match of source.matchAll(
      /(?:\bfrom|\bimport|@import)\s*["']([^"']+)["']/gu,
    )) {
      const specifier = match[1];
      if (
        /^(?:@riebeckite\/|honox?\/|hono$|virtual:riebeckite\/)/u.test(
          specifier,
        )
      )
        continue;
      if (
        !specifier.startsWith(".") ||
        /[?#%]/u.test(specifier) ||
        specifier.includes("\\") ||
        !resolve(dirname(file), specifier).startsWith(app + sep)
      )
        known = false;
    }
  });
  return known;
}

function cacheMiss(reason: string): false {
  logSsgDiagnostics(console, `application cache miss: ${reason}`);
  return false;
}

export async function buildFromCachedApplication(
  application: ResolvedHonoxApplication,
  clientDirectory: string,
  outputDirectory: string,
): Promise<boolean> {
  const root = application.appRoot;
  if (
    outputDirectory !== join(root, "dist") ||
    process.env.RIEBECKITE_SSG_SHARD ||
    process.env.RIEBECKITE_SSG_FULL_REGENERATION === "1" ||
    process.env.RIEBECKITE_DISABLE_SSR_BUNDLE_CACHE === "1" ||
    (await lstat(outputDirectory).then(
      () => true,
      (error) => !isNotFoundError(error),
    )) ||
    !(await hasKnownInputs(application).catch(() => false))
  )
    return cacheMiss("build mode, output directory, or inputs require Vite");
  const cache = await loadOutputCacheMetadata(
    join(root, ".riebeckite/ssg-output-cache.json"),
  );
  const configFile = join(root, "vite.config.ts");
  const publicDir = join(root, "public");
  if (
    !cache?.standaloneConfigFingerprint ||
    !cache.finalOutputInventory ||
    cache.configFile !== configFile ||
    cache.publicDirectory !== publicDir ||
    !cache.clientManifestFingerprint
  )
    return cacheMiss("missing or incompatible application metadata");
  const app = computeAppFingerprint(root, configFile);
  const [appFingerprint, bundle, files, publicFiles] = await Promise.all([
    app,
    app.then((fingerprint) =>
      computeBundleFingerprints(root, configFile, fingerprint),
    ),
    fingerprintOutputDirectory(clientDirectory),
    fingerprintOutputDirectory(publicDir),
  ]);
  const bundleFingerprint = bundle.bundleFingerprint;
  const inventory = Object.fromEntries(
    Object.entries(cache.finalOutputInventory).filter(
      ([path]) =>
        !Object.hasOwn(cache.outputs, path) &&
        !Object.hasOwn(publicFiles, path),
    ),
  );
  if (
    appFingerprint !== cache.appFingerprint ||
    bundleFingerprint !== cache.bundleFingerprint ||
    fingerprintOutputInventory(publicFiles) !== cache.publicFingerprint ||
    Object.entries(publicFiles).some(
      ([path, checksum]) =>
        cache.finalOutputInventory?.[path] !== checksum ||
        Object.hasOwn(cache.outputs, path),
    ) ||
    files[".vite/manifest.json"] !== cache.clientManifestFingerprint ||
    !inventoriesEqual(files, inventory)
  )
    return cacheMiss(
      "application inputs, public files, or build outputs changed",
    );
  const bundleDirectory = join(
    root,
    ".riebeckite",
    `ssg-bundle-${randomUUID()}`,
  );
  const options = resolveSsgOptions();
  const cacheKey = computeStandaloneSsgCacheKey({
    root,
    entry: options.entry,
    bundleFingerprint,
    clientManifestFingerprint: cache.clientManifestFingerprint,
    configFingerprint: cache.standaloneConfigFingerprint,
  });
  if (
    !(await restoreStandaloneSsgBundleFromCache({
      root,
      cacheKey,
      targetDirectory: bundleDirectory,
    }))
  )
    return cacheMiss("server bundle missing or invalid");
  const state = createSsgState(options);
  const outDir = join(root, ".riebeckite/build-output");
  state.resolvedConfig = {
    root,
    configFile,
    application,
    publicDir,
    mode: "production",
    build: { outDir },
    appFingerprint,
    bundleFingerprint,
    bundleConfigFingerprint: bundle.bundleConfigFingerprint,
    bundleDirectory,
    previousOutputCache: cache,
  };
  state.publicationOutputDirectory = outputDirectory;
  state.clientBuildArtifacts = {
    stagingDirectory: clientDirectory,
    paths: Object.keys(files),
    manifestFingerprint: cache.clientManifestFingerprint,
  };
  const env = process.env.NODE_ENV;
  process.env.NODE_ENV ??= "production";
  try {
    logSsgDiagnostics(console, "verified application cache hit; skipping Vite");
    await writeApplicationStyles(application.config, root);
    state.artifactWriter = await createBuildArtifactWriter({
      outputDirectory,
      stagingDirectory: outDir,
    });
    if (Object.keys(publicFiles).length)
      await state.artifactWriter.copyFrom(publicDir);
    await generateSsg(console, state, options, {});
    await closeSsgBundle(console, state);
    return true;
  } finally {
    if (env === undefined) delete process.env.NODE_ENV;
    await state.artifactWriter?.discard();
    await rm(bundleDirectory, { recursive: true, force: true });
  }
}
