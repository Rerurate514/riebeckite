import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { collectSiteOwnedOutputPaths } from "./content_assets.js";
import {
  collectBuildOutputPaths,
  restoreClientBuildArtifacts,
} from "./ssg/build_output.js";
import { formatSsrNoExternal, logSsgDiagnostics } from "./ssg/diagnostics.js";
import {
  computeAppFingerprint,
  computeBundleFingerprints,
} from "./ssg/inventory.js";
import {
  decideOutputCacheRejection,
  loadOutputCacheMetadata,
  type OutputCacheState,
  validateOutputCache,
} from "./ssg/output_cache.js";
import { measure } from "./ssg/runtime_metrics.js";
import {
  importStandaloneSsgBundle,
  loadStandaloneSsgBundle,
} from "./ssg/standalone.js";
import {
  computeStandaloneSsgCacheKey,
  standaloneConfigFingerprint,
} from "./ssg/standalone_cache.js";
import type {
  OutputCacheDecision,
  SsgOutputChangeSet,
  SsgOutputMetrics,
} from "./ssg/types.js";
import {
  findBuildOutputSiteCollisions,
  isDirectory,
  removeVirtualEntryChunk,
} from "./ssg_plugin_helpers.js";
import type { SsgPluginLogger, SsgPluginState } from "./ssg_plugin_state.js";

