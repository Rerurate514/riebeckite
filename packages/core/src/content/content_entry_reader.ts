import type { Observability } from "../observability.js";
import { ContentEntryNotFoundError } from "../utils/error.js";
import type { ContentSource, ContentSourceEntry } from "./content_source.js";

const textDecoder = new TextDecoder();

export class ContentEntryReader {
  private entries: readonly ContentSourceEntry[] | null = null;
  private entriesPromise: Promise<readonly ContentSourceEntry[]> | null = null;
  private entriesByPath: Map<string, ContentSourceEntry> | null = null;
  private texts = new Map<string, Promise<string>>();

  constructor(
    private readonly source: ContentSource,
    private readonly observability: Observability,
    private readonly isContentPath: (path: string) => boolean = (path) =>
      path.toLowerCase().endsWith(".md"),
  ) {}

  async getEntries(): Promise<readonly ContentSourceEntry[]> {
    if (this.entries) return this.entries;
    if (this.entriesPromise) return await this.entriesPromise;

    this.entriesPromise = this.observability.tracer.span(
      "content.scan",
      {},
      () => this.source.scan(),
    );
    try {
      this.entries = await this.entriesPromise;
      this.entriesByPath = new Map(
        this.entries.map((entry) => [entry.path, entry]),
      );
      return this.entries;
    } finally {
      this.entriesPromise = null;
    }
  }

  async readText(logicalPath: string): Promise<string> {
    await this.getEntries();
    const entry = this.entriesByPath?.get(logicalPath);
    if (!entry) throw new ContentEntryNotFoundError(logicalPath);

    return await this.read(entry);
  }

  read(entry: ContentSourceEntry): Promise<string> {
    const cached = this.texts.get(entry.path);
    if (cached) return cached;

    const content = this.observability.tracer.span(
      "content.read",
      { extension: this.isContentPath(entry.path) ? "content" : "asset" },
      async () => {
        const value = await this.source.read(entry);
        const text =
          typeof value === "string" ? value : textDecoder.decode(value);
        this.observability.tracer.event("content.read.bytes", {
          bytes: Buffer.byteLength(text, "utf8"),
          extension: this.isContentPath(entry.path) ? "content" : "asset",
        });
        return text;
      },
    );
    const retain = this.isContentPath(entry.path);
    const tracked = retain
      ? content
      : content.finally(() => this.texts.delete(entry.path));
    this.texts.set(entry.path, tracked);
    return tracked;
  }

  clearReadCache(): void {
    this.texts.clear();
  }
}
