import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Logger, Tracer } from "../observability.js";
import type { ResolvedRiebeckiteConfig } from "../types/resolved_riebeckite_config.js";

export type RemoteCacheConfig = {
  /** Base URL for the remote cache (http://, https://, or file://). */
  url: string;
  /** Optional bearer token sent in the Authorization header for HTTP(S). */
  token?: string;
  /** When true, reads from the remote cache without writing back. */
  readOnly?: boolean;
  /** Request timeout in milliseconds for HTTP(S) operations (default 5000). */
  timeoutMs?: number;
};

export type RemoteCacheBackend = {
  get(namespace: string, key: string): Promise<string | undefined>;
  set(namespace: string, key: string, value: string): Promise<void>;
};

const DEFAULT_TIMEOUT_MS = 5_000;

export function resolveRemoteCacheConfig(
  config: ResolvedRiebeckiteConfig | undefined,
  env: Record<string, string | undefined> = process.env,
): RemoteCacheConfig | undefined {
  const configured = config?.cache?.remote;
  const url = configured?.url ?? env.RIEBECKITE_REMOTE_CACHE_URL?.trim();
  if (!url) return undefined;
  const token =
    configured?.token ?? env.RIEBECKITE_REMOTE_CACHE_TOKEN?.trim() ?? undefined;
  const readOnly =
    configured?.readOnly ??
    (env.RIEBECKITE_REMOTE_CACHE_READ_ONLY === "1" ||
      env.RIEBECKITE_REMOTE_CACHE_READ_ONLY === "true");
  const envTimeout = env.RIEBECKITE_REMOTE_CACHE_TIMEOUT_MS
    ? Number.parseInt(env.RIEBECKITE_REMOTE_CACHE_TIMEOUT_MS, 10)
    : undefined;
  const timeoutMs =
    configured?.timeoutMs ??
    (envTimeout && Number.isFinite(envTimeout) && envTimeout > 0
      ? envTimeout
      : DEFAULT_TIMEOUT_MS);
  return {
    url,
    ...(token ? { token } : {}),
    readOnly,
    timeoutMs,
  };
}

export function createRemoteCacheBackend(
  config: RemoteCacheConfig,
  options: { logger?: Logger; tracer?: Tracer } = {},
): RemoteCacheBackend | undefined {
  let parsed: URL;
  try {
    parsed = new URL(config.url);
  } catch {
    options.logger?.warn("Invalid remote cache URL; remote cache disabled.", {
      url: config.url,
    });
    return undefined;
  }

  if (parsed.protocol === "file:") {
    return createFileRemoteCache(fileURLToPath(parsed), config, options);
  }
  if (parsed.protocol === "http:" || parsed.protocol === "https:") {
    return createHttpRemoteCache(parsed, config, options);
  }

  options.logger?.warn(
    "Unsupported remote cache protocol; remote cache disabled.",
    { protocol: parsed.protocol },
  );
  return undefined;
}

function createFileRemoteCache(
  rootDirectory: string,
  config: RemoteCacheConfig,
  options: { logger?: Logger; tracer?: Tracer },
): RemoteCacheBackend {
  return {
    async get(namespace: string, key: string): Promise<string | undefined> {
      const target = remoteFilePath(rootDirectory, namespace, key);
      try {
        const value = await fs.readFile(target, "utf8");
        options.tracer?.event("remoteCache.hit", { namespace });
        return value;
      } catch (error) {
        if (isNotFoundError(error)) {
          options.tracer?.event("remoteCache.miss", { namespace });
          return undefined;
        }
        options.logger?.warn("Remote file cache read failed; continuing.", {
          namespace,
          error: error instanceof Error ? error.message : String(error),
        });
        return undefined;
      }
    },
    async set(namespace: string, key: string, value: string): Promise<void> {
      if (config.readOnly) return;
      const target = remoteFilePath(rootDirectory, namespace, key);
      const temporaryPath = `${target}.${crypto.randomUUID()}.tmp`;
      try {
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(temporaryPath, value, "utf8");
        await fs.rename(temporaryPath, target);
        options.tracer?.event("remoteCache.write", { namespace });
      } catch (error) {
        await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
        options.logger?.warn("Remote file cache write failed; continuing.", {
          namespace,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  };
}

function createHttpRemoteCache(
  baseUrl: URL,
  config: RemoteCacheConfig,
  options: { logger?: Logger; tracer?: Tracer },
): RemoteCacheBackend {
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const headers: Record<string, string> = {};
  if (config.token) headers.Authorization = `Bearer ${config.token}`;

  const objectUrl = (namespace: string, key: string): string => {
    const base = baseUrl.href.endsWith("/") ? baseUrl.href : `${baseUrl.href}/`;
    const safeNs = encodeURIComponent(namespace);
    const keyHash = hashKey(key);
    return `${base}${safeNs}/${keyHash}.json`;
  };

  return {
    async get(namespace: string, key: string): Promise<string | undefined> {
      try {
        const response = await fetch(objectUrl(namespace, key), {
          method: "GET",
          headers,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (response.status === 404) {
          options.tracer?.event("remoteCache.miss", { namespace });
          return undefined;
        }
        if (!response.ok) {
          options.logger?.warn("Remote HTTP cache read failed; continuing.", {
            namespace,
            status: response.status,
          });
          return undefined;
        }
        const value = await response.text();
        options.tracer?.event("remoteCache.hit", { namespace });
        return value;
      } catch (error) {
        options.logger?.warn("Remote HTTP cache read failed; continuing.", {
          namespace,
          error: error instanceof Error ? error.message : String(error),
        });
        return undefined;
      }
    },
    async set(namespace: string, key: string, value: string): Promise<void> {
      if (config.readOnly) return;
      try {
        const response = await fetch(objectUrl(namespace, key), {
          method: "PUT",
          headers: {
            ...headers,
            "Content-Type": "application/json",
          },
          body: value,
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response.ok) {
          options.logger?.warn("Remote HTTP cache write failed; continuing.", {
            namespace,
            status: response.status,
          });
          return;
        }
        options.tracer?.event("remoteCache.write", { namespace });
      } catch (error) {
        options.logger?.warn("Remote HTTP cache write failed; continuing.", {
          namespace,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  };
}

function remoteFilePath(
  rootDirectory: string,
  namespace: string,
  key: string,
): string {
  const safeNamespace = namespace.replace(/[^A-Za-z0-9._-]/g, "_");
  return path.join(rootDirectory, safeNamespace, `${hashKey(key)}.json`);
}

function hashKey(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function isNotFoundError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}
