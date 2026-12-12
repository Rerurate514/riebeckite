import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CONTENT_BUILD_STATE_VERSION,
  type ContentBuildState,
} from "../src/content/content_build_state.js";
import type { ContentChangeSet } from "../src/content/content_change_set.js";
import {
  buildOutputInventory,
  determineOutputChanges,
  type OutputDescriptor,
} from "../src/content/output_dependency.js";
import type {
  ContentManifest,
  ContentManifestEntry,
  ContentRedirect,
} from "../src/types/content_manifest.js";
import type { OutputDependency } from "../src/types/output_dependency.js";
import type { ContentOutputDependencyResolver } from "../src/types/plugin.js";

test("independent content edit affects own page and global outputs only", () => {
  const previous = manifest([entry("a"), entry("b")]);
  const current = manifest([entry("a", { title: "A2" }), entry("b")], {
    generatedOutputs: [
      {
        path: "feed.xml",
        content: "",
        owner: "feed",
        dependencies: [{ type: "global" }],
      },
    ],
  });
  const result = changes(previous, current, { changed: ["a.md"] });

  assert.deepEqual(paths(result.affected), ["a.html", "feed.xml"]);
  assert.deepEqual(paths(result.removed), []);
  assert.equal(result.fullRegenerationRequired, false);
});

test("derived-query dependencies compare every query result", () => {
  const dependencyOutput = (fingerprints: readonly [string, string]) =>
    manifest([entry("a")], {
      generatedOutputs: [
        {
          path: "query.txt",
          content: "",
          owner: "plugin",
          dependencies: [
            {
              type: "derived-query",
              id: "posts",
              fingerprint: fingerprints[0],
            },
            {
              type: "derived-query",
              id: "posts",
              fingerprint: fingerprints[1],
            },
          ],
        },
      ],
    });
  const result = changes(
    dependencyOutput(["first", "stable"]),
    dependencyOutput(["changed", "stable"]),
    {},
  );
  assert.deepEqual(paths(result.affected), ["query.txt"]);
  assert.deepEqual(result.reasons?.get("query.txt"), {
    type: "derived-query",
    id: "posts",
  });
});

test("file-dependent generated output changes only with its source asset", () => {
  const previous = manifest([entry("a")], {
    generatedOutputs: [
      {
        path: "images/logo.png",
        content: "",
        owner: "core",
        dependencies: [{ type: "file", path: "images/logo.png" }],
      },
    ],
  });
  const current = manifest([entry("a")], {
    generatedOutputs: [
      {
        path: "images/logo.png",
        content: "updated",
        owner: "core",
        dependencies: [{ type: "file", path: "images/logo.png" }],
      },
    ],
  });

  const result = changes(previous, current, { changed: ["images/logo.png"] });
  assert.deepEqual(paths(result.affected), ["images/logo.png"]);
});

test("manifest plugin global dependencies affect every content output", () => {
  const previous = manifest([entry("a"), entry("b")]);
  const current = manifest([entry("a", { title: "A2" }), entry("b")]);
  const result = determineOutputChanges({
    manifest: current,
    previousState: {
      version: 4,
      entries: {},
      contentIndex: {},
      manifestEntries: previous.entries,
      outputs: [],
    },
    changeSet: { added: [], changed: ["a.md"], removed: [], unchanged: [] },
    affectedContent: { direct: new Set(["a"]), dependent: new Set() },
    contentOutputDependencies: [{ type: "global" }],
  });

  assert.deepEqual(paths(result.affected), ["a.html", "b.html"]);
});

test("content-query affects only its owner for referenced properties", () => {
  const previous = manifest([entry("base"), entry("note"), entry("other")]);
  const current = manifest([
    entry("base"),
    { ...entry("note"), frontmatter: { title: "note", status: "published" } },
    entry("other"),
  ]);
  const dependencies: ContentOutputDependencyResolver = ({ entry }) =>
    entry.slug === "base"
      ? [{ type: "content-query", properties: ["status"] }]
      : [];

  const result = changes(
    previous,
    current,
    { changed: ["note.md"] },
    [],
    dependencies,
  );

  assert.deepEqual(paths(result.affected), ["base.html", "note.html"]);
  assert.deepEqual(paths(result.unchanged), ["other.html"]);
});

