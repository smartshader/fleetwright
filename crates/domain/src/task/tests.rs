use super::*;

const ALL_STATES: [TaskState; 8] = [
    TaskState::Blocked,
    TaskState::Queued,
    TaskState::Claimed,
    TaskState::Running,
    TaskState::AwaitingReview,
    TaskState::Requeued,
    TaskState::Done,
    TaskState::Failed,
];

type Step = fn(&mut Task) -> Result<TaskState, DomainError>;

fn limits(max_attempts: u32, max_review_rounds: u32) -> Limits {
    Limits::new(max_attempts, max_review_rounds, 1).unwrap()
}

fn attempt(n: u32) -> Attempt {
    Attempt::new(n).unwrap()
}

fn new_task(has_open_dependencies: bool) -> Task {
    Task::new(
        NewTask {
            id: TaskId::new(1),
            repo: Repository::new("smartshader", "fleetwright").unwrap(),
            issue: IssueNumber::new(5).unwrap(),
            depends_on: vec![IssueNumber::new(4).unwrap()],
            work_type: WorkType::Implementation,
            model: ModelName::new("opus").unwrap(),
        },
        has_open_dependencies,
    )
}

/// Builds a task in `state` through legal transitions only.
fn task_in(state: TaskState) -> Task {
    let mut task = new_task(state == TaskState::Blocked);
    let path: &[Step] = match state {
        TaskState::Blocked | TaskState::Queued => &[],
        TaskState::Claimed => &[Task::claim],
        TaskState::Running => &[Task::claim, Task::start],
        TaskState::AwaitingReview => &[Task::claim, Task::start, Task::open_review],
        TaskState::Requeued => &[Task::claim, |t| t.fail_attempt(attempt(1), limits(2, 1))],
        TaskState::Done => &[Task::claim, Task::start, Task::open_review, Task::finish],
        TaskState::Failed => &[Task::claim, |t| t.fail_attempt(attempt(1), limits(1, 1))],
    };
    for step in path {
        step(&mut task).unwrap();
    }
    assert_eq!(task.state(), state);
    task
}

/// Checks that `action` succeeds exactly from `allowed`, and that every other
/// state returns a typed error and leaves the task unchanged.
fn assert_only_from(
    allowed: &[TaskState],
    action: TaskAction,
    apply: impl Fn(&mut Task) -> Result<TaskState, DomainError>,
) {
    for from in ALL_STATES.into_iter().filter(|s| !allowed.contains(s)) {
        let mut task = task_in(from);
        let before = task.clone();
        assert_eq!(
            apply(&mut task),
            Err(DomainError::InvalidTaskTransition { from, action })
        );
        assert_eq!(task, before);
    }
}

#[test]
fn created_blocked_when_a_dependency_is_open() {
    let task = new_task(true);
    assert_eq!(task.state(), TaskState::Blocked);
    assert_eq!(task.review_rounds(), 0);
}

#[test]
fn created_queued_when_no_dependency_is_open() {
    let task = new_task(false);
    assert_eq!(task.state(), TaskState::Queued);
    assert_eq!(task.id(), TaskId::new(1));
    assert_eq!(task.repo().name(), "fleetwright");
    assert_eq!(task.issue().get(), 5);
    assert_eq!(task.depends_on(), &[IssueNumber::new(4).unwrap()]);
    assert_eq!(task.work_type(), WorkType::Implementation);
    assert_eq!(task.model().as_str(), "opus");
}

#[test]
fn blocked_to_queued() {
    let mut task = task_in(TaskState::Blocked);
    assert_eq!(task.unblock(), Ok(TaskState::Queued));
    assert_eq!(task.state(), TaskState::Queued);
}

#[test]
fn queued_to_claimed() {
    let mut task = task_in(TaskState::Queued);
    assert_eq!(task.claim(), Ok(TaskState::Claimed));
}

#[test]
fn claimed_to_running() {
    let mut task = task_in(TaskState::Claimed);
    assert_eq!(task.start(), Ok(TaskState::Running));
}

#[test]
fn claimed_to_requeued_when_retries_remain() {
    let mut task = task_in(TaskState::Claimed);
    assert_eq!(
        task.fail_attempt(attempt(1), limits(2, 1)),
        Ok(TaskState::Requeued)
    );
}

#[test]
fn claimed_to_failed_when_no_retries_remain() {
    let mut task = task_in(TaskState::Claimed);
    assert_eq!(
        task.fail_attempt(attempt(2), limits(2, 1)),
        Ok(TaskState::Failed)
    );
}

#[test]
fn running_to_awaiting_review() {
    let mut task = task_in(TaskState::Running);
    assert_eq!(task.open_review(), Ok(TaskState::AwaitingReview));
}

#[test]
fn running_to_requeued_when_retries_remain() {
    let mut task = task_in(TaskState::Running);
    assert_eq!(
        task.fail_attempt(attempt(2), limits(3, 1)),
        Ok(TaskState::Requeued)
    );
}

