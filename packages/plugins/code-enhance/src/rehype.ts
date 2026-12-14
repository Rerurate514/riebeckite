import type { PluginCache, UiLabelContext } from "@riebeckite/core";
import rehypePrettyCode from "rehype-pretty-code";
import {
  finalizeCodeBlockCache,
  prepareCodeBlockCache,
} from "./block_cache.js";
import {
  DEFAULT_THEME,
  getDeterministicHighlighter,
} from "./code_enhance_highlight.js";
import {
  normalizeCodeLanguages,
  restoreCodeMeta,
} from "./code_enhance_meta.js";
import { enhancePrettyCodeFigures } from "./code_enhance_pretty.js";
import { mergeClassName } from "./hast.js";
import type { CodeEnhanceOptions, ElementNode, HastNode } from "./types.js";

export function rehypeCodeEnhance(
  input: {
    readonly options?: CodeEnhanceOptions;
    readonly uiLabels?: UiLabelContext;
    readonly cache?: PluginCache;
  } = {},
) {
  const options = input.options ?? {};
  const createPrettyCode = () =>
    rehypePrettyCode({
      getHighlighter: getDeterministicHighlighter,
      theme: (options.theme ?? DEFAULT_THEME) as never,
      keepBackground: false,
      defaultLang: { block: "text", inline: "text" },
      onVisitLine(node: ElementNode) {
        node.properties = {
          ...node.properties,
          className: mergeClassName(
            node.properties?.className,
            "rr-code__line",
          ),
        };
      },
      onVisitHighlightedLine(node: ElementNode) {
        if (options.lineHighlight === false) return;
        node.properties = {
          ...node.properties,
          className: mergeClassName(
            node.properties?.className,
            "rr-code__line--highlighted",
          ),
        };
      },
      onVisitHighlightedChars(node: ElementNode) {
        if (options.lineHighlight === false) return;
        node.properties = {
          ...node.properties,
          className: mergeClassName(
            node.properties?.className,
            "rr-code__chars--highlighted",
          ),
        };
      },
    });

  let prettyCode: ReturnType<typeof rehypePrettyCode> | undefined;
  return async (tree: HastNode, file: unknown) => {
    if (!restoreCodeMeta(tree)) return;
    normalizeCodeLanguages(tree);
    const cacheSession = input.cache
      ? await prepareCodeBlockCache(tree, options, input.cache)
      : undefined;
    const shouldRunPrettyCode =
      !cacheSession ||
      cacheSession.hasUncachedBlocks ||
      cacheSession.hasInlineHighlight;
    if (shouldRunPrettyCode) {
      prettyCode ??= createPrettyCode();
      await (
        prettyCode as (tree: HastNode, file: unknown) => Promise<void> | void
      )(tree, file);
    }
    if (cacheSession && input.cache) {
      await finalizeCodeBlockCache(cacheSession, input.cache);
    }
    enhancePrettyCodeFigures(tree, options, input.uiLabels);
  };
}
