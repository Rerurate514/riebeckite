import rehypeSanitize from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import remarkParse from "remark-parse";
import { type Processor, unified } from "unified";
import type { Node } from "unist";
import type { VFile } from "vfile";
import { matter } from "vfile-matter";
import type { ContentDependencyTracker } from "./content/content_dependency_tracker.js";
import {
  CONTENT_CACHE_SCHEMA_VERSION,
  computeContentCacheKey,
  extractFrontmatter,
  isPersistentlyCacheable,
} from "./content/content_persistent_cache.js";
import {
  normalizeMarkdownImages,
  resolveContentAssetUrl,
} from "./content/markdown_image.js";
import { nativeEngine } from "./content/native_engine.js";
import { normalizeMarkdownLinks } from "./markdown_links.js";
import { markdownSanitizeSchema } from "./markdown_sanitize_schema.js";
import { noopObservability } from "./observability.js";
import type { PipelineContext } from "./pipeline_context.js";
import {
  dedupeFootnoteClobberPrefix,
  sanitizeMarkdownObjects,
  sanitizeMarkdownStyles,
  wrapMarkdownTables,
} from "./pipeline_helpers.js";
import { renderMarkdownComponents } from "./plugin_component_markdown.js";
import { renderHastTransforms } from "./plugin_hast_transform.js";
import type {
  MarkdownExecutionContext,
  MarkdownPipelineContext,
} from "./types/plugin_pipeline.js";
import type { PostContent, PostFrontmatter } from "./types/post_content.js";
import { createUiLabelContext } from "./types/ui_labels.js";

function loadMarkdownPlugins() {
  return Promise.all([
    import("remark-frontmatter"),
    import("remark-math"),
    import("remark-gfm"),
    import("remark-rehype"),
    import("rehype-raw"),
    import("rehype-katex"),
    import("rehype-format"),
    import("rehype-slug"),
  ]);
}

let markdownPlugins: ReturnType<typeof loadMarkdownPlugins> | undefined;

export function useNativeMarkdown(this: Processor) {
  const engine = nativeEngine();
  const parse = this.parser;
  if (!engine || !parse) return;
  const extensions = () => [
    ...(this.data("micromarkExtensions") ?? []),
    ...(this.data("fromMarkdownExtensions") ?? []),
  ];
  const defaults = extensions();
  this.parser = (source, file) => {
    const current = extensions();
    if (
      current.length === defaults.length &&
      current.every((item, i) => defaults[i] === item) &&
      !this.data("settings") &&
      source.isWellFormed()
    ) {
      const tree = engine.parseMarkdown(source);
      if (tree) return JSON.parse(tree);
    }
    return parse(source, file);
  };
}