test("repeated queries distinguish properties, unknown reads and build generations", () => {
  const previous = manifest(
    ["a", "b", "c", "d", "note"].map((slug) => entry(slug)),
  );
  const current = manifest(
    previous.entries.map((item) =>
      item.slug === "note"
        ? { ...item, frontmatter: { ...item.frontmatter, status: "published" } }
        : item,
    ),
  );
  const dependencies: ContentOutputDependencyResolver = ({ entry }) => [
    {
      type: "content-query",
      properties: [
        entry.slug === "c" || entry.slug === "d" ? "status" : "file.title",
      ],
      unknown: entry.slug === "b",
    },
  ];
  const changed = changes(
    previous,
    current,
    { changed: ["note.md"] },
    [],
    dependencies,
  );
  assert.deepEqual(paths(changed.affected), [
    "b.html",
    "c.html",
    "d.html",
    "note.html",
  ]);
  const stable = changes(current, current, {}, [], dependencies);
  assert.deepEqual(paths(stable.affected), ["b.html"]);
});

test("content-query tracks discoverable candidate additions and removals", () => {
  const dependency: ContentOutputDependencyResolver = ({ entry }) =>
    entry.slug === "base"
      ? [
          {
            type: "content-query",
            properties: ["status", "file.folder"],
          },
        ]
      : [];
  const base = entry("base");
  const note = entry("notes/note");

  const added = changes(
    manifest([base]),
    manifest([base, note]),
    { added: ["notes/note.md"] },
    [],
    dependency,
  );
  const removed = changes(
    manifest([base, note]),
    manifest([base]),
    { removed: ["notes/note.md"] },
    [],
    dependency,
  );

  assert.deepEqual(paths(added.affected), ["base.html", "notes/note.html"]);
  assert.deepEqual(paths(removed.affected), ["base.html"]);
});

test("public-location dependency leaves unrelated content outputs unchanged", () => {
  const previous = manifest([
    entry("docs"),
    entry("docs/page"),
    entry("other"),
  ]);
  const current = manifest([
    entry("docs"),
    entry("docs/page"),
    entry("other", { title: "Other 2" }),
  ]);
  const result = changes(
    previous,
    current,
    { changed: ["other.md"] },
    [],
    breadcrumbDependencies,
  );

  assert.deepEqual(paths(result.affected), ["other.html"]);
  assert.deepEqual(paths(result.unchanged), ["docs.html", "docs/page.html"]);
});

test("public-location dependency follows its public owner changes", () => {
  const previous = manifest([entry("docs"), entry("docs/page")]);
  const current = manifest([
    entry("docs", { title: "Documentation" }),
    entry("docs/page"),
  ]);
  const result = changes(
    previous,
    current,
    { changed: ["docs.md"] },
    [],
    breadcrumbDependencies,
  );

  assert.deepEqual(paths(result.affected), ["docs.html", "docs/page.html"]);
});

test("previous public-location dependencies invalidate breadcrumbs when an owner becomes draft", () => {
  const previous = manifest([entry("docs"), entry("docs/page")]);
  const draft = {
    ...entry("docs"),
    publishing: {
      visibility: "draft" as const,
      routable: false,
      discoverable: false,
    },
  };
  const page = entry("docs/page");
  const current = manifest([draft, page], {
    publicEntries: [page],
    discoverableEntries: [page],
    byRoutablePermalink: new Map([[page.permalink, page]]),
  });
  const result = changes(
    previous,
    current,
    { changed: ["docs.md"] },
    [],
    breadcrumbDependencies,
  );

  assert.deepEqual(paths(result.affected), ["docs/page.html"]);
  assert.deepEqual(paths(result.removed), ["docs.html"]);
});

test("dynamic dependencies retain the previous target during a dependency transition", () => {
  const a = entry("a");
  const previous = manifest([a, entry("b")]);
  const draftB = {
    ...entry("b"),
    publishing: {
      visibility: "draft" as const,
      routable: false,
      discoverable: false,
    },
  };
  const current = manifest([a, draftB], {
    publicEntries: [a],
    discoverableEntries: [a],
    byRoutablePermalink: new Map([[a.permalink, a]]),
  });
  const resolver: ContentOutputDependencyResolver = ({ entry, manifest }) =>
    entry.slug === "a" && manifest.byRoutablePermalink.has("/b")
      ? [{ type: "content", slug: "b" }]
      : [];

  const result = changes(
    previous,
    current,
    { changed: ["b.md"] },
    [],
    resolver,
  );

  assert.deepEqual(paths(result.affected), ["a.html"]);
  assert.deepEqual(paths(result.removed), ["b.html"]);
});

test("dynamic dependencies stop retaining a replaced target after the transition is saved", () => {
  const a = entry("a");
  const draftB = {
    ...entry("b"),
    publishing: {
      visibility: "draft" as const,
      routable: false,
      discoverable: false,
    },
  };
  const previous = manifest([a, draftB], {
    publicEntries: [a],
    discoverableEntries: [a],
    byRoutablePermalink: new Map([[a.permalink, a]]),
  });
  const current = manifest([a, { ...draftB, title: "B2" }], {
    publicEntries: [a],
    discoverableEntries: [a],
    byRoutablePermalink: new Map([[a.permalink, a]]),
  });
  const resolver: ContentOutputDependencyResolver = ({ entry, manifest }) =>
    entry.slug === "a" && manifest.byRoutablePermalink.has("/b")
      ? [{ type: "content", slug: "b" }]
      : [];

  const result = changes(
    previous,
    current,
    { changed: ["b.md"] },
    [],
    resolver,
  );

  assert.deepEqual(paths(result.affected), []);
  assert.deepEqual(paths(result.unchanged), ["a.html"]);
});

