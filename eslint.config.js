import js from "@eslint/js";
import jsdoc from "eslint-plugin-jsdoc";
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

// No code calls a model provider.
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
    message: "No code calls a model provider. See ADR 0005.",
  },
];

const backend = ["{core,server,plugins,scripts}/**/*.ts", "*.config.ts"];
const tests = ["**/*.test.ts"];

// Exported declarations and their public members carry a doc comment.
const documented = [
  "TSInterfaceDeclaration",
  "TSTypeAliasDeclaration",
  "TSEnumDeclaration",
  "TSPropertySignature",
  "TSMethodSignature",
  "PropertyDefinition[accessibility!='private']",
  "ExportNamedDeclaration > VariableDeclaration",
];

export default ts.config(
  {
    ignores: ["**/node_modules/", "**/.svelte-kit/", "**/build/", "**/dist/"],
  },
  {
    linterOptions: {
      reportUnusedDisableDirectives: "error",
    },
  },
  js.configs.recommended,
  ...ts.configs.strict,
  ...ts.configs.strictTypeChecked.map((config) => ({
    ...config,
    files: backend,
  })),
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
  {
    files: backend,
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/switch-exhaustiveness-check": [
        "error",
        { considerDefaultExhaustiveForUnions: false },
      ],
      "no-restricted-imports": ["error", { patterns: modelProviders }],
    },
  },
  {
    files: ["{core,server,plugins,scripts,packages}/**/*.ts"],
    ignores: [
      ...tests,
      "**/*.d.ts",
      "**/*.config.ts",
      "packages/api-client/src/generated/**",
    ],
    plugins: { jsdoc },
    rules: {
      "jsdoc/require-jsdoc": [
        "error",
        {
          publicOnly: true,
          require: {
            ArrowFunctionExpression: true,
            ClassDeclaration: true,
            FunctionDeclaration: true,
            FunctionExpression: true,
            MethodDefinition: true,
          },
          contexts: documented,
          enableFixer: false,
        },
      ],
      "jsdoc/require-description": ["error", { contexts: ["any"] }],
      "jsdoc/no-blank-blocks": "error",
      "jsdoc/check-tag-names": ["error", { typed: true }],
      "jsdoc/check-param-names": "error",
      "jsdoc/no-types": "error",
    },
  },
  {
    // core/ reads no clock and makes no random values; both arrive as arguments.
    files: ["core/**"],
    rules: {
      "no-restricted-globals": [
        "error",
        { globals: ["Date", "crypto"], checkGlobalObject: true },
      ],
      "no-restricted-properties": [
        "error",
        { object: "Math", property: "random" },
      ],
    },
  },
  {
    files: ["{core,plugins}/**/*.ts"],
    ignores: tests,
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            ":matches(NewExpression, CallExpression)[callee.name=/^(Aggregate|Eval|Range|Reference|Syntax|Type|URI)?Error$/]",
          message: "Throw a typed error. See docs/architecture/06-errors.md.",
        },
      ],
    },
  },
);