export async function prepareSsgGeneration(
  plugin: SsgPluginLogger,
  state: SsgPluginState,
  bundle: Record<
    string,
    { type: string; fileName: string; moduleIds?: string[] }
  >,
) {
  const config = state.resolvedConfig;
  if (!config)
    throw new Error("Riebeckite SSG could not resolve the Vite configuration.");
  const restored = "plugins" in config ? undefined : config;
  const timingsMs: Record<string, number> | undefined = process.env
    .RIEBECKITE_SSG_METRICS_FILE
    ? {}
    : undefined;
  if (timingsMs && state.viteBuildStartedAt !== undefined)
    timingsMs.viteBuildToGenerate =
      performance.now() - state.viteBuildStartedAt;
  const outDir = resolve(config.root, config.build.outDir);
  let viteClientAssetPaths: string[] = [];
  removeVirtualEntryChunk(bundle, state.resolvedVirtualId);
  const bundleDirectory =
    restored?.bundleDirectory ??
    join(config.root, ".riebeckite", `ssg-bundle-${randomUUID()}`);

  await restoreClientBuildArtifacts(outDir, state.clientBuildArtifacts);
  viteClientAssetPaths = await collectBuildOutputPaths(outDir);
  logSsgDiagnostics(
    plugin,
    `SSR noExternal=${formatSsrNoExternal()} · client manifest ${state.clientBuildArtifacts ? "restored" : "not found"}`,
  );
  const appFingerprint =
    restored?.appFingerprint ??
    (await measure(timingsMs, "appFingerprint", () =>
      computeAppFingerprint(config.root, config.configFile),
    ));
  const { bundleFingerprint, bundleConfigFingerprint } =
    restored ??
    (await measure(timingsMs, "bundleFingerprint", () =>
      computeBundleFingerprints(config.root, config.configFile, appFingerprint),
    ));
  const configFingerprint =
    "plugins" in config
      ? standaloneConfigFingerprint(config)
      : config.previousOutputCache.standaloneConfigFingerprint;
  const standaloneCacheKey = computeStandaloneSsgCacheKey({
    root: config.root,
    entry: state.entry,
    bundleFingerprint,
    clientManifestFingerprint: state.clientBuildArtifacts?.manifestFingerprint,
    configFingerprint,
  });
  const { app, module } = await measure(timingsMs, "ssrModuleLoad", () =>
    "plugins" in config
      ? loadStandaloneSsgBundle({
          root: config.root,
          entry: state.entry,
          outputDirectory: bundleDirectory,
          clientOutputDirectory: outDir,
          cacheKey: standaloneCacheKey,
          timingsMs,
          config,
        })
      : importStandaloneSsgBundle(bundleDirectory, state.entry),
  );

  const outputCachePath = join(
    config.root,
    ".riebeckite",
    "ssg-output-cache.json",
  );
  const warn = (message: string) => plugin.warn(message);
  let previousOutputCache:
    | (OutputCacheState & { fileSizeBytes?: number })
    | undefined =
    restored?.previousOutputCache ??
    (await loadOutputCacheMetadata(outputCachePath, timingsMs, warn));
  const appFingerprintMatch =
    previousOutputCache?.appFingerprint === appFingerprint &&
    previousOutputCache.bundleConfigFingerprint === bundleConfigFingerprint;
  const clientManifestFingerprintMatch =
    previousOutputCache?.clientManifestFingerprint ===
    state.clientBuildArtifacts?.manifestFingerprint;
  const [outputChangeSet, validated, siteOwnedOutputPaths] = await Promise.all([
    measure<SsgOutputChangeSet | undefined>(
      timingsMs,
      "outputDependencyResolution",
      async () => module.content?.getOutputChangeSet(),
    ),
    process.env.GITHUB_ACTIONS === "true" &&
    previousOutputCache &&
    appFingerprintMatch &&
    clientManifestFingerprintMatch
      ? validateOutputCache(
          previousOutputCache,
          outputCachePath,
          timingsMs,
          warn,
        )
      : undefined,
    measure(timingsMs, "siteOwnedOutputs", () =>
      collectSiteOwnedOutputPaths(config.publicDir),
    ),
  ]);
  const previousOutputDirectory = state.publicationOutputDirectory;
  if (
    !state.clientBuildArtifacts &&
    state.artifactWriter &&
    previousOutputDirectory &&
    (await isDirectory(previousOutputDirectory))
  ) {
    await state.artifactWriter.copyFrom(previousOutputDirectory);
  }
  viteClientAssetPaths = [
    ...new Set([...viteClientAssetPaths, ...Object.keys(bundle)]),
  ]
    .filter((outputPath) => !siteOwnedOutputPaths.has(outputPath))
    .sort();
  const siteOutputCollisions = findBuildOutputSiteCollisions(
    Object.keys(bundle),
    siteOwnedOutputPaths,
  );
  if (siteOutputCollisions.length > 0) {
    plugin.warn(
      `Build outputs take precedence over site public assets: ${siteOutputCollisions.join(", ")}`,
    );
  }
  const uncoveredUnchangedCount = outputChangeSet
    ? outputChangeSet.unchanged.filter(
        (output) =>
          !siteOwnedOutputPaths.has(output.path) &&
          !previousOutputCache?.outputs[output.path],
      ).length
    : 0;
  let outputCacheDecision: OutputCacheDecision = {
    changeSetPresent: outputChangeSet !== undefined,
    changeSetRequiresFullRegeneration:
      outputChangeSet?.fullRegenerationRequired ?? true,
    outputCacheLoaded: previousOutputCache !== undefined,
    appFingerprintMatch,
    clientManifestFingerprintMatch,
    uncoveredUnchangedCount,
  };
  let outputCacheRejectionReason =
    decideOutputCacheRejection(outputCacheDecision);
  if (
    outputCacheRejectionReason === undefined &&
    previousOutputCache &&
    !(
      validated ??
      (await validateOutputCache(
        previousOutputCache,
        outputCachePath,
        timingsMs,
        warn,
      ))
    )
  ) {
    previousOutputCache = undefined;
    outputCacheDecision = {
      ...outputCacheDecision,
      outputCacheLoaded: false,
    };
    outputCacheRejectionReason =
      decideOutputCacheRejection(outputCacheDecision);
  }
  const canUseIncremental = outputCacheRejectionReason === undefined;
  const reusablePaths = new Set<string>(
    canUseIncremental
      ? (outputChangeSet?.unchanged ?? []).map((output) => output.path)
      : [],
  );
  const inventory = [
    ...(outputChangeSet?.affected ?? []),
    ...(outputChangeSet?.unchanged ?? []),
  ];
  const inventoryPaths = new Set(inventory.map((output) => output.path));
  const honoStaticRoutePaths = new Set<string>();
  logSsgDiagnostics(
    plugin,
    `output cache ${canUseIncremental ? "hit" : `miss (${outputCacheRejectionReason})`} · ${reusablePaths.size} reusable outputs`,
  );
  const shadowedOutputs = new Set<string>();
  const skippedRouteCount = canUseIncremental
    ? (outputChangeSet?.unchanged ?? []).filter(
        (output) => output.kind !== "generated",
      ).length
    : 0;
  const generatedHtml: { path: string; html: string }[] = [];
  const nextOutputCache: OutputCacheState = {
    version: 4,
    standaloneConfigFingerprint: configFingerprint,
    appFingerprint,
    bundleFingerprint,
    bundleConfigFingerprint,
    clientManifestFingerprint: state.clientBuildArtifacts?.manifestFingerprint,
    outputs: {},
    configFile: config.configFile,
  };
  const metrics: SsgOutputMetrics = {
    processedContentCount: 0,
    reusedContentCount: 0,
    candidateOutputCount: outputChangeSet?.candidateOutputCount ?? 0,
    affectedOutputCount: outputChangeSet?.affectedOutputCount ?? 0,
    removedOutputCount: outputChangeSet?.removedOutputCount ?? 0,
    unchangedOutputCount: outputChangeSet?.unchangedOutputCount ?? 0,
    renderedOutputCount: 0,
    emittedOutputCount: 0,
    reusedOutputCount: 0,
    deletedOutputCount: 0,
    shadowedOutputCount: 0,
    fullRegenerationRequired: !canUseIncremental,
    htmlOutputCount: 0,
    assetOutputCount: 0,
    cacheFileSizeBytes: previousOutputCache?.fileSizeBytes ?? null,
    cacheEntriesRead: previousOutputCache
      ? Object.keys(previousOutputCache.outputs).length
      : 0,
    cacheEntriesSerialized: 0,
    enumeratedRouteCount: 0,
    renderedRouteCount: 0,
    skippedRouteCount,
    manifestHooksExecuted: 0,
    manifestHooksReused: 0,
    manifestHookCacheHit: 0,
    manifestHookCacheMiss: 0,
    manifestHookDurationMs: 0,
    manifestHookPlugins: {},
    plannedOutputCount: 0,
    actualOutputCount: 0,
    matchedOutputCount: 0,
    missingInPlanCount: 0,
    missingInDistCount: 0,
    unknownOutputCount: 0,
    ownerConflictCount: 0,
    publicationViolationCount: 0,
    plannedGenerateOutputCount: 0,
    plannedReuseOutputCount: 0,
    plannedRemoveOutputCount: 0,
    plannedUnknownOutputCount: 0,
    outputPlanMemoryDeltaBytes: 0,
    outputCacheDecision,
    outputCacheRejectionReason: outputCacheRejectionReason ?? null,
    timingsMs: timingsMs ?? {},
  };
  return {
    config,
    timingsMs,
    outDir,
    viteClientAssetPaths,
    bundleDirectory,
    app,
    module,
    outputChangeSet,
    appFingerprint,
    bundleFingerprint,
    outputCachePath,
    previousOutputCache,
    siteOwnedOutputPaths,
    outputCacheDecision,
    outputCacheRejectionReason,
    canUseIncremental,
    reusablePaths,
    inventory,
    inventoryPaths,
    honoStaticRoutePaths,
    shadowedOutputs,
    skippedRouteCount,
    generatedHtml,
    nextOutputCache,
    metrics,
    artifactWriter: state.artifactWriter,
    outputChecksums: state.outputChecksums,
  };
}

export type SsgGeneration = Awaited<ReturnType<typeof prepareSsgGeneration>>;
