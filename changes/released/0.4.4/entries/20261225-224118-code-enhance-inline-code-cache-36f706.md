---
packages:
  - "@riebeckite/plugin-code-enhance"
type: fixed
breaking: false
migration: ""
pr: "28"
issue: ""
adr: ""
---

Cached code blocks no longer leave inline code unstyled. Inline code is now transformed consistently so cached and uncached renders match.
