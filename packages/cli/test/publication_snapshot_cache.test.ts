import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { resolveConfig, resolveContentBuildStatePath } from "@riebeckite/core";
import { writePublicationSnapshotFile } from "../../integrations/honox/src/ssg_plugin_helpers.js";
import type { RiebeckiteProject } from "../src/application_root.js";
import { readPublicationSnapshotCache } from "../src/publication/snapshot_cache.js";
import { resolveInput } from "./command_fixture.js";

test("build command parses --shard and --merge-shards options", () => {
  const sharded = resolveInput(["build", "--shard", "2/4"]);
  assert.equal(sharded.command.id, "build");
  assert.equal(sharded.options.shard, "2/4");

  const merged = resolveInput([
    "build",
    "--merge-shards",
    "shards/1",
    "--merge-shards",
    "shards/2",
  ]);
  assert.equal(merged.command.id, "build");
  assert.deepEqual(merged.options.mergeShards, ["shards/1", "shards/2"]);

  assert.throws(
    () =>
      resolveInput(["build", "--shard", "1/2", "--merge-shards", "shards/1"]),
    /--shard cannot be combined with --merge-shards/,
  );
});

test("publication snapshot cache hits on unchanged content and invalidates on edit", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "riebeckite-pub-snap-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const contentRoot = path.join(root, "content");
  const buildDir = path.join(root, ".riebeckite", "build");
  await fs.mkdir(contentRoot, { recursive: true });
  await fs.mkdir(buildDir, { recursive: true });
  await fs.writeFile(path.join(contentRoot, "hello.md"), "# Hello\n", "utf8");
  await fs.writeFile(
    path.join(root, "riebeckite.config.ts"),
    "export default {};\n",
    "utf8",
  );
  const config = resolveConfig({
    site: { title: "Test", baseUrl: "https://example.com" },
  });
  const project: RiebeckiteProject = {
    invocationCwd: root,
    projectRoot: root,
    configRoot: root,
    configPath: path.join(root, "riebeckite.config.ts"),
    appRoot: root,
    contentRoot,
    config: {
      ...config,
      buildDirectory: path.join(root, ".riebeckite"),
      outputDirectory: path.join(root, "dist"),
    },
  };

  const contentStatePath = resolveContentBuildStatePath(
    project.config,
    contentRoot,
  );
  await fs.writeFile(
    contentStatePath,
    JSON.stringify({ version: 24, entries: {}, contentIndex: {} }),
    "utf8",
  );
  const markerCompletedAt = "2026-01-10T00:00:00.000Z";
  await writePublicationSnapshotFile({
    root,
    contentRoot,
    contentStatePath,
    configFile: project.configPath,
    markerCompletedAt,
    publicationFingerprint: "pub-fp-1",
    snapshot: {
      entries: [
        {
          slug: "hello",
          permalink: "/hello/",
          title: "Hello",
          visibility: "public",
          fingerprint: "f1",
          contentFingerprint: "cf1",
        },
      ],
      redirects: [],
      outputs: [],
    },
  });

  const expected = {
    markerCompletedAt,
    markerPublicationFingerprint: "pub-fp-1",
  };
  const hit = await readPublicationSnapshotCache(project, expected);
  assert.ok(hit);
  assert.equal(hit.entries.length, 1);
  assert.equal(
    await readPublicationSnapshotCache(project, {
      ...expected,
      markerCompletedAt: "2026-01-10T00:00:01.000Z",
    }),
    undefined,
  );
  await fs.writeFile(project.configPath, "export default [];\n");
  assert.equal(
    await readPublicationSnapshotCache(project, expected),
    undefined,
  );
  await fs.writeFile(project.configPath, "export default {};\n");
  assert.ok(await readPublicationSnapshotCache(project, expected));

  // Editing any note immediately invalidates the cached publication snapshot
  await fs.writeFile(
    path.join(contentRoot, "hello.md"),
    "# Hello updated content\n",
    "utf8",
  );
  const miss = await readPublicationSnapshotCache(project, {
    markerCompletedAt,
    markerPublicationFingerprint: "pub-fp-1",
  });
  assert.equal(miss, undefined);
});
