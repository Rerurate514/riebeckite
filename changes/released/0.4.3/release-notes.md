# Riebeckite v0.4.3

Released 2026-12-25.

> **Breaking changes are included.** Read the migration notes before upgrading.

### Changed

- **Breaking:** Excalidraw drawings are now public by default even when `publish: true` is omitted under the `explicit` publish strategy. Explicit `publish`, `visibility`, `publishAt`, `draft: true`, and `private: true` frontmatter values still take precedence. Pass `defaultPublish: false` to require `publish: true` like other Markdown content.
  Packages: `@riebeckite/plugin-excalidraw`
  Migration: Add `publish: false` (or `draft: true` / `private: true`) to Excalidraw frontmatter that must stay unpublished, or use `excalidraw({ defaultPublish: false })` to restore requiring `publish: true`.

### Fixed

- Excalidraw embeddings now render as SVG when an Obsidian drawing's `excalidraw-plugin` frontmatter is quoted or has a trailing YAML comment. Embeddings of `.excalidraw.md` drawings through `![[drawing.excalidraw]]` also resolve together with `@riebeckite/plugin-obsidian-markdown` instead of falling back to a note embed or attachment link.
  Packages: `@riebeckite/plugin-excalidraw`

- Persistent content cache validation now treats a content dependency whose target entry no longer exists as invalid instead of failing the build, so the affected content is rebuilt without the missing dependency.
  Packages: `@riebeckite/core`
  Issue: https://github.com/Rerurate514/riebeckite/issues/25

- Scaffolded sites now override `@hono/node-server` to a Hono 5-compatible version through `package.json` for npm and `pnpm-workspace.yaml` for pnpm, so `npm install` no longer prints peer dependency warnings and `npm ls hono honox --all` succeeds.
  Packages: `create-riebeckite`
  Issue: https://github.com/Rerurate514/riebeckite/issues/23

- Dark themes no longer render light custom node fills with unreadable light label text. Pele now picks a contrasting label color from the node fill, and existing processed-content caches are invalidated so diagrams regenerate with the fix.
  Packages: `@riebeckite/plugin-mermaid-pele`

- Browser bundles now use the Hono DOM JSX runtime for client components, so labels inside buttons and other form controls render correctly in interactive UI such as the text-fragment share popover.
  Packages: `@riebeckite/honox`, `@riebeckite/cli`

---

Full changelog: https://github.com/Rerurate514/riebeckite/blob/v0.4.3/CHANGELOG.md
Compare: https://github.com/Rerurate514/riebeckite/releases/tag/v0.4.3
