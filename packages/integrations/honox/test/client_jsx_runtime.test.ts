import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build, createServer, type UserConfig } from "vite";
import { riebeckite, riebeckiteVite } from "../src/vite_plugin.js";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);
const workParent = path.join(
  repoRoot,
  "packages",
  "integrations",
  "honox",
  ".riebeckite",
);

class FakeNode {
  parentNode: FakeElement | null = null;
  childNodes: FakeNode[] = [];

  get textContent(): string {
    return this.childNodes.map((child) => child.textContent).join("");
  }

  remove(): void {
    this.parentNode?.removeChild(this);
  }
}

class FakeText extends FakeNode {
  readonly nodeType = 3;
  nodeValue: string;

  constructor(value: string) {
    super();
    this.nodeValue = value;
  }

  override get textContent(): string {
    return this.nodeValue;
  }
}

class FakeElement extends FakeNode {
  readonly nodeType = 1;
  readonly tagName: string;
  readonly nodeName: string;
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> = {};

  constructor(tag: string) {
    super();
    this.tagName = tag.toUpperCase();
    this.nodeName = this.tagName;
  }

  get firstChild(): FakeNode | null {
    return this.childNodes[0] ?? null;
  }

  get nextSibling(): FakeNode | null {
    if (!this.parentNode) return null;
    const index = this.parentNode.childNodes.indexOf(this);
    return index >= 0 ? (this.parentNode.childNodes[index + 1] ?? null) : null;
  }

  appendChild<T extends FakeNode>(child: T): T {
    return this.insertBefore(child, null);
  }

  insertBefore<T extends FakeNode>(child: T, before: FakeNode | null): T {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    const index = before ? this.childNodes.indexOf(before) : -1;
    if (index >= 0) this.childNodes.splice(index, 0, child);
    else this.childNodes.push(child);
    return child;
  }

  removeChild<T extends FakeNode>(child: T): T {
    const index = this.childNodes.indexOf(child);
    if (index >= 0) this.childNodes.splice(index, 1);
    child.parentNode = null;
    return child;
  }

