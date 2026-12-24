import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // `/new/...` must stay in the address (src/lib/new-design-url.ts).
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/**/*.test.*", "src/app/(consumer-finance)/**"],
    rules: {
      "no-restricted-imports": ["error", { paths: [
        { name: "next/link", message: "Use Link from @/components/navigation/link." },
        { name: "next/navigation", importNames: ["usePathname"], message: "Use useAppPathname from @/hooks/use-app-pathname." },
      ] }],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
