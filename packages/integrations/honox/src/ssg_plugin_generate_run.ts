import { relative } from "node:path";
import { runConcurrent } from "./ssg/concurrency.js";
import { fingerprintOutputContent } from "./ssg/inventory.js";
import { resolveOutputCacheEntryPath } from "./ssg/output_cache.js";
import { prepareColdCache } from "./ssg/output_cache_entries.js";
import { runSsg } from "./ssg/runner.js";
import { measure } from "./ssg/runtime_metrics.js";
import { parseSsgShard } from "./ssg/shard.js";
import { standaloneSsgModuleUrl } from "./ssg/standalone.js";
import type { SsgGeneration } from "./ssg_plugin_generate_prepare.js";
import {
  emitGeneratedOutputs,
  outputCacheEntryFor,
} from "./ssg_plugin_helpers.js";
import type {
  RiebeckiteSsgOptions,
  SsgPluginLogger,
} from "./ssg_plugin_state.js";

export async function runSsgGeneration(
  _plugin: SsgPluginLogger,
  ctx: SsgGeneration,
  options: RiebeckiteSsgOptions,
): Promise<void> {
  const outputChangeSet = ctx.outputChangeSet;
  const previousOutputCache = ctx.previousOutputCache;
  const shard = parseSsgShard();
  let warmCache: ReturnType<typeof prepareColdCache> | undefined;
  let cacheFailed = false;
  const inspectHtml =
    process.env.RIEBECKITE_SSG_DIAGNOSTICS === "1" ||
    ctx.module.config?.plugins?.some(
      (plugin) => typeof plugin.inspectGeneratedHtml === "function",
    );
  const result = await measure(ctx.timingsMs, "toSSG", () =>
    runSsg({
      app: ctx.app,
      bundleUrl:
        (ctx.canUseIncremental
          ? (outputChangeSet?.affected.length ?? 0)
          : ctx.inventoryPaths.size) >= 128
          ? standaloneSsgModuleUrl(ctx.bundleDirectory)
          : undefined,
      outDir: ctx.outDir,
      incremental: ctx.canUseIncremental,
      plugins: options.plugins,
      extensionMap: options.extensionMap,
      ...(options.concurrency === undefined
        ? {}
        : { concurrency: options.concurrency }),
      htmlAsBytes: !inspectHtml,
      write: async (filePath, data, htmlBytes) => {
        const fileName = relative(ctx.outDir, filePath).replaceAll("\\", "/");
        if (!ctx.inventoryPaths.has(fileName)) {
          ctx.honoStaticRoutePaths.add(fileName);
        }
        if (ctx.siteOwnedOutputPaths.has(fileName)) {
          ctx.shadowedOutputs.add(fileName);
          return;
        }
        if (ctx.canUseIncremental && ctx.reusablePaths.has(fileName)) {
          return;
        }
        if (
          fileName.endsWith(".html") &&
          (typeof data === "string" || htmlBytes)
        ) {
          ctx.metrics.renderedOutputCount += 1;
          ctx.metrics.renderedRouteCount += 1;
          ctx.metrics.htmlOutputCount += 1;
          if (inspectHtml && typeof data === "string")
            ctx.generatedHtml.push({ path: fileName, html: data });
        } else {
          ctx.metrics.assetOutputCount += 1;
        }
        if (!ctx.artifactWriter) {
          throw new Error(
            "Riebeckite SSG artifact writer was not initialized.",
          );
        }
        const writer = ctx.artifactWriter;
        const bytes = typeof data === "string" ? Buffer.from(data) : data;
        await measure(ctx.timingsMs, "outputWrite", () =>
          writer.write(fileName, bytes),
        );
        const checksum = fingerprintOutputContent(bytes);
        ctx.outputChecksums.set(fileName, checksum);
        ctx.metrics.emittedOutputCount += 1;
        let entry = outputCacheEntryFor(
          previousOutputCache,
          fileName,
          checksum,
        );
        if (!previousOutputCache && !shard && !cacheFailed && htmlBytes) {
          try {
            warmCache ??= prepareColdCache(ctx.outputCachePath);
            const copy = await warmCache;
            if (copy) entry = await copy(filePath, fileName, checksum);
          } catch (error) {
            if (!cacheFailed)
              _plugin.warn(
                `SSG cache copy deferred until publication: ${String(error)}`,
              );
            cacheFailed = true;
          }
        }
        ctx.nextOutputCache.outputs[fileName] = entry;
      },
    }),
  );
  ctx.metrics.enumeratedRouteCount = result.files.length;
  if (!result.success) throw result.error;
  ctx.metrics.processedContentCount =
    ctx.module.content?.getProcessedContentCount() ?? 0;
  ctx.metrics.reusedContentCount =
    ctx.module.content?.getReusedContentCount() ?? 0;
  const manifestHookMetrics = ctx.module.content?.getManifestHookMetrics();
  ctx.metrics.manifestHooksExecuted =
    manifestHookMetrics?.manifestHooksExecuted ?? 0;
  ctx.metrics.manifestHooksReused =
    manifestHookMetrics?.manifestHooksReused ?? 0;
  ctx.metrics.manifestHookCacheHit =
    manifestHookMetrics?.manifestHookCacheHit ?? 0;
  ctx.metrics.manifestHookCacheMiss =
    manifestHookMetrics?.manifestHookCacheMiss ?? 0;
  ctx.metrics.manifestHookDurationMs =
    manifestHookMetrics?.manifestHookDurationMs ?? 0;
  ctx.metrics.manifestHookPlugins = manifestHookMetrics?.byPlugin ?? {};

  const emittedGeneratedOutputCount =
    shard && shard.index > 1
      ? 0
      : await measure(ctx.timingsMs, "generatedOutputs", () =>
          emitGeneratedOutputs(
            ctx.module,
            async (asset) => {
              if (!ctx.artifactWriter) {
                throw new Error(
                  "Riebeckite SSG artifact writer was not initialized.",
                );
              }
              const writer = ctx.artifactWriter;
              await measure(ctx.timingsMs, "outputWrite", () =>
                writer.write(asset.fileName, asset.source),
              );
              const checksum = fingerprintOutputContent(asset.source);
              ctx.outputChecksums.set(asset.fileName, checksum);
              ctx.metrics.emittedOutputCount += 1;
              ctx.nextOutputCache.outputs[asset.fileName] = outputCacheEntryFor(
                previousOutputCache,
                asset.fileName,
                checksum,
              );
            },
            ctx.canUseIncremental
              ? new Set(
                  (outputChangeSet?.affected ?? [])
                    .filter((output) => output.kind === "generated")
                    .map((output) => output.path),
                )
              : undefined,
            ctx.siteOwnedOutputPaths,
            (path) => ctx.shadowedOutputs.add(path),
          ),
        );
  if (!outputChangeSet)
    ctx.metrics.candidateOutputCount =
      result.files.length + emittedGeneratedOutputCount;
  if (ctx.canUseIncremental && outputChangeSet && previousOutputCache) {
    await measure(ctx.timingsMs, "unchangedOutputReuse", async () => {
      if (!ctx.artifactWriter) {
        throw new Error("Riebeckite SSG artifact writer was not initialized.");
      }
      const writer = ctx.artifactWriter;
      const reusableOutputs = outputChangeSet.unchanged.filter((output) => {
        if (ctx.siteOwnedOutputPaths.has(output.path)) {
          ctx.shadowedOutputs.add(output.path);
          return false;
        }
        return previousOutputCache.outputs[output.path] !== undefined;
      });
      await runConcurrent(reusableOutputs, 24, async (output) => {
        const outputPath = output.path;
        const cached = previousOutputCache.outputs[outputPath];
        if (!cached) return;
        await measure(ctx.timingsMs, "outputWrite", () =>
          writer.copyFileFrom(
            resolveOutputCacheEntryPath(ctx.outputCachePath, cached),
            outputPath,
          ),
        );
        ctx.outputChecksums.set(outputPath, cached.checksum);
        ctx.metrics.emittedOutputCount += 1;
        ctx.metrics.reusedOutputCount += 1;
        ctx.nextOutputCache.outputs[outputPath] = cached;
      });
    });
  }
  if (outputChangeSet && outputChangeSet.removed.length > 0) {
    if (!ctx.artifactWriter) {
      throw new Error("Riebeckite SSG artifact writer was not initialized.");
    }
    const writer = ctx.artifactWriter;
    const removable = outputChangeSet.removed.filter(
      (output) => !ctx.siteOwnedOutputPaths.has(output.path),
    );
    await runConcurrent(removable, 24, async (output) => {
      await writer.remove(output.path);
      ctx.metrics.deletedOutputCount += 1;
    });
  }
}
