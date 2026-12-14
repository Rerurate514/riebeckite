import { existsSync } from "node:fs";
import path from "node:path";
import type { Observability, OutputChangeSet } from "@riebeckite/core";
import { ConsoleLogger, ContentManager, NoopTracer } from "@riebeckite/core";
import type {
  NoChangeFastPathOutputMetrics,
  SsgShardSpec,
} from "@riebeckite/honox";
import {
  buildHonoxApplication,
  createNoChangeFastPathOutputMetrics,
  fingerprintDirectory,
  mergeSsgShardDirectories,
  parseSsgShard,
  verifyNoChangeFastPath,
} from "@riebeckite/honox";
import type { RiebeckiteProject } from "../application_root.js";
import {
  clearBuildOutputMarker,
  readBuildOutputMarker,
  writeBuildOutputMarker,
} from "../build_output.js";
import { resolveProjectContentSource } from "../content_source.js";
import { loadProjectConfig } from "../load_config.js";
import { FastPathSpanCollector } from "./fast_path_metrics.js";

function formatDuration(durationMs: number): string {
  if (durationMs < 1_000) return `${Math.round(durationMs)}ms`;
  return `${(durationMs / 1_000).toFixed(2)}s`;
}

const contentTimingSpans: readonly (readonly [string, string])[] = [
  ["content.scan", "scan"],
  ["content.process", "process"],
  ["content.markdown", "markdown"],
  ["content.manifest", "manifest"],
  ["content.graph", "graph"],
];

function contentProcessingSummary(collector: FastPathSpanCollector): string {
  const total = formatDuration(collector.durationMs("content.build"));
  const parts = contentTimingSpans
    .map(([span, label]) => {
      const duration = collector.durationMs(span);
      if (duration <= 0) return undefined;
      const calls = collector.calls(span);
      const suffix = calls > 1 ? ` cumulative (${calls} calls)` : "";
      return `${label} ${formatDuration(duration)}${suffix}`;
    })
    .filter((part): part is string => part !== undefined);
  return parts.length === 0
    ? `Content processing: ${total}`
    : `Content processing: ${total} (inclusive: ${parts.join(" · ")})`;
}

export async function runBuild(
  project: RiebeckiteProject,
  options: {
    full: boolean;
    shard?: string;
    mergeShards?: readonly string[];
    observability?: Observability;
    publishingBuildTime?: Date | string;
  },
): Promise<void> {
  const baseObservability = options.observability ?? {
    logger: new ConsoleLogger(),
    tracer: new NoopTracer(),
  };
  const spanCollector = new FastPathSpanCollector(baseObservability.tracer);
  const observability: Observability = {
    logger: baseObservability.logger,
    tracer: spanCollector,
  };
  const outputDirectory =
    project.config.outputDirectory ?? path.join(project.appRoot, "dist");
  const startedAt = performance.now();

  if (options.mergeShards && options.mergeShards.length > 0) {
    await runShardMerge(
      project,
      options.mergeShards,
      outputDirectory,
      observability,
      startedAt,
    );
    return;
  }

  const parsedShard = parseSsgShard(options.shard);
  await observability.tracer.span("build.total", {}, async () => {
    const fastPathUsed = await tryNoChangeFastPath(
      project,
      outputDirectory,
      options,
      parsedShard,
      observability,
      spanCollector,
    );
    if (fastPathUsed) {
      observability.logger.info(contentProcessingSummary(spanCollector));
      observability.logger.info("No-change fast path: Vite and SSG skipped.");
      return;
    }

    await executeHonoxBuild(
      project,
      outputDirectory,
      options.full,
      parsedShard,
      observability,
    );
  });
  observability.logger.info(
    `Build complete in ${formatDuration(performance.now() - startedAt)}`,
  );
}

async function runShardMerge(
  project: RiebeckiteProject,
  shardDirectories: readonly string[],
  outputDirectory: string,
  observability: Observability,
  startedAt: number,
): Promise<void> {
  const merged = await mergeSsgShardDirectories({
    shardDirectories,
    outputDirectory,
  });
  const artifactFingerprint = await fingerprintDirectory(outputDirectory);
  const existingMarker = await readBuildOutputMarker(project);
  await writeBuildOutputMarker(project, {
    completedAt: new Date(),
    artifactFingerprint,
    ...(existingMarker?.publicationFingerprint === undefined
      ? {}
      : { publicationFingerprint: existingMarker.publicationFingerprint }),
  });
  observability.logger.info(
    `Merged ${merged.shardCount} shards (${merged.mergedFileCount} files) in ${formatDuration(performance.now() - startedAt)}`,
  );
}

