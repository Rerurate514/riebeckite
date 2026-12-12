---
packages:
  - "@riebeckite/cli"
  - "@riebeckite/core"
  - "@riebeckite/honox"
  - "@riebeckite/node"
  - "@riebeckite/plugin-navigation"
  - "@riebeckite/plugin-related-posts"
  - "@riebeckite/plugin-responsive-image"
  - "@riebeckite/plugin-taxonomy"
  - "create-riebeckite"
type: changed
breaking: false
migration: ""
pr: ""
issue: ""
adr: ""
---

Static builds share a single public content view across pages. Repeat builds defer Markdown plugin loading, scan content in batches, reuse cached aliases and validated client bundles, and skip redundant output checks. Publication checks reuse the build snapshot when the inputs match. New GitHub Actions workflows restore compatible bundle caches and run a single publication gate before deploying to Cloudflare Workers.

Incremental builds track related post candidates on single-language sites and the related tags displayed on each page. Backlink updates stop at direct link targets. Tag and folder pages share a taxonomy index for each manifest. Navigation reuses the same collator when sorting page titles.

Responsive images use a URL index and track changes to each page's rendered markup. Older provenance records are trimmed when retaining them would exceed the 64 MiB build state read limit.
