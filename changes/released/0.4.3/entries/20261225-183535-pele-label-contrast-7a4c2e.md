---
packages:
  - "@riebeckite/plugin-mermaid-pele"
type: fixed
breaking: false
migration: ""
pr: ""
issue: ""
adr: ""
---

Dark themes no longer render light custom node fills with unreadable light label text. Pele now picks a contrasting label color from the node fill, and existing processed-content caches are invalidated so diagrams regenerate with the fix.
