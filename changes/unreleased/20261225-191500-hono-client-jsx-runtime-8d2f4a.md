---
packages:
  - "@riebeckite/honox"
  - "@riebeckite/cli"
type: fixed
breaking: false
migration: ""
pr: ""
issue: ""
adr: ""
---

Browser bundles now use the Hono DOM JSX runtime for client components, so labels inside buttons and other form controls render correctly in interactive UI such as the text-fragment share popover.
