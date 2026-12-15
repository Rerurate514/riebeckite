import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  ContentManager,
  type ContentManifestEntry,
  type ContentSource,
  type ResolvedRiebeckiteConfig,
  resolveConfig,
  selectLocalizedEntries,
} from "@riebeckite/core";
import { l10n } from "@riebeckite/plugin-l10n";
import {
  buildTaxonomyIndex,
  resolveTaxonomyOptions,
  selectTaxonomyModel,
  taxonomy,
} from "../index.js";
import { taxonomyPageOutputDependencies } from "../taxonomy_output.js";

function source(files: Record<string, string>): ContentSource {
  return {
    async scan() {
      return Object.keys(files).map((path) => ({ path }));
    },
    async read(entry) {
      return files[entry.path] ?? "";
    },
  };
}

const taggedNotes = {
  "alpha.md":
    "---\ntitle: Alpha\npublish: true\ntags:\n  - featured\n---\n\n# Alpha\n",
  "beta.md":
    "---\ntitle: Beta\npublish: true\ntags:\n  - featured\n---\n\n# Beta\n",
};

function manager(
  config: ResolvedRiebeckiteConfig,
  files: Record<string, string> = taggedNotes,
): ContentManager {
  return new ContentManager(source(files), [], { config });
}

function config(): ResolvedRiebeckiteConfig {
  return resolveConfig({
    site: { title: "Test", baseUrl: "https://example.com" },
    plugins: [taxonomy()],
  });
}

test("negotiates taxonomy data by locale query and Accept-Language", () => {
  const models = [
    { locale: "ja", index: { tags: [], folders: [] } },
    { locale: "en", index: { tags: [], folders: [] } },
  ];
  assert.equal(
    selectTaxonomyModel(models, {
      query: { locale: "en" },
      headers: {},
    })?.locale,
    "en",
  );
  assert.equal(
    selectTaxonomyModel(models, {
      query: {},
      headers: { "accept-language": "en-US,en;q=0.8,ja;q=0.6" },
    })?.locale,
    "en",
  );
  assert.equal(
    selectTaxonomyModel(models, {
      query: {},
      headers: { "accept-language": "fr-FR,en;q=0.2,ja;q=0.9" },
    })?.locale,
    "ja",
  );
});

test("validates fallback locale handling in localized taxonomy terms", () => {
  const entry = (
    slug: string,
    language: string,
    translationId: string,
  ): ContentManifestEntry => ({
    slug,
    permalink: language === "ja" ? `/${slug}` : `/${language}/${slug}`,
    publicLocation: {
      slug,
      permalink: language === "ja" ? `/${slug}` : `/${language}/${slug}`,
      language,
      metadata: { "l10n.translationId": translationId },
    },
    title: slug,
    frontmatter: {},
    publishing: { visibility: "public", routable: true, discoverable: true },
    html: "",
    tags: ["featured"],
    links: [],
    backlinks: [],
    assets: [],
  });
  const index = buildTaxonomyIndex(
    selectLocalizedEntries(
      [
        entry("a", "ja", "a"),
        entry("a.en", "en", "a"),
        entry("b.en", "en", "b"),
      ],
      { mode: "current", locale: "en" },
    ),
    resolveTaxonomyOptions(),
    undefined,
    {
      locale: "en",
      localization: { defaultLocale: "ja", locales: ["ja", "en"] },
    },
  );
  assert.deepEqual(
    index.tags.map((term) => [
      term.path,
      term.entries.map((item) => item.slug),
    ]),
    [["/en/tags/featured", ["a.en", "b.en"]]],
  );
});

test("tag pages track displayed related tags independently of other tags", async () => {
  const { entries } = await manager(config()).getManifest();
  const dependencies = (other: string, extra: string) => {
    const { tags } = buildTaxonomyIndex(
      entries.map((entry) => ({
        ...entry,
        tags: entry.slug === "alpha" ? ["featured", other] : [extra],
      })),
      resolveTaxonomyOptions(),
    );
    const featured = tags.find((tag) => tag.value === "featured");
    assert.ok(featured);
    return taxonomyPageOutputDependencies(featured, true);
  };
  const initial = dependencies("shared", "other");
  assert.deepEqual(dependencies("shared", "unrelated"), initial);
  assert.notDeepEqual(dependencies("new", "other"), initial);
});

test("shares the taxonomy index across pages but not across builds", async () => {
  let calls = 0;
  const shared = resolveConfig({
    site: { title: "Test", baseUrl: "https://example.com" },
    plugins: [
      taxonomy({
        resolveTitle: ({ value }) => {
          calls++;
          return value;
        },
      }),
    ],
  });
  const content = manager(shared);
  assert.ok(await content.resolvePage("/tags/featured"));
  const initial = calls;
  assert.ok(initial > 0);
  assert.ok(await content.resolvePage("/tags"));
  assert.equal(calls, initial);

  const next = manager(shared, {
    "alpha.md": taggedNotes["alpha.md"].replace("featured", "other"),
  });
  assert.equal(await next.resolvePage("/tags/featured"), null);
  assert.ok(await next.resolvePage("/tags/other"));
});

