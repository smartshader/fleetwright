import {
  checkCancel,
  checkCancelFinished,
  checkLaunch,
  InMemorySandbox,
  sandboxSuite,
  type SandboxWorld,
} from "@fleetwright/app/conformance";
import type { SandboxPort } from "@fleetwright/app";
import { chai, describe, expect, it } from "vitest";

const newSubject = () => {
  const sandbox = new InMemorySandbox();
  return { sandbox, world: sandbox };
};

sandboxSuite(newSubject);

function worldOf(
  sandbox: InMemorySandbox,
  broken: Partial<SandboxWorld>,
): SandboxWorld {
  return {
    begin: (handle) => sandbox.begin(handle),
    finish: (handle, outcome) => sandbox.finish(handle, outcome),
    settleCancel: (handle) => sandbox.settleCancel(handle),
    launched: (handle) => sandbox.launched(handle),
    unknownHandle: () => sandbox.unknownHandle(),
    ...broken,
  };
}

describe("the sandbox suite", () => {
  it("catches lost feedback", async () => {
    const sandbox = new InMemorySandbox();
    const world = worldOf(sandbox, {
      launched: async (handle) => ({
        ...(await sandbox.launched(handle)),
        feedback: null,
      }),
    });
    await expect(checkLaunch({ sandbox, world })).rejects.toThrow(
      "the spec reaches the run",
    );
  });

  it("catches a cancel that stops nothing", async () => {
    const sandbox = new InMemorySandbox();
    const world = worldOf(sandbox, {
      settleCancel: () => Promise.resolve(),
    });
    await expect(checkCancel({ sandbox, world })).rejects.toBeInstanceOf(
      chai.AssertionError,
    );
  });

  it("catches a cancelled run reported as failed", async () => {
    const sandbox = new InMemorySandbox();
    const port: SandboxPort = {
      start: (spec) => sandbox.start(spec),
      cancel: (handle) => sandbox.cancel(handle),
      status: async (handle) => {
        const status = await sandbox.status(handle);
        return status === "cancelled" ? "failed" : status;
      },
    };
    await expect(
      checkCancel({ sandbox: port, world: sandbox }),
    ).rejects.toThrow("'failed' to be 'cancelled'");
  });

  it("catches a cancel that rewrites a finished run", async () => {
    const sandbox = new InMemorySandbox();
    const world = worldOf(sandbox, {
      settleCancel: (handle) => sandbox.finish(handle, "failed"),
    });
    await expect(
      checkCancelFinished({ sandbox, world }),
    ).rejects.toBeInstanceOf(chai.AssertionError);
  });
});
