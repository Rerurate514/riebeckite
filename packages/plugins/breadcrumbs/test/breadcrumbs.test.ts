import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type ContentManifest,
  type ContentManifestEntry,
  createContentManifest,
  type ResolvedRiebeckiteConfig,
  resolveConfig,
} from "@riebeckite/core";
import { breadcrumbs, buildBreadcrumbItems } from "../index.ts";

function makeEntry(
  overrides: Omit<Partial<ContentManifestEntry>, "slug"> & { slug: string },
): ContentManifestEntry {
  const permalink =
    overrides.permalink ??
    (overrides.slug === "index" ? "/" : `/${overrides.slug}`);

  return {
    title: "",
    frontmatter: {},
    html: "",
    publishing: { visibility: "public", routable: true, discoverable: true },
    tags: [],
    links: [],
    backlinks: [],
    assets: [],
    ...overrides,
    slug: overrides.slug,
    permalink,
    publicLocation: overrides.publicLocation ?? {
      slug: overrides.slug,
      permalink,
    },
  };
}

function makeManifest(entries: ContentManifestEntry[]): ContentManifest {
  return createContentManifest({
    entries,
    publicEntries: entries,
    discoverableEntries: entries,
    bySlug: new Map(entries.map((item) => [item.slug, item])),
    folderLocations: new Map(),
  });
}

const config = resolveConfig({
  site: { title: "My Site", baseUrl: "https://example.com" },
});

test("prepends the site title as the home crumb", () => {
  const entry = makeEntry({ slug: "about", title: "About" });
  const items = buildBreadcrumbItems({
    manifest: makeManifest([entry]),
    entry,
    config,
    homeLabel: "",
  });

  assert.deepEqual(items, [
    { name: "My Site", url: "/" },
    { name: "About", url: "/about" },
  ]);
});

test("homeLabel overrides the site title", () => {
  const entry = makeEntry({ slug: "about", title: "About" });
  const items = buildBreadcrumbItems({
    manifest: makeManifest([entry]),
    entry,
    config,
    homeLabel: "Home",
  });

  assert.equal(items[0]?.name, "Home");
});

test("dedupes the home crumb when it matches the current README title", () => {
  const entry = makeEntry({ slug: "README", title: "README" });
  const items = buildBreadcrumbItems({
    manifest: makeManifest([entry]),
    entry,
    config,
    homeLabel: "README",
  });

  assert.deepEqual(items, [{ name: "README", url: "/README" }]);
});

test("omits the home crumb when no label is available", () => {
  const entry = makeEntry({ slug: "about", title: "About" });
  const untitled = {
    ...config,
    site: { ...config.site, title: "" },
  } as ResolvedRiebeckiteConfig;
  const items = buildBreadcrumbItems({
    manifest: makeManifest([entry]),
    entry,
    config: untitled,
    homeLabel: "",
  });

  assert.deepEqual(items, [{ name: "About", url: "/about" }]);
});

test("builds text-only crumbs for folders with no public location", () => {
  const entry = makeEntry({
    slug: "docs/guide/intro",
    title: "Intro",
    permalink: "/n/docs/guide/intro",
  });
  const items = buildBreadcrumbItems({
    manifest: makeManifest([entry]),
    entry,
    config,
    homeLabel: "",
  });

  assert.deepEqual(items, [
    { name: "My Site", url: "/" },
    { name: "N" },
    { name: "Docs" },
    { name: "Guide" },
    { name: "Intro", url: "/n/docs/guide/intro" },
  ]);
});

test("uses the canonical public hierarchy instead of a source folder owner", () => {
  const folder = makeEntry({
    slug: "docs/README",
    title: "Documentation",
    permalink: "/manual/",
  });
  const entry = makeEntry({
    slug: "docs/intro",
    title: "Intro",
    permalink: "/n/docs/intro",
  });
  const items = buildBreadcrumbItems({
    manifest: makeManifest([folder, entry]),
    entry,
    config,
    homeLabel: "",
  });

  assert.deepEqual(items, [
    { name: "My Site", url: "/" },
    { name: "N" },
    { name: "Docs" },
    { name: "Intro", url: "/n/docs/intro" },
  ]);
});

