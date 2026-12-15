---
packages:
  - "@riebeckite/plugin-navigation"
type: changed
breaking: false
migration: ""
pr: ""
issue: ""
adr: ""
---

Static builds reuse the rendered markup of whole inactive navigation subtrees, including items with children whose pages are not open. Previously only childless items were reused, so every parent in the sidebar and header was re-rendered on each page. A subtree that contains the current page is still rendered per page so the active state and expansion stay correct, and cached sidebar markup is keyed by the collapsible, native details, and label options so different option sets no longer share results.
