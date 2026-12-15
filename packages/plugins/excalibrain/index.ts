import {
  type ContentManifest,
  createClientEntry,
  createStyleAsset,
  definePlugin,
  type ResolvedRiebeckiteConfig,
} from "@riebeckite/core";
import { buildExcaliBrainGraph } from "./src/graph.js";
import { layoutExcaliBrain } from "./src/layout.js";
import {
  resolveExcaliBrainOptions,
  validateExcaliBrainOptions,
} from "./src/options.js";
import {
  hasExcaliBrainPlaceholder,
  replaceExcaliBrainPlaceholders,
} from "./src/placeholder.js";
import { rehypeExcaliBrain } from "./src/rehype.js";
import { renderExcaliBrainSection } from "./src/render.js";
import type { ExcaliBrainOptions } from "./src/types.js";

export { buildExcaliBrainGraph } from "./src/graph.js";
export { layoutExcaliBrain } from "./src/layout.js";
export type {
  DefinedRelation,
  ResolvedOntology,
} from "./src/ontology.js";
export {
  collectDefinedRelations,
  collectHiddenTargets,
  DEFAULT_ONTOLOGY,
  normalizeFieldName,
  resolveOntology,
} from "./src/ontology.js";
export type { ResolvedExcaliBrainOptions } from "./src/options.js";
export {
  resolveExcaliBrainOptions,
  validateExcaliBrainOptions,
} from "./src/options.js";
export {
  renderExcaliBrainSection,
  renderExcaliBrainSvg,
} from "./src/render.js";
export type {
  ExcaliBrainBuildInput,
  ExcaliBrainClientOptions,
  ExcaliBrainGraph,
  ExcaliBrainLayout,
  ExcaliBrainLink,
  ExcaliBrainNode,
  ExcaliBrainNodeRole,
  ExcaliBrainOntology,
  ExcaliBrainOptions,
  ExcaliBrainPositionedLink,
  ExcaliBrainPositionedNode,
  ExcaliBrainRegion,
  ExcaliBrainRelationType,
  ExcaliBrainRenderMode,
  ExcaliBrainRole,
} from "./src/types.js";

const SECTION_ATTRIBUTE = "data-excalibrain";

type TrackedNote = {
  markdown: string;
};

function createExcaliBrainRuntime(options: ExcaliBrainOptions) {
  const notes = new Map<string, TrackedNote>();
  const resolved = resolveExcaliBrainOptions(options);
  const dependenciesBySlug = new Map<
    string,
    readonly (
      | { readonly type: "content"; readonly slug: string }
      | { readonly type: "global" }
    )[]
  >();

  return {
    track(slug: string, markdown: string): void {
      notes.set(slug, { markdown });
    },
    resolve(
      manifest: ContentManifest,
      _config?: ResolvedRiebeckiteConfig,
    ): void {
      dependenciesBySlug.clear();
      for (const entry of manifest.publicEntries) {
        const hasFence = hasExcaliBrainPlaceholder(entry.html);
        if (!hasFence && !resolved.auto) continue;
        if (!hasFence && entry.html.includes(SECTION_ATTRIBUTE)) continue;

        const note = notes.get(entry.slug);
        const markdown = note?.markdown ?? "";
        const graph = buildExcaliBrainGraph({
          slug: entry.slug,
          frontmatter: entry.frontmatter,
          markdown,
          manifest,
          options,
          isRoutable: (candidate) =>
            manifest.bySlug.get(candidate)?.publishing.routable ?? false,
        });
        if (!hasFence && graph.nodes.length === 0) continue;
        const deps: (
          | { readonly type: "content"; readonly slug: string }
          | { readonly type: "global" }
        )[] = [];
        const hasVirtual = graph.nodes.some((node) => node.virtual);
        if (hasVirtual) {
          deps.push({ type: "global" });
        } else {
          const slugs = new Set<string>();
          for (const node of graph.nodes) {
            if (node.slug !== null && node.slug !== entry.slug) {
              slugs.add(node.slug);
            }
          }
          for (const targetSlug of [...slugs].sort()) {
            deps.push({ type: "content", slug: targetSlug });
          }
        }
        if (deps.length > 0) {
          dependenciesBySlug.set(entry.slug, deps);
        }
        const layout = layoutExcaliBrain(graph, options);

        const section = renderExcaliBrainSection({
          graph,
          layout,
          options,
          render: resolved.render,
        });

        if (hasFence) {
          entry.html = replaceExcaliBrainPlaceholders(entry.html, section);
        } else {
          entry.html = `${entry.html}${section}`;
        }
      }
    },
    dependenciesFor(slug: string) {
      return dependenciesBySlug.get(slug) ?? [];
    },
  };
}

export function excaliBrain(options: ExcaliBrainOptions = {}) {
  const runtime = createExcaliBrainRuntime(options);
  const language = options.language ?? "excalibrain";

  return definePlugin({
    name: "excalibrain",
    order: -10,
    processedContentCache: {
      version: "excalibrain-v1",
      dependencyMode: "none",
    },
    resolveContentOutputDependencies: ({ entry }) =>
      runtime.dependenciesFor(entry.slug),
    manifestHookFastPathSafe: true,
    options,
    validateOptions: validateExcaliBrainOptions,
    extendHtmlPipeline: (pipeline) => {
      pipeline.use(rehypeExcaliBrain, { language });
    },
    onPostParsed: (context) => {
      runtime.track(context.slug, context.markdown);
    },
    onManifestCreated: (context) => {
      runtime.resolve(context.manifest, context.config);
    },
    assets: [
      createStyleAsset(
        "excalibrain",
        "@riebeckite/plugin-excalibrain/style.css",
      ),
    ],
    clientEntries: [
      createClientEntry("excalibrain", {
        moduleSpecifier: "@riebeckite/plugin-excalibrain/client",
        exportName: "initExcaliBrain",
        presenceSelector: "[data-excalibrain]",
      }),
    ],
  });
}
