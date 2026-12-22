---
packages:
  - "@riebeckite/cli"
  - "@riebeckite/core"
  - "@riebeckite/honox"
type: changed
breaking: false
migration: ""
pr: ""
issue: ""
adr: ""
---

ネイティブバイナリのビルドでCargoとリポジトリのパスを正規化し、ビルド環境に依存しない再現可能な成果物を出力するようにしました。実行時の挙動に変更はありません。
