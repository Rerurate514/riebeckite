# @riebeckite/plugin-recent-posts

<!-- Generated from docs/docs/plugins/recent-posts.ja.md. Edit the canonical documentation in docs/docs/plugins and run `pnpm docs:sync`. -->

公開済みノートを日付順に並べ、最新の記事一覧として表示するプラグインです。

[English](./README.md)

## 実行例

[ホームページ](/ja/) の Recent posts は、公開済みのエントリからこのプラグインが描画しています。

## できること

`getRecentPosts()` は `manifest.discoverableEntries` を読み、unlisted・draft・予約公開のノートと `index` ノートを除き、`frontmatter.date`、なければ `created`、さらに `published` を基準に新しい順へ並べます。日付を解釈できないノートは一覧から外れます。`RecentPosts` は結果が空なら何も描画しません。公式の `starter` は共有する `app/components/article.tsx` に一覧を配置します。

## 設定と配置

```ts
import { defineConfig } from "@riebeckite/core";
import { recentPosts } from "@riebeckite/plugin-recent-posts";

export default defineConfig({ plugins: [recentPosts()] });
```

`recentPosts()` は UI を自動描画しません。生成された `starter` は、共有する `app/components/article.tsx` に推奨の配置を実装しています。独自の配置では、アプリ側で表示位置を決めます。

```tsx
import { RecentPosts, getRecentPosts } from "@riebeckite/plugin-recent-posts";
import { content } from "virtual:riebeckite/content";

const posts = getRecentPosts({ manifest: await content.getManifest() });
return <RecentPosts posts={posts} />;
```

生成された一覧を無効にするには、`app/components/article.tsx` から `RecentPosts` の import と要素を削除します。位置を変える場合は、同じ要素を別のコンポーネント、ルート、またはレイアウトへ移動します。

単一言語のサイトで、どの一覧も同じ条件で新着順に最大 10 件を表示するなら、`recentPosts({ dependencyLimit: 10 })` を指定できます。増分ビルドでは上位 10 件とその順序を比較します。11 件目の記事が上位に入れば、一覧を使うページを再生成します。表示件数は変わりません。最も長い一覧をカバーする 5 以上の整数を指定してください。独自の絞り込みがある場合や件数に上限がない場合は `recentPosts()` を使います。多言語サイトでは従来どおり候補全体を比較します。

`getRecentPosts` のオプションは次のとおりです。

| オプション | 型 | 既定値 | 内容 |
| --- | --- | --- | --- |
| `manifest` | `Pick<ContentManifest, "discoverableEntries">` | 必須 | 候補ノートの取得元（`discoverableEntries`） |
| `limit` | `number` | `5` | 返す記事数の上限 |
| `locale` | `ContentLocalePolicy` | なし | 返す記事に適用する言語ポリシー |

## 公開 API

- `recentPosts()`：プラグインファクトリ
- `RecentPosts`：最新記事一覧コンポーネント
- `getRecentPosts({ manifest, limit? })`
- `RecentPost`：`{ slug, permalink, title, postedAt }` の型

## 関連資料

- [プラグインシステム](https://github.com/Rerurate514/riebeckite/blob/main/docs/docs/reference/plugin-api.ja.md)

## インストール

```sh
npm install @riebeckite/plugin-recent-posts
```
