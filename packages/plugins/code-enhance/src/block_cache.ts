import type { JsonValue, PluginCache } from "@riebeckite/core";
import type {
  CodeEnhanceOptions,
  ElementNode,
  HastNode,
  TextNode,
} from "./types.js";

type ParentNode = {
  children?: HastNode[];
};

const PLACEHOLDER_TAG = "riebeckite-code-cache-slot";

type CachedSlot = {
  parent: ParentNode;
  index: number;
  key: string;
  cached?: ElementNode;
};

export type CodeBlockCacheSession = {
  readonly slots: readonly CachedSlot[];
  readonly hasUncachedBlocks: boolean;
  readonly hasInlineHighlight: boolean;
};

export async function prepareCodeBlockCache(
  tree: HastNode,
  options: CodeEnhanceOptions,
  cache: PluginCache,
): Promise<CodeBlockCacheSession> {
  const candidates: CachedSlot[] = [];
  let hasInlineHighlight = false;

  const visit = (node: HastNode): void => {
    const parent = node as ParentNode;
    if (!Array.isArray(parent.children)) return;
    for (let index = 0; index < parent.children.length; index += 1) {
      const child = parent.children[index];
      if (child?.type !== "element") continue;
      const element = child as ElementNode;
      if (element.tagName === "pre") {
        const code = findDirectCode(element);
        if (code) {
          const key = blockCacheKey(code, options);
          candidates.push({ parent, index, key });
          continue;
        }
      }
      if (element.tagName === "code" && hasInlineCodeLang(element)) {
        hasInlineHighlight = true;
      }
      visit(element);
    }
  };
  visit(tree);

  if (candidates.length === 0) {
    return { slots: [], hasUncachedBlocks: false, hasInlineHighlight };
  }

  let hasUncachedBlocks = false;
  await Promise.all(
    candidates.map(async (slot) => {
      try {
        const hit = await cache.get<JsonValue>(slot.key);
        if (isElementNode(hit)) {
          slot.cached = structuredClone(hit);
          if (slot.parent.children) {
            slot.parent.children[slot.index] = {
              type: "element",
              tagName: PLACEHOLDER_TAG,
              properties: {},
              children: [],
            } as ElementNode;
          }
          return;
        }
      } catch {
        // Ignore unavailable cache
      }
      hasUncachedBlocks = true;
    }),
  );

  return { slots: candidates, hasUncachedBlocks, hasInlineHighlight };
}

export async function finalizeCodeBlockCache(
  session: CodeBlockCacheSession,
  cache: PluginCache,
): Promise<void> {
  const writes: Promise<void>[] = [];
  for (const slot of session.slots) {
    const children = slot.parent.children;
    if (!children) continue;
    if (slot.cached) {
      children[slot.index] = slot.cached;
      continue;
    }
    const produced = children[slot.index];
    if (
      produced &&
      produced.type === "element" &&
      (produced as ElementNode).tagName === "figure"
    ) {
      const serializable: JsonValue = JSON.parse(JSON.stringify(produced));
      writes.push(cache.set(slot.key, serializable).catch(() => undefined));
    }
  }
  await Promise.all(writes);
}

function findDirectCode(pre: ElementNode): ElementNode | undefined {
  return pre.children?.find(
    (child): child is ElementNode =>
      child.type === "element" && (child as ElementNode).tagName === "code",
  );
}

function hasInlineCodeLang(code: ElementNode): boolean {
  const text = extractText(code);
  return text.includes("{:") && text.includes("}");
}

function blockCacheKey(code: ElementNode, options: CodeEnhanceOptions): string {
  return JSON.stringify({
    className: code.properties?.className ?? null,
    meta: (code.data as { meta?: unknown } | undefined)?.meta ?? null,
    text: extractText(code),
    theme: options.theme ?? null,
    lineHighlight: options.lineHighlight !== false,
  });
}

function extractText(node: HastNode): string {
  if (isTextNode(node)) return node.value;
  const children = (node as ParentNode).children;
  if (!Array.isArray(children)) return "";
  return children.map(extractText).join("");
}

function isTextNode(node: HastNode): node is TextNode {
  return (
    node.type === "text" && "value" in node && typeof node.value === "string"
  );
}

function isElementNode(value: unknown): value is ElementNode {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (value as { type?: unknown }).type === "element" &&
    typeof (value as { tagName?: unknown }).tagName === "string"
  );
}
