---
date: 2026-10-08
title: Build cache
sidebar.label: Build cache
sidebar.order: 50
---

# Build cache

`cache` controls the persistent cache used during builds. It is optional; the integration supplies a suitable directory by default.

| Field | Default | Meaning |
| --- | --- | --- |
| `cache.enabled` | `true` | Set to `false` to disable the persistent cache and rebuild everything. |
| `cache.directory` | `<buildDirectory>/cache` | Overrides where cache entries are stored. Set it to relocate or share the cache; an unset value keeps the integration default. |
| `cache.remote.url` | unset | Base URL of a shared cache (`https://`, `http://`, or `file://`). Entries are addressed as `<url>/<namespace>/<sha256>.json`. |
| `cache.remote.token` | unset | Bearer token sent with HTTP requests. |
| `cache.remote.readOnly` | `false` | Read from the remote cache without writing back. Useful for preview or untrusted CI runs. |
| `cache.remote.timeoutMs` | `5000` | Request timeout for HTTP operations. |

```ts
cache: {
  remote: {
    url: "https://cache.example.com/riebeckite",
    token: process.env.RIEBECKITE_REMOTE_CACHE_TOKEN,
    readOnly: false,
  },
}
```

`RIEBECKITE_REMOTE_CACHE_URL`, `RIEBECKITE_REMOTE_CACHE_TOKEN`, `RIEBECKITE_REMOTE_CACHE_READ_ONLY`, and `RIEBECKITE_REMOTE_CACHE_TIMEOUT_MS` provide the same settings through the environment, which is convenient in CI. Unreachable or failing remote caches log a warning and fall back to the local cache, so a build never fails because of them.

The cache stores processed content and plugin results between builds. Disabling it or moving its directory only affects build performance, not the output; a cold build produces the same result. The HTTP remote backend appends entries without deleting them, so configure lifecycle expiry (for example, an R2 lifecycle rule) on the bucket.

Set `RIEBECKITE_IGNORE_FS_TIMESTAMPS=1` in CI to fingerprint content by content only. Git checkouts reset file modification times, and this avoids needless cache misses.
