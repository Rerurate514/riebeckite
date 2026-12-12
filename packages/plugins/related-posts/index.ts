import { createHash } from "node:crypto";
import {
  type ConfigValidationIssue,
  type ContentManifest,
  type ContentManifestEntry,
  createStyleAsset,
  definePlugin,
} from "@riebeckite/core";
import type { RelatedPostsOptions } from "./src/types.js";

export type { RelatedPostsProps } from "./components/related-posts.js";
export { default as RelatedPosts } from "./components/related-posts.js";
export { resolveRelatedPostsOptions } from "./src/options.js";
export {
  buildRelatedPosts,
  CO_CITATION_WEIGHT,
  DIRECT_LINK_WEIGHT,
  getRelatedPosts,
  isEligibleRelatedEntry,
  SHARED_TAG_WEIGHT,
} from "./src/related.js";
export {
  RELATED_POSTS_ATTRIBUTE,
  renderRelatedPosts,
} from "./src/render.js";
export type {
  RelatedPostsEntry,
  RelatedPostsOptions,
  ResolvedRelatedPostsOptions,
} from "./src/types.js";

export const RELATED_POSTS_PLUGIN_NAME = "related-posts";

function fingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function relatedInputs(manifest: ContentManifest) {
  const candidates = new Map(
    manifest.discoverableEntries.map((entry) => [
      entry.slug,
      [
        entry.slug,
        entry.title,
        entry.permalink,
        manifest.redirects.has(entry.permalink),
      ],
    ]),
  );
  const tags = new Map<string, string>();
  for (const [tag, entries] of manifest.byTag) {
    tags.set(
      tag,
      fingerprint(
        entries.map(({ slug }) => candidates.get(slug)).filter(Boolean),
      ),
    );
  }
  const incoming = new Map<string, string>();
  for (const [slug, sources] of manifest.incomingLinks) {
    const matches = sources
      .map((source) => candidates.get(source))
      .filter(Boolean);
    if (matches.length) incoming.set(slug, fingerprint(matches));
  }
  return (entry: ContentManifestEntry) => ({
    tags: entry.tags.map((tag) => tags.get(tag)),
    incoming: incoming.get(entry.slug),
    outgoing: manifest.graph
      .outgoingSlugs(entry.slug)
      .map((slug) => [
        candidates.get(slug),
        manifest.bySlug.get(slug)?.publishing.routable,
        incoming.get(slug),
      ]),
  });
}

export function relatedPosts(options: RelatedPostsOptions = {}) {
  const inputs = new WeakMap<
    ContentManifest,
    ReturnType<typeof relatedInputs>
  >();
  return definePlugin({
    name: RELATED_POSTS_PLUGIN_NAME,
    order: 100,
    processedContentCache: {
      version: "related-posts-v1",
      dependencyMode: "none",
    },
    resolveContentOutputDependencies: ({ entry, manifest }) => {
      if (manifest.localization || entry.publicLocation.language)
        return [{ type: "global" }];
      let forEntry = inputs.get(manifest);
      if (!forEntry) {
        forEntry = relatedInputs(manifest);
        inputs.set(manifest, forEntry);
      }
      return [
        {
          type: "derived-query",
          id: RELATED_POSTS_PLUGIN_NAME,
          fingerprint: fingerprint(forEntry(entry)),
        },
      ];
    },
    options,
    validateOptions: validateRelatedPostsOptions,
    assets: [
      createStyleAsset(
        RELATED_POSTS_PLUGIN_NAME,
        "@riebeckite/plugin-related-posts/style.css",
      ),
    ],
  });
}

function validateRelatedPostsOptions(
  options: RelatedPostsOptions | undefined,
): readonly ConfigValidationIssue[] {
  if (!options) return [];

  const issues: ConfigValidationIssue[] = [];
  if (
    options.limit !== undefined &&
    (!Number.isInteger(options.limit) || options.limit < 0)
  ) {
    issues.push({ path: "limit", message: "Expected a non-negative integer." });
  }
  if (
    options.minScore !== undefined &&
    (!Number.isFinite(options.minScore) || options.minScore < 0)
  ) {
    issues.push({
      path: "minScore",
      message: "Expected a non-negative finite number.",
    });
  }
  if (options.heading !== undefined && typeof options.heading !== "boolean") {
    issues.push({ path: "heading", message: "Expected a boolean." });
  }
  if (
    options.headingText !== undefined &&
    (typeof options.headingText !== "string" ||
      options.headingText.trim() === "")
  ) {
    issues.push({
      path: "headingText",
      message: "Expected a non-empty string.",
    });
  }
  if (
    options.className !== undefined &&
    (typeof options.className !== "string" || options.className.trim() === "")
  ) {
    issues.push({ path: "className", message: "Expected a non-empty string." });
  }
  if (options.useTags !== undefined && typeof options.useTags !== "boolean") {
    issues.push({ path: "useTags", message: "Expected a boolean." });
  }
  if (
    options.useBacklinks !== undefined &&
    typeof options.useBacklinks !== "boolean"
  ) {
    issues.push({ path: "useBacklinks", message: "Expected a boolean." });
  }
  if (
    options.localeMode !== undefined &&
    options.localeMode !== "current" &&
    options.localeMode !== "fallback" &&
    options.localeMode !== "all"
  ) {
    issues.push({
      path: "localeMode",
      message: 'Expected "current", "fallback", or "all".',
    });
  }
  return issues;
}
