import {
  type ConfigValidationIssue,
  createStyleAsset,
  definePlugin,
  type PostFrontmatter,
} from "@riebeckite/core";
import { remarkExcalidrawMarkdownEmbed } from "./excalidraw_markdown.js";
import {
  isExcalidrawEntry,
  listExcalidrawDocumentPaths,
  renderAttachment,
  resolveExcalidrawDocument,
} from "./excalidraw_scene.js";
import { PLUGIN_NAME } from "./excalidraw_shared.js";
import { createExcalidrawRehypePlugin } from "./src/rehype_embeds.js";
import { createExcalidrawRenderSession } from "./src/render-static.js";
import type { ExcalidrawOptions } from "./src/types.js";

export type { ExcalidrawOptions } from "./src/types.js";

export function excalidraw(options: ExcalidrawOptions = {}) {
  const defaultPublish = options.defaultPublish ?? true;
  const session = createExcalidrawRenderSession();
  const embeds = new Map<string, string>();
  let embedSequence = 0;
  const storeEmbed = (html: string): string => {
    const id = `excalidraw-${++embedSequence}`;
    embeds.set(id, html);
    return id;
  };

  return definePlugin({
    name: PLUGIN_NAME,
    order: -21,
    options,
    validateOptions: validateExcalidrawOptions,
    processedContentCache: {
      version: "excalidraw-v5",
      dependencyMode: "tracked",
    },
    onPostParsed: ({ slug, content }) => {
      if (!defaultPublish) return;
      if (!isExcalidrawEntry({ slug, frontmatter: content.frontmatter }))
        return;
      publishByDefault(content.frontmatter);
    },
    extendMarkdownPipeline: (pipeline, context) => {
      pipeline.use(remarkExcalidrawMarkdownEmbed, {
        contentIndex: context.contentIndex,
        contentSource: context.contentSource,
        session,
        storeEmbed,
      });
    },
    rehypePlugins: [createExcalidrawRehypePlugin(embeds)],
    renderers: [
      {
        name: "excalidraw-embed",
        render: async (context) => renderAttachment(context, session),
      },
    ],
    pageTypes: [
      {
        id: "excalidraw-document",
        paths: ({ manifest }) => listExcalidrawDocumentPaths(manifest),
        outputDependencies: [{ type: "global" }],
        resolve: (context) => resolveExcalidrawDocument(context, session),
        resolveRoute: (context) => resolveExcalidrawDocument(context, session),
      },
    ],
    buildEndFastPathSafe: true,
    buildEnd: async () => {
      embeds.clear();
      await session.dispose();
    },
    dispose: async () => {
      embeds.clear();
      await session.dispose();
    },
    assets: [
      createStyleAsset(PLUGIN_NAME, "@riebeckite/plugin-excalidraw/style.css"),
    ],
  });
}

function publishByDefault(frontmatter: PostFrontmatter): void {
  if (
    frontmatter.publish !== undefined ||
    frontmatter.visibility !== undefined ||
    frontmatter.publishAt !== undefined ||
    frontmatter.private === true ||
    frontmatter.draft === true
  )
    return;
  frontmatter.publish = true;
}

function validateExcalidrawOptions(
  options: ExcalidrawOptions | undefined,
): readonly ConfigValidationIssue[] {
  if (
    options?.defaultPublish !== undefined &&
    typeof options.defaultPublish !== "boolean"
  ) {
    return [{ path: "defaultPublish", message: "Expected a boolean." }];
  }
  return [];
}
