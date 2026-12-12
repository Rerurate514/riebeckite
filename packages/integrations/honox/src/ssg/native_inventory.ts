import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);

export async function nativeInventory(
  directory: string,
): Promise<Record<string, string> | undefined> {
  if (process.platform !== "linux" || process.arch !== "x64") return;
  try {
    const entry = import.meta.resolve("@riebeckite/honox");
    const root = new URL(
      entry.endsWith("/dist/index.js") ? "../" : "./",
      entry,
    );
    const binary = fileURLToPath(
      new URL("native/bin/riebeckite-inventory", root),
    );
    if (!existsSync(binary)) return;
    const { stdout } = await run(binary, [directory], {
      encoding: "buffer",
      maxBuffer: 32 * 1024 * 1024,
    });
    const result: Record<string, string> = {};
    for (let offset = 0; offset < stdout.length; ) {
      const end = stdout.indexOf(0, offset + 32);
      if (end <= offset + 32) return;
      const path = stdout.toString("utf8", offset + 32, end);
      if (Object.hasOwn(result, path) || path === "__proto__") return;
      result[path] = stdout.toString("hex", offset, offset + 32);
      offset = end + 1;
    }
    return result;
  } catch {
    return undefined;
  }
}
