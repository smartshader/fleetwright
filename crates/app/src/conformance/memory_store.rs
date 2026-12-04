//! A [`StorePort`] that keeps everything in memory.

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, MutexGuard, PoisonError};

use async_trait::async_trait;
use domain::{Run, RunId, Seq, Task, TaskId, TaskState, TraceEvent};

use crate::error::PortError;
use crate::store::{DeliveryId, StorePort, TaskFilter};

#[derive(Debug, Default)]
struct Data {
    deliveries: HashSet<DeliveryId>,
    /// In the order they were first stored.
    tasks: Vec<Task>,
    runs: HashMap<RunId, Run>,
    events: HashMap<RunId, Vec<TraceEvent>>,
}

impl Data {
    fn position(&self, id: TaskId) -> Option<usize> {
        self.tasks.iter().position(|task| task.id() == id)
    }
}

/// An empty in-memory store, for tests.
#[derive(Debug, Default)]
pub struct InMemoryStore {
    data: Mutex<Data>,
}

impl InMemoryStore {
    fn data(&self) -> MutexGuard<'_, Data> {
        self.data.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

const NO_TASK: PortError = PortError::NotFound("task");
const NO_RUN: PortError = PortError::NotFound("run");

fn check_batch(run_id: RunId, stored: &[TraceEvent], new: &[TraceEvent]) -> Result<(), PortError> {
    if new.iter().any(|event| event.run_id != run_id) {
        return Err(PortError::Invalid("event belongs to another run"));
    }
    let mut last = stored.last().map(|event| event.seq.get()).unwrap_or(0);
    for event in new {
        if last.checked_add(1) != Some(event.seq.get()) {
            return Err(PortError::Conflict("event out of sequence"));
        }
        last = event.seq.get();
    }
    Ok(())
}

#[async_trait]
impl StorePort for InMemoryStore {
    async fn record_delivery(&self, delivery_id: &DeliveryId) -> Result<bool, PortError> {
        Ok(!self.data().deliveries.insert(delivery_id.clone()))
    }

    async fn enqueue(&self, task: &Task) -> Result<(), PortError> {
        if task.state() != TaskState::Queued {
            return Err(PortError::Invalid("only a queued task can be enqueued"));
        }
        let mut data = self.data();
        if data.position(task.id()).is_some() {
            return Err(PortError::Conflict("task already stored"));
        }
        data.tasks.push(task.clone());
        Ok(())
    }

    async fn claim_next(&self) -> Result<Option<Task>, PortError> {
        let mut data = self.data();
        let waiting =
            |task: &&mut Task| matches!(task.state(), TaskState::Queued | TaskState::Requeued);
        let Some(task) = data.tasks.iter_mut().find(waiting) else {
            return Ok(None);
        };
        task.claim()
            .map_err(|_| PortError::Conflict("task cannot be claimed"))?;
        Ok(Some(task.clone()))
    }

    async fn save_task(&self, task: &Task) -> Result<(), PortError> {
        let mut data = self.data();
        match data.position(task.id()) {
            Some(at) => data.tasks[at] = task.clone(),
            None => data.tasks.push(task.clone()),
        }
        Ok(())
    }

    async fn save_run(&self, run: &Run) -> Result<(), PortError> {
        let mut data = self.data();
        data.position(run.task_id()).ok_or(NO_TASK)?;
        data.runs.insert(run.id(), run.clone());
        Ok(())
    }

    async fn append_events(&self, run_id: RunId, events: &[TraceEvent]) -> Result<(), PortError> {
        let mut data = self.data();
        if !data.runs.contains_key(&run_id) {
            return Err(NO_RUN);
        }
        let stored = data.events.entry(run_id).or_default();
        check_batch(run_id, stored, events)?;
        stored.extend_from_slice(events);
        Ok(())
    }

    async fn task(&self, id: TaskId) -> Result<Task, PortError> {
        let data = self.data();
        let at = data.position(id).ok_or(NO_TASK)?;
        Ok(data.tasks[at].clone())
    }

    async fn run(&self, id: RunId) -> Result<Run, PortError> {
        self.data().runs.get(&id).cloned().ok_or(NO_RUN)
    }

    async fn tasks(&self, filter: TaskFilter) -> Result<Vec<Task>, PortError> {
        let matches = |task: &&Task| filter.state.is_none_or(|state| task.state() == state);
        Ok(self.data().tasks.iter().filter(matches).cloned().collect())
    }

    async fn events(
        &self,
        run_id: RunId,
        after_seq: Option<Seq>,
    ) -> Result<Vec<TraceEvent>, PortError> {
        let data = self.data();
        if !data.runs.contains_key(&run_id) {
            return Err(NO_RUN);
        }
        let stored = data.events.get(&run_id).into_iter().flatten();
        let wanted = |event: &&TraceEvent| after_seq.is_none_or(|after| event.seq > after);
        Ok(stored.filter(wanted).cloned().collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn passes_the_store_suite() {
        crate::conformance::store_suite(&InMemoryStore::default())
            .await
            .unwrap();
    }
}
