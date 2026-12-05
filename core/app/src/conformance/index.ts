// Conformance suites, one per extension point, and an in-memory fake of each
// port. A suite defines correct behaviour: a plugin runs it from its own tests.
// Only tests import this.
export * from "./memory-store.ts";
export * from "./store-suite.ts";
