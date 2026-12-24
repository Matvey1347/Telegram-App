import { ChartColumn, ChartNoAxesCombined, CircleDollarSign, SlidersHorizontal, Sparkles } from "lucide-react";
import { type NavigationAccess, type NavigationGroup, type NavigationItem, routeIsActive, visibleNavigation } from "../navigation-model";

const ANALYTICS: NavigationItem = { label: "navigation.sub.analytics", href: "/analytics", icon: ChartColumn };
const AI_PAGES: NavigationGroup = {
  label: "navigation.ai",
  children: [
    { label: "navigation.sub.aiUsage", href: "/ai/usage", icon: ChartNoAxesCombined },
    { label: "navigation.sub.aiLimits", href: "/ai/limits", icon: CircleDollarSign },
    { label: "navigation.sub.aiAgents", href: "/ai/agents", icon: Sparkles },
    { label: "navigation.sub.aiSettings", href: "/ai/settings", icon: SlidersHorizontal },
  ],
};

/** The shared menu as v2 shows it: analytics stands next to the dashboard and AI is a group of its own. */
export function sectionsV2(access: NavigationAccess) {
  const { primary, groups } = visibleNavigation(access);
  return {
    primary: primary.flatMap((item) => (item.href === "/" ? [item, ANALYTICS] : [item])),
    groups: groups.flatMap((group) => {
      if (!group.children.some((item) => item.href === "/ai")) return [group];
      const rest = { ...group, children: group.children.filter((item) => item.href !== "/ai") };
      return rest.children.length ? [AI_PAGES, rest] : [AI_PAGES];
    }),
  };
}

export const sectionIsActive = (pathname: string, href: string) =>
  href === "/" ? pathname === "/" : routeIsActive(pathname, href);
