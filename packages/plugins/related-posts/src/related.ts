import type {
  ContentLink,
  ContentManifest,
  ContentManifestEntry,
  PluginDataHelper,
  PublicContentEntry,
  PublicContentView,
  ResolvedRiebeckiteConfig,
} from "@riebeckite/core";
import { selectLocalizedEntries } from "@riebeckite/core";
import type {
  RelatedPostsEntry,
  ResolvedRelatedPostsOptions,
} from "./types.js";

/**
 * Weights are deterministic constants: the same manifest always produces the
 * same ranking. A direct link is the strongest signal, a shared tag is next,
 * and a co-citation (both entries linking to the same note) is the weakest.
 */
/** Added once for each entry reachable through a direct link. */
export const DIRECT_LINK_WEIGHT = 3;
/** Added once per tag shared with the source entry. */
export const SHARED_TAG_WEIGHT = 2;
/** Added once per note that both entries link to. */
export const CO_CITATION_WEIGHT = 1;

type BuildRelatedPostsArgs = {
  manifest: ContentManifest;
  entry: ContentManifestEntry;
  options: ResolvedRelatedPostsOptions;
  config?: ResolvedRiebeckiteConfig;
};

/**
 * Ranks the discoverable entries related to `entry` using the manifest's
 * content graph. Pure build-time computation: it only reads manifest indexes
 * and the Core-resolved publishing view.
 */
export function buildRelatedPosts(
  args: BuildRelatedPostsArgs,
): RelatedPostsEntry[] {
  const { manifest, entry, options } = args;
  const scores = new Map<string, number>();
  const allowed = new Set(
    selectLocalizedEntries(manifest.discoverableEntries, {
      mode: options.localeMode,
      locale: entry.publicLocation.language,
      ...(manifest.localization?.fallbackLocale
        ? { fallbackLocale: manifest.localization.fallbackLocale }
        : {}),
    }).map((candidate) => candidate.slug),
  );

  const outgoingTargets = collectNoteTargets(
    manifest.outgoingLinks.get(entry.slug) ?? [],
    entry.slug,
  );

  if (options.useTags) {
    for (const tag of entry.tags) {
      for (const candidate of manifest.byTag.get(tag) ?? []) {
        if (candidate.slug === entry.slug) continue;
        addScore(scores, candidate.slug, SHARED_TAG_WEIGHT);
      }
    }
  }

  if (options.useBacklinks) {
    const incoming = manifest.incomingLinks.get(entry.slug) ?? [];
    for (const slug of new Set([...outgoingTargets, ...incoming])) {
      if (slug === entry.slug) continue;
      addScore(scores, slug, DIRECT_LINK_WEIGHT);
    }
  }

  // Co-citation: entries that link to a note the source entry also links to.
  for (const target of outgoingTargets) {
    for (const source of manifest.incomingLinks.get(target) ?? []) {
      if (source === entry.slug) continue;
      addScore(scores, source, CO_CITATION_WEIGHT);
    }
  }

  const candidates: RelatedPostsEntry[] = [];
  for (const [slug, score] of scores) {
    if (score < options.minScore) continue;
    const candidate = manifest.bySlug.get(slug);
    if (!candidate) continue;
    if (!allowed.has(candidate.slug)) continue;
    if (manifest.redirects.has(candidate.permalink)) continue;
    candidates.push({
      slug: candidate.slug,
      permalink: candidate.permalink,
      title: candidate.title,
      score,
    });
  }

  candidates.sort(compareRelatedEntries);
  return candidates.slice(0, options.limit);
}

export const getRelatedPosts: PluginDataHelper<
  {
    view: PublicContentView;
    entry: PublicContentEntry;
    options?: ResolvedRelatedPostsOptions;
  },
  readonly RelatedPostsEntry[]
