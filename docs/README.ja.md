---
date: 2026-09-28
title: Riebeckite ドキュメント
---
# Riebeckite ドキュメント

![[riebeckite-logo-horizontal.png]]

Riebeckite は、**Markdown や Obsidian のノートから公開サイトを作るためのフレームワーク**です。

Markdown を `content/` に置くだけのシンプルなサイトから、プラグイン、テーマ、多言語化、外部の Obsidian Vault を使うサイトまで構築できます。

初めて使う場合は、Riebeckite のリポジトリをクローンする必要はありません。

`create-riebeckite` から新しいサイトを作成します。

## はじめる

基本的な流れは次のとおりです。

```mermaid id="uh61o4"
flowchart LR
    Create["サイトを作る"]
    Content["Markdownを書く"]
    Dev["ブラウザで確認"]
    Build["ビルド"]
    Deploy["デプロイ"]

    Create --> Content
    Content --> Dev
    Dev --> Build
    Build --> Deploy
```

まず [クイックスタート](./docs/getting-started/quick-start.ja.md) から始めてください。

順番に進めたい場合は、

1. [クイックスタート](./docs/getting-started/quick-start.ja.md)
2. [インストール](./docs/getting-started/installation.ja.md)
3. [最初の記事](./docs/getting-started/first-content.ja.md)
4. [プリセット](./docs/getting-started/presets.ja.md)
5. [デプロイ](./docs/guides/deployment/README.ja.md)

の順で読めます。

全章の一覧は [ドキュメント索引](./docs/README.ja.md) にあります。

## 基本的な使い方

サイトを作成したら、基本的には次の流れで使います。

```text id="f2xd10"
create-riebeckite
      ↓
content/ に Markdown を書く
      ↓
riebeckite dev
      ↓
ブラウザで確認
      ↓
riebeckite build
      ↓
deploy
```

普段サイトを作るだけなら、Riebeckite 本体の内部構造を理解する必要はありません。

## 何をしたいですか？

目的に近いページから読めます。

| 目的 | 読むページ |
| --- | --- |
| Riebeckite の設計方針を知る | [設計思想](./docs/philosophy.ja.md) |
| 初めて Riebeckite を使う | [クイックスタート](./docs/getting-started/quick-start.ja.md) |
| インストール方法を確認する | [インストール](./docs/getting-started/installation.ja.md) |
| 最初の記事を書く | [最初の記事](./docs/getting-started/first-content.ja.md) |
| サイトの構成を選ぶ | [プリセット](./docs/getting-started/presets.ja.md) |
| デプロイする | [デプロイ](./docs/guides/deployment/README.ja.md) |
| デプロイ先ごとの手順を確認する | [デプロイガイド](./docs/guides/deployment/README.ja.md) |
| Markdown と frontmatter の書き方を知る | [コンテンツの書き方](./docs/guides/writing-content.ja.md) |
| ヘッダーやフッターを残したままページを切り替える | [SPAナビゲーション](./docs/guides/spa-navigation.ja.md) |
| Obsidian Vault を公開する | [Obsidian](./docs/guides/obsidian.ja.md) |
| コンテンツとサイトを別リポジトリにする | [コンテンツリポジトリ分離](./docs/guides/deployment/separate-content-repository.ja.md) |
| 多言語サイトを作る | [多言語化](./docs/guides/localization.ja.md) |
| Riebeckite を更新する | [Upgrading](./docs/guides/upgrading.ja.md) |
| プラグインを探す | [プラグイン](./docs/plugins/README.ja.md) |
| PageType Plugin を生成または既存の Plugin に追加する | [PageType Generator](./docs/plugins/page-type-generator.ja.md) |
| Site または Plugin の component を生成する | [Component Generator](./docs/plugins/component-generator.ja.md) |
| テーマを選ぶ | [テーマ](./docs/themes/README.ja.md) |
| ローカル Theme を生成する | [Theme Generator](./docs/themes/generator.ja.md) |
| リリースノートを読む | [リリースノート](./docs/releases.ja.md) |
| アクセシビリティの責任範囲を確認する | [アクセシビリティ](./docs/accessibility.ja.md) |
| セキュリティと信頼モデルを確認する | [セキュリティモデル](./docs/security.ja.md) |
| セキュリティ強化監査を確認する | [セキュリティ強化監査](./audits/security-hardening-2026-11.ja.md) |
| 最終リリース監査を確認する | [最終リリース監査](./audits/final-release-audit-2026-11-08/report.ja.md) |
| 宣言的UI移行の進捗を確認する | [宣言的UI移行台帳](./audits/declarative-ui-migration-2026-11/plan.ja.md) |
| 宣言的UIアーキテクチャの実装台帳を確認する | [宣言的UIアーキテクチャ台帳](./audits/declarative-ui-architecture-2026-11/implementation-ledger.ja.md) |
| 宣言的UIアーキテクチャの実装状況を確認する | [宣言的UIアーキテクチャ実装監査](./audits/declarative-ui-architecture-2026-11/implementation.ja.md) |
| 設定や CLI、Public API を調べる | [リファレンス](./docs/reference/README.ja.md) |
| リリースノートを読む | [リリースノート](./docs/releases.ja.md) |
| Riebeckite の内部構造を理解する | [フレームワーク](./docs/framework/README.ja.md) |
| Riebeckite 本体を開発する | [フレームワーク開発](./docs/framework/development.ja.md) |
| CI の検証ルールを確認する | [CI検証ルール](./architecture/ci.ja.md) |
| GitHub Actions から公開するまでの時間を短縮する | [静的サイトの公開を高速化する設計案](./architecture/static-publishing.ja.md) |
| 開発診断の設計を確認する | [開発診断](./architecture/development-diagnostics.ja.md) |

