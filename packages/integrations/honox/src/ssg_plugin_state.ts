import type { toSSG } from "hono/ssg";
import type { ResolvedConfig } from "vite";
import type { BuildArtifactWriter } from "./ssg/artifact_writer.js";
import type { ClientBuildArtifacts } from "./ssg/build_output.js";
import type { OutputCacheState } from "./ssg/output_cache.js";
import type {
  SsgModule,
  SsgOutputChangeSet,
  SsgOutputMetrics,
} from "./ssg/types.js";
import type { ResolvedHonoxApplication } from "./vite_runner_helpers.js";

type ToSsgOptions = NonNullable<Parameters<typeof toSSG>[2]>;

export type RiebeckiteSsgOptions = {
  entry?: string;
  plugins?: ToSsgOptions["plugins"];
  extensionMap?: Record<string, string>;
  concurrency?: number;
};

export type PendingOutputCache = {
  path: string;
  state: OutputCacheState;
  metrics: SsgOutputMetrics;
  timingsMs: Record<string, number> | undefined;
  outDir: string;
  publicDir: string | false | undefined;
  configFile: string | undefined;
  publicationFingerprint?: string;
  publicationSnapshot?: {
    readonly entries: readonly unknown[];
    readonly redirects: readonly unknown[];
    readonly outputs: readonly unknown[];
  };
  outputPlanInput: {
    inventory: SsgOutputChangeSet["affected"];
    affectedPaths: ReadonlySet<string>;
    removed: SsgOutputChangeSet["removed"];
    cacheAvailable: boolean;
    honoStaticRoutePaths: ReadonlySet<string>;
    viteClientAssetPaths: ReadonlySet<string>;
    sitePublicAssetPaths: ReadonlySet<string>;
  };
  provenance: ReturnType<NonNullable<SsgModule["content"]>["getProvenance"]>;
  content: NonNullable<SsgModule["content"]> | undefined;
  reusablePaths: ReadonlySet<string>;
};

export type SsgPluginLogger = {
  warn(message: string): void;
  info(message: string): void;
};

type RestoredConfig = {
  mode: "production";
  root: string;
  build: { outDir: string };
  publicDir: string;
  configFile: string;
  application: ResolvedHonoxApplication;
  bundleDirectory: string;
  bundleFingerprint: string;
  bundleConfigFingerprint: string;
  appFingerprint: string;
  previousOutputCache: OutputCacheState;
};

export interface SsgPluginState {
  viteBuildStartedAt?: number;
  virtualId: string;
  resolvedVirtualId: string;
  entry: string;
  resolvedConfig: ResolvedConfig | RestoredConfig | undefined;
  publicationOutputDirectory: string | undefined;
  clientOutputDirectory: string | undefined;
  artifactWriter: BuildArtifactWriter | undefined;
  pendingOutputCache: PendingOutputCache | undefined;
  clientBuildArtifacts: ClientBuildArtifacts | undefined;
  outputChecksums: Map<string, string>;
}