> = ({ view, entry, options }) => {
  const resolved = options ?? {
    limit: 5,
    minScore: 1,
    useTags: true,
    useBacklinks: true,
    heading: true,
    headingText: "Related posts",
    className: "rr-related-posts",
    localeMode: "current",
  };
  const scores = new Map<string, number>();
  const localized = selectLocalizedEntries(view.discoverableEntries, {
    mode: resolved.localeMode,
    locale: entry.publicLocation.language,
    ...(view.localization?.fallbackLocale
      ? { fallbackLocale: view.localization.fallbackLocale }
      : {}),
  });
  const allowed =
    localized === view.discoverableEntries
      ? undefined
      : new Set(localized.map((candidate) => candidate.slug));
  const outgoing = new Set(
    entry.links.flatMap((link) =>
      link.kind === "note" && link.slug ? [link.slug] : [],
    ),
  );
  if (resolved.useTags) {
    for (const tag of entry.tags) {
      for (const candidate of view.getDiscoverableEntriesByTag(tag)) {
        if (candidate.slug !== entry.slug) {
          addScore(scores, candidate.slug, SHARED_TAG_WEIGHT);
        }
      }
    }
  }
  if (resolved.useBacklinks) {
    for (const candidate of [
      ...view.getDiscoverableOutgoing(entry.slug),
      ...view.getDiscoverableIncoming(entry.slug),
    ]) {
      if (candidate.slug !== entry.slug) {
        addScore(scores, candidate.slug, DIRECT_LINK_WEIGHT);
      }
    }
  }
  for (const target of outgoing) {
    for (const candidate of view.getDiscoverableIncoming(target)) {
      if (candidate.slug !== entry.slug) {
        addScore(scores, candidate.slug, CO_CITATION_WEIGHT);
      }
    }
  }
  const candidates: RelatedPostsEntry[] = [];
  const { limit } = resolved;
  const bounded = Number.isInteger(limit) && limit > 0 && limit < scores.size;
  for (const [slug, score] of scores) {
    if (!(score >= resolved.minScore) || (allowed && !allowed.has(slug)))
      continue;
    const last = bounded ? candidates[limit - 1] : undefined;
    if (last && score < last.score) continue;
    const candidate = view.findDiscoverableBySlug(slug);
    if (!candidate) continue;
    const item = {
      slug,
      permalink: candidate.permalink,
      title: candidate.title,
      score,
    };
    if (last && compareRelatedEntries(item, last) >= 0) continue;
    candidates.push(item);
    if (
      bounded &&
      (candidates.length === limit || candidates.length === limit * 2)
    ) {
      candidates.sort(compareRelatedEntries);
      candidates.length = limit;
    }
  }
  return candidates.sort(compareRelatedEntries).slice(0, limit);
};

/**
 * An entry may receive a related-posts section (and be offered as a related
 * candidate) only when it is discoverable and its canonical permalink is not
 * shadowed by a redirect. Hidden and redirect-only entries are skipped.
 */
export function isEligibleRelatedEntry(
  entry: ContentManifestEntry,
  manifest: ContentManifest,
  _config?: ResolvedRiebeckiteConfig,
): boolean {
  if (manifest.redirects.has(entry.permalink)) return false;
  return manifest.discoverableEntries.some(
    (candidate) => candidate.slug === entry.slug,
  );
}

function compareRelatedEntries(
  a: RelatedPostsEntry,
  b: RelatedPostsEntry,
): number {
  if (b.score !== a.score) return b.score - a.score;
  const byTitle = a.title.localeCompare(b.title);
  if (byTitle !== 0) return byTitle;
  return a.slug.localeCompare(b.slug);
}

function collectNoteTargets(
  links: readonly ContentLink[],
  sourceSlug: string,
): string[] {
  const targets = new Set<string>();
  for (const link of links) {
    if (link.kind !== "note" || link.slug === null) continue;
    if (link.slug === sourceSlug) continue;
    targets.add(link.slug);
  }
  return [...targets];
}

function addScore(
  scores: Map<string, number>,
  slug: string,
  weight: number,
): void {
  scores.set(slug, (scores.get(slug) ?? 0) + weight);
}
