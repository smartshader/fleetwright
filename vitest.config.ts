import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["{core,plugins}/*/**/*.test.ts", "{server,scripts}/**/*.test.ts"],
    passWithNoTests: true,
    allowOnly: false,
  },
});