test("a dynamic dependency resolver failure is surfaced", () => {
  assert.throws(
    () =>
      buildOutputInventory(manifest([entry("a")]), [], () => {
        throw new Error("resolver failed");
      }),
    /resolver failed/,
  );
});

test("content output is affected when its dependency fingerprint changed", () => {
  const previous = manifest([entry("a"), entry("b")]);
  const current = manifest([entry("a"), entry("b")]);
  const result = determineOutputChanges({
    manifest: current,
    previousState: {
      version: CONTENT_BUILD_STATE_VERSION,
      entries: {
        "a.md": {
          fingerprint: "a",
          aliases: [],
          dependencies: [],
          linkTargets: [],
          processedContentCacheFingerprint: "before",
        },
        "b.md": {
          fingerprint: "b",
          aliases: [],
          dependencies: [],
          linkTargets: [],
          processedContentCacheFingerprint: "stable",
        },
      },
      contentIndex: {},
      manifestEntries: previous.entries,
      outputs: buildOutputInventory(previous),
    },
    changeSet: { added: [], changed: [], removed: [], unchanged: [] },
    affectedContent: { direct: new Set(), dependent: new Set() },
    contentFingerprints: new Map([
      ["a", "after"],
      ["b", "stable"],
    ]),
  });

  assert.deepEqual(paths(result.affected), ["a.html"]);
  assert.deepEqual(paths(result.unchanged), ["b.html"]);
  assert.equal(result.fullRegenerationRequired, false);
});

test("content fingerprint lookup uses a non-Markdown source path", () => {
  const mdx = { ...entry("a"), sourcePath: "a.mdx" };
  const previous = manifest([mdx, entry("b")]);
  const current = manifest([mdx, entry("b")]);
  const result = determineOutputChanges({
    manifest: current,
    previousState: {
      version: CONTENT_BUILD_STATE_VERSION,
      entries: {
        "a.mdx": {
          fingerprint: "a",
          aliases: [],
          dependencies: [],
          linkTargets: [],
          processedContentCacheFingerprint: "stable",
        },
        "b.md": {
          fingerprint: "b",
          aliases: [],
          dependencies: [],
          linkTargets: [],
          processedContentCacheFingerprint: "stable",
        },
      },
      contentIndex: {},
      manifestEntries: previous.entries,
      outputs: buildOutputInventory(previous),
    },
    changeSet: { added: [], changed: [], removed: [], unchanged: [] },
    affectedContent: { direct: new Set(), dependent: new Set() },
    contentFingerprints: new Map([
      ["a", "stable"],
      ["b", "stable"],
    ]),
  });

  assert.deepEqual(paths(result.affected), []);
  assert.deepEqual(paths(result.unchanged), ["a.html", "b.html"]);
});

test("manifest plugin unknown dependencies require safe full regeneration", () => {
  const current = manifest([entry("a"), entry("b")]);
  const result = determineOutputChanges({
    manifest: current,
    previousState: undefined,
    changeSet: {
      added: [],
      changed: [],
      removed: [],
      unchanged: ["a.md", "b.md"],
    },
    affectedContent: { direct: new Set(), dependent: new Set() },
    contentOutputDependencies: [{ type: "unknown" }],
  });

  assert.equal(result.fullRegenerationRequired, true);
});

test("changed external fingerprints affect only dependent outputs", () => {
  const current = manifest([entry("a"), entry("b")], {
    generatedOutputs: [
      {
        path: "history.json",
        content: "",
        owner: "changelog",
        dependencies: [{ type: "external", id: "git-history" }],
      },
    ],
  });
  const result = determineOutputChanges({
    manifest: current,
    previousState: {
      version: CONTENT_BUILD_STATE_VERSION,
      entries: {},
      contentIndex: {},
      outputs: [
        {
          kind: "content",
          path: "a.html",
          producer: "content:a",
          dependencies: [{ type: "content", slug: "a" }],
        },
        {
          kind: "content",
          path: "b.html",
          producer: "content:b",
          dependencies: [{ type: "content", slug: "b" }],
        },
        {
          kind: "generated",
          path: "history.json",
          producer: "plugin:changelog",
          dependencies: [{ type: "external", id: "git-history" }],
        },
      ],
      externalDependencies: [
        {
          id: "git-history",
          fingerprint: "before",
          scope: { type: "output", paths: ["history.json"] },
        },
      ],
    },
    changeSet: {
      added: [],
      changed: [],
      removed: [],
      unchanged: ["a.md", "b.md"],
    },
    affectedContent: { direct: new Set(), dependent: new Set() },
    externalDependencies: [
      {
        id: "git-history",
        fingerprint: "after",
        scope: { type: "output", paths: ["history.json"] },
        value: null,
      },
    ],
  });

  assert.deepEqual(paths(result.affected), ["history.json"]);
  assert.equal(result.fullRegenerationRequired, false);
});

