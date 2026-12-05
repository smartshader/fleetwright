// Layers, plugin isolation, entry points, declared imports and no IO in core/.
// See docs/architecture/01-layers.md.

const tests = "\\.test\\.ts$";
const conformance = "^core/app/src/conformance/";
const workspacePackage =
  "^(core/[^/]+|plugins/[^/]+|packages/[^/]+|server|web)/";
const entryPoints =
  "^(core/[^/]+|plugins/[^/]+|packages/[^/]+|server)/src/index\\.ts$|" +
  `${conformance}index\\.ts$`;
const modelProviders =
  "node_modules/(@anthropic-ai/|openai/|@google/(genai|generative-ai)/|" +
  "@mistralai/|cohere-ai/|" +
  "@ai-sdk/(anthropic|openai|google|mistral|cohere|amazon-bedrock|azure)/)";

const layer = (name, from, to) => ({
  name,
  severity: "error",
  from: { path: from },
  to: { path: to },
});

export default {
  forbidden: [
    layer(
      "domain-depends-on-nothing",
      "^core/domain/",
      "^(core/app|plugins|server|packages|web|scripts)/",
    ),
    layer(
      "app-depends-on-domain-only",
      "^core/app/",
      "^(plugins|server|packages|web|scripts)/",
    ),
    layer(
      "plugins-depend-on-core-only",
      "^plugins/",
      "^(server|packages|web|scripts)/",
    ),
    {
      name: "plugins-are-strangers",
      severity: "error",
      from: { path: "^plugins/([^/]+)/" },
      to: { path: "^plugins/", pathNot: "^plugins/$1/" },
    },
    layer("server-is-backend-only", "^server/", "^(packages|web|scripts)/"),
    layer(
      "scripts-depend-on-nothing",
      "^scripts/",
      "^(core|server|plugins|packages|web)/",
    ),
    layer(
      "packages-use-packages-only",
      "^packages/",
      "^(core|server|plugins|web|scripts)/",
    ),
    layer("web-uses-packages-only", "^web/", "^(core|server|plugins|scripts)/"),
    {
      name: "package-entry-points-only",
      severity: "error",
      from: { path: workspacePackage },
      to: { path: workspacePackage, pathNot: ["^$1/", entryPoints] },
    },
    {
      name: "packages-are-imported-by-name",
      severity: "error",
      from: { path: workspacePackage },
      to: {
        path: workspacePackage,
        pathNot: "^$1/",
        dependencyTypes: ["local"],
      },
    },
    {
      name: "conformance-is-for-tests",
      severity: "error",
      from: { pathNot: [tests, conformance] },
      to: { path: conformance },
    },
    {
      name: "core-has-no-node-built-ins",
      severity: "error",
      from: { path: "^core/" },
      to: { dependencyTypes: ["core"] },
    },
    {
      name: "core-has-no-io-libraries",
      severity: "error",
      from: { path: "^core/", pathNot: [tests, conformance] },
      to: { path: "node_modules/", pathNot: "node_modules/zod/" },
    },
    {
      name: "core-tests-have-no-io-libraries",
      severity: "error",
      from: { path: [`^core/.*${tests}`, conformance] },
      to: { path: "node_modules/", pathNot: "node_modules/(zod|vitest)/" },
    },
    {
      name: "no-model-providers",
      severity: "error",
      from: {},
      to: { path: modelProviders },
    },
    {
      name: "imports-are-declared",
      severity: "error",
      from: {},
      to: { dependencyTypes: ["npm-no-pkg", "npm-unknown"] },
    },
    {
      name: "tooling-stays-out-of-shipped-code",
      severity: "error",
      from: {
        path: "^(core|server|plugins)/",
        pathNot: [tests, conformance, "\\.config\\.ts$"],
      },
      to: { dependencyTypes: ["npm-dev"], dependencyTypesNot: ["type-only"] },
    },
    {
      name: "imports-resolve",
      severity: "error",
      from: { pathNot: "^web/" },
      to: { couldNotResolve: true },
    },
    {
      // SvelteKit's virtual modules only exist inside its own build.
      name: "web-imports-resolve",
      severity: "error",
      from: { path: "^web/" },
      to: { couldNotResolve: true, pathNot: ["^\\$", "\\./\\$types"] },
    },
  ],
  options: {
    tsPreCompilationDeps: true,
    doNotFollow: { path: "node_modules" },
    // Anchored so that libraries published from a dist/ directory stay visible.
    exclude: { path: "^(web|packages/[^/]+)/(\\.svelte-kit|build|dist)/" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "types", "svelte", "default"],
    },
  },
};
