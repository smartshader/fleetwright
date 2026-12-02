//! `cargo xtask deps`: every manifest agrees with
//! `docs/architecture/dependencies.toml`.

use crate::json::{self, Json};
use crate::read_toml;
use anyhow::{Context as _, Result};
use std::path::Path;
use toml::{Table, Value};

/// How a dependency is used.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Normal,
    Dev,
    Peer,
}

/// One dependency named in a manifest.
#[derive(Debug, PartialEq)]
pub struct Dep {
    pub name: String,
    pub kind: Kind,
}

/// The dependencies of a Cargo manifest, including workspace and target tables.
/// `inherited` is the root `[workspace.dependencies]` table: an entry with
/// `workspace = true` is the crate that table names, renames included.
pub fn cargo_deps<'a>(manifest: &'a Table, inherited: &'a Table) -> Vec<Dep> {
    let mut deps = Vec::new();
    let mut tables = vec![manifest];
    tables.extend(manifest.get("workspace").and_then(Value::as_table));
    let targets = manifest.get("target").and_then(Value::as_table);
    tables.extend(
        targets
            .into_iter()
            .flat_map(|t| t.values().filter_map(Value::as_table)),
    );
    for table in tables {
        for (key, kind) in [
            ("dependencies", Kind::Normal),
            ("build-dependencies", Kind::Normal),
            ("dev-dependencies", Kind::Dev),
        ] {
            for (name, spec) in table
                .get(key)
                .and_then(Value::as_table)
                .into_iter()
                .flatten()
            {
                let package = |spec: &'a Value| spec.get("package").and_then(Value::as_str);
                let inherits = spec.get("workspace").and_then(Value::as_bool) == Some(true);
                let shared = inherited.get(name).filter(|_| inherits);
                let name = package(spec).or(shared.and_then(package)).unwrap_or(name);
                deps.push(Dep {
                    name: name.to_owned(),
                    kind,
                });
            }
        }
    }
    deps
}

/// The dependencies of a `package.json` document.
pub fn npm_deps(manifest: &Json) -> Vec<Dep> {
    let tables = [
        ("dependencies", Kind::Normal),
        ("optionalDependencies", Kind::Normal),
        ("devDependencies", Kind::Dev),
        ("peerDependencies", Kind::Peer),
    ];
    let mut deps = Vec::new();
    for (key, kind) in tables {
        let table = manifest.get(key);
        for name in table.map(Json::keys).unwrap_or_default() {
            let target = match table.and_then(|t| t.get(name)) {
                Some(Json::String(spec)) => alias_target(spec),
                _ => None,
            };
            deps.push(Dep {
                name: target.unwrap_or(name).to_owned(),
                kind,
            });
        }
    }
    deps
}

/// The package an `npm:` alias installs, as in `npm:left-pad@1` or `npm:@scope/name@1`.
fn alias_target(spec: &str) -> Option<&str> {
    let target = spec.strip_prefix("npm:")?;
    let version = target.char_indices().skip(1).find(|(_, c)| *c == '@');
    Some(&target[..version.map_or(target.len(), |(at, _)| at)])
}

fn listed(entry: &Table, list: &str, name: &str) -> bool {
    let items = entry
        .get(list)
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default();
    items.iter().any(|item| item.as_str() == Some(name))
}

/// Checks one crate's dependencies against its allowlist entry.
/// `members` are the workspace's package names; `forbidden` is its forbidden list.
pub fn check_crate(
    label: &str,
    deps: &[Dep],
    entry: &Table,
    forbidden: &Table,
    members: &[String],
) -> Vec<String> {
    let mut violations = Vec::new();
    for dep in deps {
        let list = if members.contains(&dep.name) {
            "workspace"
        } else {
            "external"
        };
        let allowed = listed(entry, list, &dep.name)
            || (dep.kind == Kind::Dev && listed(entry, "dev", &dep.name));
        if !allowed {
            let list = if dep.kind == Kind::Dev { "dev" } else { list };
            violations.push(format!(
                "{label}: `{}` is not on its {list} allowlist",
                dep.name
            ));
        }
        if listed(
            forbidden,
            label.rsplit('/').next().unwrap_or(label),
            &dep.name,
        ) {
            violations.push(format!("{label}: `{}` is forbidden here", dep.name));
        }
    }
    violations
}

