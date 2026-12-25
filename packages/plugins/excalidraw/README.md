# @riebeckite/plugin-excalidraw

<!-- Generated from docs/docs/plugins/excalidraw.md. Edit the canonical documentation in docs/docs/plugins and run `pnpm docs:sync`. -->

Excalidraw drawing rendering for Obsidian wikilinks.

[日本語](./README_ja.md)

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
  `@riebeckite/plugin-obsidian-markdown` and scans `![...](https://github.com/Rerurate514/riebeckite/blob/main/docs/docs/....md)` embeds whose
  target resolves through the content index to a path with no extension,
  `.md`, or `.excalidraw`
- Only Markdown sources with `excalidraw-plugin: parsed` frontmatter are
  rendered here; other targets are left for
  `@riebeckite/plugin-obsidian-markdown`
- `.excalidraw.md` drawings resolve to their Markdown source file for both
  `![drawing.excalidraw](https://github.com/Rerurate514/riebeckite/blob/main/docs/docs/drawing.excalidraw.md)` and `![drawing.excalidraw.md](https://github.com/Rerurate514/riebeckite/blob/main/docs/docs/drawing.excalidraw.md.md)`
- Wikilink aliases can set a size: `![800](https://github.com/Rerurate514/riebeckite/blob/main/docs/docs/drawing.excalidraw.md)` (width) or
  `![800x600](https://github.com/Rerurate514/riebeckite/blob/main/docs/docs/drawing.excalidraw.md)` (width x height)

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

![HW](https://github.com/Rerurate514/riebeckite/blob/main/docs/docs/HW.md)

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

- [Plugin guide](https://github.com/Rerurate514/riebeckite/blob/main/docs/docs/reference/plugin-api.md)
- [`@riebeckite/plugin-obsidian-markdown`](../obsidian-markdown/README.md)
- [`@riebeckite/plugin-attachment`](../attachment/README.md)
