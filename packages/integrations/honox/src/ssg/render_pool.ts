import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import type { SsgRunnerOptions } from "./runner.js";

export class TransferredHtml extends Response {
  constructor(
    readonly bytesBuffer: ArrayBuffer,
    init: ResponseInit,
  ) {
    super(null, init);
  }
}

export function renderPool(options: SsgRunnerOptions) {
  const requested = Number(process.env.RIEBECKITE_SSG_WORKERS);
  if (
    !options.bundleUrl ||
    options.plugins?.length ||
    !Number.isInteger(requested)
  )
    return;
  const count = Math.min(
    requested,
    availableParallelism(),
    options.concurrency ?? 8,
    8,
  );
  if (count < 2) return;
  const entry = import.meta.resolve("@riebeckite/honox");
  const url = new URL(
    entry.endsWith("/dist/index.js")
      ? "../render_worker.mjs"
      : "./render_worker.mjs",
    entry,
  );
  const workers: Worker[] = [];
  const pending = new Map<number, PromiseWithResolvers<Response>>();
  let sequence = 0;
  let failure: Error | undefined;
  function fail(error: Error) {
    failure = error;
    for (const job of pending.values()) job.reject(error);
    pending.clear();
  }
  const request: SsgRunnerOptions["app"]["request"] = (path, init, env) => {
    if (failure) throw failure;
    if (typeof path !== "string") return options.app.request(path, init, env);
    const id = sequence++;
    const index = id % count;
    let worker = workers[index];
    if (!worker) {
      worker = new Worker(url, {
        workerData: options.bundleUrl,
        env: { ...process.env, RIEBECKITE_RENDER_WORKER: "1" },
      });
      workers.push(worker);
      worker.on("error", fail);
      worker.on("exit", () => fail(new Error("SSG render worker exited.")));
      worker.on("message", ({ id, body, init, error }) => {
        const job = pending.get(id);
        if (!job) return;
        pending.delete(id);
        if (error !== undefined) return job.reject(new Error(error));
        try {
          if (
            options.htmlAsBytes &&
            body &&
            new Headers(init.headers).get("content-type")?.split(";")[0] ===
              "text/html" &&
            init.status === 200
          ) {
            job.resolve(new TransferredHtml(body, init));
          } else {
            job.resolve(new Response(body, init));
          }
        } catch (error) {
          job.reject(error);
        }
      });
    }
    const job = Promise.withResolvers<Response>();
    worker.postMessage({
      id,
      path,
      method: init?.method,
      headers: [...new Headers(init?.headers)],
      env,
    });
    pending.set(id, job);
    return job.promise;
  };
  return {
    app: Object.assign(Object.create(options.app), {
      request,
    }) as SsgRunnerOptions["app"],
    count,
    close: () => Promise.all(workers.map((worker) => worker.terminate())),
  };
}
