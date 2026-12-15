import type { ContentManifest } from "../types/content_manifest.js";
import type {
  ExternalDependencyFailure,
  ExternalDependencySnapshot,
} from "../types/external_dependency.js";
import type { OutputDependency } from "../types/output_dependency.js";
import type { ContentOutputDependencyResolver } from "../types/plugin.js";
import type { ContentBuildState } from "./content_build_state.js";
import type { ContentChangeSet } from "./content_change_set.js";
import { nativeEngine } from "./native_engine.js";
import {
  collectChangedContent,
  collectChangedFolders,
  collectChangedTags,
  contentRoots,
  linkTargets,
} from "./output_dependency_content.js";
import {
  changedExternalDependencies,
  changedExternalDependencyScopes,
  collectRefreshedContent,
} from "./output_dependency_external.js";
import { htmlOutputPath } from "./output_dependency_paths.js";
import { collectChangedProjections } from "./output_dependency_projection.js";
import {
  publicLocationOwners,
  withPreviousDependencies,
} from "./output_dependency_queries.js";
import {
  createContentQueryChecker,
  findChangedDerivedQuery,
  findChangedDerivedView,
  findOutputChangeReason,
} from "./output_dependency_reasons.js";
import type {
  OutputChangeReason,
  OutputChangeSet,
  OutputDescriptor,
} from "./output_dependency_types.js";
import {
  addOutput,
  compareOutput,
  contentOutput,
} from "./output_dependency_util.js";

export function determineOutputChanges(input: {
  readonly manifest: ContentManifest;
  readonly previousState: ContentBuildState | undefined;
  readonly changeSet: ContentChangeSet;
  readonly affectedContent: {
    readonly direct: ReadonlySet<string>;
    readonly dependent: ReadonlySet<string>;
  };
  readonly pluginPageOutputs?: readonly OutputDescriptor[];
  readonly contentOutputDependencies?:
    | readonly OutputDependency[]
    | ContentOutputDependencyResolver;
  readonly externalDependencies?: readonly ExternalDependencySnapshot[];
  readonly externalDependencyFailures?: readonly ExternalDependencyFailure[];
  readonly contentFingerprints?: ReadonlyMap<string, string | undefined>;
  readonly contentPathToSlug?: (path: string) => string | undefined;
}): OutputChangeSet {
  const current = buildOutputInventory(
    input.manifest,
    input.pluginPageOutputs,
    input.contentOutputDependencies,
  );
  const previous = new Map(
    (input.previousState?.outputs ?? []).map((output) => [output.path, output]),
  );
  const currentPublicLocations = publicLocationOwners(
    input.manifest.publicEntries,
  );
  const previousPublicLocations = publicLocationOwners(
    (input.previousState?.manifestEntries ?? []).filter(
      (entry) => entry.publishing.routable,
    ),
  );
  const engine = nativeEngine();
  const changedContent = engine
    ? contentRoots(input)
    : collectChangedContent(input);
  const refreshedContent = collectRefreshedContent(input);
  const changedFiles = new Set([
    ...input.changeSet.added,
    ...input.changeSet.changed,
    ...input.changeSet.removed,
  ]);
  const changedExternal = changedExternalDependencies(input);
  const changedExternalScopes = changedExternalDependencyScopes(input);
  const changedProjections = collectChangedProjections(input, changedContent);
  const affected: OutputDescriptor[] = [];
  const unchanged: OutputDescriptor[] = [];
  const reasons = new Map<string, OutputChangeReason>();
  const queryChanged = createContentQueryChecker(
    input.previousState?.manifestEntries ?? [],
    input.manifest.entries,
  );
  if (engine) {
    const prior = [...previous.values()];
    const queries = new Map<string, [boolean, readonly string[]]>();
    let needsOwners = false;
    const dependencies = new Map<string, number>();
    const lists: (readonly OutputDependency[])[] = [];
    const pack = (output: OutputDescriptor) => {
      const key = JSON.stringify(output.dependencies);
      let index = dependencies.get(key);
      if (index === undefined) {
        index = dependencies.size;
        dependencies.set(key, index);
        lists.push(output.dependencies);
      }
      return [output.kind, output.path, index];
    };
    for (const list of [current, prior]) {
      for (const output of list) {
        for (const dep of output.dependencies) {
          if (dep.type === "public-location") needsOwners = true;
          if (dep.type !== "content-query" || !queryChanged(dep)) continue;
          const key = [dep.unknown ?? false, dep.properties] as const;
          queries.set(JSON.stringify(key), [...key]);
        }
      }
    }
    const owners = (map: typeof currentPublicLocations) =>
      Object.fromEntries(Array.from(map, ([key, value]) => [key, value.slug]));
    const notes = [
      ...(input.previousState?.manifestEntries ?? []),
      ...input.manifest.entries,
    ].map((entry) => [
      entry.slug,
      entry.tags,
      changedContent.has(entry.slug) ? linkTargets(entry) : [],
    ]);
    const data = engine.outputGraph(
      JSON.stringify({
        current: current.map(pack),
        previous: prior.map(pack),
        dependencies: lists,
        changes: {
          content: [...changedContent],
          refreshed: [...refreshedContent],
          notes,
          previous_count: input.previousState?.manifestEntries?.length ?? 0,
          files: [...changedFiles],
          external: [...changedExternal],
          scopes: [...changedExternalScopes],
          projections: [...changedProjections],
          queries: [...queries.values()],
          locations: needsOwners ? owners(currentPublicLocations) : {},
          prior_locations: needsOwners ? owners(previousPublicLocations) : {},
        },
      }),
    );
    const [changed, deleted, full]: [
      [number, OutputChangeReason][],
      number[],
      boolean,
    ] = JSON.parse(data);
    const byIndex = new Map(changed);
    for (const [index, output] of current.entries()) {
      const reason = byIndex.get(index);
      if (reason) {
        affected.push(output);
        reasons.set(output.path, reason);
      } else unchanged.push(output);
    }
    const removed = new Set(deleted);
    return outputChanges(
      affected,
      unchanged,
      prior.filter((_, index) => removed.has(index)),
      reasons,
      full || (input.externalDependencyFailures?.length ?? 0) > 0,
    );
  }

  const changedTags = collectChangedTags(
    input.previousState,
    input.manifest,
    changedContent,
  );
  const changedFolders = collectChangedFolders(
    input.previousState,
    input.manifest,
    changedContent,
  );
  for (const output of current) {
    const previousOutput = previous.get(output.path);
    if (!previousOutput || output.kind !== previousOutput.kind) {
      affected.push(output);
      reasons.set(
        output.path,
        previousOutput
          ? { type: "kind-changed", previousKind: previousOutput.kind }
          : { type: "new-output" },
      );
      continue;
    }
    const reason =
      findChangedDerivedView(output, previousOutput) ??
      findChangedDerivedQuery(output, previousOutput) ??
      findOutputChangeReason(
        withPreviousDependencies(output, previousOutput),
        changedContent,
        refreshedContent,
        changedTags,
        changedFolders,
        changedFiles,
        changedExternal,
        changedExternalScopes,
        currentPublicLocations,
        previousPublicLocations,
        queryChanged,
        changedProjections,
      );
    if (reason) {
      affected.push(output);
      reasons.set(output.path, reason);
    } else {
      unchanged.push(output);
    }
  }

  const currentPaths = new Set(current.map((output) => output.path));
  const removed = [...previous.values()].filter(
    (output) => !currentPaths.has(output.path),
  );
  const fullRegenerationRequired =
    (input.externalDependencyFailures?.length ?? 0) > 0 ||
    current.some((output) =>
      output.dependencies.some((dependency) => dependency.type === "unknown"),
    );
  return outputChanges(
    affected,
    unchanged,
    removed,
    reasons,
    fullRegenerationRequired,
  );
}

