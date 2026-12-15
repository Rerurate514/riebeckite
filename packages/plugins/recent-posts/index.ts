import { hash } from "node:crypto";
import {
  type ContentManifest,
  definePlugin,
  type OutputDependency,
} from "@riebeckite/core";
import {
  DEFAULT_RECENT_POSTS_LIMIT,
  getRecentPosts,
} from "./src/recent-posts.server.js";

export { default as RecentPosts } from "./components/recent-posts.js";
export type { RecentPost } from "./src/recent-posts.js";
export { getRecentPosts };

export function recentPosts(options: { dependencyLimit?: number } = {}) {
  const limit = options.dependencyLimit;
  const all: OutputDependency[] = [
    { type: "projection", projection: "recent-posts" },
  ];
  const queries = new WeakMap<ContentManifest, OutputDependency[]>();
  return definePlugin({
    name: "recent-posts",
    ...(limit === undefined ||
    !Number.isSafeInteger(limit) ||
    limit < DEFAULT_RECENT_POSTS_LIMIT
      ? { contentOutputDependencies: all }
      : {
          options,
          resolveContentOutputDependencies: ({ entry, manifest }) => {
            if (manifest.localization || entry.publicLocation.language)
              return all;
            let query = queries.get(manifest);
            if (!query) {
              const posts = getRecentPosts({ manifest, limit });
              query = [
                {
                  type: "derived-query",
                  id: "recent-posts",
                  fingerprint: hash("sha256", JSON.stringify(posts)),
                },
              ];
              queries.set(manifest, query);
            }
            return query;
          },
        }),
    assets: [
      {
        pluginName: "recent-posts",
        kind: "style",
        moduleSpecifier: "@riebeckite/plugin-recent-posts/style.css",
      },
    ],
  });
}
