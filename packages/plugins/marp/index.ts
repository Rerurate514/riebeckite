import {
  type ConfigValidationIssue,
  createClientEntry,
  createStyleAsset,
  definePlugin,
} from "@riebeckite/core";
import {
  findMarpDeckEntry,
  listMarpSlidesPaths,
  resolveMarpSlidesPage,
} from "./src/page.js";
import { rehypeMarp } from "./src/rehype.js";
import type { MarpOptions } from "./src/types.js";

export { isMarpDocument } from "./src/rehype.js";
export type {
  MarpBuildRenderResult,
  MarpDeck,
  MarpOptions,
} from "./src/types.js";

const CLASS_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/;

/**
 * Renders ` ```marp ` code blocks as static Marp slide decks at build time.
 *
 * Marp Core is loaded through a dynamic import inside the HTML pipeline, so it
 * never becomes part of the client bundle.
 */
export function marp(options: MarpOptions = {}) {
  return definePlugin({
    name: "marp",
    order: -10,
    cacheVersion: "marp-block-v1",
    processedContentCache: {
      version: "marp-v1",
      dependencyMode: "none",
    },
    options,
    validateOptions: validateMarpOptions,
    extendHtmlPipeline: (pipeline, context) => {
      pipeline.use(() => rehypeMarp(options, context.cache));
    },
    pageTypes: [
      {
        id: "marp-slides",
        directoryIndex: true,
        paths: ({ manifest }) => listMarpSlidesPaths(manifest),
        outputDependencies: ({ manifest, pathname }) => {
          const entry = findMarpDeckEntry(manifest, pathname);
          return entry
            ? [{ type: "content" as const, slug: entry.slug }]
            : [{ type: "unknown" as const }];
        },
        resolve: (context) => resolveMarpSlidesPage(context),
        resolveRoute: (context) => resolveMarpSlidesPage(context),
      },
    ],
    assets: [createStyleAsset("marp", "@riebeckite/plugin-marp/style.css")],
    clientEntries: [
      createClientEntry("marp", {
        moduleSpecifier: "@riebeckite/plugin-marp/client",
        exportName: "initMarpDecks",
        presenceSelector: "figure[data-marp]",
      }),
    ],
  });
}

function validateMarpOptions(
  options: MarpOptions | undefined,
): readonly ConfigValidationIssue[] {
  if (!options) return [];

  const issues: ConfigValidationIssue[] = [];

  if (options.theme !== undefined) {
    if (typeof options.theme !== "string" || options.theme.trim() === "") {
      issues.push({
        path: "theme",
        message: 'Expected a non-empty theme name such as "default".',
      });
    }
  }

  for (const key of ["allowHtml", "math", "inlineSVG", "caption"] as const) {
    if (options[key] !== undefined && typeof options[key] !== "boolean") {
      issues.push({ path: key, message: "Expected a boolean." });
    }
  }

  if (options.className !== undefined) {
    if (
      typeof options.className !== "string" ||
      !CLASS_NAME_PATTERN.test(options.className.trim())
    ) {
      issues.push({
        path: "className",
        message:
          "Expected a CSS class name beginning with a letter (letters, digits, `_`, `-`).",
      });
    }
  }

  return issues;
}
