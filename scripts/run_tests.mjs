import { spawn } from "node:child_process";

// Runs `pnpm -r test` for every package that defines a `test` script.
// Pass `--update` to set UPDATE_GOLDEN=1 so the golden helper rewrites committed
// golden files instead of asserting against them.

const args = process.argv.slice(2);
const update = args.includes("--update");
const concurrencyIndex = args.indexOf("--concurrency");
const concurrency =
  concurrencyIndex === -1 ? undefined : args[concurrencyIndex + 1];
const baseEnv = {
  ...process.env,
  ...(update ? { UPDATE_GOLDEN: "1" } : {}),
};
const nodeOptions = process.env.NODE_OPTIONS?.trim();
const supportsIsolation = Number(process.versions.node.split(".")[0]) >= 24;
const isolate =
  supportsIsolation &&
  !nodeOptions?.includes("--test-isolation") &&
  !nodeOptions?.includes("--experimental-test-isolation");

function runPnpm(pnpmArgs, env) {
  return new Promise((resolve) => {
    const child = spawn("pnpm", pnpmArgs, {
      stdio: "inherit",
      shell: process.platform === "win32",
      env,
    });
    child.on("error", (error) => {
      console.error(error.message);
      resolve(1);
    });
    child.on("exit", (code, signal) => {
      resolve(signal ? 1 : (code ?? 1));
    });
  });
}

const recursiveArgs = ["-r"];
if (concurrency) recursiveArgs.push("--workspace-concurrency", concurrency);

if (!isolate) {
  process.exit(await runPnpm([...recursiveArgs, "test"], baseEnv));
}

const isolatedEnv = {
  ...baseEnv,
  NODE_OPTIONS: nodeOptions
    ? `${nodeOptions} --test-isolation=none`
    : "--test-isolation=none",
};
const results = await Promise.all([
  runPnpm(
    [...recursiveArgs, "--filter", "!@riebeckite/honox", "test"],
    isolatedEnv,
  ),
  runPnpm(["--filter", "@riebeckite/honox", "test"], baseEnv),
]);
process.exit(results.some((code) => code !== 0) ? 1 : 0);