test("unavailable external dependencies require safe full regeneration", () => {
  const current = manifest([entry("a")]);
  const result = determineOutputChanges({
    manifest: current,
    previousState: undefined,
    changeSet: { added: [], changed: [], removed: [], unchanged: ["a.md"] },
    affectedContent: { direct: new Set(), dependent: new Set() },
    externalDependencyFailures: [{ id: "provider", reason: "timeout" }],
  });
  assert.equal(result.fullRegenerationRequired, true);
});

test("expired external snapshots affect their declared outputs", () => {
  const result = determineOutputChanges({
    manifest: manifest([entry("a")]),
    previousState: {
      version: CONTENT_BUILD_STATE_VERSION,
      entries: {},
      contentIndex: {},
      outputs: [
        {
          kind: "content",
          path: "a.html",
          producer: "content:a",
          dependencies: [
            { type: "content", slug: "a" },
            { type: "external", id: "provider" },
          ],
        },
      ],
      externalDependencies: [
        {
          id: "provider",
          fingerprint: "same",
          scope: { type: "output", paths: ["a.html"] },
          expiresAt: "2000-01-01T00:00:00.000Z",
        },
      ],
    },
    changeSet: { added: [], changed: [], removed: [], unchanged: ["a.md"] },
    affectedContent: { direct: new Set(), dependent: new Set() },
    externalDependencies: [
      {
        id: "provider",
        fingerprint: "same",
        scope: { type: "output", paths: ["a.html"] },
        expiresAt: "2000-01-01T00:00:00.000Z",
        value: null,
      },
    ],
  });

  assert.deepEqual(paths(result.affected), ["a.html"]);
});

test("wikilink changes affect old and new backlink target pages", () => {
  const previous = manifest([
    entry("source", { links: ["old"] }),
    entry("old"),
    entry("new"),
  ]);
  const current = manifest([
    entry("source", { links: ["new"] }),
    entry("old"),
    entry("new"),
  ]);
  const result = changes(previous, current, { changed: ["source.md"] });

  assert.deepEqual(paths(result.affected), [
    "new.html",
    "old.html",
    "source.html",
  ]);
});

test("a linked source title change affects its backlink target page", () => {
  const previous = manifest([
    entry("source", { links: ["target"] }),
    entry("target"),
  ]);
  const current = manifest([
    entry("source", { title: "Renamed source", links: ["target"] }),
    entry("target"),
  ]);
  const result = changes(previous, current, { changed: ["source.md"] });

  assert.deepEqual(paths(result.affected), ["source.html", "target.html"]);
});

test("backlink changes stop at the target without following its outgoing links", () => {
  const previous = manifest([
    entry("source", { links: ["target"] }),
    entry("target", { links: ["other"] }),
    entry("other", { links: ["target"] }),
  ]);
  const current = manifest([
    entry("source"),
    entry("target", { links: ["other"] }),
    entry("other", { links: ["target"] }),
  ]);
  const result = changes(previous, current, { changed: ["source.md"] });

  assert.deepEqual(paths(result.affected), ["source.html", "target.html"]);
  assert.deepEqual(paths(result.unchanged), ["other.html"]);
});

test("embed dependency changes affect embedding page", () => {
  const previous = manifest([
    entry("source", { links: ["embed"] }),
    entry("embed"),
  ]);
  const current = manifest([
    entry("source", { links: ["embed"] }),
    entry("embed", { title: "Embed 2" }),
  ]);
  const result = changes(previous, current, {
    changed: ["embed.md"],
    dependent: ["source"],
  });

  assert.deepEqual(paths(result.affected), ["embed.html", "source.html"]);
});

test("tag changes affect old and new taxonomy plugin pages", () => {
  const previous = manifest([entry("note", { tags: ["old"] })]);
  const current = manifest([entry("note", { tags: ["new"] })]);
  const result = changes(previous, current, { changed: ["note.md"] }, [
    pluginPage("tags/old", [{ type: "tag", tag: "old" }]),
    pluginPage("tags/new", [{ type: "tag", tag: "new" }]),
    pluginPage("tags/stable", [{ type: "tag", tag: "stable" }]),
  ]);

  assert.deepEqual(paths(result.affected), [
    "note.html",
    "tags/new.html",
    "tags/old.html",
  ]);
});

