// The conformance suite for StorePort.
import {
  Run,
  Task,
  toAttempt,
  toIssueNumber,
  toLimits,
  toModelName,
  toRepository,
  toRunId,
  toSeq,
  toTaskId,
  toTimestamp,
  TraceEvent,
  type RunId,
  type TaskId,
} from "@fleetwright/domain";
import { describe, expect, it } from "vitest";
import { PortError, type PortErrorKind } from "../error.ts";
import { toDeliveryId, type StorePort } from "../store.ts";

/** Makes a new, empty store: a suite relies on seeing only its own data. */
export type MakeStore = () => StorePort | Promise<StorePort>;

const callers = Array.from({ length: 8 }, (_, caller) => caller);

function uuid(n: number): string {
  return `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
}

const taskId = (n: number): TaskId => toTaskId(uuid(n));
const runId = (n: number): RunId => toRunId(uuid(n));

function newTask(n: number, hasOpenDependencies = false): Task {
  const fields = {
    id: taskId(n),
    repo: toRepository({ owner: "owner", name: "repo" }),
    issue: toIssueNumber(n),
    dependsOn: [toIssueNumber(100)],
    workType: "implementation",
    model: toModelName("model"),
  } as const;
  return Task.create(fields, hasOpenDependencies);
}

function newRun(n: number, task: number): Run {
  return Run.create({
    id: runId(n),
    taskId: taskId(task),
    attempt: toAttempt(1),
    feedback: "feedback",
  });
}

function event(run: number, seq: number): TraceEvent {
  return TraceEvent.create({
    runId: runId(run),
    seq: toSeq(seq),
    at: toTimestamp(1000),
    kind: "agent.message",
    payload: { text: `message ${String(seq)}` },
  });
}

async function expectFails(
  result: Promise<unknown>,
  kind: PortErrorKind,
): Promise<void> {
  await expect(result).rejects.toBeInstanceOf(PortError);
  await expect(result).rejects.toMatchObject({ kind });
}

async function claimAtOnce(store: StorePort): Promise<Task[]> {
  const claims = await Promise.all(callers.map(() => store.claimNext()));
  return claims.filter((task) => task !== null);
}

function deliveries(makeStore: MakeStore): void {
  it("reports a duplicate delivery", async () => {
    const store = await makeStore();
    const first = toDeliveryId("first");
    expect(await store.recordDelivery(first)).toBe(false);
    expect(await store.recordDelivery(first)).toBe(true);
  });

  it("reports one of concurrent deliveries as new", async () => {
    const store = await makeStore();
    const raced = toDeliveryId("raced");
    const seen = await Promise.all(
      callers.map(() => store.recordDelivery(raced)),
    );
    expect(seen.filter((wasSeen) => !wasSeen)).toHaveLength(1);
  });
}

function claiming(makeStore: MakeStore): void {
  it("enqueues only a new, queued task", async () => {
    const store = await makeStore();
    expect(await store.claimNext()).toBeNull();
    const blocked = newTask(1, true);
    await expectFails(store.enqueue(blocked), "Invalid");
    await expectFails(store.task(blocked.id), "NotFound");

    await store.saveTask(blocked);
    expect(await store.task(blocked.id)).toEqual(blocked);
    expect(await store.claimNext()).toBeNull();

    const queued = newTask(2);
    await store.enqueue(queued);
    expect(await store.task(queued.id)).toEqual(queued);
    await expectFails(store.enqueue(queued), "Conflict");
  });

  it("claims each waiting task once, the oldest first", async () => {
    const store = await makeStore();
    const blocked = newTask(5, true);
    await store.saveTask(blocked);
    // Identifiers run against storage order, so sorting by them is caught.
    for (const n of [9, 8, 2, 7]) await store.enqueue(newTask(n));
    await store.saveTask(blocked.unblock());

    const first = blocked.unblock().claim();
    expect(await store.claimNext()).toEqual(first);
    expect(await store.task(first.id)).toEqual(first);

    const claimed = await claimAtOnce(store);
    expect(claimed.map((task) => task.state)).toEqual(Array(4).fill("claimed"));
    expect(claimed.map((task) => task.id).sort()).toEqual(
      [2, 7, 8, 9].map(taskId),
    );

    const limits = toLimits({
      maxAttempts: 2,
      maxReviewRounds: 1,
      maxActiveTasks: 1,
    });
    const requeued = first.start().openReview().receiveFeedback(limits);
    await store.saveTask(requeued);
    expect(await claimAtOnce(store)).toEqual([requeued.claim()]);
  });
}

function saving(makeStore: MakeStore): void {
  it("keeps a saved task in its place", async () => {
    const store = await makeStore();
    for (const n of [9, 8, 7]) await store.enqueue(newTask(n));
    const running = newTask(8).claim().start();
    await store.saveTask(running);
    expect(await store.task(running.id)).toEqual(running);

    const all = await store.tasks({});
    expect(all.map((task) => task.id)).toEqual([9, 8, 7].map(taskId));
    expect(await store.tasks({ state: "running" })).toEqual([running]);
  });

  it("saves the runs of stored tasks", async () => {
    const store = await makeStore();
    await store.enqueue(newTask(1));
    const run = newRun(1, 1);
    await expectFails(store.run(run.id), "NotFound");
    await store.saveRun(run);
    expect(await store.run(run.id)).toEqual(run);
    await store.saveRun(run.start());
    expect(await store.run(run.id)).toEqual(run.start());

    await expectFails(store.saveRun(newRun(2, 99)), "NotFound");
  });
}

/** A store holding runs 1 and 3, without events. */
async function withRuns(makeStore: MakeStore): Promise<StorePort> {
  const store = await makeStore();
  await store.enqueue(newTask(1));
  await store.saveRun(newRun(1, 1));
  await store.saveRun(newRun(3, 1));
  return store;
}

function appending(makeStore: MakeStore): void {
  const all = [event(1, 1), event(1, 2), event(1, 3)];

  it("returns a run's events in seq order", async () => {
    const store = await withRuns(makeStore);
    expect(await store.events(runId(1))).toEqual([]);
    await expectFails(store.appendEvents(runId(1), [event(1, 2)]), "Conflict");

    await store.appendEvents(runId(1), all.slice(0, 2));
    await store.appendEvents(runId(3), [event(3, 1)]);
    await store.appendEvents(runId(1), all.slice(2));

    expect(await store.events(runId(1))).toEqual(all);
    expect(await store.events(runId(1), toSeq(1))).toEqual(all.slice(1));
    expect(await store.events(runId(1), toSeq(3))).toEqual([]);
  });

  it("stores nothing from a rejected batch", async () => {
    const store = await withRuns(makeStore);
    await store.appendEvents(runId(1), all);

    // Each batch starts well and goes wrong, so none of it may be stored.
    for (const bad of [3, 6]) {
      const batch = [event(1, 4), event(1, bad)];
      await expectFails(store.appendEvents(runId(1), batch), "Conflict");
    }
    const mixed = [event(1, 4), event(3, 5)];
    await expectFails(store.appendEvents(runId(1), mixed), "Invalid");

    expect(await store.events(runId(1))).toEqual(all);
  });

  it("knows no events of a missing run", async () => {
    const store = await makeStore();
    const missing = store.appendEvents(runId(99), [event(99, 1)]);
    await expectFails(missing, "NotFound");
    await expectFails(store.events(runId(99)), "NotFound");
  });
}

/** Runs the whole `StorePort` suite against the stores `makeStore` makes. */
export function storeSuite(makeStore: MakeStore): void {
  describe("store conformance", () => {
    deliveries(makeStore);
    claiming(makeStore);
    saving(makeStore);
    appending(makeStore);
  });
}
