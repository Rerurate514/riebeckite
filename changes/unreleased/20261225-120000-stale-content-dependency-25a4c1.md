---
packages:
  - "@riebeckite/core"
type: fixed
breaking: false
migration: ""
pr: ""
issue: "#25"
adr: ""
---

Persistent content cache validation now treats a content dependency whose target entry no longer exists as invalid instead of failing the build, so the affected content is rebuilt without the missing dependency.
