// A change stays within one component and under the size cap.
import path from "node:path";
import { readChange } from "./change.ts";

/** Changed lines allowed in one pull request. */
export const sizeCap = 600;

// Generated files are told by path alone: a marker inside a file would let any
// file opt itself out of the cap.
const lockFiles = ["pnpm-lock.yaml", "package-lock.json", "yarn.lock"];
const generated = [
  /^server\/openapi\.json$/,
  /^packages\/api-client\/src\/generated\//,
  /^plugins\/store-postgres\/migrations\/meta\//,
];

// A file directly in `core/`, `plugins/` or `packages/` belongs to none.
const components =
  /^((core|plugins|packages)\/[^/]+(?=\/)|(server|web|infra|scripts)(?=\/))/;

/** The component a path belongs to; none for docs and repository-wide files. */
export function component(file: string): string | undefined {
  return components.exec(file)?.[0];
}

/** Checks the change in the repository at `root`. */
export function checkDiff(root: string): string[] {
  const { files } = readChange(root);
  const found: string[] = [];
  // `core/app` may change alongside the one component that needs a new use case.
  const touched = new Set(
    files
      .map((f) => component(f.path))
      .filter((name) => name !== undefined && name !== "core/app"),
  );
  if (touched.size > 1) {
    found.push(
      `touches more than one component: ${[...touched].sort().join(", ")}`,
    );
  }
  const size = files
    .filter(
      (f) =>
        !lockFiles.includes(path.posix.basename(f.path)) &&
        !generated.some((pattern) => pattern.test(f.path)),
    )
    .reduce((total, f) => total + f.lines, 0);
  if (size > sizeCap) {
    found.push(
      `${String(size)} changed lines, over the cap of ${String(sizeCap)}`,
    );
  }
  return found;
}
