import {
  type ConfigValidationIssue,
  createClientEntry,
  createStyleAsset,
  definePlugin,
  getExtension,
  readContentSourceEntry,
} from "@riebeckite/core";
import { listCanvasDocumentPaths, resolveCanvasDocument } from "./src/page.js";
import { parseCanvas, resolveCanvasOptions } from "./src/parse.js";
import { remarkCanvas } from "./src/remark.js";
import { renderCanvas } from "./src/render.js";
import { createCanvasResolver } from "./src/resolve.js";
import { createCanvasRuntime } from "./src/runtime.js";
import type { CanvasOptions, CanvasRenderMode } from "./src/types.js";

export {
  centerOnBounds,
  fitBounds,
  panBy,
  screenToWorld,
  worldToScreen,
  zoomAt,
} from "./src/camera.js";
export {
  buildCanvasLayout,
  isRenderMode,
  parseCanvas,
  resolveCanvasOptions,
} from "./src/parse.js";
export type { RenderCanvasInput } from "./src/render.js";
export { CANVAS_NOTE_HREF } from "./src/render.js";
export type {
  CanvasCamera,
  CanvasDocument,
  CanvasEdge,
  CanvasEdgeSide,
  CanvasFileLink,
  CanvasLayout,
  CanvasLayoutEdge,
  CanvasLayoutNode,
  CanvasNode,
  CanvasNodeType,
  CanvasOptions,
  CanvasRenderMode,
  CanvasResolver,
  ResolvedCanvasOptions,
} from "./src/types.js";

const PLUGIN_NAME = "canvas";

export function canvas(options: CanvasOptions = {}) {
  const resolved = resolveCanvasOptions(options);
  const runtime = createCanvasRuntime();

  return definePlugin({
    name: PLUGIN_NAME,
    order: -15,
    processedContentCache: {
      version: "canvas-v2",
      dependencyMode: "tracked",
    },
    resolveContentOutputDependencies: ({ entry, manifest }) =>
      resolveCanvasOutputDependencies(entry.html, manifest),
    manifestHookFastPathSafe: true,
    options,
    validateOptions: validateCanvasOptions,
    extendMarkdownPipeline: (pipeline, context) => {
      pipeline.use(remarkCanvas, {
        options: resolved,
        contentIndex: context.contentIndex,
        contentSource: context.contentSource,
        uiLabels: context.uiLabels,
      });
    },
    renderers: [
      {
        name: "canvas-embed",
        render: async (context) => {
          if (context.kind !== "attachment") return null;
          if (!context.embed) return null;
          if (getExtension(context.path) !== "canvas") return null;
          if (!context.contentSource) return null;

          const raw = await readContentSourceEntry(
            context.contentSource,
            context.path,
          );
          if (raw === null) return null;

          const json =
            typeof raw === "string" ? raw : new TextDecoder().decode(raw);
          const document = parseCanvas(json);
          if (!document) {
            context.diagnostics.push({
              code: "canvas-invalid",
              severity: "warning",
              pluginName: PLUGIN_NAME,
              message: `Canvas \`${context.path}\` is not valid JSON Canvas.`,
              target: context.path,
            });
            return null;
          }

          return renderCanvas({
            document,
            source: context.path,
            options: resolved,
            resolver: createCanvasResolver(context.contentIndex),
            uiLabels: context.uiLabels,
          });
        },
      },
    ],
    pageTypes: [
      {
        id: "canvas-document",
        paths: ({ manifest, contentIndex, contentSource, diagnostics }) =>
          options.documentPages === true
            ? listCanvasDocumentPaths({
                manifest,
                contentIndex,
                contentSource,
                diagnostics,
              })
            : [],
        outputDependencies: [{ type: "global" }],
        resolve: (context) =>
          options.documentPages === true
            ? resolveCanvasDocument(context, resolved)
            : null,
        resolveRoute: (context) =>
          options.documentPages === true
            ? resolveCanvasDocument(context, resolved)
            : null,
      },
    ],
    onManifestCreated: (context) => {
      runtime.resolve(context.manifest);
    },
    assets: [
      createStyleAsset(PLUGIN_NAME, "@riebeckite/plugin-canvas/style.css"),
    ],
    clientEntries: [
      createClientEntry(PLUGIN_NAME, {
        moduleSpecifier: "@riebeckite/plugin-canvas/client",
        exportName: "initCanvas",
        initializerArguments: "root",
        presenceSelector: "[data-canvas]",
      }),
    ],
  });
}

function resolveCanvasOutputDependencies(
  html: string,
  manifest: { readonly bySlug: ReadonlyMap<string, unknown> },
): readonly (
  | { readonly type: "file"; readonly path: string }
  | { readonly type: "content"; readonly slug: string }
  | { readonly type: "global" }
)[] {
  if (!html.includes("data-canvas=")) return [];
  const files = new Set<string>();
  for (const match of html.matchAll(/data-canvas="([^"]+)"/g)) {
    const source = match[1];
    if (source && source !== "inline") files.add(source);
  }
  const slugs = new Set<string>();
  let unresolved = false;
  for (const match of html.matchAll(/data-canvas-note="([^"]*)"/g)) {
    const encoded = match[1] ?? "";
    let slug = encoded;
    try {
      slug = decodeURIComponent(encoded);
    } catch {
      unresolved = true;
      continue;
    }
    if (manifest.bySlug.has(slug)) slugs.add(slug);
    else unresolved = true;
  }
  if (unresolved || html.includes("rr-canvas-file-unresolved")) {
    return [{ type: "global" }];
  }
  return [
    ...[...files]
      .sort()
      .map((filePath) => ({ type: "file" as const, path: filePath })),
    ...[...slugs].sort().map((slug) => ({ type: "content" as const, slug })),
  ];
}

function validateCanvasOptions(
  options: CanvasOptions | undefined,
): readonly ConfigValidationIssue[] {
  if (!options) return [];

  const issues: ConfigValidationIssue[] = [];
  if (
    options.className !== undefined &&
    (typeof options.className !== "string" || options.className.trim() === "")
  ) {
    issues.push({ path: "className", message: "Expected a non-empty string." });
  }
  if (
    options.language !== undefined &&
    (typeof options.language !== "string" || options.language.trim() === "")
  ) {
    issues.push({ path: "language", message: "Expected a non-empty string." });
  }
  if (!isCanvasRenderMode(options.render)) {
    issues.push({
      path: "render",
      message: 'Expected "static", "client", or "both".',
    });
  }
  if (options.height !== undefined && !isCanvasHeight(options.height)) {
    issues.push({
      path: "height",
      message: "Expected a positive number or a non-empty CSS length string.",
    });
  }
  if (
    options.maxNodes !== undefined &&
    (!Number.isInteger(options.maxNodes) || options.maxNodes <= 0)
  ) {
    issues.push({ path: "maxNodes", message: "Expected a positive integer." });
  }
  if (
    options.documentPages !== undefined &&
    typeof options.documentPages !== "boolean"
  ) {
    issues.push({ path: "documentPages", message: "Expected a boolean." });
  }
  return issues;
}

function isCanvasRenderMode(value: CanvasRenderMode | undefined): boolean {
  return (
    value === undefined ||
    value === "static" ||
    value === "client" ||
    value === "both"
  );
}

function isCanvasHeight(value: number | string): boolean {
  if (typeof value === "number") return Number.isFinite(value) && value > 0;
  return value.trim() !== "";
}
