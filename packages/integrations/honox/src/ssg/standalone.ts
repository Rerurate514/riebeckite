import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Plugin, ResolvedConfig } from "vite";
import { measure } from "./runtime_metrics.js";
import {
  restoreStandaloneSsgBundleFromCache,
  saveStandaloneSsgBundleToCache,
} from "./standalone_cache.js";
import type { SsgModule } from "./types.js";

const standaloneSsgMode = "riebeckite-ssr";
const viteInternalPluginPrefixes = ["vite:", "native:", "builtin:"];
const frameworkRequire = createRequire(import.meta.url);

export type StandaloneSsgBundle = {
  readonly app: NonNullable<SsgModule["default"]>;
  readonly module: SsgModule;
};

export async function loadStandaloneSsgBundle(input: {
  readonly root: string;
  readonly entry: string;
  readonly outputDirectory: string;
  readonly clientOutputDirectory?: string;
  readonly cacheKey?: string;
  readonly useCache?: boolean;
  readonly timingsMs?: Record<string, number>;
  readonly config?: Pick<
    ResolvedConfig,
    "define" | "oxc" | "plugins" | "resolve"
  >;
}): Promise<StandaloneSsgBundle> {
  const root = resolve(input.root);
  const outputDirectory = resolve(input.outputDirectory);
  const canUseCache =
    input.useCache !== false &&
    Boolean(input.cacheKey) &&
    process.env.RIEBECKITE_SSG_FULL_REGENERATION !== "1" &&
    process.env.RIEBECKITE_DISABLE_SSR_BUNDLE_CACHE !== "1";

  if (canUseCache && input.cacheKey) {
    const restored = await restoreStandaloneSsgBundleFromCache({
      root,
      cacheKey: input.cacheKey,
      targetDirectory: outputDirectory,
    });
    if (restored)
      return importStandaloneSsgBundle(outputDirectory, input.entry);
  }

  await mkdir(outputDirectory, { recursive: true });
  const { build } = await import("vite");
  const buildStartedAt = performance.now();
  await build({
    root,
    configFile: input.config ? false : undefined,
    mode: standaloneSsgMode,
    ...(input.config
      ? {
          define: input.config.define,
          oxc: input.config.oxc,
          plugins: [
            ...input.config.plugins.filter(
              (plugin) =>
                plugin.name !== "riebeckite-ssg" &&
                plugin.name !== "riebeckite-ssr-externals" &&
                !plugin.name.startsWith("@hono/vite-build/") &&
                !viteInternalPluginPrefixes.some((prefix) =>
                  plugin.name.startsWith(prefix),
                ),
            ),
            createFrameworkResolutionPlugin(),
            createRuntimeExternalPlugin(),
            ...(input.clientOutputDirectory
              ? [createClientManifestPlugin(root, input.clientOutputDirectory)]
              : []),
          ],
          resolve: {
            ...input.config.resolve,
            external: [],
          },
        }
      : {}),
    build: {
      emptyOutDir: false,
      outDir: outputDirectory,
      ssr: true,
      rollupOptions: {
        input: input.entry,
        output: { entryFileNames: "ssg-server.mjs", format: "es" },
      },
    },
    environments: { ssr: { resolve: { noExternal: true } } },
  });
  if (input.timingsMs)
    input.timingsMs.ssrViteBuild = performance.now() - buildStartedAt;
  if (input.useCache !== false && input.cacheKey) {
    const cacheKey = input.cacheKey;
    await measure(input.timingsMs, "ssrBundleSave", () =>
      saveStandaloneSsgBundleToCache({
        root,
        cacheKey,
        sourceDirectory: outputDirectory,
      }),
    );
  }
  return measure(input.timingsMs, "ssrBundleImport", () =>
    importStandaloneSsgBundle(outputDirectory, input.entry),
  );
}

export async function importStandaloneSsgBundle(
  outputDirectory: string,
  entry: string,
): Promise<StandaloneSsgBundle> {
  const module = (await import(
    standaloneSsgModuleUrl(outputDirectory)
  )) as SsgModule;
  if (!module.default) {
    throw new Error(`Failed to find a default export from ${entry}.`);
  }
  return { app: module.default, module };
}

export function standaloneSsgModuleUrl(outputDirectory: string): string {
  return pathToFileURL(resolve(outputDirectory, "ssg-server.mjs")).href;
}

export function createFrameworkResolutionPlugin(): Plugin {
  return {
    name: "riebeckite-ssg-framework-resolution",
    enforce: "pre",
    resolveId(source) {
      if (
        !(
          source === "hono" ||
          source.startsWith("hono/") ||
          source === "honox" ||
          source.startsWith("honox/")
        )
      ) {
        return undefined;
      }
      return frameworkRequire.resolve(source);
    },
  };
}

const runtimeExternalPackages = new Set([
  "@d2lang/d2",
  "@marp-team/marp-core",
  "@riebeckite/og-image",
  "shiki",
]);

function createRuntimeExternalPlugin(): Plugin {
  return {
    name: "riebeckite-ssg-runtime-externals",
    enforce: "pre",
    async resolveId(source, importer) {
      if (!runtimeExternalPackages.has(source)) return undefined;
      const resolved = await this.resolve(source, importer, { skipSelf: true });
      return resolved
        ? { id: pathToFileURL(resolved.id).href, external: true }
        : undefined;
    },
  };
}

export function createClientManifestPlugin(
  root: string,
  clientOutputDirectory: string,
): Plugin {
  const manifestPath = `/${relative(root, clientOutputDirectory).replaceAll("\\", "/")}/.vite/manifest.json`;
  return {
    name: "riebeckite-client-manifest",
    enforce: "pre",
    transform(code, id) {
      return id.includes("honox/dist/server/components/")
        ? code.replaceAll("/dist/.vite/manifest.json", manifestPath)
        : undefined;
    },
  };
}

export function isStandaloneSsgMode(mode: string): boolean {
  return mode === standaloneSsgMode;
}
