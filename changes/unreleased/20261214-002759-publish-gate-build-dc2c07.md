---
packages:
  - "@riebeckite/cli"
  - "@riebeckite/core"
  - "@riebeckite/honox"
  - "create-riebeckite"
type: changed
breaking: false
migration: ""
pr: ""
issue: ""
adr: ""
---

`riebeckite publish gate --build` checks configuration, builds and validates publication approvals in one process. Incremental builds reuse a reverse dependency index and carry forward verified, compressed history in binary build state. GitHub Actions avoids redundant file metadata checks after native SHA-256 verification.

New Cloudflare workflows install project dependencies while restoring publication state and preparing Wrangler. They run a compatible local or cached Wrangler directly and report deployment time in the job summary. Existing workflows can keep the separate commands.
