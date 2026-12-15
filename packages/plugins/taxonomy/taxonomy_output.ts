import { createHash } from "node:crypto";
import type { OutputDependency } from "@riebeckite/core";
import type { TaxonomyKind, TaxonomyTerm } from "./src/types.js";

export function taxonomyOutputDependencies(term: {
  readonly kind: TaxonomyKind;
  readonly value: string;
}) {
  return [
    term.kind === "tag"
      ? { type: "tag" as const, tag: term.value }
      : { type: "folder" as const, folder: term.value },
  ];
}

export function taxonomyPageOutputDependencies(
  term: TaxonomyTerm,
  related: boolean,
): readonly OutputDependency[] {
  const relatedDependencies: readonly OutputDependency[] =
    related && term.kind === "tag"
      ? [
          {
            type: "derived-query",
            id: "taxonomy-related-tags",
            fingerprint: createHash("sha256")
              .update(JSON.stringify(term.related))
              .digest("hex"),
          },
        ]
      : [];
  return [
    ...pageProjectionDependencies,
    ...taxonomyOutputDependencies(term),
    ...relatedDependencies,
  ];
}

export const pageProjectionDependencies: readonly OutputDependency[] = [
  { type: "projection" as const, projection: "navigation" },
  { type: "projection" as const, projection: "recent-posts" },
];
