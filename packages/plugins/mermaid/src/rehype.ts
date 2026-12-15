import { type PluginCache, reportVFileDiagnostic } from "@riebeckite/core";
import {
  element,
  getStringProperty,
  getTextContent,
  hasClass,
  text,
  visitElements,
} from "./hast.js";
import type {
  ElementNode,
  HastNode,
  MermaidBuildRenderErrorKind,
  MermaidBuildRenderResult,
  MermaidOptions,
  MermaidRenderFailureMode,
  MermaidRenderSession,
  ParentNode,
} from "./types.js";

const DEFAULT_THEME = { light: "default", dark: "dark" };
const CAPTION_PATTERN = /^%%\s*caption\s*:\s*(.+)$/im;

export class MermaidBuildRenderError extends Error {
  readonly kind: MermaidBuildRenderErrorKind;

  constructor(result: Extract<MermaidBuildRenderResult, { ok: false }>) {
    super(`Mermaid build rendering failed: ${result.message}`);
    this.name = "MermaidBuildRenderError";
    this.kind = result.kind;
  }
}

export function rehypeMermaid(
  options: MermaidOptions = {},
  session: MermaidRenderSession,
  cache?: PluginCache,
) {
  const renderMode = options.render ?? "build";
  const theme = options.theme ?? DEFAULT_THEME;

  return async (tree: HastNode, file: unknown) => {
    assertNoPeleRenderer(tree);
    const replacements: Promise<void>[] = [];
    visitElements(tree, (node, parent, index) => {
      if (!parent || index === undefined || !isMermaidCodeBlock(node)) return;
      replacements.push(
        replaceMermaidBlock(parent, index, node, file, {
          render: renderMode,
          theme,
          caption: options.caption !== false,
          fallback: options.fallback !== false,
          onRenderError: options.onRenderError ?? "error",
          session,
          cache,
        }),
      );
    });
    await Promise.all(replacements);
  };
}

async function replaceMermaidBlock(
  parent: ParentNode,
  index: number,
  pre: ElementNode,
  file: unknown,
  options: Required<MermaidOptions> & {
    theme: NonNullable<MermaidOptions["theme"]>;
    onRenderError: MermaidRenderFailureMode;
    session: MermaidRenderSession;
    cache?: PluginCache;
  },
) {
  const code = findDirectChild(pre, "code");
  const source = code
    ? getTextContent(code).trim()
    : getTextContent(pre).trim();
  const caption = options.caption ? extractCaption(source, pre, code) : null;
  const id = `rr-mermaid-${hashSource(source)}`;
  const renderResult = shouldRenderAtBuild(options.render)
    ? await renderStaticSvg(
        id,
        source,
        options.theme,
        file,
        options.session,
        options.cache,
      )
    : null;
  if (renderResult?.ok === false && options.onRenderError === "error") {
    throw new MermaidBuildRenderError(renderResult);
  }
  const staticSvg = renderResult?.ok ? renderResult.svg : null;

  parent.children = parent.children ?? [];
  parent.children[index] = buildFigure({
    id,
    source,
    caption,
    staticSvg,
    fallback: options.fallback,
    clientFallback:
      shouldRenderAtClient(options.render) ||
      (renderResult?.ok === false && options.onRenderError === "client"),
  });
}

function buildFigure(input: {
  id: string;
  source: string;
  caption: string | null;
  staticSvg: string | null;
  fallback: boolean;
  clientFallback: boolean;
}): ElementNode {
  const labelId = `${input.id}-caption`;
  const children: HastNode[] = [];
  if (input.caption) {
    children.push(
      element("figcaption", { id: labelId, className: "rr-mermaid__caption" }, [
        text(input.caption),
      ]),
    );
  }
  children.push(
    element(
      "div",
      {
        className: "rr-mermaid__canvas",
        role: "img",
        ariaLabelledby: input.caption ? labelId : undefined,
        ariaLabel: input.caption ? undefined : "Mermaid diagram",
      },
      input.staticSvg ? [{ type: "raw", value: input.staticSvg }] : [],
    ),
  );
  if (input.fallback) {
    children.push(
      element(
        "details",
        { className: "rr-mermaid__fallback rb-source-fallback" },
        [
          element("summary", {}, [text("Diagram source")]),
          element("pre", {}, [element("code", {}, [text(input.source)])]),
        ],
      ),
    );
  }
  return element(
    "figure",
    {
      className: "rr-mermaid",
      dataRiebeckiteMermaidRenderer: "mermaid",
      dataMermaid:
        input.clientFallback && !input.staticSvg ? "pending" : undefined,
      dataMermaidSource:
        input.clientFallback && !input.staticSvg ? input.source : undefined,
    },
    children,
  );
}

