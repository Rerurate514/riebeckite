import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import * as esbuild from "esbuild";
import "./copy_license.mjs";

const packageDirectory = process.cwd();
const packageJson = JSON.parse(
  fs.readFileSync(path.join(packageDirectory, "package.json"), "utf8"),
);

function resolveTarget(target) {
  if (typeof target === "string") return target;
  if (!target || typeof target !== "object") return undefined;
  for (const condition of [
    "source",
    "import",
    "default",
    "module",
    "require",
    "types",
  ]) {
    if (condition in target) {
      const resolved = resolveTarget(target[condition]);
      if (resolved) return resolved;
    }
  }
  for (const value of Object.values(target)) {
    const resolved = resolveTarget(value);
    if (resolved) return resolved;
  }
  return undefined;
}

const entries = [];
const seen = new Set();
function addEntry(target) {
  if (typeof target !== "string") return;
  const source = target.replace(/^\.\//, "");
  if (!/\.(ts|tsx)$/.test(source) || seen.has(source)) return;
  seen.add(source);
  entries.push({
    in: path.resolve(packageDirectory, source),
    out: source.replace(/\.(ts|tsx)$/, ""),
  });
}

for (const target of Object.values(packageJson.exports ?? {})) {
  addEntry(resolveTarget(target) ?? target);
}
for (const target of Object.values(packageJson.bin ?? {})) {
  if (typeof target !== "string") continue;
  if (/\.(ts|tsx)$/.test(target)) {
    addEntry(target);
    continue;
  }
  const match = target.match(/^\.\/dist\/(.+)\.js$/);
  if (!match) continue;
  for (const extension of [".ts", ".tsx"]) {
    const candidate = `./${match[1]}${extension}`;
    if (fs.existsSync(path.join(packageDirectory, candidate))) {
      addEntry(candidate);
      break;
    }
  }
}

if (entries.length === 0) {
  console.log(`[${packageJson.name}] no JavaScript entry points to build`);
  process.exit(0);
}

fs.rmSync(path.join(packageDirectory, "dist"), {
  recursive: true,
  force: true,
  maxRetries: 10,
  retryDelay: 100,
});

await esbuild.build({
  entryPoints: entries,
  outdir: "dist",
  bundle: true,
  format: "esm",
  platform: "neutral",
  target: "esnext",
  packages: "external",
  external: ["@riebeckite/*"],
  jsx: "automatic",
  jsxImportSource: "hono/jsx",
  charset: "utf8",
  logLevel: "warning",
});

const ignoredSourceDirectories = new Set([
  "node_modules",
  "dist",
  "templates",
  "test",
  "tests",
  "__tests__",
  "spec",
  "__spec__",
]);

function collectSourceFiles(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (
      ignoredSourceDirectories.has(entry.name) ||
      entry.name.startsWith(".")
    ) {
      continue;
    }
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...collectSourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      files.push(full);
    }
  }
  return files;
}

const tsrsPackageDirectory = path.dirname(
  createRequire(import.meta.url).resolve("tsrs/package.json"),
);
const tsrsBinary = path.join(tsrsPackageDirectory, "bin", "tsrs");
const declarationResult = spawnSync(
  process.execPath,
  [
    tsrsBinary,
    "--ignoreConfig",
    "--strict",
    "false",
    "--target",
    "esnext",
    "--module",
    "esnext",
    "--moduleResolution",
    "bundler",
    "--jsx",
    "react-jsx",
    "--jsxImportSource",
    "hono/jsx",
    "--declaration",
    "--emitDeclarationOnly",
    "--outDir",
    path.join(packageDirectory, "dist"),
    "--rootDir",
    packageDirectory,
    "--skipLibCheck",
    "--esModuleInterop",
    "--allowSyntheticDefaultImports",
    "--resolveJsonModule",
    "--types",
    "node",
    ...collectSourceFiles(packageDirectory).map((file) =>
      path.relative(packageDirectory, file),
    ),
  ],
  { cwd: packageDirectory, stdio: "inherit" },
);

if (declarationResult.error) {
  console.error(
    `[${packageJson.name}] failed to run declaration emit: ${declarationResult.error.message}`,
  );
  process.exit(1);
}
if (declarationResult.status !== 0) {
  console.log(`[${packageJson.name}] declaration emit failed`);
  process.exit(1);
}

console.log(
  `[${packageJson.name}] built ${entries.length} entry point(s) + declarations`,
);
