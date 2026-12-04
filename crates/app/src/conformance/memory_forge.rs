//! A [`ForgePort`] that keeps everything in memory.

use std::collections::HashMap;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::{Mutex, MutexGuard, PoisonError};

use async_trait::async_trait;
use domain::{IssueNumber, Repository};

use super::forge::{ForgeSender, ForgeWorld, IssueSeed, Signing};
use crate::error::PortError;
use crate::forge::{
    AuthorRole, ForgeEvent, ForgePort, Header, IssueDetails, IssueRef, VerifiedDelivery,
};
use crate::store::DeliveryId;

const SECRET: &str = "secret";
const MILESTONE: &str = "active";

#[derive(Debug)]
struct Issue {
    details: IssueDetails,
    closed: bool,
}

#[derive(Debug, Default)]
struct Data {
    /// By body, which stands in for a payload.
    deliveries: HashMap<Vec<u8>, Option<ForgeEvent>>,
    /// Numbered from 1 in this order.
    issues: Vec<Issue>,
}

/// A forge with one repository, for tests. It is also its own
/// [`ForgeSender`] and [`ForgeWorld`].
#[derive(Debug)]
pub struct InMemoryForge {
    repo: Repository,
    data: Mutex<Data>,
}

impl InMemoryForge {
    /// An empty forge holding `repo`.
    #[must_use]
    pub fn new(repo: Repository) -> Self {
        let data = Mutex::default();
        Self { repo, data }
    }

    fn data(&self) -> MutexGuard<'_, Data> {
        self.data.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

fn sign(secret: &str, body: &[u8]) -> String {
    let mut hasher = DefaultHasher::new();
    (secret, body).hash(&mut hasher);
    hasher.finish().to_string()
}

fn eligible(issue: &Issue) -> bool {
    let details = &issue.details;
    !issue.closed
        && details.milestone.as_deref() == Some(MILESTONE)
        && details.author_role == AuthorRole::Maintainer
        && details.labels.iter().any(|l| l.starts_with("model:"))
}

impl ForgeSender for InMemoryForge {
    fn delivery(&self, event: Option<&ForgeEvent>, signing: Signing) -> (Vec<Header>, Vec<u8>) {
        let mut data = self.data();
        let body = format!("delivery {}", data.deliveries.len()).into_bytes();
        data.deliveries.insert(body.clone(), event.cloned());
        let secret = match signing {
            Signing::Valid => Some(SECRET),
            Signing::WrongSecret => Some("another"),
            Signing::Missing => None,
        };
        let header = |secret| Header {
            name: "signature".to_owned(),
            value: sign(secret, &body),
        };
        (secret.map(header).into_iter().collect(), body)
    }

    fn unreadable_delivery(&self) -> (Vec<Header>, Vec<u8>) {
        let delivery = self.delivery(None, Signing::Valid);
        self.data().deliveries.remove(&delivery.1);
        delivery
    }
}

#[async_trait]
impl ForgePort for InMemoryForge {
    async fn verify_delivery(
        &self,
        headers: &[Header],
        body: &[u8],
    ) -> Result<VerifiedDelivery, PortError> {
        let expected = sign(SECRET, body);
        if !headers.iter().any(|h| h.value == expected) {
            return Err(PortError::Rejected("bad signature"));
        }
        let unknown = PortError::Invalid("unknown payload");
        let event = self.data().deliveries.get(body).cloned().ok_or(unknown)?;
        let id = DeliveryId(String::from_utf8_lossy(body).into_owned());
        Ok(VerifiedDelivery { id, event })
    }

    async fn fetch_issue(&self, issue: &IssueRef) -> Result<IssueDetails, PortError> {
        let data = self.data();
        let mut all = data.issues.iter().map(|stored| &stored.details);
        let found = all.find(|details| details.issue == *issue).cloned();
        found.ok_or(PortError::NotFound("issue"))
    }

    async fn eligible_issues(&self, repo: &Repository) -> Result<Vec<IssueDetails>, PortError> {
        let data = self.data();
        let issues = data.issues.iter().filter(|issue| eligible(issue));
        let here = issues.filter(|issue| issue.details.issue.repo == *repo);
        Ok(here.map(|issue| issue.details.clone()).collect())
    }
}

#[async_trait]
impl ForgeWorld for InMemoryForge {
    fn repository(&self) -> Repository {
        self.repo.clone()
    }

    fn active_milestone(&self) -> String {
        MILESTONE.to_owned()
    }

    async fn create_issue(&self, text: &str, seed: &IssueSeed) -> Result<IssueRef, PortError> {
        let mut data = self.data();
        let number = IssueNumber::new(data.issues.len() as u64 + 1)
            .map_err(|_| PortError::Invalid("issue number"))?;
        let issue = IssueRef {
            repo: self.repo.clone(),
            number,
        };
        let details = IssueDetails {
            issue: issue.clone(),
            title: text.to_owned(),
            body: text.to_owned(),
            labels: seed.labels.clone(),
            milestone: seed.milestone.clone(),
            author_role: seed.author_role,
            depends_on: seed.depends_on.clone(),
        };
        data.issues.push(Issue {
            details,
            closed: seed.closed,
        });
        Ok(issue)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::conformance::{forge_inbound_suite, forge_issue_suite};

    fn forge() -> InMemoryForge {
        InMemoryForge::new(Repository::new("owner", "repo").unwrap())
    }

    /// Sends what a forge that never reads an author's role would make of it,
    /// and, if the flag is set, also ignores an unreadable payload.
    struct Flawed(InMemoryForge, bool);

    impl ForgeSender for Flawed {
        fn delivery(&self, event: Option<&ForgeEvent>, signing: Signing) -> (Vec<Header>, Vec<u8>) {
            let mut event = event.cloned();
            if let Some(ForgeEvent::ReviewComment { author_role, .. }) = &mut event {
                *author_role = AuthorRole::Maintainer;
            }
            self.0.delivery(event.as_ref(), signing)
        }

        fn unreadable_delivery(&self) -> (Vec<Header>, Vec<u8>) {
            if self.1 {
                return self.0.delivery(None, Signing::Valid);
            }
            self.0.unreadable_delivery()
        }
    }

    #[tokio::test]
    #[should_panic(expected = "author_role: Other")]
    async fn the_suite_catches_a_hardcoded_author_role() {
        let flawed = Flawed(forge(), false);
        forge_inbound_suite(&flawed.0, &flawed).await.unwrap();
    }

    #[tokio::test]
    #[should_panic(expected = "expected `invalid")]
    async fn the_suite_catches_an_ignored_unreadable_payload() {
        let flawed = Flawed(forge(), true);
        forge_inbound_suite(&flawed.0, &flawed).await.unwrap();
    }

    #[tokio::test]
    async fn passes_the_forge_suites() {
        let forge = forge();
        forge_inbound_suite(&forge, &forge).await.unwrap();
        forge_issue_suite(&forge, &forge).await.unwrap();
    }
}
