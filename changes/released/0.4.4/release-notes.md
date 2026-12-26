# Riebeckite v0.4.4

Released 2026-12-25.

### Fixed

- Cached code blocks no longer leave inline code unstyled. Inline code is now transformed consistently so cached and uncached renders match.
  Packages: `@riebeckite/plugin-code-enhance`
  PR: https://github.com/Rerurate514/riebeckite/pull/28

- Plugin cache writes now wait for stale cache pruning, preventing intermittent ENOENT failures when cache version directories are recreated.
  Packages: `@riebeckite/core`, `@riebeckite/cli`
  PR: https://github.com/Rerurate514/riebeckite/pull/28

---

Full changelog: https://github.com/Rerurate514/riebeckite/blob/v0.4.4/CHANGELOG.md
Compare: https://github.com/Rerurate514/riebeckite/releases/tag/v0.4.4
