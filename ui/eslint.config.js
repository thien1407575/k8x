import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";

export default tseslint.config(
  { ignores: ["dist", "src/lib/bindings.ts"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.es2022 },
    },
    rules: {
      // PRINCIPLES C1: design tokens only — no hard-coded colors in components.
      "no-restricted-syntax": [
        "error",
        {
          selector: "Literal[value=/^#([0-9a-fA-F]{3,8})$/]",
          message: "Use design tokens (CSS variables) instead of hard-coded hex colors (PRINCIPLES C1).",
        },
      ],
      // DEV-WORKFLOW §4.3: untrusted cluster/LLM data must never hit raw HTML.
      "no-restricted-properties": [
        "error",
        {
          property: "dangerouslySetInnerHTML",
          message: "Forbidden: cluster/LLM content is untrusted (DEV-WORKFLOW §4.3).",
        },
      ],
    },
  },
);
