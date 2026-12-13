---
packages:
  - "@riebeckite/core"
  - "@riebeckite/honox"
  - "@riebeckite/plugin-breadcrumbs"
  - "create-riebeckite"
type: changed
breaking: false
migration: ""
pr: ""
issue: ""
adr: ""
---

Editing a note no longer invalidates sibling pages just because their breadcrumbs link to the same generated folder. A bundled Rust WebAssembly module handles large dependency graphs and simple Markdown links and images, with the existing parsers available for other inputs.

New GitHub Actions workflows use a compact binary build cache and invoke prepared Wrangler directly after the publication gate. Existing workflows keep working. Sites with independent routes can opt into parallel HTML rendering with `RIEBECKITE_SSG_WORKERS=2` or `4`.
