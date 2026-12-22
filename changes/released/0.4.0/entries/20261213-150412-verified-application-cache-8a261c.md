---
packages:
  - "@riebeckite/cli"
  - "@riebeckite/core"
  - "@riebeckite/honox"
  - "@riebeckite/plugin-recent-posts"
type: changed
breaking: false
migration: ""
pr: ""
issue: ""
adr: ""
---

On fresh checkouts with the standard Vite configuration, builds can start static rendering from verified application bundles. Missing or damaged bundles trigger a rebuild. Both JSON and binary build state reuse serialized records when attaching the final output checksums.

Single-language sites with bounded recent-post lists can use `recentPosts({ dependencyLimit: 10 })` to track changes to the ordered top ten without changing component markup.

Compatible Linux x64 builds can use the bundled Rust engine for Markdown parsing, BLAKE3 source fingerprints, dependency graphs, and parallel work. The generated workflow also uses SQLite for processed notes. Plugins can declare `outputs` with selected input fields and a deferred `compute` function.
