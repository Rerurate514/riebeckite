---
packages:
  - "@riebeckite/plugin-excalidraw"
type: fixed
breaking: false
migration: ""
pr: ""
issue: ""
adr: ""
---

Excalidraw embeddings now render as SVG when an Obsidian drawing's `excalidraw-plugin` frontmatter is quoted or has a trailing YAML comment. Embeddings of `.excalidraw.md` drawings through `![[drawing.excalidraw]]` also resolve together with `@riebeckite/plugin-obsidian-markdown` instead of falling back to a note embed or attachment link.
