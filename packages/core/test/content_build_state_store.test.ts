import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  determineAffectedContent,
  updateDependents,
} from "../src/content/affected_content.js";
import { CONTENT_BUILD_STATE_VERSION } from "../src/content/content_build_state.js";
import {
  decodeBuildState,
  decodePlanState,
  encodeBuildState,
  preparePendingBinary,
} from "../src/content/content_build_state_binary.js";
import {
  savePendingBuildState,
  serializeContentBuildState,
} from "../src/content/content_build_state_io.js";
import { loadContentBuildState } from "../src/content/content_build_state_store.js";
import { isContentBuildState } from "../src/content/content_build_state_validate.js";

test("persisted dependents follow edits, cycles and removed links", () => {
  const entry = (id: string) => ({
    fingerprint: id,
    aliases: [],
    dependencies: [{ kind: "content" as const, id }],
  });
  const entries = {
    "a.md": entry("b"),
    "b.md": entry("c"),
    "old.md": entry("a"),
  };
  const previous = {
    version: CONTENT_BUILD_STATE_VERSION,
    externalDependencies: [],
    contentIndex: {},
    entries,
    dependents: updateDependents(entries),
  };
  const next = {
    "a.md": entries["a.md"],
    "b.md": entry("a"),
    "c.md": entry("a"),
  };
  const state = {
    ...previous,
    entries: next,
    dependents: updateDependents(next, previous),
  };
  assert.equal(isContentBuildState(state), true);
  assert.equal(
    isContentBuildState({ ...state, dependents: previous.dependents }),
    false,
  );
  assert.deepEqual(state.dependents, updateDependents(next));
  assert.deepEqual(previous.dependents["content:a"], ["old.md"]);
  const result = determineAffectedContent(
    { added: [], removed: [], changed: ["b.md"], unchanged: ["a.md", "c.md"] },
    state,
    Object.keys(next),
    new Map(),
  );
  assert.deepEqual([...result.dependent], ["a", "c"]);
});

test("oversized build state drops only the oldest history needed to fit", () => {
  const record = (id: string) => ({
    version: 1 as const,
    buildId: id.repeat(64),
    sources: [],
    transforms: [],
    outputs: [],
  });
  const latest = record("c");
  const state = {
    version: CONTENT_BUILD_STATE_VERSION,
    externalDependencies: [],
    entries: {},
    contentIndex: { 記事: "記事" },
    provenance: latest,
    provenanceHistory: [record("a"), record("b"), latest],
  };
  const expected = { ...state, provenanceHistory: [record("b"), latest] };
  const limit = Buffer.byteLength(JSON.stringify(expected));
  assert.deepEqual(
    JSON.parse(serializeContentBuildState(state, limit)),
    expected,
  );
  assert.deepEqual(JSON.parse(serializeContentBuildState(state, limit - 1)), {
    ...state,
    provenanceHistory: [latest],
  });
  assert.equal(state.provenanceHistory.length, 3);
  const binary = encodeBuildState(state, Infinity);
  assert.deepEqual(decodeBuildState(binary), state);
  assert.deepEqual(decodePlanState(binary), state);
  const framed = preparePendingBinary(state, Infinity)(latest);
  const plan = decodePlanState(framed);
  assert.ok(plan);
  const replacement = { ...record("b"), artifacts: [] };
  const next = preparePendingBinary(
    {
      ...state,
      provenance: replacement,
      provenanceHistory: [replacement],
    },
    Infinity,
    plan,
  )(replacement);
  assert.deepEqual(decodeBuildState(next), {
    ...state,
    provenance: replacement,
    provenanceHistory: [record("a"), latest, replacement],
  });
  assert.deepEqual(
    decodeBuildState(preparePendingBinary(state, framed.length - 1)(latest)),
    expected,
  );
  framed[framed.length - 1] ^= 1;
  assert.equal(decodePlanState(framed), undefined);
  assert.equal(decodeBuildState(framed), undefined);
  assert.ok(binary.length < Buffer.byteLength(JSON.stringify(state)));
  assert.deepEqual(
    decodeBuildState(encodeBuildState(state, binary.length - 1)),
    expected,
  );
  assert.throws(() => decodeBuildState(binary.subarray(0, -1)), SyntaxError);
  assert.equal(
    decodeBuildState(Buffer.concat([binary, Buffer.from([0])])),
    undefined,
  );
  binary[4] = 255;
  assert.equal(decodeBuildState(binary), undefined);
});

for (const format of ["bin", "json"]) {
  test(`${format} artifact updates retain history and never overwrite a replaced state`, async (t) => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "riebeckite-pending-"),
    );
    t.after(() => fs.rm(directory, { recursive: true, force: true }));
    const file = path.join(directory, `content-state.${format}`);
    const provenance = {
      version: 1 as const,
      buildId: "a".repeat(64),
      sources: [],
      transforms: [],
      outputs: [],
    };
    const old = { ...provenance, buildId: "b".repeat(64) };
    const state = {
      version: CONTENT_BUILD_STATE_VERSION,
      entries: {},
      contentIndex: { 記事: "記事" },
      provenance,
      provenanceHistory: [old, provenance],
    };
    const save = await savePendingBuildState(file, state);
    assert.ok(save);
    const latest = { ...provenance, artifacts: [] };
    await save(latest);
    const data = await fs.readFile(file);
    assert.deepEqual(
      format === "bin" ? decodeBuildState(data) : JSON.parse(data.toString()),
      {
        ...state,
        provenance: latest,
        provenanceHistory: [old, latest],
      },
    );
    const changed = { ...state, contentIndex: { 記事: "変更" } };
    const replacement =
      format === "bin"
        ? encodeBuildState(changed, Infinity)
        : Buffer.from(JSON.stringify(changed));
    await fs.writeFile(file, replacement);
    await save(latest);
    assert.deepEqual(await fs.readFile(file), replacement);
  });
}

