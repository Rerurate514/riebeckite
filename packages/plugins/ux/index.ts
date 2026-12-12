import {
  type ConfigValidationIssue,
  createClientEntry,
  createStyleAsset,
  definePlugin,
} from "@riebeckite/core";
import { injectUxConfig } from "./src/inject.js";
import { resolveUxConfig, type UxOptions } from "./src/options.js";

export type { UxOptions, UxResolvedConfig } from "./src/options.js";

/**
 * Client-only progressive enhancements: a reading progress bar, a
 * back-to-top button.
 *
 * None of the features change the rendered article markup, so the plugin
 * only injects a JSON config element and registers a browser initializer.
 */
export function ux(options: UxOptions = {}) {
  const config = resolveUxConfig(options);

  return definePlugin({
    name: "ux",
    processedContentCache: {
      version: "ux-v1",
      dependencyMode: "none",
    },
    options,
    validateOptions: validateUxOptions,
    assets: [createStyleAsset("ux", "@riebeckite/plugin-ux/style.css")],
    clientEntries: [
      createClientEntry("ux", {
        moduleSpecifier: "@riebeckite/plugin-ux/client",
        exportName: "initUx",
      }),
    ],
    onPostProcessed: (context) => {
      context.content.html = injectUxConfig(context.content.html, config);
    },
    manifestHookFastPathSafe: true,
    onManifestCreated: (context) => {
      for (const entry of context.manifest.publicEntries) {
        const html = injectUxConfig(entry.html, config);
        if (html === entry.html) continue;

        entry.html = html;
      }
    },
  });
}

function validateUxOptions(
  options: UxOptions | undefined,
): readonly ConfigValidationIssue[] {
  if (!options) return [];

  const issues: ConfigValidationIssue[] = [];
  for (const key of ["progress", "backToTop"] as const) {
    if (options[key] !== undefined && typeof options[key] !== "boolean") {
      issues.push({ path: key, message: "Expected a boolean." });
    }
  }

  if (
    options.backToTopLabel !== undefined &&
    (typeof options.backToTopLabel !== "string" ||
      options.backToTopLabel.trim() === "")
  ) {
    issues.push({
      path: "backToTopLabel",
      message: "Expected a non-empty string.",
    });
  }

  return issues;
}
