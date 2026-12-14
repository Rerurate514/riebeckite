import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, renameSync } from "node:fs";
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

const core = resolve(import.meta.dirname, "../packages/core/native");
mkdirSync(join(core, "bin"), { recursive: true });
const engineTarget = "x86_64-unknown-linux-gnu";
execFileSync(
  "cargo",
  [
    "build",
    "--release",
    "--locked",
    "--manifest-path",
    join(core, "Cargo.toml"),
    "--target",
    engineTarget,
  ],
  {
    cwd,
    stdio: "inherit",
    env: { ...process.env, CARGO_TARGET_DIR: targetDir },
  },
);
const engine = join(core, "bin", "engine.node");
const temporaryEngine = `${engine}.${process.pid}`;
copyFileSync(
  join(targetDir, engineTarget, "release", "libriebeckite_engine.so"),
  temporaryEngine,
);
renameSync(temporaryEngine, engine);
execFileSync(
  "rustc",
  [
    "--edition=2021",
    "--crate-type=cdylib",
    "--target=wasm32-unknown-unknown",
    "-C",
    "opt-level=3",
    "-C",
    "strip=symbols",
    "-C",
    "panic=abort",
    join(core, "lib.rs"),
    "-o",
    join(core, "bin", "content.wasm"),
  ],
  { cwd, stdio: "inherit" },
);
