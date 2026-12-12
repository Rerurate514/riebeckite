import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

const cwd = resolve(
  import.meta.dirname,
  "../packages/integrations/honox/native",
);
const target = "x86_64-unknown-linux-musl";
const targetDir = resolve(import.meta.dirname, "../.riebeckite/native-target");
const name = "riebeckite-inventory";
execFileSync("cargo", ["build", "--release", "--locked", "--target", target], {
  cwd,
  stdio: "inherit",
  env: {
    ...process.env,
    CARGO_TARGET_DIR: targetDir,
    CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER: "rust-lld",
  },
});
mkdirSync(join(cwd, "bin"), { recursive: true });
const output = join(cwd, "bin", name);
copyFileSync(join(targetDir, target, "release", name), output);
chmodSync(output, 0o755);
