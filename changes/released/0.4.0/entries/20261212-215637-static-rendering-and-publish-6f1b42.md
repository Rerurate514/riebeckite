---
packages:
  - "@riebeckite/cli"
  - "@riebeckite/core"
  - "@riebeckite/honox"
  - "@riebeckite/plugin-breadcrumbs"
  - "@riebeckite/plugin-navigation"
  - "@riebeckite/plugin-recent-posts"
  - "@riebeckite/plugin-related-posts"
  - "create-riebeckite"
type: changed
breaking: false
migration: ""
pr: ""
issue: ""
adr: ""
---

Static builds reuse navigation, breadcrumb lookups and recent posts across pages, and rank related posts without sorting every candidate. Incremental builds evaluate identical content queries once per build and restore unchanged files with fewer filesystem operations.

On Linux x64, a bundled Rust helper verifies SHA-256 checksums in parallel for publication checks and restored GitHub Actions outputs. Node.js handles verification when the helper is unavailable. Site authors do not need Rust.

New GitHub Actions workflows prepare Wrangler while installing dependencies and building the site, check the publication state branch when verifying the source revision, and transfer fewer cache files. Existing sites can copy the updated revision, Node.js setup, installation, state and cache restoration, and Wrangler preparation steps from the matching npm or pnpm template into `.github/workflows/publish.yml`.
