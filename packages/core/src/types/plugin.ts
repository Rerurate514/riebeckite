import type { ApiLifecycleDefinition } from "../api_lifecycle.js";
import type { PluginCliExtension } from "../cli/types.js";
import type { ContentFormat } from "../content/content_format.js";
import type { ContentLocalization } from "../content/content_language.js";
import type {
  DerivedDependency,
  DerivedView,
  DerivedViewRegistry,
} from "../derived/derived_view.js";
import { resolvePluginDependencies } from "../plugin/plugin_dependency.js";
import type { PluginOptionsValidator } from "./config_validation.js";
import type {
  ContentManifest,
  ContentManifestEntry,
} from "./content_manifest.js";
import type { Diagnostic } from "./diagnostic.js";
import type {
  ExternalDependencyContext,
  ExternalDependencyResolution,
} from "./external_dependency.js";
import type {
  DeferredGeneratedOutputInput,
  GeneratedOutputContent,
} from "./generated_output.js";
import type { JsonValue } from "./json_value.js";
import type { OutputDependency } from "./output_dependency.js";
import type { PluginAsset, PluginClientEntry } from "./plugin_asset.js";
import type {
  PluginHastTransform,
  PluginMarkdownComponent,
} from "./plugin_component.js";
import type {
  PluginContentContext,
  PluginContentLocationAugmentContext,
  PluginContentLocationResolver,
  PluginContentRenderer,
  PluginContext,
  PluginGeneratedHtmlInspector,
  PluginGraphContext,
  PluginLifecycleContext,
  PluginManifestContext,
  PluginPostContext,
} from "./plugin_context.js";
import type { PluginEndpoint } from "./plugin_endpoint.js";
import type { PluginInspectorExtension } from "./plugin_inspector.js";
import type { PluginPageType } from "./plugin_page.js";
import type {
  HtmlPipeline,
  MarkdownPipeline,
  MarkdownPipelineContext,
  PipelinePlugin,
} from "./plugin_pipeline.js";
import type { PluginSeoExtension } from "./plugin_seo.js";
import type { ResolvedRiebeckiteConfig } from "./resolved_riebeckite_config.js";

