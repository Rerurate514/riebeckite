---
date: 2026-10-06
title: Workflow
sidebar.label: Workflow
sidebar.order: 30
---
# Workflow

## How the workflow flows

The generated deployment workflow roughly processes in this order:

```mermaid
flowchart TD
    Start["Workflow starts"]
    CheckoutSite["1. Check out the site"]
    CheckoutContent["2. Check out external content<br/>only when needed"]
    Node["3. Node.js 22"]
    Install["4. npm ci"]
    Cache["5. Restore Riebeckite cache"]
    Check["6. riebeckite check"]
    Build["7. riebeckite build"]
    Gate["8. riebeckite publish gate"]
    Deploy["9. Deploy to Cloudflare"]
    Record["Record publication state"]

    Start --> CheckoutSite
    CheckoutSite --> CheckoutContent
    CheckoutSite --> Node
    CheckoutContent --> Check
    Node --> Install
    Install --> Cache
    Cache --> Check
    Check --> Build
    Build --> Gate
    Gate --> Deploy
    Deploy -->|Success| Record
```

### 1. Check out the site repository

First the site repository is fetched.

```text
GitHub runner
    ↓
Site repository
```

This contains the Riebeckite config, the application, plugin/theme settings, `package.json`, and `package-lock.json`.

### 2. Check out external content

When the content is in the same repository, this extra step is not needed.

For a separate repository, the runner fetches the tip of `main` while setting up Node.js, installing packages and restoring caches. It moves the completed checkout into `content/` before running Riebeckite. Install scripts cannot rely on `content/` being present. A failed checkout stops the build.

```text
Runner

Site repository
├─ app/
├─ riebeckite.config.ts
├─ package.json
└─ content/          ← external content repository
```

In that case Riebeckite can read it as:

```ts
content: {
  directory: "content",
},
```

### 3. Set up Node.js

The generated workflow sets up Node.js 22.

```text
GitHub runner
      ↓
Node.js 22
```

The subsequent dependency install and Riebeckite CLI run in this environment.

### 4. Install packages

It runs:

```sh
if [ -f package-lock.json ]; then npm ci --prefer-offline; else npm install; fi
```

When `package-lock.json` is committed, `npm ci` installs exactly that lockfile. Without one, the workflow falls back to `npm install` instead of failing.

The workflow looks up the current Wrangler 4 version during installation. Unless the site already provides Wrangler, it restores that exact version from a separate cache keyed by OS, architecture and Node.js version. On a miss, installation runs alongside cache restoration and the build. The deployment step waits for Wrangler only after `publish gate` succeeds.

### 5. Restore Riebeckite build state

Two further `actions/cache` steps handle the site build. The first restores the state and outputs for incremental [[glossary/ssg|SSG]]:

- `.riebeckite/cache` — the Markdown and plugin processing cache
- `.riebeckite/build/content-state.bin` — incremental build state (`RIEBECKITE_BINARY_BUILD_STATE=1` for the entire job; older workflows use `content-state.json`)
- `.riebeckite/ssg-output-cache.json` and `.riebeckite/ssg-output-cache.entries` — the SSG output cache (rendered routes and files, plus their entry blobs)

The build regenerates the publication snapshot and no-change validation file. On Linux x64, a bundled Rust helper checks SHA-256 hashes while Riebeckite determines which outputs changed. If the helper is unavailable, Node.js handles verification.

The cache key is scoped by the runner OS, the Node.js version, the `package-lock.json` hash, and the `riebeckite.config.ts` hash, then saved under a per-run generation:

```text
riebeckite-build-v2-<os>-node<node>-<lockfile hash>-<config hash>-<run id>-<run attempt>
```

`restore-keys` fall back to the newest compatible generation in two steps: first a generation with the same lockfile and config hashes, then one with the same lockfile hash. The lockfile hash covers the installed Riebeckite version and the config hash covers preset and plugin settings, so changing either starts a new cache lineage, while Riebeckite's own fingerprint checks (schema version, app/pipeline/content fingerprints, plugin `cacheVersion`) decide the actual reuse. An entry is never overwritten in place: each run saves a new generation and GitHub evicts old ones automatically. Caches are not shared across operating systems or Node.js versions, so a different environment starts cold instead of reusing an incompatible entry. `dist/` is not cached.

The second step restores `.riebeckite/client-build-cache` and `.riebeckite/ssg-bundle-cache`. Editing a note leaves the bundle key unchanged. If the exact key is missing, GitHub Actions looks for the most recent entry with the same OS, CPU architecture, exact Node.js version, and lockfile hash. Riebeckite checks the build inputs before reusing each bundle.

When Riebeckite rejects a restored output cache — a missing or malformed cache, a changed application fingerprint, an `unknown` output dependency, a full-regeneration reason, or an output without a cached entry — it renders every output and rewrites `dist/` from scratch, so a stale or partial cache never reaches the deployment. A cache miss is safe and simply performs a cold build.

After the build, a new cache generation is saved automatically. The `hits`, `misses`, and `bypasses` on the build log's `Persistent content cache` line show whether Riebeckite reused content processing, and the `SSG outputs` line's `rendered`, `reused`, and `removed` counts show whether it reused rendered outputs. Deleting `.riebeckite/` or removing the workflow's cache step makes the next run cold, but does not affect output correctness. To keep the content cache but skip the output-cache transfer, remove both `.riebeckite/ssg-output-cache*` paths from the cache step; the next run re-renders every output. The workflow also prints the restored and saved cache sizes so you can watch the transfer cost. If saving the cache fails or is skipped, the deploy still runs.

