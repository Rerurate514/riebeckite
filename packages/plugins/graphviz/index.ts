import {
  type ConfigValidationIssue,
  createClientEntry,
  createStyleAsset,
  definePlugin,
  type PluginCache,
} from "@riebeckite/core";
import type { GraphvizOptions } from "./src/types.js";

export type {
  GraphvizClientOptions,
  GraphvizEngine,
  GraphvizOptions,
  GraphvizRenderMode,
} from "./src/types.js";
export { GRAPHVIZ_ENGINES } from "./src/types.js";

export function graphviz(options: GraphvizOptions = {}) {
  return definePlugin({
    name: "graphviz",
    order: -10,
    cacheVersion: "graphviz-block-v1",
    processedContentCache: {
      version: "graphviz-v1",
      dependencyMode: "none",
    },
    options,
    validateOptions: validateGraphvizOptions,
    extendHtmlPipeline: (pipeline, context) => {
      pipeline.use(rehypeGraphvizLazy, { options, cache: context.cache });
    },
    assets: [
      createStyleAsset("graphviz", "@riebeckite/plugin-graphviz/style.css"),
    ],
    clientEntries: [
      createClientEntry("graphviz", {
        moduleSpecifier: "@riebeckite/plugin-graphviz/client",
        exportName: "initGraphvizDiagrams",
        initializerArguments: "context",
        presenceSelector: "[data-graphviz='pending']",
      }),
    ],
  });
}

function validateGraphvizOptions(
  options: GraphvizOptions | undefined,
): readonly ConfigValidationIssue[] {
  if (!options) return [];

  const issues: ConfigValidationIssue[] = [];
  if (
    options.render !== undefined &&
    options.render !== "build" &&
    options.render !== "client" &&
    options.render !== "both"
  ) {
    issues.push({
      path: "render",
      message: 'Expected "build", "client", or "both".',
    });
  }
  if (
    options.engine !== undefined &&
    !["dot", "neato", "fdp", "sfdp", "circo", "twopi"].includes(options.engine)
  ) {
    issues.push({
      path: "engine",
      message: 'Expected "dot", "neato", "fdp", "sfdp", "circo", or "twopi".',
    });
  }
  for (const key of ["caption", "fallback"] as const) {
    if (options[key] !== undefined && typeof options[key] !== "boolean") {
      issues.push({ path: key, message: "Expected a boolean." });
    }
  }
  if (
    options.className !== undefined &&
    typeof options.className !== "string"
  ) {
    issues.push({ path: "className", message: "Expected a string." });
  }
  return issues;
}

function rehypeGraphvizLazy(
  settings: { options?: GraphvizOptions; cache?: PluginCache } = {},
) {
  return async (tree: unknown, file: unknown) => {
    const { rehypeGraphviz } = await import("./src/rehype.js");
    const transformer = rehypeGraphviz(
      settings.options ?? {},
      settings.cache,
    ) as (tree: unknown, file: unknown) => Promise<void> | void;
    await transformer(tree, file);
  };
}
