import { parentPort, workerData } from "node:worker_threads";

const { default: app } = await import(workerData);
parentPort.on("message", (job) => {
  render(job).catch((error) =>
    parentPort.postMessage({ id: job.id, error: String(error) }),
  );
});

async function render({ id, path, method, headers, env }) {
  const response = await app.request(path, { method, headers }, env);
  const body = response.body ? await response.arrayBuffer() : null;
  parentPort.postMessage(
    {
      id,
      body,
      init: {
        status: response.status,
        statusText: response.statusText,
        headers: [...response.headers],
      },
    },
    body ? [body] : [],
  );
}