## ドキュメントの構成

Riebeckite のドキュメントは、目的ごとに分かれています。

```mermaid id="kg88s5"
flowchart TD
    Docs["Riebeckite Docs"]

    Docs --> Philosophy["Design Philosophy<br/>設計思想"]
    Docs --> Getting["Getting Started<br/>使い始める"]
    Docs --> Guides["Guides<br/>具体的な作業"]
    Docs --> Plugins["Plugins<br/>機能を追加する"]
    Docs --> Themes["Themes<br/>見た目を選ぶ"]
    Docs --> Reference["Reference<br/>設定・CLI・API"]
    Docs --> Framework["Framework<br/>内部構造"]

    Framework --> Development["Development<br/>本体開発"]
```

### 設計思想

Riebeckite の境界の背景にある原則、原則どうしのトレードオフ、プロジェクトが担わない範囲を説明します。フレームワークを変更する前や、設計判断に迷ったときに読んでください。

### はじめに

初めて Riebeckite を使う人向けのページです。

サイトの作成から最初の記事、プリセット、デプロイまでを扱います。

### ガイド

具体的な目的を達成するための手順です。

たとえば、

- Obsidian Vault を使う
- コンテンツリポジトリを分離する
- 多言語化する
- Riebeckite をアップグレードする
- 特定の環境へデプロイする

といった作業を扱います。

### プラグイン

Riebeckite に機能を追加するプラグインを探すためのページです。

記事表示、検索、グラフ、Mermaid、Excalidraw など、必要な機能に応じてプラグインを追加できます。

### テーマ

サイトの見た目を変更するテーマを探すためのページです。

テーマを変更しても、コンテンツやプラグインの機能そのものは変わりません。

### リファレンス

設定値、CLI コマンド、Public API を調べるための資料です。

「この設定は何を意味するのか」「この API は何を提供するのか」を確認したいときに利用します。

### フレームワーク

Riebeckite の内部構造を理解したい人向けです。

コンテンツシステム、プラグインシステム、テーマシステム、ビルドシステム、HonoX 連携などを説明します。

通常のサイト利用では読む必要はありません。

## サイトを作る人と、本体を開発する人

Riebeckite には大きく2つの使い方があります。

```mermaid id="b5us44"
flowchart TD
    User{"あなたの目的"}

    User -->|"Riebeckiteでサイトを作る"| Site["create-riebeckite"]
    User -->|"Riebeckite自体を開発する"| Framework["Riebeckiteリポジトリ"]

    Site --> Getting["Getting Started / Guides"]
    Framework --> Dev["フレームワーク開発"]
```

### サイトを作る場合

Riebeckite のリポジトリはクローンしません。

`create-riebeckite` から始めます。

```text id="4s6dql"
create-riebeckite
      ↓
生成されたサイト
      ↓
content/
      ↓
dev / build
      ↓
deploy
```

普段利用するのは、生成されたサイト側です。

### Riebeckite 本体を開発する場合

Riebeckite 自体へ変更を加える場合だけ、リポジトリをクローンします。

この場合は、

- モノレポ
- ルートの `pnpm` コマンド
- `packages/*`
- `website`
- フレームワークテスト
- 外部サイト E2E

などを扱います。

詳しくは [フレームワーク開発](./docs/framework/development.ja.md) を参照してください。

監査レポートは `audits/` にまとめています。例: [SSG の決定性と性能の監査](./audits/2026-11-07-ssg-determinism-performance.ja.md)。

`website` は Riebeckite のドキュメント兼参照アプリです。一般ユーザーがサイトを作るためのテンプレートではありません。

## 迷ったら

どこを読めばよいか分からない場合は、次の基準で選べます。

```mermaid id="os6l8k"
flowchart TD
    Start["何をしたい？"]

    Start --> First{"初めて使う？"}
    First -->|Yes| Getting["Getting Started"]
    First -->|No| Task{"具体的な作業をしたい？"}

    Task -->|Yes| Guides["Guides"]
    Task -->|No| API{"設定・CLI・APIを調べたい？"}

    API -->|Yes| Reference["Reference"]
    API -->|No| Internal{"内部の仕組みを知りたい？"}

    Internal -->|Yes| Framework["Framework"]
    Internal -->|No| Plugins["Plugins / Themes"]
```

簡単に分けると、

```text id="84zv4s"
初めて使う
  → Getting Started

具体的な作業をする
  → Guides

機能や見た目を追加する
  → Plugins / Themes

設定・CLI・APIを調べる
  → Reference

内部構造を理解する
  → Framework

Riebeckite本体を変更する
  → Framework Development
```

です。

コーディングエージェント向けの短い開発ルールは [agents](https://github.com/Rerurate514/riebeckite/blob/main/docs/agents/README.md) に分けています。
