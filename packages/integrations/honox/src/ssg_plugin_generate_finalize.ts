import {
  inspectGeneratedHtmlPages,
  logGeneratedHtmlAssetDiagnostics,
} from "./ssg/diagnostics.js";
import type { SsgGeneration } from "./ssg_plugin_generate_prepare.js";
import type { SsgPluginLogger, SsgPluginState } from "./ssg_plugin_state.js";

export async function finalizeSsgGeneration(
  plugin: SsgPluginLogger,
  ctx: SsgGeneration,
  state: SsgPluginState,
): Promise<void> {
  const {
    publicationFingerprint: fingerprintPublication,
    publicationEntriesFromManifest,
    publicationRedirectsFromManifest,
    publicationOutputsFromManifest,
  } = await import("@riebeckite/core");
  ctx.metrics.shadowedOutputCount = ctx.shadowedOutputs.size;
  if (ctx.shadowedOutputs.size > 0) {
    plugin.warn(
      `Site public assets take precedence over generated outputs: ${[
        ...ctx.shadowedOutputs,
      ]
        .sort()
        .join(", ")}`,
    );
  }
  ctx.metrics.cacheEntriesSerialized = Object.keys(
    ctx.nextOutputCache.outputs,
  ).length;
  const manifest = await ctx.module.content?.getManifest();
  const publicationEntries = manifest
    ? publicationEntriesFromManifest(manifest)
    : undefined;
  const publicationRedirects = manifest
    ? publicationRedirectsFromManifest(manifest)
    : undefined;
  const publicationOutputs = manifest
    ? publicationOutputsFromManifest(manifest)
    : undefined;
  const publicationFingerprint =
    publicationEntries && publicationRedirects && publicationOutputs
      ? fingerprintPublication(
          publicationEntries,
          publicationRedirects,
          publicationOutputs,
        )
      : undefined;
  state.pendingOutputCache = {
    path: ctx.outputCachePath,
    state: ctx.nextOutputCache,
    metrics: ctx.metrics,
    timingsMs: ctx.timingsMs,
    outDir: ctx.outDir,
    publicDir: ctx.config.publicDir,
    configFile: ctx.config.configFile,
    ...(publicationFingerprint === undefined ? {} : { publicationFingerprint }),
    ...(publicationEntries && publicationRedirects && publicationOutputs
      ? {
          publicationSnapshot: {
            entries: publicationEntries,
            redirects: publicationRedirects,
            outputs: publicationOutputs,
          },
        }
      : {}),
    outputPlanInput: {
      inventory: ctx.inventory,
      affectedPaths: new Set(
        (ctx.outputChangeSet?.affected ?? []).map((output) => output.path),
      ),
      removed: ctx.outputChangeSet?.removed ?? [],
      cacheAvailable: ctx.canUseIncremental,
      honoStaticRoutePaths: ctx.honoStaticRoutePaths,
      viteClientAssetPaths: new Set(ctx.viteClientAssetPaths),
      sitePublicAssetPaths: ctx.siteOwnedOutputPaths,
    },
    provenance: ctx.module.content?.getProvenance(),
    content: ctx.module.content,
    reusablePaths: new Set(
      [...ctx.reusablePaths].filter(
        (path) => !ctx.siteOwnedOutputPaths.has(path),
      ),
    ),
  };
  plugin.info(
    `SSG outputs: ${ctx.metrics.renderedOutputCount} rendered · ${ctx.metrics.reusedOutputCount} reused · ${ctx.metrics.deletedOutputCount} removed`,
  );
  const generatedHtmlDiagnostics = inspectGeneratedHtmlPages(
    ctx.module,
    ctx.generatedHtml,
    {
      warn: (message) => plugin.warn(message),
      info: (message) => plugin.info(message),
    },
  );
  ctx.module.content?.recordFinalHtmlDiagnostics?.(generatedHtmlDiagnostics);
  logGeneratedHtmlAssetDiagnostics(plugin, ctx.generatedHtml);
}