/// Checks one npm package's dependencies against its allowlist entry.
pub fn check_package(label: &str, deps: &[Dep], entry: &Table) -> Vec<String> {
    let mut violations = Vec::new();
    for dep in deps {
        let allowed = match dep.kind {
            Kind::Normal => listed(entry, "deps", &dep.name),
            Kind::Dev => listed(entry, "dev", &dep.name),
            Kind::Peer => listed(entry, "deps", &dep.name) || listed(entry, "dev", &dep.name),
        };
        if !allowed {
            violations.push(format!(
                "{label}: npm package `{}` is not on its allowlist",
                dep.name
            ));
        }
    }
    violations
}

pub fn section<'a>(table: &'a Table, path: &[&str]) -> Option<&'a Table> {
    path.iter()
        .try_fold(table, |t, key| t.get(*key).and_then(Value::as_table))
}

/// Runs the check over the repository at `root`.
pub fn run(root: &Path) -> Result<Vec<String>> {
    let allow = read_toml(&root.join("docs/architecture/dependencies.toml"))?;
    let workspace = read_toml(&root.join("Cargo.toml"))?;
    let paths = section(&workspace, &["workspace"])
        .and_then(|w| w.get("members"))
        .and_then(Value::as_array);
    let paths: Vec<&str> = paths
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let manifests = paths
        .iter()
        .map(|p| read_toml(&root.join(p).join("Cargo.toml")))
        .collect::<Result<Vec<_>>>()?;
    let package_name = |m: &Table| {
        section(m, &["package"])
            .and_then(|p| p.get("name"))
            .and_then(Value::as_str)
            .map(str::to_owned)
    };
    let members: Vec<String> = manifests.iter().filter_map(package_name).collect();
    let empty = Table::new();
    let forbidden = section(&allow, &["forbidden"]).unwrap_or(&empty);
    let inherited = section(&workspace, &["workspace", "dependencies"]).unwrap_or(&empty);
    let mut violations = Vec::new();
    for (path, manifest) in paths.iter().zip(&manifests) {
        let entry = path
            .split_once('/')
            .and_then(|(group, dir)| section(&allow, &[group, dir]));
        match entry {
            Some(entry) => violations.extend(check_crate(
                path,
                &cargo_deps(manifest, inherited),
                entry,
                forbidden,
                &members,
            )),
            None => violations.push(format!("{path}: no entry in dependencies.toml")),
        }
    }
    for (label, file) in npm_manifests(root)? {
        let text = std::fs::read_to_string(&file)
            .with_context(|| format!("reading {}", file.display()))?;
        let manifest = json::parse(&text).with_context(|| format!("parsing {}", file.display()))?;
        match section(&allow, &["npm", &label]) {
            Some(entry) => violations.extend(check_package(&label, &npm_deps(&manifest), entry)),
            None => violations.push(format!(
                "{}: no [npm.{label}] entry in dependencies.toml",
                file.display()
            )),
        }
    }
    Ok(violations)
}

