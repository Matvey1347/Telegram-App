import { type NavigationAccess, type NavigationItem, routeIsActive, visibleNavigation } from "../navigation-model";

const inSettings = (item: NavigationItem) => item.href === "/scheduled-tasks" || item.href === "/trash";

/** Split the allowed links between the sidebar and workspace settings. */
export function sectionsV2(access: NavigationAccess) {
  const { primary, groups } = visibleNavigation(access);
  return {
    primary,
    settings: groups.flatMap((group) => group.children.filter(inSettings)),
    groups: groups
      .map((group) => ({ ...group, children: group.children.filter((item) => !inSettings(item)) }))
      .filter((group) => group.children.length > 0),
  };
}

export const sectionIsActive = (pathname: string, href: string) =>
  href === "/" ? pathname === "/" : routeIsActive(pathname, href);
