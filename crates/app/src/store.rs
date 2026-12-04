//! The persistence port. See `docs/architecture/03-ports.md`, "StorePort".

use async_trait::async_trait;
use domain::{Run, RunId, Seq, Task, TaskId, TaskState, TraceEvent};
use serde::{Deserialize, Serialize};

use crate::error::PortError;

/// The identifier a forge gives one webhook delivery.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct DeliveryId(pub String);

/// Which tasks to list. The default lists all of them.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaskFilter {
    /// Only tasks in this state.
    #[serde(with = "optional_state")]
    pub state: Option<TaskState>,
}

/// Persistence. One plugin implements all of it.
#[async_trait]
pub trait StorePort: Send + Sync {
    /// Remembers a webhook delivery. Returns `true` if it was already seen.
    /// Of concurrent calls with the same identifier, exactly one gets `false`.
    async fn record_delivery(&self, delivery_id: &DeliveryId) -> Result<bool, PortError>;

    /// Saves a new task in the `Queued` state.
    ///
    /// Fails with [`PortError::Invalid`] if the task is in another state, and
    /// with [`PortError::Conflict`] if its identifier is already stored.
    async fn enqueue(&self, task: &Task) -> Result<(), PortError>;

    /// Atomically claims the `Queued` or `Requeued` task that was stored
    /// first, and returns it in the `Claimed` state. No two callers get the
    /// same claim. Returns `None` if no task is waiting.
    async fn claim_next(&self) -> Result<Option<Task>, PortError>;

    /// Persists a task as it is now, storing it if it is new.
    async fn save_task(&self, task: &Task) -> Result<(), PortError>;

    /// Persists a run as it is now, storing it if it is new. Its task must
    /// already be stored.
    async fn save_run(&self, run: &Run) -> Result<(), PortError>;

    /// Appends trace events to a run, all of them or none.
    ///
    /// Fails with [`PortError::NotFound`] if the run is not stored, with
    /// [`PortError::Invalid`] if an event belongs to another run, and with
    /// [`PortError::Conflict`] unless the sequence numbers carry on from the
    /// last stored event, starting at [`Seq::FIRST`], without gaps.
    async fn append_events(&self, run_id: RunId, events: &[TraceEvent]) -> Result<(), PortError>;

    /// Reads a task. Fails with [`PortError::NotFound`] if it is not stored.
    async fn task(&self, id: TaskId) -> Result<Task, PortError>;

    /// Reads a run. Fails with [`PortError::NotFound`] if it is not stored.
    async fn run(&self, id: RunId) -> Result<Run, PortError>;

    /// Lists the tasks that match `filter`, in the order they were first
    /// stored.
    async fn tasks(&self, filter: TaskFilter) -> Result<Vec<Task>, PortError>;

    /// Reads a run's events in `seq` order, only those after `after_seq` if it
    /// is given. Fails with [`PortError::NotFound`] if the run is not stored.
    async fn events(
        &self,
        run_id: RunId,
        after_seq: Option<Seq>,
    ) -> Result<Vec<TraceEvent>, PortError>;
}

/// Serialises the domain's task state, which carries no serde support itself.
mod optional_state {
    use domain::TaskState;
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    #[derive(Serialize, Deserialize)]
    #[serde(remote = "TaskState", rename_all = "snake_case")]
    enum StateDef {
        Blocked,
        Queued,
        Claimed,
        Running,
        AwaitingReview,
        Requeued,
        Done,
        Failed,
    }

    #[derive(Serialize, Deserialize)]
    struct State(#[serde(with = "StateDef")] TaskState);

    pub fn serialize<S: Serializer>(
        state: &Option<TaskState>,
        serializer: S,
    ) -> Result<S::Ok, S::Error> {
        state.map(State).serialize(serializer)
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(
        deserializer: D,
    ) -> Result<Option<TaskState>, D::Error> {
        Ok(Option::<State>::deserialize(deserializer)?.map(|state| state.0))
    }
}