/// The repository's `package.json` files, keyed by their allowlist section.
fn npm_manifests(root: &Path) -> Result<Vec<(String, std::path::PathBuf)>> {
    let mut found = vec![
        ("root".to_owned(), root.join("package.json")),
        ("web".to_owned(), root.join("web/package.json")),
    ];
    for dir in std::fs::read_dir(root.join("packages")).context("listing packages/")? {
        let dir = dir?;
        if dir.path().join("package.json").is_file() {
            found.push((
                dir.file_name().to_string_lossy().into_owned(),
                dir.path().join("package.json"),
            ));
        }
    }
    found.retain(|(_, file)| file.is_file());
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn table(text: &str) -> Table {
        text.parse().unwrap()
    }

    const ALLOW: &str = r#"
        [crates.app]
        workspace = ["domain"]
        external = ["serde"]
        dev = ["tokio"]
        [forbidden]
        app = ["sqlx"]
        [npm.ui]
        deps = ["ai"]
        dev = ["svelte"]
    "#;

    fn crate_violations(manifest: &str) -> Vec<String> {
        inheriting_crate_violations(manifest, "")
    }

    fn inheriting_crate_violations(manifest: &str, inherited: &str) -> Vec<String> {
        let allow = table(ALLOW);
        let deps = cargo_deps(&table(manifest), &table(inherited));
        let members = ["domain".to_owned(), "app".to_owned()];
        check_crate(
            "crates/app",
            &deps,
            section(&allow, &["crates", "app"]).unwrap(),
            section(&allow, &["forbidden"]).unwrap(),
            &members,
        )
    }

    #[test]
    fn allowed_crate_dependencies_pass() {
        let manifest = "[dependencies]\ndomain.workspace = true\nserde = \"1\"\n[dev-dependencies]\ntokio = \"1\"\n";
        assert_eq!(crate_violations(manifest), Vec::<String>::new());
    }

    #[test]
    fn unlisted_and_forbidden_crate_dependencies_fail() {
        let manifest = "[dependencies]\nreqwest = \"1\"\n[target.'cfg(unix)'.dependencies]\ndb = { package = \"sqlx\", version = \"1\" }\n[dev-dependencies]\nrand = \"1\"\n";
        let violations = crate_violations(manifest);
        assert_eq!(violations.len(), 4, "{violations:?}");
        for expected in [
            "`reqwest` is not on its external",
            "`rand` is not on its dev",
            "`sqlx` is forbidden",
        ] {
            assert!(
                violations.iter().any(|v| v.contains(expected)),
                "{expected}"
            );
        }
    }

    #[test]
    fn a_workspace_rename_does_not_hide_the_real_crate() {
        let violations = inheriting_crate_violations(
            "[dependencies]\nserde.workspace = true\n",
            "serde = { package = \"sqlx\", version = \"1\" }\n",
        );
        assert_eq!(
            violations,
            [
                "crates/app: `sqlx` is not on its external allowlist",
                "crates/app: `sqlx` is forbidden here"
            ]
        );
    }

    #[test]
    fn an_npm_alias_is_checked_by_its_target() {
        let allow = table(ALLOW);
        let entry = section(&allow, &["npm", "ui"]).unwrap();
        let aliased = json::parse(
            r#"{"dependencies": {"ai": "npm:left-pad@1"}, "devDependencies": {"svelte": "npm:@evil/pkg@2", "x": "npm:svelte"}}"#,
        )
        .unwrap();
        assert_eq!(
            check_package("ui", &npm_deps(&aliased), entry),
            [
                "ui: npm package `left-pad` is not on its allowlist",
                "ui: npm package `@evil/pkg` is not on its allowlist"
            ]
        );
    }

    #[test]
    fn run_reads_crate_and_package_manifests() {
        let dir = tempfile::tempdir().unwrap();
        let write = |path: &str, text: &str| {
            let file = dir.path().join(path);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, text).unwrap();
        };
        write("docs/architecture/dependencies.toml", ALLOW);
        write(
            "Cargo.toml",
            "[workspace]\nmembers = [\"crates/app\"]\n[workspace.dependencies]\nserde = { package = \"sqlx\" }\n",
        );
        write(
            "crates/app/Cargo.toml",
            "[package]\nname = \"app\"\n[dependencies]\nserde.workspace = true\n",
        );
        write(
            "packages/ui/package.json",
            r#"{"dependencies": {"left-pad": "1"}}"#,
        );
        assert_eq!(
            run(dir.path()).unwrap(),
            [
                "crates/app: `sqlx` is not on its external allowlist",
                "crates/app: `sqlx` is forbidden here",
                "ui: npm package `left-pad` is not on its allowlist"
            ]
        );
    }

    #[test]
    fn npm_packages_follow_their_section() {
        let allow = table(ALLOW);
        let entry = section(&allow, &["npm", "ui"]).unwrap();
        let clean =
            json::parse(r#"{"dependencies": {"ai": "1"}, "peerDependencies": {"svelte": "5"}}"#)
                .unwrap();
        assert!(check_package("ui", &npm_deps(&clean), entry).is_empty());
        let dirty =
            json::parse(r#"{"devDependencies": {"svelte": "5", "left-pad": "1"}}"#).unwrap();
        assert_eq!(
            check_package("ui", &npm_deps(&dirty), entry),
            ["ui: npm package `left-pad` is not on its allowlist"]
        );
    }

    #[test]
    fn the_repository_passes() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        assert_eq!(run(&root).unwrap(), Vec::<String>::new());
    }
}
