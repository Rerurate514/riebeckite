import fs from "node:fs/promises";
import path from "node:path";
import {
  type ContentSource,
  type ContentSourceContent,
  type ContentSourceEntry,
  isExcluded,
  normalizeContentPath,
} from "@riebeckite/core";

export const INTERNAL_CONTENT_IGNORE_PATTERNS = [
  ".riebeckite",
  ".riebeckite/**",
  ".git",
  ".git/**",
  ".github",
  ".github/**",
  ".obsidian",
  ".obsidian/**",
  "node_modules",
  "node_modules/**",
  "**/.DS_Store",
  "**/Thumbs.db",
  "**/desktop.ini",
] as const;

export type ContentSourceExclusion = {
  readonly path: string;
  readonly pattern: string;
};

export type ContentSourceScan = {
  readonly entries: readonly ContentSourceEntry[];
  readonly exclusions: readonly ContentSourceExclusion[];
};

type ContentFile = { filePath: string; logicalPath: string };
const METADATA_BATCH_SIZE = 32;

export class FileSystemContentSource implements ContentSource {
  constructor(
    private contentDirectory: string,
    private exclude: readonly string[] = [],
  ) {}

  async scan(): Promise<readonly ContentSourceEntry[]> {
    return (await this.scanWithExclusions()).entries;
  }

  async scanWithExclusions(): Promise<ContentSourceScan> {
    const exclusions: ContentSourceExclusion[] = [];
    try {
      const templaterTemplateFolder =
        await this.resolveTemplaterTemplateFolder();
      const files = await this.scanDirectory(
        this.contentDirectory,
        "",
        exclusions,
        templaterTemplateFolder,
      );
      const entries: ContentSourceEntry[] = [];
      for (let i = 0; i < files.length; i += METADATA_BATCH_SIZE) {
        const batch = files.slice(i, i + METADATA_BATCH_SIZE);
        const results = await Promise.all(batch.map(readFileMetadata));
        for (const entry of results) {
          if (entry) entries.push(entry);
        }
      }
      return { entries, exclusions };
    } catch (error) {
      if (isMissingDirectoryError(error, this.contentDirectory)) {
        throw missingContentDirectoryError(this.contentDirectory);
      }
      throw error;
    }
  }

  async read(entry: ContentSourceEntry): Promise<ContentSourceContent> {
    const filePath = this.resolveFilePath(entry.path);
    const stats = await fs.lstat(filePath);
    if (!stats.isFile() || stats.isSymbolicLink()) {
      throw new Error(`Content entry is not a regular file: ${entry.path}`);
    }
    return await fs.readFile(filePath);
  }

  private async scanDirectory(
    directory: string,
    parentPath: string,
    exclusions: ContentSourceExclusion[],
    templaterTemplateFolder: string | undefined,
  ): Promise<ContentFile[]> {
    const directoryEntries = (
      await fs.readdir(directory, {
        withFileTypes: true,
      })
    ).toSorted((left, right) => left.name.localeCompare(right.name, "en"));
    const entries: ContentFile[] = [];

    for (const directoryEntry of directoryEntries) {
      if (directoryEntry.isSymbolicLink()) continue;

      const logicalPath = normalizeContentPath(
        parentPath
          ? `${parentPath}/${directoryEntry.name}`
          : directoryEntry.name,
      );
      const filePath = path.join(directory, directoryEntry.name);

      if (isExcluded(INTERNAL_CONTENT_IGNORE_PATTERNS, logicalPath)) continue;

      const pattern = matchContentExcludePattern(logicalPath, this.exclude);
      if (pattern !== undefined) {
        exclusions.push({ path: logicalPath, pattern });
        continue;
      }

      if (
        templaterTemplateFolder &&
        isTemplaterTemplatePath(logicalPath, templaterTemplateFolder)
      ) {
        exclusions.push({
          path: logicalPath,
          pattern: `Obsidian Templater templates_folder: ${templaterTemplateFolder}`,
        });
        continue;
      }

      if (directoryEntry.isDirectory()) {
        entries.push(
          ...(await this.scanDirectory(
            filePath,
            logicalPath,
            exclusions,
            templaterTemplateFolder,
          )),
        );
        continue;
      }
      if (directoryEntry.isFile()) {
        entries.push({ filePath, logicalPath });
      }
    }

    return entries;
  }