### 6. Validate the site

Then it runs:

```sh
./node_modules/.bin/riebeckite check
```

If config or plugin resolution has a problem, it fails here before deploying.

```text
Checkout
   ↓
Install
   ↓
check
   ↓
stop if there is a problem
```

This is a guard against deploying a broken configuration.

### 7. Build the site

Once `check` succeeds, it runs:

```sh
./node_modules/.bin/riebeckite build
```

For sites whose routes can render independently, set the Actions variable `RIEBECKITE_SSG_WORKERS` to `2` or `4` to try parallel rendering. Each worker loads the server module separately. Leave it unset if plugins rely on shared mutable state or one-time initialization. Builds with fewer than 128 candidate outputs or custom Hono SSG plugins use the standard renderer.

Riebeckite generates the publishable:

```text
dist/
```

```text
Content
Config
Plugin
Theme
   ↓
riebeckite build
   ↓
dist/
```

### 8. Check the build and publication approvals

```sh
./node_modules/.bin/riebeckite publish gate
```

The gate checks the publication plan, the files in `dist/`, and any required approvals. If a check fails, Wrangler does not run.

For an existing site, update `.github/workflows/publish.yml` after upgrading Riebeckite. If it runs both `publish validate` and `publish gate`, keep just `publish gate` before deployment. Call the installed CLI directly as shown above and keep `./node_modules/.bin/riebeckite publish record --trigger ci` after a successful deployment.

### 9. Deploy to Cloudflare Workers

The workflow runs the prepared `wrangler deploy` directly. If the site provides Wrangler or preparation failed, `cloudflare/wrangler-action@v3` handles deployment instead. A failed deployment stops the workflow without retrying through the other path.

```mermaid
flowchart LR
    Dist["dist/"]
    Wrangler["Wrangler"]
    Workers["Cloudflare Workers"]
    Site["Public site"]

    Dist --> Wrangler
    Wrangler --> Workers
    Workers --> Site
```

Here:

```text
CLOUDFLARE_API_TOKEN   (secret)
CLOUDFLARE_ACCOUNT_ID  (Actions variable)
```

are used. The workflow reads the account ID from `vars.CLOUDFLARE_ACCOUNT_ID`, falling back to `secrets.CLOUDFLARE_ACCOUNT_ID` for repositories that already stored it as a secret.

## Publication state

The workflow stores the last successful publication snapshot on a dedicated `publication-state` branch, not on `main`. Before the build it copies that branch's `state.json` into the runner's temporary directory and points `RIEBECKITE_PUBLICATION_STATE` there. After a successful deploy it pushes one commit to the branch; a failed deploy writes nothing. The source branch is never advanced by the workflow, so your next `git push` does not need a pull or rebase. Do not merge `publication-state` into a development branch. If you migrate from an older workflow that committed `publication/state.json`, see [Publication workflow](../publication-workflow.md).

## Using a private content repository

Checkout authentication differs between a public and a private content repository.

To read a private content repository, set this on the site repository:

```text
RIEBECKITE_CONTENT_READ_TOKEN
```

```mermaid
flowchart LR
    Site["Site repository"]
    Token["RIEBECKITE_CONTENT_READ_TOKEN"]
    Content["Private content repository"]

    Site --> Token
    Token -->|"read"| Content
```

This token's role is **to read the private content repository from the site's workflow**.

## Do not confuse the two tokens

In a split layout, two similarly named credentials appear.

| Credential | Where to store it | Role |
| --- | --- | --- |
| `RIEBECKITE_CONTENT_READ_TOKEN` | Site repository | Read the private content repository |
| `RIEBECKITE_APP_ID` + `RIEBECKITE_APP_PRIVATE_KEY` | Content repository | Mint a short-lived token that dispatches to the site |
| `SITE_DISPATCH_TOKEN` (fallback) | Content repository | Notify the site repository without a GitHub App |

It helps to think in terms of direction.

```text
RIEBECKITE_CONTENT_READ_TOKEN

Site ─────read─────> Content
```

```text
RIEBECKITE_APP_ID + RIEBECKITE_APP_PRIVATE_KEY
(or SITE_DISPATCH_TOKEN)

Content ───notify───> Site
```

That is:

```mermaid
flowchart LR
    Content["Content repository"]
    Site["Site repository"]

    Content -->|"GitHub App token<br/>or SITE_DISPATCH_TOKEN"| Site
    Site -->|"RIEBECKITE_CONTENT_READ_TOKEN<br/>fetch content"| Content
```

## Site pushes vs. content pushes

With separate repositories there are two deployment paths.

### When you change the site

```text
Site repository
      ↓
push to main
      ↓
publish.yml
      ↓
check out content
      ↓
Build
      ↓
Deploy
```

The site's `push` starts the workflow directly.

### When you change the content

```text
Content repository
      ↓
push to main
      ↓
notify-site.yml
      ↓
repository_dispatch
      ↓
Site publish.yml
      ↓
check out content
      ↓
Build
      ↓
Deploy
```

Here one extra step — the notification from the content repository to the site repository — is added.

In both cases, the build ultimately runs **on the site repository side**.

## Running the deploy workflow manually

The generated workflow also supports:

```text
workflow_dispatch
```

so you can run the workflow manually from GitHub.

```text
GitHub
  ↓
Actions
  ↓
Deploy workflow
  ↓
Run workflow
```

This is useful when you want to deploy the current state again without making a new commit to the content or site.
