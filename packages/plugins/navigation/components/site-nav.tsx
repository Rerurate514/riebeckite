import { useSiteContext, useUiLabels } from "@riebeckite/ui";
import { raw } from "hono/html";
import { renderToString } from "hono/jsx/dom/server";
import { navigationLabels } from "../src/labels.js";
import {
  isStaticNavigation,
  resolveSiteNavigation,
} from "../src/navigation.js";
import type { NavigationItem } from "../src/types.js";

export type SiteNavProps = {
  readonly placement?: "primary" | "secondary";
  /** Navigation tree to render, in order. */
  readonly items?: readonly NavigationItem[];
  /** Current request path, used to mark the active item. */
  readonly path?: string;
  /**
   * Current content language. When set, a matching `/language` prefix is
   * stripped from `path` before the active item is resolved.
   */
  readonly language?: string;
  /** Accessible label for the `<nav>` landmark. Defaults to "Site navigation". */
  readonly label?: string;
  /** Rewrites each internal href before it is rendered. */
  readonly localizeHref?: (href: string) => string;
  /** Extra classes appended to the `<nav>` landmark. */
  readonly class?: string;
  readonly className?: string;
  readonly omitHome?: boolean;
};

export type MobileSiteNavProps = SiteNavProps & {
  readonly menuLabel?: string;
};

/**
 * Renders a resolved navigation tree as a `<nav>` landmark with nested lists.
 *
 * Owns the navigation rendering mechanics: recursive list markup, active-path
 * semantics with locale-aware normalization, external-link handling, and the
 * `aria-current` accessibility contract. The Site owns placement and decides
 * where each tree is rendered.
 */
export function SiteNav(props: SiteNavProps) {
  const site = useSiteContext();
  const labels = useUiLabels(navigationLabels);
  const language = props.language ?? site?.language;
  const navigation =
    site && !props.items
      ? resolveSiteNavigation(site.config, site.manifest, language)
      : null;
  const placement = props.placement ?? "primary";
  const items = (props.items ?? navigation?.[placement] ?? []).filter(
    (item) => !props.omitHome || item.href !== "/",
  );
  const path = props.path ?? site?.path ?? "/";
  if (items.length === 0 && props.items === undefined) return null;
  return (
    <nav
      class={joinClassNames("rb-nav", props.class, props.className)}
      aria-label={props.label ?? labels.siteNavigation}
    >
      <NavigationItems
        items={items}
        path={normalizePath(stripLanguagePrefix(path, language))}
        localizeHref={props.localizeHref}
      />
    </nav>
  );
}

export function MobileSiteNav(props: MobileSiteNavProps) {
  const labels = useUiLabels(navigationLabels);
  const { menuLabel, ...siteNavProps } = props;
  return (
    <details class="rb-nav__mobile">
      <summary class="rb-nav__toggle">{menuLabel ?? labels.menu}</summary>
      <SiteNav {...siteNavProps} />
    </details>
  );
}

type NavigationItemsProps = {
  readonly items: readonly NavigationItem[];
  readonly path: string;
  readonly localizeHref?: (href: string) => string;
  readonly nested?: boolean;
};

const inactiveLeaves = new WeakMap<NavigationItem, ReturnType<typeof raw>>();

function NavigationItems(props: NavigationItemsProps) {
  const reuse = !props.localizeHref && isStaticNavigation();
  return (
    <ul class={props.nested ? "rb-nav__list rb-nav__children" : "rb-nav__list"}>
      {props.items.map((item) => {
        const active = item.href ? isActive(item.href, props.path) : false;
        if (!reuse || active || item.children?.length) {
          return <NavigationItemView {...props} item={item} active={active} />;
        }
        let leaf = inactiveLeaves.get(item);
        if (!leaf) {
          leaf = raw(
            renderToString(
              <NavigationItemView
                item={item}
                path={props.path}
                active={false}
              />,
            ),
          );
          inactiveLeaves.set(item, leaf);
        }
        return leaf;
      })}
    </ul>
  );
}

type NavigationItemViewProps = {
  readonly item: NavigationItem;
  readonly path: string;
  readonly active: boolean;
  readonly localizeHref?: (href: string) => string;
};

function NavigationItemView(props: NavigationItemViewProps) {
  const { item, path, active, localizeHref } = props;
  const href = item.href ? (localizeHref?.(item.href) ?? item.href) : undefined;

  return (
    <li class="rb-nav__item">
      {href ? (
        <a
          href={href}
          class={active ? "rb-nav__link rb-nav__link--active" : "rb-nav__link"}
          aria-current={active ? "page" : undefined}
          target={item.external ? "_blank" : undefined}
          rel={item.external ? "noreferrer" : undefined}
        >
          {item.icon ? (
            <span
              class="rb-nav__icon"
              dangerouslySetInnerHTML={{ __html: item.icon.html }}
            />
          ) : null}
          {item.label}
        </a>
      ) : (
        <span class="rb-nav__label">
          {item.icon ? (
            <span
              class="rb-nav__icon"
              dangerouslySetInnerHTML={{ __html: item.icon.html }}
            />
          ) : null}
          {item.label}
        </span>
      )}
      {item.children && item.children.length > 0 ? (
        <NavigationItems
          items={item.children}
          path={path}
          localizeHref={localizeHref}
          nested
        />
      ) : null}
    </li>
  );
}

function isActive(href: string, current: string): boolean {
  if (!href.startsWith("/")) return false;
  const target = normalizePath(href);
  if (target === "/") return current === target;
  return current === target || current.startsWith(`${target}/`);
}

function normalizePath(path: string): string {
  return path.replace(/\/+$/, "") || "/";
}

function stripLanguagePrefix(path: string, language?: string): string {
  if (!language) return path;
  if (path === `/${language}`) return "/";
  const prefix = `/${language}/`;
  if (path.startsWith(prefix)) return path.slice(language.length + 1);
  return path;
}

function joinClassNames(...classNames: Array<string | undefined>): string {
  return classNames.filter(Boolean).join(" ");
}