  private resolveFilePath(logicalPath: string): string {
    const normalizedPath = normalizeLogicalPath(logicalPath);
    const filePath = path.resolve(this.contentDirectory, normalizedPath);
    const relativePath = path.relative(this.contentDirectory, filePath);
    if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
      throw new Error(`Invalid content path: ${logicalPath}`);
    }
    return filePath;
  }

  private async resolveTemplaterTemplateFolder(): Promise<string | undefined> {
    const settingsPath = path.join(
      this.contentDirectory,
      ".obsidian",
      "plugins",
      "templater-obsidian",
      "data.json",
    );
    let raw: string;
    try {
      raw = await fs.readFile(settingsPath, "utf8");
    } catch (error) {
      if (isFileNotFoundError(error)) return undefined;
      throw error;
    }

    try {
      const settings = JSON.parse(raw) as { templates_folder?: unknown };
      return normalizeTemplaterTemplateFolder(settings.templates_folder);
    } catch {
      return undefined;
    }
  }
}

async function readFileMetadata({
  filePath,
  logicalPath,
}: ContentFile): Promise<ContentSourceEntry | undefined> {
  const stats = await fs.lstat(filePath).catch((error: unknown) => {
    if (isFileNotFoundError(error)) return undefined;
    throw new Error(`Could not read content file metadata: ${logicalPath}`, {
      cause: error,
    });
  });
  if (!stats?.isFile()) return undefined;
  return {
    path: logicalPath,
    metadata: {
      createdAt: validTimestamp(stats.birthtimeMs, logicalPath, "ctime"),
      modifiedAt: validTimestamp(stats.mtimeMs, logicalPath, "mtime"),
      size: validSize(stats.size, logicalPath),
    },
  };
}

export function isIgnoredContentPath(
  logicalPath: string,
  exclude: readonly string[] = [],
): boolean {
  if (isExcluded(INTERNAL_CONTENT_IGNORE_PATTERNS, logicalPath)) return true;
  return matchContentExcludePattern(logicalPath, exclude) !== undefined;
}

export function matchContentExcludePattern(
  logicalPath: string,
  exclude: readonly string[] = [],
): string | undefined {
  const direct = exclude.find((pattern) => isExcluded([pattern], logicalPath));
  if (direct !== undefined) return direct;
  const withoutExtension = logicalPath.replace(/\.[^./]+$/, "");
  if (withoutExtension === logicalPath) return undefined;
  return exclude.find((pattern) => isExcluded([pattern], withoutExtension));
}

function isTemplaterTemplatePath(
  logicalPath: string,
  templateFolder: string,
): boolean {
  return (
    logicalPath === templateFolder ||
    logicalPath.startsWith(`${templateFolder}/`)
  );
}

function normalizeTemplaterTemplateFolder(value: unknown): string | undefined {
  if (typeof value !== "string" || value.trim().length === 0) return undefined;
  const normalized = normalizeContentPath(value.trim()).replace(/\/+$/, "");
  if (
    normalized.length === 0 ||
    normalized.startsWith("/") ||
    path.isAbsolute(normalized) ||
    path.win32.isAbsolute(normalized) ||
    normalized.split("/").some((segment) => segment === "..")
  ) {
    return undefined;
  }
  return normalized;
}

function normalizeLogicalPath(logicalPath: string): string {
  const normalizedPath = normalizeContentPath(logicalPath);
  if (
    normalizedPath.length === 0 ||
    normalizedPath.startsWith("/") ||
    path.isAbsolute(normalizedPath) ||
    path.win32.isAbsolute(normalizedPath) ||
    normalizedPath.split("/").some((segment) => segment === "..")
  ) {
    throw new Error(`Invalid content path: ${logicalPath}`);
  }
  return normalizedPath;
}

function isMissingDirectoryError(
  error: unknown,
  directory: string,
): error is NodeJS.ErrnoException {
  return (
    error instanceof Error &&
    "code" in error &&
    error.code === "ENOENT" &&
    "path" in error &&
    error.path === directory
  );
}

function isFileNotFoundError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function validTimestamp(
  value: number,
  logicalPath: string,
  name: string,
): number {
  if (Number.isFinite(value)) return value;
  throw new Error(`Invalid ${name} metadata for content file: ${logicalPath}`);
}

function validSize(value: number, logicalPath: string): number {
  if (Number.isSafeInteger(value) && value >= 0) return value;
  throw new Error(`Invalid size metadata for content file: ${logicalPath}`);
}

function missingContentDirectoryError(directory: string): Error {
  const relative = path.relative(process.cwd(), directory);
  const display = relative && !relative.startsWith("..") ? relative : directory;
  const error = new Error(
    `Could not find the content directory:\n\n  ${display}`,
  ) as Error & { hint?: string };
  error.hint = "Check `content.directory` in your Riebeckite configuration.";
  return error;
}
