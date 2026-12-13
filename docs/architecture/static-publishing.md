---
private: true
date: 2026-12-13
title: Faster publishing from GitHub Actions to Workers Static Assets
---

# Faster publishing from GitHub Actions to Workers Static Assets

Proposal · 2026-12-13 · [日本語](./static-publishing.ja.md)

For a body-only edit, reuse the application from the previous build and render only affected pages. **Keep existing JSX/TSX components unchanged and generate each page as a complete HTML document.** The deployment unit remains a complete, independently servable `dist/` directory.

Use standard GitHub Actions runners and Cloudflare Workers Static Assets. This design requires no R2 bucket, custom webhook, persistent server, request-time HTML assembly, new subscription, or additional permissions. Actions runtime and cache use count toward the adoption decision.

## What a single edit costs

The local comparison used the `starter` preset with 1,000 notes, Node.js 24.23.0, Hono 5.0.2 and HonoX 0.1.63. Each run started without `dist/` and retained only the files restored in CI. Cold builds were measured once per variant. Edit times are medians of three runs with rotating execution order.

| Interval | Before (`b3d7a9c15`) | Working tree, defaults | Working tree, binary state and up to 4 workers |
| --- | ---: | ---: | ---: |
| Cold `build` | 22.13 s | 18.19 s | 13.49 s |
| `build` after a body edit | 3.57 s | 3.03 s | 2.90 s |
| Start of `check` through completion of `publish gate` after an edit | 4.33 s | 3.80 s | 3.69 s |
| Routes rendered after an edit | 57 | 12 | 12 |

All 2,064 paths and SHA-256 digests matched on the cold build and each edit. The working tree avoids rendering sibling pages when the folder URL used in breadcrumbs stays the same. Twelve routes fall below the 128-candidate threshold for parallelism, so the incremental gains cannot be attributed to workers.

These measurements exclude Actions queueing, dependency setup, cache transfers and Cloudflare deployment. Measure the actual publishing workflow first and prioritize **the step that adds the most time before the change is visible**.

## Keep one publication path

```text
git push → GitHub Actions → verify revision
  → install dependencies, restore publication history and caches
  → check → build → publish gate → wrangler deploy
  → publish record → persist to the publication-state branch
```

Manual runs, scheduled publication and external content updates use the same [publication workflow](../docs/guides/deployment/github-actions/workflow.md). Time or external data can change even when the site repository has no diff. Never skip a build or publication checks solely because the commit ID matches.

Prepare Wrangler alongside the build. Use the existing deployment action when the site supplies Wrangler or preparation fails. Once deployment starts, do not retry through a second route. Give Wrangler the complete `dist/` so it sees the intended site, including deletions and withdrawals, and let it select what to transfer.

## Separate content edits from application changes

The working tree can skip Vite and SSG when nothing changed and existing output passes verification. CI does not restore `dist/`. The proposed extension resumes generation from verified client assets and a server rendering bundle even when the output directory is empty.

### The CLI selects a build path

Reuse the change decision in `packages/cli/src/commands/build.ts`. Honor `--full` first, then check whether existing output can be used as is. Otherwise use the following rules.

| Changed input | Build action |
| --- | --- |
| Body, image or link | Parse changed inputs, follow reverse dependencies and update affected lists, search indexes and other derived outputs |
| Title, URL, addition, deletion, visibility or publication time | Compare old and new public sets, recheck links, lists, feeds and redirects, and never restore removed outputs |
| Theme, CSS or client code | Rebuild the relevant bundle and render pages whose asset names or layout changed |
| Configuration, lockfile, plugin, runtime or unknown dependency | Return to the regular Vite build if the impact cannot be established |

Bundle reuse requires matching tool versions, OS, CPU, Node.js, resolved configuration, dependencies, actual source inputs and build environment values. Markdown imported directly by a Vite extension is a bundle input. Run Vite when an extension cannot enumerate its inputs.

HonoX verifies that the client assets, manifest and server bundle belong together and checks each file digest. On a match, invoke the existing SSG and output pipeline without starting Vite. Record missing or mismatched inputs as rebuild reasons. Report plugin exceptions as failures rather than repeating potentially side-effecting work.

### Core tracks plugin inputs and query results

Use the change detector in `packages/core/src/content/` and the existing `derived-query` dependency. For example, select the ten most recent posts by visibility, language, publication date and a stable tie-breaker. Record IDs, titles, URLs and dates in display order. A list that never reads bodies stays valid after a body edit. Changing the eleventh post's date requires selecting candidates again.

