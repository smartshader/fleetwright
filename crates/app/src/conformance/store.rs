//! The conformance suite for [`StorePort`].

use std::fmt::Debug;
use std::mem::discriminant;

use domain::{
    AgentMessage, Attempt, DomainError, IssueNumber, Limits, ModelName, NewRun, NewTask,
    Repository, Run, RunId, Seq, Task, TaskId, TaskState, Timestamp, TraceEvent, TracePayload,
    WorkType,
};
use futures::future::try_join_all;

use crate::error::{AppError, PortError};
use crate::store::{DeliveryId, StorePort, TaskFilter};

const CALLERS: usize = 8;

/// Runs the whole suite. `store` must be empty: the suite relies on seeing
/// only its own tasks.
///
/// # Errors
///
/// [`AppError`] if the store fails where it should succeed.
///
/// # Panics
///
/// If the store behaves differently from what [`StorePort`] describes.
pub async fn store_suite(store: &dyn StorePort) -> Result<(), AppError> {
    deliveries(store).await?;
    enqueueing(store).await?;
    claiming(store).await?;
    saving_tasks(store).await?;
    saving_runs(store).await?;
    appending(store).await?;
    rejected_appends(store).await
}

fn new_task(id: u8, open_dependencies: bool) -> Result<Task, DomainError> {
    let new = NewTask {
        id: TaskId::new(id.into()),
        repo: Repository::new("owner", "repo")?,
        issue: IssueNumber::new(id.into())?,
        depends_on: vec![IssueNumber::new(100)?],
        work_type: WorkType::Implementation,
        model: ModelName::new("model")?,
    };
    Ok(Task::new(new, open_dependencies))
}

fn new_run(id: u8, task_id: TaskId) -> Run {
    Run::new(NewRun {
        id: RunId::new(id.into()),
        task_id,
        attempt: Attempt::FIRST,
        feedback: Some("feedback".to_owned()),
    })
}

fn event(run_id: RunId, seq: u64) -> Result<TraceEvent, DomainError> {
    let payload = TracePayload::AgentMessage(AgentMessage {
        text: format!("message {seq}"),
    });
    let at = Timestamp::from_unix_millis(1_000);
    Ok(TraceEvent::new(run_id, Seq::new(seq)?, at, payload))
}