export type RiebeckitePlugin<TOptions = unknown> = {
  name: string;
  options?: TOptions;
  order?: number;
  enabled?: boolean;
  provides?: string[];
  requires?: string[];
  optional?: string[];
  cacheVersion?: string;
  derivedViews?: readonly DerivedView<unknown, unknown>[];
  contentFileMetadata?: boolean;
  contentFormats?: readonly ContentFormat[];
  vitePlugins?: (context: { contentDirectory: string }) => readonly unknown[];
  developmentRouteManifest?: true;
  developmentRouteCache?: {
    version: string;
    serialize?: () => JsonValue;
    restore?: (state: JsonValue) => void | Promise<void>;
  };
  processedContentCache?: {
    version: string;
    dependencyMode: "none" | "tracked" | "global" | "unsafe";
    appliesToContent?: (
      context: ProcessedContentCacheContext,
    ) => ProcessedContentCacheApplicability;
    contentDependencyFingerprint?: (
      context: ProcessedContentCacheContext,
    ) => string | undefined;
    environmentFingerprint?: () => string | undefined;
  };
  resolveExternalDependencies?(
    context: ExternalDependencyContext,
  ): Promise<readonly ExternalDependencyResolution[]>;
  validateOptions?: PluginOptionsValidator<TOptions>;
  preprocessMarkdown?(markdown: string): string;
  remarkPlugins?: PipelinePlugin[];
  rehypePlugins?: PipelinePlugin[];
  setup?(context: PluginLifecycleContext): void | Promise<void>;
  buildStart?(context: PluginLifecycleContext): void | Promise<void>;
  buildEnd?(context: PluginManifestContext): void | Promise<void>;
  buildEndFastPathSafe?: boolean;
  transformAssets?(
    context: PluginAssetTransformContext,
  ): readonly AssetTransformOutput[] | Promise<readonly AssetTransformOutput[]>;
  outputs?: readonly {
    readonly path: string;
    readonly version: string;
    readonly inputs: readonly string[];
    readonly select?: (rows: readonly OutputRow[]) => readonly OutputRow[];
    readonly compute: (
      rows: readonly OutputRow[],
    ) => GeneratedOutputContent | Promise<GeneratedOutputContent>;
  }[];
  planGeneratedOutputs?(
    context: PluginGeneratedOutputPlanContext,
  ):
    | readonly PlannedGeneratedOutput[]
    | Promise<readonly PlannedGeneratedOutput[]>;
  planDeferredOutputs?(
    context: PluginGeneratedOutputPlanContext,
  ):
    | readonly PlannedDeferredOutput[]
    | Promise<readonly PlannedDeferredOutput[]>;
  dispose?(context: PluginLifecycleContext): void | Promise<void>;
  onConfigResolved?(context: PluginContext): void | Promise<void>;
  onContentLoaded?(context: PluginContentContext): void | Promise<void>;
  resolveContentLocations?: PluginContentLocationResolver;
  /**
   * Resolves the site-wide localization contract before generated page paths.
   */
  resolveContentLocalization?(
    context: PluginManifestContext,
  ): ContentLocalization | undefined | Promise<ContentLocalization | undefined>;
  extendContentLocations?(
    context: PluginContentLocationAugmentContext,
  ): void | Promise<void>;
  onPostParsed?(context: PluginPostContext): void | Promise<void>;
  onPostProcessed?(context: PluginPostContext): void | Promise<void>;
  manifestHookCache?: { version: string };
  manifestHookFastPathSafe?: boolean;
  onManifestCreated?(context: PluginManifestContext): void | Promise<void>;
  extendMarkdownPipeline?(
    pipeline: MarkdownPipeline,
    context: MarkdownPipelineContext,
  ): void;
  extendHtmlPipeline?(
    pipeline: HtmlPipeline,
    context: MarkdownPipelineContext,
  ): void;
  addDiagnostics?(context: PluginContext): Diagnostic[] | Promise<Diagnostic[]>;
  /**
   * Inspects final HTML pages after the SSG stage. Integrations that finish HTML
   * generation call this for every emitted `.html` file. Prefer `addDiagnostics`
   * for article-body rules; use this when the rule needs the whole document.
   */
  inspectGeneratedHtml?: PluginGeneratedHtmlInspector;
  assets?: PluginAsset[];
  clientEntries?: PluginClientEntry[];
  markdownComponents?: readonly PluginMarkdownComponent[];
  hastTransforms?: readonly PluginHastTransform[];
  endpoints?: PluginEndpoint[];
  inspector?: PluginInspectorExtension;
  seo?: PluginSeoExtension;
  extendContentGraph?(context: PluginGraphContext): void | Promise<void>;
  renderers?: PluginContentRenderer[];
  contentOutputDependencies?: readonly OutputDependency[];
  resolveContentOutputDependencies?: ContentOutputDependencyResolver;
  /** Framework-independent page types contributed by this plugin. */
  pageTypes?: PluginPageType[];
  cli?: PluginCliExtension;
  /** Public API contracts managed by this plugin. */
  apiLifecycle?: readonly ApiLifecycleDefinition[];
};

type OutputRow = Readonly<Record<string, JsonValue | undefined>>;

export type ContentOutputDependencyResolver = (context: {
  readonly entry: ContentManifestEntry;
  readonly manifest: ContentManifest;
}) => readonly OutputDependency[];

export type PlannedGeneratedOutput = {
  readonly path: string;
  readonly content: GeneratedOutputContent;
  readonly dependencies?: readonly OutputDependency[];
  readonly derivedDependencies?: readonly DerivedDependency[];
  readonly derivedViewIds?: readonly string[];
};

export type PlannedDeferredOutput = DeferredGeneratedOutputInput & {
  readonly derivedDependencies?: readonly DerivedDependency[];
  readonly derivedViewIds?: readonly string[];
};

export type PluginGeneratedOutputPlanContext = {
  readonly manifest: Readonly<{
    readonly discoverableEntries: readonly ContentManifestEntry[];
    readonly routableEntries: readonly ContentManifestEntry[];
    readonly localization?: ContentManifest["localization"];
  }>;
  readonly site: Readonly<ResolvedRiebeckiteConfig["site"]> | undefined;
  readonly theme?: Readonly<ResolvedRiebeckiteConfig["theme"]>;
  readonly derived: DerivedViewRegistry;
  readonly cache?: import("../plugin/plugin_cache.js").PluginCache;
};