export async function executeWithEmbedStateImpl(
  m: PipelineContext,
  markDownContent: string,
  context: MarkdownExecutionContext,
  embedDepth: number,
  embedTrail: ReadonlySet<string>,
  rootDependencyTracker: ContentDependencyTracker | null,
): Promise<PostContent> {
  const dependencyTracker = rootDependencyTracker;
  const effectiveContentSource = dependencyTracker
    ? dependencyTracker.contentSource
    : m.options.contentSource;

  const sourceSlug = context.sourceSlug;
  let computedCacheKey: string | undefined;
  if (
    embedDepth === 0 &&
    m.persistentCache &&
    m.pipelineFingerprint &&
    sourceSlug &&
    m.options.contentSource &&
    m.options.config
  ) {
    const persistentCache = m.persistentCache;
    const cacheable = isPersistentlyCacheable(
      sourceSlug,
      m.options.config,
      markDownContent,
    );
    if (cacheable.cacheable) {
      const frontmatter = extractFrontmatter(markDownContent);
      const cacheKey = computeContentCacheKey({
        slug: sourceSlug,
        source: markDownContent,
        frontmatter,
        pipelineFingerprint: m.contentPipelineFingerprint(
          sourceSlug,
          markDownContent,
        ),
      });
      computedCacheKey = cacheKey;

      const lookup = await (
        m.options.observability ?? noopObservability
      ).tracer.span("persistentContentCache.lookup", {}, () =>
        persistentCache.lookup(cacheKey),
      );
      if (lookup.status === "hit") {
        const invalidDependency = await (
          m.options.observability ?? noopObservability
        ).tracer.span(
          "persistentContentCache.validation",
          { dependencyCount: lookup.entry.dependencies.length },
          () => m.findInvalidDependency(lookup.entry.dependencies),
        );
        if (!invalidDependency) {
          m.reportContentDependencies(sourceSlug, lookup.entry.dependencies);
          m.options.onContentCacheKeyUsed?.(sourceSlug, cacheKey);
          m.options.observability?.tracer?.event("persistentContentCache.hit", {
            key: cacheKey,
            slug: sourceSlug,
          });
          m.options.onPersistentContentCacheResult?.("hit");
          return {
            frontmatter: lookup.entry.value.frontmatter,
            html: lookup.entry.value.html,
          };
        }
        m.options.observability?.tracer?.event("persistentContentCache.miss", {
          key: cacheKey,
          slug: sourceSlug,
          reason: "dependency-changed",
          dependencyKind: invalidDependency.kind,
          dependencyId: invalidDependency.id,
        });
        m.options.onPersistentContentCacheResult?.("miss");
      } else {
        m.options.observability?.tracer?.event("persistentContentCache.miss", {
          key: cacheKey,
          slug: sourceSlug,
          reason: lookup.reason,
        });
        m.options.onPersistentContentCacheResult?.("miss");
      }
    } else {
      m.options.observability?.tracer?.event("persistentContentCache.bypass", {
        slug: sourceSlug,
        ...(cacheable.reason ? { reason: cacheable.reason } : {}),
      });
      m.options.onPersistentContentCacheResult?.("bypass");
    }
  }

  markdownPlugins ??= loadMarkdownPlugins();
  const [
    { default: remarkFrontmatter },
    { default: remarkMath },
    { default: remarkGfm },
    { default: remarkRehype },
    { default: rehypeRaw },
    { default: rehypeKatex },
    { default: rehypeFormat },
    { default: rehypeSlug },
  ] = await markdownPlugins;
  const processor = unified();
  const plugins = m.resolvePlugins();
  const markdown = plugins.reduce(
    (value, plugin) => plugin.preprocessMarkdown?.(value) ?? value,
    markDownContent,
  );
  m.use(processor, remarkParse);
  m.use(processor, remarkFrontmatter, ["yaml", "toml"]);
  m.use(processor, function loadFrontmatter() {
    return (_tree: Node, file: VFile) => {
      matter(file);
    };
  });
  m.use(processor, remarkMath);
  m.use(processor, remarkGfm);
  m.use(processor, useNativeMarkdown);

  const markdownPipelineContext: MarkdownPipelineContext = {
    sourceSlug: context.sourceSlug,
    contentIndex: m.contentIndex,
    resolvePermalink: (slug) => m.getPermalink(slug),
    isRoutable: m.options.isRoutable,
    renderNoteEmbed: m.createNoteEmbedRenderer(
      embedDepth,
      embedTrail,
      dependencyTracker,
      context.sourceSlug,
    ),
    renderContent: undefined,
    contentSource: effectiveContentSource,
    uiLabels:
      (context.sourceSlug
        ? m.uiLabelsBySlug.get(context.sourceSlug)
        : undefined) ?? createUiLabelContext(m.options.config),
  };
  markdownPipelineContext.renderContent = m.createContentRenderer(
    effectiveContentSource,
    markdownPipelineContext.uiLabels,
  );

  const observability = m.options.observability ?? noopObservability;
  for (const plugin of plugins) {
    for (const remarkPlugin of plugin.remarkPlugins ?? []) {
      m.use(processor, remarkPlugin);
    }
    if (plugin.extendMarkdownPipeline) {
      const pluginContext: MarkdownPipelineContext = m.isBuildTime
        ? {
            ...markdownPipelineContext,
            cache: m.cacheFor(plugin, observability),
          }
        : markdownPipelineContext;
      plugin.extendMarkdownPipeline(
        {
          use: (pipelinePlugin, options) => {
            m.use(processor, pipelinePlugin, options);
          },
        },
        pluginContext,
      );
    }
  }

  const componentContext = {
    sourceSlug: context.sourceSlug,
    uiLabels: markdownPipelineContext.uiLabels,
    resolveAssetUrl: (input: string) =>
      context.sourceSlug
        ? resolveContentAssetUrl(input, context.sourceSlug)
        : null,
  };
  const markdownComponents = plugins.flatMap(
    (plugin) => plugin.markdownComponents ?? [],
  );
  if (markdownComponents.length > 0) {
    m.use(processor, () =>
      renderMarkdownComponents(markdownComponents, componentContext),
    );
  }

  m.use(processor, normalizeMarkdownLinks, {
    ...markdownPipelineContext,
    recordLinkResolution: dependencyTracker
      ? (id: string, value: string) =>
          dependencyTracker.recordLinkResolution(id, value)
      : undefined,
  });
  if (context.sourceSlug) {
    m.use(processor, normalizeMarkdownImages(context.sourceSlug));
  }

  m.use(processor, remarkRehype, { allowDangerousHtml: true });
  m.use(processor, rehypeRaw);
  m.use(processor, dedupeFootnoteClobberPrefix);
  m.use(processor, rehypeSanitize, markdownSanitizeSchema);
  m.use(processor, sanitizeMarkdownStyles);
  m.use(processor, sanitizeMarkdownObjects);

  for (const plugin of plugins) {
    for (const rehypePlugin of plugin.rehypePlugins ?? []) {
      m.use(processor, rehypePlugin);
    }
    if (plugin.extendHtmlPipeline) {
      const pluginContext: MarkdownPipelineContext = m.isBuildTime
        ? {
            ...markdownPipelineContext,
            cache: m.cacheFor(plugin, observability),
          }
        : markdownPipelineContext;
      plugin.extendHtmlPipeline(
        {
          use: (pipelinePlugin, options) => {
            m.use(processor, pipelinePlugin, options);
          },
        },
        pluginContext,
      );
    }
  }

  const hastTransforms = plugins.flatMap(
    (plugin) => plugin.hastTransforms ?? [],
  );
  if (hastTransforms.length > 0) {
    m.use(processor, () =>
      renderHastTransforms(hastTransforms, componentContext),
    );
  }

  m.use(processor, wrapMarkdownTables);
  m.use(processor, rehypeKatex, { output: "mathml", strict: false });
  m.use(processor, rehypeFormat);
  m.use(processor, rehypeSlug);

  m.use(processor, rehypeStringify, { allowDangerousHtml: true });

  const file = await (m.options.observability ?? noopObservability).tracer.span(
    "content.markdown",
    { embedded: embedDepth > 0 },
    async () => await processor.process(markdown.trim()),
  );

  const result = {
    frontmatter: (file.data.matter || {}) as PostFrontmatter,
    html: String(file.value),
  };

  if (embedDepth === 0 && sourceSlug && dependencyTracker) {
    m.recordNoteLinkDependencies(
      markDownContent,
      dependencyTracker,
      sourceSlug,
    );
  }

  if (sourceSlug && dependencyTracker) {
    m.reportContentDependencies(sourceSlug, dependencyTracker.dependencies());
  }

  if (
    embedDepth === 0 &&
    m.persistentCache &&
    sourceSlug &&
    dependencyTracker &&
    computedCacheKey !== undefined
  ) {
    const dependencies = dependencyTracker.dependencies();
    const entry = {
      schemaVersion: CONTENT_CACHE_SCHEMA_VERSION,
      key: computedCacheKey,
      dependencies,
      value: result,
    };
    await m.persistentCache.set(computedCacheKey, entry);
    m.options.onContentCacheKeyUsed?.(sourceSlug, computedCacheKey);
  }

  return result;
}