test("add affects new page and collection or global outputs", () => {
  const previous = manifest([entry("a")]);
  const current = manifest([entry("a"), entry("folder/b")]);
  const result = changes(previous, current, { added: ["folder/b.md"] }, [
    pluginPage("folder", [{ type: "folder", folder: "folder" }]),
    pluginPage("feed", [{ type: "global" }]),
  ]);

  assert.deepEqual(paths(result.affected), [
    "feed.html",
    "folder.html",
    "folder/b.html",
  ]);
});

test("content output dependencies do not leak into plugin-owned pages", () => {
  const previous = manifest([entry("a")]);
  const current = manifest([entry("a"), entry("folder/b")]);
  const result = changes(
    previous,
    current,
    { added: ["folder/b.md"] },
    [pluginPage("tag", [{ type: "tag", tag: "unchanged" }])],
    [{ type: "global" }],
  );

  assert.deepEqual(paths(result.affected), ["a.html", "folder/b.html"]);
});

test("tag projection affects the taxonomy tag index", () => {
  const previous = manifest([entry("a", { tags: ["one"] }), entry("b")]);
  const current = manifest([
    entry("a", { tags: ["one"] }),
    entry("b", { tags: ["two"] }),
  ]);
  const result = changes(previous, current, { changed: ["b.md"] }, [
    pluginPage("tags", [{ type: "projection", projection: "taxonomy-tags" }]),
    pluginPage("folders", [
      { type: "projection", projection: "taxonomy-folders" },
    ]),
  ]);

  assert.deepEqual(paths(result.affected), [
    "b.html",
    "folders.html",
    "tags.html",
  ]);
});

test("body-only edits leave navigation and recent-posts projections unchanged", () => {
  const previous = manifest([entry("a"), entry("b")]);
  const current = manifest([entry("a"), entry("b")]);
  const result = changes(previous, current, { changed: ["a.md"] }, [
    pluginPage("nav", [{ type: "projection", projection: "navigation" }]),
    pluginPage("feed", [{ type: "projection", projection: "recent-posts" }]),
  ]);

  assert.deepEqual(paths(result.affected), ["a.html"]);
  assert.deepEqual(paths(result.unchanged), [
    "b.html",
    "feed.html",
    "nav.html",
  ]);
});

test("navigation and recent-posts react to their projected fields", () => {
  const previous = manifest([
    { ...entry("a"), frontmatter: { title: "a", date: "2024-01-01" } },
    { ...entry("b"), frontmatter: { title: "b", date: "2024-01-02" } },
  ]);
  const current = manifest([
    {
      ...entry("a", { title: "A2" }),
      frontmatter: { title: "A2", date: "2024-01-01" },
    },
    { ...entry("b"), frontmatter: { title: "b", date: "2024-01-03" } },
  ]);
  const result = changes(previous, current, { changed: ["a.md", "b.md"] }, [
    pluginPage("nav", [{ type: "projection", projection: "navigation" }]),
    pluginPage("feed", [{ type: "projection", projection: "recent-posts" }]),
  ]);

  assert.deepEqual(paths(result.affected), [
    "a.html",
    "b.html",
    "feed.html",
    "nav.html",
  ]);
});

test("adding and removing entries invalidates navigation and recent-posts", () => {
  const previous = manifest([
    { ...entry("a"), frontmatter: { title: "a", date: "2024-01-01" } },
  ]);
  const added = manifest([
    { ...entry("a"), frontmatter: { title: "a", date: "2024-01-01" } },
    { ...entry("b"), frontmatter: { title: "b", date: "2024-01-02" } },
  ]);
  const addResult = changes(previous, added, { added: ["b.md"] }, [
    pluginPage("nav", [{ type: "projection", projection: "navigation" }]),
    pluginPage("feed", [{ type: "projection", projection: "recent-posts" }]),
  ]);
  assert.deepEqual(paths(addResult.affected), [
    "b.html",
    "feed.html",
    "nav.html",
  ]);

  const removeResult = changes(added, previous, { removed: ["b.md"] }, [
    pluginPage("nav", [{ type: "projection", projection: "navigation" }]),
    pluginPage("feed", [{ type: "projection", projection: "recent-posts" }]),
  ]);
  assert.deepEqual(paths(removeResult.affected), ["feed.html", "nav.html"]);
  assert.deepEqual(paths(removeResult.removed), ["b.html"]);
});