export type AssetTransformInput = {
  readonly path: string;
  readonly size?: number;
};

export type AssetTransformOutput = {
  readonly sourcePath: string;
  readonly path: string;
  readonly content: Uint8Array;
  readonly mimeType?: string;
  readonly width?: number;
  readonly height?: number;
  readonly dependencies?: readonly OutputDependency[];
};

export type PluginAssetTransformContext = {
  readonly assets: readonly AssetTransformInput[];
  readonly readAsset: (path: string) => Promise<Uint8Array | null>;
  readonly cache: import("../plugin/plugin_cache.js").PluginCache;
  readonly logger: import("../observability.js").Logger;
  readonly tracer: import("../observability.js").Tracer;
};

export type ProcessedContentCacheContext = {
  readonly slug: string;
  readonly source: string;
};

export type ProcessedContentCacheApplicability =
  | "applies"
  | "does-not-apply"
  | "unknown";

export type PluginInput = RiebeckitePlugin | false | null | undefined;

export type ResolvedPluginMetadata = {
  readonly name: string;
  readonly enabled: boolean;
  readonly provides: readonly string[];
  readonly requires: readonly string[];
  readonly optional: readonly string[];
};

export function definePlugin<TOptions>(
  plugin: RiebeckitePlugin<TOptions>,
): RiebeckitePlugin<TOptions> {
  return plugin;
}

export function resolvePlugins(
  plugins: PluginInput[] = [],
): RiebeckitePlugin[] {
  const orderedPlugins = plugins
    .filter((plugin): plugin is RiebeckitePlugin => Boolean(plugin))
    .filter((plugin) => plugin.enabled !== false)
    .toSorted((a, b) => (a.order ?? 0) - (b.order ?? 0));

  assertUniquePluginNames(orderedPlugins);
  assertUniqueMarkdownComponentNames(orderedPlugins);
  assertUniqueHastTransformNames(orderedPlugins);

  return resolvePluginDependencies(orderedPlugins);
}

export function assertUniqueMarkdownComponentNames(
  plugins: readonly RiebeckitePlugin[],
): void {
  assertUniqueNames(
    plugins,
    (plugin) => plugin.markdownComponents ?? [],
    "Markdown component",
  );
}

export function assertUniqueHastTransformNames(
  plugins: readonly RiebeckitePlugin[],
): void {
  assertUniqueNames(
    plugins,
    (plugin) => plugin.hastTransforms ?? [],
    "HAST transform",
  );
}

export function assertUniqueNames(
  plugins: readonly RiebeckitePlugin[],
  select: (plugin: RiebeckitePlugin) => readonly { name: string }[],
  label: string,
): void {
  const owners = new Map<string, string>();
  for (const plugin of plugins) {
    for (const item of select(plugin)) {
      const previous = owners.get(item.name);
      if (previous !== undefined) {
        throw new Error(
          `${label} "${item.name}" is provided by both "${previous}" and "${plugin.name}".`,
        );
      }
      owners.set(item.name, plugin.name);
    }
  }
}

export function assertUniquePluginNames(
  plugins: readonly RiebeckitePlugin[],
): void {
  const owners = new Map<string, number>();
  plugins.forEach((plugin, index) => {
    const previous = owners.get(plugin.name);
    if (previous !== undefined) {
      throw new Error(
        `Plugin name "${plugin.name}" is used by both plugins[${previous}] and plugins[${index}]`,
      );
    }
    owners.set(plugin.name, index);
  });
}

export function getResolvedPluginMetadata(
  plugins: readonly RiebeckitePlugin[],
): readonly ResolvedPluginMetadata[] {
  return plugins.map((plugin) => ({
    name: plugin.name,
    enabled: plugin.enabled !== false,
    provides: plugin.provides ?? [],
    requires: plugin.requires ?? [],
    optional: plugin.optional ?? [],
  }));
}
