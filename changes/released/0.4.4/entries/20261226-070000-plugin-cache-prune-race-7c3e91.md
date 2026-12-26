---
packages:
  - "@riebeckite/core"
  - "@riebeckite/cli"
type: fixed
breaking: false
migration: ""
pr: "28"
issue: ""
adr: ""
---

Plugin cache writes now wait for stale cache pruning, preventing intermittent ENOENT failures when cache version directories are recreated.
