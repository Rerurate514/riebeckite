import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { withTemporaryDirectory } from "@riebeckite/test/fixtures";
import {
  deploymentTemplateFiles,
  deploymentWorkflow,
  scaffoldDeploymentFromFlags,
} from "../src/scaffold/deployment.js";
import {
  ScaffoldSiteError,
  scaffoldRiebeckiteSite,
} from "../src/scaffold/index.js";
import { SCAFFOLD_PRESET_NAMES } from "../src/scaffold/presets.js";
import { readTemplate } from "../src/scaffold/template-loader.js";
import { GITHUB_ACTIONS_SECRETS } from "../src/scaffold/wrangler-defaults.js";

test("every scaffold preset inherits the same-repository GitHub Actions workflow", async () => {
  await withTemporaryDirectory(async (directory) => {
    for (const preset of SCAFFOLD_PRESET_NAMES) {
      const targetDirectory = path.join(directory, preset);
      await scaffoldRiebeckiteSite({
        targetDirectory,
        preset,
        deployment: { type: "github-actions", content: { type: "local" } },
      });
      const workflow = await fs.readFile(
        path.join(targetDirectory, ".github/workflows/publish.yml"),
        "utf8",
      );
      assertWorkflowContract(workflow);
      assert.ok(!workflow.includes("external content repository"));
      await assertFileIsAbsent(
        path.join(targetDirectory, "github/notify-site.yml"),
      );
    }
  });
});

test("every scaffold preset omits deployment files until GitHub Actions is requested", async () => {
  await withTemporaryDirectory(async (directory) => {
    for (const preset of SCAFFOLD_PRESET_NAMES) {
      const targetDirectory = path.join(directory, preset);
      await scaffoldRiebeckiteSite({ targetDirectory, preset });
      await assertFileIsAbsent(
        path.join(targetDirectory, ".github/workflows/publish.yml"),
      );
      await assertFileIsAbsent(
        path.join(targetDirectory, "github/notify-site.yml"),
      );
    }
  });
});

