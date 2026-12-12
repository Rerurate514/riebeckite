// Copyright 2026 Riebeckite. All rights reserved.
// https://riebeckite.io

import type { ConfigValidationIssue } from "./types/config_validation.js";
import type { RiebeckitePlugin } from "./types/plugin.js";
import type { RiebeckiteConfig } from "./types/riebeckite_config.js";

export class ConfigValidationError extends Error {
  readonly issues: readonly ConfigValidationIssue[];

  constructor(issues: readonly ConfigValidationIssue[]) {
    super(formatValidationIssues(issues));
    this.name = "ConfigValidationError";
    this.issues = issues;
  }
}

export function validateConfig(config: RiebeckiteConfig): void {
  const issues = validateConfigIssues(config);
  if (issues.length > 0) throw new ConfigValidationError(issues);
}

export function validateConfigIssues(
  config: RiebeckiteConfig,
): ConfigValidationIssue[] {
  const issues: ConfigValidationIssue[] = [];
  const value: unknown = config;
  if (!isRecord(value)) {
    return [{ path: "config", message: "Expected an object." }];
  }

  validateSite(value.site, issues);
  validateContent(value.content, issues);
  validateCache(value.cache, issues);
  validateProvenance(value.provenance, issues);
  validatePublication(value.publication, issues);
  validateIntegrations(value.integrations, issues);
  validateSpa(value.spa, issues);
  validateUi(value.ui, issues);
  validateTheme(value.theme, issues);
  validatePlugins(value.plugins, issues);
  return issues;
}

export function validateSite(
  value: unknown,
  issues: ConfigValidationIssue[],
): void {
  if (!isRecord(value)) {
    issues.push({ path: "site", message: "Expected an object." });
    return;
  }

  validateRequiredString(value.title, "site.title", issues);
  validateOptionalString(value.description, "site.description", issues);
  validateOptionalString(value.author, "site.author", issues);
  validateOptionalString(value.locale, "site.locale", issues);
  validateOptionalString(value.twitterSite, "site.twitterSite", issues);
  validateOptionalString(value.defaultOgImage, "site.defaultOgImage", issues);
  validateAbsoluteUrl(value.baseUrl, "site.baseUrl", issues);
  validateFeed(value.feed, issues);
}

export function validateFeed(
  value: unknown,
  issues: ConfigValidationIssue[],
): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    issues.push({ path: "site.feed", message: "Expected an object." });
    return;
  }

  validateOptionalString(value.title, "site.feed.title", issues);
  validateOptionalString(value.description, "site.feed.description", issues);
  validateOptionalString(value.language, "site.feed.language", issues);
}

export function validateContent(
  value: unknown,
  issues: ConfigValidationIssue[],
): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    issues.push({ path: "content", message: "Expected an object." });
    return;
  }

  validateOptionalString(value.directory, "content.directory", issues);
  validateContentSource(value.source, issues);
  validateStringArray(value.exclude, "content.exclude", issues);
  validatePublishStrategy(value.filters, issues);
}

export function validateContentSource(
  value: unknown,
  issues: ConfigValidationIssue[],
): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    issues.push({
      path: "content.source",
      message: "Expected a ContentSource.",
    });
    return;
  }
  if (typeof value.scan !== "function") {
    issues.push({
      path: "content.source.scan",
      message: "Expected a function.",
    });
  }
  if (typeof value.read !== "function") {
    issues.push({
      path: "content.source.read",
      message: "Expected a function.",
    });
  }
}

export function validatePublishStrategy(
  value: unknown,
  issues: ConfigValidationIssue[],
): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    issues.push({ path: "content.filters", message: "Expected an object." });
    return;
  }
  if (
    value.publishStrategy !== undefined &&
    value.publishStrategy !== "explicit" &&
    value.publishStrategy !== "selective"
  ) {
    issues.push({
      path: "content.filters.publishStrategy",
      message: 'Expected "explicit" or "selective".',
    });
  }
}

export function validateCache(
  value: unknown,
  issues: ConfigValidationIssue[],
): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    issues.push({ path: "cache", message: "Expected an object." });
    return;
  }

  validateOptionalBoolean(value.enabled, "cache.enabled", issues);
  validateOptionalString(value.directory, "cache.directory", issues);
  validateRemoteCache(value.remote, issues);
}

