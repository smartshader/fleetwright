/** Runs `operation` at once, so atomically, and rejects with what it throws. */
export function settle<T>(operation: () => T): Promise<T> {
  return new Promise((resolve) => {
    resolve(operation());
  });
}
