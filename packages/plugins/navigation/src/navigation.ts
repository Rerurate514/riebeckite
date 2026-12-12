import {
  type ConfigValidationIssue,
  type ContentIcon,
  type ContentManifest,
  type ContentManifestEntry,
  isExcludedSlugPath,
  selectEntriesByLanguage,
} from "@riebeckite/core";
export function createTreeNode(segment: string, path: string): TreeNode {
  return { segment, path, indexes: [], children: new Map() };
}

export function titleFromSegment(segment: string): string {
  return segment
    .replace(/[-_]+/g, " ")
    .replace(/\b\p{L}/gu, (letter) => letter.toLocaleUpperCase("en"));
}

export function validateItems(
  value: unknown,
  path: string,
  issues: ConfigValidationIssue[],
  ancestors: Set<object>,
): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    issues.push({ path, message: "Expected an array." });
    return;
  }

  for (const [index, item] of value.entries()) {
    const itemPath = `${path}[${index}]`;
    if (!isRecord(item)) {
      issues.push({ path: itemPath, message: "Expected an object." });
      continue;
    }
    if (ancestors.has(item)) {
      issues.push({
        path: itemPath,
        message: "Navigation children must not be recursive.",
      });
      continue;
    }

    if (typeof item.label !== "string" || item.label.trim() === "") {
      issues.push({
        path: `${itemPath}.label`,
        message: "Expected a non-empty string.",
      });
    }
    if (typeof item.href !== "string" || item.href.trim() === "") {
      issues.push({
        path: `${itemPath}.href`,
        message: "Expected a non-empty string.",
      });
    }
    if (item.external !== undefined && typeof item.external !== "boolean") {
      issues.push({
        path: `${itemPath}.external`,
        message: "Expected a boolean.",
      });
    }
    if (item.children !== undefined) {
      const nextAncestors = new Set(ancestors);
      nextAncestors.add(item);
      validateItems(
        item.children,
        `${itemPath}.children`,
        issues,
        nextAncestors,
      );
    }
  }
}