test("emits one feed per term and format into the manifest", async () => {
  const manifest = await manager(config()).getManifest();

  assert.deepEqual(
    manifest.generatedOutputs.map((output) => output.path),
    [
      "tags/featured/atom.xml",
      "tags/featured/feed.json",
      "tags/featured/feed.xml",
    ],
  );
});

test("excludes configured slug paths and descendants from taxonomy", async () => {
  const excludedConfig = resolveConfig({
    site: { title: "Test", baseUrl: "https://example.com" },
    plugins: [taxonomy({ exclude: ["Config"] })],
  });
  const manifest = await manager(excludedConfig, {
    "Config/internal.md":
      "---\ntitle: Internal\npublish: true\ntags: [internal]\n---\n",
    "guide/page.md": "---\ntitle: Guide\npublish: true\ntags: [guide]\n---\n",
  }).getManifest();

  const paths = manifest.generatedOutputs.map((output) => output.path);
  assert.ok(paths.includes("tags/guide/feed.xml"));
  assert.ok(paths.includes("folders/guide/feed.xml"));
  assert.equal(
    paths.some((path) => path.includes("Config")),
    false,
  );
});

test("excludes localized taxonomy entries by logical slug rather than translation id", async () => {
  const files = {
    "docs/guide/page.md":
      "---\ntitle: 日本語ページ\npublish: true\ntags: [guide]\n---\n",
    "docs/guide/page.en.md":
      "---\ntitle: English page\npublish: true\ntags: [guide]\n---\n",
  };
  const localizedConfig = (exclude: string[]) =>
    resolveConfig({
      site: { title: "Test", baseUrl: "https://example.com" },
      plugins: [
        l10n({ defaultLang: "ja", languages: ["ja", "en"] }),
        taxonomy({ exclude }),
      ],
    });
  const paths = async (exclude: string[]) =>
    (
      await manager(localizedConfig(exclude), files).getManifest()
    ).generatedOutputs.map((output) => output.path);

  const withoutEnglish = await paths(["docs/guide/page.en"]);
  assert.ok(withoutEnglish.includes("tags/guide/feed.xml"));
  assert.equal(
    withoutEnglish.some((path) => path.startsWith("en/")),
    false,
  );

  const withoutJapanese = await paths(["docs/guide/page"]);
  assert.ok(withoutJapanese.includes("en/tags/guide/feed.xml"));
  assert.equal(
    withoutJapanese.some((path) => path === "tags/guide/feed.xml"),
    false,
  );
});

test("validates taxonomy exclusions", () => {
  const plugin = taxonomy();
  assert.deepEqual(plugin.validateOptions?.({ exclude: "Config" } as never), [
    { path: "exclude", message: "Expected an array." },
  ]);
  assert.deepEqual(plugin.validateOptions?.({ exclude: [""] }), [
    { path: "exclude[0]", message: "Expected a non-empty string." },
  ]);
});

test("allows the no-change fast path after planning feeds", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-taxonomy-"),
  );
  const firstConfig = { ...config(), buildDirectory: directory };
  const first = new ContentManager(source(taggedNotes), [], {
    config: firstConfig,
  });
  await first.build({ incremental: true });
  await first.dispose();

  const second = new ContentManager(source(taggedNotes), [], {
    config: firstConfig,
  });
  await second.getOutputChangeSet({ incremental: true });
  assert.equal(
    await second.getNoChangeFastPathBlockReason({ incremental: true }),
    undefined,
  );
  await second.dispose();
  await fs.rm(directory, { recursive: true, force: true });
});

test("provides tag and folder listings as plugin page types", async () => {
  const content = new ContentManager(
    source({
      ...taggedNotes,
      "guides/intro.md":
        "---\ntitle: Intro\npublish: true\ntags:\n  - featured\n---\n\n# Intro\n",
    }),
    [],
    { config: config() },
  );

  assert.deepEqual(await content.getPagePaths(), [
    "/tags/featured",
    "/folders/guides",
    "/tags",
    "/folders",
  ]);

  const tag = await content.resolvePage("/tags/featured");
  assert.equal(tag?.type, "taxonomy-term");
  assert.match(tag?.body ?? "", /data-rr-taxonomy="tag"/);
  assert.equal(tag?.headTags?.[0]?.tag, "link");

  const folder = await content.resolvePage("/folders/guides");
  assert.equal(folder?.type, "taxonomy-term");
  assert.match(folder?.body ?? "", /data-rr-taxonomy="folder"/);

  const tags = await content.resolvePage("/tags");
  assert.equal(tags?.type, "taxonomy-index");
  assert.match(tags?.body ?? "", /data-rr-taxonomy-index="tag"/);
  assert.match(tags?.body ?? "", /href="\/tags\/featured"/);

  const folders = await content.resolvePage("/folders");
  assert.equal(folders?.type, "taxonomy-index");
  assert.match(folders?.body ?? "", /data-rr-taxonomy-index="folder"/);
  assert.match(folders?.body ?? "", /href="\/folders\/guides"/);
});

