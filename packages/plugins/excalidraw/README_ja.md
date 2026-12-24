# @riebeckite/plugin-excalidraw

<!-- Generated from docs/docs/plugins/excalidraw.ja.md. Edit the canonical documentation in docs/docs/plugins and run `pnpm docs:sync`. -->

Obsidian の Excalidraw 埋め込みを SVG として表示するプラグインです。

[English](./README.md)

## できること

`excalidraw()` は埋め込まれた Excalidraw の描画をビルド時にインライン SVG へ変換します。Obsidian Excalidraw の Markdown 埋め込みは、`@riebeckite/plugin-obsidian-markdown` より先にプラグインの remark プラグインが処理します。プレーンな `.excalidraw` JSON の埋め込みや添付ファイル用レンダラーに渡された Excalidraw の描画は `renderAttachment` が処理します。

## インストール

```sh
npm install @riebeckite/plugin-excalidraw
```

## 設定

```ts
import { defineConfig } from "@riebeckite/core";
import { excalidraw } from "@riebeckite/plugin-excalidraw";
import { obsidianMarkdown } from "@riebeckite/plugin-obsidian-markdown";

export default defineConfig({
  // ...
  plugins: [obsidianMarkdown(), excalidraw()],
});
```

`style.css` を登録します。描画には Puppeteer 経由で `chrome-headless-shell` を起動します。ブラウザが見つからない場合は `puppeteer browsers install chrome-headless-shell` でインストールしてください。

## 読み込めるファイル

- `*.excalidraw`：`elements`、任意の `appState` と `files` を持つ JSON シーン
- `*.excalidraw.md`：Obsidian Excalidraw が保存する Markdown。`## Drawing` 内の `json` と `compressed-json` を読み取ります。

## 動作

### Markdown の埋め込み

- プラグインの remark プラグインは `@riebeckite/plugin-obsidian-markdown` より先に実行され、対象が拡張子なし、`.md`、`.excalidraw` のいずれかとしてコンテンツインデックスで解決される `![...](https://github.com/Rerurate514/riebeckite/blob/main/docs/docs/....ja.md)` 埋め込みを処理します
- frontmatter に `excalidraw-plugin: parsed` がある Markdown だけを描画し、それ以外は `@riebeckite/plugin-obsidian-markdown` に任せます
- `.excalidraw.md` は `![drawing.excalidraw](https://github.com/Rerurate514/riebeckite/blob/main/docs/docs/drawing.excalidraw.ja.md)` でも `![drawing.excalidraw.md](https://github.com/Rerurate514/riebeckite/blob/main/docs/docs/drawing.excalidraw.md.ja.md)` でも Markdown のソースファイルに解決されます
- ウィキリンクのエイリアスでサイズを指定できます：`![800](https://github.com/Rerurate514/riebeckite/blob/main/docs/docs/drawing.excalidraw.ja.md)`（幅）、`![800x600](https://github.com/Rerurate514/riebeckite/blob/main/docs/docs/drawing.excalidraw.ja.md)`（幅と高さ）

### 添付ファイル用レンダラー（`renderAttachment`）

- 埋め込み添付ファイルのうち、パスが `.excalidraw`、`.excalidraw.md`、`.md` で終わるものを処理します。Markdown ファイルは frontmatter に `excalidraw-plugin: parsed` がある場合だけ描画し、それ以外のファイルは `null` を返して添付ファイルプラグインへ処理を任せます
- プレーンな `.excalidraw` JSON シーンはここで描画されます
- このレンダラーに渡された `.excalidraw.md` の描画は Markdown のソースファイルに解決されます

### 描画

- `config.content.directory` 配下のファイルを読み込みます（パストラバーサル対策済み）
- `@excalidraw/excalidraw` の `exportToSvg` を使い、ヘッドレスブラウザでシーンを SVG に描画します
- 描画に使うフォントはビルド時に取得し、SVG に埋め込みます
- ファイルがない、内容が不正、またはコンテンツディレクトリ外を指す場合は、エラー用の図とコンソールログを出力します

## 実行例

以下のソースは、ビルド時にインライン SVG として描画されます。

````md
![[HW]]
````

![HW](https://github.com/Rerurate514/riebeckite/blob/main/docs/docs/HW.ja.md)

## 公開設定

Excalidraw の描画は、`content.filters.publishStrategy` が `explicit` で frontmatter に `publish: true` がなくても、既定で公開されます。frontmatter に公開設定が書かれている場合はそちらが優先され、`publish`、`visibility`、`publishAt` はそのまま反映されます。`draft: true` または `private: true` の描画は公開されません。

通常の Markdown と同じように `publish: true` を必須にしたい場合は、`defaultPublish: false` を指定します。

```ts
excalidraw({ defaultPublish: false });
```

## 単体ページとしての表示

Markdown として保存された Excalidraw の描画は、通常の Markdown ページではなく専用ページとして表示されます。プラグインはページ型（`excalidraw-document`）を登録し、パーマリンク末尾の `.excalidraw` を除いたパスを引き受けます。

- 判定: slug が `.excalidraw` で終わる（`*.excalidraw.md`）、または frontmatter に `excalidraw-plugin: parsed` がある
- `drawing.excalidraw.md`（パーマリンク `/drawing.excalidraw`）は `/drawing` で表示される
- ページ本文は自前の `<main>` と `<h1>` を持ち、埋め込みウィキリンクと同じビルド時 SVG 描画を再利用する

ページ型は通常のコンテンツルーティングより先に解決されるため、アプリ側のルート追加は不要です。対象は公開エントリのみです。

## 公開 API

- `excalidraw(options?)`：プラグインファクトリ（`defaultPublish` の既定値は `true`）
- `ExcalidrawOptions`：プラグインのオプション型

## 関連資料

- [プラグインシステム](https://github.com/Rerurate514/riebeckite/blob/main/docs/docs/reference/plugin-api.ja.md)
- [`@riebeckite/plugin-obsidian-markdown`](../obsidian-markdown/README_ja.md)
- [`@riebeckite/plugin-attachment`](../attachment/README_ja.md)
