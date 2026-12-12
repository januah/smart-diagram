import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "apps/web/**",
      "mockup/**",
      ".qwen/**",
      "package-lock.json",
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: {
        console: "readonly",
        process: "readonly",
        Buffer: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        setImmediate: "readonly",
        URL: "readonly",
        fetch: "readonly",
      },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { prefer: "type-imports", fixStyle: "inline-type-imports" },
      ],
      eqeqeq: ["error", "smart"],
      "no-console": "off",
    },
  },
  {
    files: ["tests/**/*.ts", "apps/api/scripts/**/*.ts"],
    rules: {
      // Test fixtures intentionally exercise invalid payloads.
      "@typescript-eslint/no-non-null-assertion": "off",
    },
  },
  {
    // eslint.config.js itself is JS.
    files: ["**/*.js"],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    // Browser-driven e2e scripts run in Node but evaluate DOM code inside the
    // browser; the page.evaluate callbacks reference document/getComputedStyle.
    files: ["tests/e2e/**/*.mjs"],
    languageOptions: {
      globals: {
        document: "readonly",
        getComputedStyle: "readonly",
        location: "readonly",
        HTMLElement: "readonly",
      },
    },
  },
  {
    // Acceptance harnesses are plain Node scripts (fetch/setTimeout/timers).
    files: ["tests/acceptance/**/*.mjs"],
    languageOptions: {
      globals: {
        console: "readonly",
        process: "readonly",
        setTimeout: "readonly",
        fetch: "readonly",
        URL: "readonly",
        Buffer: "readonly",
      },
    },
  },
);