test("every scaffold preset supports external content and content-push dispatch", async () => {
  await withTemporaryDirectory(async (directory) => {
    for (const preset of SCAFFOLD_PRESET_NAMES) {
      const targetDirectory = path.join(directory, preset);
      await scaffoldRiebeckiteSite({
        targetDirectory,
        preset,
        deployment: {
          type: "github-actions",
          content: {
            type: "external",
            contentRepository: "octo-org/notes",
            siteRepository: "octo-org/site",
          },
        },
      });
      const workflow = await fs.readFile(
        path.join(targetDirectory, ".github/workflows/publish.yml"),
        "utf8",
      );
      const notify = await fs.readFile(
        path.join(targetDirectory, "github/notify-site.yml"),
        "utf8",
      );
      const readme = await fs.readFile(
        path.join(targetDirectory, "README.md"),
        "utf8",
      );
      assertWorkflowContract(workflow);
      assert.match(workflow, /Check out the external content repository/);
      assert.match(workflow, /CONTENT_REPOSITORY: "octo-org\/notes"/);
      assert.match(workflow, /RIEBECKITE_CONTENT_READ_TOKEN \|\| github.token/);
      assert.match(workflow, /mv -T "\$RUNNER_TEMP\/external-content" content/);
      assert.ok(notify.includes("repos/octo-org/site/dispatches"));
      assert.match(notify, /SITE_DISPATCH_TOKEN/);
      assert.match(notify, /-f event_type=content-updated/);
      assert.match(readme, /## Deployment configuration/);
      assert.match(readme, /RIEBECKITE_CONTENT_READ_TOKEN/);
      assert.match(readme, /RIEBECKITE_APP_ID/);
      assert.match(readme, /SITE_DISPATCH_TOKEN/);
      assert.match(readme, /CLOUDFLARE_API_TOKEN/);
      assert.match(readme, /CLOUDFLARE_ACCOUNT_ID. \(variable\)/);
    }
  });
});

test("scaffoldDeploymentFromFlags rejects invalid flag combinations", () => {
  assert.throws(
    () =>
      scaffoldDeploymentFromFlags({
        githubActions: true,
        cloudflareWorkers: true,
      }),
    /--github-actions and --cloudflare-workers are mutually exclusive/,
  );
  assert.throws(
    () => scaffoldDeploymentFromFlags({ contentRepository: "octo-org/notes" }),
    /--content-repository requires --github-actions/,
  );
  assert.throws(
    () =>
      scaffoldDeploymentFromFlags({
        githubActions: true,
        contentRepository: "octo-org/notes",
      }),
    /--site-repository is required when --content-repository is used with --github-actions/,
  );
});

test("scaffold validates external repository format", async () => {
  await assert.rejects(
    () =>
      scaffoldRiebeckiteSite({
        targetDirectory: path.join(
          os.tmpdir(),
          "riebeckite-invalid-repository",
        ),
        deployment: {
          type: "github-actions",
          content: {
            type: "external",
            contentRepository: "not a repository",
            siteRepository: "octo-org/site",
          },
        },
      }),
    ScaffoldSiteError,
  );
  await assert.rejects(
    () =>
      scaffoldRiebeckiteSite({
        targetDirectory: path.join(os.tmpdir(), "riebeckite-invalid-site"),
        deployment: {
          type: "github-actions",
          content: {
            type: "external",
            contentRepository: "octo-org/notes",
            siteRepository: "not a repository",
          },
        },
      }),
    ScaffoldSiteError,
  );
});

test("the generated workflow is rendered from the packaged deployment template", () => {
  const template = new TextDecoder()
    .decode(readTemplate("deployment/github-actions/publish.yml"))
    .replaceAll("\r\n", "\n");
  const files = deploymentTemplateFiles({ type: "local" });
  const workflow = files.find(
    (file) => file.path === ".github/workflows/publish.yml",
  );
  assert.ok(workflow, "deploymentTemplateFiles must include publish.yml");
  const generated = workflow.content;
  const generatedText =
    typeof generated === "string"
      ? generated
      : new TextDecoder().decode(generated);
  const normalized = generatedText.replaceAll("\r\n", "\n");
  const fragment = (name: string) =>
    new TextDecoder()
      .decode(readTemplate(`deployment/github-actions/${name}.yml`))
      .trimEnd();
  const expected = template
    .replace("{{contentCheckout}}", "")
    .replace("{{contentReady}}", "")
    .replace("\n{{contentSave}}", "")
    .replace("{{schedule}}", "")
    .replaceAll(
      "{{cloudflareApiToken}}",
      GITHUB_ACTIONS_SECRETS.CLOUDFLARE_API_TOKEN,
    )
    .replaceAll(
      "{{cloudflareAccountId}}",
      GITHUB_ACTIONS_SECRETS.CLOUDFLARE_ACCOUNT_ID,
    )
    .replaceAll("{{packageManagerSetup}}", `${fragment("npm-inputs")}\n\n`)
    .replaceAll("{{dependencyCache}}", `${fragment("npm-cache")}\n\n`)
    .replaceAll(
      "{{nodeCache}}",
      "steps.dependencies.outputs.key == '' && steps.revision.outputs.lock != '' && 'npm' || ''",
    )
    .replaceAll("{{installSteps}}", fragment("npm-install"))
    .replaceAll("{{lockfile}}", "package-lock.json");
  assert.equal(
    normalized,
    expected,
    "the generated workflow must be the packaged template with placeholders resolved",
  );
  for (const placeholder of [
    "{{contentCheckout}}",
    "{{contentReady}}",
    "{{contentSave}}",
    "{{schedule}}",
    "{{cloudflareApiToken}}",
    "{{cloudflareAccountId}}",
    "{{packageManagerSetup}}",
    "{{nodeCache}}",
    "{{dependencyCache}}",
    "{{installSteps}}",
    "{{lockfile}}",
  ]) {
    assert.ok(
      !normalized.includes(placeholder),
      `the generated workflow must not leak ${placeholder}`,
    );
  }
});

test("npm reuses only exact dependency matches before the publication gate", () => {
  const workflow = deploymentWorkflow({ type: "local" });
  const cache = workflow.slice(
    workflow.indexOf("Restore locked npm dependencies"),
    workflow.indexOf("Install dependencies"),
  );
  assert.ok(cache.includes("if: steps.dependencies.outputs.key != ''"));
  assert.ok(!cache.includes("restore-keys"));
  assert.match(cache, /\$\{\{ runner\.temp \}\}\/wrangler/);
  assert.ok(cache.includes("steps.version.outputs.wrangler"));
  assert.match(
    workflow,
    /RIEBECKITE_SKIP_BROWSER_DOWNLOAD != 'true'.*~\/\.cache\/puppeteer.*PUPPETEER_SKIP_DOWNLOAD=true.*npm rebuild puppeteer/s,
  );
  assert.match(
    cache,
    /key: .*runner\.os.*runner\.arch.*steps\.node\.outputs\.node-version.*steps\.dependencies\.outputs\.key/,
  );
  assert.match(
    workflow,
    /Start Wrangler version lookup.*Restore locked npm dependencies.*tar -xf.*elif .*package-lock\.json.*npm ci.*tar -cf.*install\.ok.*publish gate/s,
  );
});

test("pnpm workflows set up pnpm and install its lockfile", () => {
  const files = deploymentTemplateFiles({ type: "local" }, undefined, {
    packageManager: "pnpm",
  });
  const workflow = files.find(
    (file) => file.path === ".github/workflows/publish.yml",
  );
  assert.ok(workflow, "deploymentTemplateFiles must include publish.yml");
  const text =
    typeof workflow.content === "string"
      ? workflow.content
      : new TextDecoder().decode(workflow.content);
  assert.match(
    text,
    /pnpm\/action-setup@b906affcce14559ad1aafd4ab0e942779e9f58b1 # v4\.3\.0/,
  );
  assert.match(text, /version: 11\.5\.3/);
  assert.ok(text.includes("steps.revision.outputs.lock != '' && 'pnpm' || ''"));
  assert.match(text, /if \[ -f pnpm-lock\.yaml \]; then/);
  assert.match(text, /pnpm install --frozen-lockfile --prefer-offline/);
  assert.ok(text.includes("hashFiles('pnpm-lock.yaml')"));
  assert.ok(
    text.includes("run: ./node_modules/.bin/riebeckite publish gate --build"),
  );
  assert.ok(!text.includes("package-lock.json"));
  assert.ok(!text.includes("npm ci"));
  assert.ok(!text.includes("npm-modules.tar"));
  assert.ok(!text.includes("run: npm exec"));
  for (const placeholder of ["{{packageManagerSetup}}", "{{exec}}"]) {
    assert.ok(!text.includes(placeholder));
  }
});

test("the deployment workflow renders the configured schedule", () => {
  const enabled = deploymentWorkflow(
    { type: "local" },
    {
      enabled: true,
      intervalMinutes: 30,
    },
  );
  assert.match(
    enabled,
    /on:\n {2}push:\n {4}branches: \[main\]\n {2}schedule:\n {4}- cron: "\*\/30 \* \* \* \*"\n {2}workflow_dispatch:/,
  );
  const disabled = deploymentWorkflow(
    { type: "local" },
    {
      enabled: false,
      intervalMinutes: 30,
    },
  );
  assert.ok(!disabled.includes("schedule:"));
});

test("the external-content workflow and notify template render without leaking placeholders", () => {
  const files = deploymentTemplateFiles({
    type: "external",
    contentRepository: "octo-org/notes",
    siteRepository: "octo-org/site",
  });
  const workflow = files.find(
    (file) => file.path === ".github/workflows/publish.yml",
  );
  const notify = files.find((file) => file.path === "github/notify-site.yml");
  assert.ok(workflow, "deploymentTemplateFiles must include publish.yml");
  assert.ok(notify, "deploymentTemplateFiles must include notify-site.yml");
  const workflowText =
    typeof workflow.content === "string"
      ? workflow.content
      : new TextDecoder().decode(workflow.content);
  const notifyText =
    typeof notify.content === "string"
      ? notify.content
      : new TextDecoder().decode(notify.content);
  assert.match(
    workflowText,
    /Check out the external content repository.*Install dependencies.*Restore Riebeckite bundle cache.*Verify external content checkout.*publish gate/s,
  );
  assert.ok(
    notifyText.includes("gh api --method POST repos/octo-org/site/dispatches"),
  );
  for (const placeholder of [
    "{{contentCheckout}}",
    "{{contentReady}}",
    "{{contentSave}}",
    "{{contentRepository}}",
    "{{contentReadToken}}",
    "{{siteDispatchToken}}",
    "{{owner}}",
    "{{repository}}",
  ]) {
    assert.ok(
      !workflowText.includes(placeholder) && !notifyText.includes(placeholder),
      `the generated external-content files must not leak ${placeholder}`,
    );
  }
});

function assertWorkflowContract(workflow: string): void {
  for (const value of [
    "on:",
    "push:",
    "workflow_dispatch:",
    "repository_dispatch:",
    "types: [content-updated]",
    "concurrency:",
    "contents: write",
    "actions/cache@0057852bfaa89a56745cba8c7296529d2fc39830",
    "./node_modules/.bin/riebeckite publish gate --build",
    "./node_modules/.bin/riebeckite publish record --trigger ci",
    "Restore publication state",
    "Persist publication state",
    "refs/heads/$PUBLICATION_STATE_BRANCH",
  ]) {
    assert.ok(workflow.includes(value), `workflow is missing ${value}`);
  }
  assert.ok(!workflow.includes("publish validate"));
  assert.ok(
    !workflow.includes("git add publication/state.json"),
    "the workflow must not commit publication state to the source branch",
  );
  assertBuildStateCacheContract(workflow);
}

function assertBuildStateCacheContract(workflow: string): void {
  const cacheStepStart = workflow.indexOf("Restore Riebeckite build state");
  assert.ok(cacheStepStart >= 0, "workflow must restore a Actions cache");
  const cacheStepEnd = workflow.indexOf("\n\n", cacheStepStart);
  const cacheStep = workflow.slice(
    cacheStepStart,
    cacheStepEnd === -1 ? undefined : cacheStepEnd,
  );

  for (const cachePath of [
    ".riebeckite/cache",
    ".riebeckite/build/content-state.bin",
    ".riebeckite/ssg-output-cache.json",
    ".riebeckite/ssg-output-cache.entries",
  ]) {
    assert.ok(
      cacheStep.includes(cachePath),
      `build-state cache must include ${cachePath}`,
    );
  }
  assert.doesNotMatch(
    cacheStep,
    /publication-snapshot\.json|ssg-output-cache\.fast-path\.json/,
  );
  assert.ok(
    !cacheStep.includes("dist"),
    "build-state cache must never include dist/ so the deploy artifact stays authoritative",
  );
  assert.ok(
    cacheStep.includes("continue-on-error: true"),
    "cache restore and save must never fail the deploy",
  );

  const key = extractCacheKey(cacheStep);
  const githubExpression = (expression: string) => `$${`{{ ${expression} }}`}`;
  assert.ok(
    workflow.includes(
      `LOCK_HASH: ${githubExpression("hashFiles('package-lock.json')")}`,
    ),
  );
  assert.ok(
    workflow.includes(
      `CONFIG_HASH: ${githubExpression("hashFiles('riebeckite.config.ts')")}`,
    ),
  );
  assert.ok(
    key.includes("riebeckite-build-v2-"),
    "cache key must be versioned so stale contracts are never restored",
  );
  assert.ok(
    key.includes(githubExpression("runner.os")) &&
      key.includes(`node${githubExpression("env.NODE_VERSION")}`),
    "cache key must scope the runner OS and Node.js version",
  );
  assert.ok(
    key.includes(githubExpression("steps.revision.outputs.lock")),
    "cache key must scope the dependency lockfile",
  );
  assert.ok(
    key.includes(githubExpression("steps.revision.outputs.config")),
    "cache key must scope the site configuration",
  );
  assert.ok(
    key.includes(
      `${githubExpression("github.run_id")}-${githubExpression("github.run_attempt")}`,
    ),
    "cache key must be unique per run and attempt so saved generations are immutable",
  );

  const restoreKeys = extractRestoreKeys(cacheStep);
  assert.equal(restoreKeys.length, 2, "workflow must define two fallback keys");
  for (const restoreKey of restoreKeys) {
    assert.ok(
      key.startsWith(restoreKey),
      `restore-key ${restoreKey} must be a prefix of the cache key`,
    );
  }
  assert.equal(
    restoreKeys[0],
    `riebeckite-build-v2-${githubExpression("runner.os")}-node${githubExpression("env.NODE_VERSION")}-${githubExpression("steps.revision.outputs.lock")}-${githubExpression("steps.revision.outputs.config")}-`,
    "first restore-key must fall back within the same configuration",
  );
  assert.equal(
    restoreKeys[1],
    `riebeckite-build-v2-${githubExpression("runner.os")}-node${githubExpression("env.NODE_VERSION")}-${githubExpression("steps.revision.outputs.lock")}-`,
    "second restore-key must fall back across configuration changes with the same dependencies",
  );

  assert.ok(
    workflow.includes('NODE_VERSION: "22"'),
    "workflow must define the pinned Node.js version used by setup-node and the cache key",
  );
  assert.ok(
    workflow.includes(`node-version: ${githubExpression("env.NODE_VERSION")}`),
    "setup-node must use the pinned Node.js version",
  );
  assert.ok(
    !workflow.includes("riebeckite-content-v3"),
    "workflow must not restore the dead content cache key",
  );

  const installIndex = workflow.indexOf("npm ci");
  const restoreIndex = cacheStepStart;
  const verifiedInstall = workflow.indexOf('test -f "$RUNNER_TEMP/install.ok"');
  const gateIndex = workflow.indexOf(
    "./node_modules/.bin/riebeckite publish gate --build",
  );
  const deployIndex = workflow.indexOf("cloudflare/wrangler-action");
  const preparedDeploy = workflow.indexOf(
    '"$RUNNER_TEMP/wrangler/node_modules/.bin/wrangler" deploy',
  );
  assert.ok(gateIndex < preparedDeploy && preparedDeploy < deployIndex);
  assert.ok(workflow.includes("./node_modules/.bin/wrangler deploy"));
  assert.ok(workflow.includes('>> "$GITHUB_STEP_SUMMARY"'));
  assert.match(workflow, /if: steps\.prepared\.outputs\.ready == 'true'/);
  assert.match(workflow, /if: steps\.prepared\.outputs\.ready != 'true'/);
  assert.ok(workflow.includes('RIEBECKITE_BINARY_BUILD_STATE: "1"'));
  const recordIndex = workflow.indexOf(
    "./node_modules/.bin/riebeckite publish record",
  );
  assert.ok(
    installIndex >= 0 &&
      installIndex < restoreIndex &&
      restoreIndex < verifiedInstall &&
      verifiedInstall < gateIndex &&
      gateIndex < workflow.indexOf("Use prepared Wrangler") &&
      workflow.indexOf("Use prepared Wrangler") < deployIndex &&
      deployIndex < recordIndex,
    "workflow must check the built artifact before deploying and record only after deploy",
  );
  assert.ok(
    workflow.includes("riebeckite-wrangler-v1-") &&
      workflow.includes("steps.wrangler.outputs.cache-hit != 'true'") &&
      workflow.indexOf("Prepare Wrangler") < verifiedInstall,
  );
  assert.ok(
    workflow.includes('RIEBECKITE_IGNORE_FS_TIMESTAMPS: "1"'),
    "workflow must ignore checkout filesystem timestamps for stable metadata fingerprints",
  );
  assert.ok(
    workflow.includes("Restore Riebeckite bundle cache") &&
      workflow.includes(".riebeckite/client-build-cache") &&
      workflow.includes(".riebeckite/ssg-bundle-cache") &&
      workflow.includes("riebeckite-bundles-v1-"),
    "workflow must cache compiled client and SSG server bundles in a low-churn cache layer",
  );
  const bundleStep = workflow.slice(
    workflow.indexOf("Restore Riebeckite bundle cache"),
  );
  const bundleKey = extractCacheKey(bundleStep);
  const [bundlePrefix] = extractRestoreKeys(bundleStep);
  assert.ok(bundleKey.startsWith(bundlePrefix));
  assert.ok(bundlePrefix.includes("steps.node.outputs.node-version"));
  assert.ok(
    workflow.includes("RIEBECKITE_REMOTE_CACHE_URL") &&
      workflow.includes("RIEBECKITE_REMOTE_CACHE_TOKEN"),
    "workflow must forward optional remote cache configuration to riebeckite build",
  );
}

function extractCacheKey(cacheStep: string): string {
  const line = cacheStep
    .split("\n")
    .find((candidate) => candidate.trim().startsWith("key:"));
  assert.ok(line, "cache step must define a key");
  return line.slice(line.indexOf("key:") + "key:".length).trim();
}

function extractRestoreKeys(cacheStep: string): string[] {
  const lines = cacheStep.split("\n");
  const markerIndex = lines.findIndex((line) =>
    line.includes("restore-keys: |"),
  );
  assert.ok(markerIndex >= 0, "cache step must define restore-keys");
  const restoreKeys: string[] = [];
  for (const line of lines.slice(markerIndex + 1)) {
    if (!line.trim()) {
      break;
    }
    restoreKeys.push(line.trim());
  }
  return restoreKeys;
}

async function assertFileIsAbsent(filePath: string): Promise<void> {
  await assert.rejects(fs.access(filePath));
}