export function validateRemoteCache(
  value: unknown,
  issues: ConfigValidationIssue[],
): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    issues.push({ path: "cache.remote", message: "Expected an object." });
    return;
  }
  validateRequiredString(value.url, "cache.remote.url", issues);
  validateOptionalString(value.token, "cache.remote.token", issues);
  validateOptionalBoolean(value.readOnly, "cache.remote.readOnly", issues);
  if (
    value.timeoutMs !== undefined &&
    (typeof value.timeoutMs !== "number" ||
      !Number.isFinite(value.timeoutMs) ||
      value.timeoutMs <= 0)
  ) {
    issues.push({
      path: "cache.remote.timeoutMs",
      message: "Expected a positive number.",
    });
  }
}

export function validateProvenance(
  value: unknown,
  issues: ConfigValidationIssue[],
): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    issues.push({ path: "provenance", message: "Expected an object." });
    return;
  }
  validateOptionalBoolean(value.enabled, "provenance.enabled", issues);
}

export function validatePublication(
  value: unknown,
  issues: ConfigValidationIssue[],
): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    issues.push({ path: "publication", message: "Expected an object." });
    return;
  }
  if (
    value.requireApproval !== undefined &&
    typeof value.requireApproval !== "boolean"
  ) {
    issues.push({
      path: "publication.requireApproval",
      message: "Expected a boolean.",
    });
  }
  validateOptionalString(
    value.approvalFile,
    "publication.approvalFile",
    issues,
  );
  if (
    typeof value.approvalFile === "string" &&
    value.approvalFile.trim().length === 0
  ) {
    issues.push({
      path: "publication.approvalFile",
      message: "Expected a non-empty path.",
    });
  }
  validatePublicationSchedule(value.schedule, issues);
}

export function validateIntegrations(
  value: unknown,
  issues: ConfigValidationIssue[],
): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    issues.push({ path: "integrations", message: "Expected an object." });
  }
}

export function validatePublicationSchedule(
  value: unknown,
  issues: ConfigValidationIssue[],
): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    issues.push({
      path: "publication.schedule",
      message: "Expected an object.",
    });
    return;
  }
  validateOptionalBoolean(
    value.enabled,
    "publication.schedule.enabled",
    issues,
  );
  if (value.intervalMinutes === undefined) return;
  if (
    typeof value.intervalMinutes !== "number" ||
    !Number.isInteger(value.intervalMinutes) ||
    value.intervalMinutes < 5 ||
    value.intervalMinutes > 59
  ) {
    issues.push({
      path: "publication.schedule.intervalMinutes",
      message: "Expected an integer between 5 and 59.",
    });
  }
}

export function validateSpa(
  value: unknown,
  issues: ConfigValidationIssue[],
): void {
  if (value === undefined || typeof value === "boolean" || isRecord(value)) {
    return;
  }
  issues.push({ path: "spa", message: "Expected a boolean or an object." });
}

export function validateUi(
  value: unknown,
  issues: ConfigValidationIssue[],
): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    issues.push({ path: "ui", message: "Expected an object." });
    return;
  }
  validateOptionalString(value.locale, "ui.locale", issues);
  const labels = value.labels;
  if (labels === undefined) return;
  if (!isRecord(labels)) {
    issues.push({ path: "ui.labels", message: "Expected an object." });
    return;
  }
  for (const [namespace, locales] of Object.entries(labels)) {
    if (!isRecord(locales)) {
      issues.push({
        path: `ui.labels.${namespace}`,
        message: "Expected an object.",
      });
      continue;
    }
    for (const [locale, dictionary] of Object.entries(locales)) {
      if (!isRecord(dictionary)) {
        issues.push({
          path: `ui.labels.${namespace}.${locale}`,
          message: "Expected an object.",
        });
        continue;
      }
      for (const [key, label] of Object.entries(dictionary)) {
        if (typeof label !== "string") {
          issues.push({
            path: `ui.labels.${namespace}.${locale}.${key}`,
            message: "Expected a string.",
          });
        }
      }
    }
  }
}

export function validateTheme(
  value: unknown,
  issues: ConfigValidationIssue[],
): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    issues.push({ path: "theme", message: "Expected an object." });
  } else if (!("definition" in value && "options" in value)) {
    issues.push({ path: "theme", message: "Expected a theme instance." });
  }
}

