//! The conformance suites for [`ForgePort`]: webhooks and issue reads. A
//! plugin supplies the forge side of each from its tests.

use async_trait::async_trait;
use domain::{DomainError, IssueNumber, Repository};

use super::assert_fails;
use crate::error::{AppError, PortError};
use crate::forge::{
    AuthorRole, ForgeEvent, ForgePort, Header, IssueDetails, IssueRef, PullRequestRef,
};

/// How a test delivery is signed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Signing {
    /// With the secret the forge under test expects.
    Valid,
    /// With another secret.
    WrongSecret,
    /// Not at all.
    Missing,
}

/// Plays the forge sending webhooks.
pub trait ForgeSender: Send + Sync {
    /// Builds a new delivery of `event`, or of something the core ignores.
    fn delivery(&self, event: Option<&ForgeEvent>, signing: Signing) -> (Vec<Header>, Vec<u8>);
    /// Builds a validly signed delivery with a payload that cannot be read.
    fn unreadable_delivery(&self) -> (Vec<Header>, Vec<u8>);
}

/// An issue for [`ForgeWorld`] to create.
#[derive(Debug, Clone)]
pub struct IssueSeed {
    /// Its labels.
    pub labels: Vec<String>,
    /// Its milestone.
    pub milestone: Option<String>,
    /// The role of its author.
    pub author_role: AuthorRole,
    /// The issues it depends on, recorded however the forge records them.
    pub depends_on: Vec<IssueNumber>,
    /// Whether it is closed.
    pub closed: bool,
}

/// Sets up a throwaway repository on the forge.
#[async_trait]
pub trait ForgeWorld: Send + Sync {
    /// The repository. It starts with no issues.
    fn repository(&self) -> Repository;
    /// The name of the milestone the forge treats as active.
    fn active_milestone(&self) -> String;
    /// Creates an issue with the given title and body text.
    async fn create_issue(&self, text: &str, seed: &IssueSeed) -> Result<IssueRef, PortError>;
}

/// Checks `verify_delivery`.
///
/// # Errors
///
/// [`AppError`] if the forge fails where it should succeed.
///
/// # Panics
///
/// If the forge behaves differently from what [`ForgePort`] describes.
pub async fn forge_inbound_suite(
    forge: &dyn ForgePort,
    sender: &dyn ForgeSender,
) -> Result<(), AppError> {
    let (headers, body) = sender.unreadable_delivery();
    let result = forge.verify_delivery(&headers, &body).await;
    assert_fails(result, PortError::Invalid);
    let mut seen = Vec::new();
    for event in events()?.iter().map(Some).chain([None]) {
        let (headers, body) = sender.delivery(event, Signing::Valid);
        let first = forge.verify_delivery(&headers, &body).await?;
        assert_eq!(first.event.as_ref(), event);
        let again = forge.verify_delivery(&headers, &body).await?;
        assert_eq!(again, first, "a redelivery keeps its identifier");
        assert!(!seen.contains(&first.id), "deliveries differ");
        seen.push(first.id);

        for signing in [Signing::WrongSecret, Signing::Missing] {
            let (headers, body) = sender.delivery(event, signing);
            let result = forge.verify_delivery(&headers, &body).await;
            assert_fails(result, PortError::Rejected);
        }
        let tampered = [body.as_slice(), b" "].concat();
        let result = forge.verify_delivery(&headers, &tampered).await;
        assert_fails(result, PortError::Rejected);
    }
    Ok(())
}

fn events() -> Result<[ForgeEvent; 7], DomainError> {
    let repo = Repository::new("owner", "repo")?;
    let issue = IssueRef {
        repo: repo.clone(),
        number: IssueNumber::new(4)?,
    };
    let pull_request = PullRequestRef {
        repo,
        number: 5,
        branch: "task".to_owned(),
    };
    let closed = |merged| ForgeEvent::PullRequestClosed {
        pull_request: pull_request.clone(),
        merged,
    };
    let comment = |author_role| ForgeEvent::ReviewComment {
        pull_request: pull_request.clone(),
        author_role,
        body: "please rename this".to_owned(),
    };
    Ok([
        ForgeEvent::IssueChanged {
            issue: issue.clone(),
        },
        ForgeEvent::IssueClosed { issue },
        ForgeEvent::CheckFailed {
            pull_request: pull_request.clone(),
            check: "check".to_owned(),
            summary: "one test failed".to_owned(),
        },
        comment(AuthorRole::Maintainer),
        comment(AuthorRole::Other),
        closed(true),
        closed(false),
    ])
}

/// Checks `fetch_issue` and `eligible_issues`.
///
/// # Errors
///
/// [`AppError`] if the forge fails where it should succeed.
///
/// # Panics
///
/// If the forge behaves differently from what [`ForgePort`] describes.
pub async fn forge_issue_suite(
    forge: &dyn ForgePort,
    world: &dyn ForgeWorld,
) -> Result<(), AppError> {
    let repo = world.repository();
    assert_eq!(forge.eligible_issues(&repo).await?, [], "no issues yet");
    let missing = IssueRef {
        repo: repo.clone(),
        number: IssueNumber::new(999_999)?,
    };
    assert_fails(forge.fetch_issue(&missing).await, PortError::NotFound);

    let eligible = IssueSeed {
        labels: vec!["bug".to_owned(), "model: sonnet-5.5".to_owned()],
        milestone: Some(world.active_milestone()),
        author_role: AuthorRole::Maintainer,
        depends_on: Vec::new(),
        closed: false,
    };
    let depends_on = ineligible_issues(forge, world, &eligible).await?;
    let seed = IssueSeed {
        depends_on,
        ..eligible
    };
    let issue = world.create_issue("eligible", &seed).await?;
    let found = forge.fetch_issue(&issue).await?;
    let listed = forge.eligible_issues(&repo).await?;
    assert_eq!(listed, std::slice::from_ref(&found));
    assert_eq!(found.issue, issue);
    assert_reads_back(found, &seed);
    Ok(())
}

/// Creates issues that each miss one condition. Returns two of their numbers.
async fn ineligible_issues(
    forge: &dyn ForgePort,
    world: &dyn ForgeWorld,
    eligible: &IssueSeed,
) -> Result<Vec<IssueNumber>, AppError> {
    let mut seeds = [(); 5].map(|()| eligible.clone());
    seeds[0].labels.truncate(1);
    seeds[1].milestone = None;
    seeds[2].milestone = Some("not the active one".to_owned());
    seeds[3].author_role = AuthorRole::Other;
    seeds[4].closed = true;
    let mut numbers = Vec::new();
    for seed in &seeds {
        let issue = world.create_issue("not eligible", seed).await?;
        let found = forge.fetch_issue(&issue).await?;
        assert_eq!(found.author_role, seed.author_role);
        numbers.push(issue.number);
    }
    numbers.truncate(2);
    Ok(numbers)
}

fn assert_reads_back(mut found: IssueDetails, seed: &IssueSeed) {
    assert_eq!(found.title, "eligible");
    assert!(found.body.contains("eligible"), "body: {}", found.body);
    found.labels.sort();
    assert_eq!(found.labels, seed.labels);
    assert_eq!(found.milestone, seed.milestone);
    assert_eq!(found.author_role, seed.author_role);
    assert_eq!(found.depends_on, seed.depends_on);
}
