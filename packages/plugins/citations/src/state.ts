import type { Diagnostic } from "@riebeckite/core";

type CitationState = {
  readonly diagnostics: Diagnostic[];
};

export function createCitationState(): CitationState {
  return { diagnostics: [] };
}
