import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fingerprintContentEntries,
  fingerprintContentMetadata,
} from "../src/content/content_fingerprint.js";
import { ContentManager } from "../src/content/content_manager.js";
import type {
  ContentSourceContent,
  ContentSourceEntry,
} from "../src/content/content_source.js";

test("build plans distinguish binary assets that decode to the same text", async () => {
  const manager = new ContentManager(
    {
      scan: async () => [{ path: "a.png" }, { path: "b.png" }],
      read: async ({ path }) => Uint8Array.of(path === "a.png" ? 254 : 255),
    },
    [],
  );
  try {
    const { currentEntries } = await manager.getBuildPlan();
    assert.equal(currentEntries.length, 2);
    assert.notEqual(
      currentEntries[0]?.fingerprint,
      currentEntries[1]?.fingerprint,
    );
  } finally {
    await manager.dispose();
  }
});

test("ignoring checkout timestamps still detects equal-size asset edits", async (t) => {
  const previous = process.env.RIEBECKITE_IGNORE_FS_TIMESTAMPS;
  process.env.RIEBECKITE_IGNORE_FS_TIMESTAMPS = "1";
  t.after(() => {
    if (previous === undefined)
      delete process.env.RIEBECKITE_IGNORE_FS_TIMESTAMPS;
    else process.env.RIEBECKITE_IGNORE_FS_TIMESTAMPS = previous;
  });
  const entry = { path: "a.png", metadata: { size: 1, modifiedAt: 1 } };
  const [before] = await fingerprintContentEntries([entry], async () =>
    Uint8Array.of(1),
  );
  assert.ok(before);
  const [after] = await fingerprintContentEntries(
    [entry],
    async () => Uint8Array.of(2),
    true,
    { [entry.path]: before },
  );
  assert.notEqual(after?.fingerprint, before.fingerprint);
});

test("fingerprinting keeps read concurrency bounded and returns sorted entries", async () => {
  const entries = Array.from({ length: 200 }, (_, index) => ({
    path: `note-${String(199 - index).padStart(3, "0")}.md`,
  }));
  let activeReads = 0;
  let maxActiveReads = 0;

  const fingerprinted = await fingerprintContentEntries(
    entries,
    async (entry: ContentSourceEntry): Promise<ContentSourceContent> => {
      activeReads += 1;
      maxActiveReads = Math.max(maxActiveReads, activeReads);
      await new Promise((resolve) => setImmediate(resolve));
      activeReads -= 1;
      return `# ${entry.path}`;
    },
  );

  assert.equal(maxActiveReads, 64);
  assert.deepEqual(
    fingerprinted.map(({ entry }) => entry.path),
    [...entries]
      .map((entry) => entry.path)
      .sort((left, right) => left.localeCompare(right)),
  );
});

test("fingerprinting detects equal-size content changes with unchanged metadata", async () => {
  const entry: ContentSourceEntry = {
    path: "note.md",
    metadata: { modifiedAt: 1, size: 5 },
  };
  const fingerprint = async (content: string) =>
    (await fingerprintContentEntries([entry], async () => content))[0]
      ?.fingerprint;

  assert.notEqual(await fingerprint("# One"), await fingerprint("# Two"));
});

test("fingerprinting reuses unchanged non-markdown fingerprints without reading", async () => {
  const entry: ContentSourceEntry = {
    path: "image.png",
    metadata: { createdAt: 1, modifiedAt: 2, size: 3 },
  };
  const [previous] = await fingerprintContentEntries([entry], async () => "a");
  assert.ok(previous);

  const [reused] = await fingerprintContentEntries(
    [entry],
    async () => {
      throw new Error("unchanged asset should not be read");
    },
    true,
    { [entry.path]: previous },
  );

  assert.equal(reused?.fingerprint, previous.fingerprint);
});

test("fingerprinting reuses unchanged non-markdown fingerprints without metadata in the hash", async () => {
  const entry: ContentSourceEntry = {
    path: "image.png",
    metadata: { createdAt: 1, modifiedAt: 2, size: 3 },
  };
  const [previous] = await fingerprintContentEntries(
    [entry],
    async () => "a",
    false,
  );
  assert.ok(previous);

  const [reused] = await fingerprintContentEntries(
    [entry],
    async () => {
      throw new Error("unchanged asset should not be read");
    },
    false,
    {
      [entry.path]: {
        fingerprint: previous.fingerprint,
        metadataFingerprint: fingerprintContentMetadata(entry),
      },
    },
  );

  assert.equal(reused?.fingerprint, previous.fingerprint);
});

test("fingerprinting re-reads markdown when metadata is unchanged", async () => {
  const entry: ContentSourceEntry = {
    path: "note.md",
    metadata: { createdAt: 1, modifiedAt: 2, size: 5 },
  };
  const [previous] = await fingerprintContentEntries(
    [entry],
    async () => "# One",
  );
  assert.ok(previous);

  const [changed] = await fingerprintContentEntries(
    [entry],
    async () => "# Two",
    true,
    { [entry.path]: previous },
  );

  assert.notEqual(changed?.fingerprint, previous.fingerprint);
});

test("fingerprinting detects source metadata changes without rereading etag content", async () => {
  const fingerprint = async (metadata: Record<string, number>) =>
    (
      await fingerprintContentEntries(
        [{ path: "note.md", metadata: { etag: "same", ...metadata } }],
        async () => {
          throw new Error("etag content should not be read");
        },
      )
    )[0]?.fingerprint;

  assert.notEqual(
    await fingerprint({ createdAt: 1, modifiedAt: 2, size: 3 }),
    await fingerprint({ createdAt: 1, modifiedAt: 4, size: 3 }),
  );
  assert.notEqual(
    await fingerprint({ createdAt: 1, modifiedAt: 2, size: 3 }),
    await fingerprint({ createdAt: 5, modifiedAt: 2, size: 3 }),
  );
});