  replaceChildren(...nodes: FakeNode[]): void {
    for (const child of [...this.childNodes]) this.removeChild(child);
    for (const node of nodes) this.appendChild(node);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  addEventListener(): void {}
  removeEventListener(): void {}

  findByTag(tag: string): FakeElement[] {
    const target = tag.toUpperCase();
    const matches: FakeElement[] = [];
    for (const child of this.childNodes) {
      if (child instanceof FakeElement) {
        if (child.tagName === target) matches.push(child);
        matches.push(...child.findByTag(tag));
      }
    }
    return matches;
  }
}

async function withFakeDocument<T>(
  run: (container: FakeElement) => Promise<T> | T,
): Promise<T> {
  const previousDocument = globalThis.document;
  const fakeDocument = {
    createElement: (tag: string) => new FakeElement(tag),
    createTextNode: (text: string) => new FakeText(String(text)),
    createComment: (text: string) => new FakeText(text),
    createDocumentFragment: () => new FakeElement("#fragment"),
  };
  Object.defineProperty(globalThis, "document", {
    value: fakeDocument,
    configurable: true,
    writable: true,
  });
  try {
    return await run(new FakeElement("div"));
  } finally {
    if (previousDocument === undefined) {
      Reflect.deleteProperty(globalThis, "document");
    } else {
      Object.defineProperty(globalThis, "document", {
        value: previousDocument,
        configurable: true,
        writable: true,
      });
    }
  }
}

async function createFixtureRoot(): Promise<string> {
  await mkdir(workParent, { recursive: true });
  const root = await mkdtemp(path.join(workParent, "client-jsx-runtime-"));
  await mkdir(path.join(root, "content"), { recursive: true });
  await writeFile(
    path.join(root, "riebeckite.config.ts"),
    'export default { site: { title: "Test" } };\n',
  );
  await writeFile(
    path.join(root, "entry.tsx"),
    `/** @jsxRuntime automatic */
/** @jsxImportSource hono/jsx */
import { createRoot } from "hono/jsx/dom/client";

export function mount(container: HTMLElement) {
  const root = createRoot(container);
  root.render(
    <div class="rr-text-fragment">
      <button type="button">Copy link</button>
      <button type="button">Copy quote</button>
    </div>,
  );
  return root;
}
`,
  );
  await writeFile(
    path.join(root, "precompiled.js"),
    `import { createRoot } from "hono/jsx/dom/client";
import { jsx, jsxs } from "hono/jsx/jsx-runtime";

export function mount(container) {
  const root = createRoot(container);
  root.render(
    jsxs("div", {
      class: "rr-text-fragment",
      children: [
        jsx("button", { type: "button", children: "Copy link" }),
        jsx("button", { type: "button", children: "Copy quote" }),
      ],
    }),
  );
  return root;
}
`,
  );
  await writeFile(
    path.join(root, "server.tsx"),
    `/** @jsxRuntime automatic */
/** @jsxImportSource hono/jsx */
import { renderToString } from "hono/jsx/dom/server";

export function render(): string {
  return renderToString(<button type="button">Copy link</button>);
}
`,
  );
  return root;
}

test("client build resolves hono/jsx/jsx-runtime to the DOM runtime so buttons keep their labels", async (t) => {
  const root = await createFixtureRoot();
  t.after(() => rm(root, { recursive: true, force: true }));

  await build({
    root,
    configFile: false,
    mode: "client",
    logLevel: "silent",
    plugins: [...riebeckite({ appRoot: root, warmContent: false })],
    build: {
      outDir: "dist-client",
      minify: false,
      lib: {
        entry: path.join(root, "entry.tsx"),
        formats: ["es"],
        fileName: "client",
      },
    },
  });

  const clientModule = (await import(
    pathToFileURL(path.join(root, "dist-client", "client.js")).href
  )) as { mount: (container: unknown) => { unmount: () => void } };

  await withFakeDocument((container) => {
    const mounted = clientModule.mount(container);
    const labels = container
      .findByTag("button")
      .map((button) => button.textContent);
    assert.deepEqual(labels, ["Copy link", "Copy quote"]);
    mounted.unmount();
  });
});

test("client build redirects precompiled hono/jsx/jsx-runtime imports to the DOM runtime", async (t) => {
  const root = await createFixtureRoot();
  t.after(() => rm(root, { recursive: true, force: true }));

  await build({
    root,
    configFile: false,
    mode: "client",
    logLevel: "silent",
    plugins: [...riebeckite({ appRoot: root, warmContent: false })],
    build: {
      outDir: "dist-precompiled",
      minify: false,
      lib: {
        entry: path.join(root, "precompiled.js"),
        formats: ["es"],
        fileName: "precompiled",
      },
    },
  });

  const clientModule = (await import(
    pathToFileURL(path.join(root, "dist-precompiled", "precompiled.js")).href
  )) as { mount: (container: unknown) => { unmount: () => void } };

  await withFakeDocument((container) => {
    const mounted = clientModule.mount(container);
    const labels = container
      .findByTag("button")
      .map((button) => button.textContent);
    assert.deepEqual(labels, ["Copy link", "Copy quote"]);
    mounted.unmount();
  });
});

test("SSR build keeps the server JSX runtime and Hono SSR externals", async (t) => {
  const root = await createFixtureRoot();
  t.after(() => rm(root, { recursive: true, force: true }));

  await build({
    root,
    configFile: false,
    logLevel: "silent",
    plugins: [...riebeckite({ appRoot: root, warmContent: false })],
    build: {
      outDir: "dist-ssr",
      minify: false,
      ssr: path.join(root, "server.tsx"),
      rollupOptions: {
        output: {
          entryFileNames: "server.mjs",
        },
      },
    },
  });

  const serverModule = (await import(
    pathToFileURL(path.join(root, "dist-ssr", "server.mjs")).href
  )) as { render: () => string };
  assert.equal(
    serverModule.render(),
    '<button type="button">Copy link</button>',
  );

  const externalsPlugin = riebeckiteVite().find(
    (candidate) => candidate.name === "riebeckite-ssr-externals",
  );
  assert.ok(externalsPlugin);
  const configHook = externalsPlugin.config as (
    config: UserConfig,
  ) => UserConfig;
  const resolved = configHook({ root });
  const ssrExternals = (
    resolved.environments as
      | { ssr?: { resolve?: { external?: string[] } } }
      | undefined
  )?.ssr?.resolve?.external;
  assert.ok(ssrExternals?.includes("hono/jsx/jsx-runtime"));
});

test("dev server uses the DOM JSX dev runtime on client and server JSX runtime on SSR", async (t) => {
  const root = await createFixtureRoot();
  t.after(() => rm(root, { recursive: true, force: true }));

  const server = await createServer({
    root,
    configFile: false,
    logLevel: "silent",
    server: { middlewareMode: true },
    plugins: [...riebeckite({ appRoot: root, warmContent: false })],
  });
  t.after(() => server.close());

  const transformed =
    await server.environments.client.transformRequest("/entry.tsx");
  assert.ok(transformed);
  assert.match(
    transformed.code,
    /hono\/jsx\/dom\/jsx-(?:dev-)?runtime|hono_jsx_dom_jsx-(?:dev-)?runtime/,
  );
  assert.doesNotMatch(
    transformed.code,
    /hono\/jsx\/jsx-(?:dev-)?runtime|hono_jsx_jsx-(?:dev-)?runtime/,
  );

  const resolvedDevRuntime =
    await server.environments.client.pluginContainer.resolveId(
      "hono/jsx/jsx-dev-runtime",
      path.join(root, "entry.tsx"),
    );
  assert.ok(resolvedDevRuntime);
  assert.match(
    resolvedDevRuntime.id,
    /hono\/dist\/jsx\/dom\/jsx-dev-runtime\.js|hono_jsx_dom_jsx-dev-runtime/,
  );

  const clientOptimizerPlugins =
    server.environments.client.config.optimizeDeps.rolldownOptions?.plugins;
  assert.ok(
    Array.isArray(clientOptimizerPlugins) &&
      clientOptimizerPlugins.some(
        (plugin) =>
          typeof plugin === "object" &&
          plugin !== null &&
          "name" in plugin &&
          plugin.name === "riebeckite-client-jsx-runtime-optimizer",
      ),
  );
  const ssrOptimizerPlugins =
    server.environments.ssr.config.optimizeDeps.rolldownOptions?.plugins;
  assert.equal(
    Array.isArray(ssrOptimizerPlugins) &&
      ssrOptimizerPlugins.some(
        (plugin) =>
          typeof plugin === "object" &&
          plugin !== null &&
          "name" in plugin &&
          plugin.name === "riebeckite-client-jsx-runtime-optimizer",
      ),
    false,
  );

  const serverModule = (await server.ssrLoadModule("/server.tsx")) as {
    render: () => string;
  };
  assert.equal(
    serverModule.render(),
    '<button type="button">Copy link</button>',
  );
});
