"use client";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createContext, type PropsWithChildren, useContext, useMemo } from "react";
import { withNewDesign } from "@/lib/new-design-url";

const NewDesignContext = createContext(false);

/** True on `/new/...`: the address, not the profile, chose the design. */
export const useNewDesignUrl = () => useContext(NewDesignContext);

/**
 * Keeps `/new` on every client navigation. `useRouter()` reads the router from this context,
 * so pages keep calling `push("/finance")`; links get the prefix in `./link`.
 */
export function NewDesignNavigation({ active, children }: PropsWithChildren<{ active: boolean }>) {
  const router = useContext(AppRouterContext);
  const scoped = useMemo(() => {
    if (!active || !router) return router;
    return {
      ...router,
      push: (href, options) => router.push(withNewDesign(href), options),
      replace: (href, options) => router.replace(withNewDesign(href), options),
      prefetch: (href, options) => router.prefetch(withNewDesign(href), options),
    } satisfies typeof router;
  }, [active, router]);
  return (
    <NewDesignContext.Provider value={active}>
      <AppRouterContext.Provider value={scoped}>{children}</AppRouterContext.Provider>
    </NewDesignContext.Provider>
  );
}