test("corrupted output state safely falls back to a cold content build", async (t) => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-content-state-"),
  );
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const statePath = path.join(directory, "content-state.json");

  for (const outputs of [
    {},
    [{ kind: "content", path: "a.html", producer: "content:a" }],
    [
      {
        kind: "content",
        path: "a.html",
        producer: "content:a",
        dependencies: [{ type: "content" }],
      },
    ],
    [
      {
        kind: "content",
        path: "../a.html",
        producer: "content:a",
        dependencies: [],
      },
    ],
  ]) {
    await fs.writeFile(
      statePath,
      JSON.stringify({
        version: CONTENT_BUILD_STATE_VERSION,
        entries: {},
        contentIndex: {},
        outputs,
      }),
      "utf8",
    );

    assert.equal(await loadContentBuildState(statePath), undefined);
  }
});

test("valid output state remains reusable", async (t) => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-content-state-"),
  );
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const statePath = path.join(directory, "content-state.json");
  const state = {
    version: CONTENT_BUILD_STATE_VERSION,
    entries: {},
    contentIndex: {},
    externalDependencies: [],
    outputs: [
      {
        kind: "content",
        path: "a.html",
        producer: "content:a",
        dependencies: [
          { type: "content", slug: "a" },
          { type: "tag", tag: "tag" },
          { type: "folder", folder: "folder" },
          { type: "file", path: "assets/logo.png" },
          { type: "public-location", pathname: "/notes/a" },
          { type: "global" },
          { type: "unknown" },
        ],
      },
      {
        kind: "redirect",
        path: "old.html",
        producer: "content:a:redirect",
        dependencies: [],
      },
      {
        kind: "plugin-page",
        path: "explore/index.html",
        producer: "plugin:explore",
        dependencies: [],
      },
      {
        kind: "generated",
        path: "feed.xml",
        producer: "plugin:feed",
        dependencies: [],
      },
      {
        kind: "content",
        path: "~drafts.html",
        producer: "content:~drafts",
        dependencies: [],
      },
      {
        kind: "content",
        path: "C:note.html",
        producer: "content:C:note",
        dependencies: [],
      },
    ],
  };
  await fs.writeFile(statePath, JSON.stringify(state), "utf8");

  assert.deepEqual(await loadContentBuildState(statePath), state);
});

test("content fingerprints with metadata keep provenance state reusable", async (t) => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-content-state-"),
  );
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const statePath = path.join(directory, "content-state.json");
  for (const fingerprint of [
    `sha256:${"b".repeat(64)}:{"createdAt":1,"modifiedAt":2,"size":3}`,
    "hash:content-hash",
    'etag:"content-etag"',
  ]) {
    const state = {
      version: CONTENT_BUILD_STATE_VERSION,
      entries: {
        "a.md": {
          fingerprint,
          aliases: [],
          dependencies: [],
          linkTargets: [],
        },
      },
      contentIndex: { a: "a" },
      externalDependencies: [],
      provenance: {
        version: 1,
        buildId: "a".repeat(64),
        sources: [
          {
            id: "source:a.md",
            contentId: "a",
            path: "a.md",
            fingerprint,
            type: "markdown",
            visibility: "public",
            evidence: "deterministic",
          },
        ],
        transforms: [],
        outputs: [],
      },
    };
    await fs.writeFile(statePath, JSON.stringify(state), "utf8");

    assert.deepEqual(await loadContentBuildState(statePath), state);
  }
});

test("a state without output inventory remains valid", async (t) => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-content-state-"),
  );
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const statePath = path.join(directory, "content-state.json");
  await fs.writeFile(
    statePath,
    JSON.stringify({
      version: CONTENT_BUILD_STATE_VERSION,
      entries: {},
      contentIndex: {},
      externalDependencies: [],
    }),
    "utf8",
  );

  assert.deepEqual(await loadContentBuildState(statePath), {
    version: CONTENT_BUILD_STATE_VERSION,
    entries: {},
    contentIndex: {},
    externalDependencies: [],
  });
});

test("an incompatible content build state safely falls back to a cold build", async (t) => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "riebeckite-content-state-"),
  );
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const statePath = path.join(directory, "content-state.json");
  for (const version of [17, CONTENT_BUILD_STATE_VERSION + 1]) {
    await fs.writeFile(
      statePath,
      JSON.stringify({
        version,
        entries: {},
        contentIndex: {},
      }),
      "utf8",
    );

    assert.equal(
      await loadContentBuildState(statePath),
      undefined,
      String(version),
    );
  }
});