function assertNoPeleRenderer(tree: HastNode): void {
  let hasPeleRenderer = false;
  visitElements(tree, (node) => {
    if (node.properties?.dataRiebeckiteMermaidRenderer === "pele") {
      hasPeleRenderer = true;
    }
  });
  if (hasPeleRenderer) {
    throw new Error(
      "@riebeckite/plugin-mermaid and @riebeckite/plugin-mermaid-pele cannot be enabled together. Enable exactly one Mermaid renderer.",
    );
  }
}

async function renderStaticSvg(
  id: string,
  source: string,
  theme: NonNullable<MermaidOptions["theme"]>,
  file: unknown,
  session: MermaidRenderSession,
  cache?: PluginCache,
): Promise<MermaidBuildRenderResult> {
  const selectedTheme = selectTheme(theme, "light");
  const cacheKey = cache
    ? JSON.stringify({ id, source, theme: selectedTheme })
    : undefined;
  if (cache && cacheKey) {
    try {
      const cached = await cache.get<{ svg?: string }>(cacheKey);
      if (typeof cached?.svg === "string") {
        return { ok: true, svg: cached.svg };
      }
    } catch {
      // Ignore unavailable cache errors
    }
  }
  try {
    const result = await session.render(id, source, selectedTheme);
    if (result.ok === false) {
      reportMermaidDiagnostic(file, result.message, result.kind);
    } else if (cache && cacheKey) {
      await cache.set(cacheKey, { svg: result.svg }).catch(() => undefined);
    }
    return result;
  } catch (error) {
    const message = formatError(error);
    reportMermaidDiagnostic(file, message, "renderer-error");
    return { ok: false, kind: "renderer-error", message };
  }
}

function reportMermaidDiagnostic(
  file: unknown,
  message: string,
  kind: MermaidBuildRenderErrorKind,
) {
  reportVFileDiagnostic(file, {
    source: "@riebeckite/plugin-mermaid",
    ruleId: kind,
    message:
      kind === "invalid-diagram"
        ? `Invalid Mermaid diagram: ${message}`
        : `Mermaid renderer failed: ${message}`,
  });
}

function isMermaidCodeBlock(node: ElementNode): boolean {
  if (node.tagName !== "pre") return false;
  const code = findDirectChild(node, "code");
  return Boolean(code && hasClass(code, "language-mermaid"));
}

function findDirectChild(
  node: ElementNode,
  tagName: string,
): ElementNode | null {
  return (
    node.children?.find(
      (child): child is ElementNode =>
        child.type === "element" && child.tagName === tagName,
    ) ?? null
  );
}

function extractCaption(
  source: string,
  pre: ElementNode,
  code: ElementNode | null,
): string | null {
  const title =
    getStringProperty(pre, "title") ?? getStringProperty(code ?? pre, "title");
  const caption = title ?? source.match(CAPTION_PATTERN)?.[1];
  return caption?.trim() || null;
}

function shouldRenderAtBuild(render: MermaidOptions["render"]): boolean {
  return render === "build" || render === undefined;
}

function shouldRenderAtClient(render: MermaidOptions["render"]): boolean {
  return render === "client";
}

function selectTheme(
  theme: NonNullable<MermaidOptions["theme"]>,
  mode: "light" | "dark",
): string {
  return typeof theme === "string" ? theme : theme[mode];
}

function hashSource(source: string): string {
  let hash = 0;
  for (const char of source) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return Math.abs(hash).toString(36);
}

function formatError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