test("full content regeneration still invalidates projections", () => {
  const previous = manifest([entry("a"), entry("b")]);
  const current = manifest([entry("a"), entry("b")]);
  const result = determineOutputChanges({
    manifest: current,
    previousState: {
      version: CONTENT_BUILD_STATE_VERSION,
      entries: {},
      contentIndex: {},
      manifestEntries: previous.entries,
      outputs: buildOutputInventory(previous, [
        pluginPage("nav", [{ type: "projection", projection: "navigation" }]),
      ]),
    },
    changeSet: {
      added: ["a.md", "b.md"],
      changed: [],
      removed: [],
      unchanged: [],
    },
    affectedContent: { direct: new Set(["a", "b"]), dependent: new Set() },
    pluginPageOutputs: [
      pluginPage("nav", [{ type: "projection", projection: "navigation" }]),
    ],
  });

  assert.ok(result.affected.some((output) => output.path === "nav.html"));
});

test("folder dependency affects outputs for nested descendants", () => {
  const previous = manifest([entry("Daily"), entry("Daily/a")]);
  const current = manifest([
    entry("Daily"),
    entry("Daily/a"),
    entry("Daily/a/b/c"),
  ]);
  const result = changes(previous, current, { added: ["Daily/a/b/c.md"] }, [
    pluginPage("index", [{ type: "folder", folder: "Daily" }]),
  ]);

  assert.deepEqual(paths(result.affected), ["Daily/a/b/c.html", "index.html"]);
});

test("delete reports removed page and affected derived outputs", () => {
  const previous = manifest([
    entry("a"),
    entry("folder/b", { tags: ["gone"] }),
  ]);
  const current = manifest([entry("a")]);
  const result = changes(previous, current, { removed: ["folder/b.md"] }, [
    pluginPage("tags/gone", [{ type: "tag", tag: "gone" }]),
    pluginPage("folder", [{ type: "folder", folder: "folder" }]),
  ]);

  assert.deepEqual(paths(result.affected), ["folder.html", "tags/gone.html"]);
  assert.deepEqual(paths(result.removed), ["folder/b.html"]);
});

test("rename and move remove old output and affect new output", () => {
  const previous = manifest([entry("old/path")]);
  const current = manifest([entry("new/path")]);
  const result = changes(previous, current, {
    added: ["new/path.md"],
    removed: ["old/path.md"],
  });

  assert.deepEqual(paths(result.affected), ["new/path.html"]);
  assert.deepEqual(paths(result.removed), ["old/path.html"]);
});

test("alias and redirect outputs follow public redirect lifecycle", () => {
  const previous = manifest([
    entry("note", { redirects: [{ path: "/old", status: 308 }] }),
  ]);
  const current = manifest([
    entry("note", { redirects: [{ path: "/older", status: 308 }] }),
  ]);
  const result = changes(previous, current, { changed: ["note.md"] });

  assert.deepEqual(paths(result.affected), ["note.html", "older.html"]);
  assert.deepEqual(paths(result.removed), ["old.html"]);
});

test("a folder index redirect shares its canonical content output", () => {
  const outputs = buildOutputInventory(
    manifest([
      entry("folder/index", {
        permalink: "/folder/",
        redirects: [{ path: "/folder/index", status: 301 }],
      }),
    ]),
  );

  assert.deepEqual(
    outputs.filter((output) => output.path === "folder/index.html"),
    [
      {
        kind: "content",
        path: "folder/index.html",
        producer: "content:folder/index",
        dependencies: [{ type: "content", slug: "folder/index" }],
      },
    ],
  );
});

test("page type dependencies can narrow affected plugin pages", () => {
  const previous = manifest([entry("a"), entry("b")]);
  const current = manifest([entry("a", { title: "A2" }), entry("b")]);
  const result = changes(previous, current, { changed: ["a.md"] }, [
    pluginPage("preview/a", [{ type: "content", slug: "a" }]),
    pluginPage("preview/b", [{ type: "content", slug: "b" }]),
  ]);

  assert.deepEqual(paths(result.affected), ["a.html", "preview/a.html"]);
  assert.deepEqual(paths(result.unchanged), ["b.html", "preview/b.html"]);
});

test("plugin-generated outputs use declared dependencies", () => {
  const outputs = [
    {
      path: "a.json",
      content: "",
      owner: "data",
      dependencies: [{ type: "content" as const, slug: "a" }],
    },
    {
      path: "b.json",
      content: "",
      owner: "data",
      dependencies: [{ type: "content" as const, slug: "b" }],
    },
  ];
  const previous = manifest([entry("a"), entry("b")], {
    generatedOutputs: outputs,
  });
  const current = manifest([entry("a", { title: "A2" }), entry("b")], {
    generatedOutputs: outputs,
  });
  const result = changes(previous, current, { changed: ["a.md"] });

  assert.deepEqual(paths(result.affected), ["a.html", "a.json"]);
  assert.deepEqual(paths(result.unchanged), ["b.html", "b.json"]);
});

