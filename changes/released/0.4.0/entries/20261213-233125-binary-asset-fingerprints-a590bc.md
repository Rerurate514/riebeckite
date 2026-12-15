---
packages:
  - "@riebeckite/core"
type: fixed
breaking: false
migration: ""
pr: ""
issue: ""
adr: ""
---

Incremental builds hash binary assets directly instead of decoding them as UTF-8. This speeds up builds with large attachments and detects same-size asset changes when filesystem timestamps are ignored.
