# Riebeckite v0.4.0

Released 2026-12-15.

### Changed

- Static builds share a single public content view across pages. Repeat builds defer Markdown plugin loading, scan content in batches, reuse cached aliases and validated client bundles, and skip redundant output checks. Publication checks reuse the build snapshot when the inputs match. New GitHub Actions workflows restore compatible bundle caches and run a single publication gate before deploying to Cloudflare Workers.

  Incremental builds track related post candidates on single-language sites and the related tags displayed on each page. Backlink updates stop at direct link targets. Tag and folder pages share a taxonomy index for each manifest. Navigation reuses the same collator when sorting page titles.

  Responsive images use a URL index and track changes to each page's rendered markup. Older provenance records are trimmed when retaining them would exceed the 64 MiB build state read limit.
  Packages: `@riebeckite/cli`, `@riebeckite/core`, `@riebeckite/honox`, `@riebeckite/node`, `@riebeckite/plugin-navigation`, `@riebeckite/plugin-related-posts`, `@riebeckite/plugin-responsive-image`, `@riebeckite/plugin-taxonomy`, `create-riebeckite`

- More plugins support skipping unchanged builds. Incremental builds track which pages depend on queries and views, and reuse rendered diagrams, code blocks, slides, and social preview images.
  Packages: `@riebeckite/plugin-analytics`, `@riebeckite/plugin-bases`, `@riebeckite/plugin-canvas`, `@riebeckite/plugin-code-enhance`, `@riebeckite/plugin-d2`, `@riebeckite/plugin-dataview`, `@riebeckite/plugin-diff`, `@riebeckite/plugin-discord-embed`, `@riebeckite/plugin-excalibrain`, `@riebeckite/plugin-flashcards`, `@riebeckite/plugin-gallery`, `@riebeckite/plugin-graphviz`, `@riebeckite/plugin-icons`, `@riebeckite/plugin-kanban`, `@riebeckite/plugin-l10n`, `@riebeckite/plugin-marp`, `@riebeckite/plugin-mermaid`, `@riebeckite/plugin-og-image`, `@riebeckite/plugin-query`, `@riebeckite/plugin-rename`, `@riebeckite/plugin-series`, `@riebeckite/plugin-ux`, `@riebeckite/plugin-vault-heatmap`, `@riebeckite/plugin-webmention`

- Static builds reuse navigation, breadcrumb lookups and recent posts across pages, and rank related posts without sorting every candidate. Incremental builds evaluate identical content queries once per build and restore unchanged files with fewer filesystem operations.

  On Linux x64, a bundled Rust helper verifies SHA-256 checksums in parallel for publication checks and restored GitHub Actions outputs. Node.js handles verification when the helper is unavailable. Site authors do not need Rust.

  New GitHub Actions workflows prepare Wrangler while installing dependencies and building the site, check the publication state branch when verifying the source revision, and transfer fewer cache files. Existing sites can copy the updated revision, Node.js setup, installation, state and cache restoration, and Wrangler preparation steps from the matching npm or pnpm template into `.github/workflows/publish.yml`.
  Packages: `@riebeckite/cli`, `@riebeckite/core`, `@riebeckite/honox`, `@riebeckite/plugin-breadcrumbs`, `@riebeckite/plugin-navigation`, `@riebeckite/plugin-recent-posts`, `@riebeckite/plugin-related-posts`, `create-riebeckite`

- Editing a note no longer invalidates sibling pages just because their breadcrumbs link to the same generated folder. A bundled Rust WebAssembly module handles large dependency graphs and simple Markdown links and images, with the existing parsers available for other inputs.

  New GitHub Actions workflows use a compact binary build cache and invoke prepared Wrangler directly after the publication gate. Existing workflows keep working. Sites with independent routes can opt into parallel HTML rendering with `RIEBECKITE_SSG_WORKERS=2` or `4`.
  Packages: `@riebeckite/core`, `@riebeckite/honox`, `@riebeckite/plugin-breadcrumbs`, `create-riebeckite`

- On fresh checkouts with the standard Vite configuration, builds can start static rendering from verified application bundles. Missing or damaged bundles trigger a rebuild. Both JSON and binary build state reuse serialized records when attaching the final output checksums.

  Single-language sites with bounded recent-post lists can use `recentPosts({ dependencyLimit: 10 })` to track changes to the ordered top ten without changing component markup.

  Compatible Linux x64 builds can use the bundled Rust engine for Markdown parsing, BLAKE3 source fingerprints, dependency graphs, and parallel work. The generated workflow also uses SQLite for processed notes. Plugins can declare `outputs` with selected input fields and a deferred `compute` function.
  Packages: `@riebeckite/cli`, `@riebeckite/core`, `@riebeckite/honox`, `@riebeckite/plugin-recent-posts`

- New GitHub Actions workflows fetch external content while setting up Node.js, installing dependencies and restoring caches. The checkout must succeed before the build starts. Install scripts run before `content/` is available.
  Packages: `create-riebeckite`

- `riebeckite publish gate --build` checks configuration, builds and validates publication approvals in one process. Incremental builds reuse a reverse dependency index and carry forward verified, compressed history in binary build state. GitHub Actions avoids redundant file metadata checks after native SHA-256 verification.

  New Cloudflare workflows install project dependencies while restoring publication state and preparing Wrangler. They run a compatible local or cached Wrangler directly and report deployment time in the job summary. Existing workflows can keep the separate commands.
  Packages: `@riebeckite/cli`, `@riebeckite/core`, `@riebeckite/honox`, `create-riebeckite`

- Generated GitHub Actions workflows download large external content repositories in parallel. If a batch fails, Git fetches the remaining files during checkout before the build starts.
  Packages: `create-riebeckite`

- Static builds reuse the rendered markup of whole inactive navigation subtrees, including items with children whose pages are not open. Previously only childless items were reused, so every parent in the sidebar and header was re-rendered on each page. A subtree that contains the current page is still rendered per page so the active state and expansion stay correct, and cached sidebar markup is keyed by the collapsible, native details, and label options so different option sets no longer share results.
  Packages: `@riebeckite/plugin-navigation`

### Fixed

- Incremental builds hash binary assets directly instead of decoding them as UTF-8. This speeds up builds with large attachments and detects same-size asset changes when filesystem timestamps are ignored.
  Packages: `@riebeckite/core`

- Incremental builds record bibliography file dependencies separately for each page, and pages without citations no longer read or invalidate on bibliography files.
  Packages: `@riebeckite/plugin-citations`

---

Full changelog: https://github.com/Rerurate514/riebeckite/blob/v0.4.0/CHANGELOG.md
Compare: https://github.com/Rerurate514/riebeckite/releases/tag/v0.4.0
