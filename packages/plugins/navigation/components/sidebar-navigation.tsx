import { useSiteContext, useUiLabels } from "@riebeckite/ui";
import { raw } from "hono/html";
import { renderToString } from "hono/jsx/dom/server";
import { navigationLabels } from "../src/labels.js";
import { isStaticNavigation } from "../src/navigation.js";
import { navigationTargets, normalizePath } from "../src/navigation_targets.js";
import type { NavigationItem } from "../src/types.js";

export type SidebarNavigationProps = {
  readonly items: readonly NavigationItem[];
  readonly path?: string;
  readonly language?: string;
  readonly label?: string;
  readonly searchable?: boolean;
  readonly collapsible?: boolean;
  readonly nativeDetails?: boolean;
  readonly autoExpandActive?: boolean;
  readonly stateKey?: string;
  readonly class?: string;
  readonly className?: string;
};

export function SidebarNavigation(props: SidebarNavigationProps) {
  const site = useSiteContext();
  const labels = useUiLabels(navigationLabels);
  const path = props.path ?? site?.path ?? "/";
  const language = props.language ?? site?.language;
  const searchable = props.searchable ?? false;
  const collapsible = props.collapsible ?? true;
  const nativeDetails = props.nativeDetails ?? false;
  const autoExpandActive = props.autoExpandActive ?? true;

  return (
    <nav
      class={join("rb-sidebar-navigation", props.class, props.className)}
      aria-label={props.label ?? labels.sidebarNavigation}
      data-sidebar-navigation
      data-sidebar-auto-expand={autoExpandActive ? "true" : "false"}
      data-sidebar-state-key={props.stateKey}
      data-sidebar-collapse-label={labels.collapse}
      data-sidebar-expand-label={labels.expand}
    >
      {searchable ? (
        <label class="rb-sidebar-navigation__search">
          <span class="rb-sidebar-navigation__sr-only">
            {labels.filterNavigation}
          </span>
          <input
            type="search"
            autocomplete="off"
            placeholder={labels.filter}
            data-sidebar-filter
          />
        </label>
      ) : null}
      <SidebarItems
        items={props.items}
        path={normalizePath(path, language)}
        labels={labels}
        language={language}
        collapsible={collapsible}
        nativeDetails={nativeDetails}
        autoExpandActive={autoExpandActive}
        keyPath="root"
      />
    </nav>
  );
}

type SidebarItemsProps = {
  readonly labels: { collapse: string; expand: string };
  readonly items: readonly NavigationItem[];
  readonly path: string;
  readonly language?: string;
  readonly collapsible: boolean;
  readonly nativeDetails: boolean;
  readonly autoExpandActive: boolean;
  readonly keyPath: string;
};

const inactiveItems = new WeakMap<
  NavigationItem,
  { keyPath: string; variant: string; html: ReturnType<typeof raw> }
>();

function SidebarItems(props: SidebarItemsProps) {
  const reuse = isStaticNavigation();
  const variant = reuse
    ? JSON.stringify([
        props.collapsible,
        props.nativeDetails,
        props.labels.collapse,
        props.labels.expand,
      ])
    : "";
  return (
    <ul class="rb-sidebar-navigation__list">
      {props.items.map((item, index) => {
        const keyPath = `${props.keyPath}/${item.href ?? `group-${index}`}`;
        const active = item.href
          ? isActive(item.href, props.path, props.language)
          : false;
        if (
          !reuse ||
          active ||
          (item.children &&
            navigationTargets(item.children, props.language).has(props.path))
        ) {
          return (
            <SidebarItem
              {...props}
              item={item}
              active={active}
              keyPath={keyPath}
              key={`${item.href ?? item.label}-${index}`}
            />
          );
        }
        const cached = inactiveItems.get(item);
        if (cached?.keyPath === keyPath && cached.variant === variant)
          return cached.html;
        const html = raw(
          renderToString(
            <SidebarItem
              {...props}
              item={item}
              active={false}
              keyPath={keyPath}
            />,
          ),
        );
        inactiveItems.set(item, { keyPath, variant, html });
        return html;
      })}
    </ul>
  );
}

function SidebarItem(
  props: Omit<SidebarItemsProps, "items"> & {
    readonly item: NavigationItem;
    readonly active: boolean;
  },
) {
  const children = props.item.children ?? [];
  const { labels, active } = props;
  const activeBranch =
    active ||
    children.some((item) => containsActive(item, props.path, props.language));
  const expanded =
    props.autoExpandActive && activeBranch ? true : !props.item.collapsed;
  const hasChildren = children.length > 0;
  const label = props.item.href ? (
    <a
      class={
        active
          ? "rb-sidebar-navigation__link rb-sidebar-navigation__link--active"
          : "rb-sidebar-navigation__link"
      }
      href={props.item.href}
      aria-current={active ? "page" : undefined}
      target={props.item.external ? "_blank" : undefined}
      rel={props.item.external ? "noreferrer" : undefined}
    >
      <Icon icon={props.item.icon} />
      {props.item.label}
    </a>
  ) : (
    <span class="rb-sidebar-navigation__section">
      <Icon icon={props.item.icon} />
      {props.item.label}
    </span>
  );

  return (
    <li
      class="rb-sidebar-navigation__item"
      data-sidebar-item
      data-sidebar-label={props.item.label.toLocaleLowerCase()}
      data-sidebar-key={props.keyPath}
      data-sidebar-expanded={hasChildren ? String(expanded) : undefined}
    >
      {hasChildren && props.collapsible && props.nativeDetails ? (
        <details class="rb-sidebar-navigation__details" open={expanded}>
          <summary class="rb-sidebar-navigation__row">{label}</summary>
          <SidebarItems {...props} items={children} />
        </details>
      ) : (
        <>
          <div class="rb-sidebar-navigation__row">
            {label}
            {hasChildren && props.collapsible ? (
              <button
                class="rb-sidebar-navigation__toggle"
                type="button"
                aria-label={`${expanded ? labels.collapse : labels.expand} ${props.item.label}`}
                aria-expanded={String(expanded)}
                data-sidebar-toggle
              >
                <span aria-hidden="true">›</span>
              </button>
            ) : null}
          </div>
          {hasChildren ? <SidebarItems {...props} items={children} /> : null}
        </>
      )}
    </li>
  );
}

function Icon({ icon }: { readonly icon: NavigationItem["icon"] }) {
  return icon ? (
    <span
      class="rb-sidebar-navigation__icon"
      dangerouslySetInnerHTML={{ __html: icon.html }}
    />
  ) : null;
}

function containsActive(
  item: NavigationItem,
  path: string,
  language?: string,
): boolean {
  return (
    Boolean(item.href && isActive(item.href, path, language)) ||
    (item.children?.some((child) => containsActive(child, path, language)) ??
      false)
  );
}

function isActive(href: string, current: string, language?: string): boolean {
  if (!href.startsWith("/")) return false;
  const target = normalizePath(href, language);
  return current === target;
}

function join(...values: Array<string | undefined>): string {
  return values.filter(Boolean).join(" ");
}