#[test]
fn running_to_failed_when_no_retries_remain() {
    let mut task = task_in(TaskState::Running);
    assert_eq!(
        task.fail_attempt(attempt(3), limits(3, 1)),
        Ok(TaskState::Failed)
    );
}

#[test]
fn awaiting_review_to_requeued_when_rounds_remain() {
    let mut task = task_in(TaskState::AwaitingReview);
    assert_eq!(task.receive_feedback(limits(1, 1)), Ok(TaskState::Requeued));
    assert_eq!(task.review_rounds(), 1);
}

#[test]
fn awaiting_review_to_failed_when_round_cap_reached() {
    let mut task = task_in(TaskState::AwaitingReview);
    assert_eq!(task.receive_feedback(limits(1, 0)), Ok(TaskState::Failed));
    assert_eq!(task.review_rounds(), 0);
}

#[test]
fn review_rounds_count_up_to_the_cap_then_fail() {
    let caps = limits(1, 2);
    let mut task = task_in(TaskState::AwaitingReview);
    for round in 1..=2 {
        assert_eq!(task.receive_feedback(caps), Ok(TaskState::Requeued));
        assert_eq!(task.review_rounds(), round);
        task.claim().unwrap();
        task.start().unwrap();
        task.open_review().unwrap();
    }
    assert_eq!(task.receive_feedback(caps), Ok(TaskState::Failed));
    assert_eq!(task.review_rounds(), 2);
}

#[test]
fn awaiting_review_to_done() {
    let mut task = task_in(TaskState::AwaitingReview);
    assert_eq!(task.finish(), Ok(TaskState::Done));
}

#[test]
fn requeued_to_claimed() {
    let mut task = task_in(TaskState::Requeued);
    assert_eq!(task.claim(), Ok(TaskState::Claimed));
}

#[test]
fn unblock_is_rejected_outside_blocked() {
    assert_only_from(&[TaskState::Blocked], TaskAction::Unblock, Task::unblock);
}

#[test]
fn claim_is_rejected_outside_queued_and_requeued() {
    assert_only_from(
        &[TaskState::Queued, TaskState::Requeued],
        TaskAction::Claim,
        Task::claim,
    );
}

#[test]
fn start_is_rejected_outside_claimed() {
    assert_only_from(&[TaskState::Claimed], TaskAction::Start, Task::start);
}

#[test]
fn fail_attempt_is_rejected_outside_claimed_and_running() {
    assert_only_from(
        &[TaskState::Claimed, TaskState::Running],
        TaskAction::FailAttempt,
        |t| t.fail_attempt(attempt(1), limits(3, 1)),
    );
}

#[test]
fn open_review_is_rejected_outside_running() {
    assert_only_from(
        &[TaskState::Running],
        TaskAction::OpenReview,
        Task::open_review,
    );
}

#[test]
fn receive_feedback_is_rejected_outside_awaiting_review() {
    assert_only_from(
        &[TaskState::AwaitingReview],
        TaskAction::ReceiveFeedback,
        |t| t.receive_feedback(limits(1, 1)),
    );
}

#[test]
fn finish_is_rejected_outside_awaiting_review() {
    assert_only_from(
        &[TaskState::AwaitingReview],
        TaskAction::Finish,
        Task::finish,
    );
}

#[test]
fn active_and_terminal_states() {
    let active: Vec<_> = ALL_STATES.into_iter().filter(|s| s.is_active()).collect();
    assert_eq!(
        active,
        [
            TaskState::Claimed,
            TaskState::Running,
            TaskState::AwaitingReview
        ]
    );
    let terminal: Vec<_> = ALL_STATES.into_iter().filter(|s| s.is_terminal()).collect();
    assert_eq!(terminal, [TaskState::Done, TaskState::Failed]);
}

#[test]
fn errors_name_the_state_and_action() {
    let err = task_in(TaskState::Done).claim().unwrap_err();
    assert_eq!(err.to_string(), "task cannot claim while done");
}

#[test]
fn a_task_in_every_state_is_rebuilt_from_its_fields() {
    let mut reviewed = task_in(TaskState::AwaitingReview);
    reviewed.receive_feedback(limits(1, 1)).unwrap();
    let tasks = ALL_STATES.into_iter().map(task_in).chain([reviewed]);
    for task in tasks {
        let stored = StoredTask::from(task.clone());
        assert_eq!(Task::try_from(stored), Ok(task));
    }
}

#[test]
fn rebuilding_rejects_review_rounds_before_any_review() {
    for state in [TaskState::Blocked, TaskState::Queued] {
        let mut stored = StoredTask::from(task_in(state));
        stored.review_rounds = 1;
        assert!(matches!(
            Task::try_from(stored),
            Err(DomainError::InvalidValue {
                field: "review_rounds",
                ..
            })
        ));
    }
}
