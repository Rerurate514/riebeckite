---
date: 2026-10-06
title: Excalidraw
---
# Excalidraw

Excalidraw drawing rendering for Obsidian wikilinks.

[日本語](./excalidraw.ja.md)

## Overview

`excalidraw()` renders embedded Excalidraw drawings to inline SVG at build
time. Obsidian Excalidraw Markdown embeds are handled by the plugin's remark
plugin before `@riebeckite/plugin-obsidian-markdown` processes them. Plain
`.excalidraw` JSON embeds and Excalidraw drawings passed to the attachment
renderer are rendered through `renderAttachment`.

## Installation

```sh
npm install @riebeckite/plugin-excalidraw
```

## Usage

```ts
import { defineConfig } from "@riebeckite/core";
import { excalidraw } from "@riebeckite/plugin-excalidraw";
import { obsidianMarkdown } from "@riebeckite/plugin-obsidian-markdown";

export default defineConfig({
  // ...
  plugins: [obsidianMarkdown(), excalidraw()],
});
```

The plugin registers `style.css`. Rendering launches
`chrome-headless-shell` through Puppeteer; install it with
`puppeteer browsers install chrome-headless-shell` if the build reports a
missing browser.

## Supported formats

### `*.excalidraw` — plain JSON scene

A compact Excalidraw export with `elements`, optional `appState`, and
`files`.

### `*.excalidraw.md` — Obsidian Excalidraw drawing

Obsidian "Excalidraw" plugin stores drawings in Markdown. The `## Drawing`
fenced code block is extracted and supports both `json` and lz-string
`compressed-json` variants.

## Behavior

### Markdown embeds

- The plugin's remark plugin runs before
  `@riebeckite/plugin-obsidian-markdown` and scans `![[...]]` embeds whose
  target resolves through the content index to a path with no extension,
  `.md`, or `.excalidraw`
- Only Markdown sources with `excalidraw-plugin: parsed` frontmatter are
  rendered here; other targets are left for
  `@riebeckite/plugin-obsidian-markdown`
- `.excalidraw.md` drawings resolve to their Markdown source file for both
  `![[drawing.excalidraw]]` and `![[drawing.excalidraw.md]]`
- Wikilink aliases can set a size: `![[drawing.excalidraw|800]]` (width) or
  `![[drawing.excalidraw|800x600]]` (width x height)

### Attachment renderer (`renderAttachment`)

- Handles embedded attachments whose path ends in `.excalidraw`,
  `.excalidraw.md`, or `.md`; Markdown files render only when frontmatter has
  `excalidraw-plugin: parsed`, and other files return `null` and fall through
  to the attachment plugin
- Plain `.excalidraw` JSON scenes are handled here
- `.excalidraw.md` drawings passed to this renderer resolve to their Markdown
  source file

### Rendering

- Reads the file under `config.content.directory` (path-traversal safe)
- Parses the scene and renders it to SVG in a headless browser with
  `exportToSvg` from `@excalidraw/excalidraw`
- Inlines the fonts used by the drawing into the SVG; font files are fetched
  during the build
- Missing files, invalid scenes, or out-of-directory paths render an error
  figure and log to the console

#### Live example

The following source is rendered to an inline SVG at build time.

````md
![[HW]]
````

![[HW]]

## Publishing

Excalidraw drawings are treated as public by default, even when
`content.filters.publishStrategy` is `explicit` and the frontmatter has no
`publish: true`. Explicit publishing frontmatter takes precedence: `publish`,
`visibility`, and `publishAt` are respected, and `draft: true` or
`private: true` keeps the drawing unpublished.

Set `defaultPublish: false` to require `publish: true` like other Markdown
content:

```ts
excalidraw({ defaultPublish: false });
```

## Standalone pages

An Excalidraw drawing stored as Markdown is also served as a standalone page
instead of a plain Markdown page. The plugin registers a page type
(`excalidraw-document`) that claims the entry's permalink with a trailing
`.excalidraw` removed.

- Detection: the slug ends in `.excalidraw` (for `*.excalidraw.md`), or the
  frontmatter contains `excalidraw-plugin: parsed`
- `drawing.excalidraw.md` (permalink `/drawing.excalidraw`) is served at
  `/drawing`
- The page body provides its own `<main>` and `<h1>`, and reuses the same
  build-time SVG rendering as embedded wikilinks

The page type resolves before normal content routing, so no extra app route is
required. Only public entries are listed.

## Exports

- `excalidraw(options?)` — plugin factory; `defaultPublish` defaults to `true`
- `ExcalidrawOptions` — plugin options type

## See also

- [Plugin guide](../reference/plugin-api.md)
- [`@riebeckite/plugin-obsidian-markdown`](./obsidian-markdown.md)
- [`@riebeckite/plugin-attachment`](./attachment.md)
