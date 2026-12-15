import type {
  ContentManifest,
  ContentManifestEntry,
  ContentQuerySpec,
  Diagnostic,
  OutputDependency,
} from "@riebeckite/core";
import { parseYaml, queryContentEntries } from "@riebeckite/core";
import {
  createQueryPlaceholderPattern,
  decodeQuerySpec,
  QUERY_ATTRIBUTE,
} from "./placeholder.js";
import { renderQueryError, renderQueryResult, resolveQuery } from "./render.js";
import type { QueryOptions, QuerySpec } from "./types.js";

type QueryRuntime = {
  resolve(manifest: ContentManifest, diagnostics: Diagnostic[]): void;
  dependenciesFor(slug: string): readonly OutputDependency[];
};

const KNOWN_KEYS = new Set([
  "filter",
  "sort",
  "limit",
  "offset",
  "format",
  "columns",
  "excludeSelf",
  "empty",
]);

export function createQueryRuntime(options: QueryOptions): QueryRuntime {
  const dependenciesBySlug = new Map<string, readonly OutputDependency[]>();

  return {
    resolve(manifest, diagnostics) {
      dependenciesBySlug.clear();
      const entries = manifest.discoverableEntries;
      for (const entry of manifest.publicEntries) {
        if (!entry.html.includes(QUERY_ATTRIBUTE)) continue;

        const dependencies: OutputDependency[] = [];
        const html = replacePlaceholders(
          entry,
          entries,
          options,
          diagnostics,
          dependencies,
        );
        if (dependencies.length > 0) {
          dependenciesBySlug.set(entry.slug, dependencies);
        }
        if (html === entry.html) continue;

        entry.html = html;
      }
    },
    dependenciesFor(slug) {
      return dependenciesBySlug.get(slug) ?? [];
    },
  };
}

function replacePlaceholders(
  entry: ContentManifestEntry,
  entries: readonly ContentManifestEntry[],
  options: QueryOptions,
  diagnostics: Diagnostic[],
  dependencies: OutputDependency[],
): string {
  const pattern = createQueryPlaceholderPattern();

  return entry.html.replace(pattern, (_match, encoded: string) => {
    const parsed = parseBlock(entry, encoded, options, diagnostics);
    if (typeof parsed === "string") return parsed;

    const query = resolveQuery(parsed, options);
    dependencies.push(queryOutputDependency(parsed, query));
    const excludeSelf = parsed.excludeSelf ?? options.excludeSelf ?? false;
    const pool = excludeSelf
      ? entries.filter((candidate) => candidate.slug !== entry.slug)
      : entries;

    const querySpec = {
      ...parsed,
      sort: parsed.sort ?? options.defaultSort,
      limit: parsed.limit ?? options.defaultLimit,
    } as ContentQuerySpec;

    const selected = queryContentEntries(pool, querySpec);
    return renderQueryResult(selected, query);
  });
}

function queryOutputDependency(
  spec: QuerySpec,
  resolved: ReturnType<typeof resolveQuery>,
): OutputDependency {
  const properties = new Set<string>(["file.title", "file.permalink"]);
  const filter = spec.filter as Record<string, unknown> | undefined;
  if (filter && typeof filter === "object") {
    for (const key of Object.keys(filter)) {
      if (key === "tag" || key === "tags") properties.add("file.tags");
      else if (key === "folder" || key === "path")
        properties.add("file.folder");
      else properties.add(normalizeQueryProperty(key));
    }
  }
  const sort: unknown = spec.sort;
  if (typeof sort === "string") {
    properties.add(normalizeQueryProperty(sort.replace(/^-/, "")));
  } else if (sort && typeof sort === "object" && "by" in sort) {
    const by = (sort as { by?: unknown }).by;
    if (typeof by === "string") properties.add(normalizeQueryProperty(by));
  }
  for (const column of resolved.columns) {
    properties.add(normalizeQueryProperty(column));
  }
  return {
    type: "content-query",
    properties: [...properties].sort(),
  };
}

function normalizeQueryProperty(field: string): string {
  if (field === "title") return "file.title";
  if (field === "permalink") return "file.permalink";
  if (field === "tags" || field === "tag") return "file.tags";
  if (field === "folder") return "file.folder";
  if (field === "slug") return "file.slug";
  if (field === "path") return "file.path";
  return field;
}

function parseBlock(
  entry: ContentManifestEntry,
  encoded: string,
  options: QueryOptions,
  diagnostics: Diagnostic[],
): QuerySpec | string {
  let source: string;
  try {
    source = decodeQuerySpec(encoded);
  } catch (error) {
    return reportInvalid(
      entry,
      diagnostics,
      `could not be decoded (${formatError(error)})`,
      options,
    );
  }

  let parsed: unknown;
  try {
    parsed = parseYaml(source);
  } catch (error) {
    return reportInvalid(
      entry,
      diagnostics,
      `is not valid YAML (${formatError(error)})`,
      options,
    );
  }

  if (parsed === null || parsed === undefined) return {};

  if (typeof parsed !== "object" || Array.isArray(parsed)) {
    return reportInvalid(entry, diagnostics, "must be a YAML mapping", options);
  }

  const spec = parsed as QuerySpec;
  for (const key of Object.keys(spec)) {
    if (KNOWN_KEYS.has(key)) continue;
    diagnostics.push({
      code: "content-query-unknown-field",
      severity: "warning",
      pluginName: "query",
      slug: entry.slug,
      message: `Unknown query field \`${key}\` was ignored.`,
    });
  }
  return spec;
}

function reportInvalid(
  entry: ContentManifestEntry,
  diagnostics: Diagnostic[],
  reason: string,
  options: QueryOptions,
): string {
  const message = `Query block in \`${entry.slug}\` ${reason}.`;
  diagnostics.push({
    code: "content-query-invalid",
    severity: "error",
    pluginName: "query",
    slug: entry.slug,
    message,
  });
  return renderQueryError(message, options);
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
