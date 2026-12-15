import type {
  ContentManifest,
  ContentManifestEntry,
  OutputDependency,
} from "@riebeckite/core";
import { isKanbanNote, parseKanban, stripFrontmatter } from "./parse.js";
import {
  createKanbanPlaceholderPattern,
  decodeKanbanSource,
  KANBAN_ATTRIBUTE,
} from "./placeholder.js";
import {
  createKanbanLinkResolver,
  type KanbanLinkResolver,
  renderKanban,
} from "./render.js";
import type { ResolvedKanbanOptions } from "./types.js";

type KanbanRuntime = {
  track(slug: string, markdown: string): void;
  resolve(manifest: ContentManifest): void;
  dependenciesFor(slug: string): readonly OutputDependency[];
};

export function createKanbanRuntime(
  options: ResolvedKanbanOptions,
): KanbanRuntime {
  const markdownBySlug = new Map<string, string>();
  const dependenciesBySlug = new Map<string, readonly OutputDependency[]>();

  return {
    track(slug, markdown) {
      markdownBySlug.set(slug, markdown);
    },
    resolve(manifest) {
      dependenciesBySlug.clear();
      const baseResolveLink = createKanbanLinkResolver(manifest);

      for (const entry of manifest.entries) {
        const linkedSlugs = new Set<string>();
        let hasUnresolvedLink = false;
        const resolveLink: KanbanLinkResolver = (target) => {
          const resolved = baseResolveLink(target);
          if (resolved) {
            const matched = manifest.byPermalink.get(resolved.href);
            if (matched) linkedSlugs.add(matched.slug);
            else hasUnresolvedLink = true;
          } else {
            hasUnresolvedLink = true;
          }
          return resolved;
        };

        const markdown = markdownBySlug.get(entry.slug);
        if (
          options.autoDetect &&
          markdown !== undefined &&
          isKanbanNote(entry.frontmatter)
        ) {
          const parsed = parseKanban(stripFrontmatter(markdown), options);
          applyHtml(entry, resolveLink, options, "note", parsed);
          recordKanbanDependencies(
            dependenciesBySlug,
            entry.slug,
            linkedSlugs,
            hasUnresolvedLink,
          );
          continue;
        }

        if (!entry.html.includes(KANBAN_ATTRIBUTE)) continue;
        const html = replacePlaceholders(entry, options, resolveLink);
        recordKanbanDependencies(
          dependenciesBySlug,
          entry.slug,
          linkedSlugs,
          hasUnresolvedLink,
        );
        if (html !== entry.html) {
          entry.html = html;
        }
      }
    },
    dependenciesFor(slug) {
      return dependenciesBySlug.get(slug) ?? [];
    },
  };
}

function recordKanbanDependencies(
  store: Map<string, readonly OutputDependency[]>,
  slug: string,
  linkedSlugs: ReadonlySet<string>,
  hasUnresolvedLink: boolean,
): void {
  if (hasUnresolvedLink) {
    store.set(slug, [{ type: "global" }]);
    return;
  }
  if (linkedSlugs.size === 0) return;
  store.set(
    slug,
    [...linkedSlugs]
      .sort()
      .map((targetSlug) => ({ type: "content" as const, slug: targetSlug })),
  );
}

function applyHtml(
  entry: ContentManifestEntry,
  resolveLink: KanbanLinkResolver,
  options: ResolvedKanbanOptions,
  source: "block" | "note",
  parsed: ReturnType<typeof parseKanban>,
): void {
  const html = renderKanban(parsed, options, resolveLink, source);
  if (html === entry.html) return;
  entry.html = html;
}

function replacePlaceholders(
  entry: ContentManifestEntry,
  options: ResolvedKanbanOptions,
  resolveLink: KanbanLinkResolver,
): string {
  const pattern = createKanbanPlaceholderPattern();
  return entry.html.replace(pattern, (_match, encoded: string) => {
    const parsed = parseKanban(decodeKanbanSource(encoded), options);
    return renderKanban(parsed, options, resolveLink, "block");
  });
}
