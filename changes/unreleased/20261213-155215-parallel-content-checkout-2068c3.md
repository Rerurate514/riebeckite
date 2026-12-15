---
packages:
  - "create-riebeckite"
type: changed
breaking: false
migration: ""
pr: ""
issue: ""
adr: ""
---

New GitHub Actions workflows fetch external content while setting up Node.js, installing dependencies and restoring caches. The checkout must succeed before the build starts. Install scripts run before `content/` is available.
