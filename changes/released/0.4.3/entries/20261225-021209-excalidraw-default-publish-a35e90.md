---
packages:
  - "@riebeckite/plugin-excalidraw"
type: changed
breaking: true
migration: "Add `publish: false` (or `draft: true` / `private: true`) to Excalidraw frontmatter that must stay unpublished, or use `excalidraw({ defaultPublish: false })` to restore requiring `publish: true`."
pr: ""
issue: ""
adr: ""
---

Excalidraw drawings are now public by default even when `publish: true` is omitted under the `explicit` publish strategy. Explicit `publish`, `visibility`, `publishAt`, `draft: true`, and `private: true` frontmatter values still take precedence. Pass `defaultPublish: false` to require `publish: true` like other Markdown content.
