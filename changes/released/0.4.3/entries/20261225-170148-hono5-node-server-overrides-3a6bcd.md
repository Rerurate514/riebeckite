---
packages:
  - create-riebeckite
type: fixed
breaking: false
migration: ""
pr: ""
issue: "23"
adr: ""
---

Scaffolded sites now override `@hono/node-server` to a Hono 5-compatible version through `package.json` for npm and `pnpm-workspace.yaml` for pnpm, so `npm install` no longer prints peer dependency warnings and `npm ls hono honox --all` succeeds.