fn assert_fails<T: Debug>(result: Result<T, PortError>, kind: fn(&'static str) -> PortError) {
    let wanted = kind("any reason");
    let matched = matches!(&result, Err(e) if discriminant(e) == discriminant(&wanted));
    assert!(matched, "expected `{wanted}`, got {result:?}");
}

fn ids(tasks: &[Task]) -> Vec<TaskId> {
    tasks.iter().map(Task::id).collect()
}

async fn deliveries(store: &dyn StorePort) -> Result<(), AppError> {
    let first = DeliveryId("first".to_owned());
    assert!(!store.record_delivery(&first).await?, "new delivery");
    assert!(store.record_delivery(&first).await?, "duplicate delivery");

    let raced = DeliveryId("raced".to_owned());
    let calls = (0..CALLERS).map(|_| store.record_delivery(&raced));
    let seen = try_join_all(calls).await?;
    let new = seen.iter().filter(|seen| !**seen).count();
    assert_eq!(new, 1, "concurrent calls must see one new delivery");
    Ok(())
}

async fn enqueueing(store: &dyn StorePort) -> Result<(), AppError> {
    assert_eq!(store.claim_next().await?, None, "store must start empty");
    let blocked = new_task(1, true)?;
    assert_fails(store.enqueue(&blocked).await, PortError::Invalid);
    assert_fails(store.task(blocked.id()).await, PortError::NotFound);

    store.save_task(&blocked).await?;
    assert_eq!(store.task(blocked.id()).await?, blocked);
    assert_eq!(store.claim_next().await?, None, "blocked is not claimable");

    let queued = new_task(2, false)?;
    store.enqueue(&queued).await?;
    assert_eq!(store.task(queued.id()).await?, queued);
    assert_fails(store.enqueue(&queued).await, PortError::Conflict);
    Ok(())
}

/// Starts with task 1 blocked and task 2 queued.
async fn claiming(store: &dyn StorePort) -> Result<(), AppError> {
    // Identifiers run against storage order, so sorting by them is caught.
    for id in [9, 8, 7] {
        store.enqueue(&new_task(id, false)?).await?;
    }
    let mut first = store.task(TaskId::new(1)).await?;
    first.unblock()?;
    store.save_task(&first).await?;

    let oldest = store.claim_next().await?;
    first.claim()?;
    assert_eq!(oldest.as_ref(), Some(&first), "oldest task first");
    assert_eq!(store.task(first.id()).await?, first, "claim is saved");

    let claims = try_join_all((0..CALLERS).map(|_| store.claim_next())).await?;
    let mut claimed: Vec<Task> = claims.into_iter().flatten().collect();
    assert!(claimed.iter().all(|t| t.state() == TaskState::Claimed));
    claimed.sort_by_key(Task::id);
    let expected = [2, 7, 8, 9].map(TaskId::new);
    assert_eq!(ids(&claimed), expected, "each task claimed exactly once");

    first.start()?;
    first.open_review()?;
    first.receive_feedback(Limits::new(2, 1, 1)?)?;
    store.save_task(&first).await?;
    let claims = try_join_all((0..CALLERS).map(|_| store.claim_next())).await?;
    let again: Vec<Task> = claims.into_iter().flatten().collect();
    first.claim()?;
    assert_eq!(again, [first], "a requeued task is claimed once more");
    Ok(())
}

/// Starts with all five tasks claimed.
async fn saving_tasks(store: &dyn StorePort) -> Result<(), AppError> {
    let mut task = store.task(TaskId::new(8)).await?;
    task.start()?;
    store.save_task(&task).await?;
    assert_eq!(store.task(task.id()).await?, task);

    let all = store.tasks(TaskFilter::default()).await?;
    let stored_order = [1, 2, 9, 8, 7].map(TaskId::new);
    assert_eq!(ids(&all), stored_order, "tasks keep their place");
    let running = TaskFilter {
        state: Some(TaskState::Running),
    };
    assert_eq!(store.tasks(running).await?, [task]);
    Ok(())
}

/// Starts with task 8 stored and no runs.
async fn saving_runs(store: &dyn StorePort) -> Result<(), AppError> {
    let mut run = new_run(1, TaskId::new(8));
    assert_fails(store.run(run.id()).await, PortError::NotFound);
    store.save_run(&run).await?;
    assert_eq!(store.run(run.id()).await?, run);
    run.start()?;
    store.save_run(&run).await?;
    assert_eq!(store.run(run.id()).await?, run);

    let orphan = new_run(2, TaskId::new(99));
    assert_fails(store.save_run(&orphan).await, PortError::NotFound);
    Ok(())
}

/// Starts with run 1 stored and no events.
async fn appending(store: &dyn StorePort) -> Result<(), AppError> {
    let (run, other) = (RunId::new(1), RunId::new(3));
    store.save_run(&new_run(3, TaskId::new(8))).await?;
    assert_eq!(store.events(run, None).await?, []);
    assert_fails(
        store.append_events(run, &[event(run, 2)?]).await,
        PortError::Conflict,
    );

    let all = [event(run, 1)?, event(run, 2)?, event(run, 3)?];
    store.append_events(run, &all[..2]).await?;
    store.append_events(other, &[event(other, 1)?]).await?;
    store.append_events(run, &all[2..]).await?;

    assert_eq!(store.events(run, None).await?, all, "events in seq order");
    assert_eq!(store.events(run, Some(Seq::FIRST)).await?, all[1..]);
    assert_eq!(store.events(run, Some(Seq::new(3)?)).await?, []);
    Ok(())
}

/// Starts with run 1 holding events 1 to 3.
async fn rejected_appends(store: &dyn StorePort) -> Result<(), AppError> {
    let (run, other) = (RunId::new(1), RunId::new(3));
    let stored = store.events(run, None).await?;

    // Each batch starts well and goes wrong, so none of it may be stored.
    for bad in [3, 6] {
        let batch = [event(run, 4)?, event(run, bad)?];
        assert_fails(store.append_events(run, &batch).await, PortError::Conflict);
    }
    let mixed = [event(run, 4)?, event(other, 5)?];
    assert_fails(store.append_events(run, &mixed).await, PortError::Invalid);

    assert_eq!(store.events(run, None).await?, stored, "nothing stored");

    let missing = RunId::new(99);
    assert_fails(
        store.append_events(missing, &[event(missing, 1)?]).await,
        PortError::NotFound,
    );
    assert_fails(store.events(missing, None).await, PortError::NotFound);
    Ok(())
}
