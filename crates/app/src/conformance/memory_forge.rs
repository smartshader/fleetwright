//! A [`ForgePort`] that keeps everything in memory.

use std::collections::{HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::{Mutex, MutexGuard, PoisonError};

use async_trait::async_trait;
use domain::{IssueNumber, Repository};

use super::forge::{ForgeSender, ForgeWorld, IssueSeed, Signing};
use crate::error::PortError;
use crate::forge::{
    AuthorRole, ForgeEvent, ForgePort, Header, IssueDetails, IssueRef, NewPullRequest,
    PullRequestNumber, PullRequestRef, Status, VerifiedDelivery,
};
use crate::store::DeliveryId;

const SECRET: &str = "secret";
const MILESTONE: &str = "active";

#[derive(Debug)]
struct Issue {
    details: IssueDetails,
    comments: Vec<String>,
}

#[derive(Debug, Default)]
struct Data {
    /// By body, which stands in for a payload.
    deliveries: HashMap<Vec<u8>, Option<ForgeEvent>>,
    issues: Vec<Issue>,
    branches: HashSet<String>,
    pull_requests: Vec<(PullRequestRef, NewPullRequest)>,
}

impl Data {
    fn pull_request(&self, wanted: &PullRequestRef) -> Result<&NewPullRequest, PortError> {
        let mut all = self.pull_requests.iter();
        let found = all.find(|(candidate, _)| candidate == wanted);
        let missing = PortError::NotFound("pull request");
        found.map(|(_, opened)| opened).ok_or(missing)
    }

    fn issue(&mut self, wanted: &IssueRef) -> Result<&mut Issue, PortError> {
        let mut all = self.issues.iter_mut();
        let found = all.find(|issue| issue.details.issue == *wanted);
        found.ok_or(PortError::NotFound("issue"))
    }

    /// Issues and pull requests share one numbering, from 1.
    fn next_number(&self) -> u64 {
        (self.issues.len() + self.pull_requests.len()) as u64 + 1
    }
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
    !details.closed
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
        Ok(self.data().issue(issue)?.details.clone())
    }

    async fn eligible_issues(&self, repo: &Repository) -> Result<Vec<IssueDetails>, PortError> {
        let data = self.data();
        let issues = data.issues.iter().filter(|issue| eligible(issue));
        let here = issues.filter(|issue| issue.details.issue.repo == *repo);
        Ok(here.map(|issue| issue.details.clone()).collect())
    }

    async fn open_pull_request(&self, new: &NewPullRequest) -> Result<PullRequestRef, PortError> {
        let mut data = self.data();
        data.issue(&new.issue)?;
        if !data.branches.contains(&new.branch) {
            return Err(PortError::NotFound("branch"));
        }
        let mut open = data.pull_requests.iter();
        if open.any(|(pull_request, _)| pull_request.branch == new.branch) {
            return Err(PortError::Conflict("branch has a pull request"));
        }
        let number = PullRequestNumber::new(data.next_number())
            .map_err(|_| PortError::Invalid("pull request number"))?;
        let pull_request = PullRequestRef {
            repo: new.issue.repo.clone(),
            number,
            branch: new.branch.clone(),
        };
        let opened = (pull_request.clone(), new.clone());
        data.pull_requests.push(opened);
        Ok(pull_request)
    }

    async fn post_status(&self, issue: &IssueRef, status: &Status) -> Result<(), PortError> {
        let comment = match status {
            Status::Started => "started".to_owned(),
            Status::PullRequestOpened { pull_request } => {
                format!("opened pull request #{}", pull_request.number.get())
            }
            Status::Failed { reason } => format!("failed: {reason}"),
        };
        self.data().issue(issue)?.comments.push(comment);
        Ok(())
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
        let number =
            IssueNumber::new(data.next_number()).map_err(|_| PortError::Invalid("issue number"))?;
        let issue = IssueRef {
            repo: self.repo.clone(),
            number,
        };
        let details = IssueDetails {
            issue: issue.clone(),
            title: text.to_owned(),
            body: text.to_owned(),
            closed: seed.closed,
            labels: seed.labels.clone(),
            milestone: seed.milestone.clone(),
            author_role: seed.author_role,
            depends_on: seed.depends_on.clone(),
        };
        let comments = Vec::new();
        data.issues.push(Issue { details, comments });
        Ok(issue)
    }

    async fn push_branch(&self, branch: &str) -> Result<(), PortError> {
        self.data().branches.insert(branch.to_owned());
        Ok(())
    }

    async fn linked_issue(&self, pull_request: &PullRequestRef) -> Result<IssueRef, PortError> {
        Ok(self.data().pull_request(pull_request)?.issue.clone())
    }

    async fn pull_request_text(
        &self,
        pull_request: &PullRequestRef,
    ) -> Result<(String, String), PortError> {
        let data = self.data();
        let opened = data.pull_request(pull_request)?;
        Ok((opened.title.clone(), opened.body.clone()))
    }

    async fn comments(&self, issue: &IssueRef) -> Result<Vec<String>, PortError> {
        Ok(self.data().issue(issue)?.comments.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::conformance::{forge_inbound_suite, forge_issue_suite, forge_write_suite};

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

    #[derive(Clone, Copy, PartialEq)]
    enum Loss {
        Title,
        Body,
        NumberSign,
    }

    /// Reads back what a forge that loses something on a write would hold.
    struct Lossy(InMemoryForge, Loss);

    #[async_trait]
    impl ForgeWorld for Lossy {
        fn repository(&self) -> Repository {
            self.0.repository()
        }

        fn active_milestone(&self) -> String {
            self.0.active_milestone()
        }

        async fn create_issue(&self, text: &str, seed: &IssueSeed) -> Result<IssueRef, PortError> {
            self.0.create_issue(text, seed).await
        }

        async fn push_branch(&self, branch: &str) -> Result<(), PortError> {
            self.0.push_branch(branch).await
        }

        async fn linked_issue(&self, pull_request: &PullRequestRef) -> Result<IssueRef, PortError> {
            self.0.linked_issue(pull_request).await
        }

        async fn pull_request_text(
            &self,
            pull_request: &PullRequestRef,
        ) -> Result<(String, String), PortError> {
            let (mut title, mut body) = self.0.pull_request_text(pull_request).await?;
            match self.1 {
                Loss::Title => title.clear(),
                Loss::Body => body.clear(),
                Loss::NumberSign => {}
            }
            Ok((title, body))
        }

        async fn comments(&self, issue: &IssueRef) -> Result<Vec<String>, PortError> {
            let mut comments = self.0.comments(issue).await?;
            if self.1 == Loss::NumberSign {
                comments.iter_mut().for_each(|c| *c = c.replace('#', ""));
            }
            Ok(comments)
        }
    }

    async fn write_suite_with(loss: Loss) {
        let lossy = Lossy(forge(), loss);
        forge_write_suite(&lossy.0, &lossy).await.unwrap();
    }

    #[tokio::test]
    #[should_panic(expected = "the title reaches the forge")]
    async fn the_suite_catches_a_lost_title() {
        write_suite_with(Loss::Title).await;
    }

    #[tokio::test]
    #[should_panic(expected = "the body reaches the forge")]
    async fn the_suite_catches_a_lost_body() {
        write_suite_with(Loss::Body).await;
    }

    #[tokio::test]
    #[should_panic(expected = "names the pull request")]
    async fn the_suite_catches_a_bare_pull_request_number() {
        write_suite_with(Loss::NumberSign).await;
    }

    #[tokio::test]
    async fn passes_the_forge_suites() {
        let forge = forge();
        forge_inbound_suite(&forge, &forge).await.unwrap();
        forge_issue_suite(&forge, &forge).await.unwrap();
        forge_write_suite(&forge, &forge).await.unwrap();
    }
}
