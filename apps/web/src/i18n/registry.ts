import type { I18nNamespace } from "@/i18n/catalog";

export const FEATURE_I18N_REGISTRY = {
  auth: {
    base: ["common", "auth"],
    routes: {},
    lazy: {},
  },
  account: {
    base: ["common", "navigation", "account"],
    routes: {},
    lazy: {},
  },
  posts: {
    base: ["common", "navigation", "ad-sales/common", "telegram/posts/common"],
    routes: {
      editor: ["telegram/posts/editor"],
      calendar: ["telegram/posts/calendar"],
      groups: ["telegram/posts/groups"],
    },
    lazy: {
      import: ["telegram/posts/import"],
    },
  },
} as const satisfies Record<
  string,
  {
    base: readonly I18nNamespace[];
    routes: Record<string, readonly I18nNamespace[]>;
    lazy: Record<string, readonly I18nNamespace[]>;
  }
>;

export function telegramPostsNamespaces(pathname: string): I18nNamespace[] {
  if (pathname.includes("/ai-posting")) {
    return [
      ...FEATURE_I18N_REGISTRY.posts.base,
      ...FEATURE_I18N_REGISTRY.posts.lazy.import,
    ];
  }
  if (pathname.endsWith("/groups")) {
    return [
      ...FEATURE_I18N_REGISTRY.posts.base,
      ...FEATURE_I18N_REGISTRY.posts.routes.groups,
    ];
  }
  return [
    ...FEATURE_I18N_REGISTRY.posts.base,
    ...FEATURE_I18N_REGISTRY.posts.routes.editor,
    ...FEATURE_I18N_REGISTRY.posts.routes.calendar,
  ];
}

export function namespacesForPath(pathname: string): I18nNamespace[] {
  if (
    ["/login", "/register", "/forgot-password", "/reset-password"].includes(
      pathname,
    )
  ) {
    return [...FEATURE_I18N_REGISTRY.auth.base];
  }
  if (pathname === "/account") {
    return [...FEATURE_I18N_REGISTRY.account.base];
  }
  if (pathname.startsWith("/ad-sales"))
    return ["common", "navigation", "ad-sales/common"];
  if (pathname.startsWith("/ad-campaigns") || pathname === "/promos")
    return ["common", "navigation", "ad-sales/common"];
  return pathname.startsWith("/telegram-posts")
    ? telegramPostsNamespaces(pathname)
    : ["common", "navigation"];
}
