import type { PublicContentView } from "@riebeckite/core";
import { type SiteContextValue, useSiteContext } from "@riebeckite/ui";
import { html } from "hono/html";
import type { RecentPost } from "../src/recent-posts.js";
import { getRecentPosts } from "../src/recent-posts.server.js";

type Props = {
  posts?: RecentPost[];
  title?: string;
  locale?: string;
  variant?: "default" | "compact";
};

const recentByView = new WeakMap<
  PublicContentView,
  Map<string | undefined, RecentPost[]>
>();
const dateFormats = new WeakMap<
  PublicContentView,
  Map<string, Intl.DateTimeFormat>
>();

function dateFormat(view: PublicContentView | undefined, locale: string) {
  const formats =
    view && (dateFormats.get(view) ?? new Map<string, Intl.DateTimeFormat>());
  const cached = formats?.get(locale);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  if (view && formats) dateFormats.set(view, formats.set(locale, formatter));
  return formatter;
}

function sitePosts({ manifest, view, language }: SiteContextValue) {
  let byLanguage = recentByView.get(view);
  if (!byLanguage) {
    byLanguage = new Map();
    recentByView.set(view, byLanguage);
  }
  const cached = byLanguage.get(language);
  if (cached) return cached;
  const posts = getRecentPosts({
    manifest,
    ...(language
      ? { locale: { mode: "current" as const, locale: language } }
      : {}),
  });
  byLanguage.set(language, posts);
  return posts;
}

export default async function RecentPosts(props: Props) {
  const site = useSiteContext();
  const posts = props.posts ?? (site ? sitePosts(site) : []);
  if (posts.length === 0) return html``;
  const variant = props.variant ?? "default";
  const formatter = dateFormat(
    site?.view,
    props.locale ?? site?.language ?? "en-US",
  );

  return (
    <section
      class={`rr-recent-posts rr-recent-posts--${variant}`}
      aria-labelledby="recent-posts-title"
    >
      <div class="rr-recent-posts__header">
        <h2 class="rr-recent-posts__title" id="recent-posts-title">
          {props.title ?? "Recent Posts"}
        </h2>
      </div>
      <ol class="rr-recent-posts__list">
        {posts.map((post) => {
          const isoDate = post.postedAt.toISOString();

          return (
            <li class="rr-recent-posts__item" key={post.slug}>
              <a class="rr-recent-posts__link" href={post.permalink}>
                <time
                  class="rr-recent-posts__date"
                  dateTime={isoDate}
                  title={isoDate}
                >
                  {formatter.format(post.postedAt)}
                </time>
                <span class="rr-recent-posts__post-title">{post.title}</span>
              </a>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
