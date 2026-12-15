import type { NavigationItem } from "./types.js";

export function normalizePath(path: string, language?: string): string {
  if (language && path === `/${language}`) return "/";
  const local =
    language && path.startsWith(`/${language}/`)
      ? path.slice(language.length + 1)
      : path;
  return local.replace(/\/+$/, "") || "/";
}

const targets = new WeakMap<
  readonly NavigationItem[],
  { language?: string; paths: ReadonlySet<string> }
>();

export function navigationTargets(
  items: readonly NavigationItem[],
  language?: string,
): ReadonlySet<string> {
  const cached = targets.get(items);
  if (cached && cached.language === language) return cached.paths;
  const paths = new Set<string>();
  for (const item of items) {
    if (item.href?.startsWith("/")) {
      paths.add(normalizePath(item.href, language));
    }
    if (item.children) {
      for (const path of navigationTargets(item.children, language))
        paths.add(path);
    }
  }
  targets.set(items, { language, paths });
  return paths;
}