Start with first-party plugins declaring the fields, external inputs and outputs they use. Keep existing hooks for plugins without declarations. Discard cached results when undeclared reads are detected. In verification builds, compare with a full run and disable the optimization for a plugin on any mismatch. Custom plugins need no rewrite or WASM port.

### Reduce work before rendering without changing component syntax

First-party and custom themes keep their existing components, `props` and `children`. The design does not split HTML into fragments for reassembly. Theme authors need no annotations or special wrapper components.

For example, during a build, reuse the selected and sorted public navigation links across pages with identical inputs. Components still render active-page markers and breadcrumbs for each page. If link labels or order change, render every page using that list in full. Restore verified HTML files for unchanged pages to `dist/`.

## Choose Rust and storage formats per operation

Node.js runs configuration, JSX and existing plugins. Send Rust batches of work with well-defined inputs and outputs. The working tree uses Rust WASM for large dependency graphs and simple Markdown links and images. Linux x64 also uses a bundled executable for output verification. Site owners do not compile Rust.

| Candidate | Adoption criterion |
| --- | --- |
| `comrak` versus the existing Markdown pipeline | Use only where WikiLinks, embeds, footnotes, quotations, reference links and Unicode offsets match. Keep the existing path for custom syntax and plugins that transform syntax trees |
| Native Rust and Rayon | Batch work rather than spawning per file. Include startup, JS data transfer and memory use in the comparison. Limit concurrency to avoid competing with HTML workers |
| BLAKE3 | Compare only for internal invalidation keys. Include the algorithm in each key and keep SHA-256 for publication and package verification |
| `rkyv` with `mmap`, or local SQLite | Benchmark validated read-only snapshots if reads dominate, SQLite if partial updates dominate. Choose one only if it beats the current format including CI compression and restoration |

The working tree's `content-state.bin` stores length-prefixed JSON records and avoids duplicating the latest provenance record. This is distinct from `rkyv`. Retain support for `content-state.json`, separate caches by format and rebuild from source when the format is unknown.

## Distinguish cache damage from publication failure

- **Restore:** Use Actions cache keys only to select candidates. Restrict reuse to trusted runs and validate format, size, paths and contents. Keep credentials and publication approvals out of caches. Missing or damaged data can be regenerated from complete inputs.
- **Build:** Assemble reused and new output under `.riebeckite/`. Check planned and actual paths, hashes and removals before [replacing the output directory](../agents/adr/20261102-transactional-site-publication.md). Keep the previous good output on failure.
- **Publish:** Stop if `publish gate` fails. Run `publish record` only after deployment succeeds. If the source or `publication-state` branch has advanced, do not overwrite history. Report that deployment succeeded but recording failed and recover against the latest revision.

## Rollout and acceptance criteria

1. **Measure actual latency.** On a test site, record push acceptance, job start, dependency setup, restore, `check`, `build`, `publish gate`, Wrangler success and visibility at the public URL. Check for a unique marker in the edited article. Account for history and cache saves separately as post-deployment work.
2. **Change one bottleneck at a time.** If setup and transfers dominate, compare restore and regeneration time per cache. If the build dominates, evaluate skipping Vite, page dependency tracking, reuse of computed data before rendering, Rust and storage formats separately, in that order. Do not run both pipelines on every production push.
3. **Require identical results.** Use `benchmarks/preset-ssg/ci-runner.mjs` at 100, 1,000 and 10,000 notes. Fix time and external inputs. Exercise edits, additions, deletions, renames, withdrawals, scheduled publication, theme updates and damaged caches. On a dedicated test site, cover missing scenarios and build an existing custom theme without editing its JSX/TSX. Require identical paths, SHA-256 digests and publication decisions versus a clean build, with no private data exposed.
4. **Decide whether to adopt.** Alternate variants on the same runner class. Initially target a 20% reduction in median `check` through `publish gate` time for a body edit at 1,000 notes versus the current pipeline. Collect at least 20 normal verification runs per condition for end-to-end latency and compare the median and 95th percentile. Do not enable by default if publishing slows or runtime or storage exceeds existing allowances. These are targets, not measured results.

Site owners keep their Markdown, `riebeckite.config.ts`, themes, domains and `git push` workflow. Apply package-only improvements first to existing sites. Adopting new CI settings requires updating workflow variables and cache paths together. Preserve custom publication conditions and secret names.

For diagnosis, regenerate with `riebeckite build --full` and compare. Unset `RIEBECKITE_SSG_WORKERS` to disable parallelism. Unset `RIEBECKITE_BINARY_BUILD_STATE` and restore the `content-state.json` cache path to revert storage. Keep a previous path for each optimization. If needed, revert packages and workflow together and redeploy through the same publication checks.