test("omits a leading localized source folder hidden from the permalink", () => {
  const entry = makeEntry({
    slug: "ja/docs/getting-started/quick-start",
    title: "quick-start",
    permalink: "/docs/getting-started/quick-start",
  });
  const items = buildBreadcrumbItems({
    manifest: makeManifest([entry]),
    entry,
    config,
    homeLabel: "",
  });

  assert.deepEqual(
    items.map((item) => item.name),
    ["My Site", "Docs", "Getting-started", "quick-start"],
  );
});

test("uses generated locations registered for the canonical public hierarchy", () => {
  const entry = makeEntry({
    slug: "docs/guide/intro",
    title: "Intro",
    permalink: "/handbook/intro",
  });
  const manifest = makeManifest([entry]);
  manifest.folderLocations.set("docs", { pathname: "/handbook/" });

  const items = buildBreadcrumbItems({
    manifest,
    entry,
    config,
    homeLabel: "",
  });

  assert.deepEqual(items, [
    { name: "My Site", url: "/" },
    { name: "Handbook", url: "/handbook/" },
    { name: "Intro", url: "/handbook/intro" },
  ]);
});

test("does not expose draft folder owner titles or locations", () => {
  const draftOwner = makeEntry({
    slug: "docs/README",
    title: "Private documentation",
    permalink: "/private-docs/",
    publishing: { visibility: "draft", routable: false, discoverable: false },
  });
  const entry = makeEntry({ slug: "docs/page", title: "Page" });
  const items = buildBreadcrumbItems({
    manifest: makeManifest([draftOwner, entry]),
    entry,
    config,
    homeLabel: "",
  });

  assert.deepEqual(items[1], { name: "Docs" });
});

test("declares dependencies for canonical breadcrumb locations", () => {
  const owner = makeEntry({ slug: "docs", permalink: "/handbook" });
  const entry = makeEntry({
    slug: "docs/page",
    permalink: "/handbook/page",
  });
  const manifest = makeManifest([owner, entry]);
  const dependencies = breadcrumbs().resolveContentOutputDependencies?.({
    entry,
    manifest,
  });

  assert.deepEqual(dependencies, [
    { type: "public-location", pathname: "/handbook" },
  ]);
});

test("tracks the generated ancestor URL independently of sibling content", () => {
  const entry = makeEntry({ slug: "docs/page" });
  const manifest = makeManifest([entry]);
  const resolve = () =>
    breadcrumbs().resolveContentOutputDependencies?.({ entry, manifest });
  assert.deepEqual(resolve(), []);
  manifest.folderLocations.set("docs", { folder: "docs", pathname: "/docs/" });
  assert.deepEqual(resolve(), [
    { type: "derived-query", id: "breadcrumbs:/docs", fingerprint: "/docs/" },
  ]);
  manifest.folderLocations.clear();
  assert.deepEqual(resolve(), []);
});

test("returns an empty trail for an empty slug and ignores stray slashes", () => {
  const empty = makeEntry({ slug: "" });
  assert.deepEqual(
    buildBreadcrumbItems({
      manifest: makeManifest([empty]),
      entry: empty,
      config,
      homeLabel: "",
    }),
    [],
  );

  const slashed = makeEntry({
    slug: "/docs/intro/",
    title: "Intro",
    permalink: "/n/docs/intro",
  });
  const items = buildBreadcrumbItems({
    manifest: makeManifest([slashed]),
    entry: slashed,
    config,
    homeLabel: "",
  });
  assert.deepEqual(
    items.map((item) => item.url),
    ["/", undefined, undefined, "/n/docs/intro"],
  );
});

test("validateOptions reports invalid option values", () => {
  const plugin = breadcrumbs();

  assert.deepEqual(plugin.validateOptions?.(undefined), []);
  assert.deepEqual(
    plugin.validateOptions?.({
      homeLabel: "  ",
      className: "ok",
      separator: "/",
      jsonLd: true,
    }),
    [{ path: "homeLabel", message: "Expected a non-empty string." }],
  );

  const issues = plugin.validateOptions?.({
    className: 5,
    jsonLd: "yes",
  } as never);
  assert.deepEqual(issues, [
    { path: "className", message: "Expected a non-empty string." },
    { path: "jsonLd", message: "Expected a boolean." },
  ]);
});