export function validateExcludedSlugs(
  value: unknown,
  issues: ConfigValidationIssue[],
): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    issues.push({ path: "exclude", message: "Expected an array." });
    return;
  }
  for (const [index, slug] of value.entries()) {
    if (typeof slug !== "string" || slug.trim() === "") {
      issues.push({
        path: `exclude[${index}]`,
        message: "Expected a non-empty string.",
      });
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

import type {
  NavigationEntry,
  NavigationItem,
  NavigationOptions,
  NavigationSource,
  SiteNavigation,
} from "./types.js";

type TreeNode = {
  readonly segment: string;
  readonly path: string;
  readonly indexes: NavigationEntry[];
  page?: NavigationEntry;
  readonly children: Map<string, TreeNode>;
};

type FolderIcons = Readonly<Record<string, ContentIcon>>;

const ROOT_SEGMENT = "";

const LOCALIZATION_TRANSLATION_KEY = "l10n.translationId";

export const NAVIGATION_PLUGIN_NAME = "navigation";

export function buildNavigation(
  entries: readonly ContentManifestEntry[],
  options: NavigationOptions = {},
  folderIcons: FolderIcons = {},
): SiteNavigation {
  return {
    primary:
      options.items ??
      deriveNavigation(
        entries,
        folderIcons,
        options.maxDepth,
        options.exclude ?? [],
      ),
    secondary: options.secondary ?? [],
  };
}

const navigationByManifest = new WeakMap<
  ContentManifest,
  { plugin: object; languages: Map<string | undefined, SiteNavigation> }
>();

export function isStaticNavigation(): boolean {
  return (
    typeof process !== "undefined" &&
    (process.env.RIEBECKITE_SSG_FULL_REGENERATION === "1" ||
      process.env.RIEBECKITE_SSG_SKIP_UNCHANGED === "1")
  );
}

export function resolveSiteNavigation(
  source: NavigationSource,
  manifest: ContentManifest,
  language?: string,
): SiteNavigation | null {
  const plugin = source.plugins?.find(
    (candidate) =>
      candidate.name === NAVIGATION_PLUGIN_NAME && candidate.enabled !== false,
  );
  if (!plugin) return null;
  const reuse = isStaticNavigation();
  let cache = reuse ? navigationByManifest.get(manifest) : undefined;
  if (reuse && cache?.plugin !== plugin) {
    cache = { plugin, languages: new Map() };
    navigationByManifest.set(manifest, cache);
  }
  const cached = cache?.languages.get(language);
  if (cached) return cached;
  const navigation = buildNavigation(
    selectEntriesByLanguage(manifest.discoverableEntries, language),
    (plugin.options as NavigationOptions | undefined) ?? {},
    manifest.icons?.folders ?? {},
  );
  cache?.languages.set(language, navigation);
  return navigation;
}

export function validateNavigationOptions(
  options: NavigationOptions | undefined,
): readonly ConfigValidationIssue[] {
  if (!options || typeof options !== "object") return [];
  const issues: ConfigValidationIssue[] = [];
  if (
    options.maxDepth !== undefined &&
    (!Number.isInteger(options.maxDepth) || options.maxDepth < 1)
  ) {
    issues.push({
      path: "maxDepth",
      message: "Expected a positive integer.",
    });
  }
  validateExcludedSlugs(options.exclude, issues);
  validateItems(options.items, "items", issues, new Set());
  validateItems(options.secondary, "secondary", issues, new Set());
  return issues;
}

function deriveNavigation(
  entries: readonly ContentManifestEntry[],
  folderIcons: FolderIcons,
  maxDepth: number | undefined,
  excludedSlugs: readonly string[],
): readonly NavigationItem[] {
  const nodes = entries
    .map(toNavigationEntry)
    .filter(
      (entry): entry is NavigationEntry =>
        entry !== null && !isExcluded(entry, excludedSlugs),
    );
  const root = createTreeNode(ROOT_SEGMENT, "");
  for (const node of nodes) addEntry(root, node);
  return buildItems(root, folderIcons, 1, maxDepth);
}

function isExcluded(
  entry: NavigationEntry,
  excludedSlugs: readonly string[],
): boolean {
  return isExcludedSlugPath(entry.entry.slug, excludedSlugs);
}

function toNavigationEntry(
  entry: ContentManifestEntry,
): NavigationEntry | null {
  const path =
    entry.publicLocation.metadata?.[LOCALIZATION_TRANSLATION_KEY] ?? entry.slug;
  const segments = path.split("/").filter(Boolean);
  if (segments.length === 0) return null;
  const isIndex = ["index", "README"].includes(segments.at(-1) ?? "");
  return {
    entry,
    segments,
    isIndex,
    title: resolveTitle(entry, segments),
  };
}

function resolveTitle(
  entry: ContentManifestEntry,
  segments: readonly string[],
): string {
  if (entry.title.trim()) return entry.title.trim();
  return titleFromSegment(segments.at(-1) ?? entry.slug);
}

function addEntry(root: TreeNode, entry: NavigationEntry): void {
  const path = entry.isIndex ? entry.segments.slice(0, -1) : entry.segments;
  let node = root;
  for (const segment of path) {
    const child =
      node.children.get(segment) ??
      createTreeNode(segment, node.path ? `${node.path}/${segment}` : segment);
    node.children.set(segment, child);
    node = child;
  }
  if (entry.isIndex) node.indexes.push(entry);
  else node.page = entry;
}

function buildItems(
  node: TreeNode,
  folderIcons: FolderIcons,
  depth: number,
  maxDepth: number | undefined,
): readonly NavigationItem[] {
  return [...node.children.values()]
    .toSorted(compareNodes)
    .map((child) => nodeToItem(child, folderIcons, depth, maxDepth));
}

function nodeToItem(
  node: TreeNode,
  folderIcons: FolderIcons,
  depth: number,
  maxDepth: number | undefined,
): NavigationItem {
  const singleIndex = node.indexes.length === 1 ? node.indexes[0] : undefined;
  const primary =
    singleIndex ?? (node.indexes.length === 0 ? node.page : undefined);
  const extra: NavigationEntry[] =
    node.indexes.length <= 1
      ? singleIndex && node.page
        ? [node.page]
        : []
      : [...node.indexes, ...(node.page ? [node.page] : [])];
  const children: NavigationItem[] =
    maxDepth !== undefined && depth >= maxDepth
      ? []
      : [
          ...extra.map((entry) => toItem(entry)),
          ...buildItems(node, folderIcons, depth + 1, maxDepth),
        ];
  if (primary) return toItem(primary, children);
  return {
    label: titleFromSegment(node.segment),
    ...(folderIcons[node.path] ? { icon: folderIcons[node.path] } : {}),
    children,
  };
}

function toItem(
  entry: NavigationEntry,
  children: readonly NavigationItem[] = [],
): NavigationItem {
  return {
    label: entry.title,
    href: entry.entry.permalink,
    ...(entry.entry.icon ? { icon: entry.entry.icon } : {}),
    ...(children.length === 0 ? {} : { children }),
  };
}

const navigationCollator = new Intl.Collator("en", { sensitivity: "base" });

function compareNodes(a: TreeNode, b: TreeNode): number {
  const left = a.indexes[0] ?? a.page;
  const right = b.indexes[0] ?? b.page;
  const leftTitle = left?.title ?? titleFromSegment(a.segment);
  const rightTitle = right?.title ?? titleFromSegment(b.segment);
  const title = navigationCollator.compare(leftTitle, rightTitle);
  if (title !== 0) return title;
  return navigationCollator.compare(a.segment, b.segment);
}
