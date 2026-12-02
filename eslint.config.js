import js from "@eslint/js";
import svelte from "eslint-plugin-svelte";
import globals from "globals";
import ts from "typescript-eslint";

// Packages are used through their one entry point, never a file inside them.
// See docs/architecture/01-layers.md, rule 7.
const entryPointOnly = [
  {
    group: ["@fleetwright/*/**"],
    message: "Import the package's entry point, not a file inside it.",
  },
  {
    group: ["**/packages/**"],
    message: "Use the package by name through its entry point.",
  },
];

// The web layer never calls a model provider.
// See docs/architecture/decisions/0005-ai-sdk-ui-only.md.
const modelProviders = [
  {
    group: [
      "@anthropic-ai/*",
      "openai",
      "openai/*",
      "@google/genai",
      "@google/generative-ai",
      "@mistralai/*",
      "cohere-ai",
      "@ai-sdk/anthropic",
      "@ai-sdk/openai",
      "@ai-sdk/google",
      "@ai-sdk/mistral",
      "@ai-sdk/cohere",
      "@ai-sdk/amazon-bedrock",
      "@ai-sdk/azure",
    ],
    message: "The web layer never calls a model provider. See ADR 0005.",
  },
];

export default ts.config(
  {
    ignores: [
      "**/node_modules/",
      "**/.svelte-kit/",
      "**/build/",
      "**/dist/",
      "target/",
    ],
  },
  {
    linterOptions: {
      reportUnusedDisableDirectives: "error",
    },
  },
  js.configs.recommended,
  ...ts.configs.strict,
  ...svelte.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      // No silenced type errors. See 08-enforcement.md, "Shortcuts".
      "@typescript-eslint/ban-ts-comment": [
        "error",
        {
          "ts-ignore": true,
          "ts-nocheck": true,
          "ts-expect-error": "allow-with-description",
          minimumDescriptionLength: 10,
        },
      ],
      // No placeholders. See 08-enforcement.md, "Shortcuts".
      "no-warning-comments": [
        "error",
        { terms: ["todo", "fixme", "xxx"], location: "start" },
      ],
      // Function size, file size and complexity limits.
      "max-lines": [
        "error",
        { max: 400, skipBlankLines: true, skipComments: true },
      ],
      "max-lines-per-function": [
        "error",
        { max: 80, skipBlankLines: true, skipComments: true },
      ],
      complexity: ["error", 15],
    },
  },
  {
    files: ["**/*.svelte", "**/*.svelte.ts"],
    languageOptions: {
      parserOptions: {
        parser: ts.parser,
        extraFileExtensions: [".svelte"],
      },
    },
  },
  {
    files: ["packages/**"],
    rules: {
      "no-restricted-imports": ["error", { patterns: entryPointOnly }],
    },
  },
  {
    files: ["web/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [...entryPointOnly, ...modelProviders] },
      ],
    },
  },
);