test("plugin or config change can request full output regeneration", () => {
  const current = manifest([entry("a"), entry("b")]);
  const result = determineOutputChanges({
    manifest: current,
    previousState: undefined,
    changeSet: {
      added: ["a.md", "b.md"],
      changed: [],
      removed: [],
      unchanged: [],
    },
    affectedContent: { direct: new Set(["a", "b"]), dependent: new Set() },
  });

  assert.deepEqual(paths(result.affected), ["a.html", "b.html"]);
  assert.equal(result.candidateOutputCount, 2);
});

test("unknown dependency fallback marks output affected and requires full regeneration", () => {
  const previous = manifest([entry("a"), entry("b")]);
  const current = manifest([entry("a", { title: "A2" }), entry("b")], {
    generatedOutputs: [{ path: "plugin.bin", content: "", owner: "plugin" }],
  });
  const result = changes(previous, current, { changed: ["a.md"] }, [
    pluginPage("custom", [{ type: "unknown" }]),
  ]);

  assert.deepEqual(paths(result.affected), [
    "a.html",
    "custom.html",
    "plugin.bin",
  ]);
  assert.equal(result.fullRegenerationRequired, true);
});

test("directory-index plugin pages emit index outputs", () => {
  const outputs = buildOutputInventory(manifest([]), [
    pluginPage("folder", []),
    pluginPage("folder/", []),
  ]);

  assert.deepEqual(
    outputs
      .filter((output) => output.kind === "plugin-page")
      .map((output) => output.path),
    ["folder.html", "folder/index.html"],
  );
});

test("generated output colliding with a content route fails the inventory", () => {
  const current = manifest([entry("note")], {
    generatedOutputs: [{ path: "note.html", content: "HACK", owner: "rogue" }],
  });

  assert.throws(
    () => buildOutputInventory(current),
    /Output path "note\.html" collides with content output owned by "content:note" and generated output owned by "plugin:rogue"/,
  );
});

test("generated output colliding with a plugin page fails the inventory", () => {
  const current = manifest([], {
    generatedOutputs: [{ path: "explore.html", content: "", owner: "rogue" }],
  });

  assert.throws(
    () => buildOutputInventory(current, [pluginPage("explore", [])]),
    /Output path "explore\.html" collides with plugin-page output/,
  );
});

test("plugin pages replace content routes they shadow", () => {
  const outputs = buildOutputInventory(manifest([entry("timeline")]), [
    pluginPage("timeline", []),
  ]);

  assert.deepEqual(
    outputs
      .filter((output) => output.path === "timeline.html")
      .map((output) => output.kind),
    ["plugin-page"],
  );
});

test("a plugin page taking over a content route affects the output without removing it", () => {
  const previous = manifest([entry("timeline")]);
  const current = manifest([entry("timeline")]);
  const result = changes(
    previous,
    current,
    { changed: ["timeline.md"] },
    [pluginPage("timeline", [])],
    [],
    [],
  );

  assert.deepEqual(paths(result.removed), []);
  assert.deepEqual(
    result.affected
      .filter((output) => output.path === "timeline.html")
      .map((output) => output.kind),
    ["plugin-page"],
  );
  assert.deepEqual(result.reasons?.get("timeline.html"), {
    type: "kind-changed",
    previousKind: "content",
  });
});

test("a redirect owned by another entry still collides with a content page", () => {
  assert.throws(
    () =>
      buildOutputInventory(
        manifest([
          entry("note"),
          entry("alias", { redirects: [{ path: "/note", status: 301 }] }),
        ]),
      ),
    /Output path "note\.html" collides with content output owned by "content:note" and redirect output owned by "content:alias:redirect"/,
  );
});

test("redirects and plugin pages cannot overwrite each other", () => {
  assert.throws(
    () =>
      buildOutputInventory(
        manifest([
          entry("note", { redirects: [{ path: "/timeline", status: 308 }] }),
        ]),
        [pluginPage("timeline", [])],
      ),
    /Output path "timeline\.html" collides with redirect output owned by "content:note:redirect" and plugin-page output owned by "plugin:test:page"/,
  );
});

test("equivalent public paths share one output on Windows and POSIX", () => {
  const shadowed = buildOutputInventory(manifest([entry("timeline")]), [
    pluginPage("\\timeline.html", []),
  ]);
  assert.deepEqual(
    shadowed
      .filter((output) => output.path === "timeline.html")
      .map((output) => output.kind),
    ["plugin-page"],
  );
  assert.throws(
    () =>
      buildOutputInventory(manifest([]), [
        pluginPage("guide/", []),
        { ...pluginPage("guide/index", []), producer: "plugin:other:page" },
      ]),
    /Output path "guide\/index\.html" collides with plugin-page output/,
  );
});

