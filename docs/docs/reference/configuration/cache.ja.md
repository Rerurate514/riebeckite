---
date: 2026-10-08
title: ビルドキャッシュ
sidebar.label: ビルドキャッシュ
sidebar.order: 50
---
# ビルドキャッシュ

`cache` は、ビルド時に使う[[glossary/persistent-cache|永続キャッシュ]]の設定です。省略可能で、既定ではインテグレーションが適切なディレクトリを決めます。

## 設定できる項目

| フィールド | 既定値 | 説明 |
| --- | --- | --- |
| `cache.enabled` | `true` | `false` にすると永続キャッシュを無効化し、毎回すべてを作り直します。 |
| `cache.directory` | `<buildDirectory>/cache` | [[glossary/cache|キャッシュ]]の保存先を上書きします。キャッシュを別の場所へ移したり共有したりするときに指定します。未指定ならインテグレーションの既定値を使います。 |
| `cache.remote.url` | 未設定 | 共有キャッシュのベース URL（`https://`、`http://`、`file://`）。エントリは `<url>/<namespace>/<sha256>.json` に保存します。 |
| `cache.remote.token` | 未設定 | HTTP リクエストに付ける Bearer トークン。 |
| `cache.remote.readOnly` | `false` | リモートキャッシュを読み取り専用で使い、書き戻しません。プレビューや信頼できない CI で使います。 |
| `cache.remote.timeoutMs` | `5000` | HTTP リクエストのタイムアウト。 |

```ts
cache: {
  remote: {
    url: "https://cache.example.com/riebeckite",
    token: process.env.RIEBECKITE_REMOTE_CACHE_TOKEN,
    readOnly: false,
  },
}
```

`RIEBECKITE_REMOTE_CACHE_URL`、`RIEBECKITE_REMOTE_CACHE_TOKEN`、`RIEBECKITE_REMOTE_CACHE_READ_ONLY`、`RIEBECKITE_REMOTE_CACHE_TIMEOUT_MS` でも同じ設定ができ、CI で使いやすくなります。リモートキャッシュに接続できない場合や失敗した場合は警告を出してローカルキャッシュで続行するため、ビルド自体は失敗しません。

## キャッシュが出力に与える影響

キャッシュには、ビルド間で再利用する処理済みのコンテンツや[[glossary/plugin|プラグイン]]の結果が入ります。無効化したり保存先を変えたりしても、影響するのはビルドの速度だけで、出力は変わりません。コールドビルドでも同じ結果になります。HTTP のリモートキャッシュはエントリを追記するだけで削除しないため、バケット側で有効期限（R2 のライフサイクルなど）を設定してください。

`RIEBECKITE_IGNORE_FS_TIMESTAMPS=1` を CI で設定すると、コンテンツを内容だけで指紋化します。Git のチェックアウトで更新時刻が変わり、不要なキャッシュミスが起きるのを避けられます。
