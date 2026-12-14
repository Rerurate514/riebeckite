import { isUtf8 } from "node:buffer";
import {
  combineAfterResponseHooks,
  defaultExtensionMap,
  fetchRoutesContent,
  redirectPlugin,
  saveContentToFile,
  toSSG,
} from "hono/ssg";
import { renderPool, TransferredHtml } from "./render_pool.js";

type ToSsgOptions = NonNullable<Parameters<typeof toSSG>[2]>;
const binaryHtmlType = "application/x-riebeckite-html";

export type SsgRunnerOptions = {
  readonly app: Parameters<typeof toSSG>[0];
  readonly bundleUrl?: string;
  readonly outDir: string;
  readonly htmlAsBytes?: boolean;
  readonly write: (
    path: string,
    data: string | Uint8Array,
    htmlBytes?: boolean,
  ) => Promise<void>;
  readonly plugins?: ToSsgOptions["plugins"];
  readonly extensionMap?: Record<string, string>;
  readonly concurrency?: number;
  readonly incremental: boolean;
};

export async function runSsg(options: SsgRunnerOptions) {
  return await withSsgRenderEnvironment(options.incremental, async () => {
    const concurrency = options.concurrency ?? 2;
    const extensionMap = options.extensionMap ?? defaultExtensionMap;
    const binary =
      options.htmlAsBytes &&
      Number.isSafeInteger(concurrency) &&
      concurrency > 0 &&
      extensionMap["text/html"] === "html" &&
      !options.plugins?.length &&
      !(binaryHtmlType in extensionMap);
    const pool = renderPool({ ...options, htmlAsBytes: binary });
    const app = pool?.app ?? options.app;
    try {
      if (binary)
        return await renderBounded(
          app,
          options,
          extensionMap,
          options.concurrency ?? pool?.count ?? concurrency,
        );
      return await toSSG(
        app,
        { writeFile: options.write, mkdir: async () => {} },
        {
          dir: options.outDir,
          plugins: [
            redirectPlugin(),
            failOnServerError(),
            ...(options.plugins ?? []),
          ],
          extensionMap,
          ...(options.concurrency === undefined && !pool
            ? {}
            : { concurrency: options.concurrency ?? pool?.count }),
        },
      );
    } finally {
      await pool?.close();
    }
  });
}

async function renderBounded(
  app: SsgRunnerOptions["app"],
  options: SsgRunnerOptions,
  extensionMap: Record<string, string>,
  concurrency: number,
): ReturnType<typeof toSSG> {
  const htmlBuffers = new WeakSet<ArrayBufferLike>();
  class HtmlResponse extends Response {
    constructor(private readonly source: Response) {
      super(source.body, { headers: { "Content-Type": binaryHtmlType } });
    }
    override async arrayBuffer() {
      const buffer =
        this.source instanceof TransferredHtml
          ? this.source.bytesBuffer
          : await super.arrayBuffer();
      htmlBuffers.add(buffer);
      return buffer;
    }
  }
  const after = combineAfterResponseHooks(
    [redirectPlugin(), failOnServerError()].flatMap(
      (plugin) => plugin.afterResponseHook ?? [],
    ),
  );
  const routes = fetchRoutesContent(
    app,
    undefined,
    async (original) => {
      const response = await after(original);
      if (!response) return false;
      if (
        response.text !== Response.prototype.text ||
        response.headers.get("content-type")?.split(";")[0] !== "text/html"
      )
        return response;
      return new HtmlResponse(response);
    },
    concurrency,
  );
  const files: string[] = [];
  const dirs = new Set<string>();
  const fs: Parameters<typeof toSSG>[1] = {
    mkdir: async () => {},
    writeFile(path, data) {
      if (typeof data === "string" || !htmlBuffers.has(data.buffer))
        return options.write(path, data);
      if (
        !isUtf8(data) ||
        (data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf)
      )
        return options.write(path, new TextDecoder().decode(data));
      return options.write(path, data, true);
    },
  };
  const extensions = { ...extensionMap, [binaryHtmlType]: "html" };
  try {
    for await (const pages of routes) {
      if (!pages) continue;
      const worker = async () => {
        for (const page of pages) {
          const index = files.length;
          files.push("");
          files[index] =
            (await saveContentToFile(
              page,
              fs,
              options.outDir,
              extensions,
              dirs,
            )) ?? "";
        }
      };
      const results = await Promise.allSettled(
        Array.from({ length: Math.min(concurrency, 64) }, worker),
      );
      for (const result of results)
        if (result.status === "rejected") throw result.reason;
    }
    return { success: true, files: files.filter(Boolean) };
  } catch (error) {
    return {
      success: false,
      files: [],
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }
}

function failOnServerError(): NonNullable<ToSsgOptions["plugins"]>[number] {
  return {
    afterResponseHook(response) {
      if (response.status >= 500) {
        throw new Error(
          `SSG route responded with status ${response.status}: ${response.statusText}`,
        );
      }
      return response;
    },
  };
}

async function withSsgRenderEnvironment<T>(
  incremental: boolean,
  operation: () => Promise<T>,
): Promise<T> {
  const previousFullRegeneration = process.env.RIEBECKITE_SSG_FULL_REGENERATION;
  const previousSkipUnchanged = process.env.RIEBECKITE_SSG_SKIP_UNCHANGED;
  process.env.RIEBECKITE_SSG_FULL_REGENERATION = incremental ? "" : "1";
  process.env.RIEBECKITE_SSG_SKIP_UNCHANGED = incremental ? "1" : "";
  try {
    return await operation();
  } finally {
    restoreEnvironmentVariable(
      "RIEBECKITE_SSG_FULL_REGENERATION",
      previousFullRegeneration,
    );
    restoreEnvironmentVariable(
      "RIEBECKITE_SSG_SKIP_UNCHANGED",
      previousSkipUnchanged,
    );
  }
}

function restoreEnvironmentVariable(
  name: string,
  value: string | undefined,
): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