async function tryNoChangeFastPath(
  project: RiebeckiteProject,
  outputDirectory: string,
  options: { full: boolean; publishingBuildTime?: Date | string },
  parsedShard: SsgShardSpec | undefined,
  observability: Observability,
  spanCollector: FastPathSpanCollector,
): Promise<boolean> {
  const config = await loadProjectConfig(project);
  const outputMetrics = createNoChangeFastPathOutputMetrics();
  const content = new ContentManager(
    resolveProjectContentSource(config, project),
    config.content.exclude,
    {
      config,
      observability,
      commitBuildState: false,
      ...(options.publishingBuildTime === undefined
        ? {}
        : { publishingBuildTime: options.publishingBuildTime }),
    },
  );
  const rssBeforeBytes = process.memoryUsage().rss;
  const decisionStartedAt = performance.now();
  let pluginValidationDurationMs = 0;

  try {
    return await observability.tracer.span("content.build", {}, async () => {
      let outputChangeSet: OutputChangeSet | undefined;
      let pluginBlockReason: string | undefined;
      if (!options.full && !parsedShard && !existsSync(outputDirectory)) {
        pluginBlockReason = "output-inventory-mismatch";
      } else if (!options.full && !parsedShard) {
        const plan = await content.getBuildPlan({ incremental: true });
        if (plan.reusableOutputs) {
          outputChangeSet = await content.getOutputChangeSet({
            incremental: true,
          });
          const pluginValidationStartedAt = performance.now();
          try {
            pluginBlockReason = await content.getNoChangeFastPathBlockReason({
              incremental: true,
            });
          } finally {
            pluginValidationDurationMs =
              performance.now() - pluginValidationStartedAt;
          }
        } else {
          pluginBlockReason = "content-or-output-changed";
        }
      }
      const fastPath = parsedShard
        ? { eligible: false, used: false, blockReason: "sharded-build" }
        : await evaluateNoChangeFastPath(
            project,
            outputChangeSet,
            pluginBlockReason,
            outputMetrics,
          );
      const rssAfterBytes = process.memoryUsage().rss;
      observability.tracer.event("build.fast-path", {
        fastPathEligible: fastPath.eligible,
        fastPathUsed: fastPath.used,
        fastPathBlockReason: fastPath.blockReason ?? "",
        fastPathDecisionDurationMs: performance.now() - decisionStartedAt,
        viteStartupSkipped: fastPath.used,
        ssgSkipped: fastPath.used,
        buildStateReadDurationMs: spanCollector.durationMs(
          "content.build-state.load",
        ),
        contentPlanDurationMs: spanCollector.planDurationMs(),
        externalDependencyDurationMs: spanCollector.durationMs(
          "external.dependencies.resolve",
        ),
        pluginValidationDurationMs,
        outputInventoryValidationDurationMs:
          outputMetrics.outputInventoryValidationDurationMs,
        outputHashValidationDurationMs:
          outputMetrics.outputHashValidationDurationMs,
        outputFilesHashed: outputMetrics.outputFilesHashed,
        outputBytesHashed: outputMetrics.outputBytesHashed,
        rssBeforeBytes,
        rssAfterBytes,
        peakRssBytes: Math.max(rssBeforeBytes, rssAfterBytes),
      });
      return fastPath.used;
    });
  } finally {
    await content.dispose();
  }
}

async function executeHonoxBuild(
  project: RiebeckiteProject,
  outputDirectory: string,
  full: boolean,
  parsedShard: SsgShardSpec | undefined,
  observability: Observability,
): Promise<void> {
  await clearBuildOutputMarker(project);
  const previousShardEnv = process.env.RIEBECKITE_SSG_SHARD;
  const previousFullEnv = process.env.RIEBECKITE_SSG_FULL_REGENERATION;
  if (parsedShard) {
    process.env.RIEBECKITE_SSG_SHARD = `${parsedShard.index}/${parsedShard.total}`;
  }
  if (full) {
    process.env.RIEBECKITE_SSG_FULL_REGENERATION = "1";
  }
  try {
    await buildHonoxApplication({
      root: project.appRoot,
      tracer: observability.tracer,
      reuseClientBuild: !full,
      application:
        full || parsedShard
          ? undefined
          : {
              config: project.config,
              configRoot: project.configRoot,
              configFile: project.configPath,
              contentRoot: project.contentRoot,
              appRoot: project.appRoot,
            },
      outputDirectory,
    });
  } finally {
    restoreEnv("RIEBECKITE_SSG_SHARD", previousShardEnv, Boolean(parsedShard));
    restoreEnv("RIEBECKITE_SSG_FULL_REGENERATION", previousFullEnv, full);
  }
  if (!parsedShard) {
    const buildOutputMarker = await readBuildOutputMarker(project);
    if (!buildOutputMarker?.artifactFingerprint) {
      await writeBuildOutputMarker(project, {
        completedAt: new Date(),
        artifactFingerprint: await fingerprintDirectory(outputDirectory),
      });
    }
  }
}

function restoreEnv(
  name: string,
  previous: string | undefined,
  modified: boolean,
): void {
  if (!modified) return;
  if (previous === undefined) delete process.env[name];
  else process.env[name] = previous;
}

async function evaluateNoChangeFastPath(
  project: RiebeckiteProject,
  outputChangeSet: OutputChangeSet | undefined,
  pluginBlockReason: string | undefined,
  outputMetrics: NoChangeFastPathOutputMetrics,
): Promise<{
  readonly eligible: boolean;
  readonly used: boolean;
  readonly blockReason?: string;
}> {
  if (!outputChangeSet) {
    return {
      eligible: false,
      used: false,
      blockReason: pluginBlockReason ?? "full-build-requested",
    };
  }
  if (outputChangeSet.fullRegenerationRequired) {
    return {
      eligible: false,
      used: false,
      blockReason: "unsafe-output-dependency",
    };
  }
  if (
    outputChangeSet.affected.length > 0 ||
    outputChangeSet.removed.length > 0
  ) {
    return {
      eligible: false,
      used: false,
      blockReason: "content-or-output-changed",
    };
  }
  if (pluginBlockReason) {
    return { eligible: false, used: false, blockReason: pluginBlockReason };
  }
  const verification = await verifyNoChangeFastPath({
    root: project.appRoot,
    outputDirectory:
      project.config.outputDirectory ?? `${project.appRoot}/dist`,
    expectedOutputPaths: outputChangeSet.unchanged.map((output) => output.path),
    metrics: outputMetrics,
  });
  return {
    eligible: verification.used,
    used: verification.used,
    blockReason: verification.blockReason,
  };
}