export function validatePlugins(
  value: unknown,
  issues: ConfigValidationIssue[],
): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    issues.push({ path: "plugins", message: "Expected an array." });
    return;
  }

  const names = new Map<string, number>();
  for (const [index, input] of value.entries()) {
    if (input === false || input === null || input === undefined) continue;
    if (!isRecord(input)) {
      issues.push({ path: `plugins[${index}]`, message: "Expected a plugin." });
      continue;
    }

    const plugin = input as RiebeckitePlugin;
    const path = `plugins[${index}]`;
    if (!isNonEmptyString(plugin.name)) {
      issues.push({
        path: `${path}.name`,
        message: "Expected a non-empty string.",
      });
    } else if (plugin.enabled !== false) {
      const duplicateIndex = names.get(plugin.name);
      if (duplicateIndex !== undefined) {
        issues.push({
          path: `${path}.name`,
          message: `Duplicate plugin name "${plugin.name}" (also plugins[${duplicateIndex}]).`,
        });
      } else {
        names.set(plugin.name, index);
      }
    }

    validateOptionalBoolean(plugin.enabled, `${path}.enabled`, issues);
    validateCapabilityMetadata(plugin, path, issues);
    if (plugin.enabled !== false) validatePluginOptions(plugin, path, issues);
  }
}

export function validateCapabilityMetadata(
  plugin: RiebeckitePlugin,
  path: string,
  issues: ConfigValidationIssue[],
): void {
  validateStringArray(plugin.provides, `${path}.provides`, issues, true);
  validateStringArray(plugin.requires, `${path}.requires`, issues, true);
  validateStringArray(plugin.optional, `${path}.optional`, issues, true);
}

export function validatePluginOptions(
  plugin: RiebeckitePlugin,
  path: string,
  issues: ConfigValidationIssue[],
): void {
  if (!plugin.validateOptions) return;

  try {
    const optionIssues = plugin.validateOptions(plugin.options) ?? [];
    for (const issue of optionIssues) {
      issues.push({
        path: issue.path ? `${path}.options.${issue.path}` : `${path}.options`,
        message: issue.message,
      });
    }
  } catch (error) {
    issues.push({
      path: `${path}.options`,
      message: `Validator failed: ${toErrorMessage(error)}`,
    });
  }
}

export function validateRequiredString(
  value: unknown,
  path: string,
  issues: ConfigValidationIssue[],
): void {
  if (!isNonEmptyString(value)) {
    issues.push({ path, message: "Expected a non-empty string." });
  }
}

export function validateOptionalString(
  value: unknown,
  path: string,
  issues: ConfigValidationIssue[],
): void {
  if (value !== undefined && typeof value !== "string") {
    issues.push({ path, message: "Expected a string." });
  }
}

export function validateOptionalBoolean(
  value: unknown,
  path: string,
  issues: ConfigValidationIssue[],
): void {
  if (value !== undefined && typeof value !== "boolean") {
    issues.push({ path, message: "Expected a boolean." });
  }
}

export function validateAbsoluteUrl(
  value: unknown,
  path: string,
  issues: ConfigValidationIssue[],
): void {
  if (value === undefined || value === "") return;
  if (typeof value !== "string") {
    issues.push({ path, message: "Expected an absolute URL." });
    return;
  }

  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:")
      throw new Error();
  } catch {
    issues.push({ path, message: "Expected an absolute HTTP(S) URL." });
  }
}

export function validateStringArray(
  value: unknown,
  path: string,
  issues: ConfigValidationIssue[],
  nonEmpty = false,
): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    issues.push({ path, message: "Expected an array." });
    return;
  }
  for (const [index, item] of value.entries()) {
    if (typeof item !== "string" || (nonEmpty && !item.trim())) {
      issues.push({
        path: `${path}[${index}]`,
        message: nonEmpty
          ? "Expected a non-empty string."
          : "Expected a string.",
      });
    }
  }
}

export function formatValidationIssues(
  issues: readonly ConfigValidationIssue[],
): string {
  return [
    "Invalid Riebeckite configuration:",
    ...issues.map((issue) => `\n${issue.path}\n  ${issue.message}`),
  ].join("\n");
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
