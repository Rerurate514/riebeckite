import type {
  ContentBuildDependency,
  ContentBuildState,
} from "./content_build_state.js";
import type { ContentChangeSet } from "./content_change_set.js";
import { hasNativeContent, nativeDependents } from "./native_content.js";

type AffectedContent = {
  readonly direct: ReadonlySet<string>;
  readonly dependent: ReadonlySet<string>;
};

export type ContentPathResolver = {
  readonly isContentPath: (path: string) => boolean;
  readonly toSlug: (path: string) => string | undefined;
};

export const markdownPathResolver: ContentPathResolver = {
  isContentPath: (path) => path.toLowerCase().endsWith(".md"),
  toSlug: (path) => path.replace(/\.md$/i, ""),
};

export function determineAffectedContent(
  changeSet: ContentChangeSet,
  previousState: ContentBuildState | undefined,
  currentPaths: readonly string[],
  currentContentIndex: ReadonlyMap<string, string>,
  pathResolver: ContentPathResolver = markdownPathResolver,
): AffectedContent {
  const changedPaths = [
    ...changeSet.added,
    ...changeSet.changed,
    ...changeSet.removed,
  ];
  const direct = new Set(
    changedPaths.flatMap((path) => {
      const slug = pathResolver.toSlug(path);
      return pathResolver.isContentPath(path) && slug !== undefined
        ? [slug]
        : [];
    }),
  );
  const dependent = new Set<string>();

  if (!previousState) {
    addAllNotes(direct, currentPaths, undefined, pathResolver);
    return { direct, dependent };
  }

  if (changeSet.added.length > 0 || changeSet.removed.length > 0) {
    const changedIndexKeys = findChangedIndexKeys(
      previousState.contentIndex,
      currentContentIndex,
    );
    for (const [path, entry] of Object.entries(previousState.entries)) {
      const slug = pathResolver.toSlug(path);
      if (!pathResolver.isContentPath(path) || slug === undefined) continue;
      if (direct.has(slug) || dependent.has(slug)) continue;
      if (!entry.linkTargets?.some((target) => changedIndexKeys.has(target))) {
        continue;
      }
      dependent.add(slug);
    }
  }

  const pending = changedPaths.map((path) => toDependency(path, pathResolver));
  if (pending.length === 0) return { direct, dependent };
  const entries = Object.entries(previousState.entries);
  if (entries.length >= 512 && hasNativeContent()) {
    const resolved = traverseGraph(
      entries,
      pathResolver,
      pending,
      direct,
      dependent,
    );
    if (resolved) return { direct, dependent };
  }
  const dependentsByDependency = buildDependentsByDependency(
    entries,
    pathResolver,
  );
  const seen = new Set(pending.map(dependencyKey));
  while (pending.length > 0) {
    const changed = pending.pop();
    if (changed === undefined) continue;

    for (const slug of dependentsByDependency.get(dependencyKey(changed)) ??
      []) {
      if (direct.has(slug) || dependent.has(slug)) continue;
      dependent.add(slug);
      const dependency = { kind: "content" as const, id: slug };
      if (!seen.has(dependencyKey(dependency))) {
        seen.add(dependencyKey(dependency));
        pending.push(dependency);
      }
    }
  }

  return { direct, dependent };
}

function findChangedIndexKeys(
  previousIndex: Readonly<Record<string, string>>,
  currentIndex: ReadonlyMap<string, string>,
): Set<string> {
  const changed = new Set<string>();
  for (const [key, previousValue] of Object.entries(previousIndex)) {
    if (currentIndex.get(key) !== previousValue) changed.add(key);
  }
  for (const key of currentIndex.keys()) {
    if (!(key in previousIndex)) changed.add(key);
  }
  return changed;
}

function addAllNotes(
  target: Set<string>,
  currentPaths: readonly string[],
  exclude?: ReadonlySet<string>,
  pathResolver: ContentPathResolver = markdownPathResolver,
): void {
  for (const path of currentPaths) {
    const slug = pathResolver.toSlug(path);
    if (!pathResolver.isContentPath(path) || slug === undefined) continue;
    if (exclude?.has(slug)) continue;
    target.add(slug);
  }
}

function toDependency(
  path: string,
  pathResolver: ContentPathResolver,
): ContentBuildDependency {
  const slug = pathResolver.toSlug(path);
  return pathResolver.isContentPath(path) && slug !== undefined
    ? { kind: "content", id: slug }
    : { kind: "file", id: path.replace(/\\/g, "/") };
}

type GraphEntries = [string, ContentBuildState["entries"][string]][];

function traverseGraph(
  entries: GraphEntries,
  resolver: ContentPathResolver,
  pending: readonly ContentBuildDependency[],
  direct: ReadonlySet<string>,
  dependent: Set<string>,
) {
  const ids = new Map<string, number>();
  const slugs: string[] = [];
  function id(key: string) {
    const existing = ids.get(key);
    if (existing !== undefined) return existing;
    const index = ids.size;
    ids.set(key, index);
    return index;
  }
  const graph = pending.map((item) => id(dependencyKey(item)));
  for (const slug of direct) graph.push(id(`content:${slug}`));
  for (const slug of dependent) graph.push(id(`content:${slug}`));
  for (const [path, entry] of entries) {
    if (!entry.dependencies.length || !resolver.isContentPath(path)) continue;
    const slug = resolver.toSlug(path);
    if (slug === undefined) continue;
    const target = id(`content:${slug}`);
    slugs[target] = slug;
    for (const dependency of entry.dependencies)
      graph.push(id(dependencyKey(dependency)), target);
  }
  const result = nativeDependents(
    ids.size,
    pending.length,
    direct.size + dependent.size,
    graph,
  );
  if (!result) return false;
  for (const index of result) {
    const slug = slugs[index];
    if (slug !== undefined) dependent.add(slug);
  }
  return true;
}

function buildDependentsByDependency(
  entries: GraphEntries,
  pathResolver: ContentPathResolver,
): Map<string, Set<string>> {
  const dependents = new Map<string, Set<string>>();
  for (const [path, entry] of entries) {
    const slug = pathResolver.toSlug(path);
    if (!pathResolver.isContentPath(path) || slug === undefined) continue;
    for (const dependency of entry.dependencies) {
      const key = dependencyKey(dependency);
      const values = dependents.get(key) ?? new Set<string>();
      values.add(slug);
      dependents.set(key, values);
    }
  }
  return dependents;
}

function dependencyKey(dependency: ContentBuildDependency): string {
  return `${dependency.kind}:${dependency.id}`;
}
