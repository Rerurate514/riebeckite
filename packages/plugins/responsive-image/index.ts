import { createHash } from "node:crypto";
import {
  createStyleAsset,
  definePlugin,
  type PluginManifestContext,
} from "@riebeckite/core";
import { applyResponsiveImages } from "./src/html.js";
import {
  type ResponsiveImageOptions,
  resolveResponsiveImageOptions,
  validateResponsiveImageOptions,
} from "./src/options.js";
import {
  RESPONSIVE_IMAGE_MARKER,
  rehypeResponsiveImage,
} from "./src/rehype.js";
import { collectKnownAssetPaths, IndexedAssetPaths } from "./src/srcset.js";

const PLUGIN_NAME = "responsive-image";

export { applyResponsiveImages } from "./src/html.js";
export type {
  ResolvedResponsiveImageOptions,
  ResponsiveImageOptions,
} from "./src/options.js";
export {
  DEFAULT_RESPONSIVE_IMAGE_CLASS,
  DEFAULT_RESPONSIVE_IMAGE_FORMATS,
  DEFAULT_RESPONSIVE_IMAGE_SIZES,
  DEFAULT_RESPONSIVE_IMAGE_WIDTHS,
  resolveResponsiveImageOptions,
} from "./src/options.js";
export { rehypeResponsiveImage } from "./src/rehype.js";
export { buildResponsiveSrcset, collectKnownAssetPaths } from "./src/srcset.js";
export type {
  ResponsiveImagePlan,
  ResponsiveImageSource,
  ResponsiveImageVariant,
} from "./src/types.js";

/**
 * Build-time responsive image layer.
 *
 * The plugin normalises `loading`, `decoding` and `sizes` on `<img>` elements
 * during the HTML pipeline, then upgrades marked images into `<picture>` /
 * `srcset` markup only when matching sibling variants already exist in the
 * content manifest. It never fabricates URLs and never writes files.
 */
export function responsiveImage(options: ResponsiveImageOptions = {}) {
  const resolved = resolveResponsiveImageOptions(options);

  return definePlugin({
    name: PLUGIN_NAME,
    order: 100,
    optional: ["image-transforms"],
    processedContentCache: {
      version: "responsive-image-v1",
      dependencyMode: "none",
    },
    resolveContentOutputDependencies: ({ entry }) =>
      entry.html.includes(RESPONSIVE_IMAGE_MARKER) ||
      entry.html.includes("<picture")
        ? [
            {
              type: "derived-query",
              id: PLUGIN_NAME,
              fingerprint: createHash("sha256")
                .update(entry.html)
                .digest("hex"),
            },
          ]
        : [],
    options,
    validateOptions: validateResponsiveImageOptions,
    extendHtmlPipeline: (pipeline) => {
      pipeline.use(rehypeResponsiveImage, options);
    },
    manifestHookFastPathSafe: true,
    onManifestCreated: (context: PluginManifestContext) => {
      const knownPaths = new IndexedAssetPaths(
        collectKnownAssetPaths(context.manifest),
      );

      for (const entry of context.manifest.entries) {
        if (!entry.html.includes(RESPONSIVE_IMAGE_MARKER)) continue;

        const html = applyResponsiveImages(entry.html, knownPaths, options);
        if (html === entry.html) continue;

        entry.html = html;
      }

      if (resolved.generate) {
        context.logger.warn(
          "`generate` is reserved: image encoding is not implemented yet, so no images were generated.",
        );
      }
    },
    assets: [
      createStyleAsset(
        PLUGIN_NAME,
        "@riebeckite/plugin-responsive-image/style.css",
      ),
    ],
  });
}