function changes(
  previousManifest: ContentManifest,
  currentManifest: ContentManifest,
  change: Partial<ContentChangeSet> & { dependent?: readonly string[] },
  pluginPageOutputs: readonly OutputDescriptor[] = [],
  contentOutputDependencies:
    | readonly OutputDependency[]
    | ContentOutputDependencyResolver = [],
  previousPluginPageOutputs: readonly OutputDescriptor[] = pluginPageOutputs,
) {
  const previousState: ContentBuildState = {
    version: CONTENT_BUILD_STATE_VERSION,
    entries: Object.fromEntries(
      previousManifest.entries.map((item) => [
        `${item.slug}.md`,
        {
          fingerprint: item.title,
          aliases: [],
          dependencies: [],
          linkTargets: [],
        },
      ]),
    ),
    contentIndex: {},
    manifestEntries: previousManifest.entries,
    outputs: [
      ...determineOutputChanges({
        manifest: previousManifest,
        previousState: undefined,
        changeSet: {
          added: previousManifest.entries.map((item) => `${item.slug}.md`),
          changed: [],
          removed: [],
          unchanged: [],
        },
        affectedContent: {
          direct: new Set(previousManifest.entries.map((item) => item.slug)),
          dependent: new Set(),
        },
        pluginPageOutputs: previousPluginPageOutputs,
        contentOutputDependencies,
      }).affected,
    ],
  };
  const changeSet: ContentChangeSet = {
    added: change.added ?? [],
    changed: change.changed ?? [],
    removed: change.removed ?? [],
    unchanged: change.unchanged ?? [],
  };
  return determineOutputChanges({
    manifest: currentManifest,
    previousState,
    changeSet,
    affectedContent: {
      direct: new Set(
        [...changeSet.added, ...changeSet.changed, ...changeSet.removed].map(
          (item) => item.replace(/\.md$/, ""),
        ),
      ),
      dependent: new Set(change.dependent ?? []),
    },
    pluginPageOutputs,
    contentOutputDependencies,
  });
}

const breadcrumbDependencies: ContentOutputDependencyResolver = ({ entry }) =>
  entry.slug === "docs/page"
    ? [{ type: "public-location", pathname: "/docs" }]
    : [];

function manifest(
  entries: readonly ContentManifestEntry[],
  options: Partial<ContentManifest> = {},
): ContentManifest {
  const publicRedirects = new Map<string, ContentRedirect & { slug: string }>();
  for (const item of entries) {
    for (const redirect of item.publicLocation.redirects ?? []) {
      publicRedirects.set(redirect.path, { ...redirect, slug: item.slug });
    }
  }
  return {
    entries: [...entries],
    publicEntries: [...entries],
    discoverableEntries: [...entries],
    bySlug: new Map(entries.map((item) => [item.slug, item])),
    byContentId: new Map(),
    byAlias: new Map(),
    byPermalink: new Map(entries.map((item) => [item.permalink, item])),
    byRoutablePermalink: new Map(entries.map((item) => [item.permalink, item])),
    redirects: publicRedirects,
    publicRedirects,
    byTag: new Map(),
    byAsset: new Map(),
    outgoingLinks: new Map(),
    incomingLinks: new Map(),
    contentIndex: new Map(),
    graph: {} as ContentManifest["graph"],
    assets: [],
    clientEntries: [],
    diagnostics: [],
    generatedOutputs: [],
    folderLocations: new Map(),
    pageRoutes: [],
    pagePaths: [],
    ...options,
  };
}

function entry(
  slug: string,
  options: {
    title?: string;
    tags?: readonly string[];
    links?: readonly string[];
    permalink?: string;
    redirects?: readonly ContentRedirect[];
  } = {},
): ContentManifestEntry {
  return {
    slug,
    permalink: options.permalink ?? `/${slug}`,
    publicLocation: {
      slug,
      permalink: options.permalink ?? `/${slug}`,
      redirects: options.redirects,
    },
    title: options.title ?? slug,
    aliases: [],
    frontmatter: { title: options.title ?? slug },
    publishing: { visibility: "public", routable: true, discoverable: true },
    html: "",
    tags: [...(options.tags ?? [])],
    links: (options.links ?? []).map((target) => ({
      raw: target,
      slug: target,
      kind: "note",
      embed: false,
    })),
    backlinks: [],
    assets: [],
  };
}

function pluginPage(
  path: string,
  dependencies: OutputDescriptor["dependencies"],
): OutputDescriptor {
  return {
    kind: "plugin-page",
    path,
    producer: "plugin:test:page",
    dependencies,
  };
}

function paths(outputs: readonly OutputDescriptor[]): string[] {
  return outputs.map((output) => output.path).sort();
}