function outputChanges(
  affected: OutputDescriptor[],
  unchanged: OutputDescriptor[],
  removed: OutputDescriptor[],
  reasons: Map<string, OutputChangeReason>,
  fullRegenerationRequired: boolean,
): OutputChangeSet {
  return {
    affected,
    removed: removed.sort(compareOutput),
    unchanged,
    fullRegenerationRequired,
    candidateOutputCount: affected.length + unchanged.length,
    affectedOutputCount: affected.length,
    removedOutputCount: removed.length,
    unchangedOutputCount: unchanged.length,
    reasons,
  };
}

export function buildOutputInventory(
  manifest: ContentManifest,
  pluginPageOutputs: readonly OutputDescriptor[] = [],
  contentOutputDependencies:
    | readonly OutputDependency[]
    | ContentOutputDependencyResolver = [],
): readonly OutputDescriptor[] {
  const outputs = new Map<string, OutputDescriptor>();
  for (const entry of manifest.publicEntries) {
    addOutput(
      outputs,
      contentOutput(entry, manifest, contentOutputDependencies),
    );
  }
  for (const [path, redirect] of manifest.publicRedirects) {
    const outputPath = htmlOutputPath(path);
    const existing = outputs.get(outputPath);
    if (
      existing?.kind === "content" &&
      existing.producer === `content:${redirect.slug}`
    )
      continue;
    addOutput(outputs, {
      kind: "redirect",
      path: outputPath,
      producer: `content:${redirect.slug}:redirect`,
      dependencies: [{ type: "content", slug: redirect.slug }],
    });
  }
  for (const output of pluginPageOutputs) {
    const path = htmlOutputPath(output.path);
    if (outputs.get(path)?.kind === "content") outputs.delete(path);
    addOutput(outputs, {
      ...output,
      path,
    });
  }
  for (const output of manifest.generatedOutputs) {
    addOutput(outputs, {
      kind: "generated",
      path: output.path,
      producer: `plugin:${output.owner}`,
      dependencies: output.dependencies ?? [{ type: "unknown" }],
    });
  }
  return [...outputs.values()].sort(compareOutput);
}