test("ignores tags that only appear on non-public entries", async () => {
  const content = new ContentManager(
    source({
      ...taggedNotes,
      "draft.md": "---\ntitle: Draft\ntags: [draft-only]\n---\n\n# Draft\n",
      "unlisted.md":
        "---\ntitle: Unlisted\nvisibility: unlisted\ntags: [unlisted-only]\n---\n\n# Unlisted\n",
    }),
    [],
    { config: config() },
  );

  const tags = await content.resolvePage("/tags");
  assert.match(tags?.body ?? "", /href="\/tags\/featured"/);
  assert.doesNotMatch(tags?.body ?? "", /draft-only|unlisted-only/);
});

test("renders taxonomy index pages under custom base paths", async () => {
  const content = new ContentManager(
    source({
      ...taggedNotes,
      "guides/intro.md":
        "---\ntitle: Intro\npublish: true\ntags:\n  - featured\n---\n\n# Intro\n",
    }),
    [],
    {
      config: resolveConfig({
        site: { title: "Test", baseUrl: "https://example.com" },
        plugins: [
          taxonomy({
            tagsBasePath: "/topics",
            foldersBasePath: "/sections",
          }),
        ],
      }),
    },
  );

  assert.deepEqual(await content.getPagePaths(), [
    "/topics/featured",
    "/sections/guides",
    "/topics",
    "/sections",
  ]);

  const tags = await content.resolvePage("/topics");
  assert.equal(tags?.type, "taxonomy-index");
  assert.match(tags?.body ?? "", /data-rr-taxonomy-index="tag"/);
  assert.match(tags?.body ?? "", /href="\/topics\/featured"/);

  const folders = await content.resolvePage("/sections");
  assert.equal(folders?.type, "taxonomy-index");
  assert.match(folders?.body ?? "", /data-rr-taxonomy-index="folder"/);
  assert.match(folders?.body ?? "", /href="\/sections\/guides"/);

  assert.equal(await content.resolvePage("/tags"), null);
  assert.equal(await content.resolvePage("/folders"), null);
});

test("renders the term feed from the manifest entries", async () => {
  const manifest = await manager(config()).getManifest();
  const rss = manifest.generatedOutputs.find(
    (output) => output.path === "tags/featured/feed.xml",
  );
  const atom = manifest.generatedOutputs.find(
    (output) => output.path === "tags/featured/atom.xml",
  );
  const json = manifest.generatedOutputs.find(
    (output) => output.path === "tags/featured/feed.json",
  );

  assert.ok(typeof rss?.content === "string");
  assert.match(rss.content, /<rss /);
  assert.match(rss.content, /https:\/\/example\.com\/alpha/);
  assert.match(rss.content, /<description>Alpha<\/description>/);
  assert.ok(typeof atom?.content === "string");
  assert.match(atom.content, /<feed /);
  assert.match(atom.content, /https:\/\/example\.com\/alpha/);
  assert.match(atom.content, /<summary>Alpha<\/summary>/);
  assert.ok(typeof json?.content === "string");
  const parsedJson = JSON.parse(json.content) as {
    version: string;
    items: Array<{
      url: string;
      summary: string;
      content_text: string;
      content_html?: string;
    }>;
  };
  assert.equal(parsedJson.version, "https://jsonfeed.org/version/1.1");
  assert.equal(parsedJson.items[0]?.url, "https://example.com/alpha");
  assert.equal(parsedJson.items[0]?.summary, "Alpha");
  assert.equal(parsedJson.items[0]?.content_text, "Alpha");
  assert.equal("content_html" in (parsedJson.items[0] ?? {}), false);
});

test("renders folder JSON feeds with summary content and canonical URLs", async () => {
  const content = new ContentManager(
    source({
      "guides/intro.md":
        "---\ntitle: Intro\npublish: true\ndescription: Intro summary\n---\n\n# Intro\n",
    }),
    [],
    { config: config() },
  );
  const manifest = await content.getManifest();
  const json = manifest.generatedOutputs.find(
    (output) => output.path === "folders/guides/feed.json",
  );

  assert.ok(typeof json?.content === "string");
  const parsedJson = JSON.parse(json.content) as {
    feed_url: string;
    items: Array<{
      url: string;
      summary: string;
      content_text: string;
      content_html?: string;
    }>;
  };
  assert.equal(
    parsedJson.feed_url,
    "https://example.com/folders/guides/feed.json",
  );
  assert.equal(parsedJson.items[0]?.url, "https://example.com/guides/intro");
  assert.equal(parsedJson.items[0]?.summary, "Intro summary");
  assert.equal(parsedJson.items[0]?.content_text, "Intro summary");
  assert.equal("content_html" in (parsedJson.items[0] ?? {}), false);
});
