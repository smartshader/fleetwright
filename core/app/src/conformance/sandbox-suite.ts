// The conformance suite for SandboxPort.
import { toIssueNumber, toModelName, toRepository } from "@fleetwright/domain";
import { describe, expect, it } from "vitest";
import type {
  RunSpec,
  SandboxHandle,
  SandboxPort,
  SandboxStatus,
} from "../sandbox.ts";
import { expectFails } from "./expect-fails.ts";

/** How a run can end without being cancelled. */
export type SandboxOutcome = Exclude<
  SandboxStatus,
  "pending" | "running" | "cancelled"
>;

/** Drives and inspects the runs of a throwaway sandbox. */
export interface SandboxWorld {
  /** Makes a pending run start running. */
  begin(handle: SandboxHandle): Promise<void>;
  /** Makes a running run end with `outcome`. */
  finish(handle: SandboxHandle, outcome: SandboxOutcome): Promise<void>;
  /** Waits until the sandbox has acted on any cancel of a run. */
  settleCancel(handle: SandboxHandle): Promise<void>;
  /** What a run was started with. */
  launched(handle: SandboxHandle): Promise<RunSpec>;
  /** A well-formed handle that names no run. */
  unknownHandle(): SandboxHandle;
}

/** A sandbox under test, and the means to drive it. */
export interface SandboxSubject {
  /** The sandbox, holding no runs. */
  readonly sandbox: SandboxPort;
  /** Its runs. */
  readonly world: SandboxWorld;
}

const outcomes: readonly SandboxOutcome[] = [
  "succeeded",
  "failed",
  "timed_out",
];

function runSpec(feedback: string | null): RunSpec {
  const model = toModelName("model");
  return {
    repo: toRepository({ owner: "owner", name: "repo" }),
    issue: toIssueNumber(7),
    branch: "fleetwright/conformance",
    model,
    feedback,
    invocation: {
      command: "agent",
      args: ["--headless"],
      model,
      prompt: "work on the issue",
      secretNames: ["AGENT_TOKEN"],
    },
    runToken: "run-token",
  };
}

/** Checks that a run is started with exactly what it was given. */
export async function checkLaunch({
  sandbox,
  world,
}: SandboxSubject): Promise<void> {
  for (const feedback of [null, "the build broke"]) {
    const spec = runSpec(feedback);
    const handle = await sandbox.start(spec);
    expect(await world.launched(handle), "the spec reaches the run").toEqual(
      spec,
    );
  }
}

/** Checks the status of a run from its start to each way it can end. */
export async function checkProgress({
  sandbox,
  world,
}: SandboxSubject): Promise<void> {
  for (const outcome of outcomes) {
    const started = await sandbox.start(runSpec(null));
    // As a handle comes back after being stored.
    const handle = structuredClone(started);
    expect(await sandbox.status(handle)).toBe("pending");
    await world.begin(handle);
    expect(await sandbox.status(handle)).toBe("running");
    await world.finish(handle, outcome);
    expect(await sandbox.status(handle)).toBe(outcome);
  }
}

/** Checks that cancelling stops a pending or running run, and no other. */
export async function checkCancel({
  sandbox,
  world,
}: SandboxSubject): Promise<void> {
  const bystander = await sandbox.start(runSpec(null));
  for (const running of [false, true]) {
    const handle = await sandbox.start(runSpec(null));
    if (running) await world.begin(handle);
    await sandbox.cancel(handle);
    await world.settleCancel(handle);
    expect(await sandbox.status(handle)).toBe("cancelled");
    await sandbox.cancel(handle);
    await world.settleCancel(handle);
    expect(await sandbox.status(handle), "stays cancelled").toBe("cancelled");
  }
  expect(await sandbox.status(bystander), "another run goes on").toBe(
    "pending",
  );
}

/** Checks that cancelling a finished run changes nothing. */
export async function checkCancelFinished({
  sandbox,
  world,
}: SandboxSubject): Promise<void> {
  for (const outcome of outcomes) {
    const handle = await sandbox.start(runSpec(null));
    await world.begin(handle);
    await world.finish(handle, outcome);
    await sandbox.cancel(handle);
    await world.settleCancel(handle);
    expect(await sandbox.status(handle)).toBe(outcome);
  }
}

/** Checks that a handle that names no run is refused. */
export async function checkUnknownRun({
  sandbox,
  world,
}: SandboxSubject): Promise<void> {
  const unknown = world.unknownHandle();
  await expectFails(sandbox.status(unknown), "NotFound");
  await expectFails(sandbox.cancel(unknown), "NotFound");
}

/** Checks a `SandboxPort`. `make` gives a new subject. */
export function sandboxSuite(
  make: () => SandboxSubject | Promise<SandboxSubject>,
): void {
  describe("sandbox", () => {
    it("starts a run with what it was given", async () => {
      await checkLaunch(await make());
    });

    it("reports a run from pending to each outcome", async () => {
      await checkProgress(await make());
    });

    it("stops a cancelled run and no other", async () => {
      await checkCancel(await make());
    });

    it("leaves a finished run as it is when cancelled", async () => {
      await checkCancelFinished(await make());
    });

    it("refuses a run it does not know", async () => {
      await checkUnknownRun(await make());
    });
  });
}
