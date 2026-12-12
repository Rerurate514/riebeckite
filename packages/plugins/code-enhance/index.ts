import {
  createClientEntry,
  createStyleAsset,
  defineMarkdownComponent,
  definePlugin,
} from "@riebeckite/core";
import type { CodeCopyProps } from "./src/copy_component.js";
import { renderCodeCopy } from "./src/copy_component.js";
import { rehypeCodeEnhance } from "./src/rehype.js";
import { remarkCodeMeta } from "./src/remark.js";
import type { CodeEnhanceOptions } from "./src/types.js";

export type { CodeCopyProps } from "./src/copy_component.js";
export {
  DEFAULT_COPIED_LABEL,
  DEFAULT_COPY_LABEL,
  initCodeEnhance,
} from "./src/init.js";
export { rehypeCodeEnhance } from "./src/rehype.js";
export { remarkCodeMeta } from "./src/remark.js";
export type {
  CodeEnhanceClientOptions,
  CodeEnhanceOptions,
  CodeEnhanceTheme,
} from "./src/types.js";

export function codeEnhance(options: CodeEnhanceOptions = {}) {
  return definePlugin({
    name: "code-enhance",
    cacheVersion: "code-enhance-block-v1",
    processedContentCache: {
      version: "code-enhance-v3",
      dependencyMode: "none",
    },
    options,
    remarkPlugins: [remarkCodeMeta],
    extendHtmlPipeline: (pipeline, context) => {
      pipeline.use(rehypeCodeEnhance, {
        options,
        uiLabels: context.uiLabels,
        cache: context.cache,
      });
    },
    markdownComponents: [
      defineMarkdownComponent({
        name: "CodeCopy",
        parseProps(props) {
          if (typeof props.text !== "string") {
            throw new Error('CodeCopy requires a string "text" prop.');
          }
          if (props.label !== undefined && typeof props.label !== "string") {
            throw new Error('CodeCopy "label" must be a string.');
          }
          if (
            props.copiedLabel !== undefined &&
            typeof props.copiedLabel !== "string"
          ) {
            throw new Error('CodeCopy "copiedLabel" must be a string.');
          }
          return props as CodeCopyProps;
        },
        render: renderCodeCopy,
        client: {
          moduleSpecifier: "@riebeckite/plugin-code-enhance/copy-component",
        },
      }),
    ],
    assets: [
      createStyleAsset(
        "code-enhance",
        "@riebeckite/plugin-code-enhance/style.css",
      ),
    ],
    clientEntries: [
      createClientEntry("code-enhance", {
        moduleSpecifier: "@riebeckite/plugin-code-enhance/client",
        exportName: "initCodeEnhance",
        publicConfig: {
          ...(options.copyLabel === undefined
            ? {}
            : { copyLabel: options.copyLabel }),
          ...(options.copiedLabel === undefined
            ? {}
            : { copiedLabel: options.copiedLabel }),
        },
        presenceSelector: ".rr-code, [data-code-copy]",
      }),
    ],
  });
}